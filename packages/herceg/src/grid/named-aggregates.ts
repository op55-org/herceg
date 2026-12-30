// How remote grids write aggregates: those of a field as local grids do
// (columns.ts's `aggregateWriter`), and those a source computes by name
// (`GridSchema.aggregates`) through their names' displays over the source's.

import { withDefaults } from "../fields/compiled.ts";
import { type DisplayedField, SEVERAL } from "../fields/display.ts";
import { FULL_TIME } from "../format/format.ts";
import type { FormatSpec } from "../spec/guides.ts";
import {
  aggregateWriter,
  clocked,
  type FormatSettings,
  type PlacedColumn,
  type ResultWriter,
  valueFormatter,
} from "./columns.ts";
import type { GroupLevel } from "./group-keys.ts";
import {
  aggregateAs,
  aggregateKind,
  type GridAggregate,
  type GridNamedAggregate,
  type GridSchema,
  schemaFields,
} from "./query.ts";

/** The clock of `aggregate`'s results, where they are times of a field (see `GridSchema.naive`). */
export function aggregateClock(
  aggregate: GridAggregate | undefined,
  schema: GridSchema,
): string | undefined {
  return aggregate?.field && schemaFields(schema).clock(aggregate.field);
}

/** The clock of `level`'s keys, where they are times: their buckets' zone, or their field's. */
export function levelClock(level: GroupLevel, schema: GridSchema): string | undefined {
  return level.kind === "bucket" ? level.timeZone : schemaFields(schema).clock(level.field);
}

/** The source's declaration of named aggregate `name`. */
export function declaredAggregate(schema: GridSchema, name: string): GridNamedAggregate {
  return schema.aggregates!.find((declared) => declared.name === name)!;
}

// Keep the display checked before a change for the value and digit writers.
// Either a discarded presentation or an old query can be collected on its own.
const displays = new WeakMap<
  FormatSettings,
  WeakMap<GridAggregate, { format: FormatSpec | undefined; shown: DisplayedField }>
>();

/** The alias's rules override or reset the declaration, setting by setting. */
export function namedDisplay(
  aggregate: GridAggregate & { aggregate: string },
  schema: GridSchema,
  settings: FormatSettings,
  format?: FormatSpec,
): DisplayedField | null {
  let byAggregate = displays.get(settings);
  const held = byAggregate?.get(aggregate);
  if (held && held.format === format) return held.shown;
  const declared = declaredAggregate(schema, aggregate.aggregate);
  const field = aggregateAs(aggregate);
  let fields = settings.fields;
  if (declared.display !== undefined)
    fields = withDefaults(
      fields,
      settings.surface,
      field,
      declared.display,
      `source.schema.aggregates[${schema.aggregates!.indexOf(declared)}].display`,
    );
  if (!fields) return null;
  const shown = fields.displayOf(
    { field, kind: declared.kind, table: schema.source },
    {
      locale: settings.locale,
      timeZone: settings.timeZone,
      format,
      defaultFormat: FULL_TIME,
      missing: "",
      several: settings.messages.several,
    },
  );
  if (!byAggregate) {
    byAggregate = new WeakMap();
    displays.set(settings, byAggregate);
  }
  byAggregate.set(aggregate, { format, shown });
  return shown;
}

/**
 * What writes `aggregate`'s results in `column` (on group rows, the totals
 * row, a pivot's cells): an aggregate of a field as local grids write it,
 * a named one through its display, else plainly.
 */
export function remoteAggregateWriter(
  column: PlacedColumn | null,
  aggregate: GridAggregate,
  schema: GridSchema,
  settings: FormatSettings,
  format?: FormatSpec,
  plain?: ResultWriter,
): ResultWriter {
  const kind = aggregateKind(aggregate, schema);
  if (aggregate.op !== undefined) settings = clocked(settings, undefined, aggregate.field ?? "");
  if (aggregate.op !== undefined)
    return column
      ? aggregateWriter(column, aggregate.op, aggregate.field, kind, settings)
      : valueFormatter(kind, settings, format);
  const shown = namedDisplay(aggregate, schema, settings, format);
  const write: ResultWriter = shown
    ? (value) => shown.text(value)
    : (plain ?? valueFormatter(kind, settings, format));
  write.several = shown?.several ?? settings.messages.several ?? SEVERAL;
  return write;
}
