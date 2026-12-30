// What the model asks of the guide compiler, the code that plans guides
// beyond the default (ticks other than a count, pattern and function formats,
// the chart's `scales` and `guides`, legend layouts). The compiler loads with
// the charts that use it: a live chart imports it before drawing such a
// configuration, and static output (SVG, PDF, specs) brings it with it, so
// charts that use none of it carry none of it.

import { origins } from "../data/origin.ts";
import { utcDate } from "../data/utc-date.ts";
import { markupOf, n } from "../draw/markup.ts";
import { textItemMarkup } from "../draw/text.ts";
import { fadeArea, translucent } from "../draw/translucent.ts";
import { fieldAxes, fieldsIn, fills } from "../fields/axes.ts";
import type { ChartFields } from "../fields/chart.ts";
import { fieldWriters, formatKey, shownFields } from "../fields/plain.ts";
import { missingValue } from "../fields/values.ts";
import {
  type Formatter,
  formatNumber,
  minusSign,
  numberFormatter,
  numberTickLabels,
  timeFormatter,
  timeTickLabels,
  wholeFirst,
} from "../format/format.ts";
import { isPattern, lazyFormat, NUMBER, numberWriter } from "../format/plain.ts";
import { shareFormatter } from "../format/share.ts";
import { constantTime, fromWall, toWall } from "../format/zone.ts";
import type { ChartAxisOptions } from "../guides/options.ts";
import { aligned } from "../layout/place.ts";
import {
  breakLine,
  centeredLines,
  fitApart,
  fitLines,
  fitText,
  isEllipsis,
  type MeasureText,
  nameHeight,
  shapedMeasure,
  struckThrough,
  textDepth,
  textHalo,
  textHeight,
  textItem,
  textLines,
  textWidth,
  wrapText,
} from "../layout/text.ts";
import { mapValue } from "../lod/m4.ts";
import { isLayoutMark } from "../marks/layout-mark.ts";
import { type BandList, type Mark, usesY } from "../marks/mark.ts";
import type { Series } from "../marks/series.ts";
import { seriesNames } from "../marks/series-names.ts";
import type { TooltipWriters } from "../marks/tooltip-fields.ts";
import { domainExtent, unionExtent } from "../marks/trace.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import { colorChannels } from "../scale/color.ts";
import type { PositionScale } from "../scale/scale.ts";
import { chooseInterval, timeTicks, weekOrigin } from "../scale/time.ts";
import { strokeKey } from "../scene/grid.ts";
import {
  type AxisGuide,
  type GuideItem,
  type Panel,
  type Rect,
  tickLabelGap,
} from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { Place, Side } from "../spec/place.ts";
import type { ScaleScope, Weekday } from "../spec/spec.ts";
import { dashPattern } from "../style/dash.ts";
import { cssFont, insets, type TextPaint, textPaint } from "../style/style.ts";
import { surface, type Theme } from "../theme.ts";
import {
  type AxisContext,
  type AxisPlan,
  autoTicks,
  blankRepeats,
  createScale,
  type LabelsMeet,
  labelledOf,
  loneInstant,
  niceAxisDomain,
  planAxis,
  spread,
  tickCountOf,
  tooltipFormatter,
  usableDomain,
  valueDomain,
  wholeCount,
  writtenTicks,
} from "./axis.ts";
import type { clearDomain, DomainFit } from "./clearance.ts";
import type { CompiledFeatures, DisplayCode, FeatureCompiler } from "./features.ts";
import type { MarkSeries } from "./inspect.ts";
import {
  entryOf,
  type LegendContent,
  type LegendFlow,
  type LegendText,
  type MeasuredLegend,
  measureLegends,
} from "./legend.ts";
import type { Say } from "./messages.ts";
import type { ChartConfig, DrawnAxes } from "./model.ts";
import type { MarkOmissions } from "./omissions.ts";
import type { PanelSplit, YLabelRoom } from "./panel-layout.ts";
import { domainEnds, type ScaleName, unsuitedDomain } from "./scales.ts";
import type { ChartStyles } from "./styles.ts";

