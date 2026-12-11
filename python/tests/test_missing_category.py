"""A missing category as a place: ``hg.FieldDisplay(include_missing_category=True)``
gives rows missing a categorical column's value a band, series, and legend
entry of their own, keyed by None apart from the text that displays it;
None in a category order places it. The specs Python writes, their JSON,
and what charts draw from them."""

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import jsonschema
import numpy as np
import pytest

import herceg as hg
from herceg._events import decode_selection, encode_selection

# Every report is checked against `chart.omissions()` and other sizes (conftest.py).
pytestmark = pytest.mark.usefixtures("omission_parity")

SCHEMA = json.loads(
    (Path(__file__).parents[2] / "packages" / "herceg" / "spec.schema.json").read_text()
)
KEEP = [hg.FieldDisplay(match="region", include_missing_category=True, missing="(none)")]
SALES = {"region": ["North", "South", None], "sales": [3.0, 5.0, 2.0]}


def texts(svg: str) -> list[str]:
    root = ET.fromstring(svg)
    return [t.text or "" for t in root.iter("{http://www.w3.org/2000/svg}text")]


def test_displays_write_the_option_in_the_specs_name_and_refuse_what_is_not_a_switch():
    assert KEEP[0]._spec() == {
        "match": "region",
        "missing": "(none)",
        "includeMissingCategory": True,
    }
    # False resets it, as every setting's False does.
    assert hg.FieldDisplay(include_missing_category=False)._spec() == {
        "includeMissingCategory": False
    }
    with pytest.raises(
        ValueError,
        match=re.escape(
            "FieldDisplay include_missing_category: expected True or False; received 1"
        ),
    ):
        hg.FieldDisplay(include_missing_category=1)  # type: ignore[arg-type]
    with pytest.raises(
        ValueError,
        match=re.escape(
            'FieldDisplay include_missing_category: this rule matches kind "number"; only '
            "categories take a missing category; drop include_missing_category"
        ),
    ):
        hg.FieldDisplay(match=hg.Match(kind="number"), include_missing_category=True)


def test_orders_and_ordinal_scales_take_none_for_the_missing_category():
    axis = hg.AxisOptions(domain=["South", None, "North"])
    assert axis._spec()["domain"] == ["South", None, "North"]
    scale = hg.OrdinalScale(domain=["South", None], unknown="#00ff00")
    assert scale._spec()["domain"] == ["South", None]
    with pytest.raises(ValueError, match=re.escape('AxisOptions domain[1]: "North" is listed')):
        hg.AxisOptions(domain=["North", "North"])._spec()
    with pytest.raises(ValueError, match=re.escape("AxisOptions domain[1]: None is listed twice")):
        hg.AxisOptions(domain=[None, None])._spec()
    with pytest.raises(
        ValueError, match=re.escape("AxisOptions domain[1]: expected a category's name, or None")
    ):
        hg.AxisOptions(domain=[None, 4])._spec()
    with pytest.raises(ValueError, match=re.escape("OrdinalScale map: None names no category")):
        hg.OrdinalScale(map={None: "#888888"})


def test_charts_band_the_missing_category_last_and_round_trip_through_json():
    chart = hg.Chart(SALES, fields=KEEP, width=320, height=200).bar(x="region", y="sales")
    spec, _ = chart.to_spec()
    assert spec["fields"] == [
        {"match": "region", "missing": "(none)", "includeMissingCategory": True}
    ]
    assert json.loads(json.dumps(spec)) == spec
    jsonschema.validate(spec, SCHEMA)
    rendered = chart.to_svg(report=True)
    assert isinstance(rendered, hg.ReportedOutput)
    assert rendered.reports[0].marks[0].omissions == ()
    assert [t for t in texts(rendered.output) if t in ("North", "South", "(none)")] == [
        "North",
        "South",
        "(none)",
    ]
    assert "sales: 3 points" in rendered.output
    # The text alone changes nothing: the row is left out and counted.
    plain = hg.Chart(SALES, fields=[hg.FieldDisplay(match="region", missing="(none)")])
    report = plain.bar(x="region", y="sales").to_svg(report=True).reports[0]
    assert report.marks[0].omissions == (hg.Omission("missing-category", "row", 1, "region"),)


