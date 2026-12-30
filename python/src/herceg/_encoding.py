"""Encodings and annotation places: builders of the spec's channels, looks
by value, line continuity, coordinates, and labels, in Python's names.

As with the style builders, a dict of a builder's keyword names works
wherever the builder is taken (``{"field": "site"}`` for
``hg.Channel(field="site")``)."""

from __future__ import annotations

import datetime as _dt
import functools
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import KW_ONLY, dataclass, fields
from typing import Any, Literal, get_args

import numpy as np

from ._colors import is_color
from ._data import _time_ms, duration_ms, is_naive, listlike, time_text
from ._derive import Cap, Condition, Expr
from ._errors import (
    ChartError,
    Role,
    finite,
    is_finite,
    is_number,
    key_path,
    listed,
    located,
    placed,
    refuses,
    shown,
    tuplable,
    tupled,
    whole_number,
)
from ._guides import Format, IdentityScale, Room, format_spec, room_spec
from ._style import (
    StrokeStyle,
    TextStyle,
    _built,
    _camel,
    _checked,
    _choice,
    _flag,
    _fraction,
    _number,
    _spec,
    built_spec,
    choice_option,
    number_spec,
    set_only,
)

#: A point's shape: a symbol column's values take the first eight in turn; "x" is named only.
SymbolName = Literal[
    "circle", "square", "triangle", "diamond", "cross", "star", "wye", "triangle-down", "x"
]
SYMBOLS: tuple[str, ...] = get_args(SymbolName)

#: The calendar units a line breaks at the boundaries of, in the chart's time zone.
CalendarBreak = Literal["minute", "hour", "day", "week", "month", "quarter", "year"]
CALENDAR_UNITS: tuple[str, ...] = get_args(CalendarBreak)

Dash = Sequence[float] | Literal["-", "--", ":", "-."]


def dash_spec(value: Any, role: str) -> Any:
    """A dash as the spec takes it: a named dash or a pixel pattern."""
    if value is None:
        return None
    if isinstance(value, str) and value in ("-", "--", ":", "-."):
        return value
    if listlike(value):
        return [number_spec(step, f"{role}[{i}]") for i, step in enumerate(value)]
    raise ChartError(
        f'{role}: expected a pixel pattern such as [4, 2], or "-", "--", ":", or "-."; '
        f"received {shown(value)}"
    )


def _constant(value: Any, role: str) -> Any:
    """A channel's constant: text (colors, shapes, dashes), a number, or a pixel pattern."""
    if isinstance(value, str):
        return value
    if is_number(value) and not isinstance(value, bool):
        number = finite(value, role)
        if number is None:
            raise ChartError(f"{role}: expected a finite number; received {shown(value)}")
        return int(number) if number.is_integer() else number
    if isinstance(value, Sequence):
        return dash_spec(value, role)
    raise ChartError(
        f"{role}: expected a color, a shape, a number, or a dash; received {shown(value)}"
    )


@refuses
@dataclass
class Channel:
    """A value per row: a column's value read through a scale (``field``,
    with ``scale`` naming one of the chart's ``scales``: an
    ``hg.OrdinalScale`` for categories, an ``hg.ChannelScale`` for numbers;
    colors read ``"color"`` by default, symbols ``"symbol"``, dashes
    ``"dash"``; with ``scale=hg.IdentityScale()``, or the spec's
    ``{"type": "identity"}``, each value is the output itself, such as a
    column of colors), the
    series' names through a scale (``series=True`` with ``scale``: marks
    naming one scale share colors, legend entries, and dodged places by
    their series' names, as a line and the band around it do, whatever data
    each reads), or a constant ``value``. For a condition on each row, give
    ``hg.when(condition, then, otherwise)`` instead.

    A line's, area's, or bar's ``color`` may also be ``series_part``: for
    several value columns split by a ``series`` column (a series per pair of
    the two), the part of each series' pair its color follows, its value
    column (``"field"``: every series of revenue one color, of cost another)
    or its series value (``"series"``, as ``color=`` naming the series
    column does). A column named ``"field"`` is no part of it."""

    _: KW_ONLY
    field: str | None = None
    scale: str | IdentityScale | Mapping[str, str] | None = None
    value: Any = None
    series: bool | None = None
    series_part: Literal["field", "series"] | None = None

    def __post_init__(self) -> None:
        given = [
            name
            for name in ("field", "value", "series", "series_part")
            if getattr(self, name) is not None
        ]
        if len(given) != 1:
            raise ChartError(
                "Channel: give field, value, or series=True, one of them (or a color's series_part)"
            )
        if self.series_part is not None:
            _choice(self.series_part, ("field", "series"), "Channel series_part")
            if self.scale is not None:
                raise ChartError(
                    "Channel scale: series_part takes the chart's colors of its values; drop scale"
                )
        if self.field is not None and (not isinstance(self.field, str) or not self.field):
            raise ChartError(f"Channel field: expected a column name; received {shown(self.field)}")
        if self.series is not None and self.series is not True:
            raise ChartError(
                "Channel series: expected True, the series' names through a scale; "
                f"received {shown(self.series)}"
            )
        if self.series and self.scale is None:
            raise ChartError(
                "Channel series: names series through a scale; give scale, the name of one "
                "of the chart's scales"
            )
        if self.scale is not None:
            if self.value is not None:
                raise ChartError(
                    "Channel scale: maps a column's values or the series' names; give field "
                    "or series=True, or drop scale"
                )
            if isinstance(self.scale, Mapping):
                # The spec's form, as the chart's scales take it.
                if dict(self.scale) != {"type": "identity"}:
                    raise ChartError(
                        'Channel scale: an identity scale is {"type": "identity"}; give '
                        f"hg.IdentityScale(); received {shown(self.scale)}"
                    )
                self.scale = IdentityScale()
            if isinstance(self.scale, IdentityScale):
                if self.series:
                    raise ChartError(
                        "Channel scale: series' names are no outputs; name one of the chart's "
                        "scales for series=True"
                    )
            elif not isinstance(self.scale, str) or not self.scale:
                raise ChartError(
                    f"Channel scale: expected the name of one of the chart's scales, or "
                    f"hg.IdentityScale(); received {shown(self.scale)}"
                )

    def _spec(self) -> dict[str, Any]:
        if self.series_part is not None:
            return {"seriesPart": self.series_part}
        if self.series:
            return {"series": True, "scale": self.scale}
        if self.field is not None:
            scale = self.scale._spec() if isinstance(self.scale, IdentityScale) else self.scale
            return {"field": self.field, **({"scale": scale} if scale else {})}
        if isinstance(self.value, Cap):
            return {"value": self.value._spec()}
        return {"value": _constant(self.value, "Channel value")}


#: One channel: an ``hg.Channel`` (or a dict of its options), or ``hg.when(...)``.
OneChannel = Channel | Expr | Condition | Mapping[str, Any]

#: A channel option: a channel, or a list of channels tried in order (the
#: first giving a row an output wins).
ChannelOption = OneChannel | Sequence[OneChannel]


def output_problem(channel: str, value: Any) -> str | None:
    """Why ``value`` cannot be what ``channel`` (as the spec names it) draws,
    or None where it can, as the engine's ``outputProblem`` says."""
    if channel in ("color", "fill", "stroke"):
        return None if isinstance(value, str) and is_color(value) else "a CSS color"
    if channel == "symbol":
        return None if value in SYMBOLS else f"a shape: {', '.join(SYMBOLS)}"
    if channel == "dash":
        lengths = isinstance(value, list) and all(_at_least_zero(n) for n in value)
        return (
            None
            if lengths or value in ("-", "--", ":", "-.")
            else 'a dash: "-", "--", ":", "-.", or pixel lengths'
        )
    if channel in ("strokeWidth", "size"):
        if _at_least_zero(value):
            return None
        return "an area of 0 or more square pixels" if channel == "size" else "0 or more pixels"
    share = finite(value)
    return None if share is not None and 0 <= share <= 1 else "a number from 0 to 1"


def _at_least_zero(value: Any) -> bool:
    """Whether ``value`` is a finite number, 0 or more once a float."""
    number = finite(value)
    return number is not None and number >= 0


def channel_spec(value: Any, role: str, *, part: bool = False) -> Any:
    """A channel as the spec takes it; ``hg.when`` becomes a condition, and
    a list channels tried in order, none after one always giving an output
    (a constant, the series' names, a condition with ``otherwise``). Only
    an ``encode`` color (``part``) takes a part of the series' pairs."""
    if value is None:
        return None
    if listlike(value) and not isinstance(value, Mapping):
        entries = list(value)
        if not entries:
            raise ChartError(
                f"{role}: expected a channel, or channels tried in order; received an empty list"
            )
        if all(is_number(entry) and not isinstance(entry, bool) for entry in entries):
            raise ChartError(
                f"{role}: a list is channels tried in order; give a dash pattern as "
                f"hg.Channel(value={shown(entries)})"
            )
        out: list[Any] = []
        for i, entry in enumerate(entries):
            at = f"{role}[{i}]"
            if listlike(entry) and not isinstance(entry, (Mapping, str)):
                raise ChartError(
                    f"{at}: expected a channel; a list's entries are channels, so give them "
                    "in one list"
                )
            spec = (
                channel_spec(entry, at, part=part)
                if entry is not None
                else built_spec(None, Channel, at)
            )
            if isinstance(spec, Mapping) and "seriesPart" in spec:
                raise ChartError(
                    f"{at}: series_part colors every series of it, alone; give it as the "
                    "channel, not in a list"
                )
            if out and _always(out[-1]):
                raise ChartError(
                    f"{at}: the channel before it always gives an output (a constant, the "
                    "series' names, or a condition with otherwise); move it first, or drop it"
                )
            out.append(spec)
        return out
    if isinstance(value, Condition):
        json = value.to_json()
        for name in ("then", "otherwise"):
            if name in json and (isinstance(json[name], list) or json[name] is None):
                raise ChartError(
                    f"{role}: a condition's {name} is a constant, such as a color or a number; "
                    "for a column's values give hg.Channel(field=...)"
                )
        return {"condition": json}
    if isinstance(value, Expr):
        json = value.to_json()
        if not (isinstance(json, list) and len(json) == 4 and json[0] == "if"):
            raise ChartError(
                f"{role}: an expression gives a channel only as a condition; give "
                "hg.when(condition, then, otherwise), or hg.Channel(field=...) for a column"
            )
        _, when, then, otherwise = json
        for name, branch in (("then", then), ("otherwise", otherwise)):
            if isinstance(branch, list) or branch is None:
                raise ChartError(
                    f"{role}: a condition's {name} is a constant, such as a color or a number; "
                    "for a column's values give hg.Channel(field=...)"
                )
        return {"condition": {"when": when, "then": then, "otherwise": otherwise}}
    spec = built_spec(value, Channel, role)
    if not part and "seriesPart" in spec:
        raise ChartError(
            f"{role}: series_part colors the series of a line, area, or bar; give it as "
            "their encode color"
        )
    return spec


