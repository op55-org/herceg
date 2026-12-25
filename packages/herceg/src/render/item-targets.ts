// The shapes native titles in static SVG go on (render/titles.ts): for each
// item a mark draws, what its geometry paints of it, as invisible targets
// that take the pointer exactly where the item is painted. Primitives are
// named by the parts picking reads (marks/drawn-parts.ts `partOf`): rows
// bars, points, segments, and the runs of areas and lines record
// (`drawingRows`), bins, and a custom mark's shapes. Each target follows
// the geometry it ends in, so what paints over an item on screen takes the
// pointer over its target too: an item's pieces in several geometries (a
// candle's wick and body, a box's box, whiskers, and outliers) are one
// target, unless what another item paints between them overlaps them (a
// highlight's dimmed and selected parts of overlapping series), where each
// part is a target of its own, each titled alike.

import { dotAt, hasIsolated, traceRun } from "../draw/line.ts";
import { dashAttribute, escapeXml, n, SvgPath } from "../draw/markup.ts";
import { rectPath, traceSides } from "../draw/rect.ts";
import { SYMBOLS, symbolPath } from "../draw/symbols.ts";
import type { Polyline } from "../lod/polyline.ts";
import type { DrawnMark, DrawnRow } from "../marks/drawn.ts";
import type { PartReader } from "../marks/drawn-parts.ts";
import type { HistogramMark } from "../marks/histogram.ts";
import type { Mark } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import {
  type AreaGeometry,
  clipOf,
  type Geometry,
  type LineGeometry,
  type PathShape,
  type PointGeometry,
  type RectGeometry,
  type SegmentGeometry,
  type ShapesGeometry,
} from "../scene/scene.ts";

/**
 * A shape of a target: path data, whose fill takes the pointer, and the
 * attributes of its invisible stroke where one reaches past the fill
 * (empty for none).
 */
export interface Piece {
  readonly d: string;
  readonly stroke: string;
  /** Lines (segments), which enclose nothing: those of one stroke are written as one path. */
  readonly open?: true;
  /** Where the piece is cut to (a histogram's outline, to one bin's strip). */
  readonly clip?: Box;
  /** Only its stroke takes the pointer, not what it encloses (a hollow candle, a violin's outline). */
  readonly hollow?: true;
  /** Filled by the even-odd rule, as drawn: its inner rings are holes (a contour band's region). */
  readonly evenodd?: true;
}

/** An item's target: the pieces it takes the pointer at, and the geometry it follows. */
export interface ItemTarget {
  readonly item: DrawnRow;
  readonly geometry: Geometry;
  readonly pieces: readonly Piece[];
}

/** A box in CSS pixels, as left, top, right, bottom. */
export type Box = [number, number, number, number];

/** Pixels around an observation of a line or area (a value drawn without a symbol) its target reaches. */
export const OBSERVATION = 5;

/** What no box bounds (paint whose extent is not worked out): it overlaps everything. */
const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity];

/** The pieces one geometry paints of one item in a row, or (no item) the box of what it paints of none. */
interface Run {
  readonly item: DrawnRow | undefined;
  readonly key: string;
  readonly pieces: Piece[];
  box: Box;
}

/**
 * A stroke `width` pixels wide, painted invisibly: WebKit's pointer reaches
 * no further than a shape's fill unless it has a stroke, whatever its
 * pointer-events.
 */
export const outline = (width: number) =>
  ` stroke="#000" stroke-opacity="0" stroke-width="${width}"`;

/**
 * The targets of the items `mark` drew in record `drawn`, in the order
 * they are written: by the geometry each follows, then as painted there.
 */
