"""The parts of the program that holds the terminals: its messages, its memory, tmux, systemd."""

import os
import pwd
import socket
from pathlib import Path

import pytest

from tests.test_terminals import Frames, hidden_frame
from vps_dashboard.terminal import shell, tmux
from vps_dashboard.terminal.messages import Start
from vps_dashboard.terminal.processes import Account
from vps_dashboard.terminal.store import Store, kept
from vps_dashboard.terminal.tape import SLACK, Modes, Size, Tape
from vps_dashboard.terminal.websocket import (
    BINARY,
    CLOSE,
    PING,
    TEXT,
    BadMessage,
    Message,
    Reader,
    frame,
    welcome,
)

ME = pwd.getpwuid(os.getuid()).pw_name

# WebSocket


def test_the_answer_of_the_standard() -> None:
    """The example of https://www.rfc-editor.org/rfc/rfc6455#section-1.3"""
    said = welcome("dGhlIHNhbXBsZSBub25jZQ==", False)
    assert b"\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n" in said
    assert b"Extensions" not in said and said.endswith(b"\r\n\r\n")


@pytest.mark.parametrize("size", [0, 1, 125, 126, 65535, 65536, 200_000])
def test_messages_of_every_size(size: int) -> None:
    data = os.urandom(size)
    whole = hidden_frame(BINARY, data)
    reader = Reader(1 << 20, False)
    assert reader.feed(whole[:5]) == []
    assert reader.feed(whole[5:] + whole) == [Message(BINARY, data)] * 2
    assert Frames().feed(frame(BINARY, data)) == [(BINARY, data)]


def test_compressed_messages() -> None:
    text = b"the same line again and again\r\n" * 1000
    packed = frame(TEXT, text, deflates=True)
    assert len(packed) < 1000 and packed[0] & 0x40
    assert Frames().feed(packed) == [(TEXT, text)]
    noise = os.urandom(4000)  # it would be longer
    assert frame(TEXT, noise, deflates=True) == frame(TEXT, noise)

    body = packed[4:]
    hidden = bytearray(hidden_frame(TEXT, body))
    hidden[0] |= 0x40
    assert Reader(1 << 20, True).feed(bytes(hidden)) == [Message(TEXT, text)]
    with pytest.raises(BadMessage):  # it would take more memory than allowed
        Reader(20_000, True).feed(bytes(hidden))
    with pytest.raises(BadMessage):
        Reader(1 << 20, False).feed(bytes(hidden))


def test_a_message_in_pieces() -> None:
    first, second = bytearray(hidden_frame(TEXT, b"one ")), hidden_frame(0, b"two")
    first[0] &= 0x7F
    reader = Reader(100, False)
    assert reader.feed(bytes(first) + hidden_frame(PING, b"?")) == [Message(PING, b"?")]
    assert reader.feed(second) == [Message(TEXT, b"one two")]
    reader = Reader(6, False)
    reader.feed(bytes(first))
    with pytest.raises(BadMessage):
        reader.feed(second)


@pytest.mark.parametrize(
    "data",
    [
        frame(TEXT, b"not hidden"),
        hidden_frame(0, b"the end of nothing"),
        hidden_frame(3, b"unknown"),
        hidden_frame(CLOSE, b"x" * 126),
        hidden_frame(BINARY, b"x" * 101),
        b"\xf1" + hidden_frame(TEXT, b"x")[1:],
    ],
)
def test_what_is_not_a_message(data: bytes) -> None:
    with pytest.raises(BadMessage):
        Reader(100, False).feed(data)


# What a terminal has printed


def test_a_tape_forgets_its_start() -> None:
    tape = Tape(Size(80, 24), kept=1000)
    lines = b"".join(b"line %06d\r\n" % n for n in range(20_000))
    for start in range(0, len(lines), 777):
        tape.write(lines[start : start + 777])
    assert 900 < len(tape.data) <= 1000 + SLACK
    assert tape.end == len(lines) and tape.data == lines[tape.start :]
    assert tape.data.startswith(b"line ")
    assert tape.open(tape.end - 10, 0) == (tape.end - 10, "")  # it only misses the end
    assert tape.open(3, 1 << 20) == (tape.start, "")
    place, _ = tape.open(-1, 100)
    assert tape.end - 100 <= place and tape.read(place, 1000).startswith(b"line ")
    assert tape.open(tape.end + 1, 1 << 20)[0] == tape.start  # the page of another time


def test_what_was_set_before_is_set_again() -> None:
    tape = Tape(Size(80, 24), kept=100)
    tape.write(b"\x1b[?1049h\x1b[?1000;1006h\x1b[?25l\x1b[?2026h\x1b[>1u" + b"x" * 90 + b"\n")
    tape.write(b"y" * 80 + b"\n" + b"z" * SLACK + b"\n")
    assert tape.start > 0
    assert str(tape.modes) == "\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[?25l\x1b[>1u"
    tape.write(b"\x1b[?25h\n")
    _, modes = tape.open(-1, 0)
    assert modes.endswith("\x1b[?1006h\x1b[?25h\x1b[>1u")


