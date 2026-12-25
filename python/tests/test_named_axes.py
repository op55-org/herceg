"""Value axes beyond y and y_right: the chart's ``y_axes``, which marks name
as their ``axis``, written as the engine's fixture writes them
(packages/herceg/test/fixtures/named-axes.json)."""

import json
import re
from pathlib import Path

import pytest

import herceg as hg

FIXTURE = json.loads(
    (
        Path(__file__).parents[2] / "packages" / "herceg" / "test" / "fixtures" / "named-axes.json"
    ).read_text()
)["spec"]
MONTHS = FIXTURE["data"]["data"]["columns"]


def three_axes(width=640):
    chart = hg.Chart(MONTHS, width=width, height=320, y_axes=[hg.NamedYAxis("rate", side="right")])
    chart.bar(x="month", y="revenue")
    chart.line(x="month", y="orders", axis="right")
    chart.line(x="month", y="rate", axis="rate")
    return chart


def test_a_chart_with_a_third_axis_writes_the_engines_spec():
    spec, _ = three_axes().to_spec()
    for name in ("width", "height", "yAxes", "marks"):
        assert spec[name] == FIXTURE[name], name
    # As dicts of the options too.
    chart = hg.Chart(MONTHS, y_axes=[{"name": "rate", "side": "right", "title": "Rate"}])
    assert chart.to_spec()[0]["yAxes"] == [
        {"name": "rate", "place": {"side": "right"}, "title": "Rate"}
    ]


def test_a_named_axis_takes_axis_options_and_panels_set_their_own():
    axis = hg.NamedYAxis(
        "rate",
        side="left",
        title="Rate",
        format=hg.Format(number=",.1%"),
        domain=(0, 0.05),
        grid=True,
    )
    chart = hg.Chart(
        MONTHS,
        y_axes=[axis],
        panels=[hg.Panel("a", y_axes={"rate": hg.AxisOptions(title="Rate in a")}), "b"],
    )
    chart.line(x="month", y="rate", axis="rate", panel="a")
    spec, _ = chart.to_spec()
    assert spec["yAxes"] == [
        {
            "name": "rate",
            "place": {"side": "left"},
            "domain": [0, 0.05],
            "title": "Rate",
            "grid": True,
            "format": {"number": ",.1%"},
        }
    ]
    assert spec["panels"][0]["yAxes"] == {"rate": {"title": "Rate in a"}}


def test_layout_cells_and_insets_set_their_own():
    chart = hg.Chart(MONTHS, y_axes=[hg.NamedYAxis("rate", side="right")])
    [cell] = chart.columns([1])
    main = cell.panel("main", y_axes={"rate": hg.AxisOptions(title="Rate")})
    main.line(x="month", y="rate", axis="rate")
    detail = main.inset("detail", y_axes={"rate": hg.AxisOptions(show=False)})
    detail.line(x="month", y="rate", axis="rate")
    spec, _ = chart.to_spec()
    assert [panel["yAxes"] for panel in spec["panels"]] == [
        {"rate": {"title": "Rate"}},
        {"rate": {"show": False}},
    ]
    [other] = hg.Chart(MONTHS).columns([1])
    with pytest.raises(hg.ChartError) as raised:
        other.panel("main", y_axes={"rate": hg.AxisOptions(title="Rate")})
    assert str(raised.value) == (
        'Chart panels[0] y_axes: the chart declares no value axis "rate" in y_axes; '
        "declare it in y_axes"
    )


def test_the_chart_draws_three_axes_and_reports_one_it_is_too_narrow_for():
    svg = three_axes().to_svg()
    for label in (">70,000<", ">52<", ">0.032<"):
        assert label in svg
    narrow = three_axes(width=200).to_svg(report=True)
    assert narrow.reports[0].omitted_axes == ("rate",)
    assert ">0.032<" not in narrow.output
    assert three_axes().to_svg(report=True).reports[0].omitted_axes == ()
    assert three_axes(width=100).omissions().omitted_axes == ("rate", "right", "left")


