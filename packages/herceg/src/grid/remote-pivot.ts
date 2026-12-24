// A pivot a source computes (`GridSource.pivot`), in a grid: imported as
// `herceg/grid/remote` with its DOM grid. Its rows are the pivot's, one per
// combination of the keys down, read in blocks from one snapshot per query
// as they come into view, as a remote grid's records are (remote-blocks.ts).
// Its columns are generated from what every window of the snapshot says,
// the keys across kept: one per field down, per key across and aggregate,
// and per total (remote-pivot-columns.ts), named by what they show, so
// their layout, the sort, and the focus follow them across answers and
// queries. A query of the same columns (another sort, filter, or bound)
// keeps the last answer's columns until its own first answer.
//
// A row stands for its records: selecting it selects the records the
// query's filter and the row's keys down keep, as a condition the source
// reads. A header sorts the pivot in a new query.

import { type GroupKey, groupId } from "../data/groups.ts";
import type { SortKey } from "../data/order.ts";
import type { Schema } from "../data/table.ts";
import {
  BaseGridModel,
  type Column,
  cycled,
  type GridCellRead,
  type GridDisplay,
  type GridPresentation,
  type GridRef,
  type GridSettings,
  type GridSortRequest,
  type GridTotalsRow,
  nextOrder,
  type SelectionState,
  type SelectMode,
  type TotalsSource,
  totalsRow,
} from "./base.ts";
import { copyColumns, GeneratedColumns, type PivotGridColumn } from "./column-order.ts";
import type { ColumnContent, FormatSettings, GridColumn, PlacedColumn } from "./columns.ts";
import {
  COPY_ROWS,
  type CopiedRows,
  EXPORT_ROWS,
  PIVOT_ROWS,
  PREPARE_EXPORT,
  type PreparedExport,
  type ReadRequest,
  type RowsRead,
} from "./export-rows.ts";
import { groupingId } from "./group-keys.ts";
import { plain } from "./looks.ts";
import type { PivotColumnOptions, PivotRowColumnOptions } from "./pivot.ts";
import { MAX_KEYS, validatePivotQuery } from "./pivot-query.ts";
import {
  checkPivotWindow,
  type PivotMeta,
  type PivotPage,
  type PivotRequest,
  type PivotWindow,
  sameMeta,
} from "./pivot-source.ts";
import type { GridPivotQuery, GridPivotQueryOf, GridPivotSort, GridSchema } from "./query.ts";
import {
  type BlockOptions,
  blockLimits,
  DROPPED,
  evicted,
  JUMP,
  MOUNTED,
  placeholderState,
  placeholderText,
  refusedReturning,
  rowsInView,
  Settling,
  sourceError,
} from "./remote-blocks.ts";
import type {
  GridPivotQueryInput,
  RemoteGridMessage,
  RemoteGridStatus,
} from "./remote-model-types.ts";
import {
  describePivot,
  type PivotPresentation,
  type PivotTarget,
  type PivotWriters,
  pivotCell,
  pivotTotalsRow,
  pivotWriters,
  sortId,
  sortTarget,
} from "./remote-pivot-columns.ts";
import type { PivotPreparation, RemotePivotRead } from "./remote-pivot-export.ts";
import { digitsBytes, later } from "./remote-requests.ts";
import {
  matchingSelection,
  type RemoteSelection,
  type RemoteSelectionChange,
  type RemoteSelectionStore,
  remoteSelectionStore,
} from "./remote-selection.ts";
import type { Refusable, Scope } from "./remote-types.ts";
import { type GridSource, GridSourceError } from "./source.ts";

/** @experimental */
export interface RemotePivotModelOptions<S extends Schema = Schema>
  extends Omit<GridSettings, "scales">,
    BlockOptions {
  /** Where the records are; the application owns it. It must answer pivots (`pivot`). */
  source: GridSource<S>;
  /** The pivot to show: its query, with `pivot`. */
  query: GridPivotQueryInput<S>;
  /**
   * The columns of the fields down, by field: titled by the field's label
   * (with `fields`), else the field, by default; a format writes their keys
   * (a bucket's start, a bin's lower edge) in place of the field display's
   * and the unit's.
   */
  rowColumns?: { readonly [F in keyof S & string]?: PivotRowColumnOptions<S[F]> };
  /** Each aggregate's columns, by its name in the query (`as`), titled by it by default. */
  aggregates?: { readonly [as: string]: PivotColumnOptions | undefined };
  /** Where the selection goes; a store of the grid's own when left out. */
  selectionStore?: RemoteSelectionStore;
  /** The store's channel for the selection; "grid-rows" by default. */
  channel?: string;
  /**
   * Columns a query may generate: its `maxKeys` (64 by default) times its
   * aggregates, at most `generatedColumns` (1,024 by default).
   */
  limits?: { readonly generatedColumns?: number };
}

/**
 * What a row of a remote pivot shows: a combination of keys down, or a
 * placeholder for one still loading or that failed to load.
 * @experimental
 */
export type RemotePivotRow =
  | {
      readonly kind: "row";
      readonly ref: GridRef;
      readonly version: number;
      /** Its keys down, a value of each field of `pivot.by`, as group paths hold them. */
      readonly key: GroupKey;
      readonly level: number;
      readonly setIndex: number;
      /** Rows of the pivot; -1 until the source says. */
      readonly setSize: number;
    }
  | {
      readonly kind: "placeholder";
      readonly ref: GridRef;
      readonly version: number;
      /** Loading, failed (asked again on `retry`), or refused by the source on its own ("window-refused"). */
      readonly state: "loading" | "failed" | "refused";
      readonly level: number;
      readonly setIndex: number;
      readonly setSize: number;
      readonly indent: number;
    };

/**
 * What a remote pivot is doing: as a remote grid (`total` counts the
 * pivot's rows), and whether its source left keys across out.
 * @experimental
 */
export interface RemotePivotStatus extends RemoteGridStatus {
  /** Whether keys across were left out past `maxKeys` (see `notice`); null until the first answer. */
  readonly truncated: boolean | null;
}

