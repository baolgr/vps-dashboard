from vps_dashboard.core.alerts import Alert, Level, is_recent, make_alert
from vps_dashboard.core.feed import Feed
from vps_dashboard.core.settings import DEFAULT, Preferences
from vps_dashboard.domains.mistral.data import MISTRAL, MistralData, Outcome

# A task that was stopped on purpose is not in this list.
TITLES: dict[Outcome, tuple[Level, str]] = {
    "validated": ("action", "Review: {}"),
    "inconclusive": ("action", "Inconclusive: {}"),
    "rejected": ("problem", "Check failed: {}"),
    "error": ("problem", "Error: {}"),
}


def alerts(data: MistralData, now: int, settings: Preferences = DEFAULT) -> list[Alert]:
    found = []
    if not data["service_running"]:
        title, past = "Mistral service is down", "Mistral service was down"
        found.append(make_alert(MISTRAL, "service", "problem", title, past=past))
    for task in data["tasks"]:
        if task["outcome"] not in TITLES or not is_recent(task["at"], now):
            continue
        level, title = TITLES[task["outcome"]]
        found.append(
            make_alert(
                MISTRAL,
                f"task:{task['id']}",
                level,
                title.format(task["title"]),
                done="reviewed",
                link=task["id"],
                since=task["at"],
                event=True,
            )
        )
    if data["frozen"] and data["waiting"]:
        noun = "task is" if data["waiting"] == 1 else "tasks are"
        title, past = f"{data['waiting']} {noun} on hold", "Tasks were on hold"
        found.append(make_alert(MISTRAL, "freeze", "action", title, past=past))
    return found


FEEDS = (Feed(MISTRAL, alerts),)
