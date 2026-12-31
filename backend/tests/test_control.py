"""The program that obeys the page: each command, and everything that it must refuse."""

import json
import os
import socket
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from tests.test_budget_file import FILE
from tests.test_passkeys import HOST, ID, Phone, text
from vps_dashboard.control import main, passkeys, record
from vps_dashboard.core.control import read_actions
from vps_dashboard.core.files import MAX_BYTES
from vps_dashboard.domains.cluster import commands as cluster
from vps_dashboard.domains.cluster.budget_file import read_settings
from vps_dashboard.domains.cluster.gateway import (
    ExpiredSession,
    GatewayError,
    NoGateway,
    SilentServer,
)
from vps_dashboard.domains.mistral import commands as mistral
from vps_dashboard.domains.server import commands as server

SETTINGS = read_settings(FILE)
SETTINGS["gpu_hours"] = 70


def ask(name: str, args: object, proof: Any = None) -> Any:
    command = json.dumps({"name": name, "args": args})
    return main.answer(json.dumps({"command": command, "proof": proof}).encode())


def refusal(name: str, args: object, proof: Any = None) -> str:
    said = ask(name, args, proof)
    assert (said["ok"], said["data"]) == (False, None)
    return str(said["error"])


def history(folders: Path) -> list[tuple[str, str | None]]:
    return [(item["title"], item["error"]) for item in read_actions(str(folders / "state"))]


