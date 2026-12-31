"""Try the terminals of a site as its page does: for deploy/probe.sh, which runs it as root.

Each line that it prints is the name of a check, what is expected, and what was found.
"""

import json
import os
import pwd
import re
import socket
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from typing import Any

from vps_dashboard.core.access import PASSES, Pass, hash_of
from vps_dashboard.core.files import write_file
from vps_dashboard.core.summaries import encode
from vps_dashboard.terminal.messages import TYPED
from vps_dashboard.terminal.past import read_past
from vps_dashboard.terminal.processes import Account

HOST = "vps.example"  # any name: the page and its connection only have to say the same one
SESSION, RENAMED = "vps-dashboard-probe", "vps-dashboard-probe-2"
PICTURE = b"\x89PNG\r\n\x1a\n"  # as much of one as the program looks at
PATIENCE = 30  # seconds

type Connect = Callable[[], socket.socket]
type Check = tuple[str, str, str]


class Failed(Exception):
    """What did not come is its message."""


class Page:
    """A page without a screen."""

    def __init__(self, connect: Connect, login: str, address: str) -> None:
        self.socket = connect()
        self.socket.settimeout(PATIENCE)
        head = {
            "Host": HOST,
            "Origin": f"https://{HOST}",
            "Connection": "Upgrade",
            "Upgrade": "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
            "Tailscale-User-Login": login,
            "X-Forwarded-For": address,
        }
        lines = ["GET /api/terminal HTTP/1.1", *(f"{key}: {value}" for key, value in head.items())]
        self.socket.sendall("\r\n".join([*lines, "", ""]).encode())
        self.data = b""
        while b"\r\n\r\n" not in self.data:
            self.read()
        said, _, self.data = self.data.partition(b"\r\n\r\n")
        self.status = said.split()[1].decode()
        self.said: list[dict[str, Any]] = []
        self.screens: dict[int, bytearray] = {}

    def read(self) -> None:
        try:
            piece = self.socket.recv(1 << 16)
        except TimeoutError:
            raise Failed("no answer") from None
        if not piece:
            raise Failed("the connection was closed")
        self.data += piece

    def send(self, kind: int, data: bytes) -> None:
        mask, size = os.urandom(4), len(data)
        length = bytes((0x80 | size,)) if size < 126 else b"\xfe" + size.to_bytes(2)
        hidden = bytes(byte ^ mask[place % 4] for place, byte in enumerate(data))
        self.socket.sendall(bytes((0x80 | kind,)) + length + mask + hidden)

    def ask(self, do: str, **words: Any) -> None:
        self.send(1, json.dumps({"do": do, **words}).encode())

    def type(self, id: int, text: str) -> None:
        self.send(2, id.to_bytes(4) + bytes((TYPED,)) + text.encode())

    def hear(self) -> None:
        """One more message."""
        while (frame := self.frame()) is None:
            self.read()
        kind, body = frame
        if kind == 1:
            self.said.append(json.loads(body))
        elif kind == 2:
            self.screens.setdefault(int.from_bytes(body[:4]), bytearray()).extend(body[4:])

    def frame(self) -> tuple[int, bytes] | None:
        if len(self.data) < 2:
            return None
        size, start = self.data[1], 2
        if size > 125:
            start = 4 if size == 126 else 10
            size = int.from_bytes(self.data[2:start])
        if len(self.data) < start + size:
            return None
        kind, body = self.data[0] & 0x0F, self.data[start : start + size]
        self.data = self.data[start + size :]
        return kind, body

    def until[Found](self, what: str, find: Callable[[], Found | None]) -> Found:
        end = time.monotonic() + PATIENCE
        while (found := find()) is None:
            if time.monotonic() > end:
                raise Failed(f"no {what}")
            self.hear()
        return found

    def last(self, *kinds: str) -> dict[str, Any]:
        def find() -> dict[str, Any] | None:
            return next((said for said in reversed(self.said) if said["say"] in kinds), None)

        return self.until(kinds[0], find)

    def seen(self, id: int, pattern: str) -> re.Match[str]:
        """On the screen of a terminal."""

        def find() -> re.Match[str] | None:
            return re.search(pattern, self.screens.get(id, bytearray()).decode(errors="replace"))

        return self.until(pattern, find)

    def session(self, name: str) -> dict[str, Any] | None:
        found = self.last("all")["sessions"]
        return next((item for item in found if item["name"] == name), None)

    def shows(self, id: int, session: str) -> bool | None:
        """Whether the program has recognized this session of tmux in this terminal."""
        changes = (said["terminal"] for said in self.said if said["say"] == "change")
        return any((item["id"], item["session"]) == (id, session) for item in changes) or None

    # What a page does

    def close(self) -> None:
        self.socket.close()

    def enter(self, secret: str) -> str:
        self.ask("pass", secret=secret)
        return str(self.last("welcome", "locked")["say"])

    def start(self, account: str, tmux: str = "no", name: str = "") -> int:
        asked = self.answer(
            "start", account=account, folder="", tmux=tmux, name=name, columns=100, rows=30
        )
        id = int(asked["id"])
        self.watch(id)
        return id

    def answer(self, do: str, then: bytes = b"", **words: Any) -> dict[str, Any]:
        """To a question, whose binary part is `then`."""
        ask = 1000 + len(self.said)
        self.ask(do, ask=ask, **words)
        if then:
            self.send(2, bytes(4) + then)

        def answered() -> dict[str, Any] | None:
            return next((said for said in self.said if said.get("ask") == ask), None)

        answer = self.until(f"answer to {do}", answered)
        if answer["say"] == "refused":
            raise Failed(str(answer["why"]))
        return answer

    def watch(self, id: int, columns: int = 100, rows: int = 30) -> None:
        self.ask("watch", id=id, place=-1, wanted=1 << 16, columns=columns, rows=rows)

    def end(self, id: int | str) -> None:
        self.ask("end", ask=len(self.said) + 1, id=id)


