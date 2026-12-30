"""What the express functions share: reading columns from any table herceg
reads, leaving out incomplete rows, ordering categories, grouping rows,
building the tables their charts draw, making those charts with a
description of what was computed, and remembering each call, so that
``recompute`` can make its chart again from other data."""

from __future__ import annotations

import copy
import dataclasses
import functools
import hashlib
import inspect
import math
import numbers
import typing
import weakref
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, TypeVar, get_args

import numpy as np

from .._chart import AxisOptions, Chart, HelperOptions, Panel, spec_options
from .._data import Column, Table, _is_missing, _time_ms, listlike
from .._encoding import LabelPart
from .._errors import (
    ChartError,
    Role,
    check_hints,
    finite,
    hints_of,
    is_finite,
    is_number,
    listed,
    located,
    refusing,
    shown,
)
from .._fields import Match
from .._guides import LegendGuide, Ticks
from .._helpers import _chart_of, helper
from .._marks.common import _colors
from .._rows import SelectionBinding
from .._style import Theme, Tokens, _built
from ._numerics import ErrorFunction, ErrorMethod, Estimator, NamedEstimator

ErrorBar = tuple[ErrorMethod, float] | ErrorMethod | ErrorFunction | None

#: The level each error method takes when only its name is given, as in Seaborn.
_LEVELS: dict[str, float] = {"ci": 95, "pi": 95, "se": 1, "sd": 1}


class ExpressOptions(HelperOptions, total=False):
    """Experimental: may change in a minor release without a deprecation period.

    The options of the express functions that draw one plot: the chart's,
    as a helper takes them, and ``panel``, a panel of another chart (from
    ``chart.columns()``, ``rows()``, ``grid()``, or ``mosaic()``) to draw the
    plot in, which returns that chart."""

    panel: Panel | None


@dataclass(frozen=True)
class Statistics:
    """Experimental: may change in a minor release without a deprecation period.

    What an express chart computed, from ``hx.statistics(chart)``.

    ``tables`` holds the computed tables by name (the chart's marks draw
    them), each a mapping of column names to NumPy arrays; category columns
    hold their labels. ``seed`` is the seed resampling used (chosen at random
    and recorded when none was given), ``dropped`` the rows left out for a
    missing value, and ``description`` the sentence the chart's description
    ends with.
    """

    function: str
    description: str
    tables: Mapping[str, Mapping[str, np.ndarray]]
    seed: int | None = None
    dropped: int = 0


_RECORDS: weakref.WeakKeyDictionary[Chart, Statistics] = weakref.WeakKeyDictionary()
#: What express functions drawing in a panel (``panel=``) computed, by chart and panel id.
_PANEL_RECORDS: weakref.WeakKeyDictionary[Chart, dict[str, Statistics]] = (
    weakref.WeakKeyDictionary()
)


def statistics(chart: Chart, panel: Panel | str | None = None) -> Statistics:
    """Experimental: may change in a minor release without a deprecation period.

    The statistics an express function computed for ``chart``, or with
    ``panel`` (a panel or its id), for the plot it drew in that panel."""
    _check_express_chart(chart, "hx.statistics")
    if panel is not None:
        if not isinstance(panel, (Panel, str)):
            raise ChartError(
                f"hx.statistics panel: expected a panel or its id; received {shown(panel)}",
                path="panel",
            )
        id = panel.id if isinstance(panel, Panel) else panel
        drawn = _PANEL_RECORDS.get(chart, {})
        if id not in drawn:
            listed = ", ".join(repr(name) for name in drawn) or "none"
            raise ChartError(
                f"hx.statistics panel: no express plot in panel {id!r}; "
                f"those with one are {listed}",
                code="unknown-reference",
                path="panel",
            )
        return drawn[id]
    try:
        return _RECORDS[chart]
    except KeyError:
        if chart in _PANEL_RECORDS:
            listed = ", ".join(repr(name) for name in _PANEL_RECORDS[chart])
            raise ChartError(
                "hx.statistics chart: the chart's express plots are in its panels; "
                f"name one with panel= ({listed})",
                path="chart",
            ) from None
        raise ChartError(
            "hx.statistics chart: the chart was not made by a herceg.express function; "
            "give one an express function made",
            path="chart",
        ) from None


#: How express functions drawing in a panel (``panel=``) were called, by chart and panel id.
_PANEL_CALLS: weakref.WeakKeyDictionary[Chart, dict[str, Call]] = weakref.WeakKeyDictionary()


def panel_plots(chart: Chart) -> dict[str, Call]:
    """How express functions drew plots in panels of `chart` (``panel=``), by panel id."""
    return dict(_PANEL_CALLS.get(chart, {}))


def record(chart: Chart, stats: Statistics) -> Chart:
    _RECORDS[chart] = stats
    return chart


# Calls ---------------------------------------------------------------------------


@dataclass
class _Making:
    """What an express function records while it makes a chart: bootstrap
    results by the digest of their inputs (taken from `previous`, those of
    the chart being recomputed, where the inputs are the same), arguments
    it resolved for itself (a seed drawn), and the columns it read."""

    previous: Mapping[bytes, Any]
    reuse: dict[bytes, Any] = field(default_factory=dict)
    resolved: dict[str, Any] = field(default_factory=dict)
    read: set[str] = field(default_factory=set)


#: The call making a chart now, if any.
_MAKING: ContextVar[_Making | None] = ContextVar("herceg_express_making", default=None)
#: The bootstrap results of the chart a recompute makes again.
_PREVIOUS: ContextVar[Mapping[bytes, Any] | None] = ContextVar(
    "herceg_express_previous", default=None
)


@dataclass(frozen=True)
class Call:
    """How an express chart was made: its function, the arguments other than
    the data (their containers copied, with a seed drawn for ``seed=None``),
    the data given (a reference), the columns read from it, the marks the
    function drew (marks after them were added to the chart), and its
    bootstrap results."""

    function: Callable[..., Chart]
    arguments: Mapping[str, Any]
    data: Any
    read: frozenset[str]
    marks: int
    reuse: Mapping[bytes, Any]


