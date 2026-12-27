"""``markers``: the shapes that tell series apart beside their colors, in
print and to readers who do not see the colors, in every express function
that draws its series' values as points or joins them with lines."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, TypeVar, cast

from .._data import listlike
from .._encoding import SYMBOLS, Channel, Encodings
from .._errors import ChartError, Role, shown
from .._guides import OrdinalScale
from ._common import Levels, by_level, fresh, host_option

#: What ``markers`` takes: ``True`` for shapes in turn, one shape for every
#: point, a list of the levels' shapes, or a dict of them by level.
Markers = bool | str | Sequence[str] | Mapping[Any, str] | None

_Options = TypeVar("_Options", bound=Mapping[str, Any])

#: The shapes levels take in turn: those a symbol column's values do (spec/symbols.ts).
_CYCLE = SYMBOLS[:8]

#: Matplotlib's marker codes Seaborn takes, as the point mark's shapes.
_CODES = {
    "o": "circle",
    "s": "square",
    "^": "triangle",
    "v": "triangle-down",
    "D": "diamond",
    "d": "diamond",
    "+": "cross",
    "P": "cross",
    "x": "x",
    "X": "x",
    "*": "star",
}


def _shape(marker: Any, role: Role) -> str:
    """A point's shape from a shape's name or Matplotlib's code for it."""
    if isinstance(marker, str) and (marker in SYMBOLS or marker in _CODES):
        return _CODES.get(marker, marker)
    raise role.error(
        f"expected a shape ({', '.join(SYMBOLS)}) or Matplotlib's code for one "
        f"({', '.join(repr(code) for code in _CODES)}); received {shown(marker)}"
    )


def marker_shapes(
    markers: Markers,
    function: str,
    column: str | None,
    levels: Levels | None,
    encode: Encodings | None = None,
) -> str | dict[Any, str] | None:
    """The shapes `function`'s points take: one for all, or one by each of
    the `levels` of `column` (the series'; both None without them); None
    without `markers`."""
    role = Role(function).field("markers")
    if markers is None:
        return None
    if encode is not None and encode.symbol is not None:
        raise ChartError(
            f"{function} encode: markers= sets the points' shapes, and so does encode.symbol; "
            "give one",
            path="encode",
        )
    if isinstance(markers, str):
        return _shape(markers, role)
    if markers is False or not (
        markers is True or isinstance(markers, Mapping) or listlike(markers)
    ):
        raise role.error(
            "expected True, a shape, a list of shapes, one per level of series, or a dict of "
            f"them by level; received {shown(markers)}"
        )
    if levels is None:
        if markers is True:
            return "circle"
        raise role.error(
            "gives each series a shape, and there are no series; give series, or one shape for "
            "every point"
        )
    # Every category's, used or not, as legends list a style's: a level keeps
    # its shape in any subset, as it keeps its color.
    every = levels.labels if levels.dictionary is None else levels.dictionary
    if markers is True:
        return {label: _CYCLE[i % len(_CYCLE)] for i, label in enumerate(every)}
    if isinstance(markers, Mapping):
        shapes = {key: _shape(shape, role.key(str(key))) for key, shape in markers.items()}
        given = by_level(shapes, levels.kind, every, role.label, "shape")
    else:
        if len(markers) != len(every):
            raise role.error(
                f"expected {len(every)} shapes, one per level of {column!r}; "
                f"received {len(markers)}"
            )
        given = [_shape(shape, role.index(i)) for i, shape in enumerate(markers)]
    return dict(zip(every, given, strict=True))


def drawn_as(
    shapes: str | Mapping[Any, str] | None, column: str | None, options: _Options
) -> tuple[Any, _Options]:
    """The points' ``symbol`` drawing `shapes`, those by level read from
    `column` through a scale of the chart's, and the chart's `options` with
    that scale."""
    # Circles are the point mark's own shape.
    if shapes is None or isinstance(shapes, str):
        return (None if shapes == "circle" else shapes), options
    held = host_option(options, "scales") or {}
    (name,) = fresh(["markers"], set(held))
    scales = {**(options.get("scales") or {}), name: OrdinalScale(map=shapes)}
    return Channel(field=column, scale=name), cast(_Options, {**options, "scales": scales})
