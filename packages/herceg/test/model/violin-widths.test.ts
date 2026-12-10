import { describe, expect, it } from "vitest";
import { bandwidthOf, kde } from "../../src/data/density.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import type { AreaGeometry, Scene } from "../../src/scene/scene.ts";
import { validateSpec } from "../../src/spec/validate.ts";

/** R's rule of thumb, the default bandwidth. */
const nrd0 = (sorted: ArrayLike<number>) => bandwidthOf(sorted, undefined);

/** The density at `x` by summing every value's kernel. */
function direct(values: readonly number[], bandwidth: number, x: number): number {
  let sum = 0;
  for (const v of values) sum += Math.exp(-0.5 * ((x - v) / bandwidth) ** 2);
  return sum / (values.length * bandwidth * Math.sqrt(2 * Math.PI));
}

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config });
  model.setSize(600, 300, 1);
  return model.scene(estimateText);
}

/**
 * The widest each violin of a panel's areas is drawn, in pixels, by area
 * mark (series) and violin, in drawing order: half the span between its
 * upper and lower edges at its widest.
 */
function widths(scene: Scene, panel = 0): number[][] {
  const areas = scene.panels[panel]!.marks.filter((m) => m.kind === "area") as AreaGeometry[];
  return areas.map(({ upper, lower }) =>
    Array.from({ length: upper.starts.length }, (_, run) => {
      let widest = 0;
      for (let i = upper.starts[run]!; i < upper.runEnd(run); i++)
        widest = Math.max(widest, Math.abs(upper.coords[i * 2]! - lower!.coords[i * 2]!) / 2);
      return widest;
    }),
  );
}

// Seven values in "a", tightly spread; four in "b", widely: "a" peaks higher.
const groups = table({
  g: ["a", "a", "a", "a", "a", "a", "a", "b", "b", "b", "b"],
  v: [10, 11, 11.5, 12, 12.5, 13, 14, 0, 10, 20, 30],
});
const values = { a: [10, 11, 11.5, 12, 12.5, 13, 14], b: [0, 10, 20, 30] };

describe("violin bandwidths", () => {
  // SciPy's gaussian_kde(v, bw_method).set_bandwidth(factor * adjust): sqrt(covariance).
  const sample = [1, 2, 2.5, 3, 3.5, 4, 7, 7.5];
  it.each([
    ["scott", 1, 1.5263972853586045],
    ["silverman", 0.5, 0.8083981977820106],
    [0.4, 2, 1.8508685219956296],
  ] as const)("takes %s times %s as SciPy does", (method, adjust, scipy) => {
    expect(bandwidthOf(sample, { method, adjust })).toBeCloseTo(scipy, 12);
  });

  it("keeps a number, R's rule by default, and 0 for values that do not vary", () => {
    expect(bandwidthOf(sample, 0.3)).toBe(0.3);
    expect(bandwidthOf(sample, undefined)).toBe(nrd0(sample));
    expect(bandwidthOf(sample, { adjust: 2 })).toBeCloseTo(2 * nrd0(sample), 12);
    expect(bandwidthOf([4, 4, 4], { method: "scott" })).toBe(0);
    expect(bandwidthOf([4], { method: 0.5 })).toBe(0);
  });
});

describe("violin grids", () => {
  it("estimates at `size` points from `cut` bandwidths past the values, as Seaborn's grid", () => {
    const bandwidth = bandwidthOf(values.b, { method: "scott" });
    const density = kde(values.b, bandwidth, 2, 100)!;
    expect(density.values.length).toBe(100);
    expect(density.lo).toBeCloseTo(0 - 2 * bandwidth, 12);
    expect(density.hi).toBeCloseTo(30 + 2 * bandwidth, 12);
    const peak = Math.max(...density.values);
    for (let i = 0; i < 100; i += 3) {
      const exact = direct(values.b, bandwidth, density.lo + i * density.step);
      expect(Math.abs(density.values[i]! - exact)).toBeLessThan(peak * 0.01);
    }
  });

  it("ends at the extreme values with a cut of 0, even on a coarse grid", () => {
    const outlier = [0, 0.1, 0.2, 0.3, 1000];
    for (const size of [undefined, 3, 50]) {
      const density = kde(outlier, nrd0(outlier), 0, size)!;
      expect([density.lo, density.hi]).toEqual([0, 1000]);
    }
    // The engine's own grid of the default span still ends a spacing past them.
    const own = kde(outlier, nrd0(outlier))!;
    expect(own.lo).toBeLessThan(0);
  });
});