def test_a_listed_none_reserves_the_band_where_it_stands_rows_or_none():
    for data in (SALES, {"region": ["North", "South"], "sales": [3.0, 5.0]}):
        chart = hg.Chart(
            data, fields=KEEP, x=hg.AxisOptions(domain=["South", None]), width=320, height=200
        ).bar(x="region", y="sales")
        spec, _ = chart.to_spec()
        assert json.loads(json.dumps(spec))["x"]["domain"] == ["South", None]
        labels = [t for t in texts(chart.to_svg()) if t in ("North", "South", "(none)")]
        assert labels == ["South", "(none)", "North"]


def test_a_real_category_named_as_the_missing_text_keeps_its_own_series():
    data = {"t": [0, 1, 2, 3], "v": [1.0, 2.0, 3.0, 4.0], "region": ["(none)", None, "a", None]}
    chart = hg.Chart(data, fields=KEEP).line(x="t", y="v", series="region", id="lines")
    assert chart.reference_of("series", '["lines",null]') == hg.SeriesReference("lines", None)
    assert chart.reference_of("series", '["lines","(none)"]') == hg.SeriesReference(
        "lines", "(none)"
    )
    selected = hg.SeriesSelection((hg.SeriesReference("lines", None),))
    chosen = hg.Chart(data, fields=KEEP, selection=selected).line(
        x="t", y="v", series="region", id="lines"
    )
    spec, _ = chosen.to_spec()
    assert json.loads(json.dumps(spec))["selection"] == {
        "kind": "series",
        "series": [{"mark": "lines", "series": None}],
    }
    labels = [t for t in texts(chart.to_svg()) if t in ("a", "(none)")]
    assert sorted(labels) == ["(none)", "(none)", "a"]


def test_pointers_and_brushes_name_the_missing_category_by_none():
    from herceg._events import _pointer, decode_selection, encode_selection

    pointer = _pointer(
        {
            "x": 40.0,
            "y": 12.5,
            "panel": None,
            "inPlot": True,
            "values": {"x": 2.0},
            "categories": {"x": None},
        }
    )
    assert pointer is not None and pointer.categories == {"x": None}
    # A brush ending at the missing band keeps None, apart from a category "null".
    brushed = decode_selection({"x": [None, "null"], "y": None, "lasso": None, "time": []})
    assert brushed == hg.BrushSelection(x=(None, "null"))
    assert decode_selection({"x": [None, None], "y": None, "lasso": None})
    encoded = encode_selection(hg.BrushSelection(x=("North", None)))
    assert encoded is not None and encoded["x"] == ["North", None]
    with pytest.raises(ValueError, match=re.escape("needs two category labels (None for the")):
        encode_selection(hg.BrushSelection(x=("North", 3)))  # type: ignore[arg-type]


SPLIT = {
    "region": ["North", None, "North", None, "(none)", "South"],
    "zone": ["a", "a", None, None, "b", "b"],
    "sales": [3.0, 5.0, 2.0, 4.0, 1.0, 6.0],
    "units": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
    "cost": [2.0, 2.0, 1.0, 1.0, 3.0, 3.0],
}
BOTH = [
    hg.FieldDisplay(
        match=hg.Match(field=["region", "zone"]), include_missing_category=True, missing="(none)"
    )
]


