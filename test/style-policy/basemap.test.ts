// A street map (`basemap`) in pages served with a Content Security Policy
// header, in Chrome, Firefox, and WebKit, over the test tile service on a
// second loopback origin (tiles.ts): Novi's policy and the design's, with
// tiles as images only and nothing inline, report nothing; the tiles under
// Novi's two shops are the ones Web Mercator puts there, in SVG and on a
// canvas, as the view, theme, size, and screen density change; a source
// the policy blocks, or that sends no CORS headers, is told of once and
// asked for no more, leaving the shops on a plain ground; the credit is a
// link the keyboard reaches that tooltips and the toolbar keep clear of;
// and nothing is asked for before a chart has a street map, or after it is
// destroyed.

import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cellAt, readTilePixel } from "../../packages/herceg/test/fixtures/tile-colors.ts";
import { createFirefoxAppData } from "../../scripts/browser/firefox.ts";
import { readPng } from "./png.ts";
import { NONCE, type StylePolicyServer, serve } from "./server.ts";
import { serveTiles, type TileServer } from "./tiles.ts";

declare global {
  interface Window {
    violations: string[];
  }
}

const ENGINES: Record<string, () => Promise<Browser>> = {
  chromium: () => chromium.launch({ channel: "chrome" }),
  firefox: () => firefox.launch({ env: createFirefoxAppData().env }),
  webkit: () => webkit.launch(),
};
const chosen = process.env.HERCEG_BROWSERS?.split(",").map((name) => name.trim());
const engines = Object.keys(ENGINES).filter((name) => !chosen || chosen.includes(name));

const SHOPS = { lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] };
const CREDIT = "© Test cartographers";
const DID_NOT_LOAD = "Base map did not load.";

let tiles: TileServer;
let server: StylePolicyServer;
/** What pages threw, which no test expects. */
const thrown: string[] = [];

beforeAll(async () => {
  tiles = await serveTiles();
  const at = tiles.origin;
  const style = [`style-src 'self' 'nonce-${NONCE}'`, "style-src-attr 'none'"];
  // Novi's: images from the page, blobs (the PNG encoder's), and the tile host.
  const novi = (images: string) =>
    ["default-src 'self'", "connect-src 'self'", `img-src ${images}`, ...style].join("; ");
  const settings = `<script type="application/json" id="settings">${JSON.stringify({ tiles: at })}</script>`;
  server = await serve(
    { novi: "./basemap.ts", design: "./basemap.ts", blocked: "./basemap.ts" },
    { novi: settings, design: settings, blocked: settings },
    {
      novi: novi(`'self' blob: ${at}`),
      blocked: novi("'self' blob:"),
      design: [
        "default-src 'self'",
        "script-src 'self'",
        ...style,
        `img-src 'self' ${at}`,
        "connect-src 'none'",
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
      ].join("; "),
    },
  );
});

afterAll(async () => {
  await server?.close();
  await tiles?.close();
  expect(thrown).toEqual([]);
});

/** The test service's source: `kind` tiles, their dark ones, and the credit's page. */
const source = (kind = "tiles/light", extra: object = {}) => ({
  tiles: `${tiles.origin}/${kind}/{z}/{x}/{y}{r}.png`,
  darkTiles: `${tiles.origin}/tiles/dark/{z}/{x}/{y}{r}.png`,
  attribution: { text: CREDIT, url: `${tiles.origin}/copyright` },
  ...extra,
});

/** A page whose documents record the policy's reports from their start. */
async function open(browser: Browser, path: string, deviceScaleFactor = 1): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1000, height: 900 },
    deviceScaleFactor,
  });
  await context.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      window.violations.push(
        `${event.effectiveDirective} ${event.blockedURI}${event.blockedURI === "inline" ? ` (${event.sourceFile}:${event.lineNumber})` : ""}`,
      ),
    );
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => thrown.push(`${error}`));
  await page.goto(`${server.origin}${path}`);
  await page.waitForFunction(() => !!window.maps);
  return page;
}

/**
 * What the policy refused in the page, but the style element Playwright's
 * WebKit screenshots add to the page (an inline one of no script file);
 * herceg's would name its bundle.
 */
const violations = async (page: Page) =>
  (await page.evaluate(() => window.violations)).filter(
    (one) => !/^style-src-elem inline \(:\d+\)$/.test(one),
  );
const mount = (page: Page, id: string, settings: object) =>
  page.evaluate(([id, settings]) => window.maps.mount(id, settings as never), [
    id,
    settings,
  ] as const);
