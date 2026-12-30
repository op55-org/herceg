// Column storage. A column owns one typed buffer; the table that holds it
// decides which slice of the buffer is live (see table.ts).

import type { GeometryInput, GeometrySet } from "./geometry.ts";
import { hasOffset, isoTime } from "./iso-time.ts";

export type NumericArray =
  | Float64Array
  | Float32Array
  | Int32Array
  | Uint32Array
  | Int16Array
  | Uint16Array
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray;

/**
 * How a field is stored and interpreted.
 * - `number`: numeric values; NaN marks a missing value in float columns.
 * - `time`: epoch milliseconds stored like `number`, from numbers, Dates, or
 *   ISO 8601 strings.
 * - `category`: dictionary-encoded strings; code -1 marks a missing value.
 * - `geometry`: codes into a set of shapes (data/geometry.ts); -1 marks none.
 */
export type FieldKind = "number" | "time" | "category" | "geometry";

/**
 * Whose clock a time column's values are read on:
 * - `"UTC"`: times without a zone (dates, text without an offset), kept as
 *   written: their parts in UTC.
 * - `"local"`: instants, shown on the reader's clock.
 * - an IANA zone: instants that start calendar buckets of that zone.
 */
export type Clock = string;

export interface NumberColumn {
  readonly kind: "number" | "time";
  /** A time column's clock, set by its first value or tag: undefined for numbers, and until then. */
  clock?: Clock | undefined;
  buffer: NumericArray;
  /** False while the buffer is a caller's typed array; it is copied before any write. */
  owned: boolean;
  readonly check?: undefined;
  readonly deferred?: Deferred | undefined;
}

export interface CategoryColumn {
  readonly kind: "category";
  buffer: Int32Array;
  owned: boolean;
  readonly dictionary: string[];
  /** How many of its first labels came with the column, whose order edits keep, used or not. */
  given: number;
  /** Code lookup for the dictionary; built lazily on first append. */
  codes: Map<string, number> | undefined;
  /** How many times the codes were renumbered (see `Table.categories`). */
  revision: number;
  /** Whether its values alone made it one: text not declared a category. */
  inferred?: boolean;
  readonly check?: undefined;
  readonly deferred?: Deferred | undefined;
}

/**
 * What a column whose buffer is made when first read holds until then, such
 * as a matrix table's coordinates (data/matrix.ts), which hold a value per
 * row only then: its rows and the bytes it takes. Undefined once made.
 */
export interface Deferred {
  readonly length: number;
  readonly byteLength: number;
}

export interface GeometryColumn {
  readonly kind: "geometry";
  buffer: Int32Array;
  owned: boolean;
  /** The shapes codes point into; shared, never written. */
  readonly set: GeometrySet;
  /** Throws unless values are codes of the set, before a table writes them. */
  readonly check: (values: ArrayLike<unknown>) => void;
  readonly deferred?: undefined;
}

export type Column = NumberColumn | CategoryColumn | GeometryColumn;

/** A time as tables take it: epoch milliseconds, a Date, or an ISO 8601 string. */
export type TimeValue = Date | number | string;

/** Marks a numeric array, or a list of Dates or ISO 8601 strings, as a time column. */
export interface TimeInput {
  readonly kind: "time";
  readonly values: ArrayLike<number> | readonly (TimeValue | null | undefined)[];
  /** What the values are read on, where they do not say (see `Table.clock`): "UTC" for `naive` times. */
  readonly clock?: Clock | undefined;
}

/**
 * A time column: epoch milliseconds, Dates, or ISO 8601 strings. Text
 * without an offset ("2026-01-31", "2026-01-31T09:30") is a time without a
 * zone, shown as written wherever it is read; text with one, numbers, and
 * Dates are instants, shown on the reader's clock. A column holds one of
 * the two. With `naive`, numbers and Dates are times without a zone too,
 * their parts read in UTC.
 */
export function time(
  values: TimeInput["values"],
  options: { readonly naive?: boolean } = {},
): TimeInput {
  return options.naive ? { kind: "time", values, clock: "UTC" } : { kind: "time", values };
}

/** A time column of `values` on `clock`, as another table's column has it. */
export const timeOn = (clock: Clock | undefined, values: TimeInput["values"]): TimeInput => ({
  kind: "time",
  values,
  clock,
});

/** `values` and the clock they are tagged with, of a batch's values for a time field. */
export function untagged(
  input: ArrayLike<unknown> | TimeInput,
): [values: ArrayLike<unknown>, clock?: Clock | undefined] {
  return (input as TimeInput).kind === "time"
    ? [(input as TimeInput).values, (input as TimeInput).clock]
    : [input as ArrayLike<unknown>];
}

