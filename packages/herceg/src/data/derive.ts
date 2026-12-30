// Derived tables: rows computed from another table by the spec's transforms
// (filter, calculate, bin, aggregate, rolling, sort). The result is an
// ordinary table that follows its source: rows appended to the source go
// through pipelines that work row by row (filter, calculate, bin) on their
// own, and drops remove the rows they produced; rows only appended are added
// to the groups of an aggregate over such steps; other changes and pipelines
// recompute the table, but for some rolling windows and edits (`follow`).

import type {
  AggregateOp,
  AggregateSpec,
  BinSpec,
  RollingOp,
  RollingSpec,
  TransformSpec,
} from "../spec/spec.ts";
import type { Aggregation } from "./aggregations.ts";
import { binEdges, binOf, checkBins, evenBinOf, evenStep, finiteRange, NO_BINS } from "./bins.ts";
import { bisect } from "./bisect.ts";
import {
  type CategoryColumn,
  type Clock,
  type ColumnInput,
  createCategory,
  encode,
  encodedCategory,
  type FieldKind,
  type NumericArray,
  timeOn,
} from "./column.ts";
import { type DerivedEntry, setContributors } from "./contributor-records.ts";
import { type Expr, expressionOf, type KindOf } from "./expr.ts";
import { compileExpression, type Expression, type Fields } from "./expression.ts";
import { type GeometrySet, geometryOf } from "./geometry.ts";
import { setLineage } from "./lineage.ts";
import { positions, rowSorter } from "./order.ts";
import { absent, learning, readsAbsent, setOrigin } from "./origin.ts";
import { quantileWithin } from "./quantile.ts";
import type { SchemaIn, TableData } from "./row-view.ts";
import {
  type CategoryField,
  checkOptions,
  type FieldName,
  isBehind,
  type NumericField,
  type PositionField,
  type Schema,
  type Table,
  type TableChange,
  table,
  tableOf,
  together,
  wait,
} from "./table.ts";

/**
 * A column between steps. Columns read from the source are not owned and
 * are copied at the end. Geometry columns carry their codes through steps
 * and share their source's shapes.
 */
type Column =
  | { kind: "number" | "time"; values: NumericArray; owned: boolean; clock?: Clock | undefined }
  | { kind: "category"; codes: Int32Array; dictionary: readonly string[]; owned: boolean }
  | { kind: "geometry"; codes: Int32Array; set: GeometrySet; owned: boolean };

/** Rows between steps: columns of one length, and each row's source row slot. */
export class Rows implements Fields {
  readonly length: number;
  readonly columns: Map<string, Column>;
  /** Each row's source row slot (`rowOffset` plus its position), while rows map to source rows. */
  readonly ids: Float64Array | undefined;
  /** Whether a step read a field `absent` from these rows, as numbers. */
  guessed = false;

  constructor(length: number, columns: Map<string, Column>, ids: Float64Array | undefined) {
    this.length = length;
    this.columns = columns;
    this.ids = ids;
  }

  fields(): string[] {
    return [...this.columns.keys()];
  }
  has(name: string): boolean {
    return this.columns.has(name);
  }
  kind(name: string) {
    return this.#column(name).kind;
  }
  /** A time field's clock (see `Table.clock`). */
  clock(name: string): Clock | undefined {
    const column = this.#column(name);
    return column.kind === "time" ? column.clock : undefined;
  }
  numbers(name: string): NumericArray {
    const column = this.#column(name);
    if (column.kind === "category" || column.kind === "geometry")
      throw new TypeError(`field "${name}" holds ${column.kind} values; expected number or time`);
    return column.values;
  }
  categories(name: string): { codes: Int32Array; dictionary: readonly string[] } {
    const column = this.#column(name);
    if (column.kind !== "category")
      throw new TypeError(`field "${name}" holds ${column.kind} values; expected category`);
    return column;
  }

  #column(name: string): Column {
    const column = this.columns.get(name);
    if (!column && absent(this, name)) {
      this.guessed = true;
      return { kind: "number", values: new Float64Array(0), owned: true };
    }
    if (!column) {
      const known = this.fields()
        .map((f) => `"${f}"`)
        .join(", ");
      throw new Error(`no field "${name}"; the rows have ${known}`);
    }
    return column;
  }

  /** The rows at `indexes`, in that order. */
  pick(indexes: ArrayLike<number>): Rows {
    const n = indexes.length;
    const columns = new Map<string, Column>();
    for (const [name, column] of this.columns) {
      if (column.kind === "category" || column.kind === "geometry") {
        const codes = new Int32Array(n);
        for (let i = 0; i < n; i++) codes[i] = column.codes[indexes[i]!]!;
        columns.set(name, { ...column, codes, owned: true });
      } else {
        const values = new Float64Array(n);
        for (let i = 0; i < n; i++) values[i] = column.values[indexes[i]!]!;
        columns.set(name, { ...column, values, owned: true });
      }
    }
    let ids: Float64Array | undefined;
    if (this.ids) {
      ids = new Float64Array(n);
      for (let i = 0; i < n; i++) ids[i] = this.ids[indexes[i]!]!;
    }
    return new Rows(n, columns, ids);
  }

  /** These rows with one column added or replaced. */
  with(name: string, column: Column): Rows {
    const columns = new Map(this.columns);
    columns.set(name, column);
    return new Rows(this.length, columns, this.ids);
  }
}

/**
 * The rows of a table at positions from `from` up to `to`, as views of its columns and
 * dictionaries: steps read them at once, and tables made of them copy both.
 */
function rowsOf(source: Table, from: number, to: number): Rows {
  const n = to - from;
  const columns = new Map<string, Column>();
  for (const name of source.fields()) {
    const kind = source.kind(name);
    if (kind === "category") {
      const { codes, dictionary } = source.categories(name);
      columns.set(name, {
        kind,
        codes: codes.subarray(from, to),
        dictionary,
        owned: false,
      });
    } else if (kind === "geometry") {
      const { codes, set } = source.geometries(name);
      columns.set(name, { kind, codes: codes.subarray(from, to), set, owned: false });
    } else {
      const values = source.numbers(name).subarray(from, to);
      columns.set(name, { kind, values, owned: false, clock: source.clock(name) });
    }
  }
  const ids = new Float64Array(n);
  for (let i = 0; i < n; i++) ids[i] = source.rowOffset + from + i;
  return new Rows(n, columns, ids);
}

/** Whether a step maps each row to at most one row, in order, on its own. */
function rowwise(step: TransformSpec): boolean {
  // Bins of a width or of edges hold the same values whatever other rows there are.
  return (
    "filter" in step || "calculate" in step || ("bin" in step && typeof step.bins === "object")
  );
}

/** Whether a step gives each row one row, in order. */
const keepsRows = (step: TransformSpec) =>
  "calculate" in step || "bin" in step || "rolling" in step;

/**
 * The number of a derived table's first row, as it last read its source:
 * that of the source's row it is of, where every step keeps rows, else null,
 * its rows being its own. Other tables number rows by `rowOffset`.
 */
const firstRows = new WeakMap<Table, { number: number | null }>();

/** The number of a table's first row, which drops leave rows with; rows of a table's own count from 0 at all times. */
function numberOf(table: Table): number {
  const first = firstRows.get(table);
  return first ? (first.number ?? 0) : table.rowOffset;
}

/**
 * How many rows before a row its values read, where every step keeps rows
 * and computes each from those alone; undefined for other steps.
 */
function reachOf(transforms: readonly TransformSpec[]): number | undefined {
  let reach = 0;
  for (const step of transforms) {
    if ("rolling" in step && !step.by?.length) reach += step.size - 1;
    else if (!keepsRows(step) || !rowwise(step)) return undefined;
  }
  return reach;
}

/**
 * Rows after `step`; `counted` hears the edges a bin of a count used, and
 * `trace` where the rows came from. `number` is the first row's, which
 * rolling windows count from.
 */
