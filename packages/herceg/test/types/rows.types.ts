// Compile-time tests of rows given as data: checked by `npm run typecheck`, never executed.

import { expectTypeOf } from "vitest";
import { createGridModel } from "../../src/grid.ts";
import {
  bar,
  custom,
  fromRows,
  graph,
  type LineOptions,
  line,
  pie,
  rowView,
  rule,
  type Schema,
  type Table,
} from "../../src/index.ts";

/** Rows of an interface, as an API's answer is typed. */
interface Sale {
  month: string;
  revenue: number;
  at: Date;
  note?: string | null;
  paid: boolean;
}
declare const sales: readonly Sale[];
const xy = { x: "month", y: "revenue" } as const;

const mark = line(sales, { ...xy, series: "note" });
expectTypeOf(mark.table.value("revenue", 0)).toEqualTypeOf<number | null>();
expectTypeOf(mark.table.value("note", 0)).toEqualTypeOf<string | null>();
// @ts-expect-error a misspelled field
line(sales, { x: "month", y: "revenu" });
// @ts-expect-error a text field where numbers go
bar(sales, { x: "month", y: "note" });
// @ts-expect-error a boolean is no field
line(sales, { x: "at", y: "paid" });
// @ts-expect-error an annotation's field too
rule(sales, { x: "att" });
// @ts-expect-error a network's nodes too
graph([{ a: "x", b: "y" }], { source: "a", target: "b", nodes: sales, node: "revenue" });
custom(sales, { x: "at", draw: ({ table }) => void table.numbers("revenue") });
// @ts-expect-error a grid's columns too
createGridModel({ data: sales, columns: [{ field: "month" }, { field: "revenu" }] });

// Rows still loading are for the caller to wait for; pies show whole tables.
declare const loading: Sale[] | undefined;
// @ts-expect-error
line(loading, xy);
// @ts-expect-error
pie(rowView(fromRows(sales)), { category: "month", value: "revenue" });

// Rows known only at runtime take any field, checked then; types reads what is unknown.
declare const answer: Record<string, unknown>[];
line(answer, xy);
declare const loose: { at: unknown; v: number }[];
line(fromRows(loose, { types: { at: "time" } }), { x: "at", y: "v" });

// Generic code over a table's schema passes its options on, and one of several marks takes rows.
export const drawn = <S extends Schema>(table: Table<S>, options: LineOptions<S>) =>
  line(table, options);
for (const make of [bar, line] as const) make(sales, { x: "month", y: "revenue" });

// A list written out empty has rows of any fields.
line([], { x: "x", y: "y" });
createGridModel({ data: [], columns: [{ field: "x" }] });
