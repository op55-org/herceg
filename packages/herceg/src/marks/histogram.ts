import {
  type AxisBins,
  type BinRange,
  binEdges,
  binOf,
  binsOn,
  checkBins,
  evenBinOf,
  evenStep,
  finiteRange,
  NO_BINS,
  NO_RANGE,
  valuesFrom,
} from "../data/bins.ts";
import type { NumericArray } from "../data/column.ts";
import type { MarkData, RowView, SchemaIn } from "../data/row-view.ts";
import type { CategoryField, NumberField, NumericField, Schema, Table } from "../data/table.ts";
import { areaDrawing } from "../draw/area.ts";
import { lineDrawing } from "../draw/line.ts";
import { rectDrawing } from "../draw/rect.ts";
import { formatNumber } from "../format/format.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { Tally } from "../model/omissions.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { HISTOGRAM_NAMES } from "../options/names.ts";
import { made } from "../options/refuse.ts";
import type { PositionScale } from "../scale/scale.ts";
import { calendarEdges } from "../scale/time.ts";
import {
  type AreaGeometry,
  type Geometry,
  type LineGeometry,
  MOVING_BARS,
  type RectGeometry,
} from "../scene/scene.ts";
import type {
  BinMeasure,
  BinSpec,
  Clip,
  Frozen,
  Histogram1DSpec,
  Histogram2DSpec,
  HistogramSpec,
} from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { markOf, settleRamp, sourceOf, specOf } from "./build.ts";
import { colored } from "./colored.ts";
import { dataOptions } from "./data-options.ts";
import { BandShares, STILL } from "./dodge.ts";
import type { DrawnMark, PartBuilders } from "./drawn.ts";
import type { CssColor, SeriesName } from "./encoding.ts";
import { after, fieldName, fieldWriter } from "./field-text.ts";
import { markKey } from "./hidden.ts";
import { histogramFormError } from "./histogram-input.ts";
import {
  axisKey,
  Binnings,
  binGroup,
  Histogram2DMark,
  type Histogram2DOptions,
  leastOn,
  weighed,
} from "./histogram2d.ts";
import {
  type AxisFormat,
  type BandContext,
  CATEGORY,
  type Frame,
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
  rowBuffer,
  type SelectionDrawing,
  SeriesSplitter,
  type SummaryContext,
  seriesKey,
  type TableMark,
  type TimeSettings,
} from "./mark.ts";
import { type MarkRows, rowAt, rowCount } from "./rows.ts";
import { RowsMark } from "./rows-mark.ts";
import type { CountedParts } from "./selected-counts.ts";
import type { Series } from "./series.ts";
import { stackInspection } from "./stack-offset.ts";
import { countedBytes, SUMMARY_BUDGET } from "./summary-budget.ts";
import { type Followed, Following } from "./summary-following.ts";
import { inNoPanel } from "./summary-losses.ts";
import { BIN_MEASURES, type SummaryTooltip, summaryInput } from "./summary-tooltip.ts";
import type { ItemReader } from "./tooltip-fields.ts";

interface HistogramStyle<S extends Schema> extends SelectionLooks {
  /**
   * Approximate bin count (on a log axis, a round number of bins to the
   * decade), fixed width/start, or exact finite increasing edges (2–1001).
   */
  bins?: BinSpec;
  /** Category field: one histogram per value. */
  series?: CategoryField<S>;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * shape, as `fill` sets it.
   */
  color?: CategoryField<S> | CssColor;
  /** A number field each row counts as, in place of 1; rows missing a weight, or with a negative one, are not counted. */
  weight?: NumberField<S>;
  /**
   * Counts (default), frequency (counts per unit of the binned axis),
   * probability, percent, or probability density per unit of the binned axis.
   */
  normalize?: "count" | "frequency" | "probability" | "percent" | "density";
  /** Weight normalized series by their share of finite values, including values outside bins. */
  commonNorm?: boolean;
  /** Accumulate bins per series; cumulative density integrates bin widths. */
  cumulative?: boolean;
  /**
   * "bars" (default); "step", an area whose top steps across each bin; or
   * "poly", an area through the bins' centers.
   */
  element?: "bars" | "step" | "poly";
  fill?: string;
  /**
   * Bars: 1, or 0.5 for several overlaid series. Steps and polygons: 0.75,
   * or 0.25 overlaid.
   */
  fillOpacity?: number;
  /** The share of its bin each bar takes, centered, from above 0 to 1; by default a pixel less. */
  shrink?: number;
  /** Bars' edges in their series' color; with `fillOpacity: 0`, bars drawn as outlines only. */
  outline?: boolean;
  label?: SeriesName<S>;
  tooltip?: SummaryTooltip<S, BinMeasure>;
  /** Draw all rows in every facet panel instead of counting that panel's rows. */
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
  /** The subplot to draw in, or "*" for every panel. */
  panel?: string;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
  colors?: never;
  colorDomain?: never;
  colorMidpoint?: never;
  colorType?: never;
}

/**
 * One number or time field, `x` for vertical bars or `y` for horizontal
 * bars; or both, for a 2D histogram's cells.
 */
export type HistogramOptions<S extends Schema> = Histogram1DOptions<S> | Histogram2DOptions<S>;

/** Exactly one number or time field: x for vertical bars, y for horizontal bars. */
export type Histogram1DOptions<S extends Schema> = HistogramStyle<S> &
  (
    | { x: NumericField<S>; y?: never; axis?: MarkAxis }
    | { y: NumericField<S>; x?: never; axis?: "left" }
  ) &
  // "fill" stacks series as shares of each bin.
  ({ stack?: boolean | "fill"; dodge?: false } | { stack?: false; dodge?: boolean });

/** Pixels left between neighboring bars when bins are wide enough. */
const GAP = 1;

/** What a series without rows counted. */
const NOTHING: Counted = {
  counts: NO_BINS,
  total: 0,
  size: 0,
  inBins: 0,
  finite: 0,
  missing: 0,
  unweighted: 0,
  negative: 0,
  unplaced: 0,
  ungrouped: { count: 0 },
  rows: new Uint32Array(0),
  code: -1,
};

/**
 * What one series counted: per bin and in all (weights, with a `weight`
 * field), how many rows it has and how many of them the bins hold, and
 * what its finite values count for.
 */
interface Counted {
  counts: Float64Array;
  total: number;
  size: number;
  inBins: number;
  finite: number;
  /**
   * Rows left out (model/omissions.ts): without a value, then without a
   * place on a log axis, then without a weight, or of a negative one.
   */
  missing: number;
  unplaced: number;
  unweighted: number;
  negative: number;
  /** The rows without a series value of those counted with it, in no series (one object for all of them). */
  ungrouped: { count: number };
  /** The rows it counted (every row of the table when undefined) of its series code (any, -1). */
  rows: Uint32Array | undefined;
  code: number;
}

/** What a series' rows in each bin hold of a selection: their count and weight, and every row's count. */
interface Picked {
  rows: Float64Array;
  weights: Float64Array;
  all: Float64Array | NumericArray;
}

/** Each series' counts of a selection's rows, by membership, then by the series' counts. */
const picks = new WeakMap<Uint8Array, WeakMap<Float64Array, Picked>>();

/** The edges a series was counted in, and what it counted. */
interface Bins extends Counted {
  edges: Float64Array;
}

/** Bins, and what each series source counted in them. */
interface Binned extends AxisBins {
  /** By series source, in order. */
  counted: Counted[];
  /** Rows without a series value (see `Counted.ungrouped`). */
  ungrouped: { count: number };
}

/** The series a split histogram lists (null: the missing category's), and each one's series code. */
interface Present {
  sources: { id: string | null; label: string }[];
  codes: number[];
}

/** A facet split's counts: each binned axis group's bins and each panel's counts, as of what they were made from. */
interface PanelCounts {
  revision: string;
  /** The axis counted for (`axisKey`). */
  axis: string;
  /** Whether rows missing the series field's category were counted as a series of their own. */
  keep: boolean;
  /** The panels' rows, and the binned axis group of each. */
  rows: readonly Uint32Array[];
  groups: string;
  /** Per binned axis group. */
  bins: AxisBins[];
  /** Per panel, by series code (0 without a series field), for codes with rows there. */
  counted: Map<number, Counted>[];
  /** Per panel, its rows without a series value (see `Counted.ungrouped`). */
  ungrouped: { count: number }[];
}

