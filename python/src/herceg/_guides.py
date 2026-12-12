"""Scales and guides: builders of the spec's tick, format, scale, axis,
legend, and colorbar types, in Python's names.

``hg.axis``, ``hg.legend``, and ``hg.colorbar`` make the guides a chart's
``guides`` lists; ``hg.Ticks``, ``hg.Format``, ``hg.Tick``, ``hg.TickLabels``,
and ``hg.TickLayer`` say how axes and colorbars draw their ticks. Anywhere a
builder is taken, a dict of the same keyword names works too."""

from __future__ import annotations

import datetime as _dt
import functools
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import KW_ONLY, dataclass, fields
from typing import TYPE_CHECKING, Any, ClassVar, Literal, TypedDict, Union

import numpy as np

from ._data import _time_ms, duration_ms, listlike
from ._errors import (
    ChartError,
    Role,
    is_number,
    key_path,
    listed,
    located,
    placed,
    refuses,
    shown,
    unknown_option,
)
from ._events import SeriesPair
from ._style import (
    AXIS_ROLES,
    LEGEND_ROLES,
    Place,
    Style,
    TextStyle,
    _built,
    _camel,
    _choice,
    _fraction,
    _number,
    _spec,
    built_list,
    built_spec,
    style_spec,
)

if TYPE_CHECKING:
    from ._encoding import Dash, LabelPart, Pixels, SymbolName


class LayoutScope(TypedDict):
    """A scale shared by the panels of each row or column of a layout's
    grid: ``{"layout": "main", "by": "column"}``."""

    layout: str
    by: Literal["row", "column"]


class PanelsScope(TypedDict):
    """A scale shared by the panels it names: ``{"panels": ["latency", "errors"]}``."""

    panels: Sequence[str]


#: Which panels share one instance of a scale (``AxisOptions.scope``,
#: ``Scale.scope``): a name, a layout grid's rows or columns, or panels by id.
Scope = Literal["chart", "panel", "row", "column"] | LayoutScope | PanelsScope
TickOverlap = Literal["show", "hide", "stagger", "wrap"]
#: What an axis' labels do where they would cross the chart's edge
#: (``TickLabels.ends``).
TickEnds = Literal["room", "hide"]
Channel = Literal["series", "color", "size", "symbol"]

#: Calendar units of time, as time axes step through them (``hg.Ticks(finest=...)``).
TimeUnit = Literal[
    "millisecond", "second", "minute", "hour", "day", "week", "month", "quarter", "year"
]
_UNITS = ("millisecond", "second", "minute", "hour", "day", "week", "month", "quarter", "year")
_INTERVAL = re.compile(r"^(?:(\d+) )?([a-z]+?)s?$")
_NUMBER = re.compile(r"^([-+( ])?(,)?(?:\.(\d{1,2}))?(~)?([defgs%]?)$")
_DIRECTIVE = re.compile(r"%(-?)(.?)")
_NUMBER_DIRECTIVES = "YymdeHIMSLq"
_NAME_DIRECTIVES = "aAbBpz%"
#: The types of a domain's categories: their names, and None for the missing one.
_CATEGORY_TYPES = frozenset((str, type(None)))


def _fields(builder: Any) -> dict[str, Any]:
    """A builder's set options in camelCase, each as the spec takes it."""
    return {
        _camel(f.name): _spec(getattr(builder, f.name))
        for f in fields(builder)
        if getattr(builder, f.name) is not None
    }


def _instant(value: Any, role: str) -> float:
    """A number, or a time as epoch milliseconds (naive datetimes are UTC)."""
    if isinstance(value, (_dt.datetime, _dt.date)) or type(value).__name__ in (
        "datetime64",
        "Timestamp",
    ):
        ms = _time_ms(value)
        if not math.isfinite(ms):
            raise ChartError(f"{role}: expected a datetime; received {shown(value)}, no time")
        return ms
    if isinstance(value, bool) or not is_number(value) or not math.isfinite(value):
        raise ChartError(f"{role}: expected a finite number or a datetime; received {shown(value)}")
    return float(value)


def position_domain(domain: Any, role: str, kind: str | None) -> list[Any] | None:
    """A position scale's ``domain`` as the spec takes it: its two ends
    (numbers, or times as epoch milliseconds), or on a scale of no ``type``
    (``kind``), the categories of an axis of categories in their bands'
    order, each once, None placing the missing category."""
    if domain is None:
        return None
    if isinstance(domain, str) or not listlike(domain):
        raise ChartError(
            f"{role}: expected (low, high), or the categories in their order; "
            f"received {shown(domain)}"
        )
    values = list(domain)
    # None is the missing category, which a list of categories may place.
    if values and (isinstance(values[0], str) or values[0] is None):
        if kind is not None:
            raise ChartError(
                f"{role}: lists categories, which order an axis of categories; a "
                f"{shown(kind)} axis takes (low, high), such as (0, 100)"
            )
        # Checked whole first (a clustermap's axes list every row), then one by
        # one for what is wrong, or for names of a subclass of str to convert.
        if set(map(type, values)) <= _CATEGORY_TYPES and len(set(values)) == len(values):
            return values
        seen: set[str | None] = set()
        for i, value in enumerate(values):
            if not (isinstance(value, str) or value is None):
                raise ChartError(
                    f"{role}[{i}]: expected a category's name, or None for the missing "
                    f"category; received {shown(value)}"
                )
            if value in seen:
                raise ChartError(
                    f"{role}[{i}]: {shown(value)} is listed twice; list each category once"
                )
            seen.add(value)
        return [None if value is None else str(value) for value in values]
    if len(values) != 2:
        raise ChartError(
            f"{role}: expected (low, high), or the categories in their order; "
            f"received {shown(domain)}"
        )
    return [_instant(value, f"{role}[{i}]") for i, value in enumerate(values)]


def band_order(order: Any, domain: Any, kind: str | None, role: str) -> str | None:
    """A position scale's ``order`` as the spec takes it: ``"rows"``, bands of
    categories in the order the marks' rows give them, which is the band
    order as a ``domain`` list is, and so takes neither a domain nor a
    ``type`` (``kind``) of numbers or times."""
    if order is None:
        return None
    if order != "rows":
        raise ChartError(f'{role}: expected "rows"; received {shown(order)}')
    if domain is not None:
        raise ChartError(
            f'{role}: "rows" orders bands by the rows, and domain lists them; give one'
        )
    if kind is not None:
        raise ChartError(
            f"{role}: orders bands of categories, and a {shown(kind)} axis has none; drop order"
        )
    return order


def check_band_orders(spec: Mapping[str, Any]) -> None:
    """Refuses a band order given twice: by the chart's ``x`` and its
    ``scales["x"]``, one listing ``domain`` and the other ``order="rows"``
    (and so for y and y_right), which are one setting."""
    scales = spec.get("scales") or {}
    for key, name in (("x", "x"), ("y", "y"), ("yRight", "y_right")):
        short = (name, spec.get(key) or {})
        scale = (f"scales.{name}", scales.get(key) or {})
        for (at, ordered), (other, listing) in ((scale, short), (short, scale)):
            if "order" in ordered and "domain" in listing:
                raise ChartError(
                    f'{at}.order: "rows" orders bands by the rows, and {other}.domain lists '
                    "them; give one",
                    path=f"{at}.order",
                )


def _interval(value: Any, role: str) -> Any:
    """A time interval as the spec takes it: calendar steps, or elapsed milliseconds."""
    if isinstance(value, np.timedelta64):
        # Of a fixed length alone (months and years are calendar steps),
        # straight to milliseconds: a timedelta keeps whole microseconds alone.
        milliseconds = duration_ms(value)
        if milliseconds is None:
            raise ChartError(
                f"{role}: expected an elapsed time; received {shown(value)}; give months and "
                'years as calendar steps ("month", "3 months")'
            )
        if not milliseconds > 0:
            raise ChartError(f"{role}: expected a positive elapsed time; received {shown(value)}")
        return {"milliseconds": milliseconds}
    if isinstance(value, _dt.timedelta):
        milliseconds = value / _dt.timedelta(milliseconds=1)
        if not milliseconds > 0:
            raise ChartError(f"{role}: expected a positive timedelta; received {value!r}")
        return {"milliseconds": milliseconds}
    if isinstance(value, str):
        match = _INTERVAL.match(value.strip())
        if not match or match.group(2) not in _UNITS:
            raise ChartError(
                f'{role}: {shown(value)} is not a time interval; write a unit ("hour", "day", '
                '"week", "month", "quarter", "year"), a count and a unit ("6 hours", '
                '"15 minutes"), or a timedelta for elapsed time'
            )
        step = int(match.group(1) or 1)
        unit = match.group(2)
        if step < 1:
            raise ChartError(
                f"{role}: {shown(value)} steps by {step}; give a count of 1 or more, "
                'such as "6 hours"'
            )
        return {"unit": unit, "step": step} if step != 1 else {"unit": unit}
    _number(value, role, positive=True)
    return value


@refuses
@dataclass(frozen=True)
class Fiscal:
    """A fiscal year: it starts on the first of month ``start`` (1 to 12)
    and is named by the year it ends in (``name="end"``, the default) or
    starts in (``"start"``). ``hg.Format(time=..., fiscal=...)`` writes its
    years and quarters with ``%Y``, ``%y``, and ``%q``, and
    ``hg.Ticks(every="3 months", fiscal=...)`` steps from its first month::

        fiscal = hg.Fiscal(start=7)
        hg.axis(ticks=hg.Ticks(every="3 months", fiscal=fiscal),
                format=hg.Format(time="FY%y Q%q", fiscal=fiscal))
    """

    _: KW_ONLY
    start: int
    name: Literal["end", "start"] | None = None

    def __post_init__(self) -> None:
        if isinstance(self.start, bool) or self.start not in range(1, 13):
            raise ChartError(
                f"Fiscal start: expected a month from 1 to 12; received {shown(self.start)}"
            )
        if self.name is not None:
            _choice(self.name, ("end", "start"), "Fiscal name")

    def _spec(self) -> dict[str, Any]:
        return {"start": self.start, **({"name": self.name} if self.name is not None else {})}


