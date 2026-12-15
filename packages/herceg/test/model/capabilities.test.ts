// Capability contract: change docs/guide/support.md's "What each mark
// supports" table and its notes together with these tests.

import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { deriveTable } from "../../src/data/derive.ts";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { plan, sidesOf, snapshot } from "../../src/dom/value-transition.ts";
import { guideCompiler } from "../../src/guides/compile.ts";
import { colorbar, legend } from "../../src/guides/options.ts";
import { estimateText, shapeOf } from "../../src/layout/text.ts";
import { inset, panel } from "../../src/layout.ts";
import { Polyline } from "../../src/lod/polyline.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { contour } from "../../src/marks/contour.ts";
import { monotonePolyline } from "../../src/marks/curve.ts";
import { custom } from "../../src/marks/custom.ts";
import { dendrogram } from "../../src/marks/dendrogram.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { graph } from "../../src/marks/graph.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { tablesOf } from "../../src/marks/layout-mark.ts";
import { line } from "../../src/marks/line.ts";
import { line3d } from "../../src/marks/line3d.ts";
import type { ChartMark, Mark } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { radar } from "../../src/marks/radar.ts";
import { region } from "../../src/marks/region.ts";
import { rug } from "../../src/marks/rug.ts";
import { rule } from "../../src/marks/rule.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { segment } from "../../src/marks/segment.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { surface } from "../../src/marks/surface.ts";
import { text } from "../../src/marks/text.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import { planAxis } from "../../src/model/axis.ts";
import { axisGuide } from "../../src/model/axis-guide.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import { lineage } from "../../src/model/lineage-kit.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { rowSelection, type SelectionBinding } from "../../src/model/row-selection.ts";
import { brushedRows } from "../../src/model/selected-rows.ts";
import { primaryOf, scaleIn } from "../../src/model/value-axes.ts";
import { MARK_KEYS } from "../../src/options/keys.ts";
import { origins } from "../../src/options/refuse.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { pngDataUrl } from "../../src/render/png.ts";
import { drawStatic, renderToSVG } from "../../src/render/static.ts";
import {
  type Geometry,
  guidesOf,
  type Panel,
  type RasterGeometry,
  type RectGeometry,
  type SegmentGeometry,
  type TextGeometry,
} from "../../src/scene/scene.ts";
import { ChartError } from "../../src/spec/errors.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { LIGHT } from "../../src/theme.ts";
import { loadPayload } from "../../src/web/load.ts";
import { encodePayload } from "../../src/web/payload.ts";
import { legendOf, rampsOf } from "../helpers/guides.ts";
import { positionOf, stopsOf } from "../helpers/keyboard.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { panelSeries, xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

checkOmissionParity();

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config });
  model.setSize(600, 400, 1);
  return { model, scene: model.scene(estimateText) };
}

it("capabilities: a navigator describes the shared x window of facet panels", () => {
  const data = table({ x: [0, 1, 2, 3], y: [2, 4, 3, 1], group: ["N", "S", "N", "S"] });
  const { model } = build({
    marks: [line(data, { x: "x", y: "y" })],
    facet: facet("group"),
    navigator: rangeNavigator(),
  });
  setViewport(model, [1, 2]);
  model.scene(estimateText);
  expect(describeChart(model)).toContain(
    "A range navigator shows the whole x range, with 1 to 2 in view; it controls every panel's x range.",
  );
});

const samples = table({
  x: [0, 1, 2, 3, 4, 5],
  y: [2, 4, 3, 20, 40, 30],
  low: [1, 3, 2, 10, 30, 20],
  high: [3, 5, 4, 30, 50, 40],
  category: ["a", "b", "c", "a", "b", "c"],
  group: ["N", "N", "N", "S", "S", "S"],
  note: ["one", "two", "three", "four", "five", "six"],
});
/** A field sampled on a grid per group, each group's grid apart. */
const field = table({
  x: [0, 1, 2, 0, 1, 2, 0, 1, 2, 4, 5, 6, 4, 5, 6, 4, 5, 6],
  y: [0, 0, 0, 1, 1, 1, 2, 2, 2, 10, 10, 10, 11, 11, 11, 12, 12, 12],
  z: [0, 1, 0, 1, 3, 1, 0, 1, 0, 0, 1, 0, 1, 3, 1, 0, 1, 0],
  group: ["N", "N", "N", "N", "N", "N", "N", "N", "N", "S", "S", "S", "S", "S", "S", "S", "S", "S"],
});
type Placement = { panel?: string; facet?: "repeat"; axis?: "right" | "rate" };
type MarkCase = {
  name: string;
  /** The mark's type, where the case's name says more (a network's layout). */
  type?: string;
  make: (placement?: Placement) => ChartMark;
  /** The table the mark reads, when not `samples`. */
  table?: Table;
  kind: Geometry["kind"];
  /** Layout marks that split rows into facet panels; every layout mark supports subplots. */
  facets?: true;
  repeats?: true;
  reading?: "summary";
  noLegend?: true;
  turns?: true;
  animates?: true;
  /** Marks that do not move to changed values, which refuse `animation.values`. */
  still?: true;
  /** Layout marks `interaction.zoom` navigates: a map's plane, or drilling into a tree. */
  navigates?: "plane" | "drill";
  /** Layout marks whose charts select their rows, and draw them highlighted. */
  selects?: true;
  /** Layout marks whose items `interaction.drag` moves. */
  drags?: true;
  /** Layers of a map, which share a map with the other layers of its chart or panel. */
  layer?: true;
};

/** The type a case's mark has: its name, unless it names one. */
const typeOf = (c: MarkCase) => c.type ?? c.name;

/** Why a brush selects nothing on a layout mark without a plane: no axes, or axes no brush spans. */
const unbrushed = (c: MarkCase) =>
  c.turns
    ? "its axes turn with the camera, which a brush cannot span"
    : c.name === "radar"
      ? "its axes radiate from the center, which a brush cannot span"
      : "no axes to brush";

// These cases have axes; annotations of constants repeat in every panel.
const cartesian: MarkCase[] = [
  {
    name: "line",
    make: (p) => line(samples, { x: "x", y: "y", series: "group", ...p }),
    kind: "line",
    animates: true,
  },
  {
    name: "area",
    make: (p) => area(samples, { x: "x", y: "y", series: "group", ...p }),
    kind: "area",
    animates: true,
  },
  {
    name: "line along y",
    // Placements may ask for the right axis, which lines along y refuse.
    make: (p) => line(samples, { x: "y", y: "x", series: "group", orient: "y", ...(p as object) }),
    kind: "line",
    animates: true,
  },
  {
    name: "area over categories",
    make: (p) => area(samples, { x: "category", y: "y", series: "group", dodge: true, ...p }),
    kind: "area",
    animates: true,
  },
  ...(["fill", "center", "wiggle"] as const).map(
    (stack): MarkCase => ({
      name: `area stack ${stack}`,
      make: (p) => area(samples, { x: "x", y: "y", series: "group", stack, ...p }),
      kind: "area",
      animates: true,
    }),
  ),
  {
    name: "bar fill",
    make: (p) => bar(samples, { x: "x", y: "y", series: "group", stack: "fill", ...p }),
    kind: "rect",
    animates: true,
  },
  {
    name: "bar",
    make: (p) => bar(samples, { x: "x", y: "y", series: "group", ...p }),
    kind: "rect",
    animates: true,
  },
  {
    name: "point",
    make: (p) => point(samples, { x: "x", y: "y", series: "group", ...p }),
    kind: "point",
    animates: true,
  },
  {
    name: "point swarm",
    make: (p) => point(samples, { x: "category", y: "y", series: "group", swarm: true, ...p }),
    kind: "point",
    animates: true,
  },
  {
    name: "histogram",
    make: (p) => histogram(samples, { x: "y", bins: 3, series: "group", ...p }),
    kind: "rect",
    animates: true,
  },
  {
    name: "boxplot",
    make: (p) => boxplot(samples, { x: "category", y: "y", series: "group", ...p }),
    kind: "rect",
    still: true,
  },
  {
    name: "boxen",
    make: (p) => boxen(samples, { x: "category", y: "y", series: "group", ...p }),
    kind: "rect",
    still: true,
  },
  {
    name: "violin",
    make: (p) => violin(samples, { x: "group", y: "y", series: "group", ...p }),
    kind: "area",
    still: true,
  },
  {
    name: "rug",
    make: (p) => rug(samples, { x: "x", series: "group", ...p }),
    kind: "segments",
    still: true,
  },
  {
    name: "errorbar",
    make: (p) => errorbar(samples, { x: "x", y1: "low", y2: "high", series: "group", ...p }),
    kind: "segments",
    animates: true,
  },
  {
    name: "candlestick",
    make: (p) =>
      candlestick(samples, { x: "x", open: "low", high: "high", low: "low", close: "y", ...p }),
    kind: "segments",
    animates: true,
  },
  {
    name: "waterfall",
    make: (p) => waterfall(samples, { x: "x", y: "y", ...p }),
    kind: "rect",
    animates: true,
    // Its key explains its colors; it lists no series.
    noLegend: true,
  },
  {
    name: "heatmap",
    make: (p) => heatmap(samples, { x: "x", y: "category", color: "y", ...p }),
    kind: "raster",
    animates: true,
    noLegend: true,
  },
  {
    name: "histogram 2d",
    make: (p) => histogram(samples, { x: "x", y: "y", bins: 2, ...(p as object) }),
    kind: "raster",
    animates: true,
    noLegend: true,
  },
  {
    name: "hexbin",
    make: (p) => hexbin(samples, { x: "x", y: "y", bins: 2, ...(p as object) }),
    kind: "polygons",
    still: true,
    noLegend: true,
  },
  {
    name: "contour",
    make: (p) =>
      contour(field, {
        x: "x",
        y: "y",
        color: "z",
        thresholds: [0.5, 2],
        variant: "bands",
        ...(p as object),
      }),
    kind: "polygons",
    still: true,
    noLegend: true,
    table: field as unknown as Table,
  },
  {
    name: "rule",
    make: (p) => rule({ x: 1, label: "Contract rule", contributeDomain: true, ...p }),
    kind: "rule",
    repeats: true,
    reading: "summary",
    noLegend: true,
    animates: true,
  },
  {
    name: "region",
    make: (p) =>
      region({
        x1: 0,
        x2: 2,
        y1: 1,
        y2: 3,
        label: "Contract region",
        contributeDomain: true,
        ...p,
      }),
    kind: "rect",
    animates: true,
    repeats: true,
    reading: "summary",
    noLegend: true,
  },
  {
    name: "text",
    make: (p) => text({ x: 1, y: 2, label: "Contract text", contributeDomain: true, ...p }),
    kind: "text",
    animates: true,
    repeats: true,
    reading: "summary",
    noLegend: true,
  },
  {
    name: "custom",
    make: (p) =>
      custom(samples, {
        x: "x",
        y: "y",
        series: "group",
        ...p,
        draw({ series, x, y, circle }) {
          for (const s of series) {
            for (let i = 0; i < s.length; i++) {
              const row = s.rows?.[i] ?? i;
              circle(x(s.x[row]!), y(s.y[row]!), 3, { fill: s.color });
            }
          }
        },
      }),
    kind: "shapes",
    animates: true,
  },
  {
    name: "segment",
    make: (p) => segment(samples, { x: "x", y: ["low", "high"], series: "group", width: 2, ...p }),
    kind: "shapes",
    animates: true,
  },
];

const links = table({
  source: ["a", "b", "a"],
  target: ["b", "c", "c"],
  value: [3, 2, 4],
  group: ["N", "N", "S"],
});
const nodes = table({ node: ["a", "b", "c"], group: ["N", "S", "S"] });
const world = fromGeoJSON({
  type: "FeatureCollection",
  features: [0, 20].map((x) => ({
    type: "Feature" as const,
    properties: { group: x === 0 ? "N" : "S" },
    geometry: {
      type: "Polygon" as const,
      coordinates: [
        [
          [x, 0],
          [x + 10, 0],
          [x + 10, 10],
          [x, 10],
          [x, 0],
        ],
      ],
    },
  })),
});
const grid = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [1, 2, 3, 4] });
const spatial = table({
  x: [0, 1, 2, 3],
  y: [1, 3, 2, 4],
  z: [2, 4, 1, 3],
  group: ["N", "N", "S", "S"],
});

// These marks lay out their own geometry: in a chart of their own, or (those
// with `panels`) in each facet panel or in one subplot. `interaction.zoom`
// turns 3D cameras, pans and zooms maps' and networks' planes, and drills
// into trees; maps and networks take lassos, networks `interaction.drag`,
// and maps, trees, and networks row selections, in panels too.
const layouts: MarkCase[] = [
  {
    name: "pie",
    make: (p) => pie(samples, { category: "category", value: "y", labels: false, ...p }),
    kind: "arc",
    facets: true,
    animates: true,
    selects: true,
  },
  {
    name: "treemap",
    make: (p) => treemap(samples, { path: ["group", "category"], value: "y", ...p }),
    kind: "rect",
    still: true,
    facets: true,
    navigates: "drill",
    selects: true,
  },
  {
    name: "sunburst",
    make: (p) => sunburst(samples, { path: ["group", "category"], value: "y", ...p }),
    kind: "arc",
    animates: true,
    facets: true,
    navigates: "drill",
    selects: true,
  },
  {
    name: "gauge",
    make: (p) => gauge(samples, { value: "y", ...p }),
    kind: "arc",
    facets: true,
    animates: true,
  },
  {
    name: "funnel",
    make: (p) => funnel(samples, { category: "category", value: "y", ...p }),
    kind: "shapes",
    still: true,
    facets: true,
    selects: true,
  },
  {
    name: "radar",
    make: (p) => radar(samples, { category: "category", value: "y", series: "group", ...p }),
    kind: "shapes",
    still: true,
    facets: true,
  },
  {
    name: "sankey",
    make: (p) => sankey(links, { source: "source", target: "target", value: "value", ...p }),
    kind: "rect",
    still: true,
    facets: true,
    selects: true,
  },
  ...(["force", "circular", "layered"] as const).map(
    (layout): MarkCase => ({
      name: layout === "force" ? "graph" : `graph (${layout})`,
      type: "graph",
      make: (p) =>
        graph(links, {
          source: "source",
          target: "target",
          nodes,
          node: "node",
          color: "group",
          layout,
          ...(p?.panel !== undefined && { panel: p.panel }),
        }),
      kind: "point",
      facets: true,
      selects: true,
      drags: true,
      still: true,
      navigates: "plane",
    }),
  ),
  {
    name: "geoshape",
    make: (p) => geoshape(world, { color: "group", ...p }),
    kind: "polygons",
    still: true,
    facets: true,
    navigates: "plane",
    selects: true,
    layer: true,
  },
  {
    name: "geopoint",
    make: (p) => geopoint(samples, { longitude: "x", latitude: "y", series: "group", ...p }),
    kind: "point",
    still: true,
    facets: true,
    navigates: "plane",
    selects: true,
    layer: true,
  },
  {
    name: "point3d",
    make: (p) => point3d(spatial, { ...p, x: "x", y: "y", z: "z", series: "group" }),
    kind: "faces",
    still: true,
    turns: true,
  },
  {
    name: "line3d",
    make: (p) => line3d(spatial, { ...p, x: "x", y: "y", z: "z", series: "group" }),
    kind: "faces",
    still: true,
    turns: true,
  },
  {
    name: "surface",
    make: (p) => surface(grid, { ...p, x: "x", y: "y", z: "z" }),
    kind: "faces",
    still: true,
    turns: true,
  },
];
const all = [...cartesian, ...layouts];
const annotations = cartesian.filter((c) => c.reading === "summary");
const subplot = panels([{ id: "a" }, { id: "b" }]);
// 3D marks support subplots but refuse splitting their rows into facets.
const paneled = layouts.filter((c) => c.facets);
const three = layouts.filter((c) => c.turns);
/** A line in subplot "a" beside a layout mark in subplot "b". */
const besideLine = (c: MarkCase, extra: Partial<ChartConfig> = {}): ChartConfig => ({
  marks: [line(samples, { x: "x", y: "y", panel: "a" }), c.make({ panel: "b" })],
  panels: subplot,
  ...extra,
});

