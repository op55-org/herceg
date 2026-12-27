// What a source answers a pivot query with (`GridSource.pivot`): a window
// of its rows, one per combination of the keys down, each with a vector of
// aggregates per key of one block of the keys across, and what is the same
// in every window of a snapshot (every key across, how many rows there are,
// the grand total), so any window can be read on its own. Plain JSON, which a server
// behind HTTP can write as it is; the grid checks each answer
// (`checkPivotWindow`) and packs its results in reading order.

import type { GroupKey } from "../data/groups.ts";
import { missingValue } from "../fields/display.ts";
import { fits, groupLevels } from "./group-keys.ts";
import { compareKeys } from "./key-order.ts";
import { MAX_KEYS, pivotTotals } from "./pivot-query.ts";
import { aggregateAs, aggregateKind, type GridPivotQuery, type GridSchema, show } from "./query.ts";
import {
  answerKeys,
  checkPathKeys,
  digitsProblem,
  encodeGroupPath,
  type GridSeveral,
  GridSourceError,
  type GroupPath,
  invalid,
  readPath,
} from "./source.ts";

/**
 * A request for `limit` rows of a pivot from `offset`, with the cells of
 * one block of its keys across, from the snapshot named (null to start one,
 * which the grid releases once, as rows' requests' snapshots).
 * @experimental
 */
export interface PivotRequest {
  readonly query: GridPivotQuery;
  /** Counts the grid's queries; answers echo it. */
  readonly revision: number;
  readonly schemaVersion: string;
  readonly snapshot: string | null;
  readonly offset: number;
  readonly limit: number;
  /**
   * The block of keys across whose cells are asked for: up to `acrossLimit`
   * keys, as many as the schema's `acrossBlockSize`, from place
   * `acrossOffset` of the answer's `across`, a multiple of it.
   */
  readonly acrossOffset: number;
  readonly acrossLimit: number;
  /**
   * The block's keys, as the snapshot's answers list them in `across`. Null
   * in the request that starts a snapshot, which is always for the first
   * block: no answer has listed them yet.
   */
  readonly acrossKeys: GroupPath | null;
}

/**
 * An aggregate's result as JSON carries it: a finite number (a time's epoch
 * milliseconds), null where it has none, or an infinity spelled out.
 * @experimental
 */
export type PivotNumber = number | null | { readonly number: "+infinity" | "-infinity" };

/** A result in a pivot answer, including named results of any kind. @experimental */
export type PivotWindowValue = PivotNumber | string | GridSeveral;

/**
 * Results packed in reading order, a slot for each: a number, or a code
 * into `labels`; NaN where missing. The repeated totals have labels of
 * their own, so their codes do not depend on the page's rows.
 */
export interface Results {
  readonly values: Float64Array;
  labels?: string[];
  /** 1 where a result is several. */
  several?: Uint8Array;
  /** Results in a row: result `i` is in column `i % columns` of row `floor(i / columns)`. */
  readonly columns: number;
  /**
   * Exact digits: for each column that has any, a list by row, null where
   * a result has none. By column, since digits tend to come a column at a
   * time, and a count beside them needs none. Lists are filled, without
   * holes, so that `sameMeta` compares every place.
   */
  digits?: ((string | null)[] | undefined)[];
}

function allocate(rows: number, columns: number): Results {
  return { values: new Float64Array(rows * columns), columns };
}

/** The exact digits of the result at `index`: null, or undefined where its column has none. */
export function digitsAt({ digits, columns }: Results, index: number): string | null | undefined {
  return digits?.[index % columns]?.[Math.floor(index / columns)];
}

/** Keeps `text` as the digits of the result at `index`, in lists made as the first arrives. */
function keepDigits(into: Results, index: number, text: string) {
  const { columns, values } = into;
  const column = index % columns;
  into.digits ??= new Array(columns).fill(undefined);
  into.digits[column] ??= new Array<string | null>(values.length / columns).fill(null);
  into.digits[column]![(index - column) / columns] = text;
}

function keyDigits(key: string) {
  if (key === "keyDigits" || key === "digits" || key === "acrossDigits")
    return "pivot keys carry no digits; send keys that can share a double as category labels";
}

/**
 * Exact digits of a vector's results, aggregate by aggregate, as windows'
 * columns carry them (`ColumnDigits`): a plain decimal whose nearest double
 * is the result, or null where the source has none for it and the double
 * stands. Null for a missing or several result, a label, and a time.
 * @experimental
 */
