"""Interaction reported by the browser: viewports, selections, and the data under the pointer.

The browser sends plain JSON: numbers, with times as epoch milliseconds on the
axes it names in ``time``, and category positions as their labels. These
functions turn it into Python values, with datetimes for times, and back.
"""

from __future__ import annotations

import datetime as _dt
import json
import math
from collections.abc import Collection, Mapping
from dataclasses import dataclass, replace
from types import MappingProxyType
from typing import Any, ClassVar, Literal, TypeVar

from ._data import _time_ms, listlike
from ._derive import Expr
from ._errors import (
    ChartError,
    Hint,
    check_hints,
    hints_of,
    is_number,
    located,
    python_values,
    shown,
)

#: A position on an axis as Python sees it: a number, a datetime on time
#: axes (naive, in UTC, like the datetimes herceg reads), or a category label.
Value = float | _dt.datetime | str

#: A range on an axis: its two ends, ascending (category labels in axis
#: order, None for the band of rows missing a category).
Range = tuple[Value, Value] | tuple[str | None, str | None]

#: Item keys from the top level through a tree's current drill root.
DrillRoot = tuple[str, ...]
#: Manual network node positions, in layout units rather than pixels.
ItemPositions = dict[str, tuple[float, float]]

_EPOCH = _dt.datetime(1970, 1, 1)


@dataclass(frozen=True)
class Viewport:
    """What a chart shows when zoomed: the visible ``x`` range and the ranges of
    the left (``y``) and right (``y_right``) y axes, each None when that axis
    is not zoomed and shows its configured domain or its data. ``y_axes``
    holds the ranges of the chart's value axes of ``y_axes`` by name, None
    for one not zoomed (``{"rate": (0.02, 0.03)}``): reports name every one
    the panel draws along (None without any); a change of view sets those it
    names."""

    x: Range | None = None
    y: Range | None = None
    y_right: Range | None = None
    y_axes: Mapping[str, Range | None] | None = None


@dataclass(frozen=True)
class BrushSelection:
    """What is brushed: the ``x`` and ``y`` ranges (None along an axis the brush
    leaves alone; a lasso's extent) and a ``lasso``'s outline as ``(x, y)``
    points. The outline's points are numbers or datetimes; on a category axis
    they are band positions, the first category at 0. ``panels`` names the
    subplot of a map's or network's lasso; None for the chart's own."""

    x: Range | None = None
    y: Range | None = None
    lasso: tuple[tuple[float | _dt.datetime, float | _dt.datetime], ...] | None = None
    panels: tuple[str, ...] | None = None
    #: The value axis of the chart's ``y_axes`` its ``y`` range and lasso
    #: are in the units of, by name; None for y's (or y_right's, in a panel
    #: drawing along it alone).
    y_scale: str | None = None


@dataclass(frozen=True)
class MissingCategory:
    """The missing category of column ``field``, as a part of an item's name
    where columns share one space of names: a Sankey diagram's node of rows
    missing their source (``hg.MissingCategory(field="from")``) is not its
    node of rows missing their target, while a name in both columns is one
    node. Elsewhere a missing category's part is None."""

    field: str


@dataclass(frozen=True)
class ItemReference:
    """An item of the mark whose ``id`` is ``mark``: the parts of its key
    after the mark's, as events' item keys write them. A part is a name, a
    number, None, a bin's ``(from, to)``, or ``hg.MissingCategory``:
    ``hg.ItemReference("flows", (hg.MissingCategory(field="from"), "South"))``
    names a Sankey diagram's link from its node of rows missing a source."""

    mark: str
    item: tuple[Any, ...]


@dataclass(frozen=True)
class SeriesPair:
    """The series of a value column and a series column's value, of a mark
    of several value columns split by a series column
    (``y=["revenue", "cost"], series="region"``): ``value`` None for rows
    missing the category."""

    field: str
    value: str | None


@dataclass(frozen=True)
class SeriesReference:
    """A series of the mark whose ``id`` is ``mark``, by its name: a value
    column, a series column's value (None for the series of rows missing
    its category, see ``hg.FieldDisplay(include_missing_category=True)``),
    or for several value columns split by a series column, the pair of the
    two (``hg.SeriesPair("revenue", "North")``)."""

    mark: str
    series: str | SeriesPair | None


@dataclass(frozen=True)
class ItemSelection:
    """Items selected (``select="items"``): by their keys, as events and
    inspections name them, or by ``hg.ItemReference``. The chart reports
    them by their keys."""

    items: tuple[str | ItemReference, ...]


@dataclass(frozen=True)
class SeriesSelection:
    """Series selected (``select="series"``): by their keys, as events and
    the legend name them, or by ``hg.SeriesReference``. The chart reports
    them by their keys."""

    series: tuple[str | SeriesReference, ...]


#: The chart's selection: a brush's, or items or series.
ChartSelection = BrushSelection | ItemSelection | SeriesSelection


@dataclass(frozen=True)
class ViewEdge:
    """The view came near an end of what the chart's ``limits`` let a scale show
    (``widget.on_edge``): the ``scale`` ("x", "y", "y_right", or a value
    axis of the chart's ``y_axes`` by name) and its
    ``instance`` (see ``hg.ScaleInstance``), the ``side`` ("start", its low
    values, or "end"), what the view shows (``domain``), the ``bound`` it is
    near (the extent's end, or the data's), the panels drawing the instance
    (``panels``, ``("",)`` in a chart of one panel), and what moved the view
    there (``cause``: "pointer", "wheel", "keyboard", "api", "sync", "data",
    or "options")."""

    scale: str
    instance: str
    side: str
    domain: Range
    bound: float | _dt.datetime
    cause: str
    panels: tuple[str, ...]


def decode_edge(payload: Any) -> ViewEdge:
    """An edge event from the browser (``EdgePayload``), with datetimes on
    time axes. Raises ValueError for one of another shape."""
    if not isinstance(payload, Mapping):
        raise ValueError(f"an edge event is an object, not {payload!r}")
    scale, instance, panels, time = _scale_instance(payload)
    side, cause, ends = (payload.get(key) for key in ("side", "cause", "domain"))
    bound: Any = payload.get("bound")
    if side not in ("start", "end") or cause not in _CAUSES:
        raise ValueError(f"an edge has a side and a cause, not {side!r} and {cause!r}")
    if not (isinstance(ends, list) and len(ends) == 2 and all(map(_finite, [*ends, bound]))):
        raise ValueError(f"an edge's domain and bound are finite numbers: {payload!r}")
    low, high = ends
    return ViewEdge(
        scale=scale,
        instance=instance,
        side=side,
        domain=(_time(float(low), time), _time(float(high), time)),
        bound=_time(float(bound), time),
        cause=cause,
        panels=panels,
    )


@dataclass(frozen=True)
class RowLink:
    """A row's link, as its column's ``hg.Link`` makes it: an http, https,
    mailto, or relative URL, and its text."""

    url: str
    text: str


@dataclass(frozen=True)
class InspectedField:
    """A column of the row a tooltip is at that its mark's tooltip shows
    (``hg.Tooltip(fields=...)``)."""

    field: str
    #: What the tooltip names it by.
    label: str
    #: "number", "time", or "category".
    kind: str
    #: A number, a datetime for times, a category, or None when missing.
    value: Value | None
    #: The value as the tooltip writes it.
    text: str
    #: The value's color, as the chart's field displays give it; None without one.
    color: str | None = None
    #: The value's link, as the chart's field displays make it (``hg.Link``);
    #: None without one, or where the row misses a value its URL reads.
    link: RowLink | None = None


#: A run's style as the browser writes it, by the names ``ContentStyle`` gives it.
_CONTENT_STYLE = {
    "fontSize": "font_size",
    "fontWeight": "font_weight",
    "fontStyle": "font_style",
    "color": "color",
    "opacity": "opacity",
}


@dataclass(frozen=True)
class ContentStyle:
    """The look of a run of a tooltip's row: its part's ``style`` (an
    ``hg.TextStyle``'s ``font_size``, ``font_weight``, ``font_style``,
    ``color``, and ``opacity``), None where the part gives none."""

    font_size: float | None = None
    font_weight: float | str | None = None
    font_style: str | None = None
    color: str | None = None
    opacity: float | None = None


@dataclass(frozen=True)
class ContentRun:
    """A run of a tooltip's row or heading as its mark's
    ``hg.Tooltip(content=...)`` or ``(heading=...)`` wrote it: a part's text,
    in its part's style."""

    text: str
    style: ContentStyle | None = None


@dataclass(frozen=True)
class InspectedPoint:
    """One point under the pointer: a series' value, or a pie slice, a tree's node,
    and other items of charts without axes."""

    #: What the tooltip names the point by: its series' name, a heatmap cell's
    #: row category, or an item's name.
    label: str
    #: None for a missing value.
    value: float | None
    #: The value as the tooltip shows it.
    text: str
    #: The point's row in its mark's data, as the chart holds it (``df.iloc[row]``
    #: of the dataframe given, or of a derived table's result; a choropleth's
    #: feature joined by ``geojson=``). None where no one row is the point:
    #: histogram bins, box plot and violin groups, pie slices, funnel stages,
    #: tree nodes, and network and Sankey nodes and links. Rows of live charts
    #: streaming with ``max_rows`` renumber as old rows are dropped.
    row: int | None = None
    #: The point's mark: its index among the chart's marks, in the order they were added.
    mark: int = 0
    #: The mark's ``id``, when it has one.
    mark_id: str | None = None
    #: Identifies the point's series (or item) in the chart.
    key: str = ""
    #: The columns of ``row`` its mark's tooltip shows besides its value.
    fields: tuple[InspectedField, ...] = ()
    #: An item's names from the top, as its data has them: a tree node's
    #: path below the whole tree's root (drilled or not), a pie slice's or a
    #: funnel stage's category; None among them names a missing value's node
    #: or slice, where the chart's fields include it. None for other points.
    names: tuple[str | None, ...] | None = None
    #: The point's row as its mark's ``hg.Tooltip(content=...)`` wrote it, in
    #: place of ``label`` and ``text``: each part's text and style, as
    #: inspected. None for marks without content.
    content: tuple[ContentRun, ...] | None = None
    #: The heading its mark's ``hg.Tooltip(heading=...)`` wrote for it, which
    #: heads a tooltip showing this point alone: each part's text and style,
    #: as inspected. None for marks without a heading.
    heading: tuple[ContentRun, ...] | None = None
    #: What a row selection holds of the rows behind the point, for a mark of
    #: a table its binding reaches through lineage, while the channel holds a
    #: selection; None otherwise.
    coverage: Coverage | None = None


