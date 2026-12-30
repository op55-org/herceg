// The zone of a chart that gives none, from the times its marks draw, in a
// runtime west of UTC, where a date read as an instant falls on the day before.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { type TimeInput, time } from "../../src/data/column.ts";
import { derive } from "../../src/data/derive.ts";
import { col } from "../../src/data/expr.ts";
import { fromRows, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { grid } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { region } from "../../src/marks/region.ts";
import { rule } from "../../src/marks/rule.ts";
import { text } from "../../src/marks/text.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { clockInfo } from "../../src/options/check.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { validateSpec } from "../../src/spec/validate.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "America/New_York");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const modelOf = (config: ChartConfig) => {
  const model = new ChartModel({ locale: "en-US", ...config }, undefined, staticCompilers());
  model.setSize(480, 300, 1);
  return model;
};
/** The first label of the chart's x axis, which says its day. */
const firstOf = (model: ChartModel) =>
  model.scene(estimateText).panels[0]!.axes.find(({ side }) => side === "bottom")!.ticks[0]!.label;
const days = (values: TimeInput["values"]) => table({ at: time(values), v: [1, 2, 3] });

const dates = days(["2026-01-01", "2026-01-02", "2026-01-03"]);
const instants = days(["2026-01-01T00:00Z", "2026-01-02T00:00Z", "2026-01-03T00:00Z"]);
const drawn = (data: typeof dates) => line(data, { x: "at", y: "v" });

