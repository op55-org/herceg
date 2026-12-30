// Mark elements. They render nothing; <Chart> reads their props and builds
// marks from them, so a chart is written as a list of layers.

import {
  area,
  bar,
  boxen,
  boxplot,
  type ChartMark,
  type CustomDataOptions,
  type CustomOptions,
  candlestick,
  contour,
  custom,
  dendrogram,
  errorbar,
  funnel,
  gauge,
  geopoint,
  geoshape,
  graph,
  heatmap,
  hexbin,
  histogram,
  line,
  line3d,
  type MarkData,
  pie,
  point,
  point3d,
  type RegionDataOptions,
  type RegionOptions,
  type RuleDataOptions,
  type RuleOptions,
  radar,
  region,
  rug,
  rule,
  type Schema,
  type SchemaIn,
  sankey,
  segment,
  sunburst,
  surface,
  Table,
  type TableData,
  type TextDataOptions,
  type TextOptions,
  text,
  tree,
  treemap,
  violin,
  waterfall,
} from "herceg";
import { awaitsData } from "herceg/internal";
import { partElement } from "./parts.ts";

/**
 * Props of a mark component: the mark's options, and its `data`, a table,
 * an array of row objects, or for marks showing rows a row view. While it is
 * undefined or null, on its way, the chart is without the mark.
 */
export type WithData<O, D> = O & { data: D | null | undefined };

/**
 * The element of `make`, a mark's function: its `data`, and its options as
 * the other props, generic as `make` is. Calls are marked pure, so that an
 * application that only uses <Line> bundles no bar, point, or heatmap code.
 */
function markElement<D, O>(
  name: string,
  make: (data: D, options: O) => ChartMark,
): (props: WithData<O, D>) => null {
  const element = partElement<WithData<O, D>>(name, (props, parts, placing) => {
    if (awaitsData(props)) return;
    const { data, ...options } = placing?.props(element, props) ?? props;
    parts.marks.push(make(data as D, options as O));
  });
  return element;
}

/** The element of `make`, an annotation's function: over its `data`, or without it of constants. */
function annotationElement(
  name: string,
  make: { (options: never): ChartMark; (data: never, options: never): ChartMark },
): unknown {
  return markElement(name, (data: Table | undefined, options: object) =>
    data ? make(data as never, options as never) : make(options as never),
  );
}

/** Lines through x and y fields of `data`. */
export const Line = /* @__PURE__ */ markElement("Line", line);

/** Filled areas: to zero, stacked, or a band between two fields. */
export const Area = /* @__PURE__ */ markElement("Area", area);

/** Bars: vertical, or horizontal when `y` is a category. */
export const Bar = /* @__PURE__ */ markElement("Bar", bar);

/** Scatter points. */
export const Point = /* @__PURE__ */ markElement("Point", point);

/** Individual observations as short ticks at a plot edge. */
export const Rug = /* @__PURE__ */ markElement("Rug", rug);

/** Segments: each row from one place to another, with dots or arrowheads at its ends. */
export const Segment = /* @__PURE__ */ markElement("Segment", segment);

/** Error bars: `x`, `y1`, `y2` (vertical) or `y`, `x1`, `x2` (horizontal). */
export const ErrorBar = /* @__PURE__ */ markElement("ErrorBar", errorbar);

/** A pie, or with `innerRadius` a donut; it has its chart, each facet panel, or its `panel` to itself. */
export const Pie = /* @__PURE__ */ markElement("Pie", pie);

/** Box plots: a category field on `x` or `y` and the values on the other. */
export const BoxPlot = /* @__PURE__ */ markElement("BoxPlot", boxplot);

/** Letter-value plots: a category field on `x` or `y` and the values on the other. */
export const Boxen = /* @__PURE__ */ markElement("Boxen", boxen);

/** Violins: a category field on `x` or `y` and the values on the other. */
export const Violin = /* @__PURE__ */ markElement("Violin", violin);

/** A treemap of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. */
export const Treemap = /* @__PURE__ */ markElement("Treemap", treemap);

/** A sunburst of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. */
export const Sunburst = /* @__PURE__ */ markElement("Sunburst", sunburst);

/** A tree given by `path` fields, or `node` and `parent`, drawn as branches; it has its chart, each facet panel, or its `panel` to itself. */
export const Tree = /* @__PURE__ */ markElement("Tree", tree);

/** A gauge: the last finite value of `value` on a dial; it has its chart, each facet panel, or its `panel` to itself. */
export const Gauge = /* @__PURE__ */ markElement("Gauge", gauge);

/** A funnel: a centered bar per stage of `category`; it has its chart, each facet panel, or its `panel` to itself. */
export const Funnel = /* @__PURE__ */ markElement("Funnel", funnel);

/** A radar: `category` and `value`, or a list of `fields`, a spoke each; it has its chart, each facet panel, or its `panel` to itself. */
export const Radar = /* @__PURE__ */ markElement("Radar", radar);

/** A Sankey diagram of flows from `source` to `target` nodes; it has its chart, each facet panel, or its `panel` to itself. */
export const Sankey = /* @__PURE__ */ markElement("Sankey", sankey);

