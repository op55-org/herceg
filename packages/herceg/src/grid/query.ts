// Grid queries: what a remote grid asks of the data where it lives, as
// plain JSON that a server (a database behind an API, a worker) can run.
// A query names the rows (a filter, a portable expression), their order,
// and optionally groups with aggregates; it says nothing of how the grid
// lays them out (widths, order, pins) or what the user does with them
// (expansion, focus, selection, the window of rows asked for), which stay
// with the grid. Semantics are those of the local grid: filters as
// `compileExpression` evaluates them, orders as data/order.ts sorts, groups
// and aggregates as data/groups.ts computes them. Sums without finite
// contributors are missing; counts of no contributors are zero. Groups of
// times' calendar buckets and numbers' bins are data/calendar-buckets.ts's
// and data/fixed-bins.ts's.

import {
  CALENDAR_UNITS,
  type CalendarUnit,
  isCalendarZone,
  WEEK_DAYS,
} from "../data/calendar-buckets.ts";
import { compileExpression, type Expression, type Fields } from "../data/expression.ts";
import type { SortKey } from "../data/order.ts";
import type { NumberField, NumericField, PositionField, Schema, TimeField } from "../data/table.ts";
import type { CategoryFieldDisplay, NumberFieldDisplay, TimeFieldDisplay } from "../spec/fields.ts";
import type { Weekday } from "../spec/spec.ts";

/**
 * What a remote source's rows hold: numbers, times (epoch milliseconds), and categories.
 * @experimental
 */
export type GridFieldKind = "number" | "time" | "category";

/**
 * A record's key: a string, or a number that is a safe integer.
 * @experimental
 */
export type RowKey = string | number;

/**
 * The fields of a remote source's rows. `key` names the field whose value
 * is each record's own, unique and unchanging across queries; without one,
 * rows can be read and selected by condition, not one by one. `version`
 * changes when the fields do. `aggregates` are those the source computes
 * by name, which queries ask for as `{ aggregate: name }`. `naive` names
 * the time fields whose times have no zone, such as dates: epoch
 * milliseconds of their parts in UTC, which grids show and export as
 * written; the others are instants (see `Table.clock`).
 *
 * `textOrder` says how the source orders labels: by UTF-16 code units
 * ("utf16", the default, as the local grid does), or by an order of its
 * own ("source": a database's collation), the same in every window, which
 * the grid takes as it comes. `textEquality` says which labels are equal:
 * only identical ones ("identical", the default), or those its own
 * equality finds equal ("source": a case-insensitive collation), which the
 * grid leaves to the source, as it asks rows by condition; a key is then
 * unique under that equality. Either way, ties go by the key. `infinities:
 * false` says the source holds none (a database that cannot store them): a
 * value that is not finite reads as missing.
 *
 * `acrossBlockSize` is how many of a pivot's keys across one request asks
 * cells for, 64 by default: a pivot of more keys is read in blocks of them,
 * as they come into view.
 * @experimental
 */
export interface GridSchema<S extends Schema = Schema> {
  readonly source: string;
  readonly version: string;
  readonly fields: Readonly<S>;
  readonly key: (keyof S & string) | null;
  readonly aggregates?: readonly GridNamedAggregate[] | undefined;
  readonly naive?: readonly TimeField<S>[] | undefined;
  readonly textOrder?: "utf16" | "source" | undefined;
  readonly textEquality?: "identical" | "source" | undefined;
  readonly infinities?: boolean | undefined;
  readonly acrossBlockSize?: number | undefined;
}

/**
 * An aggregate a source computes by name, over whatever rows a query asks
 * of it (a group's, a pivot's cell, row, or column, every row's): a
 * distinct count, a ratio, a weighted mean, as the source defines it. Its
 * results are labels, numbers or times (epoch milliseconds), missing or
 * several where it has no single value; `display` writes them, as a field's display writes its values.
 * @experimental
 */
export type GridNamedAggregate =
  | { readonly name: string; readonly kind: "number"; readonly display?: NumberFieldDisplay }
  | { readonly name: string; readonly kind: "time"; readonly display?: TimeFieldDisplay }
  | { readonly name: string; readonly kind: "category"; readonly display?: CategoryFieldDisplay };

