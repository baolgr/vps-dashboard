"""One pass of a collector: read, then write a summary. `deploy/collect.sh` starts the next one.

Nothing stays in memory between two passes: what a collector must remember is in its last summary,
or in its state directory.
"""

import os
import sys
import time
from collections.abc import Callable

from vps_dashboard.core.summaries import SCHEMA, Source, Summary, read_summary, write_summary


class CollectorError(Exception):
    """A failure whose message is fit for the page: short, and without any private detail."""


def run_pass[T](
    source: Source, collect: Callable[[int, T | None], T], *, now: int | None = None
) -> None:
    """`collect` receives the time and the last known data."""
    clock = time.time if now is None else lambda: now
    now = int(clock())
    directory = os.environ["VPS_DASHBOARD_SUMMARIES_DIR"]
    last = read_summary(directory, source, now)
    data, data_at, error = last.data, last.data_at, None
    try:
        data, data_at = collect(now, last.data), now
    except CollectorError as exception:
        error = str(exception)
    except Exception:
        sys.excepthook(*sys.exc_info())
        error = "Collector failed"
    if error != last.error:
        print(f"{source.name}: {error or 'working'}", file=sys.stderr)
    write_summary(
        directory,
        source,
        # The end of the pass: a source that answers slowly must not make the next one look late.
        Summary(schema=SCHEMA, at=int(clock()), error=error, data=data, data_at=data_at),
    )
