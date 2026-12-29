// Where a custom mark's items are, as their shapes are painted: for the
// picker (within a pointer's reach, a fill covering the shapes painted
// before it) and for tooltips and `chart.inspect()` (exactly on a shape).
// Each item is the shapes one `item` call drew.
// Paths are read as browsers read SVG path data (draw/svg-path.ts),
// curves and arcs flattened to within a quarter pixel near the query
// (pieces far from it are their chords); fills by the nonzero rule,
// each subpath closed; strokes by their width, with butt ends at a
// subpath's open ends and round joins (a miter's tip is not reached, and
// dashes count whole); text by the box of its lines. Boxes are found when
// first asked, once per scene, and filed in a grid when there are many, so
// a query tests the few items near it; the shapes near it are traced again
// rather than kept, so an item costs 32 bytes and its grid entries.

import { tracePath } from "../draw/svg-path.ts";
import type { MeasureText } from "../layout/text.ts";
import { ScreenGrid } from "../lod/screen-grid.ts";
import type { PathShape, Rect, TextShape } from "../scene/scene.ts";

/** Pixels a flattened curve may be off its true course. */
const TOLERANCE = 0.25;
/** Items over which queries look through a grid of boxes rather than every box. */
const INDEXED = 256;
/** A grid cell's side, in pixels, at least: cells grow so that a side holds at most GRID of them. */
const CELL = 32;
const GRID = 1024;
/** Cells an item may take in the grid; larger ones are looked at by every query. */
const SPREAD = 64;
/** Distances apart that tie (as picking's do). */
const TIE = 1e-3;

/** A line height for text shapes, in font sizes, as drawn (draw/shapes.ts). */
const LINE = 1.25;

/** A path flattened: each subpath's points (x, y pairs) and whether it is closed. */
interface Flat {
  readonly points: number[];
  /** Index into `points` (of x) where each subpath starts. */
  readonly starts: number[];
  readonly closed: boolean[];
}

/** Halvings of a curve at most, past which a piece is its chord (2^-64 of its size: well within a pixel). */
const DEPTH = 64;

/**
 * Path data flattened into subpaths of straight segments, as seen from
 * (qx, qy) within `reach` pixels. Curves are halved until each piece strays
 * from its chord by at most TOLERANCE (3/4 of its largest second
 * difference bounds that), but a piece whose control box, grown by
 * `reach`, misses the query is its chord at once: the query is outside
 * what lies between them, so neither the winding there nor anything within
 * reach changes, and the work stays near the query however far a curve
 * runs.
 */
function flatten(d: string, qx: number, qy: number, reach: number): Flat {
  const points: number[] = [];
  const starts: number[] = [];
  const closed: boolean[] = [];
  let x = 0;
  let y = 0;
  // A point repeating the last is no segment: subpaths end where they last move.
  const to = (px: number, py: number) => {
    const n = points.length;
    if (n - starts[starts.length - 1]! >= 2 && points[n - 2] === px && points[n - 1] === py) return;
    points.push(px, py);
  };
  const curve = (
    x0: number,
    y0: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    x3: number,
    y3: number,
    depth: number,
  ): void => {
    const far =
      Math.min(x0, ax, bx, x3) > qx + reach ||
      Math.max(x0, ax, bx, x3) < qx - reach ||
      Math.min(y0, ay, by, y3) > qy + reach ||
      Math.max(y0, ay, by, y3) < qy - reach;
    const stray =
      0.75 *
      Math.max(
        Math.hypot(x0 - 2 * ax + bx, y0 - 2 * ay + by),
        Math.hypot(ax - 2 * bx + x3, ay - 2 * by + y3),
      );
    if (far || !(stray > TOLERANCE) || depth >= DEPTH) {
      to(x3, y3);
      return;
    }
    // Halved at t = 1/2 (de Casteljau).
    const [abx, aby, bcx, bcy, cdx, cdy] = [
      (x0 + ax) / 2,
      (y0 + ay) / 2,
      (ax + bx) / 2,
      (ay + by) / 2,
      (bx + x3) / 2,
      (by + y3) / 2,
    ];
    const [lx, ly, rx, ry] = [(abx + bcx) / 2, (aby + bcy) / 2, (bcx + cdx) / 2, (bcy + cdy) / 2];
    const [mx, my] = [(lx + rx) / 2, (ly + ry) / 2];
    curve(x0, y0, abx, aby, lx, ly, mx, my, depth + 1);
    curve(mx, my, rx, ry, cdx, cdy, x3, y3, depth + 1);
  };
  tracePath(
    d,
    {
      moveTo(px, py) {
        starts.push(points.length);
        closed.push(false);
        points.push(px, py);
        [x, y] = [px, py];
      },
      lineTo(px, py) {
        to(px, py);
        [x, y] = [px, py];
      },
      bezierCurveTo(ax, ay, bx, by, px, py) {
        curve(x, y, ax, ay, bx, by, px, py, 0);
        [x, y] = [px, py];
      },
      closePath() {
        closed[closed.length - 1] = true;
        // The way back to the start is the closing segment's.
        const start = starts[starts.length - 1]!;
        const n = points.length;
        if (n - start > 2 && points[n - 2] === points[start] && points[n - 1] === points[start + 1])
          points.length = n - 2;
      },
    },
    TOLERANCE,
  );
  return { points, starts, closed };
}

