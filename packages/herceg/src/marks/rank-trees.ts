// What a store's selection holds of each group of a distribution's
// values (box plots, boxen marks, violins), kept so that a brush step
// costs the rows it changed, not a pass over every group's rows. The whole
// summary orders each group's rows by value once (distribution.ts); each
// row's rank in that order is kept once per order (4 B a row, which every
// channel shares), and per channel a Fenwick tree over each group's ranks
// counts the selected ones (4 B a row), so the k-th selected value of a
// group, how many selected values lie below a value, and with them the
// quartiles, whiskers, letter values, and outliers of the selected values
// take O(log n) each. Violins also keep the selected values' weights on
// their whole's density grid (at most 512 points a group), moved by two
// points per row. Followed by the membership's changes (selection-changes.ts);
// part of the selection followers' chunk (selection-followers.ts).

import type { RankedValues } from "../data/quantile.ts";
import type { Membership } from "../model/memberships.ts";
import { changesOf, counted, type Follower, followWork } from "./selection-changes.ts";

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
  /** Group g's Fenwick tree in `tree[starts[g]]` to `tree[starts[g + 1]]`, node i (from 1) at `starts[g] + i - 1`. */
  readonly tree: Uint32Array;
  readonly counts: Uint32Array;
  changed: Uint8Array;
  readonly grids: readonly (Grid | undefined)[] | undefined;
  /** Per group: the selected values' weights on its grid, and how many positive weights each point holds. */
  readonly weights: (Float64Array | undefined)[];
  readonly touching: (Uint32Array | undefined)[];
  /** What `selectedSummary` made of them last. */
  summary?: unknown;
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
      tree: new Uint32Array(rows.length),
      counts: new Uint32Array(groups),
      changed: new Uint8Array(groups),
      grids,
      weights: [],
      touching: [],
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
          add(t, starts[g]!, starts[g + 1]! - starts[g]!, r - starts[g]!, sign);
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

/** Rows a rebuild gathers before weighing their values. */
const GATHERED = 4096;

/** Counts every group again from the bytes, building each tree in one pass. */
function rebuild(
  t: Trees,
  { rows, starts }: Ordered,
  values: ArrayLike<number>,
  selected: Uint8Array,
  grids: readonly (Grid | undefined)[] | undefined,
) {
  followWork.rebuilds++;
  const { tree, counts } = t;
  // Selected rows, gathered a chunk at a time without a branch a row; only
  // theirs of the values are read.
  const gathered = grids && new Uint32Array(GATHERED);
  for (let g = 0; g + 1 < starts.length; g++) {
    const [start, n] = [starts[g]!, starts[g + 1]! - starts[g]!];
    let count = 0;
    const grid = grids?.[g];
    if (grid && gathered) {
      const { lo, step, points } = grid;
      const weights = new Float64Array(points);
      const touching = new Uint32Array(points);
      for (let from = 0; from < n; from += GATHERED) {
        let m = 0;
        for (let i = from, end = Math.min(n, from + GATHERED); i < end; i++) {
          const row = rows[start + i]!;
          const bit = selected[row]!;
          tree[start + i] = bit;
          gathered[m] = row;
          m += bit;
        }
        count += m;
        // Split as `weigh` splits each.
        for (let i = 0; i < m; i++) {
          const at = (values[gathered[i]!]! - lo) / step;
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
      t.weights[g] = weights;
      t.touching[g] = touching;
    } else {
      for (let i = 0; i < n; i++) {
        const bit = selected[rows[start + i]!]!;
        tree[start + i] = bit;
        count += bit;
      }
    }
    // Each node takes its children's sums, which come before it: O(n).
    for (let i = 1; i <= n; i++) {
      const parent = i + (i & -i);
      if (parent <= n) tree[start + parent - 1]! += tree[start + i - 1]!;
    }
    counts[g] = count;
  }
}

/** Adds `sign` at local index `i` of the tree of `n` nodes from `start`. */
function add(t: Trees, start: number, n: number, i: number, sign: 1 | -1) {
  const tree = t.tree;
  for (let node = i + 1; node <= n; node += node & -node) tree[start + node - 1]! += sign;
}

/** How many of the first `i` of a group's ranks are selected. */
function prefix(tree: Uint32Array, start: number, i: number): number {
  let sum = 0;
  for (let node = i; node > 0; node -= node & -node) sum += tree[start + node - 1]!;
  return sum;
}

/** The local index of the k-th (from 0) selected rank of a group's tree of `n` nodes from `start`. */
function kth(tree: Uint32Array, start: number, n: number, k: number): number {
  let at = 0;
  let left = k;
  for (let step = 2 ** Math.floor(Math.log2(Math.max(1, n))); step > 0; step >>= 1) {
    const next = at + step;
    if (next <= n && tree[start + next - 1]! <= left) {
      at = next;
      left -= tree[start + next - 1]!;
    }
  }
  return at;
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
  const { tree } = t;
  const length = t.counts[g]!;
  const value = (i: number) => values[rows[start + i]!]!;
  /** The local index of the first of the group's values `before` holds false of. */
  const first = (before: (value: number) => boolean) => {
    let [lo, hi] = [0, n];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (before(value(mid))) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return {
    length,
    at: (k: number) => (k >= 0 && k < length ? value(kth(tree, start, n, k)) : undefined),
    below: (bound: number) =>
      prefix(
        tree,
        start,
        first((v) => v < bound),
      ),
    above: (bound: number) =>
      length -
      prefix(
        tree,
        start,
        first((v) => !(v > bound)),
      ),
  };
}
