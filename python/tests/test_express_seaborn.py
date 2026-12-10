"""herceg.express's relational, matrix, and composite parameters, each
against what Seaborn 0.13 computes or draws for the same fixture."""

import numpy as np
import pytest

import herceg.express as hx

pd = pytest.importorskip("pandas")
sns = pytest.importorskip("seaborn")
mpl = pytest.importorskip("matplotlib")
mpl.use("Agg")
plt = pytest.importorskip("matplotlib.pyplot")
relational = pytest.importorskip("seaborn.relational")

RNG = np.random.default_rng(11)
N = 240
TIPS = pd.DataFrame(
    {
        "time": RNG.integers(0, 6, N).astype(float),
        "sex": RNG.choice(["female", "male"], N),
        "smoker": RNG.choice(["Yes", "No", "Maybe"], N),
        "party": RNG.integers(1, 6, N).astype(float),
        "tip": np.round(RNG.gamma(2.0, 1.5, N), 2),
    }
)
#: Seaborn's widths are points of Matplotlib's 1.5 point line; Express's,
#: pixels of the theme's 2 pixel line.
SCALE = 2 / 1.5


@pytest.fixture(autouse=True)
def _close_figures():
    yield
    plt.close("all")


def _looks(chart):
    """The lines' looks by combination, and each combination's levels."""
    spec = chart.to_spec()[0]
    line = next(mark for mark in spec["marks"] if mark["type"] == "line")
    return line["style"]["by"]["map"]


def _seaborn(variables, sizes=None, size_order=None, size_norm=None, dashes=True, style_order=None):
    """Seaborn's lineplot mappings of `variables`, as lineplot sets them up."""
    plotter = relational._LinePlotter(data=TIPS, variables=variables)
    if "size" in variables:
        plotter.map_size(sizes=sizes, order=size_order, norm=size_norm)
    if "style" in variables:
        plotter.map_style(markers=False, dashes=dashes, order=style_order)
    return plotter


# lineplot size ---------------------------------------------------------------------


def test_lineplot_size_maps_numbers_linearly_as_seaborn():
    chart = hx.lineplot(TIPS, x="time", y="tip", size="party", errorbar=None)
    looks = _looks(chart)
    plotter = _seaborn({"x": "time", "y": "tip", "size": "party"})
    for level in (1.0, 2.0, 3.0, 4.0, 5.0):
        assert looks[str(int(level))]["strokeWidth"] == pytest.approx(
            plotter._size_map(level) * SCALE
        )
    # Widths of their own, in pixels, and a norm clipping values outside it.
    chart = hx.lineplot(
        TIPS, x="time", y="tip", size="party", sizes=(1, 6), size_norm=(2, 4), errorbar=None
    )
    plotter = _seaborn({"x": "time", "y": "tip", "size": "party"}, sizes=(1, 6), size_norm=(2, 4))
    looks = _looks(chart)
    for level in (1.0, 2.0, 3.0, 4.0, 5.0):
        assert looks[str(int(level))]["strokeWidth"] == pytest.approx(plotter._size_map(level))
    # What Seaborn draws: a line per level, each its width.
    ax = sns.lineplot(TIPS, x="time", y="tip", size="party", sizes=(1, 6), errorbar=None)
    drawn = sorted(line.get_linewidth() for line in ax.lines[:5])
    ours = hx.lineplot(TIPS, x="time", y="tip", size="party", sizes=(1, 6), errorbar=None)
    assert sorted(look["strokeWidth"] for look in _looks(ours).values()) == pytest.approx(drawn)


def test_lineplot_size_maps_categories_evenly_from_the_widest():
    for sizes, order in ((None, None), ((1, 3), ["No", "Yes", "Maybe"]), ([4, 2, 1], None)):
        chart = hx.lineplot(
            TIPS, x="time", y="tip", size="smoker", sizes=sizes, size_order=order, errorbar=None
        )
        plotter = _seaborn(
            {"x": "time", "y": "tip", "size": "smoker"}, sizes=sizes, size_order=order
        )
        scale = SCALE if sizes is None else 1
        for level, look in _looks(chart).items():
            assert look["strokeWidth"] == pytest.approx(plotter._size_map(level) * scale)
    by_level = {"Yes": 5, "No": 1, "Maybe": 2.5}
    chart = hx.lineplot(TIPS, x="time", y="tip", size="smoker", sizes=by_level, errorbar=None)
    assert {level: look["strokeWidth"] for level, look in _looks(chart).items()} == by_level


