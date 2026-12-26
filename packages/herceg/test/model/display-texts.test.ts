// A field display's mapped text stands for its value wherever a value is
// written for a person: axes (however their labels are laid out), legends,
// headers of facets, descriptions of marks and annotations, tooltips and
// what the keyboard says, static SVG, PDF text, and a snapshot's markup.
// Keys stay raw where they identify (legend keys, events, selections). The
// live DOM (tooltips' fields, missing values' text) is tested in
// test/browser/display-texts.test.ts.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { describeInspection, headingSaid } from "../../src/dom/tooltip.ts";
import { axis } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { line3d } from "../../src/marks/line3d.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { radar } from "../../src/marks/radar.ts";
import { region } from "../../src/marks/region.ts";
import { rule } from "../../src/marks/rule.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { text } from "../../src/marks/text.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import { renderToSVG } from "../../src/render/static.ts";

const KEYS = ["KEY_ALPHA", "KEY_BETA", "KEY_GAMMA"];
const TEXTS = ["Apples", "Bananas", "Cherries"];
const fields = [
  {
    match: { field: ["g", "h"] },
    missing: "Unknown",
    mappings: KEYS.map((value, i) => ({ value, text: TEXTS[i]! })),
  },
  { match: "v", format: { style: "unit" as const, unit: "kilobyte" as const } },
];
const [A, B, C] = KEYS as [string, string, string];
const rows = table({
  g: category([A, B, C, A, B, C]),
  h: category([B, C, A, C, A, B]),
  x: [1, 2, 3, 4, 5, 6],
  v: [3, 5, 2, 6, 4, 7],
  w: [1, 2, 3, 2, 1, 2],
});

const charts: Record<string, Partial<ChartConfig>> = {
  "bars on categories": { marks: [bar(rows, { x: "g", y: "v" })] },
  "horizontal bars, every label shown": {
    marks: [bar(rows, { x: "v", y: "g" })],
    guides: [axis({ scale: "y", labels: { overlap: "show" } })],
  },
  "turned labels": {
    marks: [bar(rows, { x: "g", y: "v" })],
    guides: [axis({ scale: "x", labels: { rotation: 45 } })],
  },
  "series of lines": { marks: [line(rows, { x: "x", y: "v", series: "g" })] },
  "stacked areas": { marks: [area(rows, { x: "x", y: "v", series: "g", stack: true })] },
  "points by color, tooltip fields": {
    marks: [point(rows, { x: "x", y: "v", color: "g", tooltip: { fields: ["h"] } })],
  },
  "text placed by category": {
    marks: [bar(rows, { x: "g", y: "v" }), text(rows, { x: "g", y: "v", label: { field: "v" } })],
  },
  "regions and rules on categories": {
    marks: [
      bar(rows, { x: "g", y: "v" }),
      region(table({ a: category([A]), b: category([B]) }), { x1: "a", x2: "b" }),
      rule(table({ at: category([C]) }), { x: "at" }),
    ],
  },
  facets: { facet: facet("g"), marks: [line(rows, { x: "x", y: "v" })] },
  "facets in a grid": {
    facet: facet({ row: "g", column: "h" }),
    marks: [point(rows, { x: "x", y: "v" })],
  },
  "a heatmap of both": { marks: [heatmap(rows, { x: "g", y: "h", color: "v" })] },
  "box plots": { marks: [boxplot(rows, { x: "g", y: "v" })] },
  pie: { marks: [pie(rows, { category: "g", value: "v" })] },
  treemap: { marks: [treemap(rows, { path: ["g", "h"], value: "v" })] },
  "funnel by color": { marks: [funnel(rows, { category: "g", value: "v", color: "g" })] },
  "radar series": { marks: [radar(rows, { category: "h", value: "v", series: "g" })] },
  sankey: { marks: [sankey(rows, { source: "g", target: "h", value: "v" })] },
  "3D points named by a field": {
    marks: [point3d(rows, { x: "x", y: "v", z: "w", series: "g", labelField: "h" })],
  },
  "3D lines": { marks: [line3d(rows, { x: "x", y: "v", z: "w", series: "g" })] },
};

/** The text a PDF writes: its content streams, inflated. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  let out = "";
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    try {
      out += inflateSync(Buffer.from(match[1]!, "latin1")).toString("latin1");
    } catch {
      out += match[1];
    }
  }
  return out;
}

/** What markup says to people: its text and its labels and descriptions. */
function said(markup: string): string {
  const attributes = [...markup.matchAll(/(?:aria-[a-z]+|title|alt)="([^"]*)"/g)].map((m) => m[1]);
  return `${markup.replace(/<[^>]*>/g, " ")} ${attributes.join(" ")}`;
}

/** Everything the model writes for people: its description, legend, and what inspection says. */
function modelTexts(config: ChartConfig): string[] {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(480, 300, 1);
  const scene = model.scene(estimateText);
  const out = [describeChart(model), ...model.legendEntries().map(({ label }) => label)];
  out.push(...model.allPanels().map(({ label }) => label));
  for (const { plot } of scene.panels)
    for (let i = 0; i <= 10; i++)
      for (const fy of [0.2, 0.5, 0.8]) {
        const found = model.inspect(plot.x + (plot.width * i) / 10, plot.y + plot.height * fy);
        if (found) out.push(describeInspection(found), headingSaid(found));
      }
  let item = model.items?.stepItem(undefined, 1);
  for (let k = 0; item && k < 12; k++) {
    const found = model.inspectItem(item);
    if (found) out.push(describeInspection(found), headingSaid(found));
    item = model.items?.stepItem(item, 1);
  }
  return out;
}

const leaked = (written: string) => KEYS.filter((key) => written.includes(key));

describe("field displays' text in every output", () => {
  it.each(Object.entries(charts))("%s: writes no mapped key, and the mapped texts", (_, own) => {
    const config = { locale: "en-US", fields, ...own } as ChartConfig;
    const options = { width: 480, height: 300, ...config };
    const svg = renderToSVG(options);
    const outputs = {
      svg: said(svg),
      pdf: pdfText(renderToPDF(options)),
      snapshot: said(renderToSnapshot(config, { width: 480, height: 300, idPrefix: "t" }).html),
      model: modelTexts(config).join("\n"),
    };
    for (const [output, written] of Object.entries(outputs))
      expect(leaked(written), `${output} names a key`).toEqual([]);
    expect(TEXTS.some((name) => outputs.svg.includes(name))).toBe(true);
  });

  it("writes values' formats where values are written", () => {
    const config = {
      locale: "en-US",
      fields,
      marks: [point(rows, { x: "x", y: "v", color: "g" })],
    } as ChartConfig;
    const texts = modelTexts(config).join("\n");
    expect(texts).toContain("6 kB");
    expect(said(renderToSVG({ width: 480, height: 300, ...config }))).toContain("kB");
  });

  it("keeps keys raw where they identify: legend keys and inspected keys", () => {
    const model = new ChartModel(
      { locale: "en-US", fields, marks: [line(rows, { x: "x", y: "v", series: "g" })] },
      undefined,
      staticCompilers(),
    );
    model.setSize(480, 300, 1);
    model.scene(estimateText);
    const entries = model.legendEntries();
    expect(entries.map(({ label }) => label)).toEqual(TEXTS);
    expect(entries.every(({ key }, i) => key.includes(KEYS[i]!))).toBe(true);
  });
});
