// One level of row groups (data/groups.ts): the groups of the grouping
// fields down to one of them, each with its parent among the level above, its
// count of rows, and running aggregates, and the table, one row per group,
// that charts and grids read. Rows are added to and taken from every level
// they belong to. Sums are compensated (Neumaier) and keep a bound on the
// error their compensation gathers; a sum whose bound passes an ulp of it
// (values cancelling, as when a large one leaves a rolling window) is
// computed again exactly, as are minimums, maximums, first and last rows,
// and values that were one of several, when what they held left.
//
// Levels read every value as a number: a number, a time's epoch
// milliseconds, or for a category the id its field's labels give it
// (`LabelIds`), which stays while the table renumbers its codes. First and
// last rows are told by their rows' places in the view (`order`).

import { type ColumnInput, category, time } from "./column.ts";
import { addCompensated } from "./compensated.ts";
import type {
  AggregateResult,
  GroupAggregate,
  GroupKey,
  GroupOp,
  NamedAggregate,
} from "./groups.ts";
import { Table, type TableChange } from "./table.ts";

/**
 * An aggregate as levels compute it: `field` is the index of its values
 * among those read, -1 for none; `kind`, its results'; `labels`, for a
 * category field, its labels by id.
 */
export interface LevelAggregate {
  readonly name: string;
  readonly op: GroupOp;
  readonly field: number;
  readonly kind: "number" | "time" | "category";
  readonly labels: readonly string[] | null;
}

/** Aggregates checked against their table: what levels compute and read. */
export interface CheckedAggregates {
  readonly aggregates: readonly NamedAggregate[];
  /** The fields they read, each once, and for categories their labels' ids (null for others). */
  readonly read: readonly string[];
  readonly labels: readonly (LabelIds | null)[];
  readonly leveled: readonly LevelAggregate[];
}

/** Operations whose result is one of their field's values (or a mean of them), so it keeps the field's kind. */
const KEEPS_KIND = ["mean", "min", "max", "first", "last", "only"];
/** Operations of any field but shapes: the others read numbers or times. */
const ANY_KIND = ["min", "max", "first", "last", "only"];

/**
 * Checks aggregates by name (`ops`, named `at` in messages) against
 * `source`'s fields: operations groups compute, counts, sums, and means of
 * number or time fields, the others of any field but shapes, none named as
 * a grouping field of `by`.
 */
export function checkAggregates(
  source: Table,
  ops: Readonly<Record<string, GroupAggregate>>,
  at: string,
  by: readonly string[] = [],
): CheckedAggregates {
  const aggregates = Object.entries(ops).map(([name, { op, field }]) => {
    const where = `${at}.${name}`;
    if (by.includes(name))
      throw new Error(`${where}: an aggregate cannot have the name of a grouping field; rename it`);
    if (!["count", "sum", "mean", ...ANY_KIND].includes(op))
      throw new TypeError(
        `${where}: no operation "${op}"; give count, sum, mean, min, max, first, last, or only`,
      );
    if (field === undefined) {
      if (op !== "count") throw new TypeError(`${where}: ${op} needs a field`);
    } else {
      if (!source.has(field)) throw new Error(`${where}: unknown field "${field}"`);
      const kind = source.kind(field);
      if (kind === "geometry")
        throw new TypeError(
          `${where}: field "${field}" holds shapes; ${op} takes numbers, times, or categories`,
        );
      if (kind === "category" && !ANY_KIND.includes(op))
        throw new TypeError(
          `${where}: field "${field}" is a category; ${op} takes numbers or times`,
        );
    }
    return Object.freeze({ name, op, field });
  });
  const read = [
    ...new Set(aggregates.flatMap(({ field }) => (field === undefined ? [] : [field]))),
  ];
  const labels = read.map((field) => (source.kind(field) === "category" ? new LabelIds() : null));
  return {
    aggregates: Object.freeze(aggregates),
    read,
    labels,
    leveled: aggregates.map(({ name, op, field }) => {
      const index = field === undefined ? -1 : read.indexOf(field);
      const kind = field === undefined ? "number" : source.kind(field);
      return {
        name,
        op,
        field: index,
        kind: KEEPS_KIND.includes(op) ? (kind as "number" | "time" | "category") : "number",
        labels: index < 0 ? null : (labels[index]?.labels ?? null),
      };
    }),
  };
}

/** A category column as levels' labels read it. */
type CategoryColumn = {
  readonly codes: ArrayLike<number>;
  readonly dictionary: readonly string[];
  readonly revision: number;
};

/**
 * A category field's labels as groups and totals hold them: an id per
 * label, which stays while the table renumbers its codes (as a rolling
 * window compacts its dictionary), so running aggregates and the values
 * kept for rows to drop hold ids. Equal ids are equal labels; `labels`
 * orders them.
 */
export class LabelIds {
  /** Each id's label, in the order labels were first read. */
  readonly labels: string[] = [];
  readonly #ids = new Map<string, number>();
  /** Each code of the dictionary last read: its id, -1 until read. */
  #codes = new Int32Array(0);
  #dictionary: readonly string[] | null = null;
  #revision = -1;

  /** Bytes of its codes' ids, and by estimate its labels' entries. */
  get byteLength(): number {
    return this.#codes.byteLength + 64 * this.labels.length;
  }

