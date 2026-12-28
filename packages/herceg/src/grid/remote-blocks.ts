// Loading blocks of rows, apart from the models that do (remote-base.ts):
// the cache's limits as options, the wait for a jump's scrolling to settle,
// which blocks go past the limits, and how rows not loaded and a source's
// failure read.

import type { GridMessages } from "./messages.ts";
import { later } from "./remote-requests.ts";
import type { BlockList, RemoteBlock, RemoteRevision } from "./remote-types.ts";
import { GridSourceError, type GridSourceErrorCode } from "./source.ts";

/** What a request dropped before it asked the source fails with; its handlers find it no longer wanted. */
export const DROPPED = new Error("Dropped before it was asked");
/** A jump farther than this many blocks waits for scrolling to settle. */
export const JUMP = 2;
/** Requests in flight at once, unless `maxRequests` says. */
const REQUESTS = 2;
/**
 * The most in flight, unless `maxRequests` says, while a grid scrolls faster
 * than those bring rows. Two short of the six connections browsers open to
 * a host over HTTP/1.1, which the page's other requests need too.
 */
const SCROLL_REQUESTS = 4;
/** Milliseconds without a move after which a scroll has ended: more than a slow device's frame. */
export const PAUSE = 120;
/** The answers that say how quickly a source answers: the latest few that took a frame's milliseconds or longer. */
const FRAME = 16;
const LATEST = 16;
/** Rows the DOM grid mounts past the view on each side. */
export const MOUNTED = 10;

/** A new revision of a model's query, before its first answer; the model adds its lists. */
export function newRevision<Q extends RemoteRevision["query"]>(number: number, query: Q) {
  return {
    number,
    token: Object.freeze({ revision: number }),
    query,
    snapshot: null,
    starting: false,
    loading: 0,
    expired: null,
    closed: new Map(),
    holds: 0,
    ended: false,
  };
}

/** Block `index` of `list`, to be asked for. */
export function blockOf<L extends BlockList>(list: L, index: number) {
  return {
    list,
    index,
    state: "loading" as const,
    controller: null,
    asked: performance.now(),
    version: 0,
    used: 0,
    bytes: 0,
    shared: null,
    failure: null,
    code: null,
    away: false,
  };
}

/** Drops a block being asked for. */
export function abort(block: RemoteBlock): void {
  if (block.state !== "loading") return;
  const { list, index, controller } = block;
  const { revision } = list;
  block.state = "aborted";
  block.controller = null;
  if (list.blocks.get(index) === block) list.blocks.delete(index);
  revision.loading--;
  // The request that was to start the snapshot: the next one starts it.
  if (revision.snapshot === null) revision.starting = false;
  // The source's abort listeners may do anything (a new query, another abort).
  if (controller) later(() => controller.abort());
}

/** What a row not loaded shows. */
export type PlaceholderState = "loading" | "failed" | "refused";

/** What a row of `list` not loaded shows: its block's state, or failed where rows of an expired snapshot will not load. */
export function placeholderState(
  block: RemoteBlock | undefined,
  { revision }: BlockList,
): PlaceholderState {
  if (!block) return revision.expired ? "failed" : "loading";
  return block.state === "failed" || block.state === "refused" ? block.state : "loading";
}

/** The version of a placeholder row in `state`: below any loaded block's, and each state's own. */
export function placeholderVersion(state: PlaceholderState): number {
  return state === "loading" ? 0 : state === "failed" ? -1 : -2;
}

/** The first cell's text of a row loading, of one that failed, and of one the source refused on its own. */
export function placeholderText(state: PlaceholderState, words: GridMessages): string {
  return state === "loading"
    ? (words.loading ?? "Loading…")
    : state === "failed"
      ? (words.rowsFailed ?? "Couldn't load rows")
      : (words.notLoaded ?? "Not loaded");
}

/**
 * Blocks refused or not answered whose rows the grid renders again after
 * they left (`rendered(index)` says which it renders) are dropped, so the
 * plan asks for them again; the others not rendered are marked away (one
 * refused is then no longer the grid's refusal, `status.refused`). They are
 * not asked again while they stay in view: a source refuses a window by how
 * far it lies from what it has read, and serves it once the rows before it
 * are read, and one that is down is asked no more than its reader scrolls.
 * Whether any was dropped or went away.
 */
export function returning(
  blocks: Map<number, RemoteBlock>,
  rendered: (index: number) => boolean,
): boolean {
  let changed = false;
  for (const [index, block] of blocks) {
    if (block.code !== "window-refused" && block.code !== "unavailable") continue;
    // Rendered and not away, or away and not rendered: as it was.
    if (rendered(index) !== block.away) continue;
    if (block.away) blocks.delete(index);
    else block.away = true;
    changed = true;
  }
  return changed;
}

/** How a remote grid loads blocks, as its options give it. */
export interface BlockOptions {
  /** Rows a block holds: what one request asks for. 128 by default. */
  blockSize?: number;
  /** Blocks kept besides those the view wants; 16 by default. */
  cachedBlocks?: number;
  /** Bytes of blocks kept besides those in view; 8 MiB by default. */
  cacheBytes?: number;
  /**
   * The most requests in flight at once. By default 2, and up to 4 while
   * the grid scrolls faster than 2 can bring rows, for a source that
   * answers more at once as quickly.
   */
  maxRequests?: number;
  /**
   * Whether a block is asked for before it comes into view: the next one
   * the way the grid last scrolled, down at first, and in a remote pivot
   * across too. With false, blocks are asked for once they are in view, or
   * hold the focused row. Exports read as they always do. Changes through
   * the model's `update`. @default true
   */
  ahead?: boolean;
  /**
   * Milliseconds a jump (a scrollbar dragged far) waits for the scrolling to
   * settle before asking for rows, and never more than three times as long
   * while it goes on; 50 by default, 0 to ask at once. In a remote pivot,
   * also how long any scroll sideways must have rested before the grid asks
   * for the keys it brought into view, however long it goes on.
   */
  settleDelay?: number;
}

