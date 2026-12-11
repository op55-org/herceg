// Ticks and labels of axes whose settings ask for more than a count and
// Intl options: ticks every so often, at given values, or from a function,
// and labels written by a pattern or a function. Planned with the axis,
// never on pointer movement.

import type { Formatter } from "../format/format.ts";
import { fiscalOf, formatWriter, formOf } from "../format/patterns.ts";
import { type UnitFormat, unitWriter } from "../format/units.ts";
import type { AxisBreaks, AxisContext, AxisType, TickPlan } from "../model/axis.ts";
import type { GuideKit } from "../model/guides.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { CalendarScale, TimeInterval, TimeUnit } from "../scale/time.ts";
import type { Weekday } from "../spec/spec.ts";
import type { Format, Ticks } from "./options.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A unit's length in milliseconds; a month's and a year's only roughly. */
const UNIT_MS: Record<TimeUnit, number> = {
  millisecond: 1,
  second: SECOND,
  minute: MINUTE,
  hour: HOUR,
  day: DAY,
  week: 7 * DAY,
  month: 30 * DAY,
  quarter: 90 * DAY,
  year: 365 * DAY,
};

/** Where an axis' settings are, for messages: its ticks' and format's paths. */
export interface SettingPaths {
  ticks: string;
  format: string;
}

/** Plans the ticks and labels of `ticker` for about `count` ticks. */
export type Planner = (ticker: PositionScale, count: number) => TickPlan;

/** Ticks closer than this many pixels are thinned to every n-th. */
const DENSEST = 2;
/** The most values a list or a function may give. */
const MOST_VALUES = 10_000;

/** What an axis' labels do beyond their format: show repeats, and write the first whole (`TickLabelsSpec`). */
export interface LabelPolicy {
  duplicates?: "hide" | "show" | undefined;
  context?: boolean | undefined;
}

/**
 * How an axis of `scale` with `ticks` and `format` plans its ticks; labels
 * repeating the one before them are left blank, their ticks kept, unless
 * `policy.duplicates` is "show"; and without a format, a time axis' first
 * label is written whole unless `policy.context` is false. Automatic
 * ticks no finer than `finest` quarters are written as quarters.
 */
export function tickPlanner(
  kit: GuideKit,
  ticks: Ticks | undefined,
  format: Format | undefined,
  context: AxisContext,
  scale: string,
  paths: SettingPaths,
  policy: LabelPolicy = {},
  finest = context.finest,
): Planner {
  const generate = generator(kit, ticks, context, scale, paths.ticks);
  const write = writer(kit, format, context, scale, paths.format);
  const { duplicates = "hide" } = policy;
  const shown = (labels: string[]) => (duplicates === "show" ? labels : kit.blankRepeats(labels));
  const whole = policy.context !== false;
  return (ticker, count) => {
    const values = generate?.(ticker, count);
    if (values)
      return write
        ? { ticks: values, labels: shown(write.ticks(values)) }
        : {
            ticks: values,
            ...defaultLabels(kit, values, ticker, context, {
              shown,
              whole,
              count,
              generated: generate,
            }),
          };
    // Automatic ticks, which fit their labels (`TickPlan.auto`): formats
    // other than functions ask for fewer ticks where neighbors read alike,
    // unless duplicates are shown.
    if (write && !write.callback && duplicates === "hide")
      return { ...kit.writtenTicks(ticker, count, write.ticks), auto: true };
    // On log axes some are labelled: written alone (a function told each
    // one's place among them all), repeats judged among them.
    const plan = kit.autoTicks(ticker, count);
    const { ticks: auto, labelled } = plan;
    const labelledValues = kit.labelledOf(auto, labelled);
    const written = !write
      ? defaultLabels(kit, labelledValues, ticker, context, {
          shown,
          whole,
          count,
          trim: !!labelled,
          quarters: finest === "quarter",
        })
      : {
          labels: shown(
            write.callback
              ? kit.labelledOf(write.ticks(auto, labelled), labelled)
              : write.ticks(labelledValues),
          ),
        };
    return { ...written, ticks: auto, labels: kit.spread(plan, written.labels), auto: true };
  };
}

