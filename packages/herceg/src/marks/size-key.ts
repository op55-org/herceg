import { symbolPath } from "../draw/symbols.ts";
import { fraction } from "../scale/color.ts";
import { linearTicks } from "../scale/ticks.ts";
import type { GlyphKey } from "./mark.ts";

type Range = readonly [number, number];

/** From zero, or the least value when some are negative, to the greatest. */
const sizedFrom = (extent: Range): Range => (extent[0] >= 0 ? [0, extent[1]] : extent);

/** The radius of values of a size field over `extent`: areas grow linearly within `range`; NaN for a missing value. */
export function radiusScale(extent: Range | undefined, [r0, r1]: Range): (value: number) => number {
  const [lo, hi] = extent ? sizedFrom(extent) : [0, 0];
  return (value) => {
    if (!Number.isFinite(value)) return Number.NaN;
    const t = Math.min(1, Math.max(0, fraction(value, lo, hi)));
    return Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * t);
  };
}

/**
 * A key of three sizes: the round values nearest a quarter, half, and all
 * of the way from the smallest size's value to the largest's; with `ends`,
 * the greatest value too where it is nearer than a round one.
 */
export function sizeKey(
  title: string,
  extent: Range,
  radius: (value: number) => number,
  write: (value: number) => string,
  ends: boolean,
): GlyphKey {
  const [lo, hi] = sizedFrom(extent);
  const ticks = linearTicks(extent[0], extent[1], 5).filter((v) => !(lo === 0 && v === 0));
  const last = ends ? extent[1] : (ticks.at(-1) ?? extent[1]);
  const nearest = (target: number) =>
    ticks.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a), last);
  const values = new Set([0.25, 0.5, 1].map((f) => nearest(lo + (hi - lo) * f)));
  return {
    title,
    channel: "size",
    entries: Array.from(values, (value) => {
      const r = radius(value);
      return { label: write(value), glyph: symbolPath("circle", 0, 0, r), r };
    }),
  };
}
