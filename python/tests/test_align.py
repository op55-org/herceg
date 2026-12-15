"""Alignment groups: charts naming a group line up their plots, live and in
one PDF; the engine lines them up, so these check what the spec carries."""

import pytest

import herceg as hg

DATA = {"t": [0.0, 1.0, 2.0], "gate": [40.0, 55.0, 48.0], "hall": [400.0, 620.0, 510.0]}


def test_a_group_name_or_an_align_with_sides():
    spec, _ = hg.Chart(DATA, align="ops").line(x="t", y="gate").to_spec()
    assert spec["align"] == "ops"
    rows = hg.Chart(DATA, align=hg.Align("kpis", sides=("top", "bottom"))).bar(x="t", y="gate")
    assert rows.to_spec()[0]["align"] == {"group": "kpis", "sides": ["top", "bottom"]}
    # Left and right are the default, written as the name alone.
    columns = hg.Chart(DATA, align=hg.Align("ops", sides=["left", "right"]))
    assert columns.line(x="t", y="gate").to_spec()[0]["align"] == "ops"
    assert "align" not in hg.Chart(DATA).line(x="t", y="gate").to_spec()[0]


@pytest.mark.parametrize(
    ("make", "message"),
    [
        (
            lambda: hg.Chart(DATA, align=3).to_spec(),
            'Chart align: expected a group name or hg.Align(...); received 3; give align="ops"',
        ),
        (
            lambda: hg.Chart(DATA, align="").to_spec(),
            'Chart align: expected a group name; received ""; name the group the charts '
            'share, such as "ops"',
        ),
        (
            lambda: hg.Align("ops", sides=("left", "x")),
            'Align sides[1]: expected "left", "right", "top", or "bottom"; received "x"; '
            "name the plot's edges, not its axes",
        ),
        (
            lambda: hg.Align("ops", sides=("top", "top")),
            'Align sides: names "top" twice; list each side once',
        ),
    ],
)
def test_refusals_name_the_option(make, message):
    with pytest.raises(hg.ChartError) as refused:
        make()
    assert str(refused.value) == message


def test_charts_of_a_group_export_to_one_pdf():
    named = {"labels": {"at": "last", "place": {"outside": True, "room": 64}}}
    upper = hg.Chart(DATA, align="ops").line(x="t", y=["gate", "hall"], **named)
    lower = hg.Chart(DATA, align="ops").line(x="t", y="gate")
    assert hg.to_pdf([upper, lower]).startswith(b"%PDF")


def test_grouped_pdf_keeps_axes_that_fit_the_shared_margins():
    def pair(width, room):
        axis = hg.AxisOptions(room=room)
        chart = hg.Chart(
            DATA, width=width, height=200, align="ops", legend=False, y=axis, y_right=axis
        )
        return chart.line(x="t", y="gate").line(x="t", y="hall", axis="right")

    narrow = pair(220, 42)
    wide = pair(640, 86)
    # The wide page leaves 32 px between the group's margins on the narrow
    # page. Both axes fit those margins without taking any more space.
    report = hg.to_pdf([wide, narrow], report=True).reports[1]
    assert report.omitted_axes == ()
    assert report == narrow.omissions() == narrow.to_svg(report=True).reports[0]
