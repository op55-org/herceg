// Charts of more bars than pixels, and of boxes and candles as thin: SVG
// and PDF, which write rounded numbers, keep every one the canvas draws, at
// its place and thickness.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { violin } from "../../src/marks/violin.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import { ChartModel } from "../../src/model/model.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import type {
  AreaGeometry,
  LineGeometry,
  RectGeometry,
  SegmentGeometry,
} from "../../src/scene/scene.ts";

const teams = (count: number) =>
  table({
    team: Array.from({ length: count }, (_, i) => `Team ${i + 1}`),
    a: Array.from({ length: count }, (_, i) => 1 + ((i * 37) % 101)),
    b: Array.from({ length: count }, (_, i) => 1 + ((i * 53) % 89)),
    kind: Array.from({ length: count }, (_, i) => ["x", "y", "z"][i % 3]!),
  });
const crowd = teams(5000);
const chart = (marks: StaticOptions["marks"], width = 400, height = 300): StaticOptions => ({
  width,
  height,
  legend: false,
  marks,
});

/** What the canvas traces: the geometry of the same scene, unrounded. */
function drawn<G>(options: StaticOptions, kind: string): G[] {
  const model = new ChartModel(options, undefined, staticCompilers());
  model.setSize(options.width!, options.height!, 1);
  return model
    .scene(estimateText)
    .panels[0]!.marks.filter((g) => g.kind === kind) as unknown as G[];
}

/** The path data in an SVG that `matching` matches. */
const paths = (svg: string, matching: RegExp) =>
  [...svg.matchAll(/ d="([^"]*)"/g)].map((m) => m[1]!).filter((d) => matching.test(d));
const numbers = (d: string) => (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);

/** What a PDF's one page draws. */
function pageOf(options: StaticOptions): string {
  const pdf = Buffer.from(renderToPDF(options));
  const at = pdf.indexOf("stream\n") + 7;
  return inflateSync(pdf.subarray(at, pdf.indexOf("\nendstream", at))).toString("latin1");
}

/** Checks that each of the SVG's rectangles is the canvas's, in its paint, thin side within 5%. */
function sameBars(options: StaticOptions, thin: 0 | 1, count: number) {
  const canvas = drawn<RectGeometry>(options, "rect").filter((g) => g.count > 0);
  const output = renderToSVG(options);
  const svg = paths(output, /h.*v.*Z/);
  expect(svg).toHaveLength(canvas.length);
  let bars = 0;
  // Bounds are gathered: an assertion per number would take seconds.
  let [moved, thinned, across, open] = [0, 0, 0, 0];
  canvas.forEach(({ rects, count, fill }, g) => {
    // x, y, width, height, and the width back.
    const written = numbers(svg[g]!);
    expect(output).toContain(`<path d="${svg[g]}" fill="${fill}"`);
    expect(written).toHaveLength(count * 5);
    bars += count;
    for (let i = 0; i < count; i++) {
      const [at, own] = [i * 5, i * 4];
      const thick = rects[own + 2 + thin]!;
      const off = (k: number) => Math.abs(written[at + k]! - rects[own + k]!);
      moved = Math.max(moved, off(thin) / thick);
      thinned = Math.max(thinned, off(2 + thin) / thick);
      across = Math.max(across, off(1 - thin), off(3 - thin));
      open = Math.max(open, Math.abs(written[at + 2]! + written[at + 4]!));
    }
  });
  expect(bars).toBe(count);
  expect(moved).toBeLessThan(0.06);
  expect(thinned).toBeLessThan(0.06);
  expect(across).toBeLessThan(0.051);
  expect(open).toBe(0);
}