@pytest.mark.parametrize(
    "make",
    [
        lambda c: c.histogram(x="sales", series="region"),
        lambda c: c.boxplot(x="region", y="sales", series="zone"),
        lambda c: c.violin(x="region", y="sales"),
        lambda c: c.boxen(x="region", y="sales"),
        lambda c: c.radar(fields=["sales", "units", "cost"], series="region"),
        lambda c: c.sankey(source="region", target="zone"),
        lambda c: c.treemap(path=["region", "zone"], value="sales"),
        lambda c: c.sunburst(path=["region", "zone"], value="sales"),
    ],
    ids=["histogram", "boxplot", "violin", "boxen", "radar", "sankey", "treemap", "sunburst"],
)
def test_every_mark_family_draws_the_missing_category_by_its_text(make):
    chart = make(hg.Chart(SPLIT, fields=BOTH, width=420, height=280))
    spec, _ = chart.to_spec()
    assert json.loads(json.dumps(spec)) == spec
    jsonschema.validate(spec, SCHEMA)
    rendered = chart.to_svg(report=True)
    # The missing category is written by its text, beside the real "(none)".
    written = [t for t in texts(rendered.output) if t.startswith("(none)")]
    assert written, texts(rendered.output)
    assert all(
        o.reason != "missing-category" for m in rendered.reports[0].marks for o in m.omissions
    )


FLOWS = {"from": ["Email", None, "Search"], "to": ["North", "South", None], "count": [4, 6, 2]}
ENDS = [
    hg.FieldDisplay(match="from", include_missing_category=True, missing="(empty)"),
    hg.FieldDisplay(match="to", include_missing_category=True, missing="(empty)"),
]


@pytest.mark.contract("sankey.missing-category.reference.python")
def test_a_sankey_names_each_columns_missing_category_as_a_node_of_its_own():
    source = hg.MissingCategory(field="from")
    link = hg.ItemReference("flows", (source, "South"))
    live = hg.Chart(FLOWS, fields=ENDS, select="items", selection=hg.ItemSelection((link,)))
    spec, _ = live.sankey("from", "to", "count", id="flows").to_spec()
    assert spec["selection"] == {
        "kind": "items",
        "items": [{"mark": "flows", "item": [{"missing": "from"}, "South"]}],
    }
    jsonschema.validate(spec, SCHEMA)
    chart = hg.Chart(FLOWS, fields=ENDS).sankey("from", "to", "count", id="flows")
    rendered = chart.to_svg(report="items")
    assert [(item.kind, item.key, item.rows) for item in rendered.items] == [
        ("node", '["flows","Email"]', (0,)),
        ("node", '["flows",{"missing":"from"}]', (1,)),
        ("node", '["flows","Search"]', (2,)),
        ("node", '["flows","North"]', (0,)),
        ("node", '["flows","South"]', (1,)),
        ("node", '["flows",{"missing":"to"}]', (2,)),
        ("link", '["flows","Email","North"]', (0,)),
        ("link", '["flows",{"missing":"from"},"South"]', (1,)),
        ("link", '["flows","Search",{"missing":"to"}]', (2,)),
    ]
    assert rendered.reports[0].marks[0].omissions == ()
    assert "the largest flow is (empty) → South, 6." in rendered.output
    # Keys read back as the references that name them, the browser's too.
    assert chart.reference_of("item", rendered.items[7].key) == link
    assert decode_selection(
        {"kind": "items", "items": [{"mark": "flows", "item": [{"missing": "to"}]}]}
    ) == hg.ItemSelection((hg.ItemReference("flows", (hg.MissingCategory("to"),)),))
    widget = live.widget()
    assert widget.selection == hg.ItemSelection((link,))
    assert widget.reference_of("item", '["flows",{"missing":"to"}]') == hg.ItemReference(
        "flows", (hg.MissingCategory("to"),)
    )
    # Only a name, a number, None, an interval, or a column's missing
    # category is a part: a key of others reads as no reference, and a
    # reference holding one is refused.
    for key in ('["flows",{"missing":"from","x":1}]', '["flows",[0,1,2]]', '["flows",true]'):
        assert chart.reference_of("item", key) is None, key
    for part in ({"missing": "from"}, hg.MissingCategory(3), (0, 1, 2), float("nan"), True):  # type: ignore[arg-type]
        with pytest.raises(
            hg.ChartError,
            match=re.escape(
                "ItemSelection items[0].item[0]: expected a name, a number, None, a bin's "
                "(from, to), or hg.MissingCategory(field=column); received "
            ),
        ):
            encode_selection(hg.ItemSelection((hg.ItemReference("flows", (part,)),)))
    # NumPy's numbers, alone or as a bin's ends, are numbers.
    numbers = hg.ItemReference("bins", (np.int64(3), (np.int64(0), np.float64(10.5))))
    assert encode_selection(hg.ItemSelection((numbers,))) == {
        "kind": "items",
        "items": [{"mark": "bins", "item": [3, [0, 10.5]]}],
    }
    with pytest.raises(ValueError, match="an item's part is a name"):
        decode_selection(
            {"kind": "items", "items": [{"mark": "flows", "item": [{"missing": "from", "x": 1}]}]}
        )


