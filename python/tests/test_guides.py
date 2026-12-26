"""Scales and guides in Python: ticks, formats, axes, legends, and colorbars,
their specs, their errors in Python's names, and their output."""

import datetime as dt
import re
import xml.etree.ElementTree as ET

import numpy as np
import pytest

import herceg as hg
import herceg.express as hx

HOURS = [dt.datetime(2026, 9, 28) + dt.timedelta(hours=i) for i in range(49)]
WEEK = {"t": HOURS, "v": [i % 7 for i in range(49)]}


@pytest.mark.parametrize(
    "options",
    [
        {"side": "right", "scope": "panel"},
        {"side": "left", "scope": "panel", "panel": "heat", "align": "end", "offset": 0},
        {"inside": "top-right", "scope": "panel", "panel": "heat", "inset": 0},
        # The engine accepts panel strings independently of scope, even empty strings.
        {"side": "bottom", "scope": "chart", "panel": ""},
        {"inside": "left", "scope": "chart", "panel": "heat"},
        {"side": "top", "panel": "heat"},
    ],
)
def test_place_accepts_the_engines_side_and_inside_options(options):
    guide = hg.colorbar(place=hg.Place(**options))
    chart = hg.Chart(WEEK, guides=[guide]).line(x="t", y="v")
    assert spec_of(chart)["guides"][0]["place"] == options


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({}, "Place: give a side or inside"),
        ({"side": "right", "inside": "top"}, "Place: give a side or inside"),
        ({"side": "right", "inset": 2}, "Place inset: places inside a plot only"),
        ({"inside": "top", "align": "start"}, "Place align: places on a side only"),
        ({"inside": "top", "offset": 0}, "Place offset: places on a side only"),
        ({"side": "middle"}, "Place side: expected"),
        ({"inside": "middle"}, "Place inside: expected"),
        ({"side": "right", "align": "middle"}, "Place align: expected"),
        ({"side": "right", "scope": "plot"}, "Place scope: expected"),
        ({"side": "right", "panel": 1}, "Place panel: expected a string"),
        ({"side": "right", "offset": -1}, "Place offset: expected a number of at least 0"),
        ({"side": "right", "offset": float("inf")}, "Place offset: expected a number"),
        ({"inside": "top", "inset": float("nan")}, "Place inset: expected a number"),
        ({"inside": "top", "inset": True}, "Place inset: expected a number"),
    ],
)
def test_place_refuses_the_same_invalid_options_as_the_engine(options, message):
    with pytest.raises((ValueError, TypeError), match=message):
        hg.Place(**options)


@pytest.mark.parametrize("named_panel", [False, True])
def test_colorbar_renders_beside_one_panel(named_panel):
    place = hg.Place(side="right", scope="panel", panel="heat" if named_panel else None)
    chart = hg.Chart(
        {"x": [0, 1, 0, 1], "y": [0, 0, 1, 1], "v": [0, 2, 5, 10]},
        width=640,
        height=600,
        legend=False,
        guides=[hg.colorbar(title="Score", place=place)],
    )
    top, bottom = chart.rows([1, 1])
    # The named target is second; without a name placement defaults to the first.
    top.panel("trend").line(x="x", y="v")
    bottom.panel("heat").heatmap(x="x", y="y", color="v")
    assert spec_of(chart)["guides"][0]["place"] == {
        "side": "right",
        "scope": "panel",
        **({"panel": "heat"} if named_panel else {}),
    }
    root = ET.fromstring(chart.to_svg())
    ns = {"s": "http://www.w3.org/2000/svg"}
    plots = root.findall("s:defs/s:clipPath/s:rect", ns)
    assert len(plots) == 2
    target = plots[1 if named_panel else 0]
    ramp = next(r for r in root.findall(".//s:rect", ns) if "ramp" in r.get("fill", ""))
    assert float(ramp.attrib["x"]) > float(target.attrib["x"]) + float(target.attrib["width"])
    assert float(target.attrib["y"]) <= float(ramp.attrib["y"])
    assert float(ramp.attrib["y"]) + float(ramp.attrib["height"]) <= float(
        target.attrib["y"]
    ) + float(target.attrib["height"])


def test_panel_legend_accepts_a_panel_scoped_side_place():
    chart = hg.Chart({"x": [0, 1], "y": [1, 2]}, width=640, height=600, legend=False)
    top, bottom = chart.rows([1, 1])
    top.panel("other").line(x="x", y="y")
    panel = bottom.panel("trend").line(x="x", y="y", label="Trend")
    panel.legend(place={"side": "right", "scope": "panel"})
    assert spec_of(chart)["guides"][0] == {
        "type": "legend",
        "panel": "trend",
        "place": {"side": "right", "scope": "panel"},
    }
    root = ET.fromstring(chart.to_svg())
    ns = {"s": "http://www.w3.org/2000/svg"}
    target = root.findall("s:defs/s:clipPath/s:rect", ns)[1]
    label = next(t for t in root.findall(".//s:text", ns) if t.text == "Trend")
    assert float(label.attrib["x"]) > float(target.attrib["x"]) + float(target.attrib["width"])
    assert (
        float(target.attrib["y"])
        <= float(label.attrib["y"])
        <= float(target.attrib["y"]) + float(target.attrib["height"])
    )


def spec_of(chart: hg.Chart) -> dict:
    return {key: value for key, value in chart.to_spec()[0].items() if key != "data"}


def test_ticks_and_formats_write_the_specs_canonical_forms():
    chart = hg.Chart(
        WEEK,
        x=hg.AxisOptions(ticks=hg.Ticks(every="6 hours"), format=hg.Format(time="%H:%M")),
        y=hg.AxisOptions(ticks=hg.Ticks(values=[1, 5]), tooltip_format=hg.Format(number=".1f")),
    ).line(x="t", y="v")
    spec = spec_of(chart)
    assert spec["x"] == {
        "ticks": {"every": {"unit": "hour", "step": 6}},
        "format": {"time": "%H:%M"},
    }
    assert spec["y"] == {"ticks": {"values": [1.0, 5.0]}, "tooltipFormat": {"number": ".1f"}}
    # A count alone is the short form; elapsed time is a timedelta; times are epoch milliseconds.
    assert hg.Ticks(count=4)._spec() == 4
    assert hg.Ticks(every="day")._spec() == {"every": {"unit": "day"}}
    assert hg.Ticks(every=dt.timedelta(hours=6))._spec() == {"every": {"milliseconds": 21_600_000}}
    assert hg.Ticks(values=[dt.datetime(1970, 1, 2)])._spec() == {"values": [86_400_000]}


