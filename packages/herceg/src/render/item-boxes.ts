// What clips show of what a mark draws, as boxes: those an export's items
// (render/items.ts) are listed with. Bars, segments, dots, and the like are
// measured as painted; a custom mark's shapes, by the boxes of their parts.

import { ALL_SIDES } from "../draw/rect.ts";
import {
  boxOf,
  clippedBox,
  cutEdges,
  type Edges,
  edgesOf,
  glyphBox,
  union,
  within,
} from "../marks/lookups.ts";
import { strokeOf } from "../marks/shapes.ts";
import type {
  AreaGeometry,
  Geometry,
  LineGeometry,
  PointGeometry,
  Rect,
  RectGeometry,
  SegmentGeometry,
  ShapesGeometry,
} from "../scene/scene.ts";
import { areaBox, edgeOf, grown, pathBox } from "./item-targets.ts";

type Clips = readonly Readonly<Rect>[];

/**
 * The box of what `clips` show of a shape in the box `whole`; undefined
 * where they show nothing. A slanted or round shape's box can reach into a
 * clip that shows none of the shape: `exact` gives the box of what a clip
 * cutting it shows.
 */
export function shownOf(
  whole: Edges,
  clips: Clips,
  exact?: (clip: Readonly<Rect>) => Rect | undefined,
): Rect | undefined {
  let shown: Rect | undefined;
  for (const clip of clips) {
    const box = cutEdges(whole, clip);
    if (box) shown = union(shown, exact && !within(boxOf(...whole), clip) ? exact(clip) : box);
  }
  return shown;
}

/** What `clips` show of a disk. */
export function diskShown(x: number, y: number, r: number, clips: Clips): Rect | undefined {
  return shownOf([x - r, y - r, x + r, y + r], clips, (clip) => glyphBox(x, y, r, clip));
}

/** What `clips` show of a convex polygon (x, y in turn). */
export function polygonShown(points: ArrayLike<number>, clips: Clips): Rect | undefined {
  return shownOf(edgesOf(points), clips, (clip) => clippedBox(points, clip));
}

/** What `clips` show of the `count` pieces in `whole`, each measured by `piece`. */
function piecesShown(
  whole: Edges,
  clips: Clips,
  count: number,
  piece: (index: number, clip: Readonly<Rect>) => Rect | undefined,
): Rect | undefined {
  return shownOf(whole, clips, (clip) => {
    let shown: Rect | undefined;
    for (let i = 0; i < count; i++) shown = union(shown, piece(i, clip));
    return shown;
  });
}

/**
 * Hands `visit` each primitive of `geometry` that `clips` show some paint
 * of, by its index (a path's run by its first point's), in turn, with the
 * box of what they show: of rectangles with their outlines, points as disks
 * (`disk` gives one's center and radius), strokes as drawn (segments with
 * butt ends, lines with round ones), areas between two edges (a violin, a
 * notched box), and shapes (`shape`, as `shapeShown` gives them). Fills of
 * no opacity paint nothing.
 */
export function eachShown(
  geometry: Geometry,
  clips: Clips,
  disk: (index: number) => readonly [x: number, y: number, r: number],
  shape: (index: number) => Rect | undefined,
  visit: (index: number, box: Rect) => void,
): void {
  const each = (count: number, shown: (i: number) => Rect | undefined) => {
    for (let i = 0; i < count; i++) {
      const box = shown(i);
      if (box) visit(i, box);
    }
  };
  switch (geometry.kind) {
    case "rect":
      each((geometry as RectGeometry).count, (i) => rectShown(geometry as RectGeometry, i, clips));
      break;
    case "point":
      each((geometry as PointGeometry).count, (i) => diskShown(...disk(i), clips));
      break;
    case "segments": {
      const { coords, count, strokeWidth } = geometry as SegmentGeometry;
      // Renderers draw no stroke without width.
      if (!(strokeWidth > 0)) break;
      each(count, (i) => {
        const [x0, y0, x1, y1] = four(coords, i);
        return polygonShown(strokeOf(x0, y0, x1, y1, strokeWidth / 2), clips);
      });
      break;
    }
    case "area": {
      const area = geometry as AreaGeometry;
      const { upper, lower } = area;
      if (!(area.fillOpacity > 0)) break;
      const [above, below] = [upper.coords, lower!.coords];
      upper.starts.forEach((start, run) => {
        const spans = upper.runEnd(run) - start - 1;
        // Between two points it is a trapezoid, its sides across it parallel.
        const box = piecesShown(areaBox(area, run), clips, spans, (i, clip) => {
          const [a, b] = [(start + i) * 2, (lower!.starts[run]! + i) * 2];
          return clippedBox(
            [
              ...above.subarray(a, a + 4),
              ...below.subarray(b + 2, b + 4),
              ...below.subarray(b, b + 2),
            ],
            clip,
          );
        });
        if (box) visit(start, box);
      });
      break;
    }
    case "line": {
      const { path, strokeWidth } = geometry as LineGeometry;
      if (!(strokeWidth > 0)) break;
      const half = strokeWidth / 2;
      path.starts.forEach((start, run) => {
        const end = path.runEnd(run);
        const points = path.coords.subarray(start * 2, end * 2);
        const whole = grown(pathBox(path, start, end), half);
        // A round join or end at each point, and a stroke to the next.
        const box = piecesShown(whole, clips, end - start, (i, clip) => {
          const [x0, y0, x1, y1] = points.subarray(i * 2, i * 2 + 4);
          const stroke = x1 === undefined ? undefined : strokeOf(x0!, y0!, x1, y1!, half);
          return union(glyphBox(x0!, y0!, half, clip), stroke && clippedBox(stroke, clip));
        });
        if (box) visit(start, box);
      });
      break;
    }
    case "shapes":
      each((geometry as ShapesGeometry).shapes.length, shape);
  }
}

