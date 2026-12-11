// Hexagonal bins: pointy-top hexagons over the plane of two number or time
// fields, each colored by what the rows in it aggregate to (their count, or
// a number field's sum or mean). The hexagons lie on a grid fixed in data
// coordinates (marks/hexbin-grid.ts), which is the mark's level of detail:
// rows are classified once (appends only classify the rows they add), and
// zooming, resizing, and hovering read the cells, never the rows. Each cell
// lists its rows through a packed next-row chain, so a click on it names
// exactly its rows without a pass over the table.

import { changesSince } from "../data/changes.ts";
import type { NumericArray } from "../data/column.ts";
import type { RowView } from "../data/row-view.ts";
import type { NumberField, NumericField, Schema, Table } from "../data/table.ts";
import { polygonsDrawing } from "../draw/polygons.ts";
import { formatNumber } from "../format/format.ts";
import { CellIndex } from "../lod/cell-index.ts";
import { usableDomain } from "../model/axis.ts";
import type { KeyPart } from "../model/items.ts";
import type { LegendPart } from "../model/legend.ts";
import type { Tally } from "../model/omissions.ts";
import { HEXBIN_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import { checkColorScale, checkRamp, rampOf, SequentialScale } from "../scale/color.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { Geometry, PolygonGeometry } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { Clip, ColorType, Frozen, HexbinSpec } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import { stepCell } from "./heatmap-cells.ts";
import { heatmapUpdates } from "./heatmap-updates.ts";
import {
  HEX_CORNERS,
  type HexGrid,
  hexCellAt,
  hexCellOf,
  hexCenter,
  hexGrid,
  hexLattice,
  hexPlace,
  sameHexGrid,
} from "./hexbin-grid.ts";
import { hexBins, hexbinFormError, hexSpanProblem } from "./hexbin-input.ts";
import { definedFields } from "./line.ts";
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
  type TableMark,
} from "./mark.ts";
import { rampLegend } from "./ramp-legend.ts";
import { ascending, isRowView, type MarkRows, rowsOf } from "./rows.ts";
import type { Series } from "./series.ts";
import { refuseValues } from "./still.ts";
import { inNoPanel } from "./summary-losses.ts";

/** Hexagonal bins of x and y, colored by their rows' count or a field's sum or mean. */
export interface HexbinOptions<S extends Schema> extends SelectionLooks {
  /** Number or time field placing rows along x. */
  x: NumericField<S>;
  /** Number or time field placing rows along y. */
  y: NumericField<S>;
  /**
   * Hexagons across the extent, or `{ x, y }` across and down; by default
   * 40 across and, down, the count across over √3, rounded. At most
   * 32,768 candidate cells: (x + 1)(y + 1) + x y.
   */
  bins?: number | { x?: number; y?: number };
  /**
   * The ranges the grid covers along x and y, either or both: rows outside
   * them are left out, and the grid stays as rows arrive. By default the
   * rows' x and y ranges.
   */
  extent?: { x?: readonly [number, number]; y?: readonly [number, number] };
  /** What each hexagon shows of its rows: their count (default), or a number field's sum or mean. */
  aggregate?: { op: "count" } | { op: "sum" | "mean"; field: NumberField<S> };
  /** The fewest rows a hexagon holds to be drawn; 1 by default. */
  minCount?: number;
  /** Color ramp from low to high, such as an imported scheme; the theme's by default. */
  colors?: readonly string[];
  /** The values at the ends of the ramp; from 0 to the fullest count, or the least to the greatest sum or mean, by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging ramps. */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which spreads sparse and full hexagons
   * apart. A log ramp draws hexagons above zero only, and counts the rest's
   * rows as omissions.
   */
  colorType?: ColorType;
  /** What hexagons show, in the legend and tooltips: "Count", or "Sum of" or "Mean of" the field, by default. */
  label?: string;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** Draw all rows in every facet panel instead of binning that panel's rows. */
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot", "chart", or false for
   * nothing. Without it, hexagons are cut to the plot.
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
}

/** What a series' rows filled: counts and sums per candidate cell, and each cell's rows. */
interface Counted {
  /** Undefined where no row counts and the extent leaves an axis open: no cells. */
  grid: HexGrid | undefined;
  /** Rows counted in each candidate cell, and with `sum` or `mean` the sum of their values. */
  counts: Uint32Array;
  sums: Float64Array | undefined;
  /**
   * Each candidate cell's first and last row, as inputs (positions in `of`,
   * or rows), -1 for none; and each input's next in its cell, -1 after the
   * last. Inputs in no cell hold anything in `next`.
   */
  heads: Int32Array;
  tails: Int32Array;
  next: Int32Array;
  /** The rows counted, ascending (a facet panel's, or a view's); every row of the table without them. */
  of: Uint32Array | undefined;
  /** Inputs read, and those missing x, y, or the aggregated field (each once, in that order), or outside the extent. */
  read: number;
  missingX: number;
  missingY: number;
  missingField: number;
  outside: number;
  /**
   * For appends: the table's version counted, and the x and y ranges of
   * the rows in cells, which are those an inferred extent covers.
   */
  version: number;
  bounds: Bounds;
}

