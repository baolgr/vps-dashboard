"""The compute servers known here, by the name that a campaign gives them.

A server that is not in this table still works: the page shows its name, without a way to log in.
"""

from typing import NamedTuple


class Server(NamedTuple):
    name: str
    kind: str = "Compute server"
    time_zone: str = "America/Toronto"  # Slurm prints local times
    login: str | None = None  # how to open the session again, in words
    command: str | None = None  # shown on the page, never run here


def alliance(name: str, ssh_host: str, time_zone: str = "America/Toronto") -> Server:
    return Server(
        name=name,
        kind="Slurm",
        time_zone=time_zone,
        login="Run this on the VPS, then accept the request on your phone.",
        command=f"sudo -u hpcgw ssh -F /etc/hpcgw/ssh_config -fN {ssh_host}",
    )


SERVERS = {
    "fir": alliance("Fir", "fir", "America/Vancouver"),
    "rorqual": alliance("Rorqual", "rorqual"),
    "trillium": alliance("Trillium", "trillium"),
    "trilliumgpu": alliance("Trillium", "trilliumgpu"),
}


def server_named(id: str) -> Server:
    return SERVERS.get(id) or Server(name=id)
