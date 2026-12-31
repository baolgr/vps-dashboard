"""Speak to hpc-campaignd, the only program of this server that reaches the compute servers.

Through its socket: `hpc-campaign list` has no JSON output.
"""

import json
import socket
from collections.abc import Mapping
from typing import Any

GATEWAY = "/run/hpc-campaignd/sock"
MAX_ANSWER_BYTES = 16 << 20

type Json = dict[str, Any]


class GatewayError(Exception):
    """The gateway refused, failed, or did not answer."""


class NoGateway(GatewayError):
    """The gateway itself does not answer."""


class SilentServer(GatewayError):
    """The compute server does not answer."""


class ExpiredSession(GatewayError):
    """The compute server asks the user to log in again."""


def talk(verb: str, arguments: Mapping[str, object], timeout: float) -> Json:
    """One question per connection: a line of JSON each way."""
    question = json.dumps({"verb": verb, "args": arguments}).encode() + b"\n"
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
            connection.settimeout(timeout)
            connection.connect(GATEWAY)
            connection.sendall(question)
            with connection.makefile("rb") as stream:
                line = stream.readline(MAX_ANSWER_BYTES)
        answer: Json = json.loads(line)
    except TimeoutError as error:
        raise SilentServer("no answer in time") from error
    except (OSError, ValueError) as error:
        raise NoGateway(f"no usable answer: {error!r}") from error
    if not answer.get("ok"):
        message = str(answer.get("error", "unknown error"))
        if "no master connection" in message:
            raise ExpiredSession(message)
        if "no answer in" in message:
            raise SilentServer(message)
        raise GatewayError(message)
    data: Json = answer["data"]
    return data
