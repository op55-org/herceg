// Grid columns: which fields a grid shows, in what order and width, which
// are pinned to its edges, and how their values read as text. Values are
// written when a cell is drawn, by one writer per column (a format in any
// form axes take); no written string is kept. A grid given field displays
// (`fields`) writes headers, cells, and group rows through them instead
// (fields/grid.ts), which keeps a category's texts per dictionary entry.

import type { Fields } from "../data/expression.ts";
import type { AggregateResult } from "../data/groups.ts";
import type { PivotResult } from "../data/pivot.ts";
import type { MarkRows } from "../data/row-view.ts";
import type { PositionField, Schema, Table } from "../data/table.ts";
import { checkFormat, holds, misfit } from "../fields/check.ts";
import { KIT } from "../fields/compiled.ts";
import { type CompiledFields, SEVERAL } from "../fields/display.ts";
import { columnDisplay } from "../fields/grid.ts";
import type { LinkRows, RowLink } from "../fields/links.ts";
import { missingValue } from "../fields/values.ts";
import { FULL_TIME, numberFormatter, timeFormatter } from "../format/format.ts";
import { formatWriter } from "../format/patterns.ts";
import type { TimeZone } from "../format/zone.ts";
import { GRID_COLUMN_NAMES } from "../options/grid-names.ts";
import { refuseUnknown } from "../options/refuse.ts";
import type { FormatSpec, NumberFormatSpec, TimeFormatSpec } from "../spec/guides.ts";
import type { GridCellRead, GridTotalsLabel } from "./base.ts";
import {
  type CellBinding,
  type CellFieldKind,
  type CellKind,
  type GridCell,
  kindOf,
  type UnboundCell,
} from "./cells.ts";
import type { PivotColumnDescription } from "./column-order.ts";
import type { CellEncodings } from "./looks.ts";
import type { GridMessages } from "./messages.ts";
import type { Sparkline } from "./sparklines.ts";

/** The formats a field of kind `K` takes: every number or time form, as axes take them; none for categories. */
export type FormatOf<K> = K extends "number"
  ? NumberFormatSpec
  : K extends "time"
    ? TimeFormatSpec
    : never;

/** The cell kinds a field of kind `K` takes (`barCell` numbers only); for a kind not known, any. */
export type CellOf<K> = K extends CellFieldKind ? GridCell<K> : never;

/** A side of the grid a column can be pinned to. */
export type PinSide = "left" | "right";

/**
 * A header over columns: its title, which also names it, or an id and a
 * title, for headings whose titles repeat (a "Revenue" under "Actual" and
 * another under "Budget").
 */
export type GridHeading = string | { readonly id: string; readonly title: string };

/** A heading as columns hold it, named by its id. */
export interface ColumnHeading {
  readonly id: string;
  readonly title: string;
}

/**
 * What a grid's columns read on group rows and the totals row: the fields
 * of the groups' and the totals' tables (`schema`: grouping fields and
 * aggregates), and the names of the aggregates a column may show (`names`).
 */
export interface AggregateScope {
  readonly schema: Schema;
  readonly names: string;
}

/**
 * Groups and totals not known as a model is made (chosen later, as a user
 * picks them), or erased (`RowGroups<S>`): any names and fields, which the
 * model checks when they arrive.
 */
export interface AnyAggregates {
  // biome-ignore lint/suspicious/noExplicitAny: fields named at run time, as erased groups' are.
  readonly schema: any;
  readonly names: string;
}

/** No table of aggregates: a model's groups or totals while it has none. */
export type NoTables = Record<never, never>;

type IsAny<T> = 0 extends 1 & T ? true : false;

/** A schema's field names, spelled out in errors. */
type NameOf<S extends Schema> = S extends unknown ? Extract<keyof S, string> : never;

/** The fields of two tables of aggregates together, a field of both of either kind. */
type Joined<G extends Schema, T extends Schema> = {
  [K in keyof G | keyof T]: K extends keyof G
    ? K extends keyof T
      ? G[K] | T[K]
      : G[K]
    : T[K & keyof T];
};

/**
 * The scope of a model's groups (their last level's table `G`, grouped by
 * `B`) and totals (`T`), fixed as it is made: precise for inferred groups
 * and totals, any names for erased ones or none.
 */
