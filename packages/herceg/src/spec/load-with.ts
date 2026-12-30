// Turns a portable chart specification into a chart configuration, with
// the code its marks and features need given as a kit: tables from `data`,
// marks from `marks`. `loadSpec` (load.ts) gives every mark and feature, so
// it is synchronous; `herceg/web` gives what a spec names, loaded first
// (web/families.ts), so a page fetches only the code its charts draw with.

import {
  type Clock,
  type ColumnInput,
  category,
  encodedCategory,
  type NumericArray,
  type TimeInput,
  TimeReader,
  timeOn,
  UNTYPED,
} from "../data/column.ts";
import { geometry } from "../data/geometry.ts";
import { fromMatrix } from "../data/matrix.ts";
import { orderedTable } from "../data/ordered.ts";
import { setOrigin } from "../data/origin.ts";
import type { RowView } from "../data/row-view.ts";
import type { SelectionStore } from "../data/selection.ts";
import { type Table, table } from "../data/table.ts";
import { holds, misfit } from "../fields/check.ts";
import type { FieldDisplays } from "../fields/rules.ts";
import type { alignGroup } from "../layout/align.ts";
import type { LayoutMark } from "../marks/layout-mark.ts";
import type { ChartMark, Mark } from "../marks/mark.ts";
import type { SelectionLineage } from "../model/lineage-binding.ts";
import type { ChartConfig } from "../model/model.ts";
import type { rangeNavigator } from "../model/navigator.ts";
import type { timeBreaks } from "../scale/breaks.ts";
import { scheme } from "../scale/schemes.ts";
import { ChartError, within } from "./errors.ts";
import type * as panelKit from "./features/panels.ts";
import type * as selectionKit from "./features/selection.ts";
import type * as tableKit from "./features/tables.ts";
import type { DisplayedKind, FieldDisplaysSpec, FieldRuleSpec } from "./fields.ts";
import type {
  AnyTooltipSpec,
  BinaryType,
  ChartSpec,
  ColumnSpec,
  ColumnsSpec,
  DataSpec,
  Frozen,
  GraphNodeTooltipSpec,
  MarkSpec,
  RowSelectionSpec,
} from "./spec.ts";
import { describeUnknown, findUnknown, type UnknownProperty, unknownRefusal } from "./validate.ts";

/** Bytes of a binary column: an ArrayBuffer, or a view such as a Uint8Array or DataView. */
export type SpecBuffer = ArrayBuffer | ArrayBufferView;

export interface LoadedSpec {
  /**
   * Chart options with marks, ready for `createChart` or `renderToSVG`:
   * each mark's `spec` its spec as loaded, whose `type` narrows it, and
   * its `table` and `view` those the spec names.
   */
  config: Omit<ChartConfig, "marks"> & {
    marks: readonly ChartMark<Frozen<MarkSpec>>[];
    width?: number;
    height?: number;
  };
  /**
   * The spec's tables by name, groups' and totals' tables too; changing the
   * tables of columns updates charts built from the spec (the others follow
   * them).
   */
  tables: Map<string, Table>;
  /** The spec's views of tables' rows (`{ source, view }` entries) by name; changing their queries updates charts. */
  views: Map<string, RowView>;
  /**
   * The selection stores `rowSelection` binds and views follow, by table
   * name, one per table: those given in `stores`, or new ones.
   */
  stores: Map<string, SelectionStore>;
  /** Paths of the properties this herceg does not know, such as `marks[0].strokeWidht`. */
  unknown: string[];
}

export interface LoadOptions {
  /**
   * What to do about properties the spec format does not have, such as
   * misspellings: "error" (the default) throws, naming the property and the
   * one it likely meant; "warn" logs them and loads the rest; "ignore" loads
   * the rest quietly. Unknown properties never change the chart.
   */
  unknown?: "error" | "warn" | "ignore";
  /**
   * Tables to use instead of making them from the spec's `data`, by name
   * (a map, such as another loaded spec's `tables`, or an object): charts
   * loaded from several specs share rows (and so selections) only through
   * tables they share. The spec's own columns for them are not read.
   */
  tables?: ByName<AnyTable>;
  /**
   * The selection stores `rowSelection` binds and views follow, by table
   * name; a store of a table's own is made for each one left out. Each must
   * be of that table.
   */
  stores?: ByName<AnyStore>;
}