  /** What reads `column`'s ids by position (NaN for a missing value), while its codes stay. */
  reader(column: CategoryColumn): (position: number) => number {
    const { codes, dictionary, revision } = column;
    if (dictionary !== this.#dictionary || revision !== this.#revision) {
      this.#dictionary = dictionary;
      this.#revision = revision;
      this.#codes = new Int32Array(0);
    }
    if (this.#codes.length < dictionary.length) {
      const grown = new Int32Array(Math.max(64, Math.ceil(dictionary.length * 1.5))).fill(-1);
      grown.set(this.#codes);
      this.#codes = grown;
    }
    const ids = this.#codes;
    return (position) => {
      const code = codes[position]!;
      if (code < 0) return Number.NaN;
      let id = ids[code]!;
      if (id < 0) id = ids[code] = this.#idOf(dictionary[code]!);
      return id;
    };
  }

  /** The ids of `column`'s rows `from` to `to`, in a new array. */
  read(column: CategoryColumn, from: number, to: number): Float64Array {
    const at = this.reader(column);
    const out = new Float64Array(to - from);
    for (let position = from; position < to; position++) out[position - from] = at(position);
    return out;
  }

  /**
   * Lets go of what reading needs (each label's id, the dictionary read and
   * its codes' ids), keeping the labels results name: once disposed.
   */
  release(rewrite: (renumber: (id: number) => number) => void) {
    this.compact(0, rewrite, true);
    this.#ids.clear();
    this.#codes = new Int32Array(0);
    this.#dictionary = null;
  }

  /** Forgets every label: what held ids holds none. */
  clear() {
    this.labels.length = 0;
    this.#ids.clear();
    this.#dictionary = null;
  }

  /**
   * Gives the labels still held new ids, once there are more than twice
   * `live` (and 64): `rewrite` passes each id held to the function it is
   * given, which gives back its new id.
   */
  compact(live: number, rewrite: (renumber: (id: number) => number) => void, force = false) {
    if (!force && this.labels.length <= 2 * live + 64) return;
    const old = this.labels.slice();
    this.clear();
    rewrite((id) => (Number.isNaN(id) ? id : this.#idOf(old[id]!)));
  }

  #idOf(label: string): number {
    let id = this.#ids.get(label);
    if (id === undefined) {
      id = this.labels.length;
      this.labels.push(label);
      this.#ids.set(label, id);
    }
    return id;
  }
}

/**
 * Of two rows (their places in the table since it was made, as levels keep
 * first and last rows), which comes first in the view: negative for `a`.
 */
export type RowOrder = (a: number, b: number) => number;

/** The order of a view in table order. */
export const tableOrder: RowOrder = (a, b) => a - b;

/** What a result holds: no value (`none`), a value (`one`), or for `only` several values. */
export type ResultState = "none" | "one" | "several";

/**
 * The table of a level. An update writes several aggregates and appends new
 * groups, or resets the table; `hold` gathers what it writes into one change,
 * which `tell` gives listeners once every level's table is written, so none
 * sees some aggregates or levels updated and others not. (A `Table` method
 * doing this would be in every chart's bundle.)
 */
export class GroupTable extends Table {
  readonly #listeners = new Set<(change: TableChange) => void>();
  #held: {
    appended: number;
    start: number;
    end: number;
    fields: Set<string>;
    reset: boolean;
  } | null = null;

  constructor(columns: Record<string, ColumnInput>, name?: string) {
    super(columns, name === undefined ? {} : { name });
    super.subscribe((change) => {
      const held = this.#held;
      if (!held) {
        this.tell(change);
        return;
      }
      // Writes replace, append, or reset, which move no row.
      held.reset ||= change.reset;
      held.appended += change.appended;
      if (change.updated) {
        held.start = Math.min(held.start, change.updated.start);
        held.end = Math.max(held.end, change.updated.end);
      }
      for (const field of change.fields) held.fields.add(field);
    });
  }

  override subscribe(listener: (change: TableChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Makes the writes `write` makes, telling no listener; returns them as one change, or null for none. */
  hold(write: () => void): TableChange | null {
    const held = {
      appended: 0,
      start: Number.POSITIVE_INFINITY,
      end: 0,
      fields: new Set<string>(),
      reset: false,
    };
    this.#held = held;
    try {
      write();
    } finally {
      this.#held = null;
    }
    if (held.reset) return { dropped: 0, appended: 0, updated: null, fields: [], reset: true };
    const updated = held.fields.size > 0 ? { start: held.start, end: held.end } : null;
    if (!updated && held.appended === 0) return null;
    return { dropped: 0, appended: held.appended, updated, fields: [...held.fields], reset: false };
  }

  /** Tells listeners of a change. */
  tell(change: TableChange) {
    for (const listener of [...this.#listeners]) listener(change);
  }
}

/**
 * Unchanged groups between two changed ones that are written over rather
 * than ending a run: another `replace` costs about as much as copying them.
 */
const GAP = 64;

export class GroupLevel {
  readonly depth: number;
  /** Whether the level is the last, whose groups hold rows rather than groups. */
  readonly last: boolean;
  readonly aggregates: readonly LevelAggregate[];
  count = 0;
  /** Each group's own value of the level's grouping field: a label, a number, or null. */
  values: (string | number | null)[] = [];
  /** Each group's parent, a group of the level above; -1 on the first level. */
  parents = new Int32Array(0);
  /** Rows per group. */
  rows = new Float64Array(0);
  /**
   * Each group's place in the order its key first appeared at the level
   * (row groups keep their groups in it, groups.ts); the next key's, and
   * the last group's.
   */
  ranks = new Float64Array(0);
  nextRank = 0;
  lastRank = -1;
  /**
   * Per aggregate, per group: a running count, sum, minimum, or maximum;
   * the value of the first or last row; for `only`, the value, NaN once
   * there are several.
   */
  running: Float64Array[];
  /** Per aggregate, for sums and means: what rounding left out of the running sum. */
  low: (Float64Array | null)[];
  /** Per aggregate, for sums and means: a bound on the error of the running sum and `low` together. */
  error: (Float64Array | null)[];
  /** Per aggregate, for sums and means: 1 where summing the group's own rows overflowed. */
  overflowed: (Uint8Array | null)[];
  /** Per aggregate, for sums, means, and `only`: the values read. */
  finite: (Float64Array | null)[];
  /** Per aggregate, for first and last: the row whose value it holds (see `RowOrder`), NaN for none. */
  winners: (Float64Array | null)[];
  /** Which of two rows comes first in the view, that first and last read. */
  order: RowOrder = tableOrder;
  /** Per aggregate: whether it holds one of its field's values other than a number's extreme (first, last, only, a category's minimum or maximum). */
  readonly #held: readonly boolean[];
  /** Groups whose aggregates are to be computed again (a minimum or maximum left them, or a sum lost its accuracy). */
  stale = new Uint8Array(0);
  staleCount = 0;
  /** Groups changed since the table was last written, and their marks. */
  changed: number[] = [];
  #marked = new Uint8Array(0);
  /** Keys and ids of groups, made when first asked for. */
  keys: (GroupKey | undefined)[] = [];
  ids: (string | undefined)[] = [];
  /** Set once the level's table is made. */
  table!: GroupTable;
  /** The table's version and length as last written here. */
  published = { version: -1, length: 0 };

  constructor(depth: number, last: boolean, aggregates: readonly LevelAggregate[]) {
    this.depth = depth;
    this.last = last;
    this.aggregates = aggregates;
    this.running = aggregates.map(() => new Float64Array(0));
    this.low = aggregates.map(({ op }) =>
      op === "sum" || op === "mean" ? new Float64Array(0) : null,
    );
    this.error = this.low.map((low) => low && new Float64Array(0));
    this.overflowed = this.low.map((low) => low && new Uint8Array(0));
    this.finite = aggregates.map(({ op }, k) =>
      this.low[k] || op === "only" ? new Float64Array(0) : null,
    );
    this.winners = aggregates.map(({ op }) =>
      op === "first" || op === "last" ? new Float64Array(0) : null,
    );
    this.#held = aggregates.map(
      ({ op, labels }, k) => labels !== null || this.winners[k] !== null || op === "only",
    );
  }

  /** Bytes the level's arrays take per group of room: its parent, rows, rank, marks, and each aggregate's running values. */
  get bytesPerGroup(): number {
    let bytes = 22;
    for (let k = 0; k < this.aggregates.length; k++)
      bytes += 8 + (this.low[k] ? 17 : 0) + (this.finite[k] ? 8 : 0) + (this.winners[k] ? 8 : 0);
    return bytes;
  }

  get byteLength(): number {
    const { parents, rows, ranks, stale } = this;
    const { running, low, error, overflowed, finite, winners } = this;
    let bytes = parents.byteLength + rows.byteLength + ranks.byteLength + 2 * stale.byteLength;
    for (const arrays of [running, low, error, overflowed, finite, winners])
      for (const array of arrays) bytes += array?.byteLength ?? 0;
    return bytes;
  }

  /** Adds a group without rows, whose key first appeared `rank`th (a new key's place by default). */
  add(value: string | number | null, parent: number, rank = this.nextRank++): number {
    const group = this.count++;
    if (group >= this.rows.length) this.#reserve(Math.max(64, Math.ceil((group + 1) * 1.5)));
    this.values[group] = value;
    this.parents[group] = parent;
    this.ranks[group] = rank;
    this.lastRank = Math.max(this.lastRank, rank);
    return group;
  }

  /** Records that a group's aggregates changed, for the next write of the table. */
  mark(group: number) {
    if (this.#marked[group]) return;
    this.#marked[group] = 1;
    this.changed.push(group);
  }

  /** Forgets which groups changed: the table was written with all of them. */
  unmark() {
    for (const group of this.changed) this.#marked[group] = 0;
    this.changed.length = 0;
  }

  /** Marks a group's aggregates to be computed again. */
  spoil(group: number) {
    if (this.stale[group]) return;
    this.stale[group] = 1;
    this.staleCount++;
  }

  /** Empties the aggregates of groups `from` to `to`. */
  clear(from: number, to: number) {
    this.rows.fill(0, from, to);
    this.aggregates.forEach(({ op }, k) => {
      this.running[k]!.fill(op === "count" || this.low[k] ? 0 : Number.NaN, from, to);
      this.low[k]?.fill(0, from, to);
      this.error[k]?.fill(0, from, to);
      this.overflowed[k]?.fill(0, from, to);
      this.finite[k]?.fill(0, from, to);
      this.winners[k]?.fill(Number.NaN, from, to);
    });
  }

  /** Empties one group's aggregates. */
  empty(group: number) {
    this.clear(group, group + 1);
  }

  /** Forgets every group, and the room they took, to number them afresh. */
  forget() {
    this.unmark();
    this.count = 0;
    this.values = [];
    this.keys = [];
    this.ids = [];
    this.nextRank = 0;
    this.lastRank = -1;
    this.staleCount = 0;
    this.#reserve(0);
  }

  /**
   * Adds a row to a group (`sign` 1) or takes one away (-1), reading
   * aggregate `k`'s value at `columns[field][index]`, the row being `row`
   * (see `RowOrder`); returns the group's rows after. Taking away a
   * group's minimum or maximum, its first or last row, or a value of
   * several makes it stale.
   */
  change(
    group: number,
    sign: 1 | -1,
    columns: readonly ArrayLike<number>[],
    index: number,
    row: number,
  ) {
    this.mark(group);
    this.rows[group]! += sign;
    const aggregates = this.aggregates;
    for (let k = 0; k < aggregates.length; k++) {
      const { op, field } = aggregates[k]!;
      if (field < 0) continue;
      const value = columns[field]![index]!;
      if (this.#held[k]) this.#changeHeld(k, group, sign, value, row);
      if (this.#held[k] || !Number.isFinite(value)) continue;
      const running = this.running[k]!;
      if (op === "count") {
        running[group]! += sign;
      } else if (op === "sum" || op === "mean") {
        const low = this.low[k]!;
        const error = this.error[k]!;
        const finite = this.finite[k]!;
        finite[group]! += sign;
        // Without values, reset the internal accumulator, whatever rounding left.
        if (finite[group] === 0) running[group] = low[group] = error[group] = 0;
        else addCompensated(running, low, error, group, sign * value);
        // Nothing can be taken back from an infinite sum (an overflow).
        if (sign < 0 && !Number.isFinite(running[group]!)) this.spoil(group);
      } else if (sign < 0) {
        if (value === running[group]) this.spoil(group);
      } else {
        const current = running[group]!;
        if (Number.isNaN(current) || (op === "min" ? value < current : value > current))
          running[group] = value;
      }
    }
    return this.rows[group]!;
  }

  /**
   * `change` of an aggregate `#held` marks, apart so that numbers' counts,
   * sums, and extremes stay a small loop as rows stream.
   */
  #changeHeld(k: number, group: number, sign: 1 | -1, value: number, row: number) {
    const running = this.running[k]!;
    const winners = this.winners[k];
    if (sign > 0) this.take(k, group, value, row);
    else if (winners) {
      if (winners[group] === row) this.spoil(group);
    } else if (!Number.isFinite(value)) return;
    else if (this.aggregates[k]!.op !== "only") {
      if (value === running[group]) this.spoil(group);
    } else if (--this.finite[k]![group]! === 0) running[group] = Number.NaN;
    // One of several left: the others may now agree.
    else if (Number.isNaN(running[group]!)) this.spoil(group);
  }

  /**
   * Adds a row's value to aggregate `k` of a group, of an operation that
   * gives one of its values (`min`, `max`, `first`, `last`, or `only`), the
   * row being `row` (see `RowOrder`).
   */
  take(k: number, group: number, value: number, row: number) {
    const running = this.running[k]!;
    const winners = this.winners[k];
    const { op, labels } = this.aggregates[k]!;
    if (winners) {
      if (!this.#wins(op, row, winners[group]!)) return;
      winners[group] = row;
      running[group] = value;
    } else if (!Number.isFinite(value)) return;
    else if (op === "only") {
      const finite = this.finite[k]!;
      running[group] = finite[group]!++ === 0 || running[group] === value ? value : Number.NaN;
    } else {
      const current = running[group]!;
      if (Number.isNaN(current) || before(op, labels, value, current)) running[group] = value;
    }
  }

  /**
   * Makes a group stale where a value a row was edited to or from,
   * `columns[field][index]`, may change the sign of a zero it holds: -0 and
   * 0 are equal, and which one stands is told by their rows' order.
   */
  checkZeros(group: number, columns: readonly ArrayLike<number>[], index: number) {
    this.aggregates.forEach(({ op, field, labels }, k) => {
      if (field < 0 || labels || (op !== "min" && op !== "max" && op !== "only")) return;
      const value = columns[field]![index]!;
      const held = this.running[k]![group]!;
      if (value === 0 && held === 0 && (op === "only" || !Object.is(value, held)))
        this.spoil(group);
    });
  }

  /** Whether a stale group can refresh its order winners without rereading its rows. */
  canRefreshEndpoints(group: number): boolean {
    return this.aggregates.every(
      ({ op }, k) =>
        op === "first" ||
        op === "last" ||
        op === "count" ||
        ((op === "sum" || op === "mean") &&
          accurate(this.running[k]!, this.low[k]!, this.error[k]!, group, false)),
    );
  }

  /** Reads the ordered members themselves, including missing values, and keeps their absolute identities. */
  refreshEndpoints(
    group: number,
    read: readonly (ArrayLike<number> | ((position: number) => number))[],
    first: number,
    last: number,
    offset: number,
  ) {
    this.aggregates.forEach(({ op, field }, k) => {
      const winners = this.winners[k];
      if (!winners) return;
      const position = op === "first" ? first : last;
      const at = read[field]!;
      this.running[k]![group] =
        position < 0 ? Number.NaN : typeof at === "function" ? at(position) : at[position]!;
      winners[group] = position < 0 ? Number.NaN : offset + position;
    });
  }

  /**
   * Computes again what taking rows away cannot keep of a group: its
   * minimums and maximums, first and last rows, values of `only`, and sums
   * that lost their accuracy (exactly) or overflowed, from its `length`
   * rows at `positions` (in table order, as a computation from scratch adds
   * them; every row from the first without), reading each field's values
   * by position from `read`: a number field's array, or what reads a
   * category's ids. A row at position `p` is `offset + p`. With `sums`,
   * only sums (a fold keeps the others exactly), reading no other field.
   */
  recompute(
    group: number,
    read: readonly (ArrayLike<number> | ((position: number) => number) | null)[],
    positions: ArrayLike<number> | undefined,
    length: number,
    offset: number,
    sums = false,
  ) {
    this.aggregates.forEach(({ op, field }, k) => {
      const summed = op === "sum" || op === "mean";
      if (field < 0 || op === "count" || (sums && !summed)) return;
      const at = read[field]!;
      const values = typeof at === "function" ? null : at;
      const running = this.running[k]!;
      if (summed) {
        const [low, error] = [this.low[k]!, this.error[k]!];
        if (accurate(running, low, error, group, false)) return;
        const sum = new ExactSum();
        for (let i = 0; i < length; i++) {
          const value = values![positions ? positions[i]! : i]!;
          if (Number.isFinite(value)) sum.add(value);
        }
        sum.write(running, low, error, group);
        this.overflowed[k]![group] = sum.overflowed ? 1 : 0;
        return;
      }
      running[group] = Number.NaN;
      if (!values || this.winners[k] || op === "only") {
        this.winners[k]?.fill(Number.NaN, group, group + 1);
        this.finite[k]?.fill(0, group, group + 1);
        for (let i = 0; i < length; i++) {
          const position = positions ? positions[i]! : i;
          const value = values ? values[position]! : (at as (position: number) => number)(position);
          this.take(k, group, value, offset + position);
        }
        return;
      }
      // Numbers' minimums and maximums in a loop of their own: a rolling
      // window over rising values finds its minimum again on every append.
      let extreme = Number.NaN;
      for (let i = 0; i < length; i++) {
        const value = values[positions ? positions[i]! : i]!;
        if (
          Number.isFinite(value) &&
          (Number.isNaN(extreme) || (op === "min" ? value < extreme : value > extreme))
        )
          extreme = value;
      }
      running[group] = extreme;
    });
  }

  /**
   * Computes the sums of stale groups again exactly from the level below
   * (once `fold` gave them their other aggregates): their error is then the
   * error of their groups' sums.
   */
  resum(child: GroupLevel) {
    const stale = this.stale;
    this.low.forEach((low, k) => {
      if (!low) return;
      const sums = new Map<number, { sum: ExactSum; error: number }>();
      for (let c = 0; c < child.count; c++) {
        const group = child.parents[c]!;
        if (!stale[group]) continue;
        let entry = sums.get(group);
        if (!entry) {
          entry = { sum: new ExactSum(), error: 0 };
          sums.set(group, entry);
        }
        entry.sum.add(child.running[k]![c]!);
        entry.sum.add(child.low[k]![c]!);
        entry.error += child.error[k]![c]!;
      }
      const error = this.error[k]!;
      for (const [group, entry] of sums) {
        entry.sum.write(this.running[k]!, low, error, group);
        error[group]! += entry.error;
      }
    });
  }

  /**
   * Makes stale the groups (of `groups`, or all) whose sums may no longer
   * be within an ulp of their rows' exact sums. A last-level sum that
   * overflowed adding its rows is let be, unless rows were `edited`, which
   * their order may take otherwise now; one above may have overflowed
   * adding its groups' sums, which its rows need not.
   */
  checkSums(groups: readonly number[] | null, edited = false) {
    this.low.forEach((low, k) => {
      if (!low) return;
      const [high, error, overflowed] = [this.running[k]!, this.error[k]!, this.overflowed[k]!];
      const check = (group: number) => {
        const overflow = !edited && (this.last || overflowed[group] === 1);
        if (!accurate(high, low, error, group, overflow)) this.spoil(group);
      };
      if (groups) groups.forEach(check);
      else for (let group = 0; group < this.count; group++) check(group);
    });
  }

  /**
   * The stale groups whose sums are not accurate even once summed again
   * from the level below, or overflowed there (their rows may not).
   */
  inexact(): number[] {
    const groups: number[] = [];
    for (let group = 0; group < this.count; group++) {
      if (!this.stale[group]) continue;
      const off = this.low.some(
        (low, k) => low && !accurate(this.running[k]!, low, this.error[k]!, group, false),
      );
      if (off) groups.push(group);
    }
    return groups;
  }

  /** Marks the stale groups, whose aggregates were computed again, changed. */
  settle() {
    for (let group = 0; group < this.count; group++) {
      if (!this.stale[group]) continue;
      this.stale[group] = 0;
      this.mark(group);
    }
    this.staleCount = 0;
  }

  /** Aggregate `k` of a group: NaN without a value, and for `only` with several; a category's label's id. */
  result(k: number, group: number): number {
    const { op, field } = this.aggregates[k]!;
    if (op === "count") return field < 0 ? this.rows[group]! : this.running[k]![group]!;
    if (op !== "sum" && op !== "mean") return this.running[k]![group]!;
    const n = this.finite[k]![group]!;
    const sum = this.running[k]![group]! + this.low[k]![group]!;
    return n > 0 ? (op === "sum" ? sum : sum / n) : Number.NaN;
  }

  /** What aggregate `k` of a group holds: no value, one, or (`only`) several. */
  state(k: number, group: number): ResultState {
    if (this.aggregates[k]!.op === "only" && this.finite[k]![group]! > 0)
      return Number.isNaN(this.running[k]![group]!) ? "several" : "one";
    return Number.isNaN(this.result(k, group)) ? "none" : "one";
  }

  /** Aggregate `k` of a group with what it holds (see `AggregateResult`). */
  read(k: number, group: number): AggregateResult {
    const state = this.state(k, group);
    return state === "one" ? { state, value: this.value(k, group)! } : { state };
  }

  /** Aggregate `k` of a group as its table holds it: a category's label, null without one. */
  value(k: number, group: number): number | string | null {
    const result = this.result(k, group);
    const { labels } = this.aggregates[k]!;
    return labels ? (Number.isNaN(result) ? null : labels[result]!) : result;
  }

  /** Aggregate `k` of groups `from` to `to` as a column, tagged with its kind for a new table. */
  column(k: number, from: number, to: number, tagged: boolean): ColumnInput {
    const { kind, labels } = this.aggregates[k]!;
    if (labels) {
      const values = Array.from(
        { length: to - from },
        (_, i) => this.value(k, from + i) as string | null,
      );
      return tagged ? category(values) : values;
    }
    const values = new Float64Array(to - from);
    for (let group = from; group < to; group++) values[group - from] = this.result(k, group);
    return tagged && kind === "time" ? time(values) : values;
  }

  /** Gives the ids aggregates of field `field` hold new ones (see `LabelIds.compact`). */
  relabel(field: number, renumber: (id: number) => number) {
    this.aggregates.forEach((aggregate, k) => {
      if (aggregate.field !== field) return;
      const running = this.running[k]!;
      for (let group = 0; group < this.count; group++) running[group] = renumber(running[group]!);
    });
  }

  /**
   * Adds the rows, at window indices `from` to `to`, of the groups `slots`
   * gives them (-1 for none), reading the values of aggregate `k`'s field at
   * `columns[field][index - offset]`, the row at window index `i` being
   * `base + i` (see `RowOrder`): a pass over each column.
   */
  accumulate(
    slots: Int32Array,
    from: number,
    to: number,
    columns: readonly ArrayLike<number>[],
    offset: number,
    base: number,
  ) {
    const rows = this.rows;
    for (let index = from; index < to; index++) {
      const group = slots[index]!;
      if (group >= 0) rows[group]!++;
    }
    this.aggregates.forEach(({ op, field, labels }, k) => {
      if (field < 0) return;
      const values = columns[field]!;
      const out = this.running[k]!;
      if (op === "count") {
        for (let index = from; index < to; index++) {
          const group = slots[index]!;
          if (group >= 0 && Number.isFinite(values[index - offset]!)) out[group]!++;
        }
      } else if (op === "sum" || op === "mean") {
        const [low, error, finite] = [this.low[k]!, this.error[k]!, this.finite[k]!];
        for (let index = from; index < to; index++) {
          const group = slots[index]!;
          const value = values[index - offset]!;
          if (group < 0 || !Number.isFinite(value)) continue;
          addCompensated(out, low, error, group, value);
          finite[group]!++;
        }
      } else if (labels || this.winners[k] || op === "only") {
        for (let index = from; index < to; index++) {
          const group = slots[index]!;
          if (group >= 0) this.take(k, group, values[index - offset]!, base + index);
        }
      } else {
        // Numbers' minimums and maximums in a loop of their own.
        for (let index = from; index < to; index++) {
          const group = slots[index]!;
          const value = values[index - offset]!;
          if (group < 0 || !Number.isFinite(value)) continue;
          const current = out[group]!;
          if (Number.isNaN(current) || (op === "min" ? value < current : value > current))
            out[group] = value;
        }
      }
    });
  }

  /**
   * Adds the aggregates of `child`'s groups to their parents here: of every
   * child, or with `only`, of children of the groups `only` marks. Parents
   * are the child level's own, or `parents` by child (a pivot's totals row
   * folds its combinations by their pivot values). First and last rows are
   * told by `order`, whatever order the children come in.
   */
  fold(child: GroupLevel, only: Uint8Array | null, parents: Int32Array = child.parents) {
    for (let c = 0; c < child.count; c++) {
      const group = parents[c]!;
      if (only && !only[group]) continue;
      this.rows[group]! += child.rows[c]!;
      this.aggregates.forEach(({ op }, k) => {
        const out = this.running[k]!;
        const value = child.running[k]![c]!;
        if (op === "count") out[group]! += value;
        else if (op === "sum" || op === "mean") {
          const [low, error] = [this.low[k]!, this.error[k]!];
          addCompensated(out, low, error, group, value);
          addCompensated(out, low, error, group, child.low[k]![c]!);
          error[group]! += child.error[k]![c]!;
          // An overflow adding groups' sums is not their rows' own.
          this.overflowed[k]![group] = 0;
          this.finite[k]![group]! += child.finite[k]![c]!;
        } else if (this.#held[k]) this.#foldHeld(k, group, child, c);
        else if (!Number.isNaN(value)) {
          const current = out[group]!;
          if (Number.isNaN(current) || (op === "min" ? value < current : value > current))
            out[group] = value;
        }
      });
    }
  }

  /** `fold` of an aggregate `#held` marks: child `c` of `child` into `group`. */
  #foldHeld(k: number, group: number, child: GroupLevel, c: number) {
    const value = child.running[k]![c]!;
    const row = child.winners[k]?.[c];
    if (row !== undefined) {
      if (!Number.isNaN(row)) this.take(k, group, value, row);
    } else if (this.aggregates[k]!.op === "only") {
      const n = child.finite[k]![c]!;
      if (n === 0) return;
      const [out, finite] = [this.running[k]!, this.finite[k]!];
      // A child's NaN is several values.
      out[group] = finite[group] === 0 || out[group] === value ? value : Number.NaN;
      finite[group]! += n;
    } else this.take(k, group, value, Number.NaN);
  }

  /**
   * Numbers the groups anew: group `g` becomes `remap[g]`, or leaves with -1;
   * parents become `parentRemap[parent]` when the level above was numbered anew.
   */
  renumber(remap: Int32Array | null, count: number, parentRemap: Int32Array | null) {
    const parents = this.parents;
    if (remap) {
      // Groups leaving move the others down, in place; a new order reads a copy.
      let down = true;
      for (let group = 0; group < this.count && down; group++) down = remap[group]! <= group;
      const arrays: ArrayLike<unknown>[] = [parents, this.rows, this.ranks, this.values];
      const { running, low, error, overflowed, finite, winners } = this;
      for (const array of [...running, ...low, ...error, ...overflowed, ...finite, ...winners])
        if (array) arrays.push(array);
      for (const array of arrays as number[][]) {
        const from = down ? array : array.slice(0, this.count);
        for (let group = 0; group < this.count; group++) {
          const to = remap[group]!;
          if (to >= 0) array[to] = from[group]!;
        }
      }
      this.lastRank = count > 0 ? this.ranks[count - 1]! : -1;
      this.values.length = count;
      this.clear(count, this.count);
      this.count = count;
      this.keys = [];
      this.ids = [];
    }
    if (parentRemap) {
      for (let group = 0; group < this.count; group++)
        parents[group] = parentRemap[parents[group]!]!;
      this.keys = [];
      this.ids = [];
    }
  }

  /**
   * Writes the table: where values of the groups marked changed differ
   * (every group's without marks), in runs of groups, then the groups added
   * since; or anew with `reset`, when someone else changed it, or when a
   * category aggregate's dictionary holds more than twice the labels it
   * needs (and 64). Returns the change for the table's listeners, who are
   * not told yet, or null. `columns` gives groups' columns as the table
   * takes them.
   */
  publish(
    reset: boolean,
    everyGroup: boolean,
    columns: (from: number, to: number) => Record<string, ColumnInput>,
  ): TableChange | null {
    const table = this.table;
    const { version, length: old } = this.published;
    const changed = this.changed;
    const aggregates = this.aggregates;
    const grown = aggregates.some(
      ({ name, labels }) =>
        labels && table.categories(name).dictionary.length > 2 * this.count + 64,
    );
    const change = table.hold(() => {
      if (reset || grown || table.version !== version || table.length !== old || old > this.count) {
        table.reset(columns(0, this.count) as never);
        return;
      }
      const groups = everyGroup
        ? null
        : changed.filter((group) => group < old).sort((a, b) => a - b);
      const count = groups ? groups.length : old;
      aggregates.forEach(({ name, labels }, k) => {
        const numbers = labels ? null : table.numbers(name);
        // Runs of changed groups, as start and end pairs.
        const runs: number[] = [];
        for (let i = 0; i < count; i++) {
          const group = groups ? groups[i]! : i;
          const written = numbers ? numbers[group] : table.value(name, group);
          if (Object.is(this.value(k, group), written)) continue;
          const last = runs.length - 1;
          if (last > 0 && group - runs[last]! <= GAP) runs[last] = group + 1;
          else runs.push(group, group + 1);
        }
        for (let r = 0; r < runs.length; r += 2) {
          const [start, end] = [runs[r]!, runs[r + 1]!];
          table.replace(start, { [name]: this.column(k, start, end, false) } as never);
        }
      });
      if (this.count > old) table.append(columns(old, this.count) as never);
    });
    this.unmark();
    this.published = { version: table.version, length: table.length };
    return change;
  }

  /** Gives back the room of groups gone once it is more than twice what the groups left need. */
  trim() {
    const capacity = Math.max(64, Math.ceil(this.count * 1.5));
    if (this.rows.length > 2 * capacity) this.#reserve(capacity);
  }

  /** Whether row `row` takes the place of `current` (NaN for none) as aggregate `op`'s first or last row. */
  #wins(op: GroupOp, row: number, current: number): boolean {
    if (Number.isNaN(current)) return true;
    const order = this.order(row, current);
    return op === "first" ? order < 0 : order > 0;
  }

  /** Room for `capacity` groups, at least as many as there are. */
  #reserve(capacity: number) {
    const grow = <A extends Float64Array | Int32Array | Uint8Array>(array: A): A => {
      const next = new (array.constructor as new (length: number) => A)(capacity);
      next.set(array.length > capacity ? array.subarray(0, capacity) : array);
      return next;
    };
    const old = this.rows.length;
    this.parents = grow(this.parents);
    this.rows = grow(this.rows);
    this.ranks = grow(this.ranks);
    this.running = this.running.map(grow);
    this.low = this.low.map((low) => low && grow(low));
    this.error = this.error.map((error) => error && grow(error));
    this.overflowed = this.overflowed.map((overflowed) => overflowed && grow(overflowed));
    this.finite = this.finite.map((finite) => finite && grow(finite));
    this.winners = this.winners.map((winners) => winners && grow(winners));
    this.stale = grow(this.stale);
    this.#marked = grow(this.#marked);
    if (capacity > old) this.clear(old, capacity);
  }
}

/** Whether two rows hold other values: `columns` at index `i`, and `kept` at `k`. */
export function differ(
  columns: readonly ArrayLike<number>[],
  i: number,
  kept: readonly ArrayLike<number>[],
  k: number,
): boolean {
  for (let field = 0; field < columns.length; field++)
    if (!Object.is(columns[field]![i], kept[field]![k])) return true;
  return false;
}

/** Of a table's `rows`, how many edited at once are quicker to follow than all are to read again. */
export function editRoom(rows: number): number {
  return 1 + rows / 16;
}

/** Whether `value` comes before `current` as a minimum (`min`) or maximum: labels by their text, as views sort them. */
function before(
  op: GroupOp,
  labels: readonly string[] | null,
  value: number,
  current: number,
): boolean {
  if (labels)
    return op === "min" ? labels[value]! < labels[current]! : labels[value]! > labels[current]!;
  return op === "min" ? value < current : value > current;
}

/** The unit roundoff: an addition's result is off by at most this much of it. */
const ROUNDOFF = 2 ** -53;

/**
 * Whether a compensated sum is still within an ulp of the exact sum. With
 * `overflow`, sums that overflowed adding rows are let be, nothing better
 * being told of them until rows leave; never a missing sum (groups that
 * overflowed both ways).
 */
function accurate(
  high: Float64Array,
  low: Float64Array,
  error: Float64Array,
  group: number,
  overflow: boolean,
) {
  const sum = high[group]! + low[group]!;
  if (!Number.isFinite(sum)) return overflow && !Number.isNaN(sum);
  return error[group]! <= 2 * ROUNDOFF * Math.abs(sum);
}

/**
 * An exact sum of finite numbers: Shewchuk's nonoverlapping partials, as
 * Python's `math.fsum` keeps them, rounded once at the end. A partial that
 * overflows leaves only the plain sum.
 */
class ExactSum {
  #partials: number[] = [];
  #plain = 0;
  #overflowed = false;

  /** Whether a partial overflowed, leaving the plain sum. */
  get overflowed(): boolean {
    return this.#overflowed;
  }

  add(value: number) {
    this.#plain += value;
    if (this.#overflowed) return;
    const partials = this.#partials;
    let x = value;
    let kept = 0;
    for (let i = 0; i < partials.length; i++) {
      let y = partials[i]!;
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const high = x + y;
      if (!Number.isFinite(high)) {
        this.#overflowed = true;
        partials.length = 0;
        return;
      }
      const low = y - (high - x);
      if (low !== 0) partials[kept++] = low;
      x = high;
    }
    partials.length = kept;
    partials.push(x);
  }

  /** Writes the sum as `high`, the rest of it as `low`, and what rounding the rest lost as `error`. */
  write(high: Float64Array, low: Float64Array, error: Float64Array, group: number) {
    if (this.#overflowed) {
      high[group] = this.#plain;
      low[group] = 0;
      error[group] = Number.POSITIVE_INFINITY;
      return;
    }
    const sum = rounded(this.#partials);
    const rest = this.#less(sum);
    high[group] = sum;
    low[group] = rounded(rest.#partials);
    error[group] = Math.abs(rounded(rest.#less(low[group]!).#partials));
  }

  /** This sum less `value`, exactly. */
  #less(value: number): ExactSum {
    const rest = new ExactSum();
    for (const partial of this.#partials) rest.add(partial);
    rest.add(-value);
    return rest;
  }
}

/** Nonoverlapping partials (ascending in magnitude) rounded once, half to even as `math.fsum` does. */
function rounded(partials: readonly number[]): number {
  let n = partials.length;
  if (n === 0) return 0;
  let high = partials[--n]!;
  let low = 0;
  while (n > 0) {
    const x = high;
    const y = partials[--n]!;
    high = x + y;
    low = y - (high - x);
    if (low !== 0) break;
  }
  // A tie the last rounding broke the wrong way, by the partials below it.
  if (n > 0 && ((low < 0 && partials[n - 1]! < 0) || (low > 0 && partials[n - 1]! > 0))) {
    const y = low * 2;
    const x = high + y;
    if (y === x - high) high = x;
  }
  return high;
}
