"""Start a shell in a new terminal, as if its account had logged in.

systemd starts it, outside this program and its sandbox: sudo works there, and the shell has a
session of its own (https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html,
`PAMName=`), like over SSH.
"""

import contextlib
import fcntl
import os
import re
import struct
import termios

from vps_dashboard.terminal.messages import Start
from vps_dashboard.terminal.processes import Account
from vps_dashboard.terminal.tape import Size
from vps_dashboard.terminal.tmux import Place

RC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shell.bash")
IUTF8 = 0o40000  # erase a whole letter, not one byte: not in the module `termios`

# "$1" and the others are never read as code.
OPEN = 'exec /usr/bin/tmux -S "$1" attach-session -t "$2"'
NEW = 'exec /usr/bin/tmux new-session -A -s "$1" -c "$2"'

FOLDER = re.compile(r"(?:|~|~?/[^\0-\x1f\x7f]{0,1000})")


def open_terminal(size: Size) -> tuple[int, int]:
    """Our side, and the side of the shell."""
    ours, its = os.openpty()
    settings = termios.tcgetattr(its)
    settings[0] |= IUTF8
    termios.tcsetattr(its, termios.TCSANOW, settings)
    set_size(ours, size)
    os.set_blocking(ours, False)
    return ours, its


def set_size(terminal: int, size: Size) -> None:
    """The program in it is told: https://man7.org/linux/man-pages/man2/TIOCSWINSZ.2const.html"""
    with contextlib.suppress(OSError):
        fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("4H", size.rows, size.columns, 0, 0))


def size_of(terminal: int) -> Size:
    rows, columns, _, _ = struct.unpack("4H", fcntl.ioctl(terminal, termios.TIOCGWINSZ, bytes(8)))
    return Size(columns or 80, rows or 24)


def folder(asked: Start, account: Account) -> str:
    said = asked["folder"]
    return account.home + said.removeprefix("~") if said[:1] in ("", "~") else said


def program(asked: Start, account: Account, place: Place | None) -> list[str]:
    if asked["tmux"] == "open" and place:
        return ["/usr/bin/bash", "-lc", OPEN, "terminal", place.socket, place.id]
    if asked["tmux"] == "new":
        return ["/usr/bin/bash", "-lc", NEW, "terminal", asked["name"], folder(asked, account)]
    return ["/usr/bin/bash", "--rcfile", RC, "-i"]


def start_command(asked: Start, account: Account, place: Place | None, terminal: str) -> list[str]:
    return [
        *("/usr/bin/systemd-run", "--quiet", "--collect", "--expand-environment=no"),
        "--description=VPS dashboard: a terminal",
        *(f"--uid={account.name}", f"--working-directory={account.home}"),
        *(f"--property={name}" for name in ("PAMName=login", "Type=exec", f"TTYPath={terminal}")),
        *(f"--property=Standard{name}=tty" for name in ("Input", "Output", "Error")),
        *("--setenv=TERM=xterm-256color", "--setenv=COLORTERM=truecolor"),
        "--setenv=TERM_PROGRAM=ghostty",  # the engine of the page: programs know what it can do
        f"--setenv=VPS_DASHBOARD_FOLDER={folder(asked, account)}",
        *("--", *program(asked, account, place)),
    ]