/** Values by name: a map, or an object of them. */
type ByName<T> = ReadonlyMap<string, T> | Readonly<Record<string, T>>;

/**
 * Tables and stores of any schema, which the loader reads by field name:
 * a table's schema types its fields only where it is used by name.
 */
// biome-ignore lint/suspicious/noExplicitAny: the erasure point of tables of several schemas.
type AnyTable = Table<any>;
// biome-ignore lint/suspicious/noExplicitAny: as for tables.
type AnyStore = SelectionStore<any>;

/**
 * Makes a mark of `spec`, the class of its type, with what its `data`
 * names: `table()` gives the table (its view's, or with no `data` the
 * spec's one table), refused where there is none, or several and none
 * named; `view` is the view of it named, which marks of series take; and
 * `named` gives another of the spec's tables, as a graph's `nodes` name.
 */
export type MarkFactory<S extends MarkSpec = MarkSpec> = (
  spec: S,
  table: () => Table,
  view: RowView | undefined,
  named: (name: string) => Table,
) => Mark | LayoutMark;

/** Factories by mark type: a family's, or every family's (`AllMarks`). */
export type MarkFactories = {
  readonly [T in MarkSpec["type"]]?: MarkFactory<Extract<MarkSpec, { type: T }>>;
};

/** A factory for every mark type of the spec format. */
export type AllMarks = Required<MarkFactories>;

/**
 * The code a spec's marks and features take, as the loader is given it:
 * the factories of the marks it draws, and the code of the features it
 * names (views, derived tables, groups, and totals; selection stores and
 * bindings, and their lineage; facets and subplots; a navigator; time
 * breaks; an alignment group). `loadSpec` gives
 * all of it; what a spec names is missing only through an engine fault.
 */
export interface LoadKit {
  readonly marks: MarkFactories;
  /** Views, derived tables, groups, and totals: `data` entries made from tables. */
  readonly tables?: typeof tableKit | undefined;
  /** Selection stores, which views follow and bindings write, and the bindings. */
  readonly selection?: typeof selectionKit | undefined;
  /** The lineage reader bindings take, for marks of tables made from the bound one. */
  readonly lineage?: SelectionLineage | undefined;
  readonly panels?: typeof panelKit | undefined;
  readonly navigator?: typeof rangeNavigator | undefined;
  readonly breaks?: typeof timeBreaks | undefined;
  readonly align?: typeof alignGroup | undefined;
}

/** A part of the kit a spec names, which whoever loads the spec gives (see LoadKit). */
function kitPart<T>(part: T | undefined, what: string): T {
  if (part === undefined) throw new Error(`spec loader: the code of ${what} was not given`);
  return part;
}

const TYPED: Record<
  BinaryType,
  {
    new (buffer: ArrayBuffer, offset: number, length: number): NumericArray;
    BYTES_PER_ELEMENT: number;
  }
> = {
  float64: Float64Array,
  float32: Float32Array,
  int32: Int32Array,
  uint32: Uint32Array,
  int16: Int16Array,
  uint16: Uint16Array,
  int8: Int8Array,
  uint8: Uint8Array,
};

/**
 * The properties of `spec` the format does not have, as `options.unknown`
 * handles them: refused ("error", the default), logged ("warn"), or only
 * returned. Throws for what is not valid. Loading checks first.
 */
export function checkUnknown(spec: ChartSpec, options: LoadOptions = {}): UnknownProperty[] {
  const found = findUnknown(spec);
  const handling = options.unknown ?? "error";
  if (found.length > 0 && handling === "error") throw unknownRefusal(found);
  if (found.length > 0 && handling === "warn")
    console.warn(
      `herceg spec: ignoring properties the format does not have: ${found.map(describeUnknown).join(", ")}`,
    );
  return found;
}

/**
 * Builds tables and marks from a chart specification with the code `kit`
 * gives, as `loadSpec` does with all of it. `unknown` is what
 * `checkUnknown` found, for a spec already checked.
 */
