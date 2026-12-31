"""Check that a command was signed by the face or the finger of the owner.

The signature covers the exact text of the command and a number used once, so it is worth nothing
for another command, or a second time. https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion
"""

import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
from binascii import Error as BadBase64
from binascii import a2b_base64
from typing import Any, TypedDict

from vps_dashboard.control.record import alone, folder
from vps_dashboard.core.control import Challenge, Proof, Refused
from vps_dashboard.core.files import read_file, write_file
from vps_dashboard.core.shapes import matches
from vps_dashboard.core.summaries import encode

NUMBER_AGE = 3600  # a form can stay open for a while before its button is pressed
MAX_NUMBERS = 64
CODE_AGE = 900
MAX_WAITING = 8
CODE_LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ"  # none that looks like another one

# A public key on the curve P-256, as DER writes it: these bytes, then the two coordinates.
P256 = bytes.fromhex("3059301306072a8648ce3d020106082a8648ce3d03010703420004")
P256_LENGTH = 91

ID = re.compile(r"[A-Za-z0-9_-]{16,1400}", re.ASCII)
USER_PRESENT, USER_VERIFIED = 0x01, 0x04

NOT_YOURS = "This passkey is not accepted here. Set it up again."
NOT_SIGNED = "The signature is not valid. Nothing was done."
TOO_OLD = "This window was open for too long. Press the button again."


class Passkey(TypedDict):
    id: str
    key: str  # in base64url
    host: str  # the name of the site: a passkey only works there
    added: int


class Waiting(TypedDict):
    """Made on a device, not accepted yet."""

    id: str
    key: str
    code: str
    at: int


def passkeys() -> list[Passkey]:
    found: list[Passkey] = load("passkeys.json", list[Passkey])
    return found


def new_challenge() -> Challenge:
    now, number = int(time.time()), os.urandom(24).hex()
    with alone("numbers"):
        kept = [(name, at) for name, at in numbers().items() if now - at < NUMBER_AGE]
        save("numbers.json", dict([*kept[-MAX_NUMBERS + 1 :], (number, now)]))
    return Challenge(number=number, passkeys=[item["id"] for item in passkeys()])


def numbers() -> dict[str, int]:
    found: dict[str, int] = load("numbers.json", dict[str, int])
    return found


def verify(command: str, proof: Proof | None) -> None:
    """Refuse anything that the owner has not signed for this command, now."""
    if proof is None:
        raise Refused("This command needs your face or your finger.")
    passkey = next((item for item in passkeys() if item["id"] == proof["id"]), None)
    if passkey is None:
        raise Refused(NOT_YOURS)
    client, authenticator, signature = (
        decode(proof["client"]),
        decode(proof["authenticator"]),
        decode(proof["signature"]),
    )
    try:
        said: Any = json.loads(client)
    except ValueError:
        said = None
    if not isinstance(said, dict) or said.get("type") != "webauthn.get" or said.get("crossOrigin"):
        raise Refused(NOT_SIGNED)
    if said.get("origin") != f"https://{passkey['host']}":
        raise Refused(NOT_SIGNED)
    host = hashlib.sha256(passkey["host"].encode()).digest()
    if len(authenticator) < 37 or authenticator[:32] != host:
        raise Refused(NOT_SIGNED)
    if not authenticator[32] & USER_PRESENT or not authenticator[32] & USER_VERIFIED:
        raise Refused(NOT_SIGNED)
    use_number(command, decode(str(said.get("challenge"))))
    signed = authenticator + hashlib.sha256(client).digest()
    if not is_signature(decode(passkey["key"]), signature, signed):
        raise Refused(NOT_SIGNED)


def use_number(command: str, challenge: bytes) -> None:
    """The device signs the number and the command together. The number is forgotten at once."""
    now = int(time.time())
    with alone("numbers"):
        known = numbers()
        for number, at in known.items():
            if hashlib.sha256((number + command).encode()).digest() == challenge:
                del known[number]
                save("numbers.json", known)
                if now - at < NUMBER_AGE:
                    return
                break
    raise Refused(TOO_OLD)


def is_signature(key: bytes, signature: bytes, signed: bytes) -> bool:
    """https://docs.openssl.org/master/man1/openssl-dgst/"""
    with tempfile.TemporaryDirectory() as place:
        for name, data in (("key", key), ("signature", signature)):
            with open(f"{place}/{name}", "wb") as file:
                file.write(data)
        result = subprocess.run(  # noqa: S603
            [
                *("/usr/bin/openssl", "dgst", "-sha256", "-keyform", "DER"),
                *("-verify", f"{place}/key", "-signature", f"{place}/signature"),
            ],
            input=signed,
            capture_output=True,
            timeout=10,
        )
    return result.returncode == 0 and result.stdout.strip() == b"Verified OK"


# A new passkey


class NewPasskey(TypedDict):
    id: str
    key: str


def propose(args: NewPasskey) -> str:
    """Keep a passkey until the owner types its code in a terminal, with sudo."""
    key = decode(args["key"])
    if not ID.fullmatch(args["id"]) or len(key) != P256_LENGTH or not key.startswith(P256):
        raise Refused("This device cannot make the kind of passkey that is needed.")
    now = int(time.time())
    letters = [CODE_LETTERS[os.urandom(1)[0] % len(CODE_LETTERS)] for _ in range(8)]
    code = "".join(letters[:4]) + "-" + "".join(letters[4:])
    with alone("passkeys"):
        others = [item for item in waiting() if now - item["at"] < CODE_AGE]
        new = Waiting(id=args["id"], key=args["key"], code=code, at=now)
        save("waiting.json", [*others[-MAX_WAITING + 1 :], new])
    return code


def waiting() -> list[Waiting]:
    found: list[Waiting] = load("waiting.json", list[Waiting])
    return found


def accept(code: str, host: str) -> Passkey:
    """Called from a terminal only: see `terminal.py`."""
    now = int(time.time())
    code = code.strip().upper()
    with alone("passkeys"):
        known = waiting()
        found = next((item for item in known if item["code"] == code), None)
        if found is None or now - found["at"] >= CODE_AGE:
            raise Refused("No passkey waits for this code. A code is good for 15 minutes.")
        new = Passkey(id=found["id"], key=found["key"], host=host, added=now)
        save("passkeys.json", [*(item for item in passkeys() if item["id"] != new["id"]), new])
        save("waiting.json", [item for item in known if item is not found])
    return new


def remove(id: str) -> None:
    with alone("passkeys"):
        known = passkeys()
        kept = [item for item in known if item["id"] != id]
        if len(kept) == len(known):
            raise Refused("There is no passkey with this name.")
        save("passkeys.json", kept)


# Files


def load(name: str, kind: Any) -> Any:
    """A file that cannot be read accepts nothing, and says so in the journal."""
    try:
        value = json.loads(read_file(f"{folder()}/{name}"))
    except FileNotFoundError:
        return {} if name == "numbers.json" else []
    if not matches(value, kind):
        raise ValueError(f"{name} has an unexpected content")
    return value


def save(name: str, value: object) -> None:
    write_file(f"{folder()}/{name}", encode(value))
    os.chmod(f"{folder()}/{name}", 0o600)


def decode(text: str) -> bytes:
    """base64url, without its padding."""
    if not re.fullmatch(r"[A-Za-z0-9_-]*", text, re.ASCII):
        raise Refused(NOT_SIGNED)
    try:
        return a2b_base64(text.replace("-", "+").replace("_", "/") + "=" * (-len(text) % 4))
    except BadBase64:
        raise Refused(NOT_SIGNED) from None
