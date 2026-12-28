"""herceg.express: statistical charts in one call, made of herceg's marks."""

import json
import math
import re
import warnings
import xml.etree.ElementTree as ET
from collections import UserList
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest
from malformed import Converting
from spec_schema import VALIDATOR

import herceg as hg
import herceg.express as hx

RNG = np.random.default_rng(7)
N = 240
TIPS = {
    "day": RNG.choice(["thu", "fri", "sat", "sun"], N),
    "sex": RNG.choice(["female", "male"], N),
    "size": RNG.integers(1, 5, N).astype(float),
    "tip": np.round(RNG.gamma(2.0, 1.5, N), 2),
    "bill": np.round(RNG.uniform(5, 50, N), 2),
}


def marks(chart):
    return chart.to_spec()[0]["marks"]


def table(chart, index=0):
    spec, _ = chart.to_spec()
    return spec["data"][marks(chart)[index]["data"]]["columns"]


# Estimates -------------------------------------------------------------------------


def test_barplot_draws_bars_and_dodged_error_bars_of_one_series_column():
    chart = hx.barplot(TIPS, x="day", y="tip", series="sex", seed=3)
    bars, errors = marks(chart)
    assert bars == {"type": "bar", "x": "day", "y": "tip", "series": "sex", "data": "data"}
    assert errors["dodge"] is True and errors["series"] == "sex" and errors["data"] == "data"
    # Bars and their intervals list each sex once.
    svg = chart.to_svg()
    assert svg.count(">female</text>") == 1 and svg.count(">male</text>") == 1
    spec, _ = chart.to_spec()
    assert spec["x"]["title"] == "day" and spec["y"]["title"] == "tip"
    assert "95% bootstrap confidence intervals (1,000 resamples, seed 3" in spec["description"]
    stats = hx.statistics(chart)
    assert stats.function == "barplot" and stats.seed == 3 and stats.dropped == 0
    estimates = stats.tables["estimates"]
    assert set(estimates) == {"sex", "day", "tip", "low", "high", "n"}
    assert estimates["n"].sum() == N
    assert "<svg" in chart.to_svg()


def test_barplot_estimates_match_seaborn_group_by_group():
    pd = pytest.importorskip("pandas")
    statistics = pytest.importorskip("seaborn._statistics")
    frame = pd.DataFrame(TIPS)
    for estimator, errorbar in (("mean", ("ci", 95)), ("median", ("pi", 50)), ("mean", ("se", 2))):
        chart = hx.barplot(
            frame, x="day", y="tip", series="sex", estimator=estimator, errorbar=errorbar, seed=11
        )
        estimates = hx.statistics(chart).tables["estimates"]
        aggregate = statistics.EstimateAggregator(estimator, errorbar, n_boot=1000, seed=11)
        for i in range(len(estimates["n"])):
            rows = frame[
                (frame["day"] == estimates["day"][i]) & (frame["sex"] == estimates["sex"][i])
            ]
            expected = aggregate(rows, "tip")
            assert estimates["tip"][i] == pytest.approx(expected["tip"], rel=1e-12)
            assert estimates["low"][i] == pytest.approx(expected["tipmin"], rel=1e-12)
            assert estimates["high"][i] == pytest.approx(expected["tipmax"], rel=1e-12)


def test_category_order_and_horizontal_bars():
    chart = hx.barplot(TIPS, x="tip", y="day", order=["sun", "sat", "fri"], errorbar=None)
    (bars,) = marks(chart)
    assert bars["x"] == "tip" and bars["y"] == "day"
    days = table(chart)["day"]
    assert days["dictionary"] == ["sun", "sat", "fri"]
    stats = hx.statistics(chart)
    assert list(stats.tables["estimates"]["day"]) == ["sun", "sat", "fri"]
    # Thursday is not in the order: its rows are left out, and said so.
    assert stats.dropped == int(np.sum(TIPS["day"] == "thu"))
    assert "were left out" in stats.description
    assert stats.seed is None


def test_number_series_are_categories_in_ascending_order():
    chart = hx.pointplot(TIPS, x="day", y="tip", series="size", dodge=True, errorbar=("sd", 1))
    points, errors, lines = marks(chart)
    assert points["dodge"] is True and errors["dodge"] is True and lines["dodge"] is True
    assert table(chart)["size"]["dictionary"] == ["1", "2", "3", "4"]
    assert "±1 standard deviation" in chart.to_spec()[0]["description"]


def test_lineplot_keeps_time_x():
    stamps = np.array(["2026-01-01", "2026-01-01", "2026-01-02"], dtype="datetime64[ms]")
    chart = hx.lineplot({"t": stamps, "v": [1.0, 3.0, 5.0]}, x="t", y="v", errorbar=None)
    assert table(chart)["t"]["type"] == "time"
    assert hx.statistics(chart).tables["estimates"]["v"].tolist() == [2.0, 5.0]


def test_orders_of_numbers_and_times_name_levels_by_value():
    data = {"size": [1.0, 2.0, 2.0, 3.0], "tip": [1.0, 2.0, 3.0, 4.0]}
    chart = hx.barplot(data, x="size", y="tip", order=[3, 1.0], errorbar=None)
    assert list(hx.statistics(chart).tables["estimates"]["size"]) == ["3", "1"]
    days = np.array(["2026-01-02", "2026-01-01"], dtype="datetime64[ms]")
    chart = hx.barplot({"day": days, "v": [1.0, 2.0]}, x="day", y="v", errorbar=None)
    assert list(hx.statistics(chart).tables["estimates"]["day"]) == ["2026-01-01", "2026-01-02"]
    ordered = hx.barplot(
        {"day": days, "v": [1.0, 2.0]}, x="day", y="v", order=[days[0]], errorbar=None
    )
    assert list(hx.statistics(ordered).tables["estimates"]["day"]) == ["2026-01-02"]


def test_seeds_are_0_by_default_or_drawn_and_recorded_for_none():
    assert hx.statistics(hx.barplot(TIPS, x="day", y="tip")).seed == 0
    first = hx.barplot(TIPS, x="day", y="tip", seed=None)
    seed = hx.statistics(first).seed
    assert isinstance(seed, int) and f"seed {seed}" in first.to_spec()[0]["description"]
    again = hx.barplot(TIPS, x="day", y="tip", seed=seed)
    assert np.array_equal(
        hx.statistics(first).tables["estimates"]["low"],
        hx.statistics(again).tables["estimates"]["low"],
    )


def test_lineplot_aggregates_x_values_with_a_band_per_series():
    t = np.repeat(np.arange(10.0), 6)
    data = {"t": t, "g": np.tile(["a", "b"], 30), "v": np.sin(t) + RNG.normal(0, 0.1, 60)}
    chart = hx.lineplot(data, x="t", y="v", series="g", seed=1)
    band, line = marks(chart)
    assert band["type"] == "area" and band["series"] == line["series"] == "g"
    # The bands read the lines' table: a band and its line stand for one value.
    assert band["data"] == line["data"]
    svg = chart.to_svg()
    assert svg.count(">a</text>") == 1 and svg.count(">b</text>") == 1
    estimates = hx.statistics(chart).tables["estimates"]
    assert len(estimates["t"]) == 20 and estimates["n"].tolist() == [3.0] * 20
    raw = hx.lineplot(data, x="t", y="v", series="g", estimator=None, errorbar=None)
    assert [mark["type"] for mark in marks(raw)] == ["line"]
    with pytest.raises(ValueError, match="lineplot errorbar: intervals require an estimator; "):
        hx.lineplot(data, x="t", y="v", estimator=None)
    bars = hx.lineplot(data, x="t", y="v", error_style="bars", errorbar=("se", 1))
    assert [mark["type"] for mark in marks(bars)] == ["errorbar", "line"]
    with pytest.raises(ValueError, match='lineplot error_style: expected "band" or "bars"'):
        hx.lineplot(data, x="t", y="v", error_style="ci")  # type: ignore[arg-type]


def test_color_splits_series_before_statistics():
    t = np.repeat(np.arange(4.0), 4)
    data = {"t": t, "g": np.tile(["a", "b"], 8), "v": t + np.tile([0.0, 10.0], 8)}
    by_color = hx.lineplot(data, x="t", y="v", color="g", seed=1)
    assert marks(by_color) == marks(hx.lineplot(data, x="t", y="v", series="g", seed=1))
    # One estimate per series and x, not one per x across both.
    assert len(hx.statistics(by_color).tables["estimates"]["t"]) == 8
    with pytest.raises(hg.ChartError, match="lineplot color: colors the series, so it names"):
        hx.lineplot(data, x="t", y="v", series="g", color="t")


# Fits ------------------------------------------------------------------------------


def test_regplot_fits_a_line_with_a_bootstrap_band_per_series():
    x = RNG.uniform(0, 10, 80)
    data = {"x": x, "y": 2 * x + RNG.normal(0, 1, 80), "g": np.repeat(["a", "b"], 40)}
    chart = hx.regplot(data, x="x", y="y", series="g", seed=5)
    kinds = [mark["type"] for mark in marks(chart)]
    assert kinds == ["point", "area", "line"]
    # Points, bands, and fits of one level are one legend entry.
    svg = chart.to_svg()
    assert svg.count(">a</text>") == 1 and svg.count(">b</text>") == 1
    stats = hx.statistics(chart)
    coefficients = stats.tables["coefficients"]
    for group, rows in enumerate((slice(0, 40), slice(40, 80))):
        slope, intercept = np.polyfit(x[rows], data["y"][rows], 1)
        assert coefficients["x^1"][group] == pytest.approx(slope, rel=1e-9)
        assert coefficients["x^0"][group] == pytest.approx(intercept, rel=1e-9)
    fit = stats.tables["fit"]
    assert np.all(fit["low"] <= fit["y"]) and np.all(fit["y"] <= fit["high"])
    assert "seed 5" in stats.description


def test_regplot_lowess_and_polynomials():
    x = np.linspace(0, 6, 50)
    data = {"x": x, "y": np.sin(x)}
    lowess = hx.regplot(data, x="x", y="y", lowess=True)
    assert [mark["type"] for mark in marks(lowess)] == ["point", "line"]
    assert hx.statistics(lowess).seed is None
    assert "lowess" in hx.statistics(lowess).description
    curved = hx.regplot(data, x="x", y="y", order=3, ci=None, scatter=False, grid_size=20)
    assert [mark["type"] for mark in marks(curved)] == ["line"]
    assert len(hx.statistics(curved).tables["fit"]["x"]) == 20
    with pytest.raises(ValueError, match="regplot lowess: order and lowess each choose the fit"):
        hx.regplot(data, x="x", y="y", lowess=True, order=2)
    one = hx.regplot({"x": [1.0, 1.0], "y": [2.0, 3.0]}, x="x", y="y")
    assert "had no fit" in hx.statistics(one).description


LINE = {"x": np.linspace(0, 6, 150), "y": 1 + 2 * np.linspace(0, 6, 150)}
#: A line over minutes of epoch milliseconds.
MINUTES = {"x": 1.7e12 + 60_000 * np.arange(150), "y": np.arange(150.0)}


@pytest.mark.parametrize("order", [1, 3, 20, 26])
def test_polynomial_fits_of_a_line_are_the_line(order):
    for data, line in ((LINE, lambda x: 1 + 2 * x), (MINUTES, lambda x: (x - 1.7e12) / 60_000)):
        # What overflows on the way is no warning.
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            fitted = hx.regplot(data, x="x", y="y", order=order, ci=None, grid_size=101)
            left = hx.residplot(data, x="x", y="y", order=order)
        fit = hx.statistics(fitted).tables["fit"]
        assert np.allclose(fit["y"], line(np.asarray(fit["x"])), rtol=0, atol=1e-6)
        assert np.allclose(hx.statistics(left).tables["residuals"]["residual"], 0, atol=1e-6)
        coefficients = hx.statistics(fitted).tables["coefficients"]
        assert np.isfinite([coefficients[f"x^{power}"][0] for power in range(order + 1)]).all()


@pytest.mark.parametrize("count, last", [(12, 50.0), (15, 30.0)])
def test_fits_through_points_that_leave_the_curve_between_them_loose_are_refused(count, last):
    # The solver counts every term, though the curve would miss the line between points.
    x = np.r_[np.arange(float(count)), last]
    data = {"x": x, "y": 1 + 2 * x}
    for name, options in (("regplot", {"ci": None}), ("residplot", {})):
        with pytest.raises(hg.ChartError, match=f"^{name} order: floats tell") as raised:
            getattr(hx, name)(data, x="x", y="y", order=count, **options)
        assert raised.value.path == "order"
    # A lower order that is drawn is the line all the way.
    chart = hx.regplot(data, x="x", y="y", order=5, grid_size=101, ci=None)
    fit = hx.statistics(chart).tables["fit"]
    assert np.allclose(fit["y"], 1 + 2 * np.asarray(fit["x"]), rtol=0, atol=1e-6)


def test_fits_floats_cannot_hold_are_refused_at_order():
    years = np.arange(2000.0, 2150.0)
    wave = {"x": years, "y": np.sin(years)}
    apart = (
        r"order: floats tell \d+ of the 101 terms of an order-100 fit in x apart, .*; lower order$"
    )
    for data in (LINE, wave, MINUTES):
        for name, options in (("regplot", {"ci": None}), ("residplot", {})):
            with pytest.raises(hg.ChartError, match=f"^{name} {apart}") as raised:
                getattr(hx, name)(data, x="x", y="y", order=100, **options)
            assert raised.value.path == "order"
    # Fits floats hold in x's own scale, whose coefficients of powers of x they do not.
    for scale in (1e11, 1e-14):
        far = {"x": scale * np.arange(150.0), "y": np.sin(np.arange(150.0))}
        with pytest.raises(
            hg.ChartError, match="an order-27 fit in x passes a float's range; lower"
        ):
            hx.regplot(far, x="x", y="y", order=27, ci=None)
        assert marks(hx.residplot(far, x="x", y="y", order=27))
    # So is a highest coefficient below the floats held in full.
    wide = np.linspace(-1, 1, 151)
    with pytest.raises(hg.ChartError, match="an order-3 fit in x passes a float's range; lower"):
        hx.regplot({"x": 5e107 * wide, "y": wide**3}, x="x", y="y", order=3, ci=None)
    huge = {"x": [0.0, 1e200, 3e200], "y": [0.0, 1.0, 2.0]}
    with pytest.raises(hg.ChartError, match="order-1 fit in x passes a float's range; rescale x"):
        hx.residplot(huge, x="x", y="y")
    light = {"x": [0.0, 1.0], "y": [0.0, 1.0], "w": [1.0, 1e-40]}
    with pytest.raises(hg.ChartError, match="1 of the 2 terms .* give its rows weights closer"):
        hx.regplot(light, x="x", y="y", weight="w", ci=None)


def test_grids_and_residuals_past_floats_are_refused_at_their_column():
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        with pytest.raises(hg.ChartError, match='"a" spans more than a float\'s range') as raised:
            hx.regplot({"a": [-1e308, 1e308], "b": [0.0, 1.0]}, x="a", y="b", ci=None)
        assert raised.value.path == "x"
        tall = {"a": [0.0, 1.0, 2.0], "b": [1.5e308, -1.5e308, 1.5e308]}
        with pytest.raises(hg.ChartError, match='"b" spans more than .*; rescale it') as raised:
            hx.residplot(tall, x="a", y="b")
        assert raised.value.path == "y"


@pytest.mark.parametrize("name", ["regplot", "residplot"])
def test_fits_take_orders_from_1_to_100(name):
    message = f"^{name} order: expected a whole number from 1 to 100; received "
    for order, received in (
        (0, "0"),
        (101, "101"),
        (10**400, "1000"),
        (10**5000, "a whole number"),
    ):
        with pytest.raises(hg.ChartError, match=message + received) as raised:
            getattr(hx, name)(LINE, x="x", y="y", order=order)
        assert raised.value.path == "order"


def test_residplot_draws_residuals_around_zero():
    x = np.linspace(0, 10, 40)
    data = {"x": x, "y": 3 + 2 * x + np.sin(x)}
    chart = hx.residplot(data, x="x", y="y", lowess=True)
    rule, points, line = marks(chart)
    assert rule["type"] == "rule" and rule["y"] == 0
    assert points["type"] == "point" and line["type"] == "line"
    residuals = hx.statistics(chart).tables["residuals"]["residual"]
    slope, intercept = np.polyfit(x, data["y"], 1)
    assert np.allclose(residuals, data["y"] - (slope * x + intercept), atol=1e-9)


# Inputs and edge cases ---------------------------------------------------------------


def test_missing_values_are_left_out_and_counted():
    data = {
        "day": ["thu", None, "fri", "fri", "thu"],
        "tip": [1.0, 2.0, float("nan"), 4.0, 5.0],
    }
    chart = hx.barplot(data, x="day", y="tip", errorbar=None)
    stats = hx.statistics(chart)
    assert stats.dropped == 2
    assert stats.tables["estimates"]["tip"].tolist() == [3.0, 4.0]
    assert "2 rows missing day or tip were left out." in stats.description


