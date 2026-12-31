"""Each agent runs under its own account, so each has its own collector. All give the same data:
one more agent is one more source.
"""

from typing import Literal, TypedDict

from vps_dashboard.core.summaries import Source

type SessionState = Literal[
    "waiting",  # blocked until the user answers
    "working",
    "open",  # the program is open, and does not say what it does
    "idle",
    "closed",
]


class Session(TypedDict):
    id: str
    name: str
    state: SessionState
    since: int | None  # None: before the collector started
    folder: str
    process: int  # its group of processes, as a terminal knows it; 0: it does not run
    background: bool  # it runs without a window, and any terminal can join it


class AgentData(TypedDict):
    type: str  # Claude, Codex, or the next one
    sessions: list[Session]  # those that wait for the user first


CLAUDE = Source(name="claude", domain="agents", label="Claude", data=AgentData, max_age=240)
CODEX = Source(name="codex", domain="agents", label="Codex", data=AgentData, max_age=240)

ORDER: list[SessionState] = ["waiting", "working", "open", "idle", "closed"]
