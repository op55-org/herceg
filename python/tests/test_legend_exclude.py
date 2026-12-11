"""A legend's exclude: what it leaves out of what it would list, named as include names it."""

import re

import pytest

import herceg as hg
import herceg.express as hx

CITIES = {
    "lon": [2.35, -0.13, 13.4, 12.5],
    "lat": [48.86, 51.51, 52.52, 41.9],
    "customers": [120, 340, 80, 45],
    "region": ["West", "West", "East", "East"],
}


def texts(svg: str) -> list[str]:
    return re.findall(r"<text[^>]*>([^<]*)</text>", svg)


def cities(legend: object = None, **options: object) -> hg.Chart:
    chart = hg.Chart(CITIES, width=360, height=220, legend=legend)
    return chart.geopoint(longitude="lon", latitude="lat", size="customers", id="cities", **options)


@pytest.mark.contract("legend.exclude.python")
def test_exclude_leaves_out_a_maps_size_key_and_keeps_the_rest():
    size = hg.ScaleRef(mark="cities", channel="size")
    excluded = cities(hg.LegendOptions(exclude=[size]))
    spec, _ = excluded.to_spec()
    assert spec["legend"] == {"exclude": [{"mark": "cities", "channel": "size"}]}
    assert texts(cities().to_svg()) == ["customers", "100", "150", "340"]
    assert texts(excluded.to_svg()) == []
    # A color key, where there is one, stays.
    assert texts(cities(hg.LegendOptions(exclude=[size]), color="region").to_svg()) == [
        "West",
        "East",
    ]
    # Legend guides take it too, with marks whole and scales by name, as dicts or not.
    whole = hg.legend(exclude=[hg.MarkRef(mark="cities"), {"mark": "cities", "channel": "size"}])
    guided = hg.Chart(CITIES, legend=False, guides=[whole]).geopoint(
        longitude="lon", latitude="lat", size="customers", id="cities"
    )
    assert guided.to_spec()[0]["guides"] == [
        {"type": "legend", "exclude": [{"mark": "cities"}, {"mark": "cities", "channel": "size"}]}
    ]
    assert texts(guided.to_svg()) == []


def test_exclude_refuses_what_include_refuses_in_python_names():
    with pytest.raises(hg.ChartError) as raised:
        cities(hg.LegendOptions(exclude=[{"mark": ""}])).to_spec()
    assert raised.value.path == "legend.exclude[0].mark"
    with pytest.raises(hg.ChartError, match='ScaleRef channel: expected "series", "color"'):
        cities(hg.LegendOptions(exclude=[{"mark": "cities", "channel": "shape"}])).to_spec()
    with pytest.raises(hg.ChartError, match="exclude: expected a list"):
        cities(hg.LegendOptions(exclude={"mark": "cities"})).to_spec()  # type: ignore[arg-type]
    # The engine refuses references to no mark, and to a channel the mark does not draw.
    with pytest.raises(hg.ChartError) as unknown:
        cities(hg.LegendOptions(exclude=[hg.ScaleRef(mark="towns", channel="size")])).to_svg()
    assert unknown.value.path == "legend.exclude[0].mark"
    assert 'no mark has id "towns"' in str(unknown.value)
    with pytest.raises(hg.ChartError) as undeclared:
        cities(hg.LegendOptions(exclude=[hg.ScaleRef(mark="cities", channel="symbol")])).to_svg()
    assert undeclared.value.path == "legend.exclude[0].channel"
    assert 'mark "cities" has no "symbol" scale' in str(undeclared.value)


def test_express_passes_a_legends_exclude_to_the_chart():
    data = {"t": [0, 1, 0, 1], "v": [1, 2, 3, 4], "s": ["a", "a", "b", "b"]}
    chart = hx.lineplot(
        data, x="t", y="v", series="s", legend=hg.LegendOptions(exclude=[{"scale": "sites"}])
    )
    assert chart.to_spec()[0]["legend"] == {"exclude": [{"scale": "sites"}]}