/**
 * The code charts load before they draw what needs it, once a chart on the
 * page has loaded it (dom/chart.ts): the guide compiler, the feature
 * compiler, the display code (`DisplayCode`, which static output brings
 * with its compilers), and what writes marks' tooltip fields and content
 * (`TooltipWriters`).
 */
export const LOADED: [GuideCompiler?, FeatureCompiler?, DisplayCode?, TooltipWriters?] = [];

/** Compilers as `LOADED` holds them, which models take (the display code they read from `LOADED`). */
export type Compilers = readonly [
  guides?: GuideCompiler | undefined,
  features?: FeatureCompiler | undefined,
  displays?: DisplayCode | undefined,
  writers?: TooltipWriters | undefined,
];

/** Plot width in CSS pixels below which value axes give way. */
export const LEAST_PLOT = 48;

/**
 * What the guide compiler and the feature compiler use of the chart's own
 * code, handed to them rather than imported: a module both the chart and a
 * compiler's chunk imported would move out of the chart's first chunk into
 * a chunk of its own (as esbuild splits code), which compresses worse.
 * `loaded` is what charts load (`LOADED`), whose display code the
 * compilers use.
 */
export const GUIDE_KIT = {
  loaded: LOADED,
  textItemMarkup,
  translucent,
  fadeArea,
  surface,
  textPaint,
  formatNumber,
  numberFormatter,
  numberWriter,
  NUMBER,
  minusSign,
  shareFormatter,
  numberTickLabels,
  timeFormatter,
  timeTickLabels,
  wholeFirst,
  toWall,
  fromWall,
  constantTime,
  domainEnds,
  utcDate,
  chooseInterval,
  timeTicks,
  weekOrigin,
  planAxis,
  autoTicks,
  labelledOf,
  spread,
  writtenTicks,
  blankRepeats,
  textItem,
  struckThrough,
  textLines,
  fitText,
  fitLines,
  fitApart,
  isEllipsis,
  wrapText,
  breakLine,
  centeredLines,
  textDepth,
  textWidth,
  textHeight,
  nameHeight,
  shapedMeasure,
  wholeCount,
  tickLabelGap,
  strokeKey,
  cssFont,
  dashPattern,
  insets,
  aligned,
  textHalo,
  measureLegends,
  entryOf,
  n,
  markupOf,
  mapValue,
  ChartError,
  origins,
  colorChannels,
  domainExtent,
  unionExtent,
  usableDomain,
  valueDomain,
  loneInstant,
  unsuitedDomain,
  niceAxisDomain,
  createScale,
  tickCountOf,
  tooltipFormatter,
  alignsTickLabels,
  scaleOfAxis,
  fieldAxes,
  fieldsIn,
  fills,
  fieldWriters,
  shownFields,
  formatKey,
  missingValue,
  seriesNames,
  usesY,
  isLayoutMark,
};

export type GuideKit = typeof GUIDE_KIT;

/** Plans a configuration's guides (guides/compile.ts). */
export interface GuideCompiler {
  compile(config: ChartConfig): CompiledGuides;
}

/** The omission caption as laid out: the room it takes, and its lines from (x, y), its top left. */
export interface CaptionLayout {
  readonly height: number;
  items(x: number, y: number): GuideItem[];
}