def test_lineplot_size_and_series_draw_a_line_per_combination():
    chart = hx.lineplot(TIPS, x="time", y="tip", series="sex", size="smoker", errorbar=None)
    spec = chart.to_spec()[0]
    line = next(mark for mark in spec["marks"] if mark["type"] == "line")
    # Lines per combination, colored by the series, which the legend lists.
    assert line["encode"] == {"color": {"field": "sex"}}
    looks = _looks(chart)
    assert len(looks) == 6 and "female, Yes" in looks
    plotter = _seaborn({"x": "time", "y": "tip", "hue": "sex", "size": "smoker"})
    assert looks["male, Maybe"]["strokeWidth"] == pytest.approx(plotter._size_map("Maybe") * SCALE)
    legends = [guide for guide in spec["guides"] if guide["type"] == "legend"]
    assert [legend.get("title") for legend in legends] == ["smoker", "sex"]
    widths = [entry["swatch"]["strokeWidth"] for entry in legends[0]["entries"]]
    assert widths == pytest.approx(
        [plotter._size_map(level) * SCALE for level in plotter._size_map.levels]
    )
    # Each combination's estimates are Seaborn's.
    estimates = hx.statistics(chart).tables["estimates"]
    ax = sns.lineplot(TIPS, x="time", y="tip", hue="sex", size="smoker", errorbar=None)
    drawn = sorted(tuple(np.round(line.get_ydata(), 9)) for line in ax.lines[:6])
    ours = sorted(
        tuple(np.round(estimates["tip"][(estimates["sex"] == s) & (estimates["smoker"] == k)], 9))
        for s in ("female", "male")
        for k in ("Yes", "No", "Maybe")
    )
    assert ours == drawn


# lineplot style ---------------------------------------------------------------------


def test_lineplot_style_dashes_as_seaborn_in_line_widths():
    chart = hx.lineplot(TIPS, x="time", y="tip", style="smoker", errorbar=None)
    plotter = _seaborn({"x": "time", "y": "tip", "style": "smoker"})
    for level, look in _looks(chart).items():
        dash = plotter._style_map(level, "dashes")
        assert look["dash"] == pytest.approx([length * 2 for length in (dash or ())])
    ordered = hx.lineplot(
        TIPS, x="time", y="tip", style="smoker", style_order=["Maybe", "No", "Yes"], errorbar=None
    )
    plotter = _seaborn(
        {"x": "time", "y": "tip", "style": "smoker"}, style_order=["Maybe", "No", "Yes"]
    )
    for level, look in _looks(ordered).items():
        assert look["dash"] == pytest.approx(
            [n * 2 for n in (plotter._style_map(level, "dashes") or ())]
        )
    # Seaborn's many dashes, past its first five.
    assert hx._line_looks.unique_dashes(12) == [
        tuple(dash) if dash else () for dash in sns._base.unique_dashes(12)
    ]


def test_lineplot_dashes_scale_with_each_lines_width():
    dashes = {"Yes": "", "No": (2, 2), "Maybe": (6, 1)}
    chart = hx.lineplot(
        TIPS,
        x="time",
        y="tip",
        style="smoker",
        dashes=dashes,
        size="sex",
        sizes=(1, 3),
        errorbar=None,
    )
    looks = _looks(chart)
    # Matplotlib scales a dash by its line's width, as Express's pixels do.
    assert looks["female, No"] == {"strokeWidth": 3.0, "dash": [6.0, 6.0]}
    assert looks["male, Maybe"] == {"strokeWidth": 1.0, "dash": [6.0, 1.0]}
    assert looks["male, Yes"]["dash"] == []
    solid = hx.lineplot(TIPS, x="time", y="tip", style="smoker", dashes=False, errorbar=None)
    assert {look["dash"] == [] for look in _looks(solid).values()} == {True}
    listed = hx.lineplot(
        TIPS,
        x="time",
        y="tip",
        style="smoker",
        style_order=["Yes", "No", "Maybe"],
        dashes=["--", (1, 1), ""],
        errorbar=None,
    )
    assert _looks(listed)["Yes"]["dash"] == pytest.approx([7.4, 3.2])
    with pytest.raises(ValueError, match="lineplot dashes: gives no dash for 'Maybe'"):
        hx.lineplot(TIPS, x="time", y="tip", style="smoker", dashes={"Yes": ""}, errorbar=None)
    with pytest.raises(ValueError, match="lineplot dashes: expected 3 dashes"):
        hx.lineplot(TIPS, x="time", y="tip", style="smoker", dashes=[""], errorbar=None)