@dataclass(frozen=True)
class CoverageMeasure:
    """Experimental: may change in a minor release without a deprecation period.

    What the selected rows behind an aggregate measure of it: their own
    count, sum, mean, median, quartile, extreme, deviation, variance,
    distinct count, or first or last value, as the aggregate is."""

    #: The aggregate's column.
    field: str
    #: The aggregate of the selected rows.
    selected: float
    #: The aggregate's value: of all its rows.
    total: float


@dataclass(frozen=True)
class Coverage:
    """Experimental: may change in a minor release without a deprecation period.

    What a row selection holds of the rows behind an inspected point, for a
    mark of a table its binding reaches through lineage: a bar of
    ``hg.group_rows`` bound to its source's selection."""

    #: Rows behind the point the channel holds.
    selected: int
    #: Rows behind the point.
    total: int
    #: "none" with none selected, "all" with every one, "partial" otherwise.
    state: Literal["none", "partial", "all"]
    #: The binding's channel.
    channel: str
    #: For one aggregate of a column of the bound data, what the selected
    #: rows measure of it; None otherwise (a calculated column, an aggregate
    #: of aggregates, a rolling window, a statistic of no value such as the
    #: mean of no rows).
    measure: CoverageMeasure | None = None


@dataclass(frozen=True)
class InspectedTotal:
    """A mark's total in a reading along an axis (``hg.Tooltip(total=...)``):
    the sum of the values the reading lists of the mark."""

    #: What the row names it by: its ``label``, "Total" by default.
    label: str
    #: The sum of the values of the mark's points the reading lists.
    value: float
    #: The sum as the tooltip writes it.
    text: str
    #: How many of the reading's points it sums.
    count: int
    #: The mark: its index among the chart's marks, in the order they were added.
    mark: int = 0
    #: The mark's ``id``, when it has one.
    mark_id: str | None = None


@dataclass(frozen=True)
class Inspection:
    """The data under the pointer, as the tooltip shows it.

    ``value`` is the snapped position on the inspected axis: x, or y for
    horizontal bars (``axis == "y"``). For a pie slice (``axis == "item"``),
    it is the slice's value, and ``label`` names what the values measure.
    """

    axis: Literal["x", "y", "item"]
    value: Value | None
    #: ``value`` as the axis labels it.
    label: str
    points: tuple[InspectedPoint, ...]
    #: The facet value of the panel, in charts with facets; with ``facet_row``
    #: and ``facet_column``, both values as a JSON array, as in ``'["North","A"]'``.
    panel: str | None = None
    #: A 3D chart's point by column: numbers (datetimes as epoch milliseconds)
    #: and category labels; None for other charts.
    values: dict[str, float | str] | None = None
    #: Each mark's total, in the marks' order, for marks whose tooltip asks
    #: for one (``hg.Tooltip(total=True)``) and that a reading along an axis
    #: lists points of; empty otherwise, and for mode "nearest" and items.
    totals: tuple[InspectedTotal, ...] = ()
    #: Along y, the scale ``value`` and ``label`` are on where it is not y:
    #: "y_right", or a value axis of the chart's ``y_axes`` by name; None
    #: for y's, x's, and items.
    scale: str | None = None


@dataclass(frozen=True)
class Box:
    """A box in CSS pixels from the chart's top left corner."""

    x: float
    y: float
    width: float
    height: float


@dataclass(frozen=True)
class Pointer:
    """Where the pointer is, unsnapped: ``x`` and ``y`` in CSS pixels from the
    chart's top left corner, the ``panel`` it is over (its key, ``""`` in a
    chart of one panel; None over none), and whether it is ``in_plot``.
    ``values`` holds its place on the panel's axes ("x", "y", "y_right", and
    the value axes of the chart's ``y_axes`` by name):
    numbers, datetimes on time axes, and on category axes a fractional band
    position. ``categories`` names, on category axes, the band nearest it
    along the axis: the band it is in, the nearer of two it is between, or
    the first or last beside them (None for the band of rows missing a
    category); only
    within the plot's span along the axis (in a chart of one panel, under
    the plot too, over its x axis' labels), none beyond it. Axes the panel
    lacks are left out."""

    x: float
    y: float
    panel: str | None
    in_plot: bool
    values: Mapping[str, float | _dt.datetime]
    categories: Mapping[str, str | None]


@dataclass(frozen=True)
class ValueGroup:
    """A value an item groups by: rows whose ``field`` holds ``value`` (a
    datetime on time fields; None for rows missing one)."""

    field: str
    value: str | float | _dt.datetime | None


@dataclass(frozen=True)
class IntervalGroup:
    """An interval an item groups by, such as a bin: rows whose ``field`` is
    from ``start`` up to ``end``, and at ``end`` too where ``closed`` (as the
    last bin of a binning holds its right edge); datetimes on time fields."""

    field: str
    start: float | _dt.datetime
    end: float | _dt.datetime
    closed: bool = False


#: One thing an item groups by: a value of a field, or an interval of one.
ProvenanceGroup = ValueGroup | IntervalGroup


def _same(a: Expr | None, b: Expr | None) -> bool:
    """Whether two conditions are the same expression (or both none)."""
    return a.to_json() == b.to_json() if a is not None and b is not None else a is b


@dataclass(frozen=True, eq=False)
class ProvenanceSource:
    """An item's condition written on the table its mark's data was derived
    from first of all (``hg.derive``): that table's name (None for a table
    without one) and the ``condition`` its rows there meet, None where no
    condition says exactly which rows those are (a rolling window's)."""

    table: str | None
    condition: Expr | None

    def __eq__(self, other: object) -> bool:
        return (
            isinstance(other, ProvenanceSource)
            and self.table == other.table
            and _same(self.condition, other.condition)
        )


@dataclass(frozen=True, eq=False)
class Provenance:
    """What a clicked item stands for in its data (``event.target.provenance``
    on clicks, secondary presses, and Enter, never on hover): the ``groups`` it
    groups by on its mark's data (its position's category or bin, its
    series' value, a node's path, its ``item_key`` value, its facet panel's
    values, and what rows need to count: finite values, usable weights), the
    ``condition`` its rows there meet (with a view's filter;
    None where no condition says them exactly, as for a row without
    ``item_key``), and that condition through derived tables (``source``,
    None where the mark's data is not derived). Conditions are the same
    expressions the browser writes; forward ``condition.to_json()`` or use
    them as ``hg.row_view`` filters."""

    groups: tuple[ProvenanceGroup, ...]
    condition: Expr | None
    source: ProvenanceSource | None

    def __eq__(self, other: object) -> bool:
        return (
            isinstance(other, Provenance)
            and self.groups == other.groups
            and _same(self.condition, other.condition)
            and self.source == other.source
        )


@dataclass(frozen=True)
class ItemTarget:
    """A mark's item under the pointer or keyboard cursor: a bar, a point, a
    line's observation, a cell, a slice. ``mark`` is the mark's index among
    the chart's marks (``mark_id`` its id), ``item`` the item's key, the same
    in every frame while its name lasts, ``series`` its series' key, and
    ``row`` its row in its mark's data (None for items of no one row)."""

    kind: ClassVar[Literal["item"]] = "item"
    mark: int
    mark_id: str | None
    item: str
    series: str | None
    row: int | None
    #: The panel it is drawn in (``""`` in a chart of one panel).
    panel: str
    #: Where it is drawn: its box, or a line's observation's point.
    box: Box
    #: What it stands for, on clicks and secondary presses (see ``Provenance``); None on hover.
    provenance: Provenance | None = None


@dataclass(frozen=True)
class AxisLabelTarget:
    """A tick label of an axis: its ``scale`` ("x", "y", "y_right", or a value
    axis of the chart's ``y_axes`` by name), its
    tick ``layer`` ("major", or a listed axis' layer), the tick's ``value``
    (a datetime on time axes, a band position on category axes, whose
    ``category`` it names), and its ``text``."""

    kind: ClassVar[Literal["axisLabel"]] = "axisLabel"
    panel: str
    scale: str
    layer: str
    value: float | _dt.datetime
    category: str | None
    text: str
    box: Box


@dataclass(frozen=True)
class LegendEntryTarget:
    """An entry of a legend: what it names (``key``, as ``hidden_keys`` name
    it), its ``label``, the subplot whose legend it is in (None for the
    chart's), and what it acts on (``references``): each series and layout
    item it stands for, as ``hg.SeriesReference`` and ``hg.ItemReference``
    (one series name drawn by a line and an area is two). Marks without an
    ``id``, and groups of networks, maps, and 3D points, add none."""

    kind: ClassVar[Literal["legendEntry"]] = "legendEntry"
    key: str
    label: str
    panel: str | None
    references: tuple[SeriesReference | ItemReference, ...] = ()


