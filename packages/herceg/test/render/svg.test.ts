import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { escapeXml, xmlText } from "../../src/draw/markup.ts";
import { prepareFonts } from "../../src/fonts.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { custom } from "../../src/marks/custom.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { text } from "../../src/marks/text.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { RasterGeometry } from "../../src/scene/scene.ts";
import { xScale, yScale } from "../helpers/scales.ts";

const start = Date.UTC(2026, 9, 7, 8);
const metrics = table({
  t: time(Float64Array.from({ length: 12 }, (_, i) => start + i * 300_000)),
  api: [120, 135, 128, 150, 162, 158, 171, 166, 180, 175, 190, 186],
  db: [80, 82, null, 90, 95, 92, 99, 101, 98, 105, 110, 108],
});

describe("renderToSVG", () => {
  it("renders a deterministic line chart", () => {
    const svg = renderToSVG(
      {
        width: 480,
        height: 240,
        title: "Latency",
        description: "API and database latency.",
        timeZone: "UTC",
        locale: "en-US",
        marks: [line(metrics, { x: "t", y: ["api", "db"] }), rule({ y: 150, label: "SLO" })],
        y: { title: "ms" },
      },
      { idPrefix: "latency" },
    );
    expect(svg).toMatchSnapshot();
  });

  it("is a valid standalone SVG with an accessible name", () => {
    const svg = renderToSVG({
      width: 300,
      height: 150,
      title: "A & B <test>",
      marks: [line(metrics, { x: "t", y: "api" })],
    });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toContain('role="img"');
    expect(svg).toContain("<title");
    expect(svg).toContain("A &#38; B &#60;test&#62;");
  });

  it("omits only characters XML 1.0 forbids, even beside a valid surrogate pair", () => {
    const controls = String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i));
    const kept = "\t\n\r \u007f\u0085\ud7ff\ue000\ufdd0\ufffd\u{10000}🐈\u{10ffff}";
    const original =
      controls +
      " \u007f\u0085\ud7ff\ue000\ufdd0\ufffd\ufffe\uffff\ud800\u{10000}🐈\u{10ffff}\udfff";
    expect(xmlText(original)).toBe(kept);
    expect(escapeXml(original)).toBe(kept);
    expect(escapeXml(`<\0&"\ud800'\udfff>`)).toBe("&#60;&#38;&#34;&#39;&#62;");
  });

  it("measures the text it writes, with the built-in estimate or a supplied measurer", () => {
    const draw = (gap: string, measureText?: typeof estimateText) =>
      renderToSVG(
        {
          width: 320,
          height: 200,
          title: `A${gap} long enough title to wrap to several lines`,
          marks: [
            bar(table({ x: [`Nor${gap}th`, "South"], v: [1, 2] }), {
              x: "x",
              y: "v",
              label: `Sa${gap}les`,
            }),
          ],
          legend: true,
        },
        { idPrefix: "same", tooltip: "title", measureText },
      );
    const measured = new Set<string>();
    const measure = (text: string) => {
      measured.add(text);
      return text.length * 9;
    };
    const controls = "\0\b\ud800\uffff".repeat(30);
    expect(draw(controls)).toBe(draw(""));
    expect(draw(controls, measure)).toBe(draw("", measure));
    expect(measured).toContain("North");
    for (const text of measured) expect(text).toBe(xmlText(text));
  });

  it("splits lines at missing values", () => {
    const svg = renderToSVG({
      width: 300,
      height: 150,
      marks: [line(metrics, { x: "t", y: "db" })],
    });
    const path = /<path d="(M[^"]+)" fill="none" stroke="#3266d6"/.exec(svg)![1]!;
    expect(path.match(/M/g)).toHaveLength(2);
  });

  it("renders stacked areas and dark themes", () => {
    const svg = renderToSVG(
      {
        width: 480,
        height: 240,
        theme: "dark",
        timeZone: "UTC",
        locale: "en-US",
        marks: [area(metrics, { x: "t", y: ["api", "db"], stack: true })],
      },
      { idPrefix: "stacked" },
    );
    expect(svg).toMatchSnapshot();
  });

  it("renders stacked areas of both signs from zero, one changing sign", () => {
    const flows = table({
      t: time(metrics.numbers("t").slice(0, 4)),
      inflow: [30, 40, 35, 50],
      outflow: [-20, -25, -30, -10],
      net: [10, -15, 5, 40],
    });
    const svg = renderToSVG(
      {
        width: 480,
        height: 240,
        timeZone: "UTC",
        locale: "en-US",
        marks: [area(flows, { x: "t", y: ["inflow", "outflow", "net"], stack: true })],
      },
      { idPrefix: "signed" },
    );
    expect(svg).toMatchSnapshot();
  });
});

