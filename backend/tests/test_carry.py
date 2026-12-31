"""The site carries the commands of the page to the program that obeys, and keeps the theme."""

import json
import socket
import threading
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from tests.test_site import LOGIN, ME, PHONE, Client
from tests.test_site import client as client
from vps_dashboard.control.record import record
from vps_dashboard.site import app
from vps_dashboard.site.http import MAX_BODY

HERE = [*ME, ("Sec-Fetch-Site", "same-origin")]
HEAD = (
    "POST /api/control HTTP/1.1\r\nHost: x\r\nSec-Fetch-Site: same-origin\r\n"
    f"Tailscale-User-Login: {LOGIN}\r\nX-Forwarded-For: {PHONE}\r\n"
).encode()

type Answer = Callable[[bytes], bytes]


class Program:
    """Stands for vps-dashboard-control.

    Its connections are made by pairs: the sandbox where these tests are written refuses a socket
    with a path. The real one is tried by `deploy/probe.sh`, before the installation.
    """

    def __init__(self) -> None:
        self.heard: list[bytes] = []
        self.answer: Answer = lambda order: b'{"ok":true}'
        self.gate = threading.Event()
        self.gate.set()

    def connect(self, path: str, kind: socket.SocketKind) -> socket.socket:
        assert path.endswith("/control.sock")
        ours, its = socket.socketpair()
        threading.Thread(target=self.serve, args=(its,), daemon=True).start()
        return ours

    def serve(self, connection: socket.socket) -> None:
        with connection:
            order = b"".join(iter(lambda: connection.recv(1 << 16), b""))
            self.heard.append(order)
            self.gate.wait(10)
            connection.sendall(self.answer(order))


@pytest.fixture
def program(monkeypatch: pytest.MonkeyPatch) -> Iterator[Program]:
    program = Program()
    monkeypatch.setattr(app, "connect", program.connect)
    yield program
    program.gate.set()


def post(client: Client, body: bytes, head: bytes = HEAD) -> bytes:
    return client.send(head + f"Content-Length: {len(body)}\r\n\r\n".encode() + body)


def test_a_command_is_carried_as_it_came(client: Client, program: Program) -> None:
    order = '{"command":"é","proof":null}'.encode()
    answer = post(client, order)
    assert answer.startswith(b"HTTP/1.1 200 OK")
    assert answer.endswith(b'\r\n\r\n{"ok":true}')
    assert program.heard == [order]


