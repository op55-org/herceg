// Regression tests for table edge cases: aliasing, storage conversion,
// argument validation, rolling-window bookkeeping, and empty columns.
import { describe, expect, it } from "vitest";
import { category, encodedCategory, time } from "../../src/data/column.ts";
import { fromRows, type TableChange, table } from "../../src/data/table.ts";

describe("append edge cases", () => {
  it("reads inputs that view the table's own storage before compacting", () => {
    const t = table({ x: Float64Array.from({ length: 100 }, (_, i) => i) });
    t.append({ x: [100] }); // take ownership with spare capacity
    t.dropFirst(40);
    const view = t.numbers("x").subarray(0, 1);
    for (let i = 0; i < 200; i++) t.append({ x: i === 0 ? view : [0] });
    expect(t.numbers("x")[61]).toBe(40);
  });

  it("checks sortedness against stored values after integer wrapping", () => {
    const t = table({ x: new Uint8Array([10, 250]) });
    expect(t.isSorted("x")).toBe(true);
    t.append({ x: [256] }); // stored as 0
    expect(t.numbers("x")[2]).toBe(0);
    expect(t.isSorted("x")).toBe(false);
    expect(t.extent("x")).toEqual([0, 250]);
  });

  it("reports oversized batches as drops of existing rows plus kept rows", () => {
    const t = table({ x: [1, 2] }, { maxRows: 3 });
    const changes: TableChange[] = [];
    t.subscribe((change) => changes.push(change));
    t.append({ x: [3, 4, 5, 6, 7] });
    expect(changes[0]).toMatchObject({ dropped: 2, appended: 3 });
    expect(t.rowOffset).toBe(4);
  });

  it("forgets the labels that left a long window of labels of their own", () => {
    const rows = 200_000;
    const labels = (from: number) => Array.from({ length: rows }, (_, i) => `id-${from + i}`);
    const t = table({ id: labels(0) }, { maxRows: rows });
    for (let k = 1; k <= 3; k++) t.append({ id: labels(k * rows) });
    expect(t.categories("id").dictionary.length).toBeLessThanOrEqual(2 * rows + 64);
    expect(t.value("id", rows - 1)).toBe(`id-${4 * rows - 1}`);
  });
});

describe("validation", () => {
  it("requires integer maxRows", () => {
    expect(() => table({ x: [1] }, { maxRows: 1.5 })).toThrow(/positive integer/);
    expect(() => table({ x: [1] }, { maxRows: 0 })).toThrow(/positive integer/);
  });

  it("rejects invalid counts and indices without changing state", () => {
    const t = table({ x: [1, 2, 3] });
    expect(() => t.dropFirst(Number.NaN)).toThrow(RangeError);
    expect(() => t.dropFirst(1.5)).toThrow(RangeError);
    expect(() => t.replace(0.5, { x: [1] })).toThrow(RangeError);
    expect(() => t.set("x", Number.NaN, 1)).toThrow(RangeError);
    expect(t.length).toBe(3);
    expect(t.version).toBe(0);
  });
});

