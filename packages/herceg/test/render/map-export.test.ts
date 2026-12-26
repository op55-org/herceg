import { describe, expect, it } from "vitest";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import type { Viewport } from "../../src/marks/layout-mark.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { NO_PAGE } from "../../src/render/fallbacks.ts";
import { drawnItems } from "../../src/render/items.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { titlesOf } from "../../src/render/titles.ts";
import type { PointGeometry, PolygonGeometry } from "../../src/scene/scene.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { withPicker } from "../helpers/picker.ts";

checkOmissionParity();

const cities = table({
  city: ["Zagreb", "Split", "Rijeka"],
  lon: [15.98, 16.44, 14.44],
  lat: [45.81, 43.51, 45.33],
  customers: [340, 150, 100],
});
const ring = (x: number, y: number, size: number) => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size],
  [x, y],
];
const regions = fromGeoJSON({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Islands", value: 1234.5 },
      geometry: {
        type: "MultiPolygon",
        coordinates: [[ring(0, 0, 10), ring(3, 3, 4)], [ring(15, 0, 5)]],
      },
    },
    { type: "Feature", properties: { name: "Absent", value: 2 }, geometry: null },
  ],
} as never);
const size = { width: 480, height: 320 };

const texts = (svg: string) =>
  [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(([, s]) =>
    s!.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))),
  );

function draw(config: ChartConfig, viewport?: Viewport) {
  const model = new ChartModel(
    { legend: false, timeZone: "UTC", ...config },
    NO_PAGE,
    staticCompilers(),
  );
  model.setSize(size.width, size.height, 1);
  if (viewport) {
    model.scene(estimateText);
    model.items!.setView(viewport, undefined);
  }
  const plain = renderSvg(model.scene(estimateText), { idPrefix: "map" });
  const { scene, titles } = titlesOf(model, estimateText);
  const titled = renderSvg(scene, { idPrefix: "map", titles });
  const removed = titled.replace(
    /<(path|g)\b[^>]*pointer-events="all"><title>[^<]*<\/title>(?:<path [^>]*\/>)*<\/\1>/g,
    "",
  );
  expect(removed).toBe(plain);
  return { model, scene, titled, items: drawnItems(model, scene).items };
}

