// The portable chart specification.
//
// Everything here is plain JSON: no functions, DOM objects, typed arrays, or
// class instances. The TypeScript API builds these objects, the Python
// package emits them, and serialized charts store them. Field references are
// column names of a table; constant colors use `stroke` / `fill`. Large
// columns can travel as binary buffers next to the JSON (see `BinaryColumnSpec`).

import type { Weekday } from "../data/calendar-buckets.ts";
import type { Expression } from "../data/expression.ts";
import type {
  AreaLabelsSpec,
  AtLevel,
  AxisTitleSpec,
  BarLabelsSpec,
  BarStackSpec,
  ChannelsSpec,
  ContinuitySpec,
  EncodingsSpec,
  IdentityScaleSpec,
  LabelContent,
  LabelLayoutSpec,
  LabelPart,
  LabelSpec,
  LabelTextSpec,
  MarkAnchorSpec,
  MarkStyleSpec,
  MeasurePart,
  NameSpec,
  RankSpec,
  RowChannelsSpec,
  RuleLabelSpec,
  SeriesColorSpec,
  SeriesLabelsSpec,
  StackSpec,
  SummaryContent,
  SymbolName,
  TrackPlaceSpec,
  TreeContent,
  TreeLabelPart,
} from "./encoding.ts";
import type { FieldDisplaysSpec } from "./fields.ts";
import type {
  FormatSpec,
  GridLinesSpec,
  GuideSpec,
  LegendOptionsSpec,
  NumberFormatSpec,
  Room,
  ScalePadding,
  ScalesSpec,
  TicksSpec,
} from "./guides.ts";
import type { LayoutSpec } from "./layout.ts";
import type { ChartMessages } from "./messages.ts";
import type {
  AnnotationCoordinate,
  Coordinate,
  ItemAnchor,
  ItemCoordinate,
  Position,
  RowCoordinate,
  Side,
} from "./place.ts";
import type { ItemPart, Look, SelectionLooks, SeriesPair, StateSpec } from "./state.ts";
import type {
  AxisStyles,
  Halo,
  Insets,
  PanelStyles,
  StrokeStyle,
  StyleRoles,
  TextStyle,
  ThemeTokens,
} from "./style.ts";

export type { Expression, Operator } from "../data/expression.ts";
export type * from "./encoding.ts";
export type * from "./fields.ts";
export type * from "./guides.ts";
export type * from "./layout.ts";
export type * from "./messages.ts";
export type * from "./place.ts";
export type * from "./style.ts";

/**
 * The spec format version this herceg reads, and every version before it.
 * Readers refuse specs of later versions, naming the version a spec needs.
 */
export const SPEC_VERSION = 1;

/**
 * What wrote a spec, which readers name in their messages and otherwise
 * ignore: Python's `to_spec()` writes `{ name: "herceg", version: "0.1.0",
 * language: "python" }`.
 */
export interface GeneratorSpec {
  /** The writer's name. */
  name: string;
  /** Its release. */
  version?: string;
  /** The language it ran in, such as "python". */
  language?: string;
}

/** Column name in a table. */
export type Field = string;

/**
 * A spec as marks hold it: readonly all the way down, and frozen at run
 * time, since a mark's caches depend on it. Change a chart by giving it new
 * marks (`chart.update({ marks })`), not by editing a mark's spec.
 */
export type Frozen<T> = T extends Expression
  ? T
  : T extends object
    ? { readonly [K in keyof T]: Frozen<T[K]> }
    : T;

/**
 * A chart's options; its state options (`selection`, `viewport`,
 * `visibility`, `drillRoot`; see `StateSpec`) give its first state, which
 * static exports draw.
 */
export interface ChartSpec extends StateSpec {
  /** The JSON Schema an editor checks the spec with, such as herceg's `spec.schema.json`: any string, which readers ignore. */
  $schema?: string;
  /**
   * Spec format version: 1, the only one so far, and what a spec without
   * one is. A later version is refused, asking for a herceg that reads it.
   */
  version?: 1;
  /** What wrote the spec, which readers name in their messages and otherwise ignore. */
  generator?: GeneratorSpec;
  /**
   * The chart's title, also its accessible name: its text, or its text with
   * where it goes (above the chart, the default, or below) and how it looks.
   */
  title?: string | TitleSpec;
  /** Longer description for assistive technology. */
  description?: string;
  /**
   * Text under the plots saying what the marks left out
   * (`chart.getOmissions()`): rows without a category or a value, rows a
   * later one replaced, flows closing cycles. Wrapped to the chart's
   * width, or counted in short where it has no room; it takes none when
   * nothing was left out. False by default.
   */
  omissionCaption?: boolean;
  /** CSS pixels. In the browser, omitted sizes follow the container. @exclusiveMinimum 0 */
  width?: number;
  /** @exclusiveMinimum 0 */
  height?: number;
  /** Tables referenced by marks, by name. */
  data?: Record<string, DataSpec>;
  /**
   * How fields are named and their values written, by field name or as
   * rules applied in order (see `FieldDisplaysSpec`): axes, legends,
   * series' names, tooltips, labels, gauges, and the text alternative
   * write fields through them (docs/guide/fields.md).
   */
  fields?: FieldDisplaysSpec;
  marks: readonly MarkSpec[];
  /**
   * The x scale and its axis: the short form of the scale named "x" and the
   * axis guide that shows it.
   */
  x?: XAxisSpec;
  /** The left y scale ("y") and its axis. */
  y?: YAxisSpec;
  /**
   * A second y axis on the right ("yRight"), for marks with `axis: "right"`,
   * with its own scale and domain; in charts with facets or panels, in every
   * panel drawing such marks. Grid lines follow it only where no mark uses
   * the left axis.
   */
  yRight?: ChartAxisSpec;
  /**
   * More value axes, each a y scale of its own named `name` with its axis
   * on one side of the plots: for marks whose `axis` names it, measuring in
   * other units than y and yRight. On each side, axes stand outward from
   * the plots in order: y, yRight, then these as listed. In charts with
   * facets or panels, in every panel drawing such marks. To keep 48 px for
   * the plot where possible, these axes give way in reverse order, then
   * yRight and y. Reports name them as marks do.
   */
  yAxes?: readonly NamedYAxisSpec[];
  /**
   * The position scales' settings by name ("x", "y", "yRight"), over the
   * short forms' scale settings (type, domain, nice, zero, scope).
   */
  scales?: ScalesSpec;
  /**
   * Axes, legends, and colorbars: an axis listed for a scale replaces the
   * scale's automatic one (its unset settings taken from the short form),
   * a legend or colorbar lists the scales it shows in place of the
   * automatic legend's.
   */
  guides?: readonly GuideSpec[];
  /** Small multiples: the chart drawn once per value of a category field. */
  facet?: FacetSpec;
  /**
   * Subplots: panels, each drawing the marks that name it in their `panel`,
   * with scales of their own unless a scale's `scope` shares them. Not with
   * `facet`.
   */
  panels?: readonly PanelSpec[];
  /**
   * Where `panels` go: a grid of rows and columns whose cells hold panels or
   * grids, and insets over panels. One column of the panels, in order, by
   * default.
   */
  layout?: LayoutSpec;
  /**
   * The series legend: shown when the chart has several series unless
   * `false`; `true` or an object shows it also for one, with an object
   * saying where it goes (above the plots by default) and how it looks
   * (an object of `exclude` alone leaves out what it names and shows the
   * rest as the default does).
   */
  legend?: boolean | LegendSpec;
  /**
   * Whitespace between the chart's edges and everything it draws, in pixels:
   * the same on every side, or each side's own. Room guides need (labels
   * reaching past a plot's ends) comes on top. Sides left out keep the
   * automatic spacing: a few pixels, more where text tends to reach.
   */
  padding?: Insets;
  /**
   * How the pointer, the keyboard, and cursors other charts share find the
   * data the tooltip, hover and click events, and announcements read
   * (see `InspectionSpec`); `false` has the pointer read nothing, while the
   * keyboard still reads and announces points.
   */
  inspection?: InspectionSpec | false;
  /** The tooltip box: `false` hides it (inspection goes on, for hover listeners). */
  tooltip?: boolean | TooltipSpec;
  interaction?: InteractionSpec;
  /**
   * Binds the chart to a channel of a table's selection store, one binding
   * per table: brushes, lassos, and clicks write the rows they select
   * there, and the chart highlights the rows the channel holds, whoever
   * selected them (another chart, a grid). Stores are not part of the
   * spec: `loadSpec` takes them, or makes them. Needs marks along axes.
   * @minItems 1
   */
  rowSelection?: RowSelectionSpec | readonly RowSelectionSpec[];
  /**
   * A range navigator: a strip under the plot drawing the chart's marks
   * over the whole x domain, with a window showing the x range in view,
   * which dragging and the keyboard move and resize. `true` uses the
   * defaults. Needs a number or time x axis; with facets or panels, one
   * strip goes under all of them and moves the x range they share, so
   * `x.scope` must be "chart".
   */
  navigator?: boolean | NavigatorSpec;
  /**
   * Lines the chart's plots up with those of the other charts naming the
   * same group, on the sides given: left and right by default. Each chart
   * takes, on each side, the largest margin any of them needs there, so
   * plots line up whatever room tick labels, titles, and legends take.
   * Charts line up when their boxes start at the same place and are as
   * wide (as tall, for top and bottom): a column (a row) of a dashboard.
   */
  align?: string | AlignSpec;
  /**
   * Moves the axes (or a map's or network's plane) gradually to a view
   * asked for: `setViewport`, zooming to a brush, and double-click reset;
   * with `values`, marks (and the axes with them) to changed values too,
   * in every panel. Off by default; `true` takes 250 ms. Never for wheel
   * zoom, panning, drilling, streaming, linked charts, views of several
   * panels, or slow frames, nor where the page prefers reduced motion.
   */
  animation?: boolean | AnimationSpec;
  /**
   * Renderer for marks: "auto" (the default) draws them in SVG, and in
   * Canvas while the chart draws many points; "svg" or "canvas" always. @default "auto"
   */
  renderer?: RendererName;
  theme?: ThemeName | ThemeSpec;
  /** BCP 47 locale for labels; defaults to the runtime locale. */
  locale?: string;
  /**
   * The words the chart writes itself (its legend's and toolbars' names,
   * what it reads aloud), for an application in another language:
   * `{ hide: "{name} ausblenden" }`. Those left out stay English, whatever
   * the `locale`; an update replaces them whole.
   */
  messages?: ChartMessages;
  /**
   * The zone of time axes and labels: "local", "UTC", or an IANA zone. Left
   * out, that of the times drawn: instants are on the reader's clock, times
   * without a zone (dates, text without an offset) as written, which UTC
   * keeps, and the starts of calendar buckets on their zone's. Where a
   * chart draws several, all are in UTC, and it says so.
   * @default "local"
   */
  timeZone?: string;
  /**
   * The day weeks start on, for everything on the chart that counts weeks:
   * week ticks, lines' `breakBy: "week"`, time bins of weeks, and calendar
   * heatmaps that set no `weekStart` of their own. @default "mon"
   */
  weekStart?: Weekday;
  /**
   * How maps (`geoshape` and `geopoint` marks) are projected: a projection's
   * name, or one with parameters. Equal Earth by default. @default "equal-earth"
   */
  projection?: ProjectionName | ProjectionSpec;
  /**
   * A street map under the chart's maps: raster tiles from one XYZ tile
   * service, in every panel drawing `geoshape` or `geopoint` marks. Maps
   * with one show one Web Mercator world and request tiles only in view.
   * Static exports (SVG, images, PDF) keep the same plot, omit the tiles
   * and report it (`OmissionReport.omittedLayers`).
   */
  basemap?: BasemapSpec;
  /**
   * The vertical axis of 3D charts (`point3d`, `line3d`, and `surface` marks), whose
   * `x` and `y` are the floor's. Only for 3D charts.
   */
  z?: Omit<PanelAxisSpec, "style" | "room">;
  /** Where a 3D chart is seen from at first; the pointer and keyboard turn it. Only for 3D charts. */
  camera?: CameraSpec;
  /**
   * The relative lengths of a 3D chart's x, y, and z sides: [1, 1, 1], a
   * cube, by default. Only for 3D charts. @exclusiveMinimum 0 @default [1, 1, 1]
   */
  boxAspect?: readonly [number, number, number];
}

/**
 * The view of a 3D chart: the eye's direction from the box's center, and
 * how the box is drawn. Angles are in degrees.
 */
export interface CameraSpec {
  /**
   * About the vertical z axis, counterclockwise from +x seen from above; -60 by default.
   * @default -60
   */
  azimuth?: number;
  /**
   * Above the x-y plane, from -90 (from below) to 90 (from above); 25 by default.
   * @minimum -90 @maximum 90 @default 25
   */
  elevation?: number;
  /**
   * Magnification from 0.5 to 10; 1, the default, fits the box in the chart.
   * @minimum 0.5 @maximum 10 @default 1
   */
  zoom?: number;
  /**
   * Perspective, nearer things larger, rather than orthographic projection (the default).
   * @default false
   */
  perspective?: boolean;
}

/**
 * Panels by the values of category fields, in order of first appearance,
 * sharing their x and y scales: one field's values wrapped into rows of
 * panels, or a grid with a row per value of `row` and a column per value of
 * `column` (either may be left out). Every mark over a table splits its rows
 * by the fields unless it has `facet: "repeat"`; marks without a table repeat.
 */
export type FacetSpec = WrappedFacetSpec | GridFacetSpec;

/**
 * Which panels share one instance of a scale, with one domain (each panel
 * keeps its own pixel range): every panel of the chart (insets aside), each
 * panel alone, the panels of a row or of a column (of a facet grid, or of
 * the layout grid holding them), the panels on the same rows or columns of
 * the layout grid `layout` names (a nested grid's panels by the cell
 * holding it), or the panels `panels` lists. A category scale that panels
 * do not share holds only the categories of the rows they draw, and its
 * type comes from the marks of its own panels, so subplots can put
 * categories on one panel's axis and numbers on another's. Histograms
 * choose their bins from the rows of the panels sharing an x scale.
 */
export type ScaleScope =
  | "chart"
  | "panel"
  | "row"
  | "column"
  | { layout: string; by: "row" | "column" }
  | { panels: readonly string[] };

/** One of a chart's `panels`. */
export interface PanelSpec {
  /** The initial camera of a 3D subplot; omitted settings use the chart camera. */
  camera?: CameraSpec;
  /** Unique among the panels; marks name it in their `panel`. */
  id: string;
  /** Drawn above the panel: its text, or its text and how it looks. */
  title?: string | PanelTitleSpec;
  /** Styles of what the panel draws: its plot's background and border, and its axes' parts. */
  style?: PanelStyles;
  /**
   * The panel's x axis: the chart's `x`, with these settings in place of
   * its own (`format` replaces the chart's whole). Panels sharing an x
   * scale take their first panel's.
   */
  x?: PanelAxisSpec;
  /**
   * The panel's y axis: the chart's `y`, with these settings in place of
   * its own (`format` replaces the chart's whole).
   */
  y?: PanelAxisSpec;
  /** The panel's right y axis, for its marks with `axis: "right"`: the chart's `yRight`, with these settings. */
  yRight?: PanelAxisSpec;
  /**
   * The panel's own settings of the chart's `yAxes`, by name: each the
   * chart's axis of that name, with these settings in its place. Its side
   * and scope are the chart's.
   */
  yAxes?: { readonly [name: string]: PanelAxisSpec };
  /**
   * How the panel answers input: the chart's `interaction`, with these
   * settings in place of its own, one by one; `bindings` replaces the
   * chart's list, and each scale's `limits` replace the chart's for that
   * scale (`{}` clears them). Panels sharing a scale must agree on its
   * limits. What the chart shares with other charts is the chart's
   * (`interaction.sync`, whose channels name a panel to share its scales).
   */
  interaction?: PanelInteractionSpec;
}

/** A panel's own `interaction`: the chart's settings but `sync`, `select`, `toolbar`, and `clickable`. */
export type PanelInteractionSpec = Omit<
  InteractionSpec,
  "sync" | "select" | "toolbar" | "clickable"
>;

export interface WrappedFacetSpec extends FacetLayoutSpec {
  field: Field;
  /** Panels per row; by default about as many columns as rows. @integer @minimum 1 */
  columns?: number;
}

export interface GridFacetSpec extends FacetLayoutSpec {
  row?: Field;
  column?: Field;
}

/** How a facet's panels are spaced: whether they have headers naming them, and the gaps between them. */
export interface FacetLayoutSpec {
  /**
   * `false` draws no headers and keeps no room for them; panels are named by their headers by default.
   * @default true
   */
  header?: boolean;
  /**
   * Pixels between neighboring panels beyond the room their axes' labels
   * and headers take: one for both, or each its own. Spaced to their
   * labels by default. @minimum 0
   */
  gap?:
    | number
    | {
        /** @minimum 0 */
        row?: number;
        /** @minimum 0 */
        column?: number;
      };
}

export type RendererName = "auto" | "svg" | "canvas";

/**
 * A map projection: "equal-earth" (equal-area, for world maps),
 * "natural-earth" (a compromise for world maps), "mercator" (conformal,
 * cut at 85.05 degrees of latitude), "equirectangular" (longitude and
 * latitude as they are), or "conic-equal-area" (Albers' equal-area conic,
 * for countries and continents).
 */
export type ProjectionName =
  | "equal-earth"
  | "natural-earth"
  | "mercator"
  | "equirectangular"
  | "conic-equal-area";

export interface ProjectionSpec {
  type: ProjectionName;
  /**
   * The longitude at the map's center, in degrees east: 0 by default; for
   * "conic-equal-area", the middle of the data (or of `fit`).
   */
  centralMeridian?: number;
  /**
   * The two standard parallels of "conic-equal-area", in degrees: by
   * default a sixth of the data's span of latitudes in from either end. @minimum -90 @maximum 90
   */
  parallels?: readonly [number, number];
  /**
   * What the map fits into its plot: the data's shapes and points ("data",
   * the default), the whole "world", or a box of longitudes and latitudes,
   * `[[west, south], [east, north]]`, whose west may lie east of its east
   * to cross the antimeridian. @default "data"
   */
  fit?: "data" | "world" | readonly [LonLat, LonLat];
}

/**
 * A street map's raster tiles, from one XYZ tile service (the layout of
 * OpenStreetMap's and most tile servers): images of 256 (or 512) pixels a
 * side, at zoom levels where level z cuts the Web Mercator world into 2^z
 * by 2^z tiles, numbered from the west and the north.
 */
