import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { intlOffset } from "../../src/data/zone-offset.ts";
import { numberFormatter, timeFormatter, timeValueFormatter } from "../../src/format/format.ts";
import { timePattern } from "../../src/format/patterns.ts";
import { toWall, zoneOffset } from "../../src/format/zone.ts";
import { estimateText } from "../../src/layout/text.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { placeCalendar } from "../../src/marks/heatmap-calendar.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import { floorTime, niceTimeDomain, TIME_UNIT_MS, timeTicks } from "../../src/scale/time.ts";
import type { LineGeometry } from "../../src/scene/scene.ts";

const DAY = 86_400_000;
// ISO parsing preserves early years independently of the arithmetic under test.
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);

function chart(times: number[], config: Partial<ChartConfig> = {}) {
  const data = table({ t: time(times), v: times.map((_, i) => i + 1) });
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", marks: [line(data, { x: "t", y: "v" })], ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(1200, 300, 1);
  return model.scene(estimateText).panels[0]!;
}
const bottom = (panel: ReturnType<typeof chart>) => panel.axes.find((a) => a.side === "bottom")!;

/** Intl's offset without constructing a wall-clock Date. */
function offsetOf(zone: string, t: number): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(t)
    .find((part) => part.type === "timeZoneName")!.value;
  if (name === "GMT") return 0;
  const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name)!;
  return (
    (match[1] === "-" ? -1 : 1) *
    (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) *
    1000
  );
}

