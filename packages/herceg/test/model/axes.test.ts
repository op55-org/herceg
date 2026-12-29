// A second y axis on the right for marks with `axis: "right"`.
import { describe, expect, it } from "vitest";
import { binEdges } from "../../src/data/bins.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { custom } from "../../src/marks/custom.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { text } from "../../src/marks/text.ts";
import { describeChart } from "../../src/model/describe.ts";
import type { AxisInspection, ChartConfig } from "../../src/model/model.ts";
import type { LineGeometry, PointGeometry, RuleGeometry, Scene } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { gridAt } from "../helpers/grid.ts";
import { positionOf } from "../helpers/keyboard.ts";
import { xScale, yRightScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

const build = building();

const axis = (scene: Scene, orient: "left" | "right") =>
  scene.panels[0]!.axes.find((a) => a.side === orient);

const traffic = table({
  t: [0, 1, 2, 3],
  latency: [12, 18, 9, 15],
  requests: [1200, 4800, 3100, 2600],
});

describe("right y axis", () => {
  it("gives marks on the right their own scale, labels, and margin", () => {
    const { scene, model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
      ],
      yRight: { title: "req/s" },
    });
    const left = yScale(model)!;
    const right = yRightScale(model)!;
    expect(left.domain[1]).toBeLessThan(100);
    expect(right.domain[1]).toBeGreaterThanOrEqual(4800);
    const rightAxis = axis(scene, "right")!;
    expect(rightAxis.edge).toBe(scene.panels[0]!.plot.x + scene.panels[0]!.plot.width);
    expect(rightAxis.ticks.map((t) => t.label)).toContain("4,000");
    expect(rightAxis.title?.text).toBe("req/s");
    // The right series is drawn with the right scale.
    const [, requests] = scene.panels[0]!.marks as LineGeometry[];
    expect(requests!.path.coords[1]).toBeCloseTo(right.map(1200), 3);
    // Grid lines follow the left axis.
    expect(gridAt(scene.panels[0]!, "y")).toEqual(
      axis(scene, "left")!.ticks.map((t) => t.position),
    );
  });

  it("formats each series' tooltip values by its own axis", () => {
    const { scene, model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
      ],
      yRight: { format: { notation: "compact" }, tooltipFormat: { notation: "compact" } },
    });
    const inspection = model.inspect(xScale(model)!.map(1), scene.panels[0]!.plot.y + 10)!;
    expect(inspection.points.map((p) => p.text)).toEqual(["18", "4.8K"]);
    // The right axis' format writes its ticks alone.
    const ticked = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
      ],
      yRight: { format: { notation: "compact" } },
    });
    expect(axis(ticked.scene, "right")!.ticks.map((t) => t.label)).toContain("4K");
    const shown = ticked.model.inspect(xScale(ticked.model)!.map(1), scene.panels[0]!.plot.y + 10)!;
    expect(shown.points.map((p) => p.text)).toEqual(["18", "4,800"]);
    expect(inspection.points[1]!.py).toBeCloseTo(yRightScale(model)!.map(4800), 3);
  });

  it("leave the left axis out and draw grid lines for the right one when every mark is there", () => {
    const { scene, model } = build({
      marks: [line(traffic, { x: "t", y: "requests", axis: "right" })],
    });
    expect(axis(scene, "left")).toBeUndefined();
    expect(gridAt(scene.panels[0]!, "y").length).toBeGreaterThan(0);
    expect(gridAt(scene.panels[0]!, "y")[0]).toBeCloseTo(
      axis(scene, "right")!.ticks[0]!.position,
      3,
    );
    expect(yRightScale(model)!.domain[1]).toBeGreaterThanOrEqual(4800);
  });

  it("place annotations on the right axis and count them toward it", () => {
    const { scene, model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
        rule({ y: 9000, label: "capacity", axis: "right", contributeDomain: true }),
      ],
    });
    expect(yRightScale(model)!.domain[1]).toBeGreaterThanOrEqual(9000);
    expect(yScale(model)!.domain[1]).toBeLessThan(100);
    const capacity = scene.panels[0]!.marks.find((m): m is RuleGeometry => m.kind === "rule")!;
    expect(capacity.y1).toBeCloseTo(yRightScale(model)!.map(9000), 3);
  });

  it("fit the right axis to its visible series", () => {
    const { model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: ["requests", "latency"], axis: "right" }),
      ],
    });
    model.hidden.add(model.series()[1]!.key);
    model.scene(estimateText);
    expect(yRightScale(model)!.domain[1]).toBeLessThan(100);
  });

  it("stay in place while their series are hidden", () => {
    const { model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
      ],
    });
    for (const keys of [[0], [1], [0, 1]]) {
      model.hidden.clear();
      for (const i of keys) model.hidden.add(model.series()[i]!.key);
      const orients = model.scene(estimateText).panels[0]!.axes.map((a) => a.side);
      expect(orients).toEqual(["bottom", "left", "right"]);
    }
  });

  it("widen the right margin at once and narrow it only on resize", () => {
    const live = table({ t: [0, 1], v: [1, 2] });
    const { model, scene } = build({
      marks: [line(live, { x: "t", y: "v", axis: "right" })],
    });
    const margin = (s: Scene) => s.width - s.panels[0]!.plot.x - s.panels[0]!.plot.width;
    const narrow = margin(scene);
    live.reset({ t: [0, 1], v: [1, 2_000_000] });
    const wide = margin(model.scene(estimateText));
    expect(wide).toBeGreaterThan(narrow);
    live.reset({ t: [0, 1], v: [1, 2] });
    expect(margin(model.scene(estimateText))).toBe(wide);
    model.setSize(500, 300, 1);
    expect(margin(model.scene(estimateText))).toBe(narrow);
  });

  it("refuse categories and marks placed along y", () => {
    const sales = table({ region: ["N", "S"], v: [1, 2] });
    // Types refuse this too; untyped callers and specs get an error.
    const sideways = { x: "v", y: "region", axis: "right" } as never;
    expect(() => build({ marks: [bar(sales, sideways)] })).toThrow(
      "bar axis: marks along y cannot use the right axis; drop axis",
    );
  });

  it("snap nearest-y within one axis", () => {
    const pair = table({ t: [0, 1, 2], a: [0, 4, 10], b: [5, 500, 1000] });
    const { model } = build({
      marks: [line(pair, { x: "t", y: "a" }), line(pair, { x: "t", y: "b", axis: "right" })],
      y: { domain: [0, 10] },
      yRight: { domain: [0, 1000] },
      inspection: { mode: "nearest-y" },
    });
    const left = yScale(model)!;
    // b is 5 on the right axis, far below the pointer; only left values count.
    const hit = model.inspect(xScale(model)!.map(1), left.map(5)) as AxisInspection;
    expect(hit.points.map((p) => p.text)).toEqual(["4"]);
    expect(hit.position).toBeCloseTo(left.map(4), 3);
    // With every series on the right, the right axis is the one followed.
    const only = build({
      marks: [line(pair, { x: "t", y: "b", axis: "right" })],
      inspection: { mode: "nearest-y" },
    }).model;
    const right = yRightScale(only)!;
    const along = only.inspect(xScale(only)!.map(1), right.map(500)) as AxisInspection;
    expect(along.points.map((p) => p.text)).toEqual(["500"]);
    expect(along.position).toBeCloseTo(right.map(500), 3);
  });

  it("describe values with their own axis' format and name each series' axis", () => {
    const { model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
        rule({ y: 5, axis: "right" }),
      ],
      y: { title: "ms", tooltipFormat: { style: "currency", currency: "USD" } },
      yRight: { tooltipFormat: { style: "unit", unit: "meter" } },
    });
    const text = describeChart(model);
    expect(text).toContain("Rule: y 5 m.");
    expect(text).toContain("latency (left axis, ms): 4 points");
    expect(text).toContain("requests (right axis): 4 points");
    // With one axis, series are not labeled by side.
    const single = build({ marks: [line(traffic, { x: "t", y: "latency" })] }).model;
    expect(describeChart(single)).toContain("latency: 4 points");
  });

  it("keep room x labels took at the right edge until a resize", () => {
    const live = table({ t: [0, 100_000_000], v: [1, 2] });
    const { model, scene } = build({ marks: [line(live, { x: "t", y: "v" })] });
    const margin = (s: Scene) => s.width - s.panels[0]!.plot.x - s.panels[0]!.plot.width;
    const wide = margin(scene);
    expect(wide).toBeGreaterThan(12);
    live.reset({ t: [0, 1], v: [1, 2] });
    expect(margin(model.scene(estimateText))).toBe(wide);
    model.setSize(500, 300, 1);
    expect(margin(model.scene(estimateText))).toBeLessThan(wide);
  });

  it("let custom marks draw with the right axis' scale", () => {
    let mapped = Number.NaN;
    let overlay = Number.NaN;
    const { model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        custom(traffic, {
          x: "t",
          y: "requests",
          axis: "right",
          draw: ({ y }) => {
            mapped = y(4800);
          },
        }),
        custom({
          axis: "right",
          draw: ({ y }) => {
            overlay = y(1200);
          },
        }),
      ],
    });
    const right = yRightScale(model)!;
    expect(right.domain[1]).toBeGreaterThanOrEqual(4800);
    expect(mapped).toBeCloseTo(right.map(4800), 3);
    expect(overlay).toBeCloseTo(right.map(1200), 3);
  });

  it("depend on marks, not on the view or the data in it", () => {
    const notes = table({ t: [1], v: [500], name: ["peak"] });
    const note = text(notes, {
      x: "t",
      y: "v",
      label: { field: "name" },
      axis: "right",
    });
    const { model } = build({
      marks: [line(traffic, { x: "t", y: "latency" }), note],
      y: { domain: [0, 50], tooltipFormat: { style: "currency", currency: "USD" } },
      yRight: { domain: [0, 1000], tooltipFormat: { style: "unit", unit: "meter" } },
    });
    setViewport(model, [1.5, 2]);
    const scene = model.scene(estimateText);
    // The note is out of view, but still the right axis' mark.
    expect(axis(scene, "right")).toBeDefined();
    expect(describeChart(model)).toContain("y 500 m");
  });

  it("give edge labels bounded room that does not grow on redraws", () => {
    const long = table({ c: ["A moderately long category"], v: [1] });
    const { model, scene } = build({ marks: [bar(long, { x: "c", y: "v" })] }, 100, 100);
    const margin = (s: Scene) => s.width - s.panels[0]!.plot.x - s.panels[0]!.plot.width;
    const first = margin(scene);
    expect(first).toBeLessThanOrEqual(25);
    for (let i = 0; i < 3; i++) expect(margin(model.scene(estimateText))).toBe(first);
  });

  it("inspect right series by keyboard, by nearest point, and along y", () => {
    const { scene, model } = build({
      marks: [
        line(traffic, { x: "t", y: "latency" }),
        line(traffic, { x: "t", y: "requests", axis: "right" }),
      ],
      yRight: { tooltipFormat: { notation: "compact" } },
    });
    const x = xScale(model)!;
    const right = yRightScale(model)!;
    const requests = model.series()[1]!;
    const keyed = positionOf(model, requests.key, 1)!;
    const point = keyed.points.find((p) => p.key === requests.key)!;
    expect(point.text).toBe("4.8K");
    expect(point.py).toBeCloseTo(right.map(4800), 3);
    const near = model.inspect(x.map(1), right.map(4800), "nearest")!;
    expect(near.points.map((p) => p.label)).toEqual(["requests"]);
    // With the left series hidden, nearest-y follows the right axis and
    // labels the value with its format.
    model.hidden.add(model.series()[0]!.key);
    model.scene(estimateText);
    const along = model.inspect(scene.panels[0]!.plot.x + 5, right.map(3100), "nearest-y")!;
    expect(along.label).toBe("3.1K");
    expect(along.points.map((p) => p.text)).toEqual(["3.1K"]);
  });
});

