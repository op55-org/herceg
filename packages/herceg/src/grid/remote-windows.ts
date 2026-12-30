// How remote grids read the windows a source answers: a group's cells and
// texts, the kinds of a window's fields, a value, and totals as the source
// answered them. The record model and its exports read them alike. They
// live apart from the model so that the export chunk, which pivot apps
// load too, does not bring the record model with it.

import type { Fields } from "../data/expression.ts";
import type { GroupKey } from "../data/groups.ts";
import { columnDisplay } from "../fields/grid.ts";
import { numberFormatter } from "../format/format.ts";
import type { TotalsSource } from "./base.ts";
import {
  type CellValue,
  type ColumnContent,
  EMPTY_CELL,
  type FormatSettings,
  type PlacedColumn,
  resultText,
  valueCell,
} from "./columns.ts";
import { cellDigits, type DigitsWriter, digitsWriter, remoteResultWriter } from "./digits.ts";
import { groupLevels } from "./group-keys.ts";
import { keyWriter } from "./group-labels.ts";
import { aggregateClock, levelClock } from "./named-aggregates.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridFieldKind,
  type GridRecordQuery,
  type GridSchema,
  groupField,
  resultKinds,
} from "./query.ts";
import { type RowsWindow, valueAt, type WindowRows } from "./source.ts";

/**
 * What writes and reads the totals `totals` as the source answered them
 * (`fields`), for a remote grid's totals row and its exports: totals with
 * digits as `aggregateDigits` writes them.
 */
export function totalsOf(
  totals: readonly GridAggregate[],
  fields: WindowRows | null | undefined,
  schema: GridSchema,
  settings: FormatSettings,
): Pick<TotalsSource, "writer" | "read" | "clock"> {
  const aggregateOf = ({ content }: PlacedColumn) =>
    totals.find((one) => aggregateAs(one) === content.aggregate);
  return {
    writer: (column) => {
      const aggregate = aggregateOf(column);
      return aggregate ? remoteResultWriter(column, aggregate, schema, settings) : null;
    },
    clock: (column) => aggregateClock(aggregateOf(column), schema),
    read: ({ content }) => {
      const name = content.aggregate!;
      const several = !!fields!.states?.[name]?.[0];
      const kind = fields!.kind(name) as GridFieldKind;
      const cell = valueCell(windowValue(fields!, name, 0), kind, several);
      return cell.state === "value" ? { ...cell, digits: fields!.digits(name)?.[0] } : cell;
    },
  };
}

/**
 * The fields of a list's windows and their kinds: of rows, `fields`; of
 * groups at `depth`, their grouping fields down to it and the query's
 * aggregates.
 */
export function windowKinds(
  leaf: boolean,
  depth: number,
  fields: readonly string[],
  query: GridRecordQuery,
  schema: GridSchema,
): Record<string, string> {
  if (leaf) return kindsOf(fields, schema);
  const { by, aggregate } = query.group!;
  return resultKinds(aggregate, schema, kindsOf(by.slice(0, depth + 1).map(groupField), schema));
}

/** The kinds of the source's `fields`. */
export function kindsOf(
  fields: readonly string[],
  schema: GridSchema,
): Record<string, GridFieldKind> {
  // Without a prototype: a field may be named "__proto__".
  const kinds: Record<string, GridFieldKind> = Object.create(null);
  for (const field of fields) kinds[field] = (schema.fields as typeof kinds)[field]!;
  return kinds;
}

/**
 * What each of `columns` (the shown ones by default) says on a group's
 * header of `query`, as a local grid's groups do: the first shown column
 * names the group and counts its rows.
 */
export function groupTexts(
  layout: readonly PlacedColumn[],
  query: GridRecordQuery,
  settings: FormatSettings,
  schema: GridSchema,
  columns = layout,
): ((data: RowsWindow, row: number, parent: GroupKey) => string)[] {
  const group = query.group!;
  const levels = groupLevels(group.by, query);
  const by = levels.map(({ field }) => field);
  const fields = schema.fields as Record<string, "number" | "time" | "category">;
  const formats = levels.map((level) =>
    keyWriter(
      level,
      fields[level.field]!,
      settings,
      layout.find((column) => column.field === level.field)?.content,
    ),
  );
  const count = numberFormatter({ maximumFractionDigits: 0 }, settings.locale);
  // A key's digits, where the window gives them, are written as its
  // column writes its values, else as the field's display does.
  const exact = levels.map((level) => {
    let write: DigitsWriter | undefined;
    const column = layout.find((one) => one.field === level.field)?.content;
    return () => (write ??= keyDigits(level.field, settings, column));
  });
  const value = (
    data: RowsWindow,
    row: number,
    parent: GroupKey,
    k: number,
    format = formats[k]!,
    digits = exact[k]!,
  ) => {
    const given = data.digits?.[by[k]!]?.[row];
    return given == null
      ? format(k < parent.length ? parent[k]! : valueAt(data, by[parent.length]!, row))
      : digits()(given, (data.columns[by[k]!] as Float64Array)[row]!);
  };
  return columns.map((column): ((data: RowsWindow, row: number, parent: GroupKey) => string) => {
    if (column.id === layout[0]?.id)
      return (data, row, parent) =>
        `${value(data, row, parent, parent.length)} (${count((data as RowsWindow & { kind: "groups" }).rowCounts[row]!)})`;
    const k = column.field === null ? -1 : by.indexOf(column.field);
    // A column of the grouped field writes its key as it writes the field.
    const level = levels[k];
    const own =
      level?.kind === "values"
        ? column.content.key
        : level && keyWriter(level, fields[level.field]!, settings, column.content);
    const digits = () => cellDigits(column.content, settings);
    if (k >= 0)
      return (data, row, parent) =>
        k <= parent.length ? value(data, row, parent, k, own, digits) : "";
    const aggregate = group.aggregate.find((one) => aggregateAs(one) === column.content.aggregate);
    if (!aggregate) return () => "";
    const write = remoteResultWriter(column, aggregate, schema, settings);
    const as = aggregateAs(aggregate);
    const kind = aggregateKind(aggregate, schema);
    return (data, row) =>
      resultText(aggregateCell(data, as, row, valueAt(data, as, row), kind), column.content, write);
  });
}

