// Selected statistics of derived aggregates (model/coverage.ts) and how
// marks of a routed table draw them (model/lineage-kit.ts): each statistic
// is, frame by frame, the aggregate run again on the selected rows alone;
// lines, points, areas, and bars draw it over the dimmed whole; inspection
// says both values; summaries of a filter's rows draw as a store of that
// table does.
import { beforeAll, describe, expect, it } from "vitest";
import { mean, sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { relationTo } from "../../src/data/contributors.ts";
import { deriveTable } from "../../src/data/derive.ts";
import { col } from "../../src/data/expr.ts";
import { compileExpression } from "../../src/data/expression.ts";
import { groupRows } from "../../src/data/groups.ts";
import { quantile } from "../../src/data/quantile.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { rowView } from "../../src/data/row-view.ts";
import {
  type DataSelection,
  selectionStore,
  selectRows,
  selectWhere,
} from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartMark, DIM } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { violin } from "../../src/marks/violin.ts";
import { coverageOf, coverageWork } from "../../src/model/coverage.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { historiesLoaded } from "../../src/model/membership-history.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import type {
  AreaGeometry,
  LineGeometry,
  PointGeometry,
  RectGeometry,
} from "../../src/scene/scene.ts";
import type { AggregateOp, TransformSpec } from "../../src/spec/spec.ts";
import { withPicker } from "../helpers/picker.ts";

beforeAll(() => historiesLoaded());

/** A seeded generator of numbers in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** A row's group name. */
function nameOf(t: Table, row: number): string {
  const { codes, dictionary } = t.categories("g" as never);
  return dictionary[codes[row]!]!;
}

/** The positions a selection holds of `source`, tested row by row. */
function heldBy(source: Table, selection: DataSelection | null): number[] {
  if (!selection) return [];
  if (selection.kind === "rows") return [...selection.rows.positions()];
  const { at } = compileExpression(selection.expression, source);
  return Array.from({ length: source.length }, (_, p) => p).filter((p) => at(p) === true);
}

/** Tables as charts read them, whatever their fields. */
const untyped = (columns: Parameters<typeof table>[0], name = "sales"): Table =>
  table(columns, { name }) as unknown as Table;

const OPS: readonly AggregateOp[] = [
  "count",
  "sum",
  "mean",
  "median",
  "min",
  "max",
  "q1",
  "q3",
  "stdev",
  "variance",
  "distinct",
  "first",
  "last",
];

