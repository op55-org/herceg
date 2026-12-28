// Where series stand within the bands of a category axis (or the bins of a
// histogram): dodged, side by side, as grouped bars are (marks/bar.ts), and
// jittered, each point moved across its share by a hash of its row's
// identity, so redrawing, resizing, and streaming leave it where it was.
// Marks sharing a category axis plan their slots together (band-slots.ts);
// bars on number and time axes and histograms' bins split their own.

import { keyPrefix } from "../model/identity.ts";
import type { MarkSeries } from "../model/inspect.ts";
import type { Dodge } from "../spec/spec.ts";
import { checkOption, type Frame, type GroupSeries } from "./mark.ts";
import type { Series } from "./series.ts";

/**
 * A series' slot in each band: its place among `count` side by side in its
 * mark's share of the band, which starts `start` into it and spans `size`
 * of it (fractions of the band).
 */
export interface Slot {
  index: number;
  count: number;
  start: number;
  size: number;
}

export const WHOLE: Slot = { index: 0, count: 1, start: 0, size: 1 };

/** No displacement: a row drawn where its values place it. */
export const STILL: readonly [number, number] = [0, 0];

/**
 * The group a mark's `dodge` names, checked: a name, or undefined for
 * `true`, `false`, or none.
 */
export function dodgeGroup(dodge: Dodge | undefined, type: string): string | undefined {
  if (dodge === undefined || typeof dodge === "boolean") return undefined;
  const group = (dodge as { group?: unknown } | null)?.group;
  checkOption(
    typeof group === "string" && group !== "",
    type,
    "dodge.group",
    'a name, such as "sales"',
    group,
  );
  return group as string;
}

/**
 * The slots of the visible series of a mark that splits its positions
 * alone (bars on number and time axes, histograms), in order: each its own, or for a
 * series standing for a value of a partition (`Series.partition`), the
 * value's place among the visible values of the chart's series of that
 * partition, so marks splitting rows by one field (bars and their error
 * bars) dodge alike whatever series each has. Undefined for a hidden series.
 */
export function slotsOf(
  series: readonly Series[],
  frame: Pick<Frame, "hidden" | "groupSeries">,
): Map<Series, Slot> {
  const visible = series.filter((s) => !frame.hidden.has(s.key));
  const out = new Map<Series, Slot>();
  visible.forEach((s, i) => {
    const roster = s.partition ? rostersOf(frame)?.get(keyPrefix(s.partition)!) : undefined;
    const at = roster?.get(s.partition!);
    const [index, count] = at !== undefined ? [at, roster!.size] : [i, visible.length];
    out.set(s, { index, count, start: 0, size: 1 });
  });
  return out;
}

/**
 * The slots of a mark's series as it last drew them, which its picking and
 * inspection read back: slots, not pixels, since one series may be drawn
 * in panels of different sizes.
 */
export class BandShares {
  readonly #slots = new WeakMap<Series, Slot>();

  /**
   * Records the slots of the visible `series`, dodged or each across the
   * whole band, and returns the dodged ones.
   */
  split(
    series: readonly Series[],
    frame: Pick<Frame, "hidden" | "groupSeries">,
    dodge: boolean,
  ): Map<Series, Slot> {
    const slots = slotsOf(series, frame);
    // Parts of a series (highlighted rows) place it, as inspection reads it.
    for (const [s, slot] of slots) this.#slots.set(s.whole ?? s, dodge ? slot : WHOLE);
    return slots;
  }

  /** A series' slot as last split, or the whole band. */
  slotOf(s: Series): Slot {
    return this.#slots.get(s.whole ?? s) ?? WHOLE;
  }

  /**
   * A series' share of bands `bandwidth` pixels wide: its center's offset
   * from the band's, and its width, as grouped bars split a band.
   */
  of(s: Series, bandwidth: number): { center: number; width: number } {
    const { index, count } = this.slotOf(s);
    const slot = Math.abs(bandwidth);
    const width = slot / count;
    return { center: -slot / 2 + width * (index + 0.5), width };
  }
}

/**
 * A number in [0, 1) from a row's identity (`Table.identity`, which
 * survives rows dropped before it) and a seed: the same every time, and
 * spread evenly over rows (a 32-bit integer hash, murmur3's finalizer).
 */
export function jitterOf(identity: number, seed: number): number {
  const high = Math.floor(identity / 4294967296);
  let h = (Math.imul(identity >>> 0, 0x9e3779b1) ^ Math.imul(high | 0, 0x85ebca77) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A partition's visible values, each with its place among them. */
type Roster = Map<string, number>;

/**
 * Each partition's roster (by the scope prefix of its values' keys), in
 * the order of the marks and their series, which marks dodge by.
 */
function rosters(context: GroupSeries): Map<string, Roster> {
  const out = new Map<string, Roster>();
  for (const { mark, series } of context.series as readonly MarkSeries[])
    for (const s of series) {
      // Marks of every panel follow the chart's visibility.
      const hidden = mark.spec.panel === "*" ? context.shared : context.hidden;
      if (!s.partition || hidden.has(s.key)) continue;
      const prefix = keyPrefix(s.partition)!;
      const values = out.get(prefix) ?? new Map();
      out.set(prefix, values);
      if (!values.has(s.partition)) values.set(s.partition, values.size);
    }
  return out;
}

const ROSTERS = new WeakMap<GroupSeries, Map<string, Roster>>();

/** Rosters are made when a mark first dodges in a scene; its frames share one visibility snapshot. */
function rostersOf(frame: Pick<Frame, "groupSeries">): Map<string, Roster> | undefined {
  const source = frame.groupSeries;
  if (!source) return undefined;
  let made = ROSTERS.get(source);
  if (!made) {
    made = rosters(source);
    ROSTERS.set(source, made);
  }
  return made;
}
