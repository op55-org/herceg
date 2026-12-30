import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { orderedTable } from "../../src/data/ordered.ts";
import { type Schema, type Table, table } from "../../src/data/table.ts";
import type { RangeExtremes } from "../../src/lod/minmax-index.ts";
import { rowsByCode } from "../../src/marks/series.ts";
import { INDEXED_POINTS } from "../../src/marks/trace.ts";
import {
  type StackLayer,
  type StackRules,
  type UnionLayers,
  UnionStack,
} from "../../src/marks/union-stack.ts";
import type { StackGaps } from "../../src/spec/spec.ts";

/** Rules of a stack: `gaps` alone stands for union support and no continuity. */
type Rules = StackGaps | StackRules;
const rulesOf = (rules: Rules): StackRules =>
  typeof rules === "string" ? { gaps: rules, support: "union" } : rules;

/**
 * The stack worked out directly from its definition, one position at a
 * time: written apart from UnionStack so that the two share no mistake.
 */
function reference(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  layers: readonly StackLayer[],
  given: Rules,
) {
  const { gaps, support, continuity } = rulesOf(given);
  const joins = (a: number, b: number) => !continuity || continuity.joins(a, x[a]!, b, x[b]!);
  const shown = layers.filter((layer) => layer.shown);
  // Each shown layer's rows with an x, by x and then row.
  const rows = shown.map(({ rows }) =>
    Array.from(rows)
      .filter((row) => Number.isFinite(x[row]!))
      .sort((a, b) => x[a]! - x[b]! || a - b),
  );
  const xs = [...new Set(rows.flat().map((row) => x[row]!))].sort((a, b) => a - b);
  const union: number[] = [];
  const tops: number[][] = shown.map(() => []);
  const bottoms: number[][] = shown.map(() => []);
  const rowTops = new Map<number, number>();
  const rowBases = new Map<number, number>();
  const rowSums = new Map<number, number>();
  const drawn = (row: number) => !continuity || continuity.drawn(row);
  // The rows of `list` at one x add up: those drawn with a value.
  const adds = (row: number) => drawn(row) && Number.isFinite(y[row]!);
  const sum = (list: number[]) =>
    list.some(adds) ? list.filter(adds).reduce((total, row) => total + y[row]!, 0) : Number.NaN;
  for (const at of xs) {
    const here = rows.map((list) => list.filter((row) => x[row] === at));
    // Every layer has support here: a row it draws, or a run across; and
    // whether a layer's run ends here and another starts later.
    let supported = true;
    let ends = false;
    const values = rows.map((list, l) => {
      const own = here[l]!;
      // The positions either side: their rows, and the drawn one nearest.
      const xa = x[list.filter((row) => x[row]! < at).at(-1) ?? -1];
      const xb = x[list.find((row) => x[row]! > at) ?? -1];
      const before = list.filter((row) => x[row] === xa);
      const after = list.filter((row) => x[row] === xb);
      const connects = (from: number[], to: number[]) =>
        joins(from.filter(drawn).at(-1) ?? from.at(-1)!, to.find(drawn) ?? to[0]!);
      if (own.length > 0) {
        if (!own.some(drawn)) supported = false;
        if (xb !== undefined && !connects(own, after)) ends = true;
        return sum(own);
      }
      if (xa === undefined || xb === undefined) {
        if (support === "intersection") supported = false;
        return 0;
      }
      if (!connects(before, after)) supported = false;
      if (gaps === "zero") return 0;
      // In halves, which keep the spans of the largest values finite.
      const t = (at / 2 - xa / 2) / (xb / 2 - xa / 2);
      return sum(before) * (1 - t) + sum(after) * t;
    });
    union.push(at);
    // Positive values stack up from zero, negative ones down.
    let up = 0;
    let down = 0;
    values.forEach((given, l) => {
      const value = supported ? given : Number.NaN;
      const negative = value < 0;
      const base = !supported ? Number.NaN : negative ? down : up;
      let top = Number.NaN;
      if (Number.isFinite(value)) {
        if (negative) top = down += value;
        else top = up += value;
      }
      tops[l]!.push(top);
      bottoms[l]!.push(base);
      for (const row of here[l]!) {
        rowTops.set(row, adds(row) ? top : Number.NaN);
        rowBases.set(row, base);
        if (adds(row)) rowSums.set(row, given);
      }
    });
    if (supported && ends) {
      union.push(at);
      for (const l of shown.keys()) {
        tops[l]!.push(Number.NaN);
        bottoms[l]!.push(Number.NaN);
      }
    }
  }
  return { union, tops, bottoms, rowTops, rowBases, rowSums };
}

