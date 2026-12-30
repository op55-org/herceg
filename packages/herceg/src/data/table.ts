import { MinMaxIndex, type RangeIndex } from "../lod/minmax-index.ts";
import { lowerBound } from "./bisect.ts";
import {
  type CategoryColumn,
  type CategoryInput,
  type CategoryValue,
  type Clock,
  type Column,
  type ColumnInput,
  createColumn,
  createColumnOfKind,
  encode,
  type FieldKind,
  type GeometryColumn,
  isNumericArray,
  type NumericArray,
  type TimeInput,
  TimeReader,
  type TimeValue,
  toMilliseconds,
  toNumber,
  UNTYPED,
  untagged,
} from "./column.ts";
import type { GeometryInput, GeometrySet } from "./geometry.ts";
import { absent, learning, rootOf, setOrigin } from "./origin.ts";

/** Field name to storage kind. */
export type Schema = Record<string, FieldKind>;

type Present<E> = Exclude<E, null | undefined>;

type KindOfInput<V> = V extends TimeInput
  ? "time"
  : V extends GeometryInput
    ? "geometry"
    : V extends CategoryInput
      ? "category"
      : V extends NumericArray
        ? "number"
        : V extends readonly (infer E)[]
          ? [Present<E>] extends [never]
            ? "number"
            : Present<E> extends Date
              ? "time"
              : Present<E> extends string
                ? "category"
                : Present<E> extends number
                  ? "number"
                  : never
          : never;

/** Schema inferred from the columns passed to `table()`. */
export type SchemaOf<T> = { [K in keyof T & string]: KindOfInput<T[K]> };

/**
 * Fields usable as numeric positions (numbers and times). Tables whose field
 * names are only known at runtime (a string index signature) accept any
 * string; marks check those fields when they are created.
 */
export type NumericField<S extends Schema> = string extends keyof S
  ? string
  : { [K in keyof S & string]: S[K] extends "number" | "time" ? K : never }[keyof S & string];

/** A field of numbers, not times. */
export type NumberField<S extends Schema> = string extends keyof S
  ? string
  : { [K in keyof S & string]: S[K] extends "number" ? K : never }[keyof S & string];

/** A field of times. */
export type TimeField<S extends Schema> = string extends keyof S
  ? string
  : { [K in keyof S & string]: S[K] extends "time" ? K : never }[keyof S & string];

/** Category fields, with the same fallback for runtime field names. */
export type CategoryField<S extends Schema> = string extends keyof S
  ? string
  : { [K in keyof S & string]: S[K] extends "category" ? K : never }[keyof S & string];

/** Geometry fields: shapes for maps. */
export type GeometryField<S extends Schema> = string extends keyof S
  ? string
  : { [K in keyof S & string]: S[K] extends "geometry" ? K : never }[keyof S & string];

/** Fields that place marks along an axis: numbers, times, and categories. */
export type PositionField<S extends Schema> = string extends keyof S
  ? string
  : {
      [K in keyof S & string]: S[K] extends "number" | "time" | "category" ? K : never;
    }[keyof S & string];

export type FieldName<S extends Schema> = keyof S & string;

/**
 * A single value as accepted by `appendRow` and `set`. Geometry values are
 * codes into the column's set of shapes, -1 for none.
 */
export type ValueOf<K extends FieldKind> = K extends "category"
  ? CategoryValue | null
  : K extends "time"
    ? TimeValue | null
    : K extends "geometry"
      ? number
      : number | null;

/**
 * Values for one field as accepted by `append` and `replace`: times of the
 * column's kind, instants or without a zone, as `time` reads them
 * (`time(values, { naive: true })` for numbers without a zone).
 */
export type ValuesOf<K extends FieldKind> = K extends "category"
  ? NumericArray | readonly (CategoryValue | null)[]
  : K extends "time"
    ? NumericArray | readonly (TimeValue | null)[] | TimeInput
    : K extends "geometry"
      ? Int32Array | readonly number[]
      : NumericArray | readonly (number | null)[];

/**
 * A value as `table.value` reads it: a number (epoch milliseconds for
 * times), a category's string, null for a missing value, and for geometry
 * fields the shape's code (-1 for none).
 */
export type ReadValue<K extends FieldKind> = K extends "category"
  ? string | null
  : K extends "geometry"
    ? number
    : number | null;

export type Row<S extends Schema> = { [K in keyof S]: ValueOf<S[K]> };
export type Batch<S extends Schema> = { [K in keyof S]: ValuesOf<S[K]> };

/**
 * Describes one mutation so caches can update instead of rebuilding.
 * Positions are the table's after the change.
 *
 * What every cache may rely on:
 * 1. A change to rows already there (an update, a reset, rows inserted
 *    before the end) increments `modifiedVersion`; a cache that extends
 *    itself through appends and drops alone recomputes then, or follows
 *    the change's details.
 * 2. Row identities are read through `identity` and `positionOf`, never
 *    computed from positions, so that tables whose rows move keep them.
 * 3. A reset starts a new generation: row sets and identities from before
 *    it name no row. A derived table recomputed after its source changed
 *    is reset, so identities of its rows do not survive that.
 * 4. One change per write or transaction; listeners run once the table
 *    is whole.
 */
export interface TableChange {
  /** Existing rows removed from the front. */
  dropped: number;
  /** Rows added at the end (after any batch rows that never fit). */
  appended: number;
  /**
   * Rows an ordered table (`orderedTable`) took in before what was its
   * last row: rows before `start` are those that were there (moved only by
   * `dropped`), and every position from `start` on may hold another row
   * than before; `count` of them are new. The length grows by `appended +
   * count - dropped`. Absent or null for ordinary tables, which only append.
   */
  inserted?: { start: number; count: number } | null;
  /** Rows changed in place, as a range of row indices after the change. */
  updated: { start: number; end: number } | null;
  /** Fields affected by an in-place update; empty for append and drop. */
  fields: readonly string[];
  /** Everything changed; derived data must be rebuilt. */
  reset: boolean;
}

export interface TableOptions {
  /** Name used when the table is referenced from a serialized spec. */
  name?: string;
  /**
   * The table these rows were made from (statistics or a fit computed
   * elsewhere): the fields both tables have stand for the same things, so
   * their values take one color and one legend entry in both, as a
   * derived table's (`derive`) do.
   */
  // biome-ignore lint/suspicious/noExplicitAny: a table of any schema, read by field name.
  origin?: Table<any>;
  /**
   * Keep at most this many rows: appends drop the oldest rows. Use it for
   * rolling windows over streaming data. A positive integer.
   */
  maxRows?: number;
}

/** The options every function making a table of its own takes. */
export const TABLE_OPTIONS = ["maxRows", "name", "origin"] as const;

/** Refuses an option `make`, a function making a table, does not take, naming those it `takes`. */
export function checkOptions(make: string, options: object = {}, ...takes: string[]): void {
  for (const name of Object.keys(options))
    if (!takes.includes(name))
      throw new TypeError(`${make} ${name}: no such option; it takes ${takes.join(", ")}`);
}

