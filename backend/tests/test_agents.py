import json
import os
import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import NOW
from vps_dashboard.core.collector import CollectorError
from vps_dashboard.core.settings import DEFAULT
from vps_dashboard.domains.agents import claude_collector, codex_collector
from vps_dashboard.domains.agents.data import CLAUDE, ORDER, AgentData, SessionState
from vps_dashboard.domains.agents.feeds import FEEDS


@pytest.fixture
def sessions(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """What `claude agents --json` prints."""
    rows: list[dict[str, Any]] = []
    monkeypatch.setattr(claude_collector, "list_sessions", lambda: json.dumps(rows))
    return rows


def background(id: str, state: str, started: int = 0, **more: str) -> dict[str, Any]:
    row = {"id": id, "kind": "background", "state": state, "sessionId": f"{id}-full"}
    return {**row, "cwd": "/home/me/project", "startedAt": started, "name": f"name-{id}", **more}


def interactive(id: str, status: str, started: int = 0) -> dict[str, Any]:
    row = {"pid": 1, "kind": "interactive", "status": status, "sessionId": id}
    return {**row, "cwd": "/home/me/project", "startedAt": started}


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        (background("a", "blocked"), "waiting"),
        (background("a", "working", status="waiting"), "waiting"),
        (background("a", "working"), "working"),
        (background("a", "working", status="idle"), "working"),  # between two steps
        (background("a", "done", status="idle"), "idle"),
        (background("a", "failed", status="idle"), "idle"),
        (interactive("a", "waiting"), "waiting"),
        (interactive("a", "busy"), "working"),
        (interactive("a", "idle"), "idle"),
    ],
)
def test_session_states(row: dict[str, Any], expected: SessionState) -> None:
    assert claude_collector.session_state(row) == expected


def test_an_unknown_state_is_not_guessed(sessions: list[dict[str, Any]]) -> None:
    sessions.append(background("a", "sleeping"))
    with pytest.raises(CollectorError, match="Unexpected answer from Claude"):
        claude_collector.collect(NOW, None)


def test_sessions_that_wait_come_first_then_the_newest(sessions: list[dict[str, Any]]) -> None:
    sessions += [interactive("idle", "idle", 9), background("old", "working", 1)]
    sessions += [background("new", "working", 5), background("wait", "blocked", 0)]
    found = claude_collector.collect(NOW, None)["sessions"]
    assert [session["id"] for session in found] == ["wait", "new", "old", "idle"]
    # A session without a name is called after its folder.
    assert [session["name"] for session in found][-2:] == ["name-old", "project"]


def test_a_terminal_can_find_or_join_a_session(sessions: list[dict[str, Any]]) -> None:
    sessions += [interactive("a", "idle"), background("b", "done")]
    sessions[0]["pid"] = os.getpid()
    sessions.append({**background("c", "working"), "pid": 2**30})  # it has just ended
    found = {item["id"]: item for item in claude_collector.collect(NOW, None)["sessions"]}
    assert (found["a"]["process"], found["a"]["background"]) == (os.getpgrp(), False)
    assert (found["b"]["process"], found["b"]["background"]) == (0, True)
    assert (found["c"]["process"], found["c"]["folder"]) == (0, "/home/me/project")


def test_a_change_of_state_is_dated_when_it_is_seen(sessions: list[dict[str, Any]]) -> None:
    last: AgentData | None = None

    def since(now: int) -> int | None:
        nonlocal last
        last = claude_collector.collect(now, last)
        return last["sessions"][0]["since"]

    sessions.append(background("a", "blocked"))
    assert since(1) is None  # nobody knows since when
    assert since(2) is None
    sessions[0]["state"] = "working"
    assert (since(3), since(4)) == (3, 3)
    sessions[0] = background("b", "blocked")
    assert since(5) == 5


def test_claude_is_asked_without_its_update(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = []

    def run(command: list[Any], env: dict[str, str], **_: Any) -> Any:
        calls.append((command, env))
        return subprocess.CompletedProcess(command, 0, stdout=b"[]")

    monkeypatch.setattr(subprocess, "run", run)
    monkeypatch.setenv("HOME", "/home/me")
    monkeypatch.setenv("SOME_TOKEN", "secret")
    assert claude_collector.collect(NOW, None)["sessions"] == []
    ((command, env),) = calls
    assert command == ["/home/me/.local/bin/claude", "agents", "--json"]
    assert env["DISABLE_AUTOUPDATER"] == "1" and "SOME_TOKEN" not in env


def test_claude_that_does_not_start(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    with pytest.raises(CollectorError, match=r"^The Claude sessions cannot be read$"):
        claude_collector.collect(NOW, None)


@pytest.mark.parametrize(
    ("name", "owner", "expected"),
    [("codex", os.getuid(), "open"), ("codex", 0, "closed"), ("codex-x", os.getuid(), "closed")],
)
def test_codex_is_open(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str, owner: int, expected: str
) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(codex_collector, "PROC", str(tmp_path))
    (tmp_path / "12/status").mkdir(parents=True)  # cannot be read, like a process that just ended
    mine = tmp_path / str(os.getpid())
    mine.mkdir()
    status = f"Name:\t{name}\nUmask:\t0022\nUid:\t{owner}\t{owner}\t{owner}\t{owner}\n"
    (mine / "status").write_text(status)
    (session,) = codex_collector.collect(NOW, None)["sessions"]
    assert (session["name"], session["state"], session["since"]) == ("Codex", expected, None)
    assert session["process"] == (os.getpgrp() if expected == "open" else 0)


def test_last_activity_of_codex(tmp_path: Path) -> None:
    assert codex_collector.last_activity(f"{tmp_path}/none") is None
    for day, written in [("2026/12/01", 2_000), ("2026/12/22", 1_000)]:  # the older was resumed
        folder = tmp_path / day
        folder.mkdir(parents=True)
        file = folder / "rollout.jsonl"
        file.touch(mode=0o000)  # its content is never read
        os.utime(file, (written, written))
    assert codex_collector.last_activity(str(tmp_path)) == 2_000


def test_unreadable_codex_sessions_are_not_a_silence(tmp_path: Path) -> None:
    (tmp_path / "2026").mkdir(mode=0o000)
    with pytest.raises(CollectorError, match=r"^The Codex sessions cannot be read$"):
        codex_collector.last_activity(str(tmp_path))
    (tmp_path / "2026").chmod(0o700)


def test_only_a_session_that_waits_is_an_alert() -> None:
    more = {"since": NOW, "folder": "/", "process": 0, "background": True}
    sessions: Any = [{"id": s, "name": f"s-{s}", "state": s, **more} for s in ORDER]
    data = AgentData(type="Claude", sessions=sessions)
    feed = next(feed for feed in FEEDS if feed.source is CLAUDE)
    (alert,) = feed.alerts(data, NOW, DEFAULT)
    assert (alert["title"], alert["since"]) == ("s-waiting needs an answer", NOW)
    assert (alert["source"], alert["domain"]) == ("claude", "agents")