describe("a chart without a timeZone", () => {
  it("draws dates as written, instants on the reader's clock, and either in a zone given", () => {
    expect(firstOf(modelOf({ marks: [drawn(dates)] }))).toBe("Jan 1, 2026, 00:00");
    expect(firstOf(modelOf({ marks: [drawn(instants)] }))).toMatch(/^Jan 1, 2026|^Dec 31, 2025/);
    expect(modelOf({ marks: [drawn(instants)] }).config.timeZone).toBe("local");
    const zoned = { timeZone: "Asia/Tokyo", marks: [drawn(dates)] };
    expect(modelOf(zoned).config.timeZone).toBe("Asia/Tokyo");
    // A mark that draws nothing has no say, whatever its table came to hold.
    const none = fromRows([] as { at: string; missing: number }[], { types: { at: "time" } });
    const blank = line(none, { x: "at", y: "missing" });
    none.append({ at: ["2026-01-01"] } as never);
    expect(modelOf({ marks: [drawn(instants), blank] }).mixedClocks).toBeUndefined();
  });

  it("shows both kinds in UTC, telling once what to do", () => {
    const model = modelOf({ marks: [drawn(instants), drawn(dates)] });
    expect(firstOf(model)).toBe("Jan 1, 2026, 00:00");
    expect(clockInfo(model.mixedClocks!).message).toBe(
      'chart timeZone: "at" has instants and "at" has times without a zone; both are drawn in UTC. Give timeZone: "UTC" to keep that, "local", or an IANA zone',
    );
  });

  it("goes by options naming fields, not by words that are fields' names too", () => {
    const words = table({ at: time([0, 1]), line: time(["2026-01-01", null]), v: [1, 2] });
    const model = modelOf({ marks: [line(words, { x: "at", y: "v", curve: "linear" })] });
    expect(model.config.timeZone).toBe("local");
  });

  it("reads constants written as text on its clock, and only along times", () => {
    // Midnight in New York, where instants are drawn.
    const start = Date.parse("2026-01-02T00:00-05:00");
    const day = { data: "2026-01-02" };
    const zoned = { data: "2026-01-03T00:00Z" };
    const placed = (config: Partial<ChartConfig>) => {
      const model = modelOf({ marks: [], ...config });
      const drawn = model.scene(estimateText).panels[0]!.axes;
      return { marks: model.config.marks.slice(1).map(({ spec }) => spec), axes: drawn };
    };
    const marks = [
      drawn(instants),
      rule({ x: day, drag: true }),
      region({ x1: day, x2: zoned }),
      text({ at: { x: day, y: 1 }, label: "New" }),
    ];
    const x = { data: start };
    expect(placed({ marks }).marks).toMatchObject([
      { x },
      { x1: x, x2: { data: Date.UTC(2026, 0, 3) } },
      { at: { x } },
    ]);
    const { axes } = placed({
      marks,
      x: { domain: ["2026-01-02", "2026-01-04"], ticks: { values: ["2026-01-02", "2026-01-03"] } },
    });
    const { ticks } = axes.find(({ side }) => side === "bottom")!;
    expect(ticks.map(({ label }) => label)).toEqual(["Jan 2, 2026", "Jan 3"]);
    expect(ticks[0]!.value).toBe(start);
    // Dates as categories stay categories.
    const names = table({ day: ["2026-01-02", "2026-01-01"], v: [1, 2] });
    const bars = [bar(names, { x: "day", y: "v" }), rule({ x: day })];
    expect(placed({ marks: bars }).marks).toMatchObject([{ x: day }]);
  });

  it("reads annotations' text by the scale they are drawn on", () => {
    const numbers = table({ v: [1, 2], ms: [Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 5)] });
    const y = { data: "2026-01-02" };
    const at = { y: { data: Date.parse("2026-01-02T00:00-05:00") } };
    const placed = (axis: string, config: Partial<ChartConfig>) =>
      modelOf({
        marks: [
          line(numbers, { x: "v", y: "v" }),
          point(numbers, { x: "v", y: "ms", axis }),
          rule({ y, axis }),
          rule({ y }),
        ],
        ...config,
      }).config.marks.map(({ spec }) => spec);
    const type = "time";
    for (const marks of [
      placed("right", { yRight: { type } }),
      placed("due", { yAxes: [{ name: "due", type, place: { side: "right" } }] }),
    ]) {
      expect(marks[2]).toMatchObject(at);
      expect(marks[3]).toMatchObject({ y });
    }
    // Times on the right axis do not make the left one of times, and the other way round.
    const due = point(dates, { x: "v", y: "at", axis: "right" });
    const marks = [line(numbers, { x: "v", y: "v" }), due, rule({ y, axis: "right" }), rule({ y })];
    expect(
      modelOf({ marks })
        .config.marks.map(({ spec }) => spec)
        .slice(2),
    ).toMatchObject([{ y: { data: Date.UTC(2026, 0, 2) } }, { y }]);
    // In every panel, and in one of numbers on the axis another panel's times are on.
    const inPanels = modelOf({
      panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
      x: { scope: "chart" },
      marks: [
        line(dates, { x: "at", y: "v", panel: "a" }),
        line(numbers, { x: "ms", y: "v", panel: "b" }),
        rule({ x: y, panel: "*" }),
        rule({ x: y, panel: "b" }),
      ],
    });
    const x = { data: Date.UTC(2026, 0, 2) };
    expect(inPanels.config.marks.map(({ spec }) => spec).slice(2)).toMatchObject([{ x }, { x }]);
  });

  it("takes a domain of a number and a text, and refuses ends that are neither", () => {
    const start = Date.parse("2026-01-02T00:00-05:00");
    const labelsOf = (domain: unknown) =>
      modelOf({
        marks: [drawn(instants)],
        x: { domain: domain as never, ticks: { every: "1 day" } },
      })
        .scene(estimateText)
        .panels[0]!.axes.find(({ side }) => side === "bottom")!
        .ticks.map(({ value }) => value);
    const day = 86_400_000;
    expect(labelsOf(["2026-01-02", start + day])).toEqual([start, start + day]);
    expect(labelsOf([start - day, "2026-01-02"])).toEqual([start - day, start]);
    const spec = (domain: unknown) => ({
      marks: [{ type: "line", x: "at", y: "v" }],
      x: { type: "time", domain },
    });
    for (const domain of [[0], [0, "bogus"], [0, 1, 2]]) {
      expect(() => labelsOf(domain)).toThrow("chart x.domain: the axis shows numbers or times");
      expect(() => validateSpec(spec(domain) as never)).toThrow(
        "x.domain: expected two ends, each a finite number or an ISO 8601 time; received",
      );
    }
    expect(() => validateSpec(spec([0, "2026-01-02"]) as never)).not.toThrow();
    // A named axis over times is of times without saying so.
    const named = { name: "due", place: { side: "right" }, domain: ["2026-01-02", start + day] };
    expect(() => validateSpec({ marks: spec(null).marks, yAxes: [named] } as never)).not.toThrow();
  });

  it("goes by the times marks draw by, else by those their tooltips show", () => {
    const both = table({ day: time(["2026-01-01"]), at: time([new Date(0)]), v: [1] });
    const zoneOf = (options: Parameters<typeof point<never>>[1] | object) =>
      modelOf({ marks: [point(both, options as never)] }).config.timeZone;
    expect(zoneOf({ x: "at", y: "v", tooltip: { fields: ["day"] } })).toBe("local");
    expect(zoneOf({ x: "v", y: "v", tooltip: { fields: ["day"] } })).toBe("UTC");
    expect(zoneOf({ x: "v", y: "v", encode: { color: { field: "day" } } })).toBe("UTC");
  });

  it("takes the clock of data that comes after it is made", () => {
    const live = table({ at: time([]), v: [] as number[] });
    const model = modelOf({ marks: [drawn(live as never)] });
    model.scene(estimateText);
    live.append({ at: ["2026-01-01", "2026-01-02", "2026-01-03"], v: [1, 2, 3] });
    expect(firstOf(model)).toBe("Jan 1, 2026, 00:00");
  });

  it("draws calendar buckets as times, on their zone's clock", () => {
    const hours = Array.from({ length: 180 }, (_, i) => Date.UTC(2026, 0, 1, 12) + i * 86_400_000);
    const source = table({ at: time(hours), v: hours.map(() => 1) });
    for (const timeZone of ["UTC", "Asia/Tokyo"]) {
      const months = derive(source)
        .calculate("month", col("at").bucket("month", { timeZone }))
        .aggregate({ by: ["month"], ops: { total: sum("v") } })
        .table();
      const model = modelOf({ marks: [line(months, { x: "month", y: "total" })] });
      expect(firstOf(model)).toBe("Jan 2026");
    }
  });
});
