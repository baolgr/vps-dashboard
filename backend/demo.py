"""Run the site on this machine with made-up data, written as the collectors would.

Usage: uv run python demo.py SCENARIO --static-dir ../frontend/dist
"""

import argparse
import math
import os
import shutil
import socket
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from vps_dashboard.core.alerts import DAY, Level, Past
from vps_dashboard.core.control import ACTIONS, Action
from vps_dashboard.core.documents import write_document
from vps_dashboard.core.feed import look
from vps_dashboard.core.settings import DEFAULT
from vps_dashboard.core.summaries import (
    SCHEMA,
    Source,
    Summary,
    encode,
    write_summary,
)
from vps_dashboard.domains.agents.data import CLAUDE, CODEX, AgentData, Session, SessionState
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
)
from vps_dashboard.domains.cluster.servers import server_named
from vps_dashboard.domains.mistral.collector import SENT_TASKS
from vps_dashboard.domains.mistral.data import (
    ALL_TASKS,
    MISTRAL,
    MistralData,
    Outcome,
    Result,
    Task,
    TaskState,
)
from vps_dashboard.domains.server.data import SERVER, Package, ServerData, Unit, Updates
from vps_dashboard.domains.server.usage import TIERS, record_usage
from vps_dashboard.site.app import Config, Site
from vps_dashboard.site.http import serve

MINUTE, HOUR = 60, 3600

LOG = "\n".join(
    [
        *(
            f"step {n * 25}  loss {1.02 + 2.4 * math.exp(-n / 90):.4f}  lr 2.0e-05"
            for n in range(495)
        ),
        "[eval_s3] loading checkpoint step_4000",
        "[eval_s3] 1024 of 2048 prompts done",
        "torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.50 GiB",
        "srun: error: task 0 exited with code 1",
    ]
)
RUNNING_LOG = "\n".join(LOG.split("\n")[:495])

PATCH = """diff --git a/app/history.py b/app/history.py
--- a/app/history.py
+++ b/app/history.py
@@ -12,5 +12,5 @@ class Point:

 def older_than(points, limit):
-    return [p for p in points if p.at < limit]
+    return [p for p in points if p.at <= limit]
diff --git a/tests/test_history.py b/tests/test_history.py
--- a/tests/test_history.py
+++ b/tests/test_history.py
@@ -30,0 +31,2 @@
+def test_limit_is_included():
+    assert older_than([point(at=10)], limit=10)
"""