describe("averages of equal numbers", () => {
  // Sums of 99.9 over groups of 3, 10, and 4 rows, divided.
  const averages = table({ t: [1, 2, 3], v: [99.90000000000002, 99.89999999999999, 99.9] });
  const level = (config: Partial<ChartConfig>) =>
    build({ marks: [line(averages, { x: "t", y: "v" })], ...config }).model;

  it("are drawn level, as equal numbers are, unless the domain is set", () => {
    const [lo, hi] = yScale(level({}))!.domain as [number, number];
    expect(lo).toBeLessThan(90);
    expect(hi).toBeGreaterThan(109);
    const domain: [number, number] = [99.89999999999999, 99.90000000000002];
    expect(yScale(level({ y: { domain } }))!.domain).toEqual(domain);
  });

  it("are drawn level on a scale of the chart's own", () => {
    const { scene } = build({
      marks: [line(averages, { x: "t", y: { field: "v", scale: "depth" } })],
      scales: { depth: { type: "linear", nice: false } },
    });
    const { path } = scene.panels[0]!.marks[0] as LineGeometry;
    const y = [1, 3, 5].map((i) => path.coords[i]!);
    expect(Math.max(...y) - Math.min(...y)).toBeLessThan(0.01);
  });

  it("are drawn at one place of an x axis over categories, and count in one bin", () => {
    const v = [99.90000000000002, 99.89999999999999, 99.9];
    const named = table({ name: ["a", "b", "c"], v });
    const { model } = build({ marks: [point(named, { x: "v", y: "name" })] });
    const [lo, hi] = xScale(model)!.domain as [number, number];
    expect(lo).toBeLessThan(91);
    expect(hi).toBeGreaterThan(109);
    const range = { min: Math.min(...v), max: Math.max(...v), finite: 3 };
    expect(binEdges(undefined, range, 5)).toHaveLength(2);
    // Times stay apart, by fractions of a millisecond too.
    const at = { min: 1.7e12 + 0.5, max: 1.7e12 + 100.5, finite: 2 };
    expect(binEdges(undefined, at, 5, (from, to) => [from, from + 50, to])).toHaveLength(3);
    // The bin reaches the far end where a rounding is wider than it.
    const edges = binEdges(undefined, { min: 1e12 + 0.5, max: 1e12 + 60, finite: 2 }, 5);
    expect(edges).toHaveLength(2);
    expect(edges[1]).toBeGreaterThanOrEqual(1e12 + 60);
  });

  it("take one color of a ramp, unless its domain is set", () => {
    const colors = (set: { colorDomain?: [number, number]; colorMidpoint?: number }) => {
      const mark = point(averages, { x: "t", y: "t", color: "v", ...set });
      const { scene } = build({ marks: [mark] });
      const points = scene.panels[0]!.marks.find((g) => g.kind === "point") as PointGeometry;
      return new Set(points.colors!.index.slice(0, 3)).size;
    };
    expect(colors({})).toBe(1);
    expect(colors({ colorMidpoint: 99.9 })).toBe(1);
    expect(colors({ colorDomain: [99.89999999999999, 99.90000000000002] })).toBe(3);
  });
});

describe("ticks on axes widened for glyphs", () => {
  it("fall on the rounded values, however short the axis", () => {
    // Points from -5 to 25 round to -20..40 at two ticks' height; widened
    // for the points' radius, that span would step by 50 and keep only 0.
    const spread = table({ t: [0, 1, 2, 3], v: [-5, 25, 10, 0] });
    const labels = (height: number) => {
      const { scene, model } = build({ marks: [point(spread, { x: "t", y: "v" })] }, 400, height);
      return { plot: model.panels()[0]!.plot.height, ticks: axis(scene, "left")!.ticks };
    };
    const short = labels(130);
    expect(short.plot).toBeLessThan(101);
    expect(short.ticks.map((t) => t.label)).toEqual(["-20", "0", "20", "40"]);
  });
});
