// Common options draw with the chart's first code (docs/architecture.md):
// nothing loads, and the scene, tooltips, and description are those of the
// compilers, which `whole` brings in through an option saying nothing more.
import { afterEach, describe, expect, it, vi } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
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
});