def test_lineplot_style_without_series_draws_one_color_and_legends_of_its_own():
    chart = hx.lineplot(TIPS, x="time", y="tip", style="smoker", size="party")
    spec = chart.to_spec()[0]
    area, line = spec["marks"]
    # Every line and band one color: one value of a column of their own.
    assert line["encode"] == area["encode"] == {"color": {"field": "lines"}}
    assert spec["data"]["data"]["columns"]["lines"]["dictionary"] == ["lines"]
    legends = [guide.get("title") for guide in spec["guides"] if guide["type"] == "legend"]
    assert legends == ["smoker", "party"]
    assert "widths by party and dashes by smoker" in spec["description"]
    hidden = hx.lineplot(TIPS, x="time", y="tip", style="smoker", legend=False)
    assert "guides" not in hidden.to_spec()[0]
    assert "<svg" in chart.to_svg()


def test_lineplot_size_and_style_mistakes():
    with pytest.raises(ValueError, match="lineplot sizes: applies to the size column"):
        hx.lineplot(TIPS, x="time", y="tip", sizes=(1, 2))
    with pytest.raises(ValueError, match="lineplot size_norm: maps numbers onto widths"):
        hx.lineplot(TIPS, x="time", y="tip", size="sex", size_norm=(0, 1))
    with pytest.raises(ValueError, match="lineplot sizes: expected 2 widths"):
        hx.lineplot(TIPS, x="time", y="tip", size="sex", sizes=[1, 2, 3])
    with pytest.raises(ValueError, match="lineplot style: column 'time' is also plotted"):
        hx.lineplot(TIPS, x="time", y="tip", style="time")
    with pytest.raises(ValueError, match="encode.dash"):
        hx.lineplot(TIPS, x="time", y="tip", style="sex", encode={"dash": {"value": "--"}})


# lineplot orient --------------------------------------------------------------------


def test_lineplot_orient_y_estimates_x_at_each_y_as_seaborn():
    chart = hx.lineplot(TIPS, x="tip", y="time", orient="y", errorbar=("sd", 1))
    spec = chart.to_spec()[0]
    area, line = spec["marks"]
    assert (line["x"], line["y"], line["orient"]) == ("tip", "time", "y")
    assert (area["y"], area["orient"]) == ("time", "y") and {"x1", "x2"} <= set(area)
    estimates = hx.statistics(chart).tables["estimates"]
    ax = sns.lineplot(TIPS, x="tip", y="time", orient="y", errorbar=("sd", 1))
    assert np.allclose(ax.lines[0].get_ydata(), estimates["time"])
    assert np.allclose(ax.lines[0].get_xdata(), estimates["tip"])
    band = ax.collections[0].get_paths()[0].vertices
    assert np.allclose(band[:, 0].min(), estimates["low"].min())
    assert np.allclose(band[:, 0].max(), estimates["high"].max())
    rows = hx.lineplot(TIPS, x="tip", y="time", orient="h", estimator=None, errorbar=None)
    drawn = rows.to_spec()[0]["marks"][0]
    assert (drawn["x"], drawn["y"], drawn["orient"]) == ("tip", "time", "y")
    assert np.all(np.diff(hx.statistics(rows).tables["rows"]["time"]) >= 0)


# regplot and residplot --------------------------------------------------------------


def test_regplot_marker_takes_seaborns_codes_and_herceg_shapes():
    for code, shape in (("+", "cross"), ("s", "square"), ("^", "triangle"), ("x", "x")):
        chart = hx.regplot(TIPS, x="time", y="tip", marker=code, n_boot=20)
        points = chart.to_spec()[0]["marks"][0]
        assert points["type"] == "point" and points["symbol"] == shape
        # The same shape as Matplotlib's marker of that code, filled or drawn.
        ax = sns.regplot(TIPS, x="time", y="tip", marker=code, n_boot=20)
        assert ax.collections[0].get_paths()
    assert "symbol" not in hx.regplot(TIPS, x="time", y="tip", n_boot=20).to_spec()[0]["marks"][0]
    estimates = hx.regplot(TIPS, x="time", y="tip", x_estimator="mean", marker="D", n_boot=20)
    assert estimates.to_spec()[0]["marks"][0]["symbol"] == "diamond"
    with pytest.raises(ValueError, match="regplot marker: expected a shape"):
        hx.regplot(TIPS, x="time", y="tip", marker="hexagon")