@dataclass(frozen=True)
class PlotTarget:
    """A plot where no item is."""

    kind: ClassVar[Literal["plot"]] = "plot"
    panel: str


#: What input is on: the topmost thing drawn there that input addresses.
Target = ItemTarget | AxisLabelTarget | LegendEntryTarget | PlotTarget


@dataclass(frozen=True)
class InputEvent:
    """What hover, clicks, and secondary presses report (``widget.on_hover``,
    ``on_click``, ``on_context_menu``): where the ``pointer`` is (None for
    the keyboard and for cursors other charts share), the ``target`` it is
    on (None over nothing input addresses), the data the chart's inspection
    reads there (None where it reads none), what made it (``cause``:
    "pointer", "keyboard", "sync", or "api"), and the chart's ``revision``
    on screen."""

    pointer: Pointer | None
    target: Target | None
    inspection: Inspection | None
    cause: str
    revision: int


def decode_input_event(payload: Any) -> InputEvent:
    """An input event as the browser writes it (``inputEventPayload``),
    checked; raises ValueError for one of another shape."""
    if not isinstance(payload, dict):
        raise ValueError(f"expected an object, not {payload!r}")
    cause, revision = payload.get("cause"), payload.get("revision")
    if cause not in ("pointer", "keyboard", "sync", "api") or not (
        isinstance(revision, int) and not isinstance(revision, bool)
    ):
        raise ValueError(f"expected a cause and a revision, not {cause!r} and {revision!r}")
    inspection = payload.get("inspection")
    return InputEvent(
        pointer=_pointer(payload.get("pointer")),
        target=_target(payload.get("target")),
        inspection=decode_inspection(_checked_inspection(inspection)) if inspection else None,
        cause=cause,
        revision=revision,
    )


def _pointer(payload: Any) -> Pointer | None:
    if payload is None:
        return None
    if not (
        isinstance(payload, dict)
        and _finite(payload.get("x"))
        and _finite(payload.get("y"))
        and isinstance(payload.get("inPlot"), bool)
        and (payload.get("panel") is None or isinstance(payload["panel"], str))
    ):
        raise ValueError(f"expected a pointer's place, panel, and inPlot, not {payload!r}")
    time = payload.get("time", [])
    values = payload.get("values") or {}
    categories = payload.get("categories") or {}
    # Values on the value axes of y_axes come by name in their own map, which
    # Python reads beside the others: no name of y_axes is x, y, or y_right.
    if isinstance(values, dict) and isinstance(values.get("yAxes"), dict):
        values = {**{k: v for k, v in values.items() if k != "yAxes"}, **values["yAxes"]}
    if not (
        isinstance(values, dict)
        and all(_scale_name(axis) and _finite(v) for axis, v in values.items())
        and isinstance(categories, dict)
        and all(
            _scale_name(axis) and (c is None or isinstance(c, str))
            for axis, c in categories.items()
        )
    ):
        raise ValueError(f"expected values and categories by axis, not {payload!r}")
    return Pointer(
        x=payload["x"],
        y=payload["y"],
        panel=payload.get("panel"),
        in_plot=payload["inPlot"],
        values=MappingProxyType(
            {_SCALES.get(axis) or axis: _time(v, axis in time) for axis, v in values.items()}
        ),
        categories=MappingProxyType(
            {_SCALES.get(axis) or axis: c for axis, c in categories.items()}
        ),
    )


def _box(payload: Any) -> Box:
    if not (
        isinstance(payload, dict)
        and all(_finite(payload.get(k)) for k in ("x", "y", "width", "height"))
    ):
        raise ValueError(f"expected a box, not {payload!r}")
    return Box(payload["x"], payload["y"], payload["width"], payload["height"])


def _target(payload: Any) -> Target | None:
    if payload is None:
        return None
    if not isinstance(payload, dict):
        raise ValueError(f"expected a target, not {payload!r}")
    kind = payload.get("kind")

    def text(name: str, optional: bool = False) -> Any:
        value = payload.get(name)
        if not (isinstance(value, str) or (optional and value is None)):
            raise ValueError(f"{kind} target {name}: expected text, not {value!r}")
        return value

    if kind == "item":
        mark, row = payload.get("mark"), payload.get("row")
        if not (isinstance(mark, int) and (row is None or isinstance(row, int))):
            raise ValueError(f"item target: expected a mark index and a row, not {payload!r}")
        return ItemTarget(
            mark=mark,
            mark_id=text("markId", True),
            item=text("item"),
            series=text("series", True),
            row=row,
            panel=text("panel"),
            box=_box(payload.get("box")),
            provenance=_provenance(payload.get("provenance")),
        )
    if kind == "axisLabel":
        scale, value = _scale_name(payload.get("scale")), payload.get("value")
        if not scale or not _finite(value) or value is None:
            raise ValueError(f"axisLabel target: expected a scale and a value, not {payload!r}")
        return AxisLabelTarget(
            panel=text("panel"),
            scale=scale,
            layer=text("layer"),
            value=_time(value, payload.get("time") is True),
            category=text("category", True),
            text=text("text"),
            box=_box(payload.get("box")),
        )
    if kind == "legendEntry":
        references = payload.get("references")
        if not isinstance(references, list) or not all(
            isinstance(entry, Mapping) and isinstance(entry.get("mark"), str)
            for entry in references
        ):
            raise ValueError(f"legendEntry target references: expected a list, not {references!r}")
        return LegendEntryTarget(
            key=text("key"),
            label=text("label"),
            panel=text("panel", True),
            references=tuple(_reference(entry) for entry in references),
        )
    if kind == "plot":
        return PlotTarget(panel=text("panel"))
    raise ValueError(
        f'target kind: expected "item", "axisLabel", "legendEntry", or "plot", not {kind!r}'
    )


def _provenance(payload: Any) -> Provenance | None:
    if payload is None:
        return None
    if not isinstance(payload, dict):
        raise ValueError(f"expected a provenance, not {payload!r}")
    groups, source = payload.get("groups"), payload.get("source")
    if not (
        isinstance(groups, list)
        and "condition" in payload
        and (source is None or (isinstance(source, dict) and "condition" in source))
    ):
        raise ValueError(f"expected a provenance's groups, condition, and source, not {payload!r}")

    def group(each: Any) -> ProvenanceGroup:
        if not (isinstance(each, dict) and isinstance(each.get("field"), str)):
            raise ValueError(f"provenance group: expected a field, not {each!r}")
        time = each.get("time") is True
        if "value" in each:
            value = each["value"]
            if not (value is None or isinstance(value, str) or _finite(value)):
                raise ValueError(f"provenance group value: expected a value, not {value!r}")
            return ValueGroup(each["field"], _value(value, time))
        start, end = each.get("from"), each.get("to")
        if not (_finite(start) and _finite(end)) or start is None or end is None:
            raise ValueError(f"provenance group: expected a value, or from and to, not {each!r}")
        return IntervalGroup(
            each["field"], _time(start, time), _time(end, time), each.get("closed") is True
        )

    def condition(json: Any) -> Expr | None:
        return None if json is None else Expr(json)

    table = source.get("table") if source else None
    if table is not None and not isinstance(table, str):
        raise ValueError(f"provenance source table: expected a name, not {table!r}")
    return Provenance(
        groups=tuple(group(each) for each in groups),
        condition=condition(payload["condition"]),
        source=ProvenanceSource(table, condition(source["condition"])) if source else None,
    )


def decode_viewport(payload: Any) -> Viewport:
    """A viewport from the browser: ``{"x", "y", "yRight", "yAxes", "time"}``,
    or null for no zoom."""
    if not payload:
        return Viewport()
    time = payload.get("time", ())
    named = payload.get("yAxes")
    return Viewport(
        x=_range(payload.get("x"), "x" in time),
        y=_range(payload.get("y"), "y" in time),
        y_right=_range(payload.get("yRight"), "yRight" in time),
        y_axes=None
        if named is None
        else MappingProxyType({name: _range(ends, name in time) for name, ends in named.items()}),
    )


#: What changed a view: a drag or pinch ("pointer"), the wheel, a key, a
#: call (``set_viewport``), a synced chart, the chart's data, or its options.
ChangeCause = Literal["pointer", "wheel", "keyboard", "api", "sync", "data", "options"]
_CAUSES = ("pointer", "wheel", "keyboard", "api", "sync", "data", "options")

#: A position scale: ``"x"``, or the left (``"y"``) or right (``"y_right"``) y
#: axis; the value axes of a chart's ``y_axes`` are named by their names.
ScaleName = Literal["x", "y", "y_right"]
#: The scales by the names the browser writes.
_SCALES: dict[str, ScaleName] = {"x": "x", "y": "y", "yRight": "y_right"}


def _scale_name(name: Any) -> str | None:
    """A scale as Python names it, from the browser's name: x, y, y_right,
    or a value axis of ``y_axes`` by its own name; None for no name."""
    if not isinstance(name, str) or not name:
        return None
    return _SCALES.get(name, name)


@dataclass(frozen=True)
class ScaleInstance:
    """One instance of a position scale: the panels sharing a domain, and a
    view, along it (the ``scope`` of the chart's ``x``, ``y``, and
    ``y_right``, or a value axis of its ``y_axes`` by name). ``instance``
    names it among its scale's instances: compare
    it, never read it, and do not keep it, since a chart drawn again names
    them anew. ``panels`` are the keys of the panels drawing with it, in
    reading order (``""`` in a chart of one panel). A map's or network's
    plane is an instance of x and one of y."""

    scale: str
    instance: str
    panels: tuple[str, ...]