describe("maps in SVG exports", () => {
  it("gives Novi's three cities titles, keys, rows, and their drawn boxes", () => {
    const marks = [
      geopoint(cities, {
        longitude: "lon",
        latitude: "lat",
        size: "customers",
        labelField: "city",
      }),
    ];
    const output = renderToSVG({ ...size, marks }, { tooltip: "title", report: "items" });
    expect(texts(output.output)).toEqual([
      "customers\nZagreb: 340",
      "customers\nSplit: 150",
      "customers\nRijeka: 100",
    ]);
    expect(output.unlisted).toEqual([]);
    const { model, items } = draw({ marks, locale: "en-US" });
    const g = model.items!.panels[0]!.result.geometry[0] as PointGeometry;
    expect(items).toHaveLength(3);
    for (const [i, item] of items.entries()) {
      const radius = g.radii![i]! + g.ring!.width / 2;
      expect(JSON.parse(item.key!)).toEqual([
        0,
        "row",
        expect.any(Number),
        cities.generation,
        cities.identity(i),
      ]);
      expect(item).toMatchObject({
        row: i,
        rows: [i],
        kind: "point",
      });
      expect(item.box).toEqual({
        x: g.coords[i * 2]! - radius,
        y: g.coords[i * 2 + 1]! - radius,
        width: 2 * radius,
        height: 2 * radius,
      });
    }
  });

  it("titles points and multipolygon shapes exactly as live single-item inspection reads them", () => {
    const marks = [
      geoshape(regions, {
        color: "value",
        labelField: "name",
        id: "land",
        tooltip: { heading: ["Region"], content: ["Value ", { value: true }], fields: ["name"] },
      }),
      geopoint(cities, {
        longitude: "lon",
        latitude: "lat",
        size: "customers",
        labelField: "city",
        id: "cities",
        tooltip: { fields: ["city"] },
      }),
    ];
    for (const headed of [true, false]) {
      const { model, titled, items } = draw({
        marks,
        locale: "de-DE",
        tooltip: headed ? {} : { heading: false },
      });
      const result = model.items!.panels[0]!.result;
      expect(texts(titled)).toEqual(
        Array.from({ length: result.count }, (_, i) =>
          (() => {
            const reading = model.inspectItem(result.item(i).key, "")!;
            const p = reading.points[0]!;
            return [
              ...(headed ? [p.heading?.map(({ text }) => text).join("") ?? reading.label] : []),
              `${p.content?.map(({ text }) => text).join("") ?? `${p.label}: ${p.text}`}${p.fields?.map((f) => `, ${f.label}: ${f.text}`).join("") ?? ""}`,
            ].join("\n");
          })(),
        ),
      );
      expect(items.map(({ mark, row, rows }) => [mark, row, rows])).toEqual([
        [0, 0, [0]],
        [1, 0, [0]],
        [1, 1, [1]],
        [1, 2, [2]],
      ]);
      expect(JSON.parse(items[0]!.key!)).toEqual([
        "land",
        "row",
        expect.any(Number),
        regions.generation,
        regions.identity(0),
      ]);
      expect(items[0]).toMatchObject({
        kind: "shape",
      });
      const shape = (result.geometry[0] as PolygonGeometry).shapes[0]!;
      expect(titled).toContain('fill-rule="evenodd" fill="none" pointer-events="all"');
      expect(shape.rings).toHaveLength(4);
    }
  });

  it("leaves out points outside the view, missing positions, and missing shapes, with omission parity", () => {
    const rows = table({ lon: [0, 180, NaN], lat: [0, 0, 0] });
    const marks = [
      geopoint(rows, { longitude: "lon", latitude: "lat" }),
      geoshape(regions, { color: "value" }),
    ];
    const { model, titled, items } = draw({
      marks,
      locale: "en-US",
      projection: {
        type: "equirectangular",
        fit: [
          [-10, -10],
          [30, 20],
        ],
      },
    });
    expect(texts(titled)).toHaveLength(2);
    expect(items.map(({ mark, rows }) => [mark, rows])).toEqual([
      [0, [0]],
      [1, [0]],
    ]);
    expect(model.omissions()).toEqual([
      { mark: 0, omissions: [{ reason: "missing-value", unit: "row", count: 1, field: "lon" }] },
      {
        mark: 1,
        omissions: [{ reason: "missing-value", unit: "row", count: 1, field: "geometry" }],
      },
    ]);
  });

  it("keeps items with inspect disabled and resolves itemKey rows", () => {
    const rows = table({ lon: [0, 1], lat: [0, 1], key: ["same", "same"] });
    const { titled, items } = draw({
      marks: [
        geopoint(rows, { longitude: "lon", latitude: "lat", itemKey: "key", inspect: false }),
      ],
      locale: "en-US",
    });
    expect(texts(titled)).toEqual([]);
    const shapes = draw({ marks: [geoshape(regions, { inspect: false })], locale: "en-US" });
    expect(texts(shapes.titled)).toEqual([]);
    expect(shapes.items).toHaveLength(1);
    expect(
      shapes.model.inspectItem(shapes.model.items!.panels[0]!.result.item(0).key),
    ).toBeUndefined();
    expect(items.map(({ key, rows }) => [key, rows])).toEqual([
      ['[0,"same"]', [0, 1]],
      ['[0,"same"]', [0, 1]],
    ]);
  });

  it("keeps reused map layers' owners in listed keys and rows", () => {
    const rows = table({ lon: [0, 1], lat: [0, 1] });
    const p = geopoint(rows, { longitude: "lon", latitude: "lat" });
    const { items } = draw({ marks: [p, p] });
    expect(items.map(({ mark, key, row, rows }) => [mark, JSON.parse(key!)[0], row, rows])).toEqual(
      [
        [0, 0, 0, [0]],
        [0, 0, 1, [1]],
        [1, 1, 0, [0]],
        [1, 1, 1, [1]],
      ],
    );
  });

  it.each(["geopoint", "geoshape"] as const)(
    "skips disabled %s layers for hover and keyboard, retaining their clicks and listed items",
    (kind) => {
      const rows = table({ lon: [0, 1], lat: [0, 1] });
      const layer = (inspect: boolean) =>
        kind === "geopoint"
          ? geopoint(rows, { longitude: "lon", latitude: "lat", inspect })
          : geoshape(regions, { inspect });
      const { model, items, titled } = draw({
        marks: [layer(false), layer(true), layer(false), layer(true), layer(false)],
      });
      const result = model.items!.panels[0]!.result;
      const enabled = Array.from({ length: result.count }, (_, i) => result.item(i)).filter(
        ({ layer }) => layer === 1 || layer === 3,
      );
      const keys = enabled.map(({ key }) => key);
      expect(texts(titled)).toHaveLength(keys.length);
      expect(items.map(({ mark }) => mark)).toEqual(
        [0, 1, 2, 3, 4].flatMap((mark) => Array.from({ length: keys.length / 2 }, () => mark)),
      );
      let cursor: { panel: string; key: string } | null = null;
      for (const key of keys) {
        cursor = model.items!.step("ArrowRight", cursor, "", false)!;
        expect(cursor!.key).toBe(key);
      }
      expect(model.items!.step("ArrowRight", cursor, "", false)?.key).toBe(keys.at(-1));
      expect(model.items!.step("Home", cursor, "", false)?.key).toBe(keys[0]);
      for (const key of keys.slice(0, -1).reverse()) {
        cursor = model.items!.step("ArrowLeft", cursor, "", false)!;
        expect(cursor!.key).toBe(key);
      }
      expect(model.items!.step("ArrowLeft", cursor, "", false)?.key).toBe(keys[0]);
      expect(model.items!.step("End", cursor, "", false)?.key).toBe(keys.at(-1));
      expect(model.items?.stepItem(undefined, 2)).toBe(keys[1]);
      expect(model.items?.stepItem(undefined, -2)).toBe(keys.at(-2));
      expect(model.inspectItem(result.item(0).key)).toBeUndefined();
      const { px, py } = enabled[0]!;
      expect(model.inspect(px, py)?.points[0]?.mark).toBe(3);
      expect(withPicker(model).picker!(px, py)?.key).toBe(4);

      const disabled = draw({ marks: [layer(false), layer(false)] });
      expect(disabled.model.items?.stepItem(undefined, 1)).toBeUndefined();
      expect(disabled.model.items?.stepItem(undefined, -Infinity)).toBeUndefined();
      expect(disabled.model.inspect(px, py)).toBeUndefined();
      expect(disabled.model.items!.step("Home", null, "", false)?.key).toBe("");
    },
  );

  it.each([19, 12])("clips a disk centered %s pixels past both edges of a plot corner", (past) => {
    // Pin the plane to CSS pixels. The bounding square reaches into the
    // plot in both cases, but only the disk 12 pixels past the corner does.
    const rows = table({ lon: [0], lat: [0] });
    const { model, items, titled } = draw(
      {
        marks: [geopoint(rows, { longitude: "lon", latitude: "lat", radius: 20, strokeWidth: 0 })],
        projection: "equirectangular",
      },
      {
        x: [(past * Math.PI) / 180, ((past + size.width - 16) * Math.PI) / 180],
        y: [(-(past + size.height - 16) * Math.PI) / 180, (-past * Math.PI) / 180],
      },
    );
    const { result, plot } = model.items!.panels[0]!;
    const point = result.item(0);
    expect(point.px).toBeCloseTo(plot.x - past, 4);
    expect(point.py).toBeCloseTo(plot.y - past, 4);
    if (past === 19) {
      expect(items).toEqual([]);
      expect(texts(titled)).toEqual([]);
      expect(result.itemBounds!(0)).toBeUndefined();
      expect(result.itemAt(plot.x, plot.y)).toBeUndefined();
      expect(() => titlesOf(model, estimateText, { budget: 0 })).not.toThrow();
      return;
    }
    expect(result.itemAt(plot.x, plot.y)).toBeDefined();
    expect(items.map(({ row }) => row)).toEqual([0]);
    expect(texts(titled)).toHaveLength(1);
    const reach = Math.sqrt(20 ** 2 - 12 ** 2) - 12;
    expect(items[0]!.box).toEqual({
      x: plot.x,
      y: plot.y,
      width: expect.closeTo(reach, 4),
      height: expect.closeTo(reach, 4),
    });
    expect(result.itemAt(plot.x + 1, plot.y + 1)?.row).toBe(0);
  });

  describe.each(["geopoint", "geoshape"] as const)("%s paint", (kind) => {
    const mark = (paint: { fill?: string; stroke?: string; strokeWidth?: number }) =>
      kind === "geopoint"
        ? geopoint(cities, { longitude: "lon", latitude: "lat", ...paint })
        : geoshape(regions, paint);
    const clear = [
      "none",
      "transparent",
      "rgba(20, 40, 60, 0)",
      "rgb(20 40 60 / 0%)",
      "hsl(20 40% 60% / 0)",
      "#abc0",
      "#12345600",
    ];

    it("checks each item's effective palette color", () => {
      const points = table({ lon: [0, 1], lat: [0, 1], name: ["Clear", "Solid"] });
      const land = fromGeoJSON({
        type: "FeatureCollection",
        features: ["Clear", "Solid"].map((name, i) => ({
          type: "Feature",
          properties: { name },
          geometry: { type: "Polygon", coordinates: [ring(i * 15, 0, 10)] },
        })),
      } as never);
      const colored =
        kind === "geopoint"
          ? geopoint(points, {
              longitude: "lon",
              latitude: "lat",
              color: "name",
              labelField: "name",
              strokeWidth: 0,
            })
          : geoshape(land, { color: "name", labelField: "name", strokeWidth: 0 });
      const { model, titled, items } = draw({
        marks: [colored],
        theme: { tokens: { palette: ["transparent", "#123456"] } },
      });
      expect(items).toHaveLength(2);
      expect(texts(titled)).toEqual([expect.stringContaining("Solid:")]);
      expect(() => titlesOf(model, estimateText, { budget: 1 })).not.toThrow();
    });

    it.each(clear)("spends no title budget with a %s fill and no visible stroke", (fill) => {
      for (const strokeWidth of [0, 4]) {
        const { model, titled, items } = draw({
          marks: [mark({ fill, stroke: fill, strokeWidth })],
        });
        expect(texts(titled)).toEqual([]);
        expect(() => titlesOf(model, estimateText, { budget: 0 })).not.toThrow();
        // Like Cartesian points and bars, the report retains invisible
        // items whose geometry intersects the plot.
        expect(items).toHaveLength(kind === "geopoint" ? cities.length : 1);
      }
    });

    it.each(clear)("keeps only the visible outline of a %s fill as its title target", (fill) => {
      const { titled, items } = draw({
        marks: [mark({ fill, stroke: "#123456", strokeWidth: 4 })],
      });
      expect(texts(titled)).toHaveLength(items.length);
      expect(titled.match(/stroke-width="4"[^>]*pointer-events="stroke"/g)).toHaveLength(
        items.length,
      );
    });

    it.each(clear)("excludes a %s stroke from filled title targets and item bounds", (stroke) => {
      const viewport = { x: [-1, 1], y: [-0.5, 0.5] } as const;
      const without = draw({ marks: [mark({ fill: "#123456", strokeWidth: 0 })] }, viewport);
      const { titled, items } = draw(
        { marks: [mark({ fill: "#123456", stroke, strokeWidth: 4 })] },
        viewport,
      );
      expect(texts(titled)).toHaveLength(items.length);
      expect(items.map(({ box }) => box)).toEqual(without.items.map(({ box }) => box));
      const targets = [...titled.matchAll(/<path\b[^>]*pointer-events="all">/g)].map(
        ([tag]) => tag,
      );
      expect(targets).toHaveLength(items.length);
      for (const target of targets) {
        expect(target).toContain('stroke-width="0"');
      }
    });
  });

  it.each(["geopoint", "geoshape"] as const)(
    "lists and titles a %s when only its outline reaches into the plot",
    (kind) => {
      const land = fromGeoJSON({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { name: "Border" },
            geometry: { type: "Polygon", coordinates: [ring(0, 0, 10)] },
          },
        ],
      } as never);
      const rows = table({ lon: [0], lat: [0] });
      // One degree per CSS pixel: the fill ends half a pixel left of
      // the plot, and a two-pixel outline reaches half a pixel into it.
      const radians = Math.PI / 180;
      const viewport = {
        x: [10.5 * radians, (10.5 + size.width - 16) * radians],
        y: [(30 - size.height + 16) * radians, 30 * radians],
      } as const;
      for (const stroke of ["#123456", "transparent", "rgba(20, 40, 60, 0)"]) {
        const paint = { fill: "none", stroke, strokeWidth: 2 };
        const mark =
          kind === "geopoint"
            ? geopoint(rows, { longitude: "lon", latitude: "lat", radius: 10, ...paint })
            : geoshape(land, paint);
        const { model, titled, items } = draw(
          { marks: [mark], projection: "equirectangular" },
          viewport,
        );
        if (stroke !== "#123456") {
          expect(items).toEqual([]);
          expect(texts(titled)).toEqual([]);
          expect(() => titlesOf(model, estimateText, { budget: 0 })).not.toThrow();
          continue;
        }
        expect(items).toHaveLength(1);
        expect(texts(titled)).toHaveLength(1);
        const { plot } = model.items!.panels[0]!;
        expect(items[0]!.box).toMatchObject({ x: plot.x, width: expect.closeTo(0.5, 3) });
        if (kind === "geopoint") {
          const reach = Math.sqrt(11 ** 2 - 10.5 ** 2);
          expect(items[0]!.box).toMatchObject({
            y: expect.closeTo(plot.y + 30 - reach, 3),
            height: expect.closeTo(2 * reach, 3),
          });
        } else {
          expect(items[0]!.box).toMatchObject({
            y: expect.closeTo(plot.y + 19, 3),
            height: expect.closeTo(12, 3),
          });
        }
        expect(() => titlesOf(model, estimateText, { budget: 0 })).toThrow(/at most 0 items/);
      }
    },
  );

  it("clips projected bounds after zoom and keeps only visible shapes", () => {
    const marks = [geoshape(regions, { color: "value" })];
    const { model, scene, items } = draw(
      {
        marks,
        locale: "en-US",
        projection: "equirectangular",
      },
      { x: [0.02, 0.12], y: [0.02, 0.08] },
    );
    const { plot, result } = model.items!.panels[0]!;
    expect(items).toHaveLength(1);
    expect(items[0]!.box).toEqual(plot);
    expect(result.itemAt(plot.x + 1, plot.y + plot.height / 2)).toBeDefined();
    expect(() => titlesOf(model, estimateText, { budget: 0 })).toThrow(/at most 0 items/);
    expect(drawnItems(model, scene, { items: 0, rows: 50_000 })).toMatchObject({
      items: [],
      unlisted: [{ type: "geoshape", reason: "budget-exceeded" }],
    });
    const hole = draw(
      {
        marks,
        locale: "en-US",
        projection: "equirectangular",
      },
      { x: [0.07, 0.1], y: [0.07, 0.1] },
    );
    expect(hole.items).toEqual([]);
    expect(texts(hole.titled)).toEqual([]);
  });

  it("refusals list map support without refusing maps", () => {
    expect(() =>
      renderToSVG(
        {
          ...size,
          marks: [point3d(table({ x: [1], y: [1], z: [1] }), { x: "x", y: "y", z: "z" })],
        },
        { tooltip: "title" },
      ),
    ).toThrow(/map points, and map shapes.*point3d/);
  });
});
