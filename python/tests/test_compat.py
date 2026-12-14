"""The version 1 corpus herceg 0.1.0 froze (test/compat/v0.1.0/, written by
scripts/freeze-compat.mjs), replayed by this release's Python: its specs
are what the JSON Schema covers, the drawing contract cases' builders still
write covered version 1 specs, and pages' event details still decode. The
engine loads and draws the corpus in packages/herceg/test/compat/replay.test.ts."""

import json
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from compat_charts import examples

import herceg as hg
from herceg import web

ROOT = Path(__file__).parents[2]
CORPUS = ROOT / "test" / "compat" / "v0.1.0"
SCHEMA = jsonschema.Draft202012Validator(
    json.loads((ROOT / "packages" / "herceg" / "spec.schema.json").read_text())
)


def read(name: str) -> Any:
    return json.loads((CORPUS / name).read_text())


def built(value: Any) -> Any:
    """``value`` with each ``{"hg": name, "args": ...}`` made into herceg's ``name``,
    and each ``{"dict": [[key, value], ...]}`` into a dict of those entries."""
    if isinstance(value, dict):
        if "hg" in value:
            return getattr(hg, value["hg"])(**built(value["args"]))
        if "dict" in value:
            return {built(key): built(item) for key, item in value["dict"]}
        return {key: built(item) for key, item in value.items()}
    if isinstance(value, list):
        return [built(item) for item in value]
    return value


PYTHON = read("python.json")
EXAMPLES = examples()


@pytest.mark.parametrize("item", PYTHON["items"], ids=lambda item: item["name"])
def test_builders_write_covered_specs_of_version_1(item):
    # What 0.1.0 wrote loads in the engine (replay.test.ts); what Python writes
    # now for the same charts may differ, but stays a covered version 1 spec.
    builder = item["builder"]
    if isinstance(builder, str):
        chart = EXAMPLES[builder]
    else:
        chart = hg.Chart(PYTHON["data"], **built(builder.get("chart", {})))
        for call in builder["calls"]:
            getattr(chart, call["method"])(**built(call["args"]))
    spec, _ = chart.to_spec()
    assert spec["version"] == item["spec"]["version"] == 1
    assert spec["generator"] == {"name": "herceg", "version": hg.__version__, "language": "python"}
    assert SCHEMA.is_valid(spec)


def promised_specs() -> list[tuple[str, dict[str, Any]]]:
    """Every spec of the corpus that should draw, by where it is."""
    specs = [
        (f"rows {row['name']}", row["spec"]) for row in read("rows.json")["items"] if row["spec"]
    ]
    specs += [
        (f"contracts {case['name']}", case["spec"])
        for case in read("contracts.json")["items"]
        if "draws" in case["expect"]
    ]
    specs += [(f"python {item['name']}", item["spec"]) for item in PYTHON["items"]]
    for item in read("defaults.json")["items"]:
        specs += [
            (f"defaults {item['name']} {form}", item[form])
            for form in ("omitted", "given", "other")
        ]
    specs += [
        (f"cross-filter {name}", spec) for name, spec in read("cross-filter.json")["panels"].items()
    ]
    specs += [(f"columns {item['name']}", item["spec"]) for item in read("columns.json")["items"]]
    specs += [
        (f"additions {item['name']}", item["spec"]) for item in read("additions.json")["items"]
    ]
    for name in ("keys.json", "aggregates.json", "slots.json"):
        specs += [
            (f"{name} {item['name']}", item["spec"])
            for item in read(name)["items"]
            if "spec" in item
        ]
    specs += [
        (f"omissions {item['reason']}", item["spec"]) for item in read("omissions.json")["items"]
    ]
    specs += [(f"payloads {item['name']}", item["spec"]) for item in read("payloads.json")["items"]]
    return specs


@pytest.mark.parametrize(
    ("where", "spec"), promised_specs(), ids=lambda value: value if isinstance(value, str) else ""
)
def test_specs_that_draw_are_valid(where, spec):
    # Covered: valid against the JSON Schema of version 1, as the promise asks.
    assert SCHEMA.is_valid(spec), where


@pytest.mark.parametrize(
    "case",
    [case for case in read("contracts.json")["items"] if "refused" in case["expect"]],
    ids=lambda case: case["name"],
)
def test_refusals_keep_their_schema_verdict(case):
    # Which refusals are of valid specs, which a later release may lift if unsupported.
    assert SCHEMA.is_valid(case["spec"]) == case["valid"]


def rows_refusals() -> list[tuple[str, dict[str, Any], bool]]:
    """Each capability row's refusal: its spec with the options the check replaces."""
    return [
        (f"{row['name']} {check['capability']}", {**row["spec"], **check["with"]}, check["valid"])
        for row in read("rows.json")["items"]
        if row["spec"]
        for check in row["checks"]
        if check["check"] == "refused"
    ]


@pytest.mark.parametrize(("where", "spec", "valid"), rows_refusals())
def test_rows_refusals_keep_their_schema_verdict(where, spec, valid):
    assert SCHEMA.is_valid(spec) == valid, where


EVENTS = read("events.json")["events"]


def test_page_events_decode_as_python_reads_them():
    # Experimental at 0.1, frozen for reference: what a page posts back.
    click = web.input_event(EVENTS["herceg:click"])
    assert (click.target.row, click.target.series) == (2, '[0,"b"]')
    assert [point.label for point in click.inspection.points] == ["b"]
    select = web.select_event(EVENTS["herceg:select"])
    assert (select.selection.x, select.phase) == ((0.5, 1.5), "commit")
    viewport = web.viewport_event(EVENTS["herceg:viewport"])
    assert viewport.views[""].x == (1, 2)
    edge = web.edge(EVENTS["herceg:edge"])
    assert (edge.scale, edge.side, edge.domain) == ("x", "start", (0, 1))
    assert web.visibility(EVENTS["herceg:visibility"]).hidden == ("b",)
