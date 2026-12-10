// A time axis says which year and which day it shows: its first label is
// written whole, a lone tick as finely as its value needs.

import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { timeTickLabels, timeValueFormatter, wholeFirst } from "../../src/format/format.ts";
import { axis } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { type AxisContext, labelsMeet, planAxis } from "../../src/model/axis.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { type TimeInterval, TimeScale } from "../../src/scale/time.ts";
import type { AxisGuide, Scene } from "../../src/scene/scene.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { LIGHT } from "../../src/theme.ts";

const utc = (y: number, m = 0, d = 1, h = 0, min = 0, s = 0, ms = 0) =>
  Date.UTC(y, m, d, h, min, s, ms);
const size = { width: 480, height: 300, timeZone: "UTC", locale: "en-US" } as const;

/** The x labels of a static SVG, as Novi reads them: the texts centered under their ticks. */
const xLabels = (svg: string) =>
  [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)]
    .filter((m) => /text-anchor="middle"/.test(m[1]!))
    .map((m) => m[2]!.replace(/<[^>]+>/g, ""));

function sceneOf(config: ChartConfig, width = 480, height = 300): Scene {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return model.scene(estimateText);
}
const axisOf = (scene: Scene, side: AxisGuide["side"]) =>
  scene.panels[0]!.axes.find((a) => a.side === side)!;
const labelsOf = (scene: Scene, side: AxisGuide["side"] = "bottom") =>
  axisOf(scene, side).ticks.map(({ label }) => label);

const context = (zone = "UTC", extra: Partial<AxisContext> = {}): AxisContext => ({
  type: "time",
  spec: undefined,
  zone,
  locale: "en-US",
  ...extra,
});
/** The plain labels of `ticks` on a scale over `domain` for `count`: as every label but the first is written. */
const plainOf = (domain: [number, number], count: number, zone = "UTC") => {
  const scale = new TimeScale(domain, [0, 100 * count], zone);
  return timeTickLabels(scale.ticks(count), scale.interval(count), zone, "en-US");
};

describe("Novi's cases", () => {
  it("say the year of months, and of a lone month, and the day of hours", () => {
    const bars = (list: number[], y = 2026) =>
      xLabels(
        renderToSVG({
          ...size,
          marks: [
            bar(table({ x: time(list.map((m) => utc(y, m))), v: list.map((_, i) => i + 1) }), {
              x: "x",
              y: "v",
            }),
          ],
        }),
      );
    expect(bars([1, 2, 3, 4], 2024)).toEqual(["Feb 2024", "Mar", "Apr", "May"]);
    // One bar of January: the month and its year, not a year.
    expect(bars([0])).toEqual(["Jan 2026"]);
    expect(bars([2])).toEqual(["Mar 2026"]);
    const hours = time([9, 10, 11, 12].map((h) => utc(2024, 2, 10, h)));
    const svg = renderToSVG({
      ...size,
      marks: [line(table({ x: hours, v: [1, 2, 3, 4] }), { x: "x", y: "v" })],
    });
    expect(xLabels(svg)).toEqual(["Mar 10, 2024, 09:00", "10:00", "11:00", "12:00"]);
  });

  it("tick one bar where it stands, along x and along y alike", () => {
    // A lone bar's slot pads its domain by half a millisecond each side; y,
    // rounded (nice) by default, once ticked the instants either side.
    const t = table({ at: time([utc(2026)]), v: [4] });
    for (const format of [{}, { format: { time: "%b %Y" } }]) {
      const along = (orient: "x" | "y") =>
        sceneOf(
          orient === "x"
            ? { x: format, marks: [bar(t, { x: "at", y: "v" })] }
            : { y: format, marks: [bar(t, { y: "at", x: "v", orient: "y" })] },
        );
      const x = axisOf(along("x"), "bottom");
      const y = axisOf(along("y"), "left");
      expect(x.ticks.map(({ value }) => value)).toEqual([utc(2026)]);
      expect(y.ticks.map(({ value }) => value)).toEqual([utc(2026)]);
      expect(x.ticks.map(({ label }) => label)).toEqual(["Jan 2026"]);
      expect(y.ticks.map(({ label }) => label)).toEqual(["Jan 2026"]);
    }
  });
});

