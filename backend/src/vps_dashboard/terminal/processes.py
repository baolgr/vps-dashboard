"""What Linux says of the programs in a terminal, and how to run one without waiting for it."""

import contextlib
import fcntl
import os
import pwd
import re
import signal
import struct
import subprocess
import termios
from collections.abc import Callable, Sequence
from typing import TypedDict

from vps_dashboard.terminal.loop import READ, Loop
from vps_dashboard.terminal.messages import Inside, Reader, Typing

PROC = "/proc"
TIOCGSID = 0x5429  # not in `termios`: https://man7.org/linux/man-pages/man2/TIOCGSID.2const.html
MAX_SAID = 4 << 20
TIMEOUT = 8  # seconds
NOT_STARTED = 127
# tmux obeys the server that it asks, even when this server asks it to become another program: then
# it can neither start a second one, nor grow, nor stay. The answer it gives is not trusted either.
KEPT_IN = ("/usr/bin/prlimit", "--nproc=0", "--as=134217728", "--cpu=5", "--core=0")
WINDOW = re.compile(r"/dev/pts/\d{1,9}", re.ASCII)
INTERPRETERS = ("node", "bash", "sh", "bun")  # what they run says more than their own name
AGENTS = ("claude", "codex")


def front_of(shell: int) -> int:
    """The program that has the keyboard, in the terminal of this process: proc_pid_stat(5)."""
    try:
        with open(f"{PROC}/{shell}/stat", errors="replace") as file:
            return max(0, int(file.read().rpartition(")")[2].split()[5]))
    except OSError, ValueError, IndexError:
        return 0


def shell_of(terminal: int) -> int:
    """The first program of the terminal, asked from our end of it."""
    try:
        return int(struct.unpack("i", fcntl.ioctl(terminal, TIOCGSID, bytes(4)))[0])
    except OSError:
        return 0


def goes_on(group: int, shell: int) -> int:
    """The first program of this group that has not ended: the second one of `dmesg | less`.

    The group keeps the number of the one that has.
    """
    if not group or folder_of(group):
        return group
    with contextlib.suppress(OSError):
        with open(f"{PROC}/{shell}/task/{shell}/children") as file:
            children = file.read(1024).split()[:64]
        for child in map(int, children):
            with contextlib.suppress(OSError):  # it has just ended too
                if os.getpgid(child) == group and folder_of(child):
                    return child
    return group


def leader_of(process: int) -> int:
    try:
        return os.getsid(process) if process else 0
    except OSError:
        return 0


def name_of(process: int) -> str:
    """`claude`, even when it is `node` that runs it."""
    try:
        with open(f"{PROC}/{process}/comm", errors="replace") as file:
            name = file.read().strip()
        with open(f"{PROC}/{process}/cmdline", errors="replace") as file:
            words = [os.path.basename(word) for word in file.read(4096).split("\0")[:3]]
    except OSError:
        return ""
    for agent in AGENTS:
        if agent in (name, *(word.partition(".")[0] for word in words)):
            return agent
    if name in INTERPRETERS and len(words) > 2 and words[1] and not words[1].startswith("-"):
        return words[1]
    return name


def folder_of(process: int) -> str:
    try:
        return os.readlink(f"{PROC}/{process}/cwd")
    except OSError:
        return ""


def typing_in(terminal: int) -> Typing:
    """https://man7.org/linux/man-pages/man3/termios.3.html"""
    try:
        local = termios.tcgetattr(terminal)[3]
    except termios.error, OSError:
        return "read"
    if local & termios.ECHO:
        return "shown"
    return "hidden" if local & termios.ICANON else "read"


def inside(process: int, shell: int, terminal: int) -> Inside:
    """`process` has the keyboard. `terminal` is a descriptor, or -1."""
    going = goes_on(process, shell)
    return Inside(
        program=name_of(going) if going else "",
        process=process,
        folder=folder_of(going) if going else "",
        free=process != 0 and leader_of(process) == process,
        typing=typing_in(terminal) if terminal >= 0 else "read",
    )


