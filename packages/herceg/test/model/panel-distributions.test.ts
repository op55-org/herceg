// Histograms, box plots, and violins split by facets: each panel summarizes
// its own rows, in bins of its x scale or on categories of its own.
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { histogram } from "../../src/marks/histogram.ts";
import type { Series } from "../../src/marks/series.ts";
import { violin } from "../../src/marks/violin.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { RectGeometry, Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ScaleScope } from "../../src/spec/spec.ts";
import { building } from "../helpers/build.ts";
import { legendOf } from "../helpers/guides.ts";
import { positionOf, stopsOf } from "../helpers/keyboard.ts";
import { panelSeries } from "../helpers/scales.ts";

const build = building(600, 400);

/** Each series' bin centers and values in a panel, by series label; series without bars are []. */
function binsOf(model: ChartModel, panel: string): Record<string, { x: number[]; v: number[] }> {
  return Object.fromEntries(
    panelSeries(model, panel).map((s) => [s.label, { x: [...s.x], v: [...s.values] }]),
  );
}

/** The ends of a panel's bin edges: the extent of the bars it can draw. */
const edges = (model: ChartModel, panel: string) => model.panels().find((p) => p.key === panel)!.x;

describe("histograms split by facets", () => {
  // A's values are small and B's large. A row of A without a series value
  // (40) widens the bins as it does in one chart; a row without a facet
  // value (500) is drawn nowhere and widens nothing.
  const latency = () =>
    table({
      region: category(["A", "A", "A", "A", "B", "B", "B", null]),
      service: category(["s", "s", "t", null, "s", "s", "s", "t"]),
      ms: [1, 2, 3, 40, 11, 12, 19, 500],
    });
  const step = { step: 5 };

  it("count each panel's rows in one set of bins on a shared x", () => {
    const { model, scene } = build({
      marks: [histogram(latency(), { x: "ms", series: "service", bins: step })],
      facet: facet("region"),
    });
    const [a, b] = model.panels().map((p) => p.key);
    // Bins from 0 to 40 for every panel: rows in some panel, 500 left out.
    const centers = [2.5, 7.5, 12.5, 17.5, 22.5, 27.5, 32.5, 37.5];
    expect(binsOf(model, a!)).toEqual({
      s: { x: centers, v: [2, 0, 0, 0, 0, 0, 0, 0] },
      t: { x: centers, v: [1, 0, 0, 0, 0, 0, 0, 0] },
    });
    // B has no t: no bars for it there, rather than empty bins.
    expect(binsOf(model, b!)).toEqual({
      s: { x: centers, v: [0, 0, 2, 1, 0, 0, 0, 0] },
      t: { x: [], v: [] },
    });
    // One set of edges, shared: every panel's series read the same centers.
    const [sa] = panelSeries(model, a!);
    const [sb] = panelSeries(model, b!);
    expect(sa!.x).toBe(sb!.x);
    expect(model.panels().map((p) => p.x.domain)).toEqual([
      [0, 40],
      [0, 40],
    ]);
    // The legend lists the chart's series once, and y is shared by both panels.
    expect(legendOf(scene).map((entry) => entry.label)).toEqual(["s", "t"]);
    expect(model.panels()[0]!.y.domain).toEqual(model.panels()[1]!.y.domain);
  });

  it.each([
    ["panel", [0, 5], [10, 20]],
    ["chart", [0, 20], [0, 20]],
  ] as const)("choose bins from the rows of each x scale's panels (%s x)", (resolution, a, b) => {
    const data = table({
      region: category(["A", "A", "A", "B", "B", "B"]),
      ms: [1, 2, 3, 11, 12, 19],
    });
    const { model } = build({
      marks: [histogram(data, { x: "ms", bins: step })],
      facet: facet("region"),
      x: { scope: resolution },
    });
    // From the first bin's left edge to the last one's right edge.
    const range = (panel: string) => {
      const [s] = panelSeries(model, panel);
      return [s!.x[0]! - 2.5, s!.x[s!.length - 1]! + 2.5];
    };
    expect(range("A")).toEqual(a);
    expect(range("B")).toEqual(b);
    expect(edges(model, "A").domain).toEqual(a);
    expect(edges(model, "B").domain).toEqual(b);
  });

  it("share bins along each row of panels resolved by rows", () => {
    const data = table({
      region: category(["A", "B", "C", "D"]),
      ms: [1, 9, 100, 140],
    });
    const { model } = build({
      marks: [histogram(data, { x: "ms", bins: { step: 10 } })],
      facet: facet("region", { columns: 2 }),
      x: { scope: "row" },
    });
    const first = (key: string) => panelSeries(model, key)[0]!.x;
    expect(first("A")).toBe(first("B"));
    expect(first("C")).toBe(first("D"));
    expect([...first("A")]).toEqual([5]);
    // 100 to 140, the last bin also holding its right edge.
    expect([...first("C")]).toEqual([105, 115, 125, 135]);
  });

  it("measure percent and density over each panel's own counts, and stack within each panel", () => {
    const data = latency();
    const percent = build({
      marks: [histogram(data, { x: "ms", series: "service", bins: step, normalize: "percent" })],
      facet: facet("region"),
    }).model;
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    for (const panel of ["A", "B"])
      for (const s of panelSeries(percent, panel))
        if (s.length > 0) expect(sum([...s.values])).toBeCloseTo(100, 9);
    const density = build({
      marks: [histogram(data, { x: "ms", bins: step, normalize: "density" })],
      facet: facet("region"),
    }).model;
    for (const panel of ["A", "B"]) {
      const [s] = panelSeries(density, panel);
      expect(sum([...s!.values].map((value) => value * 5))).toBeCloseTo(1, 9);
    }
    // Stacked: in A, t sits on s; hiding s drops t to zero in every panel,
    // counting nothing again.
    const { model } = build({
      marks: [histogram(data, { x: "ms", series: "service", bins: step, stack: true })],
      facet: facet("region"),
    });
    const [s, t] = panelSeries(model, "A") as [Series, Series];
    expect([...t.y0!]).toEqual([...s.values]);
    expect([...t.y].slice(0, 2)).toEqual([3, 0]);
    const counts = t.values;
    model.hidden.add(s.key);
    model.scene(estimateText);
    const [, after] = panelSeries(model, "A") as [Series, Series];
    expect([...after.y0!].every((value) => value === 0)).toBe(true);
    expect([...after.values]).toEqual([...counts]);
  });

  it("report each panel's bins in tooltips, keyboard reads, and the text alternative", () => {
    const { model, scene } = build({
      marks: [histogram(latency(), { x: "ms", series: "service", bins: step })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    const b = model.panels()[1]!;
    const inspection = model.inspect(b.x.map(12.5), scene.panels[1]!.plot.y + 5, "nearest-x", "B");
    expect(inspection).toMatchObject({ panel: "B", value: 12.5 });
    expect(inspection!.points.map((p) => [p.label, p.text, p.row])).toEqual([
      ["s, ms 10 – 15", "2", undefined],
    ]);
    // Each series is a stop; one reads both, which share their bins.
    const stops = stopsOf(model, "A");
    expect(stops.map((s) => s.label)).toEqual(["s", "t"]);
    const read = positionOf(model, stops[0]!.key, 0, "A")!;
    expect(read.points.map((p) => [p.label, p.value])).toEqual([
      ["s, ms 0 – 5", 2],
      ["t, ms 0 – 5", 1],
    ]);
    expect(stopsOf(model, "B").map((s) => s.label)).toEqual(["s"]);
    // Every panel's counts; the fullest bar of any panel; the bins of both x scales.
    const text = describeChart(model);
    expect(text).toContain(
      "s: 5 values of ms in the bins of 2 x scales from 0 to 40; the fullest, 0 – 5, holds 2.",
    );
    // A's bins reach its value without a series.
    expect(text).toContain("t: 1 value of ms in 8 bins from 0 to 40; the fullest, 0 – 5, holds 1.");
  });

  it("load from specs and render statically", () => {
    const spec = {
      data: {
        t: { columns: { region: ["A", "A", "B"], ms: [1, 2, 30] } },
      },
      marks: [{ type: "histogram" as const, data: "t", x: "ms", bins: { step: 10 } }],
      facet: { field: "region" },
      x: { scope: "panel" as const },
    };
    const { config } = loadSpec(spec);
    const model = new ChartModel(config);
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    expect(model.panels().map((p) => p.x.domain)).toEqual([
      [0, 10],
      [30, 40],
    ]);
    expect(renderToSVG({ ...config, width: 600, height: 300 })).toMatch(/<path d="M[\d.]+ [\d.]+h/);
  });
});

/** The value, label, and statistics text of the shape at a panel's category place, as the pointer finds them. */
function picked(model: ChartModel, panel: string, place: number, horizontal = false) {
  const view = model.panels().find((p) => p.key === panel)!;
  const [px, py] = horizontal
    ? [view.plot.x + view.plot.width / 2, view.y.map(place)]
    : [view.x.map(place), view.plot.y + view.plot.height / 2];
  const inspection = model.inspect(px, py, "nearest", panel);
  return inspection && { label: inspection.label, texts: inspection.points.map((p) => p.text) };
}

/** Where each box of a panel is centered along its category axis, by series key. */
function centers(scene: Scene, panel: number, horizontal = false): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const m of scene.panels[panel]!.marks) {
    if (m.kind !== "rect" || !m.key.endsWith("|box")) continue;
    const rect = m as RectGeometry;
    out[m.key.replace("|box", "")] = Array.from({ length: rect.count }, (_, k) => {
      const [x, y, w, h] = rect.rects.subarray(k * 4, k * 4 + 4) as unknown as number[];
      return Math.round(horizontal ? y! + h! / 2 : x! + w! / 2);
    });
  }
  return out;
}

describe("box plots and violins split by facets", () => {
  // N and S both have category b of series v1, with values far apart. N
  // has a and b, S b and c, so b is N's second category and S's first.
  const sales = () =>
    table({
      region: ["N", "S", "N", "S", "N", "S", "N", "S", "S"],
      product: ["a", "b", "a", "b", "a", "b", "b", "c", "b"],
      version: ["v1", "v1", "v1", "v1", "v1", "v1", "v1", "v2", "v2"],
      units: [1, 100, 2, 200, 3, 300, 10, 5, 7],
    });

  it("summarize each panel's rows apart, though panels share categories", () => {
    const { model } = build({
      marks: [boxplot(sales(), { x: "product", y: "units" })],
      facet: facet("region"),
    });
    expect(model.panels().map((p) => p.x.categories)).toEqual([
      ["a", "b", "c"],
      ["a", "b", "c"],
    ]);
    expect(picked(model, "N", 1)).toEqual({
      label: "b",
      texts: ["median 10, quartiles 10 to 10, whiskers 10 to 10, 1 value"],
    });
    expect(picked(model, "S", 1)).toEqual({
      label: "b",
      texts: ["median 150, quartiles 76.75 to 225, whiskers 7 to 300, 4 values"],
    });
    expect(describeChart(model)).toContain("units: 4 boxes, medians from 2 (a) to 150 (b).");
  });

  it.each(["panel", "column"] as ScaleScope[])(
    "place each panel's boxes on categories of its own (%s)",
    (resolution) => {
      const { model, scene } = build({
        marks: [boxplot(sales(), { x: "product", y: "units", series: "version" })],
        facet: facet("region"),
        x: { scope: resolution },
      });
      expect(model.panels().map((p) => p.x.categories)).toEqual([
        ["a", "b"],
        ["b", "c"],
      ]);
      // Place 0 is a in N and b in S.
      expect(picked(model, "N", 1)!.label).toBe("b");
      expect(picked(model, "N", 1)!.texts[0]).toMatch(/^median 10,/);
      expect(picked(model, "S", 0)!.label).toBe("b");
      expect(picked(model, "S", 0)!.texts[0]).toMatch(/^median 200,/);
      // v2 is only in S, yet keeps its slot in N, as grouped bars do: N's
      // v1 boxes sit left of their categories' centers.
      const n = model.panels()[0]!;
      const v1 = '[0,"v1"]';
      expect(centers(scene, 0)[v1]).toEqual(
        [0, 1].map((i) => Math.round(n.x.map(i) - n.x.bandwidth! / 4)),
      );
      expect(centers(scene, 0)['[0,"v2"]']).toBeUndefined();
      expect(centers(scene, 1)['[0,"v2"]']).toHaveLength(2);
      // The keyboard reads each panel's own places.
      const stops = stopsOf(model, "S");
      expect(stops.map((s) => s.label)).toEqual(["v1", "v2"]);
      // v2's second box in S is c's, at S's second place.
      const read = positionOf(model, stops[1]!.key, 1, "S")!;
      expect(read).toMatchObject({ panel: "S", value: 1, label: "c" });
      expect(read.points.map((p) => [p.label, p.value, p.row])).toEqual([["v2", 5, undefined]]);
      expect(describeChart(model)).toContain("v1: 3 boxes, medians from 2 (a) to 200 (b).");
    },
  );

  it("place horizontal boxes on y categories of each panel's own, in facets and subplots", () => {
    const { model, scene } = build({
      marks: [boxplot(sales(), { x: "units", y: "product" })],
      facet: facet("region"),
      y: { scope: "panel" },
    });
    expect(model.panels().map((p) => p.y.categories)).toEqual([
      ["a", "b"],
      ["b", "c"],
    ]);
    expect(picked(model, "S", 0, true)!.label).toBe("b");
    expect(picked(model, "S", 0, true)!.texts[0]).toMatch(/^median 150,/);
    expect(Object.values(centers(scene, 1, true))[0]).toHaveLength(2);
    // Subplots draw whole marks, each on its own y categories by default.
    const data = sales();
    const sub = build({
      marks: [
        boxplot(data, { x: "units", y: "product", panel: "low" }),
        violin(data, { x: "units", y: "region", panel: "high" }),
      ],
      panels: panels([{ id: "low" }, { id: "high" }]),
    }).model;
    expect(sub.panels().map((p) => p.y.categories)).toEqual([
      ["a", "b", "c"],
      ["N", "S"],
    ]);
    expect(picked(sub, "high", 1, true)!.label).toBe("S");
  });

  it("split violins by panel, each with its own density", () => {
    const { model } = build({
      marks: [violin(sales(), { x: "product", y: "units" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    expect(picked(model, "N", 1)!.texts).toEqual([
      "median 10, quartiles 10 to 10, values from 10 to 10, 1 value",
    ]);
    expect(picked(model, "S", 0)!.texts).toEqual([
      "median 150, quartiles 76.75 to 225, values from 7 to 300, 4 values",
    ]);
    // Each panel's y domain is the chart's: it reaches S's density, not N's.
    expect(model.panels()[0]!.y.domain[1]).toBeGreaterThanOrEqual(300);
    expect(describeChart(model)).toContain("units: 4 violins, medians from 2 (a) to 150 (b).");
  });
});
