// Summaries highlighting a store's selection follow its changes
// (marks/selected-counts.ts, marks/rank-trees.ts): each family draws, frame
// by frame, what a pass over the selected rows draws (a new chart of the
// same marks, which counts them once), under brush steps, toggles, clears,
// appends, drops, and edits, with ties, missing values, emptied and fully
// selected groups, and a selection of one row.
import v8 from "node:v8";
import vm from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { mean } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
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
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { histogram } from "../../src/marks/histogram.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { followWork } from "../../src/marks/selection-changes.ts";
import { followersLoaded } from "../../src/marks/summary-following.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { historiesLoaded } from "../../src/model/membership-history.ts";
import { membershipOf } from "../../src/model/memberships.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";

beforeAll(() => Promise.all([historiesLoaded(), followersLoaded()]));

/** A seeded generator of numbers in [0, 1). */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const GROUPS = ["a", "b", "c", "d"];

/** Rows with ties (values to a tenth), missing values, a rare group, and weights some of which are zero or missing. */
function rowsOf(random: () => number, count: number) {
  const x = Float64Array.from({ length: count }, () =>
    random() < 0.05 ? Number.NaN : Math.round(random() * 1000) / 10,
  );
  const u = Float64Array.from({ length: count }, () => random() * 100);
  const w = Float64Array.from({ length: count }, () => {
    const r = random();
    return r < 0.05 ? Number.NaN : r < 0.1 ? 0 : Math.round(random() * 50) / 10;
  });
  // Group "d" holds a few rows only, so selections empty it and hold it whole.
  const g = Array.from({ length: count }, () =>
    random() < 0.03 ? "d" : GROUPS[Math.floor(random() * 3)]!,
  );
  const s = Array.from({ length: count }, () => (random() < 0.5 ? "p" : "q"));
  return { x, u, w, g, s };
}

/** Numbers and names of a scene's geometry, in order: what drawing it reads. */
function flat(value: unknown, out: (number | string)[] = [], depth = 0): (number | string)[] {
  if (value === null || value === undefined || depth > 8 || typeof value === "function") return out;
  if (typeof value === "number") out.push(value);
  else if (typeof value !== "object") out.push(String(value));
  else if (ArrayBuffer.isView(value)) for (const v of value as Float64Array) out.push(v);
  else if (Array.isArray(value)) for (const v of value) flat(v, out, depth + 1);
  else {
    const record = value as Record<string, unknown>;
    // Buffers of points (polylines, points, segments, rects) hold room past what they draw.
    const width = record.kind === "segments" ? 4 : record.kind === "rect" ? 4 : 2;
    for (const [key, v] of Object.entries(record)) {
      if (key === "draw") continue;
      out.push(key);
      if ((key === "coords" || key === "rects") && typeof record.count === "number")
        flat((v as Float32Array).subarray(0, record.count * width), out, depth + 1);
      else flat(v, out, depth + 1);
    }
  }
  return out;
}

/**
 * Where two scenes' geometry (or items) differ, if anywhere: numbers within
 * float32 rounding of a pixel coordinate by default, or a relative `tolerance`.
 */
function same(a: unknown, b: unknown, tolerance?: number): string | undefined {
  const [x, y] = [flat(a), flat(b)];
  if (x.length !== y.length) return `lengths ${x.length} and ${y.length}`;
  for (let i = 0; i < x.length; i++) {
    const [p, q] = [x[i]!, y[i]!];
    if (typeof p === "number" && typeof q === "number") {
      if (Number.isNaN(p) && Number.isNaN(q)) continue;
      const allowed = tolerance === undefined ? 1e-3 + 1e-6 * Math.abs(q) : tolerance * Math.abs(q);
      if (Math.abs(p - q) <= allowed) continue;
    } else if (p === q) continue;
    return `at ${i} (${x.slice(Math.max(0, i - 6), i).join(" ")}): ${p} and ${q}`;
  }
  return undefined;
}

type Family = { name: string; marks: (t: Table) => ChartMark[] };

