// Finding what the pointer is on in a 3D chart a GPU painter drew, from the
// layers' data rather than from faces: the pointer's ray through the box and
// a surface's grid of cells.

import { bisect } from "../data/bisect.ts";

/**
 * The part of the ray `origin` + t * `direction` inside the box (each
 * normalized coordinate from -1 to 1), as [t0, t1]; undefined when it misses.
 */
export function rayInBox(
  origin: readonly number[],
  direction: readonly number[],
): [number, number] | undefined {
  let t0 = Number.NEGATIVE_INFINITY;
  let t1 = Number.POSITIVE_INFINITY;
  for (let k = 0; k < 3; k++) {
    const o = origin[k]!;
    const d = direction[k]!;
    if (d === 0) {
      if (Math.abs(o) > 1) return undefined;
      continue;
    }
    const a = (-1 - o) / d;
    const b = (1 - o) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1 ? [t0, t1] : undefined;
}

/**
 * The cells of a grid (columns between positions `u`, rows between `v`,
 * each monotone where finite) the ray crosses from t0 to t1, nearest first:
 * `visit(i, j)` is called for each until it returns true.
 */
export function walkGrid(
  u: Float64Array,
  v: Float64Array,
  origin: readonly number[],
  direction: readonly number[],
  t0: number,
  t1: number,
  visit: (i: number, j: number) => boolean,
): void {
  // Where the ray crosses a column's or a row's line, between t0 and t1.
  const crossings = [t0, t1];
  for (const [positions, k] of [
    [u, 0],
    [v, 1],
  ] as const) {
    const o = origin[k]!;
    const d = direction[k]!;
    if (d === 0) continue;
    for (let i = 0; i < positions.length; i++) {
      const t = (positions[i]! - o) / d;
      if (t > t0 && t < t1) crossings.push(t);
    }
  }
  crossings.sort((a, b) => a - b);
  for (let c = 0; c + 1 < crossings.length; c++) {
    const a = crossings[c]!;
    const b = crossings[c + 1]!;
    if (!(b > a)) continue;
    const t = (a + b) / 2;
    const i = cellAt(u, origin[0]! + t * direction[0]!);
    const j = cellAt(v, origin[1]! + t * direction[1]!);
    if (i >= 0 && j >= 0 && visit(i, j)) return;
  }
}

/** Whether the finite positions are strictly monotone, so cells between neighbors never overlap. */
export function monotone(positions: Float64Array): boolean {
  let sign = 0;
  let last = Number.NaN;
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i]!;
    if (!Number.isFinite(p)) {
      // Positions without a place (nonpositive values on log axes) come first.
      if (!Number.isNaN(last)) return false;
      continue;
    }
    if (!Number.isNaN(last)) {
      const step = Math.sign(p - last);
      if (step === 0 || (sign !== 0 && step !== sign)) return false;
      sign = step;
    }
    last = p;
  }
  return true;
}

/** The cell between finite positions `p[i]` and `p[i + 1]` holding `x`, or -1. */
function cellAt(p: Float64Array, x: number): number {
  let first = 0;
  const last = p.length - 1;
  while (first <= last && !Number.isFinite(p[first]!)) first++;
  if (last - first < 1 || !Number.isFinite(x)) return -1;
  const ascending = p[last]! >= p[first]!;
  const at = (i: number) => (ascending ? p[i]! : -p[i]!);
  const value = ascending ? x : -x;
  if (!(value >= at(first) && value <= at(last))) return -1;
  return first + bisect(last - first, (k) => at(first + k) <= value) - 1;
}