def test_residplot_color_paints_points_and_lowess_line_as_seaborn():
    chart = hx.residplot(TIPS, x="time", y="tip", lowess=True, color="#8c2d04")
    rule, points, line = chart.to_spec()[0]["marks"]
    assert points["color"] == "#8c2d04" and line["stroke"] == "#8c2d04"
    ax = sns.residplot(TIPS, x="time", y="tip", lowess=True, color="#8c2d04")
    assert mpl.colors.to_hex(ax.collections[0].get_facecolor()[0]) == "#8c2d04"
    assert mpl.colors.to_hex(ax.lines[-1].get_color()) == "#8c2d04"
    with pytest.raises(ValueError, match="residplot color: expected one color"):
        hx.residplot(TIPS, x="time", y="tip", color="sex")
    with pytest.raises(ValueError, match="and so does encode.color"):
        hx.residplot(TIPS, x="time", y="tip", color="red", encode={"color": {"value": "blue"}})


# jointplot --------------------------------------------------------------------------


def test_jointplot_space_and_ratio_lay_out_seaborns_grid():
    for space, ratio in ((0.2, 5), (0.6, 3), (0.0, 4)):
        chart = hx.jointplot(TIPS, x="time", y="tip", space=space, ratio=ratio, width=600)
        layout = chart.to_spec()[0]["layout"]
        grid = sns.jointplot(TIPS, x="time", y="tip", space=space, ratio=ratio)
        joint = grid.ax_joint.get_position()
        strip = grid.ax_marg_y.get_position()
        total = strip.x1 - joint.x0
        joint_track, strip_track = layout["columns"]
        # The plot's and the strip's widths, and the gap, as shares of the whole.
        assert joint_track / strip_track == pytest.approx(joint.width / strip.width)
        assert layout["gap"]["column"] / 600 == pytest.approx((strip.x0 - joint.x1) / total)


def test_jointplot_marginal_ticks_show_the_strips_count_axes():
    spec = hx.jointplot(TIPS, x="time", y="tip", marginal_ticks=True).to_spec()[0]
    strips = {panel["id"]: panel for panel in spec["panels"]}
    assert strips["x"]["y"].get("show") is not False
    assert strips["y"]["x"].get("show") is not False
    plain = {p["id"]: p for p in hx.jointplot(TIPS, x="time", y="tip").to_spec()[0]["panels"]}
    assert plain["x"]["y"]["show"] is False and plain["y"]["x"]["show"] is False
    grid = sns.jointplot(TIPS, x="time", y="tip", marginal_ticks=True)
    assert len(grid.ax_marg_x.get_yticks()) > 0
    with pytest.raises(ValueError, match="jointplot space: expected a number from 0"):
        hx.jointplot(TIPS, x="time", y="tip", space=-1)


# pairplot ---------------------------------------------------------------------------

PENGUINS = pd.DataFrame(
    {
        "bill": RNG.normal(44, 5, 120),
        "depth": RNG.normal(17, 2, 120),
        "flipper": RNG.normal(200, 14, 120),
        "species": RNG.choice(["Adelie", "Gentoo", "Chinstrap"], 120),
    }
)


def test_pairplot_x_vars_and_y_vars_lay_out_seaborns_grid():
    x_vars, y_vars = ["bill", "depth"], ["flipper", "bill", "depth"]
    chart = hx.pairplot(PENGUINS, x_vars=x_vars, y_vars=y_vars, series="species")
    spec = chart.to_spec()[0]
    grid = sns.pairplot(PENGUINS, x_vars=x_vars, y_vars=y_vars, hue="species")
    assert grid.axes.shape == (3, 2) and len(spec["layout"]["columns"]) == 2
    assert len(spec["panels"]) == 6
    # The distributions where a variable meets itself, as Seaborn's.
    diagonal = sorted(
        tuple(int(n) for n in mark["panel"].split(","))
        for mark in spec["marks"]
        if mark["type"] == "line"
    )
    seaborn_diagonal = sorted((y_vars.index(var), x_vars.index(var)) for var in grid.diag_vars)
    assert diagonal == seaborn_diagonal == [(1, 0), (2, 1)]
    points = [mark for mark in spec["marks"] if mark["type"] == "point"]
    assert {(mark["x"], mark["y"]) for mark in points} == {
        (x, y) for y in y_vars for x in x_vars if x != y
    }
    with pytest.raises(ValueError, match="pairplot x_vars: vars pairs its columns"):
        hx.pairplot(PENGUINS, vars=["bill"], x_vars=["depth"])