/** The options checked, with their defaults. */
export interface BlockLimits extends Required<BlockOptions> {
  /** The most requests in flight while the grid scrolls faster than `maxRequests` of them answer. */
  readonly scrollRequests: number;
}

/** The limits `options` give. */
export function blockLimits(options: BlockOptions, surface: string): BlockLimits {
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
    maxRequests: positive(options.maxRequests, REQUESTS, "maxRequests"),
    scrollRequests: options.maxRequests ?? SCROLL_REQUESTS,
    ahead: aheadOf(options.ahead, surface),
    settleDelay,
  };
}

/** Whether blocks are read `ahead`, as an option gives it: by default they are. */
export function aheadOf(ahead: unknown = true, surface: string): boolean {
  if (typeof ahead !== "boolean")
    throw new TypeError(`${surface} ahead: expected true or false; received ${ahead}`);
  return ahead;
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
 * How fast the view scrolls, how long answers take, and how many at once
 * take no longer: what says how far ahead to read, and with how many requests.
 */
export class Pace {
  #row = 0;
  #at = Number.NEGATIVE_INFINITY;
  /** Rows a millisecond of the last move, negative up, and the slower of the last two, as one step is no scrolling. */
  #moved = 0;
  #speed = 0;
  /** Milliseconds answers take, the latest weighing most, and what the latest took. */
  #answer = 0;
  readonly #latest: number[] = [];
  #spare = 0;

  /** Takes in the first row in view now; a jump there is no scrolling. */
  follow(row: number, jumped: boolean): void {
    const now = performance.now();
    const since = now - this.#at;
    const paused = since >= PAUSE;
    if (row === this.#row && !paused) return;
    const moved = jumped || paused ? 0 : (row - this.#row) / Math.max(since, 1);
    const last = this.#moved;
    this.#speed = moved * last <= 0 ? 0 : Math.abs(moved) < Math.abs(last) ? moved : last;
    this.#moved = moved;
    this.#row = row;
    this.#at = now;
  }

  /** Takes in that an answer took `ms`; `full` where as many requests were in flight as may be. */
  answered(ms: number, full: boolean): void {
    const took = this.#bounded(ms);
    this.#answer = this.#answer < FRAME ? took : (this.#answer + took) / 2;
    // An answer within a frame came from a cache: the others take no less for it.
    if (ms >= FRAME && this.#latest.push(ms) > LATEST) this.#latest.shift();
    if (full) this.#spare++;
    this.#queued();
  }

  /** Takes in that a request was given up after `ms`: an answer takes that long at least. */
  gaveUp(ms: number): void {
    this.#answer = Math.max(this.#answer, this.#bounded(ms));
    this.#queued();
  }

  get #quickest(): number {
    return Math.min(...this.#latest);
  }

  /** One that takes far longer than others (a packet lost) says little of the next. */
  #bounded(ms: number): number {
    return Math.min(ms, 4 * this.#quickest);
  }

  /**
   * Answers that wait on one another (a slow line, a server working on one
   * at a time) come no sooner for asking more at once.
   */
  #queued() {
    if (this.#answer > 1.5 * this.#quickest) this.#spare = 0;
  }

  /** Requests in flight, besides those `maxRequests` says, that the source answers as quickly as fewer. */
  get spare(): number {
    return this.#spare;
  }

  /** Rows the view scrolls while a request is answered, negative up. */
  get reach(): number {
    return Math.round(this.#speed * this.#answer);
  }
}

/**
 * Which of the blocks kept outside the view go, farthest from it first
 * (then those used longest ago), so that those kept are within the
 * cache's limits.
 */
export function evicted(
  kept: { block: RemoteBlock; distance: number }[],
  { cachedBlocks, cacheBytes }: BlockLimits,
): RemoteBlock[] {
  kept.sort((a, b) => a.distance - b.distance || b.block.used - a.block.used);
  let total = 0;
  const counted = new Set<RemoteBlock["shared"]>();
  const past = kept.findIndex(({ block: { bytes, shared } }, i) => {
    total += bytes + (counted.has(shared) ? 0 : (shared?.bytes ?? 0));
    counted.add(shared);
    return i >= cachedBlocks || total > cacheBytes;
  });
  return past < 0 ? [] : kept.slice(past).map(({ block }) => block);
}

/**
 * A failure as a `GridSourceError` (the source's own, or "unavailable"),
 * and its code. Reading it runs the source's code (getters), which may
 * throw, or change the model: callers read it before they change anything.
 */
export function failureOf(error: unknown): {
  readonly failure: GridSourceError;
  readonly code: GridSourceErrorCode;
} {
  let words = "The source failed";
  try {
    const said =
      error instanceof Error ? String(error.message ?? "") : `${words}: ${String(error)}`;
    if (error instanceof GridSourceError) return { failure: error, code: error.code };
    words = said;
  } catch {
    // It cannot be read: a plain failure stands in for it.
  }
  const code = "unavailable";
  return { failure: new GridSourceError(code, words), code };
}