@refuses
@dataclass
class Ticks:
    """Which ticks an axis draws: about ``count`` round values, fewer where
    their labels would meet, and none finer than ``finest``; one ``every``
    so often (a number on number axes, from ``anchor``; on time axes a
    calendar interval in the chart's time zone, ``"day"`` or ``"6 hours"``,
    or a ``timedelta`` of elapsed time); or exactly ``values`` (numbers or
    datetimes). Category axes take a count only. Give one of them, or
    ``finest`` alone or with a count::

        hg.Ticks(every="6 hours")
        hg.Ticks(values=[15, 95])
        hg.Ticks(finest=1)  # whole numbers
        hg.Ticks(count=6, finest="month")

    ``finest`` is a step on number axes, the ticks its multiples from 0, or
    on time axes a calendar unit (``"day"``, ``"week"``, ``"month"``,
    ``"quarter"``), the ticks on its boundaries. Weeks start on the chart's
    ``week_start`` (Mondays by default), and quarters in January, April,
    July, and October. Coarser ticks keep to them: 1, 2, 5, 10, ... steps,
    and week starts a few weeks apart, never month starts. Log and category
    axes take none. Automatic ticks step by months, not quarters; ticks
    asked to be quarters (``every="quarter"``, ``finest="quarter"``) read
    "Q1 2025 · Q2", or as a format writes them (``%q`` the quarter).

    Steps of months and years start in January, or with ``fiscal`` (an
    ``hg.Fiscal``) in its year's first month. Quarters are calendar
    quarters and take no ``fiscal``: step fiscal quarters by ``"3 months"``.
    """

    _: KW_ONLY
    count: int | None = None
    finest: float | TimeUnit | None = None
    every: float | str | _dt.timedelta | np.timedelta64 | None = None
    anchor: float | _dt.datetime | None = None
    values: Sequence[Any] | None = None
    fiscal: Fiscal | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        given = [name for name in ("count", "every", "values") if getattr(self, name) is not None]
        chosen = [name for name in given if name != "count"]
        if self.finest is not None:
            if chosen:
                raise ChartError(
                    f"Ticks finest: {chosen[0]} chooses the ticks, and finest limits automatic "
                    "ones; drop one of them"
                )
            finest = self.finest
            unit = isinstance(finest, str) and finest in _UNITS
            step = (
                not isinstance(finest, (str, bool))
                and is_number(finest)
                and math.isfinite(finest)
                and finest > 0
            )
            if not (unit or step):
                raise ChartError(
                    f"Ticks finest: {shown(finest)} is not a step above 0 or a time unit; "
                    f"give a positive finite step, or one of {listed(_UNITS)}"
                )
        elif len(given) != 1:
            raise ChartError(
                "Ticks: give one of count, every, or values, or finest; "
                f"received {listed(given) or 'none'}"
            )
        if self.count is not None:
            _number(self.count, "Ticks count", positive=True)
        automatic = "both count and finest" if self.count is not None else "finest"
        if self.anchor is not None and self.every is None:
            # Calendar steps start at calendar boundaries, so a unit's every takes no anchor either.
            correction = (
                "drop anchor"
                if isinstance(self.finest, str)
                else f"drop anchor, or replace {automatic} with every"
                if self.finest is not None
                else "give every or drop anchor"
            )
            raise ChartError(f"Ticks anchor: starts the steps of every; {correction}")
        if isinstance(self.every, str) and self.anchor is not None:
            raise ChartError(
                "Ticks anchor: calendar steps start at calendar boundaries; drop anchor, "
                "or step by a timedelta"
            )
        self.fiscal = _built(self.fiscal, Fiscal, "Ticks fiscal")
        if self.fiscal is not None:
            if not isinstance(self.every, str):
                correction = (
                    f'drop fiscal, or replace {automatic} with every="3 months"'
                    if self.finest is not None
                    else 'give every="3 months", or drop fiscal'
                )
                raise ChartError(
                    "Ticks fiscal: fiscal years step through time, by calendar months or years; "
                    f"{correction}"
                )
            unit = _interval(self.every, "Ticks every")["unit"]
            if unit == "quarter":
                raise ChartError(
                    "Ticks fiscal: quarters start in January; for fiscal quarters step by "
                    '"3 months" with fiscal, and write them with '
                    'hg.Format(time="Q%q %Y", fiscal=...)'
                )
            if unit not in ("month", "year"):
                raise ChartError(
                    "Ticks fiscal: fiscal years start months and years; step by months or "
                    "years, or drop fiscal"
                )

    def _spec(self) -> Any:
        if self.finest is not None:
            # An object whenever finest is given: a bare count would drop it.
            return {
                **({"count": self.count} if self.count is not None else {}),
                "finest": self.finest,
            }
        if self.count is not None:
            return self.count
        if self.values is not None:
            if isinstance(self.values, (str, bytes)) or not isinstance(self.values, Sequence):
                raise ChartError(f"Ticks values: expected a list; received {shown(self.values)}")
            return {
                "values": [
                    value if isinstance(value, str) else _instant(value, f"Ticks values[{i}]")
                    for i, value in enumerate(self.values)
                ]
            }
        spec: dict[str, Any] = {"every": _interval(self.every, "Ticks every")}
        if self.anchor is not None:
            spec["anchor"] = _instant(self.anchor, "Ticks anchor")
        if self.fiscal is not None:
            spec["fiscal"] = _spec(self.fiscal)
        return spec


def ticks_spec(value: Any, role: str) -> Any:
    """Ticks as the spec takes them: a count, or an ``hg.Ticks`` (or a dict of its options)."""
    if value is None:
        return None
    if callable(value):
        raise ChartError(
            f"{role}: Python functions cannot travel in a chart; give a count or hg.Ticks"
        )
    if is_number(value) and not isinstance(value, bool):
        _number(value, role, positive=True)
        return value
    return built_spec(value, Ticks, role)


def _check_number_pattern(pattern: str, role: str) -> None:
    match = _NUMBER.match(pattern)
    if not match:
        raise ChartError(
            f"{role}: {shown(pattern)} is not a number pattern herceg reads; write "
            '[sign][,][.precision][~][type] with type d, f, e, g, s, or %, such as ",.2f"'
        )
    # d3-format's bounds, which are Intl's; a pattern without a type is "g".
    kind = match.group(5) or "g"
    precision = match.group(3)
    if precision is None:
        return
    if kind in ("g", "s") and not 1 <= int(precision) <= 21:
        raise ChartError(
            f"{role}: {shown(pattern)} asks for {int(precision)} significant digits; give 1 to 21"
        )
    if kind in ("f", "e", "%") and int(precision) > 20:
        raise ChartError(
            f"{role}: {shown(pattern)} asks for {int(precision)} decimals; give 0 to 20"
        )


def _check_time_pattern(pattern: str, role: str) -> None:
    for found in _DIRECTIVE.finditer(pattern):
        flag, directive = found.group(1), found.group(2)
        number = directive != "" and directive in _NUMBER_DIRECTIVES
        if not (number or (directive != "" and directive in _NAME_DIRECTIVES)) or (
            flag and not number
        ):
            raise ChartError(
                f"{role}: {shown(found.group(0))} at character {found.start() + 1} of "
                f"{shown(pattern)} is not a time directive herceg reads; use %Y %y %q %m %d %e "
                '%H %I %M %S %L %p %a %A %b %B %z, "-" for no padding (%-d), and %% for "%"'
            )


#: Units lengths of time are in, for ``hg.Format(duration=...)``.
DurationUnit = Literal[
    "nanosecond", "microsecond", "millisecond", "second", "minute", "hour", "day"
]
_DURATION_UNITS = ("nanosecond", "microsecond", "millisecond", "second", "minute", "hour", "day")
#: The keys that tell a format's forms apart; a dict without one is Intl options.
FORMS = frozenset(("number", "time", "duration", "si", "binary"))

#: Intl.NumberFormat options, as herceg's spec reader knows them.
_NUMBER_FORMAT = frozenset(
    ("localeMatcher", "numberingSystem", "style", "currency", "currencyDisplay")
    + ("currencySign", "unit", "unitDisplay", "notation", "compactDisplay", "signDisplay")
    + ("useGrouping", "minimumIntegerDigits", "minimumFractionDigits", "maximumFractionDigits")
    + ("minimumSignificantDigits", "maximumSignificantDigits", "roundingMode")
    + ("roundingPriority", "roundingIncrement", "trailingZeroDisplay")
)
#: Intl.DateTimeFormat options, likewise.
_TIME_FORMAT = frozenset(
    ("localeMatcher", "numberingSystem", "calendar", "timeZone", "hour12", "hourCycle")
    + ("formatMatcher", "dateStyle", "timeStyle", "weekday", "era", "year", "month", "day")
    + ("dayPeriod", "hour", "minute", "second", "fractionalSecondDigits", "timeZoneName")
)


def _check_format(format: dict[str, Any] | None, role: str, known: frozenset[str]) -> None:
    """Refuses Intl options that do not exist, which Intl would silently ignore."""
    if format is not None and not isinstance(format, Mapping):
        raise ChartError(f"{role}: expected a dict of Intl options; received {shown(format)}")
    unknown = [key for key in format or () if key not in known]
    if unknown:
        raise ChartError(f"{role}: {shown(unknown[0])} is not an Intl format option")


