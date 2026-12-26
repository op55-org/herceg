"""The spec's JSON Schema (packages/herceg/spec.schema.json), which specs tests
write are checked against."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import jsonschema

SCHEMA = json.loads(
    (Path(__file__).parents[2] / "packages" / "herceg" / "spec.schema.json").read_text()
)
#: Shared by the tests: ``jsonschema.validate`` checks the whole schema again on each call.
VALIDATOR = jsonschema.Draft202012Validator(SCHEMA)

#: Whether each definition takes each value it was asked of, by the definition and the value's JSON.
_taken: dict[tuple[str, str], bool] = {}


def _ref(validator: Any, ref: str, instance: Any, schema: Any) -> Iterator[Any]:
    asked = ref, json.dumps(instance)
    if asked not in _taken:
        errors = VALIDATOR.VALIDATORS["$ref"](validator, ref, instance, schema)
        _taken[asked] = next(errors, None) is None
    if not _taken[asked]:
        yield jsonschema.ValidationError(f"{ref} refuses it")


def _any_of(validator: Any, schemas: list[Any], instance: Any, _schema: Any) -> Iterator[Any]:
    if all(next(validator.descend(instance, one), None) is not None for one in schemas):
        yield jsonschema.ValidationError("no form takes it")


#: ``VALIDATOR``, but only for whether a spec is taken. ``VALIDATOR`` words every
#: error of every form of a mark for each spec it refuses; of thousands of specs
#: that differ by an option, this asks each definition of each value once.
_ANSWERS = jsonschema.validators.extend(
    jsonschema.Draft202012Validator, {"$ref": _ref, "anyOf": _any_of}
)(SCHEMA)


def refusal(spec: Any) -> str | None:
    """Why the schema refuses ``spec``, or None where it takes it."""
    spec = json.loads(json.dumps(spec))
    if _ANSWERS.is_valid(spec):
        return None
    error = jsonschema.exceptions.best_match(VALIDATOR.iter_errors(spec))
    return f"{error.json_path}: {error.message[:200]}"


def refused(spec: Any) -> bool:
    """Whether the schema refuses ``spec``, without the time saying why takes."""
    return not _ANSWERS.is_valid(spec)
