import type {
  Drawing,
  PolygonGeometry,
  PolygonShape,
  Rect,
  ShapeTransform,
  SvgElement,
} from "../scene/scene.ts";
import { markupOf, n, SvgPath } from "./markup.ts";

/** SVG path data of a shape's rings, made once per shape. */
export function polygonPath(shape: PolygonShape): string {
  shape.path ??= ringsPath(shape);
  return shape.path;
}

function ringsPath(shape: PolygonShape, t?: ShapeTransform): string {
  const path = new SvgPath();
  tracePolygon(path, shape, t);
  return path.d;
}

/** SVG path data of a shape's rings moved and scaled by `t`, made each time (outlines of items). */
export function movedPolygonPath(shape: PolygonShape, t: ShapeTransform | undefined): string {
  return t ? ringsPath(shape, t) : polygonPath(shape);
}

/**
 * SVG path data of the parts of a shape's edges inside `room`, moved and
 * scaled by `t`: the outline of an item that reaches past the room (a
 * zoomed map's region) stops at the room's edges, as its drawing is
 * clipped, rather than run past or along them.
 */
export function roomPolygonPath(
  shape: PolygonShape,
  t: ShapeTransform | undefined,
  room: Rect,
): string {
  const { coords, rings } = shape;
  const [k, dx, dy] = t ? [t.k, t.x, t.y] : [1, 0, 0];
  const [left, top] = [room.x, room.y];
  const [right, bottom] = [room.x + room.width, room.y + room.height];
  let inside = true;
  for (let i = 0; i < coords.length && inside; i += 2) {
    const x = dx + k * coords[i]!;
    const y = dy + k * coords[i + 1]!;
    inside = x >= left && x <= right && y >= top && y <= bottom;
  }
  if (inside) return movedPolygonPath(shape, t);
  let d = "";
  for (let r = 0; r + 1 < rings.length; r++) {
    const [start, end] = [rings[r]!, rings[r + 1]!];
    // Where the path's pen is, so edges in a row are one stroke.
    let pen = "";
    for (let i = start; i < end; i++) {
      const j = i + 1 < end ? i + 1 : start;
      const ax = dx + k * coords[i * 2]!;
      const ay = dy + k * coords[i * 2 + 1]!;
      const ex = dx + k * coords[j * 2]! - ax;
      const ey = dy + k * coords[j * 2 + 1]! - ay;
      // The part of the edge inside the room, from t0 to t1 along it (Liang–Barsky).
      let t0 = 0;
      let t1 = 1;
      const within = (p: number, q: number) => {
        if (p === 0) return q >= 0;
        const at = q / p;
        if (p < 0) {
          if (at > t1) return false;
          t0 = Math.max(t0, at);
        } else {
          if (at < t0) return false;
          t1 = Math.min(t1, at);
        }
        return true;
      };
      if (!(within(-ex, ax - left) && within(ex, right - ax))) continue;
      if (!(within(-ey, ay - top) && within(ey, bottom - ay))) continue;
      const from = `${n(ax + t0 * ex)} ${n(ay + t0 * ey)}`;
      if (from !== pen) d += `M${from}`;
      pen = `${n(ax + t1 * ex)} ${n(ay + t1 * ey)}`;
      d += `L${pen}`;
    }
  }
  return d;
}

/**
 * Traces a shape's rings `from` to `to` (all by default) onto a canvas, or
 * any path sink, moved and scaled by `t` if given; each closed, or left
 * open for a fill (`open`), which closes them itself.
 */
export function tracePolygon(
  context: Pick<CanvasPath, "moveTo" | "lineTo" | "closePath">,
  shape: PolygonShape,
  t?: ShapeTransform,
  open = false,
  from = 0,
  to = shape.rings.length - 1,
): void {
  const { coords, rings } = shape;
  const [k, dx, dy] = t ? [t.k, t.x, t.y] : [1, 0, 0];
  for (let r = from; r < to; r++) {
    const start = rings[r]!;
    context.moveTo(dx + k * coords[start * 2]!, dy + k * coords[start * 2 + 1]!);
    for (let i = start + 1; i < rings[r + 1]!; i++)
      context.lineTo(dx + k * coords[i * 2]!, dy + k * coords[i * 2 + 1]!);
    if (!open) context.closePath();
  }
}