/** A configuration's guides as the compiler planned them. */
export interface CompiledGuides {
  /** The configuration as the model reads it: each scale's listed axis on its default side read as its short form. */
  readonly config: ChartConfig;
  /**
   * `context`, the context of an axis of scale `scale`, with how its ticks
   * are planned and its values written where its settings ask for more
   * than a count and Intl options. `panel` identifies the subplot whose
   * axis settings it reads, in the layout's order, for error paths.
   */
  context(context: AxisContext, scale: string, panel?: number): AxisContext;
  /**
   * Orders what each of `panels` paints by zIndex (`Panel.paint`; see
   * scene/paint.ts), keeping a panel's order while its values stay.
   */
  paint(panels: readonly Panel[]): void;
  /**
   * The axes `guides` lists, where they change the default ones; and from
   * when a scale's tick labels are first planned in lines (a format's
   * "\n"), its axis on its default side, which the model lays out again for.
   */
  readonly axes?: CompiledAxes | undefined;
  /**
   * Identifies each value axis with one data series, from the chart's
   * series `base`: writes its tick labels and title in the series' color
   * where its marks paint it alike (`styles.ink`), and titles the axes of
   * `yAxes` that give no title. It gives what titles y's or yRight's:
   * their settings, titled with their series' label where they give no
   * title ("" gives none). Only charts with `yAxes` ask.
   */
  identify(
    base: readonly MarkSeries[],
    styles: ChartStyles,
  ): (options: ChartAxisOptions | undefined, scale: string) => ChartAxisOptions | undefined;
  /**
   * The texts of the bands of the band axis along `axis`, from their keys
   * and labels: as the display of the fields marks place in bands there
   * writes them, where they agree on it; undefined where bands keep their
   * labels.
   */
  readonly categories: (
    axis: "x" | "y",
    keys: readonly string[],
    labels: readonly (string | null)[],
  ) => readonly string[] | undefined;
  /**
   * `values` of category field `field` (a facet's) as the displays of the
   * fields of that name write them, where they agree; undefined where
   * values are written as they are.
   */
  readonly values: (
    field: string,
    values: readonly (string | null)[],
  ) => readonly string[] | undefined;
  /** The chart's position scales of its own, where `scales` names any (guides/positions.ts). */
  readonly scales?: CompiledScales | undefined;
  /**
   * `list`, `mark`'s bands, in rows' order (`order: "rows"`;
   * guides/band-order.ts); undefined for bands that cannot be ordered so,
   * or with `path` ("chart x"), a refusal naming it.
   */
  readonly rowsOrder: (mark: Mark, list: BandList, path?: string) => BandList | undefined;
  /**
   * With `omissionCaption`, lays out the caption saying `sentences` (what
   * `marks` left out, then the sentences `layers` of the parts of the
   * chart left out whole) within `width`, in a chart `height` tall:
   * wrapped, or counted in short where that takes too much room.
   */
  readonly caption?:
    | ((
        sentences: readonly string[],
        marks: readonly MarkOmissions[],
        layers: readonly string[],
        width: number,
        height: number,
        theme: Theme,
        measure: MeasureText,
        say: Say,
      ) => CaptionLayout)
    | undefined;
  /**
   * The chart's legends, measured, and where each goes, where legend
   * settings or `guides` ask for more than the automatic legend: `content`
   * is what the automatic legend would show, `flow` how a legend placed
   * somewhere flows by default, and `marks` every mark's series.
   */
  readonly legends?:
    | ((
        content: LegendContent,
        text: LegendText,
        flow: (place: Place) => LegendFlow,
        marks: readonly MarkSeries[],
        theme: Theme,
        chart: { readonly width: number; readonly height: number },
      ) => PlacedLegend[])
    | undefined;
}

/**
 * Position scales of the chart's own (`scales.depth: { type: "linear" }`),
 * which marks place values on by name.
 */
export interface CompiledScales {
  /**
   * Their domains, one per instance (`instances`, each panel's under a
   * scope, the layout's by default), from what the instance's panels'
   * marks (`panels[i]`, those it draws by `members[i]`) place on them,
   * `hidden` series left out; padded by default with the `room` each
   * mark asks for, over the shortest plot (`length`) of the instance.
   */
  resolve(scene: {
    split: Pick<PanelSplit, "panels" | "members">;
    hidden: (mark: Mark, series: Series) => boolean;
    groups: DomainFit["groups"];
    zone: string;
    weekStart: Weekday;
    locale: string | undefined;
    instances: (scope: ScaleScope | undefined, path: string) => readonly number[];
    room: (mark: Mark) => MarkRoom | undefined;
    /** Pixels `mark` draws past its series' ends away from zero (bars' labels). */
    headroom: (mark: Mark, series: readonly Series[]) => number;
    /** Panel `i`'s plot's length along `axis`, read once panels are placed. */
    length: (i: number, axis: "x" | "y") => number;
    /** The chart's compiled features, which marks' extents read (`Mark.xExtent`). */
    features: CompiledFeatures | undefined;
  }): OwnScales;
}

