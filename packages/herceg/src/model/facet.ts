// Small multiples: a chart drawn once per value of a category field, or per
// pair of values of two, each panel showing the rows with its values. A
// chart's `facet` option holds a
// Facet; charts without one never load this module. Panels split series
// without copying data: a panel's series is the same columns read through a
// list of the rows in that panel.

import type { NumericArray } from "../data/column.ts";
import type { Table } from "../data/table.ts";
import type { AxisOptions } from "../guides/options.ts";
import { aligned } from "../layout/place.ts";
import { lineCount, type MeasureText } from "../layout/text.ts";
import type { CustomSpec } from "../marks/custom.ts";
import type { LayoutMark } from "../marks/layout-mark.ts";
import {
  type BandContext,
  type ChartBands,
  type ChartMark,
  keepsMissing,
  type Mark,
} from "../marks/mark.ts";
import type { MarkRows } from "../marks/rows.ts";
import type { Series } from "../marks/series.ts";
import type { HeaderGuide, Rect } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { FacetLayoutSpec, FacetSpec, ScaleScope } from "../spec/spec.ts";
import type { TextPaint } from "../style/style.ts";
import type { MarkSeries } from "./inspect.ts";
import type { Tally } from "./omissions.ts";
import {
  type AnnotatedPanel,
  across,
  annotations,
  checkFit,
  checkLayouts,
  type DescribeAnnotation,
  groups,
  groupsOf,
  type HeaderPlace,
  headerGuides,
  instanceIn,
  type LayoutConfig,
  type PanelAxis,
  PanelBands,
  type PanelChart,
  type PanelGrid,
  type PanelLayout,
  type PanelPlacement,
  type PanelRoom,
  type PanelSplit,
  type ScaleGroups,
  typedGroups,
  yAxesOf,
} from "./panel-layout.ts";
import { listedCategories, type ScaledConfig, type Scopes, scopesOf } from "./scales.ts";
import { STATE_SCOPES } from "./state-scopes.ts";
import { HEADER_GAP, uniformPlacement } from "./uniform-grid.ts";

export interface FacetOptions extends FacetLayoutSpec {
  /** Panels per row; by default about as many columns as rows. */
  columns?: number;
}

/** Panels in a grid: a row per value of `row` and a column per value of `column`. */
export interface FacetGrid {
  row?: string;
  column?: string;
}

/**
 * Small multiples by the values of category fields, for a chart's `facet`
 * option: one field's values wrapped into rows of panels, or a grid with a
 * row per value of one field and a column per value of another. Marks over
 * a table split its rows by the fields unless they have `facet: "repeat"`;
 * marks without a table repeat in every panel.
 *
 * ```ts
 * createChart(element, { marks: [line(sales, { x: "week", y: "units" })], facet: facet("region") });
 * createChart(element, { marks, facet: facet({ row: "region", column: "product" }) });
 * createChart(element, { marks, facet: facet("site", { columns: 1, header: false, gap: 1 }) });
 * ```
 */
export function facet(field: string, options?: FacetOptions): Facet;
export function facet(grid: FacetGrid, options?: FacetLayoutSpec): Facet;
export function facet(by: string | FacetGrid, options: FacetOptions = {}): Facet {
  return new Facet(typeof by === "string" ? { field: by, ...options } : { ...by, ...options });
}

/**
 * Marks that read their table's rows without series (annotations): panels
 * hand them the rows they draw (`MarkSeries.rows`).
 */
const ROWS = new Set(["rule", "region", "text"]);

export class Facet implements PanelLayout {
  /** Facets' own axes come and go with their values. */
  readonly stateScopes = STATE_SCOPES;
  /** The field whose values wrap into rows of `columns` panels. */
  readonly field: string | undefined;
  readonly columns: number | undefined;
  /** The fields of a grid's rows and columns. */
  readonly row: string | undefined;
  readonly column: string | undefined;
  /** Whether panels have headers naming them, and the gaps given between them. */
  readonly header: boolean;
  readonly gap: { row?: number | undefined; column?: number | undefined };

  constructor(spec: FacetSpec) {
    const { header = true, gap } = spec;
    if (typeof header !== "boolean")
      throw new TypeError(
        `facet header: expected true or false; received ${JSON.stringify(header)}`,
      );
    this.header = header;
    this.gap = typeof gap === "number" ? { row: gap, column: gap } : { ...gap };
    for (const side of ["row", "column"] as const) {
      const pixels = this.gap[side];
      if (pixels !== undefined && !(Number.isFinite(pixels) && pixels >= 0))
        throw new RangeError(
          `facet gap${typeof gap === "number" ? "" : `.${side}`}: expected pixels of at least 0; received ${typeof pixels === "number" ? pixels : JSON.stringify(pixels)}`,
        );
    }
    if ("field" in spec) {
      const { columns } = spec;
      if (columns !== undefined && !(Number.isInteger(columns) && columns >= 1))
        throw new RangeError(
          `facet columns: expected a whole number of at least 1; received ${columns}`,
        );
      if ("row" in spec || "column" in spec)
        throw new TypeError("facet: a field to wrap, or row and column fields, not both; drop one");
      this.field = spec.field;
      this.columns = columns;
      return;
    }
    const { row, column } = spec;
    if ("columns" in spec)
      throw new TypeError(
        "facet columns: a grid of facets has a column per value of its column field; drop columns",
      );
    if (row === undefined && column === undefined)
      throw new TypeError("facet: needs a field, or a row or column field");
    if (row !== undefined && row === column)
      throw new TypeError(`facet column: "${row}" is the row field too; give two fields`);
    this.row = row;
    this.column = column;
  }

