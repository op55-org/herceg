// What the model asks of the feature compiler, the code for what only some
// charts ask of their marks: channels beyond constants (fields through
// categorical scales, conditions), styles by value, markers, and which
// observations lines and areas connect (`continuity`, `where`). It loads
// with the charts that use it: a live chart imports it before drawing such
// a configuration, and static output brings it with it.

import type { NumericArray } from "../data/column.ts";
import type { ReadonlyTable, Table } from "../data/table.ts";
import type { ChartFieldKit, ChartFields } from "../fields/chart.ts";
import type { mappedColors, stepsAt } from "../fields/colors.ts";
import type { CompiledFields, Steps } from "../fields/display.ts";
import type { FieldDisplays } from "../fields/rules.ts";
import type { TimeZone } from "../format/zone.ts";
import type { Bounds } from "../guides/axes.ts";
import type { GuideFields } from "../guides/fields.ts";
import type { AttachedLabel } from "../layout/attached.ts";
import type { baseline } from "../layout/baseline.ts";
import type { PanelDrawing, PlacePanel } from "../layout/placer.ts";
import type { MeasureText } from "../layout/text.ts";
import type { Breaks } from "../lod/m4.ts";
import type { RangeIndex } from "../lod/minmax-index.ts";
import type { PointSink, Polyline } from "../lod/polyline.ts";
import type { CustomSeries } from "../marks/custom.ts";
import type { Slot } from "../marks/dodge.ts";
import type { ContentWriter } from "../marks/features/content.ts";
import type { itemLegends } from "../marks/features/item-legends.ts";
import type { displayedContent } from "../marks/features/label-displays.ts";
import type { naming } from "../marks/features/names.ts";
import type { PartText } from "../marks/features/part-text.ts";
import type { TracedEdge } from "../marks/features/provenance.ts";
import type { ChartMark, Frame, GlyphKey, Mark, Palette } from "../marks/mark.ts";
import type { RowBindings } from "../marks/row-bindings.ts";
import type { Series } from "../marks/series.ts";
import type { TraceFrame } from "../marks/trace.ts";
import type { Connections } from "../marks/union-stack.ts";
import type { Geometry, Rect } from "../scene/scene.ts";
import type { ChannelsSpec, SymbolName } from "../spec/encoding.ts";
import type { FormatSpec, SwatchSpec } from "../spec/guides.ts";
import type { Dash } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { clearDomain } from "./clearance.ts";
import type { GuideKit } from "./guides.ts";
import type { TableName } from "./identity.ts";
import type { LegendEntry, LegendPart } from "./legend.ts";
import type { ChartConfig } from "./model.ts";

/**
 * What the feature compiler uses of the chart's own code: the guide
 * compiler's kit (`GUIDE_KIT`), handed to it for the same reason, and how
 * to tell a color from a field's name: the browser's `CSS.supports` on a
 * page, the CSS color reader in static output (a chunk of its own would
 * hold the reader where both the chart and the compiler imported it).
 */
export type FeatureKit = GuideKit & { isColor(value: string): boolean };

/**
 * What a chart loads for field displays (`fields`) and series named by
 * parts (fields/compile.ts, `needsFeatures`), in a chunk of its own that
 * charts without them never load, and hands to the compilers in their kit
 * (`GUIDE_KIT.loaded`): displays compiled for a chart, what axes read of
 * them, series' names and value writers, and the content labels take from
 * them.
 */
export interface DisplayCode {
  /**
   * `fields` checked and compiled for a chart in `locale` and `zone` (see
   * fields/chart.ts), once for the displays given there (those of a
   * `compileFields` result).
   */
  chartFieldsOf(
    fields: FieldDisplays | CompiledFields,
    kit: ChartFieldKit,
    locale: string | undefined,
    zone: TimeZone,
  ): ChartFields;
  guideFields(config: ChartConfig, fields: ChartFields, kit: GuideKit): GuideFields;
  naming: typeof naming;
  displayedContent: typeof displayedContent;
  itemLegends: typeof itemLegends;
  mappedColors: typeof mappedColors;
  stepsAt: typeof stepsAt;
}

/**
 * A series' swatch: one a spec could give, a box whose fill has an opacity
 * of its own under the outline's (`opacity` fades both), or a marker's
 * symbol as SVG path data about its center, `size` pixels across.
 */
