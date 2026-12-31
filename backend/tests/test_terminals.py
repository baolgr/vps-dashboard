"""The program that holds the terminals, with real shells. Only systemd is replaced."""

import contextlib
import json
import os
import pwd
import socket
import sys
import time
import zlib
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, ClassVar

import pytest

from vps_dashboard.core.access import PASSES, Pass, hash_of
from vps_dashboard.terminal import main, processes, shell, tmux, websocket
from vps_dashboard.terminal.loop import Loop
from vps_dashboard.terminal.messages import ANSWERED, TYPED, Start
from vps_dashboard.terminal.processes import Account
from vps_dashboard.terminal.store import Store

SECRET = "drawn at random"  # noqa: S105
ME = pwd.getpwuid(os.getuid()).pw_name
KEY = "dGhlIHNhbXBsZSBub25jZQ=="

# What systemd-run does with a terminal: a new session, whose keyboard and screen it is. Ctrl-C
# works there, even when a shell has started the tests with "&", and so has them ignore it.
START = """
import fcntl, os, signal, sys, termios
for number in (signal.SIGINT, signal.SIGQUIT):
    signal.signal(number, signal.SIG_DFL)
if os.fork():
    os._exit(0)
os.setsid()
terminal = os.open(sys.argv[1], os.O_RDWR)
fcntl.ioctl(terminal, termios.TIOCSCTTY, 0)
for number in range(3):
    os.dup2(terminal, number)
os.closerange(3, 100)
environment = {"PATH": "/usr/bin:/bin", "TERM": "xterm-256color", "HOME": sys.argv[2],
    "LC_ALL": "C.UTF-8", "VPS_DASHBOARD_FOLDER": sys.argv[3]}
os.chdir("/")
os.execvpe(sys.argv[4], sys.argv[4:], environment)
"""


class Frames:
    """What a browser does with the frames of the program."""

    def __init__(self) -> None:
        self.data = b""

    def feed(self, data: bytes) -> list[tuple[int, bytes]]:
        self.data += data
        found = []
        while len(self.data) >= 2:
            first, size, start = self.data[0], self.data[1], 2
            assert size < 128  # a server never hides its messages
            if size > 125:
                start = 4 if size == 126 else 10
                size = int.from_bytes(self.data[2:start])
            if len(self.data) < start + size:
                break
            body = self.data[start : start + size]
            if first & 0x40:
                body = zlib.decompressobj(wbits=-15).decompress(body + b"\x00\x00\xff\xff")
            found.append((first & 0x0F, body))
            self.data = self.data[start + size :]
        return found


def hidden_frame(kind: int, data: bytes) -> bytes:
    mask, size = os.urandom(4), len(data)
    if size < 126:
        length = bytes((0x80 | size,))
    elif size < 1 << 16:
        length = bytes((0x80 | 126,)) + size.to_bytes(2)
    else:
        length = bytes((0x80 | 127,)) + size.to_bytes(8)
    hidden = bytes(byte ^ mask[place % 4] for place, byte in enumerate(data))
    return bytes((0x80 | kind,)) + length + mask + hidden


