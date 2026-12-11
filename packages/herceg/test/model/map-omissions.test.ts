import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { line3d } from "../../src/marks/line3d.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { facet } from "../../src/model/facet.ts";
import { ChartModel } from "../../src/model/model.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const size = { width: 300, height: 200 };

/** What each mark of `options` left out, as a static export reports it. */
function reported(options: Omit<StaticOptions, "width" | "height">) {
  return renderToSVG({ ...size, ...options }, { report: true }).reports[0]!.marks;
}

const square = (x: number, y: number) => ({
  type: "Polygon",
  coordinates: [
    [
      [x, y],
      [x + 3, y],
      [x + 3, y + 3],
      [x, y + 3],
      [x, y],
    ],
  ],
});

const world = fromGeoJSON({
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { name: "A", v: 1 }, geometry: square(18, 41) },
    { type: "Feature", properties: { name: "B", v: -2 }, geometry: square(10, 50) },
    { type: "Feature", properties: { name: "C", v: 3 }, geometry: null },
  ],
} as never);

const lostLatitude = [{ reason: "missing-value", unit: "row", count: 1, field: "lat" }];

describe("map points report the rows they leave out", () => {
  const points = table({ lat: [42.4, Number.NaN], lon: [19.2, 18.8] });

  it("a lone layer counts a row without a latitude", () => {
    const marks = [geopoint(points, { latitude: "lat", longitude: "lon" })];
    expect(reported({ marks })).toEqual([{ mark: 0, omissions: lostLatitude }]);
  });

  it("a layer over shapes, with an id and a projection, counts the same", () => {
    const marks = [
      geoshape(world, {}),
      geopoint(points, { latitude: "lat", longitude: "lon", id: "points" }),
    ];
    expect(reported({ marks, projection: "mercator" })[1]).toEqual({
      mark: "points",
      omissions: lostLatitude,
    });
    // Whichever layer comes first.
    const first = [geopoint(points, { latitude: "lat", longitude: "lon" }), geoshape(world, {})];
    expect(reported({ marks: first, projection: "mercator" })[0]).toEqual({
      mark: 0,
      omissions: lostLatitude,
    });
  });

  it("count by the first test a row fails: series, longitude, latitude, size, color, the projection, a log ramp", () => {
    const rows = table({
      lon: [1, Number.NaN, 3, 4, 5, 6, 7, 8],
      lat: [1, 2, Number.NaN, 4, 5, 89, 7, 8],
      s: category(["a", "a", "a", "a", "a", "a", null, "a"]),
      size: [1, 1, 1, Number.NaN, 1, 1, 1, 1],
      tone: [1, 1, 1, 1, Number.NaN, 1, 1, -1],
    });
    const marks = [
      geopoint(rows, {
        longitude: "lon",
        latitude: "lat",
        series: "s",
        size: "size",
        color: "tone",
        colorType: "log",
      }),
    ];
    expect(reported({ marks, projection: "mercator" })[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "s" },
      { reason: "missing-value", unit: "row", count: 1, field: "lon" },
      { reason: "missing-value", unit: "row", count: 1, field: "lat" },
      { reason: "missing-value", unit: "row", count: 1, field: "size" },
      { reason: "missing-value", unit: "row", count: 1, field: "tone" },
      { reason: "non-positive-log", unit: "row", count: 1, field: "tone" },
      { reason: "limit", unit: "row", count: 1, field: "lat" },
    ]);
  });

  it("say in the description which rows lie beyond the map", () => {
    const rows = table({ lon: [1, 2], lat: [1, 89] });
    const marks = [geopoint(rows, { longitude: "lon", latitude: "lat" })];
    expect(renderToSVG({ ...size, marks, projection: "mercator" })).toContain(
      "Not drawn: 1 row with lat beyond the map.",
    );
  });

  it("count a color missing in every row, which leaves no ramp", () => {
    const rows = table({ lon: [1, 2], lat: [1, 2], tone: [Number.NaN, Number.NaN] });
    const marks = [geopoint(rows, { longitude: "lon", latitude: "lat", color: "tone" })];
    expect(reported({ marks })[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 2, field: "tone" },
    ]);
  });

  it("points out of view leave nothing out", () => {
    const rows = table({ lon: [19, 120], lat: [42, -30] });
    const marks = [geopoint(rows, { longitude: "lon", latitude: "lat" })];
    const view = {
      type: "mercator",
      fit: [
        [15, 40],
        [25, 45],
      ],
    } as const;
    expect(reported({ marks, projection: view })).toEqual([{ mark: 0, omissions: [] }]);
  });

  it("facets count a row without a facet value once, and rows of a hidden series not at all", () => {
    const rows = table({
      lon: [1, 2, 3, 4],
      lat: [1, Number.NaN, 3, 4],
      f: category(["p", "q", null, null]),
      s: category(["a", "a", "a", "b"]),
    });
    const marks = [geopoint(rows, { longitude: "lon", latitude: "lat", series: "s", id: "m" })];
    expect(reported({ marks, facet: facet("f") })[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 2, field: "f" },
      lostLatitude[0],
    ]);
    const model = new ChartModel({ locale: "en-US", marks, facet: facet("f") });
    model.setSize(size.width, size.height, 1);
    model.hidden.add(JSON.stringify({ mark: "m", series: "b" }));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "f" },
      lostLatitude[0],
    ]);
  });
});

describe("map regions report the rows they leave out", () => {
  it("count rows without a shape", () => {
    expect(reported({ marks: [geoshape(world, { color: "v" })] })).toEqual([
      {
        mark: 0,
        omissions: [{ reason: "missing-value", unit: "row", count: 1, field: "geometry" }],
      },
    ]);
  });

  it("count rows of a shape without coordinates", () => {
    const shapes = fromGeoJSON({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: {}, geometry: square(18, 41) },
        { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [] } },
        { type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: [] } },
      ],
    } as never);
    expect(reported({ marks: [geoshape(shapes, {})] })[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 2, field: "geometry" },
    ]);
  });

  it("count colors at or below zero on a log ramp", () => {
    expect(reported({ marks: [geoshape(world, { color: "v", colorType: "log" })] })[0]).toEqual({
      mark: 0,
      omissions: [
        { reason: "missing-value", unit: "row", count: 1, field: "geometry" },
        { reason: "non-positive-log", unit: "row", count: 1, field: "v" },
      ],
    });
  });
});

describe("layers drawn as one", () => {
  it("say each layer's own report: none promised by a 3D box's later layer either", () => {
    const rows = table({ x: [1, Number.NaN], y: [1, 2], z: [1, 2] });
    const marks = [
      point3d(rows, { x: "x", y: "y", z: "z" }),
      line3d(rows, { x: "x", y: "y", z: "z" }),
    ];
    expect(reported({ marks })).toEqual([
      { mark: 0, omissions: [], unreported: true },
      { mark: 1, omissions: [], unreported: true },
    ]);
  });
});