def _always(spec: Mapping[str, Any]) -> bool:
    """Whether a channel's spec gives every row an output."""
    condition = spec.get("condition")
    return (
        "value" in spec
        or "series" in spec
        or (isinstance(condition, Mapping) and "otherwise" in condition)
    )


@refuses
@dataclass
class Encodings:
    """A mark's channels, each an ``hg.Channel`` or ``hg.when(...)``, or a
    list of them tried in order, the first giving a row an output winning
    (a list splits no series; give ``series`` to keep them).
    ``color`` is the primary paint: a line's stroke, and a bar's or area's
    fill; ``fill`` and ``stroke`` set those paints themselves and win over
    it. Lines take color, stroke, dash, stroke_width, and opacity; bars
    color, fill, stroke, stroke_width, and opacity; areas and regions of
    rows color, fill, stroke, and opacity; points color, fill, symbol, size
    (an area in square pixels), opacity (their fill's), and a constant
    stroke and stroke_width."""

    _: KW_ONLY
    color: ChannelOption | None = None
    fill: ChannelOption | None = None
    stroke: ChannelOption | None = None
    dash: ChannelOption | None = None
    symbol: ChannelOption | None = None
    stroke_width: ChannelOption | None = None
    size: ChannelOption | None = None
    opacity: ChannelOption | None = None

    def __post_init__(self) -> None:
        self._spec()

    def _spec(self) -> dict[str, Any]:
        out = {}
        for f in fields(self):
            value = getattr(self, f.name)
            if value is not None:
                spec = channel_spec(value, f"Encodings {f.name}", part=f.name == "color")
                out[_camel(f.name)] = spec
        return out

    def _names(self) -> list[str]:
        return [f.name for f in fields(self) if getattr(self, f.name) is not None]


def encodings_spec(value: Any, takes: Sequence[str], role: str) -> Any:
    """A mark's ``encode``, refusing channels the mark does not draw."""
    if value is None:
        return None
    built: Encodings = _built(value, Encodings, f"{role} encode")
    for name in built._names():
        if name not in takes:
            raise ChartError(f"{role} encode: has no {name} channel; give {listed(takes)}")
    spec = placed(f"{role} encode", built._spec)
    color = spec.get("color")
    if isinstance(color, Mapping) and "seriesPart" in color and role not in _SERIES_MARKS:
        raise Role(f"{role} encode color", "color.series_part").error(
            "series_part colors the series of a line, area, or bar; give another color"
        )
    return spec


# The marks whose encode color may be a part of their series' pairs.
_SERIES_MARKS = ("line", "area", "bar")


@refuses
@dataclass
class MarkerStyle:
    """A point drawn at each observation of a line: its ``symbol``,
    ``radius`` in pixels (3 by default), and paint (the line's color by
    default)."""

    _: KW_ONLY
    symbol: SymbolName | None = None
    radius: float | None = None
    fill: str | None = None
    stroke: str | None = None
    stroke_width: float | None = None
    opacity: float | None = None

    def __post_init__(self) -> None:
        choice_option(self.symbol, SYMBOLS, "MarkerStyle symbol")
        if self.radius is not None:
            _number(self.radius, "MarkerStyle radius", positive=True)
        _checked(
            self,
            "MarkerStyle",
            colors=("fill", "stroke"),
            widths=("stroke_width",),
            fractions=("opacity",),
        )


@refuses
@dataclass(frozen=True)
class BandShare:
    """A width as a share, ``band`` (from 0 to 1), of the category band a
    mark stands in, the axis' padding between bands left out, up to ``max``
    pixels: it follows the chart's size, as a width in pixels does not."""

    band: float
    _: KW_ONLY
    max: float | None = None

    def __post_init__(self) -> None:
        _fraction(self.band, "BandShare band")
        _checked(self, "BandShare", widths=("max",))

    def _spec(self) -> dict[str, Any]:
        most = {} if self.max is None else {"max": float(self.max)}
        return {"band": float(self.band), **most}


def _is_share(value: Any) -> bool:
    """Whether a width is an ``hg.BandShare``, or a dict of its options."""
    return isinstance(value, BandShare) or (isinstance(value, Mapping) and "band" in value)


@refuses
@dataclass(frozen=True)
class Dot(Cap):
    """A dot about a segment's end, ``radius`` pixels (3 by default)."""

    radius: float | None = None

    def __post_init__(self) -> None:
        _checked(self, "Dot", widths=("radius",))

    def _spec(self) -> dict[str, Any]:
        return {"dot": {} if self.radius is None else {"radius": float(self.radius)}}


@refuses
@dataclass(frozen=True)
class Arrow(Cap):
    """An arrowhead at a segment's end, its tip at the end: ``length``
    pixels along the segment (10 by default) and ``width`` pixels across its
    base (8), or an ``hg.BandShare`` of the band. A segment shorter than its
    head draws the head alone, its base at the other end; two heads longer
    than the segment together each take half of it; a segment of no length
    draws no arrowhead."""

    _: KW_ONLY
    length: float | None = None
    width: float | BandShare | Mapping[str, float] | None = None

    def __post_init__(self) -> None:
        self._spec()

    def _spec(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        if self.length is not None:
            out["length"] = number_spec(self.length, "Arrow length")
        if _is_share(self.width):
            out["width"] = built_spec(self.width, BandShare, "Arrow width")
        elif self.width is not None:
            out["width"] = number_spec(self.width, "Arrow width")
        return {"arrow": out}


#: What a segment draws at one end.
SegmentCap = Literal["dot", "arrow"] | Dot | Arrow


@refuses
@dataclass(frozen=True)
class Caps:
    """What a segment draws at its ``start`` and ``end`` (the spec's
    ``from`` and ``to``): ``"dot"`` or ``"arrow"`` at their default sizes,
    an ``hg.Dot``, or an ``hg.Arrow``; nothing by default. A channel gives
    each row its own, and none where it gives no output:
    ``hg.when(hg.col("open") == 1, hg.Arrow(length=12))``, an ``hg.Channel``
    of a category column through an ``hg.OrdinalScale`` mapping to
    ``"dot"`` and ``"arrow"`` (or an ``hg.IdentityScale()`` for a column of
    those names), or a list of them tried in order."""

    _: KW_ONLY
    start: SegmentCap | ChannelOption | None = None
    end: SegmentCap | ChannelOption | None = None

    def __post_init__(self) -> None:
        self._spec()

    def _spec(self) -> dict[str, Any]:
        return {
            end: _cap_option(cap, f"Caps {name}")
            for name, end in (("start", "from"), ("end", "to"))
            if (cap := getattr(self, name)) is not None
        }


def _cap_option(value: Any, role: str) -> Any:
    """What one end draws as the spec takes it: a cap, or a channel giving each row's."""
    if isinstance(value, str) or not (
        isinstance(value, (Channel, Expr, Condition, Mapping)) or listlike(value)
    ):
        return _cap(value, role)
    spec = channel_spec(value, role)
    for i, entry in enumerate(spec if isinstance(spec, list) else [spec]):
        at = f"{role}[{i}]" if isinstance(spec, list) else role
        if "series" in entry:
            raise ChartError(
                f"{at}: each row has a cap of its own; give a field, a value, or a condition"
            )
        if "field" in entry and "scale" not in entry:
            raise ChartError(
                f"{at} scale: required, as a column gives a cap through a scale; name an "
                'hg.OrdinalScale mapping to "dot" and "arrow", or give hg.IdentityScale() '
                "for a column of those names"
            )
        outputs = entry.get("condition", entry)
        for name in ("value", "then", "otherwise"):
            if name in outputs and not isinstance(outputs[name], dict):
                _cap(outputs[name], f"{at} {name}")
    return spec


def _cap(value: Any, role: str) -> Any:
    """A cap as the spec takes it."""
    if isinstance(value, Cap):
        return value._spec()
    if isinstance(value, str) and value in ("dot", "arrow"):
        return value
    raise ChartError(
        f'{role}: expected "dot", "arrow", an hg.Dot, or an hg.Arrow; received {shown(value)}'
    )


#: A width of a segment's: pixels, a share of its band, or a channel giving each row's pixels.
SegmentWidthOption = float | BandShare | ChannelOption


def segment_width_spec(value: Any, role: str) -> Any:
    """A segment's width at one end as the spec takes it: pixels, a share of
    its band, or a channel of each row's own (not the series' names)."""
    if _is_share(value):
        return built_spec(value, BandShare, role)
    if is_number(value) and not isinstance(value, bool):
        return number_spec(value, role)
    channel = isinstance(value, (Channel, Expr, Condition, Mapping)) or listlike(value)
    if not channel or isinstance(value, str):
        raise ChartError(
            f"{role}: expected pixels, an hg.BandShare, or a channel (an hg.Channel or hg.when); "
            f"received {shown(value)}"
        )
    spec = channel_spec(value, role)
    for i, entry in enumerate(spec if isinstance(spec, list) else [spec]):
        if "series" in entry:
            at = f"{role}[{i}]" if isinstance(spec, list) else role
            raise ChartError(
                f"{at}: each row has a width of its own; give a field, a value, or a condition"
            )
    return spec


@refuses
@dataclass(frozen=True)
class SegmentWidth:
    """A segment's width tapering linearly from ``start`` to ``end`` (the
    spec's ``from`` and ``to``), each pixels, an ``hg.BandShare`` of its
    band, or a channel giving each row's pixels (an ``hg.Channel`` through a
    channel scale, ``hg.when``, or a list of them tried in order). Where an
    end has an arrowhead, its width is the body's at the head's base."""

    _: KW_ONLY
    start: SegmentWidthOption
    end: SegmentWidthOption

    def _spec(self) -> dict[str, Any]:
        return {
            "from": segment_width_spec(self.start, "SegmentWidth start"),
            "to": segment_width_spec(self.end, "SegmentWidth end"),
        }


@refuses
@dataclass
class SeriesStyle:
    """How one series looks (for bars, one row): its paint, and its markers
    (lines)."""

    _: KW_ONLY
    stroke: str | None = None
    stroke_width: float | None = None
    dash: Dash | None = None
    opacity: float | None = None
    fill: str | None = None
    fill_opacity: float | None = None
    stroke_opacity: float | None = None
    marker: MarkerStyle | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        _checked(
            self,
            "SeriesStyle",
            colors=("stroke", "fill"),
            widths=("stroke_width",),
            fractions=("opacity", "fill_opacity", "stroke_opacity"),
        )
        self.dash = dash_spec(self.dash, "SeriesStyle dash")
        self.marker = _built(self.marker, MarkerStyle, "SeriesStyle marker")


@refuses
@dataclass
class StyleMap:
    """Looks by value: each series whose ``field`` (a column constant within
    the series) has a value ``map`` names takes that look. Without
    ``field``, series are named by where they come from: the ``series``
    column's value, or the value column of wide data (``y=["mean",
    "p95"]``). Bars read each row's value."""

    _: KW_ONLY
    map: Mapping[str, SeriesStyle | Mapping[str, Any]]
    field: str | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.map, Mapping):
            raise ChartError(
                f'StyleMap map: expected a dict of looks by value, such as {{"Average": '
                f'hg.SeriesStyle(dash="--")}}; received {shown(self.map)}'
            )
        # Keys are values of the data, kept whole in paths (map["North South"]).
        self.map = {
            str(key): located(
                key_path("map", str(key)),
                functools.partial(_built, style, SeriesStyle, f"StyleMap map[{key!r}]"),
            )
            for key, style in self.map.items()
        }
        if self.field is not None and not isinstance(self.field, str):
            raise ChartError(
                f"StyleMap field: expected a column name; received {shown(self.field)}"
            )


