"""Distributions per category: stripplot, swarmplot, boxplot, and violinplot."""

from __future__ import annotations

import math
import warnings
from collections.abc import Mapping, Sequence
from typing import Any, Literal, Unpack

import numpy as np

from .._chart import Chart
from .._data import Column
from .._encoding import Encodings
from .._errors import ChartError, is_integer, is_number
from .._marks.distributions import Bandwidth
from .._marks.series import _POINT_CHANNELS, Jitter
from . import _numerics as numerics
from . import _swarm
from ._common import (
    ExpressOptions,
    Source,
    Statistics,
    by,
    category_column,
    check_axes_differ,
    check_choice,
    column_name,
    complete,
    dodged,
    dropped_sentence,
    express,
    facets,
    fresh,
    group,
    levels,
    make_chart,
    number_column,
    readable,
    record,
    rows_table,
    seed_of,
    sharing_fields,
    shown,
    values,
    variables_of,
)
from ._distributions import _check_kernel
from ._forward import MarkOptions, Outputs, carry, mark_options
from ._numerics import BandwidthMethod

Orient = Literal["v", "h", "x", "y"]
Whiskers = Literal["tukey", "range"] | float
DensityNorm = Literal["area", "count", "width"]


@express
def stripplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    jitter: bool | float | Jitter = True,
    dodge: bool = False,
    seed: int | None = 0,
    radius: float | None = None,
    item_key: str | None = None,
    z_index: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    A point per value in each category, spread across the category by
    ``jitter``, as ``Chart.point`` spreads them: the fraction (0 to 1) of
    the category's band the points spread across, or with ``dodge`` of
    their series' slot in it. ``True`` is 0.5, a number that width, and
    ``False`` or 0 no spread; an ``hg.Jitter`` is taken as it is, seed and
    all. Points keep their places as the chart redraws: each is moved by a
    hash of its row and the seed (``seed``, 0 as the point mark's; None
    draws one and records it), not by a random draw. ``radius`` is the
    points' radius in pixels. ``z_index``, ``encode``, and ``item_key`` (the
    column naming each point) go to the points, as ``Chart.point`` takes
    them, reading any column of the data.
    """
    spread = _jitter(jitter, seed)
    marks = mark_options(
        "stripplot", z_index=z_index, encode=encode, channels=_POINT_CHANNELS, item_key=item_key
    )
    layout = _Categories(
        data, x, y, series, order, series_order, orient, options, "stripplot", marks
    )
    sentence = f"Points show each {layout.value} for each {layout.category}{by(series)}"
    if spread is not None:
        sentence += (
            f", jittered across {spread.width:.0%} of each "
            + ("series' slot in the category" if dodge and series else "category")
            + f" by a hash of their rows (seed {spread.seed})"
        )
    sentence += "." + dropped_sentence(layout.dropped, layout.roles, layout.ordered)
    chart = make_chart(
        layout.table, options, sentence=sentence, palette=palette, x_label=x, y_label=y
    )
    chart.point(
        *layout.xy,
        series=series,
        dodge=dodge and series is not None,
        jitter=spread,
        radius=radius,
        label=None if series else column_name(chart, layout.value),
        **marks.primary(),
    )
    used_seed = spread.seed if spread is not None else None
    return record(
        chart,
        Statistics(
            "stripplot", sentence, {"values": readable(layout.table)}, used_seed, layout.dropped
        ),
    )


@express
def swarmplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    dodge: bool = False,
    radius: float = 2.5,
    warn_thresh: float = 0.05,
    item_key: str | None = None,
    z_index: float | None = None,
    encode: Encodings | Mapping[str, Any] | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    A point per value in each category, packed across the category
    without overlap in order of value, as ``Chart.point(swarm=True)`` packs
    them (a beeswarm); with ``dodge``, each series in its share of the
    category. Points that do not fit stand at the category's edges. The
    browser lays the swarms out at the size it draws them; Python lays them
    out at the chart's ``width`` and ``height`` (or 640 by 320 pixels) and,
    as Seaborn does, warns when more than ``warn_thresh`` of a category's
    points (0.05) cannot be placed. ``radius`` is the points' radius in
    pixels. ``z_index``, ``encode``, and ``item_key`` (the column naming each
    point) go to the points, as ``Chart.point`` takes them, reading any
    column of the data.
    """
    if not (is_number(radius) and math.isfinite(radius) and radius > 0):
        raise ChartError(
            f"swarmplot radius: expected a positive number of pixels; received {shown(radius)}"
        )
    if isinstance(warn_thresh, bool) or not (is_number(warn_thresh) and 0 <= warn_thresh <= 1):
        raise ChartError(
            f"swarmplot warn_thresh: expected a share from 0 to 1; received {shown(warn_thresh)}"
        )
    marks = mark_options(
        "swarmplot", z_index=z_index, encode=encode, channels=_POINT_CHANNELS, item_key=item_key
    )
    layout = _Categories(
        data, x, y, series, order, series_order, orient, options, "swarmplot", marks
    )
    spread = dodge and series is not None
    sentence = (
        f"Points show each {layout.value} for each {layout.category}{by(series)}, "
        + ("each series side by side, " if spread else "")
        + "packed without overlap in order of value"
        + "."
        + dropped_sentence(layout.dropped, layout.roles, layout.ordered)
    )
    chart = make_chart(
        layout.table, options, sentence=sentence, palette=palette, x_label=x, y_label=y
    )
    chart.point(
        *layout.xy,
        series=series,
        dodge=spread,
        swarm=True,
        radius=float(radius),
        label=None if series else column_name(chart, layout.value),
        **marks.primary(),
    )
    _warn_unplaced(layout, options, series, spread, float(radius), float(warn_thresh))
    return record(
        chart,
        Statistics("swarmplot", sentence, {"values": readable(layout.table)}, None, layout.dropped),
    )


