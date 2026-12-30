import { type FieldKind, type NumericArray, UNTYPED } from "../data/column.ts";
import { absent } from "../data/origin.ts";
import type { RowView } from "../data/row-view.ts";
import type {
  AnyReadonlyTable,
  ReadonlyTable,
  ReadonlyTableOf,
  Schema,
  Table,
} from "../data/table.ts";
import type { ShownField } from "../fields/chart.ts";
import type { Formatter } from "../format/format.ts";
import { formatNumber, timeTickLabels } from "../format/format.ts";
import type { TimeZone } from "../format/zone.ts";
import type { PlacePanel } from "../layout/placer.ts";
import type { MeasureText } from "../layout/text.ts";
import type { Breaks } from "../lod/m4.ts";
import type { Polyline } from "../lod/polyline.ts";
import type { clearDomain } from "../model/clearance.ts";
import type { CompiledFeatures } from "../model/features.ts";
import { keyPrefix } from "../model/identity.ts";
import type { DrawnScene, InspectedMark, MarkSeries } from "../model/inspect.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendPart } from "../model/legend.ts";
import type { Membership } from "../model/memberships.ts";
import type { Nearest } from "../model/nearest.ts";
import type { SeriesFacts, Tally } from "../model/omissions.ts";
import type { PositionScale } from "../scale/scale.ts";
import { TIME_UNIT_MS, type TimeUnit } from "../scale/time.ts";
import type { Geometry, Rect } from "../scene/scene.ts";
import type { NameSpec, Overlap } from "../spec/encoding.ts";
import { ChartError } from "../spec/errors.ts";
import type { AnyTooltipSpec, Clip, ColorType, Frozen, Weekday } from "../spec/spec.ts";
import type { ItemReference, ReferenceOf, SeriesPair } from "../spec/state.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { AtThresholds } from "./annotation.ts";
import type { DrawnMark, DrawnPart, PartBuilders, PickQuery, PickResult } from "./drawn.ts";
import type { ContentWriter } from "./features/content.ts";
import type { DrawnItems } from "./layout-mark.ts";
import type { RowBindings } from "./row-bindings.ts";
import { type MarkRows, rowAt, rowCount } from "./rows.ts";
import { isSortedSubset, rowsByCode, type Series, type SeriesStream } from "./series.ts";
import type { SplitRows } from "./split.ts";
import type { SummaryBudget } from "./summary-budget.ts";
import type { inNoPanel } from "./summary-losses.ts";
import type { ItemReader } from "./tooltip-fields.ts";

/**
 * How opaque rows a chart's selection leaves out are drawn when it
 * highlights the rows it holds, as a fraction of their own opacity.
 */
export const DIM = 0.25;

/**
 * Whether a mark with a selection highlighted draws every series' selected
 * rows over every series' others, as marks of a glyph per row and lines
 * do; areas draw each series' over its own (model/highlight.ts).
 */
export function litOverSeries(mark: Mark): boolean {
  return mark.spec.type !== "area";
}

/**
 * Identifies a mark within a chart: its explicit `id`, or its index. Series
 * keys combine it with the series' source as JSON, so no pair of mark and
 * series names can produce the same key.
 */
export type MarkKey = string | number;

/**
 * A series' key: its mark's, and its source, a value field or a series
 * field's value, or a pair of the two (`{ field, value }`, always in that
 * order, so a reference written either way names one key).
 */
export function seriesKey(mark: MarkKey, source: string | null | SeriesPair): string {
  return JSON.stringify([
    mark,
    source === null || typeof source === "string"
      ? source
      : { field: source.field, value: source.value },
  ]);
}

/** Whether `source` (a reference's `series`) names a pair: `{ field, value }`. */
export function isPair(source: unknown): source is SeriesPair {
  if (typeof source !== "object" || source === null || Array.isArray(source)) return false;
  const { field, value } = source as { field?: unknown; value?: unknown };
  return typeof field === "string" && (typeof value === "string" || value === null);
}

/**
 * The field whose missing category `part` (a part of an item's name) is,
 * written `{ missing: field }` and nothing else (`MissingCategory`);
 * undefined for any other part.
 */
export function missingField(part: unknown): string | undefined {
  if (typeof part !== "object" || part === null || Array.isArray(part)) return undefined;
  const keys = Object.keys(part);
  const { missing } = part as { missing?: unknown };
  return keys.length === 1 && keys[0] === "missing" && typeof missing === "string"
    ? missing
    : undefined;
}

/**
 * The identity of the mark a series or item key belongs to: keys are JSON
 * arrays that start with it, or objects (groups of networks, maps, and 3D
 * points) that hold it as `mark`. Undefined for any other string.
 */
export function keyOwner(key: string): MarkKey | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key);
  } catch {
    return undefined;
  }
  const owner = Array.isArray(parsed) ? parsed[0] : (parsed as { mark?: unknown } | null)?.mark;
  return typeof owner === "string" || typeof owner === "number" ? owner : undefined;
}

/**
 * What a series' key (`kind` "series") or an item's names as references
 * name it (spec/state.ts): `{ mark, series }` of a key `[mark, source]`
 * (a pair's source `{ field, value }`), `{ mark, item }` of a key
 * `[mark, ...parts]` (a tree's "All" has none); undefined for a key of no
 * mark of `marks` with an `id` (keys name marks without one by index), and
 * for any other string (groups' JSON objects).
 */
export function referenceOf<K extends keyof ReferenceOf>(
  kind: K,
  key: string,
  marks: readonly { readonly spec: { readonly id?: string | undefined } }[],
): ReferenceOf[K] | undefined {
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parts) || typeof parts[0] !== "string") return undefined;
  if (!marks.some(({ spec }) => spec.id === parts[0])) return undefined;
  const [mark, ...named] = parts as [string, ...ItemReference["item"]];
  if (kind === "item")
    return named.every((part) => !isPair(part))
      ? ({ mark, item: named } as ItemReference as ReferenceOf[K])
      : undefined;
  const [source] = named as unknown[];
  return named.length === 1 && (typeof source === "string" || source === null || isPair(source))
    ? ({
        mark,
        series: isPair(source) ? { field: source.field, value: source.value } : source,
      } as ReferenceOf[K])
    : undefined;
}

/**
 * Whether an existing series, item, or identity key still belongs to the
 * chart: a key of a mark it still has (`owners`), or an identity key whose
 * scope one of its marks still draws (`scopes`, their prefixes, see
 * model/identity.ts).
 */
export function keepsKey(
  key: string,
  owners: ReadonlySet<MarkKey>,
  scopes: ReadonlySet<string>,
): boolean {
  const prefix = keyPrefix(key);
  if (prefix !== undefined) return scopes.has(prefix);
  const owner = keyOwner(key);
  return owner !== undefined && owners.has(owner);
}

/**
 * Color for a series key. A chart assigns each series' identity (see
 * model/identity.ts) a palette slot the first time it appears and keeps it,
 * so colors follow what series stand for, not their order. Marks pass the
 * series' `label` too (null for the series of a missing category, which
 * stands for the missing value); the feature compiler, the identity key a
 * series stands for where it names one (`entry`). An explicit `color` still
 * registers the series but takes no palette slot.
 */
export type Palette = (
  seriesKey: string,
  label?: string | null,
  color?: string,
  entry?: string,
) => string;

/** The band axes' bands, in index order. */
export interface Bands {
  x?: BandList | undefined;
  y?: BandList | undefined;
}

/** Settings marks need to label categories made from numbers and times. */
export interface BandContext {
  zone: TimeZone;
  /** The day weeks start on (the chart's `weekStart`). */
  weekStart: Weekday;
  locale: string | undefined;
  theme: Theme;
  /** Reads the colors marks' options give, as renderers read them (see `PaintReader`). */
  paint: PaintReader;
  /** The marks' compiled features, when the chart draws any (see model/features.ts). */
  features?: CompiledFeatures | undefined;
  /**
   * The category axes whose scale, as the mark draws on it, lists null
   * (its `domain`): the missing category's band is reserved there, and
   * holds the mark's rows missing the category whatever its field displays
   * say (see `bandIndices`).
   */
  reserves?: { readonly x: boolean; readonly y: boolean } | undefined;
  /**
   * The chart's breaks of a time x axis, in its zone: rows a mark places
   * in cells along x leave out what they hide before any panel draws them.
   */
  breaks?: Breaks | undefined;
  /**
   * Whether an axis is logarithmic in subplot `panel` (the chart, without
   * subplots; with "*", in every one: see `Mark.readsLog`), for marks that
   * bin, trace, or place cells of their rows along it before scales are
   * made. It is the x or the left y axis: such marks measure along no other.
   */
  log?: ((axis: "x" | "y", panel: string | undefined) => boolean) | undefined;
}

type Typed = { readonly type?: string | undefined };

/** The settings that give the types of a chart's scales, or of a panel's own. */
export interface TimedAxes {
  readonly x?: Typed | undefined;
  readonly y?: Typed | undefined;
  readonly yRight?: Typed | undefined;
  /** By name in a panel, listed in the chart. */
  readonly yAxes?:
    | readonly (Typed & { readonly name: string })[]
    | { readonly [name: string]: Typed }
    | undefined;
  readonly scales?: { readonly [name: string]: Typed | undefined } | undefined;
}

/** What says which scales of a chart are of times: its marks, and the scales' own types. */
export interface TimedChart extends TimedAxes {
  readonly marks: readonly ChartMark[];
  readonly panels?: { readonly list: readonly (TimedAxes & { readonly id: string })[] } | undefined;
}

/** The chart's time zone and first day of the week, which calendar boundaries depend on. */
export type TimeSettings = Pick<BandContext, "zone" | "weekStart">;

/**
 * What a chart highlighting a selection lends a mark drawing it (see
 * `Mark.selectedGeometry`): which rows are selected, and the mark's own
 * geometry of parts of its series, drawn dimmed or as they are under keys
 * of their own, hidden as their series are and in their series' slots.
 */
