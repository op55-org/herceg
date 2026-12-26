// How a change of values moves a chart's scales, for value transitions
// (value-transition.ts): each scale's domain from the one drawn before the
// change to the one drawn after it, and the axes and grid lines that follow.
// Every frame plans ticks for the domains between, as the scene plans them.
// Here too: what a frame between two scenes gives what moves in it, and how
// items match between the two by name.

import type { MeasureText } from "../layout/text.ts";
import type { AxisPlan, planAxis } from "../model/axis.ts";
import type { axisGuide } from "../model/axis-guide.ts";
import type { DrawnAxes, DrawnPanel } from "../model/model.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { AxisGuide, Geometry, Panel, Rect } from "../scene/scene.ts";

/** A scale of a panel: x, the left or right y, or a value axis of `yAxes` by name. */
export type Axis = string;

/**
 * One scale's domain moving over an unchanged range. Values move evenly
 * along what the scale maps linearly (on log axes, their logarithms), so
 * pixels drawn before and after the change combine into the pixels of each
 * frame (`Blend`), whatever values they show.
 */
export interface ScaleMotion {
  /** Where the range starts, and its length, in pixels. */
  r0: number;
  extent: number;
  /** The domain's ends before and after, as mapped linearly: log10 of values on log axes. */
  from: readonly [number, number];
  to: readonly [number, number];
  log: boolean;
  /** Whether the domain changed; if not, pixels move from where they were to where they are. */
  moves: boolean;
}

/**
 * A scale as one frame draws it: something drawn at `p0` before a change
 * and at `p1` after it is drawn at `r0 + a (p0 - r0) + b (p1 - r0)`.
 */
export interface Blend {
  r0: number;
  a: number;
  b: number;
}

/** A panel in a frame between two scenes, as what moves in it draws itself. */
export interface Frame {
  /** The change's eased progress, from 0 to 1. */
  t: number;
  /** How each of the panel's scales blends pixels of the two scenes. */
  blends: ReadonlyMap<Axis, Blend>;
  plot: Rect;
  /** Its axes, while any of them moves. */
  axes: DrawnAxes | undefined;
  /** Measures the numbers counting labels write, by their shapes (layout/text.ts `shapeOf`). */
  count: MeasureText;
  /** Whether a custom mark's `draw` changed since the change began. */
  redrawn: boolean | undefined;
}

/** Something of a panel moving to the new scene, drawn again in each frame. */
export interface Moving {
  /** Whether it changes at all: a change in which nothing does shows at once. */
  readonly moves: boolean;
  /**
   * Draws it in a frame: `put`s each of its geometries at its place among
   * its panel's, or at -1 what the new scene no longer has, painted over it.
   */
  draw(frame: Frame, put: (index: number, geometry: Geometry) => void): void;
}

/**
 * A layout mark that draws all of its panel moving (a pie, a gauge's
 * value, a sunburst): each frame draws the panel's geometry again.
 */
export interface MovingLayout {
  /** Whether it changes at all, as `Moving` says. */
  readonly moves: boolean;
  /** How many slices or sectors a frame draws. */
  readonly count: number;
  /** The geometry of `panel`, the new scene's, at eased progress `t`, and its items as the frame draws them. */
  draw(t: number, panel: Panel): Pick<Panel, "marks" | "items">;
}

/** A new item's match among those shown: none, so it comes, or none it may have, so it shows at once. */
export const COMES = -1;
export const AT_ONCE = -2;

type Name = string | number;

/** A name made of a row's identity (scene.ts NAMELESS, not imported so as to share no chunk). */
export const nameless = (name: Name | undefined) =>
  typeof name === "string" && name[0] === "\u0000";

/**
 * How the items `is` names match those `was` does: for each new one, its
 * place among those shown, COMES, or AT_ONCE; and the places of those
 * shown that go. A name missing at an item, or given to more than one at
 * either end, matches nothing: those items show, or are gone, at once.
 * `apart` says that a name shown (at `i`) means another item now.
 */
export function matchNames(
  was: ArrayLike<Name | undefined>,
  is: ArrayLike<Name | undefined>,
  apart?: (name: Name, i: number) => boolean,
): { source: Int32Array; exits: number[] } {
  const shared = new Set<Name>();
  const shown = placesOf(was, shared);
  placesOf(is, shared);
  // Most names are given once: only shared ones are looked up.
  const any = shared.size > 0;
  const unique = (name: Name | undefined): name is Name =>
    isName(name) && !(any && shared.has(name));
  const taken = new Uint8Array(was.length);
  const source = new Int32Array(is.length).fill(AT_ONCE);
  for (let j = 0; j < source.length; j++) {
    const name = is[j];
    if (!unique(name)) continue;
    const i = shown.get(name);
    if (i === undefined || apart?.(name, i)) source[j] = COMES;
    else {
      source[j] = i;
      taken[i] = 1;
    }
  }
  const exits: number[] = [];
  for (let i = 0; i < taken.length; i++) if (!taken[i] && unique(was[i])) exits.push(i);
  return { source, exits };
}

