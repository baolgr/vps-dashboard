"""Run a program of the machine. Apart from `collector`: the import costs 6 ms at each pass."""

import subprocess
from collections.abc import Sequence

from vps_dashboard.core.collector import CollectorError


class CommandError(CollectorError):
    """The program answered that it could not do it."""

    def __init__(self, message: str, code: int) -> None:
        super().__init__(message)
        self.code = code


def output_of(
    command: Sequence[str], *, timeout: float, failure: str, env: dict[str, str] | None = None
) -> str:
    """Run a fixed program, without a shell. `failure` is what the page says when it fails."""
    try:
        result = subprocess.run(  # noqa: S603 (every caller gives a fixed program)
            command,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            check=True,
            timeout=timeout,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C.UTF-8", **(env or {})},
        )
    except subprocess.CalledProcessError as error:
        raise CommandError(failure, error.returncode) from error
    except (OSError, subprocess.SubprocessError) as error:
        raise CollectorError(failure) from error
    return result.stdout.decode(errors="replace")  # as it is: a patch may have CRLF lines
