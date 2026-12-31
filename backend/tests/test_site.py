import ast
import contextlib
import json
import os
import socket
import threading
import time
import zlib
from collections.abc import Iterator
from http.client import HTTPConnection, HTTPResponse
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import NOW
from vps_dashboard import registry
from vps_dashboard.core.collector import run_pass
from vps_dashboard.core.documents import write_document
from vps_dashboard.domains.agents.data import CLAUDE, AgentData, Session
from vps_dashboard.domains.server.usage import record_usage
from vps_dashboard.site.app import Config, Site, config_from_env, percent_decoded
from vps_dashboard.site.http import MAX_SILENT, serve
from vps_dashboard.site.identity import Owner, pack

PHONE = "100.64.0.2"
PHONE_V6 = "fd7a:115c:a1e0::2"
THIS_MACHINE = "100.64.0.1"
LOGIN = "someone@github"
OWNER = Owner(login=LOGIN, addresses=frozenset({pack(PHONE), pack(PHONE_V6)}))
ME = [("Tailscale-User-Login", LOGIN), ("X-Forwarded-For", PHONE)]

DOMAINS = Path(registry.__file__).parent / "domains"

ENVIRONMENT = {
    "VPS_DASHBOARD_SUMMARIES_DIR": "/run/summaries",
    "VPS_DASHBOARD_STATE_DIR": "/var/lib/state",
    "VPS_DASHBOARD_STATIC_DIR": "/opt/web",
    "VPS_DASHBOARD_CONTROL": "/run/control.sock",
    "VPS_DASHBOARD_TERMINAL": "/run/terminal.sock",
    "VPS_DASHBOARD_OWNER_LOGIN": LOGIN,
    "VPS_DASHBOARD_OWNER_ADDRESSES": f"{PHONE} {PHONE_V6}",
}

WAITING = Session(
    id="a",
    name="</script>é",
    state="waiting",
    since=NOW - 60,
    folder="/home/me",
    process=12,
    background=False,
)


class Client:
    """A real connection each time, as tailscaled makes them (it uses a local socket)."""

    def __init__(self, port: int) -> None:
        self.port = port

    def ask(
        self, path: str, headers: list[tuple[str, str]] = ME, method: str = "GET"
    ) -> tuple[HTTPResponse, bytes]:
        connection = HTTPConnection("127.0.0.1", self.port)
        connection.putrequest(method, path, skip_accept_encoding=True)
        for name, value in headers:
            connection.putheader(name, value)
        connection.endheaders()
        response = connection.getresponse()
        body = response.read()
        connection.close()
        return response, body

    def get(self, path: str) -> Any:
        response, body = self.ask(path)
        assert response.status == 200
        return json.loads(body)

    def send(self, data: bytes) -> bytes:
        with socket.create_connection(("127.0.0.1", self.port)) as connection:
            connection.sendall(data)
            connection.shutdown(socket.SHUT_WR)
            answer = b""
            while piece := connection.recv(4096):
                answer += piece
        return answer


@pytest.fixture
def client(folders: Path) -> Iterator[Client]:
    web = folders / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text(
        '<script type="module" crossorigin src="/assets/a.js"></script>'
        "<script><!--state--></script>"
    )
    (web / "icon.svg").write_text("<svg/>")
    for suffix in ("", ".br", ".gz"):
        (web / f"assets/a.js{suffix}").write_text(f"code{suffix}")
    (folders / "secret").write_text("secret")
    config = Config(
        summaries_dir=str(folders / "run"),
        state_dir=str(folders / "state"),
        static_dir=str(web),
        control=str(folders / "control.sock"),
        terminal=str(folders / "terminal.sock"),
        owner=OWNER,
    )
    listener = socket.create_server(("127.0.0.1", 0))
    site = Site(config, clock=lambda: NOW)

    def run() -> None:
        with contextlib.suppress(OSError):
            serve(listener, site)

    server = threading.Thread(target=run)
    server.start()
    yield Client(listener.getsockname()[1])
    listener.shutdown(socket.SHUT_RDWR)
    server.join()
    listener.close()


def add_session(*sessions: Session, now: int = NOW) -> None:
    run_pass(CLAUDE, lambda *_: AgentData(type="Claude", sessions=list(sessions)), now=now)


# Who may come in


