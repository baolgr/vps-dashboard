import json
import subprocess
import zlib
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import NOW
from vps_dashboard.core.alerts import DAY
from vps_dashboard.core.collector import CollectorError
from vps_dashboard.core.command import CommandError
from vps_dashboard.domains.mistral import collector
from vps_dashboard.domains.mistral.data import MistralData, Outcome, Task
from vps_dashboard.domains.mistral.feeds import alerts

HEADER = "ID     PROJECT   REQUEST      STATE    TASKS (run / check)\n"
SPENDING = """Gateway: REAL provider, requests are billed
Roles: coder = mistralai/mistral-5-flash, coder-strong = mistralai/mistral-large-4-0
  day    $0.1200 of $1.00
  month  $1.8712 of $10.00  ALERT: 75 % or more
  total  $6.8900 of $50.00
  0 request(s) of unknown cost, counted at their maximum
"""
PATCH = """diff --git a/x.py b/x.py
--- a/x.py
+++ b/x.py
@@ -1,2 +1,3 @@
 same
-old
+new
+more
"""


def row(id: str, state: str, run: str, validation: str, project: str = "alpha") -> dict[str, str]:
    return {
        "id": id,
        "project": project,
        "request_id": "name",
        "state": state,
        "kind": "agent",
        "run": run,
        "validation": validation,
    }


def attempt(ended: str = "", started: str = "2026-12-23 09:00:00") -> dict[str, Any]:
    return {"started": started, "ended": ended, "steps": [{"seconds": 200.4}, {"seconds": None}]}


class Queue:
    """Answers like the `campaign` command."""

    def __init__(self) -> None:
        self.rows: list[dict[str, str]] = []
        self.reports: dict[str, dict[str, Any]] = {}
        self.patches: dict[str, str] = {}
        self.notices = ""
        self.spending: str | None = SPENDING
        self.code = 2  # what the command answers when there is no patch
        self.silent = False
        self.asked: list[str] = []

    def add(
        self,
        *rows: dict[str, str],
        note: str = "",
        attempts: Any = None,
        role: str | None = "coder",
        reason: str = "",
        **costs: Any,
    ) -> None:
        self.rows += rows
        attempts = [attempt("2026-12-23 10:00:00")] if attempts is None else attempts
        self.reports[rows[0]["id"]] = {
            "note": note,
            "created": "2026-12-20 08:00:00",
            "request_id": rows[0]["request_id"],
            "request": {"role": role} if role else {},
            "source": {"snapshot_sha256": "a" * 64},
            "tasks": [{"verdict": {"reason": reason} if reason else {}, "attempts": attempts}],
            "costs": {"inference_cents": 31.25, "requests": 42, "unknown": 0} | costs,
        }

    def __call__(self, command: str, *arguments: str) -> str:
        if command == "report":
            self.asked.append(arguments[0])
            if self.silent:
                raise CollectorError("no answer")
            return json.dumps(self.reports[arguments[0]])
        if command == "patch":
            if arguments[0] not in self.patches:
                raise CommandError("no patch", self.code)
            return self.patches[arguments[0]]
        if command == "inference":
            if self.spending is None:
                raise CollectorError("no answer")
            return self.spending
        return json.dumps(self.rows) if arguments == ("--json",) else self.notices + HEADER


@pytest.fixture
def queue(folders: Path, monkeypatch: pytest.MonkeyPatch) -> Queue:
    queue = Queue()
    monkeypatch.setattr(collector, "campaign", queue)
    monkeypatch.setattr(collector, "SNAPSHOTS", str(folders))
    return queue


def collect(now: int = NOW) -> MistralData:
    return collector.collect(now, None)


def test_active_campaigns_are_counted_once(queue: Queue) -> None:
    queue.add(
        row("c0001", "active", "finished", "validated"), row("c0001", "active", "running", "")
    )
    queue.add(row("c0002", "active", "queued", "pending"), row("c0002", "active", "queued", ""))
    data = collect()
    assert (data["running"], data["waiting"], data["finished"]) == (1, 1, 0)
    assert (data["service_running"], data["frozen"]) == (True, False)
    assert [(task["state"], task["cost"], task["note"]) for task in data["tasks"]] == [
        ("running", None, None),
        ("waiting", None, None),
    ]


