import type { MarkData, RowView, SchemaIn } from "../data/row-view.ts";
import type { CategoryField, NumericField, PositionField, Schema, Table } from "../data/table.ts";
import { lineDrawing } from "../draw/line.ts";
import { translucent } from "../draw/translucent.ts";
import type { Breaks } from "../lod/m4.ts";
import type { Polyline } from "../lod/polyline.ts";
import { asksFeatures } from "../model/features.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { LINE_NAMES } from "../options/names.ts";
import type { Geometry, LineGeometry } from "../scene/scene.ts";
import type { Clip, Curve, Dash, Dodge, Frozen, LineSpec, SymbolName } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { dashPattern } from "../style/dash.ts";
import { tableMark } from "./build.ts";
import type {
  Condition,
  Continuity,
  CssColor,
  FieldCoordinate,
  ItemKeyed,
  MarkStyle,
  PairNameOf,
  SeriesEncodings,
  SeriesLabels,
  SeriesName,
} from "./encoding.ts";
import {
  type BandContext,
  type Bands,
  buildSeries,
  CATEGORY,
  type Dodging,
  type Frame,
  type Mark,
  type MarkKey,
  type MarkSources,
  ownColor,
  type Palette,
  pairsOf,
  requireField,
  SeriesSplitter,
  seriesOf,
  type TableMark,
} from "./mark.ts";
import {
  bandOrder,
  positionsExtent,
  type Roles,
  rolesOf,
  traceFrame,
  traceSeries,
  untranspose,
} from "./orient.ts";
import { bindRows, type RowBindings } from "./row-bindings.ts";
import { type Series, xExtent, yExtent } from "./series.ts";
import type { SeriesTooltip } from "./tooltip-fields.ts";
import { IndexUse, tracePath, unionExtent } from "./trace.ts";
import { TracedMark } from "./traced-mark.ts";

interface LineStyle<S extends Schema> extends ItemKeyed<S>, SelectionLooks {
  /** With the chart's `facet`, draw all rows in every panel instead of splitting them. */
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot", "chart", or false for
   * nothing, so markers at the plot's edge show whole. Without it, data is
   * cut to the plot and labels are drawn whole.
   */
  clip?: Clip;
  /** With the chart's `panel`, the id of the panel to draw in, or "*" for every panel. */
  panel?: string;
  /**
   * Category field: one line per value. Without it, a category field as
   * `color` splits the rows too; `false` keeps one line per value field.
   */
  series?: CategoryField<S> | false;
  /**
   * On a category position axis: `true`, with `series`, each series' line
   * through its share of the bands, on the bars splitting rows by that field
   * (see `Dodge`); `{ group }`, through the slot of the marks naming that group.
   */
  dodge?: Dodge;
  /** Constant color for every line of the mark. */
  stroke?: string;
  strokeWidth?: number;
  /** Pixel dash array, or a matplotlib style scaled by the stroke width. */
  dash?: Dash;
  /** From 0 to 1: the whole mark's, markers included. */
  opacity?: number;
  /** From 0 to 1: the lines' strokes'. */
  strokeOpacity?: number;
  /**
   * The lines' color: a category field (which splits the rows into a line
   * per value unless `series` says otherwise), or a color. The short form
   * of `encode.color`; `stroke` paints every line alike in its place.
   */
  color?: CategoryField<S> | CssColor;
  /**
   * Channels: color, stroke, dash, strokeWidth, opacity. One reading rows
   * (a field other than the series', a condition) changes the line's look
   * along its series, whose positions must then ascend.
   */
  encode?: SeriesEncodings<S, "color" | "stroke" | "dash" | "strokeWidth" | "opacity">;
  /** Looks by series (`by`), and the markers' look. */
  style?: Pick<MarkStyle<S>, "by" | "marker">;
  /** A marker at each observation drawn: a circle (`true`) or the shape named. */
  markers?: boolean | SymbolName;
  /**
   * Which observations the lines connect: not where `defined` fails, across
   * more than `maxGap` along the positions, or across a `breakBy` boundary.
   */
  continuity?: Continuity<S>;
  /** Rows to leave out, as gaps: the lines draw only where it holds. */
  where?: Condition;
  /** How the line joins its points (see `Curve`); "linear" by default. */
  curve?: Curve;
  /** Name of a single line in legends and tooltips. Defaults to the value field. */
  label?: SeriesName<S>;
  /**
   * Names of their own for the series of several value fields split by a
   * series field, each pair by its parts: `[{ field: "cost", value:
   * "South", name: "Southern costs" }]`. Pairs not named here take `label`'s
   * parts, else "Revenue, North".
   */
  pairNames?: readonly PairNameOf<S>[];
  /** A label following each line: at its first or last observation drawn, or its first or last in view. */
  labels?: SeriesLabels<S>;
  /** Where the lines are drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  /** What tooltips show besides the mark's values: fields of the row, its content, a heading, the reading's total. */
  tooltip?: SeriesTooltip<S>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
}