class Device:
    """Stands for the page of a phone."""

    made: ClassVar[list[Device]] = []

    def __init__(self, holder: main.Holder, deflates: bool = False) -> None:
        self.socket, its = socket.socketpair()
        self.made.append(self)
        self.page = holder.receive(its, KEY, deflates)
        self.said: list[dict[str, Any]] = []
        self.screens: dict[int, bytearray] = {}
        self.starts: dict[int, int] = {}  # the place of the first byte of each screen
        self.waiting = b""
        self.frames: Frames | None = None

    def send(self, kind: int, data: bytes) -> None:
        self.socket.setblocking(True)
        self.socket.sendall(hidden_frame(kind, data))

    def ask(self, do: str, **words: Any) -> None:
        self.send(websocket.TEXT, json.dumps({"do": do, **words}).encode())

    def type(self, id: int, text: bytes, who: int = TYPED) -> None:
        self.send(websocket.BINARY, id.to_bytes(4) + bytes((who,)) + text)

    def read(self) -> None:
        self.socket.setblocking(False)
        try:
            while data := self.socket.recv(1 << 20):
                self.waiting += data
        except BlockingIOError:
            pass
        if self.frames is None:
            head, end, rest = self.waiting.partition(b"\r\n\r\n")
            if not end:
                return
            assert head.startswith(b"HTTP/1.1 101 ")
            self.frames, self.waiting = Frames(), rest
        for kind, body in self.frames.feed(self.waiting):
            self.hear(kind, body)
        self.waiting = b""

    def hear(self, kind: int, body: bytes) -> None:
        if kind == websocket.TEXT:
            message = json.loads(body)
            self.said.append(message)
            if message["say"] == "begin":
                self.begin(message["id"], message["place"], message["fresh"])
        elif kind == websocket.BINARY:
            self.screens.setdefault(int.from_bytes(body[:4]), bytearray()).extend(body[4:])

    def begin(self, id: int, place: int, fresh: bool) -> None:
        """What follows may repeat what was still on its way."""
        if fresh:
            self.starts[id], self.screens[id] = place, bytearray()
        else:
            del self.screens.setdefault(id, bytearray())[
                place - self.starts.setdefault(id, place) :
            ]

    def last(self, say: str) -> dict[str, Any] | None:
        return next((message for message in reversed(self.said) if message["say"] == say), None)

    def screen(self, id: int) -> str:
        return self.screens.get(id, bytearray()).decode(errors="replace")


type Make = Callable[..., main.Holder]


@pytest.fixture
def home(tmp_path: Path) -> Path:
    home = tmp_path / "home"
    home.mkdir()
    (home / ".profile").write_text("PS1='$ '\ncame_from=profile\n")
    return home


@pytest.fixture
def make(folders: Path, home: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Make]:
    let_in(folders)
    (folders / "state/files").mkdir()
    made: list[main.Holder] = []

    def start_command(asked: Start, account: Account, place: Any, terminal: str) -> list[str]:
        words = shell.program(asked, account, place)
        folder = shell.folder(asked, account)
        return [sys.executable, "-c", START, terminal, str(home), folder, *words]

    monkeypatch.setattr(shell, "start_command", start_command)

    def make(store: Store | None = None, **settings: Any) -> main.Holder:
        account = Account(ME)
        account.home = str(home)
        state_dir = str(folders / "state")
        holder = main.Holder(Loop(), state_dir, [account], store or Store(None), **settings)
        made.append(holder)
        return holder

    yield make
    for device in Device.made:
        device.socket.close()
    Device.made.clear()
    for holder in made:
        for page in list(holder.pages):
            holder.close(page)
        for terminal in list(holder.terminals.values()):
            holder.end(terminal)


def let_in(folders: Path, seconds: int = 3600) -> None:
    now = int(time.time())
    item = Pass(hash=hash_of(SECRET), device="iPhone", since=now, until=now + seconds)
    (folders / "state" / PASSES).write_text(json.dumps([item]))


def until(holder: main.Holder, *devices: Device, true: Callable[[], object]) -> None:
    end = time.monotonic() + 10
    while not true():
        assert time.monotonic() < end, [
            (device.said[-3:], {id: bytes(screen[-300:]) for id, screen in device.screens.items()})
            for device in devices
        ]
        holder.loop.turn(0.02)
        for device in devices:
            device.read()


def enter(holder: main.Holder, deflates: bool = False) -> Device:
    device = Device(holder, deflates)
    device.ask("pass", secret=SECRET)
    until(holder, device, true=lambda: device.last("all"))
    return device


def ask_start(device: Device, **words: Any) -> None:
    asked = {"ask": 1, "account": ME, "folder": "", "tmux": "no", "name": "", **words}
    device.ask("start", columns=80, rows=24, **asked)


