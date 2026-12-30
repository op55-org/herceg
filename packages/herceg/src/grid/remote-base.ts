// What the models of remote grids share (remote.ts's records and groups,
// remote-pivot.ts's rows of a pivot). Each query, or refresh, is a revision
// of the model, read from one snapshot of the source: its first answer
// starts the snapshot, which later requests name. A revision holds lists of
// rows (a pivot's one list; the query's rows or groups, and those of each
// group expanded), each loaded in blocks of `blockSize` rows. A pivot has a
// list for each block of its keys across, of the same rows, side by side
// (`Beside`). The base asks
// for the blocks the view needs, keeps as many as the cache holds, and says
// what they are doing; the models say which list and place a row is of,
// what a request asks, and what an answer means.
//
// A selection the model makes of its own query (every row, or a group's, or
// a pivot row's records) is a condition the source reads. The model keeps
// what it was made of (its scope), to show those rows selected without
// reading the condition.

import type { GroupKey } from "../data/groups.ts";
import type { Schema } from "../data/table.ts";
import {
  BaseGridModel,
  type GridDisplay,
  type GridPresentation,
  type GridSettings,
} from "./base.ts";
import { groupingId } from "./group-keys.ts";
import { type GridQuery, type GridSchema, schemaFields } from "./query.ts";
import {
  abort,
  aheadOf,
  type BlockLimits,
  type BlockOptions,
  blockLimits,
  DROPPED,
  evicted,
  failureOf,
  JUMP,
  MOUNTED,
  PAUSE,
  Pace,
  returning,
  rowsInView,
  Settling,
} from "./remote-blocks.ts";
import type { RemoteGridMessage, RemoteGridStatus } from "./remote-model-types.ts";
import { later } from "./remote-requests.ts";
import {
  matchingSelection,
  type RemoteSelection,
  type RemoteSelectionChange,
  type RemoteSelectionStore,
  remoteSelectionStore,
} from "./remote-selection.ts";
import type { BlockList, RemoteBlock, RemoteRevision, Scope } from "./remote-types.ts";
import { type GridSource, GridSourceError } from "./source.ts";

/** The options every remote model takes. */
interface RemoteOptions<S extends Schema> extends GridSettings, BlockOptions {
  source: GridSource<S>;
  selectionStore?: RemoteSelectionStore;
  channel?: string;
}

/** The levels a query's rows are grouped by: its groups, or a pivot's keys down. */
const levelsOf = (query: GridQuery) => query.group?.by ?? query.pivot?.by ?? [];

/** Which grouping a query makes, on its calendar: what expansion, scopes, and lengths hold for. */
export const groupingOf = (query: GridQuery): string => groupingId(levelsOf(query), query);

const slotOf = (list: BlockList, index: number) => `${list.id}\u0000${index}`;

/** The lists the view needs of a model whose rows each lie in several, side by side (a pivot's, by its keys across). */
export interface Beside {
  /** Those of the columns in view. */
  readonly view: readonly BlockList[];
  /** That of the focused cell, and the row to ask for it through: a key's total comes with any row; -1 for none. */
  readonly focused: readonly BlockList[];
  readonly row: number;
  /** After a scroll sideways, the one coming next if it is near, read in place of rows ahead; null after any other. */
  readonly ahead: readonly BlockList[] | null;
  /** Those whose requests under way go on: in view, or next to one that is. */
  readonly near: readonly BlockList[];
  /** Those of the columns the DOM grid mounts. */
  readonly mounted: readonly BlockList[];
}

/** `S` is the source's schema, `C` that of the grid's columns (generated ones name no field of it). */
export abstract class RemoteModel<
  S extends Schema = Schema,
  C extends Schema = S,
