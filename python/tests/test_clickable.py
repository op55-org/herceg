"""``clickable=``: the items a click callback acts on, as the spec writes
them, the columns sent for them, and what charts and widgets refuse. Which
items the pointer shows over is the browser's (click-cursor.test.ts)."""

import pytest

import herceg as hg
import herceg.express as hx

ORDERS = {
    "t": [0.0, 1.0, 2.0],
    "v": [3.0, 4.0, 5.0],
    "open": [1.0, 0.0, 1.0],
    "region": ["N", "S", "N"],
}


def orders(**options):
    """A chart of the orders' points (id "orders") and a rule (id "limit")."""
    return hg.Chart(ORDERS, **options).point(x="t", y="v", id="orders").rule(y=4.0, id="limit")


def test_true_rules_and_nothing_as_the_spec_writes_them():
    assert orders(clickable=True).to_spec()[0]["interaction"] == {"clickable": True}
    assert "interaction" not in orders(clickable=False).to_spec()[0]
    assert "interaction" not in orders(clickable=[]).to_spec()[0]
    spec, _ = orders(
        clickable=[
            hg.Clickable("orders", where=hg.col("open") == 1),
            hg.Clickable("orders", item=("N", hg.MissingCategory(field="region"), (0, 10))),
            hg.Clickable("orders", series=None),
            hg.Clickable("orders", series=hg.SeriesPair("v", "N")),
            hg.Clickable("limit"),
        ]
    ).to_spec()
    assert spec["interaction"] == {
        "clickable": [
            {"mark": "orders", "where": ["==", ["field", "open"], 1]},
            {"mark": "orders", "item": ["N", {"missing": "region"}, [0, 10]]},
            {"mark": "orders", "series": None},
            {"mark": "orders", "series": {"field": "v", "value": "N"}},
            {"mark": "limit"},
        ]
    }


def test_the_columns_rules_test_are_sent():
    sent = lambda chart: sorted(chart.to_spec()[0]["data"]["data"]["columns"])  # noqa: E731
    assert sent(orders()) == ["t", "v"]
    assert sent(orders(clickable=[hg.Clickable("orders", where=hg.col("open") == 1)])) == [
        "open",
        "t",
        "v",
    ]


def test_a_network_reads_its_nodes_or_its_links():
    links = {"from": ["ann", "bob"], "to": ["bob", "cy"], "kind": ["a", "b"]}
    nodes = {"name": ["ann", "bob", "cy"], "team": ["x", "y", "x"]}

    def network(*rules):
        chart = hg.Chart(links, clickable=list(rules))
        return chart.graph("from", "to", nodes=nodes, node="name", id="net")

    spec, _ = network(hg.Clickable("net", table="nodes", where=hg.col("team") == "x")).to_spec()
    assert spec["interaction"]["clickable"] == [
        {"mark": "net", "where": ["==", ["field", "team"], "x"], "table": "nodes"}
    ]
    assert "team" in spec["data"][spec["marks"][0]["nodes"]]["columns"]
    spec, _ = network(hg.Clickable("net", table="links", where=hg.col("kind") == "b")).to_spec()
    assert "kind" in spec["data"]["data"]["columns"]
    with pytest.raises(hg.ChartError) as refused:
        network(hg.Clickable("net", where=hg.col("kind") == "b")).to_spec()
    assert str(refused.value) == (
        "Chart clickable[0] table: a network's where reads its nodes or its links; "
        'give table="nodes" or "links"'
    )
    assert refused.value.path == "clickable[0].table"
    with pytest.raises(hg.ChartError, match=r"clickable\[0\] where: no column 'team'"):
        network(hg.Clickable("net", table="links", where=hg.col("team") == "x")).to_spec()
    with pytest.raises(hg.ChartError, match="says what where reads; give where, or drop table"):
        network(hg.Clickable("net", table="links")).to_spec()