def test_axes_omitted_for_width_agree_before_and_after_laying_out_a_caption():
    chart = hg.Chart(
        {"x": [1, 2], "a": [0, 1001], "b": [0.31, 0.41]},
        width=110,
        height=100,
        legend=False,
        omission_caption=True,
    )
    chart.line(x="x", y="a")
    chart.line(x="x", y="b", axis="right")
    report = chart.omissions()
    assert report.omitted_axes == ("right",)
    assert chart.to_svg(report=True).reports == (report,)


def test_a_guide_refines_a_declared_axis_and_a_coordinate_names_the_axis_its_mark_is_on():
    chart = hg.Chart(
        MONTHS,
        y_axes=[hg.NamedYAxis("rate", side="right")],
        guides=[hg.axis("rate", ticks=3, line=True)],
    )
    chart.line(x="month", y=hg.DataPosition(field="rate", scale="rate"), axis="rate")
    chart.rule(y=hg.DataPosition(0.025, scale="rate"), axis="rate")
    # A vertical rule's span runs along y.
    chart.rule(
        x=hg.DataPosition("Feb"),
        axis="rate",
        span=(hg.DataPosition(0.02, scale="rate"), hg.DataPosition(0.03, scale="rate")),
    )
    spec, _ = chart.to_spec()
    assert spec["guides"] == [{"type": "axis", "scale": "rate", "ticks": 3, "line": True}]
    assert ">0.030<" in chart.to_svg()
    # A matching side is the declared one; another is refused.
    hg.Chart(
        MONTHS,
        y_axes=[hg.NamedYAxis("rate", side="right")],
        guides=[hg.axis("rate", place=hg.Place(side="right"))],
    ).line(x="month", y="rate", axis="rate").to_spec()


@pytest.mark.parametrize(
    ("make", "code", "path", "message"),
    [
        (
            lambda: hg.Chart(MONTHS).line(x="month", y="rate", axis="rate"),
            "unknown-reference",
            "marks[0].axis",
            'line axis: unknown value axis "rate"; use "left" or "right", or declare it in y_axes',
        ),
        (
            lambda: hg.NamedYAxis("y_right", side="right"),
            "invalid-option",
            "name",
            'NamedYAxis name: "y_right" is the right y axis\' scale; give the value axis '
            "another name",
        ),
        (
            lambda: hg.NamedYAxis("rate", side="top"),
            "invalid-option",
            "side",
            'NamedYAxis side: a value axis goes on the left or the right; give "left" or '
            '"right"; received "top"',
        ),
        (
            lambda: hg.Chart(
                MONTHS,
                y_axes=[hg.NamedYAxis("rate", side="right"), {"name": "rate", "side": "left"}],
            ),
            "invalid-option",
            "y_axes[1].name",
            'Chart y_axes[1] name: "rate" is declared at y_axes[0] already, on the right; '
            "give this value axis another name",
        ),
        (
            lambda: hg.Chart(
                MONTHS,
                y_axes=[hg.NamedYAxis("rate", side="right")],
                scales={"rate": hg.Scale(type="linear")},
            ),
            "invalid-option",
            "y_axes[0].name",
            'Chart y_axes[0] name: "rate" names a scale of the chart\'s scales too; give the '
            "value axis another name",
        ),
        (
            lambda: hg.Chart(
                MONTHS,
                y_axes=[hg.NamedYAxis("rate", side="right")],
                panels=[hg.Panel("a", y_axes={"rates": hg.AxisOptions(title="x")})],
            ),
            "unknown-reference",
            "panels[0].y_axes.rates",
            'Chart panels[0] y_axes: the chart declares no value axis "rates" in y_axes; '
            'name one of "rate"',
        ),
        (
            lambda: hg.Chart(MONTHS, y_axes=[hg.NamedYAxis("rate", side="right")]).bar(
                x="revenue", y="month", axis="rate"
            ),
            "invalid-option",
            None,
            'bar axis: horizontal bars have no value axis "rate"; drop axis',
        ),
        (
            lambda: (
                hg.Chart(
                    MONTHS,
                    y_axes=[hg.NamedYAxis("rate", side="right")],
                    guides=[hg.axis("rate", place=hg.Place(side="left"))],
                )
                .line(x="month", y="rate", axis="rate")
                .to_spec()
            ),
            "invalid-option",
            "guides[0].place.side",
            'guides[0].place.side: value axis "rate" is on the right, as y_axes[0].side says; '
            "change its side there to move it, or drop place here",
        ),
        (
            lambda: hg.Chart(MONTHS, guides=[hg.axis("rate")]).line(x="month", y="rate").to_spec(),
            "invalid-option",
            "guides[0].scale",
            'guides[0].scale: expected "x", "y", "y_right", a value axis of y_axes, or a '
            'position scale of the chart\'s scales; received "rate"',
        ),
        (
            lambda: (
                hg.Chart(MONTHS, y_axes=[hg.NamedYAxis("rate", side="right")])
                .line(x="month", y=hg.DataPosition(field="rate", scale="rate"))
                .to_spec()
            ),
            "unknown-reference",
            "marks[0].y.scale",
            'chart marks[0].y.scale: value axis "rate" of y_axes places the y of marks on it; '
            'give the mark axis="rate"',
        ),
    ],
)
def test_refusals(make, code, path, message):
    with pytest.raises(hg.ChartError) as raised:
        make()
    assert str(raised.value) == message
    assert raised.value.code == code
    if path is not None:
        assert raised.value.path == path


