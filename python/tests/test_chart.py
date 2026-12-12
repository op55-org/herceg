import datetime as dt
import inspect
import json
import re
from pathlib import Path

import numpy as np
import pytest

import herceg as hg
import herceg.express as hx
from herceg import _render as hg_render
from herceg._errors import python_path

#: How static SVG draws a heatmap of at most 4,096 cells: a group of rectangles.
CELLS = '<g shape-rendering="crispEdges">'

DATA = {
    "t": np.array(["2026-01-01T00:00", "2026-01-01T00:01"], dtype="datetime64[ms]"),
    "p50": np.array([1.0, 2.0]),
    "p99": np.array([3.0, 4.0]),
    "host": ["a", "b"],
    "unused": np.array([9.0, 9.0]),
}


def test_spec_uses_the_portable_format():
    chart = (
        hg.Chart(
            DATA,
            title="Latency",
            y=hg.AxisOptions(title="ms", type="log"),
            time_zone="UTC",
            zoom=True,
        )
        .line(x="t", y=["p50", "p99"], stroke_width=2)
        .rule(y=250, label="SLO")
    )
    spec, buffers = chart.to_spec()
    assert spec["version"] == 1
    # Readers name the writer in their messages, such as a later version's refusal.
    assert spec["generator"] == {"name": "herceg", "version": hg.__version__, "language": "python"}
    assert spec["title"] == "Latency"
    assert spec["timeZone"] == "UTC"
    assert spec["y"] == {"type": "log", "title": "ms"}
    assert spec["interaction"] == {"zoom": True}
    brushed, _ = hg.Chart(DATA, brush="x", zoom=True).line(x="t", y="p50").to_spec()
    assert brushed["interaction"] == {"zoom": True, "brush": "x"}
    assert spec["marks"] == [
        {"type": "line", "x": "t", "y": ["p50", "p99"], "strokeWidth": 2, "data": "data"},
        {"type": "rule", "y": 250, "label": "SLO"},
    ]
    # Only the columns marks use travel, as binary buffers.
    columns = spec["data"]["data"]["columns"]
    assert sorted(columns) == ["p50", "p99", "t"]
    assert columns["t"] == {"type": "time", "dtype": "float64", "buffer": columns["t"]["buffer"]}
    assert len(buffers) == 3
    assert np.frombuffer(buffers[columns["p99"]["buffer"]], dtype="<f8").tolist() == [3.0, 4.0]


def test_animation_is_off_true_a_duration_or_options():
    def animation(**options):
        spec, _ = hg.Chart(DATA, **options).line(x="t", y="p50").to_spec()
        return spec.get("animation")

    assert animation() is None
    assert animation(animation=True) is True
    assert animation(animation=400) == {"duration": 400}
    assert animation(animation=hg.Animation(values=True)) == {"duration": 250, "values": True}
    assert animation(animation=hg.Animation(duration=0)) == {"duration": 0}
    for wrong in (-1, float("nan"), "slow"):
        with pytest.raises(
            ValueError, match="Chart animation: expected True, False, milliseconds of at least 0"
        ):
            hg.Chart(DATA, animation=wrong)
    with pytest.raises(
        ValueError, match="Animation duration: expected milliseconds of at least 0; received -5"
    ):
        hg.Chart(DATA, animation=hg.Animation(duration=-5))


def test_animation_easing_is_one_of_three_and_left_out_by_default():
    def animation(easing):
        spec, _ = (
            hg.Chart(DATA, animation=hg.Animation(values=True, easing=easing))
            .line(x="t", y="p50")
            .to_spec()
        )
        return spec["animation"]

    assert animation("cubic-out") == {"duration": 250, "values": True}
    assert animation("linear") == {"duration": 250, "values": True, "easing": "linear"}
    assert animation("cubic-in-out")["easing"] == "cubic-in-out"
    with pytest.raises(
        ValueError,
        match='Animation easing: expected "cubic-out", "linear", or "cubic-in-out"; '
        'received "ease-out"',
    ):
        animation("ease-out")


@pytest.mark.parametrize("key", ["host", "unused", "t"])
def test_point_item_keys_serialize_and_send_the_key_column(key):
    spec, buffers = hg.scatter(DATA, "p50", "p99", item_key=key).to_spec()
    assert spec["marks"][0]["itemKey"] == key
    columns = spec["data"]["data"]["columns"]
    assert sorted(columns) == sorted(["p50", "p99", key])
    assert len(buffers) == 3
    direct, _ = hg.Chart(DATA).point("p50", "p99", item_key=key).to_spec()
    assert direct == spec
    with pytest.raises(hg.ChartError, match="point item_key.*missing"):
        hg.scatter(DATA, "p50", "p99", item_key="missing")


ITEMS = {
    "t": np.array([1.0, 2.0]),
    "v": np.array([3.0, 4.0]),
    "low": np.array([2.0, 3.0]),
    "high": np.array([4.0, 5.0]),
    "id": ["a", "b"],
    "lon": np.array([0.0, 10.0]),
    "lat": np.array([0.0, 5.0]),
}


@pytest.mark.parametrize(
    "make",
    [
        lambda c: c.line("t", "v", item_key="id"),
        lambda c: c.area("t", "v", item_key="id"),
        lambda c: c.bar(x="id", y="v", item_key="id"),
        lambda c: c.point("t", "v", item_key="id"),
        lambda c: c.rug(x="t", item_key="id"),
        lambda c: c.errorbar(x="t", y1="low", y2="high", item_key="id"),
        lambda c: c.candlestick(
            x="t", open="low", high="high", low="low", close="v", item_key="id"
        ),
        lambda c: c.waterfall(x="t", y="v", item_key="id"),
        lambda c: c.rule(y="v", item_key="id"),
        lambda c: c.region(x1="low", x2="high", item_key="id"),
        lambda c: c.text(x="t", y="v", label=hg.Label(field="id"), item_key="id"),
        lambda c: c.geopoint(longitude="lon", latitude="lat", item_key="id"),
        lambda c: c.point_3d("t", "v", "low", item_key="id"),
        lambda c: c.line_3d("t", "v", "low", item_key="id"),
    ],
)
def test_item_keys_name_rows_of_every_mark_drawing_rows(make):
    spec, _ = make(hg.Chart(ITEMS)).to_spec()
    assert spec["marks"][0]["itemKey"] == "id"
    assert "id" in spec["data"]["data"]["columns"]


def test_3d_helpers_pass_item_keys():
    for helper in (hg.scatter_3d, hg.line_3d):
        spec, _ = helper(ITEMS, "t", "v", "low", item_key="id").to_spec()
        assert spec["marks"][0]["itemKey"] == "id"


def test_item_keys_are_checked_in_python_names():
    with pytest.raises(hg.ChartError, match="bar item_key: no column 'name'"):
        hg.Chart(ITEMS).bar(x="id", y="v", item_key="name")
    with pytest.raises(hg.ChartError, match="rule item_key: names the rows of the mark's data"):
        hg.Chart(ITEMS).rule(y=1, item_key="id")


def test_express_strip_and_swarm_plots_pass_item_keys_to_their_points():
    from herceg import express

    for plot in (express.stripplot, express.swarmplot):
        spec, _ = plot(ITEMS, x="id", y="v", item_key="id").to_spec()
        points = [mark for mark in spec["marks"] if mark["type"] == "point"]
        assert [mark.get("itemKey") for mark in points] == ["id"]


def test_categories_travel_as_codes_and_dictionary():
    spec, buffers = hg.Chart(DATA).bar(x="host", y="p50").to_spec()
    host = spec["data"]["data"]["columns"]["host"]
    assert host["type"] == "category" and host["dictionary"] == ["a", "b"]
    assert np.frombuffer(buffers[host["codes"]], dtype="<i4").tolist() == [0, 1]


def test_marks_with_their_own_data_get_their_own_table():
    other = {"x": [1, 2], "y": [3, 4]}
    spec, _ = hg.Chart(DATA).line(x="t", y="p50").point(x="x", y="y", data=other).to_spec()
    assert [mark["data"] for mark in spec["marks"]] == ["data", "data2"]
    assert sorted(spec["data"]) == ["data", "data2"]


def test_fields_are_checked_with_readable_errors():
    with pytest.raises(hg.ChartError, match="line y: no column 'p90'; the data has 't', 'p50'"):
        hg.Chart(DATA).line(x="t", y="p90")
    # The correction names the column type that gives the kind expected.
    with pytest.raises(
        hg.ChartError,
        match="line y: column 'host' holds category values; expected number or time; "
        "give numbers, not strings",
    ):
        hg.Chart(DATA).line(x="host", y="host")
    # A category y lays a line along y, unless orient says x.
    with pytest.raises(ValueError, match='line orient: "x" makes y the values'):
        hg.Chart(DATA).line(x="t", y="host", orient="x")
    with pytest.raises(
        hg.ChartError,
        match="line series: column 'p50' holds number values; expected category; "
        "give its values as strings",
    ):
        hg.Chart(DATA).line(x="t", y="p50", series="p50")
    # An empty list made a number column: the correction is how to start one of text.
    with pytest.raises(
        hg.ChartError,
        match="line series: column 'host' holds number values; expected category; "
        "an empty list makes a number column, so start a column of text with a string type",
    ):
        hg.Chart({"t": [], "p50": [], "host": []}).line(x="t", y="p50", series="host")
    with pytest.raises(ValueError, match="rule: needs exactly one of x and y"):
        hg.Chart(DATA).rule()
    with pytest.raises(ValueError, match="Chart data: the chart has none"):
        hg.Chart().line(x="t", y="p50")


def test_express_helpers_and_rules_at_datetimes():
    spec, _ = hg.scatter(DATA, x="p50", y="p99", series="host", radius=3, title="S").to_spec()
    assert spec["title"] == "S"
    assert spec["marks"][0] == {
        "type": "point",
        "x": "p50",
        "y": "p99",
        "series": "host",
        "radius": 3,
        "data": "data",
    }
    spec, _ = hg.Chart(DATA).rule(x=dt.datetime(2026, 1, 1, tzinfo=dt.UTC)).to_spec()
    assert spec["marks"][0]["x"] == 1_767_225_600_000
    for helper, args in [
        (hg.line, ("t", "p50")),
        (hg.area, ("t", "p50")),
        (hg.bar, ("host", "p50")),
        (hg.heatmap, ("t", "host", "p50")),
    ]:
        assert helper(DATA, *args).to_spec()[0]["marks"][0]["type"] == helper.__name__


def test_unused_columns_are_never_converted():
    import polars as pl

    frame = pl.DataFrame({"x": [1.0, 2.0], "y": [3.0, 4.0], "tags": [["a"], ["b"]]})
    spec, _ = hg.line(frame, x="x", y="y").to_spec()
    assert sorted(spec["data"]["data"]["columns"]) == ["x", "y"]


def test_stacks_of_a_series_column_take_support_and_continuity():
    data = {
        "t": [0, 1, 2, 3, 4, 2, 3, 4, 8],
        "v": [1, 1, 1, 1, 1, 10, 10, 10, 90],
        "s": ["a"] * 5 + ["b"] * 4,
    }
    chart = hg.Chart(data).area(
        x="t",
        y="v",
        series="s",
        continuity=hg.Continuity(max_gap=2),
        stack=hg.Stack(gaps="interpolate", support="intersection"),
    )
    mark = chart.to_spec()[0]["marks"][0]
    assert mark["stack"] == {"gaps": "interpolate", "support": "intersection"}
    assert mark["continuity"] == {"maxGap": 2}
    assert "<path" in chart.to_svg()


def test_area_and_series_options_are_checked_like_the_spec_loader():
    with pytest.raises(ValueError, match="area y: y, or y1 and y2, not both"):
        hg.Chart(DATA).area(x="t", y="p50", y1="p50", y2="p99")
    with pytest.raises(ValueError, match="area y2: a band needs both y1 and y2"):
        hg.Chart(DATA).area(x="t", y1="p50")
    with pytest.raises(
        ValueError, match="area stack gaps: for stacks by a series column; give series"
    ):
        hg.Chart(DATA).area(x="t", y=["p50", "p99"], stack=hg.Stack(gaps="zero"))
    with pytest.raises(
        ValueError, match='Stack gaps: expected "zero" or "interpolate"; received "linear"'
    ):
        hg.Chart(DATA).area(x="t", y="p50", series="host", stack=hg.Stack(gaps="linear"))  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="Stack order: inside-out orders nonnegative stacks"):
        hg.Stack(order="inside-out")
    with pytest.raises(
        ValueError, match="area stack support: for stacks by a series column; give series"
    ):
        hg.Chart(DATA).area(x="t", y=["p50", "p99"], stack=hg.Stack(support="intersection"))
    with pytest.raises(ValueError, match='Stack support: expected "union" or "intersection"'):
        hg.Stack(support="all")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="line y: column 'p50' is listed twice; list it once"):
        hg.Chart(DATA).line(x="t", y=["p50", "p50"], series="host")


def test_outlines_and_constant_fills_reach_the_spec():
    values = {"x": [1.0, 2.0, 3.0], "y": [2.0, 3.0, 1.0], "c": ["a", "b", "a"]}
    outlined = (
        hg.Chart(values, width=300, height=200)
        .point("x", "y", stroke="#ffffff", stroke_width=1.5)
        .area("x", "y", stroke="#000000", stroke_width=2)
    )
    spec, _ = outlined.to_spec()
    point, area = spec["marks"]
    assert (point["stroke"], point["strokeWidth"]) == ("#ffffff", 1.5)
    assert (area["stroke"], area["strokeWidth"]) == ("#000000", 2)
    assert 'stroke-width="1.5"' in outlined.to_svg()
    filled = (
        hg.Chart(values, width=300, height=200)
        .boxplot("c", "y", fill="#2a9d8f")
        .violin("c", "y", fill="#2a9d8f")
    )
    spec, _ = filled.to_spec()
    assert [mark["fill"] for mark in spec["marks"]] == ["#2a9d8f", "#2a9d8f"]
    assert "#2a9d8f" in filled.to_svg()
    for mark in ("point", "area"):
        with pytest.raises(
            ValueError, match=f"{mark} stroke_width: expected 0 or more pixels; received -1"
        ):
            getattr(hg.Chart(values), mark)("x", "y", stroke_width=-1)


def test_areas_stack_by_a_series_column():
    values = {"t": [0.0, 1.0, 2.0, 0.0, 2.0], "n": [1.0, 2.0, 3.0, 10.0, 30.0], "s": [*"aaabb"]}
    chart = hg.area(values, "t", "n", series="s", stack=hg.Stack(gaps="interpolate"))
    spec, _ = chart.to_spec()
    assert spec["marks"][0] == {
        "type": "area",
        "x": "t",
        "y": "n",
        "series": "s",
        "stack": {"gaps": "interpolate"},
        "data": "data",
    }
    # Both series are drawn, b through the minute it has no row at.
    assert chart.to_svg().count('fill-opacity="0.85"') == 2


def test_a_category_y_makes_bars_horizontal():
    spec, _ = hg.bar(DATA, x=["p50", "p99"], y="host", stack=True).to_spec()
    assert spec["marks"][0] == {
        "type": "bar",
        "x": ["p50", "p99"],
        "y": "host",
        "stack": True,
        "data": "data",
    }
    with pytest.raises(ValueError, match="bar x: several columns need a category y"):
        hg.bar(DATA, x=["p50", "p99"], y="p50")
    with pytest.raises(hg.ChartError, match="bar x: column 'host' holds category values"):
        hg.bar(DATA, x="host", y="host")
    svg = hg.bar(DATA, x="p50", y="host", width=300, height=150).to_svg()
    assert svg.count('Z" fill') == 1


def test_annotations_take_constants_or_columns():
    events = {"at": np.array(["2026-01-01T00:00:30"], dtype="datetime64[ms]"), "name": ["deploy"]}
    chart = (
        hg.Chart(DATA, time_zone="UTC")
        .region(x1=dt.datetime(2026, 1, 1), x2=dt.datetime(2026, 1, 1, 0, 0, 20), label="warmup")
        .line(x="t", y="p50")
        .rule(x="at", label=hg.Label(field="name"), data=events)
        .rule(y=np.float32(2.5), label="limit", contribute_domain=True)
        .text(
            x="t",
            y=hg.DataPosition(field="p99", offset=-8),
            label=hg.Label(field="host"),
            contribute_domain=True,
        )
    )
    spec, _ = chart.to_spec()
    marks = spec["marks"]
    assert marks[0] == {
        "type": "region",
        "x1": 1767225600000.0,
        "x2": 1767225620000.0,
        "label": "warmup",
    }
    assert marks[2] == {"type": "rule", "x": "at", "label": {"field": "name"}, "data": "data2"}
    assert marks[3] == {"type": "rule", "y": 2.5, "label": "limit", "contributeDomain": True}
    assert (marks[4]["data"], marks[4]["label"]) == ("data", {"field": "host"})
    assert marks[4]["y"] == {"field": "p99", "offset": -8.0}
    crowded, _ = (
        hg.Chart(DATA).text(x="t", y="p50", label={"field": "host", "overlap": "move"}).to_spec()
    )
    assert crowded["marks"][0]["label"] == {"field": "host", "overlap": "move"}
    assert sorted(spec["data"]["data"]["columns"]) == ["host", "p50", "p99", "t"]
    svg = chart.to_svg()
    for label in ("warmup", "deploy", "limit", "a", "b"):
        assert f">{label}</text>" in svg


def test_annotations_at_pixels_of_the_chart_draw_outside_the_plot():
    top = hg.Pixels(10, frame="chart")
    chart = (
        hg.Chart({"x": [0.2, 0.8], "y": [0.2, 0.8]}, padding={"top": 40}, width=300)
        .point(x="x", y="y")
        .text(at=hg.Position(x=hg.Pixels(60, frame="chart"), y=top), label="above")
        .rule(y=top, label="header")
        .region(y1=hg.Pixels(0, frame="chart"), y2=hg.Fraction(1), label="band", clip="chart")
        # Out of the view in data: left out, unless a clip says otherwise.
        .text(x=0.5, y=5, label="gone")
        .text(x=0.5, y=5, label="kept", clip=False)
    )
    svg = chart.to_svg()
    for label in ("above", "header", "band", "kept"):
        assert f">{label}</text>" in svg
    assert ">gone</text>" not in svg


def test_annotations_place_rows_of_a_category_column_in_their_bands():
    sales = {"region": ["N", "S", "E"], "v": [1, 2, 3]}
    notes = {"region": ["S", "N"], "note": ["low", "high"], "at": [1.5, 2.5]}
    chart = (
        hg.Chart(sales)
        .bar(x="region", y="v")
        .rule(x="region", label=hg.Label(field="note"), data=notes)
        .text(x="region", y="at", label=hg.Label(field="note"), data=notes)
    )
    spec, _ = chart.to_spec()
    assert spec["marks"][1]["x"] == "region"
    svg = chart.to_svg()
    assert svg.count(">low</text>") == 2 and svg.count(">high</text>") == 2
    with pytest.raises(hg.ChartError, match="rule x.px.field: column 'region' holds category"):
        hg.Chart(notes).rule(x=hg.Pixels(field="region"))


def test_annotation_options_are_checked():
    with pytest.raises(ValueError, match="Label: give text, field, or content, one of them"):
        hg.Chart(DATA).text(x=1, y=2, label=hg.Label())
    with pytest.raises(ValueError, match="region x2: needs both x1 and x2"):
        hg.Chart(DATA).region(x1=1)
    with pytest.raises(hg.ChartError, match="text label field: column 't'"):
        hg.Chart(DATA).text(x="t", y="p50", label=hg.Label(field="t"))
    with pytest.raises(
        ValueError, match='Label overlap: expected "show", "hide", or "move"; received "dodge"'
    ):
        hg.Label(text="a", overlap="dodge")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="text at: a place, or its short forms x and y, not both"):
        hg.Chart(DATA).text(x=1, at=hg.Position(x=1, y=2), label="a")
    with pytest.raises(ValueError, match="text label: text goes where at says; drop place"):
        hg.Chart(DATA).text(x=1, y=2, label=hg.Label(text="a", place={"attachment": "end"}))
    with pytest.raises(ValueError, match="Chart data: the chart has none"):
        hg.Chart().rule(x="at")


def test_bars_write_their_values():
    labels = hg.BarLabels(format={"maximumFractionDigits": 1}, min_length=12)
    spec, _ = hg.bar(DATA, x="host", y="p50", labels=labels).to_spec()
    assert spec["marks"][0]["labels"] == {
        "format": {"maximumFractionDigits": 1},
        "minLength": 12,
    }
    # Empty label options still turn labels on, as in the spec.
    spec, _ = hg.bar(DATA, x="host", y="p50", labels={}).to_spec()
    assert spec["marks"][0]["labels"] == {}
    svg = hg.bar(DATA, x="host", y="p50", labels=True, width=300, height=150).to_svg()
    assert ">1</text>" in svg and ">2</text>" in svg


def test_error_bars_go_either_way():
    spec, _ = hg.Chart(DATA).errorbar(x="t", y1="p50", y2="p99", cap=4).to_spec()
    assert spec["marks"][0] == {
        "type": "errorbar",
        "x": "t",
        "y1": "p50",
        "y2": "p99",
        "cap": 4,
        "data": "data",
    }
    svg = hg.Chart(DATA, width=300, height=150).errorbar(y="host", x1="p50", x2="p99").to_svg()
    assert "<path" in svg
    with pytest.raises(ValueError, match="errorbar: needs x with y1 and y2"):
        hg.Chart(DATA).errorbar(x="t", y1="p50")
    symmetric, buffers = hg.Chart(DATA).errorbar(x="t", y="p50", y_error="p99").to_spec()
    assert symmetric["marks"][0]["yError"] == "p99"
    assert sorted(symmetric["data"]["data"]["columns"]) == ["p50", "p99", "t"]


def test_marks_go_on_the_right_axis():
    chart = (
        hg.Chart(DATA, y_right=hg.AxisOptions(title="p99"), width=300, height=150)
        .line(x="t", y="p50")
        .line(x="t", y="p99", axis="right")
        .rule(y=5, axis="right")
    )
    spec, _ = chart.to_spec()
    assert spec["yRight"] == {"title": "p99"}
    assert [mark.get("axis") for mark in spec["marks"]] == [None, "right", "right"]
    assert 'transform="rotate(90 ' in chart.to_svg()
    with pytest.raises(ValueError, match="bar axis: horizontal bars have no right axis"):
        hg.Chart(DATA).bar(x="p50", y="host", axis="right")
    with pytest.raises(ValueError, match="errorbar axis: horizontal error bars have no right axis"):
        hg.Chart(DATA).errorbar(y="host", x1="p50", x2="p99", axis="right")
    with pytest.raises(ValueError, match="errorbar y: bars from x, y1, y2 take no y"):
        hg.Chart(DATA).errorbar(x="t", y1="p50", y2="p99", y="p50")
    with pytest.raises(ValueError, match="errorbar x1: bars from y, x, x_error take no x1"):
        hg.Chart(DATA).errorbar(y="host", x="p50", x_error="p99", x1="p50")
    with pytest.raises(
        ValueError,
        match=(
            'line axis: unknown value axis "middle"; use "left" or "right", or declare it in y_axes'
        ),
    ):
        hg.Chart(DATA).line(x="t", y="p50", axis="middle")  # type: ignore[arg-type]


