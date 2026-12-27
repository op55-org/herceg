// The colors ramps are made of and the colors between them, for marks' ramps
// (ramp.ts) and channel scales. It imports nothing, and nothing every chart
// loads imports it: the feature compiler, which reads channel scales, shares
// no code with a chart that has none, and each file shared is a chunk more.
// So its callers pass what reads a color (`colorChannels`).

import type { colorChannels } from "./color.ts";

/** A color's channels from 0 to 255 and its alpha from 0 to 1. */
export type Channels = readonly [number, number, number, number];

/** A number as CSS writes one without a sign: 12, 0.5, .5, 1e-7. */
const N = String.raw`(?:\d*\.)?\d+(?:e[+-]?\d+)?`;
/**
 * A color ramps are mixed of: `transparent`, hex, or `rgb()` in either form,
 * its channels all numbers or all percentages. Every one is valid CSS that
 * `colorChannels` reads, and holds nothing markup would escape. Python's
 * `_colors.py` has the same.
 */
export const RAMP_STOP = /* @__PURE__ */ new RegExp(
  `^(?:transparent|#(?:[\\da-f]{3,4}|[\\da-f]{6}|[\\da-f]{8})|rgba?\\( *${N}(%?)(?:(?: *, *${N}\\1){2}(?: *, *${N}%?)?|(?: +${N}\\1){2}(?: */ *${N}%?)?) *\\))$`,
  "i",
);
/** What ramps take, in messages. */
export const RAMP_COLOR =
  'a hex color, an rgb() color such as "rgb(8 48 107 / 50%)", or "transparent"';

/** The channels of stops that are `RAMP_STOP`s, as `read` reads them. */
export function stopChannels(stops: readonly string[], read: typeof colorChannels): Channels[] {
  // The one it does not read is "transparent".
  return stops.map((stop) => read(stop) ?? [0, 0, 0, 0]);
}

/**
 * Writes the color a share `t` of the way from `a` to `b` into `out` at
 * byte `at`. Colors are mixed by their alpha (premultiplied), so one fades
 * from `transparent` in its own color rather than through gray.
 */
export function mixInto(
  out: Uint8ClampedArray,
  at: number,
  a: Channels,
  b: Channels,
  t: number,
): void {
  const alpha = a[3] + (b[3] - a[3]) * t;
  // The share of b's color: that of its alpha in the mix's. Where only a is clear, all of it.
  const share = a[3] === b[3] ? t : a[3] ? (t * b[3]) / (alpha || 1) : 1;
  for (let c = 0; c < 3; c++) out[at + c] = Math.round(a[c]! + (b[c]! - a[c]!) * share);
  out[at + 3] = alpha * 255;
}

/**
 * The ramp through `stops`, evenly spaced, at `steps` places: RGBA bytes.
 * One of no color at all (clear black) keeps a byte above zero, which
 * tells its cells from no cell.
 */
export function rampBytes(stops: readonly Channels[], steps: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(steps * 4);
  for (let i = 0; i < steps; i++) {
    const position = (i / (steps - 1)) * (stops.length - 1);
    const index = Math.min(stops.length - 2, Math.floor(position));
    const at = i * 4;
    mixInto(out, at, stops[index]!, stops[index + 1]!, position - index);
    if (!(out[at] || out[at + 1] || out[at + 3])) out[at + 2] ||= 1;
  }
  return out;
}

/** The CSS color of the RGBA bytes at place `i`: "#rrggbb", or `rgba()` where not opaque. */
export function colorOf(bytes: Uint8ClampedArray, i: number): string {
  const r = bytes[i * 4]!;
  const g = bytes[i * 4 + 1]!;
  const b = bytes[i * 4 + 2]!;
  const a = bytes[i * 4 + 3]!;
  // Three decimals tell all 256 alphas apart.
  if (a < 255) return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** The ramp of `rampBytes` as CSS colors. */
export function rampColors(stops: readonly Channels[], steps: number): string[] {
  const bytes = rampBytes(stops, steps);
  return Array.from({ length: steps }, (_, i) => colorOf(bytes, i));
}