> extends BaseGridModel<C> {
  readonly source: GridSource<S>;
  readonly schema: GridSchema<S>;
  readonly selectionStore: RemoteSelectionStore;
  readonly channel: string;
  readonly blockSize: number;
  readonly #limits: BlockLimits;
  protected readonly settleDelay: number;
  protected disposed = false;
  #message: RemoteGridMessage | null = null;
  /** The last failure, which may be of the totals; the last of the rows; and the last of a block. */
  protected error: Error | null = null;
  protected rowsError: Error | null = null;
  #blockError: Error | null = null;
  /** Counts changes of what the rows show, compared with the last display. */
  protected arrangement = 0;
  #seenArrangement = -1;
  #seenRevision = -1;
  #versions = 0;
  #ticks = 0;
  #planned = false;
  /** A jump waiting for scrolling to settle. */
  readonly #settling: Settling;
  /** The rows last wanted, for telling a jump from scrolling, and their blocks, which the cache keeps. */
  #wantedFirst = 0;
  #wantedLast = 0;
  /** The focused cell; undefined before the first plan, which never waits. */
  #wantedFocus: string | null | undefined;
  #wantedDown = true;
  #pace = new Pace();
  /** Plans once more as a scroll read far ahead of ends: no move tells that it has. */
  #resting: ReturnType<typeof setTimeout> | undefined;
  /** The most bytes a block of the query has held. */
  #largest = 0;
  #working: ReadonlySet<string> = new Set();
  /** Blocks further ahead than the next, nearest first, wanted while the grid scrolls fast: the cache counts them, and keeps them first. */
  #ahead: readonly string[] = [];
  /** The blocks of the rows the DOM grid renders, as the last plan saw them: refused ones are asked again as they come back. */
  #rendered: ReadonlySet<string> = new Set();
  #scope: Scope | null = null;
  /** The scope the selection being published is to have, and the channel's version it then is. */
  #pending: { readonly scope: Omit<Scope, "selection">; readonly version: number } | null = null;

  constructor(options: RemoteOptions<S>, surface: string) {
    // Field displays' rules naming tables match a remote grid's source by its name.
    const { schema } = options.source;
    super(options, surface, schema.source, schemaFields(schema).clock);
    const { source } = options;
    this.source = source;
    this.schema = source.schema;
    const selection = options.selectionStore ?? remoteSelectionStore(this.schema);
    if (selection.schema.source !== this.schema.source)
      throw new Error(
        `${surface} selectionStore: the store is of another source; give a store of the grid's source`,
      );
    this.selectionStore = selection;
    this.channel = options.channel ?? "grid-rows";
    this.#limits = blockLimits(options, surface);
    this.blockSize = this.#limits.blockSize;
    this.settleDelay = this.#limits.settleDelay;
    // Bound, not an arrow, as the listeners below are.
    this.#settling = new Settling(this.settleDelay, this.plan.bind(this));
  }

  /** Follows the selection store and asks for the rows in view from here on: the model is made. */
  protected connect(): void {
    // Rows wanted are asked for once whatever changed has settled. Bound, not
    // an arrow: an arrow's `this` would be shared with the store's listener
    // below, which must hold the model only weakly.
    this.subscribe(this.#schedule.bind(this));
    const ref = new WeakRef(this);
    const changed = ({ channel, selection, revision }: RemoteSelectionChange) => {
      const model = ref.deref();
      if (!model) return stop();
      if (channel === model.channel) model.heardSelection(selection, revision);
      model.selectionChanged();
      model.notify();
    };
    const stop = this.selectionStore.subscribe(changed);
    this.stopWith(stop);
    this.#schedule();
  }

  /**
   * Changes how the grid presents its rows (see `BaseGridModel.update`), and
   * `ahead`: undefined restores its default. Blocks asked for ahead before
   * it is turned off are kept.
   */
  override update(options: GridPresentation<C> & { ahead?: boolean | undefined }): void {
    if (typeof options !== "object" || options === null || !("ahead" in options)) {
      super.update(options);
      return;
    }
    const { ahead, ...rest } = options;
    const before = this.#limits.ahead;
    // Before the model's listeners hear, whose own change to it comes after this one.
    this.#limits.ahead = aheadOf(ahead, this.settings.surface);
    try {
      super.update(rest);
    } catch (error) {
      this.#limits.ahead = before;
      throw error;
    }
    if (this.#limits.ahead !== before) this.#schedule();
  }

  protected override get updatable(): string {
    return "fields, scales, encode, totalsLabel, messages, totals, or ahead";
  }

  // For the models

  /** The query's answer shown, as far as it is read. */
  protected abstract get active(): RemoteRevision;

  /**
   * The list to ask for the row at `rowIndex`, its place there, and how many
   * rows from it on are known to be the list's next places.
   */
  protected abstract placeOf(rowIndex: number): { list: BlockList; ordinal: number; run: number };

  /** The rows to plan requests for: those that show, or as many as are known where a new query's wait for its rows. */
  protected reached(): number {
    return this.current().length;
  }

  /** Ends a wait for a new query's rows, of which those from `first` to `last` are to be in view, if it is over; whether it did. */
  protected arrived(_first: number, _last: number): boolean {
    return false;
  }

  /** The lists the view needs, asked as requests are planned, where rows lie in several; null where each is of one. */
  protected beside(): Beside | null {
    return null;
  }

  /** Whether blocks of `list` may be asked for now (a pivot's wait while its grid scrolls sideways). */
  protected ready(_list: BlockList): boolean {
    return true;
  }

  /** How far `list` is beside those in view, in rows, for the cache. */
  protected aside(_list: BlockList): number {
    return 0;
  }

  /** The row index of place `ordinal` of `list`. */
  protected abstract indexIn(list: BlockList, ordinal: number): number;

  /** Asks for block `index` of `list` (see `load`). */
  protected abstract request(list: BlockList, index: number): void;

  /** Lets go of what the model keeps besides the blocks, as it is disposed. */
  protected close(): void {}

  /**
   * What else `retry` asks again: failed blocks are asked for in the next
   * plan. With `unanswered`, only what the source did not answer.
   */
  protected retried(_unanswered: boolean): void {}

  /** Reads the query again from a new snapshot, for data that changed where it lives. */
  abstract refresh(): void;

  // Status

  /** Asks again for the blocks that failed; after a snapshot expired, or a first answer failed, refreshes. */
  retry(): void {
    const revision = this.active;
    const blocks = [...this.#blocks(revision)];
    const some = (state: RemoteBlock["state"]) => blocks.some((block) => block.state === state);
    // Without a snapshot, a failure leaves nothing to read on from: read the
    // query again. A window refused on its own stays refused while in view,
    // so beside one the failed windows are asked again in place.
    if (
      revision.expired !== null ||
      (revision.snapshot === null && !revision.starting && some("failed") && !some("refused"))
    ) {
      this.refresh();
      return;
    }
    for (const block of blocks) if (block.state === "failed") block.list.blocks.delete(block.index);
    this.error = this.rowsError = this.#blockError = null;
    this.retried(false);
    this.changed();
  }

  /**
   * Asks again for what the source did not answer ("unavailable"), as the
   * page comes back online; what it answered wrongly stays failed.
   * @internal
   */
  reconnected(): void {
    const { expired } = this.active;
    if (expired !== null) return;
    for (const { state, code, list, index } of [...this.#blocks(this.active)])
      if (state === "failed" && code === "unavailable") list.blocks.delete(index);
    this.#recovered();
    this.retried(true);
    this.changed();
  }

  /** What the model last said of a command it refused (a range over rows not loaded, too many groups expanded). */
  get message(): RemoteGridMessage | null {
    return this.#message;
  }

  protected say(text: string): void {
    this.#message = { text, count: (this.#message?.count ?? 0) + 1 };
    this.notify();
  }

  /** What the blocks are doing (see `RemoteGridStatus`). */
  protected blockStatus(): Omit<RemoteGridStatus, "total" | "estimate" | "totals"> {
    const revision = this.active;
    let failed = 0;
    let blocks = 0;
    let bytes = 0;
    let refused: RemoteBlock | null = null;
    let refusing = false;
    for (const block of this.#blocks(revision)) {
      if (block.state === "failed") failed++;
      if (block.state === "refused") {
        refusing = true;
        // The refusal shown is of a window among the rows rendered.
        if (!block.away && !(refused && refused.used > block.used)) refused = block;
      }
      if (block.state === "loaded") {
        blocks++;
        bytes += block.bytes;
      }
    }
    // An expired snapshot is the grid's failure until a refresh, whatever
    // failed after; while rows show failed, theirs is, as the notice says.
    const error = revision.expired ?? ((failed > 0 && this.rowsError) || this.error);
    return {
      loading: revision.loading,
      // Not while the windows asked for were refused, nothing else in flight.
      starting: revision.snapshot === null && !error && (revision.starting || !refusing),
      failed,
      error,
      refused: refused?.failure ?? null,
      blocks,
      bytes,
    };
  }

  /** What an answer not there yet is: on its way, or failed with the snapshot it was to come from. */
  protected get awaited(): "loading" | "failed" {
    const { expired, snapshot } = this.active;
    return expired !== null || (this.error !== null && snapshot === null) ? "failed" : "loading";
  }

  // Blocks

  *#blocks(revision: RemoteRevision): Iterable<RemoteBlock> {
    for (const list of revision.lists.values()) yield* list.blocks.values();
    for (const list of revision.closed.values()) yield* list.blocks.values();
  }

  /** A block's rows were read: the cache drops those read longest ago first. */
  protected touch(block: RemoteBlock): void {
    block.used = ++this.#ticks;
  }

  /** The rows changed: listeners hear of it. */
  protected changed(): void {
    this.arrangement++;
    this.notify();
  }

  /** The display of `length` rows: `previous` while nothing the rows show changed. */
  protected display(previous: GridDisplay | undefined, length: number): GridDisplay {
    const { number } = this.active;
    const keep = this.#seenRevision === number;
    if (previous && keep && this.#seenArrangement === this.arrangement) return previous;
    this.#seenArrangement = this.arrangement;
    this.#seenRevision = number;
    return { length, keep };
  }

  /** Forgets what the last query was doing: a new one is asked for at once, not after a jump that was settling. */
  protected restart(): void {
    this.#settling.stop();
    this.#pace = new Pace();
    this.#largest = 0;
    this.#wantedFirst = -1;
    this.rangeAnchor = null;
    this.error = this.rowsError = this.#blockError = null;
    this.arrangement++;
  }

  /**
   * Aborts a revision's requests, releases its snapshot once no export
   * reads it, and lets go of what it read and how it failed, which requests
   * the source has not settled still reach.
   */
  protected end(revision: RemoteRevision): void {
    for (const block of this.#blocks(revision)) abort(block);
    for (const list of revision.lists.values()) list.blocks.clear();
    revision.closed.clear();
    revision.expired = null;
    revision.ended = true;
    this.#release(revision);
  }

  #release({ snapshot, holds, ended }: RemoteRevision) {
    if (ended && holds === 0 && snapshot !== null) later(() => this.source.release?.(snapshot));
  }

  /**
   * Holds the snapshot for an export, whatever query comes meanwhile, until
   * it calls what this returns. A grid still waiting for its first rows has
   * none to hold: the export starts one of its own.
   */
  protected holdSnapshot(): () => void {
    const revision = this.active;
    let held = revision.snapshot !== null;
    if (held) revision.holds++;
    return () => {
      if (!held) return;
      held = false;
      revision.holds--;
      this.#release(revision);
    };
  }

  /**
   * Asks the source for `block` (`ask`). `read` checks the answer, throwing
   * where it cannot be: the block then shows as failed. Else what it
   * returns takes the answer in, and says whether the block holds any rows
   * (none past the end of a list shorter than shown).
   */
  protected load<A extends { readonly snapshot: string }>(
    block: RemoteBlock,
    ask: (signal: AbortSignal) => Promise<A>,
    read: (answer: A) => () => boolean,
  ): void {
    const { list, index } = block;
    const { revision } = list;
    const controller = new AbortController();
    block.controller = controller;
    list.blocks.set(index, block);
    this.touch(block);
    revision.loading++;
    const first = revision.snapshot === null;
    if (first) revision.starting = true;
    Promise.resolve()
      .then(() => {
        // Asked a microtask later: not for a block no longer wanted (its
        // handlers drop it), nor of a snapshot expired meanwhile.
        if (!this.#wanted(block)) throw DROPPED;
        if (revision.expired) throw revision.expired;
        return ask(controller.signal);
      })
      .then(
        (answer) => {
          // Reading the answer runs the source's code (getters), which may throw,
          // or drop the block (a new query, a disposal): all of it is read
          // here, before the block changes, and nothing of it after.
          let started: unknown;
          let take: (() => boolean) | null = null;
          // A first answer started a snapshot of its own, which the grid releases
          // once it reads none of it: dropped, or refused below.
          const unread = () => {
            const snapshot = started;
            if (typeof snapshot === "string") later(() => this.source.release?.(snapshot));
          };
          try {
            if (first) started = (answer as { snapshot?: unknown } | null)?.snapshot;
            if (this.#wanted(block)) take = read(answer);
            if (take && first && typeof started !== "string")
              throw new GridSourceError("invalid-response", "The answer names no snapshot");
          } catch (error) {
            unread();
            this.#failed(block, error);
            return;
          }
          if (!take || !this.#wanted(block)) {
            unread();
            return;
          }
          const full = revision.loading >= this.#limits.maxRequests + this.#pace.spare;
          this.#pace.answered(performance.now() - block.asked, full);
          revision.loading--;
          block.controller = null;
          block.state = "loaded";
          if (first) {
            revision.snapshot = started as string;
            revision.starting = false;
          }
          if (take()) {
            block.version = ++this.#versions;
            this.#largest = Math.max(this.#largest, block.bytes + (block.shared?.bytes ?? 0));
            this.evict();
          } else list.blocks.delete(index);
          this.#recovered();
          this.changed();
        },
        (error) => this.#failed(block, error),
      );
  }

  /** Lets go of a block's failure once no block shows failed with it, for that of one that still does. */
  #recovered() {
    const said = this.#blockError;
    if (!said) return;
    let left: Error | null = null;
    for (const { state, failure } of this.#blocks(this.active)) {
      if (state !== "failed") continue;
      if (failure === said) return;
      left = failure;
    }
    this.#blockError = left;
    if (this.rowsError === said) this.rowsError = left;
    if (this.error === said) this.error = left;
  }

  /** Whether an answer is still wanted: its block is the one asked for, of the query shown. */
  #wanted(block: RemoteBlock): boolean {
    const { list, index, state } = block;
    return (
      !this.disposed &&
      list.revision === this.active &&
      list.blocks.get(index) === block &&
      state === "loading"
    );
  }

  /** A request failed: its block shows as failed, and the grid says why. */
  #failed(block: RemoteBlock, error: unknown) {
    if (!this.#wanted(block)) return;
    const { failure, code } = failureOf(error);
    // Reading the error may have dropped the block, as reading an answer may.
    if (!this.#wanted(block)) return;
    const { list, index } = block;
    const { revision } = list;
    revision.loading--;
    block.controller = null;
    block.failure = failure;
    block.code = code;
    block.away = !this.#rendered.has(slotOf(list, index));
    if (code === "window-refused") {
      // That window alone: its rows show as not loaded, and the rest of the list reads on.
      block.state = "refused";
      this.touch(block);
    } else {
      block.state = "failed";
      if (code === "snapshot-expired") revision.expired ??= failure;
      else this.error = this.rowsError = this.#blockError = failure;
    }
    if (revision.snapshot === null) revision.starting = false;
    // Failed blocks count against the cache too.
    this.evict();
    this.changed();
  }

  #schedule() {
    if (this.#planned || this.disposed) return;
    this.#planned = true;
    queueMicrotask(() => {
      this.#planned = false;
      this.plan();
    });
  }

  /**
   * Asks for the blocks the view needs: those in view, the focused row's,
   * then a block ahead, in the direction of scrolling, unless `ahead` is off;
   * while the grid scrolls, also those it will pass before an answer comes.
   * Requests for blocks more than two blocks from these are aborted.
   * After a jump (a scrollbar dragged far), requests wait for the scrolling
   * to settle for `settleDelay` ms, but never longer than three times that while it
   * goes on; moves of the focus (the keyboard) do not wait.
   */
  protected plan(): void {
    if (this.disposed) return;
    const revision = this.active;
    const length = this.reached();
    const size = this.blockSize;
    // The view there will be, where fewer rows are known than show.
    const top = Math.min(this.top, Math.max(0, length * this.rowHeight - this.viewportHeight));
    const { first, last } = rowsInView(top, this.viewportHeight, this.rowHeight, length);
    const arrived = this.arrived(first, last);
    const { focus } = this;
    const cell = focus && `${focus.rowIndex} ${focus.column}`;
    type Slots = Map<string, { list: BlockList; index: number }>;
    const beside = this.beside();
    /** Adds the blocks of rows `[from, to)`, in order: of `lists`, where rows lie in several; up to `limit` in all. */
    const add = (
      into: Slots,
      from: number,
      to: number,
      lists?: readonly BlockList[],
      limit = Number.POSITIVE_INFINITY,
    ) => {
      for (let x = Math.max(0, from); x < Math.min(to, length) && into.size < limit; ) {
        const { list: own, ordinal, run } = this.placeOf(x);
        const index = Math.floor(ordinal / size);
        for (const list of lists ?? [own]) {
          const slot = slotOf(list, index);
          if (!into.has(slot) && into.size < limit) into.set(slot, { list, index });
        }
        // On to the first row that may be of another block.
        x += Math.min(run, (index + 1) * size - ordinal);
      }
    };
    const wanted: Slots = new Map();
    const previousFirst = this.#wantedFirst;
    const previousFocus = this.#wantedFocus;
    // A new query has no rows wanted before to have jumped from.
    const far =
      previousFirst >= 0 &&
      (first >= this.#wantedLast + JUMP * size || last <= previousFirst - JUMP * size);
    let down = this.#wantedDown;
    if (far) down = true;
    else if (first !== previousFirst) down = first > previousFirst;
    // Blocks that pass while one is answered are asked for before they come,
    // as far as the source answers them at once and the cache holds them.
    const { ahead, maxRequests, scrollRequests, cachedBlocks, cacheBytes } = this.#limits;
    this.#pace.follow(first, far);
    const reach = ahead ? this.#pace.reach : 0;
    const passing = Math.ceil(Math.abs(reach) / size);
    // Up to half a block, the one ahead comes in time.
    const further = Math.abs(reach) > size / 2;
    // Each row lies in this many lists in view.
    const abreast = beside?.view.length ?? 1;
    const most = Math.min(scrollRequests, maxRequests + this.#pace.spare);
    const held = Math.min(cachedBlocks, Math.floor(cacheBytes / this.#largest));
    // Past more than that, the rows in view would be gone before they came:
    // those in view by then are asked for instead.
    const outrun = passing > 1 && passing * abreast > Math.min(most, held);
    const lead = outrun ? Math.max(-first, Math.min(reach, length - last)) : 0;
    add(wanted, first + lead, last + lead, beside?.view);
    const focused: Slots = new Map();
    const asked = beside?.row ?? focus?.rowIndex ?? -1;
    if (asked >= 0) add(focused, asked, asked + 1, beside?.focused);
    // A block ahead, in the direction of scrolling (rows behind were just
    // shown), which holds until the rows in view move; after a jump, below.
    const next = (k: number, limit?: number) => {
      const from = down ? last + k * size : first - (k + 1) * size;
      add(wanted, from, from + size, beside?.view, limit);
    };
    if (!outrun) for (const [slot, at] of focused) wanted.set(slot, at);
    if (ahead && !outrun) {
      if (beside?.ahead) add(wanted, first, last, beside.ahead);
      else next(0);
    }
    const near = new Set([...wanted.keys(), ...focused.keys()]);
    // No more than the cache holds, however few of its rows each block has (small groups' lists).
    const limit = wanted.size + held;
    if (further && !outrun && !beside?.ahead)
      for (let k = 1; k <= passing && wanted.size < limit; k++) next(k, limit);
    this.#ahead = [...wanted.keys()].filter((slot) => !near.has(slot));
    clearTimeout(this.#resting);
    if (outrun || this.#ahead.length > 0) this.#resting = setTimeout(() => this.plan(), PAUSE);
    // Requests a little past those wanted go on, so scrolling back and forth reuses them.
    const from = first + Math.min(reach, 0) - 2 * size;
    const to = last + Math.max(reach, 0) + 2 * size;
    for (const block of this.#blocks(revision)) {
      const { list, index, state } = block;
      if (state !== "loading" || near.has(slotOf(list, index)) || wanted.has(slotOf(list, index)))
        continue;
      if (
        (beside?.near.includes(list) ?? true) &&
        this.indexIn(list, index * size) < to &&
        this.indexIn(list, (index + 1) * size) > from
      )
        continue;
      this.#pace.gaveUp(performance.now() - block.asked);
      abort(block);
    }
    this.#wantedFirst = first;
    this.#wantedLast = last;
    this.#wantedFocus = cell;
    this.#wantedDown = down;
    // The cache keeps those, and the blocks of rows the DOM grid mounts
    // around the view (ten more on each side).
    const rendered: Slots = new Map();
    add(rendered, first - MOUNTED, last + MOUNTED, beside?.mounted);
    this.#rendered = new Set(rendered.keys());
    this.#working = new Set([...near, ...rendered.keys()]);
    // Windows refused on their own or not answered, back in view after leaving it, are asked again.
    let returned = false;
    for (const list of revision.lists.values())
      if (returning(list.blocks, (index) => rendered.has(slotOf(list, index)))) returned = true;
    // A view grown smaller wants fewer blocks: the cache keeps no more than its
    // limits. Blocks dropped are none the grid has mounted (see `#working`),
    // but groups count the records loaded: listeners hear of it, last.
    const dropped = this.evict();
    try {
      if (this.#settling.waits(far, first, cell !== previousFocus)) return;
      if (revision.expired !== null || revision.starting) return;
      const requests = further
        ? Math.max(maxRequests, Math.min(most, passing * abreast))
        : maxRequests;
      for (const { list, index } of wanted.values()) {
        if (revision.loading >= requests) break;
        if (list.blocks.has(index) || !this.ready(list)) continue;
        // Past a known end there is nothing to ask for.
        if (list.total !== null && index * size >= list.total) continue;
        this.request(list, index);
        // The first answer starts the snapshot the others are read from.
        if (revision.snapshot === null) break;
      }
    } finally {
      if (arrived || dropped || returned) this.changed();
    }
  }

  /**
   * Drops blocks past the cache's limits, farthest from the view first:
   * those the view wants (in view, the focused row's, and those around)
   * stay, so a cache smaller than them never asks for a block again and
   * again. Whether it dropped any.
   */
  protected evict(): boolean {
    const first = this.#wantedFirst;
    const last = this.#wantedLast;
    const size = this.blockSize;
    // The cache's limits are of the blocks besides those the view wants.
    const kept: { block: RemoteBlock; distance: number }[] = [];
    for (const block of this.#blocks(this.active)) {
      const { list, index } = block;
      if (block.state === "loading" || this.working(list, index)) continue;
      const start = this.indexIn(list, index * size);
      // Those read ahead first, the nearest of them before the others.
      const place = this.#ahead.indexOf(slotOf(list, index));
      const distance =
        place >= 0
          ? place - this.#ahead.length
          : start >= last
            ? start - last
            : Math.max(0, first - start - size);
      kept.push({ block, distance: distance + this.aside(list) });
    }
    const going = evicted(kept, this.#limits);
    for (const { list, index } of going) {
      list.blocks.delete(index);
      if (list.blocks.size === 0) this.active.closed.delete(list.id);
    }
    return going.length > 0;
  }

  /** Whether the view wants block `index` of `list`, or the DOM grid mounts its cells: the cache keeps it. */
  protected working(list: BlockList, index: number): boolean {
    return this.#working.has(slotOf(list, index));
  }

  // Selection

  get selectionRevision(): number {
    return this.selectionStore.revision;
  }

  /** Rows selected: the keys selected, or null for a condition, which only the source can count. */
  get selectedCount(): number | null {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return 0;
    return selection.kind === "keys" ? selection.keys.length : null;
  }

  /**
   * The store changed: the scope the model published with its channel goes
   * with it; one of a selection replaced since goes. Listeners hear after.
   */
  protected selectionChanged(): void {
    this.#scope = this.scopeNow();
  }

  /** Selects every record the query's filter keeps. */
  protected applySelectAll(): void {
    this.selectMatching(null);
  }

  protected applyClearSelection(): boolean {
    return this.clearChannel(this.selectionStore, this.channel);
  }

  /** Selects the records under the key path `path` of the query's levels, or every record of it (null). */
  protected selectMatching(path: GroupKey | null): void {
    const { query } = this.active;
    this.publish(matchingSelection(query, levelsOf(query), path), path);
  }

  /** The records and grouping of the query as it stands, which a scope made of it holds for. */
  #standing(): string {
    const { query } = this.active;
    return JSON.stringify([query.filter ?? null, groupingOf(query)]);
  }

  /** The scope of a selection the model made of its query as it stands. */
  protected ownScope(selection: RemoteSelection): Scope | null {
    const scope = this.scopeNow();
    return scope?.selection === selection && scope.query === this.#standing() ? scope : null;
  }

  /**
   * The scope the channel's selection was published with by the model:
   * that of the publication under way when the store is at its revision
   * (store listeners that run before the model's own read it so too), or
   * the one installed, while its selection is the channel's.
   */
  protected scopeNow(): Scope | null {
    const { selectionStore: store, channel } = this;
    const current = store.get(channel);
    const pending = this.#pending;
    if (pending?.version === store.version(channel) && current?.kind === "matching")
      return { ...pending.scope, selection: current };
    return this.#scope?.selection === current ? this.#scope : null;
  }

  /**
   * Puts a selection in the channel; a group's or every row's when `path`
   * is given (null for every row), which the model then shows selected as
   * a group. Rows toggled in or out of it keep it a group's.
   */
  protected publish(selection: RemoteSelection, path?: GroupKey | null): void {
    const { selectionStore: store, channel } = this;
    const scope = path === undefined ? this.scopeNow() : { path, query: this.#standing() };
    // A listener's publication within this one's has its own scope, then this one's again.
    const outer = this.#pending;
    // The scope is of this publication alone: the channel's next version.
    this.#pending =
      scope && selection.kind === "matching"
        ? { scope, version: store.version(channel) + 1 }
        : null;
    try {
      this.writeSelection(store, channel, selection);
    } finally {
      this.#pending = outer;
    }
  }

  /**
   * Stops asking the source for rows, aborts requests in flight, releases
   * the snapshot (once no export reads it), and drops the rows loaded, which
   * whatever still holds the model (a framework's state) would otherwise keep.
   */
  override dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    this.end(this.active);
    this.error = this.rowsError = this.#blockError = null;
    this.#settling.stop();
    clearTimeout(this.#resting);
    super.dispose();
  }
}