export type PivotDigits = readonly (string | null)[];

/**
 * A row of a pivot: its key down (a value of each field of `by`, as group
 * paths carry them), its cells (for each key across of the block asked for,
 * the vector of the query's aggregates in order, or null where no row holds
 * the combination), and with `totals.columns` its totals over every key across,
 * those left out too. `cellDigits` and `rowTotalsDigits` hold exact digits
 * beside them: for each cell, and for the totals, a vector, or null where
 * none of its results has any.
 * @experimental
 */
export interface PivotRow {
  readonly key: GroupPath;
  readonly cells: readonly (readonly PivotWindowValue[] | null)[];
  readonly rowTotals?: readonly PivotWindowValue[];
  readonly cellDigits?: readonly (PivotDigits | null)[] | undefined;
  readonly rowTotalsDigits?: PivotDigits | null | undefined;
}

/**
 * An answer to a `PivotRequest`: its rows, and what every window of the
 * snapshot repeats. `total` counts the pivot's rows; `across` are all the
 * keys kept, in the query's order across, whichever of them were asked for,
 * `truncated` whether keys were left out past `maxKeys` (of `acrossCount` in
 * all, where the source knows). `acrossOffset` is the request's: the cells
 * and `columnTotals` are of the keys from that place, up to its
 * `acrossLimit`. With `totals.row`, `columnTotals` are each of those keys'
 * totals over every row; with both totals, `grandTotal` the totals of
 * every row.
 * @experimental
 */
export interface PivotWindow {
  readonly kind: "pivot";
  readonly revision: number;
  readonly snapshot: string;
  readonly offset: number;
  readonly length: number;
  readonly total: number;
  readonly across: GroupPath;
  readonly acrossCount?: number | undefined;
  readonly truncated: boolean;
  readonly acrossOffset: number;
  readonly rows: readonly PivotRow[];
  readonly columnTotals?: readonly (readonly PivotWindowValue[])[] | undefined;
  readonly grandTotal?: readonly PivotWindowValue[] | undefined;
  readonly columnTotalsDigits?: readonly (PivotDigits | null)[] | undefined;
  readonly grandTotalDigits?: PivotDigits | null | undefined;
}

/** What every window of a pivot's snapshot says alike, as the grid keeps it. */
export interface PivotMeta {
  readonly total: number;
  readonly across: GroupKey;
  readonly acrossCount: number | null;
  readonly truncated: boolean;
  readonly grandTotal: Results | null;
}

/** What every window of the same rows says alike: their keys down, and their totals over every key across. */
export interface PivotHeads {
  readonly keys: readonly GroupKey[];
  readonly rowTotals: Results | null;
}

/** A window's cells as the grid keeps them, packed: of its rows, under the keys of its block across. */
export interface PivotCells {
  readonly acrossOffset: number;
  /** The keys of the block: fewer than asked for in the last. */
  readonly acrossLength: number;
  /** Row by row, key across by key, aggregate by aggregate; NaN where missing or absent. */
  readonly results: Results;
  /** Row by row, key by key: 1 where some row holds the combination. */
  readonly present: Uint8Array;
}

/** A window as the grid reads it, in the parts it keeps apart. */
export interface PivotPage {
  readonly meta: PivotMeta;
  readonly heads: PivotHeads;
  readonly cells: PivotCells;
  /** The totals of the block's keys, aggregate by aggregate (NaN missing); null without `totals.row`. */
  readonly columnTotals: Results | null;
}

/** What a snapshot's other answers said that one must repeat: of every window, of its rows, and of its keys. */
export interface PivotSaid {
  readonly meta: PivotMeta;
  readonly heads?: PivotHeads | undefined;
  readonly columnTotals?: Results | null | undefined;
}

/** Keys across a request asks for, as the source declares (`GridSchema.acrossBlockSize`). */
export function acrossBlockSize({
  source,
  acrossBlockSize: size = 64,
}: Pick<GridSchema, "source" | "acrossBlockSize">): number {
  if (!(Number.isSafeInteger(size) && size > 0))
    throw new RangeError(
      `The schema of ${show(source)}, acrossBlockSize: expected a whole number, 1 or more; received ${show(size)}`,
    );
  return size;
}

/** The keys of a block across from place `acrossOffset` of `across`, as a request names them. */
export function acrossBlock(across: GroupKey, acrossOffset: number, acrossLimit: number) {
  return {
    acrossOffset,
    acrossLimit,
    acrossKeys: encodeGroupPath(across.slice(acrossOffset, acrossOffset + acrossLimit)),
  };
}