def _warn_unplaced(
    layout: _Categories,
    options: Mapping[str, Any],
    series: str | None,
    dodge: bool,
    radius: float,
    threshold: float,
) -> None:
    """Warns, as Seaborn does, of each swarm more than ``threshold`` of whose
    points cannot be placed, laid out as the core would at the chart's size,
    on the value axis its options make (``type``, ``domain``, ``nice``,
    ``ticks``, ``zero``), in bands as many as its panel's band axis holds,
    and with panels sharing axes as the axes' scopes say."""
    facet_row, facet_column = options.get("facet_row"), options.get("facet_column")
    panels = [name for name in (facet_row, facet_column) if name is not None]
    sizes = {name: len(np.unique(layout.variables[name].codes[layout.rows])) for name in panels}
    rows = sizes.get(facet_row, 1) if facet_row else 1
    columns = sizes.get(facet_column, 1) if facet_column else 1
    axis = options.get("x_axis" if layout.horizontal else "y_axis")

    def setting(name: str) -> Any:
        return axis.get(name) if isinstance(axis, Mapping) else getattr(axis, name, None)

    log = setting("type") == "log"
    # Log axes draw only positive values.
    drawn = layout.rows[layout.values[layout.rows] > 0] if log else layout.rows
    values = layout.values[drawn]
    if len(values) == 0:
        return
    low, high = float(values.min()), float(values.max())
    label = max((len(f"{v:.3g}") for v in (low, high)), default=1)
    width, height = _swarm.plot_size(
        float(options.get("width") or 640),
        float(options.get("height") or 320),
        legend=series is not None,
        title=bool(options.get("title")),
        rows=rows,
        columns=columns,
        label_width=7 * label,
    )
    along, across = (height, width) if layout.horizontal else (width, height)
    names = [*panels, *([series] if dodge and series else [])]
    variables = [layout.variables[name] for name in names] + [layout.categories]
    keys: list[tuple[int, ...]] = []
    groups: list[np.ndarray] = []
    for key, members in group(variables, drawn):
        keys.append(key)
        groups.append(np.log10(layout.values[members]) if log else layout.values[members])

    def sharing(scope: str | None) -> list[int]:
        """Where in a swarm's key the panel fields an axis is shared by are."""
        return [panels.index(name) for name in sharing_fields(scope, facet_row, facet_column)]

    def scope_of(axis: str) -> str | None:
        given = options.get(axis)
        return given.get("scope") if isinstance(given, Mapping) else getattr(given, "scope", None)

    # Panels sharing a value axis share its domain.
    value_shared = sharing(scope_of("x_axis" if layout.horizontal else "y_axis"))
    extents: dict[tuple[int, ...], tuple[float, float]] = {}
    for key, part in zip(keys, groups, strict=True):
        scope = tuple(key[i] for i in value_shared)
        lo, hi = extents.get(scope, (math.inf, -math.inf))
        extents[scope] = (min(lo, float(part.min())), max(hi, float(part.max())))
    # A band axis holds the categories of the rows of the panels sharing it,
    # drawn or not (log axes leave out values, not their categories).
    band_fields = sharing_fields(
        scope_of("y_axis" if layout.horizontal else "x_axis"), facet_row, facet_column
    )
    band_shared = [panels.index(name) for name in band_fields]
    held: dict[tuple[int, ...], set[int]] = {}
    roster = [*(layout.variables[name] for name in band_fields), layout.categories]
    for key, _ in group(roster, layout.rows):
        held.setdefault(tuple(key[:-1]), set()).add(key[-1])
    bands = [len(held[tuple(key[i] for i in band_shared)]) for key in keys]
    domains = {
        scope: _swarm.value_domain(
            10**lo if log else lo,
            10**hi if log else hi,
            across=across,
            radius=radius,
            log=log,
            fixed=setting("domain"),
            rounded=setting("nice") is not False,
            ticks=setting("ticks"),
            zero=setting("zero") is True,
        )
        for scope, (lo, hi) in extents.items()
    }
    shares = _swarm.unplaced(
        groups,
        [domains[tuple(key[i] for i in value_shared)] for key in keys],
        bands,
        # Dodged series share each band: those of the chart's rows, drawn or not.
        slots=len(np.unique(layout.variables[series].codes[layout.rows]))
        if dodge and series
        else 1,
        radius=radius,
        along=along,
        across=across,
    )
    size = f"{float(options.get('width') or 640):g} by {float(options.get('height') or 320):g}"
    for key, share in zip(keys, shares, strict=True):
        if share <= threshold:
            continue
        where = ", ".join(f"{name} {variables[i].labels[key[i]]!r}" for i, name in enumerate(names))
        place = f"{layout.category} {layout.categories.labels[key[-1]]!r}" + (
            f" ({where})" if where else ""
        )
        warnings.warn(
            f"swarmplot: {share:.1%} of the points of {place} cannot be placed at "
            f"{size} pixels; you may want to decrease the size of the markers (radius) "
            "or use stripplot",
            UserWarning,
            stacklevel=3,
        )