@refuses
@dataclass
class Format:
    """How values are written, in one of these forms:

    - ``number``, a d3-format pattern (``",.2f"``, ``".1%"``, ``"~s"``),
      with ``prefix`` and ``suffix`` text around it:
      ``hg.Format(number=".3~s", suffix=" req/s")`` writes 1234 as "1.23k req/s";
    - ``time``, a strftime pattern (``"%b %d %H:%M"``, ``"%-d %b"``) in the
      chart's time zone, whose ``%q`` is the quarter; with ``fiscal`` (an
      ``hg.Fiscal``), ``%Y``, ``%y``, and ``%q`` write the fiscal year and
      its quarter;
    - ``duration``, the unit of values that are lengths of time, written in
      their largest units: ``hg.Format(duration="millisecond")`` writes
      66000 as "1m 6s", at most ``max_units`` units (2 by default), the last
      with ``decimals`` (0 by default);
    - ``si`` or ``binary``, a unit written after an SI prefix (thousands, n
      to E) or a binary one (1,024s, Ki to Ei): ``hg.Format(si="B")``
      writes 1500000 as "1.5 MB", ``hg.Format(binary="B")`` 1572864 as
      "1.5 MiB"; ``decimals`` given are kept, else up to 1.

    Intl options are a dict of their own names, ``{"maximumFractionDigits": 1}``."""

    _: KW_ONLY
    number: str | None = None
    time: str | None = None
    duration: DurationUnit | None = None
    si: str | None = None
    binary: str | None = None
    max_units: int | None = None
    decimals: int | None = None
    prefix: str | None = None
    suffix: str | None = None
    fiscal: Fiscal | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        given = [
            name
            for name in ("number", "time", "duration", "si", "binary")
            if getattr(self, name) is not None
        ]
        if len(given) != 1:
            raise ChartError("Format: give number, time, duration, si, or binary, one of them")
        form = given[0]
        for name in ("number", "time", "si", "binary", "prefix", "suffix"):
            value = getattr(self, name)
            if value is not None and not isinstance(value, str):
                raise ChartError(f"Format {name}: expected text; received {shown(value)}")
        if self.number is not None:
            _check_number_pattern(self.number, "Format number")
        if self.time is not None:
            _check_time_pattern(self.time, "Format time")
        if self.duration is not None and self.duration not in _DURATION_UNITS:
            raise ChartError(
                f"Format duration: expected one of {listed(_DURATION_UNITS)}; "
                f"received {shown(self.duration)}"
            )
        for name, forms, fix in (
            ("max_units", ("duration",), "describes durations; give duration, or drop max_units"),
            (
                "decimals",
                ("duration", "si", "binary"),
                'goes with duration, si, or binary; a number pattern gives its precision (".2f")',
            ),
            ("prefix", ("number",), "text around numbers goes with a number pattern; give number"),
            ("suffix", ("number",), "text around numbers goes with a number pattern; give number"),
        ):
            if getattr(self, name) is not None and form not in forms:
                raise ChartError(f"Format {name}: {fix}")
        for name, low, high, what in (
            ("max_units", 1, 7, "a whole number of units from 1 to 7"),
            ("decimals", 0, 20, "a whole number from 0 to 20"),
        ):
            value = getattr(self, name)
            if value is not None and (
                isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high
            ):
                raise ChartError(f"Format {name}: expected {what}; received {shown(value)}")
        self.fiscal = _built(self.fiscal, Fiscal, "Format fiscal")
        if self.fiscal is not None and self.time is None:
            raise ChartError(
                "Format fiscal: numbers have no fiscal year; give time, or drop fiscal"
            )

    def _spec(self) -> dict[str, Any]:
        spec = {
            "number": self.number,
            "time": self.time,
            "duration": self.duration,
            "si": self.si,
            "binary": self.binary,
            "maxUnits": self.max_units,
            "decimals": self.decimals,
            "prefix": self.prefix,
            "suffix": self.suffix,
            "fiscal": None if self.fiscal is None else _spec(self.fiscal),
        }
        return {key: value for key, value in spec.items() if value is not None}


def _flags(options: Any, owner: str, names: Sequence[str]) -> None:
    """Refuses those of an object's options `names` that are not None, True, or False."""
    for name in names:
        value = getattr(options, name)
        if value is not None and not isinstance(value, bool):
            raise ChartError(f"{owner} {name}: expected True or False; received {shown(value)}")


def format_spec(value: Any, role: str) -> Any:
    """A format as the spec takes it: Intl options (a dict of Intl names), or
    an ``hg.Format`` (or a dict of its keyword arguments)."""
    if value is None:
        return None
    if callable(value):
        raise ChartError(
            f"{role}: Python functions cannot travel in a chart; give hg.Format or Intl options"
        )
    if isinstance(value, Format):
        return placed(role, value._spec)
    if isinstance(value, Mapping) and set(value) & FORMS:
        return placed(role, lambda: _built(value, Format, role)._spec())
    if isinstance(value, Mapping):
        # Intl's options, each a word, a number, or a flag.
        for key, option in value.items():
            if not isinstance(key, str) or not (
                isinstance(option, (str, bool)) or (is_number(option) and math.isfinite(option))
            ):
                raise ChartError(
                    f"{role}: Intl options are names of text, numbers, or True or False; "
                    f"received {shown(key)}: {shown(option)}"
                )
        return dict(value)
    raise ChartError(
        f"{role}: expected hg.Format or a dict of Intl options; received {shown(value)}"
    )


@refuses
@dataclass
class Tick:
    """Tick marks: ``direction`` out from the plot (``"out"``, the default),
    in over it (``"in"``), or across the axis line (``"cross"``), and their
    ``length`` in pixels."""

    _: KW_ONLY
    direction: Literal["out", "in", "cross"] | None = None
    length: float | None = None

    def __post_init__(self) -> None:
        if self.direction is not None:
            _choice(self.direction, ("out", "in", "cross"), "Tick direction")
        if self.length is not None:
            _number(self.length, "Tick length")


@refuses
@dataclass
class TickLabels:
    """How tick labels are placed: ``rotation`` in degrees clockwise, from
    -90 to 90 (a list tries each angle in turn, keeping the first at which
    labels fit), what
    labels that would overlap do (``overlap``: ``"show"``, ``"hide"``,
    ``"stagger"``, ``"wrap"``), their ``row`` (0 by the axis line, 1
    beyond), ``priority`` where they overlap, and whether labels repeating
    the one before them show (``duplicates``). On time axes the first label
    is written whole, with its year and a time of day's date ("Feb 2024 |
    Mar | Apr"), so the axis says which year and day it shows;
    ``context=False`` writes it as the others are. ``inside=True`` draws them
    inside the plot beside their ticks, taking no room outside it. Flat
    labels, inside or out, stand at their ticks along the axis as
    ``style``'s ``tick_label`` aligns them: its ``align`` on x, its
    ``vertical_align`` on y; centered by default. ``gap``
    is the pixels between them and their tick's end on their side (the
    axis line where the tick does not reach it): below an axis to the line
    they hang from, above it to their last line's box, beside it to their
    near end. Without it, labels outside the plot stand max(8, round(0.65
    em)) px from the line, and farther by how far outward ticks reach past
    5 px, on x and y alike; inside it, 4 px past the ticks. ``ends`` says
    what labels whose painted extent would cross the chart's edge do (or,
    in panels among others, the gap to a neighbour): ``"room"`` (the
    default) widens the margin, narrowing the plots, and margins only grow
    while the chart's size and options stay; ``"hide"`` leaves them out
    with their tick marks, keeping their grid lines, and widens nothing for
    them, which suits axes whose domain moves. Colorbars take none of
    ``inside``, ``gap``, and ``ends``."""

    _: KW_ONLY
    rotation: float | Sequence[float] | None = None
    overlap: TickOverlap | None = None
    row: int | None = None
    priority: float | None = None
    duplicates: Literal["hide", "show"] | None = None
    context: bool | None = None
    inside: bool | None = None
    gap: float | None = None
    ends: TickEnds | None = None

    def __post_init__(self) -> None:
        for name in ("context", "inside"):
            value = getattr(self, name)
            if value is not None and not isinstance(value, bool):
                raise ChartError(
                    f"TickLabels {name}: expected True or False; received {shown(value)}"
                )
        if self.gap is not None:
            _number(self.gap, "TickLabels gap")
        if self.overlap is not None:
            _choice(self.overlap, ("show", "hide", "stagger", "wrap"), "TickLabels overlap")
        if self.duplicates is not None:
            _choice(self.duplicates, ("hide", "show"), "TickLabels duplicates")
        if self.ends is not None:
            _choice(self.ends, ("room", "hide"), "TickLabels ends")
        if self.row is not None and (
            isinstance(self.row, bool) or not isinstance(self.row, int) or self.row < 0
        ):
            raise ChartError(f"TickLabels row: expected 0, 1, 2, ...; received {shown(self.row)}")
        if self.priority is not None and not (
            is_number(self.priority)
            and not isinstance(self.priority, bool)
            and math.isfinite(self.priority)
        ):
            raise ChartError(
                f"TickLabels priority: expected a number; received {shown(self.priority)}"
            )
        turns = (
            self.rotation
            if isinstance(self.rotation, Sequence) and not isinstance(self.rotation, str)
            else [self.rotation]
        )
        for turn in turns:
            if turn is not None and not (
                is_number(turn) and not isinstance(turn, bool) and -90 <= turn <= 90
            ):
                raise ChartError(
                    "TickLabels rotation: expected degrees from -90 (reading up) to 90 "
                    f"(reading down); received {shown(turn)}"
                )

    def _spec(self) -> dict[str, Any]:
        spec = _fields(self)
        rotation = self.rotation
        # A list of angles is tried in turn.
        if isinstance(rotation, Sequence):
            spec["rotation"] = {"candidates": list(rotation)}
        return spec


def _marks(value: Any, kind: type[Any], role: str) -> Any:
    """Tick marks or labels as the spec takes them: ``False`` for none, or the builder's spec."""
    if value is None or value is False:
        return value
    built = _built(value, kind, role)
    return built._spec() if hasattr(built, "_spec") else _spec(built)


