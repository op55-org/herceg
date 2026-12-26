// Bars moving to changed values (value-transition.ts), matched within their
// series by name (scene.ts BarItems): their `itemKey` value, else their
// position's. A matched bar moves along its position axis, in pixels on a
// category axis whose categories changed order and with the scale on a
// continuous one, and moves its root and tip with the value axis. Bars
// named by position grow from their root as they come and shrink to it as
// they go; bars named by `itemKey` come in and go out past the end of the
// position axis. A name shared by bars of the series at either end matches
// nothing: those bars show at once, on the frame's scales.

import type { BarItems, RectGeometry } from "../scene/scene.ts";
import {
  type Axis,
  after,
  type Blend,
  before,
  blend,
  COMES,
  type Motions,
  type Moving,
  matchNames,
  nameless,
} from "./value-motion.ts";

/**
 * One series' bars as drawn, owned: per bar its name, and where it starts
 * along the position axis, its thickness, root, and tip; which end is
 * rounded (draw/rect.ts), if any is.
 */
export interface ShownBars {
  kind: "bars";
  /** The geometry drawn, for the paint of bars whose series went: never its buffers, which later scenes write over. */
  mark: RectGeometry;
  horizontal: boolean;
  count: number;
  names: readonly (string | number)[];
  keyed: BarItems["keyed"];
  parts: Float32Array;
  ends: Uint8ClampedArray | undefined;
}

/** A copy of a bar geometry's bars, a scene's or a frame's. */
export function copyBars(mark: RectGeometry): ShownBars {
  const { count, rects } = mark;
  const { horizontal, names, keyed, span } = mark.bars!;
  // Bars stand along x, unless horizontal.
  const along = horizontal ? 1 : 0;
  const parts = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    parts[i * 4] = rects[i * 4 + along]!;
    parts[i * 4 + 1] = rects[i * 4 + 2 + along]!;
    parts[i * 4 + 2] = span[i * 2]!;
    parts[i * 4 + 3] = span[i * 2 + 1]!;
  }
  const ends = mark.rounded?.ends.slice(0, count);
  return {
    kind: "bars",
    mark,
    horizontal,
    count,
    names: names.slice(0, count),
    keyed,
    parts,
    ends,
  };
}

/**
 * One series' bars moving: per bar of both scenes, start along the
 * position axis, thickness, root, and tip at each end, and the names their
 * labels follow them by.
 */
export interface MovingBars extends Moving {
  readonly kind: "bars";
  /** The geometry drawn: the new scene's, or for bars whose series went the old one's. */
  mark: RectGeometry;
  /** Whether bars lie along x, on the value axis' scale (else they stand on it). */
  horizontal: boolean;
  count: number;
  from: Float32Array;
  to: Float32Array;
  /** Each bar's name in frames, so that a later change moves from them. */
  names: (string | number)[];
  /** The names bars going had in the old scene, which their labels follow them by. */
  left: (string | number)[];
}

/**
 * How `shown` (undefined for a series that came) moves to `mark` (undefined
 * for one that went), at `index` among its panel's geometry, on the panel's
 * scales moving as `motions` say, the bars on the value axis `side`; at most
 * `budget` bars a frame. Undefined when they cannot: turned the other way,
 * or too many.
 */
