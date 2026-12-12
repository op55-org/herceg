// Value axes beyond y and yRight in a browser: Novi's chart of three
// measures drawn live, in SVG and in Canvas, as static SVG, PNG, and PDF
// draw it; a 300 px card keeping its three axes and a narrower chart giving
// the last one up. Input is in named-axes-interaction.test.ts.
import "./interactive.ts";
import { afterEach, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { renderToImage } from "../../src/image.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { EXPORT_SCENE, type ExportsScene } from "../../src/render/export-scene.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { AxisGuide, Scene } from "../../src/scene/scene.ts";

const charts: Chart[] = [];

afterEach(() => {
  for (const chart of charts.splice(0)) {
    const host = chart.root.parentElement;
    chart.destroy();
    host?.remove();
  }
});

async function mount(options: ChartOptions, width: number, height = 320): Promise<Chart> {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
  document.body.append(host);
  const chart = createChart(host, { errorMode: "throw", ...options });
  charts.push(chart);
  await chart.loading;
  chart.render();
  return chart;
}

const months = table({
  month: ["Jan", "Feb", "Mar", "Apr"],
  revenue: [48_200, 51_900, 47_300, 60_100],
  orders: [38, 41, 36, 52],
  rate: [0.021, 0.024, 0.019, 0.031],
});

/** Novi's chart: revenue in bars, orders on the right axis, and the rate on a third axis of its own. */
const novi = (extra: Partial<ChartOptions> = {}): ChartOptions => ({
  locale: "en-US",
  animation: false,
  marks: [
    bar(months, { x: "month", y: "revenue" }),
    line(months, { x: "month", y: "orders", axis: "right" }),
    line(months, { x: "month", y: "rate", axis: "rate" }),
  ],
  yAxes: [{ name: "rate", place: { side: "right" } }],
  ...extra,
});

const sceneOf = (chart: Chart) =>
  (chart as unknown as ExportsScene)[EXPORT_SCENE]((scene: Scene) => scene);
const axesOf = (chart: Chart) => sceneOf(chart).panels[0]!.axes as AxisGuide[];
const ticksOf = (chart: Chart, scale: string) =>
  axesOf(chart)
    .find((axis) => axis.scale === scale)
    ?.ticks.map(({ label }) => label);
/** Ids apart: a chart's export names its own. */
const svg = (text: string) => text.replace(/herceg-(svg-)?\d+-(export-)?/g, "");

/** A PNG's pixels, for comparing. */
async function pixels(png: Blob): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(png);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
}

/** The text a PDF's first page draws, in order. */
async function pdfTexts(pdf: Uint8Array): Promise<string[]> {
  const text = new TextDecoder("latin1").decode(pdf);
  const at = text.indexOf("stream\n") + 7;
  const bytes = pdf.slice(at, text.indexOf("\nendstream", at));
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const content = await new Response(out).text();
  return [...content.matchAll(/\((.*)\) Tj ET$/gm)].map(([, shown]) => shown!);
}

describe("Novi's chart of three value axes", () => {
  for (const renderer of ["svg", "canvas"] as const)
    it(`draws three axes in ${renderer}, as static SVG, PNG, and PDF draw them`, async () => {
      const options = novi({ renderer });
      const chart = await mount(options, 640);
      const axes = axesOf(chart);
      expect(axes.map(({ scale, side }) => [scale, side])).toEqual([
        ["x", "bottom"],
        ["y", "left"],
        ["yRight", "right"],
        ["rate", "right"],
      ]);
      // The rate's axis is outward of the orders'.
      const [orders, rate] = [axes[2]!, axes[3]!];
      expect(rate.edge).toBeGreaterThan(orders.edge);
      expect(ticksOf(chart, "rate")).toEqual([
        "0.020",
        "0.022",
        "0.024",
        "0.026",
        "0.028",
        "0.030",
        "0.032",
      ]);
      expect(chart.getOmissions()?.omittedAxes).toBeUndefined();
      // Static output, measured as the page measures, draws the live chart.
      const sized = { ...options, width: 640, height: 320 };
      const measureText = measurer(document);
      expect(svg(renderToSVG(sized, { measureText }))).toBe(svg(chart.toSVG()));
      expect(await pixels(await renderToImage(sized))).toEqual(await pixels(await chart.toPNG()));
      // A mounted chart's PDF draws its page's layout, and static options'
      // PDF measures with the PDF's fonts: they draw the same text.
      const live = await pdfTexts(renderToPDF(chart));
      expect(await pdfTexts(renderToPDF(sized))).toEqual(live);
      expect(live).toEqual(expect.arrayContaining(["rate", "0.032", "orders", "60,000"]));
    });

  it("keeps three axes on a 300 px card and gives the rate's up narrower, saying so", async () => {
    const card = await mount(novi(), 300);
    expect(axesOf(card).map(({ scale }) => scale)).toEqual(["x", "y", "yRight", "rate"]);
    expect(sceneOf(card).panels[0]!.plot.width).toBeGreaterThanOrEqual(48);
    const narrow = await mount(novi({ omissionCaption: true }), 200);
    expect(axesOf(narrow).map(({ scale }) => scale)).toEqual(["x", "y", "yRight"]);
    expect(narrow.getOmissions()?.omittedAxes).toEqual(["rate"]);
    expect(narrow.root.textContent).toContain('Value axis "rate" omitted for width.');
    // Static output reports what the live chart leaves out.
    const sized = { ...novi(), width: 200, height: 320 };
    const { reports } = renderToSVG(sized, { measureText: measurer(document), report: true });
    expect(reports[0]!.omittedAxes).toEqual(["rate"]);
    // Widened, the chart draws it again.
    narrow.root.parentElement!.style.width = "640px";
    await expect
      .poll(() => axesOf(narrow).map(({ scale }) => scale), { timeout: 5000 })
      .toEqual(["x", "y", "yRight", "rate"]);
    expect(narrow.getOmissions()?.omittedAxes).toBeUndefined();
  });
});
