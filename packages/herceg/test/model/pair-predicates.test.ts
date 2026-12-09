import { describe, expect, it } from "vitest";
import { isPair } from "../../src/marks/mark.ts";
import { isPair as conditionsPair } from "../../src/model/conditions.ts";
import { isPair as highlightPair } from "../../src/model/highlight.ts";
import { isPair as lineagePair } from "../../src/model/lineage-kit.ts";

const cases: [unknown, boolean][] = [
  [null, false],
  [undefined, false],
  ["N", false],
  [1, false],
  [true, false],
  [[], false],
  [["a", "N"], false],
  [Object.assign([], { field: "a", value: "N" }), false],
  [{}, false],
  [{ value: "N" }, false],
  [{ field: "a" }, false],
  [{ field: 1, value: "N" }, false],
  [{ field: "a", value: 1 }, false],
  [{ field: "a", value: undefined }, false],
  [{ field: "a", value: [] }, false],
  [{ field: "a", value: "N" }, true],
  [{ field: "a", value: null }, true],
  [{ field: "", value: "" }, true],
  [{ field: "a, b", value: "c", extra: true }, true],
];

for (const [name, predicate] of Object.entries({
  isPair,
  conditionsPair,
  highlightPair,
  lineagePair,
}))
  describe(name, () => {
    it.each(cases)("recognizes %j as a pair: %s", (value, expected) => {
      expect(predicate(value)).toBe(expected);
    });
  });
