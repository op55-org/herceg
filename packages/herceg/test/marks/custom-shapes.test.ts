// The index of custom marks' items by their shapes (marks/custom-shapes.ts).
import { describe, expect, it, vi } from "vitest";
import { estimateText } from "../../src/layout/text.ts";
import { ShapeIndex } from "../../src/marks/custom-shapes.ts";
import type { PathShape } from "../../src/scene/scene.ts";

const square = (x: number, y: number, side = 10): PathShape => ({
  d: `M${x} ${y}h${side}v${side}h${-side}Z`,
  fill: "#000000",
  stroke: undefined,
  strokeWidth: 0,
  opacity: 1,
  dash: undefined,
});

const indexOf = (shapes: PathShape[], bounds = { x: -1000, y: -1000, width: 3000, height: 3000 }) =>
  new ShapeIndex(
    shapes,
    shapes.map((_, i) => ({ start: i, end: i + 1 })),
    "12px sans-serif",
    12,
    estimateText,
    bounds,
  );

/** What a query finds: the stroke nearest it within reach, else the fill holding it (at 0), else the fill beside it. */
const at = (found: ReturnType<ShapeIndex["find"]>) =>
  found &&
  (found.near ?? (found.fill === undefined ? found.beside : { group: found.fill, distance: 0 }));

