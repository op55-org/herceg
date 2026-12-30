// The chart model turns marks and data into a scene. It is independent of the
// DOM: the browser runtime, server rendering, and tests all drive it the same
// way. It keeps per-chart state that must survive between frames: geometry
// buffers, the zoomed x range, hidden series, and layout hysteresis.

import { rootOf } from "../data/origin.ts";
import type { Table } from "../data/table.ts";
import { fieldAxes } from "../fields/axes.ts";
import type { ChartFields } from "../fields/chart.ts";
import type { CompiledFields } from "../fields/display.ts";
import { plainFeatures, plainFields } from "../fields/plain.ts";
import type { FieldDisplays } from "../fields/rules.ts";
import type { Fonts } from "../fonts/registry.ts";
import { type Formatter, formatNumber } from "../format/format.ts";
import type { TimeZone } from "../format/zone.ts";
import type {
  AxisOptions,
  ChartAxisOptions,
  GuideOptions,
  NamedYAxisOptions,
  Scales,
  XAxisOptions,
  YAxisOptions,
} from "../guides/options.ts";
import type { AlignGroup } from "../layout/align.ts";
import { aligned, alignedAt, insideAt } from "../layout/place.ts";
import {
  KEPT_WIDTHS,
  lineCount,
  type MeasureText,
  textDepth,
  textHeight,
  textItem,
  textWidth,
  widestLabel,
  wrapText,
} from "../layout/text.ts";
import { stackTracks, type TrackRequest } from "../layout/tracks.ts";
import { Polyline } from "../lod/polyline.ts";
import type { DrawnMark } from "../marks/drawn.ts";
import type { Condition } from "../marks/encoding.ts";
import { hiddenRows, markKey } from "../marks/hidden.ts";
import {
  isLayoutMark,
  type LayoutFrame,
  type LayoutMark,
  tablesOf,
  viewOf,
} from "../marks/layout-mark.ts";
import {
  type AxisBands,
  type AxisFormat,
  type BandContext,
  type Bands,
  type ChartBands,
  type ChartMark,
  checkOption,
  type Frame,
  type GroupSeries,
  keepsMissing,
  keyOwner,
  type Mark,
  type MarkKey,
  MISSING_BAND,
  MISSING_TEXT,
  numericBands,
  type Palette,
  pairOf,
  type RowParts,
  seriesKey,
  usesY,
} from "../marks/mark.ts";
import { useMarks } from "../marks/replace.ts";
import { offAxis, standsOn } from "../marks/row-bindings.ts";
import type { Series } from "../marks/series.ts";
import type { TooltipWriters } from "../marks/tooltip-fields.ts";
import { domainExtent, unionExtent } from "../marks/trace.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import type { TimeBreaks } from "../scale/breaks.ts";
import { drawingScale, type PositionScale } from "../scale/scale.ts";
import { WEEKDAY_NAMES, WEEKDAYS } from "../scale/time.ts";
import type { GridBatch } from "../scene/paint.ts";
import {
  type AxisGuide,
  type AxisPlacement,
  type Geometry,
  type Guide,
  type HeaderGuide,
  type Panel,
  type Rect,
  type Scene,
  strokeReach,
  tickLabelGap,
} from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { InsidePlace, Place, Side, SidePlace } from "../spec/place.ts";
import type {
  AnimationSpec,
  AxisSpec,
  CameraSpec,
  ChartSpec,
  ClickableRule,
  InteractionSpec,
  ScaleLimitsSpec,
  ScaleScope,
  Snap,
} from "../spec/spec.ts";
import type { PinTarget } from "../spec/state.ts";
import { insets, type TextPaint } from "../style/style.ts";
import {
  type PaintReader,
  plotSurface,
  Readings,
  resolveTheme,
  surface,
  type Theme,
  type ThemeEnvironment,
} from "../theme.ts";
import type { Camera } from "../three/camera.ts";
import {
  type AxisBreaks,
  type AxisContext,
  type AxisPlan,
  type AxisType,
  type LabelsMeet,
  labelsMeet,
  loneInstant,
  niceAxisDomain,
  planAxis,
  planBandAxis,
  shiftPlan,
  tickCountOf,
  tooltipFormatter,
  usableDomain,
  valueDomain,
  valueFormatter,
} from "./axis.ts";
import { axisGuide, TICK } from "./axis-guide.ts";
import {
  type AxisNames,
  depthOf,
  fitNames,
  type NamesFit,
  nameRoom,
  namesFit,
  planNames,
  THINNED,
} from "./category-names.ts";
import { clockOf, type FieldClock } from "./clock.ts";
import type { Facet } from "./facet.ts";
import { type CompiledFeatures, type FeatureCompiler, needsFeatures } from "./features.ts";
import {
  type AxesState,
  type CompiledGuides,
  type Compilers,
  GUIDE_KIT,
  type GuideCompiler,
  LEAST_PLOT,
  LOADED,
  type MarkRoom,
  type MovingAxes,
  needsGuides,
  type PlacedLegend,
  plainAxes,
} from "./guides.ts";
import {
  identityOf,
  keyPrefix,
  type Pairing,
  pairIdentity,
  prefixOf,
  simpleNames,
  type TableName,
} from "./identity.ts";
import type { ItemPanel, ItemViews } from "./item-views.ts";
import type { ItemTarget } from "./items.ts";
import {
  EDGE,
  entryOf,
  GAP,
  HiddenKeys,
  type LegendContent,
  type LegendEntry,
  type LegendFlow,
  type LegendPart,
  type LegendText,
  type MeasuredLegend,
  measureLegends,
  TOUCH_ENTRY,
} from "./legend.ts";
import { type Say, sayIn } from "./messages.ts";
import type { Navigator, XPlan } from "./navigator.ts";
import {
  type MarkOmissions,
  type OmissionReport,
  type OmittedLayer,
  omissionSentences,
  readingOf,
  readRows,
  type SeriesFacts,
  Tally,
} from "./omissions.ts";
import type {
  Margins,
  PanelGrid,
  PanelLayout,
  PanelPlacement,
  PanelSplit,
  ScaleGroups,
} from "./panel-layout.ts";
import type { Panels } from "./panels.ts";
import type { Picked } from "./pick.ts";
import type { RowLink, RowSelection } from "./row-selection.ts";
import {
  domainEnds,
  instanceType,
  isScaleName,
  listedCategories,
  type ScaleName,
  unsuitedDomain,
} from "./scales.ts";
import { type ChartStyles, chartStyles } from "./styles.ts";
import { titleText } from "./titles.ts";
import { viewKey } from "./value-axes.ts";

/**
 * Chart options with marks bound to their data. Options given in code are
 * no spec, so they carry no version, `$schema`, or `generator`.
 */
export type ChartConfig = Omit<
  ChartSpec,
  | "marks"
  | "data"
  | "fields"
  | "width"
  | "height"
  | "$schema"
  | "version"
  | "generator"
  | "facet"
  | "panels"
  | "layout"
  | "x"
  | "y"
  | "yRight"
  | "yAxes"
  | "scales"
  | "guides"
  | "navigator"
  | "rowSelection"
  | "align"
  | "interaction"
> & {
  /**
   * Marks along axes, or one layout mark (a pie) that has the chart to
   * itself; with facets or panels, layout marks that have a panel each.
   */
  marks: readonly ChartMark[];
  /**
   * How fields are named and their values written (see `ChartSpec.fields`),
   * or displays `compileFields` compiled, which charts and grids share.
   */
  fields?: FieldDisplays | CompiledFields | undefined;
  x?: XAxisConfig | undefined;
  y?: YAxisOptions | undefined;
  yRight?: ChartAxisOptions | undefined;
  /** Value axes of their own, for marks whose `axis` names one (see `ChartSpec.yAxes`). */
  yAxes?: readonly NamedYAxisOptions[] | undefined;
  /** The position scales' settings by name, over the short forms' (see `ChartSpec.scales`). */
  scales?: Scales | undefined;
  /** Axes, legends, and colorbars (see `ChartSpec.guides`). */
  guides?: readonly GuideOptions[] | undefined;
  /** Small multiples: a panel per value of a category field (see `facet`). */
  facet?: Facet | undefined;
  /** Subplots: panels drawing the marks that name them (see `panels`). */
  panels?: Panels | undefined;
  /** A strip under the plots to see and move the x range by (see `rangeNavigator`). */
  navigator?: Navigator | undefined;
  /** The group of charts whose plots this one's line up with (see `alignGroup`). */
  align?: AlignGroup | undefined;
  /** Channels of selection stores the chart writes rows to and highlights (see `rowSelection`). */
  rowSelection?: RowSelection | undefined;
  /** How the chart answers the pointer, the wheel, touch, and keys (see `InteractionSpec`). */
  interaction?: InteractionConfig | undefined;
  /**
   * Fonts from `prepareFonts` (herceg/fonts) to measure text with: in a browser,
   * where they cover it, registered with the document to draw it; in SVG
   * and PNG exports, named by their families; in PDF, embedded.
   */
  fonts?: Fonts | undefined;
};

/** The x axis' options: its `breaks` are built with `timeBreaks`. */
export type XAxisConfig = XAxisOptions & { breaks?: TimeBreaks | undefined };

/**
 * The chart's `interaction` as code gives it: the spec's settings, with
 * `clickable` rules whose `where` may be built with `col`, or a function.
 */
export type InteractionConfig = Omit<InteractionSpec, "clickable"> & {
  /**
   * The items a `click` listener acts on (see `InteractionSpec.clickable`):
   * `true`, rules, or (in code alone) a function of the item picked that
   * says whether a click on it acts, which a mounted chart calls as the
   * pointer moves onto an item, and as the keyboard cursor arrives at one.
   * It reads the target a click would report, `provenance` and `rows` found
   * only when read (some items' `rows` by a pass over the table: decide
   * from `provenance` where that says enough).
   * It must answer at once, from what it closes over; give the chart a new
   * function (`update({ interaction })`) where what it answers changes.
   * Static exports, which draw no pointer, leave it out. @default false
   */
  clickable?: boolean | readonly ClickableRuleConfig[] | ClickablePredicate;
};

/** A clickable rule as code gives it: its `where` built with `col`, or as the spec writes it. */
export type ClickableRuleConfig = Omit<ClickableRule, "where"> & { where?: Condition };

/** Whether a click on the item picked acts (`interaction.clickable`, in code). */
export type ClickablePredicate = (target: ItemTarget) => boolean;

import {
  type AxisInspection,
  type Inspection,
  type InspectionCoverage,
  type InspectionMode,
  Inspector,
  type MarkSeries,
} from "./inspect.ts";

/**
 * Whether the chart counts what a series mark leaves out: as the rows of
 * its series are read (`readRows`, or the mark's own `Mark.readRows`), or
 * as the mark counts them (`Mark.omissions`); not for custom marks,
 * annotations, and marks of bins or boxes, whose series do not hold their
 * rows.
 */
function counted(mark: Mark): boolean {
  return !mark.unreported && !mark.describe && (!!mark.omissions || !mark.summarizes);
}

/**
 * The series of a mark holding each of its rows once: a wide mark's first
 * (each row is in every series), the series of a mark of pairs' first
 * value field (one per series value), or every series.
 */
function seriesOfRows(series: readonly Series[], wide: boolean | undefined): readonly Series[] {
  const field = series[0]?.pair?.field;
  if (field !== undefined) return series.filter((s) => s.pair!.field === field);
  return wide ? series.slice(0, 1) : series;
}

/**
 * Counts into `tally` the rows of series mark `id` that no panel's series
 * reads, of those it means to draw (`drawn`: not left out by `where` or
 * continuity's `defined`), by the first field whose category they lack:
 * rows in none of its series (`series`, before facets split them), without
 * a category of the band placing them or of the field splitting them into
 * series; and where `facet` splits its rows, rows of its series without a
 * value of a facet field. Rows of series the legend hides (`shown` false
 * for their keys), or hides by a value, are not counted. A field whose
 * missing category the chart keeps (`keeps`) places every row.
 */
function lostRows(
  mark: Mark,
  id: MarkKey,
  series: readonly Series[],
  shown: (key: string) => boolean,
  visibility: Iterable<string>,
  drawn: ((row: number) => boolean) | undefined,
  facet: Facet | undefined,
  tally: Tally,
  keeps: (table: Table, field: string) => boolean,
  reserves: BandContext["reserves"],
  positionOnly = false,
): void {
  const rows = mark.rows?.();
  if (!rows) return;
  const reading = readingOf(mark);
  const { table } = rows;
  const categorical = (field: string | false | undefined): field is string =>
    !!field && table.has(field) && table.kind(field) === "category";
  // Fields whose missing category the chart leaves out.
  const category = (field: string | false | undefined): field is string =>
    categorical(field) && !keeps(table, field);
  const band = reading.banded[reading.along] && reading.position;
  const missingBand = !reserves?.[reading.along] && category(band) ? band : undefined;
  const fields = (positionOnly ? [missingBand] : [missingBand, reading.split]).filter(category);
  // Each row of a wide mark is in every series; rows the legend hides by
  // a value are in their series as they were before (`unhidden`).
  const all = seriesOfRows(series, reading.wide).map((s) => s.unhidden ?? s);
  const length = rows.positions ? rows.positions.length : table.length;
  let held = 0;
  for (const s of all) held += s.length;
  if (held < length) {
    const inSeries = new Uint8Array(table.length);
    for (const s of all) for (let k = 0; k < s.length; k++) inSeries[s.rows ? s.rows[k]! : k] = 1;
    // The series a row is of, though not in it (a line's row without a
    // band), hidden or not, the missing category's last; without a split
    // field, the mark's every series.
    const split = categorical(reading.split) ? table.categories(reading.split) : undefined;
    // A series value of pairs is hidden while every pair of it is.
    const paired = series[0]?.pair ? (mark.identity?.values ?? []) : undefined;
    const hides =
      split &&
      [...split.dictionary, null].map((name) =>
        paired
          ? paired.every((field) => !shown(seriesKey(id, { field, value: name })))
          : !shown(seriesKey(id, name)),
      );
    const hidden = !split && series.length > 0 && !series.some((s) => shown(s.key));
    const byValue = hiddenRows(visibility, id, table);
    const codes = fields.map((field) => table.categories(field).codes);
    const missing = new Uint32Array(fields.length);
    for (let k = 0; k < length && !hidden; k++) {
      const row = rows.positions ? rows.positions[k]! : k;
      const code = split ? split.codes[row]! : 0;
      // A split lost before any panel is accounted for once by the union.
      if (positionOnly && code < 0 && !keeps(table, reading.split!)) continue;
      const off = hides?.[code < 0 ? hides.length - 1 : code];
      if (inSeries[row] || (drawn && !drawn(row)) || off || byValue?.(row)) continue;
      const at = codes.findIndex((field) => field[row]! < 0);
      if (at >= 0) missing[at]!++;
    }
    fields.forEach((field, at) => {
      tally.add("missing-category", "row", missing[at]!, field);
    });
  }
  const read = series.filter((s) => shown(s.key));
  facet?.lost(
    table,
    (each) => {
      for (const s of seriesOfRows(read, reading.wide)) {
        const kept = s.features?.shown?.(s) ?? s;
        for (let k = 0; k < kept.length; k++) each(kept.rows ? kept.rows[k]! : k);
      }
    },
    tally,
    keeps,
    // A band's field is tested first, as above.
    missingBand,
  );
}

/** A series mark the last scene drew in a panel: its series' parts there, and its frame. */
interface PanelMark {
  mark: Mark;
  frame: Frame;
  series: readonly Series[];
}

/** What the marks left out and their series' facts (see `ChartModel.omissions`), and what they were read at. */
interface Tallied {
  key: string;
  tallies: Map<ChartMark, Tally>;
  facts: Map<string, SeriesFacts>;
  /** The first mark drawing rows over others at one place (`Mark.overlapping`): the first such row, and how many. */
  over: { mark: Mark; row: number; count: number } | undefined;
}

/** What the omission caption read the marks left out: its sentences and counts, read `at`. */
interface CaptionRead {
  at: number;
  sentences: string[];
  marks: MarkOmissions[];
  /** The sentences of `omittedLayers`, which end `sentences`. */
  layers: string[];
}

/** A panel of the last scene and what inspects it. */
interface PanelView extends Omit<DrawnPanel, "x" | "y" | "primary"> {
  inspector: Inspector;
}

/** An axis of a panel of the last scene. */
export interface DrawnAxis {
  /**
   * Its scale and ticks. Value transitions plan ticks from them for the
   * domains between two scenes.
   */
  readonly plan: AxisPlan;
  /**
   * Names the instance of its scale the panel shares with others, and its
   * viewport: "" when every panel does.
   */
  readonly group: string;
  /** How tooltips write its values. */
  readonly format: Formatter;
}

/**
 * A panel's axes by their scale's name, in reading order: "x", then the
 * value axes it draws along, the left y ("y", where a mark is on it or
 * none is on another), the right one ("yRight"), and those of `yAxes`.
 */
export type DrawnAxes = ReadonlyMap<string, DrawnAxis>;

/**
 * A value axis of a scene: y's, or another the chart's marks place values
 * on (yRight's, or one of `yAxes`).
 */
interface ValueAxis {
  /** Its scale's name. */
  readonly axis: string;
  /** Whether it is on the plots' right. */
  readonly right: boolean;
  readonly options: ChartAxisOptions | undefined;
  /** Where messages say one of `yAxes` is set. */
  readonly path?: string | undefined;
  /** Which panels draw along it. */
  readonly drawsIn: readonly boolean[];
}

/** A value axis planned: its instances, and each panel's plan of it. */
interface PlannedAxis extends Pick<ValueAxis, "axis" | "drawsIn"> {
  /** The panels sharing each instance; undefined where every panel shares one. */
  readonly groups: ScaleGroups | undefined;
  /** Each panel's instance, and each instance's name and context. */
  readonly groupOf: readonly number[];
  readonly keys: readonly string[];
  readonly contexts: readonly AxisContext[];
  readonly plans: readonly AxisPlan[];
  /** Instances whose panels show nothing along it. */
  readonly empty: ReadonlySet<number>;
  /** Whether every panel that may labels its own, and which panels do. */
  readonly own: boolean;
  readonly labeled: boolean[];
  /** Whether panel `i`'s instance shows categories. */
  banded(i: number): boolean;
}

/**
 * What a y extent reads: marks' series, within an x range (and its breaks):
 * the x data window, before padding and offsets, which move what is drawn
 * rather than what fits.
 */
interface YPart {
  marks: readonly MarkSeries[];
  x0: number;
  x1: number;
  breaks?: AxisBreaks | undefined;
}

/** A panel of the last scene, as the browser runtime reads it. */
export interface DrawnPanel {
  /**
   * The facet value; with row and column facets, both as a JSON array;
   * "" without facets.
   */
  key: string;
  /** The panel's facet values for people: "North", or "North, A" in a grid. */
  label: string;
  plot: Rect;
  /** An inset's box over the panels drawn before it, which the pointer reaches it in. */
  cover?: Rect | undefined;
  /** With insets over it, the parts of its plot they leave visible, which brushes are cut to. */
  visible?: readonly Rect[] | undefined;
  axes: DrawnAxes;
  /** The instance of y it shares, whether or not it draws along y. */
  yGroup: string;
  /** Its first value axis, which its cursor's and brush's y are on. */
  primary: string;
  /** The scales of x and of its first value axis. */
  x: PositionScale;
  y: PositionScale;
  /** The value axis its horizontal grid lines follow, if any. */
  grid: string | undefined;
  /**
   * With axes the guides list: the panel's automatic axes, and its axes as
   * the guides change and add to automatic ones planned otherwise (as
   * value transitions plan them for the domains between two scenes).
   */
  listed?: MovingAxes | undefined;
}

/**
 * What a chart shows when zoomed: the visible x range, and the left and
 * right y axes' ranges, each ascending (axes with a reversed domain show
 * them reversed), and null for an axis that is not zoomed, which shows its
 * configured domain or its data.
 */
export interface Viewport {
  x: readonly [number, number] | null;
  y: readonly [number, number] | null;
  yRight: readonly [number, number] | null;
  /** The value axes of `yAxes` drawn, by name: only where there are any. */
  yAxes?: { readonly [name: string]: readonly [number, number] | null } | undefined;
}

/**
 * What `setViewport` takes: ranges of some scales (of `yAxes`' by name,
 * those left out keeping theirs), an x range alone as a pair, or null for none.
 */
export type ViewChange = Partial<Viewport> | readonly [number, number] | null;

/**
 * One instance of a position scale: the panels sharing one domain, and one
 * view, along it (see the `scope` of the chart's `x`, `y`, and `yRight`).
 * A map's or network's plane is an instance of x and one of y, which the
 * panels drawing it share.
 */
export interface ScaleInstance {
  /** The scale: "x", the left or right y axis' ("y", "yRight"), or one of `yAxes` by name. */
  readonly scale: string;
  /**
   * Names the instance among the scale's: the same in each of its panels
   * (`AxisInfo.instance`), and another for each other instance of the scale
   * (another scale's may be the same: an instance is its scale and its
   * name). The instance every panel shares stays one as panels come and
   * go; one of panels sharing a scale by row, column, or panel is another
   * once its panels change, or its categories do. Opaque: compare it,
   * never read it; not kept across mounts.
   */
  readonly instance: string;
  /** Its type as last drawn: a plane's axes are "linear". */
  readonly type: AxisType;
  /** On a category axis, its categories in band index order (as `AxisInfo.categories`). */
  readonly categories?: readonly (string | null)[] | undefined;
  /** The keys of the panels drawing with it, in reading order; panels without the axis are not among them. */
  readonly panels: readonly string[];
}

/** A scale instance's view after a change: ascending, or null where it is fitted (its domain or its data). */
export interface ScaleView extends ScaleInstance {
  readonly view: readonly [number, number] | null;
}

/** A panel's whole view after a change, and the type of each axis it has then. */
export interface PanelViewport extends Readonly<Viewport> {
  readonly panel: string;
  readonly types: Readonly<Partial<Record<ScaleName, AxisType>>> & {
    /** Those of `yAxes`, by name, where the panel draws any. */
    readonly yAxes?: { readonly [name: string]: AxisType } | undefined;
  };
}

/**
 * One change of view, committed whole before any listener hears of it:
 * the scale instances it changed and every panel drawing one of them. A
 * change a listener makes is the next one, reported once this one has
 * reached every listener, so listeners hear each change, in order. An
 * instance with a view that is no longer drawn (its panels gone, or
 * sharing scales otherwise) is reported fitted (`view` null) with the
 * panels it had, of which those no longer drawn have no view in `views`.
 * The chart reports it with its revision (`ViewportEvent`).
 */
export interface ViewReport {
  /** Counts the chart's changes of view from 0: one per change, none for calls refused or changing nothing. */
  readonly viewRevision: number;
  readonly cause: ChangeCause;
  /**
   * The panel the change was made in: a gesture's, a call's `panel`, or
   * that of the sync channel it came on; absent for changes naming none
   * (`setViewport` without a panel, data, options).
   */
  readonly panel?: string;
  /**
   * Each instance whose view changed, once: by scale (x, y, yRight, then
   * those of `yAxes` in its order), then by its first panel.
   */
  readonly scales: readonly ScaleView[];
  /** Each panel still drawing one of them, once, in reading order, with its whole view now. */
  readonly views: readonly PanelViewport[];
}

/**
 * What changed a view: a drag or pinch ("pointer"), the wheel, a key, the
 * application (`setViewport`), a synced chart, the chart's data, or its options.
 */
export type ChangeCause = "pointer" | "wheel" | "keyboard" | "api" | "sync" | "data" | "options";

/** Floors a scene refused: the margins asked along an axis, the plot they leave, and which way. */
type Refusal = readonly [asked: number, plot: number, along: "wide" | "tall"];
/** No floors: what a chart lays out with once it refuses its group's. */
const NO_FLOORS: readonly number[] = Object.freeze([0, 0, 0, 0]);
/** The value axes of `yAxes` of a chart with none, which its scenes share rather than allocate. */
const NO_AXES: readonly never[] = Object.freeze([]);

const sharedAxis = (name: string) => name === "left" || name === "right";

/** Whether `error` says that what the chart must draw does not fit its size. */
const failed = (error: unknown) => error instanceof ChartError && error.code === "layout-failed";

/** The position scales, in the order events list their instances. */
export const SCALES = ["x", "y", "yRight"] as const;

/** A view to set on an instance of a scale (see `ChartModel.viewChanges`). */
export type ViewSet = readonly [string, string, readonly [number, number] | null];

/** A scale as messages name it. */
const axisName = (scale: string) =>
  scale === "yRight" ? "right y" : scale === "x" || scale === "y" ? scale : JSON.stringify(scale);

/** The scale and instance a `viewKey` names. */
function splitKey(key: string): [string, string] {
  if (key[0] === "[") return JSON.parse(key);
  const at = key.indexOf(" ");
  return [key.slice(0, at), key.slice(at + 1)];
}

/**
 * An axis' ascending range drawn while a change of view plays, and with
 * padding, the range inside it its ticks are chosen in (`AxisPlan.within`).
 */
export interface DrawnRange {
  readonly range: readonly [number, number];
  readonly ticks?: readonly [number, number] | undefined;
}

/** The ranges of a chart's axes while a change of view plays, by scale: none for category axes. */
export type ViewDomains = ReadonlyMap<string, DrawnRange>;

/**
 * Where a continuous axis' range comes from: fitted to its data (rounded,
 * and padded), set (a domain or a view asked for, padded only as its
 * settings ask), or drawn already (a change of view playing, or a
 * navigator's rail around plots' ranges), shown as it is.
 */
export type RangeSource = "fit" | "set" | "drawn";

export type {
  AxisInspection,
  InspectedCoverage,
  InspectedPoint,
  InspectedTotal,
  Inspection,
  InspectionMode,
  ItemInspection,
} from "./inspect.ts";

/**
 * Raster pixels per CSS pixel in static SVG and PDF, which are zoomed,
 * printed, and rasterized larger (Python's PNG export at twice the size).
 */
export const STATIC_RASTER_RATIO = 2;

