// Compile-time tests of pivots: checked by `npm run typecheck`, never executed.
// biome-ignore-all lint/suspicious/noThenProperty: conditions' branches, as specs name them.
import { expectTypeOf } from "vitest";
import { count, first, max, mean, median, only, sum } from "../../src/data/aggregations.ts";
import { time } from "../../src/data/column.ts";
import type { GroupAggregate } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { createPivotGrid } from "../../src/dom/grid-pivot.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { createPivotGridModel, type PivotGridModel } from "../../src/grid/pivot.ts";
import { createRemotePivotModel } from "../../src/grid/remote-pivot.ts";
import type { PivotColumnDescription } from "../../src/grid-pivot.ts";
import { bar } from "../../src/marks/bar.ts";
import type { PivotResult, PivotScalar, PivotSnapshot } from "../../src/pivot.ts";

const requests = table({
  at: time(new Float64Array(3)),
  latency: new Float64Array(3),
  host: ["a", "b", "c"],
  region: ["x", "y", "z"],
});
type Requests = { at: "time"; latency: "number"; host: "category"; region: "category" };

const pivot = pivotRows(rowView(requests), {
  rows: "region",
  pivot: "host",
  ops: { n: count(), avg: mean("latency"), last: max("at"), total: sum("latency") },
});
// The long table has both fields and every aggregate; a time's maximum stays a time.
expectTypeOf(pivot.table.kind)
  .parameter(0)
  .toEqualTypeOf<"region" | "host" | "n" | "avg" | "last" | "total">();
expectTypeOf(pivot.rowTable.kind)
  .parameter(0)
  .toEqualTypeOf<"region" | "n" | "avg" | "last" | "total">();
bar(pivot.table, { x: "region", y: "avg", series: "host" });
// @ts-expect-error the rows' table has no pivot field
bar(pivot.rowTable, { x: "host", y: "n" });

// Reads typed by the aggregate's name: a category's value is a label, a count a number.
const owners = pivotRows(rowView(requests), {
  rows: "region",
  pivot: "host",
  ops: { who: first("host"), team: only("region"), latest: max("at"), n: count() },
  totals: true,
});
const crosstab = owners.read();
expectTypeOf(crosstab.value(0, 0, "who")).toEqualTypeOf<string | null | undefined>();
expectTypeOf(crosstab.value(0, 0, "n")).toEqualTypeOf<number | undefined>();
expectTypeOf(crosstab.columnTotal(-1, "team")).toEqualTypeOf<string | null>();
expectTypeOf(crosstab.result(0, 0, "who")).toEqualTypeOf<PivotResult<string>>();
expectTypeOf(crosstab.result(0, -1, "latest")).toEqualTypeOf<PivotResult<number>>();
expectTypeOf(crosstab.columnTotal(0, "who")).toEqualTypeOf<PivotScalar<"category">>();
expectTypeOf(crosstab.size(0, -1)).toEqualTypeOf<number>();
expectTypeOf((crosstab as PivotSnapshot).size(0, 0)).toEqualTypeOf<number>();
const read = crosstab.result(-1, -1, "team");
if (read.state === "one") expectTypeOf(read.value).toEqualTypeOf<string>();
// @ts-expect-error the pivot has no aggregate "nope"
crosstab.value(0, 0, "nope");
expectTypeOf(owners.table.kind)
  .parameter(0)
  .toEqualTypeOf<"region" | "host" | "who" | "team" | "latest" | "n">();
createPivotGridModel({
  data: owners,
  // @ts-expect-error a category's value takes no format
  aggregates: { who: { format: { number: ",.0f" } } },
});
createPivotGridModel({
  data: owners,
  fields: { host: { several: "Several hosts", missing: "None" } },
  aggregates: { latest: { format: { time: "%b %d" } }, who: { title: "Host" } },
});
// @ts-expect-error a mean of a category
pivotRows(rowView(requests), { rows: "region", pivot: "host", ops: { m: mean("host") } });

// @ts-expect-error unknown fields
pivotRows(rowView(requests), { rows: "missing", pivot: "host", ops: { n: count() } });
// @ts-expect-error pivots have no medians
pivotRows(rowView(requests), { rows: "region", pivot: "host", ops: { m: median("latency") } });
// @ts-expect-error categories have no sums
pivotRows(rowView(requests), { rows: "region", pivot: "host", ops: { s: sum("host") } });
pivotRows(rowView(requests), {
  rows: "region",
  pivot: "host",
  ops: { n: count() },
  // @ts-expect-error counts are the only zeros filled
  zeroFill: "sum",
});

