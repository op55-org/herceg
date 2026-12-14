// A street map (`basemap`) under a chart's maps: the option as charts take
// it, the projection it settles, and the frame each map panel carries for
// tiles to be planned from (`Panel.basemap`, geo/tiles.ts).

import { describe, expect, it } from "vitest";
import { type FeatureCollection, fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { planTiles } from "../../src/geo/tiles.ts";
import { estimateText } from "../../src/layout/text.ts";
import { grid } from "../../src/layout.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { markKey } from "../../src/marks/hidden.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import type { PointGeometry, Scene } from "../../src/scene/scene.ts";
import type { BasemapSpec } from "../../src/spec/spec.ts";
import { legendOf } from "../helpers/guides.ts";

const basemap: BasemapSpec = {
  tiles: "https://{s}.tiles.example/{z}/{x}/{y}{r}.png",
  darkTiles: "/dark/{z}/{x}/{y}.png",
  subdomains: ["a", "b"],
  attribution: { text: "© Example cartographers", url: "/licence" },
  maxZoom: 19,
};
const shops = () =>
  table({ shop: ["Ilica 1", "Riva 4"], lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] });
const shopsMark = () =>
  geopoint(shops(), { longitude: "lon", latitude: "lat", labelField: "shop" });
const ring = (x: number, y: number, s: number) => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
  [x, y],
];
const regions = (): FeatureCollection => ({
  type: "FeatureCollection",
  features: [0, 1].map((i) => ({
    type: "Feature" as const,
    properties: { name: `R${i}`, year: i ? "2024" : "2023" },
    geometry: { type: "Polygon" as const, coordinates: [ring(10 + i * 5, 40, 4)] },
  })),
});

function build(config: ChartConfig, width = 480, height = 320) {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}
const refusal = (make: () => unknown) => {
  try {
    make();
  } catch (error) {
    const { code, path, message } = error as { code: string; path: string; message: string };
    return { code, path, message };
  }
  return undefined;
};
const points = (scene: Scene) =>
  scene.panels[0]!.marks.find((m): m is PointGeometry => m.kind === "point")!;
const plan = (model: ChartModel) => model.items!.result()!;