describe("renderToSVG sizing", () => {
  const sparkline = {
    width: 140,
    height: 48,
    padding: 0,
    legend: false,
    x: { show: false },
    y: { show: false },
    marks: [line(metrics, { x: "t", y: "api" })],
  } as const;
  const root = (svg: string) => svg.slice(0, svg.indexOf(">") + 1);

  it("is the chart's size by default", () => {
    expect(root(renderToSVG(sparkline))).toContain('width="140" height="48" viewBox="0 0 140 48"');
    expect(renderToSVG(sparkline)).not.toContain("vector-effect");
  });

  it("is fluid without width and height, stretched or fitted as asked", () => {
    const fluid = root(renderToSVG(sparkline, { sizing: "fluid", preserveAspectRatio: "none" }));
    expect(fluid).not.toMatch(/ (width|height)=/);
    expect(fluid).toContain('viewBox="0 0 140 48" preserveAspectRatio="none"');
    expect(root(renderToSVG(sparkline, { preserveAspectRatio: "xMinYMid slice" }))).toContain(
      'width="140" height="48" viewBox="0 0 140 48" preserveAspectRatio="xMinYMid slice"',
    );
  });

  it("keeps strokes their width in pixels when asked, on each element that strokes", () => {
    const svg = renderToSVG(sparkline, {
      sizing: "fluid",
      strokeScaling: "fixed",
      idPrefix: "spark 1",
    });
    // An attribute of each, since vector-effect is not inherited: no style element,
    // which a page's policy may refuse where the SVG is inlined.
    expect(svg).not.toContain("<style");
    const stroking = [...svg.matchAll(/<(path|line|rect|circle|text)\b[^>]*>/g)];
    expect(stroking.length).toBeGreaterThan(3);
    for (const [element] of stroking)
      expect(element).toContain('vector-effect="non-scaling-stroke"');
    expect(renderToSVG(sparkline, { sizing: "fluid" })).not.toContain("vector-effect");
  });

  it("refuses fonts that were not prepared", () => {
    expect(() => renderToSVG({ ...sparkline, fonts: [] as never })).toThrow(
      "renderToSVG fonts: expected prepared fonts; wrap the font sources in prepareFonts(...) from herceg/fonts",
    );
  });

  it("refuses sizes it does not know", () => {
    expect(() => renderToSVG(sparkline, { sizing: "auto" as "fluid" })).toThrow(
      'renderToSVG sizing: expected "fixed" or "fluid"; received "auto"',
    );
    expect(() =>
      renderToSVG(sparkline, { preserveAspectRatio: "xMidYMid stretch" as "none" }),
    ).toThrow('renderToSVG preserveAspectRatio: expected "none" or an alignment');
    expect(() => renderToSVG(sparkline, { strokeScaling: true as never })).toThrow(
      'renderToSVG strokeScaling: expected "scale" or "fixed"; received true',
    );
  });
});

describe("renderToSVG for bars and heatmaps", () => {
  it("renders grouped bars as one path per series", () => {
    const sales = table({ region: ["N", "S", "E"], q1: [10, 20, 30], q2: [5, -10, 15] });
    const svg = renderToSVG(
      {
        width: 400,
        height: 200,
        locale: "en-US",
        marks: [bar(sales, { x: "region", y: ["q1", "q2"] })],
      },
      { idPrefix: "bars" },
    );
    expect(svg).toMatchSnapshot();
  });

  it("draws translucent points as separate circles so overlaps darken", () => {
    const pts = table({ x: [1, 1, 2], y: [1, 1, 2] });
    const svg = (fillOpacity: number) =>
      renderToSVG({
        width: 200,
        height: 100,
        marks: [point(pts, { x: "x", y: "y", fillOpacity })],
      });
    expect(svg(0.5)).toMatch(/<g fill="[^"]+" fill-opacity="0.5">(<circle [^>]+\/>){3}<\/g>/);
    expect(svg(1)).not.toContain("<circle");
    const rgba = renderToSVG({
      width: 200,
      height: 100,
      marks: [point(pts, { x: "x", y: "y", fill: "rgba(0, 0, 0, 0.5)" })],
    });
    expect(rgba).toMatch(/(<circle [^>]+\/>){3}/);
  });

  it("embeds heatmaps of many cells as a PNG image with a color legend", () => {
    // More cells than are drawn as rectangles.
    const svg = renderToSVG(
      {
        width: 300,
        height: 200,
        locale: "en-US",
        marks: [heatmap(cellGrid(64 * 65), { x: "x", y: "y", color: "v" })],
      },
      { idPrefix: "cells" },
    );
    expect(svg).toContain("<image");
    expect(svg).toContain("data:image/png;base64,iVBOR");
    expect(svg).toContain('<linearGradient id="cells-ramp-0">');
    // Drawn pixel by pixel, by a presentation attribute.
    expect(svg).toContain('image-rendering="pixelated"');
  });
});