def test_facets_split_marks_into_panels():
    chart = (
        hg.Chart(DATA, facet="host", facet_columns=2, width=400, height=200)
        .line(x="t", y="p50")
        .rule(y=2, label="limit")
        .line(x="t", y="p99", data={"t": DATA["t"], "p99": DATA["p99"]}, facet="repeat")
    )
    spec, _ = chart.to_spec()
    assert spec["facet"] == {"field": "host", "columns": 2}
    # The facet column travels with the data of marks it splits, and only those.
    assert sorted(spec["data"]["data"]["columns"]) == ["host", "p50", "t"]
    assert sorted(spec["data"]["data2"]["columns"]) == ["p99", "t"]
    assert spec["marks"][2]["facet"] == "repeat"
    svg = chart.to_svg()
    assert ">a</text>" in svg and ">b</text>" in svg
    with pytest.raises(hg.ChartError, match="Chart facet: no column 'region'"):
        hg.Chart(DATA, facet="region").line(x="t", y="p50")
    # A rule over the table draws each row in its own row's panel.
    rules = hg.Chart(DATA, facet="host", width=400, height=200).line(x="t", y="p50").rule(x="t")
    spec, _ = rules.to_spec()
    assert "facet" not in spec["marks"][1]
    assert sorted(spec["data"]["data"]["columns"]) == ["host", "p50", "t"]
    with pytest.raises(ValueError, match="Chart facet_columns: wraps the panels of facet"):
        hg.Chart(DATA, facet_columns=2)
    with pytest.raises(
        ValueError,
        match="Chart facet_columns: expected a whole number of at least 1; received True",
    ):
        hg.Chart(DATA, facet="host", facet_columns=True)


def test_right_axes_in_facets_and_panels():
    chart = (
        hg.Chart(DATA, facet="host", y_right=hg.AxisOptions(scope="panel"), width=400, height=200)
        .line(x="t", y="p50")
        .line(x="t", y="p99", axis="right")
    )
    spec, _ = chart.to_spec()
    assert spec["yRight"] == {"scope": "panel"}
    assert spec["marks"][1]["axis"] == "right"
    assert chart.to_svg().count("<svg") == 1
    subplots = (
        hg.Chart(DATA, panels=[hg.Panel("a", y_right=hg.AxisOptions(title="p99", type="log")), "b"])
        .line(x="t", y="p50", panel="a")
        .line(x="t", y="p99", panel="a", axis="right")
        .line(x="t", y="p50", panel="b")
    )
    spec, _ = subplots.to_spec()
    assert spec["panels"][0] == {"id": "a", "yRight": {"title": "p99", "type": "log"}}
    assert ">p99</text>" in subplots.to_svg()
    with pytest.raises(
        ValueError,
        match='AxisOptions scope: expected "chart", "panel", "row", "column", ',
    ):
        hg.AxisOptions(scope="free")  # type: ignore[arg-type]
    # A scope in a chart of one panel has one instance to give.
    assert (
        "<svg"
        in hg.Chart(DATA, y_right=hg.AxisOptions(scope="panel")).line(x="t", y="p50").to_svg()
    )
    with pytest.raises(
        ValueError, match="Panel y scope: only the chart's x, y, and y_right take scope"
    ):
        hg.Chart(DATA, panels=[hg.Panel("a", y=hg.AxisOptions(scope="panel"))]).to_spec()
    # Each facet panel's right y zooms on its own scale.
    zoomed = hg.Chart(DATA, facet="host", zoom="xy", y_right=hg.AxisOptions(scope="panel"))
    assert "<svg" in zoomed.line(x="t", y="p99", axis="right").to_svg()


def test_facets_lay_panels_out_by_row_and_column():
    data = {**DATA, "zone": ["x", "y"]}
    chart = hg.Chart(data, facet_row="host", facet_column="zone", width=400, height=300).line(
        x="t", y="p50"
    )
    spec, _ = chart.to_spec()
    assert spec["facet"] == {"row": "host", "column": "zone"}
    assert sorted(spec["data"]["data"]["columns"]) == ["host", "p50", "t", "zone"]
    svg = chart.to_svg()
    assert ">x</text>" in svg and "rotate(90" in svg
    only_columns, _ = hg.Chart(data, facet_column="zone").line(x="t", y="p50").to_spec()
    assert only_columns["facet"] == {"column": "zone"}
    with pytest.raises(
        ValueError, match="Chart facet: facet, or facet_row and facet_column, not both"
    ):
        hg.Chart(data, facet="host", facet_row="zone")
    with pytest.raises(ValueError, match="Chart facet_column: 'host' is facet_row too"):
        hg.Chart(data, facet_row="host", facet_column="host")
    with pytest.raises(hg.ChartError, match="Chart facet_column: no column 'region'"):
        hg.Chart(data, facet_row="host", facet_column="region").line(x="t", y="p50")


@pytest.mark.contract("facet.header-gap.python")
def test_facets_without_headers_and_with_gaps():
    sites = {
        "t": [i % 2 for i in range(40)],
        "v": list(range(40)),
        "site": [f"s{i // 2}" for i in range(40)],
    }
    chart = hg.Chart(
        sites,
        facet="site",
        facet_columns=1,
        facet_header=False,
        facet_gap=1,
        y=hg.AxisOptions(show=False),
        height=560,
    ).line(x="t", y="v")
    spec, _ = chart.to_spec()
    assert spec["facet"] == {"field": "site", "columns": 1, "header": False, "gap": 1.0}
    svg = chart.to_svg()
    assert ">s0</text>" not in svg
    # Twenty rows of about 25 pixels, a pixel apart.
    tops = sorted({float(y) for y in re.findall(r'<clipPath [^>]*><rect [^>]*y="([\d.]+)"', svg)})
    assert len(tops) == 20
    assert 25 <= tops[1] - tops[0] <= 27
    grid, _ = (
        hg.Chart(sites, facet_row="site", facet_gap=(2, 3), facet_header=True)
        .line(x="t", y="v")
        .to_spec()
    )
    assert grid["facet"] == {"row": "site", "header": True, "gap": {"row": 2.0, "column": 3.0}}
    with pytest.raises(hg.ChartError, match="^Chart facet_gap: spaces the panels of facet"):
        hg.Chart(sites, facet_gap=1)
    with pytest.raises(hg.ChartError, match="^Chart facet_gap: expected pixels of at least 0"):
        hg.Chart(sites, facet="site", facet_gap=-1)
    with pytest.raises(hg.ChartError, match="^Chart facet_header: expected True or False"):
        hg.Chart(sites, facet="site", facet_header="no")  # type: ignore[arg-type]


def test_facet_panels_can_have_y_scales_of_their_own():
    data = {**DATA, "zone": ["x", "y"]}
    chart = hg.Chart(data, facet_column="zone", y=hg.AxisOptions(scope="panel")).line(
        x="t", y="p50"
    )
    spec, _ = chart.to_spec()
    assert spec["y"] == {"scope": "panel"}
    assert "<svg" in chart.to_svg()
    # Each panel zooms along its own y scale.
    zoomed = hg.Chart(data, facet="host", y=hg.AxisOptions(scope="panel"), zoom="xy", brush="y")
    assert "<svg" in zoomed.line(x="t", y="p50").to_svg()


def test_panels_can_have_x_scales_of_their_own():
    data = {**DATA, "zone": ["x", "y"]}
    chart = hg.Chart(
        data, facet_column="zone", x=hg.AxisOptions(scope="panel"), y=hg.AxisOptions(scope="row")
    )
    spec, _ = chart.line(x="t", y="p50").to_spec()
    assert (spec["x"], spec["y"]) == ({"scope": "panel"}, {"scope": "row"})
    assert "<svg" in chart.to_svg()
    subplots = (
        hg.Chart(
            DATA,
            panels=[
                hg.Panel("a", x=hg.AxisOptions(title="Time")),
                hg.Panel("b", x={"type": "log"}),
            ],
            layout=hg.GridLayout(rows=[2, 1]),
            x=hg.AxisOptions(scope="panel"),
        )
        .line(x="t", y="p50", panel="a")
        .line(x="p50", y="p99", panel="b")
    )
    spec, _ = subplots.to_spec()
    assert spec["panels"] == [
        {"id": "a", "x": {"title": "Time"}},
        {"id": "b", "x": {"type": "log"}},
    ]
    assert spec["x"] == {"scope": "panel"}
    assert ">Time</text>" in subplots.to_svg()


def test_panels_can_have_categories_of_their_own():
    sales = {
        "region": ["N", "S", "E", "N", "S"],
        "product": ["b", "a", "c", "d", "c"],
        "kind": ["p", "p", "q", "q", "q"],
        "units": [1, 2, 3, 4, 5],
    }
    chart = hg.Chart(
        sales, facet="region", x=hg.AxisOptions(scope="panel"), width=500, height=250
    ).bar(x="product", y="units", series="kind", stack=True)
    spec, _ = chart.to_spec()
    assert spec["x"]["scope"] == "panel"
    assert spec["marks"][0]["stack"] is True
    svg = chart.to_svg()
    # Each panel labels its own categories: N's b and d, S's a and c, E's c.
    assert all(f">{label}</text>" in svg for label in "abcd")
    subplots = (
        hg.Chart(panels=["fruit", "cars"], layout=hg.GridLayout(columns=2), width=500, height=250)
        .bar(x="v", y="name", data={"name": ["apple", "pear"], "v": [3, 4]}, panel="fruit")
        .bar(x="v", y="name", data={"name": ["vw", "audi"], "v": [5, 6]}, panel="cars")
    )
    assert ">audi</text>" in subplots.to_svg()
    # Error bars and candlesticks draw on each panel's own categories too.
    intervals = (
        hg.Chart(sales, facet="region", x=hg.AxisOptions(scope="panel"), width=500, height=250)
        .errorbar(x="product", y="units", y_error="units")
        .candlestick(x="product", open="units", high="units", low="units", close="units")
    )
    assert intervals.to_spec()[0]["x"]["scope"] == "panel"
    assert all(f">{label}</text>" in intervals.to_svg() for label in "abcd")
    with pytest.raises(
        ValueError,
        match=r'Chart sync: panels with categories of their own \(x scope "row"\) cannot sync yet',
    ):
        hg.Chart(sales, facet="region", x=hg.AxisOptions(scope="row"), sync="board").bar(
            x="product", y="units"
        )
    # Each panel brushes its own categories.
    brushed = hg.Chart(sales, facet="region", y=hg.AxisOptions(scope="panel"), brush="xy")
    assert "<svg" in brushed.bar(x="units", y="product").to_svg()
    # Shared, as before, the same marks are fine.
    hg.Chart(sales, facet="region", sync="board").bar(x="product", y="units")


def test_heatmaps_and_points_have_categories_of_their_own():
    load = {
        "region": ["N", "S", "N", "S"],
        "hour": ["b", "a", "d", "a"],
        "host": ["p", "q", "q", "p"],
        "cpu": [1.0, 2.0, 3.0, 4.0],
    }
    cells = hg.Chart(
        load,
        facet="region",
        x=hg.AxisOptions(scope="panel"),
        y=hg.AxisOptions(scope="panel"),
        width=500,
        height=250,
    ).heatmap(x="hour", y="host", color="cpu")
    spec, _ = cells.to_spec()
    assert (spec["x"]["scope"], spec["y"]["scope"]) == ("panel", "panel")
    assert spec["marks"][0]["type"] == "heatmap"
    assert "facet" not in spec["marks"][0]
    svg = cells.to_svg()
    # The cells of each panel as rectangles, each panel labeling its own categories.
    assert svg.count(CELLS) == 2
    assert all(f">{label}</text>" in svg for label in ("a", "b", "d", "p", "q"))
    strip = hg.Chart(
        load, facet="region", x=hg.AxisOptions(scope="panel"), width=500, height=250
    ).point(x="hour", y="cpu")
    spec, _ = strip.to_spec()
    assert (spec["marks"][0]["x"], spec["marks"][0]["y"]) == ("hour", "cpu")
    assert ">d</text>" in strip.to_svg()
    assert ">q</text>" in hg.scatter(load, x="cpu", y="host").to_svg()
    with pytest.raises(hg.ChartError, match="point size: column 'host' holds category values"):
        hg.scatter(load, x="hour", y="cpu", size="host")


def test_histograms_and_box_plots_split_by_facets():
    load = {
        "region": ["N", "N", "N", "S", "S", "S"],
        "host": ["p", "p", "q", "q", "r", "r"],
        "ms": [1.0, 2.0, 3.0, 110.0, 120.0, 190.0],
    }
    binned = hg.Chart(load, facet="region", x=hg.AxisOptions(scope="panel"), width=500, height=250)
    binned = binned.histogram(x="ms", bins={"step": 10})
    spec, _ = binned.to_spec()
    assert spec["facet"] == {"field": "region"}
    assert spec["x"]["scope"] == "panel"
    assert spec["marks"][0] == {
        "type": "histogram",
        "data": "data",
        "x": "ms",
        "bins": {"step": 10},
    }
    assert sorted(spec["data"]["data"]["columns"]) == ["ms", "region"]
    svg = binned.to_svg()
    # Each panel's bins span its own rows: N's 0 to 10, with ticks 0, 5, 10;
    # S's 110 to 190, with ticks 120 to 180.
    assert ">5</text>" in svg and ">180</text>" in svg
    boxes = hg.Chart(load, facet="region", x=hg.AxisOptions(scope="panel"), width=500, height=250)
    boxes = boxes.boxplot(x="host", y="ms")
    spec, _ = boxes.to_spec()
    assert spec["marks"][0] == {"type": "boxplot", "data": "data", "x": "host", "y": "ms"}
    svg = boxes.to_svg()
    # N's p and q, S's q and r, each panel labeling its own.
    assert all(f">{label}</text>" in svg for label in ("p", "q", "r"))
    sideways = hg.Chart(load, facet="region", y=hg.AxisOptions(scope="panel")).violin(
        x="ms", y="host"
    )
    assert sideways.to_spec()[0]["y"]["scope"] == "panel"
    labeled = hg.Chart(load, facet="region", width=500, height=250).text(
        x="ms", y="ms", label=hg.Label(field="host")
    )
    spec, _ = labeled.to_spec()
    assert sorted(spec["data"]["data"]["columns"]) == ["host", "ms", "region"]
    assert ">r</text>" in labeled.to_svg()


def test_candlesticks_send_their_four_prices():
    prices = {
        "day": np.array(["2026-01-05", "2026-01-06"], dtype="datetime64[ms]"),
        "o": [10.0, 12.0],
        "h": [13.0, 12.5],
        "l": [9.0, 8.0],
        "c": [12.0, 9.0],
        "note": ["a", "b"],
    }
    chart = hg.candlestick(prices, "day", "o", "h", "l", "c", width=300, height=150)
    spec, _ = chart.to_spec()
    assert spec["marks"][0] == {
        "type": "candlestick",
        "x": "day",
        "open": "o",
        "high": "h",
        "low": "l",
        "close": "c",
        "data": "data",
    }
    assert sorted(spec["data"]["data"]["columns"]) == ["c", "day", "h", "l", "o"]
    colored, _ = hg.candlestick(prices, "day", "o", "h", "l", "c", rise="#000000").to_spec()
    assert colored["marks"][0]["rise"] == "#000000"
    assert "<path" in chart.to_svg()
    with pytest.raises(hg.ChartError, match="candlestick close"):
        hg.Chart(prices).candlestick("day", "o", "h", "l", "note")


def test_histograms_bin_a_column():
    values = {"ms": np.array([1.0, 2.0, 2.5, 9.0]), "region": ["a", "a", "b", "b"]}
    chart = hg.histogram(values, "ms", bins={"step": 5}, series="region", stack=True)
    spec, _ = chart.to_spec()
    assert spec["marks"][0] == {
        "type": "histogram",
        "x": "ms",
        "bins": {"step": 5},
        "series": "region",
        "stack": True,
        "data": "data",
    }
    assert sorted(spec["data"]["data"]["columns"]) == ["ms", "region"]
    assert "<path" in hg.Chart(values, width=300, height=150).histogram("ms").to_svg()
    with pytest.raises(hg.ChartError, match="histogram x"):
        hg.Chart(values).histogram("region")


def test_points_encode_size_color_opacity_and_shape():
    values = {
        "x": np.array([1.0, 2.0, 3.0]),
        "y": np.array([3.0, 1.0, 2.0]),
        "pop": np.array([10.0, 40.0, 90.0]),
        "growth": np.array([-1.0, 0.0, 2.0]),
        "kind": ["a", "b", "a"],
        "unused": np.array([0.0, 0.0, 0.0]),
    }
    chart = hg.scatter(
        values, "x", "y", size="pop", color="growth", colors="rdbu", color_midpoint=0, symbol="kind"
    )
    spec, _ = chart.to_spec()
    assert spec["marks"][0] == {
        "type": "point",
        "x": "x",
        "y": "y",
        "size": "pop",
        "color": "growth",
        "colors": "rdbu",
        "colorMidpoint": 0,
        "symbol": {"field": "kind"},
        "data": "data",
    }
    assert sorted(spec["data"]["data"]["columns"]) == ["growth", "kind", "pop", "x", "y"]
    svg = hg.Chart(values, width=300, height=200).point("x", "y", symbol="diamond").to_svg()
    assert "<path" in svg
    # A shape's name is not a column, so it is not sent as one.
    one, _ = hg.Chart(values).point("x", "y", symbol="star", radius=3).to_spec()
    assert sorted(one["data"]["data"]["columns"]) == ["x", "y"]
    assert (
        hg.scatter(values, "x", "y", size="pop", width=300, height=200).to_svg().count("<path") > 1
    )


def test_encodings_are_checked():
    values = {"x": np.array([1.0]), "y": np.array([2.0]), "kind": ["a"]}
    with pytest.raises(
        ValueError, match='point symbol: expected a column or "circle", .*; received "hexagon"'
    ):
        hg.Chart(values).point("x", "y", symbol="hexagon")
    with pytest.raises(
        ValueError, match='point symbol: "star" names both a shape and a column; give {"field"'
    ):
        hg.Chart({**values, "star": ["a"]}).point("x", "y", symbol="star")
    # A column named like a shape is encoded when named as a field.
    star = hg.Chart({**values, "star": ["a"]}).point("x", "y", symbol={"field": "star"})
    spec, _ = star.to_spec()
    assert spec["marks"][0]["symbol"] == {"field": "star"}
    assert "star" in spec["data"]["data"]["columns"]
    assert "<path" in star.to_svg()
    with pytest.raises(ValueError, match='point symbol: expected a shape.s name or {"field"'):
        hg.Chart(values).point("x", "y", symbol={"column": "kind"})
    with pytest.raises(hg.ChartError, match="point symbol"):
        hg.Chart(values).point("x", "y", symbol={"field": "x"})
    with pytest.raises(ValueError, match="point colors: 'kind' is a category column"):
        hg.Chart(values).point("x", "y", color="kind", colors="viridis")
    with pytest.raises(ValueError, match='point colors: unknown scheme "virdis"'):
        hg.Chart(values).point("x", "y", color="x", colors="virdis")
    with pytest.raises(
        ValueError, match="heatmap color_domain: expected two finite numbers, ascending"
    ):
        hg.Chart(values).heatmap("x", "y", "x", color_domain=(1, 0))
    with pytest.raises(ValueError, match="point color_domain: expected two finite numbers"):
        hg.Chart(values).point("x", "y", color="x", color_domain=(0, float("inf")))
    with pytest.raises(
        ValueError, match="point radius_range: expected two finite numbers, ascending, from 0 up"
    ):
        hg.Chart(values).point("x", "y", size="x", radius_range=(-1, 4))
    with pytest.raises(ValueError, match="point color_midpoint: expected a finite number"):
        hg.Chart(values).point("x", "y", color="x", color_midpoint=float("nan"))
    with pytest.raises(
        ValueError, match="point color_midpoint: expected a value inside color_domain"
    ):
        hg.Chart(values).point("x", "y", color="x", color_domain=(0, 1), color_midpoint=2)
    with pytest.raises(
        ValueError, match="point radius: expected a positive number of pixels; received 0"
    ):
        hg.Chart(values).point("x", "y", radius=0)
    with pytest.raises(
        ValueError, match="point radius: a constant radius or a size column, not both"
    ):
        hg.Chart(values).point("x", "y", radius=3, size="x")
    with pytest.raises(
        ValueError,
        match="point fill_opacity: expected a number from 0 to 1 or a column; received 1.5",
    ):
        hg.Chart(values).point("x", "y", fill_opacity=1.5)


def test_heatmaps_take_schemes_and_midpoints():
    values = {"c": ["a", "b"], "r": ["u", "u"], "v": np.array([-1.0, 1.0])}
    spec, _ = hg.heatmap(
        values, "c", "r", "v", colors="viridis", color_domain=(-2, 2), color_midpoint=0
    ).to_spec()
    assert spec["marks"][0]["colors"] == "viridis"
    assert spec["marks"][0]["colorDomain"] == [-2, 2]
    assert spec["marks"][0]["colorMidpoint"] == 0
    assert "reduce" not in spec["marks"][0]


def test_heatmaps_combine_rows_sharing_cells_and_sample_large_grids():
    values = {"c": np.arange(4.0), "r": np.zeros(4), "v": np.array([1.0, 9.0, 2.0, 8.0])}
    spec, _ = hg.heatmap(values, "c", "r", "v", reduce="sum", sampling={"reduce": "max"}).to_spec()
    assert spec["marks"][0]["reduce"] == "sum"
    assert spec["marks"][0]["sampling"] == {"reduce": "max"}
    with pytest.raises(
        ValueError,
        match='heatmap reduce: expected "last", "mean", "sum", "min", or "max"; received "median"',
    ):
        hg.Chart(values).heatmap("c", "r", "v", reduce="median")  # type: ignore[arg-type]
    with pytest.raises(
        ValueError,
        match='heatmap sampling reduce: expected "mean", "max", or "min"; received "sum"',
    ):
        hg.Chart(values).heatmap("c", "r", "v", sampling={"reduce": "sum"})  # type: ignore[typeddict-item]
    with pytest.raises(ValueError, match="heatmap sampling: expected"):
        hg.Chart(values).heatmap("c", "r", "v", sampling="max")  # type: ignore[arg-type]


def test_heatmaps_place_cells_between_edges():
    binned = (
        hg.derive({"x": np.array([0.5, 1.5, 4.0, 9.0]), "y": np.array([0.0, 1.0, 8.0, 9.0])})
        .bin("x", bins=[0, 2, 10], name="x0", end="x1")
        .bin("y", bins={"step": 5}, name="y0", end="y1")
        .aggregate(by=["x0", "x1", "y0", "y1"], n="count")
    )
    chart = hg.Chart(binned).heatmap(x1="x0", x2="x1", y1="y0", y2="y1", color="n")
    spec, _ = chart.to_spec()
    assert {k: spec["marks"][0][k] for k in ("x1", "x2", "y1", "y2")} == {
        "x1": "x0",
        "x2": "x1",
        "y1": "y0",
        "y2": "y1",
    }
    assert chart.to_svg().count(CELLS) == 1
    with pytest.raises(ValueError, match="heatmap x1: x places cells at values, x1 and x2"):
        hg.Chart(binned).heatmap("x0", x1="x0", x2="x1", y1="y0", y2="y1", color="n")
    with pytest.raises(ValueError, match="heatmap y2: missing; cells between edges need y1 and y2"):
        hg.Chart(binned).heatmap(x1="x0", x2="x1", y1="y0", color="n")
    with pytest.raises(
        ValueError, match="heatmap x_step: cells between x1 and x2 take their edges"
    ):
        hg.Chart(binned).heatmap(x1="x0", x2="x1", y1="y0", y2="y1", color="n", x_step=1)