export type SeriesSwatch =
  | Exclude<SwatchSpec, { type: "composite" | "rect" }>
  | (Extract<SwatchSpec, { type: "rect" }> & { fillOpacity?: number })
  | { type: "glyph"; d: string; size: number; fill: string; stroke?: string; opacity?: number }
  | { type: "composite"; parts: readonly SeriesSwatch[] };

/** Checks and compiles a configuration's mark features (marks/features/compile.ts). */
export interface FeatureCompiler {
  /**
   * Throws for what the configuration's marks ask that it refuses, naming
   * where. `previous`, the chart's compilation before, keeps its scales'
   * values in their places. `identities` says what the marks' series stand
   * for, which colors by value follow.
   */
  compile(
    config: ChartConfig,
    marks: readonly Mark[],
    previous: CompiledFeatures | undefined,
    identities: Identities,
  ): CompiledFeatures;
  /**
   * The names of the tables marks' value fields come from, where two would
   * take one name (model/identity.ts, `simpleNames`); throws for two tables
   * of one name.
   */
  names(
    tables: readonly (Table | undefined)[],
    places: readonly (string | number)[],
    last: ReadonlyMap<Table, TableName> | undefined,
  ): (TableName | undefined)[];
}

/** What the model resolved of what series stand for (see model/identity.ts). */
export interface Identities {
  /**
   * The prefix of each mark's series' identity keys, as the compiler's
   * `marks`: undefined for marks whose series stand for nothing.
   */
  readonly scopes: readonly (string | undefined)[];
  /** Each of the compiler's `marks`' index in the chart's `marks`, which errors name. */
  readonly positions: readonly number[];
  /**
   * The prefix of the identity keys of category `field`'s values, which
   * colors of the values of `table`'s field read by the mark at `index`
   * (among the chart's marks) follow.
   */
  field(table: Table, field: string, index: number): string;
}

/** A configuration's mark features, compiled. */
export interface CompiledFeatures {
  /**
   * Places the series labels of a panel's marks, `drawings`, together,
   * adding each mark's to its geometry (painted where it paints); the boxes
   * of the labels drawn, which annotation labels keep off
   * (layout/placer.ts).
   */
  labels?(drawings: readonly PanelDrawing[]): Rect[];
  /**
   * The panel placer (layout/placer.ts), for panels whose labels that give
   * way are bars' alone, as no mark brings one: series labels first
   * (`labels`), then every mark's labels together.
   */
  placer?: PlacePanel;
  /** What `mark` takes from the features; undefined for a mark that uses none. */
  of(mark: Mark): MarkFeatures | undefined;
  /**
   * Legend entries with the declared domain of each of the chart's scales
   * that series and layout items stand for in place of the entries of its
   * values: in domain order, drawn or not. Pairs reading the same lookup
   * name retain an entry per structured identity. A `plain` legend (no guides to name marks left out of legends) lists none
   * of the scales only those read. With field displays, entries layout
   * items stand for are named as the marks sharing them write their value
   * alike, and layout marks' `parts` are written through the displays, in
   * place, keeping their keys.
   */
  listDomains(entries: readonly LegendEntry[], plain: boolean, parts: LegendPart[]): LegendEntry[];
  /** The keys of the values of declared domains `mark`'s series stand for, which it owns in legends. */
  domainKeys(mark: ChartMark): string[];
  /**
   * The legend parts `listDomains` last made for `mark` (keys of display
   * colors), which it owns: listed in legends unless its `legend` is false,
   * and shown by guides naming its color whatever its `legend`.
   */
  ownParts(mark: ChartMark): readonly LegendPart[];
  /**
   * Whether `mark` owns legend parts where it draws rows (`ownParts`), by
   * what it reads alone: guides may name its color, with rows or none.
   */
  ownsKeys(mark: ChartMark): boolean;
  /**
   * An annotation's legend entries by its labels (`Mark.labelEntries`, in
   * the mark's look): a region painted per row's in the paint of the first
   * row holding each label; others' as they are.
   */
  labelLooks(mark: Mark, entries: LegendEntry[]): LegendEntry[];
  /** `frame` with the scales placing a mark's rows where `bound` binds them (marks/row-bindings.ts). */
  frame(frame: Frame, bound: RowBindings): Frame;
  /**
   * For a mark reading its slots here (dodged lines, areas, and points,
   * `Dodging.lazy`), a series' slot in its bands as its panel's marks share
   * them (marks/band-slots.ts), and its share of them in pixels.
   */
  slot(mark: Mark, s: Series, frame: Frame): Slot;
  share(mark: Mark, s: Series, frame: Frame): { center: number; width: number };
  /**
   * Before each scene's series: the categorical scales' values, from every
   * mark's rows, `slot`, the chart's palette slot of an identity key (for
   * colors by value that no declared scale gives), and `paint`, which reads
   * the colors the options give (scales' maps, channels' values, looks).
   */
  update(theme: Theme, slot: (key: string) => number, paint: PaintReader): void;
  /**
   * The prefixes of identity keys the compiler gives series and rows beyond
   * the core's (see marks/features/identity.ts), whose hidden keys stay.
   */
  readonly scopes: ReadonlySet<string>;
  /**
   * With `scales.color` declared, what a layout mark's items (a pie's
   * slices) stand for and their colors: its values, through it (its
   * panel's, for a scale of each panel's own), as every mark's.
   */
  items?(
    mark: Mark,
  ): { readonly prefix: string; color(value: string | null): string | undefined } | undefined;
  /**
   * The chart's field displays (`fields`), which tooltip fields read;
   * undefined for a chart without them.
   */
  readonly fields?: ChartFields | undefined;
}

