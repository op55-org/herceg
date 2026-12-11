// The cells of marks the tooltip reads cell by cell (`tooltip: "cell"`), as
// native titles in static SVG target them (render/titles.ts): a heatmap's
// or a 2D histogram's cell rectangle, a hexagon, a contour band's region
// with its own holes, or a level's line, each where it is drawn. Cells
// do not overlap, so each mark's targets follow its last geometry. They
// are visited one at a time, their paths written only for those kept, so
// the title budget stops a large grid before it is built.

import { n, SvgPath } from "../draw/markup.ts";
import type { ContourMark } from "../marks/contour.ts";
import type { HeatmapMark } from "../marks/heatmap.ts";
import type { HexbinMark } from "../marks/hexbin.ts";
import type { Histogram2DMark } from "../marks/histogram2d.ts";
import type { Frame, Mark } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import type { Geometry, LineGeometry, PolygonGeometry, RasterGeometry } from "../scene/scene.ts";
import { type Box, lineRunPieces, outline, type Piece } from "./item-targets.ts";

/**
 * A cell's target: its position in its series, the box it covers, and
 * what takes the pointer, written when asked for.
 */
export interface CellTarget {
  readonly position: number;
  readonly box: Box;
  pieces(): readonly Piece[];
}

/**
 * Visits the cells `mark` draws of `s` on `frame`, its geometry in the
 * panel being `geometry`, in the order their targets are written.
 */
export function cellTargets(
  mark: Mark,
  s: Series,
  frame: Frame,
  geometry: readonly Geometry[],
  visit: (target: CellTarget) => void,
): void {
  const type = mark.spec.type;
  if (type === "heatmap")
    heatmapCells(mark as unknown as HeatmapMark, s, frame, thin(geometry), visit);
  else if (type === "histogram")
    binnedCells(mark as unknown as Histogram2DMark, s, frame, thin(geometry), visit);
  else if (type === "hexbin") hexagons(mark as unknown as HexbinMark, s, frame, geometry, visit);
  else if (type === "contour") contours(mark as unknown as ContourMark, s, frame, geometry, visit);
}

/**
 * Whether a raster's cells are written as they are, not to tenths of a
 * pixel, as SVG writes them where one is thinner than that (draw/raster.ts
 * `cellsMarkup`), which rounding would take away.
 */
function thin(geometry: readonly Geometry[]): boolean {
  const cells = (
    geometry.find((g) => g.kind === "raster") as RasterGeometry | undefined
  )?.cells?.();
  if (!cells) return false;
  const { count, boxes } = cells;
  for (let i = 0; i < count * 4; i += 4)
    if (boxes[i + 2]! - boxes[i]! < 0.1 || boxes[i + 3]! - boxes[i + 1]! < 0.1) return true;
  return false;
}

/** A rectangle between two x and two y pixels, in either order, its edges `exact` or to tenths. */
function cell(
  a: number,
  b: number,
  p: number,
  q: number,
  position: number,
  exact: boolean,
): CellTarget {
  const [x0, x1, y0, y1] = [Math.min(a, b), Math.max(a, b), Math.min(p, q), Math.max(p, q)];
  const w = exact ? String : n;
  return {
    position,
    box: [x0, y0, x1, y1],
    pieces: () => [{ d: `M${w(x0)} ${w(y0)}H${w(x1)}V${w(y1)}H${w(x0)}Z`, stroke: "" }],
  };
}

/** A heatmap's cells, each once (a cell of several rows at the position whose value it shows). */
function heatmapCells(
  heatmap: HeatmapMark,
  s: Series,
  frame: Frame,
  exact: boolean,
  visit: (target: CellTarget) => void,
): void {
  const across = heatmap.resolve(s, "x", frame.x);
  const down = heatmap.resolve(s, "y", frame.y);
  const cells = heatmap.cellsOf(s, across, down);
  cells.index.forEachCell((c, r, k) => {
    if (!heatmap.drawsCell(cells, k)) return;
    const [a, b] = heatmap.edges(across, frame.x, c);
    const [p, q] = heatmap.edges(down, frame.y, r);
    visit(cell(a, b, p, q, k, exact));
  });
}

/** A 2D histogram's cells: each between its bins' edges. */
function binnedCells(
  histogram: Histogram2DMark,
  s: Series,
  frame: Frame,
  exact: boolean,
  visit: (target: CellTarget) => void,
): void {
  const cells = histogram.cellsOf(s);
  if (!cells) return;
  const { xEdges, yEdges } = cells;
  cells.index.forEachCell((c, r, k) => {
    if (!histogram.drawsCell(s, k)) return;
    const [a, b] = [frame.x.map(xEdges[c]!), frame.x.map(xEdges[c + 1]!)];
    const [p, q] = [frame.y.map(yEdges[r]!), frame.y.map(yEdges[r + 1]!)];
    visit(cell(a, b, p, q, k, exact));
  });
}

/** What a polygon's outline takes the pointer with: its width, its joins round as drawn (draw/polygons.ts). */
const polygonStroke = (width: number) =>
  width > 0 ? `${outline(width)} stroke-linejoin="round"` : "";

/**
 * A hexagonal binning's hexagons as drawn, with the hairline around each,
 * in the order they paint (color by color: neighbors' hairlines overlap),
 * each found by its center; a hexagon once, under the share of it a
 * highlight draws over it.
 */