/**
 * An aggregate of each group's rows, named `as`: `count` counts rows (with a
 * field, its finite values); the others read a number or time field's
 * finite values: their sum, mean, minimum, or maximum (missing without
 * any). Means, minimums, and maximums of times are times. Or one the
 * source computes by name (`aggregate`, see `GridSchema.aggregates`), named
 * `as` or its own name.
 * @experimental
 */
export type GridAggregate<F extends string = string> =
  | {
      readonly op: "count";
      readonly field?: F;
      readonly as: string;
      readonly aggregate?: never;
    }
  | {
      readonly op: "sum" | "mean" | "min" | "max";
      readonly field: F;
      readonly as: string;
      readonly aggregate?: never;
    }
  | {
      readonly aggregate: string;
      readonly as?: string;
      readonly op?: never;
      readonly field?: never;
    };

/**
 * The calendar units times group by.
 * @experimental
 */
export type GridTimeUnit = CalendarUnit;

/**
 * A time field's calendar buckets: a group holds every time whose reading
 * on the query's clock (`timeZone`, weeks from `weekStart`) truncates to
 * the same year, quarter, month, week, day, hour, or minute. Its key is the
 * first instant at which the clock reads the bucket's first reading or
 * later, so New York's repeated 01:00 hour is one group and a skipped hour
 * none.
 * @experimental
 */
export interface GridTimeGroup<T extends string = string> {
  readonly field: T;
  readonly unit: GridTimeUnit;
  readonly bin?: never;
}

/**
 * A number field's bins, `step` wide with edges at `origin + i × step`
 * (`origin` 0 by default), each holding the numbers from its lower edge up
 * to the next. Its key is the lower edge; missing numbers and infinities
 * are in one group whose key is missing.
 * @experimental
 */
export interface GridBinGroup<N extends string = string> {
  readonly field: N;
  readonly bin: { readonly step: number; readonly origin?: number };
  readonly unit?: never;
}

/**
 * What a level of groups groups by: a field's values (its name), a time
 * field's calendar buckets, or a number field's bins. Either way the
 * level's groups are named by the field: their key column, sort key, and
 * place in a group path.
 * @experimental
 */
export type GridGroupBy<F extends string = string, T extends string = F, N extends string = F> =
  | F
  | GridTimeGroup<T>
  | GridBinGroup<N>;

/**
 * Groups of the rows by `by`, level by level (by the first, then within
 * each group by the second, and so on), each with the aggregates of the
 * rows it holds. `sort` orders each level's groups among their siblings,
 * by the keys that level has: aggregates order every level, and a grouping
 * field (its key: a bucket's or bin's start) its own level and those below.
 * Ties, and groups without keys, go by their own key, ascending, missing
 * last.
 * @experimental
 */
export interface GridGrouping<
  F extends string = string,
  T extends string = F,
  N extends string = F,
  M extends string = F,
> {
  readonly by: readonly GridGroupBy<F, T, N>[];
  readonly aggregate: readonly GridAggregate<M>[];
  readonly sort?: readonly SortKey[];
}

/**
 * A pivot of the rows: one row per combination of the values (or buckets,
 * or bins) of `by` that the rows hold, and across, one column per key of
 * `across` and aggregate. The keys across are the first `maxKeys` (64 by
 * default) in `acrossOrder` (ascending by default; missing last either
 * way); `truncated` answers say keys were left out. `totals` asks for a
 * column of each row's totals (`columns`) and a row of each column's
 * (`row`); `true` for both, none by default. Totals are of every row they
 * cover, the keys left out too. `sort` orders the rows: by a field of `by`
 * (its key), by an aggregate under a key across (`{ across, aggregate }`),
 * or by a row's total of an aggregate (`{ total }`); ties, and rows without
 * a value, go by their keys, ascending, missing last.
 * @experimental
 */
export interface GridPivot<
  F extends string = string,
  T extends string = F,
  N extends string = F,
  M extends string = F,
> {
  readonly by: readonly GridGroupBy<F, T, N>[];
  readonly across: GridGroupBy<F, T, N>;
  readonly aggregate: readonly GridAggregate<M>[];
  readonly totals?: boolean | GridPivotTotals;
  readonly acrossOrder?: "ascending" | "descending";
  readonly maxKeys?: number;
  readonly sort?: readonly GridPivotSort<F>[];
}