/** Refuses a fiscal year on ticks that do not step through time (`every`); `path` names them. */
export function stepsFiscal(ticks: Ticks | undefined, path: string): void {
  if (typeof ticks === "object" && ticks.fiscal !== undefined && !("every" in ticks))
    throw new Error(
      `${path}.fiscal: fiscal years step ticks through months and years; ${"finest" in ticks ? `drop fiscal, or replace ${"count" in ticks ? "both count and finest" : "finest"} with every` : "give every, or drop fiscal"}`,
    );
}

/** How many ticks `ticks` asks for, when it is a count. */
export function countOf(ticks: Ticks | undefined): number | undefined {
  return typeof ticks === "number" ? ticks : ticks && "count" in ticks ? ticks.count : undefined;
}

/** Whether `ticks` chooses the ticks itself (every, values, a function), not automatic ones. */
export function chosenTicks(ticks: Ticks | undefined): boolean {
  return (
    ticks !== undefined && typeof ticks !== "number" && !("count" in ticks) && !("finest" in ticks)
  );
}

/**
 * How fine `ticks` lets automatic ticks go (`TicksSpec.finest`) on an axis
 * of `type`, checked; `path` names the ticks.
 */
export function finestOf(
  ticks: Ticks | undefined,
  type: AxisType,
  path: string,
): number | TimeUnit | undefined {
  const finest = (ticks as { finest?: number | TimeUnit } | undefined)?.finest;
  if (finest === undefined) return undefined;
  const conflict = finestConflict(ticks as object, path);
  if (conflict) throw new Error(`${conflict[0]}: ${conflict[1]}`);
  checkFinest(finest, type, `${path}.finest`);
  return finest;
}

/**
 * Where and why `finest` cannot go with the rest of `ticks` (at `path`):
 * beside ticks the settings choose (every, values, a function), and with
 * the anchor that starts every's steps; undefined where it can.
 */
export function finestConflict(ticks: object, path: string): [string, string] | undefined {
  const chosen =
    typeof ticks === "function"
      ? "a function"
      : "every" in ticks
        ? "every"
        : "values" in ticks
          ? "values"
          : undefined;
  if (chosen)
    return [
      `${path}.finest`,
      `${chosen} chooses the ticks, and finest limits automatic ones; drop one of them`,
    ];
  if ("anchor" in ticks)
    return [
      `${path}.anchor`,
      // Calendar steps start at calendar boundaries, so a unit's every takes no anchor either.
      `anchor starts every's steps, and finest's ticks are its multiples from 0; drop anchor${typeof (ticks as { finest?: unknown }).finest === "string" ? "" : `, or replace ${"count" in ticks ? "both count and finest" : "finest"} with every`}`,
    ];
  return undefined;
}

/**
 * Refuses a `finest` (at `path`) that an axis of `type` (any, where it is
 * not known yet) cannot keep to: a step above 0 on number axes, a calendar
 * unit on time axes, and none on log and category axes, whose ticks follow
 * powers of ten and categories.
 */
export function checkFinest(finest: unknown, type: AxisType | undefined, path: string): void {
  if (type === "log" || type === "band")
    throw new Error(
      `${path}: ${type === "log" ? "a log axis ticks at powers of ten and their digits" : "a category axis labels the categories that fit"}; drop finest`,
    );
  const unit = typeof finest === "string" && UNITS.includes(finest as TimeUnit);
  if (!unit && !(typeof finest === "number" && finest > 0 && Number.isFinite(finest))) {
    const correction =
      type === "linear"
        ? "a positive finite step"
        : `${type === "time" ? "" : "a positive finite step, or "}one of ${UNITS.map((u) => `"${u}"`).join(", ")}`;
    throw new Error(
      `${path}: ${typeof finest === "string" ? JSON.stringify(finest) : String(finest)} is not a step above 0 or a time unit; give ${correction}`,
    );
  }
  if (type === "time" && !unit)
    throw new Error(
      `${path}: a time axis ticks on calendar boundaries; give a unit such as "day" or "month"`,
    );
  if (type === "linear" && unit)
    throw new Error(
      `${path}: ${JSON.stringify(finest)} is a unit of time, and a number axis steps by numbers; give a step such as 1`,
    );
}