/** Whether a panel draws geometry of `kind`: drawings counting no points (rules, text) draw whole. */
function expectGeometry(panel: Panel, kind: Geometry["kind"]) {
  expect(
    panel.marks.some(
      (m) => m.kind === kind && (m.draw.defaultClip === false || m.draw.size(m) > 0),
    ),
  ).toBe(true);
}

/** The family of controls a chart's layout marks ask for. */
const kindOf = (model: ChartModel) => model.items?.asked()[0]?.kind;

function itemKeys(model: ChartModel, panel?: string): string[] {
  const keys: string[] = [];
  let key = model.stepItem(undefined, 1, panel);
  while (key !== undefined && !keys.includes(key)) {
    keys.push(key);
    key = model.stepItem(key, 1, panel);
  }
  return keys;
}

function facetConfig(c: MarkCase, extra: Partial<ChartConfig> = {}): ChartConfig {
  // With yRight.scope, the mark under test is on the right axis.
  const right = extra.yRight?.scope ? { axis: "right" as const } : {};
  return {
    marks: [...(c.repeats ? [line(samples, { x: "x", y: "y" })] : []), c.make(right)],
    facet: facet("group"),
    ...extra,
  };
}

describe("capabilities: facets", () => {
  it.each(cartesian)("$name draws its geometry in both facet panels", (c) => {
    const { scene, model } = build(facetConfig(c));
    expect(scene.panels.map((p) => p.key)).toEqual(["N", "S"]);
    for (const panel of scene.panels) expectGeometry(panel, c.kind);
    if (!c.repeats && !["histogram", "boxplot", "boxen", "violin"].includes(c.name)) {
      // Source series really split: at most three of the six rows per panel.
      for (const panel of scene.panels) {
        expect(panelSeries(model, panel.key).every((s) => s.length <= 3)).toBe(true);
      }
    }
  });

  it.each(paneled)("$name draws each facet panel's rows in it, without axes", (c) => {
    const { scene, model } = build({ marks: [c.make()], facet: facet("group") });
    expect(scene.panels.map((p) => p.key)).toEqual(["N", "S"]);
    for (const panel of scene.panels) {
      expectGeometry(panel, c.kind);
      expect(panel.axes).toEqual([]);
      // What a panel draws is its own rows', read in it.
      const [key] = itemKeys(model, panel.key);
      expect(model.inspectItem(key!, panel.key)!.panel).toBe(panel.key);
    }
    expect(model.panels()).toEqual([]);
    expect(model.allPanels().map(({ key, items }) => [key, items])).toEqual([
      ["N", true],
      ["S", true],
    ]);
    expect(describeChart(model)).toMatch(/^Panels by group: N, S\. N: .+ S: /);
  });

  it.each(three)("$name refuses facets", (c) => {
    expect(() => build({ marks: [c.make()], facet: facet("group") })).toThrow(
      expect.objectContaining({
        code: "unsupported",
        path: "facet",
        message: `facet: ${c.name} cannot split into facets; draw each group's marks in a panel of their own`,
      }),
    );
  });

  it.each(paneled)("$name has each facet panel to itself, splitting its rows", (c) => {
    // Beside it go only marks placed by its items or in pixels.
    expect(() =>
      build({ marks: [c.make(), line(samples, { x: "x", y: "y" })], facet: facet("group") }),
    ).toThrow("facet panels have no x and y scales; draw the line in another chart");
    if (!c.layer)
      expect(() => build({ marks: [c.make(), c.make()], facet: facet("group") })).toThrow(
        "has each facet panel to itself",
      );
  });

  it.each(paneled.filter((c) => c.layer))(
    "$name shares each facet panel's map with other layers, which may repeat",
    (c) => {
      const base = geoshape(world, { facet: "repeat" });
      const { model, scene } = build({ marks: [base, c.make()], facet: facet("group") });
      for (const panel of scene.panels) expectGeometry(panel, c.kind);
      // The base map's two regions are in both panels, the layer's own rows in one.
      expect(itemKeys(model, "N").filter((key) => key.startsWith("[0,"))).toHaveLength(2);
      expect(() => build({ marks: [c.make({ facet: "repeat" })], facet: facet("group") })).toThrow(
        "every layer of the map repeats",
      );
    },
  );

  it("points split tables and row views, and repeat in every panel", () => {
    const view = rowView(samples, {});
    expect(
      build({ marks: [point(view, { x: "x", y: "y" })], facet: facet("group") }).scene.panels,
    ).toHaveLength(
      build({ marks: [point(samples, { x: "x", y: "y" })], facet: facet("group") }).scene.panels
        .length,
    );
    const { model, scene } = build({
      marks: [line(samples, { x: "x", y: "y" }), point(view, { x: "x", y: "y", facet: "repeat" })],
      facet: facet("group"),
    });
    for (const panel of scene.panels) {
      expectGeometry(panel, "point");
      expect(panelSeries(model, panel.key).at(-1)!.length).toBe(6);
    }
  });

  const boundAnnotations = [
    {
      name: "rule",
      make: (p?: Placement) => rule(samples, { x: "x", label: { field: "note" }, ...p }),
      kind: "rule",
    },
    {
      name: "region",
      make: (p?: Placement) =>
        region(samples, {
          y1: "low",
          y2: "high",
          label: { field: "note" },
          ...p,
        }),
      kind: "rect",
    },
    {
      name: "text",
      make: (p?: Placement) => text(samples, { x: "x", y: "y", label: { field: "note" }, ...p }),
      kind: "text",
    },
  ] satisfies MarkCase[];
  it.each(boundAnnotations)("$name over a table splits its rows, or repeats them", (c) => {
    // Each panel draws its own three rows' items, or with a repeat all six.
    const count = (panel: Panel) =>
      panel.marks.reduce((n, m) => {
        if (m.kind !== c.kind) return n;
        return n + (m.kind === "rule" ? 1 : (m as RectGeometry | TextGeometry).count);
      }, 0);
    const split = build({
      marks: [line(samples, { x: "x", y: "y" }), c.make()],
      facet: facet("group"),
    });
    const whole = build({
      marks: [line(samples, { x: "x", y: "y" }), c.make({ facet: "repeat" })],
      facet: facet("group"),
    });
    for (const [i, panel] of split.scene.panels.entries()) {
      expectGeometry(panel, c.kind);
      expectGeometry(whole.scene.panels[i]!, c.kind);
      expect(count(panel)).toBe(3);
      expect(count(whole.scene.panels[i]!)).toBe(6);
      // Read in the summary, after the panel's name, and when the keyboard arrives there.
      expect(split.model.annotationSummaries(panel.key)).toHaveLength(1);
      expect(whole.model.annotationSummaries(panel.key)).toEqual([]);
    }
    expect(describeChart(split.model)).toMatch(/N: \w+: one /);
  });

  it("custom marks without series must repeat", () => {
    const make = (placement?: Placement) =>
      custom(samples, {
        x: "x",
        y: "y",
        series: false,
        ...placement,
        draw({ x, y, circle }) {
          circle(x(1), y(2), 3);
        },
      });
    expect(() => build({ marks: [make()], facet: facet("group") })).toThrow(
      'custom facet: without series, it cannot split into panels; give it facet: "repeat"',
    );
    const { scene } = build({
      marks: [line(samples, { x: "x", y: "y" }), make({ facet: "repeat" })],
      facet: facet("group"),
    });
    for (const panel of scene.panels) expectGeometry(panel, "shapes");
  });
});

describe("capabilities: subplots", () => {
  it.each(cartesian)("$name draws in its named subplot", (c) => {
    const { scene } = build({
      marks: [c.make({ panel: "a" })],
      panels: subplot,
      x: { scope: "panel" },
    });
    expect(scene.panels.map((p) => p.key)).toEqual(["a", "b"]);
    expectGeometry(scene.panels[0]!, c.kind);
    expect(scene.panels[1]!.marks).toEqual([]);
  });

  it.each(layouts)("$name fills its named subplot beside a line", (c) => {
    const { scene, model } = build(besideLine(c));
    const [a, b] = scene.panels;
    expectGeometry(a!, "line");
    expect(a!.axes.length).toBeGreaterThan(0);
    expectGeometry(b!, c.kind);
    expect(b!.axes).toEqual([]);
    expect(model.panels().map(({ key }) => key)).toEqual(["a"]);
    const [key] = itemKeys(model, "b");
    expect(model.inspectItem(key!, "b")!.points[0]!.mark).toBe(1);
  });

  it.each(paneled)("$name has its subplot to itself", (c) => {
    // A map's layers are one mark.
    const type = c.layer ? "map" : typeOf(c);
    expect(() => build({ marks: [c.make()], panels: subplot })).toThrow(
      "panel: expected the id of the panel it draws in",
    );
    expect(() => build({ marks: [c.make({ panel: "*" })], panels: subplot })).toThrow(
      "panel: expected the id of the panel it draws in",
    );
    if (c.layer)
      build({ marks: [c.make({ panel: "b" }), c.make({ panel: "b" })], panels: subplot });
    else
      expect(() =>
        build({ marks: [c.make({ panel: "b" }), c.make({ panel: "b" })], panels: subplot }),
      ).toThrow(`${typeOf(c)} panel: a ${typeOf(c)} mark has panel "b" too`);
    expect(() =>
      build({
        marks: [c.make({ panel: "b" }), line(samples, { x: "x", y: "y", panel: "b" })],
        panels: subplot,
      }),
    ).toThrow(`line panel: panel "b" draws a ${type === "plot3d" ? "3D plot" : type}`);
    expect(() =>
      build({
        marks: [c.make({ panel: "b" }), rule({ x: 1, panel: "*" })],
        panels: subplot,
      }),
    ).toThrow('rule panel: "*" would draw in panel "b"');
  });
});

/** A line in panel "a", and the inset "b" over it. */
const insetted = (indicator = false) =>
  panels(
    panel("a", [inset("b", { width: { fraction: 0.5 }, height: { fraction: 0.5 }, indicator })]),
  );

describe("capabilities: insets", () => {
  it.each(cartesian)("$name draws in an inset, with an indicator on continuous axes", (c) => {
    const marks = [line(samples, { x: "x", y: "y", panel: "a" }), c.make({ panel: "b" })];
    const { scene, model } = build({ marks, panels: insetted() });
    expect(scene.panels[1]!.cover).toBeDefined();
    expectGeometry(scene.panels[1]!, c.kind);
    // Categories have no range on the parent's numbers to box.
    const [, own] = model.panels();
    if (own!.x.type === "band" || own!.y.type === "band")
      expect(() => build({ marks, panels: insetted(true) })).toThrow(
        /indicator: .* band; drop indicator/,
      );
    else {
      const [a] = build({ marks, panels: insetted(true) }).scene.panels;
      expect(a!.marks.some((m) => m.kind === "shapes")).toBe(true);
    }
  });

  it.each(layouts)("$name draws in an inset, which refuses an indicator", (c) => {
    const marks = [line(samples, { x: "x", y: "y", panel: "a" }), c.make({ panel: "b" })];
    const { scene } = build({ marks, panels: insetted() });
    expect(scene.panels[1]!.cover).toBeDefined();
    expectGeometry(scene.panels[1]!, c.kind);
    expect(() => build({ marks, panels: insetted(true) })).toThrow(
      "layout.insets[0].indicator: parent and inset must use compatible continuous x and y coordinates",
    );
  });
});

describe("capabilities: panel legends", () => {
  const compiled = (config: ChartConfig) => {
    const model = new ChartModel(
      { locale: "en-US", timeZone: "UTC", ...config },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 400, 1);
    return model.scene(estimateText);
  };
  const legendIn = (config: ChartConfig, panel: string) =>
    guidesOf(compiled(config), "legend").find((g) => g.panel === panel)?.entries ?? [];

  it.each(cartesian.filter((c) => !c.noLegend))(
    "$name lists its series in its panel's legend",
    (c) => {
      const config: ChartConfig = {
        marks: [c.make({ panel: "a" })],
        panels: subplot,
        x: { scope: "panel" },
        guides: [legend({ panel: "a" }), legend({ panel: "b" })],
      };
      expect(legendIn(config, "a").length).toBeGreaterThan(0);
      expect(legendIn(config, "b")).toEqual([]);
    },
  );

  // Gauges, funnels without color, Sankey diagrams, and surfaces have no legend entries.
  const listed = layouts.filter((c) => !["gauge", "funnel", "sankey", "surface"].includes(c.name));
  it.each(listed)("$name lists its items in its panel's legend", (c) => {
    const config: ChartConfig = { ...besideLine(c), guides: [legend({ panel: "b" })] };
    expect(legendIn(config, "b").length).toBeGreaterThan(0);
  });
});

