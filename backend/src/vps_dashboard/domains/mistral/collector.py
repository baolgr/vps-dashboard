"""Read the campaign queue through its own command, from the account of the service.

A finished task does not change any more: its report is asked once, then kept on the disk.
"""

import json
import math
import re
import sys
import time
from datetime import datetime
from typing import Any, TypedDict
from zoneinfo import ZoneInfo

from vps_dashboard.core.alerts import DAY, is_recent
from vps_dashboard.core.collector import CollectorError, run_pass
from vps_dashboard.core.command import CommandError, output_of
from vps_dashboard.core.documents import documents, remove_document, write_document
from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import encode, state_path
from vps_dashboard.domains.mistral.data import (
    ALL_TASKS,
    MISTRAL,
    NO_PROJECT,
    MistralData,
    Month,
    Outcome,
    Result,
    Task,
    TaskState,
)

COMMAND = "/opt/campaign/bin/campaign-service"
SNAPSHOTS = "/var/lib/campaign/snapshots"

TORONTO = ZoneInfo("America/Toronto")  # `report` prints local times
PARIS = ZoneInfo("Europe/Paris")  # the ledger of the service counts its months there

# What `status` may print above its table. Any other line is refused instead of being missed.
FROZEN = "GLOBAL FREEZE: nothing new starts"
NOT_RUNNING = "WARNING: the service is not running"

# End of the request names given by the scripts of `operator/` in the `campaign` repository.
OPERATOR_CHECK = re.compile(r"-[avt]\d{10}b?$")

# The work of a role. A role that is not here gives its own name to its tasks.
KINDS = {"coder": "Code", "coder-strong": "Code"}
WITHOUT_PROJECT = "General"
UNCHECKED = "Nothing checked this result."  # the queue only knows that something was written

SPENT = re.compile(r"^ +month +\$([0-9.]+) of ", re.MULTILINE)
ROLES = re.compile(r"^Roles: (.+)$", re.MULTILINE)
SIMULATED = "Gateway: SIMULATED"

SENT_TASKS = 60  # in the summary: the page asks for the others when the user wants them
HOUR = 3600
RETRY = DAY  # a failure that lasts longer is not a passing one
REFUSED = 2  # the exit code of the command when there is nothing to give
MAX_RESULT = 1 << 20  # characters
MAX_RESULTS_ON_DISK = 20 << 20  # bytes, compressed
TITLE_LENGTH = 90
NOTE_LENGTH = 600

type Json = dict[str, Any]
type Row = dict[str, str]


class KnownTask(TypedDict):
    rows: str  # what `status` said about it when it was read
    task: Task
    until: int  # something could not be read: it is asked again at each pass until this time
    again: int | None  # when to read it again although nothing seems to have changed


class Memory(TypedDict):
    """What is kept on the disk between two passes."""

    tasks: dict[str, KnownTask]
    months: dict[str, float]


def collect(now: int, last: MistralData | None) -> MistralData:
    start = time.monotonic()
    notices = parse_notices(campaign("status", "--last", "0"))
    campaigns: dict[str, list[Row]] = {}
    for row in json.loads(campaign("status", "--json")):
        campaigns.setdefault(row["id"], []).append(row)

    stored = read_stored()
    memory = decode(stored)
    spending = read_spending(now, start)
    known = memory["tasks"]
    memory["tasks"] = {
        name: known_task(name, rows, known.get(name), spending.models, now)
        for name, rows in campaigns.items()
        if not is_passed_selftest(rows) and not is_operator_check(rows)
    }
    if spending.month is not None and spending.of is not None:
        memory["months"][spending.of] = spending.month
    prune_results()

    tasks = sorted(
        (item["task"] for item in memory["tasks"].values()),
        key=lambda task: (task["state"] == "finished", -task["at"]),
    )
    if (new := encode(memory)) != stored:
        if len(tasks) > SENT_TASKS:
            write_document(MISTRAL, ALL_TASKS, encode(tasks).decode())
        write_file(state_path(MISTRAL, "memory.json"), new)  # last: a pass cut before starts again
    states = [task["state"] for task in tasks]
    return MistralData(
        service_running=NOT_RUNNING not in notices,
        frozen=FROZEN in notices,
        running=states.count("running"),
        waiting=states.count("waiting"),
        finished=states.count("finished"),
        # Those that may still need the user are always sent, whatever waits before them.
        tasks=[
            task
            for index, task in enumerate(tasks)
            if index < SENT_TASKS or (task["state"] == "finished" and is_recent(task["at"], now))
        ],
        months=months(memory["months"], tasks, now),
    )