  /** The fields that split rows into panels: the wrapped one, or the row's then the column's. */
  get fields(): string[] {
    if (this.field !== undefined) return [this.field];
    return [this.row, this.column].filter((field) => field !== undefined);
  }

  instanceOf(...args: Parameters<typeof instanceIn>): string | undefined {
    return instanceIn(...args);
  }

  /**
   * Rejects marks that cannot be split by the fields, panels cannot draw
   * yet, and a y zoom over panels with y scales of their own. A layout mark
   * has every panel to itself, splitting its rows; a map's layers are one
   * mark, each splitting its table's rows unless it repeats. Returns the
   * layout marks drawn.
   */
  check(
    marks: readonly Mark[],
    options: LayoutConfig = { marks: [] },
    layouts: readonly LayoutMark[] = [],
  ): LayoutMark[] {
    if (options.panels)
      throw new ChartError({
        code: "unsupported",
        path: "facet",
        message:
          "facet: a chart with panels cannot also split into facets; put each group's marks in a panel of the layout, or facet a chart of its own",
      });
    let drawn: LayoutMark[] = [];
    if (layouts[0]) {
      const { type } = layouts[0].spec;
      checkLayouts(layouts);
      drawn = layouts[0].views.inPanels(layouts, options, false);
      const [layout] = drawn as [LayoutMark];
      layout.views.interactions(drawn, options, false, type);
      if (drawn.length > 1)
        throw new Error(
          `${type}: has each facet panel to itself; draw other marks in another chart`,
        );
      // Beside it, marks placed by its items or in pixels.
      layout.views.decorations(marks, drawn, options.marks);
      const parts = layout.layers ?? [layout];
      // A layer of a map may repeat instead (a base map).
      const remedy = layout.layers
        ? `; give it facet: "repeat" to draw it whole in every panel`
        : "";
      for (const { spec, table } of parts) {
        if (spec.facet === undefined) this.#splitting(spec.type, table!, remedy);
        else if (!layout.layers)
          throw new Error(
            `${spec.type} facet: the mark splits its rows into facet panels; drop facet`,
          );
      }
      if (parts.every(({ spec }) => spec.facet !== undefined))
        throw new Error(
          `${type} facet: every layer of the map repeats, so none splits into facet panels; drop facet from one`,
        );
    }
    const scopes = this.scopes(options);
    for (const axis of ["x", "y", "yRight"] as const)
      if (typeof scopes[axis] === "object")
        throw new Error(
          `chart ${axis}.scope: facets share a scale across the chart, by panel, row, or column; scopes naming layout grids or panels are for subplots`,
        );
    for (const mark of marks) {
      const { type } = mark.spec;
      if (!mark.table || mark.spec.facet === "repeat") continue;
      const repeat = `give it facet: "repeat" to draw it whole in every panel`;
      // A tree's merges have no facet values to split by.
      if (type === "dendrogram")
        throw new Error(`dendrogram facet: merges cannot split into panels; ${repeat}`);
      this.#splitting(type, mark.table, `; ${repeat}`);
      // Custom marks split the rows of the series they show. Those without
      // series (which need one x field and y fields) have no rows to split:
      // their `draw` reads the table whole.
      if (type === "custom" && (mark.spec as CustomSpec).y === undefined)
        throw new Error(`custom facet: without series, it cannot split into panels; ${repeat}`);
    }
    return drawn;
  }

