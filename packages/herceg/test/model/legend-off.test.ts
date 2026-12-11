import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { colorbar, legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { guidesOf, type Scene } from "../../src/scene/scene.ts";

const cities = () =>
  table({
    lon: [2.35, -0.13, 13.4, 12.5],
    lat: [48.86, 51.51, 52.52, 41.9],
    customers: [120, 340, 80, 45],
  });
const rows = () =>
  table({ x: [0, 1, 0, 1], y: [1, 2, 3, 4], kind: category(["A", "B", "A", "B"]) });
const map = (): ChartConfig => ({
  marks: [geopoint(cities(), { longitude: "lon", latitude: "lat", size: "customers" })],
});
const cells = () => heatmap(rows(), { x: "x", y: "y", color: "y", id: "heat" });

function build(config: ChartConfig, compiled = true) {
  const model = new ChartModel(
    { locale: "en-US", ...config },
    undefined,
    compiled ? staticCompilers() : undefined,
  );
  model.setSize(640, 400, 1);
  return { model, scene: model.scene(estimateText) };
}

const keys = (scene: Scene) => [
  ...guidesOf(scene, "legend"),
  ...guidesOf(scene, "key"),
  ...guidesOf(scene, "ramp"),
];
const plots = (scene: Scene) => scene.panels.map(({ plot }) => plot);

describe("legend: false", () => {
  it("leaves no size key in Novi's map export", () => {
    const svg = renderToSVG({ ...map(), width: 360, height: 220, legend: false });
    expect(svg).not.toMatch(/<text\b/);
    expect(svg).not.toContain("Size shows customers");
  });

  const cases: [string, () => ChartConfig][] = [
    ["map size", map],
    ["numeric point size", () => ({ marks: [point(rows(), { x: "x", y: "y", size: "y" })] })],
    [
      "encoded ordinal size and symbol",
      () => ({
        scales: { sizes: { type: "ordinal", map: { A: 16, B: 64 } } },
        marks: [
          point(rows(), {
            x: "x",
            y: "y",
            encode: { size: { field: "kind", scale: "sizes" }, symbol: { field: "kind" } },
          }),
        ],
      }),
    ],
    ["categorical color", () => ({ marks: [point(rows(), { x: "x", y: "y", color: "kind" })] })],
    [
      "two map layers",
      () => ({
        marks: [
          ...map().marks,
          geopoint(cities(), { longitude: "lon", latitude: "lat", color: "customers" }),
        ],
      }),
    ],
    ["heatmap ramp", () => ({ marks: [cells()] })],
    [
      "field-display color",
      () => ({
        fields: {
          y: { thresholds: { base: "#008800", steps: [{ value: 2, color: "#cc0000" }] } },
        },
        marks: [bar(rows(), { x: "kind", y: "y", encode: { color: { field: "y" } } })],
      }),
    ],
    [
      "faceted point size",
      () => ({
        facet: facet("kind"),
        marks: [point(rows(), { x: "x", y: "y", size: "y" })],
      }),
    ],
    [
      "panels with maps and Cartesian marks",
      () => ({
        panels: panels([{ id: "map" }, { id: "points" }]),
        marks: [
          geopoint(cities(), {
            longitude: "lon",
            latitude: "lat",
            size: "customers",
            panel: "map",
          }),
          point(rows(), { x: "x", y: "y", size: "y", panel: "points" }),
        ],
      }),
    ],
    [
      "series and annotations",
      () => ({
        marks: [
          line(rows(), { x: "x", y: "y", series: "kind" }),
          rule({ y: 2, label: "Target", legend: true }),
        ],
      }),
    ],
    ["layout items", () => ({ marks: [pie(rows(), { category: "kind", value: "y" })] })],
  ];

  it.each(cases)("leaves out %s text, swatches, room and key descriptions", (_, make) => {
    const shown = build({ ...make(), legend: true });
    expect(keys(shown.scene).length).toBeGreaterThan(0);
    const hidden = build({ ...make(), legend: false });
    const empty = build({ ...make(), legend: { include: [] } });
    expect(keys(empty.scene)).toEqual([]);
    expect(keys(hidden.scene)).toEqual([]);
    expect(plots(hidden.scene)).toEqual(plots(empty.scene));
    // Comparing the whole SVG also catches stray legend captions and swatches.
    expect(renderSvg(hidden.scene, { idPrefix: "off" })).toBe(
      renderSvg(empty.scene, { idPrefix: "off" }),
    );
    expect(hidden.model.legendSummaries()).toEqual([]);
    for (const sentence of shown.model.legendSummaries())
      expect(describeChart(hidden.model)).not.toContain(sentence);
    expect(hidden.model.legendEntries()).toEqual(shown.model.legendEntries());
  });

  it.each([map, () => ({ marks: [point(rows(), { x: "x", y: "y", size: "y" })] })])(
    "keeps keys out of the uncompiled measurement path",
    (make) => {
      const hidden = build({ ...make(), legend: false }, false);
      expect(keys(hidden.scene)).toEqual([]);
      expect(plots(hidden.scene)).toEqual(
        plots(build({ ...make(), legend: { include: [] } }).scene),
      );
      expect(hidden.model.legendSummaries()).toEqual([]);
    },
  );

  it.each([false, true])("still draws an explicit colorbar (panel=%s)", (inPanel) => {
    const config: ChartConfig = inPanel
      ? {
          panels: panels([{ id: "heat" }]),
          marks: [heatmap(rows(), { x: "x", y: "y", color: "y", id: "heat", panel: "heat" })],
        }
      : { marks: [cells()] };
    const bare = build({ ...config, legend: false });
    const explicit = build({
      ...config,
      legend: false,
      guides: [
        colorbar({
          scale: { mark: "heat", channel: "color" },
          title: "Explicit ramp",
          place: { side: "right", ...(inPanel && { scope: "panel", panel: "heat" }) },
        }),
      ],
    });
    expect(guidesOf(explicit.scene, "colorbar")).toHaveLength(1);
    expect(renderSvg(explicit.scene)).toContain("Explicit ramp");
    expect(explicit.scene.panels[0]!.plot.width).toBeLessThan(bare.scene.panels[0]!.plot.width);
    expect(guidesOf(explicit.scene, "legend")).toEqual([]);
    expect(explicit.model.legendSummaries()).toEqual([expect.stringMatching(/^Color shows y/)]);
  });

  it.each([false, true])("still draws an explicit legend (panel=%s)", (inPanel) => {
    const { model, scene } = build({
      legend: false,
      ...(inPanel && { panels: panels([{ id: "points" }]) }),
      marks: [point(rows(), { x: "x", y: "y", size: "y", ...(inPanel && { panel: "points" }) })],
      guides: [legend(inPanel ? { panel: "points" } : {})],
    });
    expect(guidesOf(scene, "key")).toHaveLength(1);
    expect(model.legendSummaries()).toEqual([expect.stringMatching(/^Size shows y/)]);
  });

  it("describes a key shown by two explicit legends once", () => {
    const sized = table({ x: [0, 1], y: [1, 2], n: [100, 200] });
    const { model, scene } = build({
      legend: false,
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: [
        point(sized, { x: "x", y: "y", size: "n", panel: "a" }),
        point(sized, { x: "x", y: "y", size: "n", panel: "b" }),
      ],
      guides: [legend({ panel: "a" }), legend({ panel: "b" })],
    });
    expect(guidesOf(scene, "key")).toHaveLength(2);
    expect(model.legendSummaries().filter((s) => s.startsWith("Size shows n"))).toHaveLength(1);
  });

  it("describes a ramp shown by two explicit colorbars once", () => {
    const { model, scene } = build({
      legend: false,
      marks: [cells()],
      guides: [
        colorbar({ scale: { mark: "heat", channel: "color" }, place: { side: "right" } }),
        colorbar({ scale: { mark: "heat", channel: "color" }, place: { side: "left" } }),
      ],
    });
    expect(guidesOf(scene, "colorbar")).toHaveLength(2);
    expect(model.legendSummaries()).toEqual([expect.stringMatching(/^Color shows y/)]);
  });

  it("describes an explicit colorbar without describing the automatic size key", () => {
    const { model, scene } = build({
      legend: false,
      marks: [point(rows(), { x: "x", y: "y", size: "y", color: "x", id: "p" })],
      guides: [colorbar({ scale: { mark: "p", channel: "color" } })],
    });
    expect(guidesOf(scene, "colorbar")).toHaveLength(1);
    expect(guidesOf(scene, "key")).toEqual([]);
    expect(model.legendSummaries()).toEqual([expect.stringMatching(/^Color shows x/)]);
    expect(describeChart(model)).not.toContain("Size shows");
  });
});
