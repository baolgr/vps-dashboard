"""What a page and the program of the terminals say to each other, in JSON.

What is typed and what is printed do not go through JSON: these messages are binary. They start with
the number of the terminal (4 bytes); from the page, a fifth byte says who writes.
"""

from typing import Literal, TypedDict

TYPED, ANSWERED = 0, 1  # by the user, or by the engine of the page when a program asks it something


# From the page


class ShowPass(TypedDict):
    do: Literal["pass"]
    secret: str


class Replace(TypedDict):
    """After a cut, the page has another connection. What its older one still brings was given up,
    and perhaps sent again: it is not obeyed."""

    do: Literal["replace"]
    page: str  # drawn at random by the page


class Start(TypedDict):
    do: Literal["start"]
    ask: int  # a number that the answer repeats
    account: str
    folder: str  # "": the home of the account
    tmux: Literal["no", "new", "open"]
    name: str  # of the terminal, or of the new session; for "open", the id of the session
    columns: int
    rows: int


class Watch(TypedDict):
    do: Literal["watch"]
    id: int
    place: int  # what the page already has of it, -1 for nothing
    wanted: int  # bytes of the past at most
    columns: int
    rows: int


class Leave(TypedDict):
    do: Literal["leave"]
    id: int


class Resize(TypedDict):
    do: Literal["size"]
    id: int
    columns: int
    rows: int


class Drawn(TypedDict):
    """So that a slow page is never sent more than it can take."""

    do: Literal["drawn"]
    id: int
    place: int


type Reader = Literal["shell", "agent", "password", "anyone"]


class Write(TypedDict):
    """A whole text, for who was in front when it was written: nobody else may get it. The end of a
    message, or a password, would be a command for the shell that comes back."""

    do: Literal["write"]
    ask: int
    id: int
    text: str
    runs: bool  # then Enter
    to: Reader


class Rename(TypedDict):
    do: Literal["rename"]
    ask: int
    id: int | str  # a terminal, or a session of tmux
    name: str


class End(TypedDict):
    do: Literal["end"]
    ask: int
    id: int | str


class Listing(TypedDict):
    do: Literal["list"]


class Commands(TypedDict):
    """The commands typed before, for the suggestions."""

    do: Literal["past"]
    ask: int
    account: str


class Capture(TypedDict):
    """Everything that a session of tmux still knows: a page only sees its screen."""

    do: Literal["text"]
    ask: int
    id: str


class Picture(TypedDict):
    """The next binary message, for the terminal 0, is the picture."""

    do: Literal["picture"]
    ask: int
    account: str
    kind: Literal["jpg", "png"]


# From the program

type Typing = Literal[
    "shown",
    "hidden",  # a password
    "read",  # the program reads each key itself, and shows what it wants
]


class Inside(TypedDict):
    """What runs in a terminal or in the window of a session."""

    program: str
    process: int  # 0: unknown
    folder: str
    free: bool  # the shell waits for a command
    typing: Typing


class Shown(TypedDict):
    id: int
    name: str
    account: str
    since: int
    session: str | None  # the session of tmux that it shows
    inside: Inside


class SessionShown(TypedDict):
    """A session of tmux, whoever started it."""

    id: str  # account/socket/$number
    name: str
    account: str
    since: int
    windows: int
    pages: int  # how many terminals show it, here or over SSH
    inside: Inside  # its current window
    processes: list[int]  # what runs in each window


class Welcome(TypedDict):
    say: Literal["welcome"]
    until: int
    accounts: list[str]  # that a terminal can be opened for, the usual one first


class Locked(TypedDict):
    say: Literal["locked"]


class All(TypedDict):
    say: Literal["all"]
    terminals: list[Shown]
    sessions: list[SessionShown]
    asked: bool  # tmux has answered: there is no other session


class Change(TypedDict):
    say: Literal["change"]
    terminal: Shown


class Begin(TypedDict):
    """The bytes that follow start at this place."""

    say: Literal["begin"]
    id: int
    place: int
    live: int  # what comes before is the past: the engine must not answer to it
    fresh: bool  # the page clears its screen first
    modes: str  # and writes this
    columns: int
    rows: int


class Resized(TypedDict):
    """In its place among the bytes."""

    say: Literal["size"]
    id: int
    columns: int
    rows: int


class Ended(TypedDict):
    say: Literal["ended"]
    id: int


class Done(TypedDict):
    say: Literal["done"]
    ask: int
    id: int  # of the new terminal, or 0
    lines: list[str]


class Refusal(TypedDict):
    say: Literal["refused"]
    ask: int
    why: str


type Act = Replace | Start | Watch | Leave | Resize | Drawn | Rename | End
type Demand = Write | Listing | Commands | Capture | Picture
type Asked = ShowPass | Act | Demand
type Said = Welcome | Locked | All | Change | Begin | Resized | Ended | Done | Refusal

KINDS = {
    "pass": ShowPass,
    "replace": Replace,
    "start": Start,
    "watch": Watch,
    "leave": Leave,
    "size": Resize,
    "drawn": Drawn,
    "write": Write,
    "rename": Rename,
    "end": End,
    "list": Listing,
    "past": Commands,
    "text": Capture,
    "picture": Picture,
}
