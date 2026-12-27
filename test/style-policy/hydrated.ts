// A chart rendered on the server and hydrated in the page (server.ts): its
// options, which the test renders the snapshot of as a server does, and
// the page's script, which reads the server's markup as it was parsed and
// then takes it over.

import { type Chart, type ChartSnapshot, category, hydrateChart, line, table } from "herceg";

export const options = {
  title: "Requests",
  marks: [
    line(
      table({
        x: [0, 1, 2, 3, 4, 5],
        y: [1, 3, 2, 4, 3, 5],
        service: category(["web", "web", "web", "api", "api", "api"]),
      }),
      { x: "x", y: "y", series: "service" },
    ),
  ],
};

/** Where the server lays the chart out. */
export const SIZE = { width: 500, height: 260, idPrefix: "served" };

/** Boxes of the chart's parts, from its root's corner. */
function layout(host: HTMLElement) {
  const root = host.firstElementChild as HTMLElement;
  const at = root.getBoundingClientRect();
  const box = (element: Element | null) => {
    if (!element) return null;
    const { left, top, width, height } = element.getBoundingClientRect();
    return [left - at.left, top - at.top, width, height].map(Math.round);
  };
  const swatch = root.querySelector("button > span");
  return {
    root: [Math.round(at.width), Math.round(at.height), getComputedStyle(root).position],
    layer: box(root.querySelector("svg")),
    legend: [...root.querySelectorAll("button")].map(box),
    swatch: swatch && getComputedStyle(swatch).borderTopLeftRadius,
    live: box(root.querySelector("[aria-live]")),
  };
}

export interface HydratedPage {
  /** The server's markup as parsed, before the chart's script takes it over. */
  served: ReturnType<typeof layout>;
  /** Takes it over: the markup's layout at once (code the chart waits for may load later), and once drawn. */
  hydrate(): Promise<{ taken: ReturnType<typeof layout>; drawn: ReturnType<typeof layout> }>;
  /** Fails an update: the banner over the last frame, once its style has loaded. */
  fail(): Promise<{ background: string; position: string }>;
  /** A hash of the PNG's pixels. */
  png(): Promise<number>;
}

declare global {
  interface Window {
    hydrated: HydratedPage;
  }
}

// Only in the page: the test imports the options.
if (typeof document !== "undefined" && document.getElementById("snapshot")) {
  const host = document.getElementById("host")!;
  const snapshot = JSON.parse(document.getElementById("snapshot")!.textContent!) as ChartSnapshot;
  let chart: Chart;
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  window.hydrated = {
    served: layout(host),
    async hydrate() {
      chart = hydrateChart(host, options, snapshot);
      const taken = layout(host);
      await chart.ready;
      // Taken over at the server's size, the chart then fills its container.
      const root = host.firstElementChild!;
      const width = (element: Element) => Math.round(element.getBoundingClientRect().width);
      while (width(root) !== width(host)) await frame();
      // The interaction code makes the legend a toolbar as it loads, some time after the chart draws.
      while (!host.querySelector("[role=toolbar]")) await frame();
      await frame();
      return { taken, drawn: layout(host) };
    },
    async fail() {
      chart.update({ theme: "missing" as "light" });
      const alert = () => host.querySelector<HTMLElement>("[role=alert]");
      while (!alert() || getComputedStyle(alert()!).backgroundColor === "rgba(0, 0, 0, 0)")
        await frame();
      return {
        background: getComputedStyle(alert()!).backgroundColor,
        position: getComputedStyle(alert()!).position,
      };
    },
    async png() {
      const image = await createImageBitmap(await chart.toPNG());
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      let hash = 0;
      for (const byte of context.getImageData(0, 0, image.width, image.height).data)
        hash = (Math.imul(hash, 31) + byte) | 0;
      return hash;
    },
  };
}