describe("capabilities: per-panel scales", () => {
  it.each(cartesian)("$name accepts independent facet scales", (c) => {
    const { model, scene } = build(
      facetConfig(c, { y: { scope: "panel" }, x: { scope: "panel" } }),
    );
    for (const panel of scene.panels) expectGeometry(panel, c.kind);
    expect(new Set(model.panels().map((p) => p.xGroup)).size).toBe(2);
    expect(new Set(model.panels().map((p) => p.yGroup)).size).toBe(2);
    if (!c.repeats) {
      const [a, b] = model.panels();
      // Heatmap cells are along x, over categories along y.
      const axis = ["histogram", "rug", "heatmap", "area stack fill", "bar fill"].includes(c.name)
        ? "x"
        : "y";
      expect(a![axis].domain).not.toEqual(b![axis].domain);
    }
  });

  it.each(paneled)("$name's panel has no scales of its own; the others' may differ", (c) => {
    const scopes = { x: { scope: "panel" }, y: { scope: "panel" } } as const;
    const { scene } = build(besideLine(c, scopes));
    expectGeometry(scene.panels[1]!, c.kind);
    expect(() =>
      build(
        besideLine(c, {
          ...scopes,
          panels: panels([
            { id: "a", y: { domain: [0, 10] } },
            { id: "b", y: { domain: [0, 1] } },
          ]),
        }),
      ),
    ).toThrow(`panels[1]: the ${c.layer ? "map" : typeOf(c)} mark it draws has no axes`);
  });

  const financial = [
    {
      name: "errorbar",
      make: (p?: Placement) => errorbar(samples, { x: "category", y1: "low", y2: "high", ...p }),
    },
    {
      name: "candlestick",
      make: (p?: Placement) =>
        candlestick(samples, {
          x: "category",
          open: "low",
          high: "high",
          low: "low",
          close: "y",
          ...p,
        }),
    },
  ];
  it.each(financial)("$name resolves its categories per panel, as its value scales", (c) => {
    const config = { marks: [c.make()], facet: facet("group") };
    const { model } = build({ ...config, y: { scope: "panel" }, x: { scope: "chart" } });
    const [a, b] = model.panels();
    expect(a!.x.type).toBe("band");
    expect(a!.x.domain).toEqual(b!.x.domain);
    expect(a!.y.domain).not.toEqual(b!.y.domain);
    // The categories here are a, b, c in both panels: resolved apart, each holds its own.
    const own = build({ ...config, x: { scope: "panel" } });
    for (const panel of own.scene.panels) expectGeometry(panel, "segments");
    expect(own.model.panels().map(({ x }) => x.categories)).toEqual([
      ["a", "b", "c"],
      ["a", "b", "c"],
    ]);
    const stacked = build({
      marks: [c.make({ panel: "*" })],
      panels: subplot,
      x: { scope: "panel" },
    });
    for (const panel of stacked.scene.panels) expectGeometry(panel, "segments");
  });
});

describe("capabilities: right axis", () => {
  // Marks placing values along y; heatmaps, 2D histograms, and contours place cells
  // and regions (and take no axis),
  // and a rule at an x and a rug of x values have no y value to place.
  const valued = cartesian.filter(
    (c) =>
      !["heatmap", "histogram 2d", "hexbin", "contour", "rule", "rug", "line along y"].includes(
        c.name,
      ),
  );
  const rightOf = (panel: Panel) => panel.axes.find((a) => a.side === "right");

  it.each(valued)("$name draws on a right axis in every facet panel and in its subplot", (c) => {
    const faceted = build(facetConfig(c, { yRight: { scope: "panel" } }));
    for (const [i, panel] of faceted.scene.panels.entries()) {
      expectGeometry(panel, c.kind);
      expect(rightOf(panel)).toBeDefined();
      expect(faceted.model.panels()[i]!.yRight).toBeDefined();
    }
    const stacked = build({
      marks: [c.make({ panel: "a", axis: "right" }), c.make({ panel: "b" })],
      panels: subplot,
    });
    expect(rightOf(stacked.scene.panels[0]!)).toBeDefined();
    expect(rightOf(stacked.scene.panels[1]!)).toBeUndefined();
    for (const panel of stacked.scene.panels) expectGeometry(panel, c.kind);
  });

  it("refuses it to marks placed along y", () => {
    const sideways = bar(samples, { x: "y", y: "category", axis: "right" as never });
    expect(() => build({ marks: [sideways], facet: facet("group") })).toThrow(
      "bar axis: marks along y cannot use the right axis",
    );
    const profile = line(samples, { x: "y", y: "x", orient: "y", axis: "right" as never });
    expect(() => build({ marks: [profile], facet: facet("group") })).toThrow(
      "line axis: marks along y cannot use the right axis",
    );
  });

  it.each(valued)("$name draws on a value axis of yAxes in facet panels and its subplot", (c) => {
    // Declared axes are the guide compiler's.
    const named = (config: ChartConfig) => {
      const model = new ChartModel(
        { locale: "en-US", timeZone: "UTC", ...config },
        undefined,
        staticCompilers(),
      );
      model.setSize(600, 400, 1);
      return model.scene(estimateText);
    };
    const yAxes = [{ name: "rate", place: { side: "right" as const }, scope: "panel" as const }];
    const rateOf = (panel: Panel) => panel.axes.find((a) => a.scale === "rate");
    const faceted = named({
      marks: [...(c.repeats ? [line(samples, { x: "x", y: "y" })] : []), c.make({ axis: "rate" })],
      facet: facet("group"),
      yAxes,
    });
    for (const panel of faceted.panels) {
      expectGeometry(panel, c.kind);
      expect(rateOf(panel)?.side).toBe("right");
    }
    const stacked = named({
      marks: [c.make({ panel: "a", axis: "rate" }), c.make({ panel: "b" })],
      panels: subplot,
      yAxes,
    });
    expect(rateOf(stacked.panels[0]!)).toBeDefined();
    expect(rateOf(stacked.panels[1]!)).toBeUndefined();
    for (const panel of stacked.panels) expectGeometry(panel, c.kind);
  });
});

describe("capabilities: zoom and pan", () => {
  it.each(cartesian)("$name moves a continuous axis with its viewport", (c) => {
    const { model, scene } = build({ marks: [c.make()], interaction: { zoom: "xy" } });
    const alongY = xScale(model)!.type === "band";
    const orient = alongY ? "left" : "bottom";
    const before = scene.panels[0]!.axes.find((a) => a.side === orient)!.ticks;
    if (alongY) setViewport(model, { y: [2, 6], yRight: null });
    else setViewport(model, [0.5, 1.5]);
    const next = model.scene(estimateText);
    const scale = alongY ? yScale(model)! : xScale(model)!;
    expect(scale.domain).toEqual(alongY ? [2, 6] : [0.5, 1.5]);
    expect(next.panels[0]!.axes.find((a) => a.side === orient)!.ticks).not.toEqual(before);
  });

  it.each(cartesian)("$name keeps its viewport inside the scale's limits", (c) => {
    const { model } = build({
      marks: [c.make()],
      interaction: { pan: "xy", limits: { x: { extent: [0, 2] }, y: { extent: [0, 10] } } },
    });
    const alongY = xScale(model)!.type === "band";
    // Past an end, the view moves inside with its span.
    if (alongY) setViewport(model, { y: [-4, 2], yRight: null });
    else setViewport(model, [-1, 0.5]);
    model.scene(estimateText);
    expect(alongY ? yScale(model)!.domain : xScale(model)!.domain).toEqual(
      alongY ? [0, 6] : [0, 1.5],
    );
  });

  it.each(layouts.filter((c) => !c.navigates))("$name refuses pan and limits", (c) => {
    expect(() => build({ marks: [c.make()], interaction: { pan: true } })).toThrow(
      `${typeOf(c)} pan: no axes to pan; drop interaction.pan`,
    );
    expect(() =>
      build({ marks: [c.make()], interaction: { limits: { x: { extent: [0, 1] } } } }),
    ).toThrow(`${typeOf(c)} limits: no axes to limit; drop interaction.limits`);
  });

  it.each([
    { name: "bar", make: bar },
    { name: "point", make: point },
  ])("$name refuses a viewport on its categorical axis, and resets it as nothing", (c) => {
    const { model, scene } = build({
      marks: [c.make(samples, { x: "category", y: "y" })],
      interaction: { zoom: "x" },
    });
    expect(xScale(model)!.type).toBe("band");
    expect(() => setViewport(model, [0.5, 1.5])).toThrow(
      "setViewport x: the x axis shows categories, which do not zoom; drop x",
    );
    setViewport(model, { x: null });
    expect(model.scene(estimateText).panels[0]!.axes).toEqual(scene.panels[0]!.axes);
  });

  it("heatmaps zoom number and time axes, and ignore viewports on banded ones", () => {
    for (const x of [[0, 1, 2], time([0, 1, 2])]) {
      const cells = table({ x, y: [0, 1, 2], value: [1, 2, 3] });
      const zoomed = build({
        marks: [heatmap(cells, { x: "x", y: "y", color: "value" })],
        interaction: { zoom: "xy" },
      });
      const type = Array.isArray(x) ? "linear" : "time";
      expect([xScale(zoomed.model)!.type, yScale(zoomed.model)!.type]).toEqual([type, "linear"]);
      setViewport(zoomed.model, [0.5, 1.5]);
      setViewport(zoomed.model, { y: [0.5, 1.5], yRight: null });
      zoomed.model.scene(estimateText);
      expect(xScale(zoomed.model)!.domain).toEqual([0.5, 1.5]);
      expect(yScale(zoomed.model)!.domain).toEqual([0.5, 1.5]);
      const { model, scene } = build({
        marks: [heatmap(cells, { x: "x", y: "y", color: "value", xBanded: true, yBanded: true })],
        interaction: { zoom: "xy" },
      });
      expect([xScale(model)!.type, yScale(model)!.type]).toEqual(["band", "band"]);
      expect(() => setViewport(model, [0.5, 1.5])).toThrow("shows categories");
      expect(() => setViewport(model, { y: [0.5, 1.5] })).toThrow("shows categories");
      expect(model.scene(estimateText).panels[0]!.axes).toEqual(scene.panels[0]!.axes);
    }
  });

  it.each(layouts.filter((c) => !c.turns && !c.navigates))("$name refuses zoom", (c) => {
    expect(() => build({ marks: [c.make()], interaction: { zoom: true } })).toThrow(
      `${typeOf(c)} zoom: no axes to zoom; drop interaction.zoom`,
    );
  });

  it.each(layouts.filter((c) => c.navigates === "plane"))(
    "$name pans and zooms its plane, both ways only",
    (c) => {
      for (const zoom of [true, "xy"] as const) {
        const { model } = build({ marks: [c.make()], interaction: { zoom } });
        expect(kindOf(model)).toBe(c.drags ? "drag" : "map");
        const { x, y } = model.items!.result()!.plane!;
        const key = model.stepItem(undefined, 1)!;
        const before = model.inspectItem(key)!.points[0]!;
        // Half the plane's ranges, about their middles: everything twice as far from the middle.
        const half = (d: readonly [number, number]) =>
          [d[0] + (d[1] - d[0]) / 4, d[1] - (d[1] - d[0]) / 4] as const;
        model.items!.setView({ x: half(x.domain), y: half(y.domain) }, undefined);
        model.scene(estimateText);
        expect(model.items!.result()!.plane!.zoom).toBeCloseTo(2, 6);
        const after = model.inspectItem(key)?.points[0];
        if (after) expect([after.px, after.py]).not.toEqual([before.px, before.py]);
      }
      expect(() => build({ marks: [c.make()], interaction: { zoom: "x" } })).toThrow(
        `${typeOf(c)} zoom: expected interaction.zoom true or "xy"; received "x"`,
      );
    },
  );

  it.each(layouts.filter((c) => c.navigates === "drill"))(
    "$name drills into a node with zoom, alone, and refuses zoom along an axis",
    (c) => {
      const { model } = build({ marks: [c.make()], interaction: { zoom: true } });
      expect(kindOf(model)).toBe("drill");
      expect(model.items!.setDrillRoot(["N"])!.key).toBe('[0,"N"]');
      model.scene(estimateText);
      const keys = itemKeys(model);
      expect(keys.every((key) => key.startsWith('[0,"N"'))).toBe(true);
      expect(() => build({ marks: [c.make()], interaction: { zoom: "x" } })).toThrow(
        `${typeOf(c)} zoom: expected interaction.zoom true; received "x"`,
      );
    },
  );

  it.each(paneled.filter((c) => c.navigates))(
    "$name navigates every facet panel at once, and each subplot alone",
    (c) => {
      const zoom = { interaction: { zoom: true } } as const;
      const faceted = build({ marks: [c.make()], facet: facet("group"), ...zoom }).model;
      const two = build({
        marks: [c.make({ panel: "a" }), c.make({ panel: "b" })],
        panels: subplot,
        ...zoom,
      }).model;
      expect(kindOf(faceted)).toBe(kindOf(two));
      if (c.navigates === "drill") {
        const N = '[0,"N"]';
        expect(faceted.items!.setDrillRoot(["N"])).toEqual({
          key: N,
          path: [{ key: N, label: "N" }],
        });
        faceted.scene(estimateText);
        // Panel S has nothing under N, but shows where it is.
        expect(itemKeys(faceted, "N").every((key) => key.startsWith('[0,"N"'))).toBe(true);
        expect(itemKeys(faceted, "S")).toEqual([]);
        expect(faceted.items!.result("S")!.drill!.key).toBe(N);
        expect(() => two.items!.setDrillRoot(["N"])).toThrow("setDrillRoot: panel is required");
        expect(two.items!.setDrillRoot(["N"], "b")!.panels).toEqual(["b"]);
        two.scene(estimateText);
        expect(two.items!.drillRoot("a")!.key).toBeNull();
        expect(itemKeys(two, "b").every((key) => key.startsWith('[1,"N"'))).toBe(true);
      } else {
        const half = (d: readonly [number, number]) =>
          [d[0] + (d[1] - d[0]) / 4, d[1] - (d[1] - d[0]) / 4] as const;
        const { x, y } = faceted.items!.result("N")!.plane!;
        faceted.items!.setView({ x: half(x.domain), y: half(y.domain) }, "S");
        faceted.scene(estimateText);
        for (const panel of ["N", "S"])
          expect(faceted.items!.result(panel)!.plane!.zoom).toBeCloseTo(2, 6);
        expect(() => two.items!.setView([0, 1], undefined)).toThrow(
          "setViewport: panel is required",
        );
        const b = two.items!.result("b")!.plane!;
        two.items!.setView({ x: half(b.x.domain), y: half(b.y.domain) }, "b");
        two.scene(estimateText);
        expect(two.items!.result("a")!.plane!.zoom).toBe(1);
        expect(two.items!.result("b")!.plane!.zoom).toBeCloseTo(2, 6);
      }
      expect(() =>
        build({ marks: [c.make()], facet: facet("group"), interaction: { zoom: "x" } }),
      ).toThrow(`${typeOf(c)} zoom: expected interaction.zoom true`);
    },
  );

  it.each(paneled.filter((c) => !c.navigates))(
    "$name panels refuse zoom unless a panel has axes",
    (c) => {
      const interaction = { zoom: "x" } as const;
      expect(() => build({ marks: [c.make()], facet: facet("group"), interaction })).toThrow(
        `${typeOf(c)} zoom: no axes to zoom`,
      );
      expect(() =>
        build({ marks: [c.make({ panel: "a" })], panels: panels([{ id: "a" }]), interaction }),
      ).toThrow(`${typeOf(c)} zoom: no axes to zoom`);
      const { model } = build(besideLine(c, { interaction }));
      setViewport(model, [1, 2], "a");
      model.scene(estimateText);
      expect(model.panels()[0]!.x.domain).toEqual([1, 2]);
    },
  );

  it.each(layouts.filter((c) => c.turns))("$name turns and magnifies its camera", (c) => {
    const { model, scene } = build({
      marks: [c.make()],
      interaction: { zoom: true, rotate: true },
    });
    const before = model.getCamera()!;
    expect(model.setCamera({ azimuth: before.azimuth + 30, zoom: before.zoom * 1.2 })).toBe(true);
    expect(model.getCamera()!.azimuth).toBeCloseTo(before.azimuth + 30);
    expect(model.getCamera()!.zoom).toBeCloseTo(before.zoom * 1.2);
    expect(model.scene(estimateText).panels[0]!.marks).not.toEqual(scene.panels[0]!.marks);
  });

  /**
   * Zooms the first panel of `model` along its axis of values (y, or x for
   * marks along y), and checks that the panels sharing that scale follow
   * and the others keep theirs.
   */
  const zoomsApart = (model: ChartModel) => {
    const [first, ...others] = model.panels();
    const axis = first!.y.type === "band" ? "x" : "y";
    const group = `${axis}Group` as const;
    const before = others.map((panel) => panel[axis].domain);
    setViewport(model, { [axis]: [1, 2] }, first!.key);
    model.scene(estimateText);
    const [zoomed, ...rest] = model.panels();
    const ends = (domain: readonly number[]) => [Math.min(...domain), Math.max(...domain)];
    expect(ends(zoomed![axis].domain)).toEqual([1, 2]);
    rest.forEach((panel, i) => {
      if (panel[group] === zoomed![group]) expect(ends(panel[axis].domain)).toEqual([1, 2]);
      else expect(panel[axis].domain).toEqual(before[i]);
    });
  };

  it.each(cartesian)("$name subplots zoom along x and y, each panel's scales apart", (c) => {
    const config = { marks: [c.make({ panel: "*" })], panels: subplot } satisfies ChartConfig;
    const { model, scene } = build({ ...config, interaction: { zoom: "xy", brush: "lasso" } });
    for (const panel of scene.panels) expectGeometry(panel, c.kind);
    zoomsApart(model);
  });

  it.each(cartesian)("$name facets zoom y when y scales differ, each panel apart", (c) => {
    const brush = { type: "brush", shape: "xy", zoom: true } as const;
    const bindings = [{ gesture: { type: "drag" }, action: brush }] as const;
    build(facetConfig(c, { y: { scope: "panel" }, interaction: { bindings: [...bindings] } }));
    build(facetConfig(c, { y: { scope: "panel" }, interaction: { pan: "xy" } }));
    const { model, scene } = build(
      facetConfig(c, { y: { scope: "panel" }, interaction: { zoom: "xy" } }),
    );
    for (const panel of scene.panels) expectGeometry(panel, c.kind);
    zoomsApart(model);
  });
});

