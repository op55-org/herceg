"""The shared sum cases through Python builders and the bundled engine."""

import json
import math
import re
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

import herceg as hg
import herceg.express as hx
from herceg.express._numerics import estimate

CASES = json.loads(
    (Path(__file__).parents[2] / "packages/herceg/test/fixtures/aggregation-sums.json").read_text()
)


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_sum_builders_execute_with_missing_and_recorded_zero(case):
    values = [None if value is None else float(value) for value in case["values"]]
    data = pd.DataFrame({"g": ["g"] * len(values), "v": pd.Series(values, dtype=float)})
    finite = np.asarray(values, dtype=float)
    finite = finite[np.isfinite(finite)]
    expected = case["sum"]
    result = estimate(finite, "sum")
    assert math.isnan(result) if expected is None else result == expected

    grouped = hg.group_rows(data, by="g", s=("v", "sum"))
    totals = hg.row_totals(data, s=("v", "sum"))
    derived = hg.derive(data).aggregate(s=("v", "sum"))
    rolled = hg.derive(data).rolling(max(1, len(values)), s=("v", "sum"))
    for builder in (grouped, totals, derived, rolled):
        chart = hg.Chart(
            builder,
            fields=[hg.FieldDisplay(match="s", missing="MISSING")],
            x=hg.AxisOptions(show=False),
            y=hg.AxisOptions(show=False),
        )
        svg = chart.text(x=0, y=0, label=hg.Label(field="s")).to_svg()
        labels = re.findall(r"<text\b[^>]*>(.*?)</text>", svg)
        if not values and (builder is grouped or builder is rolled):
            assert labels == []
        else:
            assert len(labels) == (len(values) if builder is rolled else 1)
            want = "MISSING" if expected is None else str(expected)
            assert labels[-1] == want


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_express_sum_recipe_omits_groups_with_no_finite_values(case):
    values = [None if value is None else float(value) for value in case["values"]]
    data = pd.DataFrame({"g": ["sample"] * len(values) + ["other"], "v": [*values, 7.0]})
    chart = hx.barplot(data, x="g", y="v", estimator="sum", errorbar=None)
    stats = hx.statistics(chart)
    estimates = stats.tables["estimates"]
    actual = dict(zip(estimates["g"], estimates["v"], strict=True))
    assert actual == (
        {"other": 7.0} if case["sum"] is None else {"sample": case["sum"], "other": 7.0}
    )
    assert stats.dropped == sum(value is None or not math.isfinite(value) for value in values)


def test_rolling_sum_loses_its_last_finite_value():
    data = {"v": [None, 0, None, math.inf, None, 2, None, None]}
    rolled = hg.derive(data).rolling(2, s=("v", "sum"))
    chart = hg.Chart(
        rolled,
        fields=[hg.FieldDisplay(match="s", missing="MISSING")],
        x=hg.AxisOptions(show=False),
        y=hg.AxisOptions(show=False),
    )
    svg = chart.text(x=0, y=0, label=hg.Label(field="s")).to_svg()
    assert re.findall(r"<text\b[^>]*>(.*?)</text>", svg) == [
        "MISSING",
        "0",
        "0",
        "MISSING",
        "MISSING",
        "2",
        "2",
        "MISSING",
    ]
