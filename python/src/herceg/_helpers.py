"""One-call helpers (``hg.line``, ``hg.bar``, ...): one call, one chart."""

from __future__ import annotations

import functools
import inspect
import re
from collections.abc import Callable, Mapping, Sequence
from typing import Any, Literal, ParamSpec, TypeVar, Unpack

import numpy as np

from ._chart import Chart, HelperOptions, RadarOptions, SegmentOptions
from ._derive import BinSpec, Expr
from ._encoding import (
    BarLabels,
    Caps,
    ChannelOption,
    Continuity,
    Encodings,
    GraphLabels,
    LabelPart,
    MarkStyle,
    Measure,
    RowPosition,
    SegmentWidth,
    SegmentWidthOption,
    SeriesLabels,
    SunburstLabels,
    SymbolName,
    TreeLabels,
    TreemapLabels,
)
from ._errors import ChartError, Role, UnknownOption, refusing
from ._events import SeriesPair
from ._guides import Format
from ._marks.common import Clip, ColorType, Dash, Dodge, MarkAxis, _own_options, _unknown_option
from ._marks.distributions import (
    Bandwidth,
    BinsByAxis,
    HexbinAggregate,
    HexbinExtent,
    HexbinsByAxis,
    HistogramElement,
    HistogramNormalize,
)
from ._marks.matrices import CellReduce, HeatmapSampling
from ._marks.networks import GraphLayout
from ._marks.series import AreaStack, BarStack, Curve, Jitter, Orient
from ._marks.tooltips import Tooltip
from ._marks.waterfall import WaterfallLabels
from ._style import BorderUnit, CalendarBorders, HaloOption, Look, Side

_P = ParamSpec("_P")
_R = TypeVar("_R")


def helper(function: Callable[_P, _R]) -> Callable[_P, _R]:
    """Makes a one-call helper (``hg.line``, ``hx.barplot``, ...) refuse
    keyword arguments it does not take by its own name, suggesting those it
    does: otherwise Python's error would name ``Chart.__init__``, which the
    helper passes its chart options to."""
    express = function.__module__.startswith("herceg.express")

    # Read at the helper's first call, as a mark method's options are (see
    # `_check_method_options`).
    @functools.cache
    def options() -> set[str]:
        return _own_options(function) | HelperOptions.__optional_keys__

    @functools.wraps(function)
    def checked(*args: _P.args, **kwargs: _P.kwargs) -> _R:
        known = options()
        for name in kwargs:
            if name not in known:
                raise UnknownOption(_unknown_option(function, name, known))
        tooltip = kwargs.get("tooltip")
        with refusing((function.__name__,), known):
            # Parts, fields, and totals are a mark's; a heading of False is the
            # chart's, which express's take.
            for name in ("fields", "content", "heading", "total"):
                parts = getattr(tooltip, name, None) if isinstance(tooltip, Tooltip) else None
                if not express or parts is None or parts is False:
                    continue
                raise (
                    Role(function.__name__)
                    .field("tooltip")
                    .field(name)
                    .error(
                        "express charts draw tables they compute, without the data's other "
                        "columns; draw the chart with hg.Chart and give fields to its marks"
                        if name == "fields"
                        else "express charts write their own statistics in their tooltips; draw "
                        f"the chart with hg.Chart and give {name} to its marks"
                    )
                )
            try:
                return function(*args, **kwargs)
            except ChartError as error:
                raise _helper_axis(error, function.__name__) from error.__cause__

    return checked


def _helper_axis(error: ChartError, name: str) -> ChartError:
    """A refusal of a helper's chart's ``x``, ``y``, or ``z`` (see
    `_chart_of`) as the helper ``name`` takes it, as ``x_axis``."""
    path = error.path or ""
    axis = re.split(r"[.\[]", path, maxsplit=1)[0]
    if axis not in ("x", "y", "z"):
        return error
    message = str(error)
    if re.match(rf"Chart {axis}[ :]", message):
        message = f"{name} {axis}_axis{message[len(f'Chart {axis}') :]}"
    return ChartError(
        message,
        code=error.code,
        path=f"{axis}_axis{path[len(axis) :]}",
        mark=error.mark,
        panel=error.panel,
        phase=error.phase,
    )