function apply(
  rows: Rows,
  step: TransformSpec,
  counted?: (edges: Float64Array) => void,
  trace?: Trace,
  number = 0,
  kept?: Kept,
): Rows {
  if ("filter" in step) return filter(rows, step.filter);
  if ("calculate" in step) return calculate(rows, step, kept);
  if ("bin" in step) return bin(rows, step, counted);
  if ("aggregate" in step) return aggregate(rows, step.aggregate, step.by ?? [], trace, kept);
  if ("rolling" in step)
    return rolling(rows, step.rolling, step.size, step.by ?? [], number, trace);
  if ("sort" in step) return sort(rows, step.sort, step.order ?? "ascending", !!trace);
  throw new TypeError(
    `expected a filter, calculate, bin, aggregate, rolling, or sort step; received ${JSON.stringify(step)}`,
  );
}

function filter(rows: Rows, expression: Expression): Rows {
  const test = compileExpression(expression, rows);
  if (test.type !== "boolean")
    throw new TypeError(`expected a true or false expression; received a ${test.type}`);
  const kept: number[] = [];
  for (let i = 0; i < rows.length; i++) if (test.at(i)) kept.push(i);
  return kept.length === rows.length ? rows : rows.pick(kept);
}

function calculate(
  rows: Rows,
  step: Extract<TransformSpec, { calculate: unknown }>,
  kept?: Kept,
): Rows {
  const { calculate: expression, as } = step;
  const value = compileExpression(expression, rows);
  const n = rows.length;
  if (value.type === "string") {
    const column = kept?.labels.get(step) ?? createCategory([]);
    kept?.labels.set(step, column);
    const codes = new Int32Array(n);
    for (let i = 0; i < n; i++) codes[i] = encode(column, value.at(i) as string | null);
    return rows.with(as, {
      kind: "category",
      codes,
      dictionary: column.dictionary,
      owned: true,
    });
  }
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) values[i] = Number(value.at(i));
  const time = timeOf(expression, rows);
  return rows.with(as, {
    kind: time ? "time" : "number",
    values,
    owned: true,
    clock: time?.clock,
  });
}

/** Of a calculation giving a time: its clock, a bucket's zone or its field's. Undefined for others: arithmetic on times gives numbers. */
function timeOf(e: Expression, rows: Rows): { clock: Clock | undefined } | undefined {
  if (!Array.isArray(e)) return undefined;
  const [op, field, , zone] = e as readonly [string, ...string[]];
  if (op === "bucket") return { clock: zone };
  return op === "field" && rows.kind(field!) === "time" ? { clock: rows.clock(field!) } : undefined;
}

/** The default number of bins when `bins` gives neither a width nor edges. */
const BINS = 10;

/**
 * Replaces a field (or adds `as`) with the start of each value's bin, and
 * adds `end` with its end. Bins of a width run from multiples of the step
 * (or from `start`) without end, so appended rows take the bins earlier rows
 * did; a count bins the values the table holds. Values in no bin (missing,
 * below an explicit start, or outside explicit edges) have none.
 */
function bin(
  rows: Rows,
  step: { bin: string; bins?: BinSpec; as?: string; end?: string },
  counted?: (edges: Float64Array) => void,
): Rows {
  const kind = rows.kind(step.bin);
  if (kind === "category" || kind === "geometry")
    throw new TypeError(`field "${step.bin}" holds ${kind} values; expected number or time`);
  const { bins } = step;
  if (bins !== undefined) checkBins(bins, "bins");
  const name = step.as ?? step.bin;
  if (step.end !== undefined && step.end === name)
    throw new TypeError(
      `end: "${step.end}" also names the bins' starts; give the ends another name`,
    );
  const values = rows.numbers(step.bin);
  const n = rows.length;
  const starts = new Float64Array(n);
  const ends = step.end === undefined ? undefined : new Float64Array(n);
  const edges = widthOf(bins) ? undefined : binEdges(bins, finiteRange(values, undefined), BINS);
  if (edges) counted?.(edges);
  const place = binsOf(bins, edges);
  for (let i = 0; i < n; i++) {
    const value = values[i]!;
    const k = place.numberOf(value);
    starts[i] = place.startOf(k, value);
    if (ends) ends[i] = place.endOf(k, value);
  }
  const clock = rows.clock(step.bin);
  const binned = rows.with(name, { kind, values: starts, owned: true, clock });
  return ends ? binned.with(step.end!, { kind, values: ends, owned: true, clock }) : binned;
}

/** Where bins put values (see `binsOf`). */
interface Bins {
  /**
   * The number of the bin holding `value`: NaN for none (missing, below an
   * explicit start, outside edges, or past a bin number a double holds);
   * Infinity for a value starting a bin of its own.
   */
  numberOf(value: number): number;
  /** Bin `k`'s start, for `value` in it: NaN for none. */
  startOf(k: number, value: number): number;
  /** Bin `k`'s end, for `value` in it: NaN for none. */
  endOf(k: number, value: number): number;
}

/** Bins of a width (`{ step, start }`), rather than of a count or edges. */
const widthOf = (bins: BinSpec | undefined) => typeof bins === "object" && !Array.isArray(bins);

/**
 * Where `bins` put values. Bins of a width run from multiples of the step
 * (or from `start`) without end; past 2 ** 53 bins from the start bin
 * numbers are not exact, so each value there starts its own bin, and no
 * bin starts above its values. Bins of `edges` hold their last edge. Either
 * way, a greater value is in the same bin or a later one.
 */
function binsOf(bins: BinSpec | undefined, edges: Float64Array = NO_BINS): Bins {
  if (widthOf(bins)) {
    const { step: width, start } = bins as { step: number; start?: number };
    // Without a start, edges are multiples of the step, the same for every
    // batch of appended rows.
    const edge = binEdgesOf(start ?? 0, width);
    const first = edge(0);
    const own = Number.POSITIVE_INFINITY;
    return {
      numberOf(value) {
        let k = Math.floor((value - first) / width);
        if (!Number.isFinite(k) || (start !== undefined && value < start)) return Number.NaN;
        if (!Number.isSafeInteger(k)) return own;
        // A value belongs to the bin whose edges hold it; division can put one
        // just below an edge it is on (0.3 / 0.1 is 2.999…).
        if (edge(k + 1) <= value) k++;
        else if (edge(k) > value) k--;
        return k;
      },
      startOf: (k, value) => (k === own ? value : Number.isNaN(k) ? k : edge(k)),
      endOf: (k, value) => (k === own ? value + width : Number.isNaN(k) ? k : edge(k + 1)),
    };
  }
  const even = Array.isArray(bins) ? 0 : evenStep(edges);
  return {
    numberOf(value) {
      const at =
        edges.length < 2 ? -1 : even > 0 ? evenBinOf(edges, even, value) : binOf(edges, value);
      return at < 0 ? Number.NaN : at;
    },
    startOf: (k) => (Number.isNaN(k) ? k : edges[k]!),
    endOf: (k) => (Number.isNaN(k) ? k : edges[k + 1]!),
  };
}

/**
 * The edges `start + k × width` of bins, the first exactly `start`. When the
 * start and width are exactly short decimals (0.1, 1000000000.25), edges are
 * counted in whole units of their last decimal, so 0.3 is an edge of 0.1
 * bins; otherwise (1/3, 1e-300, 0.12345678901234566) they are computed
 * directly.
 */
function binEdgesOf(start: number, width: number): (k: number) => number {
  const direct = (k: number) => start + k * width;
  const decimals = Math.max(decimalsOf(start), decimalsOf(width));
  if (decimals === Number.POSITIVE_INFINITY) return direct;
  const scale = 10 ** decimals;
  const first = Math.round(start * scale);
  const unit = Math.round(width * scale);
  const exact =
    Number.isSafeInteger(first) &&
    Number.isSafeInteger(unit) &&
    first / scale === start &&
    unit / scale === width;
  if (!exact) return direct;
  return (k) => {
    const units = first + k * unit;
    return Number.isSafeInteger(units) ? units / scale : direct(k);
  };
}

/**
 * The fewest decimals that write `x` exactly (1 for 0.1, 2 for -0.25), or
 * Infinity when none up to 22 do with a safe integer of units.
 */
function decimalsOf(x: number): number {
  // 10 ** 22 is the largest power of ten a double holds exactly.
  for (let decimals = 0; decimals <= 22; decimals++) {
    const scale = 10 ** decimals;
    const units = Math.round(x * scale);
    if (!Number.isSafeInteger(units)) break;
    if (units / scale === x) return decimals;
  }
  return Number.POSITIVE_INFINITY;
}

