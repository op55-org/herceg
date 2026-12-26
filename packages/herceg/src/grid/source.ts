// Remote grid sources: where a remote grid (remote.ts) gets its rows. A
// source runs a grid query (query.ts) where the data lives and answers
// requests for windows of it: a run of rows, or of groups under a parent
// group, as typed columns rather than an object per row. The grid holds
// only the windows it shows and a few around them.
//
// A query's answers come from one snapshot: the first request of a query
// (`snapshot: null`) starts one, and later requests name it, so rows do not
// shift between windows while data changes underneath. A source that
// cannot keep a snapshot rejects requests naming it ("snapshot-expired").

import type { Expression, Fields } from "../data/expression.ts";
import type { GroupKey } from "../data/groups.ts";
import type { Schema } from "../data/table.ts";
import type { LinkRows } from "../fields/links.ts";
import { closest } from "../options/closest.ts";
import { decodeKey, encodeKey, fits, groupLevels, keyCondition } from "./group-keys.ts";
import type { PivotRequest, PivotWindow } from "./pivot-source.ts";
import {
  type GridAggregate,
  type GridCalendar,
  type GridGroupBy,
  type GridRecordQuery,
  type GridSchema,
  type RowKey,
  show,
} from "./query.ts";

/**
 * A group's key path as JSON carries it: labels, finite numbers (a time's
 * epoch milliseconds), null for missing values, and infinities spelled out,
 * since JSON has none.
 * @experimental
 */
export type GroupValue = string | number | null | { readonly number: "+infinity" | "-infinity" };
/** @experimental */
export type GroupPath = readonly GroupValue[];

/**
 * Where a row of a query is: its parent group's path ([] at the top) and its place among its siblings.
 * @experimental
 */
export interface RowAddress {
  readonly parent: GroupPath;
  readonly offset: number;
}

/**
 * A request for `limit` rows from `offset` under `parent`: for a query
 * without groups, rows ([] is the only parent); for one grouped by `D`
 * fields, the groups of a level under a parent of fewer than `D` values, or
 * the rows of a group with all `D`. `fields` are the row fields wanted (the
 * key among them); group windows hold their grouping fields and aggregates.
 * @experimental
 */
export interface RowsRequest {
  readonly query: GridRecordQuery;
  /** Counts the grid's queries; answers echo it. */
  readonly revision: number;
  readonly schemaVersion: string;
  /**
   * The snapshot to answer from; null to start one. Each such request starts
   * a snapshot of its own (a distinct id), which the grid releases once
   * (`GridSource.release`) when it stops reading it, even having read none of
   * it.
   */
  readonly snapshot: string | null;
  readonly parent: GroupPath;
  readonly offset: number;
  readonly limit: number;
  readonly fields: readonly string[];
}

/**
 * A column of a window: numbers and times as Float64Array (NaN missing),
 * categories as codes into the window's own dictionary (-1 missing).
 * @experimental
 */
export type WindowColumn =
  | Float64Array
  | { readonly codes: Int32Array; readonly dictionary: readonly string[] };

/**
 * Exact decimal digits of number columns, by field (or aggregate's `as`),
 * beside their doubles: a value's digits as a plain decimal (an optional
 * `-`, digits, and optionally `.` and digits) whose nearest double is the
 * value, or null where the source has none for it and the double stands,
 * as it is where the value is missing or several. The grid writes the
 * digits and compares the doubles.
 * @experimental
 */
export type ColumnDigits = Readonly<Record<string, readonly (string | null)[]>>;

/** A named aggregate whose records hold several different values. @experimental */
export type GridSeveral = { readonly several: true };

/**
 * By named aggregate's `as`, a marker beside each several result, null
 * elsewhere. The value column holds its missing sentinel at a marker.
 * @experimental
 */
export type ColumnStates = Readonly<Record<string, readonly (GridSeveral | null)[]>>;

interface WindowBase extends RowAddress {
  readonly revision: number;
  readonly snapshot: string;
  readonly length: number;
  /**
   * How many rows (or groups) the parent has, null when not known yet. A
   * window shorter than its limit is the last and says (one past the end
   * has no rows); within a snapshot the total never changes.
   */
  readonly total: number | null;
  /**
   * About how many rows (or groups) the parent has, beside a null `total`:
   * a whole number, 0 or more, which may differ from window to window.
   */
  readonly estimate?: number | undefined;
  readonly columns: Readonly<Record<string, WindowColumn>>;
  /** Exact digits of number columns, including number keys other than bins. */
  readonly digits?: ColumnDigits | undefined;
}