def test_a_long_command_and_a_long_answer(client: Client, program: Program) -> None:
    program.answer = lambda order: order[::-1]
    order = bytes(range(256)) * (MAX_BODY // 256)
    assert post(client, order).partition(b"\r\n\r\n")[2] == order[::-1]
    too_long = f"Content-Length: {MAX_BODY + 1}\r\n\r\n".encode()
    assert client.send(HEAD + too_long).startswith(b"HTTP/1.1 413")
    assert len(program.heard) == 1


def test_a_command_sent_in_chunks(client: Client, program: Program) -> None:
    head = HEAD + b"Transfer-Encoding: chunked\r\n\r\n"
    answer = client.send(head + b'4\r\n{"a"\r\n00a;x=y\r\n:"bcdefgh"\r\n0\r\n\r\n')
    assert answer.startswith(b"HTTP/1.1 200 OK")
    assert program.heard == [b'{"a":"bcdefgh"']


@pytest.mark.parametrize(
    "rest",
    [
        b"Content-Length: 5\r\n\r\nabc",
        b"Content-Length: -1\r\n\r\n",
        b"Content-Length: 1\r\nContent-Length: 2\r\n\r\nab",
        "Content-Length: ²\r\n\r\n".encode(),
        b"Transfer-Encoding: chunked\r\n\r\nxyz\r\n",
        b"Transfer-Encoding: chunked\r\n\r\n3\r\nab",
        b"Transfer-Encoding: chunked\r\n\r\n" + b"1" * 100,
        b"Transfer-Encoding: chunked\r\n\r\n-1\r\n\r\n",
        b"Transfer-Encoding: chunked\r\n\r\nfffff\r\n",
    ],
)
def test_a_body_that_is_not_right(client: Client, program: Program, rest: bytes) -> None:
    assert client.send(HEAD + rest)[:12] in (b"HTTP/1.1 400", b"HTTP/1.1 413")
    assert program.heard == []
    assert client.get("/api/state")


def test_a_slow_command_blocks_nobody(client: Client, program: Program) -> None:
    program.gate.clear()
    answers: list[bytes] = []
    threads = [
        threading.Thread(target=lambda: answers.append(post(client, b"{}"))) for _ in range(3)
    ]
    for thread in threads:
        thread.start()
    for _ in range(5):
        assert client.get("/api/state")
    assert answers == []
    program.gate.set()
    for thread in threads:
        thread.join(10)
    assert [answer[:15] for answer in answers] == [b"HTTP/1.1 200 OK"] * 3


def test_nobody_else_can_send_a_command(client: Client, program: Program) -> None:
    for headers in (ME, [*ME, ("Sec-Fetch-Site", "cross-site")], HERE[1:], []):
        response, _ = client.ask("/api/control", headers, "POST")
        assert response.status == 403
    for method in ("GET", "PUT"):
        assert client.ask("/api/control", HERE, method)[0].status == 405
    assert program.heard == []


def test_the_program_is_away(client: Client) -> None:
    assert post(client, b"{}").startswith(b"HTTP/1.1 502")
    assert client.get("/api/state")


def test_the_program_was_stopped(client: Client, program: Program) -> None:
    program.answer = lambda order: b""
    assert post(client, b"{}").startswith(b"HTTP/1.1 502")


def test_the_browser_that_does_not_wait(client: Client, program: Program) -> None:
    program.gate.clear()
    with socket.create_connection(("127.0.0.1", client.port)) as connection:
        connection.sendall(HEAD + b"Content-Length: 2\r\n\r\n{}")
    program.gate.set()
    assert client.get("/api/state")
    assert post(client, b"{}").startswith(b"HTTP/1.1 200")


def test_history_has_the_commands(client: Client) -> None:
    record("server", "Backup started", "server")
    record("cluster", "Cancel job 1", "cluster", "It is over.")
    actions = client.get("/api/history")["actions"]
    assert [(item["title"], item["error"]) for item in actions] == [
        ("Cancel job 1", "It is over."),
        ("Backup started", None),
    ]


# The terminals


KEY = "dGhlIHNhbXBsZSBub25jZQ=="
OPEN = [
    *ME,
    ("Host", "vps.example.ts.net"),
    ("Origin", "https://vps.example.ts.net"),
    ("Connection", "Upgrade"),
    ("Upgrade", "websocket"),
    ("Sec-WebSocket-Version", "13"),
    ("Sec-WebSocket-Key", KEY),
    ("Sec-WebSocket-Extensions", "permessage-deflate; client_max_window_bits"),
]


@pytest.fixture
def holder(monkeypatch: pytest.MonkeyPatch) -> Iterator[socket.socket]:
    """Stands for vps-dashboard-terminal: its side of the socket."""
    ours, its = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)

    def connect(path: str, kind: socket.SocketKind) -> socket.socket:
        assert (path.rpartition("/")[2], kind) == ("terminal.sock", socket.SOCK_SEQPACKET)
        return its

    monkeypatch.setattr(app, "connect", connect)
    with ours, its:
        ours.settimeout(5)
        yield ours


def head(headers: list[tuple[str, str]], method: str = "GET") -> bytes:
    lines = [f"{method} /api/terminal HTTP/1.1", *(f"{name}: {value}" for name, value in headers)]
    return "\r\n".join([*lines, "", ""]).encode()


