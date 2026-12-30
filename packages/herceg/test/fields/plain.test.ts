// Displays of labels and Intl formats, and settings that say the same as a
// plainer one, draw with the chart's first code (fields/plain.ts,
// model/guides.ts `plainAxes`): with nothing loaded, as the display code
// and the compilers draw them, which malformed settings still load.
import { describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import type { AxisInspection } from "../../src/model/inspect.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";

const days = (step: number) => time([0, 1, 2, 3].map((i) => Date.UTC(2026, 0, 1 + i * step)));
const sales = table(
  {
    day: days(1),
    due: days(9),
    region: category(["EU", "US", null, "EU"]),
    revenue: [1200, 3400, Number.NaN, 4200],
    cost: [900, 2400, 1100, 700],
    share: [0.1, 0.2, 0.3, 0.4],
  },
  { name: "sales" },
);
const usd = { style: "currency", currency: "USD" } as const;
const fields = {
  day: { label: "Day" },
  due: { label: "Due", format: { month: "long", day: "numeric" } },
  revenue: { label: "Revenue", format: usd },
  cost: { label: "Cost", format: { currency: "USD", style: "currency" } },
  share: { format: { style: "percent" } },
} as const;

/** What `config` draws, says of itself, and shows in tooltips, with `compilers`; and which it lacks. */
function drawn(config: ChartConfig, compilers: ConstructorParameters<typeof ChartModel>[2] = []) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", fields, ...config },
    undefined,
    compilers,
  );
  model.setSize(640, 360, 1);
  const lacks = model.lacks();
  const scene = model.scene(estimateText);
  const tips = model.panels().flatMap(({ key }) =>
    [100, 300, 600].map((x) => {
      const at = model.inspect(x, 120, "nearest-x", key) as AxisInspection | null;
      return [at?.label, at?.points.map(({ label, text }) => `${label}: ${text}`)];
    }),
  );
  return { lacks, scene, tips, about: describeChart(model) };
}

describe("displays of labels and Intl formats", () => {
  it("name and write axes, series, tooltips, and the description with nothing loaded", () => {
    const { lacks, scene, tips, about } = drawn({
      y: { title: [{ label: "revenue" }, " (net)"], ticks: { count: 3 } },
      marks: [line(sales, { x: "day", y: "revenue" })],
    });
    expect(lacks).toEqual([false, false, false, false]);
    const y = scene.panels[0]!.axes.find((axis) => axis.kind === "axis" && axis.scale === "y");
    expect(y).toMatchObject({
      title: { text: "Revenue (net)" },
      ticks: expect.arrayContaining([expect.objectContaining({ label: "$4,000.00" })]),
    });
    expect(tips[0]?.[1]).toEqual(["Revenue: $1,200.00"]);
    expect(about).toContain("from $1,200.00 to $4,200.00");
  });

  const x = "day";
  it.each<[string, ChartConfig]>([
    ["fields that agree", { marks: [line(sales, { x, y: ["revenue", "cost"] })] }],
    ["fields that disagree", { marks: [line(sales, { x, y: ["revenue", "share"] })] }],
    ["pairs", { marks: [line(sales, { x, y: ["revenue", "cost"], series: "region" })] }],
    ["a band", { marks: [area(sales, { x, y1: "cost", y2: "revenue" })] }],
    ["shares", { marks: [area(sales, { x, y: ["revenue", "cost"], stack: "fill" })] }],
    [
      "shares on an axis that takes another mark's field format",
      {
        marks: [
          area(sales, { x, y: ["revenue", "cost"], stack: "fill" }),
          line(sales, { x, y: "revenue" }),
        ],
      },
    ],
    ["times", { marks: [point(sales, { x: "due", y: "revenue", size: "share" })] }],
    [
      "prices",
      {
        marks: [candlestick(sales, { x, open: "cost", high: "cost", low: "cost", close: "cost" })],
      },
    ],
    ["facets", { facet: facet("region"), marks: [line(sales, { x, y: "revenue" })] }],
    [
      "an axis' own formats",
      {
        y: { format: { notation: "compact" }, tooltipFormat: { maximumFractionDigits: 1 } },
        marks: [line(sales, { x, y: "revenue", label: "Mine" })],
      },
    ],
    ["bars' labels", { marks: [bar(sales, { x: "region", y: "revenue", labels: true })] }],
    [
      "bars' labels of times in a format",
      { marks: [bar(sales, { y: "region", x: "due", labels: { format: { month: "short" } } })] },
    ],
    [
      "bars' labels of a field",
      { marks: [bar(sales, { x, y: "cost", labels: { field: "revenue" } })] },
    ],
  ])("draw %s as the display code does", (_, config) => {
    const first = drawn(config);
    expect(first.lacks).toEqual([false, false, false, false]);
    // A description, of no field here, is the display code's to read.
    const whole = drawn(
      { ...config, fields: { ...fields, other: { description: "Not drawn" } } },
      staticCompilers(),
    );
    expect(first.scene).toEqual(whole.scene);
    expect([first.tips, first.about]).toEqual([whole.tips, whole.about]);
  });

  it("leave bars' labels of times without a display dates", () => {
    const labels = (format?: Intl.DateTimeFormatOptions) =>
      JSON.stringify(
        drawn({
          fields: { revenue: { label: "Revenue" } },
          marks: [bar(sales, { y: "region", x: "due", labels: format ? { format } : true })],
        }).scene,
      );
    expect(labels({ month: "long" })).toContain('"January"');
    expect(labels()).toContain("Jan 10, 2026, 12:00");
  });

  it.each<[string, unknown, string]>([
    ["a misspelled option", { format: { ...usd, curency: "USD" } }, "curency: not an Intl"],
    ["a locale of its own", { format: { ...usd, locale: "de-DE" } }, "locale: not an Intl"],
    ["a value Intl refuses", { format: { style: "currency", currency: "US" } }, "format: Invalid"],
    ["a list", { format: [] }, "format: expected a format"],
    ["a number", { format: 5 }, "format: expected a format"],
    ["another kind's format", { format: { month: "long" } }, '"revenue" holds numbers'],
    ["a label of another type", { label: 5 }, "label: expected text"],
    ["an unknown setting", { titel: "Revenue" }, "titel: unknown setting"],
  ])("load the code that refuses %s", (_, revenue, message) => {
    const config = {
      fields: { revenue },
      marks: [line(sales, { x: "day", y: "revenue" })],
    } as ChartConfig;
    expect(new ChartModel(config).lacks().slice(0, 2)).toEqual([true, true]);
    expect(() => new ChartModel(config, undefined, staticCompilers())).toThrow(message);
  });
});