_CALLS: weakref.WeakKeyDictionary[Chart, Call] = weakref.WeakKeyDictionary()

_F = TypeVar("_F", bound=Callable[..., Chart])
_T = TypeVar("_T")


def express(function: _F) -> _F:
    """Makes an express function: it refuses options it does not take (see
    ``helper``) and remembers each call with the chart it makes."""
    checked = helper(function)
    signature = inspect.signature(function)
    hints = typing.get_type_hints(function)
    # Orders of levels (regplot's ``order`` is a polynomial's degree).
    levels = [name for name in ("order", "series_order") if hints.get(name, int) is not int]
    _PARAMETERS[function.__name__] = frozenset(
        name
        for name, parameter in signature.parameters.items()
        if parameter.kind is not inspect.Parameter.VAR_KEYWORD
    )

    @functools.wraps(function)
    def make(*args: Any, **kwargs: Any) -> Chart:
        panel = kwargs.pop("panel", None)
        if panel is not None:
            return _draw_in(panel, function.__name__, lambda: make(*args, **kwargs), kwargs)
        bound = signature.bind(*args, **kwargs)
        # Options checked by their type hints, NumPy's scalars taken as Python's.
        given = {**bound.arguments, **bound.arguments.get("options", {})}
        for name, value in check_hints(function.__name__, given, hints_of(function)).items():
            (bound.arguments if name in bound.arguments else bound.arguments["options"])[name] = (
                value
            )
        args, kwargs = bound.args, bound.kwargs
        _check_shared(bound.arguments, function.__name__, levels)
        # A color column is the series' column, as for the chart's marks; a
        # function without series takes one color (residplot's).
        color = bound.arguments.pop("color", None) if "series" in signature.parameters else None
        if color is not None:
            bound.arguments["series"] = series_of_color(
                bound.arguments.get("series"), color, function.__name__
            )
            args, kwargs = bound.args, bound.kwargs
        making = _Making(_PREVIOUS.get() or {})
        token = _MAKING.set(making)
        try:
            chart = checked(*args, **kwargs)
        finally:
            _MAKING.reset(token)
        arguments = dict(bound.arguments)
        data = arguments.pop("data", None)
        # Field displays matching the data's table apply to the table computed from it.
        chart._computed_from = data
        arguments.update(arguments.pop("options", {}))
        arguments.update(making.resolved)
        _CALLS[chart] = Call(
            make,
            {name: _copied(value) for name, value in arguments.items()},
            data,
            frozenset(making.read),
            len(chart._marks),
            making.reuse,
        )
        return chart

    return make  # type: ignore[return-value]


def _check_shared(arguments: Mapping[str, Any], function: str, levels: Sequence[str]) -> None:
    """Refuses what express functions take alike of another shape: orders of
    levels and palettes."""
    with refusing((function,), arguments.keys()):
        for name in levels:
            value = arguments.get(name)
            if value is not None and not listlike(value):
                raise ChartError(
                    f"{function} {name}: expected a list of levels; received {shown(value)}"
                )
        for name in ("x_axis", "y_axis", "z_axis"):
            axis = arguments.get("options", {}).get(name, arguments.get(name))
            if axis is not None and not isinstance(axis, (AxisOptions, Mapping)):
                raise (
                    Role(function)
                    .field(name)
                    .error(
                        "expected an hg.AxisOptions or a dict of its options; "
                        f"received {shown(axis)}"
                    )
                )
        for name in ("columns", "vars", "x_vars", "y_vars"):
            names = arguments.get(name)
            if names is not None and (
                not listlike(names) or not all(isinstance(item, str) for item in names)
            ):
                raise (
                    Role(function)
                    .field(name)
                    .error(f"expected a list of columns' names; received {shown(names)}")
                )
        # A color ramp, as the marks drawing it take it.
        _colors(arguments.get("colors"), f"{function} colors")
        palette = arguments.get("palette")
        if palette is not None:
            if not listlike(palette) or not all(isinstance(color, str) for color in palette):
                raise ChartError(
                    f"{function} palette: expected a list of colors; received {shown(palette)}"
                )
            if len(palette) == 0:
                raise ChartError(f"{function} palette: expected at least one color; received []")


#: Express functions that draw several panels, and so make charts of their own.
_ARRANGEMENTS = frozenset(("pairplot", "jointplot", "clustermap"))
#: The options an express function takes beside ``panel``: the panel's axes'.
_PANEL_OPTIONS = frozenset(("x_axis", "y_axis"))


