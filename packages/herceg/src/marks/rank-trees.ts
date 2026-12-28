// What a store's selection holds of each group of a distribution's
// values (box plots, boxen marks, violins), kept so that a brush step
// costs the rows it changed, not a pass over every group's rows. The whole
// summary orders each group's rows by value once (distribution.ts); each
// row's rank in that order is kept once per order (4 B a row, which every
// channel shares). Per channel a bit a rank says which ranks are selected,
// and a Fenwick tree over the counts of each word of 32 ranks counts them
// (a quarter of a byte a row in all), so the k-th selected value of a
// group, how many selected values lie below a value, and with them the
// quartiles, whiskers, letter values, and outliers of the selected values
// take O(log n) each, and counting from the bytes again costs about what
// a pass reading which rows are selected does. Violins also keep the
// selected values' weights on their whole's density grid (at most 512
// points a group), moved by two points per row. Followed by the
// membership's changes (selection-changes.ts); part of the selection
// followers' chunk (selection-followers.ts).

import type { RankedValues } from "../data/quantile.ts";
import type { Membership } from "../model/memberships.ts";
import { CHUNK, changesOf, counted, type Follower, followWork } from "./selection-changes.ts";

/** A summary's rows ordered by value, group by group, as distribution.ts makes them once per summary. */
export interface Ordered {
  /** Rows with values, each group's ascending by value: group g's from `starts[g]` to `starts[g + 1]`. */
  readonly rows: Uint32Array;
  readonly starts: Int32Array;
  /** The table version the order is of: its positions are of it. */
  readonly version: number;
}

/** A violin's density grid of one group: `points` values `step` apart from `lo`. */
export interface Grid {
  readonly lo: number;
  readonly step: number;
  readonly points: number;
}

/** What a selection holds of an order's groups, as of one read. */
export interface SelectedOrder {
  /** The groups whose selected values changed since the read before (every group after a count from scratch). */
  readonly changed: Uint8Array;
  /** The selected values of group `g`, by rank, lowest first. */
  values(g: number): RankedValues;
  /** The selected values' weights on group `g`'s grid (violins'). */
  weights(g: number): Float64Array | undefined;
}

/** Each row's rank (its index in the order's rows), -1 for rows in no group, by order. */
const ranks = /* @__PURE__ */ new WeakMap<Ordered, Int32Array>();
/** Trees by order, then by membership. */
const kept = /* @__PURE__ */ new WeakMap<Ordered, WeakMap<Membership, Trees>>();

/** One membership's trees over one order's groups. */
interface Trees extends Follower {
  /** Whether each rank is selected: rank r is bit `r & 31` of word `r >> 5`. */
  readonly bits: Int32Array;
  /** A Fenwick tree over the words' counts of selected ranks: node i (from 1) at `i - 1`. */
  readonly tree: Uint32Array;
  /** Selected values by group. */
  readonly counts: Uint32Array;
  changed: Uint8Array;
  readonly grids: readonly (Grid | undefined)[] | undefined;
  /** Per group: the selected values' weights on its grid, and how many positive weights each point holds. */
  readonly weights: (Float64Array | undefined)[];
  readonly touching: (Uint32Array | undefined)[];
  /** What `selectedSummary` made of them last, undefined before; set in the literal, so every trees object has one shape. */
  summary: unknown;
}

/** Each row's rank in `order`, made once per order. */
function ranksOf(order: Ordered, length: number): Int32Array {
  let made = ranks.get(order);
  if (!made) {
    made = new Int32Array(length).fill(-1);
    const { rows } = order;
    for (let rank = 0; rank < rows.length; rank++) made[rows[rank]!] = rank;
    ranks.set(order, made);
  }
  return made;
}

/** The group of rank `rank`: the last whose start is at most it. */
function groupOf(starts: Int32Array, rank: number): number {
  let [lo, hi] = [0, starts.length - 2];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= rank) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * What `membership`'s selection (its bytes `selected`) holds of `order`'s
 * groups, of the values `values` (by row), with weights on `grids` (by
 * group) for violins: counted from the bytes the first time, and moved by
 * the membership's changes after.
 */
