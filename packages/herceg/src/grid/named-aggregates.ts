// How remote grids write aggregates: those of a field as local grids do
// (columns.ts's `aggregateWriter`), and those a source computes by name
// (`GridSchema.aggregates`) through the display the source declares.

import { compile } from "../fields/compiled.ts";
import type { CompiledFields } from "../fields/display.ts";
import { type ColumnDisplay, columnDisplay } from "../fields/grid.ts";
import type { FormatSpec } from "../spec/guides.ts";
import {
  aggregateWriter,
  type FormatSettings,
  type PlacedColumn,
  valueFormatter,
} from "./columns.ts";
import {
  aggregateKind,
  type GridAggregate,
  type GridNamedAggregate,
  type GridSchema,
} from "./query.ts";

// Each declaration's display, compiled once.
const compiled = new WeakMap<GridNamedAggregate, CompiledFields>();

/** The source's declaration of named aggregate `name`. */
export function declaredAggregate(schema: GridSchema, name: string): GridNamedAggregate {
  return schema.aggregates!.find((declared) => declared.name === name)!;
}

/**
 * How a named aggregate shows through its declared display (null without
 * one), in `format` where a column gives one; values are written with the
 * display's mappings, as its own values.
 */
export function namedDisplay(
  declared: GridNamedAggregate,
  schema: GridSchema,
  settings: FormatSettings,
  format?: FormatSpec,
): ColumnDisplay | null {
  if (!declared.display) return null;
  let fields = compiled.get(declared);
  if (!fields) {
    fields = compile(
      { [declared.name]: declared.display },
      `${settings.surface} source aggregate "${declared.name}"`,
    );
    compiled.set(declared, fields);
  }
  return columnDisplay(
    fields,
    { field: declared.name, format },
    declared.kind,
    schema.source,
    settings,
  );
}

/**
 * What writes `aggregate`'s results in `column` (on group rows, the totals
 * row, a pivot's cells): an aggregate of a field as local grids write it,
 * a named one through its declared display, else plainly.
 */
export function remoteAggregateWriter(
  column: PlacedColumn | null,
  aggregate: GridAggregate,
  schema: GridSchema,
  settings: FormatSettings,
  format?: FormatSpec,
): (value: number | string | null) => string {
  const kind = aggregateKind(aggregate, schema);
  if (aggregate.op !== undefined)
    return column
      ? aggregateWriter(column, aggregate.op, aggregate.field, kind, settings)
      : valueFormatter(kind, settings, format);
  const declared = declaredAggregate(schema, aggregate.aggregate);
  const shown = namedDisplay(declared, schema, settings, format);
  if (!shown) return valueFormatter(kind, settings, format);
  // Missing results take the display's missing text.
  return (value) => shown.format(typeof value === "number" && Number.isNaN(value) ? null : value);
}