@refuses
@dataclass
class TickLayer:
    """A layer of an axis' ticks, beside its own: minor ticks, or a row of
    day boundaries. ``id`` names it ("major" is the axis' own); ``ticks``,
    ``format``, ``tick``, and ``labels`` as an axis takes them (``False``
    for no tick marks or labels), and ``style`` its ``tick`` and
    ``tick_label`` roles::

        hg.TickLayer(id="day", ticks=hg.Ticks(every="day"),
                     format=hg.Format(time="%b %-d"), labels=hg.TickLabels(row=1))
    """

    _: KW_ONLY
    id: str
    ticks: int | Ticks | Mapping[str, Any] | None = None
    format: Format | Mapping[str, Any] | None = None
    tick: Tick | Literal[False] | Mapping[str, Any] | None = None
    labels: TickLabels | Literal[False] | Mapping[str, Any] | None = None
    style: Style | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.id, str) or self.id in ("", "major"):
            raise ChartError(
                f'TickLayer id: expected a name other than "" and "major", the axis\' own ticks; '
                f"received {shown(self.id)}"
            )

    def _spec(self) -> dict[str, Any]:
        spec = {
            "id": self.id,
            "ticks": ticks_spec(self.ticks, "TickLayer ticks"),
            "format": format_spec(self.format, "TickLayer format"),
            "tick": _marks(self.tick, Tick, "TickLayer tick"),
            "labels": _marks(self.labels, TickLabels, "TickLayer labels"),
            "style": style_spec(self.style, "TickLayer style", ("tick", "tick_label")),
        }
        return {key: value for key, value in spec.items() if value is not None}


def scope_spec(scope: Any, role: str) -> Any:
    """A scale's scope as the spec takes it: a name, or a dict naming a
    layout grid and how (``{"layout": "main", "by": "column"}``) or panels
    (``{"panels": ["latency", "errors"]}``)."""
    if scope is None or isinstance(scope, str):
        if scope is not None and scope not in ("chart", "panel", "row", "column"):
            raise ChartError(
                f'{role}: expected "chart", "panel", "row", "column", {{"layout": id, "by": '
                f'"row" or "column"}}, or {{"panels": [ids]}}; received {shown(scope)}'
            )
        return scope
    if isinstance(scope, Mapping):
        at = Role(role, "scope")
        if set(scope) == {"panels"}:
            panels = scope["panels"]
            if not listlike(panels):
                raise at.field("panels").error(
                    f"expected a list of panel ids; received {shown(panels)}"
                )
            for i, panel in enumerate(panels):
                if not isinstance(panel, str):
                    raise (
                        at.field("panels")
                        .index(i)
                        .error(f"expected a panel's id; received {shown(panel)}")
                    )
            return {"panels": list(panels)}
        if set(scope) == {"layout", "by"}:
            layout, by = scope["layout"], scope["by"]
            if not isinstance(layout, str):
                raise at.field("layout").error(f"expected a grid's id; received {shown(layout)}")
            if not (isinstance(by, str) and by in ("row", "column")):
                raise at.field("by").error(f'expected "row" or "column"; received {shown(by)}')
            return {"layout": layout, "by": by}
    raise ChartError(
        f'{role}: expected "chart", "panel", "row", "column", {{"layout": id, "by": "row" or '
        f'"column"}}, or {{"panels": [ids]}}; received {shown(scope)}'
    )


#: Room a scale keeps around its data: ``"auto"`` (the default), a share of
#: its domain on each side, or ``hg.Pixels(n)``; 0 for none.
Padding = Union[Literal["auto"], float, "Pixels"]


def padding_spec(value: Any, role: str) -> Any:
    """A scale's ``padding`` as the spec takes it."""
    if value is None or value == "auto":
        return value
    if is_number(value) and not isinstance(value, bool):
        if not 0 <= float(value) < 0.5:
            raise ChartError(
                f"{role}: expected a share of the domain from 0 up to 0.5, not 0.5; "
                f"received {shown(value)}"
            )
        return float(value)
    from ._encoding import length_spec

    return length_spec(value, role)


@refuses
@dataclass
class Scale:
    """A position scale's settings in the chart's ``scales``: ``"x"``,
    ``"y"``, and ``"y_right"``, over the short forms ``x=``, ``y=``,
    ``y_right=``, and position scales of the chart's own under other
    names (with a ``type``), which marks name in ``hg.DataPosition``.
    ``padding`` is the room it keeps around its data: ``"auto"`` (the
    default) as much as marks draw past their data (points' and markers'
    radius and outline, bar labels and widths; plain lines none), a share
    of the domain at each end (``0.05``), ``hg.Pixels(n)`` at each end, or
    ``0`` for none. Padding given also widens a ``domain`` set and a zoomed
    view; ``"auto"`` leaves those exact. ``domain`` is the scale's ends,
    ``(low, high)``, or for ``"x"`` and ``"y"`` over categories, the
    categories in their bands' order, which ``order="rows"`` takes from the
    rows instead (see ``hg.AxisOptions``). ``tooltip_format`` writes one
    value of a scale of the chart's own in tooltips, the keyboard, and
    crosshair labels, over its column's format (its axis' ``format`` writes
    tick labels alone). Scales of categories are ``hg.OrdinalScale``."""

    _: KW_ONLY
    type: Literal["linear", "log", "time"] | None = None
    domain: Sequence[Any] | None = None
    order: Literal["rows"] | None = None
    nice: bool | None = None
    zero: bool | None = None
    scope: Scope | None = None
    padding: Padding | None = None
    tooltip_format: Format | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        if self.type is not None:
            _choice(self.type, ("linear", "log", "time"), "Scale type")
        padding_spec(self.padding, "Scale padding")
        band_order(self.order, self.domain, self.type, "Scale order")
        scope_spec(self.scope, "Scale scope")
        for name in ("nice", "zero"):
            value = getattr(self, name)
            if value is not None and not isinstance(value, bool):
                raise ChartError(f"Scale {name}: expected True or False; received {shown(value)}")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "type": self.type,
            "domain": position_domain(self.domain, "Scale domain", self.type),
            "order": band_order(self.order, self.domain, self.type, "Scale order"),
            "nice": self.nice,
            "zero": self.zero,
            "scope": scope_spec(self.scope, "Scale scope"),
            "padding": padding_spec(self.padding, "Scale padding"),
            "tooltipFormat": format_spec(self.tooltip_format, "Scale tooltip_format"),
        }
        return {key: value for key, value in spec.items() if value is not None}


@refuses
@dataclass
class OrdinalScale:
    """A scale of categories in the chart's ``scales``, which gives every
    value one output (a color, shape, dash, or number) in every mark and
    panel reading it, from any data, and keeps it while the data streams.

    Under the name ``"color"`` it colors every mark's series and color
    columns. Under another, marks read it by name:
    ``color=hg.Channel(field="region", scale="region")`` for a column's
    values, ``hg.Channel(series=True, scale="fit")`` for the series' names
    (which joins marks of different data, a line and the band around it,
    in one legend entry). Without ``scales``, a value's color follows its
    column of its data, in every mark and panel reading it.

    ``map`` fixes outputs by value; others take the theme's palette by
    their place in the ``domain``: the given values in that order (others
    take ``unknown``; legends list every one, drawn or not), or else the
    columns' values, a categorical's own order first. None in the domain
    places the missing category of columns whose display includes it
    (``hg.FieldDisplay(include_missing_category=True)``); left out of a
    domain, it takes ``unknown``, as other values do. With
    ``scope="panel"``, each panel maps its own values.

    The series of several value columns split by a series column stand for
    pairs of the two, which ``domain`` and ``map`` name by their parts,
    ``hg.SeriesPair("cost", "South")``, never by the text their names write::

        hg.OrdinalScale(map={hg.SeriesPair("cost", "South"): "#e0464f", "North": "#4269ad"})
    """

    _: KW_ONLY
    domain: Sequence[str | SeriesPair | None] | None = None
    map: Mapping[str | SeriesPair, Any] | None = None
    unknown: Any = None
    scope: Literal["chart", "panel"] | None = None

    def __post_init__(self) -> None:
        if self.scope is not None:
            _choice(self.scope, ("chart", "panel"), "OrdinalScale scope")
        if self.domain is not None and (
            not listlike(self.domain)
            or any(not (isinstance(v, (str, SeriesPair)) or v is None) for v in self.domain)
        ):
            raise ChartError(
                "OrdinalScale domain: a scale of categories' domain is their values, such as "
                '["A", "B"], None for the missing category, and hg.SeriesPair(column, value) '
                f"for a pair; received {shown(self.domain)}"
            )
        for i, value in enumerate(self.domain or ()):
            if isinstance(value, SeriesPair):
                _check_pair(value, f"OrdinalScale domain[{i}]")
        if self.map is not None and not isinstance(self.map, Mapping):
            raise ChartError(
                'OrdinalScale map: expected a dict of outputs by value, such as {"A": "#00ab41"}; '
                f"received {shown(self.map)}"
            )
        if self.map is not None and None in self.map:
            raise ChartError(
                "OrdinalScale map: None names no category; place the missing category with "
                "None in domain, or give its column's display a missing color"
            )
        for key in self.map or {}:
            if isinstance(key, SeriesPair):
                _check_pair(key, f"OrdinalScale map[{shown(key)}]")
            elif not isinstance(key, str):
                raise ChartError(
                    "OrdinalScale map: its keys are categories and hg.SeriesPair(column, value); "
                    f"received {shown(key)}"
                )

    def _spec(self) -> dict[str, Any]:
        out: dict[str, Any] = {"type": "ordinal"}
        if self.scope is not None:
            out["scope"] = self.scope
        if self.domain is not None:
            out["domain"] = [_ordinal_value(value) for value in self.domain]
        if self.map is not None and any(isinstance(key, SeriesPair) for key in self.map):
            # Pairs are named by their parts, which only entries can hold.
            out["map"] = [[_ordinal_value(key), _output(value)] for key, value in self.map.items()]
        elif self.map is not None:
            out["map"] = {str(key): _output(value) for key, value in self.map.items()}
        if self.unknown is not None:
            out["unknown"] = _output(self.unknown, "OrdinalScale unknown")
        return out


