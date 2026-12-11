// What remote grid models share of loading blocks of rows (remote.ts's
// record and group lists, remote-pivot.ts's pivot rows): the cache's
// limits as options, the wait for a jump's scrolling to settle, the blocks
// a view wants, and how a source's failure reads.

import { GridSourceError } from "./source.ts";

/** What a request dropped before it asked the source fails with; its handlers find it no longer wanted. */
export const DROPPED = new Error("Dropped before it was asked");
/** A jump farther than this many blocks waits for scrolling to settle. */
export const JUMP = 2;
/** Rows the DOM grid mounts past the view on each side. */
export const MOUNTED = 10;
/** The first cell's text of a row loading, and of one that failed. */
export const LOADING = "Loading…";
export const FAILED = "Couldn't load rows";

/** How a remote grid loads blocks, as its options give it. */
export interface BlockOptions {
  /** Rows a block holds: what one request asks for. 128 by default. */
  blockSize?: number;
  /** Blocks kept besides those the view wants; 16 by default. */
  cachedBlocks?: number;
  /** Bytes of blocks kept besides those in view; 8 MiB by default. */
  cacheBytes?: number;
  /** Requests in flight at once; 2 by default. */
  maxRequests?: number;
  /**
   * Milliseconds a jump (a scrollbar dragged far) waits for the scrolling to
   * settle before asking for rows, and never more than three times as long
   * while it goes on; 50 by default, 0 to ask at once.
   */
  settleDelay?: number;
}

/** The options checked, with their defaults. */
export function blockLimits(options: BlockOptions, surface: string): Required<BlockOptions> {
  const positive = (value: number | undefined, fallback: number, what: string) => {
    const n = value ?? fallback;
    if (!(Number.isInteger(n) && n > 0))
      throw new RangeError(`A ${surface}'s ${what} must be a positive integer, not ${n}`);
    return n;
  };
  const settleDelay = options.settleDelay ?? 50;
  if (!(Number.isFinite(settleDelay) && settleDelay >= 0))
    throw new RangeError(
      `${surface} settleDelay: expected 0 or more milliseconds; received ${settleDelay}`,
    );
  return {
    blockSize: positive(options.blockSize, 128, "blockSize"),
    cachedBlocks: positive(options.cachedBlocks, 16, "cachedBlocks"),
    cacheBytes: positive(options.cacheBytes, 8 * 2 ** 20, "cacheBytes"),
    maxRequests: positive(options.maxRequests, 2, "maxRequests"),
    settleDelay,
  };
}

/** The rows in view, `[first, last)`, of `length` rows of `height` scrolled to `top`. */
export function rowsInView(
  top: number,
  viewport: number,
  height: number,
  length: number,
): { first: number; last: number } {
  const first = Math.min(Math.floor(top / height), Math.max(0, length - 1));
  const last = Math.min(length, Math.max(first + 1, Math.ceil((top + viewport) / height)));
  return { first, last };
}

/**
 * The wait after a jump (a scrollbar dragged far): requests wait until the
 * rows in view have stayed `delay` ms (other changes meanwhile, an answer
 * or a resize, do not restart the wait), but no longer than three times
 * that from the jump, and never past a move of the focus. `plan` is called
 * as each wait ends.
 */
export class Settling {
  readonly #delay: number;
  readonly #plan: () => void;
  #deferred: { since: number; timer: ReturnType<typeof setTimeout> | null; first: number } | null =
    null;

  constructor(delay: number, plan: () => void) {
    this.#delay = delay;
    this.#plan = plan;
  }

  /** Whether requests wait: after a jump (`far`) to rows from `first`, unless the focus moved (`focused`). */
  waits(far: boolean, first: number, focused: boolean): boolean {
    const settle = this.#delay;
    const deferred = this.#deferred;
    const now = Date.now();
    // Each wait ends by the deadline, three times `settle` from the jump.
    const wait = () => {
      const pending = this.#deferred!;
      if (pending.timer) clearTimeout(pending.timer);
      pending.timer = setTimeout(
        () => {
          if (this.#deferred) this.#deferred.timer = null;
          this.#plan();
        },
        Math.max(0, Math.min(settle, pending.since + 3 * settle - Date.now())),
      );
    };
    if (deferred && !focused && now - deferred.since < 3 * settle) {
      // Still scrolling: wait again. The wait over, or another change: go on waiting or ask.
      if (first !== deferred.first) {
        deferred.first = first;
        wait();
        return true;
      }
      if (deferred.timer) return true;
    }
    if (deferred) {
      if (deferred.timer) clearTimeout(deferred.timer);
      this.#deferred = null;
      return false;
    }
    if (!far || focused || settle === 0) return false;
    this.#deferred = { since: now, timer: null, first };
    wait();
    return true;
  }

  /** Ends a wait: a new query is asked for at once. */
  stop(): void {
    if (this.#deferred?.timer) clearTimeout(this.#deferred.timer);
    this.#deferred = null;
  }
}

/**
 * Which of the blocks kept outside the view go, farthest from it first
 * (then those used longest ago), so that no more than `blocks` are kept
 * and their bytes are within `bytes`.
 */
export function evicted<B extends { readonly used: number; readonly bytes: number }>(
  kept: { block: B; distance: number }[],
  { blocks, bytes }: { blocks: number; bytes: number },
): B[] {
  let held = kept.length;
  let total = kept.reduce((sum, { block }) => sum + block.bytes, 0);
  if (held <= blocks && total <= bytes) return [];
  kept.sort((a, b) => b.distance - a.distance || a.block.used - b.block.used);
  const going: B[] = [];
  for (const { block } of kept) {
    if (held <= blocks && total <= bytes) break;
    going.push(block);
    held--;
    total -= block.bytes;
  }
  return going;
}

/** A failure as a `GridSourceError`: the source's own, or "unavailable". */
export function sourceError(error: unknown): GridSourceError {
  return error instanceof GridSourceError
    ? error
    : new GridSourceError(
        "unavailable",
        error instanceof Error ? error.message : `The source failed: ${String(error)}`,
      );
}
