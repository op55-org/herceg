// Which of the targets near the pointer is read. Distances that should
// tie differ by rounding. In 2D, points are placed in 32-bit floats, whose
// rounding is about the pixel's size: targets within `TIE` of the least
// distance found are at one distance, and of those the one painted last is
// on top (`Nearest`). Along an axis, observations are placed in doubles,
// whose rounding grows with the numbers mapped, not with the pixel: two
// distances tie where they differ by at most `TIE_RATIO` of the nearer,
// and of ties the earliest is read (`earliest`). Searches hand every target
// within `limit` to them; `settle` and `earliest` run a search, and again
// where the first could not tell.

import type { Hit, Mark } from "../marks/mark.ts";
import { litOverSeries } from "../marks/mark.ts";
import { placeAt, rowOf, type Series } from "../marks/series.ts";
import type { PositionScale } from "../scale/scale.ts";

/** Pixels apart that distances to the pointer tie within, in 2D. */
export const TIE = 1e-3;

/**
 * Along an axis, the share of the nearer of two distances to the pointer
 * that they tie within. It covers the rounding of mapping values to pixels
 * wherever two points stand more than about 1e-8 px apart (2,000 px of a
 * linear axis), and ties a pointer only within 1/20,000 of the distance
 * from a midpoint.
 */
const TIE_RATIO = 1e-4;

/**
 * Of targets taken in paint order (marks, series in theirs, rows as
 * visited), the one on top of the nearest: later marks and series over
 * earlier ones; in a series, the order `over` says of two positions, or
 * the later row; highlighted rows over the others, of their series or
 * their mark's (`litOverSeries`). Ties are settled as targets come; where
 * a nearer target leaves the winner behind, targets passed over before it
 * may still tie, and `passed` says how near they were.
 */
export class Nearest {
  best: Hit | undefined;
  #mark: Mark | undefined;
  #lit = 0;
  /** The least distance of the targets taken, or of all of them when known. */
  least: number;
  /** The least distance of targets taken before the winner was last left behind. */
  passed = Infinity;

  constructor(least = Infinity) {
    this.least = least;
  }

  /** How far targets may be and still tie with the nearest. */
  get limit(): number {
    return this.least + TIE;
  }

  /** Takes `hit`, a target of `mark`: `lit` when its row is highlighted; `over`, the order its series' positions paint in. */
  take(hit: Hit, mark: Mark, lit = 0, over?: (a: number, b: number) => boolean): void {
    if (hit.distance > this.limit) return;
    const best = this.best;
    if (hit.distance < this.least) {
      if (best && best.distance > hit.distance + TIE) {
        this.passed = this.least;
        this.least = hit.distance;
        this.#win(hit, mark, lit);
        return;
      }
      this.least = hit.distance;
    }
    if (this.#over(hit, mark, lit, over)) this.#win(hit, mark, lit);
  }

  /** Whether `hit` paints over the winner: a later mark's, or as `take` says within one. */
  #over(hit: Hit, mark: Mark, lit: number, over?: (a: number, b: number) => boolean): boolean {
    const best = this.best;
    if (!best || mark !== this.#mark) return true;
    const same = hit.series === best.series;
    if (same && over) return over(hit.position, best.position);
    const ranked = lit !== this.#lit && (same || litOverSeries(mark));
    return ranked ? lit > this.#lit : !same || hit.position > best.position;
  }

  #win(hit: Hit, mark: Mark, lit: number): void {
    this.best = hit;
    this.#mark = mark;
    this.#lit = lit;
  }
}

/**
 * The target on top of the nearest that `search` hands its `Nearest`:
 * searched again, knowing the least distance, only where targets passed
 * over before the winner was left behind may tie with it.
 */
export function settle(search: (found: Nearest) => void): Hit | undefined {
  const found = new Nearest();
  search(found);
  if (found.passed > found.limit) return found.best;
  const settled = new Nearest(found.least);
  search(settled);
  return settled.best;
}

/**
 * Hands a position found along an axis to `earliest`: its distance from
 * the pointer on screen, and its value along the axis. Says whether it is
 * the winner so far. The winner is always the first taken at its value
 * (those after it there are as near), so a search can choose among those
 * itself (the keyboard does, by the distance across).
 */
