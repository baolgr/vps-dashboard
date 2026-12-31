import io
import json
import socket
import time
import zlib
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Self

import pytest

from tests.conftest import NOW
from vps_dashboard.core.alerts import DAY
from vps_dashboard.core.collector import CollectorError
from vps_dashboard.domains.cluster import collector
from vps_dashboard.domains.cluster.data import ClusterData, Job
from vps_dashboard.domains.cluster.feeds import alerts

DISCONNECTED = "rorqual: no master connection or ssh failure (). A human must run: ssh …"
SILENT = "rorqual: no answer in 300 s, stopped"


def job(
    task: str, state: str, attempt: int = 1, end: str = "2026-12-23T10:00:00", **more: Any
) -> dict[str, Any]:
    """The fields that are read, as `status` gives them."""
    return {
        "jobid": f"{task}{attempt}",
        "task": task,
        "attempt": attempt,
        "gpus": 2,
        "time_min": 240,
        "submitted": "2026-12-22T15:00:00+00:00",
        "state": state,
        "exit_code": "1:0",
        "elapsed_s": 4320,
        "start": "2026-12-23T08:48:00",
        "end": end,
        **more,
    }


class Gateway:
    """Stands for the socket of hpc-campaignd: one line of JSON each way."""

    def __init__(self) -> None:
        self.campaigns: list[dict[str, Any]] = []
        self.answers: dict[str, Any] = {}
        self.logs: dict[str, str] = {}
        self.asked: list[tuple[str, ...]] = []

    def add(self, name: str, *jobs: dict[str, Any], **changes: Any) -> None:
        cluster = changes.get("cluster", "trilliumgpu")
        self.campaigns.append({"name": name, "cluster": cluster})
        budget = {"cap_gpu_hours": 40.0, "used_gpu_hours": 11.5, "reserved_gpu_hours": 0.8}
        data = {
            "campaign": name,
            "cluster": cluster,
            "expires": changes.get("expires", "2027-01-31"),
            "jobs": list(jobs),
            "budget": budget,
        }
        self.answers[name] = {"ok": True, "data": data}

    def refuse(self, name: str, error: str) -> None:
        self.answers[name] = {"ok": False, "error": error}

    def answer(self, question: dict[str, Any]) -> Any:
        arguments = question["args"]
        self.asked.append((question["verb"], *map(str, arguments.values())))
        if question["verb"] == "list":
            return {"ok": True, "data": {"campaigns": self.campaigns}}
        if question["verb"] == "logs":
            text = self.logs.get(arguments["jobid"])
            if text is None:
                return {"ok": False, "error": "no log yet at …"}
            return {"ok": True, "data": {"jobid": arguments["jobid"], "text": text}}
        return self.answers[arguments["campaign"]]

    def connect(self, path: str) -> None:
        assert path == "/run/hpc-campaignd/sock"

    def sendall(self, line: bytes) -> None:
        answer = self.answer(json.loads(line))
        self.reply = answer if isinstance(answer, bytes) else json.dumps(answer).encode() + b"\n"

    def makefile(self, _: str) -> io.BytesIO:
        return io.BytesIO(self.reply)

    def settimeout(self, _: float) -> None: ...
    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None: ...


@pytest.fixture
def gateway(folders: Path, monkeypatch: pytest.MonkeyPatch) -> Gateway:
    gateway = Gateway()
    monkeypatch.setattr(socket, "socket", lambda *_: gateway)
    return gateway


def utc(*parts: int) -> int:
    return int(datetime(*parts, tzinfo=UTC).timestamp())  # type: ignore[arg-type, misc]


def test_jobs_and_budgets(gateway: Gateway) -> None:
    states = ["RUNNING", "COMPLETING", "PENDING", "SUBMITTED", "COMPLETED", "CANCELLED"]
    gateway.add("one", *(job(state, state) for state in states))
    gateway.add("two", job("a", "RUNNING"))
    data = collector.collect(NOW, None)
    assert (data["running"], data["pending"], data["unread"]) == (3, 2, [])
    assert data["campaigns"][0] == {
        "name": "one",
        "host": "trilliumgpu",
        "budget": 40,
        "used": 11.5,
        "reserved": 0.8,
        "expires_at": utc(2027, 2, 1, 5),  # the end of the last day, in Toronto
    }
    assert [(host["name"], host["state"], host["since"]) for host in data["hosts"]] == [
        ("Trillium", "ok", NOW)
    ]