export type ScopeOf<G extends Schema, B extends readonly string[], T extends Schema = NoTables> =
  IsAny<G> extends true
    ? AnyAggregates
    : IsAny<T> extends true
      ? AnyAggregates
      : [keyof G | keyof T] extends [never]
        ? AnyAggregates
        : { readonly schema: Joined<G, T>; readonly names: GroupNames<G, B> | NameOf<T> };

/** The aggregates of groups' table `G` grouped by `B`: any names where the grouping fields are not known. */
type GroupNames<G extends Schema, B extends readonly string[]> = [keyof G] extends [never]
  ? never
  : string extends B[number]
    ? string
    : Exclude<NameOf<G>, B[number]>;

/** What every column takes, with a field or without. */
interface ColumnPlacing {
  /** The header's text; the field's label (with the grid's `fields`), else the field (or the id), by default. */
  title?: string;
  /** In CSS pixels, at least `MIN_COLUMN_WIDTH`; 120 by default. */
  width?: number;
  /** Numbers align to the end by default, so their digits line up; other values to the start. */
  align?: "start" | "center" | "end";
  hidden?: boolean;
  /**
   * Holds the column at the grid's left or right edge while the others
   * scroll past. Pinned columns show first or last, in the columns' order.
   */
  pin?: PinSide;
  /**
   * The headings over the column, from the top: adjacent shown columns
   * whose headings agree, by id, at a level and every level above it share
   * one header there ("Latency" over its mean and p99; `["Performance",
   * "Latency"]` nests).
   */
  heading?: GridHeading | readonly GridHeading[];
  /**
   * The accessible name of its cell in the totals row where that cell shows
   * no total and no label ("Average is not totalled"), so that a screen
   * reader does not read it as nothing. Never shown, copied, or exported.
   */
  noTotalName?: string;
}

/**
 * A field shown in a grid. `format` writes its values in any form axes
 * take, by the field's kind: Intl options, `{ number }` patterns with
 * `prefix` and `suffix`, durations, SI and binary prefixes for numbers;
 * Intl date options and `{ time }` patterns (with fiscal years) for times;
 * none for categories. With the grid's `fields`, it replaces the field's
 * format, while the field's mappings and missing text stay. `X` is what it
 * reads on group rows (see `AggregateScope`).
 */
export type GridFieldColumn<S extends Schema = Schema, X extends AggregateScope = AnyAggregates> = {
  [F in PositionField<S>]: ColumnPlacing & {
    field: F;
    /** Names the column in focus, sort, and layout calls; the field by default. Unique in a grid. */
    id?: string;
    format?: FormatOf<S[F]>;
    /**
     * In grouped grids: the name of an aggregate of the groups that group
     * rows show in this column (not a grouping field). Without one, group
     * rows leave it empty.
     */
    aggregate?: X["names"];
    /** How its cells look on table rows, read from the row (see `CellEncodings`). */
    encode?: CellEncodings<S>;
    /**
     * How its cells look on group rows, read from their groups' tables:
     * grouping fields and aggregates by name. A field without a scale
     * colors an aggregate by its field's display only for a mean, a
     * minimum, or a maximum; a name a level's table lacks (a grouping field
     * of a deeper level) gives that level's rows no look.
     */
    aggregateEncode?: Omit<CellEncodings<X["schema"]>, "symbol">;
    /**
     * What its cells draw besides their text on table rows: a bar
     * (`barCell`), a chip (`chipCell`), or a symbol (`symbolCell`). Group
     * rows write text.
     */
    cell?: CellOf<S[F]>;
    text?: never;
  };
}[PositionField<S>];

/**
 * A column without a field: it has no value, format, sort, or aggregate,
 * and header clicks do not sort it. Its cells write its `text`, literal
 * text and the row's fields as their displays write them (what the model's
 * `textAt` gives, and copy and export write); without one, they write
 * nothing. A sparkline (`cell`) or a custom renderer (the DOM grid's
 * `cells`) draws more, the text naming its cells for assistive technology.
 */
export interface GridTextColumn<S extends Schema = Schema> extends ColumnPlacing {
  /** Names the column: it has no field to be named by. Unique in a grid. */
  id: string;
  field?: never;
  format?: never;
  aggregate?: never;
  aggregateEncode?: never;
  /**
   * What its cells draw on table rows: a sparkline of another table's rows
   * matching the row by key (`sparklineCell`), its text a summary of what
   * it draws. Group rows write nothing.
   */
  cell?: UnboundCell<PositionField<S>>;
  /** How its cells look on table rows, read from the row (see `CellEncodings`); `color` is a sparkline's line. */
  encode?: Omit<CellEncodings<S>, "symbol">;
  text?: readonly (string | { readonly field: PositionField<S> })[];
}

