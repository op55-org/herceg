"""The items an SVG export drew (``to_svg(report="items")``): each bar, point,
line or area observation, sector, and stage, with what a click on it carries
in a browser, as the engine reads them of the scene the SVG writes."""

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


def test_refuses_what_it_does_not_list_in_pythons_names():
    latency = {"region": ["N", "N", "S"], "ms": [1.0, 2.0, 3.0]}
    chart = hg.Chart(latency, width=300, height=200).violin(x="region", y="ms")
    with pytest.raises(hg.ChartError) as refused:
        chart.to_svg(report="items")
    assert str(refused.value) == (
        'to_svg report: "items" lists bars, points, lines, areas, pies, donuts, funnels, '
        "treemaps, sunbursts, Sankey diagrams, networks, heatmaps, histograms, hexagonal "
        'bins, and box plots, and not yet marks[0] (violin); export without report="items", '
        "or with that mark in a chart of its own"
    )
    assert refused.value.code == "unsupported"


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


def test_refuses_more_than_its_budget():
    many = {"x": [float(i) for i in range(5001)], "y": [0.0] * 5001}
    with pytest.raises(hg.ChartError, match="lists at most 5000 items"):
        hg.Chart(many, width=300, height=200).point(x="x", y="y").to_svg(report="items")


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
