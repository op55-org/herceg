import type { NumericArray } from "../data/column.ts";
import type { MarkData, RowView, SchemaIn } from "../data/row-view.ts";
import type { CategoryField, NumericField, PositionField, Schema, Table } from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { labelsDrawing, textDrawing } from "../draw/labels.ts";
import { ALL_SIDES, BOTTOM, LEFT, RIGHT, rectDrawing, sideMask, TOP } from "../draw/rect.ts";
import type { ChartFields } from "../fields/chart.ts";
import { type Formatter, formatTime, numberFormatter } from "../format/format.ts";
import { lazyFormat, plainFormatter } from "../format/plain.ts";
import { shareFormatter } from "../format/share.ts";
import { drawnLabels, turnOf } from "../layout/drawn-labels.ts";
import {
  centeredLines,
  estimateText,
  lineCount,
  type MeasureText,
  textItem,
} from "../layout/text.ts";
import type { Breaks } from "../lod/m4.ts";
import type { RangeExtremes, RangeIndex } from "../lod/minmax-index.ts";
import { type AxisType, createScale } from "../model/axis.ts";
import { clearDomain, type DomainFit } from "../model/clearance.ts";
import type { MarkFeatures } from "../model/features.ts";
import { asksFeatures, type RowPaint } from "../model/features.ts";
import type { LegendPart } from "../model/legend.ts";
import { type Nearest, TIE, visitNear } from "../model/nearest.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { BAR_NAMES } from "../options/names.ts";
import { alphaOf } from "../scale/alpha.ts";
import { contrastingText } from "../scale/color.ts";
import { LinearScale, LogScale, type PositionScale } from "../scale/scale.ts";
import {
  type Geometry,
  type LabelsGeometry,
  MOVING_BARS,
  type RectGeometry,
  type TextGeometry,
} from "../scene/scene.ts";
import type { BarLabelPlaceSpec, BarStackSpec, StackGroup } from "../spec/encoding.ts";
import { ChartError } from "../spec/errors.ts";
import type { Side } from "../spec/place.ts";
import type { BarLabelsSpec, BarSpec, BarStack, Clip, Dash, Dodge, Frozen } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import type { Halo, TextStyle } from "../spec/style.ts";
import { dashPattern } from "../style/dash.ts";
import { type TextPaint, textPaint } from "../style/style.ts";
import { surface, type Theme } from "../theme.ts";
import { bandPeers, bandSlot, type Peers } from "./band-slots.ts";
import {
  barsInColumn,
  barWidth,
  ColumnRanges,
  type Columns,
  columnOf,
  inColumns,
  laneSpan,
  MIN_GROUP,
  planColumns,
  RANGE_OPACITY,
  sharedPositions,
} from "./bar-columns.ts";
import { tableMark } from "./build.ts";
import { BandShares, dodgeGroup, type Slot, STILL } from "./dodge.ts";
import type { DrawnMark, DrawnPart, PartBuilders } from "./drawn.ts";
import type {
  BarLabels,
  CssColor,
  FieldCoordinate,
  ItemKeyed,
  MarkStyle,
  PairNameOf,
  SeriesEncodings,
  SeriesName,
} from "./encoding.ts";
import type { ContentWriter } from "./features/content.ts";
import type { PartText } from "./features/part-text.ts";
import { withoutHidden } from "./hidden.ts";
import { namesBy } from "./item-names.ts";
import { paintedReach } from "./labels.ts";
import {
  type AxisFormat,
  type BandContext,
  type BandList,
  type Bands,
  bandIndices,
  buildSeries,
  CATEGORY,
  checkOption,
  type Dodging,
  type Frame,
  fieldBands,
  isPixels,
  isSides,
  type LegendScale,
  type Mark,
  type MarkKey,
  type MarkSources,
  NUMERIC,
  ownColor,
  type Palette,
  painted,
  pairsOf,
  requireDistinctFields,
  requireField,
  rowBuffer,
  SeriesSplitter,
  seriesOf,
  type TableMark,
} from "./mark.ts";
import { overlapping } from "./overlapping.ts";
import { PositionStack } from "./position-stack.ts";
import { bindRows, offAxis, type RowBindings } from "./row-bindings.ts";
import { MarkRowsCache } from "./rows.ts";
import { RowsMark } from "./rows-mark.ts";
import { lowerPosition, rowOf, type Series, visibleRange, xExtent, yExtent } from "./series.ts";
import { Slots } from "./slots.ts";
import { RowStack, type StackedLayers } from "./stack.ts";
import {
  fillLayers,
  requireContribution,
  stackError,
  stackInspection,
  stackPointText,
  stackShare,
} from "./stack-offset.ts";
import type { SeriesTooltip } from "./tooltip-fields.ts";
import { IndexUse, unionExtent } from "./trace.ts";

interface BarStyle<S extends Schema> extends ItemKeyed<S>, SelectionLooks {
  /** The outline that keeps text readable: "auto" (the default), false for none, or a color of its own. */
  halo?: Halo;
  /**
   * The y axis the values are on: "left" (default), "right" (the chart's
   * `yRight`), or the name of one of the chart's `yAxes`.
   */
  axis?: MarkAxis;
  /** With the chart's `facet`, draw all rows in every panel instead of splitting them. */
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot", "chart", or false for
   * nothing, so markers at the plot's edge show whole. Without it, data is
   * cut to the plot and labels are drawn whole.
   */
  clip?: Clip;
  /** With the chart's `panels`, the id of the panel to draw in, or "*" for every panel. */
  panel?: string;
  /**
   * Category field: one bar series per value. Without it, a category field
   * as `color` splits the rows too; `false` splits by neither, and a
   * `color` field then colors each bar.
   */
  series?: CategoryField<S> | false;
  /**
   * Pile series up at each position: `true` (signed), "fill" (shares of
   * each position's total), or their parts, with what each stack holds for
   * several value fields split by `series` (`{ offset, groupBy }`).
   */
  stack?: BarStack | BarStackSpec;
  /**
   * On a category axis, where the bars stand in each band beside other
   * marks' (see `Dodge`): series side by side in a slot of their own by
   * default, a stack whole in one; `false` overlaps them over the whole
   * band; `{ group }` shares a slot. On number and time axes, `false`
   * overlaps series that stand side by side otherwise.
   */
  dodge?: Dodge;
  fill?: string;
  fillOpacity?: number;
  /** Edges: an outline of every bar in this color (`strokeWidth` 1 by default). */
  stroke?: string;
  /** Edges' width in pixels: with `stroke`, 1 by default; alone, in the background's color. */
  strokeWidth?: number;
  strokeOpacity?: number;
  /** Edges' dash: a pixel dash array, or a matplotlib style scaled by their width. */
  dash?: Dash;
  /** The sides `stroke` outlines, such as ["top"]: every side by default. */
  strokeSides?: readonly Side[];
  /**
   * Edges in each bar's own color unless `stroke` gives one; with
   * `fillOpacity: 0`, bars drawn as outlines only.
   */
  outline?: boolean;
  /**
   * Each bar's thickness across its value direction, in pixels, in place
   * of a share of its band; grouped bars keep their centers.
   */
  width?: { px: number };
  /** Where the bars are drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  /** From 0 to 1: the bars', fill and edges. */
  opacity?: number;
  /**
   * The bars' fill: a category field (which splits the rows into a bar
   * series per value unless `series` says otherwise; with `series: false`,
   * each bar its value's color) or a color. The short form of
   * `encode.color`; `fill` paints every bar alike in its place.
   */
  color?: CategoryField<S> | CssColor;
  /** Channels per bar: color, fill, stroke, strokeWidth, opacity. */
  encode?: SeriesEncodings<S, "color" | "fill" | "stroke" | "strokeWidth" | "opacity">;
  /** Looks by value: by series, or with `field`, by each bar's value. */
  style?: Pick<MarkStyle<S>, "by">;
  label?: SeriesName<S>;
  /**
   * Names of their own for the series of several value fields split by a
   * series field, each pair by its parts: `[{ field: "cost", value:
   * "South", name: "Southern costs" }]`. Pairs not named here take `label`'s
   * parts, else "Revenue, North".
   */
  pairNames?: readonly PairNameOf<S>[];
  /**
   * Write each bar's value at its end (or, stacked, inside each segment):
   * `true`, or how (`format`, `style`, `minLength`, or a `field` to write).
   * Labels that do not fit are left out.
   */
  labels?: boolean | BarLabels<S>;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** What tooltips show besides the mark's values: fields of the row, its content, a heading, the reading's total. */
  tooltip?: SeriesTooltip<S>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
}

/** Vertical bars: positions on x, lengths on y. */
export interface VerticalBarOptions<S extends Schema> extends BarStyle<S> {
  /** "x": bars stand on x, their lengths along y, whatever y is; so by default unless y is a category. */
  orient?: "x";
  /** Category field (one band per value), a numeric or time field, or a coordinate. */
  x: PositionField<S> | FieldCoordinate<S>;
  /**
   * Bar lengths: one field, or several fields drawn side by side or
   * stacked; or one field as a coordinate (a share of the plot, a scale of
   * the chart's own).
   */
  y: NumericField<S> | readonly NumericField<S>[] | FieldCoordinate<S, NumericField<S>>;
}

/**
 * Horizontal bars: positions on y, lengths on x. A category y makes them so
 * (one band per category); `orient: "y"` on any y, so bars stand on a
 * number or time y too, such as ranks.
 */
export type HorizontalBarOptions<S extends Schema> = BarStyle<S> & {
  /**
   * Bar lengths: one field, or several fields drawn side by side or
   * stacked; or one field as a coordinate (a share of the plot, a scale of
   * the chart's own).
   */
  x: NumericField<S> | readonly NumericField<S>[] | FieldCoordinate<S, NumericField<S>>;
  /** Positions along y are on the left axis; only vertical bars use the right one. */
  axis?: "left";
} & (
    | {
        /** "y": bars stand on y, their lengths along x, on any y scale. */
        orient: "y";
        /** A category, number, or time field, or a coordinate. */
        y: PositionField<S> | FieldCoordinate<S>;
      }
    | {
        orient?: never;
        /** A category field, or as a coordinate, `{ field }` on y or a scale of the chart's. */
        y: CategoryField<S> | { field: CategoryField<S>; scale?: string; offset?: number };
      }
  );

/**
 * Bars stand on x unless a category `y` (its name, or `{ field }`) makes
 * them horizontal; `orient` says which axis they stand on, whatever the
 * fields are. Any other form of position, a frame's share or pixels
 * included, centers vertical bars on x.
 */
export type BarOptions<S extends Schema> = VerticalBarOptions<S> | HorizontalBarOptions<S>;

/** Where a bar is drawn: its position, its center along the position axis, and its tip and root across, in pixels. */
export interface BarEnds {
  at: number;
  center: number;
  tip: number;
  root: number;
}

/** What `BarMark.ends` returns, reused rather than allocated per bar. */
const placed: BarEnds = { at: 0, center: 0, tip: 0, root: 0 };

/** What bars in columns ask an index into, reused rather than allocated per column. */
const extremes: RangeExtremes = { low: -1, high: -1, gap: false };

/**
 * The least or greatest length of a series' positions [from, to), as its
 * tip and row; undefined where a row before it, of another length, is as
 * far from `root` in pixels (past what is drawn, or too near to tell),
 * which `ColumnRanges` keeps.
 */
function firstTip(
  index: RangeIndex,
  s: Series,
  across: PositionScale,
  from: number,
  to: number,
  root: number,
  end: "low" | "high",
): { tip: number; row: number } | undefined {
  const at = index.query(s.values, from, to, extremes)[end];
  const before = index.query(s.values, from, at, extremes)[end];
  const row = rowOf(s, at);
  const tip = across.map(s.values[row]!);
  if (before >= 0) {
    const other = across.map(s.values[rowOf(s, before)]!);
    if (Math.abs(other - root) === Math.abs(tip - root)) return undefined;
  }
  return { tip, row };
}

/**
 * Of geometry drawing bars in columns: its series, and per rectangle its
 * column, its side of the roots (0 before them, 1 past), and the row whose
 * end it reaches, which picking reads.
 */
const COLUMN_CELLS = new WeakMap<Geometry, { series: Series; cells: Uint32Array }>();

/** How bars fill their positions' slots (see `BarMark.placement`). */
export interface BarPlacement {
  slot: number;
  share: number;
  /** Each bar's thickness, in pixels, where it stands apart. */
  width: number;
  /** Pixels from the position center to the group's outer painted edge. */
  reach: number;
  /** How many shares as wide as a bar's stand across a slot: more than 1 for bars side by side. */
  groups: number;
  /** Pixels from a position's center to the near edge of a shown series' bars standing apart. */
  offset(series: Series): number;
  /**
   * On a number or time axis, with automatic widths and no stack, where
   * crowded positions stand in columns (see bar-columns.ts).
   */
  columns: Columns | undefined;
  /** A series' lanes in a column, from and to, counted across the column (see `laneSpan`). */
  lane(series: Series): readonly [number, number];
  /** The near edge of a series' bar at a position centered at `center` pixels, standing apart or in its column's lane. */
  start(series: Series, center: number): number;
  /** The thickness of a series' bar at a position centered at `center` pixels. */
  thickness(series: Series, center: number): number;
}