function hexagons(
  hexbin: HexbinMark,
  s: Series,
  frame: Frame,
  geometry: readonly Geometry[],
  visit: (target: CellTarget) => void,
): void {
  const seen = new Set<number>();
  for (const g of geometry) {
    if (g.kind !== "polygons") continue;
    const { shapes, strokeWidth } = g as PolygonGeometry;
    const stroke = polygonStroke(strokeWidth);
    for (const { coords, rings } of shapes)
      for (let r = 0; r + 1 < rings.length; r++) {
        const [start, end] = [rings[r]!, rings[r + 1]!];
        const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
        let [cx, cy] = [0, 0];
        for (let p = start; p < end; p++) {
          take(box, coords[p * 2]!, coords[p * 2 + 1]!);
          cx += coords[p * 2]!;
          cy += coords[p * 2 + 1]!;
        }
        const position = hexbin.binAt(s, cx / (end - start), cy / (end - start), frame);
        if (position < 0 || seen.has(position)) continue;
        seen.add(position);
        visit({
          position,
          box: grown(box, strokeWidth / 2),
          pieces: () => [{ d: ringPath(coords, start, end), stroke }],
        });
      }
  }
}

/** The closed path through points `start` to `end` of `coords`, as drawn. */
function ringPath(coords: ArrayLike<number>, start: number, end: number): string {
  const d = new SvgPath();
  for (let p = start; p < end; p++)
    if (p === start) d.moveTo(coords[p * 2]!, coords[p * 2 + 1]!);
    else d.lineTo(coords[p * 2]!, coords[p * 2 + 1]!);
  d.closePath();
  return d.d;
}

/**
 * A contour's regions or lines, as its geometry draws them: a band's
 * regions, each its outer ring with its own holes (the rings it goes
 * around directly, which the smallest outer ring around them owns),
 * filled by the even-odd rule as drawn, with the outline drawn along
 * them; a level's lines, each stroked as drawn.
 */
function contours(
  mark: ContourMark,
  s: Series,
  frame: Frame,
  geometry: readonly Geometry[],
  visit: (target: CellTarget) => void,
): void {
  const traced = mark.contours.get(s.values);
  const drawn = geometry.find((g) => g.key === s.key);
  if (!traced || !drawn) return;
  const [u0, u1, v0, v1] = mark.viewBox(traced, frame);
  // The rings geometry draws, in its order (contour.ts `inView`): those not
  // cancelled whose box meets the view, by set, then ring.
  const shown: { set: number; ring: number }[] = [];
  traced.sets.forEach(({ boxes }, set) => {
    const cancelled = traced.cancelled[set]!;
    for (let ring = 0; ring < boxes.length / 4; ring++)
      if (
        !cancelled[ring] &&
        boxes[ring * 4 + 2]! >= u0 &&
        boxes[ring * 4]! <= u1 &&
        boxes[ring * 4 + 3]! >= v0 &&
        boxes[ring * 4 + 1]! <= v1
      )
        shown.push({ set, ring });
  });
  const positionOf = ({ set, ring }: { set: number; ring: number }) =>
    traced.positions[set]![ring]!;
  if (drawn.kind === "line") {
    const line = drawn as LineGeometry;
    if (!(line.strokeWidth > 0) || line.path.starts.length !== shown.length) return;
    shown.forEach((ring, run) => {
      const position = positionOf(ring);
      if (position < 0) return;
      visit({ position, ...lineRunPieces(line, run) });
    });
    return;
  }
  const { coords, rings } = (drawn as PolygonGeometry).shapes[0]!;
  const { fillOpacity, strokeWidth } = drawn as PolygonGeometry;
  if (rings.length - 1 !== shown.length || !(fillOpacity > 0)) return;
  /** Whether ring `i` as drawn holds a pixel (even-odd). */
  const holds = (i: number, x: number, y: number) => {
    let inside = false;
    for (let p = rings[i]!, end = rings[i + 1]!; p < end; p++) {
      const q = p + 1 < end ? p + 1 : rings[i]!;
      const [ax, ay, bx, by] = [
        coords[p * 2]!,
        coords[p * 2 + 1]!,
        coords[q * 2]!,
        coords[q * 2 + 1]!,
      ];
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
    }
    return inside;
  };
  const areaOf = ({ set, ring }: { set: number; ring: number }) =>
    Math.abs(traced.sets[set]!.areas[ring]!);
  // Each region's drawn rings: its outer ring, then the holes it owns.
  const regions = new Map<number, number[]>();
  shown.forEach((ring, i) => {
    const position = positionOf(ring);
    if (position >= 0) regions.set(position, [i, ...(regions.get(position) ?? [])]);
  });
  shown.forEach((ring, i) => {
    if (positionOf(ring) >= 0) return;
    const [x, y] = [coords[rings[i]! * 2]!, coords[rings[i]! * 2 + 1]!];
    let owner = -1;
    let smallest = Infinity;
    for (const [position, [outer]] of regions) {
      const area = areaOf(shown[outer!]!);
      if (area < smallest && holds(outer!, x, y)) [owner, smallest] = [position, area];
    }
    if (owner >= 0) regions.get(owner)!.push(i);
  });
  const stroke = polygonStroke(strokeWidth);
  for (const [position, own] of [...regions].sort(([a], [b]) => a - b)) {
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let p = rings[own[0]!]!; p < rings[own[0]! + 1]!; p++)
      take(box, coords[p * 2]!, coords[p * 2 + 1]!);
    visit({
      position,
      box: grown(box, strokeWidth / 2),
      pieces: () => [
        {
          d: own.map((i) => ringPath(coords, rings[i]!, rings[i + 1]!)).join(""),
          stroke,
          evenodd: true,
        },
      ],
    });
  }
}

/** Widens `box` to hold (x, y). */
function take(box: Box, x: number, y: number): void {
  box[0] = Math.min(box[0], x);
  box[1] = Math.min(box[1], y);
  box[2] = Math.max(box[2], x);
  box[3] = Math.max(box[3], y);
}

const grown = ([x0, y0, x1, y1]: Box, by: number): Box => [x0 - by, y0 - by, x1 + by, y1 + by];