DROPPED = (
    'widget.update y_axes: the line at marks[2] is on value axis "rate", which these y_axes '
    "do not declare; keep it in y_axes, or make a new chart"
)


def test_live_updates_refuse_declarations_leaving_marks_or_subplots_on_no_axis():
    from herceg._live import LiveChart

    live = LiveChart(three_axes())
    before = live.to_spec()
    # Declarations a mark's axis is not among are refused before anything changes.
    for y_axes in ([], [hg.NamedYAxis("rates", side="right")], None):
        with pytest.raises(hg.ChartError) as raised:
            live.update({"y_axes": y_axes})
        assert str(raised.value) == DROPPED
        assert (raised.value.code, raised.value.path, raised.value.mark) == (
            "unknown-reference",
            "y_axes",
            2,
        )
    assert live.to_spec() == before
    # Declarations keeping it are taken.
    message = live.update({"y_axes": [hg.NamedYAxis("rate", side="left", title="Rate")]})
    assert message is not None
    assert message[0]["options"]["yAxes"] == [
        {"name": "rate", "place": {"side": "left"}, "title": "Rate"}
    ]
    # A chart made again under declarations an update gave, as an express
    # chart is from new rows, is checked against them: its marks are new.
    with pytest.raises(hg.ChartError, match=re.escape(DROPPED)):
        LiveChart(three_axes(), {"y_axes": []})
    LiveChart(three_axes(), {"y_axes": [hg.NamedYAxis("rate", side="left")]})
    # A subplot's own settings of an axis keep it declared too.
    chart = hg.Chart(
        MONTHS,
        y_axes=[hg.NamedYAxis("rate", side="right")],
        panels=[hg.Panel("a", y_axes={"rate": hg.AxisOptions(title="Rate in a")}), "b"],
    )
    chart.line(x="month", y="orders", panel="a")
    with pytest.raises(hg.ChartError) as raised:
        LiveChart(chart).update({"y_axes": []})
    assert str(raised.value) == (
        'widget.update y_axes: panels[0] sets value axis "rate", which these y_axes do not '
        "declare; keep it in y_axes, or make a new chart"
    )


def test_live_limits_must_keep_a_declared_value_axis():
    from herceg._live import LiveChart

    limits = {"y_axes": {"rate": hg.ViewLimits(extent=(0, 1))}}
    live = LiveChart(hg.Chart(MONTHS).line(x="month", y="orders"))
    before = live.to_spec()
    with pytest.raises(hg.ChartError) as error:
        live.update({"limits": limits})
    assert (error.value.code, error.value.path) == ("unknown-reference", "limits.y_axes.rate")
    assert live.to_spec() == before
    axes = [hg.NamedYAxis("rate", side="right")]
    live.update({"limits": limits, "y_axes": axes})
    live.update({"limits": None, "y_axes": []})

    chart = hg.Chart(MONTHS, y_axes=axes, panels=[hg.Panel("a", limits=limits)])
    chart.line(x="month", y="orders", panel="a")
    live = LiveChart(chart)
    before = live.to_spec()
    with pytest.raises(hg.ChartError) as error:
        live.update({"y_axes": []})
    assert error.value.path == "panels[0].limits.y_axes.rate"
    assert live.to_spec() == before
    with pytest.raises(hg.ChartError, match="no value axis"):
        LiveChart(chart, {"y_axes": []})


