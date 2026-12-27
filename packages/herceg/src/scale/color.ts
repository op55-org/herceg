// CSS colors as every chart reads them: whether one is opaque, clear, or
// light, and what text shows on it. Ramps of colors are in ramp.ts.

import { ChartError } from "../spec/errors.ts";

/** Colors written `#rgb` or `#rrggbb`, which every renderer reads as they are. */
export const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** A mark's options of its ramp, which `refuseRamp` refuses where no ramp colors. */
export interface RampOptions {
  readonly colors?: unknown;
  readonly colorDomain?: unknown;
  readonly colorMidpoint?: unknown;
  readonly colorType?: unknown;
}

/**
 * Refuses the ramp's options (`colors`, `colorDomain`, `colorMidpoint`,
 * `colorType`) on a `type` mark whose `color` reads no ramp, saying `why`,
 * at the first one given.
 */
export function refuseRamp(spec: RampOptions, type: string, why: string): void {
  for (const path of ["colors", "colorDomain", "colorMidpoint", "colorType"] as const)
    if (spec[path] !== undefined)
      throw new ChartError({
        code: "invalid-option",
        path,
        message: `${type} ${path}: ${why}; drop colors, colorDomain, colorMidpoint, and colorType`,
      });
}

/**
 * Whether a CSS color is certainly opaque: hex without alpha, `rgb()` or
 * `hsl()` without an alpha part, or a named color. Anything else may be
 * translucent.
 */
export function isOpaqueColor(color: string): boolean {
  const c = color.trim().toLowerCase();
  if (HEX.test(c)) return true;
  if (/^(rgb|hsl)\(/.test(c)) return !c.includes("/") && c.split(",").length < 4;
  return /^[a-z]+$/.test(c) && c !== "transparent" && c !== "currentcolor";
}

/** Whether a CSS paint is certainly clear: none, transparent, or a color of zero alpha. */
export function isClearColor(color: string): boolean {
  return /^\s*(none|transparent)\s*$/i.test(color) || colorChannels(color)?.[3] === 0;
}

/**
 * Whether a color is light: black text on it contrasts more than white
 * (WCAG relative luminance above 0.179). Reads hex, `rgb()`, and `hsl()`
 * colors; undefined for other syntaxes such as names, which would need the
 * full CSS color table.
 */
export function isLightColor(color: string): boolean | undefined {
  const rgba = colorChannels(color);
  return rgba && luminance(rgba) > 0.179;
}

/**
 * `fill` at `opacity` over the opaque `backdrop`, as one opaque color (what
 * text drawn on it is seen against); undefined where either is unreadable
 * or the backdrop is translucent.
 */
export function overColor(fill: string, opacity: number, backdrop: string): string | undefined {
  const mixed = mixedOver(fill, opacity, backdrop);
  return mixed && `rgb(${mixed.join(", ")})`;
}

/** The channels from 0 to 255 of `overColor`. */
function mixedOver(
  fill: string,
  opacity: number,
  backdrop: string,
): [number, number, number] | undefined {
  const top = colorChannels(fill);
  const bottom = colorChannels(backdrop);
  if (!top || !bottom || bottom[3] < 1) return undefined;
  const alpha = opacity * top[3];
  const channel = (i: number) => top[i]! * alpha + bottom[i]! * (1 - alpha);
  return [channel(0), channel(1), channel(2)];
}

/**
 * White or black text on `fill` painted at `opacity` (times the color's own
 * alpha) over `backdrop`: white where its WCAG contrast with the result is
 * at least 3:1 (as on the palettes' mid-tone blues, greens, and oranges),
 * else black; undefined when either color cannot be read or the backdrop
 * is translucent.
 */
export function contrastingText(
  fill: string,
  opacity: number,
  backdrop: string,
): "#000000" | "#ffffff" | undefined {
  const mixed = mixedOver(fill, opacity, backdrop);
  // White's contrast, 1.05 / (L + 0.05), reaches 3 at a luminance of 0.3.
  return mixed && (luminance(mixed) > 0.3 ? "#000000" : "#ffffff");
}

/** A CSS number, or a percentage of `scale`, clamped from 0 to `scale` as CSS does; NaN for other syntax. */
function amount(part: string, scale: number): number {
  const value = part.endsWith("%") ? (+part.slice(0, -1) * scale) / 100 : +part;
  return Math.min(scale, Math.max(0, value));
}

/**
 * Channels from 0 to 255 and alpha from 0 to 1 of a hex, `rgb()`, or
 * `hsl()` color, read as CSS does (hues in any unit, other values clamped
 * to their range); undefined for others (names, variables), which only the
 * page, or `cssColor` with its table of names, reads.
 */
export function colorChannels(color: string): [number, number, number, number] | undefined {
  const c = color.trim().toLowerCase();
  if (/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(c)) {
    // As one number: every label over a filled shape asks.
    const hex = c.length < 6 ? c.replace(/\w/g, "$&$&") : c;
    const rgb = Number.parseInt(hex.slice(1, 7), 16);
    const alpha = hex.length > 7 ? Number.parseInt(hex.slice(7), 16) / 255 : 1;
    return [rgb >> 16, (rgb >> 8) & 255, rgb & 255, alpha];
  }
  // A component left out (`none`) is painted as 0. Of numbers, only those
  // JavaScript reads and CSS does not (0xff, 0b1, 0o7) have a b, o, or x.
  const [, kind, list = ""] = /^(rgb|hsl)a?\(([^)box]*)\)$/.exec(c.replace(/\bnone\b/g, "0")) ?? [];
  const parts = list.match(/[^\s,/]+/g) ?? [];
  if (parts.length < 3 || parts.length > 4) return undefined;
  let channels: number[];
  if (kind === "hsl") {
    // Turned by 30 degrees at a time.
    const [, turned, unit] = /^(.*?)(deg|grad|rad|turn)?$/.exec(parts[0]!)!;
    const h = +turned! / ({ grad: 100 / 3, rad: Math.PI / 6, turn: 1 / 12 }[unit!] ?? 30);
    // Percentages, with or without the sign.
    const s = amount(parts[1]!, 100) / 100;
    const l = amount(parts[2]!, 100) / 100;
    // HSL to RGB, per CSS Color 4.
    channels = [0, 8, 4].map((n) => {
      const k = (n + (h % 12) + 12) % 12;
      return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    });
  } else channels = parts.slice(0, 3).map((part) => amount(part, 255));
  channels.push(amount(parts[3] ?? "1", 1));
  return channels.some(Number.isNaN) ? undefined : (channels as [number, number, number, number]);
}

/** WCAG relative luminance of an sRGB color with channels from 0 to 255. */
export function luminance([r, g, b]: readonly [number, number, number, number?]): number {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
