"""Who may open the terminals, and for how long."""

import json
import os
import time
from typing import TypedDict

from vps_dashboard.control import passkeys
from vps_dashboard.control.record import alone, folder, one_line
from vps_dashboard.core.access import PASSES, Pass, hash_of, read_passes
from vps_dashboard.core.control import Command, Done, Nothing, Question, Refused
from vps_dashboard.core.files import write_file
from vps_dashboard.core.settings import SETTINGS, Preferences, problem, read_settings
from vps_dashboard.core.summaries import encode

MAX_PASSES = 20


class Device(TypedDict):
    device: str  # "iPhone": what the page says of itself


class Unlocked(TypedDict):
    secret: str
    until: int


class Known(TypedDict):
    """A passkey: the devices of one iCloud account share it."""

    id: str
    added: int


class Opened(TypedDict):
    device: str
    since: int
    until: int


class Access(TypedDict):
    passkeys: list[Known]
    passes: list[Opened]


class KnownKey(TypedDict):
    id: str


class NewSettings(TypedDict):
    settings: Preferences
    old: Preferences  # what the page had: refused if they have changed since


def state_dir() -> str:
    return os.environ["VPS_DASHBOARD_STATE_DIR"]


def save_passes(passes: list[Pass]) -> None:
    path = f"{state_dir()}/{PASSES}"
    write_file(path, encode(passes))
    os.chmod(path, 0o600)


def unlock(args: Device) -> Done:
    now, hours = int(time.time()), read_settings(state_dir())["hours"]
    secret, device = os.urandom(32).hex(), one_line(args["device"], 40)
    new = Pass(hash=hash_of(secret), device=device, since=now, until=now + hours * 3600)
    save_passes([*read_passes(state_dir(), now)[-MAX_PASSES + 1 :], new])
    title = f"Terminals opened on {device} for {hours} hour{'s' if hours > 1 else ''}"
    return Done(title, "terminal", Unlocked(secret=secret, until=new["until"]))


def lock(args: Nothing) -> Done:
    """No face is needed to take a right back."""
    with alone("passes"):
        if not read_passes(state_dir(), int(time.time())):  # History keeps what was done, only
            raise Refused("The terminals are already locked.")
        save_passes([])
    return Done("Terminals locked on every device", "terminal")


def remove_passkey(args: KnownKey) -> Done:
    known = passkeys.passkeys()
    if len(known) == 1 and known[0]["id"] == args["id"]:
        raise Refused("This is the only passkey. Add another one before you remove it.")
    passkeys.remove(args["id"])
    save_passes([])  # one of them may come from it
    return Done("Passkey removed", "settings")


def look(args: Nothing) -> Access:
    passes = read_passes(state_dir(), int(time.time()))
    return Access(
        passkeys=[Known(id=item["id"], added=item["added"]) for item in passkeys.passkeys()],
        passes=[
            Opened(device=item["device"], since=item["since"], until=item["until"])
            for item in passes
        ],
    )


def save(args: NewSettings) -> Done:
    if args["old"] != read_settings(state_dir()):
        raise Refused(
            "Another device has just changed the settings. Look at them, then save again."
        )
    if why := problem(args["settings"]):
        raise Refused(why)
    path = f"{state_dir()}/{SETTINGS}"
    write_file(path, json.dumps(args["settings"], ensure_ascii=False, indent=1).encode())
    os.chown(path, -1, os.stat(folder()).st_gid)  # the site and the collectors read it
    os.chmod(path, 0o640)
    return Done("Settings changed", "settings")


COMMANDS = {
    "terminal.unlock": Command(
        "terminal",
        Device,
        unlock,
        lambda args: f"Open the terminals on {args['device']}",
        lambda args: True,
        "passes",
    ),
    "access.lock": Command("terminal", Nothing, lock, lambda args: "Lock the terminals"),
    "passkey.remove": Command(
        "settings",
        KnownKey,
        remove_passkey,
        lambda args: "Remove a passkey",
        lambda args: True,
        "passes",
    ),
    "settings.save": Command(
        "settings",
        NewSettings,
        save,
        lambda args: "Change the settings",
        lambda args: True,
        "settings",
    ),
}
QUESTIONS = {"access": Question(Nothing, look)}
