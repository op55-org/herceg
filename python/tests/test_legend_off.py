"""Chart legend=False preserves the portable switch for every automatic key."""

import herceg as hg


def test_map_size_legend_false_emits_the_portable_spec():
    cities = {
        "lon": [2.35, -0.13, 13.4, 12.5],
        "lat": [48.86, 51.51, 52.52, 41.9],
        "customers": [120, 340, 80, 45],
    }
    chart = hg.Chart(cities, width=360, height=220, legend=False).geopoint(
        longitude="lon", latitude="lat", size="customers"
    )
    spec, _ = chart.to_spec()
    assert spec["legend"] is False
    assert (spec["width"], spec["height"]) == (360, 220)
    assert spec["marks"] == [
        {
            "type": "geopoint",
            "data": "data",
            "longitude": "lon",
            "latitude": "lat",
            "size": "customers",
        }
    ]