def test_the_details_of_a_job(gateway: Gateway) -> None:
    gateway.add("one", job("eval", "TIMEOUT", attempt=2))
    assert collector.collect(NOW, None)["jobs"] == [
        {
            "id": "eval2",
            "name": "eval",
            "campaign": "one",
            "host": "trilliumgpu",
            "state": "failed",
            "attempt": 2,
            "max_attempts": None,
            "gpus": 2,
            "limit": 14_400,
            "at": utc(2026, 12, 23, 15),
            "ran": 4320,
            "exit_code": "1",
            "note": "out of time",
            "has_log": False,
        }
    ]


def test_the_times_of_a_server_are_local(gateway: Gateway) -> None:
    gateway.add("west", job("a", "RUNNING"), cluster="fir")
    gateway.add("other", job("b", "RUNNING", start="Unknown"), cluster="new-server")
    data = collector.collect(NOW, None)
    assert {job["name"]: job["at"] for job in data["jobs"]} == {
        "a": utc(2026, 12, 23, 15, 48),  # British Columbia stays in summer time since 2026
        "b": NOW - 4320,
    }
    # A server that nobody described still shows up.
    assert data["hosts"][1]["name"] == "new-server"
    assert data["hosts"][1]["command"] is None


@pytest.mark.parametrize(
    ("reason", "note"),
    [
        ("", None),
        ("None", None),
        ("Priority", "Other jobs go first."),
        ("QOSMaxJobsPerUserLimit", "The scheduler says: QOSMaxJobsPerUserLimit."),
    ],
)
def test_why_a_job_waits(gateway: Gateway, reason: str, note: str | None) -> None:
    gateway.add("one", job("a", "PENDING", reason=reason))
    assert collector.collect(NOW, None)["jobs"][0]["note"] == note


@pytest.mark.parametrize(
    ("value", "expected"), [("1:0", "1"), ("0:9", "signal 9"), ("", None), ("0:0", "0")]
)
def test_exit_codes(value: str, expected: str | None) -> None:
    assert collector.read_exit_code(value) == expected


def test_only_reading_verbs_are_sent(gateway: Gateway) -> None:
    gateway.add("one", job("a", "RUNNING"), job("b", "FAILED"))
    collector.collect(NOW, None)
    assert {verb for verb, *_ in gateway.asked} == {"list", "status", "logs"}


def test_a_failure_counts_until_there_is_a_new_attempt(gateway: Gateway) -> None:
    gateway.add(
        "one",
        job("tried-again", "RUNNING", attempt=2),
        job("tried-again", "FAILED"),
        job("failed-twice", "FAILED"),
        job("failed-twice", "TIMEOUT", attempt=2),
        job("given-up", "FAILED"),
        job("given-up", "CANCELLED", attempt=2),
        job("old", "OUT_OF_MEMORY", end="2026-12-20T11:00:00"),
        job("no-date", "NODE_FAIL", end="Unknown"),
    )
    jobs = collector.collect(NOW, None)["jobs"]
    assert [(job["id"], job["at"]) for job in jobs if job["state"] == "failed"] == [
        ("failed-twice2", utc(2026, 12, 23, 15)),
        ("no-date1", utc(2026, 12, 22, 15)),
    ]


def test_a_campaign_that_cannot_be_read_does_not_hide_the_others(gateway: Gateway) -> None:
    gateway.add("refused")
    gateway.refuse("refused", "sacct/squeue failed (rc 1): …")
    gateway.add("cut")
    gateway.answers["cut"] = b'{"ok": true, "da'
    gateway.campaigns.append({"name": "bad-file", "error": "campaign.toml: …"})
    gateway.add("fine", job("a", "RUNNING"))
    data = collector.collect(NOW, None)
    assert [item["name"] for item in data["unread"]] == ["refused", "cut", "bad-file"]
    later = collector.collect(NOW + 300, data)
    assert {item["since"] for item in later["unread"]} == {NOW}
    assert (data["running"], [item["name"] for item in data["campaigns"]]) == (1, ["fine"])
    assert [host["state"] for host in data["hosts"]] == ["ok"]