@refuses
@dataclass
class MarkStyle:
    """How a mark's parts look: looks by value (``by``) and its markers
    (lines). The mark's body takes its own options (``stroke``, ``fill``,
    ``stroke_width``, ...)."""

    _: KW_ONLY
    by: StyleMap | Mapping[str, Any] | None = None
    marker: MarkerStyle | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        self.by = _built(self.by, StyleMap, "MarkStyle by")
        self.marker = _built(self.marker, MarkerStyle, "MarkStyle marker")


def mark_style_spec(value: Any, parts: Sequence[str], role: str) -> Any:
    """A mark's ``style``, refusing parts the mark does not have (looks by
    value, ``by``, among them)."""
    if value is None:
        return None
    built: MarkStyle = _built(value, MarkStyle, f"{role} style")
    if built.by is not None and "by" not in parts:
        raise ChartError(f"{role} style by: draws one look, not looks by value; drop by")
    if built.marker is not None and "marker" not in parts:
        raise ChartError(f"{role} style: has no marker; give {listed(parts)}")
    return _spec(built)


@refuses
@dataclass(frozen=True)
class Duration:
    """An elapsed time, in milliseconds, seconds, minutes, and hours (which
    add up). A calendar unit, whose length changes with the calendar, is
    ``hg.Continuity(break_by=...)``'s instead."""

    _: KW_ONLY
    milliseconds: float = 0
    seconds: float = 0
    minutes: float = 0
    hours: float = 0

    def __post_init__(self) -> None:
        for name in ("milliseconds", "seconds", "minutes", "hours"):
            _number(getattr(self, name), f"Duration {name}")
        if self._milliseconds() <= 0:
            raise ChartError("Duration: expected a positive time; give milliseconds, ..., hours")

    def _milliseconds(self) -> float:
        return (
            self.milliseconds + 1000 * self.seconds + 60_000 * self.minutes + 3_600_000 * self.hours
        )


def gap_spec(value: Any, role: str, *, positive: bool = True, other: str = "") -> Any:
    """A distance along an axis: a number in its units, or an elapsed time
    (positive, or with `positive` false at least 0); `other` is what else
    to give for a duration of no fixed length."""
    if isinstance(value, Duration):
        return {"milliseconds": value._milliseconds()}
    if isinstance(value, _dt.timedelta):
        milliseconds: float = value / _dt.timedelta(milliseconds=1)
    elif isinstance(value, np.timedelta64):
        if np.isnat(value):
            raise ChartError(f"{role}: expected a duration; received NaT, no duration")
        fixed = duration_ms(value)
        if fixed is None:
            raise ChartError(
                f"{role}: {shown(value)} has no fixed length (months, years, or no "
                f"unit); give a fixed duration{other}"
            )
        milliseconds = fixed
    else:
        return number_spec(value, role, positive=positive)
    if milliseconds < 0 or (positive and milliseconds == 0):
        expected = "a positive duration" if positive else "a duration of at least 0"
        raise ChartError(f"{role}: expected {expected}; received {shown(value)}")
    return {"milliseconds": milliseconds}


@refuses
@dataclass
class Continuity:
    """Which neighboring observations a line or area connects, decided before
    it is drawn or reduced: never across a missing value, a row ``defined``
    rejects (an expression such as ``hg.col("quality") >= 0.8``), more than
    ``max_gap`` along its positions (a number in their units, or for times
    an ``hg.Duration`` or ``timedelta``), or the boundaries ``break_by``
    names: a calendar unit (``"day"``, in the chart's time zone; weeks
    start on the chart's ``week_start``, quarters in January) or
    ``hg.col(name)``, a change of a column's value."""

    _: KW_ONLY
    defined: Expr | None = None
    max_gap: float | Duration | _dt.timedelta | np.timedelta64 | None = None
    break_by: CalendarBreak | Expr | None = None

    def __post_init__(self) -> None:
        if self.defined is not None and not isinstance(self.defined, Expr):
            raise ChartError(
                "Continuity defined: expected an expression such as hg.col('quality') >= 0.8; "
                f"received {shown(self.defined)}"
            )
        if self.max_gap is not None:
            self._gap()
        self._break_spec()

    def _gap(self) -> Any:
        return gap_spec(self.max_gap, "Continuity max_gap", other=", or break_by the calendar unit")

    def _break_spec(self) -> Any:
        by = self.break_by
        if by is None or isinstance(by, str):
            choice_option(by, CALENDAR_UNITS, "Continuity break_by")
            return by
        json = by.to_json() if isinstance(by, Expr) else None
        if not (isinstance(json, list) and len(json) == 2 and json[0] == "field"):
            raise ChartError(
                f"Continuity break_by: expected a calendar unit ({listed(CALENDAR_UNITS)}) or "
                f"hg.col(name); received {shown(by)}"
            )
        return {"field": json[1]}

    def _spec(self) -> dict[str, Any]:
        spec = {
            "defined": self.defined.to_json() if self.defined is not None else None,
            "maxGap": self._gap() if self.max_gap is not None else None,
            "breakBy": self._break_spec(),
        }
        return set_only(spec)


def condition_spec(value: Any, role: str) -> Any:
    """A row condition (``where``) as the spec takes it."""
    if value is None:
        return None
    if not isinstance(value, Expr):
        raise ChartError(
            f"{role}: expected an expression such as hg.col('e') < hg.col('limit'); "
            f"received {shown(value)}"
        )
    return value.to_json()


# Coordinates -------------------------------------------------------------------

Frame = Literal["plot", "chart"]


def _offset(value: Any, role: str) -> Any:
    if value is None:
        return None
    offset = finite(value, f"{role} offset")
    if offset is None:
        raise ChartError(
            f"{role} offset: expected a finite number of pixels; received {shown(value)}"
        )
    return offset


def _share(value: Any, field: Any, role: str, expected: str) -> None:
    """Checks a coordinate's constant ``value`` or number ``field``, one of them."""
    if (value is None) == (field is None):
        raise ChartError(f"{role}: give a value or field, one of them")
    if field is not None and (not isinstance(field, str) or not field):
        raise ChartError(f"{role} field: expected a column name; received {shown(field)}")
    if value is not None and finite(value, f"{role} value") is None:
        raise ChartError(f"{role} value: expected {expected}; received {shown(value)}")


@refuses
@dataclass(frozen=True)
class Fraction:
    """A place a share of the plot (or with ``frame="chart"``, the chart)
    along an axis: 0 at its left or bottom, 1 at its right or top (shares
    beyond lie outside), then moved ``offset`` pixels (right for x, down for
    y). With ``field``, each row's share is a number column's value."""

    value: float | None = None
    _: KW_ONLY
    field: str | None = None
    frame: Frame | None = None
    offset: float | None = None

    def __post_init__(self) -> None:
        _share(self.value, self.field, "Fraction", "a number such as 0.03")
        choice_option(self.frame, ("plot", "chart"), "Fraction frame")
        _offset(self.offset, "Fraction")

    def _spec(self) -> dict[str, Any]:
        share = float(self.value) if self.field is None else {"field": self.field}  # type: ignore[arg-type]
        spec = {"fraction": share, "frame": self.frame}
        spec["offset"] = _offset(self.offset, "Fraction")
        return set_only(spec)


