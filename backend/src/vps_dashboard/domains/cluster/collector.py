"""Read the Slurm campaigns through the gateway of the server, hpc-campaignd.

The gateway would also accept to submit and cancel jobs: only the three verbs that read may be
asked here.
"""

import json
import os
import sys
import zlib
from datetime import date, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from vps_dashboard.core.alerts import is_recent
from vps_dashboard.core.collector import CollectorError, run_pass
from vps_dashboard.core.documents import (
    NAME,
    clean,
    documents,
    read_document,
    remove_document,
    touch_document,
    write_document,
)
from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import encode, state_path
from vps_dashboard.domains.cluster.data import (
    ALL_JOBS,
    CLUSTER,
    Campaign,
    ClusterData,
    Host,
    HostState,
    Job,
    JobState,
    PastJob,
    PastState,
    Unread,
)
from vps_dashboard.domains.cluster.gateway import (
    ExpiredSession,
    GatewayError,
    Json,
    SilentServer,
    talk,
)
from vps_dashboard.domains.cluster.servers import server_named

TIMEOUT_SECONDS = 60

TORONTO = ZoneInfo("America/Toronto")  # the gateway expires campaigns in this time zone

# https://slurm.schedmd.com/sacct.html, JOB STATE CODES. A cancelled job was stopped on purpose.
FAILED = {
    "BOOT_FAIL": "the node did not start",
    "DEADLINE": "past its deadline",
    "FAILED": None,
    "NODE_FAIL": "the node failed",
    "OUT_OF_MEMORY": "out of memory",
    "PREEMPTED": "stopped for another job",
    "REVOKED": "moved to another cluster",
    "SPECIAL_EXIT": None,
    "TIMEOUT": "out of time",
}
RUNNING = {"RUNNING", "COMPLETING"}
OVER = {*FAILED, "CANCELLED", "COMPLETED"}

# https://slurm.schedmd.com/job_reason_codes.html
WAITS = {
    "Dependency": "It waits for the end of another job.",
    "Priority": "Other jobs go first.",
    "Resources": "The scheduler has not found a free place yet.",
}

KEPT = "last.json"  # the last answer, on the disk

ORDER: list[JobState] = ["failed", "running", "pending"]
MAX_JOBS = 300

# The gateway reads the end of a log on the compute server, with one command each time.
LOG_LINES = 500
LOG_LINE_LENGTH = 2000
LOGS_PER_PASS = 4
RUNNING_LOG_AGE = 600  # seconds before the log of a running job is read again
LOG_DELAY = 1800  # a job that failed longer ago than this and has no log will never have one

type Verb = Literal["list", "status", "logs"]


def collect(now: int, last: ClusterData | None) -> ClusterData:
    """After a restart of the machine the summary is gone and every session is closed: what was
    known before is read from the disk."""
    kept = read_kept()
    data = read_all(now, last or kept)
    if data != kept:
        write_file(state_path(CLUSTER, KEPT), encode(data))
    return data


def read_kept() -> ClusterData | None:
    try:
        kept = json.loads(read_file(state_path(CLUSTER, KEPT)))
    except OSError, ValueError:
        return None
    return kept if matches(kept, ClusterData) else None


def read_all(now: int, last: ClusterData | None) -> ClusterData:
    try:
        listed = ask("list")["campaigns"]
    except GatewayError as error:
        raise CollectorError("The cluster gateway does not answer") from error

    data = ClusterData(running=0, pending=0, lost=0, jobs=[], campaigns=[], hosts=[], unread=[])
    before = {item["name"]: item["since"] for item in last["unread"]} if last else {}
    states: dict[str, HostState] = {}
    past: dict[str, list[PastJob]] = {}
    for entry in listed:
        name = entry["name"]
        # The gateway gives no server for a campaign whose file it cannot read.
        host = entry.get("cluster") or known_host(last, name)
        if states.setdefault(host, "ok") == "ok":
            try:
                if "error" in entry:
                    raise GatewayError(entry["error"])
                past[name] = read_campaign(data, ask("status", campaign=name), now)
                continue
            except SilentServer:
                states[host] = "silent"
            except ExpiredSession:
                states[host] = "expired"
            except Exception as error:  # refused, or unexpected: the others must still show
                print(f"{name} cannot be read: {error!r}", file=sys.stderr)
                data["unread"].append(Unread(name=name, since=before.get(name, now)))
        # A lost server is asked only once: its other campaigns would wait for nothing.
        keep_last(data, last, name, now)

    remember_jobs(past, {entry["name"] for entry in listed})
    states.pop("", None)
    read_logs(data["jobs"], states, now)
    data["hosts"] = [make_host(id, state, last, now) for id, state in states.items()]
    unread = {item["name"] for item in data["unread"]}
    for job in data["jobs"]:
        if job["state"] == "failed":
            continue
        known = states[job["host"]] == "ok" and job["campaign"] not in unread
        data[job["state"] if known else "lost"] += 1
    data["jobs"].sort(key=lambda job: (ORDER.index(job["state"]), -job["at"]))
    del data["jobs"][MAX_JOBS:]
    return data