@pytest.mark.parametrize("library", ["pandas", "polars", "pyarrow"])
def test_dataframes_of_every_kind(library):
    module = pytest.importorskip(library)
    if library == "pyarrow":
        frame = module.table(TIPS)
    else:
        frame = module.DataFrame(TIPS)
    chart = hx.barplot(frame, x="day", y="tip", series="sex", seed=2)
    reference = hx.barplot(TIPS, x="day", y="tip", series="sex", seed=2)
    ours, theirs = (
        hx.statistics(chart).tables["estimates"],
        hx.statistics(reference).tables["estimates"],
    )
    for name in ("tip", "low", "high"):
        assert np.allclose(ours[name], theirs[name])


def test_pandas_categoricals_keep_their_order():
    pd = pytest.importorskip("pandas")
    frame = pd.DataFrame(TIPS)
    frame["day"] = pd.Categorical(frame["day"], categories=["thu", "fri", "sat", "sun"])
    chart = hx.barplot(frame, x="day", y="tip", errorbar=None)
    assert table(chart)["day"]["dictionary"] == ["thu", "fri", "sat", "sun"]


def test_facets_palette_and_options_pass_through():
    chart = hx.barplot(
        TIPS,
        x="day",
        y="tip",
        facet_column="sex",
        palette=["#111111", "#222222"],
        title="Tips",
        width=500,
        theme="dark",
        errorbar=None,
    )
    spec, _ = chart.to_spec()
    assert spec["facet"] == {"column": "sex"}
    assert spec["theme"] == {"extends": "dark", "tokens": {"palette": ["#111111", "#222222"]}}
    assert spec["title"] == "Tips" and spec["width"] == 500
    with pytest.raises(ValueError, match="barplot facet: express computes statistics per panel"):
        hx.barplot(TIPS, x="day", y="tip", facet_column="sex", facet="day")
    described = hx.barplot(TIPS, x="day", y="tip", description="Tips by day.", errorbar=None)
    assert described.to_spec()[0]["description"].startswith("Tips by day. Bars show")


def test_mistakes_are_refused_with_the_column_or_option_named():
    with pytest.raises(hg.ChartError, match="no column 'tips'"):
        hx.barplot(TIPS, x="day", y="tips")
    with pytest.raises(hg.ChartError, match="holds category values; expected number"):
        hx.barplot(TIPS, x="day", y="sex")
    with pytest.raises(ValueError, match="barplot errorbar: expected the method"):
        hx.barplot(TIPS, x="day", y="tip", errorbar=("iqr", 50))
    with pytest.raises(
        ValueError, match="barplot errorbar: expected a ci level from above 0 to 100"
    ):
        hx.barplot(TIPS, x="day", y="tip", errorbar=("ci", 120))
    with pytest.raises(ValueError, match="seed: expected a whole number"):
        hx.barplot(TIPS, x="day", y="tip", seed=-1)
    with pytest.raises(ValueError, match="barplot series: column 'day' is the category axis"):
        hx.barplot(TIPS, x="day", y="tip", series="day")
    with pytest.raises(ValueError, match='barplot estimator: expected "mean", "median", "sum"'):
        hx.barplot(TIPS, x="day", y="tip", estimator="mode")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="not made by a herceg.express function"):
        hx.statistics(hg.Chart(TIPS).bar(x="day", y="tip"))


# Distributions ----------------------------------------------------------------------

PENGUINS_N = 300
_species = RNG.choice(["Adelie", "Gentoo", "Chinstrap"], PENGUINS_N)
PENGUINS = {
    "species": _species,
    "flipper": np.round(
        np.where(
            _species == "Adelie",
            RNG.normal(190, 6, PENGUINS_N),
            np.where(
                _species == "Gentoo", RNG.normal(217, 6, PENGUINS_N), RNG.normal(196, 7, PENGUINS_N)
            ),
        ),
        1,
    ),
    "sex": RNG.choice(["f", "m"], PENGUINS_N),
}
PENGUINS["mass"] = PENGUINS["flipper"] * 20 + RNG.normal(0, 300, PENGUINS_N)


def _seaborn_axes():
    matplotlib = pytest.importorskip("matplotlib")
    matplotlib.use("Agg")
    pytest.importorskip("seaborn")
    import matplotlib.pyplot as plt

    plt.close("all")
    return plt


def _lines_by_x(ax):
    return [line.get_xydata() for line in ax.lines]


def _matches(grid, values, curves):
    """Whether one of seaborn's lines runs through these points."""
    return any(
        len(curve) == len(grid)
        and np.allclose(curve[:, 0], grid, rtol=1e-9)
        and np.allclose(curve[:, 1], values, rtol=1e-6, atol=1e-9)
        for curve in curves
    )


def test_tooltip_fields_are_refused_by_charts_of_computed_tables():
    with pytest.raises(ValueError, match=r"^barplot tooltip fields: express charts draw tables"):
        hx.barplot(TIPS, x="day", y="tip", tooltip=hg.Tooltip(fields=["size"]))


def test_options_a_function_does_not_take_are_refused_by_its_name():
    with pytest.raises(
        TypeError, match=r"^stripplot hue: no such option; did you mean 'series'\?$"
    ):
        hx.stripplot(TIPS, x="day", y="tip", hue="sex")
    with pytest.raises(
        TypeError, match=r"^barplot col: no such option; did you mean 'facet_column'\?$"
    ):
        hx.barplot(TIPS, x="day", y="tip", col="sex")
    with pytest.raises(
        TypeError, match=r"^histplot bogus: no such option; see help\(herceg.express.histplot\)"
    ):
        hx.histplot(TIPS, x="tip", bogus=3)


def test_histplot_kde_overlays_match_seaborns_lines():
    plt = _seaborn_axes()
    import pandas as pd
    import seaborn as sns

    frame = pd.DataFrame(PENGUINS)
    for normalize, cumulative, common_norm in (
        ("count", False, False),
        ("density", False, True),
        ("density", False, False),
        ("percent", True, True),
    ):
        chart = hx.histplot(
            frame,
            x="flipper",
            series="species",
            normalize=normalize,
            cumulative=cumulative,
            common_norm=common_norm,
            kde=True,
        )
        kde = hx.statistics(chart).tables["kde"]
        ax = sns.histplot(
            frame,
            x="flipper",
            hue="species",
            stat=normalize,
            cumulative=cumulative,
            common_norm=common_norm,
            kde=True,
        )
        curves = _lines_by_x(ax)
        for level in ("Adelie", "Gentoo", "Chinstrap"):
            rows = kde["species"] == level
            assert _matches(kde["flipper"][rows], kde["density"][rows], curves), (normalize, level)
        plt.close("all")


def test_count_axes_tick_whole_numbers_where_counts_are_whole():
    def ticks(chart: hg.Chart, axis: str = "y") -> Any:
        spec, _ = chart.to_spec()
        return spec.get(axis, {}).get("ticks")

    whole = {"finest": 1}
    # Rows counted, along y or x: whole numbers.
    assert ticks(hx.histplot(PENGUINS, x="flipper")) == whole
    assert ticks(hx.histplot(PENGUINS, y="flipper"), "x") == whole
    assert ticks(hx.histplot(PENGUINS, x="flipper", cumulative=True)) == whole
    assert ticks(hx.histplot(PENGUINS, x="flipper", series="species", multiple="stack")) == whole
    assert ticks(hx.ecdfplot(PENGUINS, x="flipper", normalize="count")) == whole
    # Weights, densities, shares, and a log axis' powers of ten: no floor.
    assert ticks(hx.histplot(PENGUINS, x="flipper", normalize="density")) is None
    assert ticks(hx.histplot(PENGUINS, x="flipper", series="species", multiple="fill")) is None
    assert ticks(hx.ecdfplot(PENGUINS, x="flipper")) is None
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        weighted = hx.histplot(PENGUINS, x="flipper", weight="mass")
    assert ticks(weighted) is None
    log = hx.histplot(PENGUINS, x="flipper", y_axis=hg.AxisOptions(type="log"))
    assert ticks(log) is None
    # The caller's own ticks stand.
    assert ticks(hx.histplot(PENGUINS, x="flipper", y_axis={"ticks": 3})) == 3
    # A few rows count to whole numbers alone.
    few = hx.histplot({"n": [1.0, 2.0, 2.0]}, x="n", bins=2, width=400, height=300)
    root = ET.fromstring(few.to_svg())
    numbers = [
        text.text
        for text in root.iter("{http://www.w3.org/2000/svg}text")
        if text.get("text-anchor") == "end" and re.fullmatch(r"-?[\d.]+", text.text or "")
    ]
    assert numbers and all("." not in number for number in numbers)


def test_histplot_layouts_orientation_and_refusals():
    stacked = hx.histplot(PENGUINS, x="flipper", series="species", multiple="stack")
    assert marks(stacked)[0]["stack"] is True
    dodged = hx.histplot(PENGUINS, y="flipper", series="species", multiple="dodge", binwidth=5)
    (mark,) = marks(dodged)
    assert mark["y"] == "flipper" and mark["dodge"] is True
    assert np.allclose(np.diff(mark["bins"]), 5)
    spec, _ = dodged.to_spec()
    assert spec["x"]["title"] == "Count" and spec["y"]["title"] == "flipper"
    discrete = hx.histplot({"n": [1, 2, 2, 5]}, x="n", discrete=True)
    assert marks(discrete)[0]["bins"] == [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]
    with pytest.raises(ValueError, match="histplot x: give x or y, one of them"):
        hx.histplot(PENGUINS)
    with pytest.raises(ValueError, match="layered bars only"):
        hx.histplot(PENGUINS, x="flipper", series="species", multiple="stack", kde=True)
    # Densities over horizontal bars run along y.
    horizontal = marks(hx.histplot(PENGUINS, y="flipper", kde=True))
    assert horizontal[1]["type"] == "line" and horizontal[1]["orient"] == "y"
    assert horizontal[1]["y"] == "flipper" and horizontal[1]["x"] == "density"
    for refused in ("proportion", "stat"):
        with pytest.raises(
            ValueError,
            match=f'histplot normalize: expected "count", "frequency", "probability", "percent", '
            f'or "density"; received "{refused}"',
        ):
            hx.histplot(PENGUINS, x="flipper", normalize=refused)  # type: ignore[arg-type]
    with pytest.raises(ValueError, match='histplot kde_options: unknown "bandwidth"'):
        hx.histplot(PENGUINS, x="flipper", kde=True, kde_options={"bandwidth": 1})  # type: ignore[typeddict-unknown-key]
    sparse = hx.histplot(PENGUINS, x="flipper", kde=True, kde_options={"grid_size": 30})
    assert len(hx.statistics(sparse).tables["kde"]["flipper"]) == 30


def test_kdeplot_matches_seaborns_curves():
    plt = _seaborn_axes()
    import pandas as pd
    import seaborn as sns

    frame = pd.DataFrame(PENGUINS)
    for kwargs in (
        {"common_norm": True},
        {"bw_method": "silverman", "bw_adjust": 0.5, "cut": 1, "common_norm": False},
        {"common_norm": False, "cumulative": True},
    ):
        chart = hx.kdeplot(frame, x="flipper", series="species", grid_size=50, **kwargs)
        density = hx.statistics(chart).tables["density"]
        ax = sns.kdeplot(frame, x="flipper", hue="species", gridsize=50, **kwargs)
        curves = _lines_by_x(ax)
        for level in ("Adelie", "Gentoo", "Chinstrap"):
            rows = density["species"] == level
            assert _matches(density["flipper"][rows], density["density"][rows], curves), level
        plt.close("all")
    filled = hx.kdeplot(frame, x="flipper", filled=True)
    assert [mark["type"] for mark in marks(filled)] == ["area"]
    assert [mark["type"] for mark in marks(hx.kdeplot(frame, x="flipper"))] == ["line"]
    # Densities of y run along y, as Seaborn's do.
    along = hx.kdeplot(frame, y="flipper", series="species", grid_size=50, common_norm=True)
    assert [(m["type"], m["orient"]) for m in marks(along)] == [("line", "y")]
    density = hx.statistics(along).tables["density"]
    ax = sns.kdeplot(frame, y="flipper", hue="species", gridsize=50, common_norm=True)
    # Seaborn's lines run (density, value): its x is our density.
    curves = [curve[:, ::-1] for curve in _lines_by_x(ax)]
    for level in ("Adelie", "Gentoo", "Chinstrap"):
        rows = density["species"] == level
        assert _matches(density["flipper"][rows], density["density"][rows], curves), level
    plt.close("all")
    spec, _ = along.to_spec()
    assert spec["x"]["title"] == "Density" and spec["y"]["title"] == "flipper"
    assert marks(hx.kdeplot(frame, y="flipper", filled=True))[0]["type"] == "area"


def test_bivariate_kde_draws_contours_at_seaborns_levels():
    stats = pytest.importorskip("scipy.stats")
    chart = hx.kdeplot(PENGUINS, x="flipper", y="mass", grid_size=30)
    (contours,) = marks(chart)
    assert contours["type"] == "contour" and contours["color"] == "density"
    assert "variant" not in contours
    density = hx.statistics(chart).tables["density"]
    kde = stats.gaussian_kde(np.vstack([PENGUINS["flipper"], PENGUINS["mass"]]))
    expected = kde(np.vstack([density["flipper"], density["mass"]]))
    assert np.allclose(density["density"], expected, rtol=1e-9, atol=1e-15)
    # One panel's grid travels as a matrix.
    spec, buffers = chart.to_spec()
    assert spec["data"]["data"]["matrix"] == {"x": "flipper", "y": "mass"}
    assert sorted(len(b) for b in buffers) == [30 * 8, 30 * 8, 900 * 8]
    filled = hx.kdeplot(PENGUINS, x="flipper", y="mass", grid_size=30, filled=True, levels=4)
    (bands,) = marks(filled)
    assert bands["variant"] == "bands" and len(bands["thresholds"]) == 4
    assert "Bands show the bivariate Gaussian kernel density" in filled.to_spec()[0]["description"]
    faceted = hx.kdeplot(PENGUINS, x="flipper", y="mass", facet_column="sex", grid_size=20)
    assert faceted.to_spec()[0]["facet"] == {"column": "sex"}
    assert "resolved over every panel's density" in faceted.to_spec()[0]["description"]
    with pytest.raises(ValueError, match="facet by facet_row or facet_column instead"):
        hx.kdeplot(PENGUINS, x="flipper", y="mass", series="species")
    with pytest.raises(ValueError, match="kdeplot levels: expected iso-proportions from 0 to 1"):
        hx.kdeplot(PENGUINS, x="flipper", y="mass", levels=[0.5, 1.5])
    with pytest.raises(ValueError, match="kdeplot thresh: expected a proportion from 0 to 1"):
        hx.kdeplot(PENGUINS, x="flipper", y="mass", thresh=2)
    with pytest.raises(ValueError, match="kdeplot levels: sets the contours of a bivariate"):
        hx.kdeplot(PENGUINS, x="flipper", levels=5)
    with pytest.raises(ValueError, match="kdeplot levels: filled contours need two levels"):
        hx.kdeplot(PENGUINS, x="flipper", y="mass", levels=1, filled=True)


def test_bivariate_kde_levels_match_seaborns():
    pytest.importorskip("seaborn")
    from seaborn._statistics import KDE
    from seaborn.distributions import _DistributionPlotter

    rng = np.random.default_rng(11)
    x = rng.normal(size=400)
    y = 0.6 * x + rng.gamma(2.0, size=400)
    for levels, thresh in ((10, 0.05), (5, 0.2), ([0.1, 0.5, 0.9], 0.05)):
        chart = hx.kdeplot({"x": x, "y": y}, x="x", y="y", levels=levels, thresh=thresh)
        found = hx.statistics(chart).tables
        density, (xs, ys) = KDE(gridsize=200, cut=3)(x, y)
        assert np.allclose(found["density"]["x"][:200], xs, rtol=1e-12)
        assert np.allclose(found["density"]["density"], density.ravel(), rtol=1e-9, atol=1e-15)
        proportions = np.linspace(thresh, 1, levels) if isinstance(levels, int) else levels
        expected = _DistributionPlotter._quantile_to_level(None, density, proportions)
        assert np.allclose(found["levels"]["density"], expected, rtol=1e-9, atol=1e-15)
        (contours,) = marks(chart)
        assert contours["thresholds"] == sorted(set(found["levels"]["density"].tolist()))