@refuses
@dataclass(frozen=True)
class Pixels:
    """A place ``value`` pixels from the plot's (or the chart's) left or top
    edge, down for y as on screens, then moved ``offset`` pixels; with
    ``field``, each row's pixels are a number column's value. Where a length
    is asked for (a scale's ``padding``, bars' ``width``), ``hg.Pixels(6)``
    is 6 pixels."""

    value: float | None = None
    _: KW_ONLY
    field: str | None = None
    frame: Frame | None = None
    offset: float | None = None

    def __post_init__(self) -> None:
        _share(self.value, self.field, "Pixels", "a number of pixels")
        choice_option(self.frame, ("plot", "chart"), "Pixels frame")
        _offset(self.offset, "Pixels")

    def _spec(self) -> dict[str, Any]:
        place = float(self.value) if self.field is None else {"field": self.field}  # type: ignore[arg-type]
        spec = {"px": place, "frame": self.frame}
        spec["offset"] = _offset(self.offset, "Pixels")
        return set_only(spec)


def length_spec(value: Any, role: str) -> Any:
    """A length in pixels as the spec takes it, ``{"px": n}``: from
    ``hg.Pixels(n)`` (a constant, with no frame or offset) or that dict."""
    if value is None:
        return None
    if isinstance(value, Mapping):
        if set(value) != {"px"}:
            raise ChartError(
                f'{role}: expected hg.Pixels(n) or {{"px": n}}; received {shown(value)}'
            )
        value = Pixels(value["px"])
    if not isinstance(value, Pixels):
        raise ChartError(f"{role}: expected hg.Pixels(n), a length; received {shown(value)}")
    if value.field is not None or value.frame is not None or value.offset is not None:
        raise ChartError(f"{role}: a length is pixels alone; drop field, frame, and offset")
    return {"px": number_spec(value.value, role)}


@refuses
@dataclass(frozen=True)
class DataPosition:
    """A value on an axis' scale (a number, a datetime, or a category's
    value), or with ``field`` each row's value of a column, then moved
    ``offset`` pixels. ``scale`` names the scale (``"x"``, ``"y"``,
    ``"y_right"``, the value axis of ``y_axes`` the mark is on, or a position
    scale of the chart's own ``scales``; the axis' own by default)."""

    value: Any = None
    _: KW_ONLY
    field: str | None = None
    scale: str | None = None
    offset: float | None = None

    def __post_init__(self) -> None:
        if (self.value is None) == (self.field is None):
            raise ChartError("DataPosition: give a value or field, one of them")
        if self.field is not None and (not isinstance(self.field, str) or not self.field):
            raise ChartError(
                f"DataPosition field: expected a column name; received {shown(self.field)}"
            )
        # A category's value, or a finite number or a datetime.
        if self.value is not None and not isinstance(self.value, str):
            instant(self.value, "DataPosition value")
        _offset(self.offset, "DataPosition")
        if self.scale is not None and (not isinstance(self.scale, str) or not self.scale):
            raise ChartError(
                f"DataPosition scale: expected a scale's name; received {shown(self.scale)}"
            )

    def _spec(self) -> dict[str, Any]:
        scale = {"y_right": "yRight"}.get(self.scale or "", self.scale)
        if self.field is not None:
            spec: dict[str, Any] = {"field": self.field}
        elif isinstance(self.value, str):
            spec = {"data": self.value}
        else:
            place = constant(self.value, "DataPosition value")
            spec = place if isinstance(place, dict) else {"data": place}
        spec["scale"] = scale
        spec["offset"] = _offset(self.offset, "DataPosition")
        return set_only(spec)


def instant(value: Any, role: str) -> float:
    """A finite number as itself, a datetime as epoch milliseconds."""
    if is_number(value) and not isinstance(value, bool):
        number = finite(value, role)
        if number is None:
            raise ChartError(f"{role}: expected a finite number; received {shown(value)}")
        return number
    try:
        ms = _time_ms(value)
    except TypeError:
        raise ChartError(
            f"{role}: expected a number or a datetime; received {shown(value)}"
        ) from None
    if not math.isfinite(ms):
        raise ChartError(f"{role}: expected a datetime; received {shown(value)}, no time")
    return ms


def constant(value: Any, role: str) -> Any:
    """A constant's place on an axis as the spec takes it: ``instant``, or a
    naive datetime as text, which the chart reads on its own clock."""
    at = instant(value, role)
    return {"data": time_text(at)} if is_naive(value) else at


def is_constant(place: Any) -> bool:
    """Whether a spec's place is a number or a time, not a category's or a field's."""
    if isinstance(place, dict):
        data = place.get("data")
        return len(place) == 1 and isinstance(data, str) and _DATED.match(data) is not None
    return isinstance(place, (int, float)) and not isinstance(place, bool)


_DATED = re.compile(r"\d{4}-\d\d-\d\d")

#: Where a place on an item's box is along an axis: its start (left or top), center, or end.
ItemAt = Literal["start", "center", "end"]
_ITEM_AT: tuple[str, ...] = get_args(ItemAt)

#: A point of a box: a corner, the middle of an edge, or its center.
BoxAnchor = Literal[
    "top-left",
    "top",
    "top-right",
    "left",
    "center",
    "right",
    "bottom-left",
    "bottom",
    "bottom-right",
]
_BOX_ANCHORS: tuple[str, ...] = get_args(BoxAnchor)


def item_names(mark: Any, item: Any, role: str) -> list[Any]:
    """A layout item's names from the top as the spec takes them: a name, or
    ``hg.col(column)``, each row's value of a category column, as
    ``{"field": column}``. One name is a list of one; a tree's "All" has none."""
    if not isinstance(mark, str) or not mark:
        raise ChartError(f"{role} mark: expected a layout mark's id; received {shown(mark)}")
    names = [item] if isinstance(item, (str, Expr)) else item
    if not listlike(names):
        raise ChartError(
            f"{role} item: expected an item's names from the top, each a name or "
            f"hg.col(column); received {shown(item)}"
        )
    out: list[Any] = []
    for k, name in enumerate(names):
        json = name.to_json() if isinstance(name, Expr) else None
        if isinstance(name, str):
            out.append(name)
        elif isinstance(json, list) and len(json) == 2 and json[0] == "field":
            out.append({"field": json[1]})
        else:
            raise ChartError(
                f"{role} item[{k}]: expected a name, or hg.col(column) for each row's; "
                f"received {shown(name)}"
            )
    return out


def item_fields(value: Any) -> list[str]:
    """The columns an item place's names read (``hg.col``), if any."""
    if not isinstance(value, (ItemCoordinate, ItemAnchor)):
        return []
    names = item_names(value.mark, value.item, type(value).__name__)
    return [name["field"] for name in names if isinstance(name, dict)]


@refuses
@dataclass(frozen=True)
class ItemCoordinate:
    """A place along an axis on an item a layout mark draws (a pie's slice,
    a funnel's stage, a treemap's, sunburst's, or tree's node): the ``start`` of its
    box (its left, or its top; the default), its ``center``, or its ``end``,
    then moved ``offset`` pixels (right for x, down for y). ``mark`` is the
    layout mark's id, and ``item`` the item's names from the top
    (``["Auburn, AL", "Almond lovers"]``; ``[]`` for a tree's "All"), each a
    name or ``hg.col(column)`` for each row's value of a category column. Text,
    rules, and regions placed so draw beside the layout mark in its panel,
    in the frame it draws, and leave out rows whose item it does not draw."""

    mark: str
    item: str | Expr | Sequence[str | Expr]
    _: KW_ONLY
    at: ItemAt | None = None
    offset: float | None = None

    def __post_init__(self) -> None:
        item_names(self.mark, self.item, "ItemCoordinate")
        choice_option(self.at, _ITEM_AT, "ItemCoordinate at")
        _offset(self.offset, "ItemCoordinate")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "item": {
                "mark": self.mark,
                "item": item_names(self.mark, self.item, "ItemCoordinate"),
            },
            "at": self.at,
            "offset": _offset(self.offset, "ItemCoordinate"),
        }
        return set_only(spec)


@refuses
@dataclass(frozen=True)
class ItemAnchor:
    """A point of a layout item's box that text follows (``text(from_=...)``):
    its ``mark``'s id, the item's names from the top as ``hg.ItemCoordinate``
    takes them, ``at`` a corner, the middle of an edge, or the center
    (``"top-left"``), and an ``offset`` of (right, down) pixels. The label's
    block is aligned to the point (its top left corner at ``"top-left"``)
    unless its style says otherwise."""

    mark: str
    item: str | Expr | Sequence[str | Expr]
    _: KW_ONLY
    at: BoxAnchor
    offset: tuple[float, float] | None = None

    def __post_init__(self) -> None:
        item_names(self.mark, self.item, "ItemAnchor")
        _choice(self.at, _BOX_ANCHORS, "ItemAnchor at")
        if self.offset is not None and not (listlike(self.offset) and len(self.offset) == 2):
            raise ChartError(
                "ItemAnchor offset: expected pixels right and down, such as (3, -16); "
                f"received {shown(self.offset)}"
            )
        for k, value in enumerate(self.offset or ()):
            if finite(value) is None:
                raise ChartError(
                    f"ItemAnchor offset[{k}]: expected a finite number of pixels, right then "
                    f"down; received {shown(value)}"
                )

    def _spec(self) -> dict[str, Any]:
        spec: dict[str, Any] = {
            "mark": self.mark,
            "item": item_names(self.mark, self.item, "ItemAnchor"),
            "at": self.at,
        }
        if self.offset is not None:
            spec["offset"] = {"x": float(self.offset[0]), "y": float(self.offset[1])}
        return spec


#: An annotation's place along an axis: a number or datetime, a column name,
#: or an ``hg.Fraction``, ``hg.Pixels``, ``hg.DataPosition``, or ``hg.ItemCoordinate``.
Coordinate = str | float | _dt.date | Fraction | Pixels | DataPosition | ItemCoordinate

#: A mark's place for each row along an axis besides a column's name: a
#: coordinate (a column on a scale of the chart's own, or a share or
#: pixels read from a column).
RowPosition = Fraction | Pixels | DataPosition


def coordinate_spec(value: Any, role: str) -> Any:
    """A place as the spec takes it: column names pass through, aware
    datetimes become epoch milliseconds, naive ones text, and coordinates
    their tagged forms."""
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, (Fraction, Pixels, DataPosition, ItemCoordinate)):
        return value._spec()
    return constant(value, role)