describe("selected statistics of a derived aggregate", () => {
  /** Rows in eight groups, values to a tenth with ties, some missing and some huge, in a random order `t`. */
  function rowsOf(random: () => number, count: number) {
    return {
      g: Array.from({ length: count }, () => `g${Math.floor(random() * 8)}`),
      v: Float64Array.from({ length: count }, () => {
        const r = random();
        return r < 0.05
          ? Number.NaN
          : r < 0.08
            ? (random() - 0.5) * 1e15
            : Math.round(random() * 400) / 10;
      }),
      t: Float64Array.from({ length: count }, () => random()),
      u: Float64Array.from({ length: count }, () => random() * 100),
    };
  }
  /** Sorted, then one aggregate of each op over `v`: first and last follow `t`. */
  const steps: TransformSpec[] = [
    { sort: "t" },
    {
      aggregate: OPS.map((op) => (op === "count" ? { op, as: op } : { op, field: "v", as: op })),
      by: ["g"],
    },
  ];

  it("are the aggregate's of the selected rows under random changes", () => {
    const random = seeded(16_6);
    const columns = rowsOf(random, 400);
    const source = untyped({ ...columns, g: category(columns.g) });
    const store = selectionStore(source);
    const derived = deriveTable(source, steps);
    const relation = relationTo(derived, source)!;
    const coverages = OPS.map((op) => coverageOf(relation, op, store, "c"));
    const holds = coverages.map((c) => c.hold());
    /** The worst relative error of each op, over every step. */
    const worst = new Map<string, number>();
    let rows = new RowSet(source);
    let at = 30;
    for (let step = 0; step < 120; step++) {
      const r = random();
      let selection: DataSelection | null;
      if (r < 0.5) {
        at += random() < 0.5 ? -1 : 1;
        selection = selectWhere(
          col("u")
            .ge(at)
            .and(col("u").le(at + 30)),
        );
      } else if (r < 0.8) {
        rows = rows.copy();
        for (let k = 0; k < 4; k++) {
          const row = Math.floor(random() * source.length);
          if (rows.has(row)) rows.delete(row);
          else rows.add(row);
        }
        selection = selectRows(rows);
      } else if (r < 0.85) selection = selectWhere(true);
      else if (r < 0.9) selection = selectRows(new RowSet(source).add(Math.floor(random() * 400)));
      else selection = selectWhere(col("g").eq(`g${Math.floor(random() * 8)}`));
      store.set("c", selection);
      // The oracle: the same steps over the selected rows alone.
      const picked = heldBy(source, selection);
      const subset = untyped({
        g: picked.map((p) => columns.g[p]!),
        v: Float64Array.from(picked, (p) => columns.v[p]!),
        t: Float64Array.from(picked, (p) => columns.t[p]!),
      });
      const want = deriveTable(subset, steps);
      const wantRow = new Map(Array.from({ length: want.length }, (_, i) => [nameOf(want, i), i]));
      for (let target = 0; target < derived.length; target++) {
        const key = nameOf(derived, target);
        const row = wantRow.get(key);
        for (const [k, op] of OPS.entries()) {
          const measure = coverages[k]!.measure(target, op)!;
          const expected =
            row === undefined
              ? op === "count" || op === "sum" || op === "distinct"
                ? 0
                : Number.NaN
              : want.numbers(op as never)[row]!;
          const got = measure.selected;
          if (Number.isNaN(expected)) {
            expect(got, `${op} of ${key}, step ${step}`).toBeNaN();
            continue;
          }
          const error = expected === got ? 0 : Math.abs(got - expected) / Math.abs(expected);
          worst.set(op, Math.max(worst.get(op) ?? 0, error));
          // Sums and means are compensated, deviations run in the producer's order.
          const allowed = op === "sum" || op === "mean" || op === "stdev" || op === "variance";
          expect(error, `${op} of ${key}, step ${step}`).toBeLessThanOrEqual(allowed ? 1e-12 : 0);
        }
      }
    }
    for (const release of holds) release();
    // Every op was checked against something.
    expect([...worst.keys()].sort()).toEqual([...OPS].sort());
  });

  it("are exact quantiles of many groups, under steps touching few and many of them", () => {
    const random = seeded(16_62);
    const count = 3_000;
    // Three hundred groups of values in halves from -5 to 5: ties, and zeros of both signs.
    const g = Array.from({ length: count }, () => `g${Math.floor(random() * 300)}`);
    const v = Float64Array.from({ length: count }, () => {
      const value = Math.round(random() * 20) / 2 - 5;
      return value === 0 && random() < 0.5 ? -0 : value;
    });
    const u = Float64Array.from({ length: count }, () => random() * 100);
    const source = untyped({ g: category(g), v, u });
    const quantiles = ["median", "q1", "q3"] as const;
    const derived = deriveTable(source, [
      { aggregate: quantiles.map((op) => ({ op, field: "v", as: op })), by: ["g"] },
    ]);
    const store = selectionStore(source);
    const relation = relationTo(derived, source)!;
    const coverage = coverageOf(relation, "median", store, "c");
    const release = coverage.hold();
    const groupOf = new Map<string, number[]>();
    for (let p = 0; p < count; p++) groupOf.set(g[p]!, [...(groupOf.get(g[p]!) ?? []), p]);
    let rows = new RowSet(source);
    let at = 30;
    let few = 0;
    for (let step = 0; step < 60; step++) {
      const touchesFew = random() < 0.5;
      if (touchesFew) {
        // One to three rows toggled: few groups worked out again.
        rows = rows.copy();
        for (let k = Math.floor(random() * 3); k >= 0; k--) {
          const row = Math.floor(random() * count);
          if (rows.has(row)) rows.delete(row);
          else rows.add(row);
        }
        store.set("c", selectRows(rows));
      } else {
        // A brush step: rows of most groups leave and join.
        at += random() < 0.5 ? -3 : 3;
        store.set(
          "c",
          selectWhere(
            col("u")
              .ge(at)
              .and(col("u").le(at + 40)),
          ),
        );
        rows = new RowSet(source);
        for (const p of heldBy(source, store.get("c"))) rows.add(p);
      }
      const held = new Set(heldBy(source, store.get("c")));
      for (let target = 0; target < derived.length; target++) {
        const members = groupOf.get(nameOf(derived, target))!;
        // The oracle: the selected values sorted as a typed array sorts them, -0 before 0.
        const sorted = Float64Array.from(
          members.filter((p) => held.has(p)),
          (p) => v[p]!,
        ).sort();
        for (const op of quantiles) {
          const got = coverage.measure(target, op)!.selected;
          const expected =
            sorted.length === members.length
              ? derived.numbers(op as never)[target]!
              : quantile(sorted, op === "median" ? 0.5 : op === "q1" ? 0.25 : 0.75);
          expect(Object.is(got, expected), `${op} of target ${target}, step ${step}`).toBe(true);
        }
      }
      if (touchesFew) few++;
    }
    expect(few).toBeGreaterThan(10);
    release();
  });

  it("work out again only the groups a change touches", () => {
    const random = seeded(16_63);
    const count = 3_000;
    const g = Array.from({ length: count }, (_, p) => `g${p % 300}`);
    const v = Float64Array.from({ length: count }, () => Math.round(random() * 100));
    const source = untyped({ g: category(g), v });
    const derived = deriveTable(source, [
      { aggregate: [{ op: "median", field: "v", as: "median" }], by: ["g"] },
    ]);
    const store = selectionStore(source);
    const coverage = coverageOf(relationTo(derived, source)!, "median", store, "c");
    const release = coverage.hold();
    const read = () => {
      for (let target = 0; target < derived.length; target++) coverage.measure(target, "median");
    };
    let rows = new RowSet(source);
    for (let p = 0; p < count; p += 2) rows.add(p);
    store.set("c", selectRows(rows));
    read();
    // Two rows of two groups toggled: those groups' ten contributors each are read again.
    rows = rows.copy().add(1).add(3);
    store.set("c", selectRows(rows));
    const before = coverageWork.incidences;
    read();
    expect(coverageWork.incidences - before).toBe(2 + 2 * 10);
    release();
  });

  it("sum values that cancel as the aggregate sums them, compensated", () => {
    const source = untyped({ g: ["a", "a", "a", "a"], v: [1e16, 1, -1e16, 5] });
    const steps: TransformSpec[] = [
      {
        aggregate: [
          { op: "sum", field: "v", as: "total" },
          { op: "mean", field: "v", as: "average" },
        ],
        by: ["g"],
      },
    ];
    const derived = deriveTable(source, steps);
    expect([derived.numbers("total" as never)[0], derived.numbers("average" as never)[0]]).toEqual([
      6, 1.5,
    ]);
    const store = selectionStore(source);
    const relation = relationTo(derived, source)!;
    const coverage = coverageOf(relation, "total", store, "c");
    const release = coverage.hold();
    for (const held of [[0, 1, 2, 3], [0, 1, 2], [1, 2, 3], [1], [0, 1]]) {
      store.set("c", selectRows(new RowSet(source).addAll(held)));
      const subset = untyped({
        g: held.map(() => "a"),
        v: Float64Array.from(held, (p) => source.numbers("v" as never)[p]!),
      });
      const want = deriveTable(subset, steps);
      for (const field of ["total", "average"])
        expect(coverage.measure(0, field)!.selected, `${field} of ${held}`).toBe(
          want.numbers(field as never)[0],
        );
    }
    release();
  });

  it("read an extreme's contributors again only once its last copy leaves", () => {
    const source = untyped({ g: ["a", "a", "a", "a"], v: [5, 9, 9, 1] });
    const store = selectionStore(source);
    const groups = groupRows(rowView(source), { by: ["g"], ops: { s: sum("v") } });
    const derived = deriveTable(source, [
      { aggregate: [{ op: "max", field: "v", as: "top" }], by: ["g"] },
    ]);
    groups.dispose();
    const coverage = coverageOf(relationTo(derived, source)!, "top", store, "c");
    const release = coverage.hold();
    const top = () => coverage.measure(0, "top")!.selected;
    store.set("c", selectRows(new RowSet(source).addAll([0, 1, 2])));
    expect(top()).toBe(9);
    // One 9 leaves: the other stays the maximum.
    store.set("c", selectRows(new RowSet(source).addAll([0, 2])));
    expect(top()).toBe(9);
    // The last 9 leaves: 5, read again.
    store.set("c", selectRows(new RowSet(source).addAll([0])));
    expect(top()).toBe(5);
    // A larger value joins.
    store.set("c", selectRows(new RowSet(source).addAll([0, 3, 1])));
    expect(top()).toBe(9);
    store.set("c", selectRows(new RowSet(source)));
    expect(top()).toBeNaN();
    release();
  });

  it("take first and last values in the order the aggregate reads its rows", () => {
    const source = untyped({ g: ["a", "a", "a"], v: [1, 2, 3], t: [3, 1, 2] });
    const store = selectionStore(source);
    const derived = deriveTable(source, [
      { sort: "t" },
      {
        aggregate: [
          { op: "first", field: "v", as: "first" },
          { op: "last", field: "v", as: "last" },
        ],
        by: ["g"],
      },
    ]);
    const relation = relationTo(derived, source)!;
    const [first, last] = ["first", "last"].map((f) => coverageOf(relation, f, store, "c"));
    const releases = [first!.hold(), last!.hold()];
    // Sorted by t: v 2, 3, 1. Selected 1 and 3: first 3, last 1.
    store.set("c", selectRows(new RowSet(source).addAll([0, 2])));
    expect([first!.measure(0, "first")!.selected, last!.measure(0, "last")!.selected]).toEqual([
      3, 1,
    ]);
    expect(derived.numbers("first" as never)[0]).toBe(2);
    for (const release of releases) release();
  });
});