def test_the_details_of_a_task(queue: Queue, folders: Path) -> None:
    (folders / ("a" * 64)).mkdir()
    (folders / ("a" * 64) / "task.txt").write_text("\n# Keep the last point.\nIt is lost.\n")
    queue.add(
        row("c0055", "closed", "finished", "validated"),
        reason="the project's check passes; read the patch before applying it",
        role="coder-strong",
    )
    queue.patches["c0055"] = PATCH
    assert collect()["tasks"] == [
        {
            "id": "c0055",
            "title": "Keep the last point",
            "kind": "Code",
            "project": "alpha",
            "state": "finished",
            "outcome": "validated",
            "note": "The project's check passes. Read the patch before applying it.",
            "at": int(datetime(2026, 12, 23, 15, tzinfo=UTC).timestamp()),
            "seconds": 200,
            "model": "mistral-large-4-0",
            "requests": 42,
            "cost": 0.3125,
            "result": {"kind": "patch", "files": 1, "added": 2, "removed": 1, "words": 0},
        }
    ]
    stored = folders / "state/mistral/documents/c0055.gz"
    assert zlib.decompress(stored.read_bytes(), 31).decode() == PATCH


def test_other_kinds_of_work_need_no_change_here(queue: Queue) -> None:
    queue.add(row("c0001", "closed", "finished", "validated"), role="literature")
    queue.add(row("c0002", "closed", "finished", "validated"), role=None)
    kinds = {task["id"]: (task["kind"], task["model"]) for task in collect()["tasks"]}
    assert kinds == {"c0001": ("Literature", None), "c0002": ("Computation", None)}


def test_a_long_title_is_cut(queue: Queue) -> None:
    queue.add({**row("c0001", "closed", "finished", "validated"), "request_id": "word " * 40})
    title = collect()["tasks"][0]["title"]
    assert len(title) <= 90 and title.endswith("word…")


@pytest.mark.parametrize(
    ("costs", "expected"),
    [
        ({"inference_cents": 0, "unknown": 1}, None),
        ({"inference_cents": 5, "unknown": 1}, 0.05),
        ({"inference_cents": 5, "inference_simulated": True}, 0),
    ],
)
def test_costs(queue: Queue, costs: dict[str, Any], expected: float | None) -> None:
    queue.add(row("c0001", "closed", "finished", "validated"), **costs)
    assert collect()["tasks"][0]["cost"] == expected


@pytest.mark.parametrize(
    ("state", "run", "validation", "note", "expected"),
    [
        ("closed", "finished", "validated", "all tasks validated", "validated"),
        ("stopped", "finished", "rejected", "", "rejected"),
        ("stopped", "finished", "inconclusive", "", "inconclusive"),
        ("stopped", "finished", "check_error", "", "error"),
        ("stopped", "failed", "pending", "", "error"),
        ("active", "to_reconcile", "pending", "", "error"),
        ("stopped", "cancelled", "pending", "agent: cancelled, check pending", "stopped"),
        ("stopped", "queued", "pending", "stopped by the operator", "stopped"),
        ("stopped", "queued", "pending", "the authorization has expired", "error"),
    ],
)
def test_outcomes(
    queue: Queue, state: str, run: str, validation: str, note: str, expected: Outcome
) -> None:
    queue.add(row("c0001", state, run, validation), note=note)
    (task,) = collect()["tasks"]
    assert (task["id"], task["project"], task["outcome"]) == ("c0001", "alpha", expected)


def test_selftests_only_show_up_when_they_fail(queue: Queue) -> None:
    queue.add(row("c0001", "closed", "failed", "validated", project="selftest"))
    queue.add(row("c0002", "stopped", "finished", "rejected", project="selftest"))
    assert [task["id"] for task in collect()["tasks"]] == ["c0002"]


@pytest.mark.parametrize(
    ("request_id", "state", "run", "shown"),
    [
        ("sim-v1223152508", "stopped", "failed", False),
        ("selftest-slow-v1223152508b", "stopped", "failed", False),
        ("refused-project-unknown-a1223152348", "stopped", "failed", False),
        ("trial-coder-t1223153511", "closed", "finished", False),
        ("sim-v1223152508", "active", "to_reconcile", True),
        ("selftest-slow-20261223152508", "stopped", "failed", True),  # asked by hand
        ("essai-001", "stopped", "failed", True),
    ],
)
def test_the_checks_of_the_operator_are_left_out(
    queue: Queue, request_id: str, state: str, run: str, shown: bool
) -> None:
    queue.add({**row("c0001", state, run, "pending"), "request_id": request_id})
    assert bool(collect()["tasks"]) is shown