export interface BasemapSpec {
  /**
   * The address of a tile: an absolute http(s) URL, or a path on the page's
   * own origin starting with one "/", holding `{z}`, `{x}`, and `{y}` (the
   * level, column, and row), and optionally `{s}` (a subdomain, as the
   * whole leftmost label of the host) and `{r}` (`@2x` on high-density
   * screens, else nothing).
   * @examples ["https://tiles.example/{z}/{x}/{y}.png"]
   */
  tiles: string;
  /**
   * Tiles drawn under dark themes, in place of `tiles`, in the same form.
   * @examples ["https://tiles.example/dark/{z}/{x}/{y}.png"]
   */
  darkTiles?: string;
  /**
   * The credit the tiles' licence asks for, shown below each plot as plain
   * text, with a link to `url` where given.
   */
  attribution: BasemapAttribution;
  /** Pixels a side of a tile image at `{r}`'s ordinary density. @default 256 */
  tileSize?: 256 | 512;
  /**
   * The lowest level the service has tiles of: a view further out draws
   * them smaller. @integer @minimum 0 @maximum 30 @default 0
   */
  minZoom?: number;
  /**
   * The highest level the service has tiles of: a view further in draws
   * them larger. @integer @minimum 0 @maximum 30 @default 22
   */
  maxZoom?: number;
  /**
   * The closest opening fit to data or a box, in whole tile levels between
   * minZoom and maxZoom. A level spans tileSize × 2^level CSS pixels per
   * world. Leaves later zooming and the service's levels unchanged.
   * @integer @minimum 0 @maximum 30
   */
  fitMaxZoom?: number;
  /**
   * The subdomains `{s}` takes, each a single DNS label: needed when the
   * templates have `{s}`, refused otherwise.
   * @minItems 1
   */
  subdomains?: readonly string[];
  /**
   * The referrer policy tiles are requested with (some services, such as
   * OpenStreetMap's, ask for a referrer); the browser's default when unset.
   */
  referrerPolicy?: BasemapReferrerPolicy;
  /**
   * How tiles are requested across origins: "anonymous" (the default, CORS
   * without credentials), "use-credentials", or null (no CORS request,
   * which leaves a Canvas chart's live canvas unreadable to scripts).
   * @default "anonymous"
   */
  crossOrigin?: "anonymous" | "use-credentials" | null;
}

/** The credit a street map's tiles carry: its text, and the address it links to. */
export interface BasemapAttribution {
  /** Plain text, such as "© OpenStreetMap contributors". */
  text: string;
  /**
   * An absolute http(s) URL, or a path on the page's own origin starting with one "/".
   * @examples ["https://tiles.example/licence"]
   */
  url?: string;
}

/** A referrer policy, as HTML's `referrerpolicy` attribute takes it. */
export type BasemapReferrerPolicy =
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url";

/**
 * A longitude and a latitude in degrees: longitudes within a turn and a
 * half of the meridian (shapes may cross the antimeridian), latitudes from
 * pole to pole.
 * @items [{"minimum": -540, "maximum": 540}, {"minimum": -90, "maximum": 90}]
 */
type LonLat = readonly [number, number];
/**
 * A built-in theme. Each paints a background of its own (light, white),
 * except "auto", the default: "light" or "dark" as the page behind the
 * chart is, on a transparent background that shows the page, following
 * its changes. Where there is no page, "auto" is light, and a chart given
 * no theme takes "light".
 */
export type ThemeName = "light" | "dark" | "high-contrast" | "high-contrast-dark" | "auto";

/**
 * A table: its columns, rows derived from another table of the spec, a
 * view of another's rows, or groups or totals of a view's rows.
 */
export type DataSpec = ColumnsSpec | DerivedSpec | ViewSpec | GroupsSpec | TotalsSpec;

export interface ColumnsSpec {
  columns: Record<Field, ColumnSpec>;
  /**
   * The table these rows were made from, by a computation outside the spec
   * (statistics, a model's fit): the fields both tables have stand for the
   * same things, so their values take one color and one legend entry in
   * both, as a derived table's do (see `DerivedSpec`).
   */
  origin?: string;
  /**
   * The table is a matrix (`fromMatrix`): the columns `x` and `y` name hold
   * its coordinates, one value per column of the matrix and one per row,
   * and every other column a value at each pair, in rows of x (the i-th x
   * and j-th y at j × number of x values + i).
   */
  matrix?: { x: Field; y: Field };
  /**
   * A number or time field the rows are kept in ascending order of, ties
   * in the order they arrived (`orderedTable`): rows appended later merge
   * into place. Every row needs a value of it.
   */
  orderBy?: Field;
  /**
   * Keep at most this many rows: appends drop the first. A whole number of at least 1.
   * @integer @minimum 1
   */
  maxRows?: number;
}

/**
 * The rows of the table `source` that `view` shows: those its filter
 * keeps, and with `selection` those the channels of the table's selection
 * store hold too, in the order its sort gives (table order without), read
 * from the table without a copy, and following it as it changes
 * (`rowView`). Every mark that draws series takes a view; annotation and
 * layout marks take tables.
 */
export interface ViewSpec {
  source: string;
  view: {
    filter?: Expression;
    sort?: readonly { field: Field; order?: "ascending" | "descending" }[];
    selection?: ViewSelectionSpec;
  };
}

/**
 * The channels of the store of a view's table that it follows (the store
 * the spec's bindings of that table write, which `loadSpec` makes or is
 * given): the view shows the rows each of their conditions and row sets
 * holds, and filters again as they change. Every channel, those made later
 * too, by default; `channels` lists them, or `excluding` leaves some out (a
 * panel's own); not both.
 */
export interface ViewSelectionSpec {
  channels?: readonly string[];
  excluding?: string | readonly string[];
}

/**
 * The rows of the view or table `source` grouped by the values of `by`,
 * level by level (by the first field, then the first two, ...), one row per
 * group, with each group's aggregates (`groupRows`): the last level's
 * table, or with `level` the table of the level of that grouping field.
 * Groups come in the order their keys first appeared, and a group whose
 * rows all leave and come back takes its place again. Entries of one
 * source, `by`, and `ops` share their groups. Charts built from the spec
 * keep them current as the view changes.
 */
export interface GroupsSpec {
  source: string;
  groups: {
    /** @minItems 1 */
    by: readonly Field[];
    ops?: Record<Field, GroupOpSpec>;
    level?: Field;
  };
}

/**
 * One row of aggregates over every row the view or table `source` shows
 * (`rowTotals`), current as the view changes: a KPI, a rule at the mean.
 */
export interface TotalsSpec {
  source: string;
  totals: { ops: Record<Field, GroupOpSpec> };
}

/**
 * An aggregate groups and totals keep as their rows come and go: a count
 * of rows (of a number or time field's finite values, with `field`), the
 * sum or mean of a number or time field's finite values, or one of the
 * values of a number, time, or category field: its minimum or maximum
 * (categories by their labels, as views sort them), the value of the
 * first or last row in the view's order, or (`only`) the value its rows
 * share, missing where they hold several. Minimums, maximums, and `only`
 * skip missing values. Other aggregates (a median, a distinct count) are a
 * derived table's.
 */
export type GroupOpSpec =
  | { op: "count"; field?: Field }
  | { op: "sum" | "mean" | "min" | "max" | "first" | "last" | "only"; field: Field };

/**
 * Rows computed from the table `source` by `transform`, in order. Charts
 * built from the spec keep it current as the source changes.
 */
export interface DerivedSpec {
  source: string;
  transform: readonly TransformSpec[];
}

/**
 * One step of a derivation:
 * - `filter`: keeps rows where the expression is true.
 * - `calculate`: adds (or replaces) the field `as` with the expression's
 *   value: a category for text, a time for a calendar `bucket` or a time
 *   field as it is, a number otherwise.
 * - `bin`: replaces a number or time field (or adds `as`) with the start of
 *   its bin (`bins`: about how many round bins, 10 by default, a width and
 *   where bins start, or edges), and with `end` adds the bin's end.
 * - `aggregate`: one row per group of `by` values (one row without),
 *   with the group's fields and each operation's result.
 * - `rolling`: adds each operation over the trailing `size` rows (within
 *   each `by` group), in row order.
 * - `sort`: orders rows by a field, stably.
 */
export type TransformSpec =
  | { filter: Expression }
  | { calculate: Expression; as: Field }
  | { bin: Field; bins?: BinSpec; as?: Field; end?: Field }
  | {
      aggregate: readonly AggregateSpec[];
      /** @minItems 1 */
      by?: readonly Field[];
    }
  | {
      rolling: readonly RollingSpec[];
      /** @integer @minimum 1 */
      size: number;
      /** @minItems 1 */
      by?: readonly Field[];
    }
  | { sort: Field; order?: "ascending" | "descending" };

/**
 * Bins along one axis, as histograms and the `bin` transform take them:
 * about how many round bins (a count), a width and where bins start
 * (`{ step, start }`, by default at a multiple of the step; values below an
 * explicit start are in no bin), or the bins' edges (2 to 1,001, finite and
 * increasing, used exactly as given). A bin holds values from its left edge
 * up to its right one; the last holds its right edge too.
 * @integer @minimum 1 @minItems 2 @maxItems 1001
 */
export type BinSpec =
  | number
  | {
      /** @exclusiveMinimum 0 */
      step: number;
      start?: number;
    }
  | readonly number[];

/** An aggregate: its operation, the number field it reads (none for count), and its name. */
export interface AggregateSpec {
  op: AggregateOp;
  field?: Field;
  as: Field;
}

export type AggregateOp =
  | "count"
  | "sum"
  | "mean"
  | "median"
  | "min"
  | "max"
  | "q1"
  | "q3"
  | "stdev"
  | "variance"
  | "distinct"
  | "first"
  | "last";

export interface RollingSpec {
  op: RollingOp;
  field: Field;
  as: Field;
}

export type RollingOp = "count" | "sum" | "mean" | "min" | "max" | "stdev";

/**
 * Column values: a JSON array (numbers with null for missing values, or
 * strings for categories), a time column, or a binary column.
 */
export type ColumnSpec =
  | readonly (number | null)[]
  | readonly (string | null)[]
  | TimeColumnSpec
  | BinaryColumnSpec
  | CategoryColumnSpec
  | GeometryColumnSpec;

/**
 * Epoch milliseconds or ISO 8601 strings; null for missing values. Text
 * without an offset ("2026-01-31", "2026-01-31T09:30") is a time without a
 * zone, shown as written; text with one, and numbers, are instants, shown
 * on the reader's clock. A column holds one of the two.
 */
export interface TimeColumnSpec {
  type: "time";
  values: readonly (number | string | null)[];
  /** The numbers are times without a zone too, their parts read in UTC. */
  naive?: boolean;
}

/** Element types of binary columns, stored little-endian. */
export type BinaryType =
  | "float64"
  | "float32"
  | "int32"
  | "uint32"
  | "int16"
  | "uint16"
  | "int8"
  | "uint8";

/**
 * Numbers or times (epoch milliseconds) read from a binary buffer delivered
 * with the spec: `buffer` indexes the list of buffers that travels next to
 * the JSON. NaN marks missing values in float columns.
 */
export interface BinaryColumnSpec {
  type: "number" | "time";
  dtype: BinaryType;
  /** @integer @minimum 0 */
  buffer: number;
  /** Times without a zone, their parts read in UTC, shown as they are; instants otherwise. Only of times. */
  naive?: boolean;
}

/**
 * Dictionary-encoded categories: int32 codes into `dictionary`, -1 for
 * missing values. `codes` is a buffer index or an inline JSON array.
 */
export interface CategoryColumnSpec {
  type: "category";
  /** @integer @minimum 0 @items {"type": "integer", "minimum": -1} */
  codes: number | readonly number[];
  dictionary: readonly string[];
}

/**
 * Polygons and multipolygons in longitude and latitude (degrees, WGS 84),
 * packed as GeoArrow nests multipolygons. Each array is a buffer index or
 * an inline JSON array: `coordinates` float64 longitude, latitude pairs;
 * `ringOffsets` int32 offsets into coordinate pairs; `polygonOffsets` int32
 * offsets into rings (each polygon's exterior first, then its holes); and
 * `geometryOffsets` int32 offsets into polygons, each array one longer
 * than the things it divides. Row i holds geometry `codes[i]` (int32, -1
 * for none), or geometry i without `codes`. Edges are straight in
 * longitude and latitude, as GeoJSON defines them.
 */
export interface GeometryColumnSpec {
  type: "geometry";
  /** @integer @minimum 0 */
  coordinates: number | readonly number[];
  /** @integer @minimum 0 @items {"type": "integer", "minimum": 0, "maximum": 2147483647} */
  ringOffsets: number | readonly number[];
  /** @integer @minimum 0 @items {"type": "integer", "minimum": 0, "maximum": 2147483647} */
  polygonOffsets: number | readonly number[];
  /** @integer @minimum 0 @items {"type": "integer", "minimum": 0, "maximum": 2147483647} */
  geometryOffsets: number | readonly number[];
  /** @integer @minimum 0 @items {"type": "integer", "minimum": -1, "maximum": 2147483647} */
  codes?: number | readonly number[];
}

/**
 * The categories of an axis of categories, each once, in the order their
 * bands take; null places the band of rows missing a category, which it
 * reserves (see `includeMissingCategory` in field displays).
 * @minItems 1
 * @uniqueItems
 */
export type CategoryOrder = readonly (string | null)[];

/**
 * Two ends along times, the first as ISO 8601 text.
 * @items [{"pattern": "^\\s*(\\d{4}|[+-]\\d{6})(-\\d\\d|\\s*$)", "examples": ["2026-01-02"]}, {}]
 */
export type TextFirst = readonly [string, number];
/**
 * Two ends along times, the last as ISO 8601 text.
 * @items [{}, {"pattern": "^\\s*(\\d{4}|[+-]\\d{6})(-\\d\\d|\\s*$)", "examples": ["2026-01-02"]}]
 */
export type TextLast = readonly [number, string];

/** Scale and axis options for one position channel. */
export interface AxisSpec {
  /** Inferred from the data when omitted: time fields get "time". */
  type?: "linear" | "log" | "time";
  /**
   * Fixed domain: its two ends (on time axes epoch milliseconds, or ISO
   * 8601 text, which without an offset is on the chart's clock), or on an
   * axis of categories, the categories in the order their bands take,
   * each keeping its band whether rows hold it or not; categories the list
   * leaves out follow, in the order they take without it.
   */
  domain?: readonly [number, number] | TextFirst | TextLast | CategoryOrder;
  /**
   * On an axis of categories, "rows": bands in the order the marks' rows
   * give them, each category where its first row is, each mark's after the
   * last's, so a view sorted by value ranks bars. The band order, as a
   * `domain` list is: give one.
   */
  order?: "rows";
  /**
   * Extend the domain to round tick values. Default true for y, and for x
   * when it measures horizontal bars.
   */
  nice?: boolean;
  /** Include zero in the domain. Default true for the value axis of areas and bars. */
  zero?: boolean;
  /**
   * Room between the data and the plot's edges: "auto" by default (see `ScalePadding`).
   * @default "auto"
   */
  padding?: ScalePadding;
  /** Axis title: text, or text and fields' labels (`[{ label: "p99" }]`). */
  title?: AxisTitleSpec;
  /**
   * Grid lines across the plot, and where they are drawn among the marks
   * (`{ zIndex }`). Default true for y, and for x when it measures horizontal bars.
   */
  grid?: boolean | GridLinesSpec;
  /** Which ticks it draws: about how many (a number), one `every` so often, or exactly `values`. */
  ticks?: TicksSpec;
  /**
   * How tick labels, and nothing else, are written: Intl options, or a
   * pattern (`{ number: ",.2f" }`, `{ time: "%H:%M" }`). What a value is
   * (a percent, a currency) belongs to its field's format (`fields`).
   */
  format?: FormatSpec;
  /**
   * How tooltips, the keyboard's announcements, crosshair labels, and SVG
   * titles write one value of the axis, such as `{ weekday: "short",
   * month: "short", day: "numeric" }` or `{ time: "%a %H:%M" }`, over the
   * value field's format: as `format` takes them. Without it, the value
   * field's format, else Herceg's default; `{}` is Intl's defaults.
   */
  tooltipFormat?: FormatSpec;
  /** Draw the axis. Default true. @default true */
  show?: boolean;
  /**
   * Pixels the axis' tick marks and labels take beside the plot, its title
   * apart: a fixed room, or bounds on the room its labels need (see the
   * axis guide's `room`).
   */
  room?: Room;
  /** How the axis' parts look: its line, ticks, tick labels, title, and grid lines. */
  style?: AxisStyles;
}

/**
 * A panel's own axis, or a 3D chart's z axis: an axis whose title is text
 * (titles of parts are the chart's x, y, and yRight's, and axis guides').
 */
export type PanelAxisSpec = Omit<AxisSpec, "title"> & {
  /** Axis title. */
  title?: string;
};

/**
 * The chart's title with where it goes and how it looks. It wraps to the
 * chart's width at spaces and at its "\n" breaks; a word wider than the
 * chart is shortened with an ellipsis.
 */
export interface TitleSpec {
  text: string;
  /**
   * The most lines the title takes: by default 2, or as many as its "\n"
   * breaks make. Text past them is cut, the last line ending with an
   * ellipsis; 1 keeps the title on one line.
   * @integer @minimum 1
   */
  maxLines?: number;
  /** Above the chart (the default) or below it. */
  place?: { side: "top" | "bottom" };
  /** `align` puts it at the start, center, or end of the chart's width. */
  style?: TextStyle;
}

/** A panel's title and how it looks; `align` puts it in the plot's width. */
export interface PanelTitleSpec {
  text: string;
  style?: TextStyle;
}

/** The automatic legend: where it goes, how it lays out its entries, and how it looks. */
export type LegendSpec = LegendOptionsSpec;

/**
 * One of the chart's position scales (x, y, or yRight) and its axis: the
 * scale's settings, the axis', and which panels share the scale.
 */
export interface ChartAxisSpec extends AxisSpec {
  /**
   * Which panels share one instance of the scale: in facets, the whole
   * chart by default for x and y; in subplots, each panel; for yRight, as
   * y. Only charts with facets or panels have several.
   */
  scope?: ScaleScope;
  /**
   * Where panels sharing the scale label it: "outer" (the default) only on
   * the outer edge of panels lined up on the same rows or columns, below
   * the lowest and beside the first (on the right, the last); "all" on
   * every panel. @default "outer"
   */
  repeat?: "outer" | "all";
}

/**
 * The y axis: on the left of the plots, or with `place` on their right
 * (the axis guide `axis({ scale: "y", place })`).
 */
export interface YAxisSpec extends ChartAxisSpec {
  /** The side its axis goes on: left of the plots by default. */
  place?: { side: "left" | "right" };
}

/**
 * A value axis of the chart's `yAxes`: a y scale of its own, named for
 * marks to give as their `axis`, and its axis on the side of the plots
 * `place` says.
 */
export interface NamedYAxisSpec extends Omit<ChartAxisSpec, "domain" | "order"> {
  /**
   * The scale's name, which marks give as their `axis`: any text but "x",
   * "y", "yRight", "y_right", "left", and "right", and not a name of the
   * chart's `scales`.
   */
  name: string;
  /** The side of the plots its axis goes on, outward from the axes there before it. */
  place: { side: "left" | "right" };
  /** Fixed domain: its two ends (on time axes epoch milliseconds or ISO 8601 text, as the short forms take). */
  domain?: readonly [number, number] | TextFirst | TextLast | readonly [string, string];
}

