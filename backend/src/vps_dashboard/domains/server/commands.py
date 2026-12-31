"""What the user can do with this server: start a failed service, back up, restart."""

import json
import re
import subprocess
import time
from typing import TypedDict

from vps_dashboard.core.control import Command, Done, Nothing, Refused, hurry
from vps_dashboard.domains.server.data import BACKUP_UNIT

UNIT = re.compile(r"[A-Za-z0-9:_.\\@-]{1,250}\.(service|socket|timer|mount|path|target)", re.ASCII)

SETTLED = 2  # seconds: a service that falls again at once has done it by then
RESTART_DELAY = 3  # seconds, for the answer to reach the page


class Service(TypedDict):
    name: str


def system(*command: str) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(  # noqa: S603 (fixed programs, without a shell)
            [f"/usr/bin/{command[0]}", *command[1:]],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=20,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C.UTF-8"},
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise Refused("systemd does not answer.") from error


def state_of(unit: str) -> str:
    return system("systemctl", "is-active", "--", unit).stdout.strip()


def last_start(unit: str) -> tuple[str, str]:
    """When it last left the state where nothing runs, and the work that waits for it, if any."""
    asked = ("InactiveExitTimestampMonotonic", "Job")
    shown = system("systemctl", "show", f"--property={','.join(asked)}", "--", unit).stdout
    found = dict(line.partition("=")[::2] for line in shown.splitlines())
    return found.get(asked[0], ""), found.get(asked[1], "")


def start_service(args: Service) -> Done:
    """Only what has failed: the page is not a way to start anything else."""
    name = args["name"]
    if not UNIT.fullmatch(name):
        raise Refused("This is not a service.")
    if state_of(name) != "failed":
        raise Refused(f"{name} is not down any more.")
    before, _ = last_start(name)
    system("systemctl", "reset-failed", "--", name)  # it may have failed too often to start
    started = system("systemctl", "start", "--no-block", "--", name)
    if started.returncode:
        raise Refused(f"{name} cannot start: {last_line(started.stderr)}")
    time.sleep(SETTLED)
    hurry("server")
    if state_of(name) == "failed":
        raise Refused(f"{name} failed again at once. Its journal says why.")
    after, work = last_start(name)
    if after == before and not work:  # what it needs is down: it never began
        raise Refused(f"{name} did not start: something it needs is down. Its journal says what.")
    return Done(f"{name} started again", "server")


def back_up(args: Nothing) -> Done:
    if state_of(BACKUP_UNIT) in ("active", "activating"):
        raise Refused("A backup is already running.")
    started = system("systemctl", "start", "--no-block", "--", BACKUP_UNIT)
    if started.returncode:
        raise Refused(f"The backup cannot start: {last_line(started.stderr)}")
    hurry("server")
    return Done("Backup started", "server")


def restart(args: Nothing) -> Done:
    """Not in the middle of an update: the package manager asks to wait.

    https://www.freedesktop.org/software/systemd/man/latest/org.freedesktop.login1.html
    """
    asked = system(
        *("busctl", "get-property", "--json=short", "org.freedesktop.login1"),
        *("/org/freedesktop/login1", "org.freedesktop.login1.Manager", "BlockInhibited"),
    )
    if asked.returncode:
        raise Refused(f"systemd does not answer: {last_line(asked.stderr)}")
    if "shutdown" in str(json.loads(asked.stdout)["data"]).split(":"):
        raise Refused("A program asks not to restart now, often an update. Try again in a while.")
    planned = system(
        *("systemd-run", "--quiet", "--collect", f"--on-active={RESTART_DELAY}s"),
        *("--timer-property=AccuracySec=100ms", "/usr/bin/systemctl", "reboot"),
    )
    if planned.returncode:
        raise Refused(f"The restart was refused: {last_line(planned.stderr)}")
    return Done("Server restarted", "server")


def last_line(text: str) -> str:
    return (text.strip().splitlines() or ["no reason given"])[-1]


COMMANDS = {
    "service.start": Command(
        "server", Service, start_service, lambda args: f"Start {args['name']} again"
    ),
    "backup.start": Command("server", Nothing, back_up, lambda args: "Back up now"),
    "server.restart": Command(
        "server", Nothing, restart, lambda args: "Restart the server", lambda args: True
    ),
}