export function itemTargets(
  mark: Mark,
  drawn: DrawnMark,
  reader: Pick<PartReader, "partOf" | "seriesOf">,
): ItemTarget[] {
  const runs = drawn.geometry.map((_, g) => runsOf(mark, drawn, g, reader));
  // Each geometry's runs' boxes joined, from the first run and from the last.
  const before = runs.map((list) => joined(list, 1));
  const after = runs.map((list) => joined(list, -1));
  /** Whether any run painted after run `i` of geometry `g` and before run `j` of geometry `h` overlaps `box`. */
  const between = (g: number, i: number, h: number, j: number, box: Box) => {
    const hit = (list: readonly Run[], from: number, to: number) => {
      for (let k = from; k < to; k++) if (overlaps(list[k]!.box, box)) return true;
      return false;
    };
    if (g === h) return hit(runs[g]!, i + 1, j);
    if (i + 1 < runs[g]!.length && overlaps(after[g]![i + 1]!, box))
      if (hit(runs[g]!, i + 1, runs[g]!.length)) return true;
    for (let k = g + 1; k < h; k++)
      if (runs[k]!.length && overlaps(before[k]!.at(-1)!, box))
        if (hit(runs[k]!, 0, runs[k]!.length)) return true;
    return j > 0 && overlaps(before[h]![j - 1]!, box) && hit(runs[h]!, 0, j);
  };
  interface Open {
    readonly item: DrawnRow;
    pieces: Piece[];
    box: Box;
    g: number;
    i: number;
  }
  const open = new Map<string, Open>();
  const done: Open[] = [];
  runs.forEach((list, g) => {
    const clip = clipOf(drawn.geometry[g]!);
    list.forEach((run, i) => {
      if (!run.item) return;
      const was = open.get(run.key);
      // Joined while nothing between paints over it, and cut alike.
      if (was && clipOf(drawn.geometry[was.g]!) === clip && !between(was.g, was.i, g, i, was.box)) {
        was.pieces.push(...run.pieces);
        was.box = union(was.box, run.box);
        was.g = g;
        was.i = i;
        return;
      }
      const target = { item: run.item, pieces: [...run.pieces], box: run.box, g, i };
      open.set(run.key, target);
      done.push(target);
    });
  });
  // Items of which nothing is painted take no pointer, and have no title.
  return done
    .filter(({ pieces }) => pieces.length > 0)
    .sort((a, b) => a.g - b.g || a.i - b.i)
    .map(({ item, pieces, g }) => ({ item, geometry: drawn.geometry[g]!, pieces: merged(pieces) }));
}

/**
 * Geometry `g` of `drawn` as runs of primitives of one item, in the order
 * they paint: each primitive's item as `partOf` names it (a row's, or a
 * group's series point), or none.
 */