  /** Refuses a table a `type` mark reads that the fields cannot split; `remedy` ends the message. */
  #splitting(type: string, table: Table, remedy: string): void {
    for (const field of this.fields) {
      if (!table.has(field))
        throw new Error(`${type}: no field "${field}" to split into facet panels${remedy}`);
      const kind = table.kind(field);
      if (kind !== "category")
        throw new TypeError(`facet: field "${field}" holds ${kind} values; expected category`);
    }
  }

  /** Marks over a table split its rows, unless they repeat. */
  splits(mark: Mark): boolean {
    return mark.table !== undefined && mark.spec.facet !== "repeat";
  }

  /**
   * Counts into `tally` the rows of `table` that `read` gives without a
   * value of a field, which no panel holds (model/omissions.ts), by the
   * field they lack first: `before`, a category placing them, tested
   * first, then the fields in order. A field whose missing category the
   * chart keeps (`keeps`) has a panel for those rows, which lack nothing.
   */
  lost(
    table: Table,
    read: (each: (row: number) => void) => void,
    tally: Tally,
    keeps: (table: Table, field: string) => boolean,
    before?: string,
  ): void {
    const { fields } = this;
    const codes = fields.map((field) =>
      keeps(table, field) ? undefined : table.categories(field as never).codes,
    );
    const first =
      before === undefined || keeps(table, before)
        ? undefined
        : table.categories(before as never).codes;
    const missing = new Uint32Array(fields.length + 1);
    read((row) => {
      const at = codes.findIndex((field) => field !== undefined && field[row]! < 0);
      if (at >= 0) missing[first && first[row]! < 0 ? 0 : at + 1]!++;
    });
    tally.add("missing-category", "row", missing[0]!, before);
    fields.forEach((field, at) => {
      tally.add("missing-category", "row", missing[at + 1]!, field);
    });
  }

  /** See `PanelLayout.syncedY`: each panel draws every mark. */
  syncedY(
    key: string | undefined,
    marks: readonly Mark[],
    config: ScaledConfig & { readonly marks: readonly ChartMark[] },
  ): "y" | "yRight" | undefined {
    const { left, right } = yAxesOf(marks);
    if (key !== undefined) return left ? "y" : "yRight";
    const { y, yRight } = this.scopes(config);
    // Panels of layout marks have no axes.
    if (!marks.length) return undefined;
    if (left) return y === "chart" ? "y" : undefined;
    return right && yRight === "chart" ? "yRight" : undefined;
  }

  /** Splits one chart's series into panels, keeping splits from one scene to the next. */
  splitter(): Splitter {
    return new Splitter(this, (counts) => this.shape(counts));
  }

  /**
   * Rows and columns of panels for fields with `counts` values each: one
   * field's panels wrapped, or a row per value of the row field and a column
   * per value of the column field. Without values, one empty panel.
   */
  shape(counts: readonly number[]): { rows: number; columns: number } {
    if (counts.some((count) => count === 0)) return { rows: 1, columns: 1 };
    if (this.field !== undefined) {
      const count = counts[0]!;
      const columns = Math.min(count, this.columns ?? Math.ceil(Math.sqrt(count)));
      return { rows: Math.ceil(count / columns), columns };
    }
    return {
      rows: this.row !== undefined ? counts[0]! : 1,
      columns: this.column !== undefined ? counts.at(-1)! : 1,
    };
  }

  scopes(config: ScaledConfig): Scopes {
    return scopesOf(config, "chart");
  }

  instances(scope: ScaleScope | undefined, split: PanelSplit, columns: number, path: string) {
    if (typeof scope === "object")
      throw new Error(
        `${path}: facets share a scale across the chart, by panel, row, or column; scopes naming layout grids or panels are for subplots`,
      );
    return groupsOf(scope ?? "chart", split.panels.length, columns);
  }

  /** A grid's rows and columns are its fields' values; wrapped panels can be rearranged. */
  get remedy(): string {
    return this.field !== undefined
      ? "set the facet's columns"
      : "facet by fields with fewer values";
  }

  panelAxis(
    _axis: PanelAxis,
    _index: number,
    chart: AxisOptions | undefined,
  ): AxisOptions | undefined {
    return chart;
  }

  /** Every panel's axes are the chart's, and draw every mark. */
  groups(
    scope: ScaleScope,
    split: PanelSplit,
    columns: number,
    axis: PanelAxis,
    chart: AxisOptions | undefined,
  ): ScaleGroups {
    return typedGroups(
      groups(groupsOf(scope, split.panels.length, columns), split, axis),
      axis,
      () => chart,
    );
  }

  across(
    split: PanelSplit,
    groupOf: readonly number[],
    by: readonly number[],
  ): [number, MarkSeries[]][][] {
    return across(split, groupOf, by);
  }

  /** Panels go in a uniform grid (see `uniformPlacement`). */
  placement(split: PanelSplit, grid: PanelGrid): PanelPlacement {
    return uniformPlacement(grid, split.keys.length, this.remedy);
  }

  /** How a split's panels are placed, with headers as tall as their values' lines. */
  grid(split: PanelSplit, lineHeight: number, step: number): PanelGrid {
    const { rows, columns } = this.shape(split.dimensions.map((values) => values.length));
    const header = (texts: readonly (string | null)[]) => {
      let lines = 1;
      for (const text of texts) lines = Math.max(lines, lineCount(text ?? "–"));
      return lineHeight + (lines - 1) * step + 4;
    };
    // Without headers, a facet keeps no room for them.
    const wrapped = this.field !== undefined && this.header;
    const grid = this.field === undefined && this.header;
    const { values, dimensions } = split;
    return {
      columns,
      rows,
      header: wrapped ? header(values.map((named) => named.join(", "))) : 0,
      columnHeader: grid && this.column !== undefined ? header(dimensions.at(-1) ?? []) : 0,
      rowHeader: grid && this.row !== undefined ? header(dimensions[0] ?? []) : 0,
      gap: this.gap,
    };
  }

  /**
   * The headers a panel with `values` at `plot` carries: its values above it
   * when wrapped; in a grid, its column's value above the top row and its
   * row's beside the last column (past its right axis' labels, `aside`),
   * reading top to bottom.
   */
  /**
   * A wrapped panel's values above it, at its start unless `align` says;
   * a grid's column values centered above its top row and its row values
   * beside its last column, turned, unless `align` says.
   */
  headers(
    _index: number,
    values: readonly (string | null)[],
    row: number,
    column: number,
    plot: Rect,
    grid: PanelGrid,
    paint: TextPaint,
    aside: number,
    surface: string,
    measure: MeasureText,
    key: string,
  ): HeaderGuide[] {
    const { align } = paint;
    return headerGuides(key, paint, surface, measure, (fit) => {
      const out: HeaderPlace[] = [];
      // The one panel of a facet without values has nothing to name.
      if (values.length === 0) return out;
      const { header, columnHeader, rowHeader } = grid;
      if (header) {
        const text = fit(values.join(", "), plot.width);
        const { at, anchor } = aligned(align ?? "start", plot.x, plot.width);
        out.push({ text, x: at, y: plot.y - header / 2, anchor, angle: 0 });
      }
      if (columnHeader && row === 0) {
        const text = fit(values.at(-1) ?? "–", plot.width);
        const { at, anchor } = aligned(align ?? "center", plot.x, plot.width);
        out.push({ text, x: at, y: plot.y - columnHeader / 2, anchor, angle: 0 });
      }
      if (rowHeader && column === grid.columns - 1) {
        const text = fit(values[0] ?? "–", plot.height);
        const x = plot.x + plot.width + aside + rowHeader / 2 + HEADER_GAP;
        // Turned clockwise, the text's start is at the top.
        const { at, anchor } = aligned(align ?? "center", plot.y, plot.height);
        out.push({ text, x, y: at, anchor, angle: 90 });
      }
      return out;
    });
  }

  annotations(
    views: readonly AnnotatedPanel[],
    marks: readonly Mark[],
    describe: DescribeAnnotation,
    panel?: string,
  ): string[] {
    return annotations(views, marks, describe, false, panel);
  }

  /**
   * `split` with its facet values as `write` writes each field's (through
   * its display), for headers, panels' labels, and the description; keys
   * stay raw. A missing category (null) is written as its display's
   * missing text, else "–". Undefined where every value is written as it is.
   */
  named(
    split: PanelSplit,
    write:
      | ((field: string, values: readonly (string | null)[]) => readonly string[] | undefined)
      | undefined,
  ): PanelSplit | undefined {
    const fields = this.field !== undefined ? [this.field] : [this.row, this.column];
    const named = (fields.filter((field) => field !== undefined) as string[]).map((field, d) => {
      const raw = split.dimensions[d] ?? [];
      const texts = write?.(field, raw);
      return texts && new Map(raw.map((value, k) => [value, texts[k]!]));
    });
    if (!named.some(Boolean) && !split.dimensions.some((values) => values.includes(null)))
      return undefined;
    const text = (value: string | null, d: number) => named[d]?.get(value) ?? value ?? "–";
    return {
      ...split,
      values: split.values.map((values) => values.map(text)),
      dimensions: split.dimensions.map((values, d) => values.map((value) => text(value, d))),
    };
  }

  /** A sentence naming the fields and, up to `max`, the panels by their labels. */
  describe(
    labels: readonly string[],
    max: number,
    label: (field: string) => string = (field) => field,
  ): string {
    const { field, row, column } = this;
    const by =
      (field && label(field)) ??
      [row && `${label(row)} in rows`, column && `${label(column)} in columns`]
        .filter(Boolean)
        .join(" and ");
    // Grid panels are named by both values, so they are listed apart.
    const named = labels.slice(0, max).join(field === undefined ? "; " : ", ");
    const more = labels.length > max ? `, and ${labels.length - max} more` : "";
    return `Panels by ${by}: ${named}${more}.`;
  }
}

