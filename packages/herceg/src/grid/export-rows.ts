// What exports (export.ts) and copy (dom/grid.ts) read of grid models,
// through members keyed by symbols no public entry exports, so models have
// no public method of theirs: small accessors, while the reading itself
// (export-local.ts, remote-export.ts) loads only with `exportGrid`.

import type { RowSnapshot, RowView } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import type { TotalsSource } from "./base.ts";
import type {
  ColumnContent,
  FormatSettings,
  GridColumn,
  GridColumnLayout,
  PlacedColumn,
} from "./columns.ts";
import type { Projection } from "./grouped.ts";
import type { GridPivot } from "./model.ts";

/** A model's columns' contents by id, hidden ones' too, for exports naming columns. */
export const CONTENTS: unique symbol = Symbol("herceg grid contents");
/** What an export reads of a model (see `LocalRows`, `ReadRequest`). */
export const EXPORT_ROWS: unique symbol = Symbol("herceg grid export");
/** The selected rows copy writes (see `CopiedRows`). */
export const COPY_ROWS: unique symbol = Symbol("herceg grid copy");
/**
 * Where a model must ask its source what its columns are before an export
 * can name them (a remote pivot before its first answer): a promise of what
 * the export reads (`PreparedExport`); null where the model knows them.
 */
export const PREPARE_EXPORT: unique symbol = Symbol("herceg grid export preparation");

/** Why copy writes no rows of a pivot, local or remote (selecting one selects its records). */
export const PIVOT_ROWS =
  "A pivot's selected rows stand for its records, which it shows only as aggregates; copy a cell, or export the grid";

/** What an export asks a model for. */
export interface ReadRequest {
  /**
   * The rows the grid lists ("shown": group rows and the rows of expanded
   * groups, in the order shown), the view's records in its order without
   * group rows ("records"), or the selected records among them ("selected").
   */
  readonly rows: "shown" | "records" | "selected";
  readonly columns: readonly PlacedColumn[];
  /** Raw values by their kind, in place of the text cells show. */
  readonly raw: boolean;
  /** Whether to read the totals row. */
  readonly totals: boolean;
  /** Who asks, in messages. */
  readonly at: string;
}

/**
 * What a local model (or a pivot's) gives an export: what it shows now,
 * which the export's reader (export-local.ts) captures as it starts.
 */
export interface LocalRows {
  readonly table: Table;
  readonly view: RowView;
  readonly snapshot: RowSnapshot;
  /** The groups as shown (a pivot's rows), or null. */
  readonly grouped: Projection | null;
  /** Rows the grid shows. */
  readonly length: number;
  readonly pivot: GridPivot | null;
  readonly settings: FormatSettings;
  readonly layout: readonly PlacedColumn[];
  readonly totals: TotalsSource | null;
  /** The selected records the view shows (see `GridModel`'s selection), or null with none selected. */
  selected(limit: number): Uint32Array | null;
}

/** The rows a model gives, read in order from the state they were asked in. */
export interface RowsRead {
  /** How many rows there are to read, where known. */
  readonly total: number | null;
  /** The totals row's cells, of the rows as they were asked for, read past the last of them; null without one. */
  readonly totals: { readonly cells: readonly string[]; readonly plain: Uint8Array } | null;
  /**
   * Reads the next row into `cells` (each column's text, or raw value as
   * written) and `plain` (1 where a cell is a raw number or time, which
   * formula escaping spares): true, or false past the last row; a promise
   * of either while the row loads.
   */
  next(cells: string[], plain: Uint8Array): boolean | Promise<boolean>;
  /** Throws a `GridExportError` where what the rows are read from changed since they were asked for. */
  check(): void;
  /** Lets go of what the read holds (a remote snapshot). */
  close(): void;
}

/**
 * What a model gives copy (`[COPY_ROWS](columns, limit)`): each selected
 * row's texts (`total` past `limit` refuses the copy), null where nothing
 * is selected (the focused cell is copied), or why it copies no rows.
 */
export type CopiedRows = { readonly total: number; next(cells: string[]): boolean } | string | null;

/** What an export reads its columns and rows from: a model, or what one prepared. */
export interface ExportSource {
  readonly locale: string | undefined;
  /** Every column, shown or hidden, with its id. */
  readonly columns: readonly GridColumn[];
  readonly columnLayout: readonly GridColumnLayout[];
  /** Not null where the grid shows a totals row. */
  readonly totalsRow: object | null;
  readonly [CONTENTS]: ReadonlyMap<string, ColumnContent>;
  [EXPORT_ROWS](request: ReadRequest): LocalRows | Promise<RowsRead>;
}

/** What a model prepared for an export (see `PREPARE_EXPORT`), holding what it read (a snapshot). */
export interface PreparedExport extends ExportSource {
  /** Lets go of what it holds, unless an export's reader took it. */
  discard(): void;
}
