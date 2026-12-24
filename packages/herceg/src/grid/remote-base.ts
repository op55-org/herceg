// What the models of remote grids share (remote.ts's records and groups,
// remote-pivot.ts's rows of a pivot). Each query, or refresh, is a revision
// of the model, read from one snapshot of the source: its first answer
// starts the snapshot, which later requests name. A revision holds lists of
// rows (a pivot's one list; the query's rows or groups, and those of each
// group expanded), each loaded in blocks of `blockSize` rows. The base asks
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
import { BaseGridModel, type GridDisplay, type GridSettings } from "./base.ts";
import { groupingId } from "./group-keys.ts";
import type { GridQuery, GridSchema } from "./query.ts";
import {
  type BlockOptions,
  blockLimits,
  DROPPED,
  evicted,
  JUMP,
  MOUNTED,
  refusedReturning,
  rowsInView,
  Settling,
  sourceError,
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
import type { GridSource } from "./source.ts";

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

const followers = /* @__PURE__ */ new FinalizationRegistry<() => void>((stop) => stop());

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
  readonly #limits: Required<BlockOptions>;
  protected disposed = false;
  #stop: () => void = () => {};
  #message: RemoteGridMessage | null = null;
  /** The last failure, which may be of the totals, and the last of a block. */
  protected error: Error | null = null;
  protected rowsError: Error | null = null;
  /** Counts changes of what the rows show, compared with the last display. */
  protected arrangement = 0;
  #seenArrangement = -1;
  #seenRevision = -1;
  #versions = 0;
  #ticks = 0;
  #loading = 0;
  #planned = false;
  /** A jump waiting for scrolling to settle. */
  readonly #settling: Settling;
  /** The rows last wanted, for telling a jump from scrolling, and their blocks, which the cache keeps. */
  #wantedFirst = 0;
  #wantedLast = 0;
  #wantedFocus = -2;
  #wantedDown = true;
  #working: ReadonlySet<string> = new Set();
  /** The blocks of the rows the DOM grid renders, as the last plan saw them: refused ones are asked again as they come back. */
  #rendered: ReadonlySet<string> = new Set();
  #scope: Scope | null = null;
  /** The scope the selection being published is to have, taken when the store says it changed. */
  #pending: (Omit<Scope, "selection"> & { readonly version: number }) | null = null;

  constructor(options: RemoteOptions<S>, surface: string) {
    // Field displays' rules naming tables match a remote grid's source by its name.
    super(options, surface, options.source.schema.source);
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
    // Bound, not an arrow, as the listeners below are.
    this.#settling = new Settling(this.#limits.settleDelay, this.#plan.bind(this));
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
    this.#stop = stop;
    followers.register(this, stop, this);
    this.#schedule();
  }

  // For the models

  /** The query's answer shown, as far as it is read. */
  protected abstract get active(): RemoteRevision;

  /** The list to ask for the row at `rowIndex`, and its place there. */
  protected abstract placeOf(rowIndex: number): { list: BlockList; ordinal: number };

  /** The row index of place `ordinal` of `list`. */
  protected abstract indexIn(list: BlockList, ordinal: number): number;

  /** Asks for block `index` of `list` (see `load`). */
  protected abstract request(list: BlockList, index: number): void;

  /** Lets go of what the model keeps besides the blocks, as it is disposed. */
  protected abstract close(): void;

  /** What else `retry` asks again: failed blocks are asked for in the next plan. */
  protected retried(): void {}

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
    this.error = this.rowsError = null;
    this.retried();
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
      loading: this.#loading,
      // Not while the windows asked for were refused, nothing else in flight.
      starting: revision.snapshot === null && !error && (revision.starting || !refusing),
      failed,
      error,
      refused: refused?.refusal ?? null,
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
    this.#wantedFirst = -1;
    this.rangeAnchor = null;
    this.error = this.rowsError = null;
    this.arrangement++;
  }

  /**
   * Aborts a revision's requests, releases its snapshot once no export
   * reads it, and lets go of what it read and how it failed, which requests
   * the source has not settled still reach.
   */
  protected end(revision: RemoteRevision): void {
    for (const block of this.#blocks(revision)) this.abort(block);
    for (const list of revision.lists.values()) list.blocks.clear();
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

  /** Drops a block being asked for. */
  protected abort(block: RemoteBlock): void {
    if (block.state !== "loading") return;
    const { list, index, controller } = block;
    block.state = "aborted";
    block.controller = null;
    if (list.blocks.get(index) === block) list.blocks.delete(index);
    this.#loading--;
    // The request that was to start the snapshot: the next one starts it.
    if (list.revision.snapshot === null) list.revision.starting = false;
    // The source's abort listeners may do anything (a new query, another abort).
    if (controller) later(() => controller.abort());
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
    this.#loading++;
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
          // A first answer started a snapshot of its own, which the grid releases
          // once it reads none of it: dropped, or refused below.
          const unread = () => {
            const snapshot = (answer as { snapshot?: unknown } | null)?.snapshot;
            if (first && typeof snapshot === "string") later(() => this.source.release?.(snapshot));
          };
          if (!this.#wanted(block)) {
            unread();
            return;
          }
          let take: () => boolean;
          // Everything that can throw on a bad answer happens before the block changes.
          try {
            take = read(answer);
          } catch (error) {
            unread();
            this.#failed(block, error);
            return;
          }
          this.#loading--;
          block.controller = null;
          block.state = "loaded";
          block.version = ++this.#versions;
          if (first) {
            revision.snapshot = answer.snapshot;
            revision.starting = false;
          }
          if (take()) this.#evict();
          else list.blocks.delete(index);
          this.changed();
        },
        (error) => this.#failed(block, error),
      );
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
    const { list, index } = block;
    const { revision } = list;
    this.#loading--;
    block.controller = null;
    const failure = sourceError(error);
    if (failure.code === "window-refused") {
      // That window alone: its rows show as not loaded, and the rest of the list reads on.
      block.state = "refused";
      block.refusal = failure;
      block.away = !this.#rendered.has(slotOf(list, index));
      this.touch(block);
    } else {
      block.state = "failed";
      if (failure.code === "snapshot-expired") revision.expired ??= failure;
      else this.error = this.rowsError = failure;
    }
    if (revision.snapshot === null) revision.starting = false;
    // Failed blocks count against the cache too.
    this.#evict();
    this.changed();
  }

  #schedule() {
    if (this.#planned || this.disposed) return;
    this.#planned = true;
    queueMicrotask(() => {
      this.#planned = false;
      this.#plan();
    });
  }

  /**
   * Asks for the blocks the view needs: those in view, the focused row's,
   * then a block ahead, in the direction of scrolling.
   * Requests for blocks more than two blocks from the view are aborted.
   * After a jump (a scrollbar dragged far), requests wait for the scrolling
   * to settle for `settleDelay` ms, but never longer than three times that while it
   * goes on; moves of the focus (the keyboard) do not wait.
   */
  #plan() {
    if (this.disposed) return;
    const revision = this.active;
    const { length } = this.current();
    const size = this.blockSize;
    const { first, last } = rowsInView(this.top, this.viewportHeight, this.rowHeight, length);
    const focus = this.focus?.rowIndex ?? -1;
    type Slots = Map<string, { list: BlockList; index: number }>;
    /** Adds the blocks of rows `[from, to)`, in order. */
    const add = (into: Slots, from: number, to: number) => {
      let before: BlockList | undefined;
      let at = -1;
      for (let x = Math.max(0, from); x < Math.min(to, length); x++) {
        const { list, ordinal } = this.placeOf(x);
        const index = Math.floor(ordinal / size);
        if (list === before && index === at) continue;
        before = list;
        at = index;
        const slot = slotOf(list, index);
        if (!into.has(slot)) into.set(slot, { list, index });
      }
    };
    const wanted: Slots = new Map();
    add(wanted, first, last);
    if (focus >= 0) add(wanted, focus, focus + 1);
    // A block ahead, in the direction of scrolling (rows behind were just
    // shown), which holds until the rows in view move; after a jump, below.
    const previousFirst = this.#wantedFirst;
    const previousFocus = this.#wantedFocus;
    // A new query has no rows wanted before to have jumped from.
    const far =
      previousFirst >= 0 &&
      (first >= this.#wantedLast + JUMP * size || last <= previousFirst - JUMP * size);
    let down = this.#wantedDown;
    if (far) down = true;
    else if (first !== previousFirst) down = first > previousFirst;
    if (down) add(wanted, last, last + size);
    else add(wanted, first - size, first);
    // Requests a little past those wanted go on, so scrolling back and forth reuses them.
    const kept: Slots = new Map(wanted);
    add(kept, first - 2 * size, last + 2 * size);
    for (const block of this.#blocks(revision))
      if (!kept.has(slotOf(block.list, block.index))) this.abort(block);
    this.#wantedFirst = first;
    this.#wantedLast = last;
    this.#wantedFocus = focus;
    this.#wantedDown = down;
    // The cache keeps those, and the blocks of rows the DOM grid mounts
    // around the view (ten more on each side).
    const rendered: Slots = new Map();
    add(rendered, first - MOUNTED, last + MOUNTED);
    this.#rendered = new Set(rendered.keys());
    this.#working = new Set([...wanted.keys(), ...rendered.keys()]);
    // Windows the source refused on their own, back in view after leaving it, are asked again.
    let returned = false;
    for (const list of revision.lists.values())
      if (refusedReturning(list.blocks, (index) => rendered.has(slotOf(list, index))))
        returned = true;
    // A view grown smaller wants fewer blocks: the cache keeps no more than its
    // limits. Blocks dropped are none the grid has mounted (see `#working`),
    // but groups count the records loaded: listeners hear of it, last.
    const dropped = this.#evict();
    try {
      if (this.#settling.waits(far, first, focus !== previousFocus)) return;
      if (revision.expired !== null || revision.starting) return;
      for (const { list, index } of wanted.values()) {
        if (this.#loading >= this.#limits.maxRequests) break;
        if (list.blocks.has(index)) continue;
        // Past a known end there is nothing to ask for.
        if (list.total !== null && index * size >= list.total) continue;
        this.request(list, index);
        // The first answer starts the snapshot the others are read from.
        if (revision.snapshot === null) break;
      }
    } finally {
      if (dropped || returned) this.changed();
    }
  }

  /**
   * Drops blocks past the cache's limits, farthest from the view first:
   * those the view wants (in view, the focused row's, and those around)
   * stay, so a cache smaller than them never asks for a block again and
   * again. Whether it dropped any.
   */
  #evict(): boolean {
    const first = this.#wantedFirst;
    const last = this.#wantedLast;
    const size = this.blockSize;
    // The cache's limits are of the blocks besides those the view wants.
    const kept: { block: RemoteBlock; distance: number }[] = [];
    for (const block of this.#blocks(this.active)) {
      const { list, index } = block;
      if (block.state === "loading" || this.#working.has(slotOf(list, index))) continue;
      const start = this.indexIn(list, index * size);
      const distance = start >= last ? start - last : Math.max(0, first - start - size);
      kept.push({ block, distance });
    }
    const going = evicted(kept, {
      blocks: this.#limits.cachedBlocks,
      bytes: this.#limits.cacheBytes,
    });
    for (const { list, index } of going) list.blocks.delete(index);
    return going.length > 0;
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

  /** What a scope made of the query as it stands holds for: its filter and grouping. */
  #standing(): Pick<Scope, "filter" | "by"> {
    const { query } = this.active;
    return { filter: JSON.stringify(query.filter ?? null), by: groupingOf(query) };
  }

  /** The scope of a selection the model made of its query as it stands. */
  protected ownScope(selection: RemoteSelection): Scope | null {
    const scope = this.scopeNow();
    if (scope?.selection !== selection) return null;
    const { filter, by } = this.#standing();
    return scope.filter === filter && scope.by === by ? scope : null;
  }

  /**
   * The scope the channel's selection was published with by the model:
   * that of the publication under way when the store is at its revision
   * (store listeners that run before the model's own read it so too), or
   * the one installed, while its selection is the channel's.
   */
  protected scopeNow(): Scope | null {
    const current = this.selectionStore.get(this.channel);
    const pending = this.#pending;
    if (
      pending?.version === this.selectionStore.version(this.channel) &&
      current?.kind === "matching"
    ) {
      const { path, filter, by } = pending;
      return { selection: current, path, filter, by };
    }
    return this.#scope?.selection === current ? this.#scope : null;
  }

  /**
   * Puts a selection in the channel; a group's or every row's when `path`
   * is given (null for every row), which the model then shows selected as
   * a group. Rows toggled in or out of it keep it a group's.
   */
  protected publish(selection: RemoteSelection, path?: GroupKey | null): void {
    const { selectionStore: store, channel } = this;
    const scope = path === undefined ? this.scopeNow() : { path, ...this.#standing() };
    // A listener's publication within this one's has its own scope, then this one's again.
    const outer = this.#pending;
    // The scope is of this publication alone: the channel's next version.
    this.#pending =
      scope && selection.kind === "matching"
        ? {
            path: scope.path,
            filter: scope.filter,
            by: scope.by,
            version: store.version(channel) + 1,
          }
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
    this.#stop();
    followers.unregister(this);
    this.close();
    this.end(this.active);
    this.error = this.rowsError = null;
    this.#settling.stop();
    super.dispose();
  }
}
