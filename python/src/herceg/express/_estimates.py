"""Estimates with intervals: barplot, pointplot, and lineplot."""

from __future__ import annotations

import dataclasses
import math
from collections.abc import Callable, Mapping, Sequence
from typing import Any, Literal, Unpack, cast

import numpy as np

from .._chart import Chart
from .._data import Column, listlike
from .._encoding import BarLabels, Channel, Encodings, SeriesLabels
from .._errors import ChartError
from .._guides import LegendGuide
from .._marks.common import Dash
from .._marks.series import _BAR_CHANNELS, _LINE_CHANNELS, _POINT_CHANNELS
from . import _numerics as numerics
from ._common import (
    ErrorBar,
    ErrorMethod,
    ExpressOptions,
    Levels,
    Source,
    Statistics,
    by,
    category_axes,
    category_column,
    check_axes_differ,
    check_choice,
    check_estimator,
    check_n_boot,
    checked_ends,
    checking,
    column_name,
    complete,
    describe_interval,
    dodged,
    dropped_sentence,
    error_method,
    express,
    facets,
    function_name,
    group,
    host_option,
    keyed_table,
    levels,
    make_chart,
    neutral,
    number_column,
    option_of,
    readable,
    record,
    reused,
    rows_table,
    seed_of,
    sharing_fields,
    shown,
    subset,
    unit_ranks,
    values,
    variables_of,
    weight_column,
    weights_of,
)
from ._forward import MarkOptions, Outputs, carry, keys_of, mark_options
from ._line_looks import (
    LineLooks,
    base_width,
    line_width,
    reads_column,
    size_semantic,
    style_semantic,
)
from ._markers import Markers, drawn_as, marker_shapes
from ._numerics import ErrorFunction, Estimator

Orient = Literal["v", "h", "x", "y"]
#: Matplotlib's line styles: solid, dashed, dotted, dash-dot, or no line.
LineStyle = Literal["-", "--", ":", "-.", "none", ""]


