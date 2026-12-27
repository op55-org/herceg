// A remote pivot in the page (`herceg/grid/remote`): the DOM grid of
// grid.ts over a remote pivot model, loading its rows as a remote grid
// does (grid-remote.ts). Its generated columns' headings (each key across
// over its aggregates' columns, with several aggregates) are drawn as any
// columns' headings. A row's cells load by blocks of keys across, so cells
// still loading, or that failed, are marked in a row whose others show.
// While the source leaves keys across out, the notice
// under the rows says so, and the grid announces it.

import type { Schema } from "../data/table.ts";
import type { RemotePivotModel } from "../grid/remote-pivot.ts";
import {
  CELL_KEYS,
  Grid,
  type GridEvents,
  type GridOptions,
  type GridUpdate,
  HEADER_KEYS,
} from "./grid.ts";
import { setAttribute } from "./grid-place.ts";
import { LoadingRows } from "./grid-remote.ts";

/** @experimental */
export interface RemotePivotGridOptions<S extends Schema = Schema>
  extends Omit<GridOptions<Schema, RemotePivotModel<S>>, "model" | "cells"> {
  /** What the grid shows, made with `createRemotePivotModel`; the application owns it. */
  model: RemotePivotModel<S>;
}

/**
 * A remote pivot's grid (`createRemotePivotGrid`): a `Grid` whose model
 * is a remote pivot model.
 * @experimental
 */
export type RemotePivotGrid<S extends Schema = Schema> = Omit<
  Grid<Schema, RemotePivotModel<S>>,
  "update" | "on"
> & {
  /** Changes options; one given as undefined goes back to its default. Pivot grids take no `cells`. */
  update(options: Omit<GridUpdate<S>, "cells">): void;
  /**
   * Listens to `type`; returns what stops it (see `Grid.on`). Selecting a
   * row selects its records, as a condition `select` reports.
   */
  on<K extends keyof GridEvents<RemotePivotModel<S>>>(
    type: K,
    listener: (event: GridEvents<RemotePivotModel<S>>[K]) => void,
  ): () => void;
};

const INSTRUCTIONS = `Rows and their cells load as they come into view; each row stands for the records of its keys. ${CELL_KEYS} Space selects a row's records, Control A selects every record matching the query, and Escape clears the selection. ${HEADER_KEYS}.`;

const CELL_CSS = `
.herceg-grid [aria-colindex][data-state]{color:var(--hg-muted)}
.herceg-grid [aria-colindex]:is([data-state=failed],[data-state=refused]){font-style:italic}`;

/** What loading adds to a pivot's grid: rows as in any remote grid, and marks on cells not read yet, whose row may be. */
class LoadingCells extends LoadingRows {
  override readonly css = LoadingRows.css + CELL_CSS;

  cell(
    element: HTMLElement,
    row: number,
    column: number,
    read = (this.model as RemotePivotModel).cellAt(row, column),
  ): string {
    const { state } = read;
    setAttribute(element, "data-state", /loading|failed|refused/.test(state) ? state : "");
    setAttribute(element, "aria-busy", state === "loading" ? "true" : undefined);
    setAttribute(element, "aria-label", read.name);
    return read.text;
  }
}

/**
 * A remote pivot's grid in `container`, which should have a height; see `Grid`.
 * @experimental
 */
export function createRemotePivotGrid<S extends Schema>(
  container: HTMLElement,
  options: RemotePivotGridOptions<S>,
): RemotePivotGrid<S> {
  const model = options.model as unknown as RemotePivotModel;
  const grid = new Grid(
    container,
    options as unknown as GridOptions<Schema, RemotePivotModel>,
    new LoadingCells(container.ownerDocument, model, {
      kind: "remote pivot",
      maker: "createRemotePivotGrid",
      instructions: () => INSTRUCTIONS,
      refuseCells:
        "remote pivot grids take no custom renderers (their rows are combinations of keys, not records)",
      someFailed: (words, reason) =>
        words.someCellsFailed?.(reason) ?? `Some cells could not load: ${reason}`,
      note: () => model.notice,
    }),
  );
  return grid as unknown as RemotePivotGrid<S>;
}
