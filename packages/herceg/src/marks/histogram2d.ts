// 2D histograms: cells counting the rows whose x and y both fall in a bin of
// each, colored by what they measure. Bins come from `bins` (the same
// definitions as bars' and the `bin` transform's, along both axes or each)
// over the rows whose x and y are both values; the cells are painted into
// one image, as a heatmap's are, through the same raster code.

import {
  type BinRange,
  binEdges,
  binOf,
  centersOf,
  checkBins,
  evenBinOf,
  evenStep,
  NO_BINS,
  NO_RANGE,
} from "../data/bins.ts";
import type { NumericArray } from "../data/column.ts";
import type { RowView } from "../data/row-view.ts";
import {
  type NumberField,
  type NumericField,
  type Schema,
  type Table,
  upperBound,
} from "../data/table.ts";
import { rasterDrawing } from "../draw/raster.ts";
import { formatNumber } from "../format/format.ts";
import type { TimeZone } from "../format/zone.ts";
import { CellIndex } from "../lod/cell-index.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendPart } from "../model/legend.ts";
import type { Tally } from "../model/omissions.ts";
import { checkColorScale, checkRamp, rampOf, SequentialScale } from "../scale/color.ts";
import type { PositionScale } from "../scale/scale.ts";
import { chooseInterval, niceTimeDomain, timeTicks } from "../scale/time.ts";
import type { Geometry, RasterCells, RasterGeometry } from "../scene/scene.ts";
import type { BinSpec, Clip, ColorType, Frozen, Histogram2DSpec } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import { AxisCells, stepCell } from "./heatmap-cells.ts";
import { cellShapes, ImageSource, paint, rasterAxes } from "./heatmap-raster.ts";
import { heatmapUpdates } from "./heatmap-updates.ts";
import { histogramFormError, perAxisBins } from "./histogram-input.ts";
import {
  type AxisFormat,
  type BandContext,
  type CellRows,
  type Frame,
  frozen,
  type Hit,
  type MARK,
  type Mark,
  type MarkKey,
  NUMERIC,
  type Palette,
  requireField,
  type SelectionDrawing,
  type SummaryContext,
  seriesKey,
} from "./mark.ts";
import { rampLegend } from "./ramp-legend.ts";
import { ascending, type MarkRows, rowsOf } from "./rows.ts";
import type { Series } from "./series.ts";
import { inNoPanel } from "./summary-losses.ts";

/**
 * A bin `[from, to)` of `binnings` (each panel's edges) as what it groups
 * by on `field`: holding `to` too where it is the last bin of its edges;
 * with `cumulative`, from the first edge. Undefined where no binning has
 * it, or where panels bin it otherwise (one's last bin, another's not).
 */
export function binGroup(
  field: string,
  [from, to]: readonly [number, number],
  binnings: Iterable<Float64Array>,
  cumulative?: boolean,
): ProvenanceGroup | undefined {
  let found: { field: string; from: number; to: number; closed?: true } | undefined;
  for (const edges of binnings) {
    const at = edges.indexOf(to);
    if (at < 1 || edges[at - 1] !== from) continue;
    const start = cumulative ? edges[0]! : from;
    const closed = at === edges.length - 1;
    if (found && (found.from !== start || (found.closed === true) !== closed)) return undefined;
    found = closed ? { field, from: start, to, closed: true } : { field, from: start, to };
  }
  return found;
}

/** Rows of a usable weight, which alone histograms count. */
export const weighed = (field: string): ProvenanceGroup => ({
  field,
  from: 0,
  to: Number.MAX_VALUE,
  closed: true,
});

/** A histogram of x and y both: cells counting pairs of values. */
export interface Histogram2DOptions<S extends Schema> extends SelectionLooks {
  /** Number or time field binned along x. */
  x: NumericField<S>;
  /** Number or time field binned along y. */
  y: NumericField<S>;
  /**
   * Bins along both axes (a count, `{ step, start }`, or edges), or along
   * each, `{ x, y }`; by default about log2(n) + 1 round bins.
   */
  bins?: BinSpec | { x?: BinSpec; y?: BinSpec };
  /** A number field each row counts as, in place of 1; rows missing a weight, or with a negative one, are not counted. */
  weight?: NumberField<S>;
  /**
   * Counts (default), frequency (counts per unit of bin area),
   * probability, percent, or density (probability per unit of bin area).
   */
  normalize?: "count" | "frequency" | "probability" | "percent" | "density";
  /** Color ramp from low to high, such as an imported scheme; the theme's by default. */
  colors?: readonly string[];
  /**
   * The values at the ends of the ramp; from 0 to the fullest cell's by
   * default, or on a log ramp, from the emptiest cell's.
   */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging ramps. */
  colorMidpoint?: number;
  /**
   * Cells measuring at most this are left empty; by default those holding
   * nothing. `false` draws every cell, empty ones too.
   */
  threshold?: number | false;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which spreads sparse and full cells apart.
   */
  colorType?: ColorType;
  /** What cells measure, in the legend and tooltips; the measure's name by default. */
  label?: string;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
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
  id?: string;
  series?: never;
  stack?: never;
  dodge?: never;
  cumulative?: never;
  element?: never;
  commonNorm?: never;
  fill?: never;
  fillOpacity?: never;
  axis?: never;
}

/** What cells measure, as legends and tooltips name it. */
const MEASURES = {
  count: "Count",
  frequency: "Frequency",
  probability: "Probability",
  percent: "Percent",
  density: "Density",
} as const;

/** Bins along both axes, and the cells a series' rows filled. */
interface Cells {
  xEdges: Float64Array;
  yEdges: Float64Array;
  xCells: AxisCells;
  yCells: AxisCells;
  /** Each drawn cell's column and row of bins, in cell order: by row, then column. */
  columns: Int32Array;
  rows: Int32Array;
  /** Each drawn cell's count (sum of weights). */
  counts: Float64Array;
  /** What the cells counted: weights in bins, rows, and rows in bins. */
  total: number;
  size: number;
  inBins: number;
  /**
   * Rows left out (model/omissions.ts): without an x, then without a y,
   * then without a weight, or of a negative one.
   */
  lost: { x: number; y: number; unweighted: number; negative: number };
  /** The rows counted, ascending (a facet panel's); every row when undefined. */
  of: Uint32Array | undefined;
  /** The cells by column and row, for lookups under the pointer and the keyboard. */
  index: CellIndex;
  /**
   * The fullest cell's measure and the emptiest above zero over every panel
   * counted with these cells: the color scale's top, and a log scale's bottom.
   */
  scale: CellScale;
}

