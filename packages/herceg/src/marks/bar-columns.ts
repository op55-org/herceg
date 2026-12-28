// Columns: where unstacked bars on a number or time axis stand when their
// positions crowd. Positions are cut into runs wherever neighbors stand
// more than two columns apart. A run whose groups fit at its own width,
// each bar visible and none past the midpoints to its neighbors, stands
// apart; every group standing apart takes one width, from the smallest
// gap beside such a group, so a crowded run narrows no other. A crowded
// run is drawn in a grid of columns aligned to device pixels, a lane per
// side-by-side slot, each lane showing the range of its positions' bars
// (BarMark.geometry). The cut keeps a column from reaching past the
// midpoint to a group standing apart. Drawing, picking, inspection,
// selections, and highlights read one plan per scale.

import { bisect, lowerBound, upperBound } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import { mapValue } from "../lod/m4.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { Mark } from "./mark.ts";
import { FILL, MAX_WIDTH } from "./slots.ts";

/** The least width, in CSS pixels, of a position's group standing apart. */
export const MIN_GROUP = 2;
/** Gap between side-by-side bars standing apart, as a fraction of each bar's share. */
export const GROUP_GAP = 0.1;

export interface Columns {
  /** Width of each position's group standing apart, in CSS pixels. */
  readonly group: number;
  /** The smallest gap beside a group standing apart, in CSS pixels (Infinity for none). */
  readonly gap: number;
  /** Width of a lane, one slot of a column, and of a column, in CSS pixels. */
  readonly lane: number;
  readonly width: number;
  /** Lanes in a column: the slots side by side. */
  readonly slots: number;
  /** Where column 0 starts along the axis, and how many columns fit the plot. */
  readonly origin: number;
  readonly count: number;
  /**
   * The pixel centers bounding each crowded run, as [low, high] pairs in
   * ascending order: positions there are drawn in columns.
   */
  readonly runs: Float64Array;
}

/** The width of a group standing apart where the smallest gap beside it is `gap` pixels. */
export function groupWidth(gap: number): number {
  return Math.max(MIN_GROUP, Math.min(MAX_WIDTH, gap * FILL));
}

/** A bar's thickness in a group `group` pixels wide shared by `groups` side by side. */
export function barWidth(group: number, groups: number): number {
  return groups > 1 ? (group / groups) * (1 - GROUP_GAP) : group;
}

/**
 * The plan of bars at the ascending `positions` on `scale`, for
 * groups of `groups` side-by-side bars, drawn at `ratio` device pixels per
 * CSS pixel. Reads the positions in view and one past each end, once.
 */