export function loadWith(
  kit: LoadKit,
  spec: ChartSpec,
  buffers: readonly SpecBuffer[] = [],
  options: LoadOptions = {},
  unknown: readonly UnknownProperty[] = checkUnknown(spec, options),
): LoadedSpec {
  // Properties the format does not have are left out, as the functions the
  // config is given to refuse what they do not take.
  if (unknown.length > 0) spec = withoutUnknown(spec, unknown);
  const views = new Map<string, RowView>();
  const listed = Array.isArray(spec.rowSelection);
  const bindings = (
    spec.rowSelection === undefined ? [] : [spec.rowSelection].flat()
  ) as readonly RowSelectionSpec[];
  const givenTables = byName(options.tables);
  const tables = new Map<string, Table>();
  // Stores are made at the first binding or view naming one.
  let made: selectionKit.Stores | undefined;
  const stores = (): selectionKit.Stores =>
    (made ??= kitPart(
      kit.selection,
      bindings.length > 0 ? "rowSelection" : "views' selection",
    ).storesOf(
      bindings,
      listed,
      byName(options.stores),
      buffers,
      (name) => tables.get(name) ?? givenTables?.get(name),
    ));
  // Tables, then the stores the bindings and views name, the views, groups, and totals, in the order they need each other.
  loadTables(kit, spec.data ?? {}, buffers, givenTables, views, stores, tables);
  const marks = spec.marks.map((mark, index) => loadMark(kit.marks, mark, index, tables, views));
  marks.forEach(tooltipKinds);
  const {
    data: _data,
    marks: _marks,
    $schema: _schema,
    version: _version,
    generator: _generator,
    facet: split,
    panels,
    layout,
    x,
    navigator: strip,
    align: group,
    rowSelection: _bindings,
    fields: displays,
    ...chart
  } = spec;
  const rows =
    bindings.length > 0 &&
    kitPart(kit.selection, "rowSelection").loadRowSelection(
      bindings,
      listed,
      tables,
      views,
      marks,
      stores(),
      kit.lineage,
    );
  const facet = split && new (kitPart(kit.panels, "facet").Facet)(split);
  const subplots = panels && new (kitPart(kit.panels, "panels").Panels)(panels, layout);
  const navigator = strip
    ? kitPart(kit.navigator, "navigator")(strip === true ? {} : strip)
    : undefined;
  const align =
    group &&
    (typeof group === "string"
      ? kitPart(kit.align, "align")(group)
      : kitPart(kit.align, "align")(group.group, group));
  // Breaks become the TimeBreaks that resolve them.
  const { breaks, ...axis } = x ?? {};
  const xAxis = x && {
    ...axis,
    ...(breaks && { breaks: kitPart(kit.breaks, "x.breaks")(breaks) }),
  };
  return {
    config: {
      ...chart,
      ...(displays && { fields: fieldTables(displays, tables, views) }),
      // Made of the spec's marks: their specs are built-in marks'.
      marks: marks as readonly ChartMark[] as readonly ChartMark<Frozen<MarkSpec>>[],
      ...(xAxis && { x: xAxis }),
      ...(facet && { facet }),
      ...(subplots && { panels: subplots }),
      ...(navigator && { navigator }),
      ...(align && { align }),
      ...(rows && { rowSelection: rows }),
    },
    tables,
    views,
    stores: made?.made ?? new Map(),
    unknown: unknown.map(({ path }) => path),
  };
}

/**
 * `spec` without the properties `unknown` lists, each where it was found
 * (an object given in two places keeps its keys in the other), copied
 * along the way there so that the spec given is not changed.
 */
function withoutUnknown(spec: ChartSpec, unknown: readonly UnknownProperty[]): ChartSpec {
  // Each one's key, by the path of the object holding it.
  const keys = new Map<string, Set<string>>();
  for (const { path, key } of unknown) {
    const holder = path.slice(0, -key.length).replace(/\.$/, "");
    keys.set(holder, (keys.get(holder) ?? new Set()).add(key));
  }
  return omitted(spec, [""], keys) as ChartSpec;
}

/**
 * `value`, at `paths` (as the validator may write its path: a key as
 * `.name`, `["name"]`, or `."name"`), without the keys `keys` lists at
 * theirs. Only the way to them is walked, not a table's values.
 */
