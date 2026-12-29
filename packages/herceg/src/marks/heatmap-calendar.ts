// Calendar heatmaps: the days of a time field laid out in a time zone, by
// week and weekday, or by month and day of the month; and the lines between
// their months, quarters, or years.

import type { NumericArray } from "../data/column.ts";
import { utcDate } from "../data/utc-date.ts";
import { fromWall, type TimeZone, toWall } from "../format/zone.ts";
import type { BorderUnit, Weekday } from "../spec/spec.ts";
import { AxisCells, distinct, latticeEdges, latticeOf } from "./heatmap-cells.ts";
import type { BandList } from "./mark.ts";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** In `getUTCDay` order. */
const WEEKDAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export type CalendarLayout = "weeks" | "months";

/** Which of a calendar's axes: the one its weeks or months run along, or the one days cross it on. */
export type CalendarSide = "along" | "across";

/**
 * Where a calendar places its table's rows. "weeks": along it, a cell per
 * week holding a day, from the start of its week to the next week's start
 * in the zone (so that axis is a time axis, which zooms), and across it a
 * band per day of the week, in order from `weekStart`. "months": along it
 * a band per month from the first day's to the last's, each month in
 * between too, in order, and across it a band per day of the month, 1 to
 * 31. Days without rows, and dates a month does not have, are empty.
 * Labels name Gregorian days and months, as the placement counts them, in
 * the locale's language. The mark puts the two sides on x and y.
 */
export interface Calendar {
  /** The weeks along it ("weeks"). */
  weeks: AxisCells | undefined;
  /** Each row's day, as the instant it starts ("weeks"), NaN for rows without one. */
  days: Float64Array | undefined;
  /** The bands along it ("months") and across it. */
  bands: { along: BandList | undefined; across: BandList };
  /** Each row's band index along it ("months") and across it, -1 for rows without a day. */
  rows: { along: Int32Array | undefined; across: Int32Array };
  /** The first and last day of the rows, as wall-clock midnights; first > last without rows. */
  first: number;
  last: number;
  /**
   * The week holding a day ("weeks"): the day it starts, and the instants
   * it starts and ends.
   */
  week: ((day: number) => { start: number; from: number; to: number }) | undefined;
}

/** Places the days of `column`, a time field, in `zone` (see `Calendar`). */
export function placeCalendar(
  column: NumericArray,
  layout: CalendarLayout,
  weekStart: Weekday,
  zone: TimeZone,
  locale: string | undefined,
): Calendar {
  // Rows sharing an instant share its wall-clock day in the zone.
  const [values, instant] = distinct(column, false);
  const days = values.map((t) => Math.floor(toWall(zone, t) / DAY) * DAY);
  const format = (options: Intl.DateTimeFormatOptions, wall: number) =>
    new Intl.DateTimeFormat(locale, { ...options, calendar: "gregory", timeZone: "UTC" }).format(
      wall,
    );
  const byRow = (of: (day: number) => number) => {
    const per = Int32Array.from(days, of);
    return instant.map((id) => (id < 0 ? -1 : per[id]!));
  };
  let [first, last] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const day of days) [first, last] = [Math.min(first, day), Math.max(last, day)];

  if (layout === "months") {
    const [from, to] = [monthOf(first), monthOf(last)];
    const keys: string[] = [];
    const labels: string[] = [];
    for (let m = from; m <= to; m++) {
      keys.push(`month:${m}`);
      labels.push(format({ year: "numeric", month: "short" }, monthStart(m)));
    }
    const dayKeys = Array.from({ length: 31 }, (_, d) => `day:${d + 1}`);
    const dayLabels = Array.from({ length: 31 }, (_, d) =>
      format({ day: "numeric" }, Date.UTC(2000, 0, d + 1)),
    );
    return {
      weeks: undefined,
      days: undefined,
      bands: { along: { keys, labels }, across: { keys: dayKeys, labels: dayLabels } },
      rows: {
        along: byRow((day) => monthOf(day) - from),
        across: byRow((day) => new Date(day).getUTCDate() - 1),
      },
      first,
      last,
      week: undefined,
    };
  }

  // Weeks: each day's place in its week, and the week's start, as wall-clock midnights.
  const start = WEEKDAYS.indexOf(weekStart);
  const weekday = (day: number) => (new Date(day).getUTCDay() - start + 7) % 7;
  const starts = [...new Set(days.map((day) => day - weekday(day) * DAY))].sort((a, b) => a - b);
  const index = new Map(starts.map((wall, i) => [wall, i]));
  const order = Array.from({ length: 7 }, (_, i) => (start + i) % 7);
  const weekdays: BandList = {
    keys: order.map((d) => `weekday:${WEEKDAYS[d]}`),
    // 2023-01-01 was a Sunday.
    labels: order.map((d) => format({ weekday: "short" }, Date.UTC(2023, 0, 1 + d))),
  };
  // Weeks start and end at the zone's midnights, which a clock change moves:
  // they are a lattice only when every one of them lasts seven days.
  const lower = Float64Array.from(starts, (wall) => fromWall(zone, wall));
  const upper = Float64Array.from(starts, (wall) => fromWall(zone, wall + WEEK));
  const even = lower.every((t, i) => upper[i]! - t === WEEK);
  const centers = lower.map((t) => t + WEEK / 2);
  const lattice = even && lower.length > 0 ? latticeOf(centers, WEEK, true) : undefined;
  const [from, to] = lattice ? latticeEdges(lattice, lower.length) : [lower, upper];
  const cells = byRow((day) => index.get(day - weekday(day) * DAY)!);
  const instants = Float64Array.from(days, (day) => fromWall(zone, day));
  const starting = new Float64Array(instant.length);
  for (let row = 0; row < starting.length; row++)
    starting[row] = instant[row]! < 0 ? Number.NaN : instants[instant[row]!]!;
  return {
    weeks: new AxisCells(lower, from, to, cells, lattice),
    days: starting,
    bands: { along: undefined, across: weekdays },
    rows: { along: undefined, across: byRow(weekday) },
    first,
    last,
    week(day) {
      const start = day - weekday(day) * DAY;
      return { start, from: fromWall(zone, start), to: fromWall(zone, start + WEEK) };
    },
  };
}