describe("the first label", () => {
  // Each unit in a view without its larger unit's boundary, and in one starting on it.
  const views: [string, [number, number], number, string, string][] = [
    ["years", [utc(2010), utc(2030)], 5, "2010", "2010"],
    ["months", [utc(2024, 1), utc(2024, 4)], 4, "Feb 2024", "Feb"],
    ["months from January", [utc(2024, 0), utc(2024, 3)], 4, "Jan 2024", "2024"],
    ["weeks", [utc(2024, 2, 4), utc(2024, 3, 1)], 4, "Mar 4, 2024", "Mar 4"],
    ["days", [utc(2024, 2, 3), utc(2024, 2, 9)], 4, "Mar 3, 2024", "Mar 3"],
    ["days from the first", [utc(2024, 2, 1), utc(2024, 2, 7)], 4, "Mar 1, 2024", "Mar"],
    ["hours", [utc(2024, 2, 10, 9), utc(2024, 2, 10, 12)], 4, "Mar 10, 2024, 09:00", "09:00"],
    [
      "hours from midnight",
      [utc(2024, 2, 10), utc(2024, 2, 10, 18)],
      4,
      "Mar 10, 2024, 00:00",
      "Mar 10",
    ],
    ["minutes", [utc(2024, 2, 10, 9), utc(2024, 2, 10, 9, 20)], 5, "Mar 10, 2024, 09:00", "09:00"],
    [
      "seconds",
      [utc(2024, 2, 10, 9, 0, 5), utc(2024, 2, 10, 9, 0, 25)],
      5,
      "Mar 10, 2024, 09:00:05",
      "09:00:05",
    ],
    [
      "milliseconds",
      [utc(2024, 2, 10, 9, 0, 0, 200), utc(2024, 2, 10, 9, 0, 0, 800)],
      4,
      "Mar 10, 2024, 09:00:00.200",
      "09:00:00.200",
    ],
    // Within a day, a tick on a coarser boundary keeps its own label's precision.
    [
      "milliseconds from a minute",
      [utc(2024, 2, 10, 9), utc(2024, 2, 10, 9, 0, 0, 600)],
      4,
      "Mar 10, 2024, 09:00",
      "09:00",
    ],
  ];

  it.each(views)("is written whole on an axis of %s", (_, domain, count, whole, plain) => {
    const plan = planAxis(context(), domain, [0, 100 * count], count);
    const plains = plainOf(domain, count);
    expect(plains[0]).toBe(plain);
    expect(plan.labels[0]).toBe(whole);
    // The rest as they were, and the plan remembers the first as written plain.
    expect(plan.labels.slice(1)).toEqual(plains.slice(1));
    expect(plan.lead).toBe(plain);
  });

  it("names a lone tick as finely as its value needs, from its month down", () => {
    const lone = (
      t: number,
      interval: TimeInterval = { unit: "millisecond", step: 1, duration: 1 },
    ) => wholeFirst([t], timeTickLabels([t], interval, "UTC"), interval, "UTC", "en-US")[0];
    expect(lone(utc(2026))).toBe("Jan 2026");
    expect(lone(utc(2026, 2))).toBe("Mar 2026");
    expect(lone(utc(2026, 2, 10))).toBe("Mar 10, 2026");
    expect(lone(utc(2026, 2, 10, 9, 30))).toBe("Mar 10, 2026, 09:30");
    expect(lone(utc(2026, 2, 10, 9, 30, 5))).toBe("Mar 10, 2026, 09:30:05");
    // A lone tick of a yearly axis is its year.
    expect(lone(utc(2026), { unit: "year", step: 1, duration: 365 * 86_400_000 })).toBe("2026");
    // An empty axis writes nothing.
    expect(wholeFirst([], [], { unit: "day", step: 1, duration: 86_400_000 }, "UTC")).toEqual([]);
  });

  it("follows the first tick in view as the axis pans, the rest as they were", () => {
    const hour = 3_600_000;
    let interval: number | undefined;
    for (let k = 0; k <= 8; k++) {
      const from = utc(2024, 2, 10, 20) + (k * hour) / 4;
      const domain: [number, number] = [from, from + 8 * hour];
      const plan = planAxis(context(), domain, [0, 600], 6);
      const plains = plainOf(domain, 6);
      const steps = plan.ticks.slice(1).map((t, i) => t - plan.ticks[i]!);
      interval ??= steps[0];
      expect(new Set(steps)).toEqual(new Set([interval]));
      expect(plan.labels[0]).toBe(timeValueFormatter("minute", "UTC", "en-US")(plan.ticks[0]!));
      expect(plan.labels.slice(1)).toEqual(plains.slice(1));
    }
  });

  it("writes wall time in the chart's zone, and judges a repeated hour before writing it whole", () => {
    const zone = "America/New_York";
    // Clocks spring forward at 02:00 on Mar 10, 2024: 01:00, 03:00, 04:00.
    const spring = planAxis(context(zone), [utc(2024, 2, 10, 6), utc(2024, 2, 10, 9)], [0, 400], 4);
    expect(spring.labels).toEqual(["Mar 10, 2024, 01:00", "03:00", "04:00", "05:00"]);
    // They fall back at 02:00 on Nov 3, 2024: 01:00 twice, the second left blank.
    const fall = planAxis(context(zone), [utc(2024, 10, 3, 5), utc(2024, 10, 3, 8)], [0, 400], 4);
    expect(fall.ticks).toHaveLength(4);
    expect(fall.labels).toEqual(["Nov 3, 2024, 01:00", "", "02:00", "03:00"]);
    // Tokyo's day began nine hours before UTC's.
    const tokyo = planAxis(
      context("Asia/Tokyo"),
      [utc(2024, 2, 9, 15), utc(2024, 2, 9, 18)],
      [0, 400],
      4,
    );
    expect(tokyo.labels[0]).toBe("Mar 10, 2024, 00:00");
  });

  it("leaves labels a format writes as it writes them", () => {
    const formatted = planAxis(
      context("UTC", { spec: { format: { month: "short" } } }),
      [utc(2024, 1), utc(2024, 4)],
      [0, 400],
      4,
    );
    expect(formatted.labels).toEqual(["Feb", "Mar", "Apr", "May"]);
    expect(formatted.lead).toBeUndefined();
  });
});