/** The first block across, as the request that starts a snapshot asks for it: its keys are not known yet. */
export function firstAcrossBlock(acrossLimit: number) {
  return { acrossOffset: 0, acrossLimit, acrossKeys: null };
}

const WINDOW_KEYS = [
  "kind",
  "revision",
  "snapshot",
  "offset",
  "length",
  "total",
  "across",
  "acrossCount",
  "truncated",
  "acrossOffset",
  "rows",
  "columnTotals",
  "grandTotal",
  "columnTotalsDigits",
  "grandTotalDigits",
];
const ROW_KEYS = ["key", "cells", "rowTotals", "cellDigits", "rowTotalsDigits"];

/**
 * Checks an answer against its request and the query's keys, and gives
 * what it says, packed: throws a `GridSourceError` ("invalid-response")
 * unless it is of the request's revision, snapshot, and places, has as many
 * rows as there are from its offset up to its limit, keys across that its
 * level keys, none twice, in order (labels in the source's own order where
 * its schema says `textOrder: "source"`), missing last, at most `maxKeys`
 * (all of them unless truncated), rows keyed as their levels key them and
 * none twice in the window, a cell for each key of the block asked for, a
 * vector of each aggregate's results per observed cell, counts whole and
 * not negative, digits that are their results' own, and the totals the
 * query asks for, no others. Of a source without infinities (`infinities:
 * false`), a number that is not finite reads as missing, keys too. `said`
 * is what the snapshot's other answers say, where one has come: of the
 * whole pivot, of these rows, and of these keys across, the same.
 */