/** Sales of three regions over three days. */
function sales() {
  return untyped({
    region: ["North", "North", "North", "South", "South", "East"],
    day: [1, 2, 3, 1, 2, 3],
    revenue: [10, 20, 30, 5, 15, 40],
  });
}

function drawn(marks: ChartMark[], source: Table) {
  const store = selectionStore(source);
  const selection = rowSelection({ store, channel: "c", lineage });
  const model = withPicker(
    new ChartModel({ locale: "en-US", timeZone: "UTC", marks, rowSelection: selection }),
  );
  model.setSize(600, 400, 1);
  selection.highlight(model);
  const geometry = () => model.scene(estimateText).panels[0]!.marks;
  geometry();
  return { model, store, selection, geometry };
}

/** A polyline's points as [x, y] pairs. */
const pointsOf = (g: LineGeometry) =>
  Array.from({ length: g.path.count }, (_, i) => [
    g.path.coords[i * 2]!,
    g.path.coords[i * 2 + 1]!,
  ]);

describe("marks of a derived aggregate drawing its selected statistics", () => {
  const byRegion = (source: Table) =>
    groupRows(rowView(source), { by: ["region"], ops: { average: mean("revenue") } })
      .table as unknown as Table;

  it("draw a line of means as the selected rows' means over the dimmed whole, with gaps", () => {
    const source = sales();
    const { model, store, geometry } = drawn(
      [line(byRegion(source), { x: "region", y: "average" })],
      source,
    );
    // North's days 1 and 2 (mean 15), South's day 1 (5), none of East's.
    store.set("c", selectRows(new RowSet(source).addAll([0, 1, 3])));
    const marks = geometry();
    // The series as the mark draws it, dimmed, under its selected values.
    const whole = marks.find((g) => !g.key.includes("\u0001")) as LineGeometry;
    const lit = marks.find((g) => g.key.endsWith("\u0001on")) as LineGeometry;
    expect(whole.draw.opacity ?? 1).toBeLessThan(1);
    const { x, y } = model.panels()[0]!;
    expect(pointsOf(whole)).toHaveLength(3);
    const want = [
      [x.map(0), y.map(15)],
      [x.map(1), y.map(5)],
    ];
    expect(pointsOf(lit).map(([px, py]) => [Math.round(px!), Math.round(py!)])).toEqual(
      want.map(([px, py]) => [Math.round(px!), Math.round(py!)]),
    );
  });

  it("draw a point of a mean at its selected rows' mean over the dimmed whole", () => {
    const source = sales();
    const { model, store, geometry } = drawn(
      [point(byRegion(source), { x: "region", y: "average" })],
      source,
    );
    store.set("c", selectRows(new RowSet(source).addAll([0, 1, 3, 4])));
    const marks = geometry();
    const of = (name: string) =>
      marks.find((g) => g.key.endsWith(`\u0001${name}`)) as PointGeometry | undefined;
    // North (15 of 20) and South (all of it, 10) partly and wholly; East none.
    const { y } = model.panels()[0]!;
    expect(of("statistic")!.count).toBe(1);
    expect(of("statistic")!.coords[1]).toBeCloseTo(y.map(15), 3);
    expect(of("under")!.coords[1]).toBeCloseTo(y.map(20), 3);
    expect(of("on")!.count).toBe(1);
    expect(of("off")!.count).toBe(1);
  });

  it("draw an area of sums as its selected part from the base", () => {
    const source = sales();
    const sums = groupRows(rowView(source), { by: ["region"], ops: { revenue: sum("revenue") } });
    const { model, store, geometry } = drawn(
      [area(sums.table as unknown as Table, { x: "region", y: "revenue" })],
      source,
    );
    store.set("c", selectWhere(col("day").le(2)));
    const lit = geometry().find((g) => g.key.endsWith("\u0001on")) as AreaGeometry;
    const { y } = model.panels()[0]!;
    // North 30 of 60, South 20 of 20, East none (its base).
    const tops = Array.from({ length: lit.upper.count }, (_, i) => lit.upper.coords[i * 2 + 1]!);
    expect(tops.map((v) => Math.round(v))).toEqual([30, 20, 0].map((v) => Math.round(y.map(v))));
  });

  it.each(["median", "min", "max", "stdev", "distinct", "last"] as const)(
    "draw bars of %s at their selected rows' statistic, 0.6 as wide",
    (op) => {
      const source = untyped({
        region: ["North", "North", "North", "North", "South"],
        day: [1, 2, 3, 4, 1],
        revenue: [10, 30, 20, 30, 5],
      });
      const derived = deriveTable(source, [
        { aggregate: [{ op, field: "revenue", as: "value" }], by: ["region"] },
      ]);
      const { model, store, geometry } = drawn([bar(derived, { x: "region", y: "value" })], source);
      // North's days 1 to 3: 10, 30, 20.
      store.set("c", selectWhere(col("day").le(3)));
      const want = { median: 20, min: 10, max: 30, stdev: 10, distinct: 3, last: 20 }[op];
      const rects = geometry().filter((g): g is RectGeometry => g.kind === "rect");
      const of = (name: string) => rects.find((g) => g.key.endsWith(`\u0001${name}`))!;
      const y = model.panels()[0]!.y;
      const statistic = of("statistic").rects;
      expect(statistic[1]).toBeCloseTo(y.map(want), 3);
      expect(statistic[2]).toBeCloseTo(of("under").rects[2]! * 0.6, 3);
      expect(of("under").fillOpacity).toBeCloseTo(DIM);
    },
  );
});