@pytest.mark.parametrize("address", [PHONE, PHONE_V6, "fd7a:115c:a1e0:0::2"])
def test_the_owner_gets_in_from_their_devices(client: Client, address: str) -> None:
    for path in ("/", "/api/state", "/api/history", "/assets/a.js"):
        response, _ = client.ask(path, [ME[0], ("X-Forwarded-For", address)])
        assert response.status == 200


@pytest.mark.parametrize(
    "headers",
    [
        [],
        ME[:1],
        ME[1:],
        [("Tailscale-User-Login", "other@github"), ME[1]],
        [ME[0], ("X-Forwarded-For", THIS_MACHINE)],  # another account of the server
        [ME[0], ("X-Forwarded-For", f"{PHONE}, {THIS_MACHINE}")],
        [ME[0], ("X-Forwarded-For", "not an address")],
        [*ME, ("Tailscale-User-Login", "other@github")],
        [*ME, ("X-Forwarded-For", THIS_MACHINE)],
    ],
)
def test_anyone_else_is_refused_everywhere(client: Client, headers: list[tuple[str, str]]) -> None:
    for path in ("/", "/api/state", "/api/documents/cluster/1", "/assets/a.js", "/unknown"):
        response, body = client.ask(path, headers)
        assert (response.status, body) == (403, b"Not allowed")
    response, _ = client.ask("/api/seen/x", [*headers, ("Sec-Fetch-Site", "same-origin")], "PUT")
    assert response.status == 403


def test_the_settings_come_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in ENVIRONMENT.items():
        monkeypatch.setenv(name, value)
    assert config_from_env().owner == OWNER


