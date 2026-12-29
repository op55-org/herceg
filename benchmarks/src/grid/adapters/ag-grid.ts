// AG Grid Community, vanilla JavaScript, client-side row model. Configured
// as its documentation recommends for large and changing data: row objects
// with stable ids (`getRowId`), transactions for appends, evictions, and
// updates (applied synchronously; the async path batches for 50 ms), delta
// sorting for transactions under a sort, `rowBuffer` 10, row and column
// virtualization on, animations off, and only the Community modules the
// scenarios use. Sorting is native with a comparator that keeps missing
// values last in both directions (AG Grid's default puts them first when
// ascending). The number range filter is the native number filter; category
// membership uses the external filter, since Community has no set filter.
// With looks, every column takes a `cellStyle` (background and text color,
// set explicitly empty where a cell has none, as AG Grid keeps styles a
// cell no longer returns), the domain is adapter code (looks.ts), and cells
// are refreshed (`refreshCells({ force: true })`) when it moves. With cells,
// the cell-bearing columns take a `cellRenderer` component (AG Grid's
// documented vanilla form: `init`, `getGui`, and `refresh`, which updates
// the element in place rather than letting the grid build another) drawing
// cells.ts' bars, chips, links, and symbols; n4's bar's domain is adapter
// code, found from the rows at mount. With the summary, columns sit in
// column groups (two levels of group headers), and the totals row is a
// pinned bottom row (`pinnedBottomRowData`) whose values adapter code keeps
// (summary.ts' `TotalsTracker`: Community has no aggregation) and sets
// again after each transaction. With pinned columns, the first three are
// `pinned: "left"`.

import {
  CellStyleModule,
  ClientSideRowModelApiModule,
  ClientSideRowModelModule,
  type ColDef,
  type ColGroupDef,
  ColumnApiModule,
  createGrid,
  ExternalFilterModule,
  type GridApi,
  type ICellRendererComp,
  type ICellRendererParams,
  type IRowNode,
  ModuleRegistry,
  NumberFilterModule,
  PinnedRowModule,
  RowApiModule,
  RowSelectionModule,
  themeQuartz,
} from "ag-grid-community";
import {
  type Adapter,
  COLUMN_WIDTH,
  type GridHandle,
  HEADER_HEIGHT,
  type MountOptions,
  OVERSCAN_ROWS,
  PINNED_COLUMNS,
  ROW_HEIGHT,
  type RowFilter,
  type RowObject,
  readDomVisible,
  rowObjects,
  scrollport,
} from "../adapter.ts";
import { CELL_FIELDS, DOM_CELL_CSS, domContent, extentOf, fillDomCell } from "../cells.ts";
import { formatValue, type GridTable } from "../fixture.ts";
import { type CellLook, cellLook, LookTracker } from "../looks.ts";
import { headingsOf, LABEL_FIELD, TotalsTracker, totalText } from "../summary.ts";

ModuleRegistry.registerModules([
  CellStyleModule,
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  ColumnApiModule,
  RowApiModule,
  NumberFilterModule,
  ExternalFilterModule,
  PinnedRowModule,
  RowSelectionModule,
]);

const theme = themeQuartz.withParams({
  fontFamily: "Arial, sans-serif",
  fontSize: 13,
  headerFontSize: 13,
  rowHeight: ROW_HEIGHT,
  headerHeight: HEADER_HEIGHT,
  cellHorizontalPadding: 8,
  wrapperBorder: false,
  wrapperBorderRadius: 0,
});

type Value = number | string | undefined;

/** Ascending order with missing values last; AG Grid negates the result for descending sorts. */
function missingLast(
  a: Value,
  b: Value,
  _nodeA: unknown,
  _nodeB: unknown,
  descending: boolean,
): number {
  const am = a === undefined;
  const bm = b === undefined;
  if (am || bm) {
    if (am === bm) return 0;
    // Negated afterwards when descending, so missing values still land last.
    return (am ? 1 : -1) * (descending ? -1 : 1);
  }
  return a! < b! ? -1 : a! > b! ? 1 : 0;
}

/** A row object's value of a looks field: NaN for missing numbers. */
function rowValue(row: RowObject, field: string): number | string | undefined {
  const value = row[field];
  return value === undefined && field !== "c0" ? Number.NaN : value;
}

/** A styled cell's look, from its inline style. */
function styledLook(cell: Element): CellLook | undefined {
  const { backgroundColor, color } = (cell as HTMLElement).style;
  if (!backgroundColor && !color) return undefined;
  return { fill: backgroundColor || undefined, color: color || undefined };
}

/** The parameters a cells column's renderer is given: the column's field and n4's bar's domain. */
type CellParams = ICellRendererParams<RowObject> & {
  field: string;
  extent: readonly [number, number];
};

