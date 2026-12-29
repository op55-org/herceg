// Herceg's grid (`herceg/grid`) over a row view of a table built from the
// fixture's typed columns without copying them. Sorting and filtering go
// through the view (`setQuery`); appends, evictions, and updates go through
// the table (`append`, `dropFirst`, `set`), and the view and grid follow it.
// Columns are written through field displays (`herceg/fields`) on every
// column, which give the shared Intl formats and the missing text the other
// grids write (a grid without them writes missing values as ""), with start
// alignment (Herceg aligns numbers to the end by default) and the default
// 10 rows of overscan.
// Scrolling sets the grid's scroll offset as a user's scroll would; when the
// scroller is already at the offset, it tells the model (`scrollTo`), which
// matters after Herceg kept the rows in view in place across a change.
// With looks, columns and rows take `encode` (thresholds and the label's
// colors through field displays, a gradient through a scale of the grid's,
// a rank test, a row condition); the grid finds the gradient's domain and
// the rank as rows stream, and picks black or white text over fills.
// With cells, columns take cell kinds (`barCell`, `chipCell`, `symbolCell`)
// and n1's display a link; the grid finds n4's bar's domain from the rows.
// With framework cells (herceg-react, herceg-vue, herceg-svelte), columns
// draw only text here, and the component's `cells` draw the content.
// With pinned columns, the first three take `pin: "left"`.
// With the summary, columns take headings, and the model the view's totals
// (`rowTotals`), which follow appends and drops as the table streams. With
// groups, the model takes the view's (`groupRows`), and the summed column
// names the sum as its `aggregate`.

import {
  col,
  count,
  encodedCategory,
  groupRows,
  max,
  mean,
  min,
  rowTotals,
  rowView,
  type Schema,
  sum,
  Table,
  time,
} from "herceg";
import { compileFields } from "herceg/fields";
import {
  barCell,
  chipCell,
  createGrid,
  createGridModel,
  type GridColumn,
  type GridFieldColumn,
  type GridModel,
  symbolCell,
} from "herceg/grid";
import {
  type Adapter,
  COLUMN_WIDTH,
  type GridHandle,
  HEADER_HEIGHT,
  type MountOptions,
  PINNED_COLUMNS,
  ROW_HEIGHT,
  readDomVisible,
  scrollport,
} from "../adapter.ts";
import {
  CELL_FIELDS,
  type CellContent,
  CHIP_FILLS,
  domContent,
  LINK_URL,
  N0_DOMAIN,
  N3_OVER,
  type Shape,
} from "../cells.ts";
import { FORMAT, type GridTable } from "../fixture.ts";
import { GROUP_BY, GROUP_SUM } from "../groups.ts";
import {
  C0_COLORS,
  type CellLook,
  N0_STEPS,
  N1_STEPS,
  N2_RANGE,
  N3_FILL,
  N3_TOP,
  N4_OVER,
  ROW_FILL,
} from "../looks.ts";
import { headingsOf, TOTALS } from "../summary.ts";

export const THEME = { extends: "light", font: "Arial, sans-serif", fontSize: 13 } as const;

const RULES = [
  { missing: FORMAT.missing },
  { match: { kind: "number" }, format: FORMAT.number },
  { match: { kind: "time" }, format: FORMAT.time },
] as const;

/** Every column's display: the shared formats by kind, and the shared missing text. */
const FIELDS = compileFields(RULES);

/** The same, and the cells' display settings: c0's chip colors, and n1's link. */
const CELL_DISPLAYS = compileFields([
  ...RULES,
  {
    match: "c0",
    mappings: Object.entries(CHIP_FILLS).map(([value, color]) => ({ value, color })),
  },
  ...((CELL_FIELDS as readonly string[]).includes("n1")
    ? [{ match: "n1", link: { url: [LINK_URL, { value: true }] } } as const]
    : []),
]);

/** Each cell-bearing column's kind and channels (cells.ts). */
const CELLS: Record<string, Pick<GridFieldColumn<Schema>, "cell" | "encode">> = {
  c0: { cell: chipCell(), encode: { color: { field: "c0" } } },
  n0: { cell: barCell({ domain: [...N0_DOMAIN] }) },
  n3: {
    cell: symbolCell(),
    encode: {
      symbol: [
        // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
        { condition: { when: col("n3").gt(N3_OVER), then: "triangle" } },
        { value: "circle" },
      ],
    },
  },
  n4: { cell: barCell() },
};

