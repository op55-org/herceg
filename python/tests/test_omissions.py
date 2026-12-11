"""What charts leave out, as exports report it: ``report=True`` on every
static export returns the output with one ``hg.OmissionReport`` per chart,
read from the scene the output draws; ``omission_caption`` writes the same
facts under the plot; radar ``reduce`` combines a spoke's repeated rows."""

import math
import re

import numpy as np
import pytest

import herceg as hg
import herceg.express as hx

pytest.importorskip("py_mini_racer")

# Every report is checked against `chart.omissions()` and other sizes (conftest.py).
pytestmark = pytest.mark.usefixtures("omission_parity")

# The row without a category is the largest and the last: a bar chart that
# counted it would say so.
SALES = {"region": ["North", "South", None], "sales": [3.0, 5.0, 9.0]}


def bars(**options):
    return hg.Chart(SALES, width=320, height=200, **options).bar(x="region", y="sales")


def same_ids(svg: str) -> str:
    """The SVG with its document-unique id prefix made equal."""
    return re.sub(r"herceg-svg-\d+", "herceg-svg", svg)


def left_out(report: hg.OmissionReport) -> list[tuple[str, str, int, str | None]]:
    return [
        (omission.reason, omission.unit, omission.count, omission.field)
        for mark in report.marks
        for omission in mark.omissions
    ]


def test_every_export_reports_what_the_marks_left_out():
    svg = bars().to_svg(report=True)
    assert isinstance(svg, hg.ReportedOutput)
    assert svg.output.startswith("<svg")
    (report,) = svg.reports
    assert report.revision == 0
    assert report.marks == (
        hg.MarkOmissions(mark=0, omissions=(hg.Omission("missing-category", "row", 1, "region"),)),
    )
    assert same_ids(svg.output) == same_ids(bars().to_svg())

    for exported in (bars().to_png(report=True), bars().to_image(format="jpeg", report=True)):
        assert isinstance(exported.output, bytes)
        assert exported.reports == svg.reports


@pytest.mark.contract("export.report.before-drawing.python")
def test_a_chart_reports_what_its_marks_leave_out_before_it_is_drawn():
    report = bars().omissions()
    assert report == hg.OmissionReport(
        revision=0,
        marks=(
            hg.MarkOmissions(
                mark=0, omissions=(hg.Omission("missing-category", "row", 1, "region"),)
            ),
        ),
    )
    assert bars().to_svg(report=True).reports == (report,)


def test_binary_columns_and_express_charts_report_before_they_are_drawn():
    data = {"t": np.arange(6.0), "v": np.array([1.0, math.nan, 3.0, math.inf, 5.0, 6.0])}
    chart = hg.Chart(data).line(x="t", y="v")
    assert chart.to_spec()[1], "numeric columns travel as binary buffers"
    assert left_out(chart.omissions()) == [("missing-value", "row", 2, "v")]
    # Express makes the same Chart: a line of estimates over a band.
    express = hx.lineplot(data, x="t", y="v")
    report = express.omissions()
    assert [mark.mark for mark in report.marks] == [0, 1]
    assert express.to_svg(report=True).reports == (report,)


def test_the_description_counts_what_the_bars_drew():
    assert "sales: 2 points, from 3 to 5, last 5. Not drawn: 1 row missing region." in (
        bars().to_svg()
    )


def test_a_pdf_reports_each_page_in_order():
    complete = hg.Chart({"region": ["North"], "sales": [1.0]}).bar(x="region", y="sales")
    document = hg.to_pdf([bars(), complete], report=True)
    assert document.output.startswith(b"%PDF-")
    first, second = document.reports
    assert left_out(first) == [("missing-category", "row", 1, "region")]
    assert left_out(second) == []
    assert bars().to_pdf(report=True).reports == (first,)


def test_flows_report_the_rows_they_were_summed_from():
    flows = {"from": ["a", "b", "b", "b"], "to": ["b", "a", "a", "a"], "amount": [5.0, 1, 1, 1]}
    (report,) = hg.Chart(flows).sankey("from", "to", "amount").to_svg(report=True).reports
    (mark,) = report.marks
    assert mark.omissions == (hg.Omission("cycle", "flow", 1, source_rows=3),)


