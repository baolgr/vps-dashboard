"""What the user can do with the jobs and the budgets. See `docs/control.md`."""

import os
import re
import sys
import time
from collections.abc import Mapping
from typing import Any, TypedDict

from vps_dashboard.control.record import folder
from vps_dashboard.core.control import Command, Done, Nothing, Question, Refused, hurry
from vps_dashboard.domains.cluster.budget_file import PLACES, changed, new_file, read_settings
from vps_dashboard.domains.cluster.data import Budgets, Check, HostName, Settings
from vps_dashboard.domains.cluster.gateway import (
    ExpiredSession,
    GatewayError,
    Json,
    NoGateway,
    SilentServer,
    talk,
)
from vps_dashboard.domains.cluster.servers import SERVERS, server_named

BUDGETS = "/etc/hpc-campaigns"
LEDGERS = "/var/lib/hpcgw/campaigns"  # one folder for each budget that ever sent something

TIMEOUT = 40  # seconds: the page stops waiting after 45

NAME = re.compile(r"[a-z][a-z0-9-]{0,23}", re.ASCII)  # the rule of the gateway
JOB = re.compile(r"[0-9]{1,20}", re.ASCII)

NOT_A_BUDGET = "There is no budget with this name."
EXPIRED = "2000-01-01"


def gateway(verb: str, **arguments: object) -> Json:
    """Its refusals become sentences for the user."""
    try:
        return talk(verb, arguments, TIMEOUT)
    except ExpiredSession as error:
        raise Refused(f"{server_of(error)} is not connected. Open its session first.") from error
    except SilentServer as error:
        raise Refused(
            "The compute server does not answer. Look at the page before you try again."
        ) from error
    except NoGateway as error:
        raise Refused("The gateway of the compute servers does not answer.") from error
    except GatewayError as error:
        raise Refused(sentence(str(error))) from error


def server_of(error: GatewayError) -> str:
    """The gateway writes the server first: `rorqual: no master connection…`"""
    return server_named(str(error).partition(":")[0]).name


def sentence(message: str) -> str:
    return message[:1].upper() + message[1:].rstrip(".") + "."


# Jobs


class Cancel(TypedDict):
    campaign: str
    jobs: list[str]


class Retry(TypedDict):
    campaign: str
    job: str
    minutes: int


def cancel(args: Cancel) -> Done:
    if not args["jobs"] or not all(map(JOB.fullmatch, args["jobs"])):
        raise Refused("These are not jobs.")
    data = gateway("cancel", campaign=args["campaign"], jobids=args["jobs"])
    hurry("cluster")
    cancelled = data["cancelled"]
    if not cancelled:
        raise Refused("Nothing to cancel: it is already over.")
    count, asked = len(cancelled), len(set(args["jobs"]))
    if count < asked:
        what = f"{count} of {asked} jobs"
        return Done(
            f"{what} of {args['campaign']} cancelled",
            "history/jobs",
            f"{what} cancelled. Look at the others: they may have just ended.",
        )
    names = data.get("tasks", {})
    what = names.get(cancelled[0], cancelled[0])
    if count > 1:
        what = f"{count} jobs of {args['campaign']}"
    return Done(f"{what} cancelled", "history/jobs")


def cancel_attempt(args: Cancel) -> str:
    count = len(args["jobs"])
    return (
        f"Cancel {f'job {args["jobs"][0]}' if count == 1 else f'{count} jobs'}, {args['campaign']}"
    )


def retry(args: Retry) -> Done:
    if not JOB.fullmatch(args["job"]) or args["minutes"] <= 0:
        raise Refused("This is not a job.")
    sent = gateway("retry", campaign=args["campaign"], jobid=args["job"], time=str(args["minutes"]))
    hurry("cluster")
    return Done(
        f"{sent['task']} sent again, {hours(args['minutes'])} at most", f"cluster/{sent['jobid']}"
    )


def hours(minutes: int) -> str:
    whole, rest = divmod(minutes, 60)
    return " ".join([*([f"{whole} h"] if whole else []), *([f"{rest} min"] if rest else [])])


# Budgets


class Save(TypedDict):
    settings: Settings
    old: Settings | None  # what the form showed when it was opened. None: a new budget


class Delete(TypedDict):
    name: str


class Try(TypedDict):
    settings: Settings
    isTried: bool


def path_of(name: str) -> str:
    """The name comes from the page and goes in a path."""
    if not NAME.fullmatch(name):
        raise Refused("A name has small letters, digits and dashes, 24 at most.")
    return f"{BUDGETS}/{name}.toml"