const update = (page: Page, id: string, change: object) =>
  page.evaluate(([id, change]) => window.maps.update(id, change as never), [id, change] as const);
const credit = (page: Page, id: string) => page.evaluate((id) => window.maps.credit(id), id);
const errors = (page: Page, id: string) => page.evaluate((id) => window.maps.errors(id), id);
/** Tile requests from `since` on, and the level of the last. */
const requested = (since = 0) =>
  tiles.requests.slice(since).filter(({ path }) => /\/tiles\//.test(path));
const level = () => Number(/\/tiles\/\w+\/(\d+)\//.exec(requested().at(-1)?.path ?? "")?.[1]);

/**
 * The shops in chart `id`'s box on screen: the middles of the magenta
 * rings, whole ones only, in the page's viewport, with the screenshot.
 */
async function rings(page: Page, id: string) {
  const box = await page.evaluate((id) => window.maps.box(id), id);
  // (Hiding the caret, WebKit's screenshots add a style element the policy refuses.)
  const pixels = readPng(await page.screenshot({ scale: "css", clip: box, caret: "initial" }));
  const found: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let y = 0; y < pixels.height; y++)
    for (let x = 0; x < pixels.width; x++) {
      const [r, g, b] = pixels.at(x, y);
      if (r < 240 || g > 30 || b < 240) continue;
      const near = found.find((one) => x >= one.x0 - 12 && x <= one.x1 + 12 && y <= one.y1 + 12);
      if (!near) found.push({ x0: x, y0: y, x1: x, y1: y });
      else Object.assign(near, { x0: Math.min(near.x0, x), x1: Math.max(near.x1, x), y1: y });
    }
  const whole = found.filter(
    ({ x0, y0, x1, y1 }) => Math.abs(x1 - x0 - (y1 - y0)) <= 2 && x1 - x0 >= 10,
  );
  return {
    pixels,
    shops: whole.map(({ x0, y0, x1, y1 }) => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 })),
    page: (x: number, y: number) => ({ x: box.x + x, y: box.y + y }),
  };
}

/**
 * Whether chart `id` shows its `count` shops, and at the middle of each
 * the cell of a tile of level `z` (the last asked for) that Web Mercator puts
 * under one of the shops (within a fifth of a cell at its edges), of the
 * kind given.
 */
async function showsTiles(
  page: Page,
  id: string,
  kind: { dark?: boolean; dense?: boolean } = {},
  count = 2,
  z = level(),
) {
  if (!Number.isFinite(z)) return false;
  const { pixels, shops } = await rings(page, id);
  if (shops.length !== count) return false;
  const near = (value: number, cell: number) =>
    [value - 0.2, value, value + 0.2].some((one) => Math.floor(one) % 16 === cell);
  return shops.every(({ x, y }) => {
    const read = readTilePixel(pixels.at(x, y));
    if (!read || read.z !== z % 4 || read.dark !== !!kind.dark || read.dense !== !!kind.dense)
      return false;
    return SHOPS.lon.some((lon, row) => {
      const exact = cellAt(lon, SHOPS.lat[row]!, z);
      return near(exact.x, read.column) && near(exact.y, read.row);
    });
  });
}

/** Whether chart `id`'s shops are drawn, on a ground that is no tile's. */
async function plainGround(page: Page, id: string) {
  const { pixels, shops } = await rings(page, id);
  return shops.length === 2 && shops.every(({ x, y }) => !readTilePixel(pixels.at(x, y)));
}

/** Where shop `index` (top first) of chart `id` is in the page's viewport. */
async function shopAt(page: Page, id: string, index: number) {
  const found = await rings(page, id);
  const { x, y } = [...found.shops].sort((a, b) => a.y - b.y)[index]!;
  return found.page(x, y);
}

const button = (page: Page, label: string) => page.locator(`#map button[aria-label="${label}"]`);

