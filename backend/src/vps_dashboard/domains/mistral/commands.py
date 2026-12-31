"""What the user can do with the tasks of the models, through the command of the queue.

`campaign` checks everything again: the project, the spending, and what may leave this server.
"""

import os
import re
import subprocess
import sys
import tempfile
import time
import tomllib
from typing import Any, TypedDict

from vps_dashboard.core.control import Command, Done, Nothing, Question, Refused, hurry
from vps_dashboard.core.summaries import read_summary
from vps_dashboard.domains.mistral.data import MISTRAL, NO_PROJECT, Offer, Role

COMMAND = "/usr/local/bin/campaign"
RULES = "/etc/campaign"
TIMEOUT = 40  # seconds: the page stops waiting after 45

MAX_MINUTES = 30  # of one task: MAX_SECONDS in `campaign/recipes.py`
MAX_TASK = 32 << 10  # bytes: MAX_TASK in `campaign/inference.py`

# What the model only says in its messages is not kept: the queue collects files.
IN_FILES = (
    "\n\nThis task is about no project: the current folder is empty but for a README. Write the"
    " result in files here. An answer in words goes in answer.md, in Markdown."
)

TASK = re.compile(r"c[0-9]{1,9}", re.ASCII)
CREATED = re.compile(r"^(c[0-9]+) created$", re.MULTILINE)


class Start(TypedDict):
    project: str
    role: str
    task: str
    cents: int
    minutes: int


class Stop(TypedDict):
    task: str


def campaign(*arguments: str) -> str:
    """Its refusals are sentences for the user."""
    try:
        result = subprocess.run(  # noqa: S603 (a fixed program, without a shell)
            [COMMAND, *arguments],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=TIMEOUT,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C.UTF-8"},
            cwd="/",
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise Refused("The queue of Mistral does not answer.") from error
    if result.returncode:
        said = result.stderr.decode(errors="replace").strip()
        print(f"campaign {arguments[0]}: {said}", file=sys.stderr)
        raise Refused(explain(said))
    return result.stdout.decode(errors="replace")


def explain(said: str) -> str:
    refused = re.search(r"^(?:REFUSED|ERROR) +(.+)$", said, re.MULTILINE)
    if refused is None:
        return "The queue of Mistral had a problem. The journal of the server says which one."
    if refused[1].startswith("global freeze"):
        return "Mistral is paused. Let it start again first."
    return f"The queue refuses it: {refused[1].rstrip('.')}."


def rules(name: str) -> dict[str, Any]:
    with open(f"{RULES}/{name}", "rb") as file:
        return tomllib.load(file)


def offer(args: Nothing) -> Offer:
    """What the rules of the queue allow today. Asks the queue first: better now than after the
    text is written."""
    campaign("status", "--last", "0")
    try:
        inference = rules("inference.toml")
        names = sorted(name for name in os.listdir(f"{RULES}/projects") if name.endswith(".toml"))
        files = [rules(f"projects/{name}") for name in names]
        projects = [item["id"] for item in files if "agent" in item.get("profiles", [])]
        return Offer(
            projects=sorted(projects, key=lambda id: id != NO_PROJECT),
            roles=[
                Role(id=id, model=role["model"].rpartition("/")[2])
                for id, role in inference["roles"].items()
                if role.get("enabled")
            ],
            max_cents=round(inference["caps_usd"]["task"] * 100),
            max_minutes=MAX_MINUTES,
        )
    except (OSError, ValueError, LookupError) as error:
        raise Refused("The rules of Mistral cannot be read.") from error


def start(args: Start) -> Done:
    allowed = offer(Nothing())
    if args["project"] not in allowed["projects"]:
        raise Refused("Mistral may not read this project.")
    if args["role"] not in [role["id"] for role in allowed["roles"]]:
        raise Refused("This model is not available.")
    if not 0 < args["cents"] <= allowed["max_cents"]:
        raise Refused("This is more than a task may spend.")
    if not 0 < args["minutes"] <= allowed["max_minutes"]:
        raise Refused("This is longer than a task may last.")
    text = args["task"].strip()
    if text and args["project"] == NO_PROJECT:
        text += IN_FILES
    if not text or len(text.encode(errors="replace")) > MAX_TASK:
        raise Refused("The task is empty, or longer than 32 000 letters.")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", errors="replace") as file:
        file.write(text)
        file.flush()
        said = campaign(
            "agent",
            *("--project", args["project"], "--role", args["role"], "--task", file.name),
            *("--request-id", f"page-{time.time_ns() // 1_000_000}"),
            *("--cents", str(args["cents"]), "--minutes", str(args["minutes"])),
        )
    created = CREATED.search(said)
    if created is None:
        raise Refused("The queue gave an unexpected answer. Look at the page before you try again.")
    hurry("mistral")
    return Done(
        f"Task given to Mistral, ${args['cents'] / 100:.2f} at most", f"mistral/{created[1]}"
    )


def stop(args: Stop) -> Done:
    title = title_of(args["task"])
    if "nothing to stop" in campaign("stop", args["task"]):
        raise Refused("This task is already over.")
    hurry("mistral")
    return Done(f"{title} stopped", f"mistral/{args['task']}")


def title_of(id: str) -> str:
    if not TASK.fullmatch(id):
        raise Refused("This is not a task.")
    view = read_summary(os.environ["VPS_DASHBOARD_SUMMARIES_DIR"], MISTRAL, int(time.time()))
    tasks = view.data["tasks"] if view.data else []
    return next((task["title"] for task in tasks if task["id"] == id), f"Task {id}")


def pause(args: Nothing) -> Done:
    campaign("freeze")
    hurry("mistral")
    return Done("Mistral paused", "mistral")


def resume(args: Nothing) -> Done:
    campaign("unfreeze")
    hurry("mistral")
    return Done("Mistral can work again", "mistral")


COMMANDS = {
    "mistral.start": Command("mistral", Start, start, lambda args: "Give a task to Mistral"),
    "mistral.stop": Command("mistral", Stop, stop, lambda args: "Stop a task of Mistral"),
    "mistral.pause": Command("mistral", Nothing, pause, lambda args: "Pause Mistral"),
    "mistral.resume": Command("mistral", Nothing, resume, lambda args: "Let Mistral start again"),
}
QUESTIONS = {"mistral.offer": Question(Nothing, offer)}