def test_pairplot_kinds_draw_seaborns_plots_and_diagonals():
    # Seaborn's automatic diagonal: densities with series or kind="kde".
    for kind, series, diagonal in (
        ("scatter", None, "histogram"),
        ("kde", None, "line"),
        ("hist", None, "histogram"),
        ("reg", "species", "line"),
    ):
        chart = hx.pairplot(PENGUINS, vars=["bill", "depth"], kind=kind, series=series)
        types = {mark["panel"]: mark["type"] for mark in chart.to_spec()[0]["marks"]}
        assert types["0,0"] == types["1,1"] == diagonal
        offdiagonal = {"scatter": "point", "reg": "line", "kde": "contour", "hist": "histogram"}
        assert types["1,0"] == offdiagonal[kind]
    with pytest.raises(ValueError, match='kind="kde" draws one distribution per plot'):
        hx.pairplot(PENGUINS, kind="kde", series="species")


def test_pairplot_reg_fits_each_series_as_seaborns_regplot():
    seaborn_regression = pytest.importorskip("seaborn.regression")
    chart = hx.pairplot(PENGUINS, vars=["bill", "depth"], kind="reg", series="species")
    stats = hx.statistics(chart)
    assert stats.seed == 0 and "95% bootstrap confidence bands" in stats.description
    fit = stats.tables["depth on bill fit"]
    for species in ("Adelie", "Gentoo"):
        rows = PENGUINS[PENGUINS["species"] == species]
        ours = {name: column[fit["species"] == species] for name, column in fit.items()}
        plotter = seaborn_regression._RegressionPlotter(
            rows["bill"], rows["depth"], n_boot=1000, seed=0, ci=95
        )
        grid, line, (low, high) = plotter.fit_regression(grid=ours["bill"])
        assert np.allclose(ours["depth"], line, rtol=1e-9)
        assert np.allclose(ours["low"], low, rtol=1e-8)
        assert np.allclose(ours["high"], high, rtol=1e-8)
    assert "<svg" in chart.to_svg()


# clustermap -------------------------------------------------------------------------

MATRIX = pd.DataFrame(
    RNG.normal(0, 1, (10, 6)) + np.repeat(RNG.normal(0, 3, (2, 6)), 5, axis=0),
    index=[f"r{i}" for i in range(10)],
    columns=list("abcdef"),
)


def test_clustermap_takes_linkages_computed_elsewhere():
    hierarchy = pytest.importorskip("scipy.cluster.hierarchy")
    rows = hierarchy.linkage(MATRIX.to_numpy(), "complete", "cityblock")
    columns = hierarchy.linkage(MATRIX.to_numpy().T, "single")
    chart = hx.clustermap(MATRIX, row_linkage=rows, col_linkage=columns)
    grid = sns.clustermap(MATRIX, row_linkage=rows, col_linkage=columns)
    stats = hx.statistics(chart)
    assert list(stats.tables["row order"]["row"]) == [
        MATRIX.index[i] for i in grid.dendrogram_row.reordered_ind
    ]
    assert list(stats.tables["column order"]["column"]) == [
        MATRIX.columns[j] for j in grid.dendrogram_col.reordered_ind
    ]
    assert np.allclose(stats.tables["row linkage"]["height"], rows[:, 2])
    assert "ordered by the linkage given" in stats.description
    with pytest.raises(
        ValueError,
        match=r"row_linkage: received an array of shape \(8, 4\); give SciPy's linkage of the "
        r"10 rows: 9 merges",
    ):
        hx.clustermap(MATRIX, row_linkage=rows[:-1])
    with pytest.raises(ValueError, match=r"row_linkage: received .*; give SciPy's linkage"):
        hx.clustermap(MATRIX, row_linkage=[["a"] * 4])
    bad = rows.copy()
    bad[0, 0] = 30
    with pytest.raises(ValueError, match=r"row_linkage\[0\]: merges clusters 30"):
        hx.clustermap(MATRIX, row_linkage=bad)
    with pytest.raises(ValueError, match="row_cluster=False orders them as given"):
        hx.clustermap(MATRIX, row_linkage=rows, row_cluster=False)


def test_clustermap_mask_hides_cells_outside_the_ramp():
    mask = np.zeros(MATRIX.shape, dtype=bool)
    mask[np.triu_indices(6, 1)] = True
    chart = hx.clustermap(MATRIX, mask=mask)
    grid = sns.clustermap(MATRIX, mask=mask)
    spec = chart.to_spec()[0]
    heatmap = spec["marks"][0]
    cells = spec["data"][heatmap["data"]]["columns"]
    drawn = {
        (cells["row"]["dictionary"][r], cells["column"]["dictionary"][c])
        for r, c in zip(
            _codes(chart, heatmap, "row"), _codes(chart, heatmap, "column"), strict=True
        )
    }
    # Seaborn's mask, reordered with the heatmap: the cells it leaves out.
    hidden = {
        (row, column)
        for row in grid.mask.index
        for column in grid.mask.columns
        if grid.mask.loc[row, column]
    }
    every = {(row, column) for row in MATRIX.index for column in MATRIX.columns}
    assert drawn == every - hidden
    assert len(hidden) == int(mask.sum())
    assert f"{int(mask.sum())} cells are masked" in spec["description"]
    frame_mask = pd.DataFrame(mask, index=MATRIX.index, columns=MATRIX.columns)
    assert hx.clustermap(MATRIX, mask=frame_mask).to_spec()[0]["description"] == spec["description"]
    with pytest.raises(ValueError, match="clustermap mask: expected True or False for each cell"):
        hx.clustermap(MATRIX, mask=mask[:3])


