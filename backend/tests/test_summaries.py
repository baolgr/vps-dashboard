import json
import os
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import NOW
from vps_dashboard.core.collector import CollectorError, run_pass
from vps_dashboard.core.files import MAX_BYTES
from vps_dashboard.core.summaries import View, read_summary
from vps_dashboard.domains.agents.data import CODEX, AgentData

GOOD: AgentData = {
    "type": "Codex",
    "sessions": [
        {
            "id": "a",
            "name": "A",
            "state": "open",
            "since": None,
            "folder": "",
            "process": 12,
            "background": False,
        }
    ],
}


def read(folders: Path, now: int = NOW) -> View:
    return read_summary(str(folders / "run"), CODEX, now)


def write(folders: Path, text: str) -> Path:
    path = folders / "run/codex/summary.json"
    path.write_text(text)
    return path


def summary(**changes: Any) -> str:
    return json.dumps(
        {"schema": 2, "at": NOW, "error": None, "data": GOOD, "data_at": NOW} | changes
    )


def test_a_pass_can_be_read_back(folders: Path) -> None:
    run_pass(CODEX, lambda now, last: GOOD, now=NOW)
    assert read(folders) == View("fresh", None, GOOD, NOW)
    assert [file.name for file in (folders / "run/codex").iterdir()] == ["summary.json"]


def test_a_pass_receives_the_time_and_the_last_data(folders: Path) -> None:
    received = []

    def collect(now: int, last: AgentData | None) -> AgentData:
        received.append((now, last))
        return GOOD

    run_pass(CODEX, collect, now=NOW)
    run_pass(CODEX, collect, now=NOW + 60)
    assert received == [(NOW, None), (NOW + 60, GOOD)]


def test_a_failure_keeps_the_last_data_and_its_date(
    folders: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def fail(now: int, last: AgentData | None) -> AgentData:
        raise CollectorError("systemd does not answer")

    run_pass(CODEX, lambda now, last: GOOD, now=NOW)
    for later in (60, 120):
        run_pass(CODEX, fail, now=NOW + later)
    assert read(folders, NOW + 120) == View("failed", "systemd does not answer", GOOD, NOW)
    # The log says it once, not at every pass.
    assert capsys.readouterr().err.count("systemd does not answer") == 1


def test_the_details_of_a_bug_stay_in_the_log(
    folders: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def crash(now: int, last: AgentData | None) -> AgentData:
        raise RuntimeError("private detail")

    run_pass(CODEX, crash, now=NOW)
    assert read(folders) == View("failed", "Collector failed", None, None)
    assert "private detail" in capsys.readouterr().err


def test_old_data_is_given_as_old(folders: Path) -> None:
    write(folders, summary())
    assert read(folders, NOW + CODEX.max_age).state == "fresh"
    assert read(folders, NOW + CODEX.max_age + 1) == View("stale", "Data is too old", GOOD, NOW)


def test_missing_file(folders: Path) -> None:
    assert read(folders) == View("missing", "No data yet")


@pytest.mark.parametrize(
    "changes",
    [
        {"schema": 1},
        {"at": NOW + 61},  # in the future
        {"at": True},
        {"at": 1.5},
        {"data_at": NOW + 61},
        {"data_at": None},
        {"data": None},
        {"data": None, "data_at": None},  # neither data nor a reason
        {"data": {**GOOD, "type": 3}},
        {"data": {**GOOD, "more": 1}},
        {"data": {"type": "Codex"}},
        {"data": {**GOOD, "sessions": [{**GOOD["sessions"][0], "state": "maybe"}]}},
        {"error": 3},
        {"extra": 1},
    ],
)
def test_an_unexpected_format_is_refused(folders: Path, changes: dict[str, Any]) -> None:
    write(folders, summary(**changes))
    assert read(folders) == View("invalid", "Unexpected data format")


@pytest.mark.parametrize("text", ['{"schema": 2, "a', "[]", "null", "", "[" * 100_000])
def test_a_file_that_is_not_a_summary_is_refused(folders: Path, text: str) -> None:
    write(folders, text)
    assert read(folders).state == "invalid"


def test_a_collector_cannot_block_the_site_with_its_file(folders: Path) -> None:
    path = write(folders, summary())
    elsewhere = path.rename(path.with_name("elsewhere"))
    path.symlink_to(elsewhere)
    assert read(folders).state == "invalid"

    path.unlink()
    os.mkfifo(path)  # opening a pipe normally waits for a writer, forever
    assert read(folders).state == "invalid"

    path.unlink()
    path.write_text(" " * MAX_BYTES + summary())
    assert read(folders).state == "invalid"