/** Each category's rows, in dictionary order, as a series field splits them. */
function layersOf<S extends Schema>(data: Table<S>, hidden: readonly string[] = []): StackLayer[] {
  const { codes, dictionary } = data.categories("s" as never);
  const groups = rowsByCode(codes, dictionary.length);
  return dictionary.flatMap((name, code) =>
    groups[code]!.length > 0 ? [{ name, rows: groups[code]!, shown: !hidden.includes(name) }] : [],
  );
}

/** Checks a stack's edges and its rows' tops and bases against the reference. */
function check<S extends Schema>(
  data: Table<S>,
  stack: UnionLayers,
  layers: readonly StackLayer[],
  rules: Rules,
) {
  const x = data.numbers("t" as never);
  const y = data.numbers("v" as never);
  const want = reference(x, y, layers, rules);
  let l = 0;
  layers.forEach((layer, i) => {
    const edges = stack.edges[i];
    if (!layer.shown) {
      expect(edges).toBeUndefined();
      for (const row of layer.rows) expect(stack.tops[0]![row]).toBeNaN();
      return;
    }
    expect(Array.from(edges!.x)).toEqual(want.union);
    expect(Array.from(edges!.top)).toEqual(want.tops[l]);
    if (l === 0) expect(edges!.bottom).toBeUndefined();
    else expect(Array.from(edges!.bottom!)).toEqual(want.bottoms[l]);
    l++;
    const { rows } = layer;
    const wanted = (ends: ReadonlyMap<number, number>) =>
      Array.from(rows, (row) => ends.get(row) ?? Number.NaN);
    expect(Array.from(rows, (row) => stack.tops[0]![row])).toEqual(wanted(want.rowTops));
    expect(Array.from(rows, (row) => stack.bases[0]![row])).toEqual(wanted(want.rowBases));
    // What each row reads as: its position's sum, or its own value where it adds nothing.
    const reads = Array.from(rows, (row) => (stack.sums[0] ?? y)[row]);
    expect(reads).toEqual(Array.from(rows, (row) => want.rowSums.get(row) ?? y[row]));
  });
  expect(stack.tops[0]!.length).toBe(data.length);
}

function stackOf(
  columns: { t: number[]; v: number[]; s: string[] },
  rules: Rules = "zero",
  hidden: string[] = [],
) {
  const data = table({ ...columns, s: category(columns.s) });
  const layers = layersOf(data, hidden);
  const stack = new UnionStack().update(
    data,
    data.numbers("t"),
    [data.numbers("v")],
    layers,
    rulesOf(rules),
  );
  check(data, stack, layers, rules);
  return { stack, layers };
}