def test_dates_are_read_as_toronto_times_and_sorted(queue: Queue) -> None:
    def utc(month: int, day: int, hour: int) -> int:
        return int(datetime(2026, month, day, hour, tzinfo=UTC).timestamp())

    stopped = ("stopped", "failed", "pending")
    queue.add(row("c0001", *stopped), attempts=[attempt("2026-07-01 10:00:00")])
    queue.add(row("c0002", *stopped), attempts=[attempt("2026-12-22 10:00:00"), attempt()])
    queue.add(row("c0003", *stopped), attempts=[])
    assert [(task["id"], task["at"]) for task in collect()["tasks"]] == [
        ("c0002", utc(12, 23, 14)),
        ("c0003", utc(12, 20, 13)),
        ("c0001", utc(7, 1, 14)),
    ]


def test_a_report_is_asked_again_only_after_a_change(queue: Queue) -> None:
    queue.add(row("c0001", "stopped", "failed", "pending"))
    collect()
    collect()
    assert queue.asked == ["c0001"]

    failed = queue.rows[:]
    queue.rows = [row("c0001", "active", "running", "pending")]  # resumed
    assert collect()["running"] == 1
    queue.rows = failed  # and failed again
    collect()
    assert queue.asked == ["c0001"] * 3


def test_a_failure_that_comes_back_between_two_passes_is_new(queue: Queue) -> None:
    queue.add(row("c0001", "stopped", "failed", "pending"))
    before = collect()["tasks"][0]["at"]
    ended = queue.reports["c0001"]["tasks"][0]["attempts"][0]
    ended["ended"] = "2026-12-23 10:05:00"
    now = NOW + collector.HOUR
    assert collect(now - 300)["tasks"][0]["at"] == before
    assert collect(now)["tasks"][0]["at"] > before
    assert len(queue.asked) == 2


def test_a_result_that_is_not_a_patch(queue: Queue) -> None:
    queue.add(row("c0001", "closed", "finished", "validated"))
    queue.patches["c0001"] = "# Three papers\n\nThey agree.\n"
    result = collect()["tasks"][0]["result"]
    assert result == {"kind": "text", "files": 0, "added": 0, "removed": 0, "words": 5}


ANSWER = """diff --git b/answer.md b/answer.md
new file mode 100644
index 0000000..cb9b812
--- /dev/null
+++ b/answer.md
@@ -0,0 +1,3 @@
+# Why
+
+++ diff --git: it scatters.
\\ No newline at end of file
"""


def test_a_task_without_a_project_gives_its_answer(queue: Queue, folders: Path) -> None:
    queue.add(
        row("c0001", "closed", "finished", "validated", "no-project"),
        reason="the project's check passes; read the patch before applying it",
    )
    queue.patches["c0001"] = ANSWER
    (task,) = collect()["tasks"]
    assert (task["kind"], task["note"]) == ("General", "Nothing checked this result.")
    assert task["result"] == {"kind": "text", "files": 0, "added": 0, "removed": 0, "words": 7}
    stored = zlib.decompress((folders / "state/mistral/documents/c0001.gz").read_bytes(), 31)
    assert stored.decode() == "# Why\n\n++ diff --git: it scatters."


@pytest.mark.parametrize(
    ("project", "patch"),
    [
        ("alpha", ANSWER),  # there, a new page is a change like another
        ("no-project", ANSWER.replace("answer.md", "answer.py")),
        ("no-project", ANSWER + ANSWER.replace("answer", "second")),
        ("no-project", PATCH.replace("x.py", "x.md")),
        ("no-project", "diff --git b/a.md b/a.md\nnew file mode 100644\nindex 0000000..e69de29\n"),
    ],
)
def test_the_other_changes_are_shown_as_changes(queue: Queue, project: str, patch: str) -> None:
    queue.add(row("c0001", "closed", "finished", "validated", project))
    queue.patches["c0001"] = patch
    result = collect()["tasks"][0]["result"]
    assert result is not None
    assert result["kind"] == "patch"


