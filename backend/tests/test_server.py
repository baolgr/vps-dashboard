import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.conftest import NOW
from vps_dashboard.core.alerts import DAY
from vps_dashboard.core.collector import CollectorError
from vps_dashboard.core.settings import DEFAULT, SETTINGS, Preferences, read_settings
from vps_dashboard.domains.server import collector
from vps_dashboard.domains.server.data import Backup, ServerData
from vps_dashboard.domains.server.feeds import alerts
from vps_dashboard.domains.server.usage import FILE_SIZE, read_usage, record_usage

NIGHT = NOW - 30_000

APT = """NOTE: This is only a simulation!
Inst tmux [3.6a-2ubuntu0.2] (3.6a-2ubuntu0.3 Ubuntu:26.04/resolute-updates [amd64])
Inst libssl3 [3.5.1-1] (3.5.1-1ubuntu1 Ubuntu:26.04/resolute, Ubuntu:26.04/resolute-security) []
Inst linux-image-7.0.0-56 (7.0.0-56.56 Ubuntu:26.04/resolute-updates [amd64])
Conf tmux (3.6a-2ubuntu0.3 Ubuntu:26.04/resolute-updates [amd64])
"""


def backup_unit(finished_at: int | None, result: str = "success", status: int = 0) -> str:
    return (
        "Id=restic-backup.service\n"
        f"Result={result}\n"
        "StateChangeTimestamp=@1766478900\n"
        f"ExecMainExitTimestamp={f'@{finished_at}' if finished_at else ''}\n"
        f"ExecMainCode={1 if finished_at else 0}\n"
        f"ExecMainStatus={status}\n"
    )


def read_backup(folder: Path, unit: str) -> Backup:
    units = collector.parse_show(unit)
    return collector.remember_backup(units["restic-backup.service"], f"{folder}/backup.json")


def units_in(*states: tuple[str, str]) -> str:
    return json.dumps([{"unit": name, "active": state} for name, state in states])


