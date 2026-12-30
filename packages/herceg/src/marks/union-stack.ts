// Stacked areas from long data: the series a field splits rows into,
// stacked on the union of their x positions, and kept current as their
// table streams. Areas of several fields sharing rows stack row by row
// (RowStack in stack.ts) instead.

import { bisect, lowerBound, upperBound } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import type { MovingRows } from "../data/ordered.ts";
import type { Table } from "../data/table.ts";
import { MinMaxIndex } from "../lod/minmax-index.ts";
import type { AreaStack, StackGaps, StackOrder, StackSupport } from "../spec/spec.ts";
import type { MarkRows } from "./rows.ts";
import type { LayerEdges } from "./series.ts";
import { capacityFor, liveIndex, makeRoom, shrunk } from "./stack.ts";
import { offsetLayers, requireContribution } from "./stack-offset.ts";
import { INDEXED_POINTS } from "./trace.ts";

/**
 * One series of the stack: its rows (ascending table positions), whether
 * it is shown, and which of the stack's value columns it reads (`column`,
 * the first by default). Layers of one column hold disjoint rows; layers
 * of different columns may share rows (a pair's value fields over one
 * category's rows), whose tops and bases each column keeps apart.
 */
export interface StackLayer {
  readonly name: string;
  readonly rows: Uint32Array;
  readonly shown: boolean;
  readonly column?: number | undefined;
}

/** The stack as of one table version: views valid until the next update. */
export interface UnionLayers {
  /**
   * Each row's stacked top and bottom, by value column and table position,
   * where the row's layer of that column is drawn at it; NaN for rows of
   * hidden layers and rows without x.
   */
  tops: Float64Array[];
  bases: Float64Array[];
  totals?: Float64Array | undefined;
  /**
   * What each row reads as, by value column and table position, for columns
   * some layer has several rows of at one x: their sum there, else its value.
   */
  sums: (Float64Array | undefined)[];
  /** Each layer's edges, aligned on the shown layers' x; undefined for hidden layers. */
  edges: (LayerEdges | undefined)[];
}

/**
 * Which rows of a layer are drawn and which neighbors connect, as a mark's
 * `continuity` says (marks/features/continuity.ts).
 */
export interface Connections {
  drawn(row: number): boolean;
  joins(a: number, xa: number, b: number, xb: number): boolean;
  /**
   * False where `where` tests rows, which trims layers (rows anywhere in a
   * series not in x order may be taken in later); true or undefined else.
   */
  readonly picks?: boolean | undefined;
}

/** A layer's run of positions it has no row at, read once for all of them: see `gapOf`. */
interface Gap {
  /** Where its rows after the run start, in its order. */
  readonly next: number;
  /** Whether the rows either side connect. */
  readonly joined: boolean;
  /** The positions either side, and what the layer's rows there add up to. */
  readonly from: number;
  readonly to: number;
  readonly before: number;
  readonly after: number;
}

/** What layers count as where they have no row (`gaps`), where the stack stands, and which rows connect. */
export interface StackRules {
  gaps: StackGaps;
  support: StackSupport;
  continuity?: Connections | undefined;
}

/**
 * What a stack reads of its table: where its rows are, and what changed,
 * with where an ordered table moved rows.
 */
type Rows = Pick<Table, "rowOffset" | "length" | "version" | "modifiedVersion" | "generation"> &
  Partial<MovingRows>;

/** What stacks follow of a view's rows, one per answer: rows the stack takes anew. */
const answers = new WeakMap<MarkRows, Rows>();

/** A view's rows in table order as stacks follow them: its table's changes, generations by query. */
interface Followed {
  readonly rows: Rows;
  query: number;
  table: number;
  generation: number;
}

/** What stacks follow of views' rows in table order, by view. */
const followed = new WeakMap<object, Followed>();

/** The rows stacks follow of `view`, a view of `table` in table order. */
function followedRows(view: object, table: Table, query: number): Followed {
  const moving = table as Partial<MovingRows>;
  const state: Followed = {
    rows: {
      get rowOffset() {
        return table.rowOffset;
      },
      get length() {
        return table.length;
      },
      get version() {
        return table.version;
      },
      get modifiedVersion() {
        return table.modifiedVersion;
      },
      get generation() {
        return state.generation;
      },
      changedFrom: (version) => moving.changedFrom?.(version),
    },
    query,
    table: table.generation,
    generation: 0,
  };
  followed.set(view, state);
  return state;
}

/**
 * What a stack of a mark's rows follows: their table; for a view whose
 * rows are in table order (no sort), the table's changes, in a generation
 * a new query, restriction, or reset ends; for a sorted view's rows, a
 * state of their own, so the stack is made again whenever they change, as
 * a table of those rows would be.
 */
