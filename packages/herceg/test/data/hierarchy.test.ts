import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import {
  hierarchy,
  pathOf,
  pruneHierarchy,
  subtreeValues,
  type TreeLosses,
} from "../../src/data/hierarchy.ts";
import { table } from "../../src/data/table.ts";

const names = (tree: { names: readonly (string | null)[] }, nodes: ArrayLike<number>) =>
  Array.from(nodes, (node) => tree.names[node]);

describe("hierarchy", () => {
  it("goes on through a node of a kept level's missing value, after its siblings", () => {
    const sales = table({
      region: ["Europe", null, "Europe", "Asia", null],
      country: [null, "Peru", "France", "Japan", null],
    });
    const tree = hierarchy(sales, { path: ["region", "country"] }, [true, true]);
    const top = tree.children.subarray(tree.childStart[0]!, tree.childStart[1]!);
    expect(names(tree, top)).toEqual(["Europe", "Asia", null]);
    // Rows missing a value end at its node, or go on beneath it.
    expect(Array.from(tree.nodeOfRow, (node) => pathOf(tree, node))).toEqual([
      ["Europe", null],
      [null, "Peru"],
      ["Europe", "France"],
      ["Asia", "Japan"],
      [null, null],
    ]);
    // A missing value's node follows its siblings, wherever its rows come first.
    const europe = top[0]!;
    expect(
      names(tree, tree.children.subarray(tree.childStart[europe]!, tree.childStart[europe + 1]!)),
    ).toEqual(["France", null]);
    // A level not kept stops the path above it, whatever follows.
    const regions = hierarchy(sales, { path: ["region", "country"] }, [false, true]);
    expect(
      Array.from(regions.nodeOfRow, (node) => (node < 0 ? null : pathOf(regions, node))),
    ).toEqual([["Europe", null], null, ["Europe", "France"], ["Asia", "Japan"], null]);
  });

  it("builds a tree from paths, sharing prefixes and stopping at missing values", () => {
    const sales = table({
      region: ["Europe", "Europe", "Asia", "Asia", null],
      country: ["France", "Spain", "Japan", null, "Peru"],
      amount: [5, 3, 7, 2, 4],
    });
    const tree = hierarchy(sales, { path: ["region", "country"] });
    expect(tree.size).toBe(6);
    expect(names(tree, tree.children.subarray(tree.childStart[0]!, tree.childStart[1]!))).toEqual([
      "Europe",
      "Asia",
    ]);
    expect(Array.from(tree.depth)).toEqual([0, 1, 2, 2, 1, 2]);
    expect(tree.height).toBe(2);
    // The Asia row without a country belongs to Asia; the row without a region to nothing.
    expect(names(tree, tree.nodeOfRow.subarray(2, 4))).toEqual(["Japan", "Asia"]);
    expect(tree.nodeOfRow[4]).toBe(-1);
    const values = subtreeValues(tree, sales.numbers("amount"));
    expect(Array.from(values)).toEqual([17, 8, 5, 3, 9, 7]);
    expect(pathOf(tree, 5)).toEqual(["Asia", "Japan"]);
    // Without weights, rows count.
    expect(subtreeValues(tree)[0]).toBe(4);
  });

  it("keeps equal names under different parents apart", () => {
    const t = table({ a: ["x", "y"], b: ["same", "same"] });
    const tree = hierarchy(t, { path: ["a", "b"] });
    expect(tree.size).toBe(5);
    expect(tree.nodeOfRow[0]).not.toBe(tree.nodeOfRow[1]);
  });

  it("builds a tree from ids and parents, in any row order", () => {
    const org = table({
      id: ["cto", "ceo", "dev", "ops"],
      boss: ["ceo", null, "cto", "cto"],
      cost: [3, 5, 2, 1],
    });
    const tree = hierarchy(org, { id: "id", parent: "boss" });
    const order = names(tree, tree.order);
    expect(order).toEqual(["", "ceo", "cto", "dev", "ops"]);
    expect(Array.from(subtreeValues(tree, org.numbers("cost")))).toEqual([11, 6, 11, 2, 1]);
    expect(pathOf(tree, tree.nodeOfRow[2]!)).toEqual(["ceo", "cto", "dev"]);
  });

  it("refuses duplicate ids, unknown parents, cycles, and totals past a double", () => {
    const build = (id: (string | null)[], parent: (string | null)[]) =>
      hierarchy(table({ id: category(id), parent: category(parent) }), {
        id: "id",
        parent: "parent",
      });
    expect(() => build(["a", "a"], [null, null])).toThrow('the id "a" appears twice');
    expect(() => build(["a"], ["z"])).toThrow('"a" has the parent "z"');
    expect(() => build(["a", "b", "c"], [null, "c", "b"])).toThrow("is its own ancestor");
    expect(() => build(["a"], ["a"])).toThrow('"a" is its own ancestor');
    const huge = table({ g: ["a", "b"], w: [1e308, 1e308] });
    expect(() => subtreeValues(hierarchy(huge, { path: ["g"] }), huge.numbers("w"))).toThrow(
      "more than a double holds",
    );
    // Missing weights count as nothing.
    const gaps = table({ g: ["a", "b"], w: [2, Number.NaN] });
    expect(Array.from(subtreeValues(hierarchy(gaps, { path: ["g"] }), gaps.numbers("w")))).toEqual([
      2, 2, 0,
    ]);
  });

  it("adds nothing of missing, infinite, and negative weights, and counts them with rows outside the tree", () => {
    const odd = table({
      g: category(["a", "b", "c", "d", null, "a"]),
      w: [Number.POSITIVE_INFINITY, 1, Number.NaN, -1, 5, Number.NEGATIVE_INFINITY],
    });
    const tree = hierarchy(odd, { path: ["g"] });
    const lost: TreeLosses = { outside: 0, atRoot: 0, missing: undefined, negative: undefined };
    expect(Array.from(subtreeValues(tree, odd.numbers("w"), undefined, lost))).toEqual([
      1, 0, 1, 0, 0,
    ]);
    const [a, , c, d] = [1, 2, 3, 4];
    expect([lost.outside, lost.atRoot]).toEqual([1, 0]);
    expect(Array.from(lost.missing!)).toEqual(
      Array.from({ length: 5 }, (_, node) => (node === a ? 2 : node === c ? 1 : 0)),
    );
    expect(Array.from(lost.negative!)).toEqual(
      Array.from({ length: 5 }, (_, node) => (node === d ? 1 : 0)),
    );
  });

  it("ends rows without a first level at the root where asked, whose total holds them", () => {
    const sales = table({ a: ["x", null, null, "y"], b: ["p", "q", null, null], w: [1, 2, -4, 8] });
    const path = ["a", "b"] as const;
    expect(Array.from(hierarchy(sales, { path }).nodeOfRow)).toEqual([2, -1, -1, 3]);
    const tree = hierarchy(sales, { path }, undefined, true);
    expect(Array.from(tree.nodeOfRow)).toEqual([2, 0, 0, 3]);
    const lost: TreeLosses = { outside: 0, atRoot: 0, missing: undefined, negative: undefined };
    expect(Array.from(subtreeValues(tree, sales.numbers("w"), undefined, lost))).toEqual([
      11, 1, 1, 8,
    ]);
    expect([lost.outside, lost.atRoot, lost.negative![0]]).toEqual([0, 2, 1]);
  });

  it("keeps depths of chains deeper than 65,536 nodes", () => {
    const n = 70_000;
    const ids = Array.from({ length: n }, (_, i) => `n${i}`);
    const chain = table({ id: ids, up: [null, ...ids.slice(0, -1)] });
    const tree = hierarchy(chain, { id: "id", parent: "up" });
    expect(tree.height).toBe(n);
    expect(tree.depth[tree.nodeOfRow[n - 1]!]).toBe(n);
  });

  it("totals some rows, and keeps the part of a tree they give a value", () => {
    const sales = table({
      region: ["Europe", "Europe", "Asia", "Asia", "Africa"],
      country: ["France", "Spain", "Japan", "Laos", "Mali"],
      amount: [5, 3, 7, 2, 4],
    });
    const tree = hierarchy(sales, { path: ["region", "country"] });
    const some = subtreeValues(tree, sales.numbers("amount"), Uint32Array.of(1, 2));
    expect(Array.from(some)).toEqual([10, 3, 0, 3, 7, 7, 0, 0, 0]);
    const part = pruneHierarchy(tree, some, (value) => value > 0);
    // The root, Europe and Spain, and Asia and Japan, in the tree's order.
    expect(part.tree.size).toBe(5);
    expect(part.tree.names).toEqual(["", "Europe", "Spain", "Asia", "Japan"]);
    expect(Array.from(part.values)).toEqual([10, 3, 3, 7, 7]);
    expect(pathOf(part.tree, 4)).toEqual(["Asia", "Japan"]);
    expect(Array.from(part.tree.depth)).toEqual([0, 1, 2, 1, 2]);
    expect(Array.from(part.index)).toEqual([0, 1, -1, 2, 3, 4, -1, -1, -1]);
    expect(part.tree.nodeOfRow).toHaveLength(0);
  });

  it("handles an empty table", () => {
    const tree = hierarchy(table({ g: category([]) }), { path: ["g"] });
    expect([tree.size, tree.height, tree.children.length]).toEqual([1, 0, 0]);
    expect(Array.from(subtreeValues(tree))).toEqual([0]);
  });
});