@pytest.mark.parametrize("name", ENVIRONMENT)
def test_the_site_does_not_start_without_its_settings(
    monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    for other, value in ENVIRONMENT.items():
        monkeypatch.setenv(other, value)
    monkeypatch.delenv(name)
    with pytest.raises(KeyError):
        config_from_env()


@pytest.mark.parametrize("name", ["VPS_DASHBOARD_OWNER_LOGIN", "VPS_DASHBOARD_OWNER_ADDRESSES"])
def test_an_empty_owner_is_refused(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    for other, value in ENVIRONMENT.items():
        monkeypatch.setenv(other, value)
    monkeypatch.setenv(name, "")
    with pytest.raises(ValueError, match="must not be empty"):
        config_from_env()


# The data


def test_the_state(client: Client) -> None:
    add_session(WAITING)
    state = client.get("/api/state")
    assert state["now"] == NOW
    assert list(state["sources"]) == ["cluster", "mistral", "claude", "codex", "server"]
    assert state["sources"]["cluster"]["state"] == "missing"
    assert state["sources"]["claude"]["data"]["sessions"] == [WAITING]
    assert state["alerts"] == [
        {
            "id": "agents:claude:a",
            "domain": "agents",
            "level": "action",
            "title": "</script>é needs an answer",
            "link": "agents",
            "group": "",
            "started": NOW - 60,
            "seen": False,
        }
    ]


def test_known_data_is_not_sent_again(client: Client) -> None:
    add_session(WAITING)
    before = client.get("/api/state")["sources"]
    add_session(WAITING, now=NOW + 5)  # read again, and nothing changed
    tags = ",".join(source["tag"] for source in before.values())
    after = client.get(f"/api/state?{tags}")["sources"]
    assert [source["same"] for source in after.values()] == [True] * 5
    assert after["claude"]["data"] is None and after["claude"]["data_at"] == NOW + 5

    add_session()
    changed = client.get(f"/api/state?{tags}")["sources"]["claude"]
    assert (changed["same"], changed["data"]["sessions"]) == (False, [])


def test_the_page_comes_with_its_data(client: Client) -> None:
    add_session(WAITING)
    response, body = client.ask("/")
    assert response.getheader("Cache-Control") == "no-store"
    text = body.decode().partition("<script>")[2].removesuffix("</script>")
    assert "</script>" not in text  # a name cannot close the block of data
    assert json.loads(text)["sources"]["claude"]["data"]["sessions"] == [WAITING]


def test_an_open_page_can_see_that_another_version_is_installed(client: Client) -> None:
    response, _ = client.ask("/api/state")
    assert response.getheader("Site-Script") == "/assets/a.js"


def test_the_curves(client: Client, folders: Path) -> None:
    record_usage(str(folders / "state"), NOW, 67, 24)
    assert client.get("/api/server/usage")["day"]["memory"] == [24]


def test_long_texts_are_sent_as_they_are_stored(
    client: Client, folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_document(CLAUDE, "4812", "text")
    response, body = client.ask("/api/documents/claude/4812")
    assert (response.status, zlib.decompress(body, 31)) == (200, b"text")
    assert response.getheader("Content-Encoding") == "gzip"
    assert response.getheader("Content-Type") == "text/plain; charset=utf-8"
    for path in ("claude/other", "claude", "claude/../4812", "../state/claude/4812", "claude/%2e"):
        assert client.ask(f"/api/documents/{path}")[0].status == 404


# The button "Seen"


SAME = ("Sec-Fetch-Site", "same-origin")


def test_seen_then_shown_again_then_over(client: Client) -> None:
    add_session(WAITING)
    client.get("/api/state")

    def seen(method: str) -> tuple[int, list[bool]]:
        status = client.ask("/api/seen/agents%3Aclaude%3Aa", [*ME, SAME], method)[0].status
        return status, [alert["seen"] for alert in client.get("/api/state")["alerts"]]

    assert seen("PUT") == (204, [True])
    assert seen("DELETE") == (204, [False])
    add_session()
    client.get("/api/state")
    assert seen("PUT") == (404, [])
    assert [item["title"] for item in client.get("/api/history")["past"]] == [
        "</script>é needed an answer"
    ]


def test_another_site_cannot_press_the_button(client: Client) -> None:
    add_session(WAITING)
    client.get("/api/state")
    for origin in ([], [("Sec-Fetch-Site", "cross-site")], [("Sec-Fetch-Site", "none")]):
        assert client.ask("/api/seen/agents:claude:a", [*ME, *origin], "PUT")[0].status == 403
    for method in ("GET", "POST", "OPTIONS"):
        assert client.ask("/api/seen/agents:claude:a", [*ME, SAME], method)[0].status == 405


@pytest.mark.parametrize(
    ("value", "expected"),
    [("a%3Ab", "a:b"), ("%C3%A9", "é"), ("dev-disk\\x2d", "dev-disk\\x2d"), ("", "")],
)
def test_percent_decoded(value: str, expected: str) -> None:
    assert percent_decoded(value) == expected


def test_a_strange_name_is_not_an_alert(client: Client) -> None:
    for name in ("%", "%zz", "%ff", "%C3"):
        assert client.ask(f"/api/seen/{name}", [*ME, SAME], "PUT")[0].status == 404


# Files


@pytest.mark.parametrize(
    ("accepted", "encoding", "expected"),
    [
        ("gzip, deflate, br, zstd", "br", b"code.br"),
        ("gzip;q=1.0", "gzip", b"code.gz"),
        ("identity", None, b"code"),
    ],
)
def test_the_smallest_file_is_sent_and_kept_for_ever(
    client: Client, accepted: str, encoding: str | None, expected: bytes
) -> None:
    response, body = client.ask("/assets/a.js", [*ME, ("Accept-Encoding", accepted)])
    assert (response.getheader("Content-Encoding"), body) == (encoding, expected)
    assert response.getheader("Content-Type") == "text/javascript; charset=utf-8"
    assert "immutable" in (response.getheader("Cache-Control") or "")
    assert response.getheader("Vary") == "Accept-Encoding"


def test_only_the_files_of_the_page_can_be_read(client: Client) -> None:
    assert client.ask("/icon.svg")[1] == b"<svg/>"
    for path in ("/../secret", "/assets/../../secret", "//secret", "/index.html", "/assets", "/x"):
        assert client.ask(path)[0].status == 404


def test_every_answer_is_protected(client: Client) -> None:
    for path in ("/", "/api/state", "/assets/a.js", "/unknown"):
        response, _ = client.ask(path)
        assert "default-src 'self'" in (response.getheader("Content-Security-Policy") or "")
        assert response.getheader("X-Content-Type-Options") == "nosniff"


def test_answers_are_compressed(client: Client) -> None:
    add_session(*[Session(**{**WAITING, "id": str(n)}) for n in range(50)])
    response, body = client.ask("/api/state", [*ME, ("Accept-Encoding", "gzip")])
    assert response.getheader("Content-Encoding") == "gzip"
    assert len(json.loads(zlib.decompress(body, 31))["alerts"]) == 50


# The server


@pytest.mark.parametrize(
    "data",
    [
        b"nonsense\r\n\r\n",
        b"GET / HTTP/2\r\n\r\n",
        b"GET http://x/ HTTP/1.1\r\n\r\n",
        b"GET / HTTP/1.1\r\nno colon\r\n\r\n",
        b"GET / HTTP/1.1\r\nX-Forwarded-For : 1.2.3.4\r\n\r\n",
        b"GET / HTTP/1.1\r\n folded: 1\r\n\r\n",
        b"GET / HTTP/1.1\r\nX: " + b"x" * 50_000,
        b"GET / HT",
    ],
)
def test_a_strange_request_is_refused_and_the_site_goes_on(client: Client, data: bytes) -> None:
    # A long request can be refused before its end: the client then finds its connection closed.
    with contextlib.suppress(OSError):
        assert client.send(data).startswith(b"HTTP/1.1 400 Bad Request\r\n")
    assert client.send(b"") == b""  # nothing asked, nothing answered
    assert client.get("/api/history") == {"past": [], "actions": []}


@pytest.mark.parametrize(
    "rest",
    [
        b"Content-Length: 0\r\n\r\n",
        b"Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
        b"Content-Length: 40\r\n\r\nGET /api/state HTTP/1.1\r\nHost: x\r\n\r\n",
    ],
)
def test_a_body_is_not_read(client: Client, rest: bytes) -> None:
    """`tailscale serve` may announce one that the browser never sent."""
    answer = client.send(b"PUT /api/seen/x HTTP/1.1\r\n" + rest)
    assert answer.startswith(b"HTTP/1.1 403 ")  # not the owner: understood, then refused
    assert answer.count(b"HTTP/1.1 ") == 1


def test_a_disk_that_refuses_is_answered(client: Client, monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(state_dir: str, now: int) -> object:
        raise OSError(5, "Input/output error")

    monkeypatch.setitem(registry.READINGS, "server/usage", refuse)
    assert client.ask("/api/server/usage")[0].status == 500
    assert client.get("/api/history") == {"past": [], "actions": []}


def test_a_silent_connection_blocks_nobody(client: Client) -> None:
    with contextlib.ExitStack() as opened:
        for _ in range(MAX_SILENT + 4):
            opened.enter_context(socket.create_connection(("127.0.0.1", client.port)))
        started = time.monotonic()
        client.get("/api/state")
        assert time.monotonic() - started < 1

        last = opened.enter_context(socket.create_connection(("127.0.0.1", client.port)))
        client.get("/api/state")
        last.sendall(b"GET / HTTP/1.1\r\n\r\n")  # it speaks at last, and has its answer
        assert last.recv(12) == b"HTTP/1.1 403"


def test_the_site_stops_when_nobody_asks_anything() -> None:
    with socket.create_server(("127.0.0.1", 0)) as listener:
        serve(listener, lambda request: pytest.fail("nothing was asked"), idle_seconds=0.01)


def test_head_has_no_body(client: Client) -> None:
    response, body = client.ask("/icon.svg", method="HEAD")
    assert (response.status, response.getheader("Content-Length"), body) == (200, "6", b"")
    assert client.ask("/icon.svg", method="POST")[0].status == 405


def test_a_bug_is_answered_and_the_site_goes_on(
    client: Client, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def crash(state_dir: str, now: int) -> object:
        raise RuntimeError("private detail")

    monkeypatch.setitem(registry.READINGS, "server/usage", crash)
    response, body = client.ask("/api/server/usage")
    assert (response.status, body) == (500, b"")
    assert client.get("/api/history") == {"past": [], "actions": []}


def test_opening_the_page_wakes_the_collectors(client: Client, folders: Path) -> None:
    pipe = folders / "run/claude/wake"
    os.mkfifo(pipe)
    client.get("/api/state")  # nobody listens: the site does not wait
    listener = os.open(pipe, os.O_RDWR | os.O_NONBLOCK)
    try:
        client.ask("/")
        assert os.read(listener, 10) == b"\n"
        client.get("/api/history")
        with pytest.raises(BlockingIOError):
            os.read(listener, 10)
    finally:
        os.close(listener)


# The structure


def test_domains_do_not_import_each_other() -> None:
    names = {path.name for path in DOMAINS.iterdir() if (path / "__init__.py").exists()}
    assert names == {feed.source.domain for feed in registry.FEEDS}
    for name in names:
        for file in (DOMAINS / name).glob("*.py"):
            for node in ast.walk(ast.parse(file.read_text())):
                if isinstance(node, ast.ImportFrom) and node.module:
                    parts = node.module.split(".")
                    if parts[:2] == ["vps_dashboard", "domains"]:
                        assert parts[2] == name, f"{file} imports domain {parts[2]}"
