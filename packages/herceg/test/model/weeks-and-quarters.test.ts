// The day weeks start on (the chart's `weekStart`), for everything that
// counts weeks, and quarters as a calendar unit: ticks, line breaks,
// calendar heatmaps, and time bins.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { toWall } from "../../src/format/zone.ts";
import { axis, type Ticks } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import { chooseInterval, floorTime, type TimeUnit, timeTicks } from "../../src/scale/time.ts";
import type { AxisGuide, LineGeometry, Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec, Weekday } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";
import { xScale, yScale } from "../helpers/scales.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const utc = (y: number, m = 0, d = 1) => Date.UTC(y, m, d);

function build(config: ChartConfig, width = 640, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const bottom = (scene: Scene) =>
  scene.panels[0]!.axes.find((a: AxisGuide) => a.side === "bottom")!.ticks;
/** The x ticks' values and labels (blank labels kept), as drawn. */
const ticksOf = (scene: Scene) => ({
  values: bottom(scene).map((t) => t.value),
  labels: bottom(scene).map((t) => t.label),
});

/** A line over one point a day from `from`, `count` days. */
const daily = (from: number, count: number) => {
  const at = Array.from({ length: count }, (_, i) => from + i * DAY);
  return line(table({ at: time(at), v: at.map((_, i) => i % 5) }), { x: "at", y: "v" });
};

/** Day of the week of a tick's wall time in `zone`, 0 for Sunday. */
const weekday = (t: number, zone = "UTC") => new Date(toWall(zone, t)).getUTCDay();
/** Whether a tick is at a midnight in `zone`. */
const midnight = (t: number, zone = "UTC") => toWall(zone, t) % DAY === 0;

describe("weekStart", () => {
  // Novi's request 52: weekly bars whose buckets start on Sundays.
  const sundays = [utc(2025, 0, 5), utc(2025, 0, 12), utc(2025, 0, 19), utc(2025, 0, 26)];
  const weekly = table({
    at: time(Float64Array.from(sundays)),
    n: Float64Array.from([1, 2, 3, 4]),
  });
  const forms: (Ticks | undefined)[] = [
    undefined,
    { every: "week" },
    { finest: "week" },
    { every: { unit: "week" } },
  ];
  const labels = (ticks: Ticks | undefined, weekStart?: ChartSpec["weekStart"]) => {
    const svg = renderToSVG({
      width: 640,
      height: 300,
      timeZone: "UTC",
      ...(weekStart ? { weekStart } : {}),
      marks: [bar(weekly, { x: "at", y: "n" })],
      x: { ...(ticks ? { ticks } : {}), format: { time: "%a %b %-d" } },
    });
    return [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)]
      .map((m) => m[1]!)
      .filter((t) => /^[A-Z][a-z]{2} [A-Z]/.test(t));
  };

  contractTest(
    "ticks.week-start",
    () => {
      for (const ticks of forms) {
        expect(labels(ticks, "sun")).toEqual([
          "Sun Jan 5",
          "Sun Jan 12",
          "Sun Jan 19",
          "Sun Jan 26",
        ]);
        // Mondays by default.
        expect(labels(ticks)).toEqual(["Mon Jan 6", "Mon Jan 13", "Mon Jan 20", "Mon Jan 27"]);
      }
    },
    "puts week ticks of every form on the day weeks start on",
  );

  it("counts steps of weeks from the day weeks start on, the same as a view pans", () => {
    const steps = (from: number, to: number, weekStart: Weekday) =>
      ticksOf(
        build({
          weekStart,
          x: { domain: [from, to], ticks: { every: "2 weeks" } },
          marks: [daily(from, 10)],
        }).scene,
      ).values;
    for (const weekStart of ["sun", "wed", "sat"] as const) {
      const index = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(weekStart);
      const first = steps(utc(2025, 0, 1), utc(2025, 2, 1), weekStart);
      const panned = steps(utc(2025, 0, 20), utc(2025, 2, 20), weekStart);
      expect(first.length).toBeGreaterThan(2);
      for (const t of [...first, ...panned]) {
        expect([weekday(t), midnight(t)]).toEqual([index, true]);
      }
      // Ticks both views show are the same ticks.
      const shared = first.filter((t) => t >= utc(2025, 0, 20));
      expect(panned.slice(0, shared.length)).toEqual(shared);
      // Two weeks apart, before 1970 too.
      const old = steps(utc(1969, 10, 1), utc(1970, 1, 1), weekStart);
      expect(new Set(old.slice(1).map((t, i) => t - old[i]!))).toEqual(new Set([2 * WEEK]));
      expect(old.every((t) => weekday(t) === index)).toBe(true);
    }
  });

  it("thins automatic week ticks to steps of weeks from the day weeks start on", () => {
    // Sixty days on a narrow axis: weeks do not fit, steps of them do.
    const narrow = build(
      { weekStart: "sun", x: { ticks: { finest: "week" } }, marks: [daily(utc(2025, 0, 1), 60)] },
      260,
    ).scene;
    const { values, labels } = ticksOf(narrow);
    const step = values[1]! - values[0]!;
    expect(step / WEEK).toBeGreaterThan(1);
    expect(values.every((t) => weekday(t) === 0)).toBe(true);
    // Counted from a Sunday, 1970-01-04.
    expect(values.every((t) => ((t - utc(1970, 0, 4)) / step) % 1 === 0)).toBe(true);
    expect(labels.every((label) => label !== "")).toBe(true);
  });

  it("puts week ticks on local midnights of the day asked for across a clock change", () => {
    // New York's clocks spring forward on Sunday, March 9, 2025, and fall back on November 2.
    const zone = "America/New_York";
    for (const [from, days] of [
      [utc(2025, 1, 10), 50],
      [utc(2025, 9, 6), 50],
    ] as const) {
      for (const ticks of [{ every: "week" }, { finest: "week" }] as const) {
        const { values } = ticksOf(
          build({ timeZone: zone, weekStart: "sun", x: { ticks }, marks: [daily(from, days)] }, 900)
            .scene,
        );
        expect(values.length).toBeGreaterThan(4);
        for (const t of values) expect([weekday(t, zone), midnight(t, zone)]).toEqual([0, true]);
        // A week across the change is an hour shorter or longer than seven days.
        const gaps = new Set(values.slice(1).map((t, i) => t - values[i]!));
        expect([...gaps].some((gap) => gap !== WEEK)).toBe(true);
      }
    }
  });

  contractTest(
    "line.break-by.week-start",
    () => {
      // Twenty-one days from Wednesday, January 1, 2025.
      const config = (weekStart?: ChartSpec["weekStart"]) => ({
        ...(weekStart ? { weekStart } : {}),
        marks: [
          line(
            table({
              at: time(Array.from({ length: 21 }, (_, i) => utc(2025, 0, 1) + i * DAY)),
              v: Array.from({ length: 21 }, (_, i) => i),
            }),
            { x: "at", y: "v", continuity: { breakBy: "week" } },
          ),
        ],
      });
      const firsts = (weekStart?: ChartSpec["weekStart"]) => {
        const { model, scene } = build(config(weekStart));
        const path = (scene.panels[0]!.marks[0] as LineGeometry).path;
        const x = xScale(model)!;
        return path.starts.map((start) => Math.round(x.invert(path.coords[start * 2]!) / DAY));
      };
      // Runs start on the first day and then on each Sunday (Jan 5, 12, 19) or Monday.
      const day = (d: number) => utc(2025, 0, d) / DAY;
      expect(firsts("sun")).toEqual([day(1), day(5), day(12), day(19)]);
      expect(firsts()).toEqual([day(1), day(6), day(13), day(20)]);
    },
    "breaks lines at the starts of weeks on the day the chart's weeks start on",
  );

  contractTest(
    "heatmap.calendar.week-start.chart",
    () => {
      const days = table({
        day: time(Array.from({ length: 14 }, (_, i) => utc(2026, 0, 1) + i * DAY)),
        n: Array.from({ length: 14 }, (_, i) => i),
      });
      const rows = (config: ChartConfig) => yScale(build(config).model)!.categories;
      const domain = (config: ChartConfig) => xScale(build(config).model)!.domain;
      const of = (own?: "mon" | "wed") =>
        heatmap(days, { date: "day", color: "n", ...(own ? { weekStart: own } : {}) });
      // The chart's weeks, where the heatmap gives none.
      expect(rows({ weekStart: "sun", marks: [of()] })).toEqual([
        "Sun",
        "Mon",
        "Tue",
        "Wed",
        "Thu",
        "Fri",
        "Sat",
      ]);
      expect(domain({ weekStart: "sun", marks: [of()] })).toEqual([
        utc(2025, 11, 28),
        utc(2026, 0, 18),
      ]);
      // The heatmap's own over the chart's.
      expect(rows({ weekStart: "sun", marks: [of("wed")] })?.[0]).toBe("Wed");
      expect(rows({ marks: [of()] })?.[0]).toBe("Mon");
    },
    "lays calendar weeks out from the chart's weekStart unless the heatmap gives one",
  );

  it("bins times by weeks from the day weeks start on", () => {
    // Forty days from Wednesday, January 1, 2025, in weekly bins.
    const at = Array.from({ length: 40 }, (_, i) => utc(2025, 0, 1) + i * DAY);
    const binned = (weekStart?: ChartSpec["weekStart"]) =>
      build({
        ...(weekStart ? { weekStart } : {}),
        marks: [histogram(table({ at: time(at) }), { x: "at" })],
      }).model;
    const edges = (weekStart?: ChartSpec["weekStart"]) =>
      binned(weekStart)
        .series()
        .flatMap((s) => [...(s.x as Float64Array)]);
    // Bins start on the Sunday (Monday) before the first day, a week apart.
    const sundays = edges("sun");
    expect(sundays.length).toBeGreaterThan(4);
    expect(xScale(binned("sun"))!.domain[0]).toBe(utc(2024, 11, 29));
    expect(xScale(binned())!.domain[0]).toBe(utc(2024, 11, 30));
    expect(new Set(sundays.slice(1).map((x, i) => x - sundays[i]!))).toEqual(new Set([WEEK]));
    expect(
      new Set(
        edges()
          .slice(1)
          .map((x, i) => x - edges()[i]!),
      ),
    ).toEqual(new Set([WEEK]));
  });

  it("follows a weekStart changed on update: ticks, bins, and calendars", () => {
    const days = Array.from({ length: 40 }, (_, i) => utc(2025, 0, 1) + i * DAY);
    const binned = (weekStart: Weekday): ChartConfig => ({
      locale: "en-US",
      timeZone: "UTC",
      legend: false,
      weekStart,
      x: { ticks: { every: "week" } },
      marks: [histogram(table({ at: time(days) }), { x: "at" })],
    });
    const bins = build(binned("mon")).model;
    const weekdays = () => new Set(ticksOf(bins.scene(estimateText)).values.map((t) => weekday(t)));
    expect(weekdays()).toEqual(new Set([1]));
    expect(xScale(bins)!.domain[0]).toBe(utc(2024, 11, 30));
    bins.update(binned("sun"));
    expect(weekdays()).toEqual(new Set([0]));
    expect(xScale(bins)!.domain[0]).toBe(utc(2024, 11, 29));
    const cells = table({ day: time(days), n: days.map((_, i) => i) });
    const calendar = (weekStart: Weekday): ChartConfig => ({
      locale: "en-US",
      timeZone: "UTC",
      legend: false,
      weekStart,
      marks: [heatmap(cells, { date: "day", color: "n" })],
    });
    const heat = build(calendar("mon")).model;
    expect(yScale(heat)!.categories?.[0]).toBe("Mon");
    heat.update(calendar("sun"));
    heat.scene(estimateText);
    expect(yScale(heat)!.categories?.[0]).toBe("Sun");
  });

  it("gives tick functions the day weeks start on", () => {
    const seen: string[] = [];
    build({
      weekStart: "fri",
      x: {
        ticks: (context) => {
          seen.push(context.weekStart);
          return [];
        },
      },
      marks: [daily(utc(2025, 0, 1), 20)],
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(["fri"]));
  });

  contractTest(
    "chart.week-start.refused",
    () => {
      const days = '"mon", "tue", "wed", "thu", "fri", "sat", or "sun"';
      expect(() =>
        build({ weekStart: "sunday" as never, marks: [daily(utc(2025, 0, 1), 10)] }),
      ).toThrow(`chart weekStart: expected ${days}; received "sunday"`);
      expect(() => validateSpec({ weekStart: "Sun", marks: [] })).toThrow(
        `weekStart: expected "mon", "tue", "wed", "thu", "fri", "sat", or "sun"; received "Sun"`,
      );
      expect(() =>
        build({
          marks: [
            heatmap(table({ day: time([0]), n: [1] }), {
              date: "day",
              color: "n",
              weekStart: "sunday" as never,
            }),
          ],
        }),
      ).toThrow(`heatmap weekStart: expected ${days}; received "sunday"`);
    },
    "refuses a weekStart that is not a day, listing the days",
  );

  it("round-trips through a spec", () => {
    const { config } = loadSpec({
      weekStart: "sun",
      data: { w: { columns: { at: { type: "time", values: sundays } } } },
      marks: [{ type: "point", data: "w", x: "at", y: "at" }],
    } as never);
    expect(config.weekStart).toBe("sun");
  });
});

describe("quarters", () => {
  /** A line over one point on the first of each month from `from`, `count` months. */
  const monthly = (from: [number, number], count: number) => {
    const at = Array.from({ length: count }, (_, i) => utc(from[0], from[1] + i));
    return line(table({ at: time(at), v: at.map((_, i) => i % 4) }), { x: "at", y: "v" });
  };
  const quarterStart = (t: number) => {
    const d = new Date(t);
    return d.getUTCDate() === 1 && d.getUTCMonth() % 3 === 0 && t % DAY === 0;
  };

  contractTest(
    "ticks.quarter",
    () => {
      const at = (ticks: Ticks, width = 900) =>
        ticksOf(build({ x: { ticks }, marks: [monthly([2024, 1], 30)] }, width).scene);
      const every = at({ every: "quarter" });
      expect(every.values.every(quarterStart)).toBe(true);
      expect(every.values[0]).toBe(utc(2024, 3));
      expect(every.labels.slice(0, 5)).toEqual(["Q2 2024", "Q3", "Q4", "Q1 2025", "Q2"]);
      expect(at({ every: { unit: "quarter" } }).values).toEqual(every.values);
      // Two quarters: January and July; three: January and October, again from each January.
      expect(at({ every: "2 quarters" }).values.map((t) => new Date(t).getUTCMonth())).toEqual([
        6, 0, 6, 0, 6,
      ]);
      expect(at({ every: { unit: "quarter", step: 3 } }).values).toEqual([
        utc(2024, 9),
        utc(2025),
        utc(2025, 9),
        utc(2026),
      ]);
      const finest = at({ finest: "quarter" });
      expect(finest.values.every(quarterStart)).toBe(true);
      expect(finest.labels[0]).toMatch(/^Q\d 2024$/);
    },
    "ticks quarter starts in every form, labeled as quarters",
  );

  it("ticks automatic weeks, months, and years on their own floors, the same as a view pans", () => {
    const days: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    const coarse: TimeUnit[] = ["week", "month", "year"];
    for (const zone of ["UTC", "America/New_York"])
      for (const weekStart of days)
        for (const span of [30, 90, 200, 400, 900, 1500, 4000].map((n) => n * DAY))
          for (const count of [3, 5, 8, 12])
            for (const finest of [undefined, "week", "quarter"] as const) {
              const interval = chooseInterval(span, count, finest);
              if (!coarse.includes(interval.unit)) continue;
              const from = utc(1968, 10, 3);
              const ticks = timeTicks(from, from + span, interval, zone, weekStart);
              for (const t of ticks) expect(floorTime(t, interval, zone, weekStart)).toBe(t);
              // A view panned by a third of its span keeps the ticks they share.
              const panned = timeTicks(from + span / 3, from + span, interval, zone, weekStart);
              expect(panned).toEqual(ticks.filter((t) => t >= from + span / 3));
            }
  });

  it("keeps automatic ticks on months, and writes those no finer than quarters as quarters", () => {
    const months = /^((Jan|Apr|Jul|Oct)( \d{4})?|\d{4})$/;
    const quarters = /^Q[1-4]( \d{4})?$/;
    for (const years of [2, 3, 4]) {
      const marks = [monthly([2023, 0], 12 * years)];
      // Automatic ticks of a few years step by months, named as months.
      const automatic = ticksOf(build({ marks }, 1200).scene);
      expect(automatic.values.every(quarterStart)).toBe(true);
      expect(automatic.labels.every((l) => months.test(l) || l === "")).toBe(true);
      // No finer than quarters: quarters where they fit, years where not.
      const wide = ticksOf(build({ x: { ticks: { finest: "quarter" } }, marks }, 1200).scene);
      expect(wide.values.every(quarterStart)).toBe(true);
      expect(wide.labels.filter((l) => /^Q1 \d{4}$/.test(l)).length).toBeGreaterThanOrEqual(years);
      expect(wide.labels.every((l) => quarters.test(l) || l === "")).toBe(true);
      const narrow = ticksOf(build({ x: { ticks: { finest: "quarter" } }, marks }, 240).scene);
      expect(narrow.values.every((t) => new Date(t).getUTCMonth() === 0)).toBe(true);
      expect(narrow.labels.every((l) => /^\d{4}$/.test(l) || l === "")).toBe(true);
    }
    // Listed axes and their layers, and axes with breaks, write them alike.
    for (const guides of [
      [axis({ scale: "x", ticks: { finest: "quarter" } })],
      [
        axis({
          scale: "x",
          layers: [{ id: "q", ticks: { finest: "quarter" }, labels: { row: 1 } }],
        }),
      ],
    ]) {
      const svg = renderToSVG({
        width: 640,
        height: 300,
        timeZone: "UTC",
        locale: "en-US",
        guides,
        marks: [monthly([2024, 0], 24)],
      });
      const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
      expect(texts.join(" · ")).toContain("Q1 2024 · Q2 · Q3 · Q4 · Q1 2025");
    }
    const broken = renderToSVG({
      width: 1200,
      height: 300,
      timeZone: "UTC",
      locale: "en-US",
      x: { breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]), ticks: { finest: "quarter" } },
      marks: [monthly([2024, 0], 24)],
    });
    const written = [...broken.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
    expect(written.filter((l) => /^Q/.test(l))).toEqual([
      "Q1 2024",
      "Q2",
      "Q3",
      "Q4",
      "Q1 2025",
      "Q2",
      "Q3",
      "Q4",
    ]);
    expect(written.some((l) => /^(Jan|Apr|Jul|Oct)/.test(l))).toBe(false);
  });

  it("thins quarter ticks to every other quarter rather than meeting labels", () => {
    // Three years with quarters as the finest unit, at a width too narrow for each.
    const { values, labels } = ticksOf(
      build({ x: { ticks: { finest: "quarter" } }, marks: [monthly([2024, 0], 36)] }, 380).scene,
    );
    expect(values.every(quarterStart)).toBe(true);
    const steps = new Set(values.slice(1).map((t, i) => Math.round((t - values[i]!) / (30 * DAY))));
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(6);
    expect(labels.every((label) => /^(Q[13]( \d{4})?|\d{4})$/.test(label))).toBe(true);
  });

  it("writes the year of the first quarter label, and %q in patterns", () => {
    const { labels } = ticksOf(
      build({ x: { ticks: { every: "quarter" } }, marks: [monthly([2024, 4], 12)] }, 900).scene,
    );
    expect(labels).toEqual(["Q3 2024", "Q4", "Q1 2025", "Q2"]);
    const patterned = ticksOf(
      build(
        {
          x: { ticks: { every: "quarter" }, format: { time: "Q%q '%y" } },
          marks: [monthly([2024, 4], 12)],
        },
        900,
      ).scene,
    );
    expect(patterned.labels).toEqual(["Q3 '24", "Q4 '24", "Q1 '25", "Q2 '25"]);
  });

  it("labels values about three months apart by months, not quarters", () => {
    const { labels } = ticksOf(
      build({
        x: { ticks: { values: [utc(2024, 1), utc(2024, 4), utc(2024, 7)] } },
        marks: [monthly([2024, 0], 10)],
      }).scene,
    );
    expect(labels).toEqual(["Feb 2024", "May", "Aug"]);
  });

  contractTest(
    "line.break-by.quarter",
    () => {
      const { model, scene } = build({
        marks: [
          line(
            table({
              at: time(Array.from({ length: 10 }, (_, i) => utc(2024, 1 + i))),
              v: Array.from({ length: 10 }, (_, i) => i),
            }),
            { x: "at", y: "v", continuity: { breakBy: "quarter" } },
          ),
        ],
      });
      const path = (scene.panels[0]!.marks[0] as LineGeometry).path;
      const x = xScale(model)!;
      const firsts = path.starts.map((start) => x.invert(path.coords[start * 2]!));
      // From February, then each quarter's first month: April, July, October.
      expect(firsts.map((t) => new Date(Math.round(t / DAY) * DAY).getUTCMonth())).toEqual([
        1, 3, 6, 9,
      ]);
    },
    "breaks lines at the starts of quarters",
  );

  contractTest(
    "ticks.quarter.refused",
    () => {
      const marks = [monthly([2024, 0], 12)];
      const fiscal =
        'quarters start in January; for fiscal quarters step by "3 months" with fiscal, and write them with format: { time: "Q%q %Y", fiscal }';
      expect(() =>
        build({ x: { ticks: { every: "quarter", fiscal: { start: 4 } } }, marks }),
      ).toThrow(`x.ticks.fiscal: ${fiscal}`);
      expect(() =>
        validateSpec({
          marks: [],
          x: { type: "time", ticks: { every: "2 quarters", fiscal: { start: 4 } } },
        }),
      ).toThrow(`x.ticks.fiscal: ${fiscal}`);
      // Unknown units list quarters among those there are.
      expect(() => build({ x: { ticks: { every: "quarters of a year" } }, marks })).toThrow(
        '("hour", "day", "week", "month", "quarter", "year")',
      );
      expect(() =>
        validateSpec({ marks: [], x: { type: "time", ticks: { finest: "qtr" } } }),
      ).toThrow('"month", "quarter", "year"');
    },
    "refuses fiscal years beside quarter steps, and names quarters among the units",
  );
});