/** Rows grouped by `fields`: each row's group, and each group's first row, in order of appearance. */
function groupsOf(rows: Rows, fields: readonly string[]): { group: Int32Array; firsts: number[] } {
  const group = new Int32Array(rows.length);
  const firsts: number[] = [];
  if (fields.length === 0) {
    if (rows.length > 0) firsts.push(0);
    return { group, firsts };
  }
  for (const name of fields) {
    const category = rows.kind(name) === "category";
    const codes = category ? rows.categories(name).codes : valueIds(rows.numbers(name));
    let ids = 1;
    for (let i = 0; i < codes.length; i++) if (codes[i]! >= ids) ids = codes[i]! + 1;
    split(group, Math.max(1, firsts.length), codes, ids + 1, firsts);
  }
  return { group, firsts };
}

/** Each value's id, in order of appearance: values in runs, as binned times are, are looked up once a run. */
function valueIds(values: NumericArray): Int32Array {
  const ids = new Map<number, number>();
  const out = new Int32Array(values.length);
  let last = Number.NaN;
  let id = -1;
  for (let i = 0; i < out.length; i++) {
    const value = values[i]!;
    if (value !== last) {
      id = ids.get(value) ?? ids.size;
      if (id === ids.size) ids.set(value, id);
      last = value;
    }
    out[i] = id;
  }
  return out;
}

/** Splits `groups` groups by a code of each row (-1 or more, `width` of them), numbering them, and their `firsts`, anew. */
function split(
  group: Int32Array,
  groups: number,
  codes: Int32Array,
  width: number,
  firsts: number[],
): void {
  firsts.length = 0;
  // Room for every combination, where rows are not few beside them.
  const dense = groups * width <= 4 * group.length + 1024;
  const seen = new Int32Array(dense ? groups * width : 0);
  const index = new Map<number, number>();
  for (let i = 0; i < group.length; i++) {
    const key = group[i]! * width + codes[i]! + 1;
    let next = dense ? seen[key]! : (index.get(key) ?? 0);
    if (next === 0) {
      next = firsts.push(i);
      if (dense) seen[key] = next;
      else index.set(key, next);
    }
    group[i] = next - 1;
  }
}

/** Operations whose result is a value of the field (a time stays a time); the others count or measure spread. */
const KEEPS_KIND = new Set<AggregateOp | RollingOp>([
  "mean",
  "median",
  "min",
  "max",
  "q1",
  "q3",
  "first",
  "last",
]);

/**
 * What a derivation keeps of its steps up to its first aggregate, for rows
 * appended to be added to: each result is then that of all rows computed at
 * once, as either way adds them in order.
 */
interface Kept {
  /** The labels each calculation has made. */
  readonly labels: Map<TransformSpec, CategoryColumn>;
  /** Each group's number, by its grouping fields' values or codes, joined. */
  readonly index: Map<string, number>;
  /** The arrays each grouping field's first value, then each operation, adds to. */
  readonly running: Float64Array[][];
}

/** Operations that read all of a group's rows at once, which rows cannot be added to. */
const WHOLE = new Set<AggregateOp>(["median", "q1", "q3", "distinct"]);

function aggregate(
  rows: Rows,
  specs: readonly AggregateSpec[],
  by: readonly string[],
  trace?: Trace,
  kept?: Kept,
): Rows {
  const { group, firsts } = groupsOf(rows, by);
  const first = rows.pick(firsts);
  const numbers = new Int32Array(firsts.length);
  if (kept) {
    const { index } = kept;
    const keys = by.map((name) =>
      rows.kind(name) === "category" ? first.categories(name).codes : first.numbers(name),
    );
    for (let i = 0; i < numbers.length; i++) {
      const key = keys.map((values) => values[i]).join();
      if (!index.has(key)) index.set(key, index.size);
      numbers[i] = index.get(key)!;
    }
    for (let i = 0; i < group.length; i++) group[i] = numbers[group[i]!]!;
  }
  // Without groups there is always one row, even for no input: a count of 0.
  const groups = by.length === 0 ? 1 : (kept?.index.size ?? firsts.length);
  const columns = new Map<string, Column>();
  const add = ({ as, op, field }: AggregateSpec, rows: Rows, group: Int32Array, k: number) => {
    const running = kept?.running[k] ?? [];
    if (kept) kept.running[k] = running;
    // A category's first, last, minimum, or maximum is one of its labels.
    if (field !== undefined && rows.kind(field) === "category" && LABELS_KEPT.has(op)) {
      const { codes, dictionary } = rows.categories(field);
      const out = categoryOp(op, codes, dictionary, group, groups, running);
      columns.set(as, { kind: "category", codes: new Int32Array(out), dictionary, owned: true });
      return;
    }
    const values = field === undefined ? undefined : rows.numbers(field);
    if (op !== "count" && !values) throw new TypeError(`field: required for "${op}"`);
    // Arrays kept to add to may have room for more groups.
    const out = aggregateOp(op, values, group, groups, running).subarray(0, groups);
    const time = field !== undefined && KEEPS_KIND.has(op) && rows.kind(field) === "time";
    columns.set(as, {
      kind: time ? "time" : "number",
      values: out,
      owned: !kept,
      clock: time ? rows.clock(field) : undefined,
    });
  };
  // Grouping fields keep the value of each group's first row.
  by.forEach((field, k) => {
    if (kept) add({ op: "first", field, as: field }, first, numbers, k);
    else columns.set(field, first.columns.get(field)!);
  });
  specs.forEach((spec, k) => {
    add(spec, rows, group, by.length + k);
  });
  trace?.layer(rows, { kind: "aggregate", group, groups, specs });
  return new Rows(groups, columns, trace && counting(groups));
}

/** The `k`th of the arrays an operation adds to, with room for `groups`: `empty` where new. */
function runningOf(running: Float64Array[], k: number, groups: number, empty = 0): Float64Array {
  let array = running[k];
  if (!array || array.length < groups) {
    const held = array ?? [];
    array = new Float64Array(array ? 2 * groups : groups).fill(empty);
    array.set(held);
    running[k] = array;
  }
  return array;
}

/** Operations that take a category and give one of its labels. */
const LABELS_KEPT = new Set<AggregateOp>(["first", "last", "min", "max"]);

/**
 * A category's codes of each group: the first or last row's (missing or
 * not), or the least or greatest label (of rows with one), lexically, as
 * views sort labels.
 */
function categoryOp(
  op: AggregateOp,
  codes: Int32Array,
  dictionary: readonly string[],
  group: Int32Array,
  groups: number,
  running: Float64Array[],
): Float64Array {
  const out = runningOf(running, 0, groups, -1);
  const seen = runningOf(running, 1, groups);
  for (let i = 0; i < group.length; i++) {
    const g = group[i]!;
    const code = codes[i]!;
    if (op === "first" || op === "last") {
      if (op === "first" && seen[g]) continue;
      out[g] = code;
      seen[g] = 1;
      continue;
    }
    const current = out[g]!;
    if (code < 0) continue;
    if (current < 0) out[g] = code;
    else if (
      op === "min"
        ? dictionary[code]! < dictionary[current]!
        : dictionary[code]! > dictionary[current]!
    )
      out[g] = code;
  }
  return out.subarray(0, groups);
}

/**
 * One operation over each group's values, added to what `running` holds. A
 * result that is zero is 0, not -0, here and in rolling windows (by adding
 * 0), whatever order rows come in; but a first or last value is the row's own.
 */