const FAMILIES: Family[] = [
  { name: "histogram", marks: (t) => [histogram(t, { x: "x" })] },
  { name: "weighted histogram", marks: (t) => [histogram(t, { x: "x", weight: "w" })] },
  {
    name: "cumulative stacked histogram of series",
    marks: (t) => [histogram(t, { x: "x", series: "s", stack: true, cumulative: true })],
  },
  { name: "histogram steps", marks: (t) => [histogram(t, { x: "x", element: "step" })] },
  { name: "box plot", marks: (t) => [boxplot(t, { x: "g", y: "x" })] },
  { name: "box plot of series", marks: (t) => [boxplot(t, { x: "g", y: "x", series: "s" })] },
  {
    name: "box plot, range whiskers",
    marks: (t) => [boxplot(t, { x: "g", y: "x", whiskers: "range" })],
  },
  {
    name: "box plot, custom whiskers",
    marks: (t) => [boxplot(t, { x: "g", y: "x", whiskers: 0.5 })],
  },
  { name: "boxen", marks: (t) => [boxen(t, { x: "g", y: "x" })] },
  { name: "boxen, full depth", marks: (t) => [boxen(t, { x: "g", y: "x", depth: "full" })] },
  { name: "violin", marks: (t) => [violin(t, { x: "g", y: "x" })] },
  { name: "violin, quartiles", marks: (t) => [violin(t, { x: "g", y: "x", inner: "quartiles" })] },
  { name: "pie", marks: (t) => [pie(t, { category: "g", value: "w", labels: false })] },
  { name: "pie of rows", marks: (t) => [pie(t, { category: "g", labels: false })] },
  { name: "funnel", marks: (t) => [funnel(t, { category: "g", value: "w", labels: false })] },
  {
    name: "Sankey",
    marks: (t) => [sankey(t, { source: "g", target: "s", value: "w", labels: false })],
  },
  { name: "treemap", marks: (t) => [treemap(t, { path: ["g", "s"], value: "w" })] },
  { name: "sunburst", marks: (t) => [sunburst(t, { path: ["g", "s"] })] },
];

/**
 * A followed chart and a chart given new marks each frame, which count the
 * selection once, of the same table and store: the second keeps what a
 * chart keeps across frames (the colors its nodes were given first).
 */
function charts(source: Table, family: Family) {
  const store = selectionStore(source);
  const selection = rowSelection({ store, channel: "focus" });
  const config = () => ({
    marks: family.marks(source),
    locale: "en-US",
    timeZone: "UTC",
    rowSelection: selection,
  });
  const chart = () => {
    const model = new ChartModel(config());
    model.setSize(500, 300, 1);
    selection.highlight(model);
    return model;
  };
  const followed = chart();
  const fresh = chart();
  const frame = (model: ChartModel) => model.scene(estimateText).panels[0]!.marks;
  return {
    store,
    check(step: string) {
      fresh.update(config());
      const problem = same(frame(followed), frame(fresh));
      expect(problem, `${family.name}, ${step}`).toBeUndefined();
      // Layout marks' items say what the selection holds of them, as counted once.
      const items = (model: ChartModel) => {
        const points = [];
        const seen = new Set<string>();
        for (let key = model.items?.stepItem(undefined, 1); key && !seen.has(key); ) {
          seen.add(key);
          points.push(model.inspectItem(key)?.points[0]);
          key = model.items?.stepItem(key, 1);
        }
        return points;
      };
      // Sums summed compensated are within a relative 1e-12 of the pass's.
      expect(same(items(followed), items(fresh), 1e-12), `${family.name} items, ${step}`).toBe(
        undefined,
      );
    },
  };
}

