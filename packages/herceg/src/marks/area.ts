import type { NumericArray } from "../data/column.ts";
import type { RowView } from "../data/row-view.ts";
import type { CategoryField, NumericField, PositionField, Schema, Table } from "../data/table.ts";
import { areaDrawing } from "../draw/area.ts";
import type { Breaks } from "../lod/m4.ts";
import type { Polyline } from "../lod/polyline.ts";
import { asksFeatures, type MarkFeatures } from "../model/features.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { AREA_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import type { AreaGeometry, Geometry } from "../scene/scene.ts";
import type { StackGroup } from "../spec/encoding.ts";
import { ChartError } from "../spec/errors.ts";
import type {
  AreaSpec,
  AreaStack,
  Clip,
  Curve,
  Dodge,
  Frozen,
  StackGaps,
  StackOrder,
  StackSpec,
  StackSupport,
  SymbolName,
} from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { dodgeGroup, STILL } from "./dodge.ts";
import type {
  AreaLabels,
  Condition,
  Continuity,
  CssColor,
  FieldCoordinate,
  ItemKeyed,
  MarkStyle,
  PairNameOf,
  SeriesEncodings,
  SeriesName,
} from "./encoding.ts";
import { definedFields } from "./line.ts";
import {
  type AxisFormat,
  type BandContext,
  type Bands,
  buildSeries,
  CATEGORY,
  categoryBands,
  categoryIndices,
  checkItemKey,
  checkOption,
  type Dodging,
  type Frame,
  frozen,
  keepsMissing,
  type MARK,
  type Mark,
  type MarkKey,
  type MarkSources,
  NUMERIC,
  ownColor,
  type Palette,
  painted,
  pairsOf,
  requireField,
  SeriesSplitter,
  seriesOf,
  type TableMark,
  valueKind,
} from "./mark.ts";
import {
  bandOrder,
  copiesPoints,
  POSITION,
  positionsExtent,
  type Roles,
  rolesOf,
  traceFrame,
  traceSeries,
  untranspose,
  withBands,
} from "./orient.ts";
import { bindRows, offAxis, type RowBindings } from "./row-bindings.ts";
import { isRowView, type MarkRows, rowsOf } from "./rows.ts";
import {
  isSortedSubset,
  type LayerEdges,
  lowerPosition,
  rangeText,
  rowOf,
  type Series,
  xExtent,
  yExtent,
} from "./series.ts";
import { RowStack } from "./stack.ts";
import { offsetLayers, stackError, stackInspection, stackPointText } from "./stack-offset.ts";
import { checkTooltip, type MarkTooltip, type SeriesTooltip } from "./tooltip-fields.ts";
import {
  curveLayers,
  curveRows,
  IndexUse,
  type TraceFrame,
  traceBand,
  traceBandWith,
  traceCurvedLayers,
  tracePath,
  unionExtent,
} from "./trace.ts";
import { type StackLayer, type StackRules, stackedRows, UnionStack } from "./union-stack.ts";

interface AreaCommon<S extends Schema> extends ItemKeyed<S>, SelectionLooks {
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
   * On a category position axis, with no stack: `true`, with `series`, each
   * series' area through its share of the bands, on the bars splitting rows
   * by that field (see `Dodge`); `{ group }`, through the slot of that group.
   */
  dodge?: Dodge;
  /** Constant fill color for every area of the mark. */
  fill?: string;
  fillOpacity?: number;
  /** Outline the top edge; on by default for unstacked areas filled to zero, or with `stroke`. */
  line?: boolean;
  /** Outline color; each area's own color by default. */
  stroke?: string;
  /** Outline width in pixels; the theme's line width by default. */
  strokeWidth?: number;
  /** From 0 to 1: the outline's. */
  strokeOpacity?: number;
  /** From 0 to 1: the whole mark's, fill and outline. */
  opacity?: number;
  /**
   * The areas' fill: a category field (which splits the rows into an area
   * per value unless `series` says otherwise), or a color. The short form
   * of `encode.color`; `fill` wins over it.
   */
  color?: CategoryField<S> | CssColor;
  /**
   * Channels: color, fill, stroke, opacity. One reading rows (a field
   * other than the series', a condition) changes the area's look along its
   * series, whose positions must then ascend, and not in a stack.
   */
  encode?: SeriesEncodings<S, "color" | "fill" | "stroke" | "opacity">;
  /** Looks by series (`by`), and the markers' look. */
  style?: Pick<MarkStyle<S>, "by" | "marker">;
  /**
   * A marker at each observation on the areas' value edges (a stack's
   * layer at its top), a lone one included: a circle (`true`) or the
   * shape named.
   */
  markers?: boolean | SymbolName;
  /** Which observations the areas connect; a series field's stack breaks where a layer's runs do. */
  continuity?: Continuity<S>;
  /**
   * Rows to leave out, as gaps: the areas fill only where it holds. A
   * series field's stack breaks where it leaves a layer's rows out, and a
   * series it leaves out wholly is no layer.
   */
  where?: Condition;
  /** How the area's edges join their points (see `Curve`); "linear" by default. */
  curve?: Curve;
  label?: SeriesName<S>;
  /**
   * Names of their own for the series of several value fields split by a
   * series field, each pair by its parts: `[{ field: "cost", value:
   * "South", name: "Southern costs" }]`. Pairs not named here take `label`'s
   * parts, else "Revenue, North".
   */
  pairNames?: readonly PairNameOf<S>[];
  /** A label following each area's value edge (a band's `edge`). */
  labels?: AreaLabels<S>;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** Where the areas are drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  id?: string;
}

/** Areas of values filled to zero or stacked: their series and stacking. */
interface Filled<S extends Schema> {
  /**
   * Category field: one area per value. Stacked, the areas stack in the
   * order of the legend on every position any of them has. Without it, a
   * category field as `color` splits the rows too; `false` keeps one area
   * per value field.
   */
  series?: CategoryField<S> | false;
  /**
   * Pile the areas up: `true`, a mode ("fill" for shares, "center" or
   * "wiggle" for streams), or how (`offset`, the layers' `order`, and
   * `gaps`: what a series of a series field counts as at a position where
   * it has no row, zero or the line between its rows on either side).
   */
  stack?: AreaStack | StackSpec;
  /** What tooltips show besides the mark's values: fields of the row, its content, a heading, the reading's total. */
  tooltip?: SeriesTooltip<S>;
  y1?: never;
  y2?: never;
  x1?: never;
  x2?: never;
}

/** A band between two fields: one per value of a series field (or `color` field), and no stack. */
interface Banded<S extends Schema> {
  series?: CategoryField<S> | false;
  stack?: never;
  /** What tooltips show besides the band's ends: fields of the row, its content, a heading (a band's points are ranges, which have no total). */
  tooltip?: MarkTooltip<S>;
}

/**
 * Areas along x (positions on x, values on y), or along y with
 * `orient: "y"`, a category y, or a band between `x1` and `x2`. Category
 * positions place points at their bands' centers, in band order.
 */
