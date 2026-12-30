// Time zone arithmetic. Times are epoch milliseconds; "wall" times are the
// same calendar fields expressed as if they were UTC, which lets calendar math
// use UTC calendar arithmetic regardless of the zone.

import { hasOffset, isoTime } from "../data/iso-time.ts";
import { intlOffset } from "../data/zone-offset.ts";

/** "UTC", "local" (the runtime's zone), or an IANA zone such as "Europe/Belgrade". */
export type TimeZone = string;

const QUARTER_HOUR = 900_000;
const DAY = 86_400_000;
const offsets = new Map<string, number | null>();

/** Offset of `zone` from UTC at time `t`, in milliseconds. */
export function zoneOffset(zone: TimeZone, t: number): number {
  if (zone === "UTC") return 0;
  if (zone === "local") return -new Date(t).getTimezoneOffset() * 60_000;
  // Days without a change of offset are kept, and quarters of the others:
  // changes are not all on the quarter. No zone has two changes in one day.
  return steady(zone, t, DAY) ?? steady(zone, t, QUARTER_HOUR) ?? intlOffset(zone, t);
}

/** The offset all through the `span` of time holding `t`, or null where it changes. */
function steady(zone: TimeZone, t: number, span: number): number | null {
  const start = Math.floor(t / span) * span;
  const key = `${zone}|${span}|${start}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    const first = intlOffset(zone, start);
    offset = first === intlOffset(zone, start + span - 1000) ? first : null;
    if (offsets.size > 50_000) offsets.clear();
    offsets.set(key, offset);
  }
  return offset;
}

export function toWall(zone: TimeZone, t: number): number {
  return t + zoneOffset(zone, t);
}

/**
 * Converts a wall time back to epoch ms. A wall time that occurs twice (when
 * clocks fall back) resolves to the earlier instant; one skipped by a jump
 * forward resolves to the instant after the jump, the way clocks read it.
 * Assumes offset transitions are more than a day apart.
 */
export function fromWall(zone: TimeZone, wall: number): number {
  if (zone === "UTC") return wall;
  const before = wall - zoneOffset(zone, wall - DAY);
  const after = wall - zoneOffset(zone, wall + DAY);
  const beforeValid = toWall(zone, before) === wall;
  const afterValid = toWall(zone, after) === wall;
  if (beforeValid && afterValid) return Math.min(before, after);
  if (afterValid) return after;
  // Valid with the earlier offset, or skipped: the earlier offset places a
  // skipped wall time after the jump.
  return before;
}

/**
 * A constant on a time axis, a rule's place or a domain's end, as its
 * number: ISO 8601 text without an offset is read on `zone`'s clock. NaN
 * for other text.
 */
export function constantTime(value: number | string, zone: TimeZone): number {
  if (typeof value === "number") return value;
  const time = isoTime(value);
  return Number.isNaN(time) || hasOffset(value) ? time : fromWall(zone, time);
}
