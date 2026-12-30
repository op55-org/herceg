import type { Schema, Table } from "./table.ts";

// Identities and their differences can pass 2^32 in long streams, so word
// indexes divide rather than shift, which would wrap.

/**
 * Members of a row set of an ordered table (data/ordered.ts), by identity:
 * words of 32 bits only where a member is, since those tables drop rows
 * by order, not by identity.
 */
export interface SparseRows {
  has(identity: number): boolean;
  /** Adds the rows of these identities; how many were not members. */
  add(identities: Float64Array): number;
  /** Whether the row of `identity` was a member. */
  delete(identity: number): boolean;
  /** Members still in the table. */
  size(): number;
  /** The members' positions, ascending. */
  positions(): Uint32Array;
  /** The same members, apart: changing one changes nothing of the other. */
  copy(): SparseRows;
  readonly byteLength: number;
}

/**
 * A row set to read: what a selection holds, which never changes (see
 * `RowSet.freeze`). `copy` gives a set of the same rows to change.
 */
export interface ReadonlyRowSet<S extends Schema = Schema>
  extends Pick<
    RowSet<S>,
    | "source"
    | "generation"
    | "current"
    | "size"
    | "byteLength"
    | "version"
    | "has"
    | "positions"
    | "copy"
    | "freeze"
  > {}

/**
 * A set of a table's rows, such as the rows selected in a grid. Rows are
 * held by identity (`Table.identity`), so they stay members while other
 * rows are appended, dropped, or inserted before them, and leave when they
 * are dropped themselves. A reset starts identities again, so a set made
 * before one is empty after it. One bit per row, from the first row the set
 * could hold; over an ordered table, words only where members are.
 *
 * A set in a selection is frozen (`freeze`): its members never change, so
 * whoever kept the selection reads what was selected. Its positions still
 * follow the table's insertions, drops, and resets.
 */
export class RowSet<S extends Schema = Schema> {
  readonly source: Table<S>;
  /** The table's generation the set belongs to. */
  readonly generation: number;
  /** Identity of bit 0, a multiple of 32. */
  #base = 0;
  #words = new Uint32Array(0);
  /** Members of an ordered table's set. */
  #sparse: SparseRows | undefined;
  /** Set bits, including those of rows dropped since and not trimmed yet. */
  #count = 0;
  /** Counts the changes of membership: adding, deleting, and clearing rows. */
  #version = 0;
  #frozen = false;

  constructor(source: Table<S>) {
    this.source = source;
    this.generation = source.generation;
    this.#empty();
  }

  /** Whether the set is for the table's current rows, not from before a reset. */
  get current(): boolean {
    return this.source.generation === this.generation;
  }

