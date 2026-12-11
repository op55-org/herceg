import { describe, expect, it } from "vitest";
import { type Hierarchy, hierarchy, subtreeValues } from "../../src/data/hierarchy.ts";
import { table } from "../../src/data/table.ts";
import { layoutPartition } from "../../src/layout/partition.ts";
import {
  CUT_BOTTOM,
  CUT_LEFT,
  CUT_RIGHT,
  CUT_TOP,
  layoutTreemap,
  type TreemapLayout,
} from "../../src/layout/treemap.ts";

function tree(groups: string[], items: string[], weights: number[]) {
  const t = table({ group: groups, item: items, w: weights });
  const h = hierarchy(t, { path: ["group", "item"] });
  return { tree: h, values: subtreeValues(h, t.numbers("w")) };
}

const box = (out: Float64Array, node: number) => Array.from(out.subarray(node * 4, node * 4 + 4));
const area = (out: Float64Array, node: number) => out[node * 4 + 2]! * out[node * 4 + 3]!;

/** Positive nodes stay in the plot and their parent's content, disjoint from siblings. */
function contained(t: Hierarchy, out: Float64Array, layout: TreemapLayout) {
  const tolerance = 1e-8;
  const [bx, by, bw, bh] = box(out, 0) as [number, number, number, number];
  for (let node = 1; node < t.size; node++) {
    const [x, y, w, h] = box(out, node) as [number, number, number, number];
    const parent = t.parent[node]!;
    let [px, py, pw, ph] = box(out, parent) as [number, number, number, number];
    const top = parent === 0 ? 0 : layout.top;
    if (pw > 2 * layout.outer && ph > 2 * layout.outer + top) {
      px += layout.outer;
      py += layout.outer + top;
      pw -= 2 * layout.outer;
      ph -= 2 * layout.outer + top;
    }
    expect(w, `node ${node} width`).toBeGreaterThan(0);
    expect(h, `node ${node} height`).toBeGreaterThan(0);
    expect(x).toBeGreaterThanOrEqual(px - tolerance);
    expect(y).toBeGreaterThanOrEqual(py - tolerance);
    expect(x + w, `node ${node} inside parent ${parent}`).toBeLessThanOrEqual(px + pw + tolerance);
    expect(y + h).toBeLessThanOrEqual(py + ph + tolerance);
    // A positive intersection with the plot clip, rather than just positive dimensions.
    expect(Math.min(x + w, bx + bw) - Math.max(x, bx)).toBeGreaterThan(0);
    expect(Math.min(y + h, by + bh) - Math.max(y, by)).toBeGreaterThan(0);
    for (let at = t.childStart[parent]!; at < t.childStart[parent + 1]!; at++) {
      const other = t.children[at]!;
      if (other <= node) continue;
      const [sx, sy, sw, sh] = box(out, other) as [number, number, number, number];
      const overlapX = Math.min(x + w, sx + sw) - Math.max(x, sx);
      const overlapY = Math.min(y + h, sy + sh) - Math.max(y, sy);
      expect(Math.min(overlapX, overlapY), `siblings ${node}, ${other}`).toBeLessThanOrEqual(
        tolerance,
      );
    }
  }
}