def _draw_in(
    panel: Any, function: str, draw: Callable[[], Chart], options: Mapping[str, Any]
) -> Chart:
    """The chart `panel` is in, with the plot `draw` makes in that panel: its
    tables and marks, its axes' titles where the panel has none, and what it
    computed (``hx.statistics(chart, panel=...)``)."""
    if function in _ARRANGEMENTS:
        raise ChartError(
            f"{function} panel: draws several panels, in a chart of its own; drop panel",
            path="panel",
        )
    if not isinstance(panel, Panel):
        raise ChartError(
            f"{function} panel: expected a panel of a chart, from chart.columns(), rows(), "
            f"grid(), or mosaic(); received {shown(panel)}",
            path="panel",
        )
    chart = panel._bound(f"hx.{function}")
    for name, value in options.items():
        if name in _PANEL_OPTIONS or value is None:
            continue
        if name == "palette":
            raise ChartError(
                f"{function} palette: colors every series of the chart it draws in; "
                "give the chart a theme with that palette",
                path="palette",
            )
        if name not in _PARAMETERS[function]:
            raise ChartError(
                f"{function} {name}: sets the whole chart, and panel= draws in one of its "
                f"panels; set {name} on the chart",
                path=name,
            )
    # A panel's plot is one express call's: what it computed, and the data
    # it computed that from, which live charts keep from changing.
    drawn = _PANEL_CALLS.get(chart, {}).get(panel.id)
    if drawn is not None:
        raise ChartError(
            f"{function} panel: panel {panel.id!r} has a plot of "
            f"hx.{drawn.function.__name__} already; draw this one in another panel, "
            "or add marks to it with the panel's methods",
            path="panel",
        )
    token = _HOST.set({name: chart._settings.get(name) for name in ("theme", "legend", "scales")})
    try:
        made = draw()
    finally:
        _HOST.reset(token)
    # Each table of the plot's in the chart, and those made from its data
    # (estimates, densities) standing for the chart's table of that data.
    tables: dict[int, int] = {}
    for index, (source, columns) in enumerate(made._tables):
        tables[index] = (
            chart._table(source) if index in made._derived else chart._table(source, columns)
        )
    for index, origin in made._origins.items():
        chart._origins[tables[index]] = tables[origin]
    for spec, table in made._marks:
        chart._add(
            {**copy.deepcopy(spec), "panel": panel.id}, None if table is None else tables[table]
        )
    for axis in ("x", "y"):
        given = made._settings.get(axis)
        if getattr(panel, axis) is None and given is not None:
            setattr(panel, axis, given)
    # Scales the plot made of its own (its markers' shapes), named apart from the chart's.
    if made._settings.get("scales"):
        chart._settings["scales"] = {
            **(chart._settings.get("scales") or {}),
            **made._settings["scales"],
        }
        chart._options = spec_options(chart._settings)
    # Legends the plot made of its own (lineplot's widths and dashes), over the panel.
    for guide in made._settings.get("guides") or ():
        if isinstance(guide, LegendGuide):
            chart._panel_guides.append(dataclasses.replace(guide, panel=panel.id))
    _PANEL_RECORDS.setdefault(chart, {})[panel.id] = _RECORDS[made]
    _PANEL_CALLS.setdefault(chart, {})[panel.id] = _CALLS[made]
    return chart


#: The parameters each express function takes by name, beside the chart's options.
_PARAMETERS: dict[str, frozenset[str]] = {}

#: The theme, legend, and scales of the chart a plot is drawn in a panel of, while it is drawn.
_HOST: ContextVar[Mapping[str, Any] | None] = ContextVar("host", default=None)


def host_option(options: Mapping[str, Any], name: str) -> Any:
    """A chart option a plot draws with (``theme``, ``legend``, ``scales``): its chart's,
    or in a panel of another chart, that chart's."""
    given = options.get(name)
    return given if given is not None else (_HOST.get() or {}).get(name)


def series_of_color(series: str | None, color: str, function: str) -> str:
    """The series column of an express function given ``color``: the column
    its series take colors by, which is their column."""
    if series is not None and series != color:
        raise ChartError(
            f"{function} color: colors the series, so it names their column; give series "
            "or color, or the same column for both",
            path="color",
        )
    return color


def _copied(value: Any) -> Any:
    """`value` with its lists, tuples, sets, dicts, arrays, and option
    objects (``hg.AxisOptions``, ``hg.Jitter``, ...) copied, so the caller changing
    one later (a palette list, an axis title) leaves the call as it was;
    functions, the table a ``SelectionBinding`` names, and the data a field
    display's match names (``hg.Match(table=)``, or a rule dict's
    ``{"match": {"table": ...}}``) are the same objects, which name tables by
    being them."""
    if type(value) is dict:
        return {
            key: _match_copied(item) if key == "match" else _copied(item)
            for key, item in value.items()
        }
    if type(value) in (list, tuple, set):
        return type(value)(_copied(item) for item in value)
    if isinstance(value, np.ndarray):
        return value.copy()
    if dataclasses.is_dataclass(value) and not isinstance(value, type) and not callable(value):
        out = copy.copy(value)
        for item in dataclasses.fields(value):
            kept = (isinstance(value, SelectionBinding) and item.name == "data") or (
                isinstance(value, Match) and item.name == "table"
            )
            if not kept:
                object.__setattr__(out, item.name, _copied(getattr(value, item.name)))
        return out
    return value


def _match_copied(match: Any) -> Any:
    """A rule's match copied as `_copied` copies, its table the same object."""
    if type(match) is not dict:
        return _copied(match)
    return {key: item if key == "table" else _copied(item) for key, item in match.items()}


def _check_express_chart(chart: Any, owner: str) -> None:
    if not isinstance(chart, Chart):
        raise ChartError(
            f"{owner} chart: expected a chart a herceg.express function made; "
            f"received {shown(chart)}",
            path="chart",
        )


def call_of(chart: Chart) -> Call | None:
    """How an express chart was made; None for other charts."""
    return _CALLS.get(chart)


def recompute(chart: Chart, data: Any) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    A new chart made as ``chart`` was, by the same express function with
    the same arguments and seed, from ``data``: its estimates, fits, and
    densities are computed again, and marks added to ``chart`` after the
    function made it are added again, reading the new chart's table where
    they read the old one's.

    Groups whose values are the same as in ``chart`` reuse their bootstrap
    results, which a seed makes the same, rather than resampling again.
    """
    _check_express_chart(chart, "hx.recompute")
    call = _CALLS.get(chart)
    if call is None:
        raise ChartError(
            "hx.recompute chart: the chart was not made by a herceg.express function; "
            "make the chart again from the new data",
            path="chart",
        )
    return remake(chart, call, data)


def remake(chart: Chart, call: Call, data: Any) -> Chart:
    """`call` made again from `data`, with `chart`'s added marks."""
    token = _PREVIOUS.set(call.reuse)
    try:
        made = call.function(data, **call.arguments)
    finally:
        _PREVIOUS.reset(token)
    # Marks added after the function made the chart: those reading its table
    # read the new chart's, which the same arguments give the same columns.
    # Data their options name (threshold places' tables) is kept, not copied;
    # the data the chart was computed from becomes the new data, unless a
    # mark draws it, as the chart names tables (`Chart._name_of`).
    kept: dict[int, Any] = {}
    if chart._computed_from is not None:
        kept[id(chart._computed_from)] = made._computed_from
    kept.update({id(source): source for source, _ in chart._tables})
    for spec, table in chart._marks[call.marks :]:
        if table is None:
            target = None
        elif table == chart._default:
            target = made._default
        else:
            target = made._table(chart._tables[table][0])
        made._add(copy.deepcopy(spec, kept), target)
    return made