def long_patch() -> str:
    files = []
    for n in range(42):
        part = ("cluster", "mistral", "agents", "server")[n % 4]
        name = f"{'backend' if n % 5 else 'tests'}/{part}/module_{n + 1:02}.py"
        files.append(f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n@@ -1,3 +1,9 @@")
        files.append(" from core import Source")
        for k in range(6 + (n * 7) % 19):
            old = k % 5 == 3
            files.append(f"{'-' if old else '+'}value_{k} = Source('{part}').read(limit={k * 10})")
    return "\n".join(files) + "\n"


MATHS = """## Answer

For a lazy reversible chain, the bound holds with a weaker constant than the one asked for:

$$1 - \\lambda_2 \\ge \\frac{\\Phi^2}{4}$$

The request asked for a 2 under the fraction. Step 3 loses the missing factor.

## Step 1. Notation

Let π be the stationary distribution and Φ the conductance of the chain. Both ends of an edge \
carry the same flow, because the chain is reversible.

## Step 2. Level sets

Take the second eigenvector, keep its positive part and order the states by its values. Every \
level set then has a mass of at most one half.

## Step 3. Where the factor is lost

The sum over the edges is split with the inequality of Cauchy and Schwarz:

- one term is bounded by its real value;
- the other one is bounded by **twice** its real value.

A sharper bound of this term would give the constant that was asked for. It was not found.

## What is not proven

The case of a chain that is not reversible. The constant 2.
"""

LITERATURE = """## Short answer

Most papers measure how well a model finds one sentence in a long text. Few measure whether it \
uses several parts of the text together. The two scores disagree in 11 of the 24 papers.

## What was searched

Papers from 2024 to 2026 on the evaluation of long contexts. 61 were found, 24 were kept: those \
that publish their data and compare at least three models.

## What they disagree on

Whether the drop comes from the position of the sentence or from the number of similar sentences \
around it. Nine papers say position, six say similar sentences, nine do not separate the two.
""" + "".join(
    f"""
## Paper {n + 1}

On {3 + n % 6} models, with texts of up to {(32, 64, 128, 256)[n % 4]} thousand words.

Main result: the score falls by {8 + (n * 5) % 31} points between the shortest and the longest \
texts. The code is in `paper_{n + 1}/`.
"""
    for n in range(24)
)

SUMMARY = """The paper keeps only the diagonal and two small blocks of the curvature matrix. \
Training needs 30 % fewer steps on small models, but the gain disappears above one billion \
parameters.

Worth reading: section 4 and the table of failures. The code is not published.
"""

NOTES: dict[Outcome, str] = {
    "validated": "The project's check passes. Read the patch before applying it.",
    "inconclusive": "No check is configured for this project.",
    "rejected": "The project's check fails with this patch.",
    "error": "The agent did not start.",
    "stopped": "Stopped by the operator.",
}

TITLES = [
    ("Code", "Faster start of the data loader"),
    ("Summary", "A paper on cheap curvature"),
    ("Maths", "Bound for the lazy chain"),
    ("Literature", "How long contexts are tested"),
    ("Code", "Split the config module"),
    ("Summary", "Three papers on sparse training"),
]
TEXTS = {"Maths": MATHS, "Literature": LITERATURE, "Summary": SUMMARY}


class Demo:
    """The data of one scenario, dated from now."""

    def __init__(self, now: int) -> None:
        self.now = now
        self.documents: dict[tuple[Source, str], str] = {}

    # Cluster

    def job(
        self, id: int, name: str, campaign: str, state: JobState, ago: float, **more: Any
    ) -> Job:
        failed = state == "failed"
        if state != "pending":
            self.documents[CLUSTER, str(id)] = LOG if failed else RUNNING_LOG
        job = Job(
            id=str(id),
            name=name,
            campaign=campaign,
            host="trillium",
            state=state,
            attempt=2 if failed else 1,
            max_attempts=None,
            gpus=1,
            limit=6 * HOUR,
            at=int(self.now - ago),
            ran=72 * MINUTE if failed else None,
            exit_code="1" if failed else None,
            note="out of memory"
            if failed
            else "Other jobs go first."
            if state == "pending"
            else None,
            has_log=state != "pending",
        )
        return Job(**{**job, **more})  # type: ignore[typeddict-item]

    def campaign(
        self, name: str, host: str, used: float, reserved: float, budget: float, days: float
    ) -> Campaign:
        end = int(self.now + days * DAY)
        return Campaign(
            name=name, host=host, budget=budget, used=used, reserved=reserved, expires_at=end
        )

    def host(self, id: str, state: HostState = "ok", ago: float = DAY) -> Host:
        server = server_named(id)
        return Host(
            id=id,
            name=server.name,
            kind=server.kind,
            state=state,
            since=int(self.now - ago),
            lost_at=None if state == "ok" else int(self.now - ago),
            login=server.login,
            command=server.command,
        )

    def cluster(self, jobs: list[Job], campaigns: list[Campaign], hosts: list[Host]) -> ClusterData:
        known = {host["id"] for host in hosts if host["state"] == "ok"}
        states = [job["state"] if job["host"] in known else "lost" for job in jobs]
        return ClusterData(
            running=states.count("running"),
            pending=states.count("pending"),
            lost=sum(job["state"] != "failed" and job["host"] not in known for job in jobs),
            jobs=jobs,
            campaigns=campaigns,
            hosts=hosts,
            unread=[],
        )

    def past_jobs(self, listed: list[Job], count: int) -> list[PastJob]:
        """Those of the page, then `count` older ones."""

        def past(job: Job, state: PastState, sent: int, ran: int) -> PastJob:
            is_over = state not in ("running", "pending")
            return PastJob(
                id=job["id"],
                name=job["name"],
                campaign=job["campaign"],
                host=job["host"],
                state=state,
                note=job["note"] if state == "failed" else None,
                exit_code={"completed": "0", "failed": job["exit_code"] or "1"}.get(state),
                attempt=job["attempt"],
                gpus=job["gpus"],
                limit=job["limit"] or 6 * HOUR,
                sent=sent,
                ended=sent + 20 * MINUTE + ran if is_over else None,
                ran=ran,
            )

        states: list[PastState] = ["completed", "completed", "failed", "completed", "cancelled"]
        names = ["train_lora_b2", "eval_s3_large_context_seed_4", "probe", "distill_small_to_tiny"]
        found = []
        for job in listed:
            ran = job["ran"] or (self.now - job["at"] if job["state"] == "running" else 0)
            found.append(past(job, job["state"], job["at"] - ran - 20 * MINUTE, ran))
        for n in range(count):
            number, state = 4700 - n, states[n * 7 % 5]
            old = self.job(
                number,
                names[n % 4] + (f"_{n % 9}" if n % 3 else ""),
                "lora" if n % 4 == 0 else "probes" if n % 5 == 0 else "scaling",
                "failed",
                0,
                host="rorqual" if n % 6 == 0 else "trillium",
                gpus=4 if n % 5 == 0 else 1,
                attempt=1 + (n % 4 == 1),
            )
            del self.documents[CLUSTER, str(number)]
            ran = 0 if state == "cancelled" and n % 2 else (17 + n * 37 % 700) * MINUTE
            found.append(past(old, state, int(self.now - (1 + n / 9) * DAY), ran))
        return found

    # Mistral

    def task(
        self,
        number: int,
        kind: str,
        title: str,
        ago: float,
        cost: float | None,
        outcome: Outcome | None = "validated",
        state: TaskState = "finished",
        text: str | None = None,
    ) -> Task:
        id = f"c{number:04}"
        result = None
        if outcome and outcome != "error":
            text = text or TEXTS.get(kind, PATCH)
            self.documents[MISTRAL, id] = text
            lines = text.splitlines()
            patch = kind == "Code"
            result = Result(
                kind="patch" if patch else "text",
                files=sum(line.startswith("diff --git") for line in lines),
                added=sum(line.startswith("+") and not line.startswith("+++") for line in lines),
                removed=sum(line.startswith("-") and not line.startswith("---") for line in lines),
                words=0 if patch else len(text.split()),
            )
        return Task(
            id=id,
            title=title,
            kind=kind,
            project="vps-dashboard" if kind == "Code" else "notes",
            state=state,
            outcome=outcome,
            note=NOTES[outcome] if outcome else None,
            at=int(self.now - ago),
            seconds=380 if outcome else None,
            model="mistral-5-flash" if kind in ("Code", "Summary") else "mistral-large-4-0",
            requests=42 if outcome else None,
            cost=cost if outcome else None,
            result=result,
        )

    def past_tasks(self, first: int, count: int, cost: float, per_day: float) -> list[Task]:
        return [
            self.task(
                first - n,
                *TITLES[n % 6],
                ago=(4 + n / per_day) * DAY,
                cost=cost,
                outcome="rejected" if n % 7 == 4 else "validated",
            )
            for n in range(count)
        ]

    def mistral(self, tasks: list[Task], *spent: float) -> MistralData:
        states = [task["state"] for task in tasks]
        year, month = time.gmtime(self.now)[:2]
        names = [f"{year - (n >= month)}-{(month - n - 1) % 12 + 1:02}" for n in range(len(spent))]
        if len(tasks) > SENT_TASKS:
            self.documents[MISTRAL, ALL_TASKS] = encode(tasks).decode()
        return MistralData(
            service_running=True,
            frozen=False,
            running=states.count("running"),
            waiting=states.count("waiting"),
            finished=states.count("finished"),
            tasks=tasks[:SENT_TASKS],
            months=[
                {"month": name, "spent": value} for name, value in zip(names, spent, strict=True)
            ],
        )

    # Agents and server

    def agent(self, type: str, *sessions: tuple[str, SessionState, float]) -> AgentData:
        return AgentData(
            type=type,
            sessions=[
                Session(
                    id=name,
                    name=name,
                    state=state,
                    since=int(self.now - ago),
                    folder=f"/home/me/projects/{name}",
                    process=0,
                    background=type == "Claude",
                )
                for name, state, ago in sessions
            ],
        )

    def packages(self, count: int, security: int = 0) -> list[Package]:
        names = [
            "linux-firmware",
            "openssh-server",
            "libssl3",
            "curl",
            "git",
            "python3",
            "nginx",
            "systemd",
            "vim",
            "tmux",
        ]
        return [
            Package(
                name=names[n % 10] + (f"-extra{n // 10}" if n > 9 else ""),
                old=None if n % 9 == 8 else f"{1 + n % 7}.{n % 10}.1-1ubuntu2",
                new=f"{1 + n % 7}.{n % 10}.2-1ubuntu2.1",
                security=n < security,
            )
            for n in range(count)
        ]

    def server(
        self,
        storage: int,
        memory: int,
        packages: list[Package],
        backup_ago: float = 9 * HOUR,
        **more: Any,
    ) -> ServerData:
        data = ServerData(
            storage=storage,
            storage_full=storage > DEFAULT["storage"],
            memory=memory,
            memory_since=None,
            failed_units=[],
            backup={
                "last_run_ok": True,
                "last_run_at": int(self.now - backup_ago),
                "last_success_at": int(self.now - backup_ago),
            },
            restart_since=None,
            updates=Updates(
                packages=packages,
                read_at=self.now - HOUR,
                security_since=None,
                last_run=self.now - 12 * HOUR,
            ),
        )
        return ServerData(**{**data, **more})  # type: ignore[typeddict-item]

    # The scenarios

    def normal(self) -> dict[Source, Any]:
        job = self.job
        return {
            CLUSTER: self.cluster(
                [
                    job(4812, "eval_s3", "scaling", "failed", 12 * MINUTE),
                    job(4820, "train_s4", "scaling", "running", 160 * MINUTE),
                    job(4821, "train_s5", "scaling", "running", 158 * MINUTE),
                    job(
                        4824,
                        "probe_a",
                        "probes",
                        "running",
                        18 * MINUTE,
                        limit=HOUR,
                        host="rorqual",
                    ),
                    *(
                        job(
                            4830 + n,
                            f"probe_b{n}",
                            "probes",
                            "pending",
                            35 * MINUTE,
                            host="rorqual",
                        )
                        for n in range(1, 6)
                    ),
                ],
                [
                    self.campaign("scaling", "trillium", 33, 9, 70, 20),
                    self.campaign("probes", "rorqual", 8, 3, 30, 38),
                ],
                [self.host("trillium"), self.host("rorqual")],
            ),
            MISTRAL: self.mistral(
                [
                    self.task(55, "Code", "Keep the last point of a period", HOUR, 0.31),
                    self.task(54, "Summary", "A paper on cheap curvature", 4 * DAY, 0.02),
                    self.task(
                        53, "Code", "Faster start of the data loader", 4.2 * DAY, 0.48, "rejected"
                    ),
                    *self.past_tasks(52, 11, 0.08, 1),
                ],
                1.87,
                4.12,
                0.9,
            ),
            CLAUDE: self.agent(
                "Claude", ("dashboard", "working", 12 * MINUTE), ("paper", "idle", 2 * HOUR)
            ),
            CODEX: self.agent("Codex", ("Codex", "open", 3 * MINUTE)),
            SERVER: self.server(67, 34, self.packages(12)),
        }

    def quiet(self) -> dict[Source, Any]:
        done = [
            self.task(54, "Summary", "A paper on cheap curvature", 4 * DAY, 0.02),
            self.task(53, "Code", "Faster start of the data loader", 4.2 * DAY, 0.48),
        ]
        return {
            CLUSTER: self.cluster(
                [], [self.campaign("scaling", "trillium", 41, 0, 100, 20)], [self.host("trillium")]
            ),
            MISTRAL: self.mistral(done, 0.7),
            CLAUDE: self.agent("Claude", ("dashboard", "idle", 3 * HOUR)),
            CODEX: self.agent("Codex", ("Codex", "closed", 2 * DAY)),
            SERVER: self.server(67, 21, []),
        }

    def busy(self) -> dict[Source, Any]:
        job, lora = self.job, {"host": "rorqual"}
        long = "scaling-long-context"
        return {
            CLUSTER: self.cluster(
                [
                    job(
                        5102, "eval_s3_large_context_seed_4", long, "failed", 12 * MINUTE, attempt=3
                    ),
                    job(5090, "train_lora_b2", "lora", "failed", 2 * HOUR, **lora),
                    job(5071, "sweep_017", "lora", "failed", 3 * HOUR, **lora),
                    *(
                        job(5010 + n, f"probe_{n}", "probes", "failed", (5 + n) * HOUR, **lora)
                        for n in range(8)
                    ),
                    job(77, "notebook_probe", "lab", "running", 200 * MINUTE, host="lab-server"),
                    *(
                        job(
                            5200 + n,
                            f"train_seed_{n}",
                            "lora" if n % 2 else long,
                            "running",
                            (n + 1) * HOUR + 10 * MINUTE,
                            limit=DAY,
                            gpus=1 + 3 * (n % 2),
                            host="rorqual" if n % 2 else "trillium",
                        )
                        for n in range(11)
                    ),
                    *(
                        job(
                            5300 + n,
                            f"sweep_{100 + n}",
                            "lora",
                            "pending",
                            (1 + n % 9) * HOUR,
                            **lora,
                        )
                        for n in range(140)
                    ),
                ],
                [
                    self.campaign(long, "trillium", 612, 190, 1200, 20),
                    self.campaign("lora", "rorqual", 430, 108, 600, 3.6),
                    self.campaign("probes", "rorqual", 44, 12, 200, 41),
                ],
                [self.host("trillium"), self.host("rorqual"), self.host("lab-server")],
            ),
            MISTRAL: self.mistral(
                [
                    self.task(
                        172,
                        "Summary",
                        "Three papers on sparse training",
                        240,
                        None,
                        None,
                        "running",
                    ),
                    self.task(171, "Literature", "How long contexts are tested", 5 * MINUTE, 4.12),
                    self.task(
                        170,
                        "Code",
                        "Split the collectors into modules",
                        40 * MINUTE,
                        2.05,
                        text=long_patch(),
                    ),
                    self.task(169, "Maths", "Bound for the lazy chain", HOUR, 0.31),
                    *self.past_tasks(168, 167, 1.82, 8),
                ],
                312.46,
                148.2,
                61.05,
            ),
            CLAUDE: self.agent(
                "Claude",
                ("infra", "waiting", 8 * MINUTE),
                ("vps-dashboard-redesign-branch", "working", 41 * MINUTE),
                ("paper", "working", 12 * MINUTE),
                ("evaluation-sweep", "working", 9 * MINUTE),
                ("notes", "working", 2 * MINUTE),
                ("review", "idle", HOUR),
                ("bench", "idle", 5 * HOUR),
                ("slides", "idle", DAY),
            ),
            CODEX: self.agent("Codex", ("Codex", "open", 3 * MINUTE)),
            SERVER: self.server(
                91,
                78,
                [],
                backup_ago=31 * HOUR,
                restart_since=self.now - 2 * DAY,
                updates=Updates(
                    packages=self.packages(51, security=3),
                    security_since=self.now - 4 * DAY,
                    read_at=self.now - HOUR,
                    last_run=self.now - 4 * DAY,
                ),
            ),
        }

    def broken(self) -> dict[Source, Any]:
        data = self.normal()
        hosts = [
            self.host("trillium", "expired", 22 * MINUTE),
            self.host("rorqual", "silent", 8 * MINUTE),
        ]
        data[CLUSTER] = self.cluster(data[CLUSTER]["jobs"], data[CLUSTER]["campaigns"], hosts)
        down = Unit(name="campaign.service", since=self.now - 14 * MINUTE)
        data[SERVER]["failed_units"] = [down]
        data[SERVER]["updates"]["read_at"] -= 3 * DAY
        return data

    def empty(self) -> dict[Source, Any]:
        """The first day: nothing was ever launched."""
        return {
            CLUSTER: self.cluster([], [], []),
            MISTRAL: self.mistral([], 0.0),
            CLAUDE: self.agent("Claude"),
            CODEX: self.agent("Codex", ("Codex", "closed", 90 * DAY)),
            SERVER: self.server(
                12,
                9,
                [],
                updates=None,
                backup={"last_run_ok": None, "last_run_at": None, "last_success_at": None},
            ),
        }

    def actions(self) -> list[Action]:
        """What was asked from the page, the last first."""

        def action(
            hours: float, domain: str, title: str, link: str = "", error: str | None = None
        ) -> Action:
            at = int(self.now - hours * HOUR)
            return Action(
                at=at, domain=domain, title=title, link=f"{domain}/{link}".rstrip("/"), error=error
            )

        return [
            action(0.4, "cluster", "Run eval_s3_large_context_seed_4 again, with 8 h", "4812"),
            action(3, "mistral", "New task: Bound for the last layer", "c0056"),
            action(5, "server", "Back up", "backup"),
            action(26, "cluster", "Cancel 12 jobs, scaling"),
            action(
                27,
                "server",
                "Restart the server",
                error="A program asks not to restart now, often an update. Try again in a while.",
            ),
            action(51, "cluster", "New budget: probes, 400 GPU-h on Rorqual until December 31"),
            action(75, "server", "Start campaign.service", "campaign.service"),
        ]

    def past(self) -> list[Past]:
        def past(
            domain: str,
            level: Level,
            title: str,
            days: float,
            minutes: float,
            done: str = "solved",
            link: str = "",
        ) -> Past:
            started = int(self.now - days * DAY)
            return Past(
                id=f"{domain}:{title}",
                domain=domain,
                level=level,
                title=title,
                link=f"{domain}/{link}".rstrip("/"),
                group="",
                started=started,
                ended=int(started + minutes * MINUTE),
                done=done,
            )

        return [
            past("server", "problem", "hpc-campaignd.service was down", 45, 9),
            past("server", "problem", "Backup was late", 13, 120),
            past("server", "problem", "Storage was almost full", 4.8, 180),
            past("cluster", "problem", "eval_s2 failed", 6, 3 * 1440, ""),
            past("server", "problem", "Backup failed", 2.6, 41),
            past("agents", "action", "paper needed an answer", 2.4, 12, "answered"),
            past(
                "mistral",
                "action",
                "Review: A paper on cheap curvature",
                1.2,
                120,
                "reviewed",
                "c0054",
            ),
            past("server", "problem", "vps-dashboard-collect-mistral.service was down", 1.1, 2),
            past("server", "problem", "campaign.service was down", 0.7, 6),
        ]


SCENARIOS: dict[str, Callable[[Demo], dict[Source, Any]]] = {
    "normal": Demo.normal,
    "quiet": Demo.quiet,
    "busy": Demo.busy,
    "broken": Demo.broken,
    "empty": Demo.empty,
}


def write(folder: Path, scenario: str, now: int, *, first: bool) -> None:
    demo = Demo(now)
    sources = SCENARIOS[scenario](demo)
    for source, data in sources.items():
        silent = scenario == "broken" and source in (MISTRAL, CLAUDE)
        summary = Summary(
            schema=SCHEMA,
            at=now,
            error=f"{source.name} cannot be read" if silent else None,
            data=data,
            data_at=now - (14 * MINUTE if silent else MINUTE if source is CLUSTER else 4),
        )
        (folder / "run" / source.name).mkdir(parents=True, exist_ok=True)
        write_summary(str(folder / "run"), source, summary)
    if not first:
        return
    count = {"busy": 340, "empty": 0}.get(scenario, 24)
    jobs = demo.past_jobs(sources[CLUSTER]["jobs"], count)
    demo.documents[CLUSTER, ALL_JOBS] = encode(jobs).decode()
    for (source, name), text in demo.documents.items():
        write_document(source, name, text)
    if scenario == "empty":
        return
    (folder / "state" / ACTIONS).write_bytes(encode(demo.actions()))
    (folder / "state/alerts/past.jsonl").write_bytes(
        b"".join(encode(item) + b"\n" for item in demo.past())
    )
    server = sources[SERVER]
    write_usage(folder / "state", now, server["storage"], server["memory"])


def write_usage(state: Path, now: int, storage: int, memory: int) -> None:
    """The oldest first, each period with its own detail."""
    for name, tier in reversed(TIERS.items()):
        count = 130 if name == "all" else tier.size
        for n in range(count, -1, -1):
            at = now - n * tier.step
            days = n * tier.step / DAY
            wave = 6 * math.sin(at / 20_000) + 3 * math.sin(at / 3_100)
            peak = 34 * math.exp(-(((at / HOUR) % 61 - 30) ** 2) / 4)
            record_usage(
                str(state),
                at,
                round(storage - min(days, 100) * 0.3),
                min(100, round(memory * 0.7 + wave + peak)),
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scenario", choices=SCENARIOS)
    parser.add_argument("--folder", type=Path, required=True, help="for the data: emptied first")
    parser.add_argument("--static-dir", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    folder: Path = args.folder
    if folder.exists():
        if not (folder / ".demo").exists():
            sys.exit(f"{folder} is not a folder of this demo")
        shutil.rmtree(folder)
    for name in ("state/alerts", "state/server", "state/control", "run"):
        (folder / name).mkdir(parents=True)
    (folder / ".demo").touch()
    os.environ["VPS_DASHBOARD_STATE_DIR"] = str(folder / "state")

    write(folder, args.scenario, int(time.time()), first=True)

    def refresh() -> None:
        while True:
            time.sleep(10)
            write(folder, args.scenario, int(time.time()), first=False)

    threading.Thread(target=refresh, daemon=True).start()
    config = Config(
        summaries_dir=str(folder / "run"),
        state_dir=str(folder / "state"),
        static_dir=str(args.static_dir),
        control="",
        terminal="",
        owner=None,
    )
    site = Site(config)
    look(config.feeds, config.summaries_dir, site.store, site.now(), DEFAULT)
    with socket.create_server(("127.0.0.1", args.port)) as listener:
        print(f"http://127.0.0.1:{args.port}  ({args.scenario})", flush=True)
        serve(listener, site)


if __name__ == "__main__":
    main()
