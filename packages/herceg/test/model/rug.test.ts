import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rug } from "../../src/marks/rug.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { Scene, SegmentGeometry } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { legendOf } from "../helpers/guides.ts";
import { positionOf, stopsOf } from "../helpers/keyboard.ts";
import { panelSeries, xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config });
  model.setSize(600, 300, 2);
  return { model, scene: model.scene(estimateText) };
}
const ticks = (scene: Scene, panel = 0) =>
  scene.panels[panel]!.marks.filter((m): m is SegmentGeometry => m.kind === "segments");
const endpoints = (g: SegmentGeometry, i = 0) => Array.from(g.coords.subarray(i * 4, i * 4 + 4));
const observations = table({ v: [3, 1, 2, 2], g: ["a", "a", "b", "b"] });

describe("rug", () => {
  it.each(["bottom", "top", "left", "right"] as const)(
    "draws inward from %s through zoom",
    (side) => {
      const alongX = side === "bottom" || side === "top";
      const mark = alongX
        ? rug(observations, { x: "v", side, length: 12 })
        : rug(observations, { y: "v", side, length: 12 });
      const { model, scene } = build({
        marks: [mark],
        x: { domain: [0, 4] },
        y: { domain: [0, 4] },
      });
      const check = (drawn: Scene) => {
        const { plot } = drawn.panels[0]!;
        const [x1, y1, x2, y2] = endpoints(ticks(drawn)[0]!);
        const value = alongX ? xScale(model)!.map(1) : yScale(model)!.map(1);
        const edge =
          side === "bottom"
            ? plot.y + plot.height
            : side === "top"
              ? plot.y
              : side === "right"
                ? plot.x + plot.width
                : plot.x;
        if (alongX) {
          expect(x1).toBeCloseTo(value, 3);
          expect(x2).toBeCloseTo(value, 3);
          expect(y1).toBeCloseTo(edge, 3);
          expect(y2).toBeCloseTo(edge + (side === "bottom" ? -12 : 12), 3);
        } else {
          expect(y1).toBeCloseTo(value, 3);
          expect(y2).toBeCloseTo(value, 3);
          expect(x1).toBeCloseTo(edge, 3);
          expect(x2).toBeCloseTo(edge + (side === "right" ? -12 : 12), 3);
        }
      };
      check(scene);
      setViewport(model, [0.5, 2.5]);
      setViewport(model, { y: [0.5, 2.5], yRight: null });
      const zoom = model.scene(estimateText);
      expect(ticks(zoom)[0]!.count).toBe(3);
      check(zoom);
    },
  );

  it.each(["x", "y"] as const)("widens only %s, with a usable other domain", (axis) => {
    const t = table({ v: [100, 200] });
    const { model } = build({ marks: [axis === "x" ? rug(t, { x: "v" }) : rug(t, { y: "v" })] });
    const own = axis === "x" ? xScale(model)! : yScale(model)!;
    const other = axis === "x" ? yScale(model)! : xScale(model)!;
    expect(own.domain[0]).toBeLessThanOrEqual(100);
    expect(own.domain[1]).toBeGreaterThanOrEqual(200);
    expect(other.domain[1]).toBeLessThan(10);
    expect(other.domain[1]).toBeGreaterThan(other.domain[0]);
  });

  it.each(["x", "y"] as const)("draws its end ticks whole on a fitted %s domain", (axis) => {
    // Ends the domain would otherwise stop at: y rounds to them, x fits them.
    const t = table({ v: [1, 3] });
    const mark =
      axis === "x" ? rug(t, { x: "v", strokeWidth: 4 }) : rug(t, { y: "v", strokeWidth: 4 });
    const { model, scene } = build({ marks: [mark] });
    const { plot } = scene.panels[0]!;
    const scale = axis === "x" ? xScale(model)! : yScale(model)!;
    const [low, high] =
      axis === "x" ? [plot.x, plot.x + plot.width] : [plot.y, plot.y + plot.height];
    const ends = [scale.map(1), scale.map(3)].sort((a, b) => a - b);
    // Each tick reaches half its width past its value.
    expect(ends[0]! - 2).toBeGreaterThanOrEqual(low - 1e-9);
    expect(ends[1]! + 2).toBeLessThanOrEqual(high + 1e-9);
    // An explicit domain is kept exact.
    const fixed = build({ marks: [mark], [axis]: { domain: [1, 3] } });
    expect((axis === "x" ? xScale(fixed.model) : yScale(fixed.model))!.domain).toEqual([1, 3]);
  });

  it("leaves companion domains alone, including log and category axes", () => {
    const t = table({ x: [1, 2], y: [100, 200], c: ["a", "b"] });
    for (const y of ["y", "c"] as const) {
      const marks = [point(t, { x: "x", y })];
      const config: ChartConfig = {
        marks,
        legend: false,
        ...(y === "y" ? { y: { type: "log" } } : {}),
      };
      const before = yScale(build(config).model)!;
      const { model } = build({ ...config, marks: [...marks, rug(t, { x: "x" })] });
      expect(yScale(model)!.domain).toEqual(before.domain);
      expect(positionOf(model, model.series().at(-1)!.key, 0)!.points.at(-1)!.text).toBe("1");
    }
    const withY = build({ marks: [rug(t, { y: "y" })], x: { type: "log", domain: [1000, 2000] } });
    expect(positionOf(withY.model, withY.model.series()[0]!.key, 0)!.points[0]!.text).toBe("100");
  });

  it.each(["x", "y"] as const)("skips missing, infinite and log-invalid %s values", (axis) => {
    const t = table({ v: [null, Number.NaN, Infinity, -Infinity, -2, 0, 1, 10] });
    const mark = axis === "x" ? rug(t, { x: "v" }) : rug(t, { y: "v" });
    const linear = build({ marks: [mark] });
    expect(ticks(linear.scene)[0]!.count).toBe(4);
    const logged = build({ marks: [mark], [axis]: { type: "log" } });
    expect(ticks(logged.scene)[0]!.count).toBe(2);
    const [stop] = stopsOf(logged.model, "");
    expect(stop!.length).toBe(2);
    expect(positionOf(logged.model, stop!.key, 0)!.points[0]!.row).toBe(6);
    expect(describeChart(logged.model)).toContain("2 values, from 1 to 10");
  });

  it.each(["x", "y"] as const)(
    "inspects %s observations in value order with real rows and formatted values",
    (axis) => {
      const mark =
        axis === "x"
          ? rug(observations, { x: "v", label: "Samples" })
          : rug(observations, { y: "v", label: "Samples" });
      const { model, scene } = build({
        marks: [mark],
        [axis]: { format: { maximumFractionDigits: 1 } },
      });
      expect(model.inspectorOf("")?.mode).toBe(axis === "x" ? "nearest-x" : "nearest-y");
      const [stop] = stopsOf(model, "");
      const hits = [0, 1, 2, 3].map((i) => positionOf(model, stop!.key, i)!.points[0]!);
      expect(hits.map((p) => p.value)).toEqual([1, 2, 2, 3]);
      expect(hits.map((p) => p.row)).toEqual([1, 2, 3, 0]);
      expect(hits.map((p) => p.label)).toEqual(["Samples", "Samples", "Samples", "Samples"]);
      expect(hits.map((p) => p.text)).toEqual(["1", "2", "2", "3"]);
      const plot = scene.panels[0]!.plot;
      const pointer =
        axis === "x"
          ? [xScale(model)!.map(2.1), plot.y + 20]
          : [plot.x + 20, yScale(model)!.map(2.1)];
      expect(model.inspect(pointer[0]!, pointer[1]!)!.value).toBe(2);
      const tickHit = model.inspect(hits[0]!.px, hits[0]!.py, "nearest")!;
      expect(tickHit.axis).toBe(axis);
      expect(tickHit.points[0]!.value).toBe(1);
      expect(describeChart(model)).toContain("Samples: 4 values, from 1 to 3");
    },
  );

  it("colors series, overrides their strokes and hides toggled observations", () => {
    const { model, scene } = build({
      marks: [rug(observations, { x: "v", series: "g" })],
      legend: true,
    });
    expect(ticks(scene).map((g) => g.count)).toEqual([2, 2]);
    expect(new Set(ticks(scene).map((g) => g.stroke)).size).toBe(2);
    expect(legendOf(scene).map((entry) => entry.label)).toEqual(["a", "b"]);
    model.hidden.add(legendOf(scene)[0]!.key);
    expect(ticks(model.scene(estimateText))).toHaveLength(1);
    expect(stopsOf(model, "")).toHaveLength(1);
    const custom = build({
      marks: [rug(observations, { y: "v", series: "g", stroke: "red", strokeWidth: 2 })],
    });
    expect(ticks(custom.scene).every((g) => g.stroke === "red" && g.strokeWidth === 2)).toBe(true);
  });

  it("splits facets, repeats observations and anchors each independent subplot", () => {
    const faceted = build({
      marks: [rug(observations, { x: "v" })],
      facet: facet("g"),
      y: { scope: "panel" },
      x: { scope: "panel" },
    });
    expect(faceted.scene.panels.map((_, i) => ticks(faceted.scene, i)[0]!.count)).toEqual([2, 2]);
    const repeat = build({
      marks: [
        line(observations, { x: "v", y: "v" }),
        rug(observations, { x: "v", facet: "repeat" }),
      ],
      facet: facet("g"),
    });
    expect(repeat.scene.panels.map((_, i) => ticks(repeat.scene, i)[0]!.count)).toEqual([4, 4]);
    expect(describeChart(repeat.model)).toContain("4 values, from 1 to 3");
    const subplots = build({
      marks: [rug(observations, { y: "v", panel: "*" })],
      panels: panels([
        { id: "a", x: { domain: [100, 200] } },
        { id: "b", x: { domain: [1000, 2000] } },
      ]),
      x: { scope: "panel" },
    });
    for (const panel of subplots.scene.panels) {
      const hit = positionOf(
        subplots.model,
        panelSeries(subplots.model, panel.key)[0]!.key,
        0,
        panel.key,
      )!;
      expect(hit.points[0]!.px).toBeCloseTo(panel.plot.x + 4);
      expect(hit.points[0]!.value).toBe(1);
    }
  });

  it("follows table edits and preserves observation identity", () => {
    const t = table({ v: [3, 1] });
    const { model } = build({ marks: [rug(t, { x: "v" })] });
    t.append({ v: [2] });
    model.scene(estimateText);
    expect(positionOf(model, model.series()[0]!.key, 1)!.points[0]!.row).toBe(2);
    t.set("v", 0, 0);
    model.scene(estimateText);
    expect(positionOf(model, model.series()[0]!.key, 0)!.points[0]!.row).toBe(0);
  });

  it("loads a rug and renders a static segment path", () => {
    const spec = {
      data: { d: { columns: { v: [1, 2] } } },
      marks: [{ type: "rug" as const, x: "v", stroke: "#123456" }],
    };
    const loaded = loadSpec(spec);
    expect(loaded.config.marks[0]!.spec.type).toBe("rug");
    const svg = renderToSVG({ ...loaded.config, width: 300, height: 200 });
    const path = svg.match(/<path[^>]*d="([^"]*)"[^>]*stroke="#123456"/)!;
    expect(path).not.toBeNull();
    expect(path[1]!.match(/M/g)).toHaveLength(2);
    expect(path[1]!.match(/L/g)).toHaveLength(2);
    // The existing own-property mark registry check is the compatibility gate.
    expect(() => validateSpec({ ...spec, marks: [{ type: "unknown-rug" }] })).toThrow(
      /marks\[0\].type/,
    );
  });

  it.each([
    [{}, /marks\[0\].*exactly one/],
    [{ x: "v", y: "v" }, /marks\[0\].*exactly one/],
    [{ x: "v", side: "left" }, /marks\[0\].*side/],
    [{ y: "v", axis: "right" }, /marks\[0\].*right axis/],
    [{ x: "v", length: 0 }, /marks\[0\].length/],
    [{ x: "v", length: null }, /marks\[0\].length/],
    [{ x: "v", strokeWidth: -1 }, /marks\[0\].strokeWidth/],
    [{ x: "missing" }, /marks\[0\]: rug x: no field "missing"/],
  ])("refuses invalid specs with paths: %j", (options, error) => {
    expect(() =>
      loadSpec({
        data: { d: { columns: { v: [1], category: ["a"] } } },
        marks: [{ type: "rug", ...options }],
      } as never),
    ).toThrow(error as RegExp);
  });

  it("checks column kinds and options in direct TypeScript calls", () => {
    const t = table({ c: ["a"], v: [1] });
    for (const options of [
      {},
      { x: "v", y: "v" },
      { x: "v", length: -1 },
      { x: "v", length: null },
      { x: "v", strokeWidth: null },
      { y: "v", side: "bottom" },
      { y: "v", axis: "right" },
      { x: "c" },
      { x: "v", series: "v" },
    ])
      expect(() => rug(t, options as never)).toThrow();
    expect(
      stopsOf(build({ marks: [rug(table({ v: [] as number[] }), { x: "v" })] }).model, ""),
    ).toEqual([]);
  });
});