/** A day's month, counted from year 0, so consecutive months differ by one. */
function monthOf(day: number): number {
  const date = new Date(day);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/** The first day of a month, counted as `monthOf` counts it. */
function monthStart(month: number): number {
  const year = Math.floor(month / 12);
  return utcDate(year, month - year * 12, 1);
}

/** Months in each unit a calendar's borders stand between. */
export const UNIT_MONTHS = { month: 1, quarter: 3, year: 12 };

/**
 * Draws the lines between days of different units whose cells stand side by
 * side, among those from the calendar's first day to its last. Weeks are
 * read where a unit starts in or beside `shown`, the instants in view;
 * months are all read. `along` and `across` hold, for each band of those
 * axes in order, which of the calendar's own it is, NaN for others: axes
 * and panels leave some out and add some. `line` draws from one place along
 * and across the calendar to another, as the axes' scales map them.
 */
export function calendarBorders(
  { first, last, week }: Calendar,
  unit: BorderUnit,
  shown: readonly [number, number],
  along: readonly number[],
  across: readonly number[],
  line: (along0: number, along1: number, across0: number, across1: number) => void,
): void {
  const months = UNIT_MONTHS[unit];
  const unitOf = (day: number) => Math.floor(monthOf(day) / months);
  // False of the NaN days of bands not the calendar's.
  const differ = (a: number, b: number) =>
    Math.min(a, b) >= first && Math.max(a, b) <= last && unitOf(a) !== unitOf(b);
  /** Lines, at `at`, the first `length` days from `a` and from `b`, columns side by side. */
  const between = (a: number, b: number, at: number, length = 7) => {
    let from = 0;
    for (let place = 0; place <= across.length; place++) {
      const day = across[place]!;
      if (day < length && differ(a + day * DAY, b + day * DAY)) continue;
      if (place > from) line(at, at, from - 0.5, place - 0.5);
      from = place + 1;
    }
  };
  if (!week) {
    const month = monthOf(first);
    for (let place = 1; place < along.length; place++) {
      const [a, b] = [month + along[place - 1]!, month + along[place]!];
      const [from, to] = [monthStart(a), monthStart(b)];
      const length = Math.min(monthStart(a + 1) - from, monthStart(b + 1) - to) / DAY;
      between(from, to, place - 0.5, length);
    }
    return;
  }
  // A unit's lines are in the weeks of its first day and of the day a week later.
  const from = Math.max(first, Math.min(...shown) - 2 * WEEK);
  const until = unitOf(Math.min(last, Math.max(...shown) + WEEK));
  for (let i = unitOf(from); i <= until; i++) {
    const { start, from, to } = week(monthStart(i * months));
    between(start - WEEK, start, from);
    between(start, start + WEEK, to);
    for (let place = 1; place < across.length; place++)
      if (differ(start + across[place - 1]! * DAY, start + across[place]! * DAY))
        line(from, to, place - 0.5, place - 0.5);
  }
}