def try_terminals(
    open_page: Callable[[], Page],
    state_dir: str,
    accounts: list[str],
    sessions: int,
    restart: Callable[[], None],
) -> Iterator[Check]:
    secret = os.urandom(32).hex()
    page = open_page()
    yield "a page without a pass", "locked", page.enter(secret)
    page.close()
    write_passes(state_dir, secret)
    page = open_page()
    yield "a page with a pass", "welcome", page.enter(secret)
    page.until("list of tmux", lambda: page.last("all")["asked"] or None)
    ours = f"{accounts[0]}/default/"
    found = sum(item["id"].startswith(ours) for item in page.last("all")["sessions"])
    yield f"the sessions of tmux of {accounts[0]}", str(sessions), str(found)

    ids = []
    for account in accounts:
        started = time.monotonic()
        id = page.start(account)
        ids.append(id)
        page.seen(id, r"133;B")
        seconds = time.monotonic() - started
        yield f"a terminal of {account} starts", "in time", "in time" if seconds < 5 else "slowly"
        # Nothing of this stays in the history of the shell. The page also sees what is typed:
        # an answer never looks like the line that asks for it.
        page.type(id, " unset HISTFILE; word=40\r")
        words = (
            '"$(id -un)" "$(stty size)" "$PWD" "$(tr -dc 0-9 < <(grep NoNewPrivs /proc/$$/status))"'
        )
        page.type(id, f" printf '%s=' got {words} ${{XDG_SESSION_ID:+session}}; echo\r")
        said = page.seen(id, r"got=([^\r\n]*?)=\r?\n")[1].replace("=", ", ")
        home = pwd.getpwnam(account).pw_dir
        yield f"the shell of {account}", f"{account}, 30 100, {home}, 0, session", said

    first = ids[0]
    page.ask("size", id=first, columns=120, rows=40)
    page.type(first, " echo size=$(stty size)\r")
    yield "another size", "40 120", page.seen(first, r"size=(\d+ \d+)")[1]

    restart()
    page.close()
    page = open_page()
    page.enter(secret)
    known = {item["id"] for item in page.last("all")["terminals"]}
    yield "the terminals outlive an update", "yes", "yes" if known >= set(ids) else "no"
    page.watch(first)
    page.type(first, " echo kept=$((word + 2))\r")
    yield "and what runs in them", "kept=42", page.seen(first, r"kept=\d+")[0]

    yield from try_files(page, accounts[0], first)
    yield from try_tmux(page, accounts[0])
    for id in ids:
        page.end(id)
    page.until("end", lambda: ends(page, ids) or None)
    yield "the terminals are closed", "yes", "yes"

    write_file(f"{state_dir}/{PASSES}", b"[]")
    page.said.clear()
    yield "a pass that is taken back", "locked", page.last("locked")["say"]
    page.close()