class Gateway:
    """Stands for hpc-campaignd."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, dict[str, Any]]] = []
        self.answers: dict[str, Any] = {
            "list": {"campaigns": [], "clusters": ["rorqual", "trillium", "trilliumgpu"]},
            "check": {"wrong": None, "refusal": None, "tried": False},
            "status": {"budget": {"active_jobs": 0}},
        }

    def talk(self, verb: str, arguments: dict[str, Any], timeout: float) -> Any:
        self.asked.append((verb, arguments))
        answer = self.answers[verb]
        if isinstance(answer, Exception):
            raise answer
        return answer(arguments) if callable(answer) else answer


@pytest.fixture
def gateway(folders: Path, monkeypatch: pytest.MonkeyPatch) -> Gateway:
    gateway = Gateway()
    (folders / "etc").mkdir()
    (folders / "ledgers").mkdir()
    monkeypatch.setattr(cluster, "talk", gateway.talk)
    monkeypatch.setattr(cluster, "BUDGETS", str(folders / "etc"))
    monkeypatch.setattr(cluster, "LEDGERS", str(folders / "ledgers"))
    return gateway


@pytest.fixture
def budget(gateway: Gateway, folders: Path) -> Path:
    path = folders / "etc/study.toml"
    path.write_text(FILE.replace("= 4000 #", "= 70 #"))
    return path


@pytest.fixture
def signed(folders: Path) -> Any:
    """Send a command with the face of the owner."""
    phone = Phone(folders)
    passkeys.accept(passkeys.propose({"id": ID, "key": text(phone.key)}), HOST)

    def send(name: str, args: object) -> Any:
        command = json.dumps({"name": name, "args": args})
        proof = phone.sign(command, passkeys.new_challenge()["number"])
        return main.answer(json.dumps({"command": command, "proof": proof}).encode())

    return send


def test_the_site_cannot_empty_history(folders: Path, capfd: pytest.CaptureFixture[str]) -> None:
    record.record("server", "Backup started", "server")
    for number in range(record.MAX_REFUSED + 20):
        name = f"{number}\nbudget.save: Budget other created, 9000 GPU-h" + "é" * 50_000
        assert "small letters" in refusal("budget.delete", {"name": name})
    lines = history(folders)
    assert ("Backup started", None) in lines and len(lines) == record.MAX_REFUSED + 1
    assert max(len(title) for title, _ in lines) == record.MAX_LETTERS
    assert not any(line.startswith("budget.save") for line in capfd.readouterr().err.splitlines())
    longest = 4 * record.MAX_LETTERS  # bytes of a title, a link or an error
    worst = record.MAX_DONE * (2 * longest + 100) + record.MAX_REFUSED * (3 * longest + 100)
    assert worst < MAX_BYTES  # else the next reading would find nothing


# What is not a command


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"{",
        b"[]",
        b"{}",
        b"\xff",
        b"[" * 100_000,
        json.dumps({"command": "{", "proof": None}).encode(),
        json.dumps({"command": "[]", "proof": None}).encode(),
        json.dumps({"command": '{"name":"budgets"}', "proof": None}).encode(),
        json.dumps({"command": '{"name":["budgets"],"args":{}}', "proof": None}).encode(),
        json.dumps({"command": '{"name":"budgets","args":{}}', "proof": "yes"}).encode(),
        json.dumps({"command": '{"name":"rm","args":{}}', "proof": None}).encode(),
    ],
)
def test_what_is_not_a_command(folders: Path, data: bytes) -> None:
    said = main.answer(data)
    assert not said["ok"] and said["error"] != main.BROKEN
    assert history(folders) == []


def test_arguments_of_another_shape(folders: Path) -> None:
    for name, args in (
        ("job.cancel", {"campaign": "study", "jobs": "12"}),
        ("job.cancel", {"campaign": "study", "jobs": ["12"], "all": True}),
        ("job.retry", {"campaign": "study", "job": "12", "minutes": 1.5}),
        ("service.start", {}),
        ("server.restart", {"now": True}),
        ("budget.save", {"settings": {**SETTINGS, "gpu_hours": "70"}, "old": SETTINGS}),
        ("mistral.pause", []),
    ):
        assert "not written as expected" in refusal(name, args)


# Jobs


def test_a_job_is_cancelled(gateway: Gateway, folders: Path) -> None:
    gateway.answers["cancel"] = {"cancelled": ["12"], "tasks": {"12": "eval_s3"}}
    assert ask("job.cancel", {"campaign": "study", "jobs": ["12"]})["ok"]
    assert gateway.asked == [("cancel", {"campaign": "study", "jobids": ["12"]})]
    assert history(folders) == [("eval_s3 cancelled", None)]


def test_all_the_jobs_of_a_budget_are_cancelled(gateway: Gateway, folders: Path) -> None:
    gateway.answers["cancel"] = {"cancelled": ["12", "13"], "tasks": {}}
    assert ask("job.cancel", {"campaign": "study", "jobs": ["12", "13"]})["data"] is None
    assert history(folders) == [("2 jobs of study cancelled", None)]


def test_a_cancel_that_misses_some_jobs_says_so(gateway: Gateway, folders: Path) -> None:
    gateway.answers["cancel"] = {"cancelled": ["12"], "tasks": {"12": "a"}, "note": "not cancelled"}
    said = ask("job.cancel", {"campaign": "study", "jobs": ["12", "13", "14"]})
    assert said["data"].startswith("1 of 3 jobs cancelled. ")
    assert history(folders) == [("1 of 3 jobs of study cancelled", None)]


def test_the_jobs_to_cancel_must_be_named(gateway: Gateway) -> None:
    for jobs in ([], [""], ["--all"], ["12", "a"], ["१२"]):
        assert refusal("job.cancel", {"campaign": "study", "jobs": jobs}) == "These are not jobs."
    assert gateway.asked == []


def test_what_the_gateway_refuses_is_told(gateway: Gateway, folders: Path) -> None:
    args = {"campaign": "study", "jobs": ["12"]}
    for problem, words in (
        (ExpiredSession("trilliumgpu: no master connection"), "Trillium is not connected"),
        (SilentServer("rorqual: no answer in 40 s"), "does not answer"),
        (NoGateway("no usable answer"), "The gateway of the compute servers does not answer."),
        (GatewayError("not jobs of campaign study: 12"), "Not jobs of campaign study: 12."),
    ):
        gateway.answers["cancel"] = problem
        assert words in refusal("job.cancel", args)
    assert len(history(folders)) == 4
    assert history(folders)[0] == ("Cancel job 12, study", "Not jobs of campaign study: 12.")
    gateway.answers["cancel"] = {"cancelled": []}
    assert "already over" in refusal("job.cancel", args)


def test_a_failed_job_runs_again(gateway: Gateway, folders: Path) -> None:
    gateway.answers["retry"] = {"jobid": "99", "task": "eval_s3", "attempt": 2}
    assert ask("job.retry", {"campaign": "study", "job": "12", "minutes": 390})["ok"]
    assert gateway.asked == [("retry", {"campaign": "study", "jobid": "12", "time": "390"})]
    action = read_actions(str(folders / "state"))[0]
    assert action["title"] == "eval_s3 sent again, 6 h 30 min at most"
    assert action["link"] == "cluster/99"
    assert refusal("job.retry", {"campaign": "study", "job": "12", "minutes": 0})


# Budgets


def test_what_the_form_needs(budget: Path, folders: Path) -> None:
    (budget.parent / "broken.toml").write_text("name = ")
    (budget.parent / "notes.txt").write_text("")
    (folders / "state/control/deleted").mkdir()
    (folders / "state/control/deleted/pilot.toml").write_text(FILE.replace('"study"', '"pilot"', 1))
    data = ask("budgets", {})["data"]
    assert [item["name"] for item in data["settings"]] == ["study"]
    assert [item["name"] for item in data["deleted"]] == ["pilot"]
    assert [item["name"] for item in data["hosts"]] == [
        "Rorqual",
        "Trillium (trillium)",
        "Trillium (trilliumgpu)",
    ]
    assert history(folders) == []


def test_a_budget_is_created_with_a_signature(gateway: Gateway, folders: Path, signed: Any) -> None:
    args = {"settings": {**SETTINGS, "name": "fresh"}, "old": None}
    path = folders / "etc/fresh.toml"
    assert "your face" in refusal("budget.save", args)
    assert not path.exists()
    assert signed("budget.save", args)["ok"]
    assert read_settings(path.read_text()) == args["settings"]
    assert path.stat().st_mode & 0o777 == 0o640
    assert history(folders) == [
        ("Budget fresh created, 70 GPU-h", None),
        ("Create the budget fresh, 70 GPU-h", "This command needs your face or your finger."),
    ]


def test_a_name_is_used_once(budget: Path, folders: Path, signed: Any) -> None:
    (folders / "ledgers/old").mkdir()
    (folders / "state/control/deleted").mkdir()
    (folders / "state/control/deleted/gone.toml").write_text("")
    for name in ("study", "old", "gone"):
        said = signed("budget.save", {"settings": {**SETTINGS, "name": name}, "old": None})
        assert "already used" in said["error"]
    assert budget.read_text() == FILE.replace("= 4000 #", "= 70 #")


def test_a_name_cannot_leave_the_folder(gateway: Gateway, folders: Path, signed: Any) -> None:
    for name in ("../x", "a/b", "", "A", "a" * 25, "a\n", ".x"):
        args = {"settings": {**SETTINGS, "name": name}, "old": None}
        assert "small letters" in signed("budget.save", args)["error"]
        assert "small letters" in refusal("budget.save", {**args, "old": SETTINGS})
        assert "small letters" in refusal("budget.delete", {"name": name})
    assert list((folders / "etc").iterdir()) == []


def test_less_needs_no_signature_but_more_does(budget: Path, folders: Path, signed: Any) -> None:
    args = {"settings": {**SETTINGS, "gpu_hours": 50}, "old": SETTINGS}
    assert ask("budget.save", args)["ok"]
    assert "gpu_hours = 50 # raised" in budget.read_text()
    assert history(folders) == [("Budget study, 70 to 50 GPU-h", None)]
    now = {**SETTINGS, "gpu_hours": 50}
    args = {"settings": {**SETTINGS, "gpu_hours": 60}, "old": now}
    assert "your face" in refusal("budget.save", args)
    assert signed("budget.save", args)["ok"]
    assert "gpu_hours = 60 # raised" in budget.read_text()
    replaced = sorted((folders / "state/control/replaced").iterdir())
    assert replaced and "gpu_hours = " in replaced[0].read_text()


@pytest.mark.parametrize(
    ("change", "is_more"),
    [
        ({"description": "other"}, False),
        ({"expires": "2027-01-01"}, False),
        ({"expires": "2027-03-01"}, True),
        ({"max_active_jobs": 299}, False),
        ({"max_active_jobs": 301}, True),
        ({"scripts": ["slurm/job.sh"]}, True),
        ({"env_allowed": "^$"}, True),
        ({"max_time": "01:00:00"}, True),
        ({"root": "/scratch/other"}, True),
        ({"extra_args": ["--exclusive"]}, True),
    ],
)
def test_what_gives_more(change: Any, is_more: bool) -> None:
    assert cluster.gives_more(SETTINGS, {**SETTINGS, **change}) is is_more


def test_what_the_gateway_would_refuse_is_never_written(gateway: Gateway, budget: Path) -> None:
    before = budget.read_text()
    gateway.answers["check"] = {"wrong": "limits.gpu_hours must be positive", "refusal": None}
    args = {"settings": {**SETTINGS, "gpu_hours": -5}, "old": SETTINGS}
    assert refusal("budget.save", args) == "Must be positive."
    gateway.answers["check"] = NoGateway("away")
    assert "does not answer" in refusal("budget.save", args)
    for value in (float("inf"), float("nan")):
        assert "expected" in refusal(
            "budget.save", {"settings": {**SETTINGS, "gpu_hours": value}, "old": SETTINGS}
        )
    assert budget.read_text() == before


def test_a_form_does_not_undo_what_it_did_not_show(budget: Path, signed: Any) -> None:
    raised = {**SETTINGS, "gpu_hours": 200}
    assert signed("budget.save", {"settings": raised, "old": SETTINGS})["ok"]
    late = {"settings": {**SETTINGS, "expires": "2027-01-01"}, "old": SETTINGS}
    assert "changed since you opened it" in refusal("budget.save", late)
    assert read_settings(budget.read_text()) == raised


def test_two_changes_of_the_budgets_never_run_together(gateway: Gateway, budget: Path) -> None:
    before, seen = budget.read_text(), []

    def meanwhile(arguments: Any) -> Any:
        """The page, or a site that lies, sends another command while the first one is checked."""
        seen.append(refusal("budget.delete", {"name": "study"}))
        seen.append(refusal("budget.save", args))
        return {"wrong": None, "refusal": None, "tried": False}

    gateway.answers["check"] = meanwhile
    args = {"settings": {**SETTINGS, "gpu_hours": 50}, "old": SETTINGS}
    assert ask("budget.save", args)["ok"]
    assert seen == ["Another change is still running. Try again in a moment."] * 2
    assert budget.read_text() != before
    assert ask("budget.delete", {"name": "study"})["ok"]


def test_a_delete_that_is_cut_leaves_a_copy(gateway: Gateway, budget: Path, folders: Path) -> None:
    before = budget.read_text()

    def look(arguments: Any) -> Any:
        [copy] = (folders / "state/control/replaced").iterdir()
        assert copy.read_text() == before and "2000-01-01" in budget.read_text()
        return {"budget": {"active_jobs": 0}}

    gateway.answers["status"] = look
    assert ask("budget.delete", {"name": "study"})["ok"]


def test_a_budget_stays_on_its_server(budget: Path, signed: Any) -> None:
    args = {"settings": {**SETTINGS, "host": "rorqual"}, "old": SETTINGS}
    assert "your face" in refusal("budget.save", args)
    assert "cannot change" in signed("budget.save", args)["error"]
    assert "Nothing has changed" in refusal("budget.save", {"settings": SETTINGS, "old": SETTINGS})


@pytest.mark.parametrize(
    ("said", "expected"),
    [
        ({"tried": True}, ({}, None, True)),
        ({}, ({}, None, False)),
        (
            {"wrong": "slurm.extra_args: long options like '--nodes=1'"},
            ({"extra_args": "Long options like '--nodes=1'."}, None, False),
        ),
        (
            {"wrong": "max_pull_mb must be positive"},
            ({"max_pull_mb": "Must be positive."}, None, False),
        ),
        ({"wrong": "something new"}, ({}, "something new", False)),
        (
            {
                "tried": True,
                "refusal": "sbatch: error: Batch job submission failed: Invalid account or "
                "account/partition combination specified",
            },
            (
                {"account": "Invalid account or account/partition combination specified."},
                None,
                True,
            ),
        ),
        (
            {"tried": True, "refusal": "sbatch: error: invalid partition specified: gpu-big"},
            ({"partition": "Invalid partition specified: gpu-big."}, None, True),
        ),
        (
            {
                "tried": True,
                "refusal": "allocation failure: Requested time limit is invalid (missing or "
                "exceeds some limit)",
            },
            (
                {"max_time": "Requested time limit is invalid (missing or exceeds some limit)."},
                None,
                True,
            ),
        ),
        (
            {
                "tried": True,
                "refusal": "sbatch: unrecognized option '--nodse=1'\nTry \"sbatch --help\" …",
            },
            None,
        ),
        (
            {"tried": True, "refusal": "sbatch: error: The moon is full"},
            ({}, "The moon is full.", True),
        ),
        (  # Trillium, 2026-12-29: the reason comes first, then lines that say nothing
            {
                "tried": True,
                "refusal": "SBATCH ERROR: \n Job output requested to be written to file "
                "slurm-%j.out in the directory\n /home/me/ which is read-only on the compute "
                "nodes.\nSBATCH: 1 error was found.\nSBATCH: Job not submitted because of this "
                "error.\nSBATCH: For more info see https://docs.alliancecan.ca/wiki/Trillium",
            },
            (
                {
                    "root": "Job output requested to be written to file slurm-%j.out in the "
                    "directory /home/me/ which is read-only on the compute nodes."
                },
                None,
                True,
            ),
        ),
        (
            {
                "tried": True,
                "refusal": "SBATCH ERROR: \n The moon is full.\nSBATCH ERROR: \n The sea is low"
                "\nSBATCH: 2 errors were found.\nSBATCH: Job not submitted because of these errors",
            },
            ({}, "The moon is full. The sea is low.", True),
        ),
        (
            {
                "tried": True,
                "refusal": "ERROR:   option --kill-on-invalid-dep not recognized\n"
                "Usage: sbatch [-N nnodes] [-n ntasks]\n  [--output file] [--error file]",
            },
            ({"extra_args": "Option --kill-on-invalid-dep not recognized."}, None, True),
        ),
    ],
)
def test_what_is_wrong_is_told_beside_its_field(
    gateway: Gateway, folders: Path, said: Any, expected: Any
) -> None:
    gateway.answers["check"] = {"wrong": None, "refusal": None, "tried": False, **said}
    data = ask("budget.check", {"settings": SETTINGS, "isTried": True})["data"]
    verb, asked = gateway.asked[0]
    assert (verb, asked["name"], asked["dry_run"]) == ("check", "study", True)
    assert read_settings(asked["file"]) == SETTINGS
    if expected is None:
        assert "--nodse" in data["wrong"]["extra_args"]
    else:
        assert (data["wrong"], data["refusal"], data["was_tried"]) == expected
    assert history(folders) == []


def test_a_budget_is_deleted_once_its_jobs_are_over(
    gateway: Gateway, budget: Path, folders: Path
) -> None:
    before = budget.read_text()

    def status(arguments: dict[str, Any]) -> Any:
        assert arguments == {"campaign": "study", "fresh": True}
        assert "expires = 2000-01-01   # the last day" in budget.read_text()  # closed meanwhile
        return {"budget": {"active_jobs": 2}}

    gateway.answers["status"] = status
    assert refusal("budget.delete", {"name": "study"}) == "2 jobs still use it. Cancel them first."
    assert budget.read_text() == before
    gateway.answers["status"] = ExpiredSession("trilliumgpu: no master connection")
    assert "not connected" in refusal("budget.delete", {"name": "study"})
    assert budget.read_text() == before
    gateway.answers["status"] = {"budget": {"active_jobs": 0}}
    assert ask("budget.delete", {"name": "study"})["ok"]
    assert not budget.exists()
    assert (folders / "state/control/deleted/study.toml").read_text() == before
    assert history(folders)[0] == ("Budget study deleted", None)
    assert refusal("budget.delete", {"name": "study"}) == cluster.NOT_A_BUDGET


# Mistral

CAMPAIGN = """#!/bin/sh
echo "$@" >>"$0.log"
case "$1" in
  status) echo "ID     PROJECT" ;;
  agent) cp "$7" "$0.task"; cat "$0.answer" ;;
  stop) echo "$2: $(cat "$0.stop")" ;;
  freeze | unfreeze) echo done ;;