describe.each(FAMILIES)("$name following a store's selection", (family) => {
  it("draws each frame as a pass over the selected rows does", () => {
    const random = seeded(family.name.length * 7919 + 1);
    const columns = rowsOf(random, 300);
    const source = table(
      { ...columns, g: category(columns.g), s: category(columns.s) },
      { maxRows: 360 },
    ) as unknown as Table;
    const { store, check } = charts(source, family);
    let rows = new RowSet(source);
    const set = (selection: DataSelection | null) => store.set("focus", selection);
    let at = 20;
    const [before, moved] = [followWork.rebuilds, followWork.moved];
    for (let step = 0; step < 80; step++) {
      const r = random();
      let what: string;
      if (r < 0.4) {
        // A brush moving a little: few rows leave and join.
        at += random() < 0.5 ? -1 : 1;
        set(
          selectWhere(
            col("u")
              .ge(at)
              .and(col("u").le(at + 25)),
          ),
        );
        what = `brush at ${at}`;
      } else if (r < 0.6) {
        // Toggles of a few rows, a row set as a click with Ctrl writes.
        rows = rows.copy();
        for (let k = 0; k < 3; k++) {
          const row = Math.floor(random() * source.length);
          if (rows.has(row)) rows.delete(row);
          else rows.add(row);
        }
        set(selectRows(rows));
        what = "toggles";
      } else if (r < 0.65) {
        set(null);
        what = "a clear";
      } else if (r < 0.7) {
        set(selectWhere(true));
        what = "every row";
      } else if (r < 0.74) {
        rows = new RowSet(source).add(Math.floor(random() * source.length));
        set(selectRows(rows));
        what = "one row";
      } else if (r < 0.78) {
        set(selectWhere(col("g").eq("d")));
        what = "group d whole";
      } else if (r < 0.84) {
        // Past `maxRows`, appends drop rows from the front.
        const more = rowsOf(random, 20);
        source.append({ ...more, g: more.g, s: more.s } as never);
        rows = new RowSet(source);
        what = "an append";
      } else if (r < 0.9) {
        const row = Math.floor(random() * source.length);
        source.set("x" as never, row, (Math.round(random() * 1000) / 10) as never);
        what = "an edit";
      } else {
        at += 7;
        set(
          selectWhere(
            col("u")
              .ge(at % 80)
              .and(col("u").le((at % 80) + 10)),
          ),
        );
        what = "a brush jump";
      }
      check(`step ${step}: ${what}`);
    }
    // Most frames moved the rows that changed rather than counting again.
    expect(followWork.moved).toBeGreaterThan(moved);
    expect(followWork.rebuilds - before).toBeLessThan(60);
  });
});

describe.each(FAMILIES)("$name at the bound of counting anew", (family) => {
  it("draws as a pass does with an eighth of the rows changed, and one more", () => {
    const random = seeded(family.name.length * 104729 + 3);
    const columns = rowsOf(random, 4_000);
    const source = table({
      ...columns,
      g: category(columns.g),
      s: category(columns.s),
    }) as unknown as Table;
    const { store, check } = charts(source, family);
    // The rows selected, oldest first: changes take from the front and add rows not selected yet.
    const held: number[] = Array.from({ length: 1_000 }, (_, row) => row);
    let next = held.length;
    const select = () => {
      const rows = new RowSet(source);
      for (const row of held) rows.add(row);
      store.set("focus", selectRows(rows));
    };
    const change = (rows: number) => {
      held.splice(0, rows >> 1);
      for (let k = rows >> 1; k < rows; k++) held.push(next++);
      select();
    };
    select();
    check("the first frame, a pass");
    change(10);
    check("the first change, counted anew");
    // An eighth of 4,000 rows is 500: the history lists so many, and summaries move them.
    for (const [rows, anew] of [
      [500, false],
      [501, true],
      [499, false],
    ] as const) {
      const [moved, rebuilds] = [followWork.moved, followWork.rebuilds];
      change(rows);
      check(`${rows} rows changed`);
      if (anew) {
        expect(followWork.rebuilds, `${rows} rows changed`).toBeGreaterThan(rebuilds);
        expect(followWork.moved, `${rows} rows changed`).toBe(moved);
      } else expect(followWork.moved - moved, `${rows} rows changed`).toBeGreaterThanOrEqual(rows);
    }
  });
});

