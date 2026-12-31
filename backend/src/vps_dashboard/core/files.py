"""Files that other accounts write or read: replaced in one step, and never trusted when read."""

import os
import stat

MAX_BYTES = 1 << 20


def write_file(path: str, data: bytes) -> None:
    """A reader sees the old file or the new one, never a half of it."""
    temporary = f"{path}.tmp"
    with open(temporary, "wb") as file:
        file.write(data)
    os.replace(temporary, path)


def read_file(path: str, limit: int = MAX_BYTES) -> bytes:
    """A collector owns its files, and some of their accounts are less trusted than the site.

    A link, a pipe or an endless file in their place must not block the reader.
    """
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with open(descriptor, "rb", buffering=0) as file:
        status = os.fstat(descriptor)
        if not stat.S_ISREG(status.st_mode):
            raise OSError("not a regular file")
        if status.st_size > limit:
            raise OSError("the file is too large")
        return file.read(limit) or b""
