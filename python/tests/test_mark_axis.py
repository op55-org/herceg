"""Marks refuse axes that do not exist, before serialization or rendering."""

import inspect

import pytest

import herceg as hg

DATA = {"x": [1, 2], "y": [3, 4], "c": ["A", "B"], "low": [1, 2], "high": [5, 6]}
CASES = {
    "line": {"x": "x", "y": "y"},
    "area": {"x": "x", "y": "y"},
    "bar": {"x": "c", "y": "y"},
    "point": {"x": "x", "y": "y"},
    "candlestick": {"x": "x", "open": "low", "high": "high", "low": "low", "close": "y"},
    "errorbar": {"x": "x", "y1": "low", "y2": "high"},
    "rug": {"x": "x"},
    "segment": {"x": "x", "y": ("low", "high")},
    "histogram": {"x": "x"},
    "boxplot": {"x": "c", "y": "y"},
    "boxen": {"x": "c", "y": "y"},
    "violin": {"x": "c", "y": "y"},
    "waterfall": {"x": "c", "y": "y"},
    "rule": {"y": 2},
    "region": {"y1": 1, "y2": 2},
    "text": {"x": 1, "y": 2, "label": "Note"},
}


@pytest.mark.contract("mark.axis.unknown.python")
def test_every_mark_with_axis_refuses_an_unknown_value():
    accepting = {
        name
        for name, method in inspect.getmembers(hg.Chart, inspect.isfunction)
        if not name.startswith("_") and "axis" in inspect.signature(method).parameters
    }
    assert accepting == CASES.keys()
    for kind, options in CASES.items():
        chart = hg.Chart(DATA)
        with pytest.raises(hg.ChartError) as raised:
            getattr(chart, kind)(**options, axis="right2", id="measure")
        assert str(raised.value) == (
            f'{kind} axis: unknown value axis "right2"; use "left" or "right", or declare it in '
            "y_axes"
        )
        assert raised.value.code == "unknown-reference"
        assert raised.value.path == "marks[0].axis"
        assert raised.value.mark == "measure"
        assert chart.to_spec()[0]["marks"] == []


@pytest.mark.parametrize("axis", [None, "left", "right"])
def test_existing_axes_are_accepted(axis):
    for kind, options in CASES.items():
        getattr(hg.Chart(DATA), kind)(**options, axis=axis).to_spec()


def test_novis_line_and_the_high_level_helper_refuse_right2_until_y_axes_declares_it():
    rows = {"month": ["Jan", "Feb"], "rate": [1, 2]}
    for make in [hg.Chart(rows).line, lambda **options: hg.line(rows, **options)]:
        with pytest.raises(hg.ChartError, match='line axis: unknown value axis "right2"'):
            make(x="month", y="rate", axis="right2")
    declared = [hg.NamedYAxis("right2", side="right")]
    hg.Chart(rows, y_axes=declared).line(x="month", y="rate", axis="right2").to_spec()
    hg.line(rows, x="month", y="rate", axis="right2", y_axes=declared).to_spec()