describe("renderToSVG under a page's style policy", () => {
  // Inlined into a page whose policy refuses style elements and attributes, it draws alike.
  it("writes no style element or attribute, only presentation attributes", () => {
    const charts = [
      { title: "Latency", marks: [line(metrics, { x: "t", y: ["api", "db"] })] },
      { marks: [heatmap(cellGrid(64 * 65), { x: "x", y: "y", color: "v" })] },
      { marks: [bar(metrics, { x: "t", y: "api" }), rule({ y: 150, label: "SLO" })] },
    ];
    for (const options of charts)
      for (const sizing of [{}, { sizing: "fluid", strokeScaling: "fixed" }] as const) {
        const svg = renderToSVG({ width: 480, height: 240, locale: "en-US", ...options }, sizing);
        expect(svg).not.toMatch(/<style|\sstyle=/);
        expect(svg).toMatch(/^<svg [^>]* direction="ltr">/);
        expect(svg).toContain('<g font-variant="tabular-nums">');
      }
  });

  it("turns kerning off in the root's style alone for supplied fonts", () => {
    const fonts = prepareFonts([
      {
        family: "Fixture",
        data: new Uint8Array(
          readFileSync(new URL("../fixtures/pdf-fonts/sans.ttf", import.meta.url)),
        ),
      },
    ]);
    const svg = renderToSVG({
      width: 480,
      height: 240,
      locale: "en-US",
      theme: { style: { text: { font: "Fixture" } } },
      marks: [line(metrics, { x: "t", y: "api" })],
      fonts,
    });
    expect(svg.match(/\sstyle="[^"]*"/g)).toEqual([' style="font-kerning:none"']);
    expect(svg).toMatch(
      /^<svg [^>]* direction="ltr" font-variant="none" style="font-kerning:none">/,
    );
    // Axes' numerals tabular, their ligatures still off.
    expect(svg).toContain(
      '<g font-variant="no-common-ligatures no-discretionary-ligatures no-historical-ligatures no-contextual tabular-nums">',
    );
  });
});

/** Cells, 64 to a row, valued by their place, with `missing` ones' values left out. */
function cellGrid(count: number, missing: readonly number[] = []) {
  const x = Array.from({ length: count }, (_, i) => i % 64);
  const y = Array.from({ length: count }, (_, i) => Math.floor(i / 64));
  const v: (number | null)[] = Array.from({ length: count }, (_, i) => i);
  for (const i of missing) v[i] = null;
  return table({ x, y, v });
}

/** The cells a static SVG draws as rectangles: each one's box and its fill. */
function drawnCells(svg: string) {
  const group = /<g shape-rendering="crispEdges">(.*?)<\/g>/.exec(svg)?.[1] ?? "";
  return [
    ...group.matchAll(
      /<rect x="([\d.e+-]+)" y="([\d.e+-]+)" width="([\d.e+-]+)" height="([\d.e+-]+)" fill="(#[0-9a-f]{6})"\/>/g,
    ),
  ].map((m) => ({ box: m.slice(1, 5).map(Number), fill: m[5]! }));
}

describe("heatmaps of few cells in static SVG", () => {
  it("draw up to 4,096 cells as a rectangle each, and more as an image", () => {
    const draw = (count: number, missing?: number[]) =>
      renderToSVG({
        width: 600,
        height: 400,
        marks: [heatmap(cellGrid(count, missing), { x: "x", y: "y", color: "v" })],
      });
    const shapes = draw(4096);
    expect(drawnCells(shapes)).toHaveLength(4096);
    expect(shapes).not.toContain("<image");
    const image = draw(4097);
    expect(drawnCells(image)).toHaveLength(0);
    expect(image).toContain("<image");
    // Cells without a value are not drawn, nor counted.
    expect(drawnCells(draw(4098, [0, 1]))).toHaveLength(4096);
  });

  it("keep cells of any width their size", () => {
    // Cells a billionth of a unit wide.
    const svg = renderToSVG({
      width: 300,
      height: 200,
      marks: [
        heatmap(table({ x: [0, 1], y: [0, 0], v: [1, 2] }), {
          x: "x",
          y: "y",
          color: "v",
          xStep: 1e-9,
        }),
      ],
    });
    const cells = drawnCells(svg);
    expect(cells).toHaveLength(2);
    for (const { box } of cells) expect(box[2]).toBeGreaterThan(0);
  });

  it("keep cells thinner than a tenth of a pixel their size", () => {
    // 4,096 cells in one row of a 300 px chart: each about 0.06 px wide.
    const row = table({
      x: Array.from({ length: 4096 }, (_, i) => i),
      y: category(Array.from({ length: 4096 }, () => "r")),
      v: Array.from({ length: 4096 }, (_, i) => i),
    });
    const svg = renderToSVG({
      width: 300,
      height: 200,
      marks: [heatmap(row, { x: "x", y: "y", color: "v" })],
    });
    const cells = drawnCells(svg);
    expect(cells).toHaveLength(4096);
    for (const { box } of cells) expect(box[2]).toBeGreaterThan(0);
    // Neighbors still share their edges.
    const sorted = cells.map(({ box }) => box).sort((a, b) => a[0]! - b[0]!);
    for (let k = 1; k < sorted.length; k++)
      expect(sorted[k]![0]).toBeCloseTo(sorted[k - 1]![0]! + sorted[k - 1]![2]!, 6);
  });

  it("draw each cell between its edges, in the color its image shows it", () => {
    const data = table({
      x: category(["a", "b", "c", "a", "b"]),
      y: category(["p", "p", "p", "q", "q"]),
      v: [1, 5, 2, 8, 3],
    });
    const config = {
      width: 300,
      height: 200,
      marks: [heatmap(data, { x: "x", y: "y", color: "v" })],
    };
    const model = new ChartModel(config, undefined, staticCompilers());
    model.setSize(300, 200, 1);
    const raster = model.scene(estimateText).panels[0]!.marks[0] as RasterGeometry;
    const cells = raster.cells!()!;
    expect(cells.count).toBe(5);
    const [x, y] = [xScale(model)!, yScale(model)!];
    const half = [Math.abs(x.bandwidth!) / 2, Math.abs(y.bandwidth!) / 2];
    const drawn = drawnCells(renderToSVG(config));
    for (let k = 0; k < cells.count; k++) {
      const [x0, y0, x1, y1] = cells.boxes.subarray(k * 4, k * 4 + 4);
      // Its band along each axis.
      const [cx, cy] = [(x0! + x1!) / 2, (y0! + y1!) / 2];
      expect(x1! - x0!).toBeCloseTo(2 * half[0]!, 6);
      expect(y1! - y0!).toBeCloseTo(2 * half[1]!, 6);
      // The image's pixel at its center, in the same bytes.
      const column = Math.floor(((cx - raster.x) / raster.width) * raster.columns);
      const row = Math.floor(((cy - raster.y) / raster.height) * raster.rows);
      const at = (row * raster.columns + column) * 4;
      expect(Array.from(cells.colors.subarray(k * 4, k * 4 + 4))).toEqual(
        Array.from(raster.pixels.subarray(at, at + 4)),
      );
      const hex = Array.from(cells.colors.subarray(k * 4, k * 4 + 3))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      // Written to a tenth of a pixel, edge by edge, so that neighbors meet.
      const tenth = (value: number) => Math.round(value * 10) / 10;
      const [left, top, right, bottom] = [x0!, y0!, x1!, y1!].map(tenth) as [
        number,
        number,
        number,
        number,
      ];
      expect(drawn[k]).toEqual({
        box: [left, top, tenth(right - left), tenth(bottom - top)],
        fill: `#${hex}`,
      });
    }
  });

  it("draw a sparse heatmap's two cells over a wide range as two rectangles", () => {
    // Two cells far apart on a lattice of a million slots, and a row of no value.
    const sparse = table({ x: [0, 1_000_000, 500], y: [0, 0, 0], v: [1, 2, Number.NaN] });
    const svg = renderToSVG({
      width: 300,
      height: 200,
      marks: [heatmap(sparse, { x: "x", y: "y", color: "v" })],
    });
    expect(drawnCells(svg)).toHaveLength(2);
  });

  it("draw calendars and 2D histograms of few cells as rectangles too", () => {
    const day = 86_400_000;
    const days = table({
      day: time(Array.from({ length: 60 }, (_, i) => Date.UTC(2026, 0, 1) + i * day)),
      n: Array.from({ length: 60 }, (_, i) => i % 9),
    });
    const calendar = renderToSVG({
      width: 600,
      height: 200,
      timeZone: "UTC",
      marks: [heatmap(days, { date: "day", color: "n", calendar: "weeks" })],
    });
    expect(drawnCells(calendar)).toHaveLength(60);
    const pairs = table({ x: [0, 1, 2, 3, 3], y: [3, 2, 1, 0, 0] });
    const binned = renderToSVG({
      width: 300,
      height: 200,
      marks: [histogram(pairs, { x: "x", y: "y", bins: 2 })],
    });
    expect(drawnCells(binned).length).toBeGreaterThan(0);
    expect(binned).not.toContain("<image");
  });

  it("draw a selection over cells as rectangles: the cells dimmed, and the selected ones lit", () => {
    const data = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], v: [1, 2, 3, 4] });
    const store = selectionStore(data);
    store.set("focus", selectRows(new RowSet(data).add(3)));
    const svg = renderToSVG({
      width: 300,
      height: 200,
      marks: [heatmap(data, { x: "x", y: "y", color: "v" })],
      rowSelection: rowSelection({ store, channel: "focus" }),
    });
    expect(svg).not.toContain("<image");
    // The whole drawn dimmed, then the selected cell over it.
    expect(svg).toMatch(
      /<g opacity="[\d.]+"><g shape-rendering="crispEdges">(<rect [^>]+\/>){4}<\/g><\/g>/,
    );
  });
});