function runsOf(
  mark: Mark,
  drawn: DrawnMark,
  g: number,
  { partOf, seriesOf }: Pick<PartReader, "partOf" | "seriesOf">,
): Run[] {
  const geometry = drawn.geometry[g]!;
  const runs: Run[] = [];
  /** What `item` (none: paint of no item's) paints within `box`, as `pieces` say. */
  const paint = (item: DrawnRow | undefined, box: Box, pieces: () => Piece[]) => {
    if (!item) {
      runs.push({ item, key: "", pieces: [], box });
      return;
    }
    const key = `${item.series.key}\n${item.position}`;
    const last = runs.at(-1);
    if (last?.key === key) {
      last.pieces.push(...pieces());
      last.box = union(last.box, box);
    } else runs.push({ item, key, pieces: pieces(), box });
  };
  /** Primitive `index`, painted within `box` as `pieces` say. */
  const add = (index: number, box: Box, pieces: () => Piece[]) => {
    const part = partOf(mark, drawn, g, index);
    paint(
      part?.kind === "row" ? part.series : part?.kind === "group" ? part.point : undefined,
      box,
      pieces,
    );
  };
  // A histogram's outline is its bins side by side.
  if (mark.spec.type === "histogram" && (geometry.kind === "area" || geometry.kind === "line")) {
    const s = seriesOf(drawn, geometry);
    if (s && drawn.frame)
      binRuns(
        mark as unknown as HistogramMark,
        drawn,
        geometry as AreaGeometry | LineGeometry,
        s,
        paint,
      );
    return runs;
  }
  switch (geometry.kind) {
    case "rect": {
      const rects = geometry as RectGeometry;
      const half = (edgeOf(rects)?.width ?? 0) / 2;
      // A fill of no opacity paints nothing, and takes no pointer, as on screen.
      if (rects.fillOpacity === 0 && !half) break;
      for (let i = 0; i < rects.count; i++) {
        const [x, y, w, h] = rects.rects.subarray(i * 4, i * 4 + 4);
        const box: Box = [
          Math.min(x!, x! + w!) - half,
          Math.min(y!, y! + h!) - half,
          Math.max(x!, x! + w!) + half,
          Math.max(y!, y! + h!) + half,
        ];
        add(i, box, () => barPieces(rects, i, rects.fillOpacity === 0));
      }
      break;
    }
    case "point": {
      const points = geometry as PointGeometry;
      // Clouds are drawn on the GPU, and refused titles before this.
      if (points.cloud) break;
      for (const i of paintOrder(points)) {
        const [x, y] = [points.coords[i * 2]!, points.coords[i * 2 + 1]!];
        // Symbols reach past their radius (a star's points, at most 1.7 radii).
        const reach = (points.radii?.[i] ?? points.radius) * 1.7 + (points.ring?.width ?? 0) / 2;
        add(i, [x - reach, y - reach, x + reach, y + reach], () => glyphPieces(points, i));
      }
      break;
    }
    case "segments": {
      const { coords, count, strokeWidth } = geometry as SegmentGeometry;
      // Renderers draw no stroke without width.
      if (!(strokeWidth > 0)) break;
      const half = strokeWidth / 2;
      const stroke = outline(strokeWidth);
      for (let i = 0; i < count; i++) {
        const [x1, y1, x2, y2] = [
          coords[i * 4]!,
          coords[i * 4 + 1]!,
          coords[i * 4 + 2]!,
          coords[i * 4 + 3]!,
        ];
        const box: Box = [
          Math.min(x1, x2) - half,
          Math.min(y1, y2) - half,
          Math.max(x1, x2) + half,
          Math.max(y1, y2) + half,
        ];
        // Butt ends, as drawn (draw/segments.ts).
        add(i, box, () => [{ d: `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`, stroke, open: true }]);
      }
      break;
    }
    case "area": {
      const area = geometry as AreaGeometry;
      const { upper } = area;
      if (area.fillOpacity === 0 && !(area.stroke && area.strokeWidth > 0)) break;
      for (let run = 0; run < upper.starts.length; run++) {
        const start = upper.starts[run]!;
        if (upper.runEnd(run) - start < 2) continue;
        add(start, areaBox(area, run), () => areaPieces(area, run));
      }
      break;
    }
    case "line": {
      const line = geometry as LineGeometry;
      const { path } = line;
      if (!(line.strokeWidth > 0)) break;
      for (let run = 0; run < path.starts.length; run++) {
        const start = path.starts[run]!;
        if (path.runEnd(run) - start < 1) continue;
        const { box, pieces } = lineRunPieces(line, run);
        add(start, box, pieces);
      }
      break;
    }
    case "shapes": {
      const { shapes } = geometry as ShapesGeometry;
      shapes.forEach((shape, i) => {
        // Text is no item's shape here.
        if ("text" in shape) return;
        add(i, EVERYWHERE, () => shapePieces(shape));
      });
      break;
    }
    default:
      // Paint of no item's (labels, text), which may cover others'.
      runs.push({ item: undefined, key: "", pieces: [], box: EVERYWHERE });
  }
  return runs;
}

/**
 * A histogram's outline (`element` "step" or "poly"), or a highlight's
 * line along it, cut into its bins: what it paints across each bin's
 * strip of the binned axis, as `partOf` finds a bin by where along that
 * axis the pointer is. A run's first and last bins reach on past it, as
 * its stroke's ends do.
 */
