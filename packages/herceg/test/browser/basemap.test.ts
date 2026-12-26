// A mounted chart with a street map (`basemap`), over the test tile service
// (test/fixtures/tile-server.ts, served at /tiles/ by the browser tests'
// server): tiles drawn under the marks in SVG and on a canvas where Web
// Mercator puts them, with the credit; the theme's tiles; exports leaving
// the base out; a source that fails told of once, on a plain ground, and
// asked for no more; the credit kept clear and usable; the chart's budget;
// and nothing asked for before a chart opts in or after it is destroyed.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { type ChartOptions, createChart, forgetChecks } from "../../src/dom/chart.ts";
import type { Chart } from "../../src/dom/handle.ts";
import { Toolbar } from "../../src/dom/toolbar.ts";
import { Tooltip } from "../../src/dom/tooltip.ts";
import { DID_NOT_LOAD } from "../../src/geo/basemap.ts";
import { renderToImage } from "../../src/image.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { line } from "../../src/marks/line.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import type { BasemapSpec } from "../../src/spec/spec.ts";
import { mount as mountFragment, unmount } from "../../src/web/mount.ts";
import { cellAt, readTilePixel } from "../fixtures/tile-colors.ts";
import { contractTest } from "../helpers/contracts.ts";
import { MOUSE, modelOf } from "./helpers.ts";

const CREDIT = "https://cartographers.test/copyright";
const basemap: BasemapSpec = {
  tiles: "/tiles/light/{z}/{x}/{y}{r}.png",
  darkTiles: "/tiles/dark/{z}/{x}/{y}{r}.png",
  attribution: { text: "© Test cartographers", url: CREDIT },
};
/** Novi's two shops, as rings whose middles show the street map under them. */
const SHOPS = { lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] };
const RADIUS = 6;
// Magenta rings, which no tile's cells are near (test/fixtures/tile-colors.ts).
const shops = () =>
  geopoint(table(SHOPS), {
    longitude: "lon",
    latitude: "lat",
    radius: RADIUS,
    fillOpacity: 0,
    stroke: "#ff00ff",
    strokeWidth: 3,
  });
/** Whether a canvas pixel is of a shop's ring. */
const ringed = ([r, g, b]: number[]) => r! > 200 && g! < 80 && b! > 200;

const charts: Chart[] = [];
const hosts: HTMLElement[] = [];
const mount = (options: ChartOptions, size = "width:480px;height:300px") => {
  const element = document.createElement("div");
  element.style.cssText = size;
  document.body.append(element);
  hosts.push(element);
  const chart = createChart(element, { animation: false, locale: "en-US", ...options });
  charts.push(chart);
  return chart;
};
afterEach(() => {
  forgetChecks();
  for (const chart of charts.splice(0)) chart.destroy();
  for (const host of hosts.splice(0)) host.remove();
});
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const drawnTexts = (chart: Chart) =>
  [...chart.root.querySelectorAll("svg text")].map((text) => text.textContent).join(" ");
const described = (chart: Chart) =>
  document.getElementById(chart.root.getAttribute("aria-describedby")!)?.textContent ?? "";
const credit = (chart: Chart) =>
  [...chart.root.querySelectorAll<HTMLDivElement>(":scope > div")].find((div) =>
    /cartographers|did not load/.test(div.textContent ?? ""),
  );
const svgTiles = (chart: Chart) => [
  ...chart.root.querySelectorAll<SVGImageElement>('g[data-kind="basemap"] image'),
];

// Every image the page is asked to load, with the image's settings then.
const loaded: { url: string; crossOrigin: string | null; referrerPolicy: string }[] = [];
let restoreSource: (() => void) | undefined;
beforeAll(() => {
  // The test server's modules alone fill the browser's default 250 entries.
  performance.setResourceTimingBufferSize(1e6);
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...source,
    set(this: HTMLImageElement, value: string) {
      loaded.push({
        url: String(value),
        crossOrigin: this.crossOrigin,
        referrerPolicy: this.referrerPolicy,
      });
      source.set!.call(this, value);
    },
  });
  restoreSource = () => Object.defineProperty(HTMLImageElement.prototype, "src", source);
});
afterAll(() => restoreSource?.());
/**
 * What the browser asked for (whatever asked) from the time `since` on. By
 * when each request started, not by how many there were: one an earlier test
 * left is listed once answered, among those that started around it.
 */
const resources = (since = 0) =>
  performance.getEntriesByType("resource").filter(({ startTime }) => startTime >= since);
/** The requests of `resources` for the tile service. */
const requests = (kind = "", since = 0) =>
  resources(since)
    .map(({ name }) => new URL(name).pathname)
    .filter((path) => path.startsWith(`/tiles/${kind}`));

/** The pixel of the chart's canvas at (x, y) of its root. */
function canvasPixel(chart: Chart, x: number, y: number): number[] {
  const canvas = chart.root.querySelector("canvas")!;
  const ratio = canvas.width / chart.root.clientWidth;
  const context = canvas.getContext("2d")!;
  return [...context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data];
}

/** Where the chart drew shop `row`. */
const shopAt = (chart: Chart, row: number) => {
  const { px, py } = modelOf(chart).inspectItem(JSON.stringify([0, row]))!.points[0]!;
  return { x: px, y: py };
};

/** The level of the tiles last asked for. */
const lastLevel = () =>
  Number(
    /\/tiles\/\w+\/(\d+)\//.exec(
      loaded.findLast(({ url }) => url.includes("/tiles/"))?.url ?? "",
    )?.[1],
  );

