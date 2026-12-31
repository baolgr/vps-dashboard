"""The parts of the site, in the order of its pages. A new domain is added here."""

from vps_dashboard.domains.agents.feeds import FEEDS as AGENTS
from vps_dashboard.domains.cluster.feeds import FEEDS as CLUSTER
from vps_dashboard.domains.mistral.feeds import FEEDS as MISTRAL
from vps_dashboard.domains.server.feeds import FEEDS as SERVER
from vps_dashboard.domains.server.usage import read_usage

FEEDS = (*CLUSTER, *MISTRAL, *AGENTS, *SERVER)

# Larger answers, asked only by the page that shows them: /api/<name>.
READINGS = {"server/usage": read_usage}