def test_a_mark_in_subplots_of_other_scales_names_the_panel_that_left_rows_out():
    data = {"t": [1.0, 2.0], "v": [1.0, -9.0]}
    chart = hg.Chart(data, panels=[hg.Panel("a", y={"type": "log"}), "b"]).line(
        x="t", y="v", panel="*"
    )
    (report,) = chart.to_svg(report=True).reports
    assert report.marks[0].omissions == (hg.Omission("non-positive-log", "row", 1, "v", panel="a"),)


def test_marks_that_count_nothing_say_so():
    data = {"x0": [1.0, None], "x1": [2.0, 3.0], "y0": [1.0, 2.0], "y1": [2.0, 3.0]}
    (report,) = hg.Chart(data).segment(("x0", "x1"), ("y0", "y1")).to_svg(report=True).reports
    assert report.marks[0].unreported
    assert report.marks[0].omissions == ()


def test_map_points_trees_and_summaries_count_what_they_leave_out():
    points = {"lat": [42.4, None], "lon": [19.2, 18.8]}
    (report,) = hg.Chart(points).geopoint("lon", "lat").to_svg(report=True).reports
    assert report.marks == (
        hg.MarkOmissions(mark=0, omissions=(hg.Omission("missing-value", "row", 1, "lat"),)),
    )

    sales = {"region": ["north", "north", "south"], "amount": [5.0, None, -2.0]}
    (report,) = hg.Chart(sales).treemap(["region"], "amount").to_svg(report=True).reports
    assert left_out(report) == [
        ("missing-value", "row", 1, "amount"),
        ("negative", "row", 1, "amount"),
    ]

    values = {"g": ["a", "a", None], "v": [1.0, None, 3.0]}
    for chart in (hg.Chart(values).histogram("v"), hg.Chart(values).boxplot(x="g", y="v")):
        (report,) = chart.to_svg(report=True).reports
        assert not report.marks[0].unreported
    (report,) = hg.Chart(values).boxplot(x="g", y="v").to_svg(report=True).reports
    assert left_out(report) == [
        ("missing-category", "row", 1, "g"),
        ("missing-value", "row", 1, "v"),
    ]


def test_a_spec_with_a_street_map_reports_the_base_it_leaves_out():
    from herceg import _render

    spec, buffers = hg.Chart({"lat": [45.81], "lon": [15.97]}).geopoint("lon", "lat").to_spec()
    tiled = {
        **spec,
        "basemap": {
            "tiles": "https://tiles.example/{z}/{x}/{y}.png",
            "attribution": {"text": "© Example"},
        },
    }
    svg = _render.svg(tiled, buffers, report=True)
    assert isinstance(svg, hg.ReportedOutput)
    assert "<image" not in svg.output and "tiles.example" not in svg.output
    (report,) = svg.reports
    assert report.omitted_layers == ("basemap",)
    assert report.marks == (hg.MarkOmissions(mark=0, omissions=()),)
    assert _render.omissions(tiled, buffers) == report
    assert _render.svg(tiled, buffers, report="items").reports == (report,)
    document = _render.pdf([tiled, spec], [buffers, buffers], report=True)
    assert isinstance(document, hg.ReportedOutput)
    assert [page.omitted_layers for page in document.reports] == [("basemap",), ()]
    # Charts without one report as before.
    assert _render.omissions(spec, buffers).omitted_layers == ()


def test_report_is_true_false_or_svg_items():
    with pytest.raises(
        hg.ChartError, match=r'to_svg report: expected "items", True, or False; received 1'
    ):
        bars().to_svg(report=1)  # type: ignore[call-overload]
    with pytest.raises(hg.ChartError, match=r"to_pdf report: expected True or False"):
        hg.to_pdf(bars(), report="yes")  # type: ignore[call-overload]


def test_the_caption_writes_the_report_under_the_plot():
    spec, _ = bars(omission_caption=True).to_spec()
    assert spec["omissionCaption"] is True
    assert "omissionCaption" not in bars().to_spec()[0]

    shown = bars(omission_caption=True).to_svg()
    plain = bars().to_svg()
    assert shown.count("Not drawn: 1 row missing region.") == 2  # description and caption
    assert plain.count("Not drawn: 1 row missing region.") == 1

    # Nothing left out: no caption and no room kept for one.
    complete = {"region": ["North"], "sales": [1.0]}
    captioned = hg.Chart(complete, omission_caption=True).bar(x="region", y="sales")
    assert same_ids(captioned.to_svg()) == same_ids(
        hg.Chart(complete).bar(x="region", y="sales").to_svg()
    )
    with pytest.raises(hg.ChartError, match="Chart omission_caption: expected True or False"):
        hg.Chart(SALES, omission_caption="yes")  # type: ignore[arg-type]


