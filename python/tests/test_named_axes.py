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


def novi(width=640):
    chart = hg.Chart(MONTHS, width=width, height=320, y_axes=[hg.NamedYAxis("rate", side="right")])
    chart.bar(x="month", y="revenue")
    chart.line(x="month", y="orders", axis="right")
    chart.line(x="month", y="rate", axis="rate")
    return chart


def test_a_chart_with_a_third_axis_writes_the_engines_spec():
    spec, _ = novi().to_spec()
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
    svg = novi().to_svg()
    for label in (">70,000<", ">52<", ">0.032<"):
        assert label in svg
    narrow = novi(width=200).to_svg(report=True)
    assert narrow.reports[0].omitted_axes == ("rate",)
    assert ">0.032<" not in narrow.output
    assert novi().to_svg(report=True).reports[0].omitted_axes == ()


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

    live = LiveChart(novi())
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
        LiveChart(novi(), {"y_axes": []})
    LiveChart(novi(), {"y_axes": [hg.NamedYAxis("rate", side="left")]})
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


def test_a_widget_refuses_declarations_leaving_marks_on_no_axis_and_sends_nothing():
    pytest.importorskip("anywidget")
    from herceg._live import LiveChart

    widget = novi().widget()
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