/** Calls `reach` with each point path data goes through and its curves' control points, whose hull holds it. */
function throughPath(d: string, reach: (x: number, y: number) => void): void {
  tracePath(
    d,
    {
      moveTo: reach,
      lineTo: reach,
      bezierCurveTo(ax, ay, bx, by, x, y) {
        reach(ax, ay);
        reach(bx, by);
        reach(x, y);
      },
      closePath() {},
    },
    TOLERANCE,
  );
}

/**
 * Path data's subpaths, each by the points (x, y in turn) it goes through
 * and its curves' control points, whose hull holds it.
 */
function outlinesOf(d: string): number[][] {
  const out: number[][] = [];
  const add = (...at: number[]) => {
    out.at(-1)!.push(...at);
  };
  tracePath(
    d,
    {
      moveTo(x, y) {
        out.push([x, y]);
      },
      lineTo: add,
      bezierCurveTo: add,
      closePath() {},
    },
    TOLERANCE,
  );
  return out;
}

/** Whether (x, y) is inside `flat`'s fill: its subpaths each closed, by the nonzero rule. */
function filled({ points, starts }: Flat, x: number, y: number): boolean {
  let winding = 0;
  for (let s = 0; s < starts.length; s++) {
    const from = starts[s]!;
    const to = s + 1 < starts.length ? starts[s + 1]! : points.length;
    for (let i = from; i < to; i += 2) {
      const j = i + 2 < to ? i + 2 : from;
      const [x0, y0, x1, y1] = [points[i]!, points[i + 1]!, points[j]!, points[j + 1]!];
      if (y0 <= y ? y1 > y : y1 <= y) {
        const cross = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0);
        if (y1 > y0 ? cross > 0 : cross < 0) winding += y1 > y0 ? 1 : -1;
      }
    }
  }
  return winding !== 0;
}

/**
 * Pixels from (x, y) to the stroke of width `width` along `flat` (0 on
 * it), and where (x, y) is on it, to the centre line of the segments
 * painting it there. A subpath's open ends are butt, its joins round; with
 * `whole`, every subpath is closed, as a fill's outline is.
 */
function toStroke(
  { points, starts, closed }: Flat,
  width: number,
  x: number,
  y: number,
  whole = false,
): { distance: number; centre: number | undefined } {
  const half = width / 2;
  let best = Infinity;
  let centre: number | undefined;
  for (let s = 0; s < starts.length; s++) {
    const from = starts[s]!;
    const to = s + 1 < starts.length ? starts[s + 1]! : points.length;
    // A subpath of one point paints nothing: its butt ends meet.
    if (to - from < 4) continue;
    const shut = whole || closed[s]!;
    // Shut, around it and along its first segment again, after its last.
    const last = shut ? to + 2 : to - 2;
    // Whether the point is past the end of the segment before (of some length).
    let past = false;
    for (let k = from; k < last; k += 2) {
      const i = k < to ? k : from;
      const j = i + 2 < to ? i + 2 : from;
      const [x0, y0, x1, y1] = [points[i]!, points[i + 1]!, points[j]!, points[j + 1]!];
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (!(length > 0)) continue;
      const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length];
      const along = (x - x0) * ux + (y - y0) * uy;
      const across = Math.abs(-(x - x0) * uy + (y - y0) * ux);
      const side = Math.max(0, across - half);
      let distance: number;
      let middle = across;
      if (along < 0 || along > length) {
        // Past an end, square, but past its start and the end of the
        // segment before, round: their join, painted only there.
        const over = along < 0 ? -along : along - length;
        middle = Math.hypot(over, across);
        distance = along < 0 && past ? Math.max(0, middle - half) : Math.hypot(over, side);
      } else distance = side;
      past = along >= length;
      if (distance < best) best = distance;
      // On the stroke: the centre line of the segments painting it there.
      if (distance === 0 && (centre === undefined || middle < centre)) centre = middle;
    }
  }
  return { distance: best, centre };
}