/** What a mark draws past its values, and how a fitted domain keeps room for it: the mark's or its features'. */
export interface MarkRoom {
  readonly inset?: { readonly x: number; readonly y: number } | undefined;
  readonly clearDomain?: typeof clearDomain | undefined;
}

/** The chart's position scales of its own for one scene. */
export interface OwnScales {
  /** Each panel's instance of scale `name`, as its scope says; undefined for a name the chart has no scale of. */
  groupOf(name: string): readonly number[] | undefined;
  /** The names of those whose domain is given rather than fitted to what their marks draw. */
  readonly set: readonly string[];
  /** Scale `name` along `axis` over panel `i`'s `plot`. */
  scale(name: string, axis: "x" | "y", i: number, plot: Rect): PositionScale;
  /**
   * An axis of scale `name` for panel `i` over `size` pixels from `start`,
   * across the plot (x, left to right) or along it (y, bottom to top);
   * without `start`, before panels are placed, padded for `size`;
   * undefined for a name the chart has no scale of.
   */
  plan(
    name: string,
    i: number,
    size: number,
    across: boolean,
    start?: number,
  ): AxisPlan | undefined;
  /** How tooltips write the values `mark` places on these scales over panel `i`'s `plot`, by direction. */
  formats(mark: Mark, i: number, plot: Rect, numbers: Formatter): { x?: Formatter; y?: Formatter };
}

/** A legend measured, with where it goes and its track's key. */
export interface PlacedLegend {
  key: string;
  place: Place;
  measured: MeasuredLegend | undefined;
  maxShare?: number | undefined;
  /** Sentences for the chart's description of what it draws that is not a button: its keys, and entries that explain. */
  notes?: readonly string[] | undefined;
}

/**
 * Axes the guides list beyond the default ones, or drawn other than they
 * are: tick layers, tick marks and labels of their own, axes above the
 * plots and y axes on the right. The model keeps the room they ask for and
 * hands them each panel's default axes to change.
 */