def test_the_connection_itself_goes_to_the_terminals(client: Client, holder: socket.socket) -> None:
    with socket.create_connection(("127.0.0.1", client.port), timeout=5) as page:
        page.sendall(head(OPEN))
        said, descriptors, _, _ = socket.recv_fds(holder, 4096, 4)
        assert json.loads(said) == {"key": KEY, "deflates": True}
        with socket.socket(fileno=descriptors[0]) as same:
            assert client.get("/api/state")  # the site goes on with the others
            page.sendall(b"typed")
            assert same.recv(100) == b"typed"
            same.sendall(b"printed")
            assert page.recv(100) == b"printed"
        assert page.recv(100) == b""  # the site has kept nothing


@pytest.mark.parametrize(
    ("name", "value", "status"),
    [
        ("Origin", "https://evil.example", 403),
        ("Origin", "http://vps.example.ts.net", 403),
        ("Origin", None, 403),
        ("X-Forwarded-For", "100.64.0.9", 403),
        ("Upgrade", "h2c", 405),
        ("Sec-WebSocket-Version", "8", 405),
        ("Sec-WebSocket-Key", "short", 405),
        ("Sec-WebSocket-Key", None, 405),
    ],
)
def test_a_connection_that_is_not_handed_over(
    client: Client, holder: socket.socket, name: str, value: str | None, status: int
) -> None:
    headers = [(key, value if key == name else old) for key, old in OPEN]
    said = client.send(head([(key, new) for key, new in headers if new is not None]))
    assert said.startswith(f"HTTP/1.1 {status}".encode())
    assert client.send(head(OPEN, "POST")).startswith(b"HTTP/1.1 405")
    holder.setblocking(False)
    with pytest.raises(BlockingIOError):
        holder.recv(100)


def test_the_program_of_the_terminals_is_away(client: Client) -> None:
    assert client.send(head(OPEN)).startswith(b"HTTP/1.1 502")


def test_the_page_may_open_its_own_connection(client: Client) -> None:
    def policy(host: str) -> str:
        lines = ["GET / HTTP/1.1", f"Host: {host}", *(f"{name}: {value}" for name, value in ME)]
        said = client.send("\r\n".join([*lines, "", ""]).encode()).decode()
        return next(line for line in said.split("\r\n") if line.startswith("Content-Security"))

    assert "connect-src 'self' wss://vps.example.ts.net;" in policy("vps.example.ts.net")
    assert "connect-src 'self';" in policy("x; script-src *")


# The theme


def page(client: Client, *cookies: str) -> bytes:
    return client.ask("/", [*ME, *(("Cookie", cookie) for cookie in cookies)])[1]


def test_the_page_opens_in_the_chosen_colours(client: Client, folders: Path) -> None:
    (folders / "web/index.html").write_text('<html lang="en"><script><!--state--></script>')
    assert page(client).startswith(b'<html lang="en">')
    for theme in ("light", "dark"):
        response, _ = client.ask(f"/api/theme/{theme}", HERE, "PUT")
        cookie = response.getheader("Set-Cookie") or ""
        assert response.status == 204
        assert cookie.startswith(f"theme={theme}; Max-Age=34560000; Path=/; Secure; HttpOnly")
        shown = page(client, f"a=b; {cookie.partition(';')[0]}")
        assert shown.startswith(f'<html data-theme="{theme}" lang="en">'.encode())
    cookie = client.ask("/api/theme/auto", HERE, "PUT")[0].getheader("Set-Cookie") or ""
    assert "Max-Age=0" in cookie


def test_a_strange_theme_is_nothing(client: Client) -> None:
    for name in ("", "blue", "dark/x", "%0d%0aX:1"):
        assert client.ask(f"/api/theme/{name}", HERE, "PUT")[0].status == 404
    assert client.ask("/api/theme/dark", ME, "PUT")[0].status == 403
    assert client.ask("/api/theme/dark", HERE)[0].status == 405
    for cookie in ('theme="><script>', "theme=blue", "xtheme=dark", "theme=dark2"):
        assert b"data-theme" not in page(client, cookie)