esac
[ ! -e "$0.refusal" ] || { cat "$0.refusal" >&2; exit 3; }
"""


@pytest.fixture
def queue(folders: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    command = folders / "campaign"
    command.write_text(CAMPAIGN)
    command.chmod(0o755)
    (folders / "campaign.answer").write_text("c0172 created\n")
    (folders / "campaign.stop").write_text("stopping")
    rules = folders / "rules"
    (rules / "projects").mkdir(parents=True)
    (rules / "projects/a.toml").write_text('id = "study"\nprofiles = ["agent"]')
    (rules / "projects/b.toml").write_text('id = "closed"\nprofiles = []')
    (rules / "inference.toml").write_text(
        "[caps_usd]\ntask = 0.30\n"
        '[roles.coder]\nenabled = true\nmodel = "mistralai/small"\n'
        '[roles.other]\nenabled = false\nmodel = "mistralai/off"\n'
    )
    monkeypatch.setattr(mistral, "COMMAND", str(command))
    monkeypatch.setattr(mistral, "RULES", str(rules))
    return folders


TASK = {"project": "study", "role": "coder", "task": " Fix it.\n", "cents": 20, "minutes": 10}


def test_what_a_task_may_ask(queue: Path) -> None:
    assert ask("mistral.offer", {})["data"] == {
        "projects": ["study"],
        "roles": [{"id": "coder", "model": "small"}],
        "max_cents": 30,
        "max_minutes": 30,
    }


def test_a_task_about_no_project(queue: Path) -> None:
    assert "Mistral may not" in refusal("mistral.start", {**TASK, "project": "no-project"})
    (queue / "rules/projects/z.toml").write_text('id = "no-project"\nprofiles = ["agent"]')
    assert ask("mistral.offer", {})["data"]["projects"] == ["no-project", "study"]
    assert ask("mistral.start", {**TASK, "project": "no-project"})["ok"]
    first, _, rest = (queue / "campaign.task").read_text().partition("\n\n")
    assert first == "Fix it."
    assert "answer.md" in rest
    assert refusal("mistral.start", {**TASK, "project": "no-project", "task": " "})


def test_a_task_is_given(queue: Path, folders: Path) -> None:
    assert ask("mistral.start", TASK)["ok"]
    sent = (queue / "campaign.log").read_text().splitlines()[-1].split()
    assert sent[:5] == ["agent", "--project", "study", "--role", "coder"]
    assert sent[-4:] == ["--cents", "20", "--minutes", "10"]
    assert (queue / "campaign.task").read_text() == "Fix it."
    action = read_actions(str(folders / "state"))[0]
    assert action["title"] == "Task given to Mistral, $0.20 at most"
    assert action["link"] == "mistral/c0172"


@pytest.mark.parametrize(
    "change",
    [
        {"project": "closed"},
        {"project": "--spec"},
        {"role": "other"},
        {"cents": 31},
        {"cents": 0},
        {"minutes": 31},
        {"minutes": -1},
        {"task": "  \n"},
        {"task": "é" * 20_000},
    ],
)
def test_a_task_over_the_rules_is_not_sent(queue: Path, change: Any) -> None:
    assert refusal("mistral.start", {**TASK, **change})
    assert "agent" not in (queue / "campaign.log").read_text()


def test_the_refusals_of_the_queue(queue: Path) -> None:
    (queue / "campaign.refusal").write_text(
        "REFUSED  global freeze: nothing new starts (campaign…)\n"
    )
    assert "Mistral is paused" in refusal("mistral.offer", {})
    (queue / "campaign.refusal").write_text("REFUSED  looks like a secret, nothing sent: a.env\n")
    assert refusal("mistral.start", TASK) == (
        "The queue refuses it: looks like a secret, nothing sent: a.env."
    )


def test_a_task_is_stopped(queue: Path, folders: Path) -> None:
    assert ask("mistral.stop", {"task": "c0051"})["ok"]
    assert history(folders) == [("Task c0051 stopped", None)]
    (queue / "campaign.stop").write_text("not active, nothing to stop")
    assert refusal("mistral.stop", {"task": "c0051"}) == "This task is already over."
    assert refusal("mistral.stop", {"task": "--help"}) == "This is not a task."


def test_mistral_is_paused_then_starts_again(queue: Path, folders: Path) -> None:
    assert ask("mistral.pause", {})["ok"]
    assert ask("mistral.resume", {})["ok"]
    assert (queue / "campaign.log").read_text().split() == ["freeze", "unfreeze"]
    assert history(folders) == [("Mistral can work again", None), ("Mistral paused", None)]


# The server


class System:
    def __init__(self) -> None:
        self.states: list[str] = []
        self.starts: list[str] = []
        self.said: list[tuple[str, ...]] = []
        self.inhibited = ""
        self.code = 0

    def __call__(self, *command: str) -> subprocess.CompletedProcess[str]:
        self.said.append(command)
        output = ""
        if command[1] == "is-active":
            output = self.states.pop(0)
        if command[1] == "show":
            output = f"InactiveExitTimestampMonotonic={self.starts.pop(0)}\n"
        if command[0] == "busctl":
            output = json.dumps({"type": "s", "data": self.inhibited})
        code = self.code if command[1] in ("start", "--quiet") else 0
        return subprocess.CompletedProcess(command, code, output, "x\nno such unit")


@pytest.fixture
def system(folders: Path, monkeypatch: pytest.MonkeyPatch) -> System:
    system = System()
    monkeypatch.setattr(server, "system", system)
    monkeypatch.setattr(server, "SETTLED", 0)
    return system


def test_a_failed_service_starts_again(system: System, folders: Path) -> None:
    system.states, system.starts = ["failed", "active"], ["5", "9"]
    assert ask("service.start", {"name": "x@1.service"})["ok"]
    assert ("systemctl", "start", "--no-block", "--", "x@1.service") in system.said
    system.states, system.starts = ["failed", "failed"], ["9"]
    assert "failed again at once" in refusal("service.start", {"name": "x@1.service"})
    system.states, system.starts, system.code = ["failed"], ["9"], 1
    assert "no such unit" in refusal("service.start", {"name": "x@1.service"})


def test_a_service_that_never_began_is_not_said_to_run(system: System) -> None:
    """What it needs is down: `systemctl start` gives no error, and the service is only inactive."""
    system.states, system.starts = ["failed", "inactive"], ["5", "5"]
    assert "did not start" in refusal("service.start", {"name": "x.service"})
    system.states, system.starts = ["failed", "inactive"], ["5", "5\nJob=812"]  # it still waits
    assert ask("service.start", {"name": "x.service"})["ok"]


def test_nothing_else_can_be_started(system: System) -> None:
    system.states = ["inactive", "active"]
    for _ in range(2):
        assert "not down" in refusal("service.start", {"name": "ssh.service"})
    for name in ("", "ssh", "--all.service", "a b.service", "x.service\n", "x.service;reboot"):
        if name != "--all.service":
            assert refusal("service.start", {"name": name}) == "This is not a service."
    assert not any(command[1] == "start" for command in system.said)


def test_a_backup_starts_once(system: System, folders: Path) -> None:
    system.states = ["inactive", "activating"]
    assert ask("backup.start", {})["ok"]
    assert "already running" in refusal("backup.start", {})
    assert history(folders) == [
        ("Back up now", "A backup is already running."),
        ("Backup started", None),
    ]


def test_the_server_restarts_with_a_signature(system: System, folders: Path, signed: Any) -> None:
    assert "your face" in refusal("server.restart", {})
    assert system.said == []
    system.inhibited = "sleep:shutdown"
    assert "asks not to restart" in signed("server.restart", {})["error"]
    assert not any(command[0] == "systemd-run" for command in system.said)
    system.inhibited = "sleep"
    assert signed("server.restart", {})["ok"]
    assert system.said[-1][0] == "systemd-run"
    assert system.said[-1][-2:] == ("/usr/bin/systemctl", "reboot")
    assert history(folders)[0] == ("Server restarted", None)


# The program itself


def test_a_problem_of_the_program_is_not_told_in_detail(
    gateway: Gateway, folders: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    gateway.answers["cancel"] = KeyError("secret detail")
    assert refusal("job.cancel", {"campaign": "study", "jobs": ["1"]}) == main.BROKEN
    assert "secret detail" in capsys.readouterr().err
    assert history(folders) == [("Cancel job 1, study", main.BROKEN)]


def test_history_keeps_a_month(folders: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = folders / "state/control/actions.json"
    path.write_text(
        json.dumps([{"at": 5, "domain": "a", "title": "old", "link": "", "error": None}])
    )
    record.record("server", "new", "server")
    assert history(folders) == [("new", None)]
    monkeypatch.setattr(record, "MAX_DONE", 3)
    for _ in range(5):
        record.record("server", "more", "server")
    assert len(history(folders)) == 3
    path.write_text("{")
    assert history(folders) == []


def test_a_command_makes_the_collector_read_again(gateway: Gateway, folders: Path) -> None:
    pipes = {}
    for name in ("silence", "wake"):
        os.mkfifo(folders / "run/cluster" / name)
        pipes[name] = os.open(folders / "run/cluster" / name, os.O_RDWR | os.O_NONBLOCK)
    gateway.answers["cancel"] = {"cancelled": ["1"], "tasks": {}}
    ask("job.cancel", {"campaign": "study", "jobs": ["1"]})
    assert [os.read(pipe, 9) for pipe in pipes.values()] == [b"\n", b"\n"]
    for pipe in pipes.values():
        os.close(pipe)
    # A link in the place of a pipe: root must not write where it leads.
    victim = folders / "victim"
    victim.write_text("safe")
    for name in ("silence", "wake"):
        (folders / "run/cluster" / name).unlink()
    (folders / "run/cluster/silence").symlink_to(victim)
    (folders / "run/cluster/wake").hardlink_to(victim)
    ask("job.cancel", {"campaign": "study", "jobs": ["1"]})
    assert victim.read_text() == "safe"


PROGRAM = """
import os, sys
os.dup2(int(sys.argv[1]), 3)
from vps_dashboard.control import main
main.main()
"""


def test_the_program_answers_on_its_connection(folders: Path) -> None:
    ours, its = socket.socketpair()
    process = subprocess.Popen(  # noqa: S603
        [sys.executable, "-c", PROGRAM, str(its.fileno())],
        pass_fds=[its.fileno()],
        env={**os.environ, "LISTEN_FDS": "1"},
    )
    its.close()
    with ours:
        ours.sendall(
            json.dumps({"command": '{"name":"challenge","args":{}}', "proof": None}).encode()
        )
        ours.shutdown(socket.SHUT_WR)
        said = b"".join(iter(lambda: ours.recv(4096), b""))
    assert process.wait(10) == 0
    assert json.loads(said)["data"]["passkeys"] == []
