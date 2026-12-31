"""The messages of a page, both ways: https://www.rfc-editor.org/rfc/rfc6455

The connection comes from tailscaled, which carries it as it is, once the site has checked it.
"""

import base64
import hashlib
import zlib
from typing import NamedTuple

GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MORE, TEXT, BINARY, CLOSE, PING, PONG = 0x0, 0x1, 0x2, 0x8, 0x9, 0xA

FIN, DEFLATED, MASKED = 0x80, 0x40, 0x80
TAIL = b"\x00\x00\xff\xff"  # not sent: https://www.rfc-editor.org/rfc/rfc7692#section-7.2.1
WORTH_IT = 512  # bytes: a shorter message is not compressed
# Each message is compressed alone, so no memory is kept for a page.
ALONE = "permessage-deflate; server_no_context_takeover; client_no_context_takeover"


class BadMessage(Exception):
    pass


class Message(NamedTuple):
    kind: int
    data: bytes


def welcome(key: str, deflates: bool) -> bytes:
    accept = base64.b64encode(hashlib.sha1(key.encode() + GUID, usedforsecurity=False).digest())
    lines = [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        f"Sec-WebSocket-Accept: {accept.decode()}",
    ]
    if deflates:
        lines.append(f"Sec-WebSocket-Extensions: {ALONE}")
    return "\r\n".join([*lines, "", ""]).encode()


def frame(kind: int, data: bytes, deflates: bool = False) -> bytes:
    first = FIN | kind
    if deflates and len(data) >= WORTH_IT:
        packer = zlib.compressobj(3, wbits=-15)
        packed = packer.compress(data) + packer.flush(zlib.Z_SYNC_FLUSH)
        if len(packed) - len(TAIL) < len(data):
            first |= DEFLATED
            data = packed.removesuffix(TAIL)
    size = len(data)
    if size < 126:
        return bytes((first, size)) + data
    if size < 1 << 16:
        return bytes((first, 126)) + size.to_bytes(2) + data
    return bytes((first, 127)) + size.to_bytes(8) + data


class Reader:
    """Cut what arrives into messages."""

    def __init__(self, limit: int, deflates: bool) -> None:
        self.limit = limit  # of one message, in bytes: raised once the page has shown its pass
        self.deflates = deflates
        self.waiting = bytearray()
        self.kind = MORE  # of the message whose end has not come yet
        self.packed = False
        self.parts = bytearray()

    def feed(self, data: bytes) -> list[Message]:
        self.waiting += data
        found = []
        while (piece := self.next_frame()) is not None:
            if message := self.join(*piece):
                found.append(message)
        return found

    def next_frame(self) -> tuple[int, bytes] | None:
        data = self.waiting
        if len(data) < 2:
            return None
        first, second = data[0], data[1]
        if not second & MASKED:
            raise BadMessage("a page always hides its messages")
        size, start = second & 0x7F, 2
        if size > 125:
            start = 4 if size == 126 else 10
            if len(data) < start:
                return None
            size = int.from_bytes(data[2:start])
        if size > self.limit:
            raise BadMessage("the message is too long")
        if len(data) < start + 4 + size:
            return None
        mask = bytes(data[start : start + 4])
        hidden = data[start + 4 : start + 4 + size]
        del data[: start + 4 + size]
        whole = int.from_bytes(hidden) ^ int.from_bytes((mask * (size // 4 + 1))[:size])
        return first, whole.to_bytes(size)

    def join(self, first: int, data: bytes) -> Message | None:
        kind, last = first & 0x0F, bool(first & FIN)
        if first & 0x30 or (first & DEFLATED and not self.deflates):
            raise BadMessage("an extension that was not agreed")
        if kind >= CLOSE:  # it may come in the middle of a message
            if kind > PONG or not last or first & DEFLATED or len(data) > 125:
                raise BadMessage("not a control message")
            return Message(kind, data)
        if kind == MORE:
            if self.kind == MORE or first & DEFLATED:
                raise BadMessage("the end of nothing")
        elif kind > BINARY or self.kind != MORE:
            raise BadMessage("a message in the middle of another one")
        else:
            self.kind, self.packed = kind, bool(first & DEFLATED)
        self.parts += data
        if len(self.parts) > self.limit:
            raise BadMessage("the message is too long")
        if not last:
            return None
        message = Message(self.kind, self.unpack(bytes(self.parts)))
        self.kind = MORE
        self.parts.clear()
        return message

    def unpack(self, data: bytes) -> bytes:
        if not self.packed:
            return data
        try:
            whole = zlib.decompressobj(wbits=-15).decompress(data + TAIL, self.limit + 1)
        except zlib.error as error:
            raise BadMessage("it cannot be read") from error
        if len(whole) > self.limit:
            raise BadMessage("the message is too long")
        return whole
