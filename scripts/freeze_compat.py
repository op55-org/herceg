"""The Python half of scripts/freeze-compat.mjs, which runs it once in
python/'s uv environment and reads its JSON from stdout:

    python freeze_compat.py < request.json

The request names the specs to check against the shipped JSON Schema
(``specs``). The answer holds what Python writes: ``to_spec()`` of every
drawing contract case with a builder, the web chart's payload (as
``herceg.web.payload`` and as the Streamlit component write it) and its
inline fragment, the tags that load ``herceg.web``'s script, and each
spec's schema verdict.
"""

import base64
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

import jsonschema

import herceg as hg
from herceg import web
from herceg.streamlit import _payload as streamlit_payload

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = json.loads((ROOT / "packages/herceg/test/fixtures/contracts.json").read_text())
SCHEMA = json.loads((ROOT / "packages/herceg/spec.schema.json").read_text())


def built(value: Any) -> Any:
    """``value`` with each ``{"hg": name, "args": ...}`` made into herceg's ``name``,
    and each ``{"dict": [[key, value], ...]}`` into a dict of those entries, as
    python/tests/test_contracts.py builds them."""
    if isinstance(value, dict):
        if "hg" in value:
            return getattr(hg, value["hg"])(**built(value["args"]))
        if "dict" in value:
            return {built(key): built(item) for key, item in value["dict"]}
        return {key: built(item) for key, item in value.items()}
    if isinstance(value, list):
        return [built(item) for item in value]
    return value


def encoded(buffers: list[bytes]) -> list[str]:
    return [base64.b64encode(buffer).decode("ascii") for buffer in buffers]


def contract_specs() -> list[dict[str, Any]]:
    """What ``to_spec()`` writes for each drawing case with a builder, as written."""
    made = []
    for case in CONTRACTS["cases"]:
        if "code" in case or "builder" not in case:
            continue
        builder = case["builder"]
        chart = hg.Chart(CONTRACTS["data"], **built(builder.get("chart", {})))
        for call in builder["calls"]:
            getattr(chart, call["method"])(**built(call["args"]))
        spec, buffers = chart.to_spec()
        made.append({"name": case["name"], "spec": spec, "buffers": encoded(buffers)})
    return made


def example_specs() -> dict[str, Any]:
    """Build the same typed examples as the Python replay."""
    sys.path.insert(0, str(ROOT / "python" / "tests"))
    from compat_charts import examples

    made = {}
    for key, chart in examples().items():
        spec, buffers = chart.to_spec()
        made[key] = {"spec": spec, "buffers": encoded(buffers)}
    return made


def web_chart() -> hg.Chart:
    """A chart whose fragment tells the page of every event: it brushes, selects
    rows, hides series, and nears its limits."""
    chart = hg.Chart(
        {"x": [0, 1, 2, 3], "y": [1.0, 3.0, 2.0, 4.0], "g": ["a", "a", "b", "b"]},
        title="Frozen",
        width=400,
        height=200,
        legend=True,
        brush="x",
        limits={"x": hg.ViewLimits(extent=(0, 3), edge=True)},
        row_selection=hg.SelectionBinding("picked"),
        renderer="svg",
    )
    chart.line(x="x", y="y", color="g")
    return chart


def streamlit_bytes(chart: hg.Chart) -> bytes:
    """The payload the Streamlit component sends, with its events and data epoch,
    as ``herceg.streamlit.chart`` makes it."""
    spec, buffers = chart.to_spec()
    epoch = hashlib.sha256(json.dumps(spec.get("data"), sort_keys=True).encode())
    for buffer in buffers:
        epoch.update(buffer)
    return streamlit_payload(spec, buffers, ["select", "rowSelection"], epoch.hexdigest()[:16])


def main() -> None:
    request = json.load(sys.stdin)
    validator = jsonschema.Draft202012Validator(SCHEMA)
    chart = web_chart()
    spec, buffers = chart.to_spec()
    answer = {
        "python": contract_specs(),
        "examples": example_specs(),
        "web": {"spec": spec, "buffers": encoded(buffers)},
        "payload": base64.b64encode(web.payload(chart)).decode("ascii"),
        "streamlit": base64.b64encode(streamlit_bytes(chart)).decode("ascii"),
        "fragment": str(web.fragment(chart, id="frozen")),
        "assets": str(web.assets("/assets/")),
        "assetDirectory": str(web.manifest().directory),
        "valid": [validator.is_valid(spec) for spec in request["specs"]],
    }
    json.dump(answer, sys.stdout)


main()