def _jitter(jitter: bool | float | Jitter, seed: int | None) -> Jitter | None:
    """``stripplot``'s ``jitter`` as the point mark's, None for no spread: a
    width takes ``seed`` (or one drawn now), a ``Jitter`` its own."""
    if isinstance(jitter, Jitter):
        if seed != 0:
            raise ChartError(
                "stripplot seed: the Jitter given as jitter has its own seed; "
                "give the seed in one place"
            )
        width: Any = jitter.width
    else:
        width = 0.5 if jitter is True else 0 if jitter is False else jitter
    if isinstance(width, bool) or not (
        is_number(width) and math.isfinite(width) and 0 <= float(width) <= 1
    ):
        raise ChartError(
            "stripplot jitter: expected True, False, a width from 0 to 1, or an hg.Jitter; "
            f"received {shown(jitter)}"
        )
    if width == 0:
        return None
    if isinstance(jitter, Jitter):
        return jitter
    return Jitter(width=float(width), seed=seed_of(seed, "stripplot"))


@express
def boxplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    whiskers: Whiskers = "tukey",
    notch: bool = False,
    outliers: bool = True,
    dodge: bool | Literal["auto"] = "auto",
    filled: bool = True,
    z_index: float | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    Box plots of a number column per category (and ``series``, side by
    side): boxes from the lower to the upper quartile (NumPy's linear
    quantiles) with the median, and whiskers to the most extreme values
    within 1.5 interquartile ranges of the box (``whiskers="tukey"``), within
    another multiple of it (``whiskers=2``), or over the whole range
    (``"range"``), as the box plot mark draws them. Values beyond the
    whiskers are points unless ``outliers=False``. ``notch`` draws
    1.57 IQR / sqrt(n) notches. ``dodge`` and ``filled`` place and fill
    the boxes as for ``violinplot``. ``z_index`` goes to the boxes, as
    ``Chart.boxplot`` takes it."""
    marks = mark_options("boxplot", z_index=z_index)
    reach = _whisker_reach(whiskers)
    for name, flag in (("outliers", outliers), ("filled", filled)):
        if not isinstance(flag, bool):
            raise ChartError(f"boxplot {name}: expected True or False; received {shown(flag)}")
    layout = _Categories(data, x, y, series, order, series_order, orient, options, "boxplot")
    apart = layout.dodged(dodge, "boxplot")
    boxes, _ = _box_statistics(layout, reach)
    within = "the whole range" if math.isinf(reach) else f"{reach:g} IQR of the box"
    sentence = (
        f"Boxes show the quartiles and median of {layout.value} for each "
        f"{layout.category}{by(series)}; "
        f"whiskers reach the most extreme values within {within}"
        + (", and points beyond them" if outliers and not math.isinf(reach) else "")
        + (", with notches of 1.57 IQR / sqrt(n)" if notch else "")
        + "."
        + dropped_sentence(layout.dropped, layout.roles, layout.ordered)
    )
    chart = make_chart(
        layout.table, options, sentence=sentence, palette=palette, x_label=x, y_label=y
    )
    chart.boxplot(
        *layout.xy,
        series=series,
        dodge=None if apart or series is None else False,
        whiskers=None if whiskers == "tukey" else whiskers,
        notch=notch or None,
        outliers=None if outliers else False,
        fill_opacity=None if filled else 0,
        label=None if series else column_name(chart, layout.value),
        z_index=marks.z_index,
    )
    return record(
        chart, Statistics("boxplot", sentence, {"boxes": readable(boxes)}, None, layout.dropped)
    )


@express
def boxenplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    depth: numerics.Depth = "tukey",
    outlier_proportion: float = 0.007,
    trust_alpha: float = 0.05,
    width_method: Literal["exponential", "linear", "area"] = "exponential",
    outliers: bool = True,
    dodge: bool | Literal["auto"] = "auto",
    filled: bool = True,
    z_index: float | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    Letter-value ("boxen") plots of a number column per category (and
    ``series``, side by side), as herceg's boxen mark draws them: nested
    boxes between each group's letter values (quartiles, eighths,
    sixteenths, ... out from the median), each level narrower and lighter
    than the one inside it, with the values beyond the outermost boxes as
    points unless ``outliers=False``. ``depth`` is Seaborn's ``k_depth``:
    "tukey" leaves 5 to 8 values in each tail, "proportion" about
    ``outlier_proportion`` of them, "trustworthy" stops where a letter
    value's confidence interval at ``trust_alpha`` would overlap the next,
    "full" reaches every value, or a number of levels. ``width_method``
    narrows levels by half ("exponential"), by equal steps ("linear"), or
    to their share of values over their height ("area"). ``dodge`` and
    ``filled`` place and fill the boxes as for ``violinplot``. ``z_index``
    goes to the boxes, as ``Chart.boxen`` takes it."""
    marks = mark_options("boxenplot", z_index=z_index)
    check_choice(width_method, "boxenplot width_method", ("exponential", "linear", "area"))
    if depth not in ("tukey", "proportion", "trustworthy", "full") and not (
        is_integer(depth) and not isinstance(depth, bool) and depth >= 1
    ):
        raise ChartError(
            'boxenplot depth: expected "tukey", "proportion", "trustworthy", "full", or a '
            f"whole number of levels from 1; received {shown(depth)}"
        )
    if is_integer(depth):
        depth = int(depth)
    for name, value in (("outlier_proportion", outlier_proportion), ("trust_alpha", trust_alpha)):
        if isinstance(value, bool) or not (is_number(value) and 0 < value < 1):
            raise ChartError(
                f"boxenplot {name}: expected a number between 0 and 1; received {shown(value)}"
            )
    for name, flag in (("outliers", outliers), ("filled", filled)):
        if not isinstance(flag, bool):
            raise ChartError(f"boxenplot {name}: expected True or False; received {shown(flag)}")
    layout = _Categories(data, x, y, series, order, series_order, orient, options, "boxenplot")
    apart = layout.dodged(dodge, "boxenplot")
    letters = _letter_statistics(layout, depth, float(outlier_proportion), float(trust_alpha))
    rule = (
        f"{depth} levels"
        if not isinstance(depth, str)
        else {
            "tukey": "Tukey's depth rule",
            "proportion": f"levels leaving about {outlier_proportion:g} of the values beyond them",
            "trustworthy": f"trustworthy levels at alpha {trust_alpha:g}",
            "full": "levels reaching every value",
        }[depth]
    )
    sentence = (
        f"Boxes show the letter values of {layout.value} for each {layout.category}{by(series)}, "
        f"out from the median ({rule}, widths {width_method})"
        + (", and points beyond them" if outliers and depth != "full" else "")
        + "."
        + dropped_sentence(layout.dropped, layout.roles, layout.ordered)
    )
    chart = make_chart(
        layout.table, options, sentence=sentence, palette=palette, x_label=x, y_label=y
    )
    chart.boxen(
        *layout.xy,
        series=series,
        dodge=None if apart or series is None else False,
        fill_opacity=None if filled else 0,
        depth=None if depth == "tukey" else depth,
        outlier_proportion=None if outlier_proportion == 0.007 else outlier_proportion,
        trust_alpha=None if trust_alpha == 0.05 else trust_alpha,
        width_method=None if width_method == "exponential" else width_method,
        outliers=None if outliers else False,
        label=None if series else column_name(chart, layout.value),
        z_index=marks.z_index,
    )
    return record(chart, Statistics("boxenplot", sentence, letters, None, layout.dropped))