/**
 * How the compiler writes numbers in `format` (format/patterns.ts): a
 * pattern (times for a time pattern), a duration, or a unit with prefixes;
 * `path` names the format in errors.
 */
export type FormatWrite = (
  format: FormatSpec,
  locale: string | undefined,
  path: string,
) => (value: number) => string;

/**
 * Layout marks writing values in formats only the compiler writes, which
 * hands them its writer, and the chart's field displays (`fields`), where
 * it has them; `index` is the mark's place among the chart's marks, which
 * messages name.
 */
export interface FormatUser {
  useFormats(write: FormatWrite, fields: ChartFields | undefined, index: number): void;
}

/** One mark's compiled features. */
export interface MarkFeatures {
  /** Pixels a line's markers reach past their observations along each axis, as `Mark.inset`. */
  readonly inset?: { readonly x: number; readonly y: number } | undefined;
  /** Automatic padding's solver, as `Mark.clearDomain`, with `inset`. */
  readonly clearDomain?: typeof clearDomain | undefined;
  /** The mark's series' colors: by value through its color channel, by series through `style.by`. */
  palette(palette: Palette): Palette;
  /** What a series of the mark draws with, set on it as it is resolved. */
  attach(series: Series): void;
  /** How the mark writes values in `format`, the forms the compiler writes (`FormatWrite`) included. */
  format?: FormatWrite | undefined;
  /**
   * Labels following series the mark draws (`labels` on lines and areas,
   * text `from` a mark) in `frame`'s panel, once the mark is drawn there,
   * for `CompiledFeatures.labels` to place with the panel's others
   * (marks/features/labels.ts).
   */
  labels?(frame: Frame): readonly AttachedLabel[];
  /**
   * What those labels outside the plot took left and right, as last placed
   * (`Mark.room`): at least their room's least, and a fixed room whole, before
   * anything is drawn.
   */
  room?(): [number, number];
  /**
   * A rule's labels outside the plot in a `room`: its bounds, checked, and
   * how a label wider than its most is shortened to it (layout/attached.ts
   * `fitLabel`), as series labels are.
   */
  readonly labelRoom?:
    | {
        readonly bounds: Bounds;
        fit(
          text: string,
          parts: PartText | undefined,
          width: number,
          font: string,
          measure: MeasureText,
        ): [string, PartText | undefined] | undefined;
      }
    | undefined;
  /**
   * For rules', regions', and text marks' labels whose style places them by
   * their first line's baseline: how labels in a paint are placed so
   * (layout/baseline.ts), the font read once for the paint.
   */
  readonly baseline?: typeof baseline | undefined;
  /** How labels of parts (`content`: a bar's, an annotation's) are written (marks/features/content.ts). */
  readonly content?: ContentWriter | undefined;
  /** For rules and regions at a field's thresholds: the steps the chart's displays give it. */
  readonly steps?: Steps | undefined;
  /** Which rows connect, where a stack of a series field breaks (marks/union-stack.ts). */
  readonly continuity?: Connections | undefined;
  /**
   * For lines and areas with `where` or continuity's `defined`: whether a
   * row is drawn, as their series read it (`SeriesFeatures.drawn`).
   */
  readonly drawn?: ((row: number) => boolean) | undefined;
  /**
   * For a series field's stack with `where`: a series' rows as a layer
   * takes them, without those left out at its ends along the stack's
   * positions (`x`, given for rows not in their order); undefined for a
   * series that is no layer.
   */
  readonly layer?: ((rows: Uint32Array, x?: NumericArray) => Uint32Array | undefined) | undefined;
  /**
   * For a stack of fields with `where`: the rows of a series it keeps,
   * which alone its offsets take; undefined while it leaves none out.
   */
  readonly kept?: ((series: Series) => Uint32Array | undefined) | undefined;
  /**
   * For marks drawing a shape per row without series (regions): each row's
   * look, an index into `paints` (colors read), for the table's version
   * and the channel scales' domains; undefined where no channel reads rows.
   */
  rowLooks?(): RowLooks | undefined;
  /**
   * The number fields whose display colors color the mark's paint (fills,
   * strokes), read without a scale: its legend shows a key of each.
   */
  readonly displayColors?: readonly string[] | undefined;
  /**
   * For lines, areas, regions, and custom marks reading scales of
   * categories in a list of channels (and only those): keys of their
   * values' colors (raw, for the chart's displays to write), which the
   * chart's legends list as the mark's own.
   */
  listKeys?(): readonly GlyphKey[];
  /**
   * For custom marks: a channel's output for a row of their table (a
   * color, a width, an opacity, a segment's cap) as an item of `series`, undefined where the
   * row has none or the channel is not given; in a frame between two
   * scenes, continuous channels read `frame`, the frame's values.
   */
  encoded?(
    channel: "color" | "strokeWidth" | "opacity",
    row: number,
    series?: CustomSeries,
    frame?: ReadonlyTable,
    resolved?: number,
  ): unknown;
  /** Numbers and color-ramp steps as drawn, copied only for custom value transitions. */
  copyEncoded?(): ReadonlyMap<string, Float64Array>;
}

