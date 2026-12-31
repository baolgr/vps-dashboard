"""The program that holds everybody's terminals, against what may be harmful around it.

`research` is less trusted than `me`: its files, its tmux, and what its programs print. The site
may be wrong too, and a page may have no pass.
"""

import json
import os
import socket
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from tests.test_terminals import KEY, ME, Make, enter, until
from tests.test_terminals import home as home
from tests.test_terminals import make as make
from vps_dashboard.core.access import hash_of
from vps_dashboard.terminal import main, shell, tmux, websocket
from vps_dashboard.terminal.loop import READ, Loop
from vps_dashboard.terminal.processes import Account, Runner
from vps_dashboard.terminal.tape import Size, Tape

HERE = os.getpid()


class Listener:
    def __init__(self, given: socket.socket) -> None:
        self.given = given

    def accept(self) -> tuple[socket.socket, None]:
        return self.given, None


def frame(kind: int, data: bytes) -> bytes:
    return bytes((0x80 | kind, 0x80 | len(data))) + bytes(4) + data  # a mask of zeros


@contextmanager
def stranger(holder: main.Holder) -> Iterator[main.Page]:
    ours, its = socket.socketpair()
    with ours:
        yield holder.receive(its, KEY, False)


def pane(id: str = "$1", pages: str = "1", shell: str = str(HERE), terminal: str = "") -> str:
    return "\t".join([id, "a name", "1798000000", pages, "1", "1", "1", shell, terminal])


def listed(*lines: str) -> tmux.Found:
    found = tmux.Found({}, {}, {})
    tmux.read_list(Account(ME), "default", "\n".join(lines), found)
    return found


# The server of tmux of an account


@pytest.mark.parametrize("pages", ["many", "²", "-1", "", "1" * 30])
def test_a_number_that_is_not_one(pages: str) -> None:
    assert len(listed(pane(pages=pages), pane("$2")).sessions) == 1


def test_a_path_that_is_not_a_terminal(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    opened: list[object] = []
    monkeypatch.setattr(
        "vps_dashboard.terminal.processes.os.open", lambda *words: opened.append(words)
    )
    for terminal in ("/dev/pts/../../etc/passwd", "/dev/pts/", "/dev/pts/1/../2", "/dev/pts/²"):
        assert listed(pane(terminal=terminal)).sessions
    assert not opened
    assert not listed(pane(terminal="/dev/pts/\0")).sessions


def test_the_processes_of_somebody_else() -> None:
    """Process 1 belongs to root, or to nobody that we know."""
    found = tmux.Found({}, {}, {})
    account = Account(ME)
    account.id += 1  # so none of ours is of this account
    said = "\n".join([pane(), f"{HERE}\t$1"])
    tmux.read_list(account, "default", said, found)
    (session,) = found.sessions.values()
    assert (session["processes"], session["inside"]["process"], found.clients) == ([], 0, {})


def test_a_session_of_an_account_is_not_shown_in_the_terminal_of_another_one(
    make: Make, monkeypatch: pytest.MonkeyPatch
) -> None:
    holder = make()
    ours, its = shell.open_terminal(Size(80, 24))
    terminal = main.Terminal(7, "", ME, 1, ours, Tape(Size(80, 24)))
    holder.add(terminal)
    monkeypatch.setattr("vps_dashboard.terminal.main.os.tcgetpgrp", lambda _: HERE)
    for owner, session in (("research", None), (ME, f"{ME}/default/$1")):
        id = f"{owner}/default/$1"
        holder.tmux = tmux.Found({}, {HERE: id}, {id: (HERE, "", Account(ME))})
        holder.look_at(terminal)
        assert terminal.session == session
    os.close(its)


def test_a_list_that_never_ends(monkeypatch: pytest.MonkeyPatch) -> None:
    found = listed(*(pane(f"${number}") for number in range(5000)))
    assert len(found.sessions) == tmux.MAX_SESSIONS


def test_a_folder_full_of_sockets(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tmux, "SOCKETS", str(tmp_path))
    folder = tmp_path / f"tmux-{os.getuid()}"
    folder.mkdir()
    for number in range(300):
        (folder / f"file-{number}").touch()
    assert tmux.sockets_of(Account(ME)) == []


def answer_of(command: list[str], most: int = 1 << 16, account: Account | None = None) -> Any:
    loop, heard = Loop(), []
    Runner(loop).run(command, lambda *words: heard.append(words), account, most)
    end = time.monotonic() + 5
    while not heard and time.monotonic() < end:
        loop.turn(0.05)
    assert not loop.calls
    return heard[0] if heard else None


def test_a_program_that_talks_too_much_or_leaves_its_group() -> None:
    code, said, problem = answer_of(["/usr/bin/yes"], 1 << 18)
    assert (code, said, len(problem)) == (-9, b"", 4096)
    # Another process keeps the pipe open, out of reach: it is not listened to any more.
    escape = "setsid sh -c 'for i in $(seq 40); do echo x; sleep 0.1; done' & exec yes"
    assert answer_of(["/bin/sh", "-c", escape])[0] == -9


def test_tmux_cannot_start_another_program() -> None:
    """Its server may ask it to: see `MSG_SHELL` in https://github.com/tmux/tmux/blob/3.6/client.c"""
    started = "import os\ntry: os.fork()\nexcept OSError: print('no')\nelse: print('yes')"
    assert answer_of(["/usr/bin/python3", "-c", started], account=Account(ME)) == (0, b"no\n", b"")


def test_a_command_that_cannot_be_written() -> None:
    assert answer_of(["/bin/echo", "\ud800"])[0] == 127


# What a program prints


def test_modes_that_do_not_exist() -> None:
    tape = Tape(Size(80, 24), kept=1000)
    tape.write(b"\x1b[?2004h")
    for start in range(0, 200_000, 5000):
        tape.write(b"".join(b"\x1b[?%dh" % number for number in range(start, start + 5000)))
    tape.write(b"\x1b[?1049h" + b"x" * 100_000)
    assert len(tape.modes.private) <= 64 and tape.modes.private[1049]


# A page without a pass


@pytest.mark.parametrize("secret", ['"\\ud800"', '""', '"wrong"'])
def test_a_wrong_pass_ends_the_connection(make: Make, secret: str) -> None:
    holder = make()
    with stranger(holder) as page:
        holder.read(page, frame(websocket.TEXT, b'{"do":"pass","secret":%s}' % secret.encode()))
        assert page.is_closed and not holder.pages
    assert hash_of("\ud800")


def test_answers_that_nobody_reads(make: Make) -> None:
    holder = make()
    with stranger(holder) as page:
        for _ in range(200):
            holder.read(page, frame(websocket.PING, b"x" * 100) * 100)
        assert page.is_closed and page.queued < 10_000


# The site


def given(holder: main.Holder, said: bytes, *descriptors: int) -> None:
    ours, its = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
    with ours:
        socket.send_fds(ours, [said], list(descriptors))
        holder.greet(Listener(its))  # type: ignore[arg-type]


def test_what_the_site_gives_may_be_anything(make: Make, tmp_path: Path) -> None:
    holder = make()
    good = json.dumps({"key": KEY, "deflates": False}).encode()
    with open(tmp_path / "file", "wb") as file:
        before = len(os.listdir("/proc/self/fd"))
        for said, descriptors in (
            (good, [file.fileno()]),
            (good, [file.fileno()] * 3),
            (good, []),
            (b"[]", [file.fileno()]),
            (b"\xff", [file.fileno()]),
            (b"", []),
        ):
            given(holder, said, *descriptors)
        assert len(os.listdir("/proc/self/fd")) == before
    assert not holder.pages and holder.callers == 0


def test_a_site_that_says_nothing_makes_nobody_wait(make: Make) -> None:
    now = [0.0]
    holder = make()
    holder.loop.clock = lambda: now[0]
    pairs = [
        socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET) for _ in range(main.MAX_PAGES + 1)
    ]
    start = time.monotonic()
    for _, its in pairs:
        holder.greet(Listener(its))  # type: ignore[arg-type]
    assert time.monotonic() - start < 0.5
    assert holder.callers == main.MAX_PAGES and pairs[-1][1].fileno() == -1
    now[0] = 3
    holder.loop.turn(0)
    assert holder.callers == 0
    for ours, _ in pairs:
        ours.close()