export function stackedRows(rows: MarkRows): Rows {
  const { view, table } = rows;
  if (!view) return table;
  if (!view.query.sort?.length) {
    const state = followed.get(view) ?? followedRows(view, table as Table, view.queryRevision);
    if (state.query !== view.queryRevision || state.table !== table.generation) {
      state.query = view.queryRevision;
      state.table = table.generation;
      state.generation++;
    }
    return state.rows;
  }
  let state = answers.get(rows);
  if (!state) {
    state = {
      rowOffset: 0,
      length: rows.table.length,
      version: 0,
      modifiedVersion: 0,
      generation: 0,
    };
    answers.set(rows, state);
  }
  return state;
}

/**
 * Shown layers stacked on every x any of them has a row at, in layer order
 * (the first nearest zero): positive values up from zero and negative ones
 * down, so a layer whose sign changes moves between the two stacks. A
 * layer without a row at such an x counts as zero there, or with
 * "interpolate" as the straight line between its rows on either side
 * (zero beyond its ends); a missing value draws nothing and counts as zero
 * above, as in stacks of fields. Several rows of a layer at one x add up:
 * each that has a value and is drawn stands at the layer's edges there, and
 * reads as their sum (`sums`). Layers whose x does not ascend (or is
 * missing at some row) are stacked through their rows sorted by x.
 *
 * The stack has no support (its edges are missing in every layer) where a
 * layer's run of connected rows breaks (between rows its `continuity`
 * does not connect, and at rows it leaves out), and with "intersection"
 * support before a layer's first row and after its last. Where a layer's
 * run ends at one position and another starts at the next, an entry with
 * missing edges follows the first, at its x: drawing, inspection, and
 * extents read the gap as they read missing values.
 *
 * As the table streams, appended rows restack the positions from where
 * they change the stack (their first x, or their layer's previous last x
 * with "interpolate", "intersection", or `continuity`) to the end, and rows a rolling window drops
 * restack the positions up to the first x their layers keep; positions in
 * between stay. Anything else (values replaced in place, a reset, layers
 * shown, hidden, or added, rows out of order, or both ends overlapping)
 * stacks every row again. Positions live in buffers laid out like table
 * columns, and long stacks keep min/max indexes of their edges.
 */
export class UnionStack {
  #table: Rows | undefined;
  #version = -1;
  #modified = -1;
  #generation = -1;
  #signature = "";
  #places: object | undefined;
  #rules: StackRules = { gaps: "zero", support: "union" };
  readonly #mode: AreaStack;
  readonly #order: StackOrder;
  #layerOrder: number[] = [];

  constructor(mode: AreaStack = true, order: StackOrder = "input") {
    this.#mode = mode;
    this.#order = order;
  }