describe("faceted summaries following a store's selection", () => {
  const faceted = ["histogram", "weighted histogram", "box plot", "violin"];
  it.each(
    FAMILIES.filter(({ name }) =>
      [...faceted, "pie", "funnel", "Sankey", "treemap"].includes(name),
    ),
  )("count each panel of a $name by a pass, keeping no counts a panel", (family) => {
    const random = seeded(17);
    const columns = rowsOf(random, 200);
    const source = table({
      ...columns,
      g: category(columns.g),
      s: category(columns.s),
    }) as unknown as Table;
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus" });
    const chart = () => {
      const model = new ChartModel({
        marks: family.marks(source),
        facet: facet("s"),
        locale: "en-US",
        timeZone: "UTC",
        rowSelection: selection,
      });
      model.setSize(500, 300, 1);
      selection.highlight(model);
      return model;
    };
    const followed = chart();
    const panels = (model: ChartModel) => model.scene(estimateText).panels.map((p) => p.marks);
    panels(followed);
    const [moved, rebuilds] = [followWork.moved, followWork.rebuilds];
    for (let at = 10; at < 20; at++) {
      store.set(
        "focus",
        selectWhere(
          col("u")
            .ge(at)
            .and(col("u").le(at + 30)),
        ),
      );
      expect(same(panels(followed), panels(chart())), `brush at ${at}`).toBeUndefined();
    }
    // A panel's counts would keep each row's item, 4 B a row of the table, and its trees.
    expect([followWork.moved, followWork.rebuilds]).toEqual([moved, rebuilds]);
  });
});