def resolved(name: str, value: Any) -> None:
    """Records an argument the function resolved for itself (the columns
    ``vars=None`` pairs), so that a recompute resolves it the same way
    whatever columns the new data has."""
    making = _MAKING.get()
    if making is not None:
        making.resolved[name] = value


def reused(parts: Sequence[Any], compute: Callable[[], _T]) -> _T:
    """``compute()``, unless the call being made, or the chart it makes
    again, computed it from the same `parts` (arrays and plain values)."""
    making = _MAKING.get()
    if making is None:
        return compute()
    key = _digest(parts)
    if key in making.reuse:
        return making.reuse[key]
    value = making.previous[key] if key in making.previous else compute()
    making.reuse[key] = value
    return value


def _digest(parts: Sequence[Any]) -> bytes:
    """A strong digest of arrays' contents and plain values."""
    digest = hashlib.blake2b(digest_size=16)
    for part in parts:
        if isinstance(part, np.ndarray):
            array = np.ascontiguousarray(part)
            digest.update(f"{array.dtype.str}{array.shape}".encode())
            digest.update(array.tobytes())
        else:
            digest.update(repr(part).encode())
        digest.update(b"|")
    return digest.digest()


# Reading columns ----------------------------------------------------------------


class Source:
    """A table's columns, converted on first use as charts convert them; the
    call being made records the columns read."""

    def __init__(self, data: Any) -> None:
        if data is None:
            raise ChartError(
                "data: express functions draw a dataframe or a mapping of columns; received None",
                path="data",
            )
        self._table = Table(data)

    @property
    def names(self) -> tuple[str, ...]:
        return self._table.names

    def column(self, name: str, role: str, kinds: Sequence[str] | None = None) -> Column:
        if not isinstance(name, str) or name not in self._table.names:
            available = ", ".join(repr(n) for n in self._table.names)
            raise ChartError(
                f"{role}: no column {name!r}; the data has {available}", code="unknown-field"
            )
        making = _MAKING.get()
        if making is not None:
            making.read.add(name)
        try:
            column = self._table.column(name)
        except ChartError as error:
            problem = str(error).removeprefix(f"Column {name!r}: ")
            raise ChartError(f"{role}: column {name!r}: {problem}") from error.__cause__
        if kinds is not None and column.kind not in kinds:
            raise ChartError(
                f"{role}: column {name!r} holds {column.kind} values; expected {' or '.join(kinds)}"
            )
        return column


def values(column: Column) -> np.ndarray:
    """A number or time column's values as float64, NaN where missing."""
    return column.values.astype("<f8", copy=False)


@dataclass(frozen=True)
class Levels:
    """A column read as categories: each row's level (-1 where it has none,
    or its value is not in the order given) and the levels' labels, in order.
    Series levels of a category column keep its whole ``dictionary`` too
    (pandas' unused categories), and each level's place in it."""

    codes: np.ndarray
    labels: tuple[str, ...]
    dictionary: tuple[str, ...] | None = None
    places: np.ndarray | None = None
    #: The column's kind, by which a level given for one of its values is read.
    kind: str = "category"

    def __len__(self) -> int:
        return len(self.labels)

    def column(self, codes: Sequence[int] | np.ndarray) -> Column:
        """A category column of levels by code: over the whole dictionary
        where the levels keep one, so its values keep their color slots."""
        if self.dictionary is None or self.places is None:
            return category_column(codes, self.labels)
        return category_column(
            np.append(self.places, -1)[np.asarray(codes, dtype=np.int64)], self.dictionary
        )


def levels(
    column: Column,
    order: Sequence[Any] | None = None,
    *,
    whole: bool = False,
    role: str = "order",
) -> Levels:
    """Categories from a column: category labels in the column's order
    (pandas' categories, or first appearance), or distinct numbers and
    times ascending; with ``order``, those levels in that order, refused
    at `role` (``"barplot order"``). With ``whole``, levels of a category
    column keep its dictionary."""
    if column.kind == "category":
        codes = column.values.astype(np.int64)
        labels = list(column.dictionary)
    elif column.kind in ("number", "time"):
        v = values(column)
        distinct, inverse = np.unique(v[np.isfinite(v)], return_inverse=True)
        codes = np.full(len(v), -1, dtype=np.int64)
        codes[np.isfinite(v)] = inverse
        labels = [level_label(value, column.kind) for value in distinct]
    else:
        raise TypeError(f"{column.kind} columns cannot be read as categories")
    if order is not None:
        wanted = [_order_label(level, column.kind, f"{role}[{i}]") for i, level in enumerate(order)]
        if len(set(wanted)) != len(wanted):
            raise ChartError(
                f"{role}: lists a level twice; give each once; received {list(order)!r}"
            )
        position = {label: i for i, label in enumerate(wanted)}
        remap = np.array([position.get(label, -1) for label in labels] + [-1], dtype=np.int64)
        codes = remap[codes]
        labels = wanted
    else:
        # Only the levels rows have, in their order.
        present = np.zeros(len(labels) + 1, dtype=bool)
        present[codes] = True
        kept = np.flatnonzero(present[:-1])
        remap = np.full(len(labels) + 1, -1, dtype=np.int64)
        remap[kept] = np.arange(len(kept))
        codes = remap[codes]
        if whole and column.kind == "category":
            return Levels(codes, tuple(labels[i] for i in kept), tuple(labels), kept)
        labels = [labels[i] for i in kept]
    return Levels(codes, tuple(labels), kind=column.kind)