def is_read_by(reader: Reader, seen: Inside) -> bool:
    """Whether who is in front is still the one that a text was written for."""
    free, typing = seen["free"], seen["typing"]
    if reader == "shell":
        return free and typing == "read"
    if reader == "agent":
        return seen["program"] in AGENTS
    if reader == "anyone":
        return typing != "hidden"  # the page does not know yet that a password is asked
    # A shell at its prompt also reads each key, and shows it.
    return typing == "hidden" or (typing == "read" and not free)


def is_of(process: int, account: Account) -> bool:
    try:
        return os.stat(f"{PROC}/{process}").st_uid == account.id
    except OSError:
        return False


def inside_window(shell: int, path: str, account: Account) -> Inside:
    """In a window of tmux: `shell` is its first process, and `path` its terminal."""
    terminal = -1
    if WINDOW.fullmatch(path):
        with contextlib.suppress(OSError):
            terminal = os.open(path, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        if terminal >= 0 and os.fstat(terminal).st_uid != account.id:
            os.close(terminal)
            terminal = -1
        return inside(front_of(shell), shell, terminal)
    finally:
        if terminal >= 0:
            os.close(terminal)


class Account:
    """One of the accounts whose terminals are shown."""

    def __init__(self, name: str) -> None:
        entry = pwd.getpwnam(name)
        self.name, self.id, self.group, self.home = name, entry.pw_uid, entry.pw_gid, entry.pw_dir


type Heard = Callable[[int, bytes, bytes], None]


class Runner:
    """Run a command of the machine, and call back once it has ended."""

    def __init__(self, loop: Loop) -> None:
        self.loop = loop

    def run(
        self,
        command: Sequence[str],
        heard: Heard,
        account: Account | None = None,
        most: int = MAX_SAID,
    ) -> None:
        """As this account, or as the one of this program. `heard` gets NOT_STARTED if it cannot.

        It is stopped, and has failed, when it says more than `most` bytes or takes too long.
        """
        try:
            process = subprocess.Popen(  # noqa: S603 (fixed programs, without a shell)
                [*KEPT_IN, *command] if account else command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                env={"PATH": "/usr/bin:/bin", "LC_ALL": "C.UTF-8"}
                | ({"HOME": account.home} if account else {}),
                cwd="/",
                start_new_session=True,
                **identity(account),
            )
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            heard(NOT_STARTED, b"", str(error).encode(errors="replace"))
            return
        assert process.stdout  # noqa: S101 (a pipe, as asked above)
        pipe = process.stdout
        said = bytearray()
        os.set_blocking(pipe.fileno(), False)

        def read(events: int) -> None:
            try:
                piece = os.read(pipe.fileno(), 1 << 16)
            except BlockingIOError:
                return
            except OSError:
                piece = b""
            said.extend(piece)
            if len(said) > most:
                stop()
            elif not piece:
                leave()
                end()

        def leave() -> None:
            self.loop.forget(pipe.fileno())
            pipe.close()

        def stop() -> None:
            """Whatever still holds the other end of the pipe is not listened to any more."""
            with contextlib.suppress(OSError):
                os.killpg(process.pid, signal.SIGKILL)
            if not pipe.closed:
                leave()
                end()

        def end() -> None:
            code = process.poll()
            if code is None:  # it has closed its output a little before its end
                self.loop.later(0.01, end)
                return
            limit.cancel()
            text = bytes(said)
            heard(code, text if code == 0 else b"", b"" if code == 0 else text[:4096])

        limit = self.loop.later(TIMEOUT, stop)
        self.loop.watch(pipe.fileno(), READ, read)


class Identity(TypedDict, total=False):
    user: int
    group: int
    extra_groups: list[int]


def identity(account: Account | None) -> Identity:
    if account is None or account.id == os.geteuid():
        return {}
    return Identity(user=account.id, group=account.group, extra_groups=[])