def coordinate_field(value: Any) -> str | None:
    """The column a place reads, if any: its own, or its share's or pixels'."""
    if isinstance(value, str):
        return value
    return value.field if isinstance(value, (DataPosition, Fraction, Pixels)) else None


@refuses
@dataclass(frozen=True)
class Position:
    """A point: a place on each axis, which may mix kinds (``x`` a fraction
    of the plot's width, ``y`` a data value)."""

    _: KW_ONLY
    x: Coordinate
    y: Coordinate

    def _spec(self) -> dict[str, Any]:
        return {"x": tagged_spec(self.x, "Position x"), "y": tagged_spec(self.y, "Position y")}


def tagged_spec(value: Any, role: str) -> dict[str, Any]:
    """A place in its tagged form: a column name as a field, a value as data."""
    if isinstance(value, str):
        return {"field": value}
    spec = coordinate_spec(value, role)
    return spec if isinstance(spec, dict) else {"data": spec}


# Labels --------------------------------------------------------------------------


@refuses
@dataclass
class LabelPlace:
    """Where a label goes on what it labels: ``attachment`` along it (a rule's
    ``"start"``, ``"center"``, or ``"end"``, left to right or top to bottom;
    along a region's ``side``, top by default), ``outside`` the plot (a
    rule's label beside the axis, series labels beside the plot, in room the
    chart keeps for them in a track on their side unless ``reserve=False``),
    and moved ``offset`` pixels away.

    Labels outside the plot that keep room take a ``room``: pixels for their
    width in their track, box padding and halo inside it and ``offset`` on
    top, kept from the first frame whatever is drawn, so the plot holds still
    as names stream in; or ``(least, most)`` bounds on what they measure,
    ``None`` for no bound (``(60, None)``). Labels wider than a fixed room, or
    than its most, are shortened with an ellipsis (the legend, tooltip, and
    text alternative still name them whole); a least alone never shortens.
    Charts whose sides hold the same rooms line up. Series labels, text
    following series, and horizontal rules' labels take it; regions' and
    vertical rules' labels, which no track keeps, do not::

        hg.SeriesLabels(at="visible-end", place=hg.LabelPlace(outside=True, offset=8, room=64))
    """

    _: KW_ONLY
    attachment: Literal["start", "center", "end"] | None = None
    side: Literal["top", "right", "bottom", "left"] | None = None
    outside: bool | None = None
    reserve: bool | None = None
    offset: float | None = None
    room: Room | None = None

    def __post_init__(self) -> None:
        choice_option(self.attachment, ("start", "center", "end"), "LabelPlace attachment")
        choice_option(self.side, ("top", "right", "bottom", "left"), "LabelPlace side")
        _checked(self, "LabelPlace", flags=("outside", "reserve"))
        _offset(self.offset, "LabelPlace")
        if self.room is not None:
            if self.reserve is False:
                raise ChartError(
                    "LabelPlace room: labels that keep no room take none; drop room, or reserve"
                )
            if self.outside is not True:
                raise ChartError(
                    "LabelPlace room: labels inside the plot take no room; place them outside"
                )
            room_spec(self.room, "LabelPlace room")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "attachment": self.attachment,
            "side": self.side,
            "outside": self.outside,
            "reserve": self.reserve,
            "offset": self.offset,
            "room": room_spec(self.room, "LabelPlace room"),
        }
        return set_only(spec)


#: The numbers networks and Sankey diagrams work out for their nodes, which tooltips' parts write.
NodeMeasure = Literal["links", "in", "out", "total"]


#: The numbers marks work out for items that summarize rows, which tooltips' parts write.
SummaryMeasure = Literal["count", "value", "low", "q1", "median", "q3", "high", "min", "max"]


@refuses
@dataclass(frozen=True)
class LabelPart:
    """A part of a label's text, between literal strings: a column's value
    of the row the label is at (``field``, written with ``format``), the
    name of the series it labels (``series=True``), the value it labels
    there (``value=True``, written with ``format``), or a column's label
    (``label``: its display's, ``hg.FieldDisplay(label=...)``, else its
    name)::

        content=["Peak ", hg.LabelPart(value=True, format=hg.Format(number=".1f"))]

    In a series' name (a mark's ``label``) of several value columns split
    by a series column, ``series_part`` writes one part of the series'
    pair: ``"field"`` its value column's label, ``"series"`` its series
    value, which orders and joins the two::

        chart.bar(x="month", y=["revenue", "cost"], series="region", label=[
            hg.LabelPart(series_part="series"), ": ", hg.LabelPart(series_part="field")])

    ``style`` (an ``hg.TextStyle``) gives the part a look of its own: its
    ``font_size``, ``font_weight``, ``font_style``, ``color``, and
    ``opacity``. The label's block (its font, line height, alignment, halo,
    and box) stays the label's style's::

        content=[
            hg.LabelPart(field="name", style=hg.TextStyle(font_weight=700)),
            "\n",
            hg.LabelPart(value=True, style=hg.TextStyle(opacity=0.7)),
        ]

    In the tooltips of treemaps, sunbursts, and trees, ``path=True`` names a node's
    levels: its names from the top of the whole tree down to it, each as its
    level's column's display writes it, joined by ``separator`` (" / " by
    default). A node of the first level writes its own name, the middle of a
    drilled view the levels it stands for; other marks and labels refuse it::

        chart.sunburst(path=["level1", "level2"], value="size", tooltip=hg.Tooltip(
            content=["flare/", hg.LabelPart(path=True, separator="/")]))

    In their labels and tooltips, ``level`` writes a part for the nodes of
    one level alone, and leaves it out for the others: 1 is the first column
    of ``path``, 2 the nodes under it, and 0 a tree's "All", in the whole
    tree whatever is drilled into. So each level writes a column of its own::

        chart.tree(path=["team", "service"], value="cost", tooltip=hg.Tooltip(content=[
            hg.LabelPart(path=True), ": ",
            hg.LabelPart(field="team_total", level=1),
            hg.LabelPart(field="service_total", level=2)]))

    In tooltips, ``measure`` names a number the mark worked out for the item,
    written with ``format``, else as the mark writes it. Of items that
    summarize rows: ``"count"``, how many rows a histogram's or hexbin's bin
    holds, and ``"value"``, what its bar or color shows (a count, a weighted
    sum, a share, a density, a mean); box plots' and boxen plots' ``"low"``, ``"q1"``, ``"median"``,
    ``"q3"``, ``"high"``, and ``"count"``; and violins' ``"min"`` and
    ``"max"`` in place of ``"low"`` and ``"high"``. ``field`` writes the
    item's own value of a column it groups by: a bin's edges, a box's
    category::

        chart.violin("region", "total", tooltip=hg.Tooltip(content=[
            hg.LabelPart(field="region"), ": median ", hg.LabelPart(measure="median")]))

    In the ``node_tooltip`` of networks and Sankey diagrams: ``"in"`` and
    ``"out"``, what the node's links bring in and take out (in directed
    networks), and in networks ``"links"``, how many links are drawn at it,
    and ``"total"``, both ways together::

        chart.sankey("source", "target", "value", node_tooltip=hg.Tooltip(content=[
            hg.LabelPart(series=True), ": ", hg.LabelPart(measure="in"), " received"]))
    """

    _: KW_ONLY
    field: str | None = None
    series: bool | None = None
    value: bool | None = None
    label: str | None = None
    format: Format | Mapping[str, Any] | None = None
    style: TextStyle | Mapping[str, Any] | None = None
    path: bool | None = None
    separator: str | None = None
    series_part: Literal["field", "series"] | None = None
    measure: SummaryMeasure | NodeMeasure | None = None
    level: int | None = None

    def __post_init__(self) -> None:
        given = [name for name in _PART_KINDS if getattr(self, name) is not None]
        if self.path is not None and len(given) > 1:
            other = next(name for name in given if name != "path")
            raise ChartError(f"LabelPart path: names a node's levels alone; drop {other}")
        if self.measure is not None and len(given) > 1:
            raise ChartError(f"LabelPart measure: names a number alone; drop {given[0]}")
        if len(given) != 1:
            raise ChartError(
                "LabelPart: give field, series=True, value=True, label, or series_part, one of them"
            )
        if self.measure is not None and (not isinstance(self.measure, str) or not self.measure):
            raise ChartError(
                f"LabelPart measure: expected a measure's name; received {shown(self.measure)}"
            )
        if self.series_part is not None:
            _choice(self.series_part, ("field", "series"), "LabelPart series_part")
            if self.format is not None or self.style is not None:
                raise ChartError(
                    "LabelPart series_part: a series' name is written in the legend's and "
                    "tooltip's look; drop format and style"
                )
        if self.separator is not None and not isinstance(self.separator, str):
            raise ChartError(
                f"LabelPart separator: expected a string; received {shown(self.separator)}"
            )
        if self.separator is not None and self.path is None:
            raise ChartError(
                "LabelPart separator: joins a path's levels; give path=True, or drop separator"
            )
        if self.path is not None and self.format is not None:
            raise ChartError(
                "LabelPart format: a path's levels are written as their columns' displays "
                "write them; drop format"
            )
        if self.level is not None:
            level = whole_number(self.level)
            if level is None or level < 0:
                raise ChartError(
                    'LabelPart level: expected a whole number from 0, a tree\'s "All"; '
                    f"received {shown(self.level)}"
                )
            object.__setattr__(self, "level", level)
        for name in ("series", "value", "path"):
            # True itself: 1 equals True, but is no flag.
            if getattr(self, name) is not None and getattr(self, name) is not True:
                raise ChartError(
                    f"LabelPart {name}: expected True; received {shown(getattr(self, name))}"
                )
        for name in ("field", "label"):
            column = getattr(self, name)
            if column is not None and (not isinstance(column, str) or not column):
                raise ChartError(
                    f"LabelPart {name}: expected a column name; received {shown(column)}"
                )
        if self.series and self.format is not None:
            raise ChartError("LabelPart format: a series' name is written as it is; drop format")
        if self.label is not None and self.format is not None:
            raise ChartError("LabelPart format: a column's label is written as it is; drop format")
        if self.style is not None:
            style = _built(self.style, TextStyle, "LabelPart style")
            for name in _PART_BLOCK:
                if getattr(style, name) is not None:
                    raise ChartError(
                        f"LabelPart style: {name} is the label's; give it in the label's style"
                    )
            object.__setattr__(self, "style", style)

    def _spec(self) -> dict[str, Any]:
        spec: dict[str, Any] = (
            {"field": self.field}
            if self.field is not None
            else {"label": self.label}
            if self.label is not None
            else {"series": True}
            if self.series
            else {"path": True}
            if self.path
            else {"seriesPart": self.series_part}
            if self.series_part is not None
            else {"measure": self.measure}
            if self.measure is not None
            else {"value": True}
        )
        if self.separator is not None:
            spec["separator"] = self.separator
        if self.level is not None:
            spec["level"] = self.level
        if self.format is not None:
            spec["format"] = format_spec(self.format, "LabelPart format")
        if self.style is not None:
            spec["style"] = _spec(self.style)
        return spec


