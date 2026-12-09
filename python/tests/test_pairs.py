"""Several value columns split by a series column: a series per (column,
value) pair. The specs Python writes for them (stacks grouped by
``group_by``, colors by ``series_part``), the references naming a pair,
which the engine's browser test loads as Python writes them
(packages/herceg/test/fixtures/pair-references.json), and what charts draw
from them."""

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
    pair = hg.SeriesReference("money", hg.SeriesPair("cost", "South"))
    chart = hg.Chart(SALES, selection=hg.SeriesSelection((pair,))).bar(
        x="month",
        y=["revenue", "cost"],
        series="region",
        id="money",
        stack=hg.Stack(group_by="field"),
    )
    spec = spec_of(chart)
    # The test gives the table's columns; the writer, the release it is.
    spec["data"]["data"] = {"columns": {}}
    assert spec.pop("generator")["name"] == "herceg"
    assert spec == REFERENCES["python"]
