// Tests of the spec schema's generation (scripts/generate-spec-schema.mjs)
// and of herceg's side of its agreement fixture
// (packages/herceg/test/fixtures/spec-schema.json); the schema's side is
// python/tests/test_spec_schema.py, which has the JSON Schema validator.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { root } from "./contracts/source.mjs";
import { SCHEMA_PATH, schemaText } from "./generate-spec-schema.mjs";
import { verdict } from "./spec-schema-cases.mjs";

const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const FIXTURE = read("packages/herceg/test/fixtures/spec-schema.json");
const SCHEMA = JSON.parse(readFileSync(SCHEMA_PATH, "utf8"));

test("the published schema is the one the spec's types make, the same each time", () => {
  const text = schemaText();
  assert.equal(
    text,
    readFileSync(SCHEMA_PATH, "utf8"),
    "run node scripts/generate-spec-schema.mjs",
  );
  assert.equal(schemaText(), text);
});

/** The object forms of mark `type`'s schema, as `$ref`s and unions lead to them. */
function markForms(type) {
  const forms = [];
  const visit = (schema) => {
    if (schema.$ref) return visit(SCHEMA.$defs[decodeURIComponent(schema.$ref.slice(8))]);
    if (schema.properties) {
      if (schema.properties.type?.const === type) forms.push(schema);
    } else for (const member of schema.anyOf ?? []) visit(member);
  };
  visit({ $ref: "#/$defs/MarkSpec" });
  return forms;
}

test("the defaults every surface proves are the schema's", () => {
  const { defaults } = read("test/contracts/fixtures/defaults.json");
  for (const { contract, mark, option, at, value } of defaults) {
    // The forms of the mark that take the option (a 2D histogram has no element).
    const properties = (
      at === "chart"
        ? [SCHEMA.$defs.ChartSpec.properties[option]]
        : markForms(mark.type).map((form) => form.properties[option])
    ).filter(Boolean);
    assert.ok(properties.length > 0, contract);
    for (const property of properties) assert.deepEqual(property.default, value, contract);
  }
});

test("the schema and the export guide list what the schema cannot say, and where it is stricter", () => {
  const guide = readFileSync(join(root, "docs/guide/export.md"), "utf8");
  for (const { id, text } of [...FIXTURE.unsaid, ...FIXTURE.stricter]) {
    assert.ok(SCHEMA.description.includes(text), id);
    assert.ok(guide.includes(text), `docs/guide/export.md lists ${id}`);
  }
});

test("validateSpec refuses each invalid spec at its path", () => {
  for (const { name, spec, path } of FIXTURE.invalid) {
    const said = verdict(spec);
    assert.equal(said.stage, "validate", name);
    assert.ok(
      said.path === path || said.message.startsWith(`${path}:`),
      `${name}: ${said.message}`,
    );
  }
});

test("herceg refuses each witness of what the schema cannot say, by its rule", () => {
  for (const { id, matches, witnesses } of FIXTURE.unsaid)
    for (const witness of witnesses) {
      const said = verdict(witness);
      assert.equal(said.ok, false, id);
      assert.ok(
        matches.some((pattern) => new RegExp(pattern).test(said.message)),
        `${id}: ${said.message}`,
      );
    }
  for (const { id, witness, place, places } of FIXTURE.stricter) {
    assert.equal(verdict(witness).ok, true, id);
    assert.ok(
      places.some((pattern) => new RegExp(`^(?:${pattern})$`).test(place)),
      `${id}: ${place} is none of its places`,
    );
  }
});
