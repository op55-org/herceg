// What box plots and violins share: a number field's values grouped per
// category (and series value), each group's statistics, and how the groups
// are placed, picked, and described. The marks differ in what they draw.

import { category, type NumericArray } from "../data/column.ts";
import { type BoxStats, boxStats, type Sorted } from "../data/quantile.ts";
import type { RowView } from "../data/row-view.ts";
import {
  type CategoryField,
  type NumericField,
  type Schema,
  type Table,
  table,
} from "../data/table.ts";
import { clearDomain } from "../model/clearance.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { Tally } from "../model/omissions.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import type { Geometry, Rect } from "../scene/scene.ts";
import type { BoxenSpec, BoxPlotSpec, Clip, Dodge, Frozen, ViolinSpec } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { bandShare } from "./band-slots.ts";
import { colored } from "./colored.ts";
import { dataOptions } from "./data-options.ts";
import { dodgeGroup } from "./dodge.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import type { CssColor, SeriesName } from "./encoding.ts";
import { markKey } from "./hidden.ts";
import {
  type AxisFormat,
  type BandContext,
  type BandList,
  type Bands,
  bandIndices,
  buildSeries,
  CATEGORY,
  type Dodging,
  type Frame,
  fieldBands,
  type Hit,
  keepsMissing,
  keyOwner,
  type Mark,
  type MarkKey,
  type MarkSources,
  MISSING_TEXT,
  NUMERIC,
  type Palette,
  painted,
  requireField,
  type SelectionDrawing,
  SeriesSplitter,
  type SummaryContext,
  seriesKey,
} from "./mark.ts";
import type { Grid } from "./rank-trees.ts";
import { type MarkRows, rowAt, rowCount, rowsOf } from "./rows.ts";
import { RowsMark } from "./rows-mark.ts";
import { placeAt, rowOf, type Series } from "./series.ts";
import { SUMMARY_BUDGET } from "./summary-budget.ts";
import { Following } from "./summary-following.ts";
import { inNoPanel } from "./summary-losses.ts";
import { BOX_MEASURES, summaryInput, VIOLIN_MEASURES } from "./summary-tooltip.ts";
import type { ItemReader } from "./tooltip-fields.ts";
import { type Grouped, type GroupedValues, sortedValues, ValueOrder } from "./value-order.ts";

/** Options box plots and violins share. */
export type DistributionOptions<S extends Schema> = (
  | {
      x: CategoryField<S>;
      y: NumericField<S>;
      /** The y axis the values are on: "left" (default), "right" (`yRight`), or one of `yAxes`. */
      axis?: MarkAxis;
    }
  | {
      x: NumericField<S>;
      y: CategoryField<S>;
      /** Categories along y are on the left axis; only vertical shapes use the right one. */
      axis?: "left";
    }
) & {
  /** Category field: a shape per value in each category, side by side. */
  series?: CategoryField<S>;
  /**
   * Where the shapes stand in each band beside other marks' (see `Dodge`):
   * in a slot of their own by default, their series side by side; `false`
   * over the whole band, series overlapping, taking no slot; `{ group }`, in
   * the slot of the marks naming that group (a box plot over a violin).
   */
  dodge?: Dodge;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * shape, as `fill` sets it.
   */
  color?: CategoryField<S> | CssColor;
  /** Constant color for every shape of the mark; colors come from the palette otherwise. */
  fill?: string;
  /** Opacity of the shapes' fill; 0.25 by default. */
  fillOpacity?: number;
  label?: SeriesName<S>;
  /** With the chart's `facet`, draw all rows in every panel instead of splitting them. */
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot", "chart", or false for
   * nothing, so markers at the plot's edge show whole. Without it, data is
   * cut to the plot and labels are drawn whole.
   */
  clip?: Clip;
  /** Where it is drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  /** With the chart's `panels`, the id of the panel to draw in, or "*" for every panel. */
  panel?: string;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
} & SelectionLooks;

export const STATS = ["q1", "median", "q3", "low", "high", "count"] as const;
export type Stat = (typeof STATS)[number];

/**
 * Whether rows missing the category, and rows missing the series field's
 * value, take a group of their own (see `DistributionMark.keeps`).
 */
export interface Keeps {
  readonly category: boolean;
  readonly series: boolean;
}

/** Every policy, as one object each, which caches key summaries by. */
const KEEPS: readonly Keeps[] = [
  { category: false, series: false },
  { category: false, series: true },
  { category: true, series: false },
  { category: true, series: true },
];
const KEEP_NONE = KEEPS[0]!;

/**
 * The statistics of groups of a number field's values, by category and
 * series value: one chart's, or one facet panel's. Built once, never changed.
 */
export interface Summary<G> {
  /** A row per category (and series value) with values: `category`, `group`, and the statistics. */
  table: Table;
  /** Each statistic by summary row. */
  stats: Readonly<Record<Stat, Float64Array>>;
  /** What the mark keeps of each row's values besides its statistics. */
  groups: G[];
  /** A table row of each summary row's group, whose category places it. */
  first: Uint32Array;
  /** Summary rows by series value. */
  split: SeriesSplitter;
  /** Which missing values have groups of their own. */
  keep: Keeps;
  /** The table rows it summarizes (a facet panel's, or the mark's when it reads some); every row when undefined. */
  rows: Uint32Array | undefined;
  /** The rows it left out of its groups; none where undefined. */
  lost?: Losses | undefined;
  /**
   * For the summary of a selection's rows, drawn over the whole's: the
   * whole's, whose groups it has, in its order (those the selection holds
   * no value of with missing statistics).
   */
  whole?: Summary<G> | undefined;
  /** The table as it was summarized, where the summary is of every row of it. */
  read?: Pick<Table, "generation" | "version" | "rowOffset" | "length">;
  /** Its rows by group and value, once it follows a table that streams: the next summary's, once there is one. */
  order?: ValueOrder | undefined;
}

/**
 * The fewest rows a table that streams has for its summaries to keep them in
 * order: fewer are read again as fast.
 */
const ORDERED = 4096;

/**
 * Rows a summary leaves out of its groups (model/omissions.ts), counted as
 * it groups them: by the field they lack (a category, a series value, a
 * value, or the first of a precomputed box's statistics), how many of each
 * series code, the last place for rows of none.
 */
export class Losses {
  readonly #width: number;
  readonly counts = new Map<string, Uint32Array>();

  /** For `width` series codes. */
  constructor(width: number) {
    this.#width = width;
  }

