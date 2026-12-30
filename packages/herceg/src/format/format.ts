// Label formatting with Intl. Format options are plain Intl option objects so
// they serialize unchanged between TypeScript, JSON specs, and Python.

import { stepDecimals } from "../scale/ticks.ts";
import type { TickContext, TimeInterval, TimeUnit } from "../scale/time.ts";
import { type TimeZone, toWall } from "./zone.ts";

export type NumberFormat = Intl.NumberFormatOptions;
export type TimeFormat = Intl.DateTimeFormatOptions;
export type Formatter = (value: number) => string;

const numberFormats = new Map<string, Intl.NumberFormat>();
const timeFormats = new Map<string, Intl.DateTimeFormat>();

function cached<T>(cache: Map<string, T>, key: string, create: () => T): T {
  let value = cache.get(key);
  if (value === undefined) {
    value = create();
    cache.set(key, value);
  }
  return value;
}

function numberFormat(options: NumberFormat, locale?: string): Intl.NumberFormat {
  return cached(
    numberFormats,
    `${locale}|${JSON.stringify(options)}`,
    // Values that round to zero, and -0 itself, print without a minus sign.
    () => new Intl.NumberFormat(locale, { signDisplay: "negative", ...options }),
  );
}

function timeFormat(options: TimeFormat, zone: TimeZone, locale?: string): Intl.DateTimeFormat {
  const full = { timeZone: zone === "local" ? undefined : zone, ...options };
  return cached(
    timeFormats,
    `${locale}|${JSON.stringify(full)}`,
    () => new Intl.DateTimeFormat(locale, full),
  );
}

export function numberFormatter(options: NumberFormat, locale?: string): Formatter {
  return numberFormat(options, locale).format;
}

export function timeFormatter(options: TimeFormat, zone: TimeZone, locale?: string): Formatter {
  return timeFormat(options, zone, locale).format;
}

/** The formatter of Intl options `format` for values of a time or number field or axis. */
export function intlFormatter(
  format: object,
  time: boolean,
  zone: TimeZone,
  locale?: string,
): Formatter {
  return time ? timeFormatter(format, zone, locale) : numberFormatter(format, locale);
}

/** What `intlReads` found of each format: charts ask again with every update. */
const readings = new Map<string, boolean>();

/**
 * Whether Intl takes `format` for times or numbers and reads each of its
 * options: it refuses some values and passes over keys it does not know,
 * among them `locale`, which it says it resolved.
 */
export function intlReads(format: object, time: boolean, zone: TimeZone, locale?: string): boolean {
  return cached(readings, `${time}|${zone}|${locale}|${JSON.stringify(format)}`, () => {
    try {
      const read = time ? timeFormat(format, zone, locale) : numberFormat(format, locale);
      const options = read.resolvedOptions();
      return Object.keys(format).every((option) => option !== "locale" && option in options);
    } catch {
      return false;
    }
  });
}

/**
 * Whether the chart's lazily loaded code writes `format` (format/patterns.ts):
 * a pattern, a duration, or a unit with prefixes, where Intl options are
 * written here; and refuses it, for Intl options with a fiscal year.
 */
export function lazyFormat(format: object | undefined): boolean {
  return ["number", "time", "duration", "si", "binary", "fiscal"].some(
    (key) => (format as Record<string, unknown> | undefined)?.[key] !== undefined,
  );
}

/**
 * Labels for numeric ticks: enough decimals to tell neighbors apart, and
 * compact notation ("2.5M") for large magnitudes. `trim` drops trailing
 * zeros, for log ticks whose decimals differ by decade ("0.2", "1").
 */
export function numberTickLabels(
  ticks: readonly number[],
  locale?: string,
  trim = false,
): string[] {
  if (ticks.length === 0) return [];
  const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : Math.abs(ticks[0]!) || 1;
  const largest = Math.max(...ticks.map(Math.abs));
  if (largest >= 1e6) {
    // Compact notation rounds the scaled value ("2.5M"), so decimals depend on
    // the step relative to the thousands group of the largest tick.
    const group = 10 ** (3 * Math.floor(Math.log10(largest) / 3));
    const format = numberFormatter(
      { notation: "compact", maximumFractionDigits: stepDecimals(step / group) },
      locale,
    );
    return ticks.map(format);
  }
  const decimals = stepDecimals(step);
  if (decimals <= 12) {
    const fixed = numberFormatter(
      { minimumFractionDigits: trim ? 0 : decimals, maximumFractionDigits: decimals },
      locale,
    );
    const labels = ticks.map(fixed);
    if (new Set(labels).size === labels.length) return labels;
  }
  // Steps too small for fixed decimals: scientific notation with enough
  // digits to tell neighboring ticks apart.
  for (let digits = 2; digits <= 17; digits++) {
    const labels = ticks.map(
      numberFormatter({ notation: "scientific", maximumSignificantDigits: digits }, locale),
    );
    if (new Set(labels).size === labels.length) return labels;
  }
  return ticks.map(String);
}

/** Readable default for a single value, such as in a tooltip. */
export function formatNumber(value: number, locale?: string): string {
  if (!Number.isFinite(value)) return String(value);
  return numberFormatter(
    Math.abs(value) >= 1 || value === 0
      ? { maximumFractionDigits: 2 }
      : { maximumSignificantDigits: 3 },
    locale,
  )(value);
}