describe("calendar edge cases", () => {
  it("floors a literal quarter to its first month", () => {
    const interval = { unit: "quarter", step: 1, duration: TIME_UNIT_MS.quarter } as const;
    expect(floorTime(at("2024-05-15"), interval, "UTC")).toBe(at("2024-04-01"));
  });

  it("steps literal quarters by calendar months", () => {
    const interval = { unit: "quarter", step: 1, duration: TIME_UNIT_MS.quarter } as const;
    expect(timeTicks(at("2024-01-01"), at("2025-01-01"), interval, "UTC")).toEqual(
      ["2024-01-01", "2024-04-01", "2024-07-01", "2024-10-01", "2025-01-01"].map(at),
    );
  });

  it("ticks and labels years 50 to 150 on an automatic time axis", () => {
    const ticks = bottom(chart([at("0050-01-01"), at("0150-01-01")])).ticks;
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks[0]!.value).toBe(at("0050-01-01"));
    expect(ticks.at(-1)!.value).toBe(at("0150-01-01"));
    for (const tick of ticks)
      expect(tick.label).toBe(String(new Date(tick.value).getUTCFullYear()));
  });

  it("keeps early years in explicit day, month, quarter, and fiscal ticks", () => {
    const times = [at("0099-01-01"), at("0100-01-01")];
    for (const every of ["2 days", "2 months", "1 quarter", "year"] as const) {
      const ticks = bottom(chart(times, { x: { ticks: { every } } })).ticks;
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks[0]!.value).toBe(times[0]);
      expect(ticks.at(-1)!.value).toBe(times[1]);
      expect(ticks[0]!.label).toContain("99");
    }
    const fiscal = bottom(
      chart(times, { x: { ticks: { every: "3 months", fiscal: { start: 4 } } } }),
    ).ticks;
    expect(fiscal.map((tick) => new Date(tick.value).getUTCMonth())).toEqual([0, 3, 6, 9, 0]);
    const days = bottom(
      chart([at("0099-01-29"), at("0099-02-03")], { x: { ticks: { finest: "day" } } }),
    ).ticks;
    expect(days.length).toBeGreaterThan(1);
    expect(days.every((tick) => new Date(tick.value).getUTCFullYear() === 99)).toBe(true);
  });

  it("breaks lines on early calendar boundaries", () => {
    for (const breakBy of ["month", "quarter", "year"] as const) {
      const times = [at("0099-12-30"), at("0099-12-31"), at("0100-01-01"), at("0100-01-02")];
      const data = table({ t: time(times), v: [1, 2, 3, 4] });
      const panel = chart(times, {
        marks: [line(data, { x: "t", y: "v", continuity: { breakBy } })],
      });
      expect((panel.marks[0] as LineGeometry).path.starts).toEqual([0, 2]);
    }
  });

  it("keeps date breaks in year 99", () => {
    const times = [at("0099-12-30"), at("0100-01-02")];
    const ticks = bottom(
      chart(times, {
        x: {
          ticks: { every: "day" },
          breaks: timeBreaks([{ dates: ["0099-12-31"] }]),
        },
      }),
    ).ticks;
    expect(ticks.map((tick) => tick.value)).toEqual([
      at("0099-12-30"),
      at("0100-01-01"),
      at("0100-01-02"),
    ]);
  });

  it("lays out a year-99 calendar heatmap with time ticks", () => {
    const times = Array.from({ length: 365 }, (_, i) => at("0099-01-01") + i * DAY);
    const data = table({ t: time(times), v: times.map((_, i) => i) });
    const panel = chart(times, { marks: [heatmap(data, { date: "t", color: "v" })] });
    const ticks = bottom(panel).ticks;
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks.some((tick) => tick.label.includes("99"))).toBe(true);
    expect(panel.marks).toHaveLength(1);
    expect(new Date(ticks[0]!.value).getUTCFullYear()).toBe(99);
    const months = chart(times, {
      marks: [heatmap(data, { date: "t", color: "v", calendar: "months" })],
    });
    expect(months.axes.find((a) => a.side === "left")!.ticks.map((tick) => tick.label)).toEqual(
      ["Jan", "Mar", "May", "Jul", "Sep", "Nov"].map((month) => `${month} 99`),
    );
  });

  it.each([
    ["Europe/Paris", "1911-03-10T23:50:39Z"],
    ["Africa/Monrovia", "1972-01-07T00:44:30Z"],
    ["America/St_Johns", "2010-11-07T02:31:00Z"],
  ])("reads exact offsets throughout a transition quarter hour in %s", (zone, transition) => {
    const t = Date.parse(transition);
    for (const instant of [t - 1, t, t + 1, t - 1000, t + 1000, t - 1])
      expect(zoneOffset(zone, instant)).toBe(offsetOf(zone, instant));
  });

  it("keeps St John's November 2010 rollback on the preceding calendar day", () => {
    const zone = "America/St_Johns";
    const t = Date.parse("2010-11-07T02:32:00Z");
    expect(zoneOffset(zone, t)).toBe(-3.5 * 3_600_000);
    const format = timePattern(
      { toWall, timeFormatter, numberFormatter },
      { time: "%Y-%m-%d %H:%M %z" },
      zone,
      "en-US",
      "format",
    );
    expect(format(t)).toBe("2010-11-06 23:02 -0330");
    const calendar = placeCalendar(Float64Array.of(t), "weeks", "mon", zone, "en-US");
    expect(calendar.bands.y.labels[calendar.rows.y[0]!]).toBe("Sat");
    expect(calendar.days![0]).toBe(Date.parse("2010-11-06T02:30:00Z"));
  });

  it("ticks and labels New York's 1883 offset change as Intl reads it", () => {
    const times = [Date.parse("1883-11-18T15:00:00Z"), Date.parse("1883-11-18T19:00:00Z")];
    const zone = "America/New_York";
    const ticks = bottom(
      chart(times, {
        timeZone: zone,
        x: {
          ticks: { every: "hour" },
          format: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
        },
      }),
    ).ticks;
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks[0]!.value).toBe(Date.parse("1883-11-18T15:56:02Z"));
    expect(ticks.at(-1)!.value).toBe(times[1]);
    const format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    for (const tick of ticks) {
      expect(tick.label).toBe(format.format(tick.value));
      expect(zoneOffset(zone, tick.value)).toBe(offsetOf(zone, tick.value));
      expect(new Date(toWall(zone, tick.value)).getUTCMinutes()).toBe(0);
    }
    const lmt = Date.parse("1883-11-18T16:59:59Z");
    expect(zoneOffset(zone, lmt)).toBe(-17_762_000);
    expect(zoneOffset(zone, lmt)).toBe(offsetOf(zone, lmt));
  });

  it("reads offsets and formats New York at the lower Date limit", () => {
    const lo = -8.64e15;
    const zone = "America/New_York";
    expect(intlOffset(zone, lo)).toBe(offsetOf(zone, lo));
    expect(zoneOffset(zone, lo)).toBe(offsetOf(zone, lo));
    expect(timeValueFormatter("second", zone, "en-US")(lo)).toBe(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).format(lo),
    );
  });

  it.each(["day", "month", "quarter", "year"] as const)(
    "holds an unrepresentable %s floor at Date's first midnight",
    (unit) => {
      const step = unit === "day" ? 30 : 1;
      const t = floorTime(
        -8.64e15 + DAY,
        { unit, step, duration: step * TIME_UNIT_MS[unit] },
        "America/New_York",
      );
      expect(toWall("America/New_York", t)).toBe(-8.64e15);
    },
  );

  it.each(
    // Date's first day is April 20; 30 days later is May 20.
    [0, 1, 30].flatMap((after) => [1, 10, 60, 365].map((days) => [after, days] as const)),
  )("renders a New York axis %i days after Date's minimum over %i days", (after, days) => {
    const lo = -8.64e15 + after * DAY;
    const zone = "America/New_York";
    const hi = lo + days * DAY;
    const nice = niceTimeDomain(lo, hi, 6, zone);
    expect(nice.every(Number.isFinite)).toBe(true);
    expect(nice[0]).toBeGreaterThanOrEqual(-8.64e15);
    expect(nice[0]).toBeLessThanOrEqual(lo);
    expect(nice[1]).toBeGreaterThanOrEqual(hi);
    const ticks = bottom(chart([lo, hi], { timeZone: zone })).ticks;
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.every((tick) => Number.isFinite(tick.value) && tick.value >= lo)).toBe(true);
    expect(ticks.filter((tick) => tick.label !== "").length).toBeGreaterThan(1);
    if (days === 60) {
      // Week arithmetic works even when the first wall boundary is before Date's limit.
      for (const tick of ticks) expect(new Date(toWall(zone, tick.value)).getUTCDay()).toBe(1);
    }
    const data = table({ t: time([lo, hi]), v: [1, 2] });
    expect(
      renderToSVG({
        width: 640,
        height: 300,
        locale: "en-US",
        timeZone: zone,
        marks: [line(data, { x: "t", y: "v" })],
      }),
    ).not.toMatch(/NaN|Infinity/);
  });

  it.each([1, 60, 365])("renders a %i-day Tokyo axis ending at Date's maximum", (days) => {
    const hi = 8.64e15;
    const lo = hi - days * DAY;
    const zone = "Asia/Tokyo";
    const nice = niceTimeDomain(lo, hi, 6, zone);
    expect(nice.every(Number.isFinite)).toBe(true);
    expect(nice[0]).toBeLessThanOrEqual(lo);
    expect(nice[1]).toBe(hi);
    for (const unit of ["day", "week", "month", "quarter", "year"] as const) {
      const ticks = timeTicks(lo, hi, { unit, step: 1, duration: TIME_UNIT_MS[unit] }, zone);
      expect(ticks.length).toBeLessThanOrEqual(days + 1);
      expect(ticks.every((t, i) => t >= lo && t <= hi && (i === 0 || t > ticks[i - 1]!))).toBe(
        true,
      );
      if (unit === "day") expect(ticks).toHaveLength(days);
    }
    expect(bottom(chart([lo, hi], { timeZone: zone })).ticks.length).toBeGreaterThan(1);
    const data = table({ t: time([lo, hi]), v: [1, 2] });
    expect(
      renderToSVG({
        width: 640,
        height: 300,
        locale: "en-US",
        timeZone: zone,
        marks: [line(data, { x: "t", y: "v" })],
      }),
    ).not.toMatch(/NaN|Infinity/);
  });
});