/**
 * Writes values as `format` says, for ticks and for single values;
 * undefined for a format of none. A function writes the ticks `labelled`
 * says, the others blank.
 */
export function writer(
  kit: GuideKit,
  format: Format | undefined,
  context: AxisContext,
  scale: string,
  path: string,
):
  | {
      ticks: (values: number[], labelled?: readonly boolean[]) => string[];
      value: Formatter;
      callback: boolean;
    }
  | undefined {
  if (format === undefined) return undefined;
  const { type, zone, weekStart = "mon", locale } = context;
  const kind = type === "band" ? "linear" : type;
  if (typeof format === "function") {
    const base = { scale, type: kind, timeZone: zone, weekStart, locale };
    const text = (written: unknown, value: number): string => {
      if (typeof written !== "string")
        throw new TypeError(
          `${path}: the function returned ${typeof written === "object" ? "an object" : String(written)} for ${value}; return a string ("" for no label)`,
        );
      return written;
    };
    return {
      callback: true,
      // Called for labelled ticks alone, each told its place among them all.
      ticks: (values, labelled) =>
        values.map((value, index) =>
          labelled?.[index] === false
            ? ""
            : text(format(value, { ...base, kind: "tick", index, values }), value),
        ),
      value: (value) => text(format(value, { ...base, kind: "value" }), value),
    };
  }
  const form = formOf(format, path);
  if (type === "time" && form !== "time" && form !== "intl")
    throw new Error(
      `${path}.${form}: a time axis writes times; give { time: "%b %d" } or Intl date options`,
    );
  if (type !== "time" && form === "time")
    throw new Error(
      `${path}.time: a ${type} axis writes numbers; give { number: ",.2f" } or Intl number options`,
    );
  if (form === "duration" || form === "si" || form === "binary") {
    const units = unitWriter(kit, format as UnitFormat, locale, path);
    return { callback: false, ticks: units.ticks, value: units.value };
  }
  const write = formatWriter(kit, format, type === "time", zone, locale, path);
  return { callback: false, ticks: (values) => values.map(write), value: write };
}

/**
 * Labels without a format, repeats judged by `shown`: as automatic ticks
 * are labeled (`trim` for log ticks, each with the decimals it needs:
 * "0.2", "1", "1,000"; times at the interval of the `count` they were
 * planned for, the first written `whole`, with it as the others are
 * written as `lead`), the interval of generated time ticks the one they
 * step by (or the closest two are apart), and numbers given one by one as
 * single values are written.
 */
function defaultLabels(
  kit: GuideKit,
  ticks: number[],
  ticker: PositionScale,
  context: AxisContext,
  {
    shown,
    whole,
    count,
    trim = false,
    generated,
    quarters = false,
  }: {
    shown: (labels: string[]) => string[];
    whole: boolean;
    count: number;
    trim?: boolean;
    generated?: Generate | undefined;
    quarters?: boolean;
  },
): Pick<TickPlan, "labels" | "lead"> {
  const { type, zone, locale } = context;
  if (type === "time") {
    const time = ticker as CalendarScale;
    const interval =
      generated?.interval ?? (generated ? spacing(kit, ticks, ticker) : time.interval(count));
    // Ticks of quarters, and automatic ticks no finer than quarters short of years.
    if (interval.unit === "quarter" || (quarters && interval.unit === "month"))
      return quarterLabels(kit, ticks, zone, locale, shown, whole);
    const contexts = generated ? undefined : time.tickContexts?.(ticks);
    // Repeats are judged as written, before the first is written whole.
    const labels = shown(kit.timeTickLabels(ticks, interval, zone, locale, contexts));
    if (!whole) return { labels };
    return {
      labels: kit.wholeFirst(ticks, labels, interval, zone, locale, contexts),
      lead: labels.find((label) => label !== ""),
    };
  }
  if (generated && !generated.regular)
    return { labels: shown(ticks.map((value) => kit.formatNumber(value, locale))) };
  return { labels: shown(kit.numberTickLabels(ticks, locale, trim)) };
}

