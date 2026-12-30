// Common options draw with the chart's first code (docs/architecture.md):
// nothing loads, and the scene, tooltips, and description are those of the
// compilers, which `whole` brings in through an option saying nothing more.
import { afterEach, describe, expect, it, vi } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import type { AxisOptions } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderSvg } from "../../src/render/svg.ts";

const sales = table({
  day: time([0, 1, 2, 3, 4].map((i) => Date.UTC(2026, 0, 1 + i))),
  region: category(["EU", "US", null, "EU", "US"]),
  revenue: [1200, 3400, Number.NaN, 4200, -700],
  cost: [900, 2400, 1100, 700, 300],
});
const x = "day";
const y = "revenue";
const money = { number: ",.0f", prefix: "$" };

function drawn(config: ChartConfig, compilers: ConstructorParameters<typeof ChartModel>[2] = []) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    compilers,
  );
  model.setSize(640, 360, 1);
  const lacks = model.lacks();
  const svg = renderSvg(model.scene(estimateText), { idPrefix: "first" });
  const tips = [100, 300, 600].map((at) => model.inspect(at, 120, "nearest-x"));
  return { lacks, shown: { svg, tips, about: describeChart(model) } };
}

afterEach(() => vi.unstubAllGlobals());

/** A page whose browser reads `color` alone as a color. */
const pageReading = (color: string) =>
  vi.stubGlobal("CSS", { supports: (_: string, value: string) => value === color });