@dataclass(frozen=True)
class ScaleView(ScaleInstance):
    """A scale instance's view after a change: its range, ascending, or None
    where it is fitted (to its domain or its data)."""

    view: Range | None


@dataclass(frozen=True)
class ViewportEvent:
    """One change of view: zooming, panning, a reset, ``set_viewport``, a
    synced chart, or new data or options moving the view.

    ``scales`` are the scale instances whose views changed, each once;
    ``views`` the whole view of each panel still drawing one of them, by
    panel key in reading order. An instance no longer drawn (the panels of
    a facet value whose rows went, say, or panels now sharing scales
    otherwise) is reported fitted with the panels it had, of which those
    gone have no view in ``views``. ``panel`` is the panel the change was
    made in (a gesture's, a call's ``panel``, a sync channel's), None for
    changes naming none; ``cause`` says what made it; ``view_revision``
    counts the changes of view of the chart as one display draws it."""

    view_revision: int
    cause: ChangeCause
    panel: str | None
    scales: tuple[ScaleView, ...]
    views: Mapping[str, Viewport]


@dataclass(frozen=True)
class SelectionOwner:
    """What a selection belongs to: the scale instances it has ranges on (an
    x brush's x, a y brush's y, a rectangle's or a lasso's both), and the
    panels drawing all of them, which show it."""

    scales: tuple[ScaleInstance, ...]
    panels: tuple[str, ...]


@dataclass(frozen=True)
class SelectEvent:
    """A change of the selection: the ``selection``, None once cleared; a
    gesture's ``phase`` ("preview" while a brush moves, then "commit" or
    "cancel"; "commit" for every other change); the ``basis`` to write back
    on (``widget.select(..., expected=event.basis)``); and, from pages, its
    ``owner`` (for a cleared brush, what it belonged to)."""

    selection: ChartSelection | None
    owner: SelectionOwner | None = None
    phase: Literal["preview", "commit", "cancel"] = "commit"
    basis: str | None = None


@dataclass(frozen=True)
class PinTarget:
    """Where the tooltip is pinned (``widget.pinned``, ``widget.pin``): at an
    ``item``, by the key events report it by, which the pin follows as the
    data changes; or at a ``value`` on an ``axis`` ("x" or "y"; a datetime
    on time axes, a category's name on category axes), where every series
    is read again as the data changes. ``panel`` names the subplot or facet
    panel of a chart of several."""

    item: str | None = None
    value: Value | None = None
    axis: Literal["x", "y"] | None = None
    panel: str | None = None

    def __post_init__(self) -> None:
        if (self.item is None) == (self.value is None):
            raise ChartError("PinTarget item: expected an item or a value, one of them")
        if self.item is not None and not isinstance(self.item, str):
            raise ChartError(
                f"PinTarget item: expected an item's key, as events report it; "
                f"received {shown(self.item)}"
            )
        if self.item is not None and self.axis is not None:
            raise ChartError("PinTarget axis: an item is pinned where it is; drop axis")
        if self.axis not in (None, "x", "y"):
            raise ChartError(f'PinTarget axis: expected "x" or "y"; received {shown(self.axis)}')
        if self.panel is not None and not isinstance(self.panel, str):
            raise ChartError(
                f"PinTarget panel: expected a panel's id; received {shown(self.panel)}"
            )


def encode_pin(value: PinTarget | None, name: str) -> dict[str, Any] | None:
    """A pin as the browser takes it: a value's time in epoch milliseconds."""
    if value is None:
        return None
    if not isinstance(value, PinTarget):
        raise ChartError(f"{name}: expected an hg.PinTarget or None; received {shown(value)}")
    panel = {"panel": value.panel} if value.panel is not None else {}
    if value.item is not None:
        return {"item": value.item, **panel}
    at = value.value
    time = isinstance(at, (_dt.date, _dt.datetime)) or (
        not isinstance(at, str) and not is_number(at)
    )
    encoded = at if isinstance(at, str) else _milliseconds(at, f"{name} value")
    axis = {"axis": value.axis} if value.axis is not None else {}
    return {"value": encoded, **axis, **({"time": True} if time else {}), **panel}


def decode_pin(payload: dict[str, Any] | None) -> PinTarget | None:
    if payload is None:
        return None
    panel = payload.get("panel")
    if "item" in payload:
        return PinTarget(item=payload["item"], panel=panel)
    return PinTarget(
        value=_value(payload["value"], payload.get("time") is True),
        axis=payload.get("axis"),
        panel=panel,
    )


def same_pin(
    payload: Mapping[str, Any] | None, stored: Mapping[str, Any] | None, reported: bool
) -> bool:
    """Whether `payload` is the pin `stored` is, however it is said (which
    axes hold times). A browser's report (`reported`) naming the axis of a
    pin that left it to its default says the same pin better; a pin from
    Python that leaves it to the default may be along another axis, which
    only the chart's inspection tells."""
    if payload is None or stored is None:
        return payload is None and stored is None
    if payload.get("panel") != stored.get("panel"):
        return False
    if "item" in payload or "item" in stored:
        return payload.get("item") == stored.get("item")
    axis, was = payload.get("axis"), stored.get("axis")
    return payload["value"] == stored["value"] and (axis == was or (reported and was is None))


@dataclass(frozen=True)
class ItemPosition:
    """Where an item moved: a network node's ``x`` and ``y`` in layout
    units, or a dragged rule's value on its one axis (a datetime on time
    axes), the other None."""

    x: float | _dt.datetime | None = None
    y: float | _dt.datetime | None = None


@dataclass(frozen=True)
class ItemMove:
    """A move of an item (``widget.on_item_move``): a network node dragged
    (``chart.network(..., drag=True)``) or a rule (``chart.rule(...,
    drag=True)``), by its ``key``; ``mark_id`` is the rule's ``id``.
    ``phase`` is "preview" while a rule moves, "commit" where it is dropped
    (a node's every move), and "cancel" when its drag is given up (Escape,
    a lost pointer), back at its value. ``position`` is None for a node put
    back. A rule stays where it was dropped only once Python moves it there
    (``widget.update_rule``). ``axis`` is a dragged rule's ``axis`` where it
    is on another value axis than y, whose units ``position.y`` is in:
    "right", or a value axis of the chart's ``y_axes`` by name."""

    key: str
    mark_id: str | None
    position: ItemPosition | None
    phase: Literal["preview", "commit", "cancel"]
    cause: str
    revision: int
    panel: str | None = None
    axis: str | None = None


def decode_item_move(payload: Any) -> ItemMove:
    """An item move as the browser writes it (``itemMovePayload``), checked;
    raises ValueError for one of another shape."""
    if not isinstance(payload, dict):
        raise ValueError(f"expected an object, not {payload!r}")
    key, mark_id, phase = payload.get("key"), payload.get("markId"), payload.get("phase")
    revision, position = payload.get("revision"), payload.get("position")
    time, value_axis = payload.get("time", []), payload.get("axis")
    if not (
        isinstance(key, str)
        and (mark_id is None or isinstance(mark_id, str))
        and phase in ("preview", "commit", "cancel")
        and isinstance(revision, int)
        and not isinstance(revision, bool)
        and isinstance(time, list)
        and (position is None or isinstance(position, dict))
        and (value_axis is None or (isinstance(value_axis, str) and value_axis != ""))
    ):
        raise ValueError(f"expected an item move, not {payload!r}")
    at = None
    if position is not None:
        values = {axis: position.get(axis) for axis in ("x", "y")}
        if not all(value is None or _finite(value) for value in values.values()):
            raise ValueError(f"expected finite coordinates, not {position!r}")
        at = ItemPosition(
            **{
                axis: None if value is None else _time(float(value), axis in time)
                for axis, value in values.items()
            }
        )
    panel = payload.get("panel")
    return ItemMove(
        key=key,
        mark_id=mark_id,
        position=at,
        phase=phase,
        cause=str(payload.get("cause")),
        revision=revision,
        panel=panel if isinstance(panel, str) else None,
        axis=value_axis,
    )


@dataclass(frozen=True)
class PanelVisibility:
    """What a panel's legend hid and showed in that panel unlike in the rest of the chart."""

    hidden: tuple[str, ...]
    shown: tuple[str, ...]


@dataclass(frozen=True)
class VisibilityState:
    """What the chart's legends hide, as series, item, and identity keys:
    ``hidden`` in the whole chart, and by panel key, what a panel's legend
    hid and showed there unlike in the rest (``panels``)."""

    hidden: tuple[str, ...]
    panels: Mapping[str, PanelVisibility]


def decode_viewport_event(payload: Any) -> ViewportEvent:
    """A viewport event from the browser (``ViewportEventPayload``), with
    datetimes on time axes. Raises ValueError for one of another shape."""
    if not isinstance(payload, Mapping):
        raise ValueError(f"a viewport event is an object, not {payload!r}")
    revision = payload.get("viewRevision")
    if not (isinstance(revision, int) and not isinstance(revision, bool) and revision >= 0):
        raise ValueError(f"viewRevision is a whole number, not {revision!r}")
    cause = payload.get("cause")
    if cause not in _CAUSES:
        raise ValueError(f"cause is one of {', '.join(_CAUSES)}, not {cause!r}")
    panel = payload.get("panel")
    if panel is not None and not isinstance(panel, str):
        raise ValueError(f"panel is a panel key, not {panel!r}")
    scales, views = payload.get("scales"), payload.get("views")
    if not isinstance(scales, list) or not isinstance(views, list):
        raise ValueError("a viewport event lists its scales and views")
    decoded: dict[str, Viewport] = {}
    for view in views:
        key = view.get("panel") if isinstance(view, Mapping) else None
        if not isinstance(key, str) or key in decoded:
            raise ValueError(f"a view names a panel of its own, not {view!r}")
        decoded[key] = decode_viewport(checked("viewport", dict(view)))
    return ViewportEvent(
        view_revision=revision,
        cause=cause,
        panel=panel,
        scales=tuple(_scale_view(scale) for scale in scales),
        views=MappingProxyType(decoded),
    )


