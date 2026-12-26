// Calendar buckets a remote grid query groups times by. Expected instants
// are written out by hand (and named by their local time), and keys agree
// with the chart's own step-one ticks where the two should, so neither the
// shared arithmetic nor the ticks can bless a bug of their own.
import { describe, expect, it } from "vitest";
import { type CalendarUnit, calendarBuckets } from "../../src/data/calendar-buckets.ts";
import { zoneOffset } from "../../src/format/zone.ts";
import { type TimeInterval, type TimeUnit, timeTicks } from "../../src/scale/time.ts";
import type { Weekday } from "../../src/spec/spec.ts";

const at = (iso: string) => Date.parse(iso);
const key = (t: number, unit: CalendarUnit, zone = "UTC", weekStart: Weekday = "mon") =>
  calendarBuckets(unit, zone, weekStart).key(t);
/**
 * The bucket holding `t` runs from `start` to `next`: both ends and the
 * instant before `next` are keyed as such, and `next` keys the bucket after.
 */
const expectBucket = (
  t: number,
  unit: CalendarUnit,
  [start, next]: number[],
  zone = "UTC",
  weekStart: Weekday = "mon",
) => {
  const buckets = calendarBuckets(unit, zone, weekStart);
  expect(buckets.key(t), `${unit} at ${local(zone, t)}`).toBe(start);
  expect(buckets.key(start!)).toBe(start);
  expect(buckets.key(next! - 1)).toBe(start);
  expect(buckets.key(next!)).toBe(next);
};
/** An instant's local time in `zone`, for reading failures. */
const local = (zone: string, t: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    dateStyle: "short",
    timeStyle: "long",
    hourCycle: "h23",
  }).format(t);

