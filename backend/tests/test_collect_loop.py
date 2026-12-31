"""The shell that starts the passes: `deploy/collect.sh`."""

import os
import signal
import stat
import subprocess
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[2] / "deploy/collect.sh"
PAUSE = 0.3

type Start = Callable[[str, float], subprocess.Popen[bytes]]


@pytest.fixture
def start(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Start]:
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    started = []

    def run(code: str, rest: float) -> subprocess.Popen[bytes]:
        (tmp_path / "one_pass.py").write_text(code)
        command = ["/usr/bin/bash", str(SCRIPT), "one_pass", str(tmp_path), str(PAUSE), str(rest)]
        started.append(subprocess.Popen(command, start_new_session=True))  # noqa: S603
        return started[-1]

    yield run
    for process in started:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
        process.wait()


def passes(folder: Path, count: int, seconds: float) -> list[float]:
    """The times of the passes, once there are `count` of them or when the time is over."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        times = [float(line) for line in read(folder).split()]
        if len(times) >= count:
            return times
        time.sleep(0.01)
    return [float(line) for line in read(folder).split()]


def read(folder: Path) -> str:
    log = folder / "log"
    return log.read_text() if log.exists() else ""


def test_the_site_can_ask_for_a_pass(tmp_path: Path, start: Start) -> None:
    code = f"import time\ndef main(): print(time.monotonic(), file=open('{tmp_path}/log', 'a'))"
    start(code, 60)
    assert len(passes(tmp_path, 1, 5)) == 1
    pipe = tmp_path / "wake"
    assert stat.filemode(pipe.stat().st_mode) == "prw--w----"

    pipe.write_text("\n\n\n")
    first, second = passes(tmp_path, 2, 5)
    assert second - first >= PAUSE
    # Three requests are answered by one pass, then nobody looks any more.
    assert len(passes(tmp_path, 3, 2.5 * PAUSE)) == 2


def test_a_pass_starts_by_itself_when_nobody_looks(tmp_path: Path, start: Start) -> None:
    code = f"import time\ndef main(): print(time.monotonic(), file=open('{tmp_path}/log', 'a'))"
    start(code, 0.1)
    assert len(passes(tmp_path, 3, 5)) >= 3


def test_a_pass_that_crashes_stops_the_service(start: Start) -> None:
    assert start("def main(): raise SystemExit(3)", 60).wait(5) == 1