def test_an_axis_format_writes_ticks_and_values_take_tooltip_format_or_the_columns():
    sales = {"g": ["A", "B"], "v": [48210.4567, 1234.5]}
    compact = {"notation": "compact", "maximumFractionDigits": 1}

    def chart(**options) -> hg.Chart:
        return hg.Chart(sales, locale="en-US", width=400, height=200, **options)

    def titles(chart: hg.Chart) -> list[str]:
        return re.findall(r"<title>[^<]*\nv: ([^<]*)</title>", chart.to_svg(tooltip="title"))

    # The axis' format shortens its ticks; the tooltip writes the value as Herceg does.
    shortened = chart(y=hg.AxisOptions(format=compact)).bar(x="g", y="v")
    assert ">40K<" in shortened.to_svg()
    assert titles(shortened) == ["48,210.46", "1,234.5"]
    intl = chart(y=hg.AxisOptions(format=compact, tooltip_format={})).bar(x="g", y="v")
    assert titles(intl) == ["48,210.457", "1,234.5"]
    column = hg.FieldDisplay(format=hg.Format(number=",.1f"))
    shown = chart(y=hg.AxisOptions(format=compact), fields={"v": column}).bar(x="g", y="v")
    assert titles(shown) == ["48,210.5", "1,234.5"]
    # A scale of the chart's own: its axis' format writes ticks, its tooltip_format values.
    usd = {"style": "currency", "currency": "USD"}
    named = chart(
        scales={"sales": hg.Scale(type="linear", tooltip_format=usd)},
        guides=[hg.axis("sales", place=hg.Place(side="right"), format=compact)],
    ).point(x="g", y=hg.DataPosition(field="v", scale="sales"))
    assert spec_of(named)["scales"]["sales"] == {"type": "linear", "tooltipFormat": usd}
    assert ">40K<" in named.to_svg()
    assert titles(named) == ["$48,210.46", "$1,234.50"]


def test_ticks_and_formats_refuse_what_they_cannot_say_in_python_names():
    with pytest.raises(ValueError, match="Ticks: give one of count, every, or values"):
        hg.Ticks(count=4, every=2)
    with pytest.raises(
        ValueError, match="Ticks anchor: calendar steps start at calendar boundaries"
    ):
        hg.Ticks(every="day", anchor=3)
    with pytest.raises(ValueError, match='Ticks every: "fortnight" is not a time interval'):
        hg.Ticks(every="fortnight")._spec()
    with pytest.raises(
        ValueError, match="Format: give number, time, duration, si, or binary, one of them"
    ):
        hg.Format()
    with pytest.raises(ValueError, match='Format number: ",.2q" is not a number pattern'):
        hg.Format(number=",.2q")
    with pytest.raises(ValueError, match='Format number: ".22g" asks for 22 significant digits'):
        hg.Format(number=".22g")
    with pytest.raises(ValueError, match='Format number: ",.21f" asks for 21 decimals; give 0 to'):
        hg.Format(number=",.21f")
    with pytest.raises(ValueError, match='Format number: ".0" asks for 0 significant digits'):
        hg.Format(number=".0")
    assert hg.Format(number=".21g")._spec() == {"number": ".21g"}
    with pytest.raises(ValueError, match='Format time: "%U" at character 4 of "%H %U"'):
        hg.Format(time="%H %U")
    with pytest.raises(hg.ChartError, match="AxisOptions format: Python functions cannot travel"):
        hg.Chart(WEEK, y=hg.AxisOptions(format=lambda v: str(v))).line(x="t", y="v").to_spec()


def axis_labels(chart: hg.Chart) -> list[str]:
    """The x axis' labels of a chart's SVG: the texts centered under their ticks."""
    root = ET.fromstring(chart.to_svg())
    return [
        text.text or ""
        for text in root.iter("{http://www.w3.org/2000/svg}text")
        if text.get("text-anchor") == "middle" and text.get("dominant-baseline") == "hanging"
    ]


@pytest.mark.contract("ticks.finest.step.python")
def test_ticks_no_finer_than_a_step_are_an_object_and_tick_whole_numbers():
    assert hg.Ticks(finest=1)._spec() == {"finest": 1}
    # With a count too, never collapsed to the count alone.
    assert hg.Ticks(count=6, finest=0.5)._spec() == {"count": 6, "finest": 0.5}
    # Quantities 1 to 5 tick halves by themselves.
    data = {"q": [1, 2, 3, 4, 5], "v": [3, 5, 4, 6, 2]}

    def labels(x: hg.AxisOptions) -> list[str]:
        return axis_labels(hg.Chart(data, width=640, height=300, x=x).point(x="q", y="v"))

    assert labels(hg.AxisOptions()) == [
        "1.0",
        "1.5",
        "2.0",
        "2.5",
        "3.0",
        "3.5",
        "4.0",
        "4.5",
        "5.0",
    ]
    assert labels(hg.AxisOptions(ticks=hg.Ticks(finest=1))) == ["1", "2", "3", "4", "5"]
    assert labels(hg.AxisOptions(ticks={"finest": 1})) == ["1", "2", "3", "4", "5"]