/** Bars stacked from scratch: each series' tops and bases, and with `fill`, its stack's totals, by row. */
interface Stack {
  totals?: Float64Array[] | undefined;
  tops: Float64Array[];
  bases: Float64Array[];
}

type PositionExtents = WeakMap<NumericArray, readonly [number, number] | undefined>;

/** Options only the feature compiler draws (see model/features.ts). */
const FEATURES = ["encode", "style"];

/** What value labels are asked for: `labels`' settings, and whether their format is a pattern. */
type LabelOptions = Frozen<BarLabelsSpec> & { pattern: boolean };

export class BarMark extends RowsMark<BarSpec> implements Mark<Frozen<BarSpec>> {
  /** Room automatic padding keeps for bars of a width of their own (see `Mark.inset`). */
  readonly inset: { x: number; y: number } | undefined;
  readonly zero: "x" | "y";
  readonly tooltip: "x" | "y";
  readonly pointText?: (s: Series, row: number, format: AxisFormat) => string;
  readonly formatInspection?: typeof stackInspection;
  readonly bandPadding = 0.2;
  readonly featured: boolean;
  readonly identity: MarkSources;
  readonly wide: boolean;
  readonly itemPosition: string;
  readonly legendScales: readonly LegendScale[];
  readonly bound: RowBindings | undefined;
  readonly dodging: Dodging | undefined;
  /**
   * Series stand side by side: unless `dodge: false` or a stack piles them,
   * or the series field is the position field (one series a position).
   */
  readonly #dodges: boolean;
  /** The value labels' settings, when the bars have labels. */
  readonly #labelOptions: LabelOptions;
  readonly labelLayout: Mark["labelLayout"];
  /** Stacks of shares of their totals (`stack: "fill"`, or `{ offset: "fill" }`). */
  readonly #fill: boolean;
  /** What a stack of several value fields' pairs with a series field's values gathers (`stack.groupBy`). */
  readonly #groupBy: StackGroup | undefined;
  /** Categories on y, lengths on x. */
  readonly #horizontal: boolean;
  /** The field bars are placed by: x for vertical bars, y for horizontal ones. */
  readonly #position: string;
  readonly #categorical: boolean;
  /** The sides outlines draw (draw/rect.ts), where not all of them. */
  readonly #sides: number | undefined;
  readonly #split: SeriesSplitter;
  /** On a number or time axis, each grouped series' slot in its positions, as geometry last placed it. */
  readonly #shares = new BandShares();
  #stacks = new MarkRowsCache<Map<string, Stack>>();
  /** Stacks of fields over positions that never repeat, kept current as rows stream. */
  readonly #rowStack: RowStack;
  /** Stacks of series split by a field, kept current as rows stream. */
  readonly #positionStack: PositionStack;
  readonly #increasing = new IncreasingRows();
  /** Lengths' min/max indexes, which bars in columns are drawn from. */
  readonly #indexes = new IndexUse();
  /**
   * Each chart's stacks of its panels' bars, by the rows of its first panel
   * part (charts split rows apart), while the table, the panels' rows, and
   * the shown series stay the same.
   */
  readonly #panelStacks = new WeakMap<
    Uint32Array,
    {
      version: number;
      signature: string;
      rows: (Uint32Array | undefined)[];
      stacks: Map<string, readonly [Float64Array, Float64Array]>;
      totals: Map<string, Float64Array>;
    }
  >();
  /** Slots of bars on a number or time position axis. */
  #slots: Slots | undefined;
  /** The plan of columns last made, and what it was made for. */
  #columns:
    | {
        scale: PositionScale;
        values: NumericArray;
        groups: number;
        ratio: number;
        plan: Columns;
      }
    | undefined;
  readonly #positionExtents = new MarkRowsCache<WeakMap<object, PositionExtents>>();
  #formatter:
    | { locale: string | undefined; features: Frame["features"]; format: Formatter }
    | undefined;

