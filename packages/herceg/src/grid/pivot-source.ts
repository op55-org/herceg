// What a source answers a pivot query with (`GridSource.pivot`): a window
// of its rows, one per combination of the keys down, each with a vector of
// aggregates per key across, and what is the same in every window of a
// snapshot (the keys across, how many rows there are, the totals), so any
// window can be read first and on its own. Plain JSON, which a server
// behind HTTP can write as it is; the grid checks each answer
// (`checkPivotWindow`) and keeps it packed in typed arrays.

import type { GroupKey } from "../data/groups.ts";
import { type GroupLevel, groupLevels, holdsKey } from "./group-keys.ts";
import { MAX_KEYS, pivotTotals } from "./pivot-query.ts";
import { aggregateAs, aggregateKind, type GridPivotQuery, type GridSchema } from "./query.ts";
import { decodeGroupPath, digitsProblem, GridSourceError, type GroupPath } from "./source.ts";

/**
 * A request for `limit` rows of a pivot from `offset`, from the snapshot
 * named (null to start one, which the grid releases once, as rows'
 * requests' snapshots).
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
}

/**
 * An aggregate's result as JSON carries it: a finite number (a time's epoch
 * milliseconds), null where it has none, or an infinity spelled out.
 * @experimental
 */
export type PivotNumber = number | null | { readonly number: "+infinity" | "-infinity" };

/**
 * Exact digits of a vector's results, aggregate by aggregate, as windows'
 * columns carry them (`ColumnDigits`): a plain decimal whose nearest double
 * is the result, null where it is missing or the aggregate has none.
 * @experimental
 */
export type PivotDigits = readonly (string | null)[];

/**
 * A row of a pivot: its key down (a value of each field of `by`, as group
 * paths carry them), its cells (for each key across, the vector of the
 * query's aggregates in order, or null where no row holds the
 * combination), and with `totals.columns` its totals over every key across,
 * those left out too. `cellDigits` and `rowTotalsDigits` hold exact digits
 * beside them, a vector (or null) per cell: an aggregate has digits for
 * every result of the answer or for none.
 * @experimental
 */
export interface PivotRow {
  readonly key: GroupPath;
  readonly cells: readonly (readonly PivotNumber[] | null)[];
  readonly rowTotals?: readonly PivotNumber[];
  readonly cellDigits?: readonly (PivotDigits | null)[] | undefined;
  readonly rowTotalsDigits?: PivotDigits | undefined;
}

/**
 * An answer to a `PivotRequest`: its rows, and what every window of the
 * snapshot repeats. `total` counts the pivot's rows; `across` are the keys
 * kept, in the query's order across, `truncated` whether keys were left
 * out (of `acrossCount` in all, where the source knows). With
 * `totals.row`, `columnTotals` are each kept key's totals over every row;
 * with both totals, `grandTotal` the totals of every row.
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
  readonly rows: readonly PivotRow[];
  readonly columnTotals?: readonly (readonly PivotNumber[])[] | undefined;
  readonly grandTotal?: readonly PivotNumber[] | undefined;
  readonly columnTotalsDigits?: readonly (PivotDigits | null)[] | undefined;
  readonly grandTotalDigits?: PivotDigits | undefined;
}

/** What every window of a pivot's snapshot says alike, as the grid keeps it. */
export interface PivotMeta {
  readonly total: number;
  readonly across: GroupKey;
  readonly acrossCount: number | null;
  readonly truncated: boolean;
  /** Each kept key's totals, aggregate by aggregate (NaN missing); null without `totals.row`. */
  readonly columnTotals: Float64Array | null;
  readonly grandTotal: Float64Array | null;
  /** Exact digits beside the totals, packed as they are; null where the answer has none. */
  readonly columnTotalsDigits: readonly (string | null)[] | null;
  readonly grandTotalDigits: readonly (string | null)[] | null;
}

/** A window's rows as the grid keeps them, packed. */
export interface PivotPage {
  readonly offset: number;
  readonly length: number;
  readonly keys: readonly GroupKey[];
  /** Row by row, key across by key, aggregate by aggregate; NaN where missing or absent. */
  readonly cells: Float64Array;
  /** Row by row, key by key: 1 where some row holds the combination. */
  readonly present: Uint8Array;
  readonly rowTotals: Float64Array | null;
  /** Exact digits beside the cells and row totals, packed as they are; null where the answer has none. */
  readonly digits: readonly (string | null)[] | null;
  readonly rowTotalsDigits: readonly (string | null)[] | null;
}

