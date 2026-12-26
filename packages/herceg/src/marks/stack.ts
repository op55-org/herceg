import type { NumericArray } from "../data/column.ts";
import type { Table } from "../data/table.ts";
import { MinMaxIndex, type RangeIndex } from "../lod/minmax-index.ts";
import type { fillLayers } from "./stack-offset.ts";
import { INDEXED_POINTS } from "./trace.ts";

/**
 * Whose layers stack. Both stack positive values up and negative ones down
 * from zero, at each row. A missing value draws nothing: in an "area"
 * stack it stands at the positive total, counting as zero there, so that
 * the layer's edges break at it; in a "bar" stack it has no base.
 */
export type StackKind = "area" | "bar";

/** Each layer's tops and bases, row by row: views valid until the next update. */
export interface StackedLayers {
  /** Top of each layer; NaN where the layer draws nothing. */
  tops: Float64Array[];
  /** Bottom of each layer; for "area" stacks the first has none (zero, as it always is). */
  bases: (Float64Array | undefined)[];
  /** Layer indices in geometric order. */
  order?: readonly number[];
  /** Visible totals for fill readings, shared across layers. */
  totals?: Float64Array | undefined;
  /** Min/max indexes of each layer's top and bottom, for stacks long enough to need them. */
  indexes: { top: RangeIndex; bottom: RangeIndex | undefined }[] | undefined;
}

/** What a stack reads of its table: where its rows are, and what changed. */
type Rows = Pick<Table, "rowOffset" | "length" | "version" | "modifiedVersion" | "generation">;

const GROWTH = 1.5;
const MIN_CAPACITY = 64;
/** Scratch totals longer than this are not kept between updates. */
const RETAINED = 1 << 16;

// Stacks keep their buffers as tables keep columns: live entries in
// `[start, start + length)` of buffers with room to grow, so appends write
// past the end and drops from the front move the start. What the entries
// are (rows by identity, positions along x) is each stack's own.

type Buffer = Float64Array | Int32Array;

/** Room for `count` entries and the appends to come: 1.5 times as many, at least 64. */
export function capacityFor(count: number): number {
  return Math.max(MIN_CAPACITY, Math.ceil(count * GROWTH));
}

/** A buffer of `capacity` entries holding `buffer[start, start + length)` at its front. */
export function moved<T extends Buffer>(
  buffer: T,
  start: number,
  length: number,
  capacity: number,
): T {
  const next = new (buffer.constructor as new (length: number) => T)(capacity);
  next.set(buffer.subarray(start, start + length));
  return next;
}

/**
 * Makes room for `count` entries after the `length` live ones at `start`
 * of `buffers` (all of one capacity), as tables do: by moving them to the
 * front when that leaves a third of the room free, else into buffers 1.5
 * times as large as needed. Returns the buffers, live entries now at 0, or
 * undefined when the entries fit where they are.
 */
export function makeRoom<T extends Buffer>(
  buffers: T[],
  start: number,
  length: number,
  count: number,
): T[] | undefined {
  const required = length + count;
  const capacity = buffers[0]?.length ?? 0;
  if (start + required <= capacity) return undefined;
  if (required * GROWTH <= capacity) {
    for (const buffer of buffers) buffer.copyWithin(0, start, start + length);
    return buffers;
  }
  const grown = Math.ceil(required * GROWTH);
  return buffers.map((buffer) => moved(buffer, start, length, grown));
}

/**
 * Smaller buffers for the `length` live entries at `start` (and `count`
 * more to come) once drops leave them less than a quarter full, as tables
 * shrink theirs, so a window that shrinks gives memory back; undefined
 * while they stay.
 */
export function shrunk<T extends Buffer>(
  buffers: T[],
  start: number,
  length: number,
  count = 0,
): T[] | undefined {
  const capacity = buffers[0]?.length ?? 0;
  if (capacity <= MIN_CAPACITY || (length + count) * 4 >= capacity) return undefined;
  const smaller = capacityFor(length + count);
  return buffers.map((buffer) => moved(buffer, start, length, smaller));
}