describe("capabilities: brushes", () => {
  // Gesture handling and range-to-row membership belong to the browser/application.
  it.each(cartesian)("$name accepts brush configuration", (c) => {
    for (const brush of ["x", "y", "xy", "lasso"] as const) {
      const { scene } = build({ marks: [c.make()], interaction: { brush } });
      expectGeometry(scene.panels[0]!, c.kind);
    }
  });

  it.each(layouts)("$name refuses brushes but plane lassos", (c) => {
    expect(() => build({ marks: [c.make()], interaction: { brush: "x" } })).toThrow(
      c.navigates === "plane"
        ? `${typeOf(c)} brush: expected interaction.brush "lasso"; received "x"`
        : `${typeOf(c)} brush: ${unbrushed(c)}; drop interaction.brush`,
    );
    if (c.navigates === "plane") build({ marks: [c.make()], interaction: { brush: "lasso" } });
  });

  it.each(layouts)("$name refuses tooltips along an axis, but beside a line's panel", (c) => {
    for (const [mode, at] of [
      ["nearest-x", "an x"],
      ["nearest-y", "a y"],
    ] as const)
      expect(() => build({ marks: [c.make()], inspection: { mode } })).toThrow(
        `inspection.mode: ${typeOf(c)} reads the item under the pointer, not every series at ${at}; give mode: "nearest"`,
      );
    build({ marks: [c.make()], inspection: { mode: "nearest" } });
    if (c.facets) build(besideLine(c, { inspection: { mode: "nearest-x" } }));
  });

  it.each(layouts)("$name takes interaction.drag only if it moves items", (c) => {
    const config = { marks: [c.make()], interaction: { drag: true } };
    if (c.drags) expect(kindOf(build(config).model)).toBe("drag");
    else expect(() => build(config)).toThrow(`${typeOf(c)} drag: no nodes to drag`);
  });

  it.each(paneled)("$name beside a line accepts an x brush for the line's panel", (c) => {
    const { scene } = build(besideLine(c, { interaction: { brush: "x" } }));
    expectGeometry(scene.panels[1]!, c.kind);
    expect(() =>
      build({ marks: [c.make()], facet: facet("group"), interaction: { brush: "x" } }),
    ).toThrow(
      c.navigates === "plane"
        ? `${typeOf(c)} brush: expected interaction.brush "lasso"`
        : `${typeOf(c)} brush: ${unbrushed(c)}`,
    );
  });

  it.each(paneled.filter((c) => c.navigates === "plane"))(
    "$name takes a lasso in facet panels, in subplots without axes, and beside panels with them",
    (c) => {
      const interaction = { brush: "lasso" } as const;
      build({ marks: [c.make()], facet: facet("group"), interaction });
      build({
        marks: [c.make({ panel: "a" }), c.make({ panel: "b" })],
        panels: subplot,
        interaction,
      });
      // Beside panels with axes, the lasso is theirs too.
      build(besideLine(c, { interaction }));
    },
  );

  it.each(cartesian)("$name subplots take every brush", (c) => {
    const config = { marks: [c.make({ panel: "*" })], panels: subplot } satisfies ChartConfig;
    for (const brush of ["x", "y", "xy", "lasso"] as const) {
      const { scene } = build({ ...config, interaction: { brush } });
      for (const panel of scene.panels) expectGeometry(panel, c.kind);
    }
  });

  it("independent categorical y facets take every brush", () => {
    const config = {
      marks: [point(samples, { x: "x", y: "category" })],
      facet: facet("group"),
      y: { scope: "panel" },
    } satisfies ChartConfig;
    for (const brush of ["x", "y", "xy", "lasso"] as const)
      expectGeometry(build({ ...config, interaction: { brush } }).scene.panels[0]!, "point");
  });
});

describe("capabilities: synced selection", () => {
  // Acceptance pins the model precondition for browser range/outline sync.
  it.each(cartesian)(
    "$name accepts a sync group, also with shared facet and subplot categories",
    (c) => {
      const interaction = { sync: "capability-contract" };
      expectGeometry(build({ marks: [c.make()], interaction }).scene.panels[0]!, c.kind);
      const faceted = build(facetConfig(c, { interaction }));
      for (const panel of faceted.scene.panels) expectGeometry(panel, c.kind);
      const stacked = build({
        marks: [c.make({ panel: "*" })],
        panels: subplot,
        x: { scope: "chart" },
        y: { scope: "chart" },
        interaction,
      });
      for (const panel of stacked.scene.panels) expectGeometry(panel, c.kind);
    },
  );

  it.each(layouts)("$name refuses synced selection", (c) => {
    expect(() =>
      build({ marks: [c.make()], interaction: { sync: "capability-contract" } }),
    ).toThrow(`${typeOf(c)} sync: no axes to sync; drop interaction.sync`);
  });

  it.each(paneled)("$name beside a line accepts a sync group for the line's panel", (c) => {
    const interaction = { sync: "capability-contract" };
    expectGeometry(build(besideLine(c, { interaction })).scene.panels[1]!, c.kind);
    expect(() => build({ marks: [c.make()], facet: facet("group"), interaction })).toThrow(
      `${typeOf(c)} sync: no axes to sync`,
    );
  });

  it.each(
    cartesian.filter((c) =>
      ["bar", "point", "boxplot", "boxen", "violin", "heatmap"].includes(c.name),
    ),
  )("$name syncs when panel categories are independent", (c) => {
    const mark =
      c.name === "bar"
        ? bar(samples, { x: "category", y: "y" })
        : c.name === "point"
          ? point(samples, { x: "category", y: "y" })
          : c.make();
    const axis = c.name === "heatmap" ? "y" : "x";
    // Categories travel by name, read on the scale of the channel's panel.
    const { scene } = build({
      marks: [mark],
      facet: facet("group"),
      [axis]: { scope: "panel" },
      interaction: { sync: "capability-contract" },
    });
    for (const panel of scene.panels) expectGeometry(panel, c.kind);
  });
});

describe("capabilities: row selection", () => {
  // Which marks' rows gestures select (model/selected-rows.ts), and which
  // marks draw a channel's rows highlighted (model/highlight.ts).
  const selects = new Set(
    ["line", "area", "bar", "point", "errorbar", "candlestick", "waterfall", "heatmap"].concat([
      "area stack fill",
      "area stack center",
      "area stack wiggle",
      "bar fill",
      "line along y",
      "area over categories",
      "point swarm",
      "histogram",
      "histogram 2d",
      "hexbin",
      "boxplot",
      "boxen",
      "violin",
      "rug",
      "contour",
      "custom",
      "segment",
    ]),
  );
  const highlights = new Set([
    "area stack fill",
    "area stack center",
    "area stack wiggle",
    "bar fill",
    "line",
    "area",
    "line along y",
    "area over categories",
    "bar",
    "point",
    "point swarm",
    "errorbar",
    "candlestick",
    "waterfall",
    "rug",
    "histogram",
    "histogram 2d",
    "hexbin",
    "boxplot",
    "boxen",
    "violin",
    "heatmap",
    "segment",
  ]);

  /** A chart of a case bound to a store of `samples`, as a mounted chart binds it. */
  function bound(c: MarkCase) {
    const store = selectionStore(c.table ?? (samples as unknown as Table));
    const marks = c.repeats ? [line(samples, { x: "x", y: "y" }), c.make()] : [c.make()];
    // Contours select by brushes alone, and neither they nor custom marks highlight.
    const options: Partial<SelectionBinding> =
      typeOf(c) === "contour"
        ? { events: ["brush"], effect: "none" }
        : typeOf(c) === "custom"
          ? { effect: "none" }
          : {};
    const selection = rowSelection({ store, channel: "c", ...options });
    const { model } = build({ marks, rowSelection: selection });
    const chart = { selection: null, clear() {}, render() {}, root: new EventTarget() as never };
    const live = { textContent: null };
    selection.mount(
      undefined,
      model,
      chart,
      { emit() {} },
      () => {},
      () => 0,
      () => null,
      live,
    );
    return { model, store };
  }

  /** The SVG of the case's own geometry. */
  function drawn(model: ChartModel, c: MarkCase): string[] {
    const scene = model.scene(estimateText);
    const context = { theme: scene.theme, encodeRaster: undefined };
    return scene.panels[0]!.marks.filter((m) => !c.repeats || m.kind === c.kind).map((m) =>
      m.draw.svg(m, context),
    );
  }

  it.each(cartesian)("$name takes part as documented", (c) => {
    const { model, store } = bound(c);
    const brush = { x: [0, 2] as const, y: null, lasso: null };
    // Annotations and custom marks select no rows; the others do.
    const rows = brushedRows(model, c.table ?? (samples as unknown as Table), brush, null);
    expect(rows !== undefined).toBe(selects.has(typeOf(c)) || c.repeats === true);
    const plain = drawn(model, c);
    store.set("c", selectRows(new RowSet(c.table ?? (samples as unknown as Table)).add(0)));
    const lit = drawn(model, c);
    expect(lit.join("") !== plain.join("")).toBe(highlights.has(typeOf(c)));
  });

  it.each(layouts.filter((c) => !c.selects))("$name refuses a row selection", (c) => {
    const store = selectionStore(tablesOf(c.make())[0]!);
    expect(() =>
      build({ marks: [c.make()], rowSelection: rowSelection({ store, channel: "c" }) }),
    ).toThrow("cannot select rows yet");
  });

  it.each(layouts.filter((c) => c.selects))(
    "$name selects the rows its items stand for, and highlights them",
    (c) => {
      const mark = c.make();
      const table = tablesOf(mark)[0]!;
      const store = selectionStore(table);
      const selection = rowSelection({ store, channel: "c" });
      const { model } = build({ marks: [mark], rowSelection: selection });
      const chart = { selection: null, clear() {}, render() {}, root: new EventTarget() as never };
      selection.mount(
        undefined,
        model,
        chart,
        { emit() {} },
        () => {},
        () => 0,
        () => null,
        {
          textContent: null,
        },
      );
      // Some item stands for rows of the table.
      const keys = itemKeys(model);
      const rows = keys
        .map((key) => model.items!.result()!.rowsOf?.(key, table))
        .find((found) => found && found.length > 0);
      expect(rows).toBeDefined();
      const plain = model.scene(estimateText).panels[0]!.marks.map((m) => m.key);
      store.set("c", selectRows(new RowSet(table).add(rows![0]!)));
      const lit = model.scene(estimateText).panels[0]!.marks.map((m) => m.key);
      expect(lit.some((key) => key.endsWith("-dimmed"))).toBe(true);
      expect(plain.some((key) => key.endsWith("-dimmed"))).toBe(false);
    },
  );

  it.each(paneled.filter((c) => c.selects))(
    "$name selects a facet panel's rows its items stand for there, and highlights them",
    (c) => {
      const mark = c.make();
      const table = tablesOf(mark)[0]!;
      const store = selectionStore(table);
      const selection = rowSelection({ store, channel: "c" });
      const { model } = build({ marks: [mark], facet: facet("group"), rowSelection: selection });
      const chart = { selection: null, clear() {}, render() {}, root: new EventTarget() as never };
      selection.mount(
        undefined,
        model,
        chart,
        { emit() {} },
        () => {},
        () => 0,
        () => null,
        {
          textContent: null,
        },
      );
      const found = (panel: string) =>
        itemKeys(model, panel)
          .map((key) => model.items!.result(panel)!.rowsOf?.(key, table))
          .find((rows) => rows && rows.length > 0);
      const [n, s] = [found("N"), found("S")];
      expect(n).toBeDefined();
      // The rows an item of one panel stands for are none of another's (a node's of the nodes table aside).
      if (typeOf(c) !== "graph")
        expect(Array.from(n!).some((row) => Array.from(s ?? []).includes(row))).toBe(false);
      store.set("c", selectRows(new RowSet(table).add(n![0]!)));
      const lit = model
        .scene(estimateText)
        .panels.flatMap((panel) => panel.marks.map((m) => m.key));
      expect(lit.some((key) => key.endsWith("-dimmed"))).toBe(true);
    },
  );

  it.each(paneled)(
    "$name in a panel of its own takes a row selection beside a line as it does alone",
    (c) => {
      const store = selectionStore(samples);
      const rows = rowSelection({ store, channel: "c" });
      if (c.selects) build(besideLine(c, { rowSelection: rows }));
      else
        expect(() => build(besideLine(c, { rowSelection: rows }))).toThrow(
          "cannot select rows yet",
        );
    },
  );
});