def _check_pair(pair: SeriesPair, role: str) -> None:
    """Refuses a pair whose parts are not a column's name and a value (or None)."""
    if not isinstance(pair.field, str) or not (pair.value is None or isinstance(pair.value, str)):
        raise ChartError(
            f"{role}: expected hg.SeriesPair(column, value), a value a string or None; "
            f"received {shown(pair)}"
        )


def _ordinal_value(value: str | SeriesPair | None) -> Any:
    """A scale's value as the spec writes it: a pair as ``{ field, value }``."""
    if isinstance(value, SeriesPair):
        return {"field": value.field, "value": value.value}
    return value


@dataclass(frozen=True)
class IdentityScale:
    """A scale that maps nothing: each row's value is the channel's output
    (a color for colors, a shape's name, an area in square pixels for
    sizes, 0 to 1 for opacities), checked as constants are. Its values split
    no series and make no legend entries. Under a name in the chart's
    ``scales``, or in place as ``hg.Channel(field=..., scale=hg.IdentityScale())``."""

    def _spec(self) -> dict[str, Any]:
        return {"type": "identity"}


_HEX = re.compile(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})")


@refuses
@dataclass
class ChannelScale:
    """A continuous scale in the chart's ``scales``, mapping a number or
    datetime column onto a channel's outputs: widths, opacities, sizes, or
    colors. Marks read it by name, as
    ``hg.Channel(field="age", scale="fade")``, in ``encode``.

    ``range`` is the outputs at the domain's ends: two numbers, or two or
    more colors (hex, or ``var()``) spread evenly along it. ``domain``
    defaults to the extent of every column read through the scale, in
    every mark. ``type`` is ``"linear"``, ``"log"`` (of positive values),
    or ``"sqrt"`` (of values from 0). Values past the domain extend it,
    kept within the channel's limits (opacities from 0 to 1), or with
    ``clamp=True`` take its ends' outputs; colors stay at the ends.
    Missing values, and values the type cannot take, have no output: the
    mark's own paint, or for points, no point."""

    _: KW_ONLY
    range: Sequence[Any]
    type: Literal["linear", "log", "sqrt"] = "linear"
    domain: Sequence[float] | None = None
    clamp: bool | None = None

    def __post_init__(self) -> None:
        _choice(self.type, ("linear", "log", "sqrt"), "ChannelScale type")
        finite = lambda v: is_number(v) and not isinstance(v, bool) and math.isfinite(v)  # noqa: E731
        stops = list(self.range) if listlike(self.range) else None
        if stops and all(finite(v) for v in stops):
            if len(stops) != 2:
                raise ChartError(
                    "ChannelScale range: a range of numbers is (low, high); "
                    f"received {shown(self.range)}"
                )
        elif (
            not stops
            or len(stops) < 2
            or any(
                # As the engine reads stops: no space around them.
                not (isinstance(v, str) and (_HEX.fullmatch(v) or re.search(r"\bvar\(", v)))
                for v in stops
            )
        ):
            raise ChartError(
                "ChannelScale range: expected two numbers, or two or more colors (hex, or "
                f'var()), such as ("#f7fbff", "#08306b"); received {shown(self.range)}'
            )
        if self.domain is not None:
            low = 0 if self.type == "sqrt" else None
            valid = (
                listlike(self.domain)
                and len(self.domain) == 2
                and all(finite(v) for v in self.domain)
                and self.domain[0] != self.domain[1]
                and all(
                    v > 0 if self.type == "log" else low is None or v >= low for v in self.domain
                )
            )
            if not valid:
                which = {"log": "positive ", "sqrt": "non-negative "}.get(self.type, "")
                raise ChartError(
                    f"ChannelScale domain: expected two different {which}finite numbers; "
                    f"received {shown(self.domain)}"
                )
        if self.clamp is not None and not isinstance(self.clamp, bool):
            raise ChartError(
                f"ChannelScale clamp: expected True or False; received {shown(self.clamp)}"
            )

    def _spec(self) -> dict[str, Any]:
        out: dict[str, Any] = {"type": self.type}
        if self.domain is not None:
            out["domain"] = [float(v) for v in self.domain]
        out["range"] = [float(v) if is_number(v) else v for v in self.range]
        if self.clamp is not None:
            out["clamp"] = self.clamp
        return out


def _output(value: Any, role: str = "OrdinalScale map") -> Any:
    """A scale's output: a color, a shape, a dash, or a number."""
    if isinstance(value, (list, tuple)):
        if not all(is_number(step) and not isinstance(step, bool) for step in value):
            raise ChartError(f"{role}: a dash is a list of lengths; received {shown(value)}")
        return [float(step) for step in value]
    if isinstance(value, bool) or not (isinstance(value, str) or is_number(value)):
        raise ChartError(
            f"{role}: expected a color, a shape, a dash, or a number; received {shown(value)}"
        )
    return value


def scales_spec(value: Any) -> Any:
    """A chart's ``scales`` as the spec takes them: ``hg.Scale`` for the
    positions ``"x"``, ``"y"``, and ``"y_right"``; under other names
    ``hg.OrdinalScale`` (or a dict of its options) for scales of
    categories, ``hg.ChannelScale`` (or a dict with a ``range``) for
    channels read from numbers, ``hg.IdentityScale``, or an ``hg.Scale``
    of a ``type``."""
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise ChartError(
            f'Chart scales: expected a dict such as {{"y": hg.Scale(...)}}; received {shown(value)}'
        )
    names = {"x": "x", "y": "y", "y_right": "yRight"}
    out = {}
    for name, scale in value.items():
        if not isinstance(name, str) or not name:
            raise ChartError(
                f"Chart scales: expected scales' names; received the key {shown(name)}"
            )
        key = names.get(name, name)
        out[key] = located(key_path(None, name), functools.partial(_scale_spec, name, scale))
    return out


def _scale_spec(name: str, scale: Any) -> Any:
    """One of a chart's ``scales`` as the spec takes it (see `scales_spec`)."""
    role = f"Chart scales {name}"
    if name in ("x", "y", "y_right"):
        if isinstance(scale, (OrdinalScale, ChannelScale)):
            raise ChartError(
                f"{role}: places values on an axis; give an hg.Scale, or name the "
                f"{type(scale).__name__} otherwise"
            )
        return built_spec(scale, Scale, role)
    if isinstance(scale, ChannelScale) or (isinstance(scale, Mapping) and "range" in scale):
        return built_spec(scale, ChannelScale, role)
    if isinstance(scale, IdentityScale) or (
        isinstance(scale, Mapping) and scale.get("type") == "identity"
    ):
        if isinstance(scale, Mapping) and set(scale) != {"type"}:
            raise ChartError(f"{role}: an identity scale has no settings; give hg.IdentityScale()")
        return IdentityScale()._spec()
    if isinstance(scale, Scale) or (
        isinstance(scale, Mapping) and scale.get("type") in ("linear", "log", "time")
    ):
        scale = _built(scale, Scale, role)
        if scale.type is None:
            raise ChartError(
                f"{role}: a position scale of the chart's own says its type; give "
                'type="linear", "log", or "time", or an hg.OrdinalScale for categories'
            )
        return scale._spec()
    return built_spec(scale, OrdinalScale, role)


@refuses
@dataclass
class ScaleRef:
    """A scale a guide shows: one a mark owns, by the mark's ``id``
    (``mark``) and the ``channel`` (``"series"`` colors, a ``"color"``
    field's ramp or colors, which are its series' where ``color=`` splits
    them, ``"size"``, or ``"symbol"``), or one of the chart's ``scales`` by
    name (``scale``), with every value any mark reads through it. Guides
    naming a mark show it whatever its ``legend`` setting."""

    _: KW_ONLY
    mark: str | None = None
    channel: Channel | None = None
    scale: str | None = None

    def __post_init__(self) -> None:
        if self.scale is not None:
            if self.mark is not None or self.channel is not None:
                raise ChartError(
                    "ScaleRef: a mark's scale (mark, channel) or a scale's name, not both"
                )
            if not isinstance(self.scale, str) or not self.scale:
                raise ChartError(
                    f"ScaleRef scale: expected a scale's name; received {shown(self.scale)}"
                )
            return
        if not isinstance(self.mark, str) or not self.mark:
            raise ChartError(f"ScaleRef mark: expected a mark's id; received {shown(self.mark)}")
        _choice(self.channel, ("series", "color", "size", "symbol"), "ScaleRef channel")


@refuses
@dataclass(frozen=True)
class MarkRef:
    """A mark a legend lists whole, by its ``id``: its series, or for an
    annotation, what its label names."""

    mark: str

    def __post_init__(self) -> None:
        if not isinstance(self.mark, str) or not self.mark:
            raise ChartError(f"MarkRef mark: expected a mark's id; received {shown(self.mark)}")


def include_spec(value: Any, role: str) -> Any:
    """A legend's ``include`` or ``exclude`` as the spec takes it:
    ``hg.ScaleRef`` and ``hg.MarkRef`` (or dicts of their options), in
    order; an ``include`` of ``[]`` for its own entries alone."""
    if value is None:
        return None
    if isinstance(value, (str, Mapping)) or not isinstance(value, Sequence):
        raise ChartError(
            f"{role}: expected a list of hg.ScaleRef and hg.MarkRef; received {shown(value)}"
        )
    out = []
    for i, ref in enumerate(value):
        marked = isinstance(ref, MarkRef) or (isinstance(ref, Mapping) and set(ref) == {"mark"})
        out.append(_spec(_built(ref, MarkRef if marked else ScaleRef, f"{role}[{i}]")))
    return out