function omitted(
  value: unknown,
  paths: readonly string[],
  keys: ReadonlyMap<string, ReadonlySet<string>>,
): unknown {
  if (typeof value !== "object" || value === null) return value;
  const places = [...keys.keys()];
  const onTheWay = (path: string) =>
    path === "" ||
    places.some(
      (place) => place === path || place.startsWith(`${path}.`) || place.startsWith(`${path}[`),
    );
  const within = (made: string[]) => made.filter(onTheWay);
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      const at = within(paths.map((path) => `${path}[${i}]`));
      const left = at.length > 0 ? omitted(item, at, keys) : item;
      if (left === item) continue;
      copy ??= [...value];
      copy[i] = left;
    }
    return copy ?? value;
  }
  // Typed arrays and other instances hold no options.
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const unknown = new Set(paths.flatMap((path) => [...(keys.get(path) ?? [])]));
  let copy =
    unknown.size > 0
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !unknown.has(key)))
      : undefined;
  for (const [key, item] of Object.entries(copy ?? value)) {
    const quoted = JSON.stringify(key);
    const at = within(
      paths.flatMap((path) =>
        path ? [`${path}.${key}`, `${path}[${quoted}]`, `${path}.${quoted}`] : [key],
      ),
    );
    const left = at.length > 0 ? omitted(item, at, keys) : item;
    if (left === item) continue;
    copy ??= { ...value };
    copy[key] = left;
  }
  return copy ?? value;
}

/**
 * Refuses a format of a mark's tooltip field (`tooltip.fields`), or of a
 * field or measure its content or heading writes (`tooltip.content`,
 * `tooltip.heading`), or its nodes' (`nodeTooltip`), that its kind does not
 * take: a number form on a time field, a time pattern on a number
 * field, or any on a category field, as the chart's tooltips would when
 * they first write it (marks/tooltip-writers.ts).
 */
function tooltipKinds(mark: Mark | LayoutMark, index: number): void {
  const { table, nodes } = mark as { table?: Table; nodes?: Table };
  const { type, id, tooltip, nodeTooltip } = mark.spec as {
    type: string;
    id?: string;
    tooltip?: Pick<AnyTooltipSpec, "fields" | "content" | "heading">;
    nodeTooltip?: GraphNodeTooltipSpec;
  };
  const formatted = [
    ["tooltip", tooltip, table] as const,
    ["nodeTooltip", nodeTooltip, nodes] as const,
  ].flatMap(([option, given, table]) =>
    (["fields", "content", "heading"] as const).flatMap((list) =>
      (given?.[list] ?? []).map(
        (entry, i) => [entry, `${option}.${list}[${i}].format`, table] as const,
      ),
    ),
  );
  formatted.forEach(([entry, at, table]) => {
    if (typeof entry !== "object" || entry.format === undefined) return;
    const { field, measure } = entry as { field?: string; measure?: string };
    const name = field ?? measure;
    if (name === undefined) return;
    // Nodes' measures and counts are numbers; other statistics are of their mark's values.
    const { channelKind, summarizes, tooltip: along } = mark as Mark;
    const kind =
      field !== undefined
        ? table?.kind(field)
        : summarizes === "values" && name !== "count"
          ? channelKind?.call(mark, along === "y" ? "x" : "y")
          : "number";
    const wrong =
      kind && kind !== "geometry" && misfit(kind as DisplayedKind, "format", entry.format);
    if (!wrong) return;
    throw within(
      `marks[${index}]`,
      new ChartError({
        code: "invalid-option",
        path: at,
        message: `${type} ${at}: ${wrong.problem(holds(name, kind as DisplayedKind))}`,
      }),
      id ?? index,
    );
  });
}

/**
 * Field displays with the tables their rules name by the spec's names
 * (`match.table`) as the tables loaded, a view's its table's, so that they
 * match those tables whatever their own names; names the data lacks match
 * tables of that name, or nothing.
 */
function fieldTables(
  displays: FieldDisplaysSpec,
  tables: ReadonlyMap<string, Table>,
  views: ReadonlyMap<string, RowView>,
): FieldDisplays {
  if (!Array.isArray(displays)) return displays as FieldDisplays;
  return (displays as readonly FieldRuleSpec[]).map((rule) => {
    const { match } = rule;
    const name = typeof match === "object" ? match.table : undefined;
    const table = name === undefined ? undefined : (tables.get(name) ?? views.get(name)?.source);
    return table ? { ...rule, match: { ...(match as object), table } } : rule;
  });
}

function byName<T>(values: ByName<T> | undefined): ReadonlyMap<string, T> | undefined {
  if (values === undefined || values instanceof Map) return values as ReadonlyMap<string, T>;
  return new Map(Object.entries(values));
}

/**
 * Every table of the spec: tables before the tables, views, groups, and
 * totals made from them (features/tables.ts), a view's store before the
 * view. Tables in `given` are used rather than made from their columns.
 */
