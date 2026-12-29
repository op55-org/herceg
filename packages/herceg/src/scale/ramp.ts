// Continuous color: maps numbers onto a ramp of colors through a 255-entry
// lookup table, so coloring many cells costs one table read each. A
// diverging ramp maps a midpoint to its middle color, and each side of the
// midpoint onto its own half of the ramp. A log ramp places values by their
// base-10 logarithm and colors positive values only.

import type { ColorType } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { colorChannels } from "./color.ts";
import {
  type Channels,
  colorOf,
  RAMP_COLOR,
  RAMP_STOP,
  rampBytes,
  rampColors,
  stopChannels,
} from "./mix.ts";
import { shownExtent } from "./ticks.ts";

/** Odd, so one entry is the ramp's exact middle, and below 256, so an index fits a byte. */
const LUT_SIZE = 255;

/** A translucent ramp's legend draws it in this many parts between two stops. */
const LEGEND_PARTS = 8;

const VARIABLE = /\bvar\(/;

/**
 * Checks that every stop of a color ramp is a `RAMP_STOP`, the syntax both
 * the raster painter and the legend read the same way; with `given`, a
 * mark's option, which may hold CSS variables, checked once they are read
 * (`rampOf`).
 */
export function checkRamp(stops: readonly string[], what: string, given = false): void {
  if (stops.length < 2) throw new RangeError(`${what}: expected at least two colors`);
  const bad = stops.find((stop) => !RAMP_STOP.test(stop) && !(given && VARIABLE.test(stop)));
  if (bad !== undefined) {
    throw new TypeError(`${what}: expected ${RAMP_COLOR}; received ${JSON.stringify(bad)}`);
  }
}

/** The part of a mark's spec its ramp is made of. */
export interface RampSpec {
  readonly type: string;
  readonly colors?: string | readonly string[];
  readonly colorDomain?: readonly [number, number];
  readonly colorMidpoint?: number;
  readonly colorType?: ColorType;
}

/**
 * Checks a mark's ramp options: colors a ramp can read, a fixed domain of
 * two finite numbers, ascending, and a finite midpoint inside it; for a log
 * ramp, both above zero.
 */
export function checkRampOptions(spec: RampSpec): void {
  const {
    type: what,
    colors,
    colorDomain: domain,
    colorMidpoint: midpoint,
    colorType: type,
  } = spec;
  if (Array.isArray(colors)) checkRamp(colors, `${what} colors`, true);
  if (type !== undefined && type !== "linear" && type !== "log")
    throw new RangeError(
      `${what} colorType: expected "linear" or "log"; received ${JSON.stringify(type)}`,
    );
  if (
    domain &&
    !(Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[0] < domain[1])
  )
    throw new RangeError(
      `${what} colorDomain: expected two finite numbers, ascending; received [${domain}]`,
    );
  if (type === "log" && domain && !(domain[0] > 0))
    throw new RangeError(
      `${what} colorDomain: a log ramp colors values above zero; received [${domain}]; give a domain above zero, or colorType: "linear"`,
    );
  if (midpoint === undefined) return;
  if (!Number.isFinite(midpoint))
    throw new RangeError(`${what} colorMidpoint: expected a finite number; received ${midpoint}`);
  if (type === "log" && !(midpoint > 0))
    throw new RangeError(
      `${what} colorMidpoint: a log ramp's midpoint is above zero; received ${midpoint}; give one above zero, or colorType: "linear"`,
    );
  if (domain && !(midpoint >= domain[0] && midpoint <= domain[1]))
    throw new RangeError(`${what} colorMidpoint: ${midpoint} is outside colorDomain [${domain}]`);
}

/**
 * Refuses a log ramp (`type`) on a `what` mark coloring by `field`, a
 * field of times, which have no logarithm.
 */
export function checkColorField(
  type: ColorType | undefined,
  kind: string,
  field: string,
  what: string,
): void {
  if (type === "log" && kind === "time")
    throw new RangeError(
      `${what} colorType: "${field}" holds times, which a log ramp cannot place; color by a number field, or drop colorType`,
    );
}

/**
 * A ramp from a mark's colors, or `fallback`, its CSS variables read with
 * `paint` (`what` naming the option) and checked as they read. Scheme names
 * in specs are resolved by the spec loader, which keeps the scheme table
 * out of charts that do not load specs.
 */
function rampOf(
  colors: string | readonly string[] | undefined,
  fallback: readonly string[],
  paint: PaintReader,
  what: string,
): readonly string[] {
  if (typeof colors === "string") {
    throw new TypeError(
      `colors: scheme "${colors}" is unresolved; load the spec with loadSpec, or pass its colors (import { ${colors} } from "herceg")`,
    );
  }
  if (!colors?.some((stop) => VARIABLE.test(stop))) return colors ?? fallback;
  const read = colors.map((stop, i) => paint(stop, `${what}[${i}]`));
  checkRamp(read, what);
  return read;
}

/** The first translucent color of a ramp's `stops`; a CSS variable has yet to be read. */
export function translucentStop(stops: readonly string[]): string | undefined {
  return stops.find(
    (stop) => !VARIABLE.test(stop) && stopChannels([stop], colorChannels)[0]![3] < 1,
  );
}

/** A mark's ramp: its colors, or the theme's sequential ramp, diverging around a midpoint. */
export function markRamp(spec: RampSpec, theme: Theme, paint: PaintReader): readonly string[] {
  const own = spec.colorMidpoint === undefined ? "sequential" : "diverging";
  if (!spec.colors) checkRamp(theme[own], `theme.tokens.${own}`);
  return rampOf(spec.colors, theme[own], paint, `${spec.type} colors`);
}

/**
 * The color standing for a mark's ramp where one is shown for all of it (a
 * series' hover dots): the last of its most opaque colors, or the theme's
 * text where all are clear.
 */
export function rampInk(spec: RampSpec, theme: Theme, paint: PaintReader): string {
  const stops = markRamp(spec, theme, paint);
  let ink = theme.text;
  let most = 0;
  stopChannels(stops, colorChannels).forEach(([, , , alpha], i) => {
    if (alpha > 0 && alpha >= most) [ink, most] = [stops[i]!, alpha];
  });
  return ink;
}

/**
 * The scale of a mark's ramp over `domain`, `colorDomain` or its values'
 * extent (one color where they differ by rounding); none without one.
 */
export function rampScale(
  spec: RampSpec,
  domain: readonly [number, number] | undefined,
  theme: Theme,
  paint: PaintReader,
): SequentialScale | undefined {
  if (!domain) return undefined;
  const { colorDomain, colorMidpoint, colorType } = spec;
  // Values a rounding away from the midpoint take its color.
  const mid = colorMidpoint ?? domain[0];
  const fitted = shownExtent([Math.min(domain[0], mid), Math.max(domain[1], mid)], mid);
  const stops = markRamp(spec, theme, paint);
  return new SequentialScale(colorDomain ?? fitted, stops, colorMidpoint, colorType);
}

/**
 * The domain of a mark's ramp: `colorDomain`, else the ends its color
 * field's display sets, with `extent`'s for an end without one. A log ramp
 * spans values above zero, so a display's end at or below zero sets none.
 */
export function rampDomain(
  spec: RampSpec,
  shown: { readonly min: number | undefined; readonly max: number | undefined } | undefined,
  extent: () => readonly [number, number] | undefined,
): readonly [number, number] | undefined {
  if (spec.colorDomain) return spec.colorDomain;
  const end = (value: number | undefined) =>
    spec.colorType === "log" && !(value! > 0) ? undefined : value;
  let [lo, hi] = [end(shown?.min), end(shown?.max)];
  // The extent only where it sets an end: a change of one value under fixed ends reads no other.
  if (lo === undefined || hi === undefined) {
    const values = extent();
    [lo, hi] = [lo ?? values?.[0], hi ?? values?.[1]];
  }
  return lo === undefined || hi === undefined ? undefined : [lo, hi];
}

export class SequentialScale {
  readonly domain: readonly [number, number];
  readonly stops: readonly string[];
  /** The value at the ramp's middle color, for diverging ramps. */
  readonly midpoint: number | undefined;
  readonly type: ColorType;
  /** Whether every color of the ramp is opaque. */
  readonly opaque: boolean;
  readonly #channels: readonly Channels[];
  /** RGBA bytes, LUT_SIZE entries. */
  readonly #lut: Uint8ClampedArray;
  /** The domain's ends and the midpoint as placed: their logarithms on a log ramp. */
  readonly #lo: number;
  readonly #hi: number;
  readonly #mid: number;

  /**
   * A scale over `domain`, widened to include `midpoint` when the midpoint
   * lies outside it, so values on each side keep their half of the ramp. A
   * log scale's domain and midpoint are above zero (`checkRampOptions`),
   * and stops are colors a ramp takes (`checkRamp`).
   */
  constructor(
    domain: readonly [number, number],
    stops: readonly string[],
    midpoint?: number,
    type: ColorType = "linear",
  ) {
    this.domain =
      midpoint === undefined || (midpoint >= domain[0] && midpoint <= domain[1])
        ? domain
        : [Math.min(domain[0], midpoint), Math.max(domain[1], midpoint)];
    this.stops = stops;
    this.midpoint = midpoint;
    this.type = type;
    const place = type === "log" ? Math.log10 : (value: number) => value;
    const [lo, hi] = [place(this.domain[0]), place(this.domain[1])];
    this.#channels = stopChannels(stops, colorChannels);
    this.opaque = this.#channels.every((color) => color[3] === 1);
    this.#lut = rampBytes(this.#channels, LUT_SIZE);
    this.#lo = lo;
    this.#hi = hi;
    this.#mid = midpoint === undefined ? 0 : place(midpoint);
  }

  /** Lookup-table index for a value; -1 for missing values, and on a log scale, for those at or below zero. */
  index(value: number): number {
    if (!Number.isFinite(value)) return -1;
    if (this.type === "log" && !(value > 0)) return -1;
    const v = this.type === "log" ? Math.log10(value) : value;
    const last = LUT_SIZE - 1;
    let position: number;
    if (this.midpoint === undefined) {
      position = fraction(v, this.#lo, this.#hi) * last;
    } else {
      // Each side of the midpoint takes its half of the table; the midpoint
      // itself, the middle entry.
      const [lo, mid, hi] = [this.#lo, this.#mid, this.#hi];
      const t = v < mid ? fraction(v, lo, mid) - 1 : hi > mid ? fraction(v, mid, hi) : 0;
      position = ((1 + t) * last) / 2;
    }
    const i = Math.round(position);
    return i < 0 ? 0 : i > last ? last : i;
  }

  /**
   * The ramp's stops for a legend gradient that places the middle color at
   * the midpoint. With an even number of stops there is no middle stop, so
   * the ramp is given halfway between them too, evenly spaced, with the
   * middle color as the lookup table blends it. A gradient mixes
   * translucent colors through gray, so theirs is given at more places yet.
   */
  legendStops(): readonly string[] {
    const { stops } = this;
    if (this.opaque && (this.midpoint === undefined || stops.length % 2 === 1)) return stops;
    const parts = this.opaque ? 2 : LEGEND_PARTS;
    return rampColors(this.#channels, parts * (stops.length - 1) + 1);
  }

  /** The CSS color of each lookup-table entry, for drawing points of many colors. */
  colors(): string[] {
    return Array.from({ length: LUT_SIZE }, (_, i) => colorOf(this.#lut, i));
  }

  /** Writes the RGBA color of `value` into `out` at byte offset `at` (transparent when missing). */
  write(value: number, out: Uint8ClampedArray, at: number): void {
    const i = this.index(value);
    if (i < 0) {
      out[at + 3] = 0;
      return;
    }
    out[at] = this.#lut[i * 4]!;
    out[at + 1] = this.#lut[i * 4 + 1]!;
    out[at + 2] = this.#lut[i * 4 + 2]!;
    out[at + 3] = this.#lut[i * 4 + 3]!;
  }

  /** CSS color of `value`: the ramp's first for a value it does not color (see `index`). */
  color(value: number): string {
    return colorOf(this.#lut, Math.max(0, this.index(value)));
  }
}

/**
 * Where `value` lies from lo (0) to hi (1); 1 when they are equal, so a
 * domain of one value takes the high end. Spans too wide for a double are
 * measured in halves; dividing by the span, rather than multiplying by its
 * reciprocal, keeps tiny (subnormal) spans exact.
 */
export function fraction(value: number, lo: number, hi: number): number {
  if (!(hi > lo)) return 1;
  const span = hi - lo;
  return Number.isFinite(span) ? (value - lo) / span : (value / 2 - lo / 2) / (hi / 2 - lo / 2);
}
