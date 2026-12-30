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
import { missingValue } from "../fields/values.ts";
import { REMOTE_MODEL_NAMES } from "../options/grid-names.ts";
import { refuseUnknown } from "../options/refuse.ts";
import {
  type Column,
  type GridCellRead,
  type GridDisplay,
  type GridFocus,
  type GridPresentation,
  type GridRef,
  type GridTotalsRow,
  type LookPresentation,
  type SelectionState,
  type SelectMode,
  type TotalsSource,
  totalsRow,
} from "./base.ts";
import type { CellBinding } from "./cells.ts";
import {
  bindCells,
  type ColumnContent,
  columnId,
  describeColumns,
  EMPTY_CELL,
  type FormatSettings,
  type GridColumn,
  type PlacedColumn,
  valueCell,
} from "./columns.ts";
import {
  COPY_ROWS,
  type CopiedRows,
  EXPORT_ROWS,
  type ReadRequest,
  type RowsRead,
} from "./export-rows.ts";
import { groupLevels } from "./group-keys.ts";
import { keyWriter } from "./group-labels.ts";
import {
  type CellLook,
  columnLooks,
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
  aggregatesOf,
  expressionFields,
  type GridAggregate,
  type GridRecordQuery,
  type GridRecordQueryOf,
  type GridSchema,
  groupField,
  type RowKey,
  resultKinds,
  sameAggregate,
  schemaFields,
  validateRecordQuery,
} from "./query.ts";
import { groupingOf, RemoteModel } from "./remote-base.ts";
import {
  abort,
  blockOf,
  DROPPED,
  failureOf,
  placeholderState,
  placeholderText,
  placeholderVersion,
} from "./remote-blocks.ts";
import { checkTotals, checkWindow, sameKeys } from "./remote-checks.ts";
import type { RemoteRead } from "./remote-export.ts";
import {
  at,
  attach,
  awaitedAt,
  blockAt,
  bound,
  checkLength,
  count,
  detach,
  findGroup,
  groupPath,
  groupSize,
  hold,
  indexOf,
  isPrefix,
  keyOf,
  locate,
  place,
  recount,
  refOf,
  start,
  takeLength,
} from "./remote-list.ts";
import type {
  GridQueryInput,
  RemoteGridModelOptions,
  RemoteGridRow,
  RemoteGridStatus,
  RemoteTotal,
} from "./remote-model-types.ts";
import { bytesOf, later, ownColumns, ownTotals } from "./remote-requests.ts";
import { keySet, rowSelected, selectionMeets } from "./remote-selection.ts";
import type { Block, GroupsWindow, List, RemoteSelection, Revision } from "./remote-types.ts";
import {
  groupCell,
  groupTexts,
  kindsOf,
  leafText,
  totalsOf,
  windowKinds,
  windowValue,
} from "./remote-windows.ts";
import {
  checkLocate,
  encodeGroupPath,
  GridSourceError,
  type LocateRequest,
  type LocateResult,
  type RowsRequest,
  type RowsWindow,
  type TotalsRequest,
  valueAt,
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

/** Why a remote grid's looks take no rank tests. */
const RANKS = "a rank reads every row, which a remote grid does not hold; compare with a value";

/** A remote grid's looks, compiled for each block's fields as blocks are read (see grid/looks.ts). */
interface RemoteLooks {
  readonly scales: LookScales;
  readonly settings: LookSettings;
  /**
   * The columns' and the rows' encodings, copied as given (blocks compile
   * them later, so a caller's later changes reach them only through
   * `update`), and whether any has channels.
   */
  readonly columns: readonly GridColumn[];
  readonly rows: unknown;
  readonly any: boolean;
  /** The fields channels on table rows read, which blocks of rows are asked for. */
  readonly fields: readonly string[];
  /** Each block's channels, by its fields. */
  readonly blocks: WeakMap<Fields, BlockLooks>;
}

/** Channels compiled for the fields of one block: each column's, by id, and the rows'. */
interface BlockLooks {
  readonly columns: ReadonlyMap<string, Look>;
  readonly rows: Look | undefined;
}

/**
 * The state of one grid over a remote source. Reads are synchronous over
 * what is loaded; rows not loaded are placeholders, and the model asks for
 * them (and a block ahead of the view) as they come into view.
 * @experimental
 */
export class RemoteGridModel<S extends Schema = Schema> extends RemoteModel<S> {
  readonly #maxExpanded: number;
  #revision: Revision;
  #revisions = 0;
  /** Groups expanded, by id, in the order they were expanded: kept across queries grouped alike. */
  readonly #expanded = new Map<string, GroupKey>();
  /** Fields each row block holds, and the revision they are of: within one they only grow. */
  #fields: string[] = [];
  #fieldsOf = -1;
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
  /** What the DOM grid last drew, but the rows of a wait (`drew`); null with groups expanded, or no grid. */
  #screen: Screen | null = null;
  /** While a new sort or filter waits for its rows, what is on screen meanwhile (see `outdated`). */
  #wait: Screen | null = null;
  /** Groups' selected and loaded records, counted per selection and state of the blocks. */
  #countedSelection: RemoteSelection | null = null;
  #countedArrangement = -1;
  #counts: Map<string, Loaded> | null = null;
  #textLayout: readonly PlacedColumn[] | null = null;
  #textQuery: GridRecordQuery | null = null;
  #textWriters: ((data: RowsWindow, row: number, path: GroupKey) => string)[] | null = null;
  #looks: RemoteLooks | null = null;
  /** The totals the totals row shows (null for none), and the source's answer for one revision's snapshot. */
  #totals: readonly GridAggregate[] | null = null;
  #totalsAsked: Asked | null = null;
  /**
   * The totals' last failure: the grid's last (`error`) is it or the
   * blocks', and one gone with its totals gives the blocks' back.
   */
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
      if (!fields || this.#totalsState() !== "loaded" || !this.hasLooks) return undefined;
      return lookOf(fields, 0, this.#looksOf(fields, false, this.#totals!).columns.get(column.id));
    },
  };
  readonly #totalsRow = totalsRow(this, this.#totalsSource, () => this.settings);
  /** What columns' cell kinds read, by column id: bars' ends, which remote grids are given. */
  #cells = new Map<string, CellBinding>();
  /** Fields custom renderers read, by the grid asking (`askFields`), and those columns' texts and links read. */
  readonly #asked = new Map<object, readonly string[]>();
  #reads: readonly string[] = [];

  constructor(options: RemoteGridModelOptions<S>) {
    super(options, "remote grid");
    const maxExpanded = options.maxExpanded ?? 256;
    if (!(Number.isInteger(maxExpanded) && maxExpanded > 0))
      throw new RangeError(
        `A remote grid's maxExpanded must be a positive integer, not ${maxExpanded}`,
      );
    this.#maxExpanded = maxExpanded;
    this.#revision = this.#start(this.#validate(options.query ?? {}), 0);
    this.#totals = this.#checkTotals(this.presentation.totals, this.#revision.query);
    this.setColumns(options.columns);
    this.connect();
  }

  /** A new revision of `query`, showing `rows` rows until the source says. */
  #start(query: GridRecordQuery, rows: number): Revision {
    return start(++this.#revisions, query, rows, this.blockSize);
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

  protected override retried(unanswered: boolean): void {
    const asked = this.#totalsAsked;
    if (asked?.state === "failed" && (!unanswered || asked.unanswered)) {
      if (this.error === this.#totalsError) this.error = this.rowsError;
      this.#totalsAsked = this.#totalsError = null;
    }
    this.#askTotals();
  }

  get status(): RemoteGridStatus {
    const { total, estimate } = this.#revision.root;
    return {
      ...this.blockStatus(),
      total,
      estimate,
      totals: this.#totals && this.#totalsState(),
    };
  }

  /**
   * While a new sort or filter waits for its rows, the scope of the refs of
   * the rows on screen before it: the DOM grid leaves those it drew in place
   * meanwhile, in a grid as long as it was. Null otherwise.
   * @internal
   */
  get outdated(): Revision["token"] | null {
    return this.#wait?.token ?? null;
  }

  /**
   * The DOM grid drew the model, or went (`gone`): what a next query's wait
   * leaves in place is what is on screen, whatever was answered between two frames.
   * @internal
   */
  drew(gone = false): void {
    const { token, query, root } = this.#revision;
    if (gone || root.children.length > 0) this.#screen = null;
    else if (!this.#wait) this.#screen = { token, query, length: this.rowCount };
  }

  /** The rows the grid shows when every list's length is known (for assistive technology), else null. */
  get exactRowCount(): number | null {
    if (this.#wait) return null;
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
    const { list, ordinal, block, row } = this.#at(rowIndex);
    const shown = {
      ref: refOf(list, ordinal),
      level: list.depth + 1,
      setIndex: ordinal,
      setSize: list.total ?? -1,
    };
    if (block?.state !== "loaded") {
      const state = placeholderState(block, list);
      return {
        kind: "placeholder",
        ...shown,
        version: placeholderVersion(state),
        state,
        indent: list.leaf ? list.depth - 1 : list.depth,
      };
    }
    this.touch(block);
    const { version } = block;
    if (list.leaf)
      return { kind: "row", ...shown, version, key: keyOf(block, row, this.schema.key) };
    const key = groupPath(block, row);
    return {
      kind: "group",
      ...shown,
      version,
      key,
      id: groupId(key),
      rows: groupSize(block, row),
      expanded: list.children.some(({ holder }) => holder!.ordinal === ordinal),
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
        if (at !== undefined) return this.#shownIndex(list, block.index * this.blockSize + at);
      }
    }
    return -1;
  }

  textAt(rowIndex: number, columnIndex: number): string {
    const { list, block, row } = this.#at(rowIndex);
    const layout = this.columnLayout as readonly PlacedColumn[];
    const column = this.shownColumn(columnIndex);
    if (block?.state !== "loaded")
      return columnIndex > 0 ? "" : placeholderText(placeholderState(block, list), this.messages);
    if (list.leaf) return leafText(column, block.data!, block.fields!, row, this.settings);
    return this.#groupTexts(layout)[columnIndex]!(block.data!, row, list.parent);
  }

  lookAt(rowIndex: number, columnIndex: number): CellLook | undefined {
    const { list, block, row } = this.#at(rowIndex);
    const column = this.shownColumn(columnIndex);
    if (!this.hasLooks || block?.state !== "loaded") return undefined;
    const fields = block.fields!;
    const { columns, rows } = this.#looksOf(fields, list.leaf);
    return lookOf(fields, row, columns.get(column.id), rows);
  }

  cellAt(rowIndex: number, columnIndex: number): GridCellRead {
    const text = this.textAt(rowIndex, columnIndex);
    const look = this.lookAt(rowIndex, columnIndex);
    const { list, block, row } = this.#at(rowIndex);
    const column = this.shownColumn(columnIndex);
    const written = { text, look, link: undefined };
    if (block?.state !== "loaded")
      return { ...EMPTY_CELL, state: placeholderState(block, list), ...written };
    const fields = block.fields!;
    if (!list.leaf) {
      const { parent, revision } = list;
      const label = columnIndex === 0;
      return {
        ...groupCell(column, block.data!, fields, row, parent, revision.by, this.schema, label),
        ...written,
      };
    }
    const { field, kind, content } = column;
    // A column without a field has its text alone, and a sparkline's series.
    if (field === null) {
      const { sparkline } = content;
      return {
        ...EMPTY_CELL,
        ...written,
        ...(sparkline && { sparkline: sparkline.read(fields, row) }),
      };
    }
    const value = windowValue(fields, field, row);
    const binding = content.cell && this.#cells.get(column.id);
    return {
      ...valueCell(value, kind!, false, fields.digits(field)?.[row]),
      ...written,
      link: content.link?.(fields, row),
      ...(binding && { bar: binding.bar(value as number | null) }),
    };
  }

  /**
   * Changes how the grid presents its rows (see `BaseGridModel.update`),
   * its totals row (aggregates to ask the source for, or null to drop it),
   * and whether it reads `ahead`.
   */
  override update(
    options: GridPresentation<S> & {
      totals?: readonly RemoteTotal<S>[] | null | undefined;
      ahead?: boolean | undefined;
    },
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
    const { id, content } = this.shownColumn(columnIndex);
    return content.sparkline?.revision ?? this.#cells.get(id)?.revision ?? 0;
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
   * aggregates'), null where the source has none for this value, whose
   * double stands, undefined where it sent none of the field. Throws for a
   * row still loading; the reader throws for a field the rows do not hold.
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
    const { list, block, row } = this.#at(rowIndex);
    if ((records && !list.leaf) || block?.state !== "loaded")
      throw new RangeError(
        `remote grid ${name}: row ${rowIndex} is not a loaded ${records ? "record" : "row"}`,
      );
    const fields = block.fields!;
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
    const release = this.holdSnapshot();
    const asked = this.#totalsAsked;
    const totals = this.#totals;
    const read: RemoteRead = {
      ...request,
      source: this.source,
      schema: this.schema,
      query: revision.query,
      revision: revision.number,
      snapshot: revision.snapshot,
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

  /**
   * The selected records for copy, from the rows loaded: a selection of
   * keys whose every row is loaded, in the order the grid shows them.
   */
  [COPY_ROWS](columns: readonly PlacedColumn[], limit: number): CopiedRows {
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

  protected override groupSorting({ field, aggregate }: Column<S>) {
    const { group } = this.#revision.query;
    if (!group) return null;
    // A column may name an aggregate of the totals alone.
    const names = group.aggregate.map(aggregateAs);
    const key = names.includes(aggregate!)
      ? aggregate
      : group.by.map(groupField).includes(field!)
        ? field
        : undefined;
    return { sort: group.sort ?? [], key };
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
        this.say(
          this.messages.tooManyExpanded?.(most) ?? `At most ${most} groups can be expanded at once`,
        );
        return;
      }
      this.#expanded.set(id, Object.freeze([...key]));
      const parent = revision.lists.get(groupId(key.slice(0, -1)));
      if (parent && !parent.leaf) {
        const found = findGroup(parent, id);
        if (found) this.#open(parent, found.ordinal, key, found.children);
      }
    } else {
      this.#expanded.delete(id);
      const list = revision.lists.get(id);
      if (list) detach(list, true);
    }
    // The rows the user opened or closed stay in view.
    this.#kept = forget(this.#kept);
    this.changed();
  }

  /** Collapses every group. */
  collapseAll(): void {
    this.#expanded.clear();
    for (const child of [...this.#revision.root.children]) detach(child, true);
    this.#kept = forget(this.#kept);
    this.changed();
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

  /**
   * Whether the row at `rowIndex` is selected: a loaded record by its key or
   * the selection's condition ("some" where only a source comparing text
   * its own way can say); a group's header as far as the grid knows (see
   * `#groupState`). Placeholders are not.
   */
  selectionState(rowIndex: number): SelectionState {
    const selection = this.selectionStore.get(this.channel);
    if (!selection) return "none";
    const { list, block, row } = this.#at(rowIndex);
    if (block?.state !== "loaded") return "none";
    if (list.leaf) {
      const within = this.#within(selection, list);
      const selected = rowSelected(selection, this.schema, block, row, within);
      return selected ? "all" : selected === null ? "some" : "none";
    }
    return this.#groupState(selection, groupPath(block, row), groupSize(block, row));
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
    const { list, ordinal, block, row } = this.#at(rowIndex);
    if (block?.state !== "loaded") {
      this.say(this.messages.selectLoading ?? "Rows still loading cannot be selected");
      return;
    }
    const store = this.selectionStore;
    const current = store.get(this.channel);
    const ref = refOf(list, ordinal);
    if (!list.leaf) {
      if (mode === "range" || mode === "addRange") {
        this.say(
          this.messages.selectGroupAlone ??
            "Ranges select rows of one group; select a group by itself",
        );
        return;
      }
      this.rangeAnchor = ref;
      // Toggling the group selected as a whole clears it; any other selects the group alone.
      if (mode === "toggle" && this.selectedAlone(rowIndex)) {
        this.writeSelection(store, this.channel, null);
        return;
      }
      this.selectMatching(groupPath(block, row));
      return;
    }
    const key = keyOf(block, row, this.schema.key);
    if (key === null) {
      const { source } = this.schema;
      this.say(
        this.messages.selectUnkeyed?.(source) ??
          `Rows of "${source}" have no key and cannot be selected one by one`,
      );
      return;
    }
    if (mode === "only" || mode === "toggle") {
      this.rangeAnchor = ref;
      if (mode === "only" || !current) this.publish({ kind: "keys", keys: [key] });
      else if (current.kind === "keys") {
        const has = keySet(current.keys).has(key);
        const keys = has ? current.keys.filter((other) => other !== key) : [...current.keys, key];
        this.publish({ kind: "keys", keys });
      } else {
        // A row selected is taken out, one not (or not known to be) added:
        // by its key, unless leaving `include` or `except` does it.
        const within = this.#within(current, list);
        const selected = rowSelected(current, this.schema, block, row, within);
        const meets = within ?? selectionMeets(current, this.schema, block, row);
        const include = current.include.filter((other) => other !== key);
        const except = current.except.filter((other) => other !== key);
        if (selected) {
          if (meets !== false) except.push(key);
        } else if (meets !== true) include.push(key);
        this.publish({ ...current, include, except });
      }
      return;
    }
    const from = this.rangeAnchorIndex();
    if (from === null) {
      this.rangeAnchor = ref;
      this.publish({ kind: "keys", keys: [key] });
      return;
    }
    const anchor = this.#at(from);
    if (anchor.list !== list) {
      this.say(this.messages.rangeOneGroup ?? "A range selects rows of one group");
      return;
    }
    const [start, end] =
      anchor.ordinal <= ordinal ? [anchor.ordinal, ordinal] : [ordinal, anchor.ordinal];
    const keys: RowKey[] = [];
    for (let at = start; at <= end; at++) {
      const { block, row } = blockAt(list, at);
      const k = block?.state === "loaded" ? keyOf(block, row, this.schema.key) : null;
      if (k === null) {
        this.say(
          this.messages.rangeLoaded ?? "A range selects only rows loaded; scroll through it first",
        );
        return;
      }
      keys.push(k);
    }
    if (mode === "range" || !current) this.publish({ kind: "keys", keys });
    else if (current.kind === "keys") {
      const known = keySet(current.keys);
      this.publish({
        kind: "keys",
        keys: [...current.keys, ...keys.filter((k) => !known.has(k))],
      });
    } else {
      const added = new Set(keys);
      this.publish({
        ...current,
        include: [...current.include.filter((k) => !added.has(k)), ...keys],
        except: current.except.filter((k) => !added.has(k)),
      });
    }
  }

  /**
   * Whether the loaded row at `rowIndex` is all that is selected: a
   * record's key alone, or a group's header selected as a whole.
   */
  protected selectedAlone(rowIndex: number): boolean {
    const current = this.selectionStore.get(this.channel);
    const { list, block, row } = this.#at(rowIndex);
    if (!current || block?.state !== "loaded") return false;
    if (list.leaf) {
      const key = keyOf(block, row, this.schema.key);
      return current.kind === "keys" && current.keys.length === 1 && current.keys[0] === key;
    }
    const path = groupPath(block, row);
    const scope = this.scopeNow();
    return (
      current === scope?.selection &&
      scope.path !== null &&
      groupId(scope.path) === groupId(path) &&
      this.#groupState(current, path, groupSize(block, row)) === "all"
    );
  }

  // For the shared models (base.ts, remote-base.ts)

  protected get active(): Revision {
    return this.#revision;
  }

  protected placeOf(rowIndex: number): { list: List; ordinal: number; run: number } {
    const { root } = this.#revision;
    const shown = at(root, rowIndex, root.span);
    const { list, ordinal } = awaitedAt(shown.list, shown.ordinal);
    // The rows of groups expanded come between a list's own.
    return { list, ordinal, run: list.children.length > 0 ? 1 : list.span - ordinal };
  }

  protected indexIn(list: List, ordinal: number): number {
    return indexOf(list, ordinal);
  }

  protected override close(): void {
    this.#restore = forget(this.#restore);
    this.#kept = forget(this.#kept);
    this.#totals = this.#totalsError = this.#counts = this.#screen = this.#wait = null;
    this.#askTotals();
  }

  protected catchUp(previous: GridDisplay | undefined): GridDisplay {
    return this.display(previous, this.#wait?.length || this.#revision.root.span);
  }

  protected override reached(): number {
    return this.#revision.root.span;
  }

  /**
   * A wait is over once a block of the rows in view came, or failed, or there
   * are none. An answer past a filter's last row gives the length alone: the
   * rows in view then are still to come.
   */
  protected override arrived(first: number, last: number): boolean {
    if (!this.#wait) return false;
    const { root, expired } = this.#revision;
    let over = root.total === 0 || expired !== null;
    const size = this.blockSize;
    for (let index = Math.floor(first / size); index * size < last; index++)
      if ((root.blocks.get(index)?.state ?? "loading") !== "loading") over = true;
    if (over) this.#endWait();
    return over;
  }

  /** Shows the new query's length, in which the focused record's place can be asked for. */
  #endWait() {
    if (!this.#wait) return;
    this.#wait = null;
    this.#locate();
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
    return ordinal < count(list) ? this.#shownIndex(list, ordinal) : -1;
  }

  /** The row index of a place, or -1 past the length a wait keeps on screen. */
  #shownIndex(list: List, ordinal: number): number {
    const index = indexOf(list, ordinal);
    return index < this.current().length ? index : -1;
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

  /** Where the row at `rowIndex` is: its list and place there, its block (or the one it waits for), and its row in it. */
  #at(rowIndex: number) {
    const { list, ordinal } = at(this.#revision.root, rowIndex, this.current().length);
    const awaited = awaitedAt(list, ordinal);
    const { block, row } = blockAt(awaited.list, awaited.ordinal);
    return { list, ordinal, block, row };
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
      : this.awaited;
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
      if (this.error === this.#totalsError) this.error = this.rowsError;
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
      this.disposed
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
      unanswered: false,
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
        read.fields = ownTotals(checked, resultKinds(totals, this.schema));
        read.state = "loaded";
        this.changed();
      })
      .catch((error) => {
        if (this.#totalsAsked !== read) return;
        const { failure, code } = failureOf(error);
        if (this.#totalsAsked !== read) return;
        read.state = "failed";
        read.unanswered = code === "unavailable";
        // An expired snapshot is the rows' failure too, kept until a refresh.
        if (code === "snapshot-expired") revision.expired ??= failure;
        else this.error = this.#totalsError = failure;
        this.changed();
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
    const encodings: Encodings = {
      settings: { ...settings, scales, kinds },
      columns: columns.map(withEncodingsCopied),
      rows: plain(presentation.encode),
    };
    const records = recordLooks(encodings, { table: kinds, rank: RANKS });
    const compiled: RemoteLooks = {
      ...encodings,
      scales,
      any:
        records.columns.size > 0 ||
        records.rows !== undefined ||
        columns.some(({ aggregateEncode }) => aggregateEncode !== undefined),
      fields: [...encodings.columns.map(({ encode }) => encode), encodings.rows].flatMap(
        lookFields,
      ),
      blocks: new WeakMap(),
    };
    this.#groupLooks(compiled, query);
    // The totals row's looks read the totals, whose kinds are known before any answer.
    if (totals) aggregateLooks(compiled, this.#aggregateTable([], totals));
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
      aggregateLooks(looks, this.#aggregateTable(group.by.map(groupField), group.aggregate));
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
    const kinds = resultKinds(aggregates, this.schema, kindsOf(by, this.schema));
    return {
      table: table ?? schemaFields({ ...this.schema, fields: kinds } as unknown as GridSchema),
      rank: RANKS,
      aggregates: named(aggregates),
    };
  }

  /** The looks of a block's rows (`leaf`) or groups, or of the totals, compiled against its fields as they are first read. */
  #looksOf(fields: Fields, leaf: boolean, totals?: readonly GridAggregate[]): BlockLooks {
    const looks = this.#looks!;
    let compiled = looks.blocks.get(fields);
    if (!compiled) {
      const { by, query } = this.#revision;
      compiled = leaf
        ? recordLooks(looks, { table: fields, rank: RANKS })
        : aggregateLooks(
            looks,
            totals
              ? this.#aggregateTable([], totals, fields)
              : this.#aggregateTable(by, query.group!.aggregate, fields),
          );
      looks.blocks.set(fields, compiled);
    }
    return compiled;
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
    // Sorted or filtered another way, and again before new rows are drawn, the rows on screen
    // stand in for the new ones; not among groups expanded, which come after their parents' answer.
    const [grouping, order] = apart(query);
    const screen = this.#screen;
    const wait =
      screen && grouping === apart(screen.query)[0] && order !== apart(old.query)[1]
        ? screen
        : null;
    this.restart();
    // Another calendar is another grouping: its buckets are others.
    const regrouped = groupingOf(old.query) !== groupingOf(query);
    if (regrouped) this.#expanded.clear();
    // As many rows as the last query showed, until the source says; none of another grouping's.
    const revision = this.#start(query, regrouped ? 0 : (wait?.length ?? count(old.root)));
    if (refresh) hold(old.root, revision.root);
    this.#kept = kept && {
      ...kept,
      controller: kept.record !== undefined && this.source.locate ? new AbortController() : null,
    };
    this.#revision = revision;
    this.#wait = wait;
    this.#restore =
      restore && this.source.locate
        ? { ...restore, revision, controller: new AbortController() }
        : null;
    this.#totalsError = null;
    this.#textLayout = null;
    this.#textQuery = null;
    this.#textWriters = null;
    this.#readFields();
    // The old query's requests are aborted and its snapshot released once the
    // new one is in place.
    this.end(old);
    this.#askTotals();
    // Listeners hear of it once, all of it in place: the focus waits on the
    // header, its row not known in the new query.
    if (focus && focus.rowIndex >= 0 && !totals)
      super.focusCell(-1, focus.column, { reveal: false });
    else this.notify();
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
    this.#revision.closed.clear();
    for (const list of this.#revision.lists.values()) {
      if (!list.leaf) continue;
      for (const block of list.blocks.values()) abort(block);
      list.blocks.clear();
    }
    // The caller tells listeners, once what it changed is all in place.
    this.arrangement++;
  }

  protected request(list: List, index: number): void {
    const { revision, leaf } = list;
    const block: Block = {
      ...blockOf(list, index),
      data: null,
      fields: null,
      keys: null,
      test: null,
    };
    const request: RowsRequest = {
      query: revision.query,
      revision: revision.number,
      schemaVersion: this.schema.version,
      snapshot: revision.snapshot,
      parent: encodeGroupPath(list.parent),
      offset: index * this.blockSize,
      limit: this.blockSize,
      fields: leaf ? this.#fields : [],
    };
    this.load(
      block,
      (signal) => this.source.rows(request, signal),
      (data) => {
        const kinds = this.#kinds(list);
        const kind = leaf ? "rows" : "groups";
        const { checked, keys } = checkWindow(data, request, kind, kinds, this.schema);
        if (!leaf) this.#siblings(list, checked);
        checkLength(list, data);
        const { total, estimate, offset, length } = data;
        // Only the fields asked for are kept, in arrays of the block's own.
        const own = ownColumns(checked, kinds);
        const fields = windowFields(kinds, own.columns, own.digits);
        const bytes = bytesOf(own);
        return () => {
          if (request.snapshot === null) {
            this.#locate();
            this.#askTotals();
          }
          takeLength(list, { total, estimate, offset, length });
          block.data = own;
          block.keys = keys;
          block.fields = fields;
          block.bytes = bytes;
          if (!leaf) this.#shown(block);
          recount(list);
          // The row a refresh keeps at the top is looked for in its list's windows too.
          if (this.#kept?.id === list.id) this.#found(block);
          return length > 0;
        };
      },
    );
  }

  /**
   * Shows the rows of the groups expanded in a window of groups: lists held
   * from before a refresh go where it shows their groups, and those held
   * at places it shows other groups at close; groups expanded before they
   * were loaded show their rows now.
   */
  #shown(block: Block) {
    const { list } = block;
    const { offset, length, childCounts } = block.data as GroupsWindow;
    const expanded: [ordinal: number, key: GroupKey, count: number][] = [];
    for (let row = 0; row < length; row++) {
      const key = groupPath(block, row);
      const id = groupId(key);
      if (!this.#expanded.has(id)) continue;
      const held = list.revision.lists.get(id);
      if (held?.held && held.holder!.list === list) place(held, offset + row, childCounts[row]!);
      else expanded.push([offset + row, key, childCounts[row]!]);
    }
    for (const child of [...list.children]) {
      const at = child.holder!.ordinal;
      if (child.held && at >= offset && at < offset + length) detach(child);
    }
    for (const [ordinal, key, count] of expanded) this.#open(list, ordinal, key, count);
  }

  /** Shows the list of an expanded group, and under groups it loaded before it was closed, those of the groups expanded. */
  #open(parent: List, ordinal: number, key: GroupKey, total: number | null): List {
    const list = attach(parent, ordinal, key, total);
    // The rows on screen stand in for no groups expanded (`#replace`).
    this.#endWait();
    if (!list.leaf)
      for (const block of list.blocks.values()) if (block.state === "loaded") this.#shown(block);
    return list;
  }

  /** Keeps the record or group kept at the top where `block` (of its list) shows it, if it does. */
  #found(block: Block) {
    const kept = this.#kept!;
    const { list } = block;
    let row = kept.record !== undefined ? (block.keys?.get(kept.record) ?? -1) : -1;
    if (kept.group !== undefined)
      for (let at = 0; at < block.data!.length && row < 0; at++)
        if (groupId(groupPath(block, at)) === kept.group) row = at;
    if (row < 0) return;
    this.#kept = forget(this.#kept);
    this.keepAtTop(refOf(list, block.index * this.blockSize + row), kept.offset);
  }

  /**
   * Refuses a groups window of `list` keying a group as a window of the
   * list loaded already keys another: the same key, or numbers whose
   * digits differ but whose double is one.
   */
  #siblings(list: List, data: RowsWindow) {
    const field = list.revision.by[list.depth]!;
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
            `The answer ${sameKeys(field, key, loaded.offset + row, data.offset + at, [
              loaded.digits?.[field]?.[row],
              data.digits?.[field]?.[at],
            ])}`,
          );
      }
    }
  }

  /**
   * Asks the source where the focused record, and the record a refresh
   * keeps at the top, went in the new query: once a wait for its rows is
   * over, as the places it gives are of its length.
   */
  #locate() {
    if (this.#wait) return;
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
    const asked = () => wanted() && !this.disposed;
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
            // Reading it may have changed the query, as reading a window may.
            if (!asked()) return;
            if (path) target = this.#reach(result, path, key);
          } catch (error) {
            const { failure } = failureOf(error);
            if (!asked()) return;
            this.error = this.rowsError = failure;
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
      const { block, row = 0 } = shown ? blockAt(shown, offset) : {};
      if (block?.state === "loaded" && groupId(groupPath(block, row)) !== groupId(key)) return null;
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
      const { block, row = 0 } = shown ? blockAt(shown, address!.offset) : {};
      if (block?.state === "loaded" && keyOf(block, row, this.schema.key) !== record) return null;
    }
    // Lists whose lengths the source has not said yet show at least as far as the record.
    const reach = (at: List, ordinal: number) => {
      at.least = Math.max(at.least, ordinal + 1);
      recount(at);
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
      list = this.#open(list, offset, path.slice(0, depth + 1), null);
    }
    target ??= { list, ordinal: address!.offset };
    reach(target.list, target.ordinal);
    this.arrangement++;
    return target;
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

  protected override selectionChanged(): void {
    // Counts and conditions compiled for the selection replaced would keep it.
    this.#countedSelection = null;
    this.#counts = null;
    for (const list of this.#revision.lists.values())
      for (const block of list.blocks.values()) block.test = null;
    super.selectionChanged();
    // Rows show a condition as selected only with the fields it reads.
    this.#readFields();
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
    const scope = this.ownScope(selection);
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

  /**
   * Whether a list's records meet a condition the model selected of its
   * own query, by their place (every row, or a group's), as the source put
   * them there: labels are not compared here, against a source's own text
   * order or equality. Undefined for a selection from elsewhere, whose
   * condition is read on each record.
   */
  #within(selection: RemoteSelection, list: List): boolean | undefined {
    const scope = this.ownScope(selection);
    return scope ? scope.path === null || isPrefix(scope.path, list.parent) : undefined;
  }

  /** Selected and loaded record counts within a group. */
  #loadedUnder(selection: RemoteSelection, path: GroupKey): Loaded {
    if (this.#countedSelection !== selection || this.#countedArrangement !== this.arrangement) {
      this.#countedSelection = selection;
      this.#countedArrangement = this.arrangement;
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
            const selected = rowSelected(selection, this.schema, block, row, within);
            if (selected) count.selected++;
            else if (selected === null) count.unsure++;
          }
        }
      }
      counts.set(id, count);
    }
    return count;
  }
}

/**
 * A remote grid model; see `RemoteGridModel`.
 * @experimental
 */
export function createRemoteGridModel<S extends Schema>(
  options: RemoteGridModelOptions<S>,
): RemoteGridModel<S> {
  refuseUnknown("remote grid", options, REMOTE_MODEL_NAMES);
  return new RemoteGridModel(options);
}

/** What looks are compiled from: the encodings of columns and rows, as `settings` say. */
type Encodings = Pick<RemoteLooks, "settings" | "columns" | "rows">;

/** The channels of records of table `of`; throws where one is refused. */
function recordLooks({ settings, columns, rows }: Encodings, of: LookTable): BlockLooks {
  return {
    columns: columnLooks(columns, "encode", of, settings),
    rows: compileEncodings(rows, of, settings, `${settings.surface} encode`),
  };
}

/**
 * The channels of group rows, or the totals row, of table `of` (names it
 * lacks give its rows no look); throws where one is refused.
 */
function aggregateLooks({ settings, columns }: Encodings, of: LookTable): BlockLooks {
  return { columns: columnLooks(columns, "aggregateEncode", of, settings, true), rows: undefined };
}

/** The fields columns' texts and links read besides their own. */
function readsOf(contents: ReadonlyMap<string, ColumnContent>): string[] {
  return [...contents.values()].flatMap((content) => content.reads ?? []);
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

/** How a query groups its rows, and which it shows in what order, as JSON. */
function apart({ filter, sort, group, ...rest }: GridRecordQuery): [groups: string, rows: string] {
  const { sort: groupSort, ...groups } = group ?? {};
  return [JSON.stringify([rest, groups]), JSON.stringify([filter, sort, groupSort])];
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

/** A query as the DOM grid drew it: the scope of its rows' refs, and how many rows it showed. */
interface Screen {
  readonly token: Revision["token"];
  readonly query: GridRecordQuery;
  readonly length: number;
}

/** The totals asked of the source for a revision's snapshot, and its answer's fields once loaded. */
interface Asked {
  readonly revision: Revision;
  readonly totals: readonly GridAggregate[];
  state: "loading" | "loaded" | "failed";
  /** Whether it failed for want of an answer. */
  unanswered: boolean;
  fields: WindowRows | null;
  readonly controller: AbortController;
}