function loadTables(
  kit: LoadKit,
  data: Record<string, DataSpec>,
  buffers: readonly SpecBuffer[],
  given: ReadonlyMap<string, Table> | undefined,
  views: Map<string, RowView>,
  stores: () => selectionKit.Stores,
  tables: Map<string, Table>,
): void {
  /** How entries made from tables load, once one does. */
  let madeFrom: ((name: string, entry: tableKit.MadeSpec) => Table) | undefined;
  /** Table `of`, as `at` names it: tables and views are made from tables, never from views. */
  const tableAt = (at: string, of: string): Table => {
    const entry = data[of];
    if (entry && "view" in entry)
      throw new Error(`${at}: "${of}" is a view of "${entry.source}"; name "${entry.source}"`);
    return load(of);
  };
  const load = (name: string): Table => {
    const done = tables.get(name) ?? given?.get(name);
    if (done) {
      tables.set(name, done);
      return done;
    }
    const entry = data[name];
    if (!entry) throw new Error(`data: no table "${name}"`);
    if ("source" in entry) {
      madeFrom ??= kitPart(kit.tables, `data.${name}`).madeTables({
        data,
        given,
        views,
        tables,
        load,
        tableAt,
        store: (of, table) => stores().of(of, table),
      });
      return madeFrom(name, entry);
    }
    const loaded = loadTable(name, entry, buffers);
    tables.set(name, loaded);
    const { origin } = entry;
    if (origin !== undefined) {
      if (!Object.hasOwn(data, origin))
        throw new Error(
          `data.${name}.origin: no table "${origin}" in data; name one of ${names(data)}`,
        );
      // Tables are made from others, through origins and sources, never from themselves.
      const from = (at: string) => {
        const of = data[at];
        return of && ("source" in of ? of.source : of.origin);
      };
      const seen = new Set([name]);
      for (let at: string | undefined = origin; at !== undefined; at = from(at)) {
        if (seen.has(at))
          throw new Error(
            `data.${name}.origin: the table is made from itself; name a table it is made from`,
          );
        seen.add(at);
      }
      const source = tableAt(`data.${name}.origin`, origin);
      setOrigin(loaded, source, (field) => source.has(field));
    }
    return loaded;
  };
  for (const name of Object.keys(data)) load(name);
  // A view names no table.
  for (const name of views.keys()) if (!given?.has(name)) tables.delete(name);
}

function loadTable(name: string, data: ColumnsSpec, buffers: readonly SpecBuffer[]): Table {
  // A null-prototype record keeps fields such as "__proto__" ordinary keys.
  const columns: Record<string, ColumnInput> = Object.create(null);
  for (const [field, column] of Object.entries(data.columns)) {
    try {
      columns[field] = loadColumn(column, buffers);
    } catch (error) {
      throw within(`data.${name}.columns.${field}`, error);
    }
  }
  const { matrix, orderBy, maxRows } = data;
  for (const [option, given] of [
    ["orderBy", orderBy],
    ["maxRows", maxRows],
  ] as const)
    if (matrix && given !== undefined)
      throw new Error(`data.${name}.${option}: a matrix's rows are its cells; drop ${option}`);
  try {
    return matrix
      ? fromMatrix(columns, { x: matrix.x, y: matrix.y }, { name })
      : orderBy !== undefined
        ? orderedTable(columns, { name, orderBy, ...(maxRows !== undefined && { maxRows }) })
        : table(columns, { name, ...(maxRows !== undefined && { maxRows }) });
  } catch (error) {
    throw within(`data.${name}`, error);
  }
}

/** `Array.isArray`, typed to narrow readonly arrays too, as spec columns are. */
const isList = Array.isArray as (value: unknown) => value is readonly unknown[];