@pytest.mark.contract("ticks.finest.unit.python")
def test_ticks_no_finer_than_a_calendar_unit_tick_and_thin_on_it():
    four = {"at": [dt.datetime(2025, 2 + i, 1) for i in range(4)], "v": [1, 2, 3, 4]}
    monthly = hg.AxisOptions(ticks=hg.Ticks(finest="month"))
    chart = hg.Chart(four, width=900, height=300, time_zone="UTC", x=monthly).line(x="at", y="v")
    assert spec_of(chart)["x"] == {"ticks": {"finest": "month"}}
    assert axis_labels(chart) == ["Feb 2025", "Mar", "Apr", "May"]
    # Thirty-five months on a phone: every year.
    many = {
        "at": [dt.datetime(2025 + i // 12, 1 + i % 12, 1) for i in range(35)],
        "v": list(range(35)),
    }
    phone = hg.Chart(many, width=320, height=300, time_zone="UTC", x=monthly).line(x="at", y="v")
    assert axis_labels(phone) == ["2025", "2026", "2027"]


@pytest.mark.contract("ticks.week-start.python")
def test_week_ticks_start_on_the_charts_week_start():
    sundays = {"at": [dt.datetime(2025, 1, 5 + 7 * i) for i in range(4)], "n": [1, 2, 3, 4]}
    on_sundays = ["Sun Jan 5", "Sun Jan 12", "Sun Jan 19", "Sun Jan 26"]
    on_mondays = ["Mon Jan 6", "Mon Jan 13", "Mon Jan 20", "Mon Jan 27"]
    for ticks in (None, hg.Ticks(every="week"), hg.Ticks(finest="week")):
        axis = hg.AxisOptions(format=hg.Format(time="%a %b %-d"), ticks=ticks)
        sunday = hg.Chart(sundays, width=640, height=300, time_zone="UTC", x=axis, week_start="sun")
        monday = hg.Chart(sundays, width=640, height=300, time_zone="UTC", x=axis)
        assert axis_labels(sunday.bar(x="at", y="n")) == on_sundays
        assert axis_labels(monday.bar(x="at", y="n")) == on_mondays
    chart = hg.Chart(sundays, week_start="sun").bar(x="at", y="n")
    assert spec_of(chart)["weekStart"] == "sun"
    assert "weekStart" not in spec_of(hg.Chart(sundays).bar(x="at", y="n"))
    days = '"mon", "tue", "wed", "thu", "fri", "sat", or "sun"'
    with pytest.raises(hg.ChartError, match=re.escape(f"Chart week_start: expected {days}")):
        hg.Chart(sundays, week_start="sunday").bar(x="at", y="n")  # type: ignore[arg-type]


@pytest.mark.contract("ticks.quarter.python")
def test_quarter_intervals_tick_quarter_starts_named_as_quarters():
    months = {
        "at": [dt.datetime(2024 + i // 12, 1 + i % 12, 1) for i in range(5, 17)],
        "v": list(range(12)),
    }
    for every in ("quarter", "1 quarter"):
        axis = hg.AxisOptions(ticks=hg.Ticks(every=every))
        chart = hg.Chart(months, width=900, height=300, time_zone="UTC", x=axis)
        chart.line(x="at", y="v")
        assert spec_of(chart)["x"] == {"ticks": {"every": {"unit": "quarter"}}}
        assert axis_labels(chart) == ["Q3 2024", "Q4", "Q1 2025", "Q2"]
    # Two quarters, and quarters as the finest unit.
    halves = hg.AxisOptions(ticks=hg.Ticks(every="2 quarters"))
    chart = hg.Chart(months, width=900, height=300, time_zone="UTC", x=halves)
    chart.line(x="at", y="v")
    assert spec_of(chart)["x"] == {"ticks": {"every": {"unit": "quarter", "step": 2}}}
    assert axis_labels(chart) == ["Q3 2024", "Q1 2025"]
    finest = hg.AxisOptions(ticks=hg.Ticks(finest="quarter"))
    chart = hg.Chart(months, width=900, height=300, time_zone="UTC", x=finest)
    assert axis_labels(chart.line(x="at", y="v"))[0] == "Q3 2024"
    with pytest.raises(hg.ChartError, match=re.escape("Ticks fiscal: quarters start in January")):
        hg.Ticks(every="quarter", fiscal=hg.Fiscal(start=4))
    breaks = hg.Continuity(break_by="quarter")
    assert breaks._spec() == {"breakBy": "quarter"}


def test_ticks_no_finer_than_finest_refuse_what_they_cannot_say_in_python_names():
    units = (
        '"millisecond", "second", "minute", "hour", "day", "week", "month", "quarter", or "year"'
    )
    correction = f"give a positive finite step, or one of {units}"
    for options, message in [
        ({"every": 2, "finest": 1}, "Ticks finest: every chooses the ticks, and finest limits"),
        ({"values": [1], "finest": 1}, "Ticks finest: values chooses the ticks, and finest"),
        (
            {"finest": 1, "anchor": 2},
            "Ticks anchor: starts the steps of every; drop anchor, or replace finest with every",
        ),
        (
            {"finest": "month", "fiscal": hg.Fiscal(start=7)},
            "Ticks fiscal: fiscal years step through time, by calendar months or years; "
            'drop fiscal, or replace finest with every="3 months"',
        ),
        (
            {"finest": "months"},
            f'Ticks finest: "months" is not a step above 0 or a time unit; {correction}',
        ),
        ({"finest": 0}, f"Ticks finest: 0 is not a step above 0 or a time unit; {correction}"),
        (
            {"finest": True},
            f"Ticks finest: True is not a step above 0 or a time unit; {correction}",
        ),
    ]:
        with pytest.raises(hg.ChartError, match=re.escape(message)):
            hg.Ticks(**options)
    # What only the axis' type decides is refused as the chart is drawn.
    log = hg.Chart(WEEK, y=hg.AxisOptions(type="log", ticks=hg.Ticks(finest=1))).line(x="t", y="v")
    with pytest.raises(hg.ChartError, match="y.ticks.finest: a log axis ticks at powers of ten"):
        log.to_svg()
    timed = hg.Chart(WEEK, x=hg.AxisOptions(ticks=hg.Ticks(finest=1))).line(x="t", y="v")
    with pytest.raises(hg.ChartError, match="x.ticks.finest: a time axis ticks on calendar"):
        timed.to_svg()


def test_a_calendar_finest_offers_only_to_drop_the_anchor():
    with pytest.raises(
        hg.ChartError, match=r"Ticks anchor: starts the steps of every; drop anchor$"
    ):
        hg.Ticks(count=6, finest="month", anchor=dt.datetime(2025, 1, 1))


@pytest.mark.parametrize(
    "options, setting, corrected",
    [
        ({"count": 6, "finest": 1, "anchor": 2}, "anchor", {"every": 1, "anchor": 2}),
        (
            {"count": 6, "finest": "month", "fiscal": hg.Fiscal(start=7)},
            "fiscal",
            {"every": "3 months", "fiscal": hg.Fiscal(start=7)},
        ),
    ],
)
def test_finest_corrections_replace_count_too(options, setting, corrected):
    message = f"drop {setting}, or replace both count and finest with every"
    if setting == "fiscal":
        message += '="3 months"'
    with pytest.raises(hg.ChartError, match=re.escape(message)):
        hg.Ticks(**options)
    assert "every" in hg.Ticks(**corrected)._spec()


@pytest.mark.contract("format.fiscal.python")
def test_fiscal_years_write_quarters_and_step_ticks_in_both_namings():
    days = [dt.datetime(2025, 1, 1) + dt.timedelta(days=i) for i in range(730)]
    data = {"t": days, "v": list(range(730))}

    def labels(name: str | None) -> list[str]:
        fiscal = hg.Fiscal(start=7, name=name)  # type: ignore[arg-type]
        chart = hg.Chart(
            data,
            width=1200,
            x=hg.AxisOptions(
                ticks=hg.Ticks(every="3 months", fiscal=fiscal),
                format=hg.Format(time="FY%y Q%q", fiscal=fiscal),
            ),
        ).line(x="t", y="v")
        root = ET.fromstring(chart.to_svg())
        return [t.text or "" for t in root.iter("{http://www.w3.org/2000/svg}text")]

    # July starts the year: named by the year it ends in, or by the one it starts in.
    ends, starts = labels(None), labels("start")
    assert ["FY25 Q3", "FY25 Q4", "FY26 Q1", "FY26 Q2"] == [t for t in ends if "FY" in t][:4]
    assert ["FY24 Q3", "FY24 Q4", "FY25 Q1", "FY25 Q2"] == [t for t in starts if "FY" in t][:4]
    fiscal = hg.Fiscal(start=7, name="start")
    assert hg.Format(time="%Y", fiscal=fiscal)._spec() == {
        "time": "%Y",
        "fiscal": {"start": 7, "name": "start"},
    }
    assert hg.Ticks(every="year", fiscal={"start": 2})._spec() == {
        "every": {"unit": "year"},
        "fiscal": {"start": 2},
    }


def test_fiscal_years_refuse_what_they_cannot_say():
    with pytest.raises(
        hg.ChartError, match="^Fiscal start: expected a month from 1 to 12; received 13$"
    ):
        hg.Fiscal(start=13)
    with pytest.raises(hg.ChartError, match="^Format fiscal: numbers have no fiscal year"):
        hg.Format(number=".1f", fiscal=hg.Fiscal(start=7))
    with pytest.raises(hg.ChartError, match="^Ticks fiscal: fiscal years start months and years"):
        hg.Ticks(every="6 hours", fiscal=hg.Fiscal(start=7))
    with pytest.raises(hg.ChartError, match="^Ticks fiscal: fiscal years step through time"):
        hg.Ticks(every=5, fiscal=hg.Fiscal(start=7))


@pytest.mark.contract("axis.room.python")
def test_axis_room_lines_plots_up_and_shortens_labels():
    def plot_x(values: list[float], room: object = 28) -> float:
        chart = hg.Chart({"x": [0, 1, 2], "v": values}, guides=[hg.axis("y", room=room)]).line(
            x="x", y="v"
        )
        root = ET.fromstring(chart.to_svg())
        rect = root.find(".//{http://www.w3.org/2000/svg}clipPath/{http://www.w3.org/2000/svg}rect")
        assert rect is not None
        return float(rect.attrib["x"])

    assert plot_x([1, 5, 9]) == plot_x([100000, 500000, 900000])
    assert plot_x([1, 5, 9], room=(60, 80)) > plot_x([1, 5, 9]) + 25
    chart = hg.Chart(
        {"x": [0, 1, 2], "v": [100000, 500000, 900000]}, guides=[hg.axis("y", room=28)]
    )
    assert "…</text>" in chart.line(x="x", y="v").to_svg()
    assert hg.axis("y", room=(20, 60))._spec()["room"] == {"min": 20, "max": 60}
    # An end of None is no bound.
    assert hg.axis("y", room=(40, None))._spec()["room"] == {"min": 40}
    assert hg.AxisOptions(room=(None, 60))._spec()["room"] == {"max": 60}
    assert hg.AxisOptions(room=(None, None))._spec()["room"] == {}
    assert plot_x([1, 5, 9], room=(60, None)) == plot_x([1, 5, 9], room=60)
    expected = "expected finite pixels of at least 0, or (least, most), None for no bound"
    refused = {
        (30, 20): "(30, 20)",
        float("inf"): "inf",
        (0, float("inf")): "(0, inf)",
        float("nan"): "nan",
        -1: "-1",
        (None, -1): "(None, -1)",
        True: "True",
        "auto": '"auto"',
        (1, 2, 3): "(1, 2, 3)",
    }
    for room, received in refused.items():
        with pytest.raises(hg.ChartError) as error:
            hg.axis("y", room=room)
        assert str(error.value) == f"axis room: {expected}; received {received}"
        with pytest.raises(hg.ChartError) as error:
            hg.AxisOptions(room=room)
        assert str(error.value) == f"AxisOptions room: {expected}; received {received}"


def test_long_category_names_on_a_listed_y_axis_stay_inside_the_chart():
    names = [f"A product with a long name, number {k + 1}" for k in range(6)]
    ns = "{http://www.w3.org/2000/svg}"

    def drawn(**axis: object) -> tuple[float, list[tuple[float, str]]]:
        """The plot's left edge, and where each name ends and what is written of it."""
        guides = [hg.axis("y", **axis)] if axis else None
        chart = hg.Chart(
            {"name": names, "v": [12, 9, 7, 5, 4, 2]}, width=390, height=260, guides=guides
        ).bar(x="v", y="name")
        root = ET.fromstring(chart.to_svg())
        rect = root.find(f".//{ns}clipPath/{ns}rect")
        assert rect is not None
        texts = [(float(t.attrib["x"]), t.text or "") for t in root.iter(f"{ns}text")]
        return float(rect.attrib["x"]), [one for one in texts if one[1].startswith("A ")]

    automatic = drawn()
    assert len(automatic[1]) == 6
    assert all(text.endswith("…") for _, text in automatic[1])
    every = hg.TickLabels(overlap="show")
    assert drawn(labels=every) == automatic
    for labels in ({}, {"labels": every}):
        # The room, past the chart's own 8 px, ends at the plot.
        plot, shown = drawn(room=117, **labels)
        assert plot == 8 + 117
        assert all(text.endswith("…") and at == plot - 8 for at, text in shown)
        # A room with a most takes the place of the names' share of the width.
        plot, shown = drawn(room=(None, 300), **labels)
        assert [text for _, text in shown] == names
        assert plot < 8 + 300


@pytest.mark.contract("legend.room.python")
def test_legend_room_lines_plots_up_and_is_refused_inside():
    data = {"t": [0, 1, 0, 1], "v": [1.0, 2.0, 3.0, 4.0], "s": ["a", "a", "b", "b"]}

    def plot_y(legend: object = None, **options: object) -> float:
        chart = hg.Chart(data, padding=0, legend=legend, **options).line(x="t", y="v", color="s")
        return plot_of(chart)[1]

    # The room, then the 8 px gap: with padding 0, the plots start below both.
    assert plot_y(hg.LegendOptions(place=hg.Place(side="top"), room=30)) == 38
    assert plot_y(hg.LegendOptions(room=(40, None))) == 48
    assert plot_y(hg.LegendOptions(room=(None, 100))) == plot_y(True)
    assert plot_y(guides=[hg.legend(room=30)], legend=False) == 38
    assert hg.LegendOptions(room=(40, None))._spec() == {"room": {"min": 40}}
    assert hg.legend(room=(10, 20))._spec() == {"type": "legend", "room": {"min": 10, "max": 20}}
    inside = "a legend inside a plot takes no room; place it on a side"
    with pytest.raises(hg.ChartError) as error:
        hg.Chart(data, legend=hg.LegendOptions(place=hg.Place(inside="top-right"), room=30))
    assert str(error.value) == f"LegendOptions room: {inside}"
    with pytest.raises(hg.ChartError) as error:
        hg.Chart(data, guides=[hg.legend(place=hg.Place(inside="top"), room=(None, None))])
    assert str(error.value) == f"legend room: {inside}"
    # Legends' rooms are read as axes' are.
    expected = "expected finite pixels of at least 0, or (least, most), None for no bound"
    for room, received in [(-4, "-4"), ("auto", '"auto"'), ((50, 30), "(50, 30)")]:
        with pytest.raises(hg.ChartError) as error:
            hg.Chart(data, legend=hg.LegendOptions(room=room))  # type: ignore[arg-type]
        assert str(error.value) == f"LegendOptions room: {expected}; received {received}"
    # herceg.express takes the chart's legend and axes alike.
    plot = hx.lineplot(
        data,
        x="t",
        y="v",
        series="s",
        legend=hg.LegendOptions(room=(40, None)),
        y_axis=hg.AxisOptions(room=(40, None)),
    )
    spec, _ = plot.to_spec()
    assert spec["legend"] == {"room": {"min": 40}}
    assert spec["y"]["room"] == {"min": 40}


@pytest.mark.contract("legend.max-share.python")
def test_legend_max_share_serializes_and_returns_the_plot_room():
    names = [
        "Count, Delivered",
        "Count, Shipped",
        "Count, Paid",
        "Count, Cancelled",
        "Sum of Total, Delivered",
        "Sum of Total, Shipped",
        "Sum of Total, Paid",
        "Sum of Total, Cancelled",
    ]
    data = {"g": names, "s": names, "v": list(range(1, 9))}

    def card(**options: object) -> hg.Chart:
        return hg.Chart(data, width=240, height=160, **options).bar(x="v", y="g", series="s")  # type: ignore[arg-type]

    without = plot_of(card(legend=False))
    assert plot_of(card(legend=hg.LegendOptions()))[1] > without[1] + 100
    for settings in (
        {"legend": hg.LegendOptions(max_share=1 / 3)},
        {"legend": {"max_share": 1 / 3}},
        {"legend": False, "guides": [hg.legend(max_share=1 / 3)]},
    ):
        assert plot_of(card(**settings)) == without
    assert hg.LegendOptions(max_share=1 / 3)._spec() == {"maxShare": 1 / 3}
    assert hg.legend(max_share=1)._spec() == {"type": "legend", "maxShare": 1}
    large = hg.Chart(data, width=240, height=800, legend=hg.LegendOptions(max_share=1 / 3)).bar(
        x="v", y="g", series="s"
    )
    assert plot_of(large)[1] > without[1] + 100


@pytest.mark.parametrize(
    "max_share", [0, -0.1, 1.1, 10**500, float("inf"), float("-inf"), float("nan"), True, "0.3"]
)
def test_legend_max_share_refuses_invalid_values_in_python_names(max_share: object):
    for builder, role in ((hg.LegendOptions, "LegendOptions"), (hg.legend, "legend")):
        with pytest.raises(hg.ChartError) as error:
            builder(max_share=max_share)._spec()  # type: ignore[arg-type]
        assert (
            str(error.value)
            == f"{role} max_share: expected a finite number greater than 0 and at most 1; "
            "give a share such as 1 / 3"
        )


def test_legend_max_share_refuses_room_and_inside_in_python_names():
    for builder, role in ((hg.LegendOptions, "LegendOptions"), (hg.legend, "legend")):
        for room in (0, (None, None)):
            with pytest.raises(hg.ChartError) as error:
                builder(max_share=1 / 3, room=room)._spec()
            assert (
                str(error.value)
                == f"{role} max_share: cannot be combined with room; drop room or max_share"
            )
        with pytest.raises(hg.ChartError) as error:
            builder(max_share=1 / 3, place=hg.Place(inside="top"))._spec()
        assert (
            str(error.value)
            == f"{role} max_share: a limit applies to a legend beside the whole chart; "
            "drop max_share, or place the legend beside the chart"
        )


def test_legend_max_share_refuses_panel_and_inset_legends_in_python_names():
    problem = (
        "a limit applies to a legend beside the whole chart; "
        "drop max_share, or place the legend beside the chart"
    )
    for builder, role in ((hg.LegendOptions, "LegendOptions"), (hg.legend, "legend")):
        for place in (hg.Place(side="right", scope="panel"), {"side": "top", "scope": "panel"}):
            with pytest.raises(hg.ChartError) as error:
                builder(max_share=1 / 3, place=place)._spec()
            assert str(error.value) == f"{role} max_share: {problem}"
    for panel in ("main", "zoom"):
        for place in (None, hg.Place(side="right", scope="chart")):
            for show in (False, True):
                with pytest.raises(hg.ChartError) as error:
                    hg.legend(panel=panel, place=place, show=show, max_share=1 / 3)._spec()
                assert str(error.value) == f"legend max_share: {problem}"
    with pytest.raises(hg.ChartError) as error:
        hg.Chart(WEEK, legend={"place": {"side": "top", "scope": "panel"}, "max_share": 1 / 3})
    assert "max_share: " + problem in str(error.value)


def plot_of(chart: hg.Chart) -> tuple[float, float, float, float]:
    """The first plot in the chart's static SVG, x, y, width, height: its clip
    rectangle less the 1 px the clip keeps past each fitted end for half a
    line's 2 px stroke."""
    root = ET.fromstring(chart.to_svg())
    rect = root.find(".//{http://www.w3.org/2000/svg}clipPath/{http://www.w3.org/2000/svg}rect")
    assert rect is not None
    x, y, width, height = (float(rect.attrib[name]) for name in ("x", "y", "width", "height"))
    return x + 1, y + 1, width - 2, height - 2


@pytest.mark.contract("axis.short-forms.python")
def test_axis_options_place_and_room_are_the_axis_guide_they_stand_for():
    def drawn(**options: object) -> str:
        svg = hg.Chart(WEEK, height=300, **options).line(x="t", y="v").to_svg()  # type: ignore[arg-type]
        return re.sub(r"herceg-svg-\d+", "", svg)

    top = hg.Place(side="top")
    assert drawn(x=hg.AxisOptions(place=top, room=30)) == drawn(
        guides=[hg.axis("x", place=top, room=30)]
    )
    assert drawn(y={"place": {"side": "right"}, "room": (20, 60)}) == drawn(
        guides=[hg.axis("y", place=hg.Place(side="right"), room=(20, 60))]
    )
    # A fixed x room: the plot ends that far, and the chart's 2 px of padding,
    # above the bottom; the day row under the hours is left out.
    days = hg.axis(
        "x",
        layers=[
            hg.TickLayer(
                id="day",
                ticks=hg.Ticks(every="day"),
                format=hg.Format(time="%b %d"),
                labels=hg.TickLabels(row=1),
            )
        ],
    )
    _, y, _, height = plot_of(
        hg.Chart(WEEK, height=300, x=hg.AxisOptions(room=30), guides=[days]).line(x="t", y="v")
    )
    assert y + height == 300 - 2 - 30
    assert spec_of(hg.Chart(WEEK, x=hg.AxisOptions(place=top, room=(20, 40))).line(x="t", y="v"))[
        "x"
    ] == {"place": {"side": "top"}, "room": {"min": 20, "max": 40}}


def test_panels_hold_their_own_x_room_and_the_chart_s_otherwise():
    chart = hg.Chart(WEEK, height=300, x=hg.AxisOptions(room=24))
    left, right = chart.columns([1, 1])
    left.panel("own", x=hg.AxisOptions(room=40)).line(x="t", y="v")
    right.panel("chart's").line(x="t", y="v")
    spec = spec_of(chart)
    assert [panel.get("x") for panel in spec["panels"]] == [{"room": 40}, None]
    assert spec["x"] == {"room": 24}
    chart.to_svg()


def test_axis_options_refuse_places_and_rooms_their_axes_cannot_take():
    def refused(match: str, **options: object) -> None:
        with pytest.raises(hg.ChartError, match=match):
            hg.Chart(WEEK, **options).line(x="t", y="v").to_spec()  # type: ignore[arg-type]

    refused(
        '^Chart x place: an x axis goes on the top or the bottom; received "left"$',
        x=hg.AxisOptions(place=hg.Place(side="left")),
    )
    refused(
        '^Chart y place: a y axis goes on the left or the right; received "top"$',
        y={"place": {"side": "top"}},
    )
    refused(
        "^Chart y_right place: the right y axis is on the right; drop place$",
        y_right=hg.AxisOptions(place=hg.Place(side="right")),
    )
    refused(
        "^Chart z room: a 3D chart's axes are drawn along its box; drop room$",
        z=hg.AxisOptions(room=20),
    )
    # Drawn: the guides are laid out in the browser's engine.
    with pytest.raises(
        hg.ChartError,
        match="^Chart x.place: guides list an x axis on the top too; give its options in one "
        "of them$",
    ):
        hg.Chart(
            WEEK,
            x=hg.AxisOptions(place=hg.Place(side="top")),
            guides=[hg.axis("x", place=hg.Place(side="top"))],
        ).line(x="t", y="v").to_svg()
    column = hg.Chart(WEEK).columns([1])[0]
    with pytest.raises(
        hg.ChartError,
        match="^Panel x place: a panel's axes are on the chart's sides; give place on the "
        "chart's x$",
    ):
        column.panel("a", x=hg.AxisOptions(place=hg.Place(side="top")))
    with pytest.raises(
        hg.ChartError, match="^AxisOptions place: an axis takes only its side; drop align$"
    ):
        hg.AxisOptions(place=hg.Place(side="top", align="start"))
    with pytest.raises(
        hg.ChartError, match="^AxisOptions place: an axis goes on a side; give side$"
    ):
        hg.AxisOptions(place=hg.Place(inside="top"))


def test_scales_and_guides_write_their_specs():
    chart = (
        hg.Chart(
            WEEK,
            scales={"y_right": hg.Scale(domain=(0, 10)), "y": {"zero": False}},
            guides=[
                hg.axis(
                    "x",
                    tick=hg.Tick(direction="in", length=6),
                    labels=hg.TickLabels(rotation=[0, -45], overlap="hide"),
                    layers=[
                        hg.TickLayer(
                            id="day",
                            ticks=hg.Ticks(every="day"),
                            format=hg.Format(time="%b %-d"),
                            labels=hg.TickLabels(row=1),
                        )
                    ],
                ),
                hg.axis("y_right", line=True),
                hg.legend(include=[hg.ScaleRef(mark="a", channel="series")], columns=3),
                hg.colorbar(place=hg.Place(side="bottom"), ticks=5),
            ],
        )
        .line(x="t", y="v", id="a")
        .line(x="t", y="v", axis="right", legend=False)
    )
    spec = spec_of(chart)
    assert spec["scales"] == {"yRight": {"domain": [0.0, 10.0]}, "y": {"zero": False}}
    axis, right, legend, colorbar = spec["guides"]
    assert axis == {
        "type": "axis",
        "scale": "x",
        "tick": {"direction": "in", "length": 6},
        "labels": {"rotation": {"candidates": [0, -45]}, "overlap": "hide"},
        "layers": [
            {
                "id": "day",
                "ticks": {"every": {"unit": "day"}},
                "format": {"time": "%b %-d"},
                "labels": {"row": 1},
            }
        ],
    }
    assert right == {"type": "axis", "scale": "yRight", "line": True}
    assert legend == {
        "type": "legend",
        "columns": 3,
        "include": [{"mark": "a", "channel": "series"}],
    }
    assert colorbar == {"type": "colorbar", "place": {"side": "bottom"}, "ticks": 5}
    assert spec["marks"][1]["legend"] is False


def test_guides_refuse_what_they_cannot_say_in_python_names():
    # A scale of the chart's own has no side to inherit, which the chart says.
    with pytest.raises(
        ValueError, match=r'guides\[0\]\.place: an axis of the chart\'s own scale "z" has no'
    ):
        hg.Chart(WEEK, scales={"z": hg.Scale(type="linear")}, guides=[hg.axis("z")]).line(
            x="t", y="v"
        ).to_spec()
    with pytest.raises(ValueError, match='TickLayer id: expected a name other than "" and "major"'):
        hg.TickLayer(id="major")
    with pytest.raises(ValueError, match="legend rows: columns or rows, not both"):
        hg.Chart(WEEK, guides=[hg.legend(columns=2, rows=2)]).line(x="t", y="v").to_spec()
    with pytest.raises(hg.ChartError, match=r"Chart guides\[0\]: expected hg.axis\(...\)"):
        hg.Chart(WEEK, guides=[{"type": "axis"}]).line(x="t", y="v").to_spec()
    with pytest.raises(
        ValueError, match="Chart scales temperature: a position scale of the chart's own says"
    ):
        hg.Chart(WEEK, scales={"temperature": hg.Scale()}).line(x="t", y="v").to_spec()
    with pytest.raises(ValueError, match="line legend: expected False"):
        hg.Chart(WEEK).line(x="t", y="v", legend=True)
    with pytest.raises(ValueError, match="LegendEntry: a swatch or a sample, not both"):
        hg.LegendEntry(key="a", label="A", swatch=hg.Swatch(type="rect", fill="#eee"), sample="a")
    with pytest.raises(
        ValueError, match='axis place: the right y axis is on the right; received "left"'
    ):
        hg.axis("y_right", place=hg.Place(side="left"))
    with pytest.raises(
        ValueError, match='axis place: an x axis goes on the top or the bottom; received "left"'
    ):
        hg.axis("x", place=hg.Place(side="left"))
    with pytest.raises(ValueError, match='Ticks every: "0 hours" steps by 0; give a count of 1'):
        hg.Ticks(every="0 hours")._spec()
    with pytest.raises(ValueError, match="TickLabels rotation: expected degrees from -90"):
        hg.TickLabels(rotation=[0, 270])
    with pytest.raises(ValueError, match='Swatch size: a rect swatch takes "fill", "stroke", or'):
        hg.Swatch(type="rect", fill="#eee", size=4)


def test_scales_scope_the_chart_as_the_short_forms_do():
    from herceg._chart import axis_scope

    settings = {"x": hg.AxisOptions(scope="chart"), "scales": {"x": hg.Scale(scope="panel")}}
    assert axis_scope(settings, "x") == "panel"
    assert axis_scope({"scales": {"y": {"scope": "row"}}}, "y") == "row"
    assert axis_scope({"x": {"scope": "column"}}, "x") == "column"
    with pytest.raises(ValueError, match="Chart navigator: moves the x scale every panel shares"):
        hg.Chart(
            WEEK,
            panels=[hg.Panel(id="a"), hg.Panel(id="b")],
            scales={"x": hg.Scale(scope="panel")},
            navigator=True,
        )


def test_axes_with_layers_and_other_sides_render():
    chart = hg.Chart(
        WEEK,
        width=640,
        height=320,
        time_zone="UTC",
        x=hg.AxisOptions(ticks=hg.Ticks(every="6 hours"), format=hg.Format(time="%H:%M")),
        guides=[
            hg.axis(
                "x",
                layers=[
                    hg.TickLayer(
                        id="day",
                        ticks=hg.Ticks(every="day"),
                        format=hg.Format(time="%b %-d"),
                        labels=hg.TickLabels(row=1),
                    )
                ],
            ),
            hg.axis("y", place=hg.Place(side="right")),
        ],
    ).line(x="t", y="v")
    svg = chart.to_svg()
    assert ">06:00<" in svg and ">Sep 29<" in svg
    assert chart.to_pdf()[:5] == b"%PDF-"


def test_legends_and_colorbars_render():
    sites = hg.Chart(
        {"t": [0, 1, 0, 1], "site": ["A", "A", "B", "B"], "v": [1, 2, 3, 4]},
        width=480,
        height=300,
        legend=hg.LegendOptions(columns=2, title="Sites", place=hg.Place(side="bottom")),
    ).line(x="t", y="v", series="site")
    assert ">Sites<" in sites.to_svg()
    cells = hg.Chart(
        {"x": [0, 1, 0, 1], "y": ["a", "a", "b", "b"], "v": [-8.55, 2, 5, 12.3]},
        width=480,
        height=300,
        guides=[hg.colorbar(title="Gain", format=hg.Format(number="+.0f"))],
    ).heatmap(x="x", y="y", color="v")
    svg = cells.to_svg()
    assert ">Gain<" in svg and ">+10<" in svg and 'y1="1"' in svg


def test_a_legend_lists_a_scale_s_declared_domain_whatever_its_marks_draw():
    domain = ["Adelie", "Chinstrap", "Gentoo"]
    rows = {"x": [1, 2, 3], "y": [1, 2, 3], "species": ["Gentoo", "Chinstrap", "Gentoo"]}
    for guides in ([hg.legend(include=[{"scale": "color"}])], None):
        chart = hg.Chart(
            rows, scales={"color": hg.OrdinalScale(domain=domain)}, guides=guides
        ).line(x="x", y="y", series="species", color="species")
        root = ET.fromstring(chart.to_svg())
        texts = [node.text for node in root.iter("{http://www.w3.org/2000/svg}text")]
        assert [text for text in texts if text in domain] == domain


def test_guides_naming_a_mark_show_it_whatever_its_legend_setting():
    cells = hg.Chart(
        {"x": [0, 1, 0, 1], "y": [0, 0, 1, 1], "v": [1, 2, 3, 4]},
        width=480,
        height=300,
        guides=[hg.colorbar(title="Gain", scale=hg.ScaleRef(mark="h", channel="color"))],
    ).heatmap(x="x", y="y", color="v", id="h", legend=False)
    assert ">Gain<" in cells.to_svg()
    data = {"t": [0, 1, 0, 1], "site": ["A", "A", "B", "B"], "v": [1, 2, 3, 4]}
    # A color splitting series is the series' colors: either channel names them.
    for channel in ["color", "series"]:
        chart = hg.Chart(
            data,
            width=480,
            height=300,
            guides=[
                hg.legend(title="Sites", include=[hg.ScaleRef(mark="curves", channel=channel)])
            ],
        ).line(x="t", y="v", color="site", id="curves")
        svg = chart.to_svg()
        assert ">Sites<" in svg and ">A<" in svg and ">B<" in svg
    lone = hg.Chart(
        data,
        width=480,
        height=300,
        guides=[hg.legend(include=[hg.ScaleRef(mark="curves", channel="size")])],
    ).line(x="t", y="v", color="site", id="curves")
    with pytest.raises(Exception, match='mark "curves" has no "size" scale; name one it has'):
        lone.to_svg()


@pytest.mark.contract("annotation.legend.entries.python")
def test_annotations_listed_by_their_labels_are_legend_entries():
    data = {"t": [0, 1, 0, 1], "site": ["A", "A", "B", "B"], "v": [1, 2, 3, 4]}
    chart = (
        hg.Chart(data, width=480, height=300)
        .line(x="t", y="v", series="site")
        .rule(y=2.5, label="SLO", legend=True)
        .region(x1=0.2, x2=0.4, label="Maintenance", legend=True)
    )
    spec = spec_of(chart)
    assert [mark.get("legend") for mark in spec["marks"]] == [None, True, True]
    svg = chart.to_svg()
    assert ">SLO<" in svg and ">Maintenance<" in svg
    # Listed by its label, an annotation needs one.
    with pytest.raises(hg.ChartError) as raised:
        hg.Chart(data).line(x="t", y="v").rule(y=2, legend=True)
    assert raised.value.path == "marks[1].legend"
    assert "rule legend: True lists the rule by its label; give it a label" in str(raised.value)


@pytest.mark.contract("legend.composition.python")
def test_legends_include_scales_and_marks_and_append_entries_of_your_own():
    data = {"t": [0, 1, 0, 1], "site": ["A", "A", "B", "B"], "v": [1, 2, 3, 4]}
    goal = hg.LegendEntry(key="goal", label="Goal", swatch=hg.Swatch(type="line", stroke="#000"))
    only_a = hg.LegendEntry(
        key="only-a",
        label="Site A",
        targets=[hg.LegendTarget(mark="curves", field="site", values=["A"])],
    )
    chart = hg.Chart(
        data,
        width=480,
        height=300,
        scales={"sites": hg.OrdinalScale()},
        legend=hg.LegendOptions(entries=[goal, only_a]),
        guides=[hg.legend(include=[hg.ScaleRef(scale="sites"), hg.MarkRef(mark="floor")])],
    )
    sites = hg.Encodings(color=hg.Channel(field="site", scale="sites"))
    chart.line(x="t", y="v", id="curves", encode=sites).rule(y=2, label="Floor", id="floor")
    spec = spec_of(chart)
    assert spec["legend"]["entries"][1]["targets"] == [
        {"mark": "curves", "field": "site", "values": ["A"]}
    ]
    assert spec["guides"][0]["include"] == [{"scale": "sites"}, {"mark": "floor"}]
    svg = chart.to_svg()
    assert ">Goal<" in svg and ">Site A<" in svg and ">Floor<" in svg
    # Keys are each entry's own.
    twice = hg.LegendOptions(
        entries=[hg.LegendEntry(key="a", label="A"), hg.LegendEntry(key="a", label="B")]
    )
    with pytest.raises(hg.ChartError) as raised:
        hg.Chart(data, legend=twice).line(x="t", y="v").to_spec()
    assert raised.value.path == "legend.entries[1].key"
    assert 'legend.entries[1].key: "a" is the key of another' in str(raised.value)


@pytest.mark.contract("axis.bands.order.python")
def test_a_category_axis_takes_its_bands_order_from_its_domain():
    sales = {"region": ["North", "South", "East", "West"], "revenue": [1, 2, 3, 4]}
    listed = ["West", "Central", "North"]
    chart = hg.Chart(sales, x=hg.AxisOptions(domain=listed)).bar(x="region", y="revenue")
    assert chart.to_spec()[0]["x"] == {"domain": listed}
    # Listed first, Central keeping its band without rows, the others after.
    drawn = re.findall(r">(North|South|East|West|Central)</text>", chart.to_svg())
    assert drawn == ["West", "Central", "North", "South", "East"]
    assert hg.Scale(domain=("b", "a"))._spec() == {"domain": ["b", "a"]}
    # Names of a subclass of str (NumPy's) are written as str.
    written = hg.AxisOptions(domain=np.array(["b", "a"]))._spec()["domain"]
    assert written == ["b", "a"] and all(type(name) is str for name in written)
    refused = {
        'AxisOptions domain[1]: "a" is listed twice; list each category once': {
            "domain": ["a", "a"]
        },
        "AxisOptions domain[1]: expected a category's name, or None for the missing category; "
        "received 2": {"domain": ["a", 2]},
        'AxisOptions domain: lists categories, which order an axis of categories; a "linear" '
        "axis takes (low, high), such as (0, 100)": {"type": "linear", "domain": ["a"]},
    }
    for message, options in refused.items():
        with pytest.raises(hg.ChartError) as raised:
            hg.AxisOptions(**options)._spec()
        assert str(raised.value) == message
    # Two ends cannot order categories; categories cannot bound numbers.
    with pytest.raises(hg.ChartError, match=r"x\.domain: the axis shows categories"):
        hg.Chart(sales, x=hg.AxisOptions(domain=(0, 3))).bar(x="region", y="revenue").to_svg()
    with pytest.raises(hg.ChartError, match=r"y\.domain: the axis shows numbers or times"):
        hg.Chart(sales, y=hg.AxisOptions(domain=["a"])).bar(x="region", y="revenue").to_svg()


@pytest.mark.contract("axis.bands.order.rows.python")
def test_a_category_axis_takes_its_bands_order_from_the_rows():
    import pandas as pd

    sales = pd.DataFrame(
        {"region": ["North", "South", "East", "West"], "revenue": [1, 4, 2, 3]}
    ).astype({"region": "category"})
    ranked = sales.sort_values("revenue", ascending=False)
    chart = hg.Chart(ranked, x=hg.AxisOptions(order="rows")).bar(x="region", y="revenue")
    assert chart.to_spec()[0]["x"] == {"order": "rows"}
    # The bars ranked by value, as the rows come; without it, the categories'
    # own order (pandas sorts them).
    drawn = re.findall(r">(North|South|East|West)</text>", chart.to_svg())
    assert drawn == ["South", "West", "East", "North"]
    plain = hg.Chart(ranked).bar(x="region", y="revenue")
    assert re.findall(r">(North|South|East|West)</text>", plain.to_svg()) == [
        "East",
        "North",
        "South",
        "West",
    ]
    assert hg.Scale(order="rows")._spec() == {"order": "rows"}
    # The band order is one setting: a domain list, or the rows'.
    refused = {
        'AxisOptions order: "rows" orders bands by the rows, and domain lists them; give one': {
            "order": "rows",
            "domain": ["a"],
        },
        'AxisOptions order: expected "rows"; received "value"': {"order": "value"},
        'AxisOptions order: orders bands of categories, and a "linear" axis has none; drop order': {
            "type": "linear",
            "order": "rows",
        },
    }
    for message, options in refused.items():
        with pytest.raises(hg.ChartError) as raised:
            hg.AxisOptions(**options)
        assert str(raised.value) == message
    with pytest.raises(hg.ChartError) as raised:
        hg.Scale(order="rows", domain=["a"])
    assert str(raised.value).startswith('Scale order: "rows" orders bands by the rows')
    with pytest.raises(hg.ChartError) as raised:
        hg.Chart(
            ranked, x=hg.AxisOptions(domain=["East"]), scales={"x": hg.Scale(order="rows")}
        ).bar(x="region", y="revenue").to_spec()
    assert raised.value.path == "scales.x.order"
    assert str(raised.value) == (
        'scales.x.order: "rows" orders bands by the rows, and x.domain lists them; give one'
    )
    for chart, path in [
        (hg.Chart(ranked, y=hg.AxisOptions(order="rows")), "y.order"),
        (hg.Chart(ranked, scales={"y": hg.Scale(order="rows")}), "scales.y.order"),
    ]:
        with pytest.raises(hg.ChartError) as raised:
            chart.bar(x="region", y="revenue").to_svg()
        assert (str(raised.value), raised.value.path) == (
            f"chart {path}: the axis shows numbers or times; drop order",
            path,
        )


def test_time_axes_write_their_first_label_whole_unless_told_not_to():
    def x_labels(chart: hg.Chart) -> list[str]:
        root = ET.fromstring(chart.to_svg())
        return [
            "".join(text.itertext())
            for text in root.iter("{http://www.w3.org/2000/svg}text")
            if text.get("text-anchor") == "middle"
        ]

    whole = hg.Chart(WEEK, time_zone="UTC", locale="en-US").line(x="t", y="v")
    assert x_labels(whole)[0] == "Sep 28, 2026, 00:00"
    off = hg.Chart(
        WEEK,
        time_zone="UTC",
        locale="en-US",
        guides=[hg.axis("x", labels=hg.TickLabels(context=False))],
    ).line(x="t", y="v")
    assert spec_of(off)["guides"][0]["labels"] == {"context": False}
    assert x_labels(off)[0] == "Sep 28"
    # Whole, the first label meets the next ("06:00"), which is left blank.
    assert x_labels(off)[2:] == x_labels(whole)[1:]
    with pytest.raises(
        hg.ChartError, match=r'^TickLabels context: expected True or False; received "yes"$'
    ):
        hg.TickLabels(context="yes")  # type: ignore[arg-type]