/** A category as tables take it: its label, or a number (a year, a code, an id) read as one. */
export type CategoryValue = string | number;

/**
 * A category column: labels, or numbers read as labels (tagged, as needed
 * when it may start empty or holds numbers), or dictionary codes with
 * their dictionary.
 */
export type CategoryInput =
  | {
      readonly kind: "category";
      readonly values: NumericArray | readonly (CategoryValue | null | undefined)[];
    }
  | {
      readonly kind: "category";
      /** Index into `dictionary` per row; -1 for missing values. */
      readonly codes: Int32Array;
      /** Distinct values. */
      readonly dictionary: readonly string[];
    };

/**
 * A category column of strings, or of numbers such as years, status codes,
 * or ids: each distinct value is a category, labeled as `String` writes it
 * (NaN is missing), in order of first appearance.
 */
export function category(
  values: NumericArray | readonly (CategoryValue | null | undefined)[],
): CategoryInput {
  return { kind: "category", values };
}

/**
 * Dictionary-encoded categories, as delivered by Arrow, pandas, or Polars.
 * The codes are used without copying until the table writes to them.
 */
export function encodedCategory(codes: Int32Array, dictionary: readonly string[]): CategoryInput {
  return { kind: "category", codes, dictionary };
}

export type ColumnInput =
  | NumericArray
  | readonly (number | null | undefined)[]
  | readonly (Date | null | undefined)[]
  | readonly (string | null | undefined)[]
  | TimeInput
  | CategoryInput
  | GeometryInput;

export function isNumericArray(value: unknown): value is NumericArray {
  return ArrayBuffer.isView(value) && !(value instanceof DataView) && !isBigIntArray(value);
}

function isBigIntArray(value: ArrayBufferView): boolean {
  return value instanceof BigInt64Array || value instanceof BigUint64Array;
}

const getTime = Date.prototype.getTime;

/**
 * A value of a number or time field as stored: Dates as epoch
 * milliseconds, and in time fields ISO 8601 strings too; NaN for a missing
 * value. Throws for others, naming their `row` when given.
 */
export function toNumber(value: unknown, row?: number, time?: boolean): number {
  if (value == null) return Number.NaN;
  if (typeof value === "number") return value;
  // Read as Date's own method does, so that what was checked is what is written.
  if (value instanceof Date) return getTime.call(value);
  const parsed = time && typeof value === "string" ? isoTime(value) : Number.NaN;
  if (!Number.isNaN(parsed)) return parsed;
  throw new TypeError(
    `${row === undefined ? "" : `row ${row}: `}expected ${time ? "an ISO 8601 time, a Date, or epoch milliseconds" : "a number"}; received ${JSON.stringify(value)}`,
  );
}

/** Epoch milliseconds of a time, as `toNumber` reads values of time fields. */
export const toMilliseconds = (value: TimeValue | null | undefined, row?: number): number =>
  toNumber(value, row, true);

/**
 * Reads the values of one time column in turn, holding them to one clock:
 * the column's (`clock`), else the first value's. Numbers and Dates are
 * instants, unless `tag` says otherwise. Throws for a value of the other
 * kind, naming its row.
 */
export class TimeReader {
  clock: Clock | undefined;
  readonly #tag: Clock;

  constructor(clock?: Clock, tag: Clock = "local") {
    this.clock = clock;
    this.#tag = tag;
  }

  read(value: unknown, row?: number): number {
    // Most values: numbers and Dates of a column already on their clock.
    if (this.clock === this.#tag) {
      if (typeof value === "number") return value;
      if (value instanceof Date) return getTime.call(value);
    }
    const time = toNumber(value, row, true);
    if (Number.isNaN(time)) return time;
    const clock = typeof value !== "string" ? this.#tag : hasOffset(value) ? "local" : "UTC";
    this.clock ??= clock;
    if ((clock === "UTC") !== (this.clock === "UTC"))
      throw new TypeError(
        `${row === undefined ? "" : `row ${row}: `}${
          clock === "UTC"
            ? `the column holds instants, and ${JSON.stringify(value)} has no zone; write its offset ("2026-01-31T09:30Z")`
            : `the column holds times without a zone, and ${JSON.stringify(value)} is an instant; write it without an offset, or give the column naive: true`
        }`,
      );
    return time;
  }

  /** `values`, a typed array, as they are from place `i` on: the first number there stands for all. */
  take(values: NumericArray, i = 0): void {
    for (; i < values.length; i++)
      if (!Number.isNaN(values[i]!)) {
        this.read(values[i], i);
        return;
      }
  }
}

/**
 * An array as a column stores it: each value as `read` gives it. A loop, as
 * `Float64Array.from(values, read)` runs an array through its iterator in
 * V8, 30 times slower; loops that many kinds of arrays share are as slow,
 * so only columns use this one.
 */