export function moveBars(
  index: number,
  shown: ShownBars | undefined,
  mark: RectGeometry | undefined,
  motions: Motions,
  side: Axis,
  budget: number,
): MovingBars | undefined {
  const next = mark?.bars ? copyBars(mark) : undefined;
  if (shown && next && shown.horizontal !== next.horizontal) return undefined;
  const { horizontal } = (next ?? shown)!;
  // The scales bars stand on (`place`) and measure their lengths on (`along`).
  const place: Axis = horizontal ? side : "x";
  const along: Axis = horizontal ? "x" : side;
  // The caller checked the panel has the scale of `side`.
  const value = motions.get(along)!;
  const position = motions.get(place)!;
  // Names of row identities match within one table generation only.
  const rows =
    shown?.keyed?.table === next?.keyed?.table &&
    shown?.keyed?.generation === next?.keyed?.generation;
  const { source, exits } = matchNames(
    shown?.names ?? [],
    next?.names ?? [],
    rows ? undefined : nameless,
  );
  const count = source.length + exits.length;
  if (count > budget) return undefined;
  const keyed = next?.keyed ?? shown?.keyed;
  // Keyed bars come in from past the end the old scene drew and go out past the new one's.
  const end = [shown?.keyed?.end ?? keyed?.end ?? 0, next?.keyed?.end ?? keyed?.end ?? 0] as const;
  const drawn = mark ?? shown!.mark;
  const outline = drawn.edge?.width ?? 0;
  const past = (edge: number, thickness: number) =>
    keyed!.out > 0 ? edge + outline / 2 + 1 : edge - thickness - outline / 2 - 1;
  const from = new Float32Array(count * 4);
  const to = new Float32Array(count * 4);
  // Each bar's rounded end, before and after.
  const rounded = (next?.ends ?? shown?.ends) && new Uint8ClampedArray(count * 2);
  const names = new Array<string | number>(count);
  let moves = !mark || exits.length > 0 || value.moves || position.moves;
  // Bars of the new scene in its order, then those that went, drawn last.
  for (let j = 0; j < source.length; j++) {
    const i = source[j]!;
    const target = next!.parts.subarray(j * 4, j * 4 + 4);
    to.set(target, j * 4);
    names[j] = next!.names[j]!;
    if (i >= 0) from.set(shown!.parts.subarray(i * 4, i * 4 + 4), j * 4);
    else {
      moves = true;
      // Where its values were on the scales before, so it shows at once with them.
      from[j * 4] = before(position, target[0]!);
      from[j * 4 + 1] = target[1]!;
      from[j * 4 + 2] = before(value, target[2]!);
      from[j * 4 + 3] = before(value, target[3]!);
      if (i === COMES) {
        // Coming: past the axis' end, or from its root.
        if (keyed) from[j * 4] = past(end[0], target[1]!);
        else from[j * 4 + 3] = from[j * 4 + 2]!;
      }
    }
    if (rounded) {
      rounded[j * 2] = (i >= 0 && shown!.ends?.[i]) || next!.ends?.[j] || 0;
      rounded[j * 2 + 1] = next!.ends?.[j] ?? 0;
    }
  }
  for (let e = 0; e < exits.length; e++) {
    const i = exits[e]!;
    const k = source.length + e;
    const start = shown!.parts.subarray(i * 4, i * 4 + 4);
    from.set(start, k * 4);
    to[k * 4] = after(position, start[0]!);
    to[k * 4 + 1] = start[1]!;
    to[k * 4 + 2] = after(value, start[2]!);
    to[k * 4 + 3] = after(value, start[3]!);
    // Going: past the axis' end, or to its root.
    if (keyed) to[k * 4] = past(end[1], start[1]!);
    else to[k * 4 + 3] = to[k * 4 + 2]!;
    const name = shown!.names[i]!;
    // A row identity of another generation names nothing in frames.
    names[k] = nameless(name) && !rows ? `\u0000-${k}` : name;
    if (rounded) rounded.fill(shown!.ends?.[i] ?? 0, k * 2, k * 2 + 2);
  }
  for (let p = 0; p < count * 4 && !moves; p++) moves = from[p] !== to[p];
  // What frames draw: rectangles, rounded ends, and roots and tips.
  const rects = new Float32Array(count * 4);
  const ends = rounded && new Uint8ClampedArray(count);
  const span = new Float32Array(count * 2);
  return {
    kind: "bars",
    moves,
    mark: drawn,
    horizontal,
    count,
    from,
    to,
    names,
    left: exits.map((i) => shown!.names[i]!),
    draw({ blends }, put) {
      const [on, lengths] = [blends.get(place)!, blends.get(along)!];
      placeBars(from, to, on, lengths, horizontal, rects, span, rounded, ends);
      const corners = ends && { radius: drawn.rounded?.radius ?? 0, ends };
      // Frames keep what scenes do, so a change arriving now moves from here.
      const bars: BarItems = {
        horizontal,
        names,
        keyed: keyed && { ...keyed, end: blend(on, end[0], end[1]) },
        span,
      };
      const frame: RectGeometry = { ...drawn, rects, count, rounded: corners, bars };
      put(index, frame);
    },
  };
}

/**
 * Bars between `from` and `to`, on a frame's position scale `on` and value
 * scale `lengths`: their rectangles, roots and tips (`span`), and rounded
 * ends. Apart from the frame's closure, so its loop reads only locals.
 */
function placeBars(
  from: Float32Array,
  to: Float32Array,
  on: Blend,
  lengths: Blend,
  horizontal: boolean,
  rects: Float32Array,
  span: Float32Array,
  rounded: Uint8ClampedArray | undefined,
  ends: Uint8ClampedArray | undefined,
): void {
  for (let i = 0; i < span.length / 2; i++) {
    const at = i * 4;
    // Places and thicknesses mix as the scale's pixels do (its weights add to 1).
    const start = blend(on, from[at]!, to[at]!);
    const thickness = on.a * from[at + 1]! + on.b * to[at + 1]!;
    // Roots and tips move rather than tops and heights: a bar changing sign
    // shrinks to its root and grows on the other side.
    const root = blend(lengths, from[at + 2]!, to[at + 2]!);
    const tip = blend(lengths, from[at + 3]!, to[at + 3]!);
    span[i * 2] = root;
    span[i * 2 + 1] = tip;
    const low = Math.min(root, tip);
    const length = Math.abs(tip - root);
    rects[at] = horizontal ? low : start;
    rects[at + 1] = horizontal ? start : low;
    rects[at + 2] = horizontal ? length : thickness;
    rects[at + 3] = horizontal ? thickness : length;
    // The rounded end is at the tip: the new scene's once the tip has
    // passed to the side of the root it ends on, until then the old one's.
    if (ends) ends[i] = rounded![i * 2 + ((tip - root) * (to[at + 3]! - to[at + 2]!) > 0 ? 1 : 0)]!;
  }
}
