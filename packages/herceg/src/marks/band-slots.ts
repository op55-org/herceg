// Where the marks sharing a category axis stand in its bands. Each mark
// taking a slot (`Mark.dodging`) stands in a share of every band: owners
// (bars, box plots) one each, in mark order, marks naming one group
// (`dodge: { group }`) one together, and companions (dodged points, lines,
// areas, error bars, segments) the share of the one owner splitting rows by their
// series field, else one shared by the companions of that field. Within a
// share, series stand side by side by their field's values, in mark order,
// then series order, so a companion with only some of the values stands on
// its owner's bars. A share whose series are all hidden gives its room to
// the others; a series absent from a band leaves its slot empty there.
// Shares are planned per subplot (`GroupSeries`), band axis, and scale,
// once per scene, from the series' visibility alone: drawing, picking,
// inspection, selections, and labels read the same slots.
// Bars and box plots import it, and the feature compiler, through which
// dodged lines, areas, and points read their slots: it imports no module a
// line chart loads, so that it loads with them (see test/architecture.test.ts).

import type { Slot } from "./dodge.ts";
import type { Frame, GroupSeries, Mark } from "./mark.ts";
import type { Series } from "./series.ts";

/**
 * Each mark's series' slots, by series key; and the marks sharing each
 * mark's bands, with how many lanes a column of them holds: as many shares
 * as stand side by side, each as wide as the most slots any of them splits
 * into (bars on number and time axes draw crowded positions in such lanes,
 * see bar-columns.ts).
 */
interface Plan {
  slots: Map<Mark, Map<string, Slot>>;
  peers: Map<Mark, Peers>;
}

/** The marks sharing bands, and the lanes of a column of them. */
export interface Peers {
  marks: readonly Mark[];
  lanes: number;
}

const PLANS = new WeakMap<GroupSeries, Plan>();

const WHOLE: Slot = { index: 0, count: 1, start: 0, size: 1 };

/** A series' slot in its bands, as its panel's marks share them; the whole band for a mark taking none. */
export function bandSlot(mark: Mark, s: Series, frame: Pick<Frame, "groupSeries">): Slot {
  const context = frame.groupSeries;
  if (!context || !mark.dodging) return WHOLE;
  return (
    planned(context)
      .slots.get(mark)
      ?.get((s.whole ?? s).key) ?? WHOLE
  );
}

/** The marks sharing `mark`'s bands in its panel, and the lanes of a column of them; undefined for a mark taking no slot. */
export function bandPeers(mark: Mark, frame: Pick<Frame, "groupSeries">): Peers | undefined {
  const context = frame.groupSeries;
  if (!context || !mark.dodging) return undefined;
  return planned(context).peers.get(mark);
}

/** The context's plan, made once per scene. */
function planned(context: GroupSeries): Plan {
  let plan = PLANS.get(context);
  if (!plan) {
    plan = planOf(context);
    PLANS.set(context, plan);
  }
  return plan;
}

/**
 * A series' share of bands `bandwidth` pixels wide, as its panel's marks
 * share them: its center's offset from the band's, and its width.
 */
export function bandShare(
  mark: Mark,
  s: Series,
  frame: Pick<Frame, "groupSeries">,
  bandwidth: number,
): { center: number; width: number } {
  const { index, count, start, size } = bandSlot(mark, s, frame);
  const band = Math.abs(bandwidth);
  const width = (band * size) / count;
  return { center: band * (start - 0.5) + width * (index + 0.5), width };
}

/** A mark taking a slot: the bands it shares, and the share of them it stands in. */
interface Member {
  mark: Mark;
  /** Its place among the chart's marks, which names a share of its own. */
  index: number;
  series: readonly Series[];
  /** Its axis and the scale placing it: its own, the axis', or for bands along y, its side. */
  bands: string;
  /** The scope of the field splitting its rows, which a companion's owner shares. */
  field: string | undefined;
  share: string | undefined;
  apart: boolean;
  place: (s: Series, index: number) => string;
}