def campaign(*arguments: str) -> str:
    return output_of([COMMAND, *arguments], timeout=15, failure="The campaign queue cannot be read")


def parse_notices(output: str) -> set[str]:
    *notices, header = output.splitlines() or [""]
    if not header.startswith("ID ") or not {FROZEN, NOT_RUNNING}.issuperset(notices):
        raise CollectorError("Unexpected answer from the campaign command")
    return set(notices)


# What the service says about a task


def state_of(rows: list[Row]) -> TaskState:
    """An unknown outcome waits for the user, whatever the state of the campaign."""
    if rows[0]["state"] != "active" or any(row["run"] == "to_reconcile" for row in rows):
        return "finished"
    started = any(row["run"] in ("reserved", "running") for row in rows)
    return "running" if started else "waiting"


def is_passed_selftest(rows: list[Row]) -> bool:
    return rows[0]["project"] == "selftest" and rows[0]["state"] == "closed"


def is_operator_check(rows: list[Row]) -> bool:
    """They fail on purpose and print their own verdict. An unknown outcome still shows."""
    return rows[0]["state"] != "active" and bool(OPERATOR_CHECK.search(rows[0]["request_id"]))


def outcome_of(rows: list[Row], note: str) -> Outcome:
    """The service stops a campaign at its first bad task, so the worst state tells the story."""
    if rows[0]["state"] == "closed":
        return "validated"
    checks = {row["validation"] for row in rows}
    runs = {row["run"] for row in rows if row["validation"] != "validated"}
    if "rejected" in checks:
        return "rejected"
    if "check_error" in checks or runs & {"failed", "to_reconcile"}:
        return "error"
    if "inconclusive" in checks:
        return "inconclusive"
    if "cancelled" in runs or note == "stopped by the operator":
        return "stopped"
    return "error"  # refused by the rules, or too many attempts


def known_task(
    name: str, rows: list[Row], known: KnownTask | None, models: dict[str, str], now: int
) -> KnownTask:
    """One task that cannot be read must not hide the others."""
    seen = encode(rows).decode()
    same = known is not None and known["rows"] == seen
    is_due = known is not None and known["again"] is not None and now >= known["again"]
    if known and same and now >= known["until"] and not is_due:
        return known
    try:
        report = json.loads(campaign("report", name, "--json"))
        task, complete = read_task(name, rows, report, models)
        if not matches(task, Task):
            raise ValueError("unexpected values")
    except (CollectorError, LookupError, TypeError, ValueError, AttributeError) as error:
        print(f"{name} cannot be read: {error!r}", file=sys.stderr)
        task, complete = known["task"] if known and same else unread_task(name, rows, now), False
    # The configuration may have changed since: the first model that was seen is the right one.
    if known and known["task"]["model"]:
        task["model"] = known["task"]["model"]
    until = known["until"] if known and same else now + RETRY
    # A failed task that is resumed, and fails again before the next pass, looks the same.
    may_change = task["outcome"] not in (None, "validated") and is_recent(task["at"], now)
    again = now + HOUR if may_change else None
    return KnownTask(rows=seen, task=task, until=0 if complete else until, again=again)


