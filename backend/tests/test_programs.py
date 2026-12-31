"""The two programs that systemd starts for the site: each really runs here, in its own process."""

import json
import os
import socket
import subprocess
import sys
from pathlib import Path

import pytest

from tests.conftest import NOW
from tests.test_server import backup_unit
from vps_dashboard import watch
from vps_dashboard.core.alerts import AlertStore
from vps_dashboard.core.collector import CollectorError
from vps_dashboard.core.command import output_of
from vps_dashboard.domains.server import collector


def test_the_watch_writes_the_past_even_when_nobody_looks(
    folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    failed = '[{"unit":"x.service","active":"failed"}]'

    def systemctl(command: str, *_: str) -> str:
        if command == "list-units":
            return failed
        unit = "Id=x.service\nResult=exit-code\nStateChangeTimestamp=@1798040000\n"
        return backup_unit(None) + ("\n" + unit if failed != "[]" else "")

    monkeypatch.setattr(collector, "systemctl", systemctl)
    monkeypatch.setattr(collector, "output_of", lambda *_, **__: "")
    watch.main()
    store = AlertStore(str(folders / "state/alerts"))
    active = json.loads((folders / "state/alerts/active.json").read_bytes())
    assert "server:unit:x.service" in active

    failed = "[]"
    watch.main()
    assert "x.service was down" in [item["title"] for item in store.past(NOW)]


def test_the_answer_of_a_program_is_kept_as_it_is() -> None:
    command = ["/usr/bin/printf", r"a\r\nb\377"]
    assert output_of(command, timeout=5, failure="x") == "a\r\nb\ufffd"


def test_the_watch_goes_on_when_this_machine_cannot_be_read(
    folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(*_: str) -> str:
        raise CollectorError("systemd does not answer")

    monkeypatch.setattr(collector, "systemctl", refuse)
    watch.main()
    assert json.loads((folders / "run/server/summary.json").read_bytes())["error"]


SITE = """
import os, sys
os.dup2(int(sys.argv[1]), 3)
from vps_dashboard.site import app
app.IDLE_SECONDS = 0.5
app.main()
"""


def start(folders: Path, listener: socket.socket, **changes: str) -> subprocess.Popen[bytes]:
    environment = {
        **os.environ,
        "VPS_DASHBOARD_STATIC_DIR": str(folders),
        "VPS_DASHBOARD_CONTROL": str(folders / "control.sock"),
        "VPS_DASHBOARD_TERMINAL": str(folders / "terminal.sock"),
        "VPS_DASHBOARD_OWNER_LOGIN": "me@example.com",
        "VPS_DASHBOARD_OWNER_ADDRESSES": "100.64.0.1",
        "LISTEN_FDS": "1",
        **changes,
    }
    number = listener.fileno()
    return subprocess.Popen(  # noqa: S603
        [sys.executable, "-c", SITE, str(number)],
        env=environment,
        pass_fds=[number],
        stderr=subprocess.PIPE,
    )


def test_the_site_answers_then_stops_alone(folders: Path) -> None:
    (folders / "index.html").write_text("<script><!--state--></script>")
    (folders / "assets").mkdir()
    with socket.create_server(("127.0.0.1", 0)) as listener:
        site = start(folders, listener)
        with socket.create_connection(listener.getsockname(), timeout=5) as connection:
            connection.sendall(
                b"GET / HTTP/1.1\r\nTailscale-User-Login: me@example.com\r\n"
                b"X-Forwarded-For: 100.64.0.1\r\n\r\n"
            )
            assert connection.recv(15) == b"HTTP/1.1 200 OK"
        _, errors = site.communicate(timeout=20)
        assert (site.returncode, errors) == (0, b"")


def test_the_site_needs_its_socket(folders: Path) -> None:
    with socket.create_server(("127.0.0.1", 0)) as listener:
        site = start(folders, listener, LISTEN_FDS="")
        _, errors = site.communicate(timeout=20)
    assert (site.returncode, errors) == (1, b"started without its systemd socket\n")
