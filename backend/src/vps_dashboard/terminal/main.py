"""The program that holds the terminals of the page. It runs as root while there is one.

The site gives it the connection of a page, already checked (`vps-dashboard-terminal.socket`). It
sends nothing and obeys nothing before the page has shown a pass, made after a face or a finger was
seen: see `docs/control.md`. The terminals go on when the page is closed, and when this program is
replaced by a new version.
"""

import contextlib
import json
import os
import signal
import socket
import sys
import time
from collections import deque
from typing import Any, TypedDict

from vps_dashboard.core.access import Pass, hash_of, read_passes
from vps_dashboard.core.control import Refused
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import encode
from vps_dashboard.terminal import messages as m
from vps_dashboard.terminal import shell, tmux
from vps_dashboard.terminal.loop import OVER, READ, WRITE, Loop, Timer
from vps_dashboard.terminal.past import read_past
from vps_dashboard.terminal.pictures import keep_picture, remove_old_pictures
from vps_dashboard.terminal.processes import (
    NOT_STARTED,
    Account,
    Runner,
    inside,
    inside_window,
    is_read_by,
    shell_of,
)
from vps_dashboard.terminal.store import Store, kept
from vps_dashboard.terminal.tape import Size, Tape
from vps_dashboard.terminal.websocket import (
    BINARY,
    CLOSE,
    PING,
    PONG,
    TEXT,
    BadMessage,
    Reader,
    frame,
    welcome,
)

IDLE_SECONDS = 60  # without a terminal nor a page, the program stops and gives its memory back
MAX_TERMINALS = 24
MAX_PAGES = 8

STRANGER_BYTES, FRIEND_BYTES = 4 << 10, 8 << 20  # one message, before and after the pass
PASS_SECONDS = 15  # to show it
CHECK_SECONDS = 5  # a pass can be taken back at any time
PING_SECONDS, SILENT_SECONDS = 25, 65  # a phone that leaves the network says nothing

PIECE = 32 << 10
MAX_QUEUED = 16 << 20  # and what it has not read, whatever it asked
QUEUED = 128 << 10  # bytes ready for a page, before what the terminals print has to wait
AHEAD = 384 << 10  # bytes sent, that the page has not drawn yet
BEHIND = 512 << 10  # bytes that a program may print before it waits for a page
PATIENCE = 1.5  # seconds: nobody waits for a page that has stopped
MAX_TYPED = 4 << 20

SETTLED = 0.04  # seconds without a byte: what runs in the terminal may have changed
LONGEST = 0.5  # seconds: also look when it never stops
TMUX_SECONDS = 2  # between two questions to tmux
FRESH_SECONDS = 4.0  # and how long its answer is believed

# A program that reads each key would take an Enter that comes with a text for a new line of it.
ENTER_SECONDS, ENTER_AFTER_LINES = 0.015, 0.08

GONE = "This terminal has ended."
LEFT = {
    "shell": "The shell does not wait for a command any more: nothing was typed.",
    "agent": "The agent has ended: nothing was sent.",
    "password": "Nobody asks for a password any more: nothing was sent.",
    "anyone": "A password is asked now: nothing was sent.",
}
BROKEN = "The VPS had a problem. Its journal says which one."


class Terminal:
    def __init__(self, id: int, name: str, account: str, since: int, ours: int, tape: Tape) -> None:
        self.id, self.name, self.account, self.since = id, name, account, since
        self.ours = ours
        self.tape = tape
        self.typed = bytearray()  # what the program has not read yet
        self.session: str | None = None
        self.seen = m.Inside(program="", process=0, folder="", free=False, typing="read")
        self.look: Timer | None = None
        self.look_before = 0.0
        self.kept_as = f"terminal-{id}-{account}"  # the name that systemd keeps it under
        self.waits = False  # until the pages have taken what it printed
        self.leader: Page | None = None  # the page used last: it says the size

    def shown(self) -> m.Shown:
        return m.Shown(
            id=self.id,
            name=self.name,
            account=self.account,
            since=self.since,
            session=self.session,
            inside=self.seen,
        )


class View:
    """One terminal, as one page sees it."""

    def __init__(self, size: Size) -> None:
        self.size = size
        self.sent = 0  # places in the tape
        self.drawn = 0
        self.shape: Size | None = None  # the size that the page draws with
        self.moved = 0.0  # when the page last took something


