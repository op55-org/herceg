// Geometry drawn as lists in row order, and rasters, moving to changed
// values (value-transition.ts): error bars' and candles' segments,
// rectangles other than bars (regions, candle bodies), annotations' text
// and labels, and heatmaps' and 2D histograms' cells. Their items carry no
// identity of their own, so a list moves only when both scenes draw as many
// items at the same places along one axis (rows at the same positions are
// the same rows, as for lines), each moving along both axes' scales; a
// raster when both draw the same grid of cells in the same place, each
// cell's color moving to its new one (and its cells as rectangles, where
// both draw the same ones, alike).

import type {
  Geometry,
  LabelsGeometry,
  RasterCells,
  RasterGeometry,
  RectGeometry,
  SegmentGeometry,
  TextGeometry,
  TextItem,
} from "../scene/scene.ts";
import { type Axis, blendPoints, type Moving } from "./value-motion.ts";

type List = SegmentGeometry | RectGeometry | TextGeometry | LabelsGeometry;

/** A list as drawn, owned: its kind and items, and their points, x and y alternating (rectangles' corners). */
export interface ShownList {
  kind: "list";
  of: List["kind"];
  count: number;
  points: Float32Array;
}

/** A raster as drawn, owned: where it is, its grid, its pixels, and its cells as rectangles, if it has them. */
export interface ShownRaster {
  kind: "raster";
  box: readonly [number, number, number, number];
  columns: number;
  rows: number;
  pixels: Uint8ClampedArray;
  cells: RasterCells | undefined;
  /** The gap between its cells, where it is drawn with one. */
  gap: number | undefined;
}

/** A list moving: its place among its panel's geometry, and its items' points before and after. */
export interface MovingList extends Moving {
  readonly kind: "list";
  index: number;
  mark: List;
  from: Float32Array;
  to: Float32Array;
}

/** A raster moving: each cell's color before, straight RGBA. */
export interface MovingRaster extends Moving {
  readonly kind: "raster";
  from: Uint8ClampedArray;
}

/** Whether a geometry is a list this module moves: bars move as bars do. */
export function listed(mark: Geometry): mark is List {
  return (
    mark.kind === "segments" ||
    mark.kind === "text" ||
    mark.kind === "labels" ||
    (mark.kind === "rect" && (mark as RectGeometry).bars === undefined)
  );
}

/** The points of a list's items: segments' ends, rectangles' corners, labels' anchors. */
function pointsOf(mark: List): Float32Array {
  switch (mark.kind) {
    case "segments":
      return mark.coords.slice(0, mark.count * 4);
    case "text":
      return mark.coords.slice(0, mark.count * 2);
    case "labels":
      return Float32Array.from(mark.items.flatMap(({ x, y }) => [x, y]));
    case "rect": {
      const { rects, count } = mark;
      const points = new Float32Array(count * 4);
      for (let i = 0; i < count * 4; i += 4) {
        points[i] = rects[i]!;
        points[i + 1] = rects[i + 1]!;
        points[i + 2] = rects[i]! + rects[i + 2]!;
        points[i + 3] = rects[i + 1]! + rects[i + 3]!;
      }
      return points;
    }
  }
}

const countOf = (mark: List) => (mark.kind === "labels" ? mark.items.length : mark.count);

export function copyList(mark: List): ShownList {
  return { kind: "list", of: mark.kind, count: countOf(mark), points: pointsOf(mark) };
}

export function copyRaster(mark: RasterGeometry) {
  const { x, y, width, height, columns, rows, pixels, gap } = mark;
  const box = [x, y, width, height] as const;
  const shapes = mark.cells?.();
  // Boxes are made anew with each painting; colors are copied, as pixels are.
  const cells = shapes && { ...shapes, colors: shapes.colors.slice() };
  return {
    kind: "raster",
    box,
    columns,
    rows,
    pixels: pixels.slice(),
    cells,
    gap,
  } satisfies ShownRaster;
}

/**
 * How `shown` moves to `mark`, the same geometry in the new scene, at
 * `index` among its panel's, on the x scale and the y scale `side`;
 * undefined unless both have as many items, every one at the same place
 * along x, or every one along y.
 */
export function moveList(
  index: number,
  shown: ShownList,
  mark: List,
  side: Axis,
): MovingList | undefined {
  if (shown.of !== mark.kind || shown.count !== countOf(mark)) return undefined;
  const { points: from } = shown;
  const to = pointsOf(mark);
  const still = (axis: 0 | 1) => {
    for (let i = axis; i < to.length; i += 2) if (from[i] !== to[i]) return false;
    return true;
  };
  if (!still(0) && !still(1)) return undefined;
  const points = new Float32Array(to.length);
  return {
    kind: "list",
    moves: from.some((point, i) => point !== to[i]),
    index,
    mark,
    from,
    to,
    draw({ blends }, put) {
      // A point at one place in both scenes stays there, however the scale moves.
      blendPoints(blends.get("x")!, blends.get(side)!, from, to, points);
      put(index, placedAt(mark, points));
    },
  };
}