  get #shifted(): boolean {
    return this.#mode !== true || this.#order !== "input";
  }
  /** Every shown layer's rows ascend in x, with every x present: changes can restack in part. */
  #direct = false;
  /**
   * Per shown layer whose rows do not ascend in x: its rows in x order,
   * which it stacked through, kept for pickers until the next build.
   */
  #sorted: (Uint32Array | undefined)[] = [];
  /** Row identities of the live rows at the last update: from `#offset` up to `#end`. */
  #offset = 0;
  #end = 0;
  /** Per shown layer: its first and last rows' identities, at the last update. */
  #first = new Float64Array(0);
  #last = new Float64Array(0);

  /** Union x, layer tops, and bases (ordinary stacks omit the first); fill adds totals. */
  #buffers: Float64Array[] = [];
  #shown = 0;
  #start = 0;
  #length = 0;
  #topIndexes: MinMaxIndex[] | undefined;
  #bottomIndexes: MinMaxIndex[] | undefined;

  /**
   * Each row's top and bottom, by value column and row identity: live rows
   * at `[#rowStart, #rowStart + length)`.
   */
  #rowTops: Float64Array[] = [];
  #rowBases: Float64Array[] = [];
  /** Per shown layer: the value column it reads, whose rows' tops and bases it writes. */
  #columns: number[] = [];
  #rowTotals: Float64Array | undefined;
  /** What each row reads as (see `UnionLayers.sums`), as `#rowTops` is laid out. */
  #rowSums: (Float64Array | undefined)[] = [];
  #rowStart = 0;

  /** Merge scratch, per shown layer. */
  #cursor = new Int32Array(0);
  #stop = new Int32Array(0);
  #count = new Int32Array(0);

  /**
   * The stack of `layers` (in stacking order) over `x` and the value
   * columns `values` (the table's columns), as of its current version.
   */
  update(
    table: Rows,
    x: NumericArray,
    values: readonly NumericArray[],
    layers: readonly StackLayer[],
    rules: StackRules,
    places?: object,
  ): UnionLayers {
    try {
      return this.#update(table, x, values, layers, rules, places);
    } catch (error) {
      this.clear();
      throw error;
    }
  }

  #update(
    table: Rows,
    x: NumericArray,
    values: readonly NumericArray[],
    layers: readonly StackLayer[],
    rules: StackRules,
    places?: object,
  ): UnionLayers {
    const signature = JSON.stringify([
      rules.gaps,
      rules.support,
      values.length,
      layers.map(({ name, shown, column }) => [name, shown, column ?? 0]),
    ]);
    const visible = layers.filter((layer) => layer.shown);
    const shown = visible.map((layer) => layer.rows);
    this.#columns = visible.map((layer) => layer.column ?? 0);
    // Each shown layer's values.
    const y = visible.map((layer) => values[layer.column ?? 0]!);
    // The first row identity that is not a row stacked before: past the
    // last, or where an ordered table moved rows since; -1 when unknown.
    let changed = this.#end;
    if (this.#modified !== table.modifiedVersion) {
      const from = table.changedFrom?.(this.#version);
      changed = from === undefined ? -1 : Math.min(changed, table.rowOffset + from);
    }
    const current =
      this.#table === table &&
      this.#signature === signature &&
      this.#places === places &&
      this.#rules.continuity === rules.continuity &&
      this.#generation === table.generation &&
      changed >= 0;
    // Layers stacked in a sorted order of their own restack whenever rows change.
    if (
      !current ||
      (this.#version !== table.version &&
        !(
          this.#direct &&
          this.#mode !== "wiggle" &&
          this.#order === "input" &&
          this.#follow(table, x, y, shown, changed)
        ))
    )
      this.#rebuild(table, x, y, shown, signature, rules, values.length);
    this.#places = places;
    return this.#output(table, layers);
  }

  /** Bytes the stack's buffers hold: its edges, its rows' tops and bases, and indexes not counted. */
  get byteLength(): number {
    let bytes = 0;
    for (const buffer of [...this.#rowBuffers, ...this.#buffers]) bytes += buffer.byteLength;
    return bytes;
  }

  /** The buffers of rows' edges: their tops, their bases, a filled stack's totals, and columns' sums. */
  get #rowBuffers(): Float64Array[] {
    const some = [this.#rowTotals, ...this.#rowSums].filter((buffer) => buffer !== undefined);
    return [...this.#rowTops, ...this.#rowBases, ...some];
  }

  /** Lets go of every buffer; the next update stacks every row again. */
  clear(): void {
    if (!this.#table) return;
    this.#table = undefined;
    this.#buffers = [];
    this.#sorted = [];
    this.#rowTops = [];
    this.#rowBases = [];
    this.#rowTotals = undefined;
    this.#rowSums = [];
    this.#topIndexes = undefined;
    this.#bottomIndexes = undefined;
    this.#length = 0;
  }

  #rebuild(
    table: Rows,
    x: NumericArray,
    y: readonly NumericArray[],
    shown: readonly Uint32Array[],
    signature: string,
    rules: StackRules,
    columns: number,
  ) {
    // The same layers stack again in the buffers they had, when those fit,
    // so stacks whose values change every tick do not allocate every tick.
    // Others (another chart's hidden series, say) get new ones: a chart
    // sharing the mark still reads the old.
    const reuse = this.#table === table && this.#signature === signature;
    this.#table = table;
    this.#signature = signature;
    this.#rules = rules;
    this.#shown = shown.length;
    this.#sorted = shown.map((rows) => (ascends(x, rows) ? undefined : sortedByX(x, rows)));
    this.#direct = this.#sorted.every((order) => order === undefined);
    const orders = shown.map((rows, l) => this.#sorted[l] ?? rows);
    const length = table.length;
    if (!reuse || this.#rowTops.length !== columns || !fits(this.#rowTops[0]!.length, length)) {
      const capacity = capacityFor(length);
      this.#rowTops = Array.from({ length: columns }, () => new Float64Array(capacity));
      this.#rowBases = Array.from({ length: columns }, () => new Float64Array(capacity));
      this.#rowTotals = this.#mode === "fill" ? new Float64Array(capacity) : undefined;
    }
    this.#rowSums = [];
    for (const buffer of this.#rowBuffers) buffer.fill(Number.NaN, 0, length);
    this.#rowStart = 0;
    this.#stackAll(x, y, orders, reuse);
    this.#remember(table, shown);
  }

  /**
   * `layers` stacked from scratch, for facet panels, whose rows do not
   * stream as a group's do: their rows' tops and bases are written into
   * `tops`, `bases`, and where some add up `sums` (by value column and table
   * position), which panels of disjoint rows share, and nothing is kept for
   * a next update.
   */
  static once(
    x: NumericArray,
    values: readonly NumericArray[],
    layers: readonly StackLayer[],
    rules: StackRules,
    tops: Float64Array[],
    bases: Float64Array[],
    sums: (Float64Array | undefined)[],
    mode: AreaStack = true,
    order: StackOrder = "input",
    totals?: Float64Array,
  ): (LayerEdges | undefined)[] {
    const stack = new UnionStack(mode, order);
    stack.#rules = rules;
    stack.#rowTops = tops;
    stack.#rowBases = bases;
    stack.#rowSums = sums;
    stack.#rowTotals = totals;
    const visible = layers.filter((layer) => layer.shown);
    const shown = visible.map(({ rows }) => rows);
    stack.#columns = visible.map((layer) => layer.column ?? 0);
    stack.#sorted = shown.map((rows) => (ascends(x, rows) ? undefined : sortedByX(x, rows)));
    stack.#stackAll(
      x,
      visible.map((layer) => values[layer.column ?? 0]!),
      shown.map((rows, l) => stack.#sorted[l] ?? rows),
    );
    return stack.#edges(layers, false);
  }

  /**
   * Stacks every position of layers whose rows in x order are `orders`: in
   * new buffers, or with `reuse` in the old ones if they fit.
   */
  #stackAll(
    x: NumericArray,
    y: readonly NumericArray[],
    orders: readonly Uint32Array[],
    reuse = false,
  ) {
    this.#shown = orders.length;
    // Room for a position per row of its longest layer; more is made as they are found.
    const longest = Math.max(0, ...orders.map((order) => order.length));
    const buffers = Math.max(
      1,
      2 * this.#shown + Number(this.#shifted) + Number(this.#mode === "fill"),
    );
    if (!reuse || this.#buffers.length !== buffers || this.#buffers[0]!.length < longest) {
      const capacity = capacityFor(longest);
      this.#buffers = Array.from({ length: buffers }, () => new Float64Array(capacity));
    }
    this.#start = 0;
    this.#length = 0;
    this.#topIndexes = undefined;
    this.#bottomIndexes = undefined;
    this.#length = this.#merge(x, y, orders, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
    // Buffers kept from before give back what the union no longer needs.
    const smaller = shrunk(this.#buffers, 0, this.#length);
    if (smaller) this.#buffers = smaller;
  }

  /**
   * Brings the stack up to date with rows appended and dropped since the
   * last update, restacking only the positions they change; false when it
   * cannot, and every row must be stacked again.
   */
  #follow(
    table: Rows,
    x: NumericArray,
    y: readonly NumericArray[],
    shown: readonly Uint32Array[],
    changed: number,
  ): boolean {
    const offset = table.rowOffset;
    const end = offset + table.length;
    // Identities only move forward, and some rows from before must remain.
    if (offset < this.#offset || end < this.#end || offset >= changed) return false;
    const { gaps, support, continuity } = this.#rules;
    // Rows reach back to their layer's previous last x where they bridge the positions since.
    const back = gaps === "interpolate" || support === "intersection" || continuity !== undefined;
    // Positions from `from` on change with appended rows; up to `until`, with dropped ones.
    let from = Number.POSITIVE_INFINITY;
    let until = Number.NEGATIVE_INFINITY;
    for (const [l, rows] of shown.entries()) {
      const first = lowerBound(rows, changed - offset);
      if (first === 0) return false;
      // A layer's rows before the change are those it had, and rows `where`
      // left out at its end, which it takes once it goes on past them
      // (anywhere in a series not in x order): they ascend, and restack from
      // its last row before.
      const last = this.#last[l]!;
      const before = last < changed ? lowerBound(rows, last - offset) : first - 1;
      const positionOf = (k: number) => x[rows[k]!]!;
      let previous = -Infinity;
      for (let k = continuity?.picks === false ? 0 : before; k < rows.length; k++) {
        const value = x[rows[k]!]!;
        if (!(value >= previous && Number.isFinite(value))) return false;
        previous = value;
      }
      if (first < rows.length) {
        let k = back ? before : first;
        // A row added to its layer's last position changes what leads there too.
        if (back && positionOf(k) === positionOf(first))
          k = Math.max(0, rowBound(x, rows, positionOf(k), false) - 1);
        from = Math.min(from, positionOf(k));
      }
      if (this.#first[l]! < offset) {
        // As does one dropped from its first, what leads from there.
        const k = back ? rowBound(x, rows, positionOf(0), true) : 0;
        until = Math.max(until, positionOf(Math.min(k, rows.length - 1)));
      }
    }
    if (until >= from) return false;
    this.#followRows(offset - this.#offset, changed - offset, table.length);
    if (until > Number.NEGATIVE_INFINITY && !this.#restackHead(x, y, shown, until)) return false;
    if (from < Number.POSITIVE_INFINITY) this.#restackTail(x, y, shown, from);
    this.#remember(table, shown);
    return true;
  }

  /**
   * Drops `dropped` rows from the front of the row buffers, keeps the
   * `kept` after them, and makes room up to `length`, unstacked.
   */
  #followRows(dropped: number, kept: number, length: number) {
    this.#rowStart += dropped;
    const columns = this.#rowTops.length;
    const totals = Number(this.#rowTotals !== undefined);
    const buffers = this.#rowBuffers;
    const room =
      shrunk(buffers, this.#rowStart, kept, length - kept) ??
      makeRoom(buffers, this.#rowStart, kept, length - kept);
    if (room) {
      this.#rowTops = room.slice(0, columns);
      this.#rowBases = room.slice(columns, 2 * columns);
      if (totals) this.#rowTotals = room[2 * columns];
      let next = 2 * columns + totals;
      this.#rowSums = this.#rowSums.map((sums) => sums && room[next++]!);
      this.#rowStart = 0;
    }
    for (const buffer of room ?? buffers)
      buffer.fill(Number.NaN, this.#rowStart + kept, this.#rowStart + length);
  }

  /**
   * Restacks the positions up to x `until` (inclusive), which rows dropped
   * from the front changed: they are as many or fewer now, and end where
   * the old ones did.
   */
  #restackHead(
    x: NumericArray,
    y: readonly NumericArray[],
    shown: readonly Uint32Array[],
    until: number,
  ): boolean {
    const before = upperBound(this.#buffers[0]!, until, this.#start, this.#start + this.#length);
    const old = before - this.#start;
    // A long head costs about what stacking every row does.
    if (old * 2 > this.#length) return false;
    const end = this.#length;
    const count = this.#merge(x, y, shown, Number.NEGATIVE_INFINITY, until);
    if (count > old) return false;
    // Written past the live positions: moved to end where the old head did.
    const start = this.#start;
    const to = start + old - count;
    for (const buffer of this.#buffers) buffer.copyWithin(to, start + end, start + end + count);
    this.#start = to;
    this.#length = end - (old - count);
    this.#reindex(to, to + count);
    const smaller = shrunk(this.#buffers, this.#start, this.#length);
    if (smaller) this.#moved(smaller);
    return true;
  }

  /** Restacks the positions from x `from` (inclusive) to the end, which appended rows changed. */
  #restackTail(
    x: NumericArray,
    y: readonly NumericArray[],
    shown: readonly Uint32Array[],
    from: number,
  ) {
    const cut = lowerBound(this.#buffers[0]!, from, this.#start, this.#start + this.#length);
    this.#length = cut - this.#start;
    this.#length += this.#merge(x, y, shown, from, Number.POSITIVE_INFINITY);
    this.#reindex(cut, this.#start + this.#length);
  }

  /** Takes buffers the live positions moved into: they start at 0, and indexes start again. */
  #moved(buffers: Float64Array[]) {
    this.#buffers = buffers;
    this.#start = 0;
    this.#topIndexes = undefined;
    this.#bottomIndexes = undefined;
  }

  /** Brings indexes over the buffers up to date with positions `[from, to)` rewritten. */
  #reindex(from: number, to: number) {
    const end = this.#start + this.#length;
    const shown = this.#shown;
    this.#topIndexes?.forEach((index, l) => {
      const values = this.#buffers[1 + l]!;
      index.update(values, from, to);
      index.extend(values, end);
    });
    this.#bottomIndexes?.forEach((index, l) => {
      const values = this.#buffers[1 + shown + l]!;
      index.update(values, from, to);
      index.extend(values, end);
    });
  }

  #remember(table: Rows, shown: readonly Uint32Array[]) {
    this.#version = table.version;
    this.#modified = table.modifiedVersion;
    this.#generation = table.generation;
    this.#offset = table.rowOffset;
    this.#end = table.rowOffset + table.length;
    if (this.#first.length !== shown.length) {
      this.#first = new Float64Array(shown.length);
      this.#last = new Float64Array(shown.length);
    }
    shown.forEach((rows, l) => {
      const some = rows.length > 0;
      this.#first[l] = some ? table.rowOffset + rows[0]! : Number.POSITIVE_INFINITY;
      this.#last[l] = some ? table.rowOffset + rows[rows.length - 1]! : Number.POSITIVE_INFINITY;
    });
  }

  /**
   * Stacks the positions whose x is in [lo, hi], through each shown
   * layer's rows in x order (`orders`), writing them after the live
   * positions; returns how many it wrote. Rows of those positions get
   * their tops and bases.
   */
  #merge(
    x: NumericArray,
    y: readonly NumericArray[],
    orders: readonly Uint32Array[],
    lo: number,
    hi: number,
  ): number {
    const layers = orders.length;
    if (this.#cursor.length < layers) {
      this.#cursor = new Int32Array(layers);
      this.#stop = new Int32Array(layers);
      this.#count = new Int32Array(layers);
    }
    const cursor = this.#cursor;
    const stop = this.#stop;
    const count = this.#count;
    orders.forEach((order, l) => {
      cursor[l] = lo === Number.NEGATIVE_INFINITY ? 0 : rowBound(x, order, lo, false);
      stop[l] = hi === Number.POSITIVE_INFINITY ? order.length : rowBound(x, order, hi, true);
    });
    const { gaps, support, continuity } = this.#rules;
    const interpolate = gaps === "interpolate";
    const shifted = this.#shifted;
    // Each layer's rows' tops and bases: those of the value column it reads.
    const rowTops = this.#columns.map((column) => this.#rowTops[column]!);
    const rowBases = this.#columns.map((column) => this.#rowBases[column]!);
    const rowStart = this.#rowStart;
    // Stacks of one value column (all but one stack of pairs) read and write
    // it directly: a lookup per entry costs a full restack some 5%.
    const single = this.#rowTops.length === 1;
    const [y0, tops0, bases0] = [y[0], this.#rowTops[0], this.#rowBases[0]];
    // Entries without support, by place among those written: offsets give
    // them bases, which are taken away again.
    const unsupported: number[] = [];
    let written = 0;
    // Whether rows add up at some x, so that what each reads as is kept.
    let summed = this.#rowSums.length > 0;
    // The gap each layer is in, or was last in.
    const inGaps: Gap[] = [];
    const location = `area stack ${JSON.stringify(this.#mode)}`;
    for (;;) {
      // The next x, and how many rows each layer has there.
      let at = Number.POSITIVE_INFINITY;
      for (let l = 0; l < layers; l++) {
        if (cursor[l]! < stop[l]!) at = Math.min(at, x[orders[l]![cursor[l]!]!]!);
      }
      if (at === Number.POSITIVE_INFINITY) break;
      // Whether layers without rows here leave support, and whether a layer's run ends here and goes on later.
      let supported = true;
      let ends = false;
      for (let l = 0; l < layers; l++) {
        const order = orders[l]!;
        const first = cursor[l]!;
        let k = first;
        // Whether it draws any of them.
        let some = false;
        for (; k < stop[l]! && x[order[k]!] === at; k++)
          some ||= !continuity || continuity.drawn(order[k]!);
        count[l] = k - first;
        if (k > first) {
          if (!some) supported = false;
          if (continuity && k < order.length && !joined(x, order, k, continuity)) ends = true;
        } else if (first === 0 || first === order.length) {
          if (support === "intersection") supported = false;
        } else if (continuity || interpolate) {
          if (inGaps[l]?.next !== first)
            inGaps[l] = gapOf(x, single ? y0! : y[l]!, order, first, continuity);
          if (!inGaps[l]!.joined) supported = false;
        }
      }
      // An entry, and a break after it where a run ends.
      this.#reserve(written, 2);
      const buffers = this.#buffers;
      if (!supported && shifted) unsupported.push(written);
      const w = written++;
      const p = this.#start + this.#length + w;
      buffers[0]![p] = at;
      // Positive values stack up from zero and negative ones down; a
      // missing value stands at the positive total.
      let up = 0;
      let down = 0;
      for (let l = 0; l < layers; l++) {
        const order = orders[l]!;
        const first = cursor[l]!;
        const rows = count[l]!;
        const values = single ? y0! : y[l]!;
        let value = 0;
        if (rows === 1) value = values[order[first]!]!;
        else if (rows > 1) value = sumAt(x, values, order, first, continuity);
        else if (interpolate && supported && first > 0 && first < order.length)
          value = between(inGaps[l]!, at);
        const below = !shifted && value < 0;
        const base = supported ? (below ? down : up) : Number.NaN;
        let top = Number.NaN;
        if (supported && Number.isFinite(value)) {
          if (shifted) top = value;
          else if (below) top = down += value;
          else top = up += value;
        }
        buffers[1 + l]![p] = top;
        if (shifted) buffers[1 + layers + l]![p] = 0;
        else if (l > 0) buffers[layers + l]![p] = base;
        // Shifted stacks read their rows' edges from this entry once offsets are made.
        const edge = shifted ? w : top;
        const tops = single ? tops0! : rowTops[l]!;
        const bases = single ? bases0! : rowBases[l]!;
        if (rows === 1) {
          const row = rowStart + order[first]!;
          tops[row] = edge;
          bases[row] = base;
          const sums = summed && this.#rowSums[this.#columns[l]!];
          if (sums) sums[row] = value;
        } else if (rows > 1) {
          // Those that add up to the layer's edge stand at it.
          this.#rowSums[this.#columns[l]!] ??= this.#summing(values);
          const sums = this.#rowSums[this.#columns[l]!]!;
          summed = true;
          for (let k = first; k < first + rows; k++) {
            const row = order[k]!;
            const adds = Number.isFinite(values[row]!) && continuity?.drawn(row) !== false;
            // Shares and streams take no negative row, whatever the others add to it.
            if (shifted && adds)
              requireContribution(values[row]!, `${location} layer ${l} row ${row}`);
            tops[rowStart + row] = adds ? edge : Number.NaN;
            bases[rowStart + row] = base;
            sums[rowStart + row] = adds ? value : values[row]!;
          }
        }
      }
      if (supported && ends) {
        if (shifted) unsupported.push(written);
        this.#blank(this.#start + this.#length + written++, at, layers);
      }
      for (let l = 0; l < layers; l++) cursor[l]! += count[l]!;
    }
    if (shifted && written > 0) {
      const start = this.#start + this.#length;
      const view = (buffer: Float64Array) => buffer.subarray(start, start + written);
      this.#layerOrder = offsetLayers(
        this.#buffers.slice(1, 1 + layers).map(view),
        this.#buffers.slice(1 + layers, 1 + 2 * layers).map(view),
        this.#mode,
        this.#order,
        view(this.#buffers[0]!),
        this.#mode === "fill" ? view(this.#buffers[1 + 2 * layers]!) : undefined,
      );
      for (const j of unsupported)
        for (let l = 0; l < layers; l++) this.#buffers[1 + layers + l]![start + j] = Number.NaN;
      // Map the aligned boundaries back to observed rows, from the entries
      // their tops held. Synthetic positions stay in the edges and never
      // become tooltip rows.
      for (let l = 0; l < layers; l++) {
        const rows = orders[l]!;
        const tops = rowTops[l]!;
        const bases = rowBases[l]!;
        for (let k = rowBound(x, rows, lo, false); k < rows.length; k++) {
          const row = rows[k]!;
          if (x[row]! > hi) break;
          const p = start + tops[rowStart + row]!;
          tops[rowStart + row] = this.#buffers[1 + l]![p]!;
          bases[rowStart + row] = this.#buffers[1 + layers + l]![p]!;
          if (this.#rowTotals) this.#rowTotals[rowStart + row] = this.#buffers[1 + 2 * layers]![p]!;
        }
      }
    }
    return written;
  }

  /** A column's values as its rows read, for those that add up to be written over. */
  #summing(values: NumericArray): Float64Array {
    const sums = new Float64Array(this.#rowTops[0]!.length);
    sums.set(values.subarray(0, sums.length - this.#rowStart), this.#rowStart);
    return sums;
  }

  /** Writes a break at `p`: an entry at x `at` with missing edges in every layer. */
  #blank(p: number, at: number, layers: number) {
    const buffers = this.#buffers;
    buffers[0]![p] = at;
    for (let l = 0; l < layers; l++) {
      buffers[1 + l]![p] = Number.NaN;
      if (this.#shifted) buffers[1 + layers + l]![p] = 0;
      else if (l > 0) buffers[layers + l]![p] = Number.NaN;
    }
  }

  /** Makes room for `count` positions after the live ones and the `written` past them. */
  #reserve(written: number, count: number) {
    const room = makeRoom(this.#buffers, this.#start, this.#length + written, count);
    if (room) this.#moved(room);
  }

  #output(table: Rows, layers: readonly StackLayer[]): UnionLayers {
    const rows = (buffer: Float64Array) =>
      buffer.subarray(this.#rowStart, this.#rowStart + table.length);
    return {
      tops: this.#rowTops.map(rows),
      bases: this.#rowBases.map(rows),
      totals: this.#rowTotals && rows(this.#rowTotals),
      sums: this.#rowSums.map((sums) => sums && rows(sums)),
      edges: this.#edges(layers, true),
    };
  }

  /** Each layer's edges, with indexes of long stacks when `indexed`. */
  #edges(layers: readonly StackLayer[], indexed: boolean): (LayerEdges | undefined)[] {
    const start = this.#start;
    const end = start + this.#length;
    const shown = this.#shown;
    const view = (buffer: Float64Array) => buffer.subarray(start, end);
    if (indexed) indexed = this.#indexes();
    const live = (index: MinMaxIndex, buffer: Float64Array) =>
      liveIndex(index, buffer, this.#start, this.#length);
    const x = view(this.#buffers[0]!);
    let l = 0;
    return layers.map((layer): LayerEdges | undefined => {
      if (!layer.shown) return undefined;
      const top = this.#buffers[1 + l]!;
      const bottom = this.#shifted
        ? this.#buffers[1 + shown + l]!
        : l > 0
          ? this.#buffers[shown + l]!
          : undefined;
      const indexes = indexed
        ? {
            top: live(this.#topIndexes![l]!, top),
            bottom: bottom && live(this.#bottomIndexes![this.#shifted ? l : l - 1]!, bottom),
          }
        : undefined;
      const order = this.#layerOrder.indexOf(l);
      const positionOrder = this.#sorted[l];
      l++;
      return { order, x, top: view(top), bottom: bottom && view(bottom), indexes, positionOrder };
    });
  }

  /** Whether the stack keeps indexes now; builds them when it first does. */
  #indexes(): boolean {
    if (this.#length < INDEXED_POINTS) {
      this.#topIndexes = undefined;
      this.#bottomIndexes = undefined;
      return false;
    }
    const end = this.#start + this.#length;
    const shown = this.#shown;
    this.#topIndexes ??= this.#buffers
      .slice(1, 1 + shown)
      .map((buffer) => new MinMaxIndex(buffer, end));
    this.#bottomIndexes ??= this.#buffers
      .slice(1 + shown, 2 * shown + Number(this.#shifted))
      .map((buffer) => new MinMaxIndex(buffer, end));
    return true;
  }
}

/**
 * What the rows of a layer at one x, from `order[k]` on, add up to: those
 * that are drawn and have a value; missing with none.
 */
function sumAt(
  x: NumericArray,
  y: NumericArray,
  order: Uint32Array,
  k: number,
  continuity: Connections | undefined,
): number {
  const at = x[order[k]!]!;
  let sum = Number.NaN;
  for (; k < order.length && x[order[k]!] === at; k++) {
    const value = y[order[k]!]!;
    if (Number.isFinite(value) && continuity?.drawn(order[k]!) !== false)
      sum = Number.isNaN(sum) ? value : sum + value;
  }
  if (Math.abs(sum) === Number.POSITIVE_INFINITY)
    throw new RangeError("area stack: total exceeds finite numeric range; rescale the values");
  return sum;
}

/**
 * Whether a layer's rows at the position ending before `order[next]`
 * connect to those at the next: the last drawn there to the first drawn
 * here, past rows left out beside them.
 */
function joined(
  x: NumericArray,
  order: Uint32Array,
  next: number,
  continuity: Connections,
): boolean {
  const drawnFrom = (k: number, step: 1 | -1) => {
    let j = k;
    while (!continuity.drawn(order[j]!) && x[order[j + step]!] === x[order[k]!]) j += step;
    return order[j]!;
  };
  const [a, b] = [drawnFrom(next - 1, -1), drawnFrom(next, 1)];
  return continuity.joins(a, x[a]!, b, x[b]!);
}

/** The gap of a layer between its rows before `order[next]` and those from it on. */
function gapOf(
  x: NumericArray,
  y: NumericArray,
  order: Uint32Array,
  next: number,
  continuity: Connections | undefined,
): Gap {
  const [from, to] = [x[order[next - 1]!]!, x[order[next]!]!];
  let first = next - 1;
  while (first > 0 && x[order[first - 1]!] === from) first--;
  return {
    next,
    joined: !continuity || joined(x, order, next, continuity),
    from,
    to,
    before: sumAt(x, y, order, first, continuity),
    after: sumAt(x, y, order, next, continuity),
  };
}

/**
 * A layer's value at x `at` in a gap, on the straight line between the
 * positions either side. A missing value at either end leaves it missing.
 */
function between({ from: a, to: b, before, after }: Gap, at: number): number {
  let from = at - a;
  let span = b - a;
  // Halves, exactly, where the span of finite ends overflows.
  if (span === Number.POSITIVE_INFINITY) [from, span] = [at / 2 - a / 2, b / 2 - a / 2];
  // Weighted ends rather than their difference, which large values overflow.
  const t = from / span;
  return before * (1 - t) + after * t;
}

/** The first position in `order` whose x is at least `value` (past it, with `after`). */
function rowBound(x: NumericArray, order: Uint32Array, value: number, after: boolean): number {
  return bisect(order.length, (k) => {
    const at = x[order[k]!]!;
    return at < value || (after && at === value);
  });
}

/** Whether buffers of `capacity` suit `length` entries: room enough, and not four times too much. */
function fits(capacity: number, length: number): boolean {
  return capacity >= length && capacity <= 4 * capacityFor(length);
}

/** Whether x is finite and never decreases over `rows`. */
function ascends(x: NumericArray, rows: Uint32Array): boolean {
  let previous = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < rows.length; k++) {
    const value = x[rows[k]!]!;
    if (!(value >= previous && Number.isFinite(value))) return false;
    previous = value;
  }
  return true;
}

/**
 * The rows with a finite x, sorted by x, ties in the order given: a
 * view's rows keep its order, which need not be the table's.
 */
function sortedByX(x: NumericArray, rows: Uint32Array): Uint32Array {
  const kept = rows.filter((row) => Number.isFinite(x[row]!));
  const order = Uint32Array.from(kept.keys());
  order.sort((i, j) => x[kept[i]!]! - x[kept[j]!]! || i - j);
  return order.map((k) => kept[k]!);
}
