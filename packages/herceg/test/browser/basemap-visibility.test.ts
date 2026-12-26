// Hold the first six tiles of Novi's map at decode, then release them
// while out of view. All requests go to the local test tile service.
import { afterEach, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { type Chart, createChart } from "../../src/dom/chart.ts";
import { planTiles } from "../../src/geo/tiles.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { modelOf } from "./helpers.ts";

const host = document.createElement("div");
const page = document.createElement("div");
page.style.height = "4500px";
const basemap = {
  tiles: "/tiles/light/{z}/{x}/{y}{r}.png",
  darkTiles: "/tiles/dark/{z}/{x}/{y}{r}.png",
  attribution: { text: "© Example" },
};
const data = table({ lon: [-74, -0.1, 28.9], lat: [40.7, 51.5, 41] });
let chart: Chart;
afterEach(() => {
  chart?.destroy();
  page.remove();
  host.remove();
  vi.restoreAllMocks();
});
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const images = () => chart.root.querySelectorAll("svg image").length;
const demand = () => {
  const { plot, result } = modelOf(chart).items!.panels[0]!;
  return planTiles(result.basemap!, [plot], { pixelRatio: devicePixelRatio }).tiles.map(
    (t) => t.url,
  );
};

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((open) => {
    resolve = open;
  });
  return { promise, resolve };
}

function map(offscreen = false) {
  const asked: string[] = [];
  const decode = HTMLImageElement.prototype.decode;
  const { promise, resolve } = gate();
  let ready = 0;
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (
    this: HTMLImageElement,
  ) {
    asked.push(new URL(this.src).pathname);
    await decode.call(this);
    ready++;
    await promise;
  });
  host.style.cssText = `width:800px;height:600px;margin-top:${offscreen ? 3000 : 0}px`;
  document.body.append(page);
  page.append(host);
  chart = createChart(host, {
    basemap,
    renderer: "svg",
    marks: [geopoint(data, { longitude: "lon", latitude: "lat", radius: 4 })],
  });
  return {
    asked,
    async first() {
      await chart.ready;
      await expect.poll(() => ready, { timeout: 5000 }).toBe(6);
      expect(demand().length).toBeGreaterThan(6);
      expect(asked).toEqual(demand().slice(0, 6));
    },
    async release() {
      resolve();
      await frame();
      await frame();
    },
  };
}

function visibility() {
  let state: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
  return (next: DocumentVisibilityState) => {
    state = next;
    document.dispatchEvent(new Event("visibilitychange"));
  };
}

async function scrollToChart(visible: boolean) {
  const observer = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting === visible) done();
  });
  const { promise, resolve: done } = gate();
  observer.observe(chart.root);
  window.scrollTo(0, visible ? 0 : 3000);
  try {
    await promise;
    await frame();
  } finally {
    observer.disconnect();
  }
}

it("finishes pending tiles after scrolling away, then resumes in order without reloading them", async () => {
  const { asked, first, release } = map();
  await first();
  await scrollToChart(false);
  expect(chart.root.getBoundingClientRect().bottom).toBeLessThan(0);
  await release();
  expect(asked).toHaveLength(6);
  expect(images()).toBe(0);
  await scrollToChart(true);
  await expect.poll(images, { timeout: 5000 }).toBe(demand().length);
  expect(asked).toEqual(demand());
});

it.each(["document", "dialog"])("holds the queue while the %s hides the map", async (reason) => {
  const show = visibility();
  const { asked, first, release } = map();
  await first();
  const cover = (on: boolean) =>
    reason === "document" ? show(on ? "hidden" : "visible") : chart.setCovered(on);
  cover(true);
  await release();
  expect(asked).toHaveLength(6);
  expect(images()).toBe(0);
  cover(false);
  await expect.poll(images, { timeout: 5000 }).toBe(demand().length);
  expect(asked).toEqual(demand());
});

it("skips unseen views on mount, after changes under a dialog, and until the document is visible too", async () => {
  const show = visibility();
  const { asked, release } = map(true);
  await chart.ready;
  await release();
  expect(asked).toEqual([]);
  chart.setCovered(true);
  host.style.marginTop = "0px";
  await scrollToChart(true);
  chart.setViewport({ x: [-0.05, 0.05] });
  await frame();
  show("hidden");
  chart.setCovered(false);
  chart.update({ theme: "dark" });
  await frame();
  await frame();
  expect(asked).toEqual([]);
  show("visible");
  await expect.poll(images, { timeout: 5000 }).toBeGreaterThan(0);
  expect(asked.every((path) => path.startsWith("/tiles/dark/"))).toBe(true);
});
