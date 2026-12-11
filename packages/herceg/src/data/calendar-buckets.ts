// Calendar buckets: the instants whose reading on a zone's clock truncates
// to one year, quarter, month, week, day, hour, or minute, as SQL truncates
// a local time. Remote grid queries group times by them (grid/query.ts),
// sources compute them (grid/memory.ts), and the `bucket` expression names
// one in a selection's condition (data/expression.ts).
//
// A bucket's key is the first instant at which the clock reads the bucket's
// first reading or later. New York's 01:00 hour on the day clocks go back
// is one bucket, keyed at 01:00 EDT and holding both 01:00s; the hour they
// skip in spring has no bucket; a day whose midnight is skipped starts at
// the instant after the jump. Offsets are Intl's, as the chart's are, so
// keys agree with the chart's ticks for days and longer, and for hours and
// minutes away from a change of offset.

import { intlOffset } from "./zone-offset.ts";

/** The calendar units times group by. */
export type CalendarUnit = "year" | "quarter" | "month" | "week" | "day" | "hour" | "minute";

export const CALENDAR_UNITS: readonly CalendarUnit[] = [
  "year",
  "quarter",
  "month",
  "week",
  "day",
  "hour",
  "minute",
];

/** A day of the week, by its first three letters in English. */
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

/** Week days in Date's order, as scale/time.ts counts them. */
export const WEEK_DAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * Whether `zone` names a clock every runtime and server reads alike: "UTC"
 * or an IANA zone Intl knows. Not "local", the runtime's own, nor a fixed
 * offset such as "+05:00", which PostgreSQL reads as five hours west.
 */
export function isCalendarZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone === "local" || /^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The buckets of one unit on one zone's clock. */
export interface CalendarBuckets {
  /**
   * The key of the bucket holding the instant `t`: NaN where `t` is missing
   * or past the ends of dates, or its bucket's key is.
   */
  key(t: number): number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** Dates end this many milliseconds from 1970 either way. */
const LAST_INSTANT = 8.64e15;

/**
 * The buckets of `unit` in `zone` ("UTC" or an IANA zone Intl knows), weeks
 * starting on `weekStart`. Each remembers its last bucket, so rows in time
 * order cost one reading each.
 */
export function calendarBuckets(
  unit: CalendarUnit,
  zone: string,
  weekStart: Weekday = "mon",
): CalendarBuckets {
  // Weeks count from the first `weekStart` on or after 1970-01-01, a Thursday.
  const origin = ((WEEK_DAYS.indexOf(weekStart) + 3) % 7) * DAY;
  const offsetAt = offsetsOf(zone);
  // The last bucket: readings from `from` up to `to` truncate to it.
  let from = Number.NaN;
  let to = Number.NaN;
  let last = Number.NaN;
  const key = (t: number): number => {
    if (!(Math.abs(t) <= LAST_INSTANT)) return Number.NaN;
    try {
      const wall = t + offsetAt(t);
      if (!(wall >= from && wall < to)) {
        from = truncate(wall, unit, origin);
        to = following(from, unit);
        last = firstAt(offsetAt, from);
        if (!(Math.abs(last) <= LAST_INSTANT)) last = Number.NaN;
      }
      return last;
    } catch {
      // A reading or key past the ends of dates, which Intl cannot place.
      from = to = last = Number.NaN;
      return Number.NaN;
    }
  };
  return { key };
}

/** Each zone's spans of steady offset, shared by its buckets of every unit. */
const zoneSpans = new Map<string, Spans>();
/** Spans kept per zone: rows over years of a zone without changes need ~6 a year. */
const MOST_SPANS = 4096;
/** Days a new span reaches either way from the instant asked about. */
const REACH = 32;

/** Sorted, disjoint spans of whole seconds: `offset[i]` holds over [from[i], to[i]). */
interface Spans {
  from: number[];
  to: number[];
  offset: number[];
}

/**
 * The zone's offset at an instant, read from Intl once per span of steady
 * offset, found by reading a day apart and then the second it changes, so
 * rows in any order over years read Intl a few dozen times per change, not
 * once per row. Assumes, as fromWall does, offsets change at most once in
 * two days.
 */
function offsetsOf(zone: string): (t: number) => number {
  if (zone === "UTC") return () => 0;
  let spans = zoneSpans.get(zone);
  if (!spans) {
    spans = { from: [], to: [], offset: [] };
    zoneSpans.set(zone, spans);
  }
  const { from, to, offset } = spans;
  // Within a day of the first date, a zone behind UTC reads a date Date
  // cannot hold; offsets hold for centuries there, so read two days in.
  const read = (second: number) => {
    const offset = intlOffset(zone, second);
    return Number.isNaN(offset) ? intlOffset(zone, second + 2 * DAY) : offset;
  };
  return (t) => {
    // The last span starting at or before t.
    let lo = 0;
    let hi = from.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (from[mid]! <= t) lo = mid + 1;
      else hi = mid;
    }
    const i = lo - 1;
    if (i >= 0 && t < to[i]!) return offset[i]!;
    if (!(Math.abs(t) <= LAST_INSTANT)) throw new RangeError("past the ends of dates");
    if (from.length >= MOST_SPANS) {
      from.length = to.length = offset.length = 0;
      return read(Math.floor(t / 1000) * 1000);
    }
    const second = Math.floor(t / 1000) * 1000;
    const steady = read(second);
    const start = reach(read, steady, second, i >= 0 ? to[i]! : -LAST_INSTANT);
    const end = reach(
      read,
      steady,
      second,
      i + 1 < from.length ? from[i + 1]! - 1000 : LAST_INSTANT,
    );
    from.splice(i + 1, 0, start);
    to.splice(i + 1, 0, end + 1000);
    offset.splice(i + 1, 0, steady);
    return steady;
  };
}

