// Which street-map tiles a map panel shows, and where: XYZ arithmetic over
// the map's frame as drawn, a pure function of the chart's options, its
// size and view (in `MapBase`), and the screen's density. Nothing here
// loads an image; a mounted chart's tiles, or a host fetching the tiles a
// picture needs, take the plan.
//
// Tile level z cuts the Web Mercator world into 2^z columns, from the
// antimeridian eastwards, and 2^z rows, from the north (85.05°, where the
// plane's y is π) southwards. A map's plane x is the longitude in radians
// from its central meridian, so the world is 2πk CSS pixels wide.

import type { Rect } from "../scene/scene.ts";
import type { MountedUnderlay, UnderlayHost } from "../scene/underlay.ts";
import type { TileSource } from "./basemap.ts";

/** A map panel's street map as drawn: its source, and the plane as the panel shows it. */
export interface MapBase {
  readonly source: TileSource;
  /** The room left above the credit and the strip it takes. Without room for both, no tiles. */
  readonly credit?: { plot: Rect; strip: Rect; size: number } | undefined;
  /**
   * Makes the lazy underlay of a mounted chart, which loads tiles only
   * while its frames contain maps. Static output never calls it.
   */
  readonly underlay: (host: UnderlayHost) => MountedUnderlay;
  /** Plane units to CSS pixels: the plane's (X, Y) is drawn at (x0 + k X, y0 − k Y). */
  readonly k: number;
  readonly x0: number;
  readonly y0: number;
  /** The map's central meridian, in degrees east, from -180 to 180. */
  readonly center: number;
}

/** What a plan is made for besides the map: the screen, the theme, and a budget. */
export interface TileOptions {
  /** Device pixels per CSS pixel; 1 where unknown. */
  readonly pixelRatio?: number | undefined;
  /** Whether the chart's theme is dark, which draws the source's `darkTiles`. */
  readonly dark?: boolean | undefined;
  /**
   * The most tiles the plan places. A view needing more at its level, or
   * whose tiles there are below a device pixel, takes a lower one, down to
   * the source's `minZoom`; one needing more even there places none
   * (`limited`). @default 512
   */
  readonly limit?: number | undefined;
  /** The most distinct images. The two parts of a split column share one image. */
  readonly imageLimit?: number | undefined;
  /**
   * The level to place tiles of, within the source's, in place of the one
   * the view calls for (`tileLevel`); a view needing more than `limit`
   * tiles of it, or whose tiles are below a device pixel, places none.
   */
  readonly z?: number | undefined;
}

/** One tile of a plan: its numbers, its address, and where it is drawn. */
export interface PlacedTile {
  readonly z: number;
  /** The column, from 0 to 2^z − 1. */
  readonly x: number;
  /** The row, from 0 (the north) to 2^z − 1. */
  readonly y: number;
  /**
   * The column relative to the antimeridian. A different central meridian
   * may split one column between the two edges of the projected world.
   */
  readonly column: number;
  readonly url: string;
  /**
   * Its box in CSS pixels. Edges are on device pixels, and a tile's right
   * edge is its neighbor's left edge exactly, so tiles meet without seams.
   */
  readonly rect: Rect;
}

/** The tiles a map panel shows. */
export interface TilePlan {
  /** The level drawn. */
  readonly z: number;
  /** The template the tiles' addresses fill: the source's tiles, or its dark tiles. */
  readonly template: string;
  /** What `{r}` became: "@2x" on screens of 1.5 device pixels a CSS pixel or more. */
  readonly density: "" | "@2x";
  /** The side a tile is drawn at, in CSS pixels, before edges are put on device pixels. */
  readonly side: number;
  /** The two edges of the projected world. Clip a split column here. */
  readonly west: number;
  readonly east: number;
  /** Nearest the middle of the rectangles first. */
  readonly tiles: readonly PlacedTile[];
  /**
   * Whether the view needs more tiles than the limit even at the source's
   * lowest level, or is too far out or in for tiles at all: none are placed.
   */
  readonly limited: boolean;
}

/** The most tiles a plan places by default: a large screen's worth of 256-pixel tiles. */
export const TILE_LIMIT = 512;

/**
 * The level a map's tiles are drawn at: the one whose tiles, at the
 * screen's density (with `{r}`'s "@2x" images where the template takes
 * them), are nearest a device pixel a pixel, within the source's levels.
 */
export function tileLevel(base: MapBase, options: TileOptions = {}): number {
  const { source, k } = base;
  const ratio = ratioOf(options);
  const density = densityOf(options.dark ? source.darkTiles : source.tiles, ratio);
  const ideal =
    Math.log2((2 * Math.PI * k) / source.tileSize) + Math.log2(ratio / (density ? 2 : 1));
  return clampLevel(ideal, base);
}

/**
 * The tiles `base` shows in `rects` (a panel's plot, or the parts of it no
 * inset covers), at the level the frame's zoom and the screen's density
 * call for (`tileLevel`), or `options.z`: each tile once, nearest the
 * rectangles' middle first. The work is bounded by the limit, whatever
 * the view: counts are checked before any tile is listed.
 */
