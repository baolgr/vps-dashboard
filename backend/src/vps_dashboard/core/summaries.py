"""The file that each collector writes, and what the site may trust in it.

When a pass fails, the summary keeps the last data that could be read, with its date: the page
shows it as old, never as current.
"""

import json
import os
from typing import Any, Literal, NamedTuple, TypedDict

from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.shapes import matches

SCHEMA = 2

# A summary dated further ahead than this would look fresh for too long, so it is refused.
MAX_CLOCK_SKEW = 60

type SourceState = Literal[
    "fresh",
    "stale",  # the collector does not run any more
    "failed",  # it runs, and says that it cannot read its source
    "missing",  # it has not written anything
    "invalid",  # it wrote something unexpected
]


class Source(NamedTuple):
    """One collector. `name` is also the name of its directories."""

    name: str
    domain: str
    label: str
    data: Any  # the TypedDict of its data
    max_age: int  # seconds, longer than the wait between two passes


class Summary(TypedDict):
    schema: int
    at: int  # the last pass
    error: str | None  # why it failed, in words fit for the page
    data: Any  # the last data that could be read, or None
    data_at: int | None


class View(NamedTuple):
    """What the site knows about one source."""

    state: SourceState
    error: str | None = None
    data: Any = None
    data_at: int | None = None


def summary_path(directory: str, source: Source) -> str:
    """One directory per source, so that each collector can only write its own summary."""
    return f"{directory}/{source.name}/summary.json"


def state_path(source: Source, *names: str) -> str:
    """What a collector keeps on the disk between two passes. The site may read it."""
    return "/".join((os.environ["VPS_DASHBOARD_STATE_DIR"], source.name, *names))


def encode(value: object) -> bytes:
    """Half an emoji, which some programs print when they cut a name, becomes a question mark."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(errors="replace")


def write_summary(directory: str, source: Source, summary: Summary) -> None:
    write_file(summary_path(directory, source), encode(summary))


def read_summary(directory: str, source: Source, now: int) -> View:
    try:
        raw = read_file(summary_path(directory, source))
    except FileNotFoundError:
        return View("missing", "No data yet")
    except OSError:
        return View("invalid", "Data cannot be read")
    try:
        summary = json.loads(raw)
    except ValueError, RecursionError:
        return View("invalid", "Unexpected data format")
    if not is_valid(summary, source, now):
        return View("invalid", "Unexpected data format")

    data, data_at = summary["data"], summary["data_at"]
    if now - summary["at"] > source.max_age:
        return View("stale", "Data is too old", data, data_at)
    if summary["error"] is not None:
        return View("failed", summary["error"], data, data_at)
    return View("fresh", None, data, data_at)


def is_valid(summary: Any, source: Source, now: int) -> bool:
    if not matches(summary, Summary):
        return False
    data, data_at, latest = summary["data"], summary["data_at"], now + MAX_CLOCK_SKEW
    if summary["schema"] != SCHEMA or summary["at"] > latest or (data_at or 0) > latest:
        return False
    if data is None:
        return summary["error"] is not None and data_at is None
    return data_at is not None and matches(data, source.data)