def checked_views(payload: Any) -> dict[str, Any] | None:
    """What a display's chart shows, as the widget's browser side reports it
    (``ViewsPayload``: its axes' views as the engine reads them, and each
    map's or network's subplot's plane), checked whole. Raises ValueError
    for one of another shape."""
    if payload is None:
        return None
    if not isinstance(payload, Mapping) or not isinstance(payload.get("axes"), Mapping):
        raise ValueError(f"views are of axes and planes, not {payload!r}")
    axes, planes = payload["axes"], payload.get("planes", {})
    if not isinstance(planes, Mapping):
        raise ValueError(f"planes map panel keys to views, not {planes!r}")
    scales, views = axes.get("scales"), axes.get("views")
    if not isinstance(scales, list) or not isinstance(views, list):
        raise ValueError("a state of views lists its scales and views")
    for scale in scales:
        _scale_view(scale)
        if not isinstance(scale.get("identity"), str):
            raise ValueError(f"a scale in a state of views has an identity: {scale!r}")
    for view in [*views, *planes.values(), *([axes["view"]] if "view" in axes else [])]:
        checked("viewport", view)
        if view is not None and not isinstance(view, Mapping):
            raise ValueError(f"a view is an object, not {view!r}")
    if not all(isinstance(view.get("panel"), str) for view in views):
        raise ValueError("each view of a state names its panel")
    return {"axes": dict(axes), "planes": dict(planes)}


def same_views(a: Mapping[str, Any] | None, b: Mapping[str, Any] | None) -> bool:
    """Whether two states of views (see `checked_views`) show the same: the
    revisions displays count are their own."""

    def shown(views: Mapping[str, Any] | None) -> Any:
        return views and ({**views["axes"], "viewRevision": 0}, views["planes"])

    return bool(shown(a) == shown(b))


def views_of(views: Mapping[str, Any] | None) -> dict[str, Viewport]:
    """Each panel's whole view in a state of views, by panel key: of its
    axes, or a map's or network's subplot's plane."""
    if views is None:
        return {}
    shown = {view["panel"]: decode_viewport(view) for view in views["axes"]["views"]}
    return {**shown, **{panel: decode_viewport(view) for panel, view in views["planes"].items()}}


def chart_view(views: Mapping[str, Any] | None) -> Viewport | None:
    """A state of views' view without a panel: along each axis, of the
    instance every panel shares, or the only one; None where that needs a
    panel (maps' and networks' subplots), or before any state."""
    if views is None or "view" not in views["axes"]:
        return None
    return decode_viewport(views["axes"]["view"])


def encode_view_change(view: Any, axes: Mapping[str, Any], role: str) -> dict[str, Any] | None:
    """A change of view set from Python (``set_viewport``), as the browser
    takes it: a ``Viewport`` (`view`) sets every axis, a pair x alone, and
    None resets every axis; or the axes given (``axes``: x, y, y_right, each
    a range or None to reset it, and y_axes, those of the value axes of
    ``y_axes`` by name), the others kept. None for a reset of every axis.
    `role` names the method in refusals."""
    if view is not _UNSET and axes:
        raise ChartError(
            f"{role} {next(iter(axes))}: give a view, or the axes to change, not both; drop one"
        )
    if view is _UNSET and not axes:
        raise ChartError(
            f"{role} view: expected a view, or the axes to change; give hg.Viewport(...), "
            "a (start, end) x range, None to reset every axis, or x=, y=, y_right=, y_axes="
        )
    if view is None:
        return None
    if isinstance(view, Viewport):
        # Its refusals are at its fields, within the view.
        return located("view", lambda: encode_viewport(view), "Viewport")
    names = {"x": "x", "y": "y", "y_right": "yRight"}
    ranges = axes if view is _UNSET else {"view": view}
    change: dict[str, Any] = {"time": []}
    for name, ends in ranges.items():
        if name == "y_axes":
            change["yAxes"] = _encode_named(ends, f"{role} y_axes", change["time"])
            continue
        axis = names.get(name, "x")
        change[axis], time = _encode_range(ends, f"{role} {name}")
        if time:
            change["time"].append(axis)
    return change


def _encode_named(views: Any, role: str, time: list[str]) -> dict[str, Any]:
    """Views of value axes of ``y_axes`` set from Python, by name, as the
    browser takes them; the names of those holding times join `time`."""
    if not isinstance(views, Mapping) or not all(isinstance(n, str) and n for n in views):
        raise ChartError(
            f"{role}: expected a dict of ranges by value axis name, such as "
            f'{{"rate": (0.02, 0.03)}}; received {shown(views)}'
        )
    encoded: dict[str, Any] = {}
    for name, ends in views.items():
        encoded[name], times = _encode_range(ends, f"{role}[{name!r}]")
        if times:
            time.append(name)
    return encoded


#: An argument left out, where None means something (a reset).
_UNSET: Any = type("_Unset", (), {"__repr__": lambda self: "<unset>"})()


def _scale_instance(payload: Any) -> tuple[str, str, tuple[str, ...], bool]:
    """A scale instance's fields from the browser (``ScaleInstancePayload``),
    with whether its values are times."""
    if not isinstance(payload, Mapping):
        raise ValueError(f"a scale instance is an object, not {payload!r}")
    scale = _scale_name(payload.get("scale"))
    instance, time = payload.get("instance"), payload.get("time")
    if scale is None or not isinstance(instance, str) or not isinstance(time, bool):
        raise ValueError(f"expected a scale, its instance, and whether it holds times: {payload!r}")
    return scale, instance, _keys(payload.get("panels")), time


def _scale_view(payload: Any) -> ScaleView:
    """A scale instance's view from the browser (``ScaleViewPayload``): its
    ends, low to high, or null where it is fitted."""
    scale, instance, panels, time = _scale_instance(payload)
    if "view" not in payload:
        raise ValueError(f"a scale's view is its ends or null, never missing: {payload!r}")
    ends = _checked_range(payload["view"])
    if ends is not None and not isinstance(ends[0], str) and ends[0] > ends[1]:
        raise ValueError(f"a scale's view runs from low to high, not {ends!r}")
    return ScaleView(scale, instance, panels, _range(ends, time))


def _keys(value: Any, what: str = "panel keys") -> tuple[str, ...]:
    if not (isinstance(value, list) and all(isinstance(key, str) for key in value)):
        raise ValueError(f"expected a list of {what}, not {value!r}")
    return tuple(value)


def decode_select_event(payload: Any) -> SelectEvent:
    """A select event from the browser (``SelectEventPayload``). Raises
    ValueError for one of another shape."""
    if not isinstance(payload, Mapping) or not isinstance(payload.get("owner"), Mapping):
        raise ValueError(f"a select event has an owner, not {payload!r}")
    owner = payload["owner"]
    scales = owner.get("scales")
    if not isinstance(scales, list):
        raise ValueError(f"an owner lists its scales, not {scales!r}")
    instances = []
    for scale in scales:
        name, instance, panels, _ = _scale_instance(scale)
        instances.append(ScaleInstance(name, instance, panels))
    phase, basis = payload.get("phase", "commit"), payload.get("basis")
    if phase not in ("preview", "commit", "cancel") or not (
        basis is None or isinstance(basis, str)
    ):
        raise ValueError(f"a select event has a phase and a basis, not {phase!r} and {basis!r}")
    return SelectEvent(
        selection=decode_selection(checked("select", payload.get("selection"))),
        owner=SelectionOwner(tuple(instances), _keys(owner.get("panels"))),
        phase=phase,
        basis=basis,
    )


def decode_visibility(payload: Any) -> VisibilityState:
    """A visibility event from the browser (``VisibilityPayload``). Raises
    ValueError for one of another shape."""
    if not isinstance(payload, Mapping):
        raise ValueError(f"a visibility event is an object, not {payload!r}")
    panels = payload.get("panels", {})
    if not isinstance(panels, Mapping):
        raise ValueError(f"panels map panel keys to what their legends set, not {panels!r}")
    decoded = {}
    for key, own in panels.items():
        if not isinstance(key, str) or not isinstance(own, Mapping):
            raise ValueError(f"a panel's visibility is an object, not {own!r}")
        decoded[key] = PanelVisibility(
            _keys(own.get("hidden"), "keys"), _keys(own.get("shown"), "keys")
        )
    return VisibilityState(_keys(payload.get("hidden"), "keys"), MappingProxyType(decoded))


def decode_drill_root(payload: dict[str, Any] | None) -> DrillRoot | None:
    return tuple(payload["path"]) if payload else None


def encode_drill_root(
    value: DrillRoot | None, name: str = "widget.drill_root"
) -> dict[str, Any] | None:
    if value is None:
        return None
    if not isinstance(value, tuple) or not all(isinstance(key, str) for key in value):
        raise ChartError(
            f"{name}: expected a tuple of item keys or None; use the path reported by on_drill"
        )
    return {"path": list(value)} if value else None


def check_selection(value: Any, name: str, path: str) -> None:
    """Refuses, as `name` at `path`, what is no selection, an x range, or None."""
    kinds = (BrushSelection, ItemSelection, SeriesSelection)
    if not (value is None or isinstance(value, kinds) or (listlike(value) and len(value) == 2)):
        raise ChartError(
            f"{name}: expected an hg.BrushSelection, hg.ItemSelection, or "
            f"hg.SeriesSelection, or an x range; received {shown(value)}",
            path=path,
        )


