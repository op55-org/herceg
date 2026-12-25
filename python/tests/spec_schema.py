"""The spec's JSON Schema (packages/herceg/spec.schema.json), which specs tests
write are checked against."""

import json
from pathlib import Path

import jsonschema

SCHEMA = json.loads(
    (Path(__file__).parents[2] / "packages" / "herceg" / "spec.schema.json").read_text()
)
#: Shared by the tests: ``jsonschema.validate`` checks the whole schema again on each call.
VALIDATOR = jsonschema.Draft202012Validator(SCHEMA)
