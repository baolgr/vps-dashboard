"""The commands typed before, for the suggestions of the page."""

import os
import re
import stat

from vps_dashboard.terminal.processes import Account

READ = 128 << 10  # bytes, from the end
KEPT = 400
LONGEST = 500  # letters: a longer one is a script that was pasted
TIME = re.compile(r"#\d{9,}")


def read_past(account: Account) -> list[str]:
    """The latest first, each one once."""
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
    try:
        descriptor = os.open(f"{account.home}/.bash_history", flags)
    except OSError:
        return []
    with open(descriptor, "rb", buffering=0) as file:
        status = os.fstat(descriptor)
        if not stat.S_ISREG(status.st_mode) or status.st_uid != account.id:
            return []
        file.seek(max(0, status.st_size - READ))
        lines = (file.read(READ) or b"").decode(errors="replace").splitlines()
    if status.st_size > READ:
        del lines[:1]  # its start is missing
    found: dict[str, None] = {}
    for line in reversed(lines):
        line = line.strip()
        if line and len(line) <= LONGEST and not TIME.fullmatch(line):
            found.setdefault(line)
            if len(found) == KEPT:
                break
    return list(found)