describe("marks of a derived aggregate, from review", () => {
  /** Numbers and names of a scene's geometry, in order. */
  const flat = (marks: unknown) =>
    JSON.stringify(marks, (key, value) =>
      key === "draw" ? undefined : ArrayBuffer.isView(value) ? Array.from(value as never) : value,
    );

  it("draw lines all of whose rows are selected as with no selection: slots, labels, color", () => {
    const source = untyped({
      region: ["North", "North", "South", "South"],
      kind: ["a", "b", "a", "b"],
      revenue: [10, 20, 5, 15],
    });
    const groups = groupRows(rowView(source), {
      by: ["region", "kind"],
      ops: { average: mean("revenue"), total: sum("revenue") },
    });
    const marks = () => [
      line(groups.table as unknown as Table, {
        x: "region",
        y: "average",
        series: "kind",
        dodge: true,
        labels: { at: "last" },
      }),
      area(groups.table as unknown as Table, { x: "region", y: "total", series: "kind" }),
    ];
    const plain = drawn(marks(), source);
    const all = drawn(marks(), source);
    all.store.set("c", selectWhere(true));
    expect(flat(all.geometry())).toBe(flat(plain.geometry()));
  });

  it("draw the selected parts of a curved stack's layers from their own bases", () => {
    const source = untyped({
      region: ["North", "North", "South", "East"],
      day: [1, 2, 1, 1],
      a: [4, 6, 5, 3],
      b: [8, 12, 5, 3],
    });
    const sums = groupRows(rowView(source), {
      by: ["region"],
      ops: { a: sum("a"), b: sum("b") },
    }).table as unknown as Table;
    const { model, store, geometry } = drawn(
      [area(sums, { x: "region", y: ["a", "b"], stack: true, curve: "monotone" })],
      source,
    );
    // North's day 1: a 4 of 10, b 8 of 20; South and East whole.
    store.set("c", selectWhere(col("day").eq(1)));
    const lit = geometry().filter(
      (g): g is AreaGeometry => g.kind === "area" && g.key.endsWith("\u0001on"),
    );
    const { y } = model.panels()[0]!;
    expect(lit).toHaveLength(2);
    // Layer b's part stands on layer a's whole top (10), not its selected part's (4).
    const [, b] = lit;
    expect(b!.lower!.coords[1]).toBeCloseTo(y.map(10), 3);
    expect(b!.upper.coords[1]).toBeCloseTo(y.map(18), 3);
  });

  it("leave an area's selected part out between targets none of whose rows are", () => {
    const source = untyped({
      region: ["North", "North", "South", "East", "West"],
      day: [1, 2, 1, 1, 1],
      revenue: [10, 20, 5, 15, 25],
    });
    const sums = groupRows(rowView(source), { by: ["region"], ops: { revenue: sum("revenue") } });
    const { store, geometry } = drawn(
      [area(sums.table as unknown as Table, { x: "region", y: "revenue" })],
      source,
    );
    const litOf = () =>
      geometry().find((g) => g.kind === "area" && g.key.endsWith("\u0001on")) as
        | AreaGeometry
        | undefined;
    // North's day 1 only: the part comes down to South's base, and stops there.
    store.set("c", selectRows(new RowSet(source).add(0)));
    expect(litOf()!.upper.count).toBe(2);
    // None selected: no lit outline along the base.
    store.set("c", selectRows(new RowSet(source)));
    expect(litOf()?.upper.count ?? 0).toBe(0);
  });

  it("draw targets of no contributors as none selected", () => {
    // Counts of v, none of whose values is a number: every target counts no rows.
    const source = untyped({ region: ["North", "South"], v: [Number.NaN, Number.NaN] });
    const counted = deriveTable(source, [
      { aggregate: [{ op: "count", field: "v", as: "n" }], by: ["region"] },
    ]);
    const { store, geometry } = drawn([line(counted, { x: "region", y: "n" })], source);
    store.set("c", selectRows(new RowSet(source)));
    const lines = geometry().filter((g) => g.kind === "line") as LineGeometry[];
    const drawnWhole = lines.filter((g) => g.path.count > 0);
    expect(drawnWhole.every((g) => (g.draw.opacity ?? 1) < 1)).toBe(true);
  });

  it("draw a line's selected statistics at the line's own opacity", () => {
    const source = untyped({
      region: ["North", "North", "South", "South"],
      revenue: [10, 30, 10, 30],
    });
    const means = groupRows(rowView(source), { by: ["region"], ops: { average: mean("revenue") } });
    const marks = () => [
      line(means.table as unknown as Table, { x: "region", y: "average", stroke: "#3366cc80" }),
    ];
    const { store, geometry } = drawn(marks(), source);
    const [plain] = drawn(marks(), source).geometry() as LineGeometry[];
    store.set("c", selectRows(new RowSet(source).addAll([0, 2])));
    const lit = geometry().find((g) => g.key.includes("\u0001on")) as LineGeometry;
    // Means 10 where the whole's are 20: drawn apart from it, in the line's own paint.
    expect([lit.stroke, lit.draw.opacity ?? 1]).toEqual([plain!.stroke, plain!.draw.opacity ?? 1]);
  });

  it("keep drawing a statistic after the chart is given the same marks again", () => {
    const source = sales();
    const means = groupRows(rowView(source), { by: ["region"], ops: { average: mean("revenue") } });
    const marks = () => [bar(means.table as unknown as Table, { x: "region", y: "average" })];
    const { model, store, selection, geometry } = drawn(marks(), source);
    store.set("c", selectWhere(col("day").le(2)));
    const parts = () =>
      geometry()
        .filter((g) => g.kind === "rect")
        .map((g) => g.key.split("\u0001")[1])
        .sort();
    const before = parts();
    expect(before).toContain("statistic");
    model.update({
      marks: marks(),
      locale: "en-US",
      timeZone: "UTC",
      rowSelection: selection,
    });
    expect(parts()).toEqual(before);
  });

  it("draw a statistic of a zero whole in a normalized stack in the partial look", () => {
    // North's a: mean(-10, 10) = 0; its b: 100.
    const source = untyped({
      region: ["North", "North", "North"],
      kind: ["a", "a", "b"],
      revenue: [-10, 10, 100],
    });
    const means = groupRows(rowView(source), {
      by: ["region", "kind"],
      ops: { average: mean("revenue") },
    });
    const { store, geometry } = drawn(
      [
        bar(means.table as unknown as Table, {
          x: "region",
          y: "average",
          series: "kind",
          stack: "fill",
        }),
      ],
      source,
    );
    store.set("c", selectRows(new RowSet(source).add(1)));
    const keys = geometry()
      .filter((g) => g.kind === "rect" && (g as RectGeometry).count > 0)
      .map((g) => g.key.split("\u0001")[1]);
    expect(keys).toContain("partial");
    expect(keys).not.toContain("statistic");
  });

  it("refuse summaries of a table any field of which reads several rows", () => {
    const source = untyped({ g: ["a", "a", "b"], v: [1, 2, 3], t: [1, 2, 3] });
    const rolled = deriveTable(source, [
      { rolling: [{ op: "mean", field: "v", as: "smooth" }], size: 2, by: ["g"] },
    ]);
    const make = (mark: ChartMark) => () =>
      new ChartModel({
        marks: [mark],
        rowSelection: rowSelection({ store: selectionStore(source), channel: "c", lineage }),
      });
    for (const mark of [
      histogram(rolled, { x: "smooth" }),
      heatmap(rolled, { x: "g", y: "g", color: "smooth" }),
      candlestick(rolled, { x: "t", open: "v", high: "smooth", low: "v", close: "v" }),
    ])
      expect(make(mark)).toThrow("which a selection through lineage does not highlight yet");
  });
});

