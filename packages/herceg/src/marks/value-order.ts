// A table's rows in groups, each group's in order of value: what medians,
// letter values, and densities read, kept as the table streams so that
// appended rows find their places instead of every row being sorted again.

import { bisect } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import { sortByValue } from "../data/order.ts";
import type { RankedValues, Sorted } from "../data/quantile.ts";

/** Rows in groups, as a pass over them finds them, for one reader to lay out. */
export interface Grouped {
  /** Each group's first row, group by group. */
  readonly first: Uint32Array;
  /** The k-th row read's group, by when it was met: -1 for a row of none. */
  readonly met: Int32Array;
  /** Where the next row of each group goes, by when it was met: at first, the group's start. */
  readonly ends: Uint32Array;
  /** Where each group's rows start, one group after another, then those of none, and their end. */
  readonly starts: Uint32Array;
}

/** What statistics read of rows in groups. */
export interface GroupedValues {
  /** Each group's first row. */
  readonly first: Uint32Array;
  /** The rows of no group. */
  readonly lost: Uint32Array;
  /** The values of group `g`, ascending; -0 as the 0 it equals, for statistics of rows in any order. */
  valuesOf(g: number): Sorted;
}

/** The values of the rows of a table, or of `rows` of them, in groups: for one reading, which keeps no order of the rows. */
export function sortedValues(
  { first, met, ends, starts }: Grouped,
  values: NumericArray,
  rows: Uint32Array | undefined,
): GroupedValues {
  const held = new Float64Array(starts[first.length]!);
  const lost = new Uint32Array(met.length - held.length);
  let without = 0;
  for (let k = 0; k < met.length; k++) {
    const g = met[k]!;
    const row = rows ? rows[k]! : k;
    if (g < 0) lost[without++] = row;
    else held[ends[g]!++] = values[row]! + 0;
  }
  return { first, lost, valuesOf: (g) => held.subarray(starts[g]!, starts[g + 1]!).sort() };
}

/**
 * Rows in groups, each group's ascending by value, rows of one value in
 * their order; then the rows of no group. 4 bytes a row, changed in place.
 */
export class ValueOrder {
  /** The rows; room for more follows them. */
  rows: Uint32Array;
  readonly starts: Uint32Array;
  readonly first: Uint32Array;

  /** Orders every row of a table, or the rows `shown`, with a `values` each. */
  constructor({ first, met, ends, starts }: Grouped, values: NumericArray, shown?: Uint32Array) {
    const rows = new Uint32Array(met.length);
    let without = starts[first.length]!;
    for (let k = 0; k < met.length; k++) {
      const g = met[k]!;
      rows[g < 0 ? without++ : ends[g]!++] = shown ? shown[k]! : k;
    }
    this.rows = rows;
    this.starts = starts;
    this.first = first;
    for (let g = 0; g < first.length; g++) sortByValue(this.#rowsOf(g), values);
  }

  /**
   * Takes out the first `count` rows of the table, which it dropped, and
   * counts positions from the new first one. Marks the groups losing some
   * in `changed`; false where one lost them all.
   */
  drop(count: number, changed: Uint8Array): boolean {
    const { rows, starts, first } = this;
    let out = 0;
    for (let g = 0; g <= first.length; g++) {
      const [from, to] = [starts[g]!, starts[g + 1]!];
      const start = out;
      let least = Infinity;
      for (let k = from; k < to; k++) {
        const row = rows[k]! - count;
        if (row < 0) continue;
        rows[out++] = row;
        if (row < least) least = row;
      }
      starts[g] = start;
      if (out - start < to - from) changed[g] = 1;
      if (g < first.length) {
        if (out === start) return false;
        first[g] = least;
      }
    }
    starts[first.length + 1] = out;
    return true;
  }

  /**
   * Puts rows `from` to `to`, appended to the table, in their places, by
   * the group of each (one past the last for a row of none), and marks the
   * groups in `changed`; false where one is in a group not held yet (-1).
   */
  insert(
    from: number,
    to: number,
    groupOf: (row: number) => number,
    values: NumericArray,
    changed: Uint8Array,
  ): boolean {
    const { starts, first } = this;
    const groups = first.length;
    const held = starts[groups + 1]!;
    const added = Uint32Array.from({ length: to - from }, (_, k) => from + k);
    const group = added.map(groupOf);
    if (group.includes(NONE)) return false;
    const by = (row: number) => group[row - from]!;
    // Rows of none in any order.
    const counted = (row: number) => (by(row) < groups ? values[row]! : 0);
    added.sort((a, b) => by(a) - by(b) || counted(a) - counted(b) || a - b);
    if (held + added.length > this.rows.length) {
      const rows = new Uint32Array(held + added.length + (held >> 3) + 64);
      rows.set(this.rows);
      this.rows = rows;
    }
    const { rows } = this;
    // From the last on, each opens its place in the rows after it, which move once.
    let end = held;
    for (let k = added.length - 1; k >= 0; k--) {
      const row = added[k]!;
      const g = by(row);
      const start = starts[g]!;
      const value = values[row]!;
      const size = Math.min(end, starts[g + 1]!) - start;
      const at = start + bisect(size, (i) => g === groups || values[rows[start + i]!]! <= value);
      rows.copyWithin(at + k + 1, at, end);
      rows[at + k] = row;
      end = at;
      changed[g] = 1;
    }
    let before = 0;
    for (let g = 0; g <= groups; g++) {
      while (before < added.length && by(added[before]!) === g) before++;
      starts[g + 1]! += before;
    }
    return true;
  }

  /** The groups as they are now: the next change moves their rows. */
  read(values: NumericArray): GroupedValues {
    const first = this.first.slice();
    return { first, lost: this.#rowsOf(first.length), valuesOf: (g) => this.#ranked(g, values) };
  }

  /** The rows of group `g`, or, past the last, of none. */
  #rowsOf(g: number): Uint32Array {
    return this.rows.subarray(this.starts[g]!, this.starts[g + 1]!);
  }

  /** The values of group `g`, by rank. */
  #ranked(g: number, values: NumericArray): RankedValues {
    const { rows } = this;
    const start = this.starts[g]!;
    const length = this.starts[g + 1]! - start;
    const at = (rank: number) => values[rows[start + rank]!]! + 0;
    return {
      length,
      at: (rank) => (rank >= 0 && rank < length ? at(rank) : undefined),
      below: (bound) => bisect(length, (rank) => at(rank) < bound),
      above: (bound) => length - bisect(length, (rank) => !(at(rank) > bound)),
    };
  }
}

/** -1, as unsigned arrays hold it: a row of a group not held yet. */
const NONE = 0xffffffff;