export interface CompiledAxes {
  /**
   * Pixels they take above the plots, and below beyond the room the model
   * keeps for the default x axes' labels (`xRoom`): the most any panel's
   * take, and each panel's (`tops`, `bottoms`; its own where a room of
   * its own holds its axes, else the most); which panels draw an axis
   * above their plot; which write x labels, below, above, or inside their
   * plot; and how far each panel's y labels reach past their end ticks
   * (half a label's box, or text), of the panels `state.labeled` says may
   * show y labels and of axes on the right, and would, a `line` each.
   */
  across(state: AxesState): {
    top: number;
    bottom: number;
    tops: readonly number[];
    bottoms: readonly number[];
    over: readonly boolean[];
    labels: readonly boolean[];
    reach: readonly number[];
    line: readonly number[];
  };
  /**
   * Where panel `i`'s x labels over `plan`, below and above it, every
   * layer's as drawn, begin and end along the plan's range; undefined
   * where it draws none.
   */
  ends(plan: AxisPlan, state: AxesState, i: number): [number, number] | undefined;
  /**
   * Pixels they take beside the plots, beyond the default y axes', once y
   * is planned: the most for every panel (margins), and each panel's own
   * (`lefts`, `rights`: within its room where it has one, else as its
   * labels reach); which panels draw an axis other than the default one
   * on the left or the right of their plot (`before`, `after`); and what
   * the axes on either side of a facet's plots take `between` its columns,
   * the default ones too, with the whitespace (`space`) their labels keep
   * past that off the plots beside them.
   *
   * The value axes of `yAxes` in `held` are left out. Without it, where a
   * placement with the last of these left a plot narrower than they keep
   * and something `gives` way, one does: category names that a room's most
   * let grow past their share of the chart's width keep to it; then in
   * subplots, and facets with a least room between columns, names are cut as
   * the model cuts them, and the room between columns is what its labels
   * need; then, one at a time, those value axes, the last listed first.
   * Names and rooms are whole again from a `fresh` start.
   *
   * `level` says what they take: 2 where any name grew past its share, 1
   * where names or rooms gave way, else the last scene's while rows are only
   * appended, or 0. Margins across kept from a scene of a higher one are
   * given back.
   */
  beside(
    state: AxesState,
    held?: readonly string[],
    fresh?: boolean,
  ): {
    left: number;
    right: number;
    between: readonly [left: number, right: number];
    space: readonly [left: number, right: number];
    lefts: readonly number[];
    rights: readonly number[];
    before: readonly boolean[];
    after: readonly boolean[];
    level: number;
    gives: boolean;
  };
  /** The value axes of `yAxes` the last scene's width left out, by name in its order (see `beside`). */
  omitted(): string[];
  /** Whether y is drawn on the right, even with no automatic axis on the left. */
  movedY(state: AxesState, value: (i: number) => boolean): boolean;
  /**
   * How the axis on `scale`'s default side writes panel `i`'s tick labels:
   * a paint for each of its layers that writes them (none where the guides
   * list it with no labels); undefined where the guides do not list it.
   */
  tickLabels(scale: string, i: number, styles: ChartStyles): readonly TextPaint[] | undefined;
  /**
   * Where an axis the guides list draws `scale`'s plan (on its default
   * side, or with none there, the first listed): whether its neighbouring
   * labels meet as it draws them in those of `panels` it draws in, along y
   * each panel's moved inside the chart or its inset's box where its plot
   * stands, `plotAt` its plot's top; or false where it draws none, writes
   * none, or keeps them apart its own way ("hide", "stagger", "wrap",
   * rotation candidates), whose ticks then keep their count; undefined
   * where the model draws the plan's labels (see `AxisContext.meets`).
   */
  labelsMeet(
    scale: string,
    panels: readonly number[],
    state: AxesState,
    plotAt?: (i: number) => number,
  ): LabelsMeet | false | undefined;
  /**
   * Panel `index`'s axes along `plot`: the default ones, `axes`, changed and
   * added to, as `drawn` and the chart's `own` scales plan them.
   */
  panel(
    axes: readonly AxisGuide[],
    state: AxesState,
    index: number,
    plot: Rect,
    drawn: DrawnAxes,
    own: OwnScales | undefined,
  ): AxisGuide[];
  /**
   * Panel `index`'s axes as `panel` lays them out from `axes`, its default
   * ones, for plans other than the scene's, `drawn`: value transitions'
   * frames, which leave out the rows of labels the scene's room does.
   */
  moving(
    axes: readonly AxisGuide[],
    state: AxesState,
    index: number,
    plot: Rect,
    drawn: DrawnAxes,
    own: OwnScales | undefined,
  ): MovingAxes;
  /**
   * How the listed axis drawing x's plan writes panel `i`'s category names:
   * their paint, the most pixels they may take from the axis' line, `gap`
   * from it by default (none where its labels' settings say how they lie,
   * or they are inside the plot), and whether they are above the plot;
   * false where it writes none, undefined where the model's axis does.
   */
  names(
    state: AxesState,
    i: number,
  ): { paint: TextPaint; most: number; above: boolean } | false | undefined;
  /**
   * Whether the room `across` kept fits the x axes as panel `i`'s x plan,
   * `planOf(i)`, labels them, and the reach it gave fits the y labels as
   * planned; if not, `across` keeps more for scenes of this size, and the
   * model lays the scene out again.
   */
  fits(state: AxesState, planOf: (i: number) => AxisPlan): boolean;
}

/**
 * A panel's axes the guides list, laid out again for other plans: its
 * default axes (`defaults`, also laid out for those plans), and the
 * guides' axes from them, y titles beside the labels of those plans.
 */
export interface MovingAxes {
  readonly defaults: readonly AxisGuide[];
  at(defaults: readonly AxisGuide[], drawn: DrawnAxes): AxisGuide[];
}

/**
 * How a listed axis of `scale` is placed among the panels: as its `repeat`
 * says, by the scale's instances, but where panels' own settings hide it (`off`).
 */
export interface ListedPlacing {
  readonly scale: string;
  readonly repeat: "outer" | "all" | undefined;
  readonly off?: readonly boolean[] | undefined;
}