export function planTiles(
  base: MapBase,
  rects: readonly Rect[],
  options: TileOptions = {},
): TilePlan {
  const { source, k, x0, y0, center } = base;
  const ratio = ratioOf(options);
  const template = options.dark ? source.darkTiles : source.tiles;
  const density = densityOf(template, ratio);
  const limit = Math.max(0, Math.floor(options.limit ?? TILE_LIMIT));
  const chosen = options.z !== undefined;
  let z = chosen ? clampLevel(options.z!, base) : tileLevel(base, options);
  const world = 2 * Math.PI * k;
  const west = snapped(x0, -1, world / 2, ratio);
  const east = snapped(x0, 1, world / 2, ratio);
  const plan = (tiles: readonly PlacedTile[], limited: boolean): TilePlan => ({
    z,
    template,
    density,
    west,
    east,
    side: world / 2 ** z,
    tiles,
    limited,
  });
  // The world's top left corner, in CSS pixels.
  const left = x0 - k * (Math.PI + (center * Math.PI) / 180);
  const top = y0 - k * Math.PI;
  if (
    !(world > 0 && Number.isFinite(world + left + top)) ||
    Math.abs(left) * ratio * Number.EPSILON > 0.5
  )
    return plan([], true);
  // A level whose tiles in view are past the limit, or below a device
  // pixel, gives way to the next one down.
  const rangesFor = (z: number) =>
    rangesAt(z, world / 2 ** z, left, top, west, east, ratio, rects, limit, options.imageLimit);
  let ranges = rangesFor(z);
  while (!ranges && !chosen && z > source.minZoom) ranges = rangesFor(--z);
  if (!ranges) return plan([], true);
  const n = 2 ** z;
  const side = world / n;
  const edge = (origin: number, index: number) => snapped(origin, index, side, ratio);
  const { subdomains } = source;
  const seen = new Set<string>();
  const tiles: (PlacedTile & { order: number })[] = [];
  let [middleX, middleY] = [0, 0];
  for (const rect of rects) {
    middleX += (rect.x + rect.width / 2) / rects.length;
    middleY += (rect.y + rect.height / 2) / rects.length;
  }
  for (const [c0, c1, r0, r1] of ranges)
    for (let column = c0; column <= c1; column++)
      for (let y = r0; y <= r1; y++) {
        const key = `${column} ${y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const x = ((column % n) + n) % n;
        const sx = edge(left, column);
        const sy = edge(top, y);
        const rect = {
          x: sx,
          y: sy,
          width: edge(left, column + 1) - sx,
          height: edge(top, y + 1) - sy,
        };
        // A tile of a device pixel may round to none; its neighbors meet.
        if (!(rect.width > 0 && rect.height > 0)) continue;
        const dx = rect.x + rect.width / 2 - middleX;
        const dy = rect.y + rect.height / 2 - middleY;
        tiles.push({
          z,
          x,
          y,
          column,
          url: fill(template, z, x, y, subdomains[(x + y) % subdomains.length] ?? "", density),
          rect,
          order: dx * dx + dy * dy,
        });
      }
  tiles.sort((a, b) => a.order - b.order);
  return plan(
    tiles.map(({ order: _, ...tile }) => tile),
    false,
  );
}

/** Device pixels per CSS pixel, as options give them: 1 where unknown. */
function ratioOf({ pixelRatio }: TileOptions): number {
  return pixelRatio !== undefined && pixelRatio > 0 && Number.isFinite(pixelRatio) ? pixelRatio : 1;
}

/** What `{r}` becomes in `template` on a screen of `ratio`. */
function densityOf(template: string, ratio: number): "" | "@2x" {
  return template.includes("{r}") && ratio >= 1.5 ? "@2x" : "";
}

/** A level rounded, within the source's levels (its lowest for no level at all). */
function clampLevel(level: number, { source }: MapBase): number {
  const z = Math.round(level);
  return Number.isNaN(z) ? source.minZoom : Math.min(source.maxZoom, Math.max(source.minZoom, z));
}

/**
 * Where edge `index` of tiles `side` pixels a side, from `origin`, is
 * drawn: on device pixels, each the same way, so that neighbors share
 * their edges exactly at any scale.
 */
function snapped(origin: number, index: number, side: number, ratio: number): number {
  return Math.round((origin + index * side) * ratio) / ratio;
}

/** Per rectangle, the columns and rows it shows (first and last, inclusive). */
type Ranges = (readonly [number, number, number, number])[];

/**
 * The columns and rows of level `z`'s tiles (`side` pixels a side, the
 * world from `left`, `top`) that cover each of `rects` as drawn, their
 * edges on device pixels: rows and columns within a single world.
 * Undefined where they come to more than `limit` tiles, where a tile is
 * below a device pixel, or to indexes past those doubles count exactly.
 */
function rangesAt(
  z: number,
  side: number,
  left: number,
  top: number,
  west: number,
  east: number,
  ratio: number,
  rects: readonly Rect[],
  limit: number,
  imageLimit: number | undefined,
): Ranges | undefined {
  if (!(side * ratio >= 1)) return undefined;
  const n = 2 ** z;
  const ranges: Ranges = [];
  let count = 0;
  for (const { x, y, width, height } of rects) {
    if (!(width > 0 && height > 0)) continue;
    // The projection cuts at ±180° from its central meridian. Beyond
    // either edge, as beyond the Mercator latitudes, show the background.
    const from = Math.max(west, x);
    const to = Math.min(east, x + width);
    if (from >= to) continue;
    const columns = covering(from, to, left, side, ratio);
    const rows = covering(y, y + height, top, side, ratio);
    if (!(columns && rows)) return undefined;
    const [c0, c1] = columns;
    const [r0, r1] = rows;
    // Above or below the world, the plot's own background shows.
    const [top0, bottom] = [Math.max(0, r0), Math.min(n - 1, r1)];
    if (bottom < top0 || c1 < c0) continue;
    // An edge is `origin + index × side`, rounded twice: where those terms
    // are too large for doubles to put it within a quarter of a device
    // pixel (a view panned past the numbers a map's plane draws with),
    // tiles would stray from the marks, and none are placed.
    const reach = Math.max(
      Math.abs(left) + (Math.max(Math.abs(c0), Math.abs(c1)) + 1) * side,
      Math.abs(top) + (bottom + 1) * side,
    );
    if ((reach * Number.EPSILON * ratio) / 2 > 1 / 4) return undefined;
    count += (c1 - c0 + 1) * (bottom - top0 + 1);
    ranges.push([c0, c1, top0, bottom]);
  }
  // Rectangles may share tiles: what counts is how many are placed.
  if (count > limit && cellsOf(ranges) > limit) return undefined;
  // Count a tile split between the two edges only once for the image
  // budget, even if several rectangles show one part of it.
  if (imageLimit !== undefined) {
    const wrapped: Ranges = [];
    for (const [c0, c1, r0, r1] of ranges) {
      const width = Math.min(n, c1 - c0 + 1);
      const x = ((c0 % n) + n) % n;
      if (width === n) wrapped.push([0, n - 1, r0, r1]);
      else {
        wrapped.push([x, Math.min(n - 1, x + width - 1), r0, r1]);
        if (x + width > n) wrapped.push([0, x + width - n - 1, r0, r1]);
      }
    }
    if (cellsOf(wrapped) > imageLimit) return undefined;
  }
  return ranges;
}

/**
 * The first and last tiles whose drawn extent, edges on device pixels,
 * meets [`from`, `to`): one step from the unsnapped ones at most, since a
 * tile is a device pixel or more and snapping moves an edge half of one.
 * Undefined where they do not reach both ends (edges doubles cannot
 * place), or past the indexes doubles count exactly.
 */
function covering(
  from: number,
  to: number,
  origin: number,
  side: number,
  ratio: number,
): [number, number] | undefined {
  const at = (index: number) => snapped(origin, index, side, ratio);
  let first = Math.floor((from - origin) / side);
  if (at(first) > from) first--;
  else if (at(first + 1) <= from) first++;
  let last = Math.ceil((to - origin) / side) - 1;
  if (at(last + 1) < to) last++;
  else if (at(last) >= to) last--;
  if (!(Number.isSafeInteger(first) && Number.isSafeInteger(last))) return undefined;
  return at(first) <= from && at(last + 1) >= to ? [first, last] : undefined;
}

/**
 * How many tiles `ranges` place, each once: their union, over the grid
 * their edges cut. Rectangles are few (a plot, or its parts beside insets).
 */
function cellsOf(ranges: Ranges): number {
  const cuts = (ends: number[]) => [...new Set(ends)].sort((a, b) => a - b);
  const xs = cuts(ranges.flatMap(([c0, c1]) => [c0, c1 + 1]));
  const ys = cuts(ranges.flatMap(([, , r0, r1]) => [r0, r1 + 1]));
  let cells = 0;
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      const [x, y] = [xs[i]!, ys[j]!];
      if (ranges.some(([c0, c1, r0, r1]) => c0 <= x && x <= c1 && r0 <= y && y <= r1))
        cells += (xs[i + 1]! - x) * (ys[j + 1]! - y);
    }
  return cells;
}

/**
 * `template` with a tile's numbers, a subdomain, and `{r}`'s density
 * suffix ("" or "@2x") in place of its placeholders, every occurrence.
 */
export function fill(
  template: string,
  z: number,
  x: number,
  y: number,
  subdomain: string,
  density: "" | "@2x",
): string {
  return template.replace(/\{([zxysr])\}/g, (_, name: string) =>
    name === "z"
      ? String(z)
      : name === "x"
        ? String(x)
        : name === "y"
          ? String(y)
          : name === "s"
            ? subdomain
            : density,
  );
}