/** Readable default for a single time without an axis to go by: its date with its time of day. */
export function formatTime(value: number, zone: TimeZone, locale?: string): string {
  return timeFormatter({ dateStyle: "medium", timeStyle: "short" }, zone, locale)(value);
}

/** Full timestamps, to the second, as grid cells and tooltips show them. */
export const FULL_TIME: TimeFormat = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
};

const MINUTE_FORMAT: TimeFormat = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const SECOND_FORMAT: TimeFormat = { ...MINUTE_FORMAT, second: "2-digit" };

// Resolutions: fractional seconds, seconds, minutes, dates, months, years.
const FORMATS: TimeFormat[] = [
  { ...SECOND_FORMAT, fractionalSecondDigits: 3 },
  SECOND_FORMAT,
  MINUTE_FORMAT,
  { month: "short", day: "numeric" },
  { month: "short" },
  { year: "numeric" },
];

/**
 * The format of `resolution` written whole: with the year, and a time of
 * day with its date. Built when asked, so bundles writing no time labels
 * leave it out.
 */
function wholeFormat(resolution: number): TimeFormat {
  return {
    ...FORMATS[Math.max(resolution, 3)],
    year: "numeric",
    ...(resolution < 3 && FORMATS[resolution]),
  };
}
const MINUTES = 2;
const MONTHS = 4;

const RESOLUTION: Record<TimeUnit, number> = {
  millisecond: 0,
  second: 1,
  minute: 2,
  hour: 2,
  day: 3,
  week: 3,
  month: 4,
  quarter: 4,
  year: 5,
};

/** Which label granularity a wall time is aligned to, coarsest first. */
function alignment(wall: number): number {
  if (wall % 1000) return 0;
  if (wall % 60_000) return 1;
  if (wall % 86_400_000) return 2;
  const date = new Date(wall);
  if (date.getUTCDate() !== 1) return 3;
  return date.getUTCMonth() ? 4 : 5;
}

/**
 * Labels for time ticks. Each tick is labeled by the finest calendar field it
 * is not aligned to, so midnight shows the date and January 1 shows the year,
 * the way people read time axes. A tick's context, when given, is a coarser
 * field it stands for (a session opening after a break over midnight shows
 * its date).
 * Between ticks, write any year or date their finer labels would leave
 * unsaid, even when a step skips the calendar boundary itself.
 */
export function timeTickLabels(
  ticks: readonly number[],
  interval: TimeInterval,
  zone: TimeZone,
  locale?: string,
  contexts?: readonly (TickContext | undefined)[],
): string[] {
  let previous: Date | undefined;
  return ticks.map((t, i) => {
    const wall = toWall(zone, t);
    const date = new Date(wall);
    // Never print finer than the interval or a moved tick's context.
    const resolution = Math.max(
      RESOLUTION[interval.unit],
      alignment(wall),
      RESOLUTION[contexts?.[i] ?? "millisecond"],
    );
    let format = FORMATS[resolution]!;
    if (previous) {
      if (resolution < RESOLUTION.year && date.getUTCFullYear() !== previous.getUTCFullYear())
        format = wholeFormat(resolution);
      else if (
        resolution < RESOLUTION.day &&
        (date.getUTCMonth() !== previous.getUTCMonth() ||
          date.getUTCDate() !== previous.getUTCDate())
      )
        format = { ...FORMATS[RESOLUTION.day], ...format };
    }
    previous = date;
    return timeFormatter(format, zone, locale)(t);
  });
}

/**
 * `labels` of time `ticks` as `timeTickLabels` writes them (repeats left
 * blank), with the first that is not blank written whole: with its year,
 * and a time of day with its date, so an axis says which year and which
 * day it shows where no boundary in view does ("Feb 2024", "Mar 10, 2024,
 * 09:00"). A boundary there is written to the interval between ticks, not
 * as the larger unit it starts ("Jan 2026" by months, "Jan 1, 2026, 00:00"
 * by hours, where "2026" would read as the whole year). A lone tick has no
 * interval to go by: it is written as finely as its value needs, from its
 * month down ("Jan 2026", "Mar 10, 2024", "Mar 10, 2024, 09:30").
 */
export function wholeFirst(
  ticks: readonly number[],
  labels: readonly string[],
  interval: TimeInterval,
  zone: TimeZone,
  locale?: string,
  contexts?: readonly (TickContext | undefined)[],
): string[] {
  const k = labels.findIndex((label) => label !== "");
  if (k < 0) return labels.slice();
  const t = ticks[k]!;
  const resolution = Math.max(
    RESOLUTION[interval.unit],
    RESOLUTION[contexts?.[k] ?? "millisecond"],
    Math.min(alignment(toWall(zone, t)), ticks.length > 1 ? MINUTES : MONTHS),
  );
  const out = labels.slice();
  out[k] = timeFormatter(wholeFormat(resolution), zone, locale)(t);
  return out;
}

/**
 * Full timestamp format for tooltips, precise to `unit` and at least to the
 * day, as an axis' first label writes a tick of that resolution.
 */
export function timeValueFormatter(unit: TimeUnit, zone: TimeZone, locale?: string): Formatter {
  return timeFormatter(wholeFormat(Math.min(RESOLUTION[unit], 3)), zone, locale);
}