def test_a_failure_without_a_project_keeps_its_reason(queue: Queue) -> None:
    queue.add(
        row("c0001", "stopped", "finished", "inconclusive", "no-project"),
        reason="no change proposed (agent: ok)",
    )
    assert collect()["tasks"][0]["note"] == "No change proposed (agent: ok)."


def test_the_model_is_the_one_of_that_day(queue: Queue) -> None:
    queue.add(row("c0001", "active", "running", "pending"))
    collect()
    queue.rows = [row("c0001", "closed", "finished", "validated")]
    queue.spending = SPENDING.replace("mistral-5-flash", "another-model")
    assert collect()["tasks"][0]["model"] == "mistral-5-flash"


def test_an_unreadable_task_does_not_hide_the_others(queue: Queue) -> None:
    queue.add(row("c0001", "stopped", "finished", "rejected"))
    queue.add(row("c0002", "closed", "finished", "validated"))
    del queue.reports["c0001"]["costs"]
    tasks = {task["id"]: task for task in collect()["tasks"]}
    assert (tasks["c0002"]["cost"], tasks["c0001"]["cost"]) == (0.3125, None)
    assert (tasks["c0001"]["outcome"], tasks["c0001"]["title"]) == ("rejected", "name")
    assert tasks["c0001"]["note"] == "Its report cannot be read."


def test_a_passing_failure_is_not_the_last_word(queue: Queue, folders: Path) -> None:
    queue.add(row("c0001", "closed", "finished", "validated"))
    queue.patches["c0001"] = PATCH
    queue.silent, queue.spending = True, None
    assert collect()["tasks"][0]["cost"] is None

    queue.silent = False
    (task,) = collect(NOW + 300)["tasks"]
    assert (task["cost"], task["model"]) == (0.3125, None)
    queue.spending = SPENDING
    assert collect(NOW + 600)["tasks"][0]["model"] == "mistral-5-flash"
    collect(NOW + 900)
    assert len(queue.asked) == 3  # all is known: nothing more to ask


def test_a_result_that_cannot_be_read_yet_is_asked_again(queue: Queue) -> None:
    queue.add(row("c0001", "closed", "finished", "validated"))
    queue.code = 1  # the command itself failed: it did not say that there is no result
    assert collect()["tasks"][0]["result"] is None
    queue.patches["c0001"] = PATCH
    result = collect(NOW + 300)["tasks"][0]["result"]
    assert result is not None and result["files"] == 1


def test_a_failure_that_lasts_is_not_asked_for_ever(queue: Queue, folders: Path) -> None:
    queue.add(row("c0001", "closed", "finished", "validated"))
    queue.silent = True
    collect()
    memory = folders / "state/mistral/memory.json"
    written = memory.stat().st_mtime_ns
    collect(NOW + 300)
    assert (len(queue.asked), memory.stat().st_mtime_ns) == (2, written)
    collect(NOW + collector.RETRY)
    assert len(queue.asked) == 2


def test_a_long_note_is_cut(queue: Queue) -> None:
    queue.add(row("c0001", "stopped", "finished", "rejected"), reason="word " * 1000)
    note = collect()["tasks"][0]["note"]
    assert note is not None and len(note) <= collector.NOTE_LENGTH + 1


def test_what_may_need_the_user_is_always_sent(queue: Queue) -> None:
    for n in range(collector.SENT_TASKS):
        queue.add(row(f"c{n:04}", "active", "queued", "pending"))
    queue.add(row("c9999", "stopped", "failed", "pending"))
    data = collect()
    assert len(data["tasks"]) == collector.SENT_TASKS + 1
    assert [alert["title"] for alert in alerts(data, NOW)] == ["Error: name"]


def test_many_tasks(queue: Queue, folders: Path) -> None:
    count = collector.SENT_TASKS + 10
    old = [attempt("2026-12-01 10:00:00")]
    for n in range(count):
        queue.add(row(f"c{n:04}", "closed", "finished", "validated"), attempts=old)
    data = collect()
    assert (len(data["tasks"]), data["finished"]) == (collector.SENT_TASKS, count)
    every = zlib.decompress((folders / "state/mistral/documents/tasks.gz").read_bytes(), 31)
    assert len(json.loads(every)) == count


def test_nothing_is_written_when_nothing_changed(queue: Queue, folders: Path) -> None:
    for n in range(collector.SENT_TASKS + 1):
        queue.add(row(f"c{n:04}", "closed", "finished", "validated"))
    collect()
    written = {path: path.stat().st_mtime_ns for path in (folders / "state").rglob("*")}
    assert len(written) > 2
    collect(NOW + 300)
    assert {path: path.stat().st_mtime_ns for path in written} == written