export function checkPivotWindow(
  answer: PivotWindow,
  request: PivotRequest,
  schema: Pick<GridSchema, "fields" | "aggregates" | "textOrder" | "infinities">,
  said: PivotSaid | null = null,
): PivotPage {
  const kinds = schema.fields as Readonly<Record<string, string>>;
  const infinities = schema.infinities !== false;
  const ownOrder = schema.textOrder === "source";
  const fail = (problem: string): never => {
    throw new GridSourceError("invalid-response", `The pivot's answer ${problem}`);
  };
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) fail("is not an object");
  if (answer.kind !== "pivot") fail(`is of ${show(answer.kind)}, not a pivot`);
  answerKeys(answer, WINDOW_KEYS, "The pivot window", undefined, keyDigits);
  checkPathKeys(answer.across, "The pivot window.across");
  const { query } = request;
  const { pivot } = query;
  if (answer.revision !== request.revision) fail("answers another query");
  if (typeof answer.snapshot !== "string") fail("names no snapshot");
  if (request.snapshot !== null && answer.snapshot !== request.snapshot)
    fail("comes from another snapshot");
  const { acrossOffset, acrossLimit } = request;
  if (answer.offset !== request.offset || answer.acrossOffset !== acrossOffset)
    fail("is of another place; echo the request's offset and acrossOffset");
  const { total, length } = answer;
  if (!(Number.isSafeInteger(total) && total >= 0)) fail(`has a total of ${show(total)}`);
  if (length !== Math.min(request.limit, Math.max(0, total - request.offset)))
    fail(
      `has ${show(length)} rows from ${request.offset} of ${total}, with a limit of ${request.limit}`,
    );
  if (!Array.isArray(answer.rows) || answer.rows.length !== length)
    fail(`lists ${Array.isArray(answer.rows) ? answer.rows.length : "no"} rows for ${length}`);
  const levels = groupLevels([...pivot.by, pivot.across], query);
  const acrossLevel = levels.pop()!;
  const kindsOf = pivot.aggregate.map((one) => aggregateKind(one, schema));
  const width = kindsOf.length;
  const totals = pivotTotals(pivot);
  const order = pivot.acrossOrder ?? "ascending";
  const maxKeys = pivot.maxKeys ?? MAX_KEYS;
  // Keys across: as their level keys them, in order, none twice.
  let across: GroupKey = [];
  try {
    across = readPath(answer.across, infinities);
  } catch {
    fail("has keys across that are not keys");
  }
  if (across.length > maxKeys) fail(`has ${across.length} keys across, past ${maxKeys}`);
  const seen = new Set<string | number | null>();
  across.forEach((key, j) => {
    if (!fits(acrossLevel, kinds, key))
      fail(`has a key across ${show(key)}, which keys none of its level`);
    if (seen.has(key)) fail(`has the key across ${show(key)} of "${acrossLevel.field}" twice`);
    seen.add(key);
    // Labels come in the source's order where it has its own; missing last either way.
    const before = j > 0 ? across[j - 1]! : undefined;
    const labels = typeof before === "string" && typeof key === "string";
    if (before !== undefined && !(ownOrder && labels) && compareKeys(before, key, order) >= 0)
      fail(`has keys across out of ${order} order`);
  });
  if (typeof answer.truncated !== "boolean") fail("does not say whether keys were left out");
  const { truncated } = answer;
  if (truncated && across.length !== maxKeys)
    fail(`left keys out but has ${across.length} of ${maxKeys}`);
  const count = answer.acrossCount;
  if (count !== undefined) {
    if (!(Number.isSafeInteger(count) && count >= across.length))
      fail(`counts ${show(count)} keys across for ${across.length} kept`);
    if (truncated !== count > across.length)
      fail(`counts ${count} keys across but says ${truncated ? "some" : "none"} were left out`);
  }
  // Every row comes of a record, which has a key across, and every record of a row.
  if ((total === 0) !== (across.length === 0))
    fail(total === 0 ? "has keys across but no rows" : `has ${total} rows but no keys across`);
  // The keys of the block asked for, whose cells and totals the answer has.
  const keys = Math.max(0, Math.min(acrossLimit, across.length - acrossOffset));
  const block =
    keys === across.length
      ? `${keys} keys across`
      : `the ${keys} keys across asked for; send those from across[${acrossOffset}] on`;
  const dictionaries = new Map<Results, Map<string, number>>();
  const labelCode = (into: Results, label: string) => {
    let codes = dictionaries.get(into);
    if (!codes) {
      codes = new Map();
      dictionaries.set(into, codes);
      into.labels = [];
    }
    let code = codes.get(label);
    if (code === undefined) {
      code = codes.size;
      codes.set(label, code);
      into.labels!.push(label);
    }
    return code;
  };
  const place = (row: number, key: number) =>
    row < 0
      ? key < 0
        ? "the grand totals"
        : `the totals of key ${acrossOffset + key}`
      : key < 0
        ? `the totals of row ${row}`
        : `row ${row}.cells[${key}]`;
  const location = (a: number, row: number, key: number) =>
    `The pivot's result "${aggregateAs(pivot.aggregate[a]!)}" in ${place(row, key)}`;
  const result = (
    value: PivotWindowValue,
    into: Results,
    index: number,
    a: number,
    row: number,
    key: number,
  ): number => {
    const { op, field } = pivot.aggregate[a]!;
    const count = op === "count";
    const kind = kindsOf[a]!;
    if (value === null && !count) return Number.NaN;
    if (typeof value === "number" && Number.isFinite(value) && kind !== "category") {
      if (count && !(Number.isSafeInteger(value) && value >= 0))
        invalid(location(a, row, key), `a count of ${value}; give a nonnegative safe integer`);
      // A key, a row, and a cell are there because some record has them.
      if (count && value === 0 && field === undefined && total > 0)
        invalid(
          location(a, row, key),
          "a count of 0 records; give their count, or null for a cell no record has",
        );
      if (kind === "time" && missingValue(kind, value)) return Number.NaN;
      return value === 0 ? 0 : value;
    }
    if (typeof value === "string" && kind === "category") return labelCode(into, value);
    if (value !== null && typeof value === "object") {
      if (Array.isArray(value)) invalid(location(a, row, key), "is not an object");
      const several = "several" in value && value.several !== undefined;
      const tag = "number" in value ? value.number : undefined;
      // A valid marker has one key. Keep the diagnostic path off this loop.
      for (const name in value) {
        if (name === (several ? "several" : "number")) continue;
        answerKeys(
          value,
          several ? ["several"] : tag !== undefined ? ["number"] : ["number", "several"],
          location(a, row, key),
        );
        break;
      }
      if (several) {
        if (op !== undefined)
          invalid(
            location(a, row, key),
            `only a named aggregate may be several; give a ${op} result`,
          );
        if (value.several !== true)
          invalid(
            location(a, row, key),
            `invalid marker ${show(value)}; give { several: true }, a value of the declared kind, or null for missing`,
          );
        into.several ??= new Uint8Array(into.values.length);
        into.several[index] = 1;
        return Number.NaN;
      }
      if (kind !== "category" && !count && (tag === "+infinity" || tag === "-infinity"))
        return !infinities || kind === "time"
          ? Number.NaN
          : tag === "+infinity"
            ? Number.POSITIVE_INFINITY
            : Number.NEGATIVE_INFINITY;
    }
    const expected = count
      ? "a nonnegative safe integer"
      : kind === "category"
        ? "a label, null, or { several: true }"
        : `${kind === "time" ? "epoch milliseconds" : "a number"}, null, { number: "+infinity" } or { number: "-infinity" }${op === undefined ? ", or { several: true }" : ""}`;
    return invalid(location(a, row, key), `received ${show(value)}; give ${expected}`);
  };
  /** A list of digits given beside `size` results or keys, its entries checked as they are read. */
  const listed = (given: unknown, size: number, of: string, where: () => string) => {
    if (!Array.isArray(given) || given.length !== size)
      invalid(
        where,
        `${Array.isArray(given) ? given.length : "no list"} for ${size} ${of}; give one for each, null where there are none`,
      );
    return given as readonly unknown[];
  };
  const digitsPath = (row: number, key: number) => () =>
    row < 0
      ? `The pivot's ${key < 0 ? "grandTotalDigits" : `columnTotalsDigits[${key}]`}`
      : `The pivot's row ${row}.${key < 0 ? "rowTotalsDigits" : `cellDigits[${key}]`}`;
  /**
   * Packs a vector of results and its digits (null for none of them),
   * checking each with the place it is in.
   */
  const vector = (
    values: unknown,
    digits: unknown,
    into: Results,
    start: number,
    row: number,
    key: number,
  ) => {
    if (!Array.isArray(values) || values.length !== width)
      fail(
        `has ${Array.isArray(values) ? values.length : "no"} results in ${place(row, key)} for ${width} aggregates`,
      );
    // Most answers have none: they cost each vector this test alone.
    const exact =
      digits === null ? null : listed(digits, width, "aggregates", digitsPath(row, key));
    for (let a = 0; a < width; a++) {
      const value = result((values as PivotWindowValue[])[a]!, into, start + a, a, row, key);
      into.values[start + a] = value;
      if (exact === null) continue;
      const text = exact[a];
      if (text === null) continue;
      if (kindsOf[a] !== "number" && text !== undefined)
        invalid(
          location(a, row, key),
          `has digits, but is a ${kindsOf[a]}; only numbers have them`,
        );
      const problem = digitsProblem(text, value);
      if (problem) invalid(location(a, row, key), problem);
      keepDigits(into, start + a, text as string);
    }
  };
  const present = new Uint8Array(length * keys);
  const results = allocate(length, keys * width);
  results.values.fill(Number.NaN);
  const rowTotals = totals.columns ? allocate(length, width) : null;
  const rowKeys: GroupKey[] = [];
  const ids = new Set<string>();
  for (let r = 0; r < length; r++) {
    const row = answer.rows[r]!;
    const index = request.offset + r;
    answerKeys(row, ROW_KEYS, () => `The pivot's row ${index}`, undefined, keyDigits);
    checkPathKeys(row.key, () => `The pivot's row ${index}.key`);
    let key: GroupKey = [];
    try {
      key = readPath(row.key, infinities);
    } catch {
      fail(`has row ${index} keyed by no key`);
    }
    if (key.length !== levels.length)
      fail(`has row ${index} keyed by ${key.length} values for ${levels.length}`);
    key.forEach((value, k) => {
      if (!fits(levels[k]!, kinds, value))
        fail(`has row ${index} keyed ${show(value)}, which keys none of "${levels[k]!.field}"`);
    });
    const id = JSON.stringify(key, (_, value) =>
      typeof value === "number" && !Number.isFinite(value) ? String(value) : value,
    );
    if (ids.has(id))
      fail(`has the row ${id} of ${levels.map(({ field }) => `"${field}"`).join(", ")} twice`);
    ids.add(id);
    rowKeys.push(key);
    if (!Array.isArray(row.cells) || row.cells.length !== keys)
      fail(
        `has ${Array.isArray(row.cells) ? row.cells.length : "no"} cells in row ${index} for ${block}`,
      );
    // A property left out says there are none; a list given says so entry by entry.
    const digits =
      row.cellDigits === undefined
        ? null
        : listed(row.cellDigits, keys, "keys across", () => `The pivot's row ${index}.cellDigits`);
    let held = false;
    for (let j = 0; j < keys; j++) {
      const cell = row.cells[j];
      const exact = digits === null ? null : digits[j];
      if (cell === null) {
        if (exact !== null)
          invalid(
            digitsPath(index, j),
            `${exact === undefined ? "nothing" : "digits"} where no record has the combination; send null`,
          );
        continue;
      }
      held = true;
      present[r * keys + j] = 1;
      vector(cell, exact, results, (r * keys + j) * width, index, j);
    }
    // A row's records are under some key, which is here unless keys were left out or are in another block.
    if (!held && !truncated && keys === across.length)
      fail(`has row ${index} with no cell, though no keys across were left out`);
    if (totals.columns)
      vector(row.rowTotals, row.rowTotalsDigits ?? null, rowTotals!, r * width, index, -1);
    else if (row.rowTotals !== undefined || row.rowTotalsDigits !== undefined)
      fail(`has totals of row ${index}, which the query did not ask for`);
  }
  let columnTotals: Results | null = null;
  if (totals.row) {
    if (!Array.isArray(answer.columnTotals) || answer.columnTotals.length !== keys)
      fail(
        `has ${Array.isArray(answer.columnTotals) ? answer.columnTotals.length : "no"} columnTotals for ${block}`,
      );
    const digits =
      answer.columnTotalsDigits === undefined
        ? null
        : listed(
            answer.columnTotalsDigits,
            keys,
            "keys across",
            () => "The pivot's columnTotalsDigits",
          );
    columnTotals = allocate(keys * width, 1);
    for (let j = 0; j < keys; j++) {
      const exact = digits === null ? null : digits[j];
      vector(answer.columnTotals![j], exact, columnTotals, j * width, -1, j);
    }
  } else if (answer.columnTotals !== undefined || answer.columnTotalsDigits !== undefined)
    fail("has totals of the keys across, which the query did not ask for");
  let grandTotal: Results | null = null;
  if (totals.row && totals.columns) {
    grandTotal = allocate(width, 1);
    vector(answer.grandTotal, answer.grandTotalDigits ?? null, grandTotal, 0, -1, -1);
  } else if (answer.grandTotal !== undefined || answer.grandTotalDigits !== undefined)
    fail("has grand totals, which the query did not ask for");
  const meta: PivotMeta = { total, across, acrossCount: count ?? null, truncated, grandTotal };
  const heads: PivotHeads = { keys: rowKeys, rowTotals };
  if (said) {
    const differs = !sameMeta(said.meta, meta)
      ? "keys across, totals (or digits of them), or rows"
      : said.heads && !sameHeads(said.heads, heads)
        ? `rows from ${request.offset} (their order, keys, or totals)`
        : said.columnTotals && !sameResults(said.columnTotals, columnTotals)
          ? `totals of the keys across from ${acrossOffset}`
          : null;
    if (differs) fail(`says other ${differs} than the snapshot's other answers`);
  }
  return {
    meta,
    heads,
    cells: { acrossOffset, acrossLength: keys, results, present },
    columnTotals,
  };
}