def test_modes() -> None:
    modes = Modes()
    modes.read(b"\x1b[>1u\x1b[>5u\x1b[<u\x1b[=3u")
    assert modes.keyboard == [3]
    modes.read(b"\x1b[?2004h\x1bc")
    assert str(modes) == ""


def test_the_changes_of_size_keep_their_place() -> None:
    tape = Tape(Size(80, 24))
    tape.write(b"abc")
    tape.resize(Size(80, 24))
    tape.resize(Size(50, 30))
    tape.resize(Size(60, 30))  # nothing was printed between the two
    tape.write(b"defg")
    assert tape.sizes == [(0, (80, 24)), (3, (60, 30))]
    assert (tape.read(0, 100), tape.read(3, 100), tape.read(1, 1)) == (b"abc", b"defg", b"b")
    assert [tape.size_at(place) for place in (0, 2, 3, 7)] == [(80, 24)] * 2 + [(60, 30)] * 2


# tmux


def test_the_list_of_tmux(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tmux, "front_of", lambda shell: shell)
    account = Account(ME)
    here = os.getpid()
    rows = [
        ["$1", "study a", "1798000000", "1", "2", "0", "1", str(here), "/dev/pts/999"],
        ["$1", "study a", "1798000000", "1", "2", "1", "0", "0", ""],
        ["$1", "study a", "1798000000", "1", "2", "1", "1", str(here), "x"],
        ["$20", "other", "1798000100", "0", "1", "1", "1", str(here), ""],
        [str(here), "$1"],
        ["cut line"],
    ]
    found = tmux.Found({}, {}, {})
    tmux.read_list(account, "default", "\n".join("\t".join(row) for row in rows), found)
    assert found.clients == {here: f"{ME}/default/$1"}
    study, other = found.sessions.values()
    assert (study["id"], study["name"], study["windows"]) == (f"{ME}/default/$1", "study a", 2)
    assert (study["pages"], len(study["processes"]), other["pages"]) == (1, 2, 0)
    assert found.windows[study["id"]] == (here, "x", account)


def test_a_session_said_by_the_page() -> None:
    accounts = {ME: Account(ME)}
    place = tmux.place_of(f"{ME}/default/$12", accounts)
    assert place == (ME, f"/tmp/tmux-{os.getuid()}/default", "$12")  # noqa: S108
    for wrong in ("", ME, f"{ME}/default", f"{ME}/a/b/$1", f"{ME}/default/1", "x/default/$1"):
        assert tmux.place_of(wrong, accounts) is None


# The start of a shell


def asked(**words: str) -> Start:
    start = Start(
        do="start",
        ask=1,
        account=ME,
        folder="~/my work",
        tmux="no",
        name="$(id)",
        columns=80,
        rows=24,
    )
    return {**start, **words}  # type: ignore[typeddict-item]


def test_systemd_starts_the_shell() -> None:
    account = Account(ME)
    command = shell.start_command(asked(), account, None, "/dev/pts/7")
    assert command[0] == "/usr/bin/systemd-run"
    assert {"--property=PAMName=login", "--property=TTYPath=/dev/pts/7", f"--uid={ME}"} < set(
        command
    )
    assert f"--setenv=VPS_DASHBOARD_FOLDER={account.home}/my work" in command
    assert command[command.index("--") + 1 :] == ["/usr/bin/bash", "--rcfile", shell.RC, "-i"]
    assert Path(shell.RC).is_file()


def test_no_word_of_the_page_is_code() -> None:
    account = Account(ME)
    new = shell.program(asked(tmux="new"), account, None)
    assert new[2:] == [shell.NEW, "terminal", "$(id)", f"{account.home}/my work"]
    place = tmux.Place(ME, "/tmp/tmux-1/default", "$3")  # noqa: S108
    assert shell.program(asked(tmux="open"), account, place)[2:] == [
        shell.OPEN,
        "terminal",
        "/tmp/tmux-1/default",  # noqa: S108
        "$3",
    ]


# systemd keeps the terminals


def test_what_is_said_to_systemd(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    ours, its = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
    monkeypatch.setattr(Store, "reach", lambda self, path: its)
    path = tmp_path / "kept"
    path.write_text("still open")
    with path.open() as file:
        Store("/run/systemd/notify").keep("terminal-5", file.fileno())
    said, descriptors, _, _ = socket.recv_fds(ours, 1000, 4)
    assert said == b"FDSTORE=1\nFDNAME=terminal-5"
    with open(descriptors[0]) as copy:
        assert copy.read() == "still open"
    ours.close()
    Store(None).keep("terminal-5", 0)  # started by hand: nobody to tell


def test_what_systemd_gives_back(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(os, "set_inheritable", lambda number, value: None)
    given = kept({"LISTEN_FDS": "4", "LISTEN_FDNAMES": "entry:terminal-5:notes:terminal-9"})
    assert given == {"entry": [3], "terminal-5": [4], "notes": [5], "terminal-9": [6]}
    assert kept({}) == {}
