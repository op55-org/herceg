"""Arrangements of subplots: pairplot and jointplot."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any, Literal, Unpack

import numpy as np

from .._chart import AxisOptions, Chart, HelperOptions, Panel
from .._colors import hex_color
from .._data import Column, Matrix, _is_missing, listlike
from .._errors import ChartError, is_number, located
from .._layout import GridLayout
from .._style import Look, look_spec
from . import _numerics as numerics
from . import _regression as regression
from ._common import (
    Levels,
    Source,
    Statistics,
    axis_defaults,
    by,
    category_column,
    check_n_boot,
    column_name,
    complete,
    dropped_sentence,
    express,
    fresh,
    level_label,
    make_chart,
    number_column,
    readable,
    record,
    refuse_facets,
    resolved,
    rows_table,
    seed_of,
    shown,
    values,
    variables_of,
)
from ._distributions import bivariate, densities
from ._fits import BandFailures, check_ci, fit_band

#: Pixels per panel of a pairplot by default, and of a jointplot's whole.
_PAIR_PANEL = 150
_JOINT_SIZE = 480


@express
def pairplot(
    data: Any,
    *,
    vars: Sequence[str] | None = None,
    x_vars: Sequence[str] | None = None,
    y_vars: Sequence[str] | None = None,
    series: str | None = None,
    color: str | None = None,
    series_order: Sequence[Any] | None = None,
    palette: Sequence[str] | None = None,
    kind: Literal["scatter", "reg", "kde", "hist"] = "scatter",
    diag_kind: Literal["auto", "hist", "kde"] | None = "auto",
    corner: bool = False,
    selected: Look | Mapping[str, Any] | None = None,
    unselected: Look | Mapping[str, Any] | None = None,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    A grid of subplots: each pair of ``vars`` (by default every number
    column) as a scatter plot, and each variable's distribution on the
    diagonal: a histogram (Seaborn's bins), or kernel densities, each
    series' integrating to 1 as in ``kdeplot``, or nothing with ``None``.
    ``diag_kind="auto"`` draws densities with ``series`` or
    ``kind="kde"``, and histograms otherwise (and with ``kind="hist"``).
    ``x_vars`` and ``y_vars`` pair the grid's columns with its rows in
    place of ``vars``; a variable in both has its distribution where the
    two meet.

    ``kind`` is what the plots off the diagonal draw: ``"scatter"`` points,
    ``"reg"`` points with a linear fit and its 95% bootstrap band (1,000
    resamples, seed 0; see ``regplot``) per series, ``"kde"`` contours of
    the bivariate density at Seaborn's levels (see ``kdeplot``), or
    ``"hist"`` a 2D histogram in Seaborn's bins; ``"kde"`` and ``"hist"``
    draw one distribution, without series.

    The columns of the grid share their x scale; the plots of a row share a
    y range, and the diagonal's histograms and densities have y scales of
    their own. ``corner=True`` leaves out the grid's upper triangle. Rows
    missing a value are left out of the plots that use it. The chart is 150
    pixels per panel unless ``width`` and ``height`` say otherwise.
    ``selected`` and ``unselected`` are the scatter plots' looks
    (``hg.Look``) where a selection holds their points (a brush's rows,
    with ``brush=`` and ``row_selection=``), or does not.
    """
    if diag_kind not in ("auto", "hist", "kde", None):
        raise ChartError(
            'pairplot diag_kind: expected "auto", "hist", "kde", or None; '
            f"received {shown(diag_kind)}"
        )
    if kind not in ("scatter", "reg", "kde", "hist"):
        raise ChartError(
            f'pairplot kind: expected "scatter", "reg", "kde", or "hist"; received {shown(kind)}'
        )
    if series is not None and kind in ("kde", "hist"):
        raise ChartError(
            f'pairplot series: kind="{kind}" draws one distribution per plot; '
            'give kind="scatter" or "reg" for series'
        )
    if vars is not None and (x_vars is not None or y_vars is not None):
        given = "x_vars" if x_vars is not None else "y_vars"
        raise ChartError(
            f"pairplot {given}: vars pairs its columns with each other, as x_vars and y_vars "
            f"both; give vars, or x_vars and y_vars"
        )
    refuse_facets(options, "pairplot", "pairplot lays out panels of its own")
    # Checked as pairplot's own, before its points take them.
    located("selected", lambda: look_spec(selected, "pairplot selected"))
    located("unselected", lambda: look_spec(unselected, "pairplot unselected"))
    source = Source(data)
    if vars is not None:
        x_vars = y_vars = vars
    # Every number column, read only where a list of variables is left out.
    numeric = (
        [
            name
            for name in source.names
            if name != series and source.column(name, "pairplot data").kind == "number"
        ]
        if x_vars is None or y_vars is None
        else []
    )
    x_names: list[str] = list(x_vars) if x_vars is not None else numeric
    y_names = list(y_vars) if y_vars is not None else numeric
    for option, names in (("vars" if vars is not None else "x_vars", x_names), ("y_vars", y_names)):
        if len(names) < 1 or len(set(names)) != len(names):
            raise ChartError(
                f"pairplot {option}: expected distinct number columns to pair; received {names!r}"
            )
    if vars is None and x_vars is None and y_vars is None:
        resolved("vars", x_names)
    else:
        for option, chosen, names in (("x_vars", x_vars, x_names), ("y_vars", y_vars, y_names)):
            if chosen is None:
                resolved(option, names)
    every = list(dict.fromkeys([*x_names, *y_names]))
    columns = {name: source.column(name, "pairplot vars", ("number",)) for name in every}
    variables = variables_of(source, "pairplot", None, None, series, series_order, axes=every)
    kept = complete(len(next(iter(columns.values()))), levels_of=list(variables.values()))
    table: dict[str, Column] = rows_table(variables, kept)
    for name, column in columns.items():
        table[name] = number_column(values(column)[kept])
    diagonal: str | None
    if diag_kind == "auto":
        diagonal = (
            ("hist" if kind == "hist" else "kde")
            if series
            else ("kde" if kind == "kde" else "hist")
        )
    else:
        diagonal = diag_kind
    panels: list[Panel] = []
    marks: list[tuple[str, int, int]] = []
    for i, ylab in enumerate(y_names):
        y_values = values(columns[ylab])[kept]
        finite = y_values[np.isfinite(y_values)]
        y_range = (float(finite.min()), float(finite.max())) if len(finite) else None
        # The row's first plot of two variables names its variable.
        first = next(
            (j for j, xlab in enumerate(x_names) if xlab != ylab and not (corner and j > i)),
            None,
        )
        for j, xlab in enumerate(x_names):
            id = f"{i},{j}"
            if corner and j > i:
                # Left empty; panels of a column share their x settings.
                panels.append(
                    Panel(
                        id,
                        x=AxisOptions(title=xlab, show=False),
                        y=AxisOptions(show=False, grid=False),
                    )
                )
                continue
            if xlab == ylab:
                # A distribution has a count or density scale of its own: no y axis.
                panels.append(
                    Panel(id, title=xlab, x=AxisOptions(title=xlab), y=AxisOptions(show=False))
                )
                if diagonal is not None:
                    marks.append(("diagonal", i, j))
                continue
            # A row's plots share its range; densities reach past it, so take their own.
            y_axis = AxisOptions(
                title=ylab if j == first else None,
                domain=None if kind == "kde" else y_range,
                nice=True,
            )
            panels.append(Panel(id, x=AxisOptions(title=xlab), y=y_axis))
            marks.append((kind, i, j))
    settings: dict[str, Any] = dict(options)
    settings.setdefault("width", _PAIR_PANEL * len(x_names) + 80)
    settings.setdefault("height", _PAIR_PANEL * len(y_names) + 60)
    axis_defaults(settings, "x_axis", scope="column")
    axis_defaults(settings, "y_axis", scope="panel")
    settings["panels"] = panels
    settings["layout"] = GridLayout(columns=len(x_names))
    drawn = {"hist": "histograms", "kde": "kernel densities", None: "nothing"}[diagonal]
    plots = {
        "scatter": "Scatter plots",
        "reg": "Scatter plots with linear least-squares fits and their 95% bootstrap "
        "confidence bands (1,000 resamples, seed 0)",
        "kde": "Contours of bivariate kernel densities (Scott's rule, at Seaborn's 10 levels)",
        "hist": "2D histograms",
    }[kind]
    paired = (
        ", ".join(x_names)
        if x_names == y_names
        else f"{', '.join(x_names)} (columns) with {', '.join(y_names)} (rows)"
    )
    dropped = len(source.column(every[0], "pairplot data")) - len(kept)
    failures = BandFailures()
    fits = {
        (i, j): _pair_fits(table, x_names[j], y_names[i], variables, series, failures)
        for plot, i, j in marks
        if plot == "reg"
    }
    sentence = (
        f"{plots} pair {paired}{by(series)}"
        + (
            f"; the diagonal shows each variable's {drawn}"
            if any(x in y_names for x in x_names)
            else ""
        )
        + "."
        + failures.sentence("x")
        + dropped_sentence(dropped, [series] if series else [])
    )
    chart = make_chart(table, settings, sentence=sentence, palette=palette)
    tables: dict[str, Mapping[str, np.ndarray]] = {}
    # Without series, every plot's rows are one series: one color, no legend.
    label = None if series else "rows"
    # Plots of points first: they hold every series, so the legend group
    # orders and colors series by them, whichever a diagonal's densities lack.
    for plot, i, j in sorted(marks, key=lambda mark: mark[0] == "diagonal"):
        id = f"{i},{j}"
        xlab, ylab = x_names[j], y_names[i]
        if plot in ("scatter", "reg"):
            chart.point(
                xlab,
                ylab,
                series=series,
                radius=2,
                panel=id,
                label=label,
                selected=selected,
                unselected=unselected,
            )
            fit = fits.get((i, j))
            if fit is not None:
                table_of_fit, low, high = fit
                chart.area(
                    xlab,
                    y1=low,
                    y2=high,
                    data=table_of_fit,
                    series=series,
                    panel=id,
                    label=label,
                    fill_opacity=0.2,
                )
                chart.line(xlab, ylab, data=table_of_fit, series=series, panel=id, label=label)
                tables[f"{ylab} on {xlab} fit"] = readable(table_of_fit)
            continue
        if plot in ("kde", "hist"):
            _pair_distribution(chart, plot, table, xlab, ylab, id, tables)
            continue
        name = xlab
        # The source's values and rows, which the series' codes index.
        v = values(columns[name])
        rows = kept[np.isfinite(v[kept])]
        if diagonal == "hist":
            edges = (
                numerics.bin_edges(v[rows], None, "auto", None, None, False)
                if len(rows)
                else np.array([0.0, 1.0])
            )
            tables[f"{name} edges"] = {"edges": edges}
            chart.histogram(
                name,
                bins=[float(edge) for edge in edges],
                series=series,
                panel=id,
                label=label,
            )
        else:
            density, _, density_column = densities(
                v,
                variables,
                rows,
                name,
                series,
                bw_method="scott",
                bw_adjust=1.0,
                cut=3.0,
                grid_size=200,
                clip=(None, None),
                common_norm=False,
                cumulative=False,
                scale=None,
                value_kind="number",
                role="pairplot",
            )
            tables[f"{name} density"] = readable(density)
            chart.line(
                name,
                density_column,
                data=density,
                series=series,
                panel=id,
                label=label,
            )
    stats = Statistics(
        "pairplot",
        sentence,
        tables,
        0 if kind == "reg" else None,
        dropped,
    )
    return record(chart, stats)


