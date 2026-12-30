// What the readers of exports (export-local.ts, remote-export.ts) share:
// how a read fails, how raw values and the totals row are written. Kept
// apart from the models' accessors (export-rows.ts), so that it loads only
// with what exports.

import { labelColumn, type TotalsSource, totalLabel } from "./base.ts";
import {
  type CellValue,
  EMPTY_CELL,
  type FormatSettings,
  type PlacedColumn,
  resultText,
} from "./columns.ts";

/** Why an export failed: its rows changed under it, or a remote source dropped its snapshot. */
export class GridExportError extends Error {
  readonly code: "view-changed" | "snapshot-expired";

  constructor(code: GridExportError["code"], message: string) {
    super(message);
    this.name = "GridExportError";
    this.code = code;
  }
}

/** The export failure for rows that changed, by who read them. */
export function rowsChanged(at: string): GridExportError {
  return new GridExportError(
    "view-changed",
    `${at}: the grid's rows changed while exporting (the table was reset, rows were dropped or written, or the view changed); export again`,
  );
}

/** Writes text into cell `c`. */
export function textCell(cells: string[], plain: Uint8Array, c: number, text: string): void {
  cells[c] = text;
  plain[c] = 0;
}

/**
 * What fails a read when the data a sparkline column of `columns`
 * summarizes changes (its table written to, its view's query changed): a
 * sparkline over the grid's own table too, whose summaries appends change.
 */
export function summariesOf(columns: readonly PlacedColumn[], at: string): () => void {
  const followed = columns.flatMap(({ id, content: { sparkline } }) =>
    sparkline ? [{ id, sparkline, revision: sparkline.revision }] : [],
  );
  return () => {
    for (const { id, sparkline, revision } of followed) {
      if (sparkline.revision === revision) continue;
      // A view's data is named by its table.
      const data = sparkline.data as {
        readonly source?: { name?: string };
        readonly name?: string;
      };
      const { name } = data.source ?? data;
      throw new GridExportError(
        "view-changed",
        `${at}: column ${JSON.stringify(id)} summarizes ${name === undefined ? "its data" : JSON.stringify(name)}, which changed while exporting; export again, or leave the column out`,
      );
    }
  };
}

/**
 * Writes a raw value into cell `c`: a number as JavaScript writes it (its
 * exact digits where a remote source gives them), a time as ISO 8601 in
 * UTC, or without an offset for one without a zone (`clock` "UTC", see
 * `Table.clock`), a label as it is, missing values (null, NaN, times past
 * the ends of dates) empty.
 */
export function rawCell(
  cells: string[],
  plain: Uint8Array,
  c: number,
  { value, kind, digits }: Omit<CellValue, "state">,
  clock?: string,
): void {
  if (digits != null) {
    cells[c] = digits;
    plain[c] = 1;
    return;
  }
  const number = typeof value === "number" && kind !== "category";
  const missing =
    value === null ||
    value === undefined ||
    (number && (kind === "time" ? !(Math.abs(value) <= 8.64e15) : Number.isNaN(value)));
  cells[c] = missing
    ? ""
    : kind === "time"
      ? new Date(value as number).toISOString().slice(0, clock === "UTC" ? -1 : undefined)
      : String(value);
  plain[c] = !missing && number ? 1 : 0;
}

/**
 * The cells of a totals row read by `of`, for `columns` as they are now:
 * each total's text (or raw value), and the configured label. Exports keep
 * them, so they say what the rows exported do.
 */
export function totalsCells(
  of: Pick<TotalsSource, "writer" | "read" | "clock">,
  columns: readonly PlacedColumn[],
  raw: boolean,
  settings: FormatSettings,
): { cells: string[]; plain: Uint8Array } {
  const cells: string[] = [];
  const plain = new Uint8Array(columns.length);
  const writers = columns.map(of.writer);
  const label = labelColumn(columns, writers, settings.totalsLabel?.column);
  columns.forEach((column, c) => {
    const write = writers[c];
    const read = write ? of.read(column) : EMPTY_CELL;
    if (c === label) cells[c] = totalLabel(settings);
    else if (raw) rawCell(cells, plain, c, read, of.clock?.(column));
    else cells[c] = write && read.kind ? resultText(read, column.content, write) : "";
  });
  return { cells, plain };
}