def test_heatmaps_place_numbers_and_times_along_axes():
    values = {
        "hour": np.array([0.0, 1.0, 3.0]),
        "day": np.array(["2026-01-01", "2026-01-02", "2026-01-03"], dtype="datetime64[ms]"),
        "host": ["a", "b", "a"],
        "v": np.array([1.0, 2.0, 3.0]),
    }
    spec, _ = hg.heatmap(values, "hour", "day", "v").to_spec()
    assert "xBanded" not in spec["marks"][0] and "yBanded" not in spec["marks"][0]
    spec, _ = hg.heatmap(values, "hour", "host", "v", x_step=1).to_spec()
    assert spec["marks"][0]["xStep"] == 1
    assert "yBanded" not in spec["marks"][0]
    spec, _ = hg.heatmap(values, "hour", "host", "v", x_banded=True).to_spec()
    assert spec["marks"][0]["xBanded"] is True
    svg = hg.heatmap(values, "hour", "day", "v", width=300, height=200).to_svg()
    assert svg.count(CELLS) == 1
    with pytest.raises(
        ValueError,
        match="heatmap x_step: sizes cells along a number or time x axis; 'host' holds categories",
    ):
        hg.heatmap(values, "host", "day", "v", x_step=1)
    with pytest.raises(
        ValueError,
        match="heatmap y_step: sizes cells along a number or time y axis; y_banded bands it",
    ):
        hg.heatmap(values, "hour", "day", "v", y_step=1, y_banded=True)
    with pytest.raises(ValueError, match="heatmap x_step: expected a positive number; received 0"):
        hg.heatmap(values, "hour", "day", "v", x_step=0)
    with pytest.raises(
        ValueError, match="heatmap x_step: expected a positive number; received True"
    ):
        hg.heatmap(values, "hour", "day", "v", x_step=True)
    with pytest.raises(ValueError, match="heatmap x_banded: expected True or False; received 1"):
        hg.heatmap(values, "hour", "day", "v", x_banded=1)  # type: ignore[arg-type]
    # NumPy scalars are numbers; specs hold plain floats.
    spec, _ = hg.heatmap(values, "hour", "day", "v", x_step=np.float32(2)).to_spec()
    assert spec["marks"][0]["xStep"] == 2.0 and type(spec["marks"][0]["xStep"]) is float


def test_heatmaps_along_number_axes_have_no_categories_to_resolve():
    load = {
        "region": ["N", "S", "N", "S"],
        "hour": np.array([0.0, 1.0, 2.0, 3.0]),
        "host": ["p", "q", "q", "p"],
        "cpu": np.array([1.0, 2.0, 3.0, 4.0]),
    }
    # x scales of their own sync as any number axis does; banded hours are categories.
    hg.Chart(load, facet="region", x=hg.AxisOptions(scope="panel"), sync="board").heatmap(
        x="hour", y="host", color="cpu"
    ).to_spec()
    with pytest.raises(
        ValueError, match=r"Chart sync: panels with categories of their own \(x scope"
    ):
        hg.Chart(load, facet="region", x=hg.AxisOptions(scope="panel"), sync="board").heatmap(
            x="hour", y="host", color="cpu", x_banded=True
        )


def test_calendar_heatmaps_lay_out_days():
    # Monday, February 26, 2024, past the leap day to Saturday, March 9.
    day = np.arange("2024-02-26", "2024-03-10", dtype="datetime64[D]")
    days = {"day": day.astype("datetime64[ms]"), "commits": np.arange(13.0)}
    spec, _ = hg.Chart(days).heatmap(date="day", color="commits", week_start="sun").to_spec()
    assert spec["marks"][0] == {
        "type": "heatmap",
        "color": "commits",
        "date": "day",
        "weekStart": "sun",
        "data": "data",
    }
    # The helper's week_start is the chart's, which the calendar follows.
    spec, _ = hg.heatmap(days, date="day", color="commits", week_start="sun").to_spec()
    assert spec["weekStart"] == "sun" and "weekStart" not in spec["marks"][0]
    svg = hg.heatmap(days, date="day", color="commits", width=400, height=200).to_svg()
    assert svg.count(CELLS) == 1
    assert all(f">{label}</text>" in svg for label in ("Mon", "Sun"))
    months = hg.heatmap(days, date="day", color="commits", calendar="months", width=500).to_svg()
    assert ">Feb 2024</text>" in months and ">Mar 2024</text>" in months
    with pytest.raises(ValueError, match=r"heatmap x: a calendar \(date\) places its days itself"):
        hg.heatmap(days, "day", date="day", color="commits")
    with pytest.raises(
        ValueError, match=r"heatmap: needs x and y \(or x1 and x2, y1 and y2\), or a date"
    ):
        hg.heatmap(days, "day", color="commits")
    with pytest.raises(ValueError, match="heatmap week_start: applies to calendars of weeks"):
        hg.Chart(days).heatmap(date="day", color="commits", calendar="months", week_start="sun")
    with pytest.raises(
        hg.ChartError,
        match="heatmap date: column 'commits' holds number values; expected time; give datetimes$",
    ):
        hg.heatmap(days, date="commits", color="commits")
    with pytest.raises(
        hg.ChartError,
        match="heatmap date: column 'day' holds category values; expected time; give datetimes",
    ):
        hg.heatmap({"day": ["2026-01-01"], "commits": [1]}, date="day", color="commits")
    # Weekdays are categories, so panels with weekdays of their own cannot sync.
    with pytest.raises(
        ValueError, match=r"Chart sync: panels with categories of their own \(y scope"
    ):
        hg.Chart(
            {**days, "team": ["a", "b"] * 6 + ["a"]},
            facet="team",
            y=hg.AxisOptions(scope="panel"),
            sync="board",
        ).heatmap(date="day", color="commits")


def test_points_color_by_category_as_series_or_with_a_key():
    values = {
        "x": np.array([1.0, 2.0, 3.0]),
        "y": np.array([1.0, 2.0, 3.0]),
        "kind": ["a", "b", "a"],
    }
    chart = hg.scatter(values, "x", "y", color="kind", width=300, height=200)
    spec, _ = chart.to_spec()
    assert spec["marks"][0]["color"] == "kind"
    assert "kind" in spec["data"]["data"]["columns"]
    # A series per kind, as a line's.
    svg = chart.to_svg()
    assert ">kind</text>" not in svg and ">a</text>" in svg and ">b</text>" in svg
    # Points colored row by row list the kinds in a key under the column's name.
    keyed = hg.scatter(values, "x", "y", color="kind", series=False, width=300, height=200)
    assert ">kind</text>" in keyed.to_svg()
    geo = hg.Chart(values).geopoint("x", "y", color="kind").to_spec()[0]
    assert geo["marks"][0]["color"] == "kind"
    three = {**values, "z": np.array([0.0, 1.0, 2.0])}
    assert hg.scatter_3d(three, "x", "y", "z", color="kind").to_spec()[0]["marks"][0]["color"]
    with pytest.raises(ValueError, match="geopoint color_midpoint: 'kind' is a category column"):
        hg.Chart(values).geopoint("x", "y", color="kind", color_midpoint=0)


def test_points_take_a_css_color_as_lines_do():
    values = {"x": np.array([1.0, 2.0]), "y": np.array([1.0, 2.0]), "kind": ["a", "b"]}
    # Static SVG writes names as hex colors, as it does a line's.
    for color, drawn in (("#ff00ff", "#ff00ff"), ("tomato", "#ff6347")):
        chart = hg.scatter(values, "x", "y", color=color, width=300, height=200)
        assert chart.to_spec()[0]["marks"][0]["color"] == color
        assert f'fill="{drawn}"' in chart.to_svg()
    with pytest.raises(ValueError, match="point color: 'knid' is neither a column nor a color"):
        hg.scatter(values, "x", "y", color="knid")
    red = {**values, "red": ["a", "b"]}
    with pytest.raises(ValueError, match="point color: 'red' names both a column and a color"):
        hg.scatter(red, "x", "y", color="red")
    with pytest.raises(ValueError, match="point colors: a ramp colors a number column"):
        hg.scatter(values, "x", "y", color="#ff00ff", colors="viridis")
    # Map and 3D points too, where a fill wins over it.
    geo = hg.Chart(values, width=300, height=200).geopoint("x", "y", color="tomato")
    assert geo.to_spec()[0]["marks"][0]["color"] == "tomato"
    assert 'fill="#ff6347"' in geo.to_svg()
    three = {**values, "z": np.array([0.0, 1.0])}
    assert hg.scatter_3d(three, "x", "y", "z", color="#ff00ff").to_spec()[0]["marks"][0]["color"]
    with pytest.raises(ValueError, match="geopoint color: 'knid' is neither a column nor a color"):
        hg.Chart(values).geopoint("x", "y", color="knid")
    with pytest.raises(
        ValueError,
        match="point_3d color: 'red' names both a column and a color; give fill='red' for "
        "the color, or rename the column",
    ):
        hg.scatter_3d({**three, "red": [1.0, 2.0]}, "x", "y", "z", color="red")
    with pytest.raises(ValueError, match="geopoint color_midpoint: a ramp colors a number column"):
        hg.Chart(values).geopoint("x", "y", color="tomato", color_midpoint=0)
    # A fill wins over the color, ramp and all, as in the engine; the color is still checked.
    filled = {"fill": "#123456", "colors": "viridis", "color_midpoint": 0.5}
    assert hg.scatter(values, "x", "y", color="tomato", **filled).to_svg()
    assert hg.Chart(values).geopoint("x", "y", color="tomato", **filled).to_svg()
    assert hg.scatter_3d(three, "x", "y", "z", color="tomato", **filled).to_svg()
    with pytest.raises(ValueError, match="geopoint color: 'knid' is neither a column nor a color"):
        hg.Chart(values).geopoint("x", "y", color="knid", fill="#123456")


def test_ramp_refusals_name_and_locate_the_option_given():
    values = {
        "x": np.array([1.0, 2.0]),
        "y": np.array([1.0, 2.0]),
        "z": np.array([0.0, 1.0]),
        "kind": ["a", "b"],
    }
    marks = {
        "point": lambda **options: hg.Chart(values).point("x", "y", **options),
        "geopoint": lambda **options: hg.Chart(values).geopoint("x", "y", **options),
        "point_3d": lambda **options: hg.Chart(values).point_3d("x", "y", "z", **options),
    }
    ramp = (("colors", "colors", "viridis"), ("color_domain", "colorDomain", (0.0, 1.0)))
    ramp += (("color_midpoint", "colorMidpoint", 0.5),)
    reasons = (("tomato", "a ramp colors a number column"), ("kind", "'kind' is a category column"))
    for mark, add in marks.items():
        for name, option, value in ramp:
            for color, why in reasons:
                with pytest.raises(hg.ChartError) as refused:
                    add(color=color, **{name: value})
                assert str(refused.value).startswith(f"{mark} {name}: {why}"), refused.value
                assert refused.value.path == f"marks[0].{option}"


def test_scatter_helper_takes_every_encoding():
    values = {"x": np.array([1.0, 2.0]), "y": np.array([3.0, 4.0]), "s": np.array([1.0, 5.0])}
    chart = hg.scatter(
        values, "x", "y", size="s", radius_range=(1, 9), color="s", color_domain=(0, 10), width=300
    )
    spec, _ = chart.to_spec()
    assert spec["marks"][0]["radiusRange"] == [1, 9]
    assert spec["marks"][0]["colorDomain"] == [0, 10]
    assert spec["width"] == 300
    assert "<path" in chart.to_svg()


def test_scheme_and_symbol_names_match_typescript():
    root = Path(__file__).resolve().parents[2] / "packages" / "herceg" / "src"
    if not root.exists():
        pytest.skip("needs a source checkout")
    schemes = (root / "scale" / "schemes.ts").read_text()
    table = schemes[schemes.index("export const schemes") :]
    assert tuple(re.findall(r"^  (\w+),$", table, re.MULTILINE)) == hg.SCHEMES
    symbols = (root / "spec" / "symbols.ts").read_text()
    order = symbols[symbols.index("export const SYMBOLS") :]
    assert tuple(re.findall(r'^  "([\w-]+)",$', order, re.MULTILINE)) == hg.SYMBOLS


def test_theme_builders_match_typescript():
    from dataclasses import fields
    from typing import get_args

    from herceg._style import _camel

    theme = hg.Theme(
        extends="high-contrast",
        tokens=hg.Tokens(palette=["#000"]),
        style=hg.Style(
            title=hg.TextStyle(font_size=18, align="center"),
            bar={"radius": 0},
            tooltip=hg.TooltipStyle(stroke="#000"),
        ),
    )
    spec, _ = hg.Chart(DATA, theme=theme).line(x="t", y="p50").to_spec()
    assert spec["theme"] == {
        "extends": "high-contrast",
        "tokens": {"palette": ["#000"]},
        "style": {
            "title": {"fontSize": 18, "align": "center"},
            "bar": {"radius": 0},
            "tooltip": {"stroke": "#000"},
        },
    }
    # Dicts of the same names work wherever builders do.
    as_dicts, _ = (
        hg.Chart(DATA, theme={"style": {"tick_label": {"color": "#555", "font_weight": 600}}})
        .line(x="t", y="p50")
        .to_spec()
    )
    assert as_dicts["theme"] == {"style": {"tickLabel": {"color": "#555", "fontWeight": 600}}}
    root = Path(__file__).resolve().parents[2] / "packages" / "herceg" / "src"
    if not root.exists():
        pytest.skip("needs a source checkout")
    source = (root / "spec" / "spec.ts").read_text()
    names = re.search(r"export type ThemeName =([^;]+);", source)[1]
    assert tuple(re.findall(r'"([\w-]+)"', names)) == get_args(hg._style.ThemeName)
    style = (root / "spec" / "style.ts").read_text()

    def keys(interface: str) -> set[str]:
        body = style[style.index(f"export interface {interface}") :]
        return set(re.findall(r"^  (\w+)\?:", body[: body.index("\n}")], re.MULTILINE))

    for builder, interface in [
        (hg.TextStyle, "TextStyle"),
        (hg.PlotStyle, "PlotStyle"),
        (hg.Style, "StyleRoles"),
        (hg.Tokens, "ThemeTokens"),
    ]:
        assert {_camel(f.name) for f in fields(builder)} == keys(interface), interface
    assert {_camel(f.name) for f in fields(hg.StrokeStyle)} == keys("StrokeStyle")
    paint = keys("PaintStyle") | keys("StrokeStyle")
    assert {_camel(f.name) for f in fields(hg.PaintStyle)} == paint
    with pytest.raises(ValueError, match='Theme style: unknown key "fontsize"'):
        hg.Chart(DATA, theme={"style": {"fontsize": 12}})
    with pytest.raises(ValueError, match="TextStyle font_weight: expected a whole number"):
        hg.TextStyle(font_weight=1200)
    with pytest.raises(
        ValueError, match='AxisOptions style: styles "axis_line", "tick", "tick_label"'
    ):
        hg.Chart(DATA, y=hg.AxisOptions(style=hg.Style(plot=hg.PlotStyle(fill="#eee")))).to_spec()


def test_titles_legends_and_padding_reach_the_spec():
    chart = hg.Chart(
        DATA,
        title=hg.Title("Weekly", place=hg.Place(side="bottom"), style={"align": "center"}),
        legend=hg.LegendOptions(place=hg.Place(side="right")),
        padding={"top": 4, "left": 0},
        panels=[hg.Panel("a", title=hg.Title("A", style=hg.TextStyle(color="#c00")))],
        y=hg.AxisOptions(style=hg.Style(tick_label=hg.TextStyle(color="#c00"))),
    ).line(x="t", y="p50", panel="a")
    spec, _ = chart.to_spec()
    assert spec["title"] == {
        "text": "Weekly",
        "place": {"side": "bottom"},
        "style": {"align": "center"},
    }
    assert spec["legend"] == {"place": {"side": "right"}}
    assert spec["padding"] == {"top": 4, "left": 0}
    assert spec["panels"][0]["title"] == {"text": "A", "style": {"color": "#c00"}}
    assert spec["y"] == {"style": {"tickLabel": {"color": "#c00"}}}
    assert "<svg" in chart.to_svg()
    with pytest.raises(ValueError, match="Panel title place: a panel's title goes above it"):
        hg.Panel("a", title=hg.Title("A", place=hg.Place(side="bottom")))._spec()
    with pytest.raises(ValueError, match="Place: give a side or inside, one of them"):
        hg.Place()
    with pytest.raises(ValueError, match='Title place: expected side "top" or "bottom"'):
        hg.Title("T", place=hg.Place(side="left"))
    assert hg.Chart(DATA, legend={"place": {"inside": "top-right"}}).to_spec()[0]["legend"] == {
        "place": {"inside": "top-right"}
    }


def test_titles_wrap_to_the_chart_width_in_at_most_max_lines():
    text = (
        "Orders by status and channel for every region that reported in the last "
        "twelve months, net of returns"
    )
    chart = hg.Chart(DATA, title=hg.Title(text, max_lines=1), width=480, height=300)
    assert chart.line(x="t", y="p50").to_spec()[0]["title"] == {"text": text, "maxLines": 1}
    assert hg.Chart(DATA, title={"text": text, "max_lines": 3}).to_spec()[0]["title"] == {
        "text": text,
        "maxLines": 3,
    }
    # By default, two lines; the whole title names the chart.
    svg = hg.Chart(DATA, title=text, width=480, height=300).line(x="t", y="p50").to_svg()
    assert f">{text}</title>" in svg
    drawn = re.search(r'<text[^>]*font-size="15"[^>]*>(.*?)</text>', svg)
    assert drawn is not None
    lines = re.findall(r"<tspan[^>]*>([^<]*)</tspan>", drawn.group(1))
    assert " ".join(lines) == text and len(lines) == 2
    one = chart.line(x="t", y="p50").to_svg()
    drawn = re.search(r'<text[^>]*font-size="15"[^>]*>([^<]*)</text>', one)
    assert drawn is not None and drawn.group(1).endswith("\u2026")
    for given in (0, True, 1.5):
        with pytest.raises(
            ValueError, match="Title max_lines: expected a whole number of at least 1"
        ):
            hg.Title(text, max_lines=given)  # type: ignore[arg-type]
    with pytest.raises(
        ValueError, match="Panel title max_lines: a panel's title is shortened to its plot's"
    ):
        hg.Panel("a", title=hg.Title("A", max_lines=2))._spec()


def test_marks_say_what_they_are_cut_to():
    chart = (
        hg.Chart(DATA, padding=0)
        .line(x="t", y="p50", clip=False)
        .point(x="t", y="p50", clip="chart")
        .text(x="t", y="p50", label=hg.Label(field="host"), clip="plot")
    )
    spec, _ = chart.to_spec()
    assert [mark.get("clip") for mark in spec["marks"]] == [False, "chart", "plot"]
    boxes = hg.Chart(DATA).boxplot(x="host", y="p50", clip=False)
    assert boxes.to_spec()[0]["marks"][0]["clip"] is False
    assert "clip" not in hg.Chart(DATA).line(x="t", y="p50").to_spec()[0]["marks"][0]
    assert "-clip-chart" in chart.to_svg()
    assert hg.line(DATA, x="t", y="p50", clip=False).to_spec()[0]["marks"][0]["clip"] is False
    with pytest.raises(
        ValueError, match='line clip: expected "plot", "chart", or False; received 0'
    ):
        hg.Chart(DATA).line(x="t", y="p50", clip=0)  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="received True"):
        hg.Chart(DATA).rule(y=1, clip=True)  # type: ignore[arg-type]


def test_svg_sizes_to_its_container_when_fluid(tmp_path):
    chart = hg.Chart(DATA, width=140, height=48, padding=0).line(x="t", y="p50")
    fixed = chart.to_svg()
    assert 'width="140" height="48" viewBox="0 0 140 48"' in fixed
    fluid = chart.to_svg(sizing="fluid", preserve_aspect_ratio="none", stroke_scaling="fixed")
    assert re.match(
        r'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 48" preserveAspectRatio="none"',
        fluid,
    )
    # On each element that strokes: no style element, which a page's policy may refuse.
    assert 'vector-effect="non-scaling-stroke"' in fluid
    assert "<style" not in fluid
    chart.save(tmp_path / "chart.svg", sizing="fluid")
    assert (
        (tmp_path / "chart.svg")
        .read_text()
        .startswith('<svg xmlns="http://www.w3.org/2000/svg" viewBox=')
    )
    with pytest.raises(ValueError, match="save sizing: an option of SVG export"):
        chart.save(tmp_path / "chart.png", sizing="fluid")
    with pytest.raises(ValueError, match='to_svg sizing: expected "fixed" or "fluid"'):
        chart.to_svg(sizing="auto")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="to_svg preserve_aspect_ratio: expected"):
        chart.to_svg(preserve_aspect_ratio="stretch")
    with pytest.raises(ValueError, match='to_svg stroke_scaling: expected "scale" or "fixed"'):
        chart.to_svg(stroke_scaling="none")  # type: ignore[arg-type]


def test_format_options_match_typescript():
    from herceg._chart import _NUMBER_FORMAT, _TIME_FORMAT

    with pytest.raises(
        ValueError, match='AxisOptions format: "maximumFractionDigts" is not an Intl format option'
    ):
        hg.AxisOptions(format={"maximumFractionDigts": 2})
    with pytest.raises(ValueError, match='bar labels format: "hour" is not an Intl format option'):
        hg.Chart(DATA).bar(x="host", y="p50", labels=hg.BarLabels(format={"hour": "2-digit"}))
    root = Path(__file__).resolve().parents[2] / "packages" / "herceg" / "src"
    if not root.exists():
        pytest.skip("needs a source checkout")
    source = (root / "format" / "intl-options.ts").read_text()
    for name, options in (("NUMBER_OPTIONS", _NUMBER_FORMAT), ("TIME_OPTIONS", _TIME_FORMAT)):
        body = source[source.index(f"const {name} = [") :]
        listed = re.findall(r'^  "(\w+)",$', body[: body.index("];")], re.MULTILINE)
        assert set(listed) == options


def test_pies_send_their_fields_and_have_their_chart_to_themselves():
    sales = {
        "region": ["n", "s", "n", "e"],
        "revenue": [3.0, 2.0, 1.0, 4.0],
        "unused": [0, 0, 0, 0],
    }
    chart = hg.pie(sales, "region", "revenue", inner_radius=0.6, width=300, height=200)
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "pie",
            "data": "data",
            "category": "region",
            "value": "revenue",
            "innerRadius": 0.6,
        }
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["region", "revenue"]
    svg = chart.to_svg()
    # Three slices, each a path of arcs in its own color.
    assert len(re.findall(r'<path d="M[^"]*A[^"]*Z" fill="#', svg)) == 3
    assert "n" in svg and "e" in svg
    with pytest.raises(
        ValueError,
        match="line: a pie's chart has no x and y scales; draw the line in another chart, or "
        "place text, rules, or regions by the pie's items or in pixels",
    ):
        hg.Chart(sales).pie("region").line(x="revenue", y="revenue")
    with pytest.raises(
        ValueError, match="bar: a pie's chart has no x and y scales; draw the bar in another chart"
    ):
        hg.Chart(sales).bar(x="region", y="revenue").pie("region")
    with pytest.raises(
        ValueError,
        match="pie inner_radius: expected a fraction of at least 0 and below 1; received 1",
    ):
        hg.Chart(sales).pie("region", inner_radius=1)
    with pytest.raises(hg.ChartError, match="pie value: column 'region' holds category"):
        hg.Chart(sales).pie("region", "region")
    with pytest.raises(ValueError, match="Chart zoom: a pie has no x axis"):
        hg.Chart(sales, zoom=True).pie("region")