def test_a_widget_refuses_declarations_leaving_marks_on_no_axis_and_sends_nothing():
    pytest.importorskip("anywidget")
    from herceg._live import LiveChart

    widget = three_axes().widget()
    sent = []
    widget.comm.send = lambda data=None, buffers=None, **_: sent.append(data)
    declared = widget.get_state()["_chart"]["spec"]["yAxes"]
    with pytest.raises(hg.ChartError, match=re.escape(DROPPED)):
        widget.update(y_axes=[])
    assert sent == []
    assert widget.get_state()["_chart"]["spec"]["yAxes"] == declared
    widget.update(y_axes=[hg.NamedYAxis("rate", side="left")])
    assert [data["content"]["options"] for data in sent] == [
        {"yAxes": [{"name": "rate", "place": {"side": "left"}}]}
    ]
    # The chart made again from new rows keeps those declarations: marks
    # on another axis are refused, and nothing changes.
    other = hg.Chart(MONTHS, y_axes=[hg.NamedYAxis("other", side="right")])
    other.line(x="month", y="rate", axis="other")
    with pytest.raises(hg.ChartError) as raised:
        LiveChart(other, widget._live.overrides, widget._live.rules)
    assert str(raised.value) == (
        'widget.update y_axes: the line at marks[0] is on value axis "other", which these '
        "y_axes do not declare; keep it in y_axes, or make a new chart"
    )


def test_views_and_limits_of_a_named_axis_are_options_by_name():
    chart = hg.Chart(
        MONTHS,
        y_axes=[hg.NamedYAxis("rate", side="right")],
        zoom="xy",
        viewport=hg.Viewport(y_axes={"rate": (0.02, 0.03)}),
        limits={"x": hg.ViewLimits(), "y_axes": {"rate": hg.ViewLimits(extent=(0, 0.1))}},
    )
    chart.line(x="month", y="rate", axis="rate")
    spec, _ = chart.to_spec()
    assert spec["viewport"] == {"yAxes": {"rate": [0.02, 0.03]}}
    assert spec["interaction"]["limits"] == {"x": {}, "yAxes": {"rate": {"extent": [0.0, 0.1]}}}
    with pytest.raises(hg.ChartError, match=r"limits y_axes: expected a dict; received \["):
        hg.Chart(MONTHS, limits={"y_axes": [hg.ViewLimits()]}).to_spec()
    with pytest.raises(hg.ChartError, match=r"limits y_axes rate: expected an hg.ViewLimits"):
        hg.Chart(MONTHS, limits={"y_axes": {"rate": (0, 1)}}).to_spec()
    with pytest.raises(hg.ChartError, match=r"Viewport y_axes\['rate'\]"):
        hg.Chart(MONTHS, viewport=hg.Viewport(y_axes={"rate": "high"})).to_spec()


def test_express_charts_take_value_axes_with_their_views_and_marks_on_them():
    import herceg.express as hx

    chart = hx.barplot(
        MONTHS,
        x="month",
        y="revenue",
        y_axes=[hg.NamedYAxis("rate", side="right", title="Rate")],
        zoom="xy",
        brush="xy",
        viewport=hg.Viewport(y_axes={"rate": (0.02, 0.03)}),
        selection=hg.BrushSelection(y=(0.022, 0.026), y_scale="rate"),
        limits={"y_axes": {"rate": hg.ViewLimits(extent=(0, 0.05))}},
    )
    chart.line(data=MONTHS, x="month", y="rate", axis="rate")
    spec, _ = chart.to_spec()
    assert spec["yAxes"] == [{"name": "rate", "place": {"side": "right"}, "title": "Rate"}]
    assert spec["viewport"] == {"yAxes": {"rate": [0.02, 0.03]}}
    assert spec["selection"] == {
        "kind": "brush",
        "x": None,
        "y": [0.022, 0.026],
        "lasso": None,
        "yScale": "rate",
    }
    assert spec["interaction"]["limits"] == {"yAxes": {"rate": {"extent": [0.0, 0.05]}}}
    assert [mark.get("axis") for mark in spec["marks"]] == [None, None, "rate"]
    # A plot drawn in a panel of a chart is on the chart's axes; the panel's
    # marks may be on any of them.
    host = hg.Chart(MONTHS, y_axes=[hg.NamedYAxis("rate", side="right")])
    left, right = host.columns(2)
    sales = left.panel("sales")
    right.panel("other")
    with pytest.raises(hg.ChartError, match="barplot y_axes: sets the whole chart") as refused:
        hx.barplot(MONTHS, x="month", y="revenue", panel=sales, y_axes=[])
    assert refused.value.path == "y_axes"
    hx.barplot(MONTHS, x="month", y="revenue", panel=sales)
    sales.line(data=MONTHS, x="month", y="rate", axis="rate")
    marks = host.to_spec()[0]["marks"]
    assert [(mark["panel"], mark.get("axis")) for mark in marks][-1] == ("sales", "rate")