describe("summaries' indexes within a binding's budget", () => {
  /** A table of `count` rows of values in five groups. */
  const rows = (count: number) =>
    table({
      g: category(Array.from({ length: count }, (_, i) => `g${i % 5}`)),
      x: Float64Array.from({ length: count }, (_, i) => (i * 7919) % 1000),
      y: Float64Array.from({ length: count }, (_, i) => (i * 104729) % 1000),
    }) as unknown as Table;

  it("count by a pass past the budget, saying so once, and follow once within it", () => {
    const sales = rows(100_000);
    Object.assign(sales, { name: "sales" });
    const store = selectionStore(sales);
    const errors: Error[] = [];
    /** A chart of two box plots; one reporting to `errors`, else a new one, which counts by a pass. */
    const chart = (budget?: number, reports = false) => {
      const selection = rowSelection({ store, channel: "focus", budget });
      const model = new ChartModel({
        marks: [boxplot(sales, { x: "g", y: "x" }), boxplot(sales, { x: "g", y: "y" })],
        rowSelection: selection,
      });
      if (reports) model.report = (error) => errors.push(error);
      model.setSize(400, 300, 1);
      selection.highlight(model);
      return model;
    };
    const draw = (model: ChartModel) => model.scene(estimateText).panels[0]!.marks;
    /** Brush steps to `to`, each drawn as a new chart draws it; the rows moved and counts made again. */
    const brush = (model: ChartModel, from: number, to: number) => {
      const before = [followWork.moved, followWork.rebuilds];
      for (let at = from; at < to; at += 10) {
        store.set("focus", selectWhere(col("y").lt(at)));
        expect(same(draw(model), draw(chart()))).toBeUndefined();
      }
      return [followWork.moved - before[0]!, followWork.rebuilds - before[1]!];
    };
    // Two box plots' ranks, orders, and trees, about 8.25 B a row each, are past 16 B a row
    // with the membership: the chart is made, and draws by a pass.
    store.set("focus", selectWhere(col("y").lt(300)));
    const model = chart(undefined, true);
    draw(model);
    expect(brush(model, 310, 350)).toEqual([0, 0]);
    expect(errors.map((e) => [(e as { phase?: string }).phase, e.message])).toEqual([
      [
        "render",
        'rowSelection budget: highlighting boxplot (mark 0) of "sales" as its selection changes needs 1.7 MiB of indexes, past 1.5 MiB (16 bytes a row of "sales"); it counts the selected rows by a pass instead; give a larger budget to follow the changes, or accept the pass',
      ],
    ]);
    // A larger budget follows the changes.
    const larger = chart(4 * 2 ** 20, true);
    draw(larger);
    const [moved] = brush(larger, 350, 390);
    expect(moved).toBeGreaterThan(0);
    // The table shrunk under the default budget's floor (64 KiB) follows them too.
    sales.dropFirst(98_000);
    store.set("focus", selectWhere(col("y").lt(300)));
    draw(model);
    const [shrunk] = brush(model, 310, 350);
    expect(shrunk).toBeGreaterThan(0);
    expect(errors).toHaveLength(1);
  });

  it("check the budget of the configuration drawn, as it changes", () => {
    const source = rows(2_000);
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus", budget: 30_000 });
    const errors: Error[] = [];
    const config = (marks: ChartMark[]) => ({ marks, rowSelection: selection });
    const model = new ChartModel(config([boxplot(source, { x: "g", y: "x" })]));
    model.report = (error) => errors.push(error);
    model.setSize(400, 300, 1);
    selection.highlight(model);
    const draw = () => model.scene(estimateText);
    store.set("focus", selectWhere(col("y").lt(300)));
    draw();
    store.set("focus", selectWhere(col("y").lt(310)));
    draw();
    expect(errors).toEqual([]);
    // Two box plots keep 33,008 bytes, with the membership's 3,500 past 30,000: they count by a pass.
    model.update(
      config([boxplot(source, { x: "g", y: "x" }), boxplot(source, { x: "g", y: "y" })]),
    );
    const moved = followWork.moved;
    for (let at = 320; at < 350; at += 10) {
      store.set("focus", selectWhere(col("y").lt(at)));
      draw();
    }
    expect(followWork.moved).toBe(moved);
    expect(errors.map((e) => e.message.split(" as ")[0])).toEqual([
      "rowSelection budget: highlighting boxplot (mark 0) of the bound table",
    ]);
  });

  it("check the budget again as what summaries would keep grows, the table as it was", () => {
    const source = rows(2_000);
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus" });
    const errors: Error[] = [];
    // Ten rows shown, in bins a unit wide: few bins; every row shown, a thousand.
    const view = rowView(source, { filter: col("x").lt(10) });
    const model = new ChartModel({
      marks: [histogram(view, { x: "x", bins: { step: 1 } })],
      rowSelection: selection,
    });
    model.report = (error) => errors.push(error);
    model.setSize(400, 300, 1);
    selection.highlight(model);
    const draw = () => model.scene(estimateText);
    store.set("focus", selectWhere(col("y").lt(300)));
    draw();
    store.set("focus", selectWhere(col("y").lt(310)));
    draw();
    store.set("focus", selectWhere(col("y").lt(320)));
    draw();
    expect(errors).toEqual([]);
    view.setQuery({});
    const moved = followWork.moved;
    for (let at = 330; at < 360; at += 10) {
      store.set("focus", selectWhere(col("y").lt(at)));
      draw();
    }
    expect(followWork.moved).toBe(moved);
    expect(errors.map((e) => (e as { phase?: string }).phase)).toEqual(["render"]);
  });

  it("counts a histogram's bins as it bins them, before any are drawn", () => {
    const source = rows(100);
    const indexes = (mark: ChartMark) =>
      (mark as unknown as { selectionIndexes(zone: string): number }).selectionIndexes("local");
    // Each row's bin (4 B) and each bin's counts (64 B).
    expect(indexes(histogram(source, { x: "x", bins: [0, 250, 500, 750, 1000] }))).toBe(
      4 * 100 + 64 * 4,
    );
    expect(indexes(histogram(source, { x: "x", bins: [0, 500, 1000], series: "g" }))).toBe(
      4 * 100 + 64 * 2 * 5,
    );
  });

  it("count a violin's grids by the groups its rows fill, drawn or not", () => {
    // Ten category and series pairs of 100 possible, two rows each.
    const g = Array.from({ length: 20 }, (_, i) => `g${Math.floor(i / 2)}`);
    const s = Array.from({ length: 20 }, (_, i) => `s${Math.floor(i / 2)}`);
    const source = table({
      g: category(g),
      s: category(s),
      y: Float64Array.from({ length: 20 }, (_, i) => i),
    }) as unknown as Table;
    const mark = violin(source, { x: "g", y: "y", series: "s" });
    const before = (mark as unknown as { selectionIndexes(): number }).selectionIndexes();
    // Ten groups' grids of at least 100 points, 12 bytes each, besides the rows' 8 B and a word's 8 B.
    expect(before).toBe(8 * 20 + 8 + 12 * 100 * 10);
    expect(
      () =>
        new ChartModel({
          marks: [mark],
          rowSelection: rowSelection({ store: selectionStore(source), channel: "focus" }),
        }),
    ).not.toThrow();
  });

  it("count by a pass past the budget they share with routes through lineage, which highlight on", () => {
    const source = rows(2_000);
    const store = selectionStore(source);
    // At 4,000 rows the box plot alone keeps 40,000 bytes with the membership, within 40,000; with
    // the bar's lineage, about 1 KB more.
    const selection = rowSelection({ store, channel: "focus", budget: 40_000, lineage });
    const means = groupRows(rowView(source), { by: ["g"], ops: { average: mean("x") } });
    const errors: Error[] = [];
    const model = new ChartModel({
      marks: [
        boxplot(source, { x: "g", y: "x" }),
        bar(means.table as unknown as Table, { x: "g", y: "average" }),
      ],
      rowSelection: selection,
    });
    model.report = (error) => errors.push(error);
    model.setSize(400, 300, 1);
    selection.highlight(model);
    const draw = () => model.scene(estimateText);
    store.set("focus", selectWhere(col("y").lt(300)));
    draw();
    store.set("focus", selectWhere(col("y").lt(310)));
    draw();
    expect(errors).toEqual([]);
    source.append({
      g: Array.from({ length: 2_000 }, (_, i) => `g${i % 5}`),
      x: Float64Array.from({ length: 2_000 }, (_, i) => i % 1000),
      y: Float64Array.from({ length: 2_000 }, (_, i) => (i * 31) % 1000),
    } as never);
    store.set("focus", selectWhere(col("y").lt(320)));
    draw();
    store.set("focus", selectWhere(col("y").lt(330)));
    const moved = followWork.moved;
    draw();
    // The summaries' refusal, not the routes': the bar's highlight keeps its own budget.
    expect(
      errors.map((e) => [(e as { phase?: string }).phase, e.message.split(" needs")[0]]),
    ).toEqual([
      [
        "render",
        "rowSelection budget: highlighting boxplot (mark 0) of the bound table as its selection changes",
      ],
    ]);
    expect(
      [...selection.resolution(model).values()].map((r) => r.through?.stopped ?? false),
    ).toEqual([false, false]);
    // The box plot counts anew: nothing moved.
    expect(followWork.moved).toBe(moved);
    means.dispose();
  });

  it("counts anew, saying so once, once rows appended pass the budget", () => {
    const source = rows(2_000);
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus", budget: 30_000 });
    const errors: Error[] = [];
    const model = new ChartModel({
      marks: [boxplot(source, { x: "g", y: "x" })],
      rowSelection: selection,
    });
    model.report = (error) => errors.push(error);
    model.setSize(400, 300, 1);
    selection.highlight(model);
    const draw = () => model.scene(estimateText);
    store.set("focus", selectWhere(col("y").lt(300)));
    draw();
    store.set("focus", selectWhere(col("y").lt(310)));
    draw();
    expect(errors).toEqual([]);
    source.append({
      g: Array.from({ length: 2_000 }, (_, i) => `g${i % 5}`),
      x: Float64Array.from({ length: 2_000 }, (_, i) => i % 1000),
      y: Float64Array.from({ length: 2_000 }, (_, i) => (i * 31) % 1000),
    } as never);
    store.set("focus", selectWhere(col("y").lt(320)));
    draw();
    store.set("focus", selectWhere(col("y").lt(330)));
    const [before, rebuilds] = [followWork.moved, followWork.rebuilds];
    draw();
    expect(errors.map((e) => [(e as { phase?: string }).phase, e.message])).toEqual([
      [
        "render",
        "rowSelection budget: highlighting boxplot (mark 0) of the bound table as its selection changes needs 0.0 MiB of indexes, past 0.0 MiB (its budget); it counts the selected rows by a pass instead; give a larger budget to follow the changes, or accept the pass",
      ],
    ]);
    // Past it, the box plot keeps no trees: its rows are counted anew, not moved.
    expect([followWork.moved - before, followWork.rebuilds - rebuilds]).toEqual([0, 0]);
  });
});

