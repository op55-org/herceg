// Pivot queries (query.ts's `GridPivotQuery`): their checks, kept apart
// from those of record queries so that grids of records load none of
// them, and `validateGridQuery`, which checks a query of either kind.

import type { Schema } from "../data/table.ts";
import { groupLevels, holdsKey } from "./group-keys.ts";
import {
  aggregateAs,
  aggregatesOf,
  baseOf,
  type GridPivot,
  type GridPivotQuery,
  type GridPivotQueryOf,
  type GridPivotSort,
  type GridQueryOf,
  type GridRecordQuery,
  type GridRecordQueryOf,
  type GridSchema,
  groupByOf,
  groupField,
  levelsOf,
  listed,
  record,
  show,
  validateRecordQuery,
} from "./query.ts";

/** Keys across a pivot keeps by default. */
export const MAX_KEYS = 64;

const PIVOT_QUERY_KEYS = new Set(["version", "source", "timeZone", "weekStart", "filter", "pivot"]);
const PIVOT_KEYS = new Set([
  "by",
  "across",
  "aggregate",
  "totals",
  "acrossOrder",
  "maxKeys",
  "sort",
]);
const TOTALS_KEYS = new Set(["row", "columns"]);
const FIELD_SORT = new Set(["field", "order"]);
const CELL_SORT = new Set(["across", "aggregate", "order"]);
const TOTAL_SORT = new Set(["total", "order"]);
const ORDERS = ["ascending", "descending"];

/**
 * Checks a query against a source's schema and gives it back frozen: an
 * unknown property, a field the schema lacks or an aggregate cannot read,
 * a filter that is not a true-or-false expression, and repeated names are
 * refused, so a server never ignores what it does not understand. A query
 * with `pivot` is a pivot (`GridPivotQuery`); any other, of records. A
 * query typed as one or the other is given back typed so.
 * @experimental
 */
export function validateGridQuery<S extends Schema>(
  query: GridPivotQuery,
  schema: GridSchema<S>,
): GridPivotQueryOf<S>;
export function validateGridQuery<S extends Schema>(
  query: GridRecordQuery,
  schema: GridSchema<S>,
): GridRecordQueryOf<S>;
export function validateGridQuery<S extends Schema>(
  query: unknown,
  schema: GridSchema<S>,
): GridQueryOf<S>;
export function validateGridQuery<S extends Schema>(
  query: unknown,
  schema: GridSchema<S>,
): GridQueryOf<S> {
  return typeof query === "object" && query !== null && "pivot" in query
    ? validatePivotQuery(query, schema)
    : (validateRecordQuery(query, schema) as GridRecordQueryOf<S>);
}