/** A drawn symbol's shape, from its path: a circle is drawn with arcs, a triangle with three corners. */
const shapeOf = (d: string): Shape | undefined =>
  d.includes("a") ? "circle" : d.split("L").length === 3 ? "triangle" : undefined;

/** What a cell draws beyond its text, read from the DOM the grid wrote. */
function contentOf(cell: Element): CellContent | undefined {
  const bar = cell.querySelector<HTMLElement>(".hg-bar");
  if (bar)
    return bar.hidden
      ? undefined
      : {
          kind: "bar",
          start: Number(bar.style.getPropertyValue("--hg-bar-start")),
          end: Number(bar.style.getPropertyValue("--hg-bar-end")),
        };
  const chip = cell.querySelector<HTMLElement>(".hg-chip");
  if (chip)
    return chip.hasAttribute("data-none")
      ? undefined
      : { kind: "chip", fill: chip.style.getPropertyValue("--hg-chip") || undefined };
  const link = cell.querySelector("a[href]");
  if (link) return { kind: "link", href: link.getAttribute("href")! };
  const symbol = cell.querySelector<SVGElement>("svg.hg-symbol");
  if (symbol && symbol.style.visibility !== "hidden") {
    const shape = shapeOf(symbol.querySelector("path")!.getAttribute("d") ?? "");
    return shape && { kind: "symbol", shape };
  }
  return undefined;
}

const steps = (thresholds: { steps: readonly (readonly [number, string])[] }) =>
  thresholds.steps.map(([value, color]) => ({ value, color }));

/** The same, and the looks' display colors: thresholds of n0 and n1, and c0's labels. */
const LOOK_FIELDS = compileFields([
  ...RULES,
  { match: "n0", thresholds: { base: N0_STEPS.base, steps: steps(N0_STEPS) } },
  { match: "n1", thresholds: { steps: steps(N1_STEPS) } },
  {
    match: "c0",
    mappings: Object.entries(C0_COLORS).map(([value, color]) => ({ value, color })),
  },
]);

/** Each look-bearing column's channels (looks.ts). */
const ENCODE: Record<string, GridColumn<Schema>["encode"]> = {
  n0: { fill: { field: "n0" } },
  n1: { fill: { field: "n1" } },
  n2: { fill: { field: "n2", scale: "gradient" } },
  // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
  n3: { fill: { condition: { when: { top: N3_TOP, field: "n3" }, then: N3_FILL } } },
  c0: { color: { field: "c0" } },
};

/** A cell's look as drawn: its fill as given, and its text's color as the page computed it. */
function lookOf(cell: Element): CellLook | undefined {
  if (!cell.hasAttribute("data-look")) return undefined;
  const fill = (cell as HTMLElement).style.getPropertyValue("--hg-look-fill");
  return { fill: fill || undefined, color: getComputedStyle(cell).color };
}

/** The summary's totals as the view's ops: the count as "rows", the others by their field. */
const TOTAL_OPS = Object.fromEntries(
  Object.entries(TOTALS).map(([field, op]) => [
    op === "count" ? "rows" : field,
    op === "count"
      ? count()
      : op === "sum"
        ? sum(field)
        : op === "mean"
          ? mean(field)
          : op === "min"
            ? min(field)
            : max(field),
  ]),
);

/** A Herceg table over the fixture's arrays: numbers and times adopted, categories by code. */
export function hercegTable(fixture: GridTable): Table<Schema> {
  const columns = Object.fromEntries(
    fixture.fields.map((field, f) => {
      const values = fixture.columns[f]!;
      if (field.kind === "category")
        return [field.name, encodedCategory(values as Int32Array, fixture.dictionaries[f]!)];
      return [field.name, field.kind === "time" ? time(values) : values];
    }),
  );
  return new Table<Schema>(columns);
}

/** A batch as `Table.append` takes it: typed arrays, and category labels. */
function batchOf(batch: GridTable): Record<string, Float64Array | (string | null)[]> {
  return Object.fromEntries(
    batch.fields.map((field, f) => {
      const values = batch.columns[f]!;
      if (field.kind !== "category") return [field.name, values as Float64Array];
      const dictionary = batch.dictionaries[f]!;
      return [field.name, Array.from(values, (code) => (code < 0 ? null : dictionary[code]!))];
    }),
  );
}