function stored<T>(
  values: readonly T[],
  read: (value: T, row: number) => number,
): Float64Array<ArrayBuffer> {
  const out = new Float64Array(values.length);
  for (let i = 0; i < out.length; i++) out[i] = read(values[i]!, i);
  return out;
}

function firstPresent(values: ArrayLike<unknown>): unknown {
  for (let i = 0; i < values.length; i++) {
    if (values[i] != null) return values[i];
  }
  return undefined;
}

function createEncodedCategory(codes: Int32Array, dictionary: readonly string[]): CategoryColumn {
  const lookup = new Map<string, number>();
  dictionary.forEach((entry, code) => {
    if (lookup.has(entry)) throw new RangeError(`Category dictionary repeats "${entry}"`);
    lookup.set(entry, code);
  });
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!;
    if (code < -1 || code >= dictionary.length) {
      throw new RangeError(`Category code ${code} at row ${i} is outside the dictionary`);
    }
  }
  return {
    kind: "category",
    buffer: codes,
    owned: false,
    dictionary: [...dictionary],
    given: dictionary.length,
    codes: lookup,
    revision: 0,
  };
}

export function createCategory(
  values: ArrayLike<CategoryValue | null | undefined>,
): CategoryColumn {
  const column: CategoryColumn = {
    kind: "category",
    buffer: new Int32Array(values.length),
    owned: true,
    dictionary: [],
    given: 0,
    codes: new Map(),
    revision: 0,
  };
  for (let i = 0; i < values.length; i++) column.buffer[i] = encode(column, values[i]);
  column.given = column.dictionary.length;
  return column;
}

/** Returns the dictionary code for a value, adding it when new; numbers stand for their labels. */
export function encode(column: CategoryColumn, value: CategoryValue | null | undefined): number {
  if (value == null || Number.isNaN(value)) return -1;
  const label = String(value);
  if (!column.codes) {
    column.codes = new Map(column.dictionary.map((entry, code) => [entry, code]));
  }
  let code = column.codes.get(label);
  if (code === undefined) {
    code = column.dictionary.length;
    column.dictionary.push(label);
    column.codes.set(label, code);
  }
  return code;
}

/**
 * Builds a column from user input. Typed arrays are wrapped without copying
 * and marked as not owned; plain arrays are converted. Without a `time()` or
 * `category()` tag, an empty or all-null array becomes a number column.
 */
export function createColumn(input: ColumnInput): Column {
  if (isNumericArray(input)) return { kind: "number", buffer: input, owned: false };
  if (!Array.isArray(input)) {
    // Geometry inputs build their own column, so only charts using them bundle that code.
    if ((input as GeometryInput).column) return (input as GeometryInput).column();
    const tagged = input as TimeInput | CategoryInput;
    if (tagged.kind === "category") {
      return "codes" in tagged
        ? createEncodedCategory(tagged.codes, tagged.dictionary)
        : createCategory(tagged.values);
    }
    const { values, clock } = tagged;
    const reader = new TimeReader(clock, clock);
    if (isNumericArray(values)) {
      if (clock === undefined) reader.take(values);
      return { kind: "time", buffer: values, owned: false, clock: reader.clock };
    }
    const buffer = Array.isArray(values)
      ? stored(values as readonly TimeValue[], (value, row) => reader.read(value, row))
      : Float64Array.from(values as ArrayLike<TimeValue>, (value, row) => reader.read(value, row));
    return { kind: "time", buffer, owned: true, clock: reader.clock };
  }
  const sample = firstPresent(input);
  if (typeof sample === "string")
    return { ...createCategory(input as readonly (string | null)[]), inferred: true };
  if (sample instanceof Date) {
    return createColumn({ kind: "time", values: input as TimeInput["values"] });
  }
  if (sample === undefined || typeof sample === "number") {
    const buffer = stored(input as readonly (number | null)[], (v) => v ?? Number.NaN);
    return { kind: "number", buffer, owned: true };
  }
  throw new TypeError(`Unsupported column value: ${String(sample)}`);
}

/** The correction for text meeting a number column made from an empty array, which carries no type. */
export const UNTYPED = "; an empty array makes a number column, so start text with category([])";

/** Builds a column of a known kind, as when replacing data under an existing schema. */
export function createColumnOfKind(kind: FieldKind, input: ColumnInput): Column {
  if (kind === "time" && (isNumericArray(input) || Array.isArray(input))) {
    return createColumn({ kind: "time", values: input as TimeInput["values"] });
  }
  if (kind === "category" && (isNumericArray(input) || Array.isArray(input))) {
    return createCategory(input as ArrayLike<CategoryValue | null>);
  }
  return createColumn(input);
}
