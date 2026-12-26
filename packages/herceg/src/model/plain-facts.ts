// The facts of dense rows of numbers on linear axes: how many a mark
// represents, their extremes, and the last.

import { Table, writesOf } from "../data/table.ts";
import type { Series } from "../marks/series.ts";
import type { SeriesFacts } from "./omissions.ts";

type PlainFacts = SeriesFacts & { noPosition: number };

/** Facts of series' rows scanned for a domain, and how many writes their table had taken then. */
const scanned = new WeakMap<Series, { facts: PlainFacts | undefined; writes: number }>();

/**
 * The facts of all of `series`' rows, whole sorted columns of `table`,
 * kept for the description and the omission report (`scannedFacts`).
 * Undefined where a position or a value is infinite, and for a table of
 * another copy of Herceg, whose writes this one cannot count.
 */
export function scanFacts(series: Series, table: Table): PlainFacts | undefined {
  const { x, length } = series;
  if (!(table instanceof Table)) return;
  if (!Number.isFinite(x[0]) || !Number.isFinite(x[length - 1])) return;
  const writes = writesOf(table);
  let known = scanned.get(series);
  if (known?.writes !== writes) {
    known = { facts: plainFacts(series, x, true), writes };
    scanned.set(series, known);
  }
  return known.facts;
}

/** What `scanFacts` read of `series`, unless `table` took a write since. */
export function scannedFacts(series: Series, table: Table | undefined): PlainFacts | undefined {
  const known = scanned.get(series);
  return known && table && known.writes === writesOf(table) ? known.facts : undefined;
}

/** Rows `readPlain` reads in one call (see `plainFacts`). */
const BLOCK = 4096;

/**
 * The facts of rows of numbers on linear axes, the dense case, and how
 * many have no position (`finite`: none can); undefined where a value is
 * infinite, which the general reading counts. Read in blocks, since one
 * call looping over a million rows runs in code V8 optimizes in the middle
 * of the loop and throws away on leaving it, every time; and the last
 * found from the end, rather than every row writing it.
 */
export function plainFacts(
  s: Series,
  positions: ArrayLike<number>,
  finite: boolean,
): PlainFacts | undefined {
  const { values, rows, length } = s;
  const read = {
    count: 0,
    min: Infinity,
    max: -Infinity,
    last: Number.NaN,
    lastRow: -1,
    noPosition: 0,
  };
  for (let from = 0; from < length; from += BLOCK)
    readPlain(
      read,
      values,
      finite ? undefined : positions,
      rows,
      from,
      Math.min(length, from + BLOCK),
    );
  // The extremes take an infinity only where a value is one.
  if (read.min === -Infinity || read.max === Infinity) return undefined;
  for (let k = length - 1; k >= 0 && read.lastRow < 0; k--) {
    const row = rows === undefined ? k : rows[k]!;
    if (Number.isFinite(values[row]!) && Number.isFinite(positions[row]!))
      [read.last, read.lastRow] = [values[row]!, row];
  }
  return read;
}

/**
 * Reads rows `from` to `to` into `read`: their values' extremes, how many
 * have a value and (with `positions`) a position, and how many have none.
 */
function readPlain(
  read: { count: number; min: number; max: number; noPosition: number },
  values: ArrayLike<number>,
  positions: ArrayLike<number> | undefined,
  rows: Uint32Array | undefined,
  from: number,
  to: number,
): void {
  // Each row counts until found without a value (NaN) or a position.
  let count = read.count + to - from;
  let min = read.min;
  let max = read.max;
  let noPosition = read.noPosition;
  // Separate loops, so that rows of positions known finite test their
  // values alone, and a whole column reads them in place: JavaScriptCore
  // and SpiderMonkey would test `rows` at every row. A value takes two
  // comparisons, as in `scanExtent`: the extremes take infinities too
  // (`plainFacts` leaves those columns to the general reading), and only
  // a value past the greatest, or NaN (`!(v <= max)`), is tested again.
  // Testing every value for a count (`v - v === 0`) cost JavaScriptCore
  // half again as much as the extremes alone, and so did this rare test
  // written with `Number.isNaN`.
  if (positions === undefined && rows === undefined)
    for (let k = from; k < to; k++) {
      const v = values[k]!;
      if (v < min) min = v;
      if (!(v <= max)) {
        if (v > max) max = v;
        else count--;
      }
    }
  else if (positions === undefined)
    for (let k = from; k < to; k++) {
      const v = values[rows![k]!]!;
      if (v < min) min = v;
      if (!(v <= max)) {
        if (v > max) max = v;
        else count--;
      }
    }
  else
    for (let k = from; k < to; k++) {
      const row = rows === undefined ? k : rows[k]!;
      const at = positions[row]!;
      if (at - at !== 0) {
        noPosition++;
        count--;
        continue;
      }
      const v = values[row]!;
      if (v < min) min = v;
      if (!(v <= max)) {
        if (v > max) max = v;
        else count--;
      }
    }
  read.count = count;
  read.min = min;
  read.max = max;
  read.noPosition = noPosition;
}