function aggregateOp(
  op: AggregateOp,
  values: NumericArray | undefined,
  group: Int32Array,
  groups: number,
  running: Float64Array[],
): Float64Array {
  const n = group.length;
  const missing = op === "min" || op === "max" || op === "first" || op === "last";
  const out = runningOf(running, 0, groups, missing ? Number.NaN : 0);
  const finite = (i: number) => values !== undefined && Number.isFinite(values[i]!);
  switch (op) {
    case "count": {
      for (let i = 0; i < n; i++) if (!values || finite(i)) out[group[i]!]!++;
      return out;
    }
    case "sum":
    case "mean": {
      // Compensated (Neumaier), as groups and totals sum: what a large value
      // leaving a small one rounds away is kept, so the sums of a selection's
      // rows that highlighting keeps (model/coverage.ts) agree with these.
      const counts = runningOf(running, 1, groups);
      const low = runningOf(running, 2, groups);
      const result = new Float64Array(groups);
      for (let i = 0; i < n; i++) {
        if (!finite(i)) continue;
        const g = group[i]!;
        const [sum, value] = [out[g]!, values![i]!];
        const next = sum + value;
        if (Number.isFinite(next))
          low[g]! += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
        out[g] = next;
        counts[g]!++;
      }
      for (let g = 0; g < groups; g++) {
        const total = Number.isFinite(out[g]!) ? out[g]! + low[g]! : out[g]!;
        result[g] = counts[g]! > 0 ? (op === "sum" ? total : total / counts[g]!) : Number.NaN;
      }
      return result;
    }
    case "min":
    case "max": {
      const better =
        op === "min" ? (a: number, b: number) => a < b : (a: number, b: number) => a > b;
      for (let i = 0; i < n; i++) {
        if (!finite(i)) continue;
        const g = group[i]!;
        if (Number.isNaN(out[g]!) || better(values![i]!, out[g]!)) out[g] = values![i]! + 0;
      }
      return out;
    }
    case "first":
    case "last": {
      const seen = runningOf(running, 1, groups);
      for (let i = 0; i < n; i++) {
        const g = group[i]!;
        if (op === "first" && seen[g]) continue;
        out[g] = values![i]!;
        seen[g] = 1;
      }
      return out;
    }
    case "stdev":
    case "variance": {
      // Welford's running mean and squared deviations; sample (n − 1) statistics.
      const counts = runningOf(running, 1, groups);
      const means = runningOf(running, 2, groups);
      const result = new Float64Array(groups);
      for (let i = 0; i < n; i++) {
        if (!finite(i)) continue;
        const g = group[i]!;
        const count = ++counts[g]!;
        const delta = values![i]! - means[g]!;
        means[g]! += delta / count;
        out[g]! += delta * (values![i]! - means[g]!);
      }
      for (let g = 0; g < groups; g++) {
        const variance = counts[g]! > 1 ? out[g]! / (counts[g]! - 1) : Number.NaN;
        result[g] = op === "stdev" ? Math.sqrt(variance) : variance;
      }
      return result;
    }
    case "distinct": {
      const sets = Array.from({ length: groups }, () => new Set<number>());
      for (let i = 0; i < n; i++) if (finite(i)) sets[group[i]!]!.add(values![i]!);
      for (let g = 0; g < groups; g++) out[g] = sets[g]!.size;
      return out;
    }
    case "median":
    case "q1":
    case "q3": {
      // The groups' values, one group after another.
      const starts = new Uint32Array(groups + 1);
      for (let i = 0; i < n; i++) if (finite(i)) starts[group[i]! + 1]!++;
      for (let g = 0; g < groups; g++) starts[g + 1]! += starts[g]!;
      const held = new Float64Array(starts[groups]!);
      const ends = starts.slice();
      for (let i = 0; i < n; i++) if (finite(i)) held[ends[group[i]!]!++] = values![i]! + 0;
      const p = op === "median" ? 0.5 : op === "q1" ? 0.25 : 0.75;
      for (let g = 0; g < groups; g++) out[g] = quantileWithin(held, starts[g]!, ends[g]!, p);
      return out;
    }
  }
  throw new TypeError(`op: expected an aggregate; received ${JSON.stringify(op)}`);
}

function rolling(
  rows: Rows,
  specs: readonly RollingSpec[],
  size: number,
  by: readonly string[],
  number: number,
  trace?: Trace,
): Rows {
  if (!(Number.isInteger(size) && size >= 1))
    throw new RangeError(`size: expected a whole number of at least 1; received ${size}`);
  const { group, firsts } = groupsOf(rows, by);
  trace?.layer(rows, { kind: "rolling", group, groups: firsts.length, specs });
  // Each group's rows, in order.
  const members = Array.from({ length: firsts.length }, () => [] as number[]);
  for (let i = 0; i < rows.length; i++) members[group[i]!]!.push(i);
  let out = rows;
  for (const spec of specs) {
    const values = rows.numbers(spec.field);
    const result = new Float64Array(rows.length);
    // Groups count their rows from 0.
    const start = by.length === 0 ? number : 0;
    for (const list of members) rollingOp(spec.op, values, list, size, start, result);
    const kind = KEEPS_KIND.has(spec.op) && rows.kind(spec.field) === "time" ? "time" : "number";
    out = out.with(spec.as, { kind, values: result, owned: true, clock: rows.clock(spec.field) });
  }
  return trace ? new Rows(out.length, out.columns, counting(out.length)) : out;
}

/**
 * One rolling operation over a group's rows: each row takes the operation
 * over the finite values among itself and the `size` − 1 rows before it.
 * Rows fall in blocks of `size`, so a window is the end of one block (the
 * front, the aggregate of each value and those after it in the block) and
 * the start of the next (the back, one running aggregate), combined.
 * Aggregates only ever combine, never subtract a value that left, so huge
 * values leaving a window do not wipe out small ones (as running sums do),
 * and each row costs O(1) amortized. Blocks start at the rows whose numbers
 * (from `number` on) are multiples of `size`: a row's result is the same to
 * the last digit whichever rows it is computed with, given its window.
 */
function rollingOp(
  op: RollingOp,
  values: NumericArray,
  list: readonly number[],
  size: number,
  number: number,
  out: Float64Array,
): void {
  const capacity = Math.min(size, list.length);
  // Front stack: suffix aggregates, the newest at index 0, `front` of them.
  const fn = new Float64Array(capacity);
  const fSum = new Float64Array(capacity);
  const fMean = new Float64Array(capacity);
  const fM2 = new Float64Array(capacity);
  const fMin = new Float64Array(capacity);
  const fMax = new Float64Array(capacity);
  let front = 0;
  // Back stack: one running aggregate of the newest values.
  const back = { n: 0, sum: 0, mean: 0, m2: 0, min: Infinity, max: -Infinity };
  const result = { n: 0, sum: 0, mean: 0, m2: 0, min: Infinity, max: -Infinity };
  // Where the next block starts, and the one k is in.
  let next = (size - (number % size)) % size;
  let start = 0;
  for (let k = 0; k < list.length; k++) {
    // The window's first row.
    const first = Math.max(0, k - size + 1);
    if (k === next) {
      // The block before, as suffix aggregates: newest first.
      front = 0;
      const running = { n: 0, sum: 0, mean: 0, m2: 0, min: Infinity, max: -Infinity };
      for (let p = k - 1; p >= first; p--) {
        const v = values[list[p]!]! + 0;
        if (Number.isFinite(v)) add(running, 1, v, v, 0, v, v);
        // Stored oldest last: index (k − 1 − p).
        fn[front] = running.n;
        fSum[front] = running.sum;
        fMean[front] = running.mean;
        fM2[front] = running.m2;
        fMin[front] = running.min;
        fMax[front] = running.max;
        front++;
      }
      reset(back);
      start = k;
      next += size;
    }
    // Of the block before, the rows still in the window.
    front = Math.min(front, Math.max(0, start - first));
    const value = values[list[k]!]! + 0;
    if (Number.isFinite(value)) add(back, 1, value, value, 0, value, value);
    // The window: the oldest front aggregate (covering all of the front) and the back.
    reset(result);
    if (front > 0) {
      const top = front - 1;
      add(result, fn[top]!, fSum[top]!, fMean[top]!, fM2[top]!, fMin[top]!, fMax[top]!);
    }
    add(result, back.n, back.sum, back.mean, back.m2, back.min, back.max);
    const row = list[k]!;
    switch (op) {
      case "count":
        out[row] = result.n;
        break;
      case "sum":
        // Added up, so whole numbers stay whole; by the mean where parts overflow.
        out[row] = !result.n
          ? Number.NaN
          : Number.isFinite(result.sum)
            ? result.sum
            : result.mean * result.n;
        break;
      case "mean":
        out[row] = result.n > 0 ? result.mean : Number.NaN;
        break;
      case "stdev":
        out[row] = result.n > 1 ? Math.sqrt(result.m2 / (result.n - 1)) : Number.NaN;
        break;
      case "min":
        out[row] = result.n > 0 ? result.min : Number.NaN;
        break;
      case "max":
        out[row] = result.n > 0 ? result.max : Number.NaN;
        break;
    }
  }
}

