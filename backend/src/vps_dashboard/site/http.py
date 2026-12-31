"""A very small HTTP server for one user, behind tailscaled.

One request per connection, one after the other, nothing kept in between. The only client is
tailscaled, on this machine: it holds the connections of the browser (HTTP/2, TLS) and sends each
request here in one piece, so a slow phone does not block the next request.
"""

import contextlib
import select
import socket
import sys
from collections.abc import Callable
from typing import NamedTuple

MAX_HEAD = 32 << 10
MAX_BODY = 256 << 10
TIMEOUT = 10  # seconds, for a client that stops in the middle
MAX_SILENT = 16  # connections that wait before they ask something: the oldest are closed
SEND_BUFFER = 1 << 20  # an answer that fits in it never waits for a slow phone

STATUS = {
    200: "OK",
    204: "No Content",
    400: "Bad Request",
    403: "Forbidden",
    404: "Not Found",
    405: "Method Not Allowed",
    413: "Content Too Large",
    500: "Internal Server Error",
    502: "Bad Gateway",
}


class Request(NamedTuple):
    method: str
    path: str
    query: str
    headers: list[tuple[str, str]]  # names in lower case
    body: bytes = b""

    def values(self, name: str) -> list[str]:
        return [value for key, value in self.headers if key == name]

    def accepts(self, encoding: str) -> bool:
        offered = ",".join(self.values("accept-encoding")).split(",")
        return encoding in (item.partition(";")[0].strip() for item in offered)


class Response(NamedTuple):
    status: int
    body: bytes = b""
    headers: dict[str, str] = {}  # noqa: RUF012 (never changed)


class Relay(NamedTuple):
    """The answer of another program, which can take a while: the site serves others meanwhile."""

    program: socket.socket  # it closes the connection once it has said everything
    finish: Callable[[bytes], Response]


class Handover(NamedTuple):
    """The connection itself goes to another program, which answers and goes on talking."""

    program: socket.socket
    words: bytes  # what this program must know


type Handler = Callable[[Request], Response | Relay | Handover]


class BadRequest(Exception):
    status = 400


class TooLarge(BadRequest):
    status = 413


class Pending(NamedTuple):
    client: socket.socket
    relay: Relay
    said: bytearray


def serve(listener: socket.socket, handler: Handler, idle_seconds: float | None = None) -> None:
    """Return when nobody asks anything for `idle_seconds`: systemd starts the site again."""
    listener.setblocking(False)
    poll = select.poll()
    poll.register(listener, select.POLLIN)
    silent: dict[int, socket.socket] = {}  # connected, but nothing asked yet: they block nobody
    pending: dict[int, Pending] = {}  # by the connection to the program that must answer
    try:
        while (
            ready := poll.poll(None if idle_seconds is None else idle_seconds * 1000)
        ) or pending:
            for number, _ in ready:
                if number in silent:
                    poll.unregister(number)
                    client = silent.pop(number)
                    if relay := talk(client, handler):
                        pending[relay.program.fileno()] = Pending(client, relay, bytearray())
                        poll.register(relay.program, select.POLLIN)
                elif number in pending:
                    if hear(pending[number]):
                        poll.unregister(number)
                        end(pending.pop(number))
                elif number == listener.fileno():
                    with contextlib.suppress(BlockingIOError):  # it is already gone
                        connection, _ = listener.accept()
                        silent[connection.fileno()] = connection
                        poll.register(connection, select.POLLIN)
                    if len(silent) > MAX_SILENT:
                        oldest = next(iter(silent))
                        poll.unregister(oldest)
                        silent.pop(oldest).close()
    finally:
        for connection in silent.values():
            connection.close()


def talk(connection: socket.socket, handler: Handler) -> Relay | None:
    """Close the connection, unless its answer comes from another program."""
    relay = None
    try:
        connection.settimeout(TIMEOUT)
        connection.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, SEND_BUFFER)
        relay = answer(connection, handler)
    except OSError as error:  # the client is gone
        print(f"connection lost: {error}", file=sys.stderr)
    if relay is None:
        connection.close()
    return relay