/** What the guides' axes read of a scene the model lays out. */
export interface AxesState {
  readonly measure: MeasureText;
  readonly styles: ChartStyles;
  /** What labels are drawn on, for their halos. */
  readonly surface: string;
  /** The chart's size. */
  readonly width: number;
  readonly height: number;
  /**
   * The chart's furniture: the room beside the plots' axes (padding, side
   * legends, marks' labels outside the plots), of that padding's and
   * legends' (`outerInset`, which x end labels stay within, under marks'
   * labels' tracks), and whether the spacing on each side is automatic.
   */
  readonly head: {
    readonly left: number;
    readonly right: number;
    readonly outerInset: readonly [left: number, right: number];
    auto(side: Side): boolean;
  };
  /** Panels in a row, and whether panels have headers above them. */
  readonly columns: number;
  readonly headers: boolean;
  /** Which panels label x below them, and the left and right y beside them. */
  readonly labeled: Readonly<Record<ScaleName, readonly boolean[]>>;
  /** Which panels label each value axis of `yAxes` the chart's marks place values on, by scale. */
  readonly named?: readonly { axis: string; labeled: readonly boolean[] }[] | undefined;
  /**
   * Once y is planned, the room the model keeps beside the plots for the
   * left and right y labels and titles, which the guides' axes take the
   * place of on their scales' default sides, and stack beyond.
   */
  readonly rooms?: readonly [YLabelRoom, YLabelRoom] | undefined;
  /** Which panels draw marks along the left y axis, shown or not. */
  readonly drawsY: readonly boolean[];
  /** Omit y even where a guide moved its axis to the right. */
  omitLeft?: (i: number) => boolean;
  /** Pixels the model keeps below the plots for the x axis' tick marks and labels, its title apart. */
  readonly xRoom: number;
  /** Of those, the labels' lines: one, or category labels' several. */
  readonly xLabelLines: number;
  /** Pixels from the line of panel `i`'s x axis below its plot to its labels, as the model draws them. */
  xGap(i: number): number;
  /**
   * In a layout of cells, in place of rows of `columns`: whether panel `i`
   * is the highest of the panels with axes lined up with it that share its
   * instance of `axis`' scale (where axes above the plots go), or the last
   * of those drawing along y and sharing it in its row (where axes on the
   * right go), among the panels `axis` is not hidden in (`off`) and as its
   * `repeat` says; its plot's width at a first guess; for an inset, the
   * span down its box, which its labels along y stay inside; and whether
   * its cell starts (or with `end`, ends) where the layout does along x.
   */
  readonly cells?: {
    top(i: number, axis: ListedPlacing): boolean;
    last(i: number, axis: ListedPlacing): boolean;
    width(i: number): number;
    within(i: number): readonly [number, number] | undefined;
    edge(i: number, end: boolean): boolean;
  };
  /**
   * The plan of panel `panel`'s axis of `scale`: for x, one over `pixels`
   * (for room, before x is planned); for y, its own; for a scale of the
   * chart's own, one over `pixels` across from `start` (0 by default), or
   * without them along its plot.
   */
  plan(scale: string, panel: number, pixels: number, start?: number): AxisPlan | undefined;
}

/**
 * Whether tick label styles (a theme's, axes' short forms', subplots',
 * listed guides'), or the base text styles they start from, align labels
 * at their ticks: the axes the guides list draw them so, and scales
 * without one get one on their default side (guides/axes.ts).
 */
function alignsTickLabels(config: ChartConfig): boolean {
  const aligns = (value: unknown): boolean =>
    typeof value === "object" &&
    value !== null &&
    Object.entries(value).some(([key, style]) =>
      key === "tickLabel" || key === "text"
        ? (style?.align ?? style?.verticalAlign) !== undefined
        : typeof style === "object" && aligns(style),
    );
  return aligns([
    config.theme,
    config.x,
    config.y,
    config.yRight,
    config.panels?.list,
    config.guides,
  ]);
}

/**
 * Whether a configuration uses what only the guide compiler plans: ticks
 * other than a number, formats other than Intl options and number patterns
 * (time patterns, durations, units with prefixes), `scales`, `guides`, axes' `place` and
 * `room`, and legend settings beyond its place and style.
 */