describe("a chart's first code", () => {
  it.each<[string, ChartConfig["marks"], ChartConfig["marks"]]>([
    [
      "a line at an opacity",
      [line(sales, { x, y, opacity: 0.4, strokeOpacity: 0.5 })],
      [line(sales, { x, y, opacity: 0.4, strokeOpacity: 0.5, style: {} })],
    ],
    [
      "an area at an opacity",
      [area(sales, { x, y, opacity: 0.4, stroke: "#333", strokeOpacity: 0.5 })],
      [area(sales, { x, y, opacity: 0.4, stroke: "#333", strokeOpacity: 0.5, style: {} })],
    ],
    [
      "stacked areas at an opacity",
      [area(sales, { x, y: "cost", color: "region", stack: true, opacity: 0.4 })],
      [area(sales, { x, y: "cost", color: "region", stack: true, opacity: 0.4, style: {} })],
    ],
    [
      "points colored by a category",
      [point(sales, { x, y, color: "region", size: "cost" })],
      [point(sales, { x, y, color: { field: "region" }, size: "cost" })],
    ],
  ])("draws %s as the feature compiler does", (_, marks, whole) => {
    const first = drawn({ marks });
    expect(first.lacks).toEqual([false, false, false, false]);
    expect(drawn({ marks: whole }).lacks[1]).toBe(true);
    expect(first.shown).toEqual(drawn({ marks: whole }, staticCompilers()).shown);
  });

  it("draws rows, and none, as it does tables", () => {
    const rows = [
      { day: new Date("2026-01-01"), region: "EU", revenue: 1200 },
      { day: new Date("2026-01-02"), region: "US", revenue: 3400 },
    ];
    pageReading("tomato");
    const y1 = { format: money };
    for (const data of [rows, [] as typeof rows])
      for (const marks of [
        [line(data, { x, y, opacity: 0.5 }), area(data, { x, y, opacity: 0.4 })],
        [point(data, { x, y, color: "region" })],
        [point(data, { x, y, color: "tomato" }), bar(data, { x, y, labels: y1 })],
      ]) {
        const first = drawn({ y: y1, marks });
        expect(first.lacks).toEqual([false, false, false, false]);
        expect(first.shown).toEqual(drawn({ y: y1, marks }, staticCompilers()).shown);
        expect(first.shown.svg.includes("No data")).toBe(data.length === 0);
      }
  });

  it.each(["#oops", "rgbbad"])(
    "loads what refuses %s, which the browser reads as no color",
    (color) => {
      pageReading("tomato");
      for (const mark of [line, area])
        expect(
          drawn({ marks: [mark(sales, { x, y, opacity: 0.5, color: color as "tomato" })] })
            .lacks[1],
        ).toBe(true);
    },
  );

  it("draws points in a color the browser names as the feature compiler does", () => {
    pageReading("tomato");
    const first = drawn({ marks: [point(sales, { x, y, color: "tomato" })] });
    expect(first.lacks).toEqual([false, false, false, false]);
    const whole = [point(sales, { x, y, color: { value: "tomato" } })];
    expect(drawn({ marks: whole }).lacks[1]).toBe(true);
    expect(first.shown).toEqual(drawn({ marks: whole }, staticCompilers()).shown);
    // What is neither a color nor a field loads what refuses it.
    for (const color of ["tomatoe", "#oops"] as unknown as "tomato"[])
      expect(drawn({ marks: [point(sales, { x, y, color })] }).lacks[1]).toBe(true);
  });

  it.each<[string, ChartConfig]>([
    ["ticks", { y: { format: money }, marks: [line(sales, { x, y })] }],
    ["ticks that round alike", { y: { format: { number: "~s" }, domain: [0, 3] }, marks: [] }],
    ["ticks of a log scale", { y: { format: money, type: "log" }, marks: [line(sales, { x, y })] }],
    ["tooltips", { y: { tooltipFormat: { number: ".1%" } }, marks: [line(sales, { x, y })] }],
    ["fields", { fields: { revenue: { format: money } }, marks: [line(sales, { x, y })] }],
    ["bars' labels", { marks: [bar(sales, { x, y, labels: { format: money } })] }],
    ["rules' labels", { marks: [rule({ y: 9, label: { text: "Goal", format: money } })] }],
  ])("writes number patterns of %s as the compilers do", (_, config) => {
    const first = drawn(config);
    expect(first.lacks).toEqual([false, false, false, false]);
    expect(first.shown).toEqual(drawn(config, staticCompilers()).shown);
  });

  const marks = [line(sales, { x, y })];
  /** Two subplots, the right one with an axis of its own. */
  const halves = (own: AxisOptions) => panels([{ id: "left" }, { id: "right", y: own }]);
  const both = [line(sales, { x, y, panel: "left" }), line(sales, { x, y, panel: "right" })];
  it.each<[string, ChartConfig]>([
    ["of no pattern", { y: { format: { number: "$,.0f" } }, marks }],
    ["asking for too many digits", { y: { format: { number: ".30g" } }, marks }],
    [
      "with another form's setting",
      { y: { format: { number: ".1f", decimals: 2 } as never }, marks },
    ],
    ["on a time axis", { x: { format: money }, marks }],
    ["on a category axis", { x: { format: money }, marks: [bar(sales, { x: "region", y })] }],
    [
      "on an axis a panel makes one of times",
      {
        y: { scope: "panel", format: money },
        panels: halves({ type: "time" }),
        marks: both,
      },
    ],
    [
      "a panel gives an axis of times",
      {
        y: { scope: "panel", type: "time" },
        panels: halves({ format: money }),
        marks: both,
      },
    ],
  ])("loads what refuses a number pattern %s", (_, config) => {
    expect(new ChartModel(config).lacks()[0]).toBe(true);
    const whole = new ChartModel(config, undefined, staticCompilers());
    whole.setSize(640, 360, 1);
    expect(() => whole.scene(estimateText)).toThrow(/format/);
  });

  it("loads what makes room for the lines of a number pattern", () => {
    const format = { number: ".1f", prefix: "USD\n" };
    expect(drawn({ y: { format }, marks }).lacks[0]).toBe(true);
    expect(drawn({ fields: { revenue: { format } }, marks }).lacks[0]).toBe(true);
    expect(drawn({ marks: [bar(sales, { x, y, labels: { format } })] }).lacks[1]).toBe(true);
  });
});