/** One query's answer, as the model has read it. */
interface Revision {
  readonly number: number;
  /** Names its rows in refs: light, so a ref kept holds no rows. */
  readonly token: { readonly revision: number };
  readonly query: GridPivotQuery;
  snapshot: string | null;
  /** The first request is in flight: the others wait for the snapshot it starts. */
  starting: boolean;
  /** The source's word that the snapshot expired, until a refresh. */
  expired: Error | null;
  /** Exports reading the snapshot, which keep it until the last of them ends. */
  holds: number;
  ended: boolean;
  /** What every window of the snapshot says: null until the first answer. */
  meta: PivotMeta | null;
  /** Rows shown before the first answer: as many as the last query's. */
  readonly provisional: number;
  readonly blocks: Map<number, Block>;
}

/** `blockSize` rows from `index × blockSize`, which one request asks for. */
interface Block extends Refusable {
  readonly revision: Revision;
  readonly index: number;
  state: "loading" | "loaded" | "failed" | "refused" | "aborted";
  controller: AbortController | null;
  page: PivotPage | null;
  version: number;
  used: number;
  bytes: number;
}

/** The columns as generated: by the writers and the answer's keys across they were made from. */
interface Generated {
  readonly writers: PivotWriters;
  readonly meta: PivotMeta | null;
  readonly targets: ReadonlyMap<string, PivotTarget>;
}

const SURFACE = "remote pivot grid";

/**
 * A grid model of a pivot a source computes; see `createRemotePivotModel`.
 * Columns and sort keys use opaque column ids. Each column's `pivot`
 * describes what it shows.
 * @experimental
 */
