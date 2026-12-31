"""What the page knows about the jobs, their budgets and the compute servers."""

from typing import Literal, TypedDict

from vps_dashboard.core.summaries import Source

# "failed": the last attempt of its task failed, and nothing starts it again on its own.
type JobState = Literal["failed", "running", "pending"]

# "expired": the session is closed, the user can open it again.
# "silent": the server does not answer, there is nothing to do but wait.
type HostState = Literal["ok", "expired", "silent"]


class Job(TypedDict):
    id: str
    name: str
    campaign: str
    host: str
    state: JobState
    attempt: int
    max_attempts: int | None
    gpus: int
    limit: int  # seconds
    at: int  # the end of a failed job, the start of a running one, else the submission
    ran: int | None  # seconds, once it is over
    exit_code: str | None
    note: str | None  # why it failed, or why it waits
    has_log: bool


class Campaign(TypedDict):
    """A budget of GPU hours. Every figure is in GPU hours."""

    name: str
    host: str
    budget: float
    used: float
    reserved: float
    expires_at: int


class Host(TypedDict):
    id: str
    name: str
    kind: str
    state: HostState
    since: int  # when this state was first seen
    lost_at: int | None  # when it stopped answering, whatever the reason since then
    login: str | None  # how to open the session again
    command: str | None


class Unread(TypedDict):
    """A campaign that cannot be read: what is shown of it is older."""

    name: str
    since: int


class ClusterData(TypedDict):
    running: int
    pending: int
    lost: int  # they ran or waited when their server or their campaign could still be read
    jobs: list[Job]  # the counts above are complete, this list may be cut
    campaigns: list[Campaign]
    hosts: list[Host]
    unread: list[Unread]


type PastState = Literal["completed", "failed", "cancelled", "running", "pending"]


class PastJob(TypedDict):
    """Any job ever sent through the gateway, even when its budget is deleted."""

    id: str
    name: str
    campaign: str
    host: str
    state: PastState
    note: str | None  # why it failed
    exit_code: str | None
    attempt: int
    gpus: int
    limit: int  # seconds
    sent: int
    ended: int | None
    ran: int  # seconds


class Settings(TypedDict):
    """Everything that the file of a budget says: what the agents may do on a compute server."""

    name: str
    host: str
    expires: str  # 2026-12-31, included
    description: str
    gpu_hours: float
    max_active_jobs: int
    max_attempts_per_task: int
    max_submits_per_hour: int
    max_time: str  # of one job, 06:00:00
    gpus_allowed: list[int]
    scripts: list[str]
    env_allowed: str
    gpu_option: str
    account: str
    partition: str
    extra_args: list[str]
    root: str
    snapshots: str
    logs: str
    pull_roots: list[str]
    pull_suffixes: list[str]
    max_pull_mb: int
    max_push_mb: int


class HostName(TypedDict):
    id: str
    name: str


class Budgets(TypedDict):
    hosts: list[HostName]  # those that the gateway knows
    settings: list[Settings]
    deleted: list[Settings]  # their names stay taken, their settings can be copied


class Check(TypedDict):
    """What is wrong with the settings of a budget, before anything is written."""

    wrong: dict[str, str]  # one sentence for each setting that is refused
    refusal: str | None  # the words of the compute server, when they name no setting
    was_tried: bool  # False: the compute server is not connected, only the gateway has checked


# The document that has every job, the latest first.
ALL_JOBS = "jobs"

CLUSTER = Source(
    name="cluster",
    domain="cluster",
    label="Cluster",
    data=ClusterData,
    max_age=600,
)