/**
 * Rings a canvas path closes at most. Chrome closes a subpath in time that
 * grows with the path, so a path of 40,000 closed rings takes seconds (the
 * bands of a noisy field, minutes); joined paths of 25 rings drew a noisy
 * field's 1.6 million in 0.4 s (100: 0.8 s), and Firefox and WebKit draw
 * them alike at any size from 16.
 */
const RINGS = 25;

/**
 * A shape's path: its rings left open, for a fill alone, which closes them
 * itself; or closed in paths of `RINGS` rings joined into one, the path one
 * trace of them all makes, which fills and strokes alike.
 */
export function shapePath(shape: PolygonShape, open: boolean): Path2D {
  const path = new Path2D();
  const count = shape.rings.length - 1;
  const size = open ? count : RINGS;
  for (let r = 0; r < count; r += size) {
    // The first rings go in the joined path itself, so a small shape is one path.
    const part = r ? new Path2D() : path;
    tracePolygon(part, shape, undefined, open, r, Math.min(count, r + size));
    if (r) path.addPath(part);
  }
  return path;
}

/**
 * One path per shape, so a change of colors only changes fills, and a pan
 * only each path's transform: its data, kept per shape, stays.
 */
function elements(mark: PolygonGeometry): SvgElement[] {
  const t = mark.transform;
  // Borders keep their width however the shapes are scaled.
  const border: Record<string, string> =
    mark.strokeWidth > 0
      ? {
          stroke: mark.stroke,
          "stroke-width": String(fine(mark.strokeWidth / (t?.k ?? 1))),
          "stroke-linejoin": "round",
        }
      : {};
  if (mark.fillOpacity < 1) border["fill-opacity"] = String(mark.fillOpacity);
  if (mark.strokeWidth > 0 && mark.strokeOpacity !== undefined && mark.strokeOpacity < 1)
    border["stroke-opacity"] = String(mark.strokeOpacity);
  // The scale in full: shapes zoomed far are thousands of pixels from the
  // origin, where a rounded scale would move them pixels away.
  if (t) border.transform = `matrix(${t.k} 0 0 ${t.k} ${n(t.x)} ${n(t.y)})`;
  return mark.shapes.map((shape, i) => ({
    tag: "path",
    attributes: {
      d: polygonPath(shape),
      fill: mark.colors[mark.colorIndex[i]!]!,
      "fill-rule": "evenodd",
      ...border,
    },
  }));
}

/** A border's width under a scale, to four decimals: a tenth of a pixel would round 0.84 to 0.8. */
function fine(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/**
 * Paints polygons on a canvas shape by shape in order, as SVG paints each
 * path's fill and then its stroke; borders are drawn with round joins.
 * `pathOf` gives a shape's path where it is, its rings open for a fill
 * alone, which the canvas moves and scales as the mark's `transform` says.
 */
export function paintPolygons(
  context: CanvasRenderingContext2D,
  mark: PolygonGeometry,
  pathOf: (shape: PolygonShape, open: boolean) => Path2D = shapePath,
): void {
  context.save();
  // Within what the context already fades (a highlight's dimmed shapes).
  const alpha = context.globalAlpha;
  context.lineJoin = "round";
  context.strokeStyle = mark.stroke;
  const t = mark.transform;
  if (t) context.transform(t.k, 0, 0, t.k, t.x, t.y);
  // Borders keep their width however the shapes are scaled.
  context.lineWidth = mark.strokeWidth / (t?.k ?? 1);
  mark.shapes.forEach((shape, i) => {
    const path = pathOf(shape, mark.strokeWidth === 0);
    context.globalAlpha = alpha * mark.fillOpacity;
    context.fillStyle = mark.colors[mark.colorIndex[i]!]!;
    context.fill(path, "evenodd");
    if (mark.strokeWidth > 0) {
      context.globalAlpha = alpha * (mark.strokeOpacity ?? 1);
      context.stroke(path);
    }
  });
  context.restore();
}

/** Polygons, filled and bordered shape by shape in order. */
export const polygonsDrawing: Drawing<PolygonGeometry> = {
  size(mark) {
    let points = 0;
    for (const shape of mark.shapes) points += shape.coords.length / 2;
    return points;
  },
  long: 1.7e6,
  elements,
  svg: (mark) => markupOf(elements(mark)),
  canvas: (context, mark) => paintPolygons(context, mark),
};