export class RemotePivotModel<S extends Schema = Schema> extends BaseGridModel {
  readonly source: GridSource<S>;
  readonly schema: GridSchema<S>;
  readonly selectionStore: RemoteSelectionStore;
  readonly channel: string;
  readonly blockSize: number;
  readonly #limits: Required<BlockOptions>;
  readonly #generatedColumns: number;
  readonly #presentation: PivotPresentation;
  #revision: Revision;
  #revisions = 0;
  /** What writes the columns, of the query and the grid's settings. */
  #writers: PivotWriters;
  #generated: Generated | null = null;
  readonly #placed = new GeneratedColumns();
  /** Counts changes of what the rows show, compared with the last display. */
  #arrangement = 0;
  #seenArrangement = -1;
  #seenRevision = -1;
  #versions = 0;
  #ticks = 0;
  #loading = 0;
  #error: Error | null = null;
  #message: RemoteGridMessage | null = null;
  #planned = false;
  #disposed = false;
  /** The rows last wanted, for telling a jump from scrolling, and the blocks the cache keeps. */
  #wantedFirst = 0;
  #wantedLast = 0;
  #wantedFocus = -2;
  #wantedDown = true;
  #working = new Set<number>();
  /** The blocks of the rows the DOM grid renders, as the last plan saw them: refused ones are asked again as they come back. */
  #rendered = new Set<number>();
  readonly #settling: Settling;
  #scope: Scope | null = null;
  /** The scope the selection being published is to have. */
  #pending: (Omit<Scope, "selection"> & { readonly version: number }) | null = null;
  /** The query's sort as column ids, made once per query. */
  #sorted: { query: GridPivotQuery; keys: readonly SortKey[] } | null = null;
  readonly #totalsSource: TotalsSource = {
    key: () => `${this.#revision.number} ${this.#totalsState()}`,
    state: () => this.#totalsState(),
    // Writers are made again as the columns are generated again.
    totals: () => this.#generated,
    writer: (column) => this.#totalsOf().writer(column),
    read: (column) => {
      const state = this.#totalsState();
      if (state !== "loaded") return { state, value: undefined, kind: null };
      return this.#totalsOf().read(column);
    },
    look: () => undefined,
  };
  readonly #totalsRow = totalsRow(this, this.#totalsSource, () => this.settings);
  readonly #stop: () => void;

  constructor(options: RemotePivotModelOptions<S>) {
    super(checkOptions(options), SURFACE, options.source.schema.source);
    const { source } = options;
    this.source = source;
    this.schema = source.schema;
    const selection = options.selectionStore ?? remoteSelectionStore(this.schema);
    if (selection.schema.source !== this.schema.source)
      throw new Error(
        `${SURFACE} selectionStore: the store is of another source; give a store of the grid's source`,
      );
    this.selectionStore = selection;
    this.channel = options.channel ?? "grid-rows";
    this.#limits = blockLimits(options, SURFACE);
    this.blockSize = this.#limits.blockSize;
    const generated = options.limits?.generatedColumns ?? 1024;
    if (!(Number.isSafeInteger(generated) && generated > 0))
      throw new RangeError(
        `${SURFACE} limits.generatedColumns: expected a whole number of columns, 1 or more; received ${generated}`,
      );
    this.#generatedColumns = generated;
    const rowColumns = (plain(options.rowColumns) ?? {}) as PivotPresentation["rowColumns"];
    for (const field of Object.keys(rowColumns))
      if (!Object.hasOwn(this.schema.fields, field))
        throw new Error(
          `${SURFACE} rowColumns: no field ${JSON.stringify(field)} in "${this.schema.source}"; name the columns of fields down by their field`,
        );
    this.#presentation = {
      rowColumns,
      aggregates: (plain(options.aggregates) ?? {}) as PivotPresentation["aggregates"],
    };
    // Bound, not an arrow, as the listeners below are.
    this.#settling = new Settling(this.#limits.settleDelay, this.#plan.bind(this));
    const query = this.#validate(options.query);
    this.#writers = pivotWriters(query, this.schema, this.settings, this.#presentation);
    this.#revision = revisionOf(++this.#revisions, query, 0);
    const placed = this.#place(null);
    this.takeColumns(placed.columns, placed.contents);
    // Rows wanted are asked for once whatever changed has settled. Bound, not
    // an arrow: the store's listener below must hold the model only weakly.
    this.subscribe(this.#schedule.bind(this));
    const ref = new WeakRef(this);
    const changed = ({ channel, selection, revision }: RemoteSelectionChange) => {
      const model = ref.deref();
      if (!model) return stop();
      if (channel === model.channel) model.heardSelection(selection, revision);
      model.#selectionChanged();
    };
    const stop = selection.subscribe(changed);
    this.#stop = stop;
    followers.register(this, stop, this);
    this.#schedule();
  }

  // Query

  /** The pivot query the grid shows. */
  get query(): GridPivotQueryOf<S> {
    return this.#revision.query as GridPivotQueryOf<S>;
  }

  /**
   * Shows another pivot: a new revision, whose requests start a new
   * snapshot. The scroll offset stays (as many rows show until the source
   * says how many there are); the focus goes to its column's header.
   * Selections stay. Refused whole, changing nothing, where the query or
   * its columns are.
   */
  setQuery(query: GridPivotQueryInput<S>): void {
    const checked = this.#validate(query);
    this.#replace(checked, pivotWriters(checked, this.schema, this.settings, this.#presentation));
  }

  /** Reads the pivot again from a new snapshot, for data that changed where it lives. */
  refresh(): void {
    this.#replace(this.#revision.query, this.#writers);
  }

  /** Asks again for the blocks that failed; after a snapshot expired, or a first answer failed, refreshes. */
  retry(): void {
    const revision = this.#revision;
    const states = new Set([...revision.blocks.values()].map((block) => block.state));
    // Without a snapshot, a failure leaves nothing to read on from: read the
    // query again. A window refused on its own stays refused while in view,
    // so beside one the failed windows are asked again in place.
    if (
      revision.expired !== null ||
      (revision.snapshot === null &&
        !revision.starting &&
        states.has("failed") &&
        !states.has("refused"))
    ) {
      this.refresh();
      return;
    }
    for (const [index, block] of revision.blocks)
      if (block.state === "failed") revision.blocks.delete(index);
    this.#error = null;
    this.#changed();
  }

  get status(): RemotePivotStatus {
    const revision = this.#revision;
    let failed = 0;
    let blocks = 0;
    let bytes = 0;
    let refused: Block | null = null;
    let refusing = false;
    for (const block of revision.blocks.values()) {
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
    const error = revision.expired ?? this.#error;
    const { meta } = revision;
    return {
      loading: this.#loading,
      // Not while the windows asked for were refused, nothing else in flight.
      starting: revision.snapshot === null && !error && (revision.starting || !refusing),
      failed,
      error,
      refused: refused?.refusal ?? null,
      total: meta?.total ?? null,
      // A pivot's windows say how many rows it has: it has no estimate.
      estimate: null,
      blocks,
      bytes,
      totals: this.#writers.totals.row ? this.#totalsState() : null,
      truncated: meta?.truncated ?? null,
    };
  }

  /** The rows the grid shows once the source said how many (for assistive technology), else null. */
  get exactRowCount(): number | null {
    return this.#revision.meta ? this.rowCount : null;
  }

  /** Null: a pivot's windows say how many rows it has. */
  get estimatedRowCount(): number | null {
    return null;
  }

  /** What the model last said of a command it refused (a range, a row still loading). */
  get message(): RemoteGridMessage | null {
    return this.#message;
  }

  /**
   * What the grid says under its rows while the source left keys across
   * out: "Showing 64 of 365 month keys. Totals include all months." (with
   * row totals), or "Showing the first 64 month keys." where the source
   * did not count them; null otherwise.
   */
  get notice(): string | null {
    const meta = this.#revision.meta;
    if (!meta?.truncated) return null;
    const { totals, noun } = this.#writers;
    const words = this.messages;
    const write = (n: number) => n.toLocaleString(this.locale);
    const parts = { shown: meta.across.length, count: meta.acrossCount, unit: noun.one };
    const shown =
      words.showingKeys?.(parts) ??
      (parts.count === null
        ? `Showing the first ${write(parts.shown)} ${noun.one} keys.`
        : `Showing ${write(parts.shown)} of ${write(parts.count)} ${noun.one} keys.`);
    if (!totals.columns) return shown;
    return `${shown} ${words.totalsIncludeAll?.(noun.one) ?? `Totals include all ${noun.all}.`}`;
  }

  // Columns

  /**
   * Takes the columns' layout (order, widths, pins, hidden columns) by id,
   * kept for columns not generated now until they are; what they show is
   * the query's (see `rowColumns`, `aggregates`).
   */
  setColumns(columns: readonly GridColumn[]): void {
    const placed = this.#place(columns);
    this.takeColumns(placed.columns, placed.contents);
  }

  /**
   * Changes how the grid writes its cells: `fields`, `totalsLabel`, and
   * `messages` (see `BaseGridModel.update`). A pivot's cells have no looks,
   * and its totals are its query's.
   */
  override update(options: Pick<GridPresentation<S>, "fields" | "totalsLabel" | "messages">): void {
    if (typeof options === "object" && options !== null) {
      for (const key of ["scales", "encode"])
        if (key in options)
          throw new Error(
            `${SURFACE} update.${key}: a remote pivot's cells have no looks; use fields, totalsLabel, or messages`,
          );
      if ("totals" in options)
        throw new Error(
          `${SURFACE} update.totals: a pivot's totals are its query's; give pivot.totals to setQuery`,
        );
    }
    super.update(options);
  }

  protected restyle(settings: FormatSettings): () => void {
    const writers = pivotWriters(this.#revision.query, this.schema, settings, this.#presentation);
    // Generated again as they are next read.
    return () => {
      this.#writers = writers;
    };
  }

  // Rows

  get grouped(): boolean {
    return false;
  }

  row(rowIndex: number): RemotePivotRow {
    const { block, row, ref } = this.#at(rowIndex);
    const setSize = this.#revision.meta?.total ?? -1;
    const state = placeholderState(block, this.#revision.expired !== null);
    if (block?.state !== "loaded")
      return {
        kind: "placeholder",
        ref,
        version: state === "loading" ? 0 : state === "failed" ? -1 : -2,
        state,
        level: 1,
        setIndex: rowIndex,
        setSize,
        indent: 0,
      };
    block.used = ++this.#ticks;
    return {
      kind: "row",
      ref,
      version: block.version,
      key: block.page!.keys[row]!,
      level: 1,
      setIndex: rowIndex,
      setSize,
    };
  }

  textAt(rowIndex: number, columnIndex: number): string {
    return this.cellAt(rowIndex, columnIndex).text;
  }

  lookAt(): undefined {
    return undefined;
  }

  override get columns(): readonly PivotGridColumn[] {
    return super.columns as readonly PivotGridColumn[];
  }

  /** A shown column by index, or any column (including hidden ones) by id. */
  cellAt(rowIndex: number, columnIndex: number | string): GridCellRead {
    const layout = this.columnLayout;
    const id = typeof columnIndex === "string" ? columnIndex : layout[columnIndex]?.id;
    if (id === undefined) throw new RangeError(`Column ${columnIndex} is not shown`);
    const { writers, targets } = this.#generated!;
    const target = targets.get(id);
    if (!target)
      throw new RangeError(`cellAt: no pivot column "${id}"; give an id from model.columns`);
    const { block, row } = this.#at(rowIndex);
    if (block?.state !== "loaded") {
      const state = placeholderState(block, this.#revision.expired !== null);
      return {
        state,
        value: undefined,
        kind: null,
        text: id === layout[0]?.id ? placeholderText(state, this.messages) : "",
        look: undefined,
        link: undefined,
      };
    }
    const keys = this.#revision.meta!.across.length;
    // A result's exact digits where the source gives them.
    return {
      ...pivotCell(writers, target, keys, block.page!, row),
      look: undefined,
      link: undefined,
    };
  }

  /** The totals row, where the query asks for `totals.row`: each key's totals, and every row's. */
  get totalsRow(): GridTotalsRow | null {
    return this.#writers.totals.row ? this.#totalsRow : null;
  }

  get hasLooks(): boolean {
    return false;
  }

  get looksRevision(): number {
    return 0;
  }

  cellsRevision(columnIndex: number): number {
    this.#column(columnIndex);
    return 0;
  }

  /** A pivot's grid takes no custom renderers, which would ask for fields of records. */
  askFields(_asker: object, fields: readonly (readonly [field: string, at: string])[]): void {
    if (fields.length > 0)
      throw new Error(
        `${fields[0]![1]}: a remote pivot's rows are combinations of keys, not records; its grid takes no custom renderers`,
      );
  }

  /** The loaded row's keys down, by field. */
  rowValues(rowIndex: number): (field: string) => number | string | null {
    const { block, row } = this.#at(rowIndex);
    if (block?.state !== "loaded")
      throw new RangeError(`${SURFACE} rowValues: row ${rowIndex} is not loaded`);
    const key = block.page!.keys[row]!;
    const { down } = this.#writers;
    return (field) => {
      const k = down.findIndex((level) => level.field === field);
      if (k < 0)
        throw new Error(
          `${SURFACE} rowValues: the rows have keys of ${down.map(({ field }) => JSON.stringify(field)).join(", ")}, not ${JSON.stringify(field)}`,
        );
      return key[k]!;
    };
  }

  /**
   * Captures what an export reads: the snapshot (held until the export
   * ends, whatever query comes meanwhile), the columns as generated, and
   * the answer's keys across. The rows are read once the reader loads.
   */
  [EXPORT_ROWS](request: ReadRequest): Promise<RowsRead> {
    this.current();
    const revision = this.#revision;
    const { snapshot } = revision;
    let held = snapshot !== null;
    if (held) revision.holds++;
    const release = () => {
      if (!held) return;
      held = false;
      if (--revision.holds === 0 && revision.ended) later(() => this.source.release?.(snapshot!));
    };
    const { writers, targets } = this.#generated!;
    const read: RemotePivotRead = {
      ...request,
      source: this.source,
      schema: this.schema,
      query: revision.query,
      revision: revision.number,
      snapshot,
      expired: revision.expired !== null,
      release,
      blockSize: this.blockSize,
      meta: revision.meta!,
      first: null,
      writers,
      targets,
    };
    return import("./remote-readers.ts")
      .then(({ readPivot }) => readPivot(read))
      .catch((error) => {
        release();
        throw error;
      });
  }

  /**
   * Before the first answer, the columns across are not known: an export
   * asks for its own first window (and snapshot), and generates its columns
   * from it as the grid would. Null once the grid has its answer.
   */
  [PREPARE_EXPORT](at: string, signal: AbortSignal | undefined): Promise<PreparedExport> | null {
    this.current();
    const revision = this.#revision;
    if (revision.meta) return null;
    const preparation: PivotPreparation = {
      at,
      signal,
      source: this.source,
      schema: this.schema,
      query: revision.query,
      revision: revision.number,
      blockSize: this.blockSize,
      writers: this.#writers,
      columns: this.columnList,
      placed: copyColumns(this.#placed),
      locale: this.locale,
    };
    return import("./remote-readers.ts").then(({ preparePivot }) => preparePivot(preparation));
  }

  /** Copy writes the focused cell: a selected row stands for its records, which the pivot does not show. */
  [COPY_ROWS](): CopiedRows {
    return this.selectionStore.get(this.channel)
      ? (this.messages.copyPivotRows ?? PIVOT_ROWS)
      : null;
  }

  // Sorting

  /** The query's sort, by column ids: the columns it sorts by, whether shown now or not. */
  get sort(): readonly SortKey[] {
    const query = this.#revision.query;
    if (this.#sorted?.query !== query)
      this.#sorted = {
        query,
        keys: Object.freeze(
          (query.pivot.sort ?? []).map((key) =>
            Object.freeze({ field: sortId(this.#writers, key), order: key.order ?? "ascending" }),
          ),
        ),
      };
    return this.#sorted.keys;
  }

  /**
   * Sorts the pivot's rows by these columns (ids, as `sort` gives them) in
   * a new query; see `setQuery`. The source orders rows by their keys
   * down where these tie.
   */
  setSort(keys: readonly SortKey[]): void {
    this.current();
    const { query } = this.#revision;
    const { writers, targets, meta } = this.#generated!;
    // Columns shown or hidden, and those the query sorts by now, which may not be.
    const known = new Map<string, GridPivotSort>();
    for (const key of query.pivot.sort ?? []) {
      const { order: _, ...target } = key as GridPivotSort & { order?: string };
      known.set(sortId(this.#writers, key), target as GridPivotSort);
    }
    for (const [id, target] of targets)
      known.set(id, sortTarget(writers, target, meta?.across ?? []));
    const sort = keys.map(({ field, order }, i) => {
      const target = known.get(field);
      if (!target)
        throw new Error(
          `${SURFACE} setSort[${i}].field: no column ${JSON.stringify(field)}; sort by a column's id`,
        );
      return order === undefined ? target : { ...target, order };
    });
    this.setQuery({
      ...query,
      pivot: { ...query.pivot, sort },
    } as unknown as GridPivotQueryInput<S>);
  }

  /** Proposes a header sort by column ids, without changing the query (see `sortMode`). */
  proposeSort(column: string, { additive = false }: { additive?: boolean } = {}): GridSortRequest {
    const { pivot } = this.column(column);
    const keys = this.sort;
    const order = nextOrder(keys, column);
    return Object.freeze({
      sort: cycled(keys, column, order, additive),
      column,
      pivot: pivot!,
      additive,
      revision: this.revision,
    });
  }

  /** Commits a header sort in one query; see `setQuery`. */
  cycleSort(column: string, options?: { additive?: boolean }): void {
    this.setSort(this.proposeSort(column, options).sort);
  }

  isExpanded(): boolean {
    return false;
  }

  expandedKeys(): GroupKey[] {
    return [];
  }

  setExpanded(): void {
    throw new TypeError(
      `${SURFACE} setExpanded: a pivot's rows are combinations of keys, which do not expand`,
    );
  }

  // Selection

  get selectionRevision(): number {
    return this.selectionStore.revision;
  }

  /** Rows selected: keys selected elsewhere, or null for a condition, which only the source can count. */
  get selectedCount(): number | null {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return 0;
    return selection.kind === "keys" ? selection.keys.length : null;
  }

  /**
   * Whether the row's records are selected, as far as the model knows: a
   * selection it made of the query as it stands (filter and keys down) of
   * this row's records, or of every row's. A condition from elsewhere is
   * not read here: rows stand for records it may select some of.
   */
  selectionState(rowIndex: number): SelectionState {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return "none";
    const { block, row } = this.#at(rowIndex);
    if (block?.state !== "loaded") return "none";
    const scope = this.#ownScope(selection);
    if (!scope) return "none";
    return scope.path === null || groupId(scope.path) === groupId(block.page!.keys[row]!)
      ? "all"
      : "none";
  }

  /**
   * Selects the records of a loaded row: those the query's filter and the
   * row's keys down keep, as a condition (records the source adds later
   * too). A row selected alone, toggled, clears it; ranges are refused.
   */
  protected applySelect(rowIndex: number, mode: SelectMode): void {
    const { block, row } = this.#at(rowIndex);
    if (block?.state !== "loaded") {
      this.#say(this.messages.selectLoading ?? "Rows still loading cannot be selected");
      return;
    }
    if (mode === "range" || mode === "addRange") {
      this.#say(
        this.messages.selectPivotRow ??
          "A pivot's rows select their records one row at a time; select a row by itself",
      );
      return;
    }
    if (mode === "toggle" && this.selectedAlone(rowIndex)) {
      this.writeSelection(this.selectionStore, this.channel, null);
      return;
    }
    this.#select(block.page!.keys[row]!);
  }

  /** Selects every record the query's filter keeps. */
  protected applySelectAll(): void {
    this.#select(null);
  }

  protected selectedAlone(rowIndex: number): boolean {
    const current = this.selectionStore.get(this.channel);
    const { block, row } = this.#at(rowIndex);
    if (!current || block?.state !== "loaded") return false;
    const scope = this.#ownScope(current);
    return (
      scope !== null &&
      scope.path !== null &&
      groupId(scope.path) === groupId(block.page!.keys[row]!)
    );
  }

  protected applyClearSelection(): boolean {
    const store = this.selectionStore;
    const had = store.get(this.channel) !== null || this.rangeAnchor !== null;
    this.rangeAnchor = null;
    if (store.get(this.channel) !== null) this.writeSelection(store, this.channel, null);
    return had;
  }

  /**
   * Stops asking the source for rows, aborts requests in flight, releases
   * the snapshot (once no export reads it), and drops the rows loaded.
   */
  override dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#stop();
    followers.unregister(this);
    this.#end(this.#revision);
    this.#error = null;
    this.#settling.stop();
    super.dispose();
  }

  // For the shared model (base.ts)

  protected catchUp(previous: GridDisplay | undefined): GridDisplay {
    const revision = this.#revision;
    // Columns follow the answer's keys across, and the writers of the query and settings.
    const generated = this.#generated;
    if (
      generated?.writers !== this.#writers ||
      (revision.meta !== null && generated.meta !== revision.meta)
    ) {
      const placed = this.#place(null);
      this.regenerate(placed.columns, placed.contents);
    }
    if (
      previous &&
      this.#seenArrangement === this.#arrangement &&
      this.#seenRevision === revision.number
    )
      return previous;
    const keep = this.#seenRevision === revision.number;
    this.#seenArrangement = this.#arrangement;
    this.#seenRevision = revision.number;
    return { length: this.#length(), keep };
  }

  protected refAt(rowIndex: number): GridRef {
    return { scope: this.#revision.token, id: rowIndex };
  }

  protected find(ref: GridRef): number {
    const { id } = ref;
    return ref.scope === this.#revision.token && typeof id === "number" && id < this.#length()
      ? id
      : -1;
  }

  /** The columns generated now catch up with the answer before they are read. */
  protected override generated(): void {
    this.current();
  }

  // Columns and rows

  /**
   * The columns as generated now, laid out as they are, or as `given`
   * says. Until a query's first answer, one of the same columns across
   * (another sort, filter, or bound) shows the last answer's.
   */
  #place(given: readonly GridColumn[] | null): {
    columns: Column[];
    contents: Map<string, ColumnContent>;
  } {
    const writers = this.#writers;
    const previous = this.#generated;
    const meta =
      this.#revision.meta ??
      (previous && sameColumns(previous.writers, writers) ? previous.meta : null);
    const { described, targets } = describePivot(writers, meta);
    const placed = this.#placed.place(described, this.columnList, given);
    this.#generated = { writers, meta, targets };
    return placed;
  }

  #column(columnIndex: number): PlacedColumn {
    const column = this.columnLayout[columnIndex] as PlacedColumn | undefined;
    if (!column) throw new RangeError(`Column ${columnIndex} is not shown`);
    return column;
  }

  /** Rows shown: the pivot's, or until the source says, as many as the last query's (a block at least). */
  #length(): number {
    const { meta, provisional } = this.#revision;
    return meta ? meta.total : Math.max(provisional, this.blockSize);
  }

  #at(rowIndex: number): { block: Block | undefined; row: number; ref: GridRef } {
    const length = this.current().length;
    if (!(Number.isInteger(rowIndex) && rowIndex >= 0 && rowIndex < length))
      throw new RangeError(`Row ${rowIndex} is not among the grid's ${length} rows`);
    const index = Math.floor(rowIndex / this.blockSize);
    return {
      block: this.#revision.blocks.get(index),
      row: rowIndex - index * this.blockSize,
      ref: this.refAt(rowIndex),
    };
  }

  /** The totals as the source answered them, for the columns as generated from that answer. */
  #totalsOf(): Pick<TotalsSource, "writer" | "read"> {
    const { writers, targets } = this.#generated!;
    return pivotTotalsRow(writers, targets, this.#revision.meta!);
  }

  /** Where the totals are: with the first answer, which every window repeats; failed with it. */
  #totalsState(): "loading" | "loaded" | "failed" {
    const revision = this.#revision;
    if (revision.meta) return "loaded";
    return revision.expired !== null || (this.#error !== null && revision.snapshot === null)
      ? "failed"
      : "loading";
  }

  // Requests

  #validate(input: GridPivotQueryInput<S>): GridPivotQuery {
    if (typeof input !== "object" || input === null || !("pivot" in input))
      throw new TypeError(
        `${SURFACE} query.pivot: expected a pivot such as { by: ["region"], across: "service", aggregate: [{ op: "count", as: "n" }] }; show records with createRemoteGridModel`,
      );
    const query = validatePivotQuery(
      { ...input, version: input.version ?? 1, source: input.source ?? this.schema.source },
      this.schema,
    ) as GridPivotQuery;
    const { pivot } = query;
    const keys = pivot.maxKeys ?? MAX_KEYS;
    const columns = keys * pivot.aggregate.length;
    if (columns > this.#generatedColumns)
      throw new RangeError(
        `${SURFACE} query.pivot.maxKeys: ${keys} keys across of ${pivot.aggregate.length} aggregates make ${columns} columns, past the grid's limit of ${this.#generatedColumns}; lower maxKeys, or raise limits.generatedColumns`,
      );
    return query;
  }

  /** Shows a new revision of `query`, keeping the scroll offset; the focus waits on its column's header. */
  #replace(query: GridPivotQuery, writers: PivotWriters) {
    const old = this.#revision;
    const focus = this.focus;
    // A focus on the totals row stays there.
    const totals = focus !== null && focus.rowIndex === this.rowCount;
    // A new query is asked for at once, not after a jump that was settling.
    this.#settling.stop();
    this.#wantedFirst = -1;
    // As many rows as the last query showed, until the source says; none of other keys down.
    const regrouped =
      groupingId(old.query.pivot.by, old.query) !== groupingId(query.pivot.by, query);
    const revision = revisionOf(++this.#revisions, query, regrouped ? 0 : this.#length());
    this.#revision = revision;
    this.#writers = writers;
    this.rangeAnchor = null;
    this.#error = null;
    this.#arrangement++;
    // The old query's requests are aborted and its snapshot released once the
    // new one is in place: the source's hooks may start another.
    this.#end(old);
    if (this.#revision !== revision) return;
    if (focus && focus.rowIndex >= 0 && !totals) {
      // Its column's header, or where that column was if the new query has none.
      const layout = this.columnLayout;
      const column = layout.some(({ id }) => id === focus.column)
        ? focus.column
        : layout[Math.min(focus.columnIndex, layout.length - 1)]?.id;
      if (column !== undefined) {
        this.focusCell(-1, column, { reveal: false });
        return;
      }
    }
    this.notify();
  }

  /** Aborts a revision's requests and releases its snapshot, once no export reads it. */
  #end(revision: Revision) {
    for (const block of revision.blocks.values()) this.#abort(block);
    revision.blocks.clear();
    revision.expired = null;
    revision.ended = true;
    const { snapshot } = revision;
    if (snapshot !== null && revision.holds === 0) later(() => this.source.release?.(snapshot));
  }

  #abort(block: Block) {
    if (block.state !== "loading") return;
    // Everything kept in order first: the source's abort listeners run
    // synchronously, and may do anything.
    const controller = block.controller;
    block.state = "aborted";
    block.controller = null;
    const { revision } = block;
    if (revision.blocks.get(block.index) === block) revision.blocks.delete(block.index);
    this.#loading--;
    // The request that was to start the snapshot: the next one starts it.
    if (revision.snapshot === null) revision.starting = false;
    if (controller) later(() => controller.abort());
  }

  #schedule() {
    if (this.#planned || this.#disposed) return;
    this.#planned = true;
    queueMicrotask(() => {
      this.#planned = false;
      this.#plan();
    });
  }

  /**
   * Asks for the blocks the view needs, as a remote grid does: those in
   * view, the focused row's, then a block ahead in the direction of
   * scrolling; requests far from the view are aborted, and after a jump,
   * requests wait for the scrolling to settle.
   */
  #plan() {
    if (this.#disposed) return;
    const revision = this.#revision;
    const length = this.current().length;
    const size = this.blockSize;
    const { first, last } = rowsInView(this.top, this.viewportHeight, this.rowHeight, length);
    const focus = this.focus?.rowIndex ?? -1;
    /** Adds the blocks of rows `[from, to)`, in order. */
    const add = (into: Set<number>, from: number, to: number) => {
      if (from >= to) return;
      const end = Math.min(to, length);
      for (let index = Math.floor(Math.max(0, from) / size); index * size < end; index++)
        into.add(index);
    };
    const wanted = new Set<number>();
    add(wanted, first, last);
    if (focus >= 0) add(wanted, focus, focus + 1);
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
    const kept = new Set(wanted);
    add(kept, first - 2 * size, last + 2 * size);
    for (const block of revision.blocks.values())
      if (block.state === "loading" && !kept.has(block.index)) this.#abort(block);
    this.#wantedFirst = first;
    this.#wantedLast = last;
    this.#wantedFocus = focus;
    this.#wantedDown = down;
    // The cache keeps those, and the blocks of rows the DOM grid mounts around the view.
    const rendered = new Set<number>();
    add(rendered, first - MOUNTED, last + MOUNTED);
    this.#rendered = rendered;
    this.#working = new Set([...wanted, ...rendered]);
    // Windows the source refused on their own, back in view after leaving it, are asked again.
    const returned = refusedReturning(revision.blocks, (index) => rendered.has(index));
    const evicted = this.#evict();
    try {
      if (this.#settling.waits(far, first, focus !== previousFocus)) return;
      if (revision.expired !== null || revision.starting) return;
      for (const index of wanted) {
        if (this.#loading >= this.#limits.maxRequests) break;
        if (revision.blocks.has(index)) continue;
        if (revision.meta && index * size >= revision.meta.total) continue;
        this.#request(index);
        // The first answer starts the snapshot the others are read from.
        if (revision.snapshot === null) break;
      }
    } finally {
      if (evicted || returned) this.#changed();
    }
  }

  #request(index: number) {
    const revision = this.#revision;
    if (this.#disposed) return;
    const controller = new AbortController();
    const block: Block = {
      revision,
      index,
      state: "loading",
      controller,
      page: null,
      version: 0,
      used: ++this.#ticks,
      bytes: 0,
      refusal: null,
      away: false,
    };
    revision.blocks.set(index, block);
    this.#loading++;
    if (revision.snapshot === null) revision.starting = true;
    const request: PivotRequest = {
      query: revision.query,
      revision: revision.number,
      schemaVersion: this.schema.version,
      snapshot: revision.snapshot,
      offset: index * this.blockSize,
      limit: this.blockSize,
    };
    Promise.resolve()
      .then(() => {
        // Asked a microtask later: not for a block no longer wanted, nor of a snapshot expired meanwhile.
        if (!this.#current(block)) throw DROPPED;
        if (revision.expired) throw revision.expired;
        return this.source.pivot!(request, controller.signal);
      })
      .then(
        (data) => this.#arrived(block, request, data),
        (error) => this.#settle(block, error),
      );
  }

  /** Whether an answer is still wanted: its block is the one asked for, of the query shown. */
  #current(block: Block): boolean {
    const { revision } = block;
    return (
      !this.#disposed &&
      revision === this.#revision &&
      revision.blocks.get(block.index) === block &&
      block.state === "loading"
    );
  }

  #arrived(block: Block, request: PivotRequest, data: PivotWindow) {
    // A first answer started a snapshot of its own, which the grid releases
    // once it reads none of it: dropped, or refused below.
    const unread = () => {
      const snapshot = (data as { snapshot?: unknown } | null)?.snapshot;
      if (request.snapshot === null && typeof snapshot === "string")
        later(() => this.source.release?.(snapshot));
    };
    if (!this.#current(block)) {
      unread();
      return;
    }
    const { revision } = block;
    let checked: { meta: PivotMeta; page: PivotPage };
    try {
      checked = checkPivotWindow(data, request, this.schema);
      if (revision.meta && !sameMeta(revision.meta, checked.meta))
        throw new GridSourceError(
          "invalid-response",
          "The pivot's answer says other keys across, totals, or rows than the snapshot's other answers",
        );
    } catch (error) {
      unread();
      this.#settle(block, error);
      return;
    }
    this.#loading--;
    block.controller = null;
    if (revision.snapshot === null) {
      revision.snapshot = data.snapshot;
      revision.starting = false;
    }
    revision.meta ??= checked.meta;
    const { page } = checked;
    if (page.length === 0) {
      // Past the end: the pivot is shorter than shown.
      revision.blocks.delete(block.index);
      this.#changed();
      return;
    }
    block.page = page;
    block.bytes = bytesOf(page);
    block.version = ++this.#versions;
    block.state = "loaded";
    this.#evict();
    this.#changed();
  }

  /** A request failed: its block shows as failed, and the grid says why. */
  #settle(block: Block, error: unknown) {
    if (!this.#current(block)) return;
    const { revision } = block;
    this.#loading--;
    block.controller = null;
    const failure = sourceError(error);
    if (failure.code === "window-refused") {
      // That window alone: its rows show as not loaded, and the rest reads on.
      block.state = "refused";
      block.refusal = failure;
      block.away = !this.#rendered.has(block.index);
      block.used = ++this.#ticks;
    } else {
      block.state = "failed";
      if (failure.code === "snapshot-expired") revision.expired ??= failure;
      else this.#error = failure;
    }
    if (revision.snapshot === null) revision.starting = false;
    this.#evict();
    this.#changed();
  }

  /**
   * Drops blocks past the cache's limits, farthest from the view first;
   * those the view wants stay. Whether it dropped any.
   */
  #evict(): boolean {
    const first = this.#wantedFirst;
    const last = this.#wantedLast;
    const size = this.blockSize;
    const kept: { block: Block; distance: number }[] = [];
    for (const block of this.#revision.blocks.values()) {
      if (block.state === "loading" || this.#working.has(block.index)) continue;
      const start = block.index * size;
      const distance = start >= last ? start - last : Math.max(0, first - start - size);
      kept.push({ block, distance });
    }
    const going = evicted(kept, {
      blocks: this.#limits.cachedBlocks,
      bytes: this.#limits.cacheBytes,
    });
    for (const block of going) this.#revision.blocks.delete(block.index);
    return going.length > 0;
  }

  #changed() {
    this.#arrangement++;
    this.notify();
  }

  #say(text: string) {
    this.#message = { text, count: (this.#message?.count ?? 0) + 1 };
    this.notify();
  }

  // Selection

  #selectionChanged() {
    this.#scope = this.#scopeNow();
    this.notify();
  }

  /** Selects the records of the row with keys down `path`, or every record of the query (null). */
  #select(path: GroupKey | null) {
    const { query } = this.#revision;
    this.#publish(matchingSelection(query, query.pivot.by, path), path);
  }

  /** The keys down now, as a selection's scope holds while they do. */
  #grouping(): string {
    const { query } = this.#revision;
    return groupingId(query.pivot.by, query);
  }

  /** The scope of a selection the model made of its query as it stands (filter and keys down). */
  #ownScope(selection: RemoteSelection): Scope | null {
    const scope = this.#scopeNow();
    return scope?.selection === selection &&
      scope.filter === JSON.stringify(this.#revision.query.filter ?? null) &&
      scope.by === this.#grouping()
      ? scope
      : null;
  }

  /**
   * The scope the channel's selection was published with by the model:
   * that of the publication under way when the store is at its revision,
   * or the one installed, while its selection is the channel's.
   */
  #scopeNow(): Scope | null {
    const current = this.selectionStore.get(this.channel);
    const pending = this.#pending;
    const version = this.selectionStore.version(this.channel);
    if (pending && pending.version === version && current?.kind === "matching") {
      const { version: _, ...scope } = pending;
      return { ...scope, selection: current };
    }
    return this.#scope?.selection === current ? this.#scope : null;
  }

  /** Puts a row's or every row's records in the channel, which the model then shows selected. */
  #publish(selection: RemoteSelection, path: GroupKey | null) {
    const store = this.selectionStore;
    const outer = this.#pending;
    this.#pending = {
      path,
      filter: JSON.stringify(this.#revision.query.filter ?? null),
      by: this.#grouping(),
      version: store.version(this.channel) + 1,
    };
    try {
      this.writeSelection(store, this.channel, selection);
    } finally {
      this.#pending = outer;
    }
  }
}