function binRuns(
  histogram: HistogramMark,
  drawn: DrawnMark,
  geometry: AreaGeometry | LineGeometry,
  s: Series,
  paint: (item: DrawnRow, box: Box, pieces: () => Piece[]) => void,
): void {
  const frame = drawn.frame!;
  const area = geometry.kind === "area" ? geometry : undefined;
  const path = area ? area.upper : (geometry as LineGeometry).path;
  const c = path.coords;
  // A fill of no opacity paints nothing, and takes no pointer, as on screen.
  const filled = !!area && area.fillOpacity > 0;
  const spans = Array.from({ length: s.length }, (_, b) => histogram.binSpan(s, b, frame));
  if (!spans.length) return;
  const along = spans[0]!.axis === "x" ? 0 : 1;
  // Joined round, as drawn; ends round on lines, and on areas with lone points (draw/area.ts).
  const joins = ` stroke-linejoin="round"${!area || hasIsolated(path) ? ' stroke-linecap="round"' : ""}`;
  for (let run = 0; run < path.starts.length; run++) {
    const start = path.starts[run]!;
    const end = path.runEnd(run);
    if (end <= start) continue;
    // An area strokes its upper edge where it has an outline, else its lone points only.
    const width = area
      ? area.strokeWidth > 0 && (area.stroke !== null || end === start + 1)
        ? area.strokeWidth
        : 0
      : geometry.strokeWidth;
    // Nothing painted, nothing to take the pointer.
    if (!filled && !(width > 0)) continue;
    let [first, last] = [Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      first = Math.min(first, c[i * 2 + along]!);
      last = Math.max(last, c[i * 2 + along]!);
    }
    // The run's bins: those it spans part of, or for a lone point, the one holding it.
    const bins = spans.flatMap(({ low, high }, b) =>
      Math.min(high, last) - Math.max(low, first) > 0 ||
      (first === last && low <= first && first <= high)
        ? [b]
        : [],
    );
    if (!bins.length) continue;
    const reach = Math.max(width, 1);
    // The run's ends reach on away from its other bins: bins rise along x,
    // and fall along y, unless the axis is reversed.
    const rising = spans[bins.at(-1)!]!.low >= spans[bins[0]!]!.low;
    let from = start;
    bins.forEach((b, j) => {
      const [opening, closing] = [j === 0, j === bins.length - 1];
      const low = (rising ? opening : closing) ? -Infinity : spans[b]!.low;
      const high = (rising ? closing : opening) ? Infinity : spans[b]!.high;
      // The points painting near the strip, and one past them each way for their joins.
      const near = (i: number) => {
        const v = c[i * 2 + along]!;
        return v >= low - reach && v <= high + reach;
      };
      while (from < end && !near(from)) from++;
      if (from === end) return;
      let to = from;
      while (to + 1 < end && near(to + 1)) to++;
      const [i0, i1] = [Math.max(start, from - 1), Math.min(end - 1, to + 1)];
      const lower = area?.lower && run < area.lower.starts.length ? area.lower : undefined;
      const shift = lower ? lower.starts[run]! - start : 0;
      let box = pathBox(path, i0, i1 + 1);
      if (lower) box = union(box, pathBox(lower, i0 + shift, i1 + shift + 1));
      else if (area) box = union(box, [box[0], area.baseline, box[2], area.baseline]);
      box = grown(box, reach);
      // Cut along the binned axis at the strip, rounded as path data is.
      const cut = (v: number, by: number) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : by);
      const clip: Box =
        along === 0
          ? [cut(low, box[0]), box[1], cut(high, box[2]), box[3]]
          : [box[0], cut(low, box[1]), box[2], cut(high, box[3])];
      paint({ series: s, position: b }, clip, () => {
        const pieces: Piece[] = [];
        if (filled && i1 > i0) {
          const fill = new SvgPath();
          fill.moveTo(c[i0 * 2]!, c[i0 * 2 + 1]!);
          traceRun(fill, path, i0, i1 + 1, true);
          if (lower) {
            const l = lower.coords;
            fill.lineTo(l[(i1 + shift) * 2]!, l[(i1 + shift) * 2 + 1]!);
            traceRun(fill, lower, i0 + shift, i1 + shift + 1, false);
          } else {
            fill.lineTo(c[i1 * 2]!, area!.baseline);
            fill.lineTo(c[i0 * 2]!, area!.baseline);
          }
          fill.closePath();
          pieces.push({ d: fill.d, stroke: "", clip });
        }
        if (width > 0) {
          const line = new SvgPath();
          line.moveTo(c[i0 * 2]!, c[i0 * 2 + 1]!);
          if (i0 === i1) dotAt(line, c[i0 * 2]!, c[i0 * 2 + 1]!);
          traceRun(line, path, i0, i1 + 1, true);
          pieces.push({ d: line.d, stroke: outline(width) + joins, clip, hollow: true });
        }
        return pieces;
      });
    });
  }
}

/**
 * Bar `i`'s pieces as painted: its fill (its rounded end too, none if
 * `hollow`), and the outline around it, or only on the sides it strokes.
 */
export function barPieces(mark: RectGeometry, i: number, hollow = false): Piece[] {
  const one = <A extends { subarray(start: number, end: number): A }>(array: A) =>
    array.subarray(i, i + 1);
  const { rounded } = mark;
  const edge = edgeOf(mark);
  const sides = edge?.sides;
  const bar: RectGeometry = {
    ...mark,
    rects: mark.rects.subarray(i * 4, i * 4 + 4),
    count: 1,
    rounded: rounded && { ...rounded, ends: one(rounded.ends) },
  };
  const fill = rectPath(bar);
  // Hollow (filled with no opacity), only its outline takes the pointer.
  const only = hollow ? ({ hollow } as const) : {};
  if (!edge) return hollow ? [] : [{ d: fill, stroke: "" }];
  // Dashed as drawn (draw/rect.ts), so the pointer passes through its gaps.
  const stroke = outline(edge.width) + dashAttribute(edge.dash);
  if (sides === undefined) return [{ d: fill, stroke, ...only }];
  const stroked = new SvgPath();
  traceSides(stroked, bar, typeof sides === "number" ? sides : one(sides));
  const line: Piece = { d: stroked.d, stroke, ...only };
  return hollow ? [line] : [{ d: fill, stroke: "" }, line];
}