def test_bivariate_histplot_counts_as_numpy_does():
    rng = np.random.default_rng(5)
    x = rng.normal(size=600)
    y = 2 * x + rng.normal(size=600)
    w = rng.uniform(0, 2, size=600)
    chart = hx.histplot({"x": x, "y": y, "w": w}, x="x", y="y", weight="w", bins=(12, 8))
    tables = hx.statistics(chart).tables
    counts, x_edges, y_edges = np.histogram2d(
        x,
        y,
        bins=[np.histogram_bin_edges(x, 12, weights=w), np.histogram_bin_edges(y, 8, weights=w)],
        weights=w,
    )
    assert np.allclose(tables["x edges"]["edges"], x_edges)
    assert np.allclose(tables["y edges"]["edges"], y_edges)
    filled = counts > 0
    assert np.allclose(np.sort(tables["cells"]["count"]), np.sort(counts[filled]))
    (cells,) = marks(chart)
    assert cells["type"] == "histogram" and cells["x"] == "x" and cells["y"] == "y"
    assert cells["bins"]["x"] == [float(e) for e in x_edges]
    assert cells["weight"] == "w"
    # Weights leave NumPy no "auto" bin count: ten bins each way, with Seaborn's warning.
    with pytest.warns(UserWarning, match='"auto" bins cannot follow weights'):
        weighted = hx.histplot({"x": x, "y": y, "w": w}, x="x", y="y", weight="w")
    edges = hx.statistics(weighted).tables
    assert len(edges["x edges"]["edges"]) == len(edges["y edges"]["edges"]) == 11
    one = hx.histplot({"x": x, "y": y}, x="x", y="y", binwidth=(0.5, 1), normalize="density")
    assert marks(one)[0]["normalize"] == "density"
    # Bins past the mark's limit are refused before cells are counted.
    with pytest.raises(ValueError, match="histplot bins: expected at most 1000 bins"):
        hx.histplot({"x": x, "y": y}, x="x", y="y", bins=(10_000, 10_000))
    with pytest.raises(ValueError, match="histplot binwidth: steps of 1e-06 from"):
        hx.histplot({"x": x, "y": y}, x="x", y="y", binwidth=(1e-6, 1))
    with pytest.raises(ValueError, match="histplot series: a bivariate histplot counts one"):
        hx.histplot(PENGUINS, x="flipper", y="mass", series="species")
    with pytest.raises(ValueError, match="histplot kde: for histograms of x or y alone"):
        hx.histplot(PENGUINS, x="flipper", y="mass", kde=True)
    with pytest.raises(ValueError, match="histplot colors: colors the cells of a bivariate"):
        hx.histplot(PENGUINS, x="flipper", colors="viridis")


def test_ecdfplot_steps_match_seaborn():
    plt = _seaborn_axes()
    import pandas as pd
    import seaborn as sns

    frame = pd.DataFrame(PENGUINS)
    for normalize, complementary in (("probability", False), ("count", True), ("percent", False)):
        chart = hx.ecdfplot(
            frame, x="flipper", series="species", normalize=normalize, complementary=complementary
        )
        steps = hx.statistics(chart).tables["ecdf"]
        share = normalize.capitalize()
        stat = {"probability": "proportion"}.get(normalize, normalize)
        ax = sns.ecdfplot(frame, x="flipper", hue="species", stat=stat, complementary=complementary)
        for curve in _lines_by_x(ax):
            finite = curve[np.isfinite(curve[:, 0])]
            # Seaborn's last point at each value is the step's height there.
            heights = {x: y for x, y in finite}
            level = next(
                lv
                for lv in ("Adelie", "Gentoo", "Chinstrap")
                if np.isclose(steps["flipper"][steps["species"] == lv][-1], finite[-1, 0])
                and len(np.unique(steps["flipper"][steps["species"] == lv])) == len(heights)
            )
            rows = steps["species"] == level
            ours = dict(zip(steps["flipper"][rows], steps[share][rows], strict=True))
            assert set(ours) == set(heights)
            assert np.allclose([ours[x] for x in heights], list(heights.values()), rtol=1e-12)
        plt.close("all")
    # Steps of y run along y: each value's share holds up to the next value.
    along = hx.ecdfplot(PENGUINS, y="flipper", series="species")
    (steps_y,) = marks(along)
    assert steps_y["orient"] == "y" and steps_y["curve"] == "step-after"
    assert steps_y["x"] == "Probability" and steps_y["y"] == "flipper"
    assert "<path" in along.to_svg()
    ax = sns.ecdfplot(frame, y="flipper", hue="species")
    steps = hx.statistics(along).tables["ecdf"]
    for curve in _lines_by_x(ax):
        finite = curve[np.isfinite(curve[:, 1])]
        # Seaborn's lines run (share, value); the last share at each value is its step.
        heights = {value: share for share, value in finite}
        level = next(
            lv
            for lv in ("Adelie", "Gentoo", "Chinstrap")
            if len(np.unique(steps["flipper"][steps["species"] == lv])) == len(heights)
            and np.isclose(steps["flipper"][steps["species"] == lv][-1], finite[-1, 1])
        )
        rows = steps["species"] == level
        ours = dict(zip(steps["flipper"][rows], steps["Probability"][rows], strict=True))
        assert np.allclose([ours[v] for v in heights], list(heights.values()), rtol=1e-12)
    plt.close("all")
    # Every point read is an observation's step: [1, 2, 3] reads 1/3 first, a lone value 1.
    for sample, complementary, first in (
        ([1.0, 2.0, 3.0], False, 1 / 3),
        ([1.0, 2.0, 3.0], True, 2 / 3),
        ([5.0], False, 1.0),
    ):
        ecdf = hx.statistics(hx.ecdfplot({"v": sample}, x="v", complementary=complementary))
        assert list(ecdf.tables["ecdf"]["v"]) == sample
        assert ecdf.tables["ecdf"]["Probability"][0] == pytest.approx(first)
    # A level of one distinct value has no step: it shows as a point, the others as steps.
    mixed = hx.ecdfplot(
        {"v": [5.0, 5.0, 1.0, 2.0], "g": ["a", "a", "b", "b"]},
        x="v",
        series="g",
        series_order=["a", "b"],
        palette=["#ff0000", "#0000ff"],
    )
    dot, line = marks(mixed)
    assert (dot["type"], dot["label"]) == ("point", "a")
    assert (line["type"], line["label"]) == ("line", "b")
    # Levels keep their order and colors whichever draw as points.
    svg = mixed.to_svg()
    assert svg.index(">a</text>") < svg.index(">b</text>")
    assert '#ff0000"/><text' in svg.split(">a</text>")[0][-120:]
    assert "<circle" in mixed.to_svg() or "<path" in mixed.to_svg()
    assert "shows as a point" in hx.statistics(mixed).description
    with pytest.raises(ValueError, match='ecdfplot normalize: expected "probability"'):
        hx.ecdfplot(PENGUINS, x="flipper", normalize="proportion")  # type: ignore[arg-type]


def test_strip_box_and_violin_plots():
    strip = hx.stripplot(PENGUINS, x="species", y="flipper", series="sex", dodge=True, seed=4)
    (points,) = marks(strip)
    assert points["dodge"] is True and points["jitter"] == {"width": 0.5, "seed": 4}
    assert points["series"] == "sex"
    assert hx.statistics(strip).seed == 4
    assert "50% of each series' slot in the category" in hx.statistics(strip).description
    plain = hx.stripplot(PENGUINS, x="flipper", y="species", jitter=False)
    assert "jitter" not in marks(plain)[0] and hx.statistics(plain).seed is None
    box = hx.boxplot(PENGUINS, x="species", y="flipper", series="sex", whiskers=2, notch=True)
    (mark,) = marks(box)
    assert mark["whiskers"] == 2.0 and mark["notch"] is True and mark["series"] == "sex"
    boxes = hx.statistics(box).tables["boxes"]
    adelie = np.sort(
        PENGUINS["flipper"][(PENGUINS["species"] == "Adelie") & (PENGUINS["sex"] == "f")]
    )
    row = (boxes["species"] == "Adelie") & (boxes["sex"] == "f")
    q1, median, q3 = np.percentile(adelie, [25, 50, 75])
    assert boxes["q1"][row][0] == pytest.approx(q1) and boxes["median"][row][0] == pytest.approx(
        median
    )
    inside = adelie[(adelie >= q1 - 2 * (q3 - q1)) & (adelie <= q3 + 2 * (q3 - q1))]
    assert boxes["low"][row][0] == inside[0] and boxes["high"][row][0] == inside[-1]
    summary = hx.boxplot(PENGUINS, x="species", y="flipper", outliers=False)
    (mark,) = marks(summary)
    assert mark["outliers"] is False and mark["y"] == "flipper"
    violin = hx.violinplot(PENGUINS, x="flipper", y="species", bw_adjust=2)
    (mark,) = marks(violin)
    assert mark["type"] == "violin" and mark["x"] == "flipper"
    assert mark["bandwidth"] == {"method": "scott", "adjust": 2.0}
    assert mark["cut"] == 2 and mark["gridSize"] == 100 and mark["densityNorm"] == "area"
    assert "split" not in mark and "inner" not in mark
    halves = hx.violinplot(
        PENGUINS, x="species", y="flipper", series="sex", split=True, inner="quartiles"
    )
    (mark,) = marks(halves)
    assert mark["split"] is True and mark["inner"] == "quartiles"
    assert "each level of sex on one side" in hx.statistics(halves).description
    assert (
        marks(hx.violinplot(PENGUINS, x="species", y="flipper", inner="none"))[0]["inner"] == "none"
    )
    with pytest.raises(ValueError, match="needs a series of at most two levels; 'species' has 3"):
        hx.violinplot(PENGUINS, x="sex", y="flipper", series="species", split=True)
    two = hx.violinplot(
        PENGUINS,
        x="sex",
        y="flipper",
        series="species",
        series_order=["Adelie", "Gentoo"],
        split=True,
    )
    assert table(two)["species"]["dictionary"] == ["Adelie", "Gentoo"]
    with pytest.raises(ValueError, match="violinplot split: needs a series"):
        hx.violinplot(PENGUINS, x="species", y="flipper", split=True)
    for chart in (strip, box, summary, violin, halves, two):
        assert "<svg" in chart.to_svg()


def test_express_plots_draw_in_a_panel_of_another_chart():
    chart = hg.Chart(PENGUINS, height=600)
    left, right = chart.columns([2, 1])
    flippers = left.panel("flippers", title="Flippers")
    masses = right.panel("masses")
    drawn = hx.histplot(PENGUINS, x="flipper", series="species", panel=flippers)
    assert drawn is chart
    # The data by name, as by place.
    keyword = hg.Chart(PENGUINS)
    [only] = keyword.columns(1)
    assert hx.histplot(data=PENGUINS, x="flipper", panel=only.panel("bills")) is keyword
    hx.boxplot(PENGUINS, x="species", y="mass", panel=masses, y_axis=hg.AxisOptions(title="g"))
    spec, _ = chart.to_spec()
    assert {mark["panel"] for mark in spec["marks"]} == {"flippers", "masses"}
    # Each panel's statistics are its plot's.
    assert hx.statistics(chart, panel="flippers").function == "histplot"
    assert hx.statistics(chart, panel=masses).function == "boxplot"
    with pytest.raises(
        hg.ChartError, match="hx.statistics chart: the chart's express plots"
    ) as raised:
        hx.statistics(chart)
    assert raised.value.path == "chart"
    with pytest.raises(ValueError, match="no express plot in panel 'nope'"):
        hx.statistics(chart, panel="nope")
    # The panel takes the plot's axis titles where it has none.
    panels = {panel["id"]: panel for panel in spec["panels"]}
    assert panels["masses"]["y"]["title"] == "g"
    assert panels["flippers"]["title"] == "Flippers"
    # The species keep one color in both panels: the tables computed stand for the data.
    origins = {name: table.get("origin") for name, table in spec["data"].items()}
    assert set(origins.values()) - {None} <= set(spec["data"])
    # What sets the whole chart is the chart's.
    with pytest.raises(hg.ChartError, match="histplot zoom: sets the whole chart, and panel="):
        hx.histplot(PENGUINS, x="flipper", panel=flippers, zoom=True)
    with pytest.raises(hg.ChartError, match="histplot palette: colors every series of the chart"):
        hx.histplot(PENGUINS, x="flipper", panel=flippers, palette=["red"])
    with pytest.raises(hg.ChartError, match="pairplot panel: draws several panels"):
        hx.pairplot(PENGUINS, vars=["flipper", "mass"], panel=flippers)
    with pytest.raises(hg.ChartError, match="histplot panel: expected a panel of a chart"):
        hx.histplot(PENGUINS, x="flipper", panel="flippers")
    # A panel holds one express plot, whose data a live chart keeps from changing.
    with pytest.raises(hg.ChartError, match="panel 'flippers' has a plot of hx.histplot already"):
        hx.kdeplot(PENGUINS, x="flipper", panel=flippers)
    assert "<svg" in chart.to_svg()
    # A live chart does not compute its panels' plots again from new rows,
    # which a panel drawing the rows themselves would show.
    right.panel("rows").point(x="flipper", y="mass")
    pytest.importorskip("anywidget")
    widget = chart.widget()
    with pytest.raises(ValueError, match="the express plots in panels 'flippers', 'masses'"):
        widget.append({key: values[:1] for key, values in PENGUINS.items()})


# Markers ------------------------------------------------------------------------------

TURN = {"thu": "circle", "fri": "square", "sat": "triangle", "sun": "diamond"}
DAYS = pd.DataFrame({**TIPS, "day": pd.Categorical(TIPS["day"], categories=[*TURN])})
XY = {"x": "size", "y": "tip"}


@pytest.mark.parametrize(
    ("function", "options", "column", "shapes"),
    [
        (hx.lineplot, {**XY, "markers": True}, "day", TURN),
        (hx.lineplot, {**XY, "markers": True, "estimator": None, "errorbar": None}, "day", TURN),
        # Shapes follow the style where one is given, as dashes do.
        (
            hx.lineplot,
            {**XY, "style": "sex", "style_order": ["male", "female"], "markers": ["D", "s"]},
            "sex",
            {"male": "diamond", "female": "square"},
        ),
        (
            hx.pointplot,
            {"x": "sex", "y": "tip", "markers": list("os^D"), "series_order": [*TURN][::-1]},
            "day",
            {"sun": "circle", "sat": "square", "fri": "triangle", "thu": "diamond"},
        ),
        (
            hx.regplot,
            {**XY, "markers": dict(TURN, thu="x"), "ci": None},
            "day",
            dict(TURN, thu="x"),
        ),
        (hx.stripplot, {"x": "sex", "y": "tip", "markers": True}, "day", TURN),
        (hx.swarmplot, {"x": "sex", "y": "tip", "markers": True, "radius": 1}, "day", TURN),
        (hx.pairplot, {"vars": ["tip", "bill"], "markers": True}, "day", TURN),
        (hx.jointplot, {**XY, "markers": True}, "day", TURN),
    ],
)
def test_markers_give_each_level_its_shape(function, options, column, shapes):
    spec, _ = function(DAYS, series="day", **options).to_spec()
    [points] = {json.dumps(mark["symbol"]) for mark in spec["marks"] if mark["type"] == "point"}
    assert json.loads(points) == {"field": column, "scale": "markers"}
    assert spec["scales"]["markers"]["map"] == shapes


def test_markers_show_in_legends_and_hold_in_panels_and_subsets():
    # Of the days, one is left out: the others keep their shapes, and their lines.
    late = DAYS[DAYS["day"] != "thu"]
    chart = hg.Chart(late, width=800)
    left, right = chart.columns([1, 1])
    hx.pointplot(late, x="sex", y="tip", series="day", markers=True, panel=left.panel("a"))
    hx.lineplot(late, x="size", y="tip", series="day", markers=list("Dosx"), panel=right.panel("b"))
    spec, buffers = chart.to_spec()
    symbols = [mark["symbol"]["scale"] for mark in spec["marks"] if mark["type"] == "point"]
    assert [spec["scales"][scale]["map"]["fri"] for scale in symbols] == ["square", "circle"]
    [line] = [mark for mark in spec["marks"] if mark["type"] == "line" and mark["panel"] == "a"]
    codes = spec["data"][line["data"]]["columns"]["day"]["codes"]
    assert set(np.frombuffer(buffers[codes], "<i4")) == {1, 2, 3}
    # The one legend shows the shapes of the plot drawn first: a square, a triangle, a diamond.
    drawn = re.findall(r'<path [^>]*\bd="([^"]+Z)"[^>]*/><text [^>]*>(\w+)</text>', chart.to_svg())
    assert {label: path.count("L") for path, label in drawn} == {"fri": 3, "sat": 2, "sun": 3}
    assert next(path for path, label in drawn if label == "fri").startswith("M-4 -4")
    # A style's legend lists the day left out in the shape given for it, and
    # stands for the series' where they are one column.
    shapes = dict(TURN, thu="x")
    spec, _ = hx.lineplot(late, **XY, style="day", markers=shapes).to_spec()
    [guide] = spec["guides"]
    listed = {entry["label"]: entry["swatch"]["parts"][1]["symbol"] for entry in guide["entries"]}
    assert listed == shapes
    spec, _ = hx.lineplot(late, **XY, style="day", series="day", markers=shapes).to_spec()
    assert [guide["swatches"] for guide in spec["guides"]] == ["mark"]
    # The points are the lines', which the chart's description counts once.
    plain = hx.lineplot(late, **XY, series="day", markers=True, errorbar=None)
    assert "Line chart with 3 series." in plain.to_svg()