describe("renderToSVG with fonts", () => {
  const font = (name: string) =>
    new Uint8Array(readFileSync(new URL(`../fixtures/pdf-fonts/${name}`, import.meta.url)));
  // Latin text, and a star only the symbols face has.
  const fonts = prepareFonts([
    { family: "Fixture", data: font("sans.ttf") },
    { family: "Symbols", data: font("symbols.ttf") },
  ]);
  const chart = (family: string, marks = [line(metrics, { x: "t", y: "api" })]) => ({
    width: 320,
    height: 200,
    fonts,
    theme: { style: { text: { font: family } } },
    x: { title: "Rank \u2605" },
    marks,
  });
  const refusal =
    'fonts do not cover U+2605 in "Fixture"; supply a font covering it and add its family to the theme\'s font list';

  it("fall back along the theme's font list glyph by glyph, as PDF export does", () => {
    const svg = renderToSVG(chart("Fixture, Symbols"));
    expect(svg).toContain("Rank \u2605");
    expect(svg).toContain('font-family="Fixture, Symbols"');
    expect(renderToPDF(chart("Fixture, Symbols")).byteLength).toBeGreaterThan(0);
  });

  it("measure and check coverage of the glyphs that make it into the SVG", () => {
    const shown = {
      ...chart("Fixture"),
      title: "Or\0ders",
      x: { title: "Ra\udfffnk" },
      marks: [line(metrics, { x: "t", y: "api" }), rule({ y: 150, label: "Go\ufffeal" })],
    };
    const svg = renderToSVG(shown);
    expect(svg).toContain(">Orders</");
    expect(svg).toContain(">Rank</");
    expect(svg).toContain(">Goal</");
  });

  it("refuse text no font in the list covers, wherever it is drawn, as PDF export does", () => {
    // An axis title, which nothing measures for its layout.
    expect(() => renderToSVG(chart("Fixture"))).toThrow(refusal);
    expect(() => renderToPDF(chart("Fixture"))).toThrow(
      `${refusal} or to fallback, or set missingGlyph to a covered replacement`,
    );
    const quiet = { ...chart("Fixture"), x: {} };
    for (const [kind, mark] of [
      ["rule", rule({ y: 150, label: "\u2605" })],
      ["text", text({ x: start, y: 150, label: "\u2605" })],
      ["custom", custom({ draw: (c) => c.text(10, 10, "\u2605") })],
    ] as const)
      expect(
        () => renderToSVG({ ...quiet, marks: [line(metrics, { x: "t", y: "api" }), mark] }),
        kind,
      ).toThrow(refusal);
    expect(() => renderToSVG({ ...quiet, title: "\u2605" })).toThrow(refusal);
    expect(() =>
      renderToSVG({
        ...quiet,
        marks: [line(metrics, { x: "t", y: ["api", "db"] })],
        legend: { title: "\u2605" },
      }),
    ).toThrow(refusal);
  });

  it("leave text they do not cover to the page in snapshots, which a page draws", () => {
    const { html } = renderToSnapshot(
      {
        ...chart("Fixture"),
        y: { format: () => "\u2605" },
        marks: [
          line(metrics, { x: "t", y: ["api", "db"] }),
          text({ x: start, y: 150, label: "\u2605" }),
        ],
        legend: { title: "\u2605" },
      },
      { width: 320, height: 200, idPrefix: "stars", fonts },
    );
    expect(html.split("\u2605").length).toBeGreaterThan(4);
  });
});