describe("labels it meets", () => {
  const PAINT = LIGHT.style.tickLabel;
  const meets = labelsMeet([PAINT], estimateText, true);

  it("are left blank where it meets them only for being whole, the interval kept", () => {
    // 200 ms apart over 600 px: "09:00:00.200" fits beside its neighbours,
    // "Mar 10, 2024, 09:00:00.200" does not.
    const domain: [number, number] = [utc(2024, 2, 10, 9, 0, 0, 200), utc(2024, 2, 10, 9, 0, 1)];
    const plan = planAxis(context("UTC", { meets }), domain, [0, 480], 5);
    const plain = planAxis(context("UTC"), domain, [0, 480], 5);
    expect(plan.ticks).toEqual(plain.ticks);
    expect(plan.labels[0]).toBe("Mar 10, 2024, 09:00:00.200");
    expect(plan.labels[1]).toBe("");
    expect(plan.labels.slice(2)).toEqual(plain.labels.slice(2));
  });

  it("are left blank among chosen ticks, which others meet as given", () => {
    // 09:00 and 200, 400, and 450 ms past it over 200 px: the first, whole,
    // meets the second, which its plain label does not; the last two meet
    // each other as chosen ticks may.
    const start = utc(2024, 2, 10, 9);
    const values = [0, 200, 400, 450].map((ms) => start + ms);
    const interval: TimeInterval = { unit: "millisecond", step: 50, duration: 50 };
    const plain = timeTickLabels(values, interval, "UTC", "en-US");
    const labels = wholeFirst(values, plain, interval, "UTC", "en-US");
    const context: AxisContext = {
      type: "time",
      spec: undefined,
      zone: "UTC",
      locale: "en-US",
      meets,
      plan: () => ({ ticks: values, labels, lead: plain[0] }),
    };
    const plan = planAxis(context, [start, start + 500], [0, 200], 4);
    expect(plan.labels[0]).toBe("Mar 10, 2024, 09:00");
    expect(plan.labels[1]).toBe("");
    expect(plan.labels.slice(2)).toEqual(["09:00:00.400", "09:00:00.450"]);
    // A narrow label the first clears does not end the search: "09:00"
    // stays, "09:00:00.001" past it, which the first meets whole, not plain,
    // is left blank.
    const near = [start - 200, start, start + 1];
    const nearPlain = timeTickLabels(near, interval, "UTC", "en-US");
    const nearLabels = wholeFirst(near, nearPlain, interval, "UTC", "en-US");
    const narrow = planAxis(
      { ...context, plan: () => ({ ticks: near, labels: nearLabels, lead: nearPlain[0] }) },
      [start - 200, start + 200],
      [0, 233],
      4,
    );
    expect(nearPlain).toEqual(["08:59:59.800", "09:00", "09:00:00.001"]);
    expect(narrow.labels).toEqual(["Mar 10, 2024, 08:59:59.800", "09:00", ""]);
  });

  it("are judged as before where the plain labels meet too", () => {
    // Labels too close as written plain: a coarser interval, as without context.
    const domain: [number, number] = [utc(2024, 2, 10, 9), utc(2024, 2, 10, 9, 0, 1)];
    const plan = planAxis(context("UTC", { meets }), domain, [0, 300], 10);
    const steps = plan.ticks.slice(1).map((t, i) => t - plan.ticks[i]!);
    expect(Math.min(...steps)).toBeGreaterThan(100);
    expect(plan.labels.filter((label) => label).length).toBeGreaterThan(1);
  });
});

