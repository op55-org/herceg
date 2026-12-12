// Mark elements. They render nothing; <Chart> reads their props and builds
// marks from them, so a chart is written as a list of layers.

import {
  type AreaOptions,
  area,
  type BarOptions,
  type BoxenOptions,
  type BoxPlotOptions,
  bar,
  boxen,
  boxplot,
  type CandlestickOptions,
  type ChartMark,
  type ContourOptions,
  type CustomDataOptions,
  type CustomOptions,
  candlestick,
  contour,
  custom,
  type DendrogramOptions,
  dendrogram,
  type ErrorBarOptions,
  errorbar,
  type FunnelOptions,
  funnel,
  type GaugeOptions,
  type GeoPointOptions,
  type GeoShapeOptions,
  type GraphOptions,
  gauge,
  geopoint,
  geoshape,
  graph,
  type HeatmapOptions,
  type HexbinOptions,
  type HistogramOptions,
  heatmap,
  hexbin,
  histogram,
  type Line3DOptions,
  type LineOptions,
  line,
  line3d,
  type PieOptions,
  type Point3DOptions,
  type PointOptions,
  pie,
  point,
  point3d,
  type RadarOptions,
  type RegionDataOptions,
  type RegionOptions,
  type RowView,
  type RugOptions,
  type RuleDataOptions,
  type RuleOptions,
  radar,
  region,
  rug,
  rule,
  type SankeyOptions,
  type Schema,
  type SegmentOptions,
  type SunburstOptions,
  type SurfaceOptions,
  sankey,
  segment,
  sunburst,
  surface,
  Table,
  type TextDataOptions,
  type TextOptions,
  type TreemapOptions,
  text,
  treemap,
  type ViolinOptions,
  violin,
  type WaterfallOptions,
  waterfall,
} from "herceg";

/** Props of a mark element: the mark's options plus the table it reads. */
export type WithData<O, S extends Schema> = O & { data: Table<S> };
/** Props of marks that show a table's rows or a row view's. */
export type WithRows<O, S extends Schema> = O & { data: Table<S> | RowView<S> };

/** A component that renders nothing and tells <Chart> how to build its mark. */
interface MarkElement<P> {
  (props: P): null;
  displayName: string;
  buildMark: (props: P) => ChartMark;
}

/**
 * Each element carries its own builder, so an application that only uses
 * <Line> does not bundle bar, point, or heatmap code. Calls are marked pure
 * for the same reason.
 */
function markElement<P>(name: string, buildMark: (props: P) => ChartMark): MarkElement<P> {
  const element = (() => null) as unknown as MarkElement<P>;
  element.displayName = name;
  element.buildMark = buildMark;
  return element;
}

/** How <Chart> turns a child element into a mark; undefined for other elements. */
export function markBuilder(type: unknown): ((props: unknown) => ChartMark) | undefined {
  const build = (type as Partial<MarkElement<unknown>> | null)?.buildMark;
  return typeof build === "function" ? build : undefined;
}

// Builders receive props already checked by the element's generic type; the
// casts only erase the schema parameter.

/** Lines through x and y fields of `data`. */
export const Line = /* @__PURE__ */ markElement(
  "Line",
  ({ data, ...options }: WithRows<LineOptions<Schema>, Schema>) => line(data, options),
) as unknown as <S extends Schema>(props: WithRows<LineOptions<S>, S>) => null;

/** Filled areas: to zero, stacked, or a band between two fields. */
export const Area = /* @__PURE__ */ markElement(
  "Area",
  ({ data, ...options }: WithRows<AreaOptions<Schema>, Schema>) =>
    area(data, options as AreaOptions<Schema>),
) as unknown as <S extends Schema>(props: WithRows<AreaOptions<S>, S>) => null;

/** Bars: vertical, or horizontal when `y` is a category. */
export const Bar = /* @__PURE__ */ markElement(
  "Bar",
  ({ data, ...options }: WithRows<BarOptions<Schema>, Schema>) => bar(data, options),
) as unknown as <S extends Schema>(props: WithRows<BarOptions<S>, S>) => null;

/** Scatter points. */
export const Point = /* @__PURE__ */ markElement(
  "Point",
  ({ data, ...options }: WithRows<PointOptions<Schema>, Schema>) => point(data, options),
) as unknown as <S extends Schema>(props: WithRows<PointOptions<S>, S>) => null;

/** Individual observations as short ticks at a plot edge. */
export const Rug = /* @__PURE__ */ markElement(
  "Rug",
  ({ data, ...options }: WithRows<RugOptions<Schema>, Schema>) => rug(data, options),
) as unknown as <S extends Schema>(props: WithRows<RugOptions<S>, S>) => null;