/** Each name's first place among `names`, those at more than one added to `shared`. */
function placesOf(names: ArrayLike<Name | undefined>, shared: Set<Name>): Map<Name, number> {
  const places = new Map<Name, number>();
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (!isName(name)) continue;
    if (places.has(name)) shared.add(name);
    else places.set(name, i);
  }
  return places;
}

function isName(name: Name | undefined): name is Name {
  return typeof name === "string" || Number.isFinite(name);
}

/** A scale whose domain stays: band and broken time scales, and axes neither scene has. */
export const STILL: ScaleMotion = {
  r0: 0,
  extent: 1,
  from: [0, 1],
  to: [0, 1],
  log: false,
  moves: false,
};

/**
 * How a scale moves from `before` to `after`; undefined when it cannot
 * move between them: a scale coming or going, another type or range,
 * bands gaining, losing, or resizing categories, changed breaks, or a
 * domain turning around. Bands keep still: what stands on reordered
 * categories moves in pixels, and their ticks with it.
 */
export function motionOf(
  before: PositionScale | undefined,
  after: PositionScale,
): ScaleMotion | undefined {
  if (!before) return undefined;
  if (before.type !== after.type || !same(before.range, after.range)) return undefined;
  if (before.type === "band")
    return same(before.domain, after.domain) &&
      before.bandwidth === after.bandwidth &&
      sameSet(before.categories ?? [], after.categories ?? [])
      ? STILL
      : undefined;
  // Time with breaks left out would need motions of its own.
  if (before.breaks || after.breaks)
    return same(before.domain, after.domain) && before.breaks === after.breaks ? STILL : undefined;
  const log = before.type === "log";
  const from = linear(before.domain, log);
  const to = linear(after.domain, log);
  const [r0, r1] = after.range;
  const spans = (from[1] - from[0]) * (to[1] - to[0]);
  if (!(Number.isFinite(spans) && spans > 0) || r1 === r0) return undefined;
  const moves = from[0] !== to[0] || from[1] !== to[1];
  return { r0, extent: r1 - r0, from, to, log, moves };
}

function linear(domain: readonly [number, number], log: boolean): [number, number] {
  return log ? [Math.log10(domain[0]), Math.log10(domain[1])] : [domain[0], domain[1]];
}

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function sameSet(a: readonly (string | null)[], b: readonly (string | null)[]): boolean {
  const set = new Set(a);
  return a.length === b.length && set.size === a.length && b.every((value) => set.has(value));
}

/** The blend of a scale at eased progress `t`. */
export function blendAt(motion: ScaleMotion, t: number): Blend {
  if (!motion.moves) return { r0: 0, a: 1 - t, b: t };
  const { from, to } = motion;
  // Pixels from the range's start scale with the domain's span: a frame's
  // span is its ends' spans' mix, the same sign as both.
  const span = from[1] + (to[1] - from[1]) * t - (from[0] + (to[0] - from[0]) * t);
  return {
    r0: motion.r0,
    a: ((1 - t) * (from[1] - from[0])) / span,
    b: (t * (to[1] - to[0])) / span,
  };
}

export function blend(scale: Blend, p0: number, p1: number): number {
  return scale.r0 + scale.a * (p0 - scale.r0) + scale.b * (p1 - scale.r0);
}

/**
 * The points (x, y) between those of `from` and `to`, into `out`, on scales
 * blending as `x` and `y` say. Every frame blends thousands: called apart
 * from the frames' closures, its loop reads only locals.
 */
export function blendPoints(
  x: Blend,
  y: Blend,
  from: Float32Array,
  to: Float32Array,
  out: Float32Array,
): void {
  const { length } = out;
  for (let i = 0; i < length; i += 2) {
    out[i] = blend(x, from[i]!, to[i]!);
    out[i + 1] = blend(y, from[i + 1]!, to[i + 1]!);
  }
}

/** Where a pixel drawn after the change would have been drawn before it: what grows from nothing starts there. */
export function before(motion: ScaleMotion, pixel: number): number {
  return motion.moves ? remap(pixel, motion.r0, motion.extent, motion.to, motion.from) : pixel;
}

/** Where a pixel drawn before the change is drawn after it: what shrinks to nothing ends there. */
export function after(motion: ScaleMotion, pixel: number): number {
  return motion.moves ? remap(pixel, motion.r0, motion.extent, motion.from, motion.to) : pixel;
}

