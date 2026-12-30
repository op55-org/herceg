// What the mark functions of table marks share: a mark's spec from the
// options it was given, the data its rows come from, and the mark itself.
// Their options' types check field names against the table's schema; marks
// work on the erased schema.

import { absent, readsAbsent } from "../data/origin.ts";
import type { MarkData, RowView, TableData } from "../data/row-view.ts";
import { type Schema, type Table, tableOf } from "../data/table.ts";
import { listed, made, type Names, refuseUnknown } from "../options/refuse.ts";
import type { Frozen } from "../spec/spec.ts";
import { BlankMark } from "./blank.ts";
import { isColor } from "./colored.ts";
import { type MarkIdentity, pardons, type TableMark } from "./mark.ts";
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

/** Copies a ramp's domain as a plain array. */
export function settleRamp(spec: { colorDomain?: readonly number[] }): void {
  if (spec.colorDomain) spec.colorDomain = [...spec.colorDomain];
}

/** As `settleRamp`, a domain and a range of radii keeping their two numbers alone. */
export function settlePairs(spec: {
  colorDomain?: readonly number[];
  radiusRange?: readonly number[];
}): void {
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
  const spec: typeof given = {
    type,
    ...definedFields(
      given,
      listed(names).filter((name) => !except.includes(name)),
    ),
  };
  for (const name of LISTS) if (spec[name]) spec[name] = [...(spec[name] as Iterable<unknown>)];
  if (table?.name !== undefined) spec.data = table.name;
  return spec as Spec;
}

/** The table of the `data` given a mark `type`, and the view of its rows when it is given one. */
export function sourceOf(data: MarkData, type: string): [Table, RowView?] {
  return isRowView(data) ? [data.source, data] : [tableOf(data, `${type} data`)];
}

/**
 * The mark `make` makes of `spec`; where it reads fields `absent` from
 * `table`, one that draws nothing: its options suit fields of some kinds,
 * and nothing tells theirs. Marks that lay out their rows need none, as
 * they read each field as one kind.
 */
export function markOf<M extends object, Spec extends MarkIdentity>(
  table: Table | undefined,
  spec: Spec,
  make: () => M,
): M {
  const before = pardons;
  try {
    const mark = make();
    if (!table || (pardons === before && !paintsAbsent(table, spec))) return mark;
  } catch (error) {
    // What follows from a field's absence, but not another's wrong kind.
    if (pardons === before || (error as { code?: string }).code === "field-type") throw error;
  }
  return new BlankMark(spec, table!) as unknown as M;
}

/** Whether a mark's color, channels, or condition, which its chart checks, read a field `absent` from `table`. */
function paintsAbsent(table: Table, spec: object): boolean {
  const { color, encode, where } = spec as { color?: unknown; encode?: unknown; where?: unknown };
  return (
    readsAbsent(table, [encode, where]) ||
    (typeof color === "string" && absent(table, color) && isColor(color) === false)
  );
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
  data: MarkData,
  options: object,
  settle?: (spec: Spec) => void,
): TableMark<Frozen<Spec>, S> {
  // Marks of whole tables take no views.
  const [table, view] =
    names[1] === "rows" ? sourceOf(data, type) : [tableOf(data as TableData, `${type} data`)];
  const spec = specOf<Spec>(type, names, options, table);
  settle?.(spec);
  const make = () => new Kind(spec, table, view) as unknown as TableMark<Frozen<Spec>, S>;
  return made("layout" in Kind.prototype ? make() : markOf(table, spec, make), type, options);
}