describe.each(engines)("a street map under a page policy in %s", (engine) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await ENGINES[engine]!();
  });
  afterAll(async () => {
    await browser?.close();
  });

  it("clips a rotated world's split tile at both edges in SVG and Canvas", async () => {
    const page = await open(browser, "/novi");
    await mount(page, "map", { basemap: source(), width: 800, height: 280 });
    expect(
      await update(page, "map", {
        projection: { type: "mercator", fit: "world", centralMeridian: 90 },
      }),
    ).toBe(true);
    // The world fits once across the middle. The split z=0 image's
    // uncut edges would show tile colors outside it, on both sides.
    for (const renderer of ["svg", "canvas"]) {
      expect(await update(page, "map", { renderer })).toBe(true);
      await expect
        .poll(
          async () => {
            const { pixels } = await rings(page, "map");
            const ground = pixels.at(100, 125);
            return [265, 315, 505, 555].map((x) =>
              pixels.at(x, 125).some((value, i) => value !== ground[i]),
            );
          },
          { timeout: 5000 },
        )
        .toEqual([false, true, true, false]);
    }
    expect(await errors(page, "map")).toEqual([]);
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  it("draws Novi's shops over the tiles Web Mercator puts there, through every change, reporting nothing", async () => {
    const page = await open(browser, "/novi");
    const since = tiles.requests.length;
    await mount(page, "map", { basemap: source(), width: 600, height: 420 });
    await expect.poll(() => showsTiles(page, "map"), { timeout: 10_000 }).toBe(true);
    expect(await credit(page, "map")).toMatchObject({
      text: CREDIT,
      visible: true,
      link: { href: `${tiles.origin}/copyright`, target: "_blank", rel: "noopener noreferrer" },
    });
    // Tiles are images, asked for with the browser's referrer policy and CORS,
    // once: SVG shows the images loaded, though the server forbids storing them.
    const shown = requested(since);
    expect(shown.every(({ origin }) => origin === server.origin)).toBe(true);
    expect(new Set(shown.map(({ path }) => path)).size).toBe(shown.length);
    // On a canvas, from the tiles loaded.
    expect(await update(page, "map", { renderer: "canvas" })).toBe(true);
    await expect.poll(() => showsTiles(page, "map"), { timeout: 10_000 }).toBe(true);
    // A zoom at the first shop, a pan, and back to the whole map.
    const first = await shopAt(page, "map", 0);
    const before = level();
    await page.mouse.move(first.x, first.y);
    // The wheel zooms once the controls loaded, with the pointer's first
    // move; with Control, as an unfocused chart leaves the plain wheel to the page.
    await expect.poll(() => page.evaluate(() => window.maps.toolbar("map"))).not.toBeNull();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -400);
    await page.keyboard.up("Control");
    // Zoomed in at the first shop, which stays in view; the second may not.
    const zoomed = async () =>
      (await showsTiles(page, "map", {}, 1)) || (await showsTiles(page, "map", {}, 2));
    await expect
      .poll(async () => level() > before && (await zoomed()), { timeout: 10_000 })
      .toBe(true);
    await button(page, "Pan up").click();
    await expect.poll(zoomed, { timeout: 10_000 }).toBe(true);
    // The whole map's tiles are held: none is asked for again.
    const held = tiles.requests.length;
    await button(page, "Show the whole map").click();
    await expect.poll(() => showsTiles(page, "map", {}, 2, before), { timeout: 10_000 }).toBe(true);
    expect(tiles.requests.length).toBe(held);
    // In SVG again, under the dark theme, and wider.
    await update(page, "map", { renderer: "svg", theme: "dark" });
    await expect
      .poll(() => showsTiles(page, "map", { dark: true }), { timeout: 10_000 })
      .toBe(true);
    await page.evaluate(() => window.maps.resize("map", 760));
    await expect
      .poll(() => showsTiles(page, "map", { dark: true }), { timeout: 10_000 })
      .toBe(true);
    // A referrer policy of the source's own is asked with (of addresses
    // not asked for before, which the page's images would serve).
    const asked = tiles.requests.length;
    await update(page, "map", {
      theme: "light",
      basemap: source("tiles/light", {
        tiles: `${tiles.origin}/tiles/light/{z}/{x}/{y}{r}.png?unreferred`,
        referrerPolicy: "no-referrer",
      }),
    });
    await expect.poll(() => showsTiles(page, "map"), { timeout: 10_000 }).toBe(true);
    const fresh = requested(asked);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every(({ referer }) => referer === undefined)).toBe(true);
    expect(new Set(fresh.map(({ path }) => path)).size).toBe(fresh.length);
    // An export leaves the base out, and says so; the policy allows its blob.
    const png = await page.evaluate(() => window.maps.png("map"));
    expect(png.size).toBeGreaterThan(0);
    expect(png.reports).toEqual([expect.objectContaining({ omittedLayers: ["basemap"] })]);
    expect(await errors(page, "map")).toEqual([]);
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  // A change of density alone is tested in the browser tests (test/browser/basemap.test.ts):
  // Chrome's emulated density changes no media query's match.
  it("chooses @2x tiles on a dense screen", async () => {
    const page = await open(browser, "/novi", 2);
    await mount(page, "map", { basemap: source(), width: 500, height: 360 });
    await expect
      .poll(() => showsTiles(page, "map", { dense: true }), { timeout: 10_000 })
      .toBe(true);
    expect(requested().at(-1)!.path).toMatch(/@2x\.png$/);
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  it("loads under the design's policy, in SVG and on a canvas, reporting nothing", async () => {
    const page = await open(browser, "/design");
    await mount(page, "map", { basemap: source(), width: 600, height: 420 });
    await expect.poll(() => showsTiles(page, "map"), { timeout: 10_000 }).toBe(true);
    await update(page, "map", { renderer: "canvas" });
    await expect.poll(() => showsTiles(page, "map"), { timeout: 10_000 }).toBe(true);
    expect(await errors(page, "map")).toEqual([]);
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  it("tells once of a host the policy blocks, keeps the shops on a plain ground, and asks it for no more", async () => {
    const page = await open(browser, "/blocked");
    const since = tiles.requests.length;
    await mount(page, "map", { basemap: source(), width: 600, height: 420 });
    await expect
      .poll(() => credit(page, "map").then((one) => one?.text), { timeout: 10_000 })
      .toBe(DID_NOT_LOAD);
    expect((await errors(page, "map")).map(({ code, path }) => [code, path])).toEqual([
      ["load-failed", "basemap.tiles"],
    ]);
    expect(await plainGround(page, "map")).toBe(true);
    await expect
      .poll(
        () =>
          page.evaluate(() => window.maps.described("map").split("Base map did not load.").length),
        {
          timeout: 5000,
        },
      )
      .toBe(2);
    // The first view's images, refused; none reached the host.
    const refused = await violations(page);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((one) => one.startsWith("img-src ") && one.includes(tiles.origin))).toBe(
      true,
    );
    expect(requested(since)).toEqual([]);
    // Zooming and panning ask for nothing more.
    const first = await shopAt(page, "map", 0);
    await page.mouse.move(first.x, first.y);
    // The wheel zooms once the controls loaded, with the pointer's first
    // move; with Control, as an unfocused chart leaves the plain wheel to the page.
    await expect.poll(() => page.evaluate(() => window.maps.toolbar("map"))).not.toBeNull();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -400);
    await page.keyboard.up("Control");
    await button(page, "Pan down").click();
    await button(page, "Zoom out").click();
    await page.waitForTimeout(500);
    expect(await violations(page)).toEqual(refused);
    expect(await errors(page, "map")).toHaveLength(1);
    await page.context().close();
  });

  it("tells once of a host without CORS headers; without CORS asked (null), it draws and nothing reads its canvas", async () => {
    const page = await open(browser, "/novi");
    const since = tiles.requests.length;
    await mount(page, "map", { basemap: source("nocors/tiles/light"), width: 600, height: 420 });
    await expect
      .poll(() => credit(page, "map").then((one) => one?.text), { timeout: 10_000 })
      .toBe(DID_NOT_LOAD);
    expect((await errors(page, "map")).map(({ code, path }) => [code, path])).toEqual([
      ["load-failed", "basemap.tiles"],
    ]);
    expect(await plainGround(page, "map")).toBe(true);
    const asked = requested(since).length;
    await button(page, "Zoom in").click();
    await button(page, "Pan left").click();
    await button(page, "Show the whole map").click();
    await page.waitForTimeout(500);
    expect(requested(since)).toHaveLength(asked);
    // Without CORS: the tiles draw, on a canvas too, which taints it; the chart works on.
    await update(page, "map", {
      basemap: source("nocors/tiles/light", { crossOrigin: null }),
      renderer: "canvas",
    });
    await expect.poll(() => showsTiles(page, "map"), { timeout: 10_000 }).toBe(true);
    const first = await shopAt(page, "map", 0);
    await page.mouse.move(first.x, first.y);
    await expect
      .poll(() => page.evaluate(() => window.maps.tooltip("map")), { timeout: 5000 })
      .not.toBeNull();
    // Panned north: the southern shop leaves the view.
    await button(page, "Pan up").click();
    await expect.poll(() => showsTiles(page, "map", {}, 1), { timeout: 10_000 }).toBe(true);
    const png = await page.evaluate(() => window.maps.png("map"));
    expect(png.size).toBeGreaterThan(0);
    expect(await errors(page, "map")).toHaveLength(1);
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  it("keeps the credit a link the keyboard reaches, clear of the toolbar and tooltips", async () => {
    const page = await open(browser, "/novi");
    const long = {
      text: `${CREDIT} and the many contributors to their open street data`,
      url: `${tiles.origin}/copyright`,
    };
    await mount(page, "map", {
      basemap: source("tiles/light", { attribution: long }),
      width: 320,
      height: 300,
    });
    await expect
      .poll(() => credit(page, "map").then((one) => one?.link?.href), { timeout: 10_000 })
      .toBeTruthy();
    const { box } = (await credit(page, "map"))!;
    const overlaps = (other: { x: number; y: number; width: number; height: number } | null) =>
      !!other &&
      other.x < box!.x + box!.width &&
      other.x + other.width > box!.x &&
      other.y < box!.y + box!.height &&
      other.y + other.height > box!.y;
    // Both shops are whole, even the southern one beside the credit.
    const found = await rings(page, "map");
    expect(found.shops).toHaveLength(2);
    const south = found.shops.sort((a, b) => b.y - a.y)[0]!;
    const second = found.page(south.x, south.y);
    expect(second.y + 7.5).toBeLessThanOrEqual(box!.y);
    // The toolbar, shown with the pointer over the chart.
    await page.mouse.move(box!.x + 10, box!.y - 30);
    await expect.poll(() => page.evaluate(() => window.maps.toolbar("map"))).not.toBeNull();
    expect(overlaps(await page.evaluate(() => window.maps.toolbar("map")))).toBe(false);
    // The southern shop's tooltip.
    await page.mouse.move(second.x, second.y);
    await expect
      .poll(() => page.evaluate(() => window.maps.tooltip("map")), { timeout: 5000 })
      .not.toBeNull();
    expect(overlaps(await page.evaluate(() => window.maps.tooltip("map")))).toBe(false);
    // Tab reaches the link (WebKit tabs to links with Option-Tab); Enter opens its page alone.
    const tab = engine === "webkit" ? "Alt+Tab" : "Tab";
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reached = false;
    for (let i = 0; i < 12 && !reached; i++) {
      await page.keyboard.press(tab);
      reached = await page.evaluate(() => document.activeElement?.tagName === "A");
    }
    expect(reached).toBe(true);
    const [opened] = await Promise.all([
      page.context().waitForEvent("page"),
      page.keyboard.press("Enter"),
    ]);
    await opened.waitForLoadState();
    expect(opened.url()).toBe(`${tiles.origin}/copyright`);
    expect(await opened.evaluate(() => window.opener)).toBeNull();
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });

  it("asks for nothing before a chart has a street map, and nothing after it is destroyed", async () => {
    const page = await open(browser, "/novi");
    const since = tiles.requests.length;
    const scripts = server.scripts.length;
    await mount(page, "map", { width: 400, height: 300 });
    await mount(page, "line", { plain: true, width: 400, height: 300 });
    await page.waitForTimeout(300);
    // The tile layer is its own chunk, which neither chart loaded.
    const layer = [...server.files].find(([, text]) =>
      text.includes("street-map tiles could not be loaded"),
    )?.[0];
    expect(layer).toBeDefined();
    expect(server.scripts.slice(scripts)).not.toContain(layer);
    expect(tiles.requests.slice(since)).toEqual([]);
    // Given one, the map loads it.
    await update(page, "map", { basemap: source() });
    await expect
      .poll(() => page.evaluate(() => window.maps.tiles("map")), { timeout: 10_000 })
      .toBeGreaterThan(0);
    expect(server.scripts.slice(scripts)).toContain(layer);
    // Destroyed while its tiles come late: nothing more is asked for.
    await mount(page, "late", {
      basemap: source("tiles/light", {
        tiles: `${tiles.origin}/tiles/light/{z}/{x}/{y}.png?delay=600`,
      }),
      width: 400,
      height: 300,
    });
    await expect
      .poll(() => tiles.requests.some(({ path }) => path.includes("delay=600")), { timeout: 5000 })
      .toBe(true);
    await page.evaluate(() => window.maps.destroy("late"));
    // (Requests made before, which can reach the server a moment later, aside.)
    await page.waitForTimeout(150);
    const asked = tiles.requests.length;
    await page.waitForTimeout(1200);
    expect(tiles.requests.slice(asked)).toEqual([]);
    expect(await violations(page)).toEqual([]);
    await page.context().close();
  });
});