/** Bars' outline where it paints anything: of some width and opacity. */
export const edgeOf = ({ edge }: RectGeometry) =>
  edge && edge.width > 0 && edge.opacity > 0 ? edge : undefined;

/** Point `i`'s symbol, with its ring around it, joined round (see draw/point.ts). */
export function glyphPieces(mark: PointGeometry, i: number): Piece[] {
  const symbol = mark.symbols ? SYMBOLS[mark.symbols[i]!]! : mark.symbol;
  const r = mark.radii?.[i] ?? mark.radius;
  const d = symbolPath(symbol, mark.coords[i * 2]!, mark.coords[i * 2 + 1]!, r);
  return [{ d, stroke: mark.ring ? `${outline(mark.ring.width)} stroke-linejoin="round"` : "" }];
}

/**
 * The order points paint in: opaque points of several colors color by
 * color (see draw/point.ts), everything else as listed.
 */
export function paintOrder(mark: PointGeometry): number[] {
  const order = Array.from({ length: mark.count }, (_, i) => i);
  if (!mark.opaque || mark.ring || !mark.colors) return order;
  const { index } = mark.colors;
  return order.sort((a, b) => index[a]! - index[b]! || a - b);
}

/** Run `run` of an area: its fill, and its outlined upper edge where it has one (see draw/area.ts). */
function areaPieces(area: AreaGeometry, run: number): Piece[] {
  const { upper, lower, baseline } = area;
  const u = upper.coords;
  const start = upper.starts[run]!;
  const end = upper.runEnd(run);
  const fill = new SvgPath();
  fill.moveTo(u[start * 2]!, u[start * 2 + 1]!);
  traceRun(fill, upper, start, end, true);
  if (lower && run < lower.starts.length) {
    const l = lower.coords;
    const from = lower.starts[run]!;
    const to = lower.runEnd(run);
    fill.lineTo(l[(to - 1) * 2]!, l[(to - 1) * 2 + 1]!);
    traceRun(fill, lower, from, to, false);
  } else {
    fill.lineTo(u[(end - 1) * 2]!, baseline);
    fill.lineTo(u[start * 2]!, baseline);
  }
  fill.closePath();
  // A fill of no opacity paints nothing, and takes no pointer, as on screen.
  const pieces: Piece[] = area.fillOpacity > 0 ? [{ d: fill.d, stroke: "" }] : [];
  if (area.stroke && area.strokeWidth > 0)
    pieces.push({
      d: runPath(upper, run),
      stroke: `${outline(area.strokeWidth)} stroke-linejoin="round"`,
      hollow: true,
    });
  return pieces;
}

/** What run `run` of an area covers, its outline's half width around it. */
export function areaBox(area: AreaGeometry, run: number): Box {
  const { upper, lower, baseline } = area;
  let box = pathBox(upper, upper.starts[run]!, upper.runEnd(run));
  if (lower && run < lower.starts.length)
    box = union(box, pathBox(lower, lower.starts[run]!, lower.runEnd(run)));
  else box = union(box, [box[0], baseline, box[2], baseline]);
  return area.stroke ? grown(box, area.strokeWidth / 2) : box;
}

/**
 * A custom mark's path shape: its fill, and its stroke where it has one
 * (butt ends, miter joins, dashed as drawn); none if it is transparent.
 */
function shapePieces(shape: PathShape): Piece[] {
  if (shape.opacity === 0) return [];
  const d = escapeXml(shape.d);
  const stroke =
    shape.stroke !== undefined && shape.strokeWidth > 0
      ? outline(shape.strokeWidth) + dashAttribute(shape.dash)
      : "";
  if (shape.fill !== "none") return [{ d, stroke }];
  return stroke ? [{ d, stroke, hollow: true }] : [];
}

