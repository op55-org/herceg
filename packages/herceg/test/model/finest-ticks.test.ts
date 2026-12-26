// How fine automatic ticks may go (`ticks.finest`): multiples of a step on
// number axes, boundaries of a calendar unit on time axes, thinned on them
// as labels need; and a lone instant's one tick on a fitted time axis.
import { describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { toWall } from "../../src/format/zone.ts";
import { axis, colorbar } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { type ChartConfig, ChartModel, type DrawnRange } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import { linearTicks, niceDomain } from "../../src/scale/ticks.ts";
import {
  type AxisGuide,
  type ColorbarGuide,
  guidesOf,
  type Scene,
  type TextItem,
} from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { contractTest } from "../helpers/contracts.ts";
import { setViewport } from "../helpers/views.ts";

const DAY = 86_400_000;
const utc = (y: number, m = 0, d = 1, h = 0, min = 0) => Date.UTC(y, m, d, h, min);

function build(config: ChartConfig, width = 640, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}
const axisOf = (scene: Scene, side: AxisGuide["side"]) =>
  scene.panels[0]!.axes.find((a) => a.side === side)!;
/** An axis' tick values and labels, as drawn. */
const ticksOf = (scene: Scene, side: AxisGuide["side"] = "bottom") => {
  const { ticks } = axisOf(scene, side);
  return { values: ticks.map((t) => t.value), labels: ticks.map((t) => t.label) };
};
const domainOf = (model: ChartModel, scale: "x" | "y" = "x") =>
  model.panels()[0]!.axes.get(scale)!.plan.scale.domain;

/** The x labels of a static SVG, as Novi reads them: the texts centered under their ticks. */
const xLabels = (svg: string) =>
  [...svg.matchAll(/text-anchor="middle" dominant-baseline="hanging">([^<]*)</g)].map((m) => m[1]);

const points = (x: readonly number[]) =>
  point(table({ x, v: x.map((_, i) => i) }), { x: "x", y: "v" });
const lineOf = (at: readonly number[]) =>
  line(table({ at: time(at), v: at.map((_, i) => i) }), { x: "at", y: "v" });
const months = (from: number, n: number, year = 2025) =>
  Array.from({ length: n }, (_, i) => utc(year, from + i));
const whole = (values: readonly number[]) => values.every((v) => Number.isInteger(v));

describe("a finest step", () => {
  contractTest(
    "ticks.finest.step",
    () => {
      // Novi's quantities 1 to 5, 640 px wide.
      const t = table({ q: [1, 2, 3, 4, 5], v: [3, 5, 4, 6, 2] });
      const labels = (x: ChartConfig["x"]) =>
        xLabels(
          renderToSVG({ width: 640, height: 300, x, marks: [point(t, { x: "q", y: "v" })] }),
        ).join(" · ");
      expect(labels({})).toBe("1.0 · 1.5 · 2.0 · 2.5 · 3.0 · 3.5 · 4.0 · 4.5 · 5.0");
      expect(labels({ ticks: { finest: 1 } })).toBe("1 · 2 · 3 · 4 · 5");
    },
    "ticks whole numbers alone, where they would tick halves",
  );

  it("ticks multiples of it over domains of every kind, rounded to them where rounded", () => {
    const cases: [readonly number[], number[], [number, number]][] = [
      [
        [0, 3],
        [0, 1, 2, 3],
        [0, 3],
      ],
      [
        [-3, 2],
        [-3, -2, -1, 0, 1, 2],
        [-3, 2],
      ],
      // Fractional data: the domain rounds out to whole numbers, as ticks are.
      [
        [0.3, 4.3],
        [0, 1, 2, 3, 4, 5],
        [0, 5],
      ],
      // Narrower than one: rounded to the whole numbers around it.
      [
        [2.2, 2.8],
        [2, 3],
        [2, 3],
      ],
    ];
    for (const [x, ticks, domain] of cases) {
      const { scene, model } = build({
        x: { ticks: { finest: 1 }, nice: true, padding: 0 },
        marks: [points(x)],
      });
      expect(ticksOf(scene).values, `${x}`).toEqual(ticks);
      expect(domainOf(model), `${x}`).toEqual(domain);
    }
  });

  it("ticks one multiple or none of a domain narrower than it, never a fraction", () => {
    const of = (x: ChartConfig["x"]) => ticksOf(build({ x, marks: [points([2.2, 2.8])] }).scene);
    expect(of({ ticks: { finest: 1 } }).values).toEqual([]);
    expect(of({ ticks: { finest: 1 }, domain: [2.2, 3.4] })).toEqual({
      values: [3],
      labels: ["3"],
    });
    // Unrounded, the same domain ticks tenths.
    expect(whole(of({ nice: false }).values)).toBe(false);
  });

  it("thins to 1, 2, 5, 10, ... of it, and writes them without float noise", () => {
    // Narrow: whole numbers a round number apart.
    const narrow = ticksOf(
      build({ x: { ticks: { finest: 1 } }, marks: [points([0, 37])] }, 160).scene,
    );
    expect(narrow.values.length).toBeGreaterThan(1);
    const step = narrow.values[1]! - narrow.values[0]!;
    expect([1, 2, 5, 10, 20]).toContain(step);
    expect(narrow.values.every((v) => v % step === 0)).toBe(true);
    // A step with no whole inverse: its multiples, as written.
    const thirds = ticksOf(
      build({ x: { ticks: { finest: 0.3 }, domain: [0, 1.5] }, marks: [points([0, 1.5])] }, 640)
        .scene,
    );
    expect(thirds.values).toEqual([0, 0.3, 0.6, 0.9, 1.2, 1.5]);
    expect(thirds.labels).toEqual(["0.0", "0.3", "0.6", "0.9", "1.2", "1.5"]);
    // An end on a multiple stays one: 0.9 by 0.3s, rounded.
    const { model } = build({
      x: { ticks: { finest: 0.3 }, nice: true, padding: 0 },
      marks: [points([0.9, 2.1])],
    });
    expect(domainOf(model)).toEqual([0.9, 2.1]);
  });

  it("leaves the default unchanged at the ends of float range, and a negligible step as no step", () => {
    // Without a step, a subnormal span shows its ends, as it always has.
    expect(linearTicks(0, 1e-308, 5)).toEqual([0, 1e-308]);
    // A step too small to count spans in, ticks as without one.
    expect(linearTicks(0, 10, 5, 1e-308)).toEqual(linearTicks(0, 10, 5));
    expect(linearTicks(0, 7.5, 5, 1e-308)).toEqual(linearTicks(0, 7.5, 5));
    expect(niceDomain(0.3, 9.7, 5, 1e-308)).toEqual(niceDomain(0.3, 9.7, 5));
    // Ends rounded past the largest number keep the domain finite.
    expect(niceDomain(1.1e308, 1.2e308, 5, 1e308).every(Number.isFinite)).toBe(true);
  });

  it("holds along y, with a format, and with a count", () => {
    const { scene } = build({
      y: { ticks: { count: 20, finest: 1 }, format: { number: ",.1f" } },
      marks: [points([0, 1, 2, 3])],
    });
    const y = ticksOf(scene, "left");
    expect(y.values).toEqual([0, 1, 2, 3]);
    expect(y.labels).toEqual(["0.0", "1.0", "2.0", "3.0"]);
  });

  it("keeps whole quanta on a chart when a coarser step overflows", () => {
    const { scene } = build({
      x: { domain: [0, 1.3e308], ticks: { count: 1, finest: 4e307 } },
      marks: [points([0, 1.3e308])],
    });
    expect(ticksOf(scene).values).toEqual([0, 4e307, 8e307, 1.2e308]);
  });
});

describe("a finest unit", () => {
  const months4 = lineOf(months(1, 4));
  const months35 = lineOf(months(0, 35));
  /** Novi's line at `width`, its x ticks no finer than months. */
  const monthly = (mark: ReturnType<typeof lineOf>, width: number) =>
    build({ x: { ticks: { finest: "month" } }, marks: [mark] }, width, 300);
  const monthStarts = (values: readonly number[]) =>
    values.every((v) => {
      const d = new Date(v);
      return d.getUTCDate() === 1 && d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
    });

  contractTest(
    "ticks.finest.unit",
    () => {
      const svg = (x: ChartConfig["x"], width: number, at: readonly number[]) =>
        xLabels(renderToSVG({ width, height: 300, timeZone: "UTC", x, marks: [lineOf(at)] })).join(
          " · ",
        );
      // Four months tick weekly by themselves; by months with the floor.
      expect(svg({}, 900, months(1, 4))).toMatch(/^Feb 3, 2025 · Feb 10 · /);
      expect(svg({ ticks: { finest: "month" } }, 900, months(1, 4))).toBe(
        "Feb 2025 · Mar · Apr · May",
      );
      // Thirty-five months tick every quarter, and on a phone, every year.
      expect(svg({ ticks: { finest: "month" } }, 900, months(0, 35))).toBe(
        "Jan 2025 · Apr · Jul · Oct · 2026 · Apr · Jul · Oct · 2027 · Apr · Jul · Oct",
      );
      expect(svg({ ticks: { finest: "month" } }, 320, months(0, 35))).toBe("2025 · 2026 · 2027");
    },
    "ticks months and thins on them, at 900 and 320 px",
  );

  it("keeps ticks and the rounded domain on its boundaries", () => {
    for (const [mark, width] of [
      [months4, 900],
      [months4, 320],
      [months35, 900],
      [months35, 320],
    ] as const) {
      const { scene, model } = monthly(mark, width);
      const { values } = ticksOf(scene);
      expect(values.length, `${width}`).toBeGreaterThan(1);
      expect(monthStarts(values), `${width}`).toBe(true);
      expect(monthStarts(domainOf(model)), `${width}`).toBe(true);
    }
    // Four month starts are their own domain.
    expect(domainOf(monthly(months4, 900).model)).toEqual([utc(2025, 1), utc(2025, 4)]);
  });

  it("thins weeks to Mondays a round number of weeks apart, never month starts", () => {
    const days = Array.from({ length: 730 }, (_, i) => utc(2024) + i * DAY);
    for (const width of [900, 320]) {
      const { scene } = build({ x: { ticks: { finest: "week" } }, marks: [lineOf(days)] }, width);
      const { values } = ticksOf(scene);
      expect(values.length).toBeGreaterThan(1);
      // Mondays at midnight, a round number of weeks apart (and from 1970-01-05).
      for (const v of values) expect([new Date(v).getUTCDay(), v % DAY]).toEqual([1, 0]);
      const weeks = (values[1]! - values[0]!) / (7 * DAY);
      expect([1, 2, 5, 10, 20, 50]).toContain(weeks);
      expect(values.every((v) => ((v - utc(1970, 0, 5)) / (7 * DAY)) % weeks === 0)).toBe(true);
    }
  });

  it("leaves a view between two of its boundaries without ticks", () => {
    const days = Array.from({ length: 60 }, (_, i) => utc(2024) + i * DAY);
    const { model } = build({ x: { ticks: { finest: "month" } }, marks: [lineOf(days)] });
    setViewport(model, { x: [utc(2024, 0, 10), utc(2024, 0, 20)] });
    expect(ticksOf(model.scene(estimateText)).values).toEqual([]);
    setViewport(model, { x: [utc(2024, 0, 20), utc(2024, 1, 10)] });
    expect(ticksOf(model.scene(estimateText)).values).toEqual([utc(2024, 1)]);
  });

  it("keeps to the time zone's days and hours across a daylight saving change", () => {
    const zone = "America/New_York";
    // From March 1, 2025, past the change on the 9th.
    const at = Array.from({ length: 60 }, (_, i) => utc(2025, 2, 1, 12) + i * 4 * 3_600_000);
    const days = ticksOf(
      build({ timeZone: zone, x: { ticks: { finest: "day" } }, marks: [lineOf(at)] }, 900).scene,
    );
    expect(days.values.length).toBeGreaterThan(5);
    // Local midnights: 05:00 UTC before the change, 04:00 after.
    for (const v of days.values) expect(toWall(zone, v) % DAY).toBe(0);
    expect(days.values.map((v) => new Date(v).getUTCHours())).toContain(5);
    expect(days.values.map((v) => new Date(v).getUTCHours())).toContain(4);
    const hours = Array.from({ length: 30 }, (_, i) => utc(2025, 2, 9) + i * 3_600_000);
    const hourly = ticksOf(
      build({ timeZone: zone, x: { ticks: { finest: "hour" } }, marks: [lineOf(hours)] }, 900)
        .scene,
    );
    for (const v of hourly.values) expect(toWall(zone, v) % 3_600_000).toBe(0);
  });

  it("ticks sessions' days on an axis with breaks, and keeps a moved tick to its unit", () => {
    const sessions = timeBreaks([{ weekdays: ["sat", "sun"] }, { hours: ["16:00", "09:30"] }]);
    // Three sessions, Monday's to Wednesday's, which tick hours by themselves.
    const at = Array.from({ length: 110 }, (_, i) => utc(2025, 2, 3, 9, 30) + i * 30 * 60_000);
    const view = (finest?: "day") =>
      ticksOf(
        build(
          { x: { breaks: sessions, ...(finest && { ticks: { finest } }) }, marks: [lineOf(at)] },
          900,
        ).scene,
      );
    expect(view().labels.some((label) => label.includes(":"))).toBe(true);
    const days = view("day");
    expect(days.values).toEqual([utc(2025, 2, 4, 9, 30), utc(2025, 2, 5, 9, 30)]);
    expect(days.labels).toEqual(["Mar 4, 2025", "Mar 5"]);
    // An hour moved within a day to where the session opens is no hour.
    const lunch = timeBreaks([{ hours: ["11:30", "12:30"] }]);
    const morning = Array.from({ length: 200 }, (_, i) => utc(2025, 2, 3, 9) + i * 5 * 60_000);
    const moved = (x: ChartConfig["x"] = {}) =>
      ticksOf(build({ x: { breaks: lunch, ...x }, marks: [lineOf(morning)] }, 900).scene).values;
    expect(moved()).toContain(utc(2025, 2, 3, 12, 30));
    const hourly = moved({ ticks: { finest: "hour" } });
    expect(hourly.length).toBeGreaterThan(2);
    expect(hourly.every((v) => v % 3_600_000 === 0)).toBe(true);
  });

  it("writes labels at the interval chosen, through a format's repeats too", () => {
    const weeks = Array.from({ length: 10 }, (_, i) => utc(2024) + i * 7 * DAY);
    expect(
      ticksOf(
        build({ x: { ticks: { finest: "week" } }, marks: [lineOf(weeks)] }, 900).scene,
      ).labels.slice(0, 3),
    ).toEqual(["Jan 1, 2024", "Jan 8", "Jan 15"]);
    // A format writing months alone repeats within a month: coarser steps
    // are still Mondays, and repeats are left blank.
    const { scene } = build(
      { x: { ticks: { finest: "week" }, format: { time: "%b" } }, marks: [lineOf(weeks)] },
      900,
    );
    for (const v of ticksOf(scene).values) expect(new Date(v).getUTCDay()).toBe(1);
  });
});

describe("listed axes' layers and colorbars", () => {
  it("floor a layer by its own ticks, else by its axis'", () => {
    const { scene } = build({
      x: { ticks: { finest: 1 } },
      guides: [
        axis({
          scale: "x",
          layers: [
            { id: "inherits", labels: { row: 1 } },
            { id: "own", ticks: { count: 20 }, labels: { row: 2 } },
          ],
        }),
      ],
      marks: [points([0, 4])],
    });
    // Each row's labels, from the line outward: the major layer's, then each layer's.
    const texts = axisOf(scene, "bottom").items!.filter(
      (item): item is TextItem => item.type === "text",
    );
    const rows = [...new Set(texts.map((t) => t.y))].sort((a, b) => a - b);
    const [major, inherits, own] = rows.map((y) =>
      texts.filter((t) => t.y === y).map((t) => Number(t.text)),
    );
    expect(major).toEqual([0, 1, 2, 3, 4]);
    expect(inherits).toEqual([0, 1, 2, 3, 4]);
    // A layer's own count asks for its own ticks, between whole numbers.
    expect(whole(own!)).toBe(false);
  });

  it("floor a colorbar's ticks", () => {
    const cells = table({
      hour: [0, 1, 2, 3],
      host: category(["a", "a", "b", "b"]),
      temp: [-8.55, -3, 4, 12.3],
    });
    const { scene } = build({
      marks: [heatmap(cells, { x: "hour", y: "host", color: "temp" })],
      guides: [colorbar({ ticks: { count: 40, finest: 5 } })],
    });
    const bar = guidesOf(scene, "colorbar")[0] as ColorbarGuide;
    const texts = bar.items.filter((item): item is TextItem => item.type === "text");
    expect(texts.map((t) => t.text)).toEqual(["-5", "0", "5", "10"]);
  });
});

describe("refusals", () => {
  type Marks = ChartConfig["marks"];
  const chart =
    (x: object, marks: Marks = [points([0, 4])]) =>
    () =>
      renderToSVG({ width: 400, height: 300, x: x as ChartConfig["x"], marks });
  const spec = (x: object) => () =>
    loadSpec({
      data: { t: { columns: { t: [0, 4], v: [0, 1] } } },
      marks: [{ type: "line", x: "t", y: "v" }],
      x,
    } as never);
  const times: Marks = [lineOf([utc(2025), utc(2025, 3)])];
  const bands: Marks = [bar(table({ c: category(["a", "b"]), v: [1, 2] }), { x: "c", y: "v" })];

  it.each([
    [{ finest: 1, count: 6, anchor: 2 }, "anchor", undefined],
    [{ finest: "month", count: 6, fiscal: { start: 7 } }, "fiscal", times],
  ] as const)("replaces count as well as finest for %j", (ticks, setting, marks) => {
    // Options of two forms: the chart refuses them as it is given them, a spec as it is read.
    expect(chart({ ticks }, marks)).toThrow(
      `renderToSVG x.ticks.${setting}: not taken with finest; drop one of them`,
    );
    expect(spec({ ticks })).toThrow(`drop ${setting}, or replace both count and finest with every`);
    const corrected =
      setting === "anchor" ? { every: 1, anchor: 2 } : { every: "3 months", fiscal: { start: 7 } };
    expect(chart({ ticks: corrected }, marks)).not.toThrow();
    expect(spec({ ticks: corrected })).not.toThrow();
  });

  it("offers only to drop the anchor beside a calendar finest", () => {
    // A unit's every starts at calendar boundaries and takes no anchor either.
    const message =
      "x.ticks.anchor: anchor starts every's steps, and finest's ticks are its multiples from 0; drop anchor";
    const ticks = { finest: "month", count: 6, anchor: utc(2025) };
    expect(chart({ ticks }, times)).toThrow(
      "renderToSVG x.ticks.anchor: not taken with finest; drop one of them",
    );
    expect(spec({ type: "time", ticks })).toThrow(new RegExp(`${message}$`));
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, "months", true])(
    "suggests only eligible finest forms for the known axis type, given %s",
    (finest) => {
      const units =
        '"millisecond", "second", "minute", "hour", "day", "week", "month", "quarter", "year"';
      const timeCorrection = `; give one of ${units}`;
      const linearCorrection = "; give a positive finite step";
      expect(chart({ ticks: { finest } }, times)).toThrow(timeCorrection);
      expect(spec({ type: "time", ticks: { finest } })).toThrow(timeCorrection);
      // Match the end too: a linear axis must not also suggest calendar units.
      expect(chart({ ticks: { finest } })).toThrow(/; give a positive finite step$/);
      expect(spec({ type: "linear", ticks: { finest } })).toThrow(/; give a positive finite step$/);
      expect(spec({ ticks: { finest } })).toThrow(`${linearCorrection}, or one of ${units}`);
    },
  );

  contractTest("ticks.finest.refused", () => {
    const cases: [object, string, Marks?][] = [
      // Options of two forms, which the chart refuses as it is given them.
      [
        { ticks: { every: 2, finest: 1 } },
        "x.ticks.every: not taken with finest; drop one of them",
      ],
      [
        { ticks: { values: [1, 2], finest: 1 } },
        "x.ticks.values: not taken with finest; drop one of them",
      ],
      [
        { ticks: { finest: 1, anchor: 0.5 } },
        "x.ticks.anchor: not taken with finest; drop one of them",
      ],
      [
        { ticks: { finest: "month", fiscal: { start: 7 } } },
        "x.ticks.fiscal: not taken with finest; drop one of them",
        times,
      ],
      [
        { type: "log", ticks: { finest: 1 } },
        "x.ticks.finest: a log axis ticks at powers of ten and their digits; drop finest",
      ],
      [
        { ticks: { finest: 1 } },
        "x.ticks.finest: a category axis labels the categories that fit; drop finest",
        bands,
      ],
      [
        { ticks: { finest: 1 } },
        'x.ticks.finest: a time axis ticks on calendar boundaries; give a unit such as "day" or "month"',
        times,
      ],
      [
        { ticks: { finest: "day" } },
        'x.ticks.finest: "day" is a unit of time, and a number axis steps by numbers; give a step such as 1',
      ],
      [
        { ticks: { finest: "months" } },
        'x.ticks.finest: "months" is not a step above 0 or a time unit; give a positive finite step',
      ],
      [
        { ticks: { finest: 0 } },
        "x.ticks.finest: 0 is not a step above 0 or a time unit; give a positive finite step",
      ],
    ];
    for (const [x, message, marks] of cases) expect(chart(x, marks), message).toThrow(message);
    // A function choosing the ticks, finest written on it.
    const generator = Object.assign(() => [1, 3], { finest: 1 });
    expect(chart({ ticks: generator })).toThrow(
      "x.ticks.finest: a function chooses the ticks, and finest limits automatic ones; drop one of them",
    );
  });

  contractTest("ticks.finest.refused.spec", () => {
    expect(spec({ ticks: { every: 2, finest: 1 } })).toThrow(
      "x.ticks.finest: every chooses the ticks, and finest limits automatic ones; drop one of them",
    );
    expect(spec({ ticks: { values: [1], finest: 1 } })).toThrow("x.ticks.finest: values chooses");
    expect(spec({ ticks: { finest: 1, anchor: 2 } })).toThrow(
      "x.ticks.anchor: anchor starts every's steps, and finest's ticks are its multiples from 0; drop anchor, or replace finest with every",
    );
    expect(spec({ ticks: { finest: "month", fiscal: { start: 7 } } })).toThrow(
      "x.ticks.fiscal: fiscal years step ticks through months and years; drop fiscal, or replace finest with every",
    );
    expect(spec({ type: "log", ticks: { finest: 1 } })).toThrow(
      "x.ticks.finest: a log axis ticks at powers of ten and their digits; drop finest",
    );
    expect(spec({ type: "time", ticks: { finest: 1 } })).toThrow(
      "x.ticks.finest: a time axis ticks on calendar boundaries",
    );
    expect(spec({ type: "linear", ticks: { finest: "day" } })).toThrow(
      'x.ticks.finest: "day" is a unit of time',
    );
    expect(spec({ ticks: { finest: "2 weeks" } })).toThrow(
      'x.ticks.finest: "2 weeks" is not a step above 0 or a time unit; give a positive finite step, or one of "millisecond", "second", "minute", "hour", "day", "week", "month", "quarter", "year"',
    );
    // Well formed, either form passes where the axis type is not yet known.
    expect(spec({ ticks: { finest: 1, count: 4 } })).not.toThrow();
    expect(spec({ ticks: { finest: "month" } })).not.toThrow();
  });
});

describe("a lone instant", () => {
  contractTest(
    "axis.time.lone-instant",
    () => {
      // Novi's one month on a line: one tick there, not quarter hours across midnight.
      const lone = (at: number, x: ChartConfig["x"] = {}) =>
        ticksOf(build({ x, marks: [lineOf([at])] }, 900).scene);
      expect(lone(utc(2025))).toEqual({ values: [utc(2025)], labels: ["Jan 2025"] });
      expect(lone(utc(2025), { ticks: { finest: "month" } })).toEqual({
        values: [utc(2025)],
        labels: ["Jan 2025"],
      });
      // Within a day, at its time of day.
      expect(lone(utc(2025, 2, 10, 9, 30))).toEqual({
        values: [utc(2025, 2, 10, 9, 30)],
        labels: ["Mar 10, 2025, 09:30"],
      });
      // Off its floor's boundaries, none.
      expect(lone(utc(2025, 2, 10, 9, 30), { ticks: { finest: "day" } }).values).toEqual([]);
      // Static SVG as Novi reads it.
      expect(
        xLabels(
          renderToSVG({ width: 900, height: 300, timeZone: "UTC", marks: [lineOf([utc(2025)])] }),
        ),
      ).toEqual(["Jan 2025"]);
    },
    "ticks the one instant a fitted time axis shows, as finely as its value needs",
  );

  it("ticks a lone bar, and a lone instant along y, alike", () => {
    const t = table({ at: time([utc(2026)]), v: [4] });
    for (const x of [{}, { ticks: { finest: "month" as const } }]) {
      const { scene } = build({ x, marks: [bar(t, { x: "at", y: "v" })] });
      expect(ticksOf(scene)).toEqual({ values: [utc(2026)], labels: ["Jan 2026"] });
    }
    const { scene, model } = build({
      marks: [line(t, { y: "at", x: "v", orient: "y" })],
    });
    expect(ticksOf(scene, "left")).toEqual({ values: [utc(2026)], labels: ["Jan 2026"] });
    // Its domain stays usable: the hour either side, rounded.
    const [lo, hi] = domainOf(model, "y");
    expect(lo! < utc(2026) && utc(2026) < hi!).toBe(true);
  });

  it("ticks an instant between whole milliseconds, and lets a playing view plan its domain", () => {
    const at = utc(2025) + 0.5;
    expect(ticksOf(build({ marks: [lineOf([at])] }, 900).scene).values).toEqual([at]);
    // A whole millisecond as the finest is a boundary the instant is not on.
    const floored = build({ x: { ticks: { finest: "millisecond" } }, marks: [lineOf([at])] }, 900);
    expect(ticksOf(floored.scene).values).toEqual([]);
    // With breaks, alike.
    const weekend = timeBreaks([{ weekdays: ["sat", "sun"] }]);
    expect(
      ticksOf(build({ x: { breaks: weekend }, marks: [lineOf([at])] }, 900).scene).values,
    ).toEqual([at]);
    // A playing view is no longer fitted: it ticks its displayed domain.
    const { model } = build({ marks: [lineOf([utc(2025)])] }, 900);
    const [lo, hi] = domainOf(model);
    const playing: DrawnRange = { range: [lo!, hi!], ticks: [utc(2025), utc(2025)] };
    model.setTransitionDomains(new Map([["x", playing]]));
    const fixed = build(
      {
        x: { domain: [lo!, hi!] },
        marks: [lineOf([utc(2025)])],
      },
      900,
    );
    expect(ticksOf(model.scene(estimateText))).toEqual(ticksOf(fixed.scene));
    expect(ticksOf(fixed.scene).values.length).toBeGreaterThan(1);
  });

  it("leaves a domain set, a view, and ticks the settings choose to plan their own", () => {
    const at = utc(2025, 2, 10, 9, 30);
    const of = (x: ChartConfig["x"]) => ticksOf(build({ x, marks: [lineOf([at])] }, 900).scene);
    expect(of({ domain: [at - 6 * 3_600_000, at + 6 * 3_600_000] }).values.length).toBeGreaterThan(
      1,
    );
    expect(of({ ticks: { every: "15 minutes" } }).values.length).toBeGreaterThan(1);
    // A function is asked over the domain shown, never over the one instant.
    const asked: (readonly [number, number])[] = [];
    const chosen = of({
      ticks: ({ domain }) => {
        asked.push(domain);
        return [domain[0], domain[1]];
      },
    });
    expect(chosen.values.length).toBe(2);
    for (const [from, to] of asked) expect(to).toBeGreaterThan(from);
    // Each plan says where its ticks were chosen, which transitions move between.
    const within = (x: ChartConfig["x"]) =>
      build({ x, marks: [lineOf([at])] }, 900)
        .model.panels()[0]!
        .axes.get("x")!.plan.within;
    expect(within({})).toEqual([at, at]);
    const values = within({ ticks: { values: [at - 1_800_000, at, at + 1_800_000] } })!;
    expect(values[1]! - values[0]!).toBeGreaterThan(3_600_000);
    const { model } = build({ marks: [lineOf([at])] }, 900);
    setViewport(model, { x: [at - 3 * 3_600_000, at + 3 * 3_600_000] });
    expect(ticksOf(model.scene(estimateText)).values.length).toBeGreaterThan(1);
  });
});