SKILLS = {
    "skill": ["speed", "power", "range", "speed", "range"],
    "score": [2.0, 4.0, 6.0, 8.0, None],
}


@pytest.mark.parametrize(
    ("reduce", "extremes"),
    [
        (None, "Highest: speed 8. Lowest: power 4."),
        ("last", "Highest: speed 8. Lowest: power 4."),
        ("sum", "Highest: speed 10. Lowest: power 4."),
        ("mean", "Highest: range 6. Lowest: power 4."),
        ("min", "Highest: range 6. Lowest: speed 2."),
        ("max", "Highest: speed 8. Lowest: power 4."),
    ],
)
def test_radar_reduce_combines_a_spokes_repeated_rows(reduce, extremes):
    options = {} if reduce is None else {"reduce": reduce}
    chart = hg.Chart(SKILLS, width=300, height=300).radar("skill", "score", **options)
    spec, _ = chart.to_spec()
    assert spec["marks"][0].get("reduce") == reduce
    exported = chart.to_svg(report=True)
    # The range spoke's trailing missing score never erases its 6.
    assert extremes in exported.output
    (report,) = exported.reports
    counted = left_out(report)
    assert ("missing-value", "row", 1, "score") in counted
    # Only "last" replaces earlier rows; the other reductions combine them.
    assert (("replaced", "row", 1, None) in counted) == (reduce in (None, "last"))


def test_radar_reduce_is_refused_in_pythons_names():
    expected = 'radar reduce: expected "last", "mean", "sum", "min", or "max"; received "median"'
    with pytest.raises(hg.ChartError, match=expected):
        hg.Chart(SKILLS).radar("skill", "score", reduce="median")  # type: ignore[arg-type]


EXPECTED = {
    "g": ["A", "B", "C", "D"],
    "h": ["x", "y", "x", "y"],
    "v": [3.0, None, 6.0, 4.0],
    "w": [1.0, 2.0, None, 4.0],
}
EXPECT = [hg.FieldDisplay(match="v", expect_missing=True)]


@pytest.mark.parametrize(
    "make",
    [
        lambda c: c.bar(x="g", y="v"),
        lambda c: c.heatmap(x="g", y="h", color="v"),
        lambda c: c.radar(category="g", value="v"),
    ],
    ids=["bar", "heatmap", "radar"],
)
def test_a_fields_expected_missing_values_are_empty_places_not_left_out(make):
    counted = make(hg.Chart(EXPECTED, width=400, height=240)).to_svg(report=True)
    assert left_out(counted.reports[0]) == [("missing-value", "row", 1, "v")]
    assert "Not drawn: 1 row missing v." in counted.output
    chart = make(hg.Chart(EXPECTED, fields=EXPECT, width=400, height=240))
    spec, _ = chart.to_spec()
    assert spec["fields"] == [{"match": "v", "expectMissing": True}]
    expected = chart.to_svg(report=True)
    assert left_out(expected.reports[0]) == []
    assert "Not drawn" not in expected.output
    # Counting alone changes: the drawing is the same.
    without_text = re.compile(r"<desc[^>]*>.*?</desc>")
    assert without_text.sub("", same_ids(expected.output)) == without_text.sub(
        "", same_ids(counted.output)
    )


def test_one_value_field_of_several_expects_its_missing_values_the_others_counted():
    chart = hg.Chart(EXPECTED, fields=EXPECT).bar(x="g", y=["v", "w"])
    (report,) = chart.to_svg(report=True).reports
    assert left_out(report) == [("missing-value", "observation", 1, "w")]


def test_expect_missing_is_a_switch_for_numbers_and_times():
    assert hg.FieldDisplay(expect_missing=False)._spec() == {"expectMissing": False}
    with pytest.raises(
        hg.ChartError,
        match=re.escape("FieldDisplay expect_missing: expected True or False; received 1"),
    ):
        hg.FieldDisplay(expect_missing=1)  # type: ignore[arg-type]
    with pytest.raises(
        hg.ChartError,
        match=re.escape(
            'FieldDisplay expect_missing: this rule matches kind "category"; only numbers and '
            "times expect missing values; give a category's a place with "
            "include_missing_category, or drop expect_missing"
        ),
    ):
        hg.FieldDisplay(match=hg.Match(kind="category"), expect_missing=True)
