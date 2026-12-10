// Hexagonal bins' grid: pointy-top hexagons whose centers lie on two
// staggered lattices over an extent of data coordinates, as Matplotlib's
// `hexbin` lays them out. With the extent's x and y measured in cells
// (u = (x - x0) / dx, v = (y - y0) / dy, where dx = span / nx and
// dy = span / ny), centers are at whole (i, j), i from 0 to nx and j from 0
// to ny, and at (i + ½, j + ½), i below nx and j below ny. A point belongs
// to the center nearest it by Δu² + 3Δv², whose regions are the hexagons
// with corners at (0, ±⅓) and (±½, ±⅙) from their centers. The grid is
// frozen in data coordinates: zooming, resizing, and reversing axes only
// project its cells, so a cell keeps its rows in every view.

import { hexCellCount, MAX_HEX_CELLS } from "./hexbin-input.ts";

/** A grid of hexagons over `[x0, x1]` by `[y0, y1]`, `nx` across and `ny` down. */
export interface HexGrid {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly nx: number;
  readonly ny: number;
  /** A cell's width, and the distance between rows of one lattice, in data units. */
  readonly dx: number;
  readonly dy: number;
  /** Candidate cells: (nx + 1)(ny + 1) of the whole lattice, then nx ny of the offset one. */
  readonly size: number;
}

/**
 * The grid of `nx` by `ny` hexagons over `x` by `y` (each lo < hi, finite).
 * Throws for more than `MAX_HEX_CELLS` candidate cells.
 */
export function hexGrid(
  x: readonly [number, number],
  y: readonly [number, number],
  nx: number,
  ny: number,
): HexGrid {
  const size = hexCellCount(nx, ny);
  if (size > MAX_HEX_CELLS)
    throw new RangeError(
      `hexbin bins: ${nx} by ${ny} bins make ${size} candidate cells, more than ${MAX_HEX_CELLS}; ask for fewer bins`,
    );
  const [x0, x1] = x;
  const [y0, y1] = y;
  return { x0, x1, y0, y1, nx, ny, dx: (x1 - x0) / nx, dy: (y1 - y0) / ny, size };
}

/** Whether two grids are the same lattice over the same extent. */
export function sameHexGrid(a: HexGrid | undefined, b: HexGrid | undefined): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.x0 === b.x0 &&
      a.x1 === b.x1 &&
      a.y0 === b.y0 &&
      a.y1 === b.y1 &&
      a.nx === b.nx &&
      a.ny === b.ny)
  );
}

/**
 * The cell whose center is nearest `(u, v)`, in cells from the extent's
 * low corner, by Δu² + 3Δv²: of the whole lattice where it ties with the
 * offset one, and the lower column and row where centers of one lattice
 * tie. Centers off the grid are never chosen; inside the extent a center
 * on it is always as near as any off it.
 */
function nearest(grid: HexGrid, u: number, v: number): number {
  const { nx, ny } = grid;
  // Rounding halves down, so ties go to the lower column and row.
  const i1 = clamp(Math.ceil(u - 0.5), nx);
  const j1 = clamp(Math.ceil(v - 0.5), ny);
  const i2 = clamp(Math.ceil(u) - 1, nx - 1);
  const j2 = clamp(Math.ceil(v) - 1, ny - 1);
  const d1 = (u - i1) ** 2 + 3 * (v - j1) ** 2;
  const d2 = (u - i2 - 0.5) ** 2 + 3 * (v - j2 - 0.5) ** 2;
  return d1 <= d2 ? j1 * (nx + 1) + i1 : (nx + 1) * (ny + 1) + j2 * nx + i2;
}

function clamp(index: number, max: number): number {
  return index < 0 ? 0 : index > max ? max : index;
}

/**
 * The cell a row at `(x, y)` counts in, or -1 where either is not a number
 * or lies outside the extent (whose edges are in it): a point outside is
 * never moved into a cell at the edge.
 */
export function hexCellOf(grid: HexGrid, x: number, y: number): number {
  const { x0, x1, y0, y1 } = grid;
  if (!(x >= x0 && x <= x1 && y >= y0 && y <= y1)) return -1;
  return nearest(grid, (x - x0) / grid.dx, (y - y0) / grid.dy);
}

/**
 * The cell whose hexagon holds `(x, y)`, or -1: as rows are counted inside
 * the extent, and past its edges where the edge cells' hexagons reach.
 */
export function hexCellAt(grid: HexGrid, x: number, y: number): number {
  if (!(Number.isFinite(x) && Number.isFinite(y))) return -1;
  const u = (x - grid.x0) / grid.dx;
  const v = (y - grid.y0) / grid.dy;
  const cell = nearest(grid, u, v);
  const [cu, cv] = latticeCenter(grid, cell);
  const du = Math.abs(u - cu);
  const dv = Math.abs(v - cv);
  // Inside the hexagon: within half a cell across, and under its sloping edges.
  const slack = 1e-9;
  return du <= 0.5 + slack && dv <= 1 / 3 - du / 3 + slack ? cell : -1;
}

/** A cell's center in cells from the extent's low corner. */
function latticeCenter(grid: HexGrid, cell: number): [number, number] {
  const whole = (grid.nx + 1) * (grid.ny + 1);
  if (cell < whole) return [cell % (grid.nx + 1), Math.floor(cell / (grid.nx + 1))];
  const k = cell - whole;
  return [(k % grid.nx) + 0.5, Math.floor(k / grid.nx) + 0.5];
}

/** A cell's lattice (0 whole, 1 offset) and its column and row on it. */
export function hexLattice(grid: HexGrid, cell: number): [lattice: 0 | 1, i: number, j: number] {
  const whole = (grid.nx + 1) * (grid.ny + 1);
  if (cell < whole) return [0, cell % (grid.nx + 1), Math.floor(cell / (grid.nx + 1))];
  const k = cell - whole;
  return [1, k % grid.nx, Math.floor(k / grid.nx)];
}

/**
 * A cell's column and row on the grid of both lattices interleaved, where
 * whole centers have even indices and offset ones odd: what the keyboard
 * steps across and down.
 */
export function hexPlace(grid: HexGrid, cell: number): [column: number, row: number] {
  const [lattice, i, j] = hexLattice(grid, cell);
  return [2 * i + lattice, 2 * j + lattice];
}

/** A cell's center in data coordinates. */
export function hexCenter(grid: HexGrid, cell: number): [number, number] {
  const [u, v] = latticeCenter(grid, cell);
  return [grid.x0 + u * grid.dx, grid.y0 + v * grid.dy];
}

/**
 * Offsets of a hexagon's six corners from its center, in cells along x and
 * along y, counterclockwise from its top: what `dx` and `dy` scale.
 */
export const HEX_CORNERS = [
  0,
  1 / 3,
  -0.5,
  1 / 6,
  -0.5,
  -1 / 6,
  0,
  -1 / 3,
  0.5,
  -1 / 6,
  0.5,
  1 / 6,
];
