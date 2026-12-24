// How remote grids read the windows a source answers: a group's cells and
// texts, the kinds of a window's fields, a value, and totals as the source
// answered them. The record model and its exports read them alike. They
// live apart from the model so that the export chunk, which pivot apps
// load too, does not bring the record model with it.

import type { Fields } from "../data/expression.ts";
import type { GroupKey } from "../data/groups.ts";
import { missingValue } from "../fields/display.ts";
import { columnDisplay } from "../fields/grid.ts";
import { numberFormatter } from "../format/format.ts";
import type { GridCellRead, TotalsSource } from "./base.ts";
import type { ColumnContent, FormatSettings, PlacedColumn, ResultWriter } from "./columns.ts";
import { aggregateDigits, cellDigits, type DigitsWriter, digitsWriter } from "./digits.ts";
import { groupLevels } from "./group-keys.ts";
import { keyWriter } from "./group-labels.ts";
import { remoteAggregateWriter } from "./named-aggregates.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridFieldKind,
  type GridRecordQuery,
  type GridSchema,
  groupField,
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
): Pick<TotalsSource, "writer" | "read"> {
  return {
    writer: (column) => {
      const aggregate = totals.find((one) => aggregateAs(one) === column.content.aggregate);
      if (!aggregate) return null;
      const write = remoteAggregateWriter(column, aggregate, schema, settings);
      let exact: ((digits: string, value: number) => string) | undefined;
      const format: ResultWriter = (value, digits) => {
        if (digits == null || typeof value !== "number") return write(value);
        exact ??= aggregateDigits(column, aggregate, schema, settings);
        return exact(digits, value);
      };
      if (write.several !== undefined) format.several = write.several;
      return format;
    },
    read: ({ content }) => {
      const name = content.aggregate!;
      const kind = fields!.kind(name) as GridFieldKind;
      if (fields!.states?.[name]?.[0]) return { state: "several", value: null, kind };
      const value = windowValue(fields!, name, 0);
      const digits = fields!.digits(name)?.[0];
      return missingValue(kind, value)
        ? { state: "missing", value: null, kind }
        : { state: "value", value, kind, digits };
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
  const kinds = schema.fields as Record<string, string>;
  // Without a prototype: a field may be named "__proto__".
  const of: Record<string, string> = Object.create(null);
  if (leaf) {
    for (const field of fields) of[field] = kinds[field]!;
    return of;
  }
  const group = query.group!;
  for (const by of group.by.slice(0, depth + 1)) of[groupField(by)] = kinds[groupField(by)]!;
  for (const aggregate of group.aggregate)
    of[aggregateAs(aggregate)] = aggregateKind(aggregate, schema);
  return of;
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
    const format = remoteAggregateWriter(column, aggregate, schema, settings);
    const as = aggregateAs(aggregate);
    const kind = aggregateKind(aggregate, schema);
    let exact: ((digits: string, value: number) => string) | undefined;
    return (data, row) => {
      if (data.kind === "groups" && data.states?.[as]?.[row]) return format.several!;
      const value = valueAt(data, as, row);
      if (missingValue(kind, value)) return format(null);
      const digits = data.digits?.[as]?.[row];
      if (digits == null || typeof value !== "number") return format(value);
      exact ??= aggregateDigits(column, aggregate, schema, settings);
      return exact(digits, value);
    };
  });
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
 * The text of a record's cell in `column` (not linked) of a window: its
 * digits where the window has them, written as the column writes values,
 * else its value's text.
 */
export function leafText(
  column: PlacedColumn,
  data: RowsWindow,
  fields: Fields,
  row: number,
  settings: FormatSettings,
): string {
  const digits = column.field !== null ? data.digits?.[column.field]?.[row] : null;
  if (digits == null) return column.content.text(fields, row);
  return cellDigits(column.content, settings)(
    digits,
    (data.columns[column.field!] as Float64Array)[row]!,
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
): {
  value: number | string | null | undefined;
  kind: GridCellRead["kind"];
  digits?: string | null | undefined;
  several?: boolean;
} {
  const depth = parent.length;
  const k = label ? depth : column.field === null ? -1 : by.indexOf(column.field);
  if (k >= 0 && k <= depth)
    return {
      value: k < depth ? parent[k]! : valueAt(data, by[depth]!, row),
      kind: (schema.fields as Record<string, string>)[by[k]!] as "number" | "time" | "category",
      digits: data.digits?.[by[k]!]?.[row],
    };
  const name = column.content.aggregate;
  const kind = name !== undefined && fields.has(name) ? fields.kind(name) : null;
  return kind === null || kind === "geometry"
    ? { value: undefined, kind: null }
    : {
        value: windowValue(fields, name!, row),
        kind,
        digits: data.digits?.[name!]?.[row],
        several: data.kind === "groups" && !!data.states?.[name!]?.[row],
      };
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
