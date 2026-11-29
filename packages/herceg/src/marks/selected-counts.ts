// How many of each item's rows a store's selection holds, and their
// weight, for summaries whose items count rows: histograms' bins, pies'
// slices, funnels' stages, Sankey links, tree leaves. Kept per items and
// membership, and moved by the rows that left and joined since they last
// counted (selection-changes.ts): a brush step reads only the rows it
// changed, each through the item it is counted in, kept per row once per
// items (4 B a row, which every channel shares). Weights are summed
// compensated, so adding and taking away rows keeps their exact sum to
// within an ulp; a pass adds them in turn, rounding in its own way where
// weights of very different sizes meet (two ulps apart, say, for a weight
// of 1e16 beside ones). Part of the selection followers' chunk
// (selection-followers.ts).

import type { addCompensated } from "../data/compensated.ts";
import type { Membership } from "../model/memberships.ts";
import { CHUNK, changesOf, counted, type Follower, followWork } from "./selection-changes.ts";

/** Compensated sums, handed over as the chunk loads (`use` in selection-followers.ts). */
let compensated: typeof addCompensated;

/** Takes the compensated sums to count weights with. */
export function useCompensated(given: typeof addCompensated): void {
  compensated = given;
}

/** Items counting rows, as a summary hands them to have a selection's rows counted in them. */
export interface CountedRows {
  /** Stands for the items and the rows counted in them: counts are kept while it is the same object. */
  readonly key: object;
  readonly items: number;
  /** The table version the items were counted at: the rows' positions are of it. */
  readonly version: number;
  /** Visits each row counted, with its item: once per row, at most. */
  forEach(visit: (item: number, position: number) => void): void;
  /** A row's weight, as its item counts it; rows count 1 each without. */
  weight?(position: number): number;
}

/** What a selection holds of each item: its selected rows, and their weight. */
export interface SelectedCounts {
  readonly rows: Float64Array;
  readonly weights: Float64Array;
}

/** Counted rows by mark. */
const marks = /* @__PURE__ */ new WeakMap<object, CountedRows>();

/**
 * A mark's items as counted rows over every row of its table, made once
 * per mark and table version: `forEach` visits every row an item counts
 * with its item, as the mark's pass counts them. Facet panels' items are
 * counted by passes: a slot map a panel would be 4 B a row of the table each.
 */
export function countedRows(
  mark: object,
  version: number,
  items: number,
  forEach: CountedRows["forEach"],
  weight?: (position: number) => number,
): CountedRows {
  const known = marks.get(mark);
  if (known?.version === version && known.items === items) return known;
  const made: CountedRows = { key: {}, items, version, forEach, ...(weight && { weight }) };
  marks.set(mark, made);
  return made;
}

/**
 * What a set of items holds of the table's rows, made once per items in
 * one pass: each row's item (-1 for rows counted in none), and each item's
 * rows and weight, summed in the order the mark's pass sums them, so that
 * an item all of whose rows are selected reads its whole exactly.
 */
interface Whole {
  readonly slots: Int32Array;
  readonly rows: Float64Array;
  readonly weights: Float64Array;
}

const wholes = /* @__PURE__ */ new WeakMap<object, Whole>();
/** Counts by the items' key, then by membership. */
const kept = /* @__PURE__ */ new WeakMap<object, WeakMap<Membership, Counts>>();

/** The counts of one membership's selection in one set of items. */
interface Counts extends Follower {
  rows: Float64Array;
  high: Float64Array;
  low: Float64Array;
  error: Float64Array;
  /** What `read` last gave, while nothing changed. */
  read: SelectedCounts | null;
}

/** What `items` hold of the table's `length` rows: made once per items. */
export function wholeOf(items: CountedRows, length: number): Whole {
  let made = wholes.get(items.key);
  if (!made) {
    const whole = {
      slots: new Int32Array(length).fill(-1),
      rows: new Float64Array(items.items),
      weights: new Float64Array(items.items),
    };
    const weight = items.weight;
    items.forEach((item, position) => {
      whole.slots[position] = item;
      whole.rows[item]!++;
      whole.weights[item]! += weight ? weight(position) : 1;
    });
    wholes.set(items.key, whole);
    made = whole;
  }
  return made;
}

/**
 * What `membership`'s selection (its bytes `selected`) holds of `items`:
 * counted from the bytes the first time, and moved by its changes after.
 */