def start(holder: main.Holder, device: Device, **words: Any) -> int:
    ask_start(device, **words)
    until(holder, device, true=lambda: device.last("done"))
    done = device.last("done")
    assert done
    return int(done["id"])


def watch(device: Device, id: int, place: int = -1, columns: int = 80, rows: int = 24) -> None:
    device.ask("watch", id=id, place=place, wanted=1 << 20, columns=columns, rows=rows)


def ready(holder: main.Holder, device: Device, **words: Any) -> int:
    """A terminal whose shell waits for a command, on the screen of this device."""
    id = start(holder, device, **words)
    watch(device, id)
    until(holder, device, true=lambda: "133;B" in device.screen(id) and seen(holder, id)["free"])
    return id


def seen(holder: main.Holder, id: int) -> dict[str, Any]:
    return dict(holder.terminals[id].seen)


# Below, what is typed is never written as it is printed: the terminal shows both.


def test_a_command_is_typed_and_its_output_comes_back(make: Make) -> None:
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    device.type(id, b"echo $((40 + 2)) $came_from $COLUMNS\r")
    until(holder, device, true=lambda: "42 profile 80\r\n" in device.screen(id))
    # The marks of a command: where it is typed, where it starts to print, and how it ended.
    device.type(id, b"false\r")
    until(holder, device, true=lambda: "\x1b]133;D;1\x07" in device.screen(id))
    assert "\x1b]133;C\x07" in device.screen(id)


def written(holder: main.Holder, device: Device, id: int, to: str, text: str) -> str:
    """What the program says of a text: "" when it is typed."""
    known = len(device.said)
    device.ask("write", ask=7, id=id, text=text, runs=True, to=to)

    def answer() -> dict[str, Any] | None:
        return next((one for one in device.said[known:] if one.get("ask") == 7), None)

    until(holder, device, true=answer)
    said = answer()
    assert said and said["say"] in ("done", "refused")
    return str(said.get("why", ""))


def test_a_text_is_only_typed_for_who_it_was_written_for(make: Make, home: Path) -> None:
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    tape = holder.terminals[id].tape
    for wrong, why in (("password", "Nobody asks"), ("agent", "has ended")):
        assert why in written(holder, device, id, wrong, "echo not''hing")
    assert not written(holder, device, id, "shell", "echo $((40 + 2))")
    until(holder, device, true=lambda: "42\r\n" in device.screen(id))
    until(holder, device, true=lambda: seen(holder, id)["free"])

    device.type(id, b"read -s given\r")
    until(holder, device, true=lambda: seen(holder, id)["typing"] == "hidden")
    before = seen(holder, id)
    assert "does not wait" in written(holder, device, id, "shell", "echo not''hing")
    assert "A password is asked" in written(holder, device, id, "anyone", "echo not''hing")
    assert not written(holder, device, id, "password", "open sesame")
    until(holder, device, true=lambda: seen(holder, id)["typing"] == "read")
    # It has just given up, and nobody has looked again: the shell would show it, and keep it.
    holder.terminals[id].seen = before  # type: ignore[assignment]
    assert "Nobody asks" in written(holder, device, id, "password", "open sesame")
    device.type(id, b'echo "<$given>"\r')
    until(holder, device, true=lambda: "<open sesame>\r\n" in device.screen(id))
    assert tape.data.count(b"sesame") == 1
    assert b"nothing" not in tape.data

    agent = home / "claude"
    agent.write_text("#!/usr/bin/bash\nread -r line && echo heard ${#line}\n")
    agent.chmod(0o755)
    device.type(id, b"~/claude\r")
    until(holder, device, true=lambda: seen(holder, id)["program"] == "claude")
    assert not written(holder, device, id, "agent", "touch the tests")
    until(holder, device, true=lambda: "heard 15\r\n" in device.screen(id))
    until(holder, device, true=lambda: seen(holder, id)["free"])
    assert "has ended" in written(holder, device, id, "agent", "rm -r build")
    holder.end(holder.terminals[id])
    assert "This terminal has ended" in written(holder, device, id, "anyone", "ls")