function remap(
  pixel: number,
  r0: number,
  extent: number,
  from: readonly [number, number],
  to: readonly [number, number],
): number {
  const value = from[0] + ((pixel - r0) * (from[1] - from[0])) / extent;
  return r0 + ((value - to[0]) * extent) / (to[1] - to[0]);
}

/** How a panel's scales move, by name. */
export type Motions = ReadonlyMap<Axis, ScaleMotion>;

/**
 * A panel's scales moving, and the panel before and after, from whose axes
 * frames plan theirs with `planAxis` (the chart's, see `Builders`).
 */
export interface AxesMotion {
  motions: Motions;
  before: Pick<DrawnPanel, "axes" | "grid">;
  after: Pick<DrawnPanel, "axes" | "grid">;
  planAxis: typeof planAxis;
  /** Places an axis' items (passed in, as `planAxis` is, so this module's chunk holds no copy). */
  axisGuide: typeof axisGuide;
  /** Sizes the boxes of labels whose paints have them, as the chart measures. */
  measure: MeasureText;
}

/**
 * Whether frames can plan the axes of moving scales as the scenes did:
 * their plans of both scenes say how, with the same number of ticks, and
 * grid lines follow the same axis in both.
 */
export function plannable({ motions, before, after }: AxesMotion): boolean {
  if (before.grid !== after.grid) return false;
  return Array.from(motions).every(([axis, { moves }]) => {
    if (!moves) return true;
    const p = before.axes.get(axis)?.plan;
    const q = after.axes.get(axis)?.plan;
    return (
      p?.context !== undefined &&
      q?.context !== undefined &&
      p.within !== undefined &&
      q.within !== undefined &&
      p.count === q.count &&
      p.context.type === q.context.type
    );
  });
}

/**
 * A panel's axes at eased progress `t`: those of moving scales planned for
 * the domains between, the others the scene's.
 */
export function movedAxes(motion: AxesMotion, t: number): DrawnAxes {
  const axes = new Map(motion.after.axes);
  for (const [name, axis] of axes)
    if (motion.motions.get(name)?.moves) axes.set(name, { ...axis, plan: planAt(motion, name, t) });
  return axes;
}

/**
 * The axes and grid lines of `panel`, the scene moved to, as a frame's
 * axes, `moved`, place them (see `movedAxes`): those of moving scales with ticks
 * planned for the domains between, as the scene plans its own (the same
 * tick count, chosen within the domain before room was added for glyphs,
 * and labeled together).
 */
export function axesAt(
  panel: { readonly axes: readonly AxisGuide[]; readonly grids: Panel["grids"] },
  motion: AxesMotion,
  moved: DrawnAxes,
): Pick<Panel, "axes" | "grids"> {
  const planOf = (axis: Axis | undefined): AxisPlan | undefined =>
    axis !== undefined && motion.motions.get(axis)?.moves ? moved.get(axis)?.plan : undefined;
  const axes = panel.axes.map((guide): AxisGuide => {
    const plan = planOf(guide.scale);
    // Axes without labels (with nothing to label) stay without.
    if (!plan || guide.ticks.length === 0) return guide;
    const ticks = plan.labels.map((label, i) => ({
      position: plan.scale.map(plan.ticks[i]!),
      value: plan.ticks[i]!,
      label,
    }));
    // Placed as the scene placed the axis, with the ticks between.
    return motion.axisGuide(guide.key, guide.scale, guide, ticks, guide.title, motion.measure);
  });
  return {
    axes,
    grids: panel.grids.map((batch) => {
      const plan = planOf(batch.along === "x" ? "x" : motion.after.grid);
      return plan && batch.at.length > 0
        ? { ...batch, at: plan.ticks.map((tick) => plan.scale.map(tick)) }
        : batch;
    }),
  };
}

/** A moving axis' plan at `t`: its domain, and the part ticks are chosen in, between the scenes'. */
export function planAt(motion: AxesMotion, axis: Axis, t: number): AxisPlan {
  const { log } = motion.motions.get(axis)!;
  const before = motion.before.axes.get(axis)!.plan;
  const after = motion.after.axes.get(axis)!.plan;
  const between = (p: readonly [number, number], q: readonly [number, number]) => {
    const [a, b] = [linear(p, log), linear(q, log)];
    const ends = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as const;
    return (log ? [10 ** ends[0], 10 ** ends[1]] : ends) as [number, number];
  };
  return motion.planAxis(
    after.context!,
    between(before.scale.domain, after.scale.domain),
    after.scale.range,
    after.count!,
    between(before.within!, after.within!),
  );
}
