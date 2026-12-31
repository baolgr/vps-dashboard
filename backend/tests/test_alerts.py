from pathlib import Path

import pytest

from tests.conftest import NOW
from vps_dashboard.core.alerts import (
    DAY,
    MAX_PAST,
    MAX_PER_SOURCE,
    Alert,
    AlertStore,
    Past,
    make_alert,
)
from vps_dashboard.core.feed import Feed, update_alerts
from vps_dashboard.core.settings import DEFAULT, Preferences
from vps_dashboard.core.summaries import View
from vps_dashboard.domains.agents.data import CLAUDE, CODEX
from vps_dashboard.domains.mistral.data import MISTRAL
from vps_dashboard.domains.server.data import SERVER

DOWN = make_alert(SERVER, "unit", "problem", "x is down", past="x was down")
ALL = {"server", "mistral", "claude"}


@pytest.fixture
def store(tmp_path: Path) -> AlertStore:
    return AlertStore(str(tmp_path))


def ended(store: AlertStore, now: int) -> list[tuple[str, int, int, str]]:
    return [(p["title"], p["started"], p["ended"], p["done"]) for p in store.past(now)]


def test_an_alert_starts_then_ends(store: AlertStore) -> None:
    (active,) = store.update([DOWN], ALL, NOW)
    assert (active["started"], active["seen"]) == (NOW, None)
    (active,) = store.update([DOWN], ALL, NOW + 60)
    assert active["started"] == NOW
    assert store.past(NOW + 60) == []

    assert store.update([], ALL, NOW + 360) == []
    assert ended(store, NOW + 360) == [("x was down", NOW, NOW + 360, "solved")]


def test_the_date_of_the_source_is_better_than_the_first_look(store: AlertStore) -> None:
    dated: Alert = {**DOWN, "since": NOW - 500}
    assert store.update([dated], ALL, NOW)[0]["started"] == NOW - 500


def test_a_silent_source_solves_nothing(store: AlertStore) -> None:
    store.update([DOWN], ALL, NOW)
    assert len(store.update([], ALL - {"server"}, NOW + 60)) == 1
    assert store.past(NOW + 60) == []


def test_seen_lasts_as_long_as_the_alert(store: AlertStore) -> None:
    store.update([DOWN], ALL, NOW)
    assert store.mark(DOWN["id"], True, NOW + 10)
    assert store.update([DOWN], ALL, NOW + 60)[0]["seen"] == NOW + 10
    assert store.mark(DOWN["id"], False, NOW + 70)
    assert store.update([DOWN], ALL, NOW + 80)[0]["seen"] is None

    store.mark(DOWN["id"], True, NOW + 90)
    store.update([], ALL, NOW + 100)
    assert not store.mark(DOWN["id"], True, NOW + 110)  # it is over
    assert store.update([DOWN], ALL, NOW + 120)[0]["seen"] is None  # it is another one


def test_a_service_that_fails_again_is_shown_again(store: AlertStore) -> None:
    store.update([{**DOWN, "since": NOW}], ALL, NOW)
    store.mark(DOWN["id"], True, NOW + 10)
    # It worked in between, but no pass saw it.
    assert store.update([{**DOWN, "since": NOW + 30}], ALL, NOW + 60)[0]["seen"] is None


def test_an_event_becomes_old_without_being_solved(store: AlertStore) -> None:
    failed = make_alert(SERVER, "job", "problem", "job failed", since=NOW, event=True)
    store.update([failed], ALL, NOW)
    store.update([], ALL, NOW + 3 * DAY + 60)
    assert ended(store, NOW + 3 * DAY + 60) == [("job failed", NOW, NOW + 3 * DAY, "")]


def test_a_review_is_dated_by_the_user(store: AlertStore) -> None:
    review = make_alert(
        MISTRAL, "task", "action", "Review: x", since=NOW, event=True, done="reviewed"
    )
    store.update([review], ALL, NOW)
    store.mark(review["id"], True, NOW + 7200)
    store.update([], ALL, NOW + 3 * DAY)
    assert ended(store, NOW + 3 * DAY) == [("Review: x", NOW, NOW + 7200, "reviewed")]


