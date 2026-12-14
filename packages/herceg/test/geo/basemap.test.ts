import { describe, expect, it } from "vitest";
import { basemapProblem, tileSource } from "../../src/geo/basemap.ts";
import type { BasemapSpec } from "../../src/spec/spec.ts";

const credit = { text: "© Example cartographers" };
const valid = (extra: object = {}) => ({
  tiles: "https://tiles.example/{z}/{x}/{y}.png",
  attribution: credit,
  ...extra,
});
/** The problem with a basemap, as "path: problem". */
const problem = (value: unknown) => {
  const found = basemapProblem(value);
  return found && `${found.path}: ${found.problem}`;
};
/** The problem with a basemap whose `tiles` is `tiles`. */
const tilesProblem = (tiles: unknown, extra: object = {}) => problem(valid({ tiles, ...extra }));
const ADDRESS =
  'expected an http:// or https:// address with a host, or a path starting with one /, such as "https://tiles.example/{z}/{x}/{y}.png" or "/tiles/{z}/{x}/{y}.png", without credentials, spaces, control characters, backslashes, or # in tile addresses';
const PLACEHOLDERS = "write placeholders as {z}, {x}, {y}, {s}, or {r}, with matching braces";
const PLACEMENT =
  "put {s} only as the host's first label ({s}.tiles.example), and other placeholders in the path or query";

