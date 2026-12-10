// A time axis' first label, written whole, as the page measures it: the
// live chart (SVG and Canvas) and static SVG measured as the page measures
// draw the same labels, and the first says its year and day.
import { afterEach, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { timeValueFormatter } from "../../src/format/format.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { EXPORT_SCENE, type ExportsScene } from "../../src/render/export-scene.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { Scene } from "../../src/scene/scene.ts";

const charts: Chart[] = [];
afterEach(() => {
  for (const chart of charts.splice(0)) {
    const host = chart.root.parentElement;
    chart.destroy();
    host?.remove();
  }
});

async function mount(config: ChartOptions, width: number, height: number): Promise<Chart> {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
  document.body.append(host);
  const chart = createChart(host, config);
  charts.push(chart);
  await chart.loading;
  chart.render();
  return chart;
}

const sceneOf = (chart: Chart): Scene =>
  (chart as unknown as ExportsScene)[EXPORT_SCENE]((scene) => scene);
const xLabels = (scene: Scene) =>
  scene.panels[0]!.axes.find(({ side }) => side === "bottom")!.ticks.map(({ label }) => label);

const utc = (y: number, m = 0, d = 1, h = 0) => Date.UTC(y, m, d, h);
const months = table({
  t: time([1, 2, 3, 4].map((m) => utc(2024, m))),
  v: [1, 2, 3, 4],
});
const hours = table({
  t: time(Array.from({ length: 13 }, (_, h) => utc(2024, 2, 10, 9 + h))),
  v: Array.from({ length: 13 }, (_, h) => h % 4),
});

it("writes the first label whole live, in SVG and Canvas, and in static SVG alike", async () => {
  const measure = measurer(document);
  // Written by the page's Intl: WebKit joins a date and a time with " at ".
  const cases: [string, Omit<ChartOptions, "renderer">, string][] = [
    ["months", { marks: [bar(months, { x: "t", y: "v" })] }, "Feb 2024"],
    [
      "hours",
      { marks: [line(hours, { x: "t", y: "v" })] },
      timeValueFormatter("minute", "UTC", "en-US")(utc(2024, 2, 10, 9)),
    ],
  ];
  for (const [name, options, first] of cases)
    for (const renderer of ["svg", "canvas"] as const) {
      const config: ChartOptions = {
        animation: false,
        timeZone: "UTC",
        locale: "en-US",
        renderer,
        ...options,
      };
      const chart = await mount(config, 480, 300);
      const where = `${name}, ${renderer}`;
      expect(xLabels(sceneOf(chart))[0], where).toBe(first);
      const svg = (text: string) => text.replace(/herceg-(svg-)?\d+-(export-)?/g, "");
      expect(
        svg(renderToSVG({ ...config, width: 480, height: 300 }, { measureText: measure })),
        where,
      ).toBe(svg(chart.toSVG()));
    }
});