/** A column a grid shows: a field (`GridFieldColumn`), or a column without one (`GridTextColumn`). */
export type GridColumn<S extends Schema = Schema, X extends AggregateScope = AnyAggregates> =
  | GridFieldColumn<S, X>
  | GridTextColumn<S>;

/** What placing a column reads of it: its field (none for a column without one), id, width, pin, and whether it is hidden. */
export interface ColumnPlace {
  readonly field?: string | undefined;
  readonly width?: number | undefined;
  readonly pin?: PinSide | undefined;
  readonly hidden?: boolean | undefined;
}

/** A shown column, placed: what renderers draw. */
export interface GridColumnLayout {
  readonly id: string;
  /** Its field, and the field's kind; null for a column without a field. */
  readonly field: string | null;
  readonly kind: "number" | "time" | "category" | null;
  readonly title: string;
  /** The headings over it, from the top. */
  readonly headings: readonly ColumnHeading[];
  /** Left edge, from the first shown column, in CSS pixels, as if nothing were scrolled. */
  readonly x: number;
  readonly width: number;
  readonly align: "start" | "center" | "end";
  /**
   * The edge the column is held at as the others scroll, or null. Null for
   * pinned columns too while the grid is too narrow to hold them (see
   * `GridModel.canPin`); they then scroll with the others, in the same order.
   */
  readonly pinned: PinSide | null;
}

export interface FormatSettings {
  readonly totalsLabel?: Readonly<GridTotalsLabel> | undefined;
  /** What messages name the grid: "grid", "remote grid", or "pivot grid". */
  readonly surface: string;
  readonly locale: string | undefined;
  /** The zone every time is written in; without one, each column's on its own clock (`clocked`). */
  readonly timeZone: TimeZone | undefined;
  /** Text for missing values. */
  readonly missing: string;
  /** The field displays the grid writes through, where it is given them. */
  readonly fields?: CompiledFields | undefined;
  /**
   * What displays' rules naming tables match: a remote grid's source by its
   * name, or the table a pivot's values come from; the table read otherwise.
   */
  readonly source?: string | Table | undefined;
  /** The clocks of a remote source's time fields (`GridSchema.naive`); a local grid's tables have theirs. */
  readonly clock?: ColumnFields["clock"] | undefined;
  /** The words the grid writes itself, as given: English where left out. */
  readonly messages: GridMessages;
}

/** What a column shows, apart from where: made by `setColumns`, kept while columns only move, resize, pin, or hide. */
export interface ColumnContent {
  readonly pivot?: PivotColumnDescription;
  /** Its field's kind; null for a column without a field. */
  readonly kind: "number" | "time" | "category" | null;
  readonly title: string;
  readonly align: "start" | "center" | "end";
  /** The cell text of row `position` of a table (or a remote grid's window of rows). */
  text(fields: Fields, position: number): string;
  /** The fields its text and link read besides its own: a column without a field's `text`, a link's parts. */
  readonly reads?: readonly string[] | undefined;
  /** A value of the column's field as text: a label, a number, or a time; null for missing. */
  format(value: string | number | null): string;
  /** An aggregate of the field's values in its units (a mean, a sum) as text: in its format, without mappings. */
  readonly amount: (value: number) => string;
  /** The column's own `format`, where it gives one: group labels of buckets and bins prefer it to theirs. */
  readonly formatGiven?: FormatSpec | undefined;
  /** The format its values are written in: its own, else its field display's; undefined where written by default. */
  readonly written?: FormatSpec | undefined;
  /** A group's key as text: a missing one by its field's missing text, else "(missing)". */
  readonly key: (value: string | number | null) => string;
  /** The text of an aggregate holding several values (`only`): its display's `several`, "Several values" by default. */
  readonly several: string;
  /** With field displays: the field's description, the header's title and accessible description. */
  readonly description?: string | undefined;
  /**
   * With field displays whose display gives the field a link: row `row`'s
   * link (of a table, or a remote window's rows), which its text cells draw.
   */
  readonly link?: ((table: LinkRows, row: number) => RowLink | undefined) | undefined;
  /** With field displays: the field's bounds, where its display gives them. */
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  /** What its cells draw besides their text (a bar, a sparkline), where the column says. */
  readonly cell?: CellKind | undefined;
  /** A sparkline column's reading of its data, kept with this content and released with it. */
  readonly sparkline?: Sparkline | undefined;
  readonly aggregate: string | undefined;
  /** An aggregate's column a pivot hides (`hidden`): left out of the column menu while it is not shown. */
  readonly unlisted?: boolean | undefined;
  /** The headings over the column, from the top (a pivot's value over its aggregates). */
  readonly headings: readonly ColumnHeading[];
  /** A column without a field that writes no text (no `text`, nor a cell writing one): copy and export leave it out. */
  readonly textless?: true | undefined;
  /** Its totals cell's accessible name where the cell shows no total and no label. */
  readonly noTotalName?: string | undefined;
}

