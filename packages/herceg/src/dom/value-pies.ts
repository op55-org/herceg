// Pies and gauges moving to changed values (value-transition.ts). A pie's
// slices are matched by key, and their widths move, so neighbors share
// their boundary throughout and the slices of two pies always make a whole
// turn; a gauge's value moves. Frames draw them as their marks do
// (scene.ts PieSlices, GaugeDial), and say as their scenes do what they
// draw, from which a change that comes meanwhile moves on.

import type { ItemInfo } from "../marks/layout-mark.ts";
import type { ArcGeometry, GaugeDial, PieSlice, PieSlices } from "../scene/scene.ts";
import type { MovingLayout } from "./value-motion.ts";

/** A gauge's value moving. */
export interface MovingDial extends MovingLayout {
  from: number;
  to: number;
}

/** How a gauge moves from the value `from` to its dial's; undefined when it gains or loses one. */
export function moveDial(from: number, { value: to, draw }: GaugeDial): MovingDial | undefined {
  const moves = !Object.is(from, to);
  if (moves && !(Number.isFinite(from) && Number.isFinite(to))) return undefined;
  return {
    moves,
    count: 0,
    from,
    to,
    draw(t, panel) {
      if (!moves) return panel;
      const { items } = panel;
      const value = from + (to - from) * t;
      const drawn = draw(value);
      (drawn[0] as ArcGeometry).dial = { value, draw };
      return { marks: items?.decorate?.(drawn, undefined).marks ?? drawn, items };
    },
  };
}

/** A slice of both scenes in one order: its width and value at each end. */
interface MovingSlice {
  slice: PieSlice;
  from: number;
  to: number;
  /** Values decide whose labels go when they do not all fit. */
  before: number;
  after: number;
}

/**
 * How the pie `shown` moves to `next`: slices of both scenes in one order,
 * those kept in theirs, with those that went and came where they were and
 * are (between two kept slices, ones that went come first). Undefined when
 * kept slices changed order (sorted by value), as they would cross.
 */
export function movePie(shown: PieSlices, next: PieSlices): MovingLayout | undefined {
  const keysOf = ({ items }: PieSlices) => new Set(items.map(({ key }) => key));
  const [shownKeys, nextKeys] = [keysOf(shown), keysOf(next)];
  const widthOf = ({ ends }: PieSlices, k: number) => ends[k]! - (k > 0 ? ends[k - 1]! : 0);
  const slices: MovingSlice[] = [];
  let i = 0;
  let j = 0;
  while (i < shown.items.length || j < next.items.length) {
    const old = shown.items[i];
    const now = next.items[j];
    const goes = old && !nextKeys.has(old.key);
    const comes = !goes && now && !shownKeys.has(now.key);
    if (!goes && !comes && old?.key !== now?.key) return undefined;
    slices.push({
      slice: goes ? old : now!,
      from: comes ? 0 : widthOf(shown, i),
      to: goes ? 0 : widthOf(next, j),
      before: comes ? 0 : old!.value,
      after: goes ? 0 : now!.value,
    });
    if (!comes) i++;
    if (!goes) j++;
  }
  const { labeled } = next.items.length > 0 ? next : shown;
  const ends = new Float64Array(slices.length);
  return {
    moves:
      shown.r !== next.r ||
      slices.length !== next.items.length ||
      slices.some(({ from, to }) => from !== to),
    // Slices going count too.
    count: slices.length,
    draw(t, { items }) {
      const mix = (a: number, b: number) => a + (b - a) * t;
      const between: PieSlice[] = [];
      let sum = 0;
      for (const { slice, from, to, before, after } of slices) {
        // Slices with no width yet (or any more) are left out, with their labels.
        const width = mix(from, to);
        if (!(width > 0)) continue;
        sum += width;
        ends[between.length] = sum;
        between.push({ ...slice, value: mix(before, after) });
      }
      const r = mix(shown.r, next.r);
      const at = ends.subarray(0, between.length);
      const drawn = next.draw(between, at, r, labeled);
      // Its items as this frame draws them, made when something reads them,
      // from a copy of the ends: the next frame writes over them.
      const kept = at.slice();
      (drawn[0] as ArcGeometry).slices = { ...next, items: between, ends: kept, r, labeled };
      let placed: readonly ItemInfo[] | undefined;
      const list = () => (placed ??= next.placed(between, kept, r));
      return {
        marks: items?.decorate?.(drawn, list).marks ?? drawn,
        items: items && { ...items, list },
      };
    },
  };
}
