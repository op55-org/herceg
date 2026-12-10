"""Several value columns split by a series column: a series per (column,
value) pair. The specs Python writes for them (stacks grouped by
``group_by``, colors by ``series_part``, names by ``pair_names`` and
``hg.LabelPart(series_part=...)``, scales naming pairs by their parts),
the references naming a pair, which the engine's browser test loads as
Python writes them (packages/herceg/test/fixtures/pair-references.json),
and what charts draw from them."""

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import jsonschema
import pytest

import herceg as hg
from herceg._events import decode_selection, encode_selection

ROOT = Path(__file__).parents[2]
SCHEMA = json.loads((ROOT / "packages" / "herceg" / "spec.schema.json").read_text())
REFERENCES = json.loads(
    (ROOT / "packages" / "herceg" / "test" / "fixtures" / "pair-references.json").read_text()
)
SALES = REFERENCES["columns"]


def texts(svg: str) -> list[str]:
    root = ET.fromstring(svg)
    return [t.text or "" for t in root.iter("{http://www.w3.org/2000/svg}text")]


def spec_of(chart: hg.Chart) -> dict:
    spec, _ = chart.to_spec()
    spec = json.loads(json.dumps(spec))
    jsonschema.validate(spec, SCHEMA)
    return spec


def test_a_bar_of_two_columns_by_region_draws_a_series_per_pair():
    chart = hg.Chart(SALES).bar(x="month", y=["revenue", "cost"], series="region")
    mark = spec_of(chart)["marks"][0]
    assert (mark["y"], mark["series"]) == (["revenue", "cost"], "region")
    names = ["revenue, North", "revenue, South", "cost, North", "cost, South"]
    assert [t for t in texts(chart.to_svg()) if t in names] == names


def test_stacks_grouped_by_a_part_write_group_by_in_the_specs_name():
    bars = hg.Chart(SALES).bar(
        x="month",
        y=["revenue", "cost"],
        series="region",
        stack=hg.Stack(offset="fill", group_by="field"),
    )
    assert spec_of(bars)["marks"][0]["stack"] == {"offset": "fill", "groupBy": "field"}
    areas = hg.Chart(SALES).area(
        x="month", y=["revenue", "cost"], series="region", stack=hg.Stack(group_by="series")
    )
    assert spec_of(areas)["marks"][0]["stack"] == {"groupBy": "series"}
    # As a dict, as other options of a chart may be given.
    dicts = hg.Chart(SALES).bar(
        x="month", y=["revenue", "cost"], series="region", stack={"group_by": "series"}
    )
    assert spec_of(dicts)["marks"][0]["stack"] == {"groupBy": "series"}


def test_a_color_by_a_part_of_pairs_gives_one_entry_per_part():
    chart = hg.Chart(SALES).line(
        x="month",
        y=["revenue", "cost"],
        series="region",
        encode=hg.Encodings(color=hg.Channel(series_part="field")),
    )
    assert spec_of(chart)["marks"][0]["encode"] == {"color": {"seriesPart": "field"}}
    entries = [t for t in texts(chart.to_svg()) if t in ("revenue", "cost", "North", "South")]
    assert entries == ["revenue", "cost"]


@pytest.mark.parametrize(
    ("make", "path", "message"),
    [
        (
            lambda c: c.bar(
                x="month", y="revenue", series="region", stack=hg.Stack(group_by="field")
            ),
            "marks[0].stack.group_by",
            "bar stack group_by: stacks the series of several y columns split by a series column",
        ),
        (
            lambda c: c.area(x="month", y=["revenue", "cost"], stack=hg.Stack(group_by="series")),
            "marks[0].stack.group_by",
            "area stack group_by: stacks the series of several y columns",
        ),
        (
            lambda c: c.line(
                x="month",
                y=["revenue", "cost"],
                encode=hg.Encodings(color=hg.Channel(series_part="series")),
            ),
            "marks[0].encode.color.series_part",
            "line encode color: series_part colors the series of several y columns",
        ),
        (
            lambda c: c.area(
                x="month",
                y=["revenue", "cost"],
                series="region",
                stack=hg.Stack(offset="center", group_by="series"),
            ),
            "marks[0].stack.group_by",
            'area stack group_by: "series" stacks each series value\'s columns apart',
        ),
        (
            lambda c: c.bar(
                x="month",
                y=["revenue", "cost"],
                series="region",
                stack=hg.Stack(offset="fill", order="inside-out"),
            ),
            "marks[0].stack.order",
            "bar stack order: bars stack at their positions; drop order",
        ),
        (
            lambda c: c.bar(
                x="month", y=["revenue", "cost"], series="region", stack=hg.Stack(offset="wiggle")
            ),
            "marks[0].stack.offset",
            'bar stack offset: expected "zero" or "fill"',
        ),
    ],
)
def test_what_reads_pairs_is_refused_without_them(make, path, message):
    with pytest.raises(hg.ChartError, match=re.escape(message)) as raised:
        make(hg.Chart(SALES))
    assert raised.value.path == path


