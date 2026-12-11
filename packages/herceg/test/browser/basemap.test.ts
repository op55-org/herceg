// A mounted chart with a street map (`basemap`): it requests no tiles, its
// exports leave the base out and report it once (`omittedLayers`), an
// export of a zoomed map leaves the view as it was, and an update with a
// wrong basemap is refused at once, before the full check of options
// arrives, keeping the chart as it was.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { type ChartOptions, createChart, forgetChecks } from "../../src/dom/chart.ts";
import type { Chart } from "../../src/dom/handle.ts";
import { renderToImage } from "../../src/image.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { BasemapSpec } from "../../src/spec/spec.ts";

const basemap: BasemapSpec = {
  tiles: "https://{s}.tiles.example/{z}/{x}/{y}{r}.png",
  darkTiles: "/tiles-dark/{z}/{x}/{y}.png",
  subdomains: ["a", "b"],
  attribution: { text: "© Example cartographers" },
};
const shops = () =>
  geopoint(table({ lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] }), {
    longitude: "lon",
    latitude: "lat",
  });

const charts: Chart[] = [];
const mount = (options: ChartOptions) => {
  const element = document.createElement("div");
  element.style.cssText = "width:480px;height:300px";
  document.body.append(element);
  const chart = createChart(element, { animation: false, locale: "en-US", ...options });
  charts.push(chart);
  return chart;
};
afterEach(() => {
  forgetChecks();
  for (const chart of charts.splice(0)) {
    const element = chart.root.parentElement;
    chart.destroy();
    element?.remove();
  }
});
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const drawnTexts = (chart: Chart) =>
  [...chart.root.querySelectorAll("svg text")].map((text) => text.textContent).join(" ");
const described = (chart: Chart) =>
  document.getElementById(chart.root.getAttribute("aria-describedby")!)?.textContent ?? "";

// Every address the page is asked to load: fetches, requests, and images' sources.
const requested: string[] = [];
const restore: (() => void)[] = [];
const watch = <T extends object, K extends keyof T & string>(
  owner: T,
  key: K,
  wrap: (original: T[K]) => T[K],
) => {
  const original = owner[key];
  owner[key] = wrap(original);
  restore.push(() => {
    owner[key] = original;
  });
};
beforeAll(() => {
  watch(window, "fetch", (fetch) => (input, init) => {
    requested.push(String(input instanceof Request ? input.url : input));
    return fetch(input, init);
  });
  watch(
    XMLHttpRequest.prototype,
    "open",
    (open) =>
      function (this: XMLHttpRequest, ...args: Parameters<XMLHttpRequest["open"]>) {
        requested.push(String(args[1]));
        return (open as (...a: unknown[]) => void).apply(this, args);
      } as XMLHttpRequest["open"],
  );
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...source,
    set(value: string) {
      requested.push(String(value));
      source.set!.call(this, value);
    },
  });
  restore.push(() => Object.defineProperty(HTMLImageElement.prototype, "src", source));
  for (const name of ["setAttribute", "setAttributeNS"] as const)
    watch(
      Element.prototype,
      name,
      (set) =>
        function (this: Element, ...args: string[]) {
          const [attribute, value] = name === "setAttribute" ? args : args.slice(1);
          if (/^(xlink:)?(href|src)$/.test(attribute!) && /^(img|image)$/i.test(this.localName))
            requested.push(String(value));
          return (set as (...a: string[]) => void).apply(this, args);
        } as never,
    );
});
afterAll(() => {
  for (const undo of restore.splice(0).reverse()) undo();
});
const tileRequests = () => [
  ...requested.filter((url) => !/^(blob|data):/.test(url)),
  ...performance
    .getEntriesByType("resource")
    .map(({ name }) => name)
    .filter((name) => /tiles(\.example|-dark)/.test(name)),
];

describe("a mounted chart with a basemap", () => {
  it("requests no tiles, and its exports leave the base out and report it once", async () => {
    const chart = mount({ marks: [shops()], basemap, omissionCaption: true });
    await chart.ready;
    await frame();
    expect(chart.root.querySelector("image, img")).toBeNull();
    // A live chart draws no tiles either, and says so.
    await expect.poll(() => drawnTexts(chart), { timeout: 3000 }).toContain("Base map omitted.");
    expect(described(chart)).toContain("Base map omitted.");
    // What a live chart leaves out of its marks; layers are exports'.
    expect(chart.getOmissions()).not.toHaveProperty("omittedLayers");
    const report = { ...chart.getOmissions(), omittedLayers: ["basemap"] };
    const svg = renderToSVG(chart, { report: true });
    expect(svg.reports).toEqual([report]);
    expect(svg.output).not.toMatch(/<image|tiles\.example/);
    expect(svg.output).toContain("Base map omitted.");
    expect(chart.toSVG()).not.toMatch(/<image|tiles\.example/);
    expect(await chart.toPNG()).toBeInstanceOf(Blob);
    const image = await renderToImage(chart, { report: true });
    expect(image.reports).toEqual([report]);
    // A document of the chart and of static options without a base.
    const pdf = renderToPDF([chart, { width: 300, height: 200, marks: [shops()] }], {
      report: true,
    });
    expect(pdf.reports.map((one) => one.omittedLayers)).toEqual([["basemap"], undefined]);
    // The watch sees images load: the PNG encoder's, of its own SVG.
    expect(requested.some((url) => url.startsWith("blob:"))).toBe(true);
    expect(tileRequests()).toEqual([]);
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
    expect(tileRequests()).toEqual([]);
  });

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
    // Removing the last map and the base together is taken; so is removing the base.
    expect(chart.update({ basemap: undefined })).toBe(true);
    expect(renderToSVG(chart, { report: true }).reports[0]).not.toHaveProperty("omittedLayers");
    expect(chart.update({ basemap })).toBe(true);
    expect(
      chart.update({
        marks: [bar(table({ g: ["a"], v: [1] }), { x: "g", y: "v" })],
        basemap: undefined,
      }),
    ).toBe(true);
    chart.render();
    expect(chart.toSVG()).not.toContain("Base map omitted.");
    expect(tileRequests()).toEqual([]);
  });
});