describe("inspection of a derived aggregate's statistics", () => {
  it("says the whole's and the selected rows' statistic on series marks", () => {
    const source = sales();
    const means = groupRows(rowView(source), { by: ["region"], ops: { average: mean("revenue") } });
    const { model, store, geometry } = drawn(
      [bar(means.table as unknown as Table, { x: "region", y: "average" })],
      source,
    );
    store.set("c", selectWhere(col("day").le(2)));
    geometry();
    const { x, y } = model.panels()[0]!;
    const [inspected] = model.inspect(x.map(0), y.map(5))!.points;
    expect(inspected!.coverage).toEqual({
      selected: 2,
      total: 3,
      state: "partial",
      measure: { field: "average", selected: 15, total: 20 },
      channel: "c",
    });
    expect(inspected!.text).toBe("20; selected mean 15, 2 of 3 rows");
  });

  it("says no measure of a statistic with no value", () => {
    const source = sales();
    const deviations = deriveTable(source, [
      { aggregate: [{ op: "stdev", field: "revenue", as: "spread" }], by: ["region"] },
    ]);
    const { model, store, geometry } = drawn(
      [bar(deviations, { x: "region", y: "spread" })],
      source,
    );
    // One of North's rows: a deviation of one value has none.
    store.set("c", selectRows(new RowSet(source).add(0)));
    geometry();
    const { x, y } = model.panels()[0]!;
    const [inspected] = model.inspect(x.map(0), y.map(1))!.points;
    expect(inspected!.coverage).toEqual({ selected: 1, total: 3, state: "partial", channel: "c" });
    expect(inspected!.text).toBe("10; 1 of 3 rows selected");
  });

  it("gives layout items their coverage", () => {
    const source = sales();
    const sums = groupRows(rowView(source), { by: ["region"], ops: { revenue: sum("revenue") } });
    const { model, store, geometry } = drawn(
      [pie(sums.table as unknown as Table, { category: "region", value: "revenue" })],
      source,
    );
    store.set("c", selectWhere(col("day").le(2)));
    geometry();
    const key = model.stepItem(undefined, 1)!;
    const [item] = model.inspectItem(key)!.points;
    expect(item!.coverage).toEqual({
      selected: 2,
      total: 3,
      state: "partial",
      measure: { field: "revenue", selected: 30, total: 60 },
      channel: "c",
    });
  });
});