def test_clustermap_color_strips_are_seaborns_in_leaf_order():
    groups = pd.Series(
        np.where(np.arange(10) < 5, "red", "#1f77b4"), index=MATRIX.index, name="group"
    )
    column_colors = [(0.2, 0.4, 0.6), "green", "green", "#ff7f0e", "black", "white"]
    chart = hx.clustermap(MATRIX, row_colors=groups, col_colors=column_colors, colors_ratio=0.05)
    grid = sns.clustermap(MATRIX, row_colors=groups, col_colors=column_colors, colors_ratio=0.05)
    spec = chart.to_spec()[0]
    # Seaborn's layout of dendrograms, strips, and heatmap.
    assert spec["layout"]["columns"] == pytest.approx(grid.gs.get_width_ratios())
    assert spec["layout"]["rows"] == pytest.approx(grid.gs.get_height_ratios())
    # Each strip's cells in the rows' leaf order, in their colors.
    matrix, cmap = grid.color_list_to_matrix_and_cmap(
        grid.row_colors, grid.dendrogram_row.reordered_ind, axis=0
    )
    expected = [mpl.colors.to_hex(cmap.colors[code]) for code in matrix[:, 0]]
    order = list(hx.statistics(chart).tables["row order"]["row"])
    found = {}
    strips = [
        mark
        for mark in spec["marks"]
        if mark["type"] == "heatmap" and mark.get("panel") == "row colors"
    ]
    # One heatmap for the side's strips, each cell its color's stop of the ramp.
    (mark,) = strips
    assert mark["legend"] is False and mark["inspect"] is False
    assert mark["colorDomain"] == [0, 254] and len(mark["colors"]) == 255
    cells = spec["data"][mark["data"]]["columns"]
    for code, value in zip(
        _codes(chart, mark, "row"), _numbers(chart, mark, mark["color"]), strict=True
    ):
        found[cells["row"]["dictionary"][code]] = mark["colors"][int(value)]
    assert [found[label] for label in order] == expected
    panels = {panel["id"]: panel for panel in spec["panels"]}
    assert set(panels) >= {"row colors", "column colors"}
    with pytest.raises(ValueError, match=r"col_colors\[2\]: expected a hex color"):
        hx.clustermap(MATRIX, col_colors=["red", "blue", "nocolor", "red", "red", "red"])
    with pytest.raises(ValueError, match="expected a color for each of the 10 rows"):
        hx.clustermap(MATRIX, row_colors=["red"] * 3)


def _codes(chart, mark, column):
    """A mark's table's codes of a category column, as the chart holds them."""
    data = chart.to_spec()[1]
    spec = chart.to_spec()[0]
    index = spec["data"][mark["data"]]["columns"][column]["codes"]
    return np.frombuffer(data[index], dtype="<i4")


def _numbers(chart, mark, column):
    """A mark's table's values of a number column."""
    spec, data = chart.to_spec()
    index = spec["data"][mark["data"]]["columns"][column]["buffer"]
    return np.frombuffer(data[index], dtype="<f8")


# Edge cases the review found -------------------------------------------------------


def test_clustermap_keeps_masked_rows_and_columns_in_their_places():
    mask = np.zeros(MATRIX.shape, dtype=bool)
    mask[0, :] = True  # a whole row
    mask[:, 2] = True  # a whole column
    chart = hx.clustermap(MATRIX, mask=mask, row_cluster=False)
    spec = chart.to_spec()[0]
    panels = {panel["id"]: panel for panel in spec["panels"]}
    # Every row and column keeps its band, in leaf order, on every panel sharing it.
    assert panels["matrix"]["y"]["domain"] == list(MATRIX.index)
    order = list(hx.statistics(chart).tables["column order"]["column"])
    assert panels["matrix"]["x"]["domain"] == panels["top"]["x"]["domain"] == order
    assert "r0" in chart.to_svg()
    everything = hx.clustermap(MATRIX, mask=np.ones(MATRIX.shape, dtype=bool))
    assert "60 cells are masked" in everything.to_spec()[0]["description"]