export interface SelectionDrawing {
  /** Which of the mark's table's rows the selection holds, 1 each, by position. */
  readonly selected: Uint8Array;
  /** The mark's geometry of `parts` (each standing for the drawn series of its key) dimmed. */
  dimmed(parts: readonly Series[]): Geometry[];
  /** The mark's geometry of `parts`, as drawn, for over the dimmed. */
  lit(parts: readonly Series[]): Geometry[];
  /** A geometry dimmed, for geometry the mark makes itself: one or two (an area's fill and outline). */
  dim(geometry: Geometry): Geometry[];
  /** A geometry the mark makes itself of what is selected (cells' squares or image), in the mark's `selected` look. */
  shown(geometry: Geometry): Geometry;
  /**
   * For marks of cells (heatmaps, 2D histograms): a square in each of
   * `cells` covering its share of the cell, in its color, keyed from `key`;
   * undefined when the cells are too small or too many hold selected rows
   * for squares, for the mark to draw an image of those cells instead.
   */
  squares(cells: CellShares, key: string): Geometry[] | undefined;
  /**
   * The store channel's membership `selected` is the bytes of, when the
   * selection is a store's: marks of cells count its rows in them by what
   * changed in it (cell-counts.ts) rather than in a pass over every row.
   */
  membership?: Membership | undefined;
}

/** A mark's cells as a selection's rows are counted in them (cell-counts.ts). */
export interface CellRows {
  /** Stands for the cells and the rows in each: counts are kept while it is the same object. */
  readonly key: object;
  readonly count: number;
  /** The cell the table's row at `position` is counted in, or -1. */
  cellOf(position: number): number;
  /** Visits each row counted in a cell, with the cell. */
  forEach(visit: (cell: number, position: number) => void): void;
}

/** A mark's cells as `SelectionDrawing.squares` draws a selection's share of each. */
export interface CellShares {
  /** How many cells there are, and how many of them hold selected rows. */
  count: number;
  held: number;
  /** The fewest pixels any cell spans across and down. */
  size: readonly [number, number];
  /** A cell's corners in pixels: x0, y0, x1, y1. */
  box(cell: number): readonly [number, number, number, number];
  /** The share of a cell its selected rows are, from 0 to 1. */
  share(cell: number): number;
  color(cell: number): string;
}

/**
 * The marks sharing a panel's bands, as one scene draws them (one per
 * subplot, and one for a chart's facet panels, which keep their series'
 * slots in every panel): slots are planned once per such object.
 */
export interface GroupSeries {
  /** The chart's series before panel splits, by mark. */
  readonly series: readonly MarkSeries[];
  /** The panel's visibility. */
  readonly hidden: ReadonlySet<string>;
  /** The chart's visibility, which marks of every panel (`panel: "*"`) follow. */
  readonly shared: ReadonlySet<string>;
  /** The subplot whose marks these are; undefined for every mark (a chart without subplots). */
  readonly panel?: string | undefined;
  /** The scope of an identity key (model/identity.ts `keyPrefix`): a partition's field. */
  readonly scopeOf: (key: string) => string | undefined;
}

/**
 * How a mark stands in the bands of a category axis beside other marks
 * (marks/band-slots.ts): undefined for a mark taking no slot.
 */
export interface Dodging {
  /** The axis of the bands. */
  readonly along: "x" | "y";
  /**
   * Owners (bars, box plots) take a slot of their own; companions (dodged
   * points, lines, areas, error bars, segments) stand on the one owner splitting rows
   * by their series field, else in a slot of their own.
   */
  readonly owner: boolean;
  /** The slot it shares with the marks naming the same group (`dodge: { group }`). */
  readonly group: string | undefined;
  /** Its series stand side by side in its slot; otherwise each spans it (stacks, split violins). */
  readonly apart: boolean;
  /** Its slots are read through the feature compiler, which charts then load (lines, areas, points, segments). */
  readonly lazy?: boolean;
}

/** Everything a mark needs to produce geometry for one frame. */
export interface Frame {
  x: PositionScale;
  y: PositionScale;
  plot: Rect;
  pixelRatio: number;
  /** Pixels per CSS pixel of images (heatmap rasters): the pixel ratio, or more for static output. */
  rasterRatio: number;
  theme: Theme;
  /** Reads the colors the mark's options give, as renderers read them (see `PaintReader`). */
  paint: PaintReader;
  /** `style` (a label's) with its colors and font read as `paint` reads colors, `path` naming it. */
  read: <T extends object>(style: T, path: string) => T;
  /** What the plot draws on, for halos: its fill, or the chart's background when absent. */
  surface?: string | undefined;
  /** Locale for numbers the mark formats as text; undefined uses the runtime's. */
  locale: string | undefined;
  hidden: ReadonlySet<string>;
  /** What the panel's marks share their bands and partitions' rosters among (marks/band-slots.ts). */
  groupSeries?: GroupSeries | undefined;
  /** The chart drawing this frame, for caches that count each chart's redraws. */
  owner: object;
  /** The panel's key, which labels following series name (marks/attachments.ts). */
  panel?: string | undefined;
  /** The owner's count of scenes drawn; the panels of one scene share it. */
  scene: number;
  /** Large point series may be left to a GPU painter as clouds. */
  clouds: boolean;
  /** Text widths for the chart's fonts, as its axes measure them. */
  measure: MeasureText;
  /**
   * The overlap groups whose labels the panel's placer places
   * (layout/placer.ts): those in which a label of the panel's marks hides
   * or moves, undefined standing for the labels naming none; undefined
   * where every label shows, each mark drawing its own as it draws itself.
   */
  placedGroups?: ReadonlySet<string | undefined> | undefined;
  /** The marks' compiled features, when the chart draws any (see model/features.ts). */
  features?: CompiledFeatures | undefined;
  /**
   * The category axes whose scale, as the mark draws on it, lists null
   * (its `domain`): the missing category's band is reserved there, and
   * holds the mark's rows missing the category whatever its field displays
   * say (see `bandIndices`).
   */
  reserves?: { readonly x: boolean; readonly y: boolean } | undefined;
  /** The chart's box, for places in its frame. */
  chart?: Rect | undefined;
  /**
   * What geometry cut to the plot is cut to, once its panel is drawn and
   * where it reaches past the plot (`Panel.clip`): where strokes on fitted
   * ends show, and so are picked. The panel layout excludes inset boxes.
   */
  cut?: Rect | undefined;
  /** The chart's position scales of its own along x or y over this plot, where it has any. */
  scaleOf?: ((name: string, axis: "x" | "y") => PositionScale) | undefined;
  /**
   * In a panel a layout mark draws, what it drew there, by its `id`, for
   * marks placed by its items (model/decorations.ts); undefined for an id
   * of no layout mark drawn in the panel, and in panels with axes.
   */
  items?: ((mark: string) => DrawnItems | undefined) | undefined;
  /**
   * What marks are cut to where their own `clip` says nothing: false for
   * decorations, which are cut to nothing (model/decorations.ts); the
   * marks' own defaults when absent.
   */
  clip?: Clip | undefined;
  /**
   * Where marks' labels outside the plot go, before their offsets: the x
   * where those on the left end and those on the right start, a gap past
   * what stands beside the plot (its y labels, the guides' axes, its y
   * title as drawn, a grid's row header, a legend beside it at the
   * layout's side). The chart keeps room for them (`Mark.room`) in tracks
   * beside its first and last columns, else between columns.
   */
  outside?: readonly [left: number, right: number] | undefined;
  /**
   * The chart animates changed values: bars say what names each and where
   * it ends (BarItems), points the row or key each shows (PointItems),
   * labels what names each and the number it writes (LabelItems), and
   * sunbursts their sectors (SunburstSectors).
   */
  keyed?: boolean;
  /**
   * In a frame between two scenes of a value transition, what a custom mark
   * draws there (scene.ts `CustomRedraw`): its table's values in the frame,
   * none for a mark without a table. Such frames record no shapes for input,
   * which reads the scene the transition goes to.
   */
  between?:
    | {
        values: ReadonlyTable | undefined;
        encoded?: ReadonlyMap<string, ArrayLike<number>> | undefined;
      }
    | undefined;
  /**
   * With a selection highlighted, which of `table`'s rows it holds, 1 each:
   * drawn over the others (model/highlight.ts), so that of points equally
   * near, picking takes those. Of items and series, those of `mark` where
   * it is given (a custom mark's own), in `series`, else of the table's marks.
   */
  highlighted?:
    | ((table: Table, mark?: Mark, series?: Series) => Uint8Array | undefined)
    | undefined;
  /**
   * A polyline buffer reused across frames, one per series key and stage
   * (for example "line", "upper", "upper-step").
   */
  polyline(seriesKey: string, stage: string): Polyline;
  /** A Float32Array of at least `length` items, reused across frames. */
  floats(seriesKey: string, stage: string, length: number): Float32Array;
  /** A Float64Array of at least `length` items, reused across frames. */
  doubles(seriesKey: string, stage: string, length: number): Float64Array;
  /** A byte array of at least `length` items, reused across frames. */
  bytes(seriesKey: string, stage: string, length: number): Uint8ClampedArray<ArrayBuffer>;
}

/**
 * A buffer of at least `length` table rows for series `seriesKey`'s
 * `stage`, reused across frames: its pooled floats, read as 32-bit
 * integers.
 */
export function rowBuffer(
  frame: Frame,
  seriesKey: string,
  stage: string,
  length: number,
): Uint32Array {
  const floats = frame.floats(seriesKey, stage, length);
  return new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
}

/** What a series' sentence says of its points: how many, over which values, and the last one. */
export type SummaryFacts = Pick<SeriesFacts, "count" | "min" | "max" | "last">;

/** What a mark's summary sentence is written with. */
export interface SummaryContext {
  /** Writes the sentence most series take, in the chart's words; that of a series without data for no facts. */
  sentence(facts: SummaryFacts | undefined, write: Formatter): string;
  format: AxisFormat;
  locale: string | undefined;
  /**
   * The scales the first panel drawing the mark places it with: which
   * values a log axis cannot place, and times breaks leave out, are not
   * represented, as what the mark leaves out counts them.
   */
  x: PositionScale | undefined;
  y: PositionScale | undefined;
  /**
   * The chart's bands, which band indices in series name: summaries read
   * series' parts across panels, whose own categories place them apart,
   * and the texts the axes write them in.
   */
  bands: ChartBands;
  /**
   * What the series' parts represent, as the chart read them for what
   * they leave out (`ChartModel.factsOf`): by `Mark.readRows` for marks
   * reading their rows themselves.
   */
  facts?: SeriesFacts | undefined;
}