/**
 * A grid model of a pivot a source computes (`GridSource.pivot`): a row
 * per combination of keys down, and a column per field down, per key
 * across and aggregate, and per total, read in blocks as they come into
 * view. See `RemotePivotModel`.
 *
 * ```ts
 * const model = createRemotePivotModel({
 *   source,
 *   query: {
 *     timeZone: "America/New_York",
 *     pivot: {
 *       by: ["region"],
 *       across: { field: "placed", unit: "month" },
 *       aggregate: [{ op: "sum", field: "amount", as: "sales" }],
 *       totals: true,
 *     },
 *   },
 *   rowColumns: { region: { title: "Region" } },
 *   aggregates: { sales: { format: { maximumFractionDigits: 2 } } },
 * });
 * createRemotePivotGrid(element, { model, ariaLabel: "Monthly sales by region" });
 * ```
 * @experimental
 */
export function createRemotePivotModel<S extends Schema>(
  options: RemotePivotModelOptions<S>,
): RemotePivotModel<S> {
  return new RemotePivotModel(options);
}

/** Refuses options a pivot's model does not take, before anything is made. */
function checkOptions<S extends Schema>(options: RemotePivotModelOptions<S>) {
  if (typeof options !== "object" || options === null)
    throw new TypeError(`${SURFACE}: expected options such as { source, query }`);
  const given = options as unknown as Record<string, unknown>;
  for (const [key, correction] of [
    ["columns", "its columns are generated; lay them out with setColumns"],
    ["totals", "its totals are its query's; give pivot.totals"],
    ["scales", "its cells have no looks; drop scales"],
    ["encode", "its cells have no looks; drop encode"],
  ] as const)
    if (given[key] !== undefined) throw new Error(`${SURFACE} ${key}: ${correction}`);
  if (typeof options.source?.pivot !== "function")
    throw new Error(
      `${SURFACE} source: the source answers no pivots; give it pivot(request, signal), as memorySource has`,
    );
  return options;
}

