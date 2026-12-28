// The pick index of a series of points: a grid over where a frame draws
// them, which later frames go on using while a table streams.

import { GridIndex, type GridQuery } from "../lod/grid-index.ts";
import type { Mapping } from "../lod/m4.ts";
import type { PointCloud, Rect } from "../scene/scene.ts";
import type { Frame } from "./mark.ts";
import { rowOf, type Series } from "./series.ts";

/** A series' points as a frame draws them. */
export interface PlacedPoints {
  readonly series: Series;
  readonly frame: Frame;
  /** Positions that may show in `box`, what the mark is cut to. */
  readonly range: readonly [number, number];
  readonly box: Rect;
  /** The pixel a row is drawn at, or undefined where it is not drawn or shows none of itself in `box`. */
  place(row: number, box: Rect): readonly [number, number] | undefined;
  /**
   * What the series' rows follow, where only a row's own values and the
   * axes decide whether and where it is drawn, which later frames need.
   */
  readonly stream: PointCloud["stream"];
  /** Names the sizes, colors, and opacities rows have, as they decide it too (`CloudLooks.key`). */
  readonly looks: string;
}

/** Rows come and gone that an index is searched beside, before it is built anew: at least this many. */
const APART = 1 << 12;

/** How many times nearer or farther apart axes may move places before the grid is built anew. */
const STRETCH = 2;

/**
 * Pixels the grid is searched past the limit where places moved: more than
 * the rounding of 32-bit floats, then and now, stretched so.
 */
const ROUNDING = 0.01;

const EVERYWHERE: Rect = { x: -1e300, y: -1e300, width: 2e300, height: 2e300 };

/**
 * Built for one frame. In a later one of the same rows, some gone from the
 * front and some come at the end, the grid still holds the old ones: an
 * axis that moved shifts and stretches where they were, so the pointer is
 * looked up where it was among them, and what is found is measured where
 * it is now. The rows come since are read one by one.
 */
export class PointIndex {
  readonly #grid: GridIndex;
  readonly #from: PlacedPoints["stream"];
  readonly #looks: string;
  readonly #length: number;
  readonly #axes: readonly [Mapping, Mapping];
  readonly #box: Rect;
  /** The positions the grid was built of. */
  readonly #range: readonly [number, number];
  /** Whether the grid holds every point drawn, in the box or not. */
  readonly #whole: boolean;

  constructor({ series, frame, range, box, place, stream, looks }: PlacedPoints) {
    const [start, end] = range;
    const coords = new Float32Array((end - start) * 2);
    const ids = new Uint32Array(end - start);
    let count = 0;
    let whole = end - start === series.length;
    for (let k = start; k < end; k++) {
      const row = rowOf(series, k);
      const at = place(row, box);
      if (!at) {
        whole &&= !place(row, EVERYWHERE);
        continue;
      }
      coords[count * 2] = at[0];
      coords[count * 2 + 1] = at[1];
      ids[count++] = k;
    }
    this.#grid = new GridIndex(coords, ids, count, box);
    this.#from = stream;
    this.#looks = looks;
    this.#length = series.length;
    this.#axes = axesOf(frame);
    this.#box = box;
    this.#range = range;
    this.#whole = whole;
  }

  /** Whether it finds the points of a later frame, reading few rows beside the grid. */
  serves(points: PlacedPoints): boolean {
    const { series, range, stream } = points;
    const from = this.#from;
    if (!stream || stream.key !== from?.key || stream.modified !== from.modified) return false;
    if (points.looks !== this.#looks) return false;
    const dropped = stream.offset - from.offset;
    const added = series.length + dropped - this.#length;
    if (dropped < 0 || added < 0) return false;
    if (dropped + added > Math.max(APART, this.#length >> 5)) return false;
    // Positions the grid left out that may show now (rows no longer in order, say).
    const [start, end] = this.#range;
    if (range[0] + dropped < start || Math.min(range[1] + dropped, this.#length) > end)
      return false;
    return this.#still(points) || (this.#whole && this.#moves(points).every((move) => move));
  }

  /**
   * Hands `query` the points within its limit of (px, py) in the frame of
   * `points`, which it `serves`: at the distances of a grid built for it.
   */
  visit(px: number, py: number, points: PlacedPoints, query: GridQuery): void {
    const { series, box, stream } = points;
    const [start, end] = points.range;
    const dropped = stream && this.#from ? stream.offset - this.#from.offset : 0;
    const take = (k: number) => {
      const at = k >= start && k < end && points.place(rowOf(series, k), box);
      if (!at) return;
      const dx = Math.fround(at[0]) - px;
      const dy = Math.fround(at[1]) - py;
      const squared = dx * dx + dy * dy;
      if (squared <= query.limit * query.limit) query.take(k, Math.sqrt(squared));
    };
    if (this.#still(points))
      this.#grid.visit(px, py, {
        get limit() {
          return query.limit;
        },
        take: (id, distance) => {
          const k = id - dropped;
          if (k >= start && k < end) query.take(k, distance);
        },
      });
    else {
      const [x, y] = this.#moves(points);
      this.#grid.visit(
        (px - x!.shift) / x!.scale,
        (py - y!.shift) / y!.scale,
        {
          get limit() {
            return query.limit + ROUNDING;
          },
          take: (id) => take(id - dropped),
        },
        Math.abs(x!.scale),
        Math.abs(y!.scale),
      );
    }
    for (let k = Math.max(start, this.#length - dropped); k < end; k++) take(k);
  }

  /** Whether the axes and the box are as the grid was built, so that its places are the frame's. */
  #still({ frame, box }: PlacedPoints): boolean {
    const was = this.#box;
    return (
      axesOf(frame).every((now, i) => same(this.#axes[i]!, now)) &&
      box.x === was.x &&
      box.y === was.y &&
      box.width === was.width &&
      box.height === was.height
    );
  }

  #moves({ frame }: PlacedPoints): (Move | undefined)[] {
    return axesOf(frame).map((now, i) => moveOf(this.#axes[i]!, now));
  }
}

const axesOf = (frame: Frame): [Mapping, Mapping] => [frame.x.mapping(), frame.y.mapping()];

/** Whether two mappings are one; an axis with no value to place has NaN for its origin. */
const same = (was: Mapping, now: Mapping): boolean =>
  was.factor === now.factor &&
  Object.is(was.origin, now.origin) &&
  Object.is(was.offset, now.offset) &&
  was.log === now.log &&
  was.breaks === now.breaks;

/** How an axis moved places: `scale` times each, and `shift` pixels on. */
interface Move {
  readonly scale: number;
  readonly shift: number;
}

/** How an axis moved places from `was` to `now`; undefined where not all alike, or by too much. */
function moveOf(was: Mapping, now: Mapping): Move | undefined {
  if (was.log !== now.log || was.breaks || now.breaks) return undefined;
  const scale = now.factor / was.factor;
  const shift = now.offset + (was.origin - now.origin) * now.factor - was.offset * scale;
  const stretch = Math.abs(scale);
  return stretch <= STRETCH && stretch >= 1 / STRETCH && Number.isFinite(shift)
    ? { scale, shift }
    : undefined;
}