def test_tooltip_fields_decode_with_their_points():
    from herceg._events import decode_inspection

    point = {"mark": 0, "markId": None, "key": "0:p99", "label": "p99", "row": 1}
    inspection = decode_inspection(
        {
            "axis": "x",
            "value": 1,
            "time": False,
            "label": "1",
            "points": [
                {
                    **point,
                    "value": 304,
                    "text": "304",
                    "fields": [
                        {"field": "n", "label": "N", "kind": "number", "value": 5, "text": "5"},
                        {
                            "field": "at",
                            "label": "at",
                            "kind": "time",
                            "value": 86_400_000,
                            "text": "Jan 2, 1970",
                        },
                    ],
                }
            ],
        }
    )
    assert inspection is not None
    n, at = inspection.points[0].fields
    assert (n.label, n.kind, n.value, n.text) == ("N", "number", 5, "5")
    assert at.value == dt.datetime(1970, 1, 2)


def test_pie_slices_decode_as_item_inspections():
    from herceg._events import decode_inspection

    inspection = decode_inspection(
        {
            "axis": "item",
            "value": 40,
            "time": False,
            "label": "revenue",
            "points": [
                {
                    "mark": 0,
                    "markId": None,
                    "key": '[0,"North"]',
                    "label": "North",
                    "row": None,
                    "value": 40,
                    "text": "40 (40%)",
                }
            ],
        }
    )
    assert inspection is not None
    assert inspection.axis == "item"
    assert inspection.value == 40
    # A slice sums rows: it is no one row.
    assert inspection.points[0].label == "North" and inspection.points[0].row is None


def test_gauges_send_their_dial_and_bands():
    readings = {"cpu": [12.0, 73.0], "unused": [0, 0]}
    chart = hg.gauge(
        readings,
        "cpu",
        max=120,
        bands=[60, (100, "#e0464f")],
        label="CPU",
        format={"maximumFractionDigits": 0},
        width=300,
        height=200,
    )
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "gauge",
            "data": "data",
            "value": "cpu",
            "max": 120.0,
            "bands": [{"to": 60.0}, {"to": 100.0, "color": "#e0464f"}],
            "label": "CPU",
            "format": {"maximumFractionDigits": 0},
        }
    ]
    assert list(spec["data"]["data"]["columns"]) == ["cpu"]
    svg = chart.to_svg()
    assert ">73</text>" in svg and "CPU" in svg and "#e0464f" in svg
    assert chart.to_pdf().startswith(b"%PDF")
    with pytest.raises(
        ValueError, match="gauge min: expected a finite min below a finite max; received 5 and 5"
    ):
        hg.gauge(readings, "cpu", min=5, max=5)
    with pytest.raises(
        ValueError,
        match=r"gauge bands: expected ends above min \(0\) and at most max \(100\); received 150",
    ):
        hg.gauge(readings, "cpu", bands=[150])
    with pytest.raises(
        ValueError, match="gauge bands: expected ends in ascending order; received 40 after 50"
    ):
        hg.gauge(readings, "cpu", bands=[50, 40])
    with pytest.raises(ValueError, match=r"gauge bands: expected numbers or \(to, color\) pairs"):
        hg.gauge(readings, "cpu", bands=[(50, "red", "x")])
    with pytest.raises(hg.ChartError, match="gauge value: no column 'load'"):
        hg.gauge(readings, "load")
    with pytest.raises(
        ValueError,
        match="line: a gauge's chart has no x and y scales; draw the line in another chart, or "
        "place text, rules, or regions in pixels",
    ):
        hg.Chart(readings).gauge("cpu").line(x="cpu", y="cpu")
    with pytest.raises(ValueError, match="Chart zoom: a gauge has no x axis"):
        hg.Chart(readings, zoom=True).gauge("cpu")


def test_funnels_send_their_stages():
    signups = {
        "stage": ["Visit", "Cart", "Purchase"],
        "users": [2000.0, 1200.0, 300.0],
        "unused": [0, 0, 0],
    }
    chart = hg.funnel(signups, "stage", "users", sort="value", width=300, height=200)
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {"type": "funnel", "data": "data", "category": "stage", "value": "users", "sort": "value"}
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["stage", "users"]
    svg = chart.to_svg()
    assert "Purchase" in svg and "fill-opacity" in svg
    spec, _ = hg.Chart(signups).funnel("stage", labels=False).to_spec()
    assert spec["marks"][0] == {
        "type": "funnel",
        "data": "data",
        "category": "stage",
        "labels": False,
    }
    with pytest.raises(hg.ChartError, match="funnel category: column 'users' holds number"):
        hg.funnel(signups, "users")
    with pytest.raises(ValueError, match="funnel: has its chart to itself"):
        hg.Chart(signups).funnel("stage").pie("stage")


def test_funnels_color_their_stages_through_the_charts_color_scale():
    signups = {"stage": ["Visit", "Cart", "Purchase"], "users": [2000.0, 1200.0, 300.0]}
    chart = hg.funnel(
        signups,
        "stage",
        "users",
        color="stage",
        scales={"color": hg.OrdinalScale(map={"Visit": "#aa0000", "Purchase": "#0000aa"})},
        width=300,
        height=200,
    )
    spec, _ = chart.to_spec()
    assert spec["marks"][0]["color"] == "stage"
    svg = chart.to_svg()
    assert 'fill="#aa0000"' in svg and 'fill="#0000aa"' in svg
    with pytest.raises(hg.ChartError, match="funnel color: colors each stage by its category"):
        hg.funnel(signups, "stage", "users", color="users")


def test_boxplots_take_a_category_and_values_either_way():
    data = {
        "region": ["n", "n", "s", "s"],
        "ms": [1.0, 2.0, 3.0, 40.0],
        "v": ["a", "b", "a", "b"],
    }
    spec, _ = hg.boxplot(data, x="region", y="ms", series="v").to_spec()
    assert spec["marks"] == [
        {"type": "boxplot", "data": "data", "x": "region", "y": "ms", "series": "v"}
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["ms", "region", "v"]
    horizontal = hg.Chart(data, width=300, height=200).boxplot(x="ms", y="region")
    # The boxes' translucent fill.
    assert 'fill-opacity="0.25"' in horizontal.to_svg()
    with pytest.raises(hg.ChartError, match="boxplot y: column 'v' holds category"):
        hg.Chart(data).boxplot(x="region", y="v")
    with pytest.raises(ValueError, match="boxplot axis: horizontal box plots have no right axis"):
        hg.Chart(data).boxplot(x="ms", y="region", axis="right")
    with pytest.raises(
        ValueError, match="boxplot fill_opacity: expected a number from 0 to 1; received 2"
    ):
        hg.Chart(data).boxplot(x="region", y="ms", fill_opacity=2)


def test_violins_take_a_bandwidth_and_the_box_plot_options():
    data = {"region": ["n", "n", "n", "s", "s"], "ms": [1.0, 2.0, 4.0, 3.0, 9.0]}
    spec, _ = hg.violin(data, x="region", y="ms", bandwidth=0.5).to_spec()
    assert spec["marks"] == [
        {"type": "violin", "data": "data", "x": "region", "y": "ms", "bandwidth": 0.5}
    ]
    svg = hg.Chart(data, width=300, height=200).violin(x="ms", y="region").to_svg()
    assert 'fill-opacity="0.25"' in svg
    for bad in (0, -1, float("nan"), True, "scott"):
        with pytest.raises(ValueError, match="violin bandwidth: expected a positive number"):
            hg.Chart(data).violin(x="region", y="ms", bandwidth=bad)  # type: ignore[arg-type]
    ruled, _ = hg.violin(
        data,
        x="region",
        y="ms",
        bandwidth=hg.Bandwidth("scott", adjust=0.5),
        cut=0,
        grid_size=50,
        density_norm="area",
        common_norm=True,
    ).to_spec()
    assert ruled["marks"][0] | {"data": "data"} == {
        "type": "violin",
        "data": "data",
        "x": "region",
        "y": "ms",
        "bandwidth": {"method": "scott", "adjust": 0.5},
        "cut": 0.0,
        "gridSize": 50,
        "densityNorm": "area",
        "commonNorm": True,
    }
    assert hg.Bandwidth()._spec() == {} and hg.Bandwidth(0.4)._spec() == {"method": 0.4}
    assert "<svg" in hg.violin(data, x="region", y="ms", density_norm="count").to_svg()
    for options, message in (
        ({"bandwidth": hg.Bandwidth("nrd")}, 'Bandwidth method: expected "nrd0", "scott"'),  # type: ignore[arg-type]
        ({"bandwidth": hg.Bandwidth(adjust=0)}, "Bandwidth adjust: expected a positive number"),
        ({"cut": -1}, "violin cut: expected a number of at least 0; received -1"),
        ({"grid_size": 1}, "violin grid_size: expected a whole number from 2 to 512; received 1"),
        ({"density_norm": "peak"}, 'violin density_norm: expected "width", "area", or "count"'),
        ({"common_norm": 1}, "violin common_norm: expected True or False; received 1"),
    ):
        with pytest.raises(ValueError, match=re.escape(message)):
            hg.Chart(data).violin(x="region", y="ms", **options)  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="violin axis: horizontal violins have no right axis"):
        hg.Chart(data).violin(x="ms", y="region", axis="right")
    with pytest.raises(hg.ChartError, match="violin y: column 'region' holds category"):
        hg.Chart(data).violin(x="region", y="region")


def test_treemaps_and_sunbursts_send_their_tree():
    sales = {
        "region": ["Europe", "Europe", "Asia"],
        "country": ["France", "Spain", "Japan"],
        "revenue": [3.0, 2.0, 4.0],
        "unused": [0, 0, 0],
    }
    chart = hg.treemap(sales, ["region", "country"], "revenue", width=300, height=200)
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {"type": "treemap", "data": "data", "path": ["region", "country"], "value": "revenue"}
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["country", "region", "revenue"]
    assert "Japan" in chart.to_svg()
    org = {"node": ["root", "a"], "up": [None, "root"]}
    spec, _ = hg.sunburst(org, node="node", parent="up").to_spec()
    assert spec["marks"][0] == {"type": "sunburst", "data": "data", "node": "node", "parent": "up"}
    with pytest.raises(ValueError, match="treemap: needs a path of category columns"):
        hg.Chart(sales).treemap()
    with pytest.raises(ValueError, match="treemap path: a path, or node and parent, not both"):
        hg.Chart(sales).treemap(["region"], node="country", parent="region")
    with pytest.raises(ValueError, match="treemap: has its chart to itself"):
        hg.Chart(sales).treemap(["region"]).pie("region")
    with pytest.raises(hg.ChartError, match=r"treemap path\[0\]: column 'revenue' holds number"):
        hg.Chart(sales).treemap(["revenue"])


def test_treemaps_and_sunbursts_send_their_paint_layout_and_labels():
    sales = {
        "market": ["A", "A", "B", "C"],
        "segment": ["x", "y", "x", "z"],
        "value": [5.0, 3.0, 2.0, 4.0],
        "owner": ["Ann", "Bo", "Cy", "Di"],
    }
    chart = hg.treemap(
        sales,
        ["market", "segment"],
        "value",
        tile="slice-dice",
        gap=1,
        levels=2,
        sort="input",
        color="segment",
        fill_opacity=hg.Measure("share", range=(0.5, 1)),
        branch=hg.Look(fill_opacity=0.6),
        leaf={"opacity": 0.8},
        breadcrumbs=False,
        labels=hg.TreemapLabels(
            parents=False,
            content=[hg.LabelPart(field="owner"), "\n", hg.LabelPart(value=True)],
        ),
        width=300,
        height=200,
    )
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "treemap",
            "data": "data",
            "path": ["market", "segment"],
            "value": "value",
            "labels": {"parents": False, "content": [{"field": "owner"}, "\n", {"value": True}]},
            "tile": "slice-dice",
            "gap": 1,
            "sort": "input",
            "levels": 2,
            "color": "segment",
            "fillOpacity": {"measure": "share", "range": [0.5, 1.0]},
            "leaf": {"opacity": 0.8},
            "branch": {"fillOpacity": 0.6},
            "breadcrumbs": False,
        }
    ]
    assert "owner" in spec["data"]["data"]["columns"]
    assert "Ann" in chart.to_svg()
    ring = hg.Chart(sales).sunburst(
        ["market", "segment"],
        "value",
        levels=1,
        inner_radius=1 / 3,
        center=False,
        gap=(1, 2),
        labels=hg.SunburstLabels(rotation="radial"),
    )
    assert ring.to_spec()[0]["marks"][0] | {"innerRadius": 0} == {
        "type": "sunburst",
        "data": "data",
        "path": ["market", "segment"],
        "value": "value",
        "labels": {"rotation": "radial"},
        "levels": 1,
        "innerRadius": 0,
        "center": False,
        "gap": {"angular": 1.0, "radial": 2.0},
    }
    assert hg.Chart(sales).sunburst(["market"], gap=2).to_spec()[0]["marks"][0]["gap"] == 2
    assert "<svg" in ring.to_svg()


@pytest.mark.contract("sunburst.labels.min-angle.python")
def test_sunbursts_name_sectors_by_an_angle():
    # Sectors of 237.6, 118.8, 2.38, and 1.19 degrees.
    slices = {
        "name": ["Wide", "Half", "A long name of a thin sector", "Thinner"],
        "v": [100, 50, 1, 0.5],
    }

    def names(labels: hg.SunburstLabels | None) -> list[str]:
        chart = hg.Chart(slices, width=400, height=400, legend=False)
        return re.findall(
            r"<text[^>]*>(.*?)</text>", chart.sunburst(["name"], "v", labels=labels).to_svg()
        )

    assert names(None) == ["Wide", "Half"]
    angled = hg.SunburstLabels(rotation="radial", min_angle=2)
    assert names(angled) == ["Wide", "Half", "A long name of a thin sector"]
    assert names(hg.SunburstLabels(min_angle=1)) == [*names(angled), "Thinner"]
    spec = hg.Chart(slices).sunburst(["name"], "v", labels=angled).to_spec()
    assert spec[0]["marks"][0]["labels"] == {"rotation": "radial", "minAngle": 2}
    for refused in (-1, 361, True, "2", float("nan")):
        with pytest.raises(
            hg.ChartError, match="SunburstLabels min_angle: expected degrees from 0 to 360"
        ):
            hg.SunburstLabels(min_angle=refused)  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match='treemap labels: unknown key "minAngle"'):
        hg.Chart(slices).treemap(["name"], labels={"minAngle": 2})


def test_treemaps_and_sunbursts_refuse_paint_and_labels_they_cannot_draw():
    sales = {"market": ["A", "B"], "segment": ["x", "y"], "value": [1.0, 2.0]}
    org = {"node": ["root", "a"], "up": [None, "root"]}
    chart = hg.Chart(sales)
    with pytest.raises(hg.ChartError, match="treemap color: 'value' is not a column of the path"):
        chart.treemap(["market", "segment"], color="value")
    with pytest.raises(hg.ChartError, match="sunburst color: a tree of node and parent columns"):
        hg.Chart(org).sunburst(node="node", parent="up", color="node")
    with pytest.raises(
        hg.ChartError, match="treemap levels: expected a whole number of at least 1"
    ):
        chart.treemap(["market"], levels=0)
    with pytest.raises(hg.ChartError, match="treemap tile: expected"):
        chart.treemap(["market"], tile="binary")  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match="treemap gap: expected pixels of at least 0"):
        chart.treemap(["market"], gap=-1)
    with pytest.raises(hg.ChartError, match='treemap labels: unknown key "rotation"'):
        chart.treemap(["market"], labels={"rotation": "radial"})
    with pytest.raises(hg.ChartError, match='sunburst labels: unknown key "at"'):
        chart.sunburst(["market"], labels={"at": "center"})
    with pytest.raises(hg.ChartError, match="SunburstLabels content\\[0\\]: names a series"):
        hg.SunburstLabels(content=[hg.LabelPart(series=True)])
    with pytest.raises(hg.ChartError, match=r"treemap labels.content\[0\].field: .*'owner'"):
        chart.treemap(["market"], labels=hg.TreemapLabels(content=[hg.LabelPart(field="owner")]))
    for written in [
        hg.Format(time="%Y"),
        {"minute": "2-digit"},
        {"timeZone": "UTC"},
        {"calendar": "gregory"},
        {"formatMatcher": "basic"},
    ]:
        with pytest.raises(hg.ChartError, match=r"treemap labels.content\[0\].format: tree labels"):
            chart.treemap(
                ["market"],
                labels=hg.TreemapLabels(content=[hg.LabelPart(value=True, format=written)]),
            )
    with pytest.raises(hg.ChartError, match="sunburst inner_radius: expected a fraction"):
        chart.sunburst(["market"], inner_radius=1)
    for gap in [(1, 2, 3), float("inf"), (1, float("inf")), -1]:
        with pytest.raises(hg.ChartError, match="sunburst gap: expected pixels of at least 0, or"):
            chart.sunburst(["market"], gap=gap)  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match="Measure measure: expected"):
        hg.Measure("size", range=(0, 1))  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match=r"Measure range\[1\]"):
        hg.Measure("share", range=(0, 2))
    with pytest.raises(hg.ChartError, match="Look opacity"):
        hg.Look(opacity=2)
    with pytest.raises(hg.ChartError, match="treemap leaf: a tree's look takes .*; drop stroke"):
        chart.treemap(["market"], leaf={"stroke": "red"})
    with pytest.raises(hg.ChartError, match="sunburst branch: .*; drop radius"):
        chart.sunburst(["market"], branch=hg.Look(radius=3))
    with pytest.raises(hg.ChartError, match='treemap leaf: unknown key "size"'):
        chart.treemap(["market"], leaf={"size": 2})


def test_radars_send_long_or_wide_data():
    scores = {
        "player": ["Ana", "Ana", "Ana", "Bo", "Bo", "Bo"],
        "skill": ["speed", "power", "range"] * 2,
        "score": [8.0, 6.0, 4.0, 5.0, 9.0, 7.0],
        "unused": [0, 0, 0, 0, 0, 0],
    }
    chart = hg.radar(scores, "skill", "score", series="player", domain=(0, 10), width=300)
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "radar",
            "data": "data",
            "category": "skill",
            "value": "score",
            "series": "player",
            "domain": [0.0, 10.0],
        }
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["player", "score", "skill"]
    assert "power" in chart.to_svg()
    players = {
        "name": ["Ana", "Bo"],
        "speed": [8.0, 5.0],
        "power": [6.0, 9.0],
        "range": [4.0, float("nan")],
        "unused": [0, 0],
    }
    wide = hg.Chart(players).radar(
        fields=["speed", "power", "range"], series="name", fill_opacity=0.3, points=False
    )
    spec, _ = wide.to_spec()
    assert spec["marks"][0] == {
        "type": "radar",
        "data": "data",
        "fields": ["speed", "power", "range"],
        "series": "name",
        "fillOpacity": 0.3,
        "points": False,
    }
    assert sorted(spec["data"]["data"]["columns"]) == ["name", "power", "range", "speed"]
    assert "range" in wide.to_svg()
    # Rows without a series are one polygon: the last row's values.
    spec, _ = hg.Chart(players).radar(fields=["speed", "power", "range"]).to_spec()
    assert spec["marks"][0] == {
        "type": "radar",
        "data": "data",
        "fields": ["speed", "power", "range"],
    }
    helper = hg.radar(
        players,
        fields=["speed", "power", "range"],
        series="name",
        fill_opacity=0.3,
        points=False,
        label="Skill",
        title="Players",
    )
    spec, _ = helper.to_spec()
    assert spec["title"] == "Players"
    assert spec["marks"][0] == {
        "type": "radar",
        "data": "data",
        "fields": ["speed", "power", "range"],
        "series": "name",
        "fillOpacity": 0.3,
        "points": False,
        "label": "Skill",
    }
    with pytest.raises(ValueError, match="radar: needs category and value columns .* not both"):
        hg.Chart(players).radar("name", "speed", fields=["speed", "power", "range"])
    with pytest.raises(ValueError, match="radar: needs category and value columns .* not both"):
        hg.Chart(scores).radar("skill")
    with pytest.raises(
        ValueError, match="radar fields: needs at least 3 spokes; the fields make 2"
    ):
        hg.Chart(players).radar(fields=["speed", "power"], series="name")
    with pytest.raises(ValueError, match=r"radar fields\[2\]: 'speed' is listed twice"):
        hg.Chart(players).radar(fields=["speed", "power", "speed"], series="name")
    many = {f"f{i}": [1.0] for i in range(101)}
    with pytest.raises(
        ValueError, match="radar fields: draws at most 100 spokes; the fields make 101"
    ):
        hg.Chart(many).radar(fields=list(many))
    spokes = {"k": [f"k{i}" for i in range(101)], "v": [1.0] * 101}
    with pytest.raises(ValueError, match="radar category: draws at most 100 spokes; 'k' has 101"):
        hg.Chart(spokes).radar("k", "v")
    with pytest.raises(ValueError, match="radar category: needs at least 3 spokes; 'skill' has 2"):
        hg.Chart({"skill": ["a", "b"], "v": [1.0, 2.0]}).radar("skill", "v")
    with pytest.raises(hg.ChartError, match=r"radar fields\[2\]: column 'name' holds category"):
        hg.Chart(players).radar(fields=["speed", "power", "name"], series="name")
    with pytest.raises(ValueError, match="radar domain: expected two finite numbers"):
        hg.Chart(scores).radar("skill", "score", domain=(10, 0))
    with pytest.raises(
        ValueError, match="radar fill_opacity: expected a number from 0 to 1; received 1.5"
    ):
        hg.Chart(scores).radar("skill", "score", fill_opacity=1.5)
    with pytest.raises(ValueError, match="Chart zoom: a radar has no x axis"):
        hg.Chart(scores, zoom=True).radar("skill", "score")
    with pytest.raises(ValueError, match="line: a radar's chart has no x and y scales"):
        hg.Chart(scores).radar("skill", "score").line(x="score", y="score")


def test_sankey_diagrams_send_their_flows():
    energy = {
        "from": ["coal", "coal", "power"],
        "to": ["power", "steel", "homes"],
        "twh": [5.0, 2.0, 4.0],
        "unused": [0, 0, 0],
    }
    chart = hg.sankey(energy, "from", "to", "twh", node_width=10, width=400, height=240)
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "sankey",
            "data": "data",
            "source": "from",
            "target": "to",
            "value": "twh",
            "nodeWidth": 10,
        }
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["from", "to", "twh"]
    svg = chart.to_svg()
    assert "coal 7" in svg
    spec, _ = hg.Chart(energy).sankey("from", "to", sort="value", labels=False).to_spec()
    assert spec["marks"][0] == {
        "type": "sankey",
        "data": "data",
        "source": "from",
        "target": "to",
        "labels": False,
        "sort": "value",
    }
    with pytest.raises(hg.ChartError, match="sankey target: column 'twh' holds number"):
        hg.Chart(energy).sankey("from", "twh")
    with pytest.raises(
        ValueError, match="sankey node_width: expected a positive number of pixels; received 0"
    ):
        hg.Chart(energy).sankey("from", "to", node_width=0)
    with pytest.raises(
        ValueError, match='sankey sort: expected "input" or "value"; received "size"'
    ):
        hg.Chart(energy).sankey("from", "to", sort="size")
    with pytest.raises(ValueError, match="sankey: has its chart to itself"):
        hg.Chart(energy).sankey("from", "to").pie("from")
    with pytest.raises(ValueError, match="Chart zoom: a sankey has no x axis"):
        hg.Chart(energy, zoom=True).sankey("from", "to")