function revisionOf(number: number, query: GridPivotQuery, provisional: number): Revision {
  return {
    number,
    token: Object.freeze({ revision: number }),
    query,
    snapshot: null,
    starting: false,
    expired: null,
    holds: 0,
    ended: false,
    meta: null,
    provisional,
    blocks: new Map(),
  };
}

/** Whether two queries' writers generate the same columns across from the same keys: their grouping and aggregates. */
function sameColumns(a: PivotWriters, b: PivotWriters): boolean {
  return (
    a.grouping === b.grouping &&
    a.aggregates.length === b.aggregates.length &&
    a.aggregates.every(
      (one, k) => JSON.stringify(one.identity) === JSON.stringify(b.aggregates[k]!.identity),
    )
  );
}

/** Bytes a block keeps: its arrays, its digits, and its keys at two bytes a character. */
function bytesOf(page: PivotPage): number {
  let bytes =
    resultBytes(page.cells) +
    page.present.byteLength +
    (page.rowTotals ? resultBytes(page.rowTotals) : 0) +
    digitsBytes({ cells: page.digits ?? [], totals: page.rowTotalsDigits ?? [] });
  for (const key of page.keys) {
    bytes += 16;
    for (const value of key) bytes += typeof value === "string" ? 2 * value.length + 16 : 8;
  }
  return bytes;
}

const followers = /* @__PURE__ */ new FinalizationRegistry<() => void>((stop) => stop());

/** The numeric slots, optional marker bytes and one entry per distinct label. */
function resultBytes({ values, several, labels }: PivotPage["cells"]): number {
  let bytes = values.byteLength + (several?.byteLength ?? 0);
  if (labels) for (const label of labels) bytes += 8 + 16 + label.length * 2;
  return bytes;
}