function loadColumn(column: ColumnSpec, buffers: readonly SpecBuffer[]): ColumnInput {
  if (isList(column)) return inlineValues(column);
  if (typeof column !== "object" || column === null) {
    throw new TypeError("expected an array of values or a column object; received neither");
  }
  switch (column.type) {
    case "time": {
      const clock = column.naive ? "UTC" : undefined;
      return "values" in column
        ? inlineTimes(column.values, clock)
        : timeOn(clock, binary(column.dtype, column.buffer, buffers));
    }
    case "number":
      return binary(column.dtype, column.buffer, buffers);
    case "category": {
      if (
        !Array.isArray(column.dictionary) ||
        column.dictionary.some((v) => typeof v !== "string")
      ) {
        throw new TypeError("dictionary: expected an array of strings");
      }
      const codes =
        typeof column.codes === "number"
          ? (binary("int32", column.codes, buffers) as Int32Array)
          : inlineCodes(column.codes, column.dictionary.length);
      return encodedCategory(codes, column.dictionary);
    }
    case "geometry": {
      // Offsets and codes are int32, coordinates float64, as buffers or JSON arrays.
      const ints = (value: unknown, name: string) => {
        if (typeof value === "number") return binary("int32", value, buffers) as Int32Array;
        const list = numberList(value, name);
        const bad = list.findIndex((v) => !Number.isInteger(v) || Math.abs(v) > 2 ** 31 - 1);
        if (bad >= 0)
          throw new TypeError(`${name}[${bad}]: expected an int32; received ${list[bad]}`);
        return Int32Array.from(list);
      };
      const coordinates =
        typeof column.coordinates === "number"
          ? (binary("float64", column.coordinates, buffers) as Float64Array)
          : Float64Array.from(numberList(column.coordinates, "coordinates"));
      return geometry(
        {
          coordinates,
          ringOffsets: ints(column.ringOffsets, "ringOffsets"),
          polygonOffsets: ints(column.polygonOffsets, "polygonOffsets"),
          geometryOffsets: ints(column.geometryOffsets, "geometryOffsets"),
        },
        column.codes === undefined ? undefined : ints(column.codes, "codes"),
      );
    }
    default:
      throw new TypeError(
        `type: expected "number", "time", "category", or "geometry"; received ${JSON.stringify((column as { type: unknown }).type)}`,
      );
  }
}

/** A JSON array: numbers (null for missing) or strings (null for missing), not a mix. */
function inlineValues(values: readonly unknown[]): ColumnInput {
  let kind: "number" | "string" | undefined;
  values.forEach((value, row) => {
    if (value === null) return;
    const type = typeof value;
    if (type !== "number" && type !== "string") {
      throw new TypeError(
        `row ${row}: expected a number, string, or null; received ${JSON.stringify(value)}`,
      );
    }
    kind ??= type;
    if (type !== kind)
      throw new TypeError(
        `row ${row}: a ${type} in a column of ${kind}s; give one kind per column`,
      );
  });
  // A spec's text is what its writer made of the data: a category by its word.
  return kind === "string"
    ? category(values as readonly (string | null)[])
    : (values as ColumnInput);
}

/** A JSON array of finite numbers. */
function numberList(values: unknown, name: string): number[] {
  if (!Array.isArray(values)) throw new TypeError(`${name}: expected a buffer index or an array`);
  values.forEach((value, i) => {
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new TypeError(
        `${name}[${i}]: expected a finite number; received ${JSON.stringify(value)}`,
      );
  });
  return values;
}

/** A JSON array of times, epoch milliseconds or text (null for missing), read where `clock` or the first says. */
function inlineTimes(values: unknown, clock: Clock | undefined): TimeInput {
  if (!Array.isArray(values)) throw new TypeError("values: expected an array of times");
  const reader = new TimeReader(clock, clock);
  const times = Float64Array.from(values, (value, row) => reader.read(value, row));
  return timeOn(reader.clock, times);
}

function inlineCodes(codes: unknown, size: number): Int32Array {
  if (!Array.isArray(codes)) throw new TypeError("codes: expected a buffer index or an array");
  const out = new Int32Array(codes.length);
  for (let row = 0; row < out.length; row++) {
    const code = codes[row];
    if (!Number.isInteger(code) || code < -1 || code >= size) {
      throw new RangeError(
        `row ${row}: code ${JSON.stringify(code)} is outside the dictionary; codes run from -1 to ${size - 1}`,
      );
    }
    out[row] = code;
  }
  return out;
}

/** Whether this machine stores multi-byte numbers little-endian, as the spec does. */
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * A typed view of buffer `index`, copied only when its bytes are misaligned
 * or this machine is big-endian.
 */
