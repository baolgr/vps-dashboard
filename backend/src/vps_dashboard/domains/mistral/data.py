"""What the page knows about the tasks given to the models, and what they cost."""

from typing import Literal, TypedDict

from vps_dashboard.core.summaries import Source

# The project of the queue that stands for none: an empty folder, see `config/projects/` there.
NO_PROJECT = "no-project"

type TaskState = Literal["running", "waiting", "finished"]

type Outcome = Literal[
    "validated",  # passed the checks, waits for a human review
    "inconclusive",  # neither proven right nor wrong
    "rejected",
    "error",
    "stopped",  # by the user, or by the global freeze
]


class Result(TypedDict):
    """What the task gives back. The text itself is a document that has the name of the task."""

    kind: Literal["patch", "text"]
    files: int  # changed by a patch, else 0
    added: int
    removed: int
    words: int  # of a text, else 0


class Task(TypedDict):
    """What the user calls a task is a campaign for the service: one request, one identifier."""

    id: str
    title: str
    kind: str  # Code, Maths, Literature, or whatever comes next
    project: str
    state: TaskState
    outcome: Outcome | None  # None until it is finished
    note: str | None  # the verdict of the checks, in one sentence
    at: int  # the end, or the request while it is not finished
    seconds: int | None
    model: str | None
    requests: int | None
    cost: float | None  # in dollars, None when it is not known
    result: Result | None


class Month(TypedDict):
    month: str  # 2026-12
    spent: float  # in dollars


class MistralData(TypedDict):
    service_running: bool
    frozen: bool  # global stop: nothing new starts
    running: int
    waiting: int
    finished: int
    tasks: list[Task]  # the latest first: the counts above are complete, this list may be cut
    months: list[Month]  # the latest first


class Role(TypedDict):
    id: str
    model: str


class Offer(TypedDict):
    """What a new task may ask for."""

    projects: list[str]  # the one that stands for none comes first
    roles: list[Role]
    max_cents: int
    max_minutes: int


MISTRAL = Source(
    name="mistral",
    domain="mistral",
    label="Mistral",
    data=MistralData,
    max_age=420,
)

# The document that has every task, when there are more of them than in the summary.
ALL_TASKS = "tasks"
