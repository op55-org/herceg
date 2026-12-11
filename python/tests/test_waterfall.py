"""Waterfalls: a running total carried across positions, each row a step."""

import pandas as pd
import pytest

import herceg as hg

ACCOUNTS = pd.DataFrame(
    {
        "stage": ["Open", "Costs", "Subtotal", "Sales", "Close"],
        "amount": [100.0, -30.0, None, 5.0, None],
        "role": ["absolute", "relative", "total", "relative", "total"],
    }
)


def test_waterfalls_send_their_fields_and_options():
    chart = hg.waterfall(
        ACCOUNTS,
        x="stage",
        y="amount",
        measure="role",
        total_color="#555555",
        connectors=False,
        labels={"value": "both"},
    )
    spec, _ = chart.to_spec()
    assert spec["marks"] == [
        {
            "type": "waterfall",
            "x": "stage",
            "y": "amount",
            "measure": "role",
            "totalColor": "#555555",
            "connectors": False,
            "labels": {"value": "both"},
            "data": "data",
        }
    ]
    # The measure's column travels with the others.
    assert set(spec["data"]["data"]["columns"]) == {"stage", "amount", "role"}


def test_waterfalls_draw_their_steps_and_balances():
    svg = hg.waterfall(ACCOUNTS, x="stage", y="amount", measure="role", labels=True).to_svg()
    for text in ("100", "-30", "70", "+5", "75", "Increase or unchanged", "Total or reset"):
        assert text in svg


def test_a_category_y_lays_the_steps_along_y():
    spec, _ = hg.Chart(ACCOUNTS).waterfall(x="amount", y="stage").to_spec()
    assert spec["marks"][0]["y"] == "stage"
    assert "<svg" in hg.Chart(ACCOUNTS).waterfall(x="amount", y="stage").to_svg()


def test_waterfalls_draw_in_panels():
    chart = hg.Chart(ACCOUNTS)
    left, _ = chart.columns(2)
    left.panel("cash").waterfall("stage", "amount", measure="role")
    spec, _ = chart.to_spec()
    assert spec["marks"][0]["panel"] == "cash"


@pytest.mark.parametrize("axis", ["x", "y"])
def test_waterfalls_refuse_a_panels_own_rows_order(axis):
    data = pd.DataFrame(
        {
            "region": ["east", "east", "east", "west", "west", "west"],
            "name": ["a", "b", "c", "a", "b", "c"],
            "value": [1, 6, 2, 5, 3, 4],
        }
    ).sort_values("value", ascending=False)
    options = {"x": "name", "y": "value"} if axis == "x" else {"x": "value", "y": "name"}
    for scope in ("panel", "row", "column"):
        for settings, path in (
            ({axis: {"order": "rows", "scope": scope}}, f"{axis}.order"),
            ({"scales": {axis: hg.Scale(order="rows", scope=scope)}}, f"scales.{axis}.order"),
        ):
            with pytest.raises(hg.ChartError) as raised:
                hg.Chart(data, facet="region", **settings).waterfall(**options).to_spec()
            assert (str(raised.value), raised.value.path, raised.value.code) == (
                f"{path}: a waterfall's balances run in the chart's band order; "
                'use scope="chart" or no order',
                path,
                "unsupported",
            )
    for setting in ({"order": "rows", "scope": "chart"}, {"scope": "panel"}):
        hg.Chart(data, facet="region", **{axis: setting}).waterfall(**options).to_spec()
    chart = hg.Chart(
        data,
        panels=[hg.Panel(id="empty"), hg.Panel(id="steps", **{axis: {"order": "rows"}})],
    ).waterfall(**options, panel="steps")
    with pytest.raises(hg.ChartError) as raised:
        chart.to_spec()
    assert raised.value.path == f"panels[1].{axis}.order"
    # A subplot's list replaces the chart's rows order.
    hg.Chart(
        data,
        **{axis: {"order": "rows"}},
        panels=[hg.Panel(id="steps", **{axis: {"domain": ["c", "a", "b"]}})],
    ).waterfall(**options, panel="steps").to_spec()


@pytest.mark.parametrize(
    ("call", "message"),
    [
        # A category y lays the steps along y, their amounts along x.
        (lambda c: c.waterfall("role", "stage"), "waterfall x: column 'role' holds category"),
        (lambda c: c.waterfall("stage", "amount", measure="amount"), "waterfall measure"),
        (
            lambda c: c.waterfall("amount", "stage", orient="x"),
            'waterfall orient: "x" makes y the amounts',
        ),
        (
            lambda c: c.waterfall("stage", "amount", labels={"value": "sum"}),
            'waterfall labels value: expected "step", "total", or "both"',
        ),
    ],
)
def test_waterfalls_refuse_columns_and_options_they_cannot_draw(call, message):
    with pytest.raises(hg.ChartError, match=message):
        call(hg.Chart(ACCOUNTS))


@pytest.mark.parametrize("option", ["series", "stack", "dodge"])
def test_waterfalls_refuse_bars_options_naming_what_to_do(option):
    with pytest.raises(TypeError, match=f"waterfall {option}: no such option; a waterfall"):
        hg.Chart(ACCOUNTS).waterfall("stage", "amount", **{option: True})


def test_data_errors_come_back_as_chart_errors():
    twice = pd.DataFrame({"stage": ["a", "a"], "amount": [1.0, 2.0]})
    with pytest.raises(hg.ChartError, match="rows 0 and 1 both stand at") as error:
        hg.waterfall(twice, x="stage", y="amount").to_svg()
    assert error.value.code == "field-type"
    odd = pd.DataFrame({"stage": ["a"], "amount": [1.0], "role": ["subtotal"]})
    with pytest.raises(hg.ChartError, match='holds "subtotal"'):
        hg.waterfall(odd, x="stage", y="amount", measure="role").to_svg()