def test_the_oldest_results_leave_the_disk(
    queue: Queue, folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collector, "MAX_RESULTS_ON_DISK", 200)
    for n in range(4):
        queue.add(row(f"c{n}", "closed", "finished", "validated"))
        queue.patches[f"c{n}"] = PATCH
        collect()
    names = [file.stem for file in (folders / "state/mistral/documents").iterdir()]
    assert "c3" in names and len(names) < 4


def test_spending(queue: Queue) -> None:
    november = attempt("2026-11-30 10:00:00")
    queue.add(row("c0001", "closed", "finished", "validated"), attempts=[november])
    queue.add(row("c0002", "closed", "finished", "validated"))
    expected = [{"month": "2026-12", "spent": 1.8712}, {"month": "2026-11", "spent": 0.3125}]
    assert collect()["months"] == expected
    queue.spending = None  # the last figure is better than a guess
    assert collect()["months"] == expected
    # A new month starts at zero, and the one before keeps the figure of the ledger.
    assert collect(NOW + 20 * DAY)["months"][:2] == [{"month": "2027-01", "spent": 0}, expected[0]]


def test_nothing_is_billed_by_a_simulation(queue: Queue) -> None:
    queue.spending = SPENDING.replace("REAL", "SIMULATED")
    assert collect()["months"] == [{"month": "2026-12", "spent": 0}]
    queue.spending = SPENDING
    collect()
    queue.spending = SPENDING.replace("REAL", "SIMULATED")  # what was billed before still counts
    assert collect()["months"] == [{"month": "2026-12", "spent": 1.8712}]


def test_a_figure_read_around_midnight_belongs_to_no_month(queue: Queue) -> None:
    midnight = int(datetime(2026, 12, 31, 23, tzinfo=UTC).timestamp())  # in Paris
    collect(midnight - 1)
    assert collect(midnight + 10 * DAY)["months"][-1] == {"month": "2027-01", "spent": 1.8712}


def test_freeze_and_silent_service(queue: Queue) -> None:
    queue.notices = f"{collector.FROZEN}\n{collector.NOT_RUNNING}\n"
    data = collect()
    assert (data["service_running"], data["frozen"]) == (False, True)


@pytest.mark.parametrize("output", ["", "GLOBAL FREEZE: other words\n" + HEADER, "no table\n"])
def test_an_unexpected_answer_is_refused(output: str) -> None:
    with pytest.raises(CollectorError, match="Unexpected answer"):
        collector.parse_notices(output)


def test_no_answer_from_the_command(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_: object, **__: object) -> None:
        raise subprocess.TimeoutExpired("campaign-service", 10)

    monkeypatch.setattr(subprocess, "run", refuse)
    with pytest.raises(CollectorError, match="cannot be read"):
        collector.campaign("status")


def test_alerts() -> None:
    def task(id: str, outcome: Outcome | None, days: float = 1) -> Task:
        return {
            "id": id,
            "title": f"title {id}",
            "kind": "Code",
            "project": "p",
            "state": "finished" if outcome else "running",
            "outcome": outcome,
            "note": None,
            "at": int(NOW - days * DAY),
            "seconds": 1,
            "model": None,
            "requests": 1,
            "cost": 0.1,
            "result": None,
        }

    def titles(data: MistralData) -> list[str]:
        return [alert["title"] for alert in alerts(data, NOW)]

    data: MistralData = {
        "service_running": True,
        "frozen": True,
        "running": 1,
        "waiting": 2,
        "finished": 6,
        "tasks": [
            task("a", "validated"),
            task("b", "inconclusive"),
            task("c", "rejected"),
            task("d", "error"),
            task("e", "stopped"),
            task("f", "error", days=4),
            task("g", None),
        ],
        "months": [],
    }
    assert titles(data) == [
        "Review: title a",
        "Inconclusive: title b",
        "Check failed: title c",
        "Error: title d",
        "2 tasks are on hold",
    ]
    assert titles({**data, "tasks": [], "waiting": 0}) == []
    down: MistralData = {**data, "tasks": [], "waiting": 0, "service_running": False}
    assert titles(down) == ["Mistral service is down"]
