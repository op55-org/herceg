// A zone's offset from UTC as Intl reads it, for charts' time scales and
// formats (format/zone.ts) and for calendar buckets (data/calendar-buckets.ts).

import { utcDate } from "./utc-date.ts";

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      era: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    partsFormatters.set(zone, formatter);
  }
  return formatter;
}

/** The offset of `zone` at `t`, read from Intl at its whole second. */
export function intlOffset(zone: string, t: number): number {
  // Wall-to-instant probes may fall just outside Date's range. Use the
  // nearest valid instant there; no transition occurs at either date limit.
  t = Math.max(-8.64e15, Math.min(8.64e15, Math.floor(t / 1000) * 1000));
  const fields: Record<string, number> = {};
  let bc = false;
  for (const part of partsFormatter(zone).formatToParts(t)) {
    if (part.type === "era") bc = part.value.startsWith("B");
    else if (part.type !== "literal") fields[part.type] = Number(part.value);
  }
  // Years before Christ count down from 1 BC, the astronomical year 0.
  // Construct midnight one day toward the epoch so even wall dates just
  // outside Date's range can be represented, then undo the day numerically.
  const day = t < 0 ? 1 : -1;
  const wall =
    utcDate(bc ? 1 - fields.year! : fields.year!, fields.month! - 1, fields.day! + day) -
    day * 86_400_000 +
    ((fields.hour! * 60 + fields.minute!) * 60 + fields.second!) * 1000;
  return wall - t;
}