def read_budget(name: str) -> tuple[str, Settings]:
    try:
        with open(path_of(name), encoding="utf-8", newline="") as file:
            text = file.read()
        return text, read_settings(text)
    except FileNotFoundError:
        raise Refused(NOT_A_BUDGET) from None
    except ValueError as error:
        raise Refused(
            "The file of this budget cannot be read: look at it in a terminal."
        ) from error


def read_budgets(directory: str) -> list[Settings]:
    found = []
    try:
        names = sorted(name for name in os.listdir(directory) if name.endswith(".toml"))
    except FileNotFoundError:
        return []
    for name in names:
        try:
            with open(f"{directory}/{name}", encoding="utf-8") as file:
                found.append(read_settings(file.read()))
        except (OSError, ValueError) as error:  # the page says that this one cannot be read
            print(f"{directory}/{name}: {error}", file=sys.stderr)
    return found


def budgets(args: Nothing) -> Budgets:
    settings = read_budgets(BUDGETS)
    live = {item["name"] for item in settings}
    deleted = [item for item in read_budgets(f"{folder()}/deleted") if item["name"] not in live]
    try:
        known = talk("list", {}, TIMEOUT).get("clusters") or list(SERVERS)
    except GatewayError:
        known = list(SERVERS)
    names = [server_named(id).name for id in known]
    hosts = [
        HostName(id=id, name=name if names.count(name) == 1 else f"{name} ({id})")
        for id, name in zip(known, names, strict=True)
    ]
    return Budgets(hosts=hosts, settings=settings, deleted=deleted)


def check(args: Try) -> Check:
    """Nothing is written. The gateway loads the settings, then the compute server tries them."""
    path_of(args["settings"]["name"])
    return check_file(new_file(args["settings"]), args["settings"], args["isTried"])


def check_file(text: str, settings: Settings, is_tried: bool) -> Check:
    said = gateway("check", name=settings["name"], file=text, dry_run=is_tried)
    if wrong := said["wrong"]:
        setting = setting_in(wrong)
        if setting is None:
            return Check(wrong={}, refusal=wrong, was_tried=False)
        return Check(wrong={setting: explain(wrong)}, refusal=None, was_tried=False)
    if refusal := said["refusal"]:
        words = clean(refusal)
        setting = refused_setting(words, settings)
        if setting is None:
            return Check(wrong={}, refusal=words, was_tried=True)
        return Check(wrong={setting: words}, refusal=None, was_tried=True)
    return Check(wrong={}, refusal=None, was_tried=said["tried"])


def setting_in(message: str) -> str | None:
    """The gateway names the setting: `slurm.extra_args: long options…`"""
    for setting, (_, key) in PLACES.items():
        if re.match(rf"(\w+\.)?{key}\b", message):
            return setting
    return None


def explain(message: str) -> str:
    """Without the name of the setting, which the field already gives."""
    return sentence(re.sub(r"^(\w+\.)?\w+:? ", "", message, count=1))


def clean(message: str) -> str:
    """`sbatch: error: Batch job submission failed: Invalid account…`: only the reason is useful.

    Trillium checks a job before Slurm does. It writes each reason under a line `SBATCH ERROR:`,
    then lines that only say that there was one.
    """
    if reasons := re.findall(r"(?ms)^SBATCH ERROR:(.*?)(?=^SBATCH|\Z)", message):
        return " ".join(sentence(" ".join(reason.split())) for reason in reasons)
    lines = [line.strip() for line in message.splitlines()]
    told = [line for line in lines if re.match(r"(sbatch: )?error:", line, re.IGNORECASE)]
    words = re.sub(
        r"^(sbatch: |error:\s+|allocation failure: |Batch job submission failed: )+",
        "",
        told[-1] if told else message.strip(),
        flags=re.IGNORECASE,
    )
    return sentence(words)


# The words of Slurm: https://github.com/SchedMD/slurm/blob/master/src/common/slurm_errno.c
SLURM_SAYS = (
    (r"partition name|partition specified|partition in job|for .*partition", "partition"),
    (r"account|association", "account"),
    (r"time limit", "max_time"),
    (r"generic resource|gres|gpu", "gpu_option"),
    (r"read-only on the compute nodes", "root"),  # Trillium, for a log in the home folder
)


def refused_setting(message: str, settings: Settings) -> str | None:
    if option := re.search(r"option '?(--[a-z-]+)", message, re.IGNORECASE):
        is_gpu = settings["gpu_option"].startswith(option[1])
        return "gpu_option" if is_gpu else "extra_args"
    for pattern, setting in SLURM_SAYS:
        if re.search(pattern, message, re.IGNORECASE):
            return setting
    return None


