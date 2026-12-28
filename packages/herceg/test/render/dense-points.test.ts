// Many opaque points in exports: dots in short paths, each place once.

import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { point, renderToSVG, table } from "../../src/index.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticRaster } from "../../src/render/static.ts";

/** Points on a lattice that repeats, so that a third of them stand on another. */
const COUNT = 3000;
const lattice = table({
  x: Float64Array.from({ length: COUNT }, (_, i) => (i * 7) % 50),
  y: Float64Array.from({ length: COUNT }, (_, i) => Math.floor(i / 50) % 40),
  size: Float64Array.from({ length: COUNT }, (_, i) => i % 3),
});
const chart = (options: object, rows = lattice) => ({
  width: 400,
  height: 240,
  marks: [point(rows, { x: "x", y: "y", fill: "#ff0000", ...options })],
});

/** Where the dots of `svg`'s paths stand, by their stroke's width. */
function dotsOf(svg: string): Map<string, string[]> {
  const dots = new Map<string, string[]>();
  for (const [, width, paths] of svg.matchAll(
    /<g fill="none" stroke="#ff0000" stroke-width="([\d.]+)" stroke-linecap="round">(.*?)<\/g>/g,
  )) {
    const places: string[] = [];
    for (const [, d] of paths!.matchAll(/ d="([^"]*)"/g)) {
      const steps = [...d!.matchAll(/[Mm](-?[\d.]+) (-?[\d.]+)h0/g)];
      expect(steps.length).toBeLessThanOrEqual(50);
      let [x, y] = [0, 0];
      for (const [, dx, dy] of steps) {
        x += Number(dx);
        y += Number(dy);
        places.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
      }
    }
    dots.set(width!, places);
  }
  return dots;
}

/** Where the circles of `svg`'s arcs stand, each place once. */
function circlesOf(svg: string): Set<string> {
  const places = new Set<string>();
  for (const [, x, y, r] of svg.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+) /g))
    places.add(`${(Number(x) + Number(r)).toFixed(1)} ${Number(y).toFixed(1)}`);
  return places;
}

describe("many opaque points in exports", () => {
  it("draws a dot in every place a point stands, once, in short paths", () => {
    // The same places in circles, of parts of the rows too few for dots; the
    // corners keep each part's scales the whole's.
    const circles = (from: number, to: number) => {
      const of = (name: "x" | "y", ends: number[]) =>
        Float64Array.from([...Array.from(lattice.numbers(name)).slice(from, to), ...ends]);
      const [x, y] = [of("x", [0, 49]), of("y", [0, 39])];
      return circlesOf(renderToSVG(chart({}, table({ x, y, size: new Float64Array(x.length) }))));
    };
    const places = new Set([...circles(0, 1500), ...circles(1500, COUNT)]);
    const dots = [...dotsOf(renderToSVG(chart({}))).values()].flat();
    expect(dots.length).toBe(2000);
    expect(new Set(dots)).toEqual(places);
  });

  it("keeps each size of bubbles, and lets dots scale where lines keep their width", () => {
    const svg = renderToSVG(chart({ size: "size", radiusRange: [2, 6] }), {
      strokeScaling: "fixed",
    });
    const dots = dotsOf(svg);
    expect(dots.size).toBe(3);
    expect([...dots.keys()].map(Number).at(-1)).toBe(12);
    for (const [path] of svg.matchAll(/<path[^>]*h0[^>]*>/g))
      expect(path).not.toContain("non-scaling-stroke");
  });

  it("fills other symbols in short paths", () => {
    const svg = renderToSVG(chart({ symbol: "square" }));
    const paths = [...svg.matchAll(/ d="((?:M[^MZ]*Z)+)"/g)].map(
      ([, d]) => d!.split("M").length - 1,
    );
    expect(paths.reduce((sum, count) => sum + count, 0)).toBe(COUNT);
    expect(Math.max(...paths)).toBe(50);
  });

  it("keeps them one path of circles in images resvg draws, which short paths slow", () => {
    const paths = (longPaths: boolean) =>
      staticRaster("to_image", chart({}), {}, undefined, undefined, longPaths).svg.match(
        /<path[^>]* d="M[^"]*(a|h0)[^"]*"/g,
      )!.length;
    expect([paths(true), paths(false)]).toEqual([1, 40]);
  });

  it("draws them in PDF as lines of a hundredth of a pixel, in short paths", () => {
    const bytes = Buffer.from(renderToPDF(chart({})));
    const start = bytes.indexOf("stream\n") + 7;
    const content = inflateSync(
      bytes.subarray(start, bytes.indexOf("\nendstream", start)),
    ).toString();
    const [, dots] = content.match(/1 0 0 RG [\d.]+ w 1 J[^\n]*\n([^Q]*)Q/)!;
    const paths = dots!.split("S\n").slice(0, -1);
    expect(paths.map((path) => path.split(" l\n").length - 1)).toEqual(Array(40).fill(50));
    const [, x, y, end, level] = paths[0]!.match(/^([\d.]+) ([\d.]+) m ([\d.]+) ([\d.]+) l\n/)!;
    expect([Number(end) - Number(x), level]).toEqual([expect.closeTo(0.01, 5), y]);
  });

  it("draws no points in PDF without reading their color", () => {
    const none = table({ x: [1], y: [Number.NaN], size: [1] });
    expect(() =>
      renderToPDF(chart({ symbol: "square", fill: "inherit" }, none as never)),
    ).not.toThrow();
  });
});