export type AreaOptions<S extends Schema> = AreaCommon<S> &
  (
    | (Filled<S> & {
        orient?: "x";
        /** Positions: a number or time field, a category field, or a coordinate. */
        x: PositionField<S> | FieldCoordinate<S>;
        /** Filled down to zero, or stacked with `stack: true`. */
        y: NumericField<S> | readonly NumericField<S>[] | FieldCoordinate<S, NumericField<S>>;
        /**
         * The y axis the values are on: "left" (default), "right" (the chart's
         * `yRight`), or the name of one of the chart's `yAxes`.
         */
        axis?: MarkAxis;
      })
    | (Banded<S> & {
        orient?: "x";
        x: PositionField<S> | FieldCoordinate<S>;
        axis?: MarkAxis;
        /** Lower edge of a band. */
        y1: NumericField<S> | FieldCoordinate<S, NumericField<S>>;
        /** Upper edge of a band. */
        y2: NumericField<S> | FieldCoordinate<S, NumericField<S>>;
        y?: never;
        x1?: never;
        x2?: never;
      })
    | (Filled<S> & {
        /** Positions along y, values along x, filled to zero along x. */
        orient: "y";
        y: PositionField<S> | FieldCoordinate<S>;
        x: NumericField<S> | readonly NumericField<S>[] | FieldCoordinate<S, NumericField<S>>;
        /** Areas along y use the left axis, as horizontal bars do. */
        axis?: "left";
      })
    | (Filled<S> & {
        orient?: "y";
        /** A category y lays the area along y. */
        y: CategoryField<S>;
        x: NumericField<S> | readonly NumericField<S>[];
        axis?: "left";
      })
    | (Banded<S> & {
        orient?: "y";
        y: PositionField<S> | FieldCoordinate<S>;
        axis?: "left";
        /** Left edge of a band along y. */
        x1: NumericField<S> | FieldCoordinate<S, NumericField<S>>;
        /** Right edge of a band along y. */
        x2: NumericField<S> | FieldCoordinate<S, NumericField<S>>;
        x?: never;
        y1?: never;
        y2?: never;
      })
  );

/**
 * Why an area spec has none or more than one of its forms (`x` and `y`;
 * `x`, `y1`, and `y2`; or `y`, `x1`, and `x2`), or options its form does
 * not take (`stack.gaps` without a series field, `dodge` without
 * series, or stacked), if it does.
 */
/** How layers of an area stack: how they pile (`mode`), their order, what gaps count as, and where it stands. */
interface Stacking {
  mode: AreaStack | undefined;
  order: StackOrder | undefined;
  gaps: StackGaps | undefined;
  support: StackSupport | undefined;
  /** What one stack of several value fields' pairs with a series field's values holds. */
  groupBy: StackGroup | undefined;
}

/** A `stack` option's parts: `true` and modes are the short forms of `{ offset }`. */
export function stackingOf(stack: AreaStack | StackSpec | Frozen<StackSpec> | undefined): Stacking {
  if (typeof stack !== "object" || stack === null)
    return {
      mode: stack,
      order: undefined,
      gaps: undefined,
      support: undefined,
      groupBy: undefined,
    };
  const offset = stack.offset;
  return {
    mode: offset === undefined || offset === "zero" ? true : offset,
    order: stack.order,
    gaps: stack.gaps as StackGaps | undefined,
    support: stack.support as StackSupport | undefined,
    groupBy: stack.groupBy,
  };
}

export function areaFormError(spec: {
  x?: unknown;
  y?: unknown;
  y1?: unknown;
  y2?: unknown;
  x1?: unknown;
  x2?: unknown;
  orient?: unknown;
  series?: unknown;
  stack?: unknown;
  dodge?: unknown;
}): string | undefined {
  const stacking = stackingOf(spec.stack as AreaStack | StackSpec | undefined);
  const { mode, order, gaps, support } = stacking;
  const stackProblem = stackError(mode, true);
  if (stackProblem) return stackProblem;
  if (order !== undefined) {
    if (order !== "input" && order !== "inside-out")
      return 'area stack.order: expected "input" or "inside-out"; choose a supported order';
    if (order === "inside-out" && typeof mode !== "string")
      return 'area stack.order: inside-out order needs shares or a stream; give offset: "fill", "center", or "wiggle"';
  }
  if (gaps !== undefined && gaps !== "zero" && gaps !== "interpolate")
    return `area stack.gaps: expected "zero" or "interpolate"; received ${JSON.stringify(gaps)}`;
  if (support !== undefined && support !== "union" && support !== "intersection")
    return `area stack.support: expected "union" or "intersection"; received ${JSON.stringify(support)}`;
  const along = spec.y1 !== undefined || spec.y2 !== undefined;
  const across = spec.x1 !== undefined || spec.x2 !== undefined;
  if (along && across) return "area: a band along x (y1, y2) or along y (x1, x2), not both";
  if (along || across) {
    const [low, high, other, orient] = along ? ["y1", "y2", "y", "x"] : ["x1", "x2", "x", "y"];
    const edges = spec as Record<string, unknown>;
    if (edges[low] === undefined || edges[high] === undefined)
      return `area: a band needs both ${low} and ${high}`;
    if (edges[orient] === undefined)
      return `area ${orient}: a band between ${low} and ${high} runs along ${orient}; give ${orient === "x" ? "an" : "a"} ${orient} field`;
    if (Array.isArray(edges[orient]))
      return `area ${orient}: a band runs along one ${orient} field; give one field`;
    if (edges[other] !== undefined || mode)
      return `area: ${other} (with stack) or ${low} and ${high}, not both; drop one`;
    if (spec.orient !== undefined && spec.orient !== orient)
      return `area orient: a band between ${low} and ${high} runs along ${orient}; drop orient`;
    if (spec.dodge) return "area dodge: bands do not stand side by side; drop dodge";
    return undefined;
  }
  if (spec.x === undefined || spec.y === undefined)
    return "area: needs x and y, or a band: y1 and y2 along x, or x1 and x2 along y";
  if (spec.dodge && mode)
    return "area dodge: a stack's layers stand on each other; drop dodge or stack";
  return undefined;
}

/** Options only the feature compiler draws (see model/features.ts). */
const FEATURES = [
  "opacity",
  "strokeOpacity",
  "encode",
  "style",
  "markers",
  "continuity",
  "where",
  "labels",
] as const;

