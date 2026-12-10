"""Hexagonal bins from Python: the spec they write, what they refuse, and
what they draw."""

import pytest

import herceg as hg

DATA = {"x": [1.0, 1.0, 2.0], "y": [1.0, 1.0, 2.0], "v": [2.0, 6.0, -3.0], "k": ["a", "a", "b"]}


def test_hexbins_write_their_grid_aggregate_and_threshold():
    chart = hg.hexbin(
        DATA,
        "x",
        "y",
        bins={"x": 2, "y": 2},
        extent={"x": (0, 4), "y": (0, 4)},
        aggregate={"op": "mean", "field": "v"},
        min_count=2,
        colors="viridis",
    )
    spec, _ = chart.to_spec()
    assert spec["marks"][0] == {
        "type": "hexbin",
        "x": "x",
        "y": "y",
        "bins": {"x": 2, "y": 2},
        "extent": {"x": [0.0, 4.0], "y": [0.0, 4.0]},
        "aggregate": {"op": "mean", "field": "v"},
        "minCount": 2,
        "colors": "viridis",
        "data": "data",
    }
    # The column a mean reads travels with the others.
    assert sorted(spec["data"]["data"]["columns"]) == ["v", "x", "y"]
    # A chart's method and a panel's write the same mark.
    assert hg.Chart(DATA).hexbin("x", "y", bins=3).to_spec()[0]["marks"][0]["bins"] == 3


def test_hexbins_place_values_on_a_log_ramp():
    chart = hg.hexbin(
        DATA,
        "x",
        "y",
        bins={"x": 2, "y": 2},
        extent={"x": (0, 4), "y": (0, 4)},
        aggregate={"op": "sum", "field": "v"},
        color_type="log",
    )
    assert chart.to_spec()[0]["marks"][0]["colorType"] == "log"
    # The hexagon summing to -3 has no place on the ramp: its row is counted.
    assert "with v at or below zero on a log scale" in chart.to_svg()
    with pytest.raises(hg.ChartError, match="hexbin color_domain: a log ramp colors values above"):
        hg.hexbin(DATA, "x", "y", color_type="log", color_domain=(0, 4))


def test_hexbins_draw_their_hexagons_and_ramp():
    svg = hg.hexbin(
        DATA,
        "x",
        "y",
        bins={"x": 2, "y": 2},
        extent={"x": (0, 4), "y": (0, 4)},
        aggregate={"op": "sum", "field": "v"},
        width=300,
        height=200,
    ).to_svg()
    assert "Sum of v" in svg
    assert svg.count("<path") >= 2


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({"aggregate": {"op": "mean"}}, r'hexbin aggregate\["field"\]: mean needs a number column'),
        ({"aggregate": {"op": "count", "field": "v"}}, r"count counts rows and reads no column"),
        ({"aggregate": {"op": "median", "field": "v"}}, r'hexbin aggregate\["op"\]: expected'),
        ({"aggregate": {"op": "sum", "field": "k"}}, r'hexbin aggregate\["field"\]'),
        ({"bins": 400}, "400 by 231 hexagons make 185432 candidate cells, more than 32768"),
        ({"bins": {"x": 0}}, r'hexbin bins\["x"\]: expected a whole number of at least 1'),
        ({"min_count": 0}, "hexbin min_count: expected a whole number of at least 1"),
        ({"extent": {"x": (4, 0)}}, r'hexbin extent\["x"\]: expected two finite numbers'),
        (
            {"extent": {"x": (-1e308, 1e308)}},
            r'hexbin extent\["x"\]: 40 hexagons across -1e\+308 to 1e\+308 are wider than',
        ),
        (
            {"extent": {"y": (1e16, 1e16 + 4)}},
            r'hexbin extent\["y"\]: 23 hexagons .* too narrow for numbers to tell',
        ),
        (
            {"bins": {"x": 2, "y": 2}, "extent": {"x": (-8e307, 8e307)}},
            r'hexbin extent\["x"\]: 2 hexagons across -8e\+307 to 8e\+307 are wider than',
        ),
        (
            {"extent": {"x": (1e16, 1e16 + 128)}},
            r'hexbin extent\["x"\]: 40 hexagons .* too narrow for numbers to tell',
        ),
    ],
)
def test_hexbins_refuse_options_in_python_names(options, message):
    with pytest.raises(hg.ChartError, match=message):
        hg.hexbin(DATA, "x", "y", **options)


def test_hexbins_refuse_lassos_over_their_rows():
    binding = hg.SelectionBinding("picked", events=["lasso"])
    hexagons = hg.Chart(DATA, brush="lasso", row_selection=binding).hexbin("x", "y")
    with pytest.raises(hg.ChartError, match="lassos cannot select the rows of hexbin marks yet"):
        hexagons.to_spec()