/**
 * A pivot's totals: a column per aggregate with each row's total
 * (`columns`), and a row with each column's (`row`); with both, the
 * grand totals where they meet.
 * @experimental
 */
export interface GridPivotTotals {
  readonly row?: boolean;
  readonly columns?: boolean;
}

/**
 * What orders a pivot's rows: a field of its `by` (its key); aggregate
 * `aggregate` (named by its `as`) under the key `across` (as JSON carries
 * it: a label, a number or a bucket's or bin's start, null for missing),
 * shown or not; or a row's total of an aggregate (`total`). Ascending by
 * default.
 * @experimental
 */
export type GridPivotSort<F extends string = string> =
  | { readonly field: F; readonly order?: "ascending" | "descending" }
  | {
      readonly across: string | number | null | { readonly number: "+infinity" | "-infinity" };
      readonly aggregate: string;
      readonly order?: "ascending" | "descending";
    }
  | { readonly total: string; readonly order?: "ascending" | "descending" };

/**
 * The clock calendar buckets read: `timeZone` ("UTC", the default, or an
 * IANA zone such as "America/New_York") and the day weeks start on
 * ("mon" by default). A query carries it at its top.
 * @experimental
 */
export interface GridCalendar {
  readonly timeZone?: string;
  readonly weekStart?: Weekday;
}

/**
 * A query of a remote source's records (`GridRecordQuery`) or a pivot of
 * them (`GridPivotQuery`), told apart by `pivot`. Version 1 runs, in order:
 * `filter` keeps the rows where it is true (a missing result keeps none);
 * then a record query groups them, a pivot pivots them.
 * @experimental
 */
export type GridQuery<
  F extends string = string,
  T extends string = F,
  N extends string = F,
  M extends string = F,
> = GridRecordQuery<F, T, N, M> | GridPivotQuery<F, T, N, M>;

/**
 * A query of a remote source's records. Version 1 runs, in order: `filter`
 * keeps the rows where it is true (a missing result keeps none); `group`
 * groups them and computes aggregates over each group's rows; groups are
 * ordered among their siblings; rows are ordered by `sort` (within their
 * group when grouped), missing values last in either direction, categories
 * by their labels in UTF-16 code unit order, and ties by the source's key,
 * ascending (or an order the source keeps fixed, without one).
 * @experimental
 */
export interface GridRecordQuery<
  F extends string = string,
  T extends string = F,
  N extends string = F,
  M extends string = F,
> extends GridCalendar {
  readonly version: 1;
  readonly source: string;
  readonly filter?: Expression;
  readonly sort?: readonly SortKey<F>[];
  readonly group?: GridGrouping<F, T, N, M>;
  readonly pivot?: never;
}

/**
 * A pivot of a remote source's rows (see `GridPivot`): `filter` keeps the
 * rows it pivots, which `pivot.sort` orders.
 * @experimental
 */
export interface GridPivotQuery<
  F extends string = string,
  T extends string = F,
  N extends string = F,
  M extends string = F,
> extends GridCalendar {
  readonly version: 1;
  readonly source: string;
  readonly filter?: Expression;
  readonly pivot: GridPivot<F, T, N, M>;
  readonly sort?: never;
  readonly group?: never;
}

/**
 * A query of a source with this schema, its fields checked by TypeScript:
 * calendar units group its time fields, bins its number fields, and
 * aggregates read its number and time fields.
 * @experimental
 */
export type GridQueryOf<S extends Schema> = GridRecordQueryOf<S> | GridPivotQueryOf<S>;

/** @experimental */
export type GridRecordQueryOf<S extends Schema> = GridRecordQuery<
  PositionField<S>,
  TimeField<S>,
  NumberField<S>,
  NumericField<S>
>;

/** @experimental */
export type GridPivotQueryOf<S extends Schema> = GridPivotQuery<
  PositionField<S>,
  TimeField<S>,
  NumberField<S>,
  NumericField<S>
>;