/**
 * A table's codes of a field in order of first appearance, as of a
 * version, and with `keep`, whether a row lacks one.
 */
interface Appearance {
  /** The table's version, or the revision of the rows a mark reads. */
  version: number | string;
  keep: boolean;
  codes: number[];
  missing: boolean;
}

/** Every row of a table, as a mark without rows of its own reads it. */
function everyRow(table: Table): MarkRows {
  return { table, positions: undefined, revision: "" };
}

/** A panel's rows of a series, and whether its x (and y, for series that track it) ascend. */
interface PanelRows {
  rows: Uint32Array;
  sorted: boolean;
  ySorted: boolean | undefined;
}

/**
 * A series' rows split by panel, as of a table version, its rows, x, and
 * y, the panel list, and which fields' missing categories have panels.
 */
interface Split {
  table: Table;
  version: number;
  keeps: string;
  rows: Uint32Array | undefined;
  /** The x column, which decides whether each panel's rows are sorted. */
  x: Series["x"];
  /** The y column of series tracking whether y ascends (`ySorted`: lines and areas along y). */
  y: Series["y"] | undefined;
  panels: readonly PanelValues[];
  byPanel: PanelRows[];
}

/** A field's codes per row, and each code's panel offset (-1 for none), and a missing code's. */
interface Place {
  codes: ArrayLike<number>;
  place: Int32Array;
  missing: number;
}