describe("capabilities: row selection through lineage", () => {
  // Marks of a table derived from another, bound to a store of that one
  // with `lineage` (model/lineage-kit.ts): those that draw a selection's
  // shapes of their own read a filter's rows as the bound table's, and are
  // refused over an aggregate's; the others highlight the rows behind their
  // items.
  const kept = deriveTable(samples as unknown as Table, [{ filter: [">=", ["field", "x"], 0] }]);
  const averaged = deriveTable(samples as unknown as Table, [
    {
      aggregate: [
        { op: "mean", field: "x", as: "x" },
        { op: "mean", field: "y", as: "y" },
        { op: "min", field: "low", as: "low" },
        { op: "max", field: "high", as: "high" },
      ],
      by: ["category", "group"],
    },
  ]);
  const cells = deriveTable(field as unknown as Table, [
    { aggregate: [{ op: "mean", field: "z", as: "z" }], by: ["x", "y"] },
  ]);
  const summaries: { name: string; make: (t: Table) => ChartMark; grid?: true }[] = [
    { name: "histogram", make: (t) => histogram(t, { x: "y", bins: 3 }) },
    { name: "histogram 2d", make: (t) => histogram(t, { x: "x", y: "y", bins: 2 }) as ChartMark },
    { name: "hexbin", make: (t) => hexbin(t, { x: "x", y: "y", bins: 2 }) },
    { name: "boxplot", make: (t) => boxplot(t, { x: "category", y: "y" }) },
    { name: "boxen", make: (t) => boxen(t, { x: "category", y: "y" }) },
    { name: "violin", make: (t) => violin(t, { x: "group", y: "y" }) },
    {
      name: "candlestick",
      make: (t) => candlestick(t, { x: "x", open: "low", high: "high", low: "low", close: "y" }),
    },
    { name: "heatmap", make: (t) => heatmap(t, { x: "x", y: "category", color: "y" }) },
    {
      name: "contour",
      make: (t) => contour(t, { x: "x", y: "y", color: "z", thresholds: [0.5, 2] }),
      grid: true,
    },
  ];
  const highlighted: { name: string; make: () => ChartMark; layout?: true }[] = [
    { name: "bar", make: () => bar(kept, { x: "x", y: "y" }) },
    { name: "point", make: () => point(kept, { x: "x", y: "y" }) },
    { name: "line", make: () => line(kept, { x: "x", y: "y" }) },
    { name: "area", make: () => area(kept, { x: "x", y: "y" }) },
    { name: "rug", make: () => rug(kept, { x: "x" }) },
    { name: "errorbar", make: () => errorbar(kept, { x: "x", y1: "low", y2: "high" }) },
    { name: "pie", make: () => pie(kept, { category: "note", value: "y" }), layout: true },
    { name: "funnel", make: () => funnel(kept, { category: "note", value: "y" }), layout: true },
    { name: "treemap", make: () => treemap(kept, { path: ["note"], value: "y" }), layout: true },
    // Contours draw every row, whatever a selection holds.
    ...summaries
      .filter((c) => !c.grid)
      .map((c) => ({ name: `${c.name} of a filter's rows`, make: () => c.make(kept) })),
  ];

  it.each(summaries)("$name of an aggregate is refused a store of the table it comes from", (c) => {
    const store = selectionStore((c.grid ? field : samples) as unknown as Table);
    expect(() =>
      build({
        marks: [c.make(c.grid ? cells : averaged)],
        rowSelection: rowSelection({ store, channel: "c", lineage }),
      }),
    ).toThrow("which a selection through lineage does not highlight yet");
  });

  it.each(highlighted)("$name highlights the rows behind its items", (c) => {
    const source = samples as unknown as Table;
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "c", lineage });
    const { model } = build({ marks: [c.make()], rowSelection: selection });
    selection.highlight(model);
    const keys = () => model.scene(estimateText).panels[0]!.marks.map((m) => m.key);
    const plain = keys();
    store.set("c", selectRows(new RowSet(source).add(0)));
    const lit = keys();
    expect(lit.join() !== plain.join()).toBe(true);
    if (c.layout) expect(lit.some((key) => key.endsWith("-dimmed"))).toBe(true);
  });
});

describe("capabilities: legend toggle", () => {
  it.each(cartesian.filter((c) => !c.noLegend))("$name hides a series through its legend", (c) => {
    const { model, scene } = build({ marks: [c.make()], legend: true });
    const [entry] = legendOf(scene);
    expect(entry).toBeDefined();
    const before = scene.panels[0]!.marks.reduce((n, m) => n + m.draw.size(m), 0);
    model.hidden.add(entry!.key);
    const next = model.scene(estimateText);
    expect(legendOf(next).find((e) => e.key === entry!.key)!.hidden).toBe(true);
    expect(next.panels[0]!.marks.reduce((n, m) => n + m.draw.size(m), 0)).toBeLessThan(before);
    expect(stopsOf(model, "").some((s) => model.hidden.has(s.key))).toBe(false);
  });

  it.each(cartesian.filter((c) => !c.noLegend))(
    "$name leaves the legend with legend: false",
    (c) => {
      const { scene } = build({ marks: [c.make({ legend: false } as Placement)], legend: true });
      expect(legendOf(scene)).toEqual([]);
      expectGeometry(scene.panels[0]!, c.kind);
    },
  );

  it.each(cartesian.filter((c) => !c.noLegend))(
    "$name keeps external entries when maxShare omits the legend",
    (c) => {
      const model = new ChartModel(
        { marks: [c.make()], legend: { maxShare: 0.001 } },
        undefined,
        staticCompilers(),
      );
      model.setSize(600, 400, 1);
      expect(legendOf(model.scene(estimateText))).toEqual([]);
      expect(model.legendEntries().length).toBeGreaterThan(0);
    },
  );

  // Marks coloring by a number field show their color scale in a colorbar.
  const colored = [
    ...cartesian.filter((c) => c.kind === "raster" || c.kind === "polygons"),
    {
      name: "point colored by a number",
      make: () => point(samples, { x: "x", y: "y", color: "y" }),
      kind: "point",
    } satisfies MarkCase,
  ];
  const guides = guideCompiler(GUIDE_KIT);

  it.each(colored)("$name draws its color scale as a colorbar", (c) => {
    const model = new ChartModel(
      { locale: "en-US", timeZone: "UTC", marks: [c.make()], guides: [colorbar()] },
      undefined,
      [guides],
    );
    model.setSize(600, 400, 1);
    const scene = model.scene(estimateText);
    expect(guidesOf(scene, "colorbar")).toHaveLength(1);
    expect(rampsOf(scene)).toEqual([]);
  });

  it("places a colorbar beside its named panel or the first panel", () => {
    for (const target of [undefined, "b"]) {
      const model = new ChartModel(
        {
          panels: subplot,
          marks: [
            line(samples, { x: "x", y: "y", panel: "a" }),
            heatmap(field, { x: "x", y: "y", color: "z", panel: "b" }),
          ],
          guides: [
            colorbar({
              place: { side: "right", scope: "panel", ...(target && { panel: target }) },
            }),
          ],
        },
        undefined,
        [guides],
      );
      model.setSize(800, 600, 1);
      const scene = model.scene(estimateText);
      const bar = guidesOf(scene, "colorbar")[0]!.items.find((item) => item.type === "ramp")!;
      const { plot } = scene.panels[target ? 1 : 0]!;
      expect(bar.x).toBeGreaterThan(plot.x + plot.width);
      expect(bar.y).toBeGreaterThanOrEqual(plot.y);
      expect(bar.y + bar.height).toBeLessThanOrEqual(plot.y + plot.height);
    }
  });

  it.each(colored.slice(0, 3))("$name leaves its legend with legend: false", (c) => {
    const { scene } = build({ marks: [c.make({ legend: false } as Placement)], legend: true });
    expect(rampsOf(scene)).toEqual([]);
    expect(guidesOf(scene, "key")).toEqual([]);
  });

  it.each(cartesian.filter((c) => c.noLegend))("$name has no series toggle", (c) => {
    const { scene } = build({ marks: [c.make()], legend: true });
    expect(legendOf(scene)).toEqual([]);
    expectGeometry(scene.panels[0]!, c.kind);
    if (c.name === "heatmap") expect(rampsOf(scene)).toHaveLength(1);
  });

  // Gauges, funnels without color, and Sankey diagrams have no legend; a surface's is its color scale.
  const noToggle = new Set(["gauge", "funnel", "sankey", "surface"]);

  it.each(layouts.filter((c) => noToggle.has(typeOf(c))))("$name has no series toggle", (c) => {
    const { scene } = build({ marks: [c.make()], legend: true });
    expect(legendOf(scene)).toEqual([]);
    if (c.name === "surface") expect(rampsOf(scene)).toHaveLength(1);
  });

  it.each(layouts.filter((c) => !noToggle.has(typeOf(c))))(
    "$name offers the documented legend toggle",
    (c) => {
      const { model, scene } = build({ marks: [c.make()], legend: true });
      expect(legendOf(scene).length).toBeGreaterThan(0);
      const entry = legendOf(scene)[0]!;
      const before = itemKeys(model);
      const colors = before.map((key) => model.inspectItem(key)!.points[0]!.color);
      model.hidden.add(entry.key);
      const next = model.scene(estimateText);
      expect(legendOf(next).find((e) => e.key === entry.key)!.hidden).toBe(true);
      if (c.name === "geoshape") {
        // Categorical map regions gray out while their shape remains.
        expect(itemKeys(model)).toEqual(before);
        expect(before.map((key) => model.inspectItem(key)!.points[0]!.color)).not.toEqual(colors);
      } else {
        expect(itemKeys(model).length).toBeLessThan(before.length);
      }
    },
  );

  it.each(paneled.filter((c) => !noToggle.has(typeOf(c))))(
    "$name toggles an item in every facet panel at once",
    (c) => {
      const { model, scene } = build({ marks: [c.make()], facet: facet("group"), legend: true });
      // One legend, its entries each once, for every panel.
      const keys = legendOf(scene).map(({ key }) => key);
      expect(new Set(keys).size).toBe(keys.length);
      const entry = legendOf(scene).at(-1)!;
      const before = ["N", "S"].map((panel) => itemKeys(model, panel));
      const colors = ["N", "S"].map(
        (panel) =>
          model.inspectItem(before[["N", "S"].indexOf(panel)]![0]!, panel)!.points[0]!.color,
      );
      model.hidden.add(entry.key);
      model.scene(estimateText);
      const after = ["N", "S"].map((panel) => itemKeys(model, panel));
      // Categorical map regions gray out while their shape remains.
      if (c.name === "geoshape") expect(after).toEqual(before);
      else expect(after.flat().length).toBeLessThan(before.flat().length);
      for (const keys of after) expect(keys).not.toContain(entry.key);
      // Items keep the colors of their keys, whichever panel draws them.
      expect(colors.every((color) => color.startsWith("#"))).toBe(true);
    },
  );

  it("graph toggles groups and has no toggle without a group field", () => {
    const ungrouped = graph(links, { source: "source", target: "target" });
    const { scene } = build({ marks: [ungrouped], legend: true });
    expect(legendOf(scene)).toEqual([]);
    expectGeometry(scene.panels[0]!, "point");
  });

  it("custom marks without series have no toggle", () => {
    const { scene } = build({
      marks: [
        custom(samples, {
          x: "x",
          y: "y",
          series: false,
          draw({ circle, x, y }) {
            circle(x(1), y(2), 3);
          },
        }),
      ],
      legend: true,
    });
    expect(legendOf(scene)).toEqual([]);
    expectGeometry(scene.panels[0]!, "shapes");
  });
});