def unread_task(name: str, rows: list[Row], now: int) -> Task:
    """What `status` says about it, without its report."""
    state = state_of(rows)
    finished = state == "finished"
    return Task(
        id=name,
        title=rows[0]["request_id"],
        kind="Task",
        project=rows[0]["project"],
        state=state,
        outcome=outcome_of(rows, "") if finished else None,
        note="Its report cannot be read." if finished else None,
        at=now,
        seconds=None,
        model=None,
        requests=None,
        cost=None,
        result=None,
    )


def read_task(
    name: str, rows: list[Row], report: Json, models: dict[str, str]
) -> tuple[Task, bool]:
    """The task, and whether everything that it has could be read."""
    state, role = state_of(rows), report["request"].get("role")
    attempts = [attempt for task in report["tasks"] for attempt in task["attempts"]]
    seconds = sum(step["seconds"] or 0 for attempt in attempts for step in attempt["steps"])
    costs, finished = report["costs"], state == "finished"
    project = rows[0]["project"]
    kind = KINDS.get(role, role.capitalize()) if role else "Computation"
    result, answered = read_result(name, project) if finished and role else (None, True)
    outcome = outcome_of(rows, report["note"]) if finished else None
    note = read_note(report) if finished else None
    if project == NO_PROJECT:
        kind = WITHOUT_PROJECT
        note = UNCHECKED if outcome == "validated" else note
    task = Task(
        id=name,
        title=read_title(report),
        kind=kind,
        project=project,
        state=state,
        outcome=outcome,
        note=note,
        at=finished_at(report) if finished else local_time(report["created"]),
        seconds=round(seconds) if finished and attempts else None,
        model=models.get(role) if role else None,
        requests=costs.get("requests") if finished else None,
        cost=read_cost(costs) if finished else None,
        result=result,
    )
    return task, answered and (not role or bool(models))


def read_title(report: Json) -> str:
    """The first line of the request. The name given to the service when there is no text."""
    snapshot = str(report["source"].get("snapshot_sha256"))
    title = ""
    if re.fullmatch(r"[0-9a-f]{64}", snapshot):
        try:
            text = read_file(f"{SNAPSHOTS}/{snapshot}/task.txt").decode(errors="replace")
        except OSError:
            text = ""
        lines = (line.strip().lstrip("# ").rstrip(".:") for line in text.splitlines())
        title = next(filter(None, lines), "")
    return shortened(title or report["request_id"], TITLE_LENGTH)


def shortened(text: str, length: int) -> str:
    return text if len(text) <= length else text[: length - 1].rstrip() + "…"


def read_note(report: Json) -> str | None:
    """The verdict of the last task that has one, else what the service says of the campaign."""
    reasons = [task["verdict"].get("reason") for task in report["tasks"]]
    reason = next(filter(None, reversed(reasons)), report["note"] or "")
    parts = [part.strip() for part in reason.split(";")]
    note = ". ".join(part[:1].upper() + part[1:] for part in parts).rstrip(".")
    return shortened(note, NOTE_LENGTH).rstrip(".") + "." if reason else None


def read_cost(costs: Json) -> float | None:
    if costs.get("inference_simulated"):
        return 0.0
    cents: float = costs["inference_cents"]
    return None if costs.get("unknown") and not cents else round(cents / 100, 4)


def finished_at(report: Json) -> int:
    """End of the last attempt. A campaign refused before any only has a creation date."""
    attempts = [attempt for task in report["tasks"] for attempt in task["attempts"]]
    times = [attempt["ended"] or attempt["started"] for attempt in attempts]
    return local_time(max(times, default=report["created"]))


def local_time(value: str) -> int:
    """During the extra hour of the autumn clock change, the result can be one hour off."""
    return int(datetime.fromisoformat(value).replace(tzinfo=TORONTO).timestamp())


# Results


