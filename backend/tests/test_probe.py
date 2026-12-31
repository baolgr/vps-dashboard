"""The probe that tries the terminals at each installation, with the real site and real shells."""

import os
import pwd
import socket
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest

from tests.test_site import LOGIN, PHONE, Client
from tests.test_site import client as client
from tests.test_terminals import ME, Make
from tests.test_terminals import home as home
from tests.test_terminals import make as make
from vps_dashboard.site import app
from vps_dashboard.terminal import main, probe
from vps_dashboard.terminal.loop import READ


@pytest.fixture
def holder(make: Make, client: Client, monkeypatch: pytest.MonkeyPatch) -> Iterator[main.Holder]:
    """It runs beside the site, which hands it the connections."""
    monkeypatch.setattr(main, "CHECK_SECONDS", 0.05)
    holder = make()
    waiting: list[socket.socket] = []
    bell, ring = socket.socketpair()

    class Listener:
        def accept(self) -> tuple[socket.socket, None]:
            return waiting.pop(), None

    def connect(path: str, kind: socket.SocketKind) -> socket.socket:
        ours, its = socket.socketpair(socket.AF_UNIX, kind)
        waiting.append(its)
        ring.send(b"x")
        return ours

    def greet(events: int) -> None:
        if bell.recv(1) == b"x":
            holder.greet(Listener())  # type: ignore[arg-type]
        else:
            for page in list(holder.pages):
                holder.close(page)

    monkeypatch.setattr(app, "connect", connect)
    monkeypatch.setattr(holder, "restart", lambda: ring.send(b"r"), raising=False)
    holder.loop.watch(bell.fileno(), READ, greet)
    thread = threading.Thread(target=holder.run)
    thread.start()
    yield holder
    holder.stops = True
    ring.send(b"r")
    thread.join(5)
    holder.loop.forget(bell.fileno())
    bell.close()
    ring.close()


def test_the_probe_opens_terminals_and_closes_them(
    holder: main.Holder, client: Client, folders: Path, home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(probe, "PATIENCE", 10)
    monkeypatch.setattr(probe, "try_tmux", lambda page, account: iter(()))
    (home / ".bash_history").write_text("ls\nmake check\n")
    monkeypatch.setattr(probe, "Account", lambda name: holder.accounts[name])

    def open_page() -> probe.Page:
        return probe.Page(
            lambda: socket.create_connection(("127.0.0.1", client.port)), LOGIN, PHONE
        )

    state_dir, restart = str(folders / "state"), getattr(holder, "restart")  # noqa: B009
    checks = {
        name: (expected, found)
        for name, expected, found in probe.try_terminals(open_page, state_dir, [ME], 0, restart)
    }
    expected, found = checks.pop(f"the shell of {ME}")
    assert expected == f"{ME}, 30 100, {pwd.getpwuid(os.getuid()).pw_dir}, 0, session"
    # Here, no systemd: the home is another one, and nothing has opened a session.
    assert found.startswith(f"{ME}, 30 100, {home}, ")
    assert all(expected == found for expected, found in checks.values()), checks
    assert checks["the commands typed before"] == ("2", "2")
    assert len(checks) == 11 and not holder.terminals
    assert not list((folders / "state/files").iterdir())


def test_the_probe_says_what_did_not_come(holder: main.Holder, client: Client) -> None:
    page = probe.Page(lambda: socket.create_connection(("127.0.0.1", client.port)), LOGIN, PHONE)
    page.socket.settimeout(0.1)
    with pytest.raises(probe.Failed, match="no answer"):
        page.last("welcome")
    page.close()
