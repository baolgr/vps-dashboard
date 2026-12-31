"""What the user has chosen in the Settings page, the same on every device.

The program of the commands writes this file, after a face or a finger was seen.
"""

import json
from typing import Literal, TypedDict

from vps_dashboard.core.files import read_file
from vps_dashboard.core.shapes import matches

SETTINGS = "control/settings.json"  # in the state directory

# The keys that can be in the row of a phone. The page knows what each one sends.
type Key = Literal[
    "esc",
    "tab",
    "ctrl",
    "up",
    "down",
    "left",
    "right",
    "enter",
    "stop",
    "quit",
    "clear",
    "search",
    "pause",
    "page-up",
    "page-down",
    "home",
    "end",
    "slash",
    "pipe",
    "tilde",
    "dash",
    "saved",
]
MAX_KEYS = 6  # on the smallest iPhone, beside the one of the keyboard
MAX_COMMANDS = 60

RANGES = {
    "phone_text": (9, 20),
    "mac_text": (9, 24),
    "hours": (1, 24),
    "storage": (50, 98),
    "memory": (50, 99),
    "budget": (10, 100),
}


class Saved(TypedDict):
    name: str
    text: str
    runs: bool  # at once; otherwise it is only written


class Preferences(TypedDict):
    commands: list[Saved]
    keys: list[Key]  # in the row of a phone
    phone_text: int  # pixels
    mac_text: int
    folder: str  # where a terminal starts; "": the home of its account
    hours: int  # that a face or a finger opens the terminals for
    storage: int  # percent, from which there is an alert
    memory: int
    budget: int


DEFAULT = Preferences(
    commands=[
        Saved(name="Services that failed", text="systemctl --failed", runs=True),
        Saved(name="Space on the disk", text="df -h /", runs=True),
        Saved(name="What uses the memory", text="ps aux --sort=-rss | head -15", runs=True),
        Saved(name="Update the server", text="sudo apt update && sudo apt upgrade", runs=False),
    ],
    keys=["esc", "up", "down", "enter", "stop", "saved"],
    phone_text=12,
    mac_text=13,
    folder="",
    hours=12,
    storage=80,
    memory=90,
    budget=80,
)


def read_settings(state_dir: str) -> Preferences:
    """What an older version did not know has its usual value."""
    try:
        found = json.loads(read_file(f"{state_dir}/{SETTINGS}"))
    except OSError, ValueError:
        return DEFAULT
    if not isinstance(found, dict):
        return DEFAULT
    whole = {name: found.get(name, value) for name, value in DEFAULT.items()}
    if not matches(whole, Preferences) or problem(whole):
        return DEFAULT
    return whole


def problem(settings: Preferences) -> str | None:
    """Why these settings cannot be used, in one sentence."""
    for name, (low, high) in RANGES.items():
        if not low <= settings[name] <= high:  # type: ignore[literal-required]
            return f"{name.replace('_', ' ').capitalize()} goes from {low} to {high}."
    keys = settings["keys"]
    if len(set(keys)) != len(keys) or len(keys) > MAX_KEYS:
        return f"The row takes up to {MAX_KEYS} keys, each one once."
    if len(settings["commands"]) > MAX_COMMANDS:
        return f"Up to {MAX_COMMANDS} commands can be saved."
    for saved in settings["commands"]:
        name, text = saved["name"], saved["text"]
        if not name.strip() or len(name) > 60 or not name.isprintable():
            return "Each command needs a name of up to 60 letters."
        if not text.strip() or len(text) > 2000 or not text.replace("\n", "").isprintable():
            return f"The text of {name} cannot be used: up to 2000 letters, none of them hidden."
    folder = settings["folder"]
    if folder and (folder[0] not in "~/" or len(folder) > 1000 or not folder.isprintable()):
        return "A folder starts with / or ~."
    if folder[:1] == "~" and folder[1:2] not in ("", "/"):
        return "A folder starts with / or ~/."
    return None