/** Rows' looks (see `MarkFeatures.rowLooks`). */
export interface RowLooks {
  readonly paints: readonly RowPaint[];
  of(row: number): number;
}

/**
 * What the feature compiler gives a series: how its geometry is drawn
 * (its own paint from `style.by` and series-constant channels, its
 * markers), and how its observations are traced and read where
 * `continuity` or `where` decide which it connects.
 */
export interface SeriesFeatures {
  /** What to draw of `geometry`, the mark's for the series: restyled, and with markers. */
  geometry?(geometry: Geometry, series: Series, frame: Frame): Geometry[];
  /**
   * Traces positions [start, end) of an edge of the series into `path` as
   * `tracePath` does, a run of connected observations at a time, each
   * reduced by `reduce` into `path`, or through `sink` where it records
   * which position each point kept is (marks/features/provenance.ts), with
   * the crossings `where` meets between them.
   */
  trace?(
    series: Series,
    y: Series["y"],
    frame: TraceFrame,
    stage: string,
    path: Polyline,
    start: number,
    end: number,
    reduce: (start: number, end: number, sink?: PointSink) => void,
  ): void;
  /**
   * Traces positions [start, end) of a band's edges `top` and `bottom`
   * into `upper` and `lower`, a run at a time (`reduce` reducing an edge's
   * positions into a polyline, through its min/max index where given),
   * with `where`'s crossings at their ends; `indexes`, the edges' own,
   * where the mark keeps them.
   */
  band?(
    series: Series,
    top: Series["y"],
    bottom: Series["y"],
    frame: TraceFrame,
    upper: Polyline,
    lower: Polyline,
    start: number,
    end: number,
    reduce: (
      edge: Series["y"],
      start: number,
      end: number,
      out: PointSink,
      index?: RangeIndex,
    ) => void,
    indexes?: { top: RangeIndex; bottom: RangeIndex },
  ): void;
  /** The extent of the series' drawn observations within [x0, x1], as `yExtent` gives it. */
  extent?(
    series: Series,
    x0: number,
    x1: number,
    y: Series["y"],
    log: boolean,
    index: RangeIndex | undefined,
    curved: boolean,
    breaks: Breaks | undefined,
  ): [number, number] | undefined;
  /**
   * For a series running along y (x holds its values): the extent of
   * `values` it draws, of the rows `where` and `defined` keep and the
   * crossings `where` adds, placed between rows in the time x's `breaks`
   * leave.
   */
  across?(
    series: Series,
    values: Series["y"],
    log: boolean,
    breaks?: Breaks,
  ): [number, number] | undefined;
  /** Whether a row is drawn: false where `where` or `defined` leave it out. */
  drawn?(row: number): boolean;
  /**
   * Whether the series' path stops at table row `row` going `way`, as its
   * last trace in `frame`'s panel drew it: at an observation ending a run
   * of the path (past a `maxGap` or `breakBy` boundary, rows `defined`
   * leaves out, or a value its scales cannot place), not at one the path
   * goes on from to a crossing of `where`. Undefined where it keeps none.
   */
  pathEnds?(series: Series, frame: Frame): ((row: number, way: 1 | -1) => boolean) | undefined;
  /** The table row each of `markers` (the series' markers, as `geometry` made them last) stands at. */
  markerRows?(markers: Geometry): ArrayLike<number> | undefined;
  /**
   * For series labels follow, drawn with the other layers of their band or
   * stack curved together on `frame` (not through `band`), over positions
   * `range` ([start, end)).
   */
  curved?(series: Series, frame: TraceFrame, range: readonly [number, number]): void;
  /**
   * For series labels follow: takes the edges (a line's or an area's upper,
   * a band's lower) of the series' last trace, so a geometry drawn next
   * without one reads none; none where the series was not traced so (a
   * stack's layers drawn through its edges).
   */
  takeTrace?(): { readonly upper?: TracedEdge; readonly lower?: TracedEdge };
  /** The series' drawn observations, as a series of those rows: what text summaries read. */
  shown?(series: Series): Series;
  /**
   * For a band whose looks change along its series (style runs): the
   * positions of `series` its runs end at, which layers curved together
   * keep as points, and which positions they kept (`kept`).
   */
  runs?:
    | {
        ends(series: Series): ArrayLike<number>;
        kept(series: Series, positions: ArrayLike<number>): void;
      }
    | undefined;
  /**
   * For a series whose looks change along it (style runs): the color,
   * opacity, and stroke width each position of `series` (it, or its
   * trace) is drawn in, as its stretch of line or its area's outline and
   * dots draw it, which highlights' dots at its selected rows take.
   */
  lookAt?(series: Series): (position: number) => DotLook;
  /** The series' swatch as it draws, for legends that show marks' looks (`swatches: "mark"`). */
  swatch?: ((theme: Theme) => SeriesSwatch) | undefined;
  /**
   * For marks of rows (bars): the looks rows take, from channels and
   * `style.by` per row, and which each row takes (an index into `paints`).
   */
  rows?: { readonly paints: readonly RowPaint[]; of(row: number): number } | undefined;
  /** For points: what their channels give each row (`PointLooks`), which every series of the mark shares. */
  points?: PointLooks | undefined;
  /** For bars colored by fields other than the series': the legend's keys of their values' colors. */
  legends?(): LegendPart[];
}