def read_result(name: str, project: str) -> tuple[Result | None, bool]:
    """A task may end without any result: the command then says so. Another failure may pass."""
    try:
        text = campaign("patch", name)[:MAX_RESULT]
    except CollectorError as error:
        return None, isinstance(error, CommandError) and error.code == REFUSED
    if project == NO_PROJECT:
        text = answer_in(text) or text
    if not text.strip():
        return None, True
    write_document(MISTRAL, name, text)
    lines = text.split("\n")
    if not any(line.startswith("diff --git ") for line in lines):
        words = len(text.split())
        return Result(kind="text", files=0, added=0, removed=0, words=words), True
    result = Result(
        kind="patch",
        files=sum(line.startswith("diff --git ") for line in lines),
        added=sum(line.startswith("+") and not line.startswith("+++ ") for line in lines),
        removed=sum(line.startswith("-") and not line.startswith("--- ") for line in lines),
        words=0,
    )
    return result, True


def answer_in(patch: str) -> str | None:
    """The text itself, when all that the patch does is to add one."""
    head, _, body = patch.partition("\n@@ ")
    lines = head.split("\n")
    is_text = lines[0].startswith("diff --git ") and lines[0].endswith((".md", ".txt"))
    rest = body.split("\n")[1:]
    if not is_text or "--- /dev/null" not in lines or any(line[:1] == "d" for line in rest):
        return None
    return "\n".join(line[1:] for line in rest if line.startswith("+"))


def prune_results() -> None:
    """The oldest results leave the disk first. The command of the service still has them."""
    total = 0
    stored = documents(MISTRAL)
    stored.pop(ALL_TASKS, None)
    for name, status in sorted(stored.items(), key=lambda item: -item[1].st_mtime):
        total += status.st_size
        if total > MAX_RESULTS_ON_DISK:
            remove_document(MISTRAL, name)


# Spending


class Spending:
    """The authority is the ledger of the service. Without it, the page adds up the tasks."""

    def __init__(self, output: str, of: str | None = None) -> None:
        spent, roles = SPENT.search(output), ROLES.search(output)
        self.of = of  # the month of the figure, when it is sure
        # Nothing is billed by a simulation, and what was billed before it still counts.
        self.month = None if spent is None or SIMULATED in output else float(spent[1])
        pairs = [item.split(" = ") for item in roles[1].split(", ")] if roles else []
        self.models = {pair[0]: pair[1].rpartition("/")[2] for pair in pairs if len(pair) == 2}


def read_spending(now: int, start: float) -> Spending:
    """`start`: the same moment as `now`, on the monotonic clock."""
    try:
        output = campaign("inference")
        month = month_of(now, PARIS)
        later = now + math.ceil(time.monotonic() - start)
        return Spending(output, month if month == month_of(later, PARIS) else None)
    except CollectorError:  # the page still shows the tasks
        return Spending("")


def month_of(at: int, zone: ZoneInfo) -> str:
    return datetime.fromtimestamp(at, zone).strftime("%Y-%m")


def months(ledger: dict[str, float], tasks: list[Task], now: int) -> list[Month]:
    """Always this month, then those that cost something."""
    spent: dict[str, float] = {month_of(now, PARIS): 0.0}
    for task in tasks:
        month = month_of(task["at"], PARIS)
        spent[month] = spent.get(month, 0.0) + (task["cost"] or 0.0)
    spent |= ledger
    current = month_of(now, PARIS)
    return [
        Month(month=month, spent=round(amount, 4))
        for month, amount in sorted(spent.items(), reverse=True)
        if amount or month == current
    ][:24]


# Memory


def read_stored() -> bytes:
    try:
        return read_file(state_path(MISTRAL, "memory.json"), limit=16 << 20)
    except FileNotFoundError:
        return b""


def decode(stored: bytes) -> Memory:
    try:
        memory = json.loads(stored)
    except ValueError:
        memory = None
    return memory if matches(memory, Memory) else Memory(tasks={}, months={})


def main() -> None:
    run_pass(MISTRAL, collect)