  /** Members still in the table. */
  get size(): number {
    if (!this.current) return 0;
    if (this.#sparse) return this.#sparse.size();
    this.#trim();
    return this.#count;
  }

  /** Bytes of the bits. */
  get byteLength(): number {
    return this.#sparse?.byteLength ?? this.#words.byteLength;
  }

  /**
   * Increments when rows are added, deleted, or cleared (not when rows the
   * table drops leave), so readers of a set that changes in place notice.
   */
  get version(): number {
    return this.#version;
  }

  /** Whether the row at `position` (an index into the table's current rows) is a member. */
  has(position: number): boolean {
    if (!this.current || !(position >= 0 && position < this.source.length)) return false;
    if (this.#sparse) return this.#sparse.has(this.source.identity(position));
    const bit = this.source.identity(position) - this.#base;
    return ((this.#words[Math.floor(bit / 32)] ?? 0) & (1 << (bit & 31))) !== 0;
  }

  add(position: number): this {
    return this.addRange(position, position + 1);
  }

  /** Adds the rows at positions `start` to `end` (exclusive). */
  addRange(start: number, end: number): this {
    this.#check();
    this.#positions(start, end);
    return this.#add(Math.max(0, end - start), null, start);
  }

  /** Adds the rows at these positions, in any order: one pass, for many rows at once. */
  addAll(positions: ArrayLike<number>): this {
    this.#check();
    const { length } = this.source;
    for (let i = 0; i < positions.length; i++) {
      const position = positions[i]!;
      this.#positions(position, position + 1, length);
    }
    return this.#add(positions.length, positions, 0);
  }

  delete(position: number): this {
    this.#check();
    this.#positions(position, position + 1);
    if (this.#sparse) {
      if (this.#sparse.delete(this.source.identity(position))) this.#version++;
      return this;
    }
    const bit = this.source.identity(position) - this.#base;
    const word = Math.floor(bit / 32);
    const mask = 1 << (bit & 31);
    if (word < this.#words.length && (this.#words[word]! & mask) !== 0) {
      this.#words[word]! &= ~mask;
      this.#count--;
      this.#version++;
    }
    return this;
  }

  clear(): this {
    this.#check(false);
    this.#version++;
    this.#empty();
    return this;
  }

  /**
   * Makes the set read-only, in place: adding, deleting, or clearing rows
   * throws from then on. Selections freeze the sets they hold.
   */
  freeze(): this {
    // A flag, not Object.freeze: a frozen object takes another hidden class,
    // which every reader of row sets would then see as well.
    this.#frozen = true;
    return this;
  }

  /**
   * A set of the same rows to change, apart from this one (which may be
   * frozen): of the table's rows now, so empty after a reset.
   */
  copy(): RowSet<S> {
    const copy = new RowSet(this.source);
    if (!this.current) return copy;
    if (this.#sparse) copy.#sparse = this.#sparse.copy();
    else {
      this.#trim();
      // Words up to the last member's: room to grow is the copy's to make.
      let used = this.#words.length;
      while (used > 0 && this.#words[used - 1] === 0) used--;
      copy.#base = this.#base;
      copy.#words = this.#words.slice(0, used);
      copy.#count = this.#count;
    }
    return copy;
  }

  /** The positions of the members, ascending. */
  positions(): Uint32Array {
    if (!this.current) return new Uint32Array(0);
    if (this.#sparse) return this.#sparse.positions();
    this.#trim();
    const out = new Uint32Array(this.#count);
    const { source, generation } = this;
    const first = source.identity(0);
    // Identities ascend: where the first and last are as far apart as the
    // rows, they run on one by one, and bits give positions themselves.
    // Asking the table for each member took twice as long.
    const last = source.length - 1;
    const runs = source.identity(last) - first === last;
    let n = 0;
    for (let word = 0; word < this.#words.length; word++) {
      let bits = this.#words[word]!;
      while (bits !== 0) {
        const low = bits & -bits;
        const identity = this.#base + word * 32 + (31 - Math.clz32(low));
        out[n++] = runs ? identity - first : source.positionOf(identity, generation);
        bits ^= low;
      }
    }
    return out;
  }

  /**
   * Adds `count` rows, checked already: those at `positions`, or without
   * them the rows from `start` on. The loops read positions themselves:
   * through a callback, adding half of 100k rows took three times as long.
   */
  #add(count: number, positions: ArrayLike<number> | null, start: number): this {
    const { source } = this;
    if (this.#sparse) {
      if (count > 0) this.#version++;
      this.#sparse.add(
        Float64Array.from({ length: count }, (_, i) =>
          source.identity(positions ? positions[i]! : start + i),
        ),
      );
      return this;
    }
    this.#trim();
    if (count === 0) return this;
    this.#version++;
    let highest = -1;
    for (let i = 0; i < count; i++) {
      const identity = source.identity(positions ? positions[i]! : start + i);
      if (identity > highest) highest = identity;
    }
    const base = this.#base;
    this.#reserve(highest - base + 1);
    const words = this.#words;
    for (let i = 0; i < count; i++) {
      const bit = source.identity(positions ? positions[i]! : start + i) - base;
      const word = Math.floor(bit / 32);
      const mask = 1 << (bit & 31);
      if ((words[word]! & mask) === 0) {
        words[word]! |= mask;
        this.#count++;
      }
    }
    return this;
  }

  #empty() {
    const { source } = this;
    this.#sparse = (source as { sparseRows?(): SparseRows }).sparseRows?.();
    this.#words = new Uint32Array(0);
    const first = this.#sparse ? 0 : source.identity(0);
    this.#base = first - (first % 32);
    this.#count = 0;
  }

  #check(current = true) {
    if (this.#frozen)
      throw new Error(
        "RowSet: the set is frozen, as selections hold it; change a copy, rows.copy()",
      );
    if (current && !this.current)
      throw new Error("The table was reset after this row set was made");
  }

  #positions(start: number, end: number, length = this.source.length) {
    if (!(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= length))
      throw new RangeError(`Rows ${start} to ${end} are not in the table's ${length} rows`);
  }

  #reserve(bits: number) {
    const words = Math.ceil(bits / 32);
    if (words <= this.#words.length) return;
    const grown = new Uint32Array(Math.max(words, Math.ceil(this.#words.length * 1.5)));
    grown.set(this.#words);
    this.#words = grown;
  }

  /** Forgets rows dropped from the table, moving the bits down. */
  #trim() {
    // Rows are dropped from the front: the first row's identity is the lowest kept.
    const first = this.source.identity(0);
    const dropped = first - this.#base;
    if (dropped <= 0) return;
    const words = Math.floor(dropped / 32);
    if (words >= this.#words.length) {
      this.#empty();
      return;
    }
    if (words > 0) {
      for (let word = 0; word < words; word++) this.#count -= popcount(this.#words[word]!);
      this.#words.copyWithin(0, words);
      this.#words.fill(0, this.#words.length - words);
      this.#base += words * 32;
    }
    // Rows dropped from the first word still kept.
    const below = first - this.#base;
    if (below > 0) {
      const mask = (1 << below) - 1;
      this.#count -= popcount(this.#words[0]! & mask);
      this.#words[0]! &= ~mask;
    }
  }
}

export function popcount(word: number): number {
  let n = word - ((word >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