/** Segments: each row from one place to another, with dots or arrowheads at its ends. */
export const Segment = /* @__PURE__ */ markElement(
  "Segment",
  ({ data, ...options }: WithRows<SegmentOptions<Schema>, Schema>) => segment(data, options),
) as unknown as <S extends Schema>(props: WithRows<SegmentOptions<S>, S>) => null;

/** Error bars: `x`, `y1`, `y2` (vertical) or `y`, `x1`, `x2` (horizontal). */
export const ErrorBar = /* @__PURE__ */ markElement(
  "ErrorBar",
  ({ data, ...options }: WithRows<ErrorBarOptions<Schema>, Schema>) => errorbar(data, options),
) as unknown as <S extends Schema>(props: WithRows<ErrorBarOptions<S>, S>) => null;

/** A pie, or with `innerRadius` a donut; it has its chart, each facet panel, or its `panel` to itself. */
export const Pie = /* @__PURE__ */ markElement(
  "Pie",
  ({ data, ...options }: WithData<PieOptions<Schema>, Schema>) => pie(data, options),
) as unknown as <S extends Schema>(props: WithData<PieOptions<S>, S>) => null;

/** Box plots: a category field on `x` or `y` and the values on the other. */
export const BoxPlot = /* @__PURE__ */ markElement(
  "BoxPlot",
  ({ data, ...options }: WithRows<BoxPlotOptions<Schema>, Schema>) => boxplot(data, options),
) as unknown as <S extends Schema>(props: WithRows<BoxPlotOptions<S>, S>) => null;

/** Letter-value plots: a category field on `x` or `y` and the values on the other. */
export const Boxen = /* @__PURE__ */ markElement(
  "Boxen",
  ({ data, ...options }: WithRows<BoxenOptions<Schema>, Schema>) => boxen(data, options),
) as unknown as <S extends Schema>(props: WithRows<BoxenOptions<S>, S>) => null;

/** Violins: a category field on `x` or `y` and the values on the other. */
export const Violin = /* @__PURE__ */ markElement(
  "Violin",
  ({ data, ...options }: WithRows<ViolinOptions<Schema>, Schema>) => violin(data, options),
) as unknown as <S extends Schema>(props: WithRows<ViolinOptions<S>, S>) => null;

/** A treemap of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. */
export const Treemap = /* @__PURE__ */ markElement(
  "Treemap",
  ({ data, ...options }: WithData<TreemapOptions<Schema>, Schema>) => treemap(data, options),
) as unknown as <S extends Schema>(props: WithData<TreemapOptions<S>, S>) => null;

/** A sunburst of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. */
export const Sunburst = /* @__PURE__ */ markElement(
  "Sunburst",
  ({ data, ...options }: WithData<SunburstOptions<Schema>, Schema>) => sunburst(data, options),
) as unknown as <S extends Schema>(props: WithData<SunburstOptions<S>, S>) => null;

/** A gauge: the last finite value of `value` on a dial; it has its chart, each facet panel, or its `panel` to itself. */
export const Gauge = /* @__PURE__ */ markElement(
  "Gauge",
  ({ data, ...options }: WithData<GaugeOptions<Schema>, Schema>) => gauge(data, options),
) as unknown as <S extends Schema>(props: WithData<GaugeOptions<S>, S>) => null;

/** A funnel: a centered bar per stage of `category`; it has its chart, each facet panel, or its `panel` to itself. */
export const Funnel = /* @__PURE__ */ markElement(
  "Funnel",
  ({ data, ...options }: WithData<FunnelOptions<Schema>, Schema>) => funnel(data, options),
) as unknown as <S extends Schema>(props: WithData<FunnelOptions<S>, S>) => null;

/** A radar: `category` and `value`, or a list of `fields`, a spoke each; it has its chart, each facet panel, or its `panel` to itself. */
export const Radar = /* @__PURE__ */ markElement(
  "Radar",
  ({ data, ...options }: WithData<RadarOptions<Schema>, Schema>) => radar(data, options),
) as unknown as <S extends Schema>(props: WithData<RadarOptions<S>, S>) => null;

/** A Sankey diagram of flows from `source` to `target` nodes; it has its chart, each facet panel, or its `panel` to itself. */
export const Sankey = /* @__PURE__ */ markElement(
  "Sankey",
  ({ data, ...options }: WithData<SankeyOptions<Schema>, Schema>) => sankey(data, options),
) as unknown as <S extends Schema>(props: WithData<SankeyOptions<S>, S>) => null;

/**
 * A network of `source` and `target` nodes, placed by a force simulation,
 * with `nodes` for groups and sizes; it has its chart to itself.
 */