describe("calendar buckets", () => {
  it("start quarters in January, April, July, and October", () => {
    const quarter = (t: string, start: string, next: string) =>
      expectBucket(at(t), "quarter", [at(start), at(next)]);
    quarter("2025-03-31T23:59:59.999Z", "2025-01-01T00:00Z", "2025-04-01T00:00Z");
    quarter("2025-04-01T00:00Z", "2025-04-01T00:00Z", "2025-07-01T00:00Z");
    quarter("2025-08-15T12:00Z", "2025-07-01T00:00Z", "2025-10-01T00:00Z");
    quarter("2025-12-31T23:59:59.999Z", "2025-10-01T00:00Z", "2026-01-01T00:00Z");
  });

  it("cross from December to January", () => {
    const last = at("2024-12-31T23:59:59.999Z");
    const first = at("2025-01-01T00:00Z");
    expectBucket(last, "month", [at("2024-12-01T00:00Z"), first]);
    expectBucket(first, "month", [first, at("2025-02-01T00:00Z")]);
    expectBucket(last, "year", [at("2024-01-01T00:00Z"), first]);
    expectBucket(first, "year", [first, at("2026-01-01T00:00Z")]);
    expectBucket(last, "day", [at("2024-12-31T00:00Z"), first]);
  });

  it("start weeks on the day asked for, in the year before when it falls there", () => {
    // 1 January 2025 is a Wednesday.
    const newYear = at("2025-01-01T12:00Z");
    expectBucket(newYear, "week", [at("2024-12-30T00:00Z"), at("2025-01-06T00:00Z")], "UTC", "mon");
    expectBucket(newYear, "week", [at("2024-12-29T00:00Z"), at("2025-01-05T00:00Z")], "UTC", "sun");
    expectBucket(newYear, "week", [at("2025-01-01T00:00Z"), at("2025-01-08T00:00Z")], "UTC", "wed");
  });

  it("put an instant in its zone's month: February in UTC, January in New York", () => {
    const t = at("2025-02-01T03:00Z"); // 22:00 on 31 January in New York
    expectBucket(t, "month", [at("2025-02-01T00:00Z"), at("2025-03-01T00:00Z")]);
    expectBucket(
      t,
      "month",
      [at("2025-01-01T05:00Z"), at("2025-02-01T05:00Z")],
      "America/New_York",
    );
  });

  it("give New York's spring day 23 hours and its autumn day 25", () => {
    const ny = "America/New_York";
    expectBucket(
      at("2025-03-09T12:00Z"),
      "day",
      [at("2025-03-09T05:00Z"), at("2025-03-10T04:00Z")],
      ny,
    );
    expectBucket(
      at("2025-11-02T12:00Z"),
      "day",
      [at("2025-11-02T04:00Z"), at("2025-11-03T05:00Z")],
      ny,
    );
  });

  it("hold New York's repeated hour in one bucket, and give its skipped hour none", () => {
    const ny = "America/New_York";
    const hours = calendarBuckets("hour", ny);
    // Spring: 01:59 EST, then 03:00 EDT. The hour after 01:00 is 03:00's.
    expectBucket(
      at("2025-03-09T06:30Z"),
      "hour",
      [at("2025-03-09T06:00Z"), at("2025-03-09T07:00Z")],
      ny,
    );
    expect(local(ny, at("2025-03-09T07:00Z"))).toMatch(/2025-03-09,? 03:00:00/);
    // Autumn: 01:00 to 01:59 EDT, then again EST: one bucket of two hours,
    // keyed at the first 01:00 and read as 01:00.
    const repeated = [at("2025-11-02T05:00Z"), at("2025-11-02T07:00Z")];
    for (const t of ["05:30", "06:00", "06:30"])
      expectBucket(at(`2025-11-02T${t}Z`), "hour", repeated, ny);
    expect(local(ny, repeated[0]!)).toMatch(/2025-11-02,? 01:00:00/);
    // 01:00 EST is no bucket's key: its bucket started an hour before.
    expect(hours.key(at("2025-11-02T06:00Z"))).toBe(repeated[0]);
    // Each repeated minute is one bucket too.
    const minutes = calendarBuckets("minute", ny);
    expect(minutes.key(at("2025-11-02T05:30:20Z"))).toBe(at("2025-11-02T05:30Z"));
    expect(minutes.key(at("2025-11-02T06:30:20Z"))).toBe(at("2025-11-02T05:30Z"));
    expect(minutes.key(at("2025-11-02T06:31Z"))).toBe(at("2025-11-02T05:31Z"));
  });

  it("start the hour Lord Howe's clock jumps into at the jump", () => {
    const zone = "Australia/Lord_Howe";
    // Spring: 01:59 +10:30, then 02:30 +11. The 02:00 hour starts at the
    // jump and lasts half an hour; so does the minute 02:30.
    const jump = at("2025-10-04T15:30Z");
    expect(local(zone, jump)).toMatch(/2025-10-05,? 02:30:00/);
    expectBucket(at("2025-10-04T15:00Z"), "hour", [at("2025-10-04T14:30Z"), jump], zone);
    expectBucket(at("2025-10-04T15:45Z"), "hour", [jump, at("2025-10-04T16:00Z")], zone);
    expect(calendarBuckets("minute", zone).key(jump + 20_000)).toBe(jump);
    // Autumn: 01:59 +11, then 01:30 +10:30. The 01:00 hour lasts an hour and a half.
    const autumn = [at("2025-04-05T14:00Z"), at("2025-04-05T15:30Z")];
    for (const t of ["14:45", "15:00", "15:15"])
      expectBucket(at(`2025-04-05T${t}Z`), "hour", autumn, zone);
    // 01:45 twice: one minute.
    const minutes = calendarBuckets("minute", zone);
    expect(minutes.key(at("2025-04-05T15:15Z"))).toBe(at("2025-04-05T14:45Z"));
  });

  it("split a bucket the clock returns to: Chatham's 02:00 hour, Troll's 01:00", () => {
    // Chatham: 03:44:59 +13:45, then 02:45 +12:45. The 02:00 hour holds
    // 02:00 to 02:59 +13:45 and, after the 03:00 hour, 02:45 to 02:59 +12:45.
    const chatham = calendarBuckets("hour", "Pacific/Chatham");
    const two = at("2025-04-05T12:15Z");
    const three = at("2025-04-05T13:15Z");
    expect(local("Pacific/Chatham", two)).toMatch(/2025-04-06,? 02:00:00/);
    expect(chatham.key(at("2025-04-05T13:00Z"))).toBe(two);
    expect(chatham.key(at("2025-04-05T13:30Z"))).toBe(three);
    expect(chatham.key(at("2025-04-05T14:05Z"))).toBe(two);
    expect(chatham.key(at("2025-04-05T14:15Z"))).toBe(three);
    // Troll: 02:59 +02, then 01:00 +00. Its 01:00 and 02:00 hours come twice.
    const troll = calendarBuckets("hour", "Antarctica/Troll");
    const one = at("2025-10-25T23:00Z");
    expect(troll.key(at("2025-10-25T23:30Z"))).toBe(one);
    expect(troll.key(at("2025-10-26T00:30Z"))).toBe(at("2025-10-26T00:00Z"));
    expect(troll.key(at("2025-10-26T01:30Z"))).toBe(one);
    expect(troll.key(at("2025-10-26T02:30Z"))).toBe(at("2025-10-26T00:00Z"));
    expect(troll.key(at("2025-10-26T03:00Z"))).toBe(at("2025-10-26T03:00Z"));
  });

  it("start a day at its first midnight, or where the clock jumps past it", () => {
    const havana = "America/Havana";
    // Spring: midnight is skipped; the day starts at 01:00 -04.
    expectBucket(
      at("2025-03-09T12:00Z"),
      "day",
      [at("2025-03-09T05:00Z"), at("2025-03-10T04:00Z")],
      havana,
    );
    expectBucket(
      at("2025-03-09T04:59Z"),
      "day",
      [at("2025-03-08T05:00Z"), at("2025-03-09T05:00Z")],
      havana,
    );
    // Autumn: midnight comes twice (-04, then -05); the day starts at the first.
    const day = [at("2025-11-02T04:00Z"), at("2025-11-03T05:00Z")];
    expectBucket(at("2025-11-02T04:30Z"), "day", day, havana);
    expectBucket(at("2025-11-02T05:30Z"), "day", day, havana);
    // Samoa skipped 30 December 2011: 29 December runs into 31 December.
    const apia = "Pacific/Apia";
    expectBucket(
      at("2011-12-30T09:59Z"),
      "day",
      [at("2011-12-29T10:00Z"), at("2011-12-30T10:00Z")],
      apia,
    );
    expectBucket(
      at("2011-12-30T10:00Z"),
      "day",
      [at("2011-12-30T10:00Z"), at("2011-12-31T10:00Z")],
      apia,
    );
    // Monrovia moved from -00:44:30 to GMT on 7 January 1972, off the
    // quarter hours: 23:59:59, then 00:44:30. The day, its first hour, and
    // the minute 00:44 start at the jump.
    const monrovia = "Africa/Monrovia";
    const jump = at("1972-01-07T00:44:30Z");
    expect(local(monrovia, jump - 1000)).toMatch(/1972-01-06,? 23:59:59/);
    expectBucket(at("1972-01-07T12:00Z"), "day", [jump, at("1972-01-08T00:00Z")], monrovia);
    expectBucket(jump - 1, "day", [at("1972-01-06T00:44:30Z"), jump], monrovia);
    expectBucket(at("1972-01-07T00:50Z"), "hour", [jump, at("1972-01-07T01:00Z")], monrovia);
    expectBucket(jump, "minute", [jump, at("1972-01-07T00:45Z")], monrovia);
  });

  it("keep years 0 to 99, and give none past the ends of dates", () => {
    const year = (y: number, month = 0) => new Date(0).setUTCFullYear(y, month, 1);
    expectBucket(year(50, 6), "year", [year(50), year(51)]);
    expectBucket(year(99, 11) + 1, "quarter", [year(99, 9), year(100)]);
    expectBucket(year(-1, 3), "month", [year(-1, 3), year(-1, 4)]);
    // The first and last instants Dates hold start days, but not months.
    expect(key(-8.64e15, "day")).toBe(-8.64e15);
    expect(key(-8.64e15, "month")).toBeNaN();
    expect(key(8.64e15, "day")).toBe(8.64e15);
    expect(key(8.64e15, "month")).toBe(new Date(8.64e15).setUTCDate(1));
    for (const t of [8.64e15 + 1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(key(t, "hour")).toBeNaN();
    expect(key(-8.64e15, "day", "America/New_York")).toBeNaN();
    // A zone named for UTC keys alike up to the ends.
    for (const t of [-8.64e15, -8.64e15 + 1, 8.64e15 - 3_600_000, 8.64e15 - 1, 8.64e15])
      for (const unit of ["minute", "hour", "day", "week", "month", "year"] as const)
        expect(key(t, unit, "Etc/UTC"), `${unit} at ${t}`).toBe(key(t, unit));
    // Zones behind UTC read dates before the first near it.
    const first = -8.64e15;
    expect(key(first + 3_600_000, "hour", "Etc/GMT+5")).toBe(first + 3_600_000);
    expect(key(first + 5 * 3_600_000, "day", "Etc/GMT+5")).toBe(first + 5 * 3_600_000);
    expect(key(first, "day", "Etc/GMT+5")).toBeNaN();
    // Readings past the end by the zone's offset keep their month.
    expect(key(8.64e15, "month", "Pacific/Kiritimati")).toBe(
      new Date(8.64e15).setUTCDate(1) - 14 * 3_600_000,
    );
  });

  it("read instants in any order as Intl reads each", () => {
    // Offsets are kept by span as instants are asked about: shuffled
    // instants over years of a half-hour change must read as one at a time.
    const zone = "Australia/Lord_Howe";
    const reading = (t: number) => {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
          timeZone: zone,
          hourCycle: "h23",
          year: "numeric",
          month: "numeric",
          day: "numeric",
          hour: "numeric",
          minute: "numeric",
          second: "numeric",
        })
          .formatToParts(t)
          .map(({ type, value }) => [type, Number(value)]),
      );
      return (
        Date.UTC(
          parts.year!,
          parts.month! - 1,
          parts.day!,
          parts.hour,
          parts.minute,
          parts.second,
        ) +
        (t - Math.floor(t / 1000) * 1000)
      );
    };
    const start = at("2019-01-01T00:00Z");
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const instants = Array.from(
      { length: 3000 },
      () => start + Math.floor(random() * 6 * 365) * 86_400_000 + Math.floor(random() * 86_400_000),
    );
    // Around each change of offset, a second apart.
    for (const change of [
      at("2020-04-04T15:00Z"),
      at("2020-10-03T15:30Z"),
      at("2023-04-01T15:00Z"),
    ])
      for (let s = -3; s <= 3; s++) instants.push(change + s * 1000, change + s * 1000 + 999);
    const hours = calendarBuckets("hour", zone);
    const wrong: string[] = [];
    for (const t of instants) {
      const hour = Math.floor(reading(t) / 3_600_000) * 3_600_000;
      const k = hours.key(t);
      // The key reads the hour (or, where the clock skips its first half,
      // the jump's end)...
      const reads = reading(k) >= hour && reading(k) < hour + 3_600_000;
      // ...and is the first instant reading it or later.
      if (!reads || k > t || reading(k - 1) >= hour) wrong.push(local(zone, t));
    }
    expect(wrong).toEqual([]);
  });

  /** The chart's unit and step for each calendar unit, as its axes tick them. */
  const CHART: Record<CalendarUnit, [TimeUnit, number]> = {
    minute: ["minute", 1],
    hour: ["hour", 1],
    day: ["day", 1],
    week: ["week", 1],
    month: ["month", 1],
    // Axes tick quarters as three months.
    quarter: ["month", 3],
    year: ["year", 1],
  };
  const RANGES: [string, string, string, CalendarUnit[]][] = [
    ["America/New_York", "2025-03-08T00:00Z", "2025-03-11T12:00Z", ["minute", "hour", "day"]],
    ["America/New_York", "2025-10-31T00:00Z", "2025-11-04T00:00Z", ["minute", "hour", "day"]],
    ["Australia/Lord_Howe", "2025-10-04T10:00Z", "2025-10-05T00:00Z", ["minute", "hour"]],
    ["Australia/Lord_Howe", "2025-04-05T10:00Z", "2025-04-06T00:00Z", ["minute", "hour"]],
    ["America/Havana", "2025-10-01T00:00Z", "2025-12-01T00:00Z", ["hour", "day", "week"]],
    ["Pacific/Apia", "2011-12-20T00:00Z", "2012-01-20T00:00Z", ["day", "week"]],
    ["Asia/Kolkata", "2022-06-01T00:00Z", "2026-02-01T00:00Z", ["month", "quarter", "year"]],
    ["America/New_York", "2019-12-01T00:00Z", "2026-03-01T00:00Z", ["week", "quarter", "year"]],
    ["UTC", "2024-12-01T00:00Z", "2025-03-01T00:00Z", ["day", "week", "month"]],
  ];

  // The chart ticks instants and buckets hold readings: around a repeated
  // reading the two differ on purpose, so hours and minutes are compared
  // where the offset holds for an hour either side.
  it.each(RANGES)("agree with the chart's ticks in %s from %s", (zone, from, to, units) => {
    const steady = (a: number, b: number) =>
      zoneOffset(zone, a - 3_600_000) === zoneOffset(zone, b + 3_600_000);
    for (const unit of units) {
      for (const weekStart of unit === "week"
        ? (["mon", "sun", "sat"] as const)
        : ["mon" as const]) {
        const [chartUnit, step] = CHART[unit];
        const interval: TimeInterval = { unit: chartUnit, step, duration: 0 };
        const ticks = timeTicks(at(from), at(to), interval, zone, weekStart);
        const buckets = calendarBuckets(unit, zone, weekStart);
        let compared = 0;
        const apart: string[] = [];
        for (let i = 0; i + 1 < ticks.length; i++) {
          const [a, b] = [ticks[i]!, ticks[i + 1]!];
          if ((unit === "hour" || unit === "minute") && !steady(a, b)) continue;
          compared++;
          for (const t of [a, a + 1, Math.floor((a + b) / 2), b - 1])
            if (buckets.key(t) !== a) apart.push(local(zone, t));
          if (buckets.key(b) !== b) apart.push(local(zone, b));
        }
        expect(apart, unit).toEqual([]);
        expect(compared).toBeGreaterThan(2);
      }
    }
  });

  it("differ from the chart's ticks around New York's repeated hour, on purpose", () => {
    const ny = "America/New_York";
    const interval: TimeInterval = { unit: "hour", step: 1, duration: 0 };
    const ticks = timeTicks(at("2025-11-02T04:00Z"), at("2025-11-02T08:00Z"), interval, ny, "mon");
    // The chart ticks 01:00 EDT and 01:00 EST; the grid has one 01:00 bucket.
    expect(ticks).toContain(at("2025-11-02T06:00Z"));
    expect(key(at("2025-11-02T06:00Z"), "hour", ny)).toBe(at("2025-11-02T05:00Z"));
  });
});