class Page:
    def __init__(self, connection: socket.socket, deflates: bool, now: float) -> None:
        self.connection = connection
        self.reader = Reader(STRANGER_BYTES, deflates)
        self.deflates = deflates
        self.queue: deque[bytes] = deque()
        self.queued = 0
        self.name: str | None = None  # the same for each connection of a page
        self.hash = ""  # of its pass; empty: it may not do anything
        self.until = 0
        self.views: dict[int, View] = {}
        self.picture: m.Picture | None = None
        self.heard = self.since = now
        self.is_closed = False


class Holder:
    def __init__(
        self,
        loop: Loop,
        state_dir: str,
        accounts: list[Account],
        store: Store,
        idle_seconds: float = IDLE_SECONDS,
    ) -> None:
        self.loop = loop
        self.state_dir = state_dir
        self.accounts = {account.name: account for account in accounts}
        self.store = store
        self.idle_seconds = idle_seconds
        self.runner = Runner(loop)
        self.terminals: dict[int, Terminal] = {}
        self.pages: list[Page] = []
        self.tmux = tmux.Found({}, {}, {})
        self.asking = 0  # tmux servers that have not answered yet
        self.heard_at = -FRESH_SECONDS  # when tmux answered
        self.is_awaited = False  # a page was told that this answer is old, or not there yet
        self.asked_at = 0.0
        self.again: Timer | None = None
        self.is_outdated = False  # what tmux is about to answer
        self.writes: list[tuple[Page, m.Write]] = []  # texts that wait for this answer
        self.complaints: set[str] = set()
        self.starting = 0
        self.last_use = loop.clock()
        self.stops = False
        self.callers = 0  # connections of the site that have said nothing yet
        loop.later(CHECK_SECONDS, self.check)

    # The life of the program

    def run(self) -> None:
        while not self.stops:
            self.loop.turn()

    def check(self) -> None:
        self.loop.later(CHECK_SECONDS, self.check)
        self.store.say("WATCHDOG=1")
        now = self.loop.clock()
        if self.pages or self.terminals or self.starting:
            self.last_use = now
        elif now - self.last_use >= self.idle_seconds:
            self.stops = True
        passes = {item["hash"]: item for item in self.passes()} if self.pages else {}
        for page in list(self.pages):
            limit, start = (SILENT_SECONDS, page.heard) if page.hash else (PASS_SECONDS, page.since)
            if page.hash and page.hash not in passes:
                self.lock(page)
            elif now - start > limit:
                self.close(page)
            elif now - page.heard > PING_SECONDS:
                self.push(page, frame(PING, b""))

    def passes(self) -> list[Pass]:
        return read_passes(self.state_dir, int(time.time()))

    # The pages

    def greet(self, listener: socket.socket) -> None:
        """The site gives the connection of a page, and what its first request said."""
        try:
            site, _ = listener.accept()
        except OSError:
            return
        if self.callers >= MAX_PAGES:
            site.close()
            return
        self.callers += 1
        site.setblocking(False)  # this end is ours alone

        def leave() -> None:
            if site.fileno() >= 0:
                self.callers -= 1
                self.loop.forget(site.fileno())
                site.close()

        def hear(events: int) -> None:
            try:
                said, descriptors, _, _ = socket.recv_fds(site, 4096, 1)
            except BlockingIOError:
                return
            except OSError:
                said, descriptors = b"", []
            leave()
            self.take(said, descriptors)

        self.loop.watch(site.fileno(), READ, hear)
        self.loop.later(2, leave)
        hear(READ)  # most often it has already spoken

    def take(self, said: bytes, descriptors: list[int]) -> None:
        """The site may be wrong, or worse: what it gives may be anything."""
        try:
            request = json.loads(said)
            key, deflates = str(request["key"]), request["deflates"] is True
            connection = socket.socket(fileno=descriptors[0])
        except OSError, ValueError, LookupError, TypeError:
            print("what the site gave was not a page", file=sys.stderr)
        else:
            del descriptors[0]
            connection.set_inheritable(False)
            self.receive(connection, key, deflates)
        for descriptor in descriptors:
            with contextlib.suppress(OSError):
                os.close(descriptor)

    def receive(self, connection: socket.socket, key: str, deflates: bool) -> Page:
        connection.setblocking(False)
        if len(self.pages) >= MAX_PAGES:  # the oldest that has shown no pass, or the oldest
            self.close(min(self.pages, key=lambda page: (bool(page.hash), page.heard)))
        page = Page(connection, deflates, self.loop.clock())
        self.pages.append(page)
        self.loop.watch(connection.fileno(), READ, lambda events: self.on_page(page, events))
        self.push(page, welcome(key, deflates))
        return page

    def on_page(self, page: Page, events: int) -> None:
        if events & READ:
            try:
                data = page.connection.recv(1 << 18, socket.MSG_DONTWAIT)
            except BlockingIOError:
                data = None
            except OSError:
                data = b""
            if data == b"":
                self.close(page)
                return
            if data:
                page.heard = self.loop.clock()
                self.read(page, data)
        elif events & OVER:
            self.close(page)
            return
        if events & WRITE and not page.is_closed:
            self.pump(page)

    def read(self, page: Page, data: bytes) -> None:
        try:
            for message in page.reader.feed(data):
                if page.is_closed:
                    return
                if message.kind == PING:
                    self.push(page, frame(PONG, message.data))
                elif message.kind == CLOSE:
                    self.push(page, frame(CLOSE, message.data[:2]))
                    self.close(page)
                elif message.kind == TEXT:
                    self.obey(page, message.data)
                elif message.kind == BINARY and page.hash:
                    self.type(page, message.data)
        except BadMessage as problem:
            print(f"a page was not understood: {problem}", file=sys.stderr)
            self.close(page)
        except Exception:  # its own fault, or ours: the other pages and the terminals go on
            if not self.loop.goes_on:
                raise
            sys.excepthook(*sys.exc_info())
            self.close(page)

    def close(self, page: Page) -> None:
        if page.is_closed:
            return
        page.is_closed = True
        self.pages.remove(page)
        self.leave_all(page)
        self.loop.forget(page.connection.fileno())
        page.connection.close()

    def leave_all(self, page: Page) -> None:
        for id in list(page.views):
            self.leave(page, id)

    def lock(self, page: Page) -> None:
        """It has no pass, or no more: the terminals go on, but it sees nothing."""
        self.leave_all(page)
        page.hash = ""
        self.say(page, m.Locked(say="locked"))
        self.close(page)

    def say(self, page: Page, message: m.Said) -> None:
        self.push(page, frame(TEXT, encode(message), page.deflates))

    def tell(self, message: m.Said) -> None:
        """Every page that may know."""
        for page in list(self.pages):
            if page.hash:
                self.say(page, message)

    def push(self, page: Page, data: bytes) -> None:
        if page.is_closed:
            return
        page.queue.append(data)
        page.queued += len(data)
        self.send(page)
        if page.queued > (MAX_QUEUED if page.hash else STRANGER_BYTES):  # it asks and never reads
            self.close(page)

    def send(self, page: Page) -> None:
        try:
            while page.queue:
                # The site may still have this connection, and make it wait.
                sent = page.connection.send(page.queue[0], socket.MSG_DONTWAIT)
                page.queued -= sent
                if sent < len(page.queue[0]):
                    page.queue[0] = page.queue[0][sent:]
                else:
                    page.queue.popleft()
        except BlockingIOError:
            pass
        except OSError:
            self.close(page)
            return
        events = READ | WRITE if page.queue else READ
        self.loop.watch(page.connection.fileno(), events, lambda events: self.on_page(page, events))

    # What a page asks

    def obey(self, page: Page, data: bytes) -> None:
        try:
            message = json.loads(data)
        except (ValueError, RecursionError) as error:
            raise BadMessage("not JSON") from error
        kind = m.KINDS.get(str(message.get("do"))) if isinstance(message, dict) else None
        if kind is None or not matches(message, kind):  # an old page, after an update
            raise BadMessage("not a message of this version")
        if message["do"] == "pass":
            self.open(page, message)
            return
        if not page.hash:
            self.lock(page)
            return
        try:
            getattr(self, f"on_{message['do']}")(page, message)
        except Refused as refusal:
            self.refuse(page, message, str(refusal))
        except Exception:
            sys.excepthook(*sys.exc_info())
            self.refuse(page, message, BROKEN)

    def refuse(self, page: Page, message: Any, why: str) -> None:
        if "ask" in message and page.hash:  # it may have been locked since it asked
            self.say(page, m.Refusal(say="refused", ask=message["ask"], why=why))

    def done(self, page: Page, ask: int, id: int = 0, lines: list[str] | None = None) -> None:
        if page.hash:
            self.say(page, m.Done(say="done", ask=ask, id=id, lines=lines or []))

    def open(self, page: Page, message: m.ShowPass) -> None:
        wanted = hash_of(message["secret"])
        found = next((item for item in self.passes() if item["hash"] == wanted), None)
        if found is None:
            self.lock(page)
            return
        page.hash, page.until = found["hash"], found["until"]
        page.reader.limit = FRIEND_BYTES
        self.say(page, m.Welcome(say="welcome", until=found["until"], accounts=list(self.accounts)))
        self.show_all(page)
        self.ask_tmux()

    def on_replace(self, page: Page, asked: m.Replace) -> None:
        page.name = asked["page"]
        for other in list(self.pages):
            if other is not page and other.name == page.name:
                self.close(other)

    def on_list(self, page: Page, message: m.Listing) -> None:
        for terminal in self.terminals.values():
            self.look_at(terminal)
        self.show_all(page)
        self.ask_tmux()

    def on_start(self, page: Page, asked: m.Start) -> None:
        account = self.accounts.get(asked["account"])
        place = tmux.place_of(asked["name"], self.accounts) if asked["tmux"] == "open" else None
        if account is None or not shell.FOLDER.fullmatch(asked["folder"]):
            raise Refused("This terminal cannot be opened.")
        if asked["tmux"] == "open" and (place is None or place.account != account.name):
            raise Refused("This session of tmux has ended.")
        if asked["tmux"] == "new" and not tmux.NAME.fullmatch(asked["name"]):
            raise Refused("This name cannot be used: without a dot, a colon or a #.")
        if len(self.terminals) + self.starting >= MAX_TERMINALS:
            raise Refused(f"{MAX_TERMINALS} terminals are open. Close one first.")
        size = size_of(asked)
        ours, its = shell.open_terminal(size)
        command = shell.start_command(asked, account, place, os.ttyname(its))
        self.starting += 1

        def started(code: int, said: bytes, problem: bytes) -> None:
            self.starting -= 1
            if code:
                os.close(ours)
                os.close(its)
                reason = problem.decode(errors="replace").strip()
                print(f"no terminal: {reason}", file=sys.stderr)
                self.refuse(page, asked, "The terminal did not start. The journal says why.")
                return
            id = self.new_id()
            name = "" if asked["tmux"] != "no" else asked["name"][:60]
            terminal = Terminal(id, name, account.name, int(time.time()), ours, Tape(size))
            self.add(terminal)
            os.close(its)  # the shell has its own
            self.store.keep(terminal.kept_as, ours)
            self.done(page, asked["ask"], id)
            self.look_soon(terminal)
            self.tell(m.Change(say="change", terminal=terminal.shown()))

        self.runner.run(command, started)

    def new_id(self) -> int:
        """Never one that a page may still remember."""
        while (id := int.from_bytes(os.urandom(4)) >> 1) in self.terminals or not id:
            pass
        return id

    def add(self, terminal: Terminal) -> None:
        self.terminals[terminal.id] = terminal
        self.listen(terminal)

    def on_watch(self, page: Page, asked: m.Watch) -> None:
        terminal = self.terminals.get(asked["id"])
        if terminal is None:
            self.say(page, m.Ended(say="ended", id=asked["id"]))
            return
        view = View(size_of(asked))
        tape = terminal.tape
        place, modes = tape.open(asked["place"], max(0, asked["wanted"]))
        fresh = place != asked["place"]
        view.sent = view.drawn = place
        view.shape = tape.size_at(place)
        view.moved = self.loop.clock()
        begin = m.Begin(
            say="begin",
            id=terminal.id,
            place=place,
            live=tape.end,
            fresh=fresh,
            modes=modes,
            columns=view.shape.columns,
            rows=view.shape.rows,
        )
        self.say(page, begin)
        # Only now: its new size is a part of what follows.
        page.views[terminal.id] = view
        self.lead(terminal, page)
        if fresh and place > 0 and not terminal.seen["free"]:
            self.redraw(terminal)
        self.look_soon(terminal)
        self.pump(page)

    def on_leave(self, page: Page, asked: m.Leave) -> None:
        self.leave(page, asked["id"])

    def leave(self, page: Page, id: int) -> None:
        page.views.pop(id, None)
        terminal = self.terminals.get(id)
        if terminal and terminal.leader is page:
            others = [other for other in self.pages if id in other.views]
            terminal.leader = None
            if others:
                self.lead(terminal, others[-1])
        if terminal:
            self.listen(terminal)

    def on_size(self, page: Page, asked: m.Resize) -> None:
        terminal, view = self.terminals.get(asked["id"]), page.views.get(asked["id"])
        if terminal and view:
            view.size = size_of(asked)
            self.lead(terminal, page)

    def lead(self, terminal: Terminal, page: Page) -> None:
        """Shown on two devices, a terminal has the size of the one that is used."""
        terminal.leader = page
        size = page.views[terminal.id].size
        if size != terminal.tape.size:
            shell.set_size(terminal.ours, size)
            terminal.tape.resize(size)
            self.spread(terminal)

    def redraw(self, terminal: Terminal) -> None:
        """The start of its screen is lost: a program draws it again when its size changes."""
        size = terminal.tape.size
        shell.set_size(terminal.ours, Size(size.columns, max(1, size.rows - 1)))

        def back() -> None:
            if terminal.id in self.terminals:
                shell.set_size(terminal.ours, terminal.tape.size)

        self.loop.later(0.08, back)

    def on_drawn(self, page: Page, asked: m.Drawn) -> None:
        view = page.views.get(asked["id"])
        if view and view.drawn < asked["place"] <= view.sent:
            view.drawn = asked["place"]
            view.moved = self.loop.clock()
            self.pump(page)
            if terminal := self.terminals.get(asked["id"]):
                self.listen(terminal)

    def on_rename(self, page: Page, asked: m.Rename) -> None:
        id, name = asked["id"], " ".join(asked["name"].split())
        if isinstance(id, int):
            terminal = self.terminal(id)
            terminal.name = "".join(letter for letter in name if letter.isprintable())[:60]
            self.done(page, asked["ask"])
            self.tell(m.Change(say="change", terminal=terminal.shown()))
            return
        if not tmux.NAME.fullmatch(name):
            raise Refused("This name cannot be used: without a dot, a colon or a #.")
        self.change_session(page, asked["ask"], id, "rename-session", name)

    def on_end(self, page: Page, asked: m.End) -> None:
        if isinstance(asked["id"], int):
            self.end(self.terminal(asked["id"]))
            self.done(page, asked["ask"])
            return
        self.change_session(page, asked["ask"], asked["id"], "kill-session")

    def terminal(self, id: int) -> Terminal:
        if id not in self.terminals:
            raise Refused(GONE)
        return self.terminals[id]

    def place(self, session: str) -> tmux.Place:
        place = tmux.place_of(session, self.accounts)
        if place is None:
            raise Refused("This session of tmux has ended.")
        return place

    def change_session(self, page: Page, ask: int, session: str, verb: str, *words: str) -> None:
        place = self.place(session)

        def changed(code: int, said: bytes, problem: bytes) -> None:
            self.ask_tmux_now()
            if code:
                reason = problem.decode(errors="replace").strip().splitlines()
                self.refuse(page, {"ask": ask}, f"tmux: {(reason or ['no answer'])[-1]}")
            else:
                self.done(page, ask)

        command = tmux.command(
            place.socket, verb, "-t", place.id, *(("--", *words) if words else ())
        )
        self.runner.run(command, changed, self.accounts[place.account])

    def on_text(self, page: Page, asked: m.Capture) -> None:
        place = self.place(asked["id"])

        def heard(code: int, said: bytes, problem: bytes) -> None:
            if code:
                self.refuse(page, asked, "This session of tmux has ended.")
            else:
                self.done(page, asked["ask"], lines=said.decode(errors="replace").splitlines())

        command = tmux.command(place.socket, "capture-pane", "-p", "-J", "-S-5000", "-t", place.id)
        self.runner.run(command, heard, self.accounts[place.account])

    def on_past(self, page: Page, asked: m.Commands) -> None:
        account = self.accounts.get(asked["account"])
        self.done(page, asked["ask"], lines=read_past(account) if account else [])

    def on_picture(self, page: Page, asked: m.Picture) -> None:
        if asked["account"] not in self.accounts:
            raise Refused("This terminal cannot be opened.")
        page.picture = asked

    # The keyboard

    def type(self, page: Page, data: bytes) -> None:
        id, who, text = int.from_bytes(data[:4]), data[4:5], data[5:]
        if not id:
            self.save_picture(page, data[4:])
            return
        terminal = self.terminals.get(id)
        if terminal is None or id not in page.views or not text:
            return
        if who != bytes((m.ANSWERED,)):
            self.use(terminal, page)
        elif terminal.leader is not page:  # one answer is enough
            return
        self.put(terminal, text)

    def on_write(self, page: Page, asked: m.Write) -> None:
        if self.terminal(asked["id"]).session:  # only tmux knows who is in front in it
            self.writes.append((page, asked))
            self.ask_tmux_now()
        else:
            self.write(page, asked)

    def write(self, page: Page, asked: m.Write) -> None:
        terminal = self.terminal(asked["id"])
        self.look_at(terminal)  # it may have changed since the page was told
        if not is_read_by(asked["to"], terminal.seen):
            raise Refused(LEFT[asked["to"]])
        self.use(terminal, page)
        text = asked["text"].encode(errors="replace")
        # A password goes in one piece: a shell that comes back shows nothing of it.
        is_whole = asked["to"] == "password"
        if is_whole and asked["runs"]:
            text += b"\r"
        if not self.put(terminal, text):
            raise Refused("The program in front does not read what is typed.")

        def enter() -> None:
            self.put(terminal, b"\r")

        if asked["runs"] and not is_whole:
            has_lines = b"\n" in text or b"\r" in text
            self.loop.later(ENTER_AFTER_LINES if has_lines else ENTER_SECONDS, enter)
        self.done(page, asked["ask"])

    def use(self, terminal: Terminal, page: Page) -> None:
        if terminal.leader is not page and terminal.id in page.views:
            self.lead(terminal, page)

    def put(self, terminal: Terminal, text: bytes) -> bool:
        if terminal.id not in self.terminals or len(terminal.typed) + len(text) > MAX_TYPED:
            return False
        terminal.typed += text
        self.feed(terminal)
        return True

    def feed(self, terminal: Terminal) -> None:
        try:
            while terminal.typed:
                del terminal.typed[: os.write(terminal.ours, terminal.typed[:4096])]
        except BlockingIOError:
            pass
        except OSError:
            terminal.typed.clear()
        self.listen(terminal)

    def save_picture(self, page: Page, data: bytes) -> None:
        asked, page.picture = page.picture, None
        if asked is None:
            return
        try:
            account = self.accounts[asked["account"]]
            path = keep_picture(self.state_dir, account, asked["kind"], data)
        except OSError as problem:
            print(f"no picture: {problem}", file=sys.stderr)
            self.refuse(page, asked, "The picture cannot be saved: is the disk full?")
        else:
            self.done(page, asked["ask"], lines=[path])

    # What the terminals print

    def listen(self, terminal: Terminal) -> None:
        """A program that prints a lot waits for the pages that keep up, and for no other one."""
        now = self.loop.clock()
        late = [
            view
            for page in self.pages
            if (view := page.views.get(terminal.id))
            and terminal.tape.end - view.sent > BEHIND
            and now - view.moved < PATIENCE
        ]
        if late and not terminal.waits:
            self.loop.later(PATIENCE, lambda: self.listen_again(terminal))
        terminal.waits = bool(late)
        events = (0 if late else READ) | (WRITE if terminal.typed else 0)
        if events:
            self.loop.watch(
                terminal.ours, events, lambda events: self.on_terminal(terminal, events)
            )
        else:  # not even its end: Linux would say it again and again
            self.loop.forget(terminal.ours)

    def listen_again(self, terminal: Terminal) -> None:
        if terminal.id in self.terminals and terminal.waits:
            terminal.waits = False
            self.listen(terminal)

    def on_terminal(self, terminal: Terminal, events: int) -> None:
        if events & WRITE:
            self.feed(terminal)
        if events & READ:
            try:
                data = os.read(terminal.ours, 1 << 16)
            except BlockingIOError:
                return
            except OSError:  # EIO: every program in it has ended
                self.end(terminal)
                return
            terminal.tape.write(data)
            self.look_soon(terminal)
            self.spread(terminal)
            self.listen(terminal)
        elif events & OVER and not terminal.waits:
            self.end(terminal)

    def spread(self, terminal: Terminal) -> None:
        for page in list(self.pages):
            if terminal.id in page.views:
                self.pump(page)

    def pump(self, page: Page) -> None:
        """Send a little of each terminal in turn, as long as the page takes it."""
        self.send(page)
        moves = True
        while moves and not page.is_closed and page.queued < QUEUED:
            moves = False
            for id, view in list(page.views.items()):
                terminal = self.terminals.get(id)
                if terminal and self.send_piece(page, terminal, view):
                    moves = True

    def send_piece(self, page: Page, terminal: Terminal, view: View) -> bool:
        tape = terminal.tape
        if view.sent < tape.start:  # it was too slow: what it misses is gone
            view.sent = view.drawn = tape.start
            view.shape = tape.size_at(tape.start)
            begin = m.Begin(
                say="begin",
                id=terminal.id,
                place=tape.start,
                live=tape.start,
                fresh=True,
                modes=str(tape.modes),
                columns=view.shape.columns,
                rows=view.shape.rows,
            )
            self.say(page, begin)
            return True
        size = tape.size_at(view.sent)
        if size != view.shape:
            view.shape = size
            self.say(
                page,
                m.Resized(say="size", id=terminal.id, columns=size.columns, rows=size.rows),
            )
            return True
        if view.sent == tape.end or view.sent - view.drawn >= AHEAD:
            return False
        data = tape.read(view.sent, PIECE)
        if view.sent == view.drawn:
            view.moved = self.loop.clock()  # it owes nothing until now
        view.sent += len(data)
        self.push(page, frame(BINARY, terminal.id.to_bytes(4) + data, page.deflates))
        return True

    def end(self, terminal: Terminal) -> None:
        """Everything that runs in it is told that its terminal is gone."""
        if self.terminals.pop(terminal.id, None) is None:
            return
        if terminal.look:
            terminal.look.cancel()
        self.loop.forget(terminal.ours)
        self.store.drop(terminal.kept_as)
        for page in list(self.pages):
            if view := page.views.pop(terminal.id, None):
                while not page.is_closed and self.send_piece(page, terminal, view):
                    pass  # its last words
        os.close(terminal.ours)
        self.tell(m.Ended(say="ended", id=terminal.id))
        self.ask_tmux_now()

    # What runs in the terminals

    def look_soon(self, terminal: Terminal) -> None:
        now = self.loop.clock()
        if terminal.look:
            if now + SETTLED > terminal.look_before:
                return
            terminal.look.cancel()
        else:
            terminal.look_before = now + LONGEST

        def look() -> None:
            terminal.look = None
            self.look_at(terminal)
            if terminal.session and any(terminal.id in page.views for page in self.pages):
                self.ask_tmux()  # its window may be another one

        terminal.look = self.loop.later(SETTLED, look)

    def look_at(self, terminal: Terminal) -> None:
        if terminal.id not in self.terminals:
            return
        try:
            process = os.tcgetpgrp(terminal.ours)
        except OSError:
            process = 0
        seen = inside(process, shell_of(terminal.ours), terminal.ours)
        session = self.tmux.clients.get(process)
        if session and session.partition("/")[0] != terminal.account:
            session = None
        if session in self.tmux.windows:
            seen = inside_window(*self.tmux.windows[session])
        elif seen["program"].startswith("tmux"):  # a new one
            self.ask_tmux()
        if (seen, session) != (terminal.seen, terminal.session):
            terminal.seen, terminal.session = seen, session
            self.tell(m.Change(say="change", terminal=terminal.shown()))

    # tmux

    def ask_tmux_now(self) -> None:
        """Something has just changed: an answer that is already on its way may be older."""
        self.is_outdated = self.asking > 0
        self.asked_at = 0.0
        if self.again:
            self.again.cancel()
            self.again = None
        self.ask_tmux()

    def ask_tmux(self) -> None:
        """At most every two seconds, and only when a page looks."""
        now = self.loop.clock()
        if self.asking or self.again or not any(page.hash for page in self.pages):
            return
        wait = self.asked_at + TMUX_SECONDS - now
        if self.asked_at and wait > 0:

            def again() -> None:
                self.again = None
                self.ask_tmux()

            self.again = self.loop.later(wait, again)
            return
        self.asked_at = now
        found = tmux.Found({}, {}, {})
        places = [(a, name) for a in self.accounts.values() for name in tmux.sockets_of(a)]
        self.asking = len(places)
        if not places:
            self.hear_tmux(found)
        for account, name in places:

            def heard(
                code: int, said: bytes, why: bytes, account: Account = account, name: str = name
            ) -> None:
                self.asking -= 1
                if code == 0:  # otherwise its server has stopped
                    tmux.read_list(account, name, said.decode(errors="replace"), found)
                elif code == NOT_STARTED:
                    self.complain(f"tmux cannot be asked as {account.name}: {why.decode()}")
                if not self.asking:
                    self.hear_tmux(found)

            command = tmux.list_command(tmux.path_of(account, name))
            self.runner.run(command, heard, account, tmux.MAX_LIST)

    def complain(self, problem: str) -> None:
        """In the journal, once: the same question comes back every two seconds."""
        if problem not in self.complaints:
            self.complaints.add(problem)
            print(problem, file=sys.stderr)

    def hear_tmux(self, found: tmux.Found) -> None:
        changed = found.sessions != self.tmux.sessions or self.is_awaited
        self.heard_at, self.is_awaited = self.loop.clock(), False
        self.tmux = found
        for terminal in list(self.terminals.values()):
            self.look_at(terminal)
        if changed:
            for page in list(self.pages):
                if page.hash:
                    self.show_all(page)
        if self.is_outdated:
            self.ask_tmux_now()
            return
        writes, self.writes = self.writes, []
        for page, asked in writes:
            if page.is_closed:  # it was told that the connection was lost
                continue
            try:
                self.write(page, asked)
            except Refused as refusal:
                self.refuse(page, asked, str(refusal))

    def show_all(self, page: Page) -> None:
        is_fresh = self.loop.clock() - self.heard_at < FRESH_SECONDS
        self.is_awaited |= not is_fresh
        self.say(
            page,
            m.All(
                say="all",
                terminals=[terminal.shown() for terminal in self.terminals.values()],
                sessions=sorted(self.tmux.sessions.values(), key=lambda session: session["since"]),
                asked=is_fresh,
            ),
        )

    # Another version of this program goes on with the same terminals

    def save(self) -> None:
        """In the memory, kept by systemd: https://man7.org/linux/man-pages/man2/memfd_create.2.html"""
        if not self.terminals:
            return
        notes = [
            Note(
                id=terminal.id,
                name=terminal.name,
                account=terminal.account,
                since=terminal.since,
                start=terminal.tape.start,
                length=len(terminal.tape.data),
                modes=str(terminal.tape.modes),
                sizes=[[place, *size] for place, size in terminal.tape.sizes],
            )
            for terminal in self.terminals.values()
        ]
        head = encode(notes)
        with open(os.memfd_create("terminals"), "wb") as file:
            file.write(len(head).to_bytes(8) + head)
            for terminal in self.terminals.values():
                file.write(terminal.tape.data)
            file.flush()
            self.store.keep("notes", file.fileno())
            self.store.wait()

    def restore(self, given: dict[str, list[int]]) -> None:
        """What `save` kept. After a crash there is no note: only the terminals, still running."""
        notes: dict[int, tuple[Note, bytes]] = {}
        for descriptor in given.pop("notes", []):
            with open(descriptor, "rb") as file:
                file.seek(0)
                try:
                    found = json.loads(file.read(int.from_bytes(file.read(8))))
                    if matches(found, list[Note]):
                        notes = {note["id"]: (note, file.read(note["length"])) for note in found}
                except ValueError:
                    print("the notes on the terminals cannot be read", file=sys.stderr)
            self.store.drop("notes")
        for name, descriptors in given.items():
            _, _, rest = name.partition("terminal-")
            id, _, account = rest.partition("-")
            if not id.isdigit() or account not in self.accounts:  # nobody may see it any more
                self.store.drop(name)
                for descriptor in descriptors:
                    os.close(descriptor)
                continue
            ours = descriptors[0]
            os.set_blocking(ours, False)
            if int(id) in notes:
                terminal = remember(*notes[int(id)], ours)
            else:
                terminal = Terminal(
                    int(id), "", account, int(time.time()), ours, Tape(shell.size_of(ours))
                )
                terminal.tape.start = 1  # something is missing
            self.add(terminal)
            self.look_soon(terminal)