/**
 * A handle over a Herceg table, view, and model, for a grid that `attach`
 * puts in `container` (directly, or through @herceg/react, @herceg/vue, or
 * @herceg/svelte).
 */
export function hercegHandle(
  container: HTMLElement,
  fixture: GridTable,
  source: Table<Schema>,
  attach: (model: GridModel<Schema>) => { destroy(): void },
  options: MountOptions = {},
): GridHandle {
  const view = rowView(source);
  const looks = options.looks === true;
  // Framework cells draw the cells scenarios' content in place of cell kinds and the link.
  const framework = options.cells === "framework";
  const cells = options.cells === true;
  const summary = options.summary === true;
  const columns: GridColumn<Schema>[] = fixture.fields.map((field, f) => ({
    field: field.name,
    width: COLUMN_WIDTH,
    align: "start",
    ...(options.pinned && f < PINNED_COLUMNS && { pin: "left" }),
    ...(looks && ENCODE[field.name] && { encode: ENCODE[field.name] }),
    ...(cells && (CELL_FIELDS as readonly string[]).includes(field.name) && CELLS[field.name]),
    ...(options.groups && field.name === GROUP_SUM && { aggregate: "sum" }),
    ...(summary && {
      heading: headingsOf(f),
      ...(TOTALS[field.name] && {
        aggregate: TOTALS[field.name] === "count" ? "rows" : field.name,
      }),
    }),
  }));
  const totals = summary ? rowTotals(view, { ops: TOTAL_OPS }) : null;
  const groups = options.groups
    ? groupRows(view, { by: [GROUP_BY], ops: { sum: sum(GROUP_SUM) } })
    : undefined;
  const model = createGridModel({
    data: view,
    totals,
    ...(groups && { groups }),
    columns,
    rowHeight: ROW_HEIGHT,
    locale: FORMAT.locale,
    timeZone: FORMAT.timeZone,
    fields: looks ? LOOK_FIELDS : cells ? CELL_DISPLAYS : FIELDS,
    ...(looks && {
      scales: { gradient: { type: "linear", range: [...N2_RANGE] } },
      // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
      encode: { fill: { condition: { when: col("n4").gt(N4_OVER), then: ROW_FILL } } },
    }),
  });
  const grid = attach(model);
  const scroller = () => container.querySelector<HTMLElement>(".hg-scroller")!;
  /** The totals row while the grid shows it. */
  const footer = () => container.querySelector<HTMLElement>(".hg-footer:not([hidden])");
  /** Header rows: the columns' own and the headings'. */
  const headerRows = () => container.querySelectorAll(".hg-header > [role=row]").length;
  /** Rows the grid last drew a row count for (its aria-rowcount counts header rows and the totals row too). */
  const drawnRows = (element: Element) =>
    Number(element.getAttribute("aria-rowcount")) - headerRows() - (footer() ? 1 : 0);
  /**
   * Content pixels per scroller pixel: above 1 when rows are taller than the
   * browser allows. Read from the DOM, so reading it does no work in the grid.
   */
  const ratio = () => {
    const element = scroller();
    const range = element.scrollHeight - element.clientHeight;
    const around = HEADER_HEIGHT * headerRows() + (footer() ? ROW_HEIGHT : 0);
    const content = drawnRows(element) * ROW_HEIGHT - (element.clientHeight - around);
    return range > 0 ? Math.max(1, content / range) : 1;
  };

  return {
    visible() {
      const element = container.querySelector(".hg-scroller");
      const header = container.querySelector(".hg-header");
      const body = container.querySelector(".hg-body");
      if (!element || !header || !body) return undefined;
      const rows = body.querySelectorAll("[role=row]");
      const levels = headerRows();
      const index = (row: Element) => Number(row.getAttribute("aria-rowindex")) - 1 - levels;
      // Rows sit at their logical offset less a shift when scrolling is scaled.
      const first = rows[0];
      const shift = first
        ? index(first) * ROW_HEIGHT -
          (first.getBoundingClientRect().top - body.getBoundingClientRect().top)
        : 0;
      const view = scrollport(element);
      view.top = header.getBoundingClientRect().bottom;
      const totalsRow = footer();
      if (totalsRow) view.bottom = totalsRow.getBoundingClientRect().top;
      const shown = readDomVisible({
        count: drawnRows(element),
        view,
        top: element.scrollTop + shift,
        left: element.scrollLeft,
        rows,
        // Rows carry no identity in the DOM; they are checked by their cells' text.
        rowId: () => undefined,
        cells: (row) => row.querySelectorAll("[role=gridcell]"),
        cellField: (cell) => Number(cell.getAttribute("aria-colindex")) - 1,
        selected: (row) => row.getAttribute("aria-selected") === "true",
        ...(looks && { look: lookOf }),
        ...(cells && { content: contentOf }),
        ...(framework && { content: domContent }),
        ...(options.pinned && { pinned: PINNED_COLUMNS }),
      });
      if (totalsRow) {
        const texts = new Map<number, string>();
        for (const cell of totalsRow.querySelectorAll("[role=gridcell]"))
          texts.set(Number(cell.getAttribute("aria-colindex")) - 1, cell.textContent ?? "");
        shown.totals = shown.columns.map((field) => texts.get(field) ?? "");
      }
      return { ...shown, scrollStep: ratio() };
    },
    rowCount: () => model.rowCount,
    order() {
      const { indices, length, rowOffset } = view.read();
      return Uint32Array.from({ length }, (_, i) => rowOffset + (indices ? indices[i]! : i));
    },
    scrollTo(top, left) {
      const element = scroller();
      const physical = top / ratio();
      if (
        Math.abs(element.scrollTop - physical) < 0.5 &&
        Math.abs(element.scrollLeft - left) < 0.5
      ) {
        // No scroll event will come; the model may still be elsewhere.
        model.scrollTo({ top, left });
        return;
      }
      element.scrollTop = physical;
      element.scrollLeft = left;
    },
    scrollOffset() {
      const element = scroller();
      return { top: element.scrollTop * ratio(), left: element.scrollLeft };
    },
    sort(keys) {
      view.setQuery({
        ...view.query,
        sort: keys.map((key) => ({
          field: key.field,
          order: key.descending ? "descending" : "ascending",
        })),
      });
    },
    filter(filter) {
      const field = filter && col(filter.field);
      const expression = !filter
        ? undefined
        : filter.kind === "range"
          ? field!.ge(filter.min).and(field!.le(filter.max))
          : field!.isIn(...filter.labels);
      view.setQuery({ ...view.query, filter: expression });
    },
    append(batch, evict) {
      if (evict > 0) source.dropFirst(evict);
      source.append(batchOf(batch));
    },
    update(field, ids, values, once) {
      const name = fixture.fields[field]!.name;
      const offset = source.rowOffset;
      const write = () => {
        for (let i = 0; i < ids.length; i++) source.set(name, ids[i]! - offset, values[i]!);
      };
      if (once) source.transaction(write);
      else write();
    },
    selectRange(start, end) {
      model.select(start, "only");
      if (end - 1 > start) model.select(end - 1, "range");
    },
    clearSelection: () => {
      model.clearSelection();
    },
    selectedIds() {
      const selection = model.selectionStore.get(model.channel);
      if (selection?.kind !== "rows") return [];
      const offset = source.rowOffset;
      return Array.from(selection.rows.positions(), (position) => offset + position);
    },
    destroy() {
      grid.destroy();
      model.dispose();
      totals?.dispose();
      groups?.dispose();
      view.dispose();
    },
  };
}

export const adapter: Adapter = {
  id: "herceg",
  renderer: "DOM rows and cells written through field displays (10 rows and 2 columns of overscan)",
  processing: { sort: "native (row view)", filter: "native (row view, expression)" },
  unsupported: {
    "framework-cells":
      "no framework: herceg-react, herceg-vue, and herceg-svelte draw framework cells; here custom cells are DOM renderers",
  },
  prepare: hercegTable,
  mount: (container, fixture, input, options) =>
    hercegHandle(
      container,
      fixture,
      input as Table<Schema>,
      (model) =>
        createGrid(container, {
          model,
          ariaLabel: "Benchmark grid",
          headerHeight: HEADER_HEIGHT,
          theme: THEME,
        }),
      options,
    ),
};
