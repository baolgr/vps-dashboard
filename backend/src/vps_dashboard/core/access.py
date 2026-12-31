"""The passes that open the terminals: one per device, made after a face or a finger was seen.

The page keeps the secret of its pass, the server only its hash. The program of the commands writes
this file, the one of the terminals reads it. Nobody else can.
"""

import hashlib
import json
from typing import TypedDict

from vps_dashboard.core.files import read_file
from vps_dashboard.core.shapes import matches

PASSES = "control/passes.json"  # in the state directory


class Pass(TypedDict):
    hash: str
    device: str  # "iPhone": what the page says of itself, for the user only
    since: int
    until: int


def hash_of(secret: str) -> str:
    """The secret is long and drawn at random: nothing slower is needed."""
    return hashlib.sha256(secret.encode(errors="replace")).hexdigest()


def read_passes(state_dir: str, now: int) -> list[Pass]:
    """Those that are still good. A file that cannot be read opens nothing."""
    try:
        passes = json.loads(read_file(f"{state_dir}/{PASSES}"))
    except OSError, ValueError:
        return []
    if not matches(passes, list[Pass]):
        return []
    return [item for item in passes if item["until"] > now]
