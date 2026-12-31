"""What a terminal has printed lately, so that a page finds it again as it was.

The bytes are kept as they came: the engine of the page draws them again. A place in them is counted
from the start of the terminal, so a page that lost its connection asks only for what it misses.
"""

import re
from typing import NamedTuple

KEPT = 1 << 20  # bytes, for each terminal
SLACK = 1 << 16  # more than that is cut in one go, not byte after byte
NEAR = 8 << 10  # how far to look for a line to start with

# What a program sets once and for all: `ESC [ ? 1049 h`, the keyboard of kitty, a full reset.
MODES = re.compile(rb"\x1b(?:\[\?([\d;]{1,60})([hl])|\[([<>=])([\d;]{0,12})u|(c)|\[(!)p)")
LONGEST_MODE = 70
# 2026 holds the drawing until its end: never set again.
PASSING = {2026}
MAX_MODES = 64  # there are about forty: whoever invents more loses the oldest ones


class Size(NamedTuple):
    columns: int
    rows: int


class Modes:
    """What the bytes before the first one kept have changed for good."""

    def __init__(self) -> None:
        self.private: dict[int, bool] = {}
        self.keyboard: list[int] = []

    def read(self, data: bytes) -> None:
        for private, way, sign, flags, reset, soft in MODES.findall(data):
            if reset or soft:
                self.private.clear()
                self.keyboard.clear()
            elif private:
                for number in map(int, filter(None, private.split(b";"))):
                    if number > 9999 or number in PASSING:
                        continue
                    self.private.pop(number, None)  # the last one goes last
                    self.private[number] = way == b"h"
                    if len(self.private) > MAX_MODES:
                        del self.private[next(iter(self.private))]
            else:
                self.read_keyboard(sign, int(flags.partition(b";")[0] or 0))

    def read_keyboard(self, sign: bytes, value: int) -> None:
        """https://sw.kovidgoyal.net/kitty/keyboard-protocol/#progressive-enhancement"""
        if sign == b">":
            self.keyboard = [*self.keyboard[-7:], value]
        elif sign == b"<":
            del self.keyboard[-max(1, value) :]
        elif self.keyboard:
            self.keyboard[-1] = value
        else:
            self.keyboard = [value]

    def copy(self) -> Modes:
        other = Modes()
        other.private, other.keyboard = dict(self.private), list(self.keyboard)
        return other

    def __str__(self) -> str:
        private = [f"\x1b[?{number}{'h' if on else 'l'}" for number, on in self.private.items()]
        return "".join([*private, *(f"\x1b[>{flags}u" for flags in self.keyboard)])


class Tape:
    def __init__(self, size: Size, kept: int = KEPT) -> None:
        self.kept = kept
        self.data = bytearray()
        self.start = 0  # the place of the first byte kept
        self.modes = Modes()
        self.sizes = [
            (0, size)
        ]  # from which place, in order; the first one is at `start` or before

    @property
    def end(self) -> int:
        return self.start + len(self.data)

    @property
    def size(self) -> Size:
        return self.sizes[-1][1]

    def write(self, data: bytes) -> None:
        self.data += data
        if len(self.data) > self.kept + SLACK:
            self.cut(self.line_near(self.end - self.kept))

    def resize(self, size: Size) -> None:
        if self.sizes[-1][0] == self.end:
            self.sizes.pop()
        if not self.sizes or self.sizes[-1][1] != size:
            self.sizes.append((self.end, size))

    def cut(self, place: int) -> None:
        dropped = place - self.start
        self.modes.read(bytes(self.data[: dropped + LONGEST_MODE])[: self.end_of_mode(dropped)])
        del self.data[:dropped]
        self.start = place
        while len(self.sizes) > 1 and self.sizes[1][0] <= place:
            self.sizes.pop(0)

    def end_of_mode(self, dropped: int) -> int:
        """A sequence that starts in what is dropped belongs to it, even if its end is kept."""
        for match in MODES.finditer(self.data, max(0, dropped - LONGEST_MODE)):
            if match.start() >= dropped:
                break
            dropped = max(dropped, match.end())
        return dropped

    def line_near(self, place: int) -> int:
        """The start of a line, a little further: never the middle of a letter or of a colour."""
        index = place - self.start
        if index <= 0:
            return self.start
        for mark, after in ((b"\n", 1), (b"\x1b", 0)):
            found = self.data.find(mark, index, index + NEAR)
            if found >= 0:
                return self.start + found + after
        return place

    def open(self, place: int, wanted: int) -> tuple[int, str]:
        """From where to show it to a page that has seen it up to `place`, or never (-1).

        With it, what the page must do first, when it starts in the middle.
        """
        if self.start <= place <= self.end:
            return place, ""
        begin = self.line_near(self.end - wanted) if wanted < len(self.data) else self.start
        modes = self.modes.copy()
        modes.read(bytes(self.data[: begin - self.start]))
        return begin, str(modes)

    def size_at(self, place: int) -> Size:
        """The one that was changed last, at this place or before."""
        return next((size for start, size in reversed(self.sizes) if start <= place), self.size)

    def read(self, place: int, limit: int) -> bytes:
        """What follows this place, up to the next change of size."""
        end = min(self.end, place + limit)
        for start, _ in self.sizes:
            if place < start < end:
                end = start
                break
        return bytes(self.data[place - self.start : end - self.start])
