"""Builders for the extra 0.1 charts in scripts/compat-charts.mjs.

These need data other than the spec contracts' table, a helper, or state
that a static export cannot draw. The freeze checks their options against
the hand-written specs before recording the binary columns.
"""

import datetime as dt

import herceg as hg


def examples() -> dict[str, hg.Chart]:
    dates = {
        "at": [dt.datetime(2025, m, d) for m, d in [(1, 4), (1, 5), (3, 31), (4, 1)]],
        "v": [1, 2, 3, 4],
    }
    weeks = hg.derive(dates).calculate(
        "week", hg.col("at").bucket("week", time_zone="Europe/London", week_start="sun")
    )
    quarters = hg.Chart(
        dates,
        time_zone="UTC",
        week_start="sun",
        x=hg.AxisOptions(ticks=hg.Ticks(every="2 quarters"), format=hg.Format(time="Q%q")),
        guides=[hg.axis("x", layers=[hg.TickLayer(id="minor", ticks=hg.Ticks(finest="quarter"))])],
    )
    quarters.line(x="at", y="v", continuity=hg.Continuity(break_by="quarter"))
    quarters.area(x="at", y="v", continuity=hg.Continuity(break_by="week"))

    streets = hg.Chart(
        {
            "x": [1],
            "y": [1],
            "border": [{"type": "Polygon", "coordinates": [[[0, 0], [4, 0], [0, 4], [0, 0]]]}],
        },
        basemap=hg.Basemap(
            tiles="https://{s}.tiles.example/{z}/{x}/{y}{r}.png",
            dark_tiles="/dark/{z}/{x}/{y}.png",
            attribution={"text": "Atlas", "url": "/credit"},
            tile_size=512,
            min_zoom=1,
            max_zoom=18,
            subdomains=["a", "b"],
            referrer_policy="no-referrer",
            cross_origin=False,
        ),
    )
    streets.geoshape("border", inspect=False).geopoint("x", "y", inspect=False)

    ends = (hg.MissingCategory("source"), hg.MissingCategory("target"))
    flows = hg.Chart(
        {"source": ["A", None, None], "target": [None, "B", None], "v": [1, 2, 3]},
        fields=[hg.FieldDisplay(match=end.field, include_missing_category=True) for end in ends],
        select="items",
        selection=hg.ItemSelection((hg.ItemReference("flows", ends),)),
        clickable=[hg.Clickable("flows", item=ends)],
    ).sankey("source", "target", "v", id="flows")
    network = hg.Chart(
        {"source": ["A"], "target": ["B"], "weight": [2]},
        clickable=[
            hg.Clickable("net", table="nodes", where=hg.col("city") == "A"),
            hg.Clickable("net", table="links", where=hg.col("weight") > 1),
        ],
    ).graph("source", "target", nodes={"city": ["A", "B"]}, node="city", id="net")

    rows = {"x": [0, 1], "y": [2, 3], "low": [1, 1], "high": [4, 5], "c": ["A", "B"]}
    axes = [hg.NamedYAxis("rate", side="right")]
    prices = hg.Chart(rows, y_axes=axes, selection=hg.BrushSelection(y=(2, 3), y_scale="rate"))
    prices.area(x="x", y="y", axis="rate").point(x="x", y="y", axis="rate")
    prices.segment(x="x", y=("low", "high"), axis="rate")
    prices.errorbar(x="x", y1="low", y2="high", axis="rate").rug(x="x", axis="rate")
    prices.candlestick(x="x", open="low", high="high", low="low", close="y", axis="rate")
    prices.rule(y=2, axis="rate").region(y1=1, y2=2, axis="rate")
    prices.text(x=1, y=2, label="Note", axis="rate")
    groups = hg.Chart(rows, y_axes=axes)
    groups.bar(x="c", y="y", axis="rate").boxplot(x="c", y="y", axis="rate")
    groups.boxen(x="c", y="y", axis="rate").violin(x="c", y="y", axis="rate")
    groups.waterfall(x="c", y="y", axis="rate")
    return {
        "calendar.quarters": quarters,
        "calendar.weeks": hg.heatmap(
            dates, date="at", color="v", time_zone="UTC", week_start="sun"
        ),
        "calendar.bucket": hg.Chart(weeks).bar(x="week", y="v"),
        "map.streets": streets,
        "sankey.ends": flows,
        "interaction.network": network,
        "axis.prices": prices,
        "axis.groups": groups,
    }