def test_clustermap_strips_of_many_colors_stay_small():
    hierarchy = pytest.importorskip("scipy.cluster.hierarchy")
    n = 400
    values = RNG.normal(0, 1, (n, 2))
    colors = [f"#{i:06x}" for i in range(n)]
    linkage = hierarchy.linkage(values, "average")
    chart = hx.clustermap(values, row_colors=colors, row_linkage=linkage, col_cluster=False)
    spec = chart.to_spec()[0]
    strips = [mark for mark in spec["marks"] if mark.get("panel") == "row colors"]
    # A heatmap per 255 colors, each with the rows' labels once.
    assert len(strips) == 2
    labels = sum(len(spec["data"][m["data"]]["columns"]["row"]["dictionary"]) for m in strips)
    assert labels == 2 * n
    with pytest.raises(ValueError, match=r"row_linkage\[0\]: merges cluster 0 with itself"):
        hx.clustermap(values[:3], row_linkage=[[0, 0, 1.0, 2], [1, 2, 2.0, 3]])


def test_clustermap_strips_name_their_columns_apart_from_the_datas():
    table = {"color": ["x", "y", "z"], "a": [1.0, 2.0, 9.0], "b": [1.0, 2.5, 8.0]}
    chart = hx.clustermap(table, index="color", row_colors=["red", "blue", "red"])
    assert "<svg" in chart.to_svg()


def test_lineplot_style_keeps_the_callers_and_the_themes_widths():
    chart = hx.lineplot(
        TIPS,
        x="time",
        y="tip",
        style="smoker",
        encode={"stroke_width": {"value": 10}},
        style_order=["Yes", "No", "Maybe"],
        errorbar=None,
    )
    looks = _looks(chart)
    assert "strokeWidth" not in looks["Yes"]
    # Dashes in line widths of the caller's 10 pixels.
    assert looks["No"]["dash"] == pytest.approx([40, 15])
    import herceg as hg

    theme = hg.Theme(style=hg.Style(line=hg.LineStyle(stroke_width=3)))
    wide = hx.lineplot(TIPS, x="time", y="tip", size="sex", theme=theme, errorbar=None)
    assert sorted(look["strokeWidth"] for look in _looks(wide).values()) == [1.5, 6.0]
    contrast = hx.lineplot(TIPS, x="time", y="tip", size="sex", theme="high-contrast")
    assert sorted(look["strokeWidth"] for look in _looks(contrast).values()) == [1.25, 5.0]


def test_lineplot_maps_a_categoricals_every_category_as_seaborn():
    frame = TIPS.assign(
        smoker=pd.Categorical(
            TIPS["smoker"].where(TIPS["smoker"] != "Yes", "No"), categories=["Yes", "No", "Maybe"]
        )
    )
    chart = hx.lineplot(frame, x="time", y="tip", style="smoker", size="smoker", errorbar=None)
    plotter = relational._LinePlotter(
        data=frame, variables={"x": "time", "y": "tip", "style": "smoker", "size": "smoker"}
    )
    plotter.map_size()
    plotter.map_style(markers=False, dashes=True)
    looks = _looks(chart)
    assert set(looks) == {"No", "Maybe"}
    for level, look in looks.items():
        width = plotter._size_map(level) * SCALE
        assert look["strokeWidth"] == pytest.approx(width)
        assert look["dash"] == pytest.approx(
            [n * width for n in plotter._style_map(level, "dashes")]
        )


def test_lineplot_legends_follow_the_charts_legend_options():
    import herceg as hg

    chart = hx.lineplot(
        TIPS,
        x="time",
        y="tip",
        series="sex",
        style="smoker",
        legend=hg.LegendOptions(title="Sex", place=hg.Place(side="right")),
    )
    legends = [g for g in chart.to_spec()[0]["guides"] if g["type"] == "legend"]
    assert [g.get("title") for g in legends] == ["smoker", "Sex"]
    assert all(g["place"] == {"side": "right"} for g in legends)
    own = hx.lineplot(
        TIPS, x="time", y="tip", series="sex", style="smoker", guides=[hg.legend(title="Mine")]
    )
    titles = [g.get("title") for g in own.to_spec()[0]["guides"] if g["type"] == "legend"]
    assert titles == ["Mine", "smoker"]
    single = hx.lineplot(TIPS, x="time", y="tip", style="smoker", legend=True)
    area, line = single.to_spec()[0]["marks"]
    assert line["legend"] is False and area["legend"] is False
    assert ">lines</text>" not in single.to_svg()