/** A cell of the cells scenario (cells.ts), drawn into one element it keeps across rows. */
class CellRenderer implements ICellRendererComp<RowObject> {
  #element!: HTMLElement;

  init(params: CellParams): void {
    this.#element = document.createElement("div");
    this.refresh(params);
  }

  getGui(): HTMLElement {
    return this.#element;
  }

  refresh(params: CellParams): boolean {
    fillDomCell(
      this.#element,
      params.field,
      params.valueFormatted ?? "",
      params.value as number | string | undefined,
      params.extent,
    );
    return true;
  }
}

function mount(
  container: HTMLElement,
  table: GridTable,
  input: unknown,
  options: MountOptions = {},
): GridHandle {
  const fields = table.fields;
  const tracker = options.looks ? new LookTracker(table) : undefined;
  const cells = options.cells === true;
  if (cells && !document.getElementById("bc-cells-style")) {
    const style = document.createElement("style");
    style.id = "bc-cells-style";
    style.textContent = DOM_CELL_CSS;
    document.head.append(style);
  }
  // Adapter code: the rows' extent, which n4's bars are drawn within.
  const extent = cells ? extentOf(table, "n4") : undefined;
  let membership: { field: string; labels: Set<string> } | null = null;
  const columnDefs: ColDef<RowObject>[] = fields.map((field, f) => ({
    field: field.name,
    headerName: field.name,
    width: COLUMN_WIDTH,
    resizable: false,
    suppressMovable: true,
    ...(options.pinned && f < PINNED_COLUMNS && { pinned: "left" as const }),
    sortable: true,
    comparator: missingLast,
    valueFormatter: (params) =>
      params.node?.rowPinned
        ? totalText(field.name, params.value as number | undefined)
        : formatValue(field.kind, params.value as Value),
    filter: field.kind === "number" ? "agNumberColumnFilter" : false,
    filterParams: { inRangeInclusive: true },
    ...(tracker && {
      cellStyle: (params: { data: RowObject | undefined }) => {
        const row = params.data!;
        const look = cellLook(field.name, (name) => rowValue(row, name), tracker.domain);
        return { backgroundColor: look?.fill ?? "", color: look?.color ?? "" };
      },
    }),
    ...(extent &&
      (CELL_FIELDS as readonly string[]).includes(field.name) && {
        cellRenderer: CellRenderer,
        cellRendererParams: { field: field.name, extent },
      }),
  }));
  const totals = options.summary ? new TotalsTracker(table) : undefined;
  /** The totals row as a row object: each totalled field's total, and the label. */
  const totalsRow = () => [{ id: -1, [LABEL_FIELD]: "Total", ...totals!.values } as RowObject];
  const api: GridApi<RowObject> = createGrid(container, {
    theme,
    columnDefs: totals ? grouped(columnDefs) : columnDefs,
    ...(totals && { groupHeaderHeight: HEADER_HEIGHT, pinnedBottomRowData: totalsRow() }),
    rowData: input as RowObject[],
    getRowId: (params) => String(params.data.id),
    rowHeight: ROW_HEIGHT,
    headerHeight: HEADER_HEIGHT,
    rowBuffer: OVERSCAN_ROWS,
    animateRows: false,
    suppressColumnMoveAnimation: true,
    deltaSort: true,
    rowSelection: {
      mode: "multiRow",
      checkboxes: false,
      headerCheckbox: false,
      enableClickSelection: false,
    },
    isExternalFilterPresent: () => membership !== null,
    doesExternalFilterPass: (node) =>
      membership!.labels.has(node.data![membership!.field] as string),
  });
  /** Identity of the oldest row, for evictions. */
  let oldest = table.firstId;

  return {
    visible() {
      // One element scrolls both ways; the header (and pinned rows) stick at its top.
      const viewport = container.querySelector(".ag-grid-viewport");
      const header = container.querySelector(".ag-grid-pinned-top-rows");
      const rows = container.querySelector(".ag-grid-scrolling-rows");
      // The grid builds its DOM after createGrid returns.
      if (!viewport || !header || !rows) return undefined;
      const view = scrollport(viewport);
      view.top = header.getBoundingClientRect().bottom;
      const bottom = totals && container.querySelector(".ag-grid-pinned-bottom-rows");
      if (bottom) view.bottom = bottom.getBoundingClientRect().top;
      const shown = readDomVisible({
        count: Math.round(rows.getBoundingClientRect().height / ROW_HEIGHT),
        view,
        top: viewport.scrollTop,
        left: viewport.scrollLeft,
        rows: container.querySelectorAll(".ag-grid-scrolling-container .ag-row"),
        rowId: (row) => Number(row.getAttribute("row-id")),
        cells: (row) => row.querySelectorAll(".ag-cell"),
        cellField: (cell) =>
          fields.findIndex((field) => field.name === cell.getAttribute("col-id")),
        selected: (row) => row.classList.contains("ag-row-selected"),
        ...(tracker && { look: styledLook }),
        ...(cells && { content: domContent }),
        ...(options.pinned && { pinned: PINNED_COLUMNS }),
      });
      if (bottom) {
        const texts = new Map<string, string>();
        for (const cell of bottom.querySelectorAll(".ag-cell"))
          texts.set(cell.getAttribute("col-id")!, cell.textContent ?? "");
        shown.totals = shown.columns.map((field) => texts.get(fields[field]!.name) ?? "");
      }
      return shown;
    },
    rowCount: () => api.getDisplayedRowCount(),
    order() {
      const ids: number[] = [];
      api.forEachNodeAfterFilterAndSort((node) => ids.push(node.data!.id));
      return ids;
    },
    scrollTo(top, left) {
      const viewport = container.querySelector(".ag-grid-viewport")!;
      viewport.scrollTop = top;
      viewport.scrollLeft = left;
    },
    scrollOffset() {
      const viewport = container.querySelector(".ag-grid-viewport")!;
      return { top: viewport.scrollTop, left: viewport.scrollLeft };
    },
    sort(keys) {
      api.applyColumnState({
        state: keys.map((key, i) => ({
          colId: key.field,
          sort: key.descending ? "desc" : "asc",
          sortIndex: i,
        })),
        defaultState: { sort: null },
      });
    },
    filter(filter: RowFilter | null) {
      // setFilterModel filters by itself; the external filter needs onFilterChanged.
      if (filter?.kind === "range") {
        membership = null;
        api.setFilterModel({
          [filter.field]: {
            filterType: "number",
            type: "inRange",
            filter: filter.min,
            filterTo: filter.max,
          },
        });
        return;
      }
      membership = filter ? { field: filter.field, labels: new Set(filter.labels) } : null;
      if (Object.keys(api.getFilterModel()).length > 0) api.setFilterModel(null);
      else api.onFilterChanged();
    },
    append(batch, evict) {
      const remove = Array.from({ length: evict }, (_, i) => ({ id: oldest + i }) as RowObject);
      oldest += evict;
      const revision = tracker?.revision;
      tracker?.append(batch, evict);
      api.applyTransaction({ add: rowObjects(batch), remove });
      // Cells already drawn keep their style until refreshed.
      if (tracker && tracker.revision !== revision) api.refreshCells({ force: true });
      if (totals) {
        totals.append(batch, evict);
        api.setGridOption("pinnedBottomRowData", totalsRow());
      }
    },
    update(field, ids, values) {
      const name = fields[field]!.name;
      const rows: RowObject[] = [];
      for (let i = 0; i < ids.length; i++) {
        const node = api.getRowNode(String(ids[i]))!;
        rows.push({ ...node.data!, [name]: values[i] });
      }
      api.applyTransaction({ update: rows });
    },
    selectRange(start, end) {
      const nodes: IRowNode<RowObject>[] = [];
      for (let i = start; i < end; i++) nodes.push(api.getDisplayedRowAtIndex(i)!);
      api.deselectAll();
      api.setNodesSelected({ nodes, newValue: true });
    },
    clearSelection: () => api.deselectAll(),
    selectedIds: () => api.getSelectedNodes().map((node) => node.data!.id),
    destroy: () => api.destroy(),
  };
}

