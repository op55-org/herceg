// The clock a chart without a `timeZone` is drawn on: its times' own. Dates
// and times without a zone read as written, instants on the reader's clock.

import type { Table } from "../data/table.ts";
import type { TimeZone } from "../format/zone.ts";
import type { ChartMark, Mark } from "../marks/mark.ts";

/** A clock (see `Table.clock`), and a field whose times are on it. */
export type FieldClock = readonly [clock: string, field: string];

/** Marks' options that list what a tooltip shows. */
type MarkTooltips = { readonly tooltip?: unknown; readonly nodeTooltip?: unknown };

type TimeField = readonly [table: Table, field: string];

/**
 * The options whose text names a field, at any depth: where marks place
 * and paint rows (`encode: { fill: { field } }`), and what tooltips list.
 * Others' are words (`type: "line"`, `stroke: "red"`).
 */
const NAMES = /^([xyz][12]?|span|fields?|date|value|low|high|q[13]|median|series|color|size)$/;

/** Adds the time fields of `tables` that option `name`, holding `option`, names. */
function collect(
  option: unknown,
  tables: readonly Table[],
  out: TimeField[],
  name = "",
): TimeField[] {
  if (typeof option === "string") {
    if (NAMES.test(name))
      for (const table of tables)
        if (table.has(option) && table.kind(option) === "time") out.push([table, option]);
  } else if (typeof option === "object" && option !== null && !ArrayBuffer.isView(option))
    for (const [key, value] of Object.entries(option))
      collect(value, tables, out, Array.isArray(option) ? name : key);
  return out;
}

const fieldsByMark = new WeakMap<ChartMark, readonly TimeField[]>();

/** The time fields a mark draws its data by; where it draws by none, those its tooltip shows. */
function timeFieldsOf(mark: ChartMark): readonly TimeField[] {
  let fields = fieldsByMark.get(mark);
  if (!fields) {
    const { table, nodes } = mark as unknown as { table?: Table; nodes?: Table };
    const tables = [table, nodes].filter((one) => one !== undefined);
    const { tooltip, nodeTooltip, ...drawn } = mark.spec as MarkTooltips;
    fields = collect(drawn, tables, []);
    if (fields.length === 0) fields = collect([tooltip, nodeTooltip], tables, []);
    fieldsByMark.set(mark, fields);
  }
  return fields;
}

/**
 * The zone of a chart of `marks` that gives none: "UTC" where its times
 * have no zone, which keeps them as written; "local", the reader's, where
 * they are instants (or there are none yet); the zone of their calendar
 * buckets, where one has it. Both kinds together are shown in UTC, which
 * keeps dates dates, with `mixed`, a field on each of two clocks.
 */
export function clockOf(marks: readonly ChartMark[]): {
  zone: TimeZone;
  mixed?: readonly FieldClock[];
} {
  const clocks = new Map<string, string>();
  for (const mark of marks)
    for (const [table, field] of (mark as Mark).blank ? [] : timeFieldsOf(mark)) {
      const clock = table.clock(field);
      if (clock && !clocks.has(clock)) clocks.set(clock, field);
    }
  // Buckets of one zone are instants, best read on its clock.
  if (!clocks.has("UTC")) clocks.delete("local");
  const mixed = [...clocks];
  return mixed.length > 1 ? { zone: "UTC", mixed } : { zone: mixed[0]?.[0] ?? "local" };
}