/** A shown column with what it shows. */
export interface PlacedColumn extends GridColumnLayout {
  /** The same object as long as the column's content is: its cells' text need not be written again. */
  readonly content: ColumnContent;
}

const WIDTH = 120;
const NO_HEADINGS: readonly ColumnHeading[] = Object.freeze([]);
/** The narrowest a column can be, in CSS pixels: room for the cell's padding and a few characters. */
export const MIN_COLUMN_WIDTH = 32;
/**
 * How much room pinned columns leave for the others, at least, to be held
 * at the edges: the width of one column of the default width.
 */
export const MIN_SCROLLING_WIDTH = WIDTH;
const LAST_DATE = 8.64e15;

/** The fields columns are described by: a table's, whose time fields have a clock (`Table.clock`), or a remote schema's. */
export type ColumnFields = Pick<Fields, "has" | "kind"> & {
  clock?(field: string): string | undefined;
};

/** `settings` for the values of `field` of `table` (or of the remote source): where the grid gives no zone, on their own clock. */
export function clocked(
  settings: FormatSettings,
  table: Pick<ColumnFields, "clock"> | undefined,
  field: string,
): FormatSettings {
  const clock = settings.timeZone === undefined ? (table ?? settings).clock?.(field) : undefined;
  return clock === undefined ? settings : { ...settings, timeZone: clock };
}

/** Checks columns against a table's fields, and says what each shows (hidden ones too), by id. */
export function describeColumns(
  table: ColumnFields,
  columns: readonly GridColumn[],
  settings: FormatSettings,
): Map<string, ColumnContent> {
  const contents = new Map<string, ColumnContent>();
  columns.forEach((column, i) => {
    if (column.field === undefined && typeof column.id !== "string")
      throw new TypeError(
        `${settings.surface} columns[${i}]: a column without a field needs an id; give id`,
      );
    const id = columnId(column);
    if (contents.has(id)) throw new Error(`Two grid columns have the id "${id}"`);
    contents.set(id, describeColumn(table, column, settings, `${settings.surface} columns[${i}]`));
    // Last, for what its own checks let through: theirs say more.
    refuseUnknown(settings.surface, column, GRID_COLUMN_NAMES, undefined, `columns[${i}].`);
  });
  checkHeadings(columns, contents, settings.surface);
  return contents;
}

/**
 * What the cell kinds of `columns` read of the rows (none for a remote
 * grid), by column id, bound as `settings` say; throws where one is refused.
 */
export function bindCells(
  columns: readonly GridColumn[],
  contents: ReadonlyMap<string, ColumnContent>,
  settings: FormatSettings,
  rows?: () => MarkRows,
): Map<string, CellBinding> {
  const bindings = new Map<string, CellBinding>();
  columns.forEach((column, i) => {
    const id = columnId(column);
    const content = contents.get(id)!;
    const at = `${settings.surface} columns[${i}].cell`;
    const binding = content.cell?.bind?.(column.field!, content, rows, at);
    if (binding) bindings.set(id, binding);
  });
  return bindings;
}

/**
 * Refuses a heading id given two titles at one level (hidden columns'
 * included), naming the later column.
 */
