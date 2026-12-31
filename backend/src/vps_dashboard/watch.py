"""The regular pass of the site's own account: this machine, then the alerts of every domain.

The past of the alerts is written here, so it is complete even when nobody opens the site.
"""

import os
import time

from vps_dashboard.core.alerts import AlertStore
from vps_dashboard.core.collector import run_pass
from vps_dashboard.core.feed import look
from vps_dashboard.core.settings import read_settings
from vps_dashboard.domains.server.collector import collect
from vps_dashboard.domains.server.data import SERVER
from vps_dashboard.registry import FEEDS


def main() -> None:
    run_pass(SERVER, collect)
    state_dir = os.environ["VPS_DASHBOARD_STATE_DIR"]
    store, settings = AlertStore(f"{state_dir}/alerts"), read_settings(state_dir)
    look(FEEDS, os.environ["VPS_DASHBOARD_SUMMARIES_DIR"], store, int(time.time()), settings)
