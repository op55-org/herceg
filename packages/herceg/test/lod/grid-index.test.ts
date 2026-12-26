import { describe, expect, it } from "vitest";
import { GridIndex } from "../../src/lod/grid-index.ts";
import { seeded } from "../helpers/random.ts";

/** The nearest point `index` finds, narrowing its search to the nearest so far. */
function nearest(index: GridIndex, x: number, y: number, limit = Infinity) {
  let found: { id: number; distance: number } | undefined;
  index.visit(x, y, {
    get limit() {
      return found?.distance ?? limit;
    },
    take(id, distance) {
      if (!found || distance < found.distance) found = { id, distance };
    },
  });
  return found;
}

describe("GridIndex", () => {
  const bounds = { x: 0, y: 0, width: 400, height: 300 };

  it("returns the same nearest point as a full scan", () => {
    const next = seeded(3);
    const count = 5000;
    const coords = new Float32Array(count * 2).map(() => next() * 400);
    for (let i = 0; i < count; i++) coords[i * 2 + 1] = coords[i * 2 + 1]! * 0.75;
    const ids = Uint32Array.from({ length: count }, (_, i) => i * 10);
    const index = new GridIndex(coords, ids, count, bounds);
    for (let q = 0; q < 200; q++) {
      const x = next() * 440 - 20;
      const y = next() * 340 - 20;
      let best = -1;
      let bestDistance = Infinity;
      for (let i = 0; i < count; i++) {
        const d = Math.hypot(coords[i * 2]! - x, coords[i * 2 + 1]! - y);
        if (d < bestDistance) {
          bestDistance = d;
          best = i;
        }
      }
      const found = nearest(index, x, y)!;
      expect(found.distance).toBeCloseTo(bestDistance, 4);
      expect(found.id).toBe(ids[best]);
    }
  });

  it("respects a maximum distance", () => {
    const index = new GridIndex(new Float32Array([100, 100]), new Uint32Array([7]), 1, bounds);
    expect(nearest(index, 110, 100, 5)).toBeUndefined();
    expect(nearest(index, 110, 100, 20)).toEqual({ id: 7, distance: 10 });
  });

  it("hands a search every point within its limit", () => {
    const next = seeded(5);
    const count = 2000;
    const coords = new Float32Array(count * 2).map(() => next() * 300);
    const ids = Uint32Array.from({ length: count }, (_, i) => i);
    const index = new GridIndex(coords, ids, count, bounds);
    const within: number[] = [];
    index.visit(150, 150, { limit: 40, take: (id) => within.push(id) });
    const all = [...ids].filter(
      (i) => Math.hypot(coords[i * 2]! - 150, coords[i * 2 + 1]! - 150) <= 40,
    );
    expect(within.sort((a, b) => a - b)).toEqual(all);
  });

  it("retains only visible points and preserves their order on a distance tie", () => {
    const coords = new Float32Array(20_000).fill(2);
    const ids = new Uint32Array(10_000);
    ids.set([19, 7]);
    const index = new GridIndex(coords, ids, 2, { x: 0, y: 0, width: 16, height: 16 });
    expect(index.byteLength).toBe(2 * (8 + 2 + 4) + 2 * 4);
    expect(nearest(index, 2, 2)).toEqual({ id: 19, distance: 0 });
  });
});