function checkHeadings(
  columns: readonly GridColumn[],
  contents: ReadonlyMap<string, ColumnContent>,
  surface: string,
) {
  const seen = new Map<string, [title: string, at: number]>();
  columns.forEach((column, i) => {
    contents.get(columnId(column))!.headings.forEach(({ id, title }, level) => {
      const [before, at] = seen.get(`${level} ${id}`) ?? [title, i];
      seen.set(`${level} ${id}`, [before, at]);
      if (before !== title)
        throw new Error(
          `${surface} columns[${i}].heading${Array.isArray(column.heading) ? `[${level}]` : ""}: ${JSON.stringify(id)} is titled ${JSON.stringify(title)} here and ${JSON.stringify(before)} in columns[${at}]; give one title`,
        );
    });
  });
}

/** A column's `noTotalName`, checked: none where it is empty. */
function noTotalNameOf(column: ColumnPlacing, at: string): string | undefined {
  const name: unknown = column.noTotalName;
  if (name !== undefined && typeof name !== "string")
    throw new TypeError(`${at}.noTotalName: expected text; received ${JSON.stringify(name)}`);
  return name || undefined;
}

/** A column's headings (`given`, at `at`), from the top, checked. */
function headingsOf(given: unknown, at: string): readonly ColumnHeading[] {
  if (given === undefined) return NO_HEADINGS;
  const list: readonly unknown[] = Array.isArray(given) ? given : [given];
  return Object.freeze(
    list.map((heading, level) => {
      const { id, title } = (
        typeof heading === "string" ? { id: heading, title: heading } : (heading ?? {})
      ) as {
        id?: unknown;
        title?: unknown;
      };
      if (
        typeof id !== "string" ||
        typeof title !== "string" ||
        (typeof heading === "object" && Object.keys(heading!).length !== 2)
      )
        throw new TypeError(
          `${Array.isArray(given) ? `${at}[${level}]` : at}: expected a title or { id, title }; received ${JSON.stringify(heading)}`,
        );
      return Object.freeze({ id, title });
    }),
  );
}

/** Checks a column against a table's fields, and says what it shows; `at` names it in messages. */
export function describeColumn(
  table: ColumnFields,
  column: GridColumn,
  settings: FormatSettings,
  at: string,
): ColumnContent {
  const content = contentOf(table, column, settings, at);
  const { field } = column;
  if (content.kind !== "time" || !table.clock || settings.timeZone || table.clock(field!))
    return content;
  // A field without values yet has no clock: written on it from its first value on.
  let own: ColumnContent | undefined;
  const now = () => {
    if (!own && table.clock!(field!)) own = contentOf(table, column, settings, at);
    return own ?? content;
  };
  return {
    ...content,
    text: (fields, position) => now().text(fields, position),
    format: (value) => now().format(value),
    amount: (value) => now().amount(value),
    key: (value) => now().key(value),
    link: content.link && ((of, row) => now().link!(of, row)),
  };
}

function contentOf(
  table: ColumnFields,
  column: GridColumn,
  given: FormatSettings,
  at: string,
): ColumnContent {
  const { field } = column;
  const settings = field !== undefined && table.has(field) ? clocked(given, table, field) : given;
  if (field === undefined) return describeTextColumn(table, column, settings, at);
  if (!table.has(field)) throw new Error(`Unknown grid field "${field}"`);
  const kind = table.kind(field);
  if (kind === "geometry") throw new Error(`Grids cannot show geometry ("${field}")`);
  checkPlace(columnId(column), column.pin, widthOf(column));
  const format = valueFormatter(kind, settings, column.format, `${at}.format`, field);
  const cell = column.cell === undefined ? undefined : kindOf(column.cell);
  if (column.cell !== undefined && !cell)
    throw new TypeError(
      `${at}.cell: expected a cell kind such as barCell(); received ${JSON.stringify(column.cell)}`,
    );
  cell?.check(field, kind, `${at}.cell`);
  return {
    kind,
    title: column.title ?? field,
    align: column.align ?? (kind === "number" ? "end" : "start"),
    text: reader(field, kind, format, settings.missing),
    format,
    amount: format,
    key: (value) => (value === null ? (settings.messages.missing ?? "(missing)") : format(value)),
    formatGiven: column.format,
    written: column.format,
    several: settings.messages.several ?? SEVERAL,
    aggregate: column.aggregate,
    headings: headingsOf(column.heading, `${at}.heading`),
    noTotalName: noTotalNameOf(column, at),
    cell,
    // Written through the grid's field displays, where it has them.
    ...(settings.fields &&
      (settings.source
        ? columnDisplay(settings.fields, column, kind, settings.source, settings)
        : columnDisplay(settings.fields, column, kind, table as Table, given))),
  };
}