def test_the_past_is_kept_30_days_and_longer_for_the_server(store: AlertStore) -> None:
    waited = make_alert(CLAUDE, "a", "action", "a needs an answer")
    store.update([DOWN, waited], ALL, NOW)
    store.update([], ALL, NOW + 60)
    assert len(store.past(NOW + 29 * DAY)) == 2
    assert [item["domain"] for item in store.past(NOW + 31 * DAY)] == ["server"]


def test_the_file_of_the_past_does_not_grow_for_ever(store: AlertStore, tmp_path: Path) -> None:
    for i in range(0, 3 * MAX_PAST, 400):
        batch = [make_alert(SERVER, f"{i}-{n}", "problem", "x") for n in range(400)]
        store.update(batch, ALL, NOW + i)
        store.update([], ALL, NOW + i + 1)
    assert len((tmp_path / "past.jsonl").read_text().splitlines()) <= MAX_PAST * 1.1 + 400


def test_a_noisy_domain_does_not_erase_the_past_of_the_others(
    store: AlertStore, tmp_path: Path
) -> None:
    store.update([DOWN], ALL, NOW)
    for i in range(12):
        names = [f"{i}-{n}-{'x' * 250}" for n in range(400)]
        store.update([make_alert(CLAUDE, name, "action", "x") for name in names], ALL, NOW + i)
    store.update([], ALL, NOW + 60)
    past = store.past(NOW + 60)
    assert "x was down" in [item["title"] for item in past]
    assert len(past) == MAX_PAST + 1