/** Running count, sum, mean, sum of squared deviations, minimum, and maximum. */
interface Moments {
  n: number;
  sum: number;
  mean: number;
  m2: number;
  min: number;
  max: number;
}

function reset(m: Moments): void {
  m.n = 0;
  m.sum = 0;
  m.mean = 0;
  m.m2 = 0;
  m.min = Infinity;
  m.max = -Infinity;
}

/** Combines another aggregate into `m` (Chan, Golub, and LeVeque's pairwise update). */
function add(
  m: Moments,
  n: number,
  sum: number,
  mean: number,
  m2: number,
  min: number,
  max: number,
): void {
  if (n === 0) return;
  if (m.n === 0) {
    // Copied: the update would square the mean, which overflows for huge values.
    m.n = n;
    m.sum = sum;
    m.mean = mean;
    m.m2 = m2;
    m.min = min;
    m.max = max;
    return;
  }
  const total = m.n + n;
  const delta = mean - m.mean;
  // Weights first, and products in this order, so squared deviations a double
  // holds do not overflow on the way (1.4e154 squared does, before its weight
  // of a half).
  const weight = n / total;
  m.mean += delta * weight;
  m.m2 += m2 + delta * (delta * (m.n * weight));
  m.n = total;
  m.sum += sum;
  if (min < m.min) m.min = min;
  if (max > m.max) m.max = max;
}

function sort(rows: Rows, field: string, order: "ascending" | "descending", traced: boolean): Rows {
  const indexes = positions(rows.length);
  rowSorter(rows, [{ field, order }])(indexes);
  const sorted = rows.pick(indexes);
  // Sorted rows follow no source order, which appends need; a trace keeps where they came from.
  return traced ? sorted : new Rows(sorted.length, sorted.columns, undefined);
}

/** Column inputs for a table, copying columns still read from the source. */
function inputsOf(rows: Rows): Record<string, ColumnInput> {
  // A null-prototype record keeps fields such as "__proto__" ordinary keys.
  const inputs: Record<string, ColumnInput> = Object.create(null);
  for (const [name, column] of rows.columns) {
    if (column.kind === "category") {
      inputs[name] = encodedCategory(
        column.owned ? column.codes : column.codes.slice(),
        column.dictionary,
      );
    } else if (column.kind === "geometry") {
      inputs[name] = geometryOf(column.set, column.owned ? column.codes : column.codes.slice());
    } else {
      const values = column.owned ? column.values : column.values.slice();
      inputs[name] = column.kind === "time" ? timeOn(column.clock, values) : values;
    }
  }
  return inputs;
}

/**
 * Runs transforms over a table's rows from position `from` up to `to`, keeping in
 * `edges` the edges each bin of a count used (by step), with `trace` where
 * every row came from, and in `sizes` the rows entering each step and
 * those made. With `kept`, the steps up to the first aggregate add the
 * rows to those they ran over before, as `sizes` counts them.
 */
function run(
  source: Table,
  transforms: readonly TransformSpec[],
  from: number,
  edges: Float64Array[] = [],
  trace?: Trace,
  sizes: number[] = [],
  to = source.length,
  kept?: Kept,
): Rows {
  let rows = rowsOf(source, from, to);
  let number = numberOf(source) + from;
  // Traced rows carry positions in the layer below, the source's at first.
  if (trace) rows = new Rows(rows.length, rows.columns, counting(rows.length));
  transforms.forEach((step, i) => {
    sizes[i] = rows.length + ((kept && sizes[i]) || 0);
    const read = rows;
    learning.set(read, source);
    try {
      rows = apply(
        rows,
        step,
        (used) => {
          edges[i] = used;
        },
        trace,
        number,
        kept,
      );
      // What a step makes of a field no rows tell of yet is as unknown, but in the row of an aggregate of all.
      if (!rows.length && (read.guessed || readsAbsent(read, step))) {
        const passes = passesThrough([step]);
        for (const name of rows.fields())
          if (!passes(name) || !read.has(name)) rows.columns.delete(name);
      }
      if ("aggregate" in step) kept = undefined;
      // Rows a step makes are its own, though a filter keeps each.
      if (!keepsRows(step)) number = 0;
    } catch (error) {
      throw new Error(`transform[${i}] (${Object.keys(step)[0]}): ${(error as Error).message}`);
    }
  });
  sizes[transforms.length] = rows.length;
  trace?.end(rows);
  return rows;
}

/**
 * Which fields of a derivation's rows are the source's own, unchanged by
 * `transforms`: not calculated, binned, or aggregated (a grouping field an
 * operation writes over included), nor dropped by an aggregate's grouping.
 */
function passesThrough(transforms: readonly TransformSpec[]): (field: string) => boolean {
  return (field) =>
    transforms.every((step) => {
      if ("calculate" in step) return step.as !== field;
      if ("bin" in step) return (step.as ?? step.bin) !== field && step.end !== field;
      if ("aggregate" in step)
        return (
          (step.by?.includes(field) ?? false) && step.aggregate.every(({ as }) => as !== field)
        );
      if ("rolling" in step) return step.rolling.every(({ as }) => as !== field);
      return true;
    });
}

/**
 * `condition`, on the fields of the rows `steps` made from a table, written
 * on that table's fields: true for exactly the rows behind the rows it
 * holds (provenance, data/lineage.ts). Read from the last step back: a
 * filter adds its condition; a calculated field is its expression; a bin
 * compared with numbers is the binned field compared with the values where
 * bins start (`edges[i]`, step i's edges, as last computed); an
 * aggregate's grouping fields stay as they are; a sort changes nothing.
 * Null where no condition says it: the rows a rolling window read, an
 * aggregate's results, a bin read otherwise than compared with a number.
 */
function back(
  steps: readonly TransformSpec[],
  edges: readonly Float64Array[],
  condition: Expression,
): Expression | null {
  let at: Expression | null = condition;
  for (let i = steps.length - 1; i >= 0 && at !== null; i--) {
    const step = steps[i]!;
    if ("filter" in step) at = ["and", at, step.filter];
    else if ("calculate" in step) at = replaced(at, step.as, () => kept(step.calculate)) ?? null;
    else if ("bin" in step) at = unbinned(at, step, edges[i]);
    else if ("aggregate" in step) {
      const results = step.aggregate.map(({ as }) => as);
      at =
        replaced(at, undefined, (e) =>
          results.includes(e[1] as string) ? undefined : (e as Expression),
        ) ?? null;
    } else if ("rolling" in step) at = null;
  }
  return at;
}

/**
 * `e` with each read of field `name` (of every field, for undefined)
 * replaced by `by` of it; undefined where `by` gives undefined for one.
 */
function replaced(
  e: Expression,
  name: string | undefined,
  by: (field: readonly [string, ...Expression[]]) => Expression | undefined,
): Expression | undefined {
  if (!Array.isArray(e)) return e;
  const [op, ...args] = e as readonly [string, ...Expression[]];
  if (op === "field")
    return name === undefined || args[0] === name ? by(e as never) : (e as Expression);
  const out: Expression[] = [];
  for (const arg of args) {
    const each = replaced(arg, name, by);
    if (each === undefined) return undefined;
    out.push(each);
  }
  return [op, ...out] as never;
}

const TRUTHS = ["==", "!=", "<", "<=", ">", ">=", "and", "or", "not", "in", "missing"];

/**
 * `e` as a calculation keeps it: truth values as 1 and 0, a missing one
 * (an `if`'s null branch) as missing, anything else as it is.
 */
function kept(e: Expression): Expression {
  if (typeof e === "boolean") return e ? 1 : 0;
  if (!Array.isArray(e)) return e;
  const [op, test, yes, no] = e as readonly Expression[];
  if (op === "if") return ["if", test!, kept(yes!), kept(no!)] as Expression;
  return TRUTHS.includes(op as string) ? ["if", e, 1, 0] : e;
}

const MAX = Number.MAX_VALUE;
const FLIP: Record<string, string> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };

