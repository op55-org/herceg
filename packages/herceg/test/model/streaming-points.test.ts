// A scatter streaming under a pointer goes on using the pick index of an
// earlier scene; it reads the very points an index built for the scene does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { point } from "../../src/marks/point.ts";
import { PointIndex } from "../../src/marks/point-index.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { seeded } from "../helpers/random.ts";
import { xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** The row and place read at (px, py), or undefined. */
function readAt(model: ChartModel, px: number, py: number) {
  const found = model.inspect(px, py)?.points[0];
  return found && [found.key, found.row, found.px, found.py];
}

describe("points streaming under a pointer", () => {
  // Rows ascending, as time does, or in no order.
  const later = (i: number) => i;
  it.each<
    [string, (i: number, next: () => number) => number, object, Partial<ChartConfig>, boolean?]
  >([
    ["over a window of time", later, {}, {}],
    ["in no order", (_i, next) => next(), {}, {}],
    ["in series", later, { series: "s" }, {}],
    ["on log and reversed axes", later, {}, { x: { domain: [1400, 0] }, y: { type: "log" } }],
    ["zoomed and panned", later, {}, {}, true],
    // The least size, which draws nothing, falls as rows come: rows of the last one then show.
    [
      "sized and colored by fields",
      later,
      { radius: undefined, size: "z", radiusRange: [0, 6], color: "z" },
      {},
    ],
  ])("read as from a new index: %s", async (_name, x, options, config, zooms) => {
    const next = seeded(5);
    // Some values repeat, some are missing, and some not positive.
    const value = (i: number) =>
      i % 11 === 0 ? Number.NaN : i % 7 === 0 ? -next() : Math.round(next() * 40) / 10;
    const rows = (from: number, count: number) => {
      const at = Array.from({ length: count }, (_, i) => from + i);
      return {
        x: at.map((i) => x(i, next)),
        y: at.map(value),
        s: at.map(() => (next() < 0.5 ? "a" : "b")),
        z: at.map((i) => (i % 13 === 0 ? Number.NaN : (i % 3) - Math.floor(i / 60))),
      };
    };
    const data = table(rows(0, 900), { maxRows: 950 });
    const [keeping, building] = [0, 1].map(() => {
      const mark = point(data, { x: "x", y: "y", radius: 3, ...options });
      const model = new ChartModel({ ...config, marks: [mark] });
      model.setSize(400, 300, 1);
      return model;
    }) as [ChartModel, ChartModel];
    // Series follow their rows with code loaded at their first scene.
    keeping.scene(estimateText);
    await import("../../src/marks/split.ts");
    const own = PointIndex.prototype.serves;
    let keep = true;
    let kept = 0;
    vi.spyOn(PointIndex.prototype, "serves").mockImplementation(function (
      this: PointIndex,
      points,
    ) {
      const serves = keep && own.call(this, points);
      if (serves) kept++;
      return serves;
    });
    const read = (model: ChartModel) => {
      keep = model === keeping;
      model.scene(estimateText);
      return Array.from({ length: 60 }, (_, i) =>
        readAt(model, 20 + ((i * 97) % 360), 15 + ((i * 61) % 270)),
      );
    };
    for (let frame = 0; frame < 30; frame++) {
      expect(read(keeping), `frame ${frame}`).toEqual(read(building));
      if (frame === 12) data.replace(300, { y: [0.5] });
      if (zooms && frame % 4 !== 3) {
        const x = [
          [-100, 1400],
          [-50, 1300],
          [300 + frame * 10, 600 + frame * 10],
        ][frame % 4]!;
        for (const model of [keeping, building]) setViewport(model, { x: [x[0]!, x[1]!] });
      }
      data.append(rows(data.rowOffset + data.length, 8));
    }
    expect(kept).toBeGreaterThan(10);
  });

  it("measure points where they are drawn, in 32-bit floats, before and after a zoom", () => {
    const chart = (x: number[], domain?: [number, number]) => {
      const data = table({ x, y: [0, 0.5, 0.5, 1] });
      const model = new ChartModel({
        legend: false,
        ...(domain && { x: { domain }, y: { domain } }),
        marks: [point(data, { x: "x", y: "y" })],
      });
      model.setSize(480, 300, 1);
      model.scene(estimateText);
      /** The row read at the center of `row`. */
      const at = (row: number) =>
        readAt(model, xScale(model)!.map(x[row]!), yScale(model)!.map(0.5))?.[1];
      return { model, at };
    };
    // A thousandth of a pixel apart as drawn, two points tie, and the later is on top.
    expect(chart([0, 0.751, 0.75100231, 1], [0, 1]).at(1)).toBe(2);
    // Points as near before a zoom, but not in it.
    const { model, at } = chart([0, 0.50000599, 0.500006, 1]);
    at(1);
    setViewport(model, { x: [0.5, 0.5001] });
    model.scene(estimateText);
    expect(at(2)).toBe(2);
  });

  it("read only rows drawn, where rounding leaves out one at a view's edge", () => {
    const from = 1.7e12;
    const data = table({ x: [0.07, 0.07, 0.08, 0.27].map((v) => from + v), y: [2, 1, 2, 2] });
    const mark = point(data, { x: "x", y: "y", radius: 6 });
    const view = (a: number, b: number): ChartConfig => ({
      legend: false,
      marks: [mark],
      x: { type: "log", domain: [from + a, from + b] },
      y: { domain: [0, 4] },
    });
    const model = new ChartModel(view(0.05, 0.29));
    model.setSize(480, 300, 1);
    model.scene(estimateText);
    model.inspect(70, 140);
    model.update(view(0.0703, 0.272));
    model.scene(estimateText);
    expect(model.inspect(36, 140)?.points[0]?.row).toBe(2);
  });

  it("read nothing on an axis that places no value", () => {
    // Values a rounding apart, for which an axis this tall finds no ends.
    const data = table({ x: [1, 2], y: [110.00000000000003, 110.00000000000004] });
    const model = new ChartModel({ marks: [point(data, { x: "x", y: "y" })] });
    model.setSize(480, 200, 1);
    model.scene(estimateText);
    expect(yScale(model)!.domain).toEqual([Number.NaN, Number.NaN]);
    expect(model.inspect(200, 150)?.points ?? []).toEqual([]);
  });
});
