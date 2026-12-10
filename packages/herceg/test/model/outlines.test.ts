import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import type { RectGeometry, Scene } from "../../src/scene/scene.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { xScale, yScale } from "../helpers/scales.ts";

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config });
  model.setSize(600, 300, 1);
  return { model, scene: model.scene(estimateText) };
}
const rects = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is RectGeometry => m.kind === "rect");
/** Each drawn rectangle's extent along x: its left edge and width. */
const spans = (geometry: RectGeometry) =>
  Array.from({ length: geometry.count }, (_, i) => [
    geometry.rects[i * 4]!,
    geometry.rects[i * 4 + 2]!,
  ]);

const sales = table({
  day: ["mon", "mon", "tue", "tue"],
  s: ["a", "b", "a", "b"],
  n: [3, 4, 5, 2],
});
const values = table({ v: [0, 1, 1, 2, 3, 3, 3, 4], g: ["a", "a", "b", "b", "a", "b", "b", "a"] });

describe("outlines", () => {
  it("draw bars' edges in each series' own color, unless a stroke is given", () => {
    const { scene } = build({
      marks: [bar(sales, { x: "day", y: "n", series: "s", outline: true, fillOpacity: 0 })],
    });
    const [a, b] = rects(scene);
    expect(a!.edge?.stroke).toBe(a!.fill);
    expect(b!.edge?.stroke).toBe(b!.fill);
    expect(a!.fill).not.toBe(b!.fill);
    expect([a!.edge?.width, a!.fillOpacity]).toEqual([1, 0]);
    const given = build({
      marks: [bar(sales, { x: "day", y: "n", series: "s", outline: true, stroke: "#111111" })],
    });
    expect(rects(given.scene).map((r) => r.edge?.stroke)).toEqual(["#111111", "#111111"]);
    expect(rects(build({ marks: [bar(sales, { x: "day", y: "n" })] }).scene)[0]!.edge).toBe(
      undefined,
    );
  });

  it("draw histogram bars' edges in their series' color", () => {
    const { scene } = build({
      marks: [histogram(values, { x: "v", series: "g", bins: [0, 2, 4], outline: true })],
    });
    for (const geometry of rects(scene)) expect(geometry.edge?.stroke).toBe(geometry.fill);
  });
});

describe("histogram shrink", () => {
  it("narrows each bar to its share of the bin, centered, before dodging", () => {
    const bins = [0, 2, 4];
    const drawn = (shrink?: number) =>
      spans(
        rects(
          build({
            marks: [
              histogram(values, { x: "v", bins, ...(shrink === undefined ? {} : { shrink }) }),
            ],
          }).scene,
        )[0]!,
      );
    const plain = drawn();
    const half = drawn(0.5);
    // The bins' width in pixels: from one bar's center to the next.
    const bin = plain[1]![0]! + plain[1]![1]! / 2 - (plain[0]![0]! + plain[0]![1]! / 2);
    for (const [k, [left, width]] of half.entries()) {
      expect(width).toBeCloseTo(bin / 2, 3);
      expect(left! + width! / 2).toBeCloseTo(plain[k]![0]! + plain[k]![1]! / 2, 3);
    }
    // A share too close to 1 to narrow a bar past the pixel between bars keeps
    // it there: shrink never widens a bar.
    expect(plain[0]![1]!).toBeCloseTo(bin - 1, 3);
    expect(drawn(1)).toEqual(plain);
    expect(drawn(0.9999)).toEqual(plain);
    // Dodged series split the shrunk bar, centered in the bin.
    const dodged = (shrink: number) =>
      rects(
        build({ marks: [histogram(values, { x: "v", series: "g", bins, shrink, dodge: true })] })
          .scene,
      ).map((geometry) => spans(geometry)[0]!);
    const [whole, other] = dodged(1);
    const [first, second] = dodged(0.5);
    // Unshrunk, the two bars share the bin less its pixel.
    expect(first![1]! + second![1]!).toBeCloseTo((whole![1]! + other![1]! + 1) / 2, 3);
    expect(first![0]! + (first![1]! + second![1]!) / 2).toBeCloseTo(
      whole![0]! + (whole![1]! + other![1]!) / 2,
      3,
    );
  });

  it("is refused where it means nothing", () => {
    for (const [options, message] of [
      [{ shrink: 0 }, "histogram shrink: expected a share of the bin above 0, up to 1; received 0"],
      [
        { shrink: 1.5 },
        "histogram shrink: expected a share of the bin above 0, up to 1; received 1.5",
      ],
      [
        { shrink: 0.5, element: "step" },
        'histogram shrink: for bars, whose steps and polygons fill their bins and draw their outlines; drop shrink, or draw element: "bars"',
      ],
      [
        { outline: true, element: "poly" },
        'histogram outline: for bars, whose steps and polygons fill their bins and draw their outlines; drop outline, or draw element: "bars"',
      ],
    ] as const)
      expect(() => histogram(values, { x: "v", ...(options as object) })).toThrow(message);
    const spec = (options: object) => ({
      data: { d: { columns: { v: [1, 2], w: [3, 4] } } },
      marks: [{ type: "histogram", data: "d", x: "v", ...options }],
    });
    expect(() => validateSpec(spec({ shrink: -1 }))).toThrow(
      "marks[0].shrink: expected a share of the bin above 0, up to 1; received -1",
    );
    expect(() => validateSpec(spec({ y: "w", shrink: 0.5 }))).toThrow(
      "histogram shrink: for bars of x or y; a 2D histogram of both takes none, so drop it",
    );
    expect(() => validateSpec(spec({ threshold: 1 }))).toThrow(
      "histogram threshold: colors the cells of 2D histograms of x and y; bars take fill",
    );
    expect(() => validateSpec(spec({ y: "w", threshold: -1 }))).toThrow(
      "marks[0].threshold: expected a number of at least 0, or false; received -1",
    );
  });
});