@pytest.mark.parametrize(("error", "state"), [(DISCONNECTED, "expired"), (SILENT, "silent")])
def test_a_lost_server_keeps_its_last_values(gateway: Gateway, error: str, state: str) -> None:
    gateway.add("away", job("a", "RUNNING"), cluster="rorqual")
    gateway.add("also-away", cluster="rorqual")
    gateway.add("fine", job("b", "RUNNING"))
    before = collector.collect(NOW, None)
    gateway.refuse("away", error)
    gateway.asked.clear()
    data = collector.collect(NOW + 300, before)
    assert {job["name"] for job in data["jobs"]} == {"a", "b"}
    assert (data["unread"], len(data["campaigns"])) == ([], 3)
    assert {host["name"]: (host["state"], host["since"]) for host in data["hosts"]} == {
        "Rorqual": (state, NOW + 300),
        "Trillium": ("ok", NOW),
    }
    # The same server is not asked twice: each question could wait for minutes.
    assert ("status", "also-away") not in gateway.asked

    # Nobody knows whether its jobs still run.
    assert (before["running"], before["lost"]) == (2, 0)
    assert (data["running"], data["lost"]) == (1, 1)

    later = collector.collect(NOW + 600, data)
    assert (later["hosts"][0]["since"], later["hosts"][0]["lost_at"]) == (NOW + 300, NOW + 300)
    # The reason may change: the last news of the jobs are as old.
    gateway.refuse("away", SILENT if error == DISCONNECTED else DISCONNECTED)
    changed = collector.collect(NOW + 900, later)["hosts"][0]
    assert (changed["since"], changed["lost_at"]) == (NOW + 900, NOW + 300)


def test_a_failed_job_leaves_on_its_day_even_when_its_server_is_away(gateway: Gateway) -> None:
    gateway.add("away", job("a", "FAILED"), job("b", "RUNNING"))
    before = collector.collect(NOW, None)
    gateway.refuse("away", SILENT)
    failed_at = next(item["at"] for item in before["jobs"] if item["state"] == "failed")
    for age, names in ((3 * DAY - 1, {"a", "b"}), (3 * DAY, {"b"})):
        data = collector.collect(failed_at + age, before)
        assert {item["name"] for item in data["jobs"]} == names
        assert len(alerts(data, failed_at + age)) == len(names) - 1


def test_the_jobs_of_an_unread_campaign_are_not_counted(gateway: Gateway) -> None:
    gateway.add("strange", job("a", "RUNNING"), job("b", "PENDING"))
    gateway.add("fine", job("c", "RUNNING"))
    before = collector.collect(NOW, None)
    gateway.refuse("strange", "refused")
    data = collector.collect(NOW + 300, before)
    assert (data["running"], data["pending"], data["lost"]) == (1, 0, 2)
    assert len(data["jobs"]) == 3


def test_the_last_values_survive_a_restart_of_the_machine(gateway: Gateway) -> None:
    gateway.add("away", job("a", "FAILED"), cluster="rorqual")
    gateway.logs["a1"] = "text"
    before = collector.collect(NOW, None)
    gateway.refuse("away", DISCONNECTED)  # every session is closed by the restart
    after = collector.collect(NOW + 300, None)
    assert (after["jobs"], after["campaigns"]) == (before["jobs"], before["campaigns"])
    assert after["jobs"][0]["has_log"]
    assert after["hosts"][0]["state"] == "expired"
    assert [a["id"] for a in alerts(after, NOW + 300)] == ["cluster:failed:a1", "cluster:rorqual"]


@pytest.mark.parametrize("text", ["", "[]", "{}", '{"jobs": [1]}'])
def test_damaged_last_values_are_ignored(gateway: Gateway, folders: Path, text: str) -> None:
    (folders / "state/cluster/last.json").write_text(text)
    gateway.add("away", cluster="rorqual")
    gateway.refuse("away", DISCONNECTED)
    assert collector.collect(NOW, None)["jobs"] == []


@pytest.mark.parametrize(
    "change",
    [
        {"expires": None},
        {"expires": "soon"},
        {"expires": "9999-12-31"},
        {"budget": None},
        {"budget": {"cap_gpu_hours": "many", "used_gpu_hours": 0, "reserved_gpu_hours": 0}},
        {"jobs": None},
        {"jobs": [{"jobid": "1"}]},
        {"jobs": [job("a", "RUNNING", gpus="two")]},
    ],
)
def test_an_unexpected_campaign_does_not_hide_the_others(
    gateway: Gateway, change: dict[str, Any]
) -> None:
    gateway.add("strange")
    gateway.answers["strange"]["data"].update(change)
    gateway.add("fine", job("b", "RUNNING"))
    data = collector.collect(NOW, None)
    assert [item["name"] for item in data["unread"]] == ["strange"]
    assert [item["name"] for item in data["campaigns"]] == ["fine"]
    assert [item["name"] for item in data["jobs"]] == ["b"]


