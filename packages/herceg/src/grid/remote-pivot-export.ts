// Reading a remote pivot's rows for an export, loaded as one starts (the
// model captures what it reads first, in remote-pivot.ts): every row of the
// pivot in the source's order, page by page from offset 0 of one snapshot,
// at most two requests at a time, whatever the grid scrolled to. Columns
// are the grid's as generated from the snapshot's keys across; the totals
// row comes last, from what every window of the snapshot says. An export
// asked for before the grid's first answer reads a first window of its own
// to generate them from (`preparePivot`).

import type { Column } from "./base.ts";
import type { GeneratedColumns } from "./column-order.ts";
import { placeColumns } from "./columns.ts";
import { GridExportError, rawCell, totalsCells } from "./export-read.ts";
import {
  CONTENTS,
  EXPORT_ROWS,
  type PreparedExport,
  type ReadRequest,
  type RowsRead,
} from "./export-rows.ts";
import {
  checkPivotWindow,
  type PivotMeta,
  type PivotPage,
  type PivotRequest,
  sameMeta,
} from "./pivot-source.ts";
import type { GridPivotQuery, GridSchema } from "./query.ts";
import {
  describePivot,
  type PivotTarget,
  type PivotWriters,
  pivotCell,
  pivotTotalsRow,
} from "./remote-pivot-columns.ts";
import { later } from "./remote-requests.ts";
import { type GridSource, GridSourceError } from "./source.ts";

/** What a remote pivot captured as an export of its rows began, and what the export asked for. */
export interface RemotePivotRead extends ReadRequest {
  readonly source: GridSource;
  readonly schema: GridSchema;
  readonly query: GridPivotQuery;
  readonly revision: number;
  /** The snapshot read, which `release` lets go of: the grid's, held, or the export's own. */
  readonly snapshot: string | null;
  /** Whether the source had said the snapshot expired. */
  readonly expired: boolean;
  readonly release: () => void;
  readonly blockSize: number;
  /** What every window of the snapshot says, and its first page where the export read it already. */
  readonly meta: PivotMeta;
  readonly first: PivotPage | null;
  /** The columns as generated from `meta`, by id. */
  readonly writers: PivotWriters;
  readonly targets: ReadonlyMap<string, PivotTarget>;
}

const ENDED = "The export ended";

/** The rows of `read`'s snapshot, read in order. */
export function readPivot(read: RemotePivotRead): RowsRead {
  const { source, schema, query, blockSize, meta, writers, targets, columns, raw, at } = read;
  if (read.rows !== "shown")
    throw new Error(
      `${at} rows: a remote pivot exports its rows, not records or a selection; give rows: "shown"`,
    );
  if (read.expired || read.snapshot === null) throw snapshotExpired(at);
  const snapshot = read.snapshot;
  const controller = new AbortController();
  const reads = columns.map(({ id }) => targets.get(id) ?? null);
  const keys = meta.across.length;
  let closed = false;
  let failure: unknown = null;
  /** The next row, the page holding it once read, and the pages asked for: it and the next. */
  let next = 0;
  let page: { index: number; rows: PivotPage } | null = read.first && {
    index: 0,
    rows: read.first,
  };
  const asked = new Map<number, Promise<PivotPage>>();

  function fail(error: unknown): never {
    failure ??=
      error instanceof GridSourceError && error.code === "snapshot-expired"
        ? snapshotExpired(at)
        : error;
    controller.abort();
    throw failure;
  }

  function ask(index: number): Promise<PivotPage> {
    const request: PivotRequest = {
      query,
      revision: read.revision,
      schemaVersion: schema.version,
      snapshot,
      offset: index * blockSize,
      limit: blockSize,
    };
    const promise = Promise.resolve()
      .then(() => {
        if (closed) throw failure ?? new Error(ENDED);
        return source.pivot!(request, controller.signal);
      })
      .then((answer) => {
        if (closed) throw failure ?? new Error(ENDED);
        const said = checkPivotWindow(answer, request, schema);
        if (!sameMeta(said.meta, meta))
          throw new GridSourceError(
            "invalid-response",
            "The pivot's answer says other keys across, totals, or rows than the snapshot's other answers",
          );
        return said.page;
      });
    // Read later, or never (the export ended first): its failure is the read's, not unhandled.
    promise.catch(() => {});
    return promise;
  }

  /** Reads page `index`, and asks for the one after it, so two requests are out at most. */
  function load(index: number): Promise<void> {
    const promise = asked.get(index) ?? ask(index);
    asked.delete(index);
    if ((index + 1) * blockSize < meta.total && !asked.has(index + 1))
      asked.set(index + 1, ask(index + 1));
    return promise.then((rows) => {
      page = { index, rows };
    }, fail);
  }

  function nextRow(cells: string[], plain: Uint8Array): boolean | Promise<boolean> {
    if (failure) throw failure;
    if (next >= meta.total) return false;
    const index = Math.floor(next / blockSize);
    if (page?.index !== index) return load(index).then(() => nextRow(cells, plain));
    const row = next - index * blockSize;
    reads.forEach((target, c) => {
      if (!target) {
        cells[c] = "";
        plain[c] = 0;
        return;
      }
      const cell = pivotCell(writers, target, keys, page!.rows, row);
      if (raw) rawCell(cells, plain, c, cell.value, cell.kind);
      else {
        cells[c] = cell.text;
        plain[c] = 0;
      }
    });
    next++;
    return true;
  }

  const totals =
    read.totals && writers.totals.row
      ? totalsCells(
          pivotTotalsRow(writers, targets, meta),
          columns,
          raw,
          writers.settings.totalsLabel,
        )
      : null;

  return {
    total: meta.total,
    totals,
    next: nextRow,
    check() {
      if (failure) throw failure;
    },
    close() {
      if (closed) return;
      closed = true;
      controller.abort();
      read.release();
    },
  };
}