export function selectedOrder(
  order: Ordered,
  values: ArrayLike<number>,
  membership: Membership,
  selected: Uint8Array,
  grids?: readonly (Grid | undefined)[],
): SelectedOrder {
  let byMembership = kept.get(order);
  if (!byMembership) {
    byMembership = new WeakMap();
    kept.set(order, byMembership);
  }
  const rank = ranksOf(order, selected.length);
  const { rows, starts } = order;
  const groups = starts.length - 1;
  let trees = byMembership.get(membership);
  if (!trees || trees.grids !== grids) {
    trees = {
      counted: Number.NaN,
      history: null,
      cursor: null,
      bits: new Int32Array(wordsOf(rows.length)),
      tree: new Uint32Array(wordsOf(rows.length)),
      counts: new Uint32Array(groups),
      changed: new Uint8Array(groups),
      grids,
      weights: [],
      touching: [],
      summary: undefined,
    };
    byMembership.set(membership, trees);
  }
  const changes = changesOf(trees, membership, order.version);
  const t = trees;
  if (changes === "rebuild") {
    rebuild(t, order, values, selected, grids);
    t.changed = new Uint8Array(groups).fill(1);
  } else {
    t.changed = new Uint8Array(groups);
    if (changes !== "unchanged") {
      const { left, joined } = changes;
      const move = (positions: Uint32Array, sign: 1 | -1) => {
        for (let i = 0; i < positions.length; i++) {
          const r = rank[positions[i]!]!;
          if (r < 0) continue;
          const g = groupOf(starts, r);
          add(t, r, sign);
          t.counts[g]! += sign;
          t.changed[g] = 1;
          const grid = grids?.[g];
          if (grid) weigh(t, g, grid, values[positions[i]!]!, sign);
        }
      };
      move(left, -1);
      move(joined, 1);
      followWork.moved += left.length + joined.length;
    }
  }
  counted(t, membership);
  return {
    changed: t.changed,
    values: (g) => ranked(t, order, values, g),
    weights: (g) => t.weights[g],
  };
}

/**
 * What `summarize` makes of what `membership`'s selection holds of
 * `order`'s groups (see `selectedOrder`), made again only once a change
 * touches a group: `summarize` is given the summary it made last, if any.
 */
export function selectedSummary<S>(
  order: Ordered,
  values: ArrayLike<number>,
  membership: Membership,
  selected: Uint8Array,
  grids: readonly (Grid | undefined)[] | undefined,
  summarize: (held: SelectedOrder, last: S | undefined) => S,
): S {
  const held = selectedOrder(order, values, membership, selected, grids);
  const trees = kept.get(order)!.get(membership)!;
  if (trees.summary === undefined || held.changed.includes(1))
    trees.summary = summarize(held, trees.summary as S | undefined);
  return trees.summary as S;
}

/** Words of 32 ranks holding `ranks` ranks. */
function wordsOf(ranks: number): number {
  return (ranks + 31) >> 5;
}

