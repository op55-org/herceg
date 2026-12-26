// Lines, areas, and rules moving to changed values (value-transition.ts).
// A line or an area moves only when both scenes trace it through the same
// positions (x, or y for a line along y), with every row a point (no level
// of detail, missing value, or break), in the same runs: then each point
// moves along its values' axis. Curves are not interpolated: each frame
// curves its points again as the mark does, a line's alone and a band's or
// stack's edges together, so frames are monotone curves through the values
// between.

import type { Polyline } from "../lod/polyline.ts";
import type { monotonePolyline } from "../marks/curve.ts";
import type { AreaGeometry, LineGeometry, Rect, RuleGeometry } from "../scene/scene.ts";
import { type Axis, type Blend, blend, type Moving, type ScaleMotion } from "./value-motion.ts";

/** What frames build polylines with: the chart's own code (see `Builders`). */
export interface Lines {
  Polyline: typeof Polyline;
  monotonePolyline: typeof monotonePolyline;
}

/** A polyline as drawn, owned: its points and runs, and whether it is curved. */
interface ShownPath {
  count: number;
  starts: readonly number[];
  coords: Float32Array;
  curved: boolean;
}

/** A line, or an area's edges (the lower one null when it is filled down to its baseline), as drawn. */
export interface ShownTrace {
  kind: "trace";
  upper: ShownPath;
  lower: ShownPath | null;
}

type Trace = LineGeometry | AreaGeometry;

function edgesOf(mark: Trace): [Polyline, Polyline | null] {
  return mark.kind === "line" ? [mark.path, null] : [mark.upper, mark.lower];
}

/** Whether a line or area is traced whole: no level of detail or gap left points out. */
export function traced(mark: Trace): boolean {
  return edgesOf(mark).every((edge) => !edge || edge.whole);
}

/** A copy of a line or area traced whole; undefined for others. */
export function copyTrace(mark: Trace): ShownTrace | undefined {
  return traceOf(mark, true);
}

/** A line or area traced whole, copied (`own`) or read in place for as long as the scene holds it. */
function traceOf(mark: Trace, own: boolean): ShownTrace | undefined {
  if (!traced(mark)) return undefined;
  const [upper, lower] = edgesOf(mark);
  return { kind: "trace", upper: pathOf(upper, own), lower: lower && pathOf(lower, own) };
}

function pathOf(path: Polyline, own: boolean): ShownPath {
  const { count, starts, curved } = path;
  const coords = own ? path.coords.slice(0, count * 2) : path.coords.subarray(0, count * 2);
  return { count, starts: own ? starts.slice() : starts, coords, curved };
}

/**
 * A polyline moving along its values' axis: per point its position (x, or y
 * along y), and its value's pixel before and after. A curve's points are
 * placed in `points` and curved into `out` (by `curve`, along x: a line
 * along y is curved with x and y swapped); other polylines' points go
 * straight into `out`.
 */
interface MovingPath {
  moves: boolean;
  count: number;
  /** The coordinate of each point that moves: 1 (y), or 0 (x) for a line along y. */
  axis: 0 | 1;
  x: Float32Array;
  from: Float32Array;
  to: Float32Array;
  out: Polyline;
  points: Polyline | undefined;
  curve: typeof monotonePolyline | undefined;
}

/**
 * The scale a trace's values are on: which (x for a line along y), how it
 * moves, and where zero is on it before and after.
 */
export interface TraceScale {
  side: Axis;
  motion: ScaleMotion;
  zero: readonly [number, number];
}

/** A line or area moving: its place among its panel's geometry, and its edges, on its values' scale. */
export interface MovingTrace extends Moving {
  readonly kind: "trace";
  index: number;
  mark: Trace;
  scale: TraceScale;
  upper: MovingPath;
  lower: MovingPath | null;
}

/**
 * How `shown` moves to `mark`, the same series in the new scene, along its
 * values' scale, the positions' scale staying (x, or y for a line `along`
 * y); undefined unless both are traced whole through the same positions,
 * in the same runs (rows at the same x are the same rows of a line,
 * whichever rows of the table they are). A layer of a monotone band or
 * stack (`mark.curve`) moves only with its neighbors, in a `MovingStack`.
 */