/** How the chart formats single x and y values, as in tooltips. */
export interface AxisFormat {
  x: (value: number) => string;
  y: (value: number) => string;
  /** Other numbers, such as values of fields a mark encodes as size or color. */
  value: (value: number) => string;
  /** How the mark's labels of parts (`content`) are written (`MarkFeatures.content`). */
  content?: ContentWriter | undefined;
  /** The chart's bands, whose texts write the categories placed along each axis. */
  bands?: ChartBands | undefined;
}

/**
 * Rows of a mark's table, in parts that are never copied together: what a
 * panel, or a group of panels, draws of a mark that reads its table's rows
 * without series (annotations split by facets). Undefined means every row.
 */
export type RowParts = readonly Uint32Array[];

/** A point found by a mark's own lookup: series, position in it, pixel distance. */
export interface Hit {
  series: Series;
  position: number;
  distance: number;
  /**
   * Where the pointer found it, for points that are lines or regions (a
   * contour's): its inspection is there, rather than at the point's anchor.
   */
  at?: readonly [number, number] | undefined;
}

/** A continuous color scale a mark uses, for the chart's color legend. */
export interface ColorRamp {
  stops: readonly string[];
  domain: readonly [number, number];
  title: string;
  /** The value at the ramp's middle, for diverging ramps. */
  midpoint?: number | undefined;
  /** How it places values; "linear" when undefined. */
  type?: ColorType | undefined;
  /** The display of the field it colors by, which writes its values, where the chart's `fields` give one. */
  field?: ShownField | undefined;
}

/**
 * A legend of the point sizes, shapes, or category colors a mark encodes by
 * field: each glyph is SVG path data centered on (0, 0), reaching `r` pixels
 * from its center, in `color` or else the theme's muted color.
 */
export interface GlyphKey {
  title: string;
  /** What the glyphs vary in, for the chart's text alternative. */
  channel: "size" | "shape" | "color";
  /** The scale of categories mapping the values, which legends include by name. */
  scale?: string | undefined;
  /**
   * For shapes, `shape` is the symbol's name; `missing` marks the entry of
   * a field's missing category (its value null, its label the missing text).
   */
  entries: {
    label: string;
    glyph: string;
    r: number;
    shape?: string;
    color?: string;
    missing?: boolean;
  }[];
}

/**
 * What charts read from any mark's spec: its type and identity. Built-in
 * marks have portable specs (`MarkSpec`); custom marks only this.
 */
export interface MarkIdentity {
  readonly type: string;
  readonly id?: string | undefined;
  /** The y axis the mark's values are on; "left" when absent. */
  readonly axis?: string | undefined;
  /** "repeat" draws all of the mark's rows in every panel of a faceted chart. */
  readonly facet?: "repeat" | undefined;
  /** In a chart with panels, the panel the mark draws in, or "*" for every one. */
  readonly panel?: string | undefined;
  /** What the mark's drawing is cut to; data to the plot, labels and text not at all, when absent. */
  readonly clip?: Clip | undefined;
  /** `false` leaves the mark out of the chart's legends; `true` lists an annotation. */
  readonly legend?: boolean | undefined;
  /** What tooltips show of the rows of marks whose points are rows, besides their values. */
  readonly tooltip?: Frozen<AnyTooltipSpec> | undefined;
  /** What tooltips show of the nodes of marks of nodes and links, whose `tooltip` is the links'. */
  readonly nodeTooltip?: Frozen<AnyTooltipSpec> | undefined;
  /** Where the mark is drawn among the others of its panel (see `MarkBase.zIndex`). */
  readonly zIndex?: number | undefined;
  /** `false`: the pointer passes through the mark (see `MarkBase.pick`). */
  readonly pick?: boolean | undefined;
  /** `false`: tooltips, hover, and the keyboard leave the mark out (see `MarkBase.inspect`). */
  readonly inspect?: boolean | undefined;
  /** What the chart's description says of the mark in place of its own sentences; `false`, nothing. */
  readonly description?: string | false | undefined;
}

/** A scale of a mark that guides may name (see `Mark.legendScales`). */
export type LegendScale = "series" | "ramp" | "key" | "size" | "symbol";

/** What a mark's series stand for (see `Mark.identity`). */
export interface MarkSources {
  readonly field?: string | undefined;
  readonly values: readonly string[];
  /**
   * For several value fields split by `field`, a series per pair of the two
   * (`Series.pair`): what their colors and legend entries follow (`color`),
   * and their slots in a band (`slot`).
   */
  readonly pairs?: { readonly color: PairPart; readonly slot: PairPart } | undefined;
}

/** What a pair's identity is of: the pair, its value field, or its series field's value. */
export type PairPart = "pair" | "field" | "series";

/**
 * How a mark's pairs of several value fields (along `axis`) and a series
 * field's values are told apart (see `MarkSources.pairs`), undefined for a
 * mark without them. Their colors follow each pair; the part
 * `encode.color: { seriesPart }` names; or the series value where the
 * color names the series field (which a series may be inferred from),
 * unless the series are named through a scale (`{ series: true }`, as the
 * color or the mark's own paint, as marks/features/identity.ts reads it),
 * which reads each pair whole.
 */
export function pairsOf(
  spec: {
    readonly color?: string | object | undefined;
    readonly fill?: string | undefined;
    readonly stroke?: string | undefined;
    readonly encode?:
      | { readonly color?: unknown; readonly fill?: unknown; readonly stroke?: unknown }
      | undefined;
  },
  mark: string,
  axis: string,
  series: string | undefined,
  values: readonly string[],
  slot: PairPart = "pair",
): MarkSources["pairs"] {
  const given = (spec.encode?.color ?? spec.color) as
    | string
    | { field?: string; seriesPart?: PairPart }
    | undefined;
  const part = typeof given === "object" ? given.seriesPart : undefined;
  if (series === undefined || values.length < 2) {
    if (part === undefined) return undefined;
    throw new ChartError({
      code: "invalid-option",
      path: "encode.color.seriesPart",
      message: `${mark} encode.color.seriesPart: colors the series of several ${axis} fields split by a series field by a part of them; give both, or another color`,
    });
  }
  // A list's channel coloring the series is the one ending it.
  const last = (channel: unknown) =>
    (Array.isArray(channel) ? channel[channel.length - 1] : channel) as
      | { series?: unknown }
      | undefined;
  const paint = mark === "line" ? "stroke" : "fill";
  const named =
    last(spec.encode?.color)?.series === true ||
    (spec[paint] === undefined && last(spec.encode?.[paint])?.series === true);
  // A series channel painting the pairs keeps each pair whole, whatever the color says.
  const color = named
    ? "pair"
    : (part ?? ((typeof given === "object" ? given.field : given) === series ? "series" : "pair"));
  return { color, slot };
}

/** The pair a series key names (see `seriesKey`); undefined for keys of other series. */
export function pairOf(key: string): SeriesPair | undefined {
  const source = (JSON.parse(key) as unknown[])[1];
  return isPair(source) ? source : undefined;
}

/**
 * Brands the marks herceg's mark functions make. It exists only in types,
 * so an object written by hand is not a `ChartMark`.
 */
export declare const MARK: unique symbol;

/**
 * A mark as charts take it, made by a mark function (`line`, `bar`,
 * `custom`, and the others). Its `spec` says what it draws: for built-in
 * marks the portable spec, for custom marks their identity. How marks draw
 * is the engine's own; `custom` draws shapes of your own.
 */
export interface ChartMark<P extends MarkIdentity = MarkIdentity> {
  readonly spec: P;
  /**
   * The table the mark reads, as given (a row view's, its source), live:
   * read it, never write it through the mark. Undefined for marks of
   * constants alone. Mark functions given a table type it by its fields
   * (`TableMark`).
   */
  readonly table: AnyReadonlyTable | undefined;
  /**
   * The row view the mark was given, when it shows some of its table's
   * rows in an order of its own: `view.read().indices` are their positions
   * in `table`, in that order (undefined: every row, in table order).
   */
  readonly view?: Pick<RowView, "read"> | undefined;
  readonly [MARK]: true;
}

/**
 * A mark of a table's rows, as mark functions given a table return it:
 * its `table` typed by the table's fields, so that reads of it check their
 * field names (any table's, for a schema not known). It goes wherever a
 * `ChartMark` does.
 */
export type TableMark<P extends MarkIdentity = MarkIdentity, S extends Schema = Schema> = Omit<
  ChartMark<P>,
  "table"
> & { readonly table: ReadonlyTableOf<S> };

/**
 * A mark along axes, as the chart model draws it: one visual layer. It
 * pairs a portable spec with the table it reads (if any) and holds caches
 * that depend only on the data, so the same mark can be shown by several
 * charts. Internal: applications make marks with the mark functions.
 */
