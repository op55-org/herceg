// Static exports of a chart with a street map (`basemap`): they draw the
// chart without its tiles, fetch nothing, and say so once per chart, in
// the report (`omittedLayers`), the description, and under
// `omissionCaption`, the caption. Charts without one export as before.

import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FeatureCollection, fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { specToPDF, specToSVG } from "../../src/from-spec.ts";
import { grid } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { markKey } from "../../src/marks/hidden.ts";
import { chartDescription } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { omissions } from "../../src/render/omissions.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import { drawStatic, renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import type { BasemapSpec, ChartSpec } from "../../src/spec/spec.ts";
import { contractTest } from "../helpers/contracts.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const basemap: BasemapSpec = {
  tiles: "https://{s}.tiles.example/{z}/{x}/{y}{r}.png",
  subdomains: ["a", "b"],
  attribution: { text: "© Example cartographers" },
};
const size = { width: 480, height: 320 };
const shops = table({
  shop: ["Ilica 1", "Riva 4"],
  lon: [15.9665, 16.4378],
  lat: [45.8131, 43.5076],
  year: ["2023", "2024"],
});
const shopsMark = () => geopoint(shops, { longitude: "lon", latitude: "lat", labelField: "shop" });
const ring = (x: number, y: number, s: number) => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
  [x, y],
];
const regions = fromGeoJSON({
  type: "FeatureCollection",
  features: [0, 1].map((i) => ({
    type: "Feature" as const,
    properties: { name: `R${i}` },
    geometry: { type: "Polygon" as const, coordinates: [ring(14 + i * 2, 43, 2)] },
  })),
} satisfies FeatureCollection);
const tiled = (change: Partial<StaticOptions> = {}): StaticOptions => ({
  ...size,
  marks: [shopsMark()],
  basemap,
  ...change,
});
const desc = (svg: string) => svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? "";
const texts = (svg: string) =>
  [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]!).join(" ");
const shown = (pdf: Uint8Array) =>
  [
    ...Buffer.from(pdf)
      .toString("latin1")
      .matchAll(/\/FlateDecode[\s\S]*?stream\n([\s\S]*?)\nendstream/g),
  ]
    .map((m) => {
      try {
        return inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
      } catch {
        return "";
      }
    })
    .join("\n");
const REPORT = { revision: 0, marks: [{ mark: 0, omissions: [] }], omittedLayers: ["basemap"] };

// Anything that would reach the network, or load an image, fails the test.
const reached: string[] = [];
beforeAll(() => {
  const refuse = (what: string) =>
    function refused() {
      reached.push(what);
      throw new Error(`a static export reached ${what}`);
    };
  vi.stubGlobal("fetch", refuse("fetch"));
  vi.stubGlobal("XMLHttpRequest", refuse("XMLHttpRequest"));
  vi.stubGlobal("Image", refuse("Image"));
  vi.stubGlobal("WebSocket", refuse("WebSocket"));
  vi.stubGlobal("EventSource", refuse("EventSource"));
});
afterAll(() => {
  vi.unstubAllGlobals();
  expect(reached).toEqual([]);
});