@pytest.mark.parametrize(
    ("function", "options", "message"),
    [
        (hx.lineplot, {"markers": ["o", "s"]}, "lineplot markers: expected 4 shapes, one per"),
        (hx.lineplot, {"markers": {"thu": "o"}}, "lineplot markers: gives no shape for 'fri'"),
        (hx.lineplot, {"markers": ["o"], "series": None}, "markers: .* give series, or one shape"),
        (hx.regplot, {"markers": "s", "scatter": False}, "scatter=False draws none; drop markers"),
        (hx.jointplot, {"markers": True, "kind": "hex", "series": None}, 'kind="hex" draws none'),
        (
            hx.stripplot,
            {"markers": "s", "encode": hg.Encodings(symbol=hg.Channel(value="x"))},
            "stripplot encode: markers= sets the points' shapes",
        ),
    ],
)
def test_markers_are_refused_where_no_shape_can_be_drawn(function, options, message):
    with pytest.raises(ValueError, match=message):
        function(DAYS, **{"x": "size", "y": "tip", "series": "day", **options})


def test_a_marker_that_is_no_shape_is_refused_where_it_was_given():
    for markers, path in (
        (["o", "oops", "s", "s"], "markers[1]"),
        (dict(TURN, fri="oops"), "markers.fri"),
    ):
        with pytest.raises(hg.ChartError, match="expected a shape") as raised:
            hx.regplot(DAYS, **XY, series="day", markers=markers)
        assert raised.value.path == path


# Arrangements -------------------------------------------------------------------------


def test_pairplot_pairs_every_number_column_in_subplots():
    data = {key: PENGUINS[key] for key in ("species", "flipper", "mass")}
    data["bill"] = PENGUINS["mass"] / 100 + RNG.normal(0, 3, PENGUINS_N)
    chart = hx.pairplot(data, series="species")
    spec, _ = chart.to_spec()
    assert [panel["id"] for panel in spec["panels"]] == [
        f"{i},{j}" for i in range(3) for j in range(3)
    ]
    assert spec["layout"]["columns"] == [1.0, 1.0, 1.0]
    assert (spec["x"]["scope"], spec["y"]["scope"]) == ("column", "panel")
    kinds = {mark["panel"]: mark["type"] for mark in spec["marks"]}
    assert kinds == {
        f"{i},{j}": "line" if i == j else "point" for i in range(3) for j in range(3)
    }  # densities on the diagonal with series
    # The scatter plots of a row show one y range.
    first, second = spec["panels"][1]["y"]["domain"], spec["panels"][2]["y"]["domain"]
    assert first == second == [float(data["flipper"].min()), float(data["flipper"].max())]
    # Every table made beside the data stands for its values.
    assert all(
        entry.get("origin", "data") == "data"
        for name, entry in spec["data"].items()
        if name != "data" and "columns" in entry
    )
    corner = hx.pairplot(data, vars=["flipper", "mass"], corner=True, diag_kind="hist")
    spec, _ = corner.to_spec()
    assert sorted((mark["panel"], mark["type"]) for mark in spec["marks"]) == [
        ("0,0", "histogram"),
        ("1,0", "point"),
        ("1,1", "histogram"),
    ]
    assert "flipper edges" in hx.statistics(corner).tables
    assert "<svg" in corner.to_svg()
    with pytest.raises(ValueError, match="distinct number columns"):
        hx.pairplot(data, vars=["flipper", "flipper"])


def test_one_column_on_both_axes():
    data = {"v": [0.0, 1.0, 2.0, 3.0, 1.0, 2.0]}
    fit = hx.regplot(data, x="v", y="v", seed=0)
    table = hx.statistics(fit).tables["fit"]
    assert np.allclose(table["v_"], table["v"])
    # Points keep x and y apart when a partial moves y.
    same = {"v": [1.0, 2.0, 3.0, 4.0], "u": [1.0, 2.0, 3.0, 4.0]}
    moved = hx.regplot(same, x="v", y="v", y_partial="u", ci=None)
    spec, buffers = moved.to_spec()
    points = spec["marks"][0]
    assert points["x"] == "v" and points["y"] == "v_"
    columns = spec["data"][points["data"]]["columns"]
    assert list(np.frombuffer(buffers[columns["v"]["buffer"]], dtype="<f8")) == same["v"]
    # Binned estimates keep the bins' centers apart from the estimates.
    binned = hx.regplot({"v": [1.0, 2.0, 5.0, 6.0]}, x="v", y="v", x_bins=[0.0, 5.0], ci=None)
    estimates = hx.statistics(binned).tables["estimates"]
    assert list(estimates["v"]) == [0.0, 5.0] and list(estimates["v_"]) == [1.5, 5.5]
    line = hx.lineplot(data, x="v", y="v", seed=0)
    assert list(hx.statistics(line).tables["estimates"]["v_"]) == [0.0, 1.0, 2.0, 3.0]
    for chart in (fit, line):
        assert "<svg" in chart.to_svg()
    # A plotted column cannot also group the rows.
    for role in ("facet_column", "series", "facet_row"):
        with pytest.raises(ValueError, match=f"histplot {role}: column 'v' is also plotted"):
            hx.histplot(data, x="v", **{role: "v"})  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="is also plotted on an axis"):
        hx.regplot({"v": [1.0, 2.0], "w": [1.0, 2.0]}, x="v", y="w", series="w")
    # Categories and values cannot share a column either.
    for function in (hx.barplot, hx.pointplot, hx.stripplot, hx.boxplot, hx.violinplot):
        with pytest.raises(ValueError, match="y: names x's column 'v' too"):
            function(data, x="v", y="v")


def test_pairplot_diagonal_densities_follow_their_rows_series():
    # The first row has no series: densities must still pair each value with its own level.
    data = {"v": [100.0, 0, 1, 2, 10, 11, 12], "h": [None, "a", "a", "a", "b", "b", "b"]}
    pair = hx.statistics(hx.pairplot(data, vars=["v"], series="h", diag_kind="kde"))
    alone = hx.statistics(hx.kdeplot({"v": data["v"][1:], "h": data["h"][1:]}, x="v", series="h"))
    ours, theirs = pair.tables["v density"], alone.tables["density"]
    assert list(ours["h"]) == list(theirs["h"])
    assert np.allclose(ours["v"], theirs["v"]) and np.allclose(ours["density"], theirs["density"])


def test_jointplots_of_densities_and_2d_histograms():
    pytest.importorskip("scipy.stats")
    kde = hx.jointplot(PENGUINS, x="flipper", y="mass", kind="kde")
    spec, _ = kde.to_spec()
    kinds = [(mark["type"], mark["panel"]) for mark in spec["marks"]]
    assert kinds == [("contour", "joint"), ("line", "x"), ("line", "y")]
    assert spec["marks"][2]["orient"] == "y"
    filled = hx.jointplot(PENGUINS, x="flipper", y="mass", kind="kde", filled=True)
    assert [mark["type"] for mark in filled.to_spec()[0]["marks"]] == ["contour", "area", "area"]
    hist = hx.jointplot(PENGUINS, x="flipper", y="mass", kind="hist", bins=12)
    marks_ = hist.to_spec()[0]["marks"]
    assert [(mark["type"], mark["panel"]) for mark in marks_] == [
        ("histogram", "joint"),
        ("histogram", "x"),
        ("histogram", "y"),
    ]
    # The strips' histograms share the cells' bins.
    assert marks_[0]["bins"]["x"] == marks_[1]["bins"]
    assert marks_[0]["bins"]["y"] == marks_[2]["bins"]
    with pytest.raises(ValueError, match='jointplot filled: fills kind="kde"'):
        hx.jointplot(PENGUINS, x="flipper", y="mass", filled=True)


@pytest.mark.parametrize("bins", ["auto", 1, 12])
def test_jointplot_hex_counts_rows_with_the_hist_kinds_marginal_edges(bins):
    data = {"x": np.arange(100.0), "y": np.random.default_rng(7).exponential(size=100)}
    chart = hx.jointplot(data, x="x", y="y", kind="hex", bins=bins)
    spec, _ = chart.to_spec()
    joint, x_strip, y_strip = spec["marks"]
    assert [(m["type"], m["panel"]) for m in spec["marks"]] == [
        ("hexbin", "joint"),
        ("histogram", "x"),
        ("histogram", "y"),
    ]
    assert joint["x"] == "x" and joint["y"] == "y"
    assert "aggregate" not in joint  # The hexbin mark's default counts rows.
    hist = marks(hx.jointplot(data, x="x", y="y", kind="hist", bins=bins))
    stats = hx.statistics(chart)
    for name, strip, histogram in (("x", x_strip, hist[1]), ("y", y_strip, hist[2])):
        edges = np.histogram_bin_edges(data[name], bins=bins)
        assert strip["bins"] == histogram["bins"] == edges.tolist()
        np.testing.assert_array_equal(stats.tables[f"{name} edges"]["edges"], edges)
    across = int(np.mean([len(x_strip["bins"]) - 1, len(y_strip["bins"]) - 1]))
    assert joint["bins"] == across == (10 if bins == "auto" else bins)
    assert stats.tables["hex bins"]["across"].tolist() == [across]
    assert "Hexagons count rows by x and y" in stats.description == spec["description"]
    VALIDATOR.validate(spec)
    # Static export reads and validates the portable spec before rendering it.
    svg = chart.to_svg()
    assert "<svg" in svg and "<path" in svg and "Count" in svg


def test_jointplot_hex_drops_the_same_missing_rows_from_all_three_panels():
    pd = pytest.importorskip("pandas")
    frame = pd.DataFrame({"x": [0.0, None, 100.0, 2.0], "y": [1.0, 50.0, None, 3.0]})
    chart = hx.jointplot(frame, x="x", y="y", kind="hex")
    expected = hx.jointplot(frame.dropna(), x="x", y="y", kind="hex")
    spec, buffers = chart.to_spec()
    expected_spec, expected_buffers = expected.to_spec()
    assert spec["marks"] == expected_spec["marks"]
    assert spec["data"] == expected_spec["data"] and buffers == expected_buffers
    # All three marks read the complete pairs, rather than dropping each axis separately.
    assert len({m["data"] for m in spec["marks"]}) == 1
    stats = hx.statistics(chart)
    assert stats.dropped == 2
    assert stats.description == spec["description"]
    assert "2 rows missing x or y were left out" in stats.description
    assert "<svg" in chart.to_svg()


@pytest.mark.parametrize("kind", ["kde", "hist", "hex"])
def test_jointplot_distribution_kinds_refuse_series(kind):
    message = (
        f'jointplot series: kind="{kind}" draws one distribution; '
        'give kind="scatter" or "reg" for series'
    )
    with pytest.raises(hg.ChartError, match=re.escape(message)):
        hx.jointplot(PENGUINS, x="flipper", y="mass", kind=kind, series="species")


def test_jointplot_refuses_unknown_kinds_and_filled_hexagons():
    message = 'jointplot kind: expected "scatter", "reg", "kde", "hist", or "hex"; received "other"'
    with pytest.raises(hg.ChartError, match=re.escape(message)):
        hx.jointplot(PENGUINS, x="flipper", y="mass", kind="other")
    with pytest.raises(hg.ChartError, match='jointplot filled: fills kind="kde"'):
        hx.jointplot(PENGUINS, x="flipper", y="mass", kind="hex", filled=True)


def test_jointplot_shares_the_scatter_plots_scales_with_its_margins():
    data = {"x": PENGUINS["flipper"].copy(), "y": PENGUINS["mass"].copy(), "g": PENGUINS["sex"]}
    data["y"][:5] = np.nan
    chart = hx.jointplot(data, x="x", y="y", series="g")
    spec, _ = chart.to_spec()
    assert [panel["id"] for panel in spec["panels"]] == ["x", "corner", "joint", "y"]
    # Seaborn's grid: 6 parts of the chart's 480 pixels, 0.2 of a part apart.
    gap = 0.2 * 480 / (6 + 5 * 0.2)
    assert spec["layout"] == {
        "type": "grid",
        "rows": [1.0, pytest.approx(5.8)],
        "columns": [pytest.approx(5.8), 1.0],
        "gap": {"row": pytest.approx(gap), "column": pytest.approx(gap)},
    }
    assert (spec["x"]["scope"], spec["y"]["scope"]) == ("column", "row")
    point, top, right = spec["marks"]
    assert point["panel"] == "joint" and top["x"] == "x" and right["y"] == "y"
    # The margins count the same rows as the scatter plot.
    assert hx.statistics(chart).dropped == 5
    reg = hx.jointplot(data, x="x", y="y", kind="reg", seed=2)
    assert [mark["type"] for mark in reg.to_spec()[0]["marks"]] == [
        "point",
        "area",
        "line",
        "histogram",
        "histogram",
    ]
    assert hx.statistics(reg).seed == 2
    assert "<svg" in reg.to_svg()
    # A band needs two resamples that could be fit, as regplot's does.
    for n_boot in (1, 2):
        few = hx.jointplot(
            {"x": [0.0, 1.0], "y": [0.0, 1.0]}, x="x", y="y", kind="reg", n_boot=n_boot, seed=0
        )
        assert "area" not in [mark["type"] for mark in marks(few)]
        assert "has no band" in hx.statistics(few).description
    # Nor a line without distinct x values to fit.
    flat = hx.jointplot({"x": [1.0, 1.0], "y": [0.0, 1.0]}, x="x", y="y", kind="reg", seed=0)
    assert [mark["type"] for mark in marks(flat)] == ["point", "histogram", "histogram"]
    description = hx.statistics(flat).description
    assert "least-squares" not in description and "Too few distinct x values" in description
    assert hx.statistics(flat).seed is None


def test_clustermap_takes_only_options_both_clusterings_support():
    values = {"a": [1.0, 2.0, 4.0], "b": [2.0, 1.0, 3.0]}
    with pytest.raises(ValueError, match="clustermap method: expected one of"):
        hx.clustermap(values, method="centroid")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="clustermap metric: expected one of"):
        hx.clustermap(values, metric="chebyshev")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="ward linkage needs the euclidean metric"):
        hx.clustermap(values, method="ward", metric="cityblock")
    with pytest.raises(ValueError, match="clustermap columns: names columns of a table, but"):
        hx.clustermap(np.ones((3, 2)), columns=["a"])


def test_clustermap_orders_rows_and_columns_by_their_clustering():
    hierarchy = pytest.importorskip("scipy.cluster.hierarchy")
    pd = pytest.importorskip("pandas")
    values = RNG.normal(0, 1, (12, 5)) + np.repeat(RNG.normal(0, 3, (3, 5)), 4, axis=0)
    frame = pd.DataFrame(values, index=[f"r{i}" for i in range(12)], columns=list("abcde"))
    chart = hx.clustermap(frame, z_score=1)
    spec, _ = chart.to_spec()
    assert [panel["id"] for panel in spec["panels"]] == ["corner", "top", "left", "matrix"]
    heatmap, top, left = spec["marks"]
    assert heatmap["type"] == "heatmap" and heatmap["panel"] == "matrix"
    assert (top["type"], top["side"], top["panel"]) == ("dendrogram", "bottom", "top")
    assert (left["type"], left["side"], left["panel"]) == ("dendrogram", "right", "left")
    standardized = (values - values.mean(axis=0)) / values.std(axis=0, ddof=1)
    rows = hierarchy.leaves_list(hierarchy.linkage(standardized, "average"))
    columns = hierarchy.leaves_list(hierarchy.linkage(standardized.T, "average"))
    stats = hx.statistics(chart)
    assert list(stats.tables["row order"]["row"]) == [f"r{i}" for i in rows]
    assert list(stats.tables["column order"]["column"]) == [list("abcde")[j] for j in columns]
    # The heatmap's categories are in the dendrograms' order.
    data = spec["data"][heatmap["data"]]["columns"]
    assert data["row"]["dictionary"] == [f"r{i}" for i in rows]
    assert data["column"]["dictionary"] == [list("abcde")[j] for j in columns]
    assert top["leaves"] == list("abcde") and left["leaves"] == [f"r{i}" for i in range(12)]
    assert "<svg" in chart.to_svg()
    plain = hx.clustermap(values, row_cluster=False, standard_scale=0)
    assert [mark["type"] for mark in plain.to_spec()[0]["marks"]] == ["heatmap", "dendrogram"]
    with pytest.raises(ValueError, match="exclude each other"):
        hx.clustermap(values, z_score=0, standard_scale=1)
    gaps = values.copy()
    gaps[0, 0] = np.nan
    with pytest.raises(ValueError, match="finite value in every cell"):
        hx.clustermap(gaps)


def test_clustermap_reads_labels_from_an_index_column():
    table = {"name": ["x", "y", "z"], "a": [1.0, 2.0, 9.0], "b": [1.0, 2.5, 8.0]}
    chart = hx.clustermap(table, index="name", method="single")
    stats = hx.statistics(chart)
    assert set(stats.tables["row order"]["name"]) == {"x", "y", "z"}
    assert stats.tables["row linkage"]["height"].shape == (2,)
    with pytest.raises(ValueError, match="row labels must differ"):
        hx.clustermap({"name": ["x", "x"], "a": [1.0, 2.0]}, index="name")