type Listener = (change: TableChange) => void;

/**
 * What a transaction has done so far: the rows there when it began, and
 * the span of rows it updated, by slot (`rowOffset` plus position, which
 * drops leave in place), and their fields.
 */
interface Pending {
  offset: number;
  length: number;
  from: number;
  to: number;
  fields: string[];
  reset: boolean;
  changed: boolean;
}

/**
 * Tells `table` that its rows from `start` on were written in other places
 * through the arrays `numbers` and `categories` give, values unchanged:
 * how ordered tables (ordered.ts) merge late rows into place. `modified`:
 * rows that were there before the change moved.
 */
export let moved: (table: Table, start: number, modified: boolean) => void;

/** Writes any table has taken, and tables made. */
let written = 0;

/**
 * A number naming the last write `table` has taken, or its making; no two
 * tables' are the same. Each of a transaction's writes has its own, though
 * listeners hear of them together once it returns, so that what reads the
 * table between them (row views) can tell.
 */
export let writesOf: (table: Table) => number;

/**
 * Whether `table` is in a transaction that has written to it: its rows
 * are changed, while what follows them through its listeners (groups,
 * totals) hears of it only once the transaction ends. False for what is
 * no table of this copy of Herceg.
 */
export let untold: (table: object) => boolean;

/**
 * Has `target`, derived from `source`, wait to be read while nothing listens
 * to it. Each change `source` tells leaves it behind before any listener
 * hears of the change; `catchUp` then brings it up to date when it is next
 * read, written, or listened to, or when a transaction of `source` begins,
 * whose writes it is not to show yet. Returns what ends this; undefined,
 * with nothing begun, where `source` is a table of another copy of Herceg.
 */
export let wait: (
  source: Table,
  target: WeakRef<Table>,
  catchUp: () => void,
) => (() => void) | undefined;

/** Whether `table` waits to be brought up to date (see `wait`). */
export let isBehind: (table: Table) => boolean;

/**
 * `table.transaction(change)` for writes the library makes, during which
 * nothing reads the tables that wait: they are left to wait.
 */
export let together: (table: Table, change: () => void) => void;

/**
 * The labels of a category field whose values alone made it one: text the
 * table it comes from was not told the kind of. Undefined for other fields.
 */
export let textOf: (table: Table, field: string) => readonly string[] | undefined;

const GROWTH = 1.5;
const MIN_CAPACITY = 64;

function requireCount(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0)
    throw new RangeError(`${name} must be a non-negative integer`);
}

/**
 * A table's reading methods: what a custom mark's `draw` reads its rows
 * from. In frames between two scenes of a value transition, it holds the
 * frame's values of the fields the mark declares, and is valid during that
 * call only; otherwise it is the table itself. Read-only to TypeScript: its
 * arrays are the chart's or the table's own.
 */
export interface ReadonlyTable<S extends Schema = Schema>
  extends Pick<
    Table<S>,
    | "length"
    | "generation"
    | "fields"
    | "has"
    | "kind"
    | "value"
    | "extent"
    | "isSorted"
    | "identity"
    | "positionOf"
    | "geometries"
  > {
  /** A number or time field's values, by row (see `Table.numbers`). */
  numbers(field: NumericField<S>): ArrayLike<number>;
  /** A category field's codes by row (-1 for missing), its dictionary, and its revision (see `Table.categories`). */
  categories(field: CategoryField<S>): {
    readonly codes: ArrayLike<number>;
    readonly dictionary: readonly string[];
    readonly revision: number;
  };
}

/**
 * `ReadonlyTable` of fields known only at runtime: a mark's `table` where
 * its fields are not known (`ChartMark`). Every `ReadonlyTable` is one.
 * It is compared member by member: TypeScript compares `ReadonlyTable`s by
 * their fields, and a table's known fields are no kind of unknown ones.
 */
export type AnyReadonlyTable = { readonly [K in keyof ReadonlyTable]: ReadonlyTable[K] };

/**
 * The `ReadonlyTable` of schema `S`; where `S` is any schema, as a generic
 * mark function's return type has it with its schema erased
 * (`ReturnType<typeof bar>`), `AnyReadonlyTable`, which every table is.
 */
export type ReadonlyTableOf<S extends Schema> = Schema extends S
  ? AnyReadonlyTable
  : ReadonlyTable<S>;

/**
 * Columnar data with equal-length typed columns.
 *
 * Create tables with `table()`, which infers the schema so marks only accept
 * the table's fields. `new Table` gives a table whose fields are known only
 * at runtime: marks accept any field name and check it when created.
 *
 * Rows live in a contiguous slice `[start, start + length)` of each column
 * buffer. Appends write after the slice; drops advance `start`. When the end
 * of the buffer is reached the live rows are moved to the front, or the
 * buffers grow by 1.5x. Every consumer therefore sees contiguous typed arrays,
 * at the cost of up to 1.5x the live data in reserved capacity.
 *
 * Typed arrays passed by the caller are read in place and never written: the
 * first mutation copies them into buffers the table owns.
 */
export class Table<S extends Schema = Schema> {
  readonly name: string | undefined;
  readonly maxRows: number;
  /** Rows appends keep: `maxRows`, which ordered tables apply themselves once rows are in place. */
  #limit: number;
  #columns = new Map<string, Column>();
  #start = 0;
  #length: number;
  #capacity: number;
  #version = 0;
  #rowOffset = 0;
  #generation = 0;
  #views = new Map<string, NumericArray | Int32Array>();
  #sorted = new Map<string, boolean>();
  /** Cached extents; null records that a field has no finite values. */
  #extents = new Map<string, readonly [number, number] | null>();
  #listeners = new Set<Listener>();
  /**
   * Min/max indexes by field, over each column's whole buffer so drops leave
   * them valid; dropped when the table moves its storage.
   */
  #indexes = new Map<string, MinMaxIndex>();
  #indexViews = new Map<string, RangeIndex>();
  /** Version of the last change that replaced values wholesale. */
  #replaced = 0;
  /** Version of the last change to existing values: a replace or a reset. */
  #modified = 0;
  /** Names the last write (see `writesOf`), so readers of an index can tell. */
  #writes = ++written;
  #pending: Pending | undefined;
  #depth = 0;
  /** Brings the rows up to date, where they wait to be read (see `wait`). */
  #behind: (() => void) | undefined;
  /** Tables derived from this one that wait to be read, and what brings each up to date. */
  #waiting: Map<WeakRef<Table>, () => void> | undefined;