/** Ranks set in a word. */
function bitCount(word: number): number {
  let v = word - ((word >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/**
 * Counts every group again from the bytes: a bit a rank, read in rank
 * order a chunk at a time (`CHUNK`), then each word's count and the tree
 * over them, built in place in O(words). Violins weigh each chunk's
 * selected values as it is read, in rank order.
 */
function rebuild(
  t: Trees,
  { rows, starts }: Ordered,
  values: ArrayLike<number>,
  selected: Uint8Array,
  grids: readonly (Grid | undefined)[] | undefined,
) {
  followWork.rebuilds++;
  const { bits, tree, counts } = t;
  bits.fill(0);
  const gathered = grids ? new Uint32Array(CHUNK) : null;
  for (let g = 0; g + 1 < starts.length; g++) {
    const [start, end] = [starts[g]!, starts[g + 1]!];
    const grid = grids?.[g];
    const weights = grid && new Float64Array(grid.points);
    const touching = grid && new Uint32Array(grid.points);
    for (let from = start; from < end; from += CHUNK) {
      const m = pack(
        rows,
        selected,
        bits,
        from,
        Math.min(end, from + CHUNK),
        grid ? gathered : null,
      );
      if (grid) weighRows(gathered!, m, values, grid, weights!, touching!);
    }
    if (grids) {
      t.weights[g] = weights;
      t.touching[g] = touching;
    }
  }
  const words = tree.length;
  for (let w = 0; w < words; w++) tree[w] = bitCount(bits[w]!);
  // Each node takes its children's sums, which come before it.
  for (let i = 1; i <= words; i++) {
    const parent = i + (i & -i);
    if (parent <= words) tree[parent - 1]! += tree[i - 1]!;
  }
  for (let g = 0; g + 1 < starts.length; g++)
    counts[g] = prefix(t, starts[g + 1]!) - prefix(t, starts[g]!);
}

/**
 * Sets the bits of the selected ranks from `from` to `to`; with
 * `gathered`, lists their rows there, in rank order, saying how many.
 */
function pack(
  rows: Uint32Array,
  selected: Uint8Array,
  bits: Int32Array,
  from: number,
  to: number,
  gathered: Uint32Array | null,
): number {
  let m = 0;
  for (let r = from; r < to; ) {
    const w = r >> 5;
    const end = Math.min(to, (w + 1) << 5);
    let word = 0;
    for (; r < end; r++) {
      const row = rows[r]!;
      const bit = selected[row]!;
      word |= bit << (r & 31);
      if (gathered) {
        gathered[m] = row;
        m += bit;
      }
    }
    bits[w]! |= word;
  }
  return m;
}

/** Weighs the values of the first `m` rows `gathered` on a grid, as `weigh` splits each. */
function weighRows(
  gathered: Uint32Array,
  m: number,
  values: ArrayLike<number>,
  { lo, step, points }: Grid,
  weights: Float64Array,
  touching: Uint32Array,
) {
  for (let k = 0; k < m; k++) {
    const at = (values[gathered[k]!]! - lo) / step;
    const below = Math.max(0, Math.min(points - 2, Math.floor(at)));
    const part = at - below;
    if (1 - part > 0) {
      touching[below]!++;
      weights[below]! += 1 - part;
    }
    if (part > 0) {
      touching[below + 1]!++;
      weights[below + 1]! += part;
    }
  }
}

/** Selects (`sign` 1) or leaves (-1) rank `r`. */
function add(t: Trees, r: number, sign: 1 | -1) {
  const { bits, tree } = t;
  bits[r >> 5]! ^= 1 << (r & 31);
  for (let node = (r >> 5) + 1; node <= tree.length; node += node & -node) tree[node - 1]! += sign;
}

/** How many of the ranks below `r` are selected. */
function prefix(t: Trees, r: number): number {
  const { bits, tree } = t;
  let sum = r & 31 ? bitCount(bits[r >> 5]! & ~(-1 << (r & 31))) : 0;
  for (let node = r >> 5; node > 0; node -= node & -node) sum += tree[node - 1]!;
  return sum;
}

/** The rank of the k-th (from 0) selected rank of all. */
function kth(t: Trees, k: number): number {
  const { bits, tree } = t;
  let [at, left] = [0, k];
  for (let step = 2 ** Math.floor(Math.log2(Math.max(1, tree.length))); step > 0; step >>= 1) {
    const next = at + step;
    if (next <= tree.length && tree[next - 1]! <= left) {
      at = next;
      left -= tree[next - 1]!;
    }
  }
  // Word `at` holds it: its `left`-th set bit.
  let word = bits[at]!;
  for (; left > 0; left--) word &= word - 1;
  return (at << 5) + 31 - Math.clz32(word & -word);
}

/**
 * Splits a value between the two grid points around it (linear binning,
 * as density.ts bins a whole), in or out as `sign` says. A point no
 * positive weight is on any more holds exactly 0, whatever rounding left.
 */
function weigh(t: Trees, g: number, { lo, step, points }: Grid, value: number, sign: 1 | -1) {
  const weights = t.weights[g]!;
  const touching = t.touching[g]!;
  const at = (value - lo) / step;
  const below = Math.max(0, Math.min(points - 2, Math.floor(at)));
  const part = at - below;
  if (1 - part > 0) {
    touching[below]! += sign;
    weights[below] = touching[below] === 0 ? 0 : weights[below]! + sign * (1 - part);
  }
  if (part > 0) {
    touching[below + 1]! += sign;
    weights[below + 1] = touching[below + 1] === 0 ? 0 : weights[below + 1]! + sign * part;
  }
}

/** Group g's selected values by rank. */
function ranked(t: Trees, { rows, starts }: Ordered, values: ArrayLike<number>, g: number) {
  const [start, n] = [starts[g]!, starts[g + 1]! - starts[g]!];
  const length = t.counts[g]!;
  /** Selected ranks before the group's. */
  const before = prefix(t, start);
  const value = (i: number) => values[rows[start + i]!]!;
  /** The local index of the first of the group's values `holds` is false of. */
  const first = (holds: (value: number) => boolean) => {
    let [lo, hi] = [0, n];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (holds(value(mid))) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return {
    length,
    at: (k: number) => (k >= 0 && k < length ? values[rows[kth(t, before + k)]!]! + 0 : undefined),
    below: (bound: number) => prefix(t, start + first((v) => v < bound)) - before,
    above: (bound: number) => length - (prefix(t, start + first((v) => !(v > bound))) - before),
  };
}