const QUERY_KEYS = new Set([
  "version",
  "source",
  "timeZone",
  "weekStart",
  "filter",
  "sort",
  "group",
]);
const GROUP_KEYS = new Set(["by", "aggregate", "sort"]);
const TIME_GROUP_KEYS = new Set(["field", "unit"]);
const BIN_GROUP_KEYS = new Set(["field", "bin"]);
const BIN_KEYS = new Set(["step", "origin"]);
const AGGREGATE_KEYS = new Set(["op", "field", "as"]);
const NAMED_KEYS = new Set(["aggregate", "as"]);
const SORT_KEYS = new Set(["field", "order"]);
const OPS = new Set<string>(["count", "sum", "mean", "min", "max"]);

/**
 * Checks a record query (one without `pivot`) against a source's schema
 * and gives it back frozen, as `validateGridQuery` does; a pivot is
 * refused with `pivot`, which says what takes one.
 */
export function validateRecordQuery<S extends Schema>(
  query: unknown,
  schema: GridSchema<S>,
  pivot = "pivot: a query of records has no pivot; ask a source's pivot() for one",
): GridRecordQueryOf<S> {
  if (typeof query === "object" && query !== null && "pivot" in query) throw new TypeError(pivot);
  const q = record(query, "A grid query", QUERY_KEYS);
  const base = baseOf(q, schema);
  const has = (field: unknown): field is string =>
    typeof field === "string" && Object.hasOwn(schema.fields, field);
  const sort = sortKeys(q.sort, "sort", has);
  let group: GridGrouping | undefined;
  if (q.group !== undefined) {
    const g = record(q.group, "A query's group", GROUP_KEYS);
    const by = levelsOf(g.by, "group.by", schema);
    const named = by.map(groupField);
    if (!Array.isArray(g.aggregate)) throw new TypeError("A query's group needs an aggregate list");
    const aggregate = aggregatesOf(g.aggregate, schema, named);
    const names = new Set(aggregate.map(aggregateAs));
    const groupSort = sortKeys(
      g.sort,
      "group sort",
      (field): field is string => named.includes(field as string) || names.has(field as string),
    );
    group = Object.freeze({
      by: Object.freeze(by),
      aggregate: Object.freeze(aggregate),
      ...(groupSort && { sort: groupSort }),
    });
  }
  return Object.freeze({
    ...base,
    ...(sort && { sort }),
    ...(group && { group }),
  }) as GridRecordQueryOf<S>;
}

/**
 * What every query has, checked: its version and source, its calendar, and
 * a filter that is true or false; frozen copies, in that order.
 */
export function baseOf(
  q: Record<string, unknown>,
  schema: GridSchema,
): GridCalendar & { version: 1; source: string; filter?: Expression } {
  schema.aggregates?.forEach(({ kind }, i) => {
    if (!["number", "time", "category"].includes(kind))
      throw new TypeError(
        `source.schema.aggregates[${i}].kind: expected "number", "time", or "category"; received ${show(kind)}`,
      );
  });
  if (q.version !== 1) throw new TypeError(`Grid queries are version 1, not ${show(q.version)}`);
  if (q.source !== schema.source)
    throw new Error(`The query is of "${show(q.source)}", not the source "${schema.source}"`);
  if (q.timeZone !== undefined && !isCalendarZone(q.timeZone))
    throw new TypeError(
      `timeZone: expected "UTC" or an IANA time zone, such as "America/New_York"; received ${show(q.timeZone)}${q.timeZone === "local" ? '; a server has no "local" zone, so give the browser\'s by name (Intl.DateTimeFormat().resolvedOptions().timeZone)' : ""}`,
    );
  if (q.weekStart !== undefined && !WEEK_DAYS.includes(q.weekStart as Weekday))
    throw new TypeError(`weekStart: expected ${listed(WEEK_DAYS)}; received ${show(q.weekStart)}`);
  if (q.filter !== undefined) {
    checkJson(q.filter as Expression);
    const test = compileExpression(q.filter as Expression, schemaFields(schema));
    if (test.type !== "boolean")
      throw new TypeError(`A query's filter must be true or false, not a ${test.type}`);
  }
  return {
    version: 1,
    source: schema.source,
    ...(q.timeZone !== undefined && { timeZone: q.timeZone as string }),
    ...(q.weekStart !== undefined && { weekStart: q.weekStart as Weekday }),
    ...(q.filter !== undefined && { filter: frozen(q.filter as Expression) }),
  };
}