describe("bars thinner than SVG's tenth of a pixel", () => {
  it("stand upright where the canvas has them", () => {
    sameBars(chart([bar(crowd, { x: "team", y: "a" })]), 0, 5000);
    // A width halfway between two numbers written: its way back is as wide.
    sameBars(chart([bar(teams(2), { x: "team", y: "a", width: { px: 0.125 } })]), 0, 2);
  });

  it("lie where the canvas has them", () => {
    sameBars(chart([bar(crowd, { x: "a", y: "team" })]), 1, 5000);
  });

  it("keep their colors by category, and stacks their segments", () => {
    const by = { color: { field: "kind" } } as const;
    sameBars(chart([bar(crowd, { x: "a", y: "team", encode: by })]), 1, 5000);
    sameBars(chart([bar(crowd, { x: "team", y: ["a", "b"], stack: true })]), 0, 10_000);
  });

  it.each([
    [0, { x: "team", y: "a" }],
    [1, { x: "a", y: "team" }],
  ] as const)("are a waterfall's steps too, joined by its connectors (axis %i)", (thin, fields) => {
    const options = chart([waterfall(crowd, fields)]);
    sameBars(options, thin, 5000);
    const [{ coords, count, thickness }] = drawn<SegmentGeometry>(options, "segments") as [
      SegmentGeometry,
    ];
    expect(count).toBe(4999);
    const [svg] = paths(renderToSVG(options), /^(M[\d. ]+L[\d. ]+){4999}$/);
    const written = numbers(svg!);
    expect(written).toHaveLength(count * 4);
    // The PDF measures its labels in its own font, so its plot stands elsewhere: its lines' lengths.
    const lengths = [...pageOf(options).matchAll(/^(\S+) (\S+) m\n(\S+) (\S+) l$/gm)]
      .map((m) => Math.abs(Number(m[thin + 3]) - Number(m[thin + 1])))
      .filter((length) => length > 0 && length < thickness!);
    expect(lengths).toHaveLength(count);
    let off = 0;
    for (let k = 0; k < count; k++) {
      const [p, q] = [k * 4 + thin, k * 4 + thin + 2];
      const length = Math.abs(coords[q]! - coords[p]!);
      off = Math.max(off, Math.abs(written[p]! - coords[p]!), Math.abs(written[q]! - coords[q]!));
      off = Math.max(off, Math.abs(lengths[k]! - length) / 2);
    }
    expect(off).toBeLessThan(0.06 * thickness!);
  });

  it("are a histogram's bins too", () => {
    const values = table({ v: Array.from({ length: 1000 }, (_, i) => i) });
    const edges = Array.from({ length: 1001 }, (_, i) => i);
    sameBars(chart([histogram(values, { x: "v", bins: edges, shrink: 0.1 })]), 0, 1000);
  });

  it("are listed and targeted as drawn", () => {
    const options = chart([bar(teams(400), { x: "a", y: "team" })], 300, 120);
    const { output, items } = renderToSVG(options, { report: "items", tooltip: "title" });
    expect(items).toHaveLength(400);
    const [bars, ...targets] = paths(output, /h.*v.*Z/);
    expect(targets).toHaveLength(400);
    expect(targets.join("")).toBe(bars);
    const [{ rects }] = drawn<RectGeometry>(options, "rect") as [RectGeometry];
    const boxes = items.flatMap(({ box }) => [box.x, box.y, box.width, box.height]);
    expect(Math.max(...boxes.map((v, k) => Math.abs(v - rects[k]!)))).toBeLessThan(1e-4);
    // Bins of unequal widths are all written as finely as the thinnest, and so are their targets.
    const values = table({ v: [0.00005, 0.001, 0.5] });
    const uneven = histogram(values, { x: "v", bins: [0, 0.0001, 0.0017, 1] });
    const [bins, ...own] = paths(renderToSVG(chart([uneven]), { tooltip: "title" }), /h.*v.*Z/);
    expect(own).toHaveLength(3);
    expect(own.join("")).toBe(bins);
  });

  it("keep their size in PDF, 50,000 of them within 36 bytes each in SVG", () => {
    const options = chart([bar(teams(50_000), { x: "a", y: "team" })]);
    const svg = renderToSVG(options);
    expect(svg.length).toBeLessThan(50_000 * 36);
    const heights = [...pageOf(options).matchAll(/ (\S+) re$/gm)].map((m) => Number(m[1]));
    const [{ rects }] = drawn<RectGeometry>(options, "rect") as [RectGeometry];
    const own = heights.filter((h) => Math.abs(h / rects[3]! - 1) < 0.05);
    expect(own).toHaveLength(50_000);
  });
});

