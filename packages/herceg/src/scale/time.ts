import { utcDate } from "../data/utc-date.ts";
import { fromWall, type TimeZone, toWall, zoneOffset } from "../format/zone.ts";
import type { Weekday } from "../spec/spec.ts";
import { LinearScale, type PositionScale } from "./scale.ts";
import { tickStep } from "./ticks.ts";

export type TimeUnit =
  | "millisecond"
  | "second"
  | "minute"
  | "hour"
  | "day"
  | "week"
  | "month"
  | "quarter"
  | "year";

export interface TimeInterval {
  unit: TimeUnit;
  step: number;
  /** Approximate length in milliseconds, used to choose an interval. */
  duration: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/** Days of the week in `getUTCDay` order. */
export const WEEKDAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** The days of the week as messages list them. */
export const WEEKDAY_NAMES = '"mon", "tue", "wed", "thu", "fri", "sat", or "sun"';

/**
 * The wall time steps of weeks starting on `weekStart` count from: its
 * first midnight from 1970-01-01, a Thursday, on (1970-01-05 for "mon").
 */
export function weekOrigin(weekStart: Weekday): number {
  return ((WEEKDAYS.indexOf(weekStart) + 3) % 7) * DAY;
}

const UNIT_MS: Record<TimeUnit, number> = {
  millisecond: 1,
  second: SECOND,
  minute: MINUTE,
  hour: HOUR,
  day: DAY,
  week: WEEK,
  month: MONTH,
  quarter: 3 * MONTH,
  year: YEAR,
};

// Steps of months here divide the year: floorWall starts them again each
// January, and addWall steps on from the first, so a step that did not
// divide the year would drift as a view pans. Steps people choose
// (`every: "5 months"`, quarters) go through the guide compiler, which
// starts them again each year.
const LADDER: [TimeUnit, number][] = [
  ["second", 1],
  ["second", 2],
  ["second", 5],
  ["second", 10],
  ["second", 15],
  ["second", 30],
  ["minute", 1],
  ["minute", 2],
  ["minute", 5],
  ["minute", 10],
  ["minute", 15],
  ["minute", 30],
  ["hour", 1],
  ["hour", 2],
  ["hour", 3],
  ["hour", 6],
  ["hour", 12],
  ["day", 1],
  ["day", 2],
  ["week", 1],
  ["month", 1],
  ["month", 3],
  ["month", 6],
  ["year", 1],
];

const INTERVALS: TimeInterval[] = LADDER.map(([unit, step]) => ({
  unit,
  step,
  duration: UNIT_MS[unit] * step,
}));

/**
 * The calendar interval that gives about `count` ticks across `span` ms;
 * with a unit `finest` (`TicksSpec.finest`), one on its boundaries: none
 * finer, and of weeks, which months and years do not start on, 1, 2, 5,
 * 10, ... of them.
 */
export function chooseInterval(span: number, count: number, finest?: TimeUnit): TimeInterval {
  const target = span / Math.max(1, count);
  if (finest === "week") {
    const step = Math.max(1, tickStep(0, span / WEEK, count));
    return { unit: "week", step, duration: step * WEEK };
  }
  const floor = finest ? UNIT_MS[finest] : 0;
  if (target < SECOND && floor < SECOND) {
    const step = Math.max(1, tickStep(0, span, count));
    return { unit: "millisecond", step, duration: step };
  }
  for (let i = 0; i < INTERVALS.length - 1; i++) {
    const interval = INTERVALS[i]!;
    if (
      interval.duration >= floor &&
      target < Math.sqrt(interval.duration * INTERVALS[i + 1]!.duration)
    )
      return interval;
  }
  // Multi-year spans: 1, 2, 5, 10, 20, ... years.
  const step = Math.max(1, tickStep(0, span / YEAR, count));
  return { unit: "year", step, duration: step * YEAR };
}

/** Floors a wall time to the start of its interval, weeks starting on `weekStart`. */
function floorWall(wall: number, interval: TimeInterval, weekStart: Weekday): number {
  if (interval.unit === "quarter")
    interval = { ...interval, unit: "month", step: 3 * interval.step };
  const { unit, step } = interval;
  if (unit === "millisecond" || unit === "second" || unit === "minute" || unit === "hour") {
    const size = UNIT_MS[unit] * step;
    // Hours step within the day so 3-hour ticks land on 0, 3, 6, ...
    if (unit === "hour") {
      const day = Math.floor(wall / DAY) * DAY;
      return day + Math.floor((wall - day) / size) * size;
    }
    return Math.floor(wall / size) * size;
  }
  if (unit === "week") {
    // Steps of weeks count from one week start, so they stay where they
    // are as a view pans.
    const origin = weekOrigin(weekStart);
    const size = step * WEEK;
    return origin + Math.floor((wall - origin) / size) * size;
  }
  // Calendar floors before Date's first day use its first representable midnight.
  if (wall < -8.64e15) return -8.64e15;
  const date = new Date(Math.min(wall, 8.64e15));
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  let floor: number;
  if (unit === "day") {
    const dayOfMonth = date.getUTCDate();
    floor = utcDate(year, month, dayOfMonth - ((dayOfMonth - 1) % step));
  } else if (unit === "month") floor = utcDate(year, month - (month % step), 1);
  else floor = utcDate(year - (year % step), 0, 1);
  return Number.isNaN(floor) ? -8.64e15 : floor;
}

function addWall(wall: number, interval: TimeInterval): number {
  if (interval.unit === "quarter")
    interval = { ...interval, unit: "month", step: 3 * interval.step };
  const { unit, step } = interval;
  const date = new Date(wall);
  let next: number;
  switch (unit) {
    case "day": {
      // Day steps start again each month, as floorWall and explicit
      // `every: "N days"` do: a short final step reaches the next first.
      const month = utcDate(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
      return Math.min(wall + step * DAY, Number.isNaN(month) ? Infinity : month);
    }
    case "week":
      return wall + 7 * step * DAY;
    case "month":
      next = utcDate(date.getUTCFullYear(), date.getUTCMonth() + step, 1);
      break;
    case "year":
      next = utcDate(date.getUTCFullYear() + step, 0, 1);
      break;
    default:
      return wall + UNIT_MS[unit] * step;
  }
  return Number.isNaN(next) ? Infinity : next;
}

const SUB_DAY: readonly TimeUnit[] = ["millisecond", "second", "minute", "hour"];
/** Length of the unit that contains each sub-day unit, for step alignment. */
const PARENT_MS: Partial<Record<TimeUnit, number>> = {
  millisecond: SECOND,
  second: MINUTE,
  minute: HOUR,
  hour: DAY,
};

/**
 * Ticks at calendar boundaries of `interval` in `zone`, within [start, stop];
 * weeks start on `weekStart`.
 */
export function timeTicks(
  start: number,
  stop: number,
  interval: TimeInterval,
  zone: TimeZone,
  weekStart: Weekday = "mon",
): number[] {
  const lo = Math.min(start, stop);
  const hi = Math.max(start, stop);
  if (!(Number.isFinite(lo) && Number.isFinite(hi))) return [];
  return SUB_DAY.includes(interval.unit)
    ? subDayTicks(lo, hi, interval, zone)
    : calendarTicks(lo, hi, interval, zone, weekStart);
}

/** `a` modulo `b`, from 0 up to `b`. */
const mod = (a: number, b: number) => ((a % b) + b) % b;

/**
 * Seconds, minutes, and hours last the same in every zone, so these ticks
 * go through absolute time and keep the instants whose wall time is a
 * multiple of the step within its parent unit. Across a DST change this
 * skips wall times that do not exist and keeps both occurrences of repeated
 * ones, and ticks never go backward. Where the step divides its parent (every
 * interval axes choose), each tick is the last plus the interval while the
 * zone's offset stays the same; elsewhere, and across an offset change, the
 * instants are walked one unit at a time.
 */
function subDayTicks(lo: number, hi: number, interval: TimeInterval, zone: TimeZone): number[] {
  const unit = UNIT_MS[interval.unit];
  const parent = PARENT_MS[interval.unit]!;
  const size = unit * interval.step;
  const offset = (t: number) => zoneOffset(zone, t);
  /** The first instant from `t` on, at t's offset, whose wall time is a multiple of `by`. */
  const ceil = (t: number, by: number) => Math.ceil((t + offset(t)) / by) * by - offset(t);
  let guard = 0;
  // The first instant from `t` on whose wall time is a tick's, walked from
  // `t` in absolute time: seeding from a wall time could name the earlier
  // instant of a repeated hour, before `lo`.
  const walk = (t: number) => {
    for (t = ceil(t, unit); guard < 100_000; guard++) {
      const wall = t + offset(t);
      // An offset change by a fraction of the unit: on to the wall grid.
      if (mod(wall, unit)) t = ceil(t, unit);
      else if (Math.round(mod(wall, parent) / unit) % interval.step === 0) return t;
      else t += unit;
    }
    return Number.POSITIVE_INFINITY;
  };
  // Where the step divides its parent, the first tick is the first
  // multiple of the step at lo's offset, while that offset holds.
  const even = parent % size === 0;
  const first = ceil(lo, size);
  const ticks: number[] = [];
  let t = even && offset(first) === offset(lo) ? first : walk(lo);
  // The guard bounds the ticks as well as the walk, as the walk alone did.
  for (; t <= hi && guard < 100_000; guard++) {
    ticks.push(t);
    const next = t + size;
    t = even && offset(next) === offset(t) ? next : walk(t + unit);
  }
  return ticks;
}

/** Days, weeks, months, and years: step through wall-clock calendar dates. */
function calendarTicks(
  lo: number,
  hi: number,
  interval: TimeInterval,
  zone: TimeZone,
  weekStart: Weekday,
): number[] {
  const ticks: number[] = [];
  const first = floorWall(toWall(zone, lo), interval, weekStart);
  for (
    let wall = first, i = 0;
    Number.isFinite(wall) && i < 10_000;
    wall = addWall(wall, interval), i++
  ) {
    const t = fromWall(zone, wall);
    if (t > hi) break;
    if (t >= lo && !(t <= (ticks[ticks.length - 1] ?? -Infinity))) ticks.push(t);
  }
  return ticks;
}

/** The calendar field a tick stands for when it is not its own instant's. */
export type TickContext = "day" | "month" | "year";

/** A scale of epoch milliseconds with calendar ticks in a time zone. */
export interface CalendarScale extends PositionScale {
  readonly type: "time";
  readonly zone: TimeZone;
  /** The calendar interval of `ticks(count)`. */
  interval(count: number): TimeInterval;
  /**
   * For each of the ticks `ticks(count)` returned, the calendar field it
   * labels when that is coarser than its own instant's: a tick moved out of
   * an axis break to the session it opens stands for the day (or month, or
   * year) that begins in the break.
   */
  tickContexts?(ticks: readonly number[]): readonly (TickContext | undefined)[] | undefined;
  /**
   * The interval ticks `ticks(count)` returned were planned at, where it is
   * not `interval(count)` for every count asked: an axis with breaks thins
   * ticks by the count and coarsens where breaks crowd them.
   */
  intervalOf?(ticks: readonly number[]): TimeInterval | undefined;
}

/** A linear scale over epoch milliseconds with calendar-aware ticks. */
export class TimeScale extends LinearScale implements CalendarScale {
  override readonly type = "time" as const;

  readonly zone: TimeZone;
  /** The finest unit its ticks take (`TicksSpec.finest`). */
  readonly #finest: TimeUnit | undefined;
  /** The day its weeks start on. */
  readonly #weekStart: Weekday;

  constructor(
    domain: readonly [number, number],
    range: readonly [number, number],
    zone: TimeZone = "local",
    finest?: TimeUnit,
    weekStart: Weekday = "mon",
  ) {
    super(domain, range);
    this.zone = zone;
    this.#finest = finest;
    this.#weekStart = weekStart;
  }

  interval(count: number): TimeInterval {
    return chooseInterval(Math.abs(this.domain[1] - this.domain[0]), count, this.#finest);
  }

  override ticks(count: number): number[] {
    const [a, b] = this.domain;
    // One instant (a lone one) ticks itself, between whole milliseconds too,
    // unless a finest unit says which instants are ticks.
    if (a === b && !this.#finest) return [a];
    return timeTicks(a, b, this.interval(count), this.zone, this.#weekStart);
  }
}

/**
 * Extends a time domain to boundaries of the tick interval for `span`
 * milliseconds (by default the domain's; on an axis with breaks, the time it
 * shows), no finer than `finest`, weeks starting on `weekStart`. A domain of a millisecond or less is one
 * instant, padded for what a mark draws there (a lone bar's width): it is
 * kept, since rounding it to whole milliseconds would tick the instants
 * either side.
 */
export function niceTimeDomain(
  start: number,
  stop: number,
  count: number,
  zone: TimeZone,
  span = stop - start,
  finest?: TimeUnit,
  weekStart: Weekday = "mon",
): [number, number] {
  if (!(stop - start > 1)) return [start, stop];
  const interval = chooseInterval(span, count, finest);
  const lo = fromWall(zone, floorWall(toWall(zone, start), interval, weekStart));
  let hiWall = floorWall(toWall(zone, stop), interval, weekStart);
  if (fromWall(zone, hiWall) < stop) hiWall = addWall(hiWall, interval);
  let hi = Number.isFinite(hiWall) ? fromWall(zone, hiWall) : 8.64e15;
  // In a repeated hour (DST ending), a wall time names its earlier instant,
  // so a wall boundary may still fall before `stop`. Intervals shorter than
  // a day are fixed lengths of time: step in absolute time instead.
  const size = UNIT_MS[interval.unit] * interval.step;
  if (hi < stop && size < DAY) hi += Math.ceil((stop - hi) / size) * size;
  return [Math.max(-8.64e15, Math.min(lo, start)), Math.min(8.64e15, Math.max(hi, stop))];
}

/**
 * Bin edges on calendar boundaries in `zone` (weeks starting on
 * `weekStart`), about `count` bins covering [min, max]: the domain made nice
 * to an interval, and every boundary of that interval across it.
 */
export function calendarEdges(
  min: number,
  max: number,
  count: number,
  zone: TimeZone,
  weekStart: Weekday,
): number[] {
  const [lo, hi] = niceTimeDomain(min, max, count, zone, undefined, undefined, weekStart);
  const edges = timeTicks(lo, hi, chooseInterval(max - min, count), zone, weekStart);
  if (edges[0] !== lo) edges.unshift(lo);
  if (edges[edges.length - 1] !== hi) edges.push(hi);
  return edges;
}

/** The latest boundary of `interval` in `zone` at or before `t`, weeks starting on `weekStart`. */
export function floorTime(
  t: number,
  interval: TimeInterval,
  zone: TimeZone,
  weekStart: Weekday = "mon",
): number {
  return fromWall(zone, floorWall(toWall(zone, t), interval, weekStart));
}

export const TIME_UNIT_MS = UNIT_MS;