/**
 * Lines along x (positions on x, values on y), or along y with
 * `orient: "y"` or a category y (positions on y, values on x), as bars lie
 * along a category y. Category positions place points at their bands'
 * centers, in band order.
 */
export type LineOptions<S extends Schema> = LineStyle<S> &
  (
    | {
        orient?: "x";
        /** Positions: a number or time field, a category field, or a coordinate. */
        x: PositionField<S> | FieldCoordinate<S>;
        /** One field, several fields drawn as separate lines sharing x, or a coordinate. */
        y: NumericField<S> | readonly NumericField<S>[] | FieldCoordinate<S, NumericField<S>>;
        /**
         * The y axis the values are on: "left" (default), "right" (the chart's
         * `yRight`), or the name of one of the chart's `yAxes`.
         */
        axis?: MarkAxis;
      }
    | {
        /** Positions along y, values along x: depth profiles, densities of y. */
        orient: "y";
        y: PositionField<S> | FieldCoordinate<S>;
        /** One field, several fields drawn as separate lines sharing y, or a coordinate. */
        x: NumericField<S> | readonly NumericField<S>[] | FieldCoordinate<S, NumericField<S>>;
        /** Lines along y use the left axis, as horizontal bars do. */
        axis?: "left";
      }
    | {
        orient?: "y";
        /** A category y lays the line along y. */
        y: CategoryField<S>;
        x: NumericField<S> | readonly NumericField<S>[];
        axis?: "left";
      }
  );

/** Options only the feature compiler draws (see model/features.ts). */
const FEATURES = ["encode", "style", "markers", "continuity", "where", "labels"] as const;

export class LineMark extends TracedMark<LineSpec> implements Mark<Frozen<LineSpec>> {
  readonly featured: boolean;
  readonly identity: MarkSources;
  readonly wide: boolean;
  readonly bound: RowBindings | undefined;
  protected readonly roles: Roles;
  readonly #split: SeriesSplitter;
  readonly #indexes = new IndexUse();
  readonly dodging: Dodging | undefined;

  constructor(input: LineSpec, table: Table<Schema>, view?: RowView) {
    super(input, table, view);
    const spec = this.spec;
    const { fields, bound } = bindRows(spec, table, "line", ["x", "y"]);
    this.bound = bound;
    if (typeof spec.series === "string") requireField(table, spec.series, CATEGORY, "line series");
    const series = seriesOf(spec, table);
    this.featured = asksFeatures(spec, FEATURES, table, series);
    const roles = rolesOf(table, "line", fields.x!, fields.y!, spec.orient);
    this.roles = roles;
    this.identity = {
      field: series,
      values: roles.values,
      pairs: pairsOf(spec, "line", roles.orient === "x" ? "y" : "x", series, roles.values),
    };
    this.wide = roles.values.length > 1;
    this.dodging = this.dodgingOf(series !== undefined || this.wide);
    // Lines over categories run in band order, which their series sort by.
    const position = roles.banded ? undefined : roles.position;
    this.#split = new SeriesSplitter(() => this.rows(), position, roles.values, series, spec.label);
  }