/** Pixels from (x, y) to `box`: 0 inside it. */
function toBox(box: Readonly<Rect>, x: number, y: number): number {
  const dx = Math.max(box.x - x, 0, x - box.x - box.width);
  const dy = Math.max(box.y - y, 0, y - box.y - box.height);
  return Math.hypot(dx, dy);
}

/** A text shape's box: its lines, measured, about its point as drawn. */
function textBox(shape: TextShape, font: string, size: number, measure: MeasureText): Rect {
  const lines = shape.text.split("\n");
  const width = Math.max(...lines.map((line) => measure(line, font)));
  const height = lines.length * Math.round(size * LINE);
  const x =
    shape.anchor === "start"
      ? shape.x
      : shape.anchor === "end"
        ? shape.x - width
        : shape.x - width / 2;
  return { x, y: shape.y - height / 2, width, height };
}

/** A group found near a point, how far it is, and for a stroke, how far its centre line is. */
interface Found {
  readonly group: number;
  readonly distance: number;
  readonly centre?: number | undefined;
}

/** One item's shapes: shapes [start, end) of the geometry. */
export interface ShapeGroup {
  readonly start: number;
  readonly end: number;
}

/**
 * The items of one geometry of a custom mark, found by their shapes: the
 * topmost within reach of a point, and each one's drawn box.
 */
export class ShapeIndex {
  readonly #shapes: readonly (PathShape | TextShape)[];
  readonly #groups: readonly ShapeGroup[];
  readonly #font: string;
  readonly #size: number;
  readonly #measure: MeasureText;
  /** Where queries are: items past it are not filed in the grid. */
  readonly #bounds: Readonly<Rect>;
  /** x, y, width, height of each group: x is NaN until it is asked for, and Infinity for one drawing nothing. */
  #boxes: Float64Array | undefined;
  /** With many groups: the grid their boxes are filed in. */
  #grid: ScreenGrid | undefined;

  /**
   * `bounds` is where the pointer may find items (the plot and a plot's
   * size around it), which the grid covers.
   */
  constructor(
    shapes: readonly (PathShape | TextShape)[],
    groups: readonly ShapeGroup[],
    font: string,
    size: number,
    measure: MeasureText,
    bounds: Readonly<Rect>,
  ) {
    this.#shapes = shapes;
    this.#groups = groups;
    this.#font = font;
    this.#size = size;
    this.#measure = measure;
    this.#bounds = bounds;
  }

  /** Where group `group`'s shapes end among the geometry's (past its last). */
  endOf(group: number): number {
    return this.#groups[group]!.end;
  }

  /** What shape `index` of the geometry goes through: its subpaths' points, or its text's box's corners. */
  outlines(index: number): number[][] {
    const shape = this.#shapes[index]!;
    if (!("text" in shape)) return outlinesOf(shape.d);
    const { x, y, width, height } = this.#textBox(shape);
    const [right, bottom] = [x + width, y + height];
    return [[x, y, right, y, right, bottom, x, bottom]];
  }

  #textBox(shape: TextShape): Rect {
    return textBox(shape, this.#font, this.#size, this.#measure);
  }

  /** Group `group`'s drawn box: what its shapes paint, strokes included; undefined for nothing. */
  box(group: number): Rect | undefined {
    this.#boxes ??= new Float64Array(this.#groups.length * 4).fill(Number.NaN);
    const boxes = this.#boxes;
    const at = group * 4;
    if (Number.isNaN(boxes[at]!)) this.#trace(group, boxes, at);
    const x = boxes[at]!;
    return x < Infinity
      ? { x, y: boxes[at + 1]!, width: boxes[at + 2]!, height: boxes[at + 3]! }
      : undefined;
  }