/**
 * An answer: rows, or groups with their grouping fields (down to their level), aggregates, and counts.
 * @experimental
 */
export type RowsWindow =
  | (WindowBase & { readonly kind: "rows" })
  | (WindowBase & {
      readonly kind: "groups";
      readonly states?: ColumnStates | undefined;
      /** Rows each group holds, in its groups below too. */
      readonly rowCounts: Float64Array;
      /** Groups of the next level each holds, or on the last level its rows. */
      readonly childCounts: Float64Array;
    });

/** @experimental */
export interface LocateRequest {
  readonly query: GridRecordQuery;
  readonly revision: number;
  readonly schemaVersion: string;
  readonly snapshot: string;
  readonly key: RowKey;
}

/**
 * Where a record is in a snapshot (null when the query leaves it out), and
 * where each of its groups is, from the first level down.
 * @experimental
 */
export interface LocateResult {
  readonly revision: number;
  readonly snapshot: string;
  readonly address: RowAddress | null;
  readonly ancestors: readonly RowAddress[];
}

/**
 * A request for aggregates of every row a query keeps (`aggregate`, one or
 * more, as its groups take them, over its filtered rows), from the snapshot
 * its windows come from: a remote grid's totals row.
 * @experimental
 */
export interface TotalsRequest {
  readonly query: GridRecordQuery;
  readonly revision: number;
  readonly schemaVersion: string;
  readonly snapshot: string;
  readonly aggregate: readonly GridAggregate[];
}

/**
 * The totals: a column of one value for each aggregate's `as`, as groups carry them.
 * A sum without finite contributors is NaN, including over no rows; counts stay 0.
 * @experimental
 */
export interface TotalsAnswer {
  readonly revision: number;
  readonly snapshot: string;
  readonly columns: Readonly<Record<string, WindowColumn>>;
  readonly states?: ColumnStates | undefined;
  /** Exact digits of number aggregates, as windows carry them. */
  readonly digits?: ColumnDigits | undefined;
}

/**
 * Rows that live elsewhere, behind a server or a worker.
 * @experimental
 */
export interface GridSource<S extends Schema = Schema> {
  readonly schema: GridSchema<S>;
  /** A window of a query's rows or groups. Rejects with a `GridSourceError`, or an abort. */
  rows(request: RowsRequest, signal: AbortSignal): Promise<RowsWindow>;
  /** Where a record is in a snapshot, so the focus can follow it to a new query; optional. */
  locate?(request: LocateRequest, signal: AbortSignal): Promise<LocateResult>;
  /** Aggregates of every row of a snapshot, for grids with a totals row; optional. */
  totals?(request: TotalsRequest, signal: AbortSignal): Promise<TotalsAnswer>;
  /**
   * A window of a pivot query's rows (`GridPivotQuery`), for pivot grids
   * (`createRemotePivotModel`); optional. Rejects as `rows` does.
   */
  pivot?(request: PivotRequest, signal: AbortSignal): Promise<PivotWindow>;
  /** The grid no longer reads a snapshot; optional. */
  release?(snapshot: string): void;
}

/**
 * Why a source refused: the query (`invalid-query`, `unsupported-query`,
 * `schema-changed`), its snapshot, for now (`unavailable`), or one window
 * of an answerable query (`window-refused`, whose message the grid shows
 * as it is, and which it asks for again once its rows have left the view
 * and come back, or the query changes).
 * @experimental
 */
export type GridSourceErrorCode =
  | "invalid-query"
  | "unsupported-query"
  | "schema-changed"
  | "snapshot-expired"
  | "unavailable"
  | "window-refused"
  | "invalid-response";

/**
 * A source's refusal, or a response the grid could not take.
 * @experimental
 */
export class GridSourceError extends Error {
  readonly code: GridSourceErrorCode;

  constructor(code: GridSourceErrorCode, message: string) {
    super(message);
    this.name = "GridSourceError";
    this.code = code;
  }
}

type Location = string | (() => string);

function locationOf(where: Location): string {
  return typeof where === "string" ? where : where();
}