@express
def barplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    estimator: Estimator = "mean",
    errorbar: ErrorBar = ("ci", 95),
    n_boot: int = 1000,
    seed: int | None = 0,
    weight: str | None = None,
    units: str | None = None,
    dodge: bool | Literal["auto"] = "auto",
    filled: bool = True,
    z_index: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    labels: bool | BarLabels | Mapping[str, Any] | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    Bars of an estimate of a number column per category, with error bars
    over each.

    One of ``x`` and ``y`` names categories, the other the values; a
    category ``y`` (or ``orient="h"``) lays the bars along y. ``series``
    splits each category's bars by another column, side by side, or with
    ``dodge=False`` overlapping in the middle of the category; ``"auto"``
    (the default, Seaborn's) dodges where some category holds two series
    or more. ``filled=False`` draws the bars as outlines in their series'
    colors, the error bars in those colors too. The
    ``estimator`` is ``"mean"``, ``"median"``, ``"sum"``, ``"min"``,
    ``"max"``, or a function of a group's values returning one number
    (``numpy.median``, a lambda). ``errorbar`` is ``("ci", level)``, a
    bootstrap confidence interval of ``n_boot`` resamples with ``seed`` (0;
    None draws one and records it), ``("pi", width)``, the central
    percentile interval of the values, ``("se", k)`` (of means) or
    ``("sd", k)``, k standard errors or deviations about the estimate, a
    function of a group's values returning its interval's ends, or
    ``None``. ``weight`` names a column weighting each row of a weighted
    mean (with bootstrap intervals). ``units`` names the sampling units
    (repeated measures): bootstrap intervals resample units, then rows
    within each, as Seaborn's do. Groups of one value have no interval.
    Rows missing a value or a category are left out. ``order`` and
    ``series_order`` choose and order levels; other keyword arguments are
    chart options, among them ``facet_row`` and ``facet_column``, whose
    panels each compute their own estimates.

    ``z_index``, ``encode``, and ``labels`` go to the bars, as
    ``Chart.bar`` takes them. They read the data's columns, not the count
    or the interval's ends; those beside x, y, and the series must have one
    value per bar.
    """
    check_axes_differ(x, y, "barplot")
    marks = mark_options(
        "barplot",
        z_index=z_index,
        encode=encode,
        labels=labels,
        channels=_BAR_CHANNELS,
        labels_of=BarLabels,
    )
    est = _CategoryEstimates(
        "barplot",
        data,
        x,
        y,
        series,
        order,
        series_order,
        orient,
        _Aggregation("barplot", estimator, errorbar, n_boot, seed, weight, units),
        options,
        marks,
    )
    chart = make_chart(
        est.table, options, sentence=est.sentence("Bars"), palette=palette, x_label=x, y_label=y
    )
    label = None if series else column_name(chart, est.value)
    xy = (est.value, est.category) if est.horizontal else (est.category, est.value)
    apart = dodged(dodge, "barplot", est.variables, series, est.categories, est.rows)
    chart.bar(
        *xy,
        series=series,
        dodge=None if apart or series is None else False,
        label=label,
        outline=None if filled else True,
        fill_opacity=None if filled else 0,
        **marks.primary(),
    )
    # Outlined bars' intervals take their series' colors, as Seaborn's do.
    est.error_bars(chart, dodge=apart, stroke=neutral(options.get("theme")) if filled else None)
    return record(chart, est.statistics("barplot"))


@express
def pointplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    estimator: Estimator = "mean",
    errorbar: ErrorBar = ("ci", 95),
    n_boot: int = 1000,
    seed: int | None = 0,
    weight: str | None = None,
    units: str | None = None,
    dodge: bool = False,
    markers: Markers = None,
    linestyles: LineStyle | Sequence[LineStyle] | None = None,
    linestyle: LineStyle | None = None,
    join: bool | None = None,
    z_index: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    Points at an estimate of a number column per category, with error
    bars, as ``barplot`` computes them, joined by a line per ``series``
    through the categories in order; ``dodge=True`` places each ``series``
    side by side within each category. A series without an estimate in a
    category breaks its line there.

    ``markers`` tells the series apart by the points' shapes too: ``True``
    gives them the point mark's in turn (circles, squares, triangles, ...),
    a list one per series level, a dict one by level, and a shape draws
    every point so. Shapes are the point mark's (``"square"``) or
    Matplotlib's codes for them (``"s"``).

    ``linestyles`` is Matplotlib's style of the lines (``"-"``, ``"--"``,
    ``":"``, or ``"-."``), or a list of them, one per series level;
    ``"none"`` (or ``""``) draws none, and ``linestyle`` gives one style
    for every line.

    ``z_index`` and ``encode`` go to the points, as ``Chart.point`` takes
    them; the lines take their color binding (a column or the series
    through a scale), or are gray beside a color of their own. They read
    the data's columns; those beside x, y, and the series must have one
    value per point.
    """
    check_axes_differ(x, y, "pointplot")
    marks = mark_options("pointplot", z_index=z_index, encode=encode, channels=_POINT_CHANNELS)
    if join is not None:
        raise ChartError(
            'pointplot join: Seaborn 0.13 deprecates it; pass linestyle="none" to draw no lines'
        )
    est = _CategoryEstimates(
        "pointplot",
        data,
        x,
        y,
        series,
        order,
        series_order,
        orient,
        _Aggregation("pointplot", estimator, errorbar, n_boot, seed, weight, units),
        options,
        marks,
    )
    styles = _line_styles(linestyles, linestyle, est.series_labels())
    shapes = marker_shapes(
        markers, "pointplot", series, est.variables.get(series or ""), marks.encode
    )
    symbol, options = drawn_as(shapes, series, options)
    # Each style drawn has a line mark, of the levels it styles.
    drawn = [style for style in dict.fromkeys(styles) if style not in ("none", "")]
    est.joined_lines = bool(drawn)
    chart = make_chart(
        est.table,
        options,
        sentence=est.sentence("Points"),
        palette=palette,
        x_label=x,
        y_label=y,
    )
    spread = dodge and series is not None
    label = None if series else column_name(chart, est.value)
    xy = (est.value, est.category) if est.horizontal else (est.category, est.value)
    # The points come first: their series, in order, give the legend group its
    # colors and slots, which the lines' marks (one per style) then share.
    chart.point(
        *xy,
        series=series,
        dodge=spread,
        radius=4,
        symbol=symbol,
        label=label,
        **marks.primary(),
    )
    est.error_bars(
        chart, dodge=spread, stroke=neutral(options.get("theme")) if marks.colored else None
    )
    if drawn:
        axis = options.get("y_axis" if est.horizontal else "x_axis")
        joined = est.joined(option_of(axis, "scope"))
        for style in drawn:
            levels = [i for i, given in enumerate(styles) if given == style]
            chart.line(
                *xy,
                data=est.of_series(joined, levels),
                series=series,
                dodge=spread,
                dash=cast(Dash, style),
                label=label,
                **marks.supporting(joined, neutral(options.get("theme"))),
            )
    return record(chart, est.statistics("pointplot"))


def _line_styles(
    linestyles: LineStyle | Sequence[LineStyle] | None,
    linestyle: LineStyle | None,
    levels: Sequence[str],
) -> list[str]:
    """Each series level's line style (one level without series), checked."""
    if linestyles is not None and linestyle is not None:
        raise ChartError(
            "pointplot linestyle: give one style for every line as linestyle, or one per "
            "series level as linestyles, not both"
        )
    given = linestyles if linestyles is not None else (linestyle if linestyle is not None else "-")
    option = "pointplot linestyles" if linestyles is not None else "pointplot linestyle"
    if not isinstance(given, str) and not listlike(given):
        raise ChartError(
            f"{option}: expected a line style or a list of them, one per series level; "
            f"received {shown(given)}",
            path=option.split(" ")[1],
        )
    styles: list[str] = [given] * len(levels) if isinstance(given, str) else list(given)
    for i, style in enumerate(styles):
        at = option if isinstance(given, str) else f"{option}[{i}]"
        check_choice(style, at, ("-", "--", ":", "-.", "none", ""))
    if len(styles) != len(levels):
        raise ChartError(
            f"pointplot linestyles: expected {len(levels)} "
            f"{'style' if len(levels) == 1 else 'styles'}, one per series level; "
            f"received {len(styles)}"
        )
    return styles


@express
def lineplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    series_order: Sequence[Any] | None = None,
    size: str | None = None,
    style: str | None = None,
    sizes: tuple[float, float] | Sequence[float] | Mapping[Any, float] | None = None,
    size_order: Sequence[Any] | None = None,
    size_norm: tuple[float, float] | None = None,
    dashes: bool | Sequence[Any] | Mapping[Any, Any] = True,
    style_order: Sequence[Any] | None = None,
    markers: Markers = None,
    estimator: Estimator | None = "mean",
    errorbar: ErrorBar = ("ci", 95),
    n_boot: int = 1000,
    seed: int | None = 0,
    weight: str | None = None,
    units: str | None = None,
    orient: Orient = "x",
    error_style: Literal["band", "bars"] = "band",
    sort: bool = True,
    z_index: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    labels: SeriesLabels | Mapping[str, Any] | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    Lines through an estimate of ``y`` at each distinct ``x`` (a number or
    time column), with an interval as a band (``error_style="band"``) or
    error bars, per ``series``. Estimates, intervals, and ``weight`` are as
    in ``barplot``. ``estimator=None`` draws the rows themselves (with
    ``errorbar=None``), in ``x`` order unless ``sort=False``; with
    ``units``, as Seaborn's, one line per sampling unit in each series'
    color (a spaghetti plot of repeated measures). ``orient="y"`` (or
    ``"h"``) runs the lines along y: estimates of ``x`` at each distinct
    ``y``.

    ``size`` and ``style`` draw a line per level of more columns too, as
    Seaborn's: ``size`` sets the lines' widths, in pixels (numbers linearly
    from ``size_norm``, or their extent, onto ``sizes``, by default half to
    twice the theme's line width; categories evenly from the widest, in
    ``size_order``; or ``sizes`` as a list or dict of each level's), and
    ``style`` their dashes (``dashes``: Seaborn's own, ``False`` for solid
    lines, or a list or dict of dashes, each ``""`` for solid or lengths on
    and off in line widths, in ``style_order``). A legend shows each.

    ``markers`` draws a point at each value the lines join, in a shape by
    ``style``, or without one by ``series``: ``True`` for the point mark's
    shapes in turn, a list or dict of each level's, or one shape for every
    point, as ``pointplot`` takes them. The legend shows the shapes.

    ``z_index``, ``encode``, and ``labels`` go to the lines, as
    ``Chart.line`` takes them; a band takes their color binding (a column
    or the series through a scale), or is gray beside a color of their own.
    They read the data's columns; those beside x, y, and the series must
    have one value per series and x, unless ``estimator=None`` draws the
    rows.
    """
    check_choice(error_style, "lineplot error_style", ("band", "bars"))
    check_choice(orient, "lineplot orient", ("x", "y", "v", "h"))
    check_estimator(estimator, "lineplot estimator", none=True)
    marks = mark_options(
        "lineplot",
        z_index=z_index,
        encode=encode,
        labels=labels,
        channels=_LINE_CHANNELS,
        labels_of=SeriesLabels,
    )
    along = "y" if orient in ("y", "h") else "x"
    # The column lines run along, and the one estimated at each of its values.
    position, value = (y, x) if along == "y" else (x, y)
    facet_row, facet_column = facets(options, "lineplot")
    source = Source(data)
    pc = source.column(position, f"lineplot {along}", ("number", "time"))
    vc = source.column(value, f"lineplot {'x' if along == 'y' else 'y'}", ("number",))
    variables = variables_of(
        source, "lineplot", facet_row, facet_column, series, series_order, axes=[x, y]
    )
    looks = _looks(
        source,
        variables,
        series,
        (x, y),
        host_option(options, "theme"),
        marks.encode,
        size=(size, sizes, size_order, size_norm),
        style=(style, dashes, style_order),
    )
    if looks is not None:
        variables = {**variables, **looks.grouping}
    shaped, shaped_levels = (
        (style, looks.style.levels)
        if looks is not None and looks.style is not None
        else (series, variables.get(series or ""))
    )
    shapes = marker_shapes(None if markers is False else markers, "lineplot", shaped, shaped_levels)
    symbol, options = drawn_as(shapes, shaped, options)
    width = line_width(host_option(options, "theme"), marks.encode)
    if looks is not None and looks.size is not None:
        width = max(looks.size.outputs, default=width)
    line_markers = (
        None
        if shapes is None
        else _LineMarkers(symbol, shapes, shaped == series, max(4.0, width / 2 + 3))
    )
    weight_values = weight_column(source, weight, "lineplot", [x, y, *variables])
    ranked = unit_ranks(source, units, "lineplot", [x, y, weight, *variables])
    outputs = Outputs(source, marks, {x, y, *variables})
    rows = complete(
        len(pc),
        pc,
        vc,
        weight_values,
        None if ranked is None else ranked[1],
        levels_of=[*variables.values(), *([] if looks is None else looks.levels)],
    )
    weights = weights_of(weight_values, rows, weight, "lineplot")
    dropped = len(pc) - len(rows)
    pv, vv = values(pc), values(vc)
    names = [*variables]
    roles = [x, y, weight, units, *names]
    if estimator is None:
        if errorbar is not None:
            raise ChartError(
                "lineplot errorbar: intervals require an estimator; "
                "pass errorbar=None or choose an estimator"
            )
        if weight is not None:
            raise ChartError(
                "lineplot weight: weights weigh an estimate; choose an estimator or drop weight"
            )
        return _lines_of_rows(
            variables,
            rows,
            (position, pv, pc.kind),
            (value, vv),
            along,
            series,
            units,
            None if ranked is None else ranked[0],
            sort,
            dropped_sentence(dropped, roles, series_order is not None),
            dropped,
            options,
            palette,
            marks,
            outputs,
            looks,
            line_markers,
        )
    if units is not None:
        raise ChartError(
            "lineplot units: a line per unit draws each unit's rows; pass estimator=None and "
            "errorbar=None, or drop units"
        )
    aggregation = _Aggregation("lineplot", estimator, errorbar, n_boot, seed, weight, None)
    # One group per facet panel, series, size, style, and distinct position, in that order.
    p_levels = levels(pc)
    grouping = group([*variables.values(), p_levels], rows)
    # The estimates under the value's name, which the mark options read as
    # it, but the position's when they are one column.
    (estimated,) = [value] if value != position else outputs.named(value)
    low, high, count = outputs.named("low", "high", "n")
    out: dict[str, list[float]] = {position: [], estimated: [], low: [], high: [], count: []}
    keys: list[tuple[int, ...]] = []
    for key, members in grouping:

        def where(key: tuple[int, ...] = key) -> str:
            return f"{position} {p_levels.labels[key[-1]]!r}"

        center, lo, hi = aggregation(vv[members], weights, None, members, where)
        keys.append(key[:-1])
        out[position].append(float(pv[members[0]]))
        out[estimated].append(center)
        out[low].append(lo)
        out[high].append(hi)
        out[count].append(len(members))
    table = keyed_table(variables, keys)
    table[position] = number_column(out[position], pc.kind)
    table[estimated] = number_column(out[estimated])
    interval = aggregation.interval
    if interval is not None:
        table[low] = number_column(out[low])
        table[high] = number_column(out[high])
    table[count] = number_column(out[count])
    carry(
        table,
        outputs.per_group(
            grouping,
            [*names, position],
            grouping.keys,
            drawn="estimate",
            instead="split the lines by it with series, precompute one value per series "
            f"and {along}, or draw the rows with estimator=None and errorbar=None",
        ),
    )
    sentence = (
        f"Lines show {aggregation.of(value)} at each {position}{by(series)}{_by_looks(looks)}"
        + (
            f"; {'bands' if error_style == 'band' else 'error bars'} show "
            + aggregation.describe_interval()
            if interval is not None
            else ""
        )
        + "."
        + dropped_sentence(dropped, roles, series_order is not None)
    )
    drawn, line_series, line_look, color_encode = _drawn(
        table, looks, series, outputs, options, marks
    )
    chart = make_chart(
        drawn,
        _with_legends(options, looks, series, line_markers, marks.encode),
        sentence=sentence,
        palette=palette,
        x_label=x,
        y_label=y,
    )
    label = None if series or looks is not None else column_name(chart, value)
    xy: dict[str, Any] = (
        {"x": position, "y": estimated}
        if along == "x"
        else {"x": estimated, "y": position, "orient": "y"}
    )
    ends: dict[str, Any] = {"y1": low, "y2": high} if along == "x" else {"x1": low, "x2": high}
    at: dict[str, Any] = {along: position}
    supporting: dict[str, Any] = (
        {"encode": color_encode}
        if color_encode is not None
        else marks.supporting(drawn, neutral(options.get("theme")))
    )
    if line_markers is not None:
        line_markers.draw(chart, xy, series, label, line_look, color_encode, marks, drawn, options)
    if interval is not None and error_style == "band":
        # A band per line, of the line's table: each stands for what its
        # line does, sharing its color, legend entry, and visibility.
        chart.area(
            **at,
            **ends,
            orient="y" if along == "y" else None,
            series=line_series,
            label=label,
            fill_opacity=0.2,
            legend=line_look.get("legend"),
            **supporting,
        )
    if interval is not None and error_style == "bars":
        stroke = neutral(options.get("theme")) if marks.colored else None
        chart.errorbar(**at, **ends, series=series, label=label, stroke=stroke)
    chart.line(**xy, series=line_series, label=label, **line_look, **_primary(marks, color_encode))
    stats = Statistics(
        "lineplot", sentence, {"estimates": readable(table)}, aggregation.seed, dropped
    )
    return record(chart, stats)


@dataclasses.dataclass(frozen=True)
class _LineMarkers:
    """The points at the values lineplot's lines join (``markers``): the
    point mark's ``symbol``, the shapes, whether they follow the series,
    whose legend entries then show them, and a radius that shows past the
    widest line."""

    symbol: Any
    shapes: str | Mapping[str, str]
    by_series: bool
    radius: float

    def draw(
        self,
        chart: Chart,
        xy: Mapping[str, Any],
        series: str | None,
        label: Any,
        line_look: Mapping[str, Any],
        color: Encodings | None,
        marks: MarkOptions,
        table: Mapping[str, Column],
        options: Mapping[str, Any],
    ) -> None:
        """Adds the points, ringed in the background's color. They come before
        the marks they stand on, so that legend entries show their shapes,
        and are painted just above them. The lines answer for them: hovers,
        clicks, and the keyboard read each value once."""
        paint = neutral(options.get("theme"))
        chart.point(
            xy["x"],
            xy["y"],
            series=series,
            label=label,
            radius=self.radius,
            stroke_width=1,
            symbol=self.symbol,
            legend=line_look.get("legend") if self.by_series else False,
            inspect=False,
            pick=False,
            description=False,
            z_index=(marks.z_index or 0) + 0.01,
            **(marks.supporting(table, paint, "fill") if color is None else {"encode": color}),
        )


def _looks(
    source: Source,
    variables: Mapping[str, Levels],
    series: str | None,
    axes: Sequence[str],
    theme: Any,
    encode: Encodings | None,
    *,
    size: tuple[str | None, Any, Sequence[Any] | None, Any],
    style: tuple[str | None, Any, Sequence[Any] | None],
) -> LineLooks | None:
    """lineplot's size and style, checked, or None without either."""
    size_column, sizes, size_order, size_norm = size
    style_column, dashes, style_order = style
    for column, option, given in (
        (size_column, "sizes", sizes),
        (size_column, "size_order", size_order),
        (size_column, "size_norm", size_norm),
        (style_column, "style_order", style_order),
        (style_column, "dashes", None if dashes is True else dashes),
    ):
        if column is None and given is not None:
            name = "size" if option.startswith("size") else "style"
            raise ChartError(
                f"lineplot {option}: applies to the {name} column, and none is given; give {name}"
            )
    if size_column is None and style_column is None:
        return None
    for column, option, channel in (
        (size_column, "size", "stroke_width"),
        (style_column, "style", "dash"),
    ):
        if column is None:
            continue
        if column in axes:
            raise ChartError(
                f"lineplot {option}: column {column!r} is also plotted on an axis; to group by "
                "it, pass a copy of the column under another name"
            )
        if column in variables and column != series:
            raise ChartError(
                f"lineplot {option}: column {column!r} already facets the chart; give {option} "
                "another column"
            )
        if encode is not None and getattr(encode, channel) is not None:
            raise ChartError(
                f"lineplot encode: {option}= sets the lines' "
                f"{'widths' if option == 'size' else 'dashes'}, and so does encode.{channel}; "
                "give one"
            )
    return LineLooks(
        series,
        None
        if size_column is None
        else size_semantic(source, size_column, sizes, size_order, size_norm, base_width(theme)),
        None if style_column is None else style_semantic(source, style_column, dashes, style_order),
        theme,
        # Which their dashes scale with.
        line_width(theme, encode),
    )


def _by_looks(looks: LineLooks | None) -> str:
    """How a description says what sets the lines' widths and dashes."""
    if looks is None:
        return ""
    parts = [
        f"{what} by {semantic.column}"
        for what, semantic in (("widths", looks.size), ("dashes", looks.style))
        if semantic is not None
    ]
    return f", {' and '.join(parts)}"


def _drawn(
    table: dict[str, Column],
    looks: LineLooks | None,
    series: str | None,
    outputs: Outputs,
    options: Mapping[str, Any],
    marks: MarkOptions,
) -> tuple[dict[str, Column], str | None, dict[str, Any], Encodings | None]:
    """What lineplot's lines draw: the table, with a line per combination of
    levels where size or style is given; the lines' series column, their
    keywords (``style=``, and ``legend=False`` where one color stands for
    no series), and the color channel, which bands share too."""
    if looks is None:
        return table, series, {}, None
    (line, single) = outputs.named("line", "lines")
    combos, style = looks.lines(table)
    drawn = {**table, line: combos}
    color = looks.color(marks.encode)
    keywords: dict[str, Any] = {"style": style}
    if color is None or not reads_column(color):
        # Lines of one color, or of colors of their own, stand for no series
        # a legend lists.
        keywords["legend"] = False
    if color is None:
        # One color for every line: one value of a column, so they share one
        # identity, and so the palette's first color.
        drawn[single] = category_column(np.zeros(len(combos.values), dtype=np.int64), ["lines"])
        color = Channel(field=single)
    return drawn, line, keywords, Encodings(color=color)


def _primary(marks: MarkOptions, color: Encodings | None) -> dict[str, Any]:
    """The lines' keywords: the caller's, with the color channel lines of
    size and style read."""
    given = marks.primary()
    if color is None:
        return given
    encode = marks.encode
    given["encode"] = color if encode is None else dataclasses.replace(encode, color=color.color)
    return given


def _with_legends(
    options: Mapping[str, Any],
    looks: LineLooks | None,
    series: str | None,
    markers: _LineMarkers | None,
    encode: Encodings | None,
) -> Mapping[str, Any]:
    """The chart's options with legends of the lines' widths and dashes,
    and of their series' colors (which those replace), unless the chart
    shows no legend."""
    legend_option = host_option(options, "legend")
    if looks is None or legend_option is False:
        return options
    given = list(options.get("guides") or [])
    # A legend of the caller's own lists the series' colors in its place.
    owned = any(isinstance(guide, LegendGuide) for guide in given)
    legends = looks.legends(
        series,
        legend_option,
        owned,
        markers.shapes if markers else None,
        markers.radius if markers else 0,
        encode,
    )
    return {**options, "guides": [*given, *legends]}


def _lines_of_rows(
    variables: Mapping[str, Levels],
    rows: np.ndarray,
    positions: tuple[str, np.ndarray, str],
    value_values: tuple[str, np.ndarray],
    along: str,
    series: str | None,
    units: str | None,
    ranks: np.ndarray | None,
    sort: bool,
    left_out: str,
    dropped: int,
    options: Mapping[str, Any],
    palette: Sequence[str] | None,
    marks: MarkOptions,
    outputs: Outputs,
    looks: LineLooks | None,
    markers: _LineMarkers | None,
) -> Chart:
    """lineplot without an estimator: the complete `rows` joined in the
    order of their positions (or as given), with `units` one line per unit
    of each series."""
    (position, pv, p_kind), (value, vv) = positions, value_values
    if sort:
        rows = rows[np.argsort(pv[rows], kind="stable")]
    lines = ""
    if ranks is not None:
        # Each unit's rows, unit after unit, in each panel and series.
        keys = [variable.codes[rows] for variable in variables.values()]
        rows = rows[np.lexsort((ranks[rows], *reversed(keys)))]
        lines = f", one line per {units}"
    table = rows_table(variables, rows)
    table[position] = number_column(pv[rows], p_kind)
    table[value] = number_column(vv[rows])
    carry(table, outputs.rows(rows))
    drawn = table
    if ranks is not None and len(rows):
        # A copy of the row before each change of unit, its value missing,
        # breaks the line there.
        ends = np.flatnonzero(np.diff(ranks[rows]) != 0) + 1
        at = np.insert(np.arange(len(rows)), ends, ends - 1)
        drawn = {
            name: Column(column.kind, column.values[at], column.dictionary)
            for name, column in table.items()
        }
        broken = drawn[value].values.copy()
        broken[ends + np.arange(len(ends))] = np.nan
        drawn[value] = number_column(broken)
    order = f"in {position} order" if sort else "in the data's order"
    sentence = (
        f"Lines join the rows' {value} {order}{by(series)}{_by_looks(looks)}{lines}." + left_out
    )
    drawn, line_series, line_look, color_encode = _drawn(
        drawn, looks, series, outputs, options, marks
    )
    chart = make_chart(
        drawn,
        _with_legends(options, looks, series, markers, marks.encode),
        sentence=sentence,
        palette=palette,
        x_label=position if along == "x" else value,
        y_label=value if along == "x" else position,
    )
    xy: dict[str, Any] = (
        {"x": position, "y": value} if along == "x" else {"x": value, "y": position, "orient": "y"}
    )
    label = None if series or looks is not None else column_name(chart, value)
    if markers is not None:
        markers.draw(chart, xy, series, label, line_look, color_encode, marks, drawn, options)
    chart.line(
        **xy,
        series=line_series,
        label=label,
        **line_look,
        **_primary(marks, color_encode),
    )
    stats = Statistics("lineplot", sentence, {"rows": readable(table)}, None, dropped)
    return record(chart, stats)


# Shared --------------------------------------------------------------------------


class _Aggregation:
    """How barplot, pointplot, and lineplot estimate each group of values:
    the estimator, the interval, and the resampling, checked together."""

    def __init__(
        self,
        function: str,
        estimator: Any,
        errorbar: ErrorBar,
        n_boot: int,
        seed: int | None,
        weight: str | None,
        units: str | None,
    ) -> None:
        check_estimator(estimator, f"{function} estimator")
        self.function = function
        self.estimator: Estimator = estimator
        self.interval = error_method(errorbar, function)
        check_n_boot(n_boot, function)
        self.n_boot = n_boot
        self.weight = weight
        self.units = units
        method = self.interval[0] if isinstance(self.interval, tuple) else None
        name = shown(self.estimator) if isinstance(self.estimator, str) else "a function"
        # Compared as text alone: a function may be an object whose == is its own.
        mean = isinstance(self.estimator, str) and self.estimator == "mean"
        if weight is not None:
            if not mean:
                raise ChartError(
                    f'{function} weight: weighted estimates are means; pass estimator="mean"'
                )
            if self.interval is not None and method != "ci":
                raise ChartError(
                    f"{function} errorbar: weighted means take bootstrap intervals only; "
                    'pass ("ci", 95) or None'
                )
            if units is not None:
                raise ChartError(
                    f"{function} units: weighted means resample rows with their weights; "
                    "drop units or weight"
                )
        if method == "se" and not mean:
            raise ChartError(
                f'{function} errorbar: "se" is the standard error of the mean; with '
                f'estimator={name} pass ("ci", 95), ("sd", 1), or a function of the values'
            )
        if units is not None and method != "ci":
            raise ChartError(
                f"{function} units: units are what bootstrap intervals resample; pass "
                'errorbar=("ci", 95), or drop units'
            )
        self.seed = seed_of(seed, function) if method == "ci" else None

    def __call__(
        self,
        sample: np.ndarray,
        weights: np.ndarray | None,
        unit_of: np.ndarray | None,
        members: np.ndarray,
        where: Callable[[], str],
    ) -> tuple[float, float, float]:
        """A group's estimate and interval (NaN ends without one), from its
        values `sample`, which are the rows `members` of the data, with the
        data's weights and each row's unit (its rank)."""
        w = None if weights is None else weights[members]
        ranks = None if unit_of is None else unit_of[members]
        estimator = checking(self.estimator, f"{self.function} estimator", sample, where)
        interval = self.interval
        if interval is None:
            center, low, high = numerics.estimate(sample, estimator, w), math.nan, math.nan
        else:
            method: ErrorMethod | ErrorFunction
            if callable(interval):
                given = interval

                def ends(values: np.ndarray) -> tuple[float, float]:
                    return checked_ends(given(values), f"{self.function} errorbar", where())

                method, level = ends, 0.0
            else:
                method, level = interval

            def compute() -> tuple[float, float, float]:
                return numerics.interval(
                    sample,
                    estimator,
                    method,
                    level,
                    self.n_boot,
                    self.seed or 0,
                    weights=w,
                    units=None if ranks is None else numerics.units_of(ranks),
                )

            if method == "ci" and not callable(self.estimator):
                parts = ["interval", sample, w, ranks, self.estimator, level, self.n_boot]
                center, low, high = reused([*parts, self.seed], compute)
            else:
                center, low, high = compute()
        return center, low, high

    def of(self, value: str) -> str:
        """What the estimates are, in words: "the mean of tip"."""
        estimator = self.estimator
        name = estimator if isinstance(estimator, str) else function_name(estimator, "estimate")
        weighted = f" weighted by {self.weight}" if self.weight else ""
        return f"the {name} of {value}{weighted}"

    def describe_interval(self) -> str:
        interval = self.interval
        assert interval is not None
        if callable(interval):
            return describe_interval(interval, 0, self.n_boot, self.seed)
        return describe_interval(interval[0], interval[1], self.n_boot, self.seed, self.units)


class _CategoryEstimates:
    """barplot's and pointplot's table: per facet panel, series, and
    category, the estimate of the values, its interval, and the count."""

    def __init__(
        self,
        function: str,
        data: Any,
        x: str,
        y: str,
        series: str | None,
        order: Sequence[Any] | None,
        series_order: Sequence[Any] | None,
        orient: Orient | None,
        aggregation: _Aggregation,
        options: Mapping[str, Any],
        marks: MarkOptions,
    ) -> None:
        check_choice(orient, f"{function} orient", ("v", "h", "x", "y", None))
        facet_row, facet_column = facets(options, function)
        source = Source(data)
        horizontal, category, value, vc = category_axes(source, x, y, series, orient, function)
        self.horizontal = horizontal
        self.category, self.value = category, value
        self.series = series
        self.facet_row, self.facet_column = facet_row, facet_column
        self.aggregation = aggregation
        variables = variables_of(
            source, function, facet_row, facet_column, series, series_order, axes=[category, value]
        )
        cats = levels(source.column(category, function), order, role=f"{function} order")
        taken = [category, value, *variables]
        weight_values = weight_column(source, aggregation.weight, function, taken)
        ranked = unit_ranks(source, aggregation.units, function, [*taken, aggregation.weight])
        rows = complete(
            len(vc),
            vc,
            weight_values,
            None if ranked is None else ranked[1],
            levels_of=[*variables.values(), cats],
        )
        weights = weights_of(weight_values, rows, aggregation.weight, function)
        self.rows = rows
        self.dropped = len(vc) - len(rows)
        names = [*variables]
        outputs = Outputs(source, marks, {x, y, *variables})
        self.low, self.high, count = outputs.named("low", "high", "n")
        grouping = group([*variables.values(), cats], rows)
        v = values(vc)
        keys, codes, centers, lows, highs, counts = [], [], [], [], [], []
        for key, members in grouping:

            def where(key: tuple[int, ...] = key) -> str:
                return f"{category} {cats.labels[key[-1]]!r}"

            center, lo, hi = aggregation(
                v[members], weights, None if ranked is None else ranked[0], members, where
            )
            keys.append(key[:-1])
            codes.append(key[-1])
            centers.append(center)
            lows.append(lo)
            highs.append(hi)
            counts.append(len(members))
        table = keyed_table(variables, keys)
        table[category] = category_column(codes, cats.labels)
        table[value] = number_column(centers)
        if aggregation.interval is not None:
            table[self.low] = number_column(lows)
            table[self.high] = number_column(highs)
        table[count] = number_column(counts)
        self.variables = variables
        self.categories = cats
        self._outputs, self._grouping = outputs, grouping
        carry(table, self._carried(table))
        self.table = table
        # Whether lines join the estimates (pointplot's), which descriptions say.
        self.joined_lines = False
        self._estimates = (keys, codes)
        self._roles = [x, y, aggregation.weight, aggregation.units, *names]
        self._ordered = order is not None or series_order is not None

    def _carried(self, table: Mapping[str, Column]) -> dict[str, Column]:
        """The columns the mark options read beside the estimates', at the
        rows of `table` (of categories within groups of facet panel and
        series)."""
        names = [*self.variables, self.category]
        keys = keys_of(
            {**self.variables, self.category: self.categories}, table, len(table[self.value])
        )
        shape = "bar" if self._outputs.options.function == "barplot" else "point"
        return self._outputs.per_group(
            self._grouping,
            names,
            keys,
            drawn=shape,
            instead=f"split the {shape}s by it with series, or precompute one value per {shape}",
        )

    @property
    def interval(self) -> tuple[ErrorMethod, float] | ErrorFunction | None:
        return self.aggregation.interval

    def series_labels(self) -> Sequence[str]:
        """The series' levels as the table's column numbers them (a
        category column's every one, used or not), or one name without series."""
        if self.series is None:
            return (self.value,)
        found = self.variables[self.series]
        return found.labels if found.dictionary is None else found.dictionary

    def joined(self, scope: str | None) -> dict[str, Column]:
        """The estimates with a row for every category of each group (facet
        panel and series) that its panel's category axis holds, missing where
        the group has no estimate, so a line through them breaks there, as
        Seaborn's do. A shared axis holds every category; with the axis'
        ``scope`` "panel", "row", or "column", one holds the categories with an
        estimate in the panels sharing it, so padding adds none to it."""
        keys, codes = self._estimates
        groups = list(dict.fromkeys(tuple(key) for key in keys))
        names = list(self.variables)
        sharing = sharing_fields(scope, self.facet_row, self.facet_column)
        at = [names.index(name) for name in sharing]

        def axis_of(key: tuple[int, ...]) -> tuple[int, ...]:
            return tuple(key[i] for i in at)

        held: dict[tuple[int, ...], set[int]] = {}
        for key, code in zip(keys, codes, strict=True):
            held.setdefault(axis_of(tuple(key)), set()).add(code)
        every = range(len(self.categories))
        padded = [
            (group, code)
            for group in groups
            for code in (sorted(held[axis_of(group)]) if at else every)
        ]
        table = keyed_table(self.variables, [group for group, _ in padded])
        table[self.category] = category_column([code for _, code in padded], self.categories.labels)
        # Every other column of the estimates, reindexed: at each estimate's
        # row, and missing where a category was padded.
        index = {
            (tuple(key), code): i for i, (key, code) in enumerate(zip(keys, codes, strict=True))
        }
        rows = np.array([index.get(row, -1) for row in padded], dtype=np.int64)
        for name, column in self.table.items():
            if name not in table:
                missing = np.nan if column.values.dtype.kind == "f" else -1
                values = np.append(column.values, np.array([missing], column.values.dtype))
                table[name] = Column(column.kind, values[rows], column.dictionary)
        return table

    def of_series(self, table: dict[str, Column], levels: Sequence[int]) -> dict[str, Column]:
        """The rows of `table` of the given series levels (every row without series)."""
        if self.series is None:
            return table
        return subset(table, np.isin(table[self.series].values, levels))

    def error_bars(self, chart: Chart, *, dodge: bool, stroke: str | None = None) -> None:
        """Adds the intervals, if any, on the categories."""
        if self.interval is None:
            return
        style: dict[str, Any] = {
            "series": self.series,
            "dodge": dodge,
            "stroke": stroke,
            "label": None if self.series else column_name(chart, self.value),
        }
        if self.horizontal:
            chart.errorbar(y=self.category, x1=self.low, x2=self.high, **style)
        else:
            chart.errorbar(x=self.category, y1=self.low, y2=self.high, **style)

    def sentence(self, shapes: str) -> str:
        text = f"{shapes} show {self.aggregation.of(self.value)} for each {self.category}"
        text += by(self.series)
        if self.joined_lines:
            text += ", joined by lines"
        if self.interval is not None:
            text += "; error bars show " + self.aggregation.describe_interval()
        return text + "." + dropped_sentence(self.dropped, self._roles, self._ordered)

    def statistics(self, function: str) -> Statistics:
        return Statistics(
            function,
            self.sentence("Bars" if function == "barplot" else "Points"),
            {"estimates": readable(self.table)},
            self.aggregation.seed,
            self.dropped,
        )
