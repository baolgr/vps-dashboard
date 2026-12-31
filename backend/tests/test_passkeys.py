"""Face ID, with real signatures: a passkey made by openssl plays the iPhone."""

import base64
import hashlib
import json
import subprocess
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from vps_dashboard.control import passkeys
from vps_dashboard.core.control import Proof, Refused

HOST = "vps.tail.ts.net"
COMMAND = '{"name":"server.restart","args":{}}'
ID = "AAECAwQFBgcICQoLDA0ODw"


def text(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def openssl(*arguments: str, data: bytes = b"") -> bytes:
    command = ["/usr/bin/openssl", *arguments]
    return subprocess.run(command, input=data, capture_output=True, check=True).stdout  # noqa: S603


class Phone:
    def __init__(self, folder: Path) -> None:
        self.secret = str(folder / "secret.pem")
        openssl(
            *("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"),
            *("-out", self.secret),
        )
        self.key = openssl("pkey", "-in", self.secret, "-pubout", "-outform", "DER")

    def sign(self, command: str, number: str, **changes: Any) -> Proof:
        """What the browser gives: https://www.w3.org/TR/webauthn-3/#sctn-op-get-assertion"""
        said = {
            "type": "webauthn.get",
            "challenge": text(hashlib.sha256((number + command).encode()).digest()),
            "origin": f"https://{HOST}",
            "crossOrigin": False,
            **{key: value for key, value in changes.items() if key not in ("host", "flags")},
        }
        client = json.dumps(said).encode()
        host = hashlib.sha256(changes.get("host", HOST).encode()).digest()
        authenticator = host + bytes([changes.get("flags", 0x1D)]) + bytes(4)
        signed = authenticator + hashlib.sha256(client).digest()
        signature = openssl("dgst", "-sha256", "-sign", self.secret, data=signed)
        return Proof(
            id=ID, client=text(client), authenticator=text(authenticator), signature=text(signature)
        )


@pytest.fixture
def phone(folders: Path) -> Phone:
    phone = Phone(folders)
    code = passkeys.propose({"id": ID, "key": text(phone.key)})
    passkeys.accept(code, HOST)
    return phone


def number() -> str:
    return passkeys.new_challenge()["number"]


def test_a_signed_command_is_accepted_once(phone: Phone) -> None:
    proof = phone.sign(COMMAND, number())
    passkeys.verify(COMMAND, proof)
    with pytest.raises(Refused, match="too long"):
        passkeys.verify(COMMAND, proof)


def test_a_command_without_a_signature(phone: Phone) -> None:
    with pytest.raises(Refused, match="your face"):
        passkeys.verify(COMMAND, None)


def test_the_signature_is_only_good_for_its_command(phone: Phone) -> None:
    proof = phone.sign(COMMAND, number())
    with pytest.raises(Refused):
        passkeys.verify(COMMAND.replace("restart", "reboots"), proof)


@pytest.mark.parametrize(
    "changes",
    [
        {"type": "webauthn.create"},
        {"origin": "https://other.ts.net"},
        {"origin": f"http://{HOST}"},
        {"crossOrigin": True},
        {"host": "other.ts.net"},
        {"flags": 0x01},  # someone was there, but neither the face nor the finger was checked
        {"flags": 0x04},
        {"challenge": text(b"x" * 32)},
    ],
)
def test_a_signature_made_for_something_else(phone: Phone, changes: dict[str, Any]) -> None:
    with pytest.raises(Refused):
        passkeys.verify(COMMAND, phone.sign(COMMAND, number(), **changes))


def test_a_signature_of_another_key(phone: Phone, folders: Path) -> None:
    (folders / "other").mkdir()
    with pytest.raises(Refused, match="not valid"):
        passkeys.verify(COMMAND, Phone(folders / "other").sign(COMMAND, number()))


@pytest.mark.parametrize("field", ["client", "authenticator", "signature"])
def test_a_proof_that_was_changed(phone: Phone, field: str) -> None:
    for value in ("", "é", "AAAA", "A" * 5, "====", "[]"):
        proof: Any = {**phone.sign(COMMAND, number()), field: value}
        with pytest.raises(Refused):
            passkeys.verify(COMMAND, proof)


def test_a_passkey_that_was_never_accepted(folders: Path) -> None:
    phone = Phone(folders)
    passkeys.propose({"id": ID, "key": text(phone.key)})
    assert passkeys.new_challenge()["passkeys"] == []
    with pytest.raises(Refused, match="not accepted"):
        passkeys.verify(COMMAND, phone.sign(COMMAND, number()))


def test_a_number_is_forgotten_after_an_hour(phone: Phone, monkeypatch: pytest.MonkeyPatch) -> None:
    proof = phone.sign(COMMAND, number())
    later = time.time() + passkeys.NUMBER_AGE + 1
    monkeypatch.setattr(time, "time", lambda: later)
    with pytest.raises(Refused, match="too long"):
        passkeys.verify(COMMAND, proof)


def test_many_open_windows_do_not_fill_the_disk(phone: Phone) -> None:
    first = number()
    for _ in range(passkeys.MAX_NUMBERS):
        last = number()
    assert len(passkeys.numbers()) == passkeys.MAX_NUMBERS
    passkeys.verify(COMMAND, phone.sign(COMMAND, last))
    with pytest.raises(Refused):
        passkeys.verify(COMMAND, phone.sign(COMMAND, first))


def test_only_the_right_code_accepts_a_passkey(
    folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = text(Phone(folders).key)
    code = passkeys.propose({"id": ID, "key": key})
    with pytest.raises(Refused, match="No passkey"):
        passkeys.accept("AAAA-AAAA", HOST)
    assert passkeys.accept(f" {code.lower()} ", HOST)["id"] == ID
    with pytest.raises(Refused, match="No passkey"):  # a code is used once
        passkeys.accept(code, HOST)

    code = passkeys.propose({"id": ID, "key": key})
    later = time.time() + passkeys.CODE_AGE
    monkeypatch.setattr(time, "time", lambda: later)
    with pytest.raises(Refused, match="15 minutes"):
        passkeys.accept(code, HOST)


def test_another_kind_of_key_is_refused(folders: Path) -> None:
    good = Phone(folders).key
    for id, key in (
        (ID, good[:-1]),
        (ID, b"\x00" + good[1:]),
        (ID, b""),
        ("../x", good),
        ("", good),
    ):
        with pytest.raises(Refused, match="cannot make"):
            passkeys.propose({"id": id, "key": text(key)})


def test_a_passkey_can_be_removed(phone: Phone) -> None:
    passkeys.remove(ID)
    with pytest.raises(Refused, match="not accepted"):
        passkeys.verify(COMMAND, phone.sign(COMMAND, number()))
    with pytest.raises(Refused, match="no passkey"):
        passkeys.remove(ID)


def test_a_damaged_file_accepts_nothing(phone: Phone, folders: Path) -> None:
    proof = phone.sign(COMMAND, number())
    damage: list[Callable[[Path], object]] = [
        lambda path: path.write_text("{"),
        lambda path: path.write_text("[1]"),
    ]
    for change in damage:
        change(folders / "state/control/passkeys.json")
        with pytest.raises(ValueError):
            passkeys.verify(COMMAND, proof)
