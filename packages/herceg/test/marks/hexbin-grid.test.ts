// The hexagons' grid: which cell a point counts in, the cell under a
// pointer, and the limit on candidate cells.
import { describe, expect, it } from "vitest";
import {
  HEX_CORNERS,
  hexCellAt,
  hexCellOf,
  hexCenter,
  hexGrid,
  hexLattice,
  hexPlace,
} from "../../src/marks/hexbin-grid.ts";
import { hexBins, hexbinFormError } from "../../src/marks/hexbin-input.ts";

/** Matplotlib's grid of `gridsize=(2, 2)` over `extent=(0, 4, 0, 4)`. */
const grid = hexGrid([0, 4], [0, 4], 2, 2);
const center = (x: number, y: number) => hexCenter(grid, hexCellOf(grid, x, y));

describe("hexagon grids", () => {
  it("count points in the cell of the nearest center, as Matplotlib's hexbin does", () => {
    // Matplotlib 3.11.2 puts (1, 1) in the offset cell at (1, 1) and (2, 2) in the whole one at (2, 2).
    expect(center(1, 1)).toEqual([1, 1]);
    expect(hexLattice(grid, hexCellOf(grid, 1, 1))).toEqual([1, 0, 0]);
    expect(center(2, 2)).toEqual([2, 2]);
    expect(hexLattice(grid, hexCellOf(grid, 2, 2))).toEqual([0, 1, 1]);
    // Both lattices: 3 x 3 whole centers and 2 x 2 offset ones.
    expect(grid.size).toBe(13);
  });

  it("break ties toward the whole lattice, then the lower column and row", () => {
    // (0.5, 0.5) is as near the whole center (0, 0) as the offset one (1, 1).
    expect(center(0.5, 0.5)).toEqual([0, 0]);
    // Between offset centers (1, 1) and (3, 1), at x = 2: the lower column.
    expect(center(2, 1)).toEqual([1, 1]);
    // Between whole centers (2, 0) and (2, 2), and offset ones (1, 1) and (3, 1): (1, 1) is nearer.
    expect(center(2, 1.0000001)).toEqual([1, 1]);
  });

  it("classify by the sloping edges, not the hexagons' bounding boxes", () => {
    // Inside the bounding box of the hexagon at (1, 1), but past its lower left edge.
    const [x, y] = [0.1, 0.4];
    const [cx, cy] = [1, 1];
    const [du, dv] = [(x - cx) / grid.dx, (y - cy) / grid.dy];
    expect(Math.abs(du)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(dv)).toBeLessThanOrEqual(1 / 3);
    expect(center(x, y)).toEqual([0, 0]);
  });

  it("leave out points outside the extent, and keep both its edges", () => {
    expect(hexCellOf(grid, -0.01, 2)).toBe(-1);
    expect(hexCellOf(grid, 2, 4.01)).toBe(-1);
    expect(hexCellOf(grid, Number.NaN, 2)).toBe(-1);
    expect(center(0, 0)).toEqual([0, 0]);
    expect(center(4, 4)).toEqual([4, 4]);
    expect(center(4, 0)).toEqual([4, 0]);
    expect(center(0, 3)).toEqual([1, 3]);
  });

  it("find the cell under a point where its hexagon reaches, past the extent too", () => {
    // The corner cell's hexagon reaches half a cell left of the extent.
    expect(hexCellAt(grid, -0.9, 0)).toBe(hexCellOf(grid, 0, 0));
    expect(hexCellAt(grid, -1.1, 0)).toBe(-1);
    // Above the top center's hexagon: no cell.
    expect(hexCellAt(grid, 0, 4 + (2 / 3) * 1.01)).toBe(-1);
    // Inside the extent, the cell a row there counts in.
    for (const [x, y] of [
      [0.1, 0.4],
      [1.3, 2.9],
      [3.99, 0.01],
    ] as const)
      expect(hexCellAt(grid, x, y)).toBe(hexCellOf(grid, x, y));
  });

  it("place hexagons' corners a third of a row above and below their centers", () => {
    const corners: [number, number][] = [];
    for (let k = 0; k < 12; k += 2)
      corners.push([1 + HEX_CORNERS[k]! * grid.dx, 1 + HEX_CORNERS[k + 1]! * grid.dy]);
    expect(corners).toEqual([
      [1, 1 + 2 / 3],
      [0, 1 + 1 / 3],
      [0, 1 - 1 / 3],
      [1, 1 - 2 / 3],
      [2, 1 - 1 / 3],
      [2, 1 + 1 / 3],
    ]);
  });

  it("place both lattices on one interleaved grid for the keyboard", () => {
    expect(hexPlace(grid, hexCellOf(grid, 0, 0))).toEqual([0, 0]);
    expect(hexPlace(grid, hexCellOf(grid, 1, 1))).toEqual([1, 1]);
    expect(hexPlace(grid, hexCellOf(grid, 2, 2))).toEqual([2, 2]);
    expect(hexPlace(grid, hexCellOf(grid, 4, 4))).toEqual([4, 4]);
  });

  it("refuse more than 32,768 candidate cells before allocating any", () => {
    expect(hexBins(undefined)).toEqual([40, 23]);
    expect(hexBins(10)).toEqual([10, 6]);
    expect(hexBins({ y: 5 })).toEqual([40, 5]);
    // 128 x 127 whole and 127 x 126 offset: 32,385.
    expect(hexbinFormError({ bins: { x: 127, y: 126 } })).toBeUndefined();
    expect(hexbinFormError({ bins: 300 })).toEqual([
      "bins",
      "300 by 173 hexagons make 104274 candidate cells, more than 32768; ask for fewer bins",
    ]);
    expect(() => hexGrid([0, 1], [0, 1], 300, 173)).toThrow(/more than 32768/);
  });

  it("refuse aggregates that do not say what to read", () => {
    expect(hexbinFormError({ aggregate: { op: "mean" } })).toEqual([
      "aggregate.field",
      "mean needs a number field; name the field to average",
    ]);
    expect(hexbinFormError({ aggregate: { op: "count", field: "w" } })?.[0]).toBe(
      "aggregate.field",
    );
    expect(hexbinFormError({ aggregate: { op: "median", field: "w" } })?.[0]).toBe("aggregate.op");
    expect(hexbinFormError({ extent: { x: [1, 0] } })?.[0]).toBe("extent.x");
    expect(hexbinFormError({ minCount: 0 })?.[0]).toBe("minCount");
  });
});
