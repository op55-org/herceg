"""The items an SVG export drew (``to_svg(report="items")``): each thing a click
can name, with what the click carries in a browser, as the engine reads them
of the scene the SVG writes."""

import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import get_args

import pytest

import herceg as hg

pytest.importorskip("py_mini_racer")

TEAMS = {"team": ["A", "B"], "v": [1.0, 2.0]}


@pytest.mark.contract("export.svg.items.python")
def test_lists_each_bar_with_what_a_click_carries():
    written = (
        hg.Chart(TEAMS, width=300, height=200)
        .bar(x="team", y="v", id="teams")
        .to_svg(report="items")
    )
    assert isinstance(written, hg.SvgItemOutput)
    assert written.output.startswith("<svg")
    assert len(written.reports) == 1
    assert written.unlisted == ()
    first, second = written.items
    assert first == hg.DrawnItem(
        mark=0,
        mark_id="teams",
        panel="",
        kind="bar",
        key='["teams","v","A"]',
        series_key='["teams","v"]',
        series=hg.SeriesReference("teams", "v"),
        row=0,
        row_table="data",
        rows=(0,),
        box=first.box,
    )
    assert second.key == '["teams","v","B"]' and second.rows == (1,)
    # The taller bar reaches higher, in the SVG's viewBox units.
    assert second.box.y < first.box.y
    assert first.box.width > 0 and first.box.height > 0


def test_names_pairs_and_marks_without_ids():
    sales = {"m": ["a", "b"], "east": [1.0, 2.0], "west": [2.0, 1.0], "kind": ["x", "y"]}
    items = (
        hg.Chart(sales, width=300, height=200)
        .bar(x="m", y=["east", "west"], series="kind", id="s")
        .line(x="m", y="east")
        .to_svg(report="items")
        .items
    )
    bars = [item for item in items if item.mark == 0]
    assert bars[0].series == hg.SeriesReference("s", hg.SeriesPair("east", "x"))
    lines = [item for item in items if item.mark == 1]
    assert [item.kind for item in lines] == ["observation", "observation"]
    assert lines[0].mark_id is None and lines[0].series is None
    assert lines[0].series_key == '[1,"east"]'
    assert (lines[0].box.width, lines[0].box.height) == (0, 0)


def test_lists_a_pies_sectors_with_their_rows():
    sales = {"region": ["N", "S", "N"], "amount": [3.0, 2.0, 1.0]}
    items = (
        hg.Chart(sales, width=300, height=200)
        .pie(category="region", value="amount", id="share")
        .to_svg(report="items")
        .items
    )
    assert [(item.kind, item.key, item.rows, item.series_key) for item in items] == [
        ("sector", '["share","N"]', (0, 2), None),
        ("sector", '["share","S"]', (1,), None),
    ]


@pytest.mark.contract("export.svg.items.unlisted.python")
def test_names_unlisted_marks_beside_listed_items():
    grid = {"x": [0, 1, 0, 1], "y": [0, 0, 1, 1], "z": [0, 1, 2, 3]}
    written = (
        hg.Chart(grid, width=300, height=200)
        .point(x="x", y="y")
        .contour(x="x", y="y", color="z", id="levels")
        .rule(y=1)
        .to_svg(report="items")
    )
    assert len(written.items) == 4
    assert written.unlisted == (
        hg.UnlistedMark(
            panel="", mark=1, mark_id="levels", type="contour", reason="unsupported-mark"
        ),
    )
    latency = {"region": ["N", "N", "S"], "ms": [1.0, 2.0, 3.0]}
    for element in ("step", "poly"):
        written = (
            hg.Chart(latency, width=300, height=200)
            .histogram(x="ms", element=element)
            .to_svg(report="items")
        )
        assert written.items == ()
        assert written.unlisted == (
            hg.UnlistedMark("", 0, None, "histogram", "unsupported-element"),
        )


def test_crowded_bars_are_unlisted_beside_a_line():
    days = [datetime(2020, 1, 1, tzinfo=UTC) + timedelta(days=i) for i in range(2000)]
    data = {"at": days, "v": [(i % 7) + 1 for i in range(2000)]}
    chart = hg.Chart(data, width=400, height=200).bar(x="at", y="v")
    written = chart.to_svg(report="items")
    assert written.items == ()
    assert written.unlisted == (hg.UnlistedMark("", 0, None, "bar", "crowded"),)
    mixed = chart.line(x="at", y="v", id="trend").to_svg(report="items")
    assert mixed.unlisted == written.unlisted
    assert len(mixed.items) == 2000
    assert all(item.mark == 1 and item.kind == "observation" for item in mixed.items)