/** The text of `content`'s cell of row `position` of `rows`: its link's where it is linked. */
export function cellText(
  content: ColumnContent,
  rows: Fields & LinkRows,
  position: number,
): string {
  const link = content.link?.(rows, position);
  return link ? link.text : content.text(rows, position);
}

/** A column's title after those of its headings, from the top: "Latency, p99". */
export function fullTitle({ headings, title }: Pick<ColumnContent, "headings" | "title">): string {
  return [...headings, { title }].map((one) => one.title).join(", ");
}

/** A column's id: its own, else its field's (a column without a field has one). */
export function columnId(column: {
  readonly id?: string | undefined;
  readonly field?: string | undefined;
}): string {
  return (column.id ?? column.field)!;
}

/** What a column without a field shows: its `text`, checked against the table's fields. */
function describeTextColumn(
  table: ColumnFields,
  column: GridTextColumn,
  settings: FormatSettings,
  at: string,
): ColumnContent {
  const { id, text } = column;
  checkPlace(id, column.pin, widthOf(column));
  for (const key of ["format", "aggregate", "aggregateEncode"] as const)
    if (column[key] !== undefined)
      throw new TypeError(
        `${at}.${key}: a column without a field has no ${key === "format" ? "value to format" : "aggregate"}; drop ${key}`,
      );
  const cell = column.cell === undefined ? undefined : kindOf(column.cell);
  if (column.cell !== undefined && !cell?.describe)
    throw new TypeError(
      `${at}.cell: a column without a field takes sparklineCell() alone; give a field for other cell kinds`,
    );
  // A kind's cells write what it says (a sparkline's summary).
  const drawn = cell?.describe?.(table, column, settings, at);
  if (text !== undefined && !Array.isArray(text))
    throw new TypeError(
      `${at}.text: expected text and { field } parts; received ${JSON.stringify(text)}`,
    );
  // Each field part as the field's own column writes it.
  const parts = (text ?? []).map((part, i): string | ColumnContent["text"] => {
    if (typeof part === "string") return part;
    const where = `${at}.text[${i}]`;
    if (typeof part !== "object" || part === null || typeof part.field !== "string")
      throw new TypeError(`${where}: expected text or { field }; received ${JSON.stringify(part)}`);
    if (!table.has(part.field) || table.kind(part.field) === "geometry")
      throw new Error(`${where}.field: no field ${JSON.stringify(part.field)} in the grid's table`);
    return describeColumn(table, { field: part.field }, settings, where).text;
  });
  const empty = () => "";
  return {
    kind: null,
    title: column.title ?? id,
    align: column.align ?? "start",
    text:
      drawn?.text ??
      ((fields, position) =>
        parts.map((part) => (typeof part === "string" ? part : part(fields, position))).join("")),
    reads:
      drawn?.reads ??
      (text ?? []).flatMap((part) => (typeof part === "string" ? [] : [part.field])),
    format: empty,
    amount: empty,
    key: empty,
    several: settings.messages.several ?? SEVERAL,
    aggregate: undefined,
    headings: headingsOf(column.heading, `${at}.heading`),
    noTotalName: noTotalNameOf(column, at),
    cell,
    sparkline: drawn?.sparkline,
    ...(text === undefined && !drawn && { textless: true }),
  };
}

/**
 * Places the shown columns side by side: those pinned left first, then the
 * others, then those pinned right, each in the columns' order. Pinned columns
 * are held at their edges unless together they would leave less than
 * `MIN_SCROLLING_WIDTH` of a `room` pixels wide (0: not measured yet).
 */
export function placeColumns(
  columns: readonly (ColumnPlace & { id: string })[],
  contents: ReadonlyMap<string, ColumnContent>,
  room: number,
): PlacedColumn[] {
  const shown = columns.filter((column) => !column.hidden);
  const ordered = [
    ...shown.filter(({ pin }) => pin === "left"),
    ...shown.filter(({ pin }) => pin === undefined),
    ...shown.filter(({ pin }) => pin === "right"),
  ];
  const held = pinsHold(pinnedWidth(shown), room);
  const placed: PlacedColumn[] = [];
  let x = 0;
  for (const { id, field, width = WIDTH, pin } of ordered) {
    const content = contents.get(id)!;
    const { kind, title, align, headings } = content;
    placed.push({
      id,
      field: field ?? null,
      kind,
      title,
      headings,
      x,
      width,
      align,
      pinned: held ? (pin ?? null) : null,
      content,
    });
    x += width;
  }
  return placed;
}