def ask(verb: Verb, **arguments: str | int) -> Json:
    return talk(verb, arguments, TIMEOUT_SECONDS)


def read_campaign(data: ClusterData, status: Json, now: int) -> list[PastJob]:
    """Every job that it ever sent. Those that matter now go in the summary."""
    budget = status["budget"]
    campaign = Campaign(
        name=status["campaign"],
        host=status["cluster"],
        budget=budget["cap_gpu_hours"],
        used=budget["used_gpu_hours"],
        reserved=budget["reserved_gpu_hours"],
        expires_at=end_of(date.fromisoformat(status["expires"])),
    )
    jobs = read_jobs(status["campaign"], status["cluster"], status["jobs"], now)
    past = [past_job(status["campaign"], status["cluster"], job) for job in status["jobs"]]
    if not (matches(campaign, Campaign) and matches(jobs, list[Job])) or not matches(
        past, list[PastJob]
    ):
        raise ValueError("unexpected values")  # they would make the whole summary unreadable
    data["campaigns"].append(campaign)
    data["jobs"] += jobs
    return past


def read_jobs(campaign: str, host: str, jobs: list[Json], now: int) -> list[Job]:
    """What runs, what waits, and the tasks whose last attempt failed recently."""
    zone = ZoneInfo(server_named(host).time_zone)
    last_attempts = {job["task"]: job for job in sorted(jobs, key=lambda job: job["attempt"])}
    found = []
    for job in jobs:
        submitted = int(datetime.fromisoformat(job["submitted"]).timestamp())
        state: JobState
        note, ran, exit_code = None, None, None
        if job["state"] in RUNNING:
            state, at = "running", local_time(job["start"], zone) or now - job["elapsed_s"]
        elif job["state"] not in OVER:
            state, at, note = "pending", submitted, waits_for(job.get("reason") or "")
        elif job["state"] in FAILED and job is last_attempts[job["task"]]:
            # Slurm may have no date: the failure must still show up.
            state, at = "failed", local_time(job["end"], zone) or submitted
            if not is_recent(at, now):
                continue
            note, ran = FAILED[job["state"]], job["elapsed_s"]
            exit_code = read_exit_code(job["exit_code"])
        else:
            continue
        found.append(
            Job(
                id=job["jobid"],
                name=job["task"],
                campaign=campaign,
                host=host,
                state=state,
                attempt=job["attempt"],
                max_attempts=job.get("max_attempts"),
                gpus=job["gpus"],
                limit=job["time_min"] * 60,
                at=at,
                ran=ran,
                exit_code=exit_code,
                note=note,
                has_log=False,
            )
        )
    return found


def past_job(campaign: str, host: str, job: Json) -> PastJob:
    state: PastState
    if job["state"] in RUNNING:
        state = "running"
    elif job["state"] == "COMPLETED":
        state = "completed"
    elif job["state"] == "CANCELLED":
        state = "cancelled"
    else:
        state = "failed" if job["state"] in FAILED else "pending"
    is_over = job["state"] in OVER
    return PastJob(
        id=job["jobid"],
        name=job["task"],
        campaign=campaign,
        host=host,
        state=state,
        note=FAILED.get(job["state"]),
        exit_code=read_exit_code(job["exit_code"]) if state == "failed" else None,
        attempt=job["attempt"],
        gpus=job["gpus"],
        limit=job["time_min"] * 60,
        sent=int(datetime.fromisoformat(job["submitted"]).timestamp()),
        ended=local_time(job["end"], ZoneInfo(server_named(host).time_zone)) if is_over else None,
        # The time of a running job would make a new list at each pass: it is in the summary.
        ran=job["elapsed_s"] if is_over else 0,
    )


def remember_jobs(read: dict[str, list[PastJob]], listed: set[str]) -> None:
    """The gateway forgets a budget with its file. Its jobs stay here, for History."""
    before = b""
    kept: list[PastJob] = []
    try:
        stored = read_document(os.environ["VPS_DASHBOARD_STATE_DIR"], CLUSTER.name, ALL_JOBS)
        before = zlib.decompress(stored, wbits=31)
        kept = json.loads(before)
    except FileNotFoundError:
        pass
    except (OSError, ValueError, zlib.error) as error:
        print(f"the past jobs cannot be read: {error}", file=sys.stderr)
    if not matches(kept, list[PastJob]):
        kept = []
    rows = [job for jobs in read.values() for job in jobs]
    for job in kept:
        if job["campaign"] in read:
            continue
        if job["campaign"] not in listed and job["state"] in ("running", "pending"):
            # Nobody can say any more how it ended.
            job = PastJob({**job, "state": "cancelled", "note": "its budget was removed"})
        rows.append(job)
    rows.sort(key=lambda job: (-job["sent"], job["id"]))
    if (new := encode(rows)) != before:
        write_document(CLUSTER, ALL_JOBS, new.decode())