/**
 * Labels of quarters: "Q2", the first of a year with it ("Q1 2025"), and
 * the first label with its year too unless not `whole`. Intl names no
 * quarters, so "Q" is the same in every locale; the numbers are in the
 * locale's digits.
 */
function quarterLabels(
  kit: GuideKit,
  ticks: readonly number[],
  zone: string,
  locale: string | undefined,
  shown: (labels: string[]) => string[],
  whole: boolean,
): Pick<TickPlan, "labels" | "lead"> {
  const number = kit.numberFormatter({ useGrouping: false }, locale);
  const label = (t: number, year?: boolean) => {
    const date = new Date(kit.toWall(zone, t));
    const month = date.getUTCMonth();
    const quarter = `Q${number(Math.floor(month / 3) + 1)}`;
    return year || month === 0 ? `${quarter} ${number(date.getUTCFullYear())}` : quarter;
  };
  const labels = shown(
    ticks.map((t, i) =>
      label(
        t,
        i > 0 &&
          new Date(kit.toWall(zone, t)).getUTCFullYear() !==
            new Date(kit.toWall(zone, ticks[i - 1]!)).getUTCFullYear(),
      ),
    ),
  );
  const first = labels.findIndex((written) => written !== "");
  if (!whole || first < 0) return { labels };
  const out = labels.slice();
  out[first] = label(ticks[first]!, true);
  return { labels: out, lead: labels[first] };
}

/** The calendar interval nearest the closest two of `ticks`. */
function spacing(kit: GuideKit, ticks: readonly number[], ticker: PositionScale): TimeInterval {
  let gap = Infinity;
  for (let i = 1; i < ticks.length; i++) gap = Math.min(gap, ticks[i]! - ticks[i - 1]!);
  if (!Number.isFinite(gap)) gap = Math.abs(ticker.domain[1]! - ticker.domain[0]!) / 5;
  return kit.chooseInterval(gap, 1);
}

/** Generated ticks, with what labels them: the interval of calendar steps, and whether they step evenly. */
type Generate = ((ticker: PositionScale, count: number) => number[]) & {
  interval?: TimeInterval;
  regular?: boolean;
};

/** How ticks are generated; undefined for automatic ticks (a count, a finest, or none). */
function generator(
  kit: GuideKit,
  ticks: Ticks | undefined,
  context: AxisContext,
  scale: string,
  path: string,
): Generate | undefined {
  stepsFiscal(ticks, path);
  // Automatic ticks, as `chosenTicks` tells them apart.
  if (ticks === undefined || typeof ticks === "number" || "count" in ticks || "finest" in ticks)
    return undefined;
  const { type, zone, weekStart = "mon", locale, breaks } = context;
  const kind = type === "band" ? "linear" : type;
  if (typeof ticks === "function")
    return (ticker, count) => {
      const [lo, hi] = ascending(ticker);
      const out = ticks({
        scale,
        type: kind,
        domain: [lo, hi],
        pixels: pixelsOf(ticker),
        count,
        timeZone: zone,
        weekStart,
        locale,
      });
      if (!Array.isArray(out))
        throw new TypeError(
          `${path}: the function returned ${String(out)}; return a list of values`,
        );
      return within(values(out, type, path), ticker, breaks);
    };
  if ("values" in ticks) {
    const given = values(ticks.values, type, `${path}.values`);
    return (ticker) => within(given, ticker, breaks);
  }
  const { every, anchor } = ticks;
  const fiscal = "fiscal" in ticks ? ticks.fiscal : undefined;
  if (fiscal && (typeof every === "number" || type !== "time"))
    throw new Error(
      `${path}.fiscal: fiscal years step through time; a ${kind} axis steps by numbers; drop fiscal`,
    );
  if (type === "log")
    throw new Error(`${path}.every: a log axis has no even steps; give ticks a count or values`);
  if (typeof every === "number") {
    if (type === "time")
      throw new Error(
        `${path}.every: a time axis steps by time; give an interval such as "6 hours", or { milliseconds: ${every} } for elapsed time`,
      );
    return stepper(positive(every, `${path}.every`), anchor ?? 0, breaks);
  }
  if (type !== "time")
    throw new Error(
      `${path}.every: ${JSON.stringify(every)} steps through time; a ${type} axis steps by a number`,
    );
  const notFiscal = `${path}.fiscal: fiscal years start months and years; step by months or years, or drop fiscal`;
  if (typeof every === "object" && "milliseconds" in every) {
    if (fiscal) throw new Error(notFiscal);
    return stepper(positive(every.milliseconds, `${path}.every.milliseconds`), anchor ?? 0, breaks);
  }
  if (anchor !== undefined)
    throw new Error(
      `${path}.anchor: calendar steps start at calendar boundaries in the time zone; drop anchor, or step by { milliseconds }`,
    );
  const interval = calendarInterval(every, `${path}.every`);
  if (fiscal && interval.unit === "quarter") throw new Error(`${path}.fiscal: ${FISCAL_QUARTERS}`);
  if (fiscal && interval.unit !== "month" && interval.unit !== "year") throw new Error(notFiscal);
  // The month years start in: January, or the fiscal year's first.
  const [shift] = fiscal ? fiscalOf(fiscal, `${path}.fiscal`) : [0];
  const generate: Generate = (ticker) => {
    const [lo, hi] = ascending(ticker);
    // Zoomed far out, a coarser step of the same boundaries keeps ticks apart.
    const gap = (hi - lo) / Math.max(1, pixelsOf(ticker) / DENSEST);
    const [unit, step] = sparser(interval.unit, interval.step, gap);
    return dropHidden(calendarTicks(kit, lo, hi, unit, step, zone, weekStart, shift), breaks);
  };
  generate.interval = interval;
  return generate;
}