/** The x axis: an axis whose time may leave out spans of time. */
export interface XAxisSpec extends ChartAxisSpec {
  /**
   * The side its axis goes on: below the plots by default (the axis guide
   * `axis({ scale: "x", place })`).
   */
  place?: { side: "top" | "bottom" };
  /**
   * Time the axis leaves out, so that what is left is drawn without gaps:
   * weekends, hours outside trading sessions, holidays. Needs a time axis.
   * Data inside a break is not drawn; lines and areas
   * join the points on either side.
   */
  breaks?: readonly TimeBreakSpec[];
  /**
   * Dashed vertical lines behind data at time breaks' seams. Default false;
   * needs time-axis breaks. Seams are kept in chronological
   * order at least `minSpacing` CSS pixels apart (default 40), excluding plot edges.
   */
  seams?:
    | boolean
    | {
        /** @exclusiveMinimum 0 */
        minSpacing?: number;
      };
}

export type { Weekday };

/**
 * Time a time axis leaves out, in the chart's `timeZone`. Each break is one
 * of: days of the week (`{ weekdays: ["sat", "sun"] }`), a daily span of
 * wall-clock time (`{ hours: ["16:00", "09:30"] }`, wrapping past midnight
 * when it ends earlier than it starts), whole calendar days
 * (`{ dates: ["2025-12-25"] }`), or a span of instants (`{ from, to }`,
 * epoch milliseconds). Starts are included, ends are not. Across a clock
 * change, `hours` leaves out the instants whose wall-clock time is in the
 * span, so a span inside a repeated hour is left out twice.
 */
export type TimeBreakSpec =
  | {
      /** @minItems 1 */
      weekdays: readonly Weekday[];
    }
  | {
      /**
       * @items [{"pattern": "^(([01]?[0-9]|2[0-3]):[0-5][0-9]|24:00)$", "examples": ["16:00"]},
       * {"pattern": "^(([01]?[0-9]|2[0-3]):[0-5][0-9]|24:00)$", "examples": ["09:30"]}]
       */
      hours: readonly [string, string];
    }
  | {
      /**
       * @minItems 1
       * @items {"pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$", "examples": ["2025-12-25"]}
       */
      dates: readonly string[];
    }
  | {
      /**
       * Epoch milliseconds. @integer @minimum -9007199254740991 @maximum 9007199254740991
       * @examples [1767225600000]
       */
      from: number;
      /**
       * Epoch milliseconds. @integer @minimum -9007199254740991 @maximum 9007199254740991
       * @examples [1767312000000]
       */
      to: number;
    };

/**
 * How inspection reads the data at the pointer or the keyboard's cursor.
 * Along an axis ("nearest-x", "nearest-y"), `snap` says which point of each
 * series is read and `within` how far along the axis from the pointer's
 * value it may be: a number in the axis' units, or `{ milliseconds }` on a
 * time axis. "nearest" reads the one point nearest the pointer on screen,
 * within `{ px }`. Without `mode`, the marks choose: "nearest-y" for marks
 * along y (horizontal bars), "nearest" for points, else "nearest-x"; a
 * `within` names its mode, whose units it is in. Panels of cells only
 * (heatmaps) read the cell under the pointer whatever the mode.
 */
export type InspectionSpec =
  | { mode?: "nearest-x" | "nearest-y"; snap?: Snap; within?: never }
  | {
      mode: "nearest-x" | "nearest-y";
      snap?: Snap;
      /** @minimum 0 */
      within?:
        | number
        | {
            /** @minimum 0 */
            milliseconds: number;
          };
    }
  | {
      mode: "nearest";
      snap?: never;
      within?: {
        /** @minimum 0 */
        px: number;
      };
    };

/** How inspection finds data: along x, along y, or the nearest point on screen. */
export type InspectionMode = "nearest-x" | "nearest-y" | "nearest";

/**
 * Which point of each series an inspection along an axis reads:
 * "shared" (the default), the value nearest the pointer that any series
 * has, and every series' point there; "each", each series' own point
 * nearest the pointer (ties to the earlier), the crosshair at the
 * pointer; "previous", each series' last point at or before the pointer
 * (an hourly series' 10:00 for 10:37), the crosshair at the latest read;
 * "next", each series' first point at or after it, the crosshair at the
 * earliest read. A series reads nothing inside a gap its `continuity`
 * leaves, nor past `within`. "previous" and "next" read series sorted
 * along the axis; series drawn in another order read nothing.
 */
export type Snap = "shared" | "each" | "previous" | "next";

/** The tooltip's presentation; what it reads is the chart's `inspection`. */
export interface TooltipSpec {
  /**
   * Label the crosshair on the axes, as financial charts do: the inspected
   * value on the axis the crosshair follows, and the pointer's position on
   * the other axes, across the plot at a dashed line. Off by default. @default false
   */
  axisLabels?: boolean;
  /**
   * "click": a click (or Enter) on what the tooltip shows pins it there;
   * its content then takes the pointer and the keyboard's focus, so links
   * and buttons in it work. Escape, a click outside it, a click off the
   * data, or a second click on what it shows lets it go. Pinned to an
   * item (inspection "nearest", or layout items) it follows the item and
   * closes once the item is gone; pinned to a value along the
   * inspection's axis, every series is read there again as data changes,
   * and it hides while the value is out of view. Off (`false`) by default.
   */
  pin?: "click" | false;
  /**
   * `false` shows no heading row in any of the chart's tooltips (shared
   * readings, items, pinned and keyboard tooltips): the rows follow at
   * once. Otherwise a tooltip is headed by the place it reads (the axis'
   * value, or what an item's values measure), or by a mark's own
   * `tooltip.heading` where it shows one point of that mark. The keyboard
   * still announces the place.
   */
  heading?: false;
}

/**
 * How the chart answers the pointer, the wheel, touch, and keys. `pan`,
 * `zoom`, `brush`, `rotate`, and `drag` are presets: each stands for the
 * bindings it lists (see docs), which `bindings` comes before. Defaults suit
 * pages that scroll: the vertical wheel scrolls the page, and the wheel
 * zooms only with Ctrl or ⌘ held (as trackpads pinch).
 */
export interface InteractionSpec {
  /**
   * Dragging pans these axes (`true` is x; a map's or network's plane, both
   * ways), the horizontal wheel (and Shift with the wheel) pans x, and
   * double-click resets. Category axes do not pan. `zoom` pans as well,
   * unless `pan` is false.
   */
  pan?: boolean | ZoomSpec;
  /**
   * Zooms these axes: the wheel with Ctrl or ⌘ held, a trackpad or touch
   * pinch, and the + and − keys zoom, 0 and double-click reset, and
   * dragging pans unless `pan` is false. `true` is x (category axes do not
   * zoom); maps and networks zoom both ways (`true` or "xy"), 3D charts
   * magnify their camera, and treemaps, sunbursts, and trees drill into nodes on a
   * click (`true`).
   */
  zoom?: boolean | ZoomSpec;
  /**
   * Drag to select: a range along x or y, a rectangle ("xy"), or a freehand
   * region ("lasso"), reported as `select` events while it is drawn and when
   * released; a click clears it. With `zoom` on along the brush's axes, a
   * brush zooms to what it covers instead (Shift-drag pans); lassos only
   * select. Maps and networks take "lasso". With its settings, a brush that
   * can be moved and resized, and cleared otherwise (see `BrushOptions`).
   */
  brush?: BrushSpec | BrushOptions;
  /**
   * What a click or Enter selects (see `ChartSelection`): the item picked
   * ("items"), or its series ("series"); nothing by default (`false`).
   * Shift with a click adds or removes it; a click on the one selected, or
   * off the data, clears. @default false
   */
  select?: "items" | "series" | false;
  /**
   * The items a `click` listener of the application's acts on, which the
   * pointer cursor shows and the keyboard announces ("Press Enter to
   * activate."): `true` for every item picked, or rules, of which an item
   * matches one; nothing by default (`false`). It declares, and changes
   * nothing a click does: the chart's own actions (`select`, `tooltip.pin`,
   * drilling, row selections) still act where it says nothing, and
   * listeners hear every click as before. It shows only while a `click`
   * listener listens. @default false
   */
  clickable?: boolean | readonly ClickableRule[];
  /**
   * Gestures bound to actions, matched in order before the presets'
   * bindings: the first whose gesture matches the input, and whose action
   * applies where it happens, takes it. A gesture may be bound once.
   */
  bindings?: readonly BindingSpec[];
  /** How far the view may go, and when it nears its ends, per scale ("x", "y", "yRight"). */
  limits?: ViewLimitsSpec;
  /**
   * Shares the cursor, the view, and the selection with the charts of the
   * same group: a group's name for all three along x, or each channel's
   * group (and scale) on its own; channels left out are not shared.
   */
  sync?: string | SyncSpec;
  /**
   * Dragging turns 3D charts; true by default. Their `zoom` is `true` or
   * false: the wheel (with Ctrl or ⌘) magnifies them. @default true
   */
  rotate?: boolean;
  /** Dragging a network's node moves it, and it stays where it is dropped. */
  drag?: boolean;
  /**
   * The buttons the controls of trees, maps, networks, and 3D charts show
   * while the pointer or focus is in the chart (drill out, zoom, pan, turn,
   * reset). A row wider than the chart becomes a menu. If its button
   * cannot fit or this is `false`, only keys and gestures stay. @default true
   */
  toolbar?: boolean;
}

/**
 * Items of one mark a click of the application's acts on
 * (`interaction.clickable`): every item `mark` draws, or those of them that
 * meet each condition given. Conditions read what the input picked, never
 * what other items there are.
 */
export interface ClickableRule {
  /** The mark's `id`. */
  mark: string;
  /**
   * One item, by the parts of its key after the mark's, as an item
   * reference names it (`{ mark, item }`): `["Coca-Cola"]`, a bin's
   * `[[0, 10]]`, a Sankey node of rows missing their source `[{ missing: "from" }]`.
   */
  item?: readonly ItemPart[];
  /**
   * Items of one series, as a series reference names it (`{ mark, series }`):
   * a value field, a series field's value (null for rows missing it), or a pair.
   */
  series?: string | null | SeriesPair;
  /**
   * Items whose row it holds for: the item's own row, or the one row an
   * item summing rows stands for (a slice, a tree's node, a Sankey or
   * network node or link of one row). An item of no one row (a bin, a box,
   * a cell of several rows) does not match.
   */
  where?: Expression;
  /**
   * For a network: the table `where` reads, and the items it tests, its
   * nodes table's nodes ("nodes") or its links ("links"); networks need it
   * with `where`, and other marks take none.
   */
  table?: "nodes" | "links";
}

/** A brush with its settings (`interaction.brush`). */
export interface BrushOptions {
  shape: BrushSpec;
  /**
   * Dragging inside the brush moves it, its edges and corners resize it,
   * and the wheel over it resizes it about the pointer (elsewhere the wheel
   * does what it did); not for lassos. These are bindings: `editBrush`.
   */
  edit?: boolean;
  /**
   * What clears it: a click off it (the default), a double click
   * (`clearBrush` bound to it), or neither (`false`); Escape always does. @default "click"
   */
  clear?: "click" | "double-click" | false;
}

/** A key held with a gesture. */
export type Modifier = "shift" | "ctrl" | "alt" | "meta";

/**
 * The wheel (or a trackpad's two-finger scroll) along an axis, either by
 * default: the axis it moves most along, x for Shift with a mouse wheel in
 * browsers that report it so. With `focused`, only while the chart has the
 * keyboard focus.
 */
export interface WheelGesture {
  type: "wheel";
  axis?: "x" | "y";
  /** Keys held, exactly: none by default. @default [] */
  modifiers?: readonly Modifier[];
  focused?: boolean;
}

/** A press that moves: by a mouse button (0, the primary, by default) or a touch or pen. */
export interface DragGesture {
  type: "drag";
  button?: 0 | 1 | 2;
  /** Only presses of this kind; any by default. */
  pointer?: "mouse" | "touch" | "pen";
  modifiers?: readonly Modifier[];
}

/** Two fingers moving apart or together. Trackpad pinches arrive as the wheel with Ctrl held. */
export interface PinchGesture {
  type: "pinch";
}

/**
 * A key, as `KeyboardEvent.key` names it, while the chart has the keyboard
 * focus. Shift is not counted for single characters other than letters,
 * which may need it ("+").
 */
export interface KeyGesture {
  type: "key";
  key: string;
  modifiers?: readonly Modifier[];
}

/** A double click on the plot. */
export interface DoubleClickGesture {
  type: "doubleClick";
  modifiers?: readonly Modifier[];
}

/**
 * Pans these axes (by default x, or a plane both ways): by a drag's or the
 * wheel's movement, or for a key, by `step`, fractions of the view across
 * and up ([0.1, 0] moves a tenth of the x range right).
 */
export interface PanAction {
  type: "pan";
  axes?: ZoomSpec;
  step?: readonly [number, number];
}

/**
 * Zooms these axes (as `pan`): the wheel and pinches about the pointer, a
 * double click there by `factor` (2 by default), and a key about the
 * plot's middle by `factor` (1.25 by default); a factor above 1 zooms in.
 */
export interface ZoomAction {
  type: "zoom";
  axes?: ZoomSpec;
  /** @exclusiveMinimum 0 */
  factor?: number;
}

/**
 * Selects what a drag covers along x or y, a rectangle, or a lasso; with
 * `zoom`, zooms to its ranges on release instead (a lasso still selects).
 * Brushes that select rows for `rowSelection` never zoom.
 */
export interface BrushAction {
  type: "brush";
  shape?: BrushSpec;
  zoom?: boolean;
}

/** Back to the configured view. */
export interface ResetAction {
  type: "reset";
}

/** Nothing: the page scrolls or zooms as it would, and later bindings are not tried. */
export interface PageScrollAction {
  type: "pageScroll";
}

/** The cursor follows a drag, which pans nothing (as a touch scrubs along a line). */
export interface CursorAction {
  type: "cursor";
}

/** A 3D chart's camera turns with a drag. */
export interface OrbitAction {
  type: "orbit";
}

/** A network's node moves with a drag that starts on it. */
export interface MoveItemAction {
  type: "moveItem";
}

/**
 * The brush moves with a drag that starts inside it, and resizes with one
 * that starts on its edges or corners; the wheel over it resizes it about
 * the pointer. Elsewhere, later bindings are tried.
 */
export interface EditBrushAction {
  type: "editBrush";
}

/** The brush clears, where the chart has one; elsewhere, later bindings are tried. */
export interface ClearBrushAction {
  type: "clearBrush";
}

/** A gesture and what it does: only actions the gesture can perform. */
export type BindingSpec =
  | { gesture: WheelGesture; action: PanAction | ZoomAction | PageScrollAction | EditBrushAction }
  | {
      gesture: DragGesture;
      action:
        | PanAction
        | BrushAction
        | PageScrollAction
        | CursorAction
        | OrbitAction
        | MoveItemAction
        | EditBrushAction;
    }
  | { gesture: PinchGesture; action: ZoomAction | PageScrollAction }
  | { gesture: KeyGesture; action: PanAction | ZoomAction | ResetAction | ClearBrushAction }
  | { gesture: DoubleClickGesture; action: ZoomAction | ResetAction | ClearBrushAction };

/** Limits of the views of the position scales, by name. */
export interface ViewLimitsSpec {
  x?: ScaleLimitsSpec;
  y?: ScaleLimitsSpec;
  yRight?: ScaleLimitsSpec;
  /** The value axes of `yAxes`', by name; a subplot's replace the chart's of the names it gives. */
  yAxes?: { readonly [name: string]: ScaleLimitsSpec };
}

/**
 * How far the view of a scale may go, and when it nears its ends. Every
 * view asked for keeps inside `extent` (pans keep their span; a view wider
 * than the extent shows the extent), whoever asks: the pointer, keys,
 * `setViewport`, a brush, or a synced chart. A view fitted to the data (the
 * first, or after a reset) shows the data, or the axis' `domain`.
 */
export interface ScaleLimitsSpec {
  /** The values the view may show, epoch ms on time axes; null for no end on that side. */
  extent?: readonly [number | null, number | null];
  /**
   * Reports an `edge` event when the view comes within `threshold` (a
   * fraction of its span, 0.1 by default) of an end of the extent, or, on an
   * x scale every panel shares, of the data where the extent has none, and
   * again only once it has moved `hysteresis` (0.05) farther away, or the
   * end moved. `true` takes the defaults.
   */
  edge?:
    | boolean
    | {
        /** @minimum 0 */
        threshold?: number;
        /** @minimum 0 */
        hysteresis?: number;
      };
}

/**
 * The channels a chart shares, each with the charts of its group (a name
 * alone, or with the scale that carries it): the cursor's position and the
 * view's range along x by default, and the selection whole (its x and y
 * ranges and lassos). Values travel as data: times as epoch ms, categories
 * by name. A chart along y follows one along x with `scale: "y"`; a
 * selection's range along one axis is shared alone with `scale: "x"` or "y".
 * `panels` shares the cursor among the chart's own panels.
 */
export interface SyncSpec {
  cursor?: string | CursorSyncSpec;
  viewport?: string | SyncChannelSpec;
  selection?: string | SelectionSyncSpec;
  /**
   * The cursor across the chart's own panels (facets, subplots): where the
   * pointer or keyboard is in one, the others show a crosshair and their
   * points at the same x. On by default for panels sharing an x scale;
   * `true` or `{ snap?, tooltip? }` also for panels with x scales of their
   * own (the value read on each one's scale); `false` turns it off.
   */
  panels?: boolean | CursorShowSpec;
}

/**
 * A sync channel: its group's name and the chart's scale it carries, of
 * the panel `panel` names (a subplot's id or a facet panel's key), or by
 * default the one every panel shares.
 */
export interface SyncChannelSpec {
  group: string;
  scale?: "x" | "y";
  panel?: string;
}

/** How a chart shows a cursor that is not its own pointer's: which points, and whether with its tooltip. */
export interface CursorShowSpec {
  /** Which point of each series it reads (see `Snap`); by default, as the chart's `inspection` reads. */
  snap?: Snap;
  /** The chart's tooltip shows at the cursor too; off by default. @default false */
  tooltip?: boolean;
}

/** The cursor's channel, and how the chart shows the cursors it receives (one tooltip at most). */
export interface CursorSyncSpec extends SyncChannelSpec, CursorShowSpec {}

/**
 * The selection's channel: its group's name, what of selections it carries
 * ("xy", all, by default), and the panel whose scales carry it (see
 * `SyncChannelSpec`).
 */
export interface SelectionSyncSpec {
  group: string;
  scale?: "x" | "y" | "xy";
  panel?: string;
}

/** What selects rows in a chart bound to a selection store: range and rectangle brushes, lassos, and clicks. */
export type SelectionGesture = "brush" | "lasso" | "click";