def test_a_screen_in_another_room_goes_on_where_it_was(make: Make) -> None:
    """As between the quick terminal and its page."""
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    device.ask("leave", id=id)
    until(holder, device, true=lambda: not device.page.views)
    place, known = holder.terminals[id].tape.end, len(device.said)
    before = bytes(device.screens[id])
    watch(device, id, place, columns=100, rows=40)
    device.type(id, b"echo $COLUMNS\r")
    until(holder, device, true=lambda: "100\r\n" in device.screen(id))
    about = [message for message in device.said[known:] if message["say"] in ("begin", "size")]
    assert [message["say"] for message in about] == ["begin", "size"]
    assert (about[0]["place"], about[0]["fresh"], about[0]["columns"]) == (place, False, 80)
    assert (about[1]["columns"], about[1]["rows"]) == (100, 40)
    assert device.screens[id].startswith(before)
    assert device.screens[id].count(b"\x1b]133;C") == 1


def test_the_page_knows_what_runs_and_where(make: Make, home: Path) -> None:
    (home / "work").mkdir()
    holder = make()
    device = enter(holder)
    id = ready(holder, device, folder="~/work", name="Study")
    until(holder, device, true=lambda: seen(holder, id)["folder"] == str(home / "work"))
    assert seen(holder, id)["program"] == "bash"
    device.type(id, b"sleep 30\r")
    until(holder, device, true=lambda: seen(holder, id)["program"] == "sleep")
    assert not seen(holder, id)["free"]
    device.type(id, b"\x03")
    until(holder, device, true=lambda: seen(holder, id)["free"])
    device.type(id, b"read -s\r")  # like sudo: nothing that is typed is shown
    until(holder, device, true=lambda: seen(holder, id)["typing"] == "hidden")
    device.type(id, b"\r")
    until(holder, device, true=lambda: seen(holder, id)["typing"] == "read")
    said = [message["terminal"] for message in device.said if message["say"] == "change"]
    assert {item["inside"]["program"] for item in said} >= {"bash", "sleep"}
    assert {item["name"] for item in said} == {"Study"}


def test_nothing_is_said_without_a_pass(make: Make) -> None:
    holder = make()
    friend = enter(holder)
    id = start(holder, friend)
    for ask in (
        lambda stranger: stranger.ask("list"),
        lambda stranger: watch(stranger, id),
        lambda stranger: stranger.ask("pass", secret="guessed"),  # noqa: S106
    ):
        stranger = Device(holder)
        stranger.type(id, b"touch stolen\r")
        ask(stranger)
        until(holder, friend, stranger, true=lambda page=stranger.page: page.is_closed)  # type: ignore[misc]
        stranger.read()
        assert [message["say"] for message in stranger.said] == ["locked"]
        assert not stranger.screens and not holder.terminals[id].typed
    stranger = Device(holder)
    stranger.send(websocket.TEXT, b"x" * 5000)  # nor to one who talks too much
    until(holder, friend, true=lambda: stranger.page.is_closed)