/** Columns in two levels of column groups, as the summary's headings place them. */
function grouped(columns: ColDef<RowObject>[]): ColGroupDef<RowObject>[] {
  const parts: ColGroupDef<RowObject>[] = [];
  columns.forEach((column, f) => {
    const [part, half] = headingsOf(f);
    let top = parts.at(-1);
    if (top?.headerName !== part) {
      top = { headerName: part, groupId: part, children: [] };
      parts.push(top);
    }
    let below = top.children.at(-1) as ColGroupDef<RowObject> | undefined;
    if (below?.headerName !== half) {
      below = { headerName: half, groupId: half, children: [] };
      top.children.push(below);
    }
    below.children.push(column);
  });
  return parts;
}

export const adapter: Adapter = {
  id: "ag-grid",
  renderer:
    "DOM rows and cells (rowBuffer 10, column virtualization), Quartz theme; cells scenarios: cellRenderer components",
  processing: {
    sort: "native (comparator keeping missing values last, delta sort)",
    filter: "native number filter; external filter for category membership",
  },
  unsupported: {
    group: "row grouping and its aggregation are AG Grid Enterprise's",
    "framework-cells": "AG Grid's React cell renderers need ag-grid-react, which is not installed",
  },
  prepare: rowObjects,
  mount,
};