/**
 * Of the values from `yes`, where `holds`, toward `no`, where it does not,
 * the last where it does, found by halving: `holds` turns once between.
 */
function turn(yes: number, no: number, holds: (value: number) => boolean): number {
  for (;;) {
    const mid = yes / 2 + no / 2;
    if (mid === yes || mid === no) return yes;
    if (holds(mid)) yes = mid;
    else no = mid;
  }
}

/**
 * `condition` on rows binned by `step`, written on the rows before it:
 * each comparison of the bins' starts with a number (or null, for rows in
 * no bin) as the binned field between the values where that holds, which
 * `binsOf` finds by placing values as `bin` does (a greater value is never
 * in an earlier bin), so missing values and values outside the bins fall
 * where they are; null where it reads a bin otherwise, or its end.
 * `counted` are the edges bins of edges last used.
 */
function unbinned(
  condition: Expression,
  step: { bin: string; bins?: BinSpec; as?: string; end?: string },
  counted: Float64Array | undefined,
): Expression | null {
  const name = step.as ?? step.bin;
  const field = ["field", step.bin] as const;
  const { bins } = step;
  const edges = counted ?? Float64Array.from(Array.isArray(bins) ? (bins as number[]) : []);
  const place = binsOf(bins, edges);
  const startAt = (value: number) => place.startOf(place.numberOf(value), value);
  const placed = (value: number) => !Number.isNaN(place.numberOf(value));
  // A value in a bin, and the least and greatest values in one.
  const inside = widthOf(bins)
    ? ((bins as { start?: number }).start ?? 0)
    : edges.length > 1
      ? edges[0]
      : undefined;
  const low = inside === undefined || placed(-MAX) ? -MAX : turn(inside, -MAX, placed);
  const high = inside === undefined || placed(MAX) ? MAX : turn(inside, MAX, placed);
  /** The least value in a bin whose start passes `test`; undefined for none. */
  const from = (test: (start: number) => boolean): number | undefined =>
    inside === undefined || !test(startAt(high))
      ? undefined
      : test(startAt(low))
        ? low
        : turn(high, low, (value) => test(startAt(value)));
  /** Values from `a` up to `b`, or to the greatest in a bin for none. */
  const between = (a: number | undefined, b?: number): Expression =>
    a === undefined || a === b
      ? false
      : ["and", [">=", field, a], b === undefined ? ["<=", field, high] : ["<", field, b]];
  const binned = between(inside === undefined ? undefined : low);
  // False once the condition reads the bins otherwise.
  let exact = true;
  /** The rows whose bin's start compares with `c` as `op` says; undefined where none says it. */
  const compared = (op: string, c: Expression): Expression | undefined => {
    if (c === null) return op === "==" ? ["not", binned] : op === "!=" ? binned : undefined;
    if (typeof c !== "number" || !Number.isFinite(c) || !(op in FLIP || op === "==" || op === "!="))
      return undefined;
    // Values from which bins start at c or above, and above it.
    const atOrAbove = from((start) => start >= c);
    const above = from((start) => start > c);
    if (op === "==" || op === "!=") {
      const bin = between(atOrAbove, above);
      return op === "==" ? bin : ["not", bin];
    }
    if (op === ">=") return between(atOrAbove);
    if (op === ">") return between(above);
    return between(inside === undefined ? undefined : low, op === "<" ? atOrAbove : above);
  };
  const named = (x: Expression | undefined) =>
    Array.isArray(x) && x[0] === "field" && x[1] === name;
  const read = (e: Expression): Expression => {
    if (!Array.isArray(e)) return e;
    const [op, a, b, ...rest] = e as readonly [string, ...Expression[]];
    let found: Expression | undefined;
    if (op === "missing" && named(a)) found = ["not", binned];
    else if (op === "in" && named(a)) {
      const each = [b!, ...rest].map((c) => compared("==", c));
      if (!each.includes(undefined)) found = ["or", ...(each as Expression[])];
    } else if (rest.length === 0 && named(a)) found = compared(op, b!);
    else if (rest.length === 0 && named(b)) found = compared(FLIP[op] ?? op, a!);
    if (found !== undefined) return found;
    if (op === "field" && (a === name || a === step.end)) exact = false;
    return [op, ...(e as Expression[]).slice(1).map(read)] as never;
  };
  const out = read(condition);
  return exact ? out : null;
}

// Contributors (contributor-records.ts): what a derivation keeps for the
// lineage reader (derived-links.ts), which makes its links. A derivation
// working row by row keeps its rows' source slots anyway (`ids` in
// `deriveTable`); any other runs again with a trace when a reader asks,
// and records one with each computation while read.

/** What records where a derivation's rows came from as it runs: derived-links.ts's tracer. */
export interface Trace {
  /** A fan-in step over `rows`, whose `ids` are the rows below. */
  layer(rows: Rows, fanIn: FanIn): void;
  /** The derivation's rows. */
  end(rows: Rows): void;
}

/** A fan-in step: each input row's group (an aggregate's output row, a rolling window's group). */
export interface FanIn {
  kind: "aggregate" | "rolling";
  group: Int32Array;
  groups: number;
  specs: readonly (AggregateSpec | RollingSpec)[];
}

/** What a derivation writes as it follows its source, and the lineage reader writes back. */
export interface Followed {
  /** Counts the table's resets. */
  revision: number;
  /** Counts its renumberings, front drops included. */
  layout: number;
  /** The rows entering each step as the derivation last ran, and those made: what a trace's size follows. */
  sizes: number[];
  /** What the reader recorded of the last computation, while it reads it. */
  trace: Trace | null;
  /** Set when the links were read since the last computation, which `tracer` then records. */
  read: boolean;
  tracer: ((rows: number) => Trace) | null;
  /**
   * Catches the derivation up with its source, for a reader that reads it
   * before the source's listeners reached it: what it records is then of
   * the source as it is.
   */
  sync(): void;
}

/** A derived table's contributor record: what derived-links.ts reads. */
export interface DerivedRecord extends DerivedEntry {
  readonly transforms: readonly TransformSpec[];
  /** Every step works row by row: rows gather their source slots. */
  readonly incremental: boolean;
  /** Kept apart from the record, which holds the table: the source's subscription holds it. */
  readonly followed: Followed;
  /** Source slots of the derived rows (`ids` from `idStart`), while every step works row by row. */
  slots(): { ids: readonly number[]; idStart: number };
  /** The derived table's rows. */
  length(): number;
  /** Runs the steps again over every source row, into `trace`. */
  run(trace: Trace): void;
}

/** 0, 1, 2, … `n` − 1: rows of a new layer, by position. */
function counting(n: number): Float64Array {
  const ids = new Float64Array(n);
  for (let i = 0; i < n; i++) ids[i] = i;
  return ids;
}

/**
 * A derived table's contributor record. Its own function, so that nothing
 * the source's subscription holds holds the derived table: the record is
 * kept by the table, and the table by its readers.
 */
function recordOf(
  source: Table,
  derived: Table,
  transforms: readonly TransformSpec[],
  incremental: boolean,
  followed: Followed,
  slots: () => { ids: readonly number[]; idStart: number },
): DerivedRecord {
  const ref = new WeakRef(derived);
  return {
    kind: "derived",
    source,
    target: derived,
    get revision() {
      followed.sync();
      return followed.revision;
    },
    get layout() {
      followed.sync();
      return followed.layout;
    },
    transforms,
    incremental,
    followed,
    slots: () => {
      followed.sync();
      return slots();
    },
    length: () => {
      followed.sync();
      return ref.deref()?.length ?? 0;
    },
    run: (trace) => {
      run(source, transforms, 0, [], trace);
    },
  };
}

/** Source slots as a list to add to, by a loop: `Array.from` takes several times as long. */
function listOf(ids: Float64Array | undefined): number[] {
  const list: number[] = [];
  if (ids) for (let i = 0; i < ids.length; i++) list.push(ids[i]!);
  return list;
}

/** Whether one of a table's `fields` is a category: apart, as a function made where a table is derived would hold it. */
function holdsLabels(table: Table, fields: readonly string[]): boolean {
  return fields.some((field) => table.kind(field) === "category");
}