/** A panel: its key, and its value of each field that splits rows (null: the missing category). */
interface PanelValues {
  key: string;
  values: (string | null)[];
}

export class Splitter {
  readonly fields: readonly string[];
  readonly #facet: Pick<Facet, "fields" | "splits" | "scopes" | "remedy">;
  readonly #shape: (counts: readonly number[]) => { rows: number; columns: number };
  /**
   * Each field's values, in order of first appearance across the split
   * tables, then null where rows of a table keeping the missing category lack one.
   */
  #dimensions: (string | null)[][];
  /** Whether the chart keeps the missing category of a field of a table (see `keepsMissing`), as of the last split. */
  #keeps: (table: Table, field: string) => boolean = () => false;
  /** Every combination of the fields' values, rows by columns. */
  #panels: readonly PanelValues[] = [];
  readonly #appearance = new WeakMap<object, Map<string, Appearance>>();
  /** Each series' split by its key; series of one table's rows share one. */
  readonly #bySeries = new Map<string, Split>();
  /** Each table's rows in each panel, for marks that summarize them (see `#tableRows`). */
  readonly #rows = new WeakMap<
    Table,
    { version: number; keeps: string; panels: readonly PanelValues[]; rows: Uint32Array[] }
  >();
  /** The rows of every panel together, for each list of panels' rows. */
  readonly #unions = new WeakMap<Uint32Array[], Uint32Array>();
  /** Each panel's rows a mark draws of them, by the rows it draws (see `#drawnRows`). */
  readonly #drawn = new WeakMap<
    Uint32Array,
    { panels: Uint32Array[]; revision: string; rows: Uint32Array[] }
  >();
  readonly #bands = new PanelBands();

  constructor(
    facet: Pick<Facet, "fields" | "splits" | "scopes" | "remedy">,
    shape: (counts: readonly number[]) => { rows: number; columns: number },
  ) {
    this.fields = facet.fields;
    this.#facet = facet;
    this.#shape = shape;
    this.#dimensions = this.fields.map(() => []);
  }