describe("capabilities: tooltip and keyboard reading", () => {
  it.each(cartesian.filter((c) => !c.reading))(
    "$name has an inspectable keyboard stop and pointer item",
    (c) => {
      const { model } = build({ marks: [c.make()] });
      const [stop] = stopsOf(model, "");
      expect(stop).toBeDefined();
      const inspection = positionOf(model, stop!.key, 0)!;
      expect(inspection).toBeDefined();
      const [item] = inspection.points;
      expect(item!.text.length).toBeGreaterThan(0);
      expect(model.inspect(item!.px, item!.py)?.points.length).toBeGreaterThan(0);
    },
  );

  it.each(annotations)("$name is read in the summary without individual stops", (c) => {
    const { model } = build({ marks: [c.make()] });
    expect(stopsOf(model, "")).toEqual([]);
    expect(positionOf(model, "missing", 0)).toBeUndefined();
    expect(model.inspect(xScale(model)!.map(1), yScale(model)!.map(2))).toBeUndefined();
    expect(describeChart(model)).toContain(`Contract ${typeOf(c)}`);
  });

  it.each(layouts)("$name exposes an item in keyboard order and inspection", (c) => {
    const { model } = build({ marks: [c.make()] });
    const key = model.stepItem(undefined, 1);
    expect(key).toBeDefined();
    const inspection = model.inspectItem(key!)!;
    expect(inspection).toBeDefined();
    expect(inspection.points[0]!.text.length).toBeGreaterThan(0);
  });

  it.each(paneled)("$name reads each panel's items, the pointer finding its panel's", (c) => {
    const { model } = build({ marks: [c.make()], facet: facet("group") });
    for (const panel of ["N", "S"]) {
      const key = model.stepItem(undefined, 1, panel)!;
      const item = model.inspectItem(key, panel)!;
      expect(item.panel).toBe(panel);
      const { px, py } = item.points[0]!;
      expect(model.inspect(px, py)?.panel).toBe(panel);
      expect(model.layoutSummary(panel)!.length).toBeGreaterThan(0);
    }
  });

  it.each([
    { name: "boxplot", make: boxplot },
    { name: "boxen", make: boxen },
    { name: "violin", make: violin },
  ])("$name skips nonpositive medians on log axes", (c) => {
    const signed = table({
      group: ["negative", "negative", "positive", "positive"],
      value: [-4, -2, 2, 4],
    });
    const { model } = build({
      marks: [c.make(signed, { x: "group", y: "value" })],
      y: { type: "log" },
    });
    const [series] = stopsOf(model, "");
    expect(series).toBeDefined();
    expect(positionOf(model, series!.key, 0)).toBeUndefined();
    expect(positionOf(model, series!.key, 1)!.points[0]!.text).toContain("median 3");
  });

  it("custom shapes without series are summarized but cannot be inspected", () => {
    const { model } = build({
      marks: [
        custom(samples, {
          x: "x",
          y: "y",
          series: false,
          description: "Contract custom shapes",
          draw({ circle, x, y }) {
            circle(x(1), y(2), 3);
          },
        }),
      ],
    });
    expect(stopsOf(model, "")).toEqual([]);
    expect(model.inspect(xScale(model)!.map(1), yScale(model)!.map(2))).toBeUndefined();
    expect(describeChart(model)).toBe("Contract custom shapes");
  });
});

describe("capabilities: tooltip fields", () => {
  const fields = { fields: ["note"] } as const;
  // Marks whose points are rows; those that summarize rows take no fields.
  const rows: { name: string; make: () => ChartMark; items?: true }[] = [
    { name: "line", make: () => line(samples, { x: "x", y: "y", tooltip: fields }) },
    { name: "area", make: () => area(samples, { x: "x", y: "y", tooltip: fields }) },
    { name: "bar", make: () => bar(samples, { x: "x", y: "y", tooltip: fields }) },
    { name: "point", make: () => point(samples, { x: "x", y: "y", tooltip: fields }) },
    { name: "rug", make: () => rug(samples, { x: "x", tooltip: fields }) },
    {
      name: "errorbar",
      make: () => errorbar(samples, { x: "x", y1: "low", y2: "high", tooltip: fields }),
    },
    {
      name: "candlestick",
      make: () =>
        candlestick(samples, {
          x: "x",
          open: "low",
          high: "high",
          low: "low",
          close: "y",
          tooltip: fields,
        }),
    },
    { name: "waterfall", make: () => waterfall(samples, { x: "x", y: "y", tooltip: fields }) },
    {
      name: "heatmap",
      make: () => heatmap(samples, { x: "x", y: "category", color: "y", tooltip: fields }),
    },
    {
      name: "custom",
      make: () => custom(samples, { x: "x", y: "y", tooltip: fields, draw() {} }),
    },
    {
      name: "segment",
      make: () => segment(samples, { x: "x", y: ["low", "high"], tooltip: fields }),
    },
    {
      name: "geoshape",
      make: () => geoshape(world, { tooltip: { fields: ["group"] } }),
      items: true,
    },
    {
      name: "geopoint",
      make: () => geopoint(samples, { longitude: "x", latitude: "y", tooltip: fields }),
      items: true,
    },
    {
      name: "point3d",
      make: () => point3d(spatial, { x: "x", y: "y", z: "z", tooltip: { fields: ["group"] } }),
      items: true,
    },
    {
      name: "line3d",
      make: () => line3d(spatial, { x: "x", y: "y", z: "z", tooltip: { fields: ["group"] } }),
      items: true,
    },
    {
      name: "radar",
      make: () =>
        radar(samples, { category: "category", value: "y", tooltip: { fields: ["group"] } }),
      items: true,
    },
    {
      name: "gauge",
      make: () => gauge(samples, { value: "y", tooltip: { fields: ["group"] } }),
      items: true,
    },
  ];

  it.each(rows)("$name shows fields of the row its point is", (c) => {
    const model = new ChartModel({ locale: "en-US", timeZone: "UTC", marks: [c.make()] });
    // As a chart does once it has loaded what reads them.
    model.writers = tooltipWriters;
    model.setSize(600, 400, 1);
    model.scene(estimateText);
    const point = c.items
      ? model.inspectItem(model.stepItem(undefined, 1)!)!.points[0]!
      : positionOf(model, stopsOf(model, "")[0]!.key, 0)!.points[0]!;
    const [field] = point.fields!;
    expect(field!.text.length).toBeGreaterThan(0);
    expect(field!.field).toBe(c.items && c.name !== "geopoint" ? "group" : "note");
  });

  // Items summing rows, which show fields where they are one row.
  const flows = table({ from: ["a", "b"], to: ["b", "c"], n: [2, 3], note: ["ab", "bc"] });
  const tip = { fields: ["note"] } as const;
  const sums = [
    { name: "pie", make: () => pie(flows, { category: "from", value: "n", tooltip: tip }) },
    { name: "funnel", make: () => funnel(flows, { category: "from", value: "n", tooltip: tip }) },
    { name: "treemap", make: () => treemap(flows, { path: ["from"], value: "n", tooltip: tip }) },
    {
      name: "sunburst",
      make: () => sunburst(flows, { path: ["from"], value: "n", tooltip: tip }),
    },
    {
      name: "sankey",
      make: () => sankey(flows, { source: "from", target: "to", value: "n", tooltip: tip }),
    },
  ];
  it.each(sums)("$name shows fields of an item that is one row", (c) => {
    const model = new ChartModel({ locale: "en-US", timeZone: "UTC", marks: [c.make()] });
    model.writers = tooltipWriters;
    model.setSize(600, 400, 1);
    model.scene(estimateText);
    // Every item here but a Sankey node is one row.
    const result = model.items!.result()!;
    const shown: string[] = [];
    for (let i = 0; i < result.count; i++) {
      const texts = model.inspectItem(result.item(i).key)!.points[0]!.fields?.map((f) => f.text);
      if (texts) shown.push(...texts);
    }
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((text) => text === "ab" || text === "bc")).toBe(true);
  });
});

