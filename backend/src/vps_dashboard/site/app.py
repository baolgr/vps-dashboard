"""The site: one page, its data, the button "Seen", and the commands, which it only carries to the
program that obeys them. Every request is checked first."""

import os
import re
import socket
import sys
import time
import zlib
from collections.abc import Callable
from typing import Any, Literal, NamedTuple, TypedDict

from vps_dashboard import registry
from vps_dashboard.core.alerts import Active, AlertStore, Level, Past
from vps_dashboard.core.control import Action, read_actions
from vps_dashboard.core.documents import read_document
from vps_dashboard.core.feed import Feed, look
from vps_dashboard.core.settings import Preferences, read_settings
from vps_dashboard.core.summaries import SourceState, View, encode
from vps_dashboard.site.http import Handover, Relay, Request, Response, serve
from vps_dashboard.site.identity import Owner, came_from_the_page, opened_by_the_page, pack

# Without a request for this long, the site stops and gives its memory back.
IDLE_SECONDS = 60

STATE_MARK = b"<!--state-->"
ROOT_MARK = b"<html"

# Safari forgets after 7 days what a page keeps by itself, but not a cookie of the site.
THEMES = ("light", "dark")
THEME_AGE = 400 * 24 * 3600  # seconds, the longest that browsers accept

# The terminals need two things: their engine is WebAssembly, and they talk through a WebSocket,
# which an old Safari does not count as the same site.
POLICY = (
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'{}; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
)
HOST = re.compile(r"[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?", re.ASCII)
SCRIPT = re.compile(rb'<script [^>]*src="(/assets/[\w.-]+)"')

HEADERS = {
    "Content-Security-Policy": POLICY.format(""),
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
}
FRESH = {**HEADERS, "Cache-Control": "no-cache"}
# The page has its data inside: a browser that goes back must never show it again as it was.
ONCE = {**HEADERS, "Cache-Control": "no-store"}
# The name of a file changes with its content, so a browser never asks for it twice.
FOREVER = {**HEADERS, "Cache-Control": "public, max-age=31536000, immutable"}

TYPES = {
    "css": "text/css; charset=utf-8",
    "html": "text/html; charset=utf-8",
    "ico": "image/x-icon",
    "js": "text/javascript; charset=utf-8",
    "json": "application/json",
    "png": "image/png",
    "svg": "image/svg+xml",
    "wasm": "application/wasm",
    "webmanifest": "application/manifest+json",
    "woff2": "font/woff2",
}


class SourceView(TypedDict):
    state: SourceState
    error: str | None
    data_at: int | None
    tag: str  # changes with the data
    same: bool  # the page already has the data of this tag: they are not sent again
    data: Any


class AlertView(TypedDict):
    id: str
    domain: str
    level: Level
    title: str
    link: str
    group: str
    started: int
    seen: bool


class State(TypedDict):
    """Everything that the pages need, except the long texts, the curves and the past."""

    now: int
    sources: dict[str, SourceView]
    alerts: list[AlertView]
    settings: Preferences


class History(TypedDict):
    past: list[Past]
    actions: list[Action]


class Config(NamedTuple):
    summaries_dir: str
    state_dir: str
    static_dir: str
    control: str  # the socket of the program that obeys
    terminal: str  # the socket of the program that holds the terminals
    owner: Owner | None  # None turns the access control off: demo and tests only
    feeds: tuple[Feed, ...] = registry.FEEDS


def config_from_env() -> Config:
    """Every variable is required: a missing one stops the site instead of opening it."""
    login = os.environ["VPS_DASHBOARD_OWNER_LOGIN"]
    addresses = os.environ["VPS_DASHBOARD_OWNER_ADDRESSES"].split()
    if not login or not addresses:
        raise ValueError("the owner's login and device addresses must not be empty")
    return Config(
        summaries_dir=os.environ["VPS_DASHBOARD_SUMMARIES_DIR"],
        state_dir=os.environ["VPS_DASHBOARD_STATE_DIR"],
        static_dir=os.environ["VPS_DASHBOARD_STATIC_DIR"],
        control=os.environ["VPS_DASHBOARD_CONTROL"],
        terminal=os.environ["VPS_DASHBOARD_TERMINAL"],
        owner=Owner(login, frozenset(map(pack, addresses))),
    )