/** How often `table` renumbered the labels of those of `fields` it has, as rows dropped. */
function renumberings(table: Table, fields: readonly string[]): number {
  let count = 0;
  for (const field of fields)
    if (table.has(field) && table.kind(field) === "category")
      count += table.categories(field).revision;
  return count;
}

/** Stops a collected derived table's subscription to its source. */
const followers = new FinalizationRegistry<() => void>((stop) => stop());

/**
 * A table of rows derived from `source` by `transforms`, kept current as the
 * source changes. The derived table keeps its source alive; the source holds
 * the derived table only weakly, so one no longer referenced stops following.
 */
export function deriveTable(
  source: Table,
  transforms: readonly TransformSpec[],
  options: { name?: string } = {},
): Table {
  // The edges bins of a count used, as the rows were last computed.
  let edges: Float64Array[] = [];
  const sizes: number[] = [];
  const first = run(source, transforms, 0, edges, undefined, sizes);
  const derived = table(
    inputsOf(first),
    options.name === undefined ? {} : { name: options.name },
  ) as unknown as Table;
  // Slots of the source rows behind the derived rows (`rowOffset` plus their
  // positions, which drops leave in place), while every step works row by row.
  const incremental = transforms.every(rowwise);
  // Of steps with rolling windows, how many rows before a row it reads, and the fields the steps make.
  const reach = incremental ? undefined : reachOf(transforms);
  const passes = passesThrough(transforms);
  const made = derived.fields().filter((field) => !passes(field));
  const labeled = holdsLabels(derived, made);
  let ids: number[] = incremental ? listOf(first.ids) : [];
  let idStart = 0;
  // The derived table keeps its source alive, so chains of derived tables
  // hold together; the source's subscription holds the derived table weakly
  // and ends when it is collected.
  setOrigin(derived, source, passes);
  learning.set(derived, source);
  setLineage(derived, {
    source,
    steps: transforms,
    back: (condition) => {
      current();
      return back(transforms, edges, condition);
    },
  });
  const ref = new WeakRef(derived);
  /** Reads the derived table, which brings it up to date where it waits to be (see `wait`). */
  const current = () => ref.deref()?.version;
  // What contributors read, which the subscription writes as it follows.
  const followed: Followed = {
    revision: 0,
    layout: 0,
    sizes,
    trace: null,
    read: false,
    tracer: null,
    sync: () => {},
  };
  setContributors(
    recordOf(source, derived, transforms, incremental, followed, () => ({ ids, idStart })),
  );
  // The source's version the derived rows hold. A change made in another
  // listener is heard before the one that listener was told of: one heard
  // out of turn is computed again from the source, and then the earlier one
  // is held already.
  let held = source.version;
  // The source slot after the last row read. A table made inside a
  // transaction has read rows that the transaction's change counts as appended.
  let end = 0;
  // The source slot of the first row it held then.
  let begin = 0;
  // Rows that keep their source's numbers, which drops leave them with, rather than rows of their own.
  const numbered = transforms.every(keepsRows) && firstRows.get(source)?.number !== null;
  const firstRow = { number: null as number | null };
  // Fields taken as they are, and how often the source renumbered their labels.
  const passed = source.fields().filter(passes);
  let renumbered = 0;
  const caughtUp = () => {
    begin = source.rowOffset;
    end = source.rowOffset + source.length;
    renumbered = renumberings(source, passed);
    if (numbered) firstRow.number = numberOf(source);
  };
  caughtUp();
  firstRows.set(derived, firstRow);
  // The derived rows of the source's rows from `from` up to `to`, computed with those they read before them.
  const computed = (from: number, to: number): Rows => {
    const start = Math.max(0, from - (reach ?? 0));
    const rows = run(source, transforms, start, [], undefined, [], to);
    return start < from ? rows.pick(positions(rows.length).subarray(from - start)) : rows;
  };
  // Writes `rows` at `at`, in the fields the steps make and those `edited`.
  const rewrite = (target: Table, at: number, rows: Rows, edited: readonly string[] = []) => {
    const batch = batchOf(rows);
    const fields = [...made, ...edited].map((name) => [name, batch[name]]);
    target.replace(at, Object.fromEntries(fields) as never);
  };
  // Where the rows derived from the source's rows `start` to `end` are, or -1 where they are not `rows`.
  const placeOf = (rows: Rows, { start, end }: { start: number; end: number }): number => {
    const place = (position: number) =>
      bisect(ids.length - idStart, (k) => ids[idStart + k]! < source.rowOffset + position);
    const at = place(start);
    const same = rows.ids!.every((id, i) => ids[idStart + at + i] === id);
    return same && place(end) - at === rows.length ? at : -1;
  };
  // Whether rows appended can be added to an aggregate's groups, which are kept once some are.
  const step = transforms.findIndex((step) => "aggregate" in step);
  const summary = transforms[step] as Extract<TransformSpec, { aggregate: unknown }> | undefined;
  const adds =
    summary?.aggregate.every(({ op }) => !WHOLE.has(op)) &&
    transforms.slice(0, step).every(rowwise);
  let kept: Kept | undefined;
  /** Whether the last change only appended rows. */
  let calm = false;
  // Follows the source from the version held: by `change`, where that is all
  // that changed since, or by computing every row.
  const follow = (change?: TableChange) => {
    const target = ref.deref();
    if (!target || source.version === held) return;
    held = source.version;
    // Rows an ordered source inserted move the rows after them: computed again.
    if (change && incremental && !change.reset && change.updated === null && !change.inserted) {
      // Drop rows whose source rows left, then append those of new rows, as
      // one change: its listeners, which may write to the source, hear it
      // once the rows and their source identities agree.
      together(target, () => {
        let dropped = 0;
        while (idStart + dropped < ids.length && ids[idStart + dropped]! < source.rowOffset)
          dropped++;
        if (dropped > 0) {
          target.dropFirst(dropped);
          idStart += dropped;
          followed.layout++;
          if (idStart > 1024 && idStart * 2 > ids.length) {
            ids = ids.slice(idStart);
            idStart = 0;
          }
        }
        const from = Math.max(0, end - source.rowOffset);
        caughtUp();
        if (from < source.length) {
          const added = run(source, transforms, from);
          if (added.length > 0) {
            target.append(batchOf(added) as never);
            for (let i = 0; i < added.length; i++) ids.push(added.ids![i]!);
          }
        }
      });
      return;
    }
    // Rolling windows read only so many rows back: rows left, or numbered
    // as before, are computed with those alone. Links read are recorded with
    // a computation of every row, labels come in the order of all of them,
    // and a table made inside a transaction may have read some of its change.
    const { dropped = 0, appended = 0 } = change ?? {};
    const from = source.length - appended;
    const appends =
      change !== undefined &&
      !change.reset &&
      !change.updated &&
      !change.inserted &&
      !followed.read &&
      end === source.rowOffset + from;
    if (
      appends &&
      reach !== undefined &&
      (dropped === 0 || (numbered && !labeled && renumberings(source, passed) === renumbered)) &&
      target.length - dropped === from &&
      from > 2 * reach
    ) {
      const before = renumberings(target, passed);
      caughtUp();
      followed.sizes = sizes.map(() => source.length);
      followed.trace = null;
      followed.revision++;
      followed.layout++;
      together(target, () => {
        target.dropFirst(dropped);
        // The windows of the first rows left lost the rows dropped.
        if (dropped > 0) rewrite(target, 0, computed(0, reach));
        if (appended > 0) target.append(batchOf(computed(from, source.length)) as never);
      });
      // Labels in the source's order: rows it dropped by turns, dropped here
      // together, may leave few enough for the labels to be renumbered.
      if (renumberings(target, passed) === before) return;
    }
    // Rows edited in place, and those whose windows hold them, unless a
    // filter now takes other rows, or an edit is of labels.
    const edit = change?.updated;
    if (
      change &&
      edit &&
      (incremental || reach !== undefined) &&
      !change.reset &&
      !change.inserted &&
      !followed.read &&
      dropped + appended === 0 &&
      !labeled &&
      target.length === (incremental ? ids.length - idStart : source.length)
    ) {
      const rows = computed(edit.start, Math.min(source.length, edit.end + (reach ?? 0)));
      const at = incremental ? placeOf(rows, edit) : edit.start;
      const fields = change.fields.filter((field) => target.has(field) && passes(field));
      if (at >= 0 && !holdsLabels(target, fields)) {
        followed.revision++;
        followed.trace = null;
        rewrite(target, at, rows, fields);
        return;
      }
    }
    edges = [];
    // Links read since the last computation are recorded again with it.
    const tracer = !incremental && followed.read ? followed.tracer?.(source.length) : undefined;
    // Rows appended twice running are added to an aggregate's groups from then
    // on: the second time every row is computed, which gives the groups to
    // keep (at about 100 bytes each, so not with fewer than four rows each).
    // Other changes let go of them, and so does a step that throws.
    const worth = () => 4 * followed.sizes[step + 1]! <= followed.sizes[step]!;
    const again = calm;
    calm = appends && dropped === 0;
    const state =
      adds && again && calm && worth()
        ? (kept ?? { labels: new Map(), index: new Map(), running: [] })
        : undefined;
    const start = state && state === kept ? from : 0;
    kept = undefined;
    if (start === 0) followed.sizes = [];
    const rows = run(source, transforms, start, edges, tracer, followed.sizes, undefined, state);
    kept = state && worth() ? state : undefined;
    ids = incremental ? listOf(rows.ids) : [];
    idStart = 0;
    caughtUp();
    followed.revision++;
    followed.layout++;
    followed.trace = tracer ?? null;
    followed.read = false;
    target.reset(inputsOf(rows) as never);
  };
  // Brings a table that waited up to date. Rows only appended meanwhile are
  // one change. After a step that throws, every row is computed next time.
  const catchUp = () => {
    const appended = source.rowOffset + source.length - end;
    const only = source.modifiedVersion <= held && source.rowOffset === begin;
    try {
      follow(only ? { dropped: 0, appended, updated: null, fields: [], reset: false } : undefined);
    } catch (error) {
      held = -1;
      throw error;
    }
  };
  const unsubscribe = source.subscribe((change) => {
    const target = ref.deref();
    if (!target) stop();
    else if (!isBehind(target)) follow(source.version === held + 1 ? change : undefined);
  });
  // While nothing listens, steps whose every change resets the table wait
  // until it is read: one let go of, but not collected yet, then costs its
  // source nothing. Steps that follow a change by its rows do so at once, as
  // they keep rows' identities and labels in the order they came.
  const release = !incremental && reach === undefined ? wait(source, ref, catchUp) : undefined;
  const stop = () => {
    unsubscribe();
    release?.();
  };
  followed.sync = () => {
    current();
    follow();
  };
  followers.register(derived, stop);
  return derived;
}

