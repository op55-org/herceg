// Slots: the room each position of a mark gets on a number or time axis,
// from the smallest gap between its distinct positions, so marks drawn that
// wide (bars, candlesticks) never overlap their neighbors.

import { lowerBound, upperBound } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import { type Breaks, mapValue } from "../lod/m4.ts";
import type { PositionScale } from "../scale/scale.ts";
import { type MarkRows, MarkRowsCache } from "./rows.ts";

/** Share of a slot a mark fills, and the widest it gets in pixels. */
export const FILL = 0.8;
export const MAX_WIDTH = 64;

interface Positions {
  /** Finite values, ascending; neighbors may be equal. Of a sorted column, a view into it. */
  readonly values: NumericArray;
  /** Smallest gap between values that differ, linear and in log10 units, once asked for. */
  gap?: number;
  logGap?: number;
}

export class Slots {
  readonly #rows: () => MarkRows;
  readonly #field: string;
  readonly #positions = new MarkRowsCache<Positions>();
  /** The smallest gap in time shown, per revision of the mark's rows and breaks. */
  readonly #shownGap = new MarkRowsCache<{ breaks: Breaks; gap: number }>();
  /** The last pixel gap measured, of the positions on the scale (scales do not change). */
  #pixelGap: { values: NumericArray; scale: PositionScale; gap: number } | undefined;

  constructor(rows: () => MarkRows, field: string) {
    this.#rows = rows;
    this.#field = field;
  }

  /** The field's positions at the mark's rows, per their revision. */
  positions(): Positions {
    const rows = this.#rows();
    return this.#positions.get(rows, () => {
      const { table, positions } = rows;
      const field = this.#field as never;
      const x = table.numbers(field);
      let values = x;
      if (positions || !table.isSorted(field)) {
        values = new Float64Array(positions ?? x);
        if (positions) for (let i = 0; i < values.length; i++) values[i] = x[positions[i]!]!;
        values.sort();
      }
      // Sorted, what is not finite is at the ends.
      let from = 0;
      let to = values.length;
      while (from < to && !Number.isFinite(values[from]!)) from++;
      while (to > from && !Number.isFinite(values[to - 1]!)) to--;
      return { values: values.subarray(from, to) };
    });
  }

  /**
   * `extent` widened by half a slot at each end, measured on the axis' own
   * scale so log axes keep positive bounds; with `breaks`, in time shown,
   * so the room is not lost inside a break before the first position.
   */
  pad(extent: readonly [number, number], log: boolean, breaks?: Breaks): readonly [number, number] {
    if (breaks) {
      const lo = breaks.collapse(extent[0]);
      const hi = breaks.collapse(extent[1]);
      const half = (this.#gapShown(breaks) || hi - lo || 1) / 2;
      return [breaks.expand(lo - half), breaks.expand(hi + half)];
    }
    const positions = this.positions();
    const unit = log ? "logGap" : "gap";
    positions[unit] ??= minGap(positions.values, log);
    const [lo, hi] = log ? [Math.log10(extent[0]), Math.log10(extent[1])] : extent;
    const half = (positions[unit] || hi - lo || 1) / 2;
    const [start, end] = log ? [10 ** (lo - half), 10 ** (hi + half)] : [lo - half, hi + half];
    // Padding that overflows or underflows keeps the data's own end.
    const usable = (value: number) => Number.isFinite(value) && (!log || value > 0);
    return [usable(start) ? start : extent[0], usable(end) ? end : extent[1]];
  }

  /** Smallest gap between neighboring positions that `breaks` do not hide, in time shown. */
  #gapShown(breaks: Breaks): number {
    const cached = this.#shownGap.get(this.#rows(), () => ({ breaks, gap: Number.NaN }));
    if (cached.breaks !== breaks || Number.isNaN(cached.gap)) {
      let best = Infinity;
      let previous = Number.NaN;
      for (const value of this.positions().values) {
        if (breaks.hides(value)) continue;
        const position = breaks.collapse(value);
        if (position === previous) continue;
        if (position - previous < best) best = position - previous;
        previous = position;
      }
      cached.breaks = breaks;
      cached.gap = Number.isFinite(best) ? best : 0;
    }
    return cached.gap;
  }

  /**
   * Smallest pixel distance between neighboring positions in view (and
   * shown), measured once per scale: drawing and every pointer move over
   * a scene read it alike.
   */
  pixelGap(scale: PositionScale): number {
    const positions = this.positions().values;
    const kept = this.#pixelGap;
    if (kept?.scale === scale && kept.values === positions) return kept.gap;
    const lo = Math.min(scale.domain[0], scale.domain[1]);
    const hi = Math.max(scale.domain[0], scale.domain[1]);
    // One neighbor past each edge, so zooming onto one position keeps its width.
    const start = Math.max(0, lowerBound(positions, lo) - 1);
    const end = Math.min(positions.length, upperBound(positions, hi) + 1);
    const breaks = scale.breaks;
    const mapping = scale.mapping();
    // Read with a linear scale's coefficients, a million positions take a few milliseconds.
    const linear = !breaks && !mapping.log;
    let best = Infinity;
    let last = Number.NaN;
    let previous = Number.NaN;
    for (let i = start; i < end; i++) {
      const value = positions[i]!;
      // Positions inside breaks are not drawn, and share their seam.
      if (value === last || breaks?.hides(value)) continue;
      last = value;
      const pixel = linear ? mapValue(mapping, value) : scale.map(value);
      if (!Number.isFinite(pixel)) continue;
      const between = Math.abs(pixel - previous);
      if (between < best) best = between;
      previous = pixel;
    }
    const gap = best > 0 && Number.isFinite(best) ? best : MAX_WIDTH / FILL;
    this.#pixelGap = { values: positions, scale, gap };
    return gap;
  }

  /** Pixel width of a slot's mark: its share of the smallest gap, up to the maximum. */
  width(scale: PositionScale): number {
    return Math.min(MAX_WIDTH, this.pixelGap(scale) * FILL);
  }
}

/** Smallest gap between neighboring positions that differ, in log10 units on log axes (0 too small to tell). */
function minGap(positions: NumericArray, log: boolean): number {
  let best = Infinity;
  let last = Number.NaN;
  let previous = Number.NaN;
  for (let i = 0; i < positions.length; i++) {
    const position = positions[i]!;
    if (position === last || (log && !(position > 0))) continue;
    last = position;
    const value = log ? Math.log10(position) : position;
    const gap = value - previous;
    if (gap < best) best = gap;
    previous = value;
  }
  return Number.isFinite(best) ? best : 0;
}
