"""Say in a terminal, with sudo, which passkeys may give commands: see `deploy/passkey.sh`."""

import json
import os
import re
import subprocess
import sys
import time

from vps_dashboard.control import passkeys
from vps_dashboard.control.access import save_passes
from vps_dashboard.control.main import write_down
from vps_dashboard.control.record import alone
from vps_dashboard.core.control import Refused

HOST = re.compile(r"[a-z0-9-]+(\.[a-z0-9-]+)+", re.ASCII)
USAGE = "usage: passkey.sh CODE | --another CODE | --list | --remove NUMBER"


def host() -> str:
    """The name of the site: a passkey only works there."""
    said = subprocess.run(
        ["/usr/bin/tailscale", "status", "--json"], capture_output=True, timeout=10, check=True
    )
    name = str(json.loads(said.stdout)["Self"]["DNSName"]).rstrip(".").lower()
    if not HOST.fullmatch(name):
        raise Refused("Tailscale does not say the name of this server.")
    return name


def lines() -> list[str]:
    return [
        f"{number}. added {time.strftime('%Y-%m-%d', time.localtime(item['added']))}, "
        f"{item['host']}, {item['id'][:12]}"
        for number, item in enumerate(passkeys.passkeys(), 1)
    ]


def obey(arguments: list[str]) -> str:
    match arguments:
        case ["--list"]:
            return "\n".join(lines()) or "No passkey."
        case ["--remove", number]:
            known = passkeys.passkeys()
            if not number.isascii() or not number.isdigit() or not 0 < int(number) <= len(known):
                raise Refused("There is no passkey with this number: see --list.")
            with alone("passes"):
                passkeys.remove(known[int(number) - 1]["id"])
                save_passes([])  # one of them may come from it
            write_down("passkey.remove", "server", "Passkey removed", "server")
            return "Removed. It cannot approve a command any more, and the terminals are locked."
        case [code] if not code.startswith("-") and passkeys.passkeys():
            # A site that lies could show the code of its own passkey, long after the first set-up.
            raise Refused(
                "A passkey is already accepted, and the devices of one iCloud account share it. "
                "If you have just made this one on another device: passkey.sh --another CODE"
            )
        case [code] | ["--another", code] if not code.startswith("-"):
            passkeys.accept(code, host())
            write_down("passkey.accept", "server", "Passkey accepted", "server")
            return "Accepted. Go back to the page and press the button there."
    raise Refused(USAGE)


def main() -> None:
    os.umask(0o027)
    try:
        print(obey(sys.argv[1:]))
    except Refused as refusal:
        sys.exit(str(refusal))
    except (OSError, ValueError, LookupError, subprocess.SubprocessError) as problem:
        sys.exit(f"Nothing was changed: {problem}")
