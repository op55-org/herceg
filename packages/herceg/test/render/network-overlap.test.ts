import { describe, expect, it } from "vitest";
import { linksOverlap } from "../../src/render/network-overlap.ts";

/** Nodes at `places` (x, y each); `links` as "source-target", or "source-target:stroke". */
function overlap(places: number[], links: string): boolean {
  const at = Float64Array.from(places);
  const parsed = links.split(" ").map((link) => {
    const [ends, stroke = "0"] = link.split(":");
    const [source, target] = ends!.split("-").map(Number);
    return { source: source!, target: target!, stroke: Number(stroke) };
  });
  const count = Math.max(...parsed.map((link) => link.stroke)) + 1;
  const byStroke = Array.from({ length: count }, (_, s) =>
    parsed.filter((link) => link.stroke === s),
  );
  const ends = Int32Array.from(byStroke.flat().flatMap((link) => [link.source, link.target]));
  const strokes = byStroke.map((links, s) => ({
    first: byStroke.slice(0, s).flat().length,
    count: links.length,
  }));
  const nodes = Int32Array.from({ length: places.length / 2 }, (_, i) => i);
  return linksOverlap(nodes, ends, strokes, at);
}

// Rounding: what a place's arithmetic leaves of exact collinearity.
const ulp = 1e-14;

describe("links running along each other", () => {
  it("are found from nodes at one place, -0 and 0 alike", () => {
    expect(overlap([3, 4, 3, 4, 9, 9], "0-2")).toBe(true);
    expect(overlap([0, 1, -0, 1, 9, 9], "0-2")).toBe(true);
    expect(overlap([3, 4, 3, 4 + ulp, 9, 9], "0-2")).toBe(false);
  });

  it("are found where a place is not finite", () => {
    expect(overlap([0, 0, Number.NaN, 0, 5, 5], "0-2")).toBe(true);
    expect(overlap([0, 0, 0, Number.POSITIVE_INFINITY, 5, 5], "0-2")).toBe(true);
  });

  it("are found on one line where they overlap, whichever way they run", () => {
    const row = [0, 0, 1, 0, 2, 0, 3, 0];
    expect(overlap(row, "0-1 0-2")).toBe(true);
    expect(overlap(row, "1-0 2-0")).toBe(true);
    expect(overlap(row, "0-2 1-3")).toBe(true);
    expect(overlap([5, 0, 5, 1, 5, 3], "0-2 1-2")).toBe(true);
    expect(overlap([0, 0, 1, 7, 3, 21], "0-1 0-2")).toBe(true);
    expect(overlap([0, 0, 1, -0.3, 3, -0.9], "0-1 0-2")).toBe(true);
  });

  it("are found within rounding of one line, about 45° and at bins' edges", () => {
    expect(overlap([0, 0, 1, ulp, 2, 0], "0-1 0-2")).toBe(true);
    expect(overlap([100, 100, 101, 101 + 100 * ulp, 102.5, 102.5], "0-1 0-2")).toBe(true);
    expect(overlap([100, 100, 101 + 100 * ulp, 101, 102.5, 102.5], "0-1 0-2")).toBe(true);
    // Half a bin of crossings (1/64 px), and of slopes (2^-20).
    const crossing = 0.5 / 64;
    expect(overlap([0, crossing, 10, crossing, 20, crossing + 1e-13], "0-2 1-2")).toBe(true);
    expect(overlap([0, 0, 2 ** 20, 0.5, 2 ** 21, 1], "0-2 1-2")).toBe(true);
  });

  it("are not found where links only meet, cross, or run near each other", () => {
    expect(overlap([0, 0, 1, 0, 2, 0], "0-1 1-2")).toBe(false);
    expect(overlap([0, 0, 2, 2, 0, 2, 2, 0], "0-1 2-3")).toBe(false);
    expect(overlap([0, 0, 1, 0.001, 2, 0], "0-1 0-2")).toBe(false);
    // From one node at all but one angle, as at a hub.
    expect(overlap([0, 0, 100, 1, 100, 1.0001], "0-1 0-2")).toBe(false);
  });

  it("are not found between strokes", () => {
    expect(overlap([0, 0, 1, 0, 2, 0], "0-1 0-2:1")).toBe(false);
  });

  it("are found among many links on rows, where any one overlaps", () => {
    const places: number[] = [];
    const links: string[] = [];
    for (let row = 0; row < 100; row++)
      for (let i = 0; i < 100; i++) {
        places.push(i * 3.7, row * 2.9);
        if (i > 0) links.push(`${row * 100 + i - 1}-${row * 100 + i}:${(row + i) % 3}`);
      }
    expect(overlap(places, links.join(" "))).toBe(false);
    // Past a node on its row, in the stroke of the link it runs along.
    expect(overlap(places, [...links, `5000-5002:${(50 + 2) % 3}`].join(" "))).toBe(true);
  });
});
