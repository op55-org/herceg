// Points moving to changed values (value-transition.ts): matched by row
// identity or explicit key values, their centers moving with the scales,
// their encoded size, color, and opacity changing with them, and points that come or go
// growing from or shrinking to nothing. A key missing or shared by points
// of the series at either end matches nothing: those points show at once,
// on the frame's scales.

import type { PointGeometry, PointItems } from "../scene/scene.ts";
import {
  AT_ONCE,
  type Axis,
  after,
  before,
  blendPoints,
  COMES,
  type Moving,
  matchNames,
  type ScaleMotion,
} from "./value-motion.ts";

/** One series' points as drawn, owned: centers, rows, and what they encode. */
export interface ShownPoints {
  kind: "points";
  count: number;
  /** x, y per point. */
  coords: Float32Array;
  /** Row identities or explicit key values, in drawing order. */
  ids: PointItems["ids"];
  key: PointItems["key"];
  table: object;
  generation: number;
  radius: number;
  radii: Float32Array | undefined;
  /** Indexes into `palette`: bytes, or floats for more colors than bytes hold. */
  tones: Uint8ClampedArray | Float32Array | undefined;
  palette: readonly string[] | undefined;
  /** Tones are a category field's colors, which change at once, not along a ramp. */
  categorical: boolean;
  opacities: Float32Array | undefined;
  symbols: Uint8ClampedArray | undefined;
}

/** A copy of a series' points with animation identity (not clouds or sampled points). */
export function copyPoints(mark: PointGeometry): ShownPoints | undefined {
  return pointsOf(mark, true);
}

/** A series' points, copied (`own`) or read in place for as long as the scene holds them. */
function pointsOf(mark: PointGeometry, own: boolean): ShownPoints | undefined {
  const { items, count } = mark;
  if (!items || mark.cloud) return undefined;
  const take = <T extends Float32Array | Float64Array | Uint8ClampedArray>(
    values: T | undefined,
    length = count,
  ): T | undefined => values && ((own ? values.slice(0, length) : values.subarray(0, length)) as T);
  return {
    kind: "points",
    count,
    coords: take(mark.coords, count * 2)!,
    ids: items.ids instanceof Float64Array ? take(items.ids)! : items.ids.slice(0, count),
    key: items.key,
    table: items.table,
    generation: items.generation,
    radius: mark.radius,
    radii: take(mark.radii),
    tones: take(mark.colors?.index),
    palette: mark.colors?.palette,
    categorical: mark.colors?.categorical === true,
    opacities: take(mark.opacities),
    symbols: take(mark.symbols),
  };
}

/**
 * One series' points moving: those of the new scene in its order, then those
 * that went.
 */
export interface MovingPoints extends Moving {
  readonly kind: "points";
  mark: PointGeometry;
  count: number;
}

/**
 * How `shown` moves to `mark`, its series in the new scene, at `index`
 * among its panel's geometry, along scales moving as `x` and `y` (the y
 * scale `side`) do; undefined when its points cannot be matched to
 * their identity (a different key, an unkeyed reset, a cloud, sampled points) or
 * show them otherwise (other encodings or shapes). Points of rows that came
 * grow from nothing, and of rows that went shrink to nothing, where those
 * rows' values are, as they move with the scales.
 */