export function moveTrace(
  index: number,
  shown: ShownTrace,
  mark: Trace,
  scale: TraceScale,
  lines: Lines,
  along: "x" | "y" = "x",
): MovingTrace | undefined {
  const next = traceOf(mark, false);
  if (!next || !next.lower !== !shown.lower) return undefined;
  // Layers are curved together, not one by one.
  const layered = mark.kind === "area" && mark.curve !== undefined;
  const axis = along === "x" ? 1 : 0;
  const upper = movePath(shown.upper, next.upper, lines, layered, axis);
  const lower = next.lower && movePath(shown.lower!, next.lower, lines, layered, axis);
  if (!upper || lower === undefined) return undefined;
  return {
    kind: "trace",
    moves: scale.motion.moves || upper.moves || (lower?.moves ?? false),
    index,
    mark,
    scale,
    upper,
    lower,
    draw({ blends, plot }, put) {
      const on = blends.get(scale.side)!;
      put(index, traceAt(mark, pathAt(upper, on), lower && pathAt(lower, on), scale, on, plot));
    },
  };
}

function movePath(
  shown: ShownPath,
  next: ShownPath,
  { Polyline, monotonePolyline }: Lines,
  layered: boolean,
  axis: 0 | 1,
): MovingPath | undefined {
  const { count } = next;
  if (
    shown.count !== count ||
    shown.starts.length !== next.starts.length ||
    shown.starts.some((start, i) => start !== next.starts[i])
  )
    return undefined;
  const x = new Float32Array(count);
  const from = new Float32Array(count);
  const to = new Float32Array(count);
  let moves = false;
  const position = 1 - axis;
  for (let i = 0; i < count; i++) {
    if (shown.coords[i * 2 + position] !== next.coords[i * 2 + position]) return undefined;
    x[i] = next.coords[i * 2 + position]!;
    from[i] = shown.coords[i * 2 + axis]!;
    to[i] = next.coords[i * 2 + axis]!;
    moves ||= from[i] !== to[i];
  }
  // Frames trace every row, as both scenes do, so a change arriving then moves on from them.
  const blank = (length: number) => {
    const line = new Polyline();
    line.coords = new Float32Array(length * 2);
    line.starts = next.starts.slice();
    line.count = length;
    line.whole = true;
    return line;
  };
  // A monotone line or area (only those curve) is curved again through each frame's points.
  const curved = !layered && (shown.curved || next.curved);
  const out = curved ? new Polyline() : blank(count);
  out.whole = true;
  const points = curved ? blank(count) : undefined;
  const curve = curved ? monotonePolyline : undefined;
  return { moves, count, axis, x, from, to, out, points, curve };
}

/** The line or area with a frame's edges, on its values' scale `on`; `plot` bounds an area's baseline. */
function traceAt(
  mark: Trace,
  upper: Polyline,
  lower: Polyline | null,
  { zero }: TraceScale,
  on: Blend,
  plot: Rect,
): Trace {
  if (mark.kind === "line") return { ...mark, path: upper };
  // An area filled to zero closes where zero is, inside the plot.
  const y = blend(on, zero[0], zero[1]);
  const baseline = Number.isFinite(y)
    ? Math.min(Math.max(y, plot.y), plot.y + plot.height)
    : mark.baseline;
  return { ...mark, upper, lower, baseline };
}

function pathAt(path: MovingPath, y: Blend): Polyline {
  const { count, axis, x, from, to, out, points, curve } = path;
  const coords = (points ?? out).coords;
  // A curve is placed along x, as its mark curves it, and turned back after.
  const [position, value] = curve ? [0, 1] : [1 - axis, axis];
  for (let i = 0; i < count; i++) {
    coords[i * 2 + position] = x[i]!;
    coords[i * 2 + value] = blend(y, from[i]!, to[i]!);
  }
  if (curve) {
    curve(points!, out);
    if (axis === 0) transpose(out);
  }
  return out;
}

/** Swaps x and y of a polyline's points and curves' control points (as marks/orient.ts `untranspose`). */
function transpose(path: Polyline): void {
  const swap = (values: Float32Array, at: number) => {
    const x = values[at]!;
    values[at] = values[at + 1]!;
    values[at + 1] = x;
  };
  for (let i = 0; i < path.count * 2; i += 2) swap(path.coords, i);
  if (!path.curved) return;
  // A straight segment's controls are NaN first (lod/polyline.ts), and stay so.
  const k = path.controls;
  for (let i = 0; i < path.count * 4; i += 4) {
    if (Number.isNaN(k[i]!)) continue;
    swap(k, i);
    swap(k, i + 2);
  }
}

/** The layers of a monotone band or stack moving together (see `moveStacks`). */
export interface MovingStack extends Moving {
  readonly kind: "stack";
}

/**
 * How the areas of one monotone mark move, as stacks, as the mark curves
 * them (`stacked`): a stack's layers together, bands each alone; copies of
 * a layer (a highlight's, its outline) drawn with its edges. Undefined
 * unless each stack's layers share their x positions, each standing on
 * the top of the one below.
 */
