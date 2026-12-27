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
import { indexIn } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import type { RowView } from "../data/row-view.ts";
import type { NumberField, NumericField, Schema, Table } from "../data/table.ts";
import { formatNumber } from "../format/format.ts";
import { CellIndex } from "../lod/cell-index.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { Tally } from "../model/omissions.ts";
import { checkRampOptions, rampScale, type SequentialScale } from "../scale/ramp.ts";
import type { PositionScale } from "../scale/scale.ts";
import { calendarEdges } from "../scale/time.ts";
import type { Geometry, RasterGeometry } from "../scene/scene.ts";
import type {
  BinMeasure,
  BinSpec,
  Clip,
  ColorType,
  Frozen,
  Histogram2DSpec,
} from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { CountedCellsMark, type Place } from "./counted-cells.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import { fieldName } from "./field-text.ts";
import { AxisCells, stepCell } from "./heatmap-cells.ts";
import {
  cellRaster,
  cellShapes,
  type ImageSource,
  paint,
  rasterAxes,
  sameInputs,
  sourceIn,
} from "./heatmap-raster.ts";
import { histogramFormError, perAxisBins } from "./histogram-input.ts";
import {
  type AxisFormat,
  type BandContext,
  type CellRows,
  type Frame,
  type Mark,
  type MarkKey,
  NUMERIC,
  type Palette,
  requireField,
  type SelectionDrawing,
  type SummaryContext,
  seriesKey,
  type TimeSettings,
  timeKey,
} from "./mark.ts";
import { ascending } from "./rows.ts";
import type { Series } from "./series.ts";
import type { SummaryTooltip } from "./summary-tooltip.ts";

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
  tooltip?: SummaryTooltip<S, BinMeasure>;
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
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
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

/** What a selection holds of each cell: its selected rows' count and weight. */
interface Picked {
  rows: Float64Array;
  weights: Float64Array;
  /** The cells' values where they hold selected rows, missing elsewhere, for an image of them. */
  values: Float64Array;
}

/** One chart's cells: bins and counts over the whole table, as of its version. */
interface Binned {
  revision: string;
  series: Series;
}

/** What each raster buffer holds, keyed by the buffer, whichever 2D histogram painted it. */
const painted = new WeakMap<
  ArrayBuffer,
  { inputs: readonly unknown[]; raster: RasterGeometry; source: ImageSource }
>();

/**
 * A 2D histogram. Bins are computed from the rows whose x and y are both
 * values (with facets, from the rows of the panels sharing each axis'
 * scale); each row counts as 1 or its weight in the cell of its bins, the
 * last bin along each axis holding its right edge. Cells holding nothing are
 * not drawn and have no tooltip, as Seaborn leaves them; tooltips name a
 * cell's two bins and what it measures, and clicks select its rows.
 */
