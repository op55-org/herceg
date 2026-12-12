import type { GroupKey } from "../data/groups.ts";
import type { NumericField, Schema } from "../data/table.ts";
import type { GridRef, GridSettings } from "./base.ts";
import type { GridColumn } from "./columns.ts";
import type { CellEncodings } from "./looks.ts";
import type {
  GridAggregate,
  GridPivotQuery,
  GridPivotQueryOf,
  GridRecordQuery,
  GridRecordQueryOf,
  RowKey,
} from "./query.ts";
import type { RemoteSelectionStore } from "./remote-selection.ts";
import type { GridSource } from "./source.ts";

/**
 * A query as `setQuery` takes it: its version and source may be left out.
 * @experimental
 */
export type GridQueryInput<S extends Schema = Schema> = Omit<
  GridRecordQueryOf<S>,
  "version" | "source"
> &
  Partial<Pick<GridRecordQuery, "version" | "source">>;

/**
 * A pivot query as a pivot grid's `setQuery` takes it: its version and source may be left out.
 * @experimental
 */
export type GridPivotQueryInput<S extends Schema = Schema> = Omit<
  GridPivotQueryOf<S>,
  "version" | "source"
> &
  Partial<Pick<GridPivotQuery, "version" | "source">>;

/**
 * A remote grid's total: an aggregate of a number or time field, as a query's groups take it.
 * @experimental
 */
export type RemoteTotal<S extends Schema = Schema> = GridAggregate<NumericField<S>>;

/** @experimental */
export interface RemoteGridModelOptions<S extends Schema = Schema> extends GridSettings {
  /** Where the rows are; the application owns it. */
  source: GridSource<S>;
  /** The query; every row in the source's order by default. */
  query?: GridQueryInput<S>;
  /**
   * The columns; their looks read the fields they name, which the grid asks
   * the source for. A remote grid holds only the rows in view, so its
   * channel scales and scales of categories need domains, and rank tests
   * are refused.
   */
  columns: readonly GridColumn<S>[];
  /** How whole rows look, where a cell's column gives no look of its own (see `CellEncodings`). */
  encode?: CellEncodings<S> | undefined;
  /**
   * A totals row under the rows: these aggregates (as the query's groups
   * take them, named by `as`) of every row the query keeps, asked of the
   * source (`GridSource.totals`) for each snapshot; a column shows one by
   * its `aggregate`. At least one; none (null) by default.
   */
  totals?: readonly RemoteTotal<S>[] | null | undefined;
  /** Where the selection goes; a store of the grid's own when left out. */
  selectionStore?: RemoteSelectionStore;
  /** The store's channel for the selection; "grid-rows" by default. */
  channel?: string;
  /** Rows a block holds: what one request asks for. 128 by default. */
  blockSize?: number;
  /** Blocks kept besides those the view wants; 16 by default. */
  cachedBlocks?: number;
  /** Bytes of blocks kept besides those in view; 8 MiB by default. */
  cacheBytes?: number;
  /** Requests in flight at once; 2 by default. */
  maxRequests?: number;
  /** Groups expanded at once; 256 by default. */
  maxExpanded?: number;
  /**
   * Milliseconds a jump (a scrollbar dragged far) waits for the scrolling to
   * settle before asking for rows, and never more than three times as long
   * while it goes on; 50 by default, 0 to ask at once.
   */
  settleDelay?: number;
}

/**
 * What a row of a remote grid shows: a record (with its key, when the source
 * names a key field), a group's header, or a placeholder for one still
 * loading or that failed to load.
 * @experimental
 */
export type RemoteGridRow =
  | {
      readonly kind: "row";
      readonly ref: GridRef;
      readonly version: number;
      /** The record's key, or null when the source names no key field. */
      readonly key: RowKey | null;
      readonly level: number;
      /** Its place among its group's rows (or the grid's), and how many there are (-1: unknown). */
      readonly setIndex: number;
      readonly setSize: number;
    }
  | {
      readonly kind: "group";
      readonly ref: GridRef;
      readonly version: number;
      /** Its key path: its value of each grouping field down to its level's. */
      readonly key: GroupKey;
      readonly id: string;
      /** Rows the group holds, in its groups below too. */
      readonly rows: number;
      readonly expanded: boolean;
      readonly level: number;
      readonly setIndex: number;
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
 * What a remote grid is doing.
 * @experimental
 */
export interface RemoteGridStatus {
  /** Requests in flight. */
  readonly loading: number;
  /** Whether the grid waits for the first answer to its query. */
  readonly starting: boolean;
  /** Blocks that failed, shown as failed rows until `retry`. */
  readonly failed: number;
  /**
   * The source's word that the snapshot expired, until a refresh (`retry`
   * refreshes), whatever failed after; else, while rows show failed, the
   * rows' last failure; else the last failure (of the totals too), until
   * `retry` or a new query.
   */
  readonly error: Error | null;
  /**
   * The source's latest refusal of a window on its own ("window-refused")
   * among the rows the grid renders (the view and the ten rows mounted on
   * each side), whose message says why; null once none is. Its rows are
   * asked for again as they come back after leaving them, not on `retry`.
   */
  readonly refused: Error | null;
  /** Rows of the query (groups of its first level), or null while the source has not said. */
  readonly total: number | null;
  /**
   * About how many, while `total` is null and the source's latest answer
   * estimates it (`RowsWindow.estimate`); null otherwise. The grid is as
   * long as the estimate, or as what it has read and a block more.
   */
  readonly estimate: number | null;
  /** Blocks held, and their bytes. */
  readonly blocks: number;
  readonly bytes: number;
  /** Where the totals row's totals are, while the grid has `totals`: asked for, answered, or failed; null without totals. */
  readonly totals: "loading" | "loaded" | "failed" | null;
}

/**
 * What the model said about a command it refused, counted so a renderer announces each once.
 * @experimental
 */
export interface RemoteGridMessage {
  readonly text: string;
  readonly count: number;
}
