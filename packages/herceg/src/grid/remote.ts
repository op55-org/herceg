// A grid model over rows that live elsewhere (a `GridSource`: a database
// behind an API, a worker), imported with its DOM grid as
// `herceg/grid/remote`. It shares the columns, scrolling, and focus of every
// grid model (base.ts); its rows are blocks of a query's answer that it
// asks the source for as they come into view, keeping a few around them.
//
// The answer is a tree of sibling lists: the query's rows, or for a grouped
// query the first level's groups, each group expanded holding the list of
// its groups below or its rows. A list knows its length (or how far it has
// been read, while the source has not said), holds the blocks loaded of it,
// and the lists of its expanded groups by their place in it, with prefix
// sums of the rows those show, so a row index finds its list and place by
// binary search per level. Nothing is kept per row of the answer, and an
// unloaded run of a million groups is one range.
//
// Each query (or refresh) is a revision of the model: requests carry its
// number and, after the first answer, the snapshot that answer started.
// Answers to an earlier revision, to a request since replaced, or for a list
// since collapsed are dropped; requests nothing needs any more are aborted.

import type { Fields } from "../data/expression.ts";
import { type GroupKey, groupId, type NamedAggregate } from "../data/groups.ts";
import type { SortKey } from "../data/order.ts";
import type { PositionField, Schema } from "../data/table.ts";
import { missingValue } from "../fields/display.ts";
import {
  BaseGridModel,
  type Column,
  cycled,
  type GridCellRead,
  type GridDisplay,
  type GridFocus,
  type GridPresentation,
  type GridRef,
  type GridSortRequest,
  type GridTotalsRow,
  type LookPresentation,
  nextOrder,
  type SelectionState,
  type SelectMode,
  type TotalsSource,
  totalsRow,
} from "./base.ts";
import { type CellBinding, drawsSymbols } from "./cells.ts";
import {
  type ColumnContent,
  columnId,
  describeColumns,
  type FormatSettings,
  type GridColumn,
  type PlacedColumn,
} from "./columns.ts";
import {
  COPY_ROWS,
  type CopiedRows,
  EXPORT_ROWS,
  type ReadRequest,
  type RowsRead,
} from "./export-rows.ts";
import { groupingId, groupLevels } from "./group-keys.ts";
import { keyWriter } from "./group-labels.ts";
import {
  type CellLook,
  compileEncodings,
  type Look,
  LookScales,
  type LookSettings,
  type LookTable,
  lookFields,
  lookOf,
  plain,
  withEncodingsCopied,
} from "./looks.ts";
import { namedDisplay } from "./named-aggregates.ts";
import {
  aggregateAs,
  aggregateKind,
  aggregatesOf,
  expressionFields,
  type GridAggregate,
  type GridRecordQuery,
  type GridRecordQueryOf,
  type GridSchema,
  groupField,
  type RowKey,
  sameAggregate,
  schemaFields,
  validateRecordQuery,
} from "./query.ts";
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
import type { RemoteRead } from "./remote-export.ts";
import {
  at,
  attach,
  bound,
  count,
  detach,
  filled,
  findGroup,
  groupFields,
  groupValue,
  hold,
  indexOf,
  isPrefix,
  keyOf,
  locate,
  place,
  recount,
  refOf,
  start,
} from "./remote-list.ts";
import type {
  GridQueryInput,
  RemoteGridMessage,
  RemoteGridModelOptions,
  RemoteGridRow,
  RemoteGridStatus,
  RemoteTotal,
} from "./remote-model-types.ts";
import { bytesOf, later, ownColumns, ownStates } from "./remote-requests.ts";
import {
  matchingSelection,
  type RemoteSelectionChange,
  type RemoteSelectionStore,
  remoteSelectionStore,
  rowSelected,
  selectionMeets,
  selectionSets,
} from "./remote-selection.ts";
import type { Block, List, RemoteSelection, Revision, Scope } from "./remote-types.ts";
import {
  groupCell,
  groupTexts,
  leafText,
  totalsOf,
  windowKinds,
  windowValue,
} from "./remote-windows.ts";
import {
  checkLocate,
  checkTotals,
  checkWindow,
  encodeGroupPath,
  type GridSource,
  GridSourceError,
  type LocateRequest,
  type LocateResult,
  type RowsRequest,
  type RowsWindow,
  sameKeys,
  type TotalsRequest,
  valueAt,
  type WindowColumn,
  type WindowRows,
  windowFields,
} from "./source.ts";

export type {
  GridPivotQueryInput,
  GridQueryInput,
  RemoteGridMessage,
  RemoteGridModelOptions,
  RemoteGridRow,
  RemoteGridStatus,
  RemoteTotal,
} from "./remote-model-types.ts";

/** Why copy writes no rows of a selection the grid has not loaded all of. */
/** Why a remote grid's looks take no rank tests. */
const RANKS = "a rank reads every row, which a remote grid does not hold; compare with a value";

/** A column's looks, copied as given: what it is named by, and its encodings. */
interface ColumnLooks {
  readonly key: string;
  readonly encode: unknown;
  readonly aggregateEncode: unknown;
  /** Whether its cells are a symbol cell's, which take `symbol`. */
  readonly symbols: boolean;
}

/** A remote grid's looks, compiled for each block's fields as blocks are read (see grid/looks.ts). */
interface RemoteLooks {
  readonly scales: LookScales;
  readonly settings: LookSettings;
  /**
   * The columns' and the rows' encodings, copied as given (blocks compile
   * them later, so a caller's later changes reach them only through
   * `update`), and whether any has channels.
   */
  readonly columns: readonly ColumnLooks[];
  readonly rows: unknown;
  readonly any: boolean;
  /** The fields channels on table rows read, which blocks of rows are asked for. */
  readonly fields: readonly string[];
  /** Each block's channels, by its fields: each column's (by id) and the rows'. */
  readonly blocks: WeakMap<Fields, { columns: Map<string, Look>; rows: Look | undefined }>;
}
/**
 * The state of one grid over a remote source. Reads are synchronous over
 * what is loaded; rows not loaded are placeholders, and the model asks for
 * them (and a block ahead of the view) as they come into view.
 * @experimental
 */