describe("the shapes index", () => {
  it("finds a shape among more overlapping it than a call takes arguments", () => {
    const index = indexOf(Array.from({ length: 150_000 }, () => square(0, 0)));
    expect(at(index.find(5, 5, 4))?.group).toBe(149_999);
  });

  it("finds items through its grid whatever the boxes' extent", () => {
    // Over 256 items: one from far off the plot across it, the rest near the origin.
    const shapes = [
      { ...square(0, 0), d: "M-100000 0H1000V10H-100000Z" },
      ...Array.from({ length: 300 }, (_, i) =>
        square(100 + (i % 20) * 12, 100 + Math.floor(i / 20) * 12),
      ),
    ];
    const index = indexOf(shapes);
    expect(at(index.find(105, 105, 0))?.group).toBe(1);
    expect(at(index.find(-500, 5, 0))?.group).toBe(0);
    expect(index.find(1500, 5, 4)).toBeUndefined();
  });

  it("file large items in no cell, in a grid of bounded sides, the last painted still found", () => {
    // What typed arrays its grid makes, by length.
    const made: number[] = [];
    const Plain = Uint32Array;
    vi.stubGlobal(
      "Uint32Array",
      class extends Plain {
        constructor(...given: [number]) {
          super(...given);
          if (typeof given[0] === "number") made.push(given[0]);
        }
      },
    );
    try {
      // Large and dense: cells sized by density (24 pixels) would file each in about 100.
      const count = 2000;
      const dense = indexOf(
        Array.from({ length: count }, (_, i) => square(i % 150, i % 7, 234)),
        { x: -400, y: -250, width: 1200, height: 750 },
      );
      expect(at(dense.find(160, 100, 0))?.group).toBe(count - 1);
      expect(made.length).toBeGreaterThan(0);
      expect(Math.max(...made)).toBeLessThanOrEqual(64 * count);
      made.length = 0;
      // Bounds of any size take about a thousand cells a side.
      const wide = indexOf(
        Array.from({ length: 300 }, (_, i) => square(i * 3000, i * 3000)),
        { x: 0, y: 0, width: 1e6, height: 1e6 },
      );
      expect(at(wide.find(3005, 3005, 0))?.group).toBe(1);
      expect(Math.max(...made)).toBeLessThanOrEqual(1025 ** 2 + 1);
      made.length = 0;
      // Items close together take the cells they are in, however large the bounds.
      const close = indexOf(
        Array.from({ length: 257 }, () => square(6000, 4000)),
        { x: 0, y: 0, width: 12_000, height: 9000 },
      );
      expect(at(close.find(6005, 4005, 0))?.group).toBe(256);
      expect(close.find(100, 100, 4)).toBeUndefined();
      expect(Math.max(...made)).toBeLessThanOrEqual(257);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keep boxes that enclose the shapes, far off or at fractions of a pixel", () => {
    // A bar from far off the plot visibly ends at x 80.25.
    const long: PathShape = { ...square(0, 0), d: "M-1000000000 0H80.25V10H-1000000000Z" };
    const bounds = { x: -100, y: -100, width: 300, height: 300 };
    for (const count of [1, 257]) {
      const index = indexOf(
        Array.from({ length: count }, () => long),
        bounds,
      );
      expect(at(index.find(80.2, 5, 0))?.group, `${count}`).toBe(count - 1);
      expect(index.box(0)).toEqual({ x: -1e9, y: 0, width: 1e9 + 80.25, height: 10 });
    }
  });

  it("find curves as drawn, however far zooming stretches them", () => {
    // A curve 10 px wide a million pixels across, through (200, 150).
    const stroke: PathShape = {
      ...square(0, 0),
      d: "M-507299.75 -749775C-507299.75 250225 492700.25 250225 492700.25 -749775",
      fill: "none",
      stroke: "#000000",
      strokeWidth: 10,
    };
    const index = indexOf([stroke]);
    expect(at(index.find(200, 150, 4))?.distance).toBe(0);
    expect(index.find(200, 162, 4)).toBeUndefined();
  });

  it("find arcs as drawn, circles and ellipses enlarged by zooming", () => {
    // Outlines 1 px wide through (200, 150), at an eighth of a turn, where a
    // quarter turn's cubic strays furthest.
    for (const [rx, ry] of [
      [20_000, 20_000],
      [40_000, 10_000],
    ] as const) {
      const [cx, cy] = [200 - rx * Math.cos(Math.PI / 8), 150 - ry * Math.sin(Math.PI / 8)];
      const ellipse: PathShape = {
        ...square(0, 0),
        d: `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`,
        fill: "none",
        stroke: "#000000",
        strokeWidth: 1,
      };
      const index = indexOf([ellipse]);
      expect(at(index.find(200, 150, 0.5))?.distance, `${rx} × ${ry}`).toBe(0);
    }
  });

  it("pick strokes only where they paint, their ends butt however their points repeat", () => {
    const stroked = (d: string, strokeWidth: number): PathShape => ({
      ...square(0, 0),
      d,
      fill: "none",
      stroke: "#000000",
      strokeWidth,
    });
    // A closed path of one point paints nothing: the square under it is found.
    const dot = indexOf([square(95, 95), stroked("M100 100Z", 10)]);
    expect(at(dot.find(100, 100, 0))?.group).toBe(0);
    // A line whose first point repeats ends butt there, as drawn.
    const line = indexOf([stroked("M0 50L0 50L10 50", 4)]);
    expect(line.find(-1, 50, 0)).toBeUndefined();
    expect(at(line.find(1, 51, 0))?.distance).toBe(0);
    // Round joins paint only outside the turn, past the segment before:
    // none where a path goes straight on.
    const straight = indexOf([stroked("M100 100L101 100L102 100", 10)]);
    expect(straight.find(99.8, 100, 0)).toBeUndefined();
    const turning = indexOf([stroked("M100 100L110 100L110 110", 10)]);
    expect(at(turning.find(113, 97, 0))?.distance).toBe(0);
    expect(turning.find(116, 94, 0)).toBeUndefined();
  });

  it("find shapes at the grid's edges, and leave those far past its bounds out of it", () => {
    const shapes = Array.from({ length: 257 }, () => square(0, 0, 32));
    const index = indexOf(shapes);
    expect(at(index.find(32, 16, 0))?.group).toBe(256);
    expect(at(index.find(16, 32, 0))?.group).toBe(256);
    // One drawn far away is not filed, and does not coarsen the grid.
    const bounded = indexOf([square(-1e9, -1e9), ...shapes], {
      x: -100,
      y: -100,
      width: 300,
      height: 300,
    });
    expect(at(bounded.find(16, 16, 0))?.group).toBe(257);
    expect(bounded.find(-1e9 + 5, -1e9 + 5, 0)).toBeUndefined();
    expect(bounded.box(0)).toEqual({ x: -1e9, y: -1e9, width: 10, height: 10 });
  });

  it("find the last painted of shapes as near, and fills by their shapes, not their boxes", () => {
    const triangle: PathShape = { ...square(0, 0), d: "M0 0L20 0L0 20Z" };
    const index = indexOf([square(0, 0, 30), triangle]);
    expect(at(index.find(5, 5, 0))?.group).toBe(1);
    // Inside the triangle's box, outside the triangle: the square under it.
    expect(at(index.find(15, 15, 0))?.group).toBe(0);
  });
});
