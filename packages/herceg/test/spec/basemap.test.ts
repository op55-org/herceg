// A spec's `basemap`: checked with the rest of the spec, its unknown keys
// collected like any others', and handed to the chart as it was given.

import { describe, expect, it, vi } from "vitest";
import { loadSpec, specToSVG, validateSpec } from "../../src/from-spec.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import type { BasemapSpec, ChartSpec } from "../../src/spec/spec.ts";
import { checkSpec } from "../../src/spec/validate.ts";

const basemap: BasemapSpec = {
  tiles: "https://tiles.example/{z}/{x}/{y}{r}.png",
  attribution: { text: "© Example cartographers" },
  referrerPolicy: "strict-origin-when-cross-origin",
  crossOrigin: null,
};
const shops = (change: Partial<ChartSpec> = {}): ChartSpec => ({
  width: 320,
  height: 240,
  data: { shops: { columns: { lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] } } },
  marks: [{ type: "geopoint", data: "shops", longitude: "lon", latitude: "lat" }],
  ...change,
});
const refusal = (spec: unknown) => {
  try {
    validateSpec(spec);
  } catch (error) {
    const { code, path, message } = error as ChartError;
    return { code, path, message };
  }
  return undefined;
};

describe("a spec's basemap", () => {
  it("is valid with maps, and reaches the chart as given", () => {
    const spec = shops({ basemap });
    expect(refusal(spec)).toBeUndefined();
    expect(checkSpec(spec)).toEqual([]);
    expect(loadSpec(spec).config.basemap).toEqual(basemap);
    expect(refusal(shops({ basemap, projection: "mercator" }))).toBeUndefined();
    expect(
      refusal(shops({ basemap, projection: { type: "mercator", centralMeridian: 15 } })),
    ).toBeUndefined();
  });

  it("is refused without maps, and with another projection", () => {
    const lines: ChartSpec = {
      data: { t: { columns: { x: [0, 1], y: [1, 2] } } },
      marks: [{ type: "line", x: "x", y: "y" }],
      basemap,
    };
    expect(refusal(lines)).toEqual({
      code: "invalid-option",
      path: "basemap",
      message:
        "basemap: a street map goes under maps, and the spec has none; add geoshape or geopoint marks, or remove basemap",
    });
    for (const projection of ["equal-earth", { type: "natural-earth" }] as const)
      expect(refusal(shops({ basemap, projection }))).toEqual({
        code: "unsupported",
        path: "projection",
        message:
          'projection: a basemap\'s tiles are drawn in Web Mercator; set projection to "mercator" (or leave it out), or remove basemap',
      });
  });

  it("is checked where it is wrong, without echoing addresses", () => {
    const cases: [object, string, RegExp][] = [
      [{ ...basemap, tiles: "javascript:alert(1)//{z}/{x}/{y}" }, "basemap.tiles", /http/],
      [
        { ...basemap, tiles: "https://user:hunter2@tiles.example/{z}/{x}/{y}.png" },
        "basemap.tiles",
        /credentials|@/,
      ],
      [
        { ...basemap, darkTiles: "https://tiles.example/{z}/{x}.png" },
        "basemap.darkTiles",
        /\{y\}/,
      ],
      [{ ...basemap, attribution: { text: " " } }, "basemap.attribution.text", /credit/],
      [{ ...basemap, tileSize: 300 }, "basemap.tileSize", /256 or 512/],
      [{ ...basemap, minZoom: 5, maxZoom: 4 }, "basemap.maxZoom", /minZoom \(5\) or more/],
      [{ ...basemap, crossOrigin: "" }, "basemap.crossOrigin", /null/],
      [{ ...basemap, referrerPolicy: null }, "basemap.referrerPolicy", /referrer policy/],
    ];
    for (const [given, path, problem] of cases) {
      const refused = refusal(shops({ basemap: given as BasemapSpec }));
      expect(refused?.path).toBe(path);
      expect(refused?.message.startsWith(`${path}: `)).toBe(true);
      expect(refused?.message).toMatch(problem);
      expect(refused?.message).not.toContain("hunter2");
      expect(refused?.message).not.toContain("alert(1)");
    }
  });

  it("collects unknown keys like any others', at every depth", () => {
    const spec = shops({
      basemap: { ...basemap, tilesize: 512, attribution: { text: "©", link: "/x" } } as never,
    });
    expect(checkSpec(spec)).toEqual(["basemap.tilesize", "basemap.attribution.link"]);
    expect(() => loadSpec(spec)).toThrow(
      'basemap.tilesize: not a property of herceg\'s spec format; did you mean "tileSize"? (also unknown: basemap.attribution.link)',
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const loaded = loadSpec(spec, [], { unknown: "warn" });
      expect(loaded.unknown).toEqual(["basemap.tilesize", "basemap.attribution.link"]);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
    // An unknown key is no excuse for a wrong one beside it.
    expect(
      refusal(shops({ basemap: { ...basemap, tilesize: 1, tileSize: 3 } as never }))?.path,
    ).toBe("basemap.tileSize");
    // Keys holding dots are left out whole, wherever they are, and the chart draws.
    const dotted = shops({
      basemap: { ...basemap, "tile.size": 1, attribution: { text: "©", "link.url": "/" } } as never,
    });
    expect(checkSpec(dotted)).toEqual(["basemap.tile.size", "basemap.attribution.link.url"]);
    const { config } = loadSpec(dotted, [], { unknown: "ignore" });
    expect(config.basemap).toEqual({ ...basemap, attribution: { text: "©" } });
    expect(() => renderToSVG({ ...config, width: 320, height: 240 })).not.toThrow();
  });

  it("is where Novi's street map goes, and the projection points to it", () => {
    const tiles = "https://{s}.tile.example.org/{z}/{x}/{y}.png";
    // The chart setting, with the credit the tiles ask for.
    expect(refusal(shops({ basemap: { tiles, subdomains: ["a", "b", "c"] } as never }))).toEqual({
      code: "invalid-option",
      path: "basemap.attribution",
      message:
        "basemap.attribution: required: give the credit the tiles' licence asks for, as { text }",
    });
    const credited = shops({
      basemap: { tiles, subdomains: ["a", "b", "c"], attribution: { text: "© Example" } },
    });
    const { output, reports } = specToSVG(credited, [], { report: true });
    expect(output).not.toMatch(/<image|tile\.example/);
    expect(reports.map((report) => report.omittedLayers)).toEqual([["basemap"]]);
    // The projection setting.
    const projected = shops({ projection: { type: "mercator", tiles } as never });
    expect(refusal(projected)).toEqual({
      code: "invalid-option",
      path: "projection.tiles",
      message:
        "projection.tiles: not a property of herceg's spec format; a street map goes in the chart's basemap: { tiles, attribution }",
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(loadSpec(projected, [], { unknown: "warn" }).unknown).toEqual(["projection.tiles"]);
      expect(warn.mock.calls[0]![0]).toContain("projection.tiles (a street map goes in basemap)");
    } finally {
      warn.mockRestore();
    }
  });
});