def gives_more(old: Settings, new: Settings) -> bool:
    """A setting that is not a number may allow more: only a smaller number is surely less."""
    before: Mapping[str, Any] = old
    after: Mapping[str, Any] = new
    for setting in PLACES:
        last, next = before[setting], after[setting]
        if last == next or setting == "description":
            continue
        if setting == "expires" or type(next) in (int, float):
            if next > last:
                return True
        else:
            return True
    return False


def save_is_signed(args: Save) -> bool:
    new = args["settings"]
    return args["old"] is None or gives_more(read_budget(new["name"])[1], new)


def save(args: Save) -> Done:
    new = args["settings"]
    name, path = new["name"], path_of(new["name"])
    size = f"{new['gpu_hours']:g} GPU-h"
    if args["old"] is None:
        if any(map(os.path.exists, (path, f"{folder()}/deleted/{name}.toml", f"{LEDGERS}/{name}"))):
            raise Refused("This name was already used, and its jobs would count. Take another one.")
        text, title = new_file(new), f"Budget {name} created, {size}"
    else:
        old_text, old = read_budget(name)
        if args["old"] != old:  # the form would undo what it did not show
            raise Refused("This budget has changed since you opened it. Close this, open it again.")
        if new["host"] != old["host"]:
            raise Refused("The compute server of a budget cannot change. Create another budget.")
        if new == old:
            raise Refused("Nothing has changed.")
        text, title = changed(old_text, old, new), f"Budget {name} changed"
        if new["gpu_hours"] != old["gpu_hours"]:
            title = f"Budget {name}, {old['gpu_hours']:g} to {size}"
    verdict = check_file(text, new, is_tried=False)
    if problem := verdict["refusal"] or next(iter(verdict["wrong"].values()), None):
        raise Refused(problem)
    if args["old"] is not None:
        keep_copy(name, old_text)
    write_budget(path, text)
    hurry("cluster")
    return Done(title, "cluster")


def delete(args: Delete) -> Done:
    name = args["name"]
    text, settings = read_budget(name)
    keep_copy(name, text)  # with its last day, if the server stops before the end
    # Closed first: no job can be sent while its last ones are looked for.
    write_budget(path_of(name), changed(text, settings, {**settings, "expires": EXPIRED}))
    try:
        active = gateway("status", campaign=name, fresh=True)["budget"]["active_jobs"]
        if active:
            noun = "job still uses" if active == 1 else "jobs still use"
            raise Refused(f"{active} {noun} it. Cancel them first.")
        os.makedirs(f"{folder()}/deleted", mode=0o750, exist_ok=True)
        write_private(f"{folder()}/deleted/{name}.toml", text)
        os.unlink(path_of(name))
    except BaseException:
        write_budget(path_of(name), text)
        raise
    hurry("cluster")
    return Done(f"Budget {name} deleted", "cluster")


def write_budget(path: str, text: str) -> None:
    """The gateway sees the old file or the new one. Its account may read it, not write it."""
    write_private(path, text, group=os.stat(BUDGETS).st_gid)


def write_private(path: str, text: str, group: int = -1) -> None:
    temporary = f"{path}.new"  # the gateway only reads *.toml
    with open(temporary, "w", encoding="utf-8", newline="") as file:
        os.fchmod(file.fileno(), 0o640)
        os.fchown(file.fileno(), -1, group)
        file.write(text)
        file.flush()
        os.fsync(file.fileno())
    os.replace(temporary, path)


def keep_copy(name: str, text: str) -> None:
    os.makedirs(f"{folder()}/replaced", mode=0o750, exist_ok=True)
    write_private(f"{folder()}/replaced/{name}-{int(time.time())}.toml", text)


def save_attempt(args: Save) -> str:
    settings = args["settings"]
    verb = "Create" if args["old"] is None else "Change"
    return f"{verb} the budget {settings['name']}, {settings['gpu_hours']:g} GPU-h"


COMMANDS = {
    "job.cancel": Command("cluster", Cancel, cancel, cancel_attempt),
    "job.retry": Command("cluster", Retry, retry, lambda args: f"Run job {args['job']} again"),
    "budget.save": Command("cluster", Save, save, save_attempt, save_is_signed, changes="budgets"),
    "budget.delete": Command(
        "cluster",
        Delete,
        delete,
        lambda args: f"Delete the budget {args['name']}",
        changes="budgets",
    ),
}
QUESTIONS = {
    "budgets": Question(Nothing, budgets),
    "budget.check": Question(Try, check),
}
