// A pivot a source computes (`GridSource.pivot`), in a grid: imported as
// `herceg/grid/remote` with its DOM grid. Its rows are the pivot's, one per
// combination of the keys down, read in blocks from one snapshot per query
// as they come into view, as a remote grid's records are (remote-blocks.ts).
// A block holds the cells of its rows under one block of the keys across, of
// the size the source declares. Each block of keys is a list of its own,
// side by side with the others, which the shared model loads, aborts, and
// lets go of as it does any lists (`Beside`); a row's keys down and totals,
// which every block of its rows says, are kept once beside them (`Heads`).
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
import { REMOTE_PIVOT_NAMES } from "../options/grid-names.ts";
import { refuseUnknown } from "../options/refuse.ts";
import {
  type Column,
  type GridCellRead,
  type GridDisplay,
  type GridPresentation,
  type GridRange,
  type GridRef,
  type GridSettings,
  type GridTotalsRow,
  type SelectionState,
  type SelectMode,
  type TotalsSource,
  totalsRow,
} from "./base.ts";
import { copyColumns, GeneratedColumns, type PivotGridColumn } from "./column-order.ts";
import { type ColumnContent, EMPTY_CELL, type FormatSettings, type GridColumn } from "./columns.ts";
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
import { plain } from "./looks.ts";
import type { PivotColumnOptions, PivotRowColumnOptions } from "./pivot.ts";
import { MAX_KEYS, validatePivotQuery } from "./pivot-query.ts";
import {
  acrossBlock,
  acrossBlockSize,
  checkPivotWindow,
  firstAcrossBlock,
  type PivotCells,
  type PivotHeads,
  type PivotMeta,
  type PivotRequest,
  type Results,
} from "./pivot-source.ts";
import type { GridPivotQuery, GridPivotQueryOf, GridPivotSort } from "./query.ts";
import { type Beside, groupingOf, RemoteModel } from "./remote-base.ts";
import {
  type BlockOptions,
  blockOf,
  newRevision,
  type PlaceholderState,
  placeholderState,
  placeholderText,
  placeholderVersion,
} from "./remote-blocks.ts";
import type { GridPivotQueryInput, RemoteGridStatus } from "./remote-model-types.ts";
import { AcrossScroll } from "./remote-pivot-across.ts";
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
  sortTitle,
} from "./remote-pivot-columns.ts";
import type { PivotPreparation, RemotePivotRead } from "./remote-pivot-export.ts";
import { digitsBytes } from "./remote-requests.ts";
import type { RemoteSelectionStore } from "./remote-selection.ts";
import type { BlockList, RemoteBlock, RemoteRevision } from "./remote-types.ts";
import type { GridSource } from "./source.ts";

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
   * aggregates, at most `generatedColumns` (1,024 by default). It bounds
   * the columns the page holds, not what one request asks for, which is a
   * block of the keys (`acrossBlockSize` of the source's schema).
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

/** One query's answer: the pivot's rows, in a list for each block of its keys across. */
interface Revision extends RemoteRevision {
  readonly query: GridPivotQuery;
  /** Its lists, by the place of their block across: the first alone until the first answer says how many keys there are. */
  readonly across: List[];
  /** What every window of the snapshot says: null until the first answer. */
  meta: PivotMeta | null;
  /** The keys and totals of rows, by their block down. */
  readonly heads: Map<number, Heads>;
  /** The totals of each block's keys across, by its place, which every window of it repeats: none until one comes, or where the query asks for none. Exports read it too. */
  columnTotals: (Results | null)[];
  /** Rows shown before the first answer: as many as the last query's. */
  readonly provisional: number;
}

/** The pivot's rows, with their cells under one block of its keys across. */
interface List extends BlockList {
  /** The place of its block of keys among them. */
  readonly place: number;
  total: number | null;
  readonly blocks: Map<number, Block>;
}

interface Block extends RemoteBlock {
  cells: PivotCells | null;
}

/**
 * The keys and totals of a block of rows, however many blocks hold cells of
 * them. They stay while a block of the rows does, or the grid shows them.
 */
interface Heads extends PivotHeads {
  readonly bytes: number;
  /** Counts changes of what the rows' cells show, which `shown` says. */
  version: number;
  shown: string;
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
export class RemotePivotModel<S extends Schema = Schema> extends RemoteModel<S, Schema> {
  readonly #generatedColumns: number;
  readonly #presentation: PivotPresentation;
  #revision: Revision;
  #revisions = 0;
  /** What writes the columns, of the query and the grid's settings. */
  #writers: PivotWriters;
  #generated: Generated | null = null;
  readonly #placed = new GeneratedColumns();
  /** Keys across a request asks for, as the source declares. */
  readonly #acrossSize: number;
  readonly #scroll: AcrossScroll;
  /** The places of the blocks across in view as requests were last planned, and the lists asked for as the scrolling last rested. */
  #inView: readonly number[] = [0];
  #rested: ReadonlySet<BlockList> = new Set();
  #versions = 0;
  /** The query's sort as column ids, made once per query. */
  #sorted: { query: GridPivotQuery; keys: readonly SortKey[] } | null = null;
  readonly #totalsSource: TotalsSource = {
    key: () =>
      `${this.#revision.number} ${this.#totalsState()} ${this.#revision.across.map((list) => (this.#totalsIn(list) ? "" : this.#awaiting(list.blocks.values())))}`,
    state: () => this.#totalsState(),
    // Writers are made again as the columns are generated again.
    totals: () => this.#generated,
    writer: (column) => this.#totalsOf().writer(column),
    read: (column) => {
      const state = this.#totalsState();
      if (state !== "loaded") return { state, value: undefined, kind: null };
      const list = this.#listAt(column.id);
      if (list && !this.#totalsIn(list)) return this.#unread(this.#awaiting(list.blocks.values()));
      return this.#totalsOf().read(column);
    },
    look: () => undefined,
  };
  readonly #totalsRow = totalsRow(this, this.#totalsSource, () => this.settings);

  constructor(options: RemotePivotModelOptions<S>) {
    super(checkOptions(options), SURFACE);
    const generated = options.limits?.generatedColumns ?? 1024;
    if (!(Number.isSafeInteger(generated) && generated > 0))
      throw new RangeError(
        `${SURFACE} limits.generatedColumns: expected a whole number of columns, 1 or more; received ${generated}`,
      );
    this.#generatedColumns = generated;
    this.#acrossSize = acrossBlockSize(this.schema);
    this.#scroll = new AcrossScroll(this.settleDelay, this.plan.bind(this));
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
    const query = this.#validate(options.query);
    this.#writers = pivotWriters(query, this.schema, this.settings, this.#presentation);
    this.#revision = this.#start(query, 0);
    const placed = this.#place(null);
    this.takeColumns(placed.columns, placed.contents);
    this.connect();
  }

  /** A new revision of `query`, showing `rows` rows until the source says. */
  #start(query: GridPivotQuery, rows: number): Revision {
    const revision: Revision = {
      ...newRevision(++this.#revisions, query),
      lists: new Map(),
      across: [],
      meta: null,
      heads: new Map(),
      columnTotals: [],
      provisional: rows,
    };
    this.#addList(revision);
    return revision;
  }

  /** The list of the next block of keys across. */
  #addList(revision: Revision) {
    const place = revision.across.length;
    const id = String(place);
    const total = revision.meta?.total ?? null;
    const list: List = { revision, id, place, total, blocks: new Map() };
    revision.across.push(list);
    revision.lists.set(id, list);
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

  get status(): RemotePivotStatus {
    const { meta, heads } = this.#revision;
    const status = this.blockStatus();
    let { bytes } = status;
    for (const rows of heads.values()) bytes += rows.bytes;
    return {
      ...status,
      bytes,
      total: meta?.total ?? null,
      // A pivot's windows say how many rows it has: it has no estimate.
      estimate: null,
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
   * `messages` (see `BaseGridModel.update`), and whether it reads `ahead`. A
   * pivot's cells have no looks, and its totals are its query's.
   */
  override update(
    options: Pick<GridPresentation<S>, "fields" | "totalsLabel" | "messages"> & {
      ahead?: boolean | undefined;
    },
  ): void {
    if (typeof options === "object" && options !== null) {
      for (const key of ["scales", "encode"])
        if (key in options)
          throw new Error(
            `${SURFACE} update.${key}: a remote pivot's cells have no looks; use ${this.updatable}`,
          );
      if ("totals" in options)
        throw new Error(
          `${SURFACE} update.totals: a pivot's totals are its query's; give pivot.totals to setQuery`,
        );
    }
    super.update(options);
  }

  protected override get updatable(): string {
    return "fields, totalsLabel, messages, or ahead";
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
    const { index, heads, row } = this.#at(rowIndex);
    const { across, meta } = this.#revision;
    const shown = {
      ref: this.refAt(rowIndex),
      level: 1,
      setIndex: rowIndex,
      setSize: meta?.total ?? -1,
    };
    if (!heads) {
      const state = this.#awaitingRow(index);
      return {
        kind: "placeholder",
        ...shown,
        version: placeholderVersion(state),
        state,
        indent: 0,
      };
    }
    // The version moves as any block of the rows comes, fails, or goes: the
    // DOM grid then writes the rows' cells again.
    const cells = across
      .map((list) => {
        const block = list.blocks.get(index);
        if (block?.state !== "loaded") return placeholderState(block, list);
        this.touch(block);
        return block.version;
      })
      .join();
    if (cells !== heads.shown) {
      heads.shown = cells;
      heads.version = ++this.#versions;
    }
    return { kind: "row", ...shown, version: heads.version, key: heads.keys[row]! };
  }

  /** What is shown for cells none of `blocks` has loaded: loading while one may still come. */
  #awaiting(blocks: Iterable<Block>): PlaceholderState {
    const states = Array.from(blocks, ({ state }) => state);
    return (
      (["loading", "failed", "refused"] as const).find((state) => states.includes(state)) ??
      (this.#revision.expired ? "failed" : "loading")
    );
  }

  /** What rows of block `index` show before any block of them has loaded. */
  #awaitingRow(index: number): PlaceholderState {
    return this.#awaiting(this.#revision.across.flatMap(({ blocks }) => blocks.get(index) ?? []));
  }

  /** A cell not read, in a loaded row or the totals row: never empty, as an empty cell says no record has the combination. */
  #unread(state: PlaceholderState) {
    const { loading = "Loading…", notLoaded = "Not loaded" } = this.messages;
    const cell = { ...EMPTY_CELL, state };
    return state === "loading"
      ? { ...cell, text: "…", name: loading }
      : { ...cell, text: notLoaded };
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
    const { index, heads, row } = this.#at(rowIndex);
    const bare = { look: undefined, link: undefined };
    if (!heads) {
      const state = this.#awaitingRow(index);
      const text = id === layout[0]?.id ? placeholderText(state, this.messages) : "";
      return { ...EMPTY_CELL, state, text, ...bare };
    }
    let cells: PivotCells | null = null;
    if (target.kind === "across") {
      const list = this.#listOf(target.key);
      const block = list.blocks.get(index);
      if (block?.state !== "loaded")
        return { ...this.#unread(placeholderState(block, list)), ...bare };
      cells = block.cells;
    }
    return { ...pivotCell(writers, target, heads, cells, row), ...bare };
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
    this.shownColumn(columnIndex);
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
    const key = this.#keyAt(rowIndex);
    if (!key) throw new RangeError(`${SURFACE} rowValues: row ${rowIndex} is not loaded`);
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
    const release = this.holdSnapshot();
    const { writers, targets } = this.#generated!;
    const read: RemotePivotRead = {
      ...request,
      source: this.source,
      schema: this.schema,
      query: revision.query,
      revision: revision.number,
      snapshot: revision.snapshot,
      expired: revision.expired !== null,
      release,
      blockSize: this.blockSize,
      acrossSize: this.#acrossSize,
      meta: revision.meta!,
      columnTotals: revision.columnTotals,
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
      acrossSize: this.#acrossSize,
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
   * As in every grid, and of a column the query sorts by before an answer
   * names its key, or where `maxKeys` leaves it out.
   */
  override columnTitle(id: string): string {
    const title = super.columnTitle(id);
    if (title !== id) return title;
    const at = this.sort.findIndex(({ field }) => field === id);
    const key = this.#revision.query.pivot.sort?.[at];
    return key && !("field" in key) ? sortTitle(this.#writers, key) : id;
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

  /**
   * Whether the row's records are selected, as far as the model knows: a
   * selection it made of the query as it stands (filter and keys down) of
   * this row's records, or of every row's. A condition from elsewhere is
   * not read here: rows stand for records it may select some of.
   */
  selectionState(rowIndex: number): SelectionState {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return "none";
    const key = this.#keyAt(rowIndex);
    if (!key) return "none";
    const scope = this.ownScope(selection);
    if (!scope) return "none";
    return scope.path === null || groupId(scope.path) === groupId(key) ? "all" : "none";
  }

  /**
   * Selects the records of a loaded row: those the query's filter and the
   * row's keys down keep, as a condition (records the source adds later
   * too). A row selected alone, toggled, clears it; ranges are refused.
   */
  protected applySelect(rowIndex: number, mode: SelectMode): void {
    const key = this.#keyAt(rowIndex);
    if (!key) {
      this.say(this.messages.selectLoading ?? "Rows still loading cannot be selected");
      return;
    }
    if (mode === "range" || mode === "addRange") {
      this.say(
        this.messages.selectPivotRow ??
          "A pivot's rows select their records one row at a time; select a row by itself",
      );
      return;
    }
    if (mode === "toggle" && this.selectedAlone(rowIndex)) {
      this.writeSelection(this.selectionStore, this.channel, null);
      return;
    }
    this.selectMatching(key);
  }

  protected selectedAlone(rowIndex: number): boolean {
    const current = this.selectionStore.get(this.channel);
    const key = this.#keyAt(rowIndex);
    if (!current || !key) return false;
    const scope = this.ownScope(current);
    return scope !== null && scope.path !== null && groupId(scope.path) === groupId(key);
  }

  // For the shared models (base.ts, remote-base.ts)

  protected get active(): Revision {
    return this.#revision;
  }

  protected placeOf(rowIndex: number): { list: List; ordinal: number; run: number } {
    return { list: this.#revision.across[0]!, ordinal: rowIndex, run: Number.POSITIVE_INFINITY };
  }

  /**
   * The lists of the columns in view, those held at the edges too. Where no
   * column in view is of a key, one of those last in view, as rows need a
   * list to come from, and none is ahead. After a scroll sideways, the next
   * one that way is, once within another width of the view.
   */
  protected override beside(): Beside | null {
    const { across } = this.#revision;
    if (across.length === 1) return null;
    const { focus, left, top, columnLayout: layout } = this;
    const scroll = this.#scroll;
    scroll.follow({ left, top, layout, focus: focus && `${focus.rowIndex} ${focus.column}` });
    /** The lists of a range's columns, and of those held at the edges. */
    const listsOf = ({ columnStart, columnEnd }: GridRange): List[] => {
      const columns = layout.filter(
        ({ pinned }, at) => pinned || (at >= columnStart && at < columnEnd),
      );
      return [...new Set(columns.flatMap(({ id }) => this.#listAt(id) ?? []))];
    };
    const range = this.visibleRange({ rows: 0, columns: 0 });
    const { rowStart, columnStart, columnEnd } = range;
    const view = listsOf(range);
    const { direction } = scroll;
    const ahead: List[] | null = direction && view.length ? [] : null;
    if (!view.length) view.push(across[this.#inView[0]!] ?? across[0]!);
    this.#inView = view.map(({ place }) => place);
    // A focused cell of no key needs its row's keys alone, from whichever list has them.
    let row = focus?.rowIndex ?? -1;
    const block = Math.floor(row / this.blockSize);
    const key = this.#listAt(focus?.column);
    const focused = key ?? across.find(({ blocks }) => blocks.has(block)) ?? view[0]!;
    // A focused total comes with its key's cells of any rows: those asked for already, or in view.
    if (row === this.rowCount) {
      const pending = [...focused.blocks.values()].find(({ state }) => state === "loading");
      if (!key || this.#totalsIn(key)) row = -1;
      else row = pending ? pending.index * this.blockSize : Math.min(rowStart, row - 1);
    }
    for (let k = 1; ahead?.length === 0 && k <= columnEnd - columnStart; k++) {
      const next = this.#listAt(layout[direction > 0 ? columnEnd - 1 + k : columnStart - k]?.id);
      if (next && !view.includes(next)) ahead.push(next);
    }
    if (!scroll.moving) this.#rested = new Set([...view, focused, ...(ahead ?? [])]);
    return {
      view,
      focused: [focused],
      row,
      ahead,
      near: across.filter((list) => this.aside(list) <= this.blockSize),
      mounted: listsOf(this.visibleRange()),
    };
  }

  /** While the grid scrolls sideways, only blocks of the keys it last rested on. */
  protected override ready(list: BlockList): boolean {
    return !this.#scroll.moving || this.#rested.has(list);
  }

  /** A block of keys away counts as a block of rows. */
  protected override aside(list: BlockList): number {
    const { place } = list as List;
    return this.blockSize * Math.min(...this.#inView.map((other) => Math.abs(other - place)));
  }

  /** Rows keep their keys and totals while the view needs them, or a block of their cells is there. */
  protected override evict(): boolean {
    const dropped = super.evict();
    const { across, heads } = this.#revision;
    for (const index of heads.keys())
      if (
        !across.some(
          (list) => list.blocks.get(index)?.state === "loaded" || this.working(list, index),
        )
      )
        heads.delete(index);
    return dropped;
  }

  protected indexIn(_list: List, ordinal: number): number {
    return ordinal;
  }

  protected override end(revision: Revision): void {
    super.end(revision);
    this.#scroll.reset();
    this.#rested = new Set();
    revision.heads.clear();
    // Exports of the revision keep the ones they read.
    revision.columnTotals = [];
  }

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
    return this.display(previous, this.#length());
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

  /** Rows shown: the pivot's, or until the source says, as many as the last query's (a block at least). */
  #length(): number {
    const { meta, provisional } = this.#revision;
    return meta ? meta.total : Math.max(provisional, this.blockSize);
  }

  /** Where the row at `rowIndex` is: its block down, that block's keys and totals once loaded, and its row in it. */
  #at(rowIndex: number): { index: number; heads: Heads | undefined; row: number } {
    const length = this.current().length;
    if (!(Number.isInteger(rowIndex) && rowIndex >= 0 && rowIndex < length))
      throw new RangeError(`Row ${rowIndex} is not among the grid's ${length} rows`);
    const index = Math.floor(rowIndex / this.blockSize);
    return {
      index,
      heads: this.#revision.heads.get(index),
      row: rowIndex - index * this.blockSize,
    };
  }

  /** The keys down of the row at `rowIndex`, once loaded. */
  #keyAt(rowIndex: number): GroupKey | undefined {
    const { heads, row } = this.#at(rowIndex);
    return heads?.keys[row];
  }

  /** The list of the block across that column `id` is of, if it is of a key. */
  #listAt(id: string | undefined): List | undefined {
    const target = this.#generated!.targets.get(id ?? "");
    return target?.kind === "across" ? this.#listOf(target.key) : undefined;
  }

  /** The totals of a list's keys, once a window of it has come. */
  #totalsIn({ place }: List): Results | null | undefined {
    return this.#revision.columnTotals[place];
  }

  /** The list of a key across, by its place, once an answer has listed it. */
  #listOf(key: number): List {
    return this.#revision.across[Math.floor(key / this.#acrossSize)]!;
  }

  /** The totals as the source answered them, for the columns as generated from its first answer. */
  #totalsOf(): Pick<TotalsSource, "writer" | "read"> {
    const { writers, targets } = this.#generated!;
    const { meta, columnTotals } = this.#revision;
    return pivotTotalsRow(
      writers,
      targets,
      meta!,
      this.#acrossSize,
      (place) => columnTotals[place],
    );
  }

  /** Where the totals of all are: with the first answer, which every window repeats; failed with it. */
  #totalsState(): "loading" | "loaded" | "failed" {
    return this.#revision.meta ? "loaded" : this.awaited;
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
    this.restart();
    // As many rows as the last query showed, until the source says; none of other keys down.
    const regrouped = groupingOf(old.query) !== groupingOf(query);
    this.#revision = this.#start(query, regrouped ? 0 : this.#length());
    this.#writers = writers;
    // The old query's requests are aborted and its snapshot released once the
    // new one is in place.
    this.end(old);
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

  protected request(list: List, index: number): void {
    const revision = this.#revision;
    const { meta, heads } = revision;
    const size = this.#acrossSize;
    const block: Block = { ...blockOf(list, index), cells: null };
    const request: PivotRequest = {
      query: revision.query,
      revision: revision.number,
      schemaVersion: this.schema.version,
      snapshot: revision.snapshot,
      offset: index * this.blockSize,
      limit: this.blockSize,
      ...(meta ? acrossBlock(meta.across, list.place * size, size) : firstAcrossBlock(size)),
    };
    this.load(
      block,
      (signal) => this.source.pivot!(request, signal),
      (data) => {
        const columnTotals = this.#totalsIn(list);
        const held = heads.get(index);
        const page = checkPivotWindow(
          data,
          request,
          this.schema,
          revision.meta && { meta: revision.meta, heads: held, columnTotals },
        );
        return () => {
          if (!revision.meta) {
            revision.meta = page.meta;
            list.total = page.meta.total;
            while (revision.across.length * size < page.meta.across.length) this.#addList(revision);
          }
          revision.columnTotals[list.place] ??= page.columnTotals;
          // None past the end of a pivot shorter than was shown.
          if (page.heads.keys.length === 0) return false;
          block.cells = page.cells;
          block.bytes = cellBytes(page.cells);
          const rows = held ?? {
            ...page.heads,
            bytes: headBytes(page.heads),
            version: 0,
            shown: "",
          };
          block.shared = rows;
          heads.set(index, rows);
          return true;
        };
      },
    );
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
  refuseUnknown(SURFACE, options, REMOTE_PIVOT_NAMES);
  return options;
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

/** Bytes a block's cells keep. */
function cellBytes({ results, present }: PivotCells): number {
  return resultBytes(results) + present.byteLength;
}

/** Bytes rows' keys and totals keep: keys at two bytes a character. */
function headBytes({ keys, rowTotals }: PivotHeads): number {
  let bytes = rowTotals ? resultBytes(rowTotals) : 0;
  for (const key of keys) {
    bytes += 16;
    for (const value of key) bytes += typeof value === "string" ? 2 * value.length + 16 : 8;
  }
  return bytes;
}

/** The numeric slots, optional marker bytes, exact digits with a slot for each column's list, and one entry per distinct label. */
function resultBytes({ values, several, labels, digits }: Results): number {
  let bytes = values.byteLength + (several?.byteLength ?? 0);
  if (digits) bytes += 8 * digits.length + digitsBytes(digits);
  if (labels) for (const label of labels) bytes += 8 + 16 + label.length * 2;
  return bytes;
}