export function selectedCounts(
  items: CountedRows,
  membership: Membership,
  selected: Uint8Array,
): SelectedCounts {
  let byMembership = kept.get(items.key);
  if (!byMembership) {
    byMembership = new WeakMap();
    kept.set(items.key, byMembership);
  }
  const whole = wholeOf(items, selected.length);
  const slot = whole.slots;
  let counts = byMembership.get(membership);
  if (!counts) {
    const size = items.items;
    counts = {
      counted: Number.NaN,
      history: null,
      cursor: null,
      rows: new Float64Array(size),
      high: new Float64Array(size),
      low: new Float64Array(size),
      error: new Float64Array(size),
      read: null,
    };
    byMembership.set(membership, counts);
  }
  const changes = changesOf(counts, membership, items.version);
  if (changes === "unchanged" && counts.read) return counts.read;
  if (changes === "rebuild" || changes === "unchanged") recount(counts, items, slot, selected);
  else {
    const { left, joined } = changes;
    const touched = new Set<number>();
    const move = (positions: Uint32Array, sign: 1 | -1) => {
      for (let i = 0; i < positions.length; i++) {
        const item = slot[positions[i]!]!;
        if (item < 0) continue;
        add(counts, items, item, positions[i]!, sign);
        touched.add(item);
      }
    };
    move(left, -1);
    move(joined, 1);
    followWork.moved += left.length + joined.length;
    // Weights cancelling (a large one leaving a small one) can lose more than an ulp: counted again.
    const { high, low, error } = counts;
    for (const item of touched)
      if (error[item]! > 2 ** -52 * Math.abs(high[item]! + low[item]!)) {
        recount(counts, items, slot, selected);
        break;
      }
  }
  counted(counts, membership);
  const { rows, high, low } = counts;
  // A copy for each change: readers (tooltips) keep what they were drawn with.
  counts.read = {
    rows: rows.slice(),
    // No row selected weighs nothing, and every row the whole, whatever rounding left.
    weights: Float64Array.from(high, (sum, item) =>
      rows[item] === 0
        ? 0
        : rows[item] === whole.rows[item]
          ? whole.weights[item]!
          : sum + low[item]!,
    ),
  };
  return counts.read;
}

/** Counts every item again from the bytes. */
function recount(counts: Counts, items: CountedRows, slot: Int32Array, selected: Uint8Array) {
  for (const array of [counts.rows, counts.high, counts.low, counts.error]) array.fill(0);
  followWork.rebuilds++;
  if (!items.weight) {
    // Rows of no weight count 1 each, exactly as summed: counted without a
    // branch a row, a chunk a call.
    const counted = new Uint32Array(items.items + 1);
    for (let from = 0; from < slot.length; from += CHUNK)
      tally(slot, selected, counted, from, Math.min(slot.length, from + CHUNK));
    counts.rows.set(counted.subarray(1));
    counts.high.set(counted.subarray(1));
    return;
  }
  for (let position = 0; position < slot.length; position++) {
    const item = slot[position]!;
    if (item >= 0 && selected[position]) add(counts, items, item, position, 1);
  }
}

/** Adds the selected rows of positions `from` to `to` to their items' counts: item i's at `counted[i + 1]`, rows in no item at 0. */
function tally(
  slot: Int32Array,
  selected: Uint8Array,
  counted: Uint32Array,
  from: number,
  to: number,
) {
  for (let position = from; position < to; position++)
    counted[slot[position]! + 1]! += selected[position]!;
}

/** Counts a row in or out of its item. */
function add(counts: Counts, items: CountedRows, item: number, position: number, sign: 1 | -1) {
  counts.rows[item]! += sign;
  const weight = items.weight ? items.weight(position) : 1;
  compensated(counts.high, counts.low, counts.error, item, sign * weight);
}

/**
 * Items of several parts counted together, each part's after the ones
 * before it: a histogram's bins of each series, which one chart counts at
 * once.
 */
export interface CountedParts {
  /** Each part, by the key it is asked for by, with its items and the rows counted in them. */
  readonly parts: readonly {
    readonly key: object;
    readonly items: number;
    readonly forEach: CountedRows["forEach"];
  }[];
  readonly version: number;
  weight?(position: number): number;
}

/** Each set of parts as one set of items, with where each part's items start. */
const joined = /* @__PURE__ */ new WeakMap<
  CountedParts,
  { readonly items: CountedRows; readonly starts: Map<object, number> }
>();

/**
 * What `membership`'s selection holds of the items of the part `key` of
 * `counted`, counted with the other parts' (see `selectedCounts`).
 */
export function partCounts(
  counted: CountedParts,
  key: object,
  membership: Membership,
  selected: Uint8Array,
): SelectedCounts {
  let made = joined.get(counted);
  if (!made) {
    const starts = new Map<object, number>();
    let size = 0;
    for (const part of counted.parts) {
      starts.set(part.key, size);
      size += part.items;
    }
    const forEach: CountedRows["forEach"] = (visit) => {
      for (const part of counted.parts) {
        const start = starts.get(part.key)!;
        part.forEach((item, position) => {
          visit(start + item, position);
        });
      }
    };
    const { version, weight } = counted;
    made = {
      items: { key: counted, items: size, version, forEach, ...(weight && { weight }) },
      starts,
    };
    joined.set(counted, made);
  }
  const counts = selectedCounts(made.items, membership, selected);
  const from = made.starts.get(key)!;
  const to = from + counted.parts.find((part) => part.key === key)!.items;
  return { rows: counts.rows.subarray(from, to), weights: counts.weights.subarray(from, to) };
}