def test_panels_draw_the_marks_that_name_them():
    chart = (
        hg.Chart(
            DATA,
            panels=[hg.Panel("latency", title="Latency", y=hg.AxisOptions(title="ms")), "spread"],
            width=400,
            height=300,
        )
        .line(x="t", y="p50", panel="latency")
        .line(x="t", y="p99", panel="spread")
        .rule(y=2, panel="*")
    )
    spec, _ = chart.to_spec()
    assert spec["panels"] == [
        {"id": "latency", "title": "Latency", "y": {"title": "ms"}},
        {"id": "spread"},
    ]
    assert [mark["panel"] for mark in spec["marks"]] == ["latency", "spread", "*"]
    assert "layout" not in spec
    svg = chart.to_svg()
    assert ">Latency</text>" in svg and ">ms</text>" in svg
    wide_chart = hg.Chart(DATA, panels=["a", "b"], layout=hg.GridLayout(columns=2))
    wide, _ = wide_chart.line(x="t", y="p50", panel="a").to_spec()
    assert wide["layout"] == {"type": "grid", "columns": [1.0, 1.0]}
    with pytest.raises(
        ValueError, match='line panel: expected the id of a panel, or "\\*" for every panel'
    ):
        hg.Chart(DATA, panels=["a"]).line(x="t", y="p50")
    with pytest.raises(
        hg.ChartError, match='line panel: no panel "b"; the chart has "a"'
    ) as raised:
        hg.Chart(DATA, panels=["a"]).line(x="t", y="p50", panel="a").line(x="t", y="p50", panel="b")
    assert (raised.value.code, raised.value.path, raised.value.mark) == (
        "unknown-reference",
        "marks[1].panel",
        1,
    )
    with pytest.raises(ValueError, match="line panel: the chart has no panels"):
        hg.Chart(DATA).line(x="t", y="p50", panel="a")
    with pytest.raises(ValueError, match='Chart panels: "a" names two panels'):
        hg.Chart(DATA, panels=["a", "a"])
    with pytest.raises(ValueError, match="Chart panels: facets or panels, not both"):
        hg.Chart(DATA, panels=["a"], facet="host")
    # Each panel zooms along its own axes.
    zoomed = hg.Chart(DATA, panels=["a"], zoom="xy", brush="y").line(x="t", y="p50", panel="a")
    assert zoomed.to_spec()[0]["interaction"] == {"zoom": "xy", "brush": "y"}
    with pytest.raises(
        ValueError, match="Chart layout: places the chart's panels, and it has none"
    ):
        hg.Chart(DATA, layout=hg.GridLayout(columns=2))
    tall, _ = (
        hg.Chart(DATA, panels=["a", "b"], layout=hg.GridLayout(rows=[3, 1]))
        .line(x="t", y="p50", panel="a")
        .to_spec()
    )
    assert tall["layout"] == {"type": "grid", "rows": [3.0, 1.0], "columns": [1.0]}
    # NumPy weights arrive as plain numbers JSON can carry.
    weighted = hg.Chart(DATA, panels=["a", "b"], layout=hg.GridLayout(rows=np.array([3, 1])))
    spec, _ = weighted.line(x="t", y="p50", panel="a").to_spec()
    assert json.loads(json.dumps(spec["layout"]))["rows"] == [3.0, 1.0]
    assert "layout" in weighted.to_html()
    # Too few rows for the panels fails as the layout is laid out.
    with pytest.raises(hg.ChartError, match="layout.rows: 2 panels fill 2 rows of 1"):
        hg.Chart(DATA, panels=["a", "b"], layout=hg.GridLayout(rows=[1])).line(
            x="t", y="p50", panel="a"
        ).to_svg()
    wide, _ = (
        hg.Chart(DATA, panels=["a", "b", "c"], layout=hg.GridLayout(columns=[2, 1]))
        .line(x="t", y="p50", panel="*")
        .to_spec()
    )
    assert wide["layout"] == {"type": "grid", "columns": [2.0, 1.0]}
    with pytest.raises(
        ValueError, match=r"GridLayout columns\[1\]: expected a weight greater than 0"
    ):
        hg.Chart(DATA, panels=["a", "b"], layout=hg.GridLayout(columns=[1, 0]))


SALES = {
    "region": ["N", "N", "N", "S", "S", "E"],
    "product": ["a", "b", "c", "a", "b", "a"],
    "revenue": np.array([1.0, 2.0, 3.0, 4.0, 5.0, 6.0]),
    "week": np.array([0.0, 1.0, 2.0, 3.0, 4.0, 5.0]),
}


def test_facets_draw_a_pie_of_each_panels_rows():
    chart = hg.Chart(SALES, facet="region", width=600, height=300).pie("product", "revenue")
    spec, _ = chart.to_spec()
    assert spec["facet"] == {"field": "region"}
    assert spec["marks"] == [
        {"type": "pie", "data": "data", "category": "product", "value": "revenue"}
    ]
    assert sorted(spec["data"]["data"]["columns"]) == ["product", "region", "revenue"]
    svg = chart.to_svg()
    # Three panels, headed by their region: 3, 2, and 1 slices.
    assert ">N</text>" in svg and ">S</text>" in svg and ">E</text>" in svg
    assert len(re.findall(r'<path d="M[^"]*A[^"]*Z" fill="#', svg)) == 6
    helper, _ = hg.pie(SALES, "product", "revenue", facet="region").to_spec()
    assert helper["facet"] == spec["facet"] and helper["marks"] == spec["marks"]
    for kind, add in [
        ("treemap", lambda c: c.treemap(["product"], "revenue")),
        ("sunburst", lambda c: c.sunburst(["product"], "revenue")),
        ("gauge", lambda c: c.gauge("revenue")),
        ("funnel", lambda c: c.funnel("product", "revenue")),
        ("radar", lambda c: c.radar("product", "revenue")),
        ("sankey", lambda c: c.sankey("region", "product", "revenue")),
    ]:
        faceted, _ = add(hg.Chart(SALES, facet="region")).to_spec()
        assert faceted["marks"][0]["type"] == kind


def test_facets_of_layout_marks_refuse_what_the_browser_refuses():
    with pytest.raises(ValueError, match="line: a pie's facet panels have no x and y scales"):
        hg.Chart(SALES, facet="region").pie("product").line(x="week", y="revenue")
    with pytest.raises(ValueError, match="line: a pie's facet panels have no x and y scales"):
        hg.Chart(SALES, facet="region").line(x="week", y="revenue").pie("product")
    with pytest.raises(ValueError, match="pie: has each facet panel to itself"):
        hg.Chart(SALES, facet="region").pie("product").funnel("product")
    with pytest.raises(ValueError, match="Chart zoom: a pie has no x axis"):
        hg.Chart(SALES, facet="region", zoom=True).pie("product")
    seams = hg.AxisOptions(breaks=[hg.Break(start=4, end=8)], seams=True)
    with pytest.raises(ValueError, match="Chart x seams: a pie has no x axis"):
        hg.Chart(SALES, facet="region", x=seams).pie("product")
    with pytest.raises(
        ValueError, match="Chart x seams: every panel draws a pie or another mark without axes"
    ):
        hg.Chart(SALES, panels=["a"], x=seams).pie("product", panel="a").to_spec()
    with pytest.raises(hg.ChartError, match="Chart facet: no column 'region'"):
        hg.Chart(SALES, facet="region").pie("product", data={"product": ["a"]})
    # Maps and networks draw in facet panels too; 3D charts have charts to themselves.
    network, _ = hg.Chart(SALES, facet="region").graph("region", "product").to_spec()
    assert network["marks"][0]["type"] == "graph"
    with pytest.raises(ValueError, match="point_3d facet: 3D marks cannot split into facets"):
        hg.Chart({"x": [1.0], "y": [1.0], "z": [1.0], "g": ["a"]}, facet="g").point_3d(
            "x", "y", "z"
        )


def test_a_layout_mark_fills_its_own_panel_beside_others():
    chart = (
        hg.Chart(
            SALES, panels=["trend", "share"], layout=hg.GridLayout(columns=2), width=600, height=300
        )
        .line(x="week", y="revenue", panel="trend")
        .pie("product", "revenue", panel="share")
    )
    spec, _ = chart.to_spec()
    assert [mark.get("panel") for mark in spec["marks"]] == ["trend", "share"]
    svg = chart.to_svg()
    assert len(re.findall(r'<path d="M[^"]*A[^"]*Z" fill="#', svg)) == 3
    first, _ = (
        hg.Chart(SALES, panels=["share", "trend"])
        .pie("product", "revenue", panel="share")
        .line(x="week", y="revenue", panel="trend")
        .to_spec()
    )
    assert [mark["type"] for mark in first["marks"]] == ["pie", "line"]
    zoomed, _ = (
        hg.Chart(SALES, panels=["trend", "share"], zoom="x")
        .line(x="week", y="revenue", panel="trend")
        .gauge("revenue", panel="share")
        .to_spec()
    )
    assert zoomed["interaction"] == {"zoom": "x"}
    helper, _ = hg.pie(SALES, "product", panels=["share"], panel="share").to_spec()
    assert helper["marks"][0]["panel"] == "share"


def test_a_layout_marks_panel_is_its_own():
    two = hg.Chart(SALES, panels=["a", "b"])
    with pytest.raises(
        ValueError, match="pie panel: expected the id of the panel it draws in; received None"
    ):
        two.pie("product")
    with pytest.raises(
        ValueError, match='pie panel: expected the id of the panel it draws in; received "\\*"'
    ):
        hg.Chart(SALES, panels=["a", "b"]).pie("product", panel="*")
    with pytest.raises(ValueError, match='pie panel: no panel "c"; the chart has "a", "b"'):
        hg.Chart(SALES, panels=["a", "b"]).pie("product", panel="c")
    with pytest.raises(ValueError, match='funnel panel: a pie has panel "b" to itself'):
        hg.Chart(SALES, panels=["a", "b"]).pie("product", panel="b").funnel("product", panel="b")
    with pytest.raises(
        ValueError,
        match='line panel: panel "b" draws a pie, which has no x and y scales; name another panel',
    ):
        hg.Chart(SALES, panels=["a", "b"]).pie("product", panel="b").line(
            x="week", y="revenue", panel="b"
        )
    with pytest.raises(ValueError, match='line panel: panel "b" draws a pie'):
        hg.Chart(SALES, panels=["a", "b"]).line(x="week", y="revenue", panel="b").pie(
            "product", panel="b"
        )
    with pytest.raises(
        ValueError, match='rule panel: "\\*" would draw in panel "b", which a pie has to itself'
    ):
        hg.Chart(SALES, panels=["a", "b"]).pie("product", panel="b").rule(y=1, panel="*")
    with pytest.raises(
        ValueError, match='pie panel: the rule with panel="\\*" draws in panel "b" too'
    ):
        hg.Chart(SALES, panels=["a", "b"]).rule(y=1, panel="*").pie("product", panel="b")
    for own in ({"y": hg.AxisOptions(title="n")}, {"y_right": hg.AxisOptions(title="n")}):
        with pytest.raises(
            ValueError, match='Panel y(_right)?: panel "b" draws a pie, which has no axes'
        ):
            hg.Chart(SALES, panels=["a", hg.Panel("b", **own)]).pie("product", panel="b")
    with pytest.raises(ValueError, match="Chart zoom: every panel draws a pie"):
        hg.Chart(SALES, panels=["a"], zoom="x").pie("product", panel="a").to_spec()
    with pytest.raises(ValueError, match="point_3d panel: expected the id of the panel"):
        hg.Chart(SALES, panels=["a"]).point_3d(x="week", y="revenue", z="revenue")


def test_graphs_send_links_and_nodes_with_only_the_columns_they_read():
    talks = {
        "from": ["Ana", "Bo", "Ana", "Cy"],
        "to": ["Bo", "Ana", "Cy", "Dee"],
        "n": [3.0, 2.0, 1.0, 4.0],
        "note": ["a", "b", "c", "d"],
    }
    people = {
        "name": ["Ana", "Bo", "Cy", "Dee", "Eve"],
        "team": ["Data", "Data", "Sales", "Sales", "Ops"],
        "followers": [10.0, 20.0, 30.0, 40.0, 50.0],
        "age": [30, 40, 50, 60, 70],
    }
    chart = hg.graph(
        talks,
        "from",
        "to",
        "n",
        nodes=people,
        node="name",
        color="team",
        size="followers",
        width=400,
        height=300,
    )
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "graph",
            "data": "data",
            "source": "from",
            "target": "to",
            "value": "n",
            "nodes": "data2",
            "node": "name",
            "color": "team",
            "size": "followers",
        }
    ]
    assert {name: sorted(table["columns"]) for name, table in spec["data"].items()} == {
        "data": ["from", "n", "to"],
        "data2": ["followers", "name", "team"],
    }
    svg = chart.to_svg()
    assert ">Eve</text>" in svg  # a node without links, from the nodes table
    # Without nodes, only the links are sent; options pass through.
    spec, _ = hg.Chart(talks).graph("from", "to", labels=False, id="talks").to_spec()
    assert spec["marks"][0] == {
        "type": "graph",
        "data": "data",
        "source": "from",
        "target": "to",
        "labels": False,
        "id": "talks",
    }
    assert sorted(spec["data"]["data"]["columns"]) == ["from", "to"]
    # Nodes from the chart's own data are its first table.
    both = {"from": ["a"], "to": ["b"], "name": ["a"], "kind": ["x"]}
    spec, _ = hg.Chart(both).graph("from", "to", nodes=both, node="name", color="kind").to_spec()
    assert spec["marks"][0]["nodes"] == "data"
    assert sorted(spec["data"]["data"]["columns"]) == ["from", "kind", "name", "to"]


def test_graphs_check_their_columns_and_size():
    talks = {"from": ["a", "b"], "to": ["b", "c"], "n": [1.0, 2.0]}
    people = {"name": ["a", "b"], "team": ["x", "y"], "age": [1.0, 2.0]}
    with pytest.raises(hg.ChartError, match="graph target: column 'n' holds number"):
        hg.Chart(talks).graph("from", "n")
    with pytest.raises(hg.ChartError, match="graph size: column 'team' holds category"):
        hg.Chart(talks).graph("from", "to", nodes=people, node="name", size="team")
    with pytest.raises(hg.ChartError, match="graph color: no column 'kind'"):
        hg.Chart(talks).graph("from", "to", nodes=people, node="name", color="kind")
    with pytest.raises(ValueError, match="graph node: a nodes table needs node"):
        hg.Chart(talks).graph("from", "to", nodes=people)
    with pytest.raises(
        ValueError, match="graph color: node, color, and size are columns of a nodes table"
    ):
        hg.Chart(talks).graph("from", "to", color="team")
    with pytest.raises(ValueError, match="graph: has its chart to itself"):
        hg.Chart(talks).graph("from", "to").pie("from")
    for zoom in (True, "xy"):
        spec, _ = hg.Chart(talks, zoom=zoom, brush="lasso", drag=True).graph("from", "to").to_spec()
        assert spec["interaction"]["zoom"] == zoom
        assert spec["interaction"]["brush"] == "lasso"
        assert spec["interaction"]["drag"] is True
    with pytest.raises(ValueError, match="Chart zoom: a graph pans and zooms"):
        hg.Chart(talks, zoom="x").graph("from", "to")
    with pytest.raises(ValueError, match="Chart brush: a graph takes"):
        hg.Chart(talks, brush="xy").graph("from", "to")
    # Counted as the browser counts: rows left out add no nodes.
    many = {
        "from": [f"a{i}" for i in range(26_000)],
        "to": [f"b{i}" for i in range(26_000)],
        "n": [1.0] * 24_000 + [0.0] * 2_000,
    }
    hg.Chart(many).graph("from", "to", "n")
    with pytest.raises(
        ValueError,
        match="graph: draws at most 50,000 nodes .*; this network has 52,000 nodes and 26,000",
    ):
        hg.Chart(many).graph("from", "to")
    # Dense networks are refused by their links; rows either way are one link.
    names = [f"n{i}" for i in range(633)]
    pairs = [(a, b) for i, a in enumerate(names) for b in names[i + 1 :]]
    dense = {"from": [a for a, _ in pairs] + ["n1"], "to": [b for _, b in pairs] + ["n0"]}
    with pytest.raises(
        ValueError, match="graph: draws at most 50,000 nodes and 200,000 links; .* 200,028 links"
    ):
        hg.Chart(dense).graph("from", "to")
    hg.Chart({"from": dense["from"][:200_000], "to": dense["to"][:200_000]}).graph("from", "to")
    # Pairs whose values overflow are left out before counting, as in the browser.
    overflowing = {
        "from": dense["from"][:-1] * 2,
        "to": dense["to"][:-1] * 2,
        "v": [1e308] * (2 * len(pairs)),
    }
    hg.Chart(overflowing).graph("from", "to", "v")


def test_option_types_list_every_option():
    import inspect

    from herceg._chart import OPTIONS

    parameters = set(inspect.signature(hg.Chart.__init__).parameters) - {"self", "data"}
    assert set(hg.ChartOptions.__optional_keys__) == parameters
    assert set(hg.ChartUpdate.__optional_keys__) == set(OPTIONS)
    helper = set(hg.HelperOptions.__optional_keys__)
    # A helper draws one panel, and graph() names how it places nodes `layout`.
    assert helper == parameters - {"x", "y", "z", "layout"} | {"x_axis", "y_axis", "z_axis"}


def test_tooltip_fields_belong_to_marks():
    data = {"t": [0, 1], "p99": [210.0, 304.0], "requests": [9800, 12480], "host": ["a", "b"]}
    chart = hg.Chart(data, tooltip=hg.Tooltip(axis_labels=True)).line(
        "t",
        "p99",
        tooltip=hg.Tooltip(
            fields=[
                hg.TooltipField("requests", label="Requests", format={"notation": "compact"}),
                "host",
            ]
        ),
    )
    spec, _ = chart.to_spec()
    assert spec["tooltip"] == {"axisLabels": True}
    # Columns only the tooltip shows travel with the others.
    (table,) = spec["data"].values()
    assert set(table["columns"]) == {"t", "p99", "requests", "host"}
    assert spec["marks"][0]["tooltip"] == {
        "fields": [
            {"field": "requests", "label": "Requests", "format": {"notation": "compact"}},
            "host",
        ]
    }
    # A one-call helper's tooltip is its chart's, and its fields its mark's.
    spec, _ = hg.line(
        data, "t", "p99", tooltip=hg.Tooltip(axis_labels=True, fields=["requests"])
    ).to_spec()
    assert spec["tooltip"] == {"axisLabels": True}
    assert spec["marks"][0]["tooltip"] == {"fields": ["requests"]}
    spec, _ = hg.line(data, "t", "p99", tooltip=hg.Tooltip(fields=["requests"])).to_spec()
    assert "tooltip" not in spec
    # Axes write tooltips' values with formats of their own.
    spec, _ = hg.line(
        data,
        "t",
        "p99",
        y_axis=hg.AxisOptions(tooltip_format={"style": "unit", "unit": "millisecond"}),
    ).to_spec()
    assert spec["y"] == {"tooltipFormat": {"style": "unit", "unit": "millisecond"}}


def test_inspection_options():
    data = {"t": [dt.datetime(2024, 1, 1), dt.datetime(2024, 1, 2)], "v": [1.0, 2.0]}
    each = hg.InspectionOptions(mode="nearest-x", snap="each", within=dt.timedelta(seconds=30))
    spec, _ = (
        hg.Chart(data, inspection=each)
        .line(x="t", y="v")
        .point(x="t", y="v", pick=False, inspect=False)
        .to_spec()
    )
    assert spec["inspection"] == {
        "mode": "nearest-x",
        "snap": "each",
        "within": {"milliseconds": 30000.0},
    }
    assert "pick" not in spec["marks"][0]
    assert spec["marks"][1]["pick"] is False
    assert spec["marks"][1]["inspect"] is False
    near = hg.InspectionOptions(mode="nearest", within=hg.Pixels(20))
    assert hg.Chart(data, inspection=near).line(x="t", y="v").to_spec()[0]["inspection"] == {
        "mode": "nearest",
        "within": {"px": 20.0},
    }
    numbers = hg.InspectionOptions(mode="nearest-y", snap="previous", within=0.5)
    assert numbers._spec() == {"mode": "nearest-y", "snap": "previous", "within": 0.5}
    # False: the pointer inspects nothing; the tooltip is still the chart's.
    spec, _ = hg.Chart(data, inspection=False).line(x="t", y="v").to_spec()
    assert spec["inspection"] is False
    assert spec["tooltip"] is True
    # Helpers and express charts take it as the chart's.
    assert hg.line(data, "t", "v", inspection=each).to_spec()[0]["inspection"]["snap"] == "each"
    channel = hg.SyncChannel("ops", snap="each")
    spec, _ = hg.Chart(data, sync=hg.Sync(cursor=channel)).line(x="t", y="v").to_spec()
    assert spec["interaction"]["sync"]["cursor"] == {"group": "ops", "snap": "each"}
    theme = hg.Theme(style=hg.Style(crosshair=hg.StrokeStyle(stroke="#888", dash="--")))
    spec, _ = hg.Chart(data, theme=theme).line(x="t", y="v").to_spec()
    assert spec["theme"]["style"]["crosshair"]["stroke"] == "#888"


def test_the_brush_role_reaches_the_spec_and_takes_a_paint():
    data = {"t": [0, 1, 2], "v": [1.0, 2.0, 3.0]}
    brush = hg.PaintStyle(fill="#4c78a8", fill_opacity=0.2, stroke="#4c78a8", stroke_width=1)
    spec, _ = (
        hg.Chart(data, theme=hg.Theme(style=hg.Style(brush=brush))).line(x="t", y="v").to_spec()
    )
    assert spec["theme"]["style"]["brush"] == {
        "fill": "#4c78a8",
        "fillOpacity": 0.2,
        "stroke": "#4c78a8",
        "strokeWidth": 1,
    }
    # A dict of its options too, in herceg.express as in charts.
    styled = {"style": {"brush": {"fill": "#4c78a8", "stroke_opacity": 0.5}}}
    spec, _ = hx.histplot(data, x="v", theme=styled).to_spec()
    assert spec["theme"]["style"]["brush"] == {"fill": "#4c78a8", "strokeOpacity": 0.5}
    # A brush is a paint: no radius, and an opacity from 0 to 1.
    with pytest.raises(
        ValueError, match="Style brush: expected an hg.PaintStyle or a dict of its options"
    ):
        hg.Style(brush=hg.Look(fill="#4c78a8"))
    with pytest.raises(ValueError, match='Style brush: unknown key "radius"'):
        hg.Style(brush={"radius": 3})
    with pytest.raises(ValueError, match="PaintStyle fill_opacity: expected a number from 0 to 1"):
        hg.PaintStyle(fill_opacity=2)
    # A dash is checked in the words of the builder it was given to.
    with pytest.raises(ValueError, match='PaintStyle dash: expected "-", "--"'):
        hg.PaintStyle(dash="~")
    with pytest.raises(ValueError, match=r"Look dash\[1\]: expected a number"):
        hg.Look(dash=[4, "x"])


def test_the_inspection_outline_role_reaches_the_spec_and_takes_a_line():
    sales = {"region": ["North", "South", "East"], "revenue": [50.0, 30.0, 20.0]}
    none = hg.Theme(style=hg.Style(inspection_outline=hg.StrokeStyle(stroke="none")))
    spec, _ = hg.Chart(sales, theme=none).pie(category="region", value="revenue").to_spec()
    assert spec["theme"]["style"] == {"inspectionOutline": {"stroke": "none"}}
    # A dict of its options too, in herceg.express as in charts.
    outline = {"stroke": "#4c78a8", "stroke_width": 3, "dash": "--"}
    styled = {"style": {"inspection_outline": outline}}
    spec, _ = hx.barplot(sales, x="region", y="revenue", theme=styled).to_spec()
    assert spec["theme"]["style"]["inspectionOutline"] == {
        "stroke": "#4c78a8",
        "strokeWidth": 3,
        "dash": "--",
    }
    # An outline is a line: no fill, and an opacity from 0 to 1.
    with pytest.raises(
        ValueError,
        match="Style inspection_outline: expected an hg.StrokeStyle or a dict of its options; "
        "received PaintStyle",
    ):
        hg.Style(inspection_outline=hg.PaintStyle(fill="red"))
    with pytest.raises(ValueError, match='Style inspection_outline: unknown key "fill"'):
        hg.Style(inspection_outline={"fill": "red"})
    with pytest.raises(ValueError, match="StrokeStyle opacity: expected a number from 0 to 1"):
        hg.StrokeStyle(opacity=2)
    # The theme's role only: an axis' or a panel's style refuses it.
    with pytest.raises(ValueError, match='drop "inspection_outline", which belongs in the theme'):
        hg.Chart(sales, x=hg.AxisOptions(style=hg.Style(inspection_outline={"stroke": "red"})))