@refuses
@dataclass(frozen=True)
class LegendTarget:
    """What a legend entry of your own hides and shows besides whole marks
    (named by id): the rows of ``mark`` whose ``field`` holds one of
    ``values``, or with ``scale`` (and no mark), the ``values`` of one of
    the chart's scales in every mark reading it, a pair's by its parts
    (``hg.SeriesPair("cost", "South")``). ``None`` among ``values`` names
    rows missing a value (a series column's: the missing category's
    series), or a scale's missing category."""

    _: KW_ONLY
    values: Sequence[str | SeriesPair | None]
    mark: str | None = None
    field: str | None = None
    scale: str | None = None

    def __post_init__(self) -> None:
        # A list, not an iterator, which checking would use up.
        if (
            isinstance(self.values, (str, bytes))
            or not isinstance(self.values, Sequence)
            or any(v is not None and not isinstance(v, (str, SeriesPair)) for v in self.values)
        ):
            raise ChartError(
                "LegendTarget values: expected a list of values (text, or None for rows missing "
                f"one); received {shown(self.values)}"
            )
        for i, value in enumerate(self.values):
            if isinstance(value, SeriesPair):
                _check_pair(value, f"LegendTarget values[{i}]")
                if self.scale is None:
                    raise ChartError(
                        f"LegendTarget values[{i}]: a column's rows hold values, not pairs; "
                        "give the value, or target the pair through its scale with scale="
                    )
        for name in ("mark", "field", "scale"):
            value = getattr(self, name)
            if value is not None and not (isinstance(value, str) and value):
                raise ChartError(f"LegendTarget {name}: expected a name; received {shown(value)}")
        if (self.scale is None) == (self.mark is None) or (self.mark is not None) != (
            self.field is not None
        ):
            raise ChartError("LegendTarget: give mark and field, or scale, with values")

    def _spec(self) -> dict[str, Any]:
        spec: dict[str, Any] = (
            {"scale": self.scale}
            if self.scale is not None
            else {"mark": self.mark, "field": self.field}
        )
        spec["values"] = [_ordinal_value(value) for value in self.values]
        return spec


@refuses
@dataclass
class Swatch:
    """A legend entry's swatch: a ``"line"`` (``stroke``, ``stroke_width``,
    ``dash``), a ``"rect"`` (``fill``, and ``stroke`` for an outline), a
    ``"symbol"`` (a point's ``symbol``, ``"circle"`` by default, with
    ``fill``, ``stroke``, and ``size``, pixels across), or a ``"composite"``
    of ``parts``; ``opacity`` from 0 to 1. An entry shows a mark's look by
    its ``sample``, a mark that draws it."""

    _: KW_ONLY
    type: Literal["line", "rect", "symbol", "composite"]
    stroke: str | None = None
    fill: str | None = None
    stroke_width: float | None = None
    dash: Dash | None = None
    symbol: SymbolName | None = None
    size: float | None = None
    opacity: float | None = None
    parts: Sequence[Swatch | Mapping[str, Any]] | None = None

    def __post_init__(self) -> None:
        _choice(self.type, tuple(_SWATCH_FIELDS), "Swatch type")
        if self.symbol is not None:
            from ._encoding import SYMBOLS

            _choice(self.symbol, SYMBOLS, "Swatch symbol")
        needs = {"line": "stroke", "rect": "fill", "symbol": "fill", "composite": "parts"}[
            self.type
        ]
        if getattr(self, needs) is None:
            raise ChartError(f"Swatch {needs}: a {self.type} swatch needs {needs}; give it")
        takes = _SWATCH_FIELDS[self.type]
        for name in (
            "stroke",
            "fill",
            "stroke_width",
            "dash",
            "symbol",
            "size",
            "opacity",
            "parts",
        ):
            if getattr(self, name) is not None and name not in takes:
                raise ChartError(
                    f"Swatch {name}: a {self.type} swatch takes {listed(takes)}; drop {name}"
                )
        for name in ("stroke_width", "size"):
            if getattr(self, name) is not None:
                _number(getattr(self, name), f"Swatch {name}")
        if self.opacity is not None:
            _fraction(self.opacity, "Swatch opacity")
        if self.dash is not None:
            from ._encoding import dash_spec

            dash_spec(self.dash, "Swatch dash")
        self.parts = built_list(self.parts, Swatch, "Swatch parts")

    def _spec(self) -> dict[str, Any]:
        spec = _fields(self)
        if self.dash is not None and not isinstance(self.dash, str):
            spec["dash"] = list(self.dash)
        return spec


#: What each type of swatch takes.
_SWATCH_FIELDS: dict[str, tuple[str, ...]] = {
    "line": ("stroke", "stroke_width", "dash", "opacity"),
    "rect": ("fill", "stroke", "opacity"),
    "symbol": ("symbol", "fill", "stroke", "size", "opacity"),
    "composite": ("parts",),
}


@refuses
@dataclass
class LegendEntry:
    """A legend entry of your own: its ``key`` and ``label``, a ``swatch``
    (an ``hg.Swatch``) or ``sample``, the id of a mark whose look it shows,
    and ``targets``, what clicking it hides and shows: marks by id, or
    ``hg.LegendTarget`` for rows by value."""

    _: KW_ONLY
    key: str
    label: str
    swatch: Swatch | Mapping[str, Any] | None = None
    sample: str | None = None
    targets: Sequence[str | LegendTarget | Mapping[str, Any]] | None = None

    def __post_init__(self) -> None:
        for name in ("key", "label"):
            if not isinstance(getattr(self, name), str):
                raise ChartError(
                    f"LegendEntry {name}: expected a string; received {shown(getattr(self, name))}"
                )
        if self.swatch is not None and self.sample is not None:
            raise ChartError("LegendEntry: a swatch or a sample, not both")
        self.swatch = _built(self.swatch, Swatch, "LegendEntry swatch")

    def _spec(self) -> dict[str, Any]:
        spec: dict[str, Any] = {"key": self.key, "label": self.label}
        if isinstance(self.swatch, Swatch):
            spec["swatch"] = self.swatch._spec()
        if self.sample is not None:
            spec["sample"] = {"mark": self.sample}
        if self.targets is not None:
            spec["targets"] = [
                {"mark": target}
                if isinstance(target, str)
                else built_spec(target, LegendTarget, f"LegendEntry targets[{i}]")
                for i, target in enumerate(self.targets)
            ]
        return spec


class _TitleText(TypedDict):
    text: str


class LegendTitle(_TitleText, total=False):
    """A legend's or a colorbar's title with a style of its own:
    ``{"text": "Region", "style": hg.TextStyle(weight="bold")}``."""

    style: TextStyle | Mapping[str, Any] | None


def _title(value: Any, role: str) -> Any:
    """A guide's title as the spec takes it, refused at paths within it."""
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, Mapping):
        value = dict(value)
        text = value.pop("text", None)
        style = value.pop("style", None)
        if value or not isinstance(text, str):
            raise ChartError(f"{role}: expected a string, or a dict with text and style")
        if style is None:
            return {"text": text}
        role = f"{role} style"
        return {
            "text": text,
            "style": located("style", lambda: _spec(_built(style, TextStyle, role))),
        }
    raise ChartError(f"{role}: expected a string; received {shown(value)}")


def legend_layout(builder: Any, role: str) -> dict[str, Any]:
    """The layout options of a legend (the chart's ``legend=``, or an
    ``hg.legend``), as the spec takes them."""
    if builder.columns is not None and builder.rows is not None:
        raise ChartError(f"{role} rows: columns or rows, not both; drop one")
    for name in ("columns", "rows"):
        value = getattr(builder, name)
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, int) or value < 1
        ):
            raise ChartError(
                f"{role} {name}: expected a whole number of at least 1; received {shown(value)}"
            )
    if builder.order is not None:
        _choice(builder.order, ("row", "column"), f"{role} order")
    if builder.swatches is not None:
        _choice(builder.swatches, ("mark",), f"{role} swatches")
    action = builder.action
    if not (action is None or action is False or action in ("hide", "select")):
        raise ChartError(
            f'{role} action: expected "hide", "select", or False; received {shown(action)}'
        )
    place = _built(builder.place, Place, f"{role} place")
    if builder.room is not None and place is not None and place.inside is not None:
        raise ChartError(f"{role} room: a legend inside a plot takes no room; place it on a side")
    max_share = builder.max_share
    if max_share is not None:
        if (
            isinstance(max_share, bool)
            or not isinstance(max_share, (int, float))
            or not 0 < max_share <= 1
            or not math.isfinite(max_share)
        ):
            raise ChartError(
                f"{role} max_share: expected a finite number greater than 0 and at most 1; "
                "give a share such as 1 / 3"
            )
        if builder.room is not None:
            raise ChartError(
                f"{role} max_share: cannot be combined with room; drop room or max_share"
            )
        if getattr(builder, "panel", None) is not None or (
            place is not None and (place.inside is not None or place.scope == "panel")
        ):
            raise ChartError(
                f"{role} max_share: a limit applies to a legend beside the whole chart; "
                "drop max_share, or place the legend beside the chart"
            )
    entries = builder.entries
    if entries is not None and (not listlike(entries)):
        raise ChartError(
            f"{role} entries: expected a list of hg.LegendEntry; received {shown(entries)}"
        )
    made = (
        [built_spec(entry, LegendEntry, f"{role} entries[{i}]") for i, entry in enumerate(entries)]
        if entries is not None
        else None
    )
    spec = {
        "place": _spec(place),
        "columns": builder.columns,
        "rows": builder.rows,
        "order": builder.order,
        "title": located("title", lambda: _title(builder.title, f"{role} title")),
        "include": include_spec(builder.include, f"{role} include"),
        "exclude": include_spec(builder.exclude, f"{role} exclude"),
        "entries": made,
        "swatches": builder.swatches,
        "room": room_spec(builder.room, f"{role} room"),
        "maxShare": max_share,
        "style": style_spec(builder.style, f"{role} style", LEGEND_ROLES),
        "action": action,
    }
    return {key: value for key, value in spec.items() if value is not None}