export class AreaMark implements Mark<Frozen<AreaSpec>> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<AreaSpec>;
  readonly table: Table<Schema>;
  /** The view of `table` whose rows the mark draws, when it draws only some (see `rowsOf`). */
  readonly view: RowView | undefined;
  readonly tooltip: "x" | "y";
  readonly pointText?: (s: Series, row: number, format: AxisFormat) => string;
  readonly formatInspection?: typeof stackInspection;
  readonly #roles: Roles;
  /** Undefined for a band between two fields. */
  readonly #split: SeriesSplitter | undefined;
  /** For bands split by a series field. */
  readonly #bandSplit: SeriesSplitter | undefined;
  readonly #stack: RowStack;
  // Missing positions can be kept in one copy and absent in another.
  // Separate caches keep their buffers alive without restacking each frame.
  #missingStack: RowStack | undefined;
  /**
   * Series of a series field stack on the positions of all of them, in
   * stacks by key: one, or one per value field for pairs stacked by field
   * (`stack.groupBy`), and apart where a chart keeps rows missing a band.
   */
  readonly #unions = new Map<string, UnionStack>();
  /** Whether the series stack in union stacks: series of a series field, but pairs stacked by series value. */
  readonly #unioned: boolean;
  /** Owned panel buffers, keyed by the chart's facet planner. */
  readonly #panelStacks = new WeakMap<
    object,
    {
      version: number;
      signature: string;
      rows: (Uint32Array | undefined)[];
      positions: NumericArray | undefined;
      tops: Float64Array[];
      bases: Float64Array[];
      totals: Float64Array[] | undefined;
      edges: (LayerEdges | undefined)[][];
      orders: number[][];
      rules: StackRules | undefined;
    }
  >();
  /** The mark's compiled features, as last drawn: what a stack breaks by, and which rows `where` keeps. */
  #features: MarkFeatures | undefined;
  readonly #indexes = new IndexUse();
  readonly dodging: Dodging | undefined;
  readonly zero: "x" | "y" | undefined;
  readonly bound: RowBindings | undefined;
  readonly featured: boolean;
  readonly identity: MarkSources;
  readonly wide: boolean;
  /** How layers stack: `stack`, as `true`, a mode, or an object of its parts. */
  readonly #stacking: Stacking;

  constructor(input: AreaSpec, table: Table<Schema>, view?: RowView) {
    this.spec = frozen(input);
    checkTooltip(table, this.spec.tooltip, "area");
    checkItemKey(table, this.spec.itemKey, "area");
    // Read from the copy: the caller may change what it passed.
    const spec = this.spec;
    this.table = table;
    this.view = view;
    this.#stacking = stackingOf(spec.stack as AreaStack | StackSpec | undefined);
    if (typeof spec.series === "string") requireField(table, spec.series, CATEGORY, "area series");
    const series = seriesOf(spec, table, "fill");
    this.featured = asksFeatures(spec, FEATURES, table, series);
    this.#stack = this.#newStack();
    if (
      spec.strokeWidth !== undefined &&
      !(spec.strokeWidth >= 0 && Number.isFinite(spec.strokeWidth))
    )
      throw new RangeError(
        `area strokeWidth: expected 0 or more pixels; received ${spec.strokeWidth}`,
      );
    const { fields, bound } = bindRows(spec, table, "area", ["x", "y", "x1", "x2", "y1", "y2"]);
    this.bound = bound;
    const problem = areaFormError(spec);
    if (problem) throw new Error(problem);
    const edges =
      spec.y1 !== undefined
        ? (["y1", "y2"] as const)
        : spec.x1 !== undefined
          ? (["x1", "x2"] as const)
          : undefined;
    if (edges) {
      // A band's edges are values across the axis it runs along.
      const orient = edges[0] === "y1" ? "x" : "y";
      const position = fields[orient] as string;
      requireField(table, position, POSITION, `area ${orient}`);
      for (const edge of edges)
        requireField(table, fields[edge] as string, NUMERIC, `area ${edge}`);
      const values = [fields[edges[0]] as string, fields[edges[1]] as string];
      const banded = table.kind(position) === "category";
      this.#roles = { orient, position, values, banded };
      // Bands over categories run in band order, which their series sort by.
      if (series !== undefined)
        this.#bandSplit = new SeriesSplitter(
          () => this.rows(),
          banded ? undefined : position,
          [values[1]!],
          series,
          spec.label,
        );
    } else {
      const roles = rolesOf(table, "area", fields.x!, fields.y!, spec.orient);
      this.#roles = roles;
      // Areas over categories run in band order, which their series sort by.
      const position = roles.banded ? undefined : roles.position;
      this.#split = new SeriesSplitter(
        () => this.rows(),
        position,
        roles.values,
        series,
        spec.label,
      );
    }
    const paired = !edges && series !== undefined && this.#roles.values.length > 1;
    const axis = this.#roles.orient === "x" ? "y" : "x";
    const { groupBy } = this.#stacking;
    if (groupBy !== undefined) {
      checkOption(
        groupBy === "field" || groupBy === "series",
        "area",
        "stack.groupBy",
        '"field" or "series"',
        groupBy,
      );
      if (!paired)
        throw new ChartError({
          code: "invalid-option",
          path: "stack.groupBy",
          message: `area stack.groupBy: stacks the series of several ${axis} fields split by a series field apart; give both, or drop groupBy`,
        });
      // A series value's fields share its rows, and stack row by row.
      if (
        groupBy === "series" &&
        (this.#stacking.mode === "center" ||
          this.#stacking.mode === "wiggle" ||
          this.#stacking.order === "inside-out")
      )
        throw new ChartError({
          code: "invalid-option",
          path: "stack.groupBy",
          message:
            'area stack.groupBy: "series" stacks each series value\'s fields apart, row by row, and streams and the inside-out order lay out one stack; give offset "zero" or "fill", or groupBy "field"',
        });
    }
    this.#unioned = !!this.#stacking.mode && series !== undefined && groupBy !== "series";
    for (const option of ["gaps", "support"] as const)
      if (this.#stacking[option] !== undefined && series === undefined)
        throw new Error(
          `area stack.${option}: for stacks by a series field; give series, or drop ${option}`,
        );
    this.identity = {
      field: series,
      values: this.#roles.values,
      pairs: pairsOf(spec, "area", axis, edges ? undefined : series, this.#roles.values),
    };
    // A band's two fields bound one item.
    this.wide = !edges && this.#roles.values.length > 1;
    const group = dodgeGroup(spec.dodge, "area");
    if (spec.dodge && series === undefined && !this.wide && group === undefined)
      throw new Error("area dodge: places series side by side; give a series field");
    const { orient, banded } = this.#roles;
    if (spec.dodge && !banded)
      throw new Error(
        `area dodge: places series side by side in the bands of a category ${orient}; give a category field as ${orient}, or drop dodge`,
      );
    // Its slots are the feature compiler's to read (band-slots.ts).
    this.dodging = spec.dodge
      ? { along: orient, owner: false, group, apart: series !== undefined || this.wide, lazy: true }
      : undefined;
    this.tooltip = orient;
    if (this.#stacking.mode === "fill") {
      this.pointText = (s, row, format) => stackPointText(s, row, orient, format);
      this.formatInspection = stackInspection;
    }
    // A band's tooltips show both its ends.
    if (!this.#split)
      this.pointText = (s, row, format) => rangeText(s, row, orient === "y", format);
    this.zero = edges ? undefined : orient === "x" ? "y" : "x";
  }

  #rows: MarkRows | undefined;

  /** What the mark reads of its table now (see marks/rows.ts). */
  rows(): MarkRows {
    this.#rows = rowsOf(this.view ?? this.table, this.#rows);
    return this.#rows;
  }

  get along(): "x" | "y" {
    return this.#roles.orient;
  }

  channelKind(axis: "x" | "y") {
    if (offAxis(this.bound, axis)) return undefined;
    const { orient, position, values } = this.#roles;
    return axis === orient ? this.table.kind(position) : valueKind(this.table, values);
  }

  bands(axis: "x" | "y", context: BandContext) {
    const { orient, position, banded } = this.#roles;
    return banded && axis === orient ? categoryBands(this.rows(), position, context) : undefined;
  }

  series(
    key: MarkKey,
    palette: Palette,
    hidden: ReadonlySet<string>,
    bands: Bands = {},
    context?: BandContext,
    split = false,
  ) {
    const { spec, table } = this;
    const { orient, position, values, banded } = this.#roles;
    this.#features = context?.features?.of(this);
    // A category position is each row's band index on the chart's axis.
    const positions = banded
      ? categoryIndices(this.rows(), position, orient, bands[orient]?.keys ?? [], context)
      : table.numbers(position as never);
    let series: Series[];
    // A color in CSS syntax the mark draws itself; the feature compiler, others.
    const fill = spec.fill ?? (this.featured ? undefined : ownColor(spec.color, table));
    if (!this.#split) {
      // One band, standing for its two fields, or one per value of a series field.
      const [low, high] = values as [string, string];
      const name = `${low}–${high}`;
      const shown = this.rows().positions;
      const sources = this.#bandSplit?.sources(context) ?? [
        {
          id: name,
          // A name of parts is the series' label until the feature compiler names it.
          label: (spec.label as string | undefined) ?? name,
          y: high,
          rows: shown,
          sorted:
            !banded &&
            (shown
              ? isSortedSubset(table.numbers(position as never), shown)
              : table.isSorted(position as never)),
        },
      ];
      series = buildSeries(table, sources, positions, key, palette, fill);
      const bottom = table.numbers(low as never);
      for (const s of series) {
        s.y0 = bottom;
        s.range = true;
        s.field = undefined;
      }
    } else {
      series = buildSeries(table, this.#split.sources(context), positions, key, palette, fill);
      // A stack's layers are the rows `where` keeps from the first to the
      // last along x; a series it leaves out wholly is no layer, nor series.
      const layer = this.#unioned && this.#features?.layer;
      if (layer)
        series = series.flatMap((s) => {
          const rows = layer(s.rows!, s.sorted ? undefined : s.x);
          if (rows && rows !== s.rows)
            [s.rows, s.length, s.stream] = [rows, rows.length, undefined];
          return rows ? [s] : [];
        });
    }
    for (const s of series) {
      // Rows without a category are not drawn; stacks take the others in their order.
      if (banded) {
        s.rows = withBands(positions, s.rows, s.length);
        s.length = s.rows?.length ?? table.length;
        s.stream = undefined;
      }
      // Series hold the chart's x and y; areas along y are sorted, if at all, in y.
      if (orient === "y")
        [s.x, s.y, s.x0, s.y0, s.ySorted, s.sorted] = [s.y, s.x, s.y0, undefined, s.sorted, false];
    }
    if (this.#split)
      this.#stackSeries(
        series,
        positions,
        hidden,
        split,
        bands[orient]?.keys,
        banded &&
          (!!context?.reserves?.[orient] || keepsMissing(context?.features, table, position)),
      );
    // Areas over categories run through their rows in band order.
    if (banded) {
      for (const s of series) {
        s.rows = bandOrder(positions, s.rows, s.length);
        s.length = s.rows?.length ?? table.length;
        if (orient === "x") s.sorted = true;
        else s.ySorted = true;
      }
    }
    return series;
  }

  #newStack(): RowStack {
    return new RowStack("area", {
      indexed: true,
      ...(typeof this.#stacking.mode === "string" && {
        offset: {
          fill: this.#stacking.mode === "fill",
          global: this.#stacking.mode === "wiggle" || this.#stacking.order === "inside-out",
          resolve: (tops, bases, positions, totals) =>
            offsetLayers(
              tops,
              bases,
              this.#stacking.mode!,
              this.#stacking.order,
              positions,
              totals,
            ),
        },
      }),
    });
  }

  /** How a series field's stack counts layers without rows, where it stands, and where it breaks. */
  #rules(): StackRules {
    const { gaps = "zero", support = "union" } = this.#stacking;
    return { gaps, support, continuity: this.#features?.continuity };
  }

  /** Stacks the series of a series field, or of several fields row by row, as `stack` says. */
  #stackSeries(
    series: Series[],
    positions: NumericArray,
    hidden: ReadonlySet<string>,
    split: boolean,
    places: object | undefined,
    missing: boolean,
  ): void {
    if (this.#unioned) {
      // Rows facets split into panels stack within their panel
      // (stackPanels), and an empty table has nothing to stack: the stacks
      // of the whole table let go of their buffers.
      if (split || series.length === 0) {
        for (const union of this.#unions.values()) union.clear();
        return;
      }
      for (const [key, stack] of this.#stacksOf(series)) {
        const union = this.#unions.get(`${+missing}${key}`) ?? this.#newUnion(`${+missing}${key}`);
        const columns = this.#columnsOf(stack);
        const out = union.update(
          stackedRows(this.rows()),
          positions,
          columns.values,
          layersOf(stack, hidden, undefined, undefined, columns.of),
          this.#rules(),
          places,
        );
        for (const s of stack) s.stackTotals = out.totals;
        this.#place(stack, out.tops, out.bases, out.edges, columns.of);
      }
    } else if (this.#stacking.groupBy === "series") {
      // Stacks row by row (of shares, or signed) are the same within panels.
      this.#stackFieldsByRow(series, positions, hidden, places, missing);
    } else if (this.#stacking.mode) {
      if (split && typeof this.#stacking.mode === "string") return;
      // Hidden layers drop out of the stack, so the layers above settle down.
      const shown = series.map((s) => !hidden.has(s.key));
      // Offsets over a view's rows take those alone, and follow them; so
      // too the rows `where` keeps, where it leaves some out.
      const rows = this.rows();
      const offset = typeof this.#stacking.mode === "string";
      const viewed = rows.view && offset;
      const source = offset ? series[0] : undefined;
      let kept = source && this.#features?.kept?.(source);
      if (kept?.length === source?.length) kept = undefined;
      if (missing) this.#missingStack ??= this.#newStack();
      const stack = missing ? this.#missingStack! : this.#stack;
      const layers = stack.update(
        viewed ? stackedRows(rows) : this.table,
        series.map((s, i) => (shown[i] ? s.values : undefined)),
        shown.map(Number).join(""),
        this.#roles.banded && typeof this.#stacking.mode === "string"
          ? Float64Array.from(positions, (p) => (p < 0 ? Number.NaN : p))
          : positions,
        places,
        kept ?? (viewed ? rows.positions : undefined),
      );
      series.forEach((s, i) => {
        s.stackIndex = layers.order?.indexOf(i) ?? i;
        s.stackTotals = layers.totals;
        this.#stand(s, layers.tops[i]!, layers.bases[i]);
        const indexes = layers.indexes?.[i];
        if (indexes) s.stackIndexes = indexes;
      });
    }
  }

  /**
   * Gives a series its stacked tops and bases, on the axis of its values;
   * along y, its x no longer ascends as its values may have (facets work
   * `sorted` out from them).
   */
  #stand(s: Series, tops: NumericArray, bases: NumericArray | undefined): void {
    if (this.#roles.orient === "x") [s.y, s.y0] = [tops, bases];
    else [s.x, s.x0, s.sorted] = [tops, bases, false];
  }

  /**
   * Gives a series field's stacked layers their rows' tops and bases, from
   * the arrays of the value column each reads (`columnOf`), and their
   * edges; the bottom shown layer stands on zero.
   */
  #place(
    series: readonly Series[],
    tops: readonly Float64Array[],
    bases: readonly Float64Array[],
    edges: readonly (LayerEdges | undefined)[],
    columnOf: (s: Series) => number,
  ): void {
    let first = true;
    series.forEach((s, i) => {
      s.edges = edges[i];
      const column = columnOf(s);
      const base = first && s.edges && this.#stacking.mode === true ? undefined : bases[column];
      this.#stand(s, tops[column]!, base);
      if (s.edges) first = false;
    });
  }

  /**
   * The union stacks of `series`, by key: every series in one, or pairs
   * stacked by field, each value field's in one of its own.
   */
  #stacksOf(series: Series[]): Map<string, Series[]> {
    if (this.#stacking.groupBy !== "field") return new Map([["", series]]);
    const out = new Map<string, Series[]>();
    for (const s of series) out.set(s.pair!.field, [...(out.get(s.pair!.field) ?? []), s]);
    return out;
  }

  /**
   * The places of `series`, in the order drawn, by the stack each stands
   * in: one, or for pairs stacked apart, one per value field or series value.
   */
  #stackPlaces(series: readonly Series[]): number[][] {
    const { groupBy } = this.#stacking;
    if (groupBy === undefined) return [series.map((_, i) => i)];
    const out = new Map<string, number[]>();
    series.forEach((s, i) => {
      const key = groupBy === "field" ? s.pair!.field : JSON.stringify(s.pair!.value);
      out.set(key, [...(out.get(key) ?? []), i]);
    });
    return [...out.values()];
  }

  #newUnion(key: string): UnionStack {
    const union = new UnionStack(this.#stacking.mode, this.#stacking.order);
    this.#unions.set(key, union);
    return union;
  }

  /**
   * The value columns a stack of `series` reads, and which each series
   * reads: every value field's, for a stack of pairs of several; else one.
   */
  #columnsOf(series: readonly Series[]): {
    values: NumericArray[];
    of: (s: Series) => number;
  } {
    const fields = [...new Set(series.map((s) => s.field!))];
    return {
      values: fields.map((field) => this.table.numbers(field as never)),
      of: (s) => (fields.length > 1 ? fields.indexOf(s.field!) : 0),
    };
  }

  /**
   * Stacks pairs by series value: each series value's value fields at each
   * of its rows, as fields of wide data stack, through a stack of every row
   * whose layers are the value fields. A pair hidden leaves its field's
   * values at its series value's rows out of the stack.
   */
  #stackFieldsByRow(
    series: Series[],
    positions: NumericArray,
    hidden: ReadonlySet<string>,
    places: object | undefined,
    missing: boolean,
  ): void {
    const fields = this.#roles.values;
    const values = fields.map((field) => {
      const column = this.table.numbers(field as never);
      const of = series.filter((s) => s.pair!.field === field);
      const gone = of.filter((s) => hidden.has(s.key));
      if (gone.length === 0) return column;
      if (gone.length === of.length) return undefined;
      // Missing values count as zero and draw nothing, as hidden layers do.
      const masked = Float64Array.from(column);
      for (const s of gone) for (let k = 0; k < s.length; k++) masked[rowOf(s, k)] = Number.NaN;
      return masked;
    });
    const rows = this.rows();
    const offset = typeof this.#stacking.mode === "string";
    const viewed = rows.view;
    // Offsets take only the rows the series values' stacks hold, where
    // others are left: those `where` keeps, and none of no series value.
    let keptRows: Uint32Array | undefined;
    if (offset) {
      const parts = series
        .filter((s) => s.pair!.field === fields[0])
        .map((s) => this.#features?.kept?.(s) ?? s.rows!.subarray(0, s.length));
      const held = parts.reduce((count, part) => count + part.length, 0);
      if (held < (viewed ? rows.positions!.length : this.table.length))
        keptRows = Uint32Array.from(parts.flatMap((part) => [...part])).sort();
    }
    if (missing) this.#missingStack ??= this.#newStack();
    const stack = missing ? this.#missingStack! : this.#stack;
    const layers = stack.update(
      viewed ? stackedRows(rows) : this.table,
      values,
      series.map((s) => Number(!hidden.has(s.key))).join(""),
      this.#roles.banded && offset
        ? Float64Array.from(positions, (p) => (p < 0 ? Number.NaN : p))
        : positions,
      places,
      keptRows ?? (viewed ? rows.positions : undefined),
    );
    for (const s of series) {
      const f = fields.indexOf(s.field!);
      s.stackIndex = f;
      s.stackTotals = layers.totals;
      this.#stand(s, layers.tops[f]!, layers.bases[f]);
    }
  }

  xExtent(series: readonly Series[], log: boolean, breaks?: Breaks) {
    if (this.#stacking.mode === "fill" && this.#roles.orient === "y" && !log)
      return [0, 1] as [number, number];
    if (this.#roles.orient === "x") return unionExtent(series.map((s) => xExtent(s, log)));
    // Areas along y fill across x from their bases (zero, a stack's, or a
    // band's low edge); a stack's layers reach as far as their edges.
    return unionExtent(
      series.flatMap((s) => {
        const ends = s.edges ? [s.edges.top, s.edges.bottom] : [s.x, s.x0];
        // Values as its features draw them (see model/features.ts).
        const across = !s.edges && s.features?.across;
        return ends.map(
          (values) =>
            values &&
            (across
              ? across(s, values, log, breaks)
              : valuesExtent(values, s.edges ? undefined : s, log)),
        );
      }),
    );
  }

  yExtent(series: readonly Series[], x0: number, x1: number, log: boolean, breaks?: Breaks) {
    // Along y, positions span what they span, whatever x shows.
    if (this.#roles.orient === "y")
      return unionExtent(
        series.map((s) =>
          s.edges ? valuesExtent(s.edges.x, undefined, log) : positionsExtent(s, log),
        ),
      );
    if (this.#stacking.mode === "fill" && !log) return [0, 1] as [number, number];
    const curved = this.spec.curve === "monotone";
    return unionExtent(
      series.flatMap((source) => {
        // A layer of a series field's stack extends as far as its edges, which it is drawn through.
        const s = drawnSeries(source);
        // A row stack's indexes are by row: of series reading every row in
        // order, not rows reordered by band.
        const stacked = source.edges
          ? source.edges.indexes
          : s.rows === undefined
            ? s.stackIndexes
            : undefined;
        const top = stacked?.top ?? this.#indexes.index(this.table, s);
        return [
          yExtent(s, x0, x1, s.y, log, top, curved, breaks),
          s.y0 ? yExtent(s, x0, x1, s.y0, log, stacked?.bottom, curved, breaks) : undefined,
        ];
      }),
    );
  }

  /** Stack disjoint panel rows in reusable table-sized boundaries. */
  stackPanels(
    panels: readonly (readonly Series[])[],
    hidden: ReadonlySet<string>,
    scope: object = panels[0]?.[0]?.rows ?? panels,
  ): void {
    const { table } = this;
    // Stacks row by row of signed values, or of pairs by series value, are the same within panels.
    if (
      (!this.#unioned && typeof this.#stacking.mode !== "string") ||
      this.#stacking.groupBy === "series"
    )
      return;
    const first = panels.find((series) => series.length > 0)?.[0];
    const positions = first?.[this.#roles.orient];
    const signature = panels
      .map((series) => series.map((s) => Number(!hidden.has(s.key))).join(""))
      .join(";");
    const rows = panels.flatMap((series) => series.map((s) => s.rows));
    const rules = this.#unioned ? this.#rules() : undefined;
    const fields = this.#roles.values;
    // A field's rows keep their tops and bases in arrays of its own; a stack its totals.
    const fieldOf = (s: Series) => (s.pair ? fields.indexOf(s.pair.field) : 0);
    const totalsOf = (s: Series) =>
      this.#stacking.groupBy === "field" ? fields.indexOf(s.pair!.field) : 0;
    let stacks = this.#panelStacks.get(scope);
    const kept =
      stacks &&
      stacks.version === table.version &&
      stacks.rules?.continuity === rules?.continuity &&
      stacks.signature === signature &&
      stacks.positions === positions &&
      stacks.rows.length === rows.length &&
      stacks.rows.every((r, i) => r === rows[i]);
    if (!kept) {
      // Failed computations must not leave a valid cache over partially written buffers.
      this.#panelStacks.delete(scope);
      const paired = this.identity.pairs !== undefined;
      const count = this.#unioned && !paired ? 1 : fields.length;
      const sums = this.#stacking.groupBy === "field" ? fields.length : 1;
      if (!stacks || stacks.tops[0]?.length !== table.length || stacks.tops.length !== count) {
        stacks = {
          version: -1,
          signature,
          rows,
          positions,
          tops: Array.from({ length: count }, () => new Float64Array(table.length)),
          bases: Array.from({ length: count }, () => new Float64Array(table.length)),
          totals:
            this.#stacking.mode === "fill"
              ? Array.from({ length: sums }, () => new Float64Array(table.length))
              : undefined,
          edges: [],
          orders: [],
          rules,
        };
      }
      for (const top of stacks.tops) top.fill(Number.NaN);
      for (const base of stacks.bases) base.fill(Number.NaN);
      for (const totals of stacks.totals ?? []) totals.fill(Number.NaN);
      if (this.#unioned) {
        const x = positions ?? table.numbers(this.#roles.position as never);
        stacks.edges = panels.map((series) => {
          const edges: (LayerEdges | undefined)[] = [];
          for (const stack of this.#stacksOf([...series]).values()) {
            const columns = this.#columnsOf(stack);
            // The arrays of the stack's value columns, in its columns' order.
            const own = [...new Set(stack.map(fieldOf))];
            const out = UnionStack.once(
              x,
              columns.values,
              layersOf(stack, hidden, this.#features?.layer, x, columns.of),
              rules!,
              own.map((f) => stacks!.tops[f]!),
              own.map((f) => stacks!.bases[f]!),
              this.#stacking.mode,
              this.#stacking.order,
              stacks!.totals?.[totalsOf(stack[0]!)],
            );
            stack.forEach((s, i) => {
              edges[series.indexOf(s)] = out[i];
            });
          }
          return edges;
        });
      } else {
        for (const [p, series] of panels.entries()) {
          const source = series[0];
          if (!source) continue;
          // The panel's rows, or those of them `where` keeps.
          const kept = this.#features?.kept?.(source);
          const length = kept?.length ?? source.length;
          for (const [l, s] of series.entries()) {
            const shown = !hidden.has(s.key);
            for (let i = 0; i < length; i++) {
              const row = kept ? kept[i]! : rowOf(source, i);
              stacks.tops[l]![row] = shown ? s.values[row]! : 0;
            }
          }
          stacks.orders[p] = offsetLayers(
            stacks.tops,
            stacks.bases,
            this.#stacking.mode!,
            this.#stacking.order,
            source[this.#roles.orient],
            stacks.totals?.[0],
            "area stack",
            kept ?? source.rows,
          );
        }
      }
      Object.assign(stacks, { version: table.version, signature, rows, positions, rules });
      this.#panelStacks.set(scope, stacks);
    }
    panels.forEach((series, p) => {
      for (const s of series) s.stackTotals = stacks!.totals?.[totalsOf(s)];
      if (this.#unioned)
        this.#place(series, stacks!.tops, stacks!.bases, stacks!.edges[p]!, fieldOf);
      else
        series.forEach((s, l) => {
          s.stackIndex = stacks!.orders[p]!.indexOf(l);
          this.#stand(s, stacks!.tops[l]!, stacks!.bases[l]);
        });
    });
  }

  /**
   * Layers of a series field's stack pair their rows at one position by
   * occurrence, in row order: beside the anchor's n-th row there, a layer
   * is read at its own n-th. One with fewer rows there holds its last, but
   * has no row of that occurrence to report, as where it has none at all.
   */
  alongside(s: Series, anchor: Series, position: number): number | undefined {
    if (!s.edges || s.edges.x !== anchor.edges?.x) return undefined;
    const along = this.#roles.orient;
    const sorted = (t: Series) => (along === "x" ? t.sorted : (t.ySorted ?? false));
    const at = anchor[along][rowOf(anchor, position)]!;
    const atOf = (t: Series, k: number) => t[along][rowOf(t, k)]!;
    let nth = 0;
    if (sorted(anchor)) nth = position - lowerPosition(anchor, at, along);
    else for (let k = 0; k < position; k++) if (atOf(anchor, k) === at) nth++;
    if (sorted(s)) {
      const k = lowerPosition(s, at, along) + nth;
      return k < s.length && atOf(s, k) === at ? k : -1;
    }
    for (let k = 0; k < s.length; k++) if (atOf(s, k) === at && nth-- === 0) return k;
    return -1;
  }

  geometry(series: readonly Series[], frame: Frame): Geometry[] {
    const { spec } = this;
    const { orient } = this.#roles;
    const stacked = Boolean(this.#stacking.mode);
    const band = this.#split === undefined;
    const fillOpacity = spec.fillOpacity ?? (stacked ? 0.85 : band ? 0.2 : 0.25);
    const strokeWidth = spec.strokeWidth ?? frame.theme.style.line.strokeWidth;
    const outline =
      strokeWidth > 0 &&
      (spec.line ??
        (spec.stroke !== undefined || spec.strokeWidth !== undefined || (!stacked && !band)));
    // Areas are traced along their positions, as areas along x: on a frame
    // with x and y swapped for areas along y.
    const view = traceFrame(frame, orient, 0);
    const log = view.y.type === "log";
    if (log && (this.#stacking.mode === "center" || this.#stacking.mode === "wiggle"))
      throw new Error(
        `area stack ${JSON.stringify(this.#stacking.mode)}: stream baselines need a linear value axis; set ${orient === "x" ? "y" : "x"}.type to "linear"`,
      );
    // On a log axis, stacks stand on its low end, where their zeros are drawn (`atLow`).
    const low = Math.min(view.y.domain[0], view.y.domain[1]);
    const zero = log ? (stacked ? view.y.map(low) : Number.NaN) : view.y.map(0);
    // Without a zero, areas close at the plot's edge: its bottom, or the low end of x.
    const edge = orient === "x" ? view.plot.y + view.plot.height : view.y.map(low);
    const baseline = Number.isFinite(zero)
      ? Math.min(Math.max(zero, view.plot.y), view.plot.y + view.plot.height)
      : edge;
    const out: Geometry[] = [];
    const style = { baseline, fillOpacity, outline, strokeWidth };
    this.#indexes.drew(frame.owner, frame.scene, this.table);
    const visible = series.filter((s) => !frame.hidden.has(s.key));
    if (this.#stacking.order === "inside-out")
      visible.sort(
        (a, b) => (a.edges?.order ?? a.stackIndex ?? 0) - (b.edges?.order ?? b.stackIndex ?? 0),
      );
    // Layers of a series field's stack are drawn through their edges. Layers
    // keep values a break hides along y, at its seam, so their edges stay shared.
    const layered = band || stacked;
    const drawn = visible.map((s) => this.#traced(s, frame, !layered));
    // Bands and stacks curve all their boundaries together, so layers share
    // edges and never overlap. When they cannot (log y, or too dense), every
    // layer is straight, so shared edges still match.
    // A stack's layers curve together; bands of a series field each alone,
    // as do parts of a stack's layers (a selection's), which share no edges.
    // Pairs stacked apart (`stack.groupBy`) curve a stack at a time.
    const together = stacked && !series.some((s) => s.whole);
    const groups = together ? this.#stackPlaces(visible) : drawn.map((_, i) => [i]);
    const rows =
      spec.curve === "monotone" && layered && drawn[0] && !log
        ? groups.map((group) => curveRows(drawn[group[0]!]!, view))
        : undefined;
    if (rows) {
      // Charts that animate changed values curve the layers between two scenes alike.
      const curve = frame.keyed ? curveLayers : undefined;
      // Each drawn series' edges and rows, by its place among them.
      const edgesOf: { upper: Polyline; lower: Polyline }[] = [];
      const rowsOf: [number, number][] = [];
      groups.forEach((group, g) => {
        const first = drawn[group[0]!]!;
        const layers = group.map((i) => ({
          series: drawn[i]!,
          top: drawn[i]!.y,
          bottom: drawn[i]!.y0,
        }));
        // A band whose looks change along it keeps the points where they do.
        const runs = stacked ? undefined : first.features?.runs;
        const kept = group.map((_, k) => (k === 0 && runs ? [] : undefined));
        const edges = traceCurvedLayers(layers, view, rows[g]!, together, runs?.ends(first), kept);
        if (runs) runs.kept(first, kept[0]!);
        group.forEach((i, k) => {
          edgesOf[i] = edges[k]!;
          rowsOf[i] = rows[g]!;
        });
      });
      return drawn.flatMap((s, i) => {
        s.features?.curved?.(s, view, rowsOf[i]!);
        const area = { ...this.#area(s, edgesOf[i]!, style, frame), curve, stacked };
        return dressed(area, visible[i]!, frame);
      });
    }
    const curve = spec.curve === "monotone" && layered ? "linear" : spec.curve;
    const linear = view.x.type !== "log" && !log;
    for (const [i, s] of drawn.entries()) {
      // A dodged series stands at its share of the bands.
      const at = this.dodging ? traceFrame(frame, orient, this.#shift(visible[i]!, frame)) : view;
      // Areas filled to zero read their field's index, and long stacks their
      // own; bands scan, as do a panel's copies of its points, renumbered.
      const { edges } = visible[i]!;
      const copied = copiesPoints(visible[i]!, frame, orient, !layered);
      const indexes = copied ? undefined : edges ? edges.indexes : s.stackIndexes;
      const both = indexes?.bottom && { top: indexes.top, bottom: indexes.bottom };
      // On a log axis, a stack's edges at zero run along the plot's bottom.
      const top = stacked && log ? atLow(s.y, low, at, s.key, "log-top") : s.y;
      const lower = s.y0 && stacked && log ? atLow(s.y0, low, at, s.key, "log-bottom") : s.y0;
      // The feature compiler traces bands whose rows `continuity` or `where` leave out.
      const band = visible[i]!.features?.band;
      const traced = lower
        ? band
          ? traceBandWith(s, at, curve, (upper, bottom, start, end, reduce) =>
              band(s, top, lower, at, upper, bottom, start, end, reduce, both),
            )
          : traceBand(s, top, lower, at, curve, both)
        : {
            upper: tracePath(
              s,
              top,
              at,
              "upper",
              curve,
              indexes && linear
                ? indexes.top
                : this.#indexes.index(this.table, s, frame.owner, linear),
            ),
            lower: null,
          };
      out.push(...dressed(this.#area(s, traced, style, frame), visible[i]!, frame));
    }
    return out;
  }

  /**
   * A series as traced on `traceFrame`'s frame, positions as x: its rows,
   * or for a layer of a series field's stack, its edges; along y, without
   * the rows a break hides when `hides` says.
   */
  #traced(s: Series, frame: Frame, hides: boolean): Series {
    const { orient, banded } = this.#roles;
    if (s.edges) return traceSeries(edgeSeries(s, s.edges, orient), frame, orient, true, hides);
    // Rows over categories are in band order.
    const sorted = banded || (orient === "x" ? s.sorted : (s.ySorted ?? false));
    return traceSeries(s, frame, orient, sorted, hides);
  }

  /** How far a dodged series stands from its bands' centers, in pixels (parts in their wholes' slots). */
  #shift(s: Series, frame: Frame): number {
    return (this.dodging && frame.features?.share(this, s, frame).center) || 0;
  }

  /** Where a dodged series' points are drawn, from their bands' centers. */
  displace(s: Series, _row: number, frame: Frame): readonly [number, number] {
    if (!this.dodging) return STILL;
    const shift = this.#shift(s, frame);
    return this.#roles.orient === "x" ? [shift, 0] : [0, shift];
  }

  /**
   * Labels following its series (`labels`) are placed as drawn
   * (marks/features/labels.ts), and keep what they take then, but for a
   * fixed `room`, which they keep from their options before anything is drawn.
   */
  get roomPlaced(): boolean {
    return this.spec.labels !== undefined && typeof this.spec.labels.place?.room !== "number";
  }

  room(...[, , , features]: Parameters<NonNullable<Mark["room"]>>): [number, number] {
    return features?.of(this)?.room?.() ?? [0, 0];
  }

  /** Dodged series stand within their bands: at most half a band off along x. */
  maxDisplacement(_s: Series, frame: Frame): number {
    return this.dodging && this.#roles.orient === "x" ? Math.abs(frame.x.bandwidth ?? 0) / 2 : 0;
  }

  /**
   * An area's geometry from its traced edges, in the chart's coordinates:
   * an area along y, traced with x and y swapped, swaps back, and closes
   * along its baseline (across x) through a lower edge of its own.
   */
  #area(
    s: Series,
    edges: { upper: Polyline; lower: Polyline | null },
    style: { baseline: number; fillOpacity: number; outline: boolean; strokeWidth: number },
    frame: Frame,
  ): AreaGeometry {
    const { baseline, fillOpacity, outline, strokeWidth } = style;
    let { upper, lower } = edges;
    // Inside-out order can change after a value update. Showing it at once
    // avoids interpolating layers through one another.
    if (this.#stacking.order === "inside-out") {
      upper.whole = false;
      if (lower) lower.whole = false;
    }
    if (this.#roles.orient === "y") {
      if (!lower) {
        lower = frame.polyline(s.key, "baseline");
        lower.reset();
        for (let run = 0; run < upper.starts.length; run++) {
          const start = upper.starts[run]!;
          const end = upper.runEnd(run);
          lower.break();
          lower.push(upper.coords[start * 2]!, baseline);
          lower.push(upper.coords[(end - 1) * 2]!, baseline);
        }
        untranspose(lower);
      } else {
        untranspose(lower);
        lower.whole = false;
      }
      untranspose(upper);
      // Value transitions move areas along y only.
      upper.whole = false;
    }
    return {
      kind: "area",
      draw: areaDrawing,
      key: s.key,
      fill: s.color,
      fillOpacity,
      upper,
      lower,
      baseline,
      stroke: outline ? (painted(frame.paint, this.spec.stroke, "area stroke") ?? s.color) : null,
      strokeWidth,
    };
  }
}

/** What to draw of a series' area: as the feature compiler restyles it, if it does. */
function dressed(area: AreaGeometry, s: Series, frame: Frame): Geometry[] {
  const own = s.features?.geometry;
  return own ? own(area, s, frame) : [area];
}

/**
 * The layers of a series field's stack, in stacking order: each series'
 * rows, and whether it is shown; in a facet's panel, as `where` keeps them
 * there along the stack's positions `x` (see `MarkFeatures.layer`).
 */
function layersOf(
  series: readonly Series[],
  hidden: ReadonlySet<string>,
  layer?: MarkFeatures["layer"],
  x?: NumericArray,
  columnOf?: (s: Series) => number,
): StackLayer[] {
  return series.map((s) => {
    const rows = layer ? layer(s.rows!, x) : s.rows!;
    return {
      name: s.key,
      rows: rows ?? s.rows!,
      shown: !hidden.has(s.key) && rows !== undefined,
      column: columnOf?.(s),
    };
  });
}

/** [min, max] of values a scale can place (`log`: positive ones), at a series' rows or all of them. */
function valuesExtent(
  values: NumericArray,
  s: Series | undefined,
  log: boolean,
): [number, number] | undefined {
  const view = { x: values, rows: s?.rows, length: s?.length ?? values.length, sorted: false };
  return xExtent(view as Series, log);
}

/**
 * What a series is drawn through: for a layer of a series field's stack,
 * its edges, as a whole sorted series of their own; else the series.
 */
function drawnSeries(s: Series): Series {
  return s.edges ? edgeSeries(s, s.edges, "x") : s;
}

/**
 * A layer of a series field's stack as a series of its edges (positions
 * ascending, on the axis the area runs along), in the chart's coordinates,
 * placed through the layer's band places.
 */
function edgeSeries(s: Series, edges: LayerEdges, orient: "x" | "y"): Series {
  const along = orient === "x";
  return {
    key: s.key,
    label: s.label,
    color: s.color,
    x: along ? edges.x : edges.top,
    y: along ? edges.top : edges.x,
    y0: along ? edges.bottom : undefined,
    x0: along ? undefined : edges.bottom,
    values: edges.top,
    range: false,
    rows: undefined,
    length: edges.x.length,
    sorted: along,
    ySorted: !along,
    places: s.places,
  };
}

/**
 * A stack's edge on a log y axis with its zeros at `low`, the axis' low
 * end, so layers standing on zero (on nothing below, or on hidden layers)
 * are drawn down to it rather than left out.
 */
function atLow(
  values: NumericArray,
  low: number,
  frame: TraceFrame,
  key: string,
  stage: string,
): NumericArray {
  const out = frame.doubles(key, stage, values.length).subarray(0, values.length);
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    out[i] = value === 0 ? low : value;
  }
  return out;
}

/**
 * Filled areas: to zero, stacked, or a band between two fields.
 *
 * ```ts
 * area(usage, { x: "time", y: ["user", "system"], stack: true })
 * area(requests, { x: "minute", y: "count", series: "status", stack: true })
 * area(latency, { x: "time", y1: "p25", y2: "p75" })
 * area(profile, { x: "density", y: "depth", orient: "y" })
 * ```
 */
export function area<S extends Schema>(
  data: Table<S> | RowView<S>,
  options: AreaOptions<S>,
): TableMark<Frozen<AreaSpec>, S> {
  refuseUnknown("area", options, AREA_NAMES);
  const view = isRowView(data) ? data : undefined;
  const table = view ? view.source : (data as Table<S>);
  const { x, y } = options;
  // Every option is kept, so the mark refuses forms mixed by casts or JavaScript.
  const spec = {
    type: "area",
    ...definedFields(options, [
      "tooltip",
      "orient",
      "y1",
      "y2",
      "x1",
      "x2",
      "series",
      "dodge",
      "stack",

      "fill",
      "fillOpacity",
      "line",
      "stroke",
      "strokeWidth",
      "color",
      ...FEATURES,
      "curve",
      "label",
      "pairNames",
      "legend",
      "id",
      "selected",
      "unselected",
      "partial",
      "itemKey",
      "axis",
      "facet",
      "panel",
      "clip",
      "zIndex",
      "pick",
      "inspect",
    ]),
    // Lists of fields are copied; a field or a coordinate is kept as given.
    ...(x !== undefined && { x: Array.isArray(x) ? [...x] : x }),
    ...(y !== undefined && { y: Array.isArray(y) ? [...y] : y }),
  } as unknown as AreaSpec;
  if (table.name !== undefined) spec.data = table.name;
  // Field names were checked against S above; marks work on the erased schema.
  return made(
    new AreaMark(
      spec,
      table as unknown as Table,
      view as RowView | undefined,
    ) as unknown as TableMark<Frozen<AreaSpec>, S>,
    "area",
    options,
  );
}