/** A list with its items' points at `points`, which it takes. */
function placedAt(mark: List, points: Float32Array): List {
  switch (mark.kind) {
    case "segments":
      return { ...mark, coords: points };
    case "text":
      return {
        ...mark,
        coords: mark.slack
          ? points.map((point, i) => mark.coords[i]! + held(mark, i, point - mark.coords[i]!))
          : points,
      };
    case "labels":
      // Each label, and the box behind it, moves by its anchor.
      return {
        ...mark,
        items: mark.items.map((item, i) =>
          movedBy(
            item,
            held(mark, i * 2, points[i * 2]! - item.x),
            held(mark, i * 2 + 1, points[i * 2 + 1]! - item.y),
          ),
        ),
      };
    case "rect":
      // From corners to a corner and a size.
      for (let i = 0; i < points.length; i += 4) {
        const x0 = points[i]!;
        const y0 = points[i + 1]!;
        const x1 = points[i + 2]!;
        const y1 = points[i + 3]!;
        points[i] = Math.min(x0, x1);
        points[i + 1] = Math.min(y0, y1);
        points[i + 2] = Math.abs(x1 - x0);
        points[i + 3] = Math.abs(y1 - y0);
      }
      return { ...mark, rects: points };
  }
}

/** `by`, how far coordinate `at` (x, then y, item after item) moves, no farther than keeps its label inside what holds it. */
function held({ slack }: TextGeometry | LabelsGeometry, at: number, by: number): number {
  return slack ? Math.max(slack[at * 2]!, Math.min(slack[at * 2 + 1]!, by)) : by;
}

/** `item` moved by (`dx`, `dy`), with its box. */
export function movedBy(item: TextItem, dx: number, dy: number): TextItem {
  const { box } = item;
  return {
    ...item,
    x: item.x + dx,
    y: item.y + dy,
    box: box && { ...box, x: box.x + dx, y: box.y + dy },
  };
}

/**
 * How `shown` moves to `mark`: undefined unless both draw the same grid in
 * the same place, and with gaps between cells, the same cells.
 */
export function moveRaster(
  index: number,
  shown: ShownRaster,
  mark: RasterGeometry,
): MovingRaster | undefined {
  const [x, y, width, height] = shown.box;
  const same =
    mark.x === x &&
    mark.y === y &&
    mark.width === width &&
    mark.height === height &&
    mark.columns === shown.columns &&
    mark.rows === shown.rows;
  if (!same) return undefined;
  const { pixels: from, cells: old } = shown;
  const pixels = new Uint8ClampedArray(mark.pixels.length);
  // Its cells as rectangles, where both scenes draw the same ones. Frames of
  // a raster whose rectangles changed draw its image.
  const to = mark.cells?.();
  const alike = to && old && to.count === old.count && to.boxes.every((v, i) => v === old.boxes[i]);
  // An image has no gaps.
  if (!alike && (mark.gap || shown.gap)) return undefined;
  const cells = alike && { ...to, colors: new Uint8ClampedArray(to.colors.length) };
  return {
    kind: "raster",
    moves: from.some((value, i) => value !== mark.pixels[i]),
    from,
    // Each cell's color between its two. A cell drawn in one scene only
    // keeps its color and fades in or out.
    draw({ t }, put) {
      between(from, mark.pixels, pixels, t);
      if (cells) between(old!.colors, to!.colors, cells.colors, t);
      const frame: RasterGeometry = { ...mark, pixels, cells: cells ? () => cells : undefined };
      put(index, frame);
    },
  };
}

/** RGBA colors at `t` between `from` and `to`, into `out`. */
function between(
  from: Uint8ClampedArray,
  to: Uint8ClampedArray,
  out: Uint8ClampedArray,
  t: number,
): void {
  for (let i = 0; i < out.length; i += 4) {
    const [a0, a1] = [from[i + 3]!, to[i + 3]!];
    // Straight alpha: a cell coming or going keeps the color it has.
    const start = a0 === 0 ? to : from;
    const end = a1 === 0 ? from : to;
    for (let c = i; c < i + 3; c++) out[c] = start[c]! + (end[c]! - start[c]!) * t;
    out[i + 3] = a0 + (a1 - a0) * t;
  }
}