/** Refuses a column's width or pin, naming the column `id`. */
export function checkPlace(id: string, pin: PinSide | undefined, width = WIDTH) {
  if (!(Number.isFinite(width) && width >= MIN_COLUMN_WIDTH))
    throw new RangeError(
      `Column "${id}" needs a width of at least ${MIN_COLUMN_WIDTH} pixels, not ${width}`,
    );
  if (pin !== undefined && pin !== "left" && pin !== "right")
    throw new TypeError(`Column "${id}" pins to "left" or "right", not "${pin}"`);
}

/** Width of the shown pinned columns together. */
export function pinnedWidth(columns: readonly ColumnPlace[]): number {
  let width = 0;
  for (const column of columns)
    if (column.pin !== undefined && !column.hidden) width += column.width ?? WIDTH;
  return width;
}

/** Whether pinned columns this wide together are held at their edges in a grid of `room` pixels (0: not measured). */
export function pinsHold(width: number, room: number): boolean {
  return room <= 0 || width <= room - MIN_SCROLLING_WIDTH;
}

/** A column's width, given or the default. */
export function widthOf(column: ColumnPlace): number {
  return column.width ?? WIDTH;
}

/** What reads a field's values as text. */
function reader(
  field: string,
  kind: "number" | "time" | "category",
  format: (value: string | number | null) => string,
  missing: string,
): (table: Fields, position: number) => string {
  if (kind === "category") {
    return (table, position) => {
      const { codes, dictionary } = table.categories(field);
      const code = codes[position]!;
      return code < 0 ? missing : dictionary[code]!;
    };
  }
  return (table, position) => format(table.numbers(field)[position]!);
}

/**
 * What writes values of a kind as text: in `format`, any form axes take,
 * checked against the kind (refused naming its path `at` and the values'
 * holder `name`); else numbers readably and times to the second. Missing
 * values are `settings.missing`.
 */
export function valueFormatter(
  kind: "number" | "time" | "category",
  settings: FormatSettings,
  format?: FormatSpec,
  at = "",
  name = "",
): (value: string | number | null) => string {
  const { locale, timeZone = "local", missing } = settings;
  if (format !== undefined) checkKind(kind, format, at, name);
  if (kind === "category") return (value) => (value === null ? missing : String(value));
  if (kind === "time") {
    const write = format
      ? formatWriter(KIT, format, true, timeZone, locale, at)
      : timeFormatter(FULL_TIME, timeZone, locale);
    const number = readableNumber(locale);
    return (value) => {
      if (value === null || Number.isNaN(value)) return missing;
      // Dates end 8.64e15 ms from 1970 either way; Intl throws past them.
      return Math.abs(value as number) <= LAST_DATE
        ? write(value as number)
        : number(value as number);
    };
  }
  const write = format
    ? formatWriter(KIT, format, false, timeZone, locale, at)
    : readableNumber(locale);
  return (value) => (value === null || Number.isNaN(value) ? missing : write(value as number));
}

/**
 * A cell holding an aggregate's result of `kind`: its value, missing where
 * it holds none (or a time past the ends of dates), several, or absent.
 */
export function resultCell(result: AggregateResult | PivotResult, kind: CellFieldKind): CellValue {
  const { state } = result;
  if (state === "absent") return { state, value: undefined, kind: null };
  return valueCell(state === "one" ? result.value : null, kind, state === "several");
}

/** What a cell holds, apart from how it is written. */
export type CellValue = Pick<GridCellRead, "state" | "value" | "kind" | "digits" | "records">;

/** A cell with nothing to show: no field, no key, no total. */
export const EMPTY_CELL: CellValue = { state: "empty", value: undefined, kind: null };

/** A cell holding `value`, with the digits a remote source gives it, or several values; missing as displays read values. */
export function valueCell(
  value: number | string | null,
  kind: CellFieldKind,
  several = false,
  digits?: string | null,
): CellValue {
  if (several) return { state: "several", value: null, kind };
  const missing = missingValue(kind, value);
  return {
    state: missing ? "missing" : "value",
    value: missing ? null : value,
    kind,
    ...(digits !== undefined && { digits }),
  };
}

