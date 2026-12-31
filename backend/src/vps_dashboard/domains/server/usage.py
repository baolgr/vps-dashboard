"""The storage and the memory over time, for the two curves of the page.

One file of a fixed size (28 kB), written in place: a week of one point per 5 minutes and ten years
of one point per day take the same room from the first day. A period has its own ring of records,
and a record that is too old is simply written over.
"""

import os
import struct
from typing import NamedTuple, TypedDict

from vps_dashboard.core.files import read_file


class Tier(NamedTuple):
    step: int  # seconds between two points
    size: int  # points kept


TIERS = {
    "day": Tier(300, 288),
    "week": Tier(1800, 336),
    "month": Tier(7200, 360),
    "all": Tier(86_400, 3650),
}

# The number of the step since 1970, then the two percentages.
RECORD = struct.Struct("<IBB")
FILE_SIZE = RECORD.size * sum(tier.size for tier in TIERS.values())


class Curve(TypedDict):
    step: int
    start: int  # the time of the first point
    storage: list[int | None]  # None: nothing was recorded
    memory: list[int | None]  # the highest of each step, so that a short peak is not lost


class Usage(TypedDict):
    day: Curve
    week: Curve
    month: Curve
    all: Curve


def usage_path(state_dir: str) -> str:
    return f"{state_dir}/server/usage"


def record_usage(state_dir: str, now: int, storage: int, memory: int) -> None:
    """Write only what changes: most passes write nothing."""
    descriptor = os.open(usage_path(state_dir), os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o640)
    try:
        if os.fstat(descriptor).st_size != FILE_SIZE:
            os.ftruncate(descriptor, FILE_SIZE)
        base = 0
        for step, size in TIERS.values():
            index = now // step
            offset = (base + index % size) * RECORD.size
            base += size
            old = RECORD.unpack(os.pread(descriptor, RECORD.size, offset))
            new = (index, storage, max(memory, old[2]) if old[0] == index else memory)
            if new != old:
                os.pwrite(descriptor, RECORD.pack(*new), offset)
    finally:
        os.close(descriptor)


def read_usage(state_dir: str, now: int) -> Usage:
    try:
        data = read_file(usage_path(state_dir))
    except OSError:
        data = b""
    data = data[:FILE_SIZE].ljust(FILE_SIZE, b"\0")
    curves, base = {}, 0
    for name, tier in TIERS.items():
        ring = data[base : base + tier.size * RECORD.size]
        curves[name] = read_curve(ring, tier, now)
        base += len(ring)
    return Usage(day=curves["day"], week=curves["week"], month=curves["month"], all=curves["all"])


def read_curve(ring: bytes, tier: Tier, now: int) -> Curve:
    last = now // tier.step
    points = {
        index: (storage, memory)
        for index, storage, memory in RECORD.iter_unpack(ring)
        if last - tier.size < index <= last
    }
    first = min(points, default=last + 1)
    storage, memory = [], []
    for index in range(first, last + 1):
        point = points.get(index, (None, None))
        storage.append(point[0])
        memory.append(point[1])
    if storage and last not in points:  # the step has only started
        storage.pop()
        memory.pop()
    return Curve(step=tier.step, start=first * tier.step, storage=storage, memory=memory)