class Site:
    def __init__(self, config: Config, clock: Callable[[], float] = time.time) -> None:
        self.config = config
        self.clock = clock
        self.store = AlertStore(f"{config.state_dir}/alerts")
        self.files = list_files(config.static_dir)
        self.script = script_of(config.static_dir)

    def __call__(self, request: Request) -> Response | Relay | Handover:
        owner = self.config.owner
        if owner and not owner.sent(request):
            return text(403, "Not allowed")
        if request.path.startswith("/api/seen/"):
            return self.mark(request)
        if request.path == "/api/control":
            return self.carry(request)
        if request.path.startswith("/api/theme/"):
            return choose_theme(request)
        if request.path == "/api/terminal":
            return self.hand_over(request)
        if request.method != "GET":
            return text(405, "Method not allowed")
        if request.path == "/":
            return self.page(request)
        if request.path == "/api/state":
            self.wake_collectors()
            state = self.state(set(request.query.split(",")))
            # A page that has stayed open sees that a new version is installed.
            return self.json(request, state, {**FRESH, "Site-Script": self.script})
        if request.path == "/api/history":
            return self.json(request, self.history())
        if request.path.startswith("/api/documents/"):
            return self.document(request)
        if reading := registry.READINGS.get(request.path.removeprefix("/api/")):
            return self.json(request, reading(self.config.state_dir, self.now()))
        return self.file(request)

    def now(self) -> int:
        return int(self.clock())

    def state(self, known_tags: set[str]) -> State:
        now, feeds = self.now(), self.config.feeds
        settings = read_settings(self.config.state_dir)
        views, active = look(feeds, self.config.summaries_dir, self.store, now, settings)
        return State(
            now=now,
            sources={name: source_view(view, known_tags) for name, view in views.items()},
            alerts=[alert_view(episode) for episode in active],
            settings=settings,
        )

    def history(self) -> History:
        actions = read_actions(self.config.state_dir)
        return History(past=self.store.past(self.now()), actions=actions)

    def carry(self, request: Request) -> Response | Relay:
        """Give a command to the program that obeys, as it came: this account has no right."""
        if request.method != "POST":
            return text(405, "Method not allowed")
        if not came_from_the_page(request):
            return text(403, "Not allowed")
        try:
            program = connect(self.config.control, socket.SOCK_STREAM)
        except OSError as error:
            print(f"no command can be sent: {error}", file=sys.stderr)
            return text(502, "The program that obeys does not answer")
        try:
            program.settimeout(5)
            program.sendall(request.body)
            program.shutdown(socket.SHUT_WR)
        except OSError as error:
            program.close()
            print(f"the command was not heard: {error}", file=sys.stderr)
            return text(502, "The program that obeys does not answer")
        return Relay(program, told)

    def hand_over(self, request: Request) -> Response | Handover:
        """The program that holds the terminals talks to the page itself, once it is checked here.

        It shows nothing before the page gives its pass.
        """
        key = request.values("sec-websocket-key")
        if (
            request.method != "GET"
            or "websocket" not in [value.lower() for value in request.values("upgrade")]
            or request.values("sec-websocket-version") != ["13"]
            or len(key) != 1
            or len(key[0]) != 24
        ):
            return text(405, "Method not allowed")
        if not opened_by_the_page(request):
            return text(403, "Not allowed")
        deflates = any(
            "permessage-deflate" in v for v in request.values("sec-websocket-extensions")
        )
        try:
            program = connect(self.config.terminal, socket.SOCK_SEQPACKET)
        except OSError as error:
            print(f"no terminal can be shown: {error}", file=sys.stderr)
            return text(502, "The program that holds the terminals does not answer")
        return Handover(program, encode({"key": key[0], "deflates": deflates}))

    def mark(self, request: Request) -> Response:
        """PUT marks an alert as seen, DELETE shows it again."""
        if request.method not in ("PUT", "DELETE"):
            return text(405, "Method not allowed")
        if not came_from_the_page(request):
            return text(403, "Not allowed")
        try:
            id = percent_decoded(request.path.removeprefix("/api/seen/"))
        except ValueError:
            return text(404, "This alert is over")
        found = self.store.mark(id, seen=request.method == "PUT", now=self.now())
        return Response(204, headers=FRESH) if found else text(404, "This alert is over")

    def page(self, request: Request) -> Response:
        """The page comes with its data: nothing more to wait for before it is drawn."""
        self.wake_collectors()
        with open(f"{self.config.static_dir}/index.html", "rb") as file:
            page = file.read()
        # "</script>" in a name must not end the block of data.
        state = encode(self.state(set())).replace(b"<", b"\\u003c")
        if theme := theme_of(request):
            page = page.replace(ROOT_MARK, f'<html data-theme="{theme}"'.encode(), 1)
        headers = ONCE
        if (host := request.values("host")) and HOST.fullmatch(host[0]):
            headers = {**ONCE, "Content-Security-Policy": POLICY.format(f" wss://{host[0]}")}
        return compressed(request, page.replace(STATE_MARK, state), TYPES["html"], headers)

    def json(self, request: Request, value: object, headers: dict[str, str] = FRESH) -> Response:
        return compressed(request, encode(value), TYPES["json"], headers)

    def document(self, request: Request) -> Response:
        """Stored compressed, sent as it is. Every browser accepts gzip."""
        source, _, name = request.path.removeprefix("/api/documents/").partition("/")
        try:
            body = read_document(self.config.state_dir, source, name)
        except OSError:
            return text(404, "Nothing here")
        return Response(
            200,
            body,
            {**FRESH, "Content-Type": "text/plain; charset=utf-8", "Content-Encoding": "gzip"},
        )

    def file(self, request: Request) -> Response:
        """Only a name that was in the folder when the site started can be read."""
        name = request.path.removeprefix("/")
        if name not in self.files:
            return text(404, "Nothing here")
        headers = dict(FOREVER if name.startswith("assets/") else FRESH)
        headers["Content-Type"] = TYPES.get(name.rpartition(".")[2], "application/octet-stream")
        for encoding, suffix in (("br", ".br"), ("gzip", ".gz")):
            if name + suffix in self.files:
                headers["Vary"] = "Accept-Encoding"
                if request.accepts(encoding):
                    headers["Content-Encoding"] = encoding
                    name += suffix
                    break
        with open(f"{self.config.static_dir}/{name}", "rb") as file:
            return Response(200, file.read(), headers)

    def wake_collectors(self) -> None:
        """Someone looks at the page: the collectors read more often. See `deploy/collect.sh`."""
        for feed in self.config.feeds:
            path = f"{self.config.summaries_dir}/{feed.source.name}/wake"
            try:
                descriptor = os.open(
                    path, os.O_WRONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC
                )
            except OSError:  # it does not run
                continue
            try:
                os.write(descriptor, b"\n")
            except OSError:  # it has not read the last ones yet
                pass
            finally:
                os.close(descriptor)