def by_level(
    given: Mapping[Any, Any], kind: str, levels: Sequence[str], role: str, noun: str
) -> list[Any]:
    """The value a dict by level gives each of `levels` of a column of
    `kind`, refused at `role` (``"lineplot dashes"``) without one."""
    by_label = {_order_label(key, kind, role): value for key, value in given.items()}
    missing = [label for label in levels if label not in by_label]
    if missing:
        raise ChartError(
            f"{role}: gives no {noun} for {', '.join(map(repr, missing))}; give one for every level"
        )
    return [by_label[label] for label in levels]


def _order_label(level: Any, kind: str, role: str) -> str:
    """A level of an order as the column's levels are labeled: numbers and
    times of a number or time column as their labels, anything else as text;
    a missing value (NaN, NaT, pandas' NA) is refused at `role`."""
    if _is_missing(level):
        raise ChartError(f"{role}: expected a level; received {shown(level)}, a missing value")
    if isinstance(level, str) or kind not in ("number", "time"):
        return str(level)
    if kind == "number" and is_number(level) and not isinstance(level, bool):
        return level_label(float(level), kind)
    try:
        return level_label(_time_ms(level), kind)
    except TypeError:
        raise ChartError(f"{role}: expected a time; received {shown(level)}") from None


def level_label(value: float, kind: str) -> str:
    """A number or time as a category label."""
    if kind == "time":
        stamp = np.datetime64(int(round(value)), "ms")
        text = str(stamp)
        return text[:10] if text.endswith("T00:00:00.000") else text
    if float(value).is_integer() and abs(value) < 2**53:
        return str(int(value))
    return np.format_float_positional(value, trim="-")


# Grouping ------------------------------------------------------------------------


@dataclass
class Grouping:
    """Rows grouped by the levels of category variables (facets, series, a
    category axis), in order of those levels: each group's key (one level
    index per variable) and rows."""

    variables: list[Levels]
    keys: np.ndarray  # (groups, variables) level indices
    rows: list[np.ndarray] = field(repr=False)

    def __iter__(self) -> Iterator[tuple[tuple[int, ...], np.ndarray]]:
        for key, rows in zip(self.keys, self.rows, strict=True):
            yield tuple(int(k) for k in key), rows


def group(variables: Sequence[Levels], rows: np.ndarray) -> Grouping:
    """Groups `rows` (indexes of complete rows) by the variables' levels."""
    variables = list(variables)
    if not variables:
        # One group of every row, or none without rows.
        count = 1 if len(rows) else 0
        return Grouping([], np.zeros((count, 0), dtype=np.int64), [rows] if count else [])
    if len(rows) == 0:
        return Grouping(variables, np.zeros((0, len(variables)), dtype=np.int64), [])
    codes = [v.codes[rows] for v in variables]
    sizes = [len(v) for v in variables]
    combinations = math.prod(sizes)
    if combinations <= np.iinfo(np.intp).max:
        # Each row's place among every combination of levels, in the smallest
        # type that holds them: NumPy sorts 16-bit integers in linear time.
        places = np.ravel_multi_index(codes, sizes)
        places = places.astype(np.min_scalar_type(combinations - 1), copy=False)
    else:
        # Its place among the combinations that occur.
        places = np.unique(np.stack(codes), axis=1, return_inverse=True)[1].reshape(-1)
    order = np.argsort(places, kind="stable")
    ordered = places[order]
    starts = np.flatnonzero(np.r_[True, ordered[1:] != ordered[:-1]])
    keys = np.stack([column[order[starts]] for column in codes], axis=1)
    parts = np.split(rows[order], starts[1:])
    return Grouping(variables, keys, parts)


def facets(options: Mapping[str, Any], function: str) -> tuple[str | None, str | None]:
    """The ``facet_row`` and ``facet_column`` among an express function's
    chart options, whose panels it computes its statistics in. ``facet``
    (wrapped panels) and ``panels`` (subplots) are refused: the computed
    tables hold no other columns to split, and the marks name no panel."""
    for name in ("facet", "panels"):
        if _given(options.get(name)):
            raise ChartError(
                f"{function} {name}: express computes statistics per panel of facet_row "
                "and facet_column; facet by those instead"
            )
    return options.get("facet_row"), options.get("facet_column")


def sharing_fields(scope: str | None, facet_row: str | None, facet_column: str | None) -> list[str]:
    """The facet fields whose values the panels sharing an axis have in
    common, as its ``scope`` says: none for the chart's (every panel shares
    it), both for each panel's own, or a row's or a column's field."""
    if scope == "panel":
        return [name for name in (facet_row, facet_column) if name is not None]
    if scope == "row" and facet_row is not None:
        return [facet_row]
    if scope == "column" and facet_column is not None:
        return [facet_column]
    return []


def refuse_facets(options: Mapping[str, Any], function: str, reason: str) -> None:
    """Refuses facets and panels in a function whose chart cannot take
    them, for `reason`."""
    for name in ("facet", "facet_row", "facet_column", "panels"):
        if _given(options.get(name)):
            raise ChartError(f"{function} {name}: {reason}; draw a chart per subset of the rows")


def _given(option: Any) -> bool:
    """Whether a facet or panels option is given (an empty list is none)."""
    return option is not None and not (listlike(option) and len(option) == 0)


def variables_of(
    source: Source,
    function: str,
    facet_row: str | None,
    facet_column: str | None,
    series: str | None,
    series_order: Sequence[Any] | None = None,
    *,
    axes: Sequence[str | None] = (),
) -> dict[str, Levels]:
    """The category variables rows group by, in order: facet row, facet
    column, then series, by column name. None of them may be one of the
    `axes` a chart plots, whose column the chart's table holds as it is."""
    out: dict[str, Levels] = {}
    for name, role, given in (
        (facet_row, "facet_row", None),
        (facet_column, "facet_column", None),
        (series, "series", series_order),
    ):
        if name is None:
            continue
        if name in out:
            raise ChartError(
                f"{function} {role}: column {name!r} already facets or splits the chart; "
                "give facet_row, facet_column, and series different columns"
            )
        if name in axes:
            raise ChartError(
                f"{function} {role}: column {name!r} is also plotted on an axis; to group by "
                "it, pass a copy of the column under another name"
            )
        # Series keep their column's dictionary, whose order gives their colors.
        column = source.column(name, f"{function} {role}")
        out[name] = levels(column, given, whole=role == "series", role=f"{function} series_order")
    return out