export class ChartModel {
  /** The configuration as given, and as the model reads it (see `CompiledGuides.config`). */
  #source!: ChartConfig;
  #config!: ChartConfig;
  /** What plans guides beyond the default, when the chart has it; and its plan of the configuration. */
  #guides: GuideCompiler | undefined;
  #compiled: CompiledGuides | undefined;
  /** Its field displays, where the model reads them itself (fields/plain.ts), and what its axes take from them. */
  #plain: ChartFields | undefined;
  #axes: ReturnType<typeof fieldAxes> | undefined;
  /** What draws the marks' features (see model/features.ts), when the chart has it, and its compilation. */
  #features: FeatureCompiler | undefined;
  #featured: CompiledFeatures | undefined;
  /** The chart's marks along axes, and its layout marks. */
  #marks: readonly Mark[] = [];
  #layouts: readonly LayoutMark[] = [];
  /** Each mark along axes' index among the chart's marks, which identifies it. */
  #positions: readonly number[] = [];
  /** What layout marks drew in the last scene, for charts with any. */
  #items: ItemViews | undefined;
  /** Every panel of the last scene, in order: with marks along axes, or a layout mark. */
  #all: readonly (ItemPanel & { items: boolean })[] = [];
  #theme!: Theme;
  /** Its guides' and panels' styles over the theme. */
  #styles!: ChartStyles;
  /**
   * What the configuration's colors and fonts (its styles, marks' paints,
   * scales' outputs) read where the chart is shown, as scenes ask for them.
   */
  #readings = new Readings();
  width = 640;
  height = 400;
  pixelRatio = 1;
  /** Pixels per CSS pixel of the images marks draw (heatmaps); see `setSize`. */
  rasterRatio = 1;
  /** Keys of series and identities hidden through the legend, with the identities of series (see HiddenKeys). */
  readonly hidden = new HiddenKeys();
  /**
   * Draws marks with the rows of a selection highlighted: set by a chart
   * bound to selection stores (see row-selection.ts).
   */
  declare highlight: typeof geometryOf | undefined;
  /**
   * Which of a table's rows the selection a chart highlights holds, for
   * layout marks drawing them (maps, trees, networks): set as `highlight` is.
   */
  declare layoutHighlight: Frame["highlighted"];
  /**
   * What a binding through lineage holds of each row of a table layout
   * marks draw (a pie of groups): set as `highlight` is (see
   * model/lineage-kit.ts).
   */
  declare layoutCoverage: LayoutFrame["covered"];
  /** The store channel's membership of a table layout marks draw highlighted: set as `highlight` is. */
  declare layoutMembership: LayoutFrame["membership"];
  /**
   * A point's coverage, for a mark of a table a binding reaches through
   * lineage, and what its text adds: set as `highlight` is.
   */
  declare coverage: InspectionCoverage | undefined;
  /**
   * Draws the chart's own selection of items or series in its marks' looks,
   * and of layout marks' rows, where no store's highlight does: set by a
   * chart once it has loaded what draws them (see `selectionLooks`).
   */
  declare looks: typeof geometryOf | undefined;
  declare layoutLooks: Frame["highlighted"];
  /**
   * The chart's link to the selection stores `rowSelection` binds, while
   * bound: the map and network controls count the rows their lassos
   * select with it (see row-selection.ts).
   */
  declare rowLink: RowLink | undefined;
  /**
   * Writes what marks' tooltips show besides points' names and values
   * (`tooltip.fields`, `content`, `heading`, and readings' `total`) into
   * inspections: given with
   * the compilers, which charts load for marks that have them (see
   * `lacks`) as they draw without them; scenes made after read them.
   */
  writers: TooltipWriters | undefined;
  /** Writes the words the chart says itself, in its `messages`. */
  declare say: Say;
  /** Tells the chart of an option it draws otherwise than asked, drawing on (see `TooltipWriters`); set by a chart. */
  declare report: ((error: Error) => void) | undefined;
  /**
   * Picks the topmost item drawn within reach of a point, of marks `accept`
   * takes: set by a chart once its interaction controller has loaded
   * (model/pick.ts), which clicks selecting rows pick with.
   */
  declare picker:
    | ((x: number, y: number, accept?: (mark: Mark) => boolean) => Picked | undefined)
    | undefined;
  /**
   * The pinned tooltip, which the chart's `pin` and `pinned` reach:
   * set by a chart's interaction controller once it has loaded; until
   * then, `pinning` holds the pin asked for, which it makes as it attaches.
   * `waiting`: a pin asked for waits for a frame to find its place.
   */
  declare pins:
    | {
        pin(at: PinTarget | null, cause: ChangeCause): void;
        readonly pinned: PinTarget | null;
        readonly waiting: boolean;
      }
    | undefined;
  declare pinning: { at: PinTarget | null } | undefined;
  /**
   * Drills panel `panel`'s tree as a click at (x, y) on item `item` (none
   * for a plot), or Enter on it, asks (dom/drill.ts, set while its
   * controls are loaded): the interaction controller calls it in a
   * click's order, before the click is reported.
   */
  declare drills:
    | ((item: string | undefined, panel: string, x: number, y: number, cause: ChangeCause) => void)
    | undefined;
  /**
   * Hears that a tree's drill root is about to change (set while value
   * transitions are loaded, dom/value-transition.ts), so that the change
   * moves from what is drawn.
   */
  declare drilled: (() => void) | undefined;
  /** What instances of the position scales show when zoomed, by scale and instance (`viewKey`). */
  readonly #viewports = new Map<string, readonly [number, number]>();
  /** The instances of the position scales the last scene drew, by `viewKey`. */
  #instances = new Map<string, ScaleInstance>();
  /** Instances with a view that a scene no longer drew, fitted since (see `takeRetired`). */
  #retired: (ScaleInstance & { view: null })[] = [];
  #transition: ViewDomains | null = null;
  readonly #polylines = new Map<string, Polyline>();
  readonly #floats = new Map<string, Float32Array>();
  readonly #doubles = new Map<string, Float64Array>();
  readonly #bytes = new Map<string, Uint8ClampedArray<ArrayBuffer>>();
  readonly #buffers = [this.#polylines, this.#floats, this.#doubles, this.#bytes];
  readonly #used = new Set<string>();
  #labelWidths = new WeakMap<
    readonly string[],
    { measure: MeasureText; widths: Map<string, number> }
  >();
  /** Whether an axis' band labels have been measured. */
  #labeled = false;
  #margins: Margins = { left: 0, right: 0, columnGap: 0 };
  #layoutKey = "";
  /** How x's category names were written last, by the key of the scale's instance. */
  #names: ReadonlyMap<string, NamesFit & Pick<AxisNames, "texts">> = new Map();
  /** Value axes the last scene's width left out, as marks name them. */
  #yielded: readonly string[] = NO_AXES;
  /** Whether the last scene left a legend out that would take more than its share. */
  #omittedLegend = false;
  /** The margins the group asked for when those axes gave way. */
  #yieldedFloors: readonly number[] = NO_FLOORS;
  /**
   * The margins the chart's alignment group asks for, by side (left, right,
   * top, bottom; 0 for sides it does not line up): the chart sets them
   * before a scene (see layout/align.ts).
   */
  alignFloors: readonly number[] | undefined;
  /** Whether a scene being built laid its margins out anew (see `aligned`). */
  #laidAnew = false;
  /** Floors the scene being built found its panels cannot hold (see `aligned`). */
  #refused: Refusal | undefined;
  /**
   * What the last scene laid out with floors took for itself, by side (see
   * `AlignNeeds`), the margins it drew, and the margins and plot size of
   * floors it refused: they leave a plot under 10 pixels, or its panels
   * cannot be placed at them.
   */
  aligned:
    | {
        needs: number[];
        caps: number[];
        fresh: boolean;
        drawn: number[];
        refused: Refusal | undefined;
      }
    | undefined;
  /** The chart's subplots, and their layout as this chart places them (see `PanelLayout.forChart`). */
  #placed: [PanelLayout, PanelLayout] | undefined;
  /** Scenes built so far. */
  #scenes = 0;
  #bands: ChartBands = {};
  /** Splits series into the panels of the chart's facet or subplots. */
  #splitter: { layout: PanelLayout; splitter: ReturnType<PanelLayout["splitter"]> } | undefined;
  /** Each panel of the last scene, for inspection and scales. */
  #views: PanelView[] = [];
  /** What `panels` last returned, and the views it read: read again once they change. */
  #panelList: { views: PanelView[]; panels: readonly DrawnPanel[] } | undefined;
  /** The legend's entries in the last scene, the built-in legend shown or not. */
  #entries: readonly LegendEntry[] = [];
  /** Whether the last scene had facets or subplots, whose inspections name their panel. */
  #namesPanels = false;
  /** Every mark's series in the last scene: those of all panels. */
  #drawn: MarkSeries[] = [];
  /** What the last scene drew of each mark in each panel (see `drawnMarks`). */
  #records: DrawnMark[] = [];
  /** Each series mark the last scene drew in a panel: its series' parts there, and its frame. */
  #panelMarks: readonly PanelMark[] = [];
  /** What the marks left out and their series' facts, as of the data and settings they were read at. */
  #tallied: Tallied | undefined;
  /**
   * The omission caption's room below the plots, as its last layout took
   * it, and where the scene kept it: its left edge, top, and width.
   */
  #caption: { room: number; at: [number, number, number] } = { room: 0, at: [0, 0, 0] };
  /** What the caption last read the marks left out, and of which options. */
  #captionRead: CaptionRead | undefined;
  /**
   * How long, in milliseconds, the omission caption keeps what it last
   * read: a live chart's a second, as its description, so that frames of
   * streaming rows do not each read every row; it reads again as the
   * description is written (`recountCaption`). Otherwise each scene reads.
   */
  captionHold = 0;
  /** Counts scenes begun and disposals: a drawn-mark record is current only until the next. */
  #epoch = 0;
  /**
   * The chart's revision the next scene draws, which its drawn-mark
   * records carry: set by the chart that owns the model.
   */
  revision = 0;
  /**
   * How large what is pressed should be, in CSS pixels, where the page's
   * primary pointer is a finger (`TOUCH_SIZE`); 0 elsewhere, and in static
   * output. Set by the chart that owns the model, before each scene.
   */
  touch = 0;
  /** Every mark's series before facets split them, for legends and summaries. */
  #base: MarkSeries[] | undefined;
  /** The mark of each series of `#base`, by key, once one is asked for (see `markOf`). */
  #owners: Map<string, Mark> | undefined;
  /** The last scene's legends of color scales, sizes, and shapes. */
  #legendParts: readonly LegendPart[] = [];
  /** What the last scene's legends say of entries that explain rather than toggle (see `PlacedLegend.notes`). */
  #legendNotes: readonly string[] = [];
  /** Layout marks' entries, for swatches of their looks beside series' (see `#listItems`). */
  #also: LegendEntry[] = [];
  /** Palette slot per identity (or series) key, assigned on first appearance and kept. */
  #slots = new Map<string, number>();
  /**
   * The category fields palette slots go by, by their identity keys'
   * prefix: each contributing table's dictionary, in the order marks read
   * them, and how much of it has slots.
   */
  #dictionaries = new Map<string, SlotField[]>();
  /**
   * What each of the configuration's marks' series stand for (see
   * model/identity.ts): the prefix of their identity keys, by index.
   */
  #scopes: (string | undefined)[] = [];
  /** By mark, as `#scopes`: what the pairs of marks of value fields split by a series field stand for. */
  #pairings: (Pairing | undefined)[] = [];
  /** The names the configuration gave tables without names of their own (see model/identity.ts). */
  #unnamed: ReadonlyMap<Table, TableName> | undefined;
  /** Whether two of its tables would take one name, which the feature compiler settles. */
  #clash = false;
  /** Two fields of times on different clocks, which a chart giving no `timeZone` draws in UTC: for it to tell of. */
  mixedClocks: readonly FieldClock[] | undefined;

  /**
   * `page` resolves themes that follow the page: "auto" and CSS variables.
   * Of `compilers`, the guide compiler plans guides beyond the default: a
   * configuration that needs it (see `needsGuides`) draws as it asks only
   * with it. The feature compiler draws the marks' features: a
   * configuration that needs it (see `needsFeatures`) draws no scene
   * without it, nor one that gives field displays without the display code
   * (`LOADED`).
   */
  constructor(config: ChartConfig, page?: ThemeEnvironment, compilers: Compilers = []) {
    const [guides, features, , writers] = compilers;
    this.#guides = guides;
    this.#features = features;
    this.writers = writers;
    this.#configure(config, page);
  }

