import { describe, expect, it } from "vitest";
import { ArcPath, type ArcSink, inSector, traceSector } from "../../src/draw/arc.ts";
import { arcPathArea } from "../helpers/arc-area.ts";

/** A sink that records calls, flattening arcs into points every 0.01 radians. */
function recorder() {
  const points: [number, number][] = [];
  const calls: string[] = [];
  const sink: ArcSink = {
    moveTo: (x, y) => {
      calls.push("M");
      points.push([x, y]);
    },
    lineTo: (x, y) => {
      calls.push("L");
      points.push([x, y]);
    },
    bezierCurveTo: () => calls.push("C"),
    closePath: () => calls.push("Z"),
    rect: () => calls.push("R"),
    arc: (cx, cy, r, a0, a1, ccw) => {
      calls.push(ccw ? "a" : "A");
      const steps = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 0.01));
      for (let i = 0; i <= steps; i++) {
        const a = a0 + ((a1 - a0) * i) / steps;
        points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    },
  };
  return { sink, points, calls };
}

/** Distance from (x, y) to the line through the origin at `angle`. */
const offLine = ([x, y]: [number, number], angle: number) =>
  Math.abs(x * Math.sin(angle) - y * Math.cos(angle));

describe("traceSector", () => {
  it("traces a donut slice: outer arc clockwise, inner arc back", () => {
    const { sink, points, calls } = recorder();
    traceSector(sink, 0, 0, 50, 100, 0, Math.PI / 2, 0);
    expect(calls).toEqual(["M", "A", "a", "Z"]);
    for (const [x, y] of points) {
      expect([50, 100].some((r) => Math.abs(Math.hypot(x, y) - r) < 1e-9)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(-1e-9);
      expect(y).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it("moves sides inward by half the gap, parallel to themselves", () => {
    const { sink, points } = recorder();
    const [a0, a1] = [0.3, 1.4];
    traceSector(sink, 0, 0, 0, 100, a0, a1, 4);
    // The first and last points of the outer arc lie 2 px off the slice's edges.
    const outer = points.filter(([x, y]) => Math.abs(Math.hypot(x, y) - 100) < 1e-9);
    expect(offLine(outer[0]!, a0)).toBeCloseTo(2, 9);
    expect(offLine(outer.at(-1)!, a1)).toBeCloseTo(2, 9);
    // The slice's point sits where both moved sides meet: 2 px off each.
    const tip = points.at(-1)!;
    expect(offLine(tip, a0)).toBeCloseTo(2, 9);
    expect(offLine(tip, a1)).toBeCloseTo(2, 9);
  });

  it("draws whole rings as two circles, and thin slices with a smaller gap", () => {
    const ring = recorder();
    traceSector(ring.sink, 0, 0, 40, 80, 0, 2 * Math.PI, 2);
    expect(ring.calls).toEqual(["M", "A", "Z", "M", "a", "Z"]);
    // A slice 1 px wide at its rim keeps a third of that from its neighbors.
    const thin = recorder();
    traceSector(thin.sink, 0, 0, 0, 100, 0, 0.01, 4);
    expect(thin.calls).toEqual(["M", "A", "a", "Z"]);
    expect(offLine(thin.points[0]!, 0)).toBeCloseTo(1 / 6, 9);
  });

  it("tells points in a sector as drawn from those in its gaps, hole, and point", () => {
    const [a0, a1] = [0, Math.PI / 2];
    const at = (radius: number, angle: number) =>
      inSector(radius * Math.cos(angle), radius * Math.sin(angle), 0, 0, 20, 100, a0, a1, 4);
    expect(at(60, Math.PI / 4)).toBe(true);
    expect(at(10, Math.PI / 4)).toBe(false);
    expect(at(101, Math.PI / 4)).toBe(false);
    // 1 px from a side is in the 2 px half gap.
    expect(at(60, Math.asin(1 / 60))).toBe(false);
    expect(at(60, Math.asin(3 / 60))).toBe(true);
    // Over half a turn, points across the center from a side are inside.
    expect(inSector(-50, 1, 0, 0, 0, 100, 0, 1.5 * Math.PI, 4)).toBe(true);
  });
});

describe("ArcPath", () => {
  it.each([
    [0, 0.3, 1.4, "M95.2 30.5A100 100 0 0 1 18 98.4L1.3 1.4A1.9 1.9 0 0 0 1.3 1.4Z"],
    [0, -Math.PI / 2, 0, "M1 -100A100 100 0 0 1 100 -1L1 -1A1.4 1.4 0 0 0 1 -1Z"],
    [50, 0.3, 1.4, "M95.2 30.5A100 100 0 0 1 18 98.4L9.5 49.1A50 50 0 0 0 47.5 15.7Z"],
    [50, -Math.PI / 2, 0, "M1 -100A100 100 0 0 1 100 -1L50 -1A50 50 0 0 0 1 -50Z"],
  ] as const)(
    "keeps ordinary gapped sectors byte-identical with inner radius %s from %s to %s",
    (inner, a0, a1, expected) => {
      const path = new ArcPath();
      traceSector(path, 0, 0, inner, 100, a0, a1, 2);
      expect(path.d).toBe(expected);
    },
  );

  it("preserves a thin sector whose rounded inner join would be omitted", () => {
    const path = new ArcPath();
    traceSector(path, 0, 0, 99.94, 100, 0.3, 2.3, 0);
    expect(arcPathArea(path.d)).toBeGreaterThan(0);
    expect(arcPathArea(path.d)).toBeCloseTo(((100 ** 2 - 99.94 ** 2) * 2) / 2, 8);
  });

  it("rounds to tenths just above both thickness and outer chord thresholds", () => {
    const path = new ArcPath();
    const half = Math.asin(0.151 / 200);
    traceSector(path, 0, 0, 99.849, 100, Math.PI / 4 - half, Math.PI / 4 + half, 0);
    expect(path.d).toBe("M70.8 70.7A100 100 0 0 1 70.7 70.8L70.6 70.7A99.8 99.8 0 0 0 70.7 70.6Z");
    expect(arcPathArea(path.d)).toBeGreaterThan(0);
  });

  for (const [inner, middle, sweep] of [
    [50.1, Math.PI / 4, 0.0011],
    [50.1, (3 * Math.PI) / 4, 0.0011],
    [50.1, -Math.PI / 4, 0.0011],
    [99.89, 0.923, 0.01],
    // Four distinct corners survive rounding, but their signed area becomes zero.
    [99.95, 0.139, 0.002],
  ] as const) {
    it(`preserves a rotated thin sector's area at ${middle}, radius ${inner}`, () => {
      const path = new ArcPath();
      traceSector(path, 0, 0, inner, 100, middle - sweep / 2, middle + sweep / 2, 0);
      const expected = ((100 ** 2 - inner ** 2) * sweep) / 2;
      expect(arcPathArea(path.d)).toBeGreaterThan(0);
      expect(arcPathArea(path.d)).toBeCloseTo(expected, 8);
    });
  }

  it("preserves thin sectors' SVG area and returns to tenths for ordinary contours", () => {
    const path = new ArcPath();
    traceSector(path, 50, 50, 10, 20, 0.3, 0.3001, 0);
    expect(arcPathArea(path.d)).toBeCloseTo(((20 ** 2 - 10 ** 2) * 0.0001) / 2, 9);
    const start = path.d.length;
    traceSector(path, 50, 50, 20, 40, 0.3, 1.4, 2);
    const ordinary = new ArcPath();
    traceSector(ordinary, 50, 50, 20, 40, 0.3, 1.4, 2);
    expect(path.d.slice(start)).toBe(ordinary.d);
  });

  it("continue the path with a line to their start, and split over half a turn", () => {
    const path = new ArcPath();
    path.moveTo(0, 0);
    path.arc(0, 0, 10, 0, Math.PI * 1.5);
    expect(path.d).toBe("M0 0L10 0A10 10 0 0 1 -7.1 7.1A10 10 0 0 1 0 -10");
    const ring = new ArcPath();
    traceSector(ring, 50, 50, 0, 20, 0, 2 * Math.PI, 0);
    expect(ring.d).toBe("M70 50A20 20 0 0 1 30 50A20 20 0 0 1 70 50Z");
  });
});