/**
 * Bars counting how many values fall in each bin of x or y. Bins are shared
 * by every series and computed from all of the field's values: round edges
 * (multiples of 1, 2, or 5 times a power of ten, calendar intervals for
 * times, or equal ratios on a log axis), each bin holding values from its
 * left edge up to its right one, the last also its right edge. Series reads
 * the bars, with bin centers as positions, so tooltips report a bin's range
 * and its count. Split by facets, each panel counts its own rows, in bins
 * chosen from the rows of the panels sharing its binned axis scale.
 */
export class HistogramMark
  extends RowsMark<Histogram1DSpec>
  implements Mark<Frozen<Histogram1DSpec>>
{
  readonly identity: MarkSources;
  readonly tooltip: "x" | "y";
  readonly readsLog: readonly ("x" | "y")[];
  readonly formatInspection?: typeof stackInspection;
  readonly summarizes = "counts";
  readonly inNoPanel = inNoPanel;
  readonly zero: "x" | "y";
  readonly #horizontal: boolean;
  readonly #field: string;
  readonly #explicit: Float64Array | undefined;
  /** With `dodge`, each series' share of the bins. */
  readonly #shares: BandShares | undefined;
  readonly #split: SeriesSplitter;
  /**
   * One chart's bins per axis they are counted for (`axisKey`), as of the
   * mark's rows and whether the missing category has a series (`keep`).
   */
  #binned = new Map<string, Binned & { rows: MarkRows; keep: boolean }>();
  /** The series a split histogram lists, as of the mark's rows and `keep` (see `#present`). */
  #seriesPresent: ({ rows: MarkRows; keep: boolean } & Present) | undefined;
  /** Facet splits' counts, by their first panel's rows: charts split rows apart. */
  #panels = new WeakMap<Uint32Array, PanelCounts>();
  /**
   * The bins each series was counted in, for its drawing, tooltips, and
   * summary, by its values, which only it holds.
   */
  #bins = new WeakMap<NumericArray, Bins>();
  /** What each series drawn highlighted holds of the selection, for its tooltips. */
  readonly #selected = new WeakMap<Series, Picked>();
  /** The bins of every series counted with a series' counts, by its counts (see `#collect`). */
  #sets = new WeakMap<Float64Array, CountedParts>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();
  /** The bin each rectangle of a geometry drawn is (see `partOf`). */
  readonly #drawnBins = new WeakMap<Geometry, Uint32Array>();
  /** Each panel's edges, for what bins group by (see `groupsOf`). */
  #binnings = new Binnings<Float64Array>();
  /** How many rows each bin of a weighted series has, by the series' counts. */
  #binnedRows = new WeakMap<NumericArray, NumericArray>();
  /**
   * For parts of steps and polygons (a selection's, and the rest of the
   * bars), by their tops: the bins where they have no height, which their
   * outline leaves out.
   */
  readonly #flats = new WeakMap<NumericArray, Uint8Array>();

  constructor(input: Histogram1DSpec, table: Table<Schema>, view?: RowView) {
    const read = colored(input, table, "fill");
    super(summaryInput(read, BIN_MEASURES, [input.y ?? input.x, read.series]), table, view);
    const spec = this.spec;
    const problem = histogramFormError(spec);
    if (problem) throw new TypeError(problem);
    this.#horizontal = spec.y !== undefined;
    this.#field = (spec.y ?? spec.x)!;
    this.tooltip = this.#horizontal ? "y" : "x";
    this.readsLog = [this.tooltip];
    if (spec.stack === "fill") this.formatInspection = stackInspection;
    this.zero = this.#horizontal ? "x" : "y";
    requireField(table, this.#field, NUMERIC, `histogram ${this.tooltip}`);
    if (spec.series !== undefined) requireField(table, spec.series, CATEGORY, "histogram series");
    if (spec.weight !== undefined) requireField(table, spec.weight, ["number"], "histogram weight");
    const { bins } = spec;
    if (bins !== undefined) checkBins(bins, "histogram bins");
    if (Array.isArray(bins)) this.#explicit = Float64Array.from(bins);
    this.#split = new SeriesSplitter(
      () => this.rows(),
      undefined,
      [this.#field],
      spec.series,
      spec.label,
    );
    this.identity = { field: spec.series, values: [this.#field] };
    if (spec.dodge) this.#shares = new BandShares();
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.inheritRows(last);
    this.#split.inherit(last.#split);
    this.#binned = last.#binned;
    this.#seriesPresent = last.#seriesPresent;
    this.#panels = last.#panels;
    this.#bins = last.#bins;
    this.#sets = last.#sets;
    this.#binnings = last.#binnings;
    this.#binnedRows = last.#binnedRows;
  }

  channelKind(axis: "x" | "y") {
    return axis === this.tooltip ? this.table.kind(this.#field) : "number";
  }

  series(
    key: MarkKey,
    palette: Palette,
    hidden: ReadonlySet<string>,
    _bands: unknown,
    context: BandContext,
    split = false,
  ): Series[] {
    const keep = this.#keeps(context);
    // Facets count each panel's rows (summarizePanels), so need no rows by series.
    const sources = split ? this.#present(keep).sources : this.#split.sourcesKeeping(keep);
    const roster = sources.map((source) => {
      const id = seriesKey(key, source.id);
      const missing = source.id === null;
      const color = palette(id, missing ? null : source.label, this.spec.fill);
      const own = painted(context.paint, this.spec.fill, "histogram fill");
      return { key: id, label: source.label, color: own ?? color, missing };
    });
    if (split) return roster.map((entry) => withoutBins(entry));
    const binned = this.#binsIn(context, this.#least(context), keep);
    return this.#bars(roster, binned, binned.counted, hidden, binned.ungrouped);
  }

  /** Each panel's bars: its rows counted in the bins of its binned axis' panels. */
  summarizePanels(
    roster: readonly Series[],
    rows: readonly Uint32Array[],
    xGroupOf: readonly number[],
    hidden: ReadonlySet<string>,
    _bands: unknown,
    context: BandContext,
    yGroupOf: readonly number[] = xGroupOf,
  ): Series[][] {
    const groupOf = this.#horizontal ? yGroupOf : xGroupOf;
    const keep = this.#keeps(context);
    const { bins, counted, ungrouped } = this.#panelCounts(
      rows,
      groupOf,
      context,
      this.#least(context),
      keep,
    );
    const { codes } = this.#present(keep);
    return rows.map((_, p) => {
      const found = codes.map((code) => counted[p]!.get(code));
      const bars = this.#bars(roster, bins[groupOf[p]!]!, found, hidden, ungrouped[p]!);
      for (const s of bars) s.fields = context.features?.fields;
      return bars;
    });
  }

  /**
   * The roster's bars over the bins between `edges`: each series'
   * counts (`counted`, in order), measured as `normalize` says over its
   * own, and stacked on the visible series before it. A series without
   * rows here has no bars, but holds the count of rows without a series
   * value (`ungrouped`) as the others do.
   */
  #bars(
    roster: readonly Pick<Series, "key" | "label" | "color" | "missing">[],
    { edges, centers }: AxisBins,
    counted: readonly (Counted | undefined)[],
    hidden: ReadonlySet<string>,
    ungrouped: { count: number },
  ): Series[] {
    const bins = centers.length;
    const { stack } = this.spec;
    const all = counted.reduce((sum, s) => sum + (s?.finite ?? 0), 0);
    const measures = counted.map((found) => found && this.#measure(found, edges, all));
    // Stacked series sit on the visible ones before them; filled stacks
    // divide each bin among the visible series.
    const base = stack ? new Float64Array(bins) : undefined;
    let whole: Float64Array | undefined;
    if (stack === "fill") {
      whole = new Float64Array(bins);
      measures.forEach((values, i) => {
        if (!values || hidden.has(roster[i]!.key)) return;
        for (let b = 0; b < bins; b++) whole![b]! += values[b]!;
      });
    }
    return roster.map((entry, i) => {
      const found = counted[i];
      const measured = measures[i];
      if (!found || !measured) {
        const empty = withoutBins(entry);
        this.#bins.set(empty.values, { edges, ...NOTHING, ungrouped });
        return empty;
      }
      // Filled stacks measure each series' share of its bin; bins of nothing hold no share.
      const values = whole
        ? Float64Array.from(measured, (value, b) =>
            whole[b]! > 0 ? value / whole[b]! : Number.NaN,
          )
        : measured;
      let y = values;
      let y0: Float64Array | undefined;
      if (base) {
        y0 = Float64Array.from(base);
        y = Float64Array.from(values, (value, b) => value + y0![b]!);
        if (!hidden.has(entry.key)) base.set(y);
      }
      this.#bins.set(values, { edges, ...found });
      // A literal like other marks' series, so code reading series sees one shape.
      return {
        key: entry.key,
        label: entry.label,
        color: entry.color,
        missing: entry.missing,
        x: this.#horizontal ? y : centers,
        y: this.#horizontal ? centers : y,
        x0: this.#horizontal ? y0 : undefined,
        y0: this.#horizontal ? undefined : y0,
        values,
        field: undefined,
        range: false,
        rows: undefined,
        length: bins,
        // Bins are in order along the axis they lie on.
        sorted: !this.#horizontal,
        ySorted: this.#horizontal,
      };
    });
  }

  /**
   * What a series' bars measure, bin by bin, as `normalize` says over its
   * own counts, weighted by its share of `all` the finite values with
   * `commonNorm`. Cumulative densities are probabilities, and cumulative
   * frequencies counts, as Seaborn's are.
   */
  #measure(found: Counted, edges: Float64Array, all: number): Float64Array {
    const { counts, total } = found;
    const { cumulative, commonNorm, normalize = "count" } = this.spec;
    const bins = counts.length;
    const values = new Float64Array(bins);
    const share = commonNorm && normalize !== "count" ? (all === 0 ? 0 : found.finite / all) : 1;
    const raw = normalize === "count" || normalize === "frequency";
    const perWidth = !cumulative && (normalize === "density" || normalize === "frequency");
    let accumulated = 0;
    for (let b = 0; b < bins; b++) {
      accumulated += counts[b]!;
      const count = cumulative ? accumulated : counts[b]!;
      let height = raw ? count : total === 0 ? 0 : count / total;
      if (normalize === "percent") height *= 100;
      if (perWidth) {
        const width = edges[b + 1]! - edges[b]!;
        height =
          this.#explicit && !Number.isFinite(width)
            ? height / (edges[b + 1]! / 2 - edges[b]! / 2) / 2
            : height / width;
      }
      values[b] = height * share;
    }
    return values;
  }

  xExtent(series: readonly Series[], log: boolean) {
    return this.#horizontal
      ? this.#measureExtent(series, -Infinity, Infinity, log)
      : this.#edgeExtent(series);
  }

  #edgeExtent(series: readonly Series[]) {
    let lo = Infinity;
    let hi = -Infinity;
    // Series of panels with binned axis scales of their own may have other bins.
    for (const s of series) {
      if (s.length === 0) continue;
      const { edges } = this.#binsOf(s);
      lo = Math.min(lo, edges[0]!);
      hi = Math.max(hi, edges[edges.length - 1]!);
    }
    return lo <= hi ? ([lo, hi] as const) : undefined;
  }

  yExtent(series: readonly Series[], x0: number, x1: number, log: boolean) {
    return this.#horizontal ? this.#edgeExtent(series) : this.#measureExtent(series, x0, x1, log);
  }

  #measureExtent(series: readonly Series[], x0: number, x1: number, log: boolean) {
    const lo = Math.min(x0, x1);
    const hi = Math.max(x0, x1);
    let min = Infinity;
    let max = -Infinity;
    for (const s of series) {
      const { edges } = this.#binsOf(s);
      const ends = this.#horizontal ? s.x : s.y;
      const bases = this.#horizontal ? s.x0 : s.y0;
      for (let i = 0; i < s.length; i++) {
        // Bins reaching into the view.
        if (!(edges[i + 1]! >= lo && edges[i]! <= hi)) continue;
        for (const value of [ends[i]!, bases ? bases[i]! : 0]) {
          if (!Number.isFinite(value) || (log && !(value > 0))) continue;
          if (value < min) min = value;
          if (value > max) max = value;
        }
      }
    }
    return min <= max ? ([min, max] as const) : undefined;
  }

  geometry(
    series: readonly Series[],
    frame: Frame,
  ): (RectGeometry | AreaGeometry | LineGeometry)[] {
    // Drawn so, no selection is drawn with the series.
    for (const s of series) this.#selected.delete(s);
    // Dodged series keep their room in panels where they have no rows, as grouped bars do.
    const visible = series.filter((s) => !frame.hidden.has(s.key));
    // Overlaid series show through each other.
    const overlaid = visible.length > 1 && !this.spec.stack && !this.spec.dodge;
    const element = this.spec.element ?? "bars";
    if (element !== "bars") {
      const opacity = this.spec.fillOpacity ?? (overlaid ? 0.25 : 0.75);
      return visible.flatMap((s) => this.#outline(s, frame, element === "step", opacity));
    }
    const opacity = this.spec.fillOpacity ?? (overlaid ? 0.5 : 1);
    const out: RectGeometry[] = [];
    // Dodged series split each bin, by their field's values (see dodge.ts).
    this.#shares?.split(series, frame, true);
    // Charts that animate changed values learn each bar's name, its bin's
    // start, and where it ends; bars on log axes show their new values at once.
    const keyed = frame.keyed && (this.#horizontal ? frame.x : frame.y).type !== "log";
    for (const s of visible) {
      const rects = frame.floats(s.key, "rect", s.length * 4);
      const items = keyed && s.length <= MOVING_BARS;
      const names: number[] | undefined = items ? [] : undefined;
      const span = items ? frame.floats(s.key, "span", s.length * 2) : undefined;
      const { edges } = this.#binsOf(s);
      const drawnBins = rowBuffer(frame, s.key, "bins", s.length);
      let count = 0;
      for (let i = 0; i < s.length; i++) {
        const bar = this.#binBar(s, i, frame);
        if (!bar) continue;
        drawnBins[count] = i;
        if (names) {
          names[count] = edges[i]!;
          span![count * 2] = bar.root;
          span![count * 2 + 1] = bar.tip;
        }
        rects.set(bar.rect, count++ * 4);
      }
      const bars = names && { horizontal: this.#horizontal, names, span: span! };
      const geometry: RectGeometry = {
        kind: "rect",
        draw: rectDrawing,
        key: s.key,
        fill: s.color,
        fillOpacity: opacity,
        rects,
        count,
        along: this.#horizontal ? "y" : "x",
        ...(bars && { bars }),
        ...(this.spec.outline && {
          edge: { stroke: s.color, width: 1, opacity: 1, dash: undefined },
        }),
      };
      this.#drawnBins.set(geometry, drawnBins);
      out.push(geometry);
    }
    return out;
  }

  /**
   * Its bars are its bins, each recorded as drawn (a selection's parts
   * draw some bins only), named by its edges (and, with a series field,
   * its series' value); inside a polygon or steps, the bin whose edges
   * hold the point picked (`at`). A selection's outline is no bin's.
   */
  partOf(
    drawn: DrawnMark,
    geometry: Geometry,
    index: number,
    parts: PartBuilders,
    at?: { x: number; y: number },
  ) {
    const bins = this.#drawnBins.get(geometry);
    const s = parts.seriesOf(drawn, geometry);
    if (!s) return undefined;
    const { edges } = this.#binsOf(s);
    let bin = -1;
    if (bins) bin = index < (geometry as RectGeometry).count ? bins[index]! : -1;
    else if (geometry.kind === "area" && at && drawn.frame) {
      const along = this.#horizontal ? drawn.frame.y : drawn.frame.x;
      const value = along.invert(this.#horizontal ? at.y : at.x);
      for (let b = 0; b < s.length && bin < 0; b++)
        if (value >= edges[b]! && value <= edges[b + 1]!) bin = b;
    }
    if (bin < 0) return undefined;
    const source = this.spec.series === undefined ? [] : [(JSON.parse(s.key) as string[])[1]!];
    return parts.group(drawn, source, [[edges[bin]!, edges[bin + 1]!]], {
      series: s,
      position: bin,
    });
  }

  /**
   * Where bin `bin` of `s` lies along the binned axis (`axis`), in pixels,
   * low to high: where `partOf` finds it in an outline. Native titles in
   * SVG cut outlines into bins there (render/item-targets.ts).
   */
  binSpan(
    s: Series,
    bin: number,
    frame: Pick<Frame, "x" | "y">,
  ): { axis: "x" | "y"; low: number; high: number } {
    const axis = this.#horizontal ? "y" : "x";
    const { edges } = this.#binsOf(s);
    const [a, b] = [frame[axis].map(edges[bin]!), frame[axis].map(edges[bin + 1]!)];
    return { axis, low: Math.min(a, b), high: Math.max(a, b) };
  }

  /**
   * What the bin keyed `key` groups by (see `partOf`): its interval on the
   * binned field (from the first edge, for a cumulative bin; holding its
   * right edge, the last), its series' value, and, with weights, rows of a
   * usable weight, as `summarized` counts them.
   */
  groupsOf(
    key: string,
    drawn?: readonly DrawnMark[],
    panel?: string,
  ): readonly ProvenanceGroup[] | undefined {
    const parts = JSON.parse(key) as unknown[];
    const bin = parts.at(-1) as readonly [number, number];
    const { series, weight, cumulative } = this.spec;
    if (!Array.isArray(bin) || parts.length !== (series === undefined ? 2 : 3)) return undefined;
    const groups = this.#binnings.groups(
      (edges) => [binGroup(this.#field, bin, edges, cumulative)],
      parts[0],
      (s) => this.#bins.get(s.values)?.edges,
      drawn,
      panel,
    );
    if (!groups) return undefined;
    if (series !== undefined) groups.push({ field: series, value: parts[1] as string | null });
    if (weight !== undefined) groups.push(weighed(weight));
    return groups;
  }

  /**
   * The bars with a selection's rows in them: each bin's bar measured to
   * the share of its weight (cumulative bins: of the weight up to them) the
   * selected rows hold, as drawn, from where the bar starts (its stack's
   * base), and dimmed above that up to the bar's top. Bins, stacks, slots,
   * and normalization stay the whole's, so the selected part is the bar
   * the selected rows would make, inside the bar of all of them.
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const horizontal = this.#horizontal;
    const bars = (this.spec.element ?? "bars") === "bars";
    const lit: Series[] = [];
    const dimmed: Series[] = [];
    const { selected } = drawing;
    const followed = this.#following.of(frame.owner, selected, drawing.membership);
    for (const s of series) {
      const bins = this.#binsOf(s);
      const picked = this.#picked(bins, selected, followed);
      this.#selected.set(s, picked);
      const values = s.values;
      const [tops, bases] = horizontal ? [s.x, s.x0] : [s.y, s.y0];
      // Where each bar's selected part ends: its share of what the bar
      // measures. A bin none of whose weight is selected has no selected
      // part, one all of whose weight is selected no dimmed part, and an
      // empty bin neither: bars of no height are left out, and steps and
      // polygons, which join bins, are not outlined there.
      const middle = new Float64Array(s.length);
      const top = Float64Array.from(tops);
      const none = new Uint8Array(s.length);
      const whole = new Uint8Array(s.length);
      const cumulative = this.spec.cumulative;
      let [held, all, heldRows, allRows] = [0, 0, 0, 0];
      for (let b = 0; b < s.length; b++) {
        held = (cumulative ? held : 0) + picked.weights[b]!;
        all = (cumulative ? all : 0) + bins.counts[b]!;
        heldRows = (cumulative ? heldRows : 0) + picked.rows[b]!;
        allRows = (cumulative ? allRows : 0) + picked.all[b]!;
        // Every row selected is the whole bar, whatever order its weights were summed in.
        const share =
          heldRows === 0 ? 0 : heldRows >= allRows ? 1 : all > 0 ? Math.min(1, held / all) : 0;
        middle[b] = (bases ? bases[b]! : 0) + values[b]! * share;
        const empty = values[b] === 0;
        none[b] = share > 0 && !empty ? 0 : 1;
        whole[b] = share >= 1 || empty ? 1 : 0;
      }
      const base = middle.slice();
      if (bars)
        for (let b = 0; b < s.length; b++) {
          if (none[b]) middle[b] = Number.NaN;
          if (whole[b]) top[b] = Number.NaN;
        }
      else {
        this.#flats.set(middle, none);
        this.#flats.set(top, whole);
      }
      lit.push(horizontal ? { ...s, x: middle } : { ...s, y: middle });
      dimmed.push(horizontal ? { ...s, x: top, x0: base } : { ...s, y: top, y0: base });
    }
    return [...drawing.dimmed(dimmed), ...drawing.lit(lit)];
  }

  /**
   * How many of a series' rows in each bin `selected` holds, and their
   * weight, and how many rows each bin has: a pass over the rows it
   * counted, binning the selected ones, kept while the selection and the
   * counts are the same.
   */
  #picked(bins: Bins, selected: Uint8Array, followed: Followed | undefined): Picked {
    let byCounts = picks.get(selected);
    if (!byCounts) {
      byCounts = new WeakMap();
      picks.set(selected, byCounts);
    }
    // A series' counts are its own, kept as long as what it counted.
    const known = byCounts.get(bins.counts);
    if (known) return known;
    const weights = this.#weights();
    const all = this.#rowsInBins(bins);
    const set = followed && this.#sets.get(bins.counts);
    const held = set
      ? followed!.followers.partCounts(set, bins.counts, followed!.membership, selected)
      : this.#inBins(bins, selected, weights);
    const picked = { ...held, all };
    byCounts.set(bins.counts, picked);
    return picked;
  }

  readonly summaryBudget = SUMMARY_BUDGET;
  /**
   * Each row's bin and each bin's counts, kept once its selection changes:
   * of the chart that has counted it in the most.
   */
  selectionIndexes(): number {
    const now = this.rows();
    const kept = Array.from(this.#binned.values(), ({ rows, counted }) =>
      rows === now ? counted.reduce((bins, { counts }) => bins + counts.length, 0) : 0,
    );
    return countedBytes(this.table.length, Math.max(0, ...kept));
  }

  /**
   * Registers the bins of one chart's series, counted together, as parts of
   * one set of items, which a store selection's rows are counted in once it
   * changes (selected-counts.ts' `partCounts`).
   */
  #collect(entries: readonly { readonly counted: Counted; readonly edges: Float64Array }[]) {
    const weights = this.#weights();
    const set: CountedParts = {
      parts: entries.map(({ counted, edges }) => ({
        key: counted.counts,
        items: counted.counts.length,
        forEach: (visit) => this.#eachBinned({ ...counted, edges }, undefined, weights, visit),
      })),
      version: this.table.version,
      ...(weights && { weight: (position: number) => weights[position]! }),
    };
    for (const { counted } of entries) this.#sets.set(counted.counts, set);
  }

  /**
   * How many of a series' rows are in each bin, and their weight: those
   * `selected` holds, or every row the series counted.
   */
  #inBins(
    bins: Bins,
    selected: Uint8Array | undefined,
    weights: NumericArray | undefined,
  ): { rows: Float64Array; weights: Float64Array } {
    const count = Math.max(0, bins.edges.length - 1);
    const [held, weighed] = [new Float64Array(count), new Float64Array(count)];
    this.#eachBinned(bins, selected, weights, (at, _row, weight) => {
      held[at]!++;
      weighed[at]! += weight;
    });
    return { rows: held, weights: weighed };
  }

  /**
   * Calls `visit` with each of a series' rows a bin counts (of those
   * `selected` holds, with it), its bin, and its weight.
   */
  #eachBinned(
    { edges, rows, code }: Bins,
    selected: Uint8Array | undefined,
    weights: NumericArray | undefined,
    visit: (bin: number, row: number, weight: number) => void,
  ): void {
    if (edges.length < 2) return;
    const values = this.table.numbers(this.#field as never);
    const categories = code < 0 ? undefined : this.table.categories(this.spec.series as never);
    const codes = categories?.codes;
    // Rows missing a category are coded past the dictionary's (see `#countRows`).
    const none = categories?.dictionary.length;
    const step = this.#explicit ? 0 : evenStep(edges);
    const length = rows ? rows.length : values.length;
    for (let k = 0; k < length; k++) {
      const row = rows ? rows[k]! : k;
      if (
        (selected && selected[row] !== 1) ||
        (codes && (codes[row]! < 0 ? none : codes[row]) !== code)
      )
        continue;
      // As counted: rows without a usable weight are in no bin.
      const weight = weights ? weights[row]! : 1;
      if (!(weight >= 0 && weight < Infinity)) continue;
      const value = values[row]!;
      const at = step > 0 ? evenBinOf(edges, step, value) : binOf(edges, value);
      if (at >= 0) visit(at, row, weight);
    }
  }

  /** A series' bins as outlines read them: their tops, bases, and centers, and the edges between them. */
  #outlined(s: Series) {
    const { edges } = this.#binsOf(s);
    return this.#horizontal
      ? { tops: s.x, bases: s.x0, centers: s.y, edges }
      : { tops: s.y, bases: s.y0, centers: s.x, edges };
  }

  /**
   * A series' bins as an area: its top stepping across each bin (`step`),
   * or through the bins' centers, down to zero or the series below it,
   * outlined along its top. Bins without a measure (a filled stack's empty
   * bins) or an edge the binned axis can place break it.
   */
  #outline(
    s: Series,
    frame: Frame,
    step: boolean,
    fillOpacity: number,
  ): (AreaGeometry | LineGeometry)[] {
    const horizontal = this.#horizontal;
    const along = horizontal ? frame.y : frame.x;
    const across = horizontal ? frame.x : frame.y;
    const { tops, bases, centers, edges } = this.#outlined(s);
    const low = this.#base(across);
    const at = (value: number) => finiteOr(across.map(value), low);
    const upper = frame.polyline(s.key, "upper");
    const lower = frame.polyline(s.key, "lower");
    upper.reset();
    lower.reset();
    // A part of the bars (a selection's) is outlined where it has height
    // only, as a line of its own: along a bin's top, and from it to the
    // next unless neither has height.
    const flat = this.#flats.get(tops);
    const outline = flat && frame.polyline(s.key, "outline");
    outline?.reset();
    let pen = false;
    const point = (position: number, top: number) =>
      horizontal ? ([at(top), position] as const) : ([position, at(top)] as const);
    const draw = (
      from: readonly [number, number],
      to: readonly [number, number],
      drawn: boolean,
    ) => {
      if (!outline) return;
      if (!drawn) pen = false;
      else {
        if (!pen) {
          outline.break();
          outline.push(...from);
        }
        outline.push(...to);
        pen = true;
      }
    };
    const add = (position: number, top: number, base: number) => {
      upper.push(...point(position, top));
      lower.push(...point(position, base));
    };
    let last: { at: readonly [number, number]; flat: boolean } | undefined;
    for (let b = 0; b < s.length; b++) {
      const top = tops[b]!;
      const base = bases ? bases[b]! : 0;
      const from = along.map(step ? edges[b]! : centers[b]!);
      const to = step ? along.map(edges[b + 1]!) : from;
      if (!(Number.isFinite(top) && Number.isFinite(base) && Number.isFinite(from + to))) {
        upper.break();
        lower.break();
        [pen, last] = [false, undefined];
        continue;
      }
      add(from, top, base);
      if (step) add(to, top, base);
      const bin = { start: point(from, top), end: point(to, top), flat: flat?.[b] === 1 };
      if (last) draw(last.at, bin.start, !(last.flat && bin.flat));
      if (step) draw(bin.start, bin.end, !bin.flat);
      last = { at: bin.end, flat: bin.flat };
    }
    const area: AreaGeometry = {
      kind: "area",
      draw: areaDrawing,
      key: s.key,
      fill: s.color,
      fillOpacity,
      upper,
      lower,
      baseline: low,
      stroke: outline ? null : s.color,
      strokeWidth: frame.theme.style.line.strokeWidth,
    };
    if (!outline) return [area];
    const line: LineGeometry = {
      kind: "line",
      draw: lineDrawing,
      key: `${s.key}|outline`,
      stroke: s.color,
      strokeWidth: frame.theme.style.line.strokeWidth,
      dash: undefined,
      path: outline,
    };
    return [area, line];
  }

  /**
   * The bin of `s` drawn under a pixel, or -1: inside its bar (or step), or
   * for polygons, under the polygon between two bins' centers, in the bin
   * the pixel's position falls in. Clicks read it.
   */
  binAt(s: Series, px: number, py: number, frame: Pick<Frame, "x" | "y">): number {
    if ((this.spec.element ?? "bars") !== "poly") {
      for (let b = 0; b < s.length; b++) {
        const rect = this.binRect(s, b, frame);
        if (!rect) continue;
        const [x, y, width, height] = rect;
        if (px >= x && px <= x + width && py >= y && py <= y + height) return b;
      }
      return -1;
    }
    const horizontal = this.#horizontal;
    const [along, across] = horizontal ? [frame.y, frame.x] : [frame.x, frame.y];
    const [pa, pc] = horizontal ? [py, px] : [px, py];
    const { tops, bases, centers, edges } = this.#outlined(s);
    // As `#outline` draws them.
    const low = this.#base(across);
    const at = (value: number) => finiteOr(across.map(value), low);
    for (let b = 0; b + 1 < s.length; b++) {
      const [from, to] = [along.map(centers[b]!), along.map(centers[b + 1]!)];
      if (!(pa >= Math.min(from, to) && pa <= Math.max(from, to))) continue;
      const ends = [tops[b]!, tops[b + 1]!, bases?.[b] ?? 0, bases?.[b + 1] ?? 0];
      if (!ends.every(Number.isFinite)) continue;
      const t = from === to ? 0 : (pa - from) / (to - from);
      const top = at(ends[0]!) + t * (at(ends[1]!) - at(ends[0]!));
      const base = at(ends[2]!) + t * (at(ends[3]!) - at(ends[2]!));
      if (pc < Math.min(top, base) || pc > Math.max(top, base)) continue;
      // Past the edge the two bins share, the pixel is in the second.
      const edge = along.map(edges[b + 1]!);
      return (pa - edge) * (to - edge) > 0 ? b + 1 : b;
    }
    return -1;
  }

  /**
   * The rectangle (x, y, width, height) a bin's bar is drawn in, as last
   * drawn, or undefined when it is not drawn (empty, or on a log axis that
   * cannot place it).
   */
  binRect(
    s: Series,
    bin: number,
    frame: Pick<Frame, "x" | "y">,
  ): readonly [number, number, number, number] | undefined {
    return this.#binBar(s, bin, frame)?.rect;
  }

  /** A bin's bar: its rectangle, and where it starts (`root`) and ends (`tip`) across the bin, in pixels. */
  #binBar(
    s: Series,
    bin: number,
    frame: Pick<Frame, "x" | "y">,
  ): { rect: readonly [number, number, number, number]; root: number; tip: number } | undefined {
    const horizontal = this.#horizontal;
    const along = horizontal ? frame.y : frame.x;
    const across = horizontal ? frame.x : frame.y;
    const top = (horizontal ? s.x : s.y)[bin]!;
    const bases = horizontal ? s.x0 : s.y0;
    // Scales place a sum past every double at the plot's far edge.
    if (!(top > (bases ? bases[bin]! : 0) && top < Infinity)) return undefined;
    const { edges } = this.#binsOf(s);
    const a = along.map(edges[bin]!);
    const b = along.map(edges[bin + 1]!);
    const tip = across.map(top);
    if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(tip))) return undefined;
    const zero = this.#base(across);
    const root = bases ? across.map(bases[bin]!) : zero;
    const base = finiteOr(root, zero);
    const { start, share } = this.#bar(s, a, b);
    const rect = horizontal
      ? ([Math.min(tip, base), start, Math.abs(base - tip), share] as const)
      : ([start, Math.min(tip, base), share, Math.abs(base - tip)] as const);
    return { rect, root: base, tip };
  }

  /**
   * The pixel bins are measured from on `across`: zero, or on a log axis
   * its low end (for vertical bins, the plot's bottom), where values it
   * cannot place, zeros among them, lie too. Bars, steps, and polygons
   * stand on it alike.
   */
  #base(across: PositionScale): number {
    if (across.type !== "log") return across.map(0);
    return this.#horizontal ? across.map(Math.min(...across.domain)) : across.range[0];
  }

  /**
   * Where a bin's bar is drawn across a bin from pixel `a` to `b`: a
   * pixel's gap, or `shrink`'s share of the bin if narrower, centered, and
   * with `dodge` the series' share of that.
   */
  #bar(s: Series, a: number, b: number): { start: number; share: number } {
    const width = Math.abs(b - a);
    const { shrink = 1 } = this.spec;
    // A pixel apart when bins are wide enough to spare it; steps and polygons fill their bins.
    const pixel = width > 4 * GAP && (this.spec.element ?? "bars") === "bars" ? GAP : 0;
    const gap = Math.max(pixel, width * (1 - shrink));
    const start = Math.min(a, b) + gap / 2;
    if (!this.#shares) return { start, share: width - gap };
    const { center, width: share } = this.#shares.of(s, width - gap);
    return { start: start + (width - gap) / 2 + center - share / 2, share };
  }

  /** Where a dodged bin's bar is drawn, off its bin's center, for inspection. */
  displace(s: Series, row: number, frame: Frame): readonly [number, number] {
    if (!this.#shares) return STILL;
    const along = this.#horizontal ? frame.y : frame.x;
    const { edges } = this.#binsOf(s);
    const { start, share } = this.#bar(s, along.map(edges[row]!), along.map(edges[row + 1]!));
    const shift = start + share / 2 - along.map(this.#horizontal ? s.y[row]! : s.x[row]!);
    return this.#horizontal ? [0, shift] : [shift, 0];
  }

  /** Dodged bars stand anywhere in their bins; a histogram's few bins are all read. */
  maxDisplacement(): number {
    return this.#shares && !this.#horizontal ? Infinity : 0;
  }

  /**
   * Whether a row is counted in bin `position` of a series: its value from
   * the bin's left edge (a cumulative bin's first edge) up to its right one
   * (the last bin's included), and its series field the series'.
   */
  summarized(series: Series, position: number): (row: number) => boolean {
    const { edges } = this.#binsOf(series);
    const [lo, hi] = [edges[this.spec.cumulative ? 0 : position]!, edges[position + 1]!];
    const last = position === edges.length - 2;
    const values = this.table.numbers(this.#field as never);
    const counts = this.#counts(series);
    return (row) => {
      const value = values[row]!;
      return counts(row) && value >= lo && (last ? value <= hi : value < hi);
    };
  }

  /** The bin counting a row, as `summarized` says; -1 for none. A cumulative histogram's bins share rows. */
  summaries(series: Series): ((row: number) => number) | undefined {
    if (this.spec.cumulative) return undefined;
    const { edges } = this.#binsOf(series);
    const values = this.table.numbers(this.#field as never);
    const counts = this.#counts(series);
    return (row) => (counts(row) ? binOf(edges, values[row]!) : -1);
  }

  /** Whether a bin of `series` may count a row: of its series, with a usable weight. */
  #counts(series: Series): (row: number) => boolean {
    const field = this.spec.series;
    const codes = field === undefined ? undefined : this.table.categories(field as never);
    // The missing category's series (keyed null) holds the rows missing one.
    const name = (JSON.parse(series.key) as unknown[])[1];
    const code = name === null ? -1 : codes?.dictionary.indexOf(String(name));
    // Rows without a usable weight count in no bin.
    const weights = this.#weights();
    return (row) => {
      const weight = weights ? weights[row]! : 1;
      return (!codes || codes.codes[row] === code) && weight >= 0 && weight < Infinity;
    };
  }

  /** The values bar `row` of a series counts: its bin's edges, a cumulative bar's from the first. */
  #ends(series: Series, row: number) {
    const { edges } = this.#binsOf(series);
    return { from: edges[this.spec.cumulative ? 0 : row]!, to: edges[row + 1]! };
  }

  /** How the binned field's values are written, in the chart of `s`. */
  #along(s: Series | undefined, format: AxisFormat): (value: number) => string {
    return fieldWriter(s, this.table, this.#field, this.#horizontal ? format.y : format.x);
  }

  /** Whether series `s` is named otherwise than by the binned field. */
  #named(s: Series | undefined): boolean {
    const { series, label } = this.spec;
    return (
      series !== undefined ||
      (label !== undefined && s?.label !== fieldName(s, this.table, this.#field))
    );
  }

  /** A bin's range by its field ("Total $0 – $20"), after the series' name where the mark gives series or a name. */
  pointLabel(series: Series, row: number, format: AxisFormat): string {
    const { from, to } = this.#ends(series, row);
    const along = this.#along(series, format);
    const bin = after(fieldName(series, this.table, this.#field), `${along(from)} – ${along(to)}`);
    return after(this.#named(series) ? series.label : "", bin, ", ");
  }

  itemReader(series: Series, row: number, format: AxisFormat): ItemReader {
    return (read) => {
      if (!("measure" in read))
        return read.field === this.#field
          ? this.#ends(series, row)
          : { value: JSON.parse(series.key)[1] as string | null };
      if (read.measure === "value") {
        const value = series.values[row]!;
        return { value, text: (this.#horizontal ? format.x : format.y)(value) };
      }
      const rows = this.#rowsInBins(this.#binsOf(series));
      let value = 0;
      for (let b = this.spec.cumulative ? 0 : row; b <= row; b++) value += rows[b]!;
      return { value };
    };
  }

  /**
   * What a bin's bar measures; while a selection is drawn, how many of its
   * rows (and how much of its weight) are selected.
   */
  pointText(series: Series, row: number, format: AxisFormat): string {
    const { counts } = this.#binsOf(series);
    const across = this.#horizontal ? format.x : format.y;
    const start = this.spec.cumulative ? 0 : row;
    let value = across(series.values[row]!);
    if (this.spec.stack === "fill") {
      let raw = counts[row]!;
      if (this.spec.cumulative) for (let b = 0; b < row; b++) raw += counts[b]!;
      value += ` share (${format.value(raw)} raw)`;
    }
    const text = `${this.spec.cumulative ? "cumulative " : ""}${value}`;
    const picked = this.#selected.get(series);
    if (!picked) return text;
    let [rows, all, selected, weight] = [0, 0, 0, 0];
    for (let b = start; b <= row; b++) {
      rows += picked.rows[b]!;
      all += picked.all[b]!;
      selected += picked.weights[b]!;
      weight += counts[b]!;
    }
    const f = format.value;
    const field = this.spec.weight;
    return `${text}; ${f(rows)} of ${f(all)} ${all === 1 ? "row" : "rows"} selected${field === undefined ? "" : `, ${fieldName(series, this.table, field)} ${f(selected)} of ${f(weight)}`}`;
  }

  /**
   * How many values a series counted, in how many bins over what range (in
   * every panel: the bins of each binned axis scale), and its fullest bin.
   */
  summarize(parts: readonly Series[], name: string, { format, locale }: SummaryContext): string {
    const f = (value: number) => formatNumber(value, locale);
    const along = this.#along(parts[0], format);
    let [values, weighed, outside, lo, hi] = [0, 0, 0, Infinity, -Infinity];
    const grids = new Set<Float64Array>();
    // The fullest bar of any panel: counts (or weights), whatever the bars measure.
    // Several as full, or weights past every double, leave none to name.
    let fullest: { edges: Float64Array; bin: number; count: number; tied: boolean } | undefined;
    for (const part of parts) {
      const bins = this.#binsOf(part);
      values += bins.inBins;
      weighed += bins.total;
      outside += bins.size - bins.inBins;
      const { edges, counts } = bins;
      if (counts.length === 0) continue;
      grids.add(edges);
      lo = Math.min(lo, edges[0]!);
      hi = Math.max(hi, edges[edges.length - 1]!);
      for (let bin = 0; bin < counts.length; bin++) {
        const count = counts[bin]!;
        if (!fullest || count > fullest.count)
          fullest = { edges, bin, count, tied: count === Infinity };
        else if (count === fullest.count) fullest.tied = true;
      }
    }
    const weight = this.spec.weight && fieldName(parts[0], this.table, this.spec.weight);
    const field = this.#named(parts[0]) && fieldName(parts[0], this.table, this.#field);
    const binned = field ? ` of ${field}` : "";
    const left =
      outside > 0
        ? `; ${f(outside)} missing${weight === undefined ? "" : ` a value or ${weight}`} or outside the bins`
        : "";
    if (values === 0 || !fullest)
      return `${after(name, `no values${binned} in bins`, ": ")}${this.spec.cumulative ? "; bars are cumulative" : ""}${left}`;
    const [grid] = grids;
    const count = grid!.length - 1;
    const where =
      grids.size === 1
        ? `${count} ${count === 1 ? "bin" : "bins"}`
        : `the bins of ${grids.size} ${this.tooltip} scales`;
    const { edges, bin, tied } = fullest;
    return (
      after(name, `${f(values)} ${values === 1 ? "value" : "values"}${binned}`, ": ") +
      (weight === undefined || weighed === Infinity ? "" : `, ${weight} ${f(weighed)} in all,`) +
      ` in ${where} from ` +
      `${along(lo)} to ${along(hi)}` +
      (this.spec.cumulative
        ? grids.size > 1
          ? "; bars are cumulative within each panel"
          : `; bars are cumulative from ${along(lo)}`
        : "") +
      (tied
        ? ""
        : `; the fullest, ${along(edges[bin]!)} – ${along(edges[bin + 1]!)}, holds ` +
          `${weight === undefined ? "" : `${weight} `}${f(fullest.count)}`) +
      left
    );
  }

  /**
   * What the bars of `parts` leave out of their panel's rows
   * (model/omissions.ts): rows without a series value, then without a
   * value, then on a log axis those it cannot place, or whose bin it
   * cannot, then without a weight or of a negative one, then the rows of
   * bins whose measure, or its place in a stack, overflowed. Values outside bins given are left out
   * as asked.
   */
  omissions(
    parts: readonly Series[],
    frame: Frame,
    tally: Tally,
    all: readonly Series[] = parts,
  ): void {
    const { series, weight } = this.spec;
    // Rows without a series value stay hidden with the mark whole.
    const owner = all[0] && keyOwner(all[0].key);
    if (owner === undefined || !frame.hidden.has(markKey(owner))) {
      const ungrouped = new Set<{ count: number }>();
      for (const part of all) ungrouped.add(this.#binsOf(part).ungrouped);
      for (const { count } of ungrouped) tally.add("missing-category", "row", count, series);
    }
    for (const part of parts) {
      const bins = this.#binsOf(part);
      tally.add("missing-value", "row", bins.missing, this.#field);
      tally.add("non-positive-log", "row", bins.unplaced, this.#field);
      tally.add("missing-value", "row", bins.unweighted, weight);
      tally.add("negative", "row", bins.negative, weight);
      const { counts } = bins;
      const tops = this.#horizontal ? part.x : part.y;
      // A bin of weight measuring, or stacked to, no positive number: a
      // sum past the largest double, or a share of one, or of one bin
      // too narrow for its count.
      let overflowed = 0;
      for (let b = 0; b < counts.length; b++) {
        const value = part.values[b]!;
        if (counts[b]! > 0 && !(value > 0 && value < Infinity && Number.isFinite(tops[b]!)))
          overflowed += this.#rowsInBins(bins)[b]!;
      }
      tally.add("overflow", "row", overflowed, weight ?? this.#field);
    }
  }

  /** Without a series in any panel, every row lacks a series value (`Mark.omitsAll`). */
  omitsAll(tally: Tally, context: Pick<BandContext, "features">): void {
    const rows = this.rows();
    const { series } = this.spec;
    if (series === undefined || this.#keeps(context)) return;
    const { codes } = rows.table.categories(series as never);
    let none = 0;
    for (let k = 0; k < rowCount(rows); k++) if (codes[rowAt(rows, k)]! < 0) none++;
    tally.add("missing-category", "row", none, series);
  }

  /** How many rows each bin of `bins` holds: without weights its count; with them, counted once. */
  #rowsInBins(bins: Bins): NumericArray {
    const weights = this.#weights();
    if (!weights) return bins.counts;
    let rows = this.#binnedRows.get(bins.counts);
    if (!rows) {
      rows = this.#inBins(bins, undefined, weights).rows;
      this.#binnedRows.set(bins.counts, rows);
    }
    return rows;
  }

  /** The bins a series of this mark was counted in. */
  #binsOf(series: Series): Bins {
    return this.#bins.get(series.values) ?? { edges: NO_BINS, ...NOTHING };
  }

  /** The `weight` field's values, when rows count as their weights. */
  #weights(): NumericArray | undefined {
    const { weight } = this.spec;
    return weight === undefined ? undefined : this.table.numbers(weight as never);
  }

  /** Whether the chart of `context` gives rows missing the series field's category a series. */
  #keeps(context: Pick<BandContext, "features"> | undefined): boolean {
    const field = this.spec.series;
    return field !== undefined && keepsMissing(context?.features, this.table, field);
  }

  /**
   * The series a split histogram lists, as one chart's sources list them
   * (each series value with rows, in the field's order, and with `keep`
   * the missing category's last, coded past the dictionary's), and each
   * one's series code (0 without a series field): one pass over the codes
   * per revision of the mark's rows, without grouping rows.
   */
  #present(keep: boolean): Present {
    const rows = this.rows();
    if (this.#seriesPresent?.rows === rows && this.#seriesPresent.keep === keep)
      return this.#seriesPresent;
    const field = this.spec.series;
    let present: Present;
    if (field === undefined) {
      present = {
        // A name of parts is the series' label until the feature compiler names it.
        sources: [
          { id: this.#field, label: (this.spec.label as string | undefined) ?? this.#field },
        ],
        codes: [0],
      };
    } else {
      const { codes, dictionary } = rows.table.categories(field as never);
      const none = dictionary.length;
      const seen = new Uint8Array(none + 1);
      for (let k = 0; k < rowCount(rows); k++) {
        const code = codes[rowAt(rows, k)]!;
        seen[code < 0 ? none : code] = 1;
      }
      if (!keep) seen[none] = 0;
      const found = Array.from(seen.keys()).filter((code) => seen[code]);
      present = {
        sources: found.map((code) => {
          const name = dictionary[code] ?? null;
          return { id: name, label: name ?? MISSING_TEXT };
        }),
        codes: found,
      };
    }
    this.#seriesPresent = { rows, keep, ...present };
    return present;
  }

  /** The least value the binned axis places where the chart of `context` draws the mark. */
  #least(context: BandContext): number {
    return leastOn(context, this.tooltip, this.spec.panel, this.spec.bins);
  }

  /** One chart's bins, from all of the field's values the mark reads, counted again when they change. */
  #binsIn(time: TimeSettings, least: number, keep: boolean): Binned {
    const rows = this.rows();
    const key = axisKey(time, least);
    const cached = this.#binned.get(key);
    if (cached?.rows === rows && cached.keep === keep) return cached;
    const values = valuesFrom(rows.table.numbers(this.#field as never), least);
    const range = finiteRange(values, rows.positions);
    const bins = this.#binsFor(range, time, least);
    const counted = this.#countSources(bins, keep);
    const ungrouped = counted[0]?.ungrouped ?? NOTHING.ungrouped;
    const binned = { ...bins, counted, ungrouped };
    this.#binned.set(key, { ...binned, rows, keep });
    const { edges } = bins;
    this.#collect(counted.map((counted) => ({ counted, edges })));
    return binned;
  }

  /**
   * A facet split's bins and counts: each binned axis group's bins from the values of
   * its panels' rows, and each panel's rows counted in its group's bins.
   * Kept while the mark's rows, the panels' rows, their scale groups, and
   * the axis counted for are the same, so redrawing and
   * hiding series count nothing again.
   */
  #panelCounts(
    rows: readonly Uint32Array[],
    groupOf: readonly number[],
    time: TimeSettings,
    least: number,
    keep: boolean,
  ): PanelCounts {
    const { table, revision } = this.rows();
    const groups = groupOf.join();
    const key = rows[0]!;
    const cached = this.#panels.get(key);
    const axis = axisKey(time, least);
    if (
      cached?.revision === revision &&
      cached.axis === axis &&
      cached.keep === keep &&
      cached.groups === groups &&
      cached.rows.length === rows.length &&
      cached.rows.every((r, p) => r === rows[p])
    )
      return cached;
    const values = valuesFrom(table.numbers(this.#field as never), least);
    const ranges: BinRange[] = [];
    rows.forEach((panel, p) => {
      const g = groupOf[p]!;
      ranges[g] = finiteRange(values, panel, ranges[g]);
    });
    const bins = Array.from(ranges, (range) => this.#binsFor(range ?? NO_RANGE, time, least));
    // Each series code's place among those a panel counts, -1 until it has
    // one (the missing category's past the dictionary's): one array for
    // every panel, which each leaves as it found it.
    const field = this.spec.series;
    const slots = new Int32Array(
      field === undefined ? 1 : table.categories(field as never).dictionary.length + 1,
    ).fill(-1);
    const panels = rows.map((panel, p) => this.#countRows(bins[groupOf[p]!]!, panel, slots, keep));
    const counts: PanelCounts = {
      revision,
      axis,
      keep,
      rows,
      groups,
      bins,
      counted: panels.map(({ counted }) => counted),
      ungrouped: panels.map(({ ungrouped }) => ungrouped),
    };
    // Facet panels' bars count a selection by a pass, as other summaries'
    // panels do: following it would keep a set of items a split.
    this.#panels.set(key, counts);
    return counts;
  }

  /** What each series source counted in the bins, over its rows. */
  #countSources({ edges, floor }: AxisBins, keep: boolean): Counted[] {
    const values = this.table.numbers(this.#field as never);
    const bins = Math.max(0, edges.length - 1);
    const step = this.#explicit ? 0 : evenStep(edges);
    // A loop, not a callback: values a callback reads from outside it cost
    // the counting loop about a tenth more time.
    const weights = this.#weights();
    const counted: Counted[] = [];
    const sources = this.#split.sourcesKeeping(keep);
    // Rows without a series value are in no source.
    const ungrouped = { count: 0 };
    if (this.spec.series !== undefined) {
      ungrouped.count = rowCount(this.rows());
      for (const { rows } of sources) ungrouped.count -= rows?.length ?? values.length;
    }
    for (const { rows } of sources) {
      const counts = new Float64Array(bins);
      let total = 0;
      let finite = 0;
      let inBins = 0;
      let [missing, unplaced, unweighted, negative] = [0, 0, 0, 0];
      const length = rows?.length ?? values.length;
      for (let k = 0; k < length; k++) {
        const row = rows ? rows[k]! : k;
        const value = values[row]!;
        // A row without a value is left out; one without a usable weight
        // counts not at all, and otherwise as its weight.
        if (!Number.isFinite(value)) {
          missing++;
          continue;
        }
        const weight = weights ? weights[row]! : 1;
        if (!(weight >= 0 && weight < Infinity)) {
          if (value < floor) unplaced++;
          else if (weight < 0 && weight > -Infinity) negative++;
          else unweighted++;
          continue;
        }
        const at = step > 0 ? evenBinOf(edges, step, value) : binOf(edges, value);
        // Values under the floor are in no bin: looked for there alone, they cost the others nothing.
        if (at < 0) {
          if (value < floor) unplaced++;
          else finite += weight;
          continue;
        }
        finite += weight;
        counts[at]! += weight;
        total += weight;
        inBins++;
      }
      counted.push({
        counts,
        total,
        size: length,
        inBins,
        finite,
        missing,
        unplaced,
        unweighted,
        negative,
        ungrouped,
        rows,
        code: -1,
      });
    }
    return counted;
  }

  /**
   * What each series code counted at a panel's `rows` in the bins, in one
   * pass: rows without a series value are not counted
   * (`ungrouped`), unless `keep` gives them a series, coded past the
   * dictionary's. `slots` holds -1 for every code, as it does again after.
   */
  #countRows(
    { edges, floor }: AxisBins,
    rows: Uint32Array,
    slots: Int32Array,
    keep: boolean,
  ): { counted: Map<number, Counted>; ungrouped: { count: number } } {
    const values = this.table.numbers(this.#field as never);
    const field = this.spec.series;
    const categories = field === undefined ? undefined : this.table.categories(field as never);
    const codes = categories?.codes;
    const none = keep && categories ? categories.dictionary.length : -1;
    const bins = Math.max(0, edges.length - 1);
    const step = this.#explicit ? 0 : evenStep(edges);
    const weights = this.#weights();
    // Per code found, in one buffer: row size, in-bin total, finite total,
    // rows in bins, rows without a value, without a weight, of a negative
    // one, and without a place on a log axis, then bin counts.
    const width = bins + HEAD;
    const found: number[] = [];
    let buffer = new Float64Array(4 * width);
    const ungrouped = { count: 0 };
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k]!;
      let code = codes ? codes[row]! : 0;
      if (code < 0) code = none;
      if (code < 0) {
        ungrouped.count++;
        continue;
      }
      let slot = slots[code]!;
      if (slot < 0) {
        slot = found.length;
        slots[code] = slot;
        found.push(code);
        if (found.length * width > buffer.length) {
          const grown = new Float64Array(buffer.length * 2);
          grown.set(buffer);
          buffer = grown;
        }
      }
      const base = slot * width;
      buffer[base]!++;
      const value = values[row]!;
      if (!Number.isFinite(value)) {
        buffer[base + 4]!++;
        continue;
      }
      const weight = weights ? weights[row]! : 1;
      if (!(weight >= 0 && weight < Infinity)) {
        buffer[base + (value < floor ? 7 : weight < 0 && weight > -Infinity ? 6 : 5)]!++;
        continue;
      }
      const at = step > 0 ? evenBinOf(edges, step, value) : binOf(edges, value);
      if (at < 0) {
        if (value < floor) buffer[base + 7]!++;
        else buffer[base + 2]! += weight;
        continue;
      }
      buffer[base + 2]! += weight;
      buffer[base + 1]! += weight;
      buffer[base + 3]!++;
      buffer[base + HEAD + at]! += weight;
    }
    for (const code of found) slots[code] = -1;
    const counted = new Map(
      found.map((code, slot) => {
        const base = slot * width;
        const counts = buffer.subarray(base + HEAD, base + width);
        return [
          code,
          {
            counts,
            total: buffer[base + 1]!,
            size: buffer[base]!,
            finite: buffer[base + 2]!,
            inBins: buffer[base + 3]!,
            missing: buffer[base + 4]!,
            unweighted: buffer[base + 5]!,
            negative: buffer[base + 6]!,
            unplaced: buffer[base + 7]!,
            ungrouped,
            rows,
            code: field === undefined ? -1 : code,
          },
        ] as const;
      }),
    );
    return { counted, ungrouped };
  }

  /**
   * Bins covering the `range` of values (from the start, with an
   * explicit one): round values, or calendar boundaries in the chart's zone
   * and weeks for times, or equal ratios on a log axis, about log2(n) + 1
   * of them (Sturges' rule) unless a count is given. None for no values.
   */
  #binsFor(range: BinRange, { zone, weekStart }: TimeSettings, least: number): AxisBins {
    const time = this.table.kind(this.#field as never) === "time";
    const calendar = time
      ? (min: number, max: number, count: number) => calendarEdges(min, max, count, zone, weekStart)
      : undefined;
    const given =
      this.#explicit ?? binEdges(this.spec.bins, range, sturges(range.finite), calendar, least);
    const bins = binsOn(given, least);
    return { ...bins, edges: this.#binnings.share(this.rows().revision, bins.edges) };
  }
}

/** Places in a panel's buffer of counts (`#countRows`) before its bins'. */
const HEAD = 8;

/** A series of no bars (yet), with its own empty values, which name its bins. */
function withoutBins({
  key,
  label,
  color,
  missing,
}: Pick<Series, "key" | "label" | "color" | "missing">): Series {
  const values = new Float64Array(0);
  return {
    key,
    label,
    color,
    missing,
    x: NO_BINS,
    y: values,
    y0: undefined,
    values,
    field: undefined,
    range: false,
    rows: undefined,
    length: 0,
    sorted: true,
  };
}

/** Sturges' rule for `count` values, at most 50 bins. */
export function sturges(count: number): number {
  return Math.min(50, Math.ceil(Math.log2(Math.max(1, count))) + 1);
}

/**
 * A histogram: bars counting the values of a field in round bins, or with
 * `x` and `y` both, cells counting pairs of values in rectangular bins.
 *
 * ```ts
 * histogram(requests, { x: "latency" })
 * histogram(requests, { x: "latency", series: "region", bins: { step: 10 } })
 * histogram(penguins, { x: "flipper", y: "mass", bins: { x: 30, y: 20 } })
 * ```
 */
export function histogram<D extends MarkData>(
  data: D,
  options: HistogramOptions<SchemaIn<D>>,
): TableMark<Frozen<HistogramSpec>, SchemaIn<D>> {
  const [table, view] = sourceOf(data, "histogram");
  const both = options.x !== undefined && options.y !== undefined;
  // Options of bars a 2D histogram does not take are refused with what to do instead.
  const problem = both && histogramFormError(options as unknown as Record<string, unknown>);
  if (problem) throw new TypeError(problem);
  // Cells are on the left axis, which they need not name.
  const other = both ? ["axis"] : [];
  const spec = specOf<HistogramSpec>("histogram", HISTOGRAM_NAMES, options, table, other);
  settleRamp(spec as Histogram2DSpec);
  return made(
    markOf<object, HistogramSpec>(table, spec, () =>
      both
        ? new Histogram2DMark(spec as Histogram2DSpec, table, view)
        : new HistogramMark(spec as Histogram1DSpec, table, view),
    ) as unknown as TableMark<Frozen<HistogramSpec>, SchemaIn<D>>,
    "histogram",
    options,
  );
}

/** A pixel, or `other` for a value its axis has no place for. */
function finiteOr(pixel: number, other: number): number {
  return Number.isFinite(pixel) ? pixel : other;
}