describe("a chart's basemap", () => {
  it("draws its maps in Web Mercator, unless the chart has no basemap", () => {
    const tiled = build({ marks: [shopsMark()], basemap }).model;
    expect(plan(tiled).plane).toBeDefined();
    expect(tiled.config.basemap).toBe(basemap);
    // The layers' map is a Mercator map with the basemap; Equal Earth without.
    const projectionOf = (config: ChartConfig) => {
      const { scene } = build(config);
      return [...points(scene).coords];
    };
    expect(projectionOf({ marks: [shopsMark()], basemap })).toEqual(
      projectionOf({ marks: [shopsMark()], basemap, projection: "mercator" }),
    );
    expect(projectionOf({ marks: [shopsMark()], basemap })).not.toEqual(
      projectionOf({ marks: [shopsMark()] }),
    );
    // Named or with parameters, Mercator is taken.
    for (const projection of ["mercator", { type: "mercator", centralMeridian: 15 }] as const)
      expect(refusal(() => build({ marks: [shopsMark()], basemap, projection }))).toBeUndefined();
    const turned = build({
      marks: [shopsMark()],
      basemap,
      projection: { type: "mercator", centralMeridian: 15 },
    });
    expect(turned.scene.panels[0]!.basemap!.center).toBe(15);
  });

  it("is refused with any other projection, at the projection", () => {
    for (const projection of [
      "equal-earth",
      "natural-earth",
      "equirectangular",
      { type: "conic-equal-area" },
    ] as const)
      expect(refusal(() => build({ marks: [shopsMark()], basemap, projection }))).toEqual({
        code: "unsupported",
        path: "projection",
        message:
          'chart projection: a basemap\'s tiles are drawn in Web Mercator; set projection to "mercator" (or leave it out), or remove basemap',
      });
  });

  it("is refused in a chart without maps, and goes under every map of a chart with some", () => {
    const rows = table({ x: [0, 1], y: [1, 2] });
    expect(refusal(() => build({ marks: [line(rows, { x: "x", y: "y" })], basemap }))).toEqual({
      code: "invalid-option",
      path: "basemap",
      message:
        "chart basemap: a street map goes under maps, and the chart has none; add geoshape or geopoint marks, or remove basemap",
    });
    // An empty table is still a map.
    const empty = table({ lon: [] as number[], lat: [] as number[] });
    const { scene } = build({
      marks: [geopoint(empty, { longitude: "lon", latitude: "lat" })],
      basemap,
    });
    expect(scene.panels[0]!.basemap).toBeDefined();
  });

  it("is checked as the chart takes it, before anything is drawn", () => {
    const tiles = "https://tiles.example/{z}/{x}/{y}.png";
    const cases: [object, string, string][] = [
      [
        { tiles, attribution: { text: "©" }, tilesize: 512 },
        "basemap.tilesize",
        'no such option; did you mean "tileSize"?',
      ],
      [
        { tiles },
        "basemap.attribution",
        "required: give the credit the tiles' licence asks for, as { text }",
      ],
      [
        { tiles: "https://tiles.example/{z}/{x}.png", attribution: { text: "©" } },
        "basemap.tiles",
        "lacks {y}; tile addresses hold {z}, {x}, and {y}",
      ],
      [
        { tiles, attribution: { text: "©" }, crossOrigin: "none" },
        "basemap.crossOrigin",
        'expected "anonymous", "use-credentials", or null; received "none"',
      ],
      [
        { tiles, attribution: { text: "©" }, referrerPolicy: "nope" },
        "basemap.referrerPolicy",
        'expected a referrer policy, such as "strict-origin-when-cross-origin"; received "nope"',
      ],
    ];
    for (const [given, path, problem] of cases)
      expect(
        refusal(() => new ChartModel({ marks: [shopsMark()], basemap: given as BasemapSpec })),
      ).toEqual({ code: "invalid-option", path, message: `chart ${path}: ${problem}` });
    expect(
      refusal(
        () => new ChartModel({ marks: [shopsMark()], basemap: { ...basemap, crossOrigin: null } }),
      ),
    ).toBeUndefined();
  });

  it("refuses street-map settings under the projection, pointing to basemap, before the full check", () => {
    const projection = { type: "mercator", tiles: "https://tiles.example/{z}/{x}/{y}.png" };
    expect(refusal(() => new ChartModel({ marks: [shopsMark()], projection } as never))).toEqual({
      code: "invalid-option",
      path: "projection.tiles",
      message:
        "chart projection.tiles: no such option; a street map goes in the chart's basemap: { tiles, attribution }",
    });
  });

  it("is taken and let go of by updates, and an update refused keeps the last", () => {
    const mark = shopsMark();
    const model = new ChartModel({ marks: [mark] });
    model.setSize(480, 320, 1);
    expect(model.scene(estimateText).panels[0]!.basemap).toBeUndefined();
    model.update({ marks: [mark], basemap });
    expect(model.scene(estimateText).panels[0]!.basemap?.source.tiles).toBe(basemap.tiles);
    expect(() => model.update({ marks: [mark], basemap, projection: "equal-earth" })).toThrow(
      "chart projection:",
    );
    expect(model.config.basemap).toBe(basemap);
    expect(model.scene(estimateText).panels[0]!.basemap).toBeDefined();
    // Left out, it goes.
    model.update({ marks: [mark] });
    expect(model.scene(estimateText).panels[0]!.basemap).toBeUndefined();
    expect(model.omittedLayers()).toEqual([]);
  });
});

