"""Tell whether Codex is open, and when it last wrote something.

Its session files hold the conversations: only their dates are read, never their content.
"""

import os

from vps_dashboard.core.collector import CollectorError, run_pass
from vps_dashboard.domains.agents.data import CODEX, AgentData, Session, SessionState

PROC = "/proc"


def collect(now: int, last: AgentData | None) -> AgentData:
    process = running()
    state: SessionState = "open" if process else "closed"
    since = last_activity(os.path.expanduser("~/.codex/sessions"))
    session = Session(
        id="codex",
        name="Codex",
        state=state,
        since=since,
        folder="",
        process=process,
        background=False,
    )
    return AgentData(type="Codex", sessions=[session])


def running() -> int:
    """The group of a process of this account named `codex`, or 0.

    The owner is read in `status`: the directory itself belongs to root when a program protects its
    memory (https://man7.org/linux/man-pages/man5/proc_pid.5.html).
    """
    for id in filter(str.isdigit, os.listdir(PROC)):
        try:
            with open(f"{PROC}/{id}/status", errors="replace") as file:
                # The name comes first: the other lines are only read for a process named codex.
                if file.readline() == "Name:\tcodex\n" and owner_of(file.read()) == os.getuid():
                    return os.getpgid(int(id))
        except OSError:  # it has just ended
            continue
    return 0


def owner_of(status: str) -> int:
    line = next(line for line in status.splitlines() if line.startswith("Uid:"))
    return int(line.split()[1])


def last_activity(sessions: str) -> int | None:
    """Resuming an old session writes in its old file, so every file counts."""

    def stop(error: OSError) -> None:
        if not isinstance(error, FileNotFoundError):
            raise CollectorError("The Codex sessions cannot be read") from error

    latest = None
    for folder, _, names in os.walk(sessions, onerror=stop):
        for name in names:
            try:
                written = int(os.stat(f"{folder}/{name}", follow_symlinks=False).st_mtime)
            except FileNotFoundError:
                continue
            latest = max(written, latest or 0)
    return latest


def main() -> None:
    run_pass(CODEX, collect)