def answer(connection: socket.socket, handler: Handler) -> Relay | None:
    try:
        request = read_request(connection)
    except BadRequest as error:
        connection.sendall(encode(Response(error.status), head_only=False))
        return None
    if request is None:
        return None
    head_only = request.method == "HEAD"
    try:
        response = handler(request._replace(method="GET") if head_only else request)
    except Exception:
        sys.excepthook(*sys.exc_info())
        response = Response(500)
    if isinstance(response, Relay):
        return response
    if isinstance(response, Handover):
        with response.program:
            socket.send_fds(response.program, [response.words], [connection.fileno()])
        return None  # closed here, but not there
    connection.sendall(encode(response, head_only))
    return None


def hear(waiting: Pending) -> bool:
    """True once the program has said everything, or stopped."""
    try:
        piece = waiting.relay.program.recv(1 << 16)
    except OSError:
        piece = b""
    waiting.said.extend(piece)
    return not piece


def end(waiting: Pending) -> None:
    with waiting.client, waiting.relay.program:
        try:
            response = waiting.relay.finish(bytes(waiting.said))
        except Exception:
            sys.excepthook(*sys.exc_info())
            response = Response(502)
        try:
            waiting.client.sendall(encode(response, head_only=False))
        except OSError as error:  # the client did not wait: the command was still obeyed
            print(f"connection lost: {error}", file=sys.stderr)


def encode(response: Response, head_only: bool) -> bytes:
    lines = [
        f"HTTP/1.1 {response.status} {STATUS[response.status]}",
        "Connection: close",
        *(f"{name}: {value}" for name, value in response.headers.items()),
    ]
    if response.status != 204:
        lines.append(f"Content-Length: {len(response.body)}")
    head = "\r\n".join(lines).encode("latin-1") + b"\r\n\r\n"
    return head if head_only else head + response.body


def read_request(connection: socket.socket) -> Request | None:
    """None when the client closes without asking anything."""
    data = b""
    while b"\r\n\r\n" not in data:
        if len(data) > MAX_HEAD:
            raise BadRequest
        piece = connection.recv(8192)
        if not piece:
            if data:
                raise BadRequest
            return None
        data += piece
    head, _, rest = data.partition(b"\r\n\r\n")
    request = parse_head(head)
    if request.method != "POST":  # nobody reads the body of another request, and nothing follows it
        return request
    return request._replace(body=read_body(connection, request, rest))


def read_body(connection: socket.socket, request: Request, data: bytes) -> bytes:
    """tailscaled gives its length, or sends it in chunks when the browser has not said it."""
    if request.values("transfer-encoding") == ["chunked"]:
        body = b""
        while True:
            size, data = read_line(connection, data)
            try:
                length = int(size.partition(b";")[0], 16)
            except ValueError:
                raise BadRequest from None
            if not 0 <= length <= MAX_BODY - len(body):
                raise TooLarge
            if not length:
                return body
            data = read_until(connection, data, length + 2)
            body += data[:length]
            data = data[length + 2 :]
    lengths = request.values("content-length") or ["0"]
    if len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdigit():
        raise BadRequest
    if int(lengths[0]) > MAX_BODY:
        raise TooLarge
    return read_until(connection, data, int(lengths[0]))[: int(lengths[0])]


def read_until(connection: socket.socket, data: bytes, length: int) -> bytes:
    pieces, count = [data], len(data)
    while count < length:
        piece = connection.recv(1 << 16)
        if not piece:
            raise BadRequest
        pieces.append(piece)
        count += len(piece)
    return b"".join(pieces)


def read_line(connection: socket.socket, data: bytes) -> tuple[bytes, bytes]:
    while b"\r\n" not in data:
        if len(data) > 64:
            raise BadRequest
        data = read_until(connection, data, len(data) + 1)
    line, _, rest = data.partition(b"\r\n")
    return line, rest


def parse_head(head: bytes) -> Request:
    first, *lines = head.decode("latin-1").split("\r\n")
    try:
        method, target, version = first.split(" ")
    except ValueError:
        raise BadRequest from None
    if version not in ("HTTP/1.1", "HTTP/1.0") or not target.startswith("/"):
        raise BadRequest
    headers = []
    for line in lines:
        name, colon, value = line.partition(":")
        if not colon or not name or name != name.strip():  # a space here can hide a header
            raise BadRequest
        headers.append((name.lower(), value.strip()))
    path, _, query = target.partition("?")
    return Request(method, path, query, headers)