describe("boxes and candles thinner than SVG's tenth of a pixel", () => {
  // One group whose values are close on its axis, and more groups than pixels.
  const close = table({
    g: Array.from({ length: 64 }, () => "A"),
    v: Array.from({ length: 64 }, (_, i) => i),
  });
  const wide = { domain: [0, 1e6] } as const;
  const groups = table({
    g: Array.from({ length: 6000 }, (_, i) => `Group ${Math.floor(i / 4)}`),
    v: Array.from({ length: 6000 }, (_, i) => (i % 4) + 1),
  });
  // Bodies as wide as the least time between candles, a hundred-thousandth of x.
  const prices = table({ t: [0, 1, 1e5], o: [3, 3, 3], h: [4, 4, 4], l: [0, 0, 0], c: [1, 1, 1] });
  const upright = { x: "g", y: "v" } as const;

  it.each([
    ["boxes of close values", { ...chart([boxplot(close, upright)]), y: wide }, 1, 1],
    ["lying boxen", { ...chart([boxen(close, { x: "v", y: "g" })]), x: wide }, 0, 5],
    ["violins' boxes", { ...chart([violin(close, upright)]), y: wide }, 1, 1],
    ["boxes of 1,500 groups", chart([boxplot(groups, upright)]), 0, 1500],
    [
      "candles",
      chart([candlestick(prices, { x: "t", open: "o", high: "h", low: "l", close: "c" })]),
      0,
      3,
    ],
  ] as const)("stand where the canvas has them: %s", (_, options, thin, count) => {
    sameBars(options, thin, count);
  });
});

describe("lines and areas over as many categories", () => {
  it("have the canvas's points, to a tenth of a pixel", () => {
    const near = (written: number[], coords: ArrayLike<number>, count: number) => {
      let off = 0;
      for (let i = 0; i < count * 2; i++) off = Math.max(off, Math.abs(written[i]! - coords[i]!));
      expect(off).toBeLessThan(0.051);
    };
    const lines = chart([line(crowd, { x: "team", y: "a" })]);
    const [{ path }] = drawn<LineGeometry>(lines, "line") as [LineGeometry];
    const [traced] = paths(renderToSVG(lines), /^M[^MZHVhv]{2000,}$/);
    expect(numbers(traced!)).toHaveLength(path.count * 2);
    near(numbers(traced!), path.coords, path.count);

    const areas = chart([area(crowd, { x: "team", y: "a" })]);
    const [{ upper }] = drawn<AreaGeometry>(areas, "area") as [AreaGeometry];
    const [filled] = paths(renderToSVG(areas), /^M[^MZHVhv]{2000,}Z$/);
    near(numbers(filled!), upper.coords, upper.count);
  });
});

describe("ordinary bars", () => {
  it("are written to a tenth of a pixel, a tiny value's too", () => {
    const few = table({ team: ["A", "B", "C"], v: [3, 0.001, 7] });
    const [upright] = paths(renderToSVG(chart([bar(few, { x: "team", y: "v" })])), /h.*v.*Z/);
    expect(upright).toBe(
      "M46.8 162.9C46.8 160.6 48.5 158.9 50.8 158.9L133.8 158.9C136 158.9 137.8 160.6 137.8 162.9L137.8 272L46.8 272ZM160.5 272h91v0h-91ZM274.3 12C274.3 9.8 276 8 278.3 8L361.3 8C363.5 8 365.3 9.8 365.3 12L365.3 272L274.3 272Z",
    );
    const [lying] = paths(renderToSVG(chart([bar(few, { x: "v", y: "team" })])), /h.*v.*Z/);
    expect(lying).toBe(
      "M26 24.5L177.1 24.5C179.4 24.5 181.1 26.3 181.1 28.5L181.1 86.5C181.1 88.7 179.4 90.5 177.1 90.5L26 90.5ZM26 107h0.1v66h-0.1ZM26 189.5L384 189.5C386.2 189.5 388 191.3 388 193.5L388 251.5C388 253.7 386.2 255.5 384 255.5L26 255.5Z",
    );
  });
});