#: Why parts of what is no tree's refuse ``level``.
_NO_LEVELS = "only treemaps', sunbursts', and trees' nodes have levels; drop level"

#: The kinds of parts, one of which each part is.
_PART_KINDS = ("field", "series", "value", "label", "path", "series_part", "measure")

#: What a label's block has once, which its parts' styles leave to it.
_PART_BLOCK = ("font", "line_height", "align", "vertical_align", "halo", "background", "padding")


def content_spec(
    value: Any,
    role: str,
    paths: bool = False,
    measures: Sequence[str] = (),
    levels: bool = False,
) -> Any:
    """A label's ``content`` as the spec takes it: its parts in order, each
    literal text or an ``hg.LabelPart`` (or a dict of its options); with
    ``levels``, a tree's labels', whose parts may be of one ``level``, with
    ``paths``, a tree's tooltip's, which takes ``path=True`` parts too, and
    with ``measures``, that of a mark whose items have them."""
    if value is None:
        return None
    if isinstance(value, (str, Mapping)) or not isinstance(value, Sequence) or not value:
        raise ChartError(
            f'{role}: expected a list of parts, such as ["Peak ", hg.LabelPart(value=True)]; '
            f"received {shown(value)}"
        )
    parts = [
        part if isinstance(part, str) else built_spec(part, LabelPart, f"{role}[{i}]")
        for i, part in enumerate(value)
    ]
    for i, part in enumerate(parts):
        if not paths and isinstance(part, dict) and "path" in part:
            raise ChartError(
                f"{role}[{i}] path: only treemaps', sunbursts', and trees' nodes have levels; give "
                "hg.LabelPart(series=True) or (field=...)"
            )
        if not (levels or paths) and isinstance(part, dict) and "level" in part:
            raise ChartError(f"{role}[{i}] level: {_NO_LEVELS}")
        if isinstance(part, dict) and "seriesPart" in part:
            raise ChartError(
                f"{role}[{i}] series_part: names a part of a pair in a series' name alone; "
                "give it in the mark's label, or use hg.LabelPart(series=True)"
            )
        if isinstance(part, dict) and "measure" in part and part["measure"] not in measures:
            raise ChartError(
                f"{role}[{i}] measure: "
                + (
                    f"expected {listed(measures)}; received {shown(part['measure'])}"
                    if measures
                    else "there are no measures here; give hg.LabelPart(value=True) or (field=...)"
                )
            )
    return parts


def name_spec(value: Any, mark: str, pairs: bool = False) -> Any:
    """A series' ``label`` as the spec takes it: text, or parts naming each
    series: text, ``hg.LabelPart(series=True)``, ``(field=...)`` of the
    series or color column, ``(label=...)``, and a pair's
    ``(series_part=...)`` where the mark's series may be pairs (``pairs``:
    lines, areas, and bars), in the legend's and tooltip's look. ``mark`` is
    the method's name, which refusals say."""
    if value is None or isinstance(value, str):
        return value
    role = Role(f"{mark} label", "label")
    if isinstance(value, Mapping) or not isinstance(value, Sequence) or not value:
        raise role.error(
            'expected text, or a list of parts, such as [hg.LabelPart(series=True), " p99"]; '
            f"received {shown(value)}"
        )
    parts: list[Any] = []
    for i, part in enumerate(value):
        if isinstance(part, str):
            parts.append(part)
            continue
        at = role.index(i)
        built: LabelPart = located(at, functools.partial(_built, part, LabelPart, at.label))
        if built.value:
            raise at.error(
                "a series' name has no value; use hg.LabelPart(series=True), (field=...), "
                "or (label=...)"
            )
        if built.path:
            raise at.field("path").error(
                "only treemaps', sunbursts', and trees' nodes have levels; use "
                "hg.LabelPart(series=True), (field=...), or (label=...)"
            )
        if built.measure is not None:
            raise at.field("measure").error(
                "a series' name has no measures; use hg.LabelPart(series=True), (field=...), "
                "or (label=...)"
            )
        if built.level is not None:
            raise at.field("level").error(_NO_LEVELS)
        for name in ("style", "format"):
            if getattr(built, name) is not None:
                raise at.field(name).error(
                    f"a name is written in the legend's and tooltip's look; drop {name}"
                )
        if built.series_part is not None and not pairs:
            raise at.field("series_part").error(
                "names a part of the pairs of a line's, area's, or bar's several value columns "
                "split by a series column; use hg.LabelPart(series=True)"
            )
        parts.append(built._spec())
    return parts


def axis_title_spec(value: Any, role: str) -> Any:
    """An axis' ``title`` as the spec takes it: text, or text and columns'
    labels (``[hg.LabelPart(label="latency"), " (p99)"]``)."""
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, Mapping) or not isinstance(value, Sequence) or not value:
        raise ChartError(
            f"{role}: expected text, or a list of text and hg.LabelPart(label=...), such as "
            f'[hg.LabelPart(label="latency"), " (p99)"]; received {shown(value)}'
        )
    parts: list[Any] = []
    for i, part in enumerate(value):
        if isinstance(part, str):
            parts.append(part)
            continue
        built = _built(part, LabelPart, f"{role}[{i}]")
        if built.label is None or built.style is not None:
            raise ChartError(
                f"{role}[{i}]: an axis' title names columns by their labels; give text, "
                "or hg.LabelPart(label=...)"
            )
        if built.level is not None:
            raise ChartError(f"{role}[{i}] level: {_NO_LEVELS}")
        parts.append({"label": built.label})
    return parts


#: Which point of a series a label follows.
LabelAt = Literal["first", "last", "visible-start", "visible-end", "view-start", "view-end"]
_LABEL_AT = ("first", "last", "visible-start", "visible-end", "view-start", "view-end")
_EDGES = ("y1", "y2", "x1", "x2")


def label_dict_problem(value: Any, keys: Sequence[str]) -> tuple[str, str] | None:
    """Where a label option given as a dict is malformed in its ``keys``
    (``"mark"``, ``"at"``, ``"edge"``, ``"content"``), as the engine's
    validator finds it: the place within it (``"content[1].field"``) and
    what it expected, or None. Its class checks the rest as it is made."""
    if not isinstance(value, Mapping):
        return None
    for key in keys:
        given = value.get(key)
        if key == "mark" and not (isinstance(given, str) and given):
            return key, f"expected a mark's id; received {shown(given)}"
        if key == "at" and given not in _LABEL_AT:
            return key, f"expected {listed(_LABEL_AT)}; received {shown(given)}"
        if key == "edge" and given is not None and given not in _EDGES:
            return key, f"expected {listed(_EDGES)}; received {shown(given)}"
        if key == "content" and given is not None:
            problem = _content_problem(given)
            if problem:
                return f"content{problem[0]}", problem[1]
    return None


def _content_problem(content: Any) -> tuple[str, str] | None:
    """Where a label's ``content`` is not a list of parts, as ``content_spec``
    reads it: the place within it (``"[1].field"``) and what it expected."""
    if isinstance(content, (str, Mapping)) or not isinstance(content, Sequence) or not content:
        return "", (
            'expected a list of parts, such as ["Peak ", hg.LabelPart(value=True)]; '
            f"received {shown(content)}"
        )
    for i, part in enumerate(content):
        if isinstance(part, (str, LabelPart)):
            continue
        given = (
            [name for name in _PART_KINDS if part.get(name) is not None]
            if isinstance(part, Mapping)
            else []
        )
        if len(given) != 1:
            return f"[{i}]", (
                "expected text, or hg.LabelPart(field=...), (series=True), (value=True), "
                f"or (label=...); received {shown(part)}"
            )
        name = given[0]
        if name in ("field", "label") and not (isinstance(part[name], str) and part[name]):
            return f"[{i}].{name}", f"expected a column's name; received {shown(part[name])}"
        if name in ("series", "value") and part[name] is not True:
            return f"[{i}].{name}", f"expected True; received {shown(part[name])}"
    return None


#: What a label does where it would cover another.
Overlap = Literal["show", "hide", "move"]
_OVERLAPS: tuple[str, ...] = get_args(Overlap)


def _label_layout(owner: Any, role: str) -> None:
    """Checks how a label keeps apart from others: its ``overlap``,
    ``leader``, and ``priority``."""
    if owner.overlap in ("stagger", "wrap"):
        raise ChartError(
            f'{role} overlap: "{owner.overlap}" is for tick labels; use "show", "hide", or "move"'
        )
    choice_option(owner.overlap, _OVERLAPS, f"{role} overlap")
    if owner.leader is not None and not isinstance(owner.leader, bool):
        owner.leader = _built(owner.leader, StrokeStyle, f"{role} leader")
    _priority(owner.priority, f"{role} priority")


def _priority(value: Any, role: str) -> None:
    """Refuses a label's priority unless a finite number."""
    if value is not None and not is_finite(value):
        raise ChartError(f"{role}: expected a number; received {shown(value)}")


def _group_name(value: Any, role: str) -> None:
    """Refuses an overlap group's name unless text, not empty."""
    if value is not None and (not isinstance(value, str) or not value):
        raise ChartError(f"{role}: expected a group's name; received {shown(value)}")


