"""Pictures sent from a phone, for the programs in the terminals: they get their path."""

import contextlib
import os
import time

from vps_dashboard.terminal.processes import Account

FOLDER = "files"  # in the state directory: anyone may open a file there, and nobody may list them
KEPT_SECONDS = 7 * 24 * 3600
STARTS = {"jpg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n"}


def keep_picture(state_dir: str, account: Account, kind: str, data: bytes) -> str:
    if not data.startswith(STARTS[kind]):
        raise OSError("this is not a picture")
    path = f"{state_dir}/{FOLDER}/{os.urandom(8).hex()}.{kind}"
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
    try:
        with open(os.open(path, flags, 0o600), "wb") as file:
            file.write(data)
            os.fchown(file.fileno(), account.id, account.group)
    except OSError:
        with contextlib.suppress(OSError):
            os.unlink(path)
        raise
    return path


def remove_old_pictures(state_dir: str) -> None:
    limit = time.time() - KEPT_SECONDS
    with contextlib.suppress(OSError), os.scandir(f"{state_dir}/{FOLDER}") as entries:
        for entry in entries:
            if entry.stat(follow_symlinks=False).st_mtime < limit:
                os.unlink(entry.path)