describe("a basemap's settings", () => {
  it("take tile addresses on http(s) hosts and on the page's origin", () => {
    for (const tiles of [
      "https://tiles.example/{z}/{x}/{y}.png",
      "http://localhost:8080/tiles/{z}/{x}/{y}{r}.png",
      "HTTPS://Tiles.Example/{z}/{x}/{y}.png?key=abc&style={r}",
      "https://tiles.example?z={z}&x={x}&y={y}",
      "https://{s}.tiles.example/{z}/{x}/{y}.png",
      "https://[::1]:443/{z}/{x}/{y}.png",
      "https://192.168.0.1/{z}/{y}/{x}/{z}.png",
      "https://xn--bcher-kva.example/{z}/{x}/{y}.png",
      "https://tiles.example/a/../{z}/{x}/{y}.png",
      "/tiles/{z}/./{x}/{y}.png",
      "/tiles/%2E%2e/{z}/{x}/{y}.png",
      "/tiles/.{r}./{z}/{x}/{y}.png",
      "/street-tiles/light/{z}/{x}/{y}{r}.png",
    ])
      expect(
        tilesProblem(tiles, tiles.includes("{s}") ? { subdomains: ["a", "b", "c"] } : {}),
        tiles,
      ).toBeUndefined();
    expect(
      problem(
        valid({
          darkTiles: "/street-tiles/dark/{z}/{x}/{y}{r}.png",
          attribution: {
            text: "© OpenStreetMap contributors",
            url: "https://osm.example/copyright#credit",
          },
          tileSize: 512,
          minZoom: 0,
          maxZoom: 30,
          referrerPolicy: "strict-origin-when-cross-origin",
          crossOrigin: null,
        }),
      ),
    ).toBeUndefined();
    for (const crossOrigin of ["anonymous", "use-credentials", null, undefined])
      expect(problem(valid({ crossOrigin }))).toBeUndefined();
  });

  it("refuse what is not an object, and unknown settings before anything else, at every depth", () => {
    expect(problem("https://tiles.example/{z}/{x}/{y}.png")).toBe(
      "basemap: expected { tiles, attribution }; received a string",
    );
    expect(problem(null)).toBe("basemap: expected { tiles, attribution }; received null");
    // Found before a missing tile address or credit.
    expect(problem({ tilesize: 512 })).toBe(
      'basemap.tilesize: no such option; did you mean "tileSize"?',
    );
    expect(problem({ tiles: 3, attribution: { txt: "©" } })).toBe(
      'basemap.attribution.txt: no such option; did you mean "text"?',
    );
    expect(problem(valid({ zoom: 3 }))).toBe("basemap.zoom: no such option; remove it");
    // Noted rather than refused where the caller notes them, and left out.
    const unknown: [string, string][] = [];
    expect(
      basemapProblem(
        valid({ "tile.size": 512, attribution: { ...credit, link: "/" } }),
        "basemap",
        (at, key) => unknown.push([at, key]),
      ),
    ).toBeUndefined();
    expect(unknown).toEqual([
      ["basemap.tile.size", "tile.size"],
      ["basemap.attribution.link", "link"],
    ]);
  });

  it("require a tile address and the credit's text", () => {
    expect(problem({ attribution: credit })).toBe(
      "basemap.tiles: required: give the tile service's address, with {z}, {x}, and {y}",
    );
    expect(problem({ tiles: "/t/{z}/{x}/{y}.png" })).toBe(
      "basemap.attribution: required: give the credit the tiles' licence asks for, as { text }",
    );
    for (const text of ["", "  ", 3, undefined])
      expect(problem(valid({ attribution: { text } }))).toMatch(
        /^basemap\.attribution\.text: expected the credit's text/,
      );
    expect(problem(valid({ attribution: "© Example" }))).toBe(
      "basemap.attribution: expected { text, url }; received a string",
    );
  });

  it("refuse tile addresses of other forms, without repeating them", () => {
    const secret = "https://user:hunter2@tiles.example/{z}/{x}/{y}.png?key=SECRET";
    const cases: [unknown, string][] = [
      [3, ADDRESS],
      [null, ADDRESS],
      [[], ADDRESS],
      ["", ADDRESS],
      ["https://tiles.example/{z}/{x}.png", "lacks {y}; tile addresses hold {z}, {x}, and {y}"],
      ["https://tiles.example/{z}/{y}.png", "lacks {x}; tile addresses hold {z}, {x}, and {y}"],
      ["https://tiles.example/{x}/{y}.png", "lacks {z}; tile addresses hold {z}, {x}, and {y}"],
      ["https://tiles.example/{z}/{x}/{y}/{style}.png", PLACEHOLDERS],
      ["https://tiles.example/{z}/{x}/{y.png", PLACEHOLDERS],
      ["https://tiles.example/{z}}/{x}/{y}.png", PLACEHOLDERS],
      ["https://tiles.example/{z}/{x}/{y}.png#map", ADDRESS],
      ["//service.example/{z}/{x}/{y}.png", ADDRESS],
      ["///tiles.example/{z}/{x}/{y}.png", ADDRESS],
      ["relative-tiles/{z}/{x}/{y}.png", ADDRESS],
      ["ftp://tiles.example/{z}/{x}/{y}.png", ADDRESS],
      ["javascript:{z}{x}{y}", ADDRESS],
      ["data:image/png,{z}{x}{y}", ADDRESS],
      ["https:/tiles.example/{z}/{x}/{y}.png", ADDRESS],
      [secret, ADDRESS],
      ["https://tiles.example\\{z}/{x}/{y}.png", ADDRESS],
      ["https://tiles.example/{z}/{x}/{y} .png", ADDRESS],
      ["https://tiles.example/{z}/{x}/{y}\n.png", ADDRESS],
      ["https:///{z}/{x}/{y}.png", ADDRESS],
      ["https://?z={z}&x={x}&y={y}", ADDRESS],
      ["https://{z}.tiles.example/{x}/{y}.png", PLACEMENT],
      ["https://tiles.{s}.example/{z}/{x}/{y}.png", PLACEMENT],
      ["https://{s}tiles.example/{z}/{x}/{y}.png", PLACEMENT],
      ["https://tiles.example/{s}/{z}/{x}/{y}.png", PLACEMENT],
      ["https://{s}.tiles.example/{s}/{z}/{x}/{y}.png", PLACEMENT],
      // Both expansions of {r} must keep the address's form.
      ["/{r}/user:password@evil.example/{z}/{x}/{y}.png", ADDRESS],
      ["{r}https://tiles.example/{z}/{x}/{y}.png", ADDRESS],
      ["/{s}/{z}/{x}/{y}.png", PLACEMENT],
    ];
    for (const [tiles, expected] of cases) {
      const found = tilesProblem(tiles, String(tiles).includes("{s}") ? { subdomains: ["a"] } : {});
      expect(found, String(tiles)).toBe(`basemap.tiles: ${expected}`);
    }
    // Messages hold no address, which may carry a key.
    for (const [tiles] of cases) {
      const found = tilesProblem(tiles) ?? "";
      if (typeof tiles === "string" && tiles) expect(found).not.toContain(tiles);
      expect(found).not.toMatch(/SECRET|hunter2/);
    }
    // The dark tiles are checked the same way.
    expect(problem(valid({ darkTiles: "/dark/{z}/{x}.png" }))).toBe(
      "basemap.darkTiles: lacks {y}; tile addresses hold {z}, {x}, and {y}",
    );
  });

  it("say neither an address nor what a placeholder holds", () => {
    for (const [given, path] of [
      [valid({ tiles: "https://tiles.example/{z}/{x}/{y}.png?key={SECRET123}" }), "basemap.tiles"],
      ["https://x/?key=SECRET123", "basemap"],
      [valid({ attribution: "https://x/?key=SECRET123" }), "basemap.attribution"],
      [valid({ darkTiles: ["https://x/?key=SECRET123"] }), "basemap.darkTiles"],
      [
        valid({ attribution: { ...credit, url: "ftp://x/?key=SECRET123" } }),
        "basemap.attribution.url",
      ],
    ] as const) {
      const found = basemapProblem(given);
      expect(found?.path).toBe(path);
      expect(found?.problem).not.toContain("SECRET123");
    }
  });

  it("use the same address message for tile templates and credit links", () => {
    for (const address of [
      null,
      [],
      3,
      "",
      " ",
      "//x.example/?key=SECRET123",
      "relative?key=SECRET123",
      "ftp://x.example/?key=SECRET123",
      "https://a:b@x.example/?key=SECRET123",
      "https:///?key=SECRET123",
      "https://?key=SECRET123",
      "https://x.example/\\?key=SECRET123",
      ...[" ", "\t", "\r", "\n", "\0", "\x7f", "\x85", "\u00a0"].map(
        (space) => `https://x.example/${space}?key=SECRET123`,
      ),
    ]) {
      for (const [given, path] of [
        [valid({ tiles: address }), "basemap.tiles"],
        [valid({ darkTiles: address }), "basemap.darkTiles"],
        [valid({ attribution: { ...credit, url: address } }), "basemap.attribution.url"],
      ] as const) {
        const found = basemapProblem(given);
        expect(found).toEqual({ path, problem: ADDRESS });
        expect(found?.problem).not.toContain("SECRET123");
        if (typeof address === "string" && address.includes("SECRET123"))
          expect(found?.problem).not.toContain(address);
      }
    }
  });

  it("take subdomains only with {s}, as single DNS labels", () => {
    const tiles = "https://{s}.tiles.example/{z}/{x}/{y}.png";
    expect(tilesProblem(tiles)).toBe(
      'basemap.subdomains: required with {s}: list the subdomains it takes, such as ["a", "b", "c"]',
    );
    expect(problem(valid({ darkTiles: tiles }))).toBe(
      'basemap.subdomains: required with {s}: list the subdomains it takes, such as ["a", "b", "c"]',
    );
    expect(tilesProblem(tiles, { subdomains: [] })).toBe(
      'basemap.subdomains: expected a list of subdomains, such as ["a", "b", "c"]; received a list',
    );
    expect(tilesProblem(tiles, { subdomains: "abc" })).toBe(
      'basemap.subdomains: expected a list of subdomains, such as ["a", "b", "c"]; received a string',
    );
    for (const label of ["a.b", "-a", "a_b", "", "a/b", 3, "a".repeat(64)])
      expect(tilesProblem(tiles, { subdomains: ["a", label] }), String(label)).toMatch(
        /^basemap\.subdomains\[1\]: expected a single ASCII DNS label/,
      );
    for (const label of ["a", "A-1", "a".repeat(63), "xn--bcher-kva", "XN--a"])
      expect(tilesProblem(tiles, { subdomains: [label] }), label).toBeUndefined();
    expect(problem(valid({ subdomains: ["a"] }))).toBe(
      "basemap.subdomains: no tile address has {s}; remove subdomains, or start the host with {s}.",
    );
  });

  it("take whole zoom levels from 0 to 30, the lowest not above the highest, and tiles of 256 or 512", () => {
    for (const level of [-1, 31, 1.5, Number.NaN, "3"])
      expect(problem(valid({ minZoom: level }))).toMatch(
        /^basemap\.minZoom: expected a whole level from 0 to 30/,
      );
    expect(problem(valid({ maxZoom: 40 }))).toBe(
      "basemap.maxZoom: expected a whole level from 0 to 30; received 40",
    );
    expect(problem(valid({ minZoom: 10, maxZoom: 9 }))).toBe(
      "basemap.maxZoom: expected minZoom (10) or more; received 9",
    );
    expect(problem(valid({ maxZoom: 9 }))).toBeUndefined();
    expect(problem(valid({ minZoom: 23 }))).toBe(
      "basemap.minZoom: 23 is above the default maxZoom, 22; give maxZoom too",
    );
    expect(problem(valid({ minZoom: 23, maxZoom: 23 }))).toBeUndefined();
    expect(problem(valid({ tileSize: 300 }))).toBe(
      "basemap.tileSize: expected 256 or 512; received 300",
    );
  });

  it("keep the closest opening fit inside the service's levels, including the defaults", () => {
    for (const fitMaxZoom of [null, 2.5, "2", -1, 23])
      expect(problem(valid({ fitMaxZoom }))).toMatch(/^basemap\.fitMaxZoom:/);
    for (const fitMaxZoom of [2, 4])
      expect(problem(valid({ minZoom: 2, maxZoom: 4, fitMaxZoom }))).toBeUndefined();
    for (const fitMaxZoom of [1, 5])
      expect(problem(valid({ minZoom: 2, maxZoom: 4, fitMaxZoom }))).toBe(
        `basemap.fitMaxZoom: ${fitMaxZoom} is outside the tile range; use a level from minZoom (2) to maxZoom (4)`,
      );
  });

  it("take referrer policies and CORS modes as HTML has them", () => {
    expect(problem(valid({ referrerPolicy: "never" }))).toBe(
      'basemap.referrerPolicy: expected a referrer policy, such as "strict-origin-when-cross-origin"; received "never"',
    );
    expect(problem(valid({ referrerPolicy: "" }))).toMatch(/^basemap\.referrerPolicy:/);
    expect(problem(valid({ crossOrigin: "" }))).toBe(
      'basemap.crossOrigin: expected "anonymous", "use-credentials", or null; received a blank string',
    );
    expect(problem(valid({ crossOrigin: false }))).toMatch(/^basemap\.crossOrigin:/);
  });

  it("refuse a credit's link of other forms, which may have a fragment", () => {
    const linked = (url: unknown) => problem(valid({ attribution: { ...credit, url } }));
    expect(linked("/licence#tiles")).toBeUndefined();
    expect(linked("https://osm.example/copyright")).toBeUndefined();
    for (const url of [
      "https://xn--bcher-kva.example/licence#credit",
      "https://[2001:db8::1]:8443/licence",
      "/tiles/../licence#credit",
      "https://osm.example/credit?contact=maps@example.com",
    ])
      expect(linked(url), url).toBeUndefined();
    expect(linked("javascript:alert(1)")).toBe(`basemap.attribution.url: ${ADDRESS}`);
    expect(linked("https://a:b@osm.example/")).toBe(`basemap.attribution.url: ${ADDRESS}`);
  });
});

describe("a basemap's source", () => {
  it("fills in the defaults, and keeps none of the caller's objects", () => {
    const subdomains = ["a", "b"];
    const attribution = { text: "© E", url: "/licence" };
    const spec: BasemapSpec = {
      tiles: "https://{s}.tiles.example/{z}/{x}/{y}.png",
      attribution,
      subdomains,
    };
    const source = tileSource(spec);
    expect(source).toEqual({
      tiles: spec.tiles,
      darkTiles: spec.tiles,
      attribution: { text: "© E", url: "/licence" },
      tileSize: 256,
      minZoom: 0,
      maxZoom: 22,
      subdomains: ["a", "b"],
      referrerPolicy: undefined,
      crossOrigin: "anonymous",
    });
    subdomains.push("c");
    attribution.text = "changed";
    expect(source.subdomains).toEqual(["a", "b"]);
    expect(source.attribution.text).toBe("© E");
    expect(Object.isFrozen(source) && Object.isFrozen(source.subdomains)).toBe(true);
    // No CORS request is a choice of its own, not the default.
    expect(tileSource({ ...spec, crossOrigin: null }).crossOrigin).toBeNull();
  });
});