def _moves_with_leader(owner: Any, role: str, default: str) -> None:
    """Refuses a leader on labels that do not move (``default`` unless
    ``overlap`` says): only moved labels draw one."""
    overlap = owner.overlap or default
    if owner.leader is not None and owner.leader is not False and overlap != "move":
        raise ChartError(
            f"{role} leader: labels that {overlap} are drawn at their place and draw none; "
            'use overlap="move"'
        )


def _layout_spec(owner: Any) -> dict[str, Any]:
    """A label's ``overlap``, ``overlapGroup``, ``leader``, and ``priority``
    as the spec takes them."""
    leader = owner.leader
    return {
        "overlap": owner.overlap,
        "overlapGroup": getattr(owner, "overlap_group", None),
        "leader": _spec(leader) if isinstance(leader, StrokeStyle) else leader,
        "priority": owner.priority,
    }


@refuses
@dataclass
class SeriesLabels:
    """Labels following each series of a line or area: at the observation
    ``at`` names (its ``"first"`` or ``"last"`` drawn, or its first or last
    drawn in view, ``"visible-start"`` or ``"visible-end"``), or where the
    line as drawn meets the view's edge (``"view-start"`` or
    ``"view-end"``; its own end where it ends inside the view), saying
    ``content`` (the series' name by default; see ``hg.LabelPart``), placed
    by ``place`` (an ``hg.LabelPlace``) and styled by ``style``. A band
    (``y1`` and ``y2``) follows the edge ``edge`` names.

    A panel's series labels keep apart across its marks: ``overlap="move"``
    (the default) moves them along their column as little as they need, and
    leaves out the lowest ``priority`` (then the last series) where the plot
    is too short for all; ``"hide"`` leaves out those that would cover
    another; ``"show"`` draws them at their points. ``leader=True`` (or an
    ``hg.StrokeStyle``) joins labels whose text is painted more than 6
    pixels from their places at their points back to them, in their series'
    colors unless the style gives a ``stroke``."""

    _: KW_ONLY
    at: LabelAt
    content: Sequence[str | LabelPart | Mapping[str, Any]] | None = None
    edge: Literal["y1", "y2", "x1", "x2"] | None = None
    place: LabelPlace | Mapping[str, Any] | None = None
    style: TextStyle | Mapping[str, Any] | None = None
    overlap: Overlap | None = None
    leader: bool | StrokeStyle | Mapping[str, Any] | None = None
    priority: float | None = None

    def __post_init__(self) -> None:
        _choice(self.at, _LABEL_AT, "SeriesLabels at")
        choice_option(self.edge, _EDGES, "SeriesLabels edge")
        content_spec(self.content, "SeriesLabels content")
        self.place = _built(self.place, LabelPlace, "SeriesLabels place")
        for name in ("attachment", "side"):
            if getattr(self.place, name, None) is not None:
                raise ChartError(
                    f"SeriesLabels place.{name}: labels go where they follow their series; "
                    f"drop {name}"
                )
        self.style = _built(self.style, TextStyle, "SeriesLabels style")
        _label_layout(self, "SeriesLabels")
        _moves_with_leader(self, "SeriesLabels", "move")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "at": self.at,
            "content": content_spec(self.content, "SeriesLabels content"),
            "edge": self.edge,
            "place": _spec(self.place),
            "style": _spec(self.style),
            **_layout_spec(self),
        }
        return set_only(spec)


@refuses
@dataclass(frozen=True)
class MarkAnchor:
    """A place on another mark's series that text follows: the ``mark``'s
    id, ``at`` along each series (as ``hg.SeriesLabels`` takes it), and a
    band's ``edge``; one label per series."""

    _: KW_ONLY
    mark: str
    at: LabelAt
    edge: Literal["y1", "y2", "x1", "x2"] | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.mark, str) or not self.mark:
            raise ChartError(f"MarkAnchor mark: expected a mark's id; received {shown(self.mark)}")
        _choice(self.at, _LABEL_AT, "MarkAnchor at")
        choice_option(self.edge, _EDGES, "MarkAnchor edge")

    def _spec(self) -> dict[str, Any]:
        return set_only({"mark": self.mark, "at": self.at, "edge": self.edge})


@refuses
@dataclass
class Label:
    """A label: constant ``text``, each row's ``field`` (numbers written
    with ``format``, an ``hg.Format`` or Intl options), or ``content`` made
    of parts (see ``hg.LabelPart``), styled by ``style`` (an
    ``hg.TextStyle``) and placed by ``place`` (an ``hg.LabelPlace``).

    Where it would cover another label of its overlap group (of every mark
    naming the same ``overlap_group`` in its panel; without one, every label
    of the panel naming none, bars' value labels too), it is drawn anyway
    (``overlap="show"``, the default), left out (``"hide"``), or moved to the
    nearest free place (``"move"``: along its rule, around its point) and left
    out where none is; higher ``priority`` labels are placed first.
    ``leader=True`` (or an ``hg.StrokeStyle``) joins moved labels to what
    they label, in its color (a rule's stroke, a text mark's color) unless
    the style gives a ``stroke``."""

    _: KW_ONLY
    text: str | None = None
    field: str | None = None
    content: Sequence[str | LabelPart | Mapping[str, Any]] | None = None
    format: Format | Mapping[str, Any] | None = None
    style: TextStyle | Mapping[str, Any] | None = None
    place: LabelPlace | Mapping[str, Any] | None = None
    overlap: Overlap | None = None
    overlap_group: str | None = None
    leader: bool | StrokeStyle | Mapping[str, Any] | None = None
    priority: float | None = None

    def __post_init__(self) -> None:
        if sum(value is not None for value in (self.text, self.field, self.content)) != 1:
            raise ChartError("Label: give text, field, or content, one of them")
        if self.content is not None and self.format is not None:
            raise ChartError("Label format: content's parts have formats of their own; drop format")
        content_spec(self.content, "Label content")
        self.style = _built(self.style, TextStyle, "Label style")
        self.place = _built(self.place, LabelPlace, "Label place")
        _group_name(self.overlap_group, "Label overlap_group")
        _label_layout(self, "Label")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "text": self.text,
            "field": self.field,
            "content": content_spec(self.content, "Label content"),
            "format": format_spec(self.format, "Label format"),
            "style": _spec(self.style),
            "place": _spec(self.place),
            **_layout_spec(self),
        }
        return set_only(spec)


def label_spec(value: Any, role: str, *, places: bool = True, following: bool = False) -> Any:
    """A ``label`` option as the spec takes it: text, or an ``hg.Label``.
    Text ``following`` a series is placed with its series labels ("move" by
    default, kept apart across marks without a group)."""
    if value is None or isinstance(value, str):
        return value
    built: Label = _built(value, Label, f"{role} label")
    if not places and built.place is not None:
        raise ChartError(f"{role} label: text goes where at says; drop place")
    if role == "region" and built.leader is not None:
        raise ChartError(
            "region label leader: region labels slide along their side and draw none; drop leader"
        )
    place = built.place
    if role == "region" and isinstance(place, LabelPlace) and place.room is not None:
        raise ChartError(
            "region label place room: a region's labels stand in it, where no track is kept; "
            "drop room"
        )
    if following and built.overlap_group is not None:
        raise ChartError(
            f"{role} label overlap_group: series labels already keep apart across marks; "
            "drop overlap_group"
        )
    _moves_with_leader(built, f"{role} label", "move" if following else "show")
    return placed(f"{role} label", built._spec)


#: Why centered labels, stacked bars' unless attached at an end, take no offset.
CENTERED_OFFSET = (
    'centered labels, stacked bars\' by default, take no offset; attach them at "start" or "end"'
)


@refuses
@dataclass
class BarLabels:
    """Bars' value labels: each bar's value (or with ``field``, a column's),
    written with ``format`` (an ``hg.Format`` or Intl options), or
    ``content`` made of parts (see ``hg.LabelPart``), styled by
    ``style`` (black or white by contrast with the bar unless its color is
    set), on bars at least ``min_length`` pixels long, placed by ``place``:
    an ``hg.LabelPlace`` with ``outside=False`` puts them inside the bars at
    their ``attachment`` (``"start"``, ``"center"``, or ``"end"``, the
    default); by default they go past each bar's end, and inside stacked
    bars' segments. Its ``offset`` is the pixels between a label and the
    bar's edge it stands at (4 by default); centered labels take none.

    They keep apart from other labels as ``hg.Label`` does, in the panel's
    overlap group they name (``overlap_group``; without one, with every
    label of the panel naming none): ``overlap="hide"`` leaves out those
    that would cover one placed before them (by higher ``priority``, then
    mark order, then series and row order); ``"show"`` (the default) draws
    them all, where labels that hide or move keep off them. Bars' labels
    stay at their bars: they take no ``"move"`` and no leader."""

    _: KW_ONLY
    field: str | None = None
    content: Sequence[str | LabelPart | Mapping[str, Any]] | None = None
    format: Format | Mapping[str, Any] | None = None
    style: TextStyle | Mapping[str, Any] | None = None
    min_length: float | None = None
    place: LabelPlace | Mapping[str, Any] | None = None
    overlap: Literal["show", "hide"] | None = None
    overlap_group: str | None = None
    priority: float | None = None

    def __post_init__(self) -> None:
        if self.content is not None and (self.field is not None or self.format is not None):
            raise ChartError(
                "BarLabels content: its parts name fields and formats of their own; "
                "drop field and format"
            )
        content_spec(self.content, "BarLabels content")
        self.style = _built(self.style, TextStyle, "BarLabels style")
        if self.min_length is not None:
            _number(self.min_length, "BarLabels min_length")
        place: LabelPlace | None = _built(self.place, LabelPlace, "BarLabels place")
        self.place = place
        if place is not None:
            for name in ("side", "reserve", "room"):
                if getattr(place, name) is not None:
                    raise ChartError(
                        "BarLabels place: bars' labels take attachment, outside, and offset; "
                        f"drop {name}"
                    )
            offset = place.offset
            if offset is not None and offset < 0:
                raise ChartError(
                    "BarLabels place offset: expected a number of at least 0; "
                    f"received {shown(offset)}"
                )
            if offset is not None and place.attachment == "center":
                raise ChartError(f"BarLabels place offset: {CENTERED_OFFSET}")
        if self.overlap == "move":
            raise ChartError(
                "BarLabels overlap: bar labels fit at their bar or are left out; "
                'use "show" or "hide"'
            )
        choice_option(self.overlap, ("show", "hide"), "BarLabels overlap")
        _group_name(self.overlap_group, "BarLabels overlap_group")
        _priority(self.priority, "BarLabels priority")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "field": self.field,
            "content": content_spec(self.content, "BarLabels content"),
            "format": format_spec(self.format, "BarLabels format"),
            "style": _spec(self.style),
            "minLength": self.min_length,
            "place": _spec(self.place),
            "overlap": self.overlap,
            "overlapGroup": self.overlap_group,
            "priority": self.priority,
        }
        return set_only(spec)


