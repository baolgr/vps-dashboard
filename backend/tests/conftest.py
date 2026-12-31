from pathlib import Path

import pytest

NOW = 1_798_045_200  # 2026-12-23 17:00 UTC, noon in Toronto


@pytest.fixture
def folders(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The folders of the summaries and of the states, as systemd makes them."""
    for name in ("cluster", "mistral", "claude", "codex", "server"):
        (tmp_path / "run" / name).mkdir(parents=True)
        (tmp_path / "state" / name).mkdir(parents=True)
    (tmp_path / "state/alerts").mkdir()
    (tmp_path / "state/control").mkdir()
    monkeypatch.setenv("VPS_DASHBOARD_SUMMARIES_DIR", str(tmp_path / "run"))
    monkeypatch.setenv("VPS_DASHBOARD_STATE_DIR", str(tmp_path / "state"))
    return tmp_path
