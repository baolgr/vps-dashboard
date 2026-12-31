"""The program that obeys the page. It runs as root, for one command, then stops.

systemd starts one for each connection of the site (`vps-dashboard-control.socket`), and gives it
the connection as file descriptor 3. It never trusts the site: see `docs/control.md`.
"""

import json
import os
import socket
import sys
from contextlib import nullcontext
from typing import Any

from vps_dashboard.control import passkeys
from vps_dashboard.control.record import alone, one_line, record
from vps_dashboard.control.registry import COMMANDS, QUESTIONS
from vps_dashboard.core.control import Answer, Nothing, Order, Question, Refused
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import encode

MAX_ORDER = 256 << 10
TIMEOUT = 10  # seconds, to receive the order: the site has it whole before it connects

BROKEN = "The VPS had a problem. Its journal says which one."

OWN_QUESTIONS = {
    "challenge": Question(Nothing, lambda args: passkeys.new_challenge()),
    "passkey.add": Question(passkeys.NewPasskey, passkeys.propose),
}


def answer(data: bytes) -> Answer:
    try:
        return Answer(ok=True, error=None, data=obey(data))
    except Refused as refusal:
        return Answer(ok=False, error=str(refusal), data=None)
    except Exception:
        sys.excepthook(*sys.exc_info())
        return Answer(ok=False, error=BROKEN, data=None)


def obey(data: bytes) -> Any:
    order = parse(data)
    if not matches(order, Order):
        raise Refused("This is not a command.")
    command = parse(order["command"])
    if not isinstance(command, dict) or command.keys() != {"name", "args"}:
        raise Refused("This is not a command.")
    name, args = str(command["name"]), command["args"]
    if question := OWN_QUESTIONS.get(name) or QUESTIONS.get(name):
        check(args, question.args)
        return question.run(args)
    if name not in COMMANDS:
        raise Refused("This command does not exist.")
    known = COMMANDS[name]
    check(args, known.args)
    print(one_line(f"{name}: {known.attempt(args)}: asked"), file=sys.stderr)
    try:
        # What says if a face is needed must still be true when the command runs.
        with alone(known.changes, waits=False) if known.changes else nullcontext():
            if known.is_signed(args):
                passkeys.verify(order["command"], order["proof"])
            done = known.run(args)
    except Exception as problem:
        error = str(problem) if isinstance(problem, Refused) else BROKEN
        write_down(name, known.domain, known.attempt(args), known.domain, error)
        raise
    write_down(name, known.domain, done.title, done.link)
    return done.data


def parse(data: str | bytes) -> Any:
    try:
        return json.loads(data)
    except ValueError, RecursionError:
        raise Refused("This is not a command.") from None


def check(args: object, kind: Any) -> None:
    if not matches(args, kind):
        raise Refused("This command is not written as expected. Load the page again.")


def write_down(name: str, domain: str, title: str, link: str, error: str | None = None) -> None:
    """In the journal and in History. A full disk must not hide what the command did."""
    print(one_line(f"{name}: {title}{f': {error}' if error else ''}"), file=sys.stderr)
    try:
        record(domain, title, link, error)
    except OSError as problem:
        print(f"History cannot be written: {problem}", file=sys.stderr)


def receive(connection: socket.socket) -> bytes:
    """Until the site says that it has sent everything."""
    data = b""
    while piece := connection.recv(1 << 16):
        data += piece
        if len(data) > MAX_ORDER:
            break
    return data


def main() -> None:
    """File descriptor 3 is the connection given by systemd: sd_listen_fds(3)."""
    if os.environ.get("LISTEN_FDS") != "1":
        sys.exit("started without its systemd socket")
    os.umask(0o027)
    with socket.socket(fileno=3) as connection:
        os.set_inheritable(connection.fileno(), False)
        connection.settimeout(TIMEOUT)
        reply = encode(answer(receive(connection)))
        connection.sendall(reply)