export function moveStacks(
  pieces: readonly MovingTrace[],
  { Polyline }: Lines,
): MovingStack[] | undefined {
  const stacked = (pieces[0]!.mark as AreaGeometry).stacked;
  /** Each stack's layers, bottom to top, each with its copies, itself first. */
  const stacks: MovingTrace[][][] = [];
  for (const piece of pieces) {
    const layer = stacks.flat().find(([first]) => sameEdges(first!, piece));
    if (layer) {
      layer.push(piece);
      continue;
    }
    const stack = stacked ? stacks[0] : undefined;
    if (!stack) stacks.push([[piece]]);
    else {
      const below = stack.at(-1)![0]!;
      if (!piece.lower || !samePath(below.upper, piece.lower)) return undefined;
      stack.push([piece]);
    }
  }
  const moving: MovingStack[] = [];
  for (const layers of stacks) {
    const bottom = layers[0]![0]!;
    const { x, count } = bottom.upper;
    const alike = (path: MovingPath | null) =>
      path !== null && path.count === count && path.x.every((at, i) => at === x[i]);
    if (!layers.every(([first]) => alike(first!.upper) && alike(first!.lower))) return undefined;
    // The first layer's base, then each layer's top, which two layers share.
    const boundaries = [bottom.lower!, ...layers.map(([first]) => first!.upper)];
    // What the mark curves them with each frame, into `edges`.
    const curve = (bottom.mark as AreaGeometry).curve!;
    const xs = Float64Array.from(x);
    const positions = boundaries.map(() => new Float64Array(count));
    const tangents = boundaries.map(() => new Float64Array(count));
    const curves = new Float64Array(count);
    const edges = layers.map(() => {
      const [upper, lower] = [new Polyline(), new Polyline()];
      upper.whole = lower.whole = true;
      return { upper, lower };
    });
    moving.push({
      kind: "stack",
      moves: layers.flat().some((piece) => piece.moves),
      draw({ blends }, put) {
        const y = blends.get(bottom.scale.side)!;
        boundaries.forEach(({ from, to }, b) => {
          for (let i = 0; i < count; i++) positions[b]![i] = blend(y, from[i]!, to[i]!);
        });
        curve(xs, positions, tangents, curves, edges, () => true);
        layers.forEach((copies, j) => {
          for (const { index, mark } of copies) {
            const frame: AreaGeometry = { ...(mark as AreaGeometry), ...edges[j]! };
            put(index, frame);
          }
        });
      },
    });
  }
  return moving;
}

function sameEdges(a: MovingTrace, b: MovingTrace): boolean {
  return (
    samePath(a.upper, b.upper) &&
    (a.lower === b.lower || (!!a.lower && !!b.lower && samePath(a.lower, b.lower)))
  );
}

/** Whether two moving polylines are the same points in both scenes. */
function samePath(a: MovingPath, b: MovingPath): boolean {
  if (a.count !== b.count) return false;
  for (let i = 0; i < a.count; i++)
    if (a.x[i] !== b.x[i] || a.from[i] !== b.from[i] || a.to[i] !== b.to[i]) return false;
  return true;
}

/** A rule as drawn: its ends. */
export interface ShownRule {
  kind: "rule";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function copyRule({ x1, y1, x2, y2 }: RuleGeometry): ShownRule {
  return { kind: "rule", x1, y1, x2, y2 };
}

/** A horizontal or vertical rule moving across the plot. */
export interface MovingRule extends Moving {
  readonly kind: "rule";
}

/**
 * How a horizontal or vertical rule moves to `mark`, at `index` among its
 * panel's geometry, along its scale (x, or the y scale `side`); undefined
 * for a rule that turned or moves along both.
 */
export function moveRule(
  index: number,
  shown: ShownRule,
  mark: RuleGeometry,
  side: Axis,
): MovingRule | undefined {
  const vertical = mark.x1 === mark.x2 && shown.x1 === shown.x2;
  const horizontal = mark.y1 === mark.y2 && shown.y1 === shown.y2;
  if (vertical === horizontal) return undefined;
  // Across the plot, its ends stay at the plot's edges.
  if (
    vertical
      ? shown.y1 !== mark.y1 || shown.y2 !== mark.y2
      : shown.x1 !== mark.x1 || shown.x2 !== mark.x2
  )
    return undefined;
  return {
    kind: "rule",
    moves: vertical ? shown.x1 !== mark.x1 : shown.y1 !== mark.y1,
    draw({ blends }, put) {
      const frame: RuleGeometry = { ...mark };
      if (vertical) frame.x1 = frame.x2 = blend(blends.get("x")!, shown.x1, mark.x1);
      else frame.y1 = frame.y2 = blend(blends.get(side)!, shown.y1, mark.y1);
      put(index, frame);
    },
  };
}