# Edge cases -------------------------------------------------------------------------


def test_regressions_of_timestamps_and_tiny_samples():
    stamps = np.array(
        ["2026-01-01T00:00", "2026-01-01T00:01", "2026-01-01T00:03"], dtype="datetime64[ms]"
    )
    # A number column of epoch milliseconds, far from zero.
    data = {"t": stamps.astype("int64").astype(float), "v": [3.0, 5.0, 9.0]}
    chart = hx.regplot(data, x="t", y="v", seed=1, n_boot=50)
    fit = hx.statistics(chart).tables["fit"]
    assert np.allclose(fit["v"][[0, -1]], [3.0, 9.0], rtol=1e-9)
    tiny = hx.regplot(
        {"x": [0.0, 1.0, 2.0], "y": [0.0, 1.0, 4.0]}, x="x", y="y", order=2, seed=42, n_boot=100
    )
    stats = hx.statistics(tiny)
    assert "were left out of the bands" in stats.description
    assert np.allclose(stats.tables["fit"]["y"], stats.tables["fit"]["x"] ** 2, atol=1e-9)


def test_statistic_names_stay_apart_from_the_datas():
    data = {"low": ["a", "a", "a", "b", "b", "b"], "n": [1.0, 2.0, 4.0, 3.0, 5.0, 6.0]}
    chart = hx.boxplot(data, x="low", y="n", outliers=False)
    boxes = hx.statistics(chart).tables["boxes"]
    assert list(boxes["low"]) == ["a", "b"] and list(boxes["low_"]) == [1.0, 3.0]
    assert list(boxes["n_"]) == [3.0, 3.0]
    assert "<svg" in chart.to_svg()
    kde = hx.kdeplot(
        {"v": [1.0, 2.0, 2.5, 4.0], "density": ["a", "a", "b", "b"]}, x="v", series="density"
    )
    (line,) = marks(kde)
    assert line["series"] == "density" and line["y"] == "density_"
    # Histogram statistics beside a series named as one of their columns.
    hist = hx.histplot(
        {"v": [1.0, 2.0, 3.0], "left": ["a", "b", "b"]}, x="v", series="left", bins=2
    )
    bins = hx.statistics(hist).tables["bins"]
    assert list(bins["left"]) == ["a", "a", "b", "b"] and list(bins["height"]) == [1, 0, 0, 2]
    assert list(bins["left_"]) == [1.0, 2.0, 1.0, 2.0]
    # A joint fit's band beside an axis named as one of its bounds.
    joint = {"low": [0.0, 1.0, 2.0, 3.0, 4.0], "y": [1.0, 3.0, 5.0, 7.0, 9.0]}
    fit = hx.statistics(hx.jointplot(joint, x="low", y="y", kind="reg", seed=0)).tables["fit"]
    assert np.allclose(fit["y"], 1 + 2 * fit["low"]) and fit["low"][-1] == 4.0
    assert np.allclose(fit["low_"], fit["y"]) and np.allclose(fit["high"], fit["y"])
    # A clustermap's row labels beside a matrix column named as they are.
    matrix = hx.statistics(hx.clustermap({"row": [1.0, 2.0, 3.0], "v": [2.0, 4.0, 8.0]}))
    assert list(matrix.tables["matrix"]["row"]) == [1.0, 2.0, 3.0]
    assert list(matrix.tables["matrix"]["row_"]) == ["0", "1", "2"]
    # Close numbers name rows apart, at full precision.
    ids = {"id": [1.000001, 1.000002, 1.000003], "a": [1.0, 2.0, 4.0], "b": [2.0, 1.0, 3.0]}
    close = hx.statistics(hx.clustermap(ids, index="id"))
    assert sorted(close.tables["row order"]["id"]) == ["1.000001", "1.000002", "1.000003"]


@pytest.mark.parametrize("whiskers", [0, 0.25, 1.5, "tukey", "range"])
def test_box_statistics_keep_their_order_for_any_whiskers(whiskers):
    for sample in ([0.0, 1.0], [0.0, 1.0, 2.0], [0.0, 0.0, 0.0, 9.0]):
        data = {"g": ["a"] * len(sample), "v": sample}
        boxes = hx.statistics(hx.boxplot(data, x="g", y="v", whiskers=whiskers)).tables["boxes"]
        low, q1, median, q3, high = (boxes[k][0] for k in ("low", "q1", "median", "q3", "high"))
        if whiskers not in (1.5, "tukey"):
            assert low <= q1 <= median <= q3 <= high
        assert boxes["n"][0] == len(sample)
        chart = hx.boxplot(data, x="g", y="v", whiskers=whiskers, outliers=False)
        assert "<svg" in chart.to_svg()


def test_empty_and_missing_distributions_draw_empty_charts():
    for values in ([], [float("nan"), float("nan")]):
        data = {"v": values, "g": ["a"] * len(values)}
        for chart in (
            hx.ecdfplot(data, x="v"),
            hx.ecdfplot(data, x="v", series="g"),
            hx.kdeplot(data, x="v"),
            hx.histplot(data, x="v"),
            hx.rugplot(data, x="v"),
        ):
            assert "<svg" in chart.to_svg()
    empty = hx.barplot({"day": [], "tip": []}, x="day", y="tip", seed=1)
    assert len(hx.statistics(empty).tables["estimates"]["tip"]) == 0
    assert "<svg" in empty.to_svg()


def test_kde_overlays_need_bins_of_one_width_to_follow_counts():
    with pytest.raises(ValueError, match="bins of one width"):
        hx.histplot(PENGUINS, x="flipper", bins=[170, 190, 195, 240], kde=True)
    # Widths compare relative to one another, at any scale.
    tiny = {"v": np.linspace(0, 1e-8, 20)}
    with pytest.raises(ValueError, match="bins of one width"):
        hx.histplot(tiny, x="v", bins=[0, 1e-10, 1e-8], kde=True)
    hx.histplot(tiny, x="v", bins=[0, 5e-9, 1e-8], kde=True)
    hx.histplot(PENGUINS, x="flipper", bins=[170, 190, 195, 240], kde=True, normalize="density")


# Options in herceg's terms -----------------------------------------------------------


def test_series_and_series_order_split_and_choose_levels():
    chart = hx.barplot(TIPS, x="day", y="tip", series="sex", series_order=["male"], seed=0)
    bars, _ = marks(chart)
    assert bars["series"] == "sex" and table(chart)["sex"]["dictionary"] == ["male"]
    stats = hx.statistics(chart)
    assert set(stats.tables["estimates"]["sex"]) == {"male"}
    assert stats.dropped == int(np.sum(TIPS["sex"] == "female"))
    assert ", by sex" in stats.description
    with pytest.raises(ValueError, match="barplot series: column 'sex' already facets"):
        hx.barplot(TIPS, x="day", y="tip", series="sex", facet_row="sex")


def test_facet_row_and_facet_column_compute_statistics_per_panel():
    chart = hx.barplot(TIPS, x="size", y="tip", facet_row="sex", facet_column="day", errorbar=None)
    spec, _ = chart.to_spec()
    assert spec["facet"] == {"row": "sex", "column": "day"}
    estimates = hx.statistics(chart).tables["estimates"]
    for sex, day, size, mean in zip(
        estimates["sex"], estimates["day"], estimates["size"], estimates["tip"], strict=True
    ):
        rows = (TIPS["sex"] == sex) & (TIPS["day"] == day) & (TIPS["size"] == float(size))
        assert mean == pytest.approx(TIPS["tip"][rows].mean())
    histogram = hx.histplot(PENGUINS, x="flipper", facet_row="sex", normalize="probability")
    bins = hx.statistics(histogram).tables["bins"]
    for sex in ("f", "m"):
        assert bins["height"][bins["sex"] == sex].sum() == pytest.approx(1)
    # Wrapped facets and subplots would split tables the statistics did not group.
    with pytest.raises(ValueError, match="barplot facet: express computes statistics per panel"):
        hx.barplot(TIPS, x="day", y="tip", facet="sex")
    with pytest.raises(ValueError, match="stripplot panels: express computes statistics"):
        hx.stripplot(PENGUINS, x="species", y="flipper", panels=["a"])
    with pytest.raises(ValueError, match="pairplot facet_row: pairplot lays out panels of its own"):
        hx.pairplot(PENGUINS, facet_row="sex")
    with pytest.raises(ValueError, match="jointplot facet_column: jointplot lays out panels"):
        hx.jointplot(PENGUINS, x="flipper", y="mass", facet_column="sex")
    with pytest.raises(ValueError, match="residplot facet_row: residplot fits all the rows"):
        hx.residplot(PENGUINS, x="flipper", y="mass", facet_row="sex")


def test_whiskers_take_the_box_plot_marks_values():
    default = hx.boxplot(PENGUINS, x="species", y="flipper")
    assert "whiskers" not in marks(default)[0]
    assert "within 1.5 IQR of the box, and points beyond them" in hx.statistics(default).description
    ranged = hx.boxplot(PENGUINS, x="species", y="flipper", whiskers="range")
    assert marks(ranged)[0]["whiskers"] == "range"
    assert "within the whole range." in hx.statistics(ranged).description
    boxes = hx.statistics(ranged).tables["boxes"]
    adelie = PENGUINS["flipper"][PENGUINS["species"] == "Adelie"]
    first = list(boxes["species"]).index("Adelie")
    assert (boxes["low"][first], boxes["high"][first]) == (adelie.min(), adelie.max())
    assert boxes["outliers"][first] == 0
    double = hx.boxplot(PENGUINS, x="species", y="flipper", whiskers=2)
    assert marks(double)[0]["whiskers"] == 2.0
    assert "within 2 IQR of the box" in hx.statistics(double).description
    hidden = hx.boxplot(PENGUINS, x="species", y="flipper", outliers=False)
    assert marks(hidden)[0]["outliers"] is False
    assert "points beyond them" not in hx.statistics(hidden).description
    # Hidden outliers leave the whiskers where they are.
    assert np.array_equal(
        hx.statistics(hidden).tables["boxes"]["low"], hx.statistics(default).tables["boxes"]["low"]
    )
    for refused, shown in ((math.inf, "inf"), (-1, "-1"), ("iqr", '"iqr"')):
        with pytest.raises(
            ValueError,
            match=r'boxplot whiskers: expected "tukey", "range", or a finite nonnegative IQR '
            rf"multiple; received {shown}",
        ):
            hx.boxplot(PENGUINS, x="species", y="flipper", whiskers=refused)  # type: ignore[arg-type]
    with pytest.raises(
        hg.ChartError,
        match='boxplot whiskers: expected "tukey", "range", or a finite number; received True',
    ):
        hx.boxplot(PENGUINS, x="species", y="flipper", whiskers=True)


@pytest.mark.parametrize("inner", ["quart", None])
def test_violin_inner_takes_exactly_box_quartiles_or_none(inner):
    shown = "None" if inner is None else f'"{inner}"'
    with pytest.raises(
        ValueError,
        match=f'violinplot inner: expected "box", "quartiles", or "none"; received {shown}',
    ):
        hx.violinplot(PENGUINS, x="species", y="flipper", inner=inner)  # type: ignore[arg-type]


def test_jitter_is_the_point_marks_fraction_of_the_band():
    def jitter_of(chart):
        return marks(chart)[0].get("jitter")

    assert jitter_of(hx.stripplot(PENGUINS, x="species", y="flipper", seed=2)) == {
        "width": 0.5,
        "seed": 2,
    }
    # Seed 0, the point mark's, by default.
    assert jitter_of(hx.stripplot(PENGUINS, x="species", y="flipper")) == {"width": 0.5}
    narrow = hx.stripplot(PENGUINS, x="species", y="flipper", jitter=0.3, seed=1)
    assert jitter_of(narrow) == {"width": 0.3, "seed": 1}
    assert "jittered across 30% of each category" in hx.statistics(narrow).description
    drawn = hx.stripplot(PENGUINS, x="species", y="flipper", jitter=0.3, seed=None)
    assert jitter_of(drawn)["seed"] == hx.statistics(drawn).seed
    given = hx.stripplot(PENGUINS, x="species", y="flipper", jitter=hg.Jitter(width=0.2, seed=9))
    assert jitter_of(given) == {"width": 0.2, "seed": 9} and hx.statistics(given).seed == 9
    still = hx.stripplot(PENGUINS, x="species", y="flipper", jitter=0, seed=3)
    assert jitter_of(still) is None and hx.statistics(still).seed is None
    with pytest.raises(ValueError, match="stripplot seed: the Jitter given as jitter has its own"):
        hx.stripplot(
            PENGUINS, x="species", y="flipper", jitter=hg.Jitter(width=0.2, seed=9), seed=1
        )
    for refused in (1.5, -0.1, math.nan, hg.Jitter(width=2)):
        with pytest.raises(ValueError, match="stripplot jitter: expected True, False, a width"):
            hx.stripplot(PENGUINS, x="species", y="flipper", jitter=refused)  # type: ignore[arg-type]
    # A word is no width at all: refused by the option's type.
    with pytest.raises(hg.ChartError, match="stripplot jitter: expected True, False, a finite"):
        hx.stripplot(PENGUINS, x="species", y="flipper", jitter="wide")  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match="stripplot jitter: expected True, False, a finite"):
        hx.stripplot(PENGUINS, x="species", y="flipper", jitter=None)  # type: ignore[arg-type]


def test_common_norm_is_off_unless_asked_as_in_the_histogram_mark():
    each = hx.histplot(PENGUINS, x="flipper", series="species", normalize="probability")
    assert "commonNorm" not in marks(each)[0]
    bins = hx.statistics(each).tables["bins"]
    for level in ("Adelie", "Gentoo", "Chinstrap"):
        assert bins["height"][bins["species"] == level].sum() == pytest.approx(1)
    common = hx.histplot(
        PENGUINS, x="flipper", series="species", normalize="probability", common_norm=True
    )
    assert marks(common)[0]["commonNorm"] is True
    bins = hx.statistics(common).tables["bins"]
    assert bins["height"].sum() == pytest.approx(1)
    assert "normalized over all series" in hx.statistics(common).description

    def areas(chart, name):
        """Each species' density integrated by trapezoids (NumPy 1.24 has no trapezoid)."""
        density = hx.statistics(chart).tables[name]
        out = []
        for level in ("Adelie", "Gentoo", "Chinstrap"):
            rows = density["species"] == level
            x, y = density["flipper"][rows], density["density"][rows]
            out.append(float(np.sum(np.diff(x) * (y[1:] + y[:-1]) / 2)))
        return out

    alone = hx.kdeplot(PENGUINS, x="flipper", series="species")
    assert np.allclose(areas(alone, "density"), 1, atol=1e-3)
    weighted = hx.kdeplot(PENGUINS, x="flipper", series="species", common_norm=True)
    assert sum(areas(weighted, "density")) == pytest.approx(1, abs=1e-3)
    assert "weighted by each series' share" in hx.statistics(weighted).description
    pair = hx.pairplot(PENGUINS, vars=["flipper", "mass"], series="species", diag_kind="kde")
    assert np.allclose(areas(pair, "flipper density"), 1, atol=1e-3)


# Lines between estimates, swarms, and histogram options --------------------------


def test_pointplot_joins_its_estimates_with_lines_that_break_at_missing_categories():
    data = {
        "day": ["thu", "thu", "fri", "fri", "sat", "sat", "thu", "fri"],
        "tip": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0],
        "sex": ["f", "f", "f", "f", "f", "f", "m", "m"],
    }
    chart = hx.pointplot(data, x="day", y="tip", series="sex", errorbar=None, dodge=True)
    points, lines = marks(chart)
    assert lines["type"] == "line" and lines["dodge"] is True
    spec, buffers = chart.to_spec()
    assert spec["data"][lines["data"]]["origin"] == points["data"]
    joined = spec["data"][lines["data"]]["columns"]["tip"]
    # Every series has a row in every category: m has none on sat, so its line breaks.
    estimates = np.frombuffer(buffers[joined["buffer"]], dtype="<f8")
    assert len(estimates) == 6 and int(np.isnan(estimates).sum()) == 1
    assert "joined by lines" in chart.to_spec()[0]["description"]
    styled = hx.pointplot(data, x="day", y="tip", series="sex", linestyles=["-", "--"])
    dashed = [m.get("dash") for m in marks(styled) if m["type"] == "line"]
    assert dashed == ["-", "--"]
    none = hx.pointplot(data, x="day", y="tip", linestyle="none", errorbar=None)
    assert [m["type"] for m in marks(none)] == ["point"]
    horizontal = hx.pointplot(data, x="tip", y="day", errorbar=None)
    assert marks(horizontal)[1]["type"] == "line" and marks(horizontal)[1]["y"] == "day"
    # Styles per level keep the levels' order, colors, and slots: the points set them.
    levels = {
        "day": ["thu"] * 3 + ["fri"] * 3,
        "tip": [1.0, 2.0, 3.0] * 2,
        "s": ["A", "B", "C"] * 2,
    }
    mixed = hx.pointplot(
        levels, x="day", y="tip", series="s", linestyles=["-", "--", "-"], dodge=True, errorbar=None
    )
    kinds = [(m["type"], m.get("dash")) for m in marks(mixed)]
    assert kinds == [("point", None), ("line", "-"), ("line", "--")]
    import herceg as hg

    legend = mixed.to_svg()
    assert legend.index(">A<") < legend.index(">B<") < legend.index(">C<")
    assert isinstance(mixed, hg.Chart)
    assert "joined by lines" in hx.statistics(mixed).description
    with pytest.raises(ValueError, match="pointplot linestyle: expected"):
        hx.pointplot(levels, x="day", y="tip", linestyle="~")  # type: ignore[arg-type]
    with pytest.raises(
        ValueError, match='pointplot join: Seaborn 0.13 deprecates it; pass linestyle="none"'
    ):
        hx.pointplot(data, x="day", y="tip", join=False)
    with pytest.raises(
        ValueError, match="pointplot linestyles: expected 2 styles, one per series level"
    ):
        hx.pointplot(data, x="day", y="tip", series="sex", linestyles=["-"])
    with pytest.raises(ValueError, match="pointplot linestyle: give one style"):
        hx.pointplot(data, x="day", y="tip", linestyle="-", linestyles="--")
    # A sequence other than a list has its styles checked as they are read.
    for style in (np.array(["--", "-"]), hg.col("tip")):
        with pytest.raises(hg.ChartError, match="pointplot linestyles") as raised:
            hx.pointplot(data, x="day", y="tip", linestyles=UserList([style]), errorbar=None)
        assert raised.value.path == "linestyles[0]"
    assert "<path" in chart.to_svg()


