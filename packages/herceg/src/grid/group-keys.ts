// The keys of a remote query's levels of groups: a field's values, or the
// calendar buckets and bins a `GridGroupBy` names. The reference source
// computes them (memory.ts), a grid checks a source's against them and
// writes the condition a group's records meet (source.ts), and labels
// write them (group-labels.ts), all alike.

import { type CalendarBuckets, calendarBuckets } from "../data/calendar-buckets.ts";
import type { Expression } from "../data/expression.ts";
import { type FixedBins, fixedBins } from "../data/fixed-bins.ts";
import type { Weekday } from "../spec/spec.ts";
import type { GridCalendar, GridGroupBy, GridTimeUnit } from "./query.ts";
import type { GroupValue } from "./source.ts";

/** A level of groups, compiled: what its keys are and how to find them. */
export type GroupLevel =
  | { readonly kind: "values"; readonly field: string }
  | {
      readonly kind: "bucket";
      readonly field: string;
      readonly unit: GridTimeUnit;
      readonly timeZone: string;
      readonly weekStart: Weekday;
      readonly buckets: CalendarBuckets;
    }
  | {
      readonly kind: "bin";
      readonly field: string;
      readonly step: number;
      readonly origin: number;
      readonly bins: FixedBins;
    };

/** A key of a group as JSON paths decode: a label, a number (infinities too), or null for missing. */
export type Key = string | number | null;

/** A key as JSON carries it: NaN as null, infinities spelled out, -0 as 0. */
export function encodeKey(key: Key): GroupValue {
  if (typeof key !== "number") return key;
  if (Number.isNaN(key)) return null;
  return Number.isFinite(key) ? key + 0 : { number: key > 0 ? "+infinity" : "-infinity" };
}

/** The key JSON carries as `value`, or undefined where it carries none. */
export function decodeKey(value: unknown): Key | undefined {
  if (value === null || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "object") return undefined;
  const { number } = value as { number?: unknown };
  return number === "+infinity"
    ? Number.POSITIVE_INFINITY
    : number === "-infinity"
      ? Number.NEGATIVE_INFINITY
      : undefined;
}

/** A query's levels of groups, on the query's clock. */
export function groupLevels(by: readonly GridGroupBy[], calendar: GridCalendar): GroupLevel[] {
  const timeZone = calendar.timeZone ?? "UTC";
  const weekStart = calendar.weekStart ?? "mon";
  return by.map((level): GroupLevel => {
    if (typeof level === "string") return { kind: "values", field: level };
    if (level.unit !== undefined)
      return {
        kind: "bucket",
        field: level.field,
        unit: level.unit,
        timeZone,
        weekStart,
        buckets: calendarBuckets(level.unit, timeZone, weekStart),
      };
    const { step, origin = 0 } = level.bin;
    return { kind: "bin", field: level.field, step, origin, bins: fixedBins(step, origin) };
  });
}

/**
 * Which grouping a query's levels make, as text: its levels, and its clock
 * where a level reads one. Expansion and a selection's scope hold while it
 * holds.
 */
export function groupingId(by: readonly GridGroupBy[], calendar: GridCalendar): string {
  const timed = by.some((level) => typeof level !== "string" && level.unit !== undefined);
  return JSON.stringify(
    timed ? [by, calendar.timeZone ?? "UTC", calendar.weekStart ?? "mon"] : [by],
  );
}

/**
 * The key of the group of a bucketed or binned level holding the number
 * `value`: its bucket's or bin's start; NaN in the group of missing values
 * (missing numbers, infinities, times past the ends of dates, and numbers
 * whose bin has no two finite edges).
 */
export function keyOf(level: GroupLevel, value: number): number {
  if (level.kind === "bucket") return level.buckets.key(value);
  if (level.kind === "bin") {
    const i = level.bins.index(value);
    return Number.isNaN(i) ? Number.NaN : level.bins.edge(i);
  }
  return value;
}

/**
 * Whether `key` can key a group of `level`: missing, or of a bucketed or
 * binned level, a bucket's or bin's start.
 */
export function holdsKey(level: GroupLevel, key: Key): boolean {
  if (level.kind === "values" || key === null) return true;
  return typeof key === "number" && keyOf(level, key) === key;
}

/** Whether `key` can key a group of `level`: missing, a value of its field's kind, a bucket's or bin's start. */
export function fits(
  level: GroupLevel,
  kinds: Readonly<Record<string, string>>,
  key: Key,
): boolean {
  if (key === null) return true;
  if (level.kind !== "values") return holdsKey(level, key);
  return typeof key === (kinds[level.field] === "category" ? "string" : "number");
}

/**
 * The condition the records of the group keyed `key` meet: equal values
 * (missing ones as `missing`, infinities past the largest finite number);
 * the times whose `bucket` is the key; or the numbers from a bin's start to
 * the next, the missing group's being missing numbers and infinities.
 */
export function keyCondition(level: GroupLevel, key: Key): Expression {
  const field: Expression = ["field", level.field];
  if (level.kind === "bucket") {
    const bucket: Expression = ["bucket", field, level.unit, level.timeZone, level.weekStart];
    if (key === null) return ["missing", bucket];
    if (!holdsKey(level, key))
      throw new TypeError(
        `groupCondition: ${JSON.stringify(key)} starts no ${level.unit} of "${level.field}" in ${level.timeZone}`,
      );
    return ["==", bucket, key];
  }
  if (level.kind === "bin") {
    if (key === null)
      return [
        "or",
        ["missing", field],
        [">", field, Number.MAX_VALUE],
        ["<", field, -Number.MAX_VALUE],
      ];
    if (!holdsKey(level, key))
      throw new TypeError(
        `groupCondition: ${JSON.stringify(key)} starts no bin of "${level.field}" ${level.step} wide from ${level.origin}`,
      );
    const next = level.bins.edge(level.bins.index(key as number) + 1);
    return ["and", [">=", field, key], ["<", field, next]];
  }
  if (key === null) return ["missing", field];
  if (typeof key === "number" && !Number.isFinite(key))
    return key > 0 ? [">", field, Number.MAX_VALUE] : ["<", field, -Number.MAX_VALUE];
  return ["==", field, key];
}