describe("2D histogram thresholds", () => {
  const pairs = table({
    x: [0, 0, 0, 1, 1, 3, 3, 3, 3],
    y: [0, 0, 0, 0, 3, 3, 3, 3, 0.5],
  });
  const cells = (threshold?: number | false) =>
    build({
      marks: [
        histogram(pairs, {
          x: "x",
          y: "y",
          bins: { x: [0, 2, 4], y: [0, 2, 4] },
          ...(threshold !== undefined && { threshold }),
        }),
      ],
    })
      .model.series()
      .map((s) => Array.from({ length: s.length }, (_, k) => [s.x[k]!, s.y[k]!, s.values[k]!]))[0];

  it("leave out cells measuring at most the threshold, or with false none", () => {
    // Bins: [0, 2) x [0, 2) holds 4, [2, 4] x [0, 2) 1, [0, 2) x [2, 4] 1, [2, 4] x [2, 4] 3.
    expect(cells()).toEqual([
      [1, 1, 4],
      [3, 1, 1],
      [1, 3, 1],
      [3, 3, 3],
    ]);
    expect(cells(0)).toEqual(cells());
    expect(cells(1)).toEqual([
      [1, 1, 4],
      [3, 3, 3],
    ]);
    expect(cells(3)).toEqual([[1, 1, 4]]);
    const sparse = table({ x: [0, 3], y: [0, 3] });
    const every = build({
      marks: [
        histogram(sparse, {
          x: "x",
          y: "y",
          bins: { x: [0, 2, 4], y: [0, 2, 4] },
          threshold: false,
        }),
      ],
    }).model.series()[0]!;
    expect(Array.from(every.values)).toEqual([1, 0, 0, 1]);
  });

  it("keep their bins' extents and say so when they leave out every cell", () => {
    const few = table({ x: [11, 12, 13], y: [21, 22, 23] });
    const { model } = build({
      marks: [histogram(few, { x: "x", y: "y", bins: { x: [10, 15], y: [20, 25] }, threshold: 3 })],
    });
    expect(model.series()[0]!.length).toBe(0);
    expect(xScale(model)!.domain).toEqual([10, 15]);
    expect(yScale(model)!.domain).toEqual([20, 25]);
    expect(describeChart(model)).toContain(
      "3 values in 1 by 1 bins of x from 10 to 15 and y from 20 to 25, every cell measuring at most 3",
    );
  });

  it("draw every cell with false even when all are empty", () => {
    const weightless = table({ x: [0], y: [0], w: [0] });
    const drawn = (threshold?: false) =>
      build({
        marks: [
          histogram(weightless, {
            x: "x",
            y: "y",
            weight: "w",
            bins: { x: [0, 2, 4], y: [0, 2, 4] },
            ...(threshold !== undefined && { threshold }),
          }),
        ],
      }).scene.panels[0]!.marks.filter((m) => m.kind === "raster");
    expect(drawn()).toEqual([]);
    const [image] = drawn(false);
    expect(image).toMatchObject({ columns: 2, rows: 2 });
  });

  it("draw every cell with false on their bins' extents when no row falls in them", () => {
    const outside = table({ x: [0], y: [0] });
    const { model, scene } = build({
      marks: [
        histogram(outside, {
          x: "x",
          y: "y",
          bins: { x: [10, 15], y: [20, 25] },
          threshold: false,
        }),
      ],
    });
    expect(xScale(model)!.domain).toEqual([10, 15]);
    expect(yScale(model)!.domain).toEqual([20, 25]);
    expect(scene.panels[0]!.marks.filter((m) => m.kind === "raster")).toHaveLength(1);
  });
});