def test_collect(folders: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def systemctl(command: str, *_: str) -> str:
        if command == "list-units":
            return units_in(
                ("restic-backup.service", "failed"),
                ("campaign.service", "failed"),
                ("apt-daily.service", "activating"),
            )
        return (
            backup_unit(NIGHT, result="exit-code", status=1)
            + "\nId=campaign.service\nResult=exit-code\nStateChangeTimestamp=@1766505600\n"
        )

    monkeypatch.setattr(collector, "systemctl", systemctl)
    monkeypatch.setattr(collector, "output_of", lambda *_, **__: APT)
    data = collector.collect(NOW, None)
    assert data["failed_units"] == [{"name": "campaign.service", "since": 1766505600}]
    assert data["backup"] == {"last_run_ok": False, "last_run_at": NIGHT, "last_success_at": None}
    assert 0 < data["memory"] < 100
    assert data["updates"] is not None and len(data["updates"]["packages"]) == 3
    assert read_usage(str(folders / "state"), NOW)["day"]["storage"] == [data["storage"]]


def test_a_problem_that_goes_on_keeps_its_date(
    folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Otherwise it would come back each time the user has marked it as seen."""
    state, at, storage = "failed", 1000, 81
    restart = folders / "reboot-required"

    def systemctl(command: str, *names: str) -> str:
        if command == "list-units":
            return "[]" if state == "inactive" else units_in(("ping.service", state))
        unit = f"\nId=ping.service\nStateChangeTimestamp=@{at}\n"
        return backup_unit(NIGHT) + (unit if "ping.service" in names else "")

    monkeypatch.setattr(collector, "systemctl", systemctl)
    monkeypatch.setattr(collector, "output_of", lambda *_, **__: APT)
    monkeypatch.setattr(collector, "storage_used", lambda _: storage)
    monkeypatch.setattr(collector, "RESTART_FILE", str(restart))
    restart.touch()
    os.utime(restart, (500, 500))

    def after(last: ServerData | None) -> ServerData:
        return collector.collect(NOW, last)

    first = after(None)
    assert first["failed_units"] == [{"name": "ping.service", "since": 1000}]
    assert (first["restart_since"], first["storage_full"]) == (500, True)

    state, at, storage = "activating", 1300, 80  # its timer starts it again
    os.utime(restart, (900, 900))  # another update writes the file again
    second = after(first)
    assert second["failed_units"] == first["failed_units"]
    assert (second["restart_since"], second["storage_full"]) == (500, True)
    state, at = "failed", 1301
    assert after(second)["failed_units"] == first["failed_units"]

    state, storage = "inactive", 77
    restart.unlink()
    last = after(second)
    assert (last["failed_units"], last["restart_since"]) == ([], None)
    assert not last["storage_full"]
    storage = 80
    assert not after(last)["storage_full"]


def test_the_user_says_from_when_to_be_told(folders: Path) -> None:
    settings: Preferences = {**DEFAULT, "storage": 60, "memory": 70}
    (folders / "state" / SETTINGS).write_text(json.dumps(settings))
    assert read_settings(str(folders / "state"))["storage"] == 60
    since = None
    for now, (memory, expected) in enumerate(
        [(70, None), (71, 1), (66, 1), (90, 1), (65, None), (68, None), (99, 6)]
    ):
        last = machine(memory_since=since)
        since = collector.memory_since(memory, settings["memory"], last, now)
        assert since == expected


def test_a_full_disk_is_still_told(
    folders: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def refuse(*_: object) -> None:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(
        collector,
        "systemctl",
        lambda name, *_: "[]" if name == "list-units" else backup_unit(NIGHT),
    )
    monkeypatch.setattr(collector, "output_of", lambda *_, **__: APT)
    monkeypatch.setattr(collector, "record_usage", refuse)
    monkeypatch.setattr(collector, "write_file", refuse)
    data = collector.collect(NOW, None)
    assert data["updates"] is not None and len(data["updates"]["packages"]) == 3
    assert "No space left" in capsys.readouterr().err


def test_storage_and_memory_match_the_usual_commands() -> None:
    df = subprocess.run(  # noqa: S603
        [shutil.which("df") or "df", "--output=pcent", "/"],
        capture_output=True,
        check=True,
        text=True,
    )
    expected = int(df.stdout.split()[1].rstrip("%"))
    assert abs(collector.storage_used(os.statvfs("/")) - expected) <= 1

    meminfo = "MemTotal:  8000 kB\nMemFree:  1000 kB\nMemAvailable:  6000 kB\n"
    assert collector.memory_used(meminfo) == 25


def test_the_last_backup_survives_a_restart_of_the_machine(tmp_path: Path) -> None:
    assert read_backup(tmp_path, backup_unit(None))["last_run_ok"] is None

    good = {"last_run_ok": True, "last_run_at": NIGHT, "last_success_at": NIGHT}
    assert read_backup(tmp_path, backup_unit(NIGHT)) == good
    assert read_backup(tmp_path, backup_unit(None)) == good


def test_a_failed_backup_keeps_the_date_of_the_last_good_one(tmp_path: Path) -> None:
    read_backup(tmp_path, backup_unit(NIGHT))
    failed = {"last_run_ok": False, "last_run_at": NIGHT + DAY, "last_success_at": NIGHT}
    assert read_backup(tmp_path, backup_unit(NIGHT + DAY, "exit-code", 1)) == failed
    # `systemctl reset-failed` clears the result, not the exit status.
    assert read_backup(tmp_path, backup_unit(NIGHT + DAY, "success", 1)) == failed


def test_the_file_of_the_first_version_is_understood(tmp_path: Path) -> None:
    (tmp_path / "backup.json").write_text(
        '{"last_run_ok":true,"last_success_at":"2026-12-23T08:35:00Z"}'
    )
    assert read_backup(tmp_path, backup_unit(None)) == {
        "last_run_ok": True,
        "last_run_at": None,
        "last_success_at": 1_798_014_900,
    }


@pytest.mark.parametrize(
    "text", ['{"last_run', "[]", "{}", '{"last_run_ok":true,"last_success_at":3}']
)
def test_a_damaged_state_file_is_not_trusted(tmp_path: Path, text: str) -> None:
    (tmp_path / "backup.json").write_text(text)
    assert read_backup(tmp_path, backup_unit(None))["last_run_ok"] is None


def test_no_answer_from_systemd(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_: object, **__: object) -> None:
        raise subprocess.CalledProcessError(1, "systemctl")

    monkeypatch.setattr(subprocess, "run", refuse)
    with pytest.raises(CollectorError, match="systemd does not answer"):
        collector.systemctl("list-units")


# Updates


def test_packages_with_the_security_ones_first() -> None:
    assert collector.parse_packages(APT) == [
        {"name": "libssl3", "old": "3.5.1-1", "new": "3.5.1-1ubuntu1", "security": True},
        {"name": "linux-image-7.0.0-56", "old": None, "new": "7.0.0-56.56", "security": False},
        {"name": "tmux", "old": "3.6a-2ubuntu0.2", "new": "3.6a-2ubuntu0.3", "security": False},
    ]


def test_the_package_manager_is_asked_only_when_something_changed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked, answers = [], [APT, APT, ""]

    def output_of(*_: object, **__: object) -> str:
        asked.append(1)
        return answers.pop(0)

    path, status = f"{tmp_path}/updates.json", tmp_path / "status"
    status.touch()
    monkeypatch.setattr(collector, "output_of", output_of)
    monkeypatch.setattr(collector, "DPKG_STATUS", str(status))

    def security_since(now: int, changed: int) -> int | None:
        os.utime(status, (changed, changed))
        updates = collector.read_updates(path, now)
        return updates["security_since"] if updates else -1

    assert [security_since(NOW, 1), security_since(NOW + 60, 1), len(asked)] == [NOW, NOW, 1]
    # Still waiting after another change: since the first day.
    assert [security_since(NOW + 90, 2), len(asked)] == [NOW, 2]
    assert security_since(NOW + 120, 3) is None  # installed


def test_a_failure_of_the_package_manager_forgets_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[int] = []
    works = True

    def output_of(*_: object, **__: object) -> str:
        asked.append(1)
        if not works:
            raise CollectorError("no answer")
        return APT

    path, status = f"{tmp_path}/updates.json", tmp_path / "status"
    status.touch()
    monkeypatch.setattr(collector, "output_of", output_of)
    monkeypatch.setattr(collector, "DPKG_STATUS", str(status))
    works = False
    assert collector.read_updates(path, NOW) is None  # an unknown state is not "up to date"
    works = True
    before = collector.read_updates(path, NOW + 3600)
    assert before is not None
    assert (len(before["packages"]), before["security_since"]) == (3, NOW + 3600)
    assert before["read_at"] == NOW + 3600  # the page can tell the age of the list

    works = False
    os.utime(status, (1, 1))
    asked.clear()
    assert collector.read_updates(path, NOW + 7200) == before
    assert collector.read_updates(path, NOW + 7260) == before
    assert len(asked) == 1  # not in a loop
    works = True
    assert collector.read_updates(path, NOW + 10_800) == {**before, "read_at": NOW + 10_800}
    assert len(asked) == 2  # but again an hour later, even if nothing changed


# Usage


def test_a_curve_keeps_the_highest_memory_of_each_step(tmp_path: Path) -> None:
    (tmp_path / "server").mkdir()
    folder, start = str(tmp_path), NOW - NOW % DAY
    for at, storage, memory in [(0, 50, 20), (60, 51, 80), (299, 51, 30), (600, 52, 10)]:
        record_usage(folder, start + at, storage, memory)
    usage = read_usage(folder, start + 600)
    assert usage["day"] == {
        "step": 300,
        "start": start,
        "storage": [51, None, 52],
        "memory": [80, None, 10],
    }
    assert usage["week"]["memory"] == usage["all"]["memory"] == [80]
    assert os.stat(f"{folder}/server/usage").st_size == FILE_SIZE < 30_000


def test_the_oldest_points_are_written_over(tmp_path: Path) -> None:
    (tmp_path / "server").mkdir()
    start = NOW - NOW % 300
    for n in range(400):
        record_usage(str(tmp_path), start + n * 300, n % 100, 5)
    day = read_usage(str(tmp_path), start + 399 * 300)["day"]
    assert len(day["storage"]) == 288
    assert day["start"] == start + 112 * 300 and day["storage"][-1] == 99
    # Off for two days: the curve says so, and does not show the old points as recent.
    assert read_usage(str(tmp_path), start + 1000 * 300)["day"]["storage"] == []


def test_a_step_that_has_only_started_is_not_a_gap(tmp_path: Path) -> None:
    (tmp_path / "server").mkdir()
    start = NOW - NOW % 300
    record_usage(str(tmp_path), start, 50, 20)
    assert read_usage(str(tmp_path), start + 301)["day"]["storage"] == [50]


def test_no_curve_yet(tmp_path: Path) -> None:
    assert read_usage(str(tmp_path), NOW)["all"]["memory"] == []


# Alerts


def backup(ok: bool | None, success: int | None, run: int | None = None) -> Backup:
    return {"last_run_ok": ok, "last_run_at": run or success, "last_success_at": success}


def machine(**changes: object) -> ServerData:
    data: dict[str, object] = {
        "storage": 80,
        "storage_full": False,
        "memory": 99,
        "memory_since": None,
        "failed_units": [],
        "backup": backup(True, NOW - 26 * 3600),
        "restart_since": None,
        "updates": {
            "packages": collector.parse_packages(APT),
            "read_at": NOW,
            "security_since": NOW - DAY,
            "last_run": NOW,
        },
    }
    return {**data, **changes}  # type: ignore[typeddict-item]


def titles(data: ServerData) -> list[str]:
    return [alert["title"] for alert in alerts(data, NOW)]


def test_alerts() -> None:
    assert titles(machine()) == []
    assert titles(machine(updates=None)) == ["The updates cannot be read"]

    late = backup(True, NOW - 27 * 3600)
    assert titles(machine(storage_full=True, backup=late)) == [
        "Storage is almost full",
        "Backup is late",
    ]
    assert titles(machine(memory_since=NOW - 299)) == []
    assert titles(machine(memory_since=NOW - 300)) == ["Memory is almost full"]
    failed = machine(backup=backup(False, NOW - DAY, NOW - 3600))
    assert titles(failed) == ["Backup failed"]
    # The failure of the next night is another one, even if the user has seen this one.
    assert alerts(failed, NOW)[0]["since"] == NOW - 3600

    updates = {**machine()["updates"], "security_since": NOW - 2 * DAY}  # type: ignore[dict-item]
    stopped = {**machine()["updates"], "last_run": NOW - 3 * DAY}  # type: ignore[dict-item]
    assert titles(machine(updates=stopped)) == ["Automatic updates have stopped"]
    old = {**machine()["updates"], "read_at": NOW - 2 * DAY}  # type: ignore[dict-item]
    assert titles(machine(updates=old)) == ["The updates cannot be read"]
    never = {**machine()["updates"], "last_run": None}  # type: ignore[dict-item]
    assert titles(machine(updates=never)) == []

    broken = machine(
        failed_units=[{"name": "campaign.service", "since": None}],
        backup=backup(None, None),
        restart_since=NOW - DAY,
        updates=updates,
    )
    assert titles(broken) == [
        "campaign.service is down",
        "No backup seen yet",
        "Restart needed to finish the updates",
        "1 security update is not installed",
    ]
