// Brushing a scatter of a million rows, with a histogram, a box plot, and a
// violin following, each alone too; toggling one row; and bars of groups'
// means and medians following through lineage. Then what legend entries stand for.

import { mean } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { deriveTable } from "../../src/data/derive.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { rowView } from "../../src/data/row-view.ts";
import {
  type SelectionStore,
  selectionStore,
  selectRows,
  selectWhere,
} from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { point } from "../../src/marks/point.ts";
import { violin } from "../../src/marks/violin.ts";
import { coverageWork } from "../../src/model/coverage.ts";
import { legendMembers } from "../../src/model/legend.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { membershipOf } from "../../src/model/memberships.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { measure, N } from "./shared.ts";

/** What summaries' counts did (marks/selection-changes.ts), where the tree has it. */
type Work = { moved: number; rebuilds: number };
const work = await import("../../src/marks/selection-changes.ts").then(
  (module: { followWork?: Work }) => module.followWork,
  () => undefined,
);
// The followers load apart, as a page loads them on its first change:
// loaded first, where the tree has them, so that every case follows
// changes from its first step.
await import("../../src/marks/summary-following.ts").then(
  (module: { followersLoaded?: () => Promise<unknown> }) => module.followersLoaded?.(),
  () => undefined,
);

const STEPS = { warmup: 5, samples: 30 };

/** Times `step` as `measure` does, then says what summaries' counts did a step: rows moved by changes, counts made again. */
function measured(name: string, step: () => void) {
  const before = work && { ...work };
  measure(name, step, STEPS);
  if (!work || !before) return;
  const steps = STEPS.warmup + STEPS.samples;
  const moved = Math.round((work.moved - before.moved) / steps);
  const rebuilds = ((work.rebuilds - before.rebuilds) / steps).toFixed(2);
  console.log(`  a step: ${moved} rows moved, ${rebuilds} counts made again`);
}

/** A chart of `mark` highlighting `store`'s "brush" channel, through lineage where asked. */
function chartOf(mark: ChartMark, store: SelectionStore, through = false): ChartModel {
  const selection = rowSelection({ store, channel: "brush", ...(through && { lineage }) });
  const chart = new ChartModel({ marks: [mark], rowSelection: selection });
  chart.setSize(600, 400, 1);
  selection.highlight(chart);
  return chart;
}

