"""Every command of the site, and what its forms may ask. A new domain is added here."""

from vps_dashboard.control import access
from vps_dashboard.core.control import Command, Question
from vps_dashboard.domains.cluster import commands as cluster
from vps_dashboard.domains.mistral import commands as mistral
from vps_dashboard.domains.server import commands as server

COMMANDS: dict[str, Command] = {
    **cluster.COMMANDS,
    **mistral.COMMANDS,
    **server.COMMANDS,
    **access.COMMANDS,
}
QUESTIONS: dict[str, Question] = {**cluster.QUESTIONS, **mistral.QUESTIONS, **access.QUESTIONS}