/**
 * A network of `source` and `target` nodes, placed by a force simulation,
 * with `nodes` for groups and sizes; it has its chart to itself.
 */
export const Graph = /* @__PURE__ */ markElement("Graph", graph);

/**
 * Regions of a map from a table's geometry field, filled by `color`; maps'
 * marks share a chart and its `projection`.
 */
export const GeoShape = /* @__PURE__ */ markElement("GeoShape", geoshape);

/** Points of a map at `longitude` and `latitude`, sized and colored as points are. */
export const GeoPoint = /* @__PURE__ */ markElement("GeoPoint", geopoint);

/**
 * Points in a 3D chart at the number or time fields `x`, `y`, and `z`; 3D
 * marks share a chart or subplot, its box, and its `camera`.
 */
export const Point3D = /* @__PURE__ */ markElement("Point3D", point3d);

/**
 * Lines in a 3D chart through the number or time fields `x`, `y`, and `z`:
 * each series' rows, in table order, are one path.
 */
export const Line3D = /* @__PURE__ */ markElement("Line3D", line3d);

/** A surface in a 3D chart over a grid of rows: `x` and `y` pick a grid point, `z` is its height. */
export const Surface = /* @__PURE__ */ markElement("Surface", surface);

/** Open-high-low-close candles: `x`, `open`, `high`, `low`, `close`. */
export const Candlestick = /* @__PURE__ */ markElement("Candlestick", candlestick);

/** A waterfall: a running total carried across `x`, each row a step of `y`; `measure` names each step's role. */
export const Waterfall = /* @__PURE__ */ markElement("Waterfall", waterfall);

/** Counts of a number or time field, `x` or `y`, in shared bins; of both, a 2D histogram's cells. */
export const Histogram = /* @__PURE__ */ markElement("Histogram", histogram);

/** Hexagonal bins of `x` and `y`, colored by their rows' count or a number field's sum or mean. */
export const Hexbin = /* @__PURE__ */ markElement("Hexbin", hexbin);

/** Linkage trees whose leaves stand on category bands. */
export const Dendrogram = /* @__PURE__ */ markElement("Dendrogram", dendrogram);

/** Contours of a field sampled on a grid: lines at thresholds, or bands between them. */
export const Contour = /* @__PURE__ */ markElement("Contour", contour);

/** A grid of colored cells. */
export const Heatmap = /* @__PURE__ */ markElement("Heatmap", heatmap);

/** Horizontal (`y`) or vertical (`x`) reference lines, constant or one per row of `data`. */
export const Rule = /* @__PURE__ */ annotationElement("Rule", rule) as {
  (props: RuleOptions): null;
  <D extends TableData>(props: WithData<RuleDataOptions<SchemaIn<D>>, D>): null;
};

/** Shaded x or y ranges, constant or one per row of `data`. */
export const Region = /* @__PURE__ */ annotationElement("Region", region) as {
  (props: RegionOptions): null;
  <D extends TableData>(props: WithData<RegionDataOptions<SchemaIn<D>>, D>): null;
};

/** Text labels, constant or one per row of `data`. */
export const Text = /* @__PURE__ */ annotationElement("Text", text) as {
  (props: TextOptions): null;
  <D extends TableData>(props: WithData<TextDataOptions<SchemaIn<D>>, D>): null;
};

// Generic in the table rather than in its schema, unlike the annotations'
// overloads: a function prop such as `draw` takes its parameter types from
// the first overload TypeScript tries, so with overloads `draw` would never
// see the table or its series. The table is inferred from the optional
// `data`, and required once the props are those of a mark over it.
type CustomProps<T> = { data?: T | null | undefined } & (T extends MarkData
  ? CustomDataOptions<SchemaIn<T>> & { data: T | null | undefined }
  : CustomOptions & { data?: undefined });

/**
 * Ids of what options hold by identity: functions (tick generators,
 * formatters), and tables and row views (in field displays' rules), so
 * that a new one compares as a change and the same one as none.
 */
const identities = new WeakMap<object, number>();
let identified = 0;

function idOf(value: object): number {
  let id = identities.get(value);
  if (id === undefined) {
    id = ++identified;
    identities.set(value, id);
  }
  return id;
}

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
    if (typeof v === "function" || table)
      return `${typeof v === "function" ? "function" : "table"} ${idOf(v as object)}`;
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
interface HeldCustom {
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
  (data: MarkData | undefined, { draw, pointText, ...options }: CustomDataOptions<Schema>) => {
    // A pointText given or not is another mark: without one, values are written as axes write them.
    // Rows added to an array make another too.
    const rows = Array.isArray(data) && data.length;
    const key = canonical([options, data && idOf(data), rows, !!pointText]);
    const held: HeldCustom = { draw, pointText, key };
    const own: CustomDataOptions<Schema> = {
      ...options,
      draw: (context) => held.draw(context),
      ...(pointText && { pointText: (...args) => held.pointText!(...args) }),
    };
    const mark = data ? custom(data, own as never) : custom(own as CustomOptions);
    heldCustoms.set(mark, held);
    return mark;
  },
) as unknown as <T = undefined>(props: CustomProps<T>) => null;