def test_reports_name_views_brushes_pointers_and_labels_of_a_named_axis():
    from herceg import _events as ev

    # Views: those of y_axes by name, times on those the browser names.
    when = [1_767_225_600_000, 1_767_312_000_000]
    view = {"x": None, "y": None, "yRight": None, "yAxes": {"rate": [0.02, 0.03], "at": when}}
    decoded = ev.decode_viewport({**view, "time": ["at"]})
    assert decoded.y_axes == {"rate": (0.02, 0.03), "at": tuple(map(ev._time, when, [True] * 2))}
    assert ev.checked("viewport", {**view, "time": ["at"]})["yAxes"] == view["yAxes"]
    event = ev.decode_viewport_event(
        {
            "viewRevision": 1,
            "revision": 2,
            "cause": "wheel",
            "scales": [
                {"scale": "rate", "instance": "", "time": False, "panels": [""], "view": [0, 1]}
            ],
            "views": [{"panel": "", **view, "time": []}],
        }
    )
    assert event.scales == (hg.ScaleView("rate", "", ("",), (0, 1)),)
    assert event.views[""].y_axes["rate"] == (0.02, 0.03)
    # Brushes on a named axis say which, both ways.
    brush = {"kind": "brush", "x": None, "y": [0.01, 0.02], "lasso": None, "time": []}
    named = {**brush, "yScale": "rate"}
    assert ev.decode_selection(named) == hg.BrushSelection(y=(0.01, 0.02), y_scale="rate")
    assert ev.encode_selection(hg.BrushSelection(y=(0.01, 0.02), y_scale="rate")) == named
    assert ev.checked("select", named)["yScale"] == "rate"
    assert not ev.same_values(ev.checked("select", named), ev.checked("select", brush))
    with pytest.raises(hg.ChartError, match="BrushSelection y_scale: expected the name"):
        ev.encode_selection(hg.BrushSelection(y=(0, 1), y_scale=""))
    # Pointers read their place on it; its tick labels are targets.
    box = {"x": 0, "y": 0, "width": 1, "height": 1}
    read = ev.decode_input_event(
        {
            "cause": "pointer",
            "revision": 1,
            "pointer": {
                "x": 10,
                "y": 20,
                "panel": "",
                "inPlot": True,
                "values": {"x": 1.5, "yRight": 30, "yAxes": {"rate": 0.02, "due": 1.7e12}},
                "time": ["due"],
            },
            "target": {
                "kind": "axisLabel",
                "panel": "",
                "scale": "rate",
                "layer": "major",
                "value": 0.02,
                "category": None,
                "text": "2%",
                "box": box,
            },
        }
    )
    due = ev._time(1.7e12, True)
    assert dict(read.pointer.values) == {"x": 1.5, "y_right": 30, "rate": 0.02, "due": due}
    assert read.target.scale == "rate"