describe("axes", () => {
  const hours = table({
    t: time(Array.from({ length: 25 }, (_, i) => utc(2026, 8, 28, i))),
    v: Array.from({ length: 25 }, (_, i) => i % 5),
  });
  const marks = [line(hours, { x: "t", y: "v" })];

  it("write chosen ticks' first label whole, and take context: false", () => {
    const every = sceneOf({ marks, guides: [axis({ scale: "x", ticks: { every: "6 hours" } })] });
    expect(labelsOf(every)).toEqual(["Sep 28, 2026, 00:00", "06:00", "12:00", "18:00", "Sep 29"]);
    const values = sceneOf({
      marks,
      guides: [
        axis({ scale: "x", ticks: { values: [utc(2026, 8, 28, 3), utc(2026, 8, 28, 15)] } }),
      ],
    });
    expect(labelsOf(values)[0]).toBe("Sep 28, 2026, 03:00");
    const off = sceneOf({ marks, guides: [axis({ scale: "x", labels: { context: false } })] });
    expect(labelsOf(off)[0]).toBe("Sep 28");
    const on = sceneOf({ marks });
    expect(labelsOf(on)[0]).toBe("Sep 28, 2026, 00:00");
    expect(labelsOf(off).slice(1)).toEqual(labelsOf(on).slice(1));
  });

  it("write their first label whole on every side", () => {
    const across = labelsOf(sceneOf({ marks }));
    const top = sceneOf({ marks, guides: [axis({ scale: "x", place: { side: "top" } })] });
    expect(labelsOf(top, "top")).toEqual(across);
    const down = [line(hours, { y: "t", x: "v", orient: "y" })];
    const left = labelsOf(sceneOf({ marks: down }), "left");
    expect(left[0]).toBe("Sep 28, 2026, 00:00");
    const right = sceneOf({
      marks: down,
      guides: [axis({ scale: "y", place: { side: "right" } })],
    });
    expect(labelsOf(right, "right")).toEqual(left);
  });

  it("write each layer's first label whole, unless the layer says otherwise", () => {
    const layered = (context = true) =>
      sceneOf(
        {
          marks,
          guides: [
            axis({
              scale: "x",
              layers: [{ id: "day", ticks: { every: "day" }, labels: { row: 1, context } }],
            }),
          ],
        },
        600,
        300,
      );
    const texts = (scene: Scene) =>
      (axisOf(scene, "bottom").labelBoxes ?? [])
        .filter((box) => box.layer === "day")
        .map(({ text }) => text);
    expect(texts(layered())).toEqual(["Sep 28, 2026", "Sep 29"]);
    expect(texts(layered(false))).toEqual(["Sep 28", "Sep 29"]);
  });

  it("write the first label as the others are where a room or the chart's edge has no space for it whole", () => {
    // Turned a quarter in 60 px: "Sep 28, 2026, 00:00" is too deep; "Sep 28" fits.
    const turned = sceneOf({
      marks,
      guides: [axis({ scale: "x", room: 60, labels: { rotation: -90 } })],
    });
    expect(labelsOf(turned)[0]).toBe("Sep 28");
    expect(labelsOf(turned).filter((label) => label).length).toBeGreaterThan(1);
    // Crossing the chart's edge under "hide": written plain where that
    // stays inside, beside the y labels.
    const edge = sceneOf({ marks, guides: [axis({ scale: "x", labels: { ends: "hide" } })] });
    expect(labelsOf(edge)[0]).toBe("Sep 28");
    // A y axis of times in a room: written plain, not shortened.
    const down = sceneOf({
      marks: [line(hours, { y: "t", x: "v", orient: "y" })],
      y: { room: 50 },
    });
    expect(labelsOf(down, "left")[0]).toBe("Sep 28");
  });

  it("are refused a context that is not true or false, in specs", () => {
    expect(() =>
      validateSpec({
        marks: [],
        guides: [{ type: "axis", scale: "x", labels: { context: "yes" } }],
      } as never),
    ).toThrow(/guides\[0\]\.labels\.context: expected true or false/);
  });
});