describe("summaries of a filter's rows bound to the table it comes from", () => {
  /** Numbers and names of a scene's geometry, in order: what drawing it reads. */
  function flat(value: unknown, out: (number | string)[] = [], depth = 0): (number | string)[] {
    if (value === null || value === undefined || depth > 8 || typeof value === "function")
      return out;
    if (typeof value === "number") out.push(value);
    else if (typeof value !== "object") out.push(String(value));
    else if (ArrayBuffer.isView(value)) for (const v of value as Float64Array) out.push(v);
    else if (Array.isArray(value)) for (const v of value) flat(v, out, depth + 1);
    else
      for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
        if (key === "draw") continue;
        out.push(key);
        flat(v, out, depth + 1);
      }
    return out;
  }

  const random = seeded(42);
  const count = 120;
  const columns = {
    x: Float64Array.from({ length: count }, () => Math.round(random() * 200 - 20) / 10),
    y: Float64Array.from({ length: count }, () => Math.round(random() * 400) / 10),
    low: Float64Array.from({ length: count }, () => random() * 10),
    high: Float64Array.from({ length: count }, () => 20 + random() * 10),
    g: category(Array.from({ length: count }, () => (random() < 0.5 ? "N" : "S"))),
  };
  const cases: { name: string; make: (t: Table) => ChartMark }[] = [
    { name: "histogram", make: (t) => histogram(t, { x: "y" }) },
    { name: "boxplot", make: (t) => boxplot(t, { x: "g", y: "y" }) },
    { name: "boxen", make: (t) => boxen(t, { x: "g", y: "y" }) },
    { name: "violin", make: (t) => violin(t, { x: "g", y: "y" }) },
    {
      name: "candlestick",
      make: (t) => candlestick(t, { x: "x", open: "low", high: "high", low: "low", close: "y" }),
    },
    { name: "heatmap", make: (t) => heatmap(t, { x: "g", y: "g", color: "y" }) },
  ];

  it.each(cases)("$name draws as a store of the filtered table does", (c) => {
    const source = untyped(columns);
    const kept = deriveTable(source, [{ filter: [">=", ["field", "x"], 0] }, { sort: "y" }]);
    const through = drawn([c.make(kept)], source);
    const direct = drawn([c.make(kept)], kept);
    // The kept rows' positions of the source's.
    const xs = source.numbers("x" as never);
    const ys = source.numbers("y" as never);
    const positions = Array.from({ length: count }, (_, i) => i)
      .filter((i) => xs[i]! >= 0)
      .sort((a, b) => ys[a]! - ys[b]! || a - b);
    for (let step = 0; step < 6; step++) {
      const picked = Array.from({ length: count }, (_, i) => i).filter(() => random() < 0.4);
      through.store.set("c", selectRows(new RowSet(source).addAll(picked)));
      const inKept = new Set(picked);
      direct.store.set(
        "c",
        selectRows(
          new RowSet(kept).addAll(positions.flatMap((p, at) => (inKept.has(p) ? [at] : []))),
        ),
      );
      expect(flat(through.geometry())).toEqual(flat(direct.geometry()));
    }
  });
});