export const Graph = /* @__PURE__ */ markElement(
  "Graph",
  ({ data, ...options }: WithData<GraphOptions<Schema, Schema>, Schema>) => graph(data, options),
) as unknown as <S extends Schema, N extends Schema = Schema>(
  props: WithData<GraphOptions<S, N>, S>,
) => null;

/**
 * Regions of a map from a table's geometry field, filled by `color`; maps'
 * marks share a chart and its `projection`.
 */
export const GeoShape = /* @__PURE__ */ markElement(
  "GeoShape",
  ({ data, ...options }: WithData<GeoShapeOptions<Schema>, Schema>) => geoshape(data, options),
) as unknown as <S extends Schema>(props: WithData<GeoShapeOptions<S>, S>) => null;

/** Points of a map at `longitude` and `latitude`, sized and colored as points are. */
export const GeoPoint = /* @__PURE__ */ markElement(
  "GeoPoint",
  ({ data, ...options }: WithData<GeoPointOptions<Schema>, Schema>) => geopoint(data, options),
) as unknown as <S extends Schema>(props: WithData<GeoPointOptions<S>, S>) => null;

/**
 * Points in a 3D chart at the number or time fields `x`, `y`, and `z`; 3D
 * marks share a chart or subplot, its box, and its `camera`.
 */
export const Point3D = /* @__PURE__ */ markElement(
  "Point3D",
  ({ data, ...options }: WithData<Point3DOptions<Schema>, Schema>) => point3d(data, options),
) as unknown as <S extends Schema>(props: WithData<Point3DOptions<S>, S>) => null;

/**
 * Lines in a 3D chart through the number or time fields `x`, `y`, and `z`:
 * each series' rows, in table order, are one path.
 */
export const Line3D = /* @__PURE__ */ markElement(
  "Line3D",
  ({ data, ...options }: WithData<Line3DOptions<Schema>, Schema>) => line3d(data, options),
) as unknown as <S extends Schema>(props: WithData<Line3DOptions<S>, S>) => null;

/** A surface in a 3D chart over a grid of rows: `x` and `y` pick a grid point, `z` is its height. */
export const Surface = /* @__PURE__ */ markElement(
  "Surface",
  ({ data, ...options }: WithData<SurfaceOptions<Schema>, Schema>) => surface(data, options),
) as unknown as <S extends Schema>(props: WithData<SurfaceOptions<S>, S>) => null;

/** Open-high-low-close candles: `x`, `open`, `high`, `low`, `close`. */
export const Candlestick = /* @__PURE__ */ markElement(
  "Candlestick",
  ({ data, ...options }: WithRows<CandlestickOptions<Schema>, Schema>) =>
    candlestick(data, options),
) as unknown as <S extends Schema>(props: WithRows<CandlestickOptions<S>, S>) => null;

/** A waterfall: a running total carried across `x`, each row a step of `y`; `measure` names each step's role. */
export const Waterfall = /* @__PURE__ */ markElement(
  "Waterfall",
  ({ data, ...options }: WithRows<WaterfallOptions<Schema>, Schema>) => waterfall(data, options),
) as unknown as <S extends Schema>(props: WithRows<WaterfallOptions<S>, S>) => null;

/** Counts of a number or time field, `x` or `y`, in shared bins; of both, a 2D histogram's cells. */
export const Histogram = /* @__PURE__ */ markElement(
  "Histogram",
  ({ data, ...options }: WithRows<HistogramOptions<Schema>, Schema>) => histogram(data, options),
) as unknown as <S extends Schema>(props: WithRows<HistogramOptions<S>, S>) => null;

/** Hexagonal bins of `x` and `y`, colored by their rows' count or a number field's sum or mean. */
export const Hexbin = /* @__PURE__ */ markElement(
  "Hexbin",
  ({ data, ...options }: WithRows<HexbinOptions<Schema>, Schema>) => hexbin(data, options),
) as unknown as <S extends Schema>(props: WithRows<HexbinOptions<S>, S>) => null;

/** Linkage trees whose leaves stand on category bands. */
export const Dendrogram = /* @__PURE__ */ markElement(
  "Dendrogram",
  ({ data, ...options }: WithData<DendrogramOptions<Schema>, Schema>) => dendrogram(data, options),
) as unknown as <S extends Schema>(props: WithData<DendrogramOptions<S>, S>) => null;

/** Contours of a field sampled on a grid: lines at thresholds, or bands between them. */
export const Contour = /* @__PURE__ */ markElement(
  "Contour",
  ({ data, ...options }: WithData<ContourOptions<Schema>, Schema>) => contour(data, options),
) as unknown as <S extends Schema>(props: WithData<ContourOptions<S>, S>) => null;