/** The least and greatest x and y of rows. */
interface Bounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The cells a series draws: those holding at least `minCount` rows, with a finite value. */
interface Cells {
  counted: Counted;
  /** Each drawn cell's candidate cell, by position; and each candidate's position, -1 where not drawn. */
  cell: Int32Array;
  positionOf: Int32Array;
  /** What each drawn cell shows: its count, or its rows' sum or mean. */
  values: Float64Array;
  /** Drawn cells by their place on both lattices interleaved, for the keyboard. */
  index: CellIndex;
  /** Rows in drawn cells, in cells whose sum overflowed, and in cells a log ramp leaves out (at or below zero). */
  inCells: number;
  overflowed: number;
  nonPositive: number;
  /** The color scale's default domain over every panel counted with these cells. */
  scale: { lo: number; hi: number };
}

/** What a selection holds of each drawn cell: its selected rows, and its rows. */
interface Picked {
  rows: Float64Array;
  all: Float64Array;
}

/** What selections hold of each series' cells, by membership, then by the cells. */
const picks = new WeakMap<Uint8Array, WeakMap<Cells, Picked>>();
/** Cells as selections are counted in them, by the cells. */
const cellRows = new WeakMap<Cells, CellRows>();

/** What the hexagons were last drawn as, for frames that draw them again unchanged. */
interface Drawn {
  inputs: readonly unknown[];
  geometry: PolygonGeometry[];
}

/** The names of what hexagons show, as legends and tooltips write them. */
function measureName(spec: Frozen<HexbinSpec>): string {
  if (spec.label !== undefined) return spec.label;
  const aggregate = spec.aggregate;
  if (!aggregate || aggregate.op === "count") return "Count";
  return `${aggregate.op === "sum" ? "Sum" : "Mean"} of ${aggregate.field}`;
}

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

/**
 * Hexagonal bins. The grid covers `extent`, or the rows' x and y ranges
 * (with facets, those of the panels sharing each axis' scale); each row
 * whose x and y are values counts in the hexagon whose center is nearest
 * (marks/hexbin-grid.ts). Hexagons holding fewer than `minCount` rows are
 * not drawn and have no tooltip; tooltips name a hexagon's center, what it
 * shows, and its rows, and clicks select exactly its rows.
 */
