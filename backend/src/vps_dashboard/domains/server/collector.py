"""Read the state of this machine, from an ordinary account: no root, no network, no log."""

import json
import math
import os
import re
import sys
from collections.abc import Container, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import TypedDict

from vps_dashboard.core.collector import CollectorError
from vps_dashboard.core.command import output_of
from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.settings import read_settings
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import encode, state_path
from vps_dashboard.domains.server.data import (
    BACKUP_UNIT,
    SERVER,
    Backup,
    Package,
    ServerData,
    Unit,
    Updates,
)
from vps_dashboard.domains.server.usage import record_usage

STATES = "failed,activating,deactivating"
PROPERTIES = "Id,Result,StateChangeTimestamp,ExecMainExitTimestamp,ExecMainCode,ExecMainStatus"

# Percent. A disk that stays around the limit is one problem: it is over a little below it.
STORAGE_BACK = 2
MEMORY_BACK = 5

# https://manpages.ubuntu.com/manpages/resolute/en/man8/update-motd.8.html
RESTART_FILE = "/run/reboot-required"

DPKG_STATUS = "/var/lib/dpkg/status"
APT_LISTS = "/var/lib/apt/lists"
AUTOMATIC_RUNS = (
    "/var/lib/apt/periodic/unattended-upgrades-stamp",
    "/var/lib/apt/periodic/upgrade-stamp",
)

# Inst libssl3 [3.5.1-1] (3.5.1-1ubuntu1 Ubuntu:26.04/resolute-security [amd64]) []
INSTALL = re.compile(r"^Inst (\S+)(?: \[([^\]]*)\])? \((\S+) ([^)]*)\)", re.MULTILINE)


def collect(now: int, last: ServerData | None) -> ServerData:
    before = {unit["name"]: unit["since"] for unit in last["failed_units"]} if last else {}
    settings = read_settings(os.environ["VPS_DASHBOARD_STATE_DIR"])
    failed = parse_failed(
        systemctl("list-units", f"--state={STATES}", "--all", "--output=json"), before
    )
    units = parse_show(
        systemctl(
            "show", "--timestamp=unix", f"--property={PROPERTIES}", "--", BACKUP_UNIT, *failed
        )
    )
    with open("/proc/meminfo") as file:
        memory = memory_used(file.read())
    storage = storage_used(os.statvfs("/"))
    with saving():
        record_usage(os.environ["VPS_DASHBOARD_STATE_DIR"], now, storage, memory)
    restart_since = changed_at(RESTART_FILE)
    if last and last["restart_since"] and restart_since:  # each update writes the file again
        restart_since = min(restart_since, last["restart_since"])
    return ServerData(
        storage=storage,
        storage_full=storage > settings["storage"]
        or (
            last is not None
            and last["storage_full"]
            and storage >= settings["storage"] - STORAGE_BACK
        ),
        memory=memory,
        memory_since=memory_since(memory, settings["memory"], last, now),
        failed_units=[
            Unit(
                name=name,
                since=before.get(name) or timestamp(units[name]["StateChangeTimestamp"]),
            )
            for name in failed
            if name != BACKUP_UNIT and name in units  # the backup has its own line
        ],
        backup=remember_backup(units.get(BACKUP_UNIT, {}), state_path(SERVER, "backup.json")),
        restart_since=restart_since,
        updates=read_updates(state_path(SERVER, "updates.json"), now),
    )


@contextmanager
def saving() -> Iterator[None]:
    """On a full disk nothing can be kept, but the page must still say that the disk is full."""
    try:
        yield
    except OSError as error:
        print(f"nothing can be saved: {error}", file=sys.stderr)


def systemctl(*arguments: str) -> str:
    return output_of(
        ["/usr/bin/systemctl", "--no-pager", *arguments],
        timeout=5,
        failure="systemd does not answer",
    )


def parse_failed(output: str, before: Container[str]) -> list[str]:
    """What a timer starts again and again fails each time: while it runs, it is still the same
    problem."""
    return [
        unit["unit"]
        for unit in json.loads(output)
        if unit["active"] == "failed" or unit["unit"] in before
    ]


def parse_show(output: str) -> dict[str, dict[str, str]]:
    """`systemctl show` prints one `Name=value` block per unit, separated by an empty line."""
    blocks = [
        dict(line.split("=", 1) for line in block.splitlines())
        for block in output.strip().split("\n\n")
    ]
    return {block["Id"]: block for block in blocks}


def timestamp(value: str) -> int | None:
    """`@1766505600`, or nothing when the event never happened."""
    return int(value[1:]) if value.startswith("@") else None