class Note(TypedDict):
    """What must be known of a terminal, beside what it has printed."""

    id: int
    name: str
    account: str
    since: int
    start: int
    length: int
    modes: str
    sizes: list[list[int]]


def remember(note: Note, data: bytes, ours: int) -> Terminal:
    tape = Tape(Size(80, 24))
    tape.data += data
    tape.start = note["start"]
    tape.modes.read(note["modes"].encode())
    tape.sizes = [(place, Size(columns, rows)) for place, columns, rows in note["sizes"]]
    return Terminal(note["id"], note["name"], note["account"], note["since"], ours, tape)


def size_of(asked: Any) -> Size:
    return Size(min(max(asked["columns"], 2), 1000), min(max(asked["rows"], 2), 500))


def main() -> None:
    """Started by its socket, or again by systemd with the terminals of before."""
    os.umask(0o077)
    given = kept(dict(os.environ))
    if "entry" not in given:
        sys.exit("started without its systemd socket")
    listener = socket.socket(fileno=given.pop("entry")[0])
    listener.setblocking(False)
    state_dir = os.environ["VPS_DASHBOARD_STATE_DIR"]
    accounts = [Account(name) for name in os.environ["VPS_DASHBOARD_TERMINAL_ACCOUNTS"].split()]
    loop, store = Loop(goes_on=True), Store(os.environ.get("NOTIFY_SOCKET"))
    holder = Holder(loop, state_dir, accounts, store)
    ours, its = socket.socketpair()
    its.setblocking(False)
    signal.set_wakeup_fd(its.fileno())
    signal.signal(signal.SIGTERM, lambda *_: setattr(holder, "stops", True))
    loop.watch(ours.fileno(), READ, lambda events: None)
    loop.watch(listener.fileno(), READ, lambda events: holder.greet(listener))
    holder.restore(given)
    remove_old_pictures(state_dir)
    store.say("READY=1")
    holder.run()
    store.say("STOPPING=1")
    holder.save()