export async function run(): Promise<void> {
  // Brushing a scatter of a million rows, with a histogram and a box plot
  // following it through one selection store: each step moves the brush (a
  // condition on x and y), and every chart draws its next scene. The steps
  // cycle through 20 places, so each one tests the condition again; the box
  // plot's rows are ordered by value once, the first time a selection is drawn.
  const brushed = table({
    x: Float64Array.from({ length: N }, () => Math.random() * 100),
    y: Float64Array.from({ length: N }, () => Math.random() * 100),
    g: category(Array.from({ length: N }, (_, i) => `g${i % 5}`)),
  });
  const focus = selectionStore(brushed);
  const linked = [
    point(brushed, { x: "x", y: "y" }),
    histogram(brushed, { x: "y" }),
    boxplot(brushed, { x: "g", y: "y" }),
  ].map((mark) => chartOf(mark, focus as never));
  let place = 0;
  const moveBrush = () => {
    const a = 10 + (place++ % 20);
    focus.set(
      "brush",
      selectWhere(
        col("x")
          .ge(a)
          .and(col("x").le(a + 30))
          .and(col("y").ge(20).and(col("y").le(60))),
      ),
    );
  };
  moveBrush();
  for (const chart of linked) chart.scene(estimateText, true);
  measured("row selection: brush 1M points, scatter, histogram, box plot follow", () => {
    moveBrush();
    for (const chart of linked) chart.scene(estimateText, true);
  });
  // Each chart alone: a brush step's membership, then its own scene.
  const alone: [string, ChartModel][] = [
    ["scatter", linked[0]!],
    ["histogram", linked[1]!],
    ["box plot", linked[2]!],
    ["violin", chartOf(violin(brushed, { x: "g", y: "y" }), focus as never)],
  ];
  for (const [name, chart] of alone) {
    moveBrush();
    chart.scene(estimateText, true);
    measured(`row selection: brush 1M points, ${name} alone`, () => {
      moveBrush();
      chart.scene(estimateText, true);
    });
  }
  // Brush jumps, as a brush moved far at once: each step changes more than
  // an eighth of the rows (the cycle's jump back to its start), so that
  // summaries count again from the bytes rather than move the rows.
  let jumps = 0;
  const jumpBrush = () => {
    const a = jumps++ % 2 === 0 ? 10 : 29;
    focus.set(
      "brush",
      selectWhere(
        col("x")
          .ge(a)
          .and(col("x").le(a + 30))
          .and(col("y").ge(20).and(col("y").le(60))),
      ),
    );
  };
  for (const [name, chart] of alone.slice(1)) {
    jumpBrush();
    chart.scene(estimateText, true);
    measured(`row selection: brush jump past an eighth of 1M points, ${name} alone`, () => {
      jumpBrush();
      chart.scene(estimateText, true);
    });
  }
  const brushMembership = membershipOf(focus as never, "brush");
  measure(
    "row selection: brush 1M points, membership alone",
    () => {
      moveBrush();
      void brushMembership.selected;
    },
    STEPS,
  );
  // With its count, which a chart's text alternative reads each frame ("42 of 120 rows selected").
  measure(
    "row selection: brush 1M points, membership and its count",
    () => {
      moveBrush();
      void brushMembership.count;
    },
    STEPS,
  );

  // One row toggled in a selection of a third of the rows, as a click with
  // Ctrl writes it: the membership tests every row of the new set once; the
  // histogram and the box plot move the one row.
  let held = new RowSet(brushed as unknown as Table);
  for (let row = 0; row < N; row += 3) held.add(row);
  let toggled = 1;
  const toggle = () => {
    held = held.copy();
    if (held.has(toggled)) held.delete(toggled);
    else held.add(toggled);
    toggled = (toggled + 7919) % N;
    focus.set("brush", selectRows(held as never));
  };
  measure(
    "row selection: one row toggled of 1M, membership alone",
    () => {
      toggle();
      void brushMembership.selected;
    },
    STEPS,
  );
  for (const [name, chart] of alone.slice(1, 3)) {
    toggle();
    chart.scene(estimateText, true);
    measured(`row selection: one row toggled of 1M, ${name} alone`, () => {
      toggle();
      chart.scene(estimateText, true);
    });
  }

  // Bars of a thousand groups' means and medians of the brushed rows'
  // values, through lineage: each step moves the rows that left and joined
  // into the groups' counts and compensated sums (means), and works out each
  // touched group's median again from its selected rows.
  const sales = table({
    x: brushed.numbers("x"),
    y: brushed.numbers("y"),
    region: category(Array.from({ length: N }, (_, i) => `g${i % 1000}`)),
  }) as unknown as Table;
  const store = selectionStore(sales);
  const means = groupRows(rowView(sales), { by: ["region"], ops: { average: mean("y") } });
  const medians = deriveTable(sales, [
    { aggregate: [{ op: "median", field: "y", as: "middle" }], by: ["region"] },
  ]);
  const derived: [string, ChartModel][] = [
    [
      "means",
      chartOf(bar(means.table as unknown as Table, { x: "region", y: "average" }), store, true),
    ],
    ["medians", chartOf(bar(medians, { x: "region", y: "middle" }), store, true)],
  ];
  let at = 0;
  const brushSales = () => {
    const a = 10 + (at++ % 20);
    store.set(
      "brush",
      selectWhere(
        col("x")
          .ge(a)
          .and(col("x").le(a + 30)),
      ),
    );
  };
  for (const [name, chart] of derived) {
    brushSales();
    chart.scene(estimateText, true);
    const [incidences, rebuilds] = [coverageWork.incidences, coverageWork.rebuilds];
    measure(
      `lineage: brush 1M rows, bar of 1,000 groups' ${name}`,
      () => {
        brushSales();
        chart.scene(estimateText, true);
      },
      STEPS,
    );
    // Coverage's work: rows read to move counts and work statistics out, and counts made again.
    const steps = STEPS.warmup + STEPS.samples;
    const read = Math.round((coverageWork.incidences - incidences) / steps);
    const again = ((coverageWork.rebuilds - rebuilds) / steps).toFixed(2);
    console.log(`  a step: ${read} incidences read, ${again} counts made again`);
  }
  means.dispose();

  // `getLegend`, and each frame of a legend that selects, ask for every entry.
  const keys = Array.from({ length: 500 }, (_, i) => `["m","host ${i}"]`);
  const hidden = { groups: new Map(keys.map((key, i) => [key, `host ${i}`])) };
  measure("legend: what 500 entries stand for", () => {
    const members = legendMembers(hidden, keys);
    for (const key of hidden.groups.values()) members([key]);
  });

  // The brushed rows lit on a line of the same rows in another order: runs
  // of a row or two, over a tenth of the rows.
  const series = table({
    t: Float64Array.from({ length: N }, (_, i) => i),
    x: brushed.numbers("x"),
    y: brushed.numbers("y"),
  });
  const follows = selectionStore(series);
  const lit = chartOf(line(series, { x: "t", y: "y" }), follows as never);
  let step = 0;
  const lightScattered = () => {
    const a = 10 + (step++ % 20);
    follows.set(
      "brush",
      selectWhere(
        col("x")
          .ge(a)
          .and(col("x").le(a + 10)),
      ),
    );
    return lit.scene(estimateText, true);
  };
  lightScattered();
  measure("row selection: 100k scattered rows lit on a line of 1M", lightScattered, STEPS);
}
