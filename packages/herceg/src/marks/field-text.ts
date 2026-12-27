// How marks that name items by fields write them: a field by its display's
// label, and its values as its display writes them over their axis, among the
// displays of the chart a series is of (`Series.fields`).

import type { Table } from "../data/table.ts";
import type { Formatter } from "../format/format.ts";
import type { Series } from "./series.ts";

/** `text` after a name and `by`, or alone where the name is empty: "Total $0 – $20". */
export function after(name: string, text: string, by = " "): string {
  return name ? name + by + text : text;
}

/** Field `field`'s label in the chart of `s`, else its name. */
export function fieldName(s: Series | undefined, table: Table, field: string): string {
  return s?.fields?.of(table, field)?.label ?? field;
}

/** How values of field `field` placed along an axis are written in the chart of `s`, `axis` writing the axis' values. */
export function fieldWriter(
  s: Series | undefined,
  table: Table,
  field: string,
  axis: Formatter,
): Formatter {
  return s?.fields?.of(table, field)?.over(axis) ?? axis;
}