describe("summaries' work following a store's selection", () => {
  /** A table of `count` rows, in four groups and two series. */
  const rows = (count: number) => {
    const random = seeded(count);
    const columns = rowsOf(random, count);
    return table({
      ...columns,
      g: category(columns.g),
      s: category(columns.s),
    }) as unknown as Table;
  };

  it.each(FAMILIES)("$name moves only a row toggled", (family) => {
    const source = rows(5_000);
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus" });
    const model = new ChartModel({ marks: family.marks(source), rowSelection: selection });
    model.setSize(500, 300, 1);
    selection.highlight(model);
    const draw = () => model.scene(estimateText);
    let held = new RowSet(source);
    for (let row = 0; row < 2_000; row += 3) held.add(row);
    store.set("focus", selectRows(held));
    draw();
    // From the second frame with other bytes on, the summary follows.
    held = held.copy().add(1);
    store.set("focus", selectRows(held));
    draw();
    const [moved, rebuilds] = [followWork.moved, followWork.rebuilds];
    held = held.copy().add(4);
    store.set("focus", selectRows(held));
    draw();
    // The row's bin, group, or items move; nothing is counted again.
    expect(followWork.rebuilds - rebuilds).toBe(0);
    expect(followWork.moved - moved).toBeGreaterThan(0);
    expect(followWork.moved - moved).toBeLessThanOrEqual(2);
  });

  it("keep weights that cancel as a pass sums them", () => {
    // One bin's weights: 1e16, 1, and -1e16; summed as they come, the 1 is lost.
    const source = table({
      x: Float64Array.from([1, 1, 1, 5]),
      w: Float64Array.from([1e16, 1, -1e16, 2]),
    }) as unknown as Table;
    const family: Family = {
      name: "weighted histogram",
      marks: (t) => [histogram(t, { x: "x", weight: "w", bins: [0, 2, 4, 6] })],
    };
    const { store, check } = charts(source, family);
    const steps: number[][] = [[0, 1, 2, 3], [1, 2, 3], [1, 3], [0, 1, 3], [1], [0, 1, 2]];
    for (const held of steps) {
      store.set("focus", selectRows(new RowSet(source).addAll(held)));
      check(`rows ${held.join()}`);
    }
  });

  it("make a box plot's ranks again when rows join its groups", () => {
    const source = rows(2_000);
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus" });
    const model = new ChartModel({
      marks: [boxplot(source, { x: "g", y: "x" })],
      rowSelection: selection,
    });
    model.setSize(500, 300, 1);
    selection.highlight(model);
    const draw = () => model.scene(estimateText);
    store.set("focus", selectWhere(col("u").lt(30)));
    draw();
    store.set("focus", selectWhere(col("u").lt(31)));
    draw();
    const rebuilds = followWork.rebuilds;
    source.append(rowsOf(seeded(7), 10) as never);
    store.set("focus", selectWhere(col("u").lt(32)));
    draw();
    expect(followWork.rebuilds - rebuilds).toBe(1);
    // Then it follows again.
    const moved = followWork.moved;
    store.set("focus", selectWhere(col("u").lt(33)));
    draw();
    expect(followWork.rebuilds - rebuilds).toBe(1);
    expect(followWork.moved).toBeGreaterThan(moved);
  });
});

describe("summaries following a store's selection, collected", () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc") as () => void;
  const collected = async (ref: WeakRef<object>) => {
    for (let i = 0; i < 10 && ref.deref(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      gc();
    }
    return ref.deref() === undefined;
  };

  it.each(FAMILIES)(
    "let the store's membership go with the chart, though $name stays",
    async (family) => {
      const source = table({
        ...rowsOf(seeded(3), 200),
      }) as unknown as Table;
      // The marks outlive the chart, as a framework's memoized marks do.
      const marks = family.marks(source);
      const membership = (() => {
        const store = selectionStore(source);
        const selection = rowSelection({ store, channel: "focus" });
        const model = new ChartModel({ marks, rowSelection: selection });
        model.setSize(400, 300, 1);
        selection.highlight(model);
        store.set("focus", selectWhere(col("u").lt(30)));
        model.scene(estimateText);
        store.set("focus", selectWhere(col("u").lt(31)));
        model.scene(estimateText);
        return new WeakRef(membershipOf(store as never, "focus"));
      })();
      expect(await collected(membership)).toBe(true);
      expect(marks).toHaveLength(1);
    },
  );
});