  /**
   * Takes `config`, read as the model reads it (`scales` merged into the
   * short forms, and as the guide compiler plans it, when the chart has
   * it), and its theme and styles in `page`, once all of them are checked.
   */
  #configure(config: ChartConfig, page: ThemeEnvironment | undefined): void {
    // Displays of no field are none.
    if (config.fields && typeof config.fields === "object" && !Object.keys(config.fields).length)
      config = { ...config, fields: undefined };
    const plain = plainFields(config);
    config = plainAxes(
      config,
      (field) => labelOf(field, tableOf(config, field), plain),
      !config.fields || !!plain,
    );
    const source = config;
    const { scales } = config;
    if (scales) {
      config = { ...config };
      for (const name of ["x", "y", "yRight"] as const)
        if (scales[name])
          (config as Record<typeof name, ChartAxisOptions | undefined>)[name] = {
            ...config[name],
            ...scales[name],
          };
    }
    const { timeZone = clockOf(config.marks).zone } = config;
    config = {
      ...config,
      timeZone,
      marks: config.marks.map((mark) => (mark as Mark).onClock?.(timeZone, config) ?? mark),
    };
    // Without the display code, the guide compiler would write no displays,
    // which the model then does (a chart needing both waits, see `lacks`).
    const compiled = plain && !LOADED[2] ? undefined : this.#guides?.compile(config);
    const read = compiled?.config ?? config;
    const [marks, layouts, positions] = validate(read);
    // What series stand for (see model/identity.ts): a category field's
    // values, by its name, whose slots follow every table reading it, in the
    // order marks read them; value fields, by their tables' names.
    const dictionaries = new Map<string, SlotField[]>();
    const fieldScope = (table: Table, field: string, at: number) => {
      const prefix = prefixOf({ field });
      if (table.has(field) && table.kind(field) === "category") {
        const fields = dictionaries.get(prefix) ?? [];
        const found = fields.find((f) => f.table === table);
        // What had slots keeps them: a table's dictionary is followed on.
        if (!found)
          fields.push({
            ...(this.#dictionaries.get(prefix)?.find((f) => f.table === table) ?? {
              table,
              field,
              count: 0,
            }),
            at,
          });
        else found.at = Math.min(found.at, at);
        dictionaries.set(prefix, fields);
      }
      return prefix;
    };
    const tables = read.marks.map((mark) => {
      const { identity } = mark as Mark;
      // A layout mark's items may stand for values of another of its tables (a network's nodes).
      const table = (identity as { table?: Table } | undefined)?.table ?? (mark as Mark).table;
      return identity && (identity.field === undefined || identity.pairs) && table
        ? rootOf(table, identity.values)
        : undefined;
    });
    const places = read.marks.map((mark, index) => mark.spec.id ?? index);
    // Where two would take one name, the feature compiler names them.
    const named =
      simpleNames(tables, places, this.#unnamed) ??
      this.#features?.names(tables, places, this.#unnamed);
    // Pairs of value fields and series values stand for their pairs, or a part of them.
    const pairings: (Pairing | undefined)[] = [];
    const scopes = read.marks.map((mark, index) => {
      const { identity, table } = mark as Mark & { identity?: { table?: Table } };
      if (!identity) return undefined;
      const name = named?.[index];
      if (identity.field === undefined) return name && prefixOf({ table: name });
      const series = fieldScope(identity.table ?? table!, identity.field, index);
      if (!identity.pairs) return series;
      if (!name) return undefined;
      const pairing = {
        ...identity.pairs,
        pair: prefixOf({ table: name, field: identity.field }),
        field: prefixOf({ table: name }),
        series,
      };
      pairings[index] = pairing;
      return pairing.color === "pair"
        ? pairing.pair
        : pairing.color === "field"
          ? pairing.field
          : series;
    });
    const featured =
      plain && named && !needsFeatures(config, plain)
        ? plainFeatures(marks, plain)
        : this.#features?.compile(read, marks, this.#featured, {
            scopes: positions.map((i) => scopes[i]),
            positions,
            field: fieldScope,
          });
    // Tables give their values slots in the order marks read them.
    for (const fields of dictionaries.values()) fields.sort((a, b) => a.at - b.at);
    const theme = resolveTheme(read.theme, page);
    // Nothing is kept of a configuration refused, so the last scene stays valid.
    if (named) {
      const unnamed = new Map<Table, TableName>();
      for (const [i, table] of tables.entries())
        if (table && table.name === undefined) unnamed.set(table, named[i]!);
      this.#unnamed = unnamed;
    }
    this.#clash = !named;
    this.#plain = plain;
    this.#axes = plain && !compiled ? fieldAxes(marks, plain) : undefined;
    this.#source = source;
    this.#compiled = compiled;
    for (const layout of layouts) {
      const { type, panel } = layout.spec;
      const last = this.#layouts.find(({ spec }) => spec.type === type && spec.panel === panel);
      if (last) layout.resume?.(last);
    }
    [this.#marks, this.#layouts, this.#positions, this.#featured, this.#scopes, this.#pairings] = [
      marks,
      layouts,
      positions,
      featured,
      scopes,
      pairings,
    ];
    this.#config = read;
    useMarks(read.marks);
    this.say = sayIn(read.messages, read.locale);
    // What was counted of the options before is let go of, with their tables.
    this.#tallied = undefined;
    this.#captionRead = undefined;
    this.#placing = marks.some((mark) => mark.roomPlaced);
    // Rooms labels placed as drawn took are kept for the next layout to
    // start from (see `#sceneOf`), unless no mark places labels now.
    if (!this.#placing) {
      this.#placedRooms.clear();
      this.#placedLast.clear();
    }
    this.#dictionaries = dictionaries;
    // What was read of the page is read again: an update follows changes there.
    if (page) this.#readings = this.#readings.again(page);
    this.#style(theme);
  }

  /**
   * Which of the guide compiler, the feature compiler, the display code,
   * and the tooltip writers (for marks with a `tooltip`: fields, content,
   * a heading, or a total) the configuration needs and the model lacks.
   */
  lacks(): [boolean, boolean, boolean, boolean] {
    const config = this.#source;
    const marks = needsFeatures(config, this.#plain);
    const features = marks > 0 || this.#clash;
    // Panels' own visibility, and marks hidden whole or rows by value, show
    // on legends as the guide compiler lists them.
    const guides =
      needsGuides(config, this.#plain) ||
      this.hidden.panels.size > 0 ||
      [...this.hidden].some((key) => key.startsWith('{"mark":'));
    return [
      !this.#guides && guides,
      !this.#features && features,
      // Both compilers read displays through the display code.
      !LOADED[2] && (marks > 1 || (!!config.fields && (guides || features))),
      // A mark's tooltip shows fields, content, a heading, or a total.
      !this.writers && config.marks.some(({ spec }) => spec.tooltip || spec.nodeTooltip),
    ];
  }

  /** A scene's tooltip writer in `locale` and `zone`, writing times as `times` does (see `TooltipWriters`). */
  #writer(locale: string | undefined, zone: TimeZone, times?: Formatter) {
    return this.writers?.(locale, zone, GUIDE_KIT, this.say, this.#featured, this.report, times);
  }

  /**
   * Plans guides and draws features with `compilers` from now on (each
   * when given), resolving styles in `page`; throws for what they refuse of
   * the configuration.
   */
  use([guides, features, , writers]: Compilers, page?: ThemeEnvironment): void {
    this.#guides ||= guides;
    this.#features ||= features;
    this.writers ||= writers;
    this.#configure(this.#source, page);
  }

  /**
   * Takes the theme, and the guides' and panels' styles over it, whose
   * colors and fonts are read as scenes ask for them.
   */
  #style(theme: Theme): void {
    this.#theme = theme;
    this.#styles = chartStyles(theme, this.#config, this.#readings);
    this.#layoutKey = "";
  }

  get config(): ChartConfig {
    return this.#config;
  }

  /** The layout marks the chart draws: a map's layers joined into one. */
  get layouts(): readonly LayoutMark[] {
    return this.#layouts;
  }

  get theme(): Theme {
    return this.#theme;
  }

  /**
   * Resolves the theme, and the colors and fonts the chart read of the page,
   * again; whether they changed.
   */
  refreshTheme(page: ThemeEnvironment): boolean {
    const theme = resolveTheme(this.#config.theme, page);
    const readings = this.#readings.again(page);
    const same = theme === this.#theme || JSON.stringify(theme) === JSON.stringify(this.#theme);
    if (same && readings === this.#readings) return false;
    this.#readings = readings;
    this.#style(theme);
    return true;
  }

  /** Reads the colors the configuration gives, as renderers read them (see `Readings`). */
  get paint(): PaintReader {
    return this.#readings.color;
  }

  /** Whether the colors and fonts the chart has read depend on the page, which then may change them. */
  get readsPage(): boolean {
    return this.#readings.readsPage;
  }

  /** Lets the next scene lay its margins out afresh, as when text measures differently. */
  relayout(): void {
    this.#layoutKey = "";
  }

  update(config: ChartConfig, page?: ThemeEnvironment): void {
    this.#configure(config, page);
    // Series join their legend groups again as they are resolved.
    this.hidden.groups.clear();
    // Views stay inside limits that changed; those of instances no longer
    // drawn go with the next scene (see `takeRetired`).
    for (const [key, view] of this.#viewports) {
      const [scale, instance] = splitKey(key);
      const shown = this.#limit(view, scale, instance);
      if (shown !== view) this.#viewports.set(key, shown!);
    }
  }

  /** A copy of the camera of the targeted 3D state; multiple cameras require a panel. */
  getCamera(panel?: string): Camera | undefined {
    return this.items?.camera(panel);
  }

  /** Sets a 3D state's camera, reported with `revision`, the chart's count with it. */
  setCamera(camera: CameraSpec | null, panel?: string, revision?: number): boolean {
    const items = this.items;
    if (!items) throw new Error("setCamera: no 3D camera; add a 3D mark");
    return items.setCamera(camera, panel, revision);
  }

  /**
   * The chart's size in CSS pixels and the device pixels per CSS pixel.
   * Images marks draw have `rasterRatio` pixels per CSS pixel: by default the
   * device's, and more for static output (STATIC_RASTER_RATIO).
   */
  setSize(
    width: number,
    height: number,
    pixelRatio = this.pixelRatio,
    rasterRatio = pixelRatio,
  ): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;
    this.rasterRatio = rasterRatio;
  }

  /** The view of instance `instance` of scale `scale` (see `ScaleInstance`): ascending, or null when fitted. */
  viewOf(scale: string, instance: string): readonly [number, number] | null {
    return this.#viewports.get(viewKey(scale, instance)) ?? null;
  }

  /**
   * Shows a range on an instance of a scale, kept inside its limits (see
   * `#limit`), or with null fits it to its data or its domain.
   */
  setView(scale: string, instance: string, view: readonly [number, number] | null): void {
    const shown = this.#limit(range(view), scale, instance);
    if (shown) this.#viewports.set(viewKey(scale, instance), shown);
    else this.#viewports.delete(viewKey(scale, instance));
  }

  /** Every view set, by scale and instance (`viewKey`): what a change of view is compared with. */
  views(): Map<string, readonly [number, number]> {
    return new Map(this.#viewports);
  }

  /** The instances of the position scales the last scene drew, by scale and instance (`viewKey`). */
  get instances(): ReadonlyMap<string, ScaleInstance> {
    return this.#instances;
  }

  /**
   * The instance `key` names (see `viewKey`) as the last scene drew it;
   * before one drew it, as the chart's options give it, in no panels.
   */
  instance(key: string): ScaleInstance {
    const [scale, instance] = splitKey(key);
    return (
      this.#instances.get(key) ?? {
        scale,
        instance,
        type: this.#settingsOf(scale)?.type ?? "linear",
        panels: [],
      }
    );
  }

  /** The instances with a view that the last scene no longer drew, fitted since, planes' too; asked once. */
  takeRetired(): (ScaleInstance & { view: null })[] {
    const retired = [...this.#retired, ...(this.#items?.takeRetired() ?? [])];
    this.#retired = [];
    return retired;
  }

  /**
   * The views `Chart.setViewport` sets, checked whole before any is set:
   * each scale given (`x`, `y`, `yRight`, those of `yAxes` by name; a pair
   * is x) on its instance in panel `panel`, which panels sharing it
   * follow, or without a panel on the one instance it has, or the one
   * every panel shares; null fits it (without a panel, every instance of
   * it), and null alone every instance. Throws as `instanceOf` does (for a
   * value axis of `yAxes` named, even to fit it), and for ranges on categories.
   */
  viewChanges(view: ViewChange, panel?: string): ViewSet[] {
    const change = (Array.isArray(view) ? { x: view } : view) as Partial<Viewport> | null;
    const changes: ViewSet[] = [];
    const take = (
      scale: string,
      range: readonly [number, number] | null | undefined,
      named = !isScaleName(scale),
    ) => {
      if (range === undefined) return;
      if (range === null && panel === undefined) {
        if (named) this.instanceOf(scale, panel, "setViewport", false);
        for (const key of this.#viewports.keys()) {
          const [of, instance] = splitKey(key);
          if (of === scale) changes.push([scale, instance, null]);
        }
        return;
      }
      // A range needs the axis; fitting one a panel does not draw changes nothing.
      const instance = this.instanceOf(scale, panel, "setViewport", range !== null);
      if (instance === undefined) return;
      if (range && this.#instances.get(viewKey(scale, instance))?.type === "band")
        throw new ChartError({
          code: "unsupported",
          path: scale,
          panel,
          message: `setViewport ${scale}: the ${axisName(scale)} axis shows categories, which do not zoom; drop ${scale}`,
        });
      changes.push([scale, instance, range]);
    };
    for (const scale of SCALES) take(scale, change ? change[scale] : null);
    const named = change ? change.yAxes : undefined;
    // Null alone fits the views of `yAxes` too; their names, those given.
    if (!change) for (const { name } of this.#config.yAxes ?? []) take(name, null, false);
    else if (named) for (const name of Object.keys(named)) take(name, named[name]);
    return changes;
  }

  /** Sets views `viewChanges` checked. */
  applyViews(changes: readonly ViewSet[]): void {
    for (const [scale, instance, range] of changes) this.setView(scale, instance, range);
  }

  /**
   * What panel `panel` shows along each scale (see `setViewport`); without
   * a panel, along each scale it has one instance of, or one every panel
   * shares, and null along the others. The value axes of `yAxes` it draws
   * along (any panel, without one), by name, where there are any.
   */
  getViewport(panel?: string): Viewport {
    const view = (scale: string) => {
      const instance = this.instanceOf(scale, panel, "getViewport", false);
      return instance === undefined ? null : this.viewOf(scale, instance);
    };
    const shown: Viewport = { x: view("x"), y: view("y"), yRight: view("yRight") };
    const named = this.#config.yAxes?.filter(({ name }) => this.#draws(name, panel));
    if (named?.length)
      shown.yAxes = Object.fromEntries(named.map(({ name }) => [name, view(name)]));
    return shown;
  }

  /**
   * Whether panel `panel` (without one, any panel) of the last scene draws
   * along the axis of scale `name`; before one, whether a mark is on that
   * value axis.
   */
  #draws(name: string, panel: string | undefined): boolean {
    const views = this.#views;
    return views.length
      ? views.some(({ key, axes }) => (panel === undefined || key === panel) && axes.has(name))
      : this.#marks.some((mark) => scaleOf(mark) === name);
  }

  /**
   * Where a y view synced charts share on panel `panel` lands before a
   * scene says (see `PanelLayout.syncedY`); undefined without facets or
   * subplots, whose one panel either reads views from the model or, drawn
   * by a layout mark, has no y axis.
   */
  syncedY(panel: string | undefined): "y" | "yRight" | undefined {
    return this.#panels?.syncedY(panel, this.#marks, this.#config);
  }

  /**
   * The instance of scale `scale` that panel `panel` of the last scene
   * draws with (see `instanceIn`), undefined when it has no such axis.
   * Throws, naming `where`, for a panel the chart does not have, and where
   * an instance is `needed`, for none. A chart of one panel, "", has the
   * one instance of each scale it has an axis of.
   */
  instanceOf(
    scale: string,
    panel: string | undefined,
    where: string,
    needed = true,
  ): string | undefined {
    // A value axis of `yAxes` is named only as it declares it.
    const builtin = isScaleName(scale);
    if (!builtin && !this.#config.yAxes?.some(({ name }) => name === scale))
      throw new ChartError({
        code: "unknown-reference",
        path: `yAxes[${JSON.stringify(scale)}]`,
        panel,
        message: `${where} yAxes: the chart has no value axis ${JSON.stringify(scale)}; name one of its yAxes`,
      });
    const layout = this.#panels;
    if (layout)
      return layout.instanceOf(
        this.#views,
        this.#all,
        this.#instances.values(),
        scale,
        panel,
        where,
        needed,
      );
    if (panel !== undefined && panel !== "")
      throw new ChartError({
        code: "unknown-reference",
        path: "panel",
        panel,
        message: `${where}: no panel ${JSON.stringify(panel)} in a chart without panels; drop panel`,
      });
    const [view] = this.#views;
    // Before a first scene, the axes the options give; a chart of a layout
    // mark (a pie, a 3D chart) has none.
    if (!this.#layouts.length && ((builtin && !view) || this.#draws(scale, undefined))) return "";
    if (needed)
      throw new ChartError({
        code: "unknown-reference",
        path: builtin ? scale : `yAxes[${JSON.stringify(scale)}]`,
        message: builtin
          ? `${where} ${scale}: the chart has no ${axisName(scale)} axis; drop ${scale}`
          : `${where} yAxes ${JSON.stringify(scale)}: no mark is drawn on it; drop it`,
      });
    return undefined;
  }

  /**
   * The interaction settings of panel `key`: a subplot's own
   * (`PanelSpec.interaction`) over the chart's, one by one, but its limits
   * per scale; the chart's for other panels and without a key.
   */
  interactionOf(key: string | undefined): InteractionConfig | undefined {
    const { interaction, panels } = this.#config;
    return key === undefined || !panels ? interaction : panels.interactionOf(interaction, key);
  }

  /**
   * How far the views of an instance of a scale may go, and when they near
   * their ends (`interaction.limits`): as its first panel sets them (panels
   * sharing an instance agree, see `Panels.check`).
   */
  limitsOf(scale: string, instance: string): ScaleLimitsSpec | undefined {
    const first = this.#instances.get(viewKey(scale, instance))?.panels[0];
    const limits = this.interactionOf(first)?.limits;
    if (isScaleName(scale)) return limits?.[scale];
    const named = limits?.yAxes;
    return named && Object.hasOwn(named, scale) ? named[scale] : undefined;
  }

  /**
   * A view of instance `instance` of scale `name`, ascending, kept inside
   * its extent (see `limitsOf`): moved inside, keeping its span, where it
   * fits, and the extent where it does not; on log axes by ratios, where
   * ends that are not positive bound nothing.
   */
  #limit<View extends readonly [number, number]>(
    view: View | null,
    name: string,
    instance: string,
  ): View | [number, number] | null {
    const extent = this.limitsOf(name, instance)?.extent;
    if (!view || !extent) return view;
    // The type the options give (its first panel's own, else the chart's),
    // else as last drawn.
    const drawn = this.#instances.get(viewKey(name, instance));
    const type =
      this.#config.panels?.typeOf(drawn?.panels[0], name) ?? this.#settingsOf(name)?.type;
    const log = (type ?? drawn?.type) === "log";
    const to = log ? Math.log : Number;
    const from = log ? Math.exp : Number;
    const [lo, hi] = extent;
    const low = lo === null || (log && lo <= 0) ? -Infinity : to(lo);
    const high = hi === null || (log && hi <= 0) ? Infinity : to(hi);
    const [a, b] = [to(view[0]), to(view[1])];
    const span = b - a;
    if (span >= high - low) return [lo!, hi!];
    if (a < low) return [lo!, from(low + span)];
    if (b > high) return [from(high - span), hi!];
    return view;
  }

  /**
   * Draws these ranges in place of the viewports and fitted domains while a
   * change of view plays: as they are, not rounded, and not reported as the
   * viewport. Null ends it.
   */
  setTransitionDomains(domains: ViewDomains | null): void {
    this.#transition = domains;
  }

  /**
   * Which of the chart's panels share a scale (see `PanelLayout.scopes`):
   * all of them without panels; a value axis of `yAxes` as its `scope`
   * says, else as y.
   */
  #scope(axis: string): ScaleScope {
    const scopes = this.#panels?.scopes(this.#config);
    if (!scopes) return "chart";
    if (isScaleName(axis)) return scopes[axis];
    return this.#config.yAxes?.find(({ name }) => name === axis)?.scope ?? scopes.y;
  }

  /** The settings of position scale `scale`: x's, y's, yRight's, or one of `yAxes`. */
  #settingsOf(scale: string): Pick<AxisSpec, "type"> | undefined {
    const config = this.#config;
    return isScaleName(scale) ? config[scale] : config.yAxes?.find(({ name }) => name === scale);
  }

  /** What lays the chart out in panels, if anything does. */
  get #panels(): PanelLayout | undefined {
    const { facet, panels } = this.#config;
    const layout: PanelLayout | undefined = facet ?? panels;
    // What a chart's panels placed goes with them.
    if (!layout) this.#placed = undefined;
    else if (this.#placed?.[0] !== layout) this.#placed = [layout, layout.forChart()];
    return this.#placed?.[1];
  }

  /** An axis' context, with how the guide compiler plans its ticks where it does. */
  #axisContext(context: AxisContext, scale: string, panel?: number): AxisContext {
    if (!this.#axes) return this.#compiled?.context(context, scale, panel) ?? context;
    const shown = this.#axes(context, scale);
    // An axis' own tooltipFormat goes over its fields' formats (see `ShownField.over`);
    // the one it takes from its fields writes no shares (`stackInspection`).
    return shown.spec?.tooltipFormat
      ? {
          ...shown,
          formatValue: Object.assign(valueFormatter(shown, String).bind(null), {
            own: !!context.spec?.tooltipFormat,
          }),
        }
      : shown;
  }

  #context(): BandContext {
    return {
      zone: this.#config.timeZone!,
      weekStart: this.#config.weekStart ?? "mon",
      locale: this.#config.locale,
      theme: this.#theme,
      paint: this.#readings.color,
      features: this.#featured,
      breaks: this.#xBreaks("time", this.#config.timeZone!),
      log: (axis, panel) => this.#onLog(axis, panel),
    };
  }

  /**
   * Whether `axis` is logarithmic in subplot `panel` (the chart, without
   * subplots), as the options set it: for a mark of every panel, as its
   * panels agree, in the first.
   */
  #onLog(axis: "x" | "y", panel: string | undefined): boolean {
    const { panels } = this.#config;
    const key = panel === "*" ? panels?.list[0]?.id : panel;
    return (panels?.typeOf(key, axis) ?? this.#config[axis]?.type) === "log";
  }

  #palette: Palette = (key, _label, color): string =>
    color ?? this.#theme.palette[this.#slot(key) % this.#theme.palette.length]!;

  /** The palette slot of an identity (or series) key, given the first time it is asked for. */
  #slot = (key: string): number => {
    if (!this.#slots.has(key)) {
      // A category field's values take their slots in its dictionaries'
      // order (each table's reading it, as marks read them), shown or not,
      // the first time one asks, so each has one color whatever the data, a
      // view, or a facet shows of them, and whether its color splits series
      // or not; values added later come after. Fields asking for none (marks
      // of their own colors) take none.
      const prefix = keyPrefix(key) ?? "";
      for (const field of this.#dictionaries.get(prefix) ?? []) {
        const { dictionary, revision } = field.table.categories(field.field as never);
        // A dictionary grows at its end, so only what it gained since
        // needs slots, unless the table compacted it.
        const grown = field.of === dictionary && field.revision === revision;
        for (let k = grown ? field.count : 0; k < dictionary.length; k++)
          this.#take(identityOf(prefix, dictionary[k]!));
        field.of = dictionary;
        field.count = dictionary.length;
        field.revision = revision;
      }
      this.#take(key);
    }
    return this.#slots.get(key)!;
  };

  #take(key: string): void {
    if (!this.#slots.has(key)) this.#slots.set(key, this.#slots.size);
  }

  /**
   * The type of a scale every panel shares, from its declared type and
   * domain (`declared`, the chart's by default, at `path` for messages) and
   * the marks of `among` on its side: a categorical channel gives a band
   * scale, a time field a time scale.
   */
  #sharedType(
    axis: string,
    among: readonly Mark[],
    declared: Pick<AxisSpec, "type" | "domain"> | undefined = this.#config[axis as ScaleName],
    path?: string,
  ): AxisType {
    // The value axes take the marks on their scale.
    const marks = among.filter((mark) => axis === "x" || scaleOf(mark) === axis);
    // In subplots, marks drawn in one panel name it in errors.
    const layout = this.#panels;
    return instanceType(marks, declared, {
      scale: axis,
      path,
      mixed: layout?.mixed && ((numbers, categories) => layout.mixed!(numbers, categories, axis)),
    });
  }

  /**
   * The categories the axis' domains list (the chart's, or its subplots' in
   * one order: `Panels.listed`), each with its band, then the union of the
   * marks' bands by key, each mark's in order of first appearance among its
   * rows where the axis takes rows' order, keeping the previous list while
   * unchanged.
   */
  #bandList(axis: "x" | "y", context: BandContext): AxisBands {
    const seen = new Set<string>();
    const labels: (string | null)[] = [];
    const add = (key: string, label: string | null) => {
      if (seen.has(key)) return;
      seen.add(key);
      labels.push(label);
    };
    const spec = this.#config[axis];
    // Null in the list reserves the missing category's band.
    const { panels } = this.#config;
    for (const category of (panels
      ? panels.listed(axis, spec, this.#marks)
      : listedCategories(spec?.domain)) ?? [])
      add(category === null ? MISSING_BAND : `c:${category}`, category);
    // Bands of numbers or times run in their own order, which no list of
    // categories, nor rows' order, sets. Checked here where one scale holds
    // the axis' bands; panels with scales of their own check theirs (`PanelBands`).
    const single = this.#scope(axis) === "chart" && !panels?.insets;
    const checked = seen.size > 0 && single;
    // Rows' order comes with the guide compiler, which charts asking for it load.
    const rows =
      (panels ? panels.ordersRows(axis, spec, this.#marks) : spec?.order === "rows") &&
      this.#compiled;
    // The missing category's band comes after every mark's others, unless listed.
    let missing = false;
    for (const mark of this.#marks) {
      let bands = mark.bands?.(axis, context);
      if (!bands) continue;
      if (checked && numericBands(bands)) throw unsuitedDomain(`chart ${axis}`, true, true);
      if (rows) bands = rows.rowsOrder(mark, bands, single ? `chart ${axis}` : undefined) ?? bands;
      for (let i = 0; i < bands.keys.length; i++)
        if (bands.keys[i] === MISSING_BAND) missing = true;
        else add(bands.keys[i]!, bands.labels[i]!);
    }
    if (missing) add(MISSING_BAND, null);
    const keys = [...seen];
    // Categories as the displays of the fields on the axis write them, where they agree.
    const texts =
      this.#compiled?.categories(axis, keys, labels) ??
      labels.map((label) => label ?? MISSING_TEXT);
    const previous = this.#bands[axis];
    const same =
      previous?.keys.length === keys.length &&
      previous.keys.every(
        (key, i) =>
          key === keys[i] && previous.labels[i] === labels[i] && previous.texts[i] === texts[i],
      );
    // Frozen: axes share the labels with the chart's panels, which show them to applications.
    return same ? previous : { keys, labels: Object.freeze(labels), texts };
  }

  /**
   * Which category axes list null for the marks of a subplot (the chart's
   * own without one): the chart's list, or in subplots, those of the
   * subplots sharing the scale (`Panels.reserves`); none where the chart
   * has no missing band (see `BandContext.reserves`).
   */
  #reserves(bands: Bands): ((panel: string | undefined) => BandContext["reserves"]) | undefined {
    if (!bands.x?.keys.includes(MISSING_BAND) && !bands.y?.keys.includes(MISSING_BAND)) return;
    const { panels, x, y } = this.#config;
    const on = (axis: "x" | "y", panel: string | undefined) =>
      panels
        ? panels.reserves(axis, panel, this.#scope(axis), axis === "x" ? x : y)
        : !!listedCategories((axis === "x" ? x : y)?.domain)?.includes(null);
    return (panel) => ({ x: on("x", panel), y: on("y", panel) });
  }

  #resolveSeries(bands: Bands, context: BandContext): MarkSeries[] {
    const layout = this.#panels;
    const { hidden } = this;
    this.#featured?.update(this.#theme, this.#slot, this.#readings.color);
    const reserves = this.#reserves(bands);
    return this.#marks.map((mark, index) => {
      const scope = this.#scopes[this.#positions[index]!];
      const pairing = this.#pairings[this.#positions[index]!];
      const partition = mark.identity?.field !== undefined;
      const features = this.#featured?.of(mark);
      // Series take the colors of what they stand for, and their visibility:
      // as the last scene found it, where the feature compiler finds it from
      // their rows (a line colored by another field), so that stacks leave
      // out what is hidden.
      // A color of the mark's own is read as renderers read it (a CSS
      // variable's in the page), named in messages by the option giving it.
      const own = (color: string | undefined) => {
        if (color === undefined) return undefined;
        const spec = mark.spec as unknown as Record<string, unknown>;
        const option = ["stroke", "fill", "color"].find((name) => spec[name] === color) ?? "color";
        return this.#readings.color(color, `${mark.spec.type} ${option}`);
      };
      // A pair's identity is of its parts, whatever its name writes.
      const pairOfKey = (key: string) => (pairing ? pairOf(key) : undefined);
      let palette: Palette = scope
        ? (key, label, color, entry) => {
            const pair = pairOfKey(key);
            const identity =
              entry ??
              (pair && pairIdentity(pairing!, pairing!.color, pair)) ??
              hidden.groups.get(key) ??
              identityOf(scope, label === undefined ? key : label);
            hidden.join(key, identity);
            return this.#palette(identity, label, own(color));
          }
        : (key, label, color) => this.#palette(key, label, own(color));
      if (features) palette = features.palette(palette);
      const { panel } = mark.spec;
      const resolve = (destination = panel) => {
        let moved = false;
        // A subplot's mark leaves out what its panel's legend hides there.
        const used =
          (panel !== undefined && this.#config.panels?.snapshot(hidden, panel)) || hidden;
        const series = mark.series(
          mark.spec.id ?? this.#positions[index]!,
          palette,
          used,
          bands,
          reserves ? { ...context, reserves: reserves(destination) } : context,
          layout?.splits(mark),
        );
        for (const s of series) {
          if (pairing && s.pair) {
            // A pair stands for itself or a part of it, and stands in a slot by its own, or a part.
            s.entry = pairIdentity(pairing, pairing.color, s.pair);
            if (pairing.color !== "pair")
              s.entryLabel = pairing.color === "field" ? s.pair.field : s.pair.value;
            s.partition = pairIdentity(pairing, pairing.slot, s.pair);
            s.splitScope = pairing.series;
          } else if (scope) {
            // The missing category's series stands for null, whatever its label writes.
            s.entry = identityOf(scope, s.missing ? null : s.label);
            if (partition) s.partition = s.entry;
          }
          // The feature compiler finds what a series colored by another field stands for.
          features?.attach(s);
          if (s.entry) {
            const was = hidden.has(s.key);
            hidden.join(s.key, s.entry);
            moved ||= hidden.has(s.key) !== was;
          }
          // In a panel, as its visibility was taken before what it stands for was known.
          if (used !== hidden && used.has(s.key) !== hidden.hiddenIn(s.key, panel)) moved = true;
        }
        return { series, moved };
      };
      const inPanel = (panel = mark.spec.panel) => {
        let { series, moved } = resolve(panel);
        // A series whose rows say it stands for something hidden is resolved again.
        if (moved) ({ series } = resolve(panel));
        return series;
      };
      return {
        mark,
        series: inPanel(),
        ...(reserves && mark.spec.panel === "*" && { inPanel }),
      };
    });
  }

  /**
   * Whether what a scene drew of `mark` is still readable (drawn-mark
   * records' `current`): no later scene has reused its buffers nor has the
   * model been disposed, the chart's options are these, every table and
   * view the mark reads has the version it has now, and a custom mark's
   * `draw` has not changed since (`redraw()`), unless what is read is the
   * frame on screen (`painted`), whichever `draw` drew it.
   */
  whileCurrent(mark: ChartMark): (painted?: boolean) => boolean {
    const epoch = this.#epoch;
    const config = this.#config;
    const tables = tablesOf(mark);
    const versions = tables.map((table) => table.version);
    const view = viewOf(mark);
    const seen = view?.revision;
    const drawing = (mark as Mark).drawingRevision;
    return (painted) =>
      this.#epoch === epoch &&
      this.#config === config &&
      tables.every((table, k) => table.version === versions[k]) &&
      view?.revision === seen &&
      (painted || (mark as Mark).drawingRevision === drawing);
  }

  /**
   * What the last scene drew of each mark in each panel: marks along axes
   * in panel and mark order, then layout marks in panel order. Records a
   * picker tests (marks/drawn.ts), read only while they are `current()`.
   */
  drawnMarks(): readonly DrawnMark[] {
    const laid = this.#items?.drawnRecords();
    return laid?.length ? [...this.#records, ...laid] : this.#records;
  }

  /** The prefixes of identity keys the configuration's marks' series and items have. */
  scopes(): ReadonlySet<string> {
    const scopes = new Set(this.#featured?.scopes);
    for (const scope of this.#scopes) if (scope) scopes.add(scope);
    return scopes;
  }

  /**
   * The color of a layout mark's item, by its key: by what it stands for
   * (for a pie's slices, their category's values), which hides it too. Items
   * name their mark, so the layers of a map or a 3D plot drawn as one find
   * theirs.
   */
  #itemColor = (key: string): string => {
    const owner = keyOwner(key);
    const index = this.#config.marks.findIndex((mark, i) => (mark.spec.id ?? i) === owner);
    const scope = this.#scopes[index];
    const value = scope && (this.#config.marks[index] as LayoutMark).identity?.read(key);
    if (value === undefined) return this.#palette(key);
    // A declared color scale colors items too, as it does every mark's series.
    const declared = this.#featured?.items?.(this.#config.marks[index] as Mark);
    const identity = identityOf(declared?.prefix ?? scope!, value);
    this.hidden.join(key, identity);
    return declared?.color(value) ?? this.#palette(identity);
  };

  /** A layout mark's legend entries, named by what their items stand for. */
  #itemEntries(mark: LayoutMark, id: MarkKey, theme: Theme): LegendEntry[] {
    return mark
      .legend(id, this.#itemColor, theme, this.#readings.color, this.#featured)
      .map((item) => ({ ...item, key: this.hidden.groups.get(item.key) ?? item.key }));
  }

  /**
   * A filter keeping the first entry of each identity: series and items, of
   * layers drawn as one too, standing for one value share it.
   */
  #lister(): (entry: LegendEntry) => boolean {
    const listed = new Set<string>();
    this.#also = [];
    return (entry) => !listed.has(entry.key) && !!listed.add(entry.key);
  }

  /** A layout mark's entries, kept for swatches of every mark's look (`#also`), then listed once. */
  #listItems(entries: LegendEntry[], first: (entry: LegendEntry) => boolean): LegendEntry[] {
    this.#also.push(...entries);
    return entries.filter(first);
  }

  /**
   * The chart's panels and what each draws: without facets, one panel with
   * every series. Bands are the chart's last (`#bands`).
   */
  #split(base: MarkSeries[], context: BandContext): PanelSplit {
    const layout = this.#panels;
    if (!layout) {
      // A previous facet's splits would keep its tables alive.
      this.#splitter = undefined;
      return { keys: [""], values: [[]], dimensions: [], panels: [base], all: base };
    }
    if (this.#splitter?.layout !== layout) this.#splitter = { layout, splitter: layout.splitter() };
    return this.#splitter.splitter.split(base, this, this.#bands, context);
  }

  /** x extent of all data drawn, ignoring the viewport. */
  dataXExtent(): [number, number] | undefined {
    // Insets' marks draw on x scales of their own.
    const shares = (mark: Mark) => !this.#config.panels?.parentKey(mark.spec.panel ?? "");
    const type = this.#sharedType("x", this.#marks.filter(shares));
    if (type === "band") return undefined;
    const context = this.#context();
    const marks = this.#split(this.#resolveSeries(this.#bands, context), context).all;
    const breaks = this.#xBreaks(type, context.zone);
    return domainExtent(
      marks.flatMap(({ mark, series, rows }) =>
        shares(mark) && !offAxis(mark.bound, "x")
          ? [
              [
                mark,
                mark.xExtent(
                  this.#xSeries(mark, series),
                  type === "log",
                  breaks,
                  rows,
                  this.#featured,
                ),
              ],
            ]
          : [],
      ),
    );
  }

  /**
   * The x axis' breaks resolved in the chart's zone, for an x scale of
   * `type`: every time x scale of a chart leaves the same time out (with x
   * scales of their own, panels over numbers have none).
   */
  #xBreaks(type: AxisType, zone: string): AxisBreaks | undefined {
    const breaks = this.#config.x?.breaks;
    return breaks && type === "time" ? breaks.calendar(zone) : undefined;
  }

  /**
   * Series that set a mark's x extent. An x axis measuring values (bar
   * lengths) follows visible series, as y does; other x extents keep hidden
   * series so toggling one does not shift the axis.
   */
  #xSeries(mark: Mark, series: Series[]): Series[] {
    return mark.tooltip === "y"
      ? series.filter((s) => !this.hidden.hiddenIn(s.key, mark.spec.panel))
      : series;
  }

  /**
   * The extent of the y values each part's marks show inside its x range,
   * of visible series only, with zero when the axis asks for it or a mark
   * stands on it; undefined when they show none.
   */
  #yData(
    parts: readonly YPart[],
    type: AxisType,
    spec: AxisOptions | undefined,
  ): [number, number] | undefined {
    const log = type === "log";
    let stands = false;
    const data = domainExtent(
      parts.flatMap(({ marks, x0, x1, breaks }) =>
        marks.map(({ mark, series, rows }) => {
          const visible = series.filter((s) => !this.hidden.hiddenIn(s.key, mark.spec.panel));
          if (standsOn(mark, "y") && (visible.length > 0 || mark.seriesless)) stands = true;
          // Rows placed off the x axis are in view wherever it is; rows
          // placed off y tell it nothing.
          const [from, to, cut] = offAxis(mark.bound, "x") ? WHOLE : [x0, x1, breaks];
          const extent = offAxis(mark.bound, "y")
            ? undefined
            : mark.yExtent(visible, from, to, log, cut, rows, this.#featured);
          return [mark, extent] as const;
        }),
      ),
    );
    const zero = spec?.zero ?? stands;
    return zero && !log && data ? unionExtent([data, [0, 0]]) : data;
  }

  /**
   * The width of the widest of `labels`, found once per list of band labels
   * (the chart keeps a list while its bands are unchanged), since band axes
   * may have thousands of them. The first list's are seldom measured before;
   * most of later ones' are, whose widths measurers keep.
   */
  #widest(labels: readonly string[], measure: MeasureText, font: string): number {
    let cached = this.#labelWidths.get(labels);
    if (cached?.measure !== measure) {
      cached = { measure, widths: new Map() };
      this.#labelWidths.set(labels, cached);
    }
    let width = cached.widths.get(font);
    if (width === undefined) {
      width = widestLabel(labels, measure, font, this.#labeled ? KEPT_WIDTHS : 1000);
      cached.widths.set(font, width);
      this.#labeled = true;
    }
    return width;
  }

  #pooled<T>(pool: Map<string, T>, key: string, create: () => T): T {
    let value = pool.get(key);
    if (value === undefined) {
      value = create();
      pool.set(key, value);
    }
    this.#used.add(key);
    return value;
  }

  /** The buffer `key` names in `pool`, made by `make`, at least `length` long: grown with room for more rows. */
  #buffer<T extends ArrayLike<number>>(
    pool: Map<string, T>,
    key: string,
    length: number,
    make: (length: number) => T,
  ): T {
    let buffer = this.#pooled(pool, key, () => make(Math.max(16, length)));
    if (buffer.length < length) {
      buffer = make(Math.ceil(length * 1.5));
      pool.set(key, buffer);
    }
    return buffer;
  }

  /**
   * Buffer pools for panel `index`: each panel draws into buffers of its own.
   * Kept out of `scene` so frames, which inspectors keep, hold no scene state.
   */
  #pools(index: number): Pick<Frame, "polyline" | "floats" | "doubles" | "bytes"> {
    // Stage names never contain "|", so the series' key after one is unambiguous.
    const panel = index === 0 ? "" : `~${index}`;
    const named = (seriesKey: string, stage: string) => `${stage}${panel}|${seriesKey}`;
    return {
      polyline: (key, stage) =>
        this.#pooled(this.#polylines, named(key, stage), () => new Polyline()),
      floats: (key, stage, length) =>
        this.#buffer(this.#floats, named(key, stage), length, (n) => new Float32Array(n)),
      doubles: (key, stage, length) =>
        this.#buffer(this.#doubles, named(key, stage), length, (n) => new Float64Array(n)),
      // An image's pixels, as many as it has.
      bytes: (key, stage, length) => {
        const name = named(key, stage);
        const kept = this.#pooled(this.#bytes, name, () => new Uint8ClampedArray(length));
        if (kept.length >= length) return kept;
        const grown = new Uint8ClampedArray(length);
        this.#bytes.set(name, grown);
        return grown;
      },
    };
  }

  /**
   * Without a `timeZone`, follows the clock of times whose first values
   * came since (a column without any has none).
   */
  #keepTime(page: ThemeEnvironment | undefined): void {
    if (this.#source.timeZone !== undefined) return;
    const { zone, mixed } = clockOf(this.#source.marks);
    this.mixedClocks = mixed;
    if (zone !== this.#config.timeZone) this.#configure(this.#source, page);
  }

  /**
   * Builds the scene for the current data, size, and view state, its text
   * measured with `measure`. With `clouds`, large point series are left to
   * a GPU painter (see PointCloud). Colors and fonts read of where the
   * chart is shown are read in `page` (the page, while it lends its
   * reader, or output without one).
   */
  scene(measure: MeasureText, clouds = false, page?: ThemeEnvironment): Scene {
    this.#epoch++;
    this.#keepTime(page);
    this.aligned = undefined;
    this.#laidAnew = false;
    const draw = (caption = false, yieldShared = false): Scene => {
      const build = () => this.#sceneOf(measure, clouds, { caption, yieldShared });
      if (!this.alignFloors) return this.#readings.in(page, build);
      const kept = [
        this.#margins,
        this.#layoutKey,
        this.#yielded,
        this.#yieldedFloors,
        this.#names,
      ] as const;
      const restoreMargins = this.#panels?.saveMargins?.();
      this.#refused = undefined;
      let scene: Scene | undefined;
      try {
        scene = this.#readings.in(page, build);
      } catch (error) {
        if (!this.#refused) throw error;
      }
      // Floors refused (they leave a plot under 10 pixels, or the panels
      // cannot be placed at them) leave the chart its own layout on every
      // side: it is laid out again without them.
      const refused = this.#refused;
      if (!refused) return scene!;
      // A rejected attempt must not become the retry's grow-only history.
      [this.#margins, this.#layoutKey, this.#yielded, this.#yieldedFloors, this.#names] = kept;
      restoreMargins?.();
      const floors = this.alignFloors;
      this.alignFloors = NO_FLOORS;
      let own: Scene;
      try {
        own = this.#readings.in(page, build);
      } finally {
        this.alignFloors = floors;
      }
      // A plot under 10 px and panels that cannot be placed get the same
      // retry if the chart alone had to give up a shared axis too.
      if (!yieldShared && refused[2] === "wide" && this.#yielded.some(sharedAxis))
        return draw(caption, true);
      this.aligned!.refused = refused;
      return own;
    };
    let scene = draw();
    const lay = this.#config.omissionCaption && this.#compiled?.caption;
    // A caption can change y ticks and their widths. When it takes new
    // room, retain the axes already omitted and remeasure the caption
    // only if another axis gave way. Each retry omits at least one more.
    while (lay) {
      const caption = this.#caption;
      const known = this.#captionRead;
      const held =
        this.captionHold > 0 &&
        known !== undefined &&
        performance.now() - known.at < this.captionHold;
      const read = held ? known : this.#readCaption();
      const laid = lay(
        read.sentences,
        read.marks,
        read.layers,
        caption.at[2],
        this.height,
        this.#theme,
        measure,
        this.say,
      );
      if (laid.height !== caption.room) {
        caption.room = laid.height;
        this.#layoutKey = "";
        const omitted = this.#yielded.length;
        scene = draw(true);
        if (this.#yielded.length > omitted) continue;
      }
      if (laid.height > 0) {
        const [x, y] = caption.at;
        scene.guides.push({ kind: "caption", key: "omissions", items: laid.items(x, y) });
      }
      break;
    }
    if (this.empty) this.#sayEmpty(scene, measure);
    // Series and items a stream left behind let go of what they stood for.
    this.hidden.prune();
    const { behind } = scene.theme;
    const { theme } = this.#config;
    if (this.exporting && behind && !(typeof theme === "object" && theme.tokens?.background))
      scene.theme = { ...scene.theme, background: behind };
    return scene;
  }

  /**
   * Reads again what the caption says (see `captionHold`): whether it
   * changed, so that the caption is to be drawn again.
   */
  recountCaption(): boolean {
    const known = this.#captionRead;
    if (!this.#config.omissionCaption || !known) return false;
    return this.#readCaption().sentences.join(" ") !== known.sentences.join(" ");
  }

  /**
   * What the caption says now; a live chart's held (`captionHold`), and an
   * export's (which holds none) not, so that the chart's own stays as it
   * last drew it.
   */
  #readCaption(): CaptionRead {
    const layers = this.#layerText(true);
    const axes = this.#omittedText();
    const read = {
      at: 0,
      sentences: this.omissionText(true),
      marks: this.omissions(),
      layers: axes ? [axes, ...layers] : layers,
    };
    // Only live charts read the page's clock (static output may have none).
    if (this.captionHold > 0) this.#captionRead = { ...read, at: performance.now() };
    return read;
  }

  /**
   * Sentences saying what the marks left out in the last scene (see
   * `omissions`), one per mark that left anything out, each naming its
   * mark where several did, then what of its layers the chart's output
   * leaves out (or for the `caption`'s, of a mounted chart, nothing):
   * what the text alternative and the caption say.
   */
  omissionText(caption = false): string[] {
    const { marks } = this.#config;
    const indexOf = (mark: string | number) =>
      typeof mark === "number" ? mark : marks.findIndex(({ spec }) => spec.id === mark);
    const sentences = omissionSentences(
      this.omissions(),
      (mark) => {
        if (typeof mark === "string") return mark;
        const { type } = marks[mark]!.spec;
        const several = marks.filter(({ spec }) => spec.type === type).length > 1;
        // Kinds without a message of their own (a pie) go by their type.
        const kind = this.say(type as "line", type);
        return several ? `${kind} ${mark + 1}` : kind;
      },
      (mark, field) => this.fieldLabel(field, indexOf(mark)),
      // Rows of a bin given that starts there go with it, whatever their own values.
      (mark) => {
        const spec = marks[indexOf(mark)]!.spec as { type: string; bins?: unknown };
        return spec.type === "histogram" && typeof spec.bins === "object";
      },
      this.say,
    );
    // The value axes left out for width, as one sentence.
    const axes = this.#omittedText();
    if (axes) sentences.push(axes);
    // Not in the caption, whose room could be what the legend lacks.
    if (this.#omittedLegend && !caption)
      sentences.push(this.say("legendOmitted", "Legend omitted for lack of room."));
    sentences.push(...this.#layerText(caption));
    return sentences;
  }

  /**
   * What the last scene had no room for, as reports say it: value axes, as
   * marks name them (their scales and series stay), and any legend past the
   * share of the chart it may take.
   */
  omittedForRoom(): Pick<OmissionReport, "omittedAxes" | "omittedLegend"> {
    return {
      ...(this.#yielded.length > 0 && { omittedAxes: this.#yielded.slice() }),
      ...(this.#omittedLegend && { omittedLegend: true }),
    };
  }

  #omittedText() {
    if (!this.#yielded.length) return undefined;
    const list = this.#yielded.map((name) => JSON.stringify(name)).join(", ");
    return this.say("axesOmitted", "Value axes omitted for width: {list}.", { list });
  }

  /**
   * What a mounted chart says of the layers it draws itself (`omittedLayers`)
   * in place of their omission: a sentence by layer that does not draw
   * ("Base map did not load."), in its description only, so that a failure
   * does not move the plot to make room in the caption. Undefined in static
   * output, and in a mounted chart's exports (`[EXPORT_SCENE]` sets it
   * aside), which leave the layers out and say so.
   */
  liveLayers: Partial<Record<OmittedLayer, string>> | undefined;

  /**
   * Whether scenes are drawn for an export of a mounted chart: one that
   * follows its page takes the page's color along as its background, or
   * light text from a dark page would be drawn on nothing.
   */
  exporting = false;

  /** What the description (or the `caption`) says of the chart's layers. */
  #layerText(caption: boolean): string[] {
    const live = this.liveLayers;
    if (!live)
      return this.omittedLayers().length ? [this.say("basemapOmitted", "Base map omitted.")] : [];
    return caption ? [] : Object.values(live);
  }

  /**
   * What the chart's scenes draw none of, besides what its marks leave
   * out: its street map (`basemap`), whose tiles it does not draw. Exports'
   * reports list them (`OmissionReport.omittedLayers`), and the caption and
   * the text alternative say so after the marks' omissions.
   */
  omittedLayers(): OmittedLayer[] {
    return this.#config.basemap ? ["basemap"] : [];
  }

  /**
   * The scene; `again` says what it is laid out again for: the guides'
   * axes (see `CompiledAxes.fits`), legends beside panels, how many
   * times (see `PanelPlacement.again`), marks' labels outside the plots
   * wider than their tracks (see `#furniture`), or x's category names, in
   * the ways `names` says.
   */
  #sceneOf(
    measure: MeasureText,
    clouds: boolean,
    again: {
      axes?: boolean;
      legends?: number;
      labels?: boolean;
      insets?: number;
      caption?: boolean;
      yieldShared?: boolean;
      names?: readonly NamesFit[];
    } = {},
  ): Scene {
    const config = this.#config;
    const layout = this.#panels;
    if (!layout && this.#layouts.length > 0) {
      this.#yielded = NO_AXES;
      // Layout marks' items read the compiler's scales too.
      this.#featured?.update(this.#theme, this.#slot, this.#readings.color);
      return this.#layoutScene(measure, clouds);
    }
    this.#items?.clear();
    const theme = this.#theme;
    const { width, height } = this;
    const chart = { x: 0, y: 0, width, height };
    const context = this.#context();
    const { zone, weekStart, locale } = context;
    // The categories of every mark placing them along an axis. Scale types
    // are found once marks are in their panels: a category scale in one
    // subplot leaves another's alone.
    const bands: ChartBands = {};
    // Without rows, the categories an axis lists may be all it has.
    for (const axis of ["x", "y"] as const)
      if (this.#marks.some((mark) => mark.blank || mark.channelKind(axis) === "category"))
        bands[axis] = this.#bandList(axis, context);
    this.#bands = bands;
    const base = this.#resolveSeries(bands, context);
    const raw = this.#split(base, context);
    const split = config.facet?.named(raw, this.#compiled?.values) ?? raw;
    // Each panel's bands on a band axis: the chart's, or its group's own (see PanelBands).
    const bandsOf = (axis: "x" | "y", panel: number) =>
      (split.bands?.[axis]?.[panel] ?? bands[axis])!;
    // Domains and layout consider what every panel draws.
    const marks = split.all;
    // Panels drawing a layout mark have no axes; the others place, label, and share scales.
    const items = split.items;
    const axesIn = (i: number) => !items?.[i];
    // Subplots take their first panel's x settings when every panel shares x.
    const xFirst = Math.max(0, items?.indexOf(undefined) ?? 0);
    const xSpec = layout ? layout.panelAxis("x", xFirst, config.x) : config.x;
    const styles = this.#styles;
    const lineHeight = theme.style.text.lineHeight;
    const padding = (axis: "x" | "y") =>
      Math.min(
        0.2,
        ...marks
          .filter(({ mark }) => mark.channelKind(axis) === "category")
          .map(({ mark }) => mark.bandPadding ?? 0.2),
      );

    const drawn = marks.filter(({ series }) => series.length > 0);
    // What a mark draws past its values, and how a domain keeps room for
    // it: the mark's, or its features' (lines' markers).
    const roomOf = (mark: Mark): MarkRoom => {
      const features = mark.inset ? undefined : this.#featured?.of(mark);
      return {
        inset: mark.inset ?? features?.inset,
        clearDomain: mark.clearDomain ?? features?.clearDomain,
      };
    };
    // One visibility snapshot per panel, and what its marks share their
    // bands among (one per subplot), for fitting and the frames it draws.
    const hidden = this.hidden.snapshot();
    const snapshots = new Map<string, ReadonlySet<string>>();
    for (const key of this.hidden.panels.keys())
      snapshots.set(key, config.panels?.snapshot(this.hidden, key) ?? hidden);
    const hiddenIn = (key = "") => snapshots.get(key) ?? hidden;
    const groupSources = new Map<string | undefined, GroupSeries>();
    const groupsIn = (key?: string): GroupSeries => {
      const panel = config.panels ? key : undefined;
      let made = groupSources.get(panel);
      if (!made) {
        made = { series: base, hidden: hiddenIn(panel), shared: hidden, panel, scopeOf: keyPrefix };
        groupSources.set(panel, made);
      }
      return made;
    };
    const isHidden = (mark: Mark, s: Series) => hiddenIn(mark.spec.panel).has(s.key);
    // Automatic padding: room at each end for what marks draw past their
    // data there (glyphs at both, bar labels at ends away from zero, on log
    // axes the high end), the most any mark asks, by the solver they carry.
    const padDomain = (
      axis: "x" | "y",
      domain: [number, number],
      pixels: number,
      axisContext: AxisContext,
      among = drawn,
    ): [number, number] => {
      const { type } = axisContext;
      let [low, high] = [0, 0];
      let clear: Mark["clearDomain"];
      for (const { mark, series } of among) {
        const past = roomOf(mark);
        // What marks draw off this axis keeps no room on it.
        const inset = offAxis(mark.bound, axis) ? 0 : (past.inset?.[axis] ?? 0);
        const room =
          standsOn(mark, axis) && mark.headroom
            ? mark.headroom(
                series.filter((s) => !isHidden(mark, s)),
                context,
              )
            : 0;
        if (mark.spec.type === "bar" || ((inset || room) && !clear)) clear = past.clearDomain;
        low = Math.max(low, inset + (type !== "log" && domain[0] < 0 ? room : 0));
        high = Math.max(high, inset + (type === "log" || domain[1] > 0 ? room : 0));
      }
      return (
        clear?.(domain, low, high, pixels, type, {
          axis,
          marks: among,
          context: axisContext,
          groups: groupsIn,
        }) ?? domain
      );
    };

    // Panels fill a grid of `columns`; without facets, one cell.
    const panelCount = split.keys.length;
    // Rows of text take their style's line height (and box), at least the base text's.
    const panelIndexes = split.keys.map((_, i) => i);
    const tallest = (paints: readonly TextPaint[], texts?: readonly (string | undefined)[]) =>
      Math.max(lineHeight, ...paints.map((paint, k) => textHeight(paint, texts?.[k])));
    const grid = layout
      ? layout.grid(
          split,
          tallest(
            panelIndexes.map((i) => styles.panelTitle(i)),
            panelIndexes.map((i) => titleText(config.panels?.list[i]?.title)),
          ),
          styles.panelTitle(0).lineHeight,
        )
      : ONE_PANEL;
    const { columns, header, columnHeader } = grid;
    // Position scales of the chart's own, from what each instance's panels draw on them.
    const ownScales = this.#compiled?.scales?.resolve({
      split,
      hidden: isHidden,
      groups: groupsIn,
      zone,
      weekStart,
      locale,
      instances: (scope, path) => layout?.instances(scope, split, columns, path) ?? [0],
      room: roomOf,
      headroom: (mark, series) => mark.headroom?.(series, context) ?? 0,
      length: (i, axis) => (axis === "x" ? plotWs[i]! : plotHs[i]!),
      features: this.#featured,
    });
    // Where the panels go: a facet's uniform grid, or subplots' layout of cells.
    const placement = layout?.placement(split, grid);

    // x scales: one for every panel, or with `x.scope` one per group of
    // panels (each alone, a row, or a column), from what the group draws.
    const xScope = this.#scope("x");
    // Insets have x scales of their own unless a scope names them.
    const xGroups =
      xScope === "chart" && !config.panels?.insets
        ? undefined
        : layout!.groups(xScope, split, columns, "x", config.x);
    const xGroupAt = xGroups?.groupOf ?? new Array<number>(panelCount).fill(0);
    // Each group's marks, with every mark's series in the group's panels.
    const xMarks = xGroups?.drawn ?? [marks];
    const xShared = () => ({
      type: this.#sharedType(
        "x",
        marks.map(({ mark }) => mark),
        xSpec,
      ),
      spec: xSpec,
    });
    const xContexts = (xGroups?.axes ?? [xShared()]).map((scale, g) =>
      this.#axisContext(
        { ...scale, zone, weekStart, locale, breaks: this.#xBreaks(scale.type, zone) },
        "x",
        xGroups?.first[g] ?? xFirst,
      ),
    );
    const seams = config.x?.seams;
    if (config.x?.breaks && !xContexts.some(({ breaks }) => breaks))
      throw new Error(`chart x.breaks: need a time x axis; x is ${xContexts[0]!.type}`);
    if (seams && !config.x?.breaks) throw new Error("chart x.seams: need x.breaks to mark");
    // Viewports are kept by group, named by its panels: a group whose panels
    // change (a facet value appears and the panels wrap anew) starts over.
    // The chart's x scale is "", also where insets have their own beside it.
    const xKeys = xScope === "chart" ? ["", ...(xGroups?.keys.slice(1) ?? [])] : xGroups!.keys;
    const xDrawn = xMarks.map((among) => among.filter(({ series }) => series.length > 0));
    // An x axis measuring bar lengths gets the y axis' defaults: zero, round
    // ends, and grid lines.
    const xMeasures = xMarks.map((among) =>
      among.some(
        ({ mark, series }) => standsOn(mark, "x") && (series.length > 0 || mark.seriesless),
      ),
    );

    // x domains: viewport, explicit domain, or data extent. Log axes only
    // consider positive values. Band axes take their categories instead.
    // A playing change of view draws its own ranges.
    const playingX = this.#transition?.get("x");
    // Whether each group has data to label, and its domain before rounding.
    const xHas: boolean[] = [];
    const xDomains: [number, number][] = [];
    const xSources: RangeSource[] = [];
    // Where fitted ticks go when the marks place one instant (`loneInstant`).
    const xLone: ([number, number] | undefined)[] = [];
    xContexts.forEach(({ type, spec }, h) => {
      // y extents read band axes' every category.
      xDomains[h] = [-Infinity, Infinity];
      xSources[h] = "set";
      if (type === "band") {
        xHas[h] = bandsOf("x", xGroupAt.indexOf(h)).keys.length > 0;
        return;
      }
      const log = type === "log";
      const breaks = xContexts[h]!.breaks;
      let dataX = domainExtent(
        xMarks[h]!.map(({ mark, series, rows }) => [
          mark,
          offAxis(mark.bound, "x")
            ? undefined
            : mark.xExtent(this.#xSeries(mark, series), log, breaks, rows, this.#featured),
        ]),
      );
      if ((spec?.zero ?? xMeasures[h]) && !log) dataX = unionExtent([dataX, [0, 0]]);
      xHas[h] = dataX !== undefined;
      const view = playingX?.range ?? this.#viewAs("x", xKeys[h]!, type);
      const ends = domainEnds(spec?.domain, this.#config.timeZone);
      const fixed = view ? oriented(view, ends, xMarks[h]!, "x") : ends;
      // Over categories, x measures values; else it may be where rows stand.
      const measures =
        xMeasures[h] ||
        xMarks[h]!.some(
          ({ mark }) => mark.channelKind("y") === "category" && !offAxis(mark.bound, "x"),
        );
      xDomains[h] =
        fixed || !measures ? usableDomain(fixed ?? dataX, type) : valueDomain(dataX, type);
      if (breaks) xDomains[h] = breaks.showing(xDomains[h]!, !view && ends !== undefined);
      xSources[h] = playingX ? "drawn" : view || ends ? "set" : "fit";
      if (!view && !ends) xLone[h] = loneInstant(dataX, type);
    });
    // What y extents read: marks' series within an x scale's domain or view.
    const part = (among: readonly MarkSeries[], h: number): YPart => {
      const [x0, x1] = xDomains[h]!;
      return { marks: among, x0, x1, breaks: xContexts[h]!.breaks };
    };

    // With x scales of their own, what panels draw counts within their own x
    // domain, so zooming one group can change a y scale it shares; category
    // x scales show all of theirs.
    // Rows placed off x (in a frame, on a scale of the chart's own) give x
    // no data, but y labels them.
    const offX = marks.some(
      ({ mark, series }) =>
        series.length > 0 && offAxis(mark.bound, "x") && !offAxis(mark.bound, "y"),
    );
    const byX = xGroups && xContexts.some(({ type }) => type !== "band") && xGroups;
    // Each value axis is for the marks whose `axis` names its scale: y's,
    // yRight's (`axis: "right"`), or one of `yAxes`'. A panel has a value
    // axis when one of its marks places values along it, and y's also
    // without another (as `hasValueAxis` says to the panels' groups and
    // their agreement). Which marks are on which axis is structural: what
    // is hidden or holds no rows leaves it alone.
    const onScale = (among: readonly MarkSeries[], scale: string) =>
      among.filter(({ mark }) => scaleOf(mark) === scale);
    const placesY = (i: number, scale: string) =>
      split.panels[i]!.some(
        ({ mark }, m) =>
          scaleOf(mark) === scale && usesY(mark) && split.members?.[i]?.[m] !== false,
      );
    // Charts with `yAxes` identify each value axis with its one data series,
    // where it has one: titled with its label where the axis gives no title
    // ("" gives none), and written in its color under the chart's styles
    // (guides/compile.ts, `identify`).
    const titled = config.yAxes?.length ? this.#compiled?.identify(base, styles) : undefined;
    const settingsOf = (axis: "y" | "yRight") =>
      titled ? titled(config[axis], axis) : config[axis];
    const others = [
      { axis: "yRight", right: true, options: settingsOf("yRight") },
      ...(config.yAxes ?? []).map((options, at) => ({
        axis: options.name,
        right: options.place?.side === "right",
        options,
        path: `chart yAxes[${at}]`,
      })),
    ].flatMap((axis): ValueAxis[] => {
      const drawsIn = split.keys.map((_, i) => axesIn(i) && placesY(i, axis.axis));
      return drawsIn.includes(true) ? [{ ...axis, drawsIn }] : [];
    });
    const leftIn = split.keys.map(
      (_, i) => axesIn(i) && (!others.some(({ drawsIn }) => drawsIn[i]) || placesY(i, "y")),
    );
    // y's first, then yRight's, then those of `yAxes` in its order.
    const valueAxes: readonly ValueAxis[] = [
      { axis: "y", right: false, options: settingsOf("y"), drawsIn: leftIn },
      ...others,
    ];
    /** The chart's settings of the value axis of scale `scale`. */
    const optionsOf = (scale: string) => valueAxes.find(({ axis }) => axis === scale)?.options;
    // Whether a value axis other than y's draws.
    const otherData = others.length > 0;

    // Vertical layout depends only on fonts, titles, and the legends.
    // One legend per distinct scale or key: marks sharing a scale share one.
    // Legends the guides list show parts with the automatic legend off.
    const legends = config.legend !== false || !!this.#compiled?.legends;
    const format = numberFormatter(locale);
    // Layout marks' color scales (a choropleth's) first, as a chart of one draws them.
    const parts = new Map<string, LegendPart>(legends ? this.items?.legends() : undefined);
    for (const { mark, series } of legends ? base : []) {
      if (mark.spec.legend === false) continue;
      for (const part of mark.legends?.(series, theme, format, this.#readings.color) ?? [])
        if (!parts.has(part.key)) parts.set(part.key, part);
    }

    // Entries in the order of the chart's marks: series, and layout marks'
    // items; series and items standing for one identity share the first one's.
    const first = this.#lister();
    let along = 0;
    const entries = config.marks.flatMap((chartMark, index) => {
      if (isLayoutMark(chartMark))
        return this.#listItems(
          this.#itemEntries(chartMark, chartMark.spec.id ?? index, theme),
          first,
        );
      const { mark, series } = base[along++]!;
      if (mark.spec.legend === false) return [];
      return series.flatMap((s) => {
        const item = entryOf(mark, s, theme, this.#readings.color);
        return item && first(item) ? [item] : [];
      });
    });
    const showY = config.y?.show ?? true;
    /**
     * A value axis across the panels: which share each instance of it, and which of
     * those label it. Panels share one instance unless the scale's scope
     * gives each panel, row, or column its own; subplots always have
     * groups, to read each panel's own settings, as long as the scale is
     * not one category axis every panel shares. Panels show their own
     * labels unless their scale is their row's: then beside the row's first
     * panel on the left, its last on the right, unless repeat is "all".
     */
    const sideY = ({ axis, right, options, path, drawsIn }: ValueAxis) => {
      const scope = this.#scope(axis);
      // A scale every panel shares has one type, from all their marks and
      // the settings of the first panel drawing on it, which the others
      // agree with; insets have their own.
      const shared =
        scope === "chart" && !config.panels?.insets
          ? this.#sharedType(
              axis,
              marks.map(({ mark }) => mark),
              layout
                ? layout.panelAxis(axis, layout.firstOn?.(axis, split) ?? 0, options)
                : options,
              path,
            )
          : undefined;
      const groups =
        (config.panels && shared !== "band") || scope !== "chart"
          ? layout!.groups(scope, split, columns, axis, options)
          : undefined;
      const groupOf = groups?.groupOf ?? new Array<number>(panelCount).fill(0);
      // Whether every panel that may labels its own (see `PanelPlacement.labels`).
      const own =
        config.panels !== undefined ||
        scope === "panel" ||
        scope === "column" ||
        options?.repeat === "all";
      // The panels that may label it: those drawing along it whose settings
      // show it. Only styles drawn are read.
      const eligible = drawsIn.map(
        (draws, i) =>
          draws &&
          (axis !== "y" || showY) &&
          (layout ? layout.panelAxis(axis, i, options) : options)?.show !== false,
      );
      const labeled =
        placement?.labels("y", right, groupOf, eligible, options?.repeat, own) ?? eligible;
      return {
        axis,
        drawsIn,
        groupOf,
        eligible,
        labeled,
        /**
         * Its plans, whose ticks decide the side's margin, once the
         * panels' heights are known: a plan for each instance, from what
         * its panels draw on that side, its axis the chart's with its first
         * panel's settings, of the type its own panels' marks give.
         */
        plan: (): PlannedAxis => {
          // Each instance's name: "" for the one every panel shares (insets aside).
          const keys = groups
            ? groups.keys.map((key, g) => (scope === "chart" && !g ? "" : key))
            : [""];
          // What each group draws on this axis, and its axis.
          const drawnOn = groups?.drawn ?? [onScale(marks, axis)];
          const unfitted = (groups?.axes ?? [{ type: shared!, spec: options }]).map((scale, g) =>
            this.#axisContext({ ...scale, zone, weekStart, locale }, axis, groups?.first[g]),
          );
          // Each group is planned over its shortest row with the axis, so what
          // marks draw past their values (points, bar labels) fits in every row;
          // a group of panels drawing layout marks only has nothing to fit.
          const heights = unfitted.map(() => Number.POSITIVE_INFINITY);
          groupOf.forEach((g, i) => {
            if (drawsIn[i]) heights[g] = Math.min(heights[g]!, plotHs[i]!);
          });
          const heightOf = (g: number) => (heights[g]! < Infinity ? heights[g]! : plotHeight);
          // Group `g`'s context, its labels fitting as the panels `drawing` its
          // plan draw them: its rows of its height, or a row of another.
          const fitIn = (g: number, drawing: (i: number) => boolean): AxisContext => {
            const meets =
              (xHas.includes(true) || offX) &&
              meetsIn(
                axis,
                panelIndexes.filter((i) => groupOf[i] === g && drawing(i)),
                (i) => labeled[i]!,
                (i) => plotYs[i]!,
              );
            return meets ? { ...unfitted[g]!, meets } : unfitted[g]!;
          };
          const contexts = unfitted.map((_, g) => fitIn(g, (i) => plotHs[i] === heightOf(g)));
          const plans: AxisPlan[] = [];
          // Groups of panels with nothing to show along y have no y labels.
          const empty = new Set<number>();
          // With x scales of their own, a y group's panels are read by x group:
          // what the panels of both draw, within that x group's domain.
          const crossed =
            byX &&
            (groups
              ? layout!.across(split, groupOf, xGroupAt)
              : [xMarks.map((among, h) => [h, among] as const)]);
          drawnOn.forEach((among, g) => {
            if (contexts[g]!.type === "band") {
              plans[g] = planCategories(plotTop, heightOf(g), groupOf.indexOf(g));
              return;
            }
            const parts = crossed
              ? crossed[g]!.map(([h, those]) => part(onScale(those, axis), h))
              : [part(among, 0)];
            // A group's own type: a subplot's log or time axis.
            const { type: own, spec } = contexts[g]!;
            // A change of view playing draws its own range (only in charts of one panel).
            const playing = groups ? undefined : this.#transition?.get(axis);
            const view = playing?.range ?? this.#viewAs(axis as ScaleName, keys[g]!, own);
            const ends = domainEnds(spec?.domain, this.#config.timeZone);
            const fixed = view ? oriented(view, ends, among, "y") : ends;
            const source = playing ? "drawn" : fixed ? "set" : "fit";
            // A group shows something when its marks place a value along y,
            // annotations included; the extent of a fixed shared domain is not read.
            const extent = groups || !fixed ? this.#yData(parts, own, spec) : undefined;
            if (groups && !extent) empty.add(g);
            const base = fixed ? usableDomain(fixed, own) : valueDomain(extent, own);
            // Where its ticks go: a change of view playing says; else a lone instant fitted.
            const ticks = playing ? playing.ticks : fixed ? undefined : loneInstant(extent, own);
            plans[g] = planValueAxis(contexts[g]!, base, among, source, heightOf(g), ticks);
          });
          // Every panel's plan: its group's moved to its row. A row of another
          // height than the group's keeps the group's domain with ticks for its height.
          const byPanel = split.keys.map((_, i) => {
            const g = groupOf[i]!;
            const plan = plans[g]!;
            const context = contexts[g]!;
            const size = plotHs[i]!;
            const y = plotYs[i]!;
            if (size === heightOf(g)) return shiftPlan(plan, context, y - plotTop);
            if (context.type === "band") return planCategories(y, size, i);
            const [d0, d1] = plan.scale.domain;
            const count = tickCount(context.spec, size);
            const sized = planAxis(
              fitIn(g, (k) => k === i),
              [d0!, d1!],
              [y + size, y],
              count,
              plan.within,
            );
            return { ...sized, padded: plan.padded, fitted: plan.fitted };
          });
          // Whether a group shows categories, which may be none.
          const banded = (i: number) => contexts[groupOf[i]!]!.type === "band";
          return {
            axis,
            drawsIn,
            groups,
            groupOf,
            keys,
            contexts,
            plans: byPanel,
            empty,
            own,
            banded,
            labeled,
          };
        },
      };
    };
    const ySides = valueAxes.map(sideY);
    const leftSide = ySides[0]!;
    /** Those of `yAxes`. */
    const named = ySides.filter(({ axis }) => !isScaleName(axis));
    // Their plans, once planned (below).
    let yPlans: readonly PlannedAxis[] = NO_AXES;
    // How far y labels reach past their end ticks: half their box, or half
    // their text. Boxes reaching further than the half of the base text the
    // spacing has always kept get room for it (`yOver`).
    const textReach = Math.ceil(theme.fontSize / 2);
    let yReachAll = 0;
    let yOver = 0;
    let yBoxed = false;
    for (const i of panelIndexes)
      for (const side of ySides)
        if (side.labeled[i])
          // As each layer the guides list writes them, or the axis' style.
          for (const paint of this.#compiled?.axes?.tickLabels(side.axis, i, styles) ?? [
            styles.axisText("tickLabel", side.axis, i),
          ]) {
            const reach = Math.ceil((paint.background ? textHeight(paint) : paint.size) / 2);
            yReachAll = Math.max(yReachAll, reach);
            if (paint.background) {
              yBoxed = true;
              yOver = Math.max(yOver, reach - textReach);
            }
          }
    const head = this.#furniture(
      entries,
      [...parts.values()],
      measure,
      showY || otherData,
      yOver,
      base,
      split,
      placement,
    );
    // x labels go under the lowest panel with axes of each column, and under
    // every panel when the panels of a column have x scales of their own, as
    // each panel's `show` setting (a subplot's own over the chart's) says.
    const xBetween = xScope === "panel" || xScope === "row" || config.x?.repeat === "all";
    const panelX = (i: number) => (layout ? layout.panelAxis("x", i, config.x) : config.x);
    const xEligible = split.keys.map((_, i) => axesIn(i) && (panelX(i)?.show ?? true));
    const xOuter =
      placement?.labels("x", true, xGroupAt, xEligible, config.x?.repeat, xBetween) ?? xEligible;
    const labelsX = (i: number) => xOuter[i]!;
    const showX = xOuter.includes(true);
    /** How panel `i`'s axis of scale `axis` writes its tick labels. */
    const tickPaint = (axis: string, i: number) => styles.axisText("tickLabel", axis, i);
    // Room under the plot before the x labels' line of text: more for large
    // text, whose labels sit further below the axis, and below the reach of
    // y labels' boxes, which would cover the first and last.
    const xShown = panelIndexes.filter(labelsX);
    const xLabelPaints = xShown.length
      ? xShown.map((i) => styles.axisText("tickLabel", "x", i))
      : [theme.style.tickLabel];
    const yReach = yOver && textReach + yOver;
    // Where either has boxes, x labels go below the y labels' reach, their
    // line (and box) starting half its leading above the hanging point.
    const xGap = (paint: TextPaint) =>
      Math.max(
        tickLabelGap(paint.size),
        yBoxed || paint.background ? yReachAll + 2 + (paint.lineHeight - paint.size) / 2 : 0,
      );
    const xLabels = TICK + GAP + Math.max(...xLabelPaints.map(xGap)) - tickLabelGap(0);
    // The room their text takes: a line, or as category names are written
    // (below). Number and time labels are planned after it is kept: the
    // guides lay out those a format writes in lines (see `CompiledAxes`).
    const xLine = tallest(xLabelPaints);
    let xLineHeight = xLine;
    const xTicks = (context: AxisContext, size: number) => tickCountOf(context, size, true);
    // Axes the guides list take room of their own: rows and turned labels
    // below the plots, axes above and beside them (see CompiledAxes).
    const guided = this.#compiled?.axes;
    const xLabeled = split.keys.map((_, i) => labelsX(i));
    // Each panel's instance of a scale an axis shows: a scale of the
    // chart's own's, else x's or the value axis' (y's for others).
    const groupOf = (scale: string, along: "x" | "y") =>
      ownScales?.groupOf(scale) ??
      (along === "x" ? xGroupAt : (ySides.find(({ axis }) => axis === scale) ?? leftSide).groupOf);
    const axesState = (y: boolean[], yRight: boolean[], rooms?: AxesState["rooms"]): AxesState => ({
      measure,
      xRoom: xLabels + xLineHeight,
      xLabelLines: xLineHeight,
      xGap: (i) => xGap(styles.axisText("tickLabel", "x", i)),
      styles,
      surface: surface(theme),
      width,
      height,
      head,
      columns,
      headers: header + columnHeader > 0,
      labeled: { x: xLabeled, y, yRight },
      named,
      rooms,
      drawsY: leftIn,
      ...(placement?.cells && {
        cells: placement.cells(
          groupOf,
          panelIndexes.map(axesIn),
          leftIn,
          head.left + EDGE,
          width - head.right - EDGE,
        ),
      }),
      plan: (scale, i, pixels, start) => {
        if (scale !== "x") {
          // A scale of the chart's own may be planned before the value
          // axes are (for axes along x, `across`), when `yPlans` is empty.
          const side = yPlans.find(({ axis }) => axis === scale);
          return side
            ? side.plans[i]
            : ownScales?.plan(scale, i, pixels || plotHs[i]!, !!pixels, start);
        }
        const h = xGroupAt[i]!;
        const context = xContexts[h]!;
        return context.type === "band"
          ? planCategoriesX(h, [0, pixels])
          : planAxis(context, xDomains[h]!, [0, pixels], xTicks(context, pixels), xLone[h]);
      },
    });
    /**
     * Whether neighbouring labels of the axis of scale `axis` over `panels`
     * meet as they are drawn: as an axis the guides list draws the scale's
     * plan (along y where each panel's plot stands, `plotAt`), else as the
     * model's axis labels the panels `labeled` says, in each of their
     * paints; undefined where nothing labels it, whose ticks then keep their
     * count (see `AxisContext.meets`).
     */
    const meetsIn = (
      axis: string,
      panels: readonly number[],
      labeled: (i: number) => boolean,
      plotAt?: (i: number) => number,
    ): LabelsMeet | undefined => {
      const drawn = guided?.labelsMeet(axis, panels, guidesState!, plotAt);
      if (drawn !== undefined) return drawn || undefined;
      const paints: TextPaint[] = [];
      for (const i of panels) {
        const paint = labeled(i) && styles.axisText("tickLabel", axis, i);
        if (paint && !paints.includes(paint)) paints.push(paint);
      }
      return paints.length > 0 ? labelsMeet(paints, measure, axis === "x") : undefined;
    };
    // Avoid layout jitter while data streams: margins grow at once but only
    // shrink when the size or configuration changes.
    const layoutKey = `${width}x${height}`;
    const lastKey = this.#layoutKey;
    const sameLayout = layoutKey === lastKey;
    // x's category names, for each instance of the scale: what its panels write.
    const naming = guided && xContexts.some(({ type }) => type === "band") && axesState([], []);
    // Names between rows of panels share the height.
    const nameDepth = nameRoom(height / (xBetween ? Math.ceil(panelCount / columns) : 1));
    const widestPlot = (width - head.left - head.right) / (placement?.cells ? 1 : columns);
    let namesAbove = false;
    const xNames = xContexts.map(({ type }, h): AxisNames | undefined => {
      if (type !== "band") return undefined;
      const list = bandsOf("x", xGroupAt.indexOf(h));
      const { texts } = list;
      let paint = theme.style.tickLabel;
      let widest = 0;
      let room = numericBands(list) ? 0 : Number.POSITIVE_INFINITY;
      for (const i of panelIndexes) {
        if (xGroupAt[i] !== h) continue;
        const listed = naming ? guided.names(naming, i) : undefined;
        if (listed === false || (!listed && !labelsX(i))) continue;
        const own = listed || { paint: tickPaint("x", i), most: room };
        namesAbove ||= !!listed && listed.above;
        // Of the styles they are written in, the widest decides.
        const wide =
          textWidth("", own.paint, measure) + this.#widest(texts, measure, own.paint.css);
        if (wide > widest) [paint, widest] = [own.paint, wide];
        room = Math.min(room, own.most);
      }
      // Names nothing writes have nowhere to go.
      if (!widest) room = 0;
      const lines = texts.reduce((most, text) => Math.max(most, lineCount(text)), 1);
      const most = Math.min(room, nameDepth);
      return { texts, paint, measure, widest, lines, room, most, share: nameRoom(widestPlot) };
    });
    const planCategoriesX = (
      h: number,
      range: readonly [number, number],
      edge?: number,
    ): AxisPlan =>
      planNames(
        xNames[h]!,
        bandsOf("x", xGroupAt.indexOf(h)),
        range,
        padding("x"),
        nameFits[h]!.way,
        edge,
      );
    // The ways they are written: the last scene's while its layout and names
    // stay, else the first that may fit, over plots as wide as the chart
    // could make them. Where one does not fit the plots placed with it, the
    // scene is laid out again with the next (below), so that each way is
    // judged with its own margins.
    const heldWay = (h: number) => (lastKey && this.#names.get(xKeys[h]!)?.way) || 0;
    const stepOf = (h: number, size: number) => size / (xNames[h]!.texts.length + padding("x"));
    const nextFit = (names: AxisNames, h: number, way: number) =>
      fitNames(names, stepOf(h, widestPlot), heldWay(h), way);
    const nameFits =
      again.names ??
      xNames.map((names, h): NamesFit => {
        if (!names) return { way: 0, depth: 0 };
        const last = this.#names.get(xKeys[h]!);
        return sameLayout && last?.texts === names.texts ? last : nextFit(names, h, 0);
      });
    const relay = (names: readonly NamesFit[]) => {
      this.#layoutKey = lastKey;
      this.#refused = undefined;
      return this.#sceneOf(measure, clouds, { ...again, names });
    };
    for (const i of xShown) xLineHeight = Math.max(xLineHeight, nameFits[xGroupAt[i]!]!.depth);
    // What the guides read of the scene before y is planned.
    const rightLabeled = ySides.find(({ axis }) => axis === "yRight")?.labeled ?? [];
    const guidesState = guided && axesState(leftSide.labeled, rightLabeled);
    xContexts.forEach((context, h) => {
      const meets = meetsIn(
        "x",
        panelIndexes.filter((i) => xGroupAt[i] === h),
        labelsX,
      );
      // Labels are drawn where the group has data: those of empty axes are not measured.
      if (meets && xHas[h]) xContexts[h] = { ...context, meets };
    });
    // The guides read which panels label y, for how far their labels reach.
    const across = guided?.across(guidesState!);
    // Panels' layouts keep room for listed axes above the panels drawing them.
    const top = head.top + (placement ? 0 : (across?.top ?? 0));
    const xLabelHeight = xLineHeight + (across?.bottom ?? 0);
    // In a layout of cells, each panel's x labels take their own room under
    // its plot: a room of its own holds them (see `CompiledAxes.across`).
    const xLabelsAt = (i: number) => xLineHeight + (across?.bottoms[i] ?? 0);
    // Each x scale's title goes once, under the last panel labeled with it
    // (see xTitleOf), or in a layout of cells, each labeled panel's own; only
    // those panels' title styles are read.
    const titleAt = xContexts.map(() => -1);
    for (const i of xShown) titleAt[xGroupAt[i]!] = i;
    // Titles of parts are text by now: the guide compiler writes them (guides/titles.ts).
    const ownTitle = (i: number) =>
      xOuter[i] ? (panelX(i)?.title as string | undefined) : undefined;
    const xTitled = placement?.cells
      ? panelIndexes.filter(ownTitle)
      : titleAt.filter((i, h) => i >= 0 && xContexts[h]!.spec?.title);
    const xTitleHeight = tallest(
      xTitled.map((i) => styles.axisText("axisTitle", "x", i)),
      xTitled.map((i) =>
        placement?.cells
          ? ownTitle(i)
          : (xContexts[xGroupAt[i]!]!.spec?.title as string | undefined),
      ),
    );
    const xTitle = xTitled.length ? xTitleHeight + GAP : 0; // y labels' boxes reach below the bottom tick as far as above the top one.
    const below =
      Math.max(
        (showX ? xLabels + xLabelHeight + xTitle : 0) + (head.auto("bottom") ? (showX ? 2 : 4) : 0),
        yReach,
      ) + head.lift;
    // A change of view playing keeps the margins of the view it ends at,
    // planned on its first frame: passing tick labels move nothing, and are
    // never kept for later scenes.
    const moving = this.#transition !== null;
    const frozen = sameLayout && moving;
    const keep = frozen ? "frozen" : sameLayout ? "grow" : "reset";
    if (!sameLayout) this.#laidAnew = true;
    // An alignment group's floors, which the scene lays out without once it
    // refuses them (see `scene`).
    const floors = this.alignFloors;
    /**
     * A failed placement under floors aborts this attempt: the other axis'
     * plans may also depend on them, so `scene` replans both without floors.
     */
    const holding = <T>(along: "wide" | "tall", place: () => T): T => {
      try {
        return place();
      } catch (error) {
        if (!floors || !failed(error)) throw error;
        const asked = along === "wide" ? floors[0]! + floors[1]! : floors[2]! + floors[3]!;
        this.#refused = [asked, (along === "wide" ? width : height) - asked, along];
        throw error;
      }
    };
    const navigator = config.navigator;
    // Each panel's plot, from top to bottom; one panel takes the height left,
    // and a navigator's strip goes under the x axis when it leaves room for it.
    let strip = navigator ? navigator.room(height - top - below) : 0;
    // What the chart keeps under everything: its legends below, and what a
    // floor adds under the plots and what stands under them.
    let lift = head.lift;
    const placeY = (top: number, below: number, chartHead: typeof head, held?: number) =>
      placement?.vertical({
        refittingInsets: !!again.insets,
        height,
        top,
        below,
        space: {
          xBetween,
          ownX: xGroups !== undefined,
          showX,
          xLabels,
          lineHeight: xLabelHeight,
          line: xLine,
          xTitle,
        },
        head: chartHead,
        yOver,
        yReach,
        styles,
        ySides,
        axes: panelIndexes.map(axesIn),
        over: panelIndexes.map((i) => (across?.over[i] ? across.tops[i]! : 0)),
        guided: across,
        under: panelIndexes.map((i) =>
          labelsX(i) ? xLabels + xLabelsAt(i) + (ownTitle(i) ? xTitleHeight + GAP : 0) : 0,
        ),
        navigator,
        keep,
        floors: floors && [floors[2]!, floors[3]!],
        strip: held,
        room: this,
      }) ?? { ys: [top], hs: [Math.max(10, height - top - below - strip)], top, strip };
    // Names of more than a line leave the plots the least height, or stay flat.
    const arranged = nameFits.some(({ way }) => way > 0 && way < THINNED);
    const flatten = () =>
      relay(nameFits.map((fit, h) => (xNames[h] ? nextFit(xNames[h], h, THINNED) : fit)));
    let placed: ReturnType<typeof placeY>;
    try {
      placed = holding("tall", () => placeY(top, below, head));
    } catch (error) {
      if (arranged && failed(error)) return flatten();
      throw error;
    }
    if (arranged && Math.max(...placed.hs) < LEAST_PLOT) return flatten();
    // What the plots' envelope leaves above and below them.
    const envelopeY = (ys: readonly number[], hs: readonly number[]) => [
      Math.min(...ys),
      height - Math.max(...ys.map((y, i) => y + hs[i]!)),
    ];
    // With floors, what the chart needs above and below its plots.
    const needY = floors && (placed.needs ?? envelopeY(placed.ys, placed.hs));
    // Floors past it move the plots in, with what stands above and under
    // them, in whole pixels, as floors are.
    const floorY = floors && !placed.needs && [floors[2]!, floors[3]!];
    const toY = floorY && needY!.map((need, s) => Math.ceil(Math.max(need, floorY[s]!)) - need);
    if (toY && (toY[0]! > 0 || toY[1]! > 0)) {
      lift += toY[1]!;
      placed = holding(
        "tall",
        // The navigator's strip stays as the chart's own placement laid it out.
        () => placeY(top + toY[0]!, below + toY[1]!, { ...head, lift }, placed.strip),
      );
      // Floors that leave a plot under 10 pixels are refused, as across.
      const shortest = placement
        ? Math.min(...placed.hs)
        : height - top - toY[0]! - below - toY[1]! - strip;
      if (floors && shortest < 10) this.#refused = [height - shortest, shortest, "tall"];
    }
    const { ys: plotYs, hs: plotHs, top: plotTop } = placed;
    strip = placed.strip;
    // The first panel's height plans the axes of charts with equal rows.
    const plotHeight = plotHs[0]!;
    const tickCount = (spec: AxisOptions | undefined, size: number) =>
      tickCountOf({ spec } as AxisContext, size, false);
    /**
     * A continuous axis over `range` (`pixels` long) from `base`, found as
     * `source` says, with `count` ticks. Domains and views set are shown as
     * they are, unless padding is given; fitted ones are rounded (`nice`),
     * their ticks on the rounded values, then widened by the padding given
     * or by `clear`, for what marks draw past their values, and run from
     * high to low where `marks` ask (`Mark.descends`). Ranges drawn already
     * have their padding, and say what their ticks were chosen in (`within`);
     * a fitted range's `within` is the instant its marks place where they
     * place one (`loneInstant`), and none otherwise.
     */
    const planRange = (
      context: AxisContext,
      base: [number, number],
      source: RangeSource,
      pixels: number,
      range: readonly [number, number],
      count: number,
      nice: boolean,
      clear: (rounded: [number, number]) => [number, number],
      within: readonly [number, number] | null | undefined,
      marks: readonly MarkSeries[],
      axis: "x" | "y",
    ): AxisPlan => {
      const { padding } = context;
      const rounded = source === "fit" ? niceAxisDomain(base, context, count, nice) : base;
      const domain =
        padding && source !== "drawn"
          ? padding.pad(rounded, pixels)
          : source !== "fit"
            ? base
            : clear(rounded);
      // Only a fitted lone instant overrides the usual range. Drawn
      // ranges keep their inner ticks with explicit padding; otherwise
      // they tick the whole displayed domain, including glyph clearance.
      const ticksIn =
        source === "fit" && within
          ? within
          : !padding
            ? nice
              ? rounded
              : domain
            : source === "drawn"
              ? (within ?? padding.unpad(base, pixels))
              : rounded;
      const down = source === "fit" && descends(marks, axis);
      const turn = (d: readonly [number, number]) => (down ? ([d[1], d[0]] as const) : d);
      const plan = planAxis(context, turn(domain), range, count, turn(ticksIn));
      if (padding) plan.padded = pixels;
      if (source === "fit") plan.fitted = true;
      return plan;
    };
    /** A continuous y axis for the marks on one side, from `base`, found as `source` says. */
    const planValueAxis = (
      axisContext: AxisContext,
      base: [number, number],
      sideMarks: readonly MarkSeries[],
      source: RangeSource,
      size: number,
      within?: readonly [number, number] | null,
    ): AxisPlan => {
      const { spec } = axisContext;
      const sideDrawn = sideMarks.filter(({ series }) => series.length > 0);
      return planRange(
        axisContext,
        base,
        source,
        size,
        [plotTop + size, plotTop],
        tickCount(spec, size),
        source === "fit" && (spec?.nice ?? !sideDrawn.some(({ mark }) => mark.tight)),
        (rounded) => padDomain("y", rounded, size, axisContext, sideDrawn),
        within,
        sideMarks,
        "y",
      );
    };

    /** The category y axis of panel `i` over the plot from `y`, `size` tall. */
    const planCategories = (y: number, size: number, i: number): AxisPlan => {
      // Categories read top to bottom; bands of numbers rise like a numeric
      // axis. The panel's own bands say which: another's may be categories.
      const upward = numericBands(bandsOf("y", i));
      const paint = leftSide.eligible[i] ? tickPaint("y", i) : theme.style.tickLabel;
      // Long category names are shortened rather than squeezing the plot.
      return planBandAxis(
        bandsOf("y", i),
        upward ? [y + size, y] : [y, y + size],
        padding("y"),
        paint,
        nameRoom(width),
        measure,
      );
    };
    yPlans = ySides.map((side) => side.plan());
    const leftY = yPlans[0]!;
    const rightY = yPlans.find(({ axis }) => axis === "yRight");
    // Whether the left axis has anything to label: a band axis may have no bands.
    const leftData =
      !leftY.contexts.every(({ type }) => type === "band") || (bands.y?.keys.length ?? 0) > 0;
    if (!(leftData || otherData)) xHas.fill(false);
    const hasData = xHas.includes(true) || ((leftData || otherData) && offX);
    /** Names the scale panel `i` shares on a side: "" when every panel does. */
    const groupKey = (side: typeof leftY, i: number) => side.keys[side.groupOf[i]!]!;
    // Subplots show, title, and grid each panel's y axes as its own settings
    // say; other charts title the chart's once.
    const panelAxis = (i: number, axis = "y") =>
      layout ? layout.panelAxis(axis, i, optionsOf(axis)) : optionsOf(axis);
    /**
     * Where a side's y labels go: beside each row's first panel on the left
     * and its last on the right, or beside every panel when panels have
     * scales of their own there (and in subplots), of the panels `drawn`
     * that show the axis. Its widest labels and its title decide its
     * margin, and with labels beside every panel, the gaps between columns.
     */
    const yLabels = (side: typeof leftY | undefined, labeled = side?.labeled ?? []) => {
      const right = side !== leftY;
      const axis = right ? "yRight" : "y";
      // Labels beside every panel need room between columns, as of scales of their own.
      const own = !!side?.own;
      const labelsOf = (i: number) =>
        hasData && (right || leftData) && !side!.empty.has(side!.groupOf[i]!)
          ? side!.plans[i]!.labels
          : [];
      // Each labeled panel's room for its labels: its widest, and in a box
      // its padding too, past the gap for their size, as x labels stand.
      const reach = labeled.map((l, i) => {
        if (!l) return 0;
        const paint = tickPaint(axis, i);
        const boxed = paint.background ? paint.padding[1] + paint.padding[3] : 0;
        // As drawn: labels of several lines as wide as their widest.
        const widest = Math.max(0, ...labelsOf(i).map((label) => measure(label, paint.css)));
        return Math.ceil(widest + (widest && boxed)) + tickLabelGap(paint.size);
      });
      const room = Math.max(0, ...reach);
      // Subplots title each panel's axis, other charts it once, beside the
      // first labeled panel (see the y axes below): only those read styles.
      const first = labeled.indexOf(true);
      const titled = panelIndexes.filter(
        (i) => labeled[i] && (config.panels || i === first) && panelAxis(i, axis)?.title,
      );
      const titleHeight = tallest(
        titled.map((i) => styles.axisText("axisTitle", axis, i)),
        titled.map((i) => panelAxis(i, axis)?.title as string | undefined),
      );
      const title = titled.length ? titleHeight + GAP : 0;
      return {
        labeled,
        labelsOf,
        reach,
        room,
        title,
        titled,
        titleHeight,
        first,
        own,
      };
    };
    const acrossFloors = floors ?? NO_FLOORS;
    const alignedX = acrossFloors[0] || acrossFloors[1];
    // With horizontal floors we may put a shared axis back after measuring
    // the plots without it. Keep the original labels for that case.
    const leftLabels = yLabels(leftY, alignedX ? leftY.labeled.slice() : undefined);
    const rightLabels = yLabels(rightY, alignedX ? rightY?.labeled.slice() : undefined);
    const placing =
      guided && axesState(leftLabels.labeled, rightLabels.labeled, [leftLabels, rightLabels]);
    // Band axes and horizontal marks' y axes label positions. Subplots
    // can place those beside a panel with vertical value axes.
    const rightValues = (i: number) => !rightY!.banded(i);
    const leftValues = (i: number) =>
      !leftY.banded(i) &&
      !split.panels[i]!.some(
        ({ mark }, m) => mark.along === "y" && split.members?.[i]?.[m] !== false,
      );
    // The shared axis that gives way next: the right one, then the left.
    const nextShared = () =>
      rightLabels.labeled.some((l, i) => l && rightValues(i))
        ? "right"
        : leftLabels.labeled.some((l, i) => l && leftValues(i)) ||
            (placing && guided.movedY(placing, leftValues))
          ? "left"
          : undefined;
    // Yield a whole axis, leaving the scale and its reading format intact.
    // A change of view in progress keeps the axes of its destination.
    const setHidden = (name: string, hidden = true) => {
      const right = name === "right";
      const side = right ? rightY : leftY;
      const labels = right ? rightLabels : leftLabels;
      const value = right ? rightValues : leftValues;
      labels.labeled.forEach((_, i) => {
        labels.labeled[i] = side!.labeled[i]! && !(hidden && value(i));
      });
      if (placing && !right) {
        if (hidden) placing.omitLeft = value;
        else delete placing.omitLeft;
      }
      Object.assign(labels, yLabels(side, labels.labeled));
    };
    // Restoring an axis just because its own caption made the plot
    // shorter would make the caption appear and disappear each frame.
    // A change in the group's horizontal margins gives it a new width.
    const floorsMoved =
      acrossFloors[0] !== this.#yieldedFloors[0] || acrossFloors[1] !== this.#yieldedFloors[1];
    const held =
      frozen ||
      again.caption ||
      (sameLayout && !floorsMoved && this.#caption.room > 0 && !!config.omissionCaption);
    if (held) for (const name of this.#yielded.filter(sharedAxis)) setHidden(name);
    // Every axis is tried first, each scene.
    let yielded = held ? this.#yielded : NO_AXES;
    let beside = placing && guided.beside(placing, yielded, !frozen);
    const declared = () => (placing && named.length > 0 ? guided.omitted() : NO_AXES);
    this.#layoutKey = layoutKey;
    // Each panel's plot from left to right, and where x plans start (the
    // leftmost plot's left edge).
    let left = 0;
    let plotXs: number[] = [];
    let plotWs: number[] = [];
    // Each x group is planned over its narrowest panel with axes, so what
    // marks draw past their values fits in every panel.
    let groupWidths: number[] = [];
    // Each x group's plan for panels `plotWidth` wide, the first starting at
    // `left`; over a domain other than the group's, as a navigator's strip
    // plans the unzoomed one.
    const planX = (
      plotWidth: number,
      h: number,
      shown = xDomains[h]!,
      source = xSources[h]!,
      within?: readonly [number, number],
      start = left,
    ): AxisPlan => {
      const context = xContexts[h]!;
      const { type, spec } = context;
      if (type === "band") return planCategoriesX(h, [start, start + plotWidth]);
      // Room at the ends is time shown: on axes with breaks, positions.
      return planRange(
        context,
        shown,
        source,
        plotWidth,
        [start, start + plotWidth],
        xTicks(context, plotWidth),
        source === "fit" && (spec?.nice ?? xMeasures[h]!),
        (rounded) => padDomain("x", rounded, plotWidth, context, xDrawn[h]),
        within,
        xMarks[h]!,
        "x",
      );
    };
    let xPlans: AxisPlan[] = [];
    // Where each group's first label starts and last one ends, by plot
    // width, as if the plot started at `left`; undefined without labels.
    const ends = new Map<string, readonly [number, number] | undefined>();
    /** Plans each x group for plots `widths` wide (by panel), x plans starting at `start`. */
    const planColumns = (start: number, widths: readonly number[]) => {
      left = start;
      groupWidths = xContexts.map(() => Number.POSITIVE_INFINITY);
      for (let i = 0; i < panelCount; i++) {
        const h = xGroupAt[i]!;
        if (axesIn(i)) groupWidths[h] = Math.min(groupWidths[h]!, widths[i]!);
      }
      groupWidths = groupWidths.map((w) => (w < Infinity ? w : widths[0]!));
      // A change of view playing says where its ticks are.
      xPlans = xContexts.map((_, h) =>
        planX(groupWidths[h]!, h, undefined, undefined, playingX?.ticks ?? xLone[h]),
      );
      ends.clear();
    };
    /**
     * Group `h`'s plan over a column `size` wide starting at `left`: the
     * group's own, or for a wider column, the group's domain with ticks for it.
     */
    const sizedPlan = (h: number, size: number): AxisPlan => {
      const plan = xPlans[h]!;
      if (size === groupWidths[h]) return plan;
      const context = xContexts[h]!;
      const range = [left, left + size] as const;
      if (context.type === "band") return planCategoriesX(h, range);
      const [d0, d1] = plan.scale.domain;
      const sized = planAxis(context, [d0!, d1!], range, xTicks(context, size), plan.within);
      return { ...sized, padded: plan.padded, fitted: plan.fitted };
    };
    const labelEnds = (h: number, size: number, i: number) => {
      // Panels' labels differ only by their paints' font and box; where the
      // guides list axes, by what each panel draws.
      const paint = tickPaint("x", i);
      const key = `${h} ${size} ${paint.css} ${paint.background && paint.padding} ${placing ? i : ""}`;
      if (!ends.has(key)) {
        const plan = sizedPlan(h, size);
        const { scale, ticks, labels } = plan;
        const last = ticks.length - 1;
        // Labels are centered on their ticks (turned names end at them),
        // with their boxes, the furthest of them whichever they are (a long
        // one inside, the first on the right where the domain runs down);
        // axes the guides list say where theirs reach.
        const ofEnds = (): [number, number] | undefined => {
          let [lo, hi] = [Infinity, -Infinity];
          ticks.forEach((tick, k) => {
            // Blank labels (a log axis' unlabelled ticks) draw nothing.
            if (!labels[k]) return;
            const at = scale.map(tick);
            const size = textWidth(labels[k], paint, measure);
            const half = plan.angle
              ? textDepth(0, paint.background ? textHeight(paint) : paint.size, 90 + plan.angle) / 2
              : size / 2;
            const back = plan.angle ? textDepth(size, 0, 90 + plan.angle) + half : half;
            [lo, hi] = [Math.min(lo, at - back), Math.max(hi, at + half)];
          });
          return lo <= hi ? [lo, hi] : undefined;
        };
        ends.set(key, placing ? guided.ends(plan, placing, i) : last < 0 ? undefined : ofEnds());
      }
      return ends.get(key);
    };
    // Where panel `i`'s labels reach over a plot `size` wide, where they need room.
    const reachOf = (i: number, size: number) => {
      const h = xGroupAt[i]!;
      return (labelsX(i) || placing) && xHas[h] ? labelEnds(h, size, i) : undefined;
    };
    // x ticks: the margins widen if the first or last label would be
    // clipped, by up to a quarter of the width each: labels that cannot fit
    // must not squeeze the plots away.
    const edgeRoom = Math.floor(width / 4);
    const widens = hasData && (showX || !!placing);
    const kept = this.#margins;
    // Value axes giving way, or drawn again, change what the plots stand
    // between: margins across start anew rather than grow.
    const axesChanged = () =>
      yielded !== this.#yielded &&
      (yielded.length !== this.#yielded.length ||
        yielded.some((name, i) => name !== this.#yielded[i]));
    // So do those of names and rooms that took more (`CompiledAxes.beside`),
    // and any that would have a name or an axis give way. End labels measured
    // at old floors must not widen a trial that happens to restore the
    // previous scene's axes.
    let anew = false;
    const keepX = () =>
      keep === "grow" &&
      (anew || floorsMoved || axesChanged() || (beside && beside.level < kept.level!))
        ? "reset"
        : keep;
    // Panels from left to right at `across`, an alignment group's floors (or
    // none): the margins to keep, what the chart needs with floors, and how
    // wide its narrowest plot would be.
    const placeAcross = (across: readonly number[] | undefined, final = false) => {
      const placedX = placement?.horizontal({
        width,
        head,
        sides: [leftLabels, rightLabels],
        beside,
        kept,
        keep: keepX(),
        floors: across && [across[0]!, across[1]!],
        labels: (i) => {
          const room: [number, number] = [0, 0];
          split.panels[i]!.forEach(({ mark }, m) => {
            if (split.members?.[i]?.[m] === false) return;
            const size = mark.roomPlaced
              ? this.#placedRooms.get(`${split.keys[i]}\n${mark.spec.id ?? this.#positions[m]}`)
              : this.#markRooms.get(mark);
            if (!size) return;
            room[0] = Math.max(room[0], size[0]);
            room[1] = Math.max(room[1], size[1]);
          });
          return room;
        },
        widens,
        ends: reachOf,
        plan: planColumns,
        final,
        room: this,
      });
      if (placedX) {
        ({ xs: plotXs, ws: plotWs } = placedX);
        left = placedX.left;
        return {
          margins: placedX.kept ?? kept,
          needX: placedX.needs,
          narrowest: Math.min(...plotWs),
        };
      }
      // One panel: the widest label starts at the chart's edge inset, in line
      // with the title, and the right labels and title decide the right margin.
      let from =
        head.left +
        leftLabels.room +
        (leftLabels.room && leftLabels.title) +
        (head.auto("left") ? EDGE : 0) +
        (beside?.left ?? 0);
      const rightRoom = rightLabels.room + (beside?.right ?? 0);
      let to =
        head.right +
        (rightRoom && rightRoom + rightLabels.title) +
        (head.auto("right") ? (rightRoom ? EDGE : 12) : 0);
      if (frozen) [from, to] = [kept.left, kept.right];
      else if (keepX() === "grow")
        [from, to] = [Math.max(from, kept.left), Math.max(to, kept.right)];
      const own = [from, to];
      if (across)
        [from, to] = [Math.ceil(Math.max(from, across[0]!)), Math.ceil(Math.max(to, across[1]!))];
      const placeOne = () => {
        plotXs = [from];
        plotWs = [Math.max(10, width - from - to)];
        planColumns(from, plotWs);
      };
      placeOne();
      // Widen until the labels fit or the limits are reached. Whatever still
      // needs more after a few passes goes straight to its limit, so the
      // margins kept for the next scene are ones that scene keeps too.
      for (let pass = 0; pass < 10 && widens && !frozen; pass++) {
        const end = reachOf(0, plotWs[0]!);
        if (!end) break;
        const widen = (current: number, need: number) =>
          need <= current
            ? current
            : Math.max(current, pass < 3 ? Math.min(need, edgeRoom) : edgeRoom);
        // End labels may stand under marks' labels' tracks.
        const over = head.outerInset[0] + (head.auto("left") ? 2 : 0) - end[0];
        const past = end[1] - (width - head.outerInset[1] - (head.auto("right") ? 2 : 0));
        const nextFrom = over > 0.5 ? widen(from, from + Math.ceil(over)) : from;
        const nextTo = past > 0.5 ? widen(to, to + Math.ceil(past)) : to;
        if (nextFrom === from && nextTo === to) break;
        [from, to] = [nextFrom, nextTo];
        placeOne();
      }
      if (!across)
        return { margins: { left: from, right: to, columnGap: 0 }, narrowest: plotWs[0]! };
      // Past a floor, what it takes; under one, its own room, or as far as
      // its end labels reach at the width drawn, as it would widen for them
      // (not passing labels while a change of view plays).
      const end = widens && !frozen ? reachOf(0, plotWs[0]!) : undefined;
      const reach = end
        ? [
            from + head.outerInset[0] + (head.auto("left") ? 2 : 0) - end[0],
            to + end[1] - (width - head.outerInset[1] - (head.auto("right") ? 2 : 0)),
          ]
        : [0, 0];
      const needX = [from, to].map((m, s) =>
        m > across[s]! ? m : Math.max(own[s]!, Math.min(Math.ceil(reach[s]!), edgeRoom)),
      );
      return {
        margins: { left: needX[0]!, right: needX[1]!, columnGap: 0 },
        needX,
        narrowest: width - from - to,
      };
    };
    const tooNarrow = (placed: ReturnType<typeof placeAcross>) =>
      placed.narrowest < 10 && placed.needX?.some((need, s) => acrossFloors[s]! > need);
    const horizontal = holding("wide", () => {
      const attempt = () => {
        try {
          return placeAcross(floors);
        } catch (error) {
          if (!failed(error)) throw error;
          return undefined;
        }
      };
      // The declared axes go first, then the shared right and left axes.
      let placed = attempt();
      // Compare with the chart's needs before any margins give way. A
      // floor overtaking a shrinking margin did not cause the shortfall.
      const constrained =
        !again.yieldShared && (placed ? tooNarrow(placed) : floors?.some(Boolean));
      while (!frozen && (!placed || placed.narrowest < LEAST_PLOT)) {
        const shared = nextShared();
        const gives = beside?.gives;
        // Refuse only if group margins are what made the plot too narrow.
        // Before giving up a shared axis, draw() checks what fits alone.
        if (!gives && (!shared || (constrained && (!placed || tooNarrow(placed))))) break;
        // What is needed now, not margins kept, says whether anything gives
        // way; with nothing to give, the plots stay where they were.
        anew = keepX() === "grow";
        if (!anew) {
          if (!gives) {
            setHidden(shared!);
            yielded = [...yielded, shared!];
          }
          beside = placing && guided.beside(placing, gives ? undefined : yielded);
          yielded = [...declared(), ...yielded.filter(sharedAxis)];
        }
        placed = attempt();
      }
      placed ??= placeAcross(floors, true);
      // A floor may keep all the room an axis would give back. Try it
      // in the finished placement: even with both outer margins pinned,
      // labels between columns can still cost the narrowest plot width.
      if (alignedX && yielded.length && !frozen && !tooNarrow(placed)) {
        // Keep the shared axes first, then declared axes in declaration order.
        for (const name of ["left", "right", ...declared()]) {
          if (!yielded.includes(name) || (held && this.#yielded.includes(name))) continue;
          const previous = yielded;
          yielded = yielded.filter((axis) => axis !== name);
          const shared = sharedAxis(name);
          if (shared) setHidden(name, false);
          beside = placing && guided.beside(placing, yielded);
          const restored = attempt();
          if (restored && restored.narrowest >= placed.narrowest) {
            placed = restored;
          } else {
            yielded = previous;
            if (shared) setHidden(name);
            beside = placing && guided.beside(placing, yielded);
            placed = placeAcross(floors);
          }
        }
      }
      return placed;
    });
    // Category names the plots placed are too narrow for go on to the next
    // way that may fit, and broken ones to the lines they take there.
    if (!frozen) {
      const fits = nameFits.map((fit, h) => {
        const names = xNames[h];
        if (!names) return fit;
        const step = stepOf(h, groupWidths[h]!);
        if (!namesFit(names, step, heldWay(h), fit.way)) return nextFit(names, h, fit.way + 1);
        const depth = depthOf(names, step, fit.way);
        return depth > fit.depth ? { ...fit, depth } : fit;
      });
      if (fits.some((fit, h) => fit !== nameFits[h])) return relay(fits);
    }
    const { margins, needX, narrowest } = horizontal;
    // What the right y labels and the guides' axes there take beside the plots.
    const rightRoom = rightLabels.room + (beside?.right ?? 0);
    // Floors whose margins, with the chart's own, leave a plot under 10
    // pixels are refused, as are those its panels cannot hold.
    if (tooNarrow(horizontal)) this.#refused = [width - narrowest, narrowest, "wide"];
    if (!moving) {
      this.#margins = { ...margins, level: beside?.level };
      this.#names = new Map(
        xNames.flatMap((names, h) =>
          names ? [[xKeys[h]!, { ...nameFits[h]!, texts: names.texts }]] : [],
        ),
      );
      // A resize or a new group margin changes the axes even while counts are held.
      if (this.#captionRead && axesChanged()) this.#captionRead = undefined;
      this.#yielded = yielded;
      this.#yieldedFloors = acrossFloors;
    }
    if (this.alignFloors) {
      const drawnX = [
        Math.min(...plotXs),
        width - Math.max(...plotXs.map((x, i) => x + plotWs[i]!)),
      ];
      const drawnY = envelopeY(plotYs, plotHs);
      const drawn = [...drawnX, ...drawnY];
      const needs = [...(needX ?? drawnX), ...(needY ?? drawnY)].map(Math.ceil);
      this.aligned = {
        needs,
        caps: needs.map((need, s) => (s < 2 && widens ? Math.max(need, edgeRoom) : need)),
        fresh: this.#laidAnew,
        drawn,
        refused: undefined,
      };
    }

    // Panels share their scale's x plan and their y plans, moved to their column and row.
    const shifted = new Map<string, AxisPlan>();
    const xPlanOf = (h: number, i: number) => {
      const key = `${h} ${plotXs[i]} ${plotWs[i]}`;
      let plan = shifted.get(key);
      if (!plan) {
        // Turned names end inside the chart's edge they run to, known once their plot is placed.
        plan = xNames[h]
          ? planCategoriesX(
              h,
              [plotXs[i]!, plotXs[i]! + plotWs[i]!],
              namesAbove ? width - head.outerInset[1] : head.outerInset[0],
            )
          : shiftPlan(sizedPlan(h, plotWs[i]!), xContexts[h]!, plotXs[i]! - left);
        shifted.set(key, plan);
      }
      return plan;
    };
    /** Where grid lines along an axis of `spec` are painted among the marks: under them by default. */
    const gridZ = (spec: AxisOptions | undefined) =>
      (typeof spec?.grid === "object" ? spec.grid.zIndex : undefined) ?? -1;
    // Vertical grid lines where a group has data, as a subplot's own settings say.
    const xGrid = (i: number) => {
      const h = xGroupAt[i]!;
      return xHas[h]! && xContexts[h]!.type !== "band" && (panelX(i)?.grid ?? xMeasures[h]!);
    };
    /**
     * How panel `i`'s axis of scale `axis` is drawn: its line and ticks (x
     * axes'; y axes draw neither), labels, and title (when it has one), as
     * styles say; what is not drawn takes the theme's.
     */
    const axisPaints = (axis: ScaleName, i: number, titled: boolean): AxisPlacement["paints"] => {
      const own = axis === "x";
      return {
        line: own ? styles.axisStroke("axisLine", axis, i) : theme.style.axisLine,
        tick: own ? styles.axisStroke("tick", axis, i) : theme.style.tick,
        label: tickPaint(axis, i),
        title: titled ? styles.axisText("axisTitle", axis, i) : theme.style.axisTitle,
      };
    };
    // A y axis along one side of a plot, its title outside the labels,
    // centered on the grid, or on the plot for a subplot's own title.
    const yAxis = (
      side: "left" | "right",
      i: number,
      plot: Rect,
      plan: AxisPlan,
      labels: string[],
      title: string | undefined,
      at: { x: number; span: [number, number] },
    ): AxisGuide => {
      const scale = side === "left" ? "y" : "yRight";
      const paints = axisPaints(scale, i, !!title);
      const placement: AxisPlacement = {
        side,
        edge: side === "left" ? plot.x : plot.x + plot.width,
        start: plot.y + plot.height,
        end: plot.y,
        tickLength: 0,
        gap: tickLabelGap(paints.label.size),
        surface: surface(theme),
        paints,
      };
      const ticks = labels.map((label, k) => ({
        position: plan.scale.map(plan.ticks[k]!),
        value: plan.ticks[k]!,
        label,
      }));
      // Along its span from its bottom on the left (the title reads upward)
      // and its top on the right.
      const [low, high] = at.span;
      const [from, to] = side === "left" ? [low, high] : [high, low];
      const along = aligned(placement.paints.title.align ?? "center", from, to - from);
      const titled = title
        ? { text: title, x: at.x, y: along.at, anchor: along.anchor }
        : undefined;
      return axisGuide(`${scale}|${i}`, scale, placement, ticks, titled, measure);
    };

    // Inspectors keep these formatters, so they come from outside this scope.
    const formatNumbers = numberFormatter(locale);
    const asked = config.inspection || {};
    // Cells are always found under the pointer, so charts of cells only
    // (heatmaps) inspect the nearest cell whatever mode is requested.
    // Subplots choose by the marks in each panel, of those inspected.
    const modeOf = (among: readonly MarkSeries[]): InspectionMode => {
      const kinds = new Set(
        among.flatMap(({ mark }) => (mark.spec.inspect === false ? [] : [mark.tooltip])),
      );
      const only = kinds.size === 1 ? [...kinds][0] : kinds.size === 0 ? "x" : undefined;
      return only === "cell"
        ? "nearest"
        : (asked.mode ?? (only === "x" ? "nearest-x" : only === "y" ? "nearest-y" : "nearest"));
    };

    const mode = modeOf(drawn);
    const valueFormat = (context: AxisContext, scale: PositionScale): Formatter =>
      tooltipFormatter(context, scale, formatNumbers);
    // Tooltips show values as precisely as their panel resolves them: x
    // values by one formatter per x group and column width, y values per y
    // group and row height.
    const xFormats = new Map<string, Formatter>();
    const formatXOf = (h: number, i: number): Formatter => {
      const key = `${h} ${plotWs[i]}`;
      let format = xFormats.get(key);
      if (!format) {
        const context = xContexts[h]!;
        format =
          context.type === "band"
            ? categoryOf(bandsOf("x", i).texts)
            : valueFormat(context, xPlanOf(h, i).scale);
        xFormats.set(key, format);
      }
      return format;
    };
    const formats = new Map<string, Formatter>();
    const formatOf = (i: number, side: typeof leftY): Formatter => {
      const g = side.groupOf[i]!;
      const key = `${side.axis} ${g} ${plotHs[i]}`;
      let format = formats.get(key);
      if (!format) {
        const context = side.contexts[g]!;
        format =
          context.type === "band"
            ? categoryOf(bandsOf("y", i).texts)
            : valueFormat(context, side.plans[i]!.scale);
        formats.set(key, format);
      }
      return format;
    };
    // The marks on each value axis other than y.
    const marksOn = new Map(
      others.map(({ axis }) => [axis, new Set(onScale(marks, axis).map(({ mark }) => mark))]),
    );

    // Each x scale's title goes once, under the last panel labeled with it
    // (in a layout of cells, under each labeled panel's own labels): under
    // one panel's plot, at the chart's bottom.
    const xTitleOf = (h: number, i: number, plot: Rect): AxisGuide["title"] => {
      const text = titleAt[h] === i ? (xContexts[h]!.spec?.title as string | undefined) : undefined;
      const own = placement?.cells ? ownTitle(i) : undefined;
      // Only titles drawn read their styles.
      if (!text && !own) return undefined;
      const align = styles.axisText("axisTitle", "x", i).align;
      if (placement)
        return placement.xTitle(i, plot, {
          text,
          own,
          scope: xScope,
          align,
          size: xTitleHeight,
          labels: xLabels + xLabelsAt(i),
        });
      const along = aligned(align ?? "center", plot.x, plot.width);
      const y = height - lift - strip - xTitleHeight / 2 - (head.auto("bottom") ? 2 : 0);
      return { text: text!, x: along.at, anchor: along.anchor, y };
    };

    this.#used.clear();
    const scene = ++this.#scenes;
    const keyed = keyedBy(config);
    const views: PanelView[] = [];
    const headers: HeaderGuide[] = [];
    const all: (ItemPanel & { items: boolean })[] = [];
    const draw = this.highlight ?? this.looks ?? geometryOf;
    // Axes the guides list deeper with the panels' own x plans, or with y
    // labels reaching further as planned (once), or legends that are to take
    // other room for the panels: lay out again. Both are asked, so that
    // laying out again for one has what the other knows.
    const relaid = again.legends ?? 0;
    const relegend = !!placement?.again(relaid);
    const reaxis =
      !again.axes && !!placing && !guided.fits(placing, (i) => xPlanOf(xGroupAt[i]!, i));
    // Labels planned in lines have the guides lay out their axes from now on.
    const woke = !guided && !!this.#compiled?.axes;
    if (relegend || reaxis || woke)
      return this.#sceneOf(measure, clouds, {
        ...again,
        axes: again.axes || reaxis,
        legends: relegend ? relaid + 1 : relaid,
      });
    // What marks' labels placed as they are drawn take in each panel.
    const rooms = this.#placing ? new Map<string, readonly [number, number]>() : undefined;
    // What each mark drew in each panel, readable while its data and the
    // chart's options are what they were (marks/drawn.ts).
    const records: DrawnMark[] = [];
    const seriesMarks: PanelMark[] = [];
    // What places panels' labels, where the chart has any that may give way (layout/placer.ts).
    const placer = this.#marks.find((mark) => mark.placer)?.placer ?? this.#featured?.placer;
    const { revision } = this;
    const panels = split.keys.map((key, i): Panel => {
      const row = Math.floor(i / columns);
      const column = i % columns;
      const h = xGroupAt[i]!;
      const xAt = xPlanOf(h, i);
      const yAt = leftY.plans[i]!;
      const x = xAt.scale;
      const plot: Rect = { x: plotXs[i]!, y: plotYs[i]!, width: plotWs[i]!, height: plotHs[i]! };
      const values = split.values[i]!;
      const label = values.join(", ");
      // A grid's row headers go beyond the right axis' labels.
      if (layout)
        headers.push(
          ...layout.headers(
            i,
            values,
            row,
            column,
            plot,
            grid,
            styles.panelTitle(i),
            rightRoom,
            theme.background,
            measure,
            key,
          ),
        );
      const item = items?.[i];
      const slot = { key, label, plot, items: !!item };
      all.push(slot);
      // A layout mark draws its rows in the panel, which has no axes.
      if (item) {
        this.#items ??= new item.mark.views(this);
        this.#items.writer = this.#writer(locale, zone);
        // Its room is its plot: drawn on the plot's paint, its halos on the plot's fill.
        const paint = styles.plot(i);
        const frame = {
          theme,
          paint: this.#readings.color,
          read: styles.read,
          locale,
          say: this.say,
          measure,
          hidden: hiddenIn(key),
          color: this.#itemColor,
          surface: plotSurface(paint?.fill),
          features: this.#featured,
          clouds,
        };
        // The marks beside it are its decorations (model/decorations.ts).
        const drawn = this.#items.panel(slot, item, frame, split, i);
        slot.plot = drawn.plot;
        return paint ? { ...drawn, frame: paint } : drawn;
      }
      const axes: AxisGuide[] = [];
      if (labelsX(i)) {
        const title = xTitleOf(h, i, plot);
        const paints = axisPaints("x", i, !!title);
        const placement: AxisPlacement = {
          side: "bottom",
          edge: plot.y + plot.height,
          start: plot.x,
          end: plot.x + plot.width,
          tickLength: TICK,
          gap: xGap(paints.label),
          ...(xAt.angle && { angle: xAt.angle }),
          surface: surface(theme),
          paints,
        };
        const ticks = xHas[h]
          ? xAt.ticks.map((t, k) => ({
              position: x.map(t),
              value: t,
              label: xAt.labels[k]!,
            }))
          : [];
        axes.push(axisGuide(`x|${i}`, "x", placement, ticks, title, measure));
      }
      // Its axes, as input, the guides, and value transitions read them.
      const panelAxes = new Map<string, DrawnAxis>([
        ["x", { plan: xAt, group: xKeys[h]!, format: formatXOf(h, i) }],
      ]);
      for (const side of yPlans)
        if (side.drawsIn[i])
          panelAxes.set(side.axis, {
            plan: side.plans[i]!,
            group: groupKey(side, i),
            format: formatOf(i, side),
          });
      // What stands beside the plot on each side, as drawn: its y labels and
      // the guides' axes there, its y titles (below), and what its layout
      // puts there. Marks' labels outside the plot stand GAP past it.
      const beyond = [
        plot.x -
          (leftLabels.labeled[i] ? leftLabels.reach[i]! : 0) -
          (leftLabels.labeled[i] || beside?.before[i] ? (beside?.lefts[i] ?? 0) : 0),
        plot.x +
          plot.width +
          (rightLabels.labeled[i] ? rightLabels.reach[i]! : 0) +
          (rightLabels.labeled[i] || beside?.after[i] ? (beside?.rights[i] ?? 0) : 0),
      ];
      // The y axes: a subplot's title as far out from its plot as the first
      // column's (on the right, the last one's), other charts' once.
      for (const right of [false, true]) {
        const labels = right ? rightLabels : leftLabels;
        if (!labels.labeled[i]) continue;
        const scale = right ? "yRight" : "y";
        const title =
          config.panels || i === labels.first
            ? (panelAxis(i, scale)?.title as string | undefined)
            : undefined;
        // At the chart's edge along the plot, or where the panels' layout says.
        const size = labels.titleHeight;
        const auto = head.auto(right ? "right" : "left");
        const edge = size / 2 + (auto ? 2 : 0);
        const at = placement?.yTitle(i, plot, right, size, {
          width,
          left: head.left,
          right: head.right,
          auto,
        }) ?? {
          x: right ? width - head.right - edge : head.left + edge,
          span: [plot.y + plot.height, plot.y] as [number, number],
        };
        // As painted: a subplot's in its axes' room, titled or not (as tall
        // as its own lines, which may be fewer than the room's); other
        // charts' beside every panel at the layout's side.
        if (config.panels || (labels.title && (placement?.edge(i, right) ?? true))) {
          const half =
            (title ? tallest([styles.axisText("axisTitle", scale, i)], [title]) : size) / 2;
          beyond[+right] = at.x + (right ? half : -half);
        }
        const { plan } = panelAxes.get(scale)!;
        axes.push(yAxis(right ? "right" : "left", i, plot, plan, labels.labelsOf(i), title, at));
      }
      placement?.aside?.(i, plot, beyond);
      // Horizontal grid lines follow one value axis, as a subplot's own
      // settings say: the first whose settings ask for them (grid true or
      // an object; with `yAxes`, the configuration has refused a second),
      // else the panel's first unless its grid is false. Categories along y
      // draw none.
      const [, ...valueAxes] = panelAxes.keys();
      const [first] = valueAxes;
      const followed =
        valueAxes.find((axis) => asksGrid(panelAxis(i, axis)?.grid)) ??
        (first !== undefined && panelAxis(i, first)?.grid !== false ? first : undefined);
      const gridAxis = followed === "y" && leftY.banded(i) ? undefined : followed;

      const plotPaint = styles.plot(i);
      const panelGroups = groupsIn(key);
      const panelHidden = panelGroups.hidden;
      // Marks keep their index in the chart as their identity in every panel.
      const members = split.members?.[i];
      const panelMarks = split.panels[i]!;
      const frame: Frame = {
        x,
        y: yAt.scale,
        plot,
        pixelRatio: this.pixelRatio,
        rasterRatio: this.rasterRatio,
        theme,
        paint: this.#readings.color,
        read: styles.read,
        surface: plotSurface(plotPaint?.fill),
        locale,
        hidden: panelHidden,
        groupSeries: panelGroups,
        owner: this,
        panel: key,
        scene,
        clouds,
        measure,
        placedGroups: placer?.groups(panelMarks, members),
        keyed,
        features: this.#featured,
        chart,
        scaleOf: ownScales && ((name, axis) => ownScales.scale(name, axis, i, plot)),
        outside: [beyond[0]! - GAP, beyond[1]! + GAP],
        highlighted: this.layoutHighlight ?? this.layoutLooks,
        ...this.#pools(i),
      };
      // Marks on another value axis than y draw with its scale.
      const frames = new Map<string, Frame>();
      for (const axis of valueAxes)
        if (axis !== "y") frames.set(axis, { ...frame, y: panelAxes.get(axis)!.plan.scale });
      const frameOf = (mark: Mark) => {
        let own = frames.get(scaleOf(mark)) ?? frame;
        // Marks of every panel follow the chart's visibility, which panels'
        // legends leave alone, and share the panel's bands.
        if (mark.spec.panel === "*") own = { ...own, hidden };
        // Marks placing rows in a frame or on a scale of the chart's own draw with those scales.
        if (mark.bound) own = this.#featured?.frame(own, mark.bound) ?? own;
        // Span ends must be bounded before packed geometry stores their
        // position and length. Position axes keep their exact centers.
        switch (mark.spec.type) {
          case "bar":
          case "errorbar":
          case "candlestick":
          case "waterfall":
          case "histogram":
          case "region":
          case "rule": {
            if (mark.tooltip === "cell") break;
            const scaleOf = own.scaleOf;
            const along =
              mark.spec.type === "region" || mark.spec.type === "rule" ? undefined : mark.tooltip;
            own = {
              ...own,
              x: along === "x" ? own.x : drawingScale(own.x),
              y: along === "y" ? own.y : drawingScale(own.y),
              ...(scaleOf && {
                scaleOf: (name, axis) => {
                  const scale = scaleOf(name, axis);
                  return axis === along ? scale : drawingScale(scale);
                },
              }),
            };
          }
        }
        // The GPU draws networks over the plot only: those it does not cut are placed on the CPU.
        const { clip, type } = mark.spec;
        return clip !== undefined && clip !== "plot" && own.clouds && type !== "point"
          ? { ...own, clouds: false }
          : own;
      };
      const drawn = panelMarks.flatMap(({ mark, series, rows }, index) => {
        if (members && !members[index]) return [];
        const id = mark.spec.id ?? this.#positions[index]!;
        const own = frameOf(mark);
        return [
          {
            mark: id,
            panel: key,
            frame: own,
            geometry: draw(mark, series, own, id, rows),
            series,
            revision,
            current: this.whileCurrent(mark),
            of: mark,
            rows,
          },
        ];
      });
      // Labels, placed together once the panel's marks are drawn (layout/placer.ts):
      // by a mark's placer, or where only bars' labels give way, the feature
      // compiler's; series labels alone, by the feature compiler.
      (
        drawn.find((d) => d.of.placer)?.of.placer ??
        (frame.placedGroups ? this.#featured?.placer : this.#featured?.labels)
      )?.(drawn, this.#featured);
      records.push(...drawn);
      // One without series may still count what it leaves out.
      for (const { of: mark, frame: own, series } of drawn)
        if (series.length > 0 || mark.omissions) seriesMarks.push({ mark, frame: own, series });
      const geometry = drawn.flatMap(({ of: mark, mark: id, geometry }) => {
        // What labels placed as they are drawn took here, asked before the next panel draws them.
        if (rooms && mark.roomPlaced)
          rooms.set(`${key}\n${id}`, mark.room!(measure, theme, config.locale, this.#featured));
        return paintedAs(mark, geometry);
      });
      if (seams) {
        // Under the data, with the grid lines.
        const segments = xContexts[h]!.breaks?.seams?.(x, plot, seams, theme.grid);
        if (segments) geometry.unshift({ ...segments, zIndex: -1 });
      }
      // Marks of every panel are inspected as drawn, in a panel with a visibility of its own.
      let drawnIndex = 0;
      const inspected = panelMarks.flatMap((entry, index) =>
        members && !members[index]
          ? []
          : [
              {
                ...entry,
                index: this.#positions[index]!,
                frame: drawn[drawnIndex++]!.frame,
                ...(ownScales &&
                  entry.mark.bound && {
                    formats: ownScales.formats(entry.mark, i, plot, formatNumbers),
                  }),
              },
            ],
      );
      const inspector = new Inspector({
        marks: inspected,
        frame,
        others: Array.from(frames, ([scale, frame]) => ({
          marks: marksOn.get(scale)!,
          frame,
          formatY: panelAxes.get(scale)!.format,
          scale,
        })),
        mode: members ? modeOf(inspected.filter(({ series }) => series.length > 0)) : mode,
        snap: asked.snap,
        within: asked.within,
        hidden: frame.hidden,
        formatX: panelAxes.get("x")!.format,
        formatY: formatOf(i, leftY),
        formatValue: formatNumbers,
        coverage: this.coverage,
        writer: this.#writer(
          locale,
          zone,
          xContexts[h]!.type === "time" ? formatXOf(h, i) : undefined,
        ),
      });
      views.push({
        key,
        label,
        plot,
        axes: panelAxes,
        yGroup: groupKey(leftY, i),
        grid: gridAxis,
        inspector,
        ...(placing && { listed: guided.moving(axes, placing, i, plot, panelAxes, ownScales) }),
      });
      // Grid lines, under the marks unless their settings say otherwise;
      // only lines drawn read their styles.
      const grids: GridBatch[] = [];
      if (xGrid(i))
        grids.push({
          key: "x",
          zIndex: gridZ(panelX(i)),
          along: "x",
          at: xAt.ticks.map((t) => x.map(t)),
          paint: styles.axisStroke("grid", "x", i),
        });
      if (hasData && gridAxis !== undefined) {
        const { ticks, scale } = panelAxes.get(gridAxis)!.plan;
        grids.push({
          key: "y",
          zIndex: gridZ(panelAxis(i, gridAxis)),
          along: "y",
          at: ticks.map((t) => scale.map(t)),
          paint: styles.axisStroke("grid", gridAxis, i),
        });
      }
      // An axis is fitted where the scales of the chart's own that the
      // panel's marks place along it on (rows bound to them, annotations'
      // places) are too.
      const set = ownScales?.set ?? [];
      const fits = (axis: "x" | "y") =>
        panelMarks.every(({ mark, series, rows }, m) => {
          if (members?.[m] === false) return true;
          const bound = mark.bound?.[axis];
          if (
            bound?.kind === "scale" &&
            set.includes(bound.scale) &&
            series.some((s) => s.length > 0 && !frameOf(mark).hidden.has(s.key))
          )
            return false;
          return (
            !mark.scaled ||
            set.every((name) => !mark.scaleExtent?.(name, axis, false, rows, this.#featured))
          );
        });
      const cut = plotCut(
        plot,
        !!xAt.fitted && fits("x"),
        valueAxes.every((axis) => panelAxes.get(axis)!.plan.fitted) && fits("y"),
        xContexts[h]!.type === "band",
        drawnReach(drawn),
      );
      return {
        key,
        plot,
        ...(cut && { clip: cut }),
        frame: plotPaint,
        grids,
        axes: placing ? guided.panel(axes, placing, i, plot, panelAxes, ownScales) : axes,
        marks: geometry,
      };
    });
    // Labels outside the plots placed as they are drawn (labels following
    // series) may want more room than their panel's tracks kept: once more, wider.
    const fresh = this.#placedFresh;
    this.#placedFresh = false;
    if (rooms) {
      let grew = false;
      for (const [at, room] of rooms) {
        const kept = this.#placedRooms.get(at) ?? [0, 0];
        if (room[0] > kept[0] || room[1] > kept[1]) {
          this.#placedRooms.set(at, [Math.max(room[0], kept[0]), Math.max(room[1], kept[1])]);
          grew = true;
        }
      }
      // A new layout starts from the rooms last drawn; where labels take
      // other rooms now (marks, panels, or text changed), it is laid out
      // afresh from theirs.
      const changed =
        fresh && JSON.stringify([...this.#placedRooms]) !== JSON.stringify([...rooms]);
      if (changed) this.#layoutKey = "";
      this.#placedLast = rooms;
      if ((grew || changed) && !again.labels)
        return this.#sceneOf(measure, clouds, { ...again, labels: true });
    }
    // The height of a street map's strip is known only at its actual
    // width. Place insets on the remaining plot, clear of the strip.
    // Each pass settles at least one level of nested insets.
    const depth = again.insets ?? 0;
    if (placement?.refitInsets?.(panels) && depth < panels.length)
      return this.#sceneOf(measure, clouds, { ...again, insets: depth + 1 });
    // Drop buffers of series that no longer exist.
    for (const pool of this.#buffers)
      for (const key of pool.keys()) if (!this.#used.has(key)) pool.delete(key);
    this.#views = views;
    this.#all = all;
    this.#keepInstances();
    this.#namesPanels = layout !== undefined;
    this.#drawn = marks;
    this.#records = records;
    this.#panelMarks = seriesMarks;
    this.#base = base;
    this.#owners = undefined;
    // Legends inside plots go over the content panels, not the navigator's
    // strip; those beside a subplot beside its plot.
    const inside = this.#inside(head, panels);
    head.beside.forEach(({ panel }, k) => {
      // A legend beside a panel stands outside its whole room, credit included.
      const i = split.keys.indexOf(panel);
      inside.push(...placement!.beside!(k, { ...panels[i]!.plot, height: plotHs[i]! }));
    });
    const stripPanel =
      strip &&
      navigator!.panel(
        this,
        views,
        xKeys,
        (h): XPlan =>
          (start, width, domain, source, within) =>
            planX(width, h, domain, source, within, start),
        xContexts,
        strip,
        lift,
      );
    if (stripPanel) panels.push(stripPanel);
    // What insets make of the panels: their boxes, borders, and indicators.
    const painted = placement?.finish?.(
      panels,
      views,
      chart,
      theme,
      this.pixelRatio,
      this.#readings.color,
    );
    // Then the order each panel paints in where zIndex values change it,
    // indicators included (on top).
    this.#compiled?.paint(panels);
    // Strokes past a plot's fitted ends are picked where they show: not under insets.
    const cuts = new Map(panels.flatMap((p) => (p.clip ? [[p.key, p.clip]] : [])));
    for (const record of records) if (record.frame) record.frame.cut = cuts.get(record.panel);

    let vertices = 0;
    for (const panel of panels) for (const item of panel.marks) vertices += item.draw.size(item);

    return {
      width,
      height,
      pixelRatio: this.pixelRatio,
      theme,
      panels,
      ...(painted && { painted }),
      guides: [...headers, ...head.guides, ...inside],
      vertices,
    };
  }

  /** Pixels kept left and right of the plots for marks' labels outside them (see `#furniture`). */
  #labelRoom: readonly [number, number] = [0, 0];
  /** What each mark's labels outside the plots take left and right, as it last said. */
  #markRooms = new WeakMap<Mark, readonly [number, number]>();
  /** Whether some mark places labels as it is drawn (`Mark.roomPlaced`). */
  #placing = false;
  /**
   * What such marks' labels took left and right, by panel and mark
   * (`${panel}\n${mark}`): kept growing within a layout, as `#labelRoom`
   * is, and as last drawn, which a new layout starts from.
   */
  #placedRooms = new Map<string, readonly [number, number]>();
  #placedLast = new Map<string, readonly [number, number]>();
  /** Whether the scene being laid out began a layout, its placed rooms those last drawn. */
  #placedFresh = false;

  /**
   * What `marks`' labels outside the plots take left and right, at least
   * `kept`: the larger of each side's. Labels placed as they are drawn
   * count with what they took in any panel.
   */
  #outsideRoom(
    marks: readonly MarkSeries[],
    measure: MeasureText,
    kept: readonly [number, number],
  ): readonly [number, number] {
    let [left, right] = kept;
    for (const { mark } of marks) {
      if (mark.roomPlaced) continue;
      const sizes = mark.room?.(measure, this.#theme, this.#config.locale, this.#featured);
      if (!sizes) continue;
      this.#markRooms.set(mark, sizes);
      left = Math.max(left, sizes[0]);
      right = Math.max(right, sizes[1]);
    }
    if (this.#placedRooms.size > 0)
      for (const [l, r] of this.#placedRooms.values()) {
        left = Math.max(left, l);
        right = Math.max(right, r);
      }
    return left === kept[0] && right === kept[1] ? kept : [left, right];
  }

  /**
   * The chart's furniture: its title and legends on their sides (inside a
   * plot, the legend to place once panels are), listing the entries
   * `drawn` and declared domains whole, and the room they and the
   * padding keep from the panels. `yLabels` says whether y labels may reach
   * above the plots, which explicit padding leaves room for, and `yOver`
   * how much further than text alone their boxes reach.
   */
  #furniture(
    drawn: readonly LegendEntry[],
    parts: LegendPart[],
    measure: MeasureText,
    yLabels: boolean,
    yOver: number,
    marks: readonly MarkSeries[],
    split?: PanelSplit,
    placement?: PanelPlacement,
  ): Furniture {
    const config = this.#config;
    const { width, height } = this;
    // A declared domain lists every value, drawn or not; displays write layout items' entries and parts.
    const entries = this.#featured?.listDomains(drawn, !this.#compiled?.legends, parts) ?? drawn;
    this.#entries = entries;
    // Parts that start rows of their own (keys) follow the others (ramps),
    // in the legend and in the chart's description alike.
    const legendParts = [
      ...parts.filter((part) => !part.breaks),
      ...parts.filter((part) => part.breaks),
    ];
    // Legends the guide compiler plans describe what they show themselves.
    this.#legendParts = config.legend === false || this.#compiled?.legends ? [] : legendParts;
    const theme = this.#theme;
    const styles = this.#styles;
    const lineHeight = theme.style.text.lineHeight;
    // Padding given is whitespace outside everything on its sides; sides
    // it leaves out keep the automatic spacing.
    const { padding } = config;
    const [pt, pr, pb, pl] = insets(padding);
    const auto = (side: Side) =>
      (typeof padding === "object" ? padding[side] : padding) === undefined;
    const guides: Guide[] = [];

    // What the title and legends align in: the chart's width inside its edges.
    const contentLeft = auto("left") ? EDGE : pl;
    const contentRight = width - (auto("right") ? EDGE : pr);
    const room = contentRight - contentLeft;
    const title = titleText(config.title);
    const paint = styles.title();
    const titleSide = (typeof config.title === "object" && config.title.place?.side) || "top";
    const [boxTop, boxRight, boxBottom, boxLeft] = paint.background ? paint.padding : [0, 0, 0, 0];
    // Drawn in lines that fit the chart's width (inside its box): at most
    // `maxLines`, by default two or as many as its "\n" breaks make.
    const maxLines = typeof config.title === "object" ? config.title.maxLines : undefined;
    const most = title ? (maxLines ?? Math.max(2, lineCount(title))) : 0;
    const shown =
      title && wrapText(title, room - boxLeft - boxRight, measure, paint.css, most).join("\n");
    // A title larger than two pixels over the text size takes the extra room,
    // and lines set further apart than usual theirs; lines after the first,
    // a line height each; and a background, its box.
    const breaks = shown ? lineCount(shown) - 1 : 0;
    const firstLine =
      lineHeight + Math.max(0, Math.round((paint.size - theme.fontSize - 2) * 1.25));
    const spread = paint.lineHeight - Math.round(paint.size * 1.25);
    const titleHeight =
      (paint.background ? Math.max(firstLine, paint.lineHeight) : firstLine + Math.max(0, spread)) +
      breaks * paint.lineHeight +
      boxTop +
      boxBottom;
    const legend = config.legend;
    const content: LegendContent = {
      entries,
      parts: legendParts,
      hidden: this.hidden,
      also: this.#also,
      color: this.#itemColor,
      features: this.#featured,
      // Subplots' legends list what their panels draw.
      ...(config.panels && { split, panelLegends: config.panels.panelLegends }),
    };
    const text: LegendText = {
      measure,
      label: styles.legend("legendLabel"),
      title: styles.legend("legendTitle"),
      value: styles.legend("tickLabel"),
      lineHeight,
      entryHeight: this.touch && TOUCH_ENTRY,
      locale: config.locale,
      surface: surface(theme),
      read: styles.read,
      paint: this.#readings.color,
    };
    const same = this.#layoutKey === `${width}x${height}`;
    // Rows across the chart above or below the plots (or a subplot's); a
    // column beside or in them.
    const flow = (place: Place): LegendFlow => {
      const { side, align } = place as Partial<SidePlace>;
      return {
        wrap: across(side) ? room : undefined,
        // Beside the plots, which keep the other half; in one, the legend is measured again.
        room: room / 2,
        align,
        ...placement?.flow(
          place,
          contentLeft,
          contentRight,
          // Floors that moved start the legends' wrap anew, as they
          // do the chart's horizontal margins.
          !same ||
            (this.alignFloors ?? NO_FLOORS)[0] !== this.#yieldedFloors[0] ||
            (this.alignFloors ?? NO_FLOORS)[1] !== this.#yieldedFloors[1],
        ),
      };
    };
    const place: Place = (typeof legend === "object" && legend.place) || { side: "top" };
    const legends: PlacedLegend[] = this.#compiled?.legends?.(
      content,
      text,
      flow,
      marks,
      theme,
      this,
    ) ?? [
      {
        key: "legend",
        place,
        measured:
          legend === false
            ? undefined
            : measureLegends(
                // Without an explicit setting, one series needs no legend.
                (legend ?? entries.length > 1) ? content : { ...content, entries: [] },
                text,
                flow(place),
              ),
      },
    ];

    // Legends beside one subplot take room beside it (see `PanelPlacement`);
    // a facet's or one panel's sides are the chart's. Those `guides` lists
    // stack nearest the plots in its order, the automatic legend (first)
    // outside them: `stacked` has the outermost first.
    const beside: Furniture["beside"] = [];
    const stacked: PlacedLegend[] = [];
    for (const legend of legends) {
      const { place, measured } = legend;
      if (!measured || !("side" in place)) continue;
      if (place.scope !== "panel") stacked.splice(stacked[0]?.key === "legend" ? 1 : 0, 0, legend);
      else if (config.panels)
        beside.push({ panel: place.panel ?? config.panels.list[0]!.id, place, measured });
      else
        throw new Error(
          'chart legend.place.scope: a legend on a side goes beside the whole chart; drop scope, or place it inside a panel with "inside"',
        );
    }

    // The title and the legends stack along their sides, outermost first: on
    // top the title, then the legends; below, the title under them.
    const topEdge = auto("top")
      ? title && titleSide === "top"
        ? 6
        : Math.ceil(theme.fontSize / 2) + 2
      : pt;
    const bottomEdge = height - (auto("bottom") ? 4 : pb);
    const tracks = new Map<string, number>();
    let edges = { top: topEdge, bottom: bottomEdge, left: contentLeft, right: contentRight };
    const stack = (request: TrackRequest) => {
      ({ edges } = stackTracks([request], edges, tracks));
    };
    // The omission caption, outermost below: the room its last layout took (see `scene`).
    const caption = this.#caption;
    if (config.omissionCaption && caption.room > 0)
      stack({ key: "caption", side: "bottom", size: caption.room, gap: 8 });
    if (title) stack({ key: "title", side: titleSide, size: titleHeight, gap: 8 });
    // Legends in `rows` above and below the plots, or beside them, each as it
    // best fits the height it may have.
    const roomed = typeof legend === "object" && legend.room !== undefined;
    const stand = (rows: boolean, height = 0) => {
      for (const legend of stacked) {
        const { key, maxShare } = legend;
        const { side, offset = 0 } = legend.place as SidePlace;
        if (across(side) !== rows) continue;
        const gap = (rows || auto(side) ? 8 : 16) + offset;
        const most = rows ? (maxShare ?? 1) * (edges.bottom - edges.top) - gap : height;
        const measured = legend.measured!.again?.(most) ?? legend.measured!;
        legend.measured = measured;
        const size = rows ? measured.height : measured.width;
        // The chart's own, of however many series, leaves the plots a third.
        const own = key === "legend" && rows && !roomed ? 2 / 3 : undefined;
        stack({ key, side, size, gap, maxShare: maxShare ?? own });
      }
    };
    stand(true);
    let { top } = edges;
    // With explicit padding, y labels reaching above the plots get room of
    // their own; labels in boxes get the room their boxes reach further.
    if (!auto("top") && top === topEdge && yLabels) top += Math.ceil(theme.fontSize / 2);
    if (yLabels) top += yOver;
    const floor = edges.bottom;
    // Sides padding leaves out are 0 in it.
    const lift = floor < bottomEdge ? height - floor : pb;
    // Those beside the plots fit the height the others leave.
    stand(false, floor - top);
    this.#omittedLegend = stacked.some(({ key }) => !tracks.has(key));
    caption.at = [contentLeft, tracks.get("caption") ?? 0, contentRight - contentLeft];
    // Marks' labels outside the plots (rules' names, labels following
    // series) take room innermost, beside the y axes, in tracks that only
    // grow while the chart's size and settings stay, as margins do, so
    // labels that follow streaming data do not move the plots back and forth.
    if (!same) {
      this.#placedRooms = new Map(this.#placedLast);
      this.#placedFresh = true;
    }
    const outside = this.#outsideRoom(marks, measure, same ? this.#labelRoom : [0, 0]);
    this.#labelRoom = outside;
    // Padding's and legends' room, left and right, and that with the labels'.
    const outerInset = [
      edges.left === contentLeft ? pl : edges.left,
      edges.right === contentRight ? pr : width - edges.right,
    ] as const;
    const [left, right] = outside.map((size, i) =>
      size
        ? (i ? width - edges.right : edges.left) + size + (auto(i ? "right" : "left") ? 0 : GAP)
        : outerInset[i]!,
    ) as [number, number];
    if (title) {
      // In the chart's width, at its start (the default), center, or end;
      // `y` is the middle of the title's room.
      const y = tracks.get("title")! + titleHeight / 2;
      const { at: x, anchor } = aligned(
        paint.align ?? "start",
        contentLeft,
        contentRight - contentLeft,
      );
      guides.push({
        kind: "title",
        key: "title",
        text: title,
        x,
        y,
        // Its whole text names the chart; the item draws it as it fits.
        items: [
          textItem(
            shown!,
            { x, y: y - (breaks * paint.lineHeight) / 2, anchor, baseline: "middle", angle: 0 },
            paint,
            surface(theme),
            measure,
          ),
        ],
      });
    }
    this.#legendNotes = legends.flatMap(({ notes }) => notes ?? []);
    const inside: Furniture["inside"] = [];
    for (const { key, place, measured } of legends) {
      if (!measured) continue;
      if (!("side" in place)) {
        inside.push({ place, measured });
        continue;
      }
      if (place.scope === "panel") continue;
      const { side, align } = place;
      const at = tracks.get(key);
      if (at === undefined) continue;
      // Automatic spacing centers a top legend's first row on its track's
      // edge, as it always has; side legends stand at the top of the plots' room.
      guides.push(
        ...(across(side)
          ? measured.place(
              alignedAt(align, contentLeft, room, measured.width),
              side === "top" && auto("top") ? at - lineHeight / 2 : at,
            )
          : measured.place(at, alignedAt(align, top, floor - top, measured.height))),
      );
    }
    return {
      guides,
      inside,
      beside,
      auto,
      top,
      lift,
      left,
      right,
      outerInset,
      box: {
        x: (auto("left") ? EDGE : 0) + left,
        y: top,
        width: Math.max(
          0,
          width - (auto("left") ? EDGE : 0) - (auto("right") ? EDGE : 0) - left - right,
        ),
        height: Math.max(0, height - top - (auto("bottom") ? EDGE : 0) - lift),
      },
    };
  }

  /**
   * The legend placed inside a plot, once the panels are: the plot of the
   * panel its place names (the first by default), or with `scope: "chart"`,
   * the area every panel's plot spans.
   */
  #inside(head: Furniture, panels: readonly Panel[]): Guide[] {
    if (panels.length === 0) return [];
    return head.inside.flatMap((legend) => {
      const { place } = legend;
      let box: Rect;
      let surface: string | undefined;
      if (place.scope === "chart") {
        box = spanOf(panels);
      } else {
        const name = place.panel;
        const panel = name === undefined ? panels[0] : panels.find(({ key }) => key === name);
        if (!panel)
          throw new RangeError(
            `chart legend.place.panel: no panel "${name}"; name one of ${panels.map(({ key }) => `"${key}"`).join(", ")}`,
          );
        box = panel.plot;
        surface = plotSurface(panel.frame?.fill);
      }
      return insideBox(legend, box, surface);
    });
  }

  /** A chart of one layout mark: the header, and the mark in the room below it. */
  #layoutScene(measure: MeasureText, clouds: boolean): Scene {
    const theme = this.#theme;
    const { locale, marks } = this.#config;
    const mark = this.#layouts[0]!;
    const items = this.items!;
    const legends = this.#config.legend !== false || !!this.#compiled?.legends;
    const parts = legends ? (mark.legends?.(theme, locale, this.#readings.color) ?? []) : [];
    const header = this.#furniture(
      this.#listItems(this.#itemEntries(mark, items.layoutId, theme), this.#lister()),
      parts,
      measure,
      false,
      0,
      // Annotations beside it list their labels.
      items.besides,
    );
    // Nothing is drawn along axes: let go of what the last such scene kept,
    // its views going fitted.
    this.#releaseMarks();
    this.#keepInstances();
    this.#bands = {};
    items.writer = this.#writer(locale, this.#config.timeZone!);
    const paint = this.#styles.plot(0);
    const under = plotSurface(paint?.fill);
    const { guides, box, inside } = header;
    const room = {
      guides,
      box,
      inside: inside.length
        ? (at: Rect) => inside.flatMap((legend) => insideBox(legend, at, under))
        : undefined,
    };
    const scene = items.scene(room, mark, marks, {
      theme,
      paint: this.#readings.color,
      read: this.#styles.read,
      surface: under,
      locale,
      say: this.say,
      measure,
      // A copy, which items found before the next scene still read.
      hidden: this.hidden.snapshot(),
      color: this.#itemColor,
      clouds,
      keyed: keyedBy(this.#config),
      features: this.#featured,
    });
    this.#all = this.#items!.panels;
    // The mark's room is its plot, drawn on the plot's paint.
    if (paint) scene.panels = scene.panels.map((panel) => ({ ...panel, frame: paint }));
    return scene;
  }

  /**
   * The scales a mark's rows are placed with in the first panel drawing
   * them: its own frame's (its side's y, scales of the chart's own it binds).
   */
  scalesOf(mark: Mark): { x: PositionScale; y: PositionScale } | undefined {
    return this.#panelMarks.find((drawn) => drawn.mark === mark)?.frame;
  }

  /** The panel named `panel`, or else the first drawing `mark` (in subplots, not every panel does). */
  #viewOf(mark?: Mark, panel?: string): PanelView | undefined {
    return (
      this.#views.find(({ key }) => key === panel) ??
      (mark && this.#views.find(({ inspector }) => inspector.has(mark))) ??
      this.#views[0]
    );
  }

  /**
   * The view of an instance a scene plans as of `type`: none when the last
   * scene drew the instance as of another type, whose view then goes (see
   * `#keepInstances`).
   */
  #viewAs(
    scale: ScaleName,
    instance: string,
    type: AxisType,
  ): readonly [number, number] | undefined {
    const key = viewKey(scale, instance);
    const was = this.#instances.get(key);
    return was && was.type !== type ? undefined : this.#viewports.get(key);
  }

  /**
   * Notes the instances of the position scales the last scene drew; the
   * views of those it no longer drew go, each noted with the panels it had.
   */
  #keepInstances(): void {
    const before = this.#instances;
    const instances = new Map<string, ScaleInstance>();
    const note = (scale: string, instance: string, axis: PositionScale, key: string) => {
      const found = instances.get(viewKey(scale, instance));
      if (found) (found.panels as string[]).push(key);
      else
        instances.set(viewKey(scale, instance), {
          scale,
          instance,
          type: axis.type,
          categories: axis.categories,
          panels: [key],
        });
    };
    // The views, not `panels()`: the scene may give them more (insets' boxes) after this.
    const noteIn = ({ key, axes }: PanelView, scale: string) => {
      const axis = axes.get(scale);
      if (axis) note(scale, axis.group, axis.plan.scale, key);
    };
    for (const view of this.#views) for (const scale of SCALES) noteIn(view, scale);
    // Those of `yAxes`, after, in its order.
    for (const { name } of this.#config.yAxes ?? [])
      for (const view of this.#views) noteIn(view, name);
    this.#instances = instances;
    // Views of instances no longer drawn go: those drawn before are noted,
    // by scale (those of `yAxes` in the order they had) and then by first
    // panel, with the panels they had.
    const order: string[] = [...SCALES];
    for (const { scale } of before.values()) if (!order.includes(scale)) order.push(scale);
    for (const scale of order)
      for (const [key, was] of before)
        if (
          was.scale === scale &&
          instances.get(key)?.type !== was.type &&
          this.#viewports.delete(key)
        )
          this.#retired.push({ ...was, view: null });
    // A view asked for before the first scene, of an instance it did not draw, was never shown.
    for (const key of this.#viewports.keys()) if (!instances.has(key)) this.#viewports.delete(key);
  }

  /** The last scene's panels: each one's key, plot, and scales. */
  panels(): readonly DrawnPanel[] {
    const views = this.#views;
    if (this.#panelList?.views !== views) {
      const panels = views.map(({ inspector, ...view }): DrawnPanel => {
        const [x, first] = view.axes;
        const [primary, y] = first!;
        return { ...view, primary, x: x![1].plan.scale, y: y.plan.scale };
      });
      this.#panelList = { views, panels };
    }
    return this.#panelList.panels;
  }

  /** What the last scene's legend lists, whether or not the chart shows it: series, or a layout mark's items. */
  legendEntries(): readonly LegendEntry[] {
    return this.#entries;
  }

  /** Whether the last scene's inspections name their panel: in charts with facets or subplots. */
  get namesPanels(): boolean {
    return this.#namesPanels;
  }

  /** What panel `panel` of the last scene inspects: its marks, their series, and its frame. */
  inspectorOf(panel: string): Inspector | undefined {
    return this.#views.find(({ key }) => key === panel)?.inspector;
  }

  /** Which of `panels`, of the last scene, holds a point of the chart in its plot, unless an inset covers it there. */
  panelAt<P extends { readonly key: string; readonly plot: Readonly<Rect> }>(
    panels: readonly P[],
    x: number,
    y: number,
  ): P | undefined {
    return panels.find(
      ({ key, plot }) =>
        x >= plot.x &&
        x <= plot.x + plot.width &&
        y >= plot.y &&
        y <= plot.y + plot.height &&
        !this.coveredAt(key, x, y),
    );
  }

  /**
   * Whether panel `key` of the last scene is under an inset at a point of
   * the chart: the inset's box, drawn after it, holds the point.
   */
  coveredAt(key: string, x: number, y: number): boolean {
    return !!this.#panels?.coveredAt?.(key, x, y);
  }

  /**
   * Sentences describing marks without series (annotations), and what marks
   * say of themselves (`description`), as of the last scene: with facets or
   * panels, as `PanelLayout.annotations` says (of what `panel` alone draws,
   * when given); in a chart of one panel, every one's.
   */
  annotationSummaries(panel?: string): string[] {
    const marks = this.#config.marks as readonly Mark[];
    const describe = (mark: Mark, view?: string, rows?: RowParts) =>
      (mark.spec.description ??
        mark.describe?.(
          this.formatsOf(mark, view),
          this.#config.locale,
          rows,
          this.#items?.framesOf(mark, view),
          this.#featured,
        )) ||
      [];
    return (
      this.#panels?.annotations(this.#views, this.#all, marks, describe, panel) ??
      marks.flatMap((mark) => describe(mark))
    );
  }

  /**
   * How the last scene formats a mark's x and y values (without a mark,
   * the x and left axes'), as tooltips do.
   */
  formatsOf(mark?: Mark, panel?: string): AxisFormat {
    const view = this.#viewOf(mark, panel);
    const last = view?.inspector;
    const fallback = numberFormatter(this.#config.locale);
    return {
      x: last?.formatOf(mark, "x") ?? fallback,
      y: last?.formatOf(mark, "y") ?? fallback,
      value: last?.formatValue ?? fallback,
      content: mark && this.#featured?.of(mark)?.content,
      bands: this.#bands,
    };
  }

  /** The value axis a series of the last scene is on: "y", "yRight", or one of `yAxes` by name. */
  yScaleOf(series: Series): string {
    const mark = this.markOf(series);
    return mark ? scaleOf(mark) : "y";
  }

  /** The chart's bands as of the last scene, which band indices in series name. */
  get bands(): ChartBands {
    return this.#bands;
  }

  /** The mark a series of the last scene belongs to. */
  markOf(series: Series): Mark | undefined {
    // Descriptions and the keyboard ask this of every series, so none is searched for.
    this.#owners ??= new Map(
      this.#base?.flatMap(({ mark, series }) => series.map((s) => [s.key, mark] as const)),
    );
    return this.#owners.get(series.key);
  }

  /** The parts of a series drawn in the last scene: one per panel with facets, else itself. */
  parts(series: Series): Series[] {
    if (!this.#base) return [series];
    return this.#drawn.flatMap((entry) => entry.series.filter((s) => s.key === series.key));
  }

  /**
   * Series of the last scene, for legends, tooltips, and summaries; with
   * facets, each series whole, before panels split it. Marks that summarize
   * rows (histograms, box plots) and that facets split list their series
   * without data: `parts` and `panelSeries` hold what each panel draws.
   */
  series(): Series[] {
    const marks = this.#base ?? this.#resolveSeries(this.#bands, this.#context());
    return marks.flatMap(({ series }) => series);
  }

  /**
   * Finds the data under a pointer position for tooltips, in the panel under
   * it or in `panel`; see `Inspector.inspect`.
   */
  inspect(
    px: number,
    py: number,
    mode?: InspectionMode,
    panel?: string,
    snap?: Snap,
  ): Inspection | undefined {
    const view =
      panel === undefined
        ? this.panelAt(this.#views, px, py)
        : this.#views.find(({ key }) => key === panel);
    return (
      this.#items?.inspect(px, py, panel) ??
      (view && this.#inPanel(view, view.inspector.inspect(px, py, mode, snap)))
    );
  }

  /** Layout items and their state, available before the first scene so controls can start loading. */
  get items(): ItemViews | undefined {
    this.#items ??= this.#layouts[0] && new this.#layouts[0].views(this);
    return this.#items;
  }

  /**
   * Whether the last scene was one layout mark's, without facets or panels,
   * whose items the pointer and every arrow key visit.
   */
  get layout(): boolean {
    return this.#items?.alone === true;
  }

  /**
   * Every panel of the last scene, in order: those with marks along axes,
   * which `panels` describes, and those a layout mark drew in (`items`).
   */
  allPanels(): readonly (ItemPanel & { items: boolean })[] {
    return this.#all;
  }

  /** An item a layout mark drew in the last scene, by key, in `panel` (the first by default). */
  inspectItem(key: string, panel?: string): Inspection | undefined {
    return this.#items?.inspectItem(key, panel);
  }

  /**
   * Sentences for what the last scene's legends of color scales and of
   * sizes and shapes show, which are drawn and so hidden from assistive
   * technology.
   */
  legendSummaries(): string[] {
    const { locale } = this.#config;
    return [...this.#legendParts.map((part) => part.describe(locale)), ...this.#legendNotes];
  }

  /**
   * What each of the chart's marks left out in the last scene, in the
   * order of `marks` (model/omissions.ts): series marks' counts are read
   * again only once their rows, the options, or what is hidden change;
   * layout marks' come with their layouts. Missing values of fields whose
   * displays expect them (`expectMissing`) are not among them.
   */
  omissions(): MarkOmissions[] {
    const { tallies } = this.#tally();
    const laid = this.#items?.omissions();
    const fields = this.#featured?.fields;
    return this.#config.marks.map((chartMark, index) => {
      const mark = chartMark as Mark;
      let tally = isLayoutMark(chartMark) ? laid?.get(index) : tallies.get(mark);
      // A layout mark counts where it laid out its rows and said what it
      // left out (a map's every layer by its own); one that said nothing,
      // or was not laid out, promises nothing.
      const counts = isLayoutMark(chartMark) ? !!tally : counted(mark);
      // A layout mark's own counts, and the rows facets placed in no panel.
      const lost = isLayoutMark(chartMark) && counts && tallies.get(mark);
      if (lost) {
        const both = new Tally();
        both.addAll(lost.list());
        both.addAll(tally!.list());
        tally = both;
      }
      // Each counted once, at the first test it failed: a row missing an
      // expected value and placed nowhere still counts by its place.
      const omissions = (tally?.list() ?? []).filter(
        ({ reason, field }) =>
          !(
            reason === "missing-value" &&
            field !== undefined &&
            fields?.of(mark.table, field)?.expectMissing
          ),
      );
      const omitted = { mark: mark.spec.id ?? index, omissions };
      // Marks of data that count none of it (custom marks draw rows their
      // own way; annotations and some marks of bins count nothing yet)
      // promise nothing by an empty list.
      const { table, view } = chartMark as { table?: unknown; view?: unknown };
      return !counts && (table || view) ? { ...omitted, unreported: true } : omitted;
    });
  }

  /** The first mark drawing rows over others at one place (see `Tallied.over`), as last counted: by the description, say. */
  get overlapped(): Tallied["over"] {
    return this.#tallied?.over;
  }

  /**
   * What a series of the last scene (one of `series()`) represents over
   * its parts in every panel: how many rows, their extremes, and the last
   * in its mark's order, or as the mark reads them (`Mark.readRows`);
   * undefined for series of marks that count what they leave out
   * themselves (`Mark.omissions`: bins, cells) and series hidden.
   */
  factsOf(series: Series): SeriesFacts | undefined {
    return this.#tally().facts.get(series.key);
  }

  /**
   * The label of field `field` as the chart's field displays name it: of
   * mark `index`'s table, or without one, of the first mark's that has it.
   */
  fieldLabel(field: string, index?: number): string {
    const config = this.#config;
    const table =
      index === undefined
        ? tableOf(config, field)
        : (config.marks[index] as Mark | undefined)?.table;
    return labelOf(field, table, this.#featured?.fields);
  }

  /**
   * Whether the chart has marks of data and none holds a value, which its
   * plot and description then say: no rows, or none with a value, whatever
   * the view shows and the legend hides. Marks that describe themselves
   * (annotations, custom marks) are none of data.
   */
  get empty(): boolean {
    const marks = this.#config.marks as readonly Mark[];
    if (this.#items?.drew || marks.every((mark) => mark.describe)) return false;
    return marks.every((mark, i) => {
      const rows = viewOf(mark)?.length ?? tablesOf(mark).reduce((n, t) => n + t.length, 0);
      if (mark.describe || rows === 0) return true;
      const series = this.#panelMarks.flatMap((drawn) => (drawn.mark === mark ? drawn.series : []));
      const along = mark.along ?? "x";
      // Series of bins and boxes hold what rows with values make.
      if (series.some((s) => (mark.summarizes ? s.length > 0 : startsDrawn(s, along))))
        return false;
      const { facts, tallies } = this.#tally();
      const left = (
        isLayoutMark(mark) ? this.#items?.omissions().get(i) : tallies.get(mark)
      )?.list();
      const read = mark.summarizes ? [] : series.flatMap((s) => facts.get(s.key) ?? []);
      // Rows left out for more than lacking a value (a log axis takes no negative one) have one.
      if (read.length > 0)
        return (
          read.every(({ count }) => count === 0) &&
          !left?.some(({ reason }) => reason !== "missing-value")
        );
      // Other marks count the rows they leave out for lack of a value.
      let missing = 0;
      // Those a field expects are among them.
      for (const { reason, count } of left ?? []) if (reason === "missing-value") missing += count;
      return missing >= rows;
    });
  }

  /** Writes that there is no data over the middle of the plots, where they have the room. */
  #sayEmpty(scene: Scene, measure: MeasureText): void {
    const text = this.say("empty", "No data");
    const { x, y, width, height } = spanOf(scene.panels);
    // Grid lines may cross the middle.
    const paint = { ...this.#styles.axisText("tickLabel", "x", 0), halo: "auto" as const };
    if (!text || !(measure(text, paint.css) <= width && paint.lineHeight <= height)) return;
    const at = { x: x + width / 2, y: y + height / 2, angle: 0 } as const;
    const under = plotSurface(this.#styles.plot(0)?.fill) ?? surface(this.#theme);
    scene.guides.push({
      kind: "caption",
      key: "empty",
      items: [
        textItem(text, { ...at, anchor: "middle", baseline: "middle" }, paint, under, measure),
      ],
    });
  }

  /** What the last scene's series marks left out, read again once what it depends on changes. */
  #tally(): Tallied {
    const config = this.#config;
    const idOf = (mark: ChartMark): MarkKey => mark.spec.id ?? config.marks.indexOf(mark);
    const key = JSON.stringify([
      // Marks of a table (custom marks may have none) read their rows'
      // revision; layout marks, their tables' versions.
      config.marks.map((mark) => {
        const { table, view, rows } = mark as Mark & { table?: unknown; view?: unknown };
        if (isLayoutMark(mark))
          return [tablesOf(mark).map((t) => t.version), viewOf(mark)?.revision];
        return table || view ? rows?.call(mark).revision : undefined;
      }),
      [...this.hidden],
      // Panels' scales, and the marks and series each hides through its own legend.
      this.#panelMarks.map(({ mark, frame, series }) => [
        frame.panel,
        frame.x.type,
        frame.y.type,
        frame.hidden.has(markKey(idOf(mark))),
        series.filter((s) => frame.hidden.has(s.key)).map((s) => s.key),
      ]),
    ]);
    const known = this.#tallied;
    if (known?.key === key) return known;
    const reserves = this.#reserves(this.#bands);
    const keeps = (table: Table, field: string) => keepsMissing(this.#featured, table, field);
    const tallies = new Map<ChartMark, Tally>();
    const tallyOf = (mark: ChartMark) =>
      tallies.get(mark) ?? tallies.set(mark, new Tally()).get(mark)!;
    const facts = new Map<string, SeriesFacts>();
    let over: Tallied["over"];
    // A mark drawing all its rows in several panels (one facets do not
    // split) reads them once; where those panels' scales differ, each
    // counts what it leaves out, naming itself.
    const scales = new Map<Mark, Set<string>>();
    const policies = new Map<Mark, Set<string>>();
    for (const { mark, frame } of this.#panelMarks) {
      // Marks counting nothing that summarize rows are not read below.
      if (!counted(mark) && !mark.omissions && mark.summarizes) continue;
      const reading = readingOf(mark);
      const reserved = reserves?.(frame.panel);
      const kept = (["x", "y"] as const)
        .map((axis) => {
          const field = axis === reading.along ? reading.position : reading.value;
          return +(
            reading.banded[axis] &&
            !!(reserved?.[axis] || (mark.table && field && keeps(mark.table, field)))
          );
        })
        .join("");
      (policies.get(mark) ?? policies.set(mark, new Set()).get(mark)!).add(kept);
      (scales.get(mark) ?? scales.set(mark, new Set()).get(mark)!).add(
        `${frame.x.type} ${frame.y.type} ${kept}`,
      );
    }
    // Only repeated copies under different policies need a row union for facts.
    // One bit per source row and series; ordinary charts allocate none.
    const accepted = new Map<string, Uint8Array>();
    const seen = new Map<string, Set<object>>();
    // How many of each series' rows the panels hold, over its parts.
    const placed = new Map<string, number>();
    for (const { mark, frame, series } of this.#panelMarks) {
      // Marks counting nothing may still be described by their rows' facts.
      const counts = counted(mark) || !!mark.omissions;
      if (!counts && mark.summarizes) continue;
      const tally = counts ? tallyOf(mark) : undefined;
      const apart = scales.get(mark)!.size > 1;
      const repeated = mark.spec.panel === "*" && reserves !== undefined;
      if (tally) tally.panel = apart ? frame.panel : undefined;
      const fresh = new Set(
        series.filter((s) => {
          const own = seen.get(s.key) ?? seen.set(s.key, new Set()).get(s.key)!;
          // Copies of a summary share its values; facet panels' summaries
          // may share positions (bins' centers), not values.
          const rows = mark.summarizes ? s.values : (s.rows ?? s.x);
          return !own.has(rows) && !!own.add(rows);
        }),
      );
      const parts = apart ? series : [...fresh];
      for (const s of fresh) placed.set(s.key, (placed.get(s.key) ?? 0) + s.length);
      // Series hidden are described, but what they leave out is not counted.
      const shown = parts.filter((s) => !frame.hidden.has(s.key));
      if (mark.omissions) {
        // A panel can show a series explicitly while its mark stays hidden.
        if (tally && (shown.length > 0 || !frame.hidden.has(markKey(idOf(mark)))))
          mark.omissions(shown, frame, tally, parts);
        continue;
      }
      // Marks reading their rows themselves (`Mark.readRows`) read on
      // from what the series' parts before held.
      const own = mark.readRows;
      const reading = readingOf(mark);
      if (!own && repeated && policies.get(mark)!.size > 1 && tally) {
        lostRows(
          mark,
          idOf(mark),
          series,
          (key) => !frame.hidden.has(key),
          frame.hidden,
          this.#featured?.of(mark)?.drawn,
          undefined,
          tally,
          keeps,
          reserves?.(frame.panel),
          true,
        );
      }
      const rank = mark.rows?.().rank;
      parts.forEach((s) => {
        const drawn = s.features?.shown?.(s) ?? s;
        // Copies of a series repeated under different policies hold
        // overlapping rows: their facts are of the rows' union.
        const unique =
          repeated && apart && mark.table
            ? (accepted.get(s.key) ??
              accepted.set(s.key, new Uint8Array(Math.ceil(mark.table.length / 8))).get(s.key))
            : undefined;
        const counting = frame.hidden.has(s.key) ? undefined : tally;
        // A series' facts are of each of its parts once.
        const merged = fresh.has(s) || unique;
        const before = facts.get(s.key);
        // A hidden copy already counted adds nothing; a mark's own reader would read it whole.
        if (own && !merged && !counting) return;
        const read = own
          ? own.call(mark, drawn, frame, counting, merged ? before : undefined, unique)
          : readRows(
              drawn,
              reading,
              frame.x,
              frame.y,
              counting,
              // Rows lost wholly lose every series of a wide mark: counted with the
              // first shown, or a pair's with the first shown of its series value.
              !reading.wide ||
                s === (s.pair ? shown.find((t) => t.pair?.value === s.pair!.value) : shown[0]),
              unique,
            );
        const covering = counting && mark.overlapping?.(drawn, frame);
        if (covering?.count) {
          const { count, first } = covering;
          const unit = reading.wide ? "observation" : "row";
          counting!.add("overlapping", unit, count, reading.position);
          over ??= { mark, row: first, count: 0 };
          if (over.mark === mark) over.count += count;
        }
        if (!merged) return;
        if (!before || own) {
          facts.set(s.key, read);
          return;
        }
        before.count += read.count;
        before.min = Math.min(before.min, read.min);
        before.max = Math.max(before.max, read.max);
        const later = (a: number, b: number) => (rank ? rank(a) > rank(b) : a > b);
        if (read.lastRow >= 0 && (before.lastRow < 0 || later(read.lastRow, before.lastRow)))
          [before.last, before.lastRow] = [read.last, read.lastRow];
      });
    }
    // Rows in no panel's series: without the category splitting them, or a
    // facet value. Rows of a mark hidden whole are not counted.
    const { facet } = config;
    const whole = (mark: ChartMark) => this.hidden.hiddenIn(markKey(idOf(mark)), mark.spec.panel);
    for (const { mark, series } of this.#base ?? []) {
      if (!counted(mark)) continue;
      const tally = tallyOf(mark);
      tally.panel = undefined;
      const id = idOf(mark);
      const shown = (key: string) => !this.hidden.hiddenIn(key, mark.spec.panel);
      if (whole(mark) && !series.some((s) => shown(s.key))) continue;
      // Rows `where` and `defined` leave out.
      const drawn = this.#featured?.of(mark)?.drawn;
      const hidden =
        (mark.spec.panel !== undefined && config.panels?.snapshot(this.hidden, mark.spec.panel)) ||
        this.hidden;
      if (mark.summarizes) {
        // Facets read rows only where their panels hold fewer than the table has.
        const { table } = mark;
        const unplaced = table && (this.#splitter?.splitter.placed?.(table) ?? 0) < table.length;
        if (series.length === 0)
          mark.omitsAll?.(tally, {
            features: this.#featured,
            reserves: reserves?.(mark.spec.panel),
          });
        else if (facet?.splits(mark) && unplaced)
          mark.inNoPanel?.(mark, id, series, shown, hidden, drawn, facet, tally, keeps);
        continue;
      }
      // Facets read rows only where their panels hold fewer than the series do.
      const split = facet?.splits(mark) && series.some((s) => s.length > (placed.get(s.key) ?? 0));
      lostRows(
        mark,
        id,
        series,
        shown,
        hidden,
        drawn,
        split ? facet : undefined,
        tally,
        keeps,
        reserves?.(mark.spec.panel),
      );
    }
    // A layout mark's rows facets place in no panel (what panels lay out,
    // they count), of the items the legend shows.
    if (facet)
      for (const mark of config.marks)
        if (isLayoutMark(mark) && mark.table && mark.spec.facet === undefined && !whole(mark)) {
          const { table } = mark;
          if ((this.#splitter?.splitter.placed?.(table) ?? 0) >= table.length) continue;
          const hides = mark.hides?.(this.hidden, idOf(mark), this.#featured);
          facet.lost(
            table,
            (each) => {
              for (let row = 0, n = table.length; row < n; row++) if (!hides?.(row)) each(row);
            },
            tallyOf(mark),
            keeps,
          );
        }
    const tallied = { key, tallies, facts, over };
    // Read between a write and the scene drawing it, the series are still the rows'
    // before: kept under the revision written, their counts would outlive that scene.
    if (this.drawnMarks().every((drawn) => drawn.current())) this.#tallied = tallied;
    return tallied;
  }

  /**
   * Sentences describing what layout marks drew in the last scene: in
   * `panel`, or in the chart's one panel, or each panel's after its name,
   * up to `max` panels.
   */
  layoutSummary(panel?: string, max?: number): string | undefined {
    return this.#items?.summary(panel, max);
  }

  /** With facets, the inspection names its panel. */
  #inPanel(view: PanelView, inspection: AxisInspection | undefined): AxisInspection | undefined {
    return inspection && this.#namesPanels ? { ...inspection, panel: view.key } : inspection;
  }

  /** Lets go of what the last scene drew of marks along axes, and their buffers. */
  #releaseMarks(): void {
    for (const pool of this.#buffers) pool.clear();
    this.#views = [];
    this.#drawn = [];
    this.#records = [];
    this.#panelMarks = [];
    this.#base = this.#owners = undefined;
    this.#splitter = undefined;
  }

  /** Lets go of what scenes drew and read, and their buffers. */
  dispose(): void {
    this.#epoch++;
    this.#releaseMarks();
    this.#panelList = undefined;
    this.#tallied = undefined;
    this.#captionRead = undefined;
    this.#entries = [];
    this.#placed = undefined;
    this.#items = undefined;
    this.#all = [];
    // Joined layout marks (a 3D chart's box) keep their geometry buffers.
    this.#layouts = [];
  }
}

/** The area the plots of `panels` span. */
function spanOf(panels: readonly Panel[]): Rect {
  const plots = panels.map(({ plot }) => plot);
  const x = Math.min(...plots.map((p) => p.x));
  const y = Math.min(...plots.map((p) => p.y));
  const right = Math.max(...plots.map((p) => p.x + p.width));
  const bottom = Math.max(...plots.map((p) => p.y + p.height));
  return { x, y, width: right - x, height: bottom - y };
}

/** Whether one of the first rows of `s`, placed `along` an axis, has a value, so that they need not all be read. */
function startsDrawn(s: Series, along: "x" | "y"): boolean {
  const { rows, length, features } = s;
  const low = s.range ? (along === "x" ? s.y0 : s.x0) : undefined;
  for (let k = 0; k < Math.min(length, 1000); k++) {
    const row = rows === undefined ? k : rows[k]!;
    const held = [s[along], s.values, low].every(
      (column) => !column || Number.isFinite(column[row]!),
    );
    if (held && features?.drawn?.(row) !== false) return true;
  }
  return false;
}

/** The chart's furniture as `#furniture` places it, and the room it keeps from the panels. */
interface Furniture {
  /** The title and legends placed on the chart's sides. */
  guides: Guide[];
  /** The legends inside a plots, placed once the panels are, and where. */
  inside: { place: InsidePlace; measured: MeasuredLegend }[];
  /** The legends beside one subplot each, placed once the panels are. */
  beside: { panel: string; place: SidePlace; measured: MeasuredLegend }[];
  /** Whether the spacing on each side is automatic, padding giving that side none. */
  auto: (side: Side) => boolean;
  /** Where the panels start below what is above them. */
  top: number;
  /** The room under the plots' axes: the bottom's padding, legend, and title. */
  lift: number;
  /** The room beside the plots' axes on each side: padding, a legend, and marks' labels. */
  left: number;
  right: number;
  /**
   * Of that room, padding's and legends', left and right: the marks'
   * labels' tracks left out. x end tick labels may stand under those
   * tracks, so the margin rule keeps them within this.
   */
  outerInset: readonly [left: number, right: number];
  /** The room left for a chart of one layout mark, which has no axes. */
  box: Rect;
}

/** A legend inside `box`, drawn on `surface`, at its place's corner or edge, as it best fits there. */
function insideBox(
  { place, measured }: Furniture["inside"][number],
  box: Rect,
  surface?: string,
): Guide[] {
  const inset = place.inset ?? 8;
  const width = Math.max(0, box.width - 2 * inset);
  const fitted = measured.again?.(box.height - 2 * inset, width) ?? measured;
  const { x, y } = insideAt(place.inside, box, fitted.width, fitted.height, inset);
  return fitted.place(x, y, surface);
}

/**
 * Where geometry cut to `plot` is cut: the plot, reaching past the ends
 * of its fitted axes by `reach`, so strokes on the data's extremes (a
 * line at its highest value, an outline on the baseline) draw whole. Ends
 * set or viewed cut at the plot, where data past them is left out, as do
 * the ends along y while x is: y fits what is drawn within x. Undefined
 * where no end reaches past.
 */
function plotCut(
  plot: Rect,
  xFitted: boolean,
  yFitted: boolean,
  banded: boolean,
  reach: number,
): Rect | undefined {
  const across = xFitted ? reach : 0;
  const along = (xFitted || banded) && yFitted ? reach : 0;
  if (!across && !along) return undefined;
  return {
    x: plot.x - across,
    y: plot.y - along,
    width: plot.width + 2 * across,
    height: plot.height + 2 * along,
  };
}

/**
 * How far what `drawn` draws cut to the plot reaches past the places of
 * its rows: its geometry's strokes, or as far as its mark says it drew (a
 * segment mark's widths and caps).
 */
function drawnReach(drawn: readonly { of: Mark; geometry: readonly Geometry[] }[]): number {
  let reach = 0;
  for (const { of: mark, geometry } of drawn)
    reach = Math.max(reach, mark.inkReach?.() ?? 0, strokeReach(geometry));
  return reach;
}

/** Whether a side runs across the chart, above or below the plots. */
function across(side: Side | undefined): boolean {
  return side === "top" || side === "bottom";
}

/** An x view of every value, with no breaks. */
const WHOLE = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, undefined] as const;

/** Where a chart without facets draws: one panel, without headers. */
const ONE_PANEL: PanelGrid = { columns: 1, rows: 1, header: 0, columnHeader: 0, rowHeader: 0 };

function numberFormatter(locale: string | undefined): Formatter {
  return (value) => formatNumber(value, locale);
}

/** The category at a band index, as its axis writes it. */
function categoryOf(texts: readonly string[]): Formatter {
  return (value) => texts[Math.round(value)] ?? "";
}

/** The table of the first of the chart's marks reading one with field `field`. */
function tableOf(config: ChartConfig, field: string): Table | undefined {
  return (config.marks as readonly Mark[]).find(({ table }) => table?.has(field))?.table;
}

/** The label the displays `fields` give field `field` of `table`, else its name. */
function labelOf(field: string, table: Table | undefined, fields: ChartFields | undefined): string {
  return fields?.of(table, field)?.label ?? field;
}

/** Whether scenes describe bars and slices for value transitions (`animation.values`). */
function keyedBy(config: ChartConfig): boolean {
  return (config.animation as AnimationSpec | undefined)?.values === true;
}

/** Whether an axis' `grid` setting asks for grid lines (true or an object) rather than taking its default. */
function asksGrid(grid: unknown): boolean {
  return grid === true || typeof grid === "object";
}

/** The scale a mark places its y values on: "y", "yRight", or one of the chart's `yAxes`. */
function scaleOf(mark: Mark): string {
  return scaleOfAxis(mark.spec.axis);
}

/**
 * Rejects configurations whose mark identities would collide or cannot be
 * laid out; returns the marks along axes, the layout marks, and each mark
 * along axes' index among the chart's marks.
 */
function validate(config: ChartConfig): [Mark[], LayoutMark[], number[]] {
  for (const [i, { spec }] of config.marks.entries()) {
    const { zIndex } = spec;
    const finite = zIndex === undefined || Number.isFinite(zIndex);
    checkOption(finite, "chart", `marks[${i}].zIndex`, "a finite number", zIndex);
  }
  const { weekStart } = config;
  checkOption(
    weekStart === undefined || WEEKDAYS.includes(weekStart),
    "chart",
    "weekStart",
    WEEKDAY_NAMES,
    weekStart,
  );
  // A street map goes under maps; a chart of other marks has none.
  if (
    config.basemap !== undefined &&
    !config.marks.some(({ spec }) => spec.type === "geoshape" || spec.type === "geopoint")
  )
    throw new ChartError({
      code: "invalid-option",
      path: "basemap",
      message:
        "chart basemap: a street map goes under maps, and the chart has none; add geoshape or geopoint marks, or remove basemap",
    });
  const marks: Mark[] = [];
  const positions: number[] = [];
  let layouts: LayoutMark[] = [];
  const ids = new Set<string>();
  config.marks.forEach((mark, index) => {
    const id = mark.spec.id;
    if (id !== undefined && ids.has(id)) throw new Error(`id: "${id}" names two marks`);
    if (id !== undefined) ids.add(id);
    if (isLayoutMark(mark)) layouts.push(mark);
    else {
      marks.push(mark as Mark);
      positions.push(index);
    }
  });
  for (const mark of marks) {
    // The right axis measures values; marks placed along y belong on the left
    // (marks of cells refuse it themselves).
    if (scaleOf(mark) !== "y" && mark.tooltip === "y")
      throw new Error(
        `${mark.spec.type} axis: marks along y cannot use the ${mark.spec.axis === "right" ? "right axis" : `value axis ${JSON.stringify(mark.spec.axis)}`}; drop axis`,
      );
  }
  const maxLines = typeof config.title === "object" ? config.title.maxLines : undefined;
  if (maxLines !== undefined)
    checkOption(
      Number.isInteger(maxLines) && maxLines >= 1,
      "chart",
      "title.maxLines",
      "a whole number of at least 1",
      maxLines,
    );
  const duration = typeof config.animation === "object" ? config.animation.duration : undefined;
  if (duration !== undefined && !(Number.isFinite(duration) && duration >= 0))
    throw new RangeError(`chart animation.duration: expected 0 or more ms; received ${duration}`);
  if (!config.panels) {
    const index = config.marks.findIndex((mark) => mark.spec.panel !== undefined);
    const named = config.marks[index];
    if (named)
      throw new ChartError({
        code: "unknown-reference",
        path: `marks[${index}].panel`,
        mark: named.spec.id ?? index,
        message: `${named.spec.type} panel: the chart has no panels; drop it`,
      });
  }
  // Facets and panels check their marks, layout marks too; without them,
  // layout marks have the chart to themselves.
  const panelled = config.facet ?? config.panels;
  if (panelled) layouts = panelled.check(marks, config, layouts);
  else if (layouts[0]) layouts = layouts[0].views.alone(layouts, marks, config);
  config.navigator?.check(marks, config);
  config.rowSelection?.check(config, marks, layouts);
  return [marks, layouts, positions];
}

/** A mark's part of a panel's scene, as it draws it. */
function geometryOf(
  mark: Mark,
  series: readonly Series[],
  frame: Frame,
  key: MarkKey,
  rows?: RowParts,
): Geometry[] {
  return mark.geometry(series, frame, key, rows);
}

/** A mark's geometry, cut and painted as its `clip` and `zIndex` say when it sets them. */
function paintedAs(mark: Mark, geometry: Geometry[]): Geometry[] {
  const { clip, zIndex } = mark.spec;
  // Set on the mark's own geometry, which records and marks' lookups know it by.
  if (clip === undefined && !zIndex) return geometry;
  for (const g of geometry) Object.assign(g, { clip, zIndex });
  return geometry;
}

/** An ascending range, or null for none or an empty one. */
function range(domain: readonly [number, number] | null): [number, number] | null {
  return domain && domain[0] !== domain[1] ? [Math.min(...domain), Math.max(...domain)] : null;
}

/**
 * An ascending viewport the way the axis runs, so reversed axes stay
 * reversed: as its configured domain, or without one, as its marks ask.
 */
function oriented(
  viewport: readonly [number, number],
  domain: readonly [number, number] | undefined,
  marks: readonly MarkSeries[],
  axis: "x" | "y",
): [number, number] {
  const [lo, hi] = viewport;
  return (domain ? domain[0] > domain[1] : descends(marks, axis)) ? [hi, lo] : [lo, hi];
}

/** Whether `axis`' automatic domain runs from high to low (`Mark.descends`). */
function descends(marks: readonly MarkSeries[], axis: "x" | "y"): boolean {
  return marks.some(({ mark }) => mark.descends === axis);
}

/** A table's category field whose values take palette slots in its dictionary's order (see `ChartModel#slot`). */
interface SlotField {
  table: Table;
  field: string;
  /** The index of the first mark reading it. */
  at: number;
  /** The dictionary slots were last taken from, how much of it, and its revision then. */
  of?: readonly string[];
  count: number;
  revision?: number;
}