def test_lists_a_bar_marks_sparse_facet_only():
    x = [i / 1000 for i in range(1000)] + [10, 20, 30]
    data = {"x": x, "v": [1] * len(x), "region": ["dense"] * 1000 + ["sparse"] * 3}
    written = (
        hg.Chart(data, width=600, height=200, facet="region")
        .bar(x="x", y="v", id="bars")
        .to_svg(report="items")
    )
    assert written.unlisted == (hg.UnlistedMark("dense", 0, "bars", "bar", "crowded"),)
    assert [(item.panel, item.row, item.rows) for item in written.items] == [
        ("sparse", 1000, (1000,)),
        ("sparse", 1001, (1001,)),
        ("sparse", 1002, (1002,)),
    ]


def test_pixel_sampled_points_and_hidden_marks():
    data = {"x": [1, 1, 2], "y": [1, 1, 2]}
    chart = hg.Chart(data, width=300, height=200).point(x="x", y="y", sampling="pixel", id="dots")
    written = chart.to_svg(report="items")
    assert written.items == ()
    assert written.unlisted == (hg.UnlistedMark("", 0, "dots", "point", "pixel-sampled"),)
    hidden = (
        hg.Chart(data, width=300, height=200, visibility=['{"mark":"dots"}'])
        .point(x="x", y="y", sampling="pixel", id="dots")
        .to_svg(report="items")
    )
    assert hidden.items == () and hidden.unlisted == ()


def test_lists_cells_and_box_plot_groups_with_their_rows():
    cells = {"x": ["a", "a", "b"], "y": ["p", "p", "q"], "v": [1.0, 2.0, 3.0]}
    heat = hg.Chart(cells, width=300, height=200).heatmap(x="x", y="y", color="v", id="h")
    assert [(item.kind, item.key, item.rows) for item in heat.to_svg(report="items").items] == [
        ("cell", '["h","a","p"]', (0, 1)),
        ("cell", '["h","b","q"]', (2,)),
    ]
    latency = {"region": ["N", "N", "S"], "ms": [1.0, 2.0, 3.0]}
    boxes = hg.Chart(latency, width=300, height=200).boxplot(x="region", y="ms", id="b")
    assert [(item.kind, item.rows) for item in boxes.to_svg(report="items").items] == [
        ("box", (0, 1)),
        ("box", (2,)),
    ]


def test_lists_violins_and_segments_with_their_rows():
    shifts = {
        "person": ["Ana", "Ben", "Ana", "Ben"],
        "shift": ["early", "late", "late", "early"],
        "start": [1.0, 2.0, 6.0, 7.0],
        "end": [4.0, 5.0, 9.0, 9.0],
    }
    violins = (
        hg.Chart(shifts, width=300, height=200)
        .violin(x="person", y="start", series="shift", id="v")
        .to_svg(report="items")
    )
    assert violins.unlisted == ()
    assert [(item.kind, item.series, item.rows, item.row) for item in violins.items] == [
        ("violin", hg.SeriesReference("v", "early"), (0,), None),
        ("violin", hg.SeriesReference("v", "early"), (3,), None),
        ("violin", hg.SeriesReference("v", "late"), (2,), None),
        ("violin", hg.SeriesReference("v", "late"), (1,), None),
    ]
    segments = (
        hg.Chart(shifts, width=300, height=200)
        .segment(
            x=["start", "end"],
            y="person",
            series="shift",
            caps=hg.Caps(end="arrow"),
            item_key="person",
            id="s",
        )
        .to_svg(report="items")
    )
    assert segments.unlisted == ()
    # Each row is an item of its series; those of one person stand for both rows.
    assert [(item.kind, item.key, item.series, item.row, item.rows) for item in segments.items] == [
        ("segment", '["s","Ana"]', hg.SeriesReference("s", "early"), 0, (0, 2)),
        ("segment", '["s","Ben"]', hg.SeriesReference("s", "early"), 3, (1, 3)),
        ("segment", '["s","Ben"]', hg.SeriesReference("s", "late"), 1, (1, 3)),
        ("segment", '["s","Ana"]', hg.SeriesReference("s", "late"), 2, (0, 2)),
    ]