def selection_option(value: Any) -> dict[str, Any] | None:
    """``Chart(selection=...)`` as the spec takes it: the chart's first selection."""
    check_selection(value, "Chart selection", "selection")
    encoded = encode_selection(value)
    if encoded is None or encoded["kind"] != "brush":
        return encoded
    if any(isinstance(end, str) for axis in ("x", "y") for end in encoded[axis] or ()):
        raise ChartError(
            "Chart selection: a brush over categories is set on a live chart "
            "(widget.selection); give numbers or datetimes",
            path="selection",
        )
    panels = encoded.get("panels")
    return {
        "kind": "brush",
        "x": encoded["x"],
        "y": encoded["y"],
        "lasso": encoded["lasso"],
        **({"panel": panels[0]} if panels else {}),
        **({"yScale": encoded["yScale"]} if "yScale" in encoded else {}),
    }


def viewport_option(value: Any) -> dict[str, Any] | None:
    """``Chart(viewport=...)`` as the spec takes it: the chart's first view, an
    ``hg.Viewport`` or an x range; axes left out are not zoomed."""
    if value is None:
        return None
    if not (isinstance(value, Viewport) or (listlike(value) and len(value) == 2)):
        raise ChartError(
            f"Chart viewport: expected an hg.Viewport or an x range; received {shown(value)}",
            path="viewport",
        )
    view = encode_viewport(value)
    zoomed = {axis: view[axis] for axis in ("x", "y", "yRight") if view[axis] is not None}
    return {**zoomed, **({"yAxes": view["yAxes"]} if "yAxes" in view else {})}


def visibility_option(value: Any) -> dict[str, Any] | None:
    """``Chart(visibility=...)`` as the spec takes it: keys hidden (an
    ``hg.VisibilityState``, as ``on_visibility`` reports it, or a list)."""
    if value is None:
        return None
    if isinstance(value, VisibilityState):
        panels = {
            key: {"hidden": list(own.hidden), "shown": list(own.shown)}
            for key, own in value.panels.items()
        }
        return {"hidden": list(value.hidden), **({"panels": panels} if panels else {})}
    if isinstance(value, str) or not listlike(value) or not all(isinstance(k, str) for k in value):
        raise ChartError(
            "Chart visibility: expected an hg.VisibilityState or a list of series and item "
            f"keys; received {shown(value)}",
            path="visibility",
        )
    return {"hidden": list(value)}


def drill_root_option(value: Any) -> str | None:
    """``Chart(drill_root=...)`` as the spec takes it: the key of the node a
    tree is drilled into, from the path ``on_drill`` reports (or the key)."""
    if value is None or isinstance(value, str):
        return value
    path = encode_drill_root(value, "Chart drill_root")
    return path["path"][-1] if path else None


def decode_item_positions(payload: dict[str, Any] | None) -> ItemPositions:
    return {key: (float(x), float(y)) for key, (x, y) in (payload or {}).items()}


def encode_item_positions(
    value: Mapping[str, tuple[float, float]], name: str = "widget.item_positions"
) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        raise ChartError(f"{name}: expected item keys mapped to (x, y) pairs; use {{}} to reset")
    out: dict[str, Any] = {}
    for key, pair in value.items():
        if not isinstance(key, str):
            raise ChartError(f"{name}: item keys must be strings; use inspection keys")
        valid = (
            isinstance(pair, (tuple, list))
            and len(pair) == 2
            and all(is_number(v) and not isinstance(v, bool) for v in pair)
        )
        try:
            coordinates = [float(v) for v in pair] if valid else []
        except OverflowError:
            coordinates = []
        if not coordinates or not all(math.isfinite(v) for v in coordinates):
            raise ChartError(f"{name}: expected two finite coordinates per key; use (x, y) pairs")
        out[key] = coordinates
    return out


def encode_viewport(value: Any) -> dict[str, Any]:
    """A viewport set from Python, as the browser takes it: a ``Viewport``, an x
    range, or None for no zoom."""
    if value is None:
        value = Viewport()
    elif not isinstance(value, Viewport):
        value = Viewport(x=value)
    value, later = _fields_taken(value)
    axes = {"x": value.x, "y": value.y, "yRight": value.y_right}
    names = {"x": "Viewport x", "y": "Viewport y", "yRight": "Viewport y_right"}
    encoded = {axis: _encode_range(ends, names[axis]) for axis, ends in axes.items()}
    time = [axis for axis, (_, time) in encoded.items() if time]
    named = value.y_axes
    views = {} if named is None else {"yAxes": _encode_named(named, "Viewport y_axes", time)}
    check_hints("Viewport", vars(value), later)
    return {**{axis: ends for axis, (ends, _) in encoded.items()}, **views, "time": time}


def decode_selection(payload: Any) -> ChartSelection | None:
    """A selection from the browser: a brush's ``{"x", "y", "lasso", "time"}``,
    items or series by their keys, or null for none."""
    if not payload:
        return None
    if payload.get("kind") == "items":
        return ItemSelection(tuple(map(_reference, payload["items"])))
    if payload.get("kind") == "series":
        return SeriesSelection(tuple(map(_reference, payload["series"])))
    time = payload.get("time", ())
    lasso = payload.get("lasso")
    panels = payload.get("panels")
    return BrushSelection(
        x=_range(payload.get("x"), "x" in time),
        y=_range(payload.get("y"), "y" in time),
        lasso=None
        if lasso is None
        else tuple((_time(x, "x" in time), _time(y, "y" in time)) for x, y in lasso),
        panels=None if panels is None else tuple(panels),
        y_scale=payload.get("yScale"),
    )


def _reference(entry: Any) -> Any:
    """A key as it is, and a reference from the browser (set from Python and
    not reported by its key yet, or a legend entry's), as
    ``hg.ItemReference`` or ``hg.SeriesReference``."""
    if not isinstance(entry, Mapping):
        return entry
    if "series" in entry:
        return SeriesReference(entry["mark"], _series_name(entry["series"]))
    return ItemReference(entry["mark"], tuple(_item_part(part) for part in entry["item"]))


def _series_name(name: Any) -> Any:
    """A series' name as references hold it: a pair as ``hg.SeriesPair``."""
    return SeriesPair(name["field"], name["value"]) if isinstance(name, Mapping) else name


def _item_part(part: Any) -> Any:
    """An item key's part, as JSON reads it, as references hold it: a bin's
    interval as a tuple, a field's missing category as ``hg.MissingCategory``.
    Raises ValueError for what is no part."""
    if not _is_part(part):
        raise ValueError(f"an item's part is a name, a number, null, or an interval, not {part!r}")
    if isinstance(part, list):
        return tuple(part)
    field = _missing_field(part)
    return part if field is None else MissingCategory(field)


def _is_part(part: Any) -> bool:
    """Whether ``part``, as JSON reads it, is a part of an item's name: a
    name, a finite number, null, an interval of two, or a column's missing
    category written ``{"missing": column}`` and nothing else."""
    if part is None or isinstance(part, str) or _finite(part):
        return True
    if isinstance(part, list):
        return len(part) == 2 and all(_finite(end) for end in part)
    return _missing_field(part) is not None


def _missing_field(part: Any) -> str | None:
    """The column of a key's part written ``{"missing": column}`` and
    nothing else, else None."""
    if isinstance(part, Mapping) and set(part) == {"missing"} and isinstance(part["missing"], str):
        return part["missing"]
    return None


def _no_constant(name: str) -> Any:
    raise ValueError(f"{name} is not JSON")


def reference_of(
    kind: Any, key: str, ids: Collection[str], owner: str
) -> SeriesReference | ItemReference | None:
    """What a key from an event names, as references name it (see
    ``Chart.reference_of``), of a chart whose marks have the ids ``ids``;
    ``owner`` names the caller in error messages."""
    if kind not in ("series", "item"):
        raise ChartError(
            f'{owner} kind: expected "series" or "item"; received {shown(kind)}', path="kind"
        )
    try:
        # As JSON reads it: NaN and Infinity are no JSON.
        parts = json.loads(key, parse_constant=_no_constant)
    except ValueError:
        return None
    if not (isinstance(parts, list) and parts and isinstance(parts[0], str) and parts[0] in ids):
        return None
    mark, *named = parts
    if kind == "series":
        # One name, null for the missing category's series, or a pair.
        if len(named) != 1:
            return None
        [name] = named
        if isinstance(name, dict):
            if set(name) != {"field", "value"} or not isinstance(name["field"], str):
                return None
            if not (name["value"] is None or isinstance(name["value"], str)):
                return None
        elif not (name is None or isinstance(name, str)):
            return None
        return SeriesReference(mark, _series_name(name))
    if not all(_is_part(part) for part in named):
        return None
    return ItemReference(mark, tuple(_item_part(value) for value in named)) if named else None


