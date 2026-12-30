// Tests of the option lists' generation (scripts/generate-option-keys.mjs):
// the lists herceg ships (packages/herceg/src/options/names.ts, the names
// each function checks at once, and keys.ts, what charts check at every
// depth) are the ones its functions' types make; the names are those the
// keys take at the top; and the keys take every option the contract
// inventory (scripts/contracts/inventory.mjs) finds those types take, and
// check the settings it finds they hold, at any depth, but those api.json's
// `runtime` lists with the reason. With the API audit (spec options reach
// the functions' types), an option the spec gains is refused at run time
// until the shipped lists take it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { unpack } from "../packages/herceg/src/options/misfit.ts";
import { engineInventory } from "./contracts/inventory.mjs";
import { root } from "./contracts/source.mjs";
import {
  constantOf,
  describeOptions,
  GRID_NAMES_PATH,
  KEYS_PATH,
  NAMES_PATH,
  optionLists,
} from "./generate-option-keys.mjs";

const API = JSON.parse(readFileSync(join(root, "test/contracts/api.json"), "utf8"));

test("the shipped lists are the ones the functions' types make", () => {
  const { names, gridNames, keys } = optionLists();
  assert.equal(names, readFileSync(NAMES_PATH, "utf8"), "run npm run option-keys");
  assert.equal(gridNames, readFileSync(GRID_NAMES_PATH, "utf8"), "run npm run option-keys");
  assert.equal(keys, readFileSync(KEYS_PATH, "utf8"), "run npm run option-keys");
});

test("the shipped keys read back as the settings described, at every depth", async () => {
  // keys.ts is written compactly (positional settings, forms and tags by
  // place): read, each must be the description it was written from.
  const shipped = await import(KEYS_PATH);
  const { nodes, exports } = describeOptions();
  const index = (held) => (typeof held === "object" && held ? held.lazy : held);
  const made = (held) => (typeof held === "function" ? held() : held);
  const seen = new Map();
  const compare = (held, at, path) => {
    if (!at) return assert.ok(held === 0 || held === undefined, `${path}: holds settings`);
    const keys = unpack(made(held));
    assert.equal(typeof keys, "object", `${path}: holds no settings`);
    if (seen.get(at) === keys) return;
    seen.set(at, keys);
    const node = nodes[at - 1];
    if (node.each !== undefined || node.items !== undefined) {
      assert.equal(keys.options, undefined, `${path}: a record`);
      compare(keys.each, index(node.each), `${path}[*]`);
      compare(keys.items, index(node.items), `${path}[i]`);
    } else {
      const options = Object.keys(node.options).sort();
      assert.deepEqual(Object.fromEntries(keys.kinds), node.kinds, `${path}: kinds`);
      assert.deepEqual([...keys.options.keys()].sort(), options, path);
      for (const option of options)
        compare(keys.options.get(option), index(node.options[option]), `${path}.${option}`);
      const forms = new Map();
      node.forms?.forEach((form, i) => {
        for (const name of form.split(" "))
          if (name) forms.set(name, (forms.get(name) ?? 0) | (1 << i));
      });
      assert.deepEqual([...(keys.forms ?? [])].sort(), [...forms].sort(), `${path}: forms`);
    }
    assert.equal(keys.tag, node.tag?.name, `${path}: tag`);
    if (!node.tag) return;
    assert.deepEqual(Object.keys(keys.tagged).sort(), Object.keys(node.tag.by).sort(), path);
    for (const [value, by] of Object.entries(node.tag.by))
      compare(keys.tagged[value], index(by), `${path}(${value})`);
  };
  for (const { constant, node } of exports) compare(shipped[constant], node, constant);
});

test("each function's names are those its keys take at the top", async () => {
  const keys = await import(KEYS_PATH);
  const names = await import(NAMES_PATH);
  const exported = Object.keys(keys).filter(
    (name) => name.endsWith("_KEYS") && name !== "MARK_KEYS",
  );
  assert.deepEqual(
    Object.keys(names).sort(),
    exported.map((name) => name.replace(/_KEYS$/, "_NAMES")).sort(),
  );
  for (const name of exported) {
    const { options, kinds } = unpack(keys[name]);
    // With the kinds each takes, of a list's items by the keys alone.
    assert.deepEqual(
      names[name.replace(/_KEYS$/, "_NAMES")][0].trim().split(" "),
      [...options.keys()]
        .sort()
        .map((option) => `${option}:${kinds.get(option).replace(/l.*/, "l")}`),
      name,
    );
  }
  // The chart checks each mark function's options by its name.
  for (const [mark, held] of Object.entries(keys.MARK_KEYS))
    assert.equal(held, keys[`${constantOf(mark)}_KEYS`], mark);
  const others = ["AXIS", "COLORBAR", "LEGEND", "CHART", "PDF", "SNAPSHOT"].map(
    (name) => `${name}_KEYS`,
  );
  assert.deepEqual(
    Object.keys(keys.MARK_KEYS)
      .map((mark) => `${constantOf(mark)}_KEYS`)
      .sort(),
    exported.filter((name) => !others.includes(name)).sort(),
  );
});

test("the shipped lists take and check what the inventory finds the functions' types take", async () => {
  const shipped = await import(KEYS_PATH);
  const { factories, factoriesNested, chart } = engineInventory(root).options;
  // Options the shipped lists refuse, and settings they hold unchecked, that the types have.
  const differences = [];
  const made = (held) => (typeof held === "function" ? held() : held);
  // `keys` (shipped) against `options` and their settings (the inventory's), at `path`.
  const compare = (where, path, keys, options, nested = {}) => {
    unpack(keys);
    for (const option of Object.keys(options))
      if (!keys.options.has(option))
        differences.push(`${where} ${[...path, option].join(".")}: refused`);
    for (const [option, held] of Object.entries(nested)) {
      let inner = keys.options.get(option);
      if (inner === undefined) continue;
      inner = inner === 0 ? undefined : made(inner);
      // Settings by any name, or a list of items beside them.
      if (inner && !unpack(inner).options) inner = made(held.keyed ? inner.each : inner.items);
      const at = [...path, held.keyed ? `${option}[*]` : option];
      if (!inner) differences.push(`${where} ${at.join(".")}: unchecked`);
      else compare(where, at, inner, held.options, held.nested);
    }
  };
  for (const [name, options] of Object.entries(factories)) {
    const keys = shipped[`${constantOf(name)}_KEYS`];
    assert.ok(keys, `keys.ts has no ${constantOf(name)}_KEYS for ${name}()`);
    compare(name, [], keys, options, factoriesNested[name]);
  }
  compare("chart", [], shipped.CHART_KEYS, chart.typescript, chart.typescriptNested);
  // An entry of api.json's runtime names a function, or every function (*).
  const listed = (entry) =>
    Object.hasOwn(API.runtime, entry) ||
    Object.hasOwn(API.runtime, `* ${entry.slice(entry.indexOf(" ") + 1)}`);
  assert.deepEqual(
    differences.filter((entry) => !listed(entry)),
    [],
    "list each in api.json's runtime with the reason, or make keys.ts take and check it",
  );
  const stale = Object.keys(API.runtime).filter((entry) =>
    entry.startsWith("* ")
      ? !differences.some((found) => found.endsWith(` ${entry.slice(2)}`))
      : !differences.includes(entry),
  );
  assert.deepEqual(stale, [], "listed in api.json's runtime, but no difference; drop them");
});
