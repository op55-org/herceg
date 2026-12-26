// The checks a remote grid makes of a source's answers before it takes them:
// a window of rows or groups (`checkWindow`) and a snapshot's totals
// (`checkTotals`), which carry the same typed columns, digits, and markers.
// Pivots carry others, with checks of their own (pivot-source.ts); apart
// from what both share (source.ts), an app showing only a pivot loads these
// as it first exports.

import { groupId } from "../data/groups.ts";
import { decodeKey, groupLevels, holdsKey } from "./group-keys.ts";
import {
  aggregateAs,
  type GridAggregate,
  type GridSchema,
  type RowKey,
  resultKinds,
  show,
} from "./query.ts";
import {
  answerKeys,
  type ColumnDigits,
  checkPathKeys,
  digitsProblem,
  GridSourceError,
  type GroupPath,
  invalid,
  type RowsRequest,
  type RowsWindow,
  type TotalsAnswer,
  type TotalsRequest,
  valueAt,
  type WindowColumn,
} from "./source.ts";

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
 * record (by the schema's `key`, a string or safe integer) twice. `kinds` are the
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
  { key = null, infinities = true, fields }: Partial<GridSchema> = {},
): { readonly checked: RowsWindow; readonly keys: Map<RowKey, number> | null } {
  const fail = (problem: string) => {
    throw new GridSourceError("invalid-response", `The answer ${problem}`);
  };
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) fail("is not an object");
  if (answer.kind !== kind) fail(`is of ${show(answer.kind)}, not ${kind}`);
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
    fail(`has ${show(length)} rows for a limit of ${request.limit}`);
  if (total !== null && !(Number.isSafeInteger(total) && total >= 0))
    fail(`has a total of ${show(total)}`);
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
    if (!(Number.isSafeInteger(estimate) && estimate >= 0))
      fail(`has an estimate of ${show(estimate)}`);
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
  const digits = checkedDigits(answer.digits, columns, where, fail, (field) =>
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
  const kinds = resultKinds(request.aggregate, schema);
  const columns = checkedColumns(answer, kinds, 1, schema.infinities !== false, where, fail);
  checkStates(answer, request.aggregate, 1, where);
  const digits = checkedDigits(answer.digits, columns, where, fail, (as) =>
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
 * that differ (`digits`; the key's own where a group has none) but whose
 * double is one.
 */
export function sameKeys(
  field: string,
  key: string | number | null,
  a: number,
  b: number,
  digits: readonly [string | null | undefined, string | null | undefined],
): string {
  const [x, y] = digits.map((one) => one ?? String(key));
  return `has two groups of "${field}" keyed ${show(key)}${x === y ? "" : `, of digits ${x} and ${y}`}, at rows ${a} and ${b}`;
}

/**
 * An answer's digits as the grid reads them, checked against its columns
 * as it reads them (`columns`, after infinities): only of fields `allowed`
 * says `true` of. Throws otherwise, naming the column and the place in it.
 */
function checkedDigits(
  digits: ColumnDigits | undefined,
  columns: Readonly<Record<string, WindowColumn>>,
  where: string,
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
      const given = (column as unknown[])[row];
      const problem = given === null ? null : digitsProblem(given, values[row]!);
      if (problem) invalid(`${where}.digits["${field}"][${row}]`, problem);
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

/** Whether an answer's path is the one asked for, `path`; one with a value that is no key is not. */
function samePath(given: GroupPath, path: GroupPath): boolean {
  return (
    Array.isArray(given) &&
    given.length === path.length &&
    // Spread, so that a hole is read too: a value that is no key.
    [...path].every((value, i) => {
      const key = decodeKey(value);
      return key !== undefined && key === decodeKey(given[i]);
    })
  );
}