export class HexbinMark implements Mark<Frozen<HexbinSpec>> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<HexbinSpec>;
  readonly table: Table<Schema>;
  /** The view of `table` whose rows the mark draws, when it draws only some (see `rowsOf`). */
  readonly view: RowView | undefined;
  readonly tooltip = "cell";
  readonly legendScales = ["ramp"] as const;
  readonly summarizes = "counts";
  readonly inNoPanel = inNoPanel;
  readonly bandPadding = 0;
  /** Automatic domains end at the hexagons' edges rather than at round values. */
  readonly tight = true;
  readonly #bins: readonly [number, number];
  /** The aggregated field, for sum and mean. */
  readonly #field: string | undefined;
  /** The whole table's cells, as of its rows' revision. */
  #whole: { revision: string; series: Series } | undefined;
  readonly #panels = new WeakMap<
    Uint32Array,
    { revision: string; rows: readonly Uint32Array[]; groups: string; series: Series[] }
  >();
  /** Each series' cells, by its values, which only it holds. */
  readonly #cells = new WeakMap<NumericArray, Cells>();
  /** The panels' series counted for a split chart's roster series, which legends read. */
  readonly #rosters = new WeakMap<Series, Series[]>();
  /** What the selection drawn with each series holds of its cells, for tooltips. */
  readonly #selected = new WeakMap<Series, Picked>();
  /** The selection last drawn: a selection of other bytes is a change. */
  #drawnSelection: Uint8Array | undefined;
  /** The hexagons last drawn, by series. */
  readonly #drawn = new WeakMap<Series, Drawn>();
  #rows: MarkRows | undefined;

  constructor(input: HexbinSpec, table: Table<Schema>, view?: RowView) {
    this.spec = frozen(input);
    const spec = this.spec;
    this.table = table;
    this.view = view;
    const problem = hexbinFormError(spec as unknown as Record<string, unknown>);
    if (problem)
      throw new ChartError({
        code: "invalid-option",
        path: problem[0],
        message: `hexbin ${problem[0]}: ${problem[1]}`,
      });
    requireField(table, spec.x, NUMERIC, "hexbin x");
    requireField(table, spec.y, NUMERIC, "hexbin y");
    const aggregate = spec.aggregate;
    this.#field = aggregate && aggregate.op !== "count" ? aggregate.field : undefined;
    if (this.#field !== undefined)
      requireField(table, this.#field, ["number"], "hexbin aggregate.field");
    this.#bins = hexBins(spec.bins);
    if (Array.isArray(spec.colors)) checkRamp(spec.colors, "hexbin colors", true);
    checkColorScale(spec.colorDomain, spec.colorMidpoint, "hexbin", spec.colorType);
  }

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
    if (split) return [this.#series(id, undefined, context.theme, context.paint)];
    const { positions, revision } = this.rows();
    const known = this.#whole;
    if (known?.revision === revision && known.series.key === id) return [known.series];
    // Appends to a table classify only the rows they add, while the grid stays.
    const before = known && known.series.key === id && this.cellsOf(known.series)?.counted;
    let counted = before && !positions ? this.#appended(before) : undefined;
    if (!counted) {
      // A view's rows in table order, as cells list them (a sorted view gives its own order).
      const of = positions && ascending(positions);
      const bounds = this.#bounds(of, 0, rowsIn(of, this.table));
      counted = this.#count(this.#gridOver([bounds], [bounds])[0]![0], of);
    }
    const scale = { lo: Infinity, hi: -Infinity };
    const s = this.#series(id, this.#cellsOf(counted, scale), context.theme, context.paint);
    this.#whole = { revision, series: s };
    return [s];
  }

  /**
   * Each panel's cells: its rows counted in the grid of its x scale's
   * panels along x and of its y scale's along y. Every panel's cells share
   * one color scale.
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
    const groups = `${xGroupOf.join()}|${yGroupOf.join()}`;
    const cached = this.#panels.get(rows[0]!);
    const id = roster[0]!.key;
    if (
      cached?.revision === revision &&
      cached.groups === groups &&
      cached.rows.length === rows.length &&
      cached.rows.every((r, p) => r === rows[p]) &&
      cached.series[0]?.key === id
    ) {
      this.#rosters.set(roster[0]!, cached.series);
      return cached.series.map((s) => [s]);
    }
    const xRanges: Bounds[] = [];
    const yRanges: Bounds[] = [];
    rows.forEach((panel, p) => {
      const range = this.#bounds(panel, 0, panel.length);
      const [gx, gy] = [xGroupOf[p]!, yGroupOf[p]!];
      xRanges[gx] = joined(xRanges[gx], range);
      yRanges[gy] = joined(yRanges[gy], range);
    });
    const grids = this.#gridOver(xRanges, yRanges);
    const scale = { lo: Infinity, hi: -Infinity };
    const series = rows.map((panel, p) =>
      this.#series(
        id,
        this.#cellsOf(this.#count(grids[xGroupOf[p]!]![yGroupOf[p]!], ascending(panel)), scale),
        context.theme,
        context.paint,
      ),
    );
    this.#panels.set(rows[0]!, { revision, rows, groups, series });
    this.#rosters.set(roster[0]!, series);
    return series.map((s) => [s]);
  }

  #numbers(field: string): NumericArray {
    return this.table.numbers(field as never);
  }

  /**
   * The x and y ranges of inputs `from` to `to` (positions in `rows`, or
   * rows) that count: with x, y, and any aggregated field values, inside
   * the extent where one is given.
   */
  #bounds(rows: Uint32Array | undefined, from: number, to: number): Bounds {
    // An extent given along both axes places the grid, whatever the rows' ranges.
    if (this.spec.extent?.x && this.spec.extent.y)
      return { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    const xs = this.#numbers(this.spec.x);
    const ys = this.#numbers(this.spec.y);
    const values = this.#field === undefined ? undefined : this.#numbers(this.#field);
    const [xa, xb] = this.spec.extent?.x ?? [-Infinity, Infinity];
    const [ya, yb] = this.spec.extent?.y ?? [-Infinity, Infinity];
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = from; k < to; k++) {
      const row = rows ? rows[k]! : k;
      const x = xs[row]!;
      const y = ys[row]!;
      if (!(x >= xa && x <= xb && y >= ya && y <= yb)) continue;
      if (!(Number.isFinite(x) && Number.isFinite(y))) continue;
      if (values && !Number.isFinite(values[row]!)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { x0, x1, y0, y1 };
  }

  /**
   * The grid of each pair of an x range and a y range (by their groups):
   * over `extent` where given, else the range, widened where it is one
   * value; undefined where no row counts and the extent leaves the axis open.
   */
  #gridOver(xRanges: readonly Bounds[], yRanges: readonly Bounds[]): (HexGrid | undefined)[][] {
    const [nx, ny] = this.#bins;
    const axis = (name: "x" | "y", lo: number, hi: number) => {
      const given = this.spec.extent?.[name];
      if (given) return given;
      if (!(lo <= hi)) return undefined;
      const field = this.spec[name];
      const range = usableDomain([lo, hi], this.table.kind(field) === "time" ? "time" : "linear");
      // Rows' ranges numbers cannot split into hexagons need an extent of their own.
      const problem = hexSpanProblem(
        range[0],
        range[1],
        name === "x" ? nx : ny,
        name === "x" ? 2 : 6,
      );
      if (problem)
        throw new ChartError({
          code: "invalid-option",
          path: name,
          message: `hexbin ${name}: the rows' ${field} values: ${problem}; give extent.${name}`,
        });
      return range;
    };
    return xRanges.map((xr) => {
      const x = xr && axis("x", xr.x0, xr.x1);
      return yRanges.map((yr) => {
        const y = yr && axis("y", yr.y0, yr.y1);
        return x && y ? hexGrid(x, y, nx, ny) : undefined;
      });
    });
  }

  /** The rows (every row without them) counted in `grid`'s cells, each listed in its cell's chain. */
  #count(grid: HexGrid | undefined, of: Uint32Array | undefined): Counted {
    const size = grid?.size ?? 0;
    const counted: Counted = {
      grid,
      counts: new Uint32Array(size),
      sums: this.#field === undefined ? undefined : new Float64Array(size),
      heads: new Int32Array(size).fill(-1),
      tails: new Int32Array(size).fill(-1),
      next: new Int32Array(0),
      of,
      read: 0,
      missingX: 0,
      missingY: 0,
      missingField: 0,
      outside: 0,
      version: this.table.version,
      bounds: { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity },
    };
    this.#classify(counted, 0, rowsIn(of, this.table));
    // A journal from now on, so that appends are read as such.
    changesSince(this.table, this.table.version);
    return counted;
  }

  /**
   * Counts inputs `from` to `to` (positions in `counted.of`, or rows) in
   * their cells; without a grid, counts only what is missing.
   */
  #classify(counted: Counted, from: number, to: number): void {
    const xs = this.#numbers(this.spec.x);
    const ys = this.#numbers(this.spec.y);
    const values = this.#field === undefined ? undefined : this.#numbers(this.#field);
    const { grid, counts, sums, heads, tails, of, bounds } = counted;
    if (grid && counted.next.length < to) {
      // Room for the inputs to come, as a table grows.
      const next = new Int32Array(Math.max(to, Math.ceil(counted.next.length * 1.5)));
      next.set(counted.next);
      counted.next = next;
    }
    const next = counted.next;
    for (let k = from; k < to; k++) {
      const row = of ? of[k]! : k;
      const x = xs[row]!;
      const y = ys[row]!;
      if (!Number.isFinite(x)) {
        counted.missingX++;
        continue;
      }
      if (!Number.isFinite(y)) {
        counted.missingY++;
        continue;
      }
      const value = values ? values[row]! : 1;
      if (!Number.isFinite(value)) {
        counted.missingField++;
        continue;
      }
      const cell = grid ? hexCellOf(grid, x, y) : -1;
      if (cell < 0) {
        counted.outside++;
        continue;
      }
      counts[cell]!++;
      if (sums) sums[cell]! += value;
      if (heads[cell]! < 0) heads[cell] = k;
      else next[tails[cell]!] = k;
      tails[cell] = k;
      next[k] = -1;
      if (x < bounds.x0) bounds.x0 = x;
      if (x > bounds.x1) bounds.x1 = x;
      if (y < bounds.y0) bounds.y0 = y;
      if (y > bounds.y1) bounds.y1 = y;
    }
    counted.read = to;
  }

  /**
   * `before`'s counts with the rows appended to the table since, where only
   * rows were appended (or fields the mark does not read updated) and the
   * grid stays: over a given extent, or over ranges the new rows leave as
   * they were. Undefined when the cells must be counted again.
   */
  #appended(before: Counted): Counted | undefined {
    const change = changesSince(this.table, before.version);
    if (!change || change.dropped > 0 || change.inserted) return undefined;
    const read = [this.spec.x, this.spec.y, this.#field];
    if (change.updated && change.fields.some((f) => read.includes(f))) return undefined;
    const length = this.table.length;
    if (!before.grid || length !== before.read + change.appended) return undefined;
    // Inferred ranges move with the rows: then every row counts again.
    const bounds = joined(before.bounds, this.#bounds(undefined, before.read, length));
    if (!sameHexGrid(this.#gridOver([bounds], [bounds])[0]![0], before.grid)) return undefined;
    before.version = this.table.version;
    this.#classify(before, before.read, length);
    return before;
  }

  /** The cells `counted` draws, their values widening `scale`, the color domain they share. */
  #cellsOf(counted: Counted, scale: { lo: number; hi: number }): Cells {
    const { grid, counts, sums } = counted;
    const nx = grid?.nx ?? 0;
    const ny = grid?.ny ?? 0;
    const minCount = this.spec.minCount ?? 1;
    const mean = this.spec.aggregate?.op === "mean";
    const log = this.spec.colorType === "log";
    const positionOf = new Int32Array(counts.length).fill(-1);
    const cells: number[] = [];
    const shown: number[] = [];
    let [inCells, overflowed, nonPositive] = [0, 0, 0];
    for (let c = 0; c < counts.length; c++) {
      const n = counts[c]!;
      if (n < minCount || n === 0) continue;
      const value = sums ? (mean ? sums[c]! / n : sums[c]!) : n;
      if (!Number.isFinite(value)) {
        overflowed += n;
        continue;
      }
      // A log ramp has no place for a sum or mean at or below zero.
      if (log && !(value > 0)) {
        nonPositive += n;
        continue;
      }
      positionOf[c] = cells.length;
      cells.push(c);
      shown.push(value);
      inCells += n;
    }
    const cell = Int32Array.from(cells);
    const columns = new Int32Array(cell.length);
    const lines = new Int32Array(cell.length);
    const values = Float64Array.from(shown);
    for (let k = 0; k < cell.length; k++) {
      [columns[k], lines[k]] = hexPlace(grid!, cell[k]!);
      if (values[k]! < scale.lo) scale.lo = values[k]!;
      if (values[k]! > scale.hi) scale.hi = values[k]!;
    }
    const index = new CellIndex(columns, lines, values, 2 * nx + 1, 2 * ny + 1);
    return { counted, cell, positionOf, values, index, inCells, overflowed, nonPositive, scale };
  }

  /** The series of `cells` (none yet, for split charts' rosters), keyed `key`. */
  #series(key: string, cells: Cells | undefined, theme: Theme, paint: PaintReader): Series {
    const count = cells?.cell.length ?? 0;
    const x = new Float64Array(count);
    const y = new Float64Array(count);
    const values = cells ? cells.values : new Float64Array(0);
    for (let k = 0; k < count; k++) [x[k], y[k]] = hexCenter(cells!.counted.grid!, cells!.cell[k]!);
    const s: Series = {
      key,
      label: measureName(this.spec),
      color: this.#ramp(theme, paint).at(-1)!,
      x,
      y,
      y0: undefined,
      values,
      range: false,
      rows: undefined,
      length: count,
      sorted: false,
    };
    if (cells) this.#cells.set(values, cells);
    return s;
  }

  #ramp(theme: Theme, paint: PaintReader): readonly string[] {
    const fallback = this.spec.colorMidpoint === undefined ? theme.sequential : theme.diverging;
    return rampOf(this.spec.colors, fallback, paint, "hexbin colors");
  }

  /** The cells a series of this mark draws. */
  cellsOf(s: Series): Cells | undefined {
    return this.#cells.get(s.values);
  }

  /**
   * The scale coloring cells: over `colorDomain`, or from 0 (counts on a
   * linear ramp) or the least value to the greatest. On a log ramp every
   * drawn cell is above zero.
   */
  #colorScale(
    cells: Cells | undefined,
    theme: Theme,
    paint: PaintReader,
  ): SequentialScale | undefined {
    const { colorDomain, colorMidpoint, colorType } = this.spec;
    let domain = colorDomain;
    if (!domain && cells && cells.scale.lo <= cells.scale.hi) {
      const { lo, hi } = cells.scale;
      const type = colorType === "log" ? "log" : "linear";
      domain =
        this.#field === undefined && type === "linear"
          ? [0, hi]
          : lo < hi
            ? [lo, hi]
            : usableDomain([lo, hi], type);
    }
    return (
      domain && new SequentialScale(domain, this.#ramp(theme, paint), colorMidpoint, colorType)
    );
  }

  /** The cells' legend: a ramp the panels share, named through a split chart's roster. */
  legends(
    series: readonly Series[],
    theme: Theme,
    _format: unknown,
    paint: PaintReader,
  ): LegendPart[] {
    const s = series[0];
    if (!s) return [];
    const panels = this.#rosters.get(s);
    const cells = this.cellsOf(s) ?? (panels?.[0] && this.cellsOf(panels[0]));
    const scale = this.#colorScale(cells, theme, paint);
    if (!scale) return [];
    const { domain, midpoint, type } = scale;
    const title = measureName(this.spec);
    return [rampLegend({ stops: scale.legendStops(), domain, title, midpoint, type })];
  }

  /** Cells are colored by what they measure, so the legend shows the ramp instead of series. */
  legendEntry(): false {
    return false;
  }

  xExtent(series: readonly Series[], log: boolean) {
    return this.#extent(series, "x", log);
  }

  yExtent(series: readonly Series[], _x0: number, _x1: number, log: boolean) {
    return this.#extent(series, "y", log);
  }

  /** What every panel's grid covers along an axis: its extent and the edge hexagons past it. */
  #extent(
    series: readonly Series[],
    axis: "x" | "y",
    log: boolean,
  ): readonly [number, number] | undefined {
    if (log)
      throw new Error(
        `hexbin ${axis}: hexagons cannot go on a log ${axis} axis yet; use a linear one`,
      );
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      const cells = this.cellsOf(s);
      if (!cells || s.length === 0) continue;
      const grid = cells.counted.grid!;
      // Edge hexagons reach half a cell past the extent across, and a third of a row down.
      const [from, to, reach] =
        axis === "x" ? [grid.x0, grid.x1, grid.dx / 2] : [grid.y0, grid.y1, grid.dy / 3];
      lo = Math.min(lo, from - reach);
      hi = Math.max(hi, to + reach);
    }
    return lo <= hi ? ([lo, hi] as const) : undefined;
  }

  geometry(series: readonly Series[], frame: Frame): Geometry[] {
    // Hexagons show new values at once: their colors do not move.
    refuseValues(frame.keyed, this.spec.type);
    const s = series[0];
    // Series are kept between scenes: drawn so, no selection is drawn with it.
    if (s) this.#selected.delete(s);
    const cells = s && this.cellsOf(s);
    if (!s || !cells || s.length === 0 || frame.hidden.has(s.key)) return [];
    const colors = this.#colorScale(cells, frame.theme, frame.paint);
    if (!colors) return [];
    if (frame.x.breaks)
      throw new Error("hexbin x: hexagons cannot leave out time breaks yet; drop x.breaks");
    const { x, y } = frame;
    const inputs = [
      colors.domain[0],
      colors.domain[1],
      colors.stops,
      ...x.domain,
      ...x.range,
      ...y.domain,
      ...y.range,
    ];
    const known = this.#drawn.get(s);
    if (
      known &&
      known.inputs.length === inputs.length &&
      known.inputs.every((v, i) => v === inputs[i])
    )
      return known.geometry;
    const geometry = this.#hexagons(s, cells, frame, colors, () => 1, s.key);
    this.#drawn.set(s, { inputs, geometry });
    return geometry;
  }

  /**
   * The drawn cells of `s` as hexagons in pixels, each scaled about its
   * center by the square root of `share` (cells of no share left out), one
   * geometry per color. Full hexagons place their corners from tables of
   * the lattice's half columns and sixth rows, so neighbors share corners
   * exactly.
   */
  #hexagons(
    s: Series,
    cells: Cells,
    frame: Pick<Frame, "x" | "y">,
    colors: SequentialScale,
    share: (position: number) => number,
    key: string,
  ): PolygonGeometry[] {
    const grid = cells.counted.grid!;
    const { x, y } = frame;
    const columns = new Float64Array(2 * grid.nx + 3);
    // Steps of half a column and a sixth of a row, never past the drawn span's numbers.
    for (let i = 0; i < columns.length; i++) columns[i] = x.map(grid.x0 + (i - 1) * (grid.dx / 2));
    const rows = new Float64Array(6 * grid.ny + 5);
    for (let j = 0; j < rows.length; j++) rows[j] = y.map(grid.y0 + (j - 2) * (grid.dy / 6));
    const byColor = new Map<string, number[]>();
    for (let k = 0; k < s.length; k++) {
      const part = share(k);
      if (!(part > 0)) continue;
      const fill = colors.color(s.values[k]!);
      let coords = byColor.get(fill);
      if (!coords) {
        coords = [];
        byColor.set(fill, coords);
      }
      const [lattice, i, j] = hexLattice(grid, cells.cell[k]!);
      // The center in half columns and sixth rows.
      const cu = 2 * i + lattice;
      const cv = 6 * j + 3 * lattice;
      if (part >= 1) {
        for (let m = 0; m < 12; m += 2)
          coords.push(
            columns[cu + 2 * HEX_CORNERS[m]! + 1]!,
            rows[cv + 6 * HEX_CORNERS[m + 1]! + 2]!,
          );
        continue;
      }
      const scale = Math.sqrt(Math.min(1, part));
      const [px, py] = [columns[cu + 1]!, rows[cv + 2]!];
      for (let m = 0; m < 12; m += 2) {
        const ex = columns[cu + 2 * HEX_CORNERS[m]! + 1]!;
        const ey = rows[cv + 6 * HEX_CORNERS[m + 1]! + 2]!;
        coords.push(px + (ex - px) * scale, py + (ey - py) * scale);
      }
    }
    return [...byColor].map(([fill, coords], n) => {
      const count = coords.length / 12;
      const rings = new Uint32Array(count + 1);
      for (let r = 0; r <= count; r++) rings[r] = r * 6;
      return {
        kind: "polygons",
        draw: polygonsDrawing,
        key: `${key}|${n}`,
        shapes: [{ coords: Float32Array.from(coords), rings, path: undefined }],
        colors: [fill],
        colorIndex: Uint32Array.of(0),
        fillOpacity: 1,
        // A hairline of each hexagon's own color closes the seams antialiasing leaves between neighbors.
        stroke: fill,
        strokeWidth: 0.5,
      };
    });
  }

  /**
   * The cells with a selection's rows in them: every hexagon dimmed, and in
   * each holding selected rows a hexagon of its color covering the share of
   * its rows they are.
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const s = series[0];
    const cells = s && this.cellsOf(s);
    if (!s || !cells || s.length === 0 || frame.hidden.has(s.key)) return [];
    const colors = this.#colorScale(cells, frame.theme, frame.paint);
    if (!colors) return [];
    const whole = this.geometry(series, frame).flatMap(drawing.dim);
    const picked = this.#picked(cells, drawing);
    this.#selected.set(s, picked);
    const shown = this.#hexagons(
      s,
      cells,
      frame,
      colors,
      (k) => picked.rows[k]! / picked.all[k]!,
      `${s.key}|selected`,
    );
    return [...whole, ...shown.map(drawing.shown)];
  }

  /**
   * How many of each cell's rows the selection holds, and how many it has,
   * kept while the selection and the cells are the same: for a store's
   * selection by what changed in it, once what follows changes has loaded
   * (`cellCounts`); else through each cell's rows.
   */
  #picked(cells: Cells, drawing: SelectionDrawing): Picked {
    const { selected } = drawing;
    let byCells = picks.get(selected);
    if (!byCells) {
      byCells = new WeakMap();
      picks.set(selected, byCells);
    }
    const known = byCells.get(cells);
    if (known) return known;
    const count = cells.cell.length;
    const picked = { rows: new Float64Array(count), all: new Float64Array(count) };
    const rows = this.#cellRows(cells);
    const { membership } = drawing;
    const drawn = this.#drawnSelection;
    this.#drawnSelection = selected;
    const updates = membership && heatmapUpdates(drawn !== undefined && drawn !== selected);
    for (let k = 0; k < count; k++) picked.all[k] = cells.counted.counts[cells.cell[k]!]!;
    if (updates) {
      const counts = updates.cellCounts(rows, membership!, selected);
      for (let k = 0; k < count; k++) picked.rows[k] = counts[k]!;
    } else
      rows.forEach((at, row) => {
        if (selected[row] === 1) picked.rows[at]!++;
      });
    byCells.set(cells, picked);
    return picked;
  }

  /** The cells as a selection's rows are counted in them: each drawn cell's rows, through its chain. */
  #cellRows(cells: Cells): CellRows {
    const known = cellRows.get(cells);
    if (known) return known;
    const { counted } = cells;
    const xs = this.#numbers(this.spec.x);
    const ys = this.#numbers(this.spec.y);
    const values = this.#field === undefined ? undefined : this.#numbers(this.#field);
    const made: CellRows = {
      key: cells,
      count: cells.cell.length,
      cellOf: (row) => {
        if (!counted.grid || (counted.of && !hasRow(counted.of, row))) return -1;
        if (values && !Number.isFinite(values[row]!)) return -1;
        const c = hexCellOf(counted.grid, xs[row]!, ys[row]!);
        return c < 0 ? -1 : cells.positionOf[c]!;
      },
      forEach: (visit) => {
        for (let k = 0; k < cells.cell.length; k++) this.#members(cells, k, (row) => visit(k, row));
      },
    };
    cellRows.set(cells, made);
    return made;
  }

  /** Visits the rows of drawn cell `position`, ascending. */
  #members(cells: Cells, position: number, visit: (row: number) => void): void {
    const { heads, next, of } = cells.counted;
    for (let k = heads[cells.cell[position]!]!; k >= 0; k = next[k]!) visit(of ? of[k]! : k);
  }

  /** The cached number of rows in a cell, before `members` copies them. */
  memberCount(s: Series, position: number): number | undefined {
    const cells = this.cellsOf(s);
    return cells && cells.counted.counts[cells.cell[position]!]!;
  }

  /** The rows of the cell at `position`, ascending: exactly those it counts, read through its chain. */
  members(s: Series, position: number): Uint32Array | undefined {
    const cells = this.cellsOf(s);
    if (!cells) return undefined;
    const out = new Uint32Array(cells.counted.counts[cells.cell[position]!]!);
    let k = 0;
    this.#members(cells, position, (row) => {
      out[k++] = row;
    });
    return out;
  }

  /** Whether a row counts in the cell at `position`: its x and y in the cell, and any aggregated value. */
  summarized(s: Series, position: number): (row: number) => boolean {
    const cells = this.cellsOf(s)!;
    const rows = this.#cellRows(cells);
    return (row) => rows.cellOf(row) === position;
  }

  /**
   * Its cells are found under the pointer where their hexagons are drawn,
   * else the nearest within reach (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.hexbin(this, drawn, query);
  }

  /** The cell under a pixel: the hexagon holding it, if it is drawn. */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    const s = series[0];
    if (!s || frame.hidden.has(s.key)) return undefined;
    const position = this.binAt(s, px, py, frame);
    return position < 0 ? undefined : { series: s, position, distance: 0 };
  }

  /** The position of the cell of `s` drawn under a pixel, or -1. Clicks read it. */
  binAt(s: Series, px: number, py: number, frame: Pick<Frame, "x" | "y">): number {
    const cells = this.cellsOf(s);
    const grid = cells?.counted.grid;
    if (!grid) return -1;
    const c = hexCellAt(grid, frame.x.invert(px), frame.y.invert(py));
    return c < 0 ? -1 : cells!.positionOf[c]!;
  }

  /**
   * The corners of the hexagon at `position` in pixels, x and y in turn,
   * counterclockwise from its top: what lookups measure the pointer to.
   */
  corners(s: Series, position: number, frame: Pick<Frame, "x" | "y">): Float64Array {
    const grid = this.cellsOf(s)!.counted.grid!;
    const out = new Float64Array(12);
    const [cx, cy] = [s.x[position]!, s.y[position]!];
    for (let m = 0; m < 12; m += 2) {
      out[m] = frame.x.map(cx + HEX_CORNERS[m]! * grid.dx);
      out[m + 1] = frame.y.map(cy + HEX_CORNERS[m + 1]! * grid.dy);
    }
    return out;
  }

  /** The cells near a pixel: those whose centers are within `reach` pixels and a cell of it. */
  near(s: Series, px: number, py: number, reach: number, frame: Pick<Frame, "x" | "y">): number[] {
    const cells = this.cellsOf(s);
    const grid = cells?.counted.grid;
    if (!cells || !grid) return [];
    const [xa, xb] = [frame.x.invert(px - reach), frame.x.invert(px + reach)];
    const [ya, yb] = [frame.y.invert(py - reach), frame.y.invert(py + reach)];
    const u0 = Math.floor((Math.min(xa, xb) - grid.x0) / grid.dx) - 1;
    const u1 = Math.ceil((Math.max(xa, xb) - grid.x0) / grid.dx) + 1;
    const v0 = Math.floor((Math.min(ya, yb) - grid.y0) / grid.dy) - 1;
    const v1 = Math.ceil((Math.max(ya, yb) - grid.y0) / grid.dy) + 1;
    const found: number[] = [];
    // A reach far wider than cells (cells smaller than a pixel) looks at the cell under the pixel alone.
    if (!((u1 - u0) * (v1 - v0) <= 4096)) return found;
    const whole = (grid.nx + 1) * (grid.ny + 1);
    for (let j = Math.max(0, v0); j <= Math.min(grid.ny, v1); j++)
      for (let i = Math.max(0, u0); i <= Math.min(grid.nx, u1); i++) {
        const a = cells.positionOf[j * (grid.nx + 1) + i]!;
        if (a >= 0) found.push(a);
        if (i < grid.nx && j < grid.ny) {
          const b = cells.positionOf[whole + j * grid.nx + i]!;
          if (b >= 0) found.push(b);
        }
      }
    return found;
  }

  /**
   * A cell's names in item keys: its grid's extent and size, then its
   * lattice and place on it.
   */
  cellName(s: Series, position: number): KeyPart[] | undefined {
    const cells = this.cellsOf(s);
    const grid = cells?.counted.grid;
    if (!grid) return undefined;
    const [lattice, i, j] = hexLattice(grid, cells.cell[position]!);
    return [[grid.x0, grid.x1], [grid.y0, grid.y1], grid.nx, grid.ny, lattice, i, j];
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

  /** A cell's center, by field. */
  pointLabel(s: Series, row: number, format: AxisFormat): string {
    return `${this.spec.x} ${format.x(s.x[row]!)}, ${this.spec.y} ${format.y(s.y[row]!)}`;
  }

  /**
   * What a cell shows; for sums and means, of how many rows; while a
   * selection is drawn, how many of them are selected.
   */
  pointText(s: Series, row: number, format: AxisFormat): string {
    const cells = this.cellsOf(s);
    const f = format.value;
    const all = cells ? cells.counted.counts[cells.cell[row]!]! : 0;
    const rows = (n: number) => `${f(n)} ${n === 1 ? "row" : "rows"}`;
    const text =
      this.#field === undefined ? f(s.values[row]!) : `${f(s.values[row]!)} from ${rows(all)}`;
    const picked = this.#selected.get(s);
    return picked ? `${text}; ${f(picked.rows[row]!)} of ${rows(all)} selected` : text;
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
    return (
      cells &&
      stepCell(cells.index, position, columns, rows, frame, {}, undefined, {
        page,
        staggered: true,
      })
    );
  }

  /**
   * What the cells of `parts` leave out (model/omissions.ts): rows missing
   * x or y, then the aggregated field, rows in cells whose sum overflowed,
   * and on a log ramp, rows in cells at or below zero. Rows outside a given
   * extent, and in cells holding fewer than `minCount`, are left out as
   * asked, not lost.
   */
  omissions(parts: readonly Series[], _frame: Frame, tally: Tally): void {
    for (const part of parts) {
      const cells = this.cellsOf(part);
      if (!cells) continue;
      const { counted } = cells;
      tally.add("missing-value", "row", counted.missingX, this.spec.x);
      tally.add("missing-value", "row", counted.missingY, this.spec.y);
      tally.add("missing-value", "row", counted.missingField, this.#field);
      tally.add("overflow", "row", cells.overflowed, this.#field);
      tally.add("non-positive-log", "row", cells.nonPositive, this.#field);
    }
  }

  /**
   * How many rows the hexagons hold, in how many hexagons over what grid,
   * and the fullest, over every panel.
   */
  summarize(parts: readonly Series[], name: string, { format, locale }: SummaryContext): string {
    const f = (value: number) => formatNumber(value, locale);
    let [rows, count] = [0, 0];
    let grid: HexGrid | undefined;
    let shared = true;
    let fullest: { s: Series; cells: Cells; k: number; n: number } | undefined;
    for (const part of parts) {
      const cells = this.cellsOf(part);
      if (!cells) continue;
      rows += cells.inCells;
      count += part.length;
      if (part.length === 0) continue;
      const own = cells.counted.grid!;
      if (grid && !sameHexGrid(grid, own)) shared = false;
      grid ??= own;
      for (let k = 0; k < part.length; k++) {
        const n = cells.counted.counts[cells.cell[k]!]!;
        if (!fullest || n > fullest.n) fullest = { s: part, cells, k, n };
      }
    }
    const { x, y } = this.spec;
    if (rows === 0 || !fullest || !grid) return `${name}: no rows in hexagons`;
    const where = shared
      ? `${grid.nx} across ${x} from ${format.x(grid.x0)} to ${format.x(grid.x1)} and ${grid.ny} down ${y} from ${format.y(grid.y0)} to ${format.y(grid.y1)}`
      : "each panel's grid";
    const { s, k, n } = fullest;
    const shows =
      this.#field === undefined
        ? ""
        : `, ${measureName(this.spec).toLowerCase()} ${format.value(s.values[k]!)}`;
    return (
      `${name}: ${f(rows)} ${rows === 1 ? "row" : "rows"} in ${f(count)} ` +
      `${count === 1 ? "hexagon" : "hexagons"} of ${where}; the fullest, at ${x} ` +
      `${format.x(s.x[k]!)} and ${y} ${format.y(s.y[k]!)}, holds ${f(n)} ${n === 1 ? "row" : "rows"}${shows}`
    );
  }
}

/** How many inputs there are: positions in `rows`, or the table's rows. */
function rowsIn(rows: Uint32Array | undefined, table: Table<Schema>): number {
  return rows ? rows.length : table.length;
}

/** Two ranges as one: what both cover. */
function joined(a: Bounds | undefined, b: Bounds): Bounds {
  if (!a) return b;
  return {
    x0: Math.min(a.x0, b.x0),
    x1: Math.max(a.x1, b.x1),
    y0: Math.min(a.y0, b.y0),
    y1: Math.max(a.y1, b.y1),
  };
}

/**
 * Hexagonal bins of a table's `x` and `y`, or of a view's rows: each
 * hexagon colored by its rows' count, or a number field's sum or mean.
 */
export function hexbin<S extends Schema>(
  data: Table<S> | RowView<S>,
  options: HexbinOptions<S>,
): TableMark<Frozen<HexbinSpec>, S> {
  refuseUnknown("hexbin", options, HEXBIN_NAMES);
  const view = isRowView(data) ? data : undefined;
  const table = view ? view.source : (data as Table<S>);
  const spec = {
    type: "hexbin",
    ...definedFields(options, [
      "x",
      "y",
      "minCount",
      "colorMidpoint",
      "colorType",
      "label",
      "legend",
      "facet",
      "panel",
      "clip",
      "zIndex",
      "pick",
      "inspect",
      "id",
      "selected",
      "unselected",
      "partial",
    ]),
  } as HexbinSpec;
  const { bins, extent, aggregate, colors, colorDomain } = options;
  if (bins !== undefined) spec.bins = typeof bins === "number" ? bins : { ...bins };
  if (extent) {
    spec.extent = {};
    if (extent.x) spec.extent.x = [...extent.x] as [number, number];
    if (extent.y) spec.extent.y = [...extent.y] as [number, number];
  }
  if (aggregate) spec.aggregate = { ...aggregate } as NonNullable<HexbinSpec["aggregate"]>;
  if (colors) spec.colors = [...colors];
  if (colorDomain) spec.colorDomain = [...colorDomain];
  if (table.name !== undefined) spec.data = table.name;
  // Field names were checked against S above; marks work on the erased schema.
  return made(
    new HexbinMark(
      spec,
      table as unknown as Table,
      view as RowView | undefined,
    ) as unknown as TableMark<Frozen<HexbinSpec>, S>,
    "hexbin",
    options,
  );
}