export function planColumns(
  positions: NumericArray,
  scale: PositionScale,
  groups: number,
  ratio: number,
): Columns {
  const [a, b] = scale.range;
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  // A lane is at least a CSS pixel and a device pixel, a bar a reader
  // sees, on the tenth of a pixel SVG writes: whole device pixels at whole
  // pixel ratios, starting at the plot's first whole device pixel.
  const pixels = Math.max(1, Math.ceil(ratio));
  const origin = tenthUp(Math.ceil(start * ratio - 1e-6) / ratio);
  const least = tenthUp(pixels / ratio);
  const fit = Math.floor((end - origin) / (groups * least) + 1e-6);
  // A plot narrower than one column shares what it has.
  const lane = fit >= 1 ? least : Math.max(0, end - origin) / groups;
  const width = lane * groups;
  const count = Math.max(1, fit);
  const cut = 2 * width;
  // Runs in the order found: their end positions' pixels and the smallest gap beside them.
  const lows: number[] = [];
  const highs: number[] = [];
  const smallests: number[] = [];
  const close = (first: number, last: number, smallest: number) => {
    lows.push(Math.min(first, last));
    highs.push(Math.max(first, last));
    smallests.push(smallest);
  };
  // The positions in view and one neighbor past each end, so zooming onto
  // one position keeps its width, as `Slots.pixelGap` reads them.
  const lo = Math.min(scale.domain[0], scale.domain[1]);
  const hi = Math.max(scale.domain[0], scale.domain[1]);
  const from = Math.max(0, lowerBound(positions, lo) - 1);
  const to = Math.min(positions.length, upperBound(positions, hi) + 1);
  const breaks = scale.breaks;
  const mapping = scale.mapping();
  // Read with a linear scale's coefficients, a million positions take a few milliseconds.
  const linear = !breaks && !mapping.log;
  let first = Number.NaN;
  let last = Number.NaN;
  let previous = Number.NaN;
  let smallest = Infinity;
  let overall = Infinity;
  for (let i = from; i < to; i++) {
    const value = positions[i]!;
    // Bars at one position share it; those inside breaks are not drawn, and share their seam.
    if (value === last || breaks?.hides(value)) continue;
    last = value;
    const pixel = linear ? mapValue(mapping, value) : scale.map(value);
    if (!Number.isFinite(pixel)) continue;
    const between = Math.abs(pixel - previous);
    if (between < overall) overall = between;
    if (Number.isNaN(previous)) first = pixel;
    else if (between > cut) {
      close(first, previous, Math.min(smallest, between));
      first = pixel;
      smallest = between;
    } else if (between < smallest) smallest = between;
    previous = pixel;
  }
  if (!Number.isNaN(previous)) close(first, previous, smallest);
  // A run stands apart where its groups fit at its own width, each bar
  // visible: at least a CSS pixel and a device pixel.
  const visible = Math.max(1, 1 / ratio);
  const crowded = smallests.map((g) => {
    const wide = groupWidth(g);
    return !(wide <= g + 1e-9 && barWidth(wide, groups) >= visible - 1e-9);
  });
  // Columns past either end of the grid are drawn in its end column, nearer
  // a neighbor than the cut allows for: a run whose groups would reach such
  // a column is drawn in columns too, and so on, as long as any does.
  // Both as painted: columns' edges as lanes round them, and a group's
  // with the tenth of a pixel SVG may add to its width.
  const grid = { origin, width, count, lane };
  const reaches = (i: number, j: number) => {
    const half = groupWidth(smallests[i]!) / 2 + 0.1;
    const left = laneEdge(grid, columnOf(grid, lows[j]!) * groups);
    const right = laneEdge(grid, (columnOf(grid, highs[j]!) + 1) * groups);
    return lows[i]! - half < right - 1e-9 && highs[i]! + half > left + 1e-9;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < crowded.length; i++) {
      if (crowded[i]) continue;
      if ((i > 0 && crowded[i - 1] && reaches(i, i - 1)) || (crowded[i + 1] && reaches(i, i + 1))) {
        crowded[i] = true;
        changed = true;
      }
    }
  }
  let group = Infinity;
  let gap = Infinity;
  const runs: number[] = [];
  crowded.forEach((dense, i) => {
    if (dense) runs.push(lows[i]!, highs[i]!);
    else {
      group = Math.min(group, groupWidth(smallests[i]!));
      gap = Math.min(gap, smallests[i]!);
    }
  });
  // Runs found right to left on a reversed axis are put in ascending order.
  const ordered = new Float64Array(runs.length);
  const pairs = runs.length / 2;
  const reversed = pairs > 1 && runs[0]! > runs[2]!;
  for (let i = 0; i < pairs; i++) {
    const j = reversed ? pairs - 1 - i : i;
    ordered[i * 2] = runs[j * 2]!;
    ordered[i * 2 + 1] = runs[j * 2 + 1]!;
  }
  // With none standing apart, a group's width from the smallest gap, which
  // axis ends make room for (see `BarMark.clearDomain`).
  if (group === Infinity) group = groupWidth(overall === Infinity ? MAX_WIDTH / FILL : overall);
  return { group, gap, lane, width, slots: groups, origin, count, runs: ordered };
}

/** Whether a bar centered at `center` pixels stands in a column. */
export function inColumns(columns: Columns, center: number): boolean {
  const { runs } = columns;
  if (runs.length === 0) return false;
  // The last run starting at or before the center: its own search, plain
  // enough to be inlined, as every bar makes it.
  let lo = 0;
  let hi = runs.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (runs[mid * 2]! <= center) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && center <= runs[(lo - 1) * 2 + 1]!;
}

/** The column holding a bar centered at `center` pixels: those past either end of the grid go to its end column. */
export function columnOf(
  columns: Pick<Columns, "origin" | "width" | "count">,
  center: number,
): number {
  const column = Math.floor((center - columns.origin) / columns.width);
  return column < 0 ? 0 : column >= columns.count ? columns.count - 1 : column;
}

/**
 * How many of `length` bars in the order of their positions, from one
 * standing in column `column`, stand in it: `centerAt` gives the pixel
 * center of each.
 */
