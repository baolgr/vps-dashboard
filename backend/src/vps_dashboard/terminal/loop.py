"""Wait for many things at once, in one thread. `asyncio` would cost 6 MB more."""

import contextlib
import heapq
import itertools
import select
import sys
import time
from collections.abc import Callable

READ, WRITE = select.POLLIN, select.POLLOUT
OVER = select.POLLHUP | select.POLLERR | select.POLLNVAL
REST_SECONDS = 5

type Call = Callable[[], None]


class Timer:
    """Something to do later, unless it is cancelled."""

    __slots__ = ("call",)

    def __init__(self, call: Call | None) -> None:
        self.call = call

    def cancel(self) -> None:
        self.call = None


class Loop:
    def __init__(self, clock: Callable[[], float] = time.monotonic, goes_on: bool = False) -> None:
        self.clock = clock
        self.goes_on = goes_on  # after a fault of ours: many terminals depend on this loop
        self.poll = select.poll()
        self.calls: dict[int, Callable[[int], None]] = {}
        self.timers: list[tuple[float, int, Timer]] = []
        self.order = itertools.count()

    def watch(self, descriptor: int, events: int, call: Callable[[int], None]) -> None:
        """Called again with other events, it replaces them."""
        self.poll.register(descriptor, events)
        self.calls[descriptor] = call

    def forget(self, descriptor: int) -> None:
        """Before the descriptor is closed: its number is soon used by another one."""
        if self.calls.pop(descriptor, None):
            with contextlib.suppress(KeyError):  # it rests
                self.poll.unregister(descriptor)

    def rest(self, descriptor: int, call: Callable[[int], None]) -> None:
        """After a fault: the same event would only fail again at once."""
        self.poll.unregister(descriptor)

        def again() -> None:
            if self.calls.get(descriptor) is call:
                self.poll.register(descriptor, READ)

        self.later(REST_SECONDS, again)

    def later(self, seconds: float, call: Call) -> Timer:
        timer = Timer(call)
        heapq.heappush(self.timers, (self.clock() + seconds, next(self.order), timer))
        return timer

    def turn(self, longest: float | None = None) -> None:
        """Wait for the next event, at most `longest` seconds, and do what it asks."""
        while self.timers and self.timers[0][2].call is None:
            heapq.heappop(self.timers)
        if self.timers:
            wait = max(0.0, self.timers[0][0] - self.clock())
            longest = wait if longest is None else min(longest, wait)
        # Rounded up: a timer that is almost due must not make the loop turn for nothing.
        ready = self.poll.poll(None if longest is None else int(longest * 1000) + 1)
        for descriptor, events in ready:
            if call := self.calls.get(descriptor):  # an earlier event may have closed it
                try:
                    call(events)
                except Exception:
                    if not self.goes_on:
                        raise
                    sys.excepthook(*sys.exc_info())
                    if self.calls.get(descriptor) is call:
                        self.rest(descriptor, call)
        now = self.clock()
        while self.timers and self.timers[0][0] <= now:
            _, _, timer = heapq.heappop(self.timers)
            if due := timer.call:
                timer.cancel()
                try:
                    due()
                except Exception:
                    if not self.goes_on:
                        raise
                    sys.excepthook(*sys.exc_info())