/** What a remote pivot captured for an export asked for before its first answer. */
export interface PivotPreparation {
  readonly at: string;
  readonly signal: AbortSignal | undefined;
  readonly source: GridSource;
  readonly schema: GridSchema;
  readonly query: GridPivotQuery;
  readonly revision: number;
  readonly blockSize: number;
  readonly writers: PivotWriters;
  /** The grid's columns, whose layout the generated ones take as the grid's will. */
  readonly columns: readonly Column[];
  /** The grid's generated columns as they were: the layouts of columns gone, to give back. */
  readonly placed: GeneratedColumns;
  readonly locale: string | undefined;
}

/**
 * Reads the pivot's first window, starting a snapshot of the export's own,
 * and generates its columns from it as the grid would: what the export
 * reads, which releases the snapshot as it ends (or, never read, as it is
 * discarded).
 */
export async function preparePivot(preparation: PivotPreparation): Promise<PreparedExport> {
  const { at, signal, source, schema, query, writers } = preparation;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const request: PivotRequest = {
    query,
    revision: preparation.revision,
    schemaVersion: schema.version,
    snapshot: null,
    offset: 0,
    limit: preparation.blockSize,
  };
  let answer: Awaited<ReturnType<NonNullable<GridSource["pivot"]>>>;
  try {
    answer = await source.pivot!(request, controller.signal);
  } catch (error) {
    throw error instanceof GridSourceError && error.code === "snapshot-expired"
      ? snapshotExpired(at)
      : error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  const started = (answer as { snapshot?: unknown } | null)?.snapshot;
  let held = typeof started === "string";
  const release = () => {
    if (!held) return;
    held = false;
    later(() => source.release?.(started as string));
  };
  let checked: ReturnType<typeof checkPivotWindow>;
  try {
    checked = checkPivotWindow(answer, request, schema);
  } catch (error) {
    release();
    throw error;
  }
  const { meta, page } = checked;
  const { described, targets } = describePivot(writers, meta);
  const placed = preparation.placed.place(described, preparation.columns, null);
  const layout = placeColumns(placed.columns, placed.contents, 0);
  let taken = false;
  return {
    locale: preparation.locale,
    columns: placed.columns,
    columnLayout: layout,
    totalsRow: writers.totals.row ? {} : null,
    [CONTENTS]: placed.contents,
    [EXPORT_ROWS](request: ReadRequest) {
      taken = true;
      try {
        return Promise.resolve(
          readPivot({
            ...request,
            source,
            schema,
            query,
            revision: preparation.revision,
            snapshot: answer.snapshot,
            expired: false,
            release,
            blockSize: preparation.blockSize,
            meta,
            first: page,
            writers,
            targets,
          }),
        );
      } catch (error) {
        release();
        return Promise.reject(error);
      }
    },
    discard() {
      if (!taken) release();
    },
  };
}

/** The export failure for a snapshot the source no longer has. */
function snapshotExpired(at: string): GridExportError {
  return new GridExportError(
    "snapshot-expired",
    `${at}: the source no longer has the pivot's snapshot; export again`,
  );
}