/** How an observation of a line or area is drawn: its stroke's (or dot's) color, opacity, and width. */
export interface DotLook {
  readonly color: string;
  readonly opacity: number;
  readonly width: number;
}

/**
 * A point mark's channels the feature compiler reads (marks/features/points.ts),
 * as the mark found them in its options: each a channel's spec and the
 * option it came from (`color`, `encode.size`). Number fields whose values
 * points map themselves (a color ramp, sizes by area, opacities) and
 * constants are the mark's own.
 */
export interface PointChannels {
  readonly color?: PointChannel<string> | undefined;
  readonly size?: PointChannel<number> | undefined;
  readonly opacity?: PointChannel<number> | undefined;
  readonly symbol?: PointChannel<SymbolName> | undefined;
  /** What the mark draws itself: its radius (with a size field, the largest), shape, and outline width. */
  readonly radius: number;
  readonly shape: SymbolName;
  readonly outline: number;
}

export interface PointChannel<V> {
  readonly spec: ChannelsSpec<V>;
  readonly path: string;
}

/**
 * What a point mark's channels (`PointChannels`) give each row, for the
 * table's current version. Rows read small integers (a field's dictionary
 * code, a condition's truth) or, through identity scales of numbers, their
 * value: nothing is made per row.
 */
export interface PointLooks {
  /** Names what the rows are given: one whose values stayed looks the same under the same. */
  key: string;
  /** First field whose resolved channel output leaves a row undrawn; fallbacks that draw are eligible. */
  readonly missing?: ((row: number) => string | undefined) | undefined;
  /** A row's color, an index into `colors`; -1 where it has none, which leaves it undrawn. */
  readonly color?: ((row: number) => number) | undefined;
  /**
   * Rows without a color of their own take their series' (a list ending
   * in the series' color), which their legend entries show.
   */
  readonly bySeries?: boolean | undefined;
  /** The colors `color` indexes, as many as rows take: identity colors stay exact. */
  readonly colors: readonly string[];
  /** A row's area in square pixels; NaN where it has none. */
  readonly area?: ((row: number) => number) | undefined;
  /** A row's fill opacity, 0 to 1; NaN where it has none. */
  readonly opacity?: ((row: number) => number) | undefined;
  /** A row's shape, an index into SYMBOLS; -1 where it has none. */
  readonly shape?: ((row: number) => number) | undefined;
  /** A series' shape, where its series field gives shapes: its raw value's, whatever its name. */
  readonly seriesShape?: ((series: Series) => number) | undefined;
  /** The largest radius, of an area where rows have their own. */
  radius: number;
  /** How far points reach past their centers at most, outlines included. */
  readonly reach: number;
  /** Keys of the values field channels map through ordinal scales: colors, shapes, and sizes. */
  readonly keys: readonly GlyphKey[];
  /** What a row's channels read, for its text, numbers in `format`: ", kind Threshold". */
  text(row: number, format: (value: number) => string): string;
}