def _pair_fits(
    table: Mapping[str, Column],
    x: str,
    y: str,
    variables: Mapping[str, Levels],
    series: str | None,
    failures: BandFailures,
) -> tuple[dict[str, Column], str, str] | None:
    """A pair's linear fit and its bootstrap band per series, as regplot's
    defaults draw them: over each series' x range, 95% of 1,000 resamples,
    seed 0; with the band's ends' names. None where no series has two
    distinct x values."""
    xv, yv = table[x].values, table[y].values
    finite = np.flatnonzero(np.isfinite(xv) & np.isfinite(yv))
    low, high = fresh(["low", "high"], {x, y, *variables})
    out: dict[str, list[float]] = {x: [], y: [], low: [], high: []}
    keys: list[int] = []
    codes = table[series].values if series is not None else np.zeros(len(xv), dtype=np.int64)
    for code in np.unique(codes[finite]):
        rows = finite[codes[finite] == code]
        if code < 0 or len(np.unique(xv[rows])) < 2:
            continue
        grid = np.linspace(float(xv[rows].min()), float(xv[rows].max()), 100)
        fitted = regression.fit(xv[rows], yv[rows])(grid)
        lo, hi = fit_band(xv[rows], yv[rows], grid, 1, 1000, 0, 95, failures)
        out[x].extend(grid)
        out[y].extend(fitted)
        out[low].extend(lo)
        out[high].extend(hi)
        keys.extend([int(code)] * len(grid))
    if not keys:
        return None
    fit: dict[str, Column] = {name: number_column(column) for name, column in out.items()}
    if series is not None:
        source = table[series]
        fit[series] = Column("category", np.asarray(keys, dtype="<i4"), source.dictionary)
    return fit, low, high