  series(
    key: MarkKey,
    palette: Palette,
    _hidden?: ReadonlySet<string>,
    bands: Bands = {},
    context?: BandContext,
  ) {
    const { table } = this;
    const { orient, banded } = this.roles;
    const positions = this.positions(bands, context);
    const series = buildSeries(
      table,
      this.#split.sources(context),
      positions,
      key,
      palette,
      // A color in CSS syntax the mark draws itself; the feature compiler, others.
      this.spec.stroke ?? (this.featured ? undefined : ownColor(this.spec.color, table)),
    );
    for (const s of series) {
      if (banded) {
        s.rows = bandOrder(positions, s.rows, s.length);
        s.length = s.rows?.length ?? table.length;
        // Reordered rows no longer stream as their group does.
        s.stream = undefined;
        s.sorted = true;
      }
      // Series hold the chart's x and y; lines along y are sorted, if at all, in y.
      if (orient === "y") {
        [s.x, s.y, s.ySorted, s.sorted] = [s.y, s.x, s.sorted, false];
      }
    }
    return series;
  }

  xExtent(series: readonly Series[], log: boolean, breaks?: Breaks) {
    // Along y, x holds values: those its features draw (see
    // model/features.ts). Positions span all rows, so that a streaming
    // window's domain does not jump with its last rows' values.
    const along = this.roles.orient === "y";
    return unionExtent(
      series.map((s) =>
        along && s.features?.across ? s.features.across(s, s.x, log, breaks) : xExtent(s, log),
      ),
    );
  }

  yExtent(series: readonly Series[], x0: number, x1: number, log: boolean, breaks?: Breaks) {
    if (this.roles.orient === "y") return unionExtent(series.map((s) => positionsExtent(s, log)));
    // Curves at the view's edges are measured where they are drawn.
    const curved = this.spec.curve === "monotone";
    return unionExtent(
      series.map((s) =>
        yExtent(
          s,
          x0,
          x1,
          s.y,
          log,
          this.#indexes.index(this.table, s),
          curved,
          breaks,
          this.table,
        ),
      ),
    );
  }

  geometry(series: readonly Series[], frame: Frame): Geometry[] {
    const { spec } = this;
    const out: Geometry[] = [];
    this.#indexes.drew(frame.owner, frame.scene, this.table);
    const strokeWidth = spec.strokeWidth ?? frame.theme.style.line.strokeWidth;
    const dash = dashPattern(spec.dash, strokeWidth);
    const opacity = (spec.opacity ?? 1) * (spec.strokeOpacity ?? 1);
    for (const s of series) {
      if (frame.hidden.has(s.key)) continue;
      const line: LineGeometry = {
        kind: "line",
        draw: lineDrawing,
        key: s.key,
        stroke: s.color,
        strokeWidth,
        dash,
        path: this.#trace(s, frame),
      };
      // The feature compiler restyles a series' line and adds its markers.
      out.push(...(s.features?.geometry?.(line, s, frame) ?? [translucent(line, opacity)]));
    }
    return out;
  }

  /**
   * A series' polyline: traced along its positions' axis, as lines along x
   * are, on a frame with x and y swapped for lines along y.
   */
  #trace(s: Series, frame: Frame): Polyline {
    const { orient } = this.roles;
    const shift = this.shift(s, frame);
    const view = traceFrame(frame, orient, shift);
    const traced = traceSeries(s, frame, orient, this.inOrder(s));
    const linear = view.x.type !== "log" && view.y.type !== "log";
    const index = this.#indexes.index(this.table, traced, frame.owner, linear);
    // Lines along y are turned in place, and panels' bands copied into one buffer.
    const own = orient === "x" && !this.roles.banded ? this.table : undefined;
    const path = tracePath(traced, traced.y, view, "line", this.spec.curve, index, own);
    if (orient === "y") untranspose(path);
    return path;
  }
}

/**
 * Lines through x and y fields of a table.
 *
 * ```ts
 * line(metrics, { x: "time", y: ["p50", "p99"] })
 * line(metrics, { x: "time", y: "latency", series: "service" })
 * line(sales, { x: "month", y: "revenue" }) // a category x, at its bands' centers
 * line(casts, { x: "temperature", y: "depth", orient: "y" })
 * ```
 */
export function line<D extends MarkData>(
  data: D,
  options: LineOptions<SchemaIn<D>>,
): TableMark<Frozen<LineSpec>, SchemaIn<D>> {
  return tableMark(LineMark, "line", LINE_NAMES, data, options);
}