def fraction_option(value: Any, role: str) -> Any:
    """An opacity option as the spec takes it, refused outside 0 to 1."""
    if value is None:
        return None
    share = _fraction(value, role)
    return value if isinstance(value, int) else share


def pixels_option(value: Any, role: str) -> Any:
    """A width in pixels as the spec takes it, refused unless a finite number of at least 0."""
    if value is None:
        return None
    if not _at_least_zero(value):
        raise ChartError(f"{role}: expected 0 or more pixels; received {shown(value)}")
    return value if isinstance(value, int) else finite(value)


def _tree_content(content: Any, role: str) -> None:
    """Refuses parts of a tree's labels that name a series, which tree items
    are none of, or a column's label, which they do not write."""
    for i, part in enumerate(content_spec(content, f"{role} content", levels=True) or ()):
        if isinstance(part, dict) and part.get("series"):
            raise ChartError(
                f"{role} content[{i}]: names a series, and tree items are none; "
                "give text, a column, or the value"
            )
        if isinstance(part, dict) and part.get("label") is not None:
            raise ChartError(
                f"{role} content[{i}]: tree labels write their items' values, not columns' "
                "labels; give text, a column, or the value"
            )


@refuses
@dataclass
class TreemapLabels:
    """Names of a treemap's rectangles, inside those with room for them: each
    item's name, or ``content`` (see ``hg.LabelPart``: a column of the path
    names the item, or its ancestor at that level; another column, the value
    all of the item's rows share; ``value=True``, the item's value; each for
    every item, or with ``level`` for those of one level), styled by
    ``style``, in each rectangle's top-left corner (``at="top-left"``,
    the default) or its ``"center"``. ``parents=False`` names only rectangles
    drawn without others inside them and keeps no strip for names at the top
    of the others::

        chart.treemap(path=["market", "segment"], labels=hg.TreemapLabels(
            parents=False,
            content=[hg.LabelPart(field="segment"), "\n", hg.LabelPart(value=True)],
        ))
    """

    _: KW_ONLY
    at: Literal["top-left", "center"] | None = None
    parents: bool | None = None
    content: Sequence[str | LabelPart | Mapping[str, Any]] | None = None
    style: TextStyle | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        choice_option(self.at, ("top-left", "center"), "TreemapLabels at")
        _flag(self.parents, "TreemapLabels parents")
        _tree_content(self.content, "TreemapLabels")
        self.style = _built(self.style, TextStyle, "TreemapLabels style")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "at": self.at,
            "parents": self.parents,
            "content": content_spec(self.content, "TreemapLabels content", levels=True),
            "style": _spec(self.style),
        }
        return set_only(spec)


@refuses
@dataclass
class GraphLabels:
    """A network's names: at most ``max`` nodes are named (1 to 2,000), the
    most connected of those in view, or with ``size`` the largest. A name that
    would cover another name or a node is still left out::

        hg.graph(links, "source", "target", labels=hg.GraphLabels(max=60))
    """

    _: KW_ONLY
    max: int | None = None

    def __post_init__(self) -> None:
        if self.max is None:
            return
        most = whole_number(self.max)
        if most is None or not 1 <= most <= 2000:
            raise ChartError(
                f"GraphLabels max: expected a whole number from 1 to 2,000; "
                f"received {shown(self.max)}"
            )
        self.max = most

    def _spec(self) -> dict[str, Any]:
        return set_only({"max": self.max})


@refuses
@dataclass
class SunburstLabels:
    """Names of a sunburst's sectors, inside those with room for them: each
    item's name, or ``content`` and ``style`` as ``hg.TreemapLabels`` take
    them, written across each sector (``rotation="horizontal"``, the default)
    or along its radius, upright (``"radial"``). With ``min_angle`` (degrees),
    every sector at least that wide is named, whole, whether its name fits
    or not, and no narrower one is::

        chart.sunburst(path=["ring1", "ring2"], labels=hg.SunburstLabels(rotation="radial"))
        chart.sunburst(path=["ring1", "ring2"], labels=hg.SunburstLabels(min_angle=1.72))
    """

    _: KW_ONLY
    rotation: Literal["horizontal", "radial"] | None = None
    min_angle: float | None = None
    content: Sequence[str | LabelPart | Mapping[str, Any]] | None = None
    style: TextStyle | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        choice_option(self.rotation, ("horizontal", "radial"), "SunburstLabels rotation")
        if self.min_angle is not None:
            angle = finite(self.min_angle)
            if angle is None or not 0 <= angle <= 360:
                raise ChartError(
                    "SunburstLabels min_angle: expected degrees from 0 to 360; "
                    f"received {shown(self.min_angle)}"
                )
            self.min_angle = angle
        _tree_content(self.content, "SunburstLabels")
        self.style = _built(self.style, TextStyle, "SunburstLabels style")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "rotation": self.rotation,
            "minAngle": self.min_angle,
            "content": content_spec(self.content, "SunburstLabels content", levels=True),
            "style": _spec(self.style),
        }
        return set_only(spec)


@refuses
@dataclass
class TreeLabels:
    """Names of a tree's nodes, beside those with room for them (after
    leaves, before branches): each item's name, or ``content`` and ``style``
    as ``hg.TreemapLabels`` take them. "All" says its name, unless
    ``content`` has a part of ``level=0``::

        chart.tree(path=["category", "product"], labels=hg.TreeLabels(
            content=[hg.LabelPart(field="product"), " ", hg.LabelPart(value=True)]))
    """

    _: KW_ONLY
    content: Sequence[str | LabelPart | Mapping[str, Any]] | None = None
    style: TextStyle | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        _tree_content(self.content, "TreeLabels")
        self.style = _built(self.style, TextStyle, "TreeLabels style")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "content": content_spec(self.content, "TreeLabels content", levels=True),
            "style": _spec(self.style),
        }
        return set_only(spec)


#: The marks drawing trees of a path or of nodes and parents, which drill.
TREE_MARKS = ("treemap", "sunburst", "tree")

#: What a tree item's measure reads.
ItemMeasure = Literal["share", "value", "depth"]


@refuses
@dataclass(frozen=True)
class Measure:
    """A value each tree item has, read through ``range`` linearly: its
    ``"share"`` of its parent (0 to 1), its ``"value"`` (0 to the largest
    item's), or its ``"depth"`` (the top level to the deepest drawn)::

        chart.treemap(path=["market", "segment"], fill_opacity=hg.Measure("share", range=(0.5, 1)))
    """

    measure: ItemMeasure
    _: KW_ONLY
    range: tuple[float, float]

    def __post_init__(self) -> None:
        _choice(self.measure, ("share", "value", "depth"), "Measure measure")
        span = tupled(self.range, (2,)) if tuplable(self.range) else self.range
        if not isinstance(span, tuple) or len(span) != 2:
            raise ChartError(
                "Measure range: expected (from, to), two numbers from 0 to 1; "
                f"received {shown(self.range)}"
            )
        for i, value in enumerate(span):
            _fraction(value, f"Measure range[{i}]")
        object.__setattr__(self, "range", (float(span[0]), float(span[1])))

    def _spec(self) -> dict[str, Any]:
        return {"measure": self.measure, "range": list(self.range)}


@refuses
@dataclass
class Stack:
    """How a stack piles its series: ``offset`` (``"zero"``, ``"fill"``
    for shares of each position's total, and for areas ``"center"`` or
    ``"wiggle"`` for streams), the layers' ``order`` (``"input"``, or
    ``"inside-out"``, the largest in the middle, for the nonnegative
    offsets), ``gaps``: what a series of a ``series`` column counts as
    where others have rows and it has none, ``"zero"`` or ``"interpolate"``
    (the straight line between its rows on either side), and ``support``:
    where the stack stands, wherever any series has rows (``"union"``, the
    default) or only where every shown series has a row or runs across
    (``"intersection"``). A series' run that its ``continuity`` breaks is a
    gap in the whole stack. Bars take ``offset`` and ``group_by``.

    ``group_by`` says what one stack holds for several value columns split
    by a ``series`` column (a series per pair of the two): each value
    column's series (``"field"``: revenue's regions in one stack, cost's in
    another) or each series value's (``"series"``). Without it, every
    series stands in one stack per position. Stacked bars of several stacks
    stand side by side."""

    _: KW_ONLY
    offset: Literal["zero", "fill", "center", "wiggle"] | None = None
    order: Literal["input", "inside-out"] | None = None
    gaps: Literal["zero", "interpolate"] | None = None
    support: Literal["union", "intersection"] | None = None
    group_by: Literal["field", "series"] | None = None

    def __post_init__(self) -> None:
        choice_option(self.offset, ("zero", "fill", "center", "wiggle"), "Stack offset")
        if self.order is not None:
            _choice(self.order, ("input", "inside-out"), "Stack order")
            if self.order == "inside-out" and self.offset in (None, "zero"):
                raise ChartError(
                    'Stack order: inside-out orders nonnegative stacks; give offset="fill", '
                    '"center", or "wiggle", or drop order'
                )
        choice_option(self.gaps, ("zero", "interpolate"), "Stack gaps")
        choice_option(self.support, ("union", "intersection"), "Stack support")
        choice_option(self.group_by, ("field", "series"), "Stack group_by")
