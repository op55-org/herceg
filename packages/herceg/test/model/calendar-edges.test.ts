import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { numberFormatter, timeFormatter } from "../../src/format/format.ts";
import { timePattern } from "../../src/format/patterns.ts";
import { toWall, zoneOffset } from "../../src/format/zone.ts";
import { estimateText } from "../../src/layout/text.ts";
import { placeCalendar } from "../../src/marks/heatmap-calendar.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import { niceTimeDomain, TIME_UNIT_MS, timeTicks } from "../../src/scale/time.ts";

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
  it("ticks and labels years 50 to 150 on an automatic time axis", () => {
    const ticks = bottom(chart([at("0050-01-01"), at("0150-01-01")])).ticks;
    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks[0]!.value).toBe(at("0050-01-01"));
    expect(ticks.at(-1)!.value).toBe(at("0150-01-01"));
    for (const tick of ticks)
      expect(tick.label).toBe(String(new Date(tick.value).getUTCFullYear()));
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
    expect(calendar.bands.across.labels[calendar.rows.across[0]!]).toBe("Sat");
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

  it.each([
    [0, 1],
    [0, 60],
    [1, 365],
  ])("renders a New York axis %i days after Date's minimum over %i days", (after, days) => {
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

  it.each([1, 365])("renders a %i-day Tokyo axis ending at Date's maximum", (days) => {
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