def _pair_distribution(
    chart: Chart,
    kind: str,
    table: Mapping[str, Column],
    x: str,
    y: str,
    panel: str,
    tables: dict[str, Mapping[str, np.ndarray]],
) -> None:
    """A pair's bivariate distribution in its panel: contours of its kernel
    density, or a 2D histogram in each variable's bins."""
    xv, yv = table[x].values, table[y].values
    rows = np.flatnonzero(np.isfinite(xv) & np.isfinite(yv))
    if kind == "hist":
        empty = np.array([0.0, 1.0])
        edges = {
            name: numerics.bin_edges(v[rows], None, "auto", None, None, False, "pairplot")
            if len(rows)
            else empty
            for name, v in (("x", xv), ("y", yv))
        }
        chart.histogram(
            x,
            y=y,
            bins={"x": [float(e) for e in edges["x"]], "y": [float(e) for e in edges["y"]]},
            panel=panel,
            label="Count",
        )
        tables[f"{y} on {x} edges"] = {"x": edges["x"], "y": edges["y"]}
        return
    if len(rows) < 3:
        return
    found = bivariate(
        xv,
        yv,
        {},
        rows,
        x,
        y,
        bw_method="scott",
        bw_adjust=1.0,
        cut=3.0,
        grid_size=200,
        clip=None,
        levels=10,
        thresh=0.05,
        filled=False,
        role="pairplot",
    )
    if not found["panels"]:
        return
    density_name = fresh(["density"], {x, y})[0]
    grid = Matrix({x: found["xs"], y: found["ys"], density_name: found["panels"][0][1]}, x, y)
    chart.contour(
        x,
        y,
        density_name,
        data=grid,
        thresholds=[float(t) for t in np.unique(found["thresholds"])],
        label="density",
        panel=panel,
    )
    tables[f"{y} on {x} levels"] = {
        "proportion": found["proportions"],
        "density": found["thresholds"],
    }