def test_a_past_that_is_too_large_is_read_from_its_end(
    store: AlertStore, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("vps_dashboard.core.alerts.MAX_BYTES", 2000)
    for i in range(40):
        store.update([make_alert(SERVER, str(i), "problem", f"x{i}")], ALL, NOW + i)
    titles = [item["title"] for item in store.past(NOW + 60)]
    assert titles[0] == "x38" and 3 < len(titles) < 39
    assert (tmp_path / "past.jsonl").stat().st_size < 3000


def test_nothing_is_written_when_nothing_changes(store: AlertStore, tmp_path: Path) -> None:
    store.update([DOWN], ALL, NOW)
    before = (tmp_path / "active.json").stat().st_ino
    store.update([DOWN], ALL, NOW + 60)
    assert (tmp_path / "active.json").stat().st_ino == before


def test_damaged_files_are_not_trusted(store: AlertStore, tmp_path: Path) -> None:
    store.update([DOWN], ALL, NOW)
    store.update([], ALL, NOW + 60)
    with (tmp_path / "past.jsonl").open("a") as file:
        file.write('{"id": "cut"}\n{"id": ')
    assert len(store.past(NOW + 60)) == 1
    for text in ('{"x": ', "[]", '{"x": 1}'):
        (tmp_path / "active.json").write_text(text)
        assert store.update([], set(), NOW + 60) == []


def test_a_broken_rule_does_not_hide_the_others(
    store: AlertStore, capsys: pytest.CaptureFixture[str]
) -> None:
    def crash(data: object, now: int, settings: Preferences) -> list[Alert]:
        raise RuntimeError("bug")

    feeds = (Feed(CODEX, crash), Feed(SERVER, lambda *_: [DOWN]))
    views = {"codex": View("fresh", data={}), "server": View("fresh", data={})}
    assert [active["alert"] for active in update_alerts(feeds, views, store, NOW, DEFAULT)] == [
        DOWN
    ]
    assert "bug" in capsys.readouterr().err


def test_a_cut_line_does_not_spoil_the_next_one(store: AlertStore, tmp_path: Path) -> None:
    (tmp_path / "past.jsonl").write_text('{"id": "cut')
    store.update([DOWN], ALL, NOW)
    store.update([], ALL, NOW + 60)
    assert [item["title"] for item in store.past(NOW + 60)] == ["x was down"]


def test_a_full_disk_does_not_hide_the_alerts(
    store: AlertStore, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def refuse(*_: object) -> None:
        raise OSError(28, "No space left on device")

    with monkeypatch.context() as patch:
        patch.setattr("vps_dashboard.core.alerts.write_file", refuse)
        assert [active["alert"] for active in store.update([DOWN], ALL, NOW)] == [DOWN]
    assert "No space left" in capsys.readouterr().err
    # What could not be saved is found again as soon as there is room.
    store.update([DOWN], ALL, NOW)
    with monkeypatch.context() as patch:
        patch.setattr("vps_dashboard.core.alerts.write_file", refuse)
        assert store.update([], ALL, NOW + 60) == []
    store.update([], ALL, NOW + 120)
    assert len(store.past(NOW + 120)) == 1


def test_a_pass_cut_between_the_two_files_tells_the_end_once(
    store: AlertStore, tmp_path: Path
) -> None:
    store.update([DOWN], ALL, NOW)
    active = (tmp_path / "active.json").read_bytes()
    store.update([], ALL, NOW + 60)
    (tmp_path / "active.json").write_bytes(active)
    store.update([], ALL, NOW + 120)
    assert ended(store, NOW + 120) == [("x was down", NOW, NOW + 60, "solved")]


def test_a_clock_in_advance_does_not_prevent_seen(store: AlertStore) -> None:
    early = make_alert(SERVER, "x", "problem", "x", since=NOW + 300)
    store.update([early], ALL, NOW)
    assert store.mark("server:x", True, NOW + 10)
    ((active,),) = [store.update([early], ALL, NOW + 60)]
    assert active["seen"] is None  # the date of the alert is still ahead of it
    assert store.mark("server:x", True, NOW + 300)
    ((active,),) = [store.update([early], ALL, NOW + 360)]
    assert active["seen"] == NOW + 300


def test_a_noisy_source_does_not_take_the_place_of_the_others(store: AlertStore) -> None:
    noise = [make_alert(CODEX, str(i), "action", "x") for i in range(MAX_PER_SOURCE + 100)]
    feeds = (Feed(CODEX, lambda *_: noise), Feed(SERVER, lambda *_: [DOWN]))
    views = {"codex": View("fresh", data={}), "server": View("fresh", data={})}
    active = update_alerts(feeds, views, store, NOW, DEFAULT)
    assert len(active) == MAX_PER_SOURCE + 1
    assert active[-1]["alert"] == DOWN


def test_an_endless_name_is_not_kept(store: AlertStore) -> None:
    endless = make_alert(SERVER, "x" * 600_000, "problem", "x")
    assert [active["alert"] for active in store.update([endless, DOWN], ALL, NOW)] == [DOWN]


def test_half_a_character_is_replaced(store: AlertStore) -> None:
    store.update([make_alert(SERVER, "x", "problem", "cut \ud83d")], ALL, NOW)
    ((active,),) = [store.update([], set(), NOW)]
    assert active["alert"]["title"] == "cut ?"


def test_only_the_user_reviews(store: AlertStore) -> None:
    review = make_alert(MISTRAL, "x", "action", "Review: x", since=NOW, event=True, done="reviewed")
    store.update([review], ALL, NOW)
    store.update([], ALL, NOW + 60)  # the task left the list on its own
    assert [item["done"] for item in store.past(NOW + 60)] == [""]


def test_past_entries_have_their_page(store: AlertStore) -> None:
    store.update([make_alert(MISTRAL, "x", "action", "x", link="c0001")], ALL, NOW)
    store.update([], ALL, NOW + 1)
    expected: Past = {
        "id": "mistral:x",
        "domain": "mistral",
        "level": "action",
        "title": "x",
        "link": "mistral/c0001",
        "group": "",
        "started": NOW,
        "ended": NOW + 1,
        "done": "solved",
    }
    assert store.past(NOW + 1) == [expected]