describe("union stacks", () => {
  it("stack each layer on the x positions of all of them", () => {
    const { stack } = stackOf({
      t: [0, 1, 2, 0, 2, 3, 1],
      v: [1, 2, 3, 10, 20, 30, 5],
      s: ["a", "a", "a", "b", "b", "b", "c"],
    });
    const [a, b, c] = stack.edges;
    expect(Array.from(a!.x)).toEqual([0, 1, 2, 3]);
    // Where a layer has no row it counts as zero: b is flat at x = 1.
    expect(Array.from(a!.top)).toEqual([1, 2, 3, 0]);
    expect(Array.from(b!.bottom!)).toEqual([1, 2, 3, 0]);
    expect(Array.from(b!.top)).toEqual([11, 2, 23, 30]);
    expect(Array.from(c!.top)).toEqual([11, 7, 23, 30]);
    // Rows stand where their layer is drawn at them.
    expect(Array.from(stack.tops[0]!)).toEqual([1, 2, 3, 11, 23, 30, 7]);
    expect(Array.from(stack.bases[0]!)).toEqual([0, 0, 0, 1, 3, 0, 2]);
  });

  it("interpolate between a layer's rows, and count zero beyond them", () => {
    const { stack } = stackOf(
      {
        t: [0, 1, 2, 0, 2, 3, 1],
        v: [1, 2, 3, 10, 20, 30, 5],
        s: ["a", "a", "a", "b", "b", "b", "c"],
      },
      "interpolate",
    );
    const [a, b, c] = stack.edges;
    expect(Array.from(a!.top)).toEqual([1, 2, 3, 0]);
    // b is halfway from 10 to 20 at x = 1; c only has x = 1.
    expect(Array.from(b!.top)).toEqual([11, 17, 23, 30]);
    expect(Array.from(c!.top)).toEqual([11, 22, 23, 30]);
  });

  it("interpolate between values too large for their difference", () => {
    const { stack } = stackOf(
      { t: [0, 2e12, 1e12], v: [-1e308, 1e308, 1], s: ["a", "a", "b"] },
      "interpolate",
    );
    expect(Array.from(stack.edges[0]!.top)).toEqual([-1e308, 0, 1e308]);
    // b stacks up from zero where a is negative.
    expect(Array.from(stack.edges[1]!.top)).toEqual([0, 1, 1e308]);
    // And between x too far apart for their difference.
    const wide = stackOf(
      { t: [-1e308, 1e308, 0, 9e307], v: [10, 20, 1, 1], s: [..."aabb"] },
      "interpolate",
    ).stack;
    expect(Array.from(wide.edges[0]!.top)).toEqual([10, 15, 19.5, 20]);
  });

  it("draw nothing at a missing value, which counts as zero above", () => {
    for (const gaps of ["zero", "interpolate"] as const) {
      const { stack } = stackOf(
        { t: [0, 1, 2, 0, 1, 2], v: [1, Number.NaN, 3, 10, 10, 10], s: [..."aaabbb"] },
        gaps,
      );
      expect(Array.from(stack.edges[0]!.top)).toEqual([1, Number.NaN, 3]);
      expect(Array.from(stack.edges[1]!.bottom!)).toEqual([1, 0, 3]);
      expect(stack.tops[0]![1]).toBeNaN();
    }
    // An interpolation from or to a missing value is missing too.
    const { stack } = stackOf(
      { t: [0, 2, 1], v: [1, Number.NaN, 5], s: ["a", "a", "b"] },
      "interpolate",
    );
    expect(Array.from(stack.edges[0]!.top)).toEqual([1, Number.NaN, Number.NaN]);
    expect(Array.from(stack.edges[1]!.top)).toEqual([1, 5, 0]);
  });

  it("add up a layer's rows at one x, missing values aside", () => {
    const { stack } = stackOf({
      t: [0, 1, 1, 2, 0, 1, 2, 1, 1, 1],
      v: [1, 2, 4, 3, 10, 10, 10, 100, Number.NaN, 300],
      s: [..."aaaabbbccc"],
    });
    const [a, b, c] = stack.edges;
    expect(Array.from(a!.x)).toEqual([0, 1, 2]);
    expect(Array.from(a!.top)).toEqual([1, 6, 3]);
    expect(Array.from(b!.top)).toEqual([11, 16, 13]);
    expect(Array.from(c!.top)).toEqual([11, 416, 13]);
    // Each row that adds stands at its layer's edge, and reads as the sum.
    expect(Array.from(stack.tops[0]!.subarray(7))).toEqual([416, Number.NaN, 416]);
    expect(Array.from(stack.sums[0]!.subarray(0, 4))).toEqual([1, 6, 6, 3]);
  });

  it("refuse in shares what a sum would hide: a negative row, a total past the largest number", () => {
    for (const [v, problem] of [
      [[-2, 4, 1], /negative/],
      [[1e308, 1e308, 1], /finite numeric range/],
    ] as const) {
      const data = table({ t: [0, 0, 0], v: [...v], s: [..."aab"] });
      const { x, y } = { x: data.numbers("t"), y: data.numbers("v") };
      const stack = new UnionStack("fill");
      expect(() => stack.update(data, x, [y], layersOf(data), rulesOf("zero"))).toThrow(problem);
    }
  });

  it("stack rows whose x does not ascend in x order, leaving the series' rows alone", () => {
    const columns = {
      t: [2, 0, Number.NaN, 1, 1, 0, 2],
      v: [3, 1, 99, 2, 20, 10, 30],
      s: [..."aaaabbb"],
    };
    for (const gaps of ["zero", "interpolate"] as const) {
      const { stack, layers } = stackOf(columns, gaps);
      expect(Array.from(layers[0]!.rows)).toEqual([0, 1, 2, 3]);
      expect(Array.from(stack.edges[1]!.top)).toEqual([11, 22, 33]);
      // The row without x is not stacked.
      expect(stack.tops[0]![2]).toBeNaN();
    }
  });

  it("leave hidden layers out, with the x positions only they have", () => {
    const columns = {
      t: [0, 2, 1, 0, 2],
      v: [1, 3, 5, 10, 30],
      s: [..."aabcc"],
    };
    const { stack } = stackOf(columns, "zero", ["b"]);
    expect(stack.edges[1]).toBeUndefined();
    expect(Array.from(stack.edges[2]!.x)).toEqual([0, 2]);
    expect(Array.from(stack.edges[2]!.top)).toEqual([11, 33]);
    // Hiding the bottom layer leaves the next one on zero.
    const { stack: bottom } = stackOf(columns, "zero", ["a"]);
    expect(bottom.edges[1]!.bottom).toBeUndefined();
    stackOf(columns, "interpolate", ["a", "c"]);
    stackOf(columns, "interpolate", ["a", "b", "c"]);
  });

  it("stack empty tables and single rows", () => {
    stackOf({ t: [], v: [], s: [] });
    const { stack } = stackOf({ t: [5], v: [2], s: ["a"] }, "interpolate");
    expect(Array.from(stack.edges[0]!.top)).toEqual([2]);
  });

  it("stand only where every layer has a row or runs across, with intersection support", () => {
    const columns = { t: [0, 1, 2, 3, 1, 3, 4], v: [1, 2, 3, 4, 10, 30, 40], s: [..."aaaabbb"] };
    for (const gaps of ["zero", "interpolate"] as const) {
      const { stack } = stackOf(columns, { gaps, support: "intersection" });
      const [a, b] = stack.edges;
      expect(Array.from(a!.x)).toEqual([0, 1, 2, 3, 4]);
      // Before b's first row and after a's last, nothing stands.
      expect(Array.from(a!.top)).toEqual([Number.NaN, 2, 3, 4, Number.NaN]);
      expect(Array.from(b!.bottom!)).toEqual([Number.NaN, 2, 3, 4, Number.NaN]);
      expect(Array.from(b!.top)).toEqual([
        Number.NaN,
        12,
        gaps === "zero" ? 3 : 23,
        34,
        Number.NaN,
      ]);
      // Rows there have no top or base.
      expect([
        stack.tops[0]![0],
        stack.bases[0]![0],
        stack.tops[0]![6],
        stack.bases[0]![6],
      ]).toEqual([Number.NaN, Number.NaN, Number.NaN, Number.NaN]);
    }
  });

  it("break the whole stack where a layer's run breaks", () => {
    // Rows more than 1 apart do not connect, and rows of value 99 are left out.
    const rules = (v: number[]): StackRules => ({
      gaps: "zero",
      support: "union",
      continuity: {
        drawn: (row) => v[row] !== 99,
        joins: (a, xa, b, xb) => v[a] !== 99 && v[b] !== 99 && xb - xa <= 1,
      },
    });
    const v = [1, 2, 3, 4, 10, 20, 99, 40, 50];
    const { stack } = stackOf({ t: [0, 1, 3, 4, 0, 1, 2, 3, 4], v, s: [..."aaaabbbbb"] }, rules(v));
    const [a, b] = stack.edges;
    // a breaks between 1 and 3: x = 2 has no support; b's row there is
    // left out too, which breaks b from 1 to 3 as well. A run ending at 1
    // leaves an entry with no edges after it, whatever follows.
    expect(Array.from(a!.x)).toEqual([0, 1, 1, 2, 3, 4]);
    expect(Array.from(a!.top)).toEqual([1, 2, Number.NaN, Number.NaN, 3, 4]);
    expect(Array.from(b!.top)).toEqual([11, 22, Number.NaN, Number.NaN, 43, 54]);
    expect([stack.tops[0]![6], stack.bases[0]![6]]).toEqual([Number.NaN, Number.NaN]);
    // Runs that end at one position and go on at the next leave an entry
    // with no edges after the first, at its x.
    const w = [1, 2, 3, 4, 10, 20, 40, 50];
    const { stack: next } = stackOf(
      { t: [0, 1, 3, 4, 0, 1, 3, 4], v: w, s: [..."aaaabbbb"] },
      rules(w),
    );
    expect(Array.from(next.edges[0]!.x)).toEqual([0, 1, 1, 3, 4]);
    expect(Array.from(next.edges[0]!.top)).toEqual([1, 2, Number.NaN, 3, 4]);
    expect(Array.from(next.edges[1]!.top)).toEqual([11, 22, Number.NaN, 43, 54]);
    expect(Array.from(next.edges[1]!.bottom!)).toEqual([1, 2, Number.NaN, 3, 4]);
  });

  it.each(["fill", "center", "wiggle"] as const)(
    "leave %s stacks without support with no edges",
    (offset) => {
      const data = table({
        t: [0, 1, 2, 3, 1, 2],
        v: [1, 2, 3, 4, 10, 30],
        s: category([..."aaaabb"]),
      });
      const out = new UnionStack(offset).update(
        data,
        data.numbers("t"),
        [data.numbers("v")],
        layersOf(data),
        { gaps: "zero", support: "intersection" },
      );
      for (const edges of out.edges) {
        expect([edges!.top[0], edges!.bottom![0], edges!.top[3], edges!.bottom![3]]).toEqual([
          Number.NaN,
          Number.NaN,
          Number.NaN,
          Number.NaN,
        ]);
        expect(Number.isFinite(edges!.top[1]!) && Number.isFinite(edges!.bottom![2]!)).toBe(true);
      }
      expect([out.tops[0]![0], out.bases[0]![3]]).toEqual([Number.NaN, Number.NaN]);
    },
  );

  /**
   * Rows of three series in a rolling window: in shuffled series order,
   * with a series lagging behind, rows repeated at one x, missing values,
   * and series that skip positions, so drops cut positions apart.
   */
  function stream(rules: Rules, hidden: string[], maxRows = 97, made?: (data: Table) => void) {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    let t = 0;
    const batch = (positions: number) => {
      const rows = { t: [] as number[], v: [] as number[], s: [] as string[] };
      for (let p = 0; p < positions; p++, t++) {
        for (const s of ["c", "a", "b"].sort(() => random() - 0.5)) {
          if (random() < 0.2) continue;
          const repeats = random() < 0.1 ? 2 : 1;
          for (let r = 0; r < repeats; r++) {
            // c lags three positions behind, still in order.
            rows.t.push(s === "c" ? Math.max(0, t - 3) : t);
            rows.v.push(random() < 0.05 ? Number.NaN : Math.round(random() * 20) - 2);
            rows.s.push(s);
          }
        }
      }
      return rows;
    };
    const data = table(batch(40), { maxRows });
    made?.(data as unknown as Table);
    const stack = new UnionStack();
    const update = () => {
      const layers = layersOf(data, hidden);
      const out = stack.update(
        data,
        data.numbers("t"),
        [data.numbers("v")],
        layers,
        rulesOf(rules),
      );
      check(data, out, layers, rules);
      return out;
    };
    update();
    for (const positions of [1, 1, 3, 1, 10, 50, 2, 1, 1, 30, 1]) {
      data.append(batch(positions));
      update();
    }
    data.dropFirst(13);
    update();
    data.append(batch(1));
    data.append(batch(2));
    update();
    data.replace(4, { v: [7] });
    update();
  }

  for (const gaps of ["zero", "interpolate"] as const) {
    it(`stream appends and drops as a stack from scratch does (${gaps})`, () => {
      stream(gaps, []);
      stream(gaps, ["a"]);
      stream(gaps, ["b"]);
      stream(gaps, [], 400);
    });
  }

  it("stream appends and drops with intersection support and breaks as from scratch", () => {
    let data: Table | undefined;
    // Rows of value 5 are left out; rows more than 2 apart do not connect.
    const continuity = {
      drawn: (row: number) => data!.numbers("v" as never)[row] !== 5,
      joins(a: number, xa: number, b: number, xb: number) {
        return this.drawn(a) && this.drawn(b) && xb - xa <= 2;
      },
    };
    for (const gaps of ["zero", "interpolate"] as const)
      for (const support of ["union", "intersection"] as const) {
        stream({ gaps, support }, []);
        stream({ gaps, support, continuity }, [], 97, (made) => {
          data = made;
        });
        stream({ gaps, support, continuity }, ["b"], 400, (made) => {
          data = made;
        });
      }
  });

  it("stack late rows of an ordered table as a stack from scratch does", () => {
    let seed = 5;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    let data: Table | undefined;
    const continuity = {
      drawn: (row: number) => data!.numbers("v" as never)[row] !== 5,
      joins(a: number, xa: number, b: number, xb: number) {
        return this.drawn(a) && this.drawn(b) && xb - xa <= 3;
      },
    };
    for (const rules of [
      rulesOf("zero"),
      rulesOf("interpolate"),
      { gaps: "interpolate", support: "intersection", continuity },
    ] as StackRules[]) {
      const t = orderedTable(
        { t: new Float64Array(0), v: new Float64Array(0), s: category([]) },
        { orderBy: "t", maxRows: 150 },
      );
      data = t as unknown as Table;
      const stack = new UnionStack();
      let x = 0;
      for (let tick = 0; tick < 120; tick++) {
        const count = 1 + Math.floor(random() * 6);
        t.append({
          t: Array.from({ length: count }, () => (random() < 0.25 ? x - random() * 12 : ++x)),
          v: Array.from({ length: count }, () => Math.round(random() * 9)),
          s: Array.from({ length: count }, () => "abc"[Math.floor(random() * 3)]!),
        });
        const layers = layersOf(t);
        check(t, stack.update(t, t.numbers("t"), [t.numbers("v")], layers, rules), layers, rules);
      }
    }
  });

  it("give memory back as a window shrinks", () => {
    const t = Array.from({ length: 6000 }, (_, i) => Math.floor(i / 2));
    const data = table(
      { t, v: t.map((x) => x % 5), s: category(t.map((_, i) => (i % 2 ? "b" : "a"))) },
      { maxRows: 6000 },
    );
    const stack = new UnionStack();
    const update = () =>
      stack.update(data, data.numbers("t"), [data.numbers("v")], layersOf(data), rulesOf("zero"));
    update();
    const before = stack.byteLength;
    data.dropFirst(5900);
    check(data, update(), layersOf(data), rulesOf("zero"));
    expect(stack.byteLength).toBeLessThan(before / 4);
  });

  it.each([true, "fill", "center", "wiggle"] as const)(
    "keep indexes of long %s stacks that agree with scanning",
    (offset) => {
      const rows = (from: number, count: number) => {
        const t = Float64Array.from({ length: count * 2 }, (_, i) => from + Math.floor(i / 2));
        return {
          t,
          v: t.map((x, i) =>
            x % 9973 === 0 && i % 2 ? Number.NaN : 1 + Math.sin(x / 50 + (i % 2)),
          ),
          s: Array.from(t, (_, i) => (i % 2 ? "b" : "a")),
        };
      };
      const length = INDEXED_POINTS + 1000;
      const data = table(rows(0, length), { maxRows: 2 * length });
      const stack = new UnionStack(offset);
      const out: RangeExtremes = { low: -1, high: -1, gap: false };
      const verify = () => {
        const state = stack.update(
          data,
          data.numbers("t"),
          [data.numbers("v")],
          layersOf(data),
          rulesOf("zero"),
        );
        for (const edges of state.edges) {
          expect(edges!.indexes).toBeDefined();
          for (const [index, values] of [
            [edges!.indexes!.top, edges!.top],
            [edges!.indexes!.bottom, edges!.bottom],
          ] as const) {
            if (!index || !values) continue;
            expect(index.length).toBe(values.length);
            for (const [from, to] of [
              [0, values.length],
              [123, 45_678],
              [values.length - 500, values.length],
            ] as const) {
              index.query(values, from, to, out);
              let min = Number.POSITIVE_INFINITY;
              let max = Number.NEGATIVE_INFINITY;
              let gap = false;
              for (let i = from; i < to; i++) {
                const v = values[i]!;
                if (!Number.isFinite(v)) gap = true;
                else [min, max] = [Math.min(min, v), Math.max(max, v)];
              }
              expect(values[out.low]).toBe(min);
              expect(values[out.high]).toBe(max);
              expect(out.gap).toBe(gap);
            }
          }
        }
      };
      verify();
      let next = length;
      for (const count of [10, 5000, 300_000]) {
        data.append(rows(next, count));
        next += count;
        verify();
      }
    },
  );
});