@express
def jointplot(
    data: Any,
    *,
    x: str,
    y: str,
    series: str | None = None,
    color: str | None = None,
    series_order: Sequence[Any] | None = None,
    palette: Sequence[str] | None = None,
    kind: Literal["scatter", "reg", "kde", "hist", "hex"] = "scatter",
    bins: int | str = "auto",
    ratio: float = 5,
    space: float = 0.2,
    marginal_ticks: bool = False,
    ci: float | None = 95,
    n_boot: int = 1000,
    seed: int | None = 0,
    filled: bool = False,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    A scatter plot of ``y`` against ``x`` with each variable's histogram
    in a strip along its axis: above the plot for ``x``, and to its right,
    horizontal, for ``y``, sharing the scatter plot's scales. ``ratio`` is
    how many parts of the chart's width and height the plot spans, the
    strips one each, and ``space`` the gap between parts, as a share of a
    part, as Seaborn's (the plot spans the gaps between its parts too).
    ``marginal_ticks=True`` shows the strips' count or density axes.
    ``kind="reg"`` adds
    a linear fit with its ``ci`` bootstrap band (see ``regplot``).
    ``kind="kde"`` draws the bivariate density's contours at Seaborn's
    levels (see ``kdeplot``; ``filled=True`` fills them) and each variable's
    density in the strips; ``kind="hist"`` a 2D histogram whose bins the
    strips' histograms share. ``kind="hex"`` counts rows in hexagons, with
    the same histograms in the strips. The number of hexagons across the x
    extent is the mean of the strips' bin counts, rounded down (Seaborn's
    ``gridsize``), using ``bins`` (``"auto"`` by default) for both strips.
    ``series`` is refused for ``"kde"``, ``"hist"``, and ``"hex"``.
    Rows missing ``x`` or ``y`` are left out of every part, so all three
    show the same rows.
    """
    if kind not in ("scatter", "reg", "kde", "hist", "hex"):
        raise ChartError(
            f'jointplot kind: expected "scatter", "reg", "kde", "hist", or "hex"; '
            f"received {shown(kind)}"
        )
    if filled and kind != "kde":
        raise ChartError('jointplot filled: fills kind="kde"\'s contours; drop it')
    if series is not None and kind in ("kde", "hist", "hex"):
        raise ChartError(
            f'jointplot series: kind="{kind}" draws one distribution; '
            'give kind="scatter" or "reg" for series'
        )
    if not (ratio > 0):
        raise ChartError(f"jointplot ratio: expected a positive number; received {shown(ratio)}")
    if not (is_number(space) and not isinstance(space, bool) and 0 <= space < math.inf):
        raise ChartError(f"jointplot space: expected a number from 0; received {shown(space)}")
    if not isinstance(marginal_ticks, bool):
        raise ChartError(
            f"jointplot marginal_ticks: expected True or False; received {shown(marginal_ticks)}"
        )
    numerics.check_bins(bins, "jointplot")
    check_ci(ci, "jointplot")
    n_boot = check_n_boot(n_boot, "jointplot")
    refuse_facets(options, "jointplot", "jointplot lays out panels of its own")
    source = Source(data)
    xc = source.column(x, "jointplot x", ("number",))
    yc = source.column(y, "jointplot y", ("number",))
    variables = variables_of(source, "jointplot", None, None, series, series_order, axes=[x, y])
    rows = complete(len(xc), xc, yc, levels_of=list(variables.values()))
    dropped = len(xc) - len(rows)
    xv, yv = values(xc)[rows], values(yc)[rows]
    table = rows_table(variables, rows)
    table[x] = number_column(xv)
    table[y] = number_column(yv)
    empty = np.array([0.0, 1.0])
    x_edges = (
        numerics.bin_edges(xv, None, bins, None, None, False, "jointplot") if len(rows) else empty
    )
    y_edges = (
        numerics.bin_edges(yv, None, bins, None, None, False, "jointplot") if len(rows) else empty
    )
    hidden = AxisOptions(show=False, grid=False)
    # The strips' count or density axes.
    counts = AxisOptions(grid=False) if marginal_ticks else hidden
    settings: dict[str, Any] = dict(options)
    settings.setdefault("width", _JOINT_SIZE)
    settings.setdefault("height", _JOINT_SIZE)

    def gap(size: Any) -> float:
        # Seaborn's grid of ratio + 1 equal parts, `space` of a part apart.
        size = size if is_number(size) else _JOINT_SIZE
        return float(space * size / (ratio + 1 + ratio * space))

    settings.update(
        panels=[
            Panel("x", x=AxisOptions(title=x), y=counts),
            Panel("corner", x=hidden, y=hidden),
            Panel("joint", x=AxisOptions(title=x), y=AxisOptions(title=y)),
            Panel("y", x=counts, y=hidden),
        ],
        # The plot spans ratio parts and the gaps between them, as Seaborn's.
        layout=GridLayout(
            rows=[1, ratio + (ratio - 1) * space],
            columns=[ratio + (ratio - 1) * space, 1],
            gap=(gap(settings["height"]), gap(settings["width"])),
        ),
    )
    axis_defaults(settings, "x_axis", scope="column")
    axis_defaults(settings, "y_axis", scope="row")
    fits = kind == "reg" and len(np.unique(xv)) > 1
    used_seed = seed_of(seed, "jointplot") if fits and ci is not None else None
    failures = BandFailures()
    fit_table: dict[str, Column] | None = None
    low_name, high_name = fresh(["low", "high"], {x, y})
    if fits:
        grid = np.linspace(float(xv.min()), float(xv.max()), 100)
        fit = regression.fit(xv, yv)(grid)
        fit_table = {x: number_column(grid), y: number_column(fit)}
        if used_seed is not None and ci is not None:
            low, high = fit_band(xv, yv, grid, 1, n_boot, used_seed, ci, failures)
            fit_table[low_name] = number_column(low)
            fit_table[high_name] = number_column(high)
    sentence = (
        f"A scatter plot of {y} against {x}{by(series)}, with histograms of {x} above it "
        f"and of {y} beside it"
    )
    if fit_table is not None:
        sentence += "; a line shows a linear least-squares fit" + (
            f" with a {ci:g}% bootstrap confidence band ({n_boot:,} resamples, seed {used_seed})"
            if ci is not None
            else ""
        )
    sentence += "."
    if kind == "reg" and fit_table is None:
        sentence += f" Too few distinct {x} values for a linear fit."
    sentence += failures.sentence(x)
    sentence += dropped_sentence(dropped, [x, y, *variables], series_order is not None)
    if kind in ("kde", "hist", "hex"):
        return _joint_density(
            kind, table, x, y, xv, yv, x_edges, y_edges, filled, settings, dropped
        )
    chart = make_chart(table, settings, sentence=sentence, palette=palette)
    label = None if series else column_name(chart, y)
    chart.point(x, y, series=series, panel="joint", label=label)
    tables: dict[str, Mapping[str, np.ndarray]] = {
        "x edges": {"edges": x_edges},
        "y edges": {"edges": y_edges},
    }
    if fit_table is not None:
        if used_seed is not None and not failures.bandless:
            chart.area(
                x,
                y1=low_name,
                y2=high_name,
                data=fit_table,
                panel="joint",
                label="fit",
                fill_opacity=0.2,
            )
        chart.line(x, y, data=fit_table, panel="joint", label="fit")
        tables["fit"] = readable(fit_table)
    chart.histogram(
        x,
        bins=[float(e) for e in x_edges],
        series=series,
        panel="x",
        label=label,
    )
    chart.histogram(
        y=y,
        bins=[float(e) for e in y_edges],
        series=series,
        panel="y",
        label=label,
    )
    return record(chart, Statistics("jointplot", sentence, tables, used_seed, dropped))


def _joint_density(
    kind: Literal["kde", "hist", "hex"],
    table: dict[str, Column],
    x: str,
    y: str,
    xv: np.ndarray,
    yv: np.ndarray,
    x_edges: np.ndarray,
    y_edges: np.ndarray,
    filled: bool,
    settings: dict[str, Any],
    dropped: int,
) -> Chart:
    """A jointplot of a distribution: contours of the density with each
    variable's in the strips, or a 2D histogram or hexbin with marginal
    histograms."""
    tables: dict[str, Mapping[str, np.ndarray]] = {}
    if kind in ("hist", "hex"):
        if kind == "hex":
            across = (len(x_edges) - 1 + len(y_edges) - 1) // 2
            sentence = (
                f"Hexagons count rows by {x} and {y} on a grid {across} across the x extent, "
                f"with histograms of {x} above and of {y} beside them."
            )
        else:
            sentence = (
                f"Cells count rows by {x} and {y} in "
                f"{len(x_edges) - 1} by {len(y_edges) - 1} bins, "
                f"with histograms of {x} above and of {y} beside them in the same bins."
            )
        description = sentence + dropped_sentence(dropped, [x, y])
        chart = make_chart(table, settings, sentence=description)
        if kind == "hex":
            chart.hexbin(x, y, bins=across, panel="joint", label="Count")
            tables["hex bins"] = {"across": np.array([across])}
        else:
            chart.histogram(
                x,
                y=y,
                bins={"x": [float(e) for e in x_edges], "y": [float(e) for e in y_edges]},
                panel="joint",
                label="Count",
            )
        tables.update({"x edges": {"edges": x_edges}, "y edges": {"edges": y_edges}})
        chart.histogram(x, bins=[float(e) for e in x_edges], panel="x", label=x)
        chart.histogram(y=y, bins=[float(e) for e in y_edges], panel="y", label=y)
        return record(chart, Statistics("jointplot", description, tables, None, dropped))
    # The complete rows' values, by position.
    everyone = np.arange(len(xv))
    found = bivariate(
        xv,
        yv,
        {},
        everyone,
        x,
        y,
        bw_method="scott",
        bw_adjust=1.0,
        cut=3.0,
        grid_size=200,
        clip=None,
        levels=10,
        thresh=0.05,
        filled=filled,
        role="jointplot",
    )
    marginals = {
        name: densities(
            v,
            {},
            everyone,
            name,
            None,
            bw_method="scott",
            bw_adjust=1.0,
            cut=3.0,
            grid_size=200,
            clip=(None, None),
            common_norm=False,
            cumulative=False,
            scale=None,
            value_kind="number",
            role="jointplot",
        )
        for name, v in ((x, xv), (y, yv))
    }
    sentence = found["sentence"] + f" Lines above and beside show the density of {x} and of {y}."
    chart = make_chart(table, settings, sentence=sentence + dropped_sentence(dropped, [x, y]))
    density_name = fresh(["density"], {x, y})[0]
    if found["panels"]:
        grid = Matrix({x: found["xs"], y: found["ys"], density_name: found["panels"][0][1]}, x, y)
        chart.contour(
            x,
            y,
            density_name,
            data=grid,
            thresholds=[float(t) for t in np.unique(found["thresholds"])],
            variant="bands" if filled else None,
            label="density",
            panel="joint",
        )
    for name, (marginal, _, column) in marginals.items():
        along = name == x
        position, value = (name, column) if along else (column, name)
        orient: Literal["x", "y"] = "x" if along else "y"
        panel = "x" if along else "y"
        if filled:
            chart.area(
                position,
                value,
                data=marginal,
                orient=orient,
                panel=panel,
                label=name,
                fill_opacity=0.25,
            )
        else:
            chart.line(position, value, data=marginal, orient=orient, panel=panel, label=name)
        tables[f"{name} density"] = readable(marginal)
    tables["levels"] = {"proportion": found["proportions"], "density": found["thresholds"]}
    return record(chart, Statistics("jointplot", sentence, tables, None, dropped))


#: The clustermap's share of its width and height its dendrograms take, and
#: each of its color strips, as Seaborn's.
_DENDROGRAM_RATIO = 0.2
_COLORS_RATIO = 0.03


@express
def clustermap(
    data: Any,
    *,
    index: str | None = None,
    columns: Sequence[str] | None = None,
    method: numerics.LinkageMethod = "average",
    metric: numerics.Metric = "euclidean",
    z_score: Literal[0, 1] | None = None,
    standard_scale: Literal[0, 1] | None = None,
    row_cluster: bool = True,
    col_cluster: bool = True,
    row_linkage: Any = None,
    col_linkage: Any = None,
    row_colors: Any = None,
    col_colors: Any = None,
    mask: Any = None,
    colors: str | Sequence[str] | None = None,
    center: float | None = None,
    dendrogram_ratio: float | tuple[float, float] = _DENDROGRAM_RATIO,
    colors_ratio: float | tuple[float, float] = _COLORS_RATIO,
    **options: Unpack[HelperOptions],
) -> Chart:
    """Experimental: may change in a minor release without a deprecation period.

    A heatmap of a matrix whose rows and columns are reordered by
    hierarchical clustering, with the clusterings' dendrograms above it (its
    columns) and to its left (its rows).

    ``data`` is a table with a row per matrix row: a pandas DataFrame
    (labeled by its index, or by the ``index`` column), another table with
    an ``index`` column of labels (rows are numbered otherwise), or a 2D
    NumPy array. Its number columns, or ``columns``, are the matrix's
    columns; every cell needs a value. ``z_score`` (0 rows, 1 columns)
    standardizes each row or column to mean 0 and standard deviation 1, and
    ``standard_scale`` scales each from its minimum to its maximum, before
    clustering. Clustering is SciPy's ``linkage`` with ``method`` and
    ``metric`` when SciPy is installed (``herceg[stats]``), and the same
    agglomeration in NumPy otherwise (for the methods "single", "complete",
    "average", "weighted", and "ward"). Leaves follow SciPy's dendrogram
    order. ``row_linkage`` and ``col_linkage`` are clusterings computed
    elsewhere, as SciPy's ``linkage`` writes them (a merge per row: the two
    clusters, their distance, and the merged size), used in place of
    computing them. ``colors`` and ``center`` are the heatmap's color ramp
    and midpoint.

    ``mask`` hides cells: a boolean array of the matrix's shape, or a
    DataFrame of its row and column labels, True where a cell is hidden.
    Hidden cells still count in the clustering, but not in the color ramp's
    extent. ``row_colors`` and ``col_colors`` draw strips of colors beside
    the rows (between their dendrogram and the heatmap) and above the
    columns: a list of colors, one per row or column, a list of such lists
    for several strips, or a pandas Series or DataFrame matched to the
    rows' or columns' labels, whose name or columns label the strips.
    Colors are hex, CSS names, or RGB tuples from 0 to 1. ``dendrogram_ratio``
    and ``colors_ratio`` are the shares of the chart's width and height each
    dendrogram and each strip takes, or pairs of them (rows' share of the
    width, columns' of the height).
    """
    refuse_facets(options, "clustermap", "clustermap lays out panels of its own")
    if z_score is not None and standard_scale is not None:
        raise ChartError(
            "clustermap z_score: z_score and standard_scale exclude each other; give one"
        )
    for name, axis in (("z_score", z_score), ("standard_scale", standard_scale)):
        if axis not in (None, 0, 1):
            raise ChartError(
                f"clustermap {name}: expected 0 (rows), 1 (columns), or None; "
                f"received {shown(axis)}"
            )
    row_dendrogram, col_dendrogram = _ratios(dendrogram_ratio, "dendrogram_ratio")
    row_strip, col_strip = _ratios(colors_ratio, "colors_ratio")
    for option, linkage, cluster in (
        ("row_linkage", row_linkage, row_cluster),
        ("col_linkage", col_linkage, col_cluster),
    ):
        if linkage is not None and not cluster:
            part = option.split("_")[0]
            raise ChartError(
                f"clustermap {option}: orders the {part}s by a clustering, and "
                f"{part}_cluster=False orders them as given; drop one"
            )
    rows, names, matrix = _matrix(data, index, columns)
    if matrix.shape[0] < 1 or matrix.shape[1] < 1:
        raise ChartError("clustermap data: needs at least one row and one column")
    if not np.all(np.isfinite(matrix)):
        raise ChartError(
            "clustermap data: needs a finite value in every cell; fill or drop missing ones"
        )
    hide = _mask(mask, data, rows, names)
    row_strips = _strips(row_colors, data, rows, "row_colors")
    col_strips = _strips(col_colors, data, names, "col_colors")
    if z_score is not None:
        matrix = _standardized(matrix, z_score)
    if standard_scale is not None:
        matrix = _scaled(matrix, standard_scale)
    n, m = matrix.shape
    row_merges = _merges(row_linkage, row_cluster, matrix, method, metric, "row_linkage")
    col_merges = _merges(col_linkage, col_cluster, matrix.T, method, metric, "col_linkage")
    row_order = numerics.leaves(row_merges, n) if row_merges is not None else np.arange(n)
    col_order = numerics.leaves(col_merges, m) if col_merges is not None else np.arange(m)
    row_name, col_name, value_name = fresh([index or "row", "column", "value"], set())
    # The heatmap's categories, in the dendrograms' leaf order.
    rank_row = np.empty(n, dtype=np.intp)
    rank_row[row_order] = np.arange(n)
    rank_col = np.empty(m, dtype=np.intp)
    rank_col[col_order] = np.arange(m)
    row_labels = [rows[i] for i in row_order]
    col_labels = [names[j] for j in col_order]
    cells_row, cells_col = np.meshgrid(np.arange(n), np.arange(m), indexing="ij")
    # Hidden cells are left out: drawn as nothing, outside the ramp's extent.
    shown_cells = ~hide.ravel()
    heat = {
        row_name: category_column(rank_row[cells_row.ravel()[shown_cells]], row_labels),
        col_name: category_column(rank_col[cells_col.ravel()[shown_cells]], col_labels),
        value_name: number_column(matrix.ravel()[shown_cells]),
    }
    settings: dict[str, Any] = dict(options)
    settings.setdefault("width", 640)
    settings.setdefault("height", 640)
    settings.setdefault("legend", True)
    panels, layout = _cluster_layout(
        (row_dendrogram, col_dendrogram),
        (row_strip, col_strip),
        (row_strips, col_strips),
        (row_labels, col_labels),
    )
    settings.update(panels=panels, layout=layout)
    axis_defaults(settings, "x_axis", scope="column")
    axis_defaults(settings, "y_axis", scope="row")
    scaling = ""
    if z_score is not None:
        scaling = f", each {'row' if z_score == 0 else 'column'} standardized to z-scores"
    elif standard_scale is not None:
        part = "row" if standard_scale == 0 else "column"
        scaling = f", each {part} scaled from its minimum to its maximum"
    hidden_cells = int(hide.sum())
    sentence = (
        f"A heatmap of {n} rows by {m} columns{scaling}"
        + _ordering(
            (row_merges is not None, row_linkage is not None),
            (col_merges is not None, col_linkage is not None),
            f"{method} linkage, {metric} distances",
        )
        + "."
        + (
            f" {hidden_cells:,} {'cell is' if hidden_cells == 1 else 'cells are'} masked."
            if hidden_cells
            else ""
        )
    )
    chart = make_chart(heat, settings, sentence=sentence)
    chart.heatmap(
        col_name,
        row_name,
        value_name,
        colors=colors,
        color_midpoint=center,
        label=value_name,
        panel="matrix",
    )
    for strips, labels, along, panel in (
        (row_strips, row_labels, row_name, "row colors"),
        (col_strips, col_labels, col_name, "column colors"),
    ):
        if strips is not None:
            order = row_order if along == row_name else col_order
            _draw_strips(chart, strips, labels, order, along, panel)
    # The matrix's row labels beside its columns, whatever those are named.
    (labels_name,) = fresh([row_name], set(names))
    tables: dict[str, Mapping[str, np.ndarray]] = {
        "matrix": {name: matrix[:, j] for j, name in enumerate(names)}
        | {labels_name: np.array(rows, dtype=object)},
        "row order": {row_name: np.array([rows[i] for i in row_order], dtype=object)},
        "column order": {col_name: np.array([names[j] for j in col_order], dtype=object)},
    }
    for merges, labels, side, panel, part in (
        (col_merges, names, "bottom", "top", "column"),
        (row_merges, rows, "right", "left", "row"),
    ):
        if merges is None:
            continue
        tree = {
            "first": number_column(merges[:, 0]),
            "second": number_column(merges[:, 1]),
            "height": number_column(merges[:, 2]),
        }
        chart.dendrogram(
            "first",
            "second",
            "height",
            leaves=list(labels),
            side=side,  # type: ignore[arg-type]
            data=tree,
            label=f"{part} clustering",
            panel=panel,
        )
        tables[f"{part} linkage"] = {
            "first": merges[:, 0].astype(int),
            "second": merges[:, 1].astype(int),
            "height": merges[:, 2].copy(),
            "size": merges[:, 3].astype(int),
        }
    return record(chart, Statistics("clustermap", sentence, tables, None, 0))


def _matrix(
    data: Any, index: str | None, columns: Sequence[str] | None
) -> tuple[list[str], list[str], np.ndarray]:
    """A clustermap's row labels, column labels, and values, rows by columns."""
    if isinstance(data, np.ndarray):
        if data.ndim != 2:
            raise ChartError(
                f"clustermap data: expected a two-dimensional array; received {data.ndim}-D"
            )
        if index is not None or columns is not None:
            option = "index" if index is not None else "columns"
            raise ChartError(
                f"clustermap {option}: names columns of a table, but data is an array; "
                f"drop {option}, or pass a table"
            )
        values_ = np.asarray(data, dtype=float)
        rows = [str(i) for i in range(values_.shape[0])]
        return rows, [str(j) for j in range(values_.shape[1])], values_
    source = Source(data)
    labels: list[str] | None = None
    if index is not None:
        column = source.column(index, "clustermap index")
        if column.kind == "category":
            if np.any(column.values < 0):
                raise ChartError(
                    f"clustermap index: column {index!r} has rows without a label; fill them"
                )
            labels = [column.dictionary[code] for code in column.values]
        else:
            labels = [level_label(value, column.kind) for value in values(column)]
    elif type(data).__module__.split(".")[0] == "pandas" and hasattr(data, "index"):
        labels = [str(label) for label in data.index]
    if columns is not None:
        names = list(columns)
    else:
        names = [
            name
            for name in source.names
            if name != index and source.column(name, "clustermap data").kind == "number"
        ]
    if not names:
        raise ChartError("clustermap columns: needs number columns to cluster; give columns")
    if columns is None:
        resolved("columns", names)
    # Columns named are refused at their index; those found, at the data.
    matrix = np.column_stack(
        [
            values(
                source.column(
                    name,
                    "clustermap data" if columns is None else f"clustermap columns[{i}]",
                    ("number",),
                )
            )
            for i, name in enumerate(names)
        ]
    )
    if labels is None:
        labels = [str(i) for i in range(matrix.shape[0])]
    if len(set(labels)) != len(labels):
        raise ChartError(
            "clustermap row labels must differ: give an index column of distinct labels"
        )
    return labels, [str(name) for name in names], matrix


def _ratios(value: Any, option: str) -> tuple[float, float]:
    """A share of the chart's width and height, or a pair of them (the
    rows' share of the width, the columns' of the height), as Seaborn takes
    ``dendrogram_ratio`` and ``colors_ratio``."""
    pair = tuple(value) if isinstance(value, (tuple, list)) and len(value) == 2 else (value, value)
    if not all(is_number(v) and not isinstance(v, bool) and 0 < v < 1 for v in pair):
        raise ChartError(
            f"clustermap {option}: expected a number between 0 and 1, or a pair of them "
            f"(rows' share of the width, columns' of the height); received {shown(value)}"
        )
    return float(pair[0]), float(pair[1])


def _merges(
    given: Any, cluster: bool, matrix: np.ndarray, method: Any, metric: Any, option: str
) -> np.ndarray | None:
    """The clustering of the matrix's rows: SciPy's linkage of them, a
    linkage given (checked against the rows), or None when not clustered."""
    n = len(matrix)
    if not cluster or (given is None and n < 2):
        return None
    if given is None:
        return numerics.linkage(matrix, method, metric)
    try:
        merges = np.asarray(given, dtype=float) if _array_like(given) else None
    except (TypeError, ValueError):
        merges = None  # not numbers, or not a table of them
    if merges is None or merges.shape != (n - 1, 4):
        raise ChartError(
            f"clustermap {option}: received "
            + (f"an array of shape {merges.shape}" if merges is not None else shown(given))
            + f"; give SciPy's linkage of the {n} "
            f"{'rows' if option == 'row_linkage' else 'columns'}: {n - 1} merges of 4 numbers "
            "(two clusters, their distance, the merged size), as scipy.cluster.hierarchy.linkage "
            "returns"
        )
    sizes = np.ones(2 * n - 1)
    used = np.zeros(2 * n - 1, dtype=bool)
    for i, (first, second, height, size) in enumerate(merges):
        if first == second:
            raise ChartError(
                f"clustermap {option}[{i}]: merges cluster {first:g} with itself; give two "
                "distinct clusters not yet merged"
            )
        pair = (first, second)
        if not all(c.is_integer() and 0 <= c < n + i and not used[int(c)] for c in pair):
            raise ChartError(
                f"clustermap {option}[{i}]: merges clusters {first:g} and {second:g}; a merge "
                f"joins two clusters not yet merged, numbered below {n + i} (rows from 0, then "
                f"{n} for the first merge)"
            )
        if not (math.isfinite(height) and height >= 0):
            raise ChartError(
                f"clustermap {option}[{i}]: distance {height:g}; expected a finite distance from 0"
            )
        used[int(first)] = used[int(second)] = True
        sizes[n + i] = sizes[int(first)] + sizes[int(second)]
        if size != sizes[n + i]:
            raise ChartError(
                f"clustermap {option}[{i}]: size {size:g}, but the clusters it merges hold "
                f"{sizes[n + i]:g} rows together"
            )
    return merges


def _array_like(value: Any) -> bool:
    return isinstance(value, np.ndarray) or (listlike(value) and not isinstance(value, str))


def _mask(mask: Any, data: Any, rows: list[str], names: list[str]) -> np.ndarray:
    """Which cells are hidden, rows by columns: from a boolean array of the
    matrix's shape, or a DataFrame matched to its labels."""
    shape = (len(rows), len(names))
    if mask is None:
        return np.zeros(shape, dtype=bool)
    if _is_pandas(mask, "DataFrame"):
        index = [str(label) for label in mask.index]
        given = [str(label) for label in mask.columns]
        if sorted(index) != sorted(rows) or not set(names) <= set(given):
            raise ChartError(
                "clustermap mask: a DataFrame mask is matched to the matrix by its labels, "
                "and needs every row and column of it; give its index and columns, or an "
                "array of the matrix's shape"
            )
        frame = mask.set_axis(index, axis=0).set_axis(given, axis=1)
        mask = frame.loc[rows, names].to_numpy()
    out = np.asarray(mask) if _array_like(mask) else None
    if out is None or out.shape != shape or out.dtype != bool:
        received = (
            f"an array of shape {out.shape} and type {out.dtype}"
            if out is not None
            else shown(mask)
        )
        raise ChartError(
            f"clustermap mask: expected True or False for each cell, {shape[0]} rows by "
            f"{shape[1]} columns (True hides it); received {received}"
        )
    return out


def _is_pandas(value: Any, kind: str) -> bool:
    return type(value).__module__.split(".")[0] == "pandas" and type(value).__name__ == kind


#: Strips of colors along the rows or columns: each strip's label (None
#: unlabeled) and colors, one per row or column in their given order (None
#: where a Series or DataFrame has none).
_Strips = tuple[list[str | None], list[list[str | None]]]


def _strips(given: Any, data: Any, labels: list[str], option: str) -> _Strips | None:
    """``row_colors`` or ``col_colors`` as strips of hex colors, as Seaborn
    reads them: one list of colors, a list of lists, or a pandas Series or
    DataFrame matched to the labels."""
    if given is None:
        return None
    names: list[str | None]
    if _is_pandas(given, "Series") or _is_pandas(given, "DataFrame"):
        frame = given.to_frame() if _is_pandas(given, "Series") else given
        if not hasattr(data, "index"):
            raise ChartError(
                f"clustermap {option}: a {type(given).__name__} is matched to the data's labels, "
                "and the data has none; give a list of colors"
            )
        frame = frame.set_axis([str(label) for label in frame.index], axis=0)
        names = [None if label is None else str(label) for label in frame.columns]
        if _is_pandas(given, "Series") and given.name is None:
            names = [None]
        lookup = frame.reindex(labels)
        vectors: list[list[Any]] = [
            [None if _is_missing(v) else v for v in lookup[column]] for column in frame.columns
        ]
    elif isinstance(given, np.ndarray) and given.ndim == 2:
        # NumPy's table of colors: a strip per row, as a list of lists is.
        vectors = [list(vector) for vector in given.tolist()]
        names = [None] * len(vectors)
    elif listlike(given) and len(given) > 0:
        # Lists of colors, or one list of them (an RGB tuple is one color).
        nested = listlike(given[0]) and hex_color(given[0]) is None
        if nested and not all(listlike(vector) for vector in given):
            raise ChartError(
                f"clustermap {option}: received {shown(given)}, mixing lists and colors; give a "
                "list of colors, or one list of colors per strip"
            )
        vectors = [list(vector) for vector in given] if nested else [list(given)]
        names = [None] * len(vectors)
    else:
        raise ChartError(
            f"clustermap {option}: expected a list of colors, a list of such lists, or a "
            f"pandas Series or DataFrame of them; received {shown(given)}"
        )
    strips: list[list[str | None]] = []
    for k, vector in enumerate(vectors):
        if len(vector) != len(labels):
            part = "row" if option == "row_colors" else "column"
            raise ChartError(
                f"clustermap {option}: expected a color for each of the {len(labels)} {part}s; "
                f"received {len(vector)}"
            )
        strip: list[str | None] = []
        for i, color in enumerate(vector):
            converted = None if _is_missing(color) else hex_color(color)
            if not _is_missing(color) and converted is None:
                at = f"{option}[{k}][{i}]" if len(vectors) > 1 else f"{option}[{i}]"
                raise ChartError(
                    f"clustermap {at}: expected a hex color, a CSS color name, or an RGB tuple "
                    f"from 0 to 1; received {shown(color)}"
                )
            strip.append(converted)
        strips.append(strip)
    return names, strips


def _strip_labels(names: list[str | None]) -> list[str]:
    """Each strip's label: its Series' or column's name, or its place."""
    return [name if name is not None else f"colors {k + 1}" for k, name in enumerate(names)]


def _cluster_layout(
    dendrograms: tuple[float, float],
    strip_shares: tuple[float, float],
    strips: tuple[_Strips | None, _Strips | None],
    labels: tuple[list[str], list[str]],
) -> tuple[list[Panel], GridLayout]:
    """The clustermap's panels in a grid, as Seaborn's: the rows' dendrogram
    on the left and the columns' on top, each strip of colors between its
    dendrogram and the heatmap; tracks take the dendrograms' shares, each
    strip's share times its strips, and the heatmap the rest."""
    hidden = AxisOptions(show=False, grid=False)
    row_strips, col_strips = strips
    # Every row and column in leaf order, drawn or masked, on the axes the
    # panels of a column (or a row) share.
    rows_in_order, columns_in_order = labels

    def tracks(dendrogram: float, share: float, given: _Strips | None) -> list[float]:
        ratios = [dendrogram] + ([share * len(given[1])] if given is not None else [])
        if sum(ratios) >= 1:
            raise ChartError(
                "clustermap dendrogram_ratio: the dendrograms and color strips take the whole "
                "chart, leaving the heatmap no room; give smaller ratios"
            )
        return [*ratios, 1 - sum(ratios)]

    columns = tracks(dendrograms[0], strip_shares[0], row_strips)
    rows = tracks(dendrograms[1], strip_shares[1], col_strips)
    labeled = [s is not None and any(name is not None for name in s[0]) for s in strips]
    # Every strip keeps its place, colored or not, on the axis the panels of
    # its column (or row) share, blank ones included.
    across = None if row_strips is None else _strip_labels(row_strips[0])
    down = None if col_strips is None else _strip_labels(col_strips[0])
    corners = iter(["corner", "corner 1", "corner 2", "corner 3"])

    def blank(x: list[str] | None = None, y: list[str] | None = None) -> Panel:
        return Panel(
            next(corners),
            x=AxisOptions(show=False, grid=False, domain=x),
            y=AxisOptions(show=False, grid=False, domain=y),
        )

    top = [blank()] + ([blank(x=across)] if row_strips else [])
    top.append(Panel("top", x=AxisOptions(show=False, domain=columns_in_order), y=hidden))
    middle: list[Panel] = []
    if col_strips:
        middle = [blank(y=down)] + ([blank(x=across, y=down)] if row_strips else [])
        strip_y = AxisOptions(grid=False, show=labeled[1], domain=down)
        middle.append(
            Panel(
                "column colors",
                x=AxisOptions(show=False, domain=columns_in_order),
                y=strip_y,
            )
        )
    bottom = [Panel("left", x=hidden, y=AxisOptions(show=False, domain=rows_in_order))]
    if row_strips:
        strip_x = AxisOptions(grid=False, show=labeled[0], domain=across)
        bottom.append(
            Panel("row colors", x=strip_x, y=AxisOptions(show=False, domain=rows_in_order))
        )
    bottom.append(
        Panel(
            "matrix",
            x=AxisOptions(domain=columns_in_order),
            y=AxisOptions(domain=rows_in_order),
        )
    )
    return [*top, *middle, *bottom], GridLayout(rows=rows, columns=columns)


def _ordering(rows: tuple[bool, bool], columns: tuple[bool, bool], computed: str) -> str:
    """How the description says the rows and columns are ordered: by the
    clustering computed (`computed` names it), by a linkage given, or as
    given; each part's flags are (clustered, linkage given)."""
    parts = {"rows": rows, "columns": columns}
    found = [name for name, (done, given) in parts.items() if done and not given]
    given = [name for name, (done, linked) in parts.items() if done and linked]
    out = []
    if found:
        out.append(f"{' and '.join(found)} ordered by hierarchical clustering ({computed})")
    if given:
        out.append(f"{' and '.join(given)} ordered by the linkage given")
    if not out:
        return ""
    return f", its {'; its '.join(out)}, with the dendrograms beside it"


#: A color ramp's lookup table's entries (packages/herceg/src/scale/color.ts):
#: a ramp of as many stops over a domain of as many values gives each value
#: its stop exactly.
_RAMP_ENTRIES = 255


def _draw_strips(
    chart: Chart,
    strips: _Strips,
    labels: list[str],
    order: np.ndarray,
    along: str,
    panel: str,
) -> None:
    """Strips of colors as heatmap cells beside the heatmap's rows (or above
    its columns), in their leaf order: each cell's value is its color's
    place in a ramp of the strips' colors, one stop per entry of the ramp's
    lookup table, so every cell is drawn in the color given. Past 255
    colors, a heatmap per 255."""
    names, colors = strips
    strip_labels = _strip_labels(names)
    strip, value = fresh(["strip", "color"], {along})
    # Cells by strip, then by row or column in leaf order.
    flat = np.array([vector[i] for vector in colors for i in order], dtype=object)
    places = np.tile(np.arange(len(order)), len(colors))
    which = np.repeat(np.arange(len(colors)), len(order))
    drawn = np.flatnonzero(flat != None)  # noqa: E711 (an object array's missing colors)
    palette = list(dict.fromkeys(flat[drawn]))
    index = {color: i for i, color in enumerate(palette)}
    codes = np.array([index[color] for color in flat[drawn]], dtype=np.int64)
    for start in range(0, len(palette), _RAMP_ENTRIES):
        part = palette[start : start + _RAMP_ENTRIES]
        held = (codes >= start) & (codes < start + len(part))
        cells = drawn[held]
        stops = part + [part[-1]] * (_RAMP_ENTRIES - len(part))
        table = {
            along: category_column(places[cells], labels),
            strip: category_column(which[cells], strip_labels),
            value: number_column(codes[held] - start),
        }
        position = (strip, along) if panel == "row colors" else (along, strip)
        chart.heatmap(
            *position,
            value,
            data=table,
            colors=stops,
            color_domain=(0, _RAMP_ENTRIES - 1),
            panel=panel,
            legend=False,
            inspect=False,
        )


def _standardized(matrix: np.ndarray, axis: int) -> np.ndarray:
    """Each row (0) or column (1) less its mean, over its standard deviation
    (ddof 1), as Seaborn's z_score."""
    data = matrix if axis == 1 else matrix.T
    deviation = data.std(axis=0, ddof=1)
    if np.any(~(deviation > 0)):
        part = "row" if axis == 0 else "column"
        raise ChartError(
            f"clustermap z_score: cannot standardize a {part} whose values do not vary"
        )
    out = (data - data.mean(axis=0)) / deviation
    return out if axis == 1 else out.T


def _scaled(matrix: np.ndarray, axis: int) -> np.ndarray:
    """Each row (0) or column (1) from its minimum (0) to its maximum (1), as
    Seaborn's standard_scale."""
    data = matrix if axis == 1 else matrix.T
    low, high = data.min(axis=0), data.max(axis=0)
    if np.any(~(high > low)):
        part = "row" if axis == 0 else "column"
        raise ChartError(
            f"clustermap standard_scale: cannot scale a {part} whose values do not vary"
        )
    out = (data - low) / (high - low)
    return out if axis == 1 else out.T
