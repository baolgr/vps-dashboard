"""The sessions of tmux of an account, whoever started them.

tmux runs as this account, never as root: its server belongs to it.
https://man7.org/linux/man-pages/man1/tmux.1.html
"""

import os
import re
import stat
from itertools import islice
from typing import NamedTuple

from vps_dashboard.terminal.messages import SessionShown
from vps_dashboard.terminal.processes import Account, front_of, inside_window, is_of

PROGRAM = "/usr/bin/tmux"
SOCKETS = "/tmp"  # noqa: S108 (where tmux puts them)
MAX_SOCKETS = 8

ID = re.compile(r"\$\d{1,9}", re.ASCII)
SOCKET = re.compile(r"[A-Za-z0-9_.-]{1,60}", re.ASCII)
# tmux changes "." and ":" itself, and reads "#" as a format: a page would not find its session.
NAME = re.compile(r"(?!-)[^.:#\x00-\x1f\x7f]{1,60}")

FIELDS = (
    *("session_id", "session_name", "session_created", "session_attached", "session_windows"),
    *("window_active", "pane_active", "pane_pid", "pane_tty"),
)
WINDOWS = "\t".join(f"#{{{name}}}" for name in FIELDS)
CLIENTS = "#{client_pid}\t#{session_id}"
PANE = re.compile(
    r"(\$\d{1,9})\t([^\t\0]{1,200})\t(\d{1,12})\t(\d{1,6})\t(\d{1,6})\t(\d)\t(\d)"
    r"\t(\d{1,9})\t([^\t\0]{0,100})",
    re.ASCII,
)
CLIENT = re.compile(r"(\d{1,9})\t(\$\d{1,9})", re.ASCII)
MAX_LIST = 64 << 10  # bytes, of the two lists
MAX_SESSIONS = 100  # of an account


class Place(NamedTuple):
    """Where a session is: said by the page, so checked."""

    account: str
    socket: str
    id: str


def sockets_of(account: Account) -> list[str]:
    folder = f"{SOCKETS}/tmux-{account.id}"
    try:
        if os.stat(folder, follow_symlinks=False).st_uid != account.id:
            return []
        with os.scandir(folder) as entries:  # the account may have put a million of them there
            names = sorted(e.name for e in islice(entries, 100) if SOCKET.fullmatch(e.name))
    except OSError:  # it has never used tmux
        return []
    found = []
    for name in names[:MAX_SOCKETS]:
        try:
            if stat.S_ISSOCK(os.stat(f"{folder}/{name}", follow_symlinks=False).st_mode):
                found.append(name)
        except OSError:
            continue
    return found


def path_of(account: Account, socket: str) -> str:
    return f"{SOCKETS}/tmux-{account.id}/{socket}"


def place_of(session: str, accounts: dict[str, Account]) -> Place | None:
    account, _, rest = session.partition("/")
    socket, _, id = rest.partition("/")
    if account not in accounts or not SOCKET.fullmatch(socket) or not ID.fullmatch(id):
        return None
    return Place(account, path_of(accounts[account], socket), id)


def command(path: str, *words: str) -> list[str]:
    return [PROGRAM, "-S", path, *words]


def list_command(path: str) -> list[str]:
    """Both lists in one start of tmux."""
    return command(path, "list-panes", "-a", "-F", WINDOWS, ";", "list-clients", "-F", CLIENTS)


class Found(NamedTuple):
    """What the servers of tmux say."""

    sessions: dict[str, SessionShown]
    clients: dict[int, str]  # the session that each client of tmux shows
    # The first process of its current window, its terminal, and the account that said so.
    windows: dict[str, tuple[int, str, Account]]


def read_list(account: Account, socket: str, said: str, found: Found) -> None:
    """The server may be a program of the account that only looks like tmux.

    Nothing is believed about the processes of another account, and a line that is not exactly as
    asked is left out.
    """
    names = {id for id in found.sessions if id.startswith(f"{account.name}/")}
    for line in said.split("\n"):
        if client := CLIENT.fullmatch(line):
            if is_of(int(client[1]), account):
                found.clients[int(client[1])] = f"{account.name}/{socket}/{client[2]}"
        elif pane := PANE.fullmatch(line):
            number, name, since, pages, windows, window, active, shell, terminal = pane.groups()
            id = f"{account.name}/{socket}/{number}"
            names.add(id)
            if len(names) > MAX_SESSIONS:
                return
            first = int(shell) if is_of(int(shell), account) else 0
            others = found.sessions[id]["processes"] if id in found.sessions else []
            if id not in found.sessions or (window, active) == ("1", "1"):
                found.windows[id] = (first, terminal, account)
                found.sessions[id] = SessionShown(
                    id=id,
                    name=name,
                    account=account.name,
                    since=int(since),
                    windows=int(windows),
                    pages=int(pages),
                    inside=inside_window(first, terminal, account),
                    processes=others,
                )
            others = found.sessions[id]["processes"]
            if front := front_of(first):
                others.append(front)
