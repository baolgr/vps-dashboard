"""List the Claude sessions with their own command, the interface documented for scripts.

https://code.claude.com/docs/en/agent-view: the files behind it are not a stable interface.
"""

import json
import os
from typing import Any

from vps_dashboard.core.collector import CollectorError, run_pass
from vps_dashboard.core.command import output_of
from vps_dashboard.domains.agents.data import CLAUDE, ORDER, AgentData, Session, SessionState

type Row = dict[str, Any]


def collect(now: int, last: AgentData | None) -> AgentData:
    """Claude does not say since when a session waits: the changes are dated as they are seen."""
    known = {session["id"]: session for session in last["sessions"]} if last else None
    rows = sorted(json.loads(list_sessions()), key=lambda row: row["startedAt"], reverse=True)
    sessions = [read_session(row, known, now) for row in rows]
    sessions.sort(key=lambda session: ORDER.index(session["state"]))
    return AgentData(type="Claude", sessions=sessions)


def read_session(row: Row, known: dict[str, Session] | None, now: int) -> Session:
    id = row.get("id") or row["sessionId"]
    state = session_state(row)
    since = None if known is None else now
    if known and id in known and known[id]["state"] == state:
        since = known[id]["since"]
    name = row.get("name") or row["cwd"].rstrip("/").rpartition("/")[2] or "/"
    return Session(
        id=id,
        name=name,
        state=state,
        since=since,
        folder=row["cwd"],
        process=group_of(row.get("pid")),
        background=row["kind"] == "background",
    )


def group_of(process: int | None) -> int:
    if not process:
        return 0
    try:
        return os.getpgid(process)
    except OSError:  # it has just ended
        return 0


def list_sessions() -> str:
    home = os.path.expanduser("~")
    return output_of(
        [f"{home}/.local/bin/claude", "agents", "--json"],
        timeout=20,
        failure="The Claude sessions cannot be read",
        env={
            "HOME": home,
            "DISABLE_AUTOUPDATER": "1",
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        },
    )


def session_state(row: Row) -> SessionState:
    """A background session has a `state`, a live process has a `status`. Some have both."""
    words = {row.get("state"), row.get("status")} - {None}
    if words & {"blocked", "waiting"}:
        return "waiting"
    if words & {"working", "busy"}:
        return "working"
    if words and words <= {"idle", "done", "failed", "stopped"}:
        return "idle"
    raise CollectorError("Unexpected answer from Claude")


def main() -> None:
    run_pass(CLAUDE, collect)