/** The least and greatest measure of cells counted together, which their color scale spans. */
interface CellScale {
  max: number;
  min: number;
}

/** What a selection holds of each cell: its selected rows' count and weight, and the cell's rows. */
interface Picked {
  rows: Float64Array;
  weights: Float64Array;
  all: Float64Array;
  /** The cells' values where they hold selected rows, missing elsewhere, for an image of them. */
  values: Float64Array;
}

/** What selections hold of each series' cells, by membership, then by the cells. */
const picks = new WeakMap<Uint8Array, WeakMap<Cells, Picked>>();
/** Cells as selections are counted in them, by the cells. */
const cellRows = new WeakMap<Cells, CellRows>();

/** Whether ascending `rows` holds `row`. */
function hasRow(rows: Uint32Array, row: number): boolean {
  let [lo, hi] = [0, rows.length];
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]! < row) lo = mid + 1;
    else hi = mid;
  }
  return lo < rows.length && rows[lo] === row;
}

/** One chart's cells: bins and counts over the whole table, as of its version and zone. */
interface Binned {
  revision: string;
  zone: TimeZone;
  series: Series;
}

/** A facet split's cells, as of what they were counted from. */
interface PanelCounts {
  revision: string;
  zone: TimeZone;
  rows: readonly Uint32Array[];
  groups: string;
  series: Series[];
}

/** What each raster buffer holds, keyed by the buffer, whichever 2D histogram painted it. */
const painted = new WeakMap<
  ArrayBuffer,
  {
    inputs: readonly unknown[];
    image: readonly number[];
    source: ImageSource;
    /** Its cells as rectangles, where few enough (`cellShapes`), found when first asked for. */
    cells: () => RasterCells | undefined;
  }
>();

/**
 * A 2D histogram. Bins are computed from the rows whose x and y are both
 * values (with facets, from the rows of the panels sharing each axis'
 * scale); each row counts as 1 or its weight in the cell of its bins, the
 * last bin along each axis holding its right edge. Cells holding nothing are
 * not drawn and have no tooltip, as Seaborn leaves them; tooltips name a
 * cell's two bins and what it measures, and clicks select its rows.
 */