/** A chart's binding to a channel of a table's selection store (see `ChartSpec.rowSelection`). */
export interface RowSelectionSpec {
  /** The table, by name in `data`; may be left out when the marks read one table. */
  data?: string;
  /** The store's channel the chart writes its selections to and highlights. */
  channel: string;
  /**
   * The gestures that write to the channel: all three by default; none for
   * a chart that only highlights. They write only where `interaction.brush`
   * draws a brush or a lasso; a brush that writes rows never zooms.
   * @default ["brush", "lasso", "click"]
   */
  events?: readonly SelectionGesture[];
  /**
   * "highlight" (the default) dims the rows the channel does not hold; "none" leaves them.
   * @default "highlight"
   */
  effect?: "highlight" | "none";
  /**
   * The channel hears a brush's previews while it moves, and its cancel; commits only by default.
   * @default false
   */
  live?: boolean;
  /**
   * A resource limit: bytes the indexes highlighting through lineage may
   * keep, for marks of tables that come from the bound one (derived
   * tables): coverage of each of their rows, what derivations keep of
   * their rows; summaries following the channel keep theirs in what is
   * left. 16 a row of the bound table by default, at least 64 KiB. Past it,
   * when the chart is made or as tables grow, the chart draws without
   * highlighting through lineage and reports it once, and summaries count
   * the selected rows by a pass. Every later release takes the option; a
   * release may change how it counts against it, its default, and what it
   * stops doing past it, and a chart that drew draws.
   * @exclusiveMinimum 0
   */
  budget?: number;
  /**
   * What the channel holds once loaded, in a store `loadSpec` makes (a
   * store given in its options keeps what it holds), which static exports
   * of the spec draw: a condition (rows appended later that meet it are
   * selected too), or rows by position in the table. Left out, nothing is
   * selected; `{ "kind": "rows", "rows": [] }` selects no row, dimming every one.
   */
  selection?: SelectionSpec;
}

/**
 * A selection of a table's rows: a condition on its fields, or rows by
 * position, a uint32 buffer index or a JSON array.
 */
export type SelectionSpec =
  | { kind: "predicate"; expression: Expression }
  | {
      kind: "rows";
      /**
       * A uint32 buffer's index, or the rows' positions in the table.
       * @integer @minimum 0 @items {"type": "integer", "minimum": 0}
       */
      rows: number | readonly number[];
    };

/** A plot's edge an alignment group lines up. */
export type AlignSide = "left" | "right" | "top" | "bottom";

/** An alignment group (see `ChartSpec.align`). */
export interface AlignSpec {
  /** The group's name, which the charts lining up share: not empty. */
  group: string;
  /**
   * The plot edges to line up, each once. @minItems 1 @default ["left", "right"]
   */
  sides?: readonly AlignSide[];
}

/** The range navigator's options. */
export interface NavigatorSpec {
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  /**
   * The strip's height in CSS pixels, from 16 up: 40 by default, at most a
   * third of the height the plots and the strip share, and less where the
   * plots would keep less than 30 pixels (or a row of several panels less
   * than 20). A chart too short for a 16-pixel strip beside them has none. @minimum 16 @default 40
   */
  height?: number;
  /**
   * The `id`s of the marks the strip draws, in the chart's order, whichever
   * panels draw them; by default every line, area, point, vertical bar, and
   * candlestick mark. An empty list draws none: the strip has its axis and
   * window only.
   */
  marks?: readonly string[];
  /**
   * The panel whose x scale the window moves (a subplot's id or a facet
   * panel's key): the strip draws the marks of the panels sharing that
   * scale, under all the panels. By default the x scale every panel shares.
   */
  panel?: string;
}

export interface AnimationSpec {
  /** Milliseconds a change takes; 0 shows it at once. @minimum 0 */
  duration?: number;
  /**
   * Marks move from the values shown to new ones when a table's values
   * change in place or are replaced (`replace`, `set`, `setColumn`,
   * `reset`), and axes whose automatic domains change move with them, as
   * well as the axes moving to views asked for: bars, pie slices, gauges,
   * points (by row, so not across `reset`), lines and areas whose rows
   * keep their positions, error bars, candlesticks, annotations,
   * heatmaps' cells, and custom marks' declared fields. Appended and
   * dropped rows, changed options, and changes that move a plot or the
   * categories show at once. Box plots, boxen plots, violins, rugs,
   * contours, dendrograms, and layout marks other than pies and gauges
   * refuse it.
   */
  values?: boolean;
  /** How changes of view, of values, and drills move over their duration. @default "cubic-out" */
  easing?: Easing;
}

/**
 * How a transition moves over its duration, as d3's curves of these
 * names: "cubic-out" starts fast and settles (`1 - (1 - t)^3`);
 * "linear" moves at an even pace; "cubic-in-out" speeds up, then
 * settles (d3's default for transitions). Not CSS's timing functions,
 * which are other curves.
 */
export type Easing = "cubic-out" | "linear" | "cubic-in-out";

export type ZoomSpec = "x" | "y" | "xy";
export type BrushSpec = "x" | "y" | "xy" | "lasso";

/**
 * Changes to a built-in theme: its tokens, the colors its styles are made
 * of, and role styles (`style.title`, `style.tickLabel`, ...). Colors and
 * fonts may be CSS variables, `var(--name)`: charts in a page read them
 * where the chart is, and follow changes of the page's theme; elsewhere
 * (static export) a variable needs a fallback, `var(--name, #2a78d6)`.
 */
export interface ThemeSpec {
  /**
   * Base theme to extend; "auto" by default, light or dark as the chart's
   * own `background` is where the tokens give one. @default "auto"
   */
  extends?: ThemeName;
  tokens?: ThemeTokens;
  style?: StyleRoles;
}

export type MarkSpec =
  | LineSpec
  | AreaSpec
  | RuleSpec
  | DendrogramSpec
  | RegionSpec
  | TextSpec
  | BarSpec
  | PointSpec
  | HeatmapSpec
  | ContourSpec
  | RugSpec
  | SegmentSpec
  | ErrorBarSpec
  | CandlestickSpec
  | WaterfallSpec
  | HistogramSpec
  | HexbinSpec
  | PieSpec
  | BoxPlotSpec
  | BoxenSpec
  | ViolinSpec
  | TreemapSpec
  | SunburstSpec
  | TreeSpec
  | GaugeSpec
  | FunnelSpec
  | RadarSpec
  | SankeySpec
  | GraphSpec
  | GeoShapeSpec
  | GeoPointSpec
  | Point3DSpec
  | Line3DSpec
  | SurfaceSpec;

/**
 * What a mark's drawing is cut to: its plot, the whole chart, or nothing
 * (`false`), which lets markers at a plot's edge show whole. Turning the
 * plot's clip off does not grow the chart: a chart's outputs still end at
 * its size.
 */
export type Clip = "plot" | "chart" | false;

/** What every mark takes besides its data and identity. */
interface Described {
  /**
   * What the chart's description says of the mark, in place of its own
   * sentences: a sentence, or `false` for nothing, as for a halo or a
   * border drawn by hand. For a rule, a region, or a text at places no
   * field gives, the keyboard's `i` reads the sentence too.
   */
  description?: string | false;
}

interface MarkBase extends Described, SelectionLooks {
  /**
   * What the mark's drawing is cut to. Without it, data is cut to the plot,
   * and labels, rules, and text are drawn whole (those of values outside
   * the plot are left out).
   */
  clip?: Clip;
  /** Name of the table in `ChartSpec.data`; defaults to the only table. */
  data?: string;
  /** Stable identity, used for legend state and updates. */
  id?: string;
  /**
   * The y axis the mark's values are on: "left" (the default), "right",
   * the chart's `yRight` axis, or the name of one of the chart's `yAxes`.
   * Category y values stay on the left. @default "left"
   */
  axis?: "left" | "right" | (string & {});
  /**
   * With the chart's `facet`, "repeat" draws all of the mark's rows in every
   * panel instead of splitting them by the facet field.
   */
  facet?: "repeat";
  /** With the chart's `panels`, the id of the panel the mark draws in, or "*" for every panel. */
  panel?: string;
  /**
   * Where the mark is drawn among the others of its panel: higher above
   * lower, marks of equal `zIndex` in the order they are listed. 0 by
   * default; grid lines are at -1. Any finite number. @default 0
   */
  zIndex?: number;
  /** `false`: the pointer passes through the mark to what is under it (decorations). */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the mark out. */
  inspect?: boolean;
}

/**
 * Where a mark drawing rows places them along an axis: a field, or a
 * coordinate a field gives (see `RowCoordinate`): `{ field, scale }` on a
 * position scale of the chart's `scales`, `{ fraction: { field } }` of the
 * plot, `{ px: { field } }` from its edge, each moved `offset` pixels.
 */
export type RowPosition = Field | RowCoordinate;

/** What a mark that legends show gives them. */
interface Legended {
  /** `false` leaves the mark's series, color ramps, and keys out of the chart's legends. */
  legend?: false;
}

/** What marks drawing series (which legends list) have besides `MarkBase`. */
type SeriesBase = MarkBase & Legended;

/**
 * A field of a row that tooltips show besides the mark's values: its name,
 * or its name with a label (the name by default) and a format, as axes
 * take them (number forms for number fields, time forms for times).
 * Without a format, numbers are written as the chart's other numbers,
 * times by the x axis' format when x is a time axis (else as dates and
 * times), and categories as they are.
 */
export type TooltipField =
  | Field
  | {
      field: Field;
      label?: string;
      format?: FormatSpec;
    };

/** What a mark's tooltips show of the rows they are at. */
export interface MarkTooltipSpec {
  /**
   * Fields of the row the tooltip is at, shown in order under the mark's
   * values: data that is not plotted, such as a request count. The
   * keyboard's announcements and hover events read them too.
   */
  fields?: readonly TooltipField[];
  /**
   * Each point's row as one line of parts, in place of its name and value
   * (`LabelPart`): text, `{ series: true }` (what the tooltip names the
   * point by), `{ value: true }` (its value as the tooltip writes it, or in
   * `format`, a time where it is a time pattern or Intl date options),
   * `{ field }` of its row (as `fields` write it, or in `format`; of an
   * item of several rows, the value they all share, "–" where they
   * differ), or `{ label }`, each in its `style`. The swatch stays and
   * `fields` follow under it; the keyboard's announcements and hover events
   * read the same text.
   */
  content?: LabelContent;
  /**
   * The tooltip's heading where it shows one point of this mark alone
   * (inspection "nearest", an item, or one series read), in place of the
   * place it reads: parts written from that point's row, as `content`'s
   * are, such as a range item's id or its ends. Tooltips of several
   * points keep the place, and the chart's `tooltip.heading: false`
   * leaves every heading out. Hover events carry it (`point.heading`);
   * the keyboard announces the place, and this heading before the point.
   */
  heading?: LabelContent;
}

/**
 * A row closing a reading's points of a mark (`tooltip.total`): their sum,
 * under `label` ("Total" by default), written as the points' values are
 * (the axis' `tooltipFormat` over their value fields' display; as the axis
 * writes values where the mark's value fields' displays differ), or in
 * `format`, a number format.
 */
export type TooltipTotalSpec = true | { label?: string; format?: NumberFormatSpec };

/** The tooltip of a mark whose points carry one number each: lines, filled areas, bars, and points. */
export interface SeriesTooltipSpec extends MarkTooltipSpec {
  /**
   * A row after the mark's points in a reading along an axis (any but
   * "nearest"), summing the values it lists of the mark, one point too:
   * series hidden or reading nothing there are left out, a stack's
   * points carry their own values (a normalized stack's raw ones), and
   * under `snap: "each"` the points may stand at different places. A sum
   * that is not finite shows no row. Category and time values have none.
   * Inspections carry it (`inspection.totals`).
   */
  total?: TooltipTotalSpec;
}

/**
 * A treemap's, sunburst's, or tree's tooltip: its content and heading take
 * `{ path: true }` too, and parts of one `level`.
 */
export interface TreeTooltipSpec extends Omit<MarkTooltipSpec, "content" | "heading"> {
  /** As `MarkTooltipSpec.content`, and `{ path: true }`, the node's levels. */
  content?: TreeContent;
  /** As `MarkTooltipSpec.heading`, and `{ path: true }`, the node's levels. */
  heading?: TreeContent;
}

/** What a Sankey diagram's node sums: what its flows bring in, and what they take out. */
export type SankeyMeasure = "in" | "out";

/**
 * A row or heading of the tooltip of a Sankey diagram's node, its parts in
 * order: text, its name, its value, and measures; it is no row, whose
 * fields parts could read.
 * @minItems 1
 */
export type SankeyNodeContent = readonly (
  | Exclude<LabelPart, { field: Field } | { label: Field }>
  | MeasurePart<SankeyMeasure>
)[];

/** The tooltip of a Sankey diagram's nodes. */
export interface SankeyNodeTooltipSpec {
  /** Each node as one line of parts, in place of its name and value. */
  content?: SankeyNodeContent;
  /** The tooltip's heading over a node: parts. */
  heading?: SankeyNodeContent;
}

/**
 * What a network's node sums: how many links are drawn at it; what they
 * bring in and take out, in directed networks (`value`, or how many links
 * without one); and the `total` of `value` over them, both ways together
 * (or how many links).
 */
export type GraphMeasure = "links" | "in" | "out" | "total";

/** The tooltip of a network's nodes, which reads their row of the nodes table, where they have one. */
export interface GraphNodeTooltipSpec extends Pick<MarkTooltipSpec, "fields"> {
  /** As `MarkTooltipSpec.content`, of the node, and `{ measure }`. */
  content?: SummaryContent<GraphMeasure>;
  /** As `MarkTooltipSpec.heading`, of the node, and `{ measure }`. */
  heading?: SummaryContent<GraphMeasure>;
}

/**
 * The tooltip of a mark whose items summarize rows: bins, boxes, and
 * violins. Its parts read what the item says of itself: `{ field }`
 * the value or range of a field it groups by (a bin's edges, a box's
 * category), and `{ measure }` a number worked out for it, one of `M`.
 */
export type SummaryTooltipSpec<M extends string> = {
  /** As `MarkTooltipSpec.content`, of the item, and `{ measure }`. */
  content?: SummaryContent<M>;
  /** As `MarkTooltipSpec.heading`, of the item, and `{ measure }`. */
  heading?: SummaryContent<M>;
};

/**
 * What a bin or hexagon says of itself: "count", how many rows it holds,
 * whatever its bar or color measures; "value", what its bar or color shows
 * (a count, a weighted sum, a share, a density, a mean).
 */
export type BinMeasure = "count" | "value";

/** A box's statistics by a precomputed box plot's names: its whiskers' ends (a boxen's outermost letter values), quartiles, and how many values. */
export type BoxMeasure = "low" | "q1" | "median" | "q3" | "high" | "count";

/** A violin's statistics: its least and greatest value, quartiles, and how many values. */
export type ViolinMeasure = "min" | "q1" | "median" | "q3" | "max" | "count";

/** Any mark's tooltip, as code reading every mark's takes it. */
export interface AnyTooltipSpec extends Pick<SeriesTooltipSpec, "fields" | "total"> {
  content?: readonly (TreeContent[number] | MeasurePart)[];
  heading?: readonly (TreeContent[number] | MeasurePart)[];
}

/**
 * Marks whose items are rows: what names each row's item (a line's or
 * point's observation, a bar, an annotation's row), so that selections,
 * a pinned tooltip, and transitions follow it across appends, drops,
 * resets, and replaced tables.
 */
interface RowItems {
  /**
   * A category, number, or time field whose value names each row's item.
   * Without it, an item is its row (a bar: its position); rows sharing a
   * value are one item, and a missing value names the row by its identity.
   */
  itemKey?: Field;
}

interface RowTooltip {
  tooltip?: MarkTooltipSpec;
}

/** Marks whose points carry one number each, whose tooltips can total a reading. */
interface SeriesTooltip {
  tooltip?: SeriesTooltipSpec;
}

/**
 * How a line joins its points: straight, in steps, or "monotone", a smooth
 * curve through every point that never passes a point's value between two
 * points.
 */
export type Curve = "linear" | "step" | "step-before" | "step-after" | "monotone";

/** Pixel dash array, or a matplotlib style scaled by the resolved stroke width. @minimum 0 */
export type Dash = readonly number[] | "-" | "--" | ":" | "-.";

/**
 * Which axis a line or area runs along: the axis of its positions, which it
 * is traced and read along ("x" or "y"). By default y when `y` is a
 * category field and `x` holds values, as bars lie along a category y;
 * otherwise x.
 */
export type Orient = "x" | "y";

/**
 * A name of its own for the series of a pair of a value field and a series
 * field's value (`SeriesPair`), of a mark of several value fields split by
 * a series field: legends, tooltips, the keyboard, and descriptions write
 * it in place of the name the mark's `label` or the fields' displays give.
 */
export interface PairName {
  /** The pair's value field, one of the mark's. */
  field: Field;
  /** The pair's series value; null for rows missing it (see `includeMissingCategory`). */
  value: string | null;
  name: string;
}

/**
 * Lines through (x, y), along x, or along y with `orient: "y"` (or a
 * category y). Several value fields (y, or x along y) or a series field
 * give several lines. A category position places points at its bands'
 * centers, in band order.
 */
export interface LineSpec extends SeriesBase, SeriesTooltip, RowItems {
  type: "line";
  /**
   * Positions along x, or with `orient: "y"` the values: one field or several, or a coordinate.
   * @minItems 1
   */
  x: RowPosition | readonly Field[];
  /**
   * Values along x (one field or several, or a coordinate), or with `orient: "y"` the positions.
   * @minItems 1
   */
  y: RowPosition | readonly Field[];
  orient?: Orient;
  /**
   * Category field that splits rows into one line per value. Without it,
   * a category field as `color` splits them; `false` splits by neither.
   */
  series?: Field | false;
  /**
   * On a category position axis: `true`, with `series` or several value
   * fields, the series side by side in each band, on the bars splitting
   * rows alike (see `Dodge`); `{ group }`, in the slot of that group.
   */
  dodge?: Dodge;
  /** Constant color; otherwise colors come from the palette per series. */
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  /** Pixel dash array, or a matplotlib style scaled by strokeWidth. */
  dash?: Dash;
  /** From 0 to 1: the whole mark's, markers included. @minimum 0 @maximum 1 */
  opacity?: number;
  /** From 0 to 1: the line's stroke's. @minimum 0 @maximum 1 */
  strokeOpacity?: number;
  /** How the line joins its points (see `Curve`); "linear" by default. @default "linear" */
  curve?: Curve;
  /** Legend and tooltip name for a single-field line without `series`. */
  label?: NameSpec;
  /** Names of their own for pairs of several value fields and a series field's values. */
  pairNames?: readonly PairName[];
  /**
   * The lines' color: a category field (a line per value, unless `series`
   * says otherwise), or a color. The short form of `encode.color`;
   * `stroke` paints every line alike in its place.
   */
  color?: string;
  /**
   * Channels: color, stroke, dash, strokeWidth, and opacity. One reading
   * rows (a field other than the series', a condition) changes the line's
   * look along its series (style runs).
   */
  encode?: Pick<EncodingsSpec, "stroke" | "dash" | "strokeWidth" | "opacity"> & SeriesColorSpec;
  /** Looks by series (`by`) and the markers' look. */
  style?: Pick<MarkStyleSpec, "by" | "marker">;
  /** A marker at each observation drawn: a circle (`true`) or the shape named. */
  markers?: boolean | SymbolName;
  /** Which observations the lines connect. */
  continuity?: ContinuitySpec;
  /** Rows the lines leave out, as gaps: they draw only where it holds. */
  where?: Expression;
  /** A label following each line: at its first or last observation drawn, or its first or last in view. */
  labels?: SeriesLabelsSpec;
}

