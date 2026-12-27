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
import { edgesOf } from "../marks/shapes.ts";
import type { Geometry, LineGeometry, PolygonGeometry, RasterGeometry } from "../scene/scene.ts";
import { type Box, grown, lineRunPieces, outline, type Piece, take } from "./item-targets.ts";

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

/** The points of a closed or open path as drawn, x and y in turn. */
type Ring = Float32Array;

/** A contour's region or line as drawn. */
export interface DrawnContour {
  readonly position: number;
  /** A line's points; a region's outer ring's, then its holes'. */
  readonly rings: readonly Ring[];
}

/**
 * Visits the regions or lines of `s` that `drawn` draws, those whose box
 * meets the view: a band's regions by position, each its outer ring with its own
 * holes (the rings it goes around directly, which the smallest outer ring
 * around them owns); a level's lines as traced. None where they paint
 * nothing.
 */
export function drawnContours(
  mark: ContourMark,
  s: Series,
  frame: Frame,
  drawn: LineGeometry | PolygonGeometry,
  visit: (contour: DrawnContour, index: number) => void,
): void {
  const traced = mark.contours.get(s.values);
  if (!traced) return;
  const [u0, u1, v0, v1] = mark.viewBox(traced, frame);
  // The rings geometry draws, in its order (contour.ts `inView`): those not
  // cancelled whose box meets the view, by set, then ring.
  const shown: { position: number; area: number }[] = [];
  traced.sets.forEach(({ boxes, areas }, set) => {
    const cancelled = traced.cancelled[set]!;
    for (let ring = 0; ring < boxes.length / 4; ring++)
      if (
        !cancelled[ring] &&
        boxes[ring * 4 + 2]! >= u0 &&
        boxes[ring * 4]! <= u1 &&
        boxes[ring * 4 + 3]! >= v0 &&
        boxes[ring * 4 + 1]! <= v1
      )
        shown.push({ position: traced.positions[set]![ring]!, area: Math.abs(areas[ring]!) });
  });
  if (drawn.kind === "line") {
    const { path, strokeWidth } = drawn as LineGeometry;
    if (!(strokeWidth > 0) || path.starts.length !== shown.length) return;
    shown.forEach(({ position }, run) => {
      const points = path.coords.subarray(path.starts[run]! * 2, path.runEnd(run) * 2);
      visit({ position, rings: [points] }, run);
    });
    return;
  }
  const { shapes, fillOpacity } = drawn as PolygonGeometry;
  const { coords, rings } = shapes[0]!;
  if (rings.length - 1 !== shown.length || !(fillOpacity > 0)) return;
  const points = shown.map((_, i) => coords.subarray(rings[i]! * 2, rings[i + 1]! * 2));
  const regions = shown
    .flatMap(({ position, area }, i) =>
      position < 0 ? [] : [{ position, area, rings: [points[i]!] }],
    )
    .sort((a, b) => a.position - b.position);
  shown.forEach(({ position }, i) => {
    if (position >= 0) return;
    const [x, y] = points[i]!;
    let owner: (typeof regions)[number] | undefined;
    for (const region of regions)
      if (region.area < (owner?.area ?? Infinity) && ringHolds(region.rings[0]!, x!, y!))
        owner = region;
    owner?.rings.push(points[i]!);
  });
  regions.forEach(visit);
}

/** Whether a ring holds a pixel. */
export function ringHolds(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let p = 0; p < ring.length; p += 2) {
    const q = (p + 2) % ring.length;
    const [ax, ay, bx, by] = [ring[p]!, ring[p + 1]!, ring[q]!, ring[q + 1]!];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

/**
 * A contour's regions, filled by the even-odd rule as drawn, with the
 * outline drawn along them; or its lines, each stroked as drawn.
 */
function contours(
  mark: ContourMark,
  s: Series,
  frame: Frame,
  geometry: readonly Geometry[],
  visit: (target: CellTarget) => void,
): void {
  const drawn = geometry.find((g) => g.key === s.key) as LineGeometry | PolygonGeometry | undefined;
  if (!drawn) return;
  const line = drawn.kind === "line";
  const { strokeWidth } = drawn;
  const stroke = polygonStroke(strokeWidth);
  drawnContours(mark, s, frame, drawn, ({ position, rings }, run) => {
    if (line) visit({ position, ...lineRunPieces(drawn as LineGeometry, run) });
    else
      visit({
        position,
        box: grown(edgesOf(rings[0]!), strokeWidth / 2),
        pieces: () => [
          {
            d: rings.map((ring) => ringPath(ring, 0, ring.length / 2)).join(""),
            stroke,
            evenodd: true,
          },
        ],
      });
  });
}