def connect(path: str, kind: socket.SocketKind) -> socket.socket:
    program = socket.socket(socket.AF_UNIX, kind)
    try:
        program.settimeout(5)
        program.connect(path)
    except OSError:
        program.close()
        raise
    return program


def told(answer: bytes) -> Response:
    if not answer:
        return text(502, "The program that obeys has stopped")
    return Response(200, answer, {**FRESH, "Content-Type": TYPES["json"]})


def choose_theme(request: Request) -> Response:
    """Kept by the browser of this device, and given back with each request."""
    if request.method != "PUT":
        return text(405, "Method not allowed")
    if not came_from_the_page(request):
        return text(403, "Not allowed")
    theme = request.path.removeprefix("/api/theme/")
    if theme not in (*THEMES, "auto"):
        return text(404, "Nothing here")
    age = 0 if theme == "auto" else THEME_AGE
    cookie = f"theme={theme}; Max-Age={age}; Path=/; Secure; HttpOnly; SameSite=Lax"
    return Response(204, headers={**FRESH, "Set-Cookie": cookie})


def theme_of(request: Request) -> str | None:
    cookies = [item.strip() for value in request.values("cookie") for item in value.split(";")]
    return next((theme for theme in THEMES if f"theme={theme}" in cookies), None)


def source_view(view: View, known_tags: set[str]) -> SourceView:
    tag = f"{zlib.crc32(encode(view.data)):08x}"
    same = tag in known_tags
    return SourceView(
        state=view.state,
        error=view.error,
        data_at=view.data_at,
        tag=tag,
        same=same,
        data=None if same else view.data,
    )


def alert_view(episode: Active) -> AlertView:
    alert = episode["alert"]
    return AlertView(
        id=alert["id"],
        domain=alert["domain"],
        level=alert["level"],
        title=alert["title"],
        link=alert["link"],
        group=alert["group"],
        started=episode["started"],
        seen=episode["seen"] is not None,
    )


def percent_decoded(value: str) -> str:
    """Same result as `urllib.parse.unquote`, whose import would cost 0.5 MB."""
    first, *others = value.split("%")
    pieces = [bytes.fromhex(piece[:2]) + piece[2:].encode() for piece in others]
    return b"".join([first.encode(), *pieces]).decode()


def text(status: Literal[403, 404, 405, 502], message: str) -> Response:
    headers = {**FRESH, "Content-Type": "text/plain; charset=utf-8"}
    return Response(status, message.encode(), headers)


def compressed(
    request: Request, body: bytes, content_type: str, kept: dict[str, str] = FRESH
) -> Response:
    headers = {**kept, "Content-Type": content_type, "Vary": "Accept-Encoding"}
    if len(body) > 600 and request.accepts("gzip"):
        body = zlib.compress(body, level=6, wbits=31)
        headers["Content-Encoding"] = "gzip"
    return Response(200, body, headers)


def list_files(directory: str) -> frozenset[str]:
    found = []
    for folder in ("", "assets/"):
        with os.scandir(f"{directory}/{folder}") as entries:
            found += [folder + entry.name for entry in entries if entry.is_file()]
    return frozenset(found) - {"index.html"}  # served by `page`, with its data


def script_of(directory: str) -> str:
    """The name of the script of the page, which changes with each version."""
    with open(f"{directory}/index.html", "rb") as file:
        found = SCRIPT.search(file.read())
    return found[1].decode() if found else ""


def main() -> None:
    """File descriptor 3 is the socket opened by systemd: sd_listen_fds(3)."""
    if os.environ.get("LISTEN_FDS") != "1":
        sys.exit("started without its systemd socket")
    serve(socket.socket(fileno=3), Site(config_from_env()), IDLE_SECONDS)