const model = createPivotGridModel({
  data: pivot,
  aggregates: {
    avg: { title: "Latency", format: { maximumFractionDigits: 1 } },
    n: { width: 80, hidden: true },
  },
  selectionStore: selectionStore(requests),
});
expectTypeOf(model).toEqualTypeOf<PivotGridModel<Requests>>();
expectTypeOf(exportGrid(model, { values: "raw" })).toEqualTypeOf<Promise<Blob>>();
// Field displays, formats of every form by kind, and update, as other grids take them.
createPivotGridModel({
  data: pivot,
  fields: { latency: { format: { duration: "millisecond" } }, host: { label: "Host" } },
  rowColumn: { title: "Region" },
  aggregates: {
    avg: { format: { number: ",.1f", suffix: " ms" } },
    last: { format: { time: "%b %d" } },
    total: { format: { duration: "millisecond" } },
  },
});
createPivotGridModel({
  data: pivotRows(rowView(requests), { rows: "at", pivot: "latency", ops: { n: count() } }),
  rowColumn: { format: { time: "%Y-%m-%d" } },
  valueFormat: { binary: "B" },
});
// The rows column names its totals cell where the label is not; aggregates' columns always show totals.
createPivotGridModel({
  data: pivot,
  rowColumn: { noTotalName: "Every region" },
  totalsLabel: { column: null },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error an aggregate's columns show its totals
  aggregates: { avg: { noTotalName: "Never read" } },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error the pivot field holds categories, which take no format
  valueFormat: { time: "%b %d" },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error the rows field holds categories
  rowColumn: { format: { number: ",.0f" } },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error a count is a number
  aggregates: { n: { format: { time: "%H" } } },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error a time's maximum is a time
  aggregates: { last: { format: { number: ",.0f" } } },
});
// Widened aggregates may be of either kind: a time's maximum among them takes a time format.
const widened: Record<string, GroupAggregate<"at" | "latency">> = { last: max("at"), n: count() };
const either = pivotRows(rowView(requests), { rows: "region", pivot: "host", ops: widened });
createPivotGridModel({ data: either, aggregates: { last: { format: { time: "%b %d" } } } });
createPivotGridModel({ data: either, aggregates: { n: { format: { number: ",.0f" } } } });
model.update({ fields: [{ match: { kind: "number" }, missing: "–" }] });
createPivotGridModel({
  data: pivot,
  // @ts-expect-error missing text comes from field displays
  missing: "n/a",
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error aggregates by the pivot's names
  aggregates: { missing: { title: "?" } },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error a store of another table
  selection: selectionStore(table({ x: [1] })),
});
// Sort keys and columns name the crosstab's fields: generated ids too.
model.setSort([{ field: '["pivot","host","category","a","n","count",null]', order: "descending" }]);
model.cycleSort("region");
// @ts-expect-error pivot grids have no groups to set
model.setGroups(null);
// @ts-expect-error nor table rows
model.rowAt(0);

const grid = createPivotGrid(document.body, { model, ariaLabel: "Requests" });
expectTypeOf(grid.model).toEqualTypeOf(model);
const generated = model.columns[0]!;
expectTypeOf(generated.pivot).toEqualTypeOf<PivotColumnDescription>();
expectTypeOf(model.cellAt(0, generated.id)).toEqualTypeOf(model.cellAt(0, 0));
// How many records a cell's result is of, on local and remote pivots alike; undefined where that is unknown.
expectTypeOf(model.cellAt(0, generated.id).records).toEqualTypeOf<number | undefined>();
const remote = createRemotePivotModel({
  source: memorySource(requests),
  query: {
    pivot: { by: ["region"], across: "host", aggregate: [{ op: "count", as: "records" }] },
  },
  aggregates: { records: { hidden: true } },
});
expectTypeOf(remote.cellAt(0, remote.columns[0]!.id).records).toEqualTypeOf<number | undefined>();
expectTypeOf(remote.totalsRow!.cellAt(0).records).toEqualTypeOf<number | undefined>();
// @ts-expect-error a page reads them; it does not write them
remote.cellAt(0, 0).records = 1;
grid.on("sortRequest", ({ pivot }) =>
  expectTypeOf(pivot).toEqualTypeOf<PivotColumnDescription | undefined>(),
);
// Selecting a pivot's row selects its records of the view, of the pivot's table.
grid.on("select", ({ selection }) => {
  if (selection?.kind === "rows") expectTypeOf(selection.rows.source).toEqualTypeOf(requests);
});

// Cells' looks by aggregate read their combination's row: the rows and
// pivot fields, and every aggregate.
createPivotGridModel({
  data: pivot,
  aggregates: {
    avg: {
      encode: {
        fill: [
          { condition: { when: { top: 1, field: "avg" }, then: "#ffd700" } },
          { field: "total", scale: "heat" },
        ],
        color: { field: "host", scale: "hosts" },
      },
    },
  },
  scales: {
    heat: { type: "linear", range: ["#ffffff", "#ff0000"] },
    hosts: { type: "ordinal", map: { a: "#00aa00" } },
  },
});
createPivotGridModel({
  data: pivot,
  // @ts-expect-error cells read the pivot's table, which has no "latency"
  aggregates: { avg: { encode: { fill: { field: "latency", scale: "heat" } } } },
});

// A local pivot takes the grids' messages, as every grid model does.
{
  const worded = createPivotGridModel({ data: pivot, messages: { total: "Summe" } });
  worded.update({ messages: { total: "Gesamt" } });
  // @ts-expect-error a word the grids do not write
  createPivotGridModel({ data: pivot, messages: { totals: "Summe" } });
}