def test_map_points_give_rows_missing_their_series_a_series_and_a_legend_entry():
    cities = {
        "lat": [44.4, 45.8, 42.4],
        "lon": [20.5, 15.9, 19.3],
        "city": ["Belgrade", None, "Podgorica"],
    }
    keep = [hg.FieldDisplay(match="city", include_missing_category=True, missing="(empty)")]
    chart = hg.Chart(cities, fields=keep, legend=True, width=400, height=240).geopoint(
        "lon", "lat", series="city"
    )
    rendered = chart.to_svg(report=True)
    assert rendered.reports[0].marks[0].omissions == ()
    assert "(empty)" in texts(rendered.output)
    assert "3 points on the map." in rendered.output
    plain = hg.Chart(cities, fields=[hg.FieldDisplay(match="city", missing="(empty)")], legend=True)
    report = plain.geopoint("lon", "lat", series="city").to_svg(report=True)
    assert report.reports[0].marks[0].omissions == (
        hg.Omission("missing-category", "row", 1, "city"),
    )
    assert "(empty)" not in texts(report.output)


def test_legend_targets_name_rows_missing_a_value_by_none():
    target = hg.LegendTarget(mark="p", field="zone", values=[None, "a"])
    assert target._spec() == {"mark": "p", "field": "zone", "values": [None, "a"]}
    scale = hg.LegendTarget(scale="color", values=[None])
    assert scale._spec() == {"scale": "color", "values": [None]}
    with pytest.raises(hg.ChartError, match="LegendTarget values"):
        hg.LegendTarget(mark="p", field="zone", values=[3])  # type: ignore[list-item]
    entry = hg.LegendEntry(
        key="none", label="No zone", swatch=hg.Swatch(type="rect", fill="#000"), targets=[target]
    )
    chart = hg.Chart(SPLIT, legend=hg.LegendOptions(include=[], entries=[entry]))
    # A chart sends the columns its marks read: the points' colors read zone.
    chart.point(x="sales", y="units", color="zone", id="p")
    spec, _ = chart.to_spec()
    assert json.loads(json.dumps(spec))["legend"]["entries"][0]["targets"] == [
        {"mark": "p", "field": "zone", "values": [None, "a"]}
    ]
    jsonschema.validate(spec, SCHEMA)
    assert "No zone" in texts(chart.to_svg())
    # A target's column is sent though no mark reads it, so the spec loads.
    plain = hg.Chart(SPLIT, legend=hg.LegendOptions(include=[], entries=[entry]))
    plain.point(x="sales", y="units", id="p")
    spec, _ = plain.to_spec()
    assert "zone" in next(iter(spec["data"].values()))["columns"]
    assert "No zone" in texts(plain.to_svg())


def test_a_radar_of_two_named_spokes_and_rows_missing_one_is_three_when_kept():
    data = {"k": ["a", "b", None], "v": [1.0, 2.0, 3.0]}
    keep = [hg.FieldDisplay(match="k", include_missing_category=True, missing="(none)")]
    chart = hg.Chart(data, fields=keep).radar(category="k", value="v")
    assert "(none)" in texts(chart.to_svg())
    # Without the option, two spokes are too few to draw.
    report = hg.Chart(data).radar(category="k", value="v").to_svg(report=True).reports[0]
    assert report.marks[0].omissions == (hg.Omission("limit", "spoke", 2),)
    with pytest.raises(hg.ChartError, match="radar category: needs at least 3 spokes"):
        hg.Chart({"k": ["a", "b"], "v": [1.0, 2.0]}).radar(category="k", value="v")