export class Histogram2DMark implements Mark<Frozen<Histogram2DSpec>> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<Histogram2DSpec>;
  readonly table: Table<Schema>;
  /** The view of `table` whose rows the mark draws, when it draws only some (see `rowsOf`). */
  readonly view: RowView | undefined;
  readonly tooltip = "cell";
  readonly legendScales = ["ramp"] as const;
  readonly summarizes = "counts";
  readonly inNoPanel = inNoPanel;
  readonly bandPadding = 0;
  /** Automatic y domains end at the bins' edges rather than at round values. */
  readonly tight = true;
  /** Explicit edges per axis, used as given. */
  readonly #explicit: { x: Float64Array | undefined; y: Float64Array | undefined };
  readonly #binned = new Map<TimeZone, Binned>();
  /** The edges cells were last counted in along each axis, for what cells group by (see `groupsOf`). */
  readonly #binnings = { x: new Set<Float64Array>(), y: new Set<Float64Array>() };
  readonly #panels = new WeakMap<Uint32Array, PanelCounts>();
  /** Each series' cells, by its values, which only it holds. */
  readonly #cells = new WeakMap<NumericArray, Cells>();
  /** The panels' series counted for a split chart's roster series, which legends read. */
  readonly #rosters = new WeakMap<Series, Series[]>();
  /** What the selection drawn with each series holds of its cells, for tooltips. */
  readonly #selected = new WeakMap<Series, Picked>();
  /** The selection last drawn: a selection of other bytes is a change. */
  #drawnSelection: Uint8Array | undefined;

  constructor(input: Histogram2DSpec, table: Table<Schema>, view?: RowView) {
    this.spec = frozen(input);
    const spec = this.spec;
    this.table = table;
    this.view = view;
    const problem = histogramFormError(spec as Record<string, unknown>);
    if (problem) throw new TypeError(problem);
    requireField(table, spec.x, NUMERIC, "histogram x");
    requireField(table, spec.y, NUMERIC, "histogram y");
    if (spec.weight !== undefined) requireField(table, spec.weight, ["number"], "histogram weight");
    const bins = (axis: "x" | "y"): BinSpec | undefined =>
      perAxisBins(spec.bins)
        ? (spec.bins as { x?: BinSpec; y?: BinSpec })[axis]
        : (spec.bins as BinSpec | undefined);
    for (const axis of ["x", "y"] as const) {
      const given = bins(axis);
      if (given !== undefined)
        checkBins(given, perAxisBins(spec.bins) ? `histogram bins.${axis}` : "histogram bins");
    }
    const explicit = (axis: "x" | "y") => {
      const given = bins(axis);
      return Array.isArray(given) ? Float64Array.from(given as readonly number[]) : undefined;
    };
    this.#explicit = { x: explicit("x"), y: explicit("y") };
    if (Array.isArray(spec.colors)) checkRamp(spec.colors, "histogram colors", true);
    checkColorScale(spec.colorDomain, spec.colorMidpoint, "histogram", spec.colorType);
  }

  /** The bin definition along an axis. */
  #bins(axis: "x" | "y"): BinSpec | undefined {
    const { bins } = this.spec;
    return perAxisBins(bins)
      ? (bins as { x?: BinSpec; y?: BinSpec })[axis]
      : (bins as BinSpec | undefined);
  }

  #rows: MarkRows | undefined;

  /** What the mark reads of its table now (see marks/rows.ts). */
  rows(): MarkRows {
    this.#rows = rowsOf(this.view ?? this.table, this.#rows);
    return this.#rows;
  }

  channelKind(axis: "x" | "y") {
    return this.table.kind(this.spec[axis]);
  }

  series(
    key: MarkKey,
    _palette: Palette,
    _hidden: ReadonlySet<string>,
    _bands: unknown,
    context: BandContext,
    split = false,
  ): Series[] {
    const id = seriesKey(key, "cells");
    if (split) return [this.#empty(id, context.theme, context.paint)];
    const { positions, revision } = this.rows();
    const zone = context.zone;
    const cached = this.#binned.get(zone);
    if (cached?.revision === revision && cached.series.key === id) return [cached.series];
    this.#forget();
    const [xs, ys] = [this.#numbers("x"), this.#numbers("y")];
    const [rx, ry] = jointRanges(xs, ys, positions, NO_RANGE, NO_RANGE);
    const xEdges = this.#edges("x", rx, zone);
    const yEdges = this.#edges("y", ry, zone);
    const scale: CellScale = { max: 0, min: Infinity };
    const s = this.#count(id, context, xEdges, yEdges, positions && ascending(positions), scale);
    this.#binned.set(zone, { revision, zone, series: s });
    return [s];
  }

  /**
   * Each panel's cells: its rows counted in the bins of its x scale's
   * panels along x and of its y scale's along y. Every panel's cells share
   * one color scale, to the fullest cell of any.
   */
  summarizePanels(
    roster: readonly Series[],
    rows: readonly Uint32Array[],
    xGroupOf: readonly number[],
    _hidden: ReadonlySet<string>,
    _bands: unknown,
    context: BandContext,
    yGroupOf: readonly number[] = xGroupOf,
  ): Series[][] {
    const { revision } = this.rows();
    const zone = context.zone;
    const groups = `${xGroupOf.join()}|${yGroupOf.join()}`;
    const key = rows[0]!;
    const cached = this.#panels.get(key);
    const id = roster[0]!.key;
    if (
      cached?.revision === revision &&
      cached.zone === zone &&
      cached.groups === groups &&
      cached.rows.length === rows.length &&
      cached.rows.every((r, p) => r === rows[p]) &&
      cached.series[0]?.key === id
    ) {
      this.#rosters.set(roster[0]!, cached.series);
      return cached.series.map((s) => [s]);
    }
    this.#forget();
    const [xs, ys] = [this.#numbers("x"), this.#numbers("y")];
    const xRanges: BinRange[] = [];
    const yRanges: BinRange[] = [];
    rows.forEach((panel, p) => {
      const [gx, gy] = [xGroupOf[p]!, yGroupOf[p]!];
      [xRanges[gx], yRanges[gy]] = jointRanges(
        xs,
        ys,
        panel,
        xRanges[gx] ?? NO_RANGE,
        yRanges[gy] ?? NO_RANGE,
      );
    });
    const xEdges = xRanges.map((range) => (range ? this.#edges("x", range, zone) : NO_BINS));
    const yEdges = yRanges.map((range) => (range ? this.#edges("y", range, zone) : NO_BINS));
    const scale: CellScale = { max: 0, min: Infinity };
    const series = rows.map((panel, p) =>
      this.#count(
        id,
        context,
        xEdges[xGroupOf[p]!]!,
        yEdges[yGroupOf[p]!]!,
        ascending(panel),
        scale,
      ),
    );
    this.#panels.set(key, { revision, zone, rows, groups, series });
    this.#rosters.set(roster[0]!, series);
    return series.map((s) => [s]);
  }

  #numbers(axis: "x" | "y"): NumericArray {
    return this.table.numbers(this.spec[axis] as never);
  }

  /** Bin edges along an axis covering `range`: given, or round, or calendar ones for times. */
  #edges(axis: "x" | "y", range: BinRange, zone: TimeZone): Float64Array {
    const explicit = this.#explicit[axis];
    if (explicit) return explicit;
    const time = this.table.kind(this.spec[axis]) === "time";
    const calendar = time
      ? (min: number, max: number, count: number) => calendarEdges(min, max, count, zone)
      : undefined;
    return binEdges(this.#bins(axis), range, sturges(range.finite), calendar);
  }

  /**
   * The series of the cells `rows` (every row without them) fill in the
   * bins of `xEdges` by `yEdges`, its measures raising `scale.max` and
   * lowering `scale.min`.
   */
  #count(
    key: string,
    { theme, paint }: Pick<BandContext, "theme" | "paint">,
    xEdges: Float64Array,
    yEdges: Float64Array,
    rows: Uint32Array | undefined,
    scale: CellScale,
  ): Series {
    const xs = this.#numbers("x");
    const ys = this.#numbers("y");
    this.#binnings.x.add(xEdges);
    this.#binnings.y.add(yEdges);
    const weights =
      this.spec.weight === undefined ? undefined : this.table.numbers(this.spec.weight as never);
    const nx = Math.max(0, xEdges.length - 1);
    const ny = Math.max(0, yEdges.length - 1);
    const grid = new Float64Array(nx * ny);
    const xStep = this.#explicit.x ? 0 : evenStep(xEdges);
    const yStep = this.#explicit.y ? 0 : evenStep(yEdges);
    let [total, inBins, filled] = [0, 0, 0];
    const lost = { x: 0, y: 0, unweighted: 0, negative: 0 };
    const size = rows ? rows.length : xs.length;
    // Without bins, rows are only tested.
    const binned = nx > 0 && ny > 0;
    for (let k = 0; k < size; k++) {
      const row = rows ? rows[k]! : k;
      const x = xs[row]!;
      const y = ys[row]!;
      // A row without x or y is left out; one without a usable weight
      // counts not at all, and otherwise as its weight.
      if (!Number.isFinite(x)) {
        lost.x++;
        continue;
      }
      if (!Number.isFinite(y)) {
        lost.y++;
        continue;
      }
      const weight = weights ? weights[row]! : 1;
      if (!(weight >= 0 && weight < Infinity)) {
        if (weight < 0 && weight > -Infinity) lost.negative++;
        else lost.unweighted++;
        continue;
      }
      if (!binned) continue;
      const c = xStep > 0 ? evenBinOf(xEdges, xStep, x) : binOf(xEdges, x);
      if (c < 0) continue;
      const r = yStep > 0 ? evenBinOf(yEdges, yStep, y) : binOf(yEdges, y);
      if (r < 0) continue;
      const at = r * nx + c;
      if (grid[at] === 0 && weight > 0) filled++;
      grid[at]! += weight;
      total += weight;
      inBins++;
    }
    // The cells holding something (with `threshold: false`, every cell), in cell order.
    const { threshold } = this.spec;
    const every = threshold === false;
    const length = every ? grid.length : filled;
    let columns = new Int32Array(length);
    let lines = new Int32Array(length);
    let counts = new Float64Array(length);
    const centers = { x: centersOf(xEdges), y: centersOf(yEdges) };
    let x = new Float64Array(length);
    let y = new Float64Array(length);
    for (let at = 0, k = 0; at < grid.length; at++) {
      if (!every && !(grid[at]! > 0)) continue;
      const [c, r] = [at % nx, Math.floor(at / nx)];
      [columns[k], lines[k], counts[k]] = [c, r, grid[at]!];
      [x[k], y[k]] = [centers.x[c]!, centers.y[r]!];
      k++;
    }
    let values = this.#measure(counts, columns, lines, xEdges, yEdges, total);
    if (typeof threshold === "number" && threshold > 0) {
      // Cells measuring at most the threshold are left out; totals keep their rows.
      const kept = (_: number, k: number) => values[k]! > threshold;
      [columns, lines, counts] = [columns.filter(kept), lines.filter(kept), counts.filter(kept)];
      [x, y, values] = [x.filter(kept), y.filter(kept), values.filter(kept)];
    }
    for (const value of values) {
      if (value > scale.max) scale.max = value;
      // A cell's share can be too small for a float and measure 0, which a
      // log ramp leaves without paint.
      if (value > 0 && value < scale.min) scale.min = value;
    }
    const cells: Cells = {
      xEdges,
      yEdges,
      xCells: binCells(xEdges, centers.x),
      yCells: binCells(yEdges, centers.y),
      columns,
      rows: lines,
      counts,
      total,
      size,
      inBins,
      lost,
      of: rows,
      index: new CellIndex(columns, lines, values, nx, ny),
      scale,
    };
    const s: Series = {
      key,
      label: this.#label(),
      color: this.#ramp(theme, paint).at(-1)!,
      x,
      y,
      y0: undefined,
      values,
      range: false,
      rows: undefined,
      length: values.length,
      sorted: false,
    };
    this.#cells.set(values, cells);
    return s;
  }

  /** What cells measure, from their counts, as `normalize` says. */
  #measure(
    counts: Float64Array,
    columns: Int32Array,
    rows: Int32Array,
    xEdges: Float64Array,
    yEdges: Float64Array,
    total: number,
  ): Float64Array {
    const normalize = this.spec.normalize ?? "count";
    if (normalize === "count") return counts;
    const share = normalize !== "frequency";
    const perArea = normalize === "frequency" || normalize === "density";
    return Float64Array.from(counts, (count, k) => {
      let value = share ? (total === 0 ? 0 : count / total) : count;
      if (normalize === "percent") value *= 100;
      if (perArea) {
        const c = columns[k]!;
        const r = rows[k]!;
        value /= (xEdges[c + 1]! - xEdges[c]!) * (yEdges[r + 1]! - yEdges[r]!);
      }
      return value;
    });
  }

  #label(): string {
    return this.spec.label ?? MEASURES[this.spec.normalize ?? "count"];
  }

  #ramp(theme: Theme, paint: PaintReader): readonly string[] {
    const fallback = this.spec.colorMidpoint === undefined ? theme.sequential : theme.diverging;
    return rampOf(this.spec.colors, fallback, paint, "histogram colors");
  }

  /** A series of no cells (yet), with its own empty values, for split charts' rosters. */
  #empty(key: string, theme: Theme, paint: PaintReader): Series {
    const values = new Float64Array(0);
    return {
      key,
      label: this.#label(),
      color: this.#ramp(theme, paint).at(-1)!,
      x: NO_BINS,
      y: values,
      y0: undefined,
      values,
      range: false,
      rows: undefined,
      length: 0,
      sorted: false,
    };
  }

  /** The cells a series of this mark counted. */
  cellsOf(s: Series): Cells | undefined {
    return this.#cells.get(s.values);
  }

  /**
   * What the cells of `parts` leave out (model/omissions.ts): rows without
   * an x, then without a y, then without a weight or of a negative one.
   * Rows outside bins given, and in cells at or under `threshold`, are
   * left out as asked.
   */
  omissions(parts: readonly Series[], _frame: Frame, tally: Tally): void {
    const { x, y, weight } = this.spec;
    for (const part of parts) {
      const lost = this.cellsOf(part)?.lost;
      if (!lost) continue;
      tally.add("missing-value", "row", lost.x, x);
      tally.add("missing-value", "row", lost.y, y);
      tally.add("missing-value", "row", lost.unweighted, weight);
      tally.add("negative", "row", lost.negative, weight);
    }
  }

  #forget(): void {
    this.#binnings.x.clear();
    this.#binnings.y.clear();
  }

  /**
   * What the cell keyed `key` groups by (marks/lookups.ts names it by its
   * bins): its bin along x and along y (holding the right edge, the last),
   * and, with weights, rows of a usable weight, as cells count them.
   */
  groupsOf(key: string): readonly ProvenanceGroup[] | undefined {
    const [, x, y, ...rest] = JSON.parse(key) as unknown[];
    if (!Array.isArray(x) || !Array.isArray(y) || rest.length > 0) return undefined;
    const { weight } = this.spec;
    const across = binGroup(this.spec.x, x as [number, number], this.#binnings.x);
    const down = binGroup(this.spec.y, y as [number, number], this.#binnings.y);
    if (!across || !down) return undefined;
    return [across, down, ...(weight === undefined ? [] : [weighed(weight)])];
  }

  /**
   * How many of each cell's rows the selection holds, and their weight, and
   * how many rows each cell has, kept while the selection and the cells are
   * the same: without weights, for a store's selection, by what changed in
   * it once what follows changes has loaded (`cellCounts`); else one pass
   * over the rows the cells counted, summing weights in the rows' order.
   */
  #picked(cells: Cells, drawing: SelectionDrawing, values: NumericArray): Picked {
    const { selected } = drawing;
    let byCells = picks.get(selected);
    if (!byCells) {
      byCells = new WeakMap();
      picks.set(selected, byCells);
    }
    const known = byCells.get(cells);
    if (known) return known;
    const count = cells.counts.length;
    const picked = {
      rows: new Float64Array(count),
      weights: new Float64Array(count),
      all: new Float64Array(count),
      values: new Float64Array(count).fill(Number.NaN),
    };
    const weights =
      this.spec.weight === undefined ? undefined : this.table.numbers(this.spec.weight as never);
    const rows = this.#cellRows(cells);
    // Other bytes than those drawn last are a change, which loads what follows changes.
    const { membership } = drawing;
    const drawn = this.#drawnSelection;
    this.#drawnSelection = selected;
    const updates = membership && heatmapUpdates(drawn !== undefined && drawn !== selected);
    if (!weights && updates) {
      // A cell's rows are its count, and its selected rows their weight.
      const counts = updates.cellCounts(rows, membership!, selected);
      for (let k = 0; k < count; k++) {
        picked.rows[k] = picked.weights[k] = counts[k]!;
        picked.all[k] = cells.counts[k]!;
        if (counts[k]! > 0) picked.values[k] = values[k]!;
      }
    } else
      rows.forEach((at, row) => {
        picked.all[at]!++;
        if (selected[row] !== 1) return;
        picked.rows[at]!++;
        picked.weights[at]! += weights ? weights[row]! : 1;
        picked.values[at] = values[at]!;
      });
    byCells.set(cells, picked);
    return picked;
  }

  /** The cells as a selection's rows are counted in them: each row's cell, as the rows were counted. */
  #cellRows(cells: Cells): CellRows {
    const known = cellRows.get(cells);
    if (known) return known;
    const { xEdges, yEdges, of: rows } = cells;
    const count = cells.counts.length;
    const nx = Math.max(0, xEdges.length - 1);
    const ny = Math.max(0, yEdges.length - 1);
    // Each bin pair's cell, -1 for those holding nothing.
    const cellAt = new Int32Array(nx * ny).fill(-1);
    for (let k = 0; k < count; k++) cellAt[cells.rows[k]! * nx + cells.columns[k]!] = k;
    const xs = this.#numbers("x");
    const ys = this.#numbers("y");
    const weights =
      this.spec.weight === undefined ? undefined : this.table.numbers(this.spec.weight as never);
    const xStep = this.#explicit.x ? 0 : evenStep(xEdges);
    const yStep = this.#explicit.y ? 0 : evenStep(yEdges);
    const cellOf = (row: number) => {
      // As counted: rows without a usable weight are in no cell.
      const weight = weights ? weights[row]! : 1;
      if (!(weight >= 0 && weight < Infinity)) return -1;
      const c = xStep > 0 ? evenBinOf(xEdges, xStep, xs[row]!) : binOf(xEdges, xs[row]!);
      if (c < 0) return -1;
      const r = yStep > 0 ? evenBinOf(yEdges, yStep, ys[row]!) : binOf(yEdges, ys[row]!);
      return r < 0 ? -1 : cellAt[r * nx + c]!;
    };
    const made: CellRows = {
      key: cells,
      count,
      // A facet panel's cells count its own rows alone.
      cellOf: (row) => (!rows || hasRow(rows, row) ? cellOf(row) : -1),
      forEach(visit) {
        const length = rows ? rows.length : xs.length;
        for (let k = 0; k < length && count > 0; k++) {
          const row = rows ? rows[k]! : k;
          const at = cellOf(row);
          if (at >= 0) visit(at, row);
        }
      },
    };
    cellRows.set(cells, made);
    return made;
  }

  /**
   * The cells with a selection's rows in them: the image dimmed, and in
   * each cell holding selected rows a square of its color covering the
   * share of its weight they are (see cell-selection.ts).
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const s = series[0];
    const cells = s && this.cellsOf(s);
    if (!s || !cells || s.length === 0 || frame.hidden.has(s.key)) return [];
    const colors = this.#colorScale(cells, frame.theme, frame.paint);
    if (!colors) return [];
    const whole = this.geometry(series, frame).flatMap(drawing.dim);
    const picked = this.#picked(cells, drawing, s.values);
    this.#selected.set(s, picked);
    // Cells whose measure overflowed are left out of the image, and so of the selection's squares.
    const shown = (k: number) => picked.rows[k]! > 0 && Number.isFinite(s.values[k]!);
    let held = 0;
    for (let k = 0; k < s.length; k++) held += shown(k) ? 1 : 0;
    // An image of no cell draws nothing.
    if (held === 0) return whole;
    const { x, y } = frame;
    const { xEdges, yEdges, columns, rows } = cells;
    // The narrowest bins along each axis, in pixels.
    const smallest = (edges: Float64Array, scale: PositionScale) => {
      let least = Infinity;
      for (let i = 0; i + 1 < edges.length; i++)
        least = Math.min(least, Math.abs(scale.map(edges[i + 1]!) - scale.map(edges[i]!)));
      return least;
    };
    const key = `${s.key}|selected`;
    const squares = drawing.squares(
      {
        count: s.length,
        held,
        size: [smallest(xEdges, x), smallest(yEdges, y)],
        box: (k) => [
          x.map(xEdges[columns[k]!]!),
          y.map(yEdges[rows[k]!]!),
          x.map(xEdges[columns[k]! + 1]!),
          y.map(yEdges[rows[k]! + 1]!),
        ],
        share: (k) => (shown(k) ? picked.weights[k]! / cells.counts[k]! : 0),
        color: (k) => colors.color(s.values[k]!),
      },
      key,
    );
    const drawn = squares ?? this.#image(s, frame, cells, colors, picked.values, key);
    return [...whole, ...drawn.map(drawing.shown)];
  }

  /**
   * The scale coloring cells: over `colorDomain`, or from 0 (on a log
   * scale, the emptiest cell holding something) to the fullest cell; when
   * every cell is drawn and all are empty, a linear scale from 0 to 1, so
   * that they take its lowest color.
   */
  #colorScale(
    cells: Cells | undefined,
    theme: Theme,
    paint: PaintReader,
  ): SequentialScale | undefined {
    const { colorDomain, colorType, colorMidpoint, threshold } = this.spec;
    const scale = cells?.scale;
    const low = colorType === "log" ? scale?.min : 0;
    const domain =
      colorDomain ??
      (scale && scale.max > 0
        ? ([low!, scale.max] as const)
        : scale && threshold === false && colorType !== "log"
          ? ([0, 1] as const)
          : undefined);
    if (!domain) return undefined;
    return new SequentialScale(domain, this.#ramp(theme, paint), colorMidpoint, colorType);
  }

  /**
   * The cells' legend. Panels share one scale, whose top the panels'
   * counts set; a split chart's roster names it through the cells of the
   * panels it was counted with.
   */
  legends(
    series: readonly Series[],
    theme: Theme,
    _format: unknown,
    paint: PaintReader,
  ): LegendPart[] {
    const s = series[0];
    if (!s) return [];
    const cells = this.cellsOf(s) ?? this.#rosterCells(s);
    const scale = this.#colorScale(cells, theme, paint);
    if (!scale) return [];
    const { domain, midpoint, type } = scale;
    const title = this.#label();
    return [rampLegend({ stops: scale.legendStops(), domain, title, midpoint, type })];
  }

  /** For a split chart's roster series, the cells of the first panel counted for it. */
  #rosterCells(roster: Series): Cells | undefined {
    const panels = this.#rosters.get(roster);
    return panels?.[0] && this.cellsOf(panels[0]);
  }

  /** Cells are colored by what they measure, so the legend shows the ramp instead of series. */
  legendEntry(): false {
    return false;
  }

  xExtent(series: readonly Series[], log: boolean) {
    return this.#edgeExtent(series, "x", log);
  }

  yExtent(series: readonly Series[], _x0: number, _x1: number, log: boolean) {
    return this.#edgeExtent(series, "y", log);
  }

  /**
   * The outer edges of the bins of every panel with rows in its bins along
   * an axis, whether or not `threshold` leaves cells to draw, or with cells
   * drawn though empty (`threshold: false`).
   */
  #edgeExtent(
    series: readonly Series[],
    axis: "x" | "y",
    log: boolean,
  ): readonly [number, number] | undefined {
    if (log)
      throw new Error(
        `histogram ${axis}: cells cannot go on a log ${axis} axis yet; use a linear one`,
      );
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      const cells = this.cellsOf(s);
      if (!cells || (cells.inBins === 0 && s.length === 0)) continue;
      const edges = axis === "x" ? cells.xEdges : cells.yEdges;
      lo = Math.min(lo, edges[0]!);
      hi = Math.max(hi, edges[edges.length - 1]!);
    }
    return lo <= hi ? ([lo, hi] as const) : undefined;
  }

  geometry(series: readonly Series[], frame: Frame): RasterGeometry[] {
    const s = series[0];
    // Series are kept between scenes: drawn so, no selection is drawn with it.
    if (s) this.#selected.delete(s);
    const cells = s && this.cellsOf(s);
    if (!s || !cells || s.length === 0 || frame.hidden.has(s.key)) return [];
    const colors = this.#colorScale(cells, frame.theme, frame.paint);
    if (!colors) return [];
    return this.#image(s, frame, cells, colors, s.values, s.key);
  }

  /**
   * The image of the cells of `s`, each colored by its value in `values`
   * (missing values leave a cell out), keyed `key`, as its buffers are.
   */
  #image(
    s: Series,
    frame: Frame,
    cells: Cells,
    colors: SequentialScale,
    values: NumericArray,
    key: string,
  ): RasterGeometry[] {
    const { x, y, plot } = frame;
    if (x.breaks)
      throw new Error("histogram x: 2D histograms cannot leave out time breaks yet; drop x.breaks");
    const inputs = [
      values,
      colors.domain[0],
      colors.domain[1],
      frame.theme,
      ...x.domain,
      ...x.range,
      ...y.domain,
      ...y.range,
      plot.x,
      plot.y,
      plot.width,
      plot.height,
      frame.rasterRatio,
    ];
    // An unchanged frame draws the image last painted into the series'
    // buffer again, without placing a cell.
    let pixels = frame.bytes(key, "raster", 0);
    let last = painted.get(pixels.buffer);
    if (
      !last ||
      last.inputs.length !== inputs.length ||
      !last.inputs.every((v, i) => v === inputs[i])
    ) {
      const buffer = (stage: string, length: number) => frame.doubles(key, stage, length);
      const nx = cells.xEdges.length - 1;
      const ny = cells.yEdges.length - 1;
      const axes = rasterAxes(
        { scale: x, cells: cells.xCells, places: undefined, count: nx },
        { scale: y, cells: cells.yCells, places: undefined, count: ny },
        plot,
        frame.rasterRatio,
        buffer,
      );
      if (!axes) return [];
      const [across, down] = axes;
      const count = across.size * down.size;
      pixels = frame.bytes(key, "raster", count * 4);
      // The cells' own index, or of those `values` keeps.
      let shown: CellIndex | undefined;
      const indexOf = () =>
        (shown ??=
          values === s.values
            ? cells.index
            : new CellIndex(
                cells.columns,
                cells.rows,
                values,
                cells.xEdges.length - 1,
                cells.yEdges.length - 1,
              ));
      const source = {
        x: cells.columns,
        y: cells.rows,
        values,
        rows: undefined,
        length: s.length,
        index: indexOf,
      };
      // Kept for the buffer while its size is, so drawings put only new revisions.
      const known = painted.get(pixels.buffer)?.source;
      const image =
        known?.columns === across.size && known.rows === down.size
          ? known
          : new ImageSource(pixels, across.size, down.size);
      paint(source, across, down, colors, "mean", image.pixels, (stage) => buffer(stage, count));
      image.changed();
      let shapes: RasterCells | null | undefined;
      const edges = (axis: "x" | "y", cell: number) => {
        const [bins, scale] = axis === "x" ? [cells.xEdges, x] : [cells.yEdges, y];
        return [scale.map(bins[cell]!), scale.map(bins[cell + 1]!)] as const;
      };
      last = {
        inputs,
        image: [across.from, across.to, across.size, down.from, down.to, down.size],
        source: image,
        cells: () => {
          if (shapes === undefined)
            shapes = cellShapes(indexOf(), values, edges, colors, plot) ?? null;
          return shapes ?? undefined;
        },
      };
      painted.set(pixels.buffer, last);
    }
    const [x0, x1, columns, y0, y1, rows] = last.image as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return [
      {
        kind: "raster",
        draw: rasterDrawing,
        key,
        x: x0,
        y: y0,
        width: x1 - x0,
        height: y1 - y0,
        columns,
        rows,
        pixels: last.source.pixels,
        source: last.source,
        cells: last.cells,
      },
    ];
  }

  /**
   * Its cells are found under the pointer where its image draws them, else
   * the nearest within reach; named and bounded by their bins (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.histogram2d(this, drawn, query);
  }

  /** The cell under a pixel: in the bins its x and y fall in, if it holds something. */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    const s = series[0];
    if (!s || frame.hidden.has(s.key)) return undefined;
    const position = this.binAt(s, px, py, frame);
    return position < 0 ? undefined : { series: s, position, distance: 0 };
  }

  /** Whether the cell at `position` is painted: on a log ramp, only those measuring above zero. */
  drawsCell(s: Series, position: number): boolean {
    return this.spec.colorType !== "log" || s.values[position]! > 0;
  }

  /** Inspection passes cells a log ramp leaves without paint. */
  shows(s: Series, row: number): boolean {
    return this.drawsCell(s, row);
  }

  /** The position of the cell of `s` drawn under a pixel, or -1. Clicks read it. */
  binAt(s: Series, px: number, py: number, frame: Pick<Frame, "x" | "y">): number {
    const cells = this.cellsOf(s);
    if (!cells) return -1;
    const c = cells.xCells.find(frame.x.invert(px));
    const r = cells.yCells.find(frame.y.invert(py));
    const position = c < 0 || r < 0 ? -1 : cells.index.find(c, r);
    return position >= 0 && this.drawsCell(s, position) ? position : -1;
  }

  /** A cell's center, where its marker sits and lassos find it. */
  pointAnchor(s: Series, row: number, frame: Frame): readonly [number, number] | undefined {
    const px = frame.x.map(s.x[row]!);
    const py = frame.y.map(s.y[row]!);
    return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : undefined;
  }

  /** The color a cell is drawn in. */
  pointColor(s: Series, row: number, theme: Theme, paint: PaintReader): string {
    return this.#colorScale(this.cellsOf(s), theme, paint)?.color(s.values[row]!) ?? s.color;
  }

  /** A cell's bins, by field. */
  pointLabel(s: Series, row: number, format: AxisFormat): string {
    const cells = this.cellsOf(s)!;
    const [c, r] = [cells.columns[row]!, cells.rows[row]!];
    const { x, y } = this.spec;
    return (
      `${x} ${format.x(cells.xEdges[c]!)} – ${format.x(cells.xEdges[c + 1]!)}, ` +
      `${y} ${format.y(cells.yEdges[r]!)} – ${format.y(cells.yEdges[r + 1]!)}`
    );
  }

  /** What a cell measures; while a selection is drawn, how much of it is selected. */
  pointText(s: Series, row: number, format: AxisFormat): string {
    const text = format.value(s.values[row]!);
    const picked = this.#selected.get(s);
    if (!picked) return text;
    const f = format.value;
    const all = picked.all[row]!;
    const weight = this.spec.weight;
    return `${text}; ${f(picked.rows[row]!)} of ${f(all)} ${all === 1 ? "row" : "rows"} selected${weight === undefined ? "" : `, ${weight} ${f(picked.weights[row]!)} of ${f(this.cellsOf(s)!.counts[row]!)}`}`;
  }

  stepCell(
    s: Series,
    position: number,
    columns: number,
    rows: number,
    frame: { x: PositionScale; y: PositionScale },
    page = false,
  ): number | undefined {
    const cells = this.cellsOf(s);
    const stops = this.spec.colorType === "log" ? (k: number) => this.drawsCell(s, k) : undefined;
    return cells && stepCell(cells.index, position, columns, rows, frame, {}, stops, { page });
  }

  /** The cell counting a row, as `summarized` says: its x and y binned, with a usable weight; -1 for none. */
  summaries(s: Series): (row: number) => number {
    const cells = this.cellsOf(s)!;
    const xs = this.#numbers("x");
    const ys = this.#numbers("y");
    const weights =
      this.spec.weight === undefined ? undefined : this.table.numbers(this.spec.weight as never);
    // A value's bin: from its left edge up to its right one, the last bin's included.
    const binOf = (edges: Float64Array, value: number) => {
      const last = edges.length - 2;
      if (!(value >= edges[0]! && value <= edges[last + 1]!)) return -1;
      return Math.min(upperBound(edges, value) - 1, last);
    };
    // Each cell's position by its bins, whatever its measure (the cell index leaves out cells
    // of none, which `summarized` still counts rows in).
    const across = cells.xEdges.length - 1;
    const positions = new Map<number, number>();
    for (let k = 0; k < cells.columns.length; k++)
      positions.set(cells.rows[k]! * across + cells.columns[k]!, k);
    return (row) => {
      const weight = weights ? weights[row]! : 1;
      if (!(weight >= 0 && weight < Infinity)) return -1;
      const c = binOf(cells.xEdges, xs[row]!);
      const r = binOf(cells.yEdges, ys[row]!);
      return c < 0 || r < 0 ? -1 : (positions.get(r * across + c) ?? -1);
    };
  }

  /** Whether a row is counted in the cell at `position`: its x and y in the cell's bins, and a usable weight. */
  summarized(s: Series, position: number): (row: number) => boolean {
    const cells = this.cellsOf(s)!;
    const [c, r] = [cells.columns[position]!, cells.rows[position]!];
    const xs = this.#numbers("x");
    const ys = this.#numbers("y");
    const weights =
      this.spec.weight === undefined ? undefined : this.table.numbers(this.spec.weight as never);
    const inBin = (edges: Float64Array, bin: number, value: number) =>
      value >= edges[bin]! &&
      (bin === edges.length - 2 ? value <= edges[bin + 1]! : value < edges[bin + 1]!);
    return (row) => {
      const weight = weights ? weights[row]! : 1;
      return (
        weight >= 0 &&
        weight < Infinity &&
        inBin(cells.xEdges, c, xs[row]!) &&
        inBin(cells.yEdges, r, ys[row]!)
      );
    };
  }

  /**
   * How many values the cells counted, in how many bins over what ranges,
   * and the fullest cell, over every panel.
   */
  summarize(parts: readonly Series[], name: string, { format, locale }: SummaryContext): string {
    const f = (value: number) => formatNumber(value, locale);
    let [values, outside, cellCount] = [0, 0, 0];
    let grid: { nx: number; ny: number; x: [number, number]; y: [number, number] } | undefined;
    let shared = true;
    let fullest: { cells: Cells; k: number; count: number } | undefined;
    for (const part of parts) {
      const cells = this.cellsOf(part);
      if (!cells) continue;
      values += cells.inBins;
      outside += cells.size - cells.inBins;
      cellCount += part.length;
      const { xEdges, yEdges } = cells;
      if (xEdges.length < 2 || yEdges.length < 2) continue;
      const own = {
        nx: xEdges.length - 1,
        ny: yEdges.length - 1,
        x: [xEdges[0]!, xEdges[xEdges.length - 1]!] as [number, number],
        y: [yEdges[0]!, yEdges[yEdges.length - 1]!] as [number, number],
      };
      if (grid && (grid.nx !== own.nx || grid.ny !== own.ny || grid.x[0] !== own.x[0]))
        shared = false;
      grid ??= own;
      for (let k = 0; k < part.length; k++)
        if (!fullest || cells.counts[k]! > fullest.count)
          fullest = { cells, k, count: cells.counts[k]! };
    }
    const weight = this.spec.weight;
    const left =
      outside > 0
        ? `; ${f(outside)} missing ${this.spec.x} or ${this.spec.y}${weight === undefined ? "" : ` or ${weight}`}, or outside the bins`
        : "";
    // Cells a threshold leaves out, every one of them.
    const { threshold = 0 } = this.spec;
    const hidden = threshold !== false && threshold > 0;
    if (values === 0 || !grid || (!fullest && !hidden)) return `${name}: no values in bins${left}`;
    const where = shared
      ? `${grid.nx} by ${grid.ny} bins of ${this.spec.x} from ${format.x(grid.x[0])} to ${format.x(grid.x[1])} and ${this.spec.y} from ${format.y(grid.y[0])} to ${format.y(grid.y[1])}`
      : "the bins of each panel";
    const counted = `${f(values)} ${values === 1 ? "value" : "values"}`;
    if (!fullest)
      return `${name}: ${counted} in ${where}, every cell measuring at most ${f(+threshold)}${left}`;
    const { cells, k, count } = fullest;
    const [c, r] = [cells.columns[k]!, cells.rows[k]!];
    return (
      `${name}: ${counted} in ${f(cellCount)} ` +
      `${cellCount === 1 ? "cell" : "cells"} of ${where}; the fullest, ${this.spec.x} ` +
      `${format.x(cells.xEdges[c]!)} – ${format.x(cells.xEdges[c + 1]!)} and ${this.spec.y} ` +
      `${format.y(cells.yEdges[r]!)} – ${format.y(cells.yEdges[r + 1]!)}, holds ` +
      `${weight === undefined ? "" : `${weight} `}${f(count)}${left}`
    );
  }
}