describe("drops", () => {
  it("shrinks buffers after dropping most rows", () => {
    const t = table({ x: Float64Array.from({ length: 10_000 }, (_, i) => i) });
    t.append({ x: [10_000] });
    expect(t.byteLength).toBeGreaterThan(80_000);
    t.dropFirst(9_990);
    expect(t.byteLength).toBeLessThanOrEqual(64 * 8);
    expect(Array.from(t.numbers("x"))).toEqual(Array.from({ length: 11 }, (_, i) => 9_990 + i));
  });

  it("re-evaluates sortedness after dropping an inversion", () => {
    const t = table({ x: [3, 1, 2] });
    expect(t.isSorted("x")).toBe(false);
    t.dropFirst(1);
    expect(t.isSorted("x")).toBe(true);
    expect(() => t.dropBefore("x", 2)).not.toThrow();
    expect(Array.from(t.numbers("x"))).toEqual([2]);
  });

  it("orders the labels a rolling window keeps as Python's live charts do", () => {
    // The case of python/tests/test_widget.py: both hold the same table.
    const t = table({ v: [0, 1], id: ["a", "b"] });
    for (const id of [...Array.from({ length: 70 }, (_, i) => `r${i}`), "a"])
      t.transaction(() => {
        t.append({ v: [0], id: [id] });
        if (t.length > 3) t.dropFirst(t.length - 3);
      });
    const { codes, dictionary } = t.categories("id");
    expect([...dictionary]).toEqual(["r66", "r67", "r68", "r69", "a"]);
    expect([...codes]).toEqual([2, 3, 4]);
  });

  it("keeps the labels a column was made with as others are written over, used or not", () => {
    const labels = Array.from({ length: 70 }, (_, i) => `L${i}`);
    const make = () => table({ k: encodedCategory(Int32Array.of(69), labels) }, { maxRows: 1 });
    const t = make();
    t.set("k", 0, "L69");
    expect(t.categories("k")).toMatchObject({ dictionary: labels, revision: 0 });
    let longest = 0;
    for (let i = 0; i < 1000; i++) {
      t.set("k", 0, `new${i}`);
      const { dictionary } = t.categories("k");
      longest = Math.max(longest, dictionary.length);
      expect([dictionary[0], dictionary[69], t.value("k", 0)]).toEqual(["L0", "L69", `new${i}`]);
    }
    expect(longest).toBeLessThanOrEqual(2 * (1 + 70) + 64);
    t.set("k", 0, "L3");
    expect([...t.categories("k").codes]).toEqual([3]);
    expect(t.categories("k").dictionary.slice(0, 70)).toEqual(labels);
    // Rows dropping take unused ones; those left still keep their places.
    const rolled = make();
    rolled.set("k", 0, "L5");
    rolled.append({ k: ["other"] });
    expect(rolled.categories("k").dictionary).toEqual(["other"]);
    rolled.append({ k: ["L5"] });
    for (let i = 0; i < 200; i++) rolled.set("k", 0, `new${i}`);
    expect(rolled.categories("k").dictionary.length).toBeLessThanOrEqual(2 + 64);
  });

  it("reclaims dictionary entries no longer referenced by a rolling window", () => {
    const t = table({ name: category([]) }, { maxRows: 10 });
    for (let i = 0; i < 10_000; i++) t.appendRow({ name: `host-${i}` });
    const { codes, dictionary } = t.categories("name");
    expect(dictionary.length).toBeLessThanOrEqual(2 * 10 + 65);
    expect(Array.from(codes, (code) => dictionary[code])).toEqual(
      Array.from({ length: 10 }, (_, i) => `host-${9_990 + i}`),
    );
  });
});

describe("empty and tagged columns", () => {
  it("reads reset data as each field's existing kind", () => {
    const t = table({ c: ["a"], t: time([0]) });
    t.reset({ c: [], t: new Float64Array(0) });
    expect(t.kind("c")).toBe("category");
    expect(t.kind("t")).toBe("time");
    expect(t.length).toBe(0);
  });

  it("limits fromRows schemas to the selected fields", () => {
    const t = fromRows([{ x: 1, y: 2 }], { fields: ["x"] });
    expect(t.fields()).toEqual(["x"]);
    // @ts-expect-error y was not selected
    expect(() => t.numbers("y")).toThrow();
  });
});

it("keeps a live extent across interior replacements, storage conversion and lost extremes", () => {
  const t = table({ x: new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) });
  t.dropFirst(1);
  expect(t.extent("x")).toEqual([1, 9]);
  t.replace(2, { x: [10, 255] });
  expect(t.extent("x")).toEqual([-1, 10]);
  t.replace(2, { x: [4, 3] });
  expect(t.extent("x")).toEqual([1, 9]);
  t.set("x", 8, 2);
  expect(t.extent("x")).toEqual([1, 8]);

  const zeros = table({ x: [0, 2, 1, 3] });
  expect(zeros.extent("x")).toEqual([0, 3]);
  zeros.set("x", 2, -0);
  expect(zeros.extent("x")).toEqual([0, 3]);
});
