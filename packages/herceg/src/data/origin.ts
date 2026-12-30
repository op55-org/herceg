// Where a derived table's fields come from: its source table, and which of
// its fields pass through from it unchanged (filters and sorts keep every
// field; calculations, bins, and aggregates make some). Colors and legend
// entries follow a field back to the table it first came from, so a
// filtered or aggregated copy of a table's `region` colors its values as
// the table does (see model/identity.ts), and field displays matching a
// table follow a field so (fields/rules.ts, `lineOf`).

import type { Table } from "./table.ts";

/** Derived tables' origins: each one's source and its fields from it. */
export type Origins = Pick<
  WeakMap<Table, { source: Table; passes(field: string): boolean }>,
  "get"
>;

/** Each derived table's origin, kept alive as long as the derived table is. */
export const origins = new WeakMap<Table, { source: Table; passes(field: string): boolean }>();

/** A table, or the rows between a derivation's steps. */
type Learner = { readonly length: number; has(field: string): boolean };

/** Tables that learn their fields from their rows: null for one made of an empty array, and its source for what is made of another. */
export const learning = new WeakMap<object, Learner | null>();

/** Whether `table` learns its fields from rows, and neither it nor what it is made of has any. */
function untold(table: Learner): boolean {
  const source = learning.get(table);
  return source !== undefined && !table.length && (!source || untold(source));
}

/**
 * Whether nothing tells yet if `table` has `field`: it learns its fields
 * from its rows, has none, and does not declare the field. Reading such a
 * field is no mistake, and gives no values: a query may answer nothing.
 * Every other field is judged as on any table.
 */
export function absent(table: Learner, field: string): boolean {
  return !table.has(field) && untold(table);
}

/** Whether `table` has `field`, or nothing tells yet (see `absent`): what views, groups, and totals ask of the fields they read. */
export function known(table: Learner, field: string): boolean {
  return table.has(field) || absent(table, field);
}

/** Whether `options` (a channel, a condition, an expression, or lists of them) read a field `absent` from `table`. */
export function readsAbsent(table: Learner, options: unknown): boolean {
  if (!untold(table) || typeof options !== "object" || !options) return false;
  const field = Array.isArray(options)
    ? options[0] === "field" && options[1]
    : (options as { field?: unknown }).field;
  return (
    (typeof field === "string" && absent(table, field)) ||
    Object.values(options).some((option) => readsAbsent(table, option))
  );
}

/** Records that `derived` is made from `source`, the fields `passes` accepts unchanged. */
export function setOrigin(derived: Table, source: Table, passes: (field: string) => boolean): void {
  origins.set(derived, { source, passes });
}

/**
 * The table `fields` of `table` come from: its source while each passes
 * through unchanged, as far back as that holds; `table` itself otherwise.
 */
export function rootOf(table: Table, fields: readonly string[]): Table {
  for (let origin = origins.get(table); origin && fields.every(origin.passes); ) {
    table = origin.source;
    origin = origins.get(table);
  }
  return table;
}