def encode_selection(value: Any) -> dict[str, Any] | None:
    """A selection set from Python, as the browser takes it: a ``BrushSelection``, an x
    range, items or series, or None for none (as is a selection of nothing)."""
    if value is None:
        return None
    if isinstance(value, (ItemSelection, SeriesSelection)):
        return _encode_chosen(value)
    if not isinstance(value, BrushSelection):
        value = BrushSelection(x=value)
    value, later = _fields_taken(value)
    x, x_time = _encode_range(value.x, "BrushSelection x")
    y, y_time = _encode_range(value.y, "BrushSelection y")
    lasso = None
    if value.lasso is not None:
        if not listlike(value.lasso):
            raise ChartError(
                "BrushSelection lasso: expected a list of (x, y) points; "
                f"received {shown(value.lasso)}"
            )
        points = [_vertex(point) for point in value.lasso]
        if len(points) < 3:
            raise ChartError(
                f"BrushSelection lasso: expected at least 3 points; received {len(points)}"
            )
        lasso = [[px, py] for (px, _), (py, _) in points]
        x_time = x_time or any(px_time for (_, px_time), _ in points)
        y_time = y_time or any(py_time for _, (_, py_time) in points)
    panels = tuple(value.panels) if listlike(value.panels) else value.panels
    if panels is not None and not (
        isinstance(panels, tuple) and panels and all(isinstance(p, str) for p in panels)
    ):
        raise ChartError(
            "BrushSelection panels: expected a tuple of panel ids, or None for the chart's own; "
            f"received {shown(panels)}"
        )
    if value.y_scale is not None and not (isinstance(value.y_scale, str) and value.y_scale):
        raise ChartError(
            "BrushSelection y_scale: expected the name of a value axis of the chart's y_axes, "
            f"or None; received {shown(value.y_scale)}"
        )
    check_hints("BrushSelection", vars(value), later)
    if x is None and y is None and lasso is None:
        return None
    time = [axis for axis, flag in (("x", x_time), ("y", y_time)) if flag]
    return {
        "kind": "brush",
        "x": x,
        "y": y,
        "lasso": lasso,
        "time": time,
        **({"panels": list(panels)} if panels else {}),
        **({"yScale": value.y_scale} if value.y_scale is not None else {}),
    }


def _encode_chosen(value: ItemSelection | SeriesSelection) -> dict[str, Any] | None:
    """Items or series as the browser takes them: keys, and references as objects."""
    kind, name = (
        ("items", "ItemSelection")
        if isinstance(value, ItemSelection)
        else (
            "series",
            "SeriesSelection",
        )
    )
    entries = getattr(value, kind)
    if not listlike(entries):
        raise ChartError(f"{name} {kind}: expected a list of keys; received {shown(entries)}")
    encoded: list[Any] = []
    for i, entry in enumerate(entries):
        if isinstance(entry, str):
            encoded.append(entry)
        elif isinstance(entry, ItemReference) and kind == "items":
            parts = [
                _encode_part(part, f"{name} {kind}[{i}].item[{j}]")
                for j, part in enumerate(entry.item)
            ]
            encoded.append({"mark": entry.mark, "item": parts})
        elif isinstance(entry, SeriesReference) and kind == "series":
            series = entry.series
            if isinstance(series, SeriesPair):
                if not isinstance(series.field, str) or not (
                    series.value is None or isinstance(series.value, str)
                ):
                    raise ChartError(
                        f"{name} {kind}[{i}].series: expected hg.SeriesPair(column, value), "
                        f"a value a string or None; received {shown(series)}"
                    )
                encoded.append(
                    {"mark": entry.mark, "series": {"field": series.field, "value": series.value}}
                )
            else:
                encoded.append({"mark": entry.mark, "series": series})
        else:
            reference = "hg.ItemReference" if kind == "items" else "hg.SeriesReference"
            raise ChartError(
                f"{name} {kind}[{i}]: expected a key or an {reference}; received {shown(entry)}"
            )
    return {"kind": kind, kind: encoded} if encoded else None


def _encode_part(part: Any, where: str) -> Any:
    """An item reference's part as the browser takes it: NumPy's values as
    Python's, a bin's ``(from, to)`` as a list, a column's missing category
    as ``{"missing": column}``; refused, at ``where``, where it is none (a
    dict too: the class names a missing category)."""
    if isinstance(part, MissingCategory):
        encoded: Any = {"missing": part.field}
    else:
        encoded = _python(part)
        if isinstance(encoded, (tuple, list)):
            encoded = [_python(end) for end in encoded]
    if isinstance(part, Mapping) or not _is_part(encoded):
        raise ChartError(
            f"{where}: expected a name, a number, None, a bin's (from, to), or "
            f"hg.MissingCategory(field=column); received {shown(part)}"
        )
    return encoded


def _python(value: Any) -> Any:
    """A NumPy value as Python's (an array as a list); any other as it is."""
    return value.tolist() if hasattr(value, "tolist") else value


#: The axes each kind of state has ranges on.
_AXES = {"select": ("x", "y"), "viewport": ("x", "y", "yRight")}


def checked(event: str, payload: Any) -> dict[str, Any] | None:
    """Interaction state from the browser, checked and normalized before it
    is kept. Raises ValueError for a payload of another shape."""
    if payload is None and event == "itemMove":
        raise ValueError("expected item keys mapped to coordinate pairs")
    if payload is None:
        return None
    if not isinstance(payload, dict):
        raise ValueError(f"expected an object, not {payload!r}")
    if event == "camera":
        from ._chart import Camera

        try:
            return Camera(**payload)._spec()
        except (TypeError, ValueError) as error:
            raise ChartError(f"camera: invalid settings; {error}") from error
    if event == "drill":
        path = payload.get("path")
        if not isinstance(path, list) or not all(isinstance(key, str) for key in path):
            raise ValueError("expected a path of item keys")
        return {"path": list(path)} if path else None
    if event == "itemMove":
        return encode_item_positions(payload)
    if event == "pin":
        return _checked_pin(payload)
    if event == "click":
        return _checked_inspection(payload)
    kind = payload.get("kind")
    if event == "select" and kind in ("items", "series"):
        keys = payload.get(kind)
        if not (isinstance(keys, list) and keys and all(isinstance(key, str) for key in keys)):
            raise ValueError(f"{kind} are named by their keys, not {keys!r}")
        return {"kind": kind, kind: list(keys)}
    if event == "select" and kind not in (None, "brush"):
        raise ValueError(f'a selection is of kind "brush", "items", or "series", not {kind!r}')
    axes = _AXES[event]
    out: dict[str, Any] = {axis: _checked_range(payload.get(axis)) for axis in axes}
    named = payload.get("yAxes") if event == "viewport" else None
    if named is not None:
        if not (isinstance(named, Mapping) and all(isinstance(n, str) and n for n in named)):
            raise ValueError(f"yAxes maps value axes' names to views, not {named!r}")
        out["yAxes"] = {name: _checked_range(ends) for name, ends in named.items()}
    time = payload.get("time", [])
    if not (isinstance(time, list) and all(axis in axes or axis in (named or ()) for axis in time)):
        raise ValueError(f"time names axes among {axes}, not {time!r}")
    if event == "select":
        out["lasso"] = _checked_lasso(payload.get("lasso"))
        if all(out[key] is None for key in ("x", "y", "lasso")):
            return None
        # Which categories a lasso's band positions refer to, kept for browsers.
        if payload.get("categories") is not None:
            out["categories"] = payload["categories"]
        panels = payload.get("panels")
        if panels is not None:
            if not (isinstance(panels, list) and all(isinstance(p, str) for p in panels)):
                raise ValueError(f"panels are panel ids, not {panels!r}")
            out["panels"] = panels
        y_scale = payload.get("yScale")
        if y_scale is not None:
            if not (isinstance(y_scale, str) and y_scale):
                raise ValueError(f"yScale names a value axis of yAxes, not {y_scale!r}")
            out["yScale"] = y_scale
        out = {"kind": "brush", **out}
    out["time"] = time
    return out


def _checked_pin(payload: dict[str, Any]) -> dict[str, Any]:
    panel = payload.get("panel")
    if not (panel is None or isinstance(panel, str)):
        raise ValueError(f"a pin's panel is its key, not {panel!r}")
    where = {"panel": panel} if panel is not None else {}
    if "item" in payload:
        if not isinstance(payload["item"], str):
            raise ValueError(f"a pinned item is named by its key, not {payload['item']!r}")
        return {"item": payload["item"], **where}
    value, axis, time = payload.get("value"), payload.get("axis"), payload.get("time", False)
    if not (isinstance(value, str) or _finite(value)) or axis not in ("x", "y"):
        raise ValueError(f"expected a value on x or y, not {payload!r}")
    if not isinstance(time, bool):
        raise ValueError(f"time says whether the value is a time, not {time!r}")
    return {"value": value, "axis": axis, **({"time": True} if time else {}), **where}