  add(field: string, series: number): void {
    let counts = this.counts.get(field);
    if (!counts) {
      counts = new Uint32Array(this.#width + 1);
      this.counts.set(field, counts);
    }
    counts[series < 0 ? this.#width : series]!++;
  }
}

/** How wide the shapes of a selection's rows are, as a fraction of the whole's they are drawn over. */
const PART = 0.6;

/** The rows of a summary's groups, each group's ascending by value, and where each group's start. */
interface Order {
  rows: Uint32Array;
  starts: Int32Array;
  /** The table version the rows' positions are of. */
  version: number;
}

/** Where the shapes of one series are drawn across their categories' slots. */
export interface Placement {
  /** Pixels from a category's center to the series' shapes' center. */
  offset: number;
  /** Width of the room each series has in a slot, in pixels. */
  share: number;
  /**
   * For a split violin's half, pixels from a category's center to where
   * its flat side runs, and the side it is drawn on: -1 or 1.
   */
  half?: { center: number; side: number };
}

const NO_ROWS = new Uint32Array(0);
/** The keys of an axis without bands; one list, as `bandIndices` keeps its mappings per list. */
const NO_KEYS: readonly string[] = [];

/**
 * A mark summarizing a number field's values per category. Each summary row
 * is one group; its median is the row's value, which tooltips and the
 * nearest-band search read. `G` is what the mark keeps of a group's values
 * for drawing, such as its outliers or its density. Split by facets, each
 * panel summarizes its own rows.
 */
export abstract class DistributionMark<T extends BoxPlotSpec | BoxenSpec | ViolinSpec, G>
  extends RowsMark<T>
  implements Mark<Frozen<T>>
{
  readonly clearDomain = clearDomain;
  readonly identity: MarkSources;
  readonly tooltip: "x" | "y";
  readonly summarizes = "values";
  readonly inNoPanel = inNoPanel;
  readonly bandPadding = 0.2;
  abstract readonly inset: { readonly x: number; readonly y: number };
  /** True when categories are on y and values on x. */
  readonly horizontal: boolean;
  protected readonly category: string;
  protected readonly value: string;
  /** What one shape is called in summaries, singular and plural. */
  protected abstract readonly noun: readonly [string, string];
  /** The fraction of its series' room in a slot a shape is wide. */
  protected abstract readonly width: number;
  /**
   * Charts' summaries of all the mark's rows, as of their revision, by what
   * each keeps (charts sharing the mark, or subplots, may keep others).
   */
  #wholes = new Map<Keeps, { rows: MarkRows; summary: Summary<G> }>();
  /** What the chart last asking for a summary kept. */
  #kept: Keeps = KEEP_NONE;
  /** Facet panels' summaries, by their first panel's rows (charts split rows apart), and by what they keep. */
  #panels = new WeakMap<
    Uint32Array,
    Map<Keeps, { revision: string; rows: readonly Uint32Array[]; summaries: Summary<G>[] }>
  >();
  /**
   * The summary each series reads, by its values (the summary's medians),
   * which panels' copies of a series share.
   */
  #summaries = new WeakMap<NumericArray, Summary<G>>();
  /**
   * Each summary's band positions, by the chart's band indices of the
   * table's rows they were read from: charts sharing the mark may have others.
   */
  #positions = new WeakMap<Summary<G>, WeakMap<Int32Array, Int32Array>>();
  /** The series charts' summaries have, in their order, as of the mark's rows, by what each keeps. */
  #rosters = new Map<Keeps, { rows: MarkRows; ids: (string | null)[] }>();
  readonly dodging: Dodging | undefined;
  /** Each summary's rows in order, made the first time a selection of them is drawn. */
  #orders = new WeakMap<Summary<G>, Order>();
  /** The summaries of selections' rows, by membership, then by the whole summary. */
  #parts = new WeakMap<Uint8Array, WeakMap<Summary<G>, Summary<G>>>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();
  /** The summary of the selection drawn with each series, for its tooltips. */
  readonly #selected = new WeakMap<Series, Summary<G>>();

  constructor(input: T, table: Table, axes?: { x: string; y: string }, view?: RowView) {
    const { type } = input;
    const category = [axes?.x ?? input.x, axes?.y ?? input.y].find(
      (field) => field !== undefined && table.has(field) && table.kind(field) === "category",
    );
    const read = colored(input, table, "fill");
    const measures = type === "violin" ? VIOLIN_MEASURES : BOX_MEASURES;
    super(summaryInput(read, measures, [category, read.series]), table, view);
    const spec = this.spec;
    const x = axes?.x ?? spec.x!;
    const y = axes?.y ?? spec.y!;
    if (!table.has(x)) requireField(table, x, CATEGORY, `${type} x`);
    if (!table.has(y)) requireField(table, y, CATEGORY, `${type} y`);
    this.horizontal = table.kind(y) === "category" && table.kind(x) !== "category";
    if (!this.horizontal && table.kind(x) !== "category") {
      throw new TypeError(
        `${type} x, y: expected a category field and a number or time field; received ${table.kind(x)} and ${table.kind(y)}`,
      );
    }
    this.category = this.horizontal ? y : x;
    this.value = this.horizontal ? x : y;
    requireField(table, this.value, NUMERIC, `${type} ${this.horizontal ? "x" : "y"}`);
    if (spec.series !== undefined) requireField(table, spec.series, CATEGORY, `${type} series`);
    this.tooltip = this.horizontal ? "y" : "x";
    // Shapes stand for their series field's values, or for the value field.
    this.identity = { field: spec.series, values: [this.value] };
    // A slot in the bands beside other marks', which series split (but a split violin's halves).
    const group = dodgeGroup(spec.dodge, type);
    const apart = spec.series !== undefined && !(spec as { split?: boolean }).split;
    this.dodging =
      spec.dodge === false
        ? undefined
        : { along: this.horizontal ? "y" : "x", owner: true, group, apart };
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.inheritRows(last);
    this.#wholes = last.#wholes;
    this.#panels = last.#panels;
    this.#summaries = last.#summaries;
    this.#positions = last.#positions;
    this.#rosters = last.#rosters;
    this.#orders = last.#orders;
    this.#parts = last.#parts;
  }

  /**
   * What the shape keyed `key` groups by (marks/lookups.ts names it by its
   * category, after its series' value): its category, its series', and
   * rows whose values (`counted`) the statistics count, finite ones.
   */
  groupsOf(key: string): readonly ProvenanceGroup[] | undefined {
    const parts = JSON.parse(key) as (string | null)[];
    const { series } = this.spec;
    if (parts.length !== (series === undefined ? 2 : 3)) return undefined;
    const groups: ProvenanceGroup[] = [{ field: this.category, value: parts.at(-1)! }];
    if (series !== undefined) groups.push({ field: series, value: parts[1]! });
    for (const field of this.counted())
      groups.push({ field, from: -Number.MAX_VALUE, to: Number.MAX_VALUE, closed: true });
    return groups;
  }

  /** The fields a row needs finite values of to count (see `acceptsRow`). */
  protected counted(): readonly string[] {
    return [this.value];
  }

  /** What to keep of a group's ascending, finite values besides `stats`. */
  protected abstract describeGroup(sorted: Sorted, stats: BoxStats): G;

  /**
   * Calls `add` with every value drawn for a row of `summary`, for the
   * value axis' extent and picking, and with both ends of a piece drawn
   * only where the axis places both (a boxen level).
   */
  protected abstract drawnValues(
    summary: Summary<G>,
    row: number,
    add: (...values: number[]) => void,
  ): void;

  abstract geometry(series: readonly Series[], frame: Frame): Geometry[];

  /** The lowest and highest value drawn for a row. */
  abstract span(series: Series, row: number): readonly [number, number];

  /** A row's statistics, formatted as its value axis formats values. */
  abstract pointText(series: Series, row: number, format: AxisFormat): string;

  /** The summary a series of this mark reads. */
  summaryOf(series: Series): Summary<G> {
    return this.#summaries.get(series.values)!;
  }

  /** How a series' values are written: its axis' format, through its value field's display. */
  protected valueFormat(series: Series | undefined, format: AxisFormat): (value: number) => string {
    const axis = this.horizontal ? format.x : format.y;
    return series?.write?.(axis) ?? axis;
  }

  /** How a group's statistic `name` is written: as its values are. */
  protected statFormat(
    series: Series,
    _name: string,
    format: AxisFormat,
  ): (value: number) => string {
    return this.valueFormat(series, format);
  }

  /** A group's statistic `name`, one of its mark's measures. */
  protected statOf(series: Series, row: number, name: string): number {
    return this.summaryOf(series).stats[name as Stat][row]!;
  }

  /** A group says its category, its series' value, and its statistics. */
  itemReader(series: Series, row: number, format: AxisFormat): ItemReader {
    return (read) => {
      if ("measure" in read) {
        const name = read.measure;
        const value = this.statOf(series, row, name);
        if (name === "count") return { value };
        const text = this.statFormat(series, name, format)(value);
        return { value, text, time: this.channelKind(this.horizontal ? "x" : "y") === "time" };
      }
      const column = read.field === this.category ? "category" : "group";
      return { value: this.summaryOf(series).table.value(column as never, row) };
    };
  }

  /** Resolved groups eligible for drawing and navigation; by default, every summary row. */
  protected drawnSeries(series: Series[]): Series[] {
    return series;
  }

  /**
   * What the chart of `context` keeps of rows missing a value (see
   * `keepsMissing`): those missing the category, where its displays keep
   * them or the category axis lists null (`BandContext.reserves`), a band;
   * those missing the series field's value, where its displays keep them,
   * a series.
   */
  protected keeps(context: Pick<BandContext, "features" | "reserves"> | undefined): Keeps {
    const { table, spec } = this;
    const category =
      !!context?.reserves?.[this.horizontal ? "y" : "x"] ||
      keepsMissing(context?.features, table, this.category);
    const series = spec.series !== undefined && keepsMissing(context?.features, table, spec.series);
    return KEEPS[+category * 2 + +series]!;
  }

  /** One chart's summary, of every row the mark reads, keeping what `keep` says. */
  protected wholeSummary(keep: Keeps = this.#kept): Summary<G> {
    const rows = this.rows();
    this.#kept = keep;
    let whole = this.#wholes.get(keep);
    if (whole?.rows !== rows) {
      // Summaries of older rows go.
      for (const [other, { rows: read }] of this.#wholes)
        if (read !== rows) this.#wholes.delete(other);
      const summary = this.summarizeRows(keep, rows.positions, whole?.summary);
      this.compareGroups([summary]);
      whole = { rows, summary };
      this.#wholes.set(keep, whole);
    }
    return whole.summary;
  }

  /**
   * Sets what the groups of summaries drawn together keep in common (a
   * chart's, or its facet panels'), once they are summarized: violins'
   * widths compared across groups. Nothing by default.
   */
  protected compareGroups(_summaries: readonly Summary<G>[]): void {}

  /**
   * Each row's group codes: its category's and its series value's, a value
   * `keep` keeps missing coded past its field's dictionary, so the groups
   * of missing values come after the others; -1 for rows of no group.
   */
  protected groupCodes(keep: Keeps): {
    category(row: number): number;
    series(row: number): number;
    /** How many series codes there are: a group's key is category * width + series. */
    width: number;
  } {
    const source = this.table;
    const categories = source.categories(this.category as never);
    const series =
      this.spec.series !== undefined ? source.categories(this.spec.series as never) : undefined;
    const noCategory = keep.category ? categories.dictionary.length : -1;
    const noSeries = series && keep.series ? series.dictionary.length : -1;
    return {
      category: (row) => {
        const c = categories.codes[row]!;
        return c < 0 ? noCategory : c;
      },
      series: series
        ? (row) => {
            const s = series.codes[row]!;
            return s < 0 ? noSeries : s;
          }
        : () => 0,
      width: series ? series.dictionary.length + 1 : 1,
    };
  }

  /**
   * The groups of the rows `rows` of the table, or of every row: by
   * category and series value, with those of the missing values `keep`
   * keeps, in the order of their codes.
   */
  #grouped(keep: Keeps, rows: Uint32Array | undefined): Grouped {
    const { category, series, width } = this.groupCodes(keep);
    const values = this.table.numbers(this.value as never);
    const met = new Int32Array(rows ? rows.length : this.table.length);
    // Groups in the order met, by their codes.
    const ids = new Map<number, number>();
    const firsts: number[] = [];
    const counts: number[] = [];
    let counted = 0;
    for (let k = 0; k < met.length; k++) {
      const row = rows ? rows[k]! : k;
      const c = category(row);
      const s = series(row);
      if (c < 0 || s < 0 || !Number.isFinite(values[row]!)) {
        met[k] = -1;
        continue;
      }
      const key = c * width + s;
      let g = ids.get(key);
      if (g === undefined) {
        g = firsts.length;
        ids.set(key, g);
        firsts.push(row);
        counts.push(0);
      }
      met[k] = g;
      counts[g]!++;
      counted++;
    }
    const order = [...ids.keys()].sort((a, b) => a - b).map((key) => ids.get(key)!);
    const size = order.length;
    const ends = new Uint32Array(size);
    const starts = new Uint32Array(size + 2);
    order.forEach((g, place) => {
      ends[g] = starts[place]!;
      starts[place + 1] = starts[place]! + counts[g]!;
    });
    starts[size + 1] = starts[size]! + met.length - counted;
    return { first: Uint32Array.from(order, (g) => firsts[g]!), met, ends, starts };
  }

  /**
   * The statistics of each category's (and series value's) values at
   * `rows` of the table, or at every row, with groups of the missing
   * values `keep` keeps. Where all that happened to the table since
   * `last`, a summary of every row, is that rows came at its end or left
   * its front, its rows are kept in order, and only the groups of those
   * are summarized again.
   */
  protected summarizeRows(keep: Keeps, rows?: Uint32Array, last?: Summary<G>): Summary<G> {
    const { table } = this;
    const { generation, version, rowOffset, length } = table;
    const values = table.numbers(this.value as never);
    const streams =
      !rows &&
      length >= ORDERED &&
      last?.read?.generation === generation &&
      table.modifiedVersion <= last.read.version;
    const kept = streams ? last.order : undefined;
    const changed = kept && this.#follow(last!, kept, values);
    let order = changed && kept;
    let read: GroupedValues;
    if (order) read = order.read(values);
    else {
      const grouped = this.#grouped(keep, rows);
      // Where groups came or went, they may with every change: the next one orders rows again.
      if (streams && !kept) order = new ValueOrder(grouped, values);
      read = order ? order.read(values) : sortedValues(grouped, values, rows);
    }
    const { first, lost, valuesOf } = read;
    const [columns, groups] = this.#statistics(
      first.length,
      valuesOf,
      (sorted, stats) => this.describeGroup(sorted, stats),
      changed,
      last,
    );
    const summary = this.buildSummary(first, columns, groups, rows, keep);
    // Rows added to groups alone leave the rows of none as they were.
    const same = changed?.[first.length] === 0 && rowOffset === last?.read?.rowOffset;
    summary.lost = same ? last.lost : this.#losses(keep, lost);
    if (!rows) summary.read = { generation, version, rowOffset, length };
    summary.order = order;
    return summary;
  }

  /**
   * Moves the rows of `last` in `order`, which it gives up, on to the
   * table's now, returning which groups changed; undefined where they are
   * to be grouped again.
   */
  #follow(last: Summary<G>, order: ValueOrder, values: NumericArray): Uint8Array | undefined {
    last.order = undefined;
    const { rowOffset, length } = this.table;
    const dropped = rowOffset - last.read!.rowOffset;
    const held = last.read!.length - dropped;
    // Many rows at once are sorted sooner than put in their places; once most have left, the order's room goes too.
    if (held < 0 || length - held > length >> 3 || order.rows.length > 2 * length) return undefined;
    const changed = new Uint8Array(order.first.length + 1);
    if (dropped > 0 && !order.drop(dropped, changed)) return undefined;
    const groupOf = this.#groupOf(order.first, last.keep);
    return order.insert(held, length, groupOf, values, changed) ? changed : undefined;
  }