describe("violin widths", () => {
  it('compares violins by "width" (each its own), "area", or "count"', () => {
    const draw = (densityNorm?: "width" | "area" | "count") =>
      widths(
        build({
          marks: [
            violin(groups, {
              x: "g",
              y: "v",
              bandwidth: { method: "scott" },
              ...(densityNorm && { densityNorm }),
            }),
          ],
        }),
      )[0]!;
    const [a, b] = draw();
    expect(a).toBeCloseTo(b!, 3);
    expect(draw("width")).toEqual(draw());
    // "area": one density scale, so the wider spread is narrower by its peaks' ratio.
    const peaks = (["a", "b"] as const).map((g) => {
      const density = kde(values[g], bandwidthOf(values[g], { method: "scott" }))!;
      return Math.max(...density.values);
    });
    const [areaA, areaB] = draw("area");
    expect(areaA).toBeCloseTo(a!, 3);
    expect(areaB! / areaA!).toBeCloseTo(peaks[1]! / peaks[0]!, 2);
    // "count": as wide as each one's share of the largest count.
    const [countA, countB] = draw("count");
    expect(countA).toBeCloseTo(a!, 3);
    expect(countB! / countA!).toBeCloseTo(4 / 7, 3);
  });

  it("compares within each series, or with commonNorm across series and panels", () => {
    const split = table({
      p: ["P", "P", "P", "P", "P", "P", "P", "P", "Q", "Q", "Q", "Q"],
      g: ["a", "a", "a", "a", "a", "a", "a", "a", "a", "a", "a", "a"],
      s: ["x", "x", "x", "x", "y", "y", "y", "y", "x", "x", "x", "x"],
      v: [1, 2, 2, 3, 0, 10, 20, 30, 5, 6, 6, 7],
    });
    const draw = (commonNorm?: boolean, faceted = false) =>
      build({
        marks: [
          violin(split, {
            x: "g",
            y: "v",
            series: "s",
            bandwidth: 1,
            densityNorm: "count",
            ...(commonNorm !== undefined && { commonNorm }),
          }),
        ],
        ...(faceted ? { facet: facet("p") } : {}),
      });
    // Within each series, a lone violin is as wide as any.
    const [x, y] = widths(draw()).map((series) => series[0]!);
    expect(x).toBeCloseTo(y!, 3);
    // Pooled, series y's 4 values are half as wide as x's 8.
    const [xs, ys] = widths(draw(true)).map((series) => series[0]!);
    expect(ys! / xs!).toBeCloseTo(4 / 8, 3);
    // Facets: each panel's own, unless pooled across panels.
    const apart = draw(false, true);
    expect(widths(apart, 1)[0]![0]).toBeCloseTo(widths(apart, 0)[0]![0]!, 3);
    const pooled = draw(true, true);
    expect(widths(pooled, 1)[0]![0]! / widths(pooled, 0)[0]![0]!).toBeCloseTo(1, 3);
    expect(widths(pooled, 0)[1]![0]! / widths(pooled, 0)[0]![0]!).toBeCloseTo(1, 3);
  });

  it("refuses options it cannot take, in the spec and in the mark", () => {
    const spec = (options: object) => ({
      data: { d: { columns: { g: ["a"], v: [1] } } },
      marks: [{ type: "violin", data: "d", x: "g", y: "v", ...options }],
    });
    for (const [options, message] of [
      [
        { bandwidth: "scott" },
        'marks[0].bandwidth: expected a positive number or { method, adjust }; received "scott"',
      ],
      [
        { bandwidth: { method: "nrd" } },
        'marks[0].bandwidth.method: expected "nrd0", "scott", or "silverman"; received "nrd"',
      ],
      [
        { bandwidth: { method: 0 } },
        "marks[0].bandwidth.method: expected a positive number; received 0",
      ],
      [
        { bandwidth: { adjust: -1 } },
        "marks[0].bandwidth.adjust: expected a positive number; received -1",
      ],
      [{ cut: -1 }, "marks[0].cut: expected a number of at least 0; received -1"],
      [{ gridSize: 1 }, "marks[0].gridSize: expected a whole number from 2 to 512; received 1"],
      [{ gridSize: 600 }, "marks[0].gridSize: expected a whole number from 2 to 512; received 600"],
      [
        { densityNorm: "peak" },
        'marks[0].densityNorm: expected "width", "area", or "count"; received "peak"',
      ],
      [{ commonNorm: 1 }, "marks[0].commonNorm: expected true or false; received 1"],
    ] as const)
      expect(() => validateSpec(spec(options))).toThrow(message);
    expect(() => violin(groups, { x: "g", y: "v", gridSize: 2.5 })).toThrow(
      "violin gridSize: expected a whole number from 2 to 512; received 2.5",
    );
    expect(() =>
      violin(groups, { x: "g", y: "v", bandwidth: { method: "nrd" as "nrd0" } }),
    ).toThrow(
      'violin bandwidth.method: expected "nrd0", "scott", "silverman", or a positive factor',
    );
    expect(() => violin(groups, { x: "g", y: "v", cut: Number.NaN })).toThrow(
      "violin cut: expected a number of at least 0; received NaN",
    );
  });
});