def test_moves_and_readings_on_a_named_axis_name_it():
    from herceg import _events as ev

    pytest.importorskip("anywidget")
    chart = three_axes()
    chart.rule(y=0.025, axis="rate", id="target", drag=True)
    widget = chart.widget()
    moves, hovers = [], []
    widget.on_item_move(moves.append)
    widget.on_hover(hovers.append)
    # A rule dragged on the rate says so, as its axis names it; one on y says nothing.
    move = {
        "key": '["target",0]',
        "markId": "target",
        "position": {"y": 0.027},
        "phase": "commit",
        "cause": "pointer",
        "revision": 1,
        "time": [],
        "axis": "rate",
    }
    widget._handle_custom_msg({"type": "move", "event": move}, [])
    widget._handle_custom_msg({"type": "move", "event": {**move, "axis": None}}, [])
    assert [(m.axis, m.position) for m in moves] == [
        ("rate", hg.ItemPosition(y=0.027)),
        (None, hg.ItemPosition(y=0.027)),
    ]
    with pytest.raises(ValueError, match="expected an item move"):
        ev.decode_item_move({**move, "axis": ""})
    # A reading along y says which scale its value is on, in Python's names.
    reading = {
        "axis": "y",
        "value": 0.021,
        "time": False,
        "label": "2.1%",
        "points": [
            {
                "mark": 2,
                "markId": None,
                "key": '[2,"rate"]',
                "label": "rate",
                "row": 0,
                "value": 0.021,
                "text": "2.1%",
            }
        ],
    }
    for scale in ("rate", "yRight", None):
        event = {"cause": "pointer", "revision": 1, "pointer": None, "target": None}
        widget._handle_custom_msg(
            {"type": "hover", "event": {**event, "inspection": {**reading, "scale": scale}}}, []
        )
    assert [hover.inspection.scale for hover in hovers] == ["rate", "y_right", None]
    with pytest.raises(ValueError, match="scale is a value axis' name"):
        ev.decode_input_event({**event, "inspection": {**reading, "scale": 3}})


def test_a_widget_sets_and_reads_views_of_a_named_axis_by_name():
    pytest.importorskip("anywidget")
    widget = three_axes().widget()
    sent = []
    widget.comm.send = lambda data=None, buffers=None, **_: sent.append(data)
    widget.set_viewport(y_axes={"rate": (0.02, 0.03)})
    assert sent[-1]["content"]["viewport"] == {"yAxes": {"rate": [0.02, 0.03]}, "time": []}
    widget.set_viewport(hg.Viewport(y=(0, 9), y_axes={"rate": None}))
    assert sent[-1]["content"]["viewport"] == {
        "x": None,
        "y": [0, 9],
        "yRight": None,
        "yAxes": {"rate": None},
        "time": [],
    }
    # What a browser refuses comes back in Python's spelling.
    errors = []
    widget.on_error(errors.append)
    info = {
        "code": "unknown-reference",
        "message": 'setViewport yAxes "rate": no mark is drawn on it; drop it',
        "path": 'yAxes["rate"]',
    }
    widget._handle_custom_msg({"type": "error", "request": 1, "error": info, "origin": "A"}, [])
    assert (str(errors[0]), errors[0].path) == (
        'widget.set_viewport y_axes["rate"]: no mark is drawn on it; drop it',
        'y_axes["rate"]',
    )


def test_a_view_of_a_named_axis_holding_times_goes_both_ways_as_datetimes():
    from datetime import datetime, timedelta

    from herceg import _events as ev

    pytest.importorskip("anywidget")
    start = datetime(2026, 1, 1)
    rows = {"x": [0, 1, 2], "due": [start + timedelta(hours=h) for h in range(3)]}
    chart = hg.Chart(rows, y_axes=[hg.NamedYAxis("due", side="right")], zoom="y")
    chart.line(x="x", y="due", axis="due")
    widget = chart.widget()
    sent = []
    widget.comm.send = lambda data=None, buffers=None, **_: sent.append(data)
    shown = (start + timedelta(minutes=30), start + timedelta(minutes=90))
    widget.set_viewport(y_axes={"due": shown})
    # In epoch milliseconds, the axis named as times.
    viewport = sent[-1]["content"]["viewport"]
    assert viewport["time"] == ["due"]
    assert [ev._time(end, True) for end in viewport["yAxes"]["due"]] == list(shown)
    # Streamlit's state reads the browser's report of it as datetimes too.
    pytest.importorskip("streamlit")
    import herceg.streamlit as hst

    view = {"x": None, "y": None, "yRight": None, "yAxes": viewport["yAxes"], "time": ["due"]}
    state = hst._state({"viewport": {**view, "panels": {"": view}}})
    assert state.viewport == hg.Viewport(y_axes={"due": shown})
    assert state.panel_viewports[""].y_axes == {"due": shown}
