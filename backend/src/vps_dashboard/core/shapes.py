"""Check that a decoded JSON value has the shape of a `TypedDict`.

The summaries come from other accounts: the site shows nothing that it has not checked. The checks
are built once per type, so that a request only runs them.
"""

from collections.abc import Callable
from functools import cache
from types import NoneType, UnionType
from typing import (
    Any,
    Literal,
    TypeAliasType,
    TypeGuard,
    cast,
    get_args,
    get_origin,
    get_type_hints,
    is_typeddict,
)

type Check = Callable[[Any], bool]


@cache
def check_for(kind: Any) -> Check:
    if kind is Any:
        return lambda value: True
    if isinstance(kind, TypeAliasType):
        return check_for(kind.__value__)
    if is_typeddict(kind):
        fields = {name: check_for(field) for name, field in get_type_hints(kind).items()}
        return lambda value: (
            type(value) is dict
            and value.keys() == fields.keys()
            and all(check(value[name]) for name, check in fields.items())
        )
    origin, arguments = get_origin(kind), get_args(kind)
    if origin is list:
        item = check_for(arguments[0])
        return lambda value: type(value) is list and all(map(item, value))
    if origin is dict:  # JSON only has text as keys
        entry = check_for(arguments[1])
        return lambda value: type(value) is dict and all(map(entry, value.values()))
    if origin is UnionType:
        choices = [check_for(argument) for argument in arguments]
        return lambda value: any(choice(value) for choice in choices)
    if origin is Literal:
        return lambda value: type(value) is str and value in arguments
    if kind is float:  # JSON writes 40.0 as 40 in some programs
        return lambda value: type(value) in (int, float) and abs(value) < 1e15
    if kind is int:
        return lambda value: type(value) is int and abs(value) < 1 << 53
    if kind in (str, bool, NoneType):
        return lambda value: type(value) is kind
    raise TypeError(f"no check for {kind!r}")


def matches[T](value: object, kind: type[T]) -> TypeGuard[T]:
    return check_for(cast("Any", kind))(value)