def test_a_silent_gateway_makes_the_block_unknown(
    folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(*_: object) -> None:
        raise PermissionError(13, "Permission denied", "/run/private")

    monkeypatch.setattr(socket, "socket", refuse)
    with pytest.raises(CollectorError, match=r"^The cluster gateway does not answer$"):
        collector.collect(NOW, None)


# Logs


def stored(folders: Path) -> dict[str, str]:
    """The logs. The list of the past jobs is beside them."""
    files = {file.stem: file for file in (folders / "state/cluster/documents").glob("*.gz")}
    del files["jobs"]
    return {id: zlib.decompress(file.read_bytes(), 31).decode() for id, file in files.items()}


def test_logs_are_kept_clean(gateway: Gateway, folders: Path) -> None:
    gateway.add("one", job("a", "FAILED"))
    gateway.logs["a1"] = "\x1b[31mred\x1b[0m\r\n 10 %\r 90 %\r100 %\nend\x00\n\n" + "x" * 3000
    assert collector.collect(NOW, None)["jobs"][0]["has_log"]
    assert stored(folders) == {"a1": "red\n100 %\nend\n\n" + "x" * 2000}


def test_a_title_without_an_end_does_not_hide_the_log(gateway: Gateway, folders: Path) -> None:
    gateway.add("one", job("a", "FAILED"))
    gateway.logs["a1"] = "\x1b]0;training\nTraceback"
    collector.collect(NOW, None)
    assert stored(folders) == {"a1": "\nTraceback"}


def test_a_strange_number_only_costs_its_log(gateway: Gateway) -> None:
    gateway.add("one", {**job("a", "FAILED"), "jobid": "a/1"}, job("b", "FAILED"))
    gateway.logs["b1"] = "log"
    jobs = collector.collect(NOW, None)["jobs"]
    assert {item["id"]: item["has_log"] for item in jobs} == {"a/1": False, "b1": True}


def test_a_few_logs_at_a_time(gateway: Gateway) -> None:
    failed = [job(f"f{n}", "FAILED", end=f"2026-12-23T10:0{n}:00") for n in range(3)]
    running = [job(f"r{n}", "RUNNING") for n in range(3)]
    gateway.add("one", *failed, *running)
    gateway.logs = {f"{kind}{n}1": "text" for kind in "fr" for n in range(3)}

    def read(now: int) -> list[str]:
        gateway.asked.clear()
        collector.collect(now, None)
        return [asked[2] for asked in gateway.asked if asked[0] == "logs"]

    assert read(NOW) == ["f21", "f11", "f01", "r01"]
    assert read(NOW) == ["r11", "r21"]
    # Later, only the running jobs have something new to say.
    assert read(int(time.time()) + collector.RUNNING_LOG_AGE + 1) == ["r01", "r11", "r21"]


def test_a_log_that_does_not_exist_is_not_asked_for_ever(gateway: Gateway) -> None:
    gateway.add("one", job("a", "FAILED"))
    data = collector.collect(NOW, None)  # it failed two hours ago
    assert not data["jobs"][0]["has_log"]
    gateway.asked.clear()
    assert not collector.collect(NOW, None)["jobs"][0]["has_log"]
    assert not any(verb == "logs" for verb, *_ in gateway.asked)


def test_what_was_read_while_it_ran_is_kept_when_the_last_log_is_missing(
    gateway: Gateway, folders: Path
) -> None:
    gateway.add("one", job("a", "RUNNING"))
    gateway.logs["a1"] = "epoch 3"
    collector.collect(NOW, None)
    gateway.answers["one"]["data"]["jobs"] = [job("a", "FAILED")]
    del gateway.logs["a1"]
    assert collector.collect(NOW, None)["jobs"][0]["has_log"]
    assert stored(folders) == {"a1": "epoch 3"}


def test_the_log_of_a_forgotten_job_is_removed(gateway: Gateway, folders: Path) -> None:
    gateway.add("one", job("a", "FAILED"))
    gateway.logs["a1"] = "text"
    collector.collect(NOW, None)
    assert stored(folders) == {"a1": "text"}
    gateway.answers["one"]["data"]["jobs"] = []
    collector.collect(NOW, None)
    assert stored(folders) == {}


# Alerts


def made(name: str, campaign: str, days: float) -> Job:
    return {
        "id": name,
        "name": name,
        "campaign": campaign,
        "host": "trillium",
        "state": "failed",
        "attempt": 1,
        "max_attempts": None,
        "gpus": 1,
        "limit": 60,
        "at": int(NOW - days * DAY),
        "ran": 1,
        "exit_code": "1",
        "note": None,
        "has_log": False,
    }


def titles(data: ClusterData) -> list[str]:
    return [alert["title"] for alert in alerts(data, NOW)]


def empty() -> ClusterData:
    return ClusterData(running=0, pending=0, lost=0, jobs=[], campaigns=[], hosts=[], unread=[])


def test_each_failure_is_an_alert() -> None:
    data = empty()
    data["jobs"] = [made("a", "grid", 2), made("b", "fine", 1), made("old", "grid", 3)]
    assert titles(data) == ["a failed", "b failed"]
    assert alerts(data, NOW)[0]["link"] == "cluster/a"

    # Even when there are many: the page groups them, but each is seen and solved on its own.
    data["jobs"] = [made(f"j{n}", "grid", 1 + n / 10) for n in range(6)]
    found = alerts(data, NOW)
    assert [alert["id"] for alert in found] == [f"cluster:failed:j{n}" for n in range(6)]
    assert {alert["group"] for alert in found} == {"{} jobs of grid failed"}


def test_budgets_and_servers() -> None:
    def campaign(name: str, used: float, days: float, budget: float = 100) -> Any:
        end = int(NOW + days * DAY)
        base = {"name": name, "host": "fir", "budget": budget, "used": used}
        return {**base, "reserved": 10, "expires_at": end}

    data = empty()
    data["campaigns"] = [
        campaign("fine", 70, 8),
        campaign("full", 71, 8),
        campaign("ending", 0, 6.5),
        campaign("tomorrow", 0, 1.5),
        campaign("last-day", 0, 0.5),
        campaign("over", 99, -1),
        campaign("empty", 0, 8, budget=0),
    ]
    data["unread"] = [{"name": "x", "since": NOW}]
    data["hosts"] = [
        collector.make_host("fir", "expired", None, NOW),
        collector.make_host("rorqual", "silent", None, NOW),
    ]
    assert titles(data) == [
        "Fir session expired",
        "x cannot be read",
        "full budget is 81 % committed",
        "ending budget ends in 6 days",
        "tomorrow budget ends tomorrow",
        "last-day budget ends today",
    ]


# The past


def past(folders: Path) -> list[dict[str, Any]]:
    data = zlib.decompress((folders / "state/cluster/documents/jobs.gz").read_bytes(), wbits=31)
    found: list[dict[str, Any]] = json.loads(data)
    return found


def test_every_job_is_kept_for_history(gateway: Gateway, folders: Path) -> None:
    states = ["RUNNING", "PENDING", "COMPLETED", "CANCELLED", "TIMEOUT"]
    gateway.add("one", *(job(state, state) for state in states))
    collector.collect(NOW, None)
    found = {item["name"]: item for item in past(folders)}
    assert [found[state]["state"] for state in states] == [
        "running",
        "pending",
        "completed",
        "cancelled",
        "failed",
    ]
    assert found["TIMEOUT"]["note"] == "out of time"
    assert (found["TIMEOUT"]["ran"], found["TIMEOUT"]["ended"]) == (4320, utc(2026, 12, 23, 15))
    assert (found["RUNNING"]["ran"], found["RUNNING"]["ended"]) == (0, None)
    assert found["COMPLETED"]["exit_code"] is None


def test_the_past_is_written_only_when_it_changes(gateway: Gateway, folders: Path) -> None:
    gateway.add("one", job("a", "RUNNING"))
    collector.collect(NOW, None)
    path = folders / "state/cluster/documents/jobs.gz"
    first = path.stat().st_ino
    gateway.answers["one"]["data"]["jobs"][0]["elapsed_s"] += 300
    collector.collect(NOW, None)
    assert path.stat().st_ino == first
    gateway.answers["one"]["data"]["jobs"][0]["state"] = "COMPLETED"
    collector.collect(NOW, None)
    assert past(folders)[0]["state"] == "completed"


def test_the_jobs_of_a_deleted_budget_stay(gateway: Gateway, folders: Path) -> None:
    gateway.add("one", job("a", "COMPLETED"), job("b", "RUNNING"))
    gateway.add("two", job("c", "FAILED"))
    collector.collect(NOW, None)
    gateway.refuse("two", SILENT)  # away: nothing is known about it, nothing changes
    gateway.campaigns.pop(0)
    collector.collect(NOW, None)
    found = {item["name"]: (item["state"], item["note"]) for item in past(folders)}
    assert found == {
        "a": ("completed", None),
        "b": ("cancelled", "its budget was removed"),
        "c": ("failed", None),
    }


def test_a_damaged_past_is_made_again(gateway: Gateway, folders: Path) -> None:
    gateway.add("one", job("a", "COMPLETED"))
    collector.collect(NOW, None)
    path = folders / "state/cluster/documents/jobs.gz"
    for damage in (b"", b"x", zlib.compress(b"{", wbits=31), zlib.compress(b'[{"a":1}]', wbits=31)):
        path.write_bytes(damage)
        collector.collect(NOW, None)
        assert [item["name"] for item in past(folders)] == ["a"]