describe("layoutTreemap", () => {
  const { tree: t, values } = tree(
    ["a", "a", "a", "b", "b", "c"],
    ["a1", "a2", "a3", "b1", "b2", "c1"],
    [6, 6, 4, 3, 2, 1],
  );
  const bounds = { x: 0, y: 0, width: 600, height: 400 };

  it("gives every node an area in proportion to its value, inside its parent", () => {
    const out = new Float64Array(t.size * 4);
    layoutTreemap(t, values, bounds, { inner: 0, outer: 0, top: 0 }, out);
    const total = 600 * 400;
    for (let node = 1; node < t.size; node++) {
      expect(area(out, node) / total).toBeCloseTo(values[node]! / values[0]!, 9);
      const [x, y, w, h] = box(out, node);
      const [px, py, pw, ph] = box(out, t.parent[node]!);
      expect(x).toBeGreaterThanOrEqual(px! - 1e-9);
      expect(y).toBeGreaterThanOrEqual(py! - 1e-9);
      expect(x! + w!).toBeLessThanOrEqual(px! + pw! + 1e-9);
      expect(y! + h!).toBeLessThanOrEqual(py! + ph! + 1e-9);
    }
  });

  it("keeps rectangles close to square", () => {
    const many = tree(
      Array.from({ length: 40 }, () => "g"),
      Array.from({ length: 40 }, (_, i) => `i${i}`),
      Array.from({ length: 40 }, (_, i) => 40 - i),
    );
    const out = new Float64Array(many.tree.size * 4);
    layoutTreemap(many.tree, many.values, bounds, { inner: 0, outer: 0, top: 0 }, out);
    let worst = 1;
    for (let node = 2; node < many.tree.size; node++) {
      const [, , w, h] = box(out, node);
      worst = Math.max(worst, w! / h!, h! / w!);
    }
    // A slice-and-dice layout of the same values reaches ratios above 60.
    expect(worst).toBeLessThan(4);
  });

  it("leaves gaps between siblings and room for parents' labels", () => {
    const out = new Float64Array(t.size * 4);
    layoutTreemap(t, values, bounds, { inner: 2, outer: 0, top: 20 }, out);
    const groups = Array.from(t.children.subarray(t.childStart[0]!, t.childStart[1]!));
    // Top-level groups are flush with the chart's edges and 2 px apart.
    const right = Math.max(...groups.map((g) => out[g * 4]! + out[g * 4 + 2]!));
    expect(right).toBeCloseTo(600, 9);
    const [a] = groups;
    for (let c = t.childStart[a!]!; c < t.childStart[a! + 1]!; c++) {
      expect(out[t.children[c]! * 4 + 1]!).toBeGreaterThanOrEqual(out[a! * 4 + 1]! + 20 - 1e-9);
    }
  });

  it("gives empty rectangles only to nodes without a value", () => {
    const zero = tree(["a", "a"], ["x", "y"], [0, 5]);
    const out = new Float64Array(zero.tree.size * 4);
    layoutTreemap(zero.tree, zero.values, bounds, { inner: 0, outer: 0, top: 0 }, out);
    const x = zero.tree.nodeOfRow[0]!;
    expect(box(out, x)).toEqual([0, 0, 0, 0]);
  });

  it.each(["squarify", "slice-dice"] as const)(
    "%s keeps proportional boxes too small for their gap",
    (tile) => {
      const leaves = table({ name: ["tiny", "small", "large"], w: [1, 2, 1000] });
      const t = hierarchy(leaves, { path: ["name"] });
      const values = subtreeValues(t, leaves.numbers("w"));
      const out = new Float64Array(t.size * 4);
      const cuts = new Uint8Array(t.size);
      const bounds = { x: 10, y: 20, width: 100, height: 60 };
      layoutTreemap(t, values, bounds, { inner: 8, outer: 0, top: 0, tile }, out, cuts);
      for (const row of [0, 1]) {
        const node = t.nodeOfRow[row]!;
        expect(area(out, node)).toBeGreaterThan(0);
        expect(area(out, node) / (100 * 60)).toBeCloseTo(values[node]! / values[0]!, 12);
        expect(cuts[node]).toBe(0);
      }
      expect(area(out, t.nodeOfRow[1]!) / area(out, t.nodeOfRow[0]!)).toBeCloseTo(2, 10);
      contained(t, out, { inner: 8, outer: 0, top: 0, tile });
    },
  );

  it.each(["squarify", "slice-dice"] as const)("%s contains the review's tiny leaves", (tile) => {
    const data = table({ name: ["tiny", "large"], w: [1, 10000] });
    const flat = hierarchy(data, { path: ["name"] });
    const nested = tree(
      ["a", "a", "b", "b", "large"],
      ["tiny", "rest", "tiny", "rest", "c"],
      [1, 99, 1, 99, 100000],
    );
    for (const [t, values, layout] of [
      [flat, subtreeValues(flat, data.numbers("w")), { inner: 8, outer: 0, top: 0, tile }],
      [nested.tree, nested.values, { inner: 8, outer: 4, top: 20, byValue: false, tile }],
    ] as const) {
      const out = new Float64Array(t.size * 4);
      layoutTreemap(t, values, { x: 0, y: 0, width: 100, height: 60 }, layout, out);
      contained(t, out, layout);
    }
  });

  it("contains randomized tiny and huge siblings with both tilings and padding", () => {
    let seed = 51;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let sample = 0; sample < 40; sample++) {
      const n = 12 + Math.floor(random() * 24);
      const data = table({
        group: Array.from({ length: n }, () => `g${Math.floor(random() * 5)}`),
        branch: Array.from({ length: n }, () => `b${Math.floor(random() * 3)}`),
        leaf: Array.from({ length: n }, (_, i) => `n${i}`),
        w: Array.from({ length: n }, () => 10 ** (random() * 8 - 4)),
      });
      const t = hierarchy(data, { path: ["group", "branch", "leaf"] });
      const values = subtreeValues(t, data.numbers("w"));
      const bounds = { x: -13, y: 7, width: 60 + random() * 100, height: 40 + random() * 80 };
      for (const tile of ["squarify", "slice-dice"] as const) {
        const layout = {
          tile,
          inner: [0, 2, 8, 40][sample % 4]!,
          outer: [0, 4, 30][sample % 3]!,
          top: [0, 20, 100][sample % 3]!,
          byValue: sample % 2 === 0,
        };
        const out = new Float64Array(t.size * 4);
        layoutTreemap(
          t,
          values,
          bounds,
          layout,
          out,
          new Uint8Array(t.size),
          new Float64Array(t.size * 4),
        );
        contained(t, out, layout);
      }
    }
  });

  it.each([
    { outer: 4, top: 0 },
    { outer: 0, top: 1000 },
    { outer: 4, top: 20 },
  ])("gives tiny parents' padding to their children: %o", (padding) => {
    const { tree: t, values } = tree(["tiny", "tiny", "large"], ["x", "y", "z"], [1, 2, 1000]);
    const out = new Float64Array(t.size * 4);
    layoutTreemap(t, values, bounds, { inner: 2, ...padding, levels: 2 }, out);
    for (const node of t.nodeOfRow) expect(area(out, node)).toBeGreaterThan(0);
    const parent = t.parent[t.nodeOfRow[0]!]!;
    const [, , w, h] = box(out, parent);
    expect(w! <= 2 * padding.outer || h! <= 2 * padding.outer + padding.top).toBe(true);
  });

  it("keeps the existing boxes for leaves with room for their gap", () => {
    const leaves = table({ name: ["a", "b"], w: [1, 3] });
    const t = hierarchy(leaves, { path: ["name"] });
    const out = new Float64Array(t.size * 4);
    layoutTreemap(
      t,
      subtreeValues(t, leaves.numbers("w")),
      { x: 0, y: 0, width: 100, height: 60 },
      { inner: 2, outer: 0, top: 0, tile: "slice-dice", byValue: false },
      out,
    );
    expect(box(out, t.nodeOfRow[0]!)).toEqual([0, 0, 23.5, 60]);
    expect(box(out, t.nodeOfRow[1]!)).toEqual([25.5, 0, 74.5, 60]);
  });
});