@refuses
@dataclass
class AxisGuide:
    """An axis the chart's ``guides`` lists (see ``hg.axis``)."""

    _spelled: ClassVar = ("axis",)

    _: KW_ONLY
    scale: str
    id: str | None = None
    place: Place | Mapping[str, Any] | None = None
    #: Text, or text and columns' labels: ``[hg.LabelPart(label="latency"), " (p99)"]``.
    title: str | Sequence[str | LabelPart] | None = None
    ticks: int | Ticks | Mapping[str, Any] | None = None
    format: Format | Mapping[str, Any] | None = None
    tick: Tick | Literal[False] | Mapping[str, Any] | None = None
    labels: TickLabels | Literal[False] | Mapping[str, Any] | None = None
    line: bool | None = None
    grid: bool | GridLines | Mapping[str, Any] | None = None
    layers: Sequence[TickLayer | Mapping[str, Any]] | None = None
    show: bool | None = None
    repeat: Literal["outer", "all"] | None = None
    room: Room | None = None
    style: Style | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.scale, str) or not self.scale:
            raise ChartError(
                "axis scale: expected x, y, y_right, or a scale's name; "
                f"received {shown(self.scale)}"
            )
        # The side of a scale of the chart's own is checked with the chart: a
        # value axis of its y_axes has one already.
        own = self.scale not in ("x", "y", "y_right")
        if self.repeat is not None:
            _choice(self.repeat, ("outer", "all"), "axis repeat")
        _flags(self, "axis", ("line", "show"))
        self.place = axis_place(self.place, "axis place", None if own else self.scale)
        self.layers = built_list(self.layers, TickLayer, "axis layers")
        room_spec(self.room, "axis room")

    def _spec(self) -> dict[str, Any]:
        spec = {
            "type": "axis",
            "id": self.id,
            "scale": "yRight" if self.scale == "y_right" else self.scale,
            "place": {"side": self.place.side} if isinstance(self.place, Place) else None,
            "title": _axis_title(self.title),
            "ticks": ticks_spec(self.ticks, "axis ticks"),
            "format": format_spec(self.format, "axis format"),
            "tick": _marks(self.tick, Tick, "axis tick"),
            "labels": _marks(self.labels, TickLabels, "axis labels"),
            "line": self.line,
            "grid": grid_spec(self.grid, "axis grid"),
            "layers": [
                built_spec(layer, TickLayer, f"axis layers[{i}]")
                for i, layer in enumerate(self.layers)
            ]
            if self.layers is not None
            else None,
            "show": self.show,
            "repeat": self.repeat,
            "room": room_spec(self.room, "axis room"),
            "style": style_spec(self.style, "axis style", AXIS_ROLES),
        }
        return {key: value for key, value in spec.items() if value is not None}


#: The sides an axis of the chart's x, y, and y_right goes on, as refusals say them.
AXIS_SIDES = {
    "x": (("top", "bottom"), "an x axis goes on the top or the bottom"),
    "y": (("left", "right"), "a y axis goes on the left or the right"),
    "y_right": (("right",), "the right y axis is on the right"),
}


def axis_place(place: Any, role: str, scale: str | None) -> Place | None:
    """An axis' ``place``: an ``hg.Place`` giving only its side, one of
    those of the chart's ``scale`` (x, y, or y_right; any for a scale of
    the chart's own ``scales``)."""
    built: Place | None = _built(place, Place, role)
    if built is None:
        return None
    if built.side is None:
        raise ChartError(f"{role}: an axis goes on a side; give side")
    extra = next(
        (
            name
            for name in ("align", "offset", "scope", "panel")
            if getattr(built, name) is not None
        ),
        None,
    )
    if extra is not None:
        raise ChartError(f"{role}: an axis takes only its side; drop {extra}")
    if scale is not None and built.side not in AXIS_SIDES[scale][0]:
        raise ChartError(f"{role}: {AXIS_SIDES[scale][1]}; received {shown(built.side)}")
    return built


#: A guide's room beside the plots: pixels, or ``(least, most)``, None for no bound.
Room = float | tuple[float | None, float | None]


def room_spec(room: Any, role: str) -> Any:
    """An axis' or legend's ``room`` as the spec takes it: pixels, or
    ``(least, most)`` as ``{"min": least, "max": most}``, an end of None
    left out (``(40, None)`` is ``{"min": 40}``)."""
    if room is None:
        return None
    bounds = room if isinstance(room, tuple) else (room, room)
    given = [b for b in bounds if b is not None] if isinstance(room, tuple) else [room]
    if (
        len(bounds) != 2
        or not all(
            is_number(b) and not isinstance(b, bool) and math.isfinite(b) and b >= 0 for b in given
        )
        or (len(given) == 2 and given[0] > given[1])
    ):
        raise ChartError(
            f"{role}: expected finite pixels of at least 0, or (least, most), None for no bound; "
            f"received {shown(room)}"
        )
    if not isinstance(room, tuple):
        return room
    return {key: end for key, end in zip(("min", "max"), room, strict=True) if end is not None}


@refuses
@dataclass(frozen=True)
class GridLines:
    """Grid lines across the plot at an axis' major ticks: ``z_index``
    places them among the marks (-1, under marks of the default 0, by
    default)."""

    z_index: float | None = None

    def __post_init__(self) -> None:
        if self.z_index is not None:
            _finite(self.z_index, "GridLines z_index")


def _finite(value: Any, role: str) -> None:
    if isinstance(value, bool) or not is_number(value) or not math.isfinite(value):
        raise ChartError(f"{role}: expected a finite number; received {shown(value)}")


def grid_spec(value: Any, role: str) -> Any:
    """An axis' ``grid`` as the spec takes it: a boolean, or ``hg.GridLines``."""
    if value is None or isinstance(value, bool):
        return value
    built = _built(value, GridLines, role)
    return {} if built.z_index is None else {"zIndex": float(built.z_index)}


def axis(scale: str, **options: Any) -> AxisGuide:
    """An axis of ``scale`` (``"x"``, ``"y"``, ``"y_right"``, a value axis of
    the chart's ``y_axes``, on its side, or a position scale of the chart's own
    ``scales``, which then needs ``place``), for the chart's
    ``guides``: on its scale's default side it takes the place of the
    automatic axis, its unset settings taken from ``x=``, ``y=``, or
    ``y_right=``; elsewhere (``place=hg.Place(side="top")``) it is drawn too.
    ``ticks``, ``format``, ``tick``, and ``labels`` are its own ticks';
    ``layers`` adds layers of ticks; ``line`` draws its line; ``repeat``
    says where panels sharing its scale draw it (``"outer"`` or ``"all"``, as
    ``hg.AxisOptions``); ``room`` holds its ticks and labels in that many
    pixels beside the plot, or ``(least, most)``, None for no bound: a y axis shortens labels
    wider than it with an ellipsis, and an x axis leaves out rows of labels
    that do not fit, the farthest from the plot first (unset, it is the
    ``room`` of ``x=``, ``y=``, or ``y_right=``)::

        hg.axis("x", layers=[hg.TickLayer(id="day", ticks=hg.Ticks(every="day"),
                                          labels=hg.TickLabels(row=1))])
    """
    _known_options("axis", options, AxisGuide)
    return AxisGuide(scale=scale, **options)


@refuses
@dataclass
class LegendOptions:
    """The chart's legend (``legend=``): where it goes (``place``, an
    ``hg.Place``; above the plots by default), its entries in ``columns`` or
    ``rows`` (filled by ``order``, ``"row"`` or ``"column"``) under a
    ``title``, what it ``include``s (``hg.ScaleRef`` and ``hg.MarkRef``;
    everything by default, ``[]`` for nothing) and what it leaves out of
    that (``exclude``, the same references: ``hg.ScaleRef(mark="cities",
    channel="size")`` drops a map's size key and keeps the rest; a key
    another mark also draws stays), ``entries`` of your own after those,
    swatches that look like the marks (``swatches="mark"``: of every mark
    showing an entry's value), and how it looks (``style``, an
    ``hg.Style`` of its ``legend_label``, ``legend_title``, and
    ``tick_label`` roles). Giving one shows the legend, also for a single
    series, unless it gives only ``exclude``. ``action`` is what clicking
    an entry does: ``"hide"`` (the default) hides and shows what it stands
    for, ``"select"`` selects those series (Shift adds or removes one; see
    the chart's ``select``), and ``False`` nothing of the chart's own
    (``on_click`` still hears of it). ``room`` is the pixels it takes on
    its side in place of what its entries measure, so that plots line up
    whether it wraps or not
    (``room=30``), or bounds on what they measure (``room=(40, None)``);
    the 8 px gap and ``place``'s offset come on top. A legend deeper than
    its room is drawn whole, toward the plots. ``max_share`` instead omits
    a legend beside the whole chart and its track when its full depth, gap,
    and offset exceed that share of the chart's height (top/bottom) or width
    (left/right) left before allocating its track. Equality fits. It accepts
    finite ``0 < max_share <= 1``, without ``room``, panel scope, a panel's or
    inset's own legend, or an inside placement. An omitted legend still holds
    its entries: the automatic legend doesn't take its place."""

    _: KW_ONLY
    place: Place | Mapping[str, Any] | None = None
    columns: int | None = None
    rows: int | None = None
    order: Literal["row", "column"] | None = None
    title: str | LegendTitle | None = None
    include: Sequence[ScaleRef | MarkRef | Mapping[str, Any]] | None = None
    exclude: Sequence[ScaleRef | MarkRef | Mapping[str, Any]] | None = None
    entries: Sequence[LegendEntry | Mapping[str, Any]] | None = None
    swatches: Literal["mark"] | None = None
    room: Room | None = None
    max_share: float | None = None
    style: Style | Mapping[str, Any] | None = None
    action: Literal["hide", "select", False] | None = None

    def _spec(self) -> dict[str, Any]:
        return legend_layout(self, "LegendOptions")


def legend_spec(legend: Any) -> Any:
    """A chart's legend as the spec takes it: a boolean, or an object."""
    if legend is None or isinstance(legend, bool):
        return legend
    return built_spec(legend, LegendOptions, "Chart legend")