def test_inspection_reach_may_be_zero_as_a_duration_too():
    for within in (0, dt.timedelta(0), np.timedelta64(0, "s")):
        options = hg.InspectionOptions(mode="nearest-x", within=within)
        assert options._spec()["within"] in (0, {"milliseconds": 0})
    with pytest.raises(hg.ChartError, match="expected a duration of at least 0"):
        hg.InspectionOptions(mode="nearest-x", within=dt.timedelta(seconds=-1))
    with pytest.raises(hg.ChartError, match="Continuity max_gap: expected a positive duration"):
        hg.Continuity(max_gap=dt.timedelta(0))


@pytest.mark.parametrize(
    ("make", "message"),
    [
        (
            lambda: hg.InspectionOptions(mode="nearest", within=dt.timedelta(seconds=3)),
            r'^InspectionOptions within: "nearest" measures on screen; give hg\.Pixels\(n\)$',
        ),
        (
            lambda: hg.InspectionOptions(mode="nearest-x", within=hg.Pixels(3)),
            r'^InspectionOptions within: "nearest-x" measures along its axis; give a number',
        ),
        (
            lambda: hg.InspectionOptions(within=3),
            r"^InspectionOptions within: its units are the mode's; give mode=",
        ),
        (
            lambda: hg.InspectionOptions(mode="nearest", snap="each"),
            r'^InspectionOptions snap: "nearest" reads one point; drop snap',
        ),
        (
            lambda: hg.InspectionOptions(snap="nearest"),  # type: ignore[arg-type]
            r'^InspectionOptions snap: expected "shared", "each", "previous", or "next"',
        ),
        (
            lambda: hg.InspectionOptions(mode="nearest-x", within=-1),
            r"^InspectionOptions within: expected a number of at least 0; received -1$",
        ),
        (
            lambda: hg.Chart({"t": [1]}, tooltip="nearest").to_spec(),  # type: ignore[arg-type]
            r"^Chart tooltip: the mode is the inspection's; give "
            r'inspection=hg\.InspectionOptions\(mode="nearest"\)$',
        ),
        (
            lambda: hg.Chart({"t": [1]}, inspection=True).to_spec(),  # type: ignore[arg-type]
            r"^Chart inspection: expected an hg\.InspectionOptions, or False; received True$",
        ),
        (
            lambda: hg.Chart({"t": [1], "v": [2]}).line("t", "v", pick="none"),  # type: ignore[arg-type]
            r'^line pick: expected True or False; received "none"$',
        ),
    ],
)
def test_inspection_options_are_refused(make, message):
    with pytest.raises(hg.ChartError, match=message):
        make()


def test_pins_drags_and_legend_actions_reach_the_spec():
    data = {"t": [0, 1], "a": [1.0, 2.0], "b": [2.0, 1.0]}
    chart = (
        hg.Chart(
            data,
            tooltip=hg.Tooltip(pin="click"),
            select="series",
            legend=hg.LegendOptions(action="select"),
            guides=[hg.legend(action=False)],
        )
        .line(x="t", y=["a", "b"])
        .rule(y=1.5, id="limit", drag=True)
        .rule(x=dt.datetime(2026, 1, 1), drag=True)
    )
    spec = chart.to_spec()[0]
    assert spec["tooltip"] == {"pin": "click"}
    assert spec["legend"] == {"action": "select"}
    assert spec["guides"] == [{"type": "legend", "action": False}]
    assert [mark.get("drag") for mark in spec["marks"]] == [None, True, True]
    assert spec["marks"][2]["x"] == 1767225600000.0


def test_pins_drags_and_legend_actions_are_refused_where_they_do_not_work():
    data = {"t": [0, 1], "v": [1.0, 2.0]}
    with pytest.raises(ValueError, match=r'^Tooltip pin: expected "click"; received "hover"'):
        hg.Chart(data, tooltip=hg.Tooltip(pin="hover")).line("t", "v").to_spec()  # type: ignore[arg-type]
    with pytest.raises(ValueError, match=r"^Chart tooltip pin: pins what the pointer inspects"):
        hg.Chart(data, tooltip=hg.Tooltip(pin="click"), inspection=False).line("t", "v").to_spec()
    with pytest.raises(ValueError, match=r"^line tooltip pin: is the chart's"):
        hg.Chart(data).line("t", "v", tooltip=hg.Tooltip(pin="click"))
    with pytest.raises(ValueError, match=r'^LegendOptions action: expected "hide", "select", or'):
        hg.Chart(data, legend=hg.LegendOptions(action="toggle")).line("t", "v").to_spec()  # type: ignore[arg-type]
    with pytest.raises(ValueError, match=r"^rule drag: rules over a table move with their rows"):
        hg.Chart(data).rule(y="v", drag=True)
    with pytest.raises(ValueError, match=r"^rule drag: a dragged rule stands at a number or"):
        hg.Chart(data).rule(y=hg.Fraction(0.5), drag=True)
    with pytest.raises(ValueError, match=r"^rule drag: expected True or False"):
        hg.Chart(data).rule(y=1.0, drag="yes")  # type: ignore[arg-type]


def test_tooltip_fields_are_refused_where_they_do_not_belong():
    data = {"t": [0, 1], "p99": [210.0, 304.0], "host": ["a", "b"]}
    with pytest.raises(ValueError, match=r"^Chart tooltip fields: belong to the marks"):
        hg.Chart(data, tooltip=hg.Tooltip(fields=["host"])).line("t", "p99").to_spec()
    with pytest.raises(ValueError, match=r"^line tooltip axis_labels: is the chart's"):
        hg.Chart(data).line("t", "p99", tooltip=hg.Tooltip(axis_labels=True))
    with pytest.raises(hg.ChartError, match=r"^line tooltip fields\[0\]: no column 'hots'"):
        hg.Chart(data).line("t", "p99", tooltip=hg.Tooltip(fields=["hots"]))
    with pytest.raises(hg.ChartError, match=r"^line tooltip fields\[0\]: expected a column name"):
        hg.Chart(data).line("t", "p99", tooltip=hg.Tooltip(fields=[3]))  # type: ignore[list-item]
    with pytest.raises(ValueError, match=r"^line tooltip fields: expected a list of columns"):
        hg.Chart(data).line("t", "p99", tooltip=hg.Tooltip(fields="host"))
    with pytest.raises(ValueError, match=r'^TooltipField format: "weekdy" is not an Intl'):
        hg.TooltipField("t", format={"weekdy": "short"})
    with pytest.raises(ValueError, match=r"^histogram tooltip fields: its points summarize rows"):
        hg.histogram(data, "p99", tooltip=hg.Tooltip(fields=["t"]))


def test_tooltip_content_belongs_to_marks():
    data = {
        "time": [dt.datetime(2026, 10, 1, 11, 42, 7, 318_000), dt.datetime(2026, 10, 1, 11, 42, 8)],
        "series": ["pump-a", "flow"],
        "value": [245.31, 12.04],
    }
    row = [
        hg.LabelPart(series=True, style=hg.TextStyle(font_weight=600)),
        " ",
        hg.LabelPart(value=True, format=hg.Format(number=".1f")),
        " ",
        {"field": "time", "format": {"time": "%H:%M:%S.%L"}},
    ]
    content = [
        {"series": True, "style": {"fontWeight": 600}},
        " ",
        {"value": True, "format": {"number": ".1f"}},
        " ",
        {"field": "time", "format": {"time": "%H:%M:%S.%L"}},
    ]
    spec, buffers = (
        hg.Chart(data)
        .line(x="time", y="value", series="series", tooltip=hg.Tooltip(content=row))
        .to_spec()
    )
    assert spec["marks"][0]["tooltip"] == {"content": content}
    hg_render.svg(spec, buffers)
    # A one-call helper gives content to its mark, and keeps the chart's own options.
    spec, _ = hg.line(
        data, "time", "value", tooltip=hg.Tooltip(content=row, fields=["series"], pin="click")
    ).to_spec()
    assert spec["tooltip"] == {"pin": "click"}
    assert spec["marks"][0]["tooltip"] == {"content": content, "fields": ["series"]}
    # Content comes last, so the options before it keep their places.
    assert hg.Tooltip(axis_labels=False, fields=["series"], pin="click") == hg.Tooltip(
        fields=["series"], pin="click"
    )
    with pytest.raises(ValueError, match=r"^Chart tooltip content: belongs to the marks"):
        hg.Chart(data, tooltip=hg.Tooltip(content=row)).line("time", "value").to_spec()
    with pytest.raises(hg.ChartError, match=r"^line tooltip content\[0\] field: no column 'temp'"):
        hg.Chart(data).line(
            "time", "value", tooltip=hg.Tooltip(content=[hg.LabelPart(field="temp")])
        )
    with pytest.raises(hg.ChartError, match=r"^line tooltip content\[1\] label: no column 'unit'"):
        hg.Chart(data).line(
            "time", "value", tooltip=hg.Tooltip(content=["v", hg.LabelPart(label="unit")])
        )
    with pytest.raises(ValueError, match=r'^line tooltip content\[0\] format: "series" holds'):
        hg.Chart(data).line(
            "time",
            "value",
            tooltip=hg.Tooltip(
                content=[hg.LabelPart(field="series", format=hg.Format(number=".1f"))]
            ),
        )
    with pytest.raises(ValueError, match=r"^LabelPart format: a series' name is written as it is"):
        hg.LabelPart(series=True, format=hg.Format(number=".1f"))
    with pytest.raises(ValueError, match=r"^line tooltip content: expected a list of parts"):
        hg.Chart(data).line("time", "value", tooltip=hg.Tooltip(content="value"))  # type: ignore[arg-type]
    with pytest.raises(ValueError, match=r"^histogram tooltip content: its points summarize rows"):
        hg.histogram(data, "value", tooltip=hg.Tooltip(content=["n"]))
    with pytest.raises(ValueError, match=r"^histplot tooltip content: express charts write"):
        hx.histplot(data, x="value", tooltip=hg.Tooltip(content=["n"]))


@pytest.mark.contract("inspection.content.python")
def test_tooltip_content_decodes_with_its_points():
    from herceg._events import decode_inspection

    point = {"mark": 0, "markId": None, "key": "0:v", "label": "v", "row": 0, "value": 2}
    runs = [{"text": "v", "style": {"fontWeight": 600, "opacity": 0.5}}, {"text": " 2.0"}]
    inspection = decode_inspection(
        {
            "axis": "x",
            "value": 1,
            "time": False,
            "label": "1",
            "points": [{**point, "text": "2", "content": runs}],
        }
    )
    assert inspection is not None
    assert inspection.points[0].content == (
        hg.ContentRun("v", hg.ContentStyle(font_weight=600, opacity=0.5)),
        hg.ContentRun(" 2.0"),
    )
    plain = decode_inspection(
        {"axis": "x", "value": 1, "time": False, "label": "1", "points": [{**point, "text": "2"}]}
    )
    assert plain is not None and plain.points[0].content is None


@pytest.mark.contract("tooltip.heading.python")
def test_tooltip_heading_is_the_charts_false_or_a_marks_parts():
    data = {
        "id": ["C-12", "C-13"],
        "start": [10.0, 30.0],
        "end": [25.0, 45.0],
        "category": ["rates", "fx"],
    }
    parts = [
        hg.LabelPart(field="id", style=hg.TextStyle(font_weight=600)),
        " (",
        {"field": "category"},
        ")",
    ]
    heading = [{"field": "id", "style": {"fontWeight": 600}}, " (", {"field": "category"}, ")"]
    # The chart's False; a mark's parts, beside its content.
    spec, buffers = (
        hg.Chart(data, tooltip=hg.Tooltip(heading=False))
        .point(
            "start",
            "end",
            tooltip=hg.Tooltip(heading=parts, content=[hg.LabelPart(value=True)]),
        )
        .to_spec()
    )
    assert spec["tooltip"] == {"heading": False}
    assert spec["marks"][0]["tooltip"] == {"content": [{"value": True}], "heading": heading}
    # The columns only the parts read travel with the data, as fields' do.
    assert {"id", "category"} <= set(next(iter(spec["data"].values()))["columns"])
    hg_render.svg(spec, buffers)
    # A one-call helper splits one hg.Tooltip: False to the chart, parts to its mark.
    for given, chart, mark in [
        (hg.Tooltip(heading=parts), None, {"heading": heading}),
        (
            hg.Tooltip(heading=parts, content=["v"], pin="click"),
            {"pin": "click"},
            {"content": ["v"], "heading": heading},
        ),
        (hg.Tooltip(heading=False), {"heading": False}, None),
        (
            hg.Tooltip(heading=False, content=["v"]),
            {"heading": False},
            {"content": ["v"]},
        ),
    ]:
        spec, _ = hg.scatter(data, "start", "end", tooltip=given).to_spec()
        assert spec.get("tooltip") == chart
        assert spec["marks"][0].get("tooltip") == mark
    # Express takes False as a chart option.
    spec, _ = hx.lineplot(
        {"x": [1.0, 2.0], "y": [3.0, 4.0]}, x="x", y="y", tooltip=hg.Tooltip(heading=False)
    ).to_spec()
    assert spec["tooltip"] == {"heading": False}


def test_tooltip_heading_refusals_say_whose_it_is():
    data = {"id": ["C-12", "C-13"], "start": [10.0, 30.0], "end": [25.0, 45.0]}
    with pytest.raises(
        ValueError,
        match=r"^Chart tooltip heading: parts belong to the mark whose points they head; give "
        r"them to a mark, as in chart\.line\(\.\.\., tooltip=hg\.Tooltip\(heading=\[\.\.\.\]\)\)$",
    ):
        hg.Chart(data, tooltip=hg.Tooltip(heading=["x"])).point("start", "end").to_spec()
    with pytest.raises(ValueError, match=r"^Chart tooltip heading: expected False \(no heading\)"):
        hg.Chart(data, tooltip=hg.Tooltip(heading=True)).point("start", "end").to_spec()  # type: ignore[arg-type]
    with pytest.raises(
        ValueError,
        match=r"^point tooltip heading: False is the chart's; give it to the chart's tooltip$",
    ):
        hg.Chart(data).point("start", "end", tooltip=hg.Tooltip(heading=False))
    with pytest.raises(ValueError, match=r"^point tooltip heading: expected a list of parts"):
        hg.Chart(data).point("start", "end", tooltip=hg.Tooltip(heading=True))  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match=r"^point tooltip heading\[0\] field: no column 'name'"):
        hg.Chart(data).point(
            "start", "end", tooltip=hg.Tooltip(heading=[hg.LabelPart(field="name")])
        )
    with pytest.raises(
        ValueError, match=r'^point tooltip heading\[0\] format: "id" holds categories'
    ):
        hg.Chart(data).point(
            "start",
            "end",
            tooltip=hg.Tooltip(heading=[hg.LabelPart(field="id", format=hg.Format(number=".1f"))]),
        )
    with pytest.raises(ValueError, match=r"^histogram tooltip heading: its points summarize rows"):
        hg.histogram(data, "start", tooltip=hg.Tooltip(heading=["n"]))
    with pytest.raises(ValueError, match=r"^histplot tooltip heading: express charts write"):
        hx.histplot(data, x="start", tooltip=hg.Tooltip(heading=["n"]))
    # A histogram's chart takes False, as express charts do.
    spec, _ = hg.histogram(data, "start", tooltip=hg.Tooltip(heading=False)).to_spec()
    assert spec["tooltip"] == {"heading": False}


@pytest.mark.contract("inspection.heading.python")
def test_tooltip_heading_decodes_with_its_points():
    from herceg._events import _checked_inspection, decode_inspection

    point = {"mark": 0, "markId": None, "key": "0:v", "label": "v", "row": 0, "value": 2}
    runs = [{"text": "C-12", "style": {"fontWeight": 600}}, {"text": " rates"}]
    inspection = decode_inspection(
        {
            "axis": "x",
            "value": 1,
            "time": False,
            "label": "1",
            "points": [{**point, "text": "2", "heading": runs}],
        }
    )
    assert inspection is not None
    assert inspection.points[0].heading == (
        hg.ContentRun("C-12", hg.ContentStyle(font_weight=600)),
        hg.ContentRun(" rates"),
    )
    assert inspection.points[0].content is None
    plain = decode_inspection(
        {"axis": "x", "value": 1, "time": False, "label": "1", "points": [{**point, "text": "2"}]}
    )
    assert plain is not None and plain.points[0].heading is None
    with pytest.raises(
        hg.ChartError, match=r"points\[0\]\.heading\[0\]: expected text and a style"
    ):
        _checked_inspection(
            {
                "axis": "x",
                "value": 1,
                "time": False,
                "label": "1",
                "points": [{**point, "text": "2", "heading": [{"text": 1}]}],
            }
        )


def test_layout_marks_tooltips_show_more_of_their_items_rows():
    data = {
        "host": ["a", "b", "c"],
        "to": ["b", "c", "d"],
        "p99": [210.0, 304.0, 250.0],
        "requests": [9, 12, 10],
    }
    fields = hg.Tooltip(fields=[hg.TooltipField("requests", label="Requests")])
    marks = {
        "pie": hg.Chart(data).pie("host", "p99", tooltip=fields),
        "funnel": hg.Chart(data).funnel("host", "p99", tooltip=fields),
        "treemap": hg.Chart(data).treemap(["host"], "p99", tooltip=fields),
        "sunburst": hg.Chart(data).sunburst(["host"], "p99", tooltip=fields),
        "sankey": hg.Chart(data).sankey("host", "to", "p99", tooltip=fields),
        "radar": hg.Chart(data).radar("host", "p99", tooltip=fields),
        "gauge": hg.Chart(data).gauge("p99", tooltip=fields),
        # One-call helpers give the fields to their mark, as hg.line does.
        "helper": hg.pie(data, "host", "p99", tooltip=fields),
    }
    for chart in marks.values():
        spec, buffers = chart.to_spec()
        assert spec["marks"][0]["tooltip"] == {
            "fields": [{"field": "requests", "label": "Requests"}]
        }
        assert "requests" in next(iter(spec["data"].values()))["columns"]
        hg_render.svg(spec, buffers)
    with pytest.raises(hg.ChartError, match=r"^treemap tooltip fields\[0\]: no column 'reqs'"):
        hg.Chart(data).treemap(["host"], "p99", tooltip=hg.Tooltip(fields=["reqs"]))


def test_helpers_name_themselves_for_options_they_do_not_take():
    # Python's own error would name Chart.__init__, which helpers pass options to.
    with pytest.raises(TypeError, match=r"^line tittle: no such option; did you mean 'title'\?$"):
        hg.line(DATA, "t", "p50", tittle="Latency")
    with pytest.raises(TypeError, match=r"^line seris: no such option; did you mean 'series'\?$"):
        hg.line(DATA, "t", "p50", seris="host")
    # Other libraries' names point to herceg's.
    with pytest.raises(
        TypeError, match=r"^line c: no such option; did you mean 'color' or 'stroke'\?$"
    ):
        hg.line(DATA, "t", "p50", c="red")
    with pytest.raises(
        TypeError,
        match=(
            r"^bar colour: no such option; "
            r"did you mean 'color' or 'series' or 'stroke' or 'fill'\?$"
        ),
    ):
        hg.bar(DATA, "t", "p50", colour="red")
    with pytest.raises(TypeError, match=r"see help\(herceg.scatter\) for the options it takes$"):
        hg.scatter(DATA, "t", "p50", bogus=1)
    # The helpers keep their signatures for help() and editors.
    assert hg.line.__name__ == "line"
    assert "series" in inspect.signature(hg.line).parameters


def test_helpers_take_axes_as_x_axis_and_y_axis():
    spec, _ = hg.line(
        DATA, "t", "p50", x_axis=hg.AxisOptions(title="time"), y_axis={"title": "ms"}
    ).to_spec()
    assert spec["x"] == {"title": "time"}
    assert spec["y"] == {"title": "ms"}


HELPERS = {
    "line": "line",
    "area": "area",
    "bar": "bar",
    "scatter": "point",
    "heatmap": "heatmap",
    "contour": "contour",
    "histogram": "histogram",
    "pie": "pie",
    "gauge": "gauge",
    "funnel": "funnel",
    "boxplot": "boxplot",
    "violin": "violin",
    "treemap": "treemap",
    "sunburst": "sunburst",
    "radar": "radar",
    "sankey": "sankey",
    "graph": "graph",
    "choropleth": "geoshape",
    "scatter_geo": "geopoint",
    "candlestick": "candlestick",
    "waterfall": "waterfall",
    "scatter_3d": "point_3d",
    "surface": "surface",
}


def _parameters(function):
    """A function's parameters with their resolved annotations and defaults."""
    import inspect

    annotations = inspect.get_annotations(function, eval_str=True)
    return {
        name: (annotations.get(name), parameter.default, parameter.kind)
        for name, parameter in inspect.signature(function).parameters.items()
    }


@pytest.mark.parametrize("helper", HELPERS)
def test_helpers_take_every_keyword_argument_of_their_mark(helper):
    import inspect

    function = _parameters(getattr(hg, helper))
    method = _parameters(getattr(hg.Chart, HELPERS[helper]))
    # The helper's data is the chart's; it takes the rest of the mark's
    # arguments in the mark's order, after those it takes positionally.
    positional = [
        name for name, (_, _, kind) in function.items() if kind != inspect.Parameter.KEYWORD_ONLY
    ]
    keywords = [
        name for name, (_, _, kind) in function.items() if kind == inspect.Parameter.KEYWORD_ONLY
    ]
    # A helper's facet is its chart's (the field splitting panels): its one
    # mark has no other marks' panels to repeat in. Its tooltip is the
    # chart's too, whose fields go to the mark, and its legend (legend=False
    # leaves its one mark's series out as the mark's would).
    skipped = {"self", "data", "facet", "tooltip", "legend", *positional}
    # A helper's width is its chart's, as in other plotting libraries' helpers;
    # bars' thickness (width=hg.Pixels(n)) is Chart.bar's.
    if HELPERS[helper] == "bar":
        skipped.add("width")
    # A heatmap helper's week_start is its chart's, so the calendar's weeks and
    # the axis's week ticks start on the same day.
    if HELPERS[helper] == "heatmap":
        skipped.add("week_start")
    expected = [name for name in method if name not in skipped]
    assert keywords == expected
    for name in keywords:
        assert function[name][:2] == method[name][:2], name
    # What it takes positionally, it takes in every form the mark does.
    for name in positional:
        if name not in ("data", "self") and name in method:
            assert function[name][:2] == method[name][:2], name