export function invalid(where: Location, problem: string): never {
  throw new GridSourceError("invalid-response", `${locationOf(where)}: ${problem}`);
}

/** Check the answer's own defined properties. Only look for a suggestion on failure. */
export function answerKeys(
  answer: object,
  known: readonly string[] | Readonly<Record<string, unknown>>,
  where: Location,
  fields?: GridSchema["fields"],
  correction?: (key: string) => string | undefined,
) {
  if (!answer || typeof answer !== "object" || Array.isArray(answer))
    invalid(where, "is not an object");
  for (const key in answer) {
    if (!Object.hasOwn(answer, key) || (answer as Record<string, unknown>)[key] === undefined)
      continue;
    if (
      (Array.isArray(known) ? known.includes(key) : Object.hasOwn(known, key)) ||
      (fields && Object.hasOwn(fields, key))
    )
      continue;
    const names = Array.isArray(known) ? known : Object.keys(known);
    const meant = closest(key, fields ? [...names, ...Object.keys(fields)] : names);
    invalid(
      where,
      `unknown property "${key}"; ${correction?.(key) ?? (meant !== undefined ? `did you mean "${meant}"?` : "remove it")}`,
    );
  }
}

/** Infinity objects in an answer's key path have exactly one property. */
export function checkPathKeys(path: GroupPath, where: Location) {
  if (Array.isArray(path))
    path.forEach((value, i) => {
      if (value !== null && typeof value === "object")
        answerKeys(value, ["number"], () => `${locationOf(where)}[${i}]`);
    });
}

/** Check the entire address chain and return the record's parent as loaded groups read it. */
export function checkLocate(
  answer: LocateResult,
  request: LocateRequest,
  { fields, infinities }: Pick<GridSchema, "fields" | "infinities">,
): GroupKey | null {
  const where = "The locate answer";
  answerKeys(answer, ["revision", "snapshot", "address", "ancestors"], where);
  if (answer.revision !== request.revision || answer.snapshot !== request.snapshot)
    invalid(where, "answers another query or snapshot; echo revision and snapshot");
  const { address, ancestors } = answer;
  const check = (place: RowAddress, path: string) => {
    answerKeys(place, ["parent", "offset"], path);
    checkPathKeys(place.parent, `${path}.parent`);
    if (!Number.isSafeInteger(place.offset) || place.offset < 0)
      invalid(path, "invalid offset; give a nonnegative safe integer");
    try {
      return readPath(place.parent, infinities);
    } catch {
      return invalid(path, "invalid parent; give a group path");
    }
  };
  const parent = address === null ? [] : check(address, `${where}.address`);
  const levels = groupLevels(
    address === null ? [] : (request.query.group?.by ?? []),
    request.query,
  );
  const depth = levels.length;
  if (!Array.isArray(ancestors) || ancestors.length !== depth || parent.length !== depth)
    invalid(where, "inconsistent group path; give one ancestor per level of the record's path");
  for (let i = 0; i < depth; i++) {
    const level = levels[i]!;
    if (!fits(level, fields, parent[i]!)) {
      const expected =
        level.kind === "bucket"
          ? `the start of a ${level.unit} in ${level.timeZone}`
          : level.kind === "bin"
            ? "the start of a bin"
            : fields[level.field] === "category"
              ? "a label"
              : "a number";
      invalid(
        `${where}.address.parent[${i}]`,
        `invalid key for "${level.field}"; give ${expected} or null for missing`,
      );
    }
    const ancestor = ancestors[i]!;
    const path = `${where}.ancestors[${i}]`;
    const prefix = check(ancestor, path);
    if (prefix.length !== i || prefix.some((key, index) => key !== parent[index]))
      invalid(path, "wrong parent; give the path up to this level");
  }
  return address === null ? null : parent;
}

/**
 * A group key as JSON carries it.
 * @experimental
 */
export function encodeGroupPath(key: GroupKey): GroupPath {
  return key.map(encodeKey);
}

/**
 * A group key from its JSON form.
 * @experimental
 */
export function decodeGroupPath(path: GroupPath): GroupKey {
  if (!Array.isArray(path)) throw new TypeError("A group path must be a list");
  // Not `map`, which passes over holes: a hole is no value of a path.
  return Array.from(path, (value: GroupValue) => {
    const key = decodeKey(value);
    if (key === undefined) throw new TypeError(`Not a group path value: ${show(value)}`);
    return key;
  });
}