describe("static exports of a chart with a basemap", () => {
  contractTest(
    "basemap.export",
    () => {
      const { output, reports } = renderToSVG(tiled(), { report: true });
      expect(output).not.toMatch(/<image|tiles\.example|\{z\}/);
      expect(output.match(/<circle|<path/g)?.length).toBeGreaterThan(0);
      expect(reports).toEqual([REPORT]);
      expect(omissions(tiled())).toEqual(REPORT);
      // Listing items reports the same.
      const items = renderToSVG(tiled(), { report: "items" });
      expect(items.reports).toEqual([REPORT]);
      expect(items.items).toHaveLength(2);
      // A snapshot to hydrate draws none either, and says so.
      const snapshot = renderToSnapshot(tiled(), { ...size, idPrefix: "shops" });
      expect(snapshot.html).not.toMatch(/<image|tiles\.example/);
      expect(snapshot.omissions).toEqual(REPORT);
      expect(reached).toEqual([]);
    },
    "draw the marks without tiles and report the base once, before and after drawing",
  );

  contractTest(
    "basemap.fit",
    () => {
      const shops = table({ lon: [18.54, 18.542, 18.545], lat: [42.44, 42.441, 42.442] });
      const draw = (fitMaxZoom?: number) => {
        const { output } = renderToSVG(
          {
            width: 958,
            height: 454,
            projection: { type: "mercator", fit: "data" },
            basemap: { ...basemap, ...(fitMaxZoom === undefined ? {} : { fitMaxZoom }) },
            marks: [geopoint(shops, { longitude: "lon", latitude: "lat", radius: 4 })],
          },
          { report: true },
        );
        const points = [...output.matchAll(/<circle cx="([^"]+)" cy="([^"]+)"/g)];
        expect(points).toHaveLength(3);
        const center = [1, 2].map((i) => (Number(points[0]![i]) + Number(points[2]![i])) / 2);
        return { center, span: Number(points[2]![1]) - Number(points[0]![1]) };
      };
      const automatic = draw();
      const town = draw(12);
      expect(automatic.span).toBeGreaterThan(700);
      expect(town.center).toEqual(automatic.center);
      expect(town.span).toBeCloseTo((0.005 / 360) * 256 * 2 ** 12, 0);
      expect(draw(19)).toEqual(automatic);
    },
    "open a close cluster at the requested level around its projected midpoint",
  );

  it("accept the three image policies and refuse omit at the option", () => {
    for (const crossOrigin of ["anonymous", "use-credentials", null] as const)
      expect(renderToSVG(tiled({ basemap: { ...basemap, crossOrigin } }))).toContain("<circle");
    expect(() =>
      renderToSVG(tiled({ basemap: { ...basemap, crossOrigin: "omit" as never } })),
    ).toThrow(expect.objectContaining({ code: "invalid-option", path: "basemap.crossOrigin" }));
  });

  it("report the base once per chart, whatever its panels, layers, and rows", () => {
    const report = (options: object) => renderToSVG(options as never, { report: true }).reports;
    const once = [{ omittedLayers: ["basemap"] }];
    // Facets: one base, under each panel's map.
    const faceted = tiled({
      width: 800,
      marks: [geoshape(regions, { facet: "repeat" }), shopsMark()],
      facet: facet("year"),
    });
    expect(report(faceted)).toMatchObject(once);
    // Subplots: under its maps, a chart of a bar and two maps.
    const subplots = tiled({
      width: 900,
      marks: [
        bar(table({ g: ["a"], v: [1] }), { x: "g", y: "v", panel: "bars" }),
        geoshape(regions, { panel: "a" }),
        geopoint(shops, { longitude: "lon", latitude: "lat", panel: "b" }),
      ],
      panels: panels([{ id: "bars" }, { id: "a" }, { id: "b" }], grid({ columns: 3 })),
    });
    expect(report(subplots)).toMatchObject(once);
    // A map without rows, and one whose only layer is hidden.
    const empty = table({ lon: [] as number[], lat: [] as number[] });
    expect(
      report(tiled({ marks: [geopoint(empty, { longitude: "lon", latitude: "lat" })] })),
    ).toMatchObject(once);
    expect(report(tiled({ visibility: { hidden: [markKey(0)] } }))).toMatchObject(once);
  });

  it("say it in the description always, and in the caption only when asked", () => {
    const plain = renderToSVG(tiled());
    expect(desc(plain)).toContain("Base map omitted.");
    expect(texts(plain)).not.toContain("Base map omitted.");
    const captioned = renderToSVG(tiled({ omissionCaption: true }));
    expect(texts(captioned)).toContain("Base map omitted.");
    // Drawn, it is said once in the description, as marks' omissions are.
    expect(desc(captioned).match(/Base map omitted\./g)).toHaveLength(1);
    // With marks' omissions, the base's sentence follows theirs, also when counted in short.
    const holes = table({ lon: [15.9665, Number.NaN], lat: [45.8131, 43.5] });
    const mixed = tiled({
      marks: [geopoint(holes, { longitude: "lon", latitude: "lat" })],
      omissionCaption: true,
    });
    expect(texts(renderToSVG(mixed))).toMatch(/Not drawn: .+\. Base map omitted\./);
    expect(texts(renderToSVG({ ...mixed, width: 120, height: 90 }))).toContain(
      "Not drawn: 1 row. Base map omitted.",
    );
  });

  it("say it where a mounted chart does not: its description says only what did not load", () => {
    const { model, release } = drawStatic(tiled({ omissionCaption: true }), 480, 320, undefined);
    release();
    expect(model.omissionText()).toEqual(["Base map omitted."]);
    // A mounted chart draws its base: neither says it is omitted.
    model.liveLayers = {};
    expect(model.omissionText()).toEqual([]);
    expect(model.omissionText(true)).toEqual([]);
    expect(chartDescription(model)).not.toContain("Base map");
    // Its tiles did not load: the description says so, once; the caption, drawn, does not.
    model.liveLayers = { basemap: "Base map did not load." };
    expect(model.omissionText()).toEqual(["Base map did not load."]);
    expect(model.omissionText(true)).toEqual([]);
    expect(chartDescription(model).match(/Base map did not load\./g)).toHaveLength(1);
  });

  it("are PDFs whose pages each report their own chart, in order", () => {
    const pages = [tiled(), { ...size, marks: [shopsMark()] }, tiled({ omissionCaption: true })];
    const { output, reports } = renderToPDF(pages, { report: true });
    expect(reports.map((report) => report.omittedLayers)).toEqual([
      ["basemap"],
      undefined,
      ["basemap"],
    ]);
    expect("omittedLayers" in reports[1]!).toBe(false);
    expect(shown(output).match(/\(Base map omitted\.\) Tj/g)).toHaveLength(1);
    expect(shown(renderToPDF(tiled()))).not.toContain("Base map omitted.");
    expect(reached).toEqual([]);
  });

  it("leave the live credit's strip empty, keeping the marks above it", () => {
    const options = { idPrefix: "m" };
    const svg = renderToSVG(tiled(), options);
    const mercator = renderToSVG(
      { ...size, marks: [shopsMark()], projection: "mercator" },
      options,
    );
    expect(svg).not.toContain(basemap.attribution.text);
    const ys = (text: string) =>
      [...text.matchAll(/cy="([\d.]+)"/g)].map((match) => Number(match[1]));
    expect(ys(svg)).toHaveLength(2);
    expect(Math.max(...ys(svg))).toBeLessThan(Math.max(...ys(mercator)));
  });

  it("of specs report it too, and charts without one report as before", () => {
    const spec: ChartSpec = {
      ...size,
      basemap,
      data: { shops: { columns: { lon: [15.9665], lat: [45.8131] } } },
      marks: [{ type: "geopoint", data: "shops", longitude: "lon", latitude: "lat" }],
    };
    expect(specToSVG(spec, [], { report: true }).reports).toEqual([REPORT]);
    expect(specToPDF([spec, { spec }], { report: true }).reports).toEqual([REPORT, REPORT]);
    const { basemap: _, ...untiled } = spec;
    const { reports } = specToSVG(untiled, [], { report: true });
    expect(JSON.stringify(reports)).toBe('[{"revision":0,"marks":[{"mark":0,"omissions":[]}]}]');
    expect(JSON.stringify(omissions({ ...size, marks: [shopsMark()] }))).toBe(
      '{"revision":0,"marks":[{"mark":0,"omissions":[]}]}',
    );
  });
});