/** Ticks `step` apart from `anchor`, thinned to keep them DENSEST pixels apart. */
function stepper(step: number, anchor: number, breaks: AxisBreaks | undefined): Generate {
  const generate: Generate = (ticker) => {
    const [lo, hi] = ascending(ticker);
    const first = Math.ceil((lo - anchor) / step - 1e-9);
    const last = Math.floor((hi - anchor) / step + 1e-9);
    const room = Math.max(1, pixelsOf(ticker) / DENSEST);
    const thin = Math.max(1, Math.ceil((last - first + 1) / room));
    // Counted from the first, so that steps too small for the numbers'
    // precision (1 near 1e16) cannot stall: equal values are left out.
    const start = Math.ceil(first / thin);
    const count = Math.min(Math.floor(last / thin) - start + 1, Math.ceil(room) + 1);
    const slack = (hi - lo) * 1e-9;
    const out: number[] = [];
    for (let j = 0; j < count; j++) {
      const raw = anchor + (start + j) * thin * step;
      // Tidied of float noise (0.30000000000000004), where tidying moves it by noise only.
      const tidy = Number(raw.toPrecision(15));
      const value = Math.abs(tidy - raw) <= Math.abs(step) * 1e-9 ? tidy : raw;
      if (value >= lo - slack && value <= hi + slack && value !== out.at(-1)) out.push(value);
    }
    return dropHidden(out, breaks);
  };
  generate.regular = true;
  return generate;
}

const UNITS: readonly TimeUnit[] = [
  "millisecond",
  "second",
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "quarter",
  "year",
];

/** Why ticks of quarters, which are calendar quarters, take no fiscal year, and what does. */
export const FISCAL_QUARTERS =
  'quarters start in January; for fiscal quarters step by "3 months" with fiscal, and write them with format: { time: "Q%q %Y", fiscal }';

/** A calendar interval from its readable form ("day", "6 hours") or `{ unit, step }`. */
export function calendarInterval(
  every: string | { unit: TimeUnit; step?: number },
  path: string,
): TimeInterval {
  let unit: string | undefined;
  let step = 1;
  if (typeof every === "string") {
    const match = /^(?:(\d+) )?([a-z]+?)s?$/.exec(every.trim());
    unit = match?.[2];
    if (match?.[1]) step = Number(match[1]);
  } else {
    unit = every.unit;
    step = every.step ?? 1;
  }
  if (!UNITS.includes(unit as TimeUnit) || !(Number.isInteger(step) && step >= 1))
    throw new Error(
      `${path}: ${JSON.stringify(every)} is not a time interval; write a unit ("hour", "day", "week", "month", "quarter", "year"), a count and a unit ("6 hours", "15 minutes"), or { unit, step }`,
    );
  const known = unit as TimeUnit;
  return { unit: known, step, duration: UNIT_MS[known] * step };
}