  /**
   * A panel per facet value, or per pair of values of two fields, in which
   * marks over a table draw the rows with those values and other marks
   * repeat. Rows without a value are in no panel, unless the chart keeps
   * the field's missing category (`includeMissingCategory`): then in its
   * panel, after the others. With no values at all, there is one empty panel. Marks whose drawing combines rows (stacks)
   * combine each panel's apart; marks that summarize rows (histograms, box
   * plots) summarize each panel's rows of their table, as a layout mark
   * (a chart's only mark) does, and annotations over a table draw each
   * panel's rows of it.
   */
  split(
    base: readonly MarkSeries[],
    chart: PanelChart,
    bands: ChartBands,
    context: BandContext,
  ): PanelSplit {
    const splits = (mark: Mark) => this.#facet.splits(mark);
    // The rows each mark that splits reads (a view's, a provider's; marks/rows.ts).
    const read = (mark: Pick<Mark, "rows" | "table">) => mark.rows?.() ?? everyRow(mark.table!);
    const sources = base.filter(({ mark }) => splits(mark)).map(({ mark }) => read(mark));
    const { marks } = chart.config;
    const [layout] = chart.layouts;
    // A map's layers each split their rows, unless they repeat.
    const layers = layout ? (layout.layers ?? [layout]) : [];
    for (const layer of layers) if (layer.spec.facet === undefined) sources.push(read(layer));
    this.#keeps = (table, field) => keepsMissing(context.features, table, field);
    this.#update(sources, chart);
    const empty = this.#panels.length === 0;
    const keys = empty ? [""] : this.#panels.map(({ key }) => key);
    const values = empty ? [[]] : this.#panels.map(({ values }) => values);
    const dimensions = this.#dimensions.map((d) => [...d]);
    const { columns } = this.#shape(dimensions.map((d) => d.length));
    const used = new Set<string>();
    // Per mark, each series' panel parts; undefined for marks that repeat
    // and for marks that summarize rows.
    const parts = base.map(({ mark, series }) => {
      if (!splits(mark) || mark.summarizePanels) return undefined;
      return series.map((s) => {
        used.add(s.key);
        return this.#split(s, mark.table!);
      });
    });
    for (const key of this.#bySeries.keys()) if (!used.has(key)) this.#bySeries.delete(key);
    // Marks that summarize rows read each panel's rows of their table, and
    // choose bins over the panels sharing their binned axis scale.
    const scopes = this.#facet.scopes(chart.config);
    const xGroupOf = groupsOf(scopes.x, keys.length, columns);
    const yGroupOf = groupsOf(scopes.y, keys.length, columns);
    const summaries = base.map(({ mark, series }) =>
      splits(mark) && mark.summarizePanels
        ? mark.summarizePanels(
            series,
            this.#drawnRows(mark),
            xGroupOf,
            chart.hidden,
            bands,
            context,
            yGroupOf,
          )
        : undefined,
    );
    // Each mark's series in each panel, in the chart's order.
    const byPanel = base.map(
      ({ series }, i) =>
        summaries[i] ??
        keys.map((_, p) => (parts[i] ? parts[i].flatMap((panels) => panels[p] ?? []) : series)),
    );
    base.forEach(({ mark, series }, i) => {
      if (!parts[i]) return;
      mark.stackPanels?.(byPanel[i]!, chart.hidden, this);
      mark.splitPanels?.(series, byPanel[i]!);
    });
    // Annotations read each panel's rows of their table; all of them, the
    // rows of every panel (not those without facet values).
    const rows = base.map(({ mark }) =>
      splits(mark) && ROWS.has(mark.spec.type) ? this.#tableRows(mark.table!) : undefined,
    );
    const panels = keys.map((_, p) =>
      base.map(({ mark }, i): MarkSeries => {
        const own = rows[i]?.[p];
        return own
          ? { mark, series: byPanel[i]![p]!, rows: [own] }
          : { mark, series: byPanel[i]![p]! };
      }),
    );
    const all = base.map(({ mark, series }, i) => ({
      mark,
      series: summaries[i]?.flat() ?? parts[i]?.flat() ?? series,
      rows: rows[i],
    }));
    const split: PanelSplit = { keys, values, dimensions, panels, all };
    if (layout) {
      const index = layout.indices?.[0] ?? marks.indexOf(layout);
      const byPart = layers.map((layer) =>
        layer.spec.facet === undefined ? this.#tableRows(layer.table!) : undefined,
      );
      // Every panel's map is fitted to the rows of all of them.
      const fitRows = layout.layers && byPart.map((rows) => rows && this.#union(rows));
      split.items = keys.map((_, p) =>
        fitRows
          ? {
              mark: layout,
              index,
              rows: undefined,
              layerRows: byPart.map((rows) => rows?.[p]),
              fitRows,
            }
          : { mark: layout, index, rows: byPart[0]![p] },
      );
    }
    this.#bands.place(
      split,
      (scope) => groupsOf(scope, split.panels.length, columns),
      bands,
      scopes,
      context,
      (axis) => {
        const categories = listedCategories(chart.config[axis]?.domain);
        return categories && { categories, path: `chart ${axis}` };
      },
    );
    return split;
  }

  /**
   * Finds each field's values in the rows marks read now, keeping the
   * panels while they are unchanged; refuses a shape that could never fit
   * `room` before they are listed.
   */
  #update(sources: readonly MarkRows[], room: PanelRoom): void {
    let changed = false;
    const dimensions = this.fields.map((field, f) => {
      const seen = new Set<string>();
      const values: (string | null)[] = [];
      let missing = false;
      for (const rows of sources) {
        const { dictionary } = rows.table.categories(field as never);
        const order = this.#order(rows, field, this.#keeps(rows.table, field));
        for (const code of order.codes) {
          const value = dictionary[code]!;
          if (seen.has(value)) continue;
          seen.add(value);
          values.push(value);
        }
        missing ||= order.missing;
      }
      if (missing) values.push(null);
      const before = this.#dimensions[f]!;
      if (values.length !== before.length || values.some((value, i) => value !== before[i]))
        changed = true;
      return values;
    });
    const count = dimensions.reduce((product, values) => product * values.length, 1);
    const shape = this.#shape(dimensions.map((values) => values.length));
    checkFit(shape, count, room, this.#facet.remedy);
    if (!changed) return;
    this.#dimensions = dimensions;
    // Rows, then columns: the last field varies fastest. One field's panels
    // are keyed by its values; pairs by both, unambiguously.
    let panels: PanelValues[] = [{ key: "", values: [] }];
    for (const values of dimensions)
      panels = panels.flatMap((panel) =>
        values.map((value) => ({ key: "", values: [...panel.values, value] })),
      );
    // A panel of one field is keyed by its value, the missing category's
    // by `[null]`, as a grid keys its panels: a category of that name is
    // refused beside it rather than share its key.
    for (const panel of panels) {
      const [value] = panel.values;
      panel.key =
        panel.values.length === 1 && value !== null ? value! : JSON.stringify(panel.values);
    }
    if (
      this.fields.length === 1 &&
      dimensions[0]!.includes(null) &&
      dimensions[0]!.includes("[null]")
    )
      throw new ChartError({
        code: "invalid-option",
        path: "facet",
        message: `facet: field "${this.fields[0]}" holds the category "[null]", which would name its missing category's panel too; rename it, or drop includeMissingCategory`,
      });
    this.#panels = dimensions.some((values) => values.length === 0) ? [] : panels;
  }

  /**
   * The codes of a field rows a mark reads use, in order of first
   * appearance, and with `keep`, whether a row lacks one.
   */
  #order(
    { table, positions, revision }: MarkRows,
    field: string,
    keep: boolean,
  ): { codes: number[]; missing: boolean } {
    const key = positions ?? table;
    let byField = this.#appearance.get(key);
    if (!byField) {
      byField = new Map();
      this.#appearance.set(key, byField);
    }
    const version = positions ? revision : table.version;
    const cached = byField.get(field);
    if (cached?.version === version && cached.keep === keep) return cached;
    const { codes, dictionary } = table.categories(field as never);
    const seen = new Uint8Array(dictionary.length);
    const order: number[] = [];
    let missing = false;
    const length = positions ? positions.length : codes.length;
    // Every value seen ends the pass, unless rows missing one are looked for too.
    for (let k = 0; k < length && (order.length < dictionary.length || (keep && !missing)); k++) {
      const code = codes[positions ? positions[k]! : k]!;
      if (code < 0) missing = keep;
      if (code < 0 || seen[code]) continue;
      seen[code] = 1;
      order.push(code);
    }
    const found = { version, keep, codes: order, missing };
    byField.set(field, found);
    return found;
  }