export function binary(
  dtype: BinaryType,
  index: number,
  buffers: readonly SpecBuffer[],
): NumericArray {
  const Typed = Object.hasOwn(TYPED, dtype) ? TYPED[dtype] : undefined;
  if (!Typed)
    throw new TypeError(
      `dtype: expected ${Object.keys(TYPED)
        .map((type) => `"${type}"`)
        .join(", ")}; received ${JSON.stringify(dtype)}`,
    );
  if (!Number.isInteger(index) || index < 0) {
    throw new TypeError(`buffer: expected a buffer index; received ${JSON.stringify(index)}`);
  }
  const source = buffers[index];
  if (source === undefined)
    throw new RangeError(
      `buffer: buffer ${index} is missing; ${buffers.length} were delivered with the spec`,
    );
  const bytes = ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer as ArrayBuffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source);
  const size = Typed.BYTES_PER_ELEMENT;
  if (bytes.byteLength % size !== 0) {
    throw new RangeError(
      `buffer: buffer ${index} has ${bytes.byteLength} bytes, not a whole number of ${dtype} values; check dtype`,
    );
  }
  if (!LITTLE_ENDIAN && size > 1) return swapped(Typed, bytes);
  const aligned = bytes.byteOffset % size === 0 ? bytes : bytes.slice();
  return new Typed(aligned.buffer as ArrayBuffer, aligned.byteOffset, aligned.byteLength / size);
}

/** Little-endian bytes reversed per value into native order, for big-endian machines. */
function swapped(Typed: (typeof TYPED)[BinaryType], bytes: Uint8Array): NumericArray {
  const size = Typed.BYTES_PER_ELEMENT;
  const copy = bytes.slice();
  for (let at = 0; at < copy.length; at += size) copy.subarray(at, at + size).reverse();
  return new Typed(copy.buffer, 0, copy.length / size);
}

/** Marks that draw series of a table, which take a view of its rows too. */
const SERIES = new Set([
  "line",
  "area",
  "bar",
  "point",
  "heatmap",
  "rug",
  "segment",
  "errorbar",
  "candlestick",
  "waterfall",
  "histogram",
  "hexbin",
  "boxplot",
  "boxen",
  "violin",
]);

function loadMark(
  factories: MarkFactories,
  spec: MarkSpec,
  index: number,
  tables: Map<string, Table>,
  views: ReadonlyMap<string, RowView>,
): Mark | LayoutMark {
  try {
    const view = spec.data === undefined ? undefined : views.get(spec.data);
    if (view && !SERIES.has(spec.type))
      throw new Error(
        `data: "${spec.data}" is a view; a ${spec.type} mark takes a table, so name "${nameOf(view.source, tables)}", or derive one`,
      );
    const factory = factories[spec.type] as MarkFactory | undefined;
    if (!factory)
      throw new TypeError(
        `type: not a mark type; received ${JSON.stringify((spec as { type: unknown }).type)}`,
      );
    return factory(
      spec,
      () => view?.source ?? tableFor(spec.data, tables),
      view,
      (name) => tableFor(name, tables),
    );
  } catch (error) {
    // A spec starts a column of text as an empty category column.
    if (error instanceof Error)
      error.message = error.message.replace(
        UNTYPED,
        '; an empty array makes a number column, so start text with { "type": "category", "codes": [], "dictionary": [] }',
      );
    throw within(`marks[${index}]`, error, spec.id ?? index);
  }
}

/** A list of tables' names, as an error suggests them. */
export function names(tables: ReadonlyMap<string, unknown> | Record<string, unknown>): string {
  const all = tables instanceof Map ? [...tables.keys()] : Object.keys(tables);
  return all.map((name) => `"${name}"`).join(", ") || "(none)";
}

/** A mark's spec with a named color scheme replaced by the scheme's colors. */
export function withScheme<T extends { colors?: string | readonly string[] | undefined }>(
  spec: T,
): T {
  return typeof spec.colors === "string" ? { ...spec, colors: [...scheme(spec.colors)] } : spec;
}

/** The name `table` has among `tables`. */
export function nameOf(table: Table, tables: ReadonlyMap<string, Table>): string | undefined {
  for (const [name, of] of tables) if (of === table) return name;
  return table.name;
}

function tableFor(name: string | undefined, tables: Map<string, Table>): Table {
  if (name !== undefined) {
    const found = tables.get(name);
    if (!found) throw new Error(`data: no table "${name}" in data; name one of ${names(tables)}`);
    return found;
  }
  if (tables.size === 0) throw new Error("data: the spec has no tables; add one to data");
  if (tables.size > 1)
    throw new Error(`data: missing; the spec has several tables, so name one of ${names(tables)}`);
  return tables.values().next().value!;
}
