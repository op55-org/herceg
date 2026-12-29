// The scene is the render plan: everything a renderer needs, in CSS pixels,
// with no reference to scales or the DOM. Mark geometry is packed (polylines
// in Float32Arrays) rather than one object per data point, and carries the
// drawing that renders it, so renderers know no geometry kinds. The
// exception to packing is a point cloud, which keeps references to its
// source columns so a GPU painter can upload them once and redraw them as
// the view changes.

import type { NumericArray } from "../data/column.ts";
import type { ReadonlyTable, Table } from "../data/table.ts";
import type { ArcPath, inSector, sectorInfo, traceSector } from "../draw/arc.ts";
import type { SymbolName } from "../draw/symbols.ts";
import type { MapBase } from "../geo/tiles.ts";
import type { MeasureText } from "../layout/text.ts";
import type { Mapping } from "../lod/m4.ts";
import type { Polyline } from "../lod/polyline.ts";
import type { DrawnMark } from "../marks/drawn.ts";
import type { ItemInfo, LayoutItem } from "../marks/layout-mark.ts";
import type { PositionScale } from "../scale/scale.ts";
import { ChartError } from "../spec/errors.ts";
import type { LegendAction } from "../spec/guides.ts";
import type { Clip } from "../spec/spec.ts";
import type { PlotPaint, ResolvedHalo, StrokePaint, TextPaint } from "../style/style.ts";
import type { Theme } from "../theme.ts";
import type { GridBatch } from "./paint.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A plot's area in CSS pixels, as applications read it (in a custom mark's
 * `draw`, and in a chart's panels): read-only, since the chart draws with it.
 */
export interface PlotRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * How one kind of geometry is drawn. A mark attaches the drawing to the
 * geometry it emits, so a bundle carries drawing code only for the marks it
 * uses, and custom marks can bring their own. Members are function
 * properties rather than methods so that a drawing only fits geometry of its
 * own type.
 */
export interface Drawing<G extends Geometry> {
  /** Points or cells drawn, for choosing between SVG and Canvas. */
  readonly size: (geometry: G) => number;
  /**
   * The size past which a path of it on a canvas may be longer than Chrome
   * paints, which render/large.ts then draws; left out by drawings that
   * keep their paths short.
   */
  readonly long?: number | undefined;
  /** SVG markup, for static output and for the live SVG layer without `elements`. */
  readonly svg: (geometry: G, context: SvgContext) => string;
  /**
   * The same output as `svg`, as a few elements whose attributes the live SVG
   * layer updates in place each frame; reparsing markup costs several times
   * more. Drawings of many elements (one circle per point) leave it out.
   */
  readonly elements?: (geometry: G, context: SvgContext) => SvgElement[] | undefined;
  /**
   * For a drawing of the geometry's own drawing faded or clipped (a
   * highlight's): the fraction of its opacity it is drawn at, and the
   * rectangles (x, y, width, height each) it is drawn within, for
   * renderers that draw geometry from its fields (PDF).
   */
  readonly opacity?: number | undefined;
  readonly clip?: readonly number[] | undefined;
  /**
   * For a drawing leaving parts of its geometry out (a style run's line,
   * cut where another run meets it): polygons (x, y pairs) it draws
   * nothing within, for renderers that draw geometry from its fields.
   */
  readonly holes?: readonly (readonly number[])[] | undefined;
  /**
   * Paints onto a canvas in CSS pixels; or false for a drawing only SVG
   * writes (another library's), which keeps its chart's scene in SVG, where
   * everything paints in its order.
   */
  readonly canvas:
    | ((context: CanvasRenderingContext2D, geometry: G, options: CanvasOptions) => void)
    | false;
  /**
   * What the geometry is cut to where its mark's `clip` does not say: its
   * panel's plot ("plot", the default), or nothing (false), for drawings
   * whose marks leave out what lies outside the plot themselves.
   */
  readonly defaultClip?: "plot" | false;
}

/**
 * A mark's part of the scene: an identity and the drawing that renders it.
 * Each geometry type pairs itself with a drawing of its own type (see
 * `LineGeometry`), which the compiler checks; `Geometry` erases that pairing
 * so renderers can hold any geometry, so build geometry as its own type.
 */
export interface Geometry {
  readonly kind: string;
  /** Unique within the scene. */
  readonly key: string;
  // biome-ignore lint/suspicious/noExplicitAny: the erasure point described above.
  readonly draw: Drawing<any>;
  /** What the drawing is cut to, as its mark's `clip` says; see `clipOf`. */
  readonly clip?: Clip | undefined;
  /**
   * Where it paints among its panel's grid lines and geometry, as its
   * mark's `zIndex` says (0 when absent); for `attached` geometry, at least
   * as high as the panel's highest grid lines (see scene/paint.ts).
   */
  readonly zIndex?: number | undefined;
  /** Labels a mark draws of its own data (bars' values, lines' and areas' series), and their leaders. */
  readonly attached?: boolean | undefined;
  /** For geometry of a series with a key of its own (a line's markers), the series' key. */
  readonly of?: string | undefined;
}

/**
 * The rectangles geometry cut to `panel`'s plot is cut to: with insets over
 * it, the parts they leave visible; else its plot, with room for strokes.
 */
export function plotCuts(panel: Panel): readonly Rect[] {
  return panel.cuts ?? panel.visible ?? [panel.clip ?? panel.plot];
}

/** What a geometry is cut to: its mark's `clip`, or its drawing's default. */
export function clipOf(geometry: Geometry): Clip {
  return geometry.clip ?? geometry.draw.defaultClip ?? "plot";
}

/**
 * Half the widest stroke of `geometry` cut to the plot (lines and their
 * runs, outlined areas, segments, rules, bars' edges): how far it reaches
 * past the places of its rows.
 */
export function strokeReach(geometry: readonly Geometry[]): number {
  let widest = 0;
  for (const g of geometry) {
    if (clipOf(g) !== "plot") continue;
    const { kind } = g;
    const stroked = g as Geometry & { stroke?: string | null; strokeWidth?: number };
    const width =
      kind === "line" ||
      kind === "segments" ||
      kind === "rule" ||
      (kind === "area" && stroked.stroke)
        ? stroked.strokeWidth!
        : kind === "rect"
          ? ((g as RectGeometry).edge?.width ?? 0)
          : 0;
    widest = Math.max(widest, width);
  }
  return widest / 2;
}

/** One SVG element: its tag and attribute values (unescaped). */
export interface SvgElement {
  tag: string;
  attributes: Record<string, string>;
}

/**
 * The 2D context of a canvas `scene` is drawn with. Where the browser gives
 * none, or has lost it, the drawing is left out, and the scene says so.
 */
