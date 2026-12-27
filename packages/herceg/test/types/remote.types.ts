// Compile-time tests: checked by `npm run typecheck`, never executed.
// biome-ignore-all lint/suspicious/noThenProperty: conditions' branches, as specs name them.
import { expectTypeOf } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { createRemoteGrid } from "../../src/dom/grid-remote.ts";
import { createRemotePivotGrid } from "../../src/dom/grid-remote-pivot.ts";
import { exportGrid } from "../../src/grid/export.ts";
import { memorySource } from "../../src/grid/memory.ts";
import { validateGridQuery } from "../../src/grid/pivot-query.ts";
import type {
  GridAggregate,
  GridGroupBy,
  GridQueryOf,
  GridRecordQuery,
} from "../../src/grid/query.ts";
import { createRemoteGridModel, type RemoteGridModel } from "../../src/grid/remote.ts";
import { createRemotePivotModel, type RemotePivotModel } from "../../src/grid/remote-pivot.ts";
import type { RemoteSelection } from "../../src/grid/remote-selection.ts";
import type { RowsRequest } from "../../src/grid/source.ts";
import {
  type ColumnDigits,
  type GridMessages,
  type GridPivotQuery,
  GridSourceError,
  type PivotColumnDescription,
  type PivotDigits,
  type PivotRequest,
  type PivotRow,
  type PivotWindow,
  type RemoteTotal,
  type RowsWindow,
  type TotalsAnswer,
  type TotalsRequest,
} from "../../src/grid-remote.ts";

const requests = table({
  id: new Float64Array(3),
  at: time(new Float64Array(3)),
  host: category(["a", "b", "c"]),
});
const source = memorySource(requests, { key: "id" });

const model = createRemoteGridModel({
  source,
  query: { sort: [{ field: "at", order: "descending" }] },
  columns: [{ field: "at", format: { timeStyle: "short" } }, { field: "host" }],
});
expectTypeOf(model).toEqualTypeOf<
  RemoteGridModel<{ id: "number"; at: "time"; host: "category" }>
>();
const grid = createRemoteGrid(document.body, { model, ariaLabel: "Requests" });
expectTypeOf(grid.model).toEqualTypeOf(model);
// A remote grid's selection is of keys or a condition.
grid.on("select", ({ selection }) => {
  expectTypeOf(selection).toEqualTypeOf<RemoteSelection | null>();
});
expectTypeOf(exportGrid(model, { headers: "ids" })).toEqualTypeOf<Promise<Blob>>();

createRemoteGridModel({
  source,
  // @ts-expect-error unknown field
  columns: [{ field: "missing" }],
});
createRemoteGridModel({
  source,
  // @ts-expect-error categories take no format
  columns: [{ field: "host", format: { maximumFractionDigits: 1 } }],
});
createRemoteGridModel({
  source,
  columns: [{ field: "host" }],
  // @ts-expect-error sort keys are the source's fields
  query: { sort: [{ field: "missing" }] },
});
model.setSort([{ field: "host" }]);
// @ts-expect-error sort keys are the source's fields
model.setSort([{ field: "nope" }]);

// Aggregates other than count need a field.
const sum: GridAggregate = { op: "sum", field: "latency", as: "total" };
// @ts-expect-error a sum needs a field
const fieldless: GridAggregate = { op: "sum", as: "total" };
void sum;
void fieldless;

// Looks read the source's fields; scales are the grid's.
createRemoteGridModel({
  source,
  columns: [{ field: "host", encode: { fill: { field: "host", scale: "hosts" } } }],
  scales: { hosts: { type: "ordinal", domain: ["a", "b"], map: { a: "#00aa00" } } },
  encode: { color: { condition: { when: ["==", ["field", "host"], "c"], then: "#888" } } },
});
createRemoteGridModel({
  source,
  // @ts-expect-error unknown field
  columns: [{ field: "host", encode: { fill: { field: "missing" } } }],
});

// Remote totals: aggregates of number and time fields, asked of the source.
{
  const totaled = createRemoteGridModel({
    source,
    totals: [
      { op: "count", as: "n" },
      { op: "mean", field: "at", as: "at" },
    ],
    columns: [{ field: "at", aggregate: "at" }],
  });
  totaled.update({ totals: [{ op: "max", field: "id", as: "last" }] });
  totaled.update({ totals: null });
  // @ts-expect-error a total of a category field
  totaled.update({ totals: [{ op: "mean", field: "host", as: "host" }] });
  // @ts-expect-error a total needs a name
  totaled.update({ totals: [{ op: "count" }] });
}