@pytest.mark.parametrize("helper", HELPERS)
def test_helpers_pass_every_keyword_argument_to_their_mark(helper, monkeypatch):
    import inspect

    method = getattr(hg.Chart, HELPERS[helper])
    calls = []

    def record(self, *args, **kwargs):
        calls.append(inspect.signature(method).bind(self, *args, **kwargs).arguments)
        return self

    monkeypatch.setattr(hg.Chart, HELPERS[helper], record)
    parameters = list(inspect.signature(getattr(hg, helper)).parameters.values())
    values = {p.name: f"<{p.name}>" for p in parameters[1:] if p.kind != p.VAR_KEYWORD}
    positional = [values[p.name] for p in parameters[1:] if p.kind == p.POSITIONAL_OR_KEYWORD]
    keywords = {p.name: values[p.name] for p in parameters if p.kind == p.KEYWORD_ONLY}
    getattr(hg, helper)(DATA, *positional, **keywords)
    (arguments,) = calls
    del arguments["self"]
    # Without tooltip fields, the mark has no tooltip of its own.
    assert arguments.pop("tooltip", None) is None
    # A choropleth joining values to GeoJSON passes its data to the mark.
    if helper == "choropleth":
        values["data"] = DATA
    assert arguments == values


def test_helpers_pass_mark_keywords_to_the_mark_and_the_rest_to_the_chart():
    spec, _ = hg.line(DATA, "t", "p50", stroke="#ff0000", stroke_width=2, title="Latency").to_spec()
    assert spec["title"] == "Latency"
    assert spec["marks"][0]["stroke"] == "#ff0000"
    assert spec["marks"][0]["strokeWidth"] == 2
    band, _ = hg.area(DATA, "t", y1="p50", y2="p99").to_spec()
    assert band["marks"][0] == {"type": "area", "data": "data", "x": "t", "y1": "p50", "y2": "p99"}
    with pytest.raises(TypeError, match="strok"):
        hg.line(DATA, "t", "p50", strok="red")


def test_none_takes_the_default_of_every_option_at_construction():
    import typing

    hg.Chart(DATA, animation=None, tooltip=None, zoom=None).line(x="t", y="p50").to_spec()
    hg.scatter(DATA, "t", "p50", animation=None)
    # Annotations resolve at runtime, as documentation tools and validators read them.
    assert "options" in typing.get_type_hints(hg.line)
    from herceg.widget import ChartWidget

    assert "options" in typing.get_type_hints(ChartWidget.update)


def test_boxplot_precomputed_statistics_and_notches():
    data = {"group": ["a"], "lo": [0], "q1": [1], "median": [2], "q3": [3], "hi": [4], "n": [100]}
    fields = {"low": "lo", "q1": "q1", "median": "median", "q3": "q3", "high": "hi"}
    for orientation in ({"x": "group"}, {"y": "group"}):
        spec, _ = hg.boxplot(data, **orientation, **fields).to_spec()
        assert spec["marks"] == [{"type": "boxplot", "data": "data", **orientation, **fields}]
        chart = hg.Chart(data).boxplot(**orientation, **fields, count="n", notch=True)
        spec, _ = chart.to_spec()
        assert spec["marks"][0] == {
            "type": "boxplot",
            "data": "data",
            **orientation,
            **fields,
            "count": "n",
            "notch": True,
        }
        assert "<path" in chart.to_svg()
    with pytest.raises(ValueError, match="boxplot: raw x and y values or precomputed statistics"):
        hg.boxplot(data, x="group", y="median", **fields)
    with pytest.raises(ValueError, match="boxplot notch: precomputed boxes need count"):
        hg.boxplot(data, x="group", **fields, notch=True)
    with pytest.raises(
        ValueError, match="boxplot whiskers: low and high already give precomputed boxes"
    ):
        hg.boxplot(data, x="group", **fields, whiskers="range")
    with pytest.raises(
        ValueError, match="boxplot low: precomputed boxes need .*; give low, median, q3, high"
    ):
        hg.boxplot(data, x="group", q1="q1")
    with pytest.raises(ValueError, match="boxplot: precomputed boxes need a category x or y"):
        hg.boxplot(data, **fields)
    with pytest.raises(ValueError, match="boxplot axis: horizontal box plots have no right axis"):
        hg.boxplot(data, y="group", **fields, axis="right")
    with pytest.raises(hg.ChartError, match="boxplot low.*category"):
        hg.boxplot(data, x="group", **{**fields, "low": "group"})
    with pytest.raises(hg.ChartError, match="boxplot count.*category"):
        hg.boxplot(data, x="group", **fields, count="group")


def test_boxplot_outliers_and_boxen_marks_serialize():
    data = {"g": ["a"] * 20, "v": [float(i) for i in range(19)] + [100.0]}
    spec, _ = hg.boxplot(data, x="g", y="v", outliers=False).to_spec()
    assert spec["marks"][0]["outliers"] is False
    fields = {"low": "v", "q1": "v", "median": "v", "q3": "v", "high": "v"}
    with pytest.raises(ValueError, match="boxplot outliers: precomputed boxes have none to draw"):
        hg.boxplot(data, x="g", **fields, outliers=False)
    with pytest.raises(hg.ChartError, match="boxplot outliers: expected True or False"):
        hg.boxplot(data, x="g", y="v", outliers="no")  # type: ignore[arg-type]
    chart = hg.boxen(
        data, "g", "v", depth="proportion", outlier_proportion=0.1, width_method="linear"
    )
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "boxen",
            "data": "data",
            "x": "g",
            "y": "v",
            "depth": "proportion",
            "outlierProportion": 0.1,
            "widthMethod": "linear",
        }
    ]
    assert 'fill-opacity="0.7"' in chart.to_svg()
    assert hg.boxen(data, "g", "v", z_index=2).to_spec()[0]["marks"][0]["zIndex"] == 2
    horizontal = hg.Chart(data).boxen("v", "g", depth=2, trust_alpha=0.1, outliers=False)
    assert horizontal.to_spec()[0]["marks"][0]["outliers"] is False
    for option, value, message in (
        ("depth", 0, "boxen depth: expected"),
        ("depth", "quartiles", "boxen depth: expected"),
        ("outlier_proportion", 1, "boxen outlier_proportion: expected a number between 0 and 1"),
        ("width_method", "square", 'boxen width_method: expected "exponential"'),
    ):
        with pytest.raises(ValueError, match=message):
            hg.boxen(data, "g", "v", **{option: value})
    with pytest.raises(ValueError, match="boxen axis: horizontal boxen plots have no right axis"):
        hg.boxen(data, "v", "g", axis="right")


@pytest.mark.parametrize("whiskers", ["tukey", "range", 0, 1.5, 2])
def test_boxplot_whisker_rules_serialize(whiskers):
    data = {"g": ["a", "a", "a"], "v": [1, 2, 10]}
    spec, _ = hg.boxplot(data, x="g", y="v", whiskers=whiskers).to_spec()
    assert spec["marks"][0]["whiskers"] == whiskers


@pytest.mark.parametrize("whiskers", [-1, float("inf"), float("nan"), True, "other"])
def test_boxplot_rejects_invalid_whisker_rules(whiskers):
    with pytest.raises(
        ValueError, match="boxplot whiskers: expected .* a finite nonnegative IQR multiple"
    ):
        hg.boxplot({"g": ["a"], "v": [1]}, x="g", y="v", whiskers=whiskers)


@pytest.mark.parametrize("whiskers", [np.int64(2), np.float32(0.5), np.float64(1.5)])
def test_boxplot_numpy_whisker_multiples_serialize(whiskers):
    spec, _ = hg.boxplot({"g": ["a"], "v": [1]}, x="g", y="v", whiskers=whiskers).to_spec()
    assert json.loads(json.dumps(spec))["marks"][0]["whiskers"] == float(whiskers)


def test_marks_of_one_column_share_its_values_colors_and_legend_entries():
    summary = {
        "day": ["thu", "thu", "fri", "fri"],
        "sex": ["f", "m", "f", "m"],
        "mean": [2.0, 3.0, 4.0, 5.0],
        "low": [1.0, 2.0, 3.0, 4.0],
        "high": [3.0, 4.0, 5.0, 6.0],
    }
    chart = (
        hg.Chart(summary, width=400, height=240)
        .bar(x="day", y="mean", series="sex")
        .errorbar(x="day", y1="low", y2="high", series="sex", dodge=True)
    )
    spec, _ = chart.to_spec()
    assert spec["marks"][1]["dodge"] is True
    svg = chart.to_svg()
    # One legend entry per sex.
    assert svg.count(">f</text>") == 1 and svg.count(">m</text>") == 1


def test_a_category_color_splits_lines_areas_and_bars_into_series():
    rows = {
        "t": [0.0, 1.0, 0.0, 1.0],
        "v": [1.0, 2.0, 3.0, 4.0],
        "region": ["eu", "eu", "us", "us"],
    }
    for method in ("line", "area", "bar"):
        chart = getattr(hg.Chart(rows, width=400, height=240), method)(x="t", y="v", color="region")
        assert chart.to_spec()[0]["marks"][0]["color"] == "region"
        svg = chart.to_svg()
        assert svg.count(">eu</text>") == 1 and svg.count(">us</text>") == 1, method
    # A color that is no column, or series=False, splits nothing; one line's
    # color changes along it where the column does, as its positions ascend.
    hg.Chart(rows).line(x="t", y="v", color="#c00000").to_svg()
    along = {**rows, "t": [0.0, 1.0, 2.0, 3.0]}
    svg = hg.Chart(along).line(x="t", y="v", color="region", series=False).to_svg()
    assert svg.count('<clipPath id="herceg-cut-') == 2
    with pytest.raises(hg.ChartError, match="whose positions do not ascend"):
        hg.Chart(rows).line(x="t", y="v", color="region", series=False).to_svg()
    each = hg.Chart(rows).bar(x="t", y="v", color="region", series=False).to_spec()
    assert each[0]["marks"][0]["series"] is False


def test_helpers_take_the_series_and_color_their_methods_take():
    for name in dir(hg):
        helper = getattr(hg, name)
        method = getattr(hg.Chart, name, None)
        if not inspect.isfunction(helper) or not callable(method):
            continue
        given = set(inspect.signature(helper).parameters)
        for option in ("series", "color"):
            if option in inspect.signature(method).parameters:
                assert option in given, f"hg.{name} lacks {option}="
    rows = {"day": ["a", "a", "b"], "v": [1.0, 2.0, 3.0], "region": ["eu", "us", "eu"]}
    svg = hg.boxen(rows, x="day", y="v", color="region", width=400, height=240).to_svg()
    assert svg.count(">eu</text>") == 1


def test_error_paths_keep_the_keys_brackets_name():
    assert python_path("marks[1].strokeWidth") == "marks[1].stroke_width"
    assert python_path('scales.color.map["a.b"].fillOpacity') == (
        'scales.color.map["a.b"].fill_opacity'
    )
    rows = {"t": [0, 1], "v": [1.0, 2.0], "region": ["usEast", "eu"]}
    for key in ("usEast", "a:b", "x (read by y"):
        chart = hg.Chart(rows, scales={"color": hg.OrdinalScale(map={key: "nope"})})
        with pytest.raises(hg.ChartError) as raised:
            chart.line(x="t", y="v", color="region").to_svg()
        assert raised.value.path == f"scales.color.map[{json.dumps(key)}]"
    for name in ("regions:v1", "a.b"):
        chart = hg.Chart(rows, scales={name: hg.OrdinalScale(map={"eu": "nope"})})
        with pytest.raises(hg.ChartError) as raised:
            chart.line(
                x="t",
                y="v",
                series="region",
                encode={"color": hg.Channel(field="region", scale=name)},
            ).to_svg()
        assert raised.value.path == f'scales[{json.dumps(name)}].map["eu"]'


def test_panels_that_do_not_fit_fail_as_a_layout():
    rows = {"t": [0, 1], "v": [1.0, 2.0]}
    chart = hg.Chart(rows, width=50, height=50, panels=["a", "b"])
    chart.line(x="t", y="v", panel="a").line(x="t", y="v", panel="b")
    with pytest.raises(hg.ChartError, match="layout: needs at least .* px of height") as raised:
        chart.to_svg()
    assert (raised.value.code, raised.value.phase) == ("layout-failed", "layout")


def test_a_column_of_an_empty_name_splits_series():
    rows = {"t": [0, 1, 0, 1], "v": [1.0, 2.0, 3.0, 4.0], "": ["a", "a", "b", "b"]}
    for method in ("line", "area", "bar", "point"):
        chart = getattr(hg.Chart(rows, width=400, height=240), method)(x="t", y="v", series="")
        svg = chart.to_svg()
        assert svg.count(">a</text>") == 1 and svg.count(">b</text>") == 1, method


def test_every_family_takes_a_category_color_as_its_series():
    rows = {
        "day": ["a", "a", "b", "b"],
        "v": [1.0, 2.0, 3.0, 4.0],
        "lo": [0.0, 1.0, 2.0, 3.0],
        "region": ["eu", "us", "eu", "us"],
        "n": [1.0, 2.0, 3.0, 4.0],
    }
    made = [
        lambda c: c.point(x="v", y="n", color="region"),
        lambda c: c.histogram("v", color="region"),
        lambda c: c.boxplot(x="day", y="v", color="region"),
        lambda c: c.boxen(x="day", y="v", color="region"),
        lambda c: c.violin(x="day", y="v", color="region"),
        lambda c: c.errorbar(x="day", y1="lo", y2="v", color="region"),
        lambda c: c.rug("v", color="region"),
    ]
    for make in made:
        svg = make(hg.Chart(rows, width=400, height=240)).to_svg()
        assert svg.count(">eu</text>") == 1 and svg.count(">us</text>") == 1
    # A color that is a color paints the mark; a column of numbers, or another
    # series column, is refused.
    assert 'fill="#c00000"' in hg.Chart(rows).histogram("v", color="#c00000").to_svg()
    with pytest.raises(hg.ChartError, match="histogram color: column 'n' holds number values"):
        hg.Chart(rows).histogram("v", color="n")
    with pytest.raises(hg.ChartError, match="boxplot color: colors the series, so it names"):
        hg.Chart(rows).boxplot(x="day", y="v", color="region", series="day")
    # Points colored row by row keep one series with series=False; map and 3D
    # points color by their series alone, and lines by categories alone.
    each = hg.Chart(rows).point(x="v", y="n", color="region", series=False).to_spec()
    assert each[0]["marks"][0]["series"] is False
    with pytest.raises(hg.ChartError, match="geopoint color: 'region' holds categories"):
        hg.Chart(rows).geopoint("v", "n", color="region", series=False)
    with pytest.raises(hg.ChartError, match="line color: column 'n' holds number values"):
        hg.Chart(rows).line(x="v", y="n", color="n")
    # A style map gives each series one look.
    by = hg.MarkStyle(by=hg.StyleMap(field="region", map={"eu": hg.SeriesStyle(dash="--")}))
    with pytest.raises(hg.ChartError, match="line style.by.field: column 'region' changes within"):
        hg.Chart({**rows, "s": ["p"] * 4}).line(x="v", y="n", series="s", style=by)


def test_chart_errors_say_what_and_where_as_the_engine_does():
    with pytest.raises(hg.ChartError) as raised:
        hg.Chart(DATA).point(x="t", y="p50").line(x="t", y="p90")
    assert isinstance(raised.value, ValueError)
    assert raised.value.info() == {
        "code": "unknown-field",
        "message": "line y: no column 'p90'; the data has 't', 'p50', 'p99', 'host', 'unused'",
        "phase": "validate",
        "path": "marks[1].y",
        "mark": 1,
    }
    # The engine's errors take Python's spelling of options, not of names.
    engine = hg.ChartError.from_info(
        {
            "code": "invalid-option",
            "message": "m",
            "phase": "render",
            "path": "marks[0].strokeWidth",
        }
    )
    assert (engine.code, engine.path, engine.phase) == (
        "invalid-option",
        "marks[0].stroke_width",
        "render",
    )
    named = hg.ChartError.from_info(
        {
            "code": "invalid-option",
            "message": "m",
            "phase": "validate",
            "path": "scales.myScale.domain",
        }
    )
    assert named.path == "scales.myScale.domain"
    # What only the engine can check (rows made in it) is raised as it draws.
    made = hg.derive({"t": [0.0, 1.0], "v": [1.0, 2.0], "kind": ["a", "b"]}).sort("t")
    by = hg.MarkStyle(by=hg.StyleMap(field="kind", map={"a": hg.SeriesStyle(dash="--")}))
    with pytest.raises(hg.ChartError, match="changes within the line") as drawn:
        hg.Chart(made).line(x="t", y="v", series=False, style=by).to_svg()
    assert (drawn.value.code, drawn.value.path) == ("series-varies", "marks[0].style.by.field")


def test_points_dodge_and_jitter_in_category_bands():
    rows = {"day": ["thu", "thu", "fri"], "sex": ["f", "m", "f"], "tip": [1.0, 2.0, 3.0]}
    spec, _ = hg.scatter(rows, x="day", y="tip", series="sex", dodge=True, jitter=0.4).to_spec()
    assert spec["marks"][0]["dodge"] is True
    assert spec["marks"][0]["jitter"] == {"width": 0.4}
    seeded = hg.Chart(rows).point(x="day", y="tip", jitter=hg.Jitter(width=0.2, seed=7))
    assert seeded.to_spec()[0]["marks"][0]["jitter"] == {"width": 0.2, "seed": 7}
    assert "<circle" in seeded.to_svg() or "<path" in seeded.to_svg()
    with pytest.raises(ValueError, match="point dodge: places series side by side; give series"):
        hg.scatter(rows, x="day", y="tip", dodge=True)
    with pytest.raises(ValueError, match="point jitter: needs exactly one category column"):
        hg.scatter(rows, x="tip", y="tip", jitter=0.2)
    with pytest.raises(
        ValueError, match="Jitter width: expected a number from 0 to 1; received 1.5"
    ):
        hg.scatter(rows, x="day", y="tip", jitter=1.5)
    with pytest.raises(ValueError, match="Jitter seed: expected a whole number; received 1.5"):
        hg.scatter(rows, x="day", y="tip", jitter=hg.Jitter(seed=1.5))  # type: ignore[arg-type]
    with pytest.raises(
        ValueError, match="errorbar dodge: needs a category x; column 'tip' holds number values"
    ):
        hg.Chart(rows).errorbar(x="tip", y1="tip", y2="tip", series="sex", dodge=True)


@pytest.mark.contract("bar.dodge.python")
def test_marks_share_a_category_band_and_dodge_round_trips():
    # Two bar marks on one band, the second on the right axis, stand side by side.
    one = {"x": ["A"], "v": [10.0]}
    novi = hg.Chart(width=480, height=300).bar(x="x", y="v", data=one)
    novi = novi.bar(x="x", y="v", data={"x": ["A"], "v": [20.0]}, axis="right")
    paths = re.findall(r'<path d="M([\d.]+) [^"]*" fill="(#[0-9a-f]{6})"', novi.to_svg())
    lefts = {color: float(x) for x, color in paths}
    assert len(lefts) == 2 and abs(lefts["#3266d6"] - lefts["#ec6a2c"]) > 50
    # Groups and overlays travel in the spec as written.
    rows = {"month": ["Jan", "Feb"], "target": [4.0, 6.0], "actual": [3.0, 5.0], "lo": [2.0, 4.0]}
    chart = (
        hg.Chart(rows)
        .bar(x="month", y="target", dodge={"group": "sales"})
        .bar(x="month", y="actual", dodge={"group": "sales"})
        .bar(x="month", y="lo", dodge=False)
        .errorbar(x="month", y1="lo", y2="actual", dodge={"group": "sales"})
        .boxplot(x="month", y="actual", dodge={"group": "sales"})
    )
    spec, _ = chart.to_spec()
    assert [mark.get("dodge") for mark in spec["marks"]] == [
        {"group": "sales"},
        {"group": "sales"},
        False,
        {"group": "sales"},
        {"group": "sales"},
    ]
    assert json.loads(json.dumps(spec))["marks"][0]["dodge"] == {"group": "sales"}
    assert "<path" in chart.to_svg()
    # A line of several columns splits them apart as a bar of those columns does.
    wide = hg.Chart(rows).bar(x="month", y=["target", "actual"])
    wide = wide.line(x="month", y=["target", "actual"], dodge=True)
    assert wide.to_spec()[0]["marks"][1]["dodge"] is True
    with pytest.raises(ValueError, match="line dodge: places series side by side; give series"):
        hg.Chart(rows).line(x="month", y="target", dodge=True)
    with pytest.raises(
        ValueError, match=r'bar dodge\["group"\]: expected a name, such as "sales"; received ""'
    ):
        hg.Chart(rows).bar(x="month", y="target", dodge={"group": ""})
    with pytest.raises(ValueError, match=r'bar dodge: takes "group" alone; drop "by"'):
        hg.Chart(rows).bar(x="month", y="target", dodge={"group": "a", "by": "b"})  # type: ignore[typeddict-unknown-key]
    with pytest.raises(
        ValueError, match=r'point dodge: expected True, False, or \{"group": name\}; received "a"'
    ):
        hg.Chart(rows).point(x="month", y="target", dodge="a")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="bar dodge: stacked bars pile up in one slot"):
        hg.Chart(rows).bar(x="month", y="target", stack=True, dodge=True)
    stacked = hg.Chart(rows).bar(x="month", y="target", stack=True, dodge={"group": "a"})
    assert stacked.to_spec()[0]["marks"][0]["dodge"] == {"group": "a"}


def test_bar_marks_share_time_positions_where_they_ask():
    # Novi's two numbers a month, on two y axes, stand side by side.
    months = [dt.datetime(2026, 1, 1), dt.datetime(2026, 2, 1)]
    chart = hg.Chart(width=480, height=300).bar(
        x="x", y="a", data={"x": months, "a": [10.0, 20.0]}, dodge=True
    )
    chart = chart.bar(x="x", y="b", data={"x": months, "b": [30.0, 40.0]}, axis="right", dodge=True)
    paths = re.findall(r'<path d="M([\d.]+) [^"]*" fill="(#[0-9a-f]{6})"', chart.to_svg())
    lefts = {color: float(x) for x, color in paths}
    assert len(lefts) == 2 and lefts["#ec6a2c"] > lefts["#3266d6"]
    # Stacks share them too; on a category axis a stack fills its slot.
    rows = {"t": [1.0, 2.0], "a": [3.0, 5.0], "b": [2.0, 4.0], "lo": [1.0, 1.0]}
    shared = hg.Chart(rows).bar(x="t", y=["a", "b"], stack=True, dodge=True)
    shared = shared.bar(x="t", y="lo", dodge={"group": "lows"})
    assert [m["dodge"] for m in shared.to_spec()[0]["marks"]] == [True, {"group": "lows"}]
    # Bars share positions placed alike, at the width the shares split.
    with pytest.raises(
        hg.ChartError, match="bar dodge: bars sharing positions take their share of its width"
    ):
        hg.Chart(rows).bar(x="t", y="a", dodge=True, width=hg.Pixels(4))
    with pytest.raises(
        hg.ChartError, match="bar dodge: bars placed in the frame's pixels share no axis"
    ):
        hg.Chart(rows).bar(x=hg.Pixels(field="t"), y="a", dodge=True)
    with pytest.raises(
        hg.ChartError,
        match=r'bar dodge\["group"\]: bars moved off their positions share no column; '
        "drop the offset, or dodge",
    ):
        hg.Chart(rows).bar(x=hg.DataPosition(field="t", offset=2), y="a", dodge={"group": "a"})
    # Without asking, a width and an offset stay as they were.
    hg.Chart(rows).bar(x=hg.DataPosition(field="t", offset=2), y="a", width=hg.Pixels(4))


