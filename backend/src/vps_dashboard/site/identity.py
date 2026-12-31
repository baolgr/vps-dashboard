"""Let only the owner in, from one of their own devices.

Tailscale Serve sets both headers and overwrites whatever the client sent. They can be trusted
because the site listens on a socket that only root, so tailscaled, can open.

The login alone is not enough: a request made on this machine to its own Tailscale address is
attributed to the owner of the machine, whichever local account made it. The address tells the
owner's devices apart from this machine.
"""

import socket
from typing import NamedTuple

from vps_dashboard.site.http import Request


class Owner(NamedTuple):
    login: str
    addresses: frozenset[bytes]  # packed, so that two spellings of an address are the same

    def sent(self, request: Request) -> bool:
        logins = request.values("tailscale-user-login")
        sources = request.values("x-forwarded-for")
        if logins != [self.login] or len(sources) != 1:
            return False
        try:
            return pack(sources[0]) in self.addresses
        except ValueError:
            return False


def pack(address: str) -> bytes:
    for family in (socket.AF_INET, socket.AF_INET6):
        try:
            return socket.inet_pton(family, address)
        except OSError:
            continue
    raise ValueError(f"not an IP address: {address!r}")


def came_from_the_page(request: Request) -> bool:
    """Another site, open in the same browser, must not be able to change anything here.

    Browsers say themselves where a request comes from, and no page can change this header:
    https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site
    """
    return request.values("sec-fetch-site") == ["same-origin"]


def opened_by_the_page(request: Request) -> bool:
    """The same for a WebSocket. Safari does not send the header above with it, but always this one:
    https://www.rfc-editor.org/rfc/rfc6455#section-10.2
    """
    hosts = [*request.values("host"), *request.values("x-forwarded-host")]
    origins = request.values("origin")
    return len(origins) == 1 and origins[0] in [f"https://{host}" for host in hosts]