export function needsGuides(config: ChartConfig, plain?: ChartFields): boolean {
  const { x, y, yRight, legend, panels, scales } = config;
  const marks = config.marks as readonly Mark[];
  return (
    // Field displays write axes' text; position scales, the short forms'
    // and the chart's own, are planned there; and the omission caption.
    // The value axes of `yAxes` are checked, placed, and drawn there.
    !!(
      (config.fields && !plain) ||
      config.guides?.length ||
      config.omissionCaption ||
      config.yAxes?.length
    ) ||
    alignsTickLabels(config) ||
    // Marks painted out of their order, and on scales of the chart's own.
    marks.some(
      ({ bound, scaled, spec }) =>
        scaled ||
        !!spec.zIndex ||
        // Annotations listed by their labels.
        spec.legend === true ||
        bound?.x?.kind === "scale" ||
        bound?.y?.kind === "scale",
    ) ||
    Object.values(scales ?? {}).some(
      (scale) =>
        scale?.type !== "ordinal" &&
        scale?.type !== "identity" &&
        (scale?.type || !(scale && "map" in scale)),
    ) ||
    // Numbers' patterns on axes of times or categories, which it refuses:
    // wherever the chart or a panel gives the pattern, and either the type.
    (["x", "y", "yRight"] as const).some((name) => {
      const axes = [config, ...(panels?.list ?? [])].flatMap((given) => given[name] ?? []);
      return (
        axes.some(({ format, tooltipFormat }) => isPattern(format) || isPattern(tooltipFormat)) &&
        (axes.some(({ type }) => type === "time") ||
          marks.some((mark) =>
            ["time", "category"].includes(mark.channelKind?.(name === "x" ? "x" : "y") as string),
          ))
      );
    }) ||
    [
      x,
      y,
      yRight,
      ...(panels?.list.flatMap((p) => [p.x, p.y, p.yRight]) ?? []),
      // Scales of the chart's own, whose settings the guide compiler checks first.
      ...(Object.values(scales ?? {}) as (typeof x)[]),
    ].some(
      (axis) =>
        axis &&
        // Tick and grid settings, titles of parts (which name fields by
        // their labels), padding, the axis' side and room, and rows' order,
        // which the guide compiler reads (`plainAxes` wrote those saying no more as plain ones).
        ([axis.ticks, axis.title, axis.grid].some((v) => typeof v === "object") ||
          ((axis.padding === "auto" ? undefined : axis.padding) ??
            axis.room ??
            (axis as { place?: unknown }).place ??
            axis.order) !== undefined ||
          [axis.ticks, axis.format, axis.tooltipFormat].some(
            (setting) =>
              // Time patterns, durations, units with prefixes, and what it refuses.
              typeof setting === "function" || lazyFormat(setting as object | undefined),
          )),
    ) ||
    (typeof legend === "object" &&
      Object.entries(legend).some(
        ([key, value]) => value !== undefined && key !== "place" && key !== "style",
      ))
  );
}

/** Whether `value` is an object giving `key` alone, of type `type`. */
function only(value: unknown, key: string, type: string): boolean {
  return (
    typeof value === "object" &&
    !!value &&
    Object.keys(value).join() === key &&
    typeof (value as Record<string, unknown>)[key] === type
  );
}

/**
 * `config` with what x, y, and yRight say written as the plainer setting
 * saying the same, so that it needs no guide compiler: `ticks: { count }`
 * as the count, and with `titles`, a title of text and `{ label }` parts as
 * text, `label` naming their fields. Anything else stays as it is.
 */
export function plainAxes(
  config: ChartConfig,
  label: (field: string) => string,
  titles: boolean,
): ChartConfig {
  const read = { ...config };
  for (const name of ["x", "y", "yRight"] as const) {
    const axis: { ticks?: unknown; title?: unknown } | undefined = config[name];
    if (!axis) continue;
    const { ticks, title } = axis;
    const plain: typeof axis = {};
    if (only(ticks, "count", "number")) plain.ticks = (ticks as { count: number }).count;
    if (
      titles &&
      Array.isArray(title) &&
      title.every((part) => typeof part === "string" || only(part, "label", "string"))
    )
      plain.title = title
        .map((part) => (typeof part === "string" ? part : label(part.label)))
        .join("");
    if (Object.keys(plain).length) read[name] = { ...axis, ...plain } as never;
  }
  return read;
}
