"""What the page may ask for, and what it is told back. See `docs/control.md`.

The site only carries these messages: the program that obeys checks everything again.
"""

import json
import os
import stat
from collections.abc import Callable
from typing import Any, NamedTuple, TypedDict

from vps_dashboard.core.files import read_file
from vps_dashboard.core.shapes import matches

ACTIONS = "control/actions.json"  # in the state directory


class Proof(TypedDict):
    """Face ID, by the passkey of a device: https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion"""

    id: str
    client: str  # clientDataJSON, authenticatorData and signature, in base64url
    authenticator: str
    signature: str


class Order(TypedDict):
    command: str  # {"name": …, "args": …}, exactly as the device signed it
    proof: Proof | None


class Answer(TypedDict):
    ok: bool
    error: str | None  # one sentence for the user
    data: Any


class Challenge(TypedDict):
    """What a device needs before it can sign."""

    number: str  # used once
    passkeys: list[str]  # none: this site has no passkey yet


class Action(TypedDict):
    """A command that was sent, for History."""

    at: int
    domain: str
    title: str
    link: str
    error: str | None  # why it was refused, or why it failed


class Refused(Exception):
    """Its message is one sentence for the user."""


class Nothing(TypedDict):
    """A command without any argument."""


class Done(NamedTuple):
    """What History says of a command that was obeyed."""

    title: str
    link: str
    data: Any = None  # a text: the page says it, when the command did not do all that was asked


class Command(NamedTuple):
    """Something that changes. A line of History says it, even when it was refused."""

    domain: str
    args: Any  # the TypedDict of its arguments
    run: Callable[[Any], Done]
    attempt: Callable[[Any], str]  # what History says when it was refused or when it failed
    is_signed: Callable[[Any], bool] = lambda args: False
    changes: str = ""  # two commands that change the same thing do not run together


class Question(NamedTuple):
    """What a form needs. Nothing changes."""

    args: Any
    run: Callable[[Any], Any]


def hurry(source: str) -> None:
    """The effect of a command must show at once: start a pass of this collector now.

    Its shell waits on these two pipes, one after the other: see `deploy/collect.sh`.
    """
    for name in ("silence", "wake"):
        path = f"{os.environ['VPS_DASHBOARD_SUMMARIES_DIR']}/{source}/{name}"
        try:
            pipe = os.open(path, os.O_WRONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
        except OSError:  # it does not run
            return
        try:
            # The folder belongs to a less trusted account: never write in anything else.
            if stat.S_ISFIFO(os.fstat(pipe).st_mode):
                os.write(pipe, b"\n")
        except OSError:  # it has not read the last ones yet
            pass
        finally:
            os.close(pipe)


def read_actions(state_dir: str) -> list[Action]:
    """The latest first."""
    try:
        actions = json.loads(read_file(f"{state_dir}/{ACTIONS}"))
    except OSError, ValueError:
        return []
    return actions if matches(actions, list[Action]) else []
