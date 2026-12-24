// A remote pivot in the page (`herceg/grid/remote`): the DOM grid of
// grid.ts over a remote pivot model, loading its rows as a remote grid
// does (grid-remote.ts). Its generated columns' headings (each key across
// over its aggregates' columns, with several aggregates) are drawn as any
// columns' headings. While the source leaves keys across out, the notice
// under the rows says so, and the grid announces it.

import type { Schema } from "../data/table.ts";
import type { RemotePivotModel } from "../grid/remote-pivot.ts";
import { Grid, type GridEvents, type GridOptions, type GridUpdate } from "./grid.ts";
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

const INSTRUCTIONS =
  "Rows load as they come into view; each stands for the records of its keys. Arrow keys, Page Up, Page Down, Home, and End move between cells. Space selects a row's records, Control A selects every record matching the query, and Escape clears the selection. Enter on a column header sorts by it; Shift and Enter adds it to the sort. On a column header, Shift with Left or Right Arrow moves the column, Alt with Left or Right Arrow resizes it, and Alt and Down Arrow opens its menu.";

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
    new LoadingRows(container.ownerDocument, model, {
      kind: "remote pivot",
      maker: "createRemotePivotGrid",
      instructions: () => INSTRUCTIONS,
      refuseCells:
        "remote pivot grids take no custom renderers (their rows are combinations of keys, not records)",
      note: () => model.notice,
    }),
  );
  return grid as unknown as RemotePivotGrid<S>;
}