def _checked_inspection(payload: dict[str, Any]) -> dict[str, Any]:
    """An inspection as the browser writes it (python/js's ``inspectionPayload``)."""

    def text(value: Any) -> bool:
        return isinstance(value, str)

    def number(value: Any) -> bool:
        return value is None or _finite(value)

    def index(value: Any) -> bool:
        return isinstance(value, int) and not isinstance(value, bool) and value >= 0

    if payload.get("axis") not in ("x", "y", "item"):
        raise ValueError(f'axis is "x", "y", or "item", not {payload.get("axis")!r}')
    if not text(payload.get("label")) or not isinstance(payload.get("time", False), bool):
        raise ValueError("expected a label and whether the value is a time")
    if not (number(payload.get("value")) or text(payload.get("value"))):
        raise ValueError(f"value is a number or a label, not {payload.get('value')!r}")
    if payload.get("panel") is not None and not text(payload["panel"]):
        raise ValueError(f"panel is a panel key, not {payload['panel']!r}")
    if payload.get("scale") is not None and not _scale_name(payload["scale"]):
        raise ValueError(f"scale is a value axis' name, not {payload['scale']!r}")
    points = payload.get("points")
    if not isinstance(points, list):
        raise ValueError("expected a list of points")
    for i, point in enumerate(points):
        if not (
            isinstance(point, dict)
            and index(point.get("mark"))
            and all(text(point.get(name)) for name in ("key", "label", "text"))
            and (point.get("markId") is None or text(point["markId"]))
            and (point.get("row") is None or index(point["row"]))
            and number(point.get("value"))
            and isinstance(point.get("fields", []), list)
            and isinstance(point.get("content", []), list)
            and isinstance(point.get("heading", []), list)
        ):
            raise ChartError(
                f"points[{i}]: expected mark, key, label, text, and value as the browser "
                f"writes them, not {point!r}"
            )
        for j, field in enumerate(point.get("fields", [])):
            if not (
                isinstance(field, dict)
                and all(text(field.get(name)) for name in ("field", "label", "kind", "text"))
                and "value" in field
                and (number(field["value"]) or text(field["value"]))
            ):
                raise ChartError(
                    f"points[{i}].fields[{j}]: expected field, label, kind, text, and value, "
                    f"not {field!r}"
                )
        for runs in ("content", "heading"):
            for j, run in enumerate(point.get(runs, [])):
                if not (
                    isinstance(run, dict)
                    and text(run.get("text"))
                    and (run.get("style") is None or isinstance(run["style"], dict))
                    and set(run.get("style") or {}) <= set(_CONTENT_STYLE)
                ):
                    raise ChartError(
                        f"points[{i}].{runs}[{j}]: expected text and a style, not {run!r}"
                    )
    values = payload.get("values")
    if values is not None and not (
        isinstance(values, dict)
        and all(text(key) and (number(v) or text(v)) for key, v in values.items())
    ):
        raise ValueError(f"values map columns to numbers or labels, not {values!r}")
    totals = payload.get("totals", [])
    if not isinstance(totals, list):
        raise ValueError(f"expected a list of totals, not {totals!r}")
    for i, total in enumerate(totals):
        if not (
            isinstance(total, dict)
            and index(total.get("mark"))
            and index(total.get("count"))
            and text(total.get("label"))
            and text(total.get("text"))
            and _finite(total.get("value"))
            and (total.get("markId") is None or text(total["markId"]))
        ):
            raise ChartError(
                f"totals[{i}]: expected mark, label, value, text, and count as the browser "
                f"writes them, not {total!r}"
            )
    return payload


def _coverage(payload: Any) -> Coverage | None:
    """A point's coverage as the browser wrote it, checked."""
    if payload is None:
        return None
    measure = payload.get("measure") if isinstance(payload, dict) else None
    if not (
        isinstance(payload, dict)
        and isinstance(payload.get("selected"), int)
        and isinstance(payload.get("total"), int)
        and payload.get("state") in ("none", "partial", "all")
        and isinstance(payload.get("channel"), str)
        and (
            measure is None
            or (
                isinstance(measure, dict)
                and isinstance(measure.get("field"), str)
                and _finite(measure.get("selected"))
                and _finite(measure.get("total"))
            )
        )
    ):
        raise ValueError(f"expected a point's coverage, not {payload!r}")
    return Coverage(
        selected=payload["selected"],
        total=payload["total"],
        state=payload["state"],
        channel=payload["channel"],
        measure=CoverageMeasure(
            field=measure["field"], selected=measure["selected"], total=measure["total"]
        )
        if measure is not None
        else None,
    )


def _runs(runs: list[dict[str, Any]] | None) -> tuple[ContentRun, ...] | None:
    """A point's content or heading as the browser wrote it, checked: its runs."""
    if runs is None:
        return None
    return tuple(
        ContentRun(
            text=run["text"],
            style=ContentStyle(
                **{_CONTENT_STYLE[key]: value for key, value in run["style"].items()}
            )
            if run.get("style")
            else None,
        )
        for run in runs
    )


def _checked_range(ends: Any) -> list[Any] | None:
    if ends is None:
        return None
    if not (isinstance(ends, list) and len(ends) == 2):
        raise ValueError(f"a range is two ends, not {ends!r}")
    if all(end is None or isinstance(end, str) for end in ends) or all(map(_finite, ends)):
        return ends
    raise ValueError(
        "a range's ends are finite numbers or category labels (null for the missing "
        f"category), not {ends!r}"
    )


def _checked_lasso(points: Any) -> list[Any] | None:
    if points is None:
        return None
    if not (isinstance(points, list) and len(points) >= 3):
        raise ValueError(f"a lasso is at least 3 points, not {points!r}")
    for point in points:
        if not (isinstance(point, list) and len(point) == 2 and all(map(_finite, point))):
            raise ValueError(f"a lasso's points are pairs of finite numbers, not {point!r}")
    return points


def _finite(value: Any) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        # An integer too large for a float, as JSON may give one.
        return False


def same_values(a: dict[str, Any] | None, b: dict[str, Any] | None) -> bool:
    """Whether two encoded selections or viewports hold the same values, whichever
    axes hold times: a no-zoom viewport is no viewport."""

    def values(payload: dict[str, Any] | None) -> list[Any]:
        held = payload or {}
        # Items and series are sets of keys or references: in one order.
        chosen = held.get("items", held.get("series"))
        keys = None if chosen is None else sorted(json.dumps(key, sort_keys=True) for key in chosen)
        axes = ("kind", "x", "y", "yRight", "yAxes", "yScale", "lasso", "panels")
        return [held.get(key) for key in axes] + [keys]

    return values(a) == values(b)


def decode_inspection(payload: Any) -> Inspection | None:
    if not payload:
        return None
    time = bool(payload.get("time"))
    return Inspection(
        axis=payload["axis"],
        value=_value(payload.get("value"), time),
        label=payload["label"],
        points=tuple(
            InspectedPoint(
                label=point["label"],
                value=point.get("value"),
                text=point["text"],
                row=point.get("row"),
                mark=point["mark"],
                mark_id=point.get("markId"),
                key=point["key"],
                fields=tuple(
                    InspectedField(
                        field=field["field"],
                        label=field["label"],
                        kind=field["kind"],
                        value=_value(field["value"], field["kind"] == "time"),
                        text=field["text"],
                        color=field.get("color"),
                        link=RowLink(**field["link"]) if field.get("link") else None,
                    )
                    for field in point.get("fields", ())
                ),
                names=tuple(point["names"]) if "names" in point else None,
                content=_runs(point.get("content")),
                heading=_runs(point.get("heading")),
                coverage=_coverage(point.get("coverage")),
            )
            for point in payload.get("points", ())
        ),
        panel=payload.get("panel"),
        values=payload.get("values"),
        totals=tuple(
            InspectedTotal(
                label=total["label"],
                value=total["value"],
                text=total["text"],
                count=total["count"],
                mark=total["mark"],
                mark_id=total.get("markId"),
            )
            for total in payload.get("totals", ())
        ),
        scale=_scale_name(payload.get("scale")),
    )


_Set = TypeVar("_Set", Viewport, BrushSelection)


def _fields_taken(value: _Set) -> tuple[_Set, dict[str, Hint]]:
    """A viewport or selection set from Python with its fields as their hints
    take them (NumPy's scalars as Python's, pairs from arrays), and the hints
    of those its encoding judges first, refused after it (see `python_values`)."""
    kind: Any = type(value)  # a class, which mypy does not count as hashable
    changed, later = python_values(kind.__name__, vars(value), hints_of(kind))
    return (replace(value, **changed) if changed else value), later


def _range(ends: Any, time: bool) -> Range | None:
    if ends is None:
        return None
    start, end = ends
    # Ends of categories are labels, or None for the missing category's
    # band; numbers and times are never missing.
    if any(end is None or isinstance(end, str) for end in ends):
        return start, end
    return _time(start, time), _time(end, time)


def _encode_range(value: Any, role: str) -> tuple[list[Any] | None, bool]:
    """A range as the browser takes it, and whether it holds times: numbers in
    ascending order, datetimes as epoch milliseconds, category labels as given."""
    if value is None:
        return None, False
    try:
        if isinstance(value, str):
            raise TypeError
        start, end = value
    except (TypeError, ValueError):
        raise ChartError(
            f"{role}: expected a (start, end) pair or None; received {shown(value)}"
        ) from None
    # Categories by label, None for the band of rows missing a category.
    if any(end is None or isinstance(end, str) for end in (start, end)):
        if not all(end is None or isinstance(end, str) for end in (start, end)):
            raise ChartError(
                f"{role}: a range of categories needs two category labels (None for the "
                f"missing category's band); received {value!r}"
            )
        return [start, end], False
    ends = [_milliseconds(start, role), _milliseconds(end, role)]
    time = not any(is_number(end) for end in (start, end))
    return sorted(ends), time


def _vertex(point: Any) -> tuple[tuple[float, bool], tuple[float, bool]]:
    """A lasso point as the browser takes it, with whether each coordinate is a time."""
    try:
        x, y = point
    except (TypeError, ValueError):
        raise ChartError(
            f"BrushSelection lasso: expected (x, y) pairs; received {shown(point)}"
        ) from None
    return (
        (_milliseconds(x, "BrushSelection lasso"), not is_number(x)),
        (_milliseconds(y, "BrushSelection lasso"), not is_number(y)),
    )


def _value(value: Any, time: bool) -> Value | None:
    if value is None or not time or isinstance(value, str):
        return value
    return _time(value, time)


def _time(value: float, time: bool) -> float | _dt.datetime:
    if not time:
        return value
    try:
        return _EPOCH + _dt.timedelta(milliseconds=value)
    except OverflowError:
        # Beyond the years datetime holds; the milliseconds are still exact.
        return float(value)


def _milliseconds(value: Any, role: str) -> float:
    if is_number(value):
        number = float(value)
    else:
        try:
            number = _time_ms(value)
        except TypeError:
            raise ChartError(
                f"{role}: expected numbers or datetimes; received {shown(value)}"
            ) from None
    if not math.isfinite(number):
        raise ChartError(f"{role}: expected finite values; received {value!r}")
    return number
