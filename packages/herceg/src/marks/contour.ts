// Contours of a field sampled on a grid: lines where it crosses thresholds,
// or bands filled between them. The field is a table's rows, each a value
// at an x and a y of a rectilinear grid (the distinct x values crossed with
// the distinct y values), or a matrix table, which holds the grid as it is.
// Tracing (contour-trace.ts) runs once per grid and thresholds; recoloring,
// zooming, and panning only project what it traced.

import { upperBound } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import { type Matrix, matrixOf } from "../data/matrix.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import {
  type NumberField,
  type NumericField,
  positiveExtent,
  type Schema,
  scanExtent,
  type Table,
} from "../data/table.ts";
import { lineDrawing } from "../draw/line.ts";
import { polygonsDrawing } from "../draw/polygons.ts";
import type { ShownField } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { shareFormatter } from "../format/share.ts";
import type { LegendPart } from "../model/legend.ts";
import type { Tally } from "../model/omissions.ts";
import { CONTOUR_NAMES } from "../options/names.ts";
import { isOpaqueColor } from "../scale/color.ts";
import { checkRampOptions, rampDomain, rampScale, type SequentialScale } from "../scale/ramp.ts";
import type { PositionScale } from "../scale/scale.ts";
import { linearTicks, niceDomain, tickStep } from "../scale/ticks.ts";
import type { LineGeometry, PolygonGeometry, Rect } from "../scene/scene.ts";
import type { Clip, ColorType, ContourSpec, Frozen } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { settleRamp, tableMark } from "./build.ts";
import { contourFormError } from "./contour-input.ts";
import {
  bandRings,
  crossingAt,
  GridTracer,
  type ScalarGrid,
  type Traced,
} from "./contour-trace.ts";
import { dataOptions } from "./data-options.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import { distinct, logsOf, onLogs } from "./heatmap-cells.ts";
import { keyLegend } from "./legend-parts.ts";
import {
  type BandContext,
  type Frame,
  frozen,
  type Hit,
  type LegendScale,
  type MARK,
  type Mark,
  type MarkKey,
  NUMERIC,
  type Palette,
  painted,
  requireField,
  type SummaryContext,
  seriesKey,
  type TableMark,
} from "./mark.ts";
import { rampLegend, scaleRamp } from "./ramp-legend.ts";
import type { Logs, Series } from "./series.ts";
import { clipSegment, cutEdges, distanceToStroke, edgesOf } from "./shapes.ts";
import { refuseValues } from "./still.ts";
import { summaryInput } from "./summary-tooltip.ts";
import { checkTooltip, type ItemReader, type MarkTooltip } from "./tooltip-fields.ts";

export interface ContourOptions<S extends Schema> {
  /** Number or time field: each grid point's x. A log axis places those above zero. */
  x: NumericField<S>;
  /** Number or time field: each grid point's y. */
  y: NumericField<S>;
  /** Number field: the field's value at each grid point. */
  color: NumberField<S>;
  /**
   * The values contours are drawn at: about how many round values (10 by
   * default) across the field's values (on a log ramp, round values
   * evenly apart in their logarithms across those above zero), or the
   * values themselves, increasing. Lines are drawn at each; bands fill
   * between neighbors.
   */
  thresholds?: number | readonly number[];
  /** "lines" (the default) at each threshold, or "bands" filled between them. */
  variant?: "lines" | "bands";
  /** Color ramp from low to high values, such as an imported scheme; the theme's by default. */
  colors?: readonly string[];
  /** The values at the ends of the ramp; the field's extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging ramps. */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), with thresholds above zero only (by
   * default, evenly apart in their logarithms), and regions at or below
   * zero left out.
   */
  colorType?: ColorType;
  /** One color for every line, instead of each line's value on the ramp. Lines only. */
  stroke?: string;
  /** Line width in pixels; the theme's by default. Lines only. */
  strokeWidth?: number;
  /** Opacity of the bands' fill, from 0 to 1; 1 by default. Bands only. */
  fillOpacity?: number;
  /** What the field is, in the legend and tooltips; the `color` field's name by default. */
  label?: string;
  /** Its parts read the `color` field: a band's thresholds, or a line's level. */
  tooltip?: Pick<MarkTooltip<S>, "content" | "heading">;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** Draw every row in every facet panel instead of the panel's own. */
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
}

/** Thresholds a count asks for when none are given. */
const THRESHOLDS = 10;
/** Pixels from a line the pointer may be and still be on it. */
const LINE_REACH = 4;
/**
 * Grid units a band's anchor sits inside its boundary: well above the
 * error of testing a point against Float32 ring points, well below any band
 * thin enough to see.
 */
const NUDGE = 1e-6;
/** Grid units per side of the blocks that index rings and lines for the pointer. */
const BLOCK = 16;

/** A grid, and which axes place its samples by their logarithms. */
interface Grid extends ScalarGrid {
  readonly logs: Logs;
}

/** One series' geometry: a band's rings (those of its two thresholds), or a level's lines. */
interface Contours {
  grid: Grid;
  /** Bands: their lower and upper threshold; lines: their level. */
  thresholds: readonly number[];
  /**
   * Bands: the rings at their lower and upper threshold, and the rings
   * those along cells' sides make of the band together (see `bandRings`);
   * lines: the lines at their level.
   */
  sets: readonly Traced[];
  /** Per set, the rings `bandRings` replaced: they bound no region and are not drawn. */
  cancelled: readonly Uint8Array[];
  /** Each position's line or region: the set and the ring (a band's outer boundary) or line. */
  parts: Int32Array;
  /** Per set, each ring's or line's position, -1 for a band's holes. */
  positions: readonly Int32Array[];
  /** Each position's anchor, in the grid's x and y values. */
  x: Float64Array;
  y: Float64Array;
  /** Each position's value: the band's lower threshold, or the level. */
  values: Float64Array;
  /** Where the pointer finds rings and lines, built when first asked for. */
  index?: BlockIndex | undefined;
}

/** What the table gives at one version on one kind of axes: the rows they place, and their contours. */
interface Reading {
  version: number;
  /** The least and greatest value of the field (on a log ramp, above zero). */
  extent: readonly [number, number] | undefined;
  thresholds?: readonly number[];
  /** The traced grids, by the rows they were made from (or the table for every row). */
  traces: WeakMap<object, Traces>;
}

/** A grid traced at the thresholds. */
interface Traces {
  thresholds: readonly number[];
  grid: Grid;
  /** Per threshold: bands' rings (the last strictly above it), or lines. */
  sets: Traced[];
  /** Per series (band or level), its contours, made when first read. */
  series: (Contours | undefined)[];
}

/**
 * Contours of a field over a rectilinear grid. Lines run where the field
 * crosses each threshold, interpolated linearly between grid points, and
 * bands fill the regions from one threshold up to the next (the last band
 * holding its upper threshold too): disjoint polygons, with holes, each a
 * series, its regions its points. Grid points without a value leave out
 * the cells around them, as holes. Contours end where the grid does. On log
 * axes, grid lines at or below zero are left out, and values are
 * interpolated along the axis, by the logarithms of positions.
 */