def check_axes_differ(x: str, y: str, function: str) -> None:
    """Refuses one column on both axes: the chart's table holds a column once."""
    if x == y:
        raise ChartError(
            f"{function} y: names x's column {x!r} too; pass a copy of it under another name"
        )


def category_axes(
    source: Source, x: str, y: str, series: str | None, orient: str | None, function: str
) -> tuple[bool, str, str, Column]:
    """Whether a categorical plot's values run along x, the names of its
    category and value columns, and the value column, refused unless it
    holds numbers."""
    xc, yc = source.column(x, f"{function} x"), source.column(y, f"{function} y")
    horizontal = orient in ("h", "y") or (
        orient is None and yc.kind == "category" and xc.kind != "category"
    )
    category, value = (y, x) if horizontal else (x, y)
    column = xc if horizontal else yc
    if column.kind != "number":
        raise ChartError(
            f"{function} {'x' if horizontal else 'y'}: column {value!r} holds {column.kind} "
            "values; expected number"
        )
    if series is not None and series == category:
        raise ChartError(
            f"{function} series: column {series!r} is the category axis; split by another column"
        )
    return horizontal, category, value, column


def complete(n: int, *columns: Column | None, levels_of: Sequence[Levels] = ()) -> np.ndarray:
    """Indexes of the rows with a value in every given column and a level
    in every given category variable."""
    mask = np.ones(n, dtype=bool)
    for column in columns:
        if column is None:
            continue
        if column.kind == "category":
            mask &= column.values >= 0
        else:
            mask &= np.isfinite(values(column))
    for variable in levels_of:
        mask &= variable.codes >= 0
    return np.flatnonzero(mask)


def weight_column(
    source: Source, weight: str | None, function: str, taken: Sequence[str | None]
) -> Column | None:
    """The ``weight`` column, refusing one the chart already uses (None without one)."""
    if weight is None:
        return None
    if weight in taken:
        raise ChartError(
            f"{function} weight: column {weight!r} is plotted or groups the chart too; "
            "weigh rows by another column"
        )
    return source.column(weight, f"{function} weight", ("number",))


def weights_of(
    column: Column | None, rows: np.ndarray, weight: str | None, function: str
) -> np.ndarray | None:
    """The weights of the data's rows, refusing negative ones among the
    complete `rows` (None without weights)."""
    if column is None:
        return None
    w = values(column)
    if np.any(w[rows] < 0):
        raise ChartError(
            f"{function} weight: column {weight!r} holds negative values; "
            "weights count rows, from 0 up"
        )
    return w


def unit_ranks(
    source: Source, units: str | None, function: str, taken: Sequence[str | None]
) -> tuple[np.ndarray, Column] | None:
    """Each row's unit as its rank among the units' values in ascending order
    (labels for categories), as Seaborn's bootstrap orders units, and the
    column (None without units)."""
    if units is None:
        return None
    if units in taken:
        raise ChartError(
            f"{function} units: column {units!r} is plotted or groups the chart too; "
            "give the sampling units' own column"
        )
    column = source.column(units, f"{function} units", ("category", "number", "time"))
    if column.kind == "category":
        order = sorted(range(len(column.dictionary)), key=lambda code: column.dictionary[code])
        rank = np.empty(len(column.dictionary) + 1, dtype=np.int64)
        rank[order] = np.arange(len(order))
        rank[-1] = -1
        return rank[column.values], column
    v = values(column)
    ranks = np.full(len(v), -1, dtype=np.int64)
    finite = np.isfinite(v)
    ranks[finite] = np.unique(v[finite], return_inverse=True)[1].reshape(-1)
    return ranks, column


# Tables charts draw --------------------------------------------------------------


def category_column(codes: Sequence[int] | np.ndarray, labels: Sequence[str]) -> Column:
    return Column("category", np.asarray(codes, dtype="<i4"), tuple(labels))


def number_column(data: Sequence[float] | np.ndarray, like: Column | None = None) -> Column:
    """Numbers, or with ``like`` a time column, times of its kind."""
    numbers = np.asarray(data, dtype="<f8")
    if like is None or like.kind != "time":
        return Column("number", numbers)
    return Column("time", numbers, naive=like.naive)


def rows_table(variables: Mapping[str, Levels], rows: np.ndarray) -> dict[str, Column]:
    """Category columns of the grouping variables at source rows."""
    return {name: variable.column(variable.codes[rows]) for name, variable in variables.items()}


def keyed_table(
    variables: Mapping[str, Levels], keys: Sequence[Sequence[int]] | np.ndarray
) -> dict[str, Column]:
    """Category columns of the grouping variables from each computed row's key
    (a level index per variable, as ``group`` gives them)."""
    if not variables:
        return {}
    stacked = np.asarray(keys, dtype=np.int64).reshape(-1, len(variables))
    return {
        name: variable.column(stacked[:, i]) for i, (name, variable) in enumerate(variables.items())
    }


def repeated(
    keys: Sequence[Sequence[int]] | np.ndarray, counts: int | Sequence[int], width: int
) -> np.ndarray:
    """Each group's key, of `width` levels, once for each of its rows (`counts` of them)."""
    stacked = np.asarray(keys, dtype=np.int64).reshape(len(keys), width)
    return np.repeat(stacked, np.asarray(counts, dtype=np.intp), axis=0)


def subset(table: Mapping[str, Column], rows: np.ndarray | slice) -> dict[str, Column]:
    """Some rows of a table."""
    return {name: column.holding(column.values[rows]) for name, column in table.items()}