  constructor(input: BarSpec, table: Table<Schema>, view?: RowView) {
    // Well formed first, as the validator checks a spec before what it draws.
    const { width, strokeSides } = input;
    if (width !== undefined)
      checkOption(isPixels(width?.px), "bar", "width.px", "a number of at least 0", width?.px);
    if (strokeSides !== undefined)
      checkOption(
        isSides(strokeSides),
        "bar",
        "strokeSides",
        'sides, such as ["top"]',
        strokeSides,
      );
    super(input, table, view);
    const spec = this.spec;
    const sides = spec.strokeSides && sideMask(spec.strokeSides);
    this.#sides = sides === ALL_SIDES ? undefined : sides;
    const problem = stackError(spec.stack, false);
    if (problem) throw new Error(problem);
    const stacking = typeof spec.stack === "object" ? spec.stack : undefined;
    this.#fill = spec.stack === "fill" || stacking?.offset === "fill";
    this.#groupBy = stacking?.groupBy;
    const group = dodgeGroup(spec.dodge, "bar");
    for (const [name, value] of [
      ["strokeWidth", spec.strokeWidth],
      ["strokeOpacity", spec.strokeOpacity],
      ["opacity", spec.opacity],
    ] as const)
      if (
        value !== undefined &&
        !(value >= 0 && (name === "strokeWidth" ? Number.isFinite(value) : value <= 1))
      )
        throw new RangeError(
          `bar ${name}: expected ${name === "strokeWidth" ? "0 or more pixels" : "a number from 0 to 1"}; received ${value}`,
        );
    const labels = typeof spec.labels === "object" ? spec.labels : {};
    const place = labels.place;
    if (place?.offset !== undefined)
      checkOption(
        isPixels(place.offset),
        "bar",
        "labels.place.offset",
        "a number of at least 0",
        place.offset,
      );
    if (labels.minLength !== undefined && !(labels.minLength >= 0))
      throw new RangeError(
        `bar labels.minLength: expected 0 or more pixels; received ${labels.minLength}`,
      );
    if (labels.style !== undefined && (typeof labels.style !== "object" || labels.style === null))
      throw new TypeError(
        `bar labels.style: expected a text style such as { fontSize: 12 }; received ${JSON.stringify(labels.style)}; number formats go in labels.format`,
      );
    if (labels.field !== undefined)
      requireField(table, labels.field, ["category", "number"], "bar labels.field");
    if (labels.content !== undefined && !(Array.isArray(labels.content) && labels.content.length))
      throw new ChartError({
        code: "invalid-option",
        path: "labels.content",
        message:
          'bar labels.content: expected a list of parts, such as ["Peak: ", { value: true }]',
      });
    if (spec.stack && place?.outside)
      throw new Error(
        "bar labels.place.outside: stacked bars' labels go inside their segments; drop outside",
      );
    if (
      place?.offset !== undefined &&
      (place.attachment ?? (spec.stack ? "center" : "end")) === "center"
    )
      throw new ChartError({
        code: "invalid-option",
        path: "labels.place.offset",
        message:
          'bar labels.place.offset: centered labels, stacked bars\' by default, take no offset; attach them at "start" or "end"',
      });

    this.#labelOptions = { ...labels, pattern: lazyFormat(labels.format) };
    this.labelLayout = spec.labels
      ? {
          group: labels.overlapGroup,
          overlap: labels.overlap ?? "show",
          priority: labels.priority ?? 0,
        }
      : undefined;
    if (typeof spec.series === "string") requireField(table, spec.series, CATEGORY, "bar series");
    const series = seriesOf(spec, table);
    // Patterns, labels of parts, and labels kept apart (checked there) are the feature compiler's.
    this.featured =
      asksFeatures(spec, FEATURES, table, series) ||
      this.#labelOptions.pattern ||
      labels.content !== undefined ||
      "overlap" in labels ||
      "overlapGroup" in labels ||
      "leader" in labels ||
      "priority" in labels;
    this.#rowStack = new RowStack(
      "bar",
      this.#fill ? { offset: { resolve: fillLayers, fill: true } } : {},
    );
    this.#positionStack = new PositionStack(this.#fill);
    const { fields, bound } = bindRows(spec, table, "bar", ["x", "y"]);
    this.bound = bound;
    const xs = typeof fields.x === "string" ? [fields.x] : fields.x!;
    const ys = typeof fields.y === "string" ? [fields.y] : fields.y!;
    const { orient } = spec;
    if (orient !== undefined && orient !== "x" && orient !== "y")
      throw new RangeError(`bar orient: expected "x" or "y"; received ${JSON.stringify(orient)}`);
    this.#horizontal = orient
      ? orient === "y"
      : ys.length === 1 && table.has(ys[0]!) && table.kind(ys[0]!) === "category";
    // Bars stand on one axis and measure their lengths along the other, in numbers.
    const across = orient === "y" ? "x" : "y";
    const length = (orient === "y" ? xs : orient === "x" ? ys : []).find(
      (field) => table.has(field) && table.kind(field) === "category",
    );
    if (length !== undefined)
      throw new Error(
        `bar orient: "${orient}" makes ${across} the lengths, and "${length}" holds categories; give orient: "${across}", or a number field as ${across}`,
      );
    let lengths: readonly string[];
    if (this.#horizontal) {
      if (ys.length !== 1)
        throw new Error("bar y: bars along y stand on one field; give one y field, and several x");
      for (const x of xs) requireField(table, x, NUMERIC, "horizontal bar x");
      this.#position = ys[0]!;
      lengths = xs;
    } else {
      if (xs.length !== 1) {
        throw new Error("bar x: several fields make bars horizontal; give one category field as y");
      }
      requireField(table, xs[0]!, [...NUMERIC, ...CATEGORY], "bar x");
      for (const y of ys) requireField(table, y, NUMERIC, "bar y");
      this.#position = xs[0]!;
      lengths = ys;
    }
    const axis = this.#horizontal ? "x" : "y";
    requireDistinctFields(lengths, `bar ${axis}`);
    const paired = series !== undefined && lengths.length > 1;
    if (this.#groupBy !== undefined) {
      checkOption(
        this.#groupBy === "field" || this.#groupBy === "series",
        "bar",
        "stack.groupBy",
        '"field" or "series"',
        this.#groupBy,
      );
      if (!paired)
        throw new ChartError({
          code: "invalid-option",
          path: "stack.groupBy",
          message: `bar stack.groupBy: stacks the series of several ${axis} fields split by a series field apart; give both, or drop groupBy`,
        });
    }
    this.identity = {
      field: series,
      values: lengths,
      // A band of each series value holds only that value's pairs: they stand apart by field.
      pairs: pairsOf(
        spec,
        "bar",
        axis,
        series,
        lengths,
        this.#groupBy ?? (series === this.#position ? "field" : "pair"),
      ),
    };
    this.wide = lengths.length > 1;
    this.itemPosition = this.#position;
    // A field other than the series' coloring rows has a key of its colors
    // (the feature compiler's, see row-styles.ts).
    const { encode } = spec;
    const fill =
      spec.fill === undefined
        ? (encode?.fill ?? encode?.color ?? (table.has(spec.color ?? "") && { field: spec.color }))
        : undefined;
    // A field, alone or in a list (an outline's too), but the series field ending a list.
    const keyed = (c: typeof fill | NonNullable<typeof encode>["stroke"]) =>
      [c]
        .flat()
        .some((e, i, all) => e && "field" in e && (e.field !== series || i < all.length - 1));
    this.legendScales =
      keyed(fill) || (Array.isArray(encode?.stroke) && keyed(encode.stroke))
        ? ["series", "key"]
        : ["series"];
    this.zero = this.#horizontal ? "x" : "y";
    this.tooltip = this.#horizontal ? "y" : "x";
    if (this.#fill) {
      this.pointText = (s, row, format) => stackPointText(s, row, this.tooltip, format);
      this.formatInspection = stackInspection;
    }
    this.#categorical = table.kind(this.#position) === "category";
    // Bars of a width of their own reach half of it past their positions
    // along a continuous axis, beyond the half slot their extent keeps.
    const px = spec.width?.px;
    if (px && !this.#categorical)
      this.inset = this.#horizontal ? { x: 0, y: px / 2 } : { x: px / 2, y: 0 };
    this.#split = new SeriesSplitter(
      () => this.rows(),
      this.#categorical ? undefined : this.#position,
      lengths,
      series,
      spec.label,
    );
    // Stacks grouped apart stand side by side, as series do unstacked; bars
    // in bands of their own series values only where several stand there.
    const slot = this.identity.pairs?.slot;
    this.#dodges =
      (!spec.stack || this.#groupBy !== undefined) &&
      spec.dodge !== false &&
      (series !== this.#position || (slot !== undefined && slot !== "series"));
    // On a category axis a stack fills its slot; on a number or time axis,
    // `dodge: true` asks for a share of the positions' width beside others.
    if (spec.dodge === true && spec.stack && !this.#groupBy && this.#categorical)
      throw new Error("bar dodge: stacked bars pile up in one slot; drop dodge or stack");
    // Bars on a number or time axis share positions with the marks that ask
    // to (`dodge: true`, or a group): only where those positions are
    // placed alike, by the axis or a scale of the chart's own.
    const asked = spec.dodge === true || group !== undefined;
    if (asked && !this.#categorical) {
      const binding = bound?.[this.along];
      const path = group !== undefined ? "dodge.group" : "dodge";
      const refuse = (problem: string) => {
        throw new ChartError({ code: "invalid-option", path, message: `bar ${path}: ${problem}` });
      };
      if (spec.width !== undefined)
        refuse("bars sharing positions take their share of its width; drop width or dodge");
      if (binding?.kind === "frame")
        refuse(
          "bars placed in the frame's pixels share no axis; place them by a field, or drop dodge",
        );
      if (binding?.offset)
        refuse("bars moved off their positions share no column; drop the offset, or dodge");
    }
    // Bars take a slot in the bands of a category axis beside other marks',
    // and on a number or time axis where they ask to; their series split it,
    // where there are several.
    const apart = this.#dodges && (series !== undefined || this.wide);
    this.dodging =
      (this.#categorical && spec.dodge !== false) || asked
        ? { along: this.along, owner: true, group, apart }
        : undefined;
  }

  /** The stack a series stands in: every series' one, or its pair's value field's or series value's. */
  #groupOf = (s: Series): string =>
    this.#groupBy === "field"
      ? s.pair!.field
      : this.#groupBy === "series"
        ? JSON.stringify(s.pair!.value)
        : "";

  /**
   * Which series share an array of their stacks' totals by row: all of them,
   * but stacks by value field, whose series of different fields read the same
   * rows in different stacks.
   */
  #totalsKey = (s: Series): string => (this.#groupBy === "field" ? s.pair!.field : "");

  get adds() {
    return this.spec.stack ? this.along : undefined;
  }

  overlapping(s: Series, frame: Frame) {
    return this.spec.stack
      ? { count: 0, first: -1 }
      : overlapping(s, this.along, this.#categorical, frame);
  }

  get along(): "x" | "y" {
    return this.#horizontal ? "y" : "x";
  }

  channelKind(axis: "x" | "y") {
    if (offAxis(this.bound, axis)) return undefined;
    return (axis === "y") === this.#horizontal ? this.table.kind(this.#position) : "number";
  }

  bands(axis: "x" | "y", context: BandContext): BandList | undefined {
    return (axis === "y") === this.#horizontal && this.#categorical
      ? fieldBands(this.rows(), this.#position, context)
      : undefined;
  }

  series(
    key: MarkKey,
    palette: Palette,
    hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
    split = false,
  ): Series[] {
    const { spec, table } = this;
    // Categorical positions: each row's band index is its position.
    const positions = this.#categorical
      ? bandIndices(
          this.rows(),
          this.#position,
          this.#horizontal ? "y" : "x",
          (this.#horizontal ? bands.y : bands.x)?.keys ?? [],
          context,
        )
      : table.numbers(this.#position as never);
    // A color in CSS syntax the mark draws itself; the feature compiler, others.
    const fill = spec.fill ?? (this.featured ? undefined : ownColor(spec.color, table));
    // Rows the legend hides by value go, as hidden series do (stacks hide by series alone).
    const built = buildSeries(table, this.#split.sources(context), positions, key, palette, fill);
    const series = spec.stack ? built : withoutHidden(built, hidden, key, table);
    // Rows facets split into panels stack within their panel (stackPanels):
    // the whole table's stacks let go of their buffers.
    if (spec.stack && split) {
      this.#stacks = new MarkRowsCache();
      this.#rowStack.clear();
      this.#positionStack.clear();
    }
    if (spec.stack && !split) {
      const shown = series.map((s) => !hidden.has(s.key));
      const signature = shown.map(Number).join("");
      // Fields sharing rows whose positions never repeat stack row by row,
      // and series of a series field position by position, both of which
      // stream; otherwise bars stack by position from scratch.
      const rowWise =
        series.every((s) => s.rows === undefined) &&
        this.#increasing.check(table, positions, !this.#categorical);
      let stack: Pick<StackedLayers, "tops" | "bases" | "totals"> | Stack;
      // Only the stack in use keeps its buffers.
      if (rowWise) {
        this.#stacks = new MarkRowsCache();
        this.#positionStack.clear();
        stack = this.#rowStack.update(
          table,
          series.map((s, i) => (shown[i] ? s.values : undefined)),
          signature,
        );
      } else if (this.identity.field !== undefined && !this.rows().positions) {
        this.#stacks = new MarkRowsCache();
        this.#rowStack.clear();
        const places = this.#categorical ? (this.#horizontal ? bands.y : bands.x)?.keys : undefined;
        const fields = this.#split.yFields;
        const columnOf = (s: Series) => fields.indexOf(s.field!);
        const out = this.#positionStack.updateColumns(
          table,
          positions,
          fields.map((field) => table.numbers(field as never)),
          series.map((s, i) => ({
            name: s.key,
            rows: s.rows!,
            shown: shown[i]!,
            column: columnOf(s),
            group: this.#groupOf(s),
          })),
          this.#categorical,
          places,
          (out, rows) =>
            stackInto(
              rows
                ? series.map((s, i) => ({ ...s, rows: rows[i]!, length: rows[i]!.length }))
                : series,
              shown,
              false,
              this.#categorical,
              this.#groupOf,
              (s) => [out.tops[columnOf(s)]!, out.bases[columnOf(s)]!],
              out.totals && ((s) => out.totals![columnOf(s)]!),
            ),
        );
        stack = {
          tops: series.map((s) => out.tops[columnOf(s)]!),
          bases: series.map((s) => out.bases[columnOf(s)]!),
          totals: out.totals && series.map((s) => out.totals![columnOf(s)]!),
        };
      } else {
        this.#rowStack.clear();
        this.#positionStack.clear();
        const cache = this.#stacks.get(this.rows(), () => new Map());
        let byPosition = cache.get(signature);
        if (!byPosition || byPosition.tops[0]?.length !== positions.length) {
          byPosition = stackBars(
            series,
            shown,
            this.#fill,
            this.#categorical,
            this.#groupOf,
            this.#totalsKey,
          );
          if (cache.size >= 4) cache.clear();
          cache.set(signature, byPosition);
        }
        stack = byPosition;
      }
      series.forEach((s, i) => {
        s.stackTotals = Array.isArray(stack.totals) ? stack.totals[i] : stack.totals;
        s.y = stack.tops[i]!;
        s.y0 = stack.bases[i];
      });
    }
    // Series are built with positions on x; horizontal bars swap them onto y,
    // with their order: lengths on x ascend nowhere in particular.
    if (this.#horizontal) {
      for (const s of series) {
        [s.x, s.y, s.x0, s.y0, s.ySorted, s.sorted] = [s.y, s.x, s.y0, undefined, s.sorted, false];
      }
    }
    return series;
  }

  /**
   * Stacks each panel's bars apart, as `series` stacks a whole table's:
   * panels hold disjoint rows, and series of one field disjoint rows too, so
   * each field's tops and bases fill one pair of table-sized arrays, as
   * their stacks' totals fill one (one per field, for stacks by field).
   */
  stackPanels(panels: readonly (readonly Series[])[], hidden: ReadonlySet<string>): void {
    if (!this.spec.stack) return;
    const { table } = this;
    const horizontal = this.#horizontal;
    const signature = panels[0]?.map((s) => Number(!hidden.has(s.key))).join("") ?? "";
    const rows = panels.flatMap((series) => series.map((s) => s.rows));
    const key = rows[0];
    const cached = key && this.#panelStacks.get(key);
    const kept =
      cached?.version === table.version &&
      cached.signature === signature &&
      cached.rows.length === rows.length &&
      cached.rows.every((r, i) => r === rows[i]);
    const stacks = kept ? cached.stacks : new Map<string, readonly [Float64Array, Float64Array]>();
    const totals = kept ? cached.totals : new Map<string, Float64Array>();
    const ends = (s: Series) => {
      const field = s.field ?? s.key;
      let stack = stacks.get(field);
      if (!stack) {
        stack = [nans(s.values.length), nans(s.values.length)];
        stacks.set(field, stack);
      }
      return stack;
    };
    const totalsOf = (s: Series) => {
      const field = this.#totalsKey(s);
      let rowTotals = totals.get(field);
      if (!rowTotals) {
        rowTotals = new Float64Array(table.length);
        totals.set(field, rowTotals);
      }
      return rowTotals;
    };
    for (const series of panels) {
      // Positive values stack up and negative ones down, per panel, stack, and position.
      if (!kept)
        stackInto(
          series,
          series.map((s) => !hidden.has(s.key)),
          horizontal,
          this.#categorical,
          this.#groupOf,
          ends,
          this.#fill ? totalsOf : undefined,
        );
      for (const s of series) {
        s.stackTotals = this.#fill ? totalsOf(s) : undefined;
        const [top, base] = ends(s);
        // Horizontal stack ends on x no longer ascend as the lengths may have.
        if (horizontal) [s.x, s.x0, s.sorted] = [top, base, false];
        else [s.y, s.y0] = [top, base];
      }
    }
    if (key && !kept)
      this.#panelStacks.set(key, { version: table.version, signature, rows, stacks, totals });
  }

  xExtent(series: readonly Series[], log: boolean, breaks?: Breaks) {
    return this.#horizontal
      ? this.#lengthDomain(series, -Number.MAX_VALUE, Number.MAX_VALUE, log)
      : this.#positionDomain(series, log, breaks);
  }

  yExtent(series: readonly Series[], x0: number, x1: number, log: boolean, breaks?: Breaks) {
    return this.#horizontal
      ? this.#positionDomain(series, log, breaks)
      : this.#lengthDomain(series, x0, this.#categorical ? Infinity : x1, log, breaks);
  }

  #lengthDomain(series: readonly Series[], lo: number, hi: number, log: boolean, breaks?: Breaks) {
    if (this.#fill && !log) return [0, 1] as [number, number];
    // Rows without a band (missing categories, index -1) are not drawn.
    if (this.#categorical) lo = 0;
    return unionExtent(
      series.flatMap((s) => {
        // Horizontal lengths read finite positions without line interpolation
        // or a feature's axis-specific extent, as vertical bars do.
        const positions = this.#horizontal
          ? { ...s, x: s.y, y: s.x, y0: s.x0, sorted: false, features: undefined }
          : s;
        const index = this.#horizontal ? undefined : this.#indexes.index(this.table, s);
        return [positions.y, positions.y0].map((column) =>
          column
            ? yExtent(
                positions,
                lo,
                hi,
                column,
                log,
                column === s.y ? index : undefined,
                false,
                breaks,
              )
            : undefined,
        );
      }),
    );
  }

  geometry(series: readonly Series[], frame: Frame): Geometry[] {
    const { spec } = this;
    this.#indexes.drew(frame.owner, frame.scene, this.table);
    const visible = series.filter((s) => !frame.hidden.has(s.key));
    const horizontal = this.#horizontal;
    // `along` places bars; `across` measures their lengths.
    const along = horizontal ? frame.y : frame.x;
    const across = horizontal ? frame.x : frame.y;
    // On a number or time axis, dodged series take their slots (by their
    // field's values, which other marks splitting rows by it share), which
    // picking, inspection, and selections read back; on a category axis,
    // they read the slots the panel's marks share (band-slots.ts).
    if (!this.dodging) this.#shares.split(series, frame, this.#dodges);
    const placement = this.placement(visible, along, frame);
    const { share, width, groups, offset: offsetOf, columns } = placement;
    const out: Geometry[] = [];
    const labels = spec.labels
      ? new ValueLabels(
          this.#format(frame),
          frame,
          horizontal,
          this.#fill ? "fill" : !!spec.stack,
          spec.halo,
          this.#labelOptions,
          this.table,
          frame.features?.of(this),
          frame.features?.fields,
          !!frame.placedGroups?.has(this.labelLayout!.group),
        )
      : undefined;
    // The closest neighboring bar centers: within a group, a share apart;
    // with one series, a position step apart.
    const spacing = !labels
      ? 0
      : groups > 1
        ? share
        : this.#categorical
          ? Math.abs(along.map(1) - along.map(0))
          : (columns?.gap ?? this.#slotsOf().pixelGap(along));
    const opacity = (spec.fillOpacity ?? 1) * (spec.opacity ?? 1);
    // A look's opacities replace the mark's.
    const fillOpacityOf = (look: RowPaint) =>
      (look.fillOpacity ?? spec.fillOpacity ?? 1) * (look.opacity ?? spec.opacity ?? 1);
    const edge = this.#edge(frame);
    const radius = frame.theme.style.bar.radius;
    // Charts that animate changed values learn each bar's name and where it
    // ends; bars of several looks and log axes show their new values at once.
    const keyed = frame.keyed && across.type !== "log";
    const nameOf = keyed ? this.#names(along) : undefined;
    // Labels past the bars' ends, or inside them where their place says.
    const place = this.#labelOptions.place;
    const inside = !!spec.stack || place?.outside === false;
    // By its place among the mark's series (`rank`), which its labels'
    // turns follow however a highlight or lineage parts them (`DrawnLabels`).
    series.forEach((s, rank) => {
      if (frame.hidden.has(s.key)) return;
      const labeled = labels?.fits(width, spacing, inside) ? labels : undefined;
      const offset = offsetOf(s);
      const [start, end] = this.range(s, frame);
      // Bars of looks of their own (channels per row) draw a geometry per look.
      const looks = s.features?.rows;
      const parts = (looks?.paints.length ?? 1) > 1 ? looks!.paints.length : 1;
      const keyOf = (part: number) => (part === 0 ? s.key : `${s.key}|${part}`);
      // Each look's buffer holds its own rows in view, never every look's.
      const sizes = new Uint32Array(parts);
      if (parts > 1) for (let k = start; k < end; k++) sizes[looks!.of(rowOf(s, k))]!++;
      else sizes[0] = end - start;
      const rects = Array.from({ length: parts }, (_, part) =>
        frame.floats(keyOf(part), "rect", sizes[part]! * 4),
      );
      // Each look's outline, its own or the mark's. Bars outlined on some
      // sides only are square, so no fill rounds past their outline.
      const outlines = Array.from({ length: parts }, (_, part) => {
        const look = looks?.paints[part];
        const own =
          look?.stroke !== undefined ||
          look?.strokeWidth !== undefined ||
          look?.dash !== undefined ||
          look?.strokeOpacity !== undefined ||
          look?.opacity !== undefined;
        return own ? this.#edge(frame, look) : edge;
      });
      const square = outlines.map((outline) => outline?.sides !== undefined);
      // Unstacked bars round the corners at their value's end. The buffer
      // matches the rectangles' capacity, so it grows only when they do.
      const rounding = spec.stack
        ? undefined
        : rects.map((r, part) => frame.bytes(keyOf(part), "ends", Math.ceil(r.length / 4)));
      const items = keyed && parts === 1 && end - start <= MOVING_BARS;
      const names: (string | number)[] | undefined = items ? [] : undefined;
      const span = items ? frame.floats(s.key, "span", (end - start) * 2) : undefined;
      const counts = new Uint32Array(parts);
      // The row each bar draws, for drawn-mark records and titles.
      const drawnRows = rects.map((r, part) => rowBuffer(frame, keyOf(part), "rows", r.length / 4));
      // Bars of one look (the common case) read no arrays of looks per row.
      const one = parts === 1;
      const rects0 = rects[0]!;
      const rounding0 = rounding?.[0];
      let drawn = 0;
      let ranges: ColumnRanges | undefined;
      const index = columns && !spec.stack ? this.#indexOf(s, along, across, frame) : undefined;
      // Up to where the index has been asked of the column at `k`.
      let asked = start;
      for (let k = start; k < end; k++) {
        const row = rowOf(s, k);
        const ends = this.ends(s, row, along, across);
        if (!ends) continue;
        const { at, center, tip, root } = ends;
        // Crowded positions' bars are drawn as their columns' ranges, below;
        // a stack's segments, each in its lanes.
        const laned = columns !== undefined && inColumns(columns, center);
        if (laned && !spec.stack) {
          ranges ??= new ColumnRanges(
            frame.doubles(s.key, "bar-columns", ColumnRanges.size(columns.count)),
            columns.count,
          );
          const column = columnOf(columns, center);
          if (index && k >= asked) {
            // All of a column's bars on one side of their roots: the nearest
            // and farthest tips are their least and greatest lengths'.
            asked =
              k + barsInColumn(columns, column, end - k, (i) => this.#centerOf(s, k + i, along));
            const low = firstTip(index, s, across, k, asked, root, "low");
            const high = firstTip(index, s, across, k, asked, root, "high");
            if (low && high && low.tip <= root === high.tip <= root) {
              ranges.add(column, root, low.tip, low.row);
              ranges.add(column, root, high.tip, high.row);
              k = asked - 1;
              continue;
            }
          }
          ranges.add(column, root, tip, row);
          continue;
        }
        const near = laned ? placement.start(s, center) : center + offset;
        const thick = laned ? placement.thickness(s, center) : width;
        const part = one ? 0 : looks!.of(row);
        const count = one ? drawn++ : counts[part]!++;
        const box = one ? rects0 : rects[part]!;
        const i = count * 4;
        if (horizontal) {
          box[i] = Math.min(tip, root);
          box[i + 1] = near;
          box[i + 2] = Math.abs(root - tip);
          box[i + 3] = thick;
        } else {
          box[i] = near;
          box[i + 1] = Math.min(tip, root);
          box[i + 2] = thick;
          box[i + 3] = Math.abs(root - tip);
        }
        if (rounding)
          (one ? rounding0! : rounding[part]!)[count] = horizontal
            ? tip > root
              ? RIGHT
              : LEFT
            : tip < root
              ? TOP
              : BOTTOM;
        drawnRows[part]![count] = row;
        if (names) {
          names[count] = nameOf!(row, at);
          span![count * 2] = root;
          span![count * 2 + 1] = tip;
        }
        if (labeled && !laned) {
          const look = looks?.paints[part];
          const middle = center + offset + width / 2;
          const value = this.#fill ? stackShare(s, row) : s.values[row]!;
          const alpha = look ? fillOpacityOf(look) : opacity;
          const cap =
            rounding && !square[part] ? Math.min(radius, width / 2, Math.abs(root - tip)) : 0;
          labeled.add(
            labeled.text(value, row, s.label, s.field),
            middle,
            root,
            tip,
            width,
            spacing,
            look?.fill ?? s.color,
            alpha,
            cap,
            place,
            turnOf(rank, row),
            names && { name: names[count]!, value, row, series: s.label, field: s.field },
          );
        }
      }
      if (one) counts[0] = drawn;
      for (let part = 0; part < parts; part++) {
        const look = looks?.paints[part];
        const bars: RectGeometry = {
          kind: "rect",
          draw: rectDrawing,
          key: keyOf(part),
          fill: look?.fill ?? s.color,
          fillOpacity: look ? fillOpacityOf(look) : opacity,
          rects: rects[part]!,
          count: counts[part]!,
          along: horizontal ? "y" : "x",
          rounded: rounding && !square[part] ? { radius, ends: rounding[part]! } : undefined,
          bars: names && { horizontal, names, keyed: this.#keyed(along), span: span! },
          rows: drawnRows[part],
        };
        const outline = outlines[part];
        // Outlines in the bars' own color, unless a stroke is given.
        const own = spec.outline && look?.stroke === undefined && spec.stroke === undefined;
        if (outline) bars.edge = own ? { ...outline, stroke: bars.fill } : outline;
        out.push(bars);
      }
      if (ranges) out.push(...this.#columnGeometry(s, ranges, placement, frame, fillOpacityOf));
      if (labeled) out.push(...labeled.flush(s.key));
    });
    return out;
  }

  /**
   * A series' bars in columns: in each column holding some, on each side
   * of their roots, its lane from the roots to the nearest tip in the
   * paint of that tip's row, then on to the farthest tip, lighter, in the
   * paint of its row. Square, unoutlined, unlabeled: a lane is a pixel or
   * two wide. Pickers read the rows by column (see `partOf`).
   */
  #columnGeometry(
    s: Series,
    ranges: ColumnRanges,
    placement: BarPlacement,
    frame: Frame,
    fillOpacityOf: (look: RowPaint) => number,
  ): RectGeometry[] {
    const columns = placement.columns!;
    const horizontal = this.#horizontal;
    const looks = s.features?.rows;
    const parts = looks?.paints.length ?? 1;
    const partOf = (row: number) => (parts > 1 ? looks!.of(row) : 0);
    // Rectangles per paint, on each side of the roots: the nearest ranges',
    // then the lighter rest's. Sides apart, so that a value animation moves
    // no lane across zero (lanes move as lists, value-items.ts).
    const indexOf = (lighter: number, side: number, row: number) =>
      (lighter * 2 + side) * parts + partOf(row);
    const sizes = new Uint32Array(parts * 4);
    ranges.each(columns.count, (_c, root, near, far, nearRow, farRow) => {
      const side = near <= root && far <= root ? 0 : 1;
      if (near !== root) sizes[indexOf(0, side, nearRow)]!++;
      if (far !== near) sizes[indexOf(1, side, farRow)]!++;
    });
    const keyOf = (index: number) => {
      const part = index % parts;
      const kind = index < parts * 2 ? "c" : "r";
      return `${s.key}|${kind}${Math.floor(index / parts) % 2}${part ? `.${part}` : ""}`;
    };
    const rects = Array.from(sizes, (size, index) => frame.floats(keyOf(index), "rect", size * 4));
    const cells = Array.from(sizes, (size, index) =>
      rowBuffer(frame, keyOf(index), "columns", size * 3),
    );
    const counts = new Uint32Array(parts * 4);
    // The series' lanes: its slot's, as placement splits them.
    const [first, last] = placement.lane(s);
    const put = (
      index: number,
      column: number,
      from: number,
      to: number,
      side: number,
      row: number,
    ) => {
      const box = rects[index]!;
      const i = counts[index]! * 4;
      const [start, end] = laneSpan(columns, column, first, last);
      const lane = end - start;
      const low = Math.min(from, to);
      const length = Math.abs(to - from);
      if (horizontal) [box[i], box[i + 1], box[i + 2], box[i + 3]] = [low, start, length, lane];
      else [box[i], box[i + 1], box[i + 2], box[i + 3]] = [start, low, lane, length];
      const cell = cells[index]!;
      const c = counts[index]! * 3;
      [cell[c], cell[c + 1], cell[c + 2]] = [column, side, row];
      counts[index]!++;
    };
    ranges.each(columns.count, (column, root, near, far, nearRow, farRow) => {
      const side = near <= root && far <= root ? 0 : 1;
      if (near !== root) put(indexOf(0, side, nearRow), column, root, near, side, nearRow);
      if (far !== near) put(indexOf(1, side, farRow), column, near, far, side, farRow);
    });
    const { spec } = this;
    const opacity = (spec.fillOpacity ?? 1) * (spec.opacity ?? 1);
    const out: RectGeometry[] = [];
    for (let index = 0; index < parts * 4; index++) {
      if (counts[index] === 0) continue;
      const look = looks?.paints[index % parts];
      const fill = look?.fill ?? s.color;
      const alpha = look ? fillOpacityOf(look) : opacity;
      // Bars drawn only by their outlines fill their lanes in the outline's paint.
      const hollow = fill === "none" || alpha * alphaOf(fill) === 0;
      const outline = hollow ? this.#edge(frame, look) : undefined;
      const geometry: RectGeometry = {
        kind: "rect",
        draw: rectDrawing,
        key: keyOf(index),
        fill: outline?.stroke ?? fill,
        fillOpacity: (outline?.opacity ?? alpha) * (index < parts * 2 ? 1 : RANGE_OPACITY),
        rects: rects[index]!,
        count: counts[index]!,
      };
      COLUMN_CELLS.set(geometry, { series: s, cells: cells[index]! });
      out.push(geometry);
    }
    return out;
  }

  /**
   * What a rectangle of bars in columns stands for: at a pointer (`at`),
   * of its series' rows there, in that column and on that side of their
   * roots, those whose bars reach the pointer, and of them the one whose
   * position is nearest it along the axis (of as near, the first); else
   * the row whose end the rectangle reaches. Bars standing apart record
   * their rows (`RectGeometry.rows`), which pickers read first.
   */
  partOf(
    drawn: DrawnMark,
    geometry: Geometry,
    index: number,
    parts: PartBuilders,
    at?: { x: number; y: number },
  ): DrawnPart | undefined {
    const record = COLUMN_CELLS.get(geometry);
    const { frame } = drawn;
    if (!record || !frame || !(index < (geometry as RectGeometry).count)) return undefined;
    const { series: s, cells } = record;
    const [column, side, own] = [cells[index * 3]!, cells[index * 3 + 1]!, cells[index * 3 + 2]!];
    if (!at) return parts.row(drawn, geometry, this.table, own);
    const horizontal = this.#horizontal;
    const [along, across] = horizontal ? [frame.y, frame.x] : [frame.x, frame.y];
    const visible = drawn.series.filter((d) => !frame.hidden.has(d.key));
    const { columns } = this.placement(visible, along, frame);
    if (!columns) return undefined;
    const [target, reach] = horizontal ? [at.y, at.x] : [at.x, at.y];
    let best = -1;
    let nearest = Infinity;
    const [start, end] = this.#columnRange(s, columns, column, frame);
    for (let k = start; k < end; k++) {
      const row = rowOf(s, k);
      const ends = this.ends(s, row, along, across);
      if (!ends || !inColumns(columns, ends.center)) continue;
      if (columnOf(columns, ends.center) !== column) continue;
      const { center, tip, root } = ends;
      if ((tip <= root ? 0 : 1) !== side) continue;
      // Within a float of the rectangle's edges, as pickers reach them.
      if (reach < Math.min(tip, root) - TIE || reach > Math.max(tip, root) + TIE) continue;
      const distance = Math.abs(center - target);
      if (distance < nearest) [best, nearest] = [row, distance];
    }
    return parts.row(drawn, geometry, this.table, best < 0 ? own : best);
  }

  /**
   * The positions of `s` whose bars may stand in `column`: found by their
   * values where vertical bars' positions ascend, else all in view.
   */
  #columnRange(s: Series, columns: Columns, column: number, frame: Frame): [number, number] {
    const [start, end] = this.range(s, frame);
    if (this.#horizontal || !s.sorted || s.places?.x) return [start, end];
    const { x } = frame;
    // The column's edges, the grid's end columns holding what lies past them.
    const left = column === 0 ? -Infinity : columns.origin + column * columns.width;
    const right =
      column === columns.count - 1 ? Infinity : columns.origin + (column + 1) * columns.width;
    const [a, b] = [x.invert(left), x.invert(right)];
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    // One past each edge: rounding at the edge decides by the pixel, not the value.
    const from = Number.isFinite(lo) ? Math.max(start, lowerPosition(s, lo) - 1) : start;
    const to = Number.isFinite(hi) ? Math.min(end, lowerPosition(s, hi) + 1) : end;
    return [from, Math.max(from, to)];
  }

  /**
   * How a value transition names a row's bar: by its `itemKey` value, else
   * by its position's (a category's name, or `at`, its place's value).
   */
  #names(along: PositionScale): (row: number, at: number) => string | number {
    const { itemKey } = this.spec;
    if (itemKey !== undefined) {
      const named = namesBy(this.table, itemKey);
      return (row) => named(row);
    }
    if (!this.#categorical) return (_row, at) => at;
    const categories = along.categories;
    const named = namesBy(this.table, this.#position);
    // A panel's own categories are read through their places: name by the row's.
    return (row, at) => categories?.[at] ?? named(row);
  }

  /**
   * For bars named by `itemKey`, which move between positions: where those
   * coming and going cross the end of the position axis `along` (where its
   * greatest value is drawn), and which way is out of the plot.
   */
  #keyed(along: PositionScale): NonNullable<RectGeometry["bars"]>["keyed"] {
    if (this.spec.itemKey === undefined) return undefined;
    // Where the axis' least and greatest values are drawn: a band scale's range's ends.
    const [a, b] = along.domain;
    const [low, high] =
      along.type === "band" ? along.range : [along.map(Math.min(a, b)), along.map(Math.max(a, b))];
    const { table } = this;
    return { end: high, out: high >= low ? 1 : -1, table, generation: table.generation };
  }

  /**
   * The bars' edges: their `stroke` (the background's color with only a
   * width) at their width (1 by default), opacity, and dash; `look`, a
   * bar's own, over them. Undefined for bars without edges.
   */
  #edge(frame: Frame, look?: RowPaint): RectGeometry["edge"] {
    const { spec } = this;
    const stroke = look?.stroke ?? painted(frame.paint, spec.stroke, "bar stroke");
    const width = look?.strokeWidth ?? spec.strokeWidth;
    if (stroke === undefined && width === undefined && !spec.outline) return undefined;
    const strokeWidth = width ?? 1;
    if (strokeWidth <= 0 || this.#sides === 0) return undefined;
    return {
      stroke: stroke ?? surface(frame.theme),
      width: strokeWidth,
      // A look's opacity replaces the mark's, and fades its outline too.
      opacity:
        (look?.strokeOpacity ?? spec.strokeOpacity ?? 1) * (look?.opacity ?? spec.opacity ?? 1),
      dash: dashPattern(look?.dash ?? spec.dash, strokeWidth),
      sides: this.#sides,
    };
  }

  /**
   * Where a series' bar stands off its position's center, for inspection:
   * in its share of the group, or in a column, in its lane.
   */
  displace(s: Series, row: number, frame: Frame): readonly [number, number] {
    const horizontal = this.#horizontal;
    const along = horizontal ? frame.y : frame.x;
    if (!this.#categorical && this.#mayCrowd()) {
      const placement = this.placement([s], along, frame);
      const ends = placement.columns && this.ends(s, row, along, horizontal ? frame.x : frame.y);
      if (ends && inColumns(placement.columns!, ends.center)) {
        const { center } = ends;
        const moved = placement.start(s, center) + placement.thickness(s, center) / 2 - center;
        return horizontal ? [0, moved] : [moved, 0];
      }
    }
    if (!this.dodging && (this.#categorical || !this.#dodges)) return STILL;
    const { width, offset } = this.placement([s], along, frame);
    const center = offset(s) + width / 2;
    return horizontal ? [0, center] : [center, 0];
  }

  /**
   * The min/max index of a series' lengths, for bars of one root in the
   * order of their positions; on axes without breaks or logarithms, whose
   * bars may not all be drawn.
   */
  #indexOf(
    s: Series,
    along: PositionScale,
    across: PositionScale,
    frame: Frame,
  ): RangeIndex | undefined {
    const horizontal = this.#horizontal;
    if ((horizontal ? s.x0 : s.y0) || along.breaks || along.type === "log" || across.type === "log")
      return undefined;
    const upright = horizontal ? { ...s, y: s.x, sorted: s.ySorted ?? false } : s;
    return this.#indexes.index(this.table, upright, frame.owner, true);
  }

  /** Whether bars may stand in columns (see bar-columns.ts): automatic, unstacked or sharing positions, on a number or time axis. */
  #mayCrowd(): boolean {
    return !this.#categorical && !this.spec.width && (!this.spec.stack || !!this.dodging);
  }

  /** The pixel along `along` of the position at `k` in `s` (NaN where it has none). */
  #centerOf(s: Series, k: number, along: PositionScale): number {
    return along.map((this.#horizontal ? s.y : s.x)[rowOf(s, k)]!);
  }

  /**
   * Hands `found` the bars near a pixel, measured as the chart's search
   * measures points, to the middle of a bar's end, but a bar the pixel is
   * in at distance 0: a stack's segment under the pointer, not the one
   * whose top is nearest. Vertical bars of sorted positions are searched
   * outward from the pointer, nearer side first, until their positions
   * alone put them farther than the limit.
   */
  nearby(series: readonly Series[], px: number, py: number, frame: Frame, found: Nearest): void {
    const horizontal = this.#horizontal;
    const [along, across] = horizontal ? [frame.y, frame.x] : [frame.x, frame.y];
    const [pa, pc] = horizontal ? [py, px] : [px, py];
    const placement = this.placement(series, along, frame);
    const { width, offset, columns } = placement;
    const lit = frame.highlighted?.(this.table);
    const { x, width: plotWidth } = frame.plot;
    for (const s of series) {
      // Where along the axis a position's bar would be centered to stand under the pointer.
      const shift = offset(s) + width / 2;
      const middle = pa - shift;
      // Search around the sparse bar's shifted center, allowing both its
      // half width and a column's displacement from the unshifted position.
      const reach = width / 2 + (columns ? Math.abs(shift) + 2 * columns.width : 0);
      // Of bars in one lane as near, a highlighted one, as it paints on top,
      // then the one whose position is nearest the pointer.
      const nearer = columns
        ? (a: number, b: number) => {
            const [litA, litB] = [lit?.[rowOf(s, a)] ?? 0, lit?.[rowOf(s, b)] ?? 0];
            if (litA !== litB) return litA > litB;
            const [da, db] = [this.#centerOf(s, a, along), this.#centerOf(s, b, along)];
            return Math.abs(da - pa) < Math.abs(db - pa);
          }
        : undefined;
      const consider = (k: number) => {
        const row = rowOf(s, k);
        const ends = this.ends(s, row, along, across);
        if (!ends || s.features?.drawn?.(row) === false) return;
        const { center } = ends;
        const thickness = placement.thickness(s, center);
        const off = Math.abs(placement.start(s, center) + thickness / 2 - pa);
        const [low, high] = [Math.min(ends.tip, ends.root), Math.max(ends.tip, ends.root)];
        // A horizontal bar is read where some of it is in the plot, its end beyond it or not.
        if (horizontal && (high < x || low > x + plotWidth)) return;
        const inside = off <= thickness / 2 && pc >= low && pc <= high;
        const distance = inside ? 0 : Math.hypot(off, ends.tip - pc);
        found.take({ series: s, position: k, distance }, this, lit?.[row], nearer);
      };
      const [start, end] = this.range(s, frame);
      const target = along.invert(middle);
      if (!Number.isFinite(target)) {
        for (let k = start; k < end; k++) consider(k);
        continue;
      }
      if (horizontal || this.#categorical || !s.sorted || s.places?.x) {
        visitNear(
          s,
          horizontal ? "y" : "x",
          along,
          middle,
          () => found.limit + reach,
          (k) => k >= start && k < end && consider(k),
        );
        continue;
      }
      // The least distance of position k's bar from the pointer, by its place along x
      // alone, which grows with k away from the pointer. Unplaced positions go first (and are skipped).
      const apart = (k: number) => {
        const off = Math.abs(along.map(s.x[rowOf(s, k)]!) - middle) - reach;
        return off > 0 ? off : 0;
      };
      let below = Math.min(end, Math.max(start, lowerPosition(s, target))) - 1;
      let above = below + 1;
      while (below >= start || above < end) {
        const left = below >= start ? apart(below) : Infinity;
        const right = above < end ? apart(above) : Infinity;
        if (Math.min(left, right) > found.limit) break;
        consider(left <= right ? below-- : above++);
      }
    }
  }

  /**
   * Grouped bars stand within their position's slot: at most half of it
   * off; bars in columns, within two columns of their positions.
   */
  maxDisplacement(s: Series, frame: Frame): number {
    if (this.#horizontal) return 0;
    const { width, offset, columns } = this.placement([s], frame.x, frame);
    const shift = this.#dodges || this.dodging ? Math.abs(offset(s) + width / 2) : 0;
    return columns ? Math.max(shift, 2 * columns.width) : shift;
  }

  /**
   * How bars of the `visible` series fill their positions' slots along
   * `along`: each position gets a slot, a category's band or a number's
   * group, which grouped series split (by their field's values, see
   * dodge.ts) and stacked ones share; on a category axis, the bars' share
   * of the band beside other marks' (band-slots.ts). Also what selections
   * read of the bars drawn. On a number or time axis, the slots geometry
   * last split, or `fresh`, those of `frame`'s roster, leaving those alone.
   */
  placement(
    visible: readonly Series[],
    along: PositionScale,
    frame: Pick<Frame, "hidden" | "groupSeries"> & { pixelRatio?: number },
    fresh = false,
  ): BarPlacement {
    // Slots of the marks sharing bands or positions (band-slots.ts), else the mark's own.
    const shares = this.dodging ? undefined : fresh ? new BandShares() : this.#shares;
    if (fresh) shares?.split(visible, frame, this.#dodges);
    const shown = visible.find((s) => !frame.hidden.has(s.key));
    const first = shown ? this.#slotOf(shown, frame, shares) : undefined;
    // How many shares as wide as each bar's stand across a slot.
    const groups = first ? first.count / first.size : 1;
    // On a number or time axis, marks sharing positions plan their columns
    // together: over all their positions, with a lane for the thinnest slot.
    const peers = this.#categorical ? undefined : bandPeers(this, frame);
    const lanes = peers?.lanes ?? groups;
    // Automatic unstacked bars on a number or time axis, and stacks sharing
    // positions, stand apart where they fit and in columns where they
    // crowd; a width of their own, and stacks alone, keep the smallest
    // gap's slot, at least the group's floor.
    const columns =
      this.#categorical || this.spec.width || (this.spec.stack && !peers)
        ? undefined
        : this.#columnsOf(along, this.#positionsOf(peers), lanes, frame.pixelRatio ?? 1);
    const slot = this.#categorical
      ? Math.abs(along.bandwidth ?? 0)
      : (columns?.group ?? Math.max(this.spec.width ? 0 : MIN_GROUP, this.#slotsOf().width(along)));
    const share = slot / groups;
    // The floor belongs to the group, before its side-by-side shares.
    // An explicit width remains per bar, centered in that bar's share.
    const width = this.spec.width?.px ?? barWidth(slot, groups);
    // The center of a series' share (see `Slot`), allocating nothing per bar.
    const offset = (s: Series) => {
      const { index, count, start, size } = this.#slotOf(s, frame, shares);
      return slot * (start - 0.5 + (size * (index + 0.5)) / count) - width / 2;
    };
    let reach = 0;
    for (const s of visible) {
      const near = offset(s);
      reach = Math.max(reach, -near, near + width);
    }
    const crowded = columns && columns.runs.length > 0 ? columns : undefined;
    // A series' lanes in a column: its share's, split as its slot splits it.
    const laneOf = (s: Series): readonly [number, number] => {
      const { index, count, start, size } = this.#slotOf(s, frame, shares);
      const first = Math.round(start * lanes);
      const own = Math.round(size * lanes);
      return [
        first + Math.round((index * own) / count),
        first + Math.round(((index + 1) * own) / count),
      ];
    };
    const span = (s: Series, center: number) => {
      const [from, to] = laneOf(s);
      return laneSpan(crowded!, columnOf(crowded!, center), from, to);
    };
    return {
      slot,
      share,
      width,
      reach,
      groups,
      // Centered in the series' share of the slot (stacks fill the slot).
      offset,
      columns: crowded,
      lane: laneOf,
      // In a column, each series has the lanes of its slot, edge to edge.
      start: crowded
        ? (s, center) => (inColumns(crowded, center) ? span(s, center)[0] : center + offset(s))
        : (s, center) => center + offset(s),
      thickness: crowded
        ? (s, center) => {
            if (!inColumns(crowded, center)) return width;
            const [from, to] = span(s, center);
            return to - from;
          }
        : () => width,
    };
  }

  /**
   * The positions the bars are planned over: their own, or of
   * every bar mark sharing their positions, merged, kept while theirs stay.
   */
  #positionsOf(peers: Peers | undefined): NumericArray {
    const bars = peers?.marks.filter((m): m is BarMark => m instanceof BarMark);
    if (!bars?.length) return this.#slotsOf().positions().values;
    // Every peer reads the roster's order, including only its visible
    // marks, so all ask for the same union, even from a hidden mark.
    const arrays = bars.map((m) => m.#slotsOf().positions().values);
    return arrays.length === 1 ? arrays[0]! : sharedPositions(bars, arrays);
  }

  /** The plan of the bars' columns along `along`, kept while its scale, positions, lanes, and pixel ratio stay. */
  #columnsOf(along: PositionScale, values: NumericArray, groups: number, ratio: number): Columns {
    const last = this.#columns;
    if (
      last?.scale === along &&
      last.values === values &&
      last.groups === groups &&
      last.ratio === ratio
    )
      return last.plan;
    const plan = planColumns(values, along, groups, ratio);
    this.#columns = { scale: along, values, groups, ratio, plan };
    return plan;
  }

  /**
   * A series' slot: on a category axis, the one the panel's marks share;
   * otherwise of `shares`. A method, not a closure per placement, so that
   * drawing loops keep one call target.
   */
  #slotOf(s: Series, frame: Pick<Frame, "groupSeries">, shares: BandShares | undefined): Slot {
    return shares ? shares.slotOf(s) : bandSlot(this, s, frame);
  }

  /** Bar-specific clearance, carried by bars so other marks do not load it. */
  clearDomain(
    domain: [number, number],
    low: number,
    high: number,
    pixels: number,
    type: AxisType,
    fit?: DomainFit,
  ): [number, number] {
    const padded = clearDomain(domain, low, high, pixels, type, fit);
    if (!fit) return padded;
    let scale: PositionScale | undefined;
    const half = pixels / 2;
    let room = 0;
    for (const { mark, series } of fit.marks) {
      if (
        !(mark instanceof BarMark) ||
        mark.#categorical ||
        mark.spec.width ||
        fit.axis !== mark.tooltip
      )
        continue;
      const bound = mark.bound?.[fit.axis];
      const name = bound?.kind === "scale" ? bound.scale : undefined;
      if (name !== fit.name || bound?.kind === "frame") continue;
      const groups = fit.groups(mark.spec.panel);
      const visible = series.filter((s) => s.length > 0 && !groups.hidden.has(s.key));
      const extent = mark.#positionExtent(visible, type === "log", fit.context.breaks);
      if (!extent) continue;
      scale ??= createScale(fit.context, padded, [0, pixels]);
      const { reach } = mark.placement(
        visible,
        scale,
        { hidden: groups.hidden, groupSeries: groups },
        true,
      );
      // Keep ordinary clearance's tiny-plot behavior when the group cannot fit.
      if (pixels > 4 * reach) {
        const d = Math.max(half - scale.map(extent[0]), scale.map(extent[1]) - half);
        // Symmetric room for the expansion factor d / (half - reach).
        room = Math.max(room, half * (1 - (half - reach) / d));
      }
    }
    // Apply the largest expansion once, with the solver's coordinate and limit rules.
    return room > 0 ? clearDomain(padded, room, room, pixels, type, fit) : padded;
  }

  /** Half-gap padding, keeping the raw extremes for painted-edge clearance. */
  #positionDomain(series: readonly Series[], log: boolean, breaks?: Breaks) {
    if (this.#categorical) return undefined;
    const extent = this.#positionExtent(series, log);
    return extent && this.#slotsOf().pad(extent, log, breaks);
  }

  #positionExtent(series: readonly Series[], log: boolean, breaks?: Breaks) {
    // Row revisions and break sets own their extrema; facet row buffers
    // remain stable across scenes.
    const caches = this.#positionExtents.get(
      this.rows(),
      () => new WeakMap<object, PositionExtents>(),
    );
    const key = breaks ?? (log ? LogScale : LinearScale);
    let cache = caches.get(key);
    if (!cache) {
      cache = new WeakMap();
      caches.set(key, cache);
    }
    return unionExtent(
      series.map((s) => {
        const key = s.rows ?? (this.#horizontal ? s.y : s.x);
        if (!cache.has(key)) {
          const positions = this.#horizontal ? { ...s, x: s.y, sorted: s.ySorted ?? false } : s;
          const extent = xExtent(positions, log);
          cache.set(
            key,
            breaks && extent?.some(breaks.hides, breaks)
              ? yExtent(
                  { ...positions, sorted: false, features: undefined },
                  -Infinity,
                  Infinity,
                  positions.x,
                  log,
                  undefined,
                  false,
                  breaks,
                )
              : extent,
          );
        }
        return cache.get(key);
      }),
    );
  }

  /**
   * The positions of a series to draw: those in view along x for vertical
   * bars, and beside the view as far as bars of a width of their own reach
   * into it.
   */
  range(s: Series, frame: Frame): readonly [number, number] {
    if (this.#horizontal) return [0, s.length];
    const { x } = frame;
    if (this.#categorical || !this.spec.width?.px) return visibleRange(s, x.domain[0], x.domain[1]);
    // As far as a bar's far edge from its position: its width, beside half a slot.
    const { reach } = this.placement([s], x, frame);
    const [a, b] = x.range;
    return visibleRange(s, x.invert(Math.min(a, b) - reach), x.invert(Math.max(a, b) + reach));
  }

  /**
   * Where a row's bar is drawn (an object reused by the next call), or
   * undefined when it is not drawn: a missing value or band, or a time an
   * axis break leaves out.
   */
  ends(s: Series, row: number, along: PositionScale, across: PositionScale): BarEnds | undefined {
    const horizontal = this.#horizontal;
    const band = (horizontal ? s.y : s.x)[row]!;
    // On a panel's own categories, chart bands are read through their places (see placeAt).
    const places = s.places?.[horizontal ? "y" : "x"];
    const at = places && band >= 0 ? places.at(band) : band;
    const value = (horizontal ? s.x : s.y)[row]!;
    if (!Number.isFinite(value) || (this.#categorical && at < 0) || along.breaks?.hides(at))
      return undefined;
    // A zero base has no place on a log axis; bars grow from its low end.
    const zero = across.type === "log" ? across.range[0] : across.map(0);
    const base = (horizontal ? s.x0 : s.y0)?.[row] ?? Number.NaN;
    const center = along.map(at);
    const tip = across.map(value);
    let root = Number.isFinite(base) ? across.map(base) : zero;
    if (!Number.isFinite(root)) root = zero;
    if (!(Number.isFinite(center) && Number.isFinite(tip))) return undefined;
    placed.at = at;
    placed.center = center;
    placed.tip = tip;
    placed.root = root;
    return placed;
  }

  /** A key of the colors a field gives the bars' rows (the feature compiler's), as points list theirs. */
  legends(series: readonly Series[]): LegendPart[] {
    return series[0]?.features?.legends?.() ?? [];
  }

  /** Room past the bars' ends for their labels; stacked labels, and those placed inside, sit inside. */
  headroom(series: readonly Series[], context: BandContext): number {
    const place = this.#labelOptions.place;
    if (!this.spec.labels || this.spec.stack || place?.outside === false || series.length === 0)
      return 0;
    const offset = place?.offset ?? LABEL_GAP;
    const paint = labelPaint(context.theme, this.#labelOptions.style);
    // Labels in boxes take their boxes' room.
    const [top, right, bottom, left] = paint.background ? paint.padding : [0, 0, 0, 0];
    if (!this.#horizontal)
      return (paint.background ? paint.lineHeight + top + bottom : paint.size) + offset + 2;
    // Horizontal labels are as wide as their text: judge by the extremes.
    const extent = this.xExtent(series, false);
    if (!extent) return 0;
    const format = this.#format(context);
    const widest = Math.max(...extent.map((value) => estimateText(format(value), paint.css)));
    return widest + left + right + offset + 2;
  }

  /** The value formatter for labels, kept while the locale and features stay the same. */
  #format(context: Pick<Frame, "locale" | "features">): Formatter {
    const { locale, features } = context;
    let cached = this.#formatter;
    if (!cached || cached.locale !== locale || cached.features !== features) {
      const options = this.#labelOptions;
      // The default formatting of `formatNumber`, without its lookups per value.
      const whole = numberFormatter({ maximumFractionDigits: 2 }, locale);
      const small = numberFormatter({ maximumSignificantDigits: 3 }, locale);
      const format =
        (options.pattern
          ? features?.of(this)?.format?.(options.format!, locale, "bar labels.format")
          : options.format && plainFormatter(options.format, false, "UTC", locale)) ??
        (this.#fill && options.field === undefined
          ? shareFormatter(locale)
          : (value: number) => (Math.abs(value) >= 1 || value === 0 ? whole(value) : small(value)));
      cached = { locale, features, format };
      this.#formatter = cached;
    }
    return cached.format;
  }

  /** Distinct x values of the table and their spacing, which bar widths follow. */
  #slotsOf(): Slots {
    this.#slots ??= new Slots(() => this.rows(), this.#position);
    return this.#slots;
  }
}

/** Pixels between a bar's end and its label (`place.offset`'s default), and between neighbors' labels. */
const LABEL_GAP = 4;
/** The text anchor of each alignment of a label's lines, and how far along its width each anchor is. */
const ANCHORS = { start: "start", center: "middle", end: "end" } as const;
const SHARES = { start: 0, middle: 0.5, end: 1 } as const;

/** Value labels' paint: the theme's text, the color of plain text, and the labels' style over them. */
function labelPaint(theme: Theme, style: Frozen<TextStyle> | undefined): TextPaint {
  const paint = textPaint([
    theme.roles.text,
    { color: theme.text },
    style as TextStyle | undefined,
  ]);
  // The style's line height, for parts of other sizes.
  return { ...paint, lineRatio: style?.lineHeight ?? theme.roles.text.lineHeight };
}

interface LabelGroup {
  anchor: TextGeometry["anchor"];
  fill: string;
  halo: boolean;
  items: { x: number; y: number; text: Written }[];
  /**
   * Where the panel's placer places them: per label, its box as painted
   * (x, y, width, height) and its turn (see `DrawnLabels`).
   */
  boxes?: number[] | undefined;
  turns?: number[] | undefined;
  /**
   * In charts that animate changed values, per label: its bar's name, the
   * value it shows, its row, and where its text starts along x; and the
   * series it is of, and that series' value field.
   */
  named?:
    | {
        names: (string | number)[];
        values: number[];
        rows: number[];
        starts: number[];
        series: string;
        field: string | undefined;
      }
    | undefined;
}

/** In charts that animate changed values, a label's bar's name, the value it shows, its row, and its series. */
interface NamedLabel {
  name: string | number;
  value: number;
  row: number;
  series: string;
  /** The series' value field, whose display its value labels write through. */
  field: string | undefined;
}

/** A label's text, or its parts where they have looks of their own. */
type Written = string | PartText;

/**
 * Value labels of one bar mark, collected per series: past each bar's end,
 * or inside it when that would leave the plot, or for stacks centered in
 * each segment. Widths are measured as the chart measures text; labels
 * that do not fit, or whose bars are shorter than `minLength`, are left
 * out, and values are only written for bars that could show them. Labels
 * in the theme's text draw as text marks do; in a style of their own, as
 * positioned text (fonts, sizes, boxes).
 */
class ValueLabels {
  readonly #format: Formatter;
  readonly #frame: Frame;
  readonly #horizontal: boolean;
  readonly #stacked: boolean;
  /** Whether the bars are stacked to their shares, which their value labels write. */
  readonly #shares: boolean;
  /** The mark's `halo`: what labels that need one get. */
  readonly #halo: Halo | undefined;
  readonly #paint: TextPaint;
  /** The labels' own color, which they keep inside bars too. */
  readonly #color: string | undefined;
  /** Whether the labels draw as plain text (the theme's font and size). */
  readonly #plain: boolean;
  readonly #minLength: number;
  /** Each row's text of a `field` or of parts (`content`), instead of its value. */
  readonly #field: ContentWriter | undefined;
  /** Each row's parts, where they have looks of their own. */
  readonly #styled: ContentWriter["styled"];
  readonly #size: number;
  /** Room a label's box adds beside its text. */
  readonly #padding: number;
  /** Pixels between a label and the edge of its bar it stands at (`place.offset`). */
  readonly #offset: number;
  /** What text inside a bar contrasts with: the background, or a page of the theme's kind. */
  readonly #backdrop: string;
  /**
   * Whether the panel's placer places them (a label of their group gives
   * way, see `Frame.placedGroups`): each geometry drawing them is recorded
   * (`drawnLabels`), with each label's box, the one `#fits` last found in
   * the plot, and its turn, `#turn`.
   */
  readonly #placed: boolean;
  /** There, how far labels paint past their boxes, without a halo and with one. */
  readonly #reach: readonly [number, number] | undefined;
  #box: readonly [x: number, y: number, width: number, height: number] | undefined;
  #turn = 0;
  #groups = new Map<string, LabelGroup>();
  /** The name of the label being added, in charts that animate changed values. */
  #named: NamedLabel | undefined;
  /** The bars' table, whose row identities name bars missing their `itemKey` value. */
  readonly #table: Table;

  constructor(
    format: Formatter,
    frame: Frame,
    horizontal: boolean,
    stacked: boolean | "fill",
    halo: Halo | undefined,
    options: LabelOptions,
    table: Table,
    features: MarkFeatures | undefined,
    fields: Pick<ChartFields, "of" | "zone"> | undefined,
    placed: boolean,
  ) {
    const { theme } = frame;
    this.#format = format;
    this.#frame = frame;
    this.#table = table;
    this.#horizontal = horizontal;
    this.#stacked = !!stacked;
    this.#shares = stacked === "fill";
    this.#halo = halo;
    const style = options.style && frame.read(options.style, "bar labels.style");
    const paint = labelPaint(theme, style);
    this.#paint = paint;
    this.#color = style?.color;
    this.#styled = features?.content?.styled;
    this.#plain =
      !this.#styled &&
      // Lines aligned other than as their place anchors them are drawn as items.
      paint.align === undefined &&
      paint.font === theme.font &&
      paint.size === theme.fontSize &&
      paint.weight === 400 &&
      !paint.italic &&
      paint.opacity === 1 &&
      paint.lineHeight === theme.style.text.lineHeight &&
      !paint.background;
    this.#minLength = options.minLength ?? 0;
    // Labels in boxes take their boxes' room: their line height and padding.
    const [top, right, bottom, left] = paint.background ? paint.padding : [0, 0, 0, 0];
    this.#size = paint.background ? paint.lineHeight + top + bottom : paint.size;
    this.#padding = left + right;
    this.#offset = options.place?.offset ?? LABEL_GAP;
    this.#backdrop = surface(theme);
    const field = options.field;
    if (field !== undefined) this.#field = (row) => fieldText(table, field, row, format);
    // Through the display of the field they write, but for shares, which are in other units.
    if (fields && (field !== undefined || !this.#shares))
      this.#field = displayedText(fields, table, options, frame.locale, format);
    if (features?.content) this.#field = features.content;
    this.#placed = placed;
    if (placed)
      this.#reach = [paintedReach(paint, undefined), paintedReach(paint, labelHalo(halo, frame))];
  }

  /**
   * A label's text: the value written, the row's `field`, or its parts, of
   * the series `series` names; written only once its bar can show it. In a
   * value transition's frames, parts writing the value measure with `count`.
   */
  text(
    value: number,
    row: number,
    series: string,
    field?: string,
    count?: MeasureText,
  ): () => Written {
    const styled = this.#styled;
    // Values of a field of times are written as times; shares are numbers.
    const time =
      !this.#shares && field !== undefined && this.#table.kind(field as never) === "time";
    if (styled)
      return () => styled(row, series, value, time, this.#paint, this.#frame, field, count);
    return this.#field
      ? () => this.#field!(row, series, value, time, field)
      : () => this.#format(value);
  }

  /**
   * Whether bars `width` thick, with neighbors `spacing` apart, can carry
   * any label, so series that cannot are skipped without formatting.
   */
  fits(width: number, spacing: number, stacked: boolean): boolean {
    // Labels of parts are as large as their parts: each is fitted as placed (`#thick`).
    if (this.#styled) return true;
    if (this.#horizontal) return width >= this.#size * (stacked ? 1 : 0.9);
    const digit = this.#width("0");
    return stacked ? width >= digit + 2 : spacing >= digit + LABEL_GAP;
  }

  /**
   * A bar's label where `place` puts it: inside stacked bars' segments
   * (centered by default) and bars whose labels go inside, else past the
   * bar's end.
   */
  add(
    label: () => Written,
    middle: number,
    root: number,
    tip: number,
    width: number,
    spacing: number,
    fill: string,
    opacity: number,
    cap: number,
    place: Frozen<BarLabelPlaceSpec> | undefined,
    turn: number,
    named?: NamedLabel,
  ) {
    this.#turn = turn;
    this.#named = named;
    if (this.#stacked || place?.outside === false)
      this.inside(
        label,
        middle,
        root,
        tip,
        width,
        fill,
        opacity,
        place?.attachment ?? (this.#stacked ? "center" : "end"),
      );
    else this.outside(label, middle, root, tip, spacing, fill, opacity, width, cap);
    this.#named = undefined;
  }

  /**
   * A label past the bar's end, or just inside it when past would leave the
   * plot. `middle` is the bar's center across its thickness; `spacing` the
   * distance to the neighboring bars' centers; `cap` the radius of the bar's
   * rounded end, which labels inside keep clear of.
   */
  outside(
    label: () => Written,
    middle: number,
    root: number,
    tip: number,
    spacing: number,
    fill: string,
    opacity: number,
    thickness: number,
    cap: number,
  ) {
    if (Math.abs(tip - root) < this.#minLength) return;
    const offset = this.#offset;
    if (!this.#horizontal) {
      if (!this.#inPlot(middle, tip)) return;
      const text = label();
      const width = this.#width(text);
      const size = this.#height(text);
      // Wider labels would run into the neighboring bars' labels.
      if (width + LABEL_GAP > spacing) return;
      const up = tip <= root;
      const past = up ? tip - offset - size / 2 : tip + offset + size / 2;
      if (this.#fits(middle - width / 2, past - size / 2, width, size)) {
        this.#add("middle", this.#color ?? this.#frame.theme.text, true, middle, past, text);
        return;
      }
      // Text wider than the flat part of a rounded end starts below the corners.
      const clear = offset + (width > thickness - 2 * cap ? cap : 0);
      const inside = up ? tip + clear + size / 2 : tip - clear - size / 2;
      if (
        Math.abs(tip - root) >= size + clear &&
        this.#fits(middle - width / 2, inside - size / 2, width, size)
      )
        this.#inside("middle", fill, opacity, middle, inside, text);
      return;
    }
    if (!this.#inPlot(tip, middle)) return;
    const text = label();
    const width = this.#width(text);
    const size = this.#height(text);
    if (!this.#thick(text, size, thickness)) return;
    const forward = tip >= root;
    const past = forward ? tip + offset : tip - offset;
    const top = middle - size / 2;
    if (this.#fits(forward ? past : past - width, top, width, size)) {
      this.#add(
        forward ? "start" : "end",
        this.#color ?? this.#frame.theme.text,
        true,
        past,
        middle,
        text,
      );
      return;
    }
    const clear = offset + (size > thickness - 2 * cap ? cap : 0);
    const inside = forward ? tip - clear : tip + clear;
    if (
      Math.abs(tip - root) >= width + clear &&
      this.#fits(forward ? inside - width : inside, top, width, size)
    )
      this.#inside(forward ? "end" : "start", fill, opacity, inside, middle, text);
  }

  /**
   * A label inside the visible part of a bar or stacked segment, at its
   * root, middle, or tip (`attachment`), when it has room there.
   */
  inside(
    label: () => Written,
    middle: number,
    root: number,
    tip: number,
    width: number,
    fill: string,
    opacity: number,
    attachment: "start" | "center" | "end",
  ) {
    if (Math.abs(tip - root) < this.#minLength) return;
    const { plot } = this.#frame;
    const [min, max] = this.#horizontal
      ? [plot.x, plot.x + plot.width]
      : [plot.y, plot.y + plot.height];
    const a = Math.max(min, Math.min(root, tip));
    const b = Math.min(max, Math.max(root, tip));
    const length = b - a;
    // Labels at the root or tip stand `offset` in from it, and fit where
    // their text and offset do; centered ones keep clear of both ends.
    const centered = attachment === "center";
    const offset = this.#offset;
    const gap = centered ? 2 : offset;
    // Labels of parts are as large as their parts: measured once written.
    if (length <= 0 || (!this.#horizontal && !this.#styled && length < this.#size + gap)) return;
    const text = label();
    const textWidth = this.#width(text);
    const size = this.#height(text);
    if (this.#horizontal && !this.#thick(text, size, width)) return;
    const room = this.#horizontal ? length - (centered ? LABEL_GAP : offset) : width - 2;
    if (textWidth > room || (!this.#horizontal && length < size + gap)) return;
    // From the visible root or tip, the offset and half the text along the bar.
    const toward = tip >= root ? 1 : -1;
    const inset = offset + (this.#horizontal ? textWidth : size) / 2;
    const along = centered
      ? (a + b) / 2
      : attachment === "start"
        ? (toward > 0 ? a : b) + toward * inset
        : (toward > 0 ? b : a) - toward * inset;
    const [x, y] = this.#horizontal ? [along, middle] : [middle, along];
    if (this.#fits(x - textWidth / 2, y - size / 2, textWidth, size))
      this.#inside("middle", fill, opacity, x, y, text);
  }

  /** The labels' geometry for the series `key`; starts the next series. */
  flush(key: string): Geometry[] {
    const out: Geometry[] = [];
    for (const [stage, group] of this.#groups) {
      const drawn = this.#geometry(key, stage, group);
      // What the panel's placer asks for, and leaves labels out of: drawn
      // again with those it keeps, their names for value transitions too.
      if (this.#placed)
        drawnLabels.set(drawn, {
          boxes: group.boxes!,
          turns: group.turns!,
          subset: (kept) => {
            const pick = <T>(list: readonly T[]) => kept.map((i) => list[i]!);
            const { named } = group;
            return this.#geometry(key, stage, {
              ...group,
              items: pick(group.items),
              named: named && {
                ...named,
                names: pick(named.names),
                values: pick(named.values),
                rows: pick(named.rows),
                starts: pick(named.starts),
              },
            });
          },
        });
      out.push(drawn);
    }
    this.#groups = new Map();
    return out;
  }

  /** The geometry of `group`'s labels, of stage `stage` of the series `key`. */
  #geometry(key: string, stage: string, group: LabelGroup): Geometry {
    const frame = this.#frame;
    // Labels in boxes are drawn on their boxes.
    const box = this.#paint.background;
    const halo = group.halo
      ? labelHalo(this.#halo, box ? { ...frame, surface: box.fill } : frame)
      : undefined;
    // Labels named for value transitions, which count through the values
    // between where they write the value (alone, or a part of their
    // content); their text written for another. In frames, the number
    // is measured with `count`, by its shape.
    const { named } = group;
    const write = (i: number, value: number, count?: MeasureText) =>
      this.text(value, named!.rows[i]!, named!.series, named!.field, count)();
    const record = named && {
      names: named.names,
      table: this.#table,
      generation: this.#table.generation,
      of: key,
      starts: named.starts,
      anchor: group.anchor,
      values: !this.#field || this.#field.counts ? named.values : undefined,
      // As frames lay it out: by its number's shape, but in plain text, which renderers lay out.
      offset: (i: number, value: number, count: MeasureText) =>
        SHARES[group.anchor] * this.#width(write(i, value, count), this.#plain ? undefined : count),
    };
    if (!this.#plain) {
      const paint = { ...this.#paint, color: group.fill };
      // The block stands where its place anchors it; its lines align in it as its style says.
      const lines = paint.align === undefined ? group.anchor : ANCHORS[paint.align];
      const itemsAt = (text: Written, x: number, y: number, count?: MeasureText) => {
        // Parts are drawn in their block, its middle at the label's place.
        if (typeof text !== "string")
          return text.items(text.box(x, y, group.anchor, paint), lines, paint, halo);
        // Moved from the block's anchor to its lines', across the block's width.
        const along = SHARES[lines] - SHARES[group.anchor];
        const at = {
          x: along ? x + along * this.#width(text, count) : x,
          y,
          anchor: lines,
          baseline: "middle",
          angle: 0,
        } as const;
        // Placed by their middle, labels are drawn from their first line.
        const made = textItem(
          text,
          centeredLines(text, at, paint),
          paint,
          frame.surface ?? surface(frame.theme),
          count ?? frame.measure,
        );
        return [halo ? { ...made, halo } : made];
      };
      const owners: number[] = [];
      const items = group.items.flatMap(({ x, y, text }, i) => {
        const made = itemsAt(text, x, y);
        if (record) for (const _ of made) owners.push(i);
        return made;
      });
      const labels: LabelsGeometry = {
        kind: "labels",
        draw: labelsDrawing,
        key: `${key}|${stage}`,
        items,
        attached: true,
      };
      if (record)
        labels.named = {
          ...record,
          at: group.items.flatMap(({ x, y }) => [x, y]),
          owners,
          write: (i, numbers, at, count) =>
            itemsAt(write(i, numbers[i]!, count), at[i * 2]!, at[i * 2 + 1]!, count),
        };
      return labels;
    }
    const coords = frame.floats(key, stage, group.items.length * 2);
    group.items.forEach((item, i) => {
      coords[i * 2] = item.x;
      coords[i * 2 + 1] = item.y;
    });
    const text: TextGeometry = {
      kind: "text",
      draw: textDrawing,
      key: `${key}|${stage}`,
      attached: true,
      fill: group.fill,
      anchor: group.anchor,
      halo,
      coords,
      // Labels of parts are never plain.
      labels: group.items.map((item) => item.text as string),
      count: group.items.length,
    };
    if (record) text.named = { ...record, write: (i, numbers) => write(i, numbers[i]!) as string };
    return text;
  }

  /** A label's width, its text measured with `measure` (`count` in a value transition's frames). */
  #width(text: Written, measure = this.#frame.measure): number {
    return (
      (typeof text === "string" ? measure(text, this.#paint.css) : text.lines.width) + this.#padding
    );
  }

  /**
   * How tall a label is: its box's, or its text's, with its lines after the
   * first; of parts, as their own sizes make them.
   */
  #height(text: Written): number {
    const { lineHeight, background } = this.#paint;
    if (typeof text === "string") return this.#size + (lineCount(text) - 1) * lineHeight;
    return background ? text.lines.height + this.#size - lineHeight : text.size;
  }

  #inPlot(x: number, y: number): boolean {
    const { plot } = this.#frame;
    return x >= plot.x && x <= plot.x + plot.width && y >= plot.y && y <= plot.y + plot.height;
  }

  /**
   * Whether a label's box lies inside the plot, which a label that fits
   * takes (`#box`, which the panel's placer may still leave out).
   */
  #fits(x: number, y: number, width: number, height: number): boolean {
    // A label that writes nothing takes no place, so it hides no other.
    if (width <= this.#padding) return false;
    const { plot } = this.#frame;
    if (this.#placed) this.#box = [x, y, width, height];
    return (
      x >= plot.x &&
      x + width <= plot.x + plot.width &&
      y >= plot.y &&
      y + height <= plot.y + plot.height
    );
  }

  /**
   * Whether a horizontal bar `thickness` thick carries a label `size` tall:
   * as `fits` finds for plain labels, and for labels of parts, by their
   * own size.
   */
  #thick(text: Written, size: number, thickness: number): boolean {
    return typeof text === "string" || size * (this.#stacked ? 1 : 0.9) <= thickness;
  }

  /**
   * Text on a bar takes the labels' own color, or else contrasts with the
   * bar's color over the backdrop; colors it cannot read get the theme's
   * text color with a halo.
   */
  #inside(
    anchor: TextGeometry["anchor"],
    fill: string,
    opacity: number,
    x: number,
    y: number,
    text: Written,
  ) {
    if (this.#color !== undefined) {
      this.#add(anchor, this.#color, false, x, y, text);
      return;
    }
    const color = contrastingText(fill, opacity, this.#backdrop);
    this.#add(anchor, color ?? this.#frame.theme.text, color === undefined, x, y, text);
  }

  #add(
    anchor: TextGeometry["anchor"],
    fill: string,
    halo: boolean,
    x: number,
    y: number,
    text: Written,
  ) {
    halo &&= this.#halo !== false;
    const stage = `labels ${anchor} ${fill} ${halo}`;
    let group = this.#groups.get(stage);
    if (!group) {
      group = { anchor, fill, halo, items: [] };
      this.#groups.set(stage, group);
    }
    group.items.push({ x, y, text });
    if (this.#placed) {
      // Its box as painted, which the panel's placer keeps others off, and its turn.
      const r = this.#reach![+halo]!;
      const [bx, by, width, height] = this.#box!;
      group.boxes ??= [];
      group.turns ??= [];
      group.boxes.push(bx - r, by - r, width + 2 * r, height + 2 * r);
      group.turns.push(this.#turn);
    }
    const named = this.#named;
    if (named) {
      const { name, value, row, series, field } = named;
      group.named ??= { names: [], values: [], rows: [], starts: [], series, field };
      group.named.names.push(name);
      group.named.values.push(value);
      group.named.rows.push(row);
      // Where its text starts, by its anchor's share of its width.
      group.named.starts.push(x - SHARES[anchor] * this.#width(text));
    }
  }
}

/** A row's value of a category or number field as a label writes it. */
function fieldText(table: Table, field: string, row: number, format: Formatter): string {
  const value = table.value(field as never, row);
  return value === null ? "" : typeof value === "number" ? format(value) : value;
}

/**
 * Writes labels of values, or of a `field`, through the displays `fields`
 * give the fields they are of, `options`' format over them (as `format`
 * writes it, a pattern), and times without a display as dates; missing
 * values are left blank.
 */
function displayedText(
  fields: Pick<ChartFields, "of" | "zone">,
  table: Table,
  options: LabelOptions,
  locale: string | undefined,
  format: Formatter,
): ContentWriter {
  const { zone } = fields;
  const writers = new Map<string | undefined, (value: number | string | null) => string>();
  const write = (name: string | undefined, value: number | string | null) => {
    let writer = writers.get(name);
    if (!writer) {
      const time = name !== undefined && table.kind(name as never) === "time";
      const own =
        options.format &&
        (options.pattern ? format : plainFormatter(options.format, time, zone, locale));
      const plain = own ?? (time ? (at: number) => formatTime(at, zone, locale) : format);
      const shown = name === undefined ? undefined : fields.of(table, name);
      writer =
        shown?.writer(own, undefined, "") ??
        ((value) => (value === null ? "" : typeof value === "number" ? plain(value) : value));
      writers.set(name, writer);
    }
    return writer(value);
  };
  const { field } = options;
  return Object.assign(
    (row: number, _series: string, value: number, _time?: boolean, of?: string) =>
      field !== undefined
        ? write(field, table.value(field as never, row))
        : Number.isFinite(value)
          ? write(of, value)
          : "",
    { counts: field === undefined },
  );
}

/**
 * Whether a table's positions strictly increase (NaN breaks it), checked
 * again only for the rows appended since, while the positions array is the
 * table's own column view of unchanged rows; other arrays (band indices) are
 * checked once each.
 */
class IncreasingRows {
  #positions: ArrayLike<number> | undefined;
  #version = -1;
  #table: Table | undefined;
  #modified = -1;
  /** Row identities checked so far: up to, not including, this one. */
  #end = 0;
  #increasing = false;

  /** `column`: positions are a field's values, so rows keep theirs as rows stream. */
  check(table: Table, positions: ArrayLike<number>, column: boolean): boolean {
    // A replace can change values in an array the table hands out again.
    if (positions === this.#positions && table.version === this.#version) return this.#increasing;
    const end = table.rowOffset + table.length;
    // Rows only added at the end and dropped from the front since: the
    // ones already checked still increase, so only the rest need checking.
    const continues =
      column &&
      this.#table === table &&
      this.#modified === table.modifiedVersion &&
      this.#increasing &&
      this.#end > table.rowOffset &&
      end >= this.#end;
    let from = continues ? this.#end - table.rowOffset : 1;
    let increasing = true;
    for (from = Math.max(1, from); from < positions.length; from++) {
      if (!(positions[from]! > positions[from - 1]!)) {
        increasing = false;
        break;
      }
    }
    this.#positions = positions;
    this.#version = table.version;
    this.#table = table;
    this.#modified = table.modifiedVersion;
    this.#end = end;
    this.#increasing = increasing;
    return increasing;
  }
}

/**
 * Stacks bars that share a position within each stack `groupOf` names (one
 * for every series by default): at each position, positive values away
 * from zero one way and negative values the other, each series on top of
 * the previous ones of its stack, a hidden one counting as zero. Writes
 * each series' rows' tops and bases into the arrays `ends` gives it, and
 * with `fill`, values as shares of their stack's total at their position,
 * whose totals each row takes in the array `totals` gives. Positions are
 * x, or y for horizontal bars (`horizontal`, once they swapped axes).
 */
function stackInto(
  series: readonly Series[],
  shown: readonly boolean[],
  horizontal: boolean,
  bands: boolean,
  groupOf: (s: Series) => string,
  ends: (s: Series) => readonly [Float64Array, Float64Array],
  totals?: (s: Series) => Float64Array,
): void {
  const sums = fillTotals(series, shown, horizontal, bands, groupOf, !!totals);
  const positive = new Map<string, Map<number, number>>();
  const negative = new Map<string, Map<number, number>>();
  series.forEach((s, i) => {
    const group = groupOf(s);
    const own = sums?.get(group);
    const up = positive.get(group) ?? new Map<number, number>();
    const down = negative.get(group) ?? new Map<number, number>();
    positive.set(group, up);
    negative.set(group, down);
    const [top, base] = ends(s);
    const rowTotals = totals?.(s);
    const positions = horizontal ? s.y : s.x;
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      const at = positions[row]!;
      if (!(bands ? at >= 0 : Number.isFinite(at))) continue;
      const total = own?.get(at) ?? 0;
      if (rowTotals) rowTotals[row] = total;
      const raw = shown[i] ? s.values[row]! : 0;
      const value = own && Number.isFinite(raw) ? (total > 0 ? raw / total : 0) : raw;
      if (!Number.isFinite(value)) continue;
      const stack = value >= 0 ? up : down;
      const below = stack.get(at) ?? 0;
      base[row] = below;
      top[row] = below + value;
      stack.set(at, below + value);
    }
  });
}

/**
 * Each stack's totals at its positions, by stack (see `stackInto`), for
 * stacks of shares (`fill`); undefined otherwise.
 */
function fillTotals(
  series: readonly Series[],
  shown: readonly boolean[],
  horizontal: boolean,
  bands: boolean,
  groupOf: (s: Series) => string,
  fill: boolean,
): Map<string, Map<number, number>> | undefined {
  if (!fill) return undefined;
  const out = new Map<string, Map<number, number>>();
  series.forEach((s, l) => {
    const group = groupOf(s);
    const totals = out.get(group) ?? new Map<number, number>();
    out.set(group, totals);
    if (!shown[l]) return;
    const positions = horizontal ? s.y : s.x;
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      const at = positions[row]!;
      if (!(bands ? at >= 0 : Number.isFinite(at))) continue;
      const raw = s.values[row]!;
      requireContribution(raw, `bar stack "fill" row ${row}`);
      if (Number.isFinite(raw)) {
        const total = (totals.get(at) ?? 0) + raw;
        if (!Number.isFinite(total))
          throw new RangeError(
            'bar stack "fill": total exceeds finite numeric range; rescale the values',
          );
        totals.set(at, total);
      }
    }
  });
  return out;
}

/**
 * Bars stacked from scratch: in arrays by row, which series of one value
 * field share (they hold disjoint rows of it), and with `fill`, the
 * totals of their stacks by row, which every series of one array of
 * totals shares (see `totalsKey`).
 */
function stackBars(
  series: readonly Series[],
  shown: readonly boolean[],
  fill: boolean,
  bands: boolean,
  groupOf: (s: Series) => string,
  totalsKey: (s: Series) => string,
): Stack {
  const byField = new Map<string, readonly [Float64Array, Float64Array]>();
  const byTotals = new Map<string, Float64Array>();
  const ends = (s: Series) => {
    // A series without a field of the table (positions of its own) has its own arrays.
    const key = s.field ?? s.key;
    let arrays = byField.get(key);
    if (!arrays) {
      arrays = [nans(s.values.length), nans(s.values.length)];
      byField.set(key, arrays);
    }
    return arrays;
  };
  const totalsOf = (s: Series) => {
    const key = totalsKey(s);
    let totals = byTotals.get(key);
    if (!totals) {
      totals = new Float64Array(s.values.length);
      byTotals.set(key, totals);
    }
    return totals;
  };
  stackInto(series, shown, false, bands, groupOf, ends, fill ? totalsOf : undefined);
  return {
    tops: series.map((s) => ends(s)[0]),
    bases: series.map((s) => ends(s)[1]),
    totals: fill ? series.map(totalsOf) : undefined,
  };
}

/** An array of `length` NaNs: stack ends of rows not stacked are not drawn. */
function nans(length: number): Float64Array {
  return new Float64Array(length).fill(Number.NaN);
}

/**
 * Bars. With a category x, each value gets a band; with numeric or time x,
 * bars are centered on their x values. A category y makes bars horizontal,
 * as `orient: "y"` does on any y.
 *
 * ```ts
 * bar(sales, { x: "region", y: ["2025", "2026"] })
 * bar(sales, { x: "revenue", y: "region" })
 * bar(ranked, { x: "value", y: "rank", orient: "y" })
 * bar(requests, { x: "minute", y: "count", series: "status", stack: true })
 * ```
 */
export function bar<D extends MarkData>(
  data: D,
  options: BarOptions<SchemaIn<D>>,
): TableMark<Frozen<BarSpec>, SchemaIn<D>> {
  return tableMark(BarMark, "bar", BAR_NAMES, data, options);
}