def waits_for(reason: str) -> str | None:
    if reason in ("", "None"):
        return None
    return WAITS.get(reason, f"The scheduler says: {reason}.")


def read_exit_code(value: str) -> str | None:
    """Slurm writes `code:signal`."""
    code, _, signal = value.partition(":")
    return f"signal {signal}" if signal not in ("", "0") else code or None


def local_time(value: str, zone: ZoneInfo) -> int | None:
    try:
        return int(datetime.fromisoformat(value).replace(tzinfo=zone).timestamp())
    except ValueError:
        return None


def end_of(day: date) -> int:
    """A campaign still works on its last day."""
    return int(datetime.combine(day + timedelta(days=1), time(), TORONTO).timestamp())


def known_host(last: ClusterData | None, campaign: str) -> str:
    hosts = [item["host"] for item in last["campaigns"] if item["name"] == campaign] if last else []
    return hosts[0] if hosts else ""


def keep_last(data: ClusterData, last: ClusterData | None, campaign: str, now: int) -> None:
    """What cannot be read now is shown as it was: the page says that the server is away. A failed
    job still leaves on its day, with its alert: without it, nobody could say that it was seen."""
    if last:
        data["jobs"] += [
            job
            for job in last["jobs"]
            if job["campaign"] == campaign
            and (job["state"] != "failed" or is_recent(job["at"], now))
        ]
        data["campaigns"] += [item for item in last["campaigns"] if item["name"] == campaign]


def make_host(id: str, state: HostState, last: ClusterData | None, now: int) -> Host:
    server = server_named(id)
    since, lost_at = now, None if state == "ok" else now
    for host in last["hosts"] if last else []:
        if host["id"] == id:
            since = host["since"] if host["state"] == state else now
            lost_at = lost_at and (host["lost_at"] or now)
    return Host(
        id=id,
        name=server.name,
        kind=server.kind,
        state=state,
        since=since,
        lost_at=lost_at,
        login=server.login,
        command=server.command,
    )


def read_logs(jobs: list[Job], states: dict[str, HostState], now: int) -> None:
    """A few per pass, the most useful first, and never on a server that is away."""
    read_at = {id: int(status.st_mtime) for id, status in documents(CLUSTER).items()}
    asked = 0
    for job in wanted_logs(jobs, read_at, now):
        if asked == LOGS_PER_PASS:
            break
        if states.get(job["host"]) != "ok":
            continue
        asked += 1
        try:
            text = ask("logs", campaign=job["campaign"], jobid=job["id"], tail=LOG_LINES)["text"]
        except SilentServer:
            states[job["host"]] = "silent"
            continue
        except ExpiredSession:
            states[job["host"]] = "expired"
            continue
        except GatewayError:
            if job["state"] == "running" or now - job["at"] < LOG_DELAY:
                continue
            if job["id"] in read_at:  # what was read while it ran is better than nothing
                touch_document(CLUSTER, job["id"])
                continue
            text = ""  # an empty document remembers that there is none
        lines = clean(text).rstrip().split("\n")
        write_document(CLUSTER, job["id"], "\n".join(line[:LOG_LINE_LENGTH] for line in lines))

    known = {job["id"]: job for job in jobs}
    for id, status in documents(CLUSTER).items():
        if id in known:
            known[id]["has_log"] = status.st_size > EMPTY_DOCUMENT
        elif id != ALL_JOBS:
            remove_document(CLUSTER, id)


EMPTY_DOCUMENT = 20  # bytes of a compressed text without any character


def wanted_logs(jobs: list[Job], read_at: dict[str, int], now: int) -> list[Job]:
    """Each failed job once, the latest first. Then the running ones, in turn."""
    jobs = [job for job in jobs if NAME.fullmatch(job["id"])]
    failed = [job for job in jobs if job["state"] == "failed" and is_older(job, read_at)]
    running = [
        job
        for job in jobs
        if job["state"] == "running" and now - read_at.get(job["id"], 0) >= RUNNING_LOG_AGE
    ]
    failed.sort(key=lambda job: -job["at"])
    running.sort(key=lambda job: read_at.get(job["id"], 0))
    return failed + running


def is_older(job: Job, read_at: dict[str, int]) -> bool:
    """The log was read before the job failed, or never."""
    return read_at.get(job["id"], 0) < job["at"]


def main() -> None:
    run_pass(CLUSTER, collect)
