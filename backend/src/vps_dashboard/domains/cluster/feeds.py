from vps_dashboard.core.alerts import DAY, Alert, is_recent, make_alert
from vps_dashboard.core.feed import Feed
from vps_dashboard.core.settings import DEFAULT, Preferences
from vps_dashboard.domains.cluster.data import CLUSTER, Campaign, ClusterData, Job

EXPIRY_NOTICE = 7 * DAY


def alerts(data: ClusterData, now: int, settings: Preferences = DEFAULT) -> list[Alert]:
    """A silent server is not here: the page says it, but there is nothing to do about it."""
    found = failures(data["jobs"], now)
    for host in data["hosts"]:
        if host["state"] == "expired":
            id, title = host["id"], f"{host['name']} session expired"
            found.append(
                make_alert(
                    CLUSTER, id, "action", title, link=id, since=host["since"], done="renewed"
                )
            )
    for campaign in data["unread"]:
        name, since = campaign["name"], campaign["since"]
        title, past = f"{name} cannot be read", f"{name} could not be read"
        found.append(
            make_alert(CLUSTER, f"unread:{name}", "problem", title, past=past, since=since)
        )
    for budget in data["campaigns"]:
        found += limits(budget, now, settings["budget"] / 100)
    return found


def failures(jobs: list[Job], now: int) -> list[Alert]:
    """One per job, so that each can be seen and solved. The page tells many of them in one line."""
    return [
        make_alert(
            CLUSTER,
            f"failed:{job['id']}",
            "problem",
            f"{job['name']} failed",
            link=job["id"],
            group=f"{{}} jobs of {job['campaign']} failed",
            since=job["at"],
            event=True,
        )
        for job in jobs
        if job["state"] == "failed" and is_recent(job["at"], now)
    ]


def limits(campaign: Campaign, now: int, limit: float) -> list[Alert]:
    left = campaign["expires_at"] - now
    if left <= 0 or campaign["budget"] <= 0:
        return []
    found = []
    name = campaign["name"]
    share = (campaign["used"] + campaign["reserved"]) / campaign["budget"]
    if share > limit:
        title = f"{name} budget is {share:.0%} committed".replace("%", " %")
        past = f"{name} budget was more than {limit:.0%} committed".replace("%", " %")
        found.append(make_alert(CLUSTER, f"budget:{name}", "action", title, past=past))
    if left < EXPIRY_NOTICE:
        days = left // DAY
        when = "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"
        title, past = f"{name} budget ends {when}", f"{name} budget was near its end"
        found.append(make_alert(CLUSTER, f"expiry:{name}", "action", title, past=past, done=""))
    return found


FEEDS = (Feed(CLUSTER, alerts),)