/** Checks a pivot query against a source's schema and gives it back frozen (see `GridPivot`). */
export function validatePivotQuery<S extends Schema>(
  query: unknown,
  schema: GridSchema<S>,
): GridPivotQueryOf<S> {
  if (typeof query === "object" && query !== null) {
    if ("group" in query)
      throw new TypeError("group: a pivot query groups by pivot.by and across; drop group");
    if ("sort" in query)
      throw new TypeError("sort: a pivot query's rows are ordered by pivot.sort; drop sort");
  }
  const q = record(query, "A grid query", PIVOT_QUERY_KEYS);
  const base = baseOf(q, schema);
  const p = record(q.pivot, "A query's pivot", PIVOT_KEYS);
  const by = levelsOf(p.by, "pivot.by", schema);
  const across = groupByOf(p.across, "pivot.across", schema);
  const named = by.map(groupField);
  if (!Array.isArray(p.aggregate) || p.aggregate.length === 0)
    throw new TypeError(
      `pivot.aggregate: expected the aggregates of each cell, one at least, such as [{ op: "count", as: "n" }]; received ${show(p.aggregate)}`,
    );
  const aggregate = aggregatesOf(p.aggregate, schema, named);
  const aliases = aggregate.map(aggregateAs);
  const { totals, acrossOrder, maxKeys } = p;
  if (totals !== undefined && typeof totals !== "boolean") {
    const t = record(totals, "pivot.totals", TOTALS_KEYS);
    for (const key of ["row", "columns"])
      if (t[key] !== undefined && typeof t[key] !== "boolean")
        throw new TypeError(
          `pivot.totals.${key}: expected true or false; received ${show(t[key])}`,
        );
  }
  if (acrossOrder !== undefined && !ORDERS.includes(acrossOrder as string))
    throw new TypeError(
      `pivot.acrossOrder: expected ${listed(ORDERS)}; received ${show(acrossOrder)}`,
    );
  if (maxKeys !== undefined && !(Number.isSafeInteger(maxKeys) && (maxKeys as number) > 0))
    throw new RangeError(
      `pivot.maxKeys: expected a whole number of keys across, 1 or more; received ${show(maxKeys)}`,
    );
  let sort: readonly GridPivotSort[] | undefined;
  if (p.sort !== undefined) {
    if (!Array.isArray(p.sort))
      throw new TypeError(`pivot.sort: expected a list of sort keys; received ${show(p.sort)}`);
    const level = groupLevels([across], base)[0]!;
    const kind = schema.fields[level.field];
    sort = Object.freeze(
      (p.sort as unknown[]).map((entry, i) => {
        const at = `pivot.sort[${i}]`;
        const form =
          typeof entry === "object" && entry !== null
            ? "across" in entry
              ? CELL_SORT
              : "total" in entry
                ? TOTAL_SORT
                : FIELD_SORT
            : FIELD_SORT;
        const key = record(entry, at, form);
        if (key.order !== undefined && !ORDERS.includes(key.order as string))
          throw new TypeError(
            `${at}.order: expected ${listed(ORDERS)}; received ${show(key.order)}`,
          );
        if (form === FIELD_SORT) {
          if (!named.includes(key.field as string))
            throw new Error(
              `${at}.field: the rows have no key ${show(key.field)}; sort by ${listed(named)}, by { across, aggregate }, or by { total }`,
            );
        } else {
          const alias = form === CELL_SORT ? key.aggregate : key.total;
          if (!aliases.includes(alias as string))
            throw new Error(
              `${at}.${form === CELL_SORT ? "aggregate" : "total"}: the pivot has no aggregate ${show(alias)}; give one of ${listed(aliases)}`,
            );
        }
        if (form === CELL_SORT) {
          const value = key.across;
          // As JSON carries a key: infinities only spelled out, as a bare one would read null.
          const decoded =
            value === null ||
            typeof value === "string" ||
            (typeof value === "number" && Number.isFinite(value))
              ? value
              : typeof value === "object" &&
                  ((value as { number?: unknown }).number === "+infinity" ||
                    (value as { number?: unknown }).number === "-infinity") &&
                  Object.keys(value).length === 1
                ? (value as { number: string }).number === "+infinity"
                  ? Number.POSITIVE_INFINITY
                  : Number.NEGATIVE_INFINITY
                : undefined;
          const fits =
            decoded === null ||
            (decoded !== undefined &&
              (kind === "category"
                ? typeof decoded === "string" && level.kind === "values"
                : typeof decoded === "number" &&
                  (level.kind === "values"
                    ? !Number.isNaN(decoded)
                    : Number.isFinite(decoded) && holdsKey(level, decoded))));
          if (!fits)
            throw new TypeError(
              `${at}.across: ${show(value)} is no key across of ${show(level.field)}; give ${level.kind === "bucket" ? `the start of a ${level.unit} in ${level.timeZone}` : level.kind === "bin" ? "a bin's lower edge" : kind === "category" ? "a label" : 'a number (an infinity as { number: "+infinity" })'}, or null for missing`,
            );
          return Object.freeze({ ...key, across: frozenKey(value) });
        }
        return Object.freeze({ ...key });
      }) as GridPivotSort[],
    );
  }
  const pivot: GridPivot = Object.freeze({
    by: Object.freeze(by),
    across,
    aggregate: Object.freeze(aggregate),
    ...(totals !== undefined && {
      totals: typeof totals === "boolean" ? totals : Object.freeze({ ...(totals as object) }),
    }),
    ...(acrossOrder !== undefined && { acrossOrder: acrossOrder as "ascending" | "descending" }),
    ...(maxKeys !== undefined && { maxKeys: maxKeys as number }),
    ...(sort && { sort }),
  });
  return Object.freeze({ ...base, pivot }) as GridPivotQueryOf<S>;
}

/** Which totals a pivot asks for: a column of each row's (`columns`) and a row of each column's (`row`). */
export function pivotTotals(pivot: GridPivot): { row: boolean; columns: boolean } {
  const { totals = false } = pivot;
  return typeof totals === "boolean"
    ? { row: totals, columns: totals }
    : { row: totals.row ?? false, columns: totals.columns ?? false };
}

/** A key across as given, its infinity's tag a frozen copy. */
function frozenKey(value: unknown): unknown {
  return typeof value === "object" && value !== null ? Object.freeze({ ...value }) : value;
}