def ends(page: Page, ids: list[int]) -> bool:
    return {said["id"] for said in page.said if said["say"] == "ended"} >= set(ids)


def try_files(page: Page, account: str, terminal: int) -> Iterator[Check]:
    typed = read_past(Account(account))
    found = page.answer("past", account=account)["lines"]
    yield "the commands typed before", str(len(typed)), str(len(found))
    path = page.answer("picture", PICTURE, account=account, kind="png")["lines"][0]
    try:
        page.type(terminal, f" [ -r {path} ] && echo picture=$((word + 2))\r")
        yield "a picture for an agent", "picture=42", page.seen(terminal, r"picture=\d+")[0]
    finally:
        os.unlink(path)


def try_tmux(page: Page, account: str) -> Iterator[Check]:
    id = page.start(account, "new", SESSION)
    session = page.until("session of tmux", lambda: page.session(SESSION))
    try:
        yield "its text can be read", "done", page.answer("text", id=session["id"])["say"]
        page.answer("rename", id=session["id"], name=RENAMED)
        page.until("new name of tmux", lambda: page.session(RENAMED))
        yield "a session of tmux gets another name", "yes", "yes"
        page.end(id)
        page.until("end", lambda: ends(page, [id]) or None)
        time.sleep(3)  # what systemd stops with a terminal has stopped
        page.said.clear()
        page.ask("list")
        stays = page.session(RENAMED) is not None
        yield "a session of tmux outlives its terminal", "yes", "yes" if stays else "no"
        if stays:
            id = page.start(account, "open", session["id"])
            page.until("session in its new terminal", lambda: page.shows(id, session["id"]))
            yield "it opens in another one", "yes", "yes"
            page.end(id)
    finally:
        page.end(session["id"])  # it is among the real ones: never left behind
    if stays:
        gone = page.until("end of tmux", lambda: page.session(RENAMED) is None or None)
        yield "and it can be deleted", "yes", "yes" if gone else "no"


def write_passes(state_dir: str, secret: str) -> None:
    now = int(time.time())
    item = Pass(hash=hash_of(secret), device="Trial", since=now, until=now + 600)
    write_file(f"{state_dir}/{PASSES}", encode([item]))


def main() -> None:
    """`SOCKET`, or `SOCKET STATE_DIR UNIT` to try everything: then the passes are replaced."""
    path, *more = sys.argv[1:]
    login = os.environ["VPS_DASHBOARD_OWNER_LOGIN"]
    address = os.environ["VPS_DASHBOARD_OWNER_ADDRESSES"].split()[0]

    def connect() -> socket.socket:
        found = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        found.connect(path)
        return found

    def open_page() -> Page:
        return Page(connect, login, address)

    def restart() -> None:
        """As `use_units` of deploy/lib.sh does it."""
        for words in (
            ["stop", f"{unit}.service"],
            ["restart", f"{unit}.socket"],
            ["start", f"{unit}.service"],
        ):
            subprocess.run(["/usr/bin/systemctl", *words], check=True)  # noqa: S603

    def show(checks: Iterator[Check]) -> None:
        for check in checks:
            print("\t".join(check), flush=True)

    if not more:
        show(iter([("a page without a pass", "locked", open_page().enter("nothing"))]))
        return
    state_dir, unit = more
    os.makedirs(f"{state_dir}/control", 0o750, exist_ok=True)
    accounts = os.environ["VPS_DASHBOARD_TERMINAL_ACCOUNTS"].split()
    sessions = int(os.environ["TMUX_SESSIONS"])
    try:
        show(try_terminals(open_page, state_dir, accounts, sessions, restart))
        show(iter([("every check of the terminals", "done", "done")]))
    except Failed as why:
        show(iter([("every check of the terminals", "done", str(why))]))