export class ContourMark implements Mark<Frozen<ContourSpec>> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<ContourSpec>;
  readonly table: Table<Schema>;
  readonly tooltip = "cell";
  readonly legendScales: readonly LegendScale[];
  readonly summarizes = "values";
  /** Automatic y domains end at the grid's edges rather than at round values. */
  readonly tight = true;
  readonly readsLog = ["x", "y"] as const;
  /** It counts only the rows of grid lines a log axis leaves out. */
  readonly unreported = true;
  readonly filled: boolean;
  /** By the kinds of its axes: charts drawing the mark may differ in them. */
  #readings = new Map<Logs, Reading>();
  /** The rows each series contours, by its values; every row for undefined. */
  #sampled = new WeakMap<NumericArray, Uint32Array | undefined>();
  /** Each series' contours, by its values, which only it holds. */
  contours = new WeakMap<NumericArray, Contours>();

  constructor(input: ContourSpec, table: Table<Schema>) {
    this.spec = frozen(summaryInput(input, [], [input.color]));
    const spec = this.spec;
    this.table = table;
    requireField(table, spec.x, NUMERIC, "contour x");
    requireField(table, spec.y, NUMERIC, "contour y");
    requireField(table, spec.color, ["number"], "contour color");
    const variant = spec.variant ?? "lines";
    if (variant !== "lines" && variant !== "bands")
      throw new TypeError(
        `contour variant: expected "lines" or "bands"; received ${JSON.stringify(variant)}`,
      );
    this.filled = variant === "bands";
    // Lines of one stroke color have no scale to show (see `legends`).
    this.legendScales = this.filled || spec.stroke === undefined ? ["ramp"] : [];
    const form = contourFormError(spec);
    if (form) throw new TypeError(form);
    checkThresholds(spec.thresholds, spec.colorType === "log");
    checkRampOptions(spec);
    checkTooltip(table, spec.tooltip, spec.type);
    if (
      spec.strokeWidth !== undefined &&
      !(spec.strokeWidth >= 0 && Number.isFinite(spec.strokeWidth))
    )
      throw new RangeError(
        `contour strokeWidth: expected a number of at least 0; received ${spec.strokeWidth}`,
      );
    if (spec.fillOpacity !== undefined && !(spec.fillOpacity >= 0 && spec.fillOpacity <= 1))
      throw new RangeError(
        `contour fillOpacity: expected a number from 0 to 1; received ${spec.fillOpacity}`,
      );
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.#readings = last.#readings;
    this.#sampled = last.#sampled;
    this.contours = last.contours;
  }

  channelKind(axis: "x" | "y") {
    return this.table.kind(this.spec[axis]);
  }

  /** The field's values, all rows'. */
  #values(): NumericArray {
    return this.table.numbers(this.spec.color as never);
  }

  /** A position's values, all rows'. */
  readonly #positions = (axis: "x" | "y"): NumericArray =>
    this.table.numbers(this.spec[axis] as never);

  /** A position's values at `rows` (every row without them), missing in those left out for either axis. */
  #placed(axis: "x" | "y", rows: Uint32Array | undefined, logs: Logs): NumericArray {
    const values = (of: "x" | "y") => gathered(this.#positions(of), rows);
    return onLogs(values(axis), logs, values);
  }

  /** What every row with a place on axes of these kinds gives. */
  #reading(logs: Logs): Reading {
    const { version } = this.table;
    let reading = this.#readings.get(logs);
    if (reading?.version !== version) {
      const values = onLogs(this.#values(), logs, this.#positions);
      const extent =
        this.spec.colorType === "log"
          ? positiveExtent(values)
          : scanExtent(values, 0, values.length);
      reading = { version, extent, traces: new WeakMap() };
      this.#readings.set(logs, reading);
    }
    return reading;
  }

  /**
   * The thresholds, the same in every panel: given, or round values across
   * the field's values (for bands, round edges covering them).
   */
  #levels(logs: Logs): readonly number[] {
    const reading = this.#reading(logs);
    if (reading.thresholds) return reading.thresholds;
    const given = this.spec.thresholds;
    let values: readonly number[];
    if (Array.isArray(given)) values = given as readonly number[];
    else {
      const count = (given as number | undefined) ?? THRESHOLDS;
      const { extent } = reading;
      if (!extent) values = [];
      else if (this.spec.colorType === "log") values = logLevels(extent, count, this.filled);
      else if (this.filled) {
        // A field of one value gets one band around it, of a width its magnitude can hold.
        const half = Math.max(0.5, Math.abs(extent[0]) * 1e-6);
        const [lo, hi] =
          extent[0] < extent[1]
            ? niceDomain(extent[0], extent[1], count)
            : [
                Math.max(-Number.MAX_VALUE, extent[0] - half),
                Math.min(Number.MAX_VALUE, extent[1] + half),
              ];
        values = linearTicks(lo, hi, count);
        if (values.length < 2) values = [lo, hi];
        // Spans past the largest doubles have no round values: even ones instead.
        if (!increasing(values)) values = evenly(extent[0], extent[1], count, true);
      } else {
        const inside = (t: number) => t > extent[0] && t < extent[1];
        values = linearTicks(extent[0], extent[1], count).filter(inside);
        // `count` lines strictly between the ends: count + 1 steps.
        if (extent[0] < extent[1] && !(values.length > 0 && increasing(values)))
          values = evenly(extent[0], extent[1], count + 1, false);
      }
    }
    reading.thresholds = values;
    return values;
  }

  /**
   * The series' names and keys: a band per neighboring thresholds, or a
   * line per threshold, named by its color field's display (keys stay raw).
   */
  #roster(key: MarkKey, { theme, paint, locale, features }: BandContext, logs: Logs) {
    const levels = this.#levels(logs);
    const shown = features?.fields?.of(this.table, this.spec.color);
    const f = shown ? shown.writer() : (value: number) => formatNumber(value, locale);
    const scale = this.#colorScale(theme, paint, shown, logs);
    if (this.filled)
      return levels.slice(0, -1).map((lo, i) => {
        const hi = levels[i + 1]!;
        return {
          key: seriesKey(key, `${lo}|${hi}`),
          label: `${f(lo)} – ${f(hi)}`,
          // The band's middle on its ramp: on a log one, of the logarithms.
          color:
            scale?.color(scale.type === "log" ? Math.sqrt(lo) * Math.sqrt(hi) : lo / 2 + hi / 2) ??
            theme.text,
          level: lo,
        };
      });
    return levels.map((level) => ({
      key: seriesKey(key, `${level}`),
      label: f(level),
      color:
        painted(paint, this.spec.stroke, "contour stroke") ?? scale?.color(level) ?? theme.text,
      level,
    }));
  }

  series(
    key: MarkKey,
    _palette: Palette,
    _hidden: ReadonlySet<string>,
    _bands: unknown,
    context: BandContext,
    split = false,
  ): Series[] {
    const onLog = logsOf(context, this.spec.panel);
    const roster = this.#roster(key, context, onLog);
    const series = split
      ? roster.map((entry) => withoutParts(entry.key, entry.label, entry.color))
      : this.#seriesOf(roster, undefined, onLog);
    // Its chart's displays, which name the field and its steps.
    const fields = context.features?.fields;
    const about = fields?.of(this.table, this.spec.color)?.description;
    for (const s of series) Object.assign(s, { fields, about, onLog });
    return series;
  }

  /** Each panel's contours: of the grid its rows sample, at the thresholds of every panel. */
  summarizePanels(roster: readonly Series[], rows: readonly Uint32Array[]): Series[][] {
    const [first] = roster;
    if (!first) return rows.map(() => []);
    const { fields, about, onLog } = first;
    const levels = this.#levels(onLog!);
    const entries = roster.map(({ key, label, color }, i) => ({
      key,
      label,
      color,
      level: levels[i]!,
    }));
    return rows.map((panel) =>
      this.#seriesOf(entries, panel, onLog!).map((s) => Object.assign(s, { fields, about, onLog })),
    );
  }

  /** The series of the contours of `rows` (every row without them), one per roster entry. */
  #seriesOf(
    roster: readonly { key: string; label: string; color: string; level: number }[],
    rows: Uint32Array | undefined,
    logs: Logs,
  ): Series[] {
    const traces = this.#traced(rows, logs);
    const series = roster.map((entry, i): Series => {
      const contours = traces && this.#contoursOf(traces, i, entry.level);
      if (!contours) return withoutParts(entry.key, entry.label, entry.color);
      return {
        key: entry.key,
        label: entry.label,
        color: entry.color,
        x: contours.x,
        y: contours.y,
        y0: undefined,
        values: contours.values,
        range: false,
        rows: undefined,
        length: contours.values.length,
        sorted: false,
      };
    });
    for (const s of series) this.#sampled.set(s.values, rows);
    return series;
  }

  /**
   * Series `i`'s contours in `traces`: a band's regions, or a level's
   * lines, each with an anchor.
   */
  #contoursOf(traces: Traces, i: number, level: number): Contours {
    const cached = traces.series[i];
    if (cached) return cached;
    const bands = this.filled;
    let sets: Traced[];
    let cancelled: Uint8Array[];
    if (bands) {
      const [lower, upper] = [traces.sets[i]!, traces.sets[i + 1]!];
      const { rings, replaced } = bandRings(lower, upper);
      sets = [lower, upper, rings];
      cancelled = [...replaced, new Uint8Array(rings.areas.length)];
    } else {
      sets = [traces.sets[i]!];
      cancelled = [new Uint8Array(sets[0]!.areas.length)];
    }
    // A band's regions: what the lower threshold's rings go around, the
    // upper one's holes, and the pieces its own rings go around.
    const isRegion = (k: number, r: number) =>
      !cancelled[k]![r] && (!bands || (k === 1 ? sets[k]!.areas[r]! < 0 : sets[k]!.areas[r]! > 0));
    const contours = this.#regions(traces, i, level, sets, cancelled, isRegion);
    traces.series[i] = contours;
    this.contours.set(contours.values, contours);
    return contours;
  }

  /**
   * Series `i`'s contours, the regions or lines `isRegion` says are its
   * points, each anchored where the pointer finds it; a band region it
   * finds nowhere (a sliver below single precision) is left out.
   */
  #regions(
    traces: Traces,
    i: number,
    level: number,
    sets: readonly Traced[],
    cancelled: readonly Uint8Array[],
    isRegion: (k: number, r: number) => boolean,
  ): Contours {
    const bands = this.filled;
    const parts: number[] = [];
    const positions = sets.map((set, k) => {
      const position = new Int32Array(set.areas.length).fill(-1);
      for (let r = 0; r < set.areas.length; r++)
        if (isRegion(k, r)) {
          position[r] = parts.length / 2;
          parts.push(k, r);
        }
      return position;
    });
    const n = parts.length / 2;
    const contours: Contours = {
      grid: traces.grid,
      thresholds: bands ? [traces.thresholds[i]!, traces.thresholds[i + 1]!] : [level],
      sets,
      cancelled,
      parts: Int32Array.from(parts),
      positions,
      x: new Float64Array(n),
      y: new Float64Array(n),
      values: new Float64Array(n).fill(level),
    };
    const lost = new Set<string>();
    for (let p = 0; p < n; p++) {
      const anchor = bands ? bandAnchor(contours, p) : lineAnchor(contours, p);
      if (!anchor) {
        lost.add(`${parts[p * 2]} ${parts[p * 2 + 1]}`);
        continue;
      }
      contours.x[p] = valueAt(traces.grid, "x", anchor[0]);
      contours.y[p] = valueAt(traces.grid, "y", anchor[1]);
    }
    if (lost.size === 0) return contours;
    return this.#regions(
      traces,
      i,
      level,
      sets,
      cancelled,
      (k, r) => isRegion(k, r) && !lost.has(`${k} ${r}`),
    );
  }

  /** The grid of `rows` (every row without them), traced at the thresholds; undefined without one. */
  #traced(rows: Uint32Array | undefined, logs: Logs): Traces | undefined {
    const key = rows ?? this.table;
    const thresholds = this.#levels(logs);
    const known = this.#reading(logs).traces;
    const cached = known.get(key);
    if (cached) return cached;
    // A matrix table's grid is its matrix, read as it is.
    const matrix = rows ? undefined : this.#matrix();
    const samples = matrix
      ? matrixGrid(matrix, this.#values(), logs)
      : gridOf(
          this.#placed("x", rows, logs),
          this.#placed("y", rows, logs),
          gathered(this.#values(), rows),
        );
    if (!samples) return undefined;
    const grid = { ...samples, logs };
    const tracer = new GridTracer(grid);
    const last = thresholds.length - 1;
    const sets = thresholds.map((t, i) =>
      this.filled ? tracer.rings(t, i === last) : tracer.lines(t),
    );
    const traces = { thresholds, grid, sets, series: [] };
    known.set(key, traces);
    return traces;
  }

  /** The table's matrix, when its coordinates are this mark's x and y (either way round). */
  #matrix(): (Matrix & { transposed: boolean }) | undefined {
    const matrix = matrixOf(this.table);
    const { x, y } = this.spec;
    if (matrix?.x === x && matrix.y === y) return { ...matrix, transposed: false };
    if (matrix?.x === y && matrix.y === x) return { ...matrix, transposed: true };
    return undefined;
  }

  /**
   * The scale coloring contours: over `colorDomain`, else the color
   * field's display's bounds (`shown`), or its extent for an end without
   * one.
   */
  #colorScale(
    theme: Theme,
    paint: PaintReader,
    shown: ShownField | undefined,
    logs: Logs,
  ): SequentialScale | undefined {
    const domain = rampDomain(this.spec, shown, () => this.#reading(logs).extent);
    return rampScale(this.spec, domain, theme, paint);
  }

  /** Contours are colored by value: the legend lists the bands, or the lines of the ramp. */
  legendEntry(): false {
    return false;
  }

  /**
   * A key of each band's color and range, or of each line's color and
   * level; a colorbar of it draws the bands at their levels, or the lines'
   * ramp.
   */
  legends(
    series: readonly Series[],
    theme: Theme,
    _format: unknown,
    paint: PaintReader,
  ): LegendPart[] {
    if (series.length === 0 || (!this.filled && this.spec.stroke !== undefined)) return [];
    const glyph = this.filled ? "M-5,-5h10v10h-10Z" : "M-6,-1h12v2h-12Z";
    const field = this.#shown(series[0]);
    const title = this.spec.label ?? field?.label ?? this.spec.color;
    const key = keyLegend({
      title,
      channel: "color",
      entries: series.map((s) => ({ label: s.label, glyph, r: 5, color: s.color })),
    });
    const logs = series[0]!.onLog!;
    const scale = this.#colorScale(theme, paint, field, logs);
    const type = this.spec.colorType;
    const levels = this.#levels(logs);
    const colorbar: LegendPart["colorbar"] = this.filled
      ? { kind: "steps", title, levels, colors: series.map((s) => s.color), field, type }
      : scale && rampLegend(scaleRamp(scale, title, field)).colorbar;
    return [{ ...key, colorbar }];
  }

  xExtent(series: readonly Series[], log: boolean, breaks?: unknown) {
    return this.#gridExtent(series, "x", log, breaks !== undefined);
  }

  yExtent(series: readonly Series[], _x0: number, _x1: number, log: boolean) {
    return this.#gridExtent(series, "y", log, false);
  }

  /** The grid's extent along an axis, over every panel's: contours end where the grid does. */
  #gridExtent(
    series: readonly Series[],
    axis: "x" | "y",
    log: boolean,
    breaks: boolean,
  ): readonly [number, number] | undefined {
    if (breaks) throw new Error("contour x: cannot leave out time breaks yet; drop x.breaks");
    let lo = Infinity;
    let hi = -Infinity;
    const widen = (from: number, to: number) => {
      lo = Math.min(lo, from);
      hi = Math.max(hi, to);
    };
    for (const s of series) {
      const contours = this.contours.get(s.values);
      if (!contours) continue;
      const positions = axis === "x" ? contours.grid.xs : contours.grid.ys;
      widen(positions[0]!, positions[positions.length - 1]!);
    }
    if (!(lo <= hi)) {
      // No contours, as in a split chart's roster: what the rows with a place
      // span. Without levels, no series says the other axis is log, but a
      // field that would have levels were it linear does.
      const own: Logs = log ? axis : "";
      const logs = series[0]?.onLog ?? (this.#levels(own).length > 0 ? "xy" : own);
      const matrix = logs ? undefined : this.#matrix();
      const drawn =
        series.length > 0 ? series.map((s) => this.#sampled.get(s.values)) : [undefined];
      for (const rows of new Set(drawn)) {
        const column =
          matrix && !rows
            ? (axis === "x") !== matrix.transposed
              ? matrix.xs
              : matrix.ys
            : this.#placed(axis, rows, logs);
        const extent = log ? positiveExtent(column) : scanExtent(column, 0, column.length);
        if (extent) widen(...extent);
      }
    }
    return lo <= hi ? ([lo, hi] as const) : undefined;
  }

  geometry(series: readonly Series[], frame: Frame): (PolygonGeometry | LineGeometry)[] {
    refuseValues(frame.keyed, this.spec.type);
    const out: (PolygonGeometry | LineGeometry)[] = [];
    const { x, y } = frame;
    // What projecting depends on: an unchanged view (as when colors change)
    // draws what the buffer holds again.
    const inputs = [...x.domain, ...x.range, ...y.domain, ...y.range];
    for (const s of series) {
      const contours = this.contours.get(s.values);
      if (!contours || s.length === 0 || frame.hidden.has(s.key)) continue;
      const project = projector(contours.grid, x, y);
      const [u0, u1, v0, v1] = this.viewBox(contours, frame);
      if (this.filled) {
        let points = 0;
        let rings = 0;
        for (let k = 0; k < contours.sets.length; k++) {
          const set = contours.sets[k]!;
          const cancelled = contours.cancelled[k]!;
          for (let r = 0; r < set.areas.length; r++)
            if (inView(set.boxes, cancelled, r, u0, u1, v0, v1)) {
              points += set.starts[r + 1]! - set.starts[r]!;
              rings++;
            }
        }
        if (rings === 0) continue;
        const coords = frame.floats(s.key, "contour", points * 2);
        const last = projected.get(coords.buffer);
        let starts: Uint32Array;
        let at = points;
        if (last?.contours === contours && sameInputs(last.inputs, inputs)) starts = last.starts!;
        else {
          starts = new Uint32Array(rings + 1);
          let ring = 0;
          at = 0;
          for (let k = 0; k < contours.sets.length; k++) {
            const set = contours.sets[k]!;
            const cancelled = contours.cancelled[k]!;
            for (let r = 0; r < set.areas.length; r++) {
              if (!inView(set.boxes, cancelled, r, u0, u1, v0, v1)) continue;
              starts[ring++] = at;
              for (let p = set.starts[r]!; p < set.starts[r + 1]!; p++) {
                project(set.points[p * 2]!, set.points[p * 2 + 1]!, coords, at * 2);
                at++;
              }
            }
          }
          starts[ring] = at;
          projected.set(coords.buffer, { contours, inputs, starts });
        }
        out.push({
          kind: "polygons",
          draw: polygonsDrawing,
          key: s.key,
          shapes: [{ coords: coords.subarray(0, at * 2), rings: starts, path: undefined }],
          colors: [s.color],
          colorIndex: Uint32Array.of(0),
          fillOpacity: this.spec.fillOpacity ?? 1,
          stroke: s.color,
          strokeWidth: this.edgeWidth(s, frame),
        });
        continue;
      }
      const path = frame.polyline(s.key, "contour");
      const last = projected.get(path);
      if (!(last?.contours === contours && sameInputs(last.inputs, inputs))) {
        path.reset();
        const point = new Float32Array(2);
        const [set] = contours.sets;
        const cancelled = contours.cancelled[0]!;
        for (let r = 0; r < set!.areas.length; r++) {
          if (!inView(set!.boxes, cancelled, r, u0, u1, v0, v1)) continue;
          path.break();
          for (let p = set!.starts[r]!; p < set!.starts[r + 1]!; p++) {
            project(set!.points[p * 2]!, set!.points[p * 2 + 1]!, point, 0);
            path.push(point[0]!, point[1]!);
          }
        }
        projected.set(path, { contours, inputs });
      }
      if (path.count === 0) continue;
      out.push({
        kind: "line",
        draw: lineDrawing,
        key: s.key,
        stroke: s.color,
        strokeWidth: this.spec.strokeWidth ?? frame.theme.style.line.strokeWidth,
        dash: undefined,
        path,
      });
    }
    return out;
  }

  /**
   * Its bands and lines are found as drawn, named by their level's value,
   * and bounded by their region's outer ring or their line (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.contour(this, drawn, query, PICKING);
  }

  /**
   * What log axes leave out (model/omissions.ts): the rows of grid lines at
   * or below zero. Without a series to say whose rows a panel draws, every
   * row, unless another panel has counted some.
   */
  omissions(parts: readonly Series[], frame: Frame, tally: Tally): void {
    const logs = (["x", "y"] as const).filter((axis) => frame[axis].type === "log");
    if (!logs[0] || (!parts[0] && tally.list()[0])) return;
    const columns = logs.map(this.#positions);
    for (const rows of new Set(
      parts[0] ? parts.map((s) => this.#sampled.get(s.values)) : [undefined],
    ))
      for (let k = 0; k < (rows ?? columns[0]!).length; k++) {
        const lost = columns.findIndex((column) => column[rows ? rows[k]! : k]! <= 0);
        if (lost >= 0) tally.add("non-positive-log", "row", 1, this.spec[logs[lost]!]);
      }
  }

  /**
   * The grid range of the frame's view, a grid unit wider: the rings and
   * lines geometry draws (`inView`; a ring out of view changes no fill
   * inside it), which picking finds alone.
   */
  viewBox(contours: Contours, { x, y, plot }: Frame): readonly [number, number, number, number] {
    const { xs, ys, logs } = contours.grid;
    const [u0, u1] = gridRange(
      xs,
      [x.invert(plot.x), x.invert(plot.x + plot.width)],
      logs.includes("x"),
    );
    const [v0, v1] = gridRange(
      ys,
      [y.invert(plot.y + plot.height), y.invert(plot.y)],
      logs.includes("y"),
    );
    return [u0, u1, v0, v1];
  }

  /** The least x and y and the greatest of the region or line at `position` of its series. */
  box({ sets, parts, grid }: Contours, position: number): [number, number, number, number] {
    const { boxes } = sets[parts[position * 2]!]!;
    const r = parts[position * 2 + 1]! * 4;
    return [
      valueAt(grid, "x", boxes[r]!),
      valueAt(grid, "y", boxes[r + 1]!),
      valueAt(grid, "x", boxes[r + 2]!),
      valueAt(grid, "y", boxes[r + 3]!),
    ];
  }

  stroke(frame: Frame): number {
    return this.spec.strokeWidth ?? frame.theme.style.line.strokeWidth;
  }

  /**
   * How wide what is painted along the edges of `s`, a band or line, is: opaque
   * bands' outlines, in their own color, which cover the seams
   * antialiasing leaves between neighbors; lines' strokes.
   */
  edgeWidth(s: Series, frame: Frame): number {
    if (!this.filled) return this.stroke(frame);
    return (this.spec.fillOpacity ?? 1) === 1 && isOpaqueColor(s.color) ? 0.5 : 0;
  }

  /**
   * The box of what `clip` shows of a region or line drawn along `rings`
   * (points' x and y in turn; a region's outer ring, then its holes), its
   * edges `half` as wide either side: around the edges as near the clip as
   * they paint, and for a region the clip's corners it holds (`holds`,
   * whether a ring does), where nothing else bounds it. To within `half`,
   * where an edge leaves the clip at a slant.
   */
  shown(
    rings: readonly Float32Array[],
    half: number,
    clip: Readonly<Rect>,
    holds: (ring: Float32Array, x: number, y: number) => boolean,
  ): Rect | undefined {
    // Edges without width are looked for just inside the clip, so that a
    // region only meeting its side is none.
    const reach = half || -INSIDE;
    const { x, y, width, height } = clip;
    const near = {
      x: x - reach,
      y: y - reach,
      width: width + 2 * reach,
      height: height + 2 * reach,
    };
    const kept: number[] = [];
    for (const ring of rings)
      for (let m = this.filled ? 0 : 2; m < ring.length; m += 2) {
        const from = m || ring.length;
        const edge = clipSegment(ring[from - 2]!, ring[from - 1]!, ring[m]!, ring[m + 1]!, near);
        if (edge) kept.push(...edge);
      }
    if (this.filled)
      for (const px of [x + INSIDE, x + width - INSIDE])
        for (const py of [y + INSIDE, y + height - INSIDE])
          if (rings.filter((ring) => holds(ring, px, py)).length % 2) kept.push(px, py);
    const [x0, y0, x1, y1] = edgesOf(kept);
    const out = Math.abs(reach);
    return cutEdges([x0 - out, y0 - out, x1 + out, y1 + out], clip);
  }

  /**
   * The band region under the pointer, or the line nearest it within a few
   * pixels, there: tooltips follow the pointer along contours.
   */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    return this.find(series, px, py, frame, LINE_REACH + this.stroke(frame) / 2);
  }

  /**
   * `pick`'s lookup: the band region holding a pixel, or the line within
   * `reach` pixels of its middle. With `clip`, picking's: lines' strokes
   * and bands' edges within `reach`, measured to what the clip keeps.
   */
  find(
    series: readonly Series[],
    px: number,
    py: number,
    frame: Frame,
    reach: number,
    clip?: Readonly<Rect>,
  ): Hit | undefined {
    let best: Hit | undefined;
    for (const s of series) {
      const contours = this.contours.get(s.values);
      if (!contours || s.length === 0 || frame.hidden.has(s.key)) continue;
      const { grid } = contours;
      const half = clip ? this.edgeWidth(s, frame) / 2 : 0;
      const u = unitAt(grid, frame, "x", px);
      const v = unitAt(grid, frame, "y", py);
      contours.index ??= new BlockIndex(contours);
      const { index } = contours;
      if (this.filled && !clip) {
        if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
        const position = index.region(u, v);
        if (position >= 0) return { series: s, position, distance: 0, at: [px, py] };
        continue;
      }
      const project = projector(grid, frame.x, frame.y);
      // How many grid units the reach (to strokes' middles) spans here, to look in the blocks it touches.
      const look = reach + half;
      const span = Math.max(
        Math.abs(unitAt(grid, frame, "x", px + look) - u),
        Math.abs(unitAt(grid, frame, "y", py + look) - v),
        Math.abs(unitAt(grid, frame, "x", px - look) - u),
        Math.abs(unitAt(grid, frame, "y", py - look) - v),
      );
      // Bands' edges count where some of the band shows beside them.
      const inBand =
        this.filled && clip
          ? (x: number, y: number) =>
              index.region(unitAt(grid, frame, "x", x), unitAt(grid, frame, "y", y)) >= 0
          : undefined;
      // Picking finds what geometry drew.
      const shown = clip && ringShown(contours, this.viewBox(contours, frame));
      const near = index.nearestEdge(
        u,
        v,
        span,
        project,
        px,
        py,
        reach,
        clip,
        half,
        inBand,
        shown || undefined,
      );
      if (near && near.distance <= (best?.distance ?? Infinity))
        best = {
          series: s,
          position: this.filled ? index.regionOf(near.set, near.ring) : near.ring,
          distance: near.distance,
          at: near.at,
        };
    }
    return best;
  }

  /** Where a region's or line's marker sits: a point on it (inside a band region, by its edge). */
  pointAnchor(s: Series, row: number, frame: Frame): readonly [number, number] | undefined {
    const px = frame.x.map(s.x[row]!);
    const py = frame.y.map(s.y[row]!);
    return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : undefined;
  }

  pointColor(s: Series): string {
    return s.color;
  }

  /** The display of the color field, from the chart's displays a series carries. */
  #shown(s: Series | undefined) {
    return s?.fields?.of(this.table, this.spec.color);
  }

  /** Tooltips name the field. */
  pointLabel(s: Series): string {
    return this.spec.label ?? this.#shown(s)?.label ?? this.spec.color;
  }

  /** A band's range, or a line's level. */
  pointText(s: Series): string {
    return s.label;
  }

  /** A band says its thresholds, a line its level: what its key names it by. */
  itemReader(s: Series): ItemReader {
    const [from, to] = (JSON.parse(s.key)[1] as string).split("|").map(Number);
    return (read) =>
      "measure" in read ? undefined : to === undefined ? { value: from! } : { from: from!, to };
  }

  /**
   * How many regions a band has, or lines a level, and where, over every
   * panel.
   */
  summarize(parts: readonly Series[], name: string, { format }: SummaryContext): string {
    let count = 0;
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const part of parts) {
      const contours = this.contours.get(part.values);
      if (!contours) continue;
      count += part.length;
      for (let p = 0; p < part.length; p++) {
        const box = this.box(contours, p);
        x0 = Math.min(x0, box[0]);
        y0 = Math.min(y0, box[1]);
        x1 = Math.max(x1, box[2]);
        y1 = Math.max(y1, box[3]);
      }
    }
    const what = this.filled ? "region" : "line";
    const field = this.spec.label ?? this.#shown(parts[0])?.label ?? this.spec.color;
    const heading = this.filled ? `${field} ${name}` : `${field} at ${name}`;
    if (count === 0) return `${heading}: none`;
    return (
      `${heading}: ${count} ${what}${count === 1 ? "" : "s"}, ` +
      `x from ${format.x(x0)} to ${format.x(x1)} and y from ${format.y(y0)} to ${format.y(y1)}`
    );
  }
}