/** The slots of the series of the marks drawn in the context's panel. */
function planOf(context: GroupSeries): Plan {
  const members: Member[] = [];
  // Owners' shares, by the bands and field they split rows by.
  const owned = new Map<string, Set<string>>();
  context.series.forEach(({ mark, series }, i) => {
    const { dodging, spec, bound } = mark;
    const binding = dodging && bound?.[dodging.along];
    if (
      !dodging ||
      binding?.kind === "frame" ||
      (context.panel !== undefined && spec.panel !== context.panel && spec.panel !== "*")
    )
      return;
    const bands =
      dodging.along +
      (binding?.kind === "scale"
        ? `:${binding.scale}`
        : dodging.along === "y" && (spec as { axis?: string }).axis === "right"
          ? "Right"
          : "");
    const partitioned = series.find((s) => s.partition);
    const field =
      partitioned && (partitioned.splitScope ?? context.scopeOf(partitioned.partition!));
    const { group, owner } = dodging;
    const share = group !== undefined ? `=${group}` : owner ? `#${i}` : undefined;
    members.push({
      mark,
      index: i,
      series,
      bands,
      field,
      share,
      apart: dodging.apart,
      place: (s, k) => s.partition ?? `#${k}`,
    });
    if (owner) {
      const key = `${bands}\n${field}`;
      owned.set(key, (owned.get(key) ?? new Set<string>()).add(share!));
    }
  });
  // Each share's places, in order of its first mark, where any of its
  // series is visible, for members splitting it: its series' by their
  // field's values in order of appearance, or a wide mark's by its fields'
  // order (`#0`, `#1`, ...), so that a group's wide marks pair their first
  // fields, then their second, whatever is hidden.
  const shares = new Map<string, string[] | undefined>();
  // Marks of every panel follow the chart's visibility.
  const hiddenOf = (mark: Mark) => (mark.spec.panel === "*" ? context.shared : context.hidden);
  for (const member of members) {
    const { mark, index, series, bands, field } = member;
    // A companion stands in the one share of its field's owners, else in one of its own.
    const owners = owned.get(`${bands}\n${field}`);
    member.share ??= owners?.size === 1 ? [...owners][0]! : owners ? `#${index}` : `~${field}`;
    if (!mark.dodging!.owner) {
      const owner = members.find(
        (m) =>
          m.mark.dodging!.owner &&
          m.bands === bands &&
          m.field === field &&
          m.share === member.share,
      );
      if (owner) {
        member.apart = owner.apart;
        const prefix = owner.series.find((s) => s.partition)?.partition;
        const scope = prefix && context.scopeOf(prefix);
        const part = owner.mark.identity?.pairs?.slot ?? "series";
        if (scope)
          member.place = (s, k) =>
            s.pair
              ? `${scope}${JSON.stringify(part === "pair" ? [s.pair.field, s.pair.value] : part === "field" ? s.pair.field : s.pair.value)}}`
              : owner.place(s, k);
      }
    }
    const key = `${bands}\n${member.share}`;
    let places = shares.get(key);
    if (!shares.has(key)) shares.set(key, places);
    const hidden = hiddenOf(mark);
    series.forEach((s, k) => {
      if (hidden.has(s.key)) return;
      if (!places) {
        places = [];
        shares.set(key, places);
      }
      const place = member.place(s, k);
      if (!member.apart || places.includes(place)) return;
      const later = s.partition ? -1 : places.findIndex((p) => p[0] === "#" && +p.slice(1) > k);
      places.splice(later < 0 ? places.length : later, 0, place);
    });
  }
  const plan: Plan = { slots: new Map(), peers: new Map() };
  const peers = new Map<string, Peers>();
  for (const { mark, series, bands, share, apart, place } of members) {
    const key = `${bands}\n${share}`;
    const places = shares.get(key);
    // The visible shares of the mark's bands, side by side.
    const order = [...shares].filter(([k, p]) => p && k.startsWith(`${bands}\n`));
    let shared = peers.get(bands);
    if (!shared) {
      const widest = Math.max(1, ...order.map(([, p]) => p!.length));
      // Marks wholly hidden leave the bands, and their positions with them.
      const marks = members
        .filter((m) => m.bands === bands && m.series.some((s) => !hiddenOf(m.mark).has(s.key)))
        .map((m) => m.mark);
      shared = { marks, lanes: Math.max(1, order.length) * widest };
      peers.set(bands, shared);
    }
    plan.peers.set(mark, shared);
    if (!places) continue;
    const size = 1 / order.length;
    const start = order.findIndex(([k]) => k === key) * size;
    const slots = new Map<string, Slot>();
    series.forEach((s, k) => {
      const index = apart ? places.indexOf(place(s, k)) : 0;
      if (index >= 0) slots.set(s.key, { index, count: apart ? places.length : 1, start, size });
    });
    plan.slots.set(mark, slots);
  }
  return plan;
}
