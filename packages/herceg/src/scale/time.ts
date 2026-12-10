import { fromWall, type TimeZone, toWall, zoneOffset } from "../format/zone.ts";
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

/** A Monday, 1970-01-05, which steps of weeks count from. */
const MONDAY = 4 * DAY;

const UNIT_MS: Record<TimeUnit, number> = {
  millisecond: 1,
  second: SECOND,
  minute: MINUTE,
  hour: HOUR,
  day: DAY,
  week: WEEK,
  month: MONTH,
  year: YEAR,
};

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

/** Floors a wall time to the start of its interval. */
function floorWall(wall: number, interval: TimeInterval): number {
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
  const date = new Date(wall);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  if (unit === "day") {
    const dayOfMonth = date.getUTCDate();
    return Date.UTC(year, month, dayOfMonth - ((dayOfMonth - 1) % step));
  }
  if (unit === "week") {
    // Weeks start on Monday, and steps of them count from one, so they stay
    // where they are as a view pans.
    const monday = Date.UTC(year, month, date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const size = step * WEEK;
    return MONDAY + Math.floor((monday - MONDAY) / size) * size;
  }
  if (unit === "month") return Date.UTC(year, month - (month % step), 1);
  return Date.UTC(year - (year % step), 0, 1);
}

function addWall(wall: number, interval: TimeInterval, times: number): number {
  const { unit, step } = interval;
  const date = new Date(wall);
  switch (unit) {
    case "day":
    case "week": {
      const days = (unit === "week" ? 7 : 1) * step * times;
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days);
    }
    case "month":
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + step * times, 1);
    case "year":
      return Date.UTC(date.getUTCFullYear() + step * times, 0, 1);
    default:
      return wall + UNIT_MS[unit] * step * times;
  }
}

const SUB_DAY: readonly TimeUnit[] = ["millisecond", "second", "minute", "hour"];
/** Length of the unit that contains each sub-day unit, for step alignment. */
const PARENT_MS: Partial<Record<TimeUnit, number>> = {
  millisecond: SECOND,
  second: MINUTE,
  minute: HOUR,
  hour: DAY,
};

/** Ticks at calendar boundaries of `interval` in `zone`, within [start, stop]. */
export function timeTicks(
  start: number,
  stop: number,
  interval: TimeInterval,
  zone: TimeZone,
): number[] {
  const lo = Math.min(start, stop);
  const hi = Math.max(start, stop);
  if (!(Number.isFinite(lo) && Number.isFinite(hi))) return [];
  return SUB_DAY.includes(interval.unit)
    ? subDayTicks(lo, hi, interval, zone)
    : calendarTicks(lo, hi, interval, zone);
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
function calendarTicks(lo: number, hi: number, interval: TimeInterval, zone: TimeZone): number[] {
  const ticks: number[] = [];
  const first = floorWall(toWall(zone, lo), interval);
  for (let i = 0; i < 10_000; i++) {
    const t = fromWall(zone, addWall(first, interval, i));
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

  constructor(
    domain: readonly [number, number],
    range: readonly [number, number],
    zone: TimeZone = "local",
    finest?: TimeUnit,
  ) {
    super(domain, range);
    this.zone = zone;
    this.#finest = finest;
  }

  interval(count: number): TimeInterval {
    return chooseInterval(Math.abs(this.domain[1] - this.domain[0]), count, this.#finest);
  }

  override ticks(count: number): number[] {
    const [a, b] = this.domain;
    // One instant (a lone one) ticks itself, between whole milliseconds too,
    // unless a finest unit says which instants are ticks.
    if (a === b && !this.#finest) return [a];
    return timeTicks(a, b, this.interval(count), this.zone);
  }
}

/**
 * Extends a time domain to boundaries of the tick interval for `span`
 * milliseconds (by default the domain's; on an axis with breaks, the time it
 * shows), no finer than `finest`. A domain of a millisecond or less is one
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
): [number, number] {
  if (!(stop - start > 1)) return [start, stop];
  const interval = chooseInterval(span, count, finest);
  const lo = fromWall(zone, floorWall(toWall(zone, start), interval));
  let hiWall = floorWall(toWall(zone, stop), interval);
  if (fromWall(zone, hiWall) < stop) hiWall = addWall(hiWall, interval, 1);
  let hi = fromWall(zone, hiWall);
  // In a repeated hour (DST ending), a wall time names its earlier instant,
  // so a wall boundary may still fall before `stop`. Intervals shorter than
  // a day are fixed lengths of time: step in absolute time instead.
  const size = UNIT_MS[interval.unit] * interval.step;
  if (hi < stop && size < DAY) hi += Math.ceil((stop - hi) / size) * size;
  return [lo, Math.max(hi, stop)];
}

/** The latest boundary of `interval` in `zone` at or before `t`. */
export function floorTime(t: number, interval: TimeInterval, zone: TimeZone): number {
  return fromWall(zone, floorWall(toWall(zone, t), interval));
}

export const TIME_UNIT_MS = UNIT_MS;