interface AreaStyle extends SeriesBase, RowItems {
  type: "area";
  orient?: Orient;
  /**
   * On a category position axis, with no stack: `true`, with `series` or
   * several value fields, the series side by side in each band (see
   * `Dodge`); `{ group }`, in the slot of that group.
   */
  dodge?: Dodge;
  fill?: string;
  /** @minimum 0 @maximum 1 */
  fillOpacity?: number;
  /** Outline the top edge. Default true for unstacked single areas, and with `stroke`. */
  line?: boolean;
  /** Outline color; each area's own color by default. */
  stroke?: string;
  /** Outline width in pixels; the theme's line width by default. @minimum 0 */
  strokeWidth?: number;
  /** From 0 to 1: the outline's. @minimum 0 @maximum 1 */
  strokeOpacity?: number;
  /** From 0 to 1: the whole mark's. @minimum 0 @maximum 1 */
  opacity?: number;
  /**
   * The areas' fill: a category field (an area per value, unless `series`
   * says otherwise), or a color.
   */
  color?: string;
  /**
   * Channels: color, fill, stroke, and opacity. One reading rows (a field
   * other than the series', a condition) changes the area's look along its
   * series (style runs), outside stacks.
   */
  encode?: Pick<EncodingsSpec, "fill" | "stroke" | "opacity"> & SeriesColorSpec;
  /** Looks by series (`by`) and the markers' look. */
  style?: Pick<MarkStyleSpec, "by" | "marker">;
  /**
   * A marker at each observation on the areas' value edges (a stack's
   * layer at its top), a lone one included: a circle (`true`) or the shape named.
   */
  markers?: boolean | SymbolName;
  /** Which observations the areas connect; a series field's stack breaks where a layer's runs do. */
  continuity?: ContinuitySpec;
  /**
   * Rows the areas leave out, as gaps: they fill only where it holds. A
   * series field's stack breaks where it leaves a layer's rows out, and a
   * series it leaves out wholly is no layer.
   */
  where?: Expression;
  /**
   * How the area's edges join their points (see `Curve`); "linear" by default.
   * @default "linear"
   */
  curve?: Curve;
  label?: NameSpec;
  /** Names of their own for pairs of several value fields and a series field's values. */
  pairNames?: readonly PairName[];
  /** A label following each area's value edge (a band's `edge`). */
  labels?: AreaLabelsSpec;
}

/**
 * What a layer of a stack of series split by a field counts as at an x
 * other shown layers have rows at but it has not: "zero" (the default),
 * or "interpolate", the value on the straight line between its rows on
 * either side (zero beyond its first and last rows).
 */
export type StackGaps = "zero" | "interpolate";

/** Where a stack of a series field stands: where any shown series has a row, or every one does. */
export type StackSupport = "union" | "intersection";

/** Nonnegative shares, or ordinary positive/negative stacks. */
export type BarStack = boolean | "fill";

/**
 * Where a mark stands in the bands of a category axis beside the other
 * marks there: `true`, its series side by side in a slot of its own (or,
 * for points, lines, areas, error bars, and segments, of the one mark whose series
 * they describe); `false`, over the whole band, taking no slot; `{ group }`,
 * in one slot with the marks naming the same group, its series by their
 * values beside theirs. Bars on a number or time axis share its positions
 * the same way where they ask, with `true` or a group: the slots split the
 * width one mark's bars would have, at every position any of them has.
 */
export type Dodge = boolean | { group: string };
/** Area thickness as shares, or raw values with a stream baseline. */
export type AreaStack = BarStack | "center" | "wiggle";
/** Geometric layer order; legend identities and colors stay in input order. */
export type StackOrder = "input" | "inside-out";

/**
 * Filled areas, along x or (with `orient: "y"`, or a category y) along y.
 * Each series' values are filled to zero, or stacked with `stack`: several
 * value fields row by row, or the series of a `series` field on the
 * positions any of them has, positive values up from zero and negative
 * ones down. With `y1` and `y2`
 * (along y, `x1` and `x2`), the band between two fields is filled.
 */
export type AreaSpec = AreaStyle &
  (
    | {
        /** Positions along x, or with `orient: "y"` the values (one field or several, or a coordinate). @minItems 1 */
        x: RowPosition | readonly Field[];
        /** Values filled to zero (one field or several, or a coordinate), or with `orient: "y"` the positions. @minItems 1 */
        y: RowPosition | readonly Field[];
        /**
         * Category field that splits rows into one area per value. Without
         * it, a category field as `color` splits them; `false` splits by neither.
         */
        series?: Field | false;
        /** Pile the areas up: `true`, a mode, or its parts (`offset`, `order`, `gaps`). */
        stack?: AreaStack | StackSpec;
        tooltip?: SeriesTooltipSpec;
        y1?: never;
        y2?: never;
        x1?: never;
        x2?: never;
      }
    | {
        x: RowPosition;
        /** Lower edge of a band along x. */
        y1: RowPosition;
        /** Upper edge of a band along x. */
        y2: RowPosition;
        y?: never;
        x1?: never;
        x2?: never;
        /** Category field that splits rows into one band per value (or a `color` field, as above). */
        series?: Field | false;
        stack?: never;
        /** A band's points are ranges, which have no total. */
        tooltip?: MarkTooltipSpec;
      }
    | {
        y: RowPosition;
        /** Left edge of a band along y. */
        x1: RowPosition;
        /** Right edge of a band along y. */
        x2: RowPosition;
        x?: never;
        y1?: never;
        y2?: never;
        series?: Field | false;
        stack?: never;
        tooltip?: MarkTooltipSpec;
      }
  );

/**
 * Where an annotation is along an axis: a number (times in epoch
 * milliseconds), or a number or time field of the mark's table. An
 * annotation with a field draws one item per row; with numbers only, one item.
 */
export type AnnotationValue = number | Field;

/**
 * A place along an axis as annotations take it: a value (a number, or a
 * field's name), or any coordinate: `{ data }` (a category's value too),
 * `{ field }`, `{ fraction }` of the plot, or `{ px }`, each with an offset
 * in pixels; or an edge of a layout item's box (`{ item, at }`).
 */
export type AnnotationPosition = AnnotationValue | Coordinate | ItemCoordinate;

/**
 * A place at each step of the thresholds the chart's field displays give a
 * number field (`fields`): a rule at each step's value, or a band from each
 * step to the next. Places of no rows: one item per step.
 */
export interface ThresholdPlace {
  /** The field whose display's thresholds give the places. */
  thresholds: Field;
  /** The table whose field it is, by name, where the tables the chart's marks read give it different thresholds. */
  table?: string;
}

/** Where rules stand: at `x` (vertical) or at `y` (horizontal). */
export type RulePosition<P> = { x: P; y?: never } | { y: P; x?: never };

/** Where a rule stands: a place, or each step of a field's thresholds. */
export type RulePlace = AnnotationPosition | ThresholdPlace;

/** Horizontal (y) or vertical (x) reference lines, at places or at a field's thresholds. */
export type RuleSpec = RuleStyle & RulePosition<RulePlace>;

/** What annotations have besides their places: no selection looks, which they do not draw. */
interface AnnotationBase extends Omit<MarkBase, keyof SelectionLooks> {
  /**
   * Whether the annotation's values count toward the axes' domains, so the
   * view widens to keep them in it; false by default, so annotations show
   * where the data is. Fractions and pixels never count. @default false
   */
  contributeDomain?: boolean;
  /**
   * `true` lists the annotation in the chart's legends by its label: one
   * entry for constant text, one per value of its label's field, which
   * hide and show what they name. Annotations are left out by default. @default false
   */
  legend?: boolean;
}

interface RuleStyle extends AnnotationBase, RowItems {
  type: "rule";
  /**
   * Dragging the rule moves it along its axis: `itemMove` events report
   * its value as it moves (`preview`), where it is dropped (`commit`), and
   * Escape or a lost pointer (`cancel`). The value is the application's to
   * set, in the rule's options; until it does, the rule goes back. Rules
   * at a number or a date only, not rules of a table's rows.
   */
  drag?: boolean;
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  dash?: Dash;
  /** From 0 to 1. @minimum 0 @maximum 1 */
  strokeOpacity?: number;
  /** Where along the other axis the rule runs, from one place to the other; the plot's whole extent by default. */
  span?: readonly [AnnotationCoordinate, AnnotationCoordinate];
  /** Text drawn by every rule: constant, or each row's `field`, placed and styled as it says. */
  label?: string | RuleLabelSpec;
}
/** A SciPy-layout linkage tree, whose leaves stand on category bands. */
export interface DendrogramSpec extends Omit<MarkBase, "axis" | keyof SelectionLooks> {
  type: "dendrogram";
  first: Field;
  second: Field;
  height: Field;
  /** Category labels indexed by leaf id; exactly one more than the merge rows. @minItems 1 */
  leaves: readonly string[];
  /**
   * Plot edge at height zero; default bottom. Heights are values on the
   * other axis, whose automatic domain descends for top and right. @default "bottom"
   */
  side?: "bottom" | "top" | "left" | "right";
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  label?: string;
}

/** The ranges a region spans: along x, along y, or both. */
export type RegionRange<P> =
  | { x1: P; x2: P; y1?: never; y2?: never; x?: never; y?: never }
  | { y1: P; y2: P; x1?: never; x2?: never; x?: never; y?: never }
  | { x1: P; x2: P; y1: P; y2: P; x?: never; y?: never };

/**
 * Bands at a field's thresholds along x or y (`ThresholdPlace`): one from
 * each step to the next, the last to the plot's end, and one from the
 * plot's start to the first step where the thresholds give a base color;
 * within a range along the other axis, where one is given.
 */
export type RegionSteps<P, T = ThresholdPlace> =
  | ({ y: T; x?: never; y1?: never; y2?: never } & ({ x1: P; x2: P } | { x1?: never; x2?: never }))
  | ({ x: T; y?: never; x1?: never; x2?: never } & ({ y1: P; y2: P } | { y1?: never; y2?: never }));

/**
 * Shaded regions: from `x1` to `x2` across the plot's height, from `y1` to
 * `y2` across its width, or rectangles with both; or bands at a field's
 * thresholds. Drawn in mark order, so list them before the marks they
 * highlight to draw them underneath.
 */
export type RegionSpec = RegionStyle &
  (RegionRange<AnnotationPosition> | RegionSteps<AnnotationPosition>);

interface RegionStyle extends AnnotationBase, RowItems {
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "region";
  /** Defaults to the theme's muted color. */
  fill?: string;
  /** Default 0.15. @minimum 0 @maximum 1 @default 0.15 */
  fillOpacity?: number;
  /** An outline: its color, and width in pixels (1 by default with a stroke). */
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  /** Which of the outline's sides are drawn: top, right, bottom, left (all by default). @uniqueItems */
  strokeSides?: readonly Side[];
  /**
   * Each row's paint, for regions of a table: `color` (the fill) or `fill`,
   * `stroke`, and `opacity`, which scales the fill's `fillOpacity` and the
   * outline's. Regions are drawn in row order whatever their looks.
   */
  encode?: {
    color?: RowChannelsSpec<string>;
    fill?: RowChannelsSpec<string>;
    stroke?: RowChannelsSpec<string>;
    /** Opacities from 0 to 1. @minimum 0 @maximum 1 */
    opacity?: RowChannelsSpec<number>;
  };
  /** Text drawn in every region (in its top left corner by default), constant or each row's `field`; it draws no leader. */
  label?: string | (LabelSpec & { leader?: never });
}

/**
 * Text's label: its text (`LabelTextSpec`), kept apart from others as its
 * layout says (`LabelLayoutSpec`). Text at a place is drawn there, where
 * "move" may move it around its point, and keeps apart from the labels of
 * its `overlapGroup` (by default, the panel's labels naming none); text
 * following a series (`from`) is placed as
 * series' labels are (`place`: outside the plot, keeping room or not, in
 * a `room` of its own where given, and its offset), and takes no group.
 */
export type TextLabelSpec = LabelTextSpec &
  LabelLayoutSpec & {
    place?: TrackPlaceSpec;
  };

/**
 * Text at a place (`at`, or `x` and `y`): constant `label` text, or each
 * row's `label.field`. Labels are drawn above the data, left out when
 * their place is outside the plot, and kept inside the chart unless
 * `clip` says otherwise.
 */
export interface TextSpec extends AnnotationBase, RowItems {
  /**
   * What the text is cut to: "plot", "chart", or false for nothing, labels
   * drawn exactly where told. Without it, labels are drawn whole and stay
   * inside the chart: one reaching past its edge goes to the other side of
   * its point along that axis, else moves in as little as stays inside (a
   * label larger than the chart starts at its left or top); a label of a
   * point outside the chart is drawn where told.
   */
  clip?: Clip;
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "text";
  /** Short forms of `at`'s coordinates. */
  x?: AnnotationPosition;
  y?: AnnotationPosition;
  /** Where the text is: a coordinate on each axis, of any kinds (a fraction of the plot's width at a data value). */
  at?: Position;
  /**
   * Where the text is on another mark's geometry, following it: the series
   * of mark `from.mark` at `from.at`, such as its last observation in view,
   * one label per series; or with `from.item`, the item of a layout mark
   * each row names, at an anchor of its box. Not with `x`, `y`, or `at`.
   */
  from?: MarkAnchorSpec | ItemAnchor;
  label: string | TextLabelSpec;
}

/**
 * Bars. Vertical by default: a category `x` gives one band per category, a
 * number or time `x` centers bars on its values, and `y` holds bar lengths.
 * A category `y` (its name, or as a coordinate `{ field }`) makes them
 * horizontal, with lengths in `x`, as `orient: "y"` does on any `y`; any
 * other position, a frame's share or pixels included, centers vertical
 * bars on `x`. Several length fields are drawn side by side or stacked.
 */
export interface BarSpec extends SeriesBase, SeriesTooltip, RowItems {
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "bar";
  /**
   * Positions (or lengths, for horizontal bars): fields, or as positions a coordinate.
   * @minItems 1
   */
  x: RowPosition | readonly Field[];
  /** @minItems 1 */
  y: RowPosition | readonly Field[];
  /**
   * The axis bars stand on: "x" (positions on x, lengths along y) or "y"
   * (positions on y, lengths along x), whatever their fields are; without
   * it, "y" for a category `y`, else "x".
   */
  orient?: Orient;
  /**
   * Category field that splits rows into one bar series per value. Without
   * it, a category field as `color` splits them; `false` splits by
   * neither, and a `color` field then colors each bar.
   */
  series?: Field | false;
  /**
   * Pile series up at each position: `true` (signed), "fill" (shares of
   * each position's total), or their parts, with what each stack holds
   * (`{ offset, groupBy }`).
   */
  stack?: BarStack | BarStackSpec;
  /**
   * On a category axis, where the bars stand in each band beside other
   * marks' (see `Dodge`): series side by side in a slot of their own by
   * default, a stack whole in one; `false` overlaps them over the whole
   * band; `{ group }` shares a slot. On number and time axes, `true` and
   * `{ group }` share the positions with the bar marks asking alike, at
   * their automatic width and placed by the axis or a scale, unmoved;
   * `false` overlaps series that stand side by side otherwise.
   */
  dodge?: Dodge;
  fill?: string;
  /** @minimum 0 @maximum 1 */
  fillOpacity?: number;
  /** Edges: an outline of every bar. */
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  /** @minimum 0 @maximum 1 */
  strokeOpacity?: number;
  dash?: Dash;
  /**
   * Which sides of each bar the outline draws, as they stand on screen
   * (top, right, bottom, left; all by default), so `["top"]` caps bars
   * whichever way their values go. @uniqueItems
   */
  strokeSides?: readonly Side[];
  /**
   * Edges in each bar's own color unless `stroke` gives one (1 pixel wide
   * by default); with `fillOpacity: 0`, bars drawn as outlines only.
   */
  outline?: boolean;
  /**
   * Each bar's thickness across its value direction, in pixels, whatever
   * its band's width; grouped bars stand centered in their slots.
   */
  width?: {
    /** @minimum 0 */
    px: number;
  };
  /** From 0 to 1: the bars', fill and edges. @minimum 0 @maximum 1 */
  opacity?: number;
  /**
   * The bars' fill: a category field (a bar series per value, unless
   * `series` says otherwise), or a color (see `encode.color`).
   */
  color?: string;
  /** Channels per bar: color, fill, stroke, strokeWidth, and opacity. */
  encode?: Pick<EncodingsSpec, "fill" | "stroke" | "strokeWidth" | "opacity"> & SeriesColorSpec;
  /** Looks by value: by series, or with `field`, by each bar's value. */
  style?: Pick<MarkStyleSpec, "by">;
  label?: NameSpec;
  /** Names of their own for pairs of several value fields and a series field's values. */
  pairNames?: readonly PairName[];
  /**
   * Write each bar's value at its end (or, stacked, inside each segment):
   * `true`, or how. Labels that do not fit are left out.
   */
  labels?: boolean | BarLabelsSpec;
}

/** Individual observations as short ticks standing at a plot edge. */
export type RugSpec = RugStyle &
  (
    | { x: Field; y?: never; side?: "bottom" | "top" }
    | { y: Field; x?: never; side?: "left" | "right"; axis?: "left" }
  );

interface RugStyle extends SeriesBase, RowTooltip, RowItems {
  type: "rug";
  series?: Field;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * mark's lines, as `fill` sets it.
   */
  color?: string;
  /** Tick length in CSS pixels, finite and positive; default 8. @exclusiveMinimum 0 @default 8 */
  length?: number;
  stroke?: string;
  /** Tick width in CSS pixels; default 1. @minimum 0 @default 1 */
  strokeWidth?: number;
  label?: NameSpec;
}

/**
 * Segments: each row from its `from` place to its `to` place. `x` and `y`
 * are each a field, the same at both ends (a category places rows in its
 * bands), or a pair `[from, to]` of number or time fields; at least one is
 * a pair. Both ends count toward the axes' domains. Rows are items, picked
 * by their shapes and read as ranges ("12 – 40", "(1, 2) – (3, 4)"); a
 * series per value of `series` (or of a category `color`), else one.
 */