export type TakeEarliest = (position: number, distance: number, value: number) => boolean;

/**
 * Of the positions `search` hands `take`, the one an inspection reads; -1
 * for none. The nearest on screen, those within `TIE_RATIO` of the least
 * distance tied, and of ties the earliest (the least value along the
 * axis), the first taken of those at one value. Ties are settled as
 * positions come; `limit` says how far a position may be and still tie,
 * from `least` on where the search will hand a position that near (the
 * nearer of a sorted series' two around the pointer), so that it walks no
 * farther. As `settle` does, the search runs again, knowing the least
 * distance, only where positions passed over before the winner was left
 * behind may tie with it.
 */
export function earliest(
  search: (take: TakeEarliest, limit: () => number) => void,
  least = Infinity,
): number {
  // The limit only shrinks as nearer positions come, so the second pass's holds for the first.
  const limit = () => least * (1 + TIE_RATIO);
  for (let again = false; ; again = true) {
    // The winner, its distance, and its value.
    let best = -1;
    let passed = Infinity;
    let near = Infinity;
    let early = Infinity;
    search((position, distance, value) => {
      if (!(distance <= limit())) return false;
      // A nearer one leaving the winner behind wins; else the earlier of ties.
      let wins = value < early;
      if (distance < least) {
        if (near > distance * (1 + TIE_RATIO)) {
          wins = true;
          passed = least;
        }
        least = distance;
      }
      if (wins) {
        best = position;
        near = distance;
        early = value;
      }
      return wins;
    }, limit);
    if (again || best < 0 || passed > limit()) return best;
  }
}

/** Where `s` places its positions along `axis`, as `placeAt` does, for reading many. */
export function placing(s: Series, axis: "x" | "y"): (k: number) => number {
  const { [axis]: values, rows } = s;
  if (s.places?.[axis]) return (k) => placeAt(s, axis, rowOf(s, k));
  return rows ? (k) => values[rows[k]!]! : (k) => values[k]!;
}

/**
 * Scans a series in no order along `axis` for what is near `pixel` on
 * `scale`: hands `visit` each position placed within `limit()` pixels of
 * it once, and where, and some farther ones. Over categories, each scan
 * reaches farther than the last, until the limit, which lessens as nearer
 * ones are found, is within its reach: in one scan of rows in order of
 * place, each up to the pointer would be nearer than the last. Other
 * scales are scanned once, as their values are not told by a reach of
 * pixels exactly (logarithms), or not cheaply (breaks).
 */
export function visitNear(
  s: Series,
  axis: "x" | "y",
  scale: PositionScale,
  pixel: number,
  limit: () => number,
  visit: (k: number, place: number) => void,
): void {
  const at = placing(s, axis);
  if (scale.type !== "band") {
    for (let k = 0; k < s.length; k++) visit(k, at(k));
    return;
  }
  /** The places within `pixels` of the pointer, and half a pixel more, for rounding. */
  const around = (pixels: number): [number, number] => {
    const [a, b] = [scale.invert(pixel - pixels - 0.5), scale.invert(pixel + pixels + 0.5)];
    // A scale of no length draws every value at one place.
    return a < b ? [a, b] : b < a ? [b, a] : [-Infinity, Infinity];
  };
  // The places every row of was visited: the last scan's, whose limit stayed out of its reach.
  let [seenFrom, seenTo] = [Infinity, -Infinity];
  for (let reach = 8; ; reach = reach < 4096 ? reach * 8 : Infinity) {
    let within = Math.min(limit(), reach);
    let [from, to] = around(within);
    const [first, last] = [from, to];
    for (let k = 0; k < s.length; k++) {
      const place = at(k);
      if (!(place >= from && place <= to) || (place >= seenFrom && place <= seenTo)) continue;
      visit(k, place);
      const next = Math.min(limit(), reach);
      if (next === within) continue;
      within = next;
      [from, to] = around(within);
    }
    if (limit() <= reach) return;
    [seenFrom, seenTo] = [first, last];
  }
}