/**
 * Levels of groups (at `at`, such as "group.by"), checked: one at least,
 * each a field's name, a calendar unit of a time field, or bins of a
 * number field, and no field twice.
 */
export function levelsOf(value: unknown, at: string, schema: GridSchema): GridGroupBy[] {
  if (!Array.isArray(value) || value.length === 0)
    throw new TypeError(
      `${at}: expected the fields to group by, one at least; received ${show(value)}`,
    );
  const by = (value as unknown[]).map((one, i) => groupByOf(one, `${at}[${i}]`, schema));
  const named = by.map(groupField);
  named.forEach((field, i) => {
    if (named.indexOf(field) < i)
      throw new Error(`${at}[${i}]: groups by "${field}" again; group by a field once`);
  });
  return by;
}

/**
 * A level of a query's grouping (at `at`, such as "group.by[0]"), checked
 * against a source's schema and frozen: a field's name; a time field with a
 * calendar unit; or a number field with bins of a positive, finite step
 * from a finite origin.
 */
export function groupByOf(value: unknown, at: string, schema: GridSchema): GridGroupBy {
  const kinds = schema.fields as Readonly<Record<string, string>>;
  const known = (field: unknown): field is string =>
    typeof field === "string" && Object.hasOwn(kinds, field);
  const unknown = (field: string) =>
    new Error(
      `${at}: no field ${show(field)} in "${schema.source}"; group by one of ${listed(Object.keys(kinds))}`,
    );
  if (typeof value === "string") {
    if (!known(value)) throw unknown(value);
    return value;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(
      `${at}: expected a field's name, {"field", "unit"}, or {"field", "bin"}; received ${show(value)}`,
    );
  const g = value as Record<string, unknown>;
  if ("unit" in g && "bin" in g)
    throw new TypeError(
      `${at}: has "unit" and "bin"; give a time field a unit, or a number field a bin`,
    );
  if (!("unit" in g || "bin" in g))
    throw new TypeError(
      `${at}: has no "unit" or "bin"; give a time field a unit, a number field a bin, or the field's name to group by its values`,
    );
  const time = "unit" in g;
  for (const key of Object.keys(g))
    if (!(time ? TIME_GROUP_KEYS : BIN_GROUP_KEYS).has(key))
      throw new TypeError(
        `${at}: unknown property ${show(key)}; give ${time ? '"field" and "unit"' : '"field" and "bin"'}`,
      );
  if (!known(g.field)) throw unknown(g.field as string);
  const field = g.field;
  const kind = kinds[field];
  if (time) {
    if (kind !== "time")
      throw new TypeError(
        `${at}.unit: "${field}" is a ${kind} field; calendar units group time fields${kind === "number" ? ", and bins number fields" : ""}`,
      );
    if (!CALENDAR_UNITS.includes(g.unit as CalendarUnit))
      throw new TypeError(
        `${at}.unit: expected ${listed(CALENDAR_UNITS)}; received ${show(g.unit)}`,
      );
    return Object.freeze({ field, unit: g.unit as CalendarUnit });
  }
  if (kind !== "number")
    throw new TypeError(
      `${at}.bin: "${field}" is a ${kind} field; bins group number fields${kind === "time" ? ", and calendar units time fields" : ""}`,
    );
  const bin = g.bin as Record<string, unknown>;
  if (typeof bin !== "object" || bin === null || Array.isArray(bin))
    throw new TypeError(
      `${at}.bin: expected {"step"} or {"step", "origin"}; received ${show(bin)}`,
    );
  for (const key of Object.keys(bin))
    if (!BIN_KEYS.has(key))
      throw new TypeError(
        `${at}.bin: unknown property ${show(key)}; give "step" and, if not 0, "origin"`,
      );
  const { step, origin } = bin;
  if (!(typeof step === "number" && Number.isFinite(step) && step > 0))
    throw new TypeError(
      `${at}.bin.step: expected a positive, finite number; received ${show(step)}`,
    );
  if (origin !== undefined && !(typeof origin === "number" && Number.isFinite(origin)))
    throw new TypeError(`${at}.bin.origin: expected a finite number; received ${show(origin)}`);
  return Object.freeze({
    field,
    bin: Object.freeze(origin === undefined ? { step } : { step, origin }),
  });
}

/**
 * The field a level of groups groups by, which names its groups' key column.
 * @experimental
 */
export function groupField(by: GridGroupBy): string {
  return typeof by === "string" ? by : by.field;
}

/**
 * Aggregates as a query's groups (grouped by `by`), a pivot, or a remote
 * grid's totals take them, checked against a source's schema and frozen;
 * one the source computes by name is named `as`, else by its name.
 */
export function aggregatesOf(
  given: readonly unknown[],
  schema: GridSchema,
  by: readonly string[] = [],
): GridAggregate[] {
  const names = new Set<string>(by);
  return given.map((value: unknown) => {
    const named = typeof value === "object" && value !== null && "aggregate" in value;
    const a = record(value, "An aggregate", named ? NAMED_KEYS : AGGREGATE_KEYS);
    if (named) {
      const declared = schema.aggregates?.find(({ name }) => name === a.aggregate);
      if (!declared)
        throw new Error(
          `aggregate ${show(a.aggregate)}: "${schema.source}" computes no aggregate so named; ${schema.aggregates?.length ? `ask for ${listed(schema.aggregates.map(({ name }) => name))}` : 'give an operation and a field, such as { op: "sum", field, as }'}`,
        );
      if (a.as !== undefined && (typeof a.as !== "string" || a.as === ""))
        throw new TypeError(`aggregate "${declared.name}": as names it; give a nonempty name`);
      const as = (a.as as string | undefined) ?? declared.name;
      if (names.has(as)) throw new Error(`Two fields of the groups are named "${as}"`);
      names.add(as);
      return Object.freeze({ aggregate: declared.name, as });
    }
    if (typeof a.op !== "string" || !OPS.has(a.op))
      throw new TypeError(`Unknown aggregate operation ${show(a.op)}`);
    if (typeof a.as !== "string" || a.as === "")
      throw new TypeError("An aggregate needs a name (`as`)");
    if (names.has(a.as)) throw new Error(`Two fields of the groups are named "${a.as}"`);
    names.add(a.as);
    if (a.field === undefined && a.op !== "count")
      throw new TypeError(`"${a.op}" needs a field (aggregate "${a.as}")`);
    const field = a.field;
    if (
      field !== undefined &&
      (typeof field !== "string" ||
        !Object.hasOwn(schema.fields, field) ||
        schema.fields[field] === "category")
    )
      throw new Error(`Aggregate "${a.as}" needs a number or time field, not ${show(a.field)}`);
    return Object.freeze({ ...a }) as GridAggregate;
  });
}

/** An aggregate's name in what answers it (`as`; a named aggregate's own name where `as` is left out). */
export function aggregateAs(aggregate: GridAggregate): string {
  return aggregate.as ?? (aggregate.aggregate as string);
}

/** The kind of an aggregate's results: a named one's as its source declares it; times for means, minimums, and maximums of times. */
export function aggregateKind(
  aggregate: GridAggregate,
  schema: Pick<GridSchema, "fields" | "aggregates">,
): GridFieldKind {
  if (aggregate.aggregate !== undefined)
    return schema.aggregates?.find(({ name }) => name === aggregate.aggregate)?.kind ?? "number";
  const { op, field } = aggregate;
  return op !== "count" && op !== "sum" && field !== undefined && schema.fields[field] === "time"
    ? "time"
    : "number";
}

/** The kinds of `aggregates`' results by their names, added to `kinds`. */
export function resultKinds(
  aggregates: readonly GridAggregate[],
  schema: Pick<GridSchema, "fields" | "aggregates">,
  // Without a prototype: a field may be named "__proto__".
  kinds: Record<string, GridFieldKind> = Object.create(null),
): Record<string, GridFieldKind> {
  for (const aggregate of aggregates)
    kinds[aggregateAs(aggregate)] = aggregateKind(aggregate, schema);
  return kinds;
}

/** Whether two aggregates are one: the same operation of the same field, or the same named one. */
export function sameAggregate(a: GridAggregate, b: GridAggregate): boolean {
  return a.aggregate === b.aggregate && a.op === b.op && a.field === b.field;
}

/**
 * Throws unless an expression crosses JSON unchanged: numbers finite
 * anywhere in it (JSON writes infinities and NaN as null, which is the
 * missing value).
 */
export function checkJson(expression: Expression): void {
  if (typeof expression === "number" && !Number.isFinite(expression))
    throw new TypeError(`Expressions sent to a source need finite numbers, not ${expression}`);
  if (Array.isArray(expression)) for (const operand of expression.slice(1)) checkJson(operand);
}

/**
 * The fields a query reads: its filter's, sort keys', grouping fields, and aggregates'.
 * @experimental
 */
export function queryFields(query: GridQuery): string[] {
  const fields = new Set<string>(expressionFields(query.filter));
  for (const { field } of query.sort ?? []) fields.add(field);
  const { pivot } = query;
  for (const by of query.group?.by ?? pivot?.by ?? []) fields.add(groupField(by));
  if (pivot) fields.add(groupField(pivot.across));
  for (const { field } of query.group?.aggregate ?? pivot?.aggregate ?? [])
    if (field !== undefined) fields.add(field);
  for (const key of pivot?.sort ?? []) if ("field" in key) fields.add(key.field);
  return [...fields];
}

/** The fields an expression reads. */
export function expressionFields(expression: Expression | undefined): string[] {
  if (!Array.isArray(expression)) return [];
  const [operator, ...operands] = expression as readonly [string, ...Expression[]];
  if (operator === "field") return typeof operands[0] === "string" ? [operands[0]] : [];
  return operands.flatMap(expressionFields);
}

/**
 * A schema's fields as expressions read them, holding no rows: what
 * queries and conditions are checked against.
 */
export function schemaFields(
  schema: GridSchema,
): Fields & { clock(name: string): string | undefined } {
  const names = Object.keys(schema.fields);
  return {
    fields: () => names,
    has: (name) => Object.hasOwn(schema.fields, name),
    kind: (name) => schema.fields[name]!,
    clock: (name) => (schema.naive?.includes(name) ? "UTC" : undefined),
    numbers: () => new Float64Array(0),
    categories: () => ({ codes: new Int32Array(0), dictionary: [] }),
  };
}

export function sortKeys(
  value: unknown,
  what: string,
  has: (field: unknown) => field is string,
): readonly SortKey[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TypeError(`A query's ${what} must be a list of keys`);
  const keys = value.map((entry: unknown) => {
    const key = record(entry, `A ${what} key`, SORT_KEYS);
    if (!has(key.field)) throw new Error(`Unknown ${what} field ${show(key.field)}`);
    if (key.order !== undefined && key.order !== "ascending" && key.order !== "descending")
      throw new TypeError(`Sort orders are "ascending" or "descending", not ${show(key.order)}`);
    return Object.freeze({ ...key }) as unknown as SortKey;
  });
  return Object.freeze(keys);
}

/** A plain object with no properties but `allowed`. */
export function record(
  value: unknown,
  what: string,
  allowed: ReadonlySet<string>,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(`${what} must be an object`);
  for (const key of Object.keys(value))
    if (!allowed.has(key)) throw new TypeError(`${what} has an unknown property "${key}"`);
  return value as Record<string, unknown>;
}

export function frozen(expression: Expression): Expression {
  return (
    Array.isArray(expression) ? Object.freeze(expression.map(frozen)) : expression
  ) as Expression;
}

/** A value as messages show it, whatever a caller or a source sent: its JSON where it has any. */
export function show(value: unknown): string {
  // What JSON has no form for, or writes as null.
  const written = (one: unknown) =>
    typeof one === "bigint"
      ? `${one}n`
      : typeof one === "number" && !Number.isFinite(one)
        ? String(one)
        : one;
  if (typeof value === "string") return `"${value}"`;
  // Its own properties may keep a function from being written as text.
  if (typeof value === "function") return "a function";
  if (typeof value !== "object") return String(written(value));
  try {
    return JSON.stringify(value, (_, one) => written(one)) ?? "an object";
  } catch {
    return Array.isArray(value) ? "a list" : "an object";
  }
}

/** Names as messages list them: "a", "b", or "c". */
export function listed(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length < 3
    ? quoted.join(" or ")
    : `${quoted.slice(0, -1).join(", ")}, or ${quoted[quoted.length - 1]}`;
}