// A source's totals typed through the public entry, `herceg/grid/remote`.
{
  const answer = async (request: TotalsRequest): Promise<TotalsAnswer> => ({
    revision: request.revision,
    snapshot: request.snapshot,
    columns: Object.fromEntries(request.aggregate.map(({ as }) => [as, Float64Array.of(0)])),
  });
  const total: RemoteTotal<{ id: "number"; at: "time"; host: "category" }> = {
    op: "max",
    field: "at",
    as: "latest",
  };
  void answer;
  void total;
}

// The version-1 remote protocol supports only its numeric aggregate operations.
// @ts-expect-error first is local-only
const first: GridAggregate = { op: "first", field: "id", as: "lead" };
// @ts-expect-error last is local-only
const last: GridAggregate = { op: "last", field: "id", as: "tail" };
// @ts-expect-error only is local-only
const only: GridAggregate = { op: "only", field: "id", as: "sole" };
void first;
void last;
void only;

// Calendar units group time fields and bins number fields, in the query's
// calendar.
{
  const grouped = createRemoteGridModel({
    source,
    query: {
      timeZone: "America/New_York",
      weekStart: "sun",
      group: {
        by: ["host", { field: "at", unit: "month" }, { field: "id", bin: { step: 10, origin: 5 } }],
        aggregate: [{ op: "count", as: "n" }],
      },
    },
    columns: [{ field: "at" }],
  });
  grouped.setQuery({
    // @ts-expect-error a calendar unit of a number field
    group: { by: [{ field: "id", unit: "day" }], aggregate: [] },
  });
  grouped.setQuery({
    // @ts-expect-error a bin of a time field
    group: { by: [{ field: "at", bin: { step: 1 } }], aggregate: [] },
  });
  grouped.setQuery({
    // @ts-expect-error a bin of a category field
    group: { by: [{ field: "host", bin: { step: 1 } }], aggregate: [] },
  });
  grouped.setQuery({
    // @ts-expect-error no such unit
    group: { by: [{ field: "at", unit: "fortnight" }], aggregate: [] },
  });
  // @ts-expect-error weeks start on a day's short name
  grouped.setQuery({ weekStart: "monday" });
  // @ts-expect-error a unit or a bin, not both
  const both: GridGroupBy = { field: "at", unit: "day", bin: { step: 1 } };
  void both;
}