def test_pointplot_pads_its_lines_with_the_categories_of_their_panels_axis():
    # P1 holds days A and B, P2 days C and D; m has no estimate on B or D.
    data = {
        "day": ["A", "B", "A", "C", "D", "C"],
        "tip": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
        "sex": ["f", "f", "m", "f", "f", "m"],
        "p": ["P1", "P1", "P1", "P2", "P2", "P2"],
    }

    def joined(**options: Any) -> np.ndarray:
        chart = hx.pointplot(
            data, x="day", y="tip", series="sex", errorbar=None, facet_column="p", **options
        )
        spec, buffers = chart.to_spec()
        (line,) = [m for m in spec["marks"] if m["type"] == "line"]
        column = spec["data"][line["data"]]["columns"]["tip"]
        return np.frombuffer(buffers[column["buffer"]], dtype="<f8")

    # A shared x holds every day: each series has a row on each.
    shared = joined()
    assert len(shared) == 16 and int(np.isnan(shared).sum()) == 10
    # Panels' own x axes hold their own days, where m's lines still break.
    independent = joined(x_axis=hg.AxisOptions(scope="panel"))
    assert len(independent) == 8 and int(np.isnan(independent).sum()) == 2


def test_swarmplot_packs_points_and_warns_as_seaborn_does_when_they_do_not_fit():
    rng = np.random.default_rng(3)
    sparse = {"g": np.repeat(["a", "b"], 30), "v": rng.normal(0, 1, 60)}
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        chart = hx.swarmplot(sparse, x="g", y="v")
    (mark,) = marks(chart)
    assert mark["swarm"] is True and mark["type"] == "point"
    crowded = {"g": np.repeat(["a", "b"], 2000), "v": rng.normal(0, 1, 4000)}
    with pytest.warns(UserWarning) as warned:
        hx.swarmplot(crowded, x="g", y="v")
    assert [str(w.message).split(" of the points of ")[1][:5] for w in warned] == ["g 'a'", "g 'b'"]
    assert all(
        re.match(
            r"swarmplot: \d+\.\d% of the points of g '[ab]' cannot be placed at 640 by 320",
            str(w.message),
        )
        for w in warned
    )
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        hx.swarmplot(crowded, x="g", y="v", warn_thresh=1)
    dodged = hx.swarmplot(TIPS, x="day", y="tip", series="sex", dodge=True, radius=2)
    assert marks(dodged)[0]["dodge"] is True and "<svg" in dodged.to_svg()
    with pytest.raises(ValueError, match="swarmplot warn_thresh: expected a share from 0 to 1"):
        hx.swarmplot(sparse, x="g", y="v", warn_thresh=2)


def test_swarm_warning_reads_the_value_axis_as_the_chart_draws_it():
    def quiet(**arguments: Any) -> None:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            hx.swarmplot(**arguments)

    # Values a trillion apart crowd near zero on a linear axis, but not on a log one.
    spread = {"g": np.repeat(["a"], 150), "v": np.geomspace(1, 1e12, 150)}
    with pytest.warns(UserWarning, match="g 'a'"):
        hx.swarmplot(spread, x="g", y="v")
    quiet(data=spread, x="g", y="v", y_axis=hg.AxisOptions(type="log"))
    # A fixed domain far wider than the values crowds them.
    rng = np.random.default_rng(5)
    normal = {"g": np.repeat(["a"], 200), "v": rng.normal(0, 1, 200)}
    quiet(data=normal, x="g", y="v")
    with pytest.warns(UserWarning, match="g 'a'"):
        hx.swarmplot(normal, x="g", y="v", y_axis=hg.AxisOptions(domain=(-1000, 1000)))
    # Panels of a value axis of their own lay their swarms out on it.
    panels = {
        "g": np.repeat(["a"], 200),
        "p": np.repeat(["low", "high"], 100),
        "v": np.concatenate([rng.normal(0, 1, 100), rng.normal(1e6, 1, 100)]),
    }
    with pytest.warns(UserWarning, match="g 'a'"):
        hx.swarmplot(panels, x="g", y="v", facet_column="p")
    quiet(data=panels, x="g", y="v", facet_column="p", y_axis=hg.AxisOptions(scope="panel"))
    # Panels of a band axis of their own hold only their own categories, in wider bands.
    level = hg.AxisOptions(domain=(-1, 1))
    bands = {"g": np.repeat(["a", "b"], 25), "p": np.repeat(["P1", "P2"], 25), "v": np.zeros(50)}
    with pytest.warns(UserWarning) as warned:
        hx.swarmplot(bands, x="g", y="v", facet_column="p", y_axis=level)
    assert ["g 'a' (p 'P1')" in str(w.message) for w in warned] == [True, False]
    quiet(
        data=bands,
        x="g",
        y="v",
        facet_column="p",
        y_axis=level,
        x_axis=hg.AxisOptions(scope="panel"),
    )
    # Band axes hold every category of their rows, drawn or not, and no other.
    logged = {
        "g": ["a"] * 25 + ["b", "c"],
        "p": ["P1"] * 26 + ["P2"],
        "v": [1.0] * 25 + [-1.0, 1.0],
    }
    with pytest.warns(UserWarning, match="g 'a' \\(p 'P1'\\)"):
        hx.swarmplot(
            logged,
            x="g",
            y="v",
            facet_column="p",
            x_axis=hg.AxisOptions(scope="panel"),
            y_axis=hg.AxisOptions(type="log", domain=(0.1, 10)),
        )
    alone = {"g": ["a"] * 50, "s": ["A"] * 50, "v": np.zeros(50)}
    quiet(data=alone, x="g", y="v", order=["a", "b"], y_axis=level)
    # Dodged series share bands as the chart's rows hold them, not unused levels.
    quiet(data=alone, x="g", y="v", series="s", series_order=["A", "B"], dodge=True, y_axis=level)
    # Points outside a fixed domain are not drawn, so not laid out.
    quiet(
        data={"g": ["a"] * 200, "v": np.full(200, 1000.0)},
        x="g",
        y="v",
        y_axis=hg.AxisOptions(domain=(0, 1)),
    )


def test_swarm_warning_lays_points_out_as_the_core_does():
    from herceg.express import _swarm

    fixture = (
        Path(__file__).resolve().parents[2] / "packages/herceg/test/fixtures/swarm-layout.json"
    )
    for case in json.loads(fixture.read_text())["cases"]:
        edged, offsets = _swarm.pack(np.array(case["pixels"]), case["radius"], case["width"])
        placed = np.isfinite(offsets)
        assert edged == case["edged"] == np.count_nonzero(~placed)
        assert np.allclose(offsets[placed], np.array(case["offsets"])[placed], atol=1e-6)


def test_histplot_fills_steps_frequencies_and_weights_follow_seaborn():
    statistics = pytest.importorskip("seaborn._statistics")
    flipper = PENGUINS["flipper"]
    weights = np.abs(PENGUINS["mass"]) / 1000
    data = {**PENGUINS, "w": weights}
    chart = hx.histplot(data, x="flipper", weight="w", normalize="frequency", bins=12)
    (mark,) = marks(chart)
    assert mark["weight"] == "w" and mark["normalize"] == "frequency"
    bins = hx.statistics(chart).tables["bins"]
    hist = statistics.Histogram(stat="frequency", bins=np.asarray(mark["bins"]))
    heights, _ = hist(flipper, weights=weights)
    assert np.allclose(bins["height"], heights, rtol=1e-12)
    with pytest.warns(
        UserWarning, match='histplot bins: "auto" bins cannot follow weights; using bins=10'
    ):
        auto = hx.histplot(data, x="flipper", weight="w")
    assert len(marks(auto)[0]["bins"]) == 11
    filled = hx.histplot(PENGUINS, x="flipper", series="species", multiple="fill", element="step")
    (fill_mark,) = marks(filled)
    assert fill_mark["stack"] == "fill" and fill_mark["element"] == "step"
    shares = hx.statistics(filled).tables["bins"]
    totals: dict[float, float] = {}
    for left, height in zip(shares["left"], shares["height"], strict=True):
        if np.isfinite(height):
            totals[left] = totals.get(left, 0.0) + height
    assert np.allclose(list(totals.values()), 1)
    spec, _ = filled.to_spec()
    assert spec["y"]["title"] == "Share of count"
    # Seaborn's filled bars hold the same shares, bin by bin.
    plt = _seaborn_axes()
    import pandas as pd
    import seaborn as sns

    ax = sns.histplot(
        pd.DataFrame(PENGUINS), x="flipper", hue="species", multiple="fill", bins=fill_mark["bins"]
    )
    theirs: dict[float, list[float]] = {}
    for patch in ax.patches:
        if patch.get_height() > 0:
            theirs.setdefault(round(patch.get_x(), 6), []).append(patch.get_height())
    ours: dict[float, list[float]] = {}
    for left, height in zip(shares["left"], shares["height"], strict=True):
        if height > 0:
            ours.setdefault(round(float(left), 6), []).append(float(height))
    assert set(ours) == set(theirs)
    for left, heights in ours.items():
        assert np.allclose(sorted(heights), sorted(theirs[left]), rtol=1e-9)
    plt.close("all")
    poly = hx.histplot(PENGUINS, x="flipper", element="poly")
    assert marks(poly)[0]["element"] == "poly" and "<path" in poly.to_svg()
    # Densities weigh only rows of positive weight: one such row has none.
    lone = hx.histplot(
        {"v": [0.0, 0.0, 1000.0], "w": [1.0, 1.0, 0.0]}, x="v", weight="w", bins=2, kde=True
    )
    assert len(hx.statistics(lone).tables["kde"]["density"]) == 0
    with pytest.raises(ValueError, match="histplot weight: column 'w' holds negative values"):
        hx.histplot({"v": [1.0, 2.0], "w": [1.0, -1.0]}, x="v", weight="w", bins=2)
    with pytest.raises(ValueError, match='histplot multiple: "dodge" places bars side by side'):
        hx.histplot(PENGUINS, x="flipper", series="species", multiple="dodge", element="step")


# Weights, estimators, and units ------------------------------------------------------

SUBJECTS = {
    "time": np.repeat(np.arange(10.0), 12),
    "event": np.tile(np.repeat(["cue", "stim"], 6), 10),
    "subject": np.tile([f"s{i}" for i in (3, 1, 10, 7, 2, 5)], 20),
}
SUBJECTS["signal"] = np.sin(SUBJECTS["time"] / 3) + RNG.normal(0, 0.2, 120)
SUBJECTS["w"] = RNG.uniform(0.2, 2, 120)


def test_weighted_estimates_match_seaborns_weighted_aggregator():
    pd = pytest.importorskip("pandas")
    statistics = pytest.importorskip("seaborn._statistics")
    frame = pd.DataFrame({**TIPS, "w": RNG.uniform(0, 3, N)})
    chart = hx.barplot(frame, x="day", y="tip", series="sex", weight="w", seed=2)
    estimates = hx.statistics(chart).tables["estimates"]
    aggregate = statistics.WeightedAggregator("mean", ("ci", 95), n_boot=1000, seed=2)
    for i in range(len(estimates["n"])):
        rows = frame[(frame["day"] == estimates["day"][i]) & (frame["sex"] == estimates["sex"][i])]
        expected = aggregate(rows.rename(columns={"w": "weight"}), "tip")
        assert (estimates["tip"][i], estimates["low"][i], estimates["high"][i]) == pytest.approx(
            tuple(expected), rel=1e-12
        )
    assert "the mean of tip weighted by w" in hx.statistics(chart).description
    line = hx.lineplot(SUBJECTS, x="time", y="signal", weight="w", errorbar=None)
    first = SUBJECTS["time"] == 0
    expected = np.average(SUBJECTS["signal"][first], weights=SUBJECTS["w"][first])
    assert hx.statistics(line).tables["estimates"]["signal"][0] == pytest.approx(expected)
    for refused, message in (
        ({"estimator": "median"}, "barplot weight: weighted estimates are means"),
        ({"errorbar": ("sd", 1)}, "barplot errorbar: weighted means take bootstrap intervals only"),
        ({"units": "sex"}, "barplot units: weighted means resample rows with their weights"),
    ):
        with pytest.raises(ValueError, match=re.escape(message)):
            hx.barplot(frame, x="day", y="tip", weight="w", **refused)
    with pytest.raises(ValueError, match="barplot weight: column 'w' holds negative values"):
        hx.barplot({"g": ["a", "b"], "v": [1.0, 2.0], "w": [1.0, -1.0]}, x="g", y="v", weight="w")


def test_estimators_and_intervals_may_be_functions():
    pd = pytest.importorskip("pandas")
    statistics = pytest.importorskip("seaborn._statistics")
    frame = pd.DataFrame(TIPS)
    spread = lambda v: (float(np.min(v)), float(np.max(v)))  # noqa: E731
    chart = hx.pointplot(frame, x="day", y="tip", estimator=np.median, errorbar=spread)
    estimates = hx.statistics(chart).tables["estimates"]
    aggregate = statistics.EstimateAggregator(np.median, spread)
    for i, day in enumerate(estimates["day"]):
        expected = aggregate(frame[frame["day"] == day], "tip")
        assert (estimates["tip"][i], estimates["low"][i], estimates["high"][i]) == pytest.approx(
            tuple(expected)
        )
    description = hx.statistics(chart).description
    assert "the median of tip" in description and "intervals from a function" in description
    summed = hx.barplot(frame, x="day", y="tip", estimator="sum", errorbar=None)
    totals = hx.statistics(summed).tables["estimates"]
    assert totals["tip"][0] == pytest.approx(frame["tip"][frame["day"] == totals["day"][0]].sum())
    with pytest.raises(ValueError, match=r'barplot errorbar: "se" is the standard error of'):
        hx.barplot(frame, x="day", y="tip", estimator="median", errorbar="se")
    with pytest.raises(ValueError, match=r"barplot estimator: returned nan for day 'thu'"):
        hx.barplot(frame, x="day", y="tip", order=["thu"], estimator=lambda v: math.nan)
    for returned in (np.complex128(2 + 3j), np.timedelta64(3, "D"), "2", 10**1000):
        with pytest.raises(ValueError, match="barplot estimator: returned .* return one finite"):
            hx.barplot(frame, x="day", y="tip", estimator=lambda v, r=returned: r)
    with pytest.raises(
        hg.ChartError, match="barplot estimator: expected a finite number"
    ) as raised:
        hx.barplot(frame, x="day", y="tip", estimator=lambda v: Converting(RuntimeError()))
    assert isinstance(raised.value.__cause__, RuntimeError)
    with pytest.raises(ValueError, match=r"barplot estimator: returned array\(\[.*\]\) for day"):
        hx.barplot(frame, x="day", y="tip", estimator=lambda v: np.percentile(v, [25, 75]))
    with pytest.raises(ValueError, match=r"barplot errorbar: returned \(2.0, 1.0\) for day"):
        hx.barplot(frame, x="day", y="tip", errorbar=lambda v: (2.0, 1.0))
    for returned in (None, (1.0, 2.0, 3.0), (1.0, math.inf)):
        with pytest.raises(ValueError, match="barplot errorbar: returned .* the interval's two"):
            hx.barplot(frame, x="day", y="tip", errorbar=lambda v, r=returned: r)
    points = {"x": [1.0, 1.0, 2.0, 2.0], "y": [1.0, 2.0, 3.0, 4.0]}
    calls = iter([1.0] + [math.nan] * 10_000)
    with pytest.raises(ValueError, match="barplot estimator: returned nan for a resample of day"):
        hx.barplot(frame, x="day", y="tip", order=["thu"], estimator=lambda v: next(calls))
    with pytest.raises(ValueError, match="regplot x_estimator: returned nan for x 1; return one"):
        hx.regplot(points, x="x", y="y", x_estimator=lambda v: math.nan)
    with pytest.raises(ValueError, match=r"regplot x_estimator: returned array\("):
        hx.regplot(points, x="x", y="y", x_estimator=lambda v: np.array([1.0, 2.0]))
    with pytest.raises(ValueError, match='regplot x_estimator: expected "mean"'):
        hx.regplot(points, x="x", y="y", x_estimator="mode")  # type: ignore[arg-type]


