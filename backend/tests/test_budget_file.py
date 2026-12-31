"""The files of the budgets hold notes written by hand: a change must keep them, to the byte."""

import random
import tomllib
from typing import Any, cast

import pytest

from vps_dashboard.core.control import Refused
from vps_dashboard.domains.cluster.budget_file import PLACES, changed, new_file, read_settings
from vps_dashboard.domains.cluster.data import Settings

FILE = """\
# What agents may spend. "Quotes" and [brackets] in a note.
#   cap = 1 000 -> 2 000 GPU-h
name = "study"
description = "Example: 2 settings (A, B) # not a note"
cluster = "trilliumgpu"
expires = 2027-02-28   # the last day

[remote]
# Same area as before.
root = "/scratch/me/study"          # CHECK
snapshots = "snap"                  # snap/<sha7>, never modified
logs = "campaign-logs/study"
pull_roots = ["outputs", "campaign-logs"]
pull_suffixes = [
    ".csv",  # tables
    ".json",
    ".md",   # notes, "quoted" ]
]
max_pull_mb = 500
max_push_mb = 20

[slurm]
scripts = ["slurm/example/pack.sh", 'slurm/job.sh']
env_allowed = "^(APP_[A-Z0-9_]+|OTHER\\\\w+)$"
gpus_allowed = [1]
gpu_option = "--gpus-per-node=h100:{n}"
account = ""
extra_args = []
# Cells are split to 4 h.
max_time = "12:00:00"

[limits]
gpu_hours = 4000 # raised on 2026-12-20
max_active_jobs = 300
max_attempts_per_task = 3
max_submits_per_hour = 100"""


def settings(**changes: Any) -> Settings:
    return cast("Settings", {**read_settings(FILE), **changes})


def test_the_settings_of_a_file() -> None:
    found = settings()
    assert found["expires"] == "2027-02-28"
    assert found["pull_suffixes"] == [".csv", ".json", ".md"]
    assert found["env_allowed"] == r"^(APP_[A-Z0-9_]+|OTHER\w+)$"
    assert (found["account"], found["partition"]) == ("", "")


def test_only_the_changed_value_changes() -> None:
    text = changed(FILE, settings(), settings(gpu_hours=4500.5))
    assert text == FILE.replace("gpu_hours = 4000 #", "gpu_hours = 4500.5 #")
    text = changed(FILE, settings(), settings(expires="2027-03-01"))
    assert text == FILE.replace("2027-02-28 ", "2027-03-01 ")


def test_a_list_on_several_lines() -> None:
    text = changed(FILE, settings(), settings(pull_suffixes=[".csv"]))
    assert 'pull_suffixes = [".csv"]\nmax_pull_mb = 500' in text
    assert "# snap/<sha7>, never modified" in text


def test_a_setting_that_the_file_did_not_have() -> None:
    text = changed(FILE, settings(), settings(partition="compute", max_submits_per_hour=5))
    assert 'max_time = "12:00:00"\npartition = "compute"\n\n[limits]' in text
    assert text.endswith("max_submits_per_hour = 5")


def test_strange_texts_come_back_as_they_were() -> None:
    for text in ['a "b" \\ c', "tab\there", "é 漢 😀", "#[x]", "'''", "\x7f\x01", "line\nline"]:
        new = settings(description=text, extra_args=[text])
        assert read_settings(changed(FILE, settings(), new)) == new
        assert read_settings(new_file(new)) == new


def test_any_change_is_read_back() -> None:
    """Many changes at once, drawn at random: the file must say exactly the new settings."""
    draw = random.Random(3)  # noqa: S311
    values: dict[str, list[Any]] = {
        "description": ["", "x # y", "[limits]"],
        "expires": ["2027-01-01", "2028-02-29"],
        "root": ["/a", "/b/c"],
        "pull_roots": [[], ["a"], ["a", "b"]],
        "scripts": [["a.sh"], ["a.sh", "b/c.sh"]],
        "env_allowed": ["^$", "^A\\d+$", '^"$'],
        "gpus_allowed": [[1], [1, 4]],
        "account": ["", "def-x"],
        "partition": ["", "debug"],
        "gpu_hours": [1, 2.5, 100000.0],
        "max_active_jobs": [1, 77],
        "max_time": ["01:00:00", "90"],
    }
    text = FILE
    for _ in range(400):
        old = read_settings(text)
        picked = draw.sample(sorted(values), draw.randint(1, 5))
        new = cast("Settings", {**old, **{key: draw.choice(values[key]) for key in picked}})
        text = changed(text, old, new)
        assert read_settings(text) == new
    for note in ("# Same area as before.", "# raised on 2026-12-20", "# the last day", "# CHECK"):
        assert note in text


def test_an_unusual_file_is_not_touched() -> None:
    usual = tomllib.loads(FILE)
    for text in (
        FILE.replace("[limits]\ngpu_hours = 4000", "[limits]\n'gpu_hours' = 4000"),
        FILE.replace("[limits]\n", "").replace("gpu_hours", "limits.gpu_hours"),
        FILE.replace("[limits]", "['limits']"),
    ):
        try:
            assert tomllib.loads(text).keys() == usual.keys()
            old = read_settings(text)
        except ValueError, AssertionError:
            continue
        with pytest.raises(Refused, match="unusual"):
            changed(text, old, cast("Settings", {**old, "gpu_hours": 5}))


def test_a_new_file_has_every_setting() -> None:
    made = tomllib.loads(new_file(settings()))
    for table, key in PLACES.values():
        assert key in (made[table] if table else made)


def test_a_day_that_does_not_exist() -> None:
    for day in ("2027-02-30", "tomorrow", "20270228", ""):
        with pytest.raises(Refused, match="date"):
            new_file(settings(expires=day))