@pytest.mark.parametrize(
    ("make", "path"),
    [
        (
            lambda c: c.line(
                x="month",
                y=["revenue", "cost"],
                series="region",
                encode=hg.Encodings(stroke_width=hg.Channel(series_part="field")),
            ),
            "stroke_width",
        ),
        (
            lambda c: c.point(x="month", y="revenue", color=hg.Channel(series_part="field")),
            "marks[0].color",
        ),
        (
            lambda c: c.point(
                x="month", y="revenue", encode=hg.Encodings(color=hg.Channel(series_part="field"))
            ),
            "marks[0].encode.color.series_part",
        ),
    ],
)
def test_a_part_of_pairs_colors_only_a_line_area_or_bar(make, path):
    with pytest.raises(hg.ChartError, match="series_part colors the series of a line") as raised:
        make(hg.Chart(SALES))
    assert raised.value.path == path


def test_a_key_of_a_pair_names_its_field_and_value():
    chart = hg.Chart(SALES).bar(x="month", y=["revenue", "cost"], series="region", id="money")
    pair = hg.SeriesReference("money", hg.SeriesPair("cost", "South"))
    assert chart.reference_of("series", '["money",{"field":"cost","value":"South"}]') == pair
    missing = hg.SeriesReference("money", hg.SeriesPair("cost", None))
    assert chart.reference_of("series", '["money",{"field":"cost","value":null}]') == missing
    # What is no pair's key names nothing.
    for key in (
        '["money",{"field":"cost"}]',
        '["money",{"field":1,"value":"South"}]',
        '["money",{"field":"cost","value":"South","x":1}]',
    ):
        assert chart.reference_of("series", key) is None
    assert chart.reference_of("item", '["money",{"field":"cost","value":"South"},"Jan"]') is None


def test_a_pair_selected_by_reference_goes_to_the_browser_and_back():
    pair = hg.SeriesReference("money", hg.SeriesPair("cost", "South"))
    encoded = encode_selection(hg.SeriesSelection((pair,)))
    assert encoded == {
        "kind": "series",
        "series": [{"mark": "money", "series": {"field": "cost", "value": "South"}}],
    }
    assert decode_selection(encoded) == hg.SeriesSelection((pair,))
    chart = hg.Chart(SALES, selection=hg.SeriesSelection((pair,))).bar(
        x="month", y=["revenue", "cost"], series="region", id="money"
    )
    assert spec_of(chart)["selection"] == encoded
    with pytest.raises(hg.ChartError, match=re.escape("expected hg.SeriesPair(column, value)")):
        encode_selection(
            hg.SeriesSelection((hg.SeriesReference("money", hg.SeriesPair("cost", 3)),))  # type: ignore[arg-type]
        )


def test_a_pair_selected_by_reference_is_written_as_the_engine_loads_it():
    south_cost = hg.SeriesPair("cost", "South")
    pair = hg.SeriesReference("money", south_cost)
    scale = hg.OrdinalScale(
        domain=[south_cost, hg.SeriesPair("revenue", "North")], map={south_cost: "#e0464f"}
    )
    chart = hg.Chart(SALES, selection=hg.SeriesSelection((pair,)), scales={"color": scale}).bar(
        x="month",
        y=["revenue", "cost"],
        series="region",
        id="money",
        stack=hg.Stack(group_by="field"),
        label=[hg.LabelPart(series_part="series"), ": ", hg.LabelPart(series_part="field")],
        pair_names={south_cost: "Southern costs"},
    )
    spec = spec_of(chart)
    # The test gives the table's columns; the writer, the release it is.
    spec["data"]["data"] = {"columns": {}}
    assert spec.pop("generator")["name"] == "herceg"
    assert spec == REFERENCES["python"]


def test_a_pair_is_named_by_a_name_of_its_own_and_its_parts():
    chart = hg.Chart(SALES).bar(
        x="month",
        y=["revenue", "cost"],
        series="region",
        label=[hg.LabelPart(series_part="series"), ": ", hg.LabelPart(series_part="field")],
        pair_names={hg.SeriesPair("cost", "South"): "Southern costs"},
    )
    mark = spec_of(chart)["marks"][0]
    assert mark["label"] == [{"seriesPart": "series"}, ": ", {"seriesPart": "field"}]
    assert mark["pairNames"] == [{"field": "cost", "value": "South", "name": "Southern costs"}]
    names = ["North: revenue", "South: revenue", "North: cost", "Southern costs"]
    assert [t for t in texts(chart.to_svg()) if t in names] == names