@refuses
@dataclass
class LegendGuide:
    """A legend the chart's ``guides`` lists (see ``hg.legend``)."""

    _spelled: ClassVar = ("legend",)

    _: KW_ONLY
    include: Sequence[ScaleRef | MarkRef | Mapping[str, Any]] | None = None
    exclude: Sequence[ScaleRef | MarkRef | Mapping[str, Any]] | None = None
    id: str | None = None
    place: Place | Mapping[str, Any] | None = None
    columns: int | None = None
    rows: int | None = None
    order: Literal["row", "column"] | None = None
    title: str | LegendTitle | None = None
    entries: Sequence[LegendEntry | Mapping[str, Any]] | None = None
    swatches: Literal["mark"] | None = None
    show: bool | None = None
    room: Room | None = None
    max_share: float | None = None
    style: Style | Mapping[str, Any] | None = None
    panel: str | None = None
    action: Literal["hide", "select", False] | None = None

    def _spec(self) -> dict[str, Any]:
        _flags(self, "legend", ("show",))
        spec: dict[str, Any] = {"type": "legend", **legend_layout(self, "legend")}
        if self.id is not None:
            spec["id"] = self.id
        if self.panel is not None:
            if not isinstance(self.panel, str) or self.panel in ("", "*"):
                raise ChartError(
                    f"legend panel: expected a panel's id; received {shown(self.panel)}"
                )
            spec["panel"] = self.panel
        if self.show is not None:
            spec["show"] = self.show
        return spec


def legend(**options: Any) -> LegendGuide:
    """A legend for the chart's ``guides``: of what ``include`` names
    (``hg.ScaleRef(mark=..., channel=...)``, ``hg.ScaleRef(scale=...)``,
    ``hg.MarkRef(mark=...)``; ``[]`` for nothing), or of all the chart's, in
    place of the automatic legend, but what ``exclude`` names; laid out in
    ``columns`` or ``rows`` under a ``title``, with ``entries`` of your own
    after those, and ``swatches="mark"`` for swatches that look like the
    marks. Legends list one entry per value a chart's series stand for,
    whichever marks and panels show it. With
    ``panel``, it lists what that panel draws (above the panel by default),
    and its entries hide and show it there; ``action`` says what clicking an
    entry does, ``room`` what it takes on its side, and ``max_share`` when
    to omit a legend beside the whole chart (see ``hg.LegendOptions``)."""
    _known_options("legend", options, LegendGuide)
    return LegendGuide(**options)


@refuses
@dataclass
class Colorbar:
    """A colorbar the chart's ``guides`` lists (see ``hg.colorbar``)."""

    _spelled: ClassVar = ("colorbar",)

    _: KW_ONLY
    scale: ScaleRef | Mapping[str, Any] | None = None
    id: str | None = None
    place: Place | Mapping[str, Any] | None = None
    title: str | LegendTitle | None = None
    ticks: int | Ticks | Mapping[str, Any] | None = None
    format: Format | Mapping[str, Any] | None = None
    tick: Tick | Literal[False] | Mapping[str, Any] | None = None
    labels: TickLabels | Literal[False] | Mapping[str, Any] | None = None
    layers: Sequence[TickLayer | Mapping[str, Any]] | None = None
    length: float | None = None
    thickness: float | None = None
    show: bool | None = None
    style: Style | Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        for name in ("length", "thickness"):
            if getattr(self, name) is not None:
                _number(getattr(self, name), f"colorbar {name}", positive=True)
        _flags(self, "colorbar", ("show",))
        self.layers = built_list(self.layers, TickLayer, "colorbar layers")

    def _spec(self) -> dict[str, Any]:
        # Its labels stand beside its ramp, in room of its own: none cross the chart's edge.
        layers = Role("colorbar layers", "layers")
        labels = [(Role("colorbar labels", "labels"), self.labels)] + [
            (layers.index(i).field("labels"), getattr(layer, "labels", None))
            for i, layer in enumerate(self.layers or ())
        ]
        for at, value in labels:
            ends = value.get("ends") if isinstance(value, Mapping) else getattr(value, "ends", None)
            if ends is not None:
                raise at.field("ends").error("a colorbar's labels stand beside its ramp; drop ends")
        spec = {
            "type": "colorbar",
            "id": self.id,
            "scale": _spec(_built(self.scale, ScaleRef, "colorbar scale")),
            "place": _spec(_built(self.place, Place, "colorbar place")),
            "title": located("title", lambda: _title(self.title, "colorbar title")),
            "ticks": ticks_spec(self.ticks, "colorbar ticks"),
            "format": format_spec(self.format, "colorbar format"),
            "tick": _marks(self.tick, Tick, "colorbar tick"),
            "labels": _marks(self.labels, TickLabels, "colorbar labels"),
            "layers": [
                built_spec(layer, TickLayer, f"colorbar layers[{i}]")
                for i, layer in enumerate(self.layers)
            ]
            if self.layers is not None
            else None,
            "length": self.length,
            "thickness": self.thickness,
            "show": self.show,
            "style": style_spec(
                self.style, "colorbar style", ("tick", "tick_label", "legend_title")
            ),
        }
        return {key: value for key, value in spec.items() if value is not None}


def colorbar(**options: Any) -> Colorbar:
    """A colorbar for the chart's ``guides``: a color scale's colors along
    its values, of the scale ``scale`` names (``hg.ScaleRef(mark=...,
    channel="color")``) or the chart's only one; beside the plots by default
    (``place=hg.Place(side="right")``), with ``ticks``, a ``format``, a
    ``title``, and tick ``layers`` as axes take them."""
    _known_options("colorbar", options, Colorbar)
    return Colorbar(**options)


def _known_options(owner: str, options: Mapping[str, Any], kind: type) -> None:
    known = {field.name for field in fields(kind) if field.init} - {"scale", "type"}
    if owner == "colorbar":
        known.add("scale")
    for name in options:
        if name not in known:
            raise unknown_option(owner, name, known)


#: A guide the chart's ``guides`` lists.
Guide = AxisGuide | LegendGuide | Colorbar


def guide_problem(guide: Any) -> tuple[str, str] | None:
    """Where a guide's or legend's settings given as dicts are malformed in
    what round 2 adds (grid lines' ``z_index``, tick labels' ``gap`` and
    ``inside``, a legend's ``include`` and its entries' ``targets``), as the engine's validator
    finds it: the place within it (``labels.gap``) and what it expected, or
    None. Its classes check the rest as they are made."""

    def get(owner: Any, key: str) -> Any:
        return owner.get(key) if isinstance(owner, Mapping) else getattr(owner, key, None)

    grid = get(guide, "grid")
    z = grid.get("z_index") if isinstance(grid, Mapping) else None
    if z is not None and (isinstance(z, bool) or not is_number(z) or not math.isfinite(z)):
        return "grid.z_index", f"expected a finite number; received {shown(z)}"
    labels = [("labels", get(guide, "labels"))]
    layers = get(guide, "layers")
    if layers is not None and (not listlike(layers)):
        return "layers", f"expected a list of tick layers; received {shown(layers)}"
    for k, layer in enumerate(() if layers is None else layers):
        labels.append((f"layers[{k}].labels", get(layer, "labels")))
    for at, tick_labels in labels:
        if not isinstance(tick_labels, Mapping):
            continue
        gap, inside = tick_labels.get("gap"), tick_labels.get("inside")
        number = is_number(gap) and not isinstance(gap, bool)
        if gap is not None and not (number and 0 <= gap < math.inf):
            return f"{at}.gap", f"expected a number of at least 0; received {shown(gap)}"
        if inside is not None and not isinstance(inside, bool):
            return f"{at}.inside", f"expected True or False; received {shown(inside)}"
    entries = get(guide, "entries")
    if entries is not None and (not listlike(entries)):
        return "entries", f"expected a list of hg.LegendEntry; received {shown(entries)}"
    for k, entry in enumerate(() if entries is None else entries):
        targets = get(entry, "targets")
        if targets is not None and (not listlike(targets)):
            return f"entries[{k}].targets", f"expected a list of targets; received {shown(targets)}"
        for t, target in enumerate(() if targets is None else targets):
            if not isinstance(target, Mapping):
                continue
            at = f"entries[{k}].targets[{t}]"
            for key in ("mark", "field", "scale"):
                if key in target and not (isinstance(target[key], str) and target[key]):
                    return f"{at}.{key}", f"expected a name; received {shown(target[key])}"
            values = target.get("values", ())
            if isinstance(values, (str, bytes)) or not isinstance(values, Sequence):
                return f"{at}.values", f"expected a list of values; received {shown(values)}"
            for v, value in enumerate(values):
                if not isinstance(value, str):
                    return f"{at}.values[{v}]", f"expected text; received {shown(value)}"
    for name in ("include", "exclude"):
        refs = get(guide, name)
        if not isinstance(refs, Sequence) or isinstance(refs, (str, bytes)):
            continue
        for k, ref in enumerate(refs):
            if not isinstance(ref, Mapping):
                continue
            for key in ("mark", "scale", "channel"):
                if key in ref and not (isinstance(ref[key], str) and ref[key]):
                    return f"{name}[{k}].{key}", f"expected a name; received {shown(ref[key])}"
    return None


def guides_spec(value: Any, start: int = 0) -> Any:
    """A chart's ``guides`` as the spec takes them, refused at their index
    in the list (the spec's, from ``start``, for panels' legends after the
    chart's guides)."""
    if value is None:
        return None
    if isinstance(value, (str, bytes, Mapping)) or not isinstance(value, Sequence):
        raise ChartError(
            "Chart guides: expected a list of hg.axis, hg.legend, and hg.colorbar guides; "
            f"received {shown(value)}"
        )
    out = []
    for i, guide in enumerate(value, start):
        at = Role("Chart guides").index(i)
        if not isinstance(guide, (AxisGuide, LegendGuide, Colorbar)):
            raise at.error(
                "expected hg.axis(...), hg.legend(...), or hg.colorbar(...); "
                f"received {type(guide).__name__}"
            )
        out.append(located(at, guide._spec))
    return out


def _axis_title(title: Any) -> Any:
    """An axis guide's title as the spec takes it (see ``axis_title_spec``)."""
    # Parts are label parts, which the encodings module holds; it imports this one.
    from ._encoding import axis_title_spec

    return axis_title_spec(title, "axis title")
