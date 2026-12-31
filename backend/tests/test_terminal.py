"""The command that says, with sudo, which passkeys may give commands."""

import json
import os
import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.test_passkeys import HOST, ID, Phone, text
from vps_dashboard.control import passkeys, terminal
from vps_dashboard.control.access import save_passes
from vps_dashboard.core.access import Pass, read_passes
from vps_dashboard.core.control import Refused, read_actions


@pytest.fixture
def phone(folders: Path, monkeypatch: pytest.MonkeyPatch) -> Phone:
    made = Phone(folders)  # with the real openssl
    says(monkeypatch, {"Self": {"DNSName": f"{HOST}."}})
    return made


def says(monkeypatch: pytest.MonkeyPatch, status: Any) -> None:
    done = subprocess.CompletedProcess([], 0, json.dumps(status).encode())
    monkeypatch.setattr(subprocess, "run", lambda *_, **__: done)


def code_of(phone: Phone) -> str:
    return passkeys.propose({"id": ID, "key": text(phone.key)})


def test_a_passkey_is_accepted_listed_and_removed(phone: Phone) -> None:
    assert terminal.obey(["--list"]) == "No passkey."
    assert terminal.obey([code_of(phone)]).startswith("Accepted")
    assert [item["host"] for item in passkeys.passkeys()] == [HOST]
    assert "1. added 20" in terminal.obey(["--list"]) and HOST in terminal.obey(["--list"])
    state = os.environ["VPS_DASHBOARD_STATE_DIR"]
    save_passes([Pass(hash="a" * 64, device="iPhone", since=1, until=1 << 40)])
    assert read_passes(state, 0)
    assert terminal.obey(["--remove", "1"]).startswith("Removed")
    assert passkeys.passkeys() == [] and read_passes(state, 0) == []  # it may come from it
    titles = [action["title"] for action in read_actions(os.environ["VPS_DASHBOARD_STATE_DIR"])]
    assert titles == ["Passkey removed", "Passkey accepted"]


@pytest.mark.parametrize(
    "arguments",
    [[], ["--help"], ["-x"], ["A", "B"], ["AAAA-AAAA"], [""]]
    + [["--remove", number] for number in ("0", "2", "-1", "x", "²")],
)
def test_nothing_else_is_done(phone: Phone, arguments: list[str]) -> None:
    terminal.obey([code_of(phone)])
    with pytest.raises(Refused):
        terminal.obey(arguments)
    assert len(passkeys.passkeys()) == 1


@pytest.mark.parametrize("name", ["", "vps", "a b.ts.net", "x.ts.net/evil"])
def test_a_passkey_needs_the_name_of_the_site(
    phone: Phone, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    code = code_of(phone)
    says(monkeypatch, {"Self": {"DNSName": name}})
    with pytest.raises(Refused, match="name of this server"):
        terminal.obey([code])
    assert passkeys.passkeys() == []


def test_a_second_passkey_needs_another_word(phone: Phone) -> None:
    terminal.obey([code_of(phone)])
    code = code_of(phone)
    with pytest.raises(Refused, match="already accepted"):
        terminal.obey([code])
    assert terminal.obey(["--another", code]).startswith("Accepted")


def test_a_problem_is_one_sentence(phone: Phone, monkeypatch: pytest.MonkeyPatch) -> None:
    code = code_of(phone)
    says(monkeypatch, {})
    monkeypatch.setattr("sys.argv", ["-c", code])
    with pytest.raises(SystemExit, match="Nothing was changed"):
        terminal.main()