/** An index over a whole buffer, answering by the positions of its `length` live values from `start` on. */
export function liveIndex(
  index: MinMaxIndex,
  buffer: Float64Array,
  start: number,
  length: number,
): RangeIndex {
  return {
    length,
    gapShare: index.gapShare,
    query: (_values, from, to, out) => {
      index.query(buffer, start + from, start + to, out);
      if (out.low >= 0) out.low -= start;
      if (out.high >= 0) out.high -= start;
      return out;
    },
  };
}

/**
 * Stacked layers of fields sharing a table's rows, kept current as the
 * table streams: appended rows are stacked on their own and dropped rows
 * leave from the front, so a tick costs as much as the rows it adds. Any
 * other change (values replaced in place, a reset, layers shown or hidden)
 * stacks every row again. The stack owns its buffers, laid out like the
 * table's: live rows in `[start, start + length)` of a buffer with room to
 * grow.
 */
export class RowStack {
  readonly #kind: StackKind;
  readonly #offset:
    | {
        resolve: typeof fillLayers;
        fill?: boolean;
        global?: boolean;
      }
    | undefined;
  #layerOrder: number[] = [];
  #table: Rows | undefined;
  #version = -1;
  #generation = -1;
  #signature = "";
  #places: object | undefined;
  /** Table row identity (`rowOffset`) of the first live row. */
  #rowOffset = 0;
  #start = 0;
  #length = 0;
  #tops: Float64Array[] = [];
  #bases: Float64Array[] = [];
  #totals: Float64Array | undefined;
  /** Indexes over the whole buffers, from position 0, once the stack is long. */
  #topIndexes: MinMaxIndex[] | undefined;
  #baseIndexes: MinMaxIndex[] | undefined;
  readonly #indexed: boolean;
  /** Running totals of the rows being stacked, up and down from zero. */
  #up = new Float64Array(0);
  #down = new Float64Array(0);

  /** With `indexed`, long stacks keep min/max indexes of their tops and bases for extents and tracing. */
  constructor(
    kind: StackKind,
    {
      indexed = false,
      offset,
    }: {
      indexed?: boolean;
      /** A mark supplies its offset; global offsets rebuild after window changes. */
      offset?: { resolve: typeof fillLayers; fill?: boolean; global?: boolean };
    } = {},
  ) {
    this.#kind = kind;
    this.#offset = offset;
    this.#indexed = indexed;
  }

  /**
   * The stack of `layers` (each a field's values for the table's live rows;
   * undefined for a hidden layer, which stacks as zero) as of the table's
   * current version. `signature` names which layers are shown. Offsets
   * over a view's `rows` take those rows alone, in their order: rows a
   * view leaves out neither count nor stand.
   */
  update(
    table: Rows,
    layers: readonly (NumericArray | undefined)[],
    signature: string,
    positions?: NumericArray,
    places?: object,
    rows?: Uint32Array,
  ): StackedLayers {
    try {
      return this.#update(table, layers, signature, positions, places, rows);
    } catch (error) {
      this.clear();
      throw error;
    }
  }

