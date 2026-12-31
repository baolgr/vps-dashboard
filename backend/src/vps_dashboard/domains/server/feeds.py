from vps_dashboard.core.alerts import DAY, Alert, make_alert
from vps_dashboard.core.feed import Feed
from vps_dashboard.core.settings import DEFAULT, Preferences
from vps_dashboard.domains.server.data import SERVER, Backup, ServerData, Updates

BACKUP_MAX_AGE = 26 * 3600

# The system installs security updates by itself, every day: later than this, something is wrong.
SECURITY_DELAY = 2 * DAY
AUTOMATIC_DELAY = 3 * DAY
MEMORY_DELAY = 5 * 60  # a program may take a lot for a moment
UNREADABLE_DELAY = 2 * DAY  # the list is read every day


def alerts(data: ServerData, now: int, settings: Preferences = DEFAULT) -> list[Alert]:
    found = [
        make_alert(
            SERVER,
            f"unit:{unit['name']}",
            "problem",
            f"{unit['name']} is down",
            past=f"{unit['name']} was down",
            link=unit["name"],
            since=unit["since"],
        )
        for unit in data["failed_units"]
    ]
    if data["storage_full"]:
        title, past = "Storage is almost full", "Storage was almost full"
        found.append(make_alert(SERVER, "storage", "problem", title, past=past))
    since = data["memory_since"]
    if since is not None and now - since >= MEMORY_DELAY:
        title, past = "Memory is almost full", "Memory was almost full"
        found.append(make_alert(SERVER, "memory", "problem", title, past=past, since=since))
    found += backup_alerts(data["backup"], now)
    if data["restart_since"] is not None:
        title, past = "Restart needed to finish the updates", "Restart needed"
        since = data["restart_since"]
        found.append(make_alert(SERVER, "restart", "action", title, past=past, since=since))
    found += unreadable_alerts(data["updates"], now)
    if data["updates"]:
        found += security_alerts(data["updates"], now)
        found += automatic_alerts(data["updates"], now)
    return found


def backup_alerts(backup: Backup, now: int) -> list[Alert]:
    success = backup["last_success_at"]
    if backup["last_run_ok"] is None:
        title, past = "No backup seen yet", "No backup was seen"
        return [make_alert(SERVER, "backup:unknown", "action", title, past=past)]
    if not backup["last_run_ok"]:
        # Each failed run is a new problem, even if the user has seen the one of the day before.
        since = backup["last_run_at"]
        return [make_alert(SERVER, "backup:failed", "problem", "Backup failed", since=since)]
    if success is None or now - success > BACKUP_MAX_AGE:
        title, past = "Backup is late", "Backup was late"
        since = None if success is None else success + BACKUP_MAX_AGE
        return [make_alert(SERVER, "backup:late", "problem", title, past=past, since=since)]
    return []


def security_alerts(updates: Updates, now: int) -> list[Alert]:
    waiting = sum(package["security"] for package in updates["packages"])
    since = updates["security_since"]
    if not waiting or since is None or now - since < SECURITY_DELAY:
        return []
    noun = "security update is" if waiting == 1 else "security updates are"
    title, past = f"{waiting} {noun} not installed", "Security updates were not installed"
    return [make_alert(SERVER, "security", "action", title, past=past, since=since)]


def unreadable_alerts(updates: Updates | None, now: int) -> list[Alert]:
    """An update that was cut leaves the package manager unable to answer, and to install."""
    since = updates["read_at"] + UNREADABLE_DELAY if updates else None
    if since is not None and now < since:
        return []
    title, past = "The updates cannot be read", "The updates could not be read"
    return [make_alert(SERVER, "updates", "action", title, past=past, since=since)]


def automatic_alerts(updates: Updates, now: int) -> list[Alert]:
    """Without them no list of packages is refreshed either, so no other alert would come."""
    last = updates["last_run"]
    if last is None or now - last < AUTOMATIC_DELAY:
        return []
    title, past = "Automatic updates have stopped", "Automatic updates had stopped"
    since = last + AUTOMATIC_DELAY
    return [make_alert(SERVER, "automatic", "action", title, past=past, since=since)]


FEEDS = (Feed(SERVER, alerts),)