/**
 * Run `run` of a line as stroked, written when asked for: round joins and
 * caps, dashed as drawn (draw/line.ts), so the pointer passes through its
 * gaps; and the box it covers.
 */
export function lineRunPieces(
  line: LineGeometry,
  run: number,
): { pieces: () => Piece[]; box: Box } {
  const { path, strokeWidth, dash, dashOffset } = line;
  const dashes = dash?.length
    ? ` stroke-dasharray="${dash.join(" ")}"${dashOffset ? ` stroke-dashoffset="${dashOffset}"` : ""}`
    : "";
  const stroke = `${outline(strokeWidth)} stroke-linejoin="round" stroke-linecap="round"${dashes}`;
  return {
    pieces: () => [{ d: runPath(path, run), stroke, hollow: true }],
    box: grown(pathBox(path, path.starts[run]!, path.runEnd(run)), strokeWidth / 2),
  };
}

/** Run `run` of a polyline as path data: a lone point as the dot its round caps paint (draw/line.ts). */
function runPath(path: Polyline, run: number): string {
  const start = path.starts[run]!;
  const end = path.runEnd(run);
  const [x, y] = [path.coords[start * 2]!, path.coords[start * 2 + 1]!];
  const out = new SvgPath();
  out.moveTo(x, y);
  if (end === start + 1) dotAt(out, x, y);
  traceRun(out, path, start, end, true);
  return out.d;
}

/** What points [start, end) of a polyline cover, their curves' control points too. */
export function pathBox(path: Polyline, start: number, end: number): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const take = (x: number, y: number) => {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  };
  for (let i = start; i < end; i++) {
    take(path.coords[i * 2]!, path.coords[i * 2 + 1]!);
    if (path.curved && !Number.isNaN(path.controls[i * 4]!)) {
      take(path.controls[i * 4]!, path.controls[i * 4 + 1]!);
      take(path.controls[i * 4 + 2]!, path.controls[i * 4 + 3]!);
    }
  }
  return box;
}

/** `box`, `by` pixels further out every way. */
export const grown = ([x0, y0, x1, y1]: Box, by: number): Box => [
  x0 - by,
  y0 - by,
  x1 + by,
  y1 + by,
];

const union = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];

/** Whether two boxes share any area. */
const overlaps = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Each run's box joined with those before it (`way` 1), or after it (-1). */
function joined(runs: readonly Run[], way: 1 | -1): Box[] {
  const out: Box[] = new Array(runs.length);
  let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = way === 1 ? 0 : runs.length - 1; k >= 0 && k < runs.length; k += way) {
    box = union(box, runs[k]!.box);
    out[k] = box;
  }
  return out;
}

/** Pieces with one stroke written as one path: segments of a candle, a cap and its stem. */
function merged(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    // Lines only: fills of different shapes may wind against each other.
    if (last?.open && piece.open && last.stroke === piece.stroke && !last.clip && !piece.clip)
      out[out.length - 1] = { d: last.d + piece.d, stroke: last.stroke, open: true };
    else out.push(piece);
  }
  return out;
}

/**
 * Markup of an invisible target taking the pointer at `pieces`, titled
 * `title`: one path, or a group of them.
 */
export function targetMarkup(pieces: readonly Piece[], title: string): string {
  const titled = ` fill="none" pointer-events="all"><title>${escapeXml(title)}</title>`;
  const [only] = pieces;
  const rule = (piece: Piece) => (piece.evenodd ? ' fill-rule="evenodd"' : "");
  if (pieces.length === 1 && !only!.clip && !only!.hollow)
    return `<path d="${only!.d}"${only!.stroke || ' stroke-width="0"'}${rule(only!)}${titled}</path>`;
  let inside = "";
  let cut: Box | undefined;
  for (const piece of pieces) {
    const { d, stroke, clip, hollow } = piece;
    // Pieces cut alike share a viewport, which cuts what is in it (no ids needed).
    if (clip !== cut) {
      if (cut) inside += "</svg>";
      if (clip) {
        const [x, y, w, h] = [n(clip[0]), n(clip[1]), n(clip[2] - clip[0]), n(clip[3] - clip[1])];
        inside += `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}" overflow="hidden">`;
      }
      cut = clip;
    }
    inside += `<path d="${d}"${stroke}${rule(piece)}${hollow ? ' pointer-events="stroke"' : ""}/>`;
  }
  if (cut) inside += "</svg>";
  return `<g stroke-width="0"${titled}${inside}</g>`;
}