def _chart_and_tooltip(data: Any, options: RadarOptions) -> tuple[Chart, Tooltip | None]:
    """A helper's chart, and its mark's tooltip: the ``fields``, ``content``,
    heading parts, and ``total`` of the helper's ``tooltip``, which marks
    take (see `helper`); ``heading=False`` is the chart's."""
    tooltip = options.get("tooltip")
    if not isinstance(tooltip, Tooltip):
        return _chart_of(data, options), None
    parts = None if tooltip.heading is False else tooltip.heading
    own = (tooltip.fields, tooltip.content, parts, tooltip.total)
    if all(option is None for option in own):
        return _chart_of(data, options), None
    # The chart keeps the rest, or its default tooltip without any.
    heading: Literal[False] | None = False if tooltip.heading is False else None
    shared = (
        Tooltip(axis_labels=tooltip.axis_labels, pin=tooltip.pin, heading=heading)
        if tooltip.axis_labels or tooltip.pin is not None or heading is False
        else None
    )
    chart = _chart_of(data, {**options, "tooltip": shared})
    return chart, Tooltip(
        fields=tooltip.fields, content=tooltip.content, heading=parts, total=tooltip.total
    )


def _chart_of(data: Any, options: RadarOptions) -> Chart:
    """A helper's chart: its ``x_axis``, ``y_axis``, and ``z_axis`` are the chart's
    ``x``, ``y``, and ``z``."""
    settings: dict[str, Any] = dict(options)
    for axis in ("x", "y", "z"):
        if f"{axis}_axis" in settings:
            settings[axis] = settings.pop(f"{axis}_axis")
    return Chart(data, **settings)


#: Options helpers give these marks after another, not where the mark's signature has
#: them. A mark refuses the first option at fault in the order given.
_GIVEN_AFTER: dict[str, dict[str, tuple[str, ...]]] = {
    **dict.fromkeys(
        ("line", "area", "point", "candlestick", "waterfall"), {"inspect": ("tooltip",)}
    ),
    "heatmap": {"sampling": ("x1", "x2", "y1", "y2"), "inspect": ("tooltip",)},
}


@functools.cache
def _taken(method: Callable[..., Chart]) -> tuple[list[str], list[str]]:
    """The names of the options a helper gives a mark's method by position and by
    keyword, in the order it gives them."""
    parameters = list(inspect.signature(method).parameters.values())[1:]
    keywords = [p.name for p in parameters if p.kind is p.KEYWORD_ONLY]
    for option, later in _GIVEN_AFTER.get(method.__name__, {}).items():
        keywords = [name for name in keywords if name not in later]
        at = keywords.index(option) + 1
        keywords[at:at] = later
    return [p.name for p in parameters if p.kind is p.POSITIONAL_OR_KEYWORD], keywords


def _draw(method: Callable[..., Chart], given: Mapping[str, Any]) -> Chart:
    """The chart of a helper whose options are its mark's, by the same names:
    `method`'s mark of what the helper was given, its ``locals()``."""
    chart, tooltip = _chart_and_tooltip(given["data"], given["options"])
    options = {**given, "tooltip": tooltip}
    del options["data"], options["options"]
    positional, keywords = _taken(method)
    return method(
        chart,
        *(options[name] for name in positional),
        **{name: options[name] for name in keywords if name in options},
    )


