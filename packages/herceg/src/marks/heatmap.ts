import { bisect } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import type { MarkData, RowView, SchemaIn } from "../data/row-view.ts";
import {
  type NumericField,
  type PositionField,
  type Schema,
  type Table,
  type TimeField,
  untold,
} from "../data/table.ts";
import { segmentDrawing } from "../draw/segments.ts";
import type { ChartFields, ShownField } from "../fields/chart.ts";
import type { DisplayTones } from "../fields/colors.ts";
import { CellIndex } from "../lod/cell-index.ts";
import type { Breaks } from "../lod/m4.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendPart } from "../model/legend.ts";
import type { Tally } from "../model/omissions.ts";
import { HEATMAP_NAMES } from "../options/names.ts";
import { made } from "../options/refuse.ts";
import {
  checkColorField,
  checkRampOptions,
  rampDomain,
  rampInk,
  rampScale,
  type SequentialScale,
} from "../scale/ramp.ts";
import type { PositionScale } from "../scale/scale.ts";
import { WEEKDAY_NAMES } from "../scale/time.ts";
import type { Geometry, RasterGeometry, SegmentGeometry } from "../scene/scene.ts";
import type {
  BorderUnit,
  CalendarBorders,
  CellReduce,
  Clip,
  ColorType,
  Frozen,
  HeatmapSpec,
  Weekday,
} from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { dashPattern } from "../style/dash.ts";
import { type PaintReader, surface, type Theme } from "../theme.ts";
import { markOf, settleRamp, sourceOf, specOf } from "./build.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import { after, fieldName, fieldWriter } from "./field-text.ts";
import {
  type Calendar,
  type CalendarLayout,
  type CalendarSide,
  calendarBorders,
  placeCalendar,
  UNIT_MONTHS,
} from "./heatmap-calendar.ts";
import {
  type AxisCells,
  bandOf,
  boundedCells,
  cellsAt,
  heldCells,
  LOG_PLACES,
  logsOf,
  onLogs,
  type Places,
  placeCells,
  stepCell,
} from "./heatmap-cells.ts";
import type { ImagePixels, PatchedImage } from "./heatmap-image-patch.ts";
import { heatmapFormError } from "./heatmap-input.ts";
import type { CellsState, FollowedCells, HeatmapKit } from "./heatmap-patch.ts";
import {
  cellBox,
  cellRaster,
  cellShapes,
  type ImageSource,
  paint,
  rasterAxes,
  sameInputs,
  sourceIn,
} from "./heatmap-raster.ts";
import { heatmapUpdates, heatmapWork } from "./heatmap-updates.ts";
import {
  ANY_KIND,
  type AxisFormat,
  type BandContext,
  type BandList,
  type Bands,
  bandIndices,
  type CellRows,
  checkOption,
  type Frame,
  fieldBands,
  type Hit,
  isPixels,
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
import { rampLegend, scaleRamp } from "./ramp-legend.ts";
import { extentAt, type MarkRows, numbersAt, positiveExtentAt, rowCount } from "./rows.ts";
import { RowsMark } from "./rows-mark.ts";
import { type BandPlaces, type Logs, placeAt, rowOf, type Series } from "./series.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";
import { unionExtent } from "./trace.ts";

interface HeatmapCommon<S extends Schema> extends SelectionLooks {
  /** Number or time field: each cell's value, mapped to color. */
  color: NumericField<S>;
  /** Heatmaps take no channels: a cell reduces several rows, which conditions and lists do not read. */
  encode?: never;
  /**
   * Color ramp from low to high values, such as an imported scheme
   * (`viridis`, `rdbu`, ...). Defaults to the theme's sequential ramp, or its
   * diverging one with a midpoint.
   */
  colors?: readonly string[];
  /** The values at the ends of the ramp; the values' extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging ramps. */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors cells above zero only and by
   * default spans theirs.
   */
  colorType?: ColorType;
  /**
   * How rows sharing a cell combine into its value: "last" (the default),
   * the last of them with a value, or their "mean", "sum", "min", or
   * "max". Cells keep their values at every zoom.
   */
  reduce?: CellReduce;
  /**
   * How a pixel showing several cells colors them, for grids with more
   * columns or rows than the plot has device pixels: by the "mean" (the
   * default), "max", or "min" of the cells' values.
   */
  sampling?: { reduce?: "mean" | "max" | "min" };
  /**
   * Pixels between neighboring cells, and half of it around the grid: 0 by
   * default. Drawn where cells are large and few enough; zooming in brings
   * it back. The pointer still reads whole cells.
   */
  gap?: number;
  label?: string;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** With the chart's `facet`, draw all cells in every panel instead of splitting them. */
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
  /** Fields of the row tooltips show besides the mark's values, such as counts that are not plotted. */
  tooltip?: MarkTooltip<S>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
}

/**
 * Where cells sit along x: at the values of `x`, halfway to their
 * neighbors, a step wide, or in bands; or between the edges `x1` and `x2`.
 */
type XPlacement<S extends Schema> =
  | {
      /**
       * Column field. Number and time fields place cells along a number or
       * time axis, which zooms and pans; category fields give one column per
       * category.
       */
      x: PositionField<S>;
      /**
       * Each cell's width along a number or time x (milliseconds for
       * times), centered on its value but never past halfway to a closer
       * neighbor; values further apart leave gaps. Without it, cells reach
       * halfway to the values beside them. Not on a log axis, where one
       * width of the field is many: give `x1` and `x2` there.
       */
      xStep?: number;
      xBanded?: false;
      x1?: never;
      x2?: never;
    }
  | {
      x: PositionField<S>;
      /**
       * One column per distinct value of a number or time x, in ascending
       * order, as categories have, instead of cells along a number or time axis.
       */
      xBanded: true;
      xStep?: never;
      x1?: never;
      x2?: never;
    }
  | {
      /**
       * Number or time field: each row's cell's left edge, as the bins of a
       * `bin` transform with `end` give them. Rows of one left edge must
       * have one right edge, and cells must not overlap.
       */
      x1: NumericField<S>;
      /** Each row's cell's right edge, above its left. */
      x2: NumericField<S>;
      x?: never;
      xStep?: never;
      xBanded?: never;
    };

/** Where cells sit along y, as `XPlacement`. Categories run top to bottom, numbers and times bottom to top. */
type YPlacement<S extends Schema> =
  | {
      /** Row field, like `x`. */
      y: PositionField<S>;
      /** Each cell's height along a number or time y, as `xStep`. */
      yStep?: number;
      yBanded?: false;
      y1?: never;
      y2?: never;
    }
  | {
      y: PositionField<S>;
      /** One row per distinct value of a number or time y, rising, instead of cells along a y axis. */
      yBanded: true;
      yStep?: never;
      y1?: never;
      y2?: never;
    }
  | {
      /** Each row's cell's bottom edge, as `x1`. */
      y1: NumericField<S>;
      /** Each row's cell's top edge. */
      y2: NumericField<S>;
      y?: never;
      yStep?: never;
      yBanded?: never;
    };

/** Cells at an x and a y, or between edges along either. */
type GridOptions<S extends Schema> = {
  date?: never;
  calendar?: never;
  weekStart?: never;
  orient?: never;
  borders?: never;
} & XPlacement<S> &
  YPlacement<S>;

/** The days of a time field, laid out as a calendar in the chart's time zone. */
interface CalendarOptions<S extends Schema> {
  /** The time field whose days are laid out; rows sharing a day share its cell. */
  date: TimeField<S>;
  /**
   * "weeks" (the default): a column per week along a time x axis, which
   * zooms, and a row per day of the week. "months": a row per month, each
   * month from the first day's to the last's, and a column per day of the
   * month, 1 to 31. `orient` turns either.
   */
  calendar?: CalendarLayout;
  /** The day weeks start on, first across them (at the top): "mon" by default. */
  weekStart?: Weekday;
  /**
   * The axis the calendar runs along: weeks along "x" by default, and
   * months down "y". Weeks along "y" are a row each, the first at the top,
   * weekdays across; months along "x" a column each, days down.
   */
  orient?: "x" | "y";
  /**
   * Lines between neighboring days of different months, quarters, or
   * years, over the cells: the unit, or it as `every` with how they look.
   * By default in the color the chart is drawn on, and 2 pixels wider than
   * the gap between cells, or 1 between cells smaller than 6 pixels.
   */
  borders?: BorderUnit | CalendarBorders;
  x?: never;
  y?: never;
  x1?: never;
  x2?: never;
  y1?: never;
  y2?: never;
  xStep?: never;
  yStep?: never;
  xBanded?: never;
  yBanded?: never;
}

export type HeatmapOptions<S extends Schema> = HeatmapCommon<S> &
  (GridOptions<S> | CalendarOptions<S>);

/** Options of one form alone: a date laid out as a calendar, or cells placed along x and y. */
const CALENDAR_ONLY = ["calendar", "weekStart", "orient", "borders"] as const;
const GRID_ONLY = [
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "xStep",
  "yStep",
  "xBanded",
  "yBanded",
] as const;

/** Refuses a value given that is none of `choices`, listed as the message lists them. */
function choice(option: string, value: unknown, choices: string): void {
  const ok = typeof value === "string" && choices.includes(JSON.stringify(value));
  checkOption(ok || value === undefined, "heatmap", option, choices, value);
}

/** Refuses a value that is not a number of pixels. */
function pixels(option: string, value: unknown): void {
  checkOption(isPixels(value), "heatmap", option, "a number of at least 0", value);
}

/** What each raster buffer holds, keyed by the buffer, whichever mark painted it. */
interface Painted {
  inputs: readonly unknown[];
  /** What its pixels are of besides the cells and where the axes put them. */
  look: readonly unknown[];
  /** What draws it, copied for each frame. */
  raster: RasterGeometry;
  source: ImageSource;
  /** Where its cells are along each axis, for cells kept between versions. */
  where: ImagePixels | undefined;
  /** The version of the cells it was painted from (`CellsState`), NaN for cells not kept. */
  version: number;
}

/**
 * A grid of cells colored by a value. Along a number or time axis, each
 * distinct value of the field is a cell reaching halfway to its neighbors
 * (or `xStep` / `yStep` wide), so the axis zooms and pans as other marks'
 * do; along a band axis (a category field, or `xBanded` / `yBanded`), each
 * band is one. The cells are painted into one image of at most the plot's
 * device pixels, and found under the pointer through an index of the rows
 * by cell. On a log axis, cells reach halfway as the axis places values.
 */
export class HeatmapMark extends RowsMark<HeatmapSpec> implements Mark<Frozen<HeatmapSpec>> {
  readonly tooltip = "cell";
  readonly legendScales = ["ramp"] as const;
  readonly readsLog = ["x", "y"] as const;
  readonly bandPadding = 0;
  /** Automatic y domains end at the cells' edges rather than at round values. */
  readonly tight = true;
  /** Whether each axis is banded: a category field, or one asked to be. */
  readonly #banded: { readonly x: boolean; readonly y: boolean };
  /**
   * Cell lookups for tooltips and the keyboard, keyed by the rows they index
   * (a facet panel's), or for whole columns by the x cell array.
   */
  readonly #cells = new WeakMap<object, { index: CellIndex; version: number }>();
  /** Each index of rows' cells, with the rows sharing a cell combined (see `combine`). */
  readonly #resolved = new WeakMap<CellIndex, CombinedCells>();
  /**
   * The same, by the rows (or a whole table's x positions) of series read
   * for tooltips, which hold the combined values already.
   */
  readonly #read = new WeakMap<object, CombinedCells>();
  /**
   * The buffer of combined values the panels of one facet split share, by
   * each panel's rows: panels' rows are apart, so one buffer of the table's
   * length holds every panel's cells rather than one each.
   */
  readonly #splits = new WeakMap<Uint32Array, { buffer: Float64Array | undefined }>();
  #extent: { rows: MarkRows; extent: readonly [number, number] | null } | undefined;
  /**
   * The cells along each axis of numbers or times, for each of the few
   * places (`Places`: charts sharing the mark) they were last placed for.
   */
  readonly #axes: { x: PlacedCells[]; y: PlacedCells[] } = { x: [], y: [] };
  /** The x cells each series was drawn on, for summaries, which have no scale to say which. */
  readonly #drawnOn = new WeakMap<Series, AxisCells>();
  /** Every x policy a series draws under: repeated panels share a ramp over all their eligible cells. */
  readonly #extentAxes = new WeakMap<Series, Set<AxisCells>>();
  /** The breaks of its chart's time x (`BandContext.breaks`), which cells along it leave out. */
  #breaks: Breaks | undefined;
  /** The first and last cell along each axis that a facet panel's rows hold, by the rows. */
  readonly #held = {
    x: new WeakMap<Uint32Array, Held>(),
    y: new WeakMap<Uint32Array, Held>(),
  };
  /** Each x cell's lowest and highest y cell, by the rows they are of (or the whole x cell array). */
  readonly #columns = new WeakMap<object, Columns>();
  /**
   * The extent of sums facet panels share, over every panel's (see
   * `splitPanels`), by the series facets split and their panels' rows.
   */
  readonly #shared = new WeakMap<
    object,
    { revision: string; extent: readonly [number, number] | null }
  >();
  /**
   * A calendar's layout, the axis it runs along, and the first day of its
   * weeks where it gives one (the chart's otherwise), for heatmaps of a date.
   */
  readonly #layout:
    | { calendar: CalendarLayout; along: "x" | "y"; weekStart: Weekday | undefined }
    | undefined;
  /**
   * Where the calendar places rows, for each of the few zones, locales,
   * and first days of the week (charts sharing the mark) it was last
   * placed in.
   */
  readonly #calendars: PlacedCalendar[] = [];
  /** Each placement, by the days (or months' bands) it gave series along the calendar. */
  readonly #byRows = new WeakMap<NumericArray, Calendar>();
  /** A calendar's band indices, by the chart's band keys they were remapped to. */
  readonly #remapped = new WeakMap<readonly string[], { own: Int32Array; indices: Int32Array }>();
  /** The keys of the bands each band axis' indices index, which name cells (panels' series share the indices). */
  readonly bandKeys = new WeakMap<object, readonly string[]>();
  /** What the selection drawn with each series (and its copies read for tooltips) holds of its cells. */
  readonly #selected = new WeakMap<Series, HeldCells>();
  /** Each index's cells with values, as selections are counted in them. */
  readonly #runs = new WeakMap<CellIndex, CellRuns>();
  /**
   * The cells of a whole table's series (see `#current`), kept between
   * versions once what follows changes has loaded.
   */
  #followed: FollowedCells | undefined;
  /** The table's version the cells were last read at, which a later one tells a change from. */
  #seen: number | undefined;
  /** The selection last drawn: a selection of other bytes is a change. */
  #drawnSelection: Uint8Array | undefined;

  constructor(input: HeatmapSpec, table: Table<Schema>, view?: RowView) {
    super(input, table, view);
    const spec = this.spec;
    const form = heatmapFormError(spec);
    if (form) throw new TypeError(form);
    if (spec.date === undefined) {
      for (const axis of ["x", "y"] as const) {
        const low = spec[`${axis}1`];
        if (low === undefined) {
          requireField(table, spec[axis]!, ANY_KIND, `heatmap ${axis}`);
          continue;
        }
        const high = spec[`${axis}2`]!;
        requireField(table, low, NUMERIC, `heatmap ${axis}1`);
        requireField(table, high, NUMERIC, `heatmap ${axis}2`);
        if (table.kind(low) !== table.kind(high))
          throw new TypeError(
            `heatmap ${axis}2: field "${high}" holds ${table.kind(high)} values and ${axis}1's "${low}" ${table.kind(low)} values; give edges of one kind`,
          );
      }
    } else {
      requireField(table, spec.date, ["time"], "heatmap date");
      const { calendar = "weeks", weekStart, orient, borders } = spec;
      choice("calendar", calendar, '"weeks" or "months"');
      choice("weekStart", weekStart, WEEKDAY_NAMES);
      choice("orient", orient, '"x" or "y"');
      const units = '"month", "quarter", or "year"';
      if (borders && typeof borders === "object") {
        choice("borders.every", borders.every ?? null, units);
        const { strokeWidth = 0, opacity = 1 } = borders;
        pixels("borders.strokeWidth", strokeWidth);
        const share = isPixels(opacity) && opacity <= 1;
        checkOption(share, "heatmap", "borders.opacity", "a number from 0 to 1", opacity);
      } else choice("borders", borders, units);
      const along = orient ?? (calendar === "weeks" ? "x" : "y");
      this.#layout = { calendar, along, weekStart };
    }
    requireField(table, spec.color, NUMERIC, "heatmap color");
    checkRampOptions(spec);
    checkColorField(spec.colorType, table.kind(spec.color as never), spec.color, "heatmap");
    choice("reduce", spec.reduce, '"last", "mean", "sum", "min", or "max"');
    choice("sampling.reduce", spec.sampling?.reduce, '"mean", "max", or "min"');
    const { gap = 0 } = spec;
    pixels("gap", gap);
    const banded = (axis: "x" | "y") => {
      // Calendars band weekdays, and in months both months and days.
      if (this.#layout) return axis !== this.#layout.along || this.#layout.calendar === "months";
      if (spec[`${axis}1`] !== undefined) return false;
      const field = spec[axis]!;
      const option = axis === "x" ? spec.xBanded : spec.yBanded;
      const step = axis === "x" ? spec.xStep : spec.yStep;
      if (option !== undefined && typeof option !== "boolean")
        throw new TypeError(
          `heatmap ${axis}Banded: expected true or false; received ${JSON.stringify(option)}`,
        );
      const category = table.kind(field) === "category";
      if (step !== undefined) {
        if (!(step > 0 && Number.isFinite(step)))
          throw new RangeError(`heatmap ${axis}Step: expected a positive number; received ${step}`);
        if (category || option)
          throw new TypeError(
            `heatmap ${axis}Step: sizes cells along a number or time ${axis} axis; ` +
              (category
                ? `"${field}" holds categories, so drop ${axis}Step`
                : `drop it or ${axis}Banded`),
          );
      }
      return category || option === true;
    };
    this.#banded = { x: banded("x"), y: banded("y") };
  }

  /** The field placing cells along an axis: `x` or `y` (or the cells' left or bottom edges), or a calendar's date. */
  #field(axis: "x" | "y"): string {
    return this.spec.date ?? this.spec[axis] ?? this.spec[`${axis}1`]!;
  }

  /** Weeks run down y, as a calendar's months do. */
  get descends(): "y" | undefined {
    return this.#layout?.along === "y" && !this.#banded.y ? "y" : undefined;
  }

  /** The side of the calendar on an axis. */
  #side(axis: "x" | "y"): CalendarSide {
    return axis === this.#layout!.along ? "along" : "across";
  }

  /** Band axes for categories, banded fields, and calendar days; number and time axes otherwise. */
  channelKind(axis: "x" | "y") {
    return this.#banded[axis] ? "category" : this.table.kind(this.#field(axis));
  }

  bands(axis: "x" | "y", context: BandContext): BandList | undefined {
    if (!this.#banded[axis]) return undefined;
    if (this.#layout) return this.#placedCalendar(context).bands[this.#side(axis)];
    return fieldBands(this.rows(), this.#field(axis), context);
  }

  /**
   * Where the calendar places the mark's rows, in the chart's zone and
   * locale, its weeks from its own `weekStart` or the chart's.
   */
  #placedCalendar(context: Pick<BandContext, "zone" | "locale" | "weekStart">): Calendar {
    const rows = this.rows();
    const { revision } = rows;
    const { zone, locale } = context;
    const { calendar, weekStart: own } = this.#layout!;
    const weekStart = own ?? context.weekStart;
    const found = this.#calendars.find(
      (c) => c.zone === zone && c.locale === locale && c.weekStart === weekStart,
    );
    if (found?.revision === revision) return found.placed;
    const dates = numbersAt(rows, this.spec.date!);
    const placed = placeCalendar(dates, calendar, weekStart, zone, locale);
    if (found) [found.revision, found.placed] = [revision, placed];
    else {
      this.#calendars.unshift({ revision, zone, locale, weekStart, placed });
      this.#calendars.length = Math.min(this.#calendars.length, 4);
    }
    return placed;
  }

  /** A calendar's band indices along `axis`, by the chart's bands there, whose order may differ. */
  #calendarBands(axis: "x" | "y", keys: readonly string[], context: BandContext): Int32Array {
    const placed = this.#placedCalendar(context);
    const side = this.#side(axis);
    const own = placed.rows[side]!;
    const ownKeys = placed.bands[side]!.keys;
    if (keys.length === ownKeys.length && keys.every((key, i) => key === ownKeys[i])) return own;
    const cached = this.#remapped.get(keys);
    if (cached?.own === own) return cached.indices;
    const position = new Map(keys.map((key, i) => [key, i] as const));
    const to = Int32Array.from(ownKeys, (key) => position.get(key) ?? -1);
    const indices = own.map((band) => (band < 0 ? -1 : to[band]!));
    this.#remapped.set(keys, { own, indices });
    return indices;
  }

  series(
    key: MarkKey,
    _palette: Palette,
    _hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
  ): Series[] {
    const { spec } = this;
    const rows = this.rows();
    const { table } = rows;
    const values = table.numbers(spec.color as never);
    const timed = !this.#banded.x && !this.#layout && table.kind(this.#field("x")) === "time";
    this.#breaks = timed ? context.breaks : undefined;
    // Band axes place rows by band index; others by their values.
    const position = (axis: "x" | "y") => {
      const keys = bands[axis]?.keys ?? [];
      // A calendar's weeks place each row at the start of its day.
      if (!this.#banded[axis])
        return this.#layout
          ? this.#placedCalendar(context).days!
          : table.numbers(this.#field(axis) as never);
      if (this.#layout) return this.#calendarBands(axis, keys, context);
      return bandIndices(this.rows(), this.#field(axis), axis, keys, context);
    };
    // Its chart's displays, which name it and the ramp and write the cells' values.
    const fields = context.features?.fields;
    const shown = fields?.of(table, spec.color);
    const whole: Series = {
      key: seriesKey(key, "cells"),
      label: spec.label ?? shown?.label ?? spec.color,
      // As tooltips and hover dots show it.
      color: rampInk(spec, context.theme, context.paint),
      x: position("x"),
      y: position("y"),
      y0: undefined,
      values,
      range: false,
      rows: rows.positions,
      length: rowCount(rows),
      sorted: false,
      fields,
      about: shown?.description,
    };
    for (const axis of ["x", "y"] as const)
      if (this.#banded[axis]) this.bandKeys.set(whole[axis], bands[axis]?.keys ?? []);
    whole.onLog = logsOf(context, spec.panel);
    if (this.#layout) this.#byRows.set(whole[this.#layout.along], this.#placedCalendar(context));
    return [whole];
  }

  /**
   * The cells along a number or time axis, for the table's version and,
   * along x, the time axis' breaks, or the log axes `s` is drawn on, which
   * leave cells out and move them. A whole table's cells on even axes
   * follow its changes (see `patchAxis`): kept while none touches the
   * field, else patched.
   */
  #axisCells(axis: "x" | "y", breaks: Breaks | undefined, s: Series | undefined): AxisCells {
    const { spec } = this;
    const logs = s?.onLog ?? "";
    const log = logs.includes(axis);
    if (this.#layout) {
      if (log) throw new Error(`heatmap date: weeks run along a time axis; drop its type "log"`);
      if (breaks)
        throw new Error("heatmap date: calendars cannot leave out time breaks; drop x.breaks");
      // The weeks `s`'s days were placed in, in its chart's zone (see `series`).
      const placed = (s && this.#byRows.get(s[axis])) ?? this.#calendars[0]?.placed;
      const fallback = { zone: "local", locale: undefined, weekStart: "mon" } as const;
      return (placed ?? this.#placedCalendar(fallback)).weeks!;
    }
    const rows = this.rows();
    const { table, revision } = rows;
    const placed = this.#axes[axis];
    const uneven = log ? LOG_PLACES : breaks;
    // Rows either axis leaves out make no cells on this one.
    const found = placed.find((entry) => entry.uneven === uneven && entry.logs === logs);
    if (found?.revision === revision) return found.cells;
    const field = this.#field(axis);
    const step = axis === "x" ? spec.xStep : spec.yStep;
    const time = table.kind(field) === "time";
    const name = `heatmap ${axis}`;
    const end = spec[`${axis}2`];
    if (log && step !== undefined)
      throw new Error(
        `heatmap ${axis}Step: has no one width on a log ${axis} axis; drop it, or give ${axis}1 and ${axis}2`,
      );
    if (end !== undefined && breaks)
      throw new Error(
        `heatmap ${axis}1: cells between edges cannot leave out time breaks yet; drop ${axis}.breaks`,
      );
    // Cells along a whole table's column follow its changes, once what
    // follows them has loaded: placed again (found) is a change, which loads it.
    const follows = !rows.positions && end === undefined && !breaks && !logs;
    const updates = follows ? heatmapUpdates(!!found) : undefined;
    const change = updates && found && updates.changesSince(table, found.version);
    let cells: AxisCells | undefined;
    let counts: Uint32Array | undefined;
    if (updates && found && change) {
      if (!updates.touches(change, [field])) [cells, counts] = [found.cells, found.counts];
      else {
        counts = found.counts ?? updates.countCells(found.cells);
        const column = numbersAt(rows, field);
        const patched = updates.patchAxis(
          KIT,
          found.cells,
          counts,
          column,
          change,
          field,
          step,
          time,
          name,
        );
        [cells, counts] = patched ? [patched.cells, patched.counts] : [undefined, undefined];
      }
    }
    if (!cells) {
      heatmapWork.axesPlaced++;
      const column = onLogs(numbersAt(rows, field), logs, (of) =>
        table.numbers(this.#field(of) as never),
      );
      cells =
        end === undefined
          ? placeCells(column, step, time, uneven, name)
          : boundedCells(column, numbersAt(rows, end), name, uneven);
    }
    const version = updates ? updates.versionOf(KIT, table) : Number.NaN;
    if (found)
      [found.revision, found.cells, found.version, found.counts] = [
        revision,
        cells,
        version,
        counts,
      ];
    else {
      placed.unshift({ revision, uneven, logs, cells, version, counts });
      placed.length = Math.min(placed.length, 4);
    }
    return cells;
  }

  /**
   * The cells along an axis drawn by `scale` (without one, the x cells `s`
   * was drawn on, as summaries read them, or before it is drawn, those its
   * chart's breaks leave).
   */
  #cellsFor(s: Series, axis: "x" | "y", scale: PositionScale | undefined): AxisCells {
    if (scale || axis === "y") {
      const cells = this.#axisCells(axis, scale?.breaks, s);
      if (axis === "x") this.#drawnOn.set(s, cells);
      return cells;
    }
    return this.#drawnOn.get(s) ?? this.#axisCells(axis, this.#breaks, s);
  }

  /** Row ordinals and placement shared by painting, indexing, and interaction. */
  resolve(s: Series, axis: "x" | "y", scale?: PositionScale): ResolvedAxis {
    if (this.#banded[axis]) {
      const places = s.places?.[axis];
      return {
        cells: undefined,
        ordinals: s[axis],
        places,
        count: lastBand(places, scale?.categories?.length ?? 0),
      };
    }
    const cells = this.#cellsFor(s, axis, scale);
    return { cells, ordinals: cells.cells, places: undefined, count: cells.length };
  }

  xExtent(series: readonly Series[], _log: boolean, breaks?: Breaks) {
    if (this.#banded.x) return undefined;
    const cells = this.#axisCells("x", breaks, series[0]);
    // Extents and legends precede painting: remember this mark's effective
    // panel policy now, rather than falling back to the chart's time breaks.
    for (const s of series) {
      this.#drawnOn.set(s, cells);
      const axes = this.#extentAxes.get(s) ?? new Set<AxisCells>();
      axes.add(cells);
      this.#extentAxes.set(s, axes);
    }
    return unionExtent(series.map((s) => this.#heldExtent(cells, "x", s)));
  }

  /** The edges of the cells the rows of `s` hold along `axis`. */
  #heldExtent(cells: AxisCells, axis: "x" | "y", s: Series): [number, number] | undefined {
    let held: [number, number] | undefined;
    if (!s.rows) held = heldCells(cells, undefined);
    else {
      const cached = this.#held[axis].get(s.rows);
      if (cached?.cells === cells) held = cached.held;
      else {
        held = heldCells(cells, s.rows);
        this.#held[axis].set(s.rows, { cells, held });
      }
    }
    return held && cells.extent(held[0], held[1]);
  }

  /**
   * The edges of the y cells in the columns that the x range [x0, x1]
   * overlaps (every column on a band x axis), as y extents of other marks
   * follow what x shows.
   */
  yExtent(series: readonly Series[], x0: number, x1: number, _log: boolean, breaks?: Breaks) {
    if (this.#banded.y) return undefined;
    const ys = this.#axisCells("y", undefined, series[0]);
    if (this.#banded.x) return unionExtent(series.map((s) => this.#heldExtent(ys, "y", s)));
    const xs = this.#axisCells("x", breaks, series[0]);
    const [first, last] = xs.overlapping(Math.min(x0, x1), Math.max(x0, x1));
    let [low, high] = [ys.length, -1];
    for (const s of series) {
      const columns = this.#columnsOf(s, xs, ys);
      for (let c = first; c <= last; c++) {
        low = Math.min(low, columns.low[c]!);
        high = Math.max(high, columns.high[c]!);
      }
    }
    return low <= high ? ys.extent(low, high) : undefined;
  }

  /** Each x cell's lowest and highest y cell among the rows of `s`, built once per rows. */
  #columnsOf(s: Series, xs: AxisCells, ys: AxisCells): Columns {
    const key = s.rows ?? xs.cells;
    const cached = this.#columns.get(key);
    if (cached?.xs === xs && cached.ys === ys) return cached;
    const low = new Int32Array(xs.length).fill(ys.length);
    const high = new Int32Array(xs.length).fill(-1);
    const [xc, yc, rows] = [xs.cells, ys.cells, s.rows];
    for (let k = 0; k < s.length; k++) {
      const row = rows ? rows[k]! : k;
      const c = xc[row]!;
      const r = yc[row]!;
      if (c < 0 || r < 0) continue;
      if (r < low[c]!) low[c] = r;
      if (r > high[c]!) high[c] = r;
    }
    const columns = { xs, ys, low, high };
    this.#columns.set(key, columns);
    return columns;
  }

  stepCell(
    series: Series,
    position: number,
    columns: number,
    rows: number,
    frame: { x: PositionScale; y: PositionScale },
    page = false,
  ): number | undefined {
    // The index holds chart bands, or cells; a panel's own categories are
    // read at their places, as the panel draws them.
    const cells = this.cellsOf(
      series,
      this.resolve(series, "x", frame.x),
      this.resolve(series, "y", frame.y),
    );
    // Cells a log ramp leaves without paint are no stops.
    const stops =
      this.spec.colorType === "log" ? (k: number) => this.drawsCell(cells, k) : undefined;
    const places = {
      x: this.#banded.x ? series.places?.x : undefined,
      y: this.#banded.y ? series.places?.y : undefined,
    };
    return stepCell(cells.index, position, columns, rows, frame, places, stops, { page });
  }

  /**
   * How many cells are drawn in how many columns and rows, and the lowest
   * and highest, over the series' parts in every panel (on a log ramp,
   * cells above zero). Parts hold the chart's band indices, so cells on
   * band axes are named by the chart's categories, and others by their
   * values.
   */
  summarize(parts: readonly Series[], name: string, { format, bands }: SummaryContext): string {
    const count = (axis: "x" | "y") =>
      this.#banded[axis]
        ? (bands[axis]?.keys.length ?? 0)
        : parts[0]
          ? this.#cellsFor(parts[0], axis, undefined).length
          : 0;
    const label = (axis: "x" | "y", s: Series, row: number) => {
      if (this.spec[`${axis}2`] !== undefined) return this.#named(s, axis, row, format);
      const at = s[axis][row]!;
      return this.#banded[axis] ? (bands[axis]?.texts[at] ?? "") : format[axis](at);
    };
    const [columns, rows] = [count("x"), count("y")];
    const resolved = parts.map((s) =>
      this.cellsOf(s, this.resolve(s, "x"), this.resolve(s, "y"), columns, rows),
    );
    const usedColumns = new Uint8Array(columns);
    const usedRows = new Uint8Array(rows);
    let [cells, columnCount, rowCount] = [0, 0, 0];
    // The lowest and highest cells: their part and row, and their values.
    let low: [Series, number, number] | undefined;
    let high: [Series, number, number] | undefined;
    let [lowest, highest] = [Infinity, -Infinity];
    // Whether others are as low, or as high.
    let [lowTied, highTied] = [false, false];
    const least = this.spec.colorType === "log" ? 0 : -Infinity;
    parts.forEach((s, i) => {
      const { index, values } = resolved[i]!;
      index.forEachCell((c, r, k) => {
        if (!(values[rowOf(s, k)]! > least)) return;
        cells++;
        if (!usedColumns[c]) [usedColumns[c], columnCount] = [1, columnCount + 1];
        if (!usedRows[r]) [usedRows[r], rowCount] = [1, rowCount + 1];
        const row = rowOf(s, k);
        const value = values[row]!;
        if (value < lowest) [low, lowest, lowTied] = [[s, row, value], value, false];
        else if (value === lowest) lowTied = true;
        if (value > highest) [high, highest, highTied] = [[s, row, value], value, false];
        else if (value === highest) highTied = true;
      });
    });
    if (!low || !high) return `${name}: no values`;
    const write = this.#write(format.value, parts[0]?.fields);
    // Of sums alike (or that doubles round alike), none is named.
    const at = ([s, row, value]: [Series, number, number], tied: boolean) =>
      tied && this.spec.reduce === "sum"
        ? write(value)
        : `${write(value)} at ${label("x", s, row)}, ${label("y", s, row)}`;
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    return (
      `${name}: ${plural(cells, "cell")} in ${plural(columnCount, "column")} and ` +
      `${plural(rowCount, "row")}, lowest ${at(low, lowTied)}, highest ${at(high, highTied)}`
    );
  }

  /**
   * What the cells of `parts` leave out (model/omissions.ts): rows with no
   * cell, by what they lack; with `reduce: "last"`, rows a later one in
   * their cell replaced; and with `"sum"`, the rows of cells whose sum
   * overflows, which have no value.
   */
  omissions(parts: readonly Series[], frame: Frame, tally: Tally): void {
    const reduce = this.spec.reduce ?? "last";
    for (const s of parts) {
      const across = this.resolve(s, "x", frame.x);
      const down = this.resolve(s, "y", frame.y);
      const index = this.#indexOf(s, across, down);
      if (reduce === "last") tally.add("replaced", "row", index.repeats);
      if (reduce === "sum" && index.repeats > 0) {
        const { values } = this.cellsOf(s, across, down);
        let overflow = 0;
        index.forEachRun((_c, _r, from, to) => {
          if (!Number.isFinite(values[index.rowOf(index.positionAt(to - 1))]!))
            overflow += to - from;
        });
        tally.add("overflow", "row", overflow, this.spec.color);
      }
      // A log ramp leaves out cells whose value is zero or less: the row
      // shown, rows replaced by it counted as replaced; or the rows combined.
      // A sum that overflowed below is counted as overflow above.
      if (this.spec.colorType === "log") {
        const { values } = this.cellsOf(s, across, down);
        let nonPositive = 0;
        index.forEachRun((_c, _r, from, to) => {
          const value = values[index.rowOf(index.positionAt(to - 1))]!;
          if (value <= 0 && value > Number.NEGATIVE_INFINITY)
            nonPositive += reduce === "last" ? 1 : to - from;
        });
        tally.add("non-positive-log", "row", nonPositive, this.spec.color);
      }
      if (index.length === s.length) continue;
      const { values, rows, length } = s;
      const [columns, lines] = [across.ordinals, down.ordinals];
      // Raw places and required values are tested before scale eligibility:
      // an ordinal may be masked by a break even when its color is missing.
      const unavailable = (axis: "x" | "y", row: number) => {
        const at = s[axis][row]!;
        if (this.#banded[axis]) return !(at >= 0);
        const upper = this.spec[`${axis}2`];
        const high = upper === undefined ? undefined : this.table.numbers(upper as never)[row]!;
        return (
          !Number.isFinite(at) || (high !== undefined && !(Number.isFinite(high) && high > at))
        );
      };
      let noColor = 0;
      for (let k = 0; k < length; k++) {
        const row = rows === undefined ? k : rows[k]!;
        const absent = unavailable("x", row) ? "x" : unavailable("y", row) ? "y" : undefined;
        if (absent)
          tally.add(
            this.#banded[absent] ? "missing-category" : "missing-value",
            "row",
            1,
            this.#field(absent),
          );
        else if (!Number.isFinite(values[row]!)) noColor++;
        else if (!(columns[row]! >= 0 && lines[row]! >= 0)) {
          // Rows without a place on either axis have a cell on neither.
          if (frame.x.breaks?.hides(s.x[row]!)) tally.add("time-break", "row", 1);
          else {
            const axis = s.onLog?.includes("x") && s.x[row]! <= 0 ? "x" : "y";
            tally.add("non-positive-log", "row", 1, this.#field(axis));
          }
        }
      }
      tally.add("missing-value", "row", noColor, this.spec.color);
    }
  }

  /** Cells are colored by value, so the legend shows the ramp instead of series. */
  legendEntry(): false {
    return false;
  }

  /** The legend of the scale coloring cells. */
  legends(
    series: readonly Series[],
    theme: Theme,
    _format: unknown,
    paint: PaintReader,
  ): LegendPart[] {
    const scale = series[0] && this.#colorScale(theme, paint, series[0]);
    if (!scale) return [];
    // Display colors show as a key of them.
    if ("legend" in scale) return scale.legend ? [scale.legend] : [];
    const field = this.#toneOf(series[0]!);
    const title = this.spec.label ?? field?.label ?? this.spec.color;
    // Cells' sums are written as the field's values are.
    return [rampLegend(scaleRamp(scale, title, field))];
  }

  /**
   * The display of the `color` field among the chart's that `s` carries
   * (`Series.fields`): the bounds its ramp spans, unless its cells' sums,
   * which are no values of the field, color them; its label; and how its
   * cells' values (and sums) are written in tooltips and the summary.
   */
  #toneOf(s: Series | undefined): ShownField | undefined {
    return s?.fields?.of(this.table, this.spec.color);
  }

  /** How cells' values (or sums) are written: as the `color` field's display among `fields` writes them, else by `fallback`. */
  #write(
    fallback: (value: number) => string,
    fields: ChartFields | undefined,
  ): (value: number) => string {
    return fields?.of(this.table, this.spec.color)?.writer(undefined, fallback) ?? fallback;
  }

  /**
   * The scale coloring the cells of `s`: over `colorDomain`, else the
   * `color` field's display's bounds, or the values' extent for an end
   * without one, or with `reduce: "sum"`, the extent of its cells' sums
   * (with facets, of every panel's).
   */
  #colorScale(
    theme: Theme,
    paint: PaintReader,
    s: Series,
  ): SequentialScale | DisplayTones | undefined {
    const { spec } = this;
    // Without a ramp of its own, cells take the field's display colors, cells without one none.
    const tones =
      spec.reduce === "sum"
        ? undefined
        : s.fields?.tones(this.table, spec.color, spec, undefined, paint);
    if (tones) return tones;
    const shown = spec.reduce === "sum" ? undefined : this.#toneOf(s);
    const domain = rampDomain(spec, shown, () => this.#valueExtent(s));
    return rampScale(spec, domain, theme, paint);
  }

  /**
   * The extent of the cells' values, their rows combined by `reduce`: what
   * the ramp spans without a domain (on a log ramp, of those above zero).
   * Sums reach past the rows' values; and every reduction leaves out the
   * values of rows without a cell, and (but "mean") values combined away.
   * With facets, of every panel's.
   */
  #valueExtent(s: Series): readonly [number, number] | undefined {
    const shared = this.#shared.get(s) ?? (s.rows && this.#shared.get(s.rows));
    if (shared?.revision === this.rows().revision) return shared.extent ?? undefined;
    const axes = this.#extentAxes.get(s);
    return axes
      ? unionExtent([...axes].map((cells) => this.#cellExtent(s, cells) ?? undefined))
      : (this.#cellExtent(s) ?? undefined);
  }

  /**
   * The extent of the reduced cells of `s`, on every band of the
   * chart's and every cell along a number or time axis: the cells drawn,
   * which charts reading them as they stream patch rather than build.
   */
  #cellExtent(s: Series, xCells?: AxisCells): readonly [number, number] | null {
    const whole = (axis: "x" | "y"): ResolvedAxis =>
      this.#banded[axis]
        ? {
            cells: undefined,
            ordinals: s[axis],
            places: undefined,
            count: this.bandKeys.get(s[axis])?.length ?? 0,
          }
        : axis === "x" && xCells
          ? { cells: xCells, ordinals: xCells.cells, places: undefined, count: xCells.length }
          : this.resolve(s, axis);
    const cells = this.cellsOf(s, whole("x"), whole("y"));
    const rows = this.rows();
    // Every row of the table in a cell of its own: the field's extent,
    // which a whole table keeps, appends widening it.
    const log = this.spec.colorType === "log";
    if (cells.values === s.values && cells.index.length === rowCount(rows) && !s.rows) {
      if (this.#extent?.rows !== rows) {
        const extent = (log ? positiveExtentAt : extentAt)(rows, this.spec.color);
        this.#extent = { rows, extent: extent ?? null };
      }
      return this.#extent.extent;
    }
    return extentOfCells(cells, log);
  }

  /**
   * Gives the panels facets split `series` into one buffer to combine their
   * cells into, and with `reduce: "sum"`, colors them on one ramp: over the
   * least and greatest sum of any panel's cells, each panel summing its own
   * rows.
   */
  splitPanels(series: readonly Series[], panels: readonly (readonly Series[])[]): void {
    const known = panels.flat().find((s) => s.rows && this.#splits.has(s.rows));
    const buffer = (known && this.#splits.get(known.rows!)) ?? { buffer: undefined };
    for (const panel of panels) for (const s of panel) if (s.rows) this.#splits.set(s.rows, buffer);
    // A domain given leaves the cells' values unread.
    if (this.spec.colorDomain) return;
    let [min, max] = [Infinity, -Infinity];
    for (const panel of panels)
      for (const s of panel) {
        const extent = this.#cellExtent(s);
        if (extent) [min, max] = [Math.min(min, extent[0]), Math.max(max, extent[1])];
      }
    const shared = {
      revision: this.rows().revision,
      extent: min <= max ? ([min, max] as const) : null,
    };
    for (const s of series) this.#shared.set(s, shared);
    for (const panel of panels) for (const s of panel) this.#shared.set(s.rows ?? s, shared);
  }

  /**
   * Whether a row has a cell: between edges, only with a usable pair of
   * them; and on a log ramp, drawn on `x` and `y`, one whose value (its
   * rows combined) is above zero, whatever the row's own.
   */
  shows(s: Series, row: number, y?: PositionScale, x?: PositionScale): boolean {
    for (const axis of ["x", "y"] as const) {
      const upper = this.spec[`${axis}2`];
      if (upper === undefined) continue;
      const low = this.table.numbers(this.spec[`${axis}1`] as never)[row]!;
      const high = this.table.numbers(upper as never)[row]!;
      if (!(Number.isFinite(low) && high > low && Number.isFinite(high))) return false;
    }
    if (this.spec.colorType !== "log" || !x || !y) return true;
    const [across, down] = [this.resolve(s, "x", x), this.resolve(s, "y", y)];
    const runs = this.#runsOf(this.#indexOf(s, across, down), this.cellsOf(s, across, down).values);
    return this.#runAt(runs, row) >= 0;
  }

  geometry(series: readonly Series[], frame: Frame): Geometry[] {
    const s = series[0];
    // Drawn so, no selection is drawn with the series.
    if (s) this.#selected.delete(s);
    const colors = s && this.#colorScale(frame.theme, frame.paint, s);
    if (!s || s.length === 0 || frame.hidden.has(s.key) || !colors) return [];
    const image = this.#image(s, frame, colors, s.key);
    return this.#bordered(image, s, frame, image[0]?.gap);
  }

  /** `cells`, under the lines between a calendar's months, quarters, or years where it has them. */
  #bordered(cells: Geometry[], s: Series, frame: Frame, gap = 0): Geometry[] {
    const { borders } = this.spec;
    if (borders === undefined) return cells;
    const look: Frozen<CalendarBorders> =
      typeof borders === "string" ? { every: borders } : borders;
    const { along } = this.#layout!;
    const calendar = this.#byRows.get(s[along])!;
    const sides = { along, across: along === "x" ? "y" : "x" } as const;
    const axes = { x: this.resolve(s, "x", frame.x), y: this.resolve(s, "y", frame.y) };
    const sizes = { x: this.#smallest(axes.x, frame.x), y: this.#smallest(axes.y, frame.y) };
    if (calendar.week && sizes[along] === Infinity) {
      // No week with a day in view: all are as wide.
      const { from, to } = calendar.week(calendar.first);
      sizes[along] = Math.abs(frame[along].map(to) - frame[along].map(from));
    }
    // Lines closer than 4 pixels would hide the cells between them. A month is four weeks or more.
    if (sizes[along] * UNIT_MONTHS[look.every] * (calendar.week ? 4 : 1) < 4) return cells;
    const strokeWidth = look.strokeWidth ?? gap + (Math.min(sizes.x, sizes.y) < 6 ? 1 : 2);
    /** Which of the calendar's bands each band of an axis is, NaN where it is none. */
    const shown = (side: CalendarSide) => {
      const axis = sides[side];
      const keys = this.bandKeys.get(s[axis]);
      return (frame[axis].categories ?? []).map((_, place) => {
        const key = keys![bandOf(axes[axis].places, place)]!;
        const band = calendar.bands[side]!.keys.indexOf(key);
        return band < 0 ? Number.NaN : band;
      });
    };
    const coords: number[] = [];
    /** The pixels from one place on a side to another, and half a width more, to fill corners. */
    const ends = (side: CalendarSide, from: number, to: number) => {
      const [p, q] = [from, to].map((at) => frame[sides[side]].map(at)) as [number, number];
      const more = (Math.sign(q - p) * strokeWidth) / 2;
      return [p - more, q + more] as const;
    };
    calendarBorders(
      calendar,
      look.every,
      frame[along].domain,
      shown("along"),
      shown("across"),
      (from, to, ...places) => {
        const [a0, a1] = ends("along", from, to);
        const [c0, c1] = ends("across", ...places);
        coords.push(...(along === "x" ? [a0, c0, a1, c1] : [c0, a0, c1, a1]));
      },
    );
    if (coords.length === 0) return cells;
    const lines: SegmentGeometry = {
      kind: "segments",
      draw: segmentDrawing,
      key: `${s.key}|borders`,
      stroke: look.stroke
        ? frame.paint(look.stroke, "heatmap borders.stroke")
        : (frame.surface ?? surface(frame.theme)),
      strokeWidth,
      dash: dashPattern(look.dash, strokeWidth) ?? [],
      opacity: look.opacity,
      coords: Float32Array.from(coords),
      count: coords.length / 4,
    };
    return [...cells, lines];
  }

  /**
   * The cells with a selection's rows in them: the image dimmed, and in
   * each cell holding selected rows a square of its color covering the
   * share of its rows they are (see cell-selection.ts).
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const s = series[0];
    const colors = s && this.#colorScale(frame.theme, frame.paint, s);
    if (!s || s.length === 0 || frame.hidden.has(s.key) || !colors) return [];
    const image = this.#image(s, frame, colors, s.key);
    const { gap = 0 } = image[0] ?? {};
    const whole = image.flatMap(drawing.dim);
    const across = this.resolve(s, "x", frame.x);
    const down = this.resolve(s, "y", frame.y);
    // Every row of each cell, which combining its values leaves one of.
    const { values } = this.cellsOf(s, across, down);
    const runs = this.#runsOf(this.#indexOf(s, across, down), values);
    const held = this.#heldOf(runs, drawing);
    this.#selected.set(s, held);
    // An image of no cell draws nothing.
    if (held.lit.length === 0) return this.#bordered(whole, s, frame, gap);
    const { columns, lines, last, sizes } = runs;
    const key = `${s.key}|selected`;
    const squares = drawing.squares(
      {
        count: last.length,
        held: held.lit.length,
        size: [this.#smallest(across, frame.x) - gap, this.#smallest(down, frame.y) - gap],
        box: (k) =>
          cellBox(
            this.edges(across, frame.x, columns[k]!),
            this.edges(down, frame.y, lines[k]!),
            gap,
          ),
        share: (k) => held.selected[k]! / sizes[k]!,
        color: (k) => colors.color(values[last[k]!]!),
      },
      key,
    );
    const lit = squares ?? this.#image(s, frame, colors, key, held, gap);
    return this.#bordered([...whole, ...lit.map(drawing.shown)], s, frame, gap);
  }

  /** The pixels a cell spans along an axis: its band, or between its edges. */
  edges(
    { cells, places }: ResolvedAxis,
    scale: PositionScale,
    cell: number,
  ): readonly [number, number] {
    if (!cells) {
      const center = scale.map(places ? places.at(cell) : cell);
      const half = Math.abs(scale.bandwidth ?? 0) / 2;
      return [center - half, center + half];
    }
    // Read for every cell painted: nothing is made but what it returns.
    return [scale.map(cells.edge(cell, 0)), scale.map(cells.edge(cell, 1))];
  }

  /**
   * The fewest pixels any cell in view spans along an axis: a band, or the
   * narrowest between its edges, less the error of placing them, which
   * would change from frame to frame of a pan. Infinity with none in view.
   */
  #smallest(axis: ResolvedAxis, scale: PositionScale): number {
    const { cells } = axis;
    if (!cells) return Math.abs(scale.bandwidth ?? 0);
    let least = Infinity;
    const [first, last] = cells.overlapping(Math.min(...scale.domain), Math.max(...scale.domain));
    for (let c = first; c <= last; c++) {
      const [a, b] = this.edges(axis, scale, c);
      least = Math.min(least, Math.abs(b - a));
    }
    return Math.round(least * 1e6) / 1e6;
  }

  /**
   * The cells of `index` (all of each cell's rows) drawn with `values`:
   * each one's column and row of the grid, how many rows it has, and the
   * row its value is at; kept with the index, whatever the selection. A
   * cell whose value is missing (a sum past the largest double), or on a
   * log ramp at or below zero, is drawn by none, and is left out.
   */
  #runsOf(index: CellIndex, values: NumericArray): CellRuns {
    const known = this.#runs.get(index);
    if (known?.values === values) return known;
    // At most a cell per position: cut to the cells found.
    const most = index.length;
    const [columns, lines] = [new Uint32Array(most), new Uint32Array(most)];
    const [sizes, last] = [new Uint32Array(most), new Uint32Array(most)];
    let count = 0;
    const least = this.spec.colorType === "log" ? 0 : -Infinity;
    index.forEachRun((c, r, from, to) => {
      const row = index.rowOf(index.positionAt(to - 1));
      const value = values[row]!;
      if (!(value > least && value < Infinity)) return;
      columns[count] = c;
      lines[count] = r;
      sizes[count] = to - from;
      last[count++] = row;
    });
    const cut = (array: Uint32Array) => (count < most ? array.slice(0, count) : array);
    const runs: CellRuns = {
      index,
      values,
      columns: cut(columns),
      lines: cut(lines),
      sizes: cut(sizes),
      last: cut(last),
    };
    this.#runs.set(index, runs);
    return runs;
  }

  /**
   * How many of each cell's rows the selection holds, and the rows the
   * values of the cells holding any are at, for an image of them: for a
   * store's selection, by what changed in it once what follows changes has
   * loaded (`cellCounts`), else in one pass over the cells' rows; kept
   * while the selection and the cells are the same.
   */
  #heldOf(runs: CellRuns, drawing: SelectionDrawing): HeldCells {
    const { selected } = drawing;
    let byRuns = helds.get(selected);
    if (!byRuns) {
      byRuns = new WeakMap();
      helds.set(selected, byRuns);
    }
    const known = byRuns.get(runs);
    if (known) return known;
    const { index, last } = runs;
    // Other bytes than those drawn last are a change, which loads what follows changes.
    const { membership } = drawing;
    const drawn = this.#drawnSelection;
    this.#drawnSelection = selected;
    const updates = membership && heatmapUpdates(drawn !== undefined && drawn !== selected);
    let counts: Uint32Array;
    if (updates) counts = updates.cellCounts(this.#cellRows(runs), membership!, selected);
    else {
      counts = new Uint32Array(last.length);
      let k = 0;
      index.forEachRun((_c, _r, from, to) => {
        // Cells without a value are not among the runs: their last row tells them apart.
        if (k >= last.length || index.rowOf(index.positionAt(to - 1)) !== last[k]) return;
        let count = 0;
        for (let i = from; i < to; i++) count += selected[index.rowOf(index.positionAt(i))]!;
        counts[k++] = count;
      });
    }
    const lit: number[] = [];
    for (let k = 0; k < last.length; k++) if (counts[k]! > 0) lit.push(last[k]!);
    const held: HeldCells = { runs, selected: counts, lit: Uint32Array.from(lit) };
    byRuns.set(runs, held);
    return held;
  }

  /** The cells of `runs` as a selection's rows are counted in them (see `CellRows`). */
  #cellRows(runs: CellRuns): CellRows {
    const known = cellRows.get(runs);
    if (known) return known;
    const { index, last } = runs;
    const rows: CellRows = {
      key: runs,
      count: last.length,
      // The row's cell among the runs, if the index holds the row in it.
      cellOf: (row) => {
        const k = this.#runAt(runs, row);
        if (k < 0) return -1;
        const [from, to] = index.runOf(index.x[row]!, index.y[row]!);
        const lo = from + bisect(to - from, (i) => index.rowOf(index.positionAt(from + i)) < row);
        return lo < to && index.rowOf(index.positionAt(lo)) === row ? k : -1;
      },
      forEach: (visit) => {
        let k = 0;
        index.forEachRun((_c, _r, from, to) => {
          if (k >= last.length || index.rowOf(index.positionAt(to - 1)) !== last[k]) return;
          for (let i = from; i < to; i++) visit(k, index.rowOf(index.positionAt(i)));
          k++;
        });
      },
    };
    cellRows.set(runs, rows);
    return rows;
  }

  /** The run of `runs` of the cell `row` is in, or -1: a binary search, as runs are in cell order. */
  #runAt(runs: CellRuns, row: number): number {
    const { index, columns, lines, last } = runs;
    const c = index.x[row]!;
    const r = index.y[row]!;
    const lo = bisect(last.length, (k) => lines[k]! < r || (lines[k] === r && columns[k]! < c));
    return lo < last.length && lines[lo] === r && columns[lo] === c ? lo : -1;
  }

  /**
   * The cell of `runs` whose value is at `row`, or -1: a binary search for
   * the row's cell among the runs, which are in cell order (by row, then
   * column), as the index is.
   */
  #cellAtRow(runs: CellRuns, row: number): number {
    const k = this.#runAt(runs, row);
    return k >= 0 && runs.last[k] === row ? k : -1;
  }

  /**
   * The image of the cells of `s`, keyed `key`, as its buffers are: every
   * cell, or with `held`, those holding selected rows. An image of cells
   * kept between versions (`#current`) repaints only what a change touched
   * where the axes put every cell where they did, or the image moved by
   * whole pixels along x (a window sliding over a lattice); its source
   * tells drawings what to put again. Its cells are drawn with `gap` where
   * they are few enough and keep 2 pixels or more; those of `held` as the
   * image of every cell was.
   */
  #image(
    s: Series,
    frame: Frame,
    colors: SequentialScale | DisplayTones,
    key: string,
    held?: HeldCells,
    gap = this.spec.gap ?? 0,
  ): RasterGeometry[] {
    const { x, y, plot } = frame;
    const acrossAxis = this.resolve(s, "x", x);
    const downAxis = this.resolve(s, "y", y);
    const cells = this.cellsOf(s, acrossAxis, downAxis);
    const followed = this.#followed?.state;
    const state = !held && followed?.cells === cells ? followed : undefined;
    const sampling = this.spec.sampling?.reduce ?? "mean";
    // What the pixels are of besides the cells and where the axes put them.
    const look = [
      this,
      // Display colors cells take, made again as they or the colors they read change.
      ...("legend" in colors
        ? [colors]
        : [colors.domain[0], colors.domain[1], colors.midpoint, colors.stops.join()]),
      held?.lit,
      frame.theme,
      sampling,
    ];
    const inputs = [
      ...look,
      cells,
      acrossAxis.ordinals,
      downAxis.ordinals,
      s.rows,
      s.places?.x,
      s.places?.y,
      ...x.domain,
      ...x.range,
      x.bandwidth,
      ...y.domain,
      ...y.range,
      y.bandwidth,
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
      const axes = rasterAxes(
        { ...acrossAxis, scale: x },
        { ...downAxis, scale: y },
        plot,
        frame.rasterRatio,
        buffer,
      );
      if (!axes) return [];
      const [across, down] = axes;
      const count = across.size * down.size;
      pixels = frame.bytes(key, "raster", count * 4);
      const known = painted.get(pixels.buffer);
      const source = sourceIn(pixels, known?.source, across, down);
      // Where the image puts cells kept between versions, for a later change to patch.
      const updates = state && heatmapUpdates();
      const where = updates && {
        x: updates.axisPixels(across, acrossAxis.cells?.values),
        y: updates.axisPixels(down, downAxis.cells?.values),
      };
      const image: PatchedImage = {
        across,
        down,
        cells,
        colors,
        sampling,
        pixels: source.pixels,
        buffer: (stage) => buffer(stage, count),
      };
      const patched =
        state &&
        where &&
        known?.where &&
        known.source === source &&
        known.version === state.from &&
        sameInputs(known.look, look) &&
        updates!.patchImage(KIT, image, state, source, known.where, where, {
          x: acrossAxis.ordinals,
          y: downAxis.ordinals,
        });
      // With `held`, only the rows of the cells holding selected rows are painted.
      const rows = held ? held.lit : s.rows;
      const { index, values } = cells;
      // The cells' index, or one of those holding selected rows.
      let shown: CellIndex | undefined;
      const indexOf = () =>
        (shown ??= held
          ? new CellIndex(index.x, index.y, values, index.columns, index.lines, rows)
          : index);
      if (!patched) {
        const paintSource = {
          x: acrossAxis.ordinals,
          y: downAxis.ordinals,
          values,
          rows,
          length: rows ? rows.length : s.length,
          index: indexOf,
        };
        paint(paintSource, across, down, colors, sampling, source.pixels, image.buffer);
        heatmapWork.pixels += count;
        source.changed();
      }
      const edges = (axis: "x" | "y", cell: number) =>
        axis === "x" ? this.edges(acrossAxis, x, cell) : this.edges(downAxis, y, cell);
      const smallest = gap && Math.min(this.#smallest(acrossAxis, x), this.#smallest(downAxis, y));
      const drawnGap = smallest - gap >= 2 ? gap : 0;
      const raster = cellRaster(key, source, across, down, colors.opaque, () =>
        cellShapes(indexOf(), values, edges, colors, plot, drawnGap),
      );
      if (drawnGap && raster.cells?.()) raster.gap = drawnGap;
      last = {
        inputs,
        look,
        raster,
        source,
        where,
        version: state?.version ?? Number.NaN,
      };
      painted.set(pixels.buffer, last);
    }
    return [{ ...last.raster }];
  }

  /**
   * The center of a row's cell, where its marker sits and lassos and
   * calendar brushes find it: a value lies anywhere in its cell (a
   * calendar's day at the start of its week's).
   */
  pointAnchor(series: Series, row: number, frame: Frame): readonly [number, number] | undefined {
    const center = (axis: "x" | "y", scale: PositionScale) => {
      if (this.#banded[axis]) {
        const place = placeAt(series, axis, row);
        return place < 0 ? Number.NaN : scale.map(place);
      }
      const cells = this.#cellsFor(series, axis, scale);
      const cell = cells.cells[row]!;
      if (cell < 0) return Number.NaN;
      return scale.map(cells.value(cells.lower[cell]! / 2 + cells.upper[cell]! / 2));
    };
    const [px, py] = [center("x", frame.x), center("y", frame.y)];
    return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : undefined;
  }

  /**
   * How values of `field` along `axis` are written: as the axis writes
   * them, through the field's display off band axes (whose places are
   * bands').
   */
  #along(series: Series, axis: "x" | "y", field: string, format: AxisFormat) {
    return this.#banded[axis] ? format[axis] : fieldWriter(series, this.table, field, format[axis]);
  }

  /** Where a cell is along an axis: its value or category there, or between edges, both. */
  #place(series: Series, axis: "x" | "y", row: number, format: AxisFormat): string {
    const at = this.#along(series, axis, this.#field(axis), format)(placeAt(series, axis, row));
    const high = this.spec[`${axis}2`];
    return high === undefined
      ? at
      : `${at} – ${this.#along(series, axis, high, format)(this.table.numbers(high as never)[row]!)}`;
  }

  /**
   * A cell's row, its y, the tooltip's heading being its x. Between edges
   * along an axis, its range there by the lower edge's field, and with x
   * edges both places, as no one x heads it: "Total $0 – $20, Region West".
   */
  pointLabel(series: Series, row: number, format: AxisFormat): string {
    const { x2, y2 } = this.spec;
    const named = (axis: "x" | "y") => this.#named(series, axis, row, format);
    if (x2 !== undefined) return `${named("x")}, ${named("y")}`;
    return y2 === undefined ? this.#place(series, "y", row, format) : named("y");
  }

  /** Where a cell is along an axis, by its field: "Total $0 – $20". */
  #named(series: Series, axis: "x" | "y", row: number, format: AxisFormat): string {
    return after(
      fieldName(series, this.table, this.#field(axis)),
      this.#place(series, axis, row, format),
    );
  }

  /** A cell's value; while a selection is drawn, how many of its rows it holds. */
  pointText(series: Series, row: number, format: AxisFormat): string {
    const text = this.#write(format.value, series.fields)(series.values[row]!);
    // A cell is read at the row its value is at.
    const held = this.#selected.get(series);
    const k = held ? this.#cellAtRow(held.runs, row) : -1;
    if (k < 0) return text;
    const [count, all] = [held!.selected[k]!, held!.runs.sizes[k]!];
    const f = format.value;
    return `${text}; ${f(count)} of ${f(all)} ${all === 1 ? "row" : "rows"} selected`;
  }

  /**
   * Its cells are found under the pointer where its image draws them, else
   * the nearest within reach (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.heatmap(this, drawn, query, PICKING);
  }

  /**
   * What the cell keyed `key` groups by (marks/lookups.ts names it by its
   * value along each axis: a category's name, a banded number, or the
   * value its cell is at): those values of `x` and `y`, of rows with a
   * value, as cells hold. Cells between `x1` and `x2`, and a calendar's
   * days, group by none a condition says.
   */
  groupsOf(key: string): readonly ProvenanceGroup[] | undefined {
    const [, x, y, ...rest] = JSON.parse(key) as unknown[];
    const { x: across, y: down } = this.spec as { x?: string; y?: string };
    if (this.#layout || across === undefined || down === undefined || rest.length > 0)
      return undefined;
    return [
      { field: across, value: x as string | number | null },
      { field: down, value: y as string | number | null },
      // Rows of a value, which alone cells draw.
      { field: this.spec.color, from: -Number.MAX_VALUE, to: Number.MAX_VALUE, closed: true },
    ];
  }

  /**
   * The cell under the pointer, found in an index of the rows by cell: the
   * band under it, or along a number or time axis the cell whose span holds
   * the value there, so gaps between cells hold none.
   */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    const s = series[0];
    if (!s || frame.hidden.has(s.key)) return undefined;
    const across = this.resolve(s, "x", frame.x);
    const down = this.resolve(s, "y", frame.y);
    const c = this.#cellAt(across, frame.x, px);
    const r = this.#cellAt(down, frame.y, py);
    if (c < 0 || r < 0) return undefined;
    const cells = this.cellsOf(s, across, down);
    const position = cells.index.find(c, r);
    // A cell a log ramp leaves without paint holds nothing to point at.
    if (position < 0 || !this.drawsCell(cells, position)) return undefined;
    return { series: s, position, distance: 0 };
  }

  /** Whether the cell at `position` of `cells` is drawn: on a log ramp, those above zero. */
  drawsCell(cells: CombinedCells, position: number): boolean {
    return this.spec.colorType !== "log" || cells.values[cells.index.rowOf(position)]! > 0;
  }

  /**
   * The series as tooltips and the keyboard read them: with each cell's
   * value at its last row (rows sharing it combined by `reduce`), and the
   * cell's other rows without one.
   */
  readSeries(series: readonly Series[], frame: Frame): Series[] {
    return series.map((s) => {
      const { values } = this.cellsOf(
        s,
        this.resolve(s, "x", frame.x),
        this.resolve(s, "y", frame.y),
      );
      if (values === s.values) return s;
      const read = { ...s, values };
      // Tooltips of the copy say what the selection drawn with it holds.
      const selected = this.#selected.get(s);
      if (selected) this.#selected.set(read, selected);
      return read;
    });
  }

  /**
   * The cells of `s`: each one's value, its rows combined by `reduce`, and
   * an index of them (`#indexOf`'s, of the rows, when no rows share a cell).
   * A series read for tooltips (see `readSeries`) holds the values already.
   */
  cellsOf(
    s: Series,
    across: ResolvedAxis,
    down: ResolvedAxis,
    columns = across.count,
    rows = down.count,
  ): CombinedCells {
    const kept = this.#current(s, across, down, columns, rows);
    if (kept) return kept.cells;
    const key = s.rows ?? s.x;
    const read = this.#read.get(key);
    const { index: own } = read ?? {};
    if (
      read?.values === s.values &&
      own!.x === across.ordinals &&
      own!.y === down.ordinals &&
      own!.rows === s.rows
    )
      return read;
    const index = this.#indexOf(s, across, down, columns, rows);
    let cells = this.#resolved.get(index);
    if (!cells) {
      const split = s.rows && this.#splits.get(s.rows);
      if (split && split.buffer?.length !== s.values.length)
        split.buffer = new Float64Array(s.values.length).fill(Number.NaN);
      cells = combine(index, this.spec.reduce ?? "last", split ? split.buffer : undefined);
      this.#resolved.set(index, cells);
      if (cells.values !== index.values) this.#read.set(key, cells);
    }
    return cells;
  }

  /** The chart band or cell along `axis` at `pixel`, or -1 for none. */
  #cellAt({ cells, places }: ResolvedAxis, scale: PositionScale, pixel: number): number {
    const at = scale.invert(pixel);
    if (cells) return cells.find(at);
    const place = Math.round(at);
    return place < 0 || place >= (scale.categories?.length ?? 0) ? -1 : bandOf(places, place);
  }

  /**
   * The index of `s`'s positions by cell, in chart bands or cells, built
   * for a grid of `columns` x `rows` of them. Every caller's grid holds
   * every cell `s`'s rows do (the chart's bands, or those of the panel
   * drawing them, or every cell), so an index is whole whichever built it.
   * Band index and cell arrays are rebuilt whenever the table or the band
   * order changes, and a facet panel's rows whenever its table or the
   * panels do, so their identity tells whether an index is current. Panels
   * with categories of their own place the same bands in the same order
   * (see `BandPlaces`), so one index serves every panel drawing the same
   * rows (a mark repeated in each).
   */
  #indexOf(
    s: Series,
    across: ResolvedAxis,
    down: ResolvedAxis,
    columns = across.count,
    rows = down.count,
  ): CellIndex {
    const kept = this.#current(s, across, down, columns, rows);
    if (kept) return kept.index;
    const x = across.ordinals;
    const y = down.ordinals;
    const key = s.rows ?? x;
    const cached = this.#cells.get(key);
    const { version } = this.table;
    // Values are read at every version: a column that fills its buffer is the same array at each.
    const index = cached?.index;
    if (
      cached?.version === version &&
      index!.x === x &&
      index!.y === y &&
      index!.values === s.values &&
      index!.rows === s.rows
    )
      return index!;
    const made = new CellIndex(x, y, s.values, columns, rows, s.rows);
    this.#cells.set(key, { index: made, version });
    return made;
  }

  /**
   * The cells of a series of a whole table in one panel (no row view,
   * facet split, panel's own bands, calendar, or cells between edges),
   * kept between table versions once what follows changes has loaded (see
   * `FollowedCells`): a version after the one last read is a change, which
   * loads it. Undefined for other series, and until it loads: their cells
   * are built for each version.
   */
  #current(
    s: Series,
    across: ResolvedAxis,
    down: ResolvedAxis,
    columns: number,
    lines: number,
  ): CellsState | undefined {
    const { spec, table } = this;
    // Cells around time breaks or on a log axis are another chart's than those without.
    const uneven = across.cells?.uneven ?? down.cells?.uneven;
    if (
      s.rows ||
      s.places ||
      this.view ||
      this.#layout ||
      uneven ||
      spec.x2 !== undefined ||
      spec.y2 !== undefined
    )
      return undefined;
    const seen = this.#seen;
    this.#seen = table.version;
    const updates = heatmapUpdates(seen !== undefined && seen !== table.version);
    if (!updates) return undefined;
    this.#followed ??= new updates.FollowedCells(KIT);
    const placing = [this.#field("x"), this.#field("y")];
    return this.#followed.read(
      table,
      {
        x: across.ordinals,
        y: down.ordinals,
        xValues: across.cells?.values,
        yValues: down.cells?.values,
        columns,
        lines,
        values: s.values,
      },
      {
        x: across.cells ? undefined : this.bandKeys.get(s.x),
        y: down.cells ? undefined : this.bandKeys.get(s.y),
      },
      { read: [...placing, spec.color], placing },
      spec.reduce ?? "last",
    );
  }
}

/**
 * A series' cells with values (see `HeatmapMark.#runsOf`), in the order of
 * the index they were found in: each one's column and row of the grid, how
 * many rows it has, and the row its value is at.
 */
interface CellRuns {
  index: CellIndex;
  /** The cells' values these were found with. */
  values: NumericArray;
  columns: Uint32Array;
  lines: Uint32Array;
  sizes: Uint32Array;
  last: Uint32Array;
}

/** What a selection holds of a series' cells: how many rows of each, and the rows the values of those holding any are at. */
interface HeldCells {
  runs: CellRuns;
  selected: Uint32Array;
  lit: Uint32Array;
}

/** What selections hold of cells, by membership, then by the cells. */
const helds = new WeakMap<Uint8Array, WeakMap<CellRuns, HeldCells>>();
/** Cells as selections are counted in them, by the cells. */
const cellRows = new WeakMap<CellRuns, CellRows>();

/** A series' cells: their values by table row (none at rows a cell shares), and their index. */
export interface CombinedCells {
  values: NumericArray;
  index: CellIndex;
}

/**
 * The value of the cell whose rows are entries [from, to) of `index`,
 * combined by `reduce`: the last of them, or their mean, sum, least, or
 * greatest, summed in their order. A mean of values near the largest
 * doubles, whose sum overflows, is of the values scaled to the largest of
 * them, scaled back; a sum that overflows has no value.
 */
export function reduceRun(index: CellIndex, from: number, to: number, reduce: CellReduce): number {
  const source = index.values;
  let total = reduce === "min" ? Infinity : reduce === "max" ? -Infinity : 0;
  let value = 0;
  for (let i = from; i < to; i++) {
    value = source[index.rowOf(index.positionAt(i))]!;
    if (reduce === "mean" || reduce === "sum") total += value;
    else if (reduce === "min") total = Math.min(total, value);
    else if (reduce === "max") total = Math.max(total, value);
  }
  let cell = reduce === "last" ? value : reduce === "mean" ? total / (to - from) : total;
  if (reduce === "mean" && !Number.isFinite(total)) {
    let largest = 0;
    for (let i = from; i < to; i++)
      largest = Math.max(largest, Math.abs(source[index.rowOf(index.positionAt(i))]!));
    let scaled = 0;
    for (let i = from; i < to; i++) scaled += source[index.rowOf(index.positionAt(i))]! / largest;
    cell = Math.max(-largest, Math.min(largest, (scaled / (to - from)) * largest));
  }
  return cell;
}

/**
 * `index`'s cells with the rows sharing each combined by `reduce`: the
 * cell's value at its last row, and none (NaN) at its others, so painting,
 * tooltips, and summaries see one value per cell. An index without shared
 * cells is its own. A facet panel's cells go `into` the buffer its split
 * shares, at its own rows only.
 */
export function combine(index: CellIndex, reduce: CellReduce, into?: Float64Array): CombinedCells {
  if (crowdedIn(index) === 0) return { values: index.values, index };
  let values: Float64Array;
  if (into && index.rows) {
    values = into;
    for (const row of index.rows) values[row] = Number.NaN;
  } else values = new Float64Array(index.values.length).fill(Number.NaN);
  index.forEachRun((_c, _r, from, to) => {
    values[index.rowOf(index.positionAt(to - 1))] = reduceRun(index, from, to, reduce);
  });
  const combined = new CellIndex(index.x, index.y, values, index.columns, index.lines, index.rows);
  return { values, index: combined };
}

/** The extent of each set of combined cells' values, and of those above zero, once asked. */
const cellExtents = /* @__PURE__ */ new WeakMap<CombinedCells, readonly [number, number] | null>();
const positiveCellExtents = /* @__PURE__ */ new WeakMap<
  CombinedCells,
  readonly [number, number] | null
>();

/**
 * The least and greatest value of `cells` (rows combined: one value per
 * cell); with `positive`, of those above zero, which a log ramp spans.
 */
function extentOfCells(cells: CombinedCells, positive: boolean): readonly [number, number] | null {
  const known = positive ? positiveCellExtents : cellExtents;
  let extent = known.get(cells);
  if (extent === undefined) {
    const { index, values } = cells;
    let [min, max] = [Infinity, -Infinity];
    index.forEachCell((_c, _r, position) => {
      const value = values[index.rowOf(position)]!;
      if (positive && !(value > 0)) return;
      if (value < min) min = value;
      if (value > max) max = value;
    });
    extent = min <= max ? [min, max] : null;
    known.set(cells, extent);
  }
  return extent;
}

/** How many cells of `index` hold more than one position. */
export function crowdedIn(index: CellIndex): number {
  let crowded = 0;
  index.forEachRun((_c, _r, from, to) => {
    if (to - from > 1) crowded++;
  });
  return crowded;
}

export interface ResolvedAxis {
  cells: AxisCells | undefined;
  ordinals: NumericArray;
  places: BandPlaces | undefined;
  count: number;
}

/** Where a calendar places rows, as of the table version, zone, and locale it was placed for. */
interface PlacedCalendar {
  revision: string;
  readonly zone: string;
  readonly locale: string | undefined;
  readonly weekStart: Weekday;
  placed: Calendar;
}

/** The cells along an axis, as of the table version and the places they were placed by. */
interface PlacedCells {
  revision: string;
  readonly uneven: Places | undefined;
  /** The axes whose rows without a place are left out. */
  readonly logs: Logs;
  cells: AxisCells;
  /** The table's version, for cells that follow its changes (NaN for others). */
  version: number;
  /** Rows in each cell, once a patch needed them. */
  counts: Uint32Array | undefined;
}

/** The cells a facet panel's rows hold along an axis, as of the cells they were found among. */
interface Held {
  cells: AxisCells;
  held: [number, number] | undefined;
}

/** Each x cell's lowest and highest y cell (`ys.length` and -1 for none), as of the cells they index. */
interface Columns {
  xs: AxisCells;
  ys: AxisCells;
  low: Int32Array;
  high: Int32Array;
}

/** What each raster buffer holds, keyed by the buffer, whichever heatmap painted it. */
const painted = new WeakMap<ArrayBuffer, Painted>();

/** What following changes (heatmap-patch.ts) is handed of this module's code, rather than importing it. */
const KIT: HeatmapKit = {
  CellIndex,
  cellsAt,
  combine,
  crowdedIn,
  reduceRun,
  paint,
  untold,
  work: heatmapWork,
};

/**
 * How many chart bands an axis of `count` bands reaches, from the first:
 * past the greatest a panel's own categories place (the last, but in rows' order).
 */
function lastBand(places: BandPlaces | undefined, count: number): number {
  if (!places) return count;
  let last = 0;
  for (let place = 0; place < count; place++) last = Math.max(last, places.band(place) + 1);
  return last;
}

/**
 * A grid of colored cells: heatmaps and matrices.
 *
 * ```ts
 * heatmap(load, { x: "hour", y: "host", color: "cpu" })
 * ```
 */
export function heatmap<D extends MarkData>(
  data: D,
  options: HeatmapOptions<SchemaIn<D>>,
): TableMark<Frozen<HeatmapSpec>, SchemaIn<D>> {
  const [table, view] = sourceOf(data, "heatmap");
  // A calendar's options or a grid's, whichever form it is; the other's are dropped.
  const other = options.date === undefined ? CALENDAR_ONLY : GRID_ONLY;
  const spec = specOf<HeatmapSpec>("heatmap", HEATMAP_NAMES, options, table, other);
  settleRamp(spec);
  return made(
    markOf(table, spec, () => new HeatmapMark(spec, table, view)) as unknown as TableMark<
      Frozen<HeatmapSpec>,
      SchemaIn<D>
    >,
    "heatmap",
    options,
  );
}

/** What its lookup reads of this module (see marks/lookups.ts). */
const PICKING = { bandOf };
export type HeatmapPicking = typeof PICKING;