/** How many of a unit its steps count within before starting again: a second's milliseconds, a day's hours. */
const WITHIN: Partial<Record<TimeUnit, number>> = {
  millisecond: 1000,
  second: 60,
  minute: 60,
  hour: 24,
  // Months differ in length; a step past 28 days leaves only their first.
  day: 28,
  month: 12,
  quarter: 4,
};
const PARENT: Partial<Record<TimeUnit, TimeUnit>> = {
  millisecond: "second",
  second: "minute",
  minute: "hour",
  hour: "day",
  day: "month",
  month: "year",
  quarter: "year",
};

/**
 * The least coarser step of `unit` whose ticks are at least `gap` apart,
 * all of them `step`'s boundaries too: a multiple of the step (dividing its
 * count within the larger unit, so steps stay even across it), or the
 * larger unit's starts. Weeks and years step by any multiple.
 */
function sparser(unit: TimeUnit, step: number, gap: number): [TimeUnit, number] {
  for (;;) {
    if (UNIT_MS[unit] * step >= gap) return [unit, step];
    const within = WITHIN[unit];
    let next = Math.ceil(gap / (UNIT_MS[unit] * step)) * step;
    if (within === undefined) return [unit, next];
    while (next < within && unit !== "day" && within % next !== 0) next += step;
    if (next < within) return [unit, next];
    unit = PARENT[unit]!;
    step = 1;
  }
}

/**
 * Calendar boundaries every `step` units within [lo, hi] in `zone`, at the
 * same places whatever the domain: steps within the larger unit (seconds
 * within the minute, hours within the day, days within the month, months
 * and quarters within the year), weeks counted from one starting on
 * `weekStart`, and years from year 0. Years start `shift` months after
 * January (a fiscal year's first month).
 */
function calendarTicks(
  kit: GuideKit,
  lo: number,
  hi: number,
  unit: TimeUnit,
  step: number,
  zone: string,
  weekStart: Weekday,
  shift: number,
): number[] {
  // A quarter is three months; steps of them start again each year.
  if (unit === "quarter") {
    unit = "month";
    step *= 3;
  }
  // Hours step through absolute time, keeping both of a repeated hour.
  if ((step === 1 && !(unit === "year" && shift > 0)) || unit === "hour")
    return kit.timeTicks(lo, hi, { unit, step, duration: UNIT_MS[unit] * step }, zone, weekStart);
  if (unit === "millisecond" || unit === "second" || unit === "minute")
    return withinHours(kit, lo, hi, unit, step, zone);
  const out: number[] = [];
  const add = (wall: number) => {
    const t = kit.fromWall(zone, wall);
    if (t >= lo && t <= hi && !(t <= (out.at(-1) ?? -Infinity))) out.push(t);
  };
  const first = kit.toWall(zone, lo);
  const last = kit.toWall(zone, hi);
  if (unit === "week") {
    const size = step * UNIT_MS.week;
    const origin = kit.weekOrigin(weekStart);
    for (let w = origin + Math.floor((first - origin) / size) * size; w <= last; w += size) add(w);
    return out;
  }
  // The year a wall time's (fiscal) year starts in.
  const yearOf = (wall: number) => {
    const date = new Date(wall);
    return date.getUTCFullYear() - (date.getUTCMonth() < shift ? 1 : 0);
  };
  if (unit === "year") {
    const year = (y: number) => new Date(0).setUTCFullYear(y, shift, 1);
    const from = yearOf(first);
    for (let y = Math.floor(from / step) * step; year(y) <= last; y += step) add(year(y));
    return out;
  }
  // Days within the month, and months within the year, starting again at
  // each of its starts.
  const parent = PARENT[unit]!;
  const startOf = (wall: number, by: number) => {
    const date = new Date(wall);
    if (parent === "month") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + by, 1);
    if (parent === "year") return new Date(0).setUTCFullYear(yearOf(wall) + by, shift, 1);
    const size = UNIT_MS[parent];
    return (Math.floor(wall / size) + by) * size;
  };
  for (let start = startOf(first, 0); start <= last; start = startOf(start, 1)) {
    const end = startOf(start, 1);
    for (let k = 0; ; k += step) {
      const wall =
        parent === "year"
          ? Date.UTC(new Date(start).getUTCFullYear(), shift + k, 1)
          : start + k * UNIT_MS[unit];
      if (wall >= end) break;
      add(wall);
    }
  }
  return out;
}