@pytest.mark.parametrize(
    ("clickable", "message", "path"),
    [
        (
            "yes",
            'Chart clickable: expected True, False, or a list of hg.Clickable; received "yes"',
            "clickable",
        ),
        (
            [{"mark": "orders"}],
            "Chart clickable[0]: expected an hg.Clickable; received {'mark': 'orders'}",
            "clickable[0]",
        ),
        (
            [hg.Clickable("orders", item="N")],
            "Chart clickable[0] item: expected the parts of the item's key after the mark's; "
            'received "N"',
            "clickable[0].item",
        ),
        (
            [hg.Clickable("orders", item=({"missing": "region"},))],
            "Chart clickable[0] item[0]: expected a name, a number, None, a bin's (from, to), "
            "or hg.MissingCategory(field=column); received {'missing': 'region'}",
            "clickable[0].item[0]",
        ),
        (
            [hg.Clickable("orders", series=3)],
            "Chart clickable[0] series: expected a string, None, or an hg.SeriesPair; received 3",
            "clickable[0].series",
        ),
        (
            [hg.Clickable("orders", series=hg.SeriesPair(1, "North"))],
            "Chart clickable[0] series: expected hg.SeriesPair(column, value), a value a string "
            "or None; received SeriesPair(field=1, value='North')",
            "clickable[0].series",
        ),
        (
            [hg.Clickable("orders", series=hg.SeriesPair("v", 3))],
            "Chart clickable[0] series: expected hg.SeriesPair(column, value), a value a string "
            "or None; received SeriesPair(field='v', value=3)",
            "clickable[0].series",
        ),
        (
            [hg.Clickable("orders", where="open")],
            "Chart clickable[0] where: expected a condition such as hg.col('open') == 1; "
            'received "open"',
            "clickable[0].where",
        ),
        (
            [hg.Clickable("orders", table="edges", where=hg.col("open") == 1)],
            'Chart clickable[0] table: expected "nodes" or "links"; received "edges"',
            "clickable[0].table",
        ),
    ],
)
def test_malformed_rules_are_refused_where_given(clickable, message, path):
    with pytest.raises(hg.ChartError) as refused:
        orders(clickable=clickable)
    assert str(refused.value) == message
    assert refused.value.path == path


def test_rules_naming_what_the_chart_lacks_are_refused_with_its_marks():
    with pytest.raises(hg.ChartError) as refused:
        orders(clickable=[hg.Clickable("order")]).to_spec()
    assert str(refused.value) == (
        'Chart clickable[0] mark: no mark has id "order"; give the id of one of the chart\'s marks'
    )
    assert refused.value.code == "unknown-reference"
    with pytest.raises(hg.ChartError) as refused:
        orders(clickable=[hg.Clickable("orders", where=hg.col("shut") == 1)]).to_spec()
    assert str(refused.value) == (
        "Chart clickable[0] where: no column 'shut'; the data has 't', 'v', 'open', 'region'"
    )
    assert (refused.value.code, refused.value.path) == ("unknown-field", "clickable[0].where")
    # Conditions are typed as the browser's compiler types them.
    with pytest.raises(hg.ChartError) as refused:
        orders(clickable=[hg.Clickable("orders", where=hg.col("v"))]).to_spec()
    assert str(refused.value) == (
        "Chart clickable[0] where: expected a true or false condition; received a number expression"
    )
    assert refused.value.path == "clickable[0].where"
    with pytest.raises(
        hg.ChartError, match="compares number with string; give both sides one type"
    ):
        orders(clickable=[hg.Clickable("orders", where=hg.col("v") == "open")]).to_spec()
    with pytest.raises(hg.ChartError, match='mark "limit" draws no data\'s rows; drop where'):
        orders(clickable=[hg.Clickable("limit", where=hg.col("open") == 1)]).to_spec()
    with pytest.raises(hg.ChartError, match="only a network's rules say which table"):
        orders(
            clickable=[hg.Clickable("orders", table="links", where=hg.col("open") == 1)]
        ).to_spec()


def test_helpers_and_express_take_it():
    bars = hg.bar(ORDERS, x="region", y="v", id="bars", clickable=[hg.Clickable("bars")])
    assert bars.to_spec()[0]["interaction"] == {"clickable": [{"mark": "bars"}]}
    plot = hx.stripplot(ORDERS, x="region", y="v", clickable=True)
    assert plot.to_spec()[0]["interaction"] == {"clickable": True}
    # Express marks have no ids for rules to name.
    with pytest.raises(hg.ChartError, match="the chart's marks have no ids: give a mark an id"):
        hx.stripplot(ORDERS, x="region", y="v", clickable=[hg.Clickable("points")]).to_spec()


def test_a_widget_updates_it_with_the_columns_it_sent():
    pytest.importorskip("anywidget")
    chart = orders(clickable=[hg.Clickable("orders", where=hg.col("open") == 1)])
    widget = chart.widget()
    sent = []
    widget.on_msg(lambda _, content, buffers: sent.append(content))
    # Messages to the browser go through `send`; record them.
    messages = []
    widget.send = lambda content, buffers=None: messages.append(content)
    widget.update(clickable=[hg.Clickable("orders", where=hg.col("open") == 0)])
    assert messages[-1]["options"] == {
        "interaction": {"clickable": [{"mark": "orders", "where": ["==", ["field", "open"], 0]}]}
    }
    widget.update(clickable=None)
    assert messages[-1]["options"] == {"interaction": None}
    with pytest.raises(hg.ChartError) as refused:
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("region") == "N")])
    assert str(refused.value) == (
        "widget.update clickable: where reads column 'region', which the chart did not send; "
        "give the chart this clickable when it is made"
    )
    with pytest.raises(hg.ChartError, match='no mark has id "nope"'):
        widget.update(clickable=[hg.Clickable("nope")])