export function movePoints(
  index: number,
  shown: ShownPoints,
  mark: PointGeometry,
  side: Axis,
  x: ScaleMotion,
  y: ScaleMotion,
  budget: number,
): MovingPoints | undefined {
  const next = pointsOf(mark, false);
  if (
    !next ||
    !sameIdentity(shown, next) ||
    !next.tones !== !shown.tones ||
    next.categorical !== shown.categorical ||
    !next.opacities !== !shown.opacities ||
    !next.symbols !== !shown.symbols ||
    !samePalette(next.palette, shown.palette)
  )
    return undefined;
  // Keys missing or shared at either end match nothing, and their points show at once.
  const { source, exits } = matchNames(shown.ids, next.ids);
  const count = next.count + exits.length;
  if (count > budget) return undefined;
  // Each point's center before and after (x, y).
  const from = new Float32Array(count * 2);
  const to = new Float32Array(count * 2);
  // Its radius, color, and opacity before and after, side by side, where
  // they change. Points that come or go change size, whether or not their
  // sizes are encoded, as do those of a frame where points came or went.
  const turnover = exits.length > 0 || source.includes(COMES);
  const radii = next.radii || shown.radii || turnover ? new Float32Array(count * 2) : undefined;
  const tones = next.tones && new Float32Array(count * 2);
  const opacities = next.opacities && new Float32Array(count * 2);
  const symbols = next.symbols && new Uint8ClampedArray(count);
  // Each point's key in frames, so that a later change moves from them.
  const ids =
    next.ids instanceof Float64Array
      ? new Float64Array(count)
      : new Array<string | undefined>(count);
  const radiusOf = (points: ShownPoints, i: number) => points.radii?.[i] ?? points.radius;
  for (let j = 0; j < next.count; j++) {
    const i = source[j]!;
    const px = next.coords[j * 2]!;
    const py = next.coords[j * 2 + 1]!;
    to[j * 2] = px;
    to[j * 2 + 1] = py;
    ids[j] = next.ids[j] as never;
    if (radii) radii[j * 2 + 1] = radiusOf(next, j);
    if (tones) tones[j * 2 + 1] = next.tones![j]!;
    if (opacities) opacities[j * 2 + 1] = next.opacities![j]!;
    if (symbols) symbols[j] = next.symbols![j]!;
    if (i < 0) {
      // Where its values were on the scales before: from nothing, or at once as it is.
      from[j * 2] = before(x, px);
      from[j * 2 + 1] = before(y, py);
      if (radii && i === AT_ONCE) radii[j * 2] = radii[j * 2 + 1]!;
      if (tones) tones[j * 2] = next.tones![j]!;
      if (opacities) opacities[j * 2] = next.opacities![j]!;
      continue;
    }
    // A row whose point changed shape or category color is drawn otherwise: it does not move.
    if (symbols && shown.symbols![i] !== symbols[j]) return undefined;
    if (next.categorical && shown.tones![i] !== next.tones![j]) return undefined;
    from[j * 2] = shown.coords[i * 2]!;
    from[j * 2 + 1] = shown.coords[i * 2 + 1]!;
    if (radii) radii[j * 2] = radiusOf(shown, i);
    if (tones) tones[j * 2] = shown.tones![i]!;
    if (opacities) opacities[j * 2] = shown.opacities![i]!;
  }
  exits.forEach((i, e) => {
    const k = next.count + e;
    ids[k] = shown.ids[i] as never;
    // To nothing, where its values are on the scales after.
    const px = shown.coords[i * 2]!;
    const py = shown.coords[i * 2 + 1]!;
    from[k * 2] = px;
    from[k * 2 + 1] = py;
    to[k * 2] = after(x, px);
    to[k * 2 + 1] = after(y, py);
    radii![k * 2] = radiusOf(shown, i);
    if (tones) tones[k * 2] = tones[k * 2 + 1] = shown.tones![i]!;
    if (opacities) opacities[k * 2] = opacities[k * 2 + 1] = shown.opacities![i]!;
    if (symbols) symbols[k] = shown.symbols![i]!;
  });
  const differs = (pairs: Float32Array | undefined) =>
    pairs?.some((value, p) => p % 2 === 0 && value !== pairs[p + 1]) ?? false;
  const moves =
    turnover ||
    x.moves ||
    y.moves ||
    from.some((value, p) => value !== to[p]) ||
    differs(radii) ||
    differs(tones) ||
    differs(opacities);
  // What a frame draws: centers, and radii, colors, opacities, and shapes where they vary.
  const out = {
    coords: new Float32Array(count * 2),
    radii: radii && new Float32Array(count),
    colors: tones && {
      index: new Float32Array(count),
      palette: next.palette!,
      ...(next.categorical && { categorical: true as const }),
    },
    opacities: opacities && new Float32Array(count),
    symbols,
  };
  const items = { ...mark.items!, ids } as PointItems;
  return {
    kind: "points",
    moves,
    mark,
    count,
    draw({ t, blends }, put) {
      blendPoints(blends.get("x")!, blends.get(side)!, from, to, out.coords);
      const most = radii ? mix(radii, t, out.radii!) : 0;
      const radius = Math.max(mark.radius, most);
      // Colors move along the scale's ramp.
      if (tones) mix(tones, t, out.colors!.index, true);
      if (opacities) mix(opacities, t, out.opacities!);
      const frame: PointGeometry = { ...mark, ...out, count, radius, items };
      put(index, frame);
    },
  };
}

/**
 * What is at `t` between each two of `pairs`, side by side, into `out`,
 * rounded where asked (`whole`); the greatest of them. Apart from the
 * frame's closure, so its loop reads only locals.
 */
function mix(pairs: Float32Array, t: number, out: Float32Array, whole = false): number {
  let most = 0;
  for (let i = 0; i < out.length; i++) {
    const value = pairs[i * 2]! + (pairs[i * 2 + 1]! - pairs[i * 2]!) * t;
    out[i] = whole ? Math.round(value) : value;
    if (value > most) most = value;
  }
  return most;
}

/** Explicit keys supersede row identity; neither side can silently change its key. */
function sameIdentity(a: ShownPoints, b: ShownPoints): boolean {
  if (a.key || b.key)
    return (
      a.key !== undefined &&
      b.key !== undefined &&
      a.key.field === b.key.field &&
      a.key.kind === b.key.kind
    );
  return a.table === b.table && a.generation === b.generation;
}

/** Colors of two continuous scales, alike when their colors are, whatever their domains. */
function samePalette(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (!a || !b) return a === b;
  return a === b || (a.length === b.length && a.every((color, i) => color === b[i]));
}