/**
 * Whether the canvas shows, at shop `row`'s middle, the cell of a tile of
 * level `z` Web Mercator puts there (within a fifth of a cell, at edges).
 */
function showsTileAt(chart: Chart, row: number, z: number, dark = false): boolean {
  const { x, y } = shopAt(chart, row);
  return showsCell(chart, x, y, SHOPS.lon[row]!, SHOPS.lat[row]!, z, dark);
}

/** Whether the canvas shows, at (x, y), the cell of a tile of level `z` Web Mercator puts at a longitude and latitude. */
function showsCell(
  chart: Chart,
  x: number,
  y: number,
  longitude: number,
  latitude: number,
  z: number,
  dark = false,
): boolean {
  const read = readTilePixel(canvasPixel(chart, x, y));
  if (!read || read.z !== z % 4 || read.dark !== dark) return false;
  const near = (value: number, cell: number) =>
    [value - 0.2, value, value + 0.2].some((one) => Math.floor(one) % 16 === cell);
  const exact = cellAt(longitude, latitude, z);
  return near(exact.x, read.column) && near(exact.y, read.row);
}

describe("a mounted chart with a basemap", () => {
  contractTest(
    "basemap.live",
    async () => {
      const chart = mount({ marks: [shops()], basemap });
      await chart.ready;
      // SVG: each tile an image after the plot's background and before the marks.
      await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
      const group = chart.root.querySelector('g[data-kind="basemap"]')!;
      expect(group.getAttribute("clip-path")).toMatch(/^url\(#.+\)$/);
      expect(group.getAttribute("pointer-events")).toBe("none");
      const marks = chart.root.querySelector('[data-kind="geopoint"], [data-mark]');
      if (marks)
        expect(
          group.compareDocumentPosition(marks) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      for (const image of svgTiles(chart)) {
        expect(new URL(image.getAttribute("href")!).pathname).toMatch(
          /^\/tiles\/light\/\d+\/\d+\/\d+\.png$/,
        );
        expect(image.getAttribute("crossorigin")).toBe("anonymous");
        expect(image.hasAttribute("referrerpolicy")).toBe(false);
      }
      // Each tile loaded once, through an image with the source's settings.
      const asked = loaded.filter(({ url }) => url.includes("/tiles/light/"));
      expect(new Set(asked.map(({ url }) => url)).size).toBe(asked.length);
      expect(asked.every(({ crossOrigin }) => crossOrigin === "anonymous")).toBe(true);
      // The credit: the source's text, linked as every herceg link.
      const box = credit(chart)!;
      expect(box.textContent).toBe("© Test cartographers");
      const link = box.querySelector("a")!;
      expect([link.href, link.target, link.rel]).toEqual([CREDIT, "_blank", "noopener noreferrer"]);
      // On a canvas: the cell under each shop is the one Web Mercator puts there.
      // Every tile asked for has arrived first, or a slow one would read as
      // the canvas asking again.
      await expect
        .poll(
          () =>
            new Set(requests("light/")).size >=
            new Set(asked.map(({ url }) => new URL(url).pathname)).size,
          { timeout: 5000 },
        )
        .toBe(true);
      const before = requests().length;
      chart.update({ renderer: "canvas" });
      chart.render();
      expect(svgTiles(chart)).toEqual([]);
      await expect.poll(() => showsTileAt(chart, 0, lastLevel()), { timeout: 5000 }).toBe(true);
      expect(showsTileAt(chart, 1, lastLevel())).toBe(true);
      // The tiles loaded for SVG serve the canvas: none asked for again.
      expect(requests().length).toBe(before);
      // The shops' rings are drawn over the tiles.
      const { x, y } = shopAt(chart, 0);
      expect(ringed(canvasPixel(chart, x + RADIUS, y))).toBe(true);
    },
    "draws tiles under the marks in SVG and on a canvas, where Web Mercator puts them",
  );

  contractTest(
    "basemap.live.view",
    async () => {
      const chart = mount({
        marks: [shops()],
        basemap,
        renderer: "canvas",
        interaction: { zoom: true },
      });
      await chart.ready;
      await expect.poll(() => showsTileAt(chart, 0, lastLevel()), { timeout: 5000 }).toBe(true);
      const whole = lastLevel();
      // The map's plane, and shop 0 on it.
      const plane = modelOf(chart).items!.panels[0]!.result.plane!;
      const [x0, x1] = plane.x.domain as [number, number];
      const [y0, y1] = plane.y.domain as [number, number];
      const { x, y } = shopAt(chart, 0);
      const [cx, cy] = [plane.x.invert(x), plane.y.invert(y)];
      const [w, h] = [x1 - x0, y1 - y0];
      // A fractional zoom around shop 0, then a pan, then the whole map again.
      for (const [dx, dy, by] of [
        [0, 0, 0.37],
        [0.06, -0.04, 0.37],
        [-0.1, 0.05, 0.21],
      ] as const) {
        chart.setViewport({
          x: [cx + (dx - by / 2) * w, cx + (dx + by / 2) * w],
          y: [cy + (dy - by / 2) * h, cy + (dy + by / 2) * h],
        });
        chart.render();
        await expect
          .poll(() => lastLevel() > whole && showsTileAt(chart, 0, lastLevel()), { timeout: 5000 })
          .toBe(true);
      }
      chart.setViewport({ x: [x0, x1], y: [y0, y1] });
      chart.render();
      await expect
        .poll(() => showsTileAt(chart, 0, whole) && showsTileAt(chart, 1, whole), { timeout: 5000 })
        .toBe(true);
    },
    "follows the view: zoom, pan, and reset show the cells under the shops",
  );

  it("meets the last column and the first at the antimeridian, under points and polygons on both sides", async () => {
    // Fiji's antimeridian in the middle of the map: a ring and an island
    // either side of it, the islands' middles left clear for the tiles.
    const POINTS = { lon: [179.4, -179.4], lat: [-17.2, -17.2] };
    const ISLANDS = [
      [178.4, 179],
      [-179, -178.4],
    ] as const;
    const [SOUTH, NORTH] = [-18.8, -18];
    const islands = fromGeoJSON({
      type: "FeatureCollection",
      features: ISLANDS.map(([west, east], index) => ({
        type: "Feature",
        properties: { name: `island ${index}` },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [west, SOUTH],
              [east, SOUTH],
              [east, NORTH],
              [west, NORTH],
              [west, SOUTH],
            ],
          ],
        },
      })),
    });
    const ring = { fillOpacity: 0, stroke: "#ff00ff", strokeWidth: 4 };
    const since = performance.now();
    const chart = mount({
      marks: [
        geopoint(table(POINTS), { longitude: "lon", latitude: "lat", radius: RADIUS, ...ring }),
        geoshape(islands, ring),
      ],
      projection: {
        type: "mercator",
        centralMeridian: 180,
        fit: [
          [178, -19.5],
          [-178, -16.5],
        ],
      },
      basemap,
      renderer: "canvas",
    });
    await chart.ready;
    // Where a longitude and latitude are drawn, from the two points: Web
    // Mercator is linear in cells of tiles, east of the antimeridian
    // continuing past the world's last column.
    const at = (longitude: number, latitude: number, z: number) => {
      const across = 2 ** z * 8;
      const cell = (lon: number, lat: number) => {
        const { x, y } = cellAt(lon, lat, z);
        return { x: lon < 0 ? x + across : x, y };
      };
      const [east, west] = [shopAt(chart, 0), shopAt(chart, 1)];
      const [from, to] = [
        cell(POINTS.lon[0]!, POINTS.lat[0]!),
        cell(POINTS.lon[1]!, POINTS.lat[1]!),
      ];
      const scale = (west.x - east.x) / (to.x - from.x);
      const here = cell(longitude, latitude);
      return { x: east.x + (here.x - from.x) * scale, y: east.y + (here.y - from.y) * scale };
    };
    const middle = (NORTH + SOUTH) / 2;
    const showsAll = () => {
      const z = lastLevel();
      if (!(z > 0)) return false;
      for (const row of [0, 1]) {
        const { x, y } = shopAt(chart, row);
        if (!showsCell(chart, x, y, POINTS.lon[row]!, POINTS.lat[row]!, z)) return false;
      }
      return ISLANDS.every(([west, east]) => {
        const inside = at((west + east) / 2, middle, z);
        const edge = at(west, middle, z);
        return (
          showsCell(chart, inside.x, inside.y, (west + east) / 2, middle, z) &&
          ringed(canvasPixel(chart, edge.x, edge.y))
        );
      });
    };
    await expect.poll(showsAll, { timeout: 5000 }).toBe(true);
    const z = lastLevel();
    // Both sides of the world's edge were asked for: its last column and its first.
    const columns = new Set(requests("light/", since).map((path) => path.split("/")[4]));
    expect(columns.has(String(2 ** z - 1)) && columns.has("0")).toBe(true);
    // Panned east and west, the antimeridian moving across the plot.
    const plane = modelOf(chart).items!.panels[0]!.result.plane!;
    const [x0, x1] = plane.x.domain as [number, number];
    const y = plane.y.domain as [number, number];
    for (const by of [0.05, -0.05]) {
      chart.setViewport({ x: [x0 + by * (x1 - x0), x1 + by * (x1 - x0)], y });
      chart.render();
      await expect.poll(showsAll, { timeout: 5000 }).toBe(true);
    }
    // In SVG: the last column's images end where the first column's begin.
    chart.update({ renderer: "svg" });
    chart.render();
    await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
    const edges = (column: number, side: "left" | "right") =>
      svgTiles(chart)
        .filter((image) => image.getAttribute("href")!.split("/")[6] === String(column))
        .map((image) => {
          const x = Number(image.getAttribute("x"));
          return side === "left" ? x : x + Number(image.getAttribute("width"));
        });
    const last = new Set(edges(2 ** lastLevel() - 1, "right"));
    expect(last.size).toBe(1);
    expect(new Set(edges(0, "left"))).toEqual(last);
  });

  it("shows the dark tiles under a dark theme, and resizes", async () => {
    const chart = mount({ marks: [shops()], basemap, renderer: "canvas" });
    await chart.ready;
    await expect.poll(() => showsTileAt(chart, 0, lastLevel()), { timeout: 5000 }).toBe(true);
    chart.update({ theme: "dark" });
    chart.render();
    await expect.poll(() => showsTileAt(chart, 0, lastLevel(), true), { timeout: 5000 }).toBe(true);
    expect(requests("dark/").length).toBeGreaterThan(0);
    chart.root.parentElement!.style.width = "620px";
    await expect
      .poll(() => chart.root.clientWidth === 620 && showsTileAt(chart, 1, lastLevel(), true), {
        timeout: 5000,
      })
      .toBe(true);
    // The credit stays below the plot and readable on the dark surface.
    const { plot } = modelOf(chart).items!.panels[0]!;
    expect(credit(chart)!.offsetTop).toBeCloseTo(plot.y + plot.height, 0);
    const { color, backgroundColor } = getComputedStyle(credit(chart)!);
    expect(color).not.toBe(backgroundColor);
  });

  it("chooses tiles for the screen's density again when it alone changes", async () => {
    // The screen the window is on, which a test cannot move: its density,
    // and the media query the chart watches it with.
    let ratio = 1;
    const listeners = new Set<() => void>();
    const { matchMedia } = window;
    const density = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => ratio });
    window.matchMedia = (query: string) => {
      if (!query.startsWith("(resolution:")) return matchMedia.call(window, query);
      return {
        matches: query === `(resolution: ${ratio}dppx)`,
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      } as unknown as MediaQueryList;
    };
    try {
      const chart = mount({ marks: [shops()], basemap });
      await chart.ready;
      await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
      expect(svgTiles(chart).every((image) => !image.getAttribute("href")!.includes("@2x"))).toBe(
        true,
      );
      expect(listeners.size).toBe(1);
      ratio = 2;
      for (const listener of [...listeners]) listener();
      await expect
        .poll(
          () =>
            svgTiles(chart).length > 0 &&
            svgTiles(chart).every((image) => image.getAttribute("href")!.endsWith("@2x.png")),
          { timeout: 5000 },
        )
        .toBe(true);
      // The chart watches the new density, and no longer the old.
      expect(listeners.size).toBe(1);
      chart.destroy();
      expect(listeners.size).toBe(0);
    } finally {
      window.matchMedia = matchMedia;
      if (density) Object.defineProperty(window, "devicePixelRatio", density);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
    }
  });

  it("exports leave the base out and report it; the live chart does not say it is omitted", async () => {
    const chart = mount({ marks: [shops()], basemap, omissionCaption: true });
    await chart.ready;
    await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
    await frame();
    expect(drawnTexts(chart)).not.toContain("Base map omitted.");
    expect(described(chart)).not.toContain("Base map omitted.");
    expect(chart.getOmissions()).not.toHaveProperty("omittedLayers");
    const report = { ...chart.getOmissions(), omittedLayers: ["basemap"] };
    const svg = renderToSVG(chart, { report: true });
    expect(svg.reports).toEqual([report]);
    expect(svg.output).not.toMatch(/<image|\/tiles\//);
    expect(svg.output).toContain("Base map omitted.");
    expect(chart.toSVG()).not.toMatch(/<image|\/tiles\//);
    const image = await renderToImage(chart, { report: true });
    expect(image.reports).toEqual([report]);
    const pdf = renderToPDF([chart, { width: 300, height: 200, marks: [shops()] }], {
      report: true,
    });
    expect(pdf.reports.map((one) => one.omittedLayers)).toEqual([["basemap"], undefined]);
    // The live chart is as it was: its tiles, its description.
    expect(svgTiles(chart).length).toBeGreaterThan(0);
    expect(described(chart)).not.toContain("Base map omitted.");
  });

  it("exports a zoomed map as shown, leaving its view as it was", async () => {
    const chart = mount({ marks: [shops()], basemap, interaction: { zoom: true } });
    await chart.ready;
    const whole = chart.toSVG();
    chart.setViewport({ x: [0.26, 0.3], y: [0.8, 0.86] });
    const view = chart.getViewport();
    const revision = chart.viewRevision;
    const zoomed = chart.toSVG();
    expect(zoomed).not.toBe(whole);
    expect(renderToSVG(chart, { report: true }).reports[0]!.omittedLayers).toEqual(["basemap"]);
    await renderToImage(chart);
    expect(chart.getViewport()).toEqual(view);
    expect(chart.viewRevision).toBe(revision);
    expect(chart.toSVG()).toBe(zoomed);
  });

  contractTest(
    "basemap.failure",
    async () => {
      const errors: ChartError[] = [];
      const heard: ChartError[] = [];
      const since = performance.now();
      const chart = mount({
        marks: [shops()],
        basemap: { ...basemap, tiles: "/tiles/missing/{z}/{x}/{y}.png" },
        renderer: "canvas",
        interaction: { zoom: true },
        onError: (error) => errors.push(error),
      });
      chart.on("error", ({ error }) => heard.push(error));
      await chart.ready;
      await expect.poll(() => credit(chart)?.textContent, { timeout: 5000 }).toBe(DID_NOT_LOAD);
      const { plot } = modelOf(chart).items!.panels[0]!;
      expect(credit(chart)!.offsetTop).toBeCloseTo(plot.y + plot.height, 0);
      expect(errors.map(({ code, phase, path }) => [code, phase, path])).toEqual([
        ["load-failed", "load", "basemap.tiles"],
      ]);
      expect(heard).toEqual(errors);
      expect(errors[0]!.message).toMatch(
        /^chart basemap\.tiles: street-map tiles could not be loaded; /,
      );
      expect(errors[0]!.message).not.toContain("/tiles/");
      // Said once in the description (which is written at most once a second);
      // the shops are drawn, on the plot's own ground.
      await expect
        .poll(() => described(chart).split(DID_NOT_LOAD).length, { timeout: 3000 })
        .toBe(2);
      const { x, y } = shopAt(chart, 0);
      expect(readTilePixel(canvasPixel(chart, x, y))).toBeUndefined();
      expect(ringed(canvasPixel(chart, x + RADIUS, y))).toBe(true);
      // Its first view failed whole: panning and zooming ask for nothing more.
      const asked = requests("missing/", since).length;
      expect(asked).toBeGreaterThan(0);
      for (const [a, b] of [
        [0.1, 0.4],
        [0.5, 0.7],
        [0.2, 0.25],
      ] as const) {
        chart.setViewport({ x: [a, b], y: [a, b] });
        chart.render();
        await frame();
      }
      await wait(300);
      expect(requests("missing/", since).length).toBe(asked);
      expect(errors).toHaveLength(1);
      expect(described(chart).split(DID_NOT_LOAD)).toHaveLength(2);
      // Other settings start afresh, and load.
      chart.update({ basemap });
      chart.render();
      await expect
        .poll(() => credit(chart)?.textContent, { timeout: 5000 })
        .toBe("© Test cartographers");
      await expect
        .poll(() => described(chart).includes(DID_NOT_LOAD), { timeout: 5000 })
        .toBe(false);
    },
    "tells once of a source that fails, keeps the marks on a plain ground, and asks it for no more",
  );

  it("tells of images that do not decode as of images that do not load, and of the dark source apart", async () => {
    const errors: ChartError[] = [];
    const chart = mount({
      marks: [shops()],
      basemap: { ...basemap, darkTiles: "/tiles/broken/{z}/{x}/{y}.png" },
      theme: "dark",
      onError: (error) => errors.push(error),
    });
    await chart.ready;
    await expect.poll(() => errors.length, { timeout: 5000 }).toBe(1);
    expect(errors[0]!.path).toBe("basemap.darkTiles");
    // Told before the frame that writes the notice in the credit's place.
    await expect.poll(() => credit(chart)?.textContent, { timeout: 5000 }).toBe(DID_NOT_LOAD);
    // The light theme's source loads.
    chart.update({ theme: "light" });
    chart.render();
    await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(credit(chart)!.textContent).toBe("© Test cartographers");
    expect(errors).toHaveLength(1);
  });

  contractTest(
    "basemap.failure.web",
    async () => {
      const element = document.createElement("div");
      element.id = "tiled";
      element.style.cssText = "width:400px;height:260px";
      const template = document.createElement("template");
      template.setAttribute("data-herceg-payload", "");
      template.content.textContent = JSON.stringify({
        protocol: 1,
        kind: "chart",
        buffers: [],
        spec: {
          data: { shops: { columns: SHOPS } },
          basemap: { ...basemap, tiles: "/tiles/missing/{z}/{x}/{y}.png" },
          marks: [{ type: "geopoint", data: "shops", longitude: "lon", latitude: "lat" }],
        },
      });
      element.append(template);
      document.body.append(element);
      const heard: CustomEvent[] = [];
      const listen = (event: Event) => {
        event.preventDefault();
        heard.push(event as CustomEvent);
      };
      document.addEventListener("herceg:error", listen);
      try {
        await mountFragment(element);
        await expect.poll(() => heard.length, { timeout: 5000 }).toBe(1);
        expect(heard[0]!.detail).toEqual({
          id: "tiled",
          error: expect.objectContaining({
            code: "load-failed",
            phase: "load",
            path: "basemap.tiles",
          }),
        });
      } finally {
        document.removeEventListener("herceg:error", listen);
        unmount(element);
        element.remove();
      }
    },
    "tells a fragment's page of a failed source (herceg:error), drawing on",
  );

  contractTest(
    "basemap.requests.settings",
    async () => {
      const chart = mount({
        marks: [shops()],
        basemap: { ...basemap, referrerPolicy: "no-referrer", crossOrigin: "use-credentials" },
      });
      await chart.ready;
      await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
      for (const image of svgTiles(chart)) {
        expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
        expect(image.getAttribute("crossorigin")).toBe("use-credentials");
      }
      const asked = loaded
        .filter(({ url }) => url.includes("/tiles/light/"))
        .slice(-svgTiles(chart).length);
      for (const one of asked)
        expect([one.crossOrigin, one.referrerPolicy]).toEqual(["use-credentials", "no-referrer"]);
      // Without CORS (null): neither the images nor the SVG ask for it.
      chart.update({ basemap: { ...basemap, crossOrigin: null } });
      chart.render();
      await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
      for (const image of svgTiles(chart)) expect(image.hasAttribute("crossorigin")).toBe(false);
      expect(loaded.at(-1)!.crossOrigin).toBeNull();
    },
    "sets the source's referrer policy and CORS mode on every tile image",
  );

  contractTest(
    "basemap.credit.keyboard",
    async () => {
      const chart = mount({ marks: [shops()], basemap, interaction: { zoom: true } });
      await chart.ready;
      await expect.poll(() => credit(chart)?.querySelector("a"), { timeout: 5000 }).toBeTruthy();
      const link = credit(chart)!.querySelector("a")!;
      expect(link.tabIndex).toBe(0);
      expect(getComputedStyle(credit(chart)!).pointerEvents).toBe("none");
      expect(getComputedStyle(link).pointerEvents).toBe("auto");
      const chartKeys: string[] = [];
      chart.root.addEventListener("keydown", (event) => chartKeys.push(event.key));
      const opened: string[] = [];
      const keep = (event: Event) => {
        if ((event.target as Element).closest?.("a") === link) {
          opened.push(link.href);
          event.preventDefault();
        }
      };
      document.addEventListener("click", keep, true);
      try {
        link.focus();
        expect(document.activeElement).toBe(link);
        const view = chart.getViewport();
        for (const key of ["Enter", "+", "ArrowLeft"])
          link.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        link.click();
        link.dispatchEvent(
          new WheelEvent("wheel", { deltaY: -200, bubbles: true, cancelable: true }),
        );
        await frame();
        expect(chartKeys).toEqual([]);
        expect(opened).toEqual([CREDIT]);
        expect(chart.getViewport()).toEqual(view);
      } finally {
        document.removeEventListener("click", keep, true);
      }
    },
    "keeps the credit usable: a link the keyboard reaches whose presses are not the map's",
  );

  contractTest(
    "basemap.credit.clear",
    async () => {
      // A long credit in a narrow chart: it spans the plot's foot, where the toolbar sits.
      const chart = mount(
        {
          marks: [shops()],
          basemap: {
            ...basemap,
            attribution: {
              text: "© Test cartographers and the many contributors to their open street data",
              url: CREDIT,
            },
          },
          interaction: { zoom: true },
        },
        "width:300px;height:260px",
      );
      await chart.ready;
      await expect
        .poll(() => credit(chart)?.textContent, { timeout: 5000 })
        .toContain("contributors");
      const box = credit(chart)!.getBoundingClientRect();
      const overlaps = (other: DOMRect) =>
        other.width > 0 &&
        other.left < box.right &&
        other.right > box.left &&
        other.top < box.bottom &&
        other.bottom > box.top;
      // The toolbar shows with the pointer over the chart.
      chart.root.dispatchEvent(new PointerEvent("pointerenter", { pointerId: MOUSE }));
      const toolbar = chart.root.querySelector<HTMLElement>('[role="toolbar"]')!;
      await expect.poll(() => toolbar.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(overlaps(toolbar.getBoundingClientRect())).toBe(false);
      // The pointer on the shop nearest the credit, which its tooltip would cover.
      const rect = chart.root.getBoundingClientRect();
      const { x, y } = shopAt(chart, 1);
      for (const dy of [0, 1])
        chart.root.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: rect.left + x,
            clientY: rect.top + y + dy,
            pointerId: MOUSE,
            isPrimary: true,
          }),
        );
      const tooltip = () =>
        [...chart.root.querySelectorAll<HTMLElement>(":scope > div[aria-hidden]")].find(
          (div) => div.style.display === "block",
        );
      await expect.poll(() => tooltip(), { timeout: 5000 }).toBeTruthy();
      expect(overlaps(tooltip()!.getBoundingClientRect())).toBe(false);
    },
    "keeps tooltips and the toolbar off the credit",
  );

  contractTest(
    "basemap.credit.room",
    async () => {
      const errors: ChartError[] = [];
      const chart = mount(
        {
          marks: [shops()],
          basemap: { ...basemap, attribution: { text: "© Test cartographers ".repeat(12) } },
          onError: (error) => errors.push(error),
        },
        "width:120px;height:60px",
      );
      await chart.ready;
      await expect.poll(() => errors.length, { timeout: 5000 }).toBe(1);
      expect([errors[0]!.code, errors[0]!.path]).toEqual(["layout-failed", "basemap.attribution"]);
      await wait(200);
      expect(svgTiles(chart)).toEqual([]);
      chart.render();
      await frame();
      expect(errors).toHaveLength(1);
    },
    "shows no tiles where the credit does not fit, and tells so once",
  );

  it("shows no tiles of a source taking over from one that failed where its credit does not fit", async () => {
    const errors: ChartError[] = [];
    const size = "width:220px;height:120px";
    const chart = mount(
      {
        marks: [shops()],
        basemap: { ...basemap, tiles: "/tiles/missing/{z}/{x}/{y}.png" },
        onError: (error) => errors.push(error),
      },
      size,
    );
    await chart.ready;
    await expect.poll(() => credit(chart)?.textContent, { timeout: 5000 }).toBe(DID_NOT_LOAD);
    // A source that loads, with a credit longer than the failure's words, which does not fit.
    chart.update({
      basemap: { ...basemap, attribution: { text: "© Test cartographers ".repeat(12) } },
    });
    chart.render();
    await expect.poll(() => errors.at(-1)?.path, { timeout: 5000 }).toBe("basemap.attribution");
    await wait(300);
    expect(svgTiles(chart)).toEqual([]);
    expect(getComputedStyle(credit(chart)!).visibility).toBe("hidden");
  });

  it("shows the dark tiles where only the light ones failed, though the failure's notice has no room", async () => {
    const chart = mount(
      {
        marks: [shops()],
        basemap: {
          ...basemap,
          tiles: "/tiles/missing/{z}/{x}/{y}.png",
          attribution: { text: "© X" },
        },
      },
      "width:120px;height:120px",
    );
    await chart.ready;
    await expect.poll(() => credit(chart)?.textContent, { timeout: 5000 }).toBe(DID_NOT_LOAD);
    expect(getComputedStyle(credit(chart)!).visibility).toBe("visible");
    // Too short for the notice, not for the credit; and dark, whose tiles load.
    chart.root.parentElement!.style.height = "48px";
    chart.update({ theme: "dark" });
    chart.render();
    await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(svgTiles(chart).every((image) => image.getAttribute("href")!.includes("/dark/"))).toBe(
      true,
    );
    const shown = [...chart.root.querySelectorAll<HTMLElement>(":scope > div")].find(
      (div) => div.textContent === "© X",
    );
    expect(shown && getComputedStyle(shown).visibility).toBe("visible");
  });

  it("chooses the tiles for the surface the chart is drawn on, not its text", async () => {
    // Mid-grey text, which reads as light, on the light theme's white.
    const chart = mount({
      marks: [shops()],
      basemap,
      theme: { extends: "light", tokens: { text: "#767676" } },
    });
    await chart.ready;
    await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(svgTiles(chart).every((image) => image.getAttribute("href")!.includes("/light/"))).toBe(
      true,
    );
  });

  it("keeps the credit's link, and the keyboard on it, as the chart resizes and changes theme", async () => {
    const chart = mount({ marks: [shops()], basemap });
    await chart.ready;
    await expect.poll(() => credit(chart)?.querySelector("a"), { timeout: 5000 }).toBeTruthy();
    const link = credit(chart)!.querySelector("a")!;
    link.focus();
    chart.root.parentElement!.style.width = "560px";
    await expect.poll(() => chart.root.clientWidth, { timeout: 5000 }).toBe(560);
    chart.update({ theme: "dark" });
    chart.render();
    await frame();
    expect(credit(chart)!.querySelector("a")).toBe(link);
    expect(document.activeElement).toBe(link);
  });

  it("loads an absolute source in a page of no origin (a saved file, a sandboxed frame), and no root path", async () => {
    const own = Object.getOwnPropertyDescriptor(window, "origin");
    const origin = location.origin;
    Object.defineProperty(window, "origin", { configurable: true, get: () => "null" });
    try {
      const errors: ChartError[] = [];
      const { darkTiles: _, ...light } = basemap;
      const absolute = { ...light, tiles: `${origin}${basemap.tiles}` };
      const chart = mount({
        marks: [shops()],
        basemap: absolute,
        onError: (error) => errors.push(error),
      });
      await chart.ready;
      await expect.poll(() => svgTiles(chart).length, { timeout: 5000 }).toBeGreaterThan(0);
      expect(credit(chart)!.querySelector("a")?.href).toBe(CREDIT);
      expect(errors).toEqual([]);
      chart.update({ basemap: { ...basemap, attribution: { text: "© Test cartographers" } } });
      chart.render();
      await expect.poll(() => credit(chart)?.textContent, { timeout: 5000 }).toBe(DID_NOT_LOAD);
      expect(errors.map(({ code, path }) => [code, path])).toEqual([
        ["load-failed", "basemap.tiles"],
      ]);
    } finally {
      if (own) Object.defineProperty(window, "origin", own);
      else delete (window as { origin?: string }).origin;
    }
  });

  it("keeps a tooltip and a toolbar off every box they would cover, stacked ones too", () => {
    const host = document.createElement("div");
    host.style.cssText = "position:relative;width:400px;height:400px";
    document.body.append(host);
    hosts.push(host);
    // Two credits, one over the other, across the whole width.
    const avoid = [
      { x: 0, y: 150, width: 400, height: 20 },
      { x: 0, y: 260, width: 400, height: 20 },
    ];
    const covers = (element: HTMLElement) => {
      const { left, top } = host.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return avoid.some(
        ({ x, y, width, height }) =>
          box.left - left < x + width &&
          box.right - left > x &&
          box.top - top < y + height &&
          box.bottom - top > y,
      );
    };
    const tooltip = new Tooltip(document);
    host.append(tooltip.element);
    tooltip.element.style.display = "block";
    tooltip.element.style.width = "80px";
    tooltip.element.style.height = "100px";
    // Centered on the pointer, it would cover the lower credit; above that, the upper.
    tooltip.place({ x: 20, y: 250 }, { width: 400, height: 400, avoid });
    expect(covers(tooltip.element)).toBe(false);
    const toolbar = new Toolbar(host, "Map", [{ label: "Zoom in", glyph: "M4 8h8", act() {} }]);
    toolbar.shown = true;
    const tall = toolbar.element.offsetHeight;
    expect(tall).toBeGreaterThan(0);
    // In its corner it would cover the lower credit; just above that, the upper.
    avoid.splice(
      0,
      2,
      { x: 0, y: 366 - tall, width: 400, height: 20 },
      { x: 0, y: 374, width: 400, height: 20 },
    );
    const plot = { x: 0, y: 0, width: 400, height: 400 };
    toolbar.place({ width: 400, height: 400, reserved: avoid }, { state: "", key: "", plot });
    expect(covers(toolbar.element)).toBe(false);
    toolbar.dispose();
  });

  it("keeps a tooltip clear on the pointer's other side, and a toolbar out of a chart too short to clear", () => {
    const host = document.createElement("div");
    host.style.cssText = "position:relative;width:400px;height:300px";
    document.body.append(host);
    hosts.push(host);
    const tooltip = new Tooltip(document);
    host.append(tooltip.element);
    tooltip.element.style.display = "block";
    tooltip.element.style.width = "80px";
    tooltip.element.style.height = "200px";
    // Right of the pointer, no height clears the credit; left of it, all do.
    const credit = { x: 210, y: 150, width: 90, height: 30 };
    tooltip.place({ x: 200, y: 180 }, { width: 400, height: 300, avoid: [credit] });
    const { offsetWidth: wide, offsetHeight: tall } = tooltip.element;
    expect(tooltip.element.style.transform).toBe(
      `translate(${200 - 14 - wide}px, ${Math.round(180 - tall / 2)}px)`,
    );
    // Less than a button above and under the credit: the toolbar is left out.
    host.style.height = "60px";
    const toolbar = new Toolbar(host, "Map", [{ label: "Zoom in", glyph: "M4 8h8", act() {} }]);
    toolbar.shown = true;
    const reserved = [{ x: 0, y: 10, width: 400, height: 44 }];
    const plot = { x: 0, y: 0, width: 400, height: 60 };
    toolbar.place({ width: 400, height: 60, reserved }, { state: "", key: "", plot });
    expect(toolbar.element.offsetWidth).toBe(0);
    toolbar.dispose();
  });

  it("places one world of images even when several would fit", async () => {
    const errors: ChartError[] = [];
    const chart = mount(
      {
        marks: [geopoint(table({ lon: [], lat: [] }), { longitude: "lon", latitude: "lat" })],
        basemap: { ...basemap, attribution: { text: "© X" }, minZoom: 3, maxZoom: 3 },
        onError: (error) => errors.push(error),
      },
      "width:480px;height:120px",
    );
    await chart.ready;
    await expect
      .poll(() => new Set(svgTiles(chart).map((image) => image.getAttribute("href"))).size, {
        timeout: 5000,
      })
      .toBe(64);
    expect(svgTiles(chart)).toHaveLength(64);
    expect(errors).toEqual([]);
  });

  contractTest(
    "basemap.budget",
    async () => {
      const since = performance.now();
      const errors: ChartError[] = [];
      const chart = mount(
        { marks: [shops()], basemap, onError: (error) => errors.push(error) },
        "width:3400px;height:2600px",
      );
      await chart.ready;
      await expect.poll(() => svgTiles(chart).length, { timeout: 8000 }).toBeGreaterThan(0);
      await wait(500);
      expect(new Set(requests("light/", since)).size).toBeLessThanOrEqual(128);
      expect(errors).toEqual([]);
      expect(svgTiles(chart).length).toBeLessThanOrEqual(512);
      // (Charts below the first would be off screen, and wait to draw.)
      chart.destroy();
      hosts.at(-1)!.remove();
      // One level only, far above the view's: it cannot step down.
      const fixed = mount(
        {
          marks: [shops()],
          basemap: { ...basemap, minZoom: 14, maxZoom: 14 },
          onError: (error) => errors.push(error),
        },
        "width:2600px;height:2000px",
      );
      await fixed.ready;
      await expect.poll(() => errors.length, { timeout: 5000 }).toBe(1);
      expect([errors[0]!.code, errors[0]!.path]).toEqual(["layout-failed", "basemap"]);
      expect(svgTiles(fixed)).toEqual([]);
    },
    "keeps a large chart within its budget, a level down, and tells of a view it cannot hold",
  );

  contractTest(
    "basemap.requests.opt-in",
    async () => {
      const since = performance.now();
      const plain = mount({ marks: [shops()] });
      const lines = mount({
        marks: [line(table({ x: [0, 1, 2], y: [1, 3, 2] }), { x: "x", y: "y" })],
      });
      await Promise.all([plain.ready, lines.ready]);
      await wait(200);
      const named = resources(since).map(({ name }) => name);
      expect(named.filter((name) => /\/tiles\/|tile-layer/.test(name))).toEqual([]);
      // Given one, the chart loads it.
      plain.update({ basemap });
      plain.render();
      await expect.poll(() => svgTiles(plain).length, { timeout: 5000 }).toBeGreaterThan(0);
      // Destroyed while its tiles load (late answers): nothing more is asked for or drawn.
      const slow = { ...basemap, tiles: "/tiles/light/{z}/{x}/{y}.png?delay=400" };
      const errors: ChartError[] = [];
      const late = mount({
        marks: [shops()],
        basemap: slow,
        onError: (error) => errors.push(error),
      });
      await late.ready;
      await expect.poll(() => loaded.some(({ url }) => url.includes("delay=400"))).toBe(true);
      const root = late.root;
      late.destroy();
      const asked = loaded.length;
      await wait(900);
      expect(loaded.length).toBe(asked);
      expect(root.querySelector("image, a")).toBeNull();
      expect(errors).toEqual([]);
    },
    "asks for nothing on charts without a base, before one is given, or after destroy",
  );

  it("refuses a wrong basemap at once, before the full check arrives, keeping the last", async () => {
    // The full check of options never arrives.
    forgetChecks(() => new Promise(() => {}));
    const errors: string[] = [];
    const chart = mount({
      marks: [shops()],
      basemap,
      onError: (error) => errors.push(error.message),
    });
    await frame();
    const before = chart.toSVG();
    const wrong: [Partial<ChartOptions>, string][] = [
      [
        { basemap: { ...basemap, tilesize: 512 } as never },
        'chart basemap.tilesize: no such option; did you mean "tileSize"?',
      ],
      [
        {
          basemap: {
            ...basemap,
            tiles: "ftp://private-tiles.invalid/{z}/{x}/{y}.png?key=SECRET123",
          },
        },
        "chart basemap.tiles:",
      ],
      [
        { projection: "equal-earth" },
        "chart projection: a basemap's tiles are drawn in Web Mercator",
      ],
      [
        { projection: { type: "mercator", tiles: basemap.tiles } as never },
        "chart projection.tiles: no such option; a street map goes in the chart's basemap",
      ],
      [
        { marks: [bar(table({ g: ["a"], v: [1] }), { x: "g", y: "v" })] },
        "chart basemap: a street map goes under maps",
      ],
    ];
    for (const [change, message] of wrong) {
      expect(chart.update(change), message).toBe(false);
      expect(errors.at(-1)).toContain(message);
      expect(errors.at(-1)).not.toContain(basemap.tiles);
      expect(errors.at(-1)).not.toMatch(/private-tiles\.invalid|SECRET123/);
    }
    chart.render();
    expect(chart.toSVG()).toBe(before);
    expect(renderToSVG(chart, { report: true }).reports[0]!.omittedLayers).toEqual(["basemap"]);
    // Removing the base is taken, and its tiles and credit go.
    expect(chart.update({ basemap: undefined })).toBe(true);
    chart.render();
    expect(renderToSVG(chart, { report: true }).reports[0]).not.toHaveProperty("omittedLayers");
    expect(svgTiles(chart)).toEqual([]);
    expect(credit(chart)).toBeUndefined();
    expect(chart.update({ basemap })).toBe(true);
    expect(
      chart.update({
        marks: [bar(table({ g: ["a"], v: [1] }), { x: "g", y: "v" })],
        basemap: undefined,
      }),
    ).toBe(true);
    chart.render();
    expect(chart.toSVG()).not.toContain("Base map omitted.");
  });
});
