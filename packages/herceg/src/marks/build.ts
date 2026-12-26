// What the mark functions of table marks share: a mark's spec from the
// options it was given, the data its rows come from, and the mark itself.
// Their options' types check field names against the table's schema; marks
// work on the erased schema.

import type { RowView } from "../data/row-view.ts";
import type { Schema, Table } from "../data/table.ts";
import { made, type Names, refuseUnknown } from "../options/refuse.ts";
import type { Frozen } from "../spec/spec.ts";
import type { MarkIdentity, TableMark } from "./mark.ts";
import { isRowView } from "./rows.ts";

/** Options that are lists and nothing else: arrays in specs, of any iterable. */
const LISTS = ["colors", "fields", "path"];

/** Copies only the options that are set, so specs stay free of undefined. */
export function definedFields<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * What leaves out of a spec those of `names` given as null (or as another
 * empty value), as if they were not given.
 */
export const dropEmpty =
  (...names: readonly string[]) =>
  (spec: object): void => {
    for (const name of names)
      if (!(spec as Record<string, unknown>)[name]) Reflect.deleteProperty(spec, name);
  };

const dropRamp = /* @__PURE__ */ dropEmpty("colors", "colorDomain", "radiusRange");

/** As `dropEmpty` of a ramp's options, its domain copied as a plain array. */
export function settleRamp(spec: { colorDomain?: readonly number[] }): void {
  dropRamp(spec);
  if (spec.colorDomain) spec.colorDomain = [...spec.colorDomain];
}

/** As `settleRamp`, a domain and a range of radii keeping their two numbers alone. */
export function settlePairs(spec: {
  colorDomain?: readonly number[];
  radiusRange?: readonly number[];
}): void {
  dropRamp(spec);
  for (const name of ["colorDomain", "radiusRange"] as const) {
    const pair = spec[name];
    if (pair) spec[name] = [pair[0]!, pair[1]!];
  }
}

/**
 * The spec of a mark made by `type` (its function's name) of `options`:
 * every option given, by its own name, and the name of the `table` it
 * reads. Refuses options the function does not take (`names`), and does
 * not read those of `except`, another form's.
 */
export function specOf<Spec extends { type: string }>(
  type: Spec["type"],
  names: Names,
  options: object,
  table?: { readonly name?: string | undefined },
  except: readonly string[] = [],
): Spec {
  refuseUnknown(type, options, names);
  const given = options as Record<string, unknown>;
  const read = names[0].trim().split(" ");
  const spec: typeof given = {
    type,
    ...definedFields(
      given,
      read.filter((name) => !except.includes(name)),
    ),
  };
  for (const name of LISTS) if (spec[name]) spec[name] = [...(spec[name] as Iterable<unknown>)];
  if (table?.name !== undefined) spec.data = table.name;
  return spec as Spec;
}

/** The table of a mark's `data`, and the view of its rows when it is given one. */
export function sourceOf<S extends Schema>(data: Table<S> | RowView<S>): [Table, RowView?] {
  return (isRowView(data) ? [data.source, data] : [data]) as unknown as [Table, RowView?];
}

/**
 * The mark `type` (its function's name) makes of the rows of `data` with
 * `options`, whose spec holds them as they are, or as `settle` leaves them.
 */
export function tableMark<Spec extends MarkIdentity, S extends Schema>(
  Kind: new (
    spec: Spec,
    table: Table,
    view?: RowView,
  ) => { readonly spec: Frozen<Spec>; readonly table: Table },
  type: Spec["type"],
  names: Names,
  data: Table<S> | RowView<S>,
  options: object,
  settle?: (spec: Spec) => void,
): TableMark<Frozen<Spec>, S> {
  // Marks of whole tables take no views.
  const [table, view] = names[1] === "rows" ? sourceOf(data) : [data as unknown as Table];
  const spec = specOf<Spec>(type, names, options, table);
  settle?.(spec);
  return made(new Kind(spec, table, view) as unknown as TableMark<Frozen<Spec>, S>, type, options);
}