def test_rug_has_one_axis_and_styles_per_observation():
    spec, _ = (
        hg.Chart(DATA)
        .rug("t", series="host", length=12, side="top", stroke="red", stroke_width=2, id="events")
        .to_spec()
    )
    assert spec["marks"][0] == {
        "type": "rug",
        "x": "t",
        "series": "host",
        "length": 12,
        "side": "top",
        "stroke": "red",
        "strokeWidth": 2,
        "id": "events",
        "data": "data",
    }
    yspec, _ = hg.Chart(DATA).rug(y="p50", side="right", label="Latency").to_spec()
    assert yspec["marks"][0]["y"] == "p50"
    assert "x" not in yspec["marks"][0]
    assert yspec["marks"][0]["label"] == "Latency"
    assert not hasattr(hg, "rug")
    svg = hg.Chart(DATA, width=300, height=150).rug("t", stroke="#123456").to_svg()
    assert 'stroke="#123456"' in svg
    assert 'stroke-width="1"' in svg


@pytest.mark.parametrize(
    "options",
    [
        {},
        {"x": "t", "y": "p50"},
        {"x": "host"},
        {"x": "missing"},
        {"y": "p50", "axis": "right"},
        {"x": "t", "side": "left"},
        {"y": "p50", "side": "top"},
        {"x": "t", "length": 0},
        {"x": "t", "length": -1},
        {"x": "t", "length": float("inf")},
        {"x": "t", "length": float("nan")},
        {"x": "t", "stroke_width": -1},
        {"x": "t", "stroke_width": float("inf")},
        {"x": "t", "series": "p50"},
    ],
)
def test_rug_refuses_invalid_columns_and_options(options):
    with pytest.raises((ValueError, TypeError, KeyError)):
        hg.Chart(DATA).rug(**options)


def test_rug_uses_other_tables_facets_and_subplots():
    spec, _ = hg.Chart(DATA).rug(y="v", data={"v": [3, 1, 2]}).to_spec()
    assert spec["marks"][0]["data"] == "data2"
    facets, _ = hg.Chart(DATA, facet="host").rug("t", facet="repeat").to_spec()
    assert facets["marks"][0]["facet"] == "repeat"
    subplots, _ = hg.Chart(DATA, panels=[hg.Panel("main")]).rug("t", panel="main").to_spec()
    assert subplots["marks"][0]["panel"] == "main"


def test_rug_numeric_styles_are_serializable():
    chart = hg.Chart(DATA).rug("t", length=np.float32(8), stroke_width=np.int64(2))
    spec, _ = chart.to_spec()
    assert spec["marks"][0]["length"] == 8
    assert spec["marks"][0]["strokeWidth"] == 2
    assert json.dumps(spec)


@pytest.mark.parametrize("inner", [None, "box", "quartiles", "none"])
@pytest.mark.parametrize("split", [None, False, True])
def test_violin_options_serialize(inner, split):
    data = {
        "g": ["a", "a", "a", "a"],
        "s": ["first", "first", "second", "second"],
        "v": [1, 3, 2, 4],
    }
    spec, _ = hg.violin(data, x="g", y="v", series="s", split=split, inner=inner).to_spec()
    mark = spec["marks"][0]
    assert mark.get("split") is split
    assert mark.get("inner") == inner
    assert ("split" in mark) is (split is not None)
    assert ("inner" in mark) is (inner is not None)
    method_spec, _ = hg.Chart(data).violin("g", "v", series="s", split=split, inner=inner).to_spec()
    assert method_spec == spec


def test_violin_option_errors():
    data = {"g": ["a", "a"], "v": [1, 2]}
    with pytest.raises(
        ValueError, match="violin split: halves each category between two series; give series"
    ):
        hg.violin(data, "g", "v", split=True)
    for split in (1, "true"):
        with pytest.raises(hg.ChartError, match="violin split: expected True or False"):
            hg.Chart(data).violin("g", "v", split=split)
    for inner in ("points", False, 1):
        with pytest.raises(
            ValueError, match='violin inner: expected "box", "quartiles", or "none"'
        ):
            hg.violin(data, "g", "v", inner=inner)
    many = {"g": ["a", "b", "c"], "s": ["first", "second", "third"], "v": [1, 2, 3]}
    with pytest.raises(ValueError, match='series field "s" has 3 values'):
        hg.violin(many, "g", "v", series="s", split=True).to_svg()


@pytest.mark.parametrize("horizontal", [False, True])
@pytest.mark.parametrize("inner", ["box", "quartiles", "none"])
def test_split_violin_exports_and_facets(horizontal, inner):
    data = {
        "g": ["a", "a", "a", "a", "b", "b"],
        "p": ["P", "P", "P", "P", "Q", "Q"],
        "s": ["first", "first", "second", "second", "second", "second"],
        "v": [1, 3, 2, 4, 5, 7],
    }
    chart = hg.Chart(
        data, facet="p", **{"y" if horizontal else "x": hg.AxisOptions(scope="panel")}
    ).violin(
        "v" if horizontal else "g", "g" if horizontal else "v", series="s", split=True, inner=inner
    )
    svg = chart.to_svg()
    assert 'fill-opacity="0.25"' in svg
    assert ('stroke-dasharray="4 3"' in svg) is (inner == "quartiles")
    assert ">first</text>" in svg
    assert ">second</text>" in svg
    assert chart.to_pdf().startswith(b"%PDF-")


MONTHLY = {
    "month": ["Jan", "Feb", "Mar", "Jan", "Feb", "Mar"],
    "sales": [1.0, 2.0, 3.0, 10.0, 20.0, 30.0],
    "region": ["N", "N", "N", "S", "S", "S"],
}
PROFILE = {
    "depth": [0.0, 10.0, 20.0],
    "temperature": [20.0, 15.0, 8.0],
    "salinity": [35.0, 35.2, 35.4],
}


def test_lines_and_areas_over_categories_and_along_y_serialize_and_draw():
    over = (
        hg.Chart(MONTHLY)
        .bar("month", "sales", series="region")
        .line("month", "sales", series="region", dodge=True)
    )
    marks = over.to_spec()[0]["marks"]
    assert marks[1] == {
        "type": "line",
        "data": "data",
        "x": "month",
        "y": "sales",
        "series": "region",
        "dodge": True,
    }
    assert "<path" in over.to_svg()
    along = hg.line(PROFILE, ["temperature", "salinity"], "depth", orient="y")
    assert along.to_spec()[0]["marks"][0]["x"] == ["temperature", "salinity"]
    assert along.to_spec()[0]["marks"][0]["orient"] == "y"
    assert "<path" in along.to_svg()
    band = hg.Chart(PROFILE).area(y="depth", x1="temperature", x2="salinity")
    assert band.to_spec()[0]["marks"][0] == {
        "type": "area",
        "data": "data",
        "y": "depth",
        "x1": "temperature",
        "x2": "salinity",
    }
    filled = hg.area(PROFILE, "temperature", "depth", orient="y")
    assert "<path" in filled.to_svg() and "<path" in band.to_svg()
    # A category y lays a line along y without orient.
    assert hg.line(MONTHLY, "sales", "month").to_spec()[0]["marks"][0].get("orient") is None


@pytest.mark.parametrize(
    ("make", "message"),
    [
        (
            lambda c: c.line("month", "sales", dodge=True),
            "line dodge: places series side by side; give series",
        ),
        (
            lambda c: c.line("sales", "sales", series="region", dodge=True),
            "line dodge: places series side by side in the bands of a category x",
        ),
        (lambda c: c.line(["sales", "sales"], "sales"), 'give orient="y", or one x column'),
        (lambda c: c.line("sales", "month", orient="z"), 'line orient: expected "x" or "y"'),
        (lambda c: c.area(y="month", x1="sales"), "area x2: a band needs both x1 and x2"),
        (
            lambda c: c.area("sales", "month", x1="sales", x2="sales"),
            "area x: x, or x1 and x2, not both",
        ),
        (
            lambda c: c.area(y="month", x1="sales", x2="sales", orient="x"),
            "area orient: a band between x1 and x2 runs along y",
        ),
        (
            lambda c: c.area("month", "sales", series="region", stack=True, dodge=True),
            "area dodge: a stack's layers stand on each other",
        ),
        (
            lambda c: c.line("sales", "month", axis="right"),
            'line axis: lines along y use the left axis, as horizontal bars do; drop axis="right"',
        ),
        (
            lambda c: c.area(y="month", x1="sales", x2="sales", axis="right"),
            "area axis: areas along y use the left axis",
        ),
    ],
)
def test_line_and_area_orientation_errors(make, message):
    with pytest.raises((ValueError, TypeError), match=message):
        make(hg.Chart(MONTHLY))


def test_points_swarm_and_refuse_jitter_with_it():
    chart = hg.scatter(MONTHLY, "month", "sales", swarm=True)
    assert chart.to_spec()[0]["marks"][0]["swarm"] is True
    assert "<circle" in chart.to_svg() or "<path" in chart.to_svg()
    with pytest.raises(ValueError, match="point swarm: places points itself; drop jitter or swarm"):
        hg.Chart(MONTHLY).point("month", "sales", swarm=True, jitter=0.5)
    with pytest.raises(ValueError, match="point swarm: needs exactly one category column"):
        hg.Chart(MONTHLY).point("sales", "sales", swarm=True)


@pytest.mark.parametrize("stack", ["fill", "center", "wiggle"])
@pytest.mark.parametrize("horizontal", [False, True])
def test_area_stack_offsets(stack, horizontal):
    data = {"t": [0, 1, 2], "a": [2, 4, 0], "b": [6, 4, 0]}
    xy = {"y": "t", "x": ["a", "b"], "orient": "y"} if horizontal else {"x": "t", "y": ["a", "b"]}
    for chart in [hg.area(data, **xy, stack=stack), hg.Chart(data).area(**xy, stack=stack)]:
        assert chart.to_spec()[0]["marks"][0]["stack"] == stack
        svg = chart.to_svg()
        assert 'fill-opacity="0.85"' in svg
        assert "NaN" not in svg
    inside_out = hg.area(data, **xy, stack=hg.Stack(offset=stack, order="inside-out"))
    assert inside_out.to_spec()[0]["marks"][0]["stack"] == {"offset": stack, "order": "inside-out"}
    assert "<path" in inside_out.to_svg()


@pytest.mark.parametrize("horizontal", [False, True])
def test_bar_fill_stack(horizontal):
    data = {"band": ["N", "S"], "a": [2, 4], "b": [6, 4]}
    xy = {"y": "band", "x": ["a", "b"]} if horizontal else {"x": "band", "y": ["a", "b"]}
    chart = hg.bar(data, **xy, stack="fill", labels=hg.BarLabels(format={"style": "percent"}))
    assert chart.to_spec()[0]["marks"][0]["stack"] == "fill"
    assert ">25%</text>" in chart.to_svg()
    with pytest.raises(ValueError, match="bar stack:.*;.*use an area"):
        hg.bar(data, **xy, stack="center")


@pytest.mark.parametrize("stack", ["fill", "center", "wiggle"])
def test_nonnegative_stack_validation_and_gaps(stack):
    signed = {"t": [0, 1], "v": [1, -2], "series": ["a", "b"]}
    with pytest.raises(
        ValueError, match="area stack: column 'v' has negative values.*; use stack=True"
    ):
        hg.area(signed, x="t", y="v", stack=stack)
    assert hg.area(signed, x="t", y="v", stack=True).to_spec()[0]["marks"][0]["stack"] is True
    data = {"t": [0, 1, 2], "v": [2, np.nan, 4], "series": ["a", "a", "b"]}
    chart = hg.area(
        data, x="t", y="v", series="series", stack=hg.Stack(offset=stack, gaps="interpolate")
    )
    assert chart.to_spec()[0]["marks"][0]["stack"] == {"offset": stack, "gaps": "interpolate"}
    assert "NaN" not in chart.to_svg()
    with pytest.raises(ValueError, match="Stack order: inside-out orders nonnegative stacks"):
        hg.area(data, x="t", y="v", stack={"order": "inside-out"})


@pytest.mark.parametrize(
    ("halo", "spec"),
    [
        (False, False),
        ("auto", "auto"),
        (hg.Halo(color="#fafafa", width=4), {"color": "#fafafa", "width": 4}),
        ({"color": "#000", "opacity": 0.5}, {"color": "#000", "opacity": 0.5}),
    ],
)
def test_halo_option_is_shared_by_all_text_drawing_marks(halo, spec):
    values = {"category": ["A", "B", "C"], "value": [10, 20, 30]}
    links = {"source": ["A", "B"], "target": ["B", "C"], "value": [10, 5]}
    charts = [
        hg.Chart().text(x=1, y=1, label="note", halo=halo),
        hg.Chart().region(x1=0, x2=2, label="note", halo=halo),
        hg.bar(values, x="category", y="value", labels=True, halo=halo),
        hg.funnel(values, category="category", value="value", halo=halo),
        hg.radar(values, category="category", value="value", halo=halo),
        hg.sankey(links, source="source", target="target", value="value", halo=halo),
        hg.graph(links, source="source", target="target", halo=halo),
    ]
    for chart in charts:
        mark = chart.to_spec()[0]["marks"][0]
        assert mark["halo"] == spec
        assert "<svg" in chart.to_svg()
    chart = hg.line(DATA, x="t", y="p50", navigator=hg.Navigator(halo=halo))
    assert chart.to_spec()[0]["navigator"] == {"halo": spec}


def test_halo_rejects_other_values_with_python_option_names():
    with pytest.raises(ValueError, match='text halo: expected "auto", False, or an hg.Halo'):
        hg.Chart().text(x=1, y=1, label="note", halo="no")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="received True"):
        hg.Chart().text(x=1, y=1, label="note", halo=True)  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match="Navigator halo: expected an hg.Halo"):
        hg.line(DATA, x="t", y="p50", navigator=hg.Navigator(halo=0))  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="Halo width: expected a number of at least 0"):
        hg.Halo(color="#fff", width=-1)


def test_text_surface_halo_and_opt_out_in_static_exports():
    for halo in ("auto", False):
        chart = hg.Chart(width=300, height=150).text(
            x=1, y=1, label=hg.Label(text="note", style={"color": "#e06600"}), halo=halo
        )
        svg = chart.to_svg()
        assert ('stroke="#ffffff" stroke-opacity="1"' in svg) is (halo == "auto")
        assert chart.to_pdf().startswith(b"%PDF")
    wide = hg.Chart(width=300, height=150).text(
        x=1, y=1, label="note", halo=hg.Halo(color="#123456", width=5, opacity=0.5)
    )
    assert 'stroke="#123456" stroke-opacity="0.5" stroke-width="5"' in wide.to_svg()


def test_static_isolated_rows_have_round_dots():
    chart = hg.line({"x": [0, 1, 2, 3, 4], "y": [1, np.nan, 3, np.nan, 5]}, x="x", y="y")
    svg = chart.to_svg()
    assert len(re.findall(r"M[\d.-]+ [\d.-]+l0\.02 0", svg)) == 3
    assert 'stroke-linecap="round"' in svg


def test_style_builders_check_their_values_in_python_names():
    cases = [
        (lambda: hg.TextStyle(opacity=2), "TextStyle opacity: expected a number from 0 to 1"),
        (lambda: hg.Halo(color="#fff", opacity=2), "Halo opacity: expected a number from 0 to 1"),
        (lambda: hg.PlotStyle(stroke_width=-1), "PlotStyle stroke_width: expected a number"),
        (lambda: hg.LineStyle(stroke_width=0), "LineStyle stroke_width: expected a positive"),
        (lambda: hg.TextStyle(color=3), "TextStyle color: expected a CSS color"),
        (lambda: hg.TextBox(fill="#fff", radius=-2), "TextBox radius: expected a number"),
        (lambda: hg.StrokeStyle(dash=[2, -1]), r"StrokeStyle dash\[1\]: expected a number"),
        (
            lambda: hg.Title("T", place=hg.Place(side="top", offset=20)),
            "Title place: a title takes only side",
        ),
    ]
    for make, message in cases:
        with pytest.raises((ValueError, TypeError), match=message):
            make()


@pytest.mark.contract("tooltip.total.python")
def test_tooltip_total_is_a_series_marks_row():
    data = {
        "day": np.array(["2026-01-05", "2026-01-05", "2026-01-06"], dtype="datetime64[ms]"),
        "region": ["north", "south", "north"],
        "revenue": [100.0, 80.0, 120.0],
        "low": [90.0, 70.0, 110.0],
    }
    total = hg.TooltipTotal(label="All regions", format=hg.Format(number=",.0f"))
    for chart, spec in [
        (
            hg.Chart(data).line("day", "revenue", series="region", tooltip=hg.Tooltip(total=True)),
            True,
        ),
        (
            hg.Chart(data).area(
                "day", "revenue", series="region", stack=True, tooltip=hg.Tooltip(total=total)
            ),
            {"label": "All regions", "format": {"number": ",.0f"}},
        ),
        (
            hg.Chart(data).bar("region", "revenue", tooltip=hg.Tooltip(total=hg.TooltipTotal())),
            True,
        ),
        (hg.Chart(data).point("day", "revenue", tooltip=hg.Tooltip(total=True)), True),
        # A one-call helper gives it to its one mark.
        (hg.line(data, "day", "revenue", series="region", tooltip=hg.Tooltip(total=True)), True),
    ]:
        drawn, buffers = chart.to_spec()
        assert drawn["marks"][0]["tooltip"] == {"total": spec}
        hg_render.svg(drawn, buffers)
    refused = [
        (
            lambda: hg.Chart(data).point("revenue", "region", tooltip=hg.Tooltip(total=True)),
            "point tooltip total: y 'region' is a category column, whose points have no sum; "
            "drop total",
            "marks[0].tooltip.total",
        ),
        (
            lambda: hg.Chart(data).line("revenue", "day", tooltip=hg.Tooltip(total=True)),
            "line tooltip total: y 'day' is a time column, whose points have no sum; drop total",
            "marks[0].tooltip.total",
        ),
        (
            lambda: hg.Chart(data).area(
                "day", y1="low", y2="revenue", tooltip=hg.Tooltip(total=True)
            ),
            "area tooltip total: a band's points are ranges, which have no total; drop total",
            "marks[0].tooltip.total",
        ),
        (
            lambda: hg.Chart(data).pie(
                category="region", value="revenue", tooltip=hg.Tooltip(total=True)
            ),
            "pie tooltip total: only lines, filled areas, bars, and points total their points; "
            "drop total",
            "marks[0].tooltip.total",
        ),
        (
            lambda: hg.Chart(data).line("day", "revenue", tooltip=hg.Tooltip(total=False)),  # type: ignore[arg-type]
            "line tooltip total: expected True or an hg.TooltipTotal; received False",
            "marks[0].tooltip.total",
        ),
        (
            lambda: hg.Chart(data, tooltip=hg.Tooltip(total=True)).line("day", "revenue"),
            "Chart tooltip total: belongs to the marks whose points it sums; give it to a mark, "
            "as in chart.line(..., tooltip=hg.Tooltip(total=True))",
            "tooltip.total",
        ),
        (
            lambda: hg.histogram(data, "revenue", tooltip=hg.Tooltip(total=True)),
            "histogram tooltip total: its points summarize rows, and its tooltips write each "
            "summary as it is; drop total",
            None,
        ),
    ]
    for make, message, path in refused:
        with pytest.raises(hg.ChartError) as error:
            make().to_spec()
        assert str(error.value) == message
        if path is not None:
            assert error.value.path == path
    for format in (hg.Format(time="%H"), {"dateStyle": "short"}):
        with pytest.raises(
            hg.ChartError,
            match=r"^TooltipTotal format: totals are numbers; give a number format$",
        ):
            hg.TooltipTotal(format=format)
    with pytest.raises(hg.ChartError, match=r"^TooltipTotal label: expected text; received 3$"):
        hg.TooltipTotal(label=3)  # type: ignore[arg-type]


@pytest.mark.contract("tooltip.path.python")
def test_tooltip_path_is_a_part_of_trees_tooltips():
    data = {
        "region": ["Europe", "Europe", "Asia"],
        "country": ["France", "Spain", "Japan"],
        "v": [1.0, 2.0, 3.0],
    }
    parts = ["all/", hg.LabelPart(path=True, separator="/"), {"path": True}]
    for mark in ("sunburst", "treemap"):
        drawn, buffers = getattr(hg.Chart(data), mark)(
            path=["region", "country"],
            value="v",
            tooltip=hg.Tooltip(content=parts, heading=[hg.LabelPart(path=True)]),
        ).to_spec()
        assert drawn["marks"][0]["tooltip"] == {
            "content": ["all/", {"path": True, "separator": "/"}, {"path": True}],
            "heading": [{"path": True}],
        }
        hg_render.svg(drawn, buffers)
    refused = [
        (
            lambda: hg.Chart(data).line(
                "region", "v", tooltip=hg.Tooltip(content=[hg.LabelPart(path=True)])
            ),
            "line tooltip content[0] path: only treemaps' and sunbursts' nodes have levels; give "
            "hg.LabelPart(series=True) or (field=...)",
        ),
        (
            lambda: hg.Chart(data).pie(
                category="region", value="v", tooltip=hg.Tooltip(heading=["x", {"path": True}])
            ),
            "pie tooltip heading[1] path: only treemaps' and sunbursts' nodes have levels; give "
            "hg.LabelPart(series=True) or (field=...)",
        ),
        (
            lambda: hg.LabelPart(path=True, separator=1),  # type: ignore[arg-type]
            "LabelPart separator: expected a string; received 1",
        ),
        (
            lambda: hg.LabelPart(field="region", separator="/"),
            "LabelPart separator: joins a path's levels; give path=True, or drop separator",
        ),
        (
            lambda: hg.LabelPart(path=True, format=hg.Format(number=".1f")),
            "LabelPart format: a path's levels are written as their columns' displays write "
            "them; drop format",
        ),
        (
            lambda: hg.LabelPart(path=True, field="region"),
            "LabelPart path: names a node's levels alone; drop field",
        ),
        (lambda: hg.LabelPart(path=1), "LabelPart path: expected True; received 1"),  # type: ignore[arg-type]
        # Names, labels, and links take no levels either.
        (
            lambda: hg.Chart(data).line("region", "v", label=[hg.LabelPart(path=True)]),
            "line label[0] path: only treemaps' and sunbursts' nodes have levels; use "
            "hg.LabelPart(series=True), (field=...), or (label=...)",
        ),
        (
            lambda: hg.Chart(data).text(
                "region", "v", label=hg.Label(content=[hg.LabelPart(path=True)])
            ),
            "Label content[0] path: only treemaps' and sunbursts' nodes have levels; give "
            "hg.LabelPart(series=True) or (field=...)",
        ),
        (
            lambda: hg.Link(url=["#", hg.LabelPart(path=True)]),
            "Link url[1]: a link's part is text, a column (field=), or the value (value=True); "
            "give one of them",
        ),
    ]
    for make, message in refused:
        with pytest.raises(hg.ChartError) as error:
            built = make()
            if isinstance(built, hg.Chart):
                built.to_spec()
        assert str(error.value) == message


@pytest.mark.contract("inspection.totals.python")
def test_tooltip_totals_decode_with_their_inspection():
    from herceg._events import decode_inspection

    point = {
        "mark": 0,
        "markId": None,
        "key": "0:v",
        "label": "v",
        "row": 0,
        "value": 2,
        "text": "2",
    }
    total = {"mark": 0, "markId": "revenue", "label": "Total", "value": 5, "text": "5", "count": 2}
    inspection = decode_inspection(
        {
            "axis": "x",
            "value": 1,
            "time": False,
            "label": "1",
            "points": [point, point],
            "totals": [total],
        }
    )
    assert inspection is not None
    assert inspection.totals == (hg.InspectedTotal("Total", 5, "5", 2, mark=0, mark_id="revenue"),)
    plain = decode_inspection(
        {"axis": "x", "value": 1, "time": False, "label": "1", "points": [point]}
    )
    assert plain is not None and plain.totals == ()
