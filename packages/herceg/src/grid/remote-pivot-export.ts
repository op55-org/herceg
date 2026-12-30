// Reading a remote pivot's rows for an export, loaded as one starts (the
// model captures what it reads first, in remote-pivot.ts): every row of the
// pivot in the source's order, page by page from offset 0 of one snapshot,
// and in each page the blocks of the keys across that the columns written
// are of, at most two requests at a time, whatever the grid scrolled to.
// Columns are the grid's as generated from the snapshot's keys across; the
// totals row comes last, once every block has said its keys'. An export
// asked for before the grid's first answer reads a first window of its own
// to generate them from (`preparePivot`).

import type { Column } from "./base.ts";
import type { GeneratedColumns } from "./column-order.ts";
import { placeColumns } from "./columns.ts";
import { rawCell, textCell, totalsCells } from "./export-read.ts";
import {
  CONTENTS,
  EXPORT_ROWS,
  type PreparedExport,
  type ReadRequest,
  type RowsRead,
} from "./export-rows.ts";
import {
  acrossBlock,
  checkPivotWindow,
  firstAcrossBlock,
  type PivotMeta,
  type PivotPage,
  type PivotRequest,
  type Results,
} from "./pivot-source.ts";
import type { GridPivotQuery, GridSchema } from "./query.ts";
import { snapshotExpired, sourceFailure } from "./remote-export.ts";
import {
  clockOf,
  describePivot,
  type PivotTarget,
  type PivotWriters,
  pivotCell,
  pivotTotalsRow,
} from "./remote-pivot-columns.ts";
import { later } from "./remote-requests.ts";
import type { GridSource } from "./source.ts";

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
  /** Keys across a request asks for. */
  readonly acrossSize: number;
  /** What every window of the snapshot says, and its first page, of the first block across, where the export read it already. */
  readonly meta: PivotMeta;
  readonly first: PivotPage | null;
  /** The totals the grid shows of each block's keys, by its place, as it goes on reading them: every window must say them. */
  readonly columnTotals: readonly (Results | null)[];
  /** The columns as generated from `meta`, by id. */
  readonly writers: PivotWriters;
  readonly targets: ReadonlyMap<string, PivotTarget>;
}

const ENDED = "The export ended";

/** The rows of `read`'s snapshot, read in order. */
export function readPivot(read: RemotePivotRead): RowsRead {
  const { source, schema, query, blockSize, acrossSize, meta, writers, targets } = read;
  const { columns, raw, at } = read;
  if (read.rows !== "shown")
    throw new Error(
      `${at} rows: a remote pivot exports its rows, not records or a selection; give rows: "shown"`,
    );
  if (read.expired || read.snapshot === null) throw snapshotExpired(at, "pivot's");
  const snapshot = read.snapshot;
  const controller = new AbortController();
  const reads = columns.map(({ id }) => targets.get(id) ?? null);
  /** The block across of a key, by its place. */
  const blockOf = (key: number) => Math.floor(key / acrossSize);
  /** The blocks across the columns are of; the first alone where none is of a key, as rows need one to come with. */
  const across = [
    ...new Set(reads.flatMap((target) => (target?.kind === "across" ? [blockOf(target.key)] : []))),
  ].sort((a, b) => a - b);
  if (across.length === 0) across.push(0);
  /** The totals of each block's keys, as the first window of it said. */
  const own: (Results | null)[] = [];
  const totalsAt = (place: number) => read.columnTotals[place] ?? own[place];
  let closed = false;
  let failure: unknown = null;
  /** The next row, the page holding it (a window for each block across, by its place), and the windows asked for: one and the next. */
  let next = 0;
  let page: { index: number; windows: Map<number, PivotPage> } = { index: 0, windows: new Map() };
  const asked = new Map<number, ReturnType<typeof ask>>();
  if (read.first) take(0, read.first);

  /** Keeps a window of the page being read. */
  function take(place: number, given: PivotPage) {
    page.windows.set(place, given);
    own[place] ??= given.columnTotals;
  }

  function fail(error: unknown): never {
    failure ??= sourceFailure(error, at, "pivot's");
    controller.abort();
    throw failure;
  }

  /** The pivot's windows in reading order: page by page, and in each every block across. */
  const windowAt = (order: number) => ({
    index: Math.floor(order / across.length),
    place: across[order % across.length]!,
  });

  function ask(order: number) {
    const { index, place } = windowAt(order);
    const request: PivotRequest = {
      query,
      revision: read.revision,
      schemaVersion: schema.version,
      snapshot,
      offset: index * blockSize,
      limit: blockSize,
      ...acrossBlock(meta.across, place * acrossSize, acrossSize),
    };
    const answer = Promise.resolve().then(() => {
      if (closed) throw failure ?? new Error(ENDED);
      return source.pivot!(request, controller.signal);
    });
    // Read later, or never (the export ended first): its failure is the read's, not unhandled.
    answer.catch(() => {});
    return { request, answer };
  }

  /**
   * Reads the window at `order`, and asks for the one after it, so two
   * requests are out at most. Answers are checked in reading order, each
   * against the windows of its rows and of its keys read before it.
   */
  async function load(order: number): Promise<void> {
    const { request, answer } = asked.get(order) ?? ask(order);
    asked.delete(order);
    const after = order + 1;
    if (windowAt(after).index * blockSize < meta.total && !asked.has(after))
      asked.set(after, ask(after));
    try {
      const answered = await answer;
      if (closed) throw failure ?? new Error(ENDED);
      const { place } = windowAt(order);
      const [other] = page.windows.values();
      const said = { meta, heads: other?.heads, columnTotals: totalsAt(place) };
      take(place, checkPivotWindow(answered, request, schema, said));
    } catch (error) {
      fail(error);
    }
  }

  function nextRow(cells: string[], plain: Uint8Array): boolean | Promise<boolean> {
    if (failure) throw failure;
    if (next >= meta.total) return false;
    const index = Math.floor(next / blockSize);
    if (page.index !== index) page = { index, windows: new Map() };
    const missing = across.findIndex((place) => !page.windows.has(place));
    if (missing >= 0)
      return load(index * across.length + missing).then(() => nextRow(cells, plain));
    const { windows } = page;
    const { heads } = windows.get(across[0]!)!;
    const row = next - index * blockSize;
    reads.forEach((target, c) => {
      const of = target?.kind === "across" ? windows.get(blockOf(target.key))!.cells : null;
      const cell = target && pivotCell(writers, target, heads, of, row);
      if (raw && cell) rawCell(cells, plain, c, cell, clockOf(writers, target));
      else textCell(cells, plain, c, cell ? cell.text : "");
    });
    next++;
    return true;
  }

  return {
    total: meta.total,
    /** Asked for past the last row, once a window of each block across has said its keys' totals. */
    get totals() {
      if (!read.totals || !writers.totals.row) return null;
      const of = pivotTotalsRow(writers, targets, meta, acrossSize, totalsAt);
      return totalsCells(of, columns, raw, writers.settings);
    },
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
  readonly acrossSize: number;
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
    ...firstAcrossBlock(preparation.acrossSize),
  };
  let answer: Awaited<ReturnType<NonNullable<GridSource["pivot"]>>>;
  try {
    answer = await source.pivot!(request, controller.signal);
  } catch (error) {
    throw sourceFailure(error, at, "pivot's");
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
  let page: PivotPage;
  try {
    page = checkPivotWindow(answer, request, schema);
  } catch (error) {
    release();
    throw error;
  }
  const { meta } = page;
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
            acrossSize: preparation.acrossSize,
            meta,
            first: page,
            columnTotals: [],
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
