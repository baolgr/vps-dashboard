from functools import partial

from vps_dashboard.core.alerts import Alert, make_alert
from vps_dashboard.core.feed import Feed
from vps_dashboard.core.settings import DEFAULT, Preferences
from vps_dashboard.core.summaries import Source
from vps_dashboard.domains.agents.data import CLAUDE, CODEX, AgentData


def alerts(
    source: Source, data: AgentData, now: int, settings: Preferences = DEFAULT
) -> list[Alert]:
    return [
        make_alert(
            source,
            f"{source.name}:{session['id']}",
            "action",
            f"{session['name']} needs an answer",
            past=f"{session['name']} needed an answer",
            done="answered",
            since=session["since"],
        )
        for session in data["sessions"]
        if session["state"] == "waiting"
    ]


FEEDS = tuple(Feed(source, partial(alerts, source)) for source in (CLAUDE, CODEX))