def fresh(wanted: Sequence[str], taken: set[str]) -> list[str]:
    """Names for computed columns that no column of the table already has."""
    out = []
    for name in wanted:
        while name in taken:
            name += "_"
        taken.add(name)
        out.append(name)
    return out


def by(series: str | None) -> str:
    """How a description names the series variable."""
    return f", by {series}" if series else ""


def readable(table: Mapping[str, Column]) -> dict[str, np.ndarray]:
    """A table as ``Statistics`` shows it: arrays of values, labels for categories."""
    out: dict[str, np.ndarray] = {}
    for name, column in table.items():
        if column.kind == "category":
            labels = np.array(list(column.dictionary) + [None], dtype=object)
            out[name] = labels[column.values]
        else:
            out[name] = column.values.astype("<f8").copy()
        out[name].setflags(write=False)
    return out


# Options --------------------------------------------------------------------------


def seed_of(seed: int | None, function: str) -> int:
    """The seed resampling uses: the one given, or for None one drawn now,
    which the call records, so that a recompute draws as this call did."""
    if seed is None:
        drawn = int(np.random.SeedSequence().entropy % 2**32)  # type: ignore[operator]
        making = _MAKING.get()
        if making is not None:
            making.resolved["seed"] = drawn
        return drawn
    if seed < 0:
        raise ChartError(
            f"{function} seed: expected a whole number of at least 0; received {shown(seed)}"
        )
    return seed


def error_method(
    errorbar: ErrorBar, function: str
) -> tuple[ErrorMethod, float] | ErrorFunction | None:
    """An ``errorbar`` argument as a method and its level, or a function of
    a group's values giving its interval."""
    if errorbar is None or (callable(errorbar) and not isinstance(errorbar, str)):
        return errorbar
    if isinstance(errorbar, str):
        method, level = errorbar, _LEVELS.get(errorbar)
    else:
        try:
            method, level = errorbar
        except (TypeError, ValueError):
            raise ChartError(
                f'{function} errorbar: expected ("ci", 95), ("pi", 50), ("se", 1), ("sd", 1), '
                f"a method name, a function of the values, or None; received {shown(errorbar)}"
            ) from None
    if not isinstance(method, str) or method not in _LEVELS:
        raise ChartError(
            f"{function} errorbar: expected the method {listed(list(_LEVELS))}; "
            f"received {shown(method)}"
        )
    if not is_finite(level):
        raise ChartError(f"{function} errorbar: expected a finite level; received {shown(level)}")
    if level <= 0 or (method in ("ci", "pi") and level > 100):
        bound = "from above 0 to 100" if method in ("ci", "pi") else "above 0"
        raise ChartError(
            f"{function} errorbar: expected a {method} level {bound}; received {shown(level)}"
        )
    return method, float(level)


def check_estimator(estimator: Any, role: str, *, none: bool = False) -> None:
    """Refuses, at `role` (the function and option), an estimator other than
    a named one or a function (or, with `none`, None)."""
    if callable(estimator) or (none and estimator is None):
        return
    names = get_args(NamedEstimator)
    if not isinstance(estimator, str) or estimator not in names:
        raise ChartError(
            f"{role}: expected {', '.join(map(shown, names))}, a function of the values"
            + (", or None" if none else "")
            + f"; received {shown(estimator)}"
        )


def checked_estimate(value: Any, role: str, where: str) -> float:
    """What an estimator function returned for a group (`where`), refused at
    `role` unless it is one finite number."""
    number = finite(value, role)
    if number is None:
        raise ChartError(f"{role}: returned {shown(value)} for {where}; return one finite number")
    return number


def checking(
    estimator: Estimator, role: str, sample: np.ndarray, where: Callable[[], str]
) -> Estimator:
    """`estimator`, a function's results checked (see `checked_estimate`)
    each time it is called, on a group's values `sample` (`where` names
    the group) or a resample of them; a named estimator as it is."""
    if not callable(estimator):
        return estimator
    given = estimator

    def checked(values: np.ndarray) -> float:
        group = where() if values is sample else f"a resample of {where()}"
        return checked_estimate(given(values), role, group)

    return checked


def checked_ends(value: Any, role: str, where: str) -> tuple[float, float]:
    """What an interval function returned for a group (`where`), refused at
    `role` unless it is two finite numbers, low first."""
    cause = None
    try:
        low, high = (checked_estimate(end, role, where) for end in value)
    except (TypeError, ValueError) as error:
        low = high = math.nan
        cause = error.__cause__
    if not low <= high:
        raise ChartError(
            f"{role}: returned {shown(value)} for {where}; return the interval's two finite "
            "ends, low first"
        ) from cause
    return low, high


def function_name(function: Callable[..., Any], noun: str) -> str:
    """How a description names a function the caller gave: by its name, or
    as `noun` for lambdas."""
    name = getattr(function, "__name__", "")
    return name if name and name != "<lambda>" else noun


def describe_interval(
    method: ErrorMethod | ErrorFunction,
    level: float,
    n_boot: int,
    seed: int | None,
    units: str | None = None,
) -> str:
    """How an interval was computed, in words."""
    if callable(method):
        return f"intervals from {function_name(method, 'a function')} of the values"
    amount = f"{level:g}"
    if method == "ci":
        resampled = (
            f"{n_boot:,} resamples of the units of {units} and the rows within them"
            if units
            else f"{n_boot:,} resamples"
        )
        return (
            f"{amount}% bootstrap confidence intervals ({resampled}, seed {seed}, "
            "percentile method)"
        )
    if method == "pi":
        return f"{amount}% percentile intervals of the data"
    noun = "standard error" if method == "se" else "standard deviation"
    return f"±{amount} {noun}{'' if level == 1 else 's'}"


