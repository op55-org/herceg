// What 2D histograms and hexagonal bins share as marks: one series of
// cells per panel counting its rows, colored by one ramp the panels share,
// read cell by cell, and drawn with the share of each a selection holds.

import type { NumericArray } from "../data/column.ts";
import type { LegendPart } from "../model/legend.ts";
import { markRamp, type SequentialScale } from "../scale/color.ts";
import type { HexbinSpec, Histogram2DSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { heatmapUpdates } from "./heatmap-updates.ts";
import type { CellRows, Frame, Hit, SelectionDrawing } from "./mark.ts";
import { rampLegend, scaleRamp } from "./ramp-legend.ts";
import { RowsMark } from "./rows-mark.ts";
import type { Series } from "./series.ts";
import { inNoPanel } from "./summary-losses.ts";

/** A facet split's series, as of what they were counted from. */
interface Split {
  revision: string;
  rows: readonly Uint32Array[];
  groups: string;
  series: Series[];
}

/** `Cells` are what a series counted, and `Picked` what a selection holds of them. */
export abstract class CountedCellsMark<
  Spec extends HexbinSpec | Histogram2DSpec,
  Cells extends object,
  Picked,
> extends RowsMark<Spec> {
  readonly tooltip = "cell";
  readonly legendScales = ["ramp"] as const;
  readonly summarizes = "counts";
  readonly inNoPanel = inNoPanel;
  readonly bandPadding = 0;
  /** Automatic domains end at the cells' edges rather than at round values. */
  readonly tight = true;
  /** What the spec's messages call its cells. */
  protected abstract readonly shapes: string;
  readonly #splits = new WeakMap<Uint32Array, Split>();
  /** Each series' cells, by its values, which only it holds. */
  readonly #cells = new WeakMap<NumericArray, Cells>();
  /** The panels' series counted for a split chart's roster series, which legends read. */
  readonly #rosters = new WeakMap<Series, Series[]>();
  /** What selections hold of the cells, by membership, then by the cells. */
  readonly #picks = new WeakMap<Uint8Array, WeakMap<Cells, Picked>>();
  /** The cells as selections are counted in them. */
  readonly #counted = new WeakMap<Cells, CellRows>();
  /** What the selection drawn with each series holds of its cells, for tooltips. */
  protected readonly selected = new WeakMap<Series, Picked>();
  /** The selection last drawn: a selection of other bytes is a change. */
  #drawnSelection: Uint8Array | undefined;

  /** What cells show, as legends and tooltips name it. */
  protected abstract get label(): string;
  /** The scale coloring cells: over `colorDomain`, or what `cells`' panels show. */
  protected abstract colorScale(
    cells: Cells | undefined,
    theme: Theme,
    paint: PaintReader,
  ): SequentialScale | undefined;
  /** What the cells `s` counted cover along an axis; undefined where they cover nothing. */
  protected abstract covers(s: Series, axis: "x" | "y"): readonly [number, number] | undefined;
  /** `cells` as a selection's rows are counted in them. */
  protected abstract countedRows(cells: Cells): CellRows;
  /** The position of the cell of `s` drawn under a pixel, or -1. Clicks read it. */
  abstract binAt(s: Series, px: number, py: number, frame: Pick<Frame, "x" | "y">): number;

  channelKind(axis: "x" | "y") {
    return this.table.kind(this.spec[axis]);
  }

  /** The numbers of `field`; none without one. */
  protected numbers(field: string): NumericArray;
  protected numbers(field: string | undefined): NumericArray | undefined;
  protected numbers(field: string | undefined): NumericArray | undefined {
    return field === undefined ? undefined : this.table.numbers(field as never);
  }

  /** The series of `cells` (none yet, for split charts' rosters), keyed `key`, centered at `x` and `y`. */
  protected seriesOf(
    key: string,
    cells: Cells | undefined,
    x: NumericArray,
    y: NumericArray,
    values: NumericArray,
    theme: Theme,
    paint: PaintReader,
  ): Series {
    if (cells) this.#cells.set(values, cells);
    return {
      key,
      label: this.label,
      color: markRamp(this.spec, theme, paint).at(-1)!,
      x,
      y,
      y0: undefined,
      values,
      range: false,
      rows: undefined,
      length: values.length,
      sorted: false,
    };
  }

  /** The cells a series of this mark counted. */
  cellsOf(s: Series): Cells | undefined {
    return this.#cells.get(s.values);
  }

  /**
   * The series of each panel's `rows`, as `make` counts them, kept while
   * the rows and what else they are counted by (`groups`) are the same.
   */
  protected split(
    roster: readonly Series[],
    rows: readonly Uint32Array[],
    groups: string,
    make: () => Series[],
  ): Series[][] {
    const { revision } = this.rows();
    let kept = this.#splits.get(rows[0]!);
    if (
      kept?.revision !== revision ||
      kept.groups !== groups ||
      kept.rows.length !== rows.length ||
      !kept.rows.every((r, p) => r === rows[p]) ||
      kept.series[0]?.key !== roster[0]!.key
    ) {
      kept = { revision, rows, groups, series: make() };
      this.#splits.set(rows[0]!, kept);
    }
    this.#rosters.set(roster[0]!, kept.series);
    return kept.series.map((s) => [s]);
  }

  /** The cells' legend: a ramp the panels share, which a split chart's roster names through theirs. */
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
    const scale = this.colorScale(cells, theme, paint);
    return scale ? [rampLegend(scaleRamp(scale, this.label))] : [];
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

  /** What every panel's cells cover along an axis. */
  #extent(
    series: readonly Series[],
    axis: "x" | "y",
    log: boolean,
  ): readonly [number, number] | undefined {
    if (log)
      throw new Error(
        `${this.spec.type} ${axis}: ${this.shapes} cannot go on a log ${axis} axis yet; use a linear one`,
      );
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      const span = this.covers(s, axis);
      if (!span) continue;
      lo = Math.min(lo, span[0]);
      hi = Math.max(hi, span[1]);
    }
    return lo <= hi ? ([lo, hi] as const) : undefined;
  }

  /** The panel's series, its cells, and their colors, where a frame draws any. */
  protected shown(series: readonly Series[], frame: Frame) {
    const s = series[0];
    const cells = s && this.cellsOf(s);
    if (!s || !cells || s.length === 0 || frame.hidden.has(s.key)) return undefined;
    const colors = this.colorScale(cells, frame.theme, frame.paint);
    return colors && { s, cells, colors };
  }

  /**
   * What the selection `drawing` draws holds of `cells`, kept while both
   * are the same: from the selected rows of each cell, counted for a
   * store's selection by what changed in it, once what follows changes has
   * loaded (`cellCounts`); from no counts before, and where the mark needs
   * more of each row (`eachRow`).
   */
  protected heldOf(
    cells: Cells,
    drawing: SelectionDrawing,
    eachRow: boolean,
    make: (rows: CellRows, counts: ArrayLike<number> | undefined) => Picked,
  ): Picked {
    const { selected, membership } = drawing;
    let byCells = this.#picks.get(selected);
    if (!byCells) {
      byCells = new WeakMap();
      this.#picks.set(selected, byCells);
    }
    let picked = byCells.get(cells);
    if (picked) return picked;
    const drawn = this.#drawnSelection;
    this.#drawnSelection = selected;
    const updates = membership && heatmapUpdates(drawn !== undefined && drawn !== selected);
    const rows = this.cellRows(cells);
    picked = make(rows, eachRow ? undefined : updates?.cellCounts(rows, membership!, selected));
    byCells.set(cells, picked);
    return picked;
  }

  protected cellRows(cells: Cells): CellRows {
    let rows = this.#counted.get(cells);
    if (!rows) {
      rows = this.countedRows(cells);
      this.#counted.set(cells, rows);
    }
    return rows;
  }

  /** The cell under a pixel, where one is drawn. */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    const s = series[0];
    if (!s || frame.hidden.has(s.key)) return undefined;
    const position = this.binAt(s, px, py, frame);
    return position < 0 ? undefined : { series: s, position, distance: 0 };
  }

  /** A cell's center, where its marker sits and lassos find it. */
  pointAnchor(s: Series, row: number, frame: Frame): readonly [number, number] | undefined {
    const px = frame.x.map(s.x[row]!);
    const py = frame.y.map(s.y[row]!);
    return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : undefined;
  }

  /** The color a cell is drawn in. */
  pointColor(s: Series, row: number, theme: Theme, paint: PaintReader): string {
    return this.colorScale(this.cellsOf(s), theme, paint)?.color(s.values[row]!) ?? s.color;
  }
}