export interface SegmentSpec extends Omit<MarkBase, keyof SelectionLooks>, Legended, RowItems {
  type: "segment";
  x: Field | readonly [from: Field, to: Field];
  y: Field | readonly [from: Field, to: Field];
  series?: Field;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * segment.
   */
  color?: string;
  label?: NameSpec;
  /**
   * Pixels across, or a channel giving each row's: one for the whole
   * segment, or `{ from, to }`, tapering linearly between the body's ends
   * (an arrowhead's base where an end has one). By default, a line's width.
   * A row a channel gives no width is not drawn.
   */
  width?: SegmentWidthSpec | { from: SegmentWidthSpec; to: SegmentWidthSpec };
  /**
   * The least length drawn, in pixels: a shorter segment is drawn this long
   * around its middle, one of no length along its pair's axis (x where both
   * are pairs), without an arrowhead. @minimum 0 @default 0
   */
  minLength?: number;
  /**
   * On a category axis: `true`, rows of a band that overlap along the other
   * axis stand side by side, each in the first line free where it starts;
   * every band divides into as many lines as the busiest needs, whatever is
   * in view. A width's share of the band is then of its line.
   */
  pack?: boolean;
  /**
   * On a category axis: `true`, with `series`, the series side by side in
   * each band, on the bars (or box plots) splitting rows by that field;
   * `{ group }`, in the slot of the marks naming that group (see `Dodge`).
   * A width's share of the band is then of its series' part, and `pack`
   * packs each series within its own.
   */
  dodge?: Dodge;
  /** What each end draws, or a channel giving each row's cap (none where it gives none): nothing by default. */
  caps?: { from?: SegmentCapSpec; to?: SegmentCapSpec };
  /** Each row's own color (over its series') and opacity (by default 1), read as custom marks read them. */
  encode?: {
    color?: ChannelsSpec<string>;
    /** Opacities from 0 to 1. @minimum 0 @maximum 1 */
    opacity?: RowChannelsSpec<number>;
  };
  tooltip?: MarkTooltipSpec;
}

/** A segment's width in pixels, as a share of its band, or a channel giving each row's pixels. @minimum 0 */
export type SegmentWidthSpec = number | BandShare | RowChannelsSpec<number>;

/**
 * A width as a share of the category band a mark stands in, the axis'
 * padding between bands left out, up to `max` pixels.
 */
export interface BandShare {
  /** @minimum 0 @maximum 1 */
  band: number;
  /** @minimum 0 */
  max?: number;
}

/**
 * A channel giving each row its cap: a category field through a scale
 * whose outputs are "dot" and "arrow" (or as they are, with
 * `{ type: "identity" }`), a constant, or a condition. A row it gives no
 * cap has none.
 */
export type SegmentCapChannelSpec =
  | { field: Field; scale: string | IdentityScaleSpec }
  | { value: SegmentCap }
  | { condition: { when: Expression | RankSpec; then: SegmentCap; otherwise?: SegmentCap } };

/** Cap channels tried in order (see `ChannelsSpec`). @minItems 1 */
export type SegmentCapChannelList = readonly SegmentCapChannelSpec[];

/** What a segment draws at one end: a cap, or a channel giving each row's. */
export type SegmentCapSpec = SegmentCap | SegmentCapChannelSpec | SegmentCapChannelList;

/**
 * What a segment draws at one end: a dot about it (`radius` 3 px by
 * default), or an arrowhead whose tip is at it (`length` 10 px along the
 * segment and `width` 8 px across its base by default, or a share of its band). A segment shorter
 * than its arrowhead draws the head alone, its base at the other end; two
 * heads longer than the segment together each take half of it; a segment
 * of no length draws its dots and no arrowhead.
 */
export type SegmentCap =
  | "dot"
  | "arrow"
  | {
      dot: {
        /** @minimum 0 @default 3 */
        radius?: number;
      };
    }
  | {
      arrow: {
        /** @minimum 0 @default 10 */
        length?: number;
        /** @minimum 0 @default 8 */
        width?: number | BandShare;
      };
    };

/**
 * Error bars: vertical intervals at each `x`, from `y1` to `y2` or from
 * `y - yError` to `y + yError`; or horizontal intervals at each `y`, from
 * `x1` to `x2` or `x ± xError`. Positions may be category, number, or time
 * fields; ends, centers, and errors are number or time fields. Positions
 * and ends may be coordinates; a center and its error are fields, in the
 * same units.
 */
export type ErrorBarSpec = ErrorBarStyle &
  (
    | {
        x: RowPosition;
        y1: RowPosition;
        y2: RowPosition;
        y?: never;
        yError?: never;
        x1?: never;
        x2?: never;
        xError?: never;
      }
    | {
        x: RowPosition;
        y: Field;
        yError: Field;
        y1?: never;
        y2?: never;
        x1?: never;
        x2?: never;
        xError?: never;
      }
    | {
        y: RowPosition;
        x1: RowPosition;
        x2: RowPosition;
        x?: never;
        xError?: never;
        y1?: never;
        y2?: never;
        yError?: never;
      }
    | {
        y: RowPosition;
        x: Field;
        xError: Field;
        x1?: never;
        x2?: never;
        y1?: never;
        y2?: never;
        yError?: never;
      }
  );

interface ErrorBarStyle extends SeriesBase, RowTooltip, RowItems {
  type: "errorbar";
  series?: Field;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * mark's lines, as `stroke` sets it.
   */
  color?: string;
  /**
   * On a category axis: `true`, with `series`, the series side by side in
   * each band, on the bars (or box plots) splitting rows by that field;
   * `{ group }`, in the slot of the marks naming that group (see `Dodge`).
   */
  dodge?: Dodge;
  stroke?: string;
  /** @minimum 0 */
  strokeWidth?: number;
  /** Width of the caps at each end in pixels; 0 for none. Default 8. @minimum 0 @default 8 */
  cap?: number;
  label?: NameSpec;
}

/**
 * Candles at each `x` from open to close, with wicks from low to high.
 * Candles that close at or above their open are drawn hollow in the rise
 * color, others filled in the fall color, so direction never rests on color alone.
 */
export interface CandlestickSpec extends SeriesBase, RowTooltip, RowItems {
  type: "candlestick";
  x: Field;
  open: Field;
  high: Field;
  low: Field;
  close: Field;
  /**
   * "candlestick" (the default): bodies from open to close. "ohlc": bars,
   * a line from low to high with the open ticked to its left and the close
   * to its right. @default "candlestick"
   */
  variant?: "candlestick" | "ohlc";
  /** Color of candles closing at or above their open; the theme's `rise` by default. */
  rise?: string;
  /** Color of candles closing below their open; the theme's `fall` by default. */
  fall?: string;
  label?: string;
}

/**
 * A waterfall: a running total carried across positions, each row a step
 * from the total before it. A step's `measure` says what it does:
 * "relative" (the default) adds its amount, "absolute" resets the total to
 * its amount, and "total" draws the total so far from zero, its amount
 * ignored. Bodies rising or unchanged are drawn in `rise`, falling ones in
 * `fall`, totals and resets in `totalColor`; connectors carry the balance
 * from each body to the next.
 */
export interface WaterfallSpec extends SeriesBase, RowTooltip, RowItems {
  type: "waterfall";
  /** Positions, or the amounts of steps along y (`orient: "y"`, or a category `y`). */
  x: Field;
  /** Amounts, or the positions of steps along y. */
  y: Field;
  /**
   * The axis the steps stand on: "x" (positions on x, amounts along y) or
   * "y"; without it, "y" for a category `y`, else "x".
   */
  orient?: Orient;
  /**
   * A category field of each step's role: "relative" (add the amount),
   * "absolute" (reset the total to it), or "total" (draw the total so far).
   * Without it, every step is relative.
   */
  measure?: Field;
  /** Color of steps that rise or stay level; the theme's `rise` by default. */
  rise?: string;
  /** Color of steps that fall; the theme's `fall` by default. */
  fall?: string;
  /** Color of totals and resets; the theme's muted text color by default. */
  totalColor?: string;
  /** Lines carrying the balance from each body to the next. @default true */
  connectors?: boolean;
  /**
   * Write each step's value at its body: `true` (its step), or which value
   * (`{ value: "step" | "total" | "both" }`). Totals and resets write
   * their balance. @default false
   */
  labels?: boolean | WaterfallLabelsSpec;
  label?: string;
}

/** What a waterfall's labels write: each step's amount, the balance after it, or both. */
export interface WaterfallLabelsSpec {
  /** @default "step" */
  value?: "step" | "total" | "both";
}

/**
 * A pie or donut: a slice per category, its angle in proportion to the sum
 * of `value` over the category's rows (or their count). Slices hidden
 * through the legend leave the rest to fill the circle.
 */
export interface PieSpec extends Described, RowTooltip {
  type: "pie";
  /** Name of the table in `ChartSpec.data`; defaults to the only table. */
  data?: string;
  /** Stable identity, used for legend state and updates. */
  id?: string;
  /** Category field: a slice per value. */
  category: Field;
  /** Number field summed per category; without it, slices count rows. */
  value?: Field;
  /**
   * The hole's radius as a fraction of the pie's: 0 (the default) for a pie, about 0.6 for a donut.
   * @minimum 0 @exclusiveMaximum 1 @default 0
   */
  innerRadius?: number;
  /**
   * "value" (the default) orders slices largest first, clockwise from the top; "input" keeps the categories' order.
   * @default "value"
   */
  sort?: "value" | "input";
  /** Labels beside the slices, joined to them by lines; true by default. @default true */
  labels?: boolean;
  /** With the chart's `panels`, the id of the panel the pie has to itself. */
  panel?: string;
}

/** Fields naming one box's precomputed statistics per row; no outliers. */
export interface BoxPlotStatistics {
  low: Field;
  q1: Field;
  median: Field;
  q3: Field;
  high: Field;
}

/** Precomputed notches require a positive integer observation count field. */
export type BoxPlotNotchInput<Count extends Field = Field> =
  | { count?: Count; notch?: false }
  | { count: Count; notch?: boolean };

/** Raw observations: one category axis and one numeric or time axis. */
export type BoxPlotRawInput = {
  x: Field;
  y: Field;
  low?: never;
  q1?: never;
  median?: never;
  q3?: never;
  high?: never;
  count?: never;
  /**
   * Tukey's 1.5 IQR (default), the full range, or a nonnegative IQR multiple. @minimum 0
   * @default "tukey"
   */
  whiskers?: "tukey" | "range" | number;
  /**
   * Notch half-width: 1.57 IQR / sqrt(count).
   * Raw boxes use their finite observation count; precomputed boxes require a count field.
   */
  notch?: boolean;
  /**
   * Dots at the values beyond the whiskers; true by default. Hidden ones
   * are still counted in tooltips, and leave the value axis' extent. @default true
   */
  outliers?: boolean;
};

/** One precomputed box per row, on exactly one category axis. */
export type BoxPlotPrecomputedInput = BoxPlotStatistics &
  BoxPlotNotchInput &
  ({ x: Field; y?: never } | { y: Field; x?: never }) & { whiskers?: never; outliers?: never };

/** Raw values and precomputed statistics are mutually exclusive. */
export type BoxPlotInput = BoxPlotRawInput | BoxPlotPrecomputedInput;

/** Appearance shared by raw and precomputed boxes. */
export type BoxPlotStyle = {
  /** Category field: a box per value in each category, side by side. */
  series?: Field;
  /**
   * Where the shapes stand in each band beside other marks' (see `Dodge`):
   * in a slot of their own by default, series side by side; `false` over the
   * whole band, taking no slot; `{ group }`, in the slot of that group.
   */
  dodge?: Dodge;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * shape, as `fill` sets it.
   */
  color?: string;
  /** Constant color for every shape; colors come from the palette otherwise. */
  fill?: string;
  /** Opacity of the boxes' fill; 0.25 by default. @minimum 0 @maximum 1 @default 0.25 */
  fillOpacity?: number;
  label?: NameSpec;
};

/** Box plots from raw values per category, or one precomputed box per row. */
export type BoxPlotSpec = SeriesBase &
  BoxPlotInput & {
    type: "boxplot";
    tooltip?: SummaryTooltipSpec<BoxMeasure>;
  } & BoxPlotStyle;

/**
 * Letter-value ("boxen") plots: per category, nested boxes between a number
 * field's letter values (its quartiles, eighths, sixteenths, ...) out from
 * the median, each level narrower and lighter than the one inside it, as
 * Seaborn's `boxenplot` and Hofmann, Wickham, and Kafadar's letter-value
 * plots draw them, with the values beyond the outermost box as dots. One
 * of `x` and `y` is a category field, the other the values.
 */
export interface BoxenSpec extends SeriesBase {
  type: "boxen";
  tooltip?: SummaryTooltipSpec<BoxMeasure>;
  x: Field;
  y: Field;
  /** Category field: a box per value in each category, side by side. */
  series?: Field;
  /**
   * Where the shapes stand in each band beside other marks' (see `Dodge`):
   * in a slot of their own by default, series side by side; `false` over the
   * whole band, taking no slot; `{ group }`, in the slot of that group.
   */
  dodge?: Dodge;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * shape, as `fill` sets it.
   */
  color?: string;
  /**
   * How many letter values each side (levels of boxes) a group draws:
   * "tukey" (the default) leaves 5 to 8 values in each tail, "proportion"
   * about `outlierProportion` of them, "trustworthy" stops where a letter
   * value's confidence interval at `trustAlpha` would overlap the next one's,
   * "full" reaches every value; or a whole number of levels from 1, the
   * box of the quartiles, to 52, past which boxes would all end at the
   * extremes. @integer @minimum 1 @maximum 52 @default "tukey"
   */
  depth?: "tukey" | "proportion" | "trustworthy" | "full" | number;
  /**
   * The share of values left beyond the boxes with `depth: "proportion"`; 0.007 by default.
   * @exclusiveMinimum 0 @exclusiveMaximum 1 @default 0.007
   */
  outlierProportion?: number;
  /**
   * The significance level `depth: "trustworthy"` stops at; 0.05 by default.
   * @exclusiveMinimum 0 @exclusiveMaximum 1 @default 0.05
   */
  trustAlpha?: number;
  /**
   * How a level's width shrinks from the quartile box's: by half each level
   * ("exponential", the default), by the same step each level ("linear"),
   * or so that each box's area is proportional to the share of values it
   * holds ("area"). @default "exponential"
   */
  widthMethod?: "exponential" | "linear" | "area";
  /** Dots at the values beyond the outermost boxes; true by default. @default true */
  outliers?: boolean;
  /** Constant color for every shape; colors come from the palette otherwise. */
  fill?: string;
  /**
   * Opacity of the quartile box's fill, which outer levels lighten; 0.7 by default.
   * @minimum 0 @maximum 1 @default 0.7
   */
  fillOpacity?: number;
  label?: NameSpec;
}

/**
 * A violin's kernel bandwidth by rule: each group's standard deviation times
 * the `method`'s factor, times `adjust`.
 */
export interface ViolinBandwidth {
  /**
   * "nrd0" (the default), R's rule of thumb, 0.9 min(sd, IQR / 1.34)
   * n^-1/5 in place of the standard deviation times a factor; "scott",
   * n^-1/5, and "silverman", (3n/4)^-1/5, SciPy's and Seaborn's; or a
   * positive number, the factor itself. @exclusiveMinimum 0 @default "nrd0"
   */
  method?: "nrd0" | "scott" | "silverman" | number;
  /** Multiplies the bandwidth; 1 by default. @exclusiveMinimum 0 @default 1 */
  adjust?: number;
}

/**
 * Violins: per category, the Gaussian kernel density of a number field's
 * values mirrored about the category's center, each as wide as the others
 * at its densest (see `densityNorm`), reaching two bandwidths past the
 * extreme values (`cut`). Inside each, a line between the box plot's
 * whisker ends, a narrow box from the lower to the upper quartile, and a
 * dot at the median. One of `x` and `y` is a category field, the other the
 * values.
 */
export interface ViolinSpec extends SeriesBase {
  type: "violin";
  tooltip?: SummaryTooltipSpec<ViolinMeasure>;
  x: Field;
  y: Field;
  /** Category field: a violin per value in each category, side by side. */
  series?: Field;
  /**
   * Where the shapes stand in each band beside other marks' (see `Dodge`):
   * in a slot of their own by default, series side by side; `false` over the
   * whole band, taking no slot; `{ group }`, in the slot of that group.
   */
  dodge?: Dodge;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * shape, as `fill` sets it.
   */
  color?: string;
  /** Two series share the category center: first left (below horizontally), second right (above). */
  split?: boolean;
  /**
   * Inner box (default), dashed quartiles with a solid median, or no inner marks.
   * @default "box"
   */
  inner?: "box" | "quartiles" | "none";
  /**
   * The kernel's standard deviation: a number in data units, the same for
   * every violin, or each violin's by a rule (`ViolinBandwidth`); by default
   * each violin's by R's rule of thumb. @exclusiveMinimum 0
   */
  bandwidth?: number | ViolinBandwidth;
  /**
   * How many bandwidths past the extreme values each density reaches; 2 by
   * default. @minimum 0 @default 2
   */
  cut?: number;
  /**
   * How many points each density is estimated at, evenly spaced from end
   * to end; by default 100 to 512, a third of a bandwidth apart. Points
   * further apart than that show the density's average around them.
   * @integer @minimum 2 @maximum 512
   */
  gridSize?: number;
  /**
   * How violins' widths compare: "width" (the default), each as wide at its
   * densest; "area", on one density scale, so that each violin has the same
   * area; "count", each as wide at its densest as its share of the largest
   * count of values. They compare among the violins of each series in each
   * panel, or with `commonNorm` among all the mark's. @default "width"
   */
  densityNorm?: "width" | "area" | "count";
  /** Compare violins' widths (`densityNorm`) across every series and panel of the mark. */
  commonNorm?: boolean;
  /** Constant color for every shape; colors come from the palette otherwise. */
  fill?: string;
  /** Opacity of the violins' fill; 0.25 by default. @minimum 0 @maximum 1 @default 0.25 */
  fillOpacity?: number;
  label?: NameSpec;
}

/**
 * How a spec names a tree: a path of category fields from the outermost
 * group in, or a field naming each row's node and one naming its parent's.
 */
export type TreeShape =
  | {
      /** @minItems 1 */
      path: readonly string[];
      node?: never;
      parent?: never;
    }
  | { node: string; parent: string; path?: never };

/** A value each tree item has, which its paint may read: its share of its parent's value, its value, or its depth. */
export type ItemMeasure = "share" | "value" | "depth";

/**
 * Tree items' fill opacity: a number from 0 to 1, or an item measure read
 * through `range` linearly: shares from 0 to 1, values from 0 to the
 * largest item's, depths from the top level to the deepest drawn.
 * @minimum 0 @maximum 1
 */