/**
 * Checks an answer against its request and the query's keys, and gives
 * what it says, packed: throws a `GridSourceError` ("invalid-response")
 * unless it is of the request's revision, snapshot, and place, has as many
 * rows as there are from its offset up to its limit, keys across that its
 * level keys, none twice, in order (labels in the source's own order where
 * its schema says `textOrder: "source"`), missing last, at most `maxKeys`
 * (all of them unless truncated), rows keyed as their levels key them and
 * none twice in the window, a vector of each aggregate's results per
 * observed cell, counts whole and not negative, and the totals the query
 * asks for, no others. Of a source without infinities (`infinities:
 * false`), a number that is not finite reads as missing, keys too.
 */
export function checkPivotWindow(
  answer: PivotWindow,
  request: PivotRequest,
  schema: Pick<GridSchema, "fields" | "aggregates" | "textOrder" | "infinities">,
): { meta: PivotMeta; page: PivotPage } {
  const kinds = schema.fields as Readonly<Record<string, string>>;
  const infinities = schema.infinities !== false;
  const ownOrder = schema.textOrder === "source";
  const fail = (problem: string): never => {
    throw new GridSourceError("invalid-response", `The pivot's answer ${problem}`);
  };
  if (typeof answer !== "object" || answer === null) fail("is not an object");
  const { query } = request;
  const { pivot } = query;
  if (answer.kind !== "pivot") fail(`is of ${String(answer.kind)}, not a pivot`);
  if (answer.revision !== request.revision) fail("answers another query");
  if (typeof answer.snapshot !== "string") fail("names no snapshot");
  if (request.snapshot !== null && answer.snapshot !== request.snapshot)
    fail("comes from another snapshot");
  if (answer.offset !== request.offset) fail("is of another place");
  const { total, length } = answer;
  if (!(Number.isSafeInteger(total) && total >= 0)) fail(`has a total of ${total}`);
  if (length !== Math.min(request.limit, Math.max(0, total - request.offset)))
    fail(`has ${length} rows from ${request.offset} of ${total}, with a limit of ${request.limit}`);
  if (!Array.isArray(answer.rows) || answer.rows.length !== length)
    fail(`lists ${Array.isArray(answer.rows) ? answer.rows.length : "no"} rows for ${length}`);
  const levels = groupLevels([...pivot.by, pivot.across], query);
  const acrossLevel = levels.pop()!;
  const counts = pivot.aggregate.map(({ op }) => op === "count");
  const width = counts.length;
  const totals = pivotTotals(pivot);
  const order = pivot.acrossOrder ?? "ascending";
  const maxKeys = pivot.maxKeys ?? MAX_KEYS;
  // Keys across: as their level keys them, in order, none twice.
  let across: GroupKey = [];
  try {
    across = finite(decodeGroupPath(answer.across), infinities);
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
      fail(`counts ${count} keys across for ${across.length} kept`);
    if (truncated !== count > across.length)
      fail(`counts ${count} keys across but says ${truncated ? "some" : "none"} were left out`);
  }
  const keys = across.length;
  // Every row comes of a record, which has a key across, and every record of a row.
  if ((total === 0) !== (keys === 0))
    fail(total === 0 ? "has keys across but no rows" : `has ${total} rows but no keys across`);
  const number = (value: PivotNumber, count: boolean, at: string): number => {
    if (value === null) {
      if (count) fail(`has a count missing in ${at}`);
      return Number.NaN;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      if (count && !(Number.isSafeInteger(value) && value >= 0))
        fail(`has a count of ${value} in ${at}`);
      return value === 0 ? 0 : value;
    }
    const tag = (value as { number?: unknown } | null)?.number;
    if (!count && (tag === "+infinity" || tag === "-infinity") && Object.keys(value).length === 1)
      return !infinities
        ? Number.NaN
        : tag === "+infinity"
          ? Number.POSITIVE_INFINITY
          : Number.NEGATIVE_INFINITY;
    return fail(`has ${show(value)} for a result in ${at}`);
  };
  const vector = (values: unknown, into: Float64Array, start: number, at: string) => {
    if (!Array.isArray(values) || values.length !== width)
      fail(
        `has ${Array.isArray(values) ? values.length : "no"} results in ${at} for ${width} aggregates`,
      );
    for (let a = 0; a < width; a++)
      into[start + a] = number((values as PivotNumber[])[a]!, counts[a]!, at);
  };
  const present = new Uint8Array(length * keys);
  const cells = new Float64Array(length * keys * width).fill(Number.NaN);
  const rowTotals = totals.columns ? new Float64Array(length * width) : null;
  const rowKeys: GroupKey[] = [];
  const ids = new Set<string>();
  for (let r = 0; r < length; r++) {
    const row = answer.rows[r]!;
    const at = `row ${request.offset + r}`;
    if (typeof row !== "object" || row === null) fail(`has ${at} that is not an object`);
    let key: GroupKey = [];
    try {
      key = finite(decodeGroupPath(row.key), infinities);
    } catch {
      fail(`has ${at} keyed by no key`);
    }
    if (key.length !== levels.length)
      fail(`has ${at} keyed by ${key.length} values for ${levels.length}`);
    key.forEach((value, k) => {
      if (!fits(levels[k]!, kinds, value))
        fail(`has ${at} keyed ${show(value)}, which keys none of "${levels[k]!.field}"`);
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
        `has ${Array.isArray(row.cells) ? row.cells.length : "no"} cells in ${at} for ${keys} keys across`,
      );
    let held = false;
    for (let j = 0; j < keys; j++) {
      const cell = row.cells[j];
      if (cell === null) continue;
      held = true;
      present[r * keys + j] = 1;
      vector(cell, cells, (r * keys + j) * width, at);
    }
    // A row's records are under some key, which is kept unless keys were left out.
    if (!held && !truncated) fail(`has ${at} with no cell, though no keys across were left out`);
    if (totals.columns) vector(row.rowTotals, rowTotals!, r * width, `the totals of ${at}`);
    else if (row.rowTotals !== undefined)
      fail(`has totals of ${at}, which the query did not ask for`);
  }
  let columnTotals: Float64Array | null = null;
  if (totals.row) {
    if (!Array.isArray(answer.columnTotals) || answer.columnTotals.length !== keys)
      fail("lacks each key's totals across");
    columnTotals = new Float64Array(keys * width);
    for (let j = 0; j < keys; j++)
      vector(answer.columnTotals![j], columnTotals, j * width, `the totals of key ${j}`);
  } else if (answer.columnTotals !== undefined)
    fail("has totals of the keys across, which the query did not ask for");
  let grandTotal: Float64Array | null = null;
  if (totals.row && totals.columns) {
    grandTotal = new Float64Array(width);
    vector(answer.grandTotal, grandTotal, 0, "the grand totals");
  } else if (answer.grandTotal !== undefined)
    fail("has grand totals, which the query did not ask for");
  // Digits: a vector beside each of the answer's vectors, aggregate by
  // aggregate of every result or of none, and of number aggregates only.
  // An answer without any costs nothing more.
  let digits: (string | null)[] | null = null;
  let rowTotalsDigits: (string | null)[] | null = null;
  let columnTotalsDigits: (string | null)[] | null = null;
  let grandTotalDigits: (string | null)[] | null = null;
  if (
    answer.columnTotalsDigits !== undefined ||
    answer.grandTotalDigits !== undefined ||
    answer.rows.some((row) => row.cellDigits !== undefined || row.rowTotalsDigits !== undefined)
  ) {
    const names = pivot.aggregate.map(aggregateAs);
    // A place's row (from 0; -1 for the totals of keys across) and key
    // across (-1 for a row's totals), named only in messages.
    const places: {
      given: unknown;
      values: Float64Array;
      start: number;
      row: number;
      key: number;
    }[] = [];
    const name = ({ row, key }: { row: number; key: number }) => {
      const at = `row ${request.offset + row}`;
      if (row < 0) return key < 0 ? "the grand totals" : `the totals of key ${key}`;
      return key < 0 ? `the totals of ${at}` : `${at} under ${show(across[key])}`;
    };
    const list = (given: unknown, size: number, what: () => string) => {
      if (given !== undefined && !(Array.isArray(given) && given.length === size))
        fail(`has ${Array.isArray(given) ? given.length : "no"} digits ${what()} for ${size}`);
      return given as readonly unknown[] | undefined;
    };
    for (let r = 0; r < length; r++) {
      const row = answer.rows[r]!;
      const given = list(row.cellDigits, keys, () => `of cells in row ${request.offset + r}`);
      for (let j = 0; j < keys; j++) {
        const one = given?.[j] ?? null;
        if (present[r * keys + j])
          places.push({ given: one, values: cells, start: (r * keys + j) * width, row: r, key: j });
        else if (one !== null)
          fail(`has digits in ${name({ row: r, key: j })}, which no row holds`);
      }
      if (rowTotals)
        places.push({
          given: row.rowTotalsDigits ?? null,
          values: rowTotals,
          start: r * width,
          row: r,
          key: -1,
        });
      else if (row.rowTotalsDigits !== undefined)
        fail(`has digits of ${name({ row: r, key: -1 })}, which it has not`);
    }
    const given = list(answer.columnTotalsDigits, keys, () => "of the keys' totals");
    if (given && !columnTotals) fail("has digits of totals of the keys across, which it has not");
    for (let j = 0; j < keys && columnTotals; j++)
      places.push({
        given: given?.[j] ?? null,
        values: columnTotals,
        start: j * width,
        row: -1,
        key: j,
      });
    if (grandTotal)
      places.push({
        given: answer.grandTotalDigits ?? null,
        values: grandTotal,
        start: 0,
        row: -1,
        key: -1,
      });
    else if (answer.grandTotalDigits !== undefined)
      fail("has digits of grand totals, which it has not");
    const exact = new Uint8Array(width);
    for (const place of places) {
      if (place.given === null) continue;
      list(place.given, width, () => `in ${name(place)}, aggregates`);
      (place.given as unknown[]).forEach((one, a) => {
        if (typeof one === "string") exact[a] = 1;
        else if (one !== null)
          fail(`has digits that are no string in "${names[a]}" of ${name(place)}`);
      });
    }
    if (exact.includes(1)) {
      exact.forEach((has, a) => {
        if (has && aggregateKind(pivot.aggregate[a]!, schema as GridSchema) !== "number")
          fail(`has digits of "${names[a]}", a time; digits are of number aggregates`);
      });
      const packed = new Map<Float64Array, (string | null)[]>();
      for (const array of [cells, rowTotals, columnTotals, grandTotal])
        if (array) packed.set(array, new Array<string | null>(array.length).fill(null));
      for (const place of places)
        for (let a = 0; a < width; a++) {
          if (!exact[a]) continue;
          const one = (place.given as readonly (string | null)[] | null)?.[a] ?? null;
          const problem = digitsProblem(one, place.values[place.start + a]!);
          if (problem) fail(`has ${problem[0]} in "${names[a]}" of ${name(place)}${problem[1]}`);
          packed.get(place.values)![place.start + a] = one;
        }
      // The totals repeat in every window: digits that are all missing (the
      // totals' results missing where this page's cells have digits) are none,
      // as a page whose cells have none says.
      const some = (array: (string | null)[]) => (array.some((one) => one !== null) ? array : null);
      digits = packed.get(cells)!;
      rowTotalsDigits = rowTotals && packed.get(rowTotals)!;
      columnTotalsDigits = columnTotals && some(packed.get(columnTotals)!);
      grandTotalDigits = grandTotal && some(packed.get(grandTotal)!);
    }
  }
  return {
    meta: {
      total,
      across,
      acrossCount: count ?? null,
      truncated,
      columnTotals,
      grandTotal,
      columnTotalsDigits,
      grandTotalDigits,
    },
    page: {
      offset: request.offset,
      length,
      keys: rowKeys,
      cells,
      present,
      rowTotals,
      digits,
      rowTotalsDigits,
    },
  };
}

/** Whether two answers of a snapshot say the same of it. */
export function sameMeta(a: PivotMeta, b: PivotMeta): boolean {
  const same = <T>(x: ArrayLike<T> | null, y: ArrayLike<T> | null) =>
    x === y ||
    (x !== null &&
      y !== null &&
      x.length === y.length &&
      Array.prototype.every.call(x, (value: T, i: number) => Object.is(value, y[i])));
  return (
    a.total === b.total &&
    a.truncated === b.truncated &&
    a.acrossCount === b.acrossCount &&
    a.across.length === b.across.length &&
    a.across.every((key, j) => Object.is(key, b.across[j])) &&
    same(a.columnTotals, b.columnTotals) &&
    same(a.grandTotal, b.grandTotal) &&
    // Digits too: two decimals may have one nearest double.
    same(a.columnTotalsDigits, b.columnTotalsDigits) &&
    same(a.grandTotalDigits, b.grandTotalDigits)
  );
}

/**
 * Keys in the order of `order`: numbers (times, infinities) by value,
 * labels by UTF-16 code units, missing last either way.
 */
export function compareKeys(
  a: string | number | null,
  b: string | number | null,
  order: "ascending" | "descending" = "ascending",
): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const sign = order === "descending" ? -1 : 1;
  return a < b ? -sign : a > b ? sign : 0;
}

/** Whether `key` can key a group of `level`: missing, a value of its field's kind, a bucket's or bin's start. */
function fits(
  level: GroupLevel,
  kinds: Readonly<Record<string, string>>,
  key: string | number | null,
): boolean {
  if (key === null) return true;
  if (level.kind !== "values") return typeof key === "number" && holdsKey(level, key);
  return typeof key === (kinds[level.field] === "category" ? "string" : "number");
}

/** A key with values that are not finite read as missing, of a source without infinities. */
function finite(key: GroupKey, infinities: boolean): GroupKey {
  return infinities
    ? key
    : key.map((value) => (typeof value === "number" && !Number.isFinite(value) ? null : value));
}

function show(value: unknown): string {
  return typeof value === "number" && !Number.isFinite(value)
    ? String(value)
    : (JSON.stringify(value) ?? String(value));
}