  /**
   * The statistics of `size` groups, and what the mark keeps of each: of
   * group g's ascending values `valuesOf(g)`; from `last` where given
   * `changed`, but for the groups it marks.
   */
  #statistics(
    size: number,
    valuesOf: (g: number) => Sorted,
    describe: (sorted: Sorted, stats: BoxStats, g: number) => G,
    changed?: Uint8Array,
    last?: Summary<G>,
  ): [Record<Stat, Float64Array>, G[]] {
    const columns = Object.fromEntries(
      STATS.map((stat) => [stat, changed ? last!.stats[stat].slice() : new Float64Array(size)]),
    ) as Record<Stat, Float64Array>;
    const groups: G[] = changed ? last!.groups.slice() : [];
    for (let g = 0; g < size; g++) {
      if (changed && !changed[g]) continue;
      const sorted = valuesOf(g);
      const stats = this.groupStats(sorted);
      for (const stat of STATS) columns[stat][g] = stats[stat];
      groups[g] = describe(sorted, stats, g);
    }
    return [columns, groups];
  }

  /** What `rows` of no group lack; undefined for no rows. */
  #losses(keep: Keeps, rows: Uint32Array): Losses | undefined {
    if (rows.length === 0) return undefined;
    const { category, series, width } = this.groupCodes(keep);
    const lost = new Losses(width);
    for (const row of rows) {
      const s = series(row);
      lost.add(this.missingField(row, category(row), s)!, s);
    }
    return lost;
  }

  /** How many rows group `g` of `summary` stands for: its values. */
  protected groupRows(summary: Summary<G>, g: number): number {
    return summary.stats.count[g]!;
  }

  /** Without a series in any panel, no row has what a shape needs (`Mark.omitsAll`). */
  omitsAll(tally: Tally, context: Pick<BandContext, "features" | "reserves">): void {
    const rows = this.rows();
    const codes = this.groupCodes(this.keeps(context));
    const lost = new Losses(codes.width);
    for (let k = 0; k < rowCount(rows); k++) {
      const row = rowAt(rows, k);
      const field = this.missingField(row, codes.category(row), codes.series(row));
      if (field !== undefined) lost.add(field, -1);
    }
    for (const [reason, field] of this.#lacks())
      tally.add(reason, "row", lost.counts.get(field)?.[codes.width] ?? 0, field);
  }

  /** The fields a row may lack, in the order they are tested, with what a report calls lacking each. */
  #lacks() {
    const { series } = this.spec;
    const places = series === undefined ? [this.category] : [this.category, series];
    // A field named twice (statistics of one field) is counted once, as first named.
    const fields = new Set<string>();
    return [
      ...places.map((field) => ["missing-category", field] as const),
      ...this.counted().map((field) => ["missing-value", field] as const),
    ].filter(([, field]) => !fields.has(field) && !!fields.add(field));
  }

  /**
   * The field a row of category code `c` and series code `s` lacks first:
   * its category, its series value, or a value it needs (`counted`);
   * undefined for a row lacking none.
   */
  protected missingField(row: number, c: number, s: number): string | undefined {
    if (c < 0) return this.category;
    if (s < 0) return this.spec.series!;
    const source = this.table;
    return this.counted().find((field) => !Number.isFinite(source.numbers(field as never)[row]!));
  }

  /**
   * What the shapes of `parts` leave out of their panel's rows
   * (model/omissions.ts): rows without a category, then without a series
   * value, then without a value (a precomputed box's first missing
   * statistic), but rows of series the legend hides; then on a log axis,
   * the rows of groups whose median is at or below zero, which it does
   * not place.
   */
  omissions(
    parts: readonly Series[],
    frame: Frame,
    tally: Tally,
    all: readonly Series[] = parts,
  ): void {
    if ((this.horizontal ? frame.x : frame.y).type === "log")
      for (const part of parts) {
        const summary = this.summaryOf(part);
        let unplaced = 0;
        for (let k = 0; k < part.length; k++) {
          const g = rowOf(part, k);
          if (!(summary.stats.median[g]! > 0)) unplaced += this.groupRows(summary, g);
        }
        tally.add("non-positive-log", "row", unplaced, this.value);
      }
    // Rows of a series hidden are not counted; those of none are.
    const summaries = new Set<Summary<G>>();
    for (const part of all) {
      const summary = this.#summaries.get(part.values);
      if (summary?.lost) summaries.add(summary);
    }
    if (summaries.size === 0) return;
    const { series } = this.spec;
    const names =
      series === undefined ? undefined : this.table.categories(series as never).dictionary;
    const owner = keyOwner(all[0]!.key);
    // Rows of no series code stay hidden with the mark whole.
    const shown = (s: number) =>
      owner === undefined ||
      (!names || s > names.length
        ? !frame.hidden.has(markKey(owner))
        : !frame.hidden.has(seriesKey(owner, names[s] ?? null)));
    const lacks = this.#lacks();
    for (const summary of summaries)
      for (const [reason, field] of lacks) {
        let lost = 0;
        summary.lost!.counts.get(field)?.forEach((count, s) => {
          if (count > 0 && shown(s)) lost += count;
        });
        tally.add(reason, "row", lost, field);
      }
  }

  /** Raw statistics; box plots may choose a different whisker rule. */
  protected groupStats(sorted: Sorted): BoxStats {
    return boxStats(sorted);
  }

  /** Builds the shared series and placement representation from summary columns. */
  protected buildSummary(
    first: Uint32Array,
    columns: Record<Stat, Float64Array>,
    groups: G[],
    rows: Uint32Array | undefined,
    keep: Keeps,
  ): Summary<G> {
    const source = this.table;
    const categories = source.categories(this.category as never);
    const series =
      this.spec.series !== undefined ? source.categories(this.spec.series as never) : undefined;
    // Groups of missing values (`keep`) are named null.
    const summary = table({
      category: category(
        Array.from(first, (row) => categories.dictionary[categories.codes[row]!] ?? null),
      ),
      group: category(
        Array.from(first, (row) => (series ? (series.dictionary[series.codes[row]!] ?? null) : "")),
      ),
      ...columns,
    }) as unknown as Table;
    const summaryRows = rowsOf(summary, undefined);
    const built: Summary<G> = {
      table: summary,
      stats: Object.fromEntries(
        STATS.map((stat) => [stat, summary.numbers(stat as never) as Float64Array]),
      ) as Record<Stat, Float64Array>,
      groups,
      first,
      split: new SeriesSplitter(
        () => summaryRows,
        undefined,
        ["median"],
        this.spec.series !== undefined ? "group" : undefined,
        this.spec.label ?? this.value,
      ),
      keep,
      rows,
    };
    this.#summaries.set(built.stats.median, built);
    return built;
  }

  /**
   * The shapes with a selection's rows in them: each group's shape dimmed,
   * and over it the shape of the group's values the selection holds, in the
   * whole's place, narrower (violins: inside the whole's outline instead).
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const { selected } = drawing;
    const followed = this.#following.of(frame.owner, selected, drawing.membership);
    const parts = series.map((s) => {
      if (s.length === 0) return s;
      const summary = this.summaryOf(s);
      // Facet panels' summaries are summarized again: their ranks would be one more array a panel.
      const part =
        followed && this.#wholes.get(summary.keep)?.summary === summary
          ? followed.followers.selectedSummary(
              this.#orderOf(summary),
              this.table.numbers(this.value as never),
              followed.membership,
              selected,
              this.selectionGrids(summary),
              (held, last: Summary<G> | undefined) =>
                this.#summarized(summary, held.values, held.weights, last && held.changed, last),
            )
          : this.#partOf(summary, selected);
      this.#selected.set(s, part);
      return this.#partSeries(s, part);
    });
    return [...drawing.dimmed(series), ...drawing.lit(parts)];
  }

  /**
   * A group's series and, while a highlight draws over each group the shape
   * of the values of it the selection holds (see `selectedGeometry`), the
   * series drawing those.
   */
  layers(s: Series, frame: Frame): Series[] {
    const part = frame.highlighted?.(this.table) && this.#selected.get(s);
    return part ? [s, this.#partSeries(s, part)] : [s];
  }

  /**
   * The series drawing `part`, the summary of a selection's values of
   * `s`'s groups: of `s`'s whole, as the highlight draws it, so it keeps
   * its slot among series side by side.
   */
  #partSeries(s: Series, part: Summary<G>): Series {
    const median = part.stats.median;
    const whole = s.whole ?? s;
    return this.horizontal
      ? { ...s, x: median, values: median, whole }
      : { ...s, y: median, values: median, whole };
  }

  /**
   * What to keep of the selected values of a group, ascending, whose whole
   * is `whole` of `n` values; `weights` are their weights on the whole's
   * grid where `selectionGrids` gave one.
   */
  protected abstract describeSelected(
    sorted: Sorted,
    stats: BoxStats,
    whole: G,
    n: number,
    weights?: Float64Array,
  ): G;

  readonly summaryBudget = SUMMARY_BUDGET;
  /**
   * Each row's rank (4 B a row of the table) and the rows in order (4 B a
   * row with a value), and a channel's bits and tree over them (8 B a word
   * of 32 ranks), kept once a store selection changes; violins' grids add
   * 12 B a point a group.
   */
  selectionIndexes(): number {
    const ranked = rowCount(this.rows());
    return 4 * this.table.length + 4 * ranked + 8 * Math.ceil(ranked / 32) + 12 * this.gridPoints();
  }

  /** The grid each group's selected values are weighed on as they change (violins' densities); none by default. */
  protected selectionGrids(_summary: Summary<G>): readonly (Grid | undefined)[] | undefined {
    return undefined;
  }

  /** The points of every group's grid (`selectionGrids`) in the whole summary; none by default. */
  protected gridPoints(): number {
    return 0;
  }

  /** How wide a series' shapes are drawn, as a fraction of their room: narrower for a selection's. */
  protected partWidth(s: Series): number {
    return this.summaryOf(s).whole ? PART : 1;
  }

  /**
   * The summary of the values of `summary`'s groups that `selected` holds,
   * group by group as the whole's: a pass over its rows in order, sorting
   * nothing, kept while the selection and the summary are the same.
   */
  #partOf(summary: Summary<G>, selected: Uint8Array): Summary<G> {
    let byWhole = this.#parts.get(selected);
    if (!byWhole) {
      byWhole = new WeakMap();
      this.#parts.set(selected, byWhole);
    }
    const known = byWhole.get(summary);
    if (known) return known;
    const { rows, starts } = this.#orderOf(summary);
    const values = this.table.numbers(this.value as never);
    let widest = 0;
    for (let g = 0; g + 1 < starts.length; g++)
      widest = Math.max(widest, starts[g + 1]! - starts[g]!);
    const buffer = new Float64Array(widest);
    const part = this.#summarized(summary, (g) => {
      let n = 0;
      for (let k = starts[g]!; k < starts[g + 1]!; k++) {
        const row = rows[k]!;
        if (selected[row] === 1) buffer[n++] = values[row]! + 0;
      }
      return buffer.slice(0, n);
    });
    byWhole.set(summary, part);
    return part;
  }

  /**
   * A summary of the selected values of `summary`'s groups, group by group
   * as the whole's: of group g's ascending values `valuesOf(g)`, with their
   * weights on its grid (`weightsOf`, for violins following a selection).
   * From `last` where given, only the groups `changed` holds are summarized
   * again: a selection followed by rank trees (rank-trees.ts'
   * `selectedSummary`), where k-th selected searches read each group's values.
   */
  #summarized(
    summary: Summary<G>,
    valuesOf: (g: number) => Sorted,
    weightsOf?: (g: number) => Float64Array | undefined,
    changed?: Uint8Array,
    last?: Summary<G>,
  ): Summary<G> {
    const [columns, groups] = this.#statistics(
      summary.first.length,
      valuesOf,
      (sorted, stats, g) =>
        this.describeSelected(
          sorted,
          stats,
          summary.groups[g]!,
          summary.stats.count[g]!,
          weightsOf?.(g),
        ),
      last && changed,
      last,
    );
    const part = this.buildSummary(summary.first, columns, groups, summary.rows, summary.keep);
    part.whole = summary;
    return part;
  }

  /**
   * The group of each table row, of those with a row each in `first`: one
   * past the last for a row counted in none, -1 for one of another group.
   */
  #groupOf(first: Uint32Array, keep: Keeps): (row: number) => number {
    const { category, series, width } = this.groupCodes(keep);
    const values = this.table.numbers(this.value as never);
    const groups = new Map<number, number>();
    first.forEach((row, g) => {
      groups.set(category(row) * width + series(row), g);
    });
    return (row) => {
      const c = category(row);
      const s = series(row);
      return c < 0 || s < 0 || !Number.isFinite(values[row]!)
        ? first.length
        : (groups.get(c * width + s) ?? -1);
    };
  }

  /**
   * A summary's rows with values, group by group, each group's ascending by
   * value: made once per summary (a sort of its rows, or a copy of those it
   * keeps as its table streams), so the summaries of selections of them
   * read their values in order.
   */
  #orderOf(summary: Summary<G>): Order {
    const known = this.#orders.get(summary);
    if (known) return known;
    const { table } = this;
    const { rows, starts, first } =
      summary.order ??
      new ValueOrder(
        this.#grouped(summary.keep, summary.rows),
        table.numbers(this.value as never),
        summary.rows,
      );
    const order = {
      rows: rows.slice(0, starts[first.length]),
      starts: Int32Array.from(starts.subarray(0, first.length + 1)),
      version: table.version,
    };
    this.#orders.set(summary, order);
    return order;
  }

  /**
   * While a selection is drawn, how many of a group's values it holds, and
   * their median and quartiles, for tooltips; "" otherwise.
   */
  protected selectedText(series: Series, row: number, f: (value: number) => string): string {
    const part = this.#selected.get(series);
    if (!part) return "";
    const { count, median, q1, q3 } = part.stats;
    const [n, all] = [count[row]!, this.summaryOf(series).stats.count[row]!];
    const held = `; ${n} of ${all} ${all === 1 ? "value" : "values"} selected`;
    return n > 0
      ? `${held}, median ${f(median[row]!)}, quartiles ${f(q1[row]!)} to ${f(q3[row]!)}`
      : held;
  }

  /**
   * Facet panels' summaries, one per panel of `rows`: kept while the table
   * and the panels' rows are the same, so redrawing sorts nothing again.
   */
  #panelSummaries(rows: readonly Uint32Array[], keep: Keeps): Summary<G>[] {
    const { revision } = this.rows();
    const key = rows[0]!;
    let byKeep = this.#panels.get(key);
    if (!byKeep) {
      byKeep = new Map();
      this.#panels.set(key, byKeep);
    }
    const cached = byKeep.get(keep);
    if (
      cached?.revision === revision &&
      cached.rows.length === rows.length &&
      cached.rows.every((r, p) => r === rows[p])
    )
      return cached.summaries;
    const summaries = rows.map((panel) => this.summarizeRows(keep, panel));
    this.compareGroups(summaries);
    byKeep.set(keep, { revision, rows, summaries });
    return summaries;
  }

  /**
   * Each row's band on the chart's category axis, from the band of a table
   * row of its group (`bands`): a summary-sized array, kept per summary and
   * band indices, so panels read the chart's mapping rather than make their own.
   */
  #placed(summary: Summary<G>, bands: Int32Array): Int32Array {
    let byBands = this.#positions.get(summary);
    if (!byBands) {
      byBands = new WeakMap();
      this.#positions.set(summary, byBands);
    }
    let positions = byBands.get(bands);
    if (!positions) {
      positions = Int32Array.from(summary.first, (row) => bands[row]!);
      byBands.set(bands, positions);
    }
    return positions;
  }

  /** Each table row's band index on the chart's category axis. */
  #bands(bands: Bands, context: BandContext): Int32Array {
    const keys = (this.horizontal ? bands.y : bands.x)?.keys ?? NO_KEYS;
    return bandIndices(this.rows(), this.category, this.horizontal ? "y" : "x", keys, context);
  }

  /**
   * The series values one chart's summary has groups of, in its order: by
   * the first category each has values in, as its summary lists them, and
   * null, the missing value's series where `keep` keeps it, after them all.
   * A pass over the mark's rows per revision, with nothing summarized.
   */
  protected rosterIds(keep: Keeps = this.#kept): readonly (string | null)[] {
    const rows = this.rows();
    const known = this.#rosters.get(keep);
    if (known?.rows === rows) return known.ids;
    let ids: (string | null)[] = ["median"];
    if (this.spec.series !== undefined) {
      const codes = this.groupCodes(keep);
      const { dictionary } = rows.table.categories(this.spec.series as never);
      // Codes past the dictionary's: its missing value's series.
      const first = new Float64Array(codes.width).fill(Infinity);
      for (let k = 0; k < rowCount(rows); k++) {
        const row = rowAt(rows, k);
        const c = codes.category(row);
        const s = codes.series(row);
        if (c >= 0 && s >= 0 && this.acceptsRow(row) && c < first[s]!) first[s] = c;
      }
      const order = Array.from(first.keys()).filter((s) => first[s]! < Infinity);
      const missing = dictionary.length;
      ids = order
        .sort((a, b) => +(a === missing) - +(b === missing) || first[a]! - first[b]! || a - b)
        .map((s) => dictionary[s] ?? null);
    }
    this.#rosters.set(keep, { rows, ids });
    return ids;
  }

  protected acceptsRow(row: number): boolean {
    return Number.isFinite(this.table.numbers(this.value as never)[row]!);
  }

  channelKind(axis: "x" | "y") {
    return axis === (this.horizontal ? "y" : "x")
      ? "category"
      : this.table.kind(this.value as never);
  }

  bands(axis: "x" | "y", context: BandContext): BandList | undefined {
    // Rows missing a category have a shape, and a band, where the displays keep them.
    return axis === (this.horizontal ? "y" : "x")
      ? fieldBands(this.rows(), this.category, context)
      : undefined;
  }

  series(
    key: MarkKey,
    palette: Palette,
    _hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
    split = false,
  ): Series[] {
    const keep = this.keeps(context);
    // Facets summarize each panel's rows (summarizePanels).
    if (split) {
      // A name of parts is the series' label until the feature compiler names it.
      const label = (this.spec.label as string | undefined) ?? this.value;
      return this.rosterIds(keep).map((name) => {
        const id = seriesKey(key, name);
        const series = this.spec.series === undefined ? label : name;
        const color = palette(id, series, this.spec.fill);
        const own = painted(context.paint, this.spec.fill, `${this.spec.type} fill`);
        const s = this.#series(
          id,
          series ?? MISSING_TEXT,
          own ?? color,
          NO_ROWS,
          NO_ROWS,
          NO_ROWS,
          0,
        );
        return series === null ? { ...s, missing: true } : s;
      });
    }
    const summary = this.wholeSummary(keep);
    const positions = this.#placed(summary, this.#bands(bands, context));
    const series = buildSeries(
      summary.table,
      summary.split.sourcesKeeping(keep.series),
      positions,
      key,
      palette,
      this.spec.fill,
    );
    // Series are built with positions on x; horizontal shapes swap them onto y.
    if (this.horizontal) for (const s of series) [s.x, s.y] = [s.y, s.x];
    return this.drawnSeries(series);
  }

  /**
   * Each panel's shapes, one series per series of `roster`, from the
   * statistics of the panel's rows; a series with no group in a panel has
   * no shapes there, but keeps its slot.
   */
  summarizePanels(
    roster: readonly Series[],
    rows: readonly Uint32Array[],
    _xGroupOf: readonly number[],
    _hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
  ): Series[][] {
    const keep = this.keeps(context);
    const ids = this.rosterIds(keep);
    const indices = this.#bands(bands, context);
    return this.#panelSummaries(rows, keep).map((summary) => {
      const positions = this.#placed(summary, indices);
      const median = summary.stats.median;
      const sources = new Map(
        summary.split.sourcesKeeping(keep.series).map((source) => [source.id, source]),
      );
      const series = roster.map(({ key, label, color, write, fields, about }, i) => {
        // Without a series field, the one series has every summary row.
        const found = sources.get(ids[i]!);
        const length = found ? (found.rows?.length ?? median.length) : 0;
        const rows = found ? found.rows : NO_ROWS;
        // Written as the whole series is: through its value field's display.
        return {
          ...this.#series(key, label, color, positions, median, rows, length),
          write,
          fields,
          about,
        };
      });
      return this.drawnSeries(series);
    });
  }

  /**
   * A series of `length` summary rows (`rows`, or the first), at
   * `positions` along the category axis, with `median` values.
   */
  #series(
    key: string,
    label: string,
    color: string,
    positions: NumericArray,
    median: NumericArray,
    rows: Uint32Array | undefined,
    length: number,
  ): Series {
    const [x, y] = this.horizontal ? [median, positions] : [positions, median];
    return {
      key,
      label,
      color,
      x,
      y,
      y0: undefined,
      values: median,
      field: undefined,
      range: false,
      rows,
      length,
      sorted: false,
    };
  }

  #valueExtent(series: readonly Series[], log: boolean) {
    let min = Infinity;
    let max = -Infinity;
    const add = (...values: number[]) => {
      for (const value of values) {
        if (!Number.isFinite(value) || (log && !(value > 0))) continue;
        if (value < min) min = value;
        if (value > max) max = value;
      }
    };
    for (const s of series) {
      if (s.length === 0) continue;
      const summary = this.summaryOf(s);
      for (let k = 0; k < s.length; k++) this.drawnValues(summary, rowOf(s, k), add);
    }
    return min <= max ? ([min, max] as const) : undefined;
  }

  xExtent(series: readonly Series[], log: boolean) {
    return this.horizontal ? this.#valueExtent(series, log) : undefined;
  }

  yExtent(series: readonly Series[], _x0: number, _x1: number, log: boolean) {
    return this.horizontal ? undefined : this.#valueExtent(series, log);
  }

  /**
   * Where each visible series' shapes go in their slots, as geometry draws
   * them: side by side when several series share a category, as grouped
   * bars are, at their field's values' places, in the mark's share of the
   * band beside other marks' (see band-slots.ts).
   */
  protected placements(series: readonly Series[], frame: Frame): Map<Series, Placement> {
    // Drawn so, no selection is drawn with the series.
    for (const s of series) this.#selected.delete(s);
    const out = new Map<Series, Placement>();
    for (const s of series) if (!frame.hidden.has(s.key)) out.set(s, this.placement(s, frame));
    return out;
  }

  /** Where a series' shapes go in their slots, as its panel's marks share the bands. */
  placement(s: Series, frame: Frame): Placement {
    const { center, width } = bandShare(
      this,
      s,
      frame,
      this.horizontal ? (frame.y.bandwidth ?? 0) : (frame.x.bandwidth ?? 0),
    );
    return { offset: center, share: width };
  }

  /** The groups of a series with a place on the category axis, and their pixels there. */
  protected *placed(s: Series, frame: Frame): Generator<readonly [row: number, center: number]> {
    const along = this.horizontal ? frame.y : frame.x;
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      // A panel's own categories are read at their places.
      const position = placeAt(s, this.horizontal ? "y" : "x", row);
      const center = position < 0 ? Number.NaN : along.map(position);
      if (Number.isFinite(center)) yield [row, center];
    }
  }

  /** Where a group's shape is drawn, off its category's center, for inspection. */
  displace(s: Series, _row: number, frame: Frame): readonly [number, number] {
    const { offset } = this.placement(s, frame);
    return this.horizontal ? [0, offset] : [offset, 0];
  }

  /**
   * Its shapes are found as drawn, a selection's over the whole's; named by
   * their category (and, with a series field, their series' value)
   * (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.distribution(this, drawn, query);
  }

  /**
   * A dot painted on a group's shape, which can reach past the rest of it:
   * its pixel across the value axis and its radius (a violin's median).
   */
  paintedDot?(s: Series, row: number, frame: Frame): readonly [number, number] | undefined;

  /**
   * How many pixels past the least and greatest value of its span (`span`)
   * a group's shape is painted, a pixel of strokes unless more, and how far
   * out from its center it is painted however narrow its slot (outlier
   * dots' radius, half a violin's inner box; 0 for nothing).
   */
  paintedPast(_s: Series, _row: number, _frame: Frame): readonly [number, number, number] {
    return [1, 1, 0];
  }

  /**
   * How far a pixel is from what `clip` keeps of the shape drawn for
   * `row`, for shapes their span overstates (violins): from its strokes and
   * glyphs painted over its fills (an outline, a whisker, a median's dot),
   * and from its fills.
   */
  shapeDistance?(
    s: Series,
    row: number,
    px: number,
    py: number,
    frame: Frame,
    clip: Readonly<Rect>,
  ): readonly [number, number];

  /**
   * Where `row`'s shape is drawn: its center and half its width along the
   * category axis, and its least and greatest pixel across (infinite where
   * none of its values can be drawn); undefined where it is not drawn.
   */
  extent(
    s: Series,
    row: number,
    frame: Frame,
    { offset, share }: { offset: number; share: number },
  ): readonly [center: number, half: number, low: number, high: number] | undefined {
    const horizontal = this.horizontal;
    const across = horizontal ? frame.x : frame.y;
    // A panel's own categories are read at their places.
    const position = placeAt(s, horizontal ? "y" : "x", row);
    if (position < 0 || !this.shows(s, row)) return undefined;
    const ends = this.span(s, row)
      .map((value) => across.map(value))
      .filter(Number.isFinite);
    let low = Math.min(...ends);
    let high = Math.max(...ends);
    if (ends.length < 2) {
      // A log axis can omit one extreme but still show the rest of a shape.
      // Bound what it draws, which the other extreme may be in none of.
      [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      this.drawnValues(this.summaryOf(s), row, (...values) => {
        const pixels = values.map((value) => across.map(value));
        if (!pixels.every(Number.isFinite)) return;
        low = Math.min(low, ...pixels);
        high = Math.max(high, ...pixels);
      });
    }
    const center = (horizontal ? frame.y : frame.x).map(position) + offset;
    // A selection's shapes are drawn narrower (`partWidth`).
    return [center, (share * this.width * this.partWidth(s)) / 2, low, high];
  }

  /**
   * The shape under a pixel (within its width and its span of values), or
   * else the nearest one by its median.
   */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    const horizontal = this.horizontal;
    const across = horizontal ? frame.x : frame.y;
    const [pa, pc] = horizontal ? [py, px] : [px, py];
    let best: Hit | undefined;
    for (const s of series) {
      if (s.length === 0 || frame.hidden.has(s.key)) continue;
      const placement = this.placement(s, frame);
      const { median } = this.summaryOf(s).stats;
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        const extent = this.extent(s, row, frame, placement);
        if (!extent) continue;
        const [center, half, low, high] = extent;
        const inside = Math.abs(pa - center) <= half && pc >= low && pc <= high;
        const distance = inside ? 0 : Math.hypot(pa - center, pc - across.map(median[row]!));
        if (Number.isFinite(distance) && distance < (best?.distance ?? Infinity))
          best = { series: s, position: k, distance };
      }
    }
    return best;
  }

  /**
   * The position of the shape counting each row (see `Mark.summaries`):
   * its group's. (A precomputed box plot's box is its one row: see
   * `BoxPlotMark`.)
   */
  summaries(series: Series): (row: number) => number {
    const summary = this.summaryOf(series);
    const groupOf = this.#groupOf(summary.first, summary.keep);
    const positions = new Map<number, number>();
    for (let k = 0; k < series.length; k++) positions.set(rowOf(series, k), k);
    return (row) => positions.get(groupOf(row)) ?? -1;
  }

  /** Inspection skips categories without values. */
  shows(series: Series, row: number): boolean {
    return Number.isFinite(this.summaryOf(series).stats.median[row]!);
  }

  /**
   * The number of shapes and the range of their medians, over a series'
   * parts in every panel, each read with its own summary.
   */
  summarize(parts: readonly Series[], name: string, { format }: SummaryContext): string {
    const f = this.valueFormat(parts[0], format);
    // Categories as their field's display writes them.
    const category = parts[0]?.fields?.of(this.table, this.category)?.writer();
    let count = 0;
    // The lowest and highest medians, and their categories.
    let lowest: [number, string] | undefined;
    let highest: [number, string] | undefined;
    for (const part of parts) {
      if (part.length === 0) continue;
      const summary = this.summaryOf(part);
      const { median } = summary.stats;
      const labels = summary.table.categories("category" as never);
      for (let k = 0; k < part.length; k++) {
        const row = rowOf(part, k);
        const value = median[row]!;
        if (!Number.isFinite(value)) continue;
        count++;
        // The missing category's group is named null, which its display writes.
        const label = () => {
          const raw = labels.dictionary[labels.codes[row]!] ?? null;
          return category ? category(raw) : (raw ?? MISSING_TEXT);
        };
        if (!lowest || value < lowest[0]) lowest = [value, label()];
        if (!highest || value > highest[0]) highest = [value, label()];
      }
    }
    const [one, many] = this.noun;
    if (!lowest || !highest) return `${name}: no ${many}`;
    return `${name}: ${count} ${count === 1 ? one : many}, medians from ${f(lowest[0])} (${lowest[1]}) to ${f(highest[0])} (${highest[1]})`;
  }
}