def test_leaves_out_marks_past_its_budgets_and_lists_the_others():
    many = {"x": [float(i) for i in range(5001)], "y": [0.0] * 5001}
    few = {"x": [0.0, 5000.0], "y": [0.0, 1.0]}
    written = (
        hg.Chart(many, width=300, height=200)
        .point(x="x", y="y")
        .point(x="x", y="y", data=few)
        .to_svg(report="items")
    )
    assert written.output.startswith("<svg")
    assert [(item.mark, item.row) for item in written.items] == [(1, 0), (1, 1)]
    assert written.unlisted == (hg.UnlistedMark("", 0, None, "point", "budget-exceeded"),)

    data = {"region": ["N"] * 50001, "amount": [1] * 50001}
    pie = hg.Chart(data, width=300, height=200).pie(category="region", value="amount")
    assert pie.to_svg(report="items").unlisted == (
        hg.UnlistedMark("", 0, None, "pie", "budget-exceeded"),
    )


def test_names_the_kinds_and_reasons_the_engine_does():
    source = Path(__file__).parents[2] / "packages/herceg/src/render/items.ts"
    if not source.exists():
        pytest.skip("the engine's source is beside the package in the repository only")
    types = dict(re.findall(r"export type (\w+) =((?:\s*\| \"[\w-]+\")+);", source.read_text()))
    for name in ("DrawnItemKind", "UnlistedMarkReason"):
        assert list(get_args(getattr(hg, name))) == re.findall(r'"([\w-]+)"', types[name])


def test_is_svg_exports_alone():
    chart = hg.Chart(TEAMS, width=300, height=200).bar(x="team", y="v")
    with pytest.raises(
        hg.ChartError, match='to_png report: expected True or False; received "items"'
    ):
        chart.to_png(report="items")  # type: ignore[call-overload]
    with pytest.raises(
        hg.ChartError, match='to_pdf report: expected True or False; received "items"'
    ):
        hg.to_pdf(chart, report="items")  # type: ignore[call-overload]
    with pytest.raises(hg.ChartError) as refused:
        chart.to_svg(report="all")  # type: ignore[call-overload]
    assert str(refused.value) == 'to_svg report: expected True, False, or "items"; received "all"'


@pytest.mark.parametrize("kind", ["geopoint", "geoshape"])
def test_maps_export_native_titles_and_list_each_drawn_row(kind):
    from xml.etree import ElementTree

    if kind == "geopoint":
        chart = hg.Chart(
            {
                "name": ["Zagreb", "Split", "Rijeka"],
                "lon": [15.98, 16.44, 14.44],
                "lat": [45.81, 43.51, 45.33],
                "customers": [340, 150, 100],
            },
            width=480,
            height=320,
        ).geopoint(longitude="lon", latitude="lat", size="customers", label_field="name")
        expected = ["customers\nZagreb: 340", "customers\nSplit: 150", "customers\nRijeka: 100"]
        item_kind = "point"
    else:
        chart = hg.Chart(
            {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "properties": {"name": "Region", "v": 5},
                        "geometry": {
                            "type": "Polygon",
                            "coordinates": [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
                        },
                    },
                    {"type": "Feature", "properties": {"name": "Absent", "v": 1}, "geometry": None},
                ],
            },
            width=480,
            height=320,
        ).geoshape(label_field="name", color="v")
        expected = ["v\nRegion: 5"]
        item_kind = "shape"
    output = chart.to_svg(tooltip="title", report="items")
    svg = ElementTree.fromstring(output.output)
    ns = {"svg": "http://www.w3.org/2000/svg"}
    assert [
        title.text for title in svg.findall('.//*[@pointer-events="all"]/svg:title', ns)
    ] == expected
    assert output.unlisted == ()
    assert len(output.items) == len(expected)
    for row, item in enumerate(output.items):
        assert item.kind == item_kind and item.row == row and item.rows == (row,)
        assert item.key is not None and item.key.startswith('[0,"row",')
        assert item.box.width > 0 and item.box.height > 0


def test_map_inspection_can_be_disabled_without_losing_listed_items():
    chart = hg.Chart({"lon": [0], "lat": [0]}, width=300, height=200).geopoint(
        longitude="lon", latitude="lat", inspect=False
    )
    output = chart.to_svg(tooltip="title", report="items")
    assert "<title>" not in output.output
    assert len(output.items) == 1