describe("capabilities: value animation preconditions", () => {
  // Pure snapshots/plans, as in test/dom/value-transition.test.ts; no frame
  // scheduler, timers, reduced-motion media queries, or browser gestures.
  const builders = {
    planAxis,
    axisGuide,
    Polyline,
    monotonePolyline,
    measure: estimateText,
    shapeOf,
    scaleIn,
    primaryOf,
  };
  it.each(all.filter((c) => !c.still))(
    "$name provides only its documented movable geometry",
    (c) => {
      const { scene, model } = build({ marks: [c.make()], animation: { values: true } });
      expectGeometry(scene.panels[0]!, c.kind);
      expect(snapshot(scene, model.panels(), 0) !== undefined).toBe(c.animates === true);
    },
  );

  it.each(all.filter((c) => c.still))("$name refuses animation.values as it draws", (c) => {
    const subject = `${typeOf(c)} does`;
    let error: unknown;
    try {
      build({ marks: [c.make()], animation: { values: true } });
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(ChartError);
    expect(error).toMatchObject({
      code: "unsupported",
      path: "animation.values",
      phase: "validate",
      message: `animation.values: ${subject} not move to new values; leave values out, and new values show at once`,
    });
    // In a subplot too.
    expect(() =>
      build({ marks: [c.make({ panel: "a" })], panels: subplot, animation: { values: true } }),
    ).toThrow(`animation.values: ${subject}`);
    // Without values, it draws, its changed values showing at once.
    expectGeometry(
      build({ marks: [c.make()], animation: { duration: 200 } }).scene.panels[0]!,
      c.kind,
    );
  });

  const traces = [
    { name: "line", make: line },
    { name: "area", make: area },
  ];
  it.each(traces)("$name animates retained rows and refuses changed x positions", (c) => {
    const values = table({ x: [0, 1, 2], y: [2, 3, 4] });
    const { model, scene } = build({
      marks: [c.make(values, { x: "x", y: "y" })],
      x: { domain: [0, 3] },
      y: { domain: [0, 10] },
      animation: { values: true },
    });
    const shown = snapshot(scene, model.panels(), 0)!;
    values.setColumn("y", [4, 5, 6]);
    expect(
      plan(shown, model.scene(estimateText), model.panels(), 200, builders, sidesOf(model.config)),
    ).toBeDefined();
    values.setColumn("x", [0, 1.5, 2]);
    expect(
      plan(shown, model.scene(estimateText), model.panels(), 200, builders, sidesOf(model.config)),
    ).toBeUndefined();
  });

  const bars = (scene: { panels: readonly Panel[] }) =>
    scene.panels[0]!.marks.filter((mark): mark is RectGeometry => mark.kind === "rect");
  it("bars animate plain, stacked, and labeled values, and bars on log axes in order", () => {
    for (const options of [{}, { stack: true }, { labels: true }]) {
      const { model, scene } = build({
        marks: [bar(samples, { x: "category", y: "y", series: "group", ...options })],
        animation: { values: true },
      });
      expect(snapshot(scene, model.panels(), 0)).toBeDefined();
      expect(bars(scene).every((mark) => mark.bars !== undefined)).toBe(true);
    }
    const { model, scene } = build({
      marks: [bar(samples, { x: "category", y: "y" })],
      y: { type: "log" },
      animation: { values: true },
    });
    expectGeometry(scene.panels[0]!, "rect");
    expect(bars(scene).map((mark) => mark.bars)).toEqual([undefined]);
    expect(
      snapshot(scene, model.panels(), 0)?.panels[0]?.items.get(bars(scene)[0]!.key)?.kind,
    ).toBe("list");
  });

  it.each(["input", "value"] as const)(
    "pie slices sorted by %s animate only if retained slices keep their order",
    (sort) => {
      const values = table({ category: ["a", "b"], value: [3, 1] });
      const { model, scene } = build({
        marks: [pie(values, { category: "category", value: "value", labels: false, sort })],
        animation: { values: true },
      });
      const shown = snapshot(scene, model.panels(), 0)!;
      expect(shown.panels[0]!.pie).toBeDefined();
      values.setColumn("value", [1, 3]);
      const tween = plan(
        shown,
        model.scene(estimateText),
        model.panels(),
        200,
        builders,
        sidesOf(model.config),
      );
      expect(tween?.panels[0]?.pie !== undefined).toBe(sort === "input");
    },
  );

  it.each([false, true])("points across reset require an explicit key (keyed: %s)", (keyed) => {
    const values = table({ x: [0, 1], y: [2, 3], id: ["a", "b"] });
    const { model, scene } = build({
      marks: [point(values, { x: "x", y: "y", ...(keyed ? { itemKey: "id" as const } : {}) })],
      x: { domain: [0, 2] },
      y: { domain: [0, 10] },
      animation: { values: true },
    });
    const shown = snapshot(scene, model.panels(), 0)!;
    values.reset({ x: [0, 1], y: [4, 5], id: ["a", "b"] });
    const tween = plan(
      shown,
      model.scene(estimateText),
      model.panels(),
      200,
      builders,
      sidesOf(model.config),
    );
    expect((tween?.panels[0]?.points.length ?? 0) > 0).toBe(keyed);
  });

  it.each(cartesian.filter((c) => c.animates))(
    "$name provides an animation snapshot of every facet panel",
    (c) => {
      const { scene, model } = build(facetConfig(c, { animation: { values: true } }));
      expect(scene.panels).toHaveLength(2);
      expect(snapshot(scene, model.panels(), 0)?.panels.map(({ key }) => key)).toEqual(["N", "S"]);
    },
  );

  it.each(layouts.filter((c) => c.animates))(
    "$name moves to new values in facet panels and subplots",
    (c) => {
      for (const layout of [{ facet: facet("group") }, { panels: subplot }]) {
        const data = table({
          category: ["a", "b", "a", "b"],
          y: [3, 1, 2, 4],
          group: ["N", "N", "S", "S"],
        });
        const mark =
          c.name === "pie"
            ? pie(data, {
                category: "category",
                value: "y",
                labels: false,
                sort: "input",
                ...("panels" in layout && { panel: "a" }),
              })
            : gauge(data, { value: "y", ...("panels" in layout && { panel: "a" }) });
        const { scene, model } = build({ marks: [mark], animation: { values: true }, ...layout });
        const shown = snapshot(scene, model.panels(), 0)!;
        data.set("y", 1, 5);
        data.set("y", 3, 6);
        const tween = plan(shown, model.scene(estimateText), model.panels(), 200, builders);
        const moving = tween?.panels.filter((panel) => panel.pie ?? panel.dial);
        expect(moving?.length, JSON.stringify(Object.keys(layout))).toBeGreaterThan(0);
      }
    },
  );
});

// Dendrograms band their leaves, with heights on the other axis. Their
// facet repetition requires a categorical companion to supply facet values.
describe("capabilities: dendrogram", () => {
  const tree = table({ first: [0, 2], second: [1, 3], height: [1, 2] });
  const make = (p: Placement = {}) =>
    dendrogram(tree, {
      first: "first",
      second: "second",
      height: "height",
      leaves: ["a", "b", "c"],
      label: "Contract dendrogram",
      ...p,
    });
  it("repeats in facets, resolves panel categories, and draws named subplots", () => {
    expect(() => build({ marks: [make()], facet: facet("group") })).toThrow('facet: "repeat"');
    const faceted = build({
      marks: [
        heatmap(samples, { x: "category", y: "group", color: "y" }),
        make({ facet: "repeat" }),
      ],
      facet: facet("group"),
      y: { scope: "panel" },
      x: { scope: "panel" },
    });
    for (const panel of faceted.scene.panels) expectGeometry(panel, "segments");
    const subplots = build({
      marks: [make({ panel: "a" })],
      panels: subplot,
      y: { scope: "panel" },
      x: { scope: "panel" },
    });
    expectGeometry(subplots.scene.panels[0]!, "segments");
    expect(subplots.scene.panels[1]!.marks).toEqual([]);
  });
  it("moves heights with zoom, accepts range selections, and has summary-only reading", () => {
    const { model, scene } = build({
      marks: [make()],
      legend: true,
      interaction: { zoom: "xy", brush: "x", sync: "dendrogram-contract" },
    });
    const geometry = scene.panels[0]!.marks[0] as SegmentGeometry;
    // The root's link, at height 2, is at the top of the axis' domain.
    expect(geometry.coords[15]).toBeCloseTo(model.panels()[0]!.y.map(2), 3);
    expect(() => setViewport(model, [10, 20])).toThrow("shows categories");
    setViewport(model, { y: [0, 1] });
    const next = model.scene(estimateText).panels[0]!.marks[0] as typeof geometry;
    expect(next.coords[15]).toBeCloseTo(model.panels()[0]!.y.map(2), 3);
    expect(next.coords[15]).toBeLessThan(scene.panels[0]!.plot.y);
    expect(legendOf(scene)).toEqual([]);
    expect(stopsOf(model, "")).toEqual([]);
    expect(model.inspect(100, 100)).toBeUndefined();
    expect(describeChart(model)).toContain(
      "Contract dendrogram: 3 leaves, 2 merges. Merge heights 1 to 2.",
    );
    expect(() => build({ marks: [make()], animation: { values: true } })).toThrow(
      "animation.values: dendrogram does not move to new values; leave values out, and new values show at once",
    );
  });
  it("syncs on panel categories resolved apart", () => {
    const { scene } = build({
      marks: [make({ panel: "a" })],
      panels: subplot,
      x: { scope: "panel" },
      interaction: { sync: "dendrogram-contract" },
    });
    expectGeometry(scene.panels[0]!, "segments");
  });
});

/** Every built-in mark, as exports take them: the cases above, and a dendrogram. */
/** Marks whose items native titles go on. */
const TITLED = new Set([
  "bar",
  "point",
  "line",
  "area",
  "heatmap",
  "pie",
  "funnel",
  "waterfall",
  "candlestick",
  "errorbar",
  "rug",
  "segment",
  "histogram",
  "boxplot",
  "boxen",
  "violin",
  "hexbin",
  "contour",
  "treemap",
  "sunburst",
  "sankey",
  "graph",
  "gauge",
  "radar",
  "geopoint",
  "geoshape",
]);

const exported: Pick<MarkCase, "name" | "make">[] = [
  ...cartesian,
  ...layouts,
  {
    name: "dendrogram",
    make: () =>
      dendrogram(table({ first: [0, 2], second: [1, 3], height: [1, 2] }), {
        first: "first",
        second: "second",
        height: "height",
        leaves: ["a", "b", "c"],
      }),
  },
];

it("capabilities: every built-in mark exports as a PDF document page", () => {
  const bytes = renderToPDF(
    exported.map(({ make }) => ({ width: 600, height: 400, marks: [make()] })),
  );
  const pdf = new TextDecoder("latin1").decode(bytes);
  expect(pdf).toContain(`/Count ${exported.length}`);
  expect(pdf.match(/\/S \/Figure\b/g)).toHaveLength(exported.length);
});

it("capabilities: every built-in mark exports as static SVG at a document's size", () => {
  for (const { name, make } of exported) {
    const options = { width: 600, height: 400, marks: [make()], description: "A\0B" };
    // Laid out at 576 by 384 CSS pixels, placed at 6 by 4 inches.
    const svg = renderToSVG(options, { size: [6, 4], unit: "in" });
    expect(svg, name).toMatch(/^<svg [^>]*width="6in" height="4in" viewBox="0 0 576 384"/);
    expect(svg, name).toMatch(/<desc [^>]*>AB/);
    // What the mark's geometry draws at that layout is in it.
    const { scene } = drawStatic(options, 576, 384, undefined);
    const context = {
      theme: scene.theme,
      encodeRaster: (r: RasterGeometry) => pngDataUrl(r.columns, r.rows, r.pixels),
    };
    const drawn = (scene.painted ?? scene.panels)
      .flatMap((panel) => panel.marks.map((m) => m.draw.svg(m, context)))
      .filter((markup) => markup !== "");
    expect(drawn.length, name).toBeGreaterThan(0);
    for (const markup of drawn) expect(svg.includes(markup), name).toBe(true);
    // Native titles go on the items of marks a tooltip reads, and of
    // statistical and layout marks; annotations and dendrograms need none;
    // 3D marks and custom marks are refused.
    const titled = () => renderToSVG(options, { tooltip: "title" });
    const { type } = make().spec;
    if (TITLED.has(type)) {
      expect(titled(), name).toContain("<title>");
    } else if (["rule", "region", "text", "dendrogram"].includes(type)) {
      expect(titled(), name).not.toContain("<title>");
    } else {
      expect(titled, name).toThrow(
        '"title" goes on bars, points, lines, areas, heatmaps, pies, funnels, waterfalls, candlesticks, error bars, rugs, segments, histograms, box plots, boxen plots, violins, hexbins, contours, treemaps, sunbursts, Sankey diagrams, networks, gauges, radars, map points, and map shapes, and marks[0] (',
      );
    }
  }
});

describe("capabilities: color identity", () => {
  const rows = table({ x: [0, 1, 0, 1], y: [1, 2, 3, 4], site: ["a", "a", "b", "b"] });

  it("splits lines, areas, and bars into series by a category color", () => {
    for (const make of [line, area, bar] as const) {
      const { model } = build({ marks: [make(rows, { x: "x", y: "y", color: "site" })] });
      expect(model.series().map((s) => s.label)).toEqual(["a", "b"]);
    }
  });

  it("lists a value once, in one color, and hides it in every mark", () => {
    const marks = [
      line(rows, { x: "x", y: "y", color: "site" }),
      area(rows, { x: "x", y: "y", series: "site" }),
      bar(rows, { x: "x", y: "y", series: "site" }),
    ];
    const { model, scene } = build({ marks, legend: true });
    const entries = legendOf(scene);
    expect(entries.map((e) => e.label)).toEqual(["a", "b"]);
    const colors = (label: string) =>
      new Set(model.series().flatMap((s) => (s.label === label ? [s.color] : [])));
    expect(colors("a").size).toBe(1);
    expect(colors("a")).not.toEqual(colors("b"));
    model.hidden.add(entries[0]!.key);
    model.scene(estimateText);
    expect(
      model
        .series()
        .filter((s) => model.hidden.has(s.key))
        .map((s) => s.label),
    ).toEqual(["a", "a", "a"]);
  });
});

describe("capabilities: color identity in every family", () => {
  const square = (x: number) => [
    [x, 0],
    [x + 1, 0],
    [x + 1, 1],
    [x, 1],
    [x, 0],
  ];
  const rows = () =>
    table({
      t: [0, 1, 0, 1],
      v: [1, 2, 3, 4],
      day: ["a", "b", "a", "b"],
      region: ["eu", "eu", "us", "us"],
      city: ["p", "q", "r", "s"],
      lon: [0, 10, 20, 30],
      lat: [0, 10, 20, 30],
    });
  // Each family's mark colored by `region` of a table of its own.
  const families: [string, (data: ReturnType<typeof rows>) => ChartMark][] = [
    ["point", (d) => point(d, { x: "t", y: "v", color: "region", panel: "other" })],
    ["area", (d) => area(d, { x: "t", y: "v", color: "region", panel: "other" })],
    ["bar", (d) => bar(d, { x: "day", y: "v", color: "region", panel: "other" })],
    ["histogram", (d) => histogram(d, { x: "v", color: "region", panel: "other" })],
    ["boxplot", (d) => boxplot(d, { x: "day", y: "v", color: "region", panel: "other" })],
    ["boxen", (d) => boxen(d, { x: "day", y: "v", color: "region", panel: "other" })],
    ["violin", (d) => violin(d, { x: "day", y: "v", color: "region", panel: "other" })],
    [
      "errorbar",
      (d) => errorbar(d, { x: "day", y1: "v", y2: "v", color: "region", panel: "other" }),
    ],
    ["rug", (d) => rug(d, { x: "v", color: "region", panel: "other" })],
    ["segment", (d) => segment(d, { x: "day", y: ["v", "v"], color: "region", panel: "other" })],
    ["pie", (d) => pie(d, { category: "region", value: "v", panel: "other" })],
    [
      "funnel",
      (d) => funnel(d, { category: "region", value: "v", color: "region", panel: "other" }),
    ],
    ["radar", (d) => radar(d, { category: "city", value: "v", series: "region", panel: "other" })],
    ["treemap", (d) => treemap(d, { path: ["region", "city"], value: "v", panel: "other" })],
    ["sunburst", (d) => sunburst(d, { path: ["region", "city"], value: "v", panel: "other" })],
    [
      "geopoint",
      (d) => geopoint(d, { longitude: "lon", latitude: "lat", color: "region", panel: "other" }),
    ],
    [
      "graph",
      (d) =>
        graph(table({ source: ["p", "q"], target: ["r", "s"] }), {
          source: "source",
          target: "target",
          nodes: d,
          node: "city",
          color: "region",
          panel: "other",
        }),
    ],
    ["point3d", (d) => point3d(d, { x: "t", y: "v", z: "lat", color: "region", panel: "other" })],
    ["line3d", (d) => line3d(d, { x: "t", y: "v", z: "lat", series: "region", panel: "other" })],
  ];

  it("geoshape regions of a category color share them with a line of the map's table", () => {
    const map = fromGeoJSON({
      type: "FeatureCollection",
      features: ["eu", "us"].map((region, i) => ({
        type: "Feature" as const,
        properties: { region, t: i, v: i },
        geometry: { type: "Polygon" as const, coordinates: [square(i * 2)] },
      })),
    });
    const model = new ChartModel(
      {
        legend: true,
        panels: panels([{ id: "line" }, { id: "map" }]),
        marks: [
          line(map, { x: "t", y: "v", color: "region", panel: "line" }),
          geoshape(map, { color: "region", panel: "map" }),
        ],
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(800, 400, 1);
    model.scene(estimateText);
    expect(model.legendEntries().map(({ label }) => label)).toEqual(["eu", "us"]);
  });

  it("pies follow a declared color scale, as every mark does", () => {
    const data = rows();
    const model = new ChartModel(
      {
        legend: true,
        scales: { color: { type: "ordinal", map: { eu: "#0000ff" } } },
        panels: panels([{ id: "line" }, { id: "pie" }]),
        marks: [
          line(data, { x: "t", y: "v", color: "region", panel: "line" }),
          pie(data, { category: "region", value: "v", panel: "pie" }),
        ],
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(800, 400, 1);
    model.scene(estimateText);
    expect(model.legendEntries().map(({ label, color }) => [label, color])).toEqual([
      ["eu", "#0000ff"],
      ["us", LIGHT.palette[1]],
    ]);
  });

  it.each([
    ["funnel", { type: "funnel", category: "day" }, 'by its category, "day"; give color: "day"'],
    ["gauge", { type: "gauge", value: "v" }, "chooses its colors itself"],
    ["sankey", { type: "sankey", source: "day", target: "region" }, "chooses its colors itself"],
    [
      "candlestick",
      { type: "candlestick", x: "t", open: "v", high: "v", low: "v", close: "v" },
      "chooses its colors itself",
    ],
    ["2D histogram", { type: "histogram", x: "t", y: "v" }, "a 2D histogram of both takes none"],
  ])("%s refuses a color, naming what to give instead", (_, mark, fix) => {
    const spec = {
      data: { data: { columns: { t: [0, 1], v: [1, 2], day: ["a", "b"], region: ["eu", "us"] } } },
      marks: [{ ...mark, color: "region" }],
    };
    expect(() => loadSpec(spec as never)).toThrow(fix);
  });

  it("refuses, made from mark functions without types, colors marks do not take", () => {
    const data = rows();
    expect(() => funnel(data, { category: "day", color: "region" } as never)).toThrow(
      'funnel color: colors each stage by its category, "day"',
    );
    // A string neither a field nor a color, in static output as in the
    // browser: refused as the mark is made, as static output tells colors.
    const model = () =>
      new ChartModel(
        { marks: [histogram(data, { x: "v", color: "stie" as never })] },
        undefined,
        staticCompilers(),
      );
    expect(model).toThrow('histogram color: "stie" is neither a field nor a color');
  });

  it.each(families)(
    "%s gives a value one color and legend entry with a line of the table",
    (_, make) => {
      const data = rows();
      const banded = ["bar", "boxplot", "boxen", "violin", "errorbar"].includes(_);
      const model = new ChartModel(
        {
          locale: "en-US",
          timeZone: "UTC",
          legend: true,
          panels: panels([{ id: "line" }, { id: "other" }]),
          marks: [
            line(data, { x: banded ? "day" : "t", y: "v", color: "region", panel: "line" }),
            make(data),
          ],
        },
        undefined,
        staticCompilers(),
      );
      model.setSize(800, 400, 1);
      model.scene(estimateText);
      const entries = model.legendEntries();
      expect(entries.map(({ label }) => label)).toEqual(["eu", "us"]);
      const lines = model.series().filter((s) => s.key.startsWith("[0,"));
      expect(entries.map(({ color }) => color)).toEqual(lines.map((s) => s.color));
    },
  );
});

describe("category-colored bars", () => {
  it.each([false, true])(
    "use full bands with labels and category legends (horizontal: %s)",
    (horizontal) => {
      const data = table({ category: ["A", "B", "C"], value: [10, 20, 30] });
      const mark = bar(data, {
        ...(horizontal ? { x: "value", y: "category" } : { x: "category", y: "value" }),
        series: "category",
        labels: true,
      });
      const { model, scene } = build({ marks: [mark] });
      const band = (horizontal ? yScale(model) : xScale(model))!;
      const panel = scene.panels[0]!;
      const rects = panel.marks.filter((g): g is RectGeometry => g.kind === "rect");
      const labels = panel.marks.filter((g): g is TextGeometry => g.kind === "text");
      expect(rects).toHaveLength(3);
      expect(labels.flatMap((g) => g.labels)).toEqual(["10", "20", "30"]);
      expect(new Set(rects.map((g) => g.fill)).size).toBe(3);
      rects.forEach((g, i) => {
        const offset = horizontal ? 1 : 0;
        expect(g.rects[offset + 2]).toBeCloseTo(band.bandwidth!, 3);
        expect(g.rects[offset]! + g.rects[offset + 2]! / 2).toBeCloseTo(band.map(i), 3);
        const s = model.series()[i]!;
        expect(positionOf(model, s.key, 0)!.points[0]!.label).toBe(s.label);
      });
      expect(legendOf(scene).map((entry) => entry.label)).toEqual(["A", "B", "C"]);
      expect(legendOf(scene).map((entry) => ("color" in entry ? entry.color : undefined))).toEqual(
        rects.map((g) => g.fill),
      );
      model.hidden.add(model.series()[1]!.key);
      const remaining = model
        .scene(estimateText)
        .panels[0]!.marks.filter((g): g is RectGeometry => g.kind === "rect");
      expect(remaining).toHaveLength(2);
      for (const g of remaining)
        expect(g.rects[horizontal ? 3 : 2]).toBeCloseTo(band.bandwidth!, 3);
    },
  );
});

it("capabilities: marks on the chart's scales paint at their zIndex", () => {
  const rows = table({ x: [0, 1, 2], y: [1, 3, 2], lo: [0, 2, 1], hi: [2, 4, 3] });
  const lifted: ChartMark[] = [
    bar(rows, { x: "x", y: "y", zIndex: 1 }),
    point(rows, { x: "x", y: "y", zIndex: 1 }),
    area(rows, { x: "x", y: "y", zIndex: 1 }),
    errorbar(rows, { x: "x", y1: "lo", y2: "hi", zIndex: 1 }),
    histogram(rows, { x: "y", zIndex: 1 }),
    rule({ y: 2, zIndex: 1 }),
    region({ y1: 1, y2: 2, zIndex: 1 }),
    text({ x: 1, y: 2, label: "note", zIndex: 1 }),
  ];
  for (const mark of lifted) {
    // Declared first, it paints after the line declared after it (with the
    // guide compiler, which charts giving zIndex values load).
    const model = new ChartModel(
      { locale: "en-US", marks: [mark, line(rows, { x: "x", y: "y" })] },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 400, 1);
    const scene = model.scene(estimateText);
    const panel = scene.panels[0]!;
    const order = panel.paint!.map((i) => i - panel.grids.length).filter((i) => i >= 0);
    const lineAt = panel.marks.findIndex((g) => g.kind === "line");
    expect(order.indexOf(lineAt), mark.spec.type).toBeLessThan(order.length - 1);
    expect(order.at(-1), mark.spec.type).not.toBe(lineAt);
  }
  // 3D marks take no zIndex (their factories have none; specs are refused,
  // as fixture case mark.z-index.depth says): a 3D box draws by depth.
});

it("capabilities: marks of rows take coordinates for their places, others field names", () => {
  const rows = table({ x: [0, 1], y: [1, 3], s: [0.2, 0.8], lo: [0, 2], hi: [2, 4] });
  const lane = { fraction: { field: "s" } } as const;
  for (const mark of [
    line(rows, { x: "x", y: lane }),
    area(rows, { x: "x", y: lane }),
    bar(rows, { x: "x", y: { field: "y", offset: 4 } }),
    point(rows, { x: { px: { field: "x" } }, y: lane }),
    errorbar(rows, { x: { field: "x", offset: 2 }, y1: "lo", y2: "hi" }),
  ])
    expect((mark as unknown as Mark).bound, mark.spec.type).toBeDefined();
  expect(() => histogram(rows, { x: lane } as never)).toThrow();
});

it("capabilities: line styles reach line and rule geometry as width-scaled dashes", () => {
  const { scene } = build({
    marks: [
      line(samples, { x: "x", y: "y", dash: "--", strokeWidth: 2 }),
      rule({ y: 4, dash: "-.", strokeWidth: 2 }),
    ],
  });
  const [trace, guide] = scene.panels[0]!.marks;
  expect(trace).toMatchObject({ dash: [7.4, 3.2] });
  expect(guide).toMatchObject({ dash: [12.8, 3.2, 2, 3.2] });
});

describe("capabilities: encodings", () => {
  const sites = table({ x: [0, 1, 0, 1], y: [1, 2, 3, 4], site: ["a", "a", "b", "b"] });
  const featured = (config: ChartConfig) => {
    const model = new ChartModel(
      { locale: "en-US", timeZone: "UTC", ...config },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 400, 1);
    return model.scene(estimateText);
  };

  it("lines, areas, and bars take channels and scales of categories", () => {
    const scales = { color: { type: "ordinal" as const, map: { b: "#00ab41" } } };
    const scene = featured({
      scales,
      marks: [
        line(sites, { x: "x", y: "y", series: "site", color: "site" }),
        area(sites, { x: "x", y: "y", series: "site", color: "site" }),
        bar(sites, { x: "x", y: "y", color: "site" }),
      ],
    });
    const paints = scene.panels[0]!.marks.map((g) => {
      const { stroke, fill } = g as { stroke?: string; fill?: string };
      return g.kind === "line" ? stroke : fill;
    });
    expect(paints.filter((paint) => paint === "#00ab41")).toHaveLength(3);
  });

  it("lines, areas, bars, points, and regions take channels tried in order; heatmaps none", () => {
    const red = "#c62828";
    // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
    const top = { condition: { when: { top: 1, field: "y" as const }, then: red } };
    const color = [top, { value: "#999999" }];
    const scene = featured({
      marks: [
        line(sites, { x: "x", y: "y", series: "site", encode: { color } }),
        area(sites, { x: "x", y: "y", series: "site", encode: { color } }),
        bar(sites, { x: "x", y: "y", encode: { color } }),
        point(sites, { x: "x", y: "y", color }),
        region(sites, { x1: "x", x2: "y", encode: { fill: color } }),
      ],
    });
    const kinds = scene.panels[0]!.marks.flatMap((g) => {
      const { stroke, fill, colors } = g as {
        stroke?: string;
        fill?: string;
        colors?: { palette: readonly string[] };
      };
      return [stroke, fill, ...(colors?.palette ?? [])].includes(red) ? [g.kind] : [];
    });
    expect(new Set(kinds)).toEqual(new Set(["line", "area", "rect", "point"]));
    const heat = { type: "heatmap", x: "x", y: "y", color: "y", encode: { color: { value: red } } };
    expect(() => validateSpec({ marks: [heat as never] })).toThrow(
      /a heatmap takes color as a field/,
    );
  });

  // Points' channels are bound from round 2's stream C on (test/model/contracts.test.ts).
  it("annotations take no encode in specs; points take one", () => {
    const rule = { type: "rule", y: 1, encode: { stroke: { value: "#000000" } } };
    expect(() => validateSpec({ marks: [rule as never] })).toThrow(/encode/);
    const point = { type: "point", x: "x", y: "y", encode: { color: { value: "#000000" } } };
    expect(() => validateSpec({ marks: [point as never] })).not.toThrow();
  });
});

describe("capabilities: web payloads", () => {
  // Page fragments (herceg/web) carry any spec: a payload is its envelope.
  it("carry charts of every family, facets and subplots included", async () => {
    const data = {
      d: { columns: { x: [0, 1, 2], y: [1, 3, 2], z: [2, 1, 0], g: ["a", "b", "a"] } },
    };
    const links = { l: { columns: { s: ["a", "a", "b"], t: ["b", "c", "c"], v: [1, 2, 3] } } };
    const specs: ChartSpec[] = [
      { data, facet: { field: "g" }, marks: [{ type: "line", data: "d", x: "x", y: "y" }] },
      {
        data,
        panels: [{ id: "share" }, { id: "trend" }],
        marks: [
          { type: "pie", data: "d", category: "g", value: "y", panel: "share" },
          { type: "bar", data: "d", x: "g", y: "y", panel: "trend" },
        ],
      },
      { data: links, marks: [{ type: "graph", data: "l", source: "s", target: "t" }] },
      { data, marks: [{ type: "treemap", data: "d", path: ["g"], value: "y" }] },
      { data: links, marks: [{ type: "sankey", data: "l", source: "s", target: "t", value: "v" }] },
      { data, marks: [{ type: "point3d", data: "d", x: "x", y: "y", z: "z" }] },
    ];
    for (const spec of specs) {
      const options = await loadPayload(encodePayload(spec));
      expect(options.marks).toHaveLength(spec.marks.length);
    }
  });
});

describe("capabilities: dragging", () => {
  it("drags rules at a number or a time, and refuses rules of rows and of shares", () => {
    expect(rule({ y: 25, drag: true }).spec).toMatchObject({ drag: true });
    expect(rule({ x: Date.UTC(2026, 0, 1), drag: true }).spec).toMatchObject({ drag: true });
    expect(() => rule(table({ y: [1, 2] }), { y: "y", drag: true } as never)).toThrow(
      /rules over a table move with their rows/,
    );
    expect(() => rule({ y: { fraction: 0.5 }, drag: true })).toThrow(
      /a dragged rule stands at a number or a date/,
    );
  });
});

describe("capabilities: color ramps", () => {
  const regions = fromGeoJSON({
    type: "FeatureCollection",
    features: [0, 20].map((x, i) => ({
      type: "Feature" as const,
      properties: { v: [0, 10][i] },
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          [
            [x, 0],
            [x + 10, 0],
            [x + 10, 10],
            [x, 10],
            [x, 0],
          ],
        ],
      },
    })),
  });
  const log = { colorType: "log" } as const;
  it.each([
    ["heatmap", () => heatmap(samples, { x: "category", y: "group", color: "low", ...log })],
    ["2D histogram", () => histogram(samples, { x: "x", y: "y", ...log })],
    ["hexbin", () => hexbin(samples, { x: "x", y: "y", ...log })],
    ["point", () => point(samples, { x: "x", y: "y", color: "low", ...log })],
    ["geoshape", () => geoshape(regions, { color: "v", ...log })],
    ["geopoint", () => geopoint(samples, { longitude: "x", latitude: "y", color: "y", ...log })],
    ["point3d", () => point3d(spatial, { x: "x", y: "y", z: "z", color: "z", ...log })],
    ["surface", () => surface(grid, { x: "x", y: "y", z: "z", ...log })],
  ])("%s takes a log ramp, spanning its values above zero", (_, make) => {
    const model = new ChartModel(
      { locale: "en-US", timeZone: "UTC", marks: [make()] },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 400, 1);
    const scene = model.scene(estimateText);
    const ramp = guidesOf(scene, "ramp")[0];
    expect(Number(ramp?.low.text)).toBeGreaterThan(0);
  });

  it("contour levels a log ramp places lie above zero", () => {
    const { scene } = build({ marks: [contour(field, { x: "x", y: "y", color: "z", ...log })] });
    const key = guidesOf(scene, "key")[0]!;
    const levels = key.items.flatMap((item) => (item.type === "text" ? [Number(item.text)] : []));
    expect(levels.filter(Number.isFinite).every((level) => level > 0)).toBe(true);
  });

  it("refuses a log ramp on a histogram's bars, which color by series", () => {
    const spec = {
      data: { d: { columns: { x: [1, 2, 3] } } },
      marks: [{ type: "histogram", data: "d", x: "x", colorType: "log" }],
    };
    expect(() => loadSpec(spec as never)).toThrow(
      "histogram colorType: colors the cells of 2D histograms of x and y; bars take fill",
    );
  });
});

describe("capabilities: what marks leave out", () => {
  // Marks that count nothing they leave out say so; the others count.
  const uncounted = new Set(["contour", "custom", "segment", "gauge"]);
  for (const name of ["point3d", "line3d", "surface"]) uncounted.add(name);

  it.each(all)("$name counts what it leaves out, or reports that it does not", (c) => {
    const { model } = build({ marks: [c.make()] });
    const [report] = model.omissions();
    expect(report!.unreported ?? false).toBe(uncounted.has(c.name) || typeOf(c) === "graph");
    expect(report!.omissions).toEqual([]);
  });

  it("annotations over a table report that they count nothing", () => {
    const { model } = build({
      marks: [
        rule(samples, { x: "x" }),
        region(samples, { y1: "low", y2: "high" }),
        text(samples, { x: "x", y: "y", label: { field: "note" } }),
      ],
    });
    expect(model.omissions().map((mark) => mark.unreported)).toEqual([true, true, true]);
  });
});

// Mark functions keep the options they were given (options/refuse.ts
// `origins`), which the chart given the mark checks at every depth: every
// one of them, so that none leaves its options unchecked.
describe("capabilities: options the chart checks", () => {
  it("every mark function keeps the options it was given for the chart", () => {
    const made = [
      ...all.map((c) => c.make()),
      graph(links, { source: "source", target: "target" }),
      dendrogram(table({ first: [0, 2], second: [1, 3], height: [1, 2] }), {
        first: "first",
        second: "second",
        height: "height",
        leaves: ["a", "b", "c"],
      }),
    ];
    const names = new Set(made.map((mark) => origins.get(mark)?.[0]));
    expect([...names].sort()).toEqual(Object.keys(MARK_KEYS).sort());
  });
});
