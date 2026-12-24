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
import { type GroupKey, groupId } from "../data/groups.ts";
import type { Schema } from "../data/table.ts";
import type { LinkRows } from "../fields/links.ts";
import { closest } from "../options/closest.ts";
import { fits, groupLevels, holdsKey, keyCondition } from "./group-keys.ts";
import type { PivotRequest, PivotWindow } from "./pivot-source.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridCalendar,
  type GridGroupBy,
  type GridRecordQuery,
  type GridSchema,
  type RowKey,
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
 * `-`, digits, and optionally `.` and digits), null where the value is
 * missing or several. A column has digits for every value or none, and each value is
 * its digits' nearest double. The grid writes the digits and compares the
 * doubles.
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
  return key.map((value) =>
    typeof value === "number" && !Number.isFinite(value)
      ? Number.isNaN(value)
        ? null
        : { number: value > 0 ? "+infinity" : "-infinity" }
      : // -0 is 0.
        value === 0
        ? 0
        : value,
  );
}

/**
 * A group key from its JSON form.
 * @experimental
 */
export function decodeGroupPath(path: GroupPath): GroupKey {
  if (!Array.isArray(path)) throw new TypeError("A group path must be a list");
  return path.map((value: GroupValue) => {
    if (value === null || typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "object" && (value.number === "+infinity" || value.number === "-infinity"))
      return value.number === "+infinity" ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    throw new TypeError(`Not a group path value: ${JSON.stringify(value)}`);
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
 * the schema's kinds. Links read a number's digits where it has them, so
 * that a URL holds the number the source has.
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
      const given = exact(name);
      if (given) return given[row] ?? null;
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

const ROW_KEYS = [
  "kind",
  "revision",
  "snapshot",
  "parent",
  "offset",
  "length",
  "total",
  "estimate",
  "columns",
  "digits",
];
const GROUP_KEYS = [...ROW_KEYS, "rowCounts", "childCounts", "states"];

/**
 * Throws a `GridSourceError` unless a window answers its request: the same
 * address, no more rows than asked, a total when it is the last, each
 * expected field a column of the right kind and length (codes within its
 * dictionary), counts of at least one for groups, groups keyed as their
 * level keys them (a bucket's or bin's start) and none twice, and no
 * record (by `key`, a string or safe integer) twice. `kinds` are the
 * fields expected and their kinds. Gives the window as the grid reads it
 * (`checked`): of a source without infinities (`infinities: false`), a
 * number that is not finite reads as missing, in a copy of its column (the
 * source's answer is never written to); and each record's place by key,
 * when there is a key field (`keys`).
 */
export function checkWindow(
  answer: RowsWindow,
  request: RowsRequest,
  kind: "rows" | "groups",
  kinds: Readonly<Record<string, string>>,
  {
    key = null,
    infinities = true,
    fields,
  }: { fields?: GridSchema["fields"]; key?: string | null; infinities?: boolean | undefined } = {},
): { readonly checked: RowsWindow; readonly keys: Map<RowKey, number> | null } {
  const fail = (problem: string) => {
    throw new GridSourceError("invalid-response", `The answer ${problem}`);
  };
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) fail("is not an object");
  if (answer.kind !== kind) fail(`is of ${answer.kind}, not ${kind}`);
  const where = kind === "groups" ? "The groups window" : "The rows window";
  answerKeys(answer, kind === "groups" ? GROUP_KEYS : ROW_KEYS, where);
  checkPathKeys(answer.parent, `${where}.parent`);
  if (answer.revision !== request.revision) fail("answers another query");
  if (request.snapshot !== null && answer.snapshot !== request.snapshot)
    fail("comes from another snapshot");
  if (typeof answer.snapshot !== "string") fail("names no snapshot");
  if (answer.offset !== request.offset || !samePath(answer.parent, request.parent))
    fail("is of another place");
  const { length, total } = answer;
  if (!(Number.isSafeInteger(length) && length >= 0 && length <= request.limit))
    fail(`has ${length} rows for a limit of ${request.limit}`);
  if (total !== null && !(Number.isSafeInteger(total) && total >= 0))
    fail(`has a total of ${total}`);
  // Past the end, an answer has no rows and says where the end is.
  const past = length === 0 && total !== null && total <= request.offset;
  if (!past && total !== null && total < request.offset + length)
    fail(`has a total of ${total} short of its rows`);
  if (total === null && length < request.limit) fail("is the last but has no total");
  if (!past && total !== null && length < request.limit && total !== request.offset + length)
    fail("is the last but its total says more");
  const { estimate } = answer;
  if (estimate !== undefined) {
    if (total !== null)
      fail(`has an estimate beside its total; an estimate stands in for a total not known`);
    if (!(Number.isSafeInteger(estimate) && estimate >= 0)) fail(`has an estimate of ${estimate}`);
  }
  const columns = checkedColumns(answer, kinds, length, infinities, where, fail, fields);
  if (answer.kind === "groups")
    checkStates(answer, request.query.group?.aggregate ?? [], length, where);
  // Digits of number fields, grouping fields' keys too (they write them;
  // paths carry the doubles), but not of bins, whose keys are their starts.
  const binned =
    kind === "groups"
      ? groupLevels(request.query.group?.by ?? [], request.query).flatMap((level) =>
          level.kind === "bin" ? [level.field] : [],
        )
      : [];
  const digits = checkedDigits(answer.digits, columns, request.offset, fail, (field) =>
    kinds[field] === "number" && !binned.includes(field)
      ? true
      : binned.includes(field)
        ? `of "${field}", whose groups are bins`
        : `of "${field}", which is a ${kinds[field]} field; digits are of number fields`,
  );
  const checked =
    columns === answer.columns && digits === answer.digits
      ? answer
      : ({ ...answer, columns, digits } as RowsWindow);
  if (answer.kind === "groups") {
    for (const counts of [answer.rowCounts, answer.childCounts]) {
      if (!(counts instanceof Float64Array) || counts.length !== length) fail("lacks group counts");
      // A group holds a row at least, and some rows or groups below.
      for (const count of counts)
        if (!(Number.isInteger(count) && count >= 1)) fail(`has a group count of ${count}`);
    }
    const { group } = request.query;
    const depth = request.parent.length;
    if (group && depth < group.by.length) {
      const level = groupLevels([group.by[depth]!], request.query)[0]!;
      const ids = new Map<string, number>();
      for (let row = 0; row < length; row++) {
        const value = valueAt(checked, level.field, row);
        if (!holdsKey(level, value))
          fail(`has a group of "${level.field}" keyed ${value}, which starts none of its groups`);
        const id = groupId([value]);
        const first = ids.get(id);
        const exact = digits?.[level.field];
        if (first !== undefined)
          fail(
            sameKeys(level.field, value, request.offset + first, request.offset + row, [
              exact?.[first],
              exact?.[row],
            ]),
          );
        ids.set(id, row);
      }
    }
  }
  if (kind === "rows" && key !== null) {
    const keys = new Map<RowKey, number>();
    for (let row = 0; row < length; row++) {
      const value = valueAt(checked, key, row);
      if (value === null) fail("has a record without a key");
      if (typeof value === "number" && !Number.isSafeInteger(value))
        fail(`has a key of ${value}: keys are strings or safe integers`);
      keys.set(value as RowKey, row);
    }
    if (keys.size < length) fail("repeats a key");
    return { checked, keys };
  }
  return { checked, keys: null };
}

/**
 * Throws unless `answer` answers `request`: of its query and snapshot, with
 * one value of each aggregate. Gives the answer as the grid reads it: of a
 * source without infinities, a value that is not finite reads as missing,
 * in a copy (the source's answer is never written to).
 */
export function checkTotals(
  answer: TotalsAnswer,
  request: TotalsRequest,
  schema: Pick<GridSchema, "fields" | "aggregates" | "infinities">,
): TotalsAnswer {
  const fail = (problem: string) => {
    throw new GridSourceError("invalid-response", `The totals answer ${problem}`);
  };
  const where = "The totals answer";
  answerKeys(answer, ["revision", "snapshot", "columns", "digits", "states"], where);
  if (answer.revision !== request.revision) fail("answers another query");
  if (answer.snapshot !== request.snapshot) fail("comes from another snapshot");
  const kinds: Record<string, string> = Object.create(null);
  for (const aggregate of request.aggregate)
    kinds[aggregateAs(aggregate)] = aggregateKind(aggregate, schema);
  const columns = checkedColumns(answer, kinds, 1, schema.infinities !== false, where, fail);
  checkStates(answer, request.aggregate, 1, where);
  const digits = checkedDigits(answer.digits, columns, 0, fail, (as) =>
    kinds[as] === "number" ? true : `of "${as}", a ${kinds[as]}; digits are of number aggregates`,
  );
  return columns === answer.columns && digits === answer.digits
    ? answer
    : { ...answer, columns, digits };
}

/** Windows and totals carry the same typed columns, totals with a single row. */
function checkedColumns(
  answer: RowsWindow | TotalsAnswer,
  kinds: Readonly<Record<string, string>>,
  length: number,
  infinities: boolean,
  where: string,
  fail: (problem: string) => never,
  fields?: GridSchema["fields"],
) {
  let columns = answer.columns;
  if (!columns) fail("lacks columns");
  answerKeys(columns, kinds, `${where}.columns`, fields);
  if (answer.digits !== undefined) answerKeys(answer.digits, kinds, `${where}.digits`, fields);
  // Sources may send whole records. Keep only the requested projection.
  if (Object.keys(columns).some((name) => !Object.hasOwn(kinds, name)))
    columns = Object.fromEntries(
      Object.entries(columns).filter(([name]) => Object.hasOwn(kinds, name)),
    );
  for (const [field, fieldKind] of Object.entries(kinds)) {
    if (!Object.hasOwn(columns, field)) fail(`lacks "${field}"`);
    const column = columns[field]!;
    if (fieldKind === "category") {
      if (column && typeof column === "object" && !ArrayBuffer.isView(column))
        answerKeys(column, ["codes", "dictionary"], `${where}.columns["${field}"]`);
      if (
        column instanceof Float64Array ||
        !(column?.codes instanceof Int32Array) ||
        !Array.isArray(column.dictionary)
      )
        fail(`lacks category field "${field}"`);
      const { codes, dictionary } = column;
      if (codes.length !== length) fail(`has ${codes.length} values of "${field}"`);
      for (let i = 0; i < dictionary.length; i++)
        if (typeof dictionary[i] !== "string") fail(`has a label that is no string in "${field}"`);
      // A label twice would be two values to conditions, one to the eye.
      if (new Set(dictionary).size < dictionary.length) fail(`repeats a label in "${field}"`);
      for (const code of codes)
        if (code < -1 || code >= dictionary.length) fail(`has a bad code in "${field}"`);
    } else {
      if (!(column instanceof Float64Array)) fail(`lacks number field "${field}"`);
      if (column.length !== length) fail(`has ${column.length} values of "${field}"`);
      const finite = infinities ? column : finiteColumn(column);
      if (finite !== column) columns = { ...columns, [field]: finite };
    }
  }
  return columns;
}

/** Only named results with no single value can carry a several marker. */
function checkStates(
  answer: Pick<TotalsAnswer, "states" | "columns">,
  aggregates: readonly GridAggregate[],
  length: number,
  where: string,
) {
  const { states } = answer;
  if (states === undefined) return;
  const byName = Object.fromEntries(aggregates.map((one) => [aggregateAs(one), one]));
  answerKeys(states, byName, `${where}.states`);
  for (const [as, markers] of Object.entries(states)) {
    if (markers === undefined) continue;
    const path = () => `${where}.states["${as}"]`;
    const op = byName[as]!.op;
    if (op !== undefined)
      invalid(path, `"${as}" is a ${op}; only named aggregates can be several; remove it`);
    if (!Array.isArray(markers) || markers.length !== length)
      invalid(
        path,
        `${Array.isArray(markers) ? markers.length : "no"} markers for ${length} row${length === 1 ? "" : "s"}; give one per row`,
      );
    for (let i = 0; i < length; i++) {
      const state = markers[i];
      if (state === null) continue;
      const at = () => `${path()}[${i}]`;
      answerKeys(state, ["several"], at);
      if (state.several !== true) invalid(at, "invalid marker; give { several: true } or null");
      if (valueAt(answer, as, i) !== null)
        invalid(
          at,
          "a several marker beside a value; give NaN (or code -1) with { several: true }, or null",
        );
    }
  }
}

/**
 * Why two sibling groups of `field` (at rows `a` and `b` of their list)
 * cannot both be: they are keyed alike, a number key perhaps by digits
 * (`digits`, where given) that differ but whose double is one.
 */
export function sameKeys(
  field: string,
  key: string | number | null,
  a: number,
  b: number,
  [x, y]: readonly (string | null | undefined)[] = [],
): string {
  return `has two groups of "${field}" keyed ${JSON.stringify(key)}${x && y && x !== y ? `, of digits ${x} and ${y}` : ""}, at rows ${a} and ${b}`;
}

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/**
 * What is wrong with `digits` as the exact digits of `value`, or null
 * where nothing is: they are a plain decimal whose nearest double is the
 * value, or null where it is missing. Says it as what the answer has and
 * why, for a message to put where they are between.
 */
export function digitsProblem(digits: unknown, value: number): [what: string, why: string] | null {
  if (Number.isNaN(value))
    return digits === null
      ? null
      : [`digits ${JSON.stringify(digits)}`, ", where the value is missing"];
  if (typeof digits !== "string")
    return digits == null
      ? [`no digits for ${value}`, ", though the column has digits"]
      : ["digits that are no string", ""];
  if (!DECIMAL.test(digits))
    return [
      `digits "${digits}"`,
      ', which are no plain decimal (an optional "-", digits, and optionally "." and digits)',
    ];
  return Number(digits) === value
    ? null
    : [`digits "${digits}" for ${value}`, ", whose nearest double it is not"];
}

/**
 * An answer's digits as the grid reads them, checked against its columns
 * as it reads them (`columns`, after infinities): only of fields `allowed`
 * says `true` of. Throws through `fail` otherwise, naming the column and row
 * (rows counted from `first`).
 */
function checkedDigits(
  digits: ColumnDigits | undefined,
  columns: Readonly<Record<string, WindowColumn>>,
  first: number,
  fail: (problem: string) => never,
  allowed: (field: string) => true | string,
): ColumnDigits | undefined {
  if (digits === undefined) return digits;
  let kept: Record<string, readonly (string | null)[]> | undefined;
  for (const field of Object.keys(digits)) {
    if (digits[field] === undefined || !Object.hasOwn(columns, field)) continue;
    const fit = allowed(field);
    if (typeof fit === "string") fail(`has digits ${fit}`);
    const column = digits[field] as unknown;
    const values = columns[field] as Float64Array;
    if (!Array.isArray(column) || column.length !== values.length)
      fail(
        `has ${Array.isArray(column) ? column.length : "no"} digits of "${field}" for ${values.length} values`,
      );
    for (let row = 0; row < values.length; row++) {
      const problem = digitsProblem((column as unknown[])[row], values[row]!);
      if (problem) fail(`has ${problem[0]} in "${field}" at row ${first + row}${problem[1]}`);
    }
    kept ??= Object.create(null) as Record<string, readonly (string | null)[]>;
    kept[field] = column as readonly (string | null)[];
  }
  return kept;
}

/** A column with values that are not finite read as missing: itself where it has none, else a copy. */
function finiteColumn(column: Float64Array): Float64Array {
  for (let i = 0; i < column.length; i++) {
    const value = column[i]!;
    if (value === Number.POSITIVE_INFINITY || value === Number.NEGATIVE_INFINITY) {
      const copy = column.slice();
      for (let j = i; j < copy.length; j++) if (!Number.isFinite(copy[j]!)) copy[j] = Number.NaN;
      return copy;
    }
  }
  return column;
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

function samePath(a: GroupPath, b: GroupPath): boolean {
  return Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b);
}