def _letter_statistics(
    layout: _Categories, depth: numerics.Depth, proportion: float, alpha: float
) -> dict[str, Mapping[str, np.ndarray]]:
    """Each group's letter values, as the boxen mark computes them: a table
    of boxes (``level`` 1 the quartiles' box, up to the group's levels out)
    and one of groups (median, values, levels, and outliers)."""
    variables = [*layout.variables.values(), layout.categories]
    columns = [*layout.variables, layout.category]
    taken = {*columns, layout.value}
    level_name, low, high, median, n, levels_name, beyond = fresh(
        ["level", "low", "high", "median", "n", "levels", "outliers"], taken
    )
    box_keys: list[tuple[int, ...]] = []
    group_keys: list[tuple[int, ...]] = []
    box: dict[str, list[float]] = {level_name: [], low: [], high: []}
    groups: dict[str, list[float]] = {median: [], n: [], levels_name: [], beyond: []}
    for key, members in group(variables, layout.rows):
        sample = np.sort(layout.values[members])
        k = numerics.letter_depth(len(sample), depth, proportion, alpha)
        values = numerics.letter_values(sample, k, depth == "full")
        for i in range(2 * k - 1):
            box_keys.append(key)
            box[level_name].append(float(k - min(i, 2 * k - 2 - i)))
            box[low].append(float(values[i]))
            box[high].append(float(values[i + 1]))
        group_keys.append(key)
        groups[median].append(float(np.percentile(sample, 50)))
        groups[n].append(float(len(sample)))
        groups[levels_name].append(float(k))
        groups[beyond].append(
            float(np.count_nonzero((sample < values.min()) | (sample > values.max())))
        )

    def table_of(keys: list[tuple[int, ...]], stats: dict[str, list[float]]) -> dict[str, Column]:
        out: dict[str, Column] = {
            name: variable.column([k[i] for k in keys])
            for i, (name, variable) in enumerate(zip(columns, variables, strict=True))
        }
        for name, column in stats.items():
            out[name] = number_column(column)
        return out

    return {
        "boxes": readable(table_of(box_keys, box)),
        "groups": readable(table_of(group_keys, groups)),
    }