export type TreeOpacity =
  | number
  | {
      measure: ItemMeasure;
      /** @minimum 0 @maximum 1 */
      range: readonly [number, number];
    };

/**
 * A look laid over tree items' paint: of a `Look`, a fill, a fill opacity,
 * and an opacity it is multiplied by.
 */
export type TreeLook = Pick<Look, "fill" | "fillOpacity" | "opacity">;

/**
 * How tree items look and are ordered: `color`, a field of the path whose
 * values color the items at its level and below (those above are not
 * filled; each top-level node's color by default); `leaf` and `branch`,
 * looks of items without and with children, over `fillOpacity`; siblings
 * largest first (`sort: "value"`, the default) or in the data's order
 * ("input"), as the legend lists colors; and breadcrumbs above the tree
 * while the chart drills it or it is drilled (by default), never
 * (`false`), or always (`true`).
 */
interface TreePaintStyle extends Described {
  color?: string;
  leaf?: TreeLook;
  branch?: TreeLook;
  fillOpacity?: TreeOpacity;
  sort?: "value" | "input";
  /**
   * Levels drawn below the tree's root (the drill root); every level by default.
   * @integer @minimum 1
   */
  levels?: number;
  breadcrumbs?: boolean;
}

/**
 * Names of tree items, inside those with room for them (a tree's, beside
 * its nodes): each item's name,
 * or `content` (text, `{ field }`: a field of the path names the item or
 * its ancestor at that level, another field the value that all of the
 * item's rows share; `{ value: true }`: the item's value; each for every
 * item, or for those of one `level`), styled by `style`.
 */
export interface TreeLabelsSpec {
  /** @minItems 1 */
  content?: readonly AtLevel<TreeLabelPart>[];
  style?: TextStyle;
}

/**
 * A treemap's names: in each rectangle's top-left corner (the default) or
 * its center; `parents: false` names only rectangles drawn without others
 * inside them, and keeps no strip at the top of the others for names.
 */
export interface TreemapLabelsSpec extends TreeLabelsSpec {
  at?: "top-left" | "center";
  parents?: boolean;
}

/** A sunburst's names: across the sector ("horizontal", the default), or along its radius, upright ("radial"). */
export interface SunburstLabelsSpec extends TreeLabelsSpec {
  rotation?: "horizontal" | "radial";
  /**
   * Degrees: every sector at least this wide is named, whole, whether its
   * name fits or not, and no narrower one is; without it, names show where
   * they fit. @minimum 0 @maximum 360
   */
  minAngle?: number;
}

/**
 * A treemap: nested rectangles for a tree whose leaves' areas are their
 * share of `value` (or of the rows), as the portable spec describes it.
 */
export type TreemapSpec = TreemapStyle & TreeShape;

interface TreemapStyle extends TreePaintStyle {
  tooltip?: TreeTooltipSpec;
  type: "treemap";
  data?: string;
  id?: string;
  value?: string;
  /** Names inside the rectangles that have room for them; true by default. @default true */
  labels?: boolean | TreemapLabelsSpec;
  /**
   * How children fill their parent: in rows kept close to square
   * ("squarify", the default), or sliced along x, their children along y,
   * and so on ("slice-dice", as a Marimekko's columns and cells). @default "squarify"
   */
  tile?: "squarify" | "slice-dice";
  /** Pixels between siblings; 2 by default. @minimum 0 @default 2 */
  gap?: number;
  /** With the chart's `panels`, the id of the panel the treemap has to itself. */
  panel?: string;
}

/**
 * A sunburst: a tree as rings around a center, each node's angle its share
 * of its parent's, deeper levels further out.
 */
export type SunburstSpec = SunburstStyle & TreeShape;

interface SunburstStyle extends TreePaintStyle {
  tooltip?: TreeTooltipSpec;
  type: "sunburst";
  data?: string;
  id?: string;
  value?: string;
  /** Names inside the sectors that have room for them; true by default. @default true */
  labels?: boolean | SunburstLabelsSpec;
  /**
   * The center kept empty of rings, as a fraction of the sunburst's radius; 0.18 by default.
   * @minimum 0 @exclusiveMaximum 1 @default 0.18
   */
  innerRadius?: number;
  /**
   * A drilled sunburst's root painted in its center (true, the default);
   * `false` leaves the center empty, and a click there still goes up. @default true
   */
  center?: boolean;
  /** Pixels between neighboring sectors and between rings; 2 by default. @minimum 0 */
  gap?:
    | number
    | {
        /** @minimum 0 */
        angular?: number;
        /** @minimum 0 */
        radial?: number;
      };
  /** With the chart's `panels`, the id of the panel the sunburst has to itself. */
  panel?: string;
}

/**
 * A tree: its nodes as points sized by `value`, joined to their parents by
 * branches, a column per level (a row per level where it grows up or down).
 */
export type TreeSpec = TreeStyle & TreeShape;

interface TreeStyle extends TreePaintStyle {
  tooltip?: TreeTooltipSpec;
  type: "tree";
  data?: string;
  id?: string;
  value?: string;
  /**
   * Names beside the nodes that have room for them, after leaves and before
   * branches; true by default. @default true
   */
  labels?: boolean | TreeLabelsSpec;
  /** Which way the tree grows from its top level; to the right by default. @default "right" */
  direction?: "right" | "left" | "down" | "up";
  /**
   * The node every top-level node is under, drawn: the whole tree, named
   * "All", which rows missing their first level's value belong to, or the
   * node drilled into. By default where one top-level node does not hold
   * every row, or the tree is drilled.
   */
  root?: boolean;
  /** With the chart's `panels`, the id of the panel the tree has to itself. */
  panel?: string;
}

/** A colored range of a gauge's dial: from the previous band's end, or `min`, up to `to`. */
export interface GaugeBand {
  to: number;
  /** The band's color; the theme's palette, in order, by default. */
  color?: string;
}

/**
 * A gauge: the last finite value of a number field on a dial from `min` to
 * `max`, so appending rows moves it. The dial is a 240-degree arc open at
 * the bottom; bands color ranges of it.
 */
export interface GaugeSpec extends Described, RowTooltip {
  type: "gauge";
  data?: string;
  id?: string;
  /** Number field whose last finite value the gauge shows. */
  value: Field;
  /** The ends of the dial; 0 and 100 by default. @default 0 */
  min?: number;
  /** @default 100 */
  max?: number;
  /** Colored ranges, by ascending ends above `min` and at most `max`. */
  bands?: readonly GaugeBand[];
  /** Text under the value; the field's name by default. */
  label?: string;
  /** How the value and the dial's ends are written, in any of numbers' forms. */
  format?: NumberFormatSpec;
  /** With the chart's `panels`, the id of the panel the gauge has to itself. */
  panel?: string;
}

/**
 * A funnel: a centered bar per category, top to bottom, its width in
 * proportion to the sum of `value` over the category's rows (or their
 * count), with faint connectors between neighboring bars.
 */
export interface FunnelSpec extends Described, RowTooltip {
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "funnel";
  data?: string;
  id?: string;
  /** Category field: a stage per value. */
  category: Field;
  /**
   * The category field again, to color each stage through the chart's
   * color scale, with a legend entry per stage; without it, every stage
   * takes one color.
   */
  color?: Field;
  /** Number field summed per stage; without it, stages count rows. */
  value?: Field;
  /**
   * "input" (the default) keeps the categories' order; "value" puts the largest stage first.
   * @default "input"
   */
  sort?: "input" | "value";
  /** Stage names beside the bars and values on them; true by default. @default true */
  labels?: boolean;
  /** With the chart's `panels`, the id of the panel the funnel has to itself. */
  panel?: string;
}

/**
 * A radar: spokes from a center, evenly spaced clockwise from the top, and a
 * polygon per series joining its value on each spoke. Spokes are the values
 * of `category` (with `value` the number on each) or the number `fields`;
 * one of the two forms, with 3 to 100 spokes. Every spoke shares one linear
 * scale from the center.
 */
export interface RadarSpec extends Described, RowTooltip {
  /** Constant paint for the polygons' fill, outline, points, and legend swatches. */
  color?: string;
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "radar";
  data?: string;
  id?: string;
  /** Category field: a spoke per value, with `value` the number on it. */
  category?: Field;
  value?: Field;
  /**
   * Distinct number fields, a spoke each, in order; each series' last row is its polygon.
   * @minItems 1
   */
  fields?: readonly Field[];
  /** Category field: a polygon per value. Without it, every row belongs to one polygon. */
  series?: Field;
  /**
   * How a polygon's rows with a value on one spoke combine into it: "last"
   * (the default), the last of them with a value, or their "mean", "sum",
   * "min", or "max". @default "last"
   */
  reduce?: CellReduce;
  /** Values at the center and at the rim; from 0 (or the smallest value) to a round number above the largest by default. */
  domain?: readonly [number, number];
  /** Opacity of the polygons' fill; 0.15 by default. @minimum 0 @maximum 1 @default 0.15 */
  fillOpacity?: number;
  /** A dot at each value; true by default. @default true */
  points?: boolean;
  /** Name of the polygon of a radar without `series`, and of its values in tooltips. */
  label?: string;
  /** With the chart's `panels`, the id of the panel the radar has to itself. */
  panel?: string;
}

/**
 * A Sankey diagram of flows between nodes, from a table with a row per
 * flow. Nodes are the names in `source` and `target`; a link joins each
 * source and target, as thick as the sum of `value` over their rows (or
 * their count). Rows without a positive, finite value, links from a node to
 * itself, and links that would close a cycle are left out.
 */
export interface SankeySpec extends Described, RowTooltip {
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "sankey";
  data?: string;
  id?: string;
  /** Category field naming where each row's flow comes from. */
  source: Field;
  /** Category field naming where it goes; a name in both fields is one node. */
  target: Field;
  /** Number field summed per source and target; without it, links count rows. */
  value?: Field;
  /** Names and values beside the nodes that have room for them; true by default. @default true */
  labels?: boolean;
  /** Width of the node bars in pixels; 12 by default. @exclusiveMinimum 0 @default 12 */
  nodeWidth?: number;
  /**
   * Order of the nodes in each column: by default, the order that keeps
   * links short and crossings few; "input" keeps the order in which nodes
   * first appear in the table, "value" puts the largest first.
   */
  sort?: "input" | "value";
  /** What the tooltips of its nodes write; `tooltip` is its flows'. */
  nodeTooltip?: SankeyNodeTooltipSpec;
  /** With the chart's `panels`, the id of the panel the Sankey diagram has to itself. */
  panel?: string;
}

/**
 * How a network's nodes are placed: a name, or an object naming it in
 * `type` with its options.
 * - "force" (the default): a force simulation; `settle` (true by default)
 *   lets the nodes near a node moved by hand settle around it.
 * - "circular": one circle, by group (in legend order), then by `sort`:
 *   "degree" (the default, most connected first), "input" (the nodes'
 *   order in the data), or "name"; ties by name.
 * - "layered": layers in the links' direction, from source to target, for
 *   trees and directed acyclic networks: `direction` "down" (the default),
 *   "right", "up", or "left". Links closing cycles run against it.
 */
export type GraphLayout =
  | "force"
  | "circular"
  | "layered"
  | { type: "force"; settle?: boolean }
  | { type: "circular"; sort?: "degree" | "input" | "name" }
  | { type: "layered"; direction?: "down" | "right" | "up" | "left" };

/** A network's names: how many. */
export interface GraphLabelsSpec {
  /**
   * The most nodes named, the most connected (or largest) of those in view.
   * A name that would cover another name or a node is still left out.
   * @integer @minimum 1 @maximum 2000
   */
  max?: number;
}

/**
 * A network of nodes joined by links, from a table with a row per link.
 * Nodes are the names in `source` and `target` and, with `nodes`, the rows
 * of a table of nodes; links are undirected, as thick as the sum of `value`
 * over their rows when there is one. A link from a node to itself is drawn
 * as a loop. Rows without a positive, finite value are left out. A network
 * draws at most 50,000 nodes and 200,000 links.
 */
export interface GraphSpec extends Described, RowTooltip {
  /**
   * The outline that keeps the mark's text readable over what it is drawn
   * on: "auto" (the default), false for none, or a color of its own. @default "auto"
   */
  halo?: Halo;
  type: "graph";
  data?: string;
  id?: string;
  /** Category field naming one end of each row's link. */
  source: Field;
  /** Category field naming the other end; a name in both fields is one node. */
  target: Field;
  /** Number field summed per pair of nodes, setting links' widths; without it, links are alike. */
  value?: Field;
  /**
   * Links go from `source` to `target`, with an arrowhead at the target;
   * a pair's links one way and the other are two.
   */
  directed?: boolean;
  /**
   * Category field naming each link, written along those with room; a link
   * of rows naming it differently has none.
   */
  linkLabelField?: Field;
  /** Name of a table in `ChartSpec.data` with a row per node; needs `node`. */
  nodes?: string;
  /** Category field of `nodes` naming each row's node, as `source` and `target` do. */
  node?: Field;
  /** Category field of `nodes`: nodes are colored by it, with a legend. */
  color?: Field;
  /** Number field of `nodes` sizing nodes by area. */
  size?: Field;
  /**
   * Names beside the most connected (or largest) nodes in view that have
   * room; true by default, for at most 50 of them, fewer where more are in
   * view.
   * @default true
   */
  labels?: boolean | GraphLabelsSpec;
  /**
   * What the tooltips of its nodes write, with `fields` of the nodes table;
   * `tooltip` is its links', with fields of the links table.
   */
  nodeTooltip?: GraphNodeTooltipSpec;
  /** How nodes are placed: "force" by default (see `GraphLayout`). @default "force" */
  layout?: GraphLayout;
  /** With the chart's `panels`, the id of the panel the network has to itself. */
  panel?: string;
}

/**
 * How a color ramp places values (a mark's `colorType`): in proportion
 * ("linear"), or by their base-10 logarithm ("log"), which colors values
 * above zero only; a log ramp's `colorDomain` and `colorMidpoint` are above
 * zero.
 */
export type ColorType = "linear" | "log";

/**
 * Regions of a map: each row's shape from a geometry field, filled by
 * `color` (a number field on a continuous scale, or a category field with
 * a color per value) or with `fill`. Maps project every geo mark of a chart
 * with the chart's `projection`.
 */
export interface GeoShapeSpec extends Described, RowTooltip, RowItems {
  /** False leaves this layer out of inspection and SVG titles. */
  inspect?: boolean;
  type: "geoshape";
  data?: string;
  id?: string;
  /** The geometry field; the table's only one by default. */
  geometry?: Field;
  /** Category field naming each region, for tooltips, keyboard reading, and the summary. */
  labelField?: Field;
  /** A number field colored on a continuous scale, or a category field with a palette color per value. */
  color?: Field;
  /** Colors for a number `color`, low to high, or a scheme name such as "viridis". @minItems 2 */
  colors?: readonly string[] | string;
  /** The values at the ends of the color ramp; the field's extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging schemes such as "rdbu". */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  /** The fill without `color`, and of regions without a value. */
  fill?: string;
  /** Default 1. @minimum 0 @maximum 1 @default 1 */
  fillOpacity?: number;
  /** Border color; the chart's background by default. */
  stroke?: string;
  /** Border width in pixels; default 0.75, 0 for none. @minimum 0 @default 0.75 */
  strokeWidth?: number;
  /** What the regions are, in the legend and tooltips without `color`. */
  label?: string;
  /**
   * With the chart's `facet`, "repeat" draws all the regions in every
   * panel (a base map) instead of splitting them by the facet field.
   */
  facet?: "repeat";
  /** With the chart's `panels`, the id of the panel of the map: layers naming one panel are one map. */
  panel?: string;
}

/**
 * A point's size: a constant `radius` in pixels, or a number field `size`
 * sized by area within `radiusRange` (bubbles); not both.
 */
export type PointSizeSpec =
  | {
      /** @exclusiveMinimum 0 */
      radius?: number;
      size?: never;
      radiusRange?: never;
    }
  | {
      radius?: never;
      size?: Field;
      /** @minimum 0 */
      radiusRange?: readonly [number, number];
    };

/**
 * Points of a map at `longitude` and `latitude` (number fields, degrees),
 * sized, colored, and split into series as `point` marks are: a radius of
 * 4 pixels, or sizes from 2 to 16 pixels, by default.
 */
export type GeoPointSpec = GeoPointStyleSpec & PointSizeSpec;

interface GeoPointStyleSpec extends Described, RowTooltip, RowItems {
  /** False leaves this layer out of inspection and SVG titles. */
  inspect?: boolean;
  type: "geopoint";
  data?: string;
  id?: string;
  longitude: Field;
  latitude: Field;
  /** Category field naming each point, for tooltips, keyboard reading, and the summary. */
  labelField?: Field;
  /** A category field: a series per value; by default a category `color` field, and `false` for none. */
  series?: Field | false;
  /**
   * A number field colored on a continuous scale, with a color legend; a
   * category field (the series it names); or a color for every point.
   */
  color?: Field;
  /** @minItems 2 */
  colors?: readonly string[] | string;
  colorDomain?: readonly [number, number];
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  fill?: string;
  /**
   * Default 0.8, so overlapping points and the regions under them show. @minimum 0 @maximum 1
   * @default 0.8
   */
  fillOpacity?: number;
  /** Color of the ring around each point; the chart's background by default. */
  stroke?: string;
  /** Width of the ring in pixels; default 1, 0 for none. @minimum 0 @default 1 */
  strokeWidth?: number;
  /** Legend and tooltip name of points without `series`. */
  label?: string;
  /**
   * With the chart's `facet`, "repeat" draws all the points in every panel
   * instead of splitting them by the facet field.
   */
  facet?: "repeat";
  /** With the chart's `panels`, the id of the panel of the map: layers naming one panel are one map. */
  panel?: string;
}

/**
 * A histogram: with `x` or `y`, bars counting the values of a number or
 * time field in bins; with both, cells counting pairs of values in
 * rectangular bins, colored by what they measure.
 */
export type HistogramSpec = Histogram1DSpec | Histogram2DSpec;

/**
 * Bars counting how many values of a number or time field fall in each bin:
 * `x` for vertical bars, or `y` for horizontal ones (on the left axis). Bins
 * are shared by every series: round edges covering the field's values, or
 * edges given.
 */