def changed_at(path: str) -> int | None:
    try:
        return int(os.stat(path).st_mtime)
    except OSError:
        return None


def memory_since(memory: int, limit: int, last: ServerData | None, now: int) -> int | None:
    before = last["memory_since"] if last else None
    if memory > limit or (before is not None and memory > limit - MEMORY_BACK):
        return before or now
    return None


def storage_used(disk: os.statvfs_result) -> int:
    """Same figure as `df`: the space kept for root counts as neither used nor free, rounded up."""
    used = disk.f_blocks - disk.f_bfree
    return math.ceil(100 * used / (used + disk.f_bavail))


def memory_used(meminfo: str) -> int:
    """Same figure as `free`: what is not available to a new program."""
    values = {line.split(":")[0]: int(line.split()[1]) for line in meminfo.splitlines()}
    return round(100 * (1 - values["MemAvailable"] / values["MemTotal"]))


# Backup


def remember_backup(unit: dict[str, str], path: str) -> Backup:
    """systemd forgets past runs at every restart of the machine, so the last one is kept here."""
    known = read_backup(path)
    finished_at = timestamp(unit.get("ExecMainExitTimestamp", ""))
    if finished_at is None:  # running now, or not run since the machine started
        return known
    # `systemctl reset-failed` clears the result but not the exit status, so both are checked.
    exited_normally = (unit["ExecMainCode"], unit["ExecMainStatus"]) == ("1", "0")
    ok = unit["Result"] == "success" and exited_normally
    success = finished_at if ok else known["last_success_at"]
    backup = Backup(last_run_ok=ok, last_run_at=finished_at, last_success_at=success)
    if backup != known:
        at = None if success is None else datetime.fromtimestamp(success, UTC).isoformat()
        with saving():
            write_file(path, encode({**backup, "last_success_at": at}))
    return backup


def read_backup(path: str) -> Backup:
    """The file keeps the format of the first version, so that going back to it loses nothing."""
    try:
        known = json.loads(read_file(path))
        ok, at = known["last_run_ok"], known["last_success_at"]
        success = None if at is None else int(datetime.fromisoformat(at).timestamp())
        last_run = known.get("last_run_at")
    except OSError, ValueError, LookupError, TypeError, AttributeError:
        return Backup(last_run_ok=None, last_run_at=None, last_success_at=None)
    return Backup(
        last_run_ok=ok if type(ok) is bool else None,
        last_run_at=last_run if type(last_run) is int else None,
        last_success_at=success,
    )


# Updates


class KnownUpdates(TypedDict):
    key: str  # changes when there may be something new to read
    packages: list[Package] | None  # None: the package manager has never answered
    read_at: int
    security_since: int | None


def read_updates(path: str, now: int) -> Updates | None:
    """The package manager takes 2 s to answer, so it is only asked when something changed."""
    # Ubuntu gives some updates to more machines each day, without any new list.
    key = f"{changed_at(DPKG_STATUS)}-{changed_at(APT_LISTS)}-{now // 86_400}"
    try:
        known = json.loads(read_file(path))
    except OSError, ValueError:
        known = None
    if not matches(known, KnownUpdates):
        known = KnownUpdates(key="", packages=None, read_at=0, security_since=None)
    again = f"{key} failed {now // 3600}"  # it may be in the middle of an update
    if known["key"] not in (key, again):
        packages = read_packages()
        if packages is None:
            known["key"] = again
        else:
            waiting = any(package["security"] for package in packages)
            since = known["security_since"] or now
            known = KnownUpdates(
                key=key,
                packages=packages,
                read_at=now,
                security_since=since if waiting else None,
            )
        with saving():
            write_file(path, encode(known))
    if known["packages"] is None:
        return None
    runs = [at for at in map(changed_at, AUTOMATIC_RUNS) if at is not None]
    return Updates(
        packages=known["packages"],
        read_at=known["read_at"],
        security_since=known["security_since"],
        last_run=max(runs, default=None),
    )


def read_packages() -> list[Package] | None:
    """A simulation: it asks for no lock and changes nothing. `apt` itself is not for scripts."""
    try:
        output = output_of(
            ["/usr/bin/apt-get", "--simulate", "--option=Debug::NoLocking=1", "dist-upgrade"],
            timeout=60,
            failure="The updates cannot be read",
        )
    except CollectorError:
        return None
    return parse_packages(output)


def parse_packages(output: str) -> list[Package]:
    packages = [
        Package(name=name, old=old or None, new=new, security="-security" in origins)
        for name, old, new, origins in INSTALL.findall(output)
    ]
    return sorted(packages, key=lambda package: (not package["security"], package["name"]))
