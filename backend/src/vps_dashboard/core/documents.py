"""Long texts (the log of a job, the result of a task), kept compressed on the disk.

They are stored as the browser wants them: the site sends the file as it is.
"""

import os
import re
import zlib

from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.summaries import Source, state_path

NAME = re.compile(r"[A-Za-z0-9_-]{1,64}", re.ASCII)

# Terminal colours, and the other control characters, which a page cannot show.
CONTROL = re.compile(
    r"\x1b(\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b\n]*(\x07|\x1b\\)?|.)?|[\x00-\x08\x0b-\x1f\x7f]"
)


def folder(source: Source) -> str:
    return state_path(source, "documents")


def path_of(source: Source, name: str) -> str:
    if not NAME.fullmatch(name):
        raise ValueError(f"not the name of a document: {name!r}")
    return f"{folder(source)}/{name}.gz"


def clean(text: str) -> str:
    """A progress bar writes its line again and again after a carriage return: keep the last one."""
    lines = (line.rstrip("\r").rpartition("\r")[2] for line in text.split("\n"))
    return CONTROL.sub("", "\n".join(lines))


def write_document(source: Source, name: str, text: str) -> None:
    os.makedirs(folder(source), mode=0o750, exist_ok=True)
    write_file(
        path_of(source, name), zlib.compress(text.encode(errors="replace"), level=9, wbits=31)
    )


def read_document(directory: str, source: str, name: str) -> bytes:
    """For the site: `source` and `name` come from the address, so both are checked."""
    if not NAME.fullmatch(source) or not NAME.fullmatch(name):
        raise FileNotFoundError(name)
    return read_file(f"{directory}/{source}/documents/{name}.gz", limit=4 << 20)


def documents(source: Source) -> dict[str, os.stat_result]:
    """The documents on the disk."""
    try:
        with os.scandir(folder(source)) as entries:
            return {
                entry.name.removesuffix(".gz"): entry.stat(follow_symlinks=False)
                for entry in entries
                if entry.name.endswith(".gz")
            }
    except FileNotFoundError:
        return {}


def touch_document(source: Source, name: str) -> None:
    """Remember that it was looked for again now, without anything newer."""
    os.utime(path_of(source, name))


def remove_document(source: Source, name: str) -> None:
    os.unlink(path_of(source, name))
