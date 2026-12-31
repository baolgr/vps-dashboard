"""systemd keeps the terminals while this program restarts, so an update does not close them.

https://systemd.io/FILE_DESCRIPTOR_STORE/ and sd_notify(3).
"""

import os
import select
import socket


class Store:
    def __init__(self, path: str | None) -> None:
        self.path = path  # None: nobody keeps anything (a test, or a start by hand)

    def say(self, *lines: str, descriptors: tuple[int, ...] = ()) -> None:
        if not self.path:
            return
        with self.reach(self.path) as system:
            socket.send_fds(system, ["\n".join(lines).encode()], descriptors)

    def reach(self, path: str) -> socket.socket:
        system = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
        system.connect("\0" + path[1:] if path.startswith("@") else path)
        return system

    def keep(self, name: str, descriptor: int) -> None:
        self.say("FDSTORE=1", f"FDNAME={name}", descriptors=(descriptor,))

    def drop(self, name: str) -> None:
        self.say("FDSTOREREMOVE=1", f"FDNAME={name}")

    def wait(self) -> None:
        """Until systemd has read everything: it does not listen to a program that has ended."""
        if not self.path:
            return
        ours, its = os.pipe2(os.O_CLOEXEC)
        try:
            self.say("BARRIER=1", descriptors=(its,))
            os.close(its)
            its = -1
            poll = select.poll()
            poll.register(ours, 0)
            poll.poll(5000)
        finally:
            os.close(ours)
            if its >= 0:
                os.close(its)


def kept(environment: dict[str, str]) -> dict[str, list[int]]:
    """What systemd gives back, by name: sd_listen_fds_with_names(3). The first ones are 3, 4…"""
    count = int(environment.get("LISTEN_FDS", "0"))
    names = environment.get("LISTEN_FDNAMES", "").split(":")
    found: dict[str, list[int]] = {}
    for number in range(count):
        descriptor = 3 + number
        os.set_inheritable(descriptor, False)
        found.setdefault(names[number] if number < len(names) else "", []).append(descriptor)
    return found