def test_units_resample_units_then_their_rows_as_seaborn_does():
    pd = pytest.importorskip("pandas")
    statistics = pytest.importorskip("seaborn._statistics")
    frame = pd.DataFrame(SUBJECTS)
    chart = hx.pointplot(frame, x="event", y="signal", units="subject", seed=4, n_boot=300)
    estimates = hx.statistics(chart).tables["estimates"]
    aggregate = statistics.EstimateAggregator("mean", ("ci", 95), n_boot=300, seed=4)
    for i, event in enumerate(estimates["event"]):
        rows = frame[frame["event"] == event].rename(columns={"subject": "units"})
        expected = aggregate(rows, "signal")
        assert (estimates["signal"][i], estimates["low"][i], estimates["high"][i]) == (
            pytest.approx(tuple(expected), rel=1e-12)
        )
    assert "resamples of the units of subject and the rows within them" in (
        hx.statistics(chart).description
    )
    with pytest.raises(ValueError, match="barplot units: units are what bootstrap intervals"):
        hx.barplot(frame, x="event", y="signal", units="subject", errorbar=("sd", 1))
    with pytest.raises(ValueError, match="barplot units: column 'event' is plotted"):
        hx.barplot(frame, x="event", y="signal", units="event")


def test_rows_group_by_more_combinations_of_levels_than_an_index_counts():
    from herceg.express import _common

    levels = _common.Levels(np.arange(2000), tuple(map(str, range(2000))))
    groups = list(_common.group([levels] * 6, np.array([7, 1])))
    assert [(key, rows.tolist()) for key, rows in groups] == [((1,) * 6, [1]), ((7,) * 6, [7])]


def test_lineplot_units_draw_a_line_per_unit_in_its_series_color():
    chart = hx.lineplot(
        SUBJECTS,
        x="time",
        y="signal",
        series="event",
        units="subject",
        estimator=None,
        errorbar=None,
    )
    (line,) = marks(chart)
    assert line["series"] == "event"
    spec, buffers = chart.to_spec()
    drawn = spec["data"]["data"]["columns"]
    y = np.frombuffer(buffers[drawn["signal"]["buffer"]], dtype="<f8")
    # Twelve units' lines, each broken from the next by a missing value.
    assert np.isnan(y).sum() == 11 and len(y) == 120 + 11
    rows = hx.statistics(chart).tables["rows"]
    assert len(rows["signal"]) == 120 and "one line per subject" in hx.statistics(chart).description
    with pytest.raises(ValueError, match="lineplot units: a line per unit draws each unit's rows"):
        hx.lineplot(SUBJECTS, x="time", y="signal", units="subject")
    assert "<svg" in chart.to_svg()


def test_kde_and_ecdf_weights_follow_seaborn():
    statistics = pytest.importorskip("seaborn._statistics")
    flipper = PENGUINS["flipper"]
    weights = RNG.uniform(0.1, 2, PENGUINS_N)
    data = {**PENGUINS, "w": weights}
    kde = hx.kdeplot(data, x="flipper", weight="w")
    density = hx.statistics(kde).tables["density"]
    expected, grid = statistics.KDE()(flipper, weights=weights)
    assert np.allclose(density["flipper"], grid, rtol=1e-12)
    assert np.allclose(density["density"], expected, rtol=1e-10)
    ecdf = hx.ecdfplot(data, x="flipper", weight="w", normalize="count")
    steps = hx.statistics(ecdf).tables["ecdf"]
    heights, values = statistics.ECDF(stat="count")(flipper, weights=weights)
    # Seaborn steps at every row; ours at each distinct value, as its last row does.
    theirs = dict(zip(values[1:], heights[1:], strict=True))
    assert np.allclose(steps["flipper"], list(theirs))
    assert np.allclose(steps["Count"], list(theirs.values()), rtol=1e-12)
    assert "each row weighted by w" in hx.statistics(ecdf).description
    pair = hx.kdeplot(data, x="flipper", y="mass", weight="w", grid_size=40)
    cells = hx.statistics(pair).tables["density"]
    expected, (xs, ys) = statistics.KDE(gridsize=40)(flipper, PENGUINS["mass"], weights=weights)
    assert np.allclose(np.unique(cells["flipper"]), xs) and np.allclose(
        np.unique(cells["mass"]), ys
    )
    ours = cells["density"].reshape(40, 40)
    # Both indexed [y, x]; ours sets tails below a billionth of the peak to 0.
    theirs = np.where(expected < expected.max() * 1e-9, 0, expected)
    assert np.allclose(ours, theirs, rtol=1e-9, atol=expected.max() * 1e-9)
    # A covariance rounding leaves short of positive definite draws no density.
    line = hx.kdeplot(
        {"x": [0.0, 1.0, 2.0], "y": [0.0, 10.0, 20.0], "w": [1.0, 2.0, 3.0]},
        x="x",
        y="y",
        weight="w",
    )
    assert len(hx.statistics(line).tables["density"]["density"]) == 0
    # A panel of too few weighed rows has no density, rather than failing.
    light = {**data, "w": np.where(PENGUINS["sex"] == "f", 0.0, weights)}
    split = hx.kdeplot(light, x="flipper", y="mass", weight="w", facet_column="sex")
    assert set(hx.statistics(split).tables["density"]["sex"]) == {"m"}
    with pytest.raises(ValueError, match="kdeplot weight: column 'flipper' is plotted"):
        hx.kdeplot(data, x="flipper", weight="flipper")


# Regression variants ------------------------------------------------------------------


def test_logistic_robust_and_logx_fits_follow_seaborn():
    regression = pytest.importorskip("seaborn.regression")
    pytest.importorskip("statsmodels")
    x = RNG.uniform(0.5, 10, 150)
    outcome = (RNG.uniform(size=150) < 1 / (1 + np.exp(-(x - 5)))).astype(float)
    y = 1 + 2 * np.log(x) + RNG.standard_t(2, 150)
    data = {"x": x, "outcome": outcome, "y": y}
    for kind, column in (("logistic", "outcome"), ("robust", "y"), ("logx", "y")):
        chart = hx.regplot(data, x="x", y=column, n_boot=100, seed=5, **{kind: True})
        fit = hx.statistics(chart).tables["fit"]
        plotter = regression._RegressionPlotter(x, data[column], n_boot=100, seed=5, **{kind: True})
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            _, yhat, (low, high) = plotter.fit_regression(grid=fit["x"])
        assert np.allclose(fit[column], yhat, rtol=1e-8)
        assert np.allclose(fit["low"], low, rtol=1e-6) and np.allclose(fit["high"], high, rtol=1e-6)
    described = hx.statistics(hx.regplot(data, x="x", y="outcome", logistic=True)).description
    assert "logistic regression fits" in described
    with pytest.raises(ValueError, match="regplot robust: logistic and robust each choose"):
        hx.regplot(data, x="x", y="outcome", logistic=True, robust=True)
    with pytest.raises(ValueError, match="regplot logistic: column 'y' holds values outside"):
        hx.regplot(data, x="x", y="y", logistic=True)
    with pytest.raises(ValueError, match="regplot weight: weights weigh least-squares fits"):
        hx.regplot({**data, "w": x}, x="x", y="y", robust=True, weight="w")
    with pytest.raises(ValueError, match="regplot x_jitter: jitter would move points off"):
        hx.regplot(data, x="x", y="y", x_jitter=0.1)


def test_regplot_estimates_points_per_x_or_bin_as_seaborn_does():
    regression = pytest.importorskip("seaborn.regression")
    x = np.round(RNG.uniform(0, 10, 120))
    y = x + RNG.normal(0, 1, 120)
    data = {"x": x, "y": y}
    for options in ({"x_estimator": np.mean}, {"x_bins": 4}, {"x_bins": 4, "x_ci": "sd"}):
        chart = hx.regplot(data, x="x", y="y", n_boot=200, seed=6, **options)
        points, errors, *_ = marks(chart)
        assert points["type"] == "point" and errors["type"] == "errorbar"
        estimates = hx.statistics(chart).tables["estimates"]
        plotter = regression._RegressionPlotter(x, y, n_boot=200, seed=6, **options)
        xs, ys, cis = plotter.estimate_data
        assert np.allclose(estimates["x"], xs) and np.allclose(estimates["y"], ys)
        assert np.allclose(estimates["low"], [c[0] for c in cis], rtol=1e-12)
        assert np.allclose(estimates["high"], [c[1] for c in cis], rtol=1e-12)
    # The fit still uses every row.
    binned = hx.statistics(hx.regplot(data, x="x", y="y", x_bins=3, ci=None)).tables["fit"]
    plain = hx.statistics(hx.regplot(data, x="x", y="y", ci=None)).tables["fit"]
    assert np.allclose(binned["y"], plain["y"])
    nothing = hx.regplot(data, x="x", y="y", x_bins=3, x_ci=None, fit_reg=False)
    assert [mark["type"] for mark in marks(nothing)] == ["point"]


def test_regplot_partials_units_and_weights():
    sm = pytest.importorskip("statsmodels.api")
    regression = pytest.importorskip("seaborn.regression")
    x = RNG.uniform(0, 10, 90)
    other = RNG.normal(0, 1, 90)
    subject = RNG.choice(list("abcdef"), 90)
    w = RNG.uniform(0.2, 3, 90)
    y = 1 + 0.5 * x + 2 * other + RNG.normal(0, 0.5, 90)
    data = {"x": x, "y": y, "other": other, "subject": subject, "w": w}
    partial = hx.regplot(data, x="x", y="y", y_partial="other", ci=None)
    plotter = regression._RegressionPlotter(x, y, y_partial=other, ci=None)
    grid = hx.statistics(partial).tables["fit"]["x"]
    _, yhat, _ = plotter.fit_regression(grid=grid)
    assert np.allclose(hx.statistics(partial).tables["fit"]["y"], yhat, rtol=1e-9)
    units = hx.regplot(data, x="x", y="y", units="subject", n_boot=100, seed=2)
    plotter = regression._RegressionPlotter(x, y, units=subject, n_boot=100, seed=2)
    fit = hx.statistics(units).tables["fit"]
    _, _, (low, high) = plotter.fit_regression(grid=fit["x"])
    assert np.allclose(fit["low"], low, rtol=1e-8) and np.allclose(fit["high"], high, rtol=1e-8)
    weighted = hx.regplot(data, x="x", y="y", weight="w", ci=None)
    wls = sm.WLS(y, sm.add_constant(x), weights=w).fit()
    coefficients = hx.statistics(weighted).tables["coefficients"]
    assert np.allclose([coefficients["x^0"][0], coefficients["x^1"][0]], wls.params, rtol=1e-9)
    # Rows of no weight take no part in a fit, however far off their x.
    far = hx.regplot(
        {"x": [0.0, 1.0, 1e16], "y": [0.0, 1.0, 0.0], "w": [1.0, 1.0, 0.0]},
        x="x",
        y="y",
        weight="w",
        ci=None,
    )
    coefficients = hx.statistics(far).tables["coefficients"]
    assert (coefficients["x^0"][0], coefficients["x^1"][0]) == pytest.approx((0.0, 1.0), abs=1e-12)
    # Nor in the partials' effects.
    base = {"x": [0.0, 1.0, 2.0, 3.0], "y": [1.0, 1.0, 5.0, 7.0], "p": [0.0, 1.0, 0.0, 1.0]}
    weighed = {**base, "w": [1.0, 1.0, 1.0, 1.0]}
    extra = {
        name: [*column, value]
        for (name, column), value in zip(weighed.items(), (100.0, 1000.0, 10.0, 0.0), strict=True)
    }

    def slope(data):
        chart = hx.regplot(data, x="x", y="y", y_partial="p", weight="w", ci=None)
        return hx.statistics(chart).tables["coefficients"]["x^1"][0]

    assert slope(extra) == pytest.approx(slope(weighed), rel=1e-12)
    # Without truncation, fits reach the x the fits were made over, partials removed.
    shifted = {
        "x": [0.0, 1001.0, 2.0, 1003.0],
        "p": [0.0, 1.0, 0.0, 1.0],
        "y": [1.0, 1.0, 3.0, 3.0],
    }
    wide = hx.regplot(shifted, x="x", y="y", x_partial="p", truncate=False, ci=None)
    reach = hx.statistics(wide).tables["fit"]["x"]
    assert (reach.min(), reach.max()) == pytest.approx((500.5, 502.5))
    logged = {"x": [1.0, 2.0, 3.0, -1.0], "y": [1.0, 2.0, 3.0, 100.0], "w": [1.0, 1.0, 1.0, 0.0]}
    assert (
        "log x"
        in hx.statistics(
            hx.regplot(logged, x="x", y="y", weight="w", logx=True, ci=None)
        ).description
    )
    zero = {"x": [1.0, 2.0, 3.0], "y": [1.0, 5.0, 2.0], "w": [1.0, 0.0, 0.0]}
    nothing = hx.regplot(zero, x="x", y="y", weight="w", ci=None)
    assert "1 group with too few distinct x values had no fit" in (
        hx.statistics(nothing).description
    )
    with pytest.raises(ValueError, match="regplot x_partial: x with another column's effect"):
        hx.regplot(data, x="x", y="y", x_partial="other", logx=True)
    with pytest.raises(ValueError, match="regplot y_partial: outcomes with another column's"):
        hx.regplot(
            {**data, "b": (y > 6).astype(float)}, x="x", y="b", y_partial="other", logistic=True
        )
    robust = hx.residplot(data, x="x", y="y", robust=True)
    rlm = sm.RLM(y, sm.add_constant(x)).fit()
    assert np.allclose(hx.statistics(robust).tables["residuals"]["residual"], rlm.resid)


# Letter values -------------------------------------------------------------------------


def test_boxenplot_draws_the_boxen_mark_with_seaborns_letter_values():
    statistics = pytest.importorskip("seaborn._statistics")
    chart = hx.boxenplot(PENGUINS, x="species", y="flipper", series="sex", depth="trustworthy")
    (mark,) = marks(chart)
    assert mark == {
        "type": "boxen",
        "x": "species",
        "y": "flipper",
        "series": "sex",
        "depth": "trustworthy",
        "data": "data",
    }
    tables = hx.statistics(chart).tables
    boxes, groups = tables["boxes"], tables["groups"]
    keys = zip(groups["species"], groups["sex"], groups["levels"], strict=True)
    for species, sex, levels in keys:
        values = PENGUINS["flipper"][(PENGUINS["species"] == species) & (PENGUINS["sex"] == sex)]
        expected = statistics.LetterValues("trustworthy", 0.007, 0.05)(values)
        assert levels == expected["k"]
        rows = (boxes["species"] == species) & (boxes["sex"] == sex)
        ends = np.r_[boxes["low"][rows], boxes["high"][rows][-1]]
        assert np.array_equal(ends, expected["values"])
    options = hx.boxenplot(
        PENGUINS, x="flipper", y="species", depth=3, width_method="area", outliers=False
    )
    (mark,) = marks(options)
    assert mark["depth"] == 3 and mark["widthMethod"] == "area" and mark["outliers"] is False
    numpy_depth = hx.boxenplot(PENGUINS, x="species", y="flipper", depth=np.int64(2))
    assert marks(numpy_depth)[0]["depth"] == 2
    assert "<svg" in chart.to_svg() and "<svg" in options.to_svg()
    with pytest.raises(ValueError, match="boxenplot depth: expected"):
        hx.boxenplot(PENGUINS, x="species", y="flipper", depth="quartiles")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="boxenplot depth: .* from 1 to 52; received 1000000000"):
        hx.boxenplot(PENGUINS, x="species", y="flipper", depth=10**9)
    with pytest.raises(ValueError, match="boxenplot outlier_proportion: expected a number between"):
        hx.boxenplot(PENGUINS, x="species", y="flipper", outlier_proportion=1.5)
    for seaborn, ours in (("k_depth", "depth"), ("outlier_prop", "outlier_proportion")):
        with pytest.raises(
            TypeError, match=f"boxenplot {seaborn}: no such option; did you mean '{ours}'"
        ):
            hx.boxenplot(PENGUINS, x="species", y="flipper", **{seaborn: 1})
    for function in (hx.barplot, hx.regplot, hx.ecdfplot):
        with pytest.raises(TypeError, match="weights: no such option; did you mean 'weight'"):
            function(PENGUINS, x="flipper", y="mass", weights="mass")