/** A row's look, over its mark's paint and its series' color. */
export interface RowPaint {
  readonly fill?: string | undefined;
  readonly stroke?: string | undefined;
  readonly strokeWidth?: number | undefined;
  readonly dash?: Dash | undefined;
  readonly opacity?: number | undefined;
  readonly fillOpacity?: number | undefined;
  readonly strokeOpacity?: number | undefined;
}

/**
 * Whether a mark's spec sets any of `options`, which need the feature
 * compiler, or a `color` other than a color that names no
 * field of `table` (which the mark draws itself) or the mark's `series`
 * field (whose series the chart colors by value) unless the browser reads
 * that name as a color too.
 */
export function asksFeatures(
  spec: object,
  options: readonly string[],
  table?: Table,
  series?: string,
): boolean {
  const { color, encode } = spec as { color?: string; encode?: Record<string, object> };
  return (
    options.some(
      (key) =>
        (spec as Record<string, unknown>)[key] !== undefined &&
        // Colors by a part of the series' pairs are the chart model's.
        !(
          key === "encode" &&
          Object.values(encode!).every((c) => c && typeof c === "object" && "seriesPart" in c)
        ),
    ) ||
    (color !== undefined &&
      (color !== series
        ? !!table?.has(color) || !readsColor(color)
        : // A series field named as a color is (the compiler refuses the name).
          cssColor(color)))
  );
}

/**
 * Whether marks draw `value` as a color themselves: what the page's browser
 * reads, or in static output, CSS syntax by its look. Other text the feature
 * compiler tells from mistakes.
 */
export function readsColor(value: string): boolean {
  return globalThis.CSS?.supports("color", value) ?? /^(#|rgb|hsl|var\()/.test(value);
}

/** Whether the page's browser reads `value` as a color ("tomato"); false in static output. */
export function cssColor(value: string): boolean {
  return !!globalThis.CSS?.supports("color", value);
}

/**
 * What of the feature code a configuration uses: the feature compiler and
 * the display code (2) where it gives field displays or names series by
 * parts; the compiler alone (1) for categorical scales, or marks whose
 * options need it (`Mark.featured`), that place rows by coordinates
 * (`Mark.bound`), or that read their dodged slots through it
 * (`Dodging.lazy`); neither (0). Without them, such a configuration draws
 * without its marks' features, so charts load them first and static
 * output brings them. Displays the chart's own code reads (`plain`, see
 * fields/plain.ts) need none.
 */
export function needsFeatures(config: ChartConfig, plain?: ChartFields): 0 | 1 | 2 {
  // Field displays name series and write their values, and parts and
  // pairs' names of their own name series: with the display code.
  if (
    (config.fields && !plain) ||
    config.marks.some(
      (mark) =>
        Array.isArray((mark.spec as { label?: unknown }).label) ||
        (mark.spec as { pairNames?: unknown }).pairNames !== undefined,
    )
  )
    return 2;
  return +(
    // Scales of other names, and a position's with a range, which it refuses.
    Object.entries(config.scales ?? {}).some(
      ([name, scale]) => !/^(x|y|yRight)$/.test(name) || (!!scale && "range" in scale),
    ) ||
    config.marks.some(
      (mark) => (mark as Mark).featured || (mark as Mark).bound || (mark as Mark).dodging?.lazy,
    )
  ) as 0 | 1;
}