  constructor(columns: Record<string, ColumnInput>, options: TableOptions = {}) {
    this.name = options.name;
    const { origin } = options;
    if (origin) setOrigin(this as unknown as Table, origin, (field) => origin.has(field));
    this.maxRows = this.#limit = options.maxRows ?? Number.POSITIVE_INFINITY;
    if (
      !(
        this.maxRows === Number.POSITIVE_INFINITY ||
        (Number.isInteger(this.maxRows) && this.maxRows > 0)
      )
    ) {
      throw new RangeError("maxRows must be a positive integer");
    }
    let length: number | undefined;
    for (const [field, input] of Object.entries(columns)) {
      let column: Column;
      try {
        column = createColumn(input);
      } catch (error) {
        const Kind = error instanceof RangeError ? RangeError : TypeError;
        throw new Kind(`Column "${field}": ${(error as Error).message}`);
      }
      length = rowsOf(field, column, length);
      this.#columns.set(field, column);
    }
    this.#length = length ?? 0;
    this.#capacity = this.#length;
    if (this.#length > this.#limit) this.#dropFront(this.#length - this.#limit);
  }

  static {
    moved = (table, start, modified) => table.#moved(start, modified);
    writesOf = (table) => table.#current().#writes;
    untold = (table) => #pending in table && !!table.#pending?.changed;
    wait = (source, target, catchUp) => {
      if (!(#waiting in source)) return;
      source.#waiting ??= new Map();
      source.#waiting.set(target, catchUp);
      return () => source.#waiting!.delete(target);
    };
    isBehind = (table) => table.#behind !== undefined;
    together = (table, change) => table.#together(change);
    textOf = (table, field) => {
      const root = rootOf(table, [field]);
      const column = #columns in root ? root.#columns.get(field) : undefined;
      return column?.kind === "category" && column.inferred ? column.dictionary : undefined;
    };
  }

  /** Number of live rows. */
  get length(): number {
    return this.#current().#length;
  }

  /** Increments on every change: a write, or the writes of a transaction together. */
  get version(): number {
    return this.#current().#version;
  }

  /**
   * Rows dropped (or never kept) since the table was created or reset,
   * which caches following drops count. Read a row's identity with
   * `identity`.
   */
  get rowOffset(): number {
    return this.#current().#rowOffset;
  }

  /** Counts resets, which start row identities again from 0. */
  get generation(): number {
    return this.#current().#generation;
  }

  /**
   * The identity of the row at `position`: its own across appends and
   * drops, until a reset; with `generation`, unique for the table's life.
   * Identity 0 is in every generation, so keep the generation with it.
   */
  identity(position: number): number {
    return this.rowOffset + position;
  }

  /**
   * Where the row of `identity` is now, or -1 once it was dropped, or when
   * `generation` is not the table's (the identity is from before a reset).
   */
  positionOf(identity: number, generation: number): number {
    const position = identity - this.rowOffset;
    return generation === this.#generation &&
      Number.isInteger(position) &&
      position >= 0 &&
      position < this.#length
      ? position
      : -1;
  }

  /** Bytes reserved by column buffers, including unused capacity. */
  get byteLength(): number {
    let bytes = 0;
    for (const column of this.#current().#columns.values())
      bytes += (column.deferred ?? column.buffer).byteLength;
    return bytes;
  }

  fields(): FieldName<S>[] {
    return [...this.#columns.keys()] as FieldName<S>[];
  }

  has(field: string): field is FieldName<S> {
    return this.#columns.has(field);
  }

  kind(field: FieldName<S>): FieldKind {
    return this.#column(field).kind;
  }

  /**
   * Whose clock a time field's values are read on: "UTC" for times without
   * a zone (dates, text without an offset, `naive` numbers), which keep
   * their parts as written in UTC; "local" for instants; or the zone whose
   * calendar buckets they start. Undefined for other kinds, and while the
   * field holds no value yet. What it is once stays.
   */
  clock(field: FieldName<S>): Clock | undefined {
    const column = this.#column(field);
    return column.kind === "time" ? column.clock : undefined;
  }

  /**
   * Live values of a numeric or time field (of a geometry field, its codes).
   * The view is valid until the next mutation.
   */
  numbers(field: NumericField<S>): NumericArray {
    const column = this.#column(field);
    if (column.kind === "category") throw new TypeError(`Field "${field}" is categorical`);
    return this.#view(field, column.buffer);
  }

  /**
   * Dictionary codes (-1 for missing) and the dictionary of a category
   * field, and its revision: how many times drops and replacements
   * renumbered the codes, compacting the dictionary in place. While the
   * revision holds, the dictionary has only grown at its end.
   */
  categories(field: CategoryField<S>): {
    codes: Int32Array;
    dictionary: readonly string[];
    revision: number;
  } {
    const column = this.#column(field, "category");
    if (column.kind !== "category") throw new TypeError(`Field "${field}" is not categorical`);
    const { dictionary, revision } = column;
    return { codes: this.#view(field, column.buffer) as Int32Array, dictionary, revision };
  }

  /**
   * Each row's code (-1 for none) into the shapes of a geometry field, and
   * the shapes. The codes are valid until the next mutation.
   */
  geometries(field: GeometryField<S>): { codes: Int32Array; set: GeometrySet } {
    // Marks check field kinds (requireField) before reading them.
    const { set } = this.#column(field) as GeometryColumn;
    return { codes: this.numbers(field as never) as Int32Array, set };
  }

  /**
   * One value, typed by the field's kind: a number (NaN becomes null),
   * epoch ms for times, a category's string, or a geometry's code (-1 for none).
   */
  value<K extends FieldName<S>>(field: K, row: number): ReadValue<S[K]> {
    const column = this.#column(field);
    if (!(Number.isInteger(row) && row >= 0 && row < this.#length))
      throw new RangeError(`Row ${row} out of range`);
    const raw = column.buffer[this.#start + row]!;
    if (column.kind === "category")
      return (raw < 0 ? null : column.dictionary[raw]!) as ReadValue<S[K]>;
    return (Number.isNaN(raw) ? null : raw) as ReadValue<S[K]>;
  }

  /**
   * Version of the last change that replaced values wholesale: a reset, or
   * a `replace` of at least a quarter of the rows. Derived data built since
   * then is likely to stay useful; before then, it would be rebuilt each time.
   */
  get replacedVersion(): number {
    return this.#current().#replaced;
  }

  /**
   * Version of the last change to values already in the table: a replace of
   * any size, or a reset. Data derived since then stays valid through
   * appends and drops, which only add rows at the end and remove them from
   * the front (see `rowOffset`).
   */
  get modifiedVersion(): number {
    return this.#current().#modified;
  }

  /** Whether the field has a min/max index, kept current by every change since it was built. */
  hasMinMaxIndex(field: NumericField<S>): boolean {
    return this.#current().#indexes.has(field);
  }

  /**
   * A min/max index of a number or time field, answering range queries by
   * positions of `numbers(field)`. Built on first request, then kept current
   * as rows are appended, dropped, moved, or updated in small ranges; a
   * reset or a large replace drops it. Like `numbers()`, what it returns is
   * only valid for the current version: ask again after a change.
   */
  minMaxIndex(field: NumericField<S>): RangeIndex {
    let view = this.#current().#indexViews.get(field);
    if (view) return view;
    const column = this.#column(field);
    if (column.kind === "category") throw new TypeError(`Field "${field}" is not numeric`);
    const buffer = column.buffer;
    let index = this.#indexes.get(field);
    if (!index) {
      index = new MinMaxIndex(buffer, this.#start + this.#length);
      this.#indexes.set(field, index);
    }
    const covered = index;
    const start = this.#start;
    const writes = this.#writes;
    view = {
      length: this.#length,
      gapShare: covered.gapShare,
      query: (_values, from, to, out) => {
        if (this.#writes !== writes)
          throw new Error(`The min/max index of "${field}" was read before the table changed`);
        covered.query(buffer, start + from, start + to, out);
        if (out.low >= 0) out.low -= start;
        if (out.high >= 0) out.high -= start;
        return out;
      },
    };
    this.#indexViews.set(field, view);
    return view;
  }

  /** True when the field has no NaN and never decreases, enabling binary search. */
  isSorted(field: NumericField<S>): boolean {
    let sorted = this.#current().#sorted.get(field);
    if (sorted === undefined) {
      sorted = isAscending(this.numbers(field), 0, this.#length);
      this.#sorted.set(field, sorted);
    }
    return sorted;
  }

  /** [min, max] of finite values, or undefined when there are none. */
  extent(field: NumericField<S>): readonly [number, number] | undefined {
    let extent = this.#current().#extents.get(field);
    if (extent === undefined) {
      const values = this.numbers(field);
      extent =
        (this.isSorted(field) ? finiteEnds(values) : scanExtent(values, 0, values.length)) ?? null;
      this.#extents.set(field, extent);
    }
    return extent ?? undefined;
  }

  /** Appends one batch of rows. Every field must be present with the same length. */
  append(batch: Batch<S>): void {
    const entries = entriesOf(batch);
    if (entries.length !== this.#columns.size) {
      throw new TypeError(`append() needs all ${this.#columns.size} fields`);
    }
    const count = entries[0]?.[1].length ?? 0;
    // Batch rows beyond maxRows never enter the table.
    const skip = Math.max(0, count - this.#limit);
    for (const entry of entries) {
      const [field, values] = entry;
      const column = this.#column(field);
      if (values.length !== count)
        throw new RangeError(`Field "${field}" has ${values.length} values, expected ${count}`);
      // Values are checked before anything changes.
      entry[2] = check(column, values, skip, "append", field, entry[2], !this.#length);
    }
    if (count === 0) return;
    this.#tellClocks(entries);
    this.#takeApart(entries);

    // Existing rows that would be evicted are dropped before compaction so
    // they are not copied.
    const kept = count - skip;
    const dropped = Math.min(Math.max(0, this.#length + kept - this.#limit), this.#length);
    this.#dropFront(dropped);
    this.#reserve(kept);

    const at = this.#start + this.#length;
    for (const [field, values] of entries) writeValues(this.#columns.get(field)!, at, values, skip);
    this.#length += kept;
    this.#rowOffset += skip;
    for (const [field, index] of this.#indexes)
      index.extend(this.#columns.get(field)!.buffer, this.#start + this.#length);
    for (const [field, column] of this.#columns) {
      if (column.kind === "category") continue;
      this.#extendDerived(field, column.buffer, at, kept, false);
    }
    this.#changed({ dropped, appended: kept, updated: null, fields: [], reset: false });
  }

  appendRow(row: Row<S>): void {
    const batch: Record<string, unknown[]> = {};
    for (const [field, value] of Object.entries(row)) batch[field] = [value];
    this.append(batch as unknown as Batch<S>);
  }

  /**
   * Drops the oldest `count` rows (all of them when `count` exceeds the
   * length). Buffers shrink when the drop leaves them less than a quarter full.
   */
  dropFirst(count: number): void {
    requireCount(count, "dropFirst() count");
    const dropped = Math.min(count, this.length);
    if (dropped === 0) return;
    this.#dropFront(dropped);
    const target = Math.max(MIN_CAPACITY, Math.ceil(this.#length * GROWTH));
    if (this.#capacity > 4 * target) this.#reallocate(target);
    this.#changed({ dropped, appended: 0, updated: null, fields: [], reset: false });
  }

  /** Drops leading rows whose `field` value is below `value`. The field must be sorted. */
  dropBefore(field: NumericField<S>, value: TimeValue): void {
    if (!this.isSorted(field)) throw new Error(`dropBefore() needs "${field}" to be sorted`);
    this.dropFirst(lowerBound(this.numbers(field), toMilliseconds(value)));
  }

  /** Sets one value in place. */
  set<K extends FieldName<S>>(field: K, row: number, value: ValueOf<S[K]>): void {
    this.replace(row, { [field]: [value] } as unknown as Partial<Batch<S>>);
  }

  /**
   * Overwrites rows `[start, start + n)` of every field given, each with `n`
   * values, as one change: readers never see some fields written and
   * others not.
   */
  replace(start: number, values: Partial<Batch<S>>): void {
    const entries = entriesOf(values);
    const count = entries[0]?.[1].length ?? 0;
    requireCount(start, "replace() start");
    if (start + count > this.length) throw new RangeError("replace() range is out of bounds");
    // Values are checked before anything changes.
    for (const entry of entries) {
      const [field, input] = entry;
      if (input.length !== count)
        throw new RangeError(`replace "${field}": has ${input.length} values, expected ${count}`);
      entry[2] = check(this.#column(field), input, 0, "replace", field, entry[2]);
    }
    if (count === 0) return;
    this.#tellClocks(entries);
    this.#takeApart(entries);
    for (const [field, input] of entries) {
      const column = this.#column(field);
      if (!column.owned) own(column);
      const at = this.#start + start;
      // A small replacement can only shrink a cached range if it removes an extreme.
      const extent = this.#extents.get(field);
      const bulk = count * 4 >= this.#length;
      const old = extent && !bulk ? scanExtent(column.buffer, at, at + count) : undefined;
      writeValues(column, at, input, 0);
      // Updating an index costs as much as rebuilding it for large ranges, and
      // data replaced in bulk is often replaced again before it pays off.
      if (bulk) {
        this.#indexes.delete(field);
        this.#replaced = this.#version + 1;
      } else {
        this.#indexes
          .get(field)
          ?.update(column.buffer, this.#start + start, this.#start + start + count);
      }
      this.#sorted.delete(field);
      const removed = bulk || !!(old && extent && (old[0] === extent[0] || old[1] === extent[1]));
      if (column.kind === "category") this.#compactDictionary(column, column.given);
      else this.#extendDerived(field, column.buffer, at, count, removed);
    }
    this.#modified = this.#version + 1;
    this.#changed({
      dropped: 0,
      appended: 0,
      updated: { start, end: start + count },
      fields: entries.map(([field]) => field),
      reset: false,
    });
  }

  /** Replaces every value of one field, keeping the row count. */
  setColumn<K extends FieldName<S>>(field: K, values: ValuesOf<S[K]>): void {
    if (untagged(values as ArrayLike<unknown>)[0].length !== this.length) {
      throw new RangeError(`setColumn() needs ${this.#length} values`);
    }
    this.replace(0, { [field]: values } as unknown as Partial<Batch<S>>);
  }

  /**
   * Replaces all data. The new columns must have the same fields; values are
   * read as each field's existing kind, so numeric arrays work for time
   * fields (of instants) and empty arrays for category fields.
   */
  reset(columns: { [K in keyof S]: ColumnInput }): void {
    const inputs = columns as Record<string, ColumnInput>;
    if (Object.keys(inputs).length !== this.#current().#columns.size)
      throw new TypeError("reset() must keep the same fields");
    const next = new Map<string, Column>();
    let length: number | undefined;
    for (const [field, existing] of this.#columns) {
      const input = inputs[field];
      if (input === undefined) throw new TypeError(`reset() is missing field "${field}"`);
      const column = createColumnOfKind(existing.kind, input);
      if (column.kind !== existing.kind)
        throw new TypeError(
          `reset() must keep field "${field}" as ${existing.kind}${!this.#length && existing.kind === "number" && column.kind === "category" ? UNTYPED : ""}`,
        );
      if (existing.kind === "time" && column.kind === "time") {
        const { clock = existing.clock } = column;
        if (existing.clock && (clock === "UTC") !== (existing.clock === "UTC"))
          throw new TypeError(
            `reset() must keep field "${field}" of ${existing.clock === "UTC" ? "times without a zone (naive: true)" : "instants"}`,
          );
        column.clock = clock;
      }
      length = rowsOf(field, column, length);
      next.set(field, column);
    }
    this.#columns = next;
    this.#start = 0;
    this.#length = length ?? 0;
    this.#capacity = this.#length;
    this.#rowOffset = 0;
    this.#generation++;
    this.#sorted.clear();
    this.#extents.clear();
    this.#indexes.clear();
    this.#replaced = this.#version + 1;
    this.#modified = this.#version + 1;
    if (this.#length > this.#limit) this.#dropFront(this.#length - this.#limit);
    this.#changed({ dropped: 0, appended: 0, updated: null, fields: [], reset: true });
  }

  /**
   * Runs `change`, whose writes (appends, drops, replaces) listeners hear
   * as one change once it returns, so they never see a state half made.
   * It does not roll back: if `change` throws, the writes made before stay,
   * are reported, and the error is thrown on. A transaction inside one
   * joins it; one inside a listener is told when it returns, as a write
   * there is.
   */
  transaction(change: () => void): void {
    if (this.#depth === 0 && this.#waiting)
      for (const target of this.#waiting.keys()) {
        const table = target.deref();
        try {
          if (table) table.#current();
        } catch {
          // It waits on, and throws to whoever reads it.
        }
      }
    this.#together(change);
  }

  #together(change: () => void) {
    this.#current();
    if (this.#depth++ === 0)
      this.#pending = {
        offset: this.#rowOffset,
        length: this.#length,
        from: Number.POSITIVE_INFINITY,
        to: 0,
        fields: [],
        reset: false,
        changed: false,
      };
    try {
      change();
    } finally {
      if (--this.#depth === 0) {
        const pending = this.#pending!;
        this.#pending = undefined;
        if (pending.changed) this.#tell(this.#settle(pending));
      }
    }
  }

  /** Calls `listener` after every change. Returns an unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.#current().#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** This table, once brought up to date where its rows wait to be read (see `wait`). */
  #current(): this {
    if (this.#behind) this.#catchUp();
    return this;
  }

  /** Apart, as every read passes `#current`. */
  #catchUp() {
    const catchUp = this.#behind!;
    this.#behind = undefined;
    try {
      catchUp();
    } catch (error) {
      this.#behind = catchUp;
      throw error;
    }
  }

  /** A field's column; of one `absent`, an empty one of `kind`. */
  #column(field: string, kind: "number" | "category" = "number"): Column {
    const column = this.#current().#columns.get(field);
    if (column) return column;
    if (!absent(this, field)) throw new Error(`Unknown field "${field}"`);
    this.#views.delete(field);
    return createColumnOfKind(kind, []);
  }

  /** Gives time columns without a clock yet the one their first values are on. */
  #tellClocks(entries: Entry[]) {
    for (const [field, , clock] of entries) {
      const column = this.#columns.get(field)!;
      if (column.kind === "time") column.clock ??= clock;
    }
  }

  /**
   * Copies the values of `entries` that view this table's own storage,
   * which compaction could overwrite before they are read (a buffer not
   * made yet is no one's).
   */
  #takeApart(entries: Entry[]) {
    const typed = entries.filter(([, values]) => isNumericArray(values)) as [
      string,
      NumericArray,
      Clock | undefined,
    ][];
    if (typed.length === 0) return;
    const apart = new Set(typed.map(([, values]) => values.buffer));
    for (const column of this.#columns.values())
      if (!column.deferred) apart.delete(column.buffer.buffer);
    for (const entry of typed) if (!apart.has(entry[1].buffer)) entry[1] = entry[1].slice();
  }

  #view(field: string, buffer: NumericArray): NumericArray {
    let view = this.#views.get(field);
    if (view === undefined) {
      view =
        this.#start === 0 && this.#length === buffer.length
          ? buffer
          : buffer.subarray(this.#start, this.#start + this.#length);
      this.#views.set(field, view);
    }
    return view;
  }

  #dropFront(count: number) {
    // Dropping a row that held an extreme leaves the extent unknown.
    for (const [field, extent] of this.#extents) {
      const { buffer } = this.#columns.get(field)!;
      const left = extent && scanExtent(buffer, this.#start, this.#start + count);
      if (left && (left[0] <= extent[0] || left[1] >= extent[1])) this.#extents.delete(field);
    }
    this.#start += count;
    this.#length -= count;
    this.#rowOffset += count;
    if (this.#length === 0) {
      // Storage starts over at position 0.
      this.#start = 0;
      this.#rebuildIndexes();
    }
    if (count === 0) return;
    // Dropping rows can remove the inversion that made a field unsorted.
    for (const [field, sorted] of this.#sorted) if (!sorted) this.#sorted.delete(field);
    for (const column of this.#columns.values()) {
      if (column.kind === "category") this.#compactDictionary(column);
    }
  }

  /**
   * Rolling windows over changing categories, and labels written over,
   * would otherwise grow the dictionary forever. When it holds more than
   * twice as many entries as there are live rows, and entries `kept` from its
   * start used or not, unused entries are removed and codes renumbered,
   * keeping the order of the survivors.
   */
  #compactDictionary(column: CategoryColumn, kept = 0) {
    if (column.dictionary.length <= 2 * (this.#length + kept) + 64) return;
    // Codes borrowed from the caller (encodedCategory) are copied before
    // they are renumbered.
    if (!column.owned) own(column);
    const end = this.#start + this.#length;
    const remap = new Int32Array(column.dictionary.length).fill(-1).fill(0, 0, kept);
    for (let i = this.#start; i < end; i++) {
      const code = column.buffer[i]!;
      if (code >= 0) remap[code] = 0;
    }
    const survivors: string[] = [];
    let given = 0;
    for (let code = 0; code < remap.length; code++) {
      if (remap[code] === 0) {
        remap[code] = survivors.length;
        survivors.push(column.dictionary[code]!);
        if (code < column.given) given++;
      }
    }
    for (let i = this.#start; i < end; i++) {
      const code = column.buffer[i]!;
      if (code >= 0) column.buffer[i] = remap[code]!;
    }
    column.dictionary.length = 0;
    // One by one: a call takes only so many arguments.
    for (const label of survivors) column.dictionary.push(label);
    column.given = given;
    column.codes = undefined;
    column.revision++;
  }

  /** Makes room for `count` rows after the live slice. */
  #reserve(count: number) {
    const required = this.#length + count;
    const owned = [...this.#columns.values()].every((column) => column.owned);
    if (owned && this.#start + required <= this.#capacity) return;
    // Compacting in place is only worth it when it leaves real slack;
    // otherwise frequent compactions would cost O(length) per append.
    if (owned && required * GROWTH <= this.#capacity) {
      for (const column of this.#columns.values()) {
        column.buffer.copyWithin(0, this.#start, this.#start + this.#length);
      }
      this.#start = 0;
      this.#rebuildIndexes();
      return;
    }
    this.#reallocate(Math.max(MIN_CAPACITY, Math.ceil(required * GROWTH)));
  }

  /** Moves the live rows of every column into new owned buffers. */
  #reallocate(capacity: number) {
    for (const column of this.#columns.values()) {
      const live = column.buffer.subarray(this.#start, this.#start + this.#length);
      const next = new (column.buffer.constructor as new (length: number) => NumericArray)(
        capacity,
      );
      next.set(live);
      column.buffer = next as never;
      column.owned = true;
    }
    this.#start = 0;
    this.#capacity = capacity;
    this.#rebuildIndexes();
  }

  /**
   * Rebuilds indexes after rows moved within or between buffers. Moves
   * happen once per many appended rows, so this costs O(1) per row on
   * average and keeps streaming charts indexed.
   */
  #rebuildIndexes() {
    for (const field of this.#indexes.keys()) {
      this.#indexes.set(
        field,
        new MinMaxIndex(this.#columns.get(field)!.buffer, this.#start + this.#length),
      );
    }
  }

  /**
   * Updates cached sortedness and extents for rows just written at `at`,
   * reading the stored values (after integer wrapping or float rounding).
   */
  #extendDerived(field: string, buffer: NumericArray, at: number, count: number, removed: boolean) {
    if (this.#sorted.get(field) === true) {
      const from = at > this.#start ? at - 1 : at;
      this.#sorted.set(field, isAscending(buffer, from, at + count));
    }
    const extent = this.#extents.get(field);
    if (removed || extent === undefined) {
      this.#extents.delete(field);
      return;
    }
    const added = scanExtent(buffer, at, at + count);
    if (!added) return;
    this.#extents.set(
      field,
      extent ? [Math.min(extent[0], added[0]), Math.max(extent[1], added[1])] : added,
    );
  }

  /** Rows from `start` on moved (see `moved`). */
  #moved(start: number, modified: boolean) {
    for (const [field, index] of this.#indexes)
      index.update(
        this.#columns.get(field)!.buffer,
        this.#start + start,
        this.#start + this.#length,
      );
    this.#sorted.clear();
    this.#indexViews.clear();
    this.#writes = ++written;
    if (modified) this.#modified = this.#version + 1;
  }

  #changed(change: TableChange) {
    this.#views.clear();
    this.#indexViews.clear();
    this.#writes = ++written;
    const pending = this.#pending;
    if (!pending) {
      this.#tell(change);
      return;
    }
    // Recorded by slot, which later drops leave in place.
    const offset = this.#rowOffset;
    pending.changed = true;
    pending.reset ||= change.reset;
    if (change.updated) {
      pending.from = Math.min(pending.from, offset + change.updated.start);
      pending.to = Math.max(pending.to, offset + change.updated.end);
      for (const field of change.fields)
        if (!pending.fields.includes(field)) pending.fields.push(field);
    }
  }

  #tell(change: TableChange) {
    this.#version++;
    if (this.#waiting)
      for (const [target, catchUp] of this.#waiting) {
        const table = target.deref();
        if (table && table.#listeners.size === 0) table.#behind = catchUp;
      }
    for (const listener of this.#listeners) listener(change);
  }

  /**
   * One change for a transaction's writes: the rows it found and kept
   * stay where they were, less those dropped, with the updates among them;
   * every row after them is new.
   */
  #settle(pending: Pending): TableChange {
    if (pending.reset) return { dropped: 0, appended: 0, updated: null, fields: [], reset: true };
    const offset = this.#rowOffset;
    const length = this.#length;
    const dropped = Math.min(offset - pending.offset, pending.length);
    const from = Math.max(0, pending.from - offset);
    const to = Math.min(length, pending.to - offset);
    return {
      dropped,
      appended: length - pending.length + dropped,
      updated: from < to ? { start: from, end: to } : null,
      fields: from < to ? pending.fields : [],
      reset: false,
    };
  }
}

/** A field's values in a batch, and the clock its times are tagged with, then found on. */
type Entry = [field: string, values: ArrayLike<unknown>, clock: Clock | undefined];

const entriesOf = (batch: object): Entry[] =>
  Object.entries(batch).map(([field, input]) => {
    const [values, clock] = untagged(input);
    return [field, values, clock];
  });

/** A column's rows, which must be the other columns' (`length`, when there are others). */
function rowsOf(field: string, column: Column, length: number | undefined): number {
  const rows = (column.deferred ?? column.buffer).length;
  if (length !== undefined && rows !== length)
    throw new RangeError(`Column "${field}" has ${rows} rows, expected ${length}`);
  return rows;
}

/**
 * Copies a column's borrowed buffer before it is written, its rows where
 * they were; the other columns keep theirs (a matrix table's coordinates
 * stay unmade).
 */
function own(column: Column): void {
  column.buffer = column.buffer.slice() as never;
  column.owned = true;
}

/**
 * Throws, before anything changes, for a value of a batch that a column
 * keeps (from `skip` on) that is not of its kind (for geometry, not a code
 * of its shapes), naming the change (`method`) and the field; text for a
 * number column of an `empty` table says how to start one of text.
 * Returns the clock a time column's values are on, those of a batch
 * tagged with `tag` among them.
 */
function check(
  column: Column,
  values: ArrayLike<unknown>,
  skip: number,
  method: string,
  field: string,
  tag: Clock | undefined,
  empty = false,
): Clock | undefined {
  // Geometry codes are checked by their column.
  column.check?.(values);
  let i = skip;
  try {
    if (column.kind === "time") {
      const reader = new TimeReader(column.clock, tag);
      if (isNumericArray(values)) reader.take(values, skip);
      else for (; i < values.length; i++) reader.read(values[i], i);
      return reader.clock;
    }
    if (isNumericArray(values)) return undefined;
    for (; i < values.length; i++) {
      const value = values[i];
      if (typeof value === "number") continue;
      if (column.kind !== "category") toNumber(value, i);
      else if (value != null && typeof value !== "string")
        throw new TypeError(
          `row ${i}: expected a string or number; received ${JSON.stringify(value)}`,
        );
    }
  } catch (error) {
    // Text for a number column of an empty table: an empty array made it.
    const hint = empty && column.kind === "number" && typeof values[i] === "string";
    throw new TypeError(`${method} "${field}": ${(error as Error).message}${hint ? UNTYPED : ""}`);
  }
  return undefined;
}

/** Writes values `check` accepted, from `skip` on, at buffer position `at`. */
function writeValues(column: Column, at: number, values: ArrayLike<unknown>, skip: number) {
  const target = column.buffer;
  if (column.kind === "category") {
    for (let i = skip; i < values.length; i++)
      target[at + i - skip] = encode(column, values[i] as CategoryValue | null);
    return;
  }
  if (isNumericArray(values)) {
    target.set(skip === 0 ? values : values.subarray(skip), at);
    return;
  }
  const time = column.kind === "time";
  for (let i = skip; i < values.length; i++) {
    const value = values[i];
    target[at + i - skip] = typeof value === "number" ? value : toNumber(value, i, time);
  }
}

function isAscending(values: NumericArray, start: number, end: number): boolean {
  let previous = -Infinity;
  for (let i = start; i < end; i++) {
    const value = values[i]!;
    if (!(value >= previous)) return false;
    previous = value;
  }
  return true;
}

function finiteEnds(values: NumericArray): readonly [number, number] | undefined {
  let lo = 0;
  let hi = values.length - 1;
  while (lo <= hi && !Number.isFinite(values[lo]!)) lo++;
  while (hi >= lo && !Number.isFinite(values[hi]!)) hi--;
  return lo <= hi ? [values[lo]! + 0, values[hi]! + 0] : undefined;
}

/** [min, max] of finite values in `values[start, end)`. */
export function scanExtent(
  values: ArrayLike<number>,
  start: number,
  end: number,
): [number, number] | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (let i = start; i < end; i++) {
    const value = values[i]!;
    if (value < min && value > -Infinity) min = value;
    if (value > max && value < Infinity) max = value;
  }
  // Adding 0 makes a zero 0 whether its row holds 0 or -0, so that ranges kept say what one read anew does.
  return min <= max ? [min + 0, max + 0] : undefined;
}

/**
 * [min, max] of the finite values above zero, which log scales span; of
 * the values at `positions`, where given.
 */
export function positiveExtent(
  values: ArrayLike<number>,
  positions?: ArrayLike<number>,
): [number, number] | undefined {
  let lo = Number.POSITIVE_INFINITY;
  let hi = 0;
  const length = positions ? positions.length : values.length;
  for (let k = 0; k < length; k++) {
    const v = values[positions ? positions[k]! : k]!;
    if (v > 0 && v < Number.POSITIVE_INFINITY) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return hi > 0 ? [lo, hi] : undefined;
}

/**
 * Creates a table from columns. Typed arrays are used without copying; plain
 * arrays are converted once. Strings become dictionary-encoded categories and
 * Dates become epoch-millisecond time fields.
 */
export function table<const T extends Record<string, ColumnInput>>(
  columns: T,
  options?: TableOptions,
): Table<SchemaOf<T>> {
  checkOptions("table", options, ...TABLE_OPTIONS);
  return new Table<SchemaOf<T>>(columns, options);
}

/** The kind of a field read from properties of type `V`, null and undefined aside. */
type KindOfProperty<V> = unknown extends V
  ? FieldKind
  : V extends Date
    ? "time"
    : V extends string
      ? "category"
      : "number";

/** The properties of rows of type `R`: any that one of a union's types has. */
type PropertyOf<R> = R extends unknown ? keyof R & string : never;

/** The values of property `K` in rows of type `R`, of a union's types those that have it. */
type ValueIn<R, K> = R extends unknown ? (K extends keyof R ? Present<R[K]> : never) : never;

/**
 * The schema of rows of type `R`, as `fromRows` reads them: their number,
 * string, and Date properties. Rows whose properties are known only at
 * runtime take any field, checked then.
 */
export type RowSchema<R> = {
  [K in PropertyOf<R> as ValueIn<R, K> extends number | Date | string
    ? K
    : unknown extends ValueIn<R, K>
      ? K
      : never]: KindOfProperty<ValueIn<R, K>>;
};

/** Kinds `fromRows` reads fields as: rows' properties, in place of their values' kinds, and others they lack. */
export type RowTypes<R> = { readonly [K in keyof RowSchema<R>]?: RowKind } & {
  readonly [field: string]: RowKind | undefined;
};

type RowKind = "number" | "time" | "category";

/** The schema of rows read with `types`: those kinds in place of the values'. */
type TypedRowSchema<R, T> = {
  [K in keyof RowSchema<R> | keyof T]: K extends keyof T
    ? Exclude<T[K], undefined>
    : K extends keyof RowSchema<R>
      ? RowSchema<R>[K]
      : never;
};

/**
 * Converts row objects into a table. Number, Date, and string properties
 * become fields: numbers, times, and categories, each by its first value
 * in any row, in the order the rows name them; a row without a property
 * lacks its value. Pass `fields` to pick them, and `types` to read a
 * property as another kind: "time" for epoch milliseconds or ISO 8601
 * strings (read as `time` reads them), "category" for numeric codes. `types`
 * declares its fields: no rows, or none with a value, still make them. Of
 * no rows, a mark may name fields nothing declares, and draws nothing.
 */
export function fromRows<
  R extends object,
  const T extends RowTypes<R> = Record<never, never>,
  const F extends keyof TypedRowSchema<R, T> & string = keyof TypedRowSchema<R, T> & string,
>(
  rows: readonly R[],
  options: TableOptions & { fields?: readonly F[]; types?: T } = {},
): Table<Pick<TypedRowSchema<R, T>, F>> {
  checkOptions("fromRows", options, "fields", "types", ...TABLE_OPTIONS);
  const { fields, types = {}, ...tableOptions } = options;
  for (const [field, kind] of Object.entries(types))
    if (kind !== "number" && kind !== "time" && kind !== "category")
      throw new TypeError(
        `fromRows types.${field}: expected "number", "time", or "category"; received ${JSON.stringify(kind)}`,
      );
  if (!Array.isArray(rows)) throw notRows("fromRows", rows);
  const table = readRows<Pick<TypedRowSchema<R, T>, F>>(
    "fromRows",
    rows,
    tableOptions,
    types,
    fields,
  );
  for (const field of rows.length ? (fields ?? []) : [])
    if (!table.has(field))
      throw new TypeError(
        `fromRows fields: "${field}" holds no numbers, strings, or Dates; leave it out`,
      );
  return table;
}

/** A field as `readRows` reads it: its kind, declared or told by its first value ("" for none a table holds), and its values. */
interface RowField {
  readonly field: string;
  readonly rows: readonly AnyRow[];
  kind: "number" | "time" | "category" | "" | undefined;
  values: Float64Array | unknown[] | undefined;
  /** What reads its times, all on one clock. */
  times?: TimeReader;
}

type AnyRow = Readonly<Record<string, unknown>>;

/** The table of `rows` (see `fromRows`), `where` naming what was given them. */
function readRows<S extends Schema>(
  where: string,
  given: readonly object[],
  options: TableOptions = {},
  types: Record<string, unknown> = {},
  picked?: readonly string[],
): Table<S> {
  const rows = given as readonly AnyRow[];
  const { length } = rows;
  const read: RowField[] = [];
  const names: string[] = picked ? [...picked] : [];
  // Some rows at a time, each field of theirs in turn: wide rows are far
  // apart in memory, and a pass over all of them for each field would load
  // each row once a field.
  for (let start = 0; start < length; start += 256) {
    const end = Math.min(start + 256, length);
    if (!picked) findNames(where, rows, start, end, names);
    for (const [at, field] of names.entries()) {
      read[at] ??= {
        field,
        // Every object has a "constructor": a row has a field of such a name where it is its own.
        rows:
          field in Object.prototype
            ? rows.map((row) => (Object.hasOwn(row, field) ? row : Object.create(null)))
            : rows,
        kind: kindOf(types, field),
        values: undefined,
      };
      const column = read[at];
      try {
        readField(column, start, end);
      } catch (error) {
        throw new TypeError(`${where} "${field}": ${(error as Error).message}`);
      }
    }
  }
  if (!picked) for (const field in types) if (!names.includes(field)) names.push(field);
  // Without a prototype, whose "__proto__" would take that field.
  const columns: Record<string, unknown> = Object.create(null);
  // Text not declared a category goes as it is, so that its column knows (see `CategoryColumn`).
  for (const [at, field] of names.entries()) {
    const {
      kind,
      values = new Array(length),
      times,
    } = read[at] ?? ({ kind: kindOf(types, field) } as RowField);
    // A field picked of no rows is as untold as any other.
    if (kind !== "" && (length || kind))
      columns[field] =
        kind === "time"
          ? { kind, values, clock: times?.clock }
          : kind === "category" && kindOf(types, field)
            ? { kind, values }
            : values;
  }
  const table = new Table<S>(columns as Record<string, ColumnInput>, options);
  if (!length) learning.set(table, null);
  return table;
}

const kindOf = (types: Record<string, unknown>, field: string) =>
  (Object.hasOwn(types, field) ? types[field] : undefined) as RowField["kind"];

/** Adds to `names` the properties of `rows[start, end)` it lacks, in the order met. */
function findNames(
  where: string,
  rows: readonly AnyRow[],
  start: number,
  end: number,
  names: string[],
): void {
  for (let i = start; i < end; i++) {
    const row = rows[i]!;
    if (typeof row !== "object" || !row) throw notRows(where, row, i);
    // Rows mostly name the same properties in the same order: each is
    // looked for after the last.
    let at = 0;
    for (const name in row)
      if (names[at++] !== name) {
        at = names.indexOf(name) + 1;
        if (!at && Object.hasOwn(row, name)) at = names.push(name);
      }
  }
}

/** Reads `rows[start, end)`'s values of a column, its kind too while no value told it. */
function readField(column: RowField, start: number, end: number): void {
  const { field, rows } = column;
  for (let i = start; column.kind === undefined; i++) {
    if (i === end) return;
    const value = rows[i]![field];
    if (value != null)
      column.kind =
        typeof value === "string"
          ? "category"
          : value instanceof Date
            ? "time"
            : typeof value === "number"
              ? "number"
              : "";
  }
  const { kind } = column;
  if (kind === "category") {
    column.values ??= new Array(rows.length);
    const values = column.values as unknown[];
    for (let i = start; i < end; i++) values[i] = rows[i]![field];
  } else if (kind) {
    column.values ??= new Float64Array(rows.length).fill(Number.NaN, 0, start);
    if (kind === "time") column.times ??= new TimeReader();
    readNumbers(rows, field, start, end, column.times, column.values as Float64Array);
  }
}

/** Reads numbers or times: a loop of its own, which is compiled for it alone. */
function readNumbers(
  rows: readonly AnyRow[],
  field: string,
  start: number,
  end: number,
  times: TimeReader | undefined,
  out: Float64Array,
): void {
  if (times) for (let i = start; i < end; i++) out[i] = times.read(rows[i]![field], i);
  else for (let i = start; i < end; i++) out[i] = toNumber(rows[i]![field], i);
}

/** The error for data at `where` that is no rows: not here yet, columns, or a list of numbers, whose row `at` is one. */
function notRows(where: string, given: unknown, at?: number): TypeError {
  const [expected, fix] =
    at === undefined
      ? ["an array of row objects or a table", "wait until the data is here"]
      : [`row ${at} to be an object`, "leave it out"];
  return new TypeError(
    `${where}: expected ${expected}; received ${typeof given === "object" && given ? "an object" : given}; ${given == null ? fix : "give columns of values to table({ name: values })"}`,
  );
}

/** The tables of arrays of rows given where a table is taken, one an array, however many are given it. */
const implied = new WeakMap<object, Table>();

/**
 * The table of `data`, itself or an array of rows, which is read as
 * `fromRows(rows)` once: whatever is given the same array shares its table
 * while its length is the same, and a new array is new data. `where` names
 * what was given it.
 */
// biome-ignore lint/suspicious/noExplicitAny: a table of any schema.
export function tableOf(data: Table<any> | readonly object[], where: string): Table {
  // By a method, as tables of another copy of Herceg are read too.
  if (typeof (data as Table | undefined)?.numbers === "function") return data as Table;
  if (!Array.isArray(data)) throw notRows(where, data);
  let table = implied.get(data);
  // Rows pushed to the array, or taken from it, are new data as well.
  if (table?.length !== data.length) {
    table = readRows(where, data);
    implied.set(data, table);
  }
  return table!;
}

/**
 * Whether the `data` among a mark component's `props` is on its way:
 * undefined or null. `props` without `data` do not say so.
 */
export function awaitsData(props: object | null): boolean {
  return !!props && "data" in props && props.data == null;
}