def _violin_spans(ax):
    """Each of Seaborn's violins: its values, and its half width at each, from its polygon."""
    spans = []
    for collection in ax.collections:
        vertices = collection.get_paths()[0].vertices
        values = np.unique(vertices[:, 1])
        across = [vertices[vertices[:, 1] == value, 0] for value in values]
        spans.append((values, np.array([(x.max() - x.min()) / 2 for x in across])))
    return spans


def test_violinplot_densities_and_widths_follow_seaborn():
    plt = _seaborn_axes()
    import pandas as pd
    import seaborn as sns

    frame = pd.DataFrame(PENGUINS)
    for kwargs in (
        {},
        {"density_norm": "count"},
        {"density_norm": "width", "bw_method": "silverman", "bw_adjust": 0.5, "cut": 0},
        {"hue": "sex", "density_norm": "area"},
        {"hue": "sex", "density_norm": "count", "common_norm": True, "bw_method": 0.3},
    ):
        hue = kwargs.pop("hue", None)
        chart = hx.violinplot(
            frame, x="species", y="flipper", series=hue, inner="none", grid_size=40, **kwargs
        )
        densities = hx.statistics(chart).tables["densities"]
        ax = sns.violinplot(
            frame, x="species", y="flipper", hue=hue, inner=None, gridsize=40, **kwargs
        )
        # Seaborn's half width: 0.4 of a category, shared by dodged series.
        half = 0.4 / (2 if hue else 1)
        spans = _violin_spans(ax)
        groups = [("species",)] if hue is None else [("species", "sex")]
        keys = sorted(
            {
                tuple(densities[name][i] for name in groups[0])
                for i in range(len(densities["flipper"]))
            }
        )
        assert len(spans) == len(keys)
        for key in keys:
            rows = np.all(
                [densities[name] == value for name, value in zip(groups[0], key, strict=True)],
                axis=0,
            )
            grid, width = densities["flipper"][rows], densities["width"][rows]
            matched = [span for values, span in spans if np.allclose(values, grid, rtol=1e-9)]
            assert len(matched) == 1, key
            assert np.allclose(matched[0] / half, width, rtol=1e-6, atol=1e-9), (kwargs, key)
        plt.close("all")
    (mark,) = marks(chart)
    assert mark["bandwidth"] == {"method": 0.3} and mark["gridSize"] == 40
    assert mark["densityNorm"] == "count" and mark["commonNorm"] is True
    assert "cut" in mark and "dodge" not in mark


def test_categorical_plots_dodge_and_outline_as_seaborn_says():
    redundant = {
        "day": ["a", "a", "b", "b"],
        "sex": ["f", "f", "m", "m"],
        "tip": [1.0, 2.0, 3.0, 4.0],
    }
    for function in (hx.barplot, hx.boxplot, hx.boxenplot, hx.violinplot):
        name = function.__name__
        # "auto" dodges where a category holds two series, as Seaborn's _dodge_needed.
        assert "dodge" not in marks(function(TIPS, x="day", y="tip", series="sex"))[0]
        assert marks(function(redundant, x="day", y="tip", series="sex"))[0]["dodge"] is False
        assert (
            marks(function(TIPS, x="day", y="tip", series="sex", dodge=False))[0]["dodge"] is False
        )
        assert (
            "dodge" not in marks(function(redundant, x="day", y="tip", series="sex", dodge=True))[0]
        )
        assert "dodge" not in marks(function(TIPS, x="day", y="tip", dodge=False))[0]
        outlined = marks(function(TIPS, x="day", y="tip", series="sex", filled=False))[0]
        assert outlined["fillOpacity"] == 0, name
        with pytest.raises(ValueError, match=f'{name} dodge: expected True, False, or "auto"'):
            function(TIPS, x="day", y="tip", dodge="yes")  # type: ignore[arg-type]
        with pytest.raises(ValueError, match=f"{name} filled: expected True or False"):
            function(TIPS, x="day", y="tip", filled=1)  # type: ignore[arg-type]
        assert "<svg" in function(TIPS, x="day", y="tip", series="sex", filled=False).to_svg()
    bars, errors = marks(hx.barplot(TIPS, x="day", y="tip", series="sex", filled=False))
    # Outlined bars' intervals take the series' colors.
    assert bars["outline"] is True and "stroke" not in errors
    overlapping = marks(hx.barplot(TIPS, x="day", y="tip", series="sex", dodge=False))
    assert overlapping[0]["dodge"] is False and "dodge" not in overlapping[1]
    # Split violins share the center whatever dodge says.
    halves = hx.violinplot(
        PENGUINS, x="species", y="flipper", series="sex", split=True, dodge=False
    )
    assert "dodge" not in marks(halves)[0]


def test_violinplot_refuses_kernels_it_cannot_take():
    for kwargs, message in (
        ({"bw_method": "nrd0"}, 'violinplot bw_method: expected "scott" or "silverman"'),
        ({"bw_adjust": 0}, "violinplot bw_adjust: expected a positive number"),
        ({"cut": -1}, "violinplot cut: expected a number of at least 0"),
        ({"grid_size": 1}, "violinplot grid_size: expected a whole number of at least 2"),
        ({"grid_size": 600}, "violinplot grid_size: expected a whole number from 2 to 512"),
        ({"density_norm": "peak"}, 'violinplot density_norm: expected "area", "count", or "width"'),
        ({"common_norm": 1}, "violinplot common_norm: expected True or False"),
    ):
        with pytest.raises(ValueError, match=re.escape(message)):
            hx.violinplot(PENGUINS, x="species", y="flipper", **kwargs)  # type: ignore[arg-type]
    singular = hx.violinplot({"g": ["a", "a", "b", "b"], "v": [1.0, 1.0, 2.0, 3.0]}, x="g", y="v")
    assert set(hx.statistics(singular).tables["densities"]["g"]) == {"b"}
    assert "<svg" in singular.to_svg()


def test_histplot_shrinks_and_outlines_bars_as_seaborn_does():
    plt = _seaborn_axes()
    import seaborn as sns

    chart = hx.histplot(PENGUINS, x="flipper", series="species", shrink=0.6, binwidth=4)
    (mark,) = marks(chart)
    assert mark["shrink"] == 0.6 and "outline" not in mark
    ax = sns.histplot(PENGUINS, x="flipper", hue="species", shrink=0.6, binwidth=4)
    # Each bar is 0.6 of the spacing between bars of a series.
    lefts = sorted(patch.get_x() for patch in ax.patches[: len(ax.patches) // 3])
    assert ax.patches[0].get_width() / (lefts[1] - lefts[0]) == pytest.approx(0.6, rel=1e-9)
    plt.close("all")
    assert "each bar 60% of its bin" in hx.statistics(chart).description
    (outlined,) = marks(hx.histplot(PENGUINS, x="flipper", filled=False))
    assert outlined["outline"] is True and outlined["fillOpacity"] == 0
    assert "shrink" not in outlined
    (steps,) = marks(hx.histplot(PENGUINS, x="flipper", element="step", filled=False))
    assert steps["fillOpacity"] == 0 and "outline" not in steps
    for kwargs, message in (
        ({"shrink": 0}, "histplot shrink: expected a share of the bin above 0, up to 1"),
        ({"shrink": 0.5, "element": "poly"}, 'histplot shrink: narrows bars; pass element="bars"'),
        ({"filled": "no"}, "histplot filled: expected True or False"),
        ({"thresh": 2}, "histplot thresh: leaves out or colors the cells of a bivariate"),
        ({"pmax": 0.5}, "histplot pmax: leaves out or colors the cells of a bivariate"),
    ):
        with pytest.raises(ValueError, match=re.escape(message)):
            hx.histplot(PENGUINS, x="flipper", **kwargs)  # type: ignore[arg-type]
    for kwargs, message in (
        ({"shrink": 0.5}, "histplot shrink: for histograms of x or y alone"),
        ({"filled": False}, "histplot filled: for histograms of x or y alone"),
        ({"pthresh": 2}, "histplot pthresh: expected a proportion from 0 to 1"),
        ({"thresh": -1}, "histplot thresh: expected a number of at least 0, or None"),
    ):
        with pytest.raises(ValueError, match=re.escape(message)):
            hx.histplot(PENGUINS, x="flipper", y="mass", **kwargs)  # type: ignore[arg-type]


def test_bivariate_histplot_thresholds_and_color_tops_follow_seaborn():
    plt = _seaborn_axes()
    import seaborn as sns

    for kwargs in (
        {},
        {"thresh": 3},
        {"thresh": None},
        {"pthresh": 0.2},
        {"pmax": 0.8},
        {"pthresh": 0.1, "pmax": 0.9, "stat": "density"},
    ):
        ours = {("normalize" if k == "stat" else k): v for k, v in kwargs.items()}
        chart = hx.histplot(PENGUINS, x="flipper", y="mass", bins=8, **ours)
        (mark,) = marks(chart)
        ax = sns.histplot(PENGUINS, x="flipper", y="mass", bins=8, **kwargs)
        mesh = ax.collections[0]
        heights = np.ma.getdata(mesh.get_array()).ravel()
        drawn = int(np.ma.count(mesh.get_array()))
        threshold = mark.get("threshold")
        if threshold is False:
            assert drawn == heights.size
        else:
            # Cells measuring at most the threshold are left out, as Seaborn masks them.
            assert int(np.count_nonzero(heights > (threshold or 0))) == drawn, kwargs
        top = mark.get("colorDomain", [0, heights.max()])[1]
        assert top == pytest.approx(mesh.norm.vmax, rel=1e-12), kwargs
        plt.close("all")


def _bands(ax):
    """Each of Seaborn's filled densities: its values, and its band's thickness at each."""
    return [
        (
            np.unique(vertices[:, 0]),
            np.array(
                [
                    np.ptp(vertices[vertices[:, 0] == value, 1])
                    for value in np.unique(vertices[:, 0])
                ]
            ),
        )
        for vertices in (c.get_paths()[0].vertices for c in ax.collections)
    ]


def test_kdeplot_stacks_fills_and_shares_grids_as_seaborn_does():
    plt = _seaborn_axes()
    import pandas as pd
    import seaborn as sns

    frame = pd.DataFrame(PENGUINS)
    for multiple in ("stack", "fill"):
        chart = hx.kdeplot(
            frame, x="flipper", series="species", multiple=multiple, grid_size=50, common_norm=True
        )
        (mark,) = marks(chart)
        assert mark["type"] == "area" and mark["stack"] == (True if multiple == "stack" else "fill")
        assert mark["fillOpacity"] == 0.75
        density = hx.statistics(chart).tables["density"]
        levels = ("Adelie", "Gentoo", "Chinstrap")
        grids = {level: density["flipper"][density["species"] == level] for level in levels}
        # Stacked densities share one grid.
        assert all(np.array_equal(grids["Adelie"], grid) for grid in grids.values())
        curves = {level: density["density"][density["species"] == level] for level in levels}
        total = sum(curves.values())
        ax = sns.kdeplot(
            frame, x="flipper", hue="species", multiple=multiple, gridsize=50, common_norm=True
        )
        bands = _bands(ax)
        for level in levels:
            thickness = curves[level] / total if multiple == "fill" else curves[level]
            assert any(
                np.allclose(values, grids[level], rtol=1e-9)
                and np.allclose(band, thickness, rtol=1e-6, atol=1e-12)
                for values, band in bands
            ), (multiple, level)
        plt.close("all")
    # Lines on one grid, as Seaborn's common_grid.
    shared = hx.kdeplot(
        frame, x="flipper", series="species", common_grid=True, common_norm=False, grid_size=50
    )
    density = hx.statistics(shared).tables["density"]
    ax = sns.kdeplot(
        frame, x="flipper", hue="species", common_grid=True, common_norm=False, gridsize=50
    )
    curves = _lines_by_x(ax)
    for level in ("Adelie", "Gentoo", "Chinstrap"):
        rows = density["species"] == level
        assert _matches(density["flipper"][rows], density["density"][rows], curves), level
    plt.close("all")
    # Panels share it too, as Seaborn's facets do.
    paneled = hx.kdeplot(frame, x="flipper", facet_column="species", common_grid=True, grid_size=50)
    density = hx.statistics(paneled).tables["density"]
    grid = sns.displot(
        frame,
        x="flipper",
        col="species",
        kind="kde",
        common_grid=True,
        common_norm=False,
        gridsize=50,
    )
    for ax in grid.axes.flat:
        level = ax.get_title().removeprefix("species = ")
        rows = density["species"] == level
        assert np.array_equal(density["flipper"][rows], density["flipper"][: rows.sum()])
        assert _matches(density["flipper"][rows], density["density"][rows], _lines_by_x(ax)), level
    plt.close("all")
    outlined = marks(
        hx.kdeplot(frame, x="flipper", series="species", multiple="stack", filled=False)
    )
    assert outlined[0]["fillOpacity"] == 0 and outlined[0]["line"] is True
    # Stacks are areas, outlined or not, which take no line width.
    with pytest.raises(ValueError, match="^kdeplot encode: has no stroke_width channel"):
        hx.kdeplot(
            frame,
            x="flipper",
            series="species",
            multiple="stack",
            filled=False,
            encode={"stroke_width": {"value": 3}},
        )
    # Without series, there is nothing to stack: a filled density.
    (alone,) = marks(hx.kdeplot(frame, x="flipper", multiple="fill"))
    assert alone["type"] == "area" and "stack" not in alone
    with pytest.raises(ValueError, match='kdeplot multiple: expected "layer", "stack", or "fill"'):
        hx.kdeplot(frame, x="flipper", multiple="dodge")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="kdeplot multiple: for densities of x or y alone"):
        hx.kdeplot(frame, x="flipper", y="mass", multiple="stack")


ALIKE = {"g": ["a"] * 900, "v": [3.0] * 900, "u": [4.0] * 900}


@pytest.mark.parametrize(
    "make",
    [
        lambda **panel: hx.histplot(ALIKE, x="v", weight="u", **panel),
        lambda **panel: hx.histplot(ALIKE, x="v", y="u", weight="u", **panel),
        lambda **panel: hx.kdeplot(ALIKE, x="v", **panel),
        lambda **panel: hx.kdeplot(ALIKE, x="v", y="u", **panel),
        lambda **panel: hx.swarmplot(ALIKE, x="g", y="v", **panel),
    ],
    ids=["histplot", "histplot-2d", "kdeplot", "kdeplot-2d", "swarmplot"],
)
def test_express_warnings_point_at_the_callers_line(make):
    def warned(call):
        with pytest.warns(UserWarning) as told:
            made = call()
        # On the lambda's line, whatever of herceg runs between.
        assert {(w.filename, w.lineno) for w in told} == {(__file__, call.__code__.co_firstlineno)}
        return made

    chart = warned(make)
    warned(lambda: hx.recompute(chart, ALIKE))
    (cell,) = hg.Chart().columns(1)
    with pytest.warns(UserWarning) as told:
        make(panel=cell.panel("p"))
    assert {(w.filename, w.lineno) for w in told} == {(__file__, make.__code__.co_firstlineno)}


def test_kdeplot_warns_of_singular_densities_unless_told_not_to():
    data = {"g": ["a", "a", "a", "b", "b"], "v": [1.0, 2.0, 4.0, 3.0, 3.0]}
    with pytest.warns(UserWarning, match="kdeplot: g 'b' has fewer than two distinct values of v"):
        hx.kdeplot(data, x="v", series="g")
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        quiet = hx.kdeplot(data, x="v", series="g", warn_singular=False)
    assert set(hx.statistics(quiet).tables["density"]["g"]) == {"a"}
    flat = {"x": [1.0, 2.0, 3.0, 4.0], "y": [2.0, 4.0, 6.0, 8.0]}
    with pytest.warns(UserWarning, match="kdeplot: the data has too few or too alike values"):
        hx.kdeplot(flat, x="x", y="y")
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        hx.kdeplot(flat, x="x", y="y", warn_singular=False)


def test_rugplot_keeps_its_length_clear_on_the_other_axis():
    spec, _ = hx.rugplot(PENGUINS, x="flipper", length=10).to_spec()
    assert spec["y"]["padding"] == {"px": 10.0} and spec["y"]["show"] is False
    spec, _ = hx.rugplot(PENGUINS, y="flipper").to_spec()
    assert spec["x"]["padding"] == {"px": 8.0}
    spec, _ = hx.rugplot(PENGUINS, x="flipper", expand_margins=False).to_spec()
    assert "padding" not in spec["y"]
    # The caller's own padding stays.
    spec, _ = hx.rugplot(PENGUINS, x="flipper", y_axis=hg.AxisOptions(padding=0.1)).to_spec()
    assert spec["y"]["padding"] == 0.1
    # Points drawn over the rug stay off its ticks.
    chart = hx.rugplot(PENGUINS, x="flipper")
    chart.point("flipper", "mass", data={"flipper": PENGUINS["flipper"], "mass": PENGUINS["mass"]})
    assert "<svg" in chart.to_svg()
    with pytest.raises(ValueError, match="rugplot expand_margins: expected True or False"):
        hx.rugplot(PENGUINS, x="flipper", expand_margins=1)  # type: ignore[arg-type]
