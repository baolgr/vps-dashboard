"""What the page knows about this machine."""

from typing import TypedDict

from vps_dashboard.core.summaries import Source

BACKUP_UNIT = "restic-backup.service"


class Unit(TypedDict):
    name: str
    since: int | None


class Backup(TypedDict):
    last_run_ok: bool | None  # None: no run seen yet
    last_run_at: int | None
    last_success_at: int | None


class Package(TypedDict):
    name: str
    old: str | None  # None: it comes with another update
    new: str
    security: bool


class Updates(TypedDict):
    packages: list[Package]
    read_at: int  # older than a day when the package manager does not answer any more
    security_since: int | None  # when the oldest security update was first seen
    last_run: int | None  # of the automatic updates


class ServerData(TypedDict):
    storage: int  # percent used
    storage_full: bool  # it needs the user
    memory: int  # percent used
    memory_since: int | None  # when it went above what the user has chosen
    failed_units: list[Unit]
    backup: Backup
    restart_since: int | None  # the system asks for a restart
    updates: Updates | None  # None: the package manager cannot be read


SERVER = Source(name="server", domain="server", label="Server", data=ServerData, max_age=150)
