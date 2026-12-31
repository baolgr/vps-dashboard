"""The passes of the terminals and the settings: who may change them, and what is refused."""

import json
import time
from pathlib import Path
from typing import Any

import pytest

from tests.test_control import ask, history, refusal
from tests.test_passkeys import Phone, number
from tests.test_passkeys import phone as phone
from vps_dashboard.control import passkeys
from vps_dashboard.core.access import PASSES, hash_of, read_passes
from vps_dashboard.core.settings import (
    DEFAULT,
    MAX_COMMANDS,
    SETTINGS,
    Preferences,
    problem,
    read_settings,
)

NEEDS_FACE = "This command needs your face or your finger."


def signed(phone: Phone, name: str, args: object) -> Any:
    command = json.dumps({"name": name, "args": args})
    return ask(name, args, phone.sign(command, number()))


def test_a_face_opens_the_terminals_for_a_while(folders: Path, phone: Phone) -> None:
    state = str(folders / "state")
    assert refusal("terminal.unlock", {"device": "iPhone"}) == NEEDS_FACE
    assert read_passes(state, 0) == []

    now = int(time.time())
    said = signed(phone, "terminal.unlock", {"device": "iPhone\n"})
    assert said["ok"] and len(said["data"]["secret"]) == 64
    assert now + 12 * 3600 <= said["data"]["until"] <= now + 12 * 3600 + 5
    (one,) = read_passes(state, now)
    assert (one["hash"], one["device"]) == (hash_of(said["data"]["secret"]), "iPhone ")
    # The secret itself is kept nowhere here, and nobody else can read the file.
    assert said["data"]["secret"] not in (folders / "state" / PASSES).read_text()
    assert (folders / "state" / PASSES).stat().st_mode & 0o777 == 0o600
    assert read_passes(state, one["until"]) == []

    signed(phone, "terminal.unlock", {"device": "Mac"})
    access = ask("access", {})["data"]
    assert [item["device"] for item in access["passes"]] == ["iPhone ", "Mac"]
    assert "hash" not in access["passes"][0]
    assert ask("access.lock", {})["ok"]  # without a face: it only takes rights back
    assert read_passes(state, 0) == []
    # The site alone can ask for it: a thousand times would push what was done out of History.
    assert "already locked" in refusal("access.lock", {})
    assert [item for item in history(folders) if item[1] is None][:2] == [
        ("Terminals locked on every device", None),
        ("Terminals opened on Mac for 12 hours", None),
    ]


def test_a_broken_file_opens_nothing(folders: Path) -> None:
    for text in ("", "{}", '[{"hash":"a"}]', "[1]"):
        (folders / "state" / PASSES).write_text(text)
        assert read_passes(str(folders / "state"), 0) == []


def test_a_passkey_is_removed_but_never_the_last_one(folders: Path, phone: Phone) -> None:
    signed(phone, "terminal.unlock", {"device": "iPhone"})
    (mine,) = passkeys.passkeys()
    said = signed(phone, "passkey.remove", {"id": mine["id"]})
    assert "only passkey" in said["error"]
    passkeys.save("passkeys.json", [mine, {**mine, "id": "x" * 20}])
    assert refusal("passkey.remove", {"id": "x" * 20}) == NEEDS_FACE
    assert signed(phone, "passkey.remove", {"id": "x" * 20})["ok"]
    assert passkeys.passkeys() == [mine]
    assert read_passes(str(folders / "state"), 0) == []  # one may come from it


def test_the_settings_are_saved(folders: Path, phone: Phone) -> None:
    state = str(folders / "state")
    assert read_settings(state) == DEFAULT
    new: Preferences = {**DEFAULT, "phone_text": 14, "hours": 1}
    args = {"settings": new, "old": DEFAULT}
    assert refusal("settings.save", args) == NEEDS_FACE
    assert signed(phone, "settings.save", args)["ok"]
    assert read_settings(state) == new
    assert (folders / "state" / SETTINGS).stat().st_mode & 0o777 == 0o640
    # Another device has not seen this change.
    assert "Another device" in signed(phone, "settings.save", args)["error"]
    until = signed(phone, "terminal.unlock", {"device": "iPhone"})["data"]["until"]
    assert until <= time.time() + 3600


def with_command(**changes: object) -> dict[str, object]:
    return {"commands": [{"name": "a", "text": "ls", "runs": True, **changes}]}


@pytest.mark.parametrize(
    "changes",
    [
        {"phone_text": 5},
        {"hours": 0},
        {"hours": 25},
        {"storage": 99},
        {"keys": ["esc", "esc"]},
        {"keys": ["esc", "tab", "ctrl", "up", "down", "left", "right"]},
        {"folder": "work"},
        {"folder": "~root"},
        {"folder": "/a\nb"},
        with_command(name=" "),
        with_command(text=""),
        with_command(text="ls\x1b[A"),
        with_command(text="ls\r"),
        {"commands": [{"name": "a", "text": "ls", "runs": True}] * (MAX_COMMANDS + 1)},
    ],
    ids=str,
)
def test_settings_that_cannot_be_used(
    folders: Path, phone: Phone, changes: dict[str, object]
) -> None:
    new = {**DEFAULT, **changes}
    assert not signed(phone, "settings.save", {"settings": new, "old": DEFAULT})["ok"]
    (folders / "state" / SETTINGS).write_text(json.dumps(new))
    assert read_settings(str(folders / "state")) == DEFAULT


def test_the_settings_of_an_older_version(folders: Path) -> None:
    (folders / "state" / SETTINGS).write_text('{"hours": 3, "gone": 1}')
    assert read_settings(str(folders / "state")) == {**DEFAULT, "hours": 3}


def test_the_usual_settings_are_right() -> None:
    assert problem(DEFAULT) is None