/** A path as read from a source, with infinities missing where its schema says so. */
export function readPath(path: GroupPath, infinities = true): GroupKey {
  const key = decodeGroupPath(path);
  return infinities
    ? key
    : key.map((value) => (typeof value === "number" && !Number.isFinite(value) ? null : value));
}

/**
 * The condition rows of the group with this key path meet, over the levels
 * `by` of a query on `calendar`'s clock (the query itself will do): equal
 * values, missing ones as `missing`, infinities past the largest finite
 * number; times whose calendar `bucket` is the key; numbers from a bin's
 * start up to the next, the missing bin holding missing numbers and
 * infinities.
 * @experimental
 */
export function groupCondition(
  by: readonly GridGroupBy[],
  key: GroupKey,
  calendar: GridCalendar = {},
): Expression {
  if (key.length > by.length)
    throw new TypeError(`groupCondition: a key of ${key.length} values for ${by.length} levels`);
  const levels = groupLevels(by.slice(0, key.length), calendar);
  const tests = key.map((value, k) => keyCondition(levels[k]!, value));
  return tests.length === 1 ? tests[0]! : ["and", ...tests];
}

/**
 * A window's columns as expressions, cell readers, and links read them,
 * with number columns' exact digits and named aggregates' several markers.
 */
export type WindowRows = Fields &
  LinkRows & {
    digits(name: string): readonly (string | null)[] | undefined;
    readonly states: ColumnStates | undefined;
  };

/**
 * A window's columns as expressions, cell readers, and links read them, by
 * the schema's kinds. Links read a number's digits where it has them, else
 * its double, so that a URL holds the number the source has.
 */
export function windowFields(
  kinds: Readonly<Record<string, string>>,
  columns: Readonly<Record<string, WindowColumn>>,
  digits?: ColumnDigits,
  states?: ColumnStates,
): WindowRows {
  const names = Object.keys(columns);
  const column = (name: string) => {
    const values = columns[name];
    if (!values) throw new Error(`The answer has no field "${name}"`);
    return values;
  };
  const exact = (name: string) =>
    digits && Object.hasOwn(digits, name) ? digits[name] : undefined;
  return {
    fields: () => names,
    has: (name) => Object.hasOwn(columns, name),
    kind: (name) => (kinds[name] ?? "number") as "number" | "time" | "category",
    numbers: (name) => column(name) as Float64Array,
    categories: (name) => column(name) as { codes: Int32Array; dictionary: readonly string[] },
    digits: exact,
    states,
    value(name, row) {
      const given = exact(name)?.[row];
      if (given != null) return given;
      const values = column(name);
      if (values instanceof Float64Array) {
        const value = values[row]!;
        return Number.isNaN(value) ? null : value;
      }
      const code = values.codes[row]!;
      return code < 0 ? null : (values.dictionary[code] ?? null);
    },
  };
}

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/**
 * What is wrong with `digits` as the exact digits of `value` (NaN where it
 * has none), and what to send instead, or null where nothing is: they are
 * a plain decimal whose nearest double is the value. Where a source has no
 * digits it says null, which is never asked here.
 */
export function digitsProblem(digits: unknown, value: number): string | null {
  if (typeof digits !== "string") return `digits ${show(digits)}; send them as a string, or null`;
  const plain = DECIMAL.test(digits);
  if (plain && Number(digits) === value) return null;
  const given = `digits "${digits}"`;
  if (Number.isNaN(value)) return `${given}, where there is no value; send null`;
  return plain
    ? `${given} for ${value}, whose nearest double it is not; send the value's own, or null`
    : `${given}, which are no plain decimal (an optional "-", digits, and optionally "." and digits)`;
}

/** A field's value at a window's row: a label, a number (-0 as 0), or null for missing. */
export function valueAt(
  answer: Pick<RowsWindow, "columns">,
  field: string,
  row: number,
): string | number | null {
  const column = answer.columns[field]!;
  if (column instanceof Float64Array) {
    const value = column[row]!;
    return Number.isNaN(value) ? null : value === 0 ? 0 : value;
  }
  const code = column.codes[row]!;
  return code < 0 ? null : (column.dictionary[code] ?? null);
}