export interface Mark<S extends MarkIdentity = MarkIdentity> extends ChartMark<S> {
  readonly table: Table | undefined;
  /** The view of `table` whose rows the mark shows, when it shows only some, in its order. */
  readonly view?: RowView | undefined;
  /**
   * Takes over what `last`, a mark of its class whose place it takes in a
   * chart, worked out of its data: the two read the same rows, and their
   * `dataOptions` are equal (marks/replace.ts). For marks whose data takes
   * long to work out; others start afresh.
   */
  inherit?(last: Mark): void;
  /** For marks that `inherit`: the options one's data is read by. */
  readonly dataOptions?: (mark: ChartMark) => object;
  /**
   * For custom marks: how many times what their `draw` paints has changed
   * (`redraw()`). Records drawn at another count are not read.
   */
  readonly drawingRevision?: number;
  /**
   * For custom marks: calls `listener` after each `redraw()`, as a table
   * calls its listeners after a change. Returns what stops it.
   */
  subscribe?(listener: () => void): () => void;
  /**
   * For marks drawing series of a table: the rows they read now, through
   * which every read of the table goes (marks/rows.ts).
   */
  rows?(): MarkRows;
  /**
   * For annotations: the mark with its constants written as ISO 8601 text
   * (`{ data: "2026-01-31" }`) read as times on `zone`'s clock, along the
   * axes of times of a chart of `chart`; undefined where it has none.
   */
  onClock?(zone: TimeZone, chart: TimedChart): Mark | undefined;
  /**
   * Kind of the field on a position channel. "category" puts the axis on a
   * band scale; "time" makes it a time axis.
   */
  channelKind(axis: "x" | "y"): FieldKind | undefined;
  /**
   * Bands this mark places on a band axis, in order. Its series hold chart
   * band indices, which it reads through their places (`placeAt`) where a
   * panel holds only some of the bands.
   */
  bands?(axis: "x" | "y", context: BandContext): BandList | undefined;
  /**
   * Marks that place whole-table bands without series: retain each panel's
   * resolved lists for geometry. These marks contribute their declared bands
   * to panel categories even without series rows.
   */
  resolveBands?(bands: Bands): void;
  /** Gap between bands, as a fraction of each band's step. */
  readonly bandPadding?: number;
  /**
   * The mark's options need the feature compiler (see model/features.ts):
   * channels, styles by value, markers, continuity.
   */
  readonly featured?: boolean;
  /** How the mark shares the bands of its category axis with other marks, where it takes a slot. */
  readonly dodging?: Dodging | undefined;
  /**
   * For marks the custom mark's core draws (custom marks, segments): how
   * their rows make series, which says how they are read and selected:
   * points along x, a series per y field ("wide"), rows as items spanning
   * their fields ("ranges"), or no series ("none"). They draw, pick, and
   * dim their own items.
   */
  readonly shapeLayout?: "points" | "wide" | "ranges" | "none";
  /**
   * For rules and regions at a field's thresholds: where, as given (the
   * field, and the table whose field it is), which the feature compiler
   * resolves to the steps the chart's displays give it (`MarkFeatures.steps`).
   */
  readonly thresholds?: AtThresholds | undefined;
  /**
   * What the mark's series stand for, for their colors and legend entries
   * (see model/identity.ts): the values of the category field splitting
   * its rows into series (`field`), or without one, the value fields its
   * series read (`values`), by the series' names. Undefined for marks
   * whose series stand for neither (contours, heatmaps, annotations).
   */
  readonly identity?: MarkSources | undefined;
  /**
   * The scales of the mark a legend or colorbar may name (`{ mark, channel
   * }`), by its options, whatever its rows hold now: its series' colors, a
   * color ramp (which colorbars show) or key of colors, and keys of sizes
   * and symbols. By default, its series' colors where it has an identity.
   */
  readonly legendScales?: readonly LegendScale[];
  /**
   * Pixels the mark's glyphs reach past their data position along each
   * axis, such as a point's radius and outline. Automatic padding leaves
   * this much room at the plot edges.
   */
  readonly inset?: { readonly x: number; readonly y: number } | undefined;
  /**
   * Automatic padding's solver (model/clearance.ts), carried by marks that
   * ask for room (`inset`, `headroom`), so charts of others do not load it.
   */
  readonly clearDomain?: typeof clearDomain;
  /**
   * Automatic y domains end at the mark's data rather than at round values
   * unless the axis says `nice` (heatmap cells, which would otherwise leave
   * empty rows at the ends).
   */
  readonly tight?: boolean;
  /**
   * The axis whose automatic domain runs from high to low, so the mark's
   * values grow away from the edge it starts at (a dendrogram's heights,
   * from leaves at the top or right). A domain the axis sets runs as given.
   */
  readonly descends?: "x" | "y" | undefined;
  /**
   * The axis along which the mark places numbers of its own where no other
   * mark places categories (dendrograms' heights), so `channelKind` names
   * no kind there: a panel of it alone still shows them on a number axis.
   */
  readonly measures?: "x" | "y" | undefined;
  /**
   * How tooltips find this mark's data. "x", "y", and "point" choose the
   * chart's default mode (along x, along y, or nearest point) when the chart
   * does not set one; "cell" marks always report the cell under the pointer,
   * in every mode.
   */
  readonly tooltip: "x" | "y" | "point" | "cell";
  /** For the mark of an array of no rows, whose fields nothing tells (marks/blank.ts). */
  readonly blank?: true;
  /** Default inspection writing for computed units; descriptions still read raw values. */
  formatInspection?(scene: DrawnScene, entry: InspectedMark): void;
  /**
   * For rules with `drag`: the value a drag holds the rule at while it
   * moves, by the chart dragging it (its model, `Frame.owner`), set by the
   * interaction controller and drawn in that chart in place of the rule's
   * own until dropped. A mark several charts draw moves in one alone.
   */
  readonly moved?: WeakMap<object, number> | undefined;
  /**
   * For marks of rows placing them otherwise than plainly on their axes (in
   * a frame, on a scale of the chart's own, or moved by pixels): how, by
   * direction (marks/row-bindings.ts). The chart draws and inspects such a
   * mark with those scales in its frame.
   */
  readonly bound?: RowBindings | undefined;
  /** For annotations: whether a place is on a scale of the chart's own. */
  readonly scaled?: boolean;
  /**
   * For marks placed only by layout items or in pixels, on no scale (text,
   * rules, regions, custom marks without x and y fields): the ids of the
   * layout marks whose items they follow, which may be none. Such marks
   * decorate a layout mark's chart (model/decorations.ts).
   */
  readonly follows?: readonly string[] | undefined;
  /**
   * How far what it last drew reaches past the places of its rows where its
   * geometry does not say (a segment's widths and caps), in pixels: the
   * room its panel's plot keeps for it at fitted ends.
   */
  readonly inkReach?: (() => number) | undefined;
  /**
   * For marks placing values on a scale of the chart's own by their places
   * (annotations): the extent of those along `axis` on scale `name`, of
   * `rows` (every row without them); with `log`, of positive values only;
   * in a chart of compiled `features` (as extents are).
   */
  scaleExtent?(
    name: string,
    axis: "x" | "y",
    log: boolean,
    rows?: RowParts,
    features?: CompiledFeatures,
  ): readonly [number, number] | undefined;
  /**
   * The series' points summarize rows of the table (histogram bins, box
   * plot groups) rather than being its rows, so inspections name no row:
   * counting them ("counts"), or as values of its value field ("values":
   * box plots' medians and quartiles, contours' levels).
   */
  readonly summarizes?: "counts" | "values" | undefined;
  /**
   * For marks naming items without `itemKey` by their position (bars): the
   * field of their positions, whose value with their series names each
   * (model/items.ts).
   */
  readonly itemPosition?: string | undefined;
  /**
   * Whether one row draws an item per value field: a series of each field
   * (a line, area, or bar of several fields), which item keys name
   * (model/items.ts). Error bars and range areas, whose fields bound one
   * item, are not wide.
   */
  readonly wide?: boolean;
  /**
   * The axis of a series mark's positions where not x: bars and error
   * bars along y, and lines and areas with `orient: "y"`. The chart reads their rows along
   * it for the text alternative and what they leave out (model/omissions.ts).
   */
  readonly along?: "x" | "y";
  /** The axis along which a series' rows at one place add up (stacked bars'), so that readings along it read their sum. */
  readonly adds?: "x" | "y" | undefined;
  /**
   * For bars: how many rows of a series stand where another does, drawn over
   * it, and the first that does (marks/overlapping.ts).
   */
  overlapping?(s: Series, frame: Frame): { count: number; first: number };
  /** Number fields of its table a row needs a value of to be drawn, besides its place and value (a point's size). */
  readonly requires?: readonly string[] | undefined;
  /**
   * The number fields its values are computed from, where they are (a
   * symmetric error bar's center and error): a row without a value is
   * counted as missing the first of them it has no value of.
   */
  readonly valueFields?: readonly string[] | undefined;
  /** A number field of `requires` a row needs a value above zero of to be drawn: a log ramp's color. */
  readonly positive?: string | undefined;
  /**
   * For marks whose series summarize rows (bins, boxes, cells): counts
   * into `tally` what its series' parts in a panel (`parts`, those shown)
   * leave out, as drawn on `frame`; `all`, its parts there hidden or not,
   * say what belongs to no series (rows without a series value).
   */
  omissions?(parts: readonly Series[], frame: Frame, tally: Tally, all?: readonly Series[]): void;
  /**
   * For those marks, where they have no series at all (a series field
   * none of whose values a row has with what else it needs): counts into
   * `tally` every row they read, by the field it lacks first, which no
   * series' parts can say, keeping missing categories as the chart of
   * `context` does.
   */
  omitsAll?(tally: Tally, context: Pick<BandContext, "features" | "reserves">): void;
  /**
   * For those marks, in a chart whose facets place some of the table's
   * rows in no panel: counts them (marks/summary-losses.ts).
   */
  readonly inNoPanel?: typeof inNoPanel;
  /**
   * For marks drawing rows other than `readRows` (model/omissions.ts)
   * reads them (candles, of four prices): reads part `s` of a series as
   * drawn on `frame` in one pass, counting into `tally` what it leaves out
   * (none for a hidden series), and returns what it represents with
   * `before`, the facts of the series' parts read before it; with
   * `accepted`, a bitset of source rows, counting rows it holds already
   * once (copies of a series repeated in panels that place rows apart).
   * The text alternative's summary reads those facts
   * (`SummaryContext.facts`).
   */
  readRows?(
    s: Series,
    frame: Frame,
    tally: Tally | undefined,
    before: SeriesFacts | undefined,
    accepted?: Uint8Array,
  ): SeriesFacts;
  /**
   * For marks drawing rows their own way (custom marks): what they leave
   * out is theirs to say, so a report of none is no promise that every
   * row was drawn (`MarkOmissions.unreported`).
   */
  readonly unreported?: true;
  /**
   * For marks whose items aggregate rows (bins, boxes, cells, tree nodes):
   * what the item keyed `key` groups by on the mark's table (its position's
   * category or interval, its series' value, its facet's), for provenance
   * and for the rows the key names (model/items.ts); undefined for a key
   * of none of its items. A mark drawn in several ways may hold one key in
   * several of them, meaning other rows: `drawn` says what the chart asked
   * of drew, and `panel` in which panel; without them, or where panels
   * differ, only what all agree on is said.
   */
  groupsOf?(
    key: string,
    drawn?: readonly DrawnMark[],
    panel?: string,
  ): readonly ProvenanceGroup[] | undefined;
  /**
   * For marks whose series depend on whether an axis is logarithmic
   * (`BandContext.log`): the axes. One drawn in every panel has one set of
   * series, so its panels must agree (`Panels.check`).
   */
  readonly readsLog?: readonly ("x" | "y")[];
  /**
   * Resolves series for the current data. `key` prefixes series keys,
   * `palette` returns the color for a series key, `hidden` holds keys of
   * series the user hid, and `bands` gives the band axes' categories. With
   * `split`, facets split the series' rows into panels next, and marks that
   * combine rows (stacks) leave that to `stackPanels`; marks that summarize
   * rows return their series without data (keys, labels, and colors), and
   * summarize each panel's rows in `summarizePanels`.
   */
  series(
    key: MarkKey,
    palette: Palette,
    hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
    split?: boolean,
  ): Series[];
  /**
   * Stacks each panel's series apart, for series resolved with `split`:
   * `panels` holds the mark's series in each panel (split from those
   * `series` returned), whose values it stacks in place. `scope` is the
   * facet planner's identity, stable across redraws and table updates.
   */
  stackPanels?(
    panels: readonly (readonly Series[])[],
    hidden: ReadonlySet<string>,
    scope?: object,
  ): void;
  /**
   * For marks facets split (not summaries), once they are split: `panels`
   * holds the mark's series in each panel, split from `series`, for what
   * depends on every panel together, such as the color domain of a
   * heatmap's summed cells.
   */
  splitPanels?(series: readonly Series[], panels: readonly (readonly Series[])[]): void;
  /**
   * For marks whose series summarize rows (histograms, box plots), resolved
   * with `split`: each panel's series, one per series of `roster` (those
   * `series` returned, whose keys, labels, and colors they keep), from the
   * table rows in each panel (`rows[p]`, ascending). `xGroupOf[p]` is the
   * group of panels sharing panel p's x scale; `yGroupOf[p]` is its y group.
   */
  summarizePanels?(
    roster: readonly Series[],
    rows: readonly Uint32Array[],
    xGroupOf: readonly number[],
    hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
    yGroupOf: readonly number[],
  ): Series[][];
  /**
   * The axis whose domain includes zero, for marks drawn from a zero
   * baseline: while one of their series is shown, or for marks that draw
   * without series (`seriesless`), whenever they draw.
   */
  readonly zero?: "x" | "y" | undefined;
  /** The mark draws from fields without series (custom marks of fields), whatever the legend hides. */
  readonly seriesless?: boolean;
  /**
   * The mark's extents count toward a domain only where no other mark's do
   * (annotations without `contributeDomain`): an axis of annotations alone
   * still fits them.
   */
  readonly domainFallback?: boolean;
  /**
   * x extent; with `log`, of positive values only. On a time axis with
   * `breaks`, room a mark leaves at the ends is time shown. Marks reading
   * rows without series (annotations) read only `rows`, when given. In a
   * chart of compiled `features`: annotations at thresholds read the
   * chart's steps.
   */
  xExtent(
    series: readonly Series[],
    log: boolean,
    breaks?: Breaks,
    rows?: RowParts,
    features?: CompiledFeatures,
  ): readonly [number, number] | undefined;
  /**
   * y extent of what the x range [x0, x1] shows; with `log`, of positive
   * values only; with x `breaks`, of points they do not hide; for
   * annotations, of `rows` only, when given; in a chart of compiled
   * `features`, as `xExtent`.
   */
  yExtent(
    series: readonly Series[],
    x0: number,
    x1: number,
    log: boolean,
    breaks?: Breaks,
    rows?: RowParts,
    features?: CompiledFeatures,
  ): readonly [number, number] | undefined;
  /**
   * The mark's part of the scene. `key` identifies the mark, for marks whose
   * geometry is not keyed by series (annotations), which draw only `rows`
   * when given (a facet panel's).
   */
  geometry(series: readonly Series[], frame: Frame, key: MarkKey, rows?: RowParts): Geometry[];
  /**
   * For marks whose points summarize rows (histogram bins, box plot
   * groups, heatmap cells): the mark's part of the scene while a chart
   * highlights a selection of its table's rows, showing each point's
   * selected rows against the whole (a bin's selected count, the selected
   * rows' own box), drawn through `drawing`. Tooltips read what it found.
   */
  selectedGeometry?(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[];
  /**
   * For marks following a store selection's changes once it changes
   * (selected-counts.ts' items, rank-trees.ts' trees): the bytes they keep
   * to follow one channel, as the mark's rows are now, which a binding's
   * budget counts.
   */
  selectionIndexes?(): number;
  /** What counts those bytes against a binding's budget, which marks keeping some bring (summary-budget.ts). */
  readonly summaryBudget?: SummaryBudget;
  /**
   * Pixel anchor for a row whose drawing uses only one data axis. Undefined
   * means the row cannot be drawn; the other coordinate comes from the plot.
   */
  place?(series: Series, row: number, frame: Frame): readonly [number, number] | undefined;
  /** Nearest point to a pixel, for marks with a faster lookup than the chart's generic search. */
  pick?(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined;
  /**
   * Instead of `pick`, hands `found` each target within its limit of a
   * pixel, in paint order, for marks whose targets tie with others' only to
   * rounding: hover settles them with the other marks' (model/nearest.ts).
   */
  nearby?(series: readonly Series[], px: number, py: number, frame: Frame, found: Nearest): void;
  /**
   * How many pixels along x and y a row is drawn from where its values
   * place it, for marks spreading rows across their bands (grouped bars,
   * `dodge`, `jitter`, side-by-side boxes and violins, split violins'
   * halves), as last drawn: inspections report points where they are.
   */
  displace?(series: Series, row: number, frame: Frame): readonly [number, number];
  /**
   * The most pixels `displace` moves a row of `series` along x, which the
   * nearest-point search allows for before it stops at rows too far along
   * x; Infinity has it read every row.
   */
  maxDisplacement?(series: Series, frame: Frame): number;
  /**
   * How far a row's glyph reaches from its place, in pixels, for marks
   * whose glyphs differ in size (points sized by a field); NaN when the row
   * is not drawn. Clicks that select rows read it.
   */
  reach?(row: number, series: Series): number;
  /**
   * Of two positions of series `s` (one of `series`), whether the first's
   * glyph paints over the second's, for marks whose glyphs do not paint in
   * row order (opaque points of several colors paint color by color).
   * Clicks that select rows read it where glyphs are equally near.
   */
  paintsOver?(
    series: readonly Series[],
    s: Series,
    frame: Frame,
  ): (a: number, b: number) => boolean;
  /**
   * For summaries whose points may share rows (a histogram's bins, where
   * cumulative): whether a table row is one of those the point at
   * `position` of `series` summarizes, so that selecting the point selects
   * them. Rows of other facet panels are the caller's to leave out.
   */
  summarized?(series: Series, position: number): (row: number) => boolean;
  /**
   * For summaries whose points split their rows (a histogram's bins, a 2D
   * histogram's cells, box plots' groups): the position in `series` of the
   * point counting a table row; -1 for none. Reads every point's rows in
   * one pass; without it, or where it gives none (a cumulative
   * histogram's), `summarized` reads them point by point.
   */
  summaries?(series: Series): ((row: number) => number) | undefined;
  /**
   * For summaries that list each point's rows (hexagonal bins): exactly the
   * rows the point at `position` of `series` summarizes, ascending, read
   * without a pass over the table; undefined leaves it to `summarized`.
   */
  members?(series: Series, position: number): Uint32Array | undefined;
  /** How many rows `members` will return, without copying them; undefined when not known. */
  memberCount?(series: Series, position: number): number | undefined;
  /**
   * What primitive `index` of `geometry`, which the mark made and `drawn`
   * paints (itself or as copies), stands for, for geometry that does not
   * say it itself (bars and points record their rows): an aggregate's
   * group, an annotation's row, built with `parts` (see drawn-parts.ts).
   * `at` is the point picked, for primitives whose index alone does not
   * say it (a histogram's outline). Undefined for primitives of no item.
   */
  partOf?(
    drawn: DrawnMark,
    geometry: Geometry,
    index: number,
    parts: PartBuilders,
    at?: { x: number; y: number },
  ): DrawnPart | undefined;
  /**
   * What the mark has at `query`, for marks whose own lookup finds it better
   * than geometry by kind (cells, boxes, candles; see `pickedHit`): its
   * nearest stroke or point within reach, and the fill the query is inside.
   * A picker tests other marks' geometry and asks `partOf`.
   */
  pickItem?(drawn: DrawnMark, query: PickQuery): PickResult | undefined;
  /**
   * The box `geometry` (the mark's, or a frame's of it between two scenes)
   * draws the item of row `row` of series `s` at, for marks whose items are
   * shapes of their own (custom marks): what its shapes paint; undefined
   * where it drew none. Anchors read it (dom/anchor-items.ts `boxesOf`).
   */
  itemBox?(geometry: Geometry, row: number, s: Series): Rect | undefined;
  /**
   * For marks with `itemBox`: the subpaths shape `index` of `geometry` is
   * drawn along, each by its points and curves' control points (x, y in
   * turn), or its text's box by its corners; undefined for geometry that
   * drew no items. Exports' items (render/items.ts) tell from them what a
   * clip shows; the mark's own, so that only charts holding such marks load
   * what reads paths.
   */
  outlines?(geometry: Geometry, index: number): number[][] | undefined;
  /**
   * Picked by what it draws, shape by shape as marks without lookups are,
   * its lookup (`pickItem`) naming the item a shape stands for: marks whose
   * items are shapes of several kinds painted over each other (a candle's
   * body over its wick, a box plot's median over its box).
   */
  readonly pickDrawn?: boolean;
  /**
   * Tooltip text for a row of a series, for marks that show more than one
   * value per point (candlesticks, histogram bins); `format` formats values
   * of the x axis and of the series' y axis. Undefined leaves the chart's.
   */
  pointText?(series: Series, row: number, format: AxisFormat): string | undefined;
  /**
   * What a tooltip names a row's point by, for marks naming it other than
   * by its series (a heatmap's cell by its row, a 2D histogram's by its
   * bins, a contour's band by its field). Undefined leaves the series' name.
   */
  pointLabel?(series: Series, row: number, format: AxisFormat): string | undefined;
  /**
   * What tooltips' parts read of a row's point, for marks whose points are
   * no one row (a bin's edges and count, a box's quartiles).
   */
  itemReader?(series: Series, row: number, format: AxisFormat): ItemReader;
  /**
   * The inspected point's pixels for marks that draw a row away from its
   * values altogether (a heatmap cell, at its center); marks that move rows
   * from their values' place (dodge, jitter) say by how much (`displace`).
   */
  pointAnchor?(series: Series, row: number, frame: Frame): readonly [number, number] | undefined;
  /** The color a row is drawn in, for marks coloring rows by a field rather than by series. */
  pointColor?(series: Series, row: number, theme: Theme, paint: PaintReader): string;
  /**
   * The values a row's drawing covers along the axis its values are on,
   * for marks drawing more than their series value (box plots, from
   * whisker to whisker); inspection along y treats rows with any of it in
   * view as visible.
   */
  span?(series: Series, row: number): readonly [number, number];
  /**
   * Whether the mark draws a row on these scales, for marks reading more
   * fields than their series holds (candlesticks, histogram bins' edges);
   * inspection skips rows it does not draw.
   */
  shows?(series: Series, row: number, y: PositionScale, x: PositionScale): boolean;
  /** Series of drawable observations for tooltips and keyboard reading in this frame. */
  readSeries?(series: readonly Series[], frame: Frame): Series[];
  /**
   * For marks the keyboard reads cell by cell: the position of
   * the cell `columns` to the right and `rows` up from the one at
   * `position`, as `frame` draws them, or undefined when there is none; a
   * negative position asks for the first cell. Infinite steps on both
   * axes go to the reading order's end in that direction; a page jumps
   * within the row by a tenth of its drawn cells.
   */
  stepCell?(
    series: Series,
    position: number,
    columns: number,
    rows: number,
    frame: { x: PositionScale; y: PositionScale },
    page?: boolean,
  ): number | undefined;
  /**
   * The text alternative's sentence for a series, over its parts in every
   * panel, for marks whose values say more than one number (candlesticks,
   * histograms); undefined leaves it to the chart's (points, range, and last
   * value). `context.log` says whether the series' y axis is logarithmic.
   */
  summarize?(parts: readonly Series[], name: string, context: SummaryContext): string | undefined;
  /**
   * A sentence describing what the mark shows, for marks without series
   * (annotations), which the chart's data summary would otherwise leave
   * out: of `rows` only, when given, and of rows placed on layout items
   * only those whose items drew together in one of `frames` (where the
   * mark drew). `features` are the chart's compiled features, which
   * places at thresholds read their steps from.
   */
  describe?(
    format: AxisFormat,
    locale: string | undefined,
    rows?: RowParts,
    frames?: readonly Frame[],
    features?: CompiledFeatures,
  ): string | undefined;
  /**
   * Pixels the mark draws past its data at the ends of its value axis (the
   * `zero` axis) that lie away from zero, such as bar labels; automatic
   * padding leaves that much room.
   */
  headroom?(series: readonly Series[], context: BandContext): number;
  /**
   * Whether `room` is what the mark's last geometry placed (labels that
   * follow series): the chart asks right after drawing it in each panel,
   * and keeps what each panel's labels took. Labels in a fixed `room` are
   * not: their room is known before anything is drawn.
   */
  readonly roomPlaced?: boolean;
  /**
   * The panel placer of marks with labels placed among a panel's others
   * (rule, region, and text marks; layout/placer.ts): the chart places
   * each panel's labels with it once the panel's marks are drawn, or with
   * the feature compiler's where no mark brings one (bars' labels).
   */
  readonly placer?: PlacePanel;
  /**
   * How the mark's labels keep apart from the others of its panel (text,
   * rule, region, and bar value labels; layout/placer.ts): their overlap
   * group (undefined: the panel's labels naming none), what they do where
   * they would cover another, and their priority; undefined for a mark
   * without such labels.
   */
  readonly labelLayout?:
    | {
        readonly group: string | undefined;
        readonly overlap: Overlap;
        readonly priority: number;
      }
    | undefined;
  /**
   * Pixels the mark's labels outside the plot take beside it, left and
   * right: the chart keeps a track for them on each side, innermost, beside
   * the y axes (see `Frame.outside`): what they measure, or as their
   * `place.room` holds it. With `roomPlaced`, what its last geometry's
   * labels took (see layout/attached.ts).
   */
  room?(
    measure: MeasureText,
    theme: Theme,
    locale: string | undefined,
    features: CompiledFeatures | undefined,
  ): [number, number];
  /**
   * How a series appears in the legend: by default, a square of its color.
   * `false` leaves it out, for marks whose series colors mean nothing (heatmaps).
   */
  legendEntry?(
    series: Series,
    theme: Theme,
    paint: PaintReader,
  ): { color: string; glyph?: string; stroke?: string } | false;
  /**
   * Legends of the color scales, sizes, or shapes the mark encodes by field
   * (see legend-parts.ts); `format` writes numbers in the chart's locale.
   */
  legends?(
    series: readonly Series[],
    theme: Theme,
    format: (value: number) => string,
    paint: PaintReader,
  ): LegendPart[];
  /**
   * An annotation's legend entries by its label, as mark `key`: one for
   * constant text, hiding the mark whole, or one per value of its label's
   * field among `rows` (all by default), hiding the rows that hold it
   * (marks/hidden.ts), written as its labels are (`pattern`, the
   * formatter of patterns, as `MarkFeatures.format`).
   */
  labelEntries?(
    key: MarkKey,
    locale: string | undefined,
    rows?: RowParts,
    pattern?: (format: object, locale: string | undefined, path: string) => Formatter,
  ): { key: string; label: string }[];
}

/**
 * Whether a mark places values along y: a y position in its spec or a y
 * field, whatever its data and the view. Vertical rules and custom marks
 * without fields do not.
 */
export function usesY(mark: Mark): boolean {
  const { y, y1, y2 } = mark.spec as { y?: unknown; y1?: unknown; y2?: unknown };
  return y !== undefined || y1 !== undefined || y2 !== undefined || !!mark.channelKind("y");
}

/**
 * The kind of a channel several fields place values on: time when any of
 * them holds times, as an axis is a time axis when any mark's field is.
 */
export function valueKind(table: Table, fields: readonly string[]): "time" | "number" {
  return fields.some((field) => table.kind(field) === "time") ? "time" : "number";
}

/** Throws an invalid-option error at `path` of a `type` mark unless `ok`: a malformed option. */
export function checkOption(
  ok: boolean,
  type: string,
  path: string,
  expected: string,
  value: unknown,
): void {
  if (!ok)
    throw new ChartError({
      code: "invalid-option",
      path,
      message: `${type} ${path}: expected ${expected}; received ${typeof value === "number" ? value : JSON.stringify(value)}`,
    });
}

/** Whether `value` is a length of 0 or more pixels. */
export const isPixels = (value: unknown): boolean =>
  typeof value === "number" && value >= 0 && Number.isFinite(value);

/** Whether `value` lists sides of a rectangle, as `strokeSides` does. */
export const isSides = (value: unknown): boolean =>
  Array.isArray(value) && value.every((side) => ["top", "right", "bottom", "left"].includes(side));

/** Options of `fromRows` declaring `field` of `kind`, quoted, as messages write them. */
export const typesOf = (field: string, kind: string): string =>
  `{ types: { ${/^[A-Za-z_$][\w$]*$/.test(field) ? field : JSON.stringify(field)}: ${kind} } }`;

/** How to declare a `field` taken as any of `kinds`, the first of them shown, of a table of none. */
function declaring(field: string, [kind, ...others]: readonly FieldKind[]): string {
  if (kind === "geometry") return "rows hold no shapes; give the table fromGeoJSON makes";
  const or = others.length ? `, or as ${others.map((other) => `"${other}"`).join(" or ")}` : "";
  return `the table has no fields; declare them: fromRows(rows, ${typesOf(field, `"${kind}"`)})${or}`;
}

/** How many fields `requireField` has let pass for being `absent` (see marks/build.ts `markOf`). */
export let pardons = 0;

export function requireField(
  table: Table,
  field: string,
  kinds: readonly FieldKind[],
  role: string,
): void {
  const path = role.slice(role.lastIndexOf(" ") + 1);
  // Rows hold no shapes.
  if (absent(table, field) && kinds[0] !== "geometry") {
    pardons++;
    return;
  }
  if (!table.has(field)) {
    const fields = table.fields().map((f) => `"${f}"`);
    throw new ChartError({
      code: "unknown-field",
      path,
      message: `${role}: no field "${field}"; ${
        fields.length ? `the table has ${fields.join(", ")}` : declaring(field, kinds)
      }`,
    });
  }
  const kind = table.kind(field);
  if (!kinds.includes(kind)) {
    // Categories come from strings or category(), and times (only a heatmap's
    // date takes nothing else) from Dates or time(), so the usual fix is the
    // values' type.
    const fix =
      kinds[0] === "category"
        ? kind === "number" && !table.extent(field)
          ? UNTYPED
          : "; give its values as strings, or numbers wrapped in category()"
        : kinds[0] === "time"
          ? "; give Dates or time() values"
          : kind === "category" && kinds.includes("number")
            ? "; give numbers, not strings"
            : "";
    throw new ChartError({
      code: "field-type",
      path,
      message: `${role}: field "${field}" holds ${kind} values; expected ${kinds.join(" or ")}${fix}`,
    });
  }
}

export const NUMERIC: readonly FieldKind[] = ["number", "time"];
export const CATEGORY: readonly FieldKind[] = ["category"];
/** Every kind of field, for fields that may be any: positions, item keys, tooltips' fields. */
export const ANY_KIND: readonly FieldKind[] = ["number", "time", "category"];

/** Checks a `type` mark's `itemKey`, which names each row's item: a category, number, or time field. */
export function checkItemKey(table: Table, field: string | undefined, type: string): void {
  if (field !== undefined) requireField(table, field, ANY_KIND, `${type} itemKey`);
}

/**
 * `checkItemKey` for marks whose data is optional (annotations, custom
 * marks): without data, there are no rows to name.
 */
export function checkOptionalItemKey(
  table: Table | undefined,
  field: string | undefined,
  type: string,
): void {
  if (table) checkItemKey(table, field, type);
  else if (field !== undefined)
    throw new ChartError({
      code: "invalid-option",
      path: "itemKey",
      message: `${type} itemKey: names the rows of the mark's data; give it data, or drop itemKey`,
    });
}

/** One y column per series before colors and keys are assigned. */
export interface SeriesSource {
  /** What the series is of: a y field, or its series field's value; null for rows missing one (see `keepsMissing`). */
  id: string | null;
  label: string;
  y: string;
  /** The series is of the pair of its value field `y` and its series field's value `id` (`SeriesPair`). */
  paired?: boolean | undefined;
  rows: Uint32Array | undefined;
  /** x ascends over the source's rows. */
  sorted: boolean;
  /** For rows grouped from a whole table as it streams: see `Series.stream`. */
  stream?: SeriesStream | undefined;
}

/**
 * The field splitting a line's, area's, or bar's rows into series: its
 * `series`, or without one the category field its color names (`color`, a
 * point's color channel's field, or `encode.color`'s), so that `color:
 * "region"` draws a series per region, also where a `stroke` or `fill` paints
 * them all alike. None with `series: false`, or where an identity scale of
 * the channel's own reads the field (one of the chart's is refused, in the
 * feature compiler).
 */
export function seriesOf(
  spec: {
    readonly series?: string | false | undefined;
    readonly color?: string | object | undefined;
    readonly encode?: Readonly<Record<string, unknown>> | undefined;
  },
  table: Table,
): string | undefined {
  if (spec.series !== undefined) return spec.series === false ? undefined : spec.series;
  // A point's color may be a channel itself, as encode's is.
  const given = (spec.encode?.color ?? spec.color) as
    | string
    | { field?: string; scale?: unknown }
    | undefined;
  // Colors read as they are (an identity scale) stand for nothing to split by.
  if (typeof given === "object" && typeof given.scale === "object") return undefined;
  const field = typeof given === "object" ? given.field : given;
  return field !== undefined && table.has(field) && table.kind(field) === "category"
    ? field
    : undefined;
}

/**
 * A color a mark's option gives (`value`), read with `paint` as renderers
 * read it; `path` names the option in messages. Undefined without one.
 */
export function painted(
  paint: PaintReader,
  value: string | undefined,
  path: string,
): string | undefined {
  return value === undefined ? undefined : paint(value, path);
}

/**
 * A mark's `color` where it draws it itself: a color, not the field its
 * series are split by (whose values the chart colors).
 */
export function ownColor(color: string | undefined, table: Table): string | undefined {
  return color === undefined || table.has(color) ? undefined : color;
}

/** Refuses value fields listed twice, which would draw one series twice. */
export function requireDistinctFields(
  fields: readonly string[],
  role = "y",
  correction = false,
): void {
  const repeated = fields.find((field, i) => fields.indexOf(field) !== i);
  if (repeated !== undefined)
    throw new Error(
      `${role}: field "${repeated}" is listed twice${correction ? "; list it once" : ""}`,
    );
}

/** What keeps long-format rows grouped as tables stream, loaded the first time a splitter needs it. */
let splitRows: Promise<typeof import("./split.ts")> | undefined;
/** The same once loaded, so splitters made after it group through it from their first scene. */
let split: typeof import("./split.ts") | undefined;

/**
 * Splits a mark's rows into series sources: one per y field, one per
 * category of the `series` field, or with several y fields and a series
 * field, one per pair of the two, in field order and then the field's
 * category order. Rows are grouped once by category, and each y field reads
 * its own column through the same rows (and stream): no table of pairs is
 * made. Cached until the rows change. Without an x field (or with a
 * categorical one) sources are reported unsorted.
 */
export class SeriesSplitter {
  readonly #rows: () => MarkRows;
  readonly #xField: string | undefined;
  readonly yFields: readonly string[];
  readonly #seriesField: string | undefined;
  /**
   * A single series' name: text, or parts, which are its label until the
   * feature compiler names it (charts naming series by parts load it,
   * marks/features/names.ts).
   */
  readonly #label: string | undefined;
  #cache: { rows: MarkRows; keep: boolean; sources: SeriesSource[] } | undefined;
  /**
   * A whole table's rows by the series field, kept current as it streams;
   * until its code loads, rows are grouped again each change.
   */
  #groups: SplitRows | undefined;
  #loading = false;

  constructor(
    rows: () => MarkRows,
    xField: string | undefined,
    yFields: readonly string[],
    seriesField: string | undefined,
    label: NameSpec | undefined,
  ) {
    this.#rows = rows;
    this.#xField = xField;
    this.yFields = yFields;
    this.#seriesField = seriesField;
    this.#label = label as string | undefined;
    requireDistinctFields(yFields);
  }

  /** Takes over what `last`, splitting the same rows by the same fields and label, has read. */
  inherit(last: SeriesSplitter): void {
    this.#cache = last.#cache;
    this.#groups = last.#groups;
  }

  /**
   * The sources of the mark's rows, rows missing their series field's
   * category in one of their own where `context`'s chart keeps them (see
   * `keepsMissing`).
   */
  sources(context: BandContext | undefined): SeriesSource[] {
    const field = this.#seriesField;
    return this.sourcesKeeping(
      field !== undefined && keepsMissing(context?.features, this.#rows().table, field),
    );
  }

  /**
   * The sources of the mark's rows, rows missing their series field's
   * category in one of their own with `keep`: for marks deciding that
   * apart from a chart's displays (summaries of rows, whose own tables
   * displays do not name).
   */
  sourcesKeeping(keep: boolean): SeriesSource[] {
    const rows = this.#rows();
    if (this.#cache?.rows !== rows || this.#cache.keep !== keep)
      this.#cache = { rows, keep, sources: this.#split(rows, keep) };
    return this.#cache.sources;
  }

  #split({ table, positions: shown }: MarkRows, keep: boolean): SeriesSource[] {
    const xField = this.#xField;
    const field = this.#seriesField;
    if (field === undefined) {
      const x = xField === undefined ? undefined : table.numbers(xField as never);
      const sorted =
        x !== undefined && (shown ? isSortedSubset(x, shown) : table.isSorted(xField as never));
      return this.yFields.map((y) => ({
        id: y,
        label: this.yFields.length === 1 ? (this.#label ?? y) : y,
        y,
        rows: shown,
        sorted,
      }));
    }
    // Groups follow one policy for the missing category; a new one regroups.
    if (!shown && split && this.#groups?.keep !== keep)
      this.#groups = new split.SplitRows(table, field, xField, keep);
    if (!shown && this.#groups) return this.#pairs(this.#groups.groups());
    if (!shown && !this.#loading) {
      this.#loading = true;
      splitRows ??= import("./split.ts");
      splitRows.then(
        (loaded) => {
          split = loaded;
          // The next call groups through it, though the rows may not have changed.
          this.#cache = undefined;
        },
        // Without it, rows are grouped again each change, as before it loaded.
        () => {},
      );
    }
    const x = xField === undefined ? undefined : table.numbers(xField as never);
    const { codes, dictionary } = table.categories(field as never);
    const groups = rowsByCode(codes, dictionary.length, shown, keep);
    // Categories with no remaining rows (for example after a rolling
    // window moved past them) produce no series; the missing one comes last.
    return this.#pairs(
      groups.flatMap((rows, code) =>
        rows.length === 0
          ? []
          : [
              {
                name: dictionary[code] ?? null,
                rows,
                sorted: x !== undefined && isSortedSubset(x, rows),
                stream: undefined,
              },
            ],
      ),
    );
  }

  /**
   * The sources of a series field's categories: one each, or with several
   * y fields one per field and category, every field's through the
   * category's rows.
   */
  #pairs(
    groups: readonly {
      name: string | null;
      rows: Uint32Array;
      sorted: boolean;
      stream: SeriesStream | undefined;
    }[],
  ): SeriesSource[] {
    const fields = this.yFields;
    const paired = fields.length > 1;
    return fields.flatMap((y) =>
      groups.map(({ name, rows, sorted, stream }) => ({
        id: name,
        // A pair's name until the feature compiler names it by the fields' displays.
        label: paired ? `${y}, ${name ?? MISSING_TEXT}` : (name ?? MISSING_TEXT),
        y,
        paired: paired || undefined,
        rows,
        sorted,
        stream,
      })),
    );
  }
}

/** What a missing value is written as where no field display writes it. */
export const MISSING_TEXT = "–";

/**
 * Whether rows missing category field `field` of `table` take a place of
 * their own (a band, a series, a panel) in the chart whose compiled
 * `features` these are: where its field displays include the missing
 * category (`includeMissingCategory`).
 */
export function keepsMissing(
  features: Pick<CompiledFeatures, "fields"> | undefined,
  table: ReadonlyTable,
  field: string,
): boolean {
  return !!features?.fields?.of(table as Table, field)?.includeMissingCategory;
}

/**
 * Builds series from sources: keys, colors, column views. `x` holds each
 * row's x position; `positions`, when given, each row's y position in place
 * of the sources' y field (band indices of a category field).
 */
export function buildSeries(
  table: Table<Schema>,
  sources: readonly SeriesSource[],
  x: NumericArray,
  key: MarkKey,
  palette: Palette,
  stroke: string | undefined,
  positions?: NumericArray,
): Series[] {
  return sources.map((source) => {
    const y = positions ?? table.numbers(source.y as never);
    const pair = source.paired ? { field: source.y, value: source.id } : undefined;
    const id = seriesKey(key, pair ?? source.id);
    const missing = source.id === null;
    return {
      key: id,
      label: source.label,
      pair,
      missing,
      // The palette returns `stroke` when it is set, unless a series style overrides it.
      color: palette(id, missing ? null : source.label, stroke),
      x,
      y,
      y0: undefined,
      values: y,
      field: positions ? undefined : source.y,
      range: false,
      rows: source.rows,
      stream: source.stream,
      length: source.rows?.length ?? y.length,
      sorted: source.sorted,
    };
  });
}

/**
 * The bands of one axis, in order. `keys` identify bands by raw value (a
 * category, `c:` and its name, or a number's full-precision text, `n:`
 * and it), so values whose display labels coincide stay distinct, and the
 * missing category's band (`MISSING_BAND`) stays apart from every name;
 * `labels` are what the axis shows: names, numbers and times as written,
 * and null for the missing category's band.
 */
export interface BandList {
  keys: readonly string[];
  labels: readonly (string | null)[];
  /** Whether they are a number or time field's values, which is known before any row has one. */
  values?: boolean | undefined;
}

/** The key of the band of a category field's missing value (see `keepsMissing`). */
export const MISSING_BAND = "m:";

/**
 * A chart's bands on a band axis, with their labels as the axis writes
 * them (`texts`: through the chart's field displays, else the labels);
 * scales, events, and panels read the labels.
 */
export interface AxisBands extends BandList {
  readonly texts: readonly string[];
}

/** The chart's bands on its band axes. */
export interface ChartBands {
  x?: AxisBands | undefined;
  y?: AxisBands | undefined;
}

/** Ordered distinct values of a field as bands, with each row's band (see guides/band-order.ts). */
export interface Ordinal extends BandList {
  /** Band index of each row in `keys`, -1 for missing values (unless they have a band, `keep`). */
  own: Int32Array;
}

/**
 * Ordinals by rows and field, each with the revision of the rows and
 * missing-category policy: separate maps retain both policies across panel copies.
 */
const ordinals: readonly WeakMap<object, Map<string, { revision: string; ordinal: Ordinal }>>[] = [
  new WeakMap(),
  new WeakMap(),
];

/**
 * What caches of bands are kept by: a table, for every row of it, which marks
 * reading it share; else the positions, copies of their own.
 */
function rowsKey(rows: MarkRows): object {
  return rows.positions ?? rows.table;
}

/**
 * An ordinal of a mark's rows, cached under `key` per revision of them and
 * per policy for the missing category (`keep`).
 */
function cachedOrdinal(rows: MarkRows, key: string, compute: () => Ordinal, keep = false): Ordinal {
  const cache = ordinals[+keep]!;
  let byField = cache.get(rowsKey(rows));
  if (!byField) {
    byField = new Map();
    cache.set(rowsKey(rows), byField);
  }
  const cached = byField.get(key);
  if (cached && cached.revision === rows.revision) return cached.ordinal;
  const result = compute();
  byField.set(key, { revision: rows.revision, ordinal: result });
  return result;
}

/**
 * Bands for a field: category fields give their categories that occur in
 * the mark's rows (in dictionary order), and with `keep`, the missing
 * category's band after them where a row lacks one; number and time fields
 * give their distinct values in ascending order, labeled for display.
 * Cached per revision of the rows.
 */
function ordinal(rows: MarkRows, field: string, context: BandContext, keep: boolean): Ordinal {
  if (rows.table.kind(field) === "category") return categoryBandsOf(rows, field, keep);
  return cachedOrdinal(rows, `${field}|${context.zone}|${context.locale}`, () =>
    valueOrdinal(rows, field, context),
  );
}

/** A category field's bands, which no zone or locale labels. */
function categoryBandsOf(rows: MarkRows, field: string, keep: boolean): Ordinal {
  return cachedOrdinal(rows, field, () => categoryOrdinal(rows, field, keep), keep);
}

function categoryOrdinal(rows: MarkRows, field: string, keep: boolean): Ordinal {
  const { codes, dictionary } = rows.table.categories(field as never);
  // The missing category's place, past the dictionary's: a band with `keep` alone.
  const none = dictionary.length;
  const band = new Int32Array(none + 1).fill(-1);
  const count = rowCount(rows);
  for (let k = 0; k < count; k++) {
    const code = codes[rowAt(rows, k)]!;
    band[code < 0 ? none : code] = 0;
  }
  if (!keep) band[none] = -1;
  const labels: (string | null)[] = [];
  for (let code = 0; code <= none; code++)
    if (band[code] === 0) {
      band[code] = labels.length;
      labels.push(dictionary[code] ?? null);
    }
  const own = new Int32Array(codes.length);
  for (let i = 0; i < codes.length; i++) own[i] = band[codes[i]! < 0 ? none : codes[i]!]!;
  return {
    keys: labels.map((label) => (label === null ? MISSING_BAND : `c:${label}`)),
    labels,
    own,
  };
}

function valueOrdinal(rows: MarkRows, field: string, context: BandContext): Ordinal {
  const values = rows.table.numbers(field as never);
  // Number distinct values as they appear, then renumber them in ascending
  // order: grids have far fewer distinct values than rows.
  const ids = new Map<number, number>();
  const own = new Int32Array(values.length).fill(-1);
  const count = rowCount(rows);
  for (let k = 0; k < count; k++) {
    const i = rowAt(rows, k);
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    let id = ids.get(v);
    if (id === undefined) {
      id = ids.size;
      ids.set(v, id);
    }
    own[i] = id;
  }
  const unique = Float64Array.from(ids.keys()).sort();
  const rank = new Int32Array(unique.length);
  for (let k = 0; k < unique.length; k++) rank[ids.get(unique[k]!)!] = k;
  for (let i = 0; i < own.length; i++) if (own[i]! >= 0) own[i] = rank[own[i]!]!;
  return {
    keys: Array.from(unique, (v) => `n:${v}`),
    labels: valueLabels(unique, rows.table.kind(field) === "time", context),
    own,
    values: true,
  };
}

function valueLabels(values: Float64Array, isTime: boolean, context: BandContext): string[] {
  if (!isTime) return Array.from(values, (v) => formatNumber(v, context.locale));
  let spacing = Infinity;
  for (let i = 1; i < values.length; i++) spacing = Math.min(spacing, values[i]! - values[i - 1]!);
  const units: TimeUnit[] = ["year", "month", "day", "hour", "minute", "second"];
  const unit = units.find((u) => spacing >= TIME_UNIT_MS[u]) ?? "millisecond";
  const interval = { unit, step: 1, duration: TIME_UNIT_MS[unit] };
  return timeTickLabels(Array.from(values), interval, context.zone, context.locale);
}

/** Bands made from numbers or times, which run upward on a y axis; categories run downward. */
export function numericBands(list: BandList): boolean {
  return !!list.values || (list.keys.length > 0 && list.keys.every((key) => key.startsWith("n:")));
}

/**
 * The bands a field of a mark's rows contributes to an axis: with the
 * missing category's where the chart keeps it.
 */
export function fieldBands(rows: MarkRows, field: string, context: BandContext): BandList {
  return ordinal(rows, field, context, keepsMissing(context.features, rows.table, field));
}

/**
 * The bands a category field contributes to an axis, for marks that band
 * categories only (lines and areas), which need no labels of numbers or times.
 */
export function categoryBands(
  rows: MarkRows,
  field: string,
  context: BandContext | undefined,
): BandList {
  return categoryBandsOf(rows, field, keepsMissing(context?.features, rows.table, field));
}

// Keyed weakly by the axis' key list (one per chart while its bands are
// unchanged), so charts sharing a table do not evict each other's mappings.
const indexCaches: readonly WeakMap<
  readonly string[],
  WeakMap<object, Map<string, { revision: string; indices: Int32Array }>>
>[] = [new WeakMap(), new WeakMap()];

/**
 * Each row's band index on axis `axis`, whose band keys are `keys` (which
 * may include bands from other marks): a row missing a category is in the
 * missing category's band where its field's display keeps it, or the
 * scale lists null (`BandContext.reserves`). Cached per revision of the
 * rows, key list, and policy; the chart keeps key lists stable while their
 * contents do not change. The array is shared with other callers and must
 * not be modified.
 */
export function bandIndices(
  rows: MarkRows,
  field: string,
  axis: "x" | "y",
  keys: readonly string[],
  context: BandContext,
): Int32Array {
  return indicesOf(rows, field, keys, placesMissing(rows, field, axis, context), (keep) =>
    ordinal(rows, field, context, keep),
  );
}

/** `bandIndices` of a category field (see `categoryBands`). */
export function categoryIndices(
  rows: MarkRows,
  field: string,
  axis: "x" | "y",
  keys: readonly string[],
  context: BandContext | undefined,
): Int32Array {
  return indicesOf(rows, field, keys, placesMissing(rows, field, axis, context), (keep) =>
    categoryBandsOf(rows, field, keep),
  );
}

/** Whether rows missing category `field` take the missing band on `axis` (see `bandIndices`). */
export function placesMissing(
  rows: MarkRows,
  field: string,
  axis: "x" | "y",
  context: BandContext | undefined,
): boolean {
  return !!context?.reserves?.[axis] || keepsMissing(context?.features, rows.table, field);
}

/**
 * Each row's band index on an axis of `keys`, from the field's own bands
 * (`ownBands`), with the missing category's where `keep` says.
 */
function indicesOf(
  rows: MarkRows,
  field: string,
  keys: readonly string[],
  keep: boolean,
  ownBands: (keep: boolean) => Ordinal,
): Int32Array {
  const cache = indexCaches[+keep]!;
  let byRows = cache.get(keys);
  if (!byRows) {
    byRows = new WeakMap();
    cache.set(keys, byRows);
  }
  let byField = byRows.get(rowsKey(rows));
  if (!byField) {
    byField = new Map();
    byRows.set(rowsKey(rows), byField);
  }
  const cached = byField.get(field);
  if (cached && cached.revision === rows.revision) return cached.indices;
  const own = ownBands(keep);
  const position = new Map(keys.map((key, index) => [key, index]));
  const remap = Int32Array.from(own.keys, (key) => position.get(key) ?? -1);
  // When the field's bands lead the axis in their own order, as with one
  // mark on it, rows keep their own indices rather than a copy of them.
  let indices = own.own;
  if (!remap.every((to, from) => to === from)) {
    indices = new Int32Array(own.own.length);
    for (let i = 0; i < indices.length; i++)
      indices[i] = own.own[i]! >= 0 ? remap[own.own[i]!]! : -1;
  }
  byField.set(field, { revision: rows.revision, indices });
  return indices;
}

/**
 * A frozen copy of a spec, all the way down, so it cannot change under the
 * mark's caches, nor freeze arrays and objects its caller still holds.
 * Lists given as other iterables (a Set, a typed array) are arrays in it.
 * Specs are small plain objects; copying them is cheap.
 */
export function frozen<T>(spec: T): Frozen<T> {
  if (!spec || typeof spec !== "object") return spec as Frozen<T>;
  // Expressions built with `col` are their JSON form.
  if (typeof (spec as { toJSON?: unknown }).toJSON === "function")
    return frozen((spec as unknown as { toJSON(): T }).toJSON());
  // fromEntries keeps a JSON key "__proto__" as an own property.
  return Object.freeze(
    Symbol.iterator in spec
      ? Array.from(spec as Iterable<unknown>, frozen)
      : Object.fromEntries(Object.entries(spec).map(([key, value]) => [key, frozen(value)])),
  ) as Frozen<T>;
}