def dropped_sentence(dropped: int, roles: Sequence[str | None], ordered: bool = False) -> str:
    """Says how many rows were left out, missing a value of the columns
    `roles` names or, `ordered`, with a level not in the order given."""
    if dropped == 0:
        return ""
    names = list(dict.fromkeys(role for role in roles if role))
    if len(names) <= 2:
        listed = " or ".join(names)
    else:
        listed = f"{', '.join(names[:-1])}, or {names[-1]}"
    rows = "row" if dropped == 1 else "rows"
    outside = ", or with a level not in the order given," if ordered else ""
    return f" {dropped:,} {rows} missing {listed}{outside} were left out."


def check_n_boot(n_boot: int, function: str) -> None:
    if n_boot < 1:
        raise ChartError(
            f"{function} n_boot: expected a whole number of at least 1; received {shown(n_boot)}"
        )


def check_grid_size(grid_size: int, role: str) -> None:
    """Refuses a density or fit grid of fewer than two points, at ``role``."""
    if grid_size < 2:
        raise ChartError(
            f"{role}: expected a whole number of at least 2; received {shown(grid_size)}"
        )


def dodged(
    dodge: Any,
    function: str,
    variables: Mapping[str, Levels],
    series: str | None,
    categories: Levels,
    rows: np.ndarray,
) -> bool:
    """Whether a categorical function's series stand side by side: as
    ``dodge`` says, or with ``"auto"``, as Seaborn's, where some category
    of some facet panel holds rows of two series levels or more."""
    check_choice(dodge, f"{function} dodge", (True, False, "auto"))
    if series is None:
        return False
    if dodge != "auto":
        return dodge
    # Each row's place (its facet panel and category), and the place with its
    # series level, as one number each.
    place = np.zeros(len(rows), dtype=np.int64)
    for levels in [*(v for name, v in variables.items() if name != series), categories]:
        place = place * (len(levels) + 1) + levels.codes[rows] + 1
    hue = variables[series]
    pair = place * (len(hue) + 1) + hue.codes[rows] + 1
    return len(np.unique(place)) != len(np.unique(pair))


def check_choice(value: Any, name: str, choices: Sequence[Any]) -> None:
    """Refuses a value not among `choices`, at `name` (the function and option)."""
    # Only words and numbers are compared: pandas' NA, or an array, has no truth.
    if not (value is None or isinstance(value, (str, numbers.Number))) or value not in choices:
        raise ChartError(f"{name}: expected {listed(choices)}; received {shown(value)}")


def option_of(given: Any, name: str) -> Any:
    """Option `name` of options given as an object or a dict of them; None unset."""
    return given.get(name) if isinstance(given, Mapping) else getattr(given, name, None)


def neutral(theme: Any) -> str:
    """A color for marks that stand apart from the data (Seaborn's dark gray
    error bars), readable on the chart's theme."""
    name = theme.get("extends") if isinstance(theme, dict) else theme
    if name in ("dark", "high-contrast-dark"):
        return "#c8c8c8"
    if name == "auto":
        return "#8a8a8a"
    return "#424242"


def axis_defaults(settings: dict[str, Any], axis: str, **defaults: Any) -> None:
    """Gives the chart's ``axis`` (``x_axis`` or ``y_axis``) the settings of
    ``defaults`` its caller's own axis leaves unset."""
    given = settings.get(axis)
    if given is None:
        settings[axis] = AxisOptions(**defaults)
    elif isinstance(given, Mapping):
        settings[axis] = {**defaults, **{k: v for k, v in given.items() if v is not None}}
    else:
        unset = {name: value for name, value in defaults.items() if getattr(given, name) is None}
        settings[axis] = dataclasses.replace(given, **unset)


def whole_counts(settings: dict[str, Any], axis: str) -> None:
    """Gives the chart's ``axis``, of counts of rows, ticks no finer than
    whole numbers, unless its caller's own axis sets ticks or is a log axis
    (whose ticks follow powers of ten)."""
    if option_of(settings.get(axis), "type") != "log":
        axis_defaults(settings, axis, ticks=Ticks(finest=1))


def column_name(chart: Chart | Mapping[str, Any], column: str) -> Any:
    """How a series or an axis of ``column`` alone is named: by the column's
    label (``hg.LabelPart(label=...)``) where the chart has field displays,
    so they name it, else by the column's name. (``chart``: a chart, or the
    options it is made with.)"""
    settings = chart._settings if isinstance(chart, Chart) else chart
    return [LabelPart(label=column)] if settings.get("fields") is not None else column


def make_chart(
    data: Mapping[str, Column] | None,
    options: Mapping[str, Any],
    *,
    sentence: str,
    palette: Sequence[str] | None = None,
    x_label: str | None = None,
    y_label: str | None = None,
) -> Chart:
    """An express chart: the chart options given (facets among them), the
    ``palette`` as the theme's, axes labeled by default, and the description
    ending with ``sentence``."""
    settings: dict[str, Any] = dict(options)
    if palette is not None:
        given = settings.get("theme")
        theme = (
            Theme(extends=given)  # type: ignore[arg-type]
            if given is None or isinstance(given, str)
            else given
            if isinstance(given, Theme)
            else located("theme", lambda: _built(given, Theme, "theme"))
        )
        tokens = theme.tokens if isinstance(theme.tokens, Tokens) else Tokens()
        settings["theme"] = dataclasses.replace(
            theme, tokens=dataclasses.replace(tokens, palette=list(palette))
        )
    for axis, label in (("x_axis", x_label), ("y_axis", y_label)):
        # Titled by the column unless the caller's axis titles itself.
        if label is not None:
            column = isinstance(data, Mapping) and label in data
            titled = column_name(settings, label) if column else label
            axis_defaults(settings, axis, title=titled)
    given = settings.get("description")
    settings["description"] = f"{given} {sentence}".strip() if given else sentence.strip()
    chart = _chart_of(data, settings)  # type: ignore[arg-type]
    # The tables its marks read beside its data (subsets, fits, steps) are
    # made from it: their series take its values' colors and legend entries.
    chart._made_from_data = True
    return chart