/** The four numbers a rectangle or segment takes in its geometry's array. */
const four = (of: ArrayLike<number>, i: number) =>
  [of[i * 4]!, of[i * 4 + 1]!, of[i * 4 + 2]!, of[i * 4 + 3]!] as const;

/**
 * What `clips` show of rectangle `i`: its fill, unless transparent, and the
 * sides its outline draws, half its width either side of them.
 */
function rectShown(geometry: RectGeometry, i: number, clips: Clips): Rect | undefined {
  const [x, y, width, height] = four(geometry.rects, i);
  const edge = edgeOf(geometry);
  const sides = edge ? (edge.sides ?? ALL_SIDES) : 0;
  const mask = typeof sides === "number" ? sides : sides[i]!;
  const stroke = edge?.width ?? 0;
  // As the mask's bits: the top, right, bottom, and left sides, each by its
  // place in `Edges`, and the way out there.
  const drawn = (
    [
      [1, -1],
      [2, 1],
      [3, 1],
      [0, -1],
    ] as const
  ).filter((_, side) => mask & (1 << side));
  const outer: Edges = [x, y, x + width, y + height];
  for (const [at, out] of drawn) outer[at] += (out * stroke) / 2;
  if (geometry.fillOpacity > 0) return shownOf(outer, clips);
  let shown: Rect | undefined;
  for (const [at, out] of drawn) {
    // The side's stroke alone: from its outer edge, its width in.
    const strip: Edges = [...outer];
    strip[(at + 2) % 4] = outer[at] - out * stroke;
    shown = union(shown, shownOf(strip, clips));
  }
  return shown;
}

/**
 * What `clips` show of a custom mark's or segment's shape, drawn along
 * `outlines` (`Mark.outlines`). A segment's body and heads are polygons and
 * its dots disks, measured exactly. A custom mark's shape is measured by its
 * parts' boxes: each subpath's, its curves' control points' and its
 * stroke's, and a text's; so one whose box meets a clip counts though its
 * paint may not.
 */
export function shapeShown(
  shape: ShapesGeometry["shapes"][number],
  outlines: readonly number[][],
  segment: boolean,
  clips: Clips,
): Rect | undefined {
  const text = "text" in shape;
  const half = text || shape.stroke === undefined ? 0 : shape.strokeWidth / 2;
  const filled = text || shape.fill !== "none";
  let shown: Rect | undefined;
  for (const points of outlines) {
    if (segment && points.length <= 8) shown = union(shown, polygonShown(points, clips));
    else if (segment) {
      // A dot is two arcs from its leftmost point and back.
      const r = (edgesOf(points)[2] - points[0]!) / 2;
      shown = union(shown, diskShown(points[0]! + r, points[1]!, r, clips));
    } else {
      const box = partBox(points, half, filled);
      if (box) shown = union(shown, shownOf(box, clips));
    }
  }
  return shown;
}

/** SVG's miter limit: how many half widths past a corner a stroke's join may reach. */
const MITER_LIMIT = 4;

/**
 * The box of a subpath's fill and of its stroke, `half` wide either side:
 * of the points and control points holding it, and around them as far as
 * the stroke's joins could reach, however far they do. Undefined for one
 * that paints nothing, as a stroke of no length does, its ends butt.
 */
function partBox(points: readonly number[], half: number, filled: boolean): Edges | undefined {
  const box = edgesOf(points);
  if (half > 0 && (box[0] < box[2] || box[1] < box[3]))
    // A line from one point to another has no joins.
    return grown(box, points.length > 4 ? half * MITER_LIMIT : half);
  return filled ? box : undefined;
}
