"""The lines of History about the commands, kept 30 days."""

import fcntl
import os
import time
from collections.abc import Iterator
from contextlib import contextmanager

from vps_dashboard.core.control import ACTIONS, Action, Refused, read_actions
from vps_dashboard.core.files import write_file
from vps_dashboard.core.summaries import encode

KEPT_SECONDS = 30 * 24 * 3600
# The site chooses the words of what is refused, and how often: it must not push the rest out, nor
# make a file that `read_file` finds too large.
MAX_DONE = 400
MAX_REFUSED = 100
MAX_LETTERS = 200


def folder() -> str:
    """Only root writes there, and the site may read it."""
    return f"{os.environ['VPS_DASHBOARD_STATE_DIR']}/control"


@contextmanager
def alone(name: str, waits: bool = True) -> Iterator[None]:
    """Each command has its own process: two of them must not write the same file together."""
    descriptor = os.open(f"{folder()}/{name}.lock", os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | (0 if waits else fcntl.LOCK_NB))
        except BlockingIOError:
            raise Refused("Another change is still running. Try again in a moment.") from None
        yield
    finally:
        os.close(descriptor)


def one_line(text: str, letters: int = 2 * MAX_LETTERS) -> str:
    """The words may come from the site: they must not look like another line, nor fill the file."""
    words = "".join(letter if letter.isprintable() else " " for letter in text)
    return words if len(words) <= letters else words[: letters - 1] + "…"


def record(domain: str, title: str, link: str, error: str | None = None) -> None:
    now = int(time.time())
    action = Action(
        at=now,
        domain=domain,
        title=one_line(title, MAX_LETTERS),
        link=one_line(link, MAX_LETTERS),
        error=None if error is None else one_line(error, MAX_LETTERS),
    )
    state_dir = os.environ["VPS_DASHBOARD_STATE_DIR"]
    with alone("actions"):
        places = {True: MAX_DONE, False: MAX_REFUSED}
        kept = []
        for item in [action, *read_actions(state_dir)]:
            is_done = item["error"] is None
            if item["at"] > now - KEPT_SECONDS and places[is_done]:
                places[is_done] -= 1
                kept.append(item)
        path = f"{state_dir}/{ACTIONS}"
        write_file(path, encode(kept))
        # In a terminal, sudo gives the files to the group of root: the site could not read them.
        os.chown(path, -1, os.stat(folder()).st_gid)
        os.chmod(path, 0o640)