// Remote pivots: keys down and across of the source's fields, aggregates of
// its number and time fields or by the names it declares.
{
  type Requests = { id: "number"; at: "time"; host: "category" };
  const pivot = createRemotePivotModel({
    source,
    query: {
      timeZone: "UTC",
      pivot: {
        by: ["host"],
        across: { field: "at", unit: "month" },
        aggregate: [
          { op: "count", as: "n" },
          { op: "max", field: "at", as: "latest" },
        ],
        totals: { columns: true },
        acrossOrder: "descending",
        maxKeys: 12,
        sort: [{ total: "n", order: "descending" }, { field: "host" }],
      },
    },
    rowColumns: { host: { title: "Host" } },
    aggregates: { latest: { format: { dateStyle: "medium" } } },
    limits: { generatedColumns: 2048 },
  });
  expectTypeOf(pivot).toEqualTypeOf<RemotePivotModel<Requests>>();
  expectTypeOf(pivot.query.pivot.by).toEqualTypeOf<
    GridPivotQuery<"id" | "at" | "host", "at", "id", "id" | "at">["pivot"]["by"]
  >();
  expectTypeOf(pivot.notice).toEqualTypeOf<string | null>();
  expectTypeOf(pivot.status.truncated).toEqualTypeOf<boolean | null>();
  expectTypeOf(exportGrid(pivot)).toEqualTypeOf<Promise<Blob>>();
  const pivotGrid = createRemotePivotGrid(document.body, { model: pivot, ariaLabel: "Hosts" });
  expectTypeOf(pivotGrid.model).toEqualTypeOf(pivot);
  const column = pivot.columns[0]!;
  expectTypeOf(column.pivot).toEqualTypeOf<PivotColumnDescription>();
  pivot.setColumns([{ ...column, hidden: true }]);
  pivot.cellAt(0, column.id);
  pivotGrid.on("cellClick", ({ column }) => pivot.setSort([{ field: column }]));
  pivotGrid.on("cellClick", ({ pivot }) => {
    expectTypeOf(pivot).toEqualTypeOf<PivotColumnDescription | undefined>();
    if (pivot?.part === "cell")
      expectTypeOf(pivot.across.value).toEqualTypeOf<string | number | null>();
  });
  pivotGrid.on("select", ({ selection }) => {
    expectTypeOf(selection).toEqualTypeOf<RemoteSelection | null>();
  });
  // @ts-expect-error its rows are combinations of keys: no custom renderers
  createRemotePivotGrid(document.body, { model: pivot, ariaLabel: "Hosts", cells: {} });

  pivot.setQuery({
    // @ts-expect-error keys down are the source's fields
    pivot: { by: ["missing"], across: "host", aggregate: [] },
  });
  pivot.setQuery({
    // @ts-expect-error a sum of a category field
    pivot: { by: ["host"], across: "at", aggregate: [{ op: "sum", field: "host", as: "s" }] },
  });
  pivot.setQuery({
    // @ts-expect-error a calendar unit of a number field across
    pivot: { by: ["host"], across: { field: "id", unit: "day" }, aggregate: [] },
  });
  pivot.setQuery({
    // @ts-expect-error keys across in one order or the other
    pivot: { by: ["host"], across: "at", aggregate: [], acrossOrder: "newest" },
  });
  pivot.setQuery({
    pivot: {
      by: ["host"],
      across: "at",
      aggregate: [{ aggregate: "customers" }, { aggregate: "customers", as: "buyers" }],
      // @ts-expect-error totals are on or off, or the row's and the columns'
      totals: { rows: true },
    },
  });
  createRemotePivotModel({
    source,
    query: { pivot: { by: ["host"], across: "at", aggregate: [] } },
    // @ts-expect-error rowColumns are of the source's fields
    rowColumns: { missing: { title: "Missing" } },
  });
  createRemotePivotModel({
    source,
    // @ts-expect-error a pivot's model takes a pivot
    query: { group: { by: ["host"], aggregate: [] } },
  });
  createRemotePivotModel({
    source,
    query: { pivot: { by: ["host"], across: "at", aggregate: [] } },
    // @ts-expect-error its columns are generated
    columns: [{ field: "host" }],
  });

  // A source's pivot hook, typed through the public entry.
  const answer = async (request: PivotRequest): Promise<PivotWindow> => ({
    kind: "pivot",
    revision: request.revision,
    snapshot: request.snapshot ?? "s1",
    offset: request.offset,
    length: 0,
    total: 0,
    across: [],
    truncated: false,
    acrossOffset: request.acrossOffset,
    rows: [],
  });
  void answer;
}

// The guide's remote pivot ("Remote pivots" in docs/guide/grids.md), over a
// source whose named aggregate is given in memorySource's call.
{
  const orders = table({
    id: new Float64Array(2),
    placed: time(new Float64Array(2)),
    region: category(["N", "S"]),
    customer: category(["a", "b"]),
    amount: new Float64Array(2),
    status: category(["paid", "paid"]),
  });
  memorySource(orders, {
    aggregates: [
      {
        name: "colour",
        kind: "category",
        reduce: (rows) => (rows.length > 1 ? { several: true } : "red"),
      },
      // @ts-expect-error A category reducer returns labels.
      { name: "wrong", kind: "category", reduce: () => 3 },
      // @ts-expect-error A numeric reducer cannot return a label.
      { name: "wrongNumber", kind: "number", reduce: () => "3" },
    ],
  });
  const named = memorySource(orders, {
    key: "id",
    aggregates: [
      {
        name: "customers",
        kind: "number",
        display: { label: "Customers" },
        reduce: (rows, t) => {
          const { codes } = t.categories("customer");
          return new Set(Array.from(rows, (row) => codes[row])).size;
        },
      },
    ],
  });
  const sales = createRemotePivotModel({
    source: named,
    query: {
      timeZone: "America/New_York",
      filter: ["==", ["field", "status"], "paid"],
      pivot: {
        by: ["region"],
        across: { field: "placed", unit: "month" },
        aggregate: [{ op: "sum", field: "amount", as: "sales" }, { aggregate: "customers" }],
        totals: true,
      },
    },
    rowColumns: { region: { title: "Region" } },
    aggregates: { sales: { title: "Sales", format: { maximumFractionDigits: 0 } } },
  });
  createRemotePivotGrid(document.body, { model: sales, ariaLabel: "Monthly sales by region" });
}