/** A grid of colored cells. */
export const Heatmap = /* @__PURE__ */ markElement(
  "Heatmap",
  ({ data, ...options }: WithRows<HeatmapOptions<Schema>, Schema>) => heatmap(data, options),
) as unknown as <S extends Schema>(props: WithRows<HeatmapOptions<S>, S>) => null;

/** Horizontal (`y`) or vertical (`x`) reference lines, constant or one per row of `data`. */
export const Rule = /* @__PURE__ */ markElement(
  "Rule",
  ({ data, ...options }: RuleOptions & { data?: Table<Schema> }) =>
    data ? rule(data, options as RuleDataOptions<Schema>) : rule(options),
) as unknown as {
  (props: RuleOptions): null;
  <S extends Schema>(props: WithData<RuleDataOptions<S>, S>): null;
};

/** Shaded x or y ranges, constant or one per row of `data`. */
export const Region = /* @__PURE__ */ markElement(
  "Region",
  ({ data, ...options }: RegionOptions & { data?: Table<Schema> }) =>
    data ? region(data, options as RegionDataOptions<Schema>) : region(options),
) as unknown as {
  (props: RegionOptions): null;
  <S extends Schema>(props: WithData<RegionDataOptions<S>, S>): null;
};

/** Text labels, constant or one per row of `data`. */
export const Text = /* @__PURE__ */ markElement(
  "Text",
  ({ data, ...options }: TextOptions & { data?: Table<Schema> }) =>
    data ? text(data, options as TextDataOptions<Schema>) : text(options),
) as unknown as {
  (props: TextOptions): null;
  <S extends Schema>(props: WithData<TextDataOptions<S>, S>): null;
};

// Generic in the table rather than in its schema, unlike the annotations'
// overloads: a function prop such as `draw` takes its parameter types from
// the first overload TypeScript tries, so with overloads `draw` would never
// see the table or its series. The table is inferred from the optional
// `data`, and required once the props are those of a mark over it.
type CustomProps<T> = { data?: T } & (T extends Table<infer S extends Schema>
  ? CustomDataOptions<S> & { data: T }
  : CustomOptions & { data?: undefined });

/**
 * Ids of what options hold by identity: functions (tick generators,
 * formatters), and tables and row views (in field displays' rules), so
 * that a new one compares as a change and the same one as none.
 */
const identities = new WeakMap<object, number>();
let identified = 0;

/**
 * JSON with object keys sorted, so equal settings written in any order
 * compare equal, and functions, tables, and row views by identity (two
 * unnamed tables write the same JSON).
 */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => {
    // A row view by its method: a key of settings (a value axis' name) may be "markRows" too.
    const table =
      v instanceof Table || typeof (v as { markRows?: unknown } | null)?.markRows === "function";
    if (typeof v === "function" || table) {
      let id = identities.get(v as object);
      if (id === undefined) {
        id = ++identified;
        identities.set(v as object, id);
      }
      return `${typeof v === "function" ? "function" : "table"} ${id}`;
    }
    return v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v;
  });
}

/**
 * What a <Custom> element's mark calls: its `draw` and `pointText` as the
 * render committed last with the mark gave them (chart.tsx installs them); and its
 * other props as they were then (`key`, as `canonical` writes them), by
 * which a later render's element in its place is the same mark.
 */
export interface HeldCustom {
  draw: CustomDataOptions<Schema>["draw"];
  pointText: CustomDataOptions<Schema>["pointText"] | undefined;
  readonly key: string;
}

/** What the marks <Custom> elements made call. */
export const heldCustoms = /* @__PURE__ */ new WeakMap<ChartMark, HeldCustom>();

/**
 * A custom mark: `draw` places shapes with the chart's scales, without
 * `data` or over the fields of `data`. The chart keeps one mark while the
 * other props are the same, calling the `draw` and `pointText` of the last
 * render committed, which may close over new props or state.
 * @experimental
 */
export const Custom = /* @__PURE__ */ markElement(
  "Custom",
  ({ draw, pointText, data, ...options }: CustomDataOptions<Schema> & { data?: Table<Schema> }) => {
    // A pointText given or not is another mark: without one, values are written as axes write them.
    const key = canonical([options, data, !!pointText]);
    const held: HeldCustom = { draw, pointText, key };
    const own: CustomDataOptions<Schema> = {
      ...options,
      draw: (context) => held.draw(context),
      ...(pointText && { pointText: (...args) => held.pointText!(...args) }),
    };
    const mark = data ? custom(data, own) : custom(own as CustomOptions);
    heldCustoms.set(mark, held);
    return mark;
  },
) as unknown as <T = undefined>(props: CustomProps<T>) => null;
