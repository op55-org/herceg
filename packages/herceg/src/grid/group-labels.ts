// What a remote grid's group rows say of their keys: a field's value as
// its column or field display writes it; a calendar bucket by its unit
// ("Jan 2025", "Week of Dec 30, 2024"), read on the query's clock; a bin as
// "[0, 25)". Through the grid's field displays where it has them: their
// locale, missing text, and mappings. A format the column or the field's
// display gives writes the keys (a bin's edges); the unit's format, and
// enough decimals to tell bins' edges apart, are only the defaults.

import { decimals } from "../data/bins.ts";
import { columnDisplay } from "../fields/grid.ts";
import type { FormatSpec } from "../spec/guides.ts";
import {
  type ColumnContent,
  type FormatSettings,
  keyFormatter,
  valueFormatter,
} from "./columns.ts";
import type { GroupLevel } from "./group-keys.ts";
import type { GridTimeUnit } from "./query.ts";

/** A key's text: its value, or "(missing)" (or a display's missing text) for null. */
export type KeyWriter = (key: string | number | null) => string;

const MINUTES: FormatSpec = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};

/** How a bucket of each unit is written by default: whole on its own, as a header is read. */
const UNIT_FORMATS: Record<GridTimeUnit, FormatSpec> = {
  year: { year: "numeric" },
  quarter: { time: "Q%q %Y" },
  month: { year: "numeric", month: "short" },
  // Its first day, "Week of" around it (`messages.week`).
  week: { time: "%b %-d, %Y" },
  day: { year: "numeric", month: "short", day: "numeric" },
  hour: MINUTES,
  minute: MINUTES,
};

/** A format written only to tell a mapping's text from a value's own (a week's, below). */
const UNMAPPED: FormatSpec = { time: "\u0000" };

/**
 * The writer of a level's keys, where `column` shows the level's field:
 * for a field's values, the column's or the field's; for buckets, the
 * column's or the display's format, else their unit's, in the query's time
 * zone; for bins, "[lo, hi)" with edges written as the column's or the
 * display's format says, else to as many decimals as the edges have
 * (in scientific notation past 20).
 */
export function keyWriter(
  level: GroupLevel,
  kind: "number" | "time" | "category",
  settings: FormatSettings,
  column?: Pick<ColumnContent, "key" | "formatGiven">,
): KeyWriter {
  const { field } = level;
  const given = column?.formatGiven;
  if (level.kind === "values") return column?.key ?? keyFormatter(kind, settings, field);
  if (level.kind === "bucket") {
    // Buckets are Gregorian months and years, whatever the locale's
    // calendar (a format's own `calendar` still wins).
    const clock = { ...settings, timeZone: level.timeZone, locale: gregorian(settings.locale) };
    const unit = UNIT_FORMATS[level.unit];
    const write = keyFormatter("time", clock, field, undefined, given, undefined, unit);
    if (level.unit !== "week" || given) return write;
    // A week by its first day, in the grid's words where no format is
    // given; a mapping's text stands as it is. Written in a format no
    // mapping's text can equal, a mapped key's text differs from its
    // format's, even where the mapping repeats the start's own text.
    const shown =
      settings.fields &&
      columnDisplay(settings.fields, { field }, "time", settings.source, {
        ...clock,
        defaultFormat: UNMAPPED,
      });
    if (shown?.written && shown.written !== UNMAPPED) return write;
    const { week } = settings.messages;
    return (key) => {
      const start = write(key);
      return key === null || (shown && shown.format(key) !== shown.amount(key as number))
        ? start
        : (week?.(start) ?? `Week of ${start}`);
    };
  }
  const digits = Math.max(decimals(level.step), decimals(level.origin));
  const writer = (fallback?: FormatSpec) =>
    (settings.fields
      ? columnDisplay(
          settings.fields,
          { field, format: given },
          "number",
          settings.source,
          fallback ? { ...settings, defaultFormat: fallback } : settings,
        ).amount
      : valueFormatter("number", settings, given ?? fallback)) as (value: number) => string;
  let edge: (value: number) => string;
  if (digits > 20) {
    // Each edge to the digits of its shortest form, which tell it from its neighbors.
    const writers: ((value: number) => string)[] = [];
    edge = (value) => {
      const n = Math.abs(value).toExponential().split("e")[0]!.replace(".", "").length;
      writers[n] ??= writer({ notation: "scientific", maximumSignificantDigits: n });
      return writers[n]!(value);
    };
  } else edge = writer(digits > 2 ? { maximumFractionDigits: digits } : undefined);
  const missing = settings.fields
    ? columnDisplay(
        settings.fields,
        { field, format: given },
        "number",
        settings.source,
        settings,
      ).key(null)
    : (settings.messages.missing ?? "(missing)");
  const { bins } = level;
  return (key) => {
    if (key === null) return missing;
    const i = bins.index(key as number);
    return `[${edge(key as number)}, ${edge(bins.edge(i + 1))})`;
  };
}

/** `locale` (the runtime's, by default) with the Gregorian calendar. */
function gregorian(locale: string | undefined): string {
  const base = locale ?? new Intl.DateTimeFormat().resolvedOptions().locale;
  return new Intl.Locale(base, { calendar: "gregory" }).toString();
}