/** Whether an aggregate gives one of the field's values as it is, written as cells write it. */
export function givesValue(op: string): boolean {
  return op === "first" || op === "last" || op === "only";
}

/** A group's, pivot's or totals row's result, with exact digits where a source gives them. */
export interface ResultWriter {
  (value: number | string | null, digits?: string | null): string;
  /** A named aggregate can have its own display, independent of its column's field. */
  several?: string;
}

/** A result's text, empty for an absent combination. */
export function resultText(
  { state, value, digits }: CellValue,
  content: Pick<ColumnContent, "several">,
  write: ResultWriter,
): string {
  if (state === "absent") return "";
  if (state === "several") return write.several ?? content.several;
  return write(value ?? null, digits);
}

/**
 * What writes an aggregate (`op` of `field`, giving values of `kind`) in a
 * column, on group rows and the totals row, local or remote: for an
 * aggregate of its own field that keeps its kind, the column's own format
 * (a sum, mean, minimum, or maximum of numbers and times), or as its cells
 * write values (first, last, and only, and categories' minimums and
 * maximums); plainly otherwise (counts, kinds changed).
 */
export function aggregateWriter(
  column: PlacedColumn,
  op: string,
  field: string | undefined,
  kind: string,
  settings: FormatSettings,
): (value: number | string | null) => string {
  if (field !== column.field || kind !== column.kind || op === "count")
    return valueFormatter(kind as "number" | "time" | "category", settings);
  return kind === "category" || givesValue(op)
    ? column.content.format
    : (column.content.amount as (value: number | string | null) => string);
}

/**
 * What writes the values of `field` of `table` as group keys: through the
 * field's display where the grid has displays, else as `valueFormatter`
 * writes them, with "(missing)" for a missing key; in `format` (checked as
 * `valueFormatter` checks it, named `at`) over the display's.
 */
export function keyFormatter(
  kind: "number" | "time" | "category",
  settings: FormatSettings,
  field: string,
  table?: Table,
  format?: FormatSpec,
  at?: string,
  defaultFormat?: FormatSpec,
): (value: string | number | null) => string {
  settings = clocked(settings, table, field);
  const write = valueFormatter(kind, settings, format ?? defaultFormat, at, field);
  if (settings.fields)
    return columnDisplay(
      settings.fields,
      { field, format },
      kind,
      settings.source ?? table,
      defaultFormat ? { ...settings, defaultFormat } : settings,
    ).key;
  const missing = settings.messages.missing ?? "(missing)";
  return (value) => (value === null ? missing : write(value));
}

/**
 * Refuses displays that cannot write the group keys of `fields` (of
 * `table`), as group rows will: before the settings or groups that would
 * write them are taken, not as rows are read.
 */
export function checkKeys(
  table: Pick<Fields, "kind">,
  fields: readonly string[],
  settings: FormatSettings,
  source?: Table,
): void {
  if (settings.fields)
    for (const field of fields)
      keyFormatter(table.kind(field) as "number" | "time" | "category", settings, field, source);
}

/**
 * Refuses a format malformed, or of a form that `kind`'s values do not
 * take, naming its path `at` and what holds the values (`name`).
 */
function checkKind(
  kind: "number" | "time" | "category",
  format: FormatSpec,
  at: string,
  name: string,
) {
  checkFormat(format, at, KIT);
  const wrong = misfit(kind, "format", format);
  if (!wrong) return;
  // The option's own name: `format`, or a pivot's `valueFormat`.
  const option = /\w+$/.exec(at)![0];
  throw new Error(
    `${at}: ${
      kind === "category"
        ? `${holds(name, kind)}; formats are for numbers and times; drop ${option}`
        : wrong.problem(holds(name, kind))
    }`,
  );
}

/**
 * Two decimals for most numbers, three significant digits for small ones,
 * as tooltips show them: of `value`, or of its exact `digits`.
 */
export function readableNumber(
  locale: string | undefined,
): (value: number, digits?: number) => string {
  const large = numberFormatter({ maximumFractionDigits: 2 }, locale);
  const small = numberFormatter({ maximumSignificantDigits: 3 }, locale);
  return (value, digits = value) =>
    Math.abs(value) >= 1 || value === 0 ? large(digits) : small(digits);
}