/**
 * Steps of milliseconds, seconds, or minutes within the larger unit (a
 * second, a minute, an hour), through absolute time as the hours they fall
 * in pass: an hour repeated as clocks go back has its ticks twice, and one
 * skipped has none, as hours' own ticks do.
 */
function withinHours(
  kit: GuideKit,
  lo: number,
  hi: number,
  unit: TimeUnit,
  step: number,
  zone: string,
): number[] {
  const size = UNIT_MS[unit] * step;
  const parent = UNIT_MS[PARENT[unit]!];
  const out: number[] = [];
  // From the wall time's step at or before `lo`, in absolute time.
  let t = lo - ((((kit.toWall(zone, lo) % parent) + parent) % parent) % size);
  for (let guard = 0; t <= hi && guard < 100_000; guard++) {
    const within = ((kit.toWall(zone, t) % parent) + parent) % parent;
    if (within % UNIT_MS[unit] !== 0) {
      // An offset change by a fraction of the unit: on to the next step of the wall grid.
      t += size - (within % size);
      continue;
    }
    if (t >= lo && (within / UNIT_MS[unit]) % step === 0) out.push(t);
    // The next step, or the next start of the larger unit, where steps start again.
    t += Math.min(size - (within % size), parent - within);
  }
  return out;
}

/** A list of tick values as numbers: Dates in milliseconds; categories refused. */
function values(list: readonly unknown[], type: AxisType, path: string): number[] {
  if (list.length > MOST_VALUES)
    throw new RangeError(`${path}: ${list.length} values; give at most ${MOST_VALUES}`);
  return list.map((value, i) => {
    const n = value instanceof Date ? value.getTime() : value;
    if (typeof n !== "number" || !Number.isFinite(n))
      throw new TypeError(
        `${path}[${i}]: expected a finite number${type === "time" ? ", epoch milliseconds, or a Date" : ""}; received ${typeof n === "string" ? JSON.stringify(n) : String(n)}`,
      );
    if (type === "log" && !(n > 0))
      throw new RangeError(`${path}[${i}]: ${n} is not on a log axis; give values above 0`);
    return n;
  });
}

/** `values` inside the ticker's domain and outside breaks, ascending, each once. */
function within(
  given: readonly number[],
  ticker: PositionScale,
  breaks: AxisBreaks | undefined,
): number[] {
  const [lo, hi] = ascending(ticker);
  const slack = (hi - lo) * 1e-9;
  const inside = given.filter((v) => v >= lo - slack && v <= hi + slack).sort((a, b) => a - b);
  return dropHidden(
    inside.filter((v, i) => i === 0 || v !== inside[i - 1]),
    breaks,
  );
}

function dropHidden(ticks: number[], breaks: AxisBreaks | undefined): number[] {
  return breaks ? ticks.filter((t) => !breaks.hides(t)) : ticks;
}

function ascending(scale: PositionScale): [number, number] {
  const [a, b] = scale.domain as readonly [number, number];
  return a <= b ? [a, b] : [b, a];
}

function pixelsOf(scale: PositionScale): number {
  return Math.abs(scale.range[1]! - scale.range[0]!);
}

function positive(value: number, path: string): number {
  if (!(value > 0 && Number.isFinite(value)))
    throw new RangeError(`${path}: expected a positive number; received ${value}`);
  return value;
}