describe("layoutPartition", () => {
  it("splits each parent's span among its children by value, largest first", () => {
    const { tree: t, values } = tree(["a", "a", "b"], ["x", "y", "z"], [1, 3, 4]);
    const out = new Float64Array(t.size * 2);
    layoutPartition(t, values, true, out);
    const span = (node: number) => [out[node * 2], out[node * 2 + 1]];
    const [a, b] = Array.from(t.children.subarray(t.childStart[0]!, t.childStart[1]!));
    expect(span(a!)).toEqual([0, 0.5]);
    expect(span(b!)).toEqual([0.5, 1]);
    const [x, y] = [t.nodeOfRow[0]!, t.nodeOfRow[1]!];
    expect(span(y)).toEqual([0, 0.375]);
    expect(span(x)).toEqual([0.375, 0.5]);
    layoutPartition(t, values, false, out);
    expect(span(x)).toEqual([0, 0.125]);
  });
});

describe("layoutTreemap's tilings", () => {
  const { tree: t, values } = tree(["a", "a", "b"], ["a1", "a2", "b1"], [1, 3, 5]);
  const bounds = { x: 0, y: 0, width: 900, height: 400 };
  const [a, b] = Array.from(t.children.subarray(t.childStart[0]!, t.childStart[1]!));
  const [a1, a2] = [t.nodeOfRow[0]!, t.nodeOfRow[1]!];

  it("slices the root's children along x and theirs along y, in the table's order with byValue false", () => {
    const out = new Float64Array(t.size * 4);
    layoutTreemap(
      t,
      values,
      bounds,
      { inner: 0, outer: 0, top: 0, tile: "slice-dice", byValue: false },
      out,
    );
    expect(box(out, a!)).toEqual([0, 0, 400, 400]);
    expect(box(out, b!)).toEqual([400, 0, 500, 400]);
    expect(box(out, a1)).toEqual([0, 0, 400, 100]);
    expect(box(out, a2)).toEqual([0, 100, 400, 300]);
    // Largest first by default.
    layoutTreemap(t, values, bounds, { inner: 0, outer: 0, top: 0, tile: "slice-dice" }, out);
    expect(box(out, b!)).toEqual([0, 0, 500, 400]);
    expect(box(out, a2)).toEqual([500, 0, 400, 300]);
  });

  it("lays out no deeper than levels", () => {
    const out = new Float64Array(t.size * 4);
    layoutTreemap(t, values, bounds, { inner: 0, outer: 0, top: 20, levels: 1 }, out);
    expect(box(out, a1)).toEqual([0, 0, 0, 0]);
    expect(area(out, a!)).toBeGreaterThan(0);
  });

  it("marks the sides that face a gap, siblings' and those flush with a parent's", () => {
    const out = new Float64Array(t.size * 4);
    const cuts = new Uint8Array(t.size);
    const layout = { inner: 2, outer: 0, top: 0, tile: "slice-dice" as const, byValue: false };
    layoutTreemap(t, values, bounds, layout, out, cuts);
    // a is flush with the chart on three sides; its right faces b.
    expect(cuts[a!]).toBe(CUT_RIGHT);
    expect(cuts[b!]).toBe(CUT_LEFT);
    // a1 faces a2 below and, flush with a's right, b.
    expect(cuts[a1]).toBe(CUT_BOTTOM | CUT_RIGHT);
    expect(cuts[a2]).toBe(CUT_TOP | CUT_RIGHT);
    // Under a strip for names, a child's top faces no gap.
    layoutTreemap(t, values, bounds, { ...layout, top: 20 }, out, cuts);
    expect(cuts[a1]! & CUT_TOP).toBe(0);
  });
});