const same = (
  x: ArrayLike<unknown> | null | undefined,
  y: ArrayLike<unknown> | null | undefined,
): boolean =>
  x === y ||
  (x != null &&
    y != null &&
    x.length === y.length &&
    Array.prototype.every.call(x, (value: unknown, i: number) => Object.is(value, y[i])));

/** Whether two lists of results are the same, their digits too: two decimals may have one nearest double. */
function sameResults(x: Results | null, y: Results | null): boolean {
  if (x === null || y === null) return x === y;
  if (!same(x.values, y.values) || !same(x.labels, y.labels) || !same(x.several, y.several))
    return false;
  for (let c = 0; c < x.columns; c++) if (!same(x.digits?.[c], y.digits?.[c])) return false;
  return true;
}

/** Whether two answers of a snapshot say the same of it. */
export function sameMeta(a: PivotMeta, b: PivotMeta): boolean {
  return (
    a.total === b.total &&
    a.truncated === b.truncated &&
    a.acrossCount === b.acrossCount &&
    same(a.across, b.across) &&
    sameResults(a.grandTotal, b.grandTotal)
  );
}

/** Whether two answers of a snapshot say the same of the same rows. */
function sameHeads(a: PivotHeads, b: PivotHeads): boolean {
  return same(a.keys.flat(), b.keys.flat()) && sameResults(a.rowTotals, b.rowTotals);
}
