import { describe, expect, it } from "vitest";
import { finish, HitGrid } from "../../src/layout/hit-grid.ts";

/** A grid of `count` items, each placed by `visit`, made at once. */
const indexed = (...of: Parameters<typeof HitGrid.steps>) => finish(HitGrid.steps(...of));

describe("network picking candidates", () => {
  it("matches a linear segment scan at fractional bounds and tolerance edges", () => {
    let seed = 71;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let trial = 0; trial < 25; trial++) {
      const bounds = {
        x: random() * 20 - 10,
        y: random() * 20 - 10,
        width: 32 * (trial % 5) + 0.1 + random() * 0.2,
        height: 32 * (trial % 7) + 0.1 + random() * 0.2,
      };
      const { x, y, width, height } = bounds;
      const reach = 4.5;
      const segments = Array.from({ length: 40 }, () => [
        x - 50 + random() * (width + 100),
        y - 50 + random() * (height + 100),
        x - 50 + random() * (width + 100),
        y - 50 + random() * (height + 100),
      ]);
      segments.push(
        [x - 100, y + height - 0.05, x + width + 100, y + height - 0.05],
        [x + width - 0.05, y - 100, x + width - 0.05, y + height + 100],
      );
      const grid = indexed(bounds, segments.length, (grid, i, add) => {
        const [ax, ay, bx, by] = segments[i]!;
        grid.segment(i, ax!, ay!, bx!, by!, reach, add);
      });
      const distance = (i: number, px: number, py: number) => {
        const [ax, ay, bx, by] = segments[i]! as [number, number, number, number];
        const dx = bx - ax,
          dy = by - ay;
        const t =
          dx * dx + dy * dy === 0
            ? 0
            : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(px - ax - t * dx, py - ay - t * dy);
      };
      const queries = Array.from({ length: 200 }, () => [
        x + random() * width,
        y + random() * height,
      ]);
      for (const px of [x, x + width / 2, x + width])
        for (const py of [y, y + height - 0.05, y + height]) queries.push([px, py]);
      for (const [ax, ay, bx, by] of segments) {
        const dx = bx! - ax!,
          dy = by! - ay!,
          length = Math.hypot(dx, dy);
        if (!length) continue;
        for (const tolerance of [reach - 1e-6, reach, reach + 1e-6]) {
          const px = (ax! + bx!) / 2 - (dy / length) * tolerance;
          const py = (ay! + by!) / 2 + (dx / length) * tolerance;
          if (px >= x && px <= x + width && py >= y && py <= y + height) queries.push([px, py]);
        }
      }
      for (const [px, py] of queries as [number, number][]) {
        const candidates = [...grid.at(px, py)];
        expect(new Set(candidates).size).toBe(candidates.length);
        const scan = segments.flatMap((_, i) => (distance(i, px, py) <= reach ? [i] : []));
        expect(candidates.filter((i) => distance(i, px, py) <= reach)).toEqual(scan);
      }
    }
  });
});