def test_two_pairs_written_alike_take_their_own_colors_by_their_parts():
    data = {"x": ["X", "Y"], "g": ["b, c", "c"], "a": [1, 1], "a, b": [2, 2]}
    scale = hg.OrdinalScale(map={hg.SeriesPair("a", "b, c"): "#e0464f", "a, b, c": "#222222"})
    chart = hg.Chart(data, scales={"color": scale}).bar(x="x", y=["a", "a, b"], series="g")
    assert spec_of(chart)["scales"]["color"]["map"] == [
        [{"field": "a", "value": "b, c"}, "#e0464f"],
        ["a, b, c", "#222222"],
    ]
    fills = re.findall(r'<path d="M[^"]*"[^>]*fill="(#[0-9a-f]{6})"', chart.to_svg())
    assert fills.count("#e0464f") == 1
    assert "#222222" not in fills
    # A map of categories alone stays a dict.
    plain = hg.OrdinalScale(domain=["N", None], map={"N": "#00ab41"})._spec()
    assert plain == {"type": "ordinal", "domain": ["N", None], "map": {"N": "#00ab41"}}


def test_a_legend_entry_targets_a_pair_through_its_scale():
    target = hg.LegendTarget(scale="color", values=[hg.SeriesPair("cost", None), "North"])
    assert target._spec() == {
        "scale": "color",
        "values": [{"field": "cost", "value": None}, "North"],
    }
    with pytest.raises(hg.ChartError, match=re.escape("LegendTarget values[0]: a column's rows")):
        hg.LegendTarget(mark="m", field="region", values=[hg.SeriesPair("cost", "South")])


@pytest.mark.parametrize(
    ("make", "path", "message"),
    [
        (
            lambda c: c.bar(
                x="month",
                y="revenue",
                series="region",
                pair_names={hg.SeriesPair("revenue", "N"): "n"},
            ),
            "marks[0].pair_names",
            "bar pair_names: names the pairs of several y columns split by a series column; "
            "give both, or drop pair_names",
        ),
        (
            lambda c: c.line(
                x="month",
                y=["revenue", "cost"],
                series="region",
                pair_names={hg.SeriesPair("tax", "N"): "n"},
            ),
            "marks[0].pair_names[0].field",
            'line pair_names[0] field: "tax" is not one of this line\'s value columns; '
            'use "revenue" or "cost"',
        ),
        (
            lambda c: c.area(
                x="month",
                y=["revenue", "cost"],
                series="region",
                pair_names={("cost", "N"): "n"},
            ),
            "marks[0].pair_names[0]",
            "area pair_names[0]: expected an hg.SeriesPair(column, value) key",
        ),
        (
            lambda c: c.bar(
                x="month", y="revenue", series="region", label=[hg.LabelPart(series_part="field")]
            ),
            "marks[0].label[0].series_part",
            "bar label[0] series_part: names a part of the pairs of several y columns split by a "
            "series column; give both, or use hg.LabelPart(series=True)",
        ),
    ],
)
def test_names_of_pairs_are_refused_without_them(make, path, message):
    with pytest.raises(hg.ChartError, match=re.escape(message)) as raised:
        make(hg.Chart(SALES))
    assert raised.value.path == path


def test_a_part_of_a_pair_names_only_a_line_area_or_bar():
    with pytest.raises(
        hg.ChartError, match=re.escape("point label[0] series_part: names a part")
    ) as raised:
        hg.Chart(SALES).point(x="month", y="revenue", label=[hg.LabelPart(series_part="field")])
    assert raised.value.path == "marks[0].label[0].series_part"
    assert "use hg.LabelPart(series=True)" in str(raised.value)


def test_a_part_of_a_pair_is_a_series_name_alone():
    with pytest.raises(hg.ChartError, match=re.escape('LabelPart series_part: expected "field"')):
        hg.LabelPart(series_part="pair")  # type: ignore[arg-type]
    with pytest.raises(hg.ChartError, match="names a part of a pair in a series' name alone"):
        hg.Chart(SALES).bar(
            x="month",
            y=["revenue", "cost"],
            series="region",
            labels=hg.BarLabels(content=[hg.LabelPart(series_part="field")]),
        )