def test_a_widget_checks_rules_through_derived_tables():
    pytest.importorskip("anywidget")
    open_orders = hg.derive(ORDERS).filter(hg.col("v") > 0)
    chart = hg.Chart(open_orders).point(x="t", y="v", id="orders")
    widget = chart.widget()
    widget.send = lambda content, buffers=None: None
    # The filter sent only the columns the points read, and v, which it tests.
    with pytest.raises(hg.ChartError) as refused:
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("open") == 1)])
    assert str(refused.value) == (
        "widget.update clickable: where reads column 'open', which the chart did not send; "
        "give the chart this clickable when it is made"
    )
    assert (refused.value.code, refused.value.path) == ("unknown-field", "clickable[0].where")
    widget.update(clickable=[hg.Clickable("orders", where=hg.col("v") > 3)])
    # And types their conditions as the chart does.
    with pytest.raises(hg.ChartError, match="received a number expression"):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("v"))])


def test_a_widget_checks_rules_against_the_chart_it_was_made_of():
    pytest.importorskip("anywidget")
    chart = orders()
    widget = chart.widget()
    widget.send = lambda content, buffers=None: None
    # Marks added to the chart later are not the widget's, nor are the columns they read.
    chart.point(x="t", y="open", id="later")
    with pytest.raises(hg.ChartError) as refused:
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("open") == 1)])
    assert "where reads column 'open', which the chart did not send" in str(refused.value)
    with pytest.raises(hg.ChartError) as refused:
        widget.update(clickable=[hg.Clickable("later")])
    assert str(refused.value) == (
        'widget.update clickable[0] mark: no mark has id "later"; '
        "give the id of one of the chart's marks"
    )
    # Rules are written as the chart writes them, and refused alike.
    with pytest.raises(hg.ChartError, match=r"clickable\[0\] series: expected hg.SeriesPair"):
        widget.update(clickable=[hg.Clickable("orders", series=hg.SeriesPair("v", 3))])


def test_a_widget_checks_rules_through_calculated_columns_and_nested_sources():
    pytest.importorskip("anywidget")
    doubled = hg.derive(ORDERS).calculate("double", hg.col("v") * 2)
    labelled = hg.derive(doubled).calculate("v", "high")
    widget = hg.Chart(labelled).point(x="t", y="double", id="orders").widget()
    widget.send = lambda content, buffers=None: None
    widget.update(clickable=[hg.Clickable("orders", where=hg.col("v") == "high")])
    widget.update(clickable=[hg.Clickable("orders", where=hg.col("double") > 3)])
    with pytest.raises(hg.ChartError, match="compares string with number"):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("v") > 3)])
    with pytest.raises(
        hg.ChartError, match="where reads column 'region', which the chart did not send"
    ):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("region") == "N")])


def test_a_widget_does_not_convert_unused_columns_for_rule_checks():
    pytest.importorskip("anywidget")
    widget = (
        hg.Chart({"t": [0.0], "v": [1.0], "unused": [object()]})
        .point(x="t", y="v", id="orders")
        .widget()
    )
    widget.send = lambda content, buffers=None: None
    widget.update(clickable=[hg.Clickable("orders", where=hg.col("v") > 0)])
    with pytest.raises(
        hg.ChartError, match="where reads column 'unused', which the chart did not send"
    ):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("unused").is_missing())])
    with pytest.raises(hg.ChartError, match="no column 'unknown'"):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("unknown").is_missing())])


@pytest.mark.parametrize("values", [[0.0], ["N"]])
def test_adoption_refreshes_the_rule_schema_even_when_no_values_changed(values):
    pytest.importorskip("anywidget")
    from herceg._live import LiveChart

    def chart(data):
        return hg.Chart(data).point(x="t", y="v", id="orders")

    widget = chart({"t": [0.0], "v": [1.0], "old": [2.0]}).widget()
    widget.send = lambda content, buffers=None: None
    message = widget._live.adopt(LiveChart(chart({"t": values, "v": [1.0], "new": [2.0]})))
    assert (message is None) == (values == [0.0])

    widget.update(clickable=[hg.Clickable("orders", where=hg.col("t") == values[0])])
    with pytest.raises(hg.ChartError, match="no column 'old'"):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("old") > 0)])
    with pytest.raises(
        hg.ChartError, match="where reads column 'new', which the chart did not send"
    ):
        widget.update(clickable=[hg.Clickable("orders", where=hg.col("new") > 0)])