export function barsInColumn(
  columns: Columns,
  column: number,
  length: number,
  centerAt: (k: number) => number,
): number {
  return bisect(length, (k) => {
    const center = centerAt(k);
    return columnOf(columns, center) === column && inColumns(columns, center);
  });
}

/**
 * Fill opacity of a lane's range past its nearest end, as a share of the
 * bars' own: lighter, as what only some of the column's bars reach.
 */
export const RANGE_OPACITY = 0.4;

/** Doubles kept per column and side: the root, the nearest and farthest tips, their rows, and the bars there. */
const STRIDE = 6;

/**
 * One series' bars in columns, per column and side of their roots: the
 * nearest and the farthest tip, and the rows reaching them. Reads and
 * writes `cells`, `STRIDE` doubles per column and side.
 */
export class ColumnRanges {
  readonly #cells: Float64Array;

  constructor(cells: Float64Array, count: number) {
    this.#cells = cells;
    cells.fill(0, 0, count * 2 * STRIDE);
  }

  static size(count: number): number {
    return count * 2 * STRIDE;
  }

  /** Adds the bar of `row` in `column`, from `root` to `tip` pixels. */
  add(column: number, root: number, tip: number, row: number): void {
    const cells = this.#cells;
    const i = (column * 2 + (tip <= root ? 0 : 1)) * STRIDE;
    const length = Math.abs(tip - root);
    const count = cells[i + 5]!;
    if (count === 0 || length < Math.abs(cells[i + 1]! - root)) {
      cells[i + 1] = tip;
      cells[i + 3] = row;
    }
    if (count === 0 || length > Math.abs(cells[i + 2]! - root)) {
      cells[i + 2] = tip;
      cells[i + 4] = row;
    }
    cells[i] = root;
    cells[i + 5] = count + 1;
  }

  /**
   * Calls `range` for each column and side holding bars: its root, its
   * nearest and farthest tips, and their rows.
   */
  each(
    count: number,
    range: (
      column: number,
      root: number,
      near: number,
      far: number,
      nearRow: number,
      farRow: number,
    ) => void,
  ): void {
    const cells = this.#cells;
    for (let c = 0; c < count * 2; c++) {
      const i = c * STRIDE;
      if (cells[i + 5]! > 0)
        range(c >> 1, cells[i]!, cells[i + 1]!, cells[i + 2]!, cells[i + 3]!, cells[i + 4]!);
    }
  }
}

/**
 * Where lanes `from` up to `to` of `column` start and end, in pixels:
 * their edges rounded to the tenth of a pixel SVG writes, so that lanes
 * side by side share their edges in every renderer.
 */
export function laneSpan(
  columns: Columns,
  column: number,
  from: number,
  to = from + 1,
): [number, number] {
  const lane = column * columns.slots;
  return [laneEdge(columns, lane + from), laneEdge(columns, lane + to)];
}

interface PositionUnion {
  next: WeakMap<object, PositionUnion>;
  values?: NumericArray;
}

const POSITION_UNIONS: PositionUnion = { next: new WeakMap() };

/**
 * One union for the peer marks in canonical order and their position
 * arrays. Weak keys keep it across frames without retaining old rosters
 * or arrays; a new roster or any new array follows a different path.
 */
export function sharedPositions(
  marks: readonly Mark[],
  arrays: readonly NumericArray[],
): NumericArray {
  let union = POSITION_UNIONS;
  for (const keys of [marks, arrays])
    for (const key of keys) {
      let next = union.next.get(key);
      if (!next) {
        next = { next: new WeakMap() };
        union.next.set(key, next);
      }
      union = next;
    }
  union.values ??= mergedPositions(arrays);
  return union.values;
}

/** The distinct values of ascending `arrays`, ascending, in a compact buffer. */
function mergedPositions(arrays: readonly NumericArray[]): Float64Array {
  const all = new Float64Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    all.set(a, at);
    at += a.length;
  }
  all.sort();
  let count = 0;
  for (const value of all) if (count === 0 || value !== all[count - 1]) all[count++] = value;
  return count === all.length ? all : all.slice(0, count);
}

/** Where lane `lane` of the grid, counted across columns, starts: to the tenth of a pixel. */
function laneEdge(columns: Pick<Columns, "origin" | "lane">, lane: number): number {
  return Math.round((columns.origin + lane * columns.lane) * 10) / 10;
}

/** `value` rounded up to a tenth. */
function tenthUp(value: number): number {
  return Math.ceil(value * 10 - 1e-6) / 10;
}
