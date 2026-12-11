import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { pie } from "../../src/marks/pie.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { drawnItems } from "../../src/render/items.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { ArcGeometry, RectGeometry } from "../../src/scene/scene.ts";

import { arcPathArea } from "../helpers/arc-area.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const size = { width: 640, height: 360 };
const leaves = (count: number, groups = count) =>
  table({
    name: category(Array.from({ length: count }, (_, i) => `g${i % groups}`)),
    amount: Float64Array.from({ length: count }, (_, i) => i + 1),
  });
const options = (count: number, groups = count) => ({
  ...size,
  legend: false as const,
  marks: [treemap(leaves(count, groups), { id: "tree", path: ["name"], value: "amount" })],
});
const build = (config: ChartConfig, width = 640, height = 360) => {
  const model = new ChartModel(config);
  model.setSize(width, height, 1);
  const scene = model.scene(estimateText);
  return { model, geometry: scene.panels[0]!.marks };
};

describe("every admitted layout leaf", () => {
  it.each([1000, 5000])("draws and lists all %i of Novi's leaves, once per row", (count) => {
    const { output, items, reports, unlisted } = renderToSVG(options(count), { report: "items" });
    expect(items).toHaveLength(count);
    expect(items.every(({ box }) => box.width > 0 && box.height > 0)).toBe(true);
    expect(items.flatMap(({ rows }) => rows).sort((a, b) => a - b)).toEqual(
      Array.from({ length: count }, (_, i) => i),
    );
    expect(new Set(items.map(({ key }) => key)).size).toBe(count);
    expect(reports[0]!.marks[0]!.omissions).toEqual([]);
    expect(unlisted).toEqual([]);
    // Treemap rectangles are batched paths, one closed subpath per leaf.
    const paths = [...output.matchAll(/<path\b[^>]* d="([^"]*)"/g)];
    expect(paths.flatMap(([, d]) => d!.match(/Z/g) ?? [])).toHaveLength(count);
  });

  it("draws 6,000 leaves and refuses to list them with the item-budget message", () => {
    const config = options(6000);
    const { model, geometry } = build(config);
    expect(
      geometry.filter((g): g is RectGeometry => g.kind === "rect").reduce((n, g) => n + g.count, 0),
    ).toBe(6000);
    expect(drawnItems("test", model, { items: 6000, rows: 6000 }).items).toHaveLength(6000);
    expect(() => renderToSVG(config, { report: "items" })).toThrow(
      'renderToSVG report: "items" lists at most 5000 items, and this chart draws more; draw fewer, or export without report: "items"',
    );
  });

  it("spends its item budget on drawn groups, rather than input rows", () => {
    const { items } = renderToSVG(options(6000, 3000), { report: "items" });
    expect(items).toHaveLength(3000);
    expect(items.flatMap(({ rows }) => rows)).toHaveLength(6000);
  });

  it.each(["squarify", "slice-dice"] as const)("picks and inspects a tiny %s leaf", (tile) => {
    const data = table({ name: ["tiny", "large"], amount: [1, 10000] });
    const config = {
      legend: false as const,
      padding: 0,
      marks: [treemap(data, { path: ["name"], value: "amount", tile, gap: 8 })],
    };
    const { model, geometry } = build(config, 100, 60);
    const { items } = drawnItems("test", model);
    const tiny = items.find(({ rows }) => rows[0] === 0)!;
    const { x, y, width, height } = tiny.box;
    expect((width * height) / (100 * 60)).toBeCloseTo(1 / 10001, 12);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(100);
    expect(y + height).toBeLessThanOrEqual(60);
    expect(model.inspect(x + width / 2, y + height / 2)).toMatchObject({ key: tiny.key });
    expect(model.inspectItem(tiny.key!)?.value).toBe(1);
    expect(
      geometry.filter((g): g is RectGeometry => g.kind === "rect").reduce((n, g) => n + g.count, 0),
    ).toBe(2);
  });

  it("lists, picks, and inspects descendants of a parent too small for its header", () => {
    const data = table({
      parent: ["tiny", "tiny", "large"],
      name: ["a", "b", "c"],
      amount: [1, 2, 10000],
    });
    const marks = [treemap(data, { path: ["parent", "name"], value: "amount", levels: 2 })];
    const { model } = build({ marks, legend: false, padding: 0 }, 60, 100);
    const { items } = drawnItems("test", model);
    expect(items).toHaveLength(5);
    for (const item of items.filter(({ key }) => JSON.parse(key!).length === 3)) {
      const { x, y, width, height } = item.box;
      expect(width * height).toBeGreaterThan(0);
      expect(model.inspect(x + width / 2, y + height / 2)).toMatchObject({ key: item.key });
      expect(model.inspectItem(item.key!)).toBeDefined();
    }
    expect(
      renderToSVG({ marks, width: 100, height: 60, legend: false }, { report: "items" }).reports[0]!
        .marks[0]!.omissions,
    ).toEqual([]);
  });

  it("keeps sunburst rings when radial gaps exceed their thickness", () => {
    const data = table({ parent: ["p", "p"], name: ["tiny", "large"], amount: [1, 1000] });
    const marks = [
      sunburst(data, {
        path: ["parent", "name"],
        value: "amount",
        gap: { angular: 8, radial: 500 },
        levels: 2,
        labels: false,
      }),
    ];
    const { model, geometry } = build({ marks, padding: 0, legend: false }, 100, 100);
    const { items } = drawnItems("test", model);
    expect(items).toHaveLength(3);
    const arcs = geometry.filter((g): g is ArcGeometry => g.kind === "arc");
    expect(arcs.reduce((n, g) => n + g.count, 0)).toBe(3);
    for (const item of items) expect(model.inspectItem(item.key!)).toBeDefined();
    for (const arc of arcs)
      for (let i = 0; i < arc.count; i++) {
        const [cx, cy, r0, r1, a0, a1] = arc.arcs.subarray(i * 6, i * 6 + 6);
        const mid = (a0! + a1!) / 2;
        const radius = (r0! + r1!) / 2;
        expect(r1).toBeGreaterThan(r0!);
        expect(
          model.inspect(cx! + radius * Math.cos(mid), cy! + radius * Math.sin(mid)),
        ).toBeDefined();
      }
    const sectors = arcs.find((g) => g.count === 2)!;
    const sweeps = [0, 1].map((i) => sectors.arcs[i * 6 + 5]! - sectors.arcs[i * 6 + 4]!);
    expect(Math.max(...sweeps) / Math.min(...sweeps)).toBeCloseTo(1000, 1);
    const result = renderToSVG(
      { marks, width: 100, height: 100, padding: 0, legend: false },
      { report: "items" },
    );
    expect(result.items).toHaveLength(3);
    expect(result.reports[0]!.marks[0]!.omissions).toEqual([]);
    expect(result.unlisted).toEqual([]);
  });

  it("exports a positive filled area for the review's 4,000-level thin ring", () => {
    const data = table({ name: ["one"], amount: [1] });
    const config = {
      width: 100,
      height: 100,
      padding: 0,
      legend: false as const,
      marks: [
        sunburst(data, {
          path: ["name"],
          value: "amount",
          levels: 4000,
          gap: { radial: 20 },
          labels: false,
        }),
      ],
    };
    const { output, items } = renderToSVG(config, { report: "items" });
    expect(items).toHaveLength(1);
    const paths = [...output.matchAll(/<path\b[^>]* d="([^"]*)"/g)];
    expect(paths).toHaveLength(1);
    const area = arcPathArea(paths[0]![1]!);
    expect(area).toBeGreaterThan(1e-8);
    const { geometry } = build(config, 100, 100);
    const ring = geometry.find((g): g is ArcGeometry => g.kind === "arc")!;
    const innerRadius = ring.arcs[2]!;
    const outerRadius = ring.arcs[3]!;
    expect(area).toBeCloseTo(Math.PI * (outerRadius ** 2 - innerRadius ** 2), 3);
  });

  it.each([0, 0.6])("already keeps narrow pie/donut sectors with innerRadius %s", (innerRadius) => {
    const data = table({ name: ["tiny", "large"], amount: [1, 10000] });
    const marks = [pie(data, { category: "name", value: "amount", innerRadius, labels: false })];
    const { model } = build({ marks, legend: false });
    const { items, reports } = renderToSVG({ marks, ...size, legend: false }, { report: "items" });
    expect(items).toHaveLength(2);
    expect(items.flatMap(({ rows }) => rows).sort()).toEqual([0, 1]);
    expect(reports[0]!.marks[0]!.omissions).toEqual([]);
    for (const item of items) expect(model.inspectItem(item.key!)).toBeDefined();
  });

  it("already keeps densely spaced Sankey nodes and funnel stages", () => {
    const data = table({
      from: Array.from({ length: 100 }, (_, i) => `n${i}`),
      to: Array.from({ length: 100 }, () => "sink"),
      amount: Array.from({ length: 100 }, (_, i) => i + 1),
    });
    for (const mark of [
      sankey(data, { source: "from", target: "to", value: "amount", labels: false }),
      funnel(data, { category: "from", value: "amount", labels: false }),
    ]) {
      const { model } = build({ marks: [mark], legend: false }, 100, 60);
      const { items, reports } = renderToSVG(
        { marks: [mark], width: 100, height: 60, legend: false },
        { report: "items" },
      );
      expect(items).toHaveLength(mark.spec.type === "sankey" ? 201 : 100);
      expect(reports[0]!.marks[0]!.omissions).toEqual([]);
      for (const item of items) {
        expect(item.box.width).toBeGreaterThan(0);
        expect(item.box.height).toBeGreaterThan(0);
        expect(model.inspectItem(item.key!)).toBeDefined();
      }
    }
  });
});