/** Sturges' rule for `count` values, at most 50 bins. */
function sturges(count: number): number {
  return Math.min(50, Math.ceil(Math.log2(Math.max(1, count))) + 1);
}

/** Calendar boundaries in `zone`, about `count` bins covering [min, max]. */
function calendarEdges(min: number, max: number, count: number, zone: TimeZone): number[] {
  const [lo, hi] = niceTimeDomain(min, max, count, zone);
  const edges = timeTicks(lo, hi, chooseInterval(hi - lo, count), zone);
  if (edges[0] !== lo) edges.unshift(lo);
  if (edges[edges.length - 1] !== hi) edges.push(hi);
  return edges;
}

/** `x` and `y` ranges widened by the rows (every row without them) where both are values. */
function jointRanges(
  xs: NumericArray,
  ys: NumericArray,
  rows: Uint32Array | undefined,
  x: BinRange,
  y: BinRange,
): [BinRange, BinRange] {
  let [xMin, xMax, yMin, yMax] = [x.min, x.max, y.min, y.max];
  let pairs = 0;
  const length = rows ? rows.length : xs.length;
  for (let k = 0; k < length; k++) {
    const row = rows ? rows[k]! : k;
    const a = xs[row]!;
    const b = ys[row]!;
    if (!(Number.isFinite(a) && Number.isFinite(b))) continue;
    pairs++;
    if (a < xMin) xMin = a;
    if (a > xMax) xMax = a;
    if (b < yMin) yMin = b;
    if (b > yMax) yMax = b;
  }
  return [
    { min: xMin, max: xMax, finite: x.finite + pairs },
    { min: yMin, max: yMax, finite: y.finite + pairs },
  ];
}

/** Bins along an axis as cells: from each edge to the next, on a lattice when evenly spaced. */
function binCells(edges: Float64Array, centers: Float64Array): AxisCells {
  const n = centers.length;
  const lower = edges.subarray(0, n);
  const upper = edges.subarray(1, n + 1);
  const step = evenStep(edges);
  const lattice =
    step > 0 ? { start: edges[0]!, width: step, slots: undefined, size: n } : undefined;
  return new AxisCells(centers, lower, upper, new Int32Array(0), lattice);
}