/**
 * The farthest whole second from `at` toward `limit` up to which the offset
 * stays `steady`: a day at a time, then halving to the second it changes.
 */
function reach(
  read: (second: number) => number,
  steady: number,
  at: number,
  limit: number,
): number {
  let inside = at;
  for (let days = 0; days < REACH && inside !== limit; days++) {
    const next = limit > inside ? Math.min(inside + DAY, limit) : Math.max(inside - DAY, limit);
    if (read(next) !== steady) {
      let outside = next;
      while (Math.abs(outside - inside) > 1000) {
        const mid = inside + Math.trunc((outside - inside) / 2000) * 1000;
        if (read(mid) === steady) inside = mid;
        else outside = mid;
      }
      return inside;
    }
    inside = next;
  }
  return inside;
}

/**
 * The first instant at which the zone's clock reads `wall` or later: the
 * earlier of the instants reading it, at the offsets a day either side;
 * where the clock skips it, the instant it jumps over it. Assumes, as
 * fromWall does, offsets change at most once in two days.
 */
function firstAt(offsetAt: (t: number) => number, wall: number): number {
  // Near the ends of dates, the offsets a day either side are read at the
  // end; an instant past the end reads nothing.
  const end = (t: number) => Math.min(Math.max(t, -LAST_INSTANT), LAST_INSTANT);
  const reading = (t: number) => (Math.abs(t) <= LAST_INSTANT ? t + offsetAt(t) : Number.NaN);
  const early = wall - offsetAt(end(wall - DAY));
  const late = wall - offsetAt(end(wall + DAY));
  const earlyReading = reading(early);
  const lateReading = reading(late);
  if (earlyReading === wall && lateReading === wall) return Math.min(early, late);
  if (earlyReading === wall) return early;
  if (lateReading === wall) return late;
  // Skipped: the clock reads less than `wall` at `late` and more at `early`,
  // jumping over it between them. Offsets change on whole seconds.
  if (!(lateReading < wall && earlyReading > wall)) return Number.NaN;
  let before = late;
  let after = early;
  while (after - before > 1000) {
    const mid = before + Math.floor((after - before) / 2000) * 1000;
    if (mid + offsetAt(mid) >= wall) after = mid;
    else before = mid;
  }
  return after;
}

/** The first reading of the unit holding the reading `wall`. */
function truncate(wall: number, unit: CalendarUnit, origin: number): number {
  if (unit === "minute") return Math.floor(wall / MINUTE) * MINUTE;
  if (unit === "hour") return Math.floor(wall / HOUR) * HOUR;
  if (unit === "day") return Math.floor(wall / DAY) * DAY;
  if (unit === "week") return origin + Math.floor((wall - origin) / WEEK) * WEEK;
  // A reading past the ends of dates (by a zone's offset) is in the month
  // the end is in: they fall mid-month.
  const at = new Date(Math.min(Math.max(wall, -LAST_INSTANT), LAST_INSTANT));
  const month = at.getUTCMonth();
  const first = unit === "month" ? month : unit === "quarter" ? month - (month % 3) : 0;
  return date(at.getUTCFullYear(), first);
}

/** The first reading of the unit after the one starting at `wall`. */
function following(wall: number, unit: CalendarUnit): number {
  if (unit === "minute") return wall + MINUTE;
  if (unit === "hour") return wall + HOUR;
  if (unit === "day") return wall + DAY;
  if (unit === "week") return wall + WEEK;
  const at = new Date(wall);
  const months = unit === "year" ? 12 : unit === "quarter" ? 3 : 1;
  return date(at.getUTCFullYear(), at.getUTCMonth() + months);
}

/** A month's first wall time: setUTCFullYear keeps years 0 to 99, which Date.UTC moves to 1900. */
function date(year: number, month: number): number {
  return new Date(0).setUTCFullYear(year, month, 1);
}