export class Histogram2DMark
  extends CountedCellsMark<Histogram2DSpec, Cells, Picked>
  implements Mark<Frozen<Histogram2DSpec>>
{
  protected readonly shapes = "cells";
  /** Explicit edges per axis, used as given. */
  readonly #explicit: { x: Float64Array | undefined; y: Float64Array | undefined };
  /** One chart's cells per time zone and first day of the week (`timeKey`). */
  readonly #binned = new Map<string, Binned>();
  /** How many rows each cell of a weighted histogram holds, counted as first asked for. */
  readonly #rowCounts = new WeakMap<Cells, Float64Array>();
  /** The edges cells were last counted in along each axis, for what cells group by (see `groupsOf`). */
  readonly #binnings = { x: new Set<Float64Array>(), y: new Set<Float64Array>() };

  constructor(input: Histogram2DSpec, table: Table<Schema>, view?: RowView) {
    super(input, table, view);
    const spec = this.spec;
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
    checkRampOptions(spec);
  }

  /** The bin definition along an axis. */
  #bins(axis: "x" | "y"): BinSpec | undefined {
    const { bins } = this.spec;
    return perAxisBins(bins)
      ? (bins as { x?: BinSpec; y?: BinSpec })[axis]
      : (bins as BinSpec | undefined);
  }

  protected labelIn(): string {
    return this.spec.label ?? MEASURES[this.spec.normalize ?? "count"];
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
    if (split)
      return [
        this.inChart(this.seriesOf(id, undefined, NO_BINS, NO_BINS, new Float64Array(0)), context),
      ];
    const { positions, revision } = this.rows();
    const time = timeKey(context);
    const cached = this.#binned.get(time);
    if (cached?.revision === revision && cached.series.key === id)
      return [this.inChart(cached.series, context)];
    this.#forget();
    const [xs, ys] = [this.numbers(this.spec.x), this.numbers(this.spec.y)];
    const [rx, ry] = jointRanges(xs, ys, positions, NO_RANGE, NO_RANGE);
    const xEdges = this.#edges("x", rx, context);
    const yEdges = this.#edges("y", ry, context);
    const scale: CellScale = { max: 0, min: Infinity };
    const s = this.#count(id, xEdges, yEdges, positions && ascending(positions), scale);
    this.#binned.set(time, { revision, series: s });
    return [this.inChart(s, context)];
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
    const groups = `${xGroupOf.join()}|${yGroupOf.join()}|${timeKey(context)}`;
    return this.split(roster, rows, groups, context, () => {
      this.#forget();
      const [xs, ys] = [this.numbers(this.spec.x), this.numbers(this.spec.y)];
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
      const xEdges = xRanges.map((range) => (range ? this.#edges("x", range, context) : NO_BINS));
      const yEdges = yRanges.map((range) => (range ? this.#edges("y", range, context) : NO_BINS));
      const scale: CellScale = { max: 0, min: Infinity };
      return rows.map((panel, p) =>
        this.#count(
          roster[0]!.key,
          xEdges[xGroupOf[p]!]!,
          yEdges[yGroupOf[p]!]!,
          ascending(panel),
          scale,
        ),
      );
    });
  }

  /** Bin edges along an axis covering `range`: given, or round, or calendar ones for times. */
  #edges(axis: "x" | "y", range: BinRange, { zone, weekStart }: TimeSettings): Float64Array {
    const explicit = this.#explicit[axis];
    if (explicit) return explicit;
    const time = this.table.kind(this.spec[axis]) === "time";
    const calendar = time
      ? (min: number, max: number, count: number) => calendarEdges(min, max, count, zone, weekStart)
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
    xEdges: Float64Array,
    yEdges: Float64Array,
    rows: Uint32Array | undefined,
    scale: CellScale,
  ): Series {
    const xs = this.numbers(this.spec.x);
    const ys = this.numbers(this.spec.y);
    this.#binnings.x.add(xEdges);
    this.#binnings.y.add(yEdges);
    const weights = this.numbers(this.spec.weight);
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
      size,
      inBins,
      lost,
      of: rows,
      index: new CellIndex(columns, lines, values, nx, ny),
      scale,
    };
    return this.seriesOf(key, cells, x, y, values);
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
   * How many rows a cell holds: without weights its count; with them, by a
   * pass over the rows the cells counted, made once.
   */
  protected rowsIn(s: Series, row: number): number {
    const cells = this.cellsOf(s)!;
    if (this.spec.weight === undefined) return cells.counts[row]!;
    let counts = this.#rowCounts.get(cells);
    if (!counts) {
      const all = new Float64Array(cells.counts.length);
      this.cellRows(cells).forEach((at) => {
        all[at]!++;
      });
      counts = all;
      this.#rowCounts.set(cells, counts);
    }
    return counts[row]!;
  }

  /**
   * How many of each cell's rows the selection holds, and their weight:
   * with weights, by a pass over the rows the cells counted, summing them
   * in the rows' order.
   */
  #picked(cells: Cells, drawing: SelectionDrawing, values: NumericArray): Picked {
    const { selected } = drawing;
    const weights = this.numbers(this.spec.weight);
    return this.heldOf(cells, drawing, weights !== undefined, (rows, counts) => {
      const count = cells.counts.length;
      const picked = {
        rows: new Float64Array(count),
        weights: new Float64Array(count),
        values: new Float64Array(count).fill(Number.NaN),
      };
      if (counts)
        // A cell's rows are its count, and its selected rows their weight.
        for (let k = 0; k < count; k++) {
          picked.rows[k] = picked.weights[k] = counts[k]!;
          if (counts[k]! > 0) picked.values[k] = values[k]!;
        }
      else
        rows.forEach((at, row) => {
          if (selected[row] !== 1) return;
          picked.rows[at]!++;
          picked.weights[at]! += weights ? weights[row]! : 1;
          picked.values[at] = values[at]!;
        });
      return picked;
    });
  }

  /** The cells as a selection's rows are counted in them: each row's cell, as the rows were counted. */
  protected countedRows(cells: Cells): CellRows {
    const { xEdges, yEdges, of: rows } = cells;
    const count = cells.counts.length;
    const nx = Math.max(0, xEdges.length - 1);
    const ny = Math.max(0, yEdges.length - 1);
    // Each bin pair's cell, -1 for those holding nothing.
    const cellAt = new Int32Array(nx * ny).fill(-1);
    for (let k = 0; k < count; k++) cellAt[cells.rows[k]! * nx + cells.columns[k]!] = k;
    const xs = this.numbers(this.spec.x);
    const ys = this.numbers(this.spec.y);
    const weights = this.numbers(this.spec.weight);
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
    return {
      key: cells,
      count,
      // A facet panel's cells count its own rows alone.
      cellOf: (row) => (!rows || indexIn(rows, row) >= 0 ? cellOf(row) : -1),
      forEach(visit) {
        const length = rows ? rows.length : xs.length;
        for (let k = 0; k < length && count > 0; k++) {
          const row = rows ? rows[k]! : k;
          const at = cellOf(row);
          if (at >= 0) visit(at, row);
        }
      },
    };
  }

  /**
   * The cells with a selection's rows in them: the image dimmed, and in
   * each cell holding selected rows a square of its color covering the
   * share of its weight they are (see cell-selection.ts).
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const found = this.shown(series, frame);
    if (!found) return [];
    const { s, cells, colors } = found;
    const whole = this.geometry(series, frame).flatMap(drawing.dim);
    const picked = this.#picked(cells, drawing, s.values);
    this.selected.set(s, picked);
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
  protected colorScale(
    cells: Cells | undefined,
    theme: Theme,
    paint: PaintReader,
  ): SequentialScale | undefined {
    const { colorDomain, colorType, threshold } = this.spec;
    const scale = cells?.scale;
    const low = colorType === "log" ? scale?.min : 0;
    const domain =
      colorDomain ??
      (scale && scale.max > 0
        ? ([low!, scale.max] as const)
        : scale && threshold === false && colorType !== "log"
          ? ([0, 1] as const)
          : undefined);
    return rampScale(this.spec, domain, theme, paint);
  }

  /**
   * The outer edges of the bins of a panel with rows in its bins along an
   * axis, whether or not `threshold` leaves cells to draw, or with cells
   * drawn though empty (`threshold: false`).
   */
  protected covers(s: Series, axis: "x" | "y"): readonly [number, number] | undefined {
    const cells = this.cellsOf(s);
    if (!cells || (cells.inBins === 0 && s.length === 0)) return undefined;
    const edges = axis === "x" ? cells.xEdges : cells.yEdges;
    return [edges[0]!, edges.at(-1)!];
  }

  geometry(series: readonly Series[], frame: Frame): RasterGeometry[] {
    // Series are kept between scenes: drawn so, no selection is drawn with it.
    if (series[0]) this.selected.delete(series[0]);
    const shown = this.shown(series, frame);
    if (!shown) return [];
    const { s, cells, colors } = shown;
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
      colors.stops.join(),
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
    if (!last || !sameInputs(last.inputs, inputs)) {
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
      const image = sourceIn(pixels, painted.get(pixels.buffer)?.source, across, down);
      paint(source, across, down, colors, "mean", image.pixels, (stage) => buffer(stage, count));
      image.changed();
      const edges = (axis: "x" | "y", cell: number) => {
        const [bins, scale] = axis === "x" ? [cells.xEdges, x] : [cells.yEdges, y];
        return [scale.map(bins[cell]!), scale.map(bins[cell + 1]!)] as const;
      };
      last = {
        inputs,
        raster: cellRaster(key, image, across, down, colors.opaque, () =>
          cellShapes(indexOf(), values, edges, colors, plot),
        ),
        source: image,
      };
      painted.set(pixels.buffer, last);
    }
    return [{ ...last.raster }];
  }

  /**
   * Its cells are found under the pointer where its image draws them, else
   * the nearest within reach; named and bounded by their bins (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.histogram2d(this, drawn, query);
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

  /** A cell's bin along an axis. */
  protected placeOf(s: Series, row: number, axis: "x" | "y"): Place {
    const { xEdges, yEdges, columns, rows } = this.cellsOf(s)!;
    const [edges, bin] = axis === "x" ? [xEdges, columns[row]!] : [yEdges, rows[row]!];
    return { from: edges[bin]!, to: edges[bin + 1]! };
  }

  /** What a cell measures; while a selection is drawn, how much of it is selected. */
  pointText(s: Series, row: number, format: AxisFormat): string {
    const text = format.value(s.values[row]!);
    const picked = this.selected.get(s);
    if (!picked) return text;
    const f = format.value;
    const all = this.rowsIn(s, row);
    const weight = this.spec.weight;
    return `${text}; ${f(picked.rows[row]!)} of ${f(all)} ${all === 1 ? "row" : "rows"} selected${weight === undefined ? "" : `, ${fieldName(s, this.table, weight)} ${f(picked.weights[row]!)} of ${f(this.cellsOf(s)!.counts[row]!)}`}`;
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

  /** The cell counting a row: its x and y binned, with a usable weight; -1 for none. */
  summaries(s: Series): (row: number) => number {
    return this.cellRows(this.cellsOf(s)!).cellOf;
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
    // Several as full leave none to name.
    let fullest: { s: Series; k: number; count: number; tied: boolean } | undefined;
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
      for (let k = 0; k < part.length; k++) {
        const count = cells.counts[k]!;
        if (!fullest || count > fullest.count) fullest = { s: part, k, count, tied: false };
        else if (count === fullest.count) fullest.tied = true;
      }
    }
    const [[x, writeX], [y, writeY]] = [
      this.axisText(parts[0], "x", format),
      this.axisText(parts[0], "y", format),
    ];
    const weight = this.spec.weight && fieldName(parts[0], this.table, this.spec.weight);
    const left =
      outside > 0
        ? `; ${f(outside)} missing ${x} or ${y}${weight === undefined ? "" : ` or ${weight}`}, or outside the bins`
        : "";
    // Cells a threshold leaves out, every one of them.
    const { threshold = 0 } = this.spec;
    const hidden = threshold !== false && threshold > 0;
    if (values === 0 || !grid || (!fullest && !hidden)) return `${name}: no values in bins${left}`;
    const where = shared
      ? `${grid.nx} by ${grid.ny} bins of ${x} from ${writeX(grid.x[0])} to ${writeX(grid.x[1])} and ${y} from ${writeY(grid.y[0])} to ${writeY(grid.y[1])}`
      : "the bins of each panel";
    const counted = `${f(values)} ${values === 1 ? "value" : "values"}`;
    if (!fullest)
      return `${name}: ${counted} in ${where}, every cell measuring at most ${f(+threshold)}${left}`;
    const { s, k, count, tied } = fullest;
    return (
      `${name}: ${counted} in ${f(cellCount)} ` +
      `${cellCount === 1 ? "cell" : "cells"} of ${where}` +
      (tied
        ? ""
        : `; the fullest, ${this.named(s, k, "x", format)} and ${this.named(s, k, "y", format)}, holds ` +
          `${weight === undefined ? "" : `${weight} `}${f(count)}`) +
      left
    );
  }
}

/** Sturges' rule for `count` values, at most 50 bins. */
function sturges(count: number): number {
  return Math.min(50, Math.ceil(Math.log2(Math.max(1, count))) + 1);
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