/** Rows as a batch for `Table.append`: categories as their labels, geometries as codes. */
function batchOf(rows: Rows): Record<string, ColumnInput> {
  const batch: Record<string, ColumnInput> = Object.create(null);
  for (const [name, column] of rows.columns) {
    if (column.kind === "category") {
      batch[name] = Array.from(column.codes, (code) =>
        code < 0 ? null : column.dictionary[code]!,
      );
    } else if (column.kind === "geometry") {
      batch[name] = column.owned ? column.codes : column.codes.slice();
    } else {
      const values = column.owned ? column.values : column.values.slice();
      batch[name] = column.kind === "time" ? timeOn(column.clock, values) : values;
    }
  }
  return batch;
}

/** The kind of a calculated field: text makes categories, calendar buckets times; numbers and truth values numbers. */
type CalculatedKind<K> = K extends "string"
  ? "category"
  : K extends "time"
    ? "time"
    : K extends "value"
      ? FieldKind
      : "number";

/** Operations that give a value of their field, so a time stays a time. */
type KeepsKind = "mean" | "median" | "min" | "max" | "q1" | "q3" | "first" | "last";

/** The kind of an aggregate or rolling result: a time's or a category's where the operation keeps it. */
type ResultKind<S extends Schema, A> = A extends { op: KeepsKind; field: infer F }
  ? F extends keyof S
    ? S[F] extends "time" | "category"
      ? S[F]
      : "number"
    : "number"
  : "number";

/** Aggregates of a table of schema `S`: of its numbers and times, and a category's first, last, minimum, or maximum. */
type DerivedAggregate<S extends Schema> =
  | Aggregation<NumericField<S>>
  | { readonly op: "first" | "last" | "min" | "max"; readonly field: PositionField<S> };

/**
 * Transforms of a table, built step by step; `table()` makes the derived
 * table. Each step's field names are checked against the fields the steps
 * before it produce.
 *
 * ```ts
 * const hourly = derive(readings)
 *   .filter(col("temp").gt(-40))
 *   .bin("time", { bins: { step: 3_600_000 }, as: "hour" })
 *   .aggregate({ by: ["hour", "site"], ops: { mean: mean("temp"), n: count() } })
 *   .table();
 * ```
 */
export class Derivation<S extends Schema> {
  readonly source: Table;
  readonly transforms: readonly TransformSpec[];

  constructor(source: Table, transforms: readonly TransformSpec[] = []) {
    this.source = source;
    this.transforms = transforms;
  }

  #then<T extends Schema>(step: TransformSpec): Derivation<T> {
    return new Derivation<T>(this.source, [...this.transforms, step]);
  }

  /** Keeps rows where `condition` is true. */
  filter(condition: Expr | boolean): Derivation<S> {
    return this.#then({ filter: expressionOf(condition) });
  }

  /** Adds or replaces the field `as` with the value of `value`: a number, unless it gives text or a calendar bucket's time. */
  calculate<A extends string, V extends Expr | number | string | boolean>(
    as: A,
    value: V,
  ): Derivation<Omit<S, A> & { [P in A]: CalculatedKind<KindOf<V>> }> {
    return this.#then({ calculate: expressionOf(value), as });
  }

  /**
   * Replaces a number or time field (or adds `as`) with the start of its
   * bin, and with `end` adds the bin's end: `bins` is about how many round
   * bins (10 by default), `{ step, start }`, or edges, as histograms take them.
   */
  bin<F extends NumericField<S>, A extends string = F, E extends string = never>(
    field: F,
    options: { bins?: BinSpec; as?: A; end?: E } = {},
  ): Derivation<Omit<S, A | E> & { [P in A | E]: S[F] }> {
    return this.#then({ bin: field, ...options });
  }

  /** One row per group of `by` values (one row without), with each operation's result. */
  aggregate<
    G extends FieldName<S> = never,
    O extends Record<string, DerivedAggregate<S>> = Record<never, never>,
  >(options: {
    by?: readonly G[];
    ops: O;
  }): Derivation<Omit<Pick<S, G>, keyof O> & { [P in keyof O & string]: ResultKind<S, O[P]> }> {
    return this.#then({
      aggregate: Object.entries(options.ops).map(([as, { op, field }]) =>
        field === undefined ? { op, as } : { op, field, as },
      ),
      ...(options.by ? { by: [...options.by] } : {}),
    });
  }

  /** Adds each operation over the trailing `size` rows, within each `by` group. */
  rolling<O extends Record<string, { op: RollingOp; field: NumericField<S> }>>(options: {
    size: number;
    by?: readonly CategoryField<S>[];
    ops: O;
  }): Derivation<Omit<S, keyof O> & { [P in keyof O & string]: ResultKind<S, O[P]> }> {
    return this.#then({
      rolling: Object.entries(options.ops).map(([as, { op, field }]) => ({ op, field, as })),
      size: options.size,
      ...(options.by ? { by: [...options.by] } : {}),
    });
  }

  /** Orders rows by a field, stably; missing values last. */
  sort(field: FieldName<S>, order: "ascending" | "descending" = "ascending"): Derivation<S> {
    return this.#then({ sort: field, order });
  }

  /** The derived table, kept current as the source changes. */
  table(options: { name?: string } = {}): Table<S> {
    checkOptions("derive table", options, "name");
    return deriveTable(this.source, this.transforms, options) as unknown as Table<S>;
  }
}

/** Starts transforms of a table, or of an array of row objects read as `fromRows` does: `derive(table).filter(...).aggregate(...).table()`. */
export function derive<D extends TableData>(source: D): Derivation<SchemaIn<D>> {
  return new Derivation(tableOf(source, "derive"));
}
