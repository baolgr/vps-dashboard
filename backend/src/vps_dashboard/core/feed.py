"""What a domain gives to the site: its sources, and the rules that say when they need the user."""

import sys
from collections.abc import Callable
from typing import Any, NamedTuple

from vps_dashboard.core.alerts import MAX_PER_SOURCE, Active, Alert, AlertStore
from vps_dashboard.core.settings import Preferences
from vps_dashboard.core.summaries import Source, View, read_summary


class Feed(NamedTuple):
    source: Source
    # Receives the data of the source, the time, and what the user has chosen.
    alerts: Callable[[Any, int, Preferences], list[Alert]]


def read_all(feeds: tuple[Feed, ...], directory: str, now: int) -> dict[str, View]:
    return {feed.source.name: read_summary(directory, feed.source, now) for feed in feeds}


def look(
    feeds: tuple[Feed, ...], directory: str, store: AlertStore, now: int, settings: Preferences
) -> tuple[dict[str, View], list[Active]]:
    """What every source says now, and the alerts that follow from it."""
    with store.lock():
        views = read_all(feeds, directory, now)
        return views, update_alerts(feeds, views, store, now, settings)


def update_alerts(
    feeds: tuple[Feed, ...],
    views: dict[str, View],
    store: AlertStore,
    now: int,
    settings: Preferences,
) -> list[Active]:
    """The rules only see fresh data. The alerts of a silent source stay as they were."""
    alerts, readable = [], set()
    for feed in feeds:
        name = feed.source.name
        if views[name].state != "fresh":
            continue
        try:
            alerts += feed.alerts(views[name].data, now, settings)[:MAX_PER_SOURCE]
        except Exception:  # one broken rule must not hide the other domains
            sys.excepthook(*sys.exc_info())
            continue
        readable.add(name)
    return store.update(alerts, readable, now)