/**
 * What each buffer of projected points (a band's, or a level's polyline)
 * holds: whose contours, projected on what scales, and a band's rings.
 */
const projected = new WeakMap<
  object,
  { contours: Contours; inputs: readonly number[]; starts?: Uint32Array }
>();

function sameInputs(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/**
 * Given thresholds' values (a count is checked as a form), finite and
 * increasing; on a log ramp (`log`), above zero.
 */
function checkThresholds(thresholds: unknown, log: boolean): void {
  if (thresholds === undefined || typeof thresholds === "number") return;
  if (!Array.isArray(thresholds))
    throw new TypeError(
      `contour thresholds: expected a count or a list of values; received ${JSON.stringify(thresholds)}`,
    );
  thresholds.forEach((value, i) => {
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new RangeError(`contour thresholds[${i}]: expected a finite number; received ${value}`);
    if (log && !(value > 0))
      throw new RangeError(
        `contour thresholds[${i}]: a log ramp colors levels above zero; received ${value}; give levels above zero, or colorType: "linear"`,
      );
    if (i > 0 && !(value > thresholds[i - 1]))
      throw new RangeError(
        `contour thresholds[${i}]: expected a value above ${thresholds[i - 1]}, the one before; received ${value}`,
      );
  });
}

/** A series of no regions or lines. */
function withoutParts(key: string, label: string, color: string): Series {
  const values = new Float64Array(0);
  return {
    key,
    label,
    color,
    x: values,
    y: values,
    y0: undefined,
    values,
    range: false,
    rows: undefined,
    length: 0,
    sorted: false,
  };
}

/**
 * Thresholds for a log ramp over `extent`, values above zero, about
 * `count` of them evenly apart in logarithms: round values in each decade
 * (1, 2, 5; 1, 3; or 1), or every few decades; the lines strictly inside
 * the extent (else `count` lines evenly apart in logarithms), or the
 * bands' edges covering it, out to the decades around it (a value alone,
 * the decades on each side). Lines within less than a decade take round
 * values evenly apart, as on a linear ramp.
 */
function logLevels(
  [lo, hi]: readonly [number, number],
  count: number,
  bands: boolean,
): readonly number[] {
  if (!bands && !(lo < hi)) return [];
  // One value: bands a decade either side of it, widened in logarithms,
  // which no extent overflows.
  const widen = bands && !(lo < hi) ? 1 : 0;
  const [from, to] = [Math.log10(lo) - widen, Math.log10(hi) + widen];
  const inside = (level: number) => level > lo && level < hi;
  const decades = to - from;
  const lines = (levels: number[]) => {
    const kept = levels.filter(inside);
    if (kept.length > 0) return kept;
    // No round value inside: lines evenly apart in logarithms.
    for (let k = 1; k <= count; k++) kept.push(10 ** (from + (k * decades) / (count + 1)));
    return kept.filter((level, k) => inside(level) && level !== kept[k - 1]);
  };
  if (!bands && decades < 1) return lines(linearTicks(lo, hi, count));
  const each = count / Math.max(1, decades);
  const steps = each >= 3 ? [1, 2, 5] : each >= 2 ? [1, 3] : [1];
  const apart = each >= 1 ? 1 : Math.max(1, tickStep(0, decades, count));
  // Decades `apart` apart, from the one at or below the extent to the one at or above it.
  const [first, last] = [Math.floor(from / apart) * apart, Math.ceil(to / apart) * apart];
  const levels: number[] = [];
  for (let e = first; e <= last; e += apart)
    for (const step of e < last ? steps : [1]) {
      // Parsed, as the double nearest step × 10^e.
      const level = Number(`${step}e${e}`);
      if (level > 0 && level < Number.POSITIVE_INFINITY) levels.push(level);
    }
  if (!bands) return lines(levels);
  // Round values past the doubles' ends leave the extent's own ends to cover it.
  if (!(levels[0]! <= lo)) levels.unshift(lo);
  if (!(levels.at(-1)! >= hi)) levels.push(hi);
  return levels;
}

/** Whether `values` are finite and each above the one before. */
function increasing(values: readonly number[]): boolean {
  return values.every((value, i) => Number.isFinite(value) && (i === 0 || value > values[i - 1]!));
}

/**
 * `count` steps from `lo` to `hi`, as weighted means of the two, which no
 * span of doubles overflows: with `ends` the thresholds of bands covering
 * them, without them the lines strictly between. Values the doubles cannot
 * tell apart are taken once.
 */
function evenly(lo: number, hi: number, count: number, ends: boolean): number[] {
  const values: number[] = [];
  for (let k = ends ? 0 : 1; k <= (ends ? count : count - 1); k++) {
    const f = k / count;
    const value = lo * (1 - f) + hi * f;
    if (values.length === 0 || value > values[values.length - 1]!) values.push(value);
  }
  return values;
}

/** Rows a grid needs with values, at least, per grid point, before its rows count as one. */
const FILLED = 0.25;

/** `column` at `rows`; the column itself without them. */
function gathered(column: NumericArray, rows: Uint32Array | undefined): NumericArray {
  if (!rows) return column;
  const out = new Float64Array(rows.length);
  for (let i = 0; i < out.length; i++) out[i] = column[rows[i]!]!;
  return out;
}

/**
 * The grid rows sample, given by their columns: their distinct x and y
 * values, ascending, and each pair's value (the last row's with one; NaN
 * for pairs no row has). Undefined for fewer than two values along either
 * axis. Rows scattered rather than on a grid are refused.
 */
function gridOf(
  xColumn: NumericArray,
  yColumn: NumericArray,
  values: NumericArray,
): ScalarGrid | undefined {
  const [xs, columns] = distinct(xColumn);
  const [ys, lines] = distinct(yColumn);
  if (xs.length < 2 || ys.length < 2) return undefined;
  const nx = xs.length;
  const points = nx * ys.length;
  const refuse = (given: number) => {
    if (given < points * FILLED)
      throw new RangeError(
        `contour: the rows give values at ${given} (${shareFormatter("en-US")(given / points)}) of the ${nx} by ${ys.length} grid points of their x and y values; contours need a value at (nearly) every x with every y, as fromMatrix holds them; for scattered points, use a 2D histogram or a density estimate`,
      );
  };
  // Rows with values bound the grid points with them: too few are refused
  // before the grid is made, so scattered rows never make a huge one.
  let rowsWith = 0;
  for (let k = 0; k < values.length; k++)
    if (columns[k]! >= 0 && lines[k]! >= 0 && Number.isFinite(values[k]!)) rowsWith++;
  refuse(rowsWith);
  const grid = new Float64Array(points).fill(Number.NaN);
  for (let k = 0; k < values.length; k++) {
    const [c, r] = [columns[k]!, lines[k]!];
    if (c >= 0 && r >= 0 && Number.isFinite(values[k]!)) grid[r * nx + c] = values[k]!;
  }
  // Grid points with a value, however many rows repeat them.
  let given = 0;
  for (const value of grid) if (Number.isFinite(value)) given++;
  refuse(given);
  return { xs, ys, values: grid };
}

/**
 * A matrix table's grid: its coordinates (along x the mark's x, either way
 * round), ascending, those a log axis has a place for, and its values, as
 * they are when the coordinates already ascend along x, or reordered.
 */
function matrixGrid(
  matrix: Matrix & { transposed: boolean },
  values: NumericArray,
  logs: Logs,
): ScalarGrid | undefined {
  const [along, across] = matrix.transposed ? [matrix.ys, matrix.xs] : [matrix.xs, matrix.ys];
  const sorted = (positions: NumericArray, axis: "x" | "y") => {
    const order = Array.from(positions, (_, i) => i).filter(
      (i) => Number.isFinite(positions[i]!) && !(logs.includes(axis) && positions[i]! <= 0),
    );
    order.sort((a, b) => positions[a]! - positions[b]!);
    for (let k = 1; k < order.length; k++)
      if (positions[order[k]!] === positions[order[k - 1]!])
        throw new RangeError(
          `contour ${axis}: the matrix's ${axis} value ${positions[order[k]!]} repeats; give each of its columns and rows a position of its own`,
        );
    return order;
  };
  const xOrder = sorted(along, "x");
  const yOrder = sorted(across, "y");
  if (xOrder.length < 2 || yOrder.length < 2) return undefined;
  const xs = Float64Array.from(xOrder, (i) => along[i]!);
  const ys = Float64Array.from(yOrder, (j) => across[j]!);
  const nx = matrix.xs.length;
  const inOrder = (order: number[], n: number) =>
    order.length === n && order.every((i, k) => i === k);
  if (!matrix.transposed && inOrder(xOrder, along.length) && inOrder(yOrder, across.length))
    return { xs, ys, values };
  const grid = new Float64Array(xs.length * ys.length);
  for (let j = 0; j < yOrder.length; j++)
    for (let i = 0; i < xOrder.length; i++) {
      const [c, r] = matrix.transposed ? [yOrder[j]!, xOrder[i]!] : [xOrder[i]!, yOrder[j]!];
      grid[j * xs.length + i] = values[r * nx + c]!;
    }
  return { xs, ys, values: grid };
}

/** The value at grid unit `u` along sample positions `positions`: a sample's, or between two. */
function along(positions: Float64Array, u: number): number {
  const i = Math.max(0, Math.min(positions.length - 2, Math.floor(u)));
  return positions[i]! + (u - i) * (positions[i + 1]! - positions[i]!);
}

/** As `along`, on a log axis: between two samples by their logarithms. */
function alongLogs(positions: Float64Array, u: number): number {
  const i = Math.max(0, Math.min(positions.length - 2, Math.floor(u)));
  return positions[i]! ** (1 - u + i) * positions[i + 1]! ** (u - i);
}

/** The value along `axis` at one of its grid units. */
function valueAt({ xs, ys, logs }: Grid, axis: "x" | "y", unit: number): number {
  return (logs.includes(axis) ? alongLogs : along)(axis === "x" ? xs : ys, unit);
}

/** The grid unit of `value` along sample positions `positions`, past the ends linearly; NaN for none. */
function gridUnit(positions: Float64Array, value: number, log: boolean): number {
  const last = positions.length - 1;
  if (!(last >= 1) || !Number.isFinite(value)) return Number.NaN;
  const at = upperBound(positions, value, 1, last) - 1;
  const [a, b] = [positions[at]!, positions[at + 1]!];
  if (log) return at + (Math.log(value) - Math.log(a)) / (Math.log(b) - Math.log(a));
  return at + (value - a) / (b - a);
}

/** The grid unit along `axis` at a pixel of the frame. */
function unitAt({ xs, ys, logs }: Grid, frame: Frame, axis: "x" | "y", pixel: number): number {
  return gridUnit(axis === "x" ? xs : ys, frame[axis].invert(pixel), logs.includes(axis));
}

/** The range of grid units the values `[a, b]` span, a unit wider on each side. */
function gridRange(
  positions: Float64Array,
  [a, b]: readonly [number, number],
  log: boolean,
): [number, number] {
  const lo = gridUnit(positions, Math.min(a, b), log);
  const hi = gridUnit(positions, Math.max(a, b), log);
  return [Number.isFinite(lo) ? lo - 1 : -Infinity, Number.isFinite(hi) ? hi + 1 : Infinity];
}

/** Writes a grid unit point's pixels into `out` at `at`. */
type Project = (u: number, v: number, out: Float32Array, at: number) => void;

/** Grid units to pixels through the grid's positions and the scales; evenly spaced grids by one step. */
function projector(grid: Grid, x: PositionScale, y: PositionScale): Project {
  const mapping = (positions: Float64Array, scale: PositionScale, log: boolean) => {
    const n = positions.length;
    const step = (positions[n - 1]! - positions[0]!) / (n - 1);
    const even =
      !log &&
      positions.every((p, i) => Math.abs(p - (positions[0]! + i * step)) <= Math.abs(step) * 1e-9);
    const first = positions[0]!;
    return even
      ? (u: number) => scale.map(first + u * step)
      : log
        ? (u: number) => scale.map(alongLogs(positions, u))
        : (u: number) => scale.map(along(positions, u));
  };
  const mx = mapping(grid.xs, x, grid.logs.includes("x"));
  const my = mapping(grid.ys, y, grid.logs.includes("y"));
  return (u, v, out, at) => {
    out[at] = mx(u);
    out[at + 1] = my(v);
  };
}

/** The middle point of line `p` of `contours`, in grid units. */
function lineAnchor(contours: Contours, p: number): [number, number] {
  const set = contours.sets[0]!;
  const r = contours.parts[p * 2 + 1]!;
  const from = set.starts[r]!;
  const middle = from + Math.floor((set.starts[r + 1]! - from - 1) / 2);
  return [set.points[middle * 2]!, set.points[middle * 2 + 1]!];
}

/**
 * A point inside band region `p` of `contours`, in grid units, where the
 * pointer finds it; undefined for none. Where the region's boundary crosses
 * an edge of a cell, the band lies along that edge between the two
 * thresholds' crossings (or the edge's end, past which the band goes on),
 * with no other ring between: the point is halfway, at the first gap of a
 * quarter of a cell or else the widest, on an edge between two cells, or
 * else a little way into the cell
 * from one of the grid's ends or holes. A region with neither takes a
 * point a hair inside a side of it.
 */
function bandAnchor(contours: Contours, p: number): [number, number] | undefined {
  const k = contours.parts[p * 2]!;
  const r = contours.parts[p * 2 + 1]!;
  const set = contours.sets[k]!;
  const from = set.starts[r]!;
  const to = set.starts[r + 1]!;
  const points = set.points;
  const { xs, ys, values } = contours.grid;
  const nx = xs.length;
  const ny = ys.length;
  const [low, high] = contours.thresholds as [number, number];
  const valid = (i: number, j: number) =>
    i >= 0 &&
    j >= 0 &&
    i + 1 < nx &&
    j + 1 < ny &&
    Number.isFinite(
      values[j * nx + i]! +
        values[j * nx + i + 1]! +
        values[(j + 1) * nx + i]! +
        values[(j + 1) * nx + i + 1]!,
    );
  let inner: [number, number] | undefined;
  let widest = 0;
  // Points by edges with a cell on one side only, widest gap first.
  const outer: { gap: number; point: [number, number] }[] = [];
  for (let q = from; q + 1 < to; q++) {
    const [u, v] = [points[q * 2]!, points[q * 2 + 1]!];
    const horizontal = Number.isInteger(v) && !Number.isInteger(u);
    if (!horizontal && !(Number.isInteger(u) && !Number.isInteger(v))) continue;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    // The cells either side: below and above a horizontal edge, left and right of a vertical one.
    const before = horizontal ? valid(i, j - 1) : valid(i - 1, j);
    const after = valid(i, j);
    if (!before && !after) continue;
    const a = values[j * nx + i]!;
    const b = values[horizontal ? j * nx + i + 1 : (j + 1) * nx + i]!;
    // The band along the edge, between the thresholds' crossings, where the rings put them.
    const base = horizontal ? i : j;
    const place = (t: number) =>
      Math.fround(base + Math.min(1, Math.max(0, crossingAt(t, a, b)))) - base;
    const [start, end] = [place(low), place(high)];
    const at = horizontal ? u - i : v - j;
    if (at !== start && at !== end) continue;
    const gap = Math.abs(end - start);
    if (gap === 0) continue;
    const middle = (start + end) / 2;
    if (before && after) {
      if (gap > widest) {
        widest = gap;
        inner = horizontal ? [i + middle, j] : [i, j + middle];
        // A quarter of a cell is wide enough to see the point inside.
        if (gap >= 0.25) return inner;
      }
      continue;
    }
    // Into the cell there is, a hundredth of the gap.
    const into = (after ? 1 : -1) * gap * 0.01;
    outer.push({ gap, point: horizontal ? [i + middle, j + into] : [i + into, j + middle] });
  }
  if (inner) return inner;
  outer.sort((a, b) => b.gap - a.gap);
  contours.index ??= new BlockIndex(contours);
  for (const { point } of outer) if (contours.index.region(point[0], point[1]) === p) return point;
  return sideAnchor(contours, p);
}

/**
 * A point a hair inside a side of band region `p`'s boundary (left of a
 * ring around what is above the lower threshold, right of the upper
 * threshold's hole rings), longest sides first, where the pointer's lookup
 * finds the region; undefined where it finds it by none.
 */
function sideAnchor(contours: Contours, p: number): [number, number] | undefined {
  const k = contours.parts[p * 2]!;
  const r = contours.parts[p * 2 + 1]!;
  const set = contours.sets[k]!;
  const points = set.points;
  const side = k === 1 ? -1 : 1;
  const sides: number[] = [];
  for (let s = set.starts[r]!; s + 1 < set.starts[r + 1]!; s++) sides.push(s);
  const lengthOf = (s: number) =>
    Math.hypot(points[s * 2 + 2]! - points[s * 2]!, points[s * 2 + 3]! - points[s * 2 + 1]!);
  sides.sort((a, b) => lengthOf(b) - lengthOf(a));
  contours.index ??= new BlockIndex(contours);
  for (const s of sides) {
    const [au, av, bu, bv] = [
      points[s * 2]!,
      points[s * 2 + 1]!,
      points[s * 2 + 2]!,
      points[s * 2 + 3]!,
    ];
    const length = lengthOf(s) || 1;
    const u = (au + bu) / 2 - ((bv - av) / length) * NUDGE * side;
    const v = (av + bv) / 2 + ((bu - au) / length) * NUDGE * side;
    if (contours.index.region(u, v) === p) return [u, v];
  }
  return undefined;
}

/**
 * Rings and lines by the blocks of grid units their boxes cover, for the
 * pointer: the band region holding a point, or the nearest line.
 */
class BlockIndex {
  readonly #contours: Contours;
  readonly #columns: number;
  /** Per block, where its entries start in `#entries`; one more ends the last. */
  readonly #starts: Uint32Array;
  /** Per entry, the set and the ring or line in it. */
  readonly #entries: Int32Array;

  constructor(contours: Contours) {
    this.#contours = contours;
    const { grid, sets } = contours;
    const columns = Math.max(1, Math.ceil((grid.xs.length - 1) / BLOCK));
    const rows = Math.max(1, Math.ceil((grid.ys.length - 1) / BLOCK));
    this.#columns = columns;
    // Every ring of a band (its regions' holes too, not rings that cancel),
    // or every line, by block.
    const each = (visit: (set: number, ring: number, block: number) => void) => {
      sets.forEach((set, k) => {
        for (let r = 0; r < set.areas.length; r++) {
          if (contours.cancelled[k]![r]) continue;
          const [c0, c1] = [
            blockOf(set.boxes[r * 4]!, columns),
            blockOf(set.boxes[r * 4 + 2]!, columns),
          ];
          const [b0, b1] = [
            blockOf(set.boxes[r * 4 + 1]!, rows),
            blockOf(set.boxes[r * 4 + 3]!, rows),
          ];
          for (let b = b0; b <= b1; b++)
            for (let c = c0; c <= c1; c++) visit(k, r, b * columns + c);
        }
      });
    };
    const counts = new Uint32Array(columns * rows + 1);
    each((_k, _r, block) => counts[block + 1]!++);
    for (let b = 0; b < columns * rows; b++) counts[b + 1]! += counts[b]!;
    const entries = new Int32Array(counts[columns * rows]! * 2);
    const filled = counts.slice();
    each((k, r, block) => {
      const at = filled[block]!++;
      entries[at * 2] = k;
      entries[at * 2 + 1] = r;
    });
    this.#starts = counts;
    this.#entries = entries;
  }

  #block(u: number, v: number): number {
    const rows = (this.#starts.length - 1) / this.#columns;
    return blockOf(v, rows) * this.#columns + blockOf(u, this.#columns);
  }

  /**
   * The position of the band region holding (u, v): inside an odd number of
   * the band's rings, the region the smallest of its outer rings around the
   * point bounds; -1 outside the band.
   */
  region(u: number, v: number): number {
    const { sets } = this.#contours;
    const block = this.#block(u, v);
    let inside = 0;
    let best = -1;
    let smallest = Infinity;
    const { positions } = this.#contours;
    for (let e = this.#starts[block]!; e < this.#starts[block + 1]!; e++) {
      const k = this.#entries[e * 2]!;
      const r = this.#entries[e * 2 + 1]!;
      const set = sets[k]!;
      const box = set.boxes;
      if (u < box[r * 4]! || u > box[r * 4 + 2]! || v < box[r * 4 + 1]! || v > box[r * 4 + 3]!)
        continue;
      if (!contains(set, r, u, v)) continue;
      inside++;
      const area = Math.abs(set.areas[r]!);
      const position = positions[k]![r]!;
      if (position >= 0 && area < smallest) [best, smallest] = [position, area];
    }
    return inside % 2 === 1 ? best : -1;
  }

  /**
   * The line or ring nearest the pixel (px, py) within `reach` pixels,
   * among those in the blocks within `span` grid units of (u, v): its set
   * and ring, its distance, and the nearest point on it. Without `clip`,
   * measured to its middle; with it, to what the clip keeps of its stroke
   * `half` wide either side (of the edge itself, where `half` is 0).
   */
  nearestEdge(
    u: number,
    v: number,
    span: number,
    project: Project,
    px: number,
    py: number,
    reach: number,
    clip: Readonly<Rect> | undefined,
    half: number,
    inBand?: (x: number, y: number) => boolean,
    shown?: (set: number, ring: number) => boolean,
  ): { set: number; ring: number; distance: number; at: [number, number] } | undefined {
    const { sets } = this.#contours;
    const rows = (this.#starts.length - 1) / this.#columns;
    const reachable = Number.isFinite(span) ? span : 0;
    const [c0, c1] = [blockOf(u - reachable, this.#columns), blockOf(u + reachable, this.#columns)];
    const [b0, b1] = [blockOf(v - reachable, rows), blockOf(v + reachable, rows)];
    let best: { set: number; ring: number; distance: number; at: [number, number] } | undefined;
    // Rings by set and ring, which blocks they cross list again.
    const seen = new Set<number>();
    const a = new Float32Array(2);
    const b = new Float32Array(2);
    for (let row = b0; row <= b1; row++)
      for (let c = c0; c <= c1; c++) {
        const block = row * this.#columns + c;
        for (let e = this.#starts[block]!; e < this.#starts[block + 1]!; e++) {
          const k = this.#entries[e * 2]!;
          const r = this.#entries[e * 2 + 1]!;
          if (seen.has(k * 2 ** 32 + r)) continue;
          seen.add(k * 2 ** 32 + r);
          if (shown && !shown(k, r)) continue;
          const set = sets[k]!;
          for (let p = set.starts[r]!; p + 1 < set.starts[r + 1]!; p++) {
            project(set.points[p * 2]!, set.points[p * 2 + 1]!, a, 0);
            project(set.points[p * 2 + 2]!, set.points[p * 2 + 3]!, b, 0);
            const kept =
              clip && half === 0
                ? clipSegment(a[0]!, a[1]!, b[0]!, b[1]!, clip)
                : ([a[0]!, a[1]!, b[0]!, b[1]!] as const);
            if (!kept) continue;
            // A band's edge bounds what it paints only where the clip keeps
            // some of the band beside it: not a point, nor a side of the clip
            // with the band outside. An outline paints on both sides of it.
            if (clip && inBand && half === 0 && !bounding(kept, clip, inBand)) continue;
            const [qx, qy] = nearestOnSegment(kept[0], kept[1], kept[2], kept[3], px, py);
            const distance =
              clip && half > 0
                ? distanceToStroke(kept[0], kept[1], kept[2], kept[3], half, clip, px, py)
                : Math.hypot(qx - px, qy - py);
            if (distance <= reach && distance < (best?.distance ?? Infinity))
              best = { set: k, ring: r, distance, at: [qx, qy] };
          }
        }
      }
    return best;
  }

  /**
   * The band region ring `r` of set `k` bounds: its own, or around a hole,
   * the smallest region's ring around it (rings do not cross).
   */
  regionOf(k: number, r: number): number {
    const { sets, positions } = this.#contours;
    if (positions[k]![r]! >= 0) return positions[k]![r]!;
    const hole = sets[k]!;
    const u = hole.points[hole.starts[r]! * 2]!;
    const v = hole.points[hole.starts[r]! * 2 + 1]!;
    let best = -1;
    let smallest = Infinity;
    sets.forEach((set, j) => {
      const box = set.boxes;
      for (let o = 0; o < set.areas.length; o++) {
        const position = positions[j]![o]!;
        const area = Math.abs(set.areas[o]!);
        if (position < 0 || !(area < smallest)) continue;
        if (u < box[o * 4]! || u > box[o * 4 + 2]! || v < box[o * 4 + 1]! || v > box[o * 4 + 3]!)
          continue;
        if (contains(set, o, u, v)) [best, smallest] = [position, area];
      }
    });
    return best;
  }
}

/**
 * Whether a band edge's piece the clip keeps bounds band inside it: a
 * piece of some length, and along a side of the clip, the band just inside
 * it (`inBand` at its middle, `INSIDE` in).
 */
function bounding(
  [x0, y0, x1, y1]: readonly number[],
  clip: Readonly<Rect>,
  inBand: (x: number, y: number) => boolean,
): boolean {
  if (!(Math.hypot(x1! - x0!, y1! - y0!) > 1e-9)) return false;
  const [mx, my] = [(x0! + x1!) / 2, (y0! + y1!) / 2];
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const right = clip.x + clip.width;
  const bottom = clip.y + clip.height;
  if (near(x0!, clip.x) && near(x1!, clip.x)) return inBand(mx + INSIDE, my);
  if (near(x0!, right) && near(x1!, right)) return inBand(mx - INSIDE, my);
  if (near(y0!, clip.y) && near(y1!, clip.y)) return inBand(mx, my + INSIDE);
  if (near(y0!, bottom) && near(y1!, bottom)) return inBand(mx, my - INSIDE);
  return true;
}

/**
 * Whether ring `r` of a set (its `boxes`, of which `cancelled` cancels
 * some) is not cancelled and comes within a grid range (see `#view`).
 */
function inView(
  boxes: Float32Array,
  cancelled: Uint8Array,
  r: number,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
): boolean {
  return (
    !cancelled[r] &&
    boxes[r * 4 + 2]! >= u0 &&
    boxes[r * 4]! <= u1 &&
    boxes[r * 4 + 3]! >= v0 &&
    boxes[r * 4 + 1]! <= v1
  );
}

/** Whether geometry draws ring `r` of set `k` in a grid range (`view`). */
function ringShown(
  contours: Contours,
  [u0, u1, v0, v1]: readonly [number, number, number, number],
): (k: number, r: number) => boolean {
  return (k, r) => inView(contours.sets[k]!.boxes, contours.cancelled[k]!, r, u0, u1, v0, v1);
}

/** How far inside the clip a band is looked for where its edge or the pointer is on the clip's side: a thousandth of a pixel. */
const INSIDE = 1e-3;

/** The block of `size` blocks holding grid unit `u`, clamped to them. */
function blockOf(u: number, size: number): number {
  return Math.max(0, Math.min(size - 1, Math.floor(u / BLOCK)));
}

/** Whether ring `r` of `set` holds (u, v), by the even-odd rule along a ray to +u. */
function contains(set: Traced, r: number, u: number, v: number): boolean {
  const p = set.points;
  let inside = false;
  for (let k = set.starts[r]!, end = set.starts[r + 1]! - 1; k < end; k++) {
    const [au, av, bu, bv] = [p[k * 2]!, p[k * 2 + 1]!, p[k * 2 + 2]!, p[k * 2 + 3]!];
    if (av > v !== bv > v && u < au + ((v - av) / (bv - av)) * (bu - au)) inside = !inside;
  }
  return inside;
}

/** The point of segment a–b nearest p. */
function nearestOnSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number,
): [number, number] {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return [ax + t * dx, ay + t * dy];
}

/**
 * Contours of a field sampled on a grid: lines where it crosses
 * thresholds, or bands filled between them.
 *
 * ```ts
 * contour(field, { x: "x", y: "y", color: "density" })
 * contour(field, { x: "x", y: "y", color: "density", thresholds: [0.01, 0.05, 0.1], variant: "bands", colors: viridis })
 * ```
 */
export function contour<D extends TableData>(
  data: D,
  options: ContourOptions<SchemaIn<D>>,
): TableMark<Frozen<ContourSpec>, SchemaIn<D>> {
  const settle = (spec: ContourSpec) => {
    settleRamp(spec);
    if (typeof spec.thresholds === "object") spec.thresholds = [...spec.thresholds];
  };
  return tableMark(ContourMark, "contour", CONTOUR_NAMES, data, options, settle);
}

/** What its lookup reads of this module (see marks/lookups.ts). */
const PICKING = { ringShown, inside: INSIDE };
export type ContourPicking = typeof PICKING;
