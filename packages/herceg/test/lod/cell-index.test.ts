import { describe, expect, it } from "vitest";
import { CellIndex } from "../../src/lod/cell-index.ts";
import { seeded } from "../helpers/random.ts";

/** The last position with a finite value in each cell, by a scan of `rows` (every row without). */
function lastPositions(
  x: Int32Array,
  y: Int32Array,
  values: Float64Array,
  columns: number,
  rows?: Uint32Array,
) {
  const last = new Map<number, number>();
  const length = rows ? rows.length : x.length;
  for (let k = 0; k < length; k++) {
    const row = rows ? rows[k]! : k;
    if (Number.isFinite(values[row]!) && x[row]! >= 0 && y[row]! >= 0)
      last.set(y[row]! * columns + x[row]!, k);
  }
  return last;
}

describe("CellIndex", () => {
  it("finds the last row with a value in a cell, for rows in any order", () => {
    const next = seeded(5);
    const count = 3000;
    const [columns, rows] = [37, 23];
    const x = Int32Array.from({ length: count }, () => Math.floor(next() * columns));
    const y = Int32Array.from({ length: count }, () => Math.floor(next() * rows));
    const values = Float64Array.from({ length: count }, (_, i) => (i % 7 === 3 ? Number.NaN : i));
    // Rows without a band, as for missing positions.
    x[10] = -1;
    y[11] = -1;
    const index = new CellIndex(x, y, values, columns, rows);
    const expected = lastPositions(x, y, values, columns);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++)
        expect(index.find(c, r)).toBe(expected.get(r * columns + c) ?? -1);
    }
  });

  it("indexes a subset of rows by position, as a facet panel's are", () => {
    const next = seeded(7);
    const count = 2000;
    const [columns, rows] = [19, 11];
    const x = Int32Array.from({ length: count }, () => Math.floor(next() * columns));
    const y = Int32Array.from({ length: count }, () => Math.floor(next() * rows));
    const values = Float64Array.from({ length: count }, (_, i) => (i % 5 === 1 ? Number.NaN : i));
    // Every third row, in table order: cells shared with other rows find this subset's own.
    const subset = Uint32Array.from({ length: count / 3 }, (_, k) => k * 3 + 2);
    const index = new CellIndex(x, y, values, columns, rows, subset);
    const expected = lastPositions(x, y, values, columns, subset);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++)
        expect(index.find(c, r)).toBe(expected.get(r * columns + c) ?? -1);
    }
    // Cells are visited in order, each at its last position.
    const visited: number[] = [];
    index.forEachCell((c, r, k) => {
      expect(expected.get(r * columns + c)).toBe(k);
      visited.push(r * columns + c);
    });
    expect(visited).toEqual([...expected.keys()].sort((a, b) => a - b));
    expect(index.order!.length).toBeLessThanOrEqual(subset.length);
  });

  it("takes memory for its rows, not for its cells", () => {
    const next = seeded(9);
    // 10^12 cells, 2,000 rows.
    const side = 1_000_000;
    const count = 2000;
    const x = Int32Array.from({ length: count }, () => Math.floor(next() * side));
    const y = Int32Array.from({ length: count }, () => Math.floor(next() * side));
    const values = Float64Array.from({ length: count }, (_, i) => i);
    const index = new CellIndex(x, y, values, side, side);
    expect(index.order!.byteLength).toBe(count * 4);
    for (const row of [0, 999, 1999]) expect(index.find(x[row]!, y[row]!)).toBe(row);
    expect(index.find(side - 1, side - 1)).toBe(-1);
  });

  it("finds nothing in an empty grid or outside it", () => {
    const none = new CellIndex(new Int32Array(0), new Int32Array(0), new Float64Array(0), 3, 3);
    expect(none.find(0, 0)).toBe(-1);
    const one = new CellIndex(Int32Array.of(2), Int32Array.of(1), Float64Array.of(5), 3, 2);
    expect(one.find(2, 1)).toBe(0);
    expect([one.find(1, 1), one.find(2, 0), one.find(0, 2)]).toEqual([-1, -1, -1]);
    const empty = new CellIndex(
      Int32Array.of(2),
      Int32Array.of(1),
      Float64Array.of(5),
      3,
      2,
      new Uint32Array(0),
    );
    expect(empty.find(2, 1)).toBe(-1);
  });

  it("visits the cells holding positions in a range of columns and rows, and only those", () => {
    // A sparse diagonal: one cell per row, in a grid of 200,000 x 200,000.
    const n = 200_000;
    const x = Int32Array.from({ length: n }, (_, i) => i);
    const y = Int32Array.from({ length: n }, (_, i) => i);
    const values = new Float64Array(n).fill(1);
    const index = new CellIndex(x, y, values, n, n);
    const seen: [number, number, number][] = [];
    index.forEachIn(1000, 1010, 0, n - 1, (c, r, position) => seen.push([c, r, position]));
    expect(seen).toEqual(Array.from({ length: 11 }, (_, i) => [1000 + i, 1000 + i, 1000 + i]));
    // Positions sharing a cell: the last, as drawn; cells outside the range are passed.
    const shared = new CellIndex(
      Int32Array.of(0, 2, 2, 5, 1),
      Int32Array.of(0, 1, 1, 1, 2),
      Float64Array.of(1, 1, 1, 1, 1),
      6,
      3,
    );
    const visited: number[][] = [];
    shared.forEachIn(1, 4, 0, 2, (c, r, position) => visited.push([c, r, position]));
    expect(visited).toEqual([
      [2, 1, 2],
      [1, 2, 4],
    ]);
  });
});
