"""The version 1 corpus herceg 0.1.0 froze (test/compat/v0.1.0/, written by
scripts/freeze-compat.mjs), held to this release's JSON Schema: its specs are
what the schema covers, its refusals keep their verdict, and the drawing
contract cases' builders still write covered specs. The engine loads and
draws the corpus in packages/herceg/test/compat/replay.test.ts."""

import json
from pathlib import Path
from typing import Any

import pytest
from compat_charts import examples
from spec_schema import refusal, refused
from test_contracts import built

import herceg as hg

CORPUS = Path(__file__).parents[2] / "test" / "compat" / "v0.1.0"


def read(name: str) -> Any:
    return json.loads((CORPUS / name).read_text())


PYTHON = read("python.json")
EXAMPLES = examples()


@pytest.mark.parametrize("item", PYTHON["items"], ids=lambda item: item["name"])
def test_builders_write_covered_specs(item):
    # What Python writes now for these charts may differ from what 0.1.0 wrote.
    builder = item["builder"]
    if isinstance(builder, str):
        chart = EXAMPLES[builder]
    else:
        chart = hg.Chart(PYTHON["data"], **built(builder.get("chart", {})))
        for call in builder["calls"]:
            getattr(chart, call["method"])(**built(call["args"]))
    assert refusal(chart.to_spec()[0]) is None


def promised_specs() -> dict[str, dict[str, Any]]:
    """Every spec of the corpus that should draw, by where it is."""
    specs = {}
    for file in ("rows", "python", "columns", "additions", "keys", "aggregates", "slots"):
        for item in read(f"{file}.json")["items"]:
            if item.get("spec"):
                specs[f"{file} {item['name']}"] = item["spec"]
    for item in read("contracts.json")["items"]:
        if "draws" in item["expect"]:
            specs[f"contracts {item['name']}"] = item["spec"]
    for item in read("defaults.json")["items"]:
        for form in ("omitted", "given", "other"):
            specs[f"defaults {item['name']} {form}"] = item[form]
    for name, spec in read("cross-filter.json")["panels"].items():
        specs[f"cross-filter {name}"] = spec
    for item in read("omissions.json")["items"]:
        specs[f"omissions {item['reason']}"] = item["spec"]
    for item in read("payloads.json")["items"]:
        specs[f"payloads {item['name']}"] = item["spec"]
    return specs


def test_specs_that_draw_are_valid():
    assert [where for where, spec in promised_specs().items() if refused(spec)] == []


def test_refusals_keep_their_schema_verdict():
    # A later release may lift a refusal of a valid spec, if it is of one unsupported.
    refusals = [
        (f"contracts {item['name']}", item["spec"], item["valid"])
        for item in read("contracts.json")["items"]
        if "refused" in item["expect"]
    ]
    refusals += [
        (f"rows {row['name']} {check['capability']}", row["spec"] | check["with"], check["valid"])
        for row in read("rows.json")["items"]
        if row["spec"]
        for check in row["checks"]
        if check["check"] == "refused"
    ]
    assert [where for where, spec, valid in refusals if refused(spec) == valid] == []