/** The cell of a group's row holding aggregate `name`'s `value`, with the digits or the several marker beside it. */
function aggregateCell(
  data: RowsWindow,
  name: string,
  row: number,
  value: string | number | null,
  kind: GridFieldKind,
): CellValue {
  const several = data.kind === "groups" && !!data.states?.[name]?.[row];
  return valueCell(value, kind, several, data.digits?.[name]?.[row]);
}

/**
 * What writes the digits of a number field's group keys: as `column` (the
 * one showing the field) writes its values, else as the field's display
 * does, else as numbers are written by default.
 */
function keyDigits(
  field: string,
  settings: FormatSettings,
  column: ColumnContent | undefined,
): DigitsWriter {
  if (column) return cellDigits(column, settings);
  if (!settings.fields) return digitsWriter(undefined, settings.locale);
  return cellDigits(
    columnDisplay(settings.fields, { field }, "number", settings.source, settings),
    settings,
  );
}

/**
 * The text of a record's cell in `column` of a window: its link's where it
 * is linked, its digits where the window has them, written as the column
 * writes values, else its value's text.
 */
export function leafText(
  column: PlacedColumn,
  data: RowsWindow,
  fields: WindowRows,
  row: number,
  settings: FormatSettings,
): string {
  const link = column.content.link?.(fields, row);
  if (link) return link.text;
  const digits = column.field !== null ? data.digits?.[column.field]?.[row] : null;
  if (digits == null) return column.content.text(fields, row);
  return cellDigits(column.content, settings)(
    digits,
    (data.columns[column.field!] as Float64Array)[row]!,
  );
}

/** The clock of what `groupCell` reads in `column` of a group's row at `depth` of `query`. */
export function groupClock(
  column: PlacedColumn,
  depth: number,
  query: GridRecordQuery,
  schema: GridSchema,
  label: boolean,
): string | undefined {
  const levels = groupLevels(query.group!.by, query);
  const level = label ? levels[depth] : levels.find(({ field }) => field === column.field);
  if (level && levels.indexOf(level) <= depth) return levelClock(level, schema);
  return aggregateClock(
    query.group!.aggregate.find((one) => aggregateAs(one) === column.content.aggregate),
    schema,
  );
}

/**
 * What a group's row of a window holds in `column` (`label`: the first
 * shown, which names the group): a key's value, an aggregate, or nothing.
 */
export function groupCell(
  column: PlacedColumn,
  data: RowsWindow,
  fields: Fields,
  row: number,
  parent: GroupKey,
  by: readonly string[],
  schema: GridSchema,
  label: boolean,
): CellValue {
  const depth = parent.length;
  const k = label ? depth : column.field === null ? -1 : by.indexOf(column.field);
  if (k >= 0 && k <= depth)
    return valueCell(
      k < depth ? parent[k]! : valueAt(data, by[depth]!, row),
      (schema.fields as Record<string, GridFieldKind>)[by[k]!]!,
      false,
      data.digits?.[by[k]!]?.[row],
    );
  const name = column.content.aggregate;
  return name !== undefined && fields.has(name)
    ? aggregateCell(
        data,
        name,
        row,
        windowValue(fields, name, row),
        fields.kind(name) as GridFieldKind,
      )
    : EMPTY_CELL;
}

/** Row `row`'s value of `field` in a window: a label, a number, or a time; null where missing. */
export function windowValue(fields: Fields, field: string, row: number): number | string | null {
  if (fields.kind(field) === "category") {
    const { codes, dictionary } = fields.categories(field);
    const code = codes[row]!;
    return code < 0 ? null : dictionary[code]!;
  }
  const value = fields.numbers(field)[row]!;
  return Number.isNaN(value) ? null : value;
}
