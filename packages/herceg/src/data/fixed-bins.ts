// Bins of a fixed width on edges `origin + i * step`, whatever values there
// are: the bin of a number wherever it is read (a source grouping records,
// a grid writing a group's condition), half-open, [edge(i), edge(i + 1)).
// Histograms' bins (bins.ts) choose their extent from the data and close
// the last; these never widen, move, or close.

import { decimals } from "./bins.ts";

/**
 * Bins `step` wide from `origin`: `edge(i)` is the `i`th edge (on a decimal
 * grid, an integer divided by a power of ten, as histograms' edges are, so
 * the edge at 0.3 is 0.3 exactly), and `index(value)` the bin holding a
 * finite value, `edge(i) <= value < edge(i + 1)`, found by division and
 * corrected against the edges themselves; NaN where its index is past safe
 * integers or its edges are not two distinct finite numbers.
 */
export interface FixedBins {
  edge(i: number): number;
  index(value: number): number;
}

export function fixedBins(step: number, origin = 0): FixedBins {
  const digits = Math.max(decimals(origin), decimals(step));
  const scale = 10 ** digits;
  const first = digits <= 15 ? Math.round(origin * scale) : Number.NaN;
  const unit = digits <= 15 ? Math.round(step * scale) : 0;
  const decimal = unit > 0 && Number.isSafeInteger(first);
  const edge = (i: number) => {
    const scaled = first + i * unit;
    const value = decimal && Number.isSafeInteger(scaled) ? scaled / scale : origin + i * step;
    // -0 is 0.
    return value === 0 ? 0 : value;
  };
  return {
    edge,
    index(value) {
      let i = Math.floor((value - origin) / step);
      if (!(Number.isSafeInteger(i) && Number.isSafeInteger(i + 1))) return Number.NaN;
      // Division rounds; the edges decide.
      for (let k = 0; k < 4 && edge(i) > value; k++) i--;
      for (let k = 0; k < 4 && edge(i + 1) <= value; k++) i++;
      const lo = edge(i);
      const hi = edge(i + 1);
      return Number.isFinite(lo) && Number.isFinite(hi) && lo <= value && value < hi
        ? i + 0
        : Number.NaN;
    },
  };
}
