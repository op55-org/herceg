// The street map's page under a page policy (basemap.test.ts): an external
// bootstrap whose settings are an inert JSON block, and what the test asks
// of the charts it mounts: Novi's two shops over the test tile service's
// tiles, a plain map, or a line chart. Shops are magenta rings (a color no
// test tile has), whose middles show the map under them.

import {
  type BasemapSpec,
  type Chart,
  type ChartErrorInfo,
  createChart,
  geopoint,
  line,
  table,
} from "herceg";
import { renderToImage } from "herceg/image";

/** The shops (Zagreb and Split), as the test reads Web Mercator for them. */
const SHOPS = { lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] };

interface MountSettings {
  basemap?: BasemapSpec | undefined;
  renderer?: "svg" | "canvas" | undefined;
  theme?: "light" | "dark" | undefined;
  width: number;
  height: number;
  /** A line chart instead of a map. */
  plain?: boolean | undefined;
}

interface Mounted {
  chart: Chart;
  host: HTMLElement;
  errors: ChartErrorInfo[];
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const mounted = new Map<string, Mounted>();
const box = (element: Element | null | undefined): Box | null => {
  if (!element) return null;
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};
const of = (id: string) => {
  const found = mounted.get(id);
  if (!found) throw new Error(`no chart ${id}`);
  return found;
};

const maps = {
  /** The page's settings block: inert data no policy runs. */
  settings(): { tiles: string } {
    return JSON.parse(document.getElementById("settings")!.textContent!);
  },
  async mount(id: string, settings: MountSettings): Promise<void> {
    const host = document.createElement("div");
    host.id = id;
    host.style.width = `${settings.width}px`;
    host.style.height = `${settings.height}px`;
    document.body.append(host);
    const errors: ChartErrorInfo[] = [];
    const marks = settings.plain
      ? [line(table({ x: [0, 1, 2], y: [1, 3, 2] }), { x: "x", y: "y" })]
      : [
          geopoint(table(SHOPS), {
            longitude: "lon",
            latitude: "lat",
            radius: 6,
            fillOpacity: 0,
            stroke: "#ff00ff",
            strokeWidth: 3,
          }),
        ];
    const chart = createChart(host, {
      animation: false,
      locale: "en-US",
      marks,
      ...(settings.basemap && { basemap: settings.basemap }),
      ...(settings.renderer && { renderer: settings.renderer }),
      ...(settings.theme && { theme: settings.theme }),
      interaction: { zoom: !settings.plain },
      onError: ({ code, phase, path, message }) => errors.push({ code, phase, path, message }),
    });
    mounted.set(id, { chart, host, errors });
    await chart.ready;
  },
  update(id: string, change: Partial<MountSettings>): boolean {
    const { chart } = of(id);
    const taken = chart.update(change);
    chart.render();
    return taken;
  },
  resize(id: string, width: number): void {
    of(id).host.style.width = `${width}px`;
  },
  /** The chart's box in the page's viewport. */
  box(id: string): Box {
    return box(of(id).host)!;
  },
  errors(id: string): ChartErrorInfo[] {
    return of(id).errors;
  },
  /** The credit's text, link, and box. */
  credit(id: string) {
    const credit = [...of(id).chart.root.children].find(
      (child): child is HTMLDivElement =>
        child instanceof HTMLDivElement &&
        /cartographers|did not load/.test(child.textContent ?? ""),
    );
    if (!credit) return null;
    const link = credit.querySelector("a");
    return {
      text: credit.textContent,
      box: box(credit),
      visible: getComputedStyle(credit).visibility !== "hidden",
      link: link && { href: link.href, target: link.target, rel: link.rel },
    };
  },
  /** Tiles shown in SVG; -1 on a canvas. */
  tiles(id: string): number {
    const { host } = of(id);
    if (host.querySelector("canvas")) return -1;
    return host.querySelectorAll('g[data-kind="basemap"] image').length;
  },
  toolbar(id: string): Box | null {
    const toolbar = of(id).host.querySelector('[role="toolbar"]');
    return toolbar && getComputedStyle(toolbar).display !== "none" ? box(toolbar) : null;
  },
  tooltip(id: string): Box | null {
    const shown = [...of(id).host.querySelectorAll<HTMLElement>("div[aria-hidden]")].find(
      (div) => div.style.display === "block" && div.style.transform !== "",
    );
    return box(shown);
  },
  described(id: string): string {
    const { chart } = of(id);
    return document.getElementById(chart.root.getAttribute("aria-describedby")!)?.textContent ?? "";
  },
  async png(id: string): Promise<{ size: number; reports: readonly unknown[] }> {
    const { output, reports } = await renderToImage(of(id).chart, { report: true });
    return { size: output.size, reports };
  },
  destroy(id: string): void {
    const { chart, host } = of(id);
    chart.destroy();
    host.remove();
    mounted.delete(id);
  },
};

declare global {
  interface Window {
    maps: typeof maps;
  }
}
window.maps = maps;
