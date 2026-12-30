// Bars of several rows at one place, drawn over each other: how many, for
// the chart's report (model/omissions.ts, "overlapping"). Read once a change
// of the rows, with the facts of the description, never each frame.

import type { Frame } from "./mark.ts";
import type { Series } from "./series.ts";

/**
 * How many rows of `s`, bars standing `along` an axis (`banded`: in bands),
 * stand where another does on the same side of zero, and the first that does
 * (-1 for none).
 */
export function overlapping(
  s: Series,
  along: "x" | "y",
  banded: boolean,
  { x, y }: Frame,
): { count: number; first: number } {
  const positions = s[along];
  const [place, length] = along === "x" ? [x, y] : [y, x];
  const sorted = along === "x" ? s.sorted : s.ySorted;
  const rowAt = (k: number) => (s.rows === undefined ? k : s.rows[k]!);
  /** Which side of zero a row is drawn on, as a bit; 0 for one not drawn. */
  const sideOf = (row: number) => {
    const at = positions[row]!;
    const v = s.values[row]!;
    if (!Number.isFinite(at) || !Number.isFinite(v) || (length.type === "log" && v < 0)) return 0;
    if (banded ? at < 0 : place.breaks?.hides(at) || (place.type === "log" && at <= 0)) return 0;
    return v > 0 ? 1 : v < 0 ? 2 : 0;
  };
  let [count, first] = [0, -1];
  if (sorted || banded) {
    // The sides taken: by band, or at the last position.
    const taken: number[] = [];
    let last = Number.NaN;
    for (let k = 0; k < s.length; k++) {
      const row = rowAt(k);
      const side = sideOf(row);
      if (side === 0) continue;
      const at = positions[row]!;
      const slot = banded ? at : 0;
      if (!banded && at !== last) taken[0] = 0;
      last = at;
      const sides = taken[slot] ?? 0;
      if (sides & side) {
        count++;
        if (first < 0) first = row;
      } else taken[slot] = sides | side;
    }
    return { count, first };
  }
  // Positions in no order: sorted, those of one place are neighbors.
  for (const side of [1, 2]) {
    const found = new Float64Array(s.length);
    let n = 0;
    for (let k = 0; k < s.length; k++)
      if (sideOf(rowAt(k)) === side) found[n++] = positions[rowAt(k)]!;
    const ordered = found.subarray(0, n).sort();
    for (let i = 1; i < n; i++) {
      if (ordered[i] !== ordered[i - 1]) continue;
      count++;
      for (let k = 0; first < 0; k++) if (positions[rowAt(k)] === ordered[i]) first = rowAt(k);
    }
  }
  return { count, first };
}
