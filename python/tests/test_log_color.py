"""Log color ramps: ``color_type="log"`` on every mark coloring by a number
on a ramp, written as the spec's ``colorType``, refused with a correction
where a log ramp cannot place a domain, midpoint, threshold, or column."""

import datetime as dt
import re

import pytest

import herceg as hg

VALUES = {
    "x": ["a", "b", "c", "d"],
    "y": ["r", "r", "r", "r"],
    "v": [0.0, 1.0, 10.0, 100.0],
}
POINTS = {"x": [0.0, 1.0, 2.0, 3.0], "y": [0.0, 1.0, 2.0, 3.0], "v": [0.0, 1.0, 10.0, 100.0]}
GRID = {
    "x": [0.0, 1.0, 0.0, 1.0],
    "y": [0.0, 0.0, 1.0, 1.0],
    "z": [1.0, 2.0, 3.0, 4.0],
    "v": [1.0, 10.0, 100.0, 1000.0],
}


def regions():
    """Two square regions valued 1 and 100."""
    square = lambda x: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]]  # noqa: E731
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"v": v},
                "geometry": {"type": "Polygon", "coordinates": square(x)},
            }
            for v, x in ((1.0, 0), (100.0, 2))
        ],
    }


MARKS = {
    "heatmap": lambda **o: hg.Chart(VALUES).heatmap("x", "y", "v", **o),
    "contour": lambda **o: hg.Chart(GRID).contour("x", "y", "v", **o),
    "histogram": lambda **o: hg.Chart(POINTS).histogram("x", y="y", **o),
    "point": lambda **o: hg.Chart(POINTS).point("x", "y", color="v", **o),
    "geoshape": lambda **o: hg.Chart(regions()).geoshape(color="v", **o),
    "geopoint": lambda **o: hg.Chart(POINTS).geopoint("x", "y", color="v", **o),
    "point_3d": lambda **o: hg.Chart(GRID).point_3d("x", "y", "z", color="v", **o),
    "surface": lambda **o: hg.Chart(GRID).surface("x", "y", "z", color="v", **o),
}


@pytest.mark.parametrize("mark", MARKS)
def test_every_ramp_takes_a_log_color_type(mark):
    spec, _ = MARKS[mark](color_type="log", color_domain=(1, 100)).to_spec()
    assert spec["marks"][0]["colorType"] == "log"
    assert spec["marks"][0]["colorDomain"] == [1, 100]
    # Left out, it stays out: a field display's colors may color the mark.
    plain, _ = MARKS[mark]().to_spec()
    assert "colorType" not in plain["marks"][0]


@pytest.mark.parametrize("mark", MARKS)
def test_a_log_ramp_refuses_a_domain_or_midpoint_at_or_below_zero(mark):
    role = "point_3d" if mark == "point_3d" else mark
    with pytest.raises(
        ValueError,
        match=re.escape(
            f"{role} color_domain: a log ramp colors values above zero; received (0, 100); "
            'give a domain above zero, or color_type="linear"'
        ),
    ):
        MARKS[mark](color_type="log", color_domain=(0, 100))
    with pytest.raises(
        ValueError, match=f"{role} color_midpoint: a log ramp's midpoint is above zero"
    ):
        MARKS[mark](color_type="log", color_midpoint=-1)
    with pytest.raises(
        ValueError, match=f'{role} color_type: expected "linear" or "log"; received "sqrt"'
    ):
        MARKS[mark](color_type="sqrt")


def test_helpers_pass_the_color_type_on():
    for chart in (
        hg.heatmap(VALUES, "x", "y", "v", color_type="log"),
        hg.scatter(POINTS, "x", "y", color="v", color_type="log"),
        hg.histogram(POINTS, "x", y="y", color_type="log"),
        hg.contour(GRID, "x", "y", "v", color_type="log"),
        hg.surface(GRID, "x", "y", "z", color="v", color_type="log"),
        hg.scatter_3d(GRID, "x", "y", "z", color="v", color_type="log"),
    ):
        spec, _ = chart.to_spec()
        assert spec["marks"][0]["colorType"] == "log"


def test_contours_on_a_log_ramp_take_thresholds_above_zero():
    with pytest.raises(
        ValueError, match=r"contour thresholds\[0\]: a log ramp colors levels above zero"
    ):
        hg.Chart(GRID).contour("x", "y", "v", color_type="log", thresholds=[0, 10])
    spec, _ = hg.Chart(GRID).contour("x", "y", "v", color_type="log", thresholds=[1, 10]).to_spec()
    assert spec["marks"][0]["thresholds"] == [1.0, 10.0]


def test_a_log_ramp_refuses_times_and_reads_no_ramp_of_categories():
    days = {
        "x": ["a", "b"],
        "y": ["r", "r"],
        "t": [dt.datetime(2026, 1, 1), dt.datetime(2026, 1, 2)],
        "g": ["p", "q"],
    }
    with pytest.raises(ValueError, match="heatmap color_type: 't' holds times"):
        hg.Chart(days).heatmap("x", "y", "t", color_type="log")
    with pytest.raises(ValueError, match="point color_type: 't' holds times"):
        hg.Chart(days).point("x", "y", color="t", color_type="log")
    # Through a channel too, as an option or in encode.
    with pytest.raises(ValueError, match="point color_type: 't' holds times"):
        hg.Chart(days).point("x", "y", color=hg.Channel(field="t"), color_type="log")
    with pytest.raises(ValueError, match="point color_type: 't' holds times"):
        hg.Chart(days).point(
            "x", "y", encode=hg.Encodings(fill=hg.Channel(field="t")), color_type="log"
        )
    with pytest.raises(
        ValueError,
        match="point color_type: 'g' is a category column, colored by the theme's palette; "
        "drop colors, color_domain, color_midpoint, and color_type",
    ):
        hg.Chart(days).point("x", "y", color="g", color_type="log")
    with pytest.raises(ValueError, match="histogram color_type: colors the cells of 2D histograms"):
        hg.Chart(POINTS).histogram("x", color_type="log")


def test_ten_lands_halfway_on_a_ramp_from_one_to_a_hundred():
    svg = (
        hg.Chart(VALUES, width=400, height=200, legend=False)
        .heatmap("x", "y", "v", colors=["#000000", "#ffffff"], color_type="log")
        .to_svg()
    )
    cells = re.findall(r'<rect x[^>]*fill="(#[0-9a-f]{6})"', svg)
    # The cell at zero has no paint; 1, 10, and 100 take the low end, the middle, and the high end.
    assert cells == ["#000000", "#808080", "#ffffff"]
