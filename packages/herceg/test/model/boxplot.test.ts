import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import type { AxisInspection } from "../../src/model/model.ts";
import type { PointGeometry, RectGeometry, Scene, SegmentGeometry } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { legendOf } from "../helpers/guides.ts";
import { yScale } from "../helpers/scales.ts";

const latency = table({
  region: ["n", "n", "n", "n", "n", "s", "s", "s", "s", "s", "s", "s", "s"],
  version: ["a", "a", "b", "b", "b", "a", "a", "a", "b", "b", "b", "b", "b"],
  ms: [10, 20, 30, 40, 50, 5, 6, 7, 8, 9, 10, 11, 100],
});

const build = building();

const geometry = <T>(scene: Scene, kind: string) =>
  scene.panels[0]!.marks.filter((m) => m.kind === kind) as T[];

describe("boxplot", () => {
  it("draws a box, its lines, and outliers per category, side by side by series", () => {
    const { scene, model } = build({
      marks: [boxplot(latency, { x: "region", y: "ms", series: "version" })],
    });
    expect(legendOf(scene).map((entry) => entry.label)).toEqual(["a", "b"]);
    const boxes = geometry<RectGeometry>(scene, "rect");
    expect(boxes.map((m) => m.count)).toEqual([2, 2]);
    expect(boxes[0]!.fillOpacity).toBe(0.25);
    expect(geometry<SegmentGeometry>(scene, "segments").map((m) => m.count)).toEqual([18, 18]);
    // s/b holds 8 to 11 and 100: 100 is beyond its whisker.
    expect(geometry<PointGeometry>(scene, "point").map((m) => m.count)).toEqual([0, 1]);
    // The y domain reaches the outlier.
    expect(yScale(model)!.domain[1]).toBeGreaterThanOrEqual(100);
    // The two series' boxes in a category sit side by side, not on top of each other.
    const [a, b] = boxes.map((m) => m.rects[0]!);
    expect(b).toBeGreaterThan(a! + boxes[0]!.rects[2]!);
  });

  it("lays boxes along y when the categories are on y", () => {
    const { scene, model } = build({ marks: [boxplot(latency, { x: "ms", y: "region" })] });
    expect(yScale(model)!.type).toBe("band");
    const [box] = geometry<RectGeometry>(scene, "rect");
    // Wider than tall: the box spans values along x.
    expect(box!.rects[2]!).toBeGreaterThan(box!.rects[3]!);
    expect(model.inspectorOf("")?.mode).toBe("nearest-y");
  });

  it("draws what a log axis can place, and nothing of a box it cannot", () => {
    const skewed = table({ g: ["a", "a", "a", "a", "a", "a"], v: [-1, 1, 2, 3, 4, 100] });
    const { scene, model } = build({
      marks: [boxplot(skewed, { x: "g", y: "v" })],
      y: { type: "log" },
    });
    // The box (q1 1.25, q3 3.75) and its upper whisker show; the lower whisker,
    // reaching -1, does not.
    expect(geometry<RectGeometry>(scene, "rect")[0]!.count).toBe(1);
    expect(geometry<SegmentGeometry>(scene, "segments")[0]!.count).toBe(7);
    expect(geometry<PointGeometry>(scene, "point")[0]!.count).toBe(1);
    expect(yScale(model)!.domain[0]).toBeGreaterThan(0);
  });

  it("finds horizontal boxes in view by their whiskers, and grouped boxes where they are", () => {
    const wide = table({ g: ["a", "a", "a", "a", "a"], v: [0, 25, 50, 75, 100] });
    const { scene, model } = build({
      marks: [boxplot(wide, { x: "v", y: "g" })],
      x: { domain: [60, 90] },
    });
    const plot = scene.panels[0]!.plot;
    expect(model.inspect(plot.x + plot.width / 2, plot.y + plot.height / 2)).toBeDefined();
    // Two series with equal medians: "nearest" takes the box under the pointer.
    const pair = table({
      g: ["a", "a", "a", "a"],
      s: ["one", "one", "two", "two"],
      v: [1, 3, 1, 3],
    });
    const grouped = build({
      marks: [boxplot(pair, { x: "g", y: "v", series: "s" })],
      inspection: { mode: "nearest" },
    });
    const [, second] = geometry<RectGeometry>(grouped.scene, "rect");
    const [bx, by, bw, bh] = Array.from(second!.rects.subarray(0, 4)) as number[];
    const hit = grouped.model.inspect(bx! + bw! / 2, by! + bh! / 2) as AxisInspection;
    expect(hit.points.map((p) => p.label)).toEqual(["two"]);
  });
});