export type Histogram1DSpec = SeriesBase & {
  type: "histogram";
  tooltip?: SummaryTooltipSpec<BinMeasure>;
  /**
   * About how many bins, a bin width and where bins start, or the bins'
   * edges; by default from the data size. On a log axis, a count
   * gives a round number of bins to the decade.
   */
  bins?: BinSpec;
  /** Category field: one histogram per value, overlaid, stacked, or dodged. */
  series?: Field;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * shape, as `fill` sets it.
   */
  color?: string;
  /**
   * A number field each row counts as, in place of 1; rows whose weight is
   * missing or negative are not counted.
   */
  weight?: Field;
  /**
   * What bars measure: "count" (default), "frequency" (the count per unit
   * of the binned axis), "probability" or "percent" of the series' counted
   * values, or "density". @default "count"
   */
  normalize?: "count" | "frequency" | "probability" | "percent" | "density";
  /**
   * Weights normalized series by their share of the finite values of every
   * series (in the panel, with facets), hidden ones included.
   */
  commonNorm?: boolean;
  /** Each bar measures its bin and the bins before it. */
  cumulative?: boolean;
  /**
   * How bins are drawn: "bars" (default), "step", an area whose top steps
   * across each bin, or "poly", an area through the bins' centers. @default "bars"
   */
  element?: "bars" | "step" | "poly";
  fill?: string;
  /** @minimum 0 @maximum 1 */
  fillOpacity?: number;
  /**
   * The share of its bin each bar takes, centered (before `dodge` splits
   * it), where that leaves more than the pixel bars of bins wider than 4
   * pixels keep between them. Bars only.
   * @exclusiveMinimum 0 @maximum 1
   */
  shrink?: number;
  /** Bars' edges in their series' color; with `fillOpacity: 0`, outlines only. Bars only. */
  outline?: boolean;
  label?: NameSpec;
} & (
    | { x: Field; y?: never; axis?: "left" | "right" | (string & {}) }
    | { y: Field; x?: never; axis?: "left" }
  ) &
  // Stacked (with "fill", as shares of each bin), or with `dodge` side by side within each bin.
  ({ stack?: boolean | "fill"; dodge?: false } | { stack?: false; dodge?: boolean });

/**
 * A 2D histogram: cells counting the rows whose `x` and `y` (number or time
 * fields) both fall in a bin of each, colored on a continuous scale from 0
 * by what they measure. Bins holding nothing are left empty.
 */
export interface Histogram2DSpec extends Omit<MarkBase, "axis">, Legended {
  type: "histogram";
  tooltip?: SummaryTooltipSpec<BinMeasure>;
  x: Field;
  y: Field;
  /**
   * Bins along both axes (`BinSpec`), or along each: `{ x, y }`, either
   * left out for the default, about log2(n) + 1 round bins, or on a log
   * axis, a round number of bins to the decade.
   */
  bins?: BinSpec | { x?: BinSpec; y?: BinSpec };
  /** A number field each row counts as, in place of 1, as for bars. */
  weight?: Field;
  /**
   * What cells measure: "count" (default), "frequency" (the count per unit
   * of bin area), "probability" or "percent" of the counted rows, or
   * "density" (probability per unit of bin area). @default "count"
   */
  normalize?: "count" | "frequency" | "probability" | "percent" | "density";
  /** Color ramp from low to high, or a scheme name; the theme's by default. @minItems 2 */
  colors?: readonly string[] | string;
  /** The values at the ends of the ramp; from 0 to the fullest cell's by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging schemes. */
  colorMidpoint?: number;
  /**
   * Cells measuring at most this are left empty; by default those holding
   * nothing. `false` draws every cell, empty ones too. @minimum 0
   */
  threshold?: number | false;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  /** What cells measure, in the legend and tooltips; the measure's name by default. */
  label?: string;
}

/**
 * Hexagonal bins: pointy-top hexagons over the plane of `x` and `y` (number
 * or time fields), colored on a continuous scale by what the rows in each
 * aggregate to. The hexagons lie on a grid fixed in data coordinates over
 * `extent` (by default, the rows' x and y ranges), so zooming and resizing
 * only stretch them. Hexagons holding fewer than `minCount` rows are left
 * empty.
 */
export interface HexbinSpec extends Omit<MarkBase, "axis">, Legended {
  type: "hexbin";
  tooltip?: SummaryTooltipSpec<BinMeasure>;
  x: Field;
  y: Field;
  /**
   * Hexagons across the extent, or `{ x, y }` across and down; by default
   * 40 across and, down, the count across over √3, rounded (at least 1).
   * At most 32,768 candidate cells: (x + 1)(y + 1) + x y.
   * @integer @minimum 1
   */
  bins?:
    | number
    | {
        /** @integer @minimum 1 */
        x?: number;
        /** @integer @minimum 1 */
        y?: number;
      };
  /**
   * The ranges the grid covers along x and y, either or both: rows outside
   * them are left out, and the grid stays as rows arrive. By default the
   * x and y ranges of the rows counted.
   */
  extent?: {
    x?: readonly [number, number];
    y?: readonly [number, number];
  };
  /**
   * What each hexagon shows of its rows: their count (default), or the sum
   * or mean of a number field's values (rows missing it are left out).
   */
  aggregate?: { op: "count" } | { op: "sum" | "mean"; field: Field };
  /** The fewest rows a hexagon holds to be drawn. @default 1 @integer @minimum 1 */
  minCount?: number;
  /** Color ramp from low to high, or a scheme name; the theme's by default. @minItems 2 */
  colors?: readonly string[] | string;
  /**
   * The values at the ends of the ramp; by default from 0 to the fullest
   * hexagon's count, or the least to the greatest sum or mean (on a log
   * ramp, from the least above zero).
   */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging schemes. */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors hexagons above zero only and
   * counts the rest's rows as omissions. @default "linear"
   */
  colorType?: ColorType;
  /** What hexagons show, in the legend and tooltips: by default "Count", or "Sum of" or "Mean of" the field. */
  label?: string;
}

/**
 * Points at (x, y), scatter plots: a radius of 2.5 pixels, or sizes from 2
 * to 12 pixels, by default.
 */
export type PointSpec = PointStyleSpec &
  (
    | (PointSizeSpec & { encode?: { size?: never } })
    | {
        /**
         * A channel through one of the chart's scales (`{ field, scale }`),
         * giving each point's area in square pixels.
         * @minimum 0
         */
        size: ChannelsSpec<number>;
        radius?: never;
        radiusRange?: never;
        encode?: { size?: never };
      }
    | {
        /** `encode.size` gives each point's area, as a `size` channel does. */
        encode: {
          /** Areas in square pixels. @minimum 0 */
          size: ChannelsSpec<number>;
        };
        size?: never;
        radius?: never;
        radiusRange?: never;
      }
  );

interface PointStyleSpec extends SeriesBase, SeriesTooltip, RowItems {
  type: "point";
  /** A number, time, or category field (a category field places points in its bands), or a coordinate. */
  x: RowPosition;
  y: RowPosition;
  /**
   * A category field: a series per value. By default a category `color`
   * field; `false` for none, each point colored by its row's `color`.
   */
  series?: Field | false;
  /** Outline color of every point; the chart's background with only `strokeWidth`. */
  stroke?: string;
  /** Outline width in pixels: 1 with only `stroke`, none by default. @minimum 0 */
  strokeWidth?: number;
  fill?: string;
  /**
   * Opacity from 0 to 1, a number field mapped from 0.15 to 1, or a
   * channel (`{ field, scale }`, a field through one of the chart's scales). @minimum 0 @maximum 1
   */
  fillOpacity?: number | Field | ChannelsSpec<number>;
  /**
   * A number or time field colored on a continuous scale (see `colors`),
   * a category field (its values' colors, and the series it names), a
   * color for every point, or a channel: `{ field, scale }` through one of
   * the chart's scales, or `{ field, scale: { type: "identity" } }` for
   * colors the data holds.
   */
  color?: Field | ChannelsSpec<string>;
  /** Colors for `color`, low to high, or a scheme name such as "viridis". @minItems 2 */
  colors?: readonly string[] | string;
  /** The values at the ends of the color ramp; the field's extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging schemes such as "rdbu". */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  /**
   * A shape's name ("circle", "square", "triangle", ...), or a category
   * field with a shape per value: `{ field }`, as herceg writes it (with
   * `scale` naming one of the chart's scales that maps values to shapes),
   * or the field's name when no shape has it. A name that is both is refused.
   */
  symbol?: string | ChannelsSpec<SymbolName>;
  /** Channels of each point: color, fill, stroke, strokeWidth, opacity, symbol, and size. */
  encode?: Pick<
    EncodingsSpec,
    "color" | "fill" | "stroke" | "strokeWidth" | "opacity" | "symbol" | "size"
  >;
  /** "pixel" draws opaque points sharing a device pixel once. Default "none". @default "none" */
  sampling?: "none" | "pixel";
  /**
   * With a category `x` or `y`: `true`, with `series`, the series side by
   * side in each band, on the bars splitting rows by that field (see
   * `Dodge`); `{ group }`, in the slot of the marks naming that group.
   */
  dodge?: Dodge;
  /**
   * With a category `x` or `y`, points spread across their band (or their
   * dodged share of it) over `width`, a fraction of it from 0 to 1, by a
   * hash of each row's identity and `seed` (0 by default).
   */
  jitter?: {
    /** @minimum 0 @maximum 1 */
    width: number;
    /** @integer */
    seed?: number;
  };
  /**
   * With a category `x` or `y`, points packed across their band (or their
   * dodged share of it) without overlap, in order of their values, as a
   * beeswarm; points that do not fit stand at its edges.
   */
  swarm?: boolean;
  label?: NameSpec;
}

/**
 * A grid of cells colored by `color`: cells at `x` and `y` (or between
 * `x1` and `x2`, `y1` and `y2`), or the days of a `date` laid out as a calendar. Category fields give one column (or
 * row) per category. Number and time fields place a cell at each distinct
 * value along a number or time axis, reaching halfway to the values beside
 * it as the axis places them, linear or log (or `xStep` / `yStep` wide); with
 * `xBanded` / `yBanded`, they give one column (or row) per distinct value
 * instead.
 */
export type HeatmapSpec = HeatmapGridSpec | HeatmapCalendarSpec;

/** The options both forms of heatmap share. */
interface HeatmapBase extends Omit<MarkBase, "axis">, Legended, RowTooltip {
  type: "heatmap";
  /** Number or time field: each cell's value, mapped to color. */
  color: Field;
  /** Heatmaps take no channels: a cell reduces several rows, which conditions and lists do not read. */
  encode?: never;
  /** Color ramp from low to high values, or a scheme name; defaults to the theme's. @minItems 2 */
  colors?: readonly string[] | string;
  /** The values at the ends of the ramp; the values' extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging schemes such as "rdbu". */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  /**
   * How rows sharing a cell combine into its value: "last" (the default),
   * the last of them with a value, or their "mean", "sum", "min", or
   * "max". Cells keep their values at every zoom. @default "last"
   */
  reduce?: CellReduce;
  /**
   * How a pixel showing several cells (a grid with more columns or rows
   * than the plot has device pixels) colors them: by the "mean" of the
   * cells' values (the default), the "max", or the "min".
   */
  sampling?: { reduce?: "mean" | "max" | "min" };
  /**
   * Pixels between neighboring cells, and half of it around the grid: 0 by
   * default. Drawn where cells are large and few enough; zooming in brings
   * it back. The pointer still reads whole cells. @minimum 0
   */
  gap?: number;
  label?: string;
}

/** How rows sharing a heatmap's cell combine into its value. */
export type CellReduce = "last" | "mean" | "sum" | "min" | "max";

/**
 * Contours of a field sampled on a grid: each row the field's `color` at
 * an `x` and a `y` of a rectilinear grid (the distinct x values crossed with
 * the distinct y values; a matrix table holds one as it is), with lines
 * where the field crosses each threshold, or bands filled from one
 * threshold up to the next. Values are interpolated linearly between grid
 * points, along a log axis by their positions' logarithms (points at or below
 * zero there are left out); points without a value leave holes. Contours end
 * where the grid does.
 */
export interface ContourSpec extends Omit<MarkBase, "axis" | keyof SelectionLooks>, Legended {
  type: "contour";
  /** Its parts read the `color` field: a band's thresholds, or a line's level. */
  tooltip?: Pick<MarkTooltipSpec, "content" | "heading">;
  /** Number or time field: each grid point's x. */
  x: Field;
  /** Number or time field: each grid point's y. */
  y: Field;
  /** Number field: the field's value at each grid point. */
  color: Field;
  /**
   * About how many round thresholds across the field's values (10 by
   * default; for bands, round edges covering them; with colorType "log",
   * evenly apart in their logarithms across those above zero), or the
   * thresholds, finite and increasing (for bands, at least two; with
   * colorType "log", above zero). @integer @minimum 1 @maximum 1000
   * @minItems 1 @maxItems 1000
   */
  thresholds?: number | readonly number[];
  /**
   * "lines" (the default) at each threshold, or "bands" filled between neighboring ones.
   * @default "lines"
   */
  variant?: "lines" | "bands";
  /** Color ramp from low to high values, or a scheme name; the theme's by default. @minItems 2 */
  colors?: readonly string[] | string;
  /** The values at the ends of the ramp; the field's extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging schemes. */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  /** One color for every line, instead of its value's on the ramp. Lines only. */
  stroke?: string;
  /** Line width in pixels; the theme's by default. Lines only. @minimum 0 */
  strokeWidth?: number;
  /** Opacity of the bands' fill; 1 by default. Bands only. @minimum 0 @maximum 1 @default 1 */
  fillOpacity?: number;
  /** What the field is, in the legend and tooltips; the `color` field's name by default. */
  label?: string;
}

/**
 * A heatmap of cells at `x` and `y`, or along an axis from `x1` to `x2`
 * (`y1` to `y2`): number or time fields giving each row's cell's edges,
 * as bins do.
 */
export type HeatmapGridSpec = HeatmapBase &
  HeatmapXSpec &
  HeatmapYSpec & {
    date?: never;
    calendar?: never;
    weekStart?: never;
    orient?: never;
    borders?: never;
  };

/** Where a heatmap's cells sit along x: at the values of `x`, or between each row's `x1` and `x2`. */
type HeatmapXSpec =
  | {
      x: Field;
      /**
       * Each cell's width along a number or time x (milliseconds for times),
       * centered on its value but never past halfway to a closer neighbor, so
       * values further apart leave gaps. Not with `xBanded`, nor on a log
       * axis. @exclusiveMinimum 0
       */
      xStep?: number;
      /**
       * One column per distinct value of a number or time x, in ascending
       * order, instead of cells along a number or time axis.
       */
      xBanded?: boolean;
      x1?: never;
      x2?: never;
    }
  | {
      /** Each row's cell's left edge along a number or time x, with `x2` its right. */
      x1: Field;
      x2: Field;
      x?: never;
      xStep?: never;
      xBanded?: never;
    };

/** Where a heatmap's cells sit along y, as `HeatmapXSpec` says along x. */
type HeatmapYSpec =
  | {
      y: Field;
      /** Each cell's height along a number or time y, as `xStep`. @exclusiveMinimum 0 */
      yStep?: number;
      /** One row per distinct value of a number or time y, rising, as `xBanded`. */
      yBanded?: boolean;
      y1?: never;
      y2?: never;
    }
  | {
      /** Each row's cell's bottom edge, with `y2` its top. */
      y1: Field;
      y2: Field;
      y?: never;
      yStep?: never;
      yBanded?: never;
    };

/**
 * A calendar heatmap: the days of a time field `date`, in the chart's
 * `timeZone`. "weeks" (the default) puts a column per week along a time x
 * axis and a row per day of the week, from `weekStart` ("mon" by default)
 * down; "months" a row per month, from the first day's month down, and a
 * column per day of the month, 1 to 31. `orient` turns either. Days without
 * rows are empty.
 */
export interface HeatmapCalendarSpec extends HeatmapBase {
  date: Field;
  calendar?: "weeks" | "months";
  /** @default "mon" */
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

/** The calendar units a calendar heatmap's borders stand between. */
export type BorderUnit = "month" | "quarter" | "year";

/** The lines between a calendar heatmap's months, quarters, or years, and how they look. */
export interface CalendarBorders extends StrokeStyle {
  every: BorderUnit;
}

/**
 * Points at (x, y, z) in a 3D chart: number or time fields, z vertical.
 * Points share the chart's box with the chart's other 3D marks.
 */
export interface Point3DSpec extends Described, RowTooltip, RowItems {
  type: "point3d";
  /** The subplot whose 3D box this layer shares. */
  panel?: string;
  data?: string;
  id?: string;
  x: Field;
  y: Field;
  z: Field;
  /** A category field: a series per value; by default a category `color` field, and `false` for none. */
  series?: Field | false;
  /** Category field naming each point, for tooltips and keyboard reading. */
  labelField?: Field;
  /** Radius in pixels; default 3.5. @exclusiveMinimum 0 @default 3.5 */
  radius?: number;
  /**
   * A number field colored on a continuous scale, with a color legend; a
   * category field (the series it names); or a color for every point.
   */
  color?: Field;
  /** Colors for `color`, low to high, or a scheme name such as "viridis". @minItems 2 */
  colors?: readonly string[] | string;
  colorDomain?: readonly [number, number];
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  fill?: string;
  /** Default 1. @minimum 0 @maximum 1 @default 1 */
  fillOpacity?: number;
  /** Legend and tooltip name of points without `series`. */
  label?: string;
}

/**
 * Lines through (x, y, z) in a 3D chart: number or time fields, z vertical.
 * Each series' rows, in table order, are one path; a row missing a value
 * (or without a place on a log axis) breaks it. Lines share the chart's box
 * with its other 3D marks.
 */
export interface Line3DSpec extends Described, RowTooltip, RowItems {
  type: "line3d";
  /** The subplot whose 3D box this layer shares. */
  panel?: string;
  data?: string;
  id?: string;
  x: Field;
  y: Field;
  z: Field;
  /** Category field: one path per value, each with its color and legend entry. */
  series?: Field;
  /** One color for every path; by default each series takes the chart's next. */
  stroke?: string;
  /** Width in pixels, the same however near or far; default 2. @exclusiveMinimum 0 @default 2 */
  strokeWidth?: number;
  /** Legend and tooltip name of the path without `series`. */
  label?: string;
}

/**
 * A surface over a grid in a 3D chart: each row is a grid point, at the
 * distinct values of `x` and `y` (numbers or times in order, categories
 * evenly spaced in dictionary order), at the height of `z`. Cells between
 * four grid points with values are drawn; points without a value leave holes.
 */
export interface SurfaceSpec extends Described, RowTooltip {
  type: "surface";
  /** The subplot whose 3D box this layer shares. */
  panel?: string;
  data?: string;
  id?: string;
  x: Field;
  y: Field;
  /** Number field: the height at each grid point. */
  z: Field;
  /** A number field coloring the surface in place of `z`. */
  color?: Field;
  /** Colors from low to high values, or a scheme name; the theme's ramp by default. @minItems 2 */
  colors?: readonly string[] | string;
  colorDomain?: readonly [number, number];
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which colors values above zero only and by
   * default spans theirs. @default "linear"
   */
  colorType?: ColorType;
  /** Default 1. @minimum 0 @maximum 1 @default 1 */
  fillOpacity?: number;
  /**
   * Shades cells by how they face a light above and behind the viewer; true
   * by default. Without shading, colors read exactly as the legend shows. @default true
   */
  shading?: boolean;
  /** Draws the grid's lines over the surface; false by default. @default false */
  wireframe?: boolean;
  /** What the surface is, in tooltips. */
  label?: string;
}