export function contextOf(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  scene: Pick<Scene, "unpainted">,
  settings?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D | undefined {
  const context = canvas.getContext("2d", settings) as CanvasRenderingContext2D | null;
  if (context && !context.isContextLost?.()) return context;
  scene.unpainted = new ChartError({
    code: "render-failed",
    phase: "render",
    path: "renderer",
    message: 'renderer: no 2D canvas context; use "svg"',
  });
}

/**
 * Encodes raster pixels as an image URL; undefined leaves the raster out.
 * `encodeOn` does it through a canvas of the page, for renderers with one:
 * it comes from the rasters' drawing, which charts without rasters do not
 * carry.
 */
export type RasterEncoder = (
  raster: RasterGeometry,
  encodeOn: (
    canvas: HTMLCanvasElement,
    raster: RasterGeometry,
    scene?: Pick<Scene, "unpainted">,
  ) => string | undefined,
) => string | undefined;

export interface SvgContext {
  theme: Theme;
  /** Encodes rasters, which are left out without one. */
  encodeRaster: RasterEncoder | undefined;
  /** Markup after a geometry's own: its titled pointer targets (render/titles.ts), where it has some. */
  titles?: ((mark: Geometry) => string | undefined) | undefined;
  /** Whether what draws the markup draws few long paths faster than many short ones, as resvg does and Safari does not. */
  longPaths?: boolean | undefined;
}

export interface CanvasOptions {
  plot: Rect;
  pixelRatio: number;
  clouds: CloudOptions;
  /** The chart's theme, whose font text without a paint of its own is drawn in. */
  theme: Theme;
  /** The scene drawn, which says what a drawing leaves out (see `contextOf`). */
  scene: Pick<Scene, "width" | "height" | "unpainted">;
  /** Told how many paths a drawing painted before its last one. */
  stroked?: ((paths: number) => void) | undefined;
}

/** How point clouds are painted on a canvas. */
export interface CloudOptions {
  /** GPU painter; without one, or where it declines, points are placed on the CPU. */
  painter?: CloudPainter | undefined;
  /** The chart painting, which owns the painter's uploads. */
  owner?: object;
  /** Whether the next geometry painted is a cloud cut alike, which the painter draws together with this one. */
  more?: boolean;
  /** Leave out what waits for the painter (`PointCloud.waits`, 3D charts), while it is loading. */
  defer?: boolean;
}

/** Draws point clouds on the GPU (render/webgl.ts). */
export interface CloudPainter {
  /**
   * Draws a point geometry that has a cloud into `context`, over `plot`, for
   * the chart `owner`. Returns false when it cannot represent the cloud
   * (sizes or values beyond what the GPU path handles); the caller then
   * places the points on the CPU. With `more`, another cloud over the same
   * `plot` is painted next, and they are copied into `context` together.
   */
  paint(
    context: CanvasRenderingContext2D,
    mark: PointGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
    more?: boolean,
  ): boolean;
  /** Releases uploads `owner` did not paint since its last call (a frame). */
  endFrame(owner: object): void;
  /** Releases everything `owner` uploaded that no other chart uses. */
  release(owner: object): void;
  /**
   * Draws a network's links and nodes as `paint` draws a cloud; false when
   * it cannot (its part not loaded, or positions beyond what float32 places
   * within a pixel), and the caller then paints `mark.placed()`.
   */
  paintNetwork(
    context: CanvasRenderingContext2D,
    mark: NetworkGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
  ): boolean;
  /**
   * Draws a 3D chart (a faces geometry with `batches`) with a depth test,
   * as `paint` draws 2D clouds; false when it cannot.
   */
  paint3d?(
    context: CanvasRenderingContext2D,
    mark: FaceGeometry,
    plot: Rect,
    pixelRatio: number,
    owner: object,
  ): boolean;
  /** Bytes of point data currently uploaded. */
  readonly bytes: number;
  /** False once the browser has taken the GPU context away. */
  readonly usable: boolean;
}

export interface LineGeometry extends Geometry {
  kind: "line";
  draw: Drawing<LineGeometry>;
  stroke: string;
  strokeWidth: number;
  dash: readonly number[] | undefined;
  /** How far into its pattern the dash begins, in CSS pixels; 0 when absent. */
  dashOffset?: number | undefined;
  path: Polyline;
}

export interface AreaGeometry extends Geometry {
  kind: "area";
  draw: Drawing<AreaGeometry>;
  fill: string;
  fillOpacity: number;
  /** Top edge, left to right. */
  upper: Polyline;
  /** Bottom edge, left to right; when null the area closes at `baseline`. */
  lower: Polyline | null;
  baseline: number;
  /**
   * The axis its edges run along where no trace says it: a notched box's
   * sides run along its values. Its inside is across it.
   */
  along?: "x" | "y" | undefined;
  /** Outline color for the top edge, or null for none. */
  stroke: string | null;
  strokeWidth: number;
  /** The outline's opacity, from 0 to 1; 1 when absent. */
  strokeOpacity?: number | undefined;
  /**
   * For layers of a monotone band or stack in scenes of charts that animate
   * changed values: how the mark curves their shared edges together, which
   * frames between two scenes do again (marks/trace.ts `curveLayers`).
   */
  curve?: CurveLayers | undefined;
  /** With `curve`: whether its mark's layers stack, curved together, or are bands, each curved alone. */
  stacked?: boolean | undefined;
}

/** Curves layers' edges through x positions and their boundaries' positions (see `curveLayers`). */
export type CurveLayers = (
  xs: Float64Array,
  positions: readonly Float64Array[],
  tangents: readonly Float64Array[],
  curves: Float64Array,
  edges: readonly { upper: Polyline; lower: Polyline }[],
  drawn: (layer: number, i: number) => boolean,
) => void;

export interface RuleGeometry extends Geometry {
  kind: "rule";
  draw: Drawing<RuleGeometry>;
  stroke: string;
  strokeWidth: number;
  dash: readonly number[] | undefined;
  /** The stroke's opacity, from 0 to 1; 1 when absent. */
  opacity?: number | undefined;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string | undefined;
  /** The width of `label`, and the plot its box stays inside (see `ruleLabel`). */
  labelIn?: { readonly width: number; readonly plot: Rect } | undefined;
}

/**
 * Text labels of one mark, each centered on (or starting or ending at) its
 * point, vertically centered: x, y per label.
 */
export interface TextGeometry extends Geometry {
  kind: "text";
  draw: Drawing<TextGeometry>;
  fill: string;
  anchor: "start" | "middle" | "end";
  /** The outline drawn under each label, for text over data; none when undefined. */
  halo: ResolvedHalo | undefined;
  coords: Float32Array;
  labels: string[];
  count: number;
  /** In scenes of charts that animate changed values: what names each label, and the numbers it writes. */
  named?: LabelItems | undefined;
  /** As `LabelsGeometry.slack`. */
  slack?: ArrayLike<number> | undefined;
}

/**
 * Labels in styles of their own (fonts, sizes, boxes behind them), placed:
 * text items as guides draw them, which renderers draw as they are.
 */
export interface LabelsGeometry extends Geometry {
  kind: "labels";
  draw: Drawing<LabelsGeometry>;
  items: readonly TextItem[];
  /** In scenes of charts that animate changed values: what names each label, and the numbers it writes. */
  named?: LabelItems | undefined;
  /**
   * For annotations' labels in those scenes: how far each item may be from
   * its place with its label still inside the plot (or the chart) that
   * holds it, as frames between scenes keep it: least and most along x,
   * then y.
   */
  slack?: ArrayLike<number> | undefined;
}

/**
 * What a value transition (`animation.values`) needs of labels (a text
 * mark's rows, a bar's value labels), which marks give only in scenes of
 * charts that ask for it: per label its name, which matches it between
 * scenes, where it stands, and the numbers it writes, which frames count
 * through.
 */
export interface LabelItems {
  /**
   * Per label, as BarItems' names: a text mark's `itemKey` value, else its
   * row identity (NAMELESS and it) or, for text without a table, its place;
   * a bar's label, its bar's name.
   */
  names: readonly (string | number)[];
  /** The table and generation row identities are of; undefined for text without a table. */
  table: object | undefined;
  generation: number;
  /** For bars' labels: the key of the bars they label, with which they come and go. */
  of?: string | undefined;
  /**
   * For bars' labels: where each one's text starts along x (its place less
   * its anchor's share of its width), so that a label anchored otherwise as
   * it moves inside or outside its bar keeps its place.
   */
  starts?: ArrayLike<number> | undefined;
  /**
   * For bars' labels: how far a label's place is past where its text
   * starts, written for `value` as a value transition's frames write it
   * (its number measured with `count`).
   */
  offset?: ((label: number, value: number, count: MeasureText) => number) | undefined;
  /** For bars' labels: how their text is anchored at their places, which the runs of parts do not say. */
  anchor?: "start" | "middle" | "end" | undefined;
  /**
   * For labels geometry: each label's place (x, y; a text mark's label,
   * its block's middle), and the label each of its items draws.
   */
  at?: ArrayLike<number> | undefined;
  owners?: ArrayLike<number> | undefined;
  /**
   * For a text mark's labels: the fields their numbers are of, one per
   * part writing a number or time field (a label of one such field, that
   * field), in the order its content writes them.
   */
  fields?: readonly string[] | undefined;
  /**
   * Per label, the numbers it writes (NaN, or none: other text): one, or
   * one per field `fields` names, label after label.
   */
  values?: ArrayLike<number> | undefined;
  /**
   * In a value transition's frames, label `label`'s text, or its items,
   * writing its numbers in `numbers` (every label's, as `values` holds
   * them), at its place in `at` (x and y alternating), its numbers
   * measured with `count` (by their shapes: dom/value-labels.ts `shapeOf`)
   * and other text as scenes measure it. A text mark's label without a
   * clip is moved in `at` inside the chart first, as its scene keeps it,
   * by the bounds of what it writes.
   */
  write?:
    | ((
        label: number,
        numbers: ArrayLike<number>,
        at: Float32Array,
        count: MeasureText,
      ) => string | readonly TextItem[])
    | undefined;
  /**
   * In a value transition's frames, per label, whether it is laid out by
   * its numbers' shapes: a transition interrupting goes on laying it out so.
   */
  shaped?: readonly boolean[] | undefined;
  /**
   * For a text mark's labels without a clip: moves label `label`'s place in
   * `at` (x and y alternating) inside the chart in a value transition's
   * frame that does not write it again, as its scene keeps it there, by as
   * little as its scene's block reaches past.
   */
  stayInside?: ((label: number, at: Float32Array) => void) | undefined;
}

/** Line segments of one series, such as error bars: x1, y1, x2, y2 per segment. */
export interface SegmentGeometry extends Geometry {
  kind: "segments";
  draw: Drawing<SegmentGeometry>;
  stroke: string;
  strokeWidth: number;
  /** Dash pattern in CSS pixels; absent or empty for solid segments. */
  dash?: readonly number[];
  /** From 0 to 1; 1 when absent. */
  opacity?: number | undefined;
  coords: Float32Array;
  count: number;
  /**
   * For lines joining bars: the axis of the bars' positions and how thick
   * the bars are, so that both are written as finely (`thinDecimals`,
   * draw/rect.ts).
   */
  along?: "x" | "y" | undefined;
  thickness?: number | undefined;
}

/** Rectangles of one series, such as bars: x, y, width, height per rectangle. */
export interface RectGeometry extends Geometry {
  kind: "rect";
  draw: Drawing<RectGeometry>;
  fill: string;
  fillOpacity: number;
  /**
   * An outline of every rectangle (bars' edges): its color, width,
   * opacity, and dash, and the sides it draws where not all of them (a
   * mask of draw/rect.ts's side bits, for every rectangle or for each).
   */
  edge?: {
    stroke: string;
    width: number;
    opacity: number;
    dash: readonly number[] | undefined;
    sides?: number | Uint8ClampedArray | undefined;
  };
  rects: Float32Array;
  count: number;
  /**
   * The axes along which SVG and PDF write ones too thin for their usual
   * decimals with more (`thinDecimals`, draw/rect.ts): that of bars'
   * positions, both of boxes, whose lengths are thin where values are close.
   */
  along?: "x" | "y" | "xy" | undefined;
  /**
   * Value ends of bars that stand on one line, as thick as each other: the
   * radius they are rounded by, and per rectangle which end is rounded
   * (draw/rect.ts: NONE, TOP, BOTTOM, LEFT, RIGHT).
   */
  rounded?: { radius: number; ends: Uint8ClampedArray } | undefined;
  /** Bars in scenes of charts that animate changed values: what identifies each and where it ends. */
  bars?: BarItems | undefined;
  /** For bars: the table row each rectangle draws, for drawn-mark records and titles. */
  rows?: Uint32Array | undefined;
}

/**
 * What a value transition (`animation.values`) needs of a series' bars,
 * which marks give only in scenes of charts that ask for it. Per rectangle:
 * its name, which matches it between scenes, and where it starts and ends
 * along the value axis, which its rectangle does not say: root (its base)
 * and tip (its value), in pixels.
 */
export interface BarItems {
  /** Positions on y, lengths along x. */
  horizontal: boolean;
  /**
   * Per rectangle, its item's name (docs/architecture/marks.md "Items")
   * without its mark's key: its `itemKey` value, else its position's value
   * (a category's name, a number, a bin's start); for a row whose
   * `itemKey` value is missing, NAMELESS and its row identity.
   */
  names: readonly (string | number)[];
  /**
   * For bars named by `itemKey`, which move between positions: where those
   * coming and going cross the position axis' end (the end its greatest
   * value is drawn at, in pixels, and the way out from the plot, 1 or -1),
   * and the table and generation row identities are of.
   */
  keyed?: { end: number; out: number; table: object; generation: number } | undefined;
  /** Root and tip per rectangle. */
  span: Float32Array;
}

/** Starts the name of an item whose own name is missing: its row identity follows. */
export const NAMELESS = "\u0000";

/** Circles of one series, such as scatter points: x, y per point. */
export interface PointGeometry extends Geometry {
  kind: "point";
  draw: Drawing<PointGeometry>;
  fill: string;
  fillOpacity: number;
  /**
   * The fill color is opaque and `fillOpacity` is 1, so overlapping points
   * look like one. Other points are drawn one by one so overlaps darken.
   */
  opaque: boolean;
  /** Radius in pixels; with `radii`, the largest. */
  radius: number;
  /** The shape of every point, unless `symbols` gives each its own. */
  symbol: SymbolName;
  /** x, y per point in CSS pixels; empty for a cloud. */
  coords: Float32Array;
  count: number;
  /** Per point, for points encoding fields: radius in pixels. */
  radii?: Float32Array | undefined;
  /**
   * Per point: an index into `palette`, the colors of a continuous scale, or
   * with `categorical`, the colors of a category field's values.
   */
  colors?:
    | { index: Uint8ClampedArray | Float32Array; palette: readonly string[]; categorical?: true }
    | undefined;
  /** Per point: fill opacity. */
  opacities?: Float32Array | undefined;
  /** Per point: an index into SYMBOLS. */
  symbols?: Uint8ClampedArray | undefined;
  /**
   * A ring around each point, such as a map's points over its regions:
   * points with one are drawn one by one, each ring over its point, so
   * rings keep overlapping points apart.
   */
  ring?: { color: string; width: number; opacity?: number } | undefined;
  /** Set when the series is left to a GPU painter instead of `coords`. */
  cloud?: PointCloud;
  /** Points in scenes that animate changed values: their row identities or explicit keys. */
  items?: PointItems | undefined;
  /** For points drawn on the CPU: the table row each point draws, for drawn-mark records and titles. */
  rows?: Uint32Array | undefined;
}

/**
 * Animation identity captured with positions, only in scenes that animate:
 * rows until a reset, or explicit key values that survive resets. Category
 * labels are string references, independent of later dictionary changes.
 */
export type PointItems = {
  table: object;
  generation: number;
} & (
  | { ids: Float64Array; key?: undefined }
  | { ids: Float64Array; key: { field: string; kind: "number" | "time" } }
  | { ids: readonly (string | undefined)[]; key: { field: string; kind: "category" } }
);

/**
 * Point series of more points than this may be drawn as clouds: more than
 * value transitions move (MOVING_POINTS), and from about as many as the GPU
 * draws faster.
 */
export const CLOUD_POINTS = 10_000;

/** Clouds of points alike of at least this many may wait for the painter to load (`PointCloud.waits`). */
export const WAITING_POINTS = 100_000;

/**
 * In scenes of charts that animate changed values, series of more bars or
 * points than these say nothing of them (no BarItems or PointItems): value
 * transitions move no more than these in a chart (dom/value-transition.ts).
 */
export const MOVING_BARS = 2000;
export const MOVING_POINTS = 10_000;

/**
 * A large point series for a GPU painter: its source columns and how they
 * map to pixels. Positions [start, end) are drawn; values a scale cannot
 * place are skipped.
 */
export interface PointCloud {
  x: NumericArray;
  y: NumericArray;
  /** Rows of a long-format series; undefined when the series is whole columns. */
  rows: Uint32Array | undefined;
  start: number;
  end: number;
  xMap: Mapping;
  yMap: Mapping;
  /**
   * Where rows are along a scale, on axes where not at their column's value:
   * points in bands. A row under the same key stays at its place.
   */
  places?: {
    key: string;
    x?: ((row: number) => number) | undefined;
    y?: ((row: number) => number) | undefined;
  };
  /** For points other than circles; SYMBOLS are draw/symbols.ts'. */
  shapes?: CloudShapes | undefined;
  /** What each point has of its own; without them, all are drawn alike. */
  looks?: CloudLooks | undefined;
  /**
   * Left out until the painter has loaded, for so many points that a canvas
   * would hold up the page; the parts a selection draws of it wait together.
   * Without, a canvas draws the points until then.
   */
  waits?: boolean | undefined;
  /**
   * How far outside the plot a point's center may lie: set where a look
   * draws points larger than their mark does, so that those the mark left
   * out for missing the plot stay out.
   */
  margin?: number | undefined;
  /** Table version of the columns: with their identity, it tells whether uploaded copies are current. */
  version: number;
  /**
   * For whole columns of a table, or a series' rows as their group follows
   * the table: one object per table and field pair (or group), how many
   * points have left the front (the columns' `rowOffset`, or the rows the
   * group dropped), and the table's `modifiedVersion`. Uploaded copies then
   * take appended points and drop the first ones as the table streams,
   * instead of being uploaded again.
   */
  stream?: { key: object; offset: number; modified: number } | undefined;
}

export interface CloudShapes {
  /** The shape of points without one of their own, an index into SYMBOLS. */
  symbol: number;
  /** How far shapes reach along an axis at most, in radii. */
  reach: number;
  /** The radius in device pixels past which a canvas draws them. */
  largest: number;
  /** SYMBOLS' corners, x and y of each; none of the circle's. */
  outlines: readonly (readonly number[])[];
}

/**
 * What a cloud's points have of their own, by row. A row one of these gives
 * no size above zero, no color, no shape, or no opacity (NaN, or a color or
 * shape of -1) is not drawn.
 */
export interface CloudLooks {
  /**
   * Names what the others give: a row whose values stayed looks the same
   * under the same key, so that uploaded copies of it are current.
   */
  key: string;
  /** Radius in pixels, the geometry's at most. */
  radius?: ((row: number) => number) | undefined;
  /** An index into `palette`; without a palette, the geometry's fill. */
  color?: ((row: number) => number) | undefined;
  palette?: readonly string[] | undefined;
  /** An index into SYMBOLS (draw/symbols.ts); without, the geometry's `symbol`. */
  shape?: ((row: number) => number) | undefined;
  /** Opacity, times the geometry's `fillOpacity`. */
  opacity?: ((row: number) => number) | undefined;
}

/**
 * A large network's links and nodes, left to a GPU painter as one geometry:
 * where its nodes are now, and what it draws whatever the view. Each stroke
 * of links and each node composites as the Canvas path draws them
 * (`placed()`, which the drawing paints where the painter declines).
 */
export interface NetworkGeometry extends Geometry {
  kind: "network";
  draw: Drawing<NetworkGeometry>;
  /** x, y per node in CSS pixels. */
  at: Float64Array;
  /** Changes whenever `at` does. */
  revision: string;
  /**
   * Where nodes stand in the view zoomed out (x, y per node, made when
   * asked), and what changes whenever that does, as nodes move rather than
   * the view: the GPU painter checks there for links running along each
   * other, as a view projects apart what stands apart.
   */
  unzoomed: { revision: string; at(): Float64Array };
  sketch: NetworkSketch;
  /** Strokes of links in paint order, each one Canvas stroke. */
  strokes: readonly LinkStroke[];
  /** Nodes' rings, in the surface color. */
  ring: { color: string; width: number };
  /** Nodes and links drawn. */
  count: number;
  /** What the Canvas path draws instead: the links' and nodes' geometry, in order. */
  placed(): Geometry[];
}

/**
 * What a GPU-drawn network draws whatever the view: the same object while
 * it is, so the painter uploads it once.
 */
export interface NetworkSketch {
  /** Source and target node of each link drawn straight, stroke after stroke. */
  ends: Int32Array;
  /** Per link of `ends`: how far before its target's center it stops, in pixels. */
  tips: Float32Array;
  /** Nodes in stacking order, their radii, and each one's color: an index into its run's palette. */
  nodes: Int32Array;
  radii: Float32Array;
  colors: Uint8Array;
  /** Consecutive nodes filled at one opacity, their rings too. */
  runs: readonly { count: number; palette: readonly string[]; opacity: number }[];
}

/** Links one Canvas stroke draws: their union, composited once. */
export interface LinkStroke {
  /** Links of the sketch's `ends` drawn straight: `count` from `first`. */
  first: number;
  count: number;
  width: number;
  color: string;
  opacity: number;
  /** Arrowheads' sides at the end of each straight link: their length in pixels, and angle to it. */
  arrow?: readonly [number, number] | undefined;
  /** x0, y0, x1, y1 of segments drawn as given (routes' chords, bowed links' arrowheads). */
  segments?: Float32Array | undefined;
  /** x0, y0, cx, cy, x1, y1 of quadratic curves (bowed links). */
  curves?: Float32Array | undefined;
}

/**
 * A grid of colored cells drawn as an image: `columns x rows` RGBA pixels,
 * row 0 at the top, stretched over the destination rectangle. A pixel is
 * one cell, or for grids larger than the plot's pixels, a block of cells.
 */
export interface RasterGeometry extends Geometry {
  kind: "raster";
  draw: Drawing<RasterGeometry>;
  x: number;
  y: number;
  width: number;
  height: number;
  columns: number;
  rows: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
  /** Whether every cell is drawn opaque, or not at all. */
  opaque: boolean;
  /**
   * The image these pixels are, as its mark keeps it between frames: while
   * `pixels` are its own, drawings put only what changed since they last
   * drew it.
   */
  source?: RasterSource | undefined;
  /**
   * The cells the image shows, as rectangles, where few enough stand in
   * the plot (marks/heatmap-raster.ts `cellShapes`): what SVG and PDF draw
   * in place of the image, found when first asked for. Canvas draws the
   * image, unless there are gaps between the cells.
   */
  cells?: (() => RasterCells | undefined) | undefined;
  /**
   * The pixels between neighboring cells, where they are drawn with a gap,
   * as rectangles on every surface: `pixels`, an image without gaps, is
   * not drawn.
   */
  gap?: number | undefined;
}

/** A heatmap's cells as rectangles: each one's exact box and the color it shows. */
export interface RasterCells {
  readonly count: number;
  /** x0, y0, x1, y1 of each cell as painted, in CSS pixels. */
  readonly boxes: Float64Array;
  /** RGBA bytes of each cell's color. */
  readonly colors: Uint8ClampedArray<ArrayBuffer>;
}

/**
 * An image a mark keeps for as long as it draws it (a heatmap's cells):
 * its pixels, a revision counting their changes, and what each of the last
 * few changed, so that a drawing holding an older revision puts only that.
 */
export interface RasterSource {
  /** `columns × rows` RGBA pixels, row 0 at the top; the same array while the image lasts. */
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
  readonly columns: number;
  readonly rows: number;
  readonly revision: number;
  /** What the last revisions changed, oldest first (at most four). */
  readonly patches: readonly RasterPatch[];
}

/**
 * What one revision of a raster source changed: the pixels it moved, by
 * `shift` columns (rightward positive, the columns it left uncovered among
 * the rectangles), and the rectangles painted after it; null rectangles for
 * every pixel.
 */
export interface RasterPatch {
  readonly revision: number;
  readonly shift: number;
  /** x, y, width, height of each rectangle, in pixels after the shift. */
  readonly rects: Int32Array | null;
}

/** One shape of a custom mark: path data in SVG syntax, with its style. */
export interface PathShape {
  d: string;
  /**
   * Whether the shape is wholly past the chart's box, and past a pointer's
   * reach from there: a canvas leaves it out, and its `d` is written when it
   * is read.
   */
  readonly unseen?: boolean;
  /** Fill color, or "none". */
  fill: string;
  /** Stroke color; undefined for none. */
  stroke: string | undefined;
  /** Positive when there is a stroke. */
  strokeWidth: number;
  /** From 0 to 1, applied to fill and stroke separately. */
  opacity: number;
  dash: readonly number[] | undefined;
}

/** A text shape of a custom mark: vertically centered on `y`. */
export interface TextShape {
  text: string;
  x: number;
  y: number;
  fill: string;
  anchor: "start" | "middle" | "end";
  /** From 0 to 1 (1 by default): an item's text a selection dims. */
  opacity?: number | undefined;
}

/** Paths and text, such as a custom mark's, in drawing order, clipped to the plot. */
export interface ShapesGeometry extends Geometry {
  kind: "shapes";
  draw: Drawing<ShapesGeometry>;
  shapes: (PathShape | TextShape)[];
  /** CSS font of text shapes, and its size in pixels. */
  font: string;
  fontSize: number;
  /** Text shapes are semibold (weight 600), which `font` must say too: SVG and PDF read this. */
  bold?: boolean | undefined;
  /** A custom mark's, in scenes of charts animating values: how it draws a frame between. */
  redraw?: CustomRedraw | undefined;
}

/**
 * What a custom mark drew in a panel of a scene of a chart animating
 * values (`Frame.keyed`), and how it draws the panel in a frame between two
 * scenes (dom/value-custom.ts): its own `draw` again, over its table's
 * values in the frame, on the frame's scales.
 */
export interface CustomRedraw {
  /** The mark: its geometry in every panel moves alike. */
  readonly mark: object;
  /** Its `itemKey` (the field naming items), `series` field, and `encode` channels. */
  readonly spec: {
    readonly itemKey?: string | undefined;
    readonly series?: string | undefined;
    readonly encode?: object | undefined;
  };
  /** Its x and y fields. */
  readonly x: readonly string[];
  readonly y: readonly string[];
  /** The table its rows index (a row view's source); undefined for a mark without one. */
  readonly table: Table | undefined;
  /** The table's version as drawn. */
  readonly version: number;
  /** The rows of each series drawn (undefined: every row), or the mark's rows when it has no series. */
  readonly series: readonly {
    readonly rows: ArrayLike<number> | undefined;
    readonly length: number;
  }[];
  /** How many rows it draws, which count toward a chart's budget for value transitions as bars do. */
  readonly rows: number;
  /** Resolved numbers and color-ramp steps, copied while the table still holds this scene. */
  readonly copyEncoded?: (() => ReadonlyMap<string, Float64Array>) | undefined;
  /**
   * The mark's geometry in the panel with `values` as its table's (none:
   * the table's own), on scales `x` and `y` (none: the scene's); undefined
   * when it draws nothing.
   */
  draw(
    values: ReadonlyTable | undefined,
    x: PositionScale | undefined,
    y: PositionScale | undefined,
    encoded?: ReadonlyMap<string, ArrayLike<number>>,
  ): ShapesGeometry | undefined;
}

/**
 * Ring sectors, such as pie slices: center x and y, inner and outer radius,
 * and start and end angle (radians, clockwise from +x) per sector.
 */
export interface ArcGeometry extends Geometry {
  kind: "arc";
  draw: Drawing<ArcGeometry>;
  arcs: Float32Array;
  count: number;
  /** The colors sectors are filled with, and each sector's index into them. */
  colors: readonly string[];
  colorIndex: Uint32Array;
  fillOpacity: number;
  /** Space between neighboring sectors, in pixels. */
  gap: number;
  /**
   * For sectors that are parts of others along their radius (a selection's
   * share of a slice): each one's whole's outer radius, which its gap is
   * resolved at, so that the parts keep the whole's sides.
   */
  rims?: Float32Array | undefined;
  /** A pie's slices in scenes of charts that animate changed values. */
  slices?: PieSlices | undefined;
  /** A sunburst's sectors in scenes of charts that animate changed values. */
  sectors?: SunburstSectors | undefined;
  /** A gauge's value in scenes of charts that animate changed values. */
  dial?: GaugeDial | undefined;
}

/**
 * What a value transition (`animation.values`) needs of a gauge, which it
 * gives only in scenes of charts that ask for it: its value, and how it
 * draws others, so that frames between two scenes draw the dial, the value,
 * and its labels as the gauge does.
 */
export interface GaugeDial {
  /** The value drawn; NaN for none. */
  value: number;
  /** The gauge's geometry at `value`. */
  draw(value: number): Geometry[];
}

/** One slice of a pie: its key (the item's), its category, and the value it sums. */
export interface PieSlice {
  key: string;
  label: string;
  value: number;
}

/**
 * What a value transition (`animation.values`) needs of a pie, which it
 * gives only in scenes of charts that ask for it: its slices in order, where
 * each ends, its size, and how it draws other slices, so that frames between
 * two scenes draw sectors, leaders, and labels as the pie does.
 */
export interface PieSlices {
  items: readonly PieSlice[];
  /** Each slice's end, as a fraction of the turn clockwise from the top. */
  ends: Float64Array;
  /** Outer radius, in pixels. */
  r: number;
  /** Whether labels are drawn beside the slices. */
  labeled: boolean;
  /** The pie's sectors, leaders, and labels with `items` ending at `ends`, out to radius `r`. */
  draw(items: readonly PieSlice[], ends: Float64Array, r: number, labeled: boolean): Geometry[];
  /** The layout items `draw` draws (see `PanelItems`). */
  placed(items: readonly PieSlice[], ends: Float64Array, r: number): readonly ItemInfo[];
}

/**
 * One sector of a sunburst, as a value transition moves it: its item's key
 * and its parent's (undefined under the whole tree's root), its angles as
 * fractions of the turn clockwise from 12 o'clock, and its ring depths (the
 * middle disc from 0 to 1, the first ring from 1 to 2), unclamped in frames
 * between two scenes; its paint (no fill: not painted), its label as drawn,
 * how opaque it is, and how far it lies along the radius (1 along it, 0
 * across, between in frames), and the item it draws for `getItems`, if
 * any, with that item as its scene's pointer reads it (both made when read).
 */
export interface Sector {
  readonly key: string;
  readonly parent: string | undefined;
  readonly start: number;
  readonly end: number;
  readonly inner: number;
  readonly outer: number;
  readonly fill: string | undefined;
  readonly opacity: number;
  readonly label: SectorLabel | undefined;
  readonly shown: number;
  readonly radial: number;
  readonly info: (() => ItemInfo) | undefined;
  readonly item: (() => LayoutItem) | undefined;
}

/**
 * A sector's label: its items, placed at its middle (x, y), which stands at
 * `angle` (radians, as drawn); labels along the radius (`turns`) turn with
 * their sector.
 */
export interface SectorLabel {
  readonly items: readonly TextItem[];
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly turns: boolean;
}

/**
 * A scene's sunburst sectors by tree node, read from the mark's own arrays,
 * which value transitions make `Sector`s of (dom/value-sectors.ts): the
 * nodes drawn (the middle, node 0, first when painted, then ring by ring),
 * per node its angles as fractions of the turn (start and end), depth,
 * parent, paint (the middle's at node 0), and label, the key of the
 * middle's parent in the whole tree, and each node's key and items.
 */
export interface SectorNodes {
  readonly nodes: readonly number[];
  readonly spans: Float64Array;
  readonly depth: ArrayLike<number>;
  readonly parent: ArrayLike<number>;
  readonly fills: readonly (string | undefined)[];
  readonly opacities: Float64Array;
  readonly labels: ReadonlyMap<number, SectorLabel>;
  readonly above: string | undefined;
  key(node: number): string;
  info(node: number): ItemInfo;
  item(node: number): LayoutItem;
}

/**
 * Where a sunburst is drawn, in pixels: its center, its outer radius, the
 * empty middle's radius, and each ring's width.
 */
export interface SunburstShape {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly hole: number;
  readonly ring: number;
}

/**
 * The engine code value transitions draw, list, and pick a sunburst's
 * frames with, which their chunk does not import (dom/value-transition.ts):
 * how rings and labels draw, the cuts of a whole sector and center disc, and arcs' paths,
 * hit tests, and item geometry.
 */
export interface SunburstKit {
  readonly rings: Drawing<ArcGeometry>;
  readonly labels: Drawing<LabelsGeometry>;
  readonly whole: number;
  readonly outer: number;
  readonly ArcPath: typeof ArcPath;
  readonly traceSector: typeof traceSector;
  readonly inSector: typeof inSector;
  readonly sectorInfo: typeof sectorInfo;
}

/**
 * What a value transition (`animation.values`) needs of a sunburst, which
 * it gives only in scenes of charts that ask for it: its sectors drawn (a
 * frame's, or a scene's by node), the key of the node in its middle (its
 * drill root; undefined at the whole tree), where it is drawn, and what
 * frames draw with: the breadcrumbs, the mark's key, the gaps between
 * sectors (radians) and rings (pixels), and the engine code.
 */
export interface SunburstSectors extends SunburstShape {
  readonly sectors: readonly Sector[] | SectorNodes;
  readonly root: string | undefined;
  readonly crumbs: readonly Geometry[];
  readonly id: string;
  readonly gap: number;
  /** Requested radial gap, resolved against each moving sector's thickness. */
  readonly ringGap: number;
  readonly kit: SunburstKit;
}

/** One shape of a polygons geometry: rings of points, filled together. */
export interface PolygonShape {
  /** x, y per point in CSS pixels. */
  coords: Float32Array;
  /** Where each ring starts, in points, and where the last one ends. */
  rings: Uint32Array;
  /** SVG path data of the rings, kept once made: the same shape is drawn again as colors change. */
  path: string | undefined;
}

/**
 * Filled polygons, such as a map's regions: each shape's rings filled
 * together with the even-odd rule (so holes stay empty), then bordered.
 */
export interface PolygonGeometry extends Geometry {
  kind: "polygons";
  draw: Drawing<PolygonGeometry>;
  shapes: readonly PolygonShape[];
  /** The colors shapes are filled with, and each shape's index into them. */
  colors: readonly string[];
  colorIndex: Uint32Array;
  fillOpacity: number;
  stroke: string;
  /** 0 for no border. */
  strokeWidth: number;
  /** The border's opacity; 1 when absent. */
  strokeOpacity?: number | undefined;
  /**
   * Where the shapes' points are drawn when not where they are (a map
   * zoomed or panned, which reuses shapes projected at a nearby scale):
   * x + k * a point's x, y + k * its y. Borders keep their width.
   */
  transform?: ShapeTransform | undefined;
}

/** A uniform scale and a move: a point (px, py) lands at (x + k px, y + k py). */
export interface ShapeTransform {
  k: number;
  x: number;
  y: number;
}

/** How faces of one style are drawn. */
export interface FaceStyle {
  fill: string;
  /** From 0 to 1. */
  opacity: number;
  /** The radius of the style's discs, in pixels. */
  radius: number;
  /** Polygons' outline color, or undefined for none. */
  stroke: string | undefined;
  strokeWidth: number;
}

/**
 * Polygons and discs over shared vertices, drawn in order: a 3D chart's
 * surface cells and points, back to front. A face of one corner is a disc;
 * a polygon is filled as a fan of triangles from its first corner, each
 * turned the same way, so a cell folded edge-on covers what its triangles
 * do, and its outline is stroked after.
 */
export interface FaceGeometry extends Geometry {
  /** Optional owner of a panel's latest CPU raster, reused per Canvas target. */
  rasterOwner?: object;
  kind: "faces";
  draw: Drawing<FaceGeometry>;
  /** x, y per vertex in CSS pixels. */
  vertices: Float32Array;
  /** Vertex indices of every face's corners, face after face in drawing order. */
  corners: Uint32Array;
  /** Where each face's corners start in `corners`; entry `count` ends the last face. */
  starts: Uint32Array;
  count: number;
  /** Each face's index into `styles`. */
  style: Uint16Array;
  styles: readonly FaceStyle[];
  /** Set when a GPU painter draws the chart instead of these faces (see Batches3D). */
  batches?: Batches3D | undefined;
}

/** One layer of a 3D chart for a GPU painter (render/webgl3d.ts). */
export type Batch3D = PointBatch3D | LineBatch3D | TriangleBatch3D;

/** Points: the layer's source columns, placed by the axes' mappings, and each row's color. */
export interface PointBatch3D {
  kind: "points";
  /** Values per row, as the table holds them. */
  x: NumericArray;
  y: NumericArray;
  z: NumericArray;
  /** Table version of the columns: with their identity, it tells whether uploaded copies are current. */
  version: number;
  /** Per row: an index into `palette`, or 255 for rows not drawn. */
  style: Uint8Array;
  /** CSS colors, opaque. */
  palette: readonly string[];
  radius: number;
}

/**
 * Paths drawn as ribbons a constant width on screen: runs of points in the
 * box, each one's style saying how the segment to the next is drawn.
 */
export interface LineBatch3D {
  kind: "lines";
  /** The same object while `arrays()` gives the same arrays. */
  key: object;
  /** Segments drawn: what drawing them on the CPU would cost. */
  segments: number;
  /** CSS colors, opaque. */
  palette: readonly string[];
  /** In CSS pixels. */
  width: number;
  arrays(): LineArrays;
}

export interface LineArrays {
  /**
   * x, y, z per point in the box's normalized coordinates, inside it:
   * segments reaching past the box are cut at its walls, in float64.
   */
  positions: Float32Array;
  /** Per point: the index into `palette` of the segment to the next; 255 for none. */
  style: Uint8Array;
}

/**
 * Triangles of flat colors, lit as a whole cell is: a surface's cells. Each
 * triangle takes its color and normal from its last vertex, as WebGL's flat
 * attributes do.
 */
export interface TriangleBatch3D {
  kind: "triangles";
  /** The same object while `arrays()` gives the same arrays. */
  key: object;
  /** Cells drawn: what drawing them on the CPU would cost. */
  cells: number;
  /**
   * RGBA bytes of the colors cells take: 256 per shading level, `levels`
   * levels (1 for unshaded surfaces), from facing the light least to most.
   */
  shades: Uint8Array;
  levels: number;
  /** Steps of the depth buffer the triangles are drawn back by, so points and lines lying on them show. */
  behind: number;
  arrays(): TriangleArrays;
}

export interface TriangleArrays {
  /** x, y, z per vertex, in the box's normalized coordinates. */
  positions: Float32Array;
  /** Per vertex: the unit normal (in the box's units) of the triangles ending at it; zero where degenerate. */
  normals: Float32Array;
  /** Per vertex: the color (an index into a level of `shades`) of the triangles ending at it. */
  colors: Uint8Array;
  /** Three vertices per triangle. */
  indices: Uint16Array | Uint32Array;
}

/**
 * A 3D chart for a GPU painter, which draws every layer with one depth
 * test rather than in order: the layers, how each axis maps values into the
 * box (as a scale's mapping onto -1 to 1) for points, the view, and the light.
 */
export interface Batches3D {
  batches: readonly Batch3D[];
  /** The axes' mappings, where every axis has one (category axes do not); point layers need them. */
  axes: readonly [Mapping, Mapping, Mapping] | undefined;
  /** Screen x and y, and depth, per normalized coordinate: right x, y; up x, y, z; eye x, y, z. */
  view: Float64Array;
  cx: number;
  cy: number;
  scale: number;
  /** The eye's distance in perspective; Infinity when orthographic. */
  distance: number;
  /** Toward the light, a unit vector in the box's units. */
  light: readonly [number, number, number];
  /**
   * The same chart as faces in drawing order, made when a canvas draws it
   * without a GPU. `lost` when the painter lost its context: marks too large
   * for the CPU leave theirs out until a fresh painter draws them.
   */
  faces(lost?: boolean): FaceGeometry;
}

/** The geometry of the built-in marks, for code that narrows by kind. */
export type MarkGeometry =
  | ArcGeometry
  | LineGeometry
  | AreaGeometry
  | RuleGeometry
  | TextGeometry
  | LabelsGeometry
  | RectGeometry
  | PointGeometry
  | RasterGeometry
  | ShapesGeometry
  | SegmentGeometry
  | PolygonGeometry
  | FaceGeometry;

export interface AxisTick {
  /** Pixel position along the axis. */
  position: number;
  /** The tick's value: a number, epoch ms on time axes, a band index on category axes. */
  value: number;
  label: string;
}

/**
 * Text at its final place, as every renderer draws it: anchored at (x, y)
 * by its start, middle, or end and its baseline, turned `angle` degrees
 * clockwise about that point.
 */
export interface TextItem {
  readonly type: "text";
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "middle" | "end";
  readonly baseline: "middle" | "hanging" | "alphabetic";
  readonly angle: number;
  readonly paint: TextPaint;
  /**
   * Alphabetic text placed as a block (`verticalAlign: "baseline"`): how
   * far its first line's box reaches above `y`, before any turn. Without
   * it, alphabetic text is taken to reach 0.8 em above (a part's run).
   */
  readonly above?: number | undefined;
  /** Drawn at this share of the paint's opacity, as a hidden series' legend entry is. */
  readonly opacity?: number | undefined;
  /** The outline drawn under the text, resolved against what it is drawn on. */
  readonly halo?: ResolvedHalo | undefined;
  /** The paint's background box, padded around the text, before any turn. */
  readonly box?: Rect | undefined;
}

/** Straight lines in one stroke: x1, y1, x2, y2 per segment. */
export interface SegmentsItem {
  readonly type: "segments";
  readonly coords: readonly number[];
  readonly paint: StrokePaint;
}

/** A shape in SVG path data drawn about `at`, such as a legend's glyph. */
export interface ShapeItem {
  readonly type: "shape";
  readonly d: string;
  readonly at: readonly [number, number];
  readonly fill: string;
  readonly fillOpacity?: number | undefined;
  /** An outline 1 pixel wide, with round joins. */
  readonly stroke?: string | undefined;
  readonly opacity?: number | undefined;
}

/** A rectangle, rounded by `radius`. */
export interface RectItem {
  readonly type: "rect";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly fill: string;
  readonly opacity?: number | undefined;
}

/**
 * A rectangle filled with a color ramp from left to right: each stop at its
 * offset, from 0 to 1.
 */
export interface RampItem {
  readonly type: "ramp";
  /** Ramps up from the bottom, as a vertical colorbar does, rather than left to right. */
  readonly vertical?: boolean | undefined;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly stops: readonly string[];
  readonly offsets: readonly number[];
}

/** What guides are drawn of: placed text, lines, shapes, rectangles, and ramps. */
export type GuideItem = TextItem | SegmentsItem | ShapeItem | RectItem | RampItem;

/**
 * Chart furniture at its final place: what renderers draw (`items`, in
 * order) and, by kind, what the runtime and tests read of it. Renderers
 * draw the items and compute no positions of their own.
 */
export interface GuideBase {
  /** Unique within the scene and the same from one scene to the next. */
  readonly key: string;
  readonly items: readonly GuideItem[];
}

/**
 * Where an axis is drawn and how it looks, everything its items are made
 * from: other ticks are placed the same way (`axisItems`), as a change of
 * view playing places the ticks between two scenes.
 */
export interface AxisPlacement {
  /**
   * Below the plot, an x axis, which draws its line and tick marks; beside
   * it, a y axis, which draws neither; axes the guides list on any side.
   */
  readonly side: "top" | "bottom" | "left" | "right";
  /** The axis' line: y for an axis below the plot, x for one beside it. */
  readonly edge: number;
  /** Its extent along its direction, from the plot's start to its end. */
  readonly start: number;
  readonly end: number;
  readonly tickLength: number;
  /**
   * Pixels from the line to the labels (to the line they hang from below
   * it, their last line's box above it, their near end beside it), past
   * tick marks as long as the default x axes'.
   */
  readonly gap: number;
  /** What the labels and title are drawn on, for their halos: the chart's background. */
  readonly surface: string;
  readonly paints: {
    readonly line: StrokePaint;
    readonly tick: StrokePaint;
    readonly label: TextPaint;
    readonly title: TextPaint;
  };
}

/** A tick label as its axis laid it out, for input to pick. */
export interface LabelBox {
  /** The tick layer: "major", or the id of a layer an axis the guides list adds. */
  readonly layer: string;
  /** The tick's value: epoch ms on time axes, a band index on category axes. */
  readonly value: number;
  /** On category axes, the category (null: the band of rows missing one). */
  readonly category: string | null | undefined;
  readonly text: string;
  /** The box it was laid out in, in CSS pixels of the chart. */
  readonly box: Rect;
}

/** An axis of a panel: its scale's ticks along one side of the plot, and its title. */
export interface AxisGuide extends GuideBase, AxisPlacement {
  readonly kind: "axis";
  /**
   * The ids of the tick layers an axis the guides list draws ("major"
   * first); value transitions lay such axes out again for each frame.
   */
  readonly layers?: readonly string[] | undefined;
  /** The scale it shows: "x", "y", or "yRight". */
  readonly scale: string;
  readonly ticks: readonly AxisTick[];
  /**
   * For an axis the guides list, the boxes its guide laid its tick labels
   * out in, which input picks; automatic axes' are their labels' as drawn.
   */
  readonly labelBoxes?: readonly LabelBox[] | undefined;
  /** Its title: at (x, y), the side of the text `anchor` says (its middle by default). */
  readonly title:
    | { text: string; x: number; y: number; anchor?: TextItem["anchor"] | undefined }
    | undefined;
}

/** The chart's title. */
export interface TitleGuide extends GuideBase {
  readonly kind: "title";
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/**
 * A panel's title or a facet panel's header (a grid's column and row
 * values too): centered vertically on `y`, starting at, centered on, or
 * ending at `x`, and turned `angle` degrees clockwise about that point.
 */
export interface HeaderGuide extends GuideBase {
  readonly kind: "header";
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "middle" | "end";
  readonly angle: 0 | 90;
}

export interface LegendItem {
  key: string;
  label: string;
  color: string;
  /**
   * The swatch's shape for point series, as SVG path data centered on
   * (0, 0); otherwise the swatch is a rounded square.
   */
  glyph?: string | undefined;
  /** The glyph's outline color, drawn 1 pixel wide, for outlined points. */
  stroke?: string | undefined;
  /**
   * The series keys the entry hides and shows, when not its own key: none
   * in a legend whose `action` is not "hide".
   */
  targets?: readonly string[] | undefined;
  /** In a legend that selects, the keys of what the entry selects (the series they name). */
  selects?: readonly string[] | undefined;
  /**
   * What showing the entry lets go of, where more than its targets: what
   * else hides what they name (a mark hidden whole, a predicate over rows
   * of its series), so that it shows all of it.
   */
  shows?: readonly string[] | undefined;
  /**
   * A swatch drawn as the marks look (a dashed line, a symbol), in place
   * of the square or glyph: its items, centered vertically on 0 and
   * starting at 0, and the room it takes, the same for a legend's entries.
   */
  sample?:
    | { readonly width: number; readonly height: number; readonly items: readonly GuideItem[] }
    | undefined;
  hidden: boolean;
  /** Hidden in some panels and shown in others, by panels' own legends. */
  mixed?: boolean | undefined;
  x: number;
  y: number;
}

/**
 * The series legend: an entry per series, each a swatch then its label, at
 * (x, y), its left edge and middle. The browser draws it as buttons from
 * `entries`, in the label's style; static output draws `items`.
 */
export interface LegendGuide extends GuideBase {
  readonly kind: "legend";
  readonly entries: readonly LegendItem[];
  /** What pressing an entry does, where not "hide" (see `LegendOptionsSpec.action`). */
  readonly action?: LegendAction | undefined;
  /** A panel's legend: the subplot whose marks its entries hide and show, there only. */
  readonly panel?: string | undefined;
  readonly label: TextPaint;
  /** The labels' halo over what the legend is drawn on. */
  readonly halo: ResolvedHalo | undefined;
}

/**
 * The legend of a continuous color scale: its title, low and high values,
 * and color ramp, on one line or stacked (see marks/ramp-legend.ts).
 */
export interface RampGuide extends GuideBase {
  readonly kind: "ramp";
  readonly stops: readonly string[];
  /**
   * Where the ramp's middle color sits, from 0 to 1, for diverging scales:
   * the midpoint's place between the low and high values. Stops below the
   * middle spread over the ramp up to it, the rest beyond.
   */
  readonly middle: number | undefined;
  /** What it says, whole; its items draw it where and as it fits, but a blank title. */
  readonly title: { text: string };
  readonly low: { text: string };
  readonly high: { text: string };
  /**
   * SVG markup of its ramp item, which the shared writer leaves to the
   * marks with color ramps (see marks/legend-parts.ts) so other charts do
   * not carry it; `id` is unique in the document, for the gradient.
   */
  readonly rampMarkup: (item: RampItem, id: string) => string;
}

/**
 * A legend of point sizes, shapes, or category colors: a title, then glyphs
 * in their `fill` (or the theme's muted color), each followed by its label.
 * Glyphs are SVG path data centered on (0, 0), drawn at (x, y); other
 * positions are left edges, and `y` is the middle of an item's row.
 */
export interface KeyGuide extends GuideBase {
  readonly kind: "key";
  readonly title: { text: string; x: number; y: number };
  readonly entries: readonly {
    glyph: string;
    x: number;
    y: number;
    fill?: string;
    label: { text: string; x: number };
  }[];
}

/**
 * What a legend draws besides its entries that toggle series: its title,
 * and entries that toggle nothing (a shaded region's), drawn as items.
 */
export interface CaptionGuide extends GuideBase {
  readonly kind: "caption";
}

/**
 * A colorbar: a color scale's colors along its values, with ticks, labels,
 * and a title, drawn as items; it carries the SVG markup of its ramp, as a
 * ramp legend does.
 */
export interface ColorbarGuide extends GuideBase {
  readonly kind: "colorbar";
  readonly rampMarkup: (item: RampItem, id: string) => string;
}

/** Chart furniture outside panels' axes, in drawing order. */
export type Guide =
  | TitleGuide
  | HeaderGuide
  | LegendGuide
  | RampGuide
  | KeyGuide
  | CaptionGuide
  | ColorbarGuide;

/**
 * One plotting area: its plot, its grid lines and geometry painted in the
 * order `paint` gives, and the axes around it.
 */
export interface Panel {
  /** Unique within a scene and the same from one scene to the next. */
  key: string;
  /** Area inside the axes, where data is clipped. */
  plot: Rect;
  /**
   * What geometry cut to the plot is cut to, where it differs from the
   * plot: the plot reaching past its fitted axes' ends by half the widest
   * stroke, so strokes on the data's extremes draw whole.
   */
  clip?: Rect | undefined;
  /**
   * The plot's background, drawn under the grid lines, and its border,
   * drawn over the data; undefined when it has neither.
   */
  frame?: PlotPaint | undefined;
  /** Its grid lines, a batch per axis, painted among its geometry at their `zIndex`. */
  grids: GridBatch[];
  axes: AxisGuide[];
  /** Geometry in the order its marks emit it. */
  marks: Geometry[];
  /**
   * The order its grid batches and geometry are painted in (see
   * scene/paint.ts), as indexes into them listed one after the other;
   * without one, its grid batches, then its geometry.
   */
  paint?: readonly number[] | undefined;
  /**
   * An inset's box, its title and axes included, which it covers with the
   * chart's background over the panels drawn before it.
   */
  cover?: Rect | undefined;
  /**
   * Where a panel with insets over it paints its plot background: the plot
   * without their boxes; and where what it does not cut to its plot may
   * draw: the chart without those boxes. Rectangles do not overlap.
   */
  visible?: readonly Rect[] | undefined;
  /** The plot clip without inset boxes, including room for strokes at fitted ends. */
  cuts?: readonly Rect[] | undefined;
  /** The visible rectangles for another plot clip, preserving inset exclusions during transitions. */
  reclip?: ((clip: Rect) => readonly Rect[]) | undefined;
  keep?: readonly Rect[] | undefined;
  /** In a panel a layout mark draws, its items as drawn there. */
  items?: PanelItems | undefined;
  /**
   * In a map's panel with a street map, the map as drawn (`MapBase`): what
   * a mounted chart plans and draws the tiles under the panel's marks from
   * (dom/tile-layer.ts). Exports draw no tiles.
   */
  basemap?: MapBase | undefined;
}

/**
 * A layout mark's items as a panel draws them (`Chart.getItems`): the
 * mark's key, and the items where it publishes them, made when first asked
 * for. Marks placed by the items or in pixels beside it (decorations) are
 * drawn again by `decorate`, over the mark's geometry `under` and items
 * `items` (made when a mark reads them; none for marks that give none) of
 * a frame a value transition draws: the panel's geometry then, in paint
 * order, and the decorations' drawn-mark records.
 */
export interface PanelItems {
  readonly mark: string | number;
  readonly list: (() => readonly ItemInfo[]) | undefined;
  readonly decorate?:
    | ((
        under: Geometry[],
        items: (() => readonly ItemInfo[]) | undefined,
      ) => { marks: Geometry[]; records: readonly DrawnMark[] })
    | undefined;
  /**
   * In a frame of a sunburst's value transition, the item drawn at (px, py)
   * and what decorations drew, as the pointer reads them.
   */
  readonly pick?: ((px: number, py: number) => LayoutItem | undefined) | undefined;
  readonly records?: readonly DrawnMark[] | undefined;
}

export interface Scene {
  width: number;
  height: number;
  pixelRatio: number;
  theme: Theme;
  /** Plotting areas; a chart without facets has one. */
  panels: Panel[];
  /**
   * With insets, the panels in the order they are painted: those in cells
   * (and a navigator's strip), then each inset over its box; else `panels`.
   */
  painted?: readonly Panel[] | undefined;
  /** The title, panels' titles and headers, and legends, in drawing order. */
  guides: Guide[];
  /** Points in all mark geometry after level-of-detail reduction. */
  vertices: number;
  /**
   * In a mounted chart, the strips below street maps kept for credits,
   * which tooltips and toolbars keep clear (dom/tile-layer.ts).
   */
  reserved?: readonly Rect[] | undefined;
  /** Why drawing the scene left something out: a canvas without a 2D context (see `contextOf`). */
  unpainted?: ChartError | undefined;
}

export const LEGEND_SWATCH = 10;

/**
 * Pixels from an axis line to its tick labels, on x and y alike, past tick
 * marks as long as the default x axes'. Larger text sits further out, so
 * that the lowest y label, centered on the bottom of the plot, clears the
 * x labels hanging below it.
 */
export function tickLabelGap(fontSize: number): number {
  return Math.max(8, Math.round(fontSize * 0.65));
}

/** Where each of `stops` sits along a ramp, from 0 to 1: evenly, with the middle stop at `middle`. */
export function rampOffsets(stops: readonly string[], middle = 0.5): number[] {
  const last = Math.max(1, stops.length - 1);
  return stops.map((_, i) => {
    const t = i / last;
    return t <= 0.5 ? t * 2 * middle : middle + (t - 0.5) * 2 * (1 - middle);
  });
}

/** A scene's guides of one kind, in drawing order. */
export function guidesOf<K extends Guide["kind"]>(
  scene: Pick<Scene, "guides">,
  kind: K,
): Extract<Guide, { kind: K }>[] {
  return scene.guides.filter((guide): guide is Extract<Guide, { kind: K }> => guide.kind === kind);
}
