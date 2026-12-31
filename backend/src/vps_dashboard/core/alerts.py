"""What needs the user, now and before.

An alert is an episode: it starts, the user may mark it as seen, it ends. It ends only when its
source can be read and does not report it any more: a silent source solves nothing.

Two programs write here under the same account, the regular pass and the site: a lock on the
directory keeps them apart. Nothing is written when nothing changes.
"""

import fcntl
import json
import os
import sys
from collections.abc import Collection, Iterator
from contextlib import contextmanager
from typing import Literal, TypedDict

from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import Source, encode

DAY = 86_400

# A finished result or a failed job stays in the list for this long.
EVENT_RETENTION = 3 * DAY

# The past: 30 days for everything. The problems of the server stay longer, for its own page.
PAST_RETENTION = 30 * DAY
# Each domain has its own room: one that says too much does not push out what the others said.
MAX_PAST = 2000
MAX_BYTES = 8 << 20

# Nobody reads more than this, and the names come from other accounts.
MAX_PER_SOURCE = 500
MAX_TITLE = 200
MAX_ID = 300  # systemd allows 255 characters in the name of a service

type Level = Literal["problem", "action"]


class Alert(TypedDict):
    id: str
    source: str  # the collector that reports it
    domain: str
    level: Level
    title: str
    past: str  # the title once it is over
    done: str  # how it ends: solved, answered, reviewed
    link: str  # the page and the item that explain it
    group: str  # how to tell many alerts of this kind in one line, "{} jobs of x failed", or ""
    since: int | None  # None: known only from the first pass that saw it
    event: bool  # something that happened once: it leaves after EVENT_RETENTION


class Active(TypedDict):
    alert: Alert
    started: int
    seen: int | None


class Past(TypedDict):
    id: str
    domain: str
    level: Level
    title: str
    link: str
    group: str
    started: int
    ended: int
    done: str  # empty when it only became old


def make_alert(
    source: Source,
    id: str,
    level: Level,
    title: str,
    *,
    past: str | None = None,
    done: str = "solved",
    link: str = "",
    group: str = "",
    since: int | None = None,
    event: bool = False,
) -> Alert:
    """`link` is the item on the page of the domain, if there is one."""
    return Alert(
        id=f"{source.domain}:{id}",
        source=source.name,
        domain=source.domain,
        level=level,
        title=title[:MAX_TITLE],
        past=(past or title)[:MAX_TITLE],
        done=done,
        link=f"{source.domain}/{link}".rstrip("/"),
        group=group[:MAX_TITLE],
        since=since,
        event=event,
    )


def is_recent(at: int, now: int) -> bool:
    return now - at < EVENT_RETENTION


class AlertStore:
    def __init__(self, directory: str) -> None:
        self.directory = directory
        self.active_path = f"{directory}/active.json"
        self.past_path = f"{directory}/past.jsonl"

    def update(self, alerts: list[Alert], readable: Collection[str], now: int) -> list[Active]:
        """Take in what the sources report now. `readable`: the sources that could be read.

        Call it with the lock, taken before the sources are read: an older look at them must not
        come after a newer one.
        """
        known = self._read_active()
        active: dict[str, Active] = {}
        for alert in alerts:
            if len(alert["id"]) > MAX_ID:
                continue
            before = known.get(alert["id"])
            started = min(alert["since"] or (before["started"] if before else now), now)
            seen = before["seen"] if before else None
            if seen is not None and started > seen:  # it stopped, then started again
                seen = None
            active[alert["id"]] = Active(alert=alert, started=started, seen=seen)
        ended = []
        for id, episode in known.items():
            if id in active:
                continue
            if episode["alert"]["source"] in readable:
                ended.append(end(episode, now))
            else:
                active[id] = episode
        if active != known:
            try:
                # In this order: what cannot be saved is found again at the next pass.
                self._add_past(ended, now)
                write_file(self.active_path, encode(active))
            except OSError as error:  # a full disk must not hide the alert that says so
                print(f"the alerts cannot be saved: {error}", file=sys.stderr)
        return list(active.values())

    def mark(self, id: str, seen: bool, now: int) -> bool:
        """False when the alert is over: there is nothing left to mark."""
        with self.lock():
            active = self._read_active()
            if id not in active:
                return False
            active[id]["seen"] = now if seen else None
            write_file(self.active_path, encode(active))
            return True

    def past(self, now: int) -> list[Past]:
        """Most recent first."""
        kept = (item for item in self._read_past() if is_kept(item, now))
        return sorted(kept, key=lambda item: item["ended"], reverse=True)

    @contextmanager
    def lock(self) -> Iterator[None]:
        descriptor = os.open(self.directory, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX)
            yield
        finally:
            os.close(descriptor)

    def _read_active(self) -> dict[str, Active]:
        """A damaged file is an empty one: the next pass finds again what is active."""
        try:
            active = json.loads(read_file(self.active_path, limit=MAX_BYTES))
        except OSError, ValueError:
            return {}
        if type(active) is not dict:
            return {}
        return {id: item for id, item in active.items() if matches(item, Active)}

    def _read_past(self) -> list[Past]:
        try:
            with open(self.past_path, "rb") as file:
                file.seek(max(0, os.fstat(file.fileno()).st_size - MAX_BYTES))
                lines = file.read().splitlines()
        except OSError:
            return []
        items: list[Past] = []
        for line in lines:
            try:
                item = json.loads(line)
            except ValueError:  # a line that was cut
                continue
            if matches(item, Past):
                items.append(item)
        return items

    def _add_past(self, ended: list[Past], now: int) -> None:
        """Add at the end. The file is written again only when a part of it has to leave."""
        past = self._read_past()
        told = {(item["id"], item["started"]) for item in past}  # by a pass that was cut
        ended = [item for item in ended if (item["id"], item["started"]) not in told]
        if not ended:
            return
        items = past + ended
        kept = latest([item for item in items if is_kept(item, now)])
        size = os.path.getsize(self.past_path) if past else 0
        if len(items) - len(kept) > MAX_PAST // 10 or size > MAX_BYTES:
            write_file(self.past_path, b"".join(encode(item) + b"\n" for item in kept))
            return
        with open(self.past_path, "a+b") as file:
            if file.tell():
                file.seek(-1, os.SEEK_END)
                if file.read() != b"\n":  # a line that was cut: the next one must not join it
                    file.write(b"\n")
            file.write(b"".join(encode(item) + b"\n" for item in ended))


def end(episode: Active, now: int) -> Past:
    alert, started, seen = episode["alert"], episode["started"], episode["seen"]
    done, ended = alert["done"], now
    if alert["event"] and not is_recent(started, now):  # nobody solved it, it is only old
        done, ended = "", started + EVENT_RETENTION
    if alert["done"] == "reviewed":  # only the user does it, on the day they say so
        done, ended = ("reviewed", seen) if seen is not None else ("", ended)
    return Past(
        id=alert["id"],
        domain=alert["domain"],
        level=alert["level"],
        title=alert["past"],
        link=alert["link"],
        group=alert["group"],
        started=started,
        ended=max(ended, started),
        done=done,
    )


def is_kept(item: Past, now: int) -> bool:
    is_server_problem = item["domain"] == "server" and item["level"] == "problem"
    return is_server_problem or now - item["ended"] < PAST_RETENTION


def latest(items: list[Past]) -> list[Past]:
    """The last ones of each domain, in the same order."""
    room: dict[str, int] = {}
    kept = []
    for item in reversed(items):
        room[item["domain"]] = room.get(item["domain"], MAX_PAST) - 1
        if room[item["domain"]] >= 0:
            kept.append(item)
    return kept[::-1]