def test_lineplot_in_a_panel_keeps_its_legends_and_the_charts_theme():
    import herceg as hg

    dashboard = hg.Chart(TIPS, theme="high-contrast")
    left, right = dashboard.columns([1, 1])
    hx.lineplot(TIPS, x="time", y="tip", size="sex", errorbar=None, panel=left.panel("lines"))
    spec = dashboard.to_spec()[0]
    legends = [g for g in spec["guides"] if g["type"] == "legend"]
    assert [(g.get("title"), g.get("panel")) for g in legends] == [("sex", "lines")]
    line = next(mark for mark in spec["marks"] if mark["type"] == "line")
    assert sorted(look["strokeWidth"] for look in line["style"]["by"]["map"].values()) == [
        1.25,
        5.0,
    ]
    del right


def test_pairplot_reads_only_the_columns_it_pairs():
    frame = PENGUINS.assign(junk=[[1, 2]] * len(PENGUINS))
    chart = hx.pairplot(frame, vars=["bill", "depth"])
    assert len(chart.to_spec()[0]["panels"]) == 4


def test_lineplot_size_and_style_keep_the_series_colors_and_legend_settings():
    import herceg as hg

    paint = {"paint": hg.OrdinalScale(map={"female": "#d62728", "male": "#1f77b4"})}
    chart = hx.lineplot(
        TIPS,
        x="time",
        y="tip",
        series="sex",
        style="smoker",
        scales=paint,
        errorbar=None,
        encode=hg.Encodings(color=hg.Channel(series=True, scale="paint")),
    )
    line = chart.to_spec()[0]["marks"][0]
    assert line["encode"]["color"] == {"field": "sex", "scale": "paint"}
    with pytest.raises(ValueError, match="lineplot encode.color: the lines' series are"):
        hx.lineplot(
            TIPS,
            x="time",
            y="tip",
            style="smoker",
            scales=paint,
            encode=hg.Encodings(color=hg.Channel(series=True, scale="paint")),
        )
    constant = hx.lineplot(
        TIPS, x="time", y="tip", style="smoker", encode={"color": {"value": "red"}}
    )
    assert all(mark["legend"] is False for mark in constant.to_spec()[0]["marks"])
    # A chart without legends keeps a panel's plot without them too.
    quiet = hg.Chart(TIPS, legend=False)
    left, _ = quiet.columns([1, 1])
    hx.lineplot(TIPS, x="time", y="tip", size="sex", errorbar=None, panel=left.panel("a"))
    assert not quiet.to_spec()[0].get("guides")


def test_pairplot_kde_rows_reach_their_densities():
    chart = hx.pairplot(PENGUINS, vars=["bill", "depth"], kind="kde")
    panels = {panel["id"]: panel for panel in chart.to_spec()[0]["panels"]}
    assert "domain" not in panels["1,0"]["y"]
    scatter = hx.pairplot(PENGUINS, vars=["bill", "depth"])
    assert "domain" in {p["id"]: p for p in scatter.to_spec()[0]["panels"]}["1,0"]["y"]


def test_clustermap_strips_keep_their_places_and_missing_colors():
    colors = pd.DataFrame(
        {
            "empty": pd.Series([pd.NA] * 10, dtype="string", index=MATRIX.index),
            "group": pd.Series(["red", pd.NA] * 5, dtype="string", index=MATRIX.index),
        }
    )
    chart = hx.clustermap(MATRIX, row_colors=colors)
    panels = {panel["id"]: panel for panel in chart.to_spec()[0]["panels"]}
    assert panels["row colors"]["x"]["domain"] == ["empty", "group"]
    assert panels["corner 1"]["x"]["domain"] == ["empty", "group"]
    assert "<svg" in chart.to_svg()


def test_clustermap_color_strips_from_numpy_table() -> None:
    """A NumPy table of colors gives a strip per row, as a list of lists does."""
    data = np.arange(12).reshape(4, 3)
    strips = [["red"] * 4, ["blue"] * 4]
    from_lists = hx.clustermap(data, row_colors=strips)
    from_array = hx.clustermap(data, row_colors=np.array(strips))
    assert from_array.to_spec()[0] == from_lists.to_spec()[0]
    with pytest.raises(
        ValueError, match=r"row_colors: received .*mixing lists and colors; give a list of colors"
    ):
        hx.clustermap(np.array([[1, 2], [3, 4]]), row_colors=[["red", "blue"], 4])