describe("a map panel's frame for its tiles", () => {
  it("is the transform its marks are drawn with, its source settled", () => {
    const { scene } = build({ marks: [shopsMark()], basemap });
    const base = scene.panels[0]!.basemap!;
    expect(base.source).toMatchObject({
      tiles: basemap.tiles,
      darkTiles: basemap.darkTiles,
      tileSize: 256,
      minZoom: 0,
      maxZoom: 19,
      subdomains: ["a", "b"],
      crossOrigin: "anonymous",
    });
    expect(base.center).toBe(0);
    // Each shop is drawn where the frame places its longitude and latitude.
    const { coords } = points(scene);
    for (const [i, [lon, lat]] of [
      [15.9665, 45.8131],
      [16.4378, 43.5076],
    ].entries()) {
      const x = base.x0 + base.k * ((lon! * Math.PI) / 180);
      const y = base.y0 - base.k * Math.log(Math.tan(Math.PI / 4 + (lat! * Math.PI) / 360));
      expect(coords[i * 2]).toBeCloseTo(x, 3);
      expect(coords[i * 2 + 1]).toBeCloseTo(y, 3);
    }
    // The shops' tiles, from the plot.
    const tiles = planTiles(base, [scene.panels[0]!.plot]);
    expect(tiles.limited).toBe(false);
    expect(tiles.tiles.length).toBeGreaterThan(0);
  });

  it("limits a box or a lone point at ordinary density, leaving zoom and world fits alone", () => {
    const marks = [
      geopoint(table({ lon: [18.54], lat: [42.44] }), { longitude: "lon", latitude: "lat" }),
    ];
    const source = { ...basemap, tileSize: 512, fitMaxZoom: 4 } as const;
    for (const fit of [
      "data",
      [
        [18.53, 42.43],
        [18.55, 42.45],
      ],
    ] as const) {
      const { model, scene } = build({
        marks,
        basemap: source,
        projection: { type: "mercator", fit },
      });
      const base = scene.panels[0]!.basemap!;
      expect(base.k * 2 * Math.PI).toBeCloseTo(512 * 2 ** 4);
      expect(planTiles(base, [scene.panels[0]!.plot]).z).toBe(4);
      const { x, y } = plan(model).plane!;
      const inner = (a: number, b: number): [number, number] => [(3 * a + b) / 4, (a + 3 * b) / 4];
      model.items!.setView(
        { x: inner(x.domain[0]!, x.domain[1]!), y: inner(y.domain[0]!, y.domain[1]!) },
        undefined,
      );
      expect(model.scene(estimateText).panels[0]!.basemap!.k).toBeCloseTo(2 * base.k);
      model.items!.setView({ x: null, y: null }, undefined);
      expect(model.scene(estimateText).panels[0]!.basemap).toEqual(base);
    }
    const projection = { type: "mercator", fit: "world" } as const;
    expect(
      points(build({ marks, projection, basemap: { ...basemap, fitMaxZoom: 0 } }).scene).coords,
    ).toEqual(points(build({ marks, projection, basemap }).scene).coords);
  });

  it("keeps the projected center even at an edge or below the whole-world scale", () => {
    const marks = [
      geopoint(table({ lon: [179.95], lat: [85] }), { longitude: "lon", latitude: "lat" }),
    ];
    const midpoint = (domain: readonly number[]) => (domain[0]! + domain[1]!) / 2;
    const fit = plan(build({ marks, basemap }, 800, 600).model).plane!;
    for (const fitMaxZoom of [0, 4]) {
      const { model, scene } = build({ marks, basemap: { ...basemap, fitMaxZoom } }, 800, 600);
      const base = scene.panels[0]!.basemap!;
      expect(2 * Math.PI * base.k).toBeCloseTo(256 * 2 ** fitMaxZoom);
      const plane = plan(model).plane!;
      expect(plane.minZoom).toBeLessThanOrEqual(1);
      for (const factor of [0.5, 1, 1.000001]) {
        const scaled = (domain: readonly number[]) => {
          const center = midpoint(domain);
          const half = ((domain[1]! - domain[0]!) * factor) / 2;
          return [center - half, center + half] as const;
        };
        const zoomed = plane.view({ x: scaled(plane.x.domain), y: scaled(plane.y.domain) });
        for (const key of ["x", "y"] as const) {
          expect(midpoint(plane[key].domain)).toBeCloseTo(midpoint(fit[key].domain), 8);
          expect(midpoint(zoomed[key])).toBeCloseTo(midpoint(fit[key].domain), 5);
        }
      }
    }
  });

  it("follows the view, resizes, and a reset", () => {
    const { model, scene } = build({ marks: [shopsMark()], basemap, interaction: { zoom: true } });
    const fitted = scene.panels[0]!.basemap!;
    const { x, y } = plan(model).plane!;
    const [x0, x1] = x.domain as [number, number];
    const [y0, y1] = y.domain as [number, number];
    model.items!.setView({ x: [x0, x0 + (x1 - x0) / 4], y: [y0, y0 + (y1 - y0) / 4] }, undefined);
    const zoomed = model.scene(estimateText).panels[0]!.basemap!;
    expect(zoomed.k / fitted.k).toBeCloseTo(4, 6);
    model.setSize(960, 640, 1);
    const larger = model.scene(estimateText).panels[0]!.basemap!;
    expect(larger.k / zoomed.k).toBeCloseTo(2, 1);
    model.items!.setView({ x: null, y: null }, undefined);
    model.setSize(480, 320, 1);
    expect(model.scene(estimateText).panels[0]!.basemap).toEqual(fitted);
  });

  it("stays on a map whose layers are all hidden, and on a map of one point", () => {
    const { model, scene } = build({ marks: [shopsMark()], basemap, legend: true });
    const shown = scene.panels[0]!.basemap!;
    for (const { key } of legendOf(scene)) model.hidden.add(key);
    model.hidden.add(markKey(0));
    const hidden = model.scene(estimateText);
    expect(hidden.panels[0]!.marks).toEqual([]);
    expect(hidden.panels[0]!.basemap).toEqual(shown);
    const one = table({ lon: [15.9665], lat: [45.8131] });
    const single = build({
      marks: [geopoint(one, { longitude: "lon", latitude: "lat" })],
      basemap,
    });
    expect(single.scene.panels[0]!.basemap!.k).toBeGreaterThan(0);
  });

  it("is each facet panel's, the same view of the same place", () => {
    const cities = table({
      lon: [15.9665, 16.4378],
      lat: [45.8131, 43.5076],
      year: ["2023", "2024"],
    });
    const { scene } = build(
      {
        marks: [
          geoshape(fromGeoJSON(regions()), { facet: "repeat" }),
          geopoint(cities, { longitude: "lon", latitude: "lat" }),
        ],
        facet: facet("year"),
        basemap,
      },
      800,
      400,
    );
    expect(scene.panels).toHaveLength(2);
    const [a, b] = scene.panels.map((panel) => panel.basemap!);
    expect(b!.k).toBe(a!.k);
    // Panels side by side: the same place, moved by the panels' distance.
    const shift = scene.panels[1]!.plot.x - scene.panels[0]!.plot.x;
    expect(b!.x0 - a!.x0).toBeCloseTo(shift, 6);
    expect(b!.y0).toBeCloseTo(a!.y0, 6);
  });

  it("is only maps' among subplots, each fitted to its own", () => {
    const { scene } = build(
      {
        marks: [
          line(table({ x: [0, 1], y: [0, 1] }), { x: "x", y: "y", panel: "line" }),
          geoshape(fromGeoJSON(regions()), { panel: "a" }),
          geopoint(shops(), { longitude: "lon", latitude: "lat", panel: "b" }),
        ],
        panels: panels([{ id: "line" }, { id: "a" }, { id: "b" }], grid({ columns: 3 })),
        basemap,
      },
      900,
      300,
    );
    const byKey = new Map(scene.panels.map((panel) => [panel.key, panel.basemap]));
    expect(byKey.get("line")).toBeUndefined();
    expect(byKey.get("a")).toBeDefined();
    expect(byKey.get("b")).toBeDefined();
    expect(byKey.get("a")!.k).not.toBe(byKey.get("b")!.k);
  });
});