export class RemoteGridModel<S extends Schema = Schema> extends BaseGridModel<S> {
  readonly source: GridSource<S>;
  readonly schema: GridSchema<S>;
  readonly selectionStore: RemoteSelectionStore;
  readonly channel: string;
  readonly blockSize: number;
  readonly #limits: Required<BlockOptions>;
  readonly #maxExpanded: number;
  #revision: Revision;
  #revisions = 0;
  readonly #abortBlock = this.#abort.bind(this);
  /** Groups expanded, by id, in the order they were expanded: kept across queries grouped alike. */
  readonly #expanded = new Map<string, GroupKey>();
  /** Fields each row block holds, and the revision they are of: within one they only grow. */
  #fields: string[] = [];
  #fieldsOf = -1;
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
  /** The rows last wanted, for telling a jump from scrolling, and their blocks, which the cache keeps. */
  #wantedFirst = 0;
  #wantedLast = 0;
  #wantedFocus = -2;
  #wantedDown = true;
  #working = new Set<string>();
  /** The blocks of the rows the DOM grid renders, as the last plan saw them: refused ones are asked again as they come back. */
  #rendered = new Set<string>();
  /** A jump waiting for scrolling to settle. */
  readonly #settling: Settling;
  /**
   * The record or group at the top before a refresh, kept there once the
   * source locates it or a window of the new snapshot shows where it is.
   */
  #kept: Kept | null = null;
  /** A record the focus goes back to once the source locates it in a new query. */
  #restore: {
    key: RowKey;
    column: string;
    revision: Revision;
    controller: AbortController;
  } | null = null;
  #scope: Scope | null = null;
  /** The scope the selection being published is to have, taken when the store says it changed. */
  #pending: (Omit<Scope, "selection"> & { readonly version: number }) | null = null;
  /** Groups' selected and loaded records, counted per selection and state of the blocks. */
  #countedSelection: RemoteSelection | null = null;
  #countedArrangement = -1;
  #counts: Map<string, Loaded> | null = null;
  #sets = new WeakMap<
    RemoteSelection,
    { keys: Set<RowKey>; include: Set<RowKey>; except: Set<RowKey> }
  >();
  #textLayout: readonly PlacedColumn[] | null = null;
  #textQuery: GridRecordQuery | null = null;
  #textWriters: ((data: RowsWindow, row: number, path: GroupKey) => string)[] | null = null;
  #looks: RemoteLooks | null = null;
  /** The totals the totals row shows (null for none), and the source's answer for one revision's snapshot. */
  #totals: readonly GridAggregate[] | null = null;
  #totalsAsked: Asked | null = null;
  /**
   * The last failures of blocks and of the totals: the grid's last
   * (`#error`) is one of them, and a totals failure gone with its totals
   * gives the blocks' back.
   */
  #rowsError: Error | null = null;
  #totalsError: Error | null = null;
  #totalsVersion = 0;
  readonly #totalsSource: TotalsSource = {
    key: () => `${this.#totalsVersion} ${this.#totalsState()} ${this.looksRevision}`,
    state: () => this.#totalsState(),
    totals: () => this.#totals,
    writer: (column) =>
      totalsOf(this.#totals!, this.#totalsAsked?.fields, this.schema, this.settings).writer(column),
    read: (column) => {
      const state = this.#totalsState();
      if (state !== "loaded") return { state, value: undefined, kind: null };
      return totalsOf(this.#totals!, this.#totalsAsked!.fields, this.schema, this.settings).read(
        column,
      );
    },
    look: (column) => {
      const fields = this.#totalsAsked?.fields;
      const looks = this.#looks;
      if (!fields || this.#totalsState() !== "loaded" || !looks?.any) return undefined;
      let compiled = looks.blocks.get(fields);
      if (!compiled) {
        compiled = this.#blockLooks(looks, false, fields, this.#totals!);
        looks.blocks.set(fields, compiled);
      }
      return lookOf(fields, 0, compiled.columns.get(column.id));
    },
  };
  readonly #totalsRow = totalsRow(this, this.#totalsSource, () => this.settings);
  /** What columns' cell kinds read, by column id: bars' ends, which remote grids are given. */
  #cells = new Map<string, CellBinding>();
  /** Fields custom renderers read, by the grid asking (`askFields`), and those columns' texts and links read. */
  readonly #asked = new Map<object, readonly string[]>();
  #reads: readonly string[] = [];
  readonly #stop: () => void;

  constructor(options: RemoteGridModelOptions<S>) {
    // Field displays' rules naming tables match a remote grid's source by its name.
    super(options, "remote grid", options.source.schema.source);
    const { source } = options;
    this.source = source;
    this.schema = source.schema;
    const selection = options.selectionStore ?? remoteSelectionStore(this.schema);
    if (selection.schema.source !== this.schema.source)
      throw new Error(
        "remote grid selectionStore: the store is of another source; give a store of the grid's source",
      );
    this.selectionStore = selection;
    this.channel = options.channel ?? "grid-rows";
    const limits = blockLimits(options, "remote grid");
    this.#limits = limits;
    this.blockSize = limits.blockSize;
    const maxExpanded = options.maxExpanded ?? 256;
    if (!(Number.isInteger(maxExpanded) && maxExpanded > 0))
      throw new RangeError(
        `A remote grid's maxExpanded must be a positive integer, not ${maxExpanded}`,
      );
    this.#maxExpanded = maxExpanded;
    // Bound, not an arrow, as the listeners below are.
    this.#settling = new Settling(limits.settleDelay, this.#plan.bind(this));
    this.#revision = start(
      ++this.#revisions,
      this.#validate(options.query ?? {}),
      0,
      this.blockSize,
    );
    this.#totals = this.#checkTotals(this.presentation.totals, this.#revision.query);
    this.setColumns(options.columns);
    // Rows wanted are asked for once whatever changed has settled. Bound, not
    // an arrow: an arrow's `this` would be shared with the store's listener
    // below, which must hold the model only weakly.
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

  /** The query the grid shows. */
  get query(): GridRecordQueryOf<S> {
    return this.#revision.query as GridRecordQueryOf<S>;
  }

  /**
   * Shows another query's rows: a new revision, whose requests start a new
   * snapshot. The scroll offset stays (as many rows show until the source
   * says how many there are); the focus goes to its column's header, and
   * back to its record when the source can locate it. Selections stay.
   */
  setQuery(query: GridQueryInput<S>): void {
    this.#replace(this.#validate(query));
  }

  /**
   * Reads the query again from a new snapshot, for data that changed where
   * it lives. The rows stay as long as they were, expanded groups too,
   * until windows of the new snapshot say otherwise, and the row at the top
   * stays there: the same record where the new snapshot has it near its
   * place, else the row now at its place.
   */
  refresh(): void {
    this.#replace(this.#revision.query, true);
  }

  /** Asks again for the blocks that failed; after a snapshot expired, refreshes. */
  retry(): void {
    const revision = this.#revision;
    const states = new Set<Block["state"]>();
    for (const list of revision.lists.values())
      for (const block of list.blocks.values()) states.add(block.state);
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
    for (const list of revision.lists.values())
      for (const [index, block] of list.blocks)
        if (block.state === "failed") list.blocks.delete(index);
    this.#error = this.#rowsError = this.#totalsError = null;
    if (this.#totalsAsked?.state === "failed") this.#totalsAsked = null;
    this.#askTotals();
    this.#changed();
  }

  get status(): RemoteGridStatus {
    let failed = 0;
    let blocks = 0;
    let bytes = 0;
    let refused: Block | null = null;
    let refusing = false;
    for (const list of this.#revision.lists.values())
      for (const block of list.blocks.values()) {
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
    const revision = this.#revision;
    // An expired snapshot is the grid's failure until a refresh, whatever
    // failed after; while rows show failed, theirs is, as the notice says.
    const error = revision.expired ?? ((failed > 0 && this.#rowsError) || this.#error);
    return {
      loading: this.#loading,
      // Not while the windows asked for were refused, nothing else in flight.
      starting: revision.snapshot === null && !error && (revision.starting || !refusing),
      failed,
      error,
      refused: refused?.refusal ?? null,
      total: revision.root.total,
      estimate: revision.root.estimate,
      blocks,
      bytes,
      totals: this.#totals && this.#totalsState(),
    };
  }

  /** The rows the grid shows when every list's length is known (for assistive technology), else null. */
  get exactRowCount(): number | null {
    for (const list of this.#revision.lists.values()) if (list.total === null) return null;
    return this.rowCount;
  }

  /**
   * The rows the grid shows while a list's length is an estimate (the
   * query's, or an expanded group's: `RowsWindow.estimate`), about as many
   * as it has (for assistive technology); else null.
   */
  get estimatedRowCount(): number | null {
    for (const list of this.#revision.lists.values())
      if (list.total === null && list.estimate !== null) return this.rowCount;
    return null;
  }

  /** What the model last said of a command it refused (a range over rows not loaded, too many groups expanded). */
  get message(): RemoteGridMessage | null {
    return this.#message;
  }

  // Columns

  setColumns(columns: readonly GridColumn<S>[]): void {
    // Encodings copied, so a caller's later changes reach looks only through `setColumns`.
    const given = (columns as unknown as readonly GridColumn[]).map(withEncodingsCopied);
    const contents = describeColumns(schemaFields(this.schema), given, this.settings);
    const looks = this.#compileLooks(
      given,
      this.settings,
      this.presentation,
      this.#revision.query,
      this.#totals,
    );
    this.#cells = bindCells(given, contents, this.settings);
    this.#looks = looks;
    this.#reads = readsOf(contents);
    // Blocks lacking a field a column shows (or its looks read) go before the column does.
    this.#readFields(given);
    this.takeColumns(
      given.map((column) => ({
        ...column,
        id: columnId(column),
      })) as unknown as Column<S>[],
      contents,
    );
  }

  protected restyle(
    settings: FormatSettings,
    presentation: LookPresentation,
    labelOnly: boolean,
  ): () => void {
    if (labelOnly) return () => {};
    const columns = this.columnList as unknown as readonly GridColumn[];
    const fields = schemaFields(this.schema);
    const contents = describeColumns(fields, columns, settings);
    // Group rows write keys of grouping fields no column shows too.
    checkGroupKeys(this.#revision.query, settings, this.schema);
    // Totals given again are asked again only where what they ask changed.
    let totals = this.#totals;
    if (presentation.totals !== this.presentation.totals) {
      const checked = this.#checkTotals(presentation.totals, this.#revision.query);
      if (!sameTotals(checked, totals)) totals = checked;
    }
    const looks = this.#compileLooks(columns, settings, presentation, this.#revision.query, totals);
    const cells = bindCells(columns, contents, settings);
    return () => {
      this.#looks = looks;
      this.#cells = cells;
      this.#reads = readsOf(contents);
      this.#readFields();
      if (totals !== this.#totals) {
        this.#totals = totals;
        this.#askTotals();
      }
      this.takeColumns(this.columnList, contents);
    };
  }

  // Rows

  get grouped(): boolean {
    return this.#revision.query.group !== undefined;
  }

  row(rowIndex: number): RemoteGridRow {
    const { list, ordinal } = this.#at(rowIndex);
    const ref = refOf(list, ordinal);
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    const setSize = list.total ?? -1;
    const level = list.depth + 1;
    if (block?.state !== "loaded") {
      // Rows not asked for of an expired snapshot will not load either.
      const state = placeholderState(block, list.revision.expired !== null);
      return {
        kind: "placeholder",
        ref,
        version: state === "loading" ? 0 : state === "failed" ? -1 : -2,
        state,
        level,
        setIndex: ordinal,
        setSize,
        indent: list.leaf ? list.depth - 1 : list.depth,
      };
    }
    block.used = ++this.#ticks;
    const row = ordinal - block.index * this.blockSize;
    if (list.leaf)
      return {
        kind: "row",
        ref,
        version: block.version,
        key: keyOf(block, row, this.schema.key),
        level,
        setIndex: ordinal,
        setSize,
      };
    const key = [...list.parent, groupValue(block, list.depth, row, this.#by())];
    const child = list.children.find(({ holder }) => holder!.ordinal === ordinal);
    return {
      kind: "group",
      ref,
      version: block.version,
      key,
      id: groupId(key),
      rows: (block.data as RowsWindow & { kind: "groups" }).rowCounts[row]!,
      expanded: child !== undefined,
      level,
      setIndex: ordinal,
      setSize,
    };
  }

  /** The key of the record at `rowIndex`, or null for groups, placeholders, and sources without keys. */
  keyAt(rowIndex: number): RowKey | null {
    const row = this.row(rowIndex);
    return row.kind === "row" ? row.key : null;
  }

  /** Where the record with this key shows among the rows loaded, or -1. */
  rowIndexOfKey(key: RowKey): number {
    this.current();
    for (const list of this.#revision.lists.values()) {
      if (!list.leaf) continue;
      for (const block of list.blocks.values()) {
        const at = block.keys?.get(key);
        if (at !== undefined) return indexOf(list, block.index * this.blockSize + at);
      }
    }
    return -1;
  }

  textAt(rowIndex: number, columnIndex: number): string {
    const { list, ordinal } = this.#at(rowIndex);
    const layout = this.columnLayout as readonly PlacedColumn[];
    const column = layout[columnIndex];
    if (!column) throw new RangeError(`Column ${columnIndex} is not shown`);
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    if (block?.state !== "loaded") {
      if (columnIndex > 0) return "";
      const state = placeholderState(block, list.revision.expired !== null);
      return placeholderText(state, this.messages);
    }
    const row = ordinal - block.index * this.blockSize;
    if (list.leaf) {
      // A linked cell's text is its link's.
      const link = column.content.link?.(block.fields!, row);
      return link ? link.text : leafText(column, block.data!, block.fields!, row, this.settings);
    }
    return this.#groupTexts(layout)[columnIndex]!(block.data!, row, list.parent);
  }

  lookAt(rowIndex: number, columnIndex: number): CellLook | undefined {
    const { list, ordinal } = this.#at(rowIndex);
    const column = this.columnLayout[columnIndex];
    if (!column) throw new RangeError(`Column ${columnIndex} is not shown`);
    const looks = this.#looks!;
    if (!looks.any) return undefined;
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    if (block?.state !== "loaded") return undefined;
    const row = ordinal - block.index * this.blockSize;
    const fields = block.fields!;
    let compiled = looks.blocks.get(fields);
    if (!compiled) {
      compiled = this.#blockLooks(looks, list.leaf, fields);
      looks.blocks.set(fields, compiled);
    }
    return lookOf(fields, row, compiled.columns.get(column.id), compiled.rows);
  }

  cellAt(rowIndex: number, columnIndex: number): GridCellRead {
    const text = this.textAt(rowIndex, columnIndex);
    const look = this.lookAt(rowIndex, columnIndex);
    const { list, ordinal } = this.#at(rowIndex);
    const column = this.columnLayout[columnIndex] as PlacedColumn;
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    const cell = (
      value: GridCellRead["value"],
      kind: GridCellRead["kind"],
      digits?: string | null,
    ): GridCellRead => {
      const missing = kind !== null && missingValue(kind, value ?? null);
      return {
        state: kind === null ? "empty" : missing ? "missing" : "value",
        value: kind === null ? undefined : missing ? null : value,
        ...(digits !== undefined && { digits }),
        kind,
        text,
        look,
        link: undefined,
      };
    };
    if (block?.state !== "loaded") {
      const state = placeholderState(block, list.revision.expired !== null);
      return { ...cell(undefined, null), state };
    }
    const row = ordinal - block.index * this.blockSize;
    const fields = block.fields!;
    if (list.leaf) {
      // A column without a field has its text alone, and a sparkline's series.
      if (column.field === null)
        return {
          ...cell(undefined, null),
          ...(column.content.sparkline && {
            sparkline: column.content.sparkline.read(fields, row),
          }),
        };
      const value = windowValue(fields, column.field, row);
      const binding = column.content.cell && this.#cells.get(column.id);
      return {
        ...cell(value, column.kind, fields.digits(column.field)?.[row]),
        link: column.content.link?.(fields, row),
        ...(binding && { bar: binding.bar(value as number | null) }),
      };
    }
    const { value, kind, digits, several } = groupCell(
      column,
      block.data!,
      fields,
      row,
      list.parent,
      this.#by(),
      this.schema,
      columnIndex === 0,
    );
    return several ? { ...cell(null, kind), state: "several" } : cell(value, kind, digits);
  }

  /**
   * Changes how the grid presents its rows (see `BaseGridModel.update`),
   * and its totals row: aggregates to ask the source for, or null to drop it.
   */
  override update(
    options: GridPresentation<S> & { totals?: readonly RemoteTotal<S>[] | null | undefined },
  ): void {
    super.update(options);
  }

  /** The totals row while the grid has `totals`: their values from the source, of the query's snapshot. */
  get totalsRow(): GridTotalsRow | null {
    return this.#totals ? this.#totalsRow : null;
  }

  get hasLooks(): boolean {
    return this.#looks?.any ?? false;
  }

  /** Remote looks' domains are given, so only what they are compiled from moves it. */
  get looksRevision(): number {
    return this.#looks!.scales.revision;
  }

  /** Remote bars' ends are given, so only the columns move theirs; sparklines' data moves theirs. */
  cellsRevision(columnIndex: number): number {
    const column = this.columnLayout[columnIndex] as PlacedColumn | undefined;
    if (!column) throw new RangeError(`Column ${columnIndex} is not shown`);
    return column.content.sparkline?.revision ?? this.#cells.get(column.id)?.revision ?? 0;
  }

  askFields(asker: object, fields: readonly (readonly [field: string, at: string])[]): void {
    const kinds = this.schema.fields as Readonly<Record<string, string>>;
    for (const [field, at] of fields)
      if (!Object.hasOwn(kinds, field))
        throw new Error(
          `${at}: no field ${JSON.stringify(field)}; the source has ${Object.keys(kinds)
            .map((one) => JSON.stringify(one))
            .join(", ")}`,
        );
    if (fields.length > 0) this.#asked.set(asker, [...new Set(fields.map(([field]) => field))]);
    else if (!this.#asked.delete(asker)) return;
    this.#readFields();
    this.notify();
  }

  rowValues(rowIndex: number): (field: string) => number | string | null {
    const at = this.#reader("rowValues", rowIndex, true);
    return (field) => {
      const [fields, row] = at(field);
      const value = windowValue(fields, field, row) ?? null;
      // Missing as cells read it: a time out of range too.
      return missingValue(fields.kind(field) as "number", value) ? null : value;
    };
  }

  /**
   * A reader of the exact digits the source sent beside the doubles of
   * the record or group at `rowIndex` (`ColumnDigits`), bound to its window
   * as `rowValues` is: a field's digits (a group's grouping fields' and
   * aggregates'), null where the value is missing, undefined where the
   * source sent none. Throws for a row still loading; the reader throws for
   * a field the rows do not hold.
   */
  override rowDigits(rowIndex: number): (field: string) => string | null | undefined {
    const at = this.#reader("rowDigits", rowIndex, false);
    return (field) => {
      const [fields, row] = at(field);
      return fields.digits(field)?.[row];
    };
  }

  /**
   * The window a loaded row (`records`: a record) arrived in, held while
   * reader `name` is, and the row's place in it, for a field it holds.
   */
  #reader(name: string, rowIndex: number, records: boolean) {
    const { list, ordinal } = this.#at(rowIndex);
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    if ((records && !list.leaf) || block?.state !== "loaded")
      throw new RangeError(
        `remote grid ${name}: row ${rowIndex} is not a loaded ${records ? "record" : "row"}`,
      );
    const fields = block.fields!;
    const row = ordinal - block.index * this.blockSize;
    return (field: string) => {
      if (!fields.has(field))
        throw new Error(
          `remote grid ${name}: the rows hold no field ${JSON.stringify(field)}; columns, looks, and renderers' fields are asked for`,
        );
      return [fields, row] as const;
    };
  }

  [EXPORT_ROWS](request: ReadRequest): Promise<RowsRead> {
    const revision = this.#revision;
    // The grid's snapshot, held until the export ends, whatever query comes
    // meanwhile. A grid still waiting for its first rows has none: the
    // export starts one of its own.
    const { snapshot } = revision;
    let held = snapshot !== null;
    if (held) revision.holds++;
    const release = () => {
      if (!held) return;
      held = false;
      if (--revision.holds === 0 && revision.ended) later(() => this.source.release?.(snapshot!));
    };
    const asked = this.#totalsAsked;
    const totals = this.#totals;
    const read: RemoteRead = {
      ...request,
      source: this.source,
      schema: this.schema,
      query: revision.query,
      revision: revision.number,
      snapshot,
      expired: revision.expired !== null,
      release,
      fields: this.#fields,
      expanded: new Set(this.#expanded.keys()),
      blockSize: this.blockSize,
      layout: this.columnLayout as readonly PlacedColumn[],
      settings: this.settings,
      // The totals' answer where the grid has read it already (its values are the grid's own copies).
      totals: request.totals &&
        totals && {
          aggregates: totals,
          fields:
            asked?.revision === revision && asked.totals === totals && asked.state === "loaded"
              ? asked.fields
              : null,
        },
    };
    // All read above, before the reader loads, so the export is of the state it was asked in.
    return import("./remote-readers.ts")
      .then(({ readRemote }) => readRemote(read))
      .catch((error) => {
        release();
        throw error;
      });
  }

  [COPY_ROWS](columns: readonly PlacedColumn[], limit: number): CopiedRows {
    return this.#loadedSelection(columns, limit);
  }

  /**
   * The selected records for copy, from the rows loaded: a selection of
   * keys whose every row is loaded, in the order the grid shows them.
   */
  #loadedSelection(columns: readonly PlacedColumn[], limit: number): CopiedRows {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return null;
    const unloaded =
      this.messages.copyUnloaded ??
      "The selection holds rows that are not loaded; select fewer rows to copy them";
    if (selection.kind !== "keys") return unloaded;
    const indices: number[] = [];
    for (const key of selection.keys) {
      if (indices.length > limit) break;
      const index = this.rowIndexOfKey(key);
      if (index < 0) return unloaded;
      indices.push(index);
    }
    indices.sort((a, b) => a - b);
    const layout = this.columnLayout;
    const shown = columns.map((column) => layout.indexOf(column));
    let row = 0;
    return {
      total: indices.length,
      next: (cells) => {
        if (row >= indices.length) return false;
        const index = indices[row++]!;
        shown.forEach((column, c) => {
          cells[c] = this.textAt(index, column);
        });
        return true;
      },
    };
  }

  // Sorting and groups

  get sort(): readonly SortKey<PositionField<S>>[] {
    return (this.#revision.query.sort ?? []) as readonly SortKey<PositionField<S>>[];
  }

  /** Sorts the rows by these keys (within their group, when grouped), keeping the filter and groups. */
  setSort(keys: readonly SortKey<PositionField<S>>[]): void {
    this.setQuery({ ...this.query, sort: keys });
  }

  /**
   * Proposes a header sort without changing the query: in grouped
   * grids the groups sort too, by the column's aggregate, or by key on the
   * level of the grouping field it shows. Neither sort is committed.
   */
  proposeSort(
    column: string,
    { additive = false }: { additive?: boolean } = {},
  ): GridSortRequest<PositionField<S>> {
    const definition = this.column(column);
    if (definition.field === undefined)
      throw new TypeError(
        `${this.settings.surface} cycleSort: column ${JSON.stringify(column)} has no field to sort by; sort by a field`,
      );
    const field = definition.field as PositionField<S>;
    const keys = this.sort;
    const order = nextOrder(keys, field);
    const query = this.query;
    const group = query.group;
    let groupSort: readonly SortKey[] | undefined;
    if (group) {
      const names = group.aggregate.map(aggregateAs);
      const aggregate =
        definition.aggregate !== undefined && names.includes(definition.aggregate)
          ? definition.aggregate
          : undefined;
      const key =
        aggregate ?? (group.by.some((by) => groupField(by) === field) ? field : undefined);
      groupSort = cycled(group.sort ?? [], key, order, additive);
    }
    return Object.freeze({
      sort: cycled(keys, field, order, additive),
      ...(groupSort && { groupSort }),
      column,
      additive,
      revision: this.revision,
    });
  }

  /** Commits a header sort in one query, including in manual mode; see `setQuery`. */
  cycleSort(column: string, options?: { additive?: boolean }): void {
    const { sort, groupSort } = this.proposeSort(column, options);
    const query = this.query;
    this.setQuery({
      ...query,
      sort,
      ...(query.group && groupSort && { group: { ...query.group, sort: groupSort } }),
    });
  }

  isExpanded(key: GroupKey): boolean {
    return this.#expanded.has(groupId(key));
  }

  /**
   * The keys of the groups expanded now, in the order they were expanded:
   * those not loaded yet, and those a refresh's snapshot lacks, too.
   */
  expandedKeys(): GroupKey[] {
    return Array.from(this.#expanded.values(), (key) => [...key]);
  }

  /**
   * Shows or hides the groups below, or the rows, of the group with this key
   * path, kept for groups not loaded yet and across queries grouped alike.
   * Past `maxExpanded` groups expanded, refuses, saying so (`message`).
   */
  setExpanded(key: GroupKey, expanded: boolean): void {
    const id = groupId(key);
    if (this.#expanded.has(id) === expanded) return;
    const revision = this.#revision;
    if (expanded) {
      // Groups expanded before they load count too: each will ask for its rows.
      if (this.#expanded.size >= this.#maxExpanded) {
        const most = this.#maxExpanded;
        this.#say(
          this.messages.tooManyExpanded?.(most) ?? `At most ${most} groups can be expanded at once`,
        );
        return;
      }
      this.#expanded.set(id, Object.freeze([...key]));
      const parent = revision.lists.get(groupId(key.slice(0, -1)));
      if (parent && !parent.leaf) {
        const found = findGroup(parent, id, this.blockSize);
        if (found)
          attach(parent, found.ordinal, key, found.children, this.blockSize, this.#abortBlock);
      }
    } else {
      this.#expanded.delete(id);
      const list = revision.lists.get(id);
      if (list) detach(list, this.blockSize, this.#abortBlock);
    }
    // The rows the user opened or closed stay in view.
    this.#kept = forget(this.#kept);
    this.#changed();
  }

  /** Collapses every group. */
  collapseAll(): void {
    this.#expanded.clear();
    for (const child of [...this.#revision.root.children])
      detach(child, this.blockSize, this.#abortBlock);
    this.#kept = forget(this.#kept);
    this.#changed();
  }

  // Focus

  override focusCell(rowIndex: number, column: string, options?: { reveal?: boolean }): void {
    // Focus moved by the user stays where they put it, and the view where they look.
    this.#restore = forget(this.#restore);
    this.#kept = forget(this.#kept);
    super.focusCell(rowIndex, column, options);
  }

  // Scrolling

  override scrollTo(offsets: { top?: number; left?: number }): void {
    this.#moving(() => super.scrollTo(offsets));
  }

  override reveal(rowIndex: number, column?: string): void {
    this.#moving(() => super.reveal(rowIndex, column));
  }

  /** Moves the view, no longer keeping a row at the top for a refresh once another row is there. */
  #moving(move: () => void) {
    const first = () => Math.floor(this.top / this.rowHeight);
    const row = this.#kept && first();
    move();
    if (row !== null && first() !== row) this.#kept = forget(this.#kept);
  }

  // Selection

  get selectionRevision(): number {
    return this.selectionStore.revision;
  }

  /**
   * Rows selected: the keys selected, or null for a condition, which only
   * the source can count.
   */
  get selectedCount(): number | null {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return 0;
    return selection.kind === "keys" ? selection.keys.length : null;
  }

  /**
   * Whether the row at `rowIndex` is selected: a loaded record by its key or
   * the selection's condition ("some" where only a source comparing text
   * its own way can say); a group's header as far as the grid knows (see
   * `#groupState`). Placeholders are not.
   */
  selectionState(rowIndex: number): SelectionState {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return "none";
    const { list, ordinal } = this.#at(rowIndex);
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    if (block?.state !== "loaded") return "none";
    const row = ordinal - block.index * this.blockSize;
    if (list.leaf) {
      const within = this.#within(selection, list);
      const selected = rowSelected(selection, this.#sets, this.schema, block, row, within);
      return selected ? "all" : selected === null ? "some" : "none";
    }
    const path = [...list.parent, groupValue(block, list.depth, row, this.#by())];
    const rows = (block.data as RowsWindow & { kind: "groups" }).rowCounts[row]!;
    return this.#groupState(selection, path, rows);
  }

  /** What a record only the source can say is selected or not says of it (see `selectionState`). */
  override selectionNote(rowIndex: number): string | undefined {
    return this.#at(rowIndex).list.leaf && this.selectionState(rowIndex) === "some"
      ? (this.messages.sourceSelects ?? "The source decides whether this row is selected")
      : undefined;
  }

  /**
   * By key: a record (or with Shift a range of records, every one between
   * loaded, all within one group), or a group's header, which selects the
   * rows matching the group (those the source adds to it later too). A
   * selection the model cannot make (rows not loaded, a source without
   * keys) is refused, saying why.
   */
  protected applySelect(rowIndex: number, mode: SelectMode): void {
    const { list, ordinal } = this.#at(rowIndex);
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    if (block?.state !== "loaded") {
      this.#say(this.messages.selectLoading ?? "Rows still loading cannot be selected");
      return;
    }
    const store = this.selectionStore;
    const current = store.get(this.channel);
    const row = ordinal - block.index * this.blockSize;
    const ref = refOf(list, ordinal);
    if (!list.leaf) {
      if (mode === "range" || mode === "addRange") {
        this.#say(
          this.messages.selectGroupAlone ??
            "Ranges select rows of one group; select a group by itself",
        );
        return;
      }
      const path = [...list.parent, groupValue(block, list.depth, row, this.#by())];
      this.rangeAnchor = ref;
      // Toggling the group selected as a whole clears it; any other selects the group alone.
      if (mode === "toggle" && this.selectedAlone(rowIndex)) {
        this.writeSelection(store, this.channel, null);
        return;
      }
      this.#selectMatching(path);
      return;
    }
    const key = keyOf(block, row, this.schema.key);
    if (key === null) {
      const { source } = this.schema;
      this.#say(
        this.messages.selectUnkeyed?.(source) ??
          `Rows of "${source}" have no key and cannot be selected one by one`,
      );
      return;
    }
    if (mode === "only" || mode === "toggle") {
      this.rangeAnchor = ref;
      if (mode === "only" || !current) this.#publish({ kind: "keys", keys: [key] });
      else if (current.kind === "keys") {
        const has = selectionSets(this.#sets, current).keys.has(key);
        const keys = has ? current.keys.filter((other) => other !== key) : [...current.keys, key];
        this.#publish({ kind: "keys", keys });
      } else {
        // A row selected is taken out, one not (or not known to be) added:
        // by its key, unless leaving `include` or `except` does it.
        const within = this.#within(current, list);
        const selected = rowSelected(current, this.#sets, this.schema, block, row, within);
        const meets = within ?? selectionMeets(current, this.schema, block, row);
        const include = current.include.filter((other) => other !== key);
        const except = current.except.filter((other) => other !== key);
        if (selected) {
          if (meets !== false) except.push(key);
        } else if (meets !== true) include.push(key);
        this.#publish({ ...current, include, except });
      }
      return;
    }
    const from = this.rangeAnchorIndex();
    if (from === null) {
      this.rangeAnchor = ref;
      this.#publish({ kind: "keys", keys: [key] });
      return;
    }
    const anchor = this.#at(from);
    if (anchor.list !== list) {
      this.#say(this.messages.rangeOneGroup ?? "A range selects rows of one group");
      return;
    }
    const [start, end] =
      anchor.ordinal <= ordinal ? [anchor.ordinal, ordinal] : [ordinal, anchor.ordinal];
    const keys: RowKey[] = [];
    for (let at = start; at <= end; at++) {
      const w = list.blocks.get(Math.floor(at / this.blockSize));
      const k =
        w?.state === "loaded" ? keyOf(w, at - w.index * this.blockSize, this.schema.key) : null;
      if (k === null) {
        this.#say(
          this.messages.rangeLoaded ?? "A range selects only rows loaded; scroll through it first",
        );
        return;
      }
      keys.push(k);
    }
    if (mode === "range" || !current) this.#publish({ kind: "keys", keys });
    else if (current.kind === "keys") {
      const known = selectionSets(this.#sets, current).keys;
      this.#publish({
        kind: "keys",
        keys: [...current.keys, ...keys.filter((k) => !known.has(k))],
      });
    } else {
      const added = new Set(keys);
      this.#publish({
        ...current,
        include: [...current.include.filter((k) => !added.has(k)), ...keys],
        except: current.except.filter((k) => !added.has(k)),
      });
    }
  }

  protected applySelectAll(): void {
    this.#selectMatching(null);
  }

  /**
   * Whether the loaded row at `rowIndex` is all that is selected: a
   * record's key alone, or a group's header selected as a whole.
   */
  protected selectedAlone(rowIndex: number): boolean {
    const current = this.selectionStore.get(this.channel);
    const { list, ordinal } = this.#at(rowIndex);
    const block = list.blocks.get(Math.floor(ordinal / this.blockSize));
    if (!current || block?.state !== "loaded") return false;
    const row = ordinal - block.index * this.blockSize;
    if (list.leaf) {
      const key = keyOf(block, row, this.schema.key);
      return current.kind === "keys" && current.keys.length === 1 && current.keys[0] === key;
    }
    const path = [...list.parent, groupValue(block, list.depth, row, this.#by())];
    const scope = this.#scopeNow();
    const rows = (block.data as RowsWindow & { kind: "groups" }).rowCounts[row]!;
    return (
      current === scope?.selection &&
      scope.path !== null &&
      groupId(scope.path) === groupId(path) &&
      this.#groupState(current, path, rows) === "all"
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
   * the snapshot, and drops the rows loaded, which whatever still holds the
   * model (a framework's state) would otherwise keep.
   */
  override dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#restore = forget(this.#restore);
    this.#kept = forget(this.#kept);
    this.#totals = null;
    this.#askTotals();
    this.#stop();
    followers.unregister(this);
    this.#end(this.#revision);
    this.#error = this.#rowsError = this.#totalsError = null;
    this.#counts = null;
    this.#settling.stop();
    super.dispose();
  }

  // For the shared model (base.ts)

  protected catchUp(previous: GridDisplay | undefined): GridDisplay {
    const revision = this.#revision;
    if (
      previous &&
      this.#seenArrangement === this.#arrangement &&
      this.#seenRevision === revision.number
    )
      return previous;
    const keep = this.#seenRevision === revision.number;
    this.#seenArrangement = this.#arrangement;
    this.#seenRevision = revision.number;
    return { length: revision.root.span, keep };
  }

  protected refAt(rowIndex: number): GridRef {
    const { list, ordinal } = this.#at(rowIndex);
    return refOf(list, ordinal);
  }

  protected find(ref: GridRef, collapsed: boolean): number {
    const at = locate(this.#revision, ref);
    if (!at) return -1;
    let { list, ordinal } = at;
    if (list.revision !== this.#revision) return -1;
    while (!list.attached) {
      if (!collapsed || !list.holder) return -1;
      ({ list, ordinal } = list.holder);
    }
    return ordinal < count(list, this.blockSize) ? indexOf(list, ordinal) : -1;
  }

  protected override moveInTree(focus: GridFocus, left: boolean): boolean {
    if (!this.grouped) return false;
    const row = this.row(focus.rowIndex);
    if (row.kind === "group" && row.expanded === left) {
      this.setExpanded(row.key, !row.expanded);
      return true;
    }
    const { holder } = this.#at(focus.rowIndex).list;
    if (!left || !holder?.list.attached) return false;
    this.focusCell(indexOf(holder.list, holder.ordinal), focus.column);
    return true;
  }

  #at(rowIndex: number) {
    const length = this.current().length;
    return at(this.#revision.root, rowIndex, length);
  }

  #by(): readonly string[] {
    return groupFields(this.#revision);
  }

  /** The grouping now, as a selection's scope and expanded groups hold while it does. */
  #grouping(): string {
    const { query } = this.#revision;
    return groupingId(query.group?.by ?? [], query);
  }

  // Requests

  #validate(input: GridQueryInput<S>): GridRecordQuery {
    const query = validateRecordQuery(
      { ...input, version: input.version ?? 1, source: input.source ?? this.schema.source },
      this.schema,
      `${this.settings.surface} query.pivot: a remote grid shows records and groups; show a pivot with createRemotePivotModel`,
    );
    checkGroupKeys(query, this.settings, this.schema);
    checkNamedDisplays(query.group?.aggregate, this.settings, this.schema);
    // Columns' looks of group rows read the query's aggregates.
    if (this.#looks) this.#groupLooks(this.#looks, query);
    if (this.#totals) this.#checkTotals(this.#totals, query);
    return query;
  }

  /**
   * `given` as the totals of `query`'s rows, checked: aggregates the
   * source answers, of its fields, none named as one of the query's groups'
   * meaning another operation or field.
   */
  #checkTotals(given: unknown, query: GridRecordQuery): readonly GridAggregate[] | null {
    if (given === null || given === undefined) return null;
    const at = `${this.settings.surface} totals`;
    if (!this.source.totals)
      throw new Error(
        `${at}: the source answers no totals; give the source totals(request, signal), or drop totals`,
      );
    if (!Array.isArray(given) || given.length === 0)
      throw new TypeError(
        `${at}: expected aggregates such as [{ op: "count", as: "n" }], or null for no totals row; received ${JSON.stringify(given)}`,
      );
    let totals: GridAggregate[];
    try {
      totals = aggregatesOf(given, this.schema);
    } catch (error) {
      throw new TypeError(`${at}: ${(error as Error).message}`);
    }
    for (const total of totals) {
      const as = aggregateAs(total);
      const other = query.group?.aggregate.find((one) => aggregateAs(one) === as);
      if (other && !sameAggregate(other, total))
        throw new Error(
          `${at}: "${as}" is ${described(total)} in the totals and ${described(other)} in the query's groups; make them one aggregate`,
        );
    }
    return Object.freeze(totals);
  }

  /** Where the totals of the query's snapshot are: asked for, answered, or failed. */
  #totalsState(): "loading" | "loaded" | "failed" {
    const asked = this.#totalsAsked;
    return asked?.revision === this.#revision && asked.totals === this.#totals
      ? asked.state
      : this.#revision.expired !== null ||
          (this.#error !== null && this.#revision.snapshot === null)
        ? "failed"
        : "loading";
  }

  /**
   * Asks the source for the totals of the query's snapshot once it is
   * named (by the first window) and they are not asked for already; a
   * request for another revision or other totals is aborted, its answer
   * dropped.
   */
  #askTotals() {
    const revision = this.#revision;
    const totals = this.#totals;
    const asked = this.#totalsAsked;
    if (asked && (asked.revision !== revision || asked.totals !== totals)) {
      this.#totalsAsked = null;
      this.#totalsVersion++;
      // A failure of totals no longer asked for is no longer the grid's.
      if (this.#error === this.#totalsError) this.#error = this.#rowsError;
      this.#totalsError = null;
      const { controller } = asked;
      if (asked.state === "loading") later(() => controller.abort());
    }
    const snapshot = revision.snapshot;
    // An expired snapshot has no totals to give; the rows' failure says so until a refresh.
    if (
      !totals ||
      snapshot === null ||
      revision.expired !== null ||
      this.#totalsAsked ||
      this.#disposed
    )
      return;
    const request: TotalsRequest = {
      query: revision.query,
      revision: revision.number,
      schemaVersion: this.schema.version,
      snapshot,
      aggregate: totals,
    };
    const read: Asked = {
      revision,
      totals,
      state: "loading",
      fields: null,
      controller: new AbortController(),
    };
    this.#totalsAsked = read;
    this.#totalsVersion++;
    Promise.resolve()
      .then(() => {
        // Asked a microtask later: not for totals replaced, a revision
        // ended, or a grid disposed meanwhile (each drops the read), nor of
        // a snapshot expired meanwhile.
        if (this.#totalsAsked !== read) throw DROPPED;
        if (revision.expired) throw revision.expired;
        return this.source.totals!(request, read.controller.signal);
      })
      .then((answer) => {
        if (this.#totalsAsked !== read) return;
        const checked = checkTotals(answer, request, this.schema);
        const kinds: Record<string, string> = Object.create(null);
        // Each total copied: an answer's arrays may view far larger buffers.
        const owned: Record<string, WindowColumn> = Object.create(null);
        const digits: Record<string, readonly (string | null)[]> = Object.create(null);
        for (const aggregate of totals) {
          const as = aggregateAs(aggregate);
          kinds[as] = aggregateKind(aggregate, this.schema);
          const column = checked.columns[as]!;
          if (column instanceof Float64Array) owned[as] = Float64Array.of(column[0]!);
          else {
            const code = column.codes[0]!;
            owned[as] = {
              codes: Int32Array.of(code < 0 ? -1 : 0),
              dictionary: code < 0 ? [] : [column.dictionary[code]!],
            };
          }
          const exact = checked.digits?.[as];
          if (exact) digits[as] = [exact[0]!];
        }
        read.fields = windowFields(kinds, owned, digits, ownStates(checked.states));
        read.state = "loaded";
        this.#changed();
      })
      .catch((error) => {
        if (this.#totalsAsked !== read) return;
        read.state = "failed";
        const failure = sourceError(error);
        // An expired snapshot is the rows' failure too, kept until a refresh.
        if (failure.code === "snapshot-expired") revision.expired ??= failure;
        else this.#error = this.#totalsError = failure;
        this.#changed();
      });
  }

  /**
   * Looks of `columns` and of `presentation`'s rows as `settings` say,
   * checked against the source's fields and `query`'s groups; throws where
   * any is refused, changing nothing.
   */
  #compileLooks(
    columns: readonly GridColumn[],
    settings: FormatSettings,
    presentation: LookPresentation,
    query: GridRecordQuery,
    totals: readonly GridAggregate[] | null,
  ): RemoteLooks {
    checkNamedDisplays(query.group?.aggregate, settings, this.schema);
    checkNamedDisplays(totals, settings, this.schema);
    const { surface } = settings;
    const kinds = schemaFields(this.schema);
    const scales = new LookScales(presentation.scales, surface, true, this.#looks?.scales);
    const looks: LookSettings = {
      surface,
      scales,
      fields: settings.fields,
      source: settings.source,
      kinds,
    };
    const records: LookTable = { table: kinds, rank: RANKS };
    const fields = new Set<string>();
    let any = false;
    const copied = columns.map(
      (column): ColumnLooks => ({
        key: columnId(column),
        encode: plain(column.encode),
        aggregateEncode: plain(column.aggregateEncode),
        symbols: drawsSymbols(column),
      }),
    );
    copied.forEach((column, i) => {
      const at = `${surface} columns[${i}].encode`;
      if (compileEncodings(column.encode, records, looks, at, false, column.symbols)) any = true;
      if (column.aggregateEncode !== undefined) any = true;
      for (const field of lookFields(column.encode)) fields.add(field);
    });
    const rows = plain(presentation.encode);
    if (compileEncodings(rows, records, looks, `${surface} encode`)) any = true;
    for (const field of lookFields(rows)) fields.add(field);
    const compiled: RemoteLooks = {
      scales,
      settings: looks,
      columns: copied,
      rows,
      any,
      fields: [...fields],
      blocks: new WeakMap(),
    };
    this.#groupLooks(compiled, query);
    // The totals row's looks read the totals, whose kinds are known before any answer.
    if (totals) this.#aggregateLooks(compiled, this.#aggregateTable([], totals));
    // Remote domains are given, so the scales are read once: gradients' ramps.
    scales.update();
    return compiled;
  }

  /**
   * Checks the columns' looks of group rows against `query`'s groups,
   * which they read by the names of its grouping fields and aggregates
   * (names a level lacks give its rows no look).
   */
  #groupLooks(looks: RemoteLooks, query: GridRecordQuery) {
    const group = query.group;
    if (group)
      this.#aggregateLooks(looks, this.#aggregateTable(group.by.map(groupField), group.aggregate));
  }

  /** Compiles the columns' looks of group rows or the totals row against what those rows read, throwing where refused. */
  #aggregateLooks(looks: RemoteLooks, of: LookTable) {
    looks.columns.forEach((column, i) => {
      compileEncodings(
        column.aggregateEncode,
        of,
        looks.settings,
        `${looks.settings.surface} columns[${i}].aggregateEncode`,
        true,
      );
    });
  }

  /**
   * What rows of aggregates read, as looks compile against them: group
   * rows their grouping fields (`by`) and aggregates, the totals row its
   * totals; a window's fields, or the source's kinds before one came.
   */
  #aggregateTable(
    by: readonly string[],
    aggregates: readonly GridAggregate[],
    table?: Fields,
  ): LookTable {
    const fields = this.schema.fields as Record<string, string>;
    const kinds: Record<string, string> = Object.create(null);
    for (const field of by) kinds[field] = fields[field]!;
    for (const aggregate of aggregates)
      kinds[aggregateAs(aggregate)] = aggregateKind(aggregate, this.schema);
    return {
      table: table ?? schemaFields({ ...this.schema, fields: kinds } as unknown as GridSchema),
      rank: RANKS,
      aggregates: named(aggregates),
    };
  }

  /** The looks of a block's rows (`leaf`) or groups, or of the totals, compiled against its fields. */
  #blockLooks(
    looks: RemoteLooks,
    leaf: boolean,
    fields: Fields,
    totals?: readonly GridAggregate[],
  ): { columns: Map<string, Look>; rows: Look | undefined } {
    const columns = new Map<string, Look>();
    const { settings } = looks;
    const at = (i: number, option: string) => `${settings.surface} columns[${i}].${option}`;
    if (leaf) {
      const records: LookTable = { table: fields, rank: RANKS };
      looks.columns.forEach((column, i) => {
        const look = compileEncodings(
          column.encode,
          records,
          settings,
          at(i, "encode"),
          false,
          column.symbols,
        );
        if (look) columns.set(column.key, look);
      });
      const rows = compileEncodings(looks.rows, records, settings, `${settings.surface} encode`);
      return { columns, rows };
    }
    const group = this.#revision.query.group!;
    const of = totals
      ? this.#aggregateTable([], totals, fields)
      : this.#aggregateTable(group.by.map(groupField), group.aggregate, fields);
    looks.columns.forEach((column, i) => {
      const look = compileEncodings(
        column.aggregateEncode,
        of,
        settings,
        at(i, "aggregateEncode"),
        true,
      );
      if (look) columns.set(column.key, look);
    });
    return { columns, rows: undefined };
  }

  /**
   * Shows a new revision of `query`, keeping the scroll offset and the
   * focus's record; of the same query (`refresh`), the expanded groups'
   * places and lengths, and the row at the top.
   */
  #replace(query: GridRecordQuery, refresh = false) {
    const old = this.#revision;
    const focus = this.focus;
    // The row at the top, which a refresh keeps there: its list and record or group, or
    // what the last refresh keeps there while the row is still loading.
    const length = this.current().length;
    const first = Math.floor(this.top / this.rowHeight);
    let kept: Omit<Kept, "controller"> | null = null;
    if (refresh && this.top > 0 && first < length) {
      const { id } = this.#at(first).list;
      const row = this.row(first);
      const offset = this.top - first * this.rowHeight;
      if (row.kind === "group") kept = { id, offset, group: row.id };
      else if (row.kind === "placeholder") kept = this.#kept;
      else if (row.key !== null) kept = { id, offset, record: row.key };
    }
    let restore: { key: RowKey; column: string } | null = null;
    // A focus on the totals row stays there.
    const totals = focus !== null && focus.rowIndex === this.rowCount;
    if (focus && focus.rowIndex >= 0 && !totals) {
      const key = this.keyAt(focus.rowIndex);
      if (key !== null) restore = { key, column: focus.column };
    } else if (focus && this.#restore?.column === focus.column)
      // Queries one after another before the record was located: it is still to go back to.
      restore = { key: this.#restore.key, column: focus.column };
    this.#restore = forget(this.#restore);
    this.#kept = forget(this.#kept);
    // A new query is asked for at once, not after a jump that was settling.
    this.#settling.stop();
    this.#wantedFirst = -1;
    // Another calendar is another grouping: its buckets are others.
    const regrouped =
      groupingId(old.query.group?.by ?? [], old.query) !== groupingId(query.group?.by ?? [], query);
    if (regrouped) this.#expanded.clear();
    // As many rows as the last query showed, until the source says; none of another grouping's.
    const shown = regrouped ? 0 : (old.root.total ?? count(old.root, this.blockSize));
    const revision = start(++this.#revisions, query, shown, this.blockSize);
    if (refresh) hold(old.root, revision.root, this.blockSize, this.#abortBlock);
    this.#kept = kept && {
      ...kept,
      controller: kept.record !== undefined && this.source.locate ? new AbortController() : null,
    };
    this.#revision = revision;
    this.#restore =
      restore && this.source.locate
        ? { ...restore, revision, controller: new AbortController() }
        : null;
    this.rangeAnchor = null;
    this.#error = this.#rowsError = this.#totalsError = null;
    this.#textLayout = null;
    this.#textQuery = null;
    this.#textWriters = null;
    this.#readFields();
    this.#arrangement++;
    // The old query's requests are aborted and its snapshot released once the
    // new one is in place: the source's hooks may start another, which then
    // tells listeners itself.
    this.#end(old);
    if (this.#revision !== revision) return;
    this.#askTotals();
    // Listeners hear of it once, all of it in place: the focus waits on the
    // header, its row not known in the new query.
    if (focus && focus.rowIndex >= 0 && !totals)
      super.focusCell(-1, focus.column, { reveal: false });
    else this.notify();
  }

  /**
   * Aborts a revision's requests, releases its snapshot, and lets go of
   * what it read and how it failed, which requests the source has not
   * settled still reach.
   */
  #end(revision: Revision) {
    for (const list of revision.lists.values()) {
      for (const block of list.blocks.values()) this.#abort(block);
      list.blocks.clear();
    }
    revision.expired = null;
    revision.ended = true;
    const { snapshot } = revision;
    if (snapshot !== null && revision.holds === 0) later(() => this.source.release?.(snapshot));
  }

  #abort(block: Block) {
    if (block.state !== "loading") return;
    // Everything kept in order first: the source's abort listeners run
    // synchronously, and may do anything (a new query, another abort).
    const controller = block.controller;
    block.state = "aborted";
    block.controller = null;
    if (block.list.blocks.get(block.index) === block) block.list.blocks.delete(block.index);
    this.#loading--;
    // The request that was to start the snapshot: the next one starts it.
    const revision = block.list.revision;
    if (revision.snapshot === null) revision.starting = false;
    if (controller) later(() => controller.abort());
  }

  /**
   * The fields row blocks hold: the columns', those their looks and the
   * rows' read, the key, the grouping fields, and the filter's.
   */
  #readFields(
    columns: readonly GridColumn[] = this.columnList as unknown as readonly GridColumn[],
  ) {
    const { query } = this.#revision;
    const fields = new Set<string>();
    for (const { field } of columns) if (field !== undefined) fields.add(field);
    for (const field of this.#reads) fields.add(field);
    for (const field of this.#looks?.fields ?? []) fields.add(field);
    for (const asked of this.#asked.values()) for (const field of asked) fields.add(field);
    if (this.schema.key !== null) fields.add(this.schema.key);
    for (const by of query.group?.by ?? []) fields.add(groupField(by));
    for (const field of expressionFields(query.filter)) fields.add(field);
    const selection = this.selectionStore.get(this.channel);
    if (selection?.kind === "matching")
      for (const field of expressionFields(selection.where))
        if (Object.hasOwn(this.schema.fields, field)) fields.add(field);
    // Blocks of the query keep the fields they have: a selection or column
    // coming and going does not read them again.
    if (this.#fieldsOf === this.#revision.number)
      for (const field of this.#fields) fields.add(field);
    this.#fieldsOf = this.#revision.number;
    const next = [...fields].sort();
    if (next.join("\u0000") === this.#fields.join("\u0000")) return;
    const fresh = next.some((field) => !this.#fields.includes(field));
    this.#fields = next;
    if (!fresh) return;
    // Blocks read before lack the new fields.
    for (const list of this.#revision.lists.values()) {
      if (!list.leaf) continue;
      for (const block of list.blocks.values()) {
        this.#abort(block);
        list.blocks.delete(block.index);
      }
    }
    // The caller tells listeners, once what it changed is all in place.
    this.#arrangement++;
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
   * Asks for the blocks the view needs: those in view, the focused row's,
   * then a block ahead, in the direction of scrolling.
   * Requests for blocks more than two blocks from the view are aborted.
   * After a jump (a scrollbar dragged far), requests wait for the scrolling
   * to settle for `settleDelay` ms, but never longer than three times that while it
   * goes on; moves of the focus (the keyboard) do not wait.
   */
  #plan() {
    if (this.#disposed) return;
    const revision = this.#revision;
    const length = this.current().length;
    const size = this.blockSize;
    const { first, last } = rowsInView(this.top, this.viewportHeight, this.rowHeight, length);
    const focus = this.focus?.rowIndex ?? -1;
    /** Adds the blocks of rows `[from, to)`, in order. */
    const add = (into: Map<string, { list: List; index: number }>, from: number, to: number) => {
      for (let x = Math.max(0, from); x < Math.min(to, length); x++) {
        let { list, ordinal } = this.#at(x);
        // A list held from before a refresh waits for its parent's window, which places it.
        while (list.held) ({ list, ordinal } = list.holder!);
        const index = Math.floor(ordinal / size);
        const key = `${list.id}\u0000${index}`;
        if (!into.has(key)) into.set(key, { list, index });
      }
    };
    const wanted = new Map<string, { list: List; index: number }>();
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
    const kept = new Map(wanted);
    add(kept, first - 2 * size, last + 2 * size);
    for (const list of revision.lists.values())
      for (const block of list.blocks.values())
        if (block.state === "loading" && !kept.has(`${list.id}\u0000${block.index}`))
          this.#abort(block);
    this.#wantedFirst = first;
    this.#wantedLast = last;
    this.#wantedFocus = focus;
    this.#wantedDown = down;
    // The cache keeps those, and the blocks of rows the DOM grid mounts
    // around the view (ten more on each side).
    const rendered = new Map<string, { list: List; index: number }>();
    add(rendered, first - MOUNTED, last + MOUNTED);
    this.#rendered = new Set(rendered.keys());
    this.#working = new Set([...wanted.keys(), ...rendered.keys()]);
    // Windows the source refused on their own, back in view after leaving it, are asked again.
    let returned = false;
    for (const list of revision.lists.values())
      if (refusedReturning(list.blocks, (index) => this.#rendered.has(`${list.id}\u0000${index}`)))
        returned = true;
    // A view grown smaller wants fewer blocks: the cache keeps no more than its
    // limits. Blocks dropped are none the grid has mounted (see `#working`),
    // but groups count the records loaded: listeners hear of it, last.
    const evicted = this.#evict();
    try {
      if (this.#settling.waits(far, first, focus !== previousFocus)) return;
      if (revision.expired !== null || revision.starting) return;
      for (const { list, index } of wanted.values()) {
        if (this.#loading >= this.#limits.maxRequests) break;
        if (list.blocks.has(index)) continue;
        // Past a known end there is nothing to ask for.
        if (list.total !== null && index * size >= list.total) continue;
        this.#request(list, index);
        // The first answer starts the snapshot the others are read from.
        if (revision.snapshot === null) break;
      }
    } finally {
      if (evicted || returned) this.#changed();
    }
  }

  #request(list: List, index: number) {
    const revision = list.revision;
    // A plan a hook interrupted may go on over a query since replaced.
    if (revision !== this.#revision || !list.attached || this.#disposed) return;
    const controller = new AbortController();
    const block: Block = {
      list,
      index,
      state: "loading",
      controller,
      data: null,
      fields: null,
      keys: null,
      version: 0,
      used: ++this.#ticks,
      bytes: 0,
      test: null,
      refusal: null,
      away: false,
    };
    list.blocks.set(index, block);
    this.#loading++;
    if (revision.snapshot === null) revision.starting = true;
    const request: RowsRequest = {
      query: revision.query,
      revision: revision.number,
      schemaVersion: this.schema.version,
      snapshot: revision.snapshot,
      parent: encodeGroupPath(list.parent),
      offset: index * this.blockSize,
      limit: this.blockSize,
      fields: list.leaf ? this.#fields : [],
    };
    Promise.resolve()
      .then(() => {
        // Asked a microtask later: not for a block no longer wanted (its
        // handlers drop it), nor of a snapshot expired meanwhile.
        if (!this.#current(block)) throw DROPPED;
        if (revision.expired) throw revision.expired;
        return this.source.rows(request, controller.signal);
      })
      .then(
        (data) => this.#arrived(block, request, data),
        (error) => this.#failed(block, error),
      );
  }

  /** Whether an answer is still wanted: its block is the one asked for, of a list still shown. */
  #current(block: Block): boolean {
    const { list } = block;
    return (
      !this.#disposed &&
      list.revision === this.#revision &&
      list.attached &&
      list.blocks.get(block.index) === block &&
      block.state === "loading"
    );
  }

  #arrived(block: Block, request: RowsRequest, data: RowsWindow) {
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
    const { list } = block;
    const revision = list.revision;
    let held: {
      data: RowsWindow;
      keys: Map<RowKey, number> | null;
      fields: WindowRows;
      bytes: number;
    };
    // Everything that can throw on a bad answer happens before the block changes.
    try {
      const kinds = this.#kinds(list);
      const { checked, keys } = checkWindow(data, request, list.leaf ? "rows" : "groups", kinds, {
        fields: this.schema.fields,
        key: list.leaf ? this.schema.key : null,
        infinities: this.schema.infinities,
      });
      if (!list.leaf) this.#siblings(list, block.index, checked);
      // A group's count holds for its list's windows, estimated or not.
      const most = bound(list);
      if (data.total !== null && most !== null && data.total !== most)
        throw new GridSourceError("invalid-response", "The answer changed its list's total");
      if (data.total !== null && data.total < list.frontier)
        throw new GridSourceError(
          "invalid-response",
          `The answer has a total of ${data.total}, short of the ${list.frontier} rows its list's answers held`,
        );
      // An answer asked before the total was known may come after it.
      if (data.total === null && most !== null && data.offset + data.length > most)
        throw new GridSourceError(
          "invalid-response",
          `The answer holds rows past ${most}, its list's total`,
        );
      // Only the fields asked for are kept, in arrays of the block's own.
      const own = ownColumns(checked, kinds);
      const fields = windowFields(kinds, own.columns, own.digits);
      held = { data: own, keys, fields, bytes: bytesOf(own) };
    } catch (error) {
      unread();
      this.#failed(block, error);
      return;
    }
    this.#loading--;
    block.controller = null;
    if (revision.snapshot === null) {
      revision.snapshot = data.snapshot;
      revision.starting = false;
      this.#locate();
      this.#askTotals();
    }
    if (data.total !== null) {
      list.total = data.total;
      list.counted = list.estimate = null;
    } else if (data.estimate !== undefined && (list.total === null || list.counted !== null)) {
      // Not once a window gave the total: an answer asked before may come
      // after it. A group's count gives way to its windows' estimate.
      list.total = null;
      list.estimate = data.estimate;
    }
    if (data.length > 0) list.frontier = Math.max(list.frontier, data.offset + data.length);
    filled(list);
    if (data.length === 0) {
      // Past the end: the list is shorter than shown.
      list.blocks.delete(block.index);
      recount(list, this.blockSize, this.#abortBlock);
      this.#changed();
      return;
    }
    block.data = held.data;
    block.keys = held.keys;
    block.fields = held.fields;
    block.bytes = held.bytes;
    block.version = ++this.#versions;
    block.state = "loaded";
    if (!list.leaf && held.data.kind === "groups") this.#shown(list, block);
    recount(list, this.blockSize, this.#abortBlock);
    // The row a refresh keeps at the top is looked for in its list's windows too.
    if (this.#kept?.id === list.id) this.#found(block);
    this.#evict();
    this.#changed();
  }

  /**
   * Shows the rows of the groups expanded in a window of groups: lists held
   * from before a refresh go where it shows their groups, and those held
   * at places it shows other groups at close; groups expanded before they
   * were loaded show their rows now.
   */
  #shown(list: List, block: Block) {
    const data = block.data as RowsWindow & { kind: "groups" };
    const { offset, length, childCounts } = data;
    const by = this.#by();
    const size = this.blockSize;
    const expanded: [ordinal: number, key: GroupKey, count: number][] = [];
    for (let row = 0; row < length; row++) {
      const key = [...list.parent, groupValue(block, list.depth, row, by)];
      const id = groupId(key);
      if (!this.#expanded.has(id)) continue;
      const held = list.revision.lists.get(id);
      if (held?.held && held.holder!.list === list)
        place(held, offset + row, childCounts[row]!, size, this.#abortBlock);
      else expanded.push([offset + row, key, childCounts[row]!]);
    }
    for (const child of [...list.children]) {
      const at = child.holder!.ordinal;
      if (child.held && at >= offset && at < offset + length) detach(child, size, this.#abortBlock);
    }
    for (const [ordinal, key, count] of expanded)
      attach(list, ordinal, key, count, size, this.#abortBlock);
  }

  /** Keeps the record or group kept at the top where `block` (of its list) shows it, if it does. */
  #found(block: Block) {
    const kept = this.#kept!;
    const { list } = block;
    let row = kept.record !== undefined ? (block.keys?.get(kept.record) ?? -1) : -1;
    if (kept.group !== undefined)
      for (let at = 0; at < block.data!.length && row < 0; at++)
        if (groupId([...list.parent, groupValue(block, list.depth, at, this.#by())]) === kept.group)
          row = at;
    if (row < 0) return;
    this.#kept = forget(this.#kept);
    this.keepAtTop(refOf(list, block.index * this.blockSize + row), kept.offset);
  }

  /**
   * Refuses a groups window (`data`, of block `index` of `list`) keying a
   * group as a window of the list loaded already keys another: the same
   * key, or numbers whose digits differ but whose double is one.
   */
  #siblings(list: List, index: number, data: RowsWindow) {
    const field = this.#by()[list.depth]!;
    const size = this.blockSize;
    const rows = new Map<string, number>();
    for (let row = 0; row < data.length; row++) rows.set(groupId([valueAt(data, field, row)]), row);
    for (const other of list.blocks.values()) {
      if (other.state !== "loaded") continue;
      const loaded = other.data!;
      for (let row = 0; row < loaded.length; row++) {
        const key = valueAt(loaded, field, row);
        const at = rows.get(groupId([key]));
        if (at !== undefined)
          throw new GridSourceError(
            "invalid-response",
            `The answer ${sameKeys(field, key, other.index * size + row, index * size + at, [
              loaded.digits?.[field]?.[row],
              data.digits?.[field]?.[at],
            ])}`,
          );
      }
    }
  }

  #failed(block: Block, error: unknown) {
    if (!this.#current(block)) return;
    const { list } = block;
    const revision = list.revision;
    this.#loading--;
    block.controller = null;
    const failure = sourceError(error);
    if (failure.code === "window-refused") {
      // That window alone: its rows show as not loaded, and the rest of the list reads on.
      block.state = "refused";
      block.refusal = failure;
      block.away = !this.#rendered.has(`${list.id}\u0000${block.index}`);
      block.used = ++this.#ticks;
    } else {
      block.state = "failed";
      if (failure.code === "snapshot-expired") revision.expired ??= failure;
      else this.#error = this.#rowsError = failure;
    }
    if (revision.snapshot === null) revision.starting = false;
    // Failed blocks count against the cache too.
    this.#evict();
    this.#changed();
  }

  /**
   * Asks the source where the focused record, and the record a refresh
   * keeps at the top, went in the new query.
   */
  #locate() {
    const restore = this.#restore;
    if (restore?.revision === this.#revision)
      this.#ask(
        restore.key,
        restore.controller,
        () => this.#restore === restore,
        (target) => {
          this.#restore = null;
          const column = restore.column;
          const index = target ? indexOf(target.list, target.ordinal) : this.rowCount;
          // Listeners hear of it once, with the focus in place.
          if (index < this.rowCount && this.columnIndex(column) >= 0)
            super.focusCell(index, column, { reveal: false });
          else if (target) this.notify();
        },
      );
    const kept = this.#kept;
    if (kept?.controller)
      this.#ask(
        kept.record!,
        kept.controller,
        () => this.#kept === kept,
        (target) => {
          // Not located, it is still looked for in the windows that load.
          if (!target) return;
          this.#kept = null;
          this.keepAtTop(refOf(target.list, target.ordinal), kept.offset);
          this.notify();
        },
      );
  }

  /**
   * Asks the source where record `key` is in the revision shown, and hands
   * `then` the place to show it at (null for none the grid can follow)
   * while `wanted` says it is still wanted.
   */
  #ask(
    key: RowKey,
    controller: AbortController,
    wanted: () => boolean,
    then: (target: { list: List; ordinal: number } | null) => void,
  ) {
    const revision = this.#revision;
    const snapshot = revision.snapshot;
    const locate = this.source.locate;
    if (!locate || snapshot === null) return;
    const request: LocateRequest = {
      query: revision.query,
      revision: revision.number,
      schemaVersion: this.schema.version,
      snapshot,
      key,
    };
    const asked = () => wanted() && !this.#disposed;
    Promise.resolve()
      .then(() => {
        // Asked a microtask later: not once no longer wanted, nor of a snapshot expired meanwhile.
        if (!asked() || revision.expired) throw DROPPED;
        return locate.call(this.source, request, controller.signal);
      })
      .then(
        (result) => {
          if (!asked()) return;
          let target = null;
          try {
            const path = checkLocate(result, request, this.schema);
            if (path) target = this.#reach(result, path, key);
          } catch (error) {
            this.#error = this.#rowsError = sourceError(error);
            this.notify();
            if (!asked()) return;
          }
          then(target);
        },
        () => {
          if (asked()) then(null);
        },
      );
  }

  /**
   * Shows the lists on the way to a located record (`record` its key), and
   * says where it is, or the first collapsed group on its way; null for a
   * place that does not hold together.
   */
  #reach(
    { address, ancestors }: LocateResult,
    path: GroupKey,
    record: RowKey,
  ): { list: List; ordinal: number } | null {
    const revision = this.#revision;
    // Checked through the lists shown before anything changes: a place past
    // a known end, or a group there other than the record's, is not followed.
    const fits = (at: List | null, ordinal: number) => {
      const most = at && bound(at);
      return most == null || ordinal < most;
    };
    let shown: List | null = revision.root;
    let stop = path.length;
    for (let depth = 0; depth < path.length; depth++) {
      const offset = ancestors[depth]!.offset;
      if (!fits(shown, offset)) return null;
      const key = path.slice(0, depth + 1);
      // A group loaded at that place must be the record's.
      const block = shown?.blocks.get(Math.floor(offset / this.blockSize));
      if (block?.state === "loaded") {
        const row = offset - block.index * this.blockSize;
        if (groupId([...shown!.parent, groupValue(block, depth, row, this.#by())]) !== groupId(key))
          return null;
      }
      if (!this.#expanded.has(groupId(key))) {
        stop = depth;
        break;
      }
      // A list held there from before a refresh gives way to what the source located.
      const child: List | undefined = shown?.children.find(
        ({ holder }) => holder!.ordinal === offset,
      );
      const own: List | undefined = child?.id === groupId(key) ? child : undefined;
      if (child && !own && !child.held) return null;
      // Nor where the group is shown elsewhere already.
      const elsewhere = revision.lists.get(groupId(key));
      if (elsewhere && elsewhere !== own && !elsewhere.held) return null;
      shown = own ?? null;
    }
    if (stop === path.length) {
      if (!fits(shown, address!.offset)) return null;
      // A record loaded at that place must be the one located.
      const block = shown?.blocks.get(Math.floor(address!.offset / this.blockSize));
      if (
        block?.state === "loaded" &&
        keyOf(block, address!.offset - block.index * this.blockSize, this.schema.key) !== record
      )
        return null;
    }
    // Lists whose lengths the source has not said yet show at least as far as the record.
    const reach = (at: List, ordinal: number) => {
      at.least = Math.max(at.least, ordinal + 1);
      recount(at, this.blockSize, this.#abortBlock);
    };
    let list = revision.root;
    let target: { list: List; ordinal: number } | null = null;
    for (let depth = 0; depth < path.length; depth++) {
      const offset = ancestors[depth]!.offset;
      reach(list, offset);
      if (depth === stop) {
        target = { list, ordinal: offset };
        break;
      }
      list = attach(list, offset, path.slice(0, depth + 1), null, this.blockSize, this.#abortBlock);
    }
    target ??= { list, ordinal: address!.offset };
    reach(target.list, target.ordinal);
    this.#arrangement++;
    return target;
  }

  /**
   * Drops blocks past the cache's limits, farthest from the view first:
   * those the view wants (in view, the focused row's, and those around)
   * stay, so a cache smaller than them never asks for a block again and
   * again.
   */
  /** Whether it dropped any. */
  #evict(): boolean {
    const first = this.#wantedFirst;
    const last = this.#wantedLast;
    const working = this.#working;
    const size = this.blockSize;
    // The cache's limits are of the blocks besides those the view wants.
    // Dropping any changes the records loaded, which groups' counts are of.
    const kept: { block: Block; distance: number }[] = [];
    for (const list of this.#revision.lists.values())
      for (const block of list.blocks.values()) {
        if (block.state === "loading" || working.has(`${list.id}\u0000${block.index}`)) continue;
        const start = indexOf(list, block.index * size);
        const distance = start >= last ? start - last : Math.max(0, first - start - size);
        kept.push({ block, distance });
      }
    const going = evicted(kept, {
      blocks: this.#limits.cachedBlocks,
      bytes: this.#limits.cacheBytes,
    });
    if (going.length === 0) return false;
    this.#countedSelection = null;
    this.#counts = null;
    for (const block of going) block.list.blocks.delete(block.index);
    return true;
  }

  #changed() {
    this.#arrangement++;
    this.notify();
  }

  #say(text: string) {
    this.#message = { text, count: (this.#message?.count ?? 0) + 1 };
    this.notify();
  }

  // Reading blocks

  /** Fields a list's blocks hold, and their kinds. */
  #kinds(list: List): Record<string, string> {
    return windowKinds(list.leaf, list.depth, this.#fields, list.revision.query, this.schema);
  }

  /** What each column says on a group's header, as a local grid's groups do. */
  #groupTexts(
    layout: readonly PlacedColumn[],
  ): ((data: RowsWindow, row: number, parent: GroupKey) => string)[] {
    const query = this.#revision.query;
    if (this.#textLayout === layout && this.#textQuery === query) return this.#textWriters!;
    const write = groupTexts(layout, query, this.settings, this.schema);
    this.#textLayout = layout;
    this.#textQuery = query;
    this.#textWriters = write;
    return write;
  }

  // Selection

  /**
   * The store's channel changed: the scope the model published with it
   * goes with it; one of a selection replaced since goes.
   */
  #selectionChanged() {
    // Counts and conditions compiled for the selection replaced would keep it.
    this.#countedSelection = null;
    this.#counts = null;
    for (const list of this.#revision.lists.values())
      for (const block of list.blocks.values()) block.test = null;
    this.#scope = this.#scopeNow();
    // Rows show a condition as selected only with the fields it reads.
    this.#readFields();
    this.notify();
  }

  /**
   * A group's state, from what is known now: whole when it was selected as
   * a group (or a group holding it, or every row) and no record loaded
   * within it was taken out since; partly when a group within it was, or
   * when some of its records loaded are selected, or may be; whole too when
   * all of its records are loaded and selected. Records not loaded are not
   * guessed at.
   */
  #groupState(selection: RemoteSelection, path: GroupKey, rows: number): SelectionState {
    const { selected, seen, unsure } = this.#loadedUnder(selection, path);
    const scope = this.#ownScope(selection);
    if (scope) {
      const within = scope.path;
      if (within === null || isPrefix(within, path)) return selected < seen ? "some" : "all";
      // A group within this one was selected: all of it only if it is all there is.
      if (isPrefix(path, within)) {
        for (let depth = path.length; depth < within.length; depth++) {
          const list = this.#revision.lists.get(groupId(within.slice(0, depth)));
          if (!list || bound(list) !== 1) return "some";
        }
        return selected >= seen ? "all" : "some";
      }
    }
    if (selected === 0 && unsure === 0) return "none";
    return selected >= rows && seen >= rows ? "all" : "some";
  }

  #selectMatching(path: GroupKey | null) {
    const { query } = this.#revision;
    this.#publish(matchingSelection(query, query.group?.by ?? [], path), path);
  }

  /** The scope of a selection the model made of its query as it stands (filter and grouping). */
  #ownScope(selection: RemoteSelection): Scope | null {
    const scope = this.#scopeNow();
    return scope?.selection === selection &&
      scope.filter === JSON.stringify(this.#revision.query.filter ?? null) &&
      scope.by === this.#grouping()
      ? scope
      : null;
  }

  /**
   * Whether a list's records meet a condition the model selected of its
   * own query, by their place (every row, or a group's), as the source put
   * them there: labels are not compared here, against a source's own text
   * order or equality. Undefined for a selection from elsewhere, whose
   * condition is read on each record.
   */
  #within(selection: RemoteSelection, list: List): boolean | undefined {
    const scope = this.#ownScope(selection);
    return scope ? scope.path === null || isPrefix(scope.path, list.parent) : undefined;
  }

  /** Selected and loaded record counts within a group. */
  #loadedUnder(selection: RemoteSelection, path: GroupKey): Loaded {
    if (this.#countedSelection !== selection || this.#countedArrangement !== this.#arrangement) {
      this.#countedSelection = selection;
      this.#countedArrangement = this.#arrangement;
      this.#counts = new Map();
    }
    const counts = this.#counts!;
    const id = groupId(path);
    let count = counts.get(id);
    if (!count) {
      count = { selected: 0, seen: 0, unsure: 0 };
      for (const list of this.#revision.lists.values()) {
        if (!list.leaf || !isPrefix(path, list.parent)) continue;
        const within = this.#within(selection, list);
        for (const block of list.blocks.values()) {
          if (block.state !== "loaded") continue;
          for (let row = 0; row < block.data!.length; row++) {
            count.seen++;
            const selected = rowSelected(selection, this.#sets, this.schema, block, row, within);
            if (selected) count.selected++;
            else if (selected === null) count.unsure++;
          }
        }
      }
      counts.set(id, count);
    }
    return count;
  }

  /**
   * The scope the channel's selection was published with by the model:
   * that of the publication under way when the store is at its revision
   * (store listeners that run before the model's own read it so too), or
   * the one installed, while its selection is the channel's.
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

  /**
   * Puts a selection in the channel; a group's or every row's when `path`
   * is given (null for every row), which the model then shows selected as
   * a group. Rows toggled in or out of it keep it a group's.
   */
  #publish(selection: RemoteSelection, path?: GroupKey | null) {
    const store = this.selectionStore;
    const scope = this.#scopeNow();
    // A listener's publication within this one's has its own scope, then this one's again.
    const outer = this.#pending;
    // The scope is of this publication alone: the channel's next version.
    const version = store.version(this.channel) + 1;
    if (path !== undefined)
      this.#pending = {
        path,
        filter: JSON.stringify(this.#revision.query.filter ?? null),
        by: this.#grouping(),
        version,
      };
    else if (scope && selection.kind === "matching")
      this.#pending = { path: scope.path, filter: scope.filter, by: scope.by, version };
    else this.#pending = null;
    try {
      this.writeSelection(store, this.channel, selection);
    } finally {
      this.#pending = outer;
    }
  }
}

/**
 * A remote grid model; see `RemoteGridModel`.
 * @experimental
 */
export function createRemoteGridModel<S extends Schema>(
  options: RemoteGridModelOptions<S>,
): RemoteGridModel<S> {
  return new RemoteGridModel(options);
}

/** The fields columns' texts and links read besides their own. */
function readsOf(contents: ReadonlyMap<string, ColumnContent>): string[] {
  return [...contents.values()].flatMap((content) => content.reads ?? []);
}

/** What `columns`' cell kinds read, bound as `settings` say: remote grids hold no records. */
function bindCells(
  columns: readonly GridColumn[],
  contents: ReadonlyMap<string, ColumnContent>,
  settings: FormatSettings,
): Map<string, CellBinding> {
  const bindings = new Map<string, CellBinding>();
  columns.forEach((column, i) => {
    const id = columnId(column);
    const content = contents.get(id)!;
    if (content.cell?.bind)
      bindings.set(
        id,
        content.cell.bind(
          column.field!,
          content,
          undefined,
          `${settings.surface} columns[${i}].cell`,
        ),
      );
  });
  return bindings;
}

/** Check before changing the query, columns or presentation, even for results not visible yet. */
function checkNamedDisplays(
  aggregates: readonly GridAggregate[] | null | undefined,
  settings: FormatSettings,
  schema: GridSchema,
) {
  for (const aggregate of aggregates ?? [])
    if (aggregate.op === undefined) namedDisplay(aggregate, schema, settings);
}

/** Refuses displays that cannot write the keys of `query`'s groups, as group rows will. */
function checkGroupKeys(
  query: GridRecordQuery,
  settings: FormatSettings,
  schema: GridSchema,
): void {
  const kinds = schema.fields as Record<string, "number" | "time" | "category">;
  for (const level of groupLevels(query.group?.by ?? [], query))
    keyWriter(level, kinds[level.field]!, settings);
}

const followers = new FinalizationRegistry<() => void>((stop) => stop());

/**
 * Aggregates as looks read them; those a source computes by name are in
 * no field's units, which looks treat as any field of the rows.
 */
function named(aggregates: readonly GridAggregate[]): NamedAggregate[] {
  return aggregates.flatMap(({ op, field, as }) =>
    op === undefined ? [] : [{ name: as!, op, field }],
  );
}

/** An aggregate as messages write it: `sum(v)`, or a named one's name. */
function described({ op, field, aggregate }: GridAggregate): string {
  return op === undefined ? `"${aggregate}"` : `${op}(${field ?? ""})`;
}

/** Whether two checked lists of totals ask the same of the source. */
function sameTotals(
  a: readonly GridAggregate[] | null,
  b: readonly GridAggregate[] | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((one, k) => aggregateAs(one) === aggregateAs(b[k]!) && sameAggregate(one, b[k]!));
}

/** A group's records loaded: selected, and those only the source can say of. */
interface Loaded {
  selected: number;
  seen: number;
  unsure: number;
}

/**
 * Stops waiting to put the focus back on a record, or to keep a row at the
 * top for a refresh, aborting a locate under way; null, for the field.
 */
function forget(waiting: { readonly controller: AbortController | null } | null): null {
  const controller = waiting?.controller;
  if (controller) later(() => controller.abort());
  return null;
}

/**
 * The record (by key) or group (by id) at the top before a refresh, its
 * list's id, and how far into it the view was; `controller` aborts asking
 * the source where the record went.
 */
interface Kept {
  readonly id: string;
  readonly offset: number;
  readonly record?: RowKey;
  readonly group?: string;
  readonly controller: AbortController | null;
}

/** The totals asked of the source for a revision's snapshot, and its answer's fields once loaded. */
interface Asked {
  readonly revision: Revision;
  readonly totals: readonly GridAggregate[];
  state: "loading" | "loaded" | "failed";
  fields: WindowRows | null;
  readonly controller: AbortController;
}