@helper
def line(
    data: Any,
    x: str | Sequence[str] | RowPosition,
    y: str | Sequence[str] | RowPosition,
    *,
    orient: Orient | None = None,
    series: str | Literal[False] | None = None,
    dodge: Dodge = False,
    color: str | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    dash: Dash | None = None,
    opacity: float | None = None,
    stroke_opacity: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    style: MarkStyle | Mapping[str, Any] | None = None,
    markers: bool | SymbolName | None = None,
    continuity: Continuity | Mapping[str, Any] | None = None,
    where: Expr | None = None,
    curve: Curve | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    pair_names: Mapping[SeriesPair, str] | None = None,
    labels: SeriesLabels | Mapping[str, Any] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A line chart, along x, or along y with ``orient="y"`` (see ``Chart.line``).
    Remaining keyword arguments are chart options (``HelperOptions``)."""
    return _draw(Chart.line, locals())


@helper
def area(
    data: Any,
    x: str | Sequence[str] | RowPosition | None = None,
    y: str | Sequence[str] | RowPosition | None = None,
    *,
    y1: str | RowPosition | None = None,
    y2: str | RowPosition | None = None,
    x1: str | RowPosition | None = None,
    x2: str | RowPosition | None = None,
    orient: Orient | None = None,
    series: str | Literal[False] | None = None,
    stack: AreaStack = False,
    dodge: Dodge = False,
    color: str | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    line: bool | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    opacity: float | None = None,
    stroke_opacity: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    style: MarkStyle | Mapping[str, Any] | None = None,
    markers: bool | SymbolName | None = None,
    continuity: Continuity | Mapping[str, Any] | None = None,
    where: Expr | None = None,
    curve: Curve | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    pair_names: Mapping[SeriesPair, str] | None = None,
    labels: SeriesLabels | Mapping[str, Any] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """An area chart, stacked with ``True``, ``"fill"``, ``"center"``,
    ``"wiggle"``, or an ``hg.Stack``, or the band between ``y1`` and ``y2``
    (along y, ``x1`` and ``x2``; see ``Chart.area``).

    Stacked by a ``series`` column, every series is drawn on every position
    any of them has: ``hg.Stack(gaps=...)`` says what a series counts as
    where it has no row, ``"zero"`` (the default) or ``"interpolate"``.
    """
    return _draw(Chart.area, locals())


@helper
def bar(
    data: Any,
    x: str | Sequence[str] | RowPosition,
    y: str | Sequence[str] | RowPosition,
    *,
    series: str | Literal[False] | None = None,
    stack: BarStack = False,
    dodge: Dodge | None = None,
    color: str | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    stroke_opacity: float | None = None,
    dash: Dash | None = None,
    opacity: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    style: MarkStyle | Mapping[str, Any] | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    pair_names: Mapping[SeriesPair, str] | None = None,
    labels: bool | BarLabels | Mapping[str, Any] = False,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    halo: HaloOption | None = None,
    stroke_sides: Sequence[Side] | None = None,
    outline: bool | None = None,
    orient: Orient | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A bar chart: series side by side (overlapping with ``dodge=False``) or
    stacked; horizontal when ``y`` is a category, or with ``orient="y"``
    (see ``Chart.bar``)."""
    return _draw(Chart.bar, locals())


@helper
def scatter(
    data: Any,
    x: str | RowPosition,
    y: str | RowPosition,
    *,
    series: str | Literal[False] | None = None,
    item_key: str | None = None,
    radius: float | None = None,
    size: str | ChannelOption | None = None,
    radius_range: tuple[float, float] | None = None,
    fill: str | None = None,
    fill_opacity: float | str | ChannelOption | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    color: str | ChannelOption | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    symbol: str | ChannelOption | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    sampling: Literal["none", "pixel"] | None = None,
    dodge: Dodge = False,
    jitter: float | Jitter | None = None,
    swarm: bool = False,
    label: str | Sequence[str | LabelPart] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A scatter plot; ``size``, ``color``, and ``symbol`` can encode columns
    (see ``Chart.point``)."""
    return _draw(Chart.point, locals())


@helper
def scatter_3d(
    data: Any,
    x: str,
    y: str,
    z: str,
    *,
    series: str | Literal[False] | None = None,
    label_field: str | None = None,
    radius: float | None = None,
    color: str | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    label: str | None = None,
    panel: str | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A 3D scatter plot (see ``Chart.point_3d``). Remaining keyword arguments
    are chart options (``HelperOptions``), such as ``camera``; ``z_axis`` is
    the chart's ``z``."""
    return _draw(Chart.point_3d, locals())


@helper
def line_3d(
    data: Any,
    x: str,
    y: str,
    z: str,
    *,
    series: str | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    label: str | None = None,
    panel: str | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Lines in 3D (see ``Chart.line_3d``): each ``series`` category's rows, in
    order, are one path. Remaining keyword arguments are chart options
    (``HelperOptions``), such as ``camera``; ``z_axis`` is the chart's ``z``::

        hg.line_3d(df, x="east", y="north", z="altitude", series="flight")
    """
    return _draw(Chart.line_3d, locals())


@helper
def surface(
    data: Any = None,
    x: Any = None,
    y: Any = None,
    z: Any = None,
    *,
    color: str | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    fill_opacity: float | None = None,
    shading: bool | None = None,
    wireframe: bool | None = None,
    label: str | None = None,
    panel: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A 3D surface from a grid of rows or a matrix (see ``Chart.surface``).
    Remaining keyword arguments are chart options (``HelperOptions``);
    ``z_axis`` is the chart's ``z``::

        hg.surface(df, x="east", y="north", z="height")
        hg.surface(z=heights, x=eastings, y=northings)
    """
    return _draw(Chart.surface, locals())


@helper
def heatmap(
    data: Any = None,
    x: Any = None,
    y: Any = None,
    color: Any = None,
    *,
    x1: str | None = None,
    x2: str | None = None,
    y1: str | None = None,
    y2: str | None = None,
    date: str | None = None,
    calendar: Literal["weeks", "months"] | None = None,
    orient: Literal["x", "y"] | None = None,
    borders: BorderUnit | CalendarBorders | Mapping[str, Any] | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    reduce: CellReduce | None = None,
    sampling: HeatmapSampling | None = None,
    gap: float | None = None,
    x_step: float | None = None,
    y_step: float | None = None,
    x_banded: bool = False,
    y_banded: bool = False,
    label: str | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A heatmap of columns of ``data``, or with a 2D array ``color``, of the matrix (see
    ``Chart.heatmap``); ``colors`` is a scheme name or a list of colors. A calendar's
    weeks start on the chart's ``week_start``, which its week ticks follow too."""
    return _draw(Chart.heatmap, locals())


@helper
def contour(
    data: Any = None,
    x: Any = None,
    y: Any = None,
    color: Any = None,
    *,
    thresholds: int | Sequence[float] | np.ndarray[Any, Any] | None = None,
    variant: Literal["lines", "bands"] | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    fill_opacity: float | None = None,
    label: str | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Contours of a field on a grid (see ``Chart.contour``): of columns of
    ``data``, or with a 2D array ``color``, of the matrix, at ``x`` and ``y``."""
    return _draw(Chart.contour, locals())


@helper
def histogram(
    data: Any,
    x: str | None = None,
    *,
    y: str | None = None,
    bins: BinSpec | BinsByAxis | None = None,
    series: str | None = None,
    color: str | None = None,
    weight: str | None = None,
    normalize: HistogramNormalize | None = None,
    common_norm: bool = False,
    cumulative: bool = False,
    dodge: bool = False,
    stack: bool | Literal["fill"] = False,
    element: HistogramElement | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    shrink: float | None = None,
    outline: bool | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    threshold: float | Literal[False] | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A histogram of ``x`` or ``y``, or with both a 2D histogram's cells (see
    ``Chart.histogram``)."""
    return _draw(Chart.histogram, locals())


@helper
def hexbin(
    data: Any,
    x: str,
    y: str,
    *,
    bins: int | HexbinsByAxis | None = None,
    extent: HexbinExtent | None = None,
    aggregate: HexbinAggregate | None = None,
    min_count: int | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    label: str | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Hexagonal bins of ``x`` and ``y`` (see ``Chart.hexbin``)."""
    return _draw(Chart.hexbin, locals())


@helper
def pie(
    data: Any,
    category: str,
    value: str | None = None,
    *,
    inner_radius: float | None = None,
    sort: Literal["value", "input"] | None = None,
    labels: bool | None = None,
    panel: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A pie, or with ``inner_radius`` a donut, of ``value`` per ``category``."""
    return _draw(Chart.pie, locals())


@helper
def gauge(
    data: Any,
    value: str,
    *,
    min: float | None = None,
    max: float | None = None,
    bands: Sequence[float | tuple[float, str]] | None = None,
    label: str | None = None,
    format: Format | dict[str, Any] | None = None,
    panel: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A gauge of the last finite value of ``value``, on a dial from ``min`` to ``max``."""
    return _draw(Chart.gauge, locals())


@helper
def funnel(
    data: Any,
    category: str,
    value: str | None = None,
    *,
    color: str | None = None,
    sort: Literal["input", "value"] | None = None,
    labels: bool | None = None,
    panel: str | None = None,
    halo: HaloOption | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A funnel of ``value`` (or row counts) per stage of ``category``, top to
    bottom; ``color=`` the category again colors each stage (see ``Chart.funnel``)."""
    return _draw(Chart.funnel, locals())


@helper
def boxplot(
    data: Any,
    x: str | None = None,
    y: str | None = None,
    *,
    low: str | None = None,
    q1: str | None = None,
    median: str | None = None,
    q3: str | None = None,
    high: str | None = None,
    count: str | None = None,
    whiskers: Literal["tukey", "range"] | float | None = None,
    notch: bool | None = None,
    outliers: bool | None = None,
    series: str | None = None,
    dodge: Dodge | None = None,
    color: str | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Box plots of ``y`` per category of ``x``, or of ``x`` per category of ``y``."""
    return _draw(Chart.boxplot, locals())


@helper
def boxen(
    data: Any,
    x: str,
    y: str,
    *,
    series: str | None = None,
    dodge: Dodge | None = None,
    color: str | None = None,
    depth: Literal["tukey", "proportion", "trustworthy", "full"] | int | None = None,
    outlier_proportion: float | None = None,
    trust_alpha: float | None = None,
    width_method: Literal["exponential", "linear", "area"] | None = None,
    outliers: bool | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Letter-value plots of ``y`` per category of ``x``, or of ``x`` per category of ``y``."""
    return _draw(Chart.boxen, locals())


@helper
def violin(
    data: Any,
    x: str,
    y: str,
    *,
    series: str | None = None,
    dodge: Dodge | None = None,
    color: str | None = None,
    bandwidth: float | Bandwidth | None = None,
    cut: float | None = None,
    grid_size: int | None = None,
    density_norm: Literal["width", "area", "count"] | None = None,
    common_norm: bool | None = None,
    split: bool | None = None,
    inner: Literal["box", "quartiles", "none"] | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Violins of ``y`` per category of ``x``, or of ``x`` per category of ``y``."""
    return _draw(Chart.violin, locals())


@helper
def treemap(
    data: Any,
    path: Sequence[str] | None = None,
    value: str | None = None,
    *,
    node: str | None = None,
    parent: str | None = None,
    labels: bool | TreemapLabels | Mapping[str, Any] | None = None,
    tile: Literal["squarify", "slice-dice"] | None = None,
    sort: Literal["value", "input"] | None = None,
    gap: float | None = None,
    levels: int | None = None,
    color: str | None = None,
    fill_opacity: float | Measure | Mapping[str, Any] | None = None,
    leaf: Look | Mapping[str, Any] | None = None,
    branch: Look | Mapping[str, Any] | None = None,
    breadcrumbs: bool | None = None,
    panel: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A treemap of a tree given by ``path`` columns, or ``node`` and ``parent``."""
    return _draw(Chart.treemap, locals())


@helper
def sunburst(
    data: Any,
    path: Sequence[str] | None = None,
    value: str | None = None,
    *,
    node: str | None = None,
    parent: str | None = None,
    labels: bool | SunburstLabels | Mapping[str, Any] | None = None,
    levels: int | None = None,
    inner_radius: float | None = None,
    center: bool | None = None,
    gap: float | tuple[float, float] | None = None,
    sort: Literal["value", "input"] | None = None,
    color: str | None = None,
    fill_opacity: float | Measure | Mapping[str, Any] | None = None,
    leaf: Look | Mapping[str, Any] | None = None,
    branch: Look | Mapping[str, Any] | None = None,
    breadcrumbs: bool | None = None,
    panel: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A sunburst of a tree given by ``path`` columns, or ``node`` and ``parent``."""
    return _draw(Chart.sunburst, locals())


@helper
def tree(
    data: Any,
    path: Sequence[str] | None = None,
    value: str | None = None,
    *,
    node: str | None = None,
    parent: str | None = None,
    labels: bool | TreeLabels | Mapping[str, Any] | None = None,
    direction: Literal["right", "left", "down", "up"] | None = None,
    root: bool | None = None,
    sort: Literal["value", "input"] | None = None,
    levels: int | None = None,
    color: str | None = None,
    fill_opacity: float | Measure | Mapping[str, Any] | None = None,
    leaf: Look | Mapping[str, Any] | None = None,
    branch: Look | Mapping[str, Any] | None = None,
    breadcrumbs: bool | None = None,
    panel: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A tree given by ``path`` columns, or ``node`` and ``parent``, drawn as branches."""
    return _draw(Chart.tree, locals())


@helper
def radar(
    data: Any,
    category: str | None = None,
    value: str | None = None,
    *,
    fields: Sequence[str] | None = None,
    series: str | None = None,
    color: str | None = None,
    reduce: CellReduce | None = None,
    domain: tuple[float, float] | None = None,
    fill_opacity: float | None = None,
    points: bool | None = None,
    label: str | None = None,
    panel: str | None = None,
    halo: HaloOption | None = None,
    id: str | None = None,
    **options: Unpack[RadarOptions],
) -> Chart:
    """A radar of ``value`` per ``category``, or of the columns ``fields`` per row."""
    return _draw(Chart.radar, locals())


@helper
def sankey(
    data: Any,
    source: str,
    target: str,
    value: str | None = None,
    *,
    labels: bool | None = None,
    node_width: float | None = None,
    sort: Literal["input", "value"] | None = None,
    node_tooltip: Tooltip | None = None,
    panel: str | None = None,
    halo: HaloOption | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A Sankey diagram of flows from ``source`` to ``target``, sized by ``value``."""
    return _draw(Chart.sankey, locals())


@helper
def graph(
    data: Any,
    source: str,
    target: str,
    value: str | None = None,
    *,
    nodes: Any = None,
    node: str | None = None,
    color: str | None = None,
    size: str | None = None,
    labels: bool | GraphLabels | Mapping[str, Any] | None = None,
    directed: bool | None = None,
    link_label_field: str | None = None,
    layout: GraphLayout | None = None,
    node_tooltip: Tooltip | None = None,
    panel: str | None = None,
    halo: HaloOption | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A network of links from ``source`` to ``target``, with ``nodes`` for colors and sizes,
    placed by ``layout`` (``"force"``, ``"circular"``, or ``"layered"``)."""
    return _draw(Chart.graph, locals())


@helper
def choropleth(
    data: Any,
    color: str | None = None,
    *,
    geometry: str | None = None,
    label_field: str | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    label: str | None = None,
    geojson: Any = None,
    locations: str | None = None,
    feature_id_key: str = "id",
    panel: str | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A map of regions colored by ``color`` (see ``Chart.geoshape``): shapes from
    ``data`` (a GeoDataFrame or GeoJSON FeatureCollection), or values from ``data``
    joined to the features of ``geojson`` by ``locations`` and ``feature_id_key``.
    Remaining keyword arguments are chart options (title, projection, ...)."""
    joined = geojson is not None
    chart, tooltip = _chart_and_tooltip(None if joined else data, options)
    return chart.geoshape(
        data=data if joined else None,
        color=color,
        geometry=geometry,
        label_field=label_field,
        colors=colors,
        color_domain=color_domain,
        color_midpoint=color_midpoint,
        color_type=color_type,
        fill=fill,
        fill_opacity=fill_opacity,
        stroke=stroke,
        stroke_width=stroke_width,
        label=label,
        geojson=geojson,
        locations=locations,
        feature_id_key=feature_id_key,
        panel=panel,
        tooltip=tooltip,
        inspect=inspect,
        item_key=item_key,
        id=id,
    )


@helper
def scatter_geo(
    data: Any,
    longitude: str,
    latitude: str,
    *,
    label_field: str | None = None,
    series: str | Literal[False] | None = None,
    radius: float | None = None,
    size: str | None = None,
    radius_range: tuple[float, float] | None = None,
    color: str | None = None,
    colors: str | Sequence[str] | None = None,
    color_domain: tuple[float, float] | None = None,
    color_midpoint: float | None = None,
    color_type: ColorType | None = None,
    fill: str | None = None,
    fill_opacity: float | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    label: str | None = None,
    panel: str | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Points or bubbles on a map at ``longitude`` and ``latitude`` (see ``Chart.geopoint``)."""
    return _draw(Chart.geopoint, locals())


@helper
def candlestick(
    data: Any,
    x: str,
    open: str,
    high: str,
    low: str,
    close: str,
    *,
    variant: Literal["candlestick", "ohlc"] | None = None,
    rise: str | None = None,
    fall: str | None = None,
    label: str | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A candlestick chart of open, high, low, and close prices; OHLC bars with
    ``variant="ohlc"``."""
    return _draw(Chart.candlestick, locals())


@helper
def waterfall(
    data: Any,
    x: str,
    y: str,
    *,
    measure: str | None = None,
    orient: Literal["x", "y"] | None = None,
    rise: str | None = None,
    fall: str | None = None,
    total_color: str | None = None,
    connectors: bool | None = None,
    labels: bool | WaterfallLabels | None = None,
    label: str | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    partial: Look | Mapping[str, Any] | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """A waterfall chart: a running total carried across ``x``, each row a
    step of ``y``; ``measure`` names each step's role ("relative",
    "absolute", or "total"), and a category ``y`` lays it along y."""
    return _draw(Chart.waterfall, locals())


@helper
def segment(
    data: Any,
    x: str | tuple[str, str],
    y: str | tuple[str, str],
    *,
    series: str | None = None,
    color: str | None = None,
    width: SegmentWidthOption | SegmentWidth | None = None,
    min_length: float | None = None,
    caps: Caps | Mapping[str, Any] | None = None,
    pack: bool | None = None,
    dodge: Dodge | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    label: str | Sequence[str | LabelPart] | None = None,
    axis: MarkAxis | None = None,
    panel: str | None = None,
    clip: Clip | None = None,
    z_index: float | None = None,
    pick: bool | None = None,
    inspect: bool | None = None,
    item_key: str | None = None,
    id: str | None = None,
    **options: Unpack[SegmentOptions],
) -> Chart:
    """A chart of segments, each row from one place to another (see
    ``Chart.segment``): dumbbells, arrows, comets. ``width`` is the
    segments'; give the chart's as ``hg.Chart(data, width=800).segment(...)``."""
    return _draw(Chart.segment, locals())
