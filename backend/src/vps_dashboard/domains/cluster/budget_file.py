"""The file of a budget: /etc/hpc-campaigns/<name>.toml, read by the gateway at each request.

A change only touches the values that change: these files hold notes written by hand.
"""

import re
import tomllib
from collections.abc import Mapping
from datetime import date
from typing import Any, NamedTuple

from vps_dashboard.core.control import Refused
from vps_dashboard.core.shapes import matches
from vps_dashboard.domains.cluster.data import Settings

# Where the file keeps each setting: its table, and its name there.
PLACES = {
    "name": ("", "name"),
    "description": ("", "description"),
    "host": ("", "cluster"),
    "expires": ("", "expires"),
    "root": ("remote", "root"),
    "snapshots": ("remote", "snapshots"),
    "logs": ("remote", "logs"),
    "pull_roots": ("remote", "pull_roots"),
    "pull_suffixes": ("remote", "pull_suffixes"),
    "max_pull_mb": ("remote", "max_pull_mb"),
    "max_push_mb": ("remote", "max_push_mb"),
    "scripts": ("slurm", "scripts"),
    "env_allowed": ("slurm", "env_allowed"),
    "gpus_allowed": ("slurm", "gpus_allowed"),
    "gpu_option": ("slurm", "gpu_option"),
    "account": ("slurm", "account"),
    "partition": ("slurm", "partition"),
    "extra_args": ("slurm", "extra_args"),
    "max_time": ("slurm", "max_time"),
    "gpu_hours": ("limits", "gpu_hours"),
    "max_active_jobs": ("limits", "max_active_jobs"),
    "max_attempts_per_task": ("limits", "max_attempts_per_task"),
    "max_submits_per_hour": ("limits", "max_submits_per_hour"),
}
OPTIONAL = {"description": "", "account": "", "partition": ""}

HEADER = re.compile(r"\[[ \t]*([A-Za-z0-9_-]+)[ \t]*\][ \t]*(#.*)?$", re.MULTILINE)
KEY = re.compile(r"([A-Za-z0-9_-]+)[ \t]*=[ \t]*")
DAY = re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII)

UNUSUAL = "The file of this budget is written in an unusual way: change it in a terminal."


def read_settings(text: str) -> Settings:
    """Raise ValueError when something is missing or has another type."""
    file = tomllib.loads(text)
    found: dict[str, Any] = {}
    for setting, (table, key) in PLACES.items():
        values = file[table] if table and table in file else {} if table else file
        value = values.get(key, OPTIONAL.get(setting))
        found[setting] = value.isoformat() if type(value) is date else value
    if not matches(found, Settings):
        raise ValueError("a setting is missing or has another type")
    return found


def new_file(settings: Settings) -> str:
    """The file of a budget made from the page."""
    lines = ["# Made from the dashboard. The gateway reads this file again at each request."]
    last = ""
    for setting, (table, key) in PLACES.items():
        if table != last:
            lines += ["", f"[{table}]"]
            last = table
        lines.append(f"{key} = {written(setting, settings)}")
    return "\n".join(lines) + "\n"


def written(setting: str, settings: Mapping[str, Any]) -> str:
    value = settings[setting]
    if setting == "expires":
        try:
            return date.fromisoformat(value if DAY.fullmatch(value) else "").isoformat()
        except ValueError:
            raise Refused("The last day is not a date.") from None
    return toml(value)


def toml(value: object) -> str:
    """https://toml.io/en/v1.0.0#string"""
    if isinstance(value, list):
        return f"[{', '.join(map(toml, value))}]"
    if not isinstance(value, str):
        return repr(value)
    text = value.replace("\\", "\\\\").replace('"', '\\"')
    return '"' + re.sub(r"[\x00-\x1f\x7f]", lambda found: f"\\u{ord(found[0]):04x}", text) + '"'


def changed(text: str, old: Settings, new: Settings) -> str:
    """The same file with the new values. The rest stays as it was, to the byte."""
    before: Mapping[str, Any] = old
    after: Mapping[str, Any] = new
    layout = read_layout(text)
    expected = tomllib.loads(text)
    edits = []
    for setting, (table, key) in PLACES.items():
        if before[setting] == after[setting]:
            continue
        value = written(setting, after)
        (expected.setdefault(table, {}) if table else expected)[key] = tomllib.loads(f"v={value}")[
            "v"
        ]
        if place := layout.values.get((table, key)):
            edits.append((*place, value))
        elif table in layout.ends:
            edits.append((layout.ends[table], layout.ends[table], f"\n{key} = {value}"))
        else:
            raise Refused(UNUSUAL)
    for start, end, value in sorted(edits, reverse=True):
        text = text[:start] + value + text[end:]
    try:
        is_right = tomllib.loads(text) == expected
    except tomllib.TOMLDecodeError:
        is_right = False
    if not is_right:  # never write what another reader would understand in another way
        raise Refused(UNUSUAL)
    return text


class Layout(NamedTuple):
    values: dict[tuple[str, str], tuple[int, int]]  # where each value starts and ends
    ends: dict[str, int]  # where a line can be added to each table


def read_layout(text: str) -> Layout:
    layout = Layout({}, {"": 0})
    table, at = "", 0
    while at < len(text):
        line_end = text.find("\n", at) % (len(text) + 1)
        line = text[at:line_end]
        start = at + len(line) - len(line.lstrip())
        at = line_end + 1
        if not line.strip() or text[start] == "#":
            continue
        if header := HEADER.match(text, start):
            table = header[1]
            layout.ends[table] = line_end
        elif key := KEY.match(text, start):
            end = value_end(text, key.end())
            layout.values[table, key[1]] = key.end(), end
            line_end = text.find("\n", end) % (len(text) + 1)
            layout.ends[table] = line_end
            at = line_end + 1
        else:
            raise Refused(UNUSUAL)
    return layout


def value_end(text: str, at: int) -> int:
    """After the value that starts here: before its comment, or the end of its line."""
    depth = 0
    last = at
    while at < len(text):
        letter = text[at]
        if letter in "\"'":
            quote = letter * 3 if text.startswith(letter * 3, at) else letter
            at = string_end(text, at + len(quote), quote)
            last = at
            continue
        if letter == "#":
            if not depth:
                break
            at = text.find("\n", at) % (len(text) + 1)
            continue
        if letter == "\n" and not depth:
            break
        depth += (letter in "[{") - (letter in "]}")
        at += 1
        if not letter.isspace():
            last = at
    return last


def string_end(text: str, at: int, quote: str) -> int:
    while at < len(text) and not text.startswith(quote, at):
        at += 2 if text[at] == "\\" and quote[0] == '"' else 1
    at += len(quote)
    while len(quote) == 3 and text.startswith(quote[0], at):  # up to two quotes before the end
        at += 1
    return at