  /**
   * What is drawn at (x, y), of the groups `accept` takes, as a picker
   * walks it from the top down (model/pick.ts), each by its group and its
   * distance within `reach` pixels (0 on it): the stroke nearest the point
   * over the topmost fill holding it (`near`); that fill's group (`fill`),
   * which covers every shape painted under it; and where no fill holds it,
   * the fill or text nearest it from outside (`beside`). Of strokes the
   * point is inside, the one whose centre line is nearest wins; ties go to
   * the shape painted later.
   */
  find(
    x: number,
    y: number,
    reach: number,
    accept?: (group: number) => boolean,
  ): { near?: Found; beside?: Found; fill?: number } | undefined {
    // The groups that may reach the point, the last painted first.
    let groups: number[] = [];
    const grid = this.#gridOf();
    if (!grid) for (let g = this.#groups.length - 1; g >= 0; g--) groups.push(g);
    else {
      const seen = new Set<number>();
      grid.near(x, y, reach, (group) => seen.add(group));
      groups = [...seen].sort((a, b) => b - a);
    }
    let near: Found | undefined;
    let beside: Found | undefined;
    // Shapes come the last painted first: one found later wins only if it
    // is nearer, by its edge or, inside both strokes, by its centre line.
    const nearer = (found: Found | undefined, group: number, distance: number, centre?: number) =>
      distance <= reach &&
      (!found ||
        distance < found.distance - TIE ||
        (distance === 0 &&
          found.distance === 0 &&
          centre !== undefined &&
          found.centre !== undefined &&
          centre < found.centre - TIE))
        ? { group, distance, centre }
        : found;
    for (const group of groups) {
      if (accept && !accept(group)) continue;
      const box = this.box(group);
      if (!box || toBox(box, x, y) > reach) continue;
      const { start, end } = this.#groups[group]!;
      // Its shapes from the last painted: a fill holding the point covers
      // what is painted before it, its own stroke excepted.
      for (let i = end - 1; i >= start; i--) {
        const shape = this.#shapes[i]!;
        if ("text" in shape) {
          const distance = toBox(this.#textBox(shape), x, y);
          if (distance === 0) return { ...(near && { near }), fill: group };
          beside = nearer(beside, group, distance);
          continue;
        }
        const width = shape.stroke !== undefined ? shape.strokeWidth : 0;
        const flat = flatten(shape.d, x, y, reach + width / 2);
        if (width > 0) {
          const { distance, centre } = toStroke(flat, width, x, y);
          near = nearer(near, group, distance, centre);
        }
        if (shape.fill === "none") continue;
        if (filled(flat, x, y)) return { ...(near && { near }), fill: group };
        beside = nearer(beside, group, toStroke(flat, 0, x, y, true).distance);
      }
    }
    return near || beside ? { ...(near && { near }), ...(beside && { beside }) } : undefined;
  }

  /** Writes group `group`'s box into `boxes` at `at`. */
  #trace(group: number, boxes: Float64Array, at: number): void {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    let pad = 0;
    const reach = (x: number, y: number) => {
      x0 = Math.min(x0, x - pad);
      y0 = Math.min(y0, y - pad);
      x1 = Math.max(x1, x + pad);
      y1 = Math.max(y1, y + pad);
    };
    const { start, end } = this.#groups[group]!;
    for (let i = start; i < end; i++) {
      const shape = this.#shapes[i]!;
      pad = 0;
      if ("text" in shape) {
        const { x, y, width, height } = this.#textBox(shape);
        reach(x, y);
        reach(x + width, y + height);
        continue;
      }
      if (shape.stroke !== undefined) pad = shape.strokeWidth / 2;
      throughPath(shape.d, reach);
    }
    boxes[at] = x0 > x1 ? Infinity : x0;
    boxes[at + 1] = y0;
    boxes[at + 2] = x1 - x0;
    boxes[at + 3] = y1 - y0;
  }

  #gridOf(): ScreenGrid | undefined {
    const groups = this.#groups;
    if (groups.length <= INDEXED) return undefined;
    if (this.#grid) return this.#grid;
    const { x: left, y: top, width, height } = this.#bounds;
    // Its cells cover what items take of the bounds; those unseen take nothing.
    const filed: number[] = [];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    groups.forEach(({ start, end }, g) => {
      let i = start;
      while (i < end && (this.#shapes[i] as PathShape).unseen) i++;
      const box = i < end ? this.box(g) : undefined;
      if (!box) return;
      const [right, bottom] = [box.x + box.width, box.y + box.height];
      if (box.x > left + width || box.y > top + height || right < left || bottom < top) return;
      filed.push(g);
      [x0, y0] = [Math.min(x0, box.x), Math.min(y0, box.y)];
      [x1, y1] = [Math.max(x1, right), Math.max(y1, bottom)];
    });
    [x0, y0] = [Math.max(x0, left), Math.max(y0, top)];
    const across = Math.max(0, Math.min(x1, left + width) - x0);
    const down = Math.max(0, Math.min(y1, top + height) - y0);
    this.#grid = new ScreenGrid(
      { x: x0, y: y0, width: across, height: down },
      filed.length,
      (filer) => {
        for (const g of filed) {
          const box = this.box(g)!;
          filer.box(g, box.x, box.y, box.x + box.width, box.y + box.height);
        }
      },
      Math.max(CELL, across / GRID, down / GRID),
      SPREAD,
    );
    return this.#grid;
  }
}