def _whisker_reach(whiskers: Whiskers) -> float:
    """The IQR multiple whiskers reach: 1.5 for "tukey", infinity for "range"."""
    if whiskers == "tukey":
        return 1.5
    if whiskers == "range":
        return math.inf
    if (
        isinstance(whiskers, bool)
        or not is_number(whiskers)
        or not (math.isfinite(whiskers) and whiskers >= 0)
    ):
        raise ChartError(
            'boxplot whiskers: expected "tukey", "range", or a finite nonnegative IQR multiple; '
            f"received {shown(whiskers)}"
        )
    return float(whiskers)


@express
def violinplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    order: Sequence[Any] | None = None,
    series_order: Sequence[Any] | None = None,
    orient: Orient | None = None,
    bw_method: BandwidthMethod = "scott",
    bw_adjust: float = 1.0,
    cut: float = 2,
    grid_size: int = 100,
    density_norm: DensityNorm = "area",
    common_norm: bool = False,
    split: bool = False,
    inner: Literal["box", "quartiles", "none"] = "box",
    dodge: bool | Literal["auto"] = "auto",
    filled: bool = True,
    z_index: float | None = None,
    palette: Sequence[str] | None = None,
    **options: Unpack[ExpressOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    Violins of a number column per category (and ``series``, side by
    side): each the Gaussian kernel density of its values, mirrored, as
    herceg's violin mark draws them. Densities are Seaborn's: each
    violin's kernel deviation is its values' standard deviation times
    ``bw_method``'s factor (Scott's rule n^(-1/5) by default,
    ``"silverman"``, or a number) times ``bw_adjust``, evaluated at
    ``grid_size`` points (2 to 512) from ``cut`` deviations below the
    lowest value to as far above the highest. ``density_norm`` compares
    violins' widths: ``"area"``, on one density scale, so each has the same
    area; ``"count"``, each as wide as its share of the largest count;
    ``"width"``, each as wide at its densest; among each series' violins
    in a facet panel, or with ``common_norm=True`` among all of them.
    ``hx.statistics(chart)`` records the densities, computed in NumPy as
    SciPy's ``gaussian_kde``, and the widths they are drawn at; the
    browser draws them by linear binning, within a percent of the peak.

    ``inner`` draws a box of the quartiles inside (``"box"``), dashed
    quartile lines and the median (``"quartiles"``), or nothing
    (``"none"``); ``split=True`` draws a ``series`` of two levels as the
    two halves of one violin, sharing the category's center. Series stand
    side by side, or with ``dodge=False`` overlap in the middle of the
    category; ``"auto"`` (the default, Seaborn's) dodges where some
    category holds two series or more. ``filled=False`` draws the violins'
    outlines only. ``z_index`` goes to the violins, as ``Chart.violin``
    takes it."""
    marks = mark_options("violinplot", z_index=z_index)
    for name, flag in (("split", split), ("common_norm", common_norm), ("filled", filled)):
        if not isinstance(flag, bool):
            raise ChartError(f"violinplot {name}: expected True or False; received {shown(flag)}")
    check_choice(inner, "violinplot inner", ("box", "quartiles", "none"))
    check_choice(density_norm, "violinplot density_norm", ("area", "count", "width"))
    _check_kernel(bw_method, bw_adjust, cut, grid_size, (None, None), "violinplot")
    if grid_size > 512:
        raise ChartError(
            f"violinplot grid_size: expected a whole number from 2 to 512; received {grid_size}"
        )
    layout = _Categories(data, x, y, series, order, series_order, orient, options, "violinplot")
    apart = layout.dodged(dodge, "violinplot")
    if split:
        if series is None:
            raise ChartError(
                "violinplot split: needs a series of at most two levels to draw as the halves; "
                "give series"
            )
        count = len(np.unique(layout.variables[series].codes[layout.rows]))
        if count > 2:
            raise ChartError(
                f"violinplot split: needs a series of at most two levels; {series!r} has "
                f"{count}, so pass split=False or a series_order of two"
            )
    rule = (
        "Scott's rule"
        if bw_method == "scott"
        else "Silverman's rule"
        if bw_method == "silverman"
        else f"factor {bw_method:g}"
    ) + (f" × {bw_adjust:g}" if bw_adjust != 1 else "")
    scaled = {
        "area": "on one density scale",
        "count": "as wide as their share of the largest count",
        "width": "each as wide at its densest",
    }[density_norm] + (" across every violin" if common_norm else "")
    inside = {
        "box": ", with a box of the quartiles inside",
        "quartiles": ", with dashed quartile lines and the median inside",
        "none": "",
    }[inner]
    sentence = (
        f"Violins show the Gaussian kernel density ({rule}, {grid_size} points, cut {cut:g}) "
        f"of {layout.value} for each {layout.category}{by(series)}, {scaled}"
        + (f", each level of {series} on one side" if split else "")
        + inside
        + "."
        + dropped_sentence(layout.dropped, layout.roles, layout.ordered)
    )
    chart = make_chart(
        layout.table, options, sentence=sentence, palette=palette, x_label=x, y_label=y
    )
    chart.violin(
        *layout.xy,
        series=series,
        # Split halves share the category's center whatever dodge says.
        dodge=None if apart or split or series is None else False,
        bandwidth=Bandwidth(bw_method, adjust=bw_adjust),
        cut=cut,
        grid_size=grid_size,
        density_norm=density_norm,
        common_norm=common_norm or None,
        split=split or None,
        inner=None if inner == "box" else inner,
        fill_opacity=None if filled else 0,
        label=None if series else column_name(chart, layout.value),
        z_index=marks.z_index,
    )
    boxes, _ = _box_statistics(layout, 1.5)
    densities = _violin_densities(
        layout, bw_method, bw_adjust, cut, grid_size, density_norm, common_norm
    )
    return record(
        chart,
        Statistics(
            "violinplot",
            sentence,
            {"quartiles": readable(boxes), "densities": readable(densities)},
            None,
            layout.dropped,
        ),
    )


def _violin_densities(
    layout: _Categories,
    bw_method: BandwidthMethod,
    bw_adjust: float,
    cut: float,
    grid_size: int,
    density_norm: DensityNorm,
    common_norm: bool,
) -> dict[str, Column]:
    """Each violin's density as Seaborn computes it (SciPy's gaussian_kde on
    its own grid), and the share of its half width it is drawn at: by
    ``density_norm``, among the violins of each series of each facet panel,
    or with ``common_norm`` among all. Violins whose values do not vary have
    none."""
    variables = [*layout.variables.values(), layout.categories]
    columns = [*layout.variables, layout.category]
    taken = {*columns, layout.value}
    density_name, width_name, bandwidth_name = fresh(["density", "width", "bandwidth"], taken)
    found: list[tuple[tuple[int, ...], int, float, np.ndarray, np.ndarray]] = []
    for key, members in group(variables, layout.rows):
        sample = layout.values[members]
        if len(sample) < 2 or not np.ptp(sample) > 0:
            found.append((key, len(sample), math.nan, np.empty(0), np.empty(0)))
            continue
        covariance = numerics.kernel_covariance(sample, None, bw_method, bw_adjust)
        deviation = math.sqrt(float(covariance[0, 0]))
        grid = numerics.support(sample, deviation, cut, (None, None), grid_size)
        found.append(
            (key, len(sample), deviation, grid, numerics.density(sample, None, deviation, grid))
        )
    # The largest peak and count of the violins each is compared with.
    peaks: dict[tuple[int, ...], float] = {}
    counts: dict[tuple[int, ...], int] = {}
    for key, n, _, _, density in found:
        compared = () if common_norm else key[:-1]
        peaks[compared] = max(peaks.get(compared, 0.0), float(density.max(initial=0)))
        counts[compared] = max(counts.get(compared, 0), n)
    keys: list[tuple[int, ...]] = []
    out: dict[str, list[np.ndarray]] = {
        "value": [],
        density_name: [],
        width_name: [],
        bandwidth_name: [],
    }
    for key, n, deviation, grid, density in found:
        if not len(grid):
            continue
        compared = () if common_norm else key[:-1]
        peak = float(density.max())
        full = (
            peaks[compared]
            if density_norm == "area"
            else peak * counts[compared] / n
            if density_norm == "count"
            else peak
        )
        keys.extend([key] * len(grid))
        out["value"].append(grid)
        out[density_name].append(density)
        out[width_name].append(density / full)
        out[bandwidth_name].append(np.full(len(grid), deviation))
    table: dict[str, Column] = {
        name: variable.column([k[i] for k in keys])
        for i, (name, variable) in enumerate(zip(columns, variables, strict=True))
    }
    table[layout.value] = number_column(np.concatenate(out["value"]) if keys else [])
    for name in (density_name, width_name, bandwidth_name):
        table[name] = number_column(np.concatenate(out[name]) if keys else [])
    return table


# Shared --------------------------------------------------------------------------


class _Categories:
    """A category column and a number column, as strip, box, and violin plots
    read them: which is which, the levels in order, and a table of the
    complete rows with categories in that order."""

    def __init__(
        self,
        data: Any,
        x: str,
        y: str,
        series: str | None,
        order: Sequence[Any] | None,
        series_order: Sequence[Any] | None,
        orient: Orient | None,
        options: Mapping[str, Any],
        function: str,
        marks: MarkOptions | None = None,
    ) -> None:
        check_choice(orient, f"{function} orient", ("v", "h", "x", "y", None))
        check_axes_differ(x, y, function)
        facet_row, facet_column = facets(options, function)
        source = Source(data)
        xc, yc = source.column(x, f"{function} x"), source.column(y, f"{function} y")
        horizontal = orient in ("h", "y") or (
            orient is None and yc.kind == "category" and xc.kind != "category"
        )
        self.horizontal = horizontal
        self.category, self.value = (y, x) if horizontal else (x, y)
        value_column = xc if horizontal else yc
        if value_column.kind != "number":
            axis = "x" if horizontal else "y"
            raise ChartError(
                f"{function} {axis}: column {self.value!r} holds {value_column.kind} values; "
                "expected number"
            )
        if series is not None and series == self.category:
            raise ChartError(
                f"{function} series: column {series!r} is the category axis; "
                "split by another column"
            )
        variables = variables_of(
            source, function, facet_row, facet_column, series, series_order, axes=[x, y]
        )
        categories = levels(source.column(self.category, function), order, role=f"{function} order")
        rows = complete(
            len(value_column), value_column, levels_of=[*variables.values(), categories]
        )
        self.dropped = len(value_column) - len(rows)
        self.values = values(value_column)
        self.rows = rows
        self.variables = variables
        self.categories = categories
        table = rows_table(variables, rows)
        table[self.category] = category_column(categories.codes[rows], categories.labels)
        table[self.value] = number_column(self.values[rows])
        if marks is not None:
            carry(table, Outputs(source, marks, {x, y, *variables}).rows(rows))
        self.table = table
        self.xy = (self.value, self.category) if horizontal else (self.category, self.value)
        self.roles = [x, y, *variables]
        self.ordered = order is not None or series_order is not None
        self.series = series

    def dodged(self, dodge: Any, function: str) -> bool:
        """Whether the series stand side by side (see ``dodged``)."""
        return dodged(dodge, function, self.variables, self.series, self.categories, self.rows)


#: What each box's statistics are called, before names the data takes.
_STATISTICS = ("low", "q1", "median", "q3", "high", "n", "outliers")


def _box_statistics(
    layout: _Categories, multiple: float
) -> tuple[dict[str, Column], dict[str, str]]:
    """Each box's statistics, as the box plot mark computes them from raw
    values (data/quantile.ts `boxStats`): linear quartiles, and whiskers at
    the most extreme values within ``multiple`` IQR of the box (with other than
    the default 1.5, never inside the quartiles). Also the statistics' column
    names, kept apart from the data's."""
    variables = [*layout.variables.values(), layout.categories]
    taken = {*layout.variables, layout.category, layout.value}
    names = dict(zip(_STATISTICS, fresh(_STATISTICS, taken), strict=True))
    keys: list[tuple[int, ...]] = []
    stats: dict[str, list[float]] = {name: [] for name in _STATISTICS}
    for key, members in group(variables, layout.rows):
        sample = np.sort(layout.values[members])
        q1, median, q3 = (float(q) for q in np.percentile(sample, [25, 50, 75]))
        if math.isinf(multiple):
            first, last = 0, len(sample) - 1
        else:
            reach = 0.0 if multiple == 0 else multiple * (q3 - q1)
            first = int(np.searchsorted(sample, q1 - reach, side="left"))
            last = int(np.searchsorted(sample, q3 + reach, side="right")) - 1
        if multiple == 1.5 or math.isinf(multiple):
            low, high = float(sample[first]), float(sample[last])
        else:
            low = min(q1, float(sample[first])) if first < len(sample) else q1
            high = max(q3, float(sample[last])) if last >= 0 else q3
        keys.append(key)
        for name, value in (
            ("low", low),
            ("q1", q1),
            ("median", median),
            ("q3", q3),
            ("high", high),
        ):
            stats[name].append(value)
        stats["n"].append(float(len(sample)))
        stats["outliers"].append(float(first + len(sample) - 1 - last))
    columns = [*layout.variables, layout.category]
    table: dict[str, Column] = {
        name: variable.column([k[i] for k in keys])
        for i, (name, variable) in enumerate(zip(columns, variables, strict=True))
    }
    for name, column in stats.items():
        table[names[name]] = number_column(column)
    return table, names
