"""The systemd units say how to start each program: a wrong name would only show on the server."""

import importlib
import re
import shlex
from pathlib import Path

import pytest

from vps_dashboard.domains.cluster import commands as cluster
from vps_dashboard.domains.mistral import commands as mistral
from vps_dashboard.registry import FEEDS
from vps_dashboard.terminal import main

UNITS = Path(__file__).parents[2] / "deploy/units"
SOURCES = {feed.source.name: feed.source for feed in FEEDS}
LONGEST_PASS = 60  # seconds, for a source that answers slowly


def settings(name: str) -> dict[str, list[str]]:
    """Every value of every setting of a unit."""
    text = (UNITS / name).read_text().replace("\\\n", "")
    found: dict[str, list[str]] = {}
    for line in text.splitlines():
        key, equal, value = line.partition("=")
        if equal and not line.startswith("#"):
            found.setdefault(key, []).append(value)
    return found


def environment(unit: dict[str, list[str]]) -> dict[str, str]:
    pairs = (pair.split("=", 1) for value in unit["Environment"] for pair in shlex.split(value))
    return {name: value for name, value in pairs}


def test_every_source_has_its_collector() -> None:
    names = {path.stem.rpartition("-")[2] for path in UNITS.glob("*-collect-*.service")}
    assert names == set(SOURCES)


@pytest.mark.parametrize("name", sorted(SOURCES))
def test_a_collector_starts_its_module_and_writes_where_the_site_reads(name: str) -> None:
    unit = settings(f"vps-dashboard-collect-{name}.service")
    program = unit["ExecStart"][0].split()
    assert program[:2] == ["/usr/bin/bash", "/opt/vps-dashboard/current/collect.sh"]
    module, directory, pause, rest = program[2:]

    assert callable(importlib.import_module(module).main)
    assert directory == f"/run/vps-dashboard/{name}"
    assert unit["RuntimeDirectory"] == [f"vps-dashboard/{name}"]
    # The site must be able to read it, and to write in its pipe.
    assert unit.get("Group", unit["User"]) == ["vps-dashboard"]
    # Data must not look too old just before the next pass.
    assert int(pause) + int(rest) + LONGEST_PASS <= SOURCES[name].max_age


@pytest.mark.parametrize("path", sorted(UNITS.glob("*.service")), ids=lambda path: path.stem)
def test_a_program_finds_its_directories(path: Path) -> None:
    unit = settings(path.name)
    values = environment(unit)
    assert values["PYTHONPATH"] == "/opt/vps-dashboard/current/lib"
    assert values["VPS_DASHBOARD_SUMMARIES_DIR"] == "/run/vps-dashboard"
    assert values["VPS_DASHBOARD_STATE_DIR"] == "/var/lib/vps-dashboard"


def test_the_programs_that_keep_something_may_write_it() -> None:
    kept = {
        path.stem.removeprefix("vps-dashboard-"): settings(path.name).get("StateDirectory", [])
        for path in UNITS.glob("*.service")
    }
    assert kept == {
        "collect-claude": [],
        "collect-codex": [],
        "collect-cluster": ["vps-dashboard/cluster"],
        "collect-mistral": ["vps-dashboard/mistral"],
        "collect-server": ["vps-dashboard/server vps-dashboard/alerts"],
        "control@": ["vps-dashboard/control"],
        "site": ["vps-dashboard/alerts"],
        "terminal": ["vps-dashboard/files"],
    }


def test_the_site_starts_at_every_visit() -> None:
    unit = settings("vps-dashboard-site.service")
    code = re.search(r'-c "import (\S+) as site; site\.main\(\)"', unit["ExecStart"][0])
    assert code and callable(importlib.import_module(code[1]).main)
    assert unit["StartLimitIntervalSec"] == ["0"]
    assert "WantedBy" not in unit  # its socket starts it
    static = environment(unit)["VPS_DASHBOARD_STATIC_DIR"]
    assert static == "/opt/vps-dashboard/current/web"


def test_only_the_site_can_open_the_socket_of_the_commands() -> None:
    entry = settings("vps-dashboard-control.socket")
    site = settings("vps-dashboard-site.service")
    assert entry["ListenStream"] == [environment(site)["VPS_DASHBOARD_CONTROL"]]
    assert (entry["SocketUser"], entry["SocketMode"], entry["Accept"]) == (
        site["User"],
        ["0600"],
        ["yes"],
    )


def test_only_the_site_can_hand_a_page_to_the_terminals() -> None:
    entry = settings("vps-dashboard-terminal.socket")
    site = settings("vps-dashboard-site.service")
    assert entry["ListenSequentialPacket"] == [environment(site)["VPS_DASHBOARD_TERMINAL"]]
    assert (entry["SocketUser"], entry["SocketMode"]) == (site["User"], ["0600"])
    assert "Accept" not in entry  # one program for every page
    assert entry["FileDescriptorName"] == ["entry"]  # the name that terminal.main waits for


def test_the_terminals_have_their_program_and_outlive_it() -> None:
    unit = settings("vps-dashboard-terminal.service")
    code = re.search(r'-c "from (\S+) import main; main\.main\(\)"', unit["ExecStart"][0])
    assert code and callable(importlib.import_module(f"{code[1]}.main").main)
    assert "WantedBy" not in unit  # its socket starts it
    assert (unit["Type"], unit["FileDescriptorStorePreserve"]) == (["notify"], ["yes"])
    assert int(unit["FileDescriptorStoreMax"][0]) > main.MAX_TERMINALS  # and the notes
    # tmux has its sockets in the /tmp of everybody, and the pictures are opened by the accounts.
    assert "PrivateTmp" not in unit and "PrivateDevices" not in unit
    assert unit["StateDirectoryMode"] == ["0711"]
    accounts = environment(unit)["VPS_DASHBOARD_TERMINAL_ACCOUNTS"].split()
    assert accounts == ["me", "research"]


@pytest.mark.parametrize("path", sorted(UNITS.glob("*.service")), ids=lambda path: path.stem)
def test_root_keeps_the_right_to_act_as_an_account(path: Path) -> None:
    """With these three settings together, systemd takes CAP_SETUID away from root for good."""
    unit = settings(path.name)
    names_root = unit.get("User") == ["root"]
    assert not (names_root and "NoNewPrivileges" in unit and "SystemCallFilter" in unit)


def test_a_command_has_its_program_and_its_folders() -> None:
    unit = settings("vps-dashboard-control@.service")
    code = re.search(r'-c "from (\S+) import main; main\.main\(\)"', unit["ExecStart"][0])
    assert code and callable(importlib.import_module(f"{code[1]}.main").main)
    assert unit["Group"] == settings("vps-dashboard-site.service")["User"]  # it reads History
    writable = " ".join(unit["ReadWritePaths"]).replace("-/", "/").split()
    assert {cluster.BUDGETS, mistral.RULES} < set(writable)
    # sudo refuses to start with it.
    assert "NoNewPrivileges" not in unit


def test_the_page_names_the_script_that_accepts_a_passkey() -> None:
    page = (UNITS.parents[1] / "frontend/src/windows/Window.tsx").read_text()
    script = (UNITS.parent / "passkey.sh").read_text()
    path = "/opt/vps-dashboard/current/passkey.sh"
    assert f"sudo bash {path}" in page and f"sudo bash {path} CODE" in script
    code = re.search(r'-c "from (\S+) import terminal; terminal\.main\(\)"', script)
    assert code and callable(importlib.import_module(f"{code[1]}.terminal").main)