def test_who_shows_no_pass_does_not_stay(make: Make, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(main, "CHECK_SECONDS", 0.02)
    monkeypatch.setattr(main, "PASS_SECONDS", 0.1)
    holder = make()
    friend, stranger = enter(holder), Device(holder)
    until(holder, friend, true=lambda: stranger.page.is_closed)
    assert not friend.page.is_closed


def test_a_pass_that_is_taken_back_hides_the_terminals(
    make: Make, folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "CHECK_SECONDS", 0.05)
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    tape = holder.terminals[id].tape
    (folders / "state" / PASSES).write_text("[]")
    until(holder, device, true=lambda: device.last("locked"))
    before = bytes(device.screens[id])
    with contextlib.suppress(BrokenPipeError):
        device.type(id, b"echo typed\r")
    os.write(holder.terminals[id].ours, b"echo hid''den\r")  # the terminal itself goes on
    until(holder, device, true=lambda: b"hidden\r\n" in tape.data)
    assert device.screens[id] == before
    assert b"typed" not in tape.data
    let_in(folders)
    screens, starts = device.screens, device.starts
    device = enter(holder)
    device.screens, device.starts = screens, starts
    watch(device, id, place=len(before))
    until(holder, device, true=lambda: "hidden\r\n" in device.screen(id))


def test_a_pass_ends_by_itself(make: Make, folders: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(main, "CHECK_SECONDS", 0.05)
    let_in(folders, seconds=2)
    holder = make()
    device = enter(holder)
    until(holder, device, true=lambda: device.last("locked"))


def test_a_lost_connection_goes_on_where_it_was(make: Make) -> None:
    holder = make()
    first = enter(holder)
    id = ready(holder, first)
    tape = holder.terminals[id].tape
    first.type(id, b"echo o''ne\r")
    until(holder, first, true=lambda: "one\r\n" in first.screen(id))
    first.socket.close()
    until(holder, true=lambda: first.page.is_closed)
    place = len(first.screens[id])
    os.write(holder.terminals[id].ours, b"echo t''wo\r")
    until(holder, true=lambda: b"two\r\n" in tape.data)
    second = enter(holder)
    watch(second, id, place=place)
    until(holder, second, true=lambda: "two\r\n" in second.screen(id))
    begin = second.last("begin")
    assert begin and (begin["place"], begin["fresh"]) == (place, False)
    both = first.screens[id] + second.screens[id]
    assert both == tape.data[: len(both)]


def test_what_an_older_connection_still_brings_is_not_obeyed(make: Make) -> None:
    """The network was slow: the page has given up, and its user has sent the text again."""
    holder = make()
    phone, mac = enter(holder), enter(holder)
    phone.ask("replace", page="phone")
    mac.ask("replace", page="mac")
    id = ready(holder, phone)
    again = Device(holder)
    again.ask("pass", secret=SECRET)
    again.ask("replace", page="phone")
    until(holder, again, true=lambda: phone.page.is_closed)
    with contextlib.suppress(BrokenPipeError, ConnectionResetError):
        phone.ask("write", ask=1, id=id, text="echo twi''ce", runs=True, to="shell")
    assert not written(holder, again, id, "shell", "echo on''ce")
    watch(again, id)
    until(holder, again, true=lambda: "once\r\n" in again.screen(id))
    assert "twi" not in again.screen(id)
    assert holder.pages == [mac.page, again.page]


def test_two_devices_and_the_last_one_used_says_the_size(make: Make) -> None:
    holder = make()
    mac, phone = enter(holder), enter(holder)
    id = ready(holder, mac)
    watch(mac, id, columns=120, rows=40)
    watch(phone, id, columns=50, rows=30)
    until(holder, mac, phone, true=lambda: phone.last("begin"))
    phone.type(id, b"stty size\r")
    until(holder, mac, phone, true=lambda: "30 50\r\n" in phone.screen(id))
    until(holder, mac, phone, true=lambda: "30 50\r\n" in mac.screen(id))
    size = mac.last("size")
    assert size and (size["columns"], size["rows"]) == (50, 30)
    mac.type(id, b"not me", ANSWERED)  # a program asks something: only one page answers
    mac.type(id, b"stty size\r")
    until(holder, mac, phone, true=lambda: "40 120\r\n" in mac.screen(id))
    assert "not me" not in mac.screen(id)
    mac.socket.close()
    until(holder, phone, true=lambda: holder.terminals[id].tape.size == (50, 30))


def test_a_slow_page_does_not_stop_the_program(make: Make, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(main, "PATIENCE", 0.1)
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    device.type(id, b"seq 1000000; echo the  end\r")  # 7.9 MB, and the page draws nothing
    tape = holder.terminals[id].tape
    until(holder, device, true=lambda: b"the end\r\n" in tape.data[-3000:])
    assert len(tape.data) < 2 * tape.kept
    assert len(device.screens[id]) <= main.AHEAD + main.PIECE

    # It draws again: it goes straight to what is still known.
    def catch_up() -> bool:
        begin = device.last("begin")
        assert begin
        device.ask("drawn", id=id, place=begin["place"] + len(device.screens[id]))
        return "the end\r\n" in device.screen(id)[-3000:]

    until(holder, device, true=catch_up)
    begin = device.last("begin")
    assert begin and begin["fresh"] and begin["place"] > 0


def test_a_page_that_keeps_up_misses_nothing(make: Make) -> None:
    holder = make()
    device = enter(holder, deflates=True)
    id = ready(holder, device)
    device.type(id, b"seq 400000; echo the  end\r")  # 3 MB, more than what is kept

    def draws() -> bool:
        device.ask("drawn", id=id, place=len(device.screens[id]))
        return "the end\r\n" in device.screen(id)[-3000:]

    until(holder, device, true=draws)
    lines = device.screen(id).replace("\r", "").split("\n")
    numbers = [int(line) for line in lines if line.isdigit()]
    assert numbers == list(range(2, 400_001))  # the first one follows a mark, on its line


def test_the_last_words_of_a_terminal(make: Make) -> None:
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    device.type(id, b"echo good  night; exit\r")
    until(holder, device, true=lambda: device.last("ended"))
    assert "good night\r\n" in device.screen(id)
    assert not holder.terminals
    device.said.clear()
    watch(device, id)
    until(holder, device, true=lambda: device.last("ended"))


def test_a_program_goes_on_after_the_one_that_it_reads(make: Make, home: Path) -> None:
    """Such as `dmesg | less`: the group has the number of its first program, which has ended."""
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    device.type(id, b"true | sleep 30\r")
    until(holder, device, true=lambda: seen(holder, id)["program"] == "sleep")
    assert seen(holder, id)["folder"] == str(home)
    assert not seen(holder, id)["free"]


def test_ending_a_terminal_stops_what_runs_in_it(make: Make) -> None:
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    device.type(id, b"sleep 1000\r")
    until(holder, device, true=lambda: seen(holder, id)["program"] == "sleep")
    process = seen(holder, id)["process"]
    device.ask("rename", ask=2, id=id, name="  To\x1bdo  later ")
    until(holder, device, true=lambda: holder.terminals[id].name == "Todo later")
    device.ask("end", ask=3, id=id)
    until(holder, device, true=lambda: device.last("ended"))

    def stopped() -> bool:
        try:
            state = Path(f"/proc/{process}/stat").read_text().rpartition(")")[2].split()[0]
        except OSError:
            return True
        return state == "Z"

    until(holder, device, true=stopped)
    device.ask("end", ask=4, id=id)
    until(holder, device, true=lambda: device.last("refused"))
    assert device.last("refused") == {"say": "refused", "ask": 4, "why": main.GONE}


@pytest.mark.parametrize(
    "words",
    [
        {"account": "root"},
        {"folder": "work"},
        {"folder": "/a\nb"},
        {"tmux": "new", "name": "a.b"},
        {"tmux": "new", "name": "#(id)"},
        {"tmux": "new", "name": "-x"},
        {"tmux": "open", "name": "root/default/$1"},
        {"tmux": "open", "name": f"{ME}/../x/$1"},
        {"tmux": "open", "name": f"{ME}/default/$1;x"},
    ],
    ids=lambda words: next(reversed(words.values())),
)
def test_what_cannot_be_started(make: Make, words: dict[str, str]) -> None:
    holder = make()
    device = enter(holder)
    ask_start(device, **words)
    until(holder, device, true=lambda: device.last("refused"))
    assert not holder.terminals and not holder.starting


def test_a_shell_that_does_not_start_says_so(make: Make, monkeypatch: pytest.MonkeyPatch) -> None:
    holder = make()
    monkeypatch.setattr(shell, "start_command", lambda *_: ["/usr/bin/false"])
    device = enter(holder)
    ask_start(device, ask=7)
    until(holder, device, true=lambda: device.last("refused"))
    refused = device.last("refused")
    assert refused and refused["ask"] == 7
    assert not holder.terminals and not holder.starting


def test_a_picture_becomes_a_file_of_the_account(make: Make, folders: Path) -> None:
    holder = make()
    device = enter(holder)
    picture = b"\xff\xd8\xff" + os.urandom(200_000)
    device.ask("picture", ask=5, account=ME, kind="jpg")
    device.send(websocket.BINARY, bytes(4) + picture)
    until(holder, device, true=lambda: device.last("done"))
    done = device.last("done")
    assert done
    path = Path(done["lines"][0])
    assert path.parent == folders / "state/files" and path.read_bytes() == picture
    assert path.stat().st_mode & 0o777 == 0o600
    device.ask("picture", ask=6, account=ME, kind="jpg")
    device.send(websocket.BINARY, bytes(4) + b"#!/bin/sh")
    until(holder, device, true=lambda: device.last("refused"))
    assert len(list((folders / "state/files").iterdir())) == 1


def test_the_commands_typed_before(make: Make, home: Path) -> None:
    lines = ["ls", "#1798045200", "make test", "ls", "x" * 900, ""]
    (home / ".bash_history").write_text("\n".join(lines))
    holder = make()
    device = enter(holder)
    device.ask("past", ask=5, account=ME)
    until(holder, device, true=lambda: device.last("done"))
    done = device.last("done")
    assert done and done["lines"] == ["ls", "make test"]


def test_the_program_stops_when_nobody_needs_it(
    make: Make, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "CHECK_SECONDS", 0.02)
    holder = make(idle_seconds=0.1)
    device = enter(holder)
    id = start(holder, device)
    device.socket.close()
    end = time.monotonic() + 0.4
    until(holder, true=lambda: time.monotonic() > end)
    assert not holder.stops  # a terminal is open
    holder.end(holder.terminals[id])
    until(holder, true=lambda: holder.stops)


class Kept(Store):
    """Stands for systemd, which keeps the descriptors."""

    def __init__(self) -> None:
        super().__init__(None)
        self.descriptors: dict[str, int] = {}

    def keep(self, name: str, descriptor: int) -> None:
        self.descriptors[name] = os.dup(descriptor)

    def drop(self, name: str) -> None:
        if name in self.descriptors:
            os.close(self.descriptors.pop(name))


def test_a_session_deleted_while_tmux_answers(make: Make, monkeypatch: pytest.MonkeyPatch) -> None:
    """The answer is older than the change: tmux is asked again."""
    holder = make()
    asked: list[tuple[str, Callable[..., None]]] = []
    monkeypatch.setattr(tmux, "sockets_of", lambda _: ["default"])
    monkeypatch.setattr(
        holder.runner, "run", lambda command, heard, *_: asked.append((command[3], heard))
    )
    line = "\t".join(["$1", "study", "1798000000", "0", "1", "1", "1", "0", ""]).encode()

    def answer(verb: str, said: bytes = b"") -> None:
        at = next(i for i, (known, _) in enumerate(asked) if known == verb)
        asked.pop(at)[1](0, said, b"")

    device = enter(holder)
    listing = asked[0][0]
    answer(listing, line)
    until(holder, device, true=lambda: device.said[-1].get("sessions"))
    holder.asked_at = 0.0
    device.ask("list")
    device.ask("end", ask=1, id=f"{ME}/default/$1")
    until(holder, device, true=lambda: len(asked) == 2)
    answer("kill-session")
    answer(listing, line)  # it was on its way
    answer(listing)
    until(holder, device, true=lambda: device.last("all")["sessions"] == [])  # type: ignore[index]
    assert not asked and not holder.is_outdated


def test_a_text_for_a_window_of_tmux_that_is_not_in_front_any_more(
    make: Make, monkeypatch: pytest.MonkeyPatch
) -> None:
    """What the page and the program know may be two seconds old."""
    holder = make()
    device = enter(holder)
    id = ready(holder, device)
    client, session = os.tcgetpgrp(holder.terminals[id].ours), f"{ME}/default/$1"
    front = [False]  # whether the shell is in front, and not another window

    def list_all(_a: Account, _n: str, _s: str, found: tmux.Found) -> None:
        found.clients[client] = session
        found.windows[session] = (0, "", _a)

    def inside_window(*_: object) -> dict[str, Any]:
        return {
            "program": "bash" if front[0] else "vim",
            "process": 1,
            "folder": "",
            "free": front[0],
            "typing": "read",
        }

    monkeypatch.setattr(tmux, "sockets_of", lambda _: ["default"])
    monkeypatch.setattr(tmux, "read_list", list_all)
    monkeypatch.setattr(main, "inside_window", inside_window)
    monkeypatch.setattr(holder.runner, "run", lambda _c, heard, *_: heard(0, b"", b""))
    front[0] = True
    holder.ask_tmux_now()
    assert holder.terminals[id].session == session and seen(holder, id)["free"]
    front[0] = False  # and nobody has looked since
    assert "does not wait" in written(holder, device, id, "shell", "echo not''hing")
    front[0] = True
    assert not written(holder, device, id, "shell", "echo so''on")
    until(holder, device, true=lambda: "soon\r\n" in device.screen(id))
    assert "not" not in device.screen(id)


def test_tmux_that_cannot_be_asked_is_in_the_journal(
    make: Make, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The service had lost the right to act as an account, and nothing said it."""
    holder = make()
    monkeypatch.setattr(tmux, "sockets_of", lambda _: ["default"])
    monkeypatch.setattr(processes, "KEPT_IN", ("/no/such/program",))
    enter(holder)
    for _ in range(3):
        holder.ask_tmux_now()
        until(holder, true=lambda: not holder.asking)
    said = capsys.readouterr().err
    assert said.count(f"tmux cannot be asked as {ME}: ") == 1 and "/no/such/program" in said


@pytest.mark.parametrize("crashes", [False, True])
def test_the_terminals_go_on_with_a_new_version(make: Make, crashes: bool) -> None:
    store = Kept()
    old = make(store)
    device = enter(old)
    id = ready(old, device, name="Study")
    watch(device, id, place=len(device.screens[id]), columns=100, rows=30)
    device.type(id, b"echo be''fore\r")
    until(old, device, true=lambda: "before\r\n" in device.screen(id))
    until(old, device, true=lambda: device.screen(id).count("133;B") >= 2)
    place = len(device.screens[id])
    if not crashes:
        old.save()
    old.loop.forget(old.terminals[id].ours)
    os.close(old.terminals.pop(id).ours)  # its program has ended

    new = make(store)
    new.restore({name: [os.dup(number)] for name, number in store.descriptors.items()})
    assert "notes" not in store.descriptors
    device = enter(new)
    until(new, device, true=lambda: seen(new, id)["free"])
    assert new.terminals[id].tape.size == (100, 30)
    assert new.terminals[id].name == ("" if crashes else "Study")
    watch(device, id, place=place, columns=100, rows=30)
    device.type(id, b"echo af''ter\r")
    until(new, device, true=lambda: "after\r\n" in device.screen(id))
    begin = device.last("begin")
    assert begin and begin["fresh"] == crashes
    assert "before" not in device.screen(id)
