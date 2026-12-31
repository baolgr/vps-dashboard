"""Print the types of the page, made from those of the site: `make types`."""

from types import NoneType, UnionType
from typing import Any, Literal, TypeAliasType, get_args, get_origin, get_type_hints, is_typeddict

from vps_dashboard.control.access import Access, Unlocked
from vps_dashboard.core.control import Answer, Challenge, Order
from vps_dashboard.core.summaries import SourceState
from vps_dashboard.domains.agents.data import AgentData
from vps_dashboard.domains.cluster.data import Budgets, Check, ClusterData, PastJob
from vps_dashboard.domains.mistral.data import MistralData, Offer
from vps_dashboard.domains.server.data import ServerData
from vps_dashboard.domains.server.usage import Usage
from vps_dashboard.site.app import History, State
from vps_dashboard.terminal.messages import Asked, Said

ROOTS = (
    State,
    History,
    ClusterData,
    PastJob,
    Budgets,
    Check,
    MistralData,
    Offer,
    AgentData,
    ServerData,
    Usage,
    SourceState,
    Order,
    Answer,
    Challenge,
    Access,
    Unlocked,
    Asked,
    Said,
)

NAMES = {str: "string", int: "number", float: "number", bool: "boolean", NoneType: "null"}


class Printer:
    def __init__(self) -> None:
        self.done: dict[str, str] = {}
        self.kinds: dict[str, Any] = {}

    def name(self, kind: Any) -> str:
        if kind in NAMES:
            return NAMES[kind]
        if kind is Any:
            return "unknown"
        if (isinstance(kind, TypeAliasType) or is_typeddict(kind)) and (
            self.kinds.setdefault(kind.__name__, kind) is not kind
        ):
            raise TypeError(f"two types are named {kind.__name__}")
        if isinstance(kind, TypeAliasType):
            if kind.__name__ not in self.done:
                self.done[kind.__name__] = (
                    f"export type {kind.__name__} = {self.name(kind.__value__)};"
                )
            return kind.__name__
        if is_typeddict(kind):
            self.add(kind)
            return str(kind.__name__)
        origin, arguments = get_origin(kind), get_args(kind)
        if origin is list:
            item = self.name(arguments[0])
            return f"({item})[]" if " | " in item else f"{item}[]"
        if origin is dict:
            return f"Record<string, {self.name(arguments[1])}>"
        if origin is UnionType:
            return " | ".join(map(self.name, arguments))
        if origin is Literal:
            return " | ".join(f'"{value}"' for value in arguments)
        raise TypeError(f"no TypeScript for {kind!r}")

    def add(self, kind: Any) -> None:
        if kind.__name__ in self.done:
            return
        self.done[kind.__name__] = ""  # its place in the file, before the types that it uses
        fields = [f"  {name}: {self.name(field)};" for name, field in get_type_hints(kind).items()]
        self.done[kind.__name__] = "\n".join([f"export interface {kind.__name__} {{", *fields, "}"])


if __name__ == "__main__":
    printer = Printer()
    for root in ROOTS:
        printer.name(root)
    print("// Made by `make types` from the types of the backend. Do not edit.\n")
    print("\n\n".join(printer.done.values()))