// A query typed as records or as a pivot is checked back typed so; JSON of
// either kind, as the union.
{
  const records: GridRecordQuery = { version: 1, source: "memory", sort: [{ field: "at" }] };
  const rowsQuery: RowsRequest["query"] = validateGridQuery(records, source.schema);
  void rowsQuery;
  const pivoted: GridPivotQuery = {
    version: 1,
    source: "memory",
    pivot: { by: ["host"], across: "at", aggregate: [] },
  };
  const pivotQuery: PivotRequest["query"] = validateGridQuery(pivoted, source.schema);
  void pivotQuery;
  const parsed: unknown = JSON.parse("{}");
  expectTypeOf(validateGridQuery(parsed, source.schema)).toEqualTypeOf<
    GridQueryOf<{ id: "number"; at: "time"; host: "category" }>
  >();
  // @ts-expect-error JSON of either kind is not known to be of records
  const unknownRows: RowsRequest["query"] = validateGridQuery(parsed, source.schema);
  void unknownRows;
}

// A source's exact digits beside its doubles, an estimate beside a total
// not known, and a window it refuses on its own, typed through the public
// entry.
{
  const rows = async (request: RowsRequest): Promise<RowsWindow> => ({
    kind: "rows",
    revision: request.revision,
    snapshot: "s1",
    parent: request.parent,
    offset: request.offset,
    length: 2,
    total: null,
    estimate: 300_000,
    columns: { id: Float64Array.of(9007199254740992, Number.NaN) },
    digits: { id: ["9007199254740993", null] },
  });
  // @ts-expect-error digits are text, as the source writes them
  const doubles: ColumnDigits = { id: [9007199254740992] };
  const row: PivotRow = {
    key: ["a"],
    cells: [[1], null],
    cellDigits: [["1.10"], null],
    rowTotals: [1],
    rowTotalsDigits: ["1.10"],
  };
  const grand: PivotDigits = ["12345678901234567890.12345678901234567891", null];
  const refused = new GridSourceError("window-refused", "Rows past 10,000 are not served");
  // @ts-expect-error no such code
  const unknown = new GridSourceError("too-far", "Rows past 10,000 are not served");
  expectTypeOf(model.status.estimate).toEqualTypeOf<number | null>();
  expectTypeOf(model.status.refused).toEqualTypeOf<Error | null>();
  void rows;
  void doubles;
  void row;
  void grand;
  void refused;
  void unknown;
}

// Messages: the words remote grids write, each optional, templates
// functions of their parts; given anew or restored to English by update.
{
  const german: GridMessages = {
    loading: "Wird geladen …",
    tryAgain: "Erneut versuchen",
    estimate: ({ count, of }) =>
      `Etwa ${count.toLocaleString("de-DE")} ${of === "rows" ? "Zeilen" : "Gruppen"}`,
  };
  const worded = createRemoteGridModel({ source, columns: [{ field: "host" }], messages: german });
  expectTypeOf(worded.messages).toEqualTypeOf<GridMessages>();
  worded.update({ messages: { refresh: "Aktualisieren" } });
  worded.update({ messages: undefined });
  createRemotePivotModel({
    source,
    query: { pivot: { by: ["host"], across: "at", aggregate: [] } },
    messages: german,
  });
  // @ts-expect-error a word the grids do not write
  const typo: GridMessages = { tryagain: "Erneut versuchen" };
  // @ts-expect-error a template is a function of its parts
  const fixed: GridMessages = { estimate: "Etwa 300.000 Zeilen" };
  // @ts-expect-error parts are the template's own
  const misread: GridMessages = { estimate: ({ total }: { total: number }) => `${total}` };
  void typo;
  void fixed;
  void misread;
}