  #update(
    table: Rows,
    layers: readonly (NumericArray | undefined)[],
    signature: string,
    positions?: NumericArray,
    places?: object,
    rows?: Uint32Array,
  ): StackedLayers {
    const end = table.rowOffset + table.length;
    const current =
      this.#table === table &&
      this.#signature === signature &&
      this.#places === places &&
      this.#generation === table.generation;
    if (
      !current ||
      table.modifiedVersion > this.#version ||
      layers.length !== this.#tops.length ||
      (table.version !== this.#version && (this.#offset?.global || rows))
    ) {
      this.#rebuild(table, layers, signature, positions, rows);
    } else if (this.#version !== table.version) {
      // Rows before the table's first are gone; rows past the stack's last are new.
      const dropped = Math.min(this.#length, Math.max(0, table.rowOffset - this.#rowOffset));
      this.#start += dropped;
      this.#length -= dropped;
      this.#rowOffset += dropped;
      if (dropped > 0) this.#shrink();
      const appended = end - (this.#rowOffset + this.#length);
      if (this.#rowOffset !== table.rowOffset || appended < 0)
        this.#rebuild(table, layers, signature, positions);
      else if (appended > 0) {
        this.#reserve(appended);
        const from = table.length - appended;
        this.#stack(
          layers,
          from,
          table.length,
          this.#start + this.#length,
          positions?.subarray(from),
        );
        this.#length += appended;
        const end = this.#start + this.#length;
        this.#topIndexes?.forEach((index, l) => {
          index.extend(this.#tops[l]!, end);
        });
        this.#baseIndexes?.forEach((index, l) => {
          index.extend(this.#bases[l]!, end);
        });
      }
      this.#version = table.version;
    }
    this.#places = places;
    const view = (buffer: Float64Array) => buffer.subarray(this.#start, this.#start + this.#length);
    const live = (index: MinMaxIndex, buffer: Float64Array) =>
      liveIndex(index, buffer, this.#start, this.#length);
    const first = this.#kind === "area" && !this.#offset ? 0 : -1;
    return {
      order: this.#layerOrder,
      totals: this.#totals && view(this.#totals),
      tops: this.#tops.map(view),
      bases: this.#bases.map((buffer, i) => (i === first ? undefined : view(buffer))),
      indexes: this.#indexes()
        ? this.#tops.map((top, l) => ({
            top: live(this.#topIndexes![l]!, top),
            bottom: l === first ? undefined : live(this.#baseIndexes![l]!, this.#bases[l]!),
          }))
        : undefined,
    };
  }

  /** Whether the stack keeps indexes now; builds them when it first does. */
  #indexes(): boolean {
    if (!this.#indexed || this.#length < INDEXED_POINTS) {
      this.#topIndexes = undefined;
      this.#baseIndexes = undefined;
      return false;
    }
    const end = this.#start + this.#length;
    this.#topIndexes ??= this.#tops.map((buffer) => new MinMaxIndex(buffer, end));
    this.#baseIndexes ??= this.#bases.map((buffer) => new MinMaxIndex(buffer, end));
    return true;
  }

  #rebuild(
    table: Rows,
    layers: readonly (NumericArray | undefined)[],
    signature: string,
    positions?: NumericArray,
    rows?: Uint32Array,
  ) {
    const length = table.length;
    const capacity = capacityFor(length);
    const held = this.#tops[0]?.length ?? 0;
    const reuse =
      this.#offset !== undefined &&
      this.#table === table &&
      this.#signature === signature &&
      layers.length === this.#tops.length &&
      held >= length &&
      held <= 4 * capacity;
    if (!reuse) {
      this.#tops = layers.map(() => new Float64Array(capacity));
      this.#bases = layers.map(() => new Float64Array(capacity));
      this.#totals = this.#offset?.fill ? new Float64Array(capacity) : undefined;
    }
    this.#topIndexes = undefined;
    this.#baseIndexes = undefined;
    this.#table = table;
    this.#signature = signature;
    this.#version = table.version;
    this.#generation = table.generation;
    this.#rowOffset = table.rowOffset;
    this.#start = 0;
    this.#length = length;
    if (rows && this.#offset) this.#offsetRows(layers, rows, positions);
    else this.#stack(layers, 0, length, 0, positions);
  }

  /**
   * Offsets a view's `rows` among themselves: their values gathered in the
   * view's order, offset, and put back by row; other rows have no place.
   */
  #offsetRows(
    layers: readonly (NumericArray | undefined)[],
    rows: Uint32Array,
    positions?: NumericArray,
  ) {
    const gather = (values: NumericArray | undefined) =>
      Float64Array.from(rows).map((row) => {
        const value = values ? values[row]! : 0;
        return Number.isFinite(value) ? value : Number.NaN;
      });
    const tops = layers.map(gather);
    const bases = layers.map(() => new Float64Array(rows.length));
    const totals = this.#totals && new Float64Array(rows.length);
    this.#layerOrder = this.#offset!.resolve(tops, bases, positions && gather(positions), totals);
    const put = (into: Float64Array, from: Float64Array) => {
      into.fill(Number.NaN, 0, this.#length);
      rows.forEach((row, i) => {
        into[row] = from[i]!;
      });
    };
    for (const [l, top] of tops.entries()) put(this.#tops[l]!, top);
    for (const [l, base] of bases.entries()) put(this.#bases[l]!, base);
    if (totals) put(this.#totals!, totals);
  }

  /** Moves the live rows into smaller buffers once drops leave them less than a quarter full. */
  #shrink() {
    const smaller = shrunk(
      [...this.#tops, ...this.#bases, ...(this.#totals ? [this.#totals] : [])],
      this.#start,
      this.#length,
    );
    if (!smaller) return;
    this.#split(smaller);
    this.#start = 0;
    this.#topIndexes = undefined;
    this.#baseIndexes = undefined;
  }

  /** Takes back buffers given out as tops then bases. */
  #split(buffers: Float64Array[]) {
    const count = this.#tops.length;
    this.#tops = buffers.slice(0, count);
    this.#bases = buffers.slice(count, 2 * count);
    if (this.#totals) this.#totals = buffers[2 * count]!;
  }

  /** Lets go of every buffer; the next update stacks every row again. */
  clear(): void {
    if (!this.#table) return;
    this.#table = undefined;
    this.#tops = [];
    this.#bases = [];
    this.#totals = undefined;
    this.#topIndexes = undefined;
    this.#baseIndexes = undefined;
    this.#up = new Float64Array(0);
    this.#down = new Float64Array(0);
    this.#length = 0;
  }

  /** Makes room for `count` rows after the live ones. */
  #reserve(count: number) {
    const room = makeRoom(
      [...this.#tops, ...this.#bases, ...(this.#totals ? [this.#totals] : [])],
      this.#start,
      this.#length,
      count,
    );
    if (!room) return;
    // Rows move, so indexes over buffer positions are built again.
    this.#topIndexes = undefined;
    this.#baseIndexes = undefined;
    this.#split(room);
    this.#start = 0;
  }

  /** Stacks table rows `[from, to)` into buffer positions from `at`. */
  #stack(
    layers: readonly (NumericArray | undefined)[],
    from: number,
    to: number,
    at: number,
    positions?: NumericArray,
  ) {
    const count = to - from;
    if (this.#offset) {
      layers.forEach((values, l) => {
        for (let i = 0; i < count; i++) {
          const value = values ? values[from + i]! : 0;
          this.#tops[l]![at + i] = Number.isFinite(value) ? value : Number.NaN;
        }
      });
      const view = (buffer: Float64Array) => buffer.subarray(at, at + count);
      this.#layerOrder = this.#offset.resolve(
        this.#tops.map(view),
        this.#bases.map(view),
        positions,
        this.#totals && view(this.#totals),
      );
      return;
    }
    const bar = this.#kind === "bar";
    // Rebuilds of long stacks use scratch as long as the table, which is
    // not kept; streaming ticks reuse a short one.
    const up = this.#up.length >= count ? this.#up.fill(0, 0, count) : new Float64Array(count);
    const down =
      this.#down.length >= count ? this.#down.fill(0, 0, count) : new Float64Array(count);
    if (count <= RETAINED) {
      this.#up = up;
      this.#down = down;
    }
    layers.forEach((values, l) => {
      const top = this.#tops[l]!;
      const base = this.#bases[l]!;
      for (let i = 0; i < count; i++) {
        const p = at + i;
        const value = values ? values[from + i]! : 0;
        if (!Number.isFinite(value)) {
          top[p] = Number.NaN;
          base[p] = bar ? Number.NaN : up[i]!;
          continue;
        }
        if (value < 0) {
          base[p] = down[i]!;
          down[i]! += value;
          top[p] = down[i]!;
        } else {
          base[p] = up[i]!;
          up[i]! += value;
          top[p] = up[i]!;
        }
      }
    });
  }
}
