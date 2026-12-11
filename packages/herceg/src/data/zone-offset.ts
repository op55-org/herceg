// A zone's offset from UTC as Intl reads it, for charts' time scales and
// formats (format/zone.ts) and for calendar buckets (data/calendar-buckets.ts).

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

/** The offset of `zone` at the whole second `t`, read from Intl. */
export function intlOffset(zone: string, t: number): number {
  const fields: Record<string, number> = {};
  let bc = false;
  for (const part of partsFormatter(zone).formatToParts(t)) {
    if (part.type === "era") bc = part.value.startsWith("B");
    else if (part.type !== "literal") fields[part.type] = Number(part.value);
  }
  // Years before Christ count down from 1 BC, the astronomical year 0;
  // setUTCFullYear, unlike Date.UTC, keeps years 0 to 99 as they are.
  const date = new Date(0);
  date.setUTCFullYear(bc ? 1 - fields.year! : fields.year!, fields.month! - 1, fields.day!);
  const wall = date.getTime() + ((fields.hour! * 60 + fields.minute!) * 60 + fields.second!) * 1000;
  // `t` is a whole second, so it has no milliseconds to drop.
  return wall - t;
}