  /** Which fields' missing categories the chart keeps for `table`, as a key of caches. */
  #keepsOf(table: Table): string {
    return this.fields.map((field) => +this.#keeps(table, field)).join("");
  }

  /** One series per panel holding the rows of `s` with that panel's values. */
  #split(s: Series, table: Table): Series[] {
    const y = s.ySorted === undefined ? undefined : s.y;
    const keeps = this.#keepsOf(table);
    const current = (split: Split | undefined): split is Split =>
      split?.table === table &&
      split.version === table.version &&
      split.keeps === keeps &&
      split.rows === s.rows &&
      split.x === s.x &&
      split.y === y &&
      split.panels === this.#panels;
    let split = this.#bySeries.get(s.key);
    if (!current(split)) {
      // Fields of one table split alike: they share their rows in each panel.
      split = [...this.#bySeries.values()].find(current) ?? {
        table,
        version: table.version,
        keeps,
        rows: s.rows,
        x: s.x,
        y,
        panels: this.#panels,
        byPanel: this.#bucket(table, s.rows, s.length, s.x, s.sorted, y, s.ySorted),
      };
      this.#bySeries.set(s.key, split);
    }
    // A panel's rows are a subset, which no longer streams as its group does.
    return split.byPanel.map(({ rows, sorted, ySorted }) => ({
      ...s,
      rows,
      length: rows.length,
      sorted,
      ...(ySorted !== undefined && { ySorted }),
      stream: undefined,
    }));
  }

  /**
   * The rows of `table` in each panel, ascending: what marks that summarize
   * rows read, whatever series their rows are in. Kept while the table and
   * the panels are unchanged.
   */
  /** The rows of every panel of a table's (see `#tableRows`), kept while they are. */
  #union(rows: Uint32Array[]): Uint32Array {
    let union = this.#unions.get(rows);
    if (!union) {
      union = new Uint32Array(rows.reduce((length, panel) => length + panel.length, 0));
      let at = 0;
      for (const panel of rows) {
        union.set(panel, at);
        at += panel.length;
      }
      this.#unions.set(rows, union);
    }
    return union;
  }

  /**
   * Each panel's rows of `mark`'s table that the mark draws: all of them,
   * or those of the rows it reads (a view's, a provider's; marks/rows.ts),
   * kept while both are unchanged.
   */
  #drawnRows(mark: Mark): Uint32Array[] {
    const panels = this.#tableRows(mark.table!);
    const answer = mark.rows?.();
    const shown = answer?.positions;
    if (!shown) return panels;
    const { revision } = answer;
    const kept = this.#drawn.get(shown);
    if (kept?.panels === panels && kept.revision === revision) return kept.rows;
    // Each panel's rows in the order the mark reads them (a sorted view's).
    const panelOf = new Int32Array(mark.table!.length).fill(-1);
    panels.forEach((panel, p) => {
      for (const row of panel) panelOf[row] = p;
    });
    const counts = new Uint32Array(panels.length);
    for (let k = 0; k < shown.length; k++)
      if (panelOf[shown[k]!]! >= 0) counts[panelOf[shown[k]!]!]!++;
    const rows = Array.from(counts, (count) => new Uint32Array(count));
    counts.fill(0);
    for (let k = 0; k < shown.length; k++) {
      const p = panelOf[shown[k]!]!;
      if (p >= 0) rows[p]![counts[p]!++] = shown[k]!;
    }
    this.#drawn.set(shown, { panels, revision, rows });
    return rows;
  }

  /** How many of `table`'s rows the panels hold, as a layout mark's are split. */
  placed(table: Table): number {
    let count = 0;
    for (const rows of this.#tableRows(table)) count += rows.length;
    return count;
  }

  #tableRows(table: Table): Uint32Array[] {
    const cached = this.#rows.get(table);
    const keeps = this.#keepsOf(table);
    if (
      cached?.version === table.version &&
      cached.keeps === keeps &&
      cached.panels === this.#panels
    )
      return cached.rows;
    // Without facet values, the one panel is empty.
    const rows =
      this.#panels.length === 0
        ? [new Uint32Array(0)]
        : this.#bucket(table, undefined, table.length).map((panel) => panel.rows);
    this.#rows.set(table, { version: table.version, keeps, panels: this.#panels, rows });
    return rows;
  }

  /**
   * The first `length` of `rows` (every row without them) by panel, in
   * order, and whether each panel's `x` is ascending (known for subsets of
   * a `sorted` x), and with `y`, whether its `y` is (known for subsets of a
   * `ySorted` y).
   */
  #bucket(
    table: Table,
    rows: Uint32Array | undefined,
    length: number,
    x?: NumericArray,
    sorted = false,
    y?: NumericArray,
    ySorted = false,
  ): PanelRows[] {
    const rowOf = (k: number) => (rows ? rows[k]! : k);
    // Per field, each code's value's place among the field's values times
    // the field's stride: the last field varies fastest, as panels are listed.
    // A missing code's place is the missing category's, where kept.
    const places = this.fields.map((field, f) => {
      const { codes, dictionary } = table.categories(field as never);
      const index = new Map(this.#dimensions[f]!.map((value, i) => [value, i]));
      const stride = this.#dimensions
        .slice(f + 1)
        .reduce((product, values) => product * values.length, 1);
      const place = Int32Array.from(dictionary, (value) => {
        const at = index.get(value);
        return at === undefined ? -1 : at * stride;
      });
      const at = this.#keeps(table, field) ? index.get(null) : undefined;
      return { codes, place, missing: at === undefined ? -1 : at * stride };
    });
    // Each row's panel, found once: this runs for every row of every split
    // series whenever its table changes, so one field's lookup is kept apart
    // from two fields'.
    const [first, second] = places as unknown as [Place, Place | undefined];
    const panelAt = new Int32Array(length);
    const { codes: a, place: placeA, missing: noA } = first;
    if (!second) {
      for (let k = 0; k < length; k++) {
        const code = a[rowOf(k)]!;
        panelAt[k] = code >= 0 ? placeA[code]! : noA;
      }
    } else {
      const { codes: b, place: placeB, missing: noB } = second;
      for (let k = 0; k < length; k++) {
        const row = rowOf(k);
        const [codeA, codeB] = [a[row]!, b[row]!];
        const pa = codeA >= 0 ? placeA[codeA]! : noA;
        const pb = codeB >= 0 ? placeB[codeB]! : noB;
        panelAt[k] = pa >= 0 && pb >= 0 ? pa + pb : -1;
      }
    }
    const sizes = new Uint32Array(this.#panels.length);
    for (let k = 0; k < length; k++) {
      const panel = panelAt[k]!;
      if (panel >= 0) sizes[panel]!++;
    }
    const byPanel = Array.from(sizes, (size) => ({
      rows: new Uint32Array(size),
      sorted: true,
      ySorted: true,
      filled: 0,
      last: Number.NEGATIVE_INFINITY,
      lastY: Number.NEGATIVE_INFINITY,
    }));
    for (let k = 0; k < length; k++) {
      const at = panelAt[k]!;
      if (at < 0) continue;
      const panel = byPanel[at]!;
      const row = rowOf(k);
      panel.rows[panel.filled++] = row;
      // A subset of an unsorted series may still be sorted (rows grouped by
      // panel); as in isSortedSubset, a missing value leaves it unsorted.
      if (x) {
        const value = x[row]!;
        if (!(value >= panel.last)) panel.sorted = false;
        panel.last = value;
      }
      if (y) {
        const value = y[row]!;
        if (!(value >= panel.lastY)) panel.ySorted = false;
        panel.lastY = value;
      }
    }
    return byPanel.map((panel) => ({
      rows: panel.rows,
      sorted: sorted || (!!x && panel.sorted),
      ySorted: y ? ySorted || panel.ySorted : undefined,
    }));
  }
}