def test_a_connection_that_the_site_makes_wait(make: Make) -> None:
    """It may still have the connection, and what makes it wait belongs to both."""
    holder = make()
    ours, its = socket.socketpair()
    copy = its.dup()
    page = holder.receive(its, KEY, False)
    page.hash = "x"
    copy.setblocking(True)
    start = time.monotonic()
    for _ in range(3000):
        holder.push(page, b"x" * 1000)
    assert time.monotonic() - start < 2 and page.queued > 1 << 20
    copy.close()
    ours.close()


# After a fault


def test_after_a_crash_a_terminal_still_belongs_to_its_account(make: Make) -> None:
    holder = make()
    holder.accounts["research"] = Account(ME)
    pairs = [shell.open_terminal(Size(80, 24)) for _ in range(3)]
    names = ("terminal-7-research", "terminal-8", "terminal-9-somebody")
    holder.restore({name: [ours] for name, (ours, _) in zip(names, pairs, strict=True)})
    assert [(item.id, item.account) for item in holder.terminals.values()] == [(7, "research")]
    for _, its in pairs:
        os.close(its)


def test_after_a_fault_the_door_opens_again(capsys: pytest.CaptureFixture[str]) -> None:
    now = [0.0]
    loop, heard = Loop(lambda: now[0], goes_on=True), []
    ours, its = socket.socketpair()

    def hear(events: int) -> None:
        heard.append(events)
        if len(heard) == 1:
            raise ZeroDivisionError
        loop.forget(its.fileno())

    with ours, its:
        loop.watch(its.fileno(), READ, hear)
        ours.send(b"x")
        for seconds, times in ((0, 1), (1, 1), (6, 1), (6, 2), (12, 2)):
            now[0] = seconds
            loop.turn(0)
            assert len(heard) == times
        loop.watch(its.fileno(), READ, hear)
        heard.clear()
        loop.turn(0)
        loop.forget(its.fileno())  # closed while it rests
    assert not loop.calls and capsys.readouterr().err.count("\nZeroDivisionError") == 2


def test_a_fault_ends_neither_the_loop_nor_the_others(
    make: Make, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    holder = make()
    holder.loop.goes_on = True
    good, bad = enter(holder), enter(holder)

    def fail(*_: object) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(holder, "type", fail)
    bad.type(1, b"x")
    until(holder, good, true=lambda: len(holder.pages) == 1)
    calls: list[Callable[[], object]] = [fail, lambda: calls.clear()]
    for call in list(calls):
        holder.loop.later(0, call)  # type: ignore[arg-type]
    until(holder, good, true=lambda: not calls)
    assert capsys.readouterr().err.count("\nZeroDivisionError") == 2
