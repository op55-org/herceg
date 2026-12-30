// Mark components. They render nothing; <Chart> reads them from its slot and
// builds marks from their props, so a chart is written as a list of layers.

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
import { awaitsData, spelledAs } from "herceg/internal";
import { camelize, toRaw } from "vue";
import { partComponent } from "./parts.ts";

/**
 * Props of a mark component: the mark's options, and its `data`, a table,
 * an array of row objects, or for marks showing rows a row view. While it is
 * undefined or null, on its way, the chart is without the mark.
 */
export type WithData<O, D> = O & { data: D | null | undefined };

// Annotations and custom marks draw from constants, or from `data` and its
// fields. Their components are generic in the table rather than its schema:
// Vue's template checker then infers the table from `data` before it types
// callbacks such as `draw`, and reports a wrong field on its attribute.
// Overloads would not do, since the checker drops the error of a call that
// no overload matches.

type NoData = { data?: undefined };
type RuleProps<T> = { data?: T | null | undefined } & (T extends TableData
  ? RuleDataOptions<SchemaIn<T>>
  : RuleOptions & NoData);
type RegionProps<T> = { data?: T | null | undefined } & (T extends TableData
  ? RegionDataOptions<SchemaIn<T>>
  : RegionOptions & NoData);
type TextProps<T> = { data?: T | null | undefined } & (T extends TableData
  ? TextDataOptions<SchemaIn<T>>
  : TextOptions & NoData);
type CustomProps<T> = { data?: T | null | undefined } & (T extends MarkData
  ? CustomDataOptions<SchemaIn<T>>
  : CustomOptions & NoData);

/** Vue's own vnode props, which are not mark options. */
const RESERVED = new Set(["key", "ref", "ref_for", "ref_key"]);

/**
 * A copy of plain arrays and objects without Vue's reactive proxies, so a
 * mark never sees later in-place changes of the state it was built from
 * and reading the copy tracks every nested value. Class instances such as
 * tables are unwrapped but not copied: tables keep private fields, which
 * cannot be reached through a proxy.
 */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  const raw = toRaw(value);
  if (raw && typeof raw === "object" && Object.getPrototypeOf(raw) === Object.prototype) {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).map((key) => [key, plain(object[key])]));
  }
  return raw;
}

/**
 * What `make` builds of a vnode's props as options (`optionsOf`), where it
 * refuses an option the template wrote in kebab case, naming it as written
 * (`stroke-widht`) and what it likely meant in that case; so too where the
 * chart given the mark refuses what its options hold (`pair-names.foo`).
 */
export function builtFrom<T>(
  props: object | null,
  flags: readonly string[],
  make: (options: Record<string, unknown>) => T,
): T {
  const written = new Map<string, string>();
  const options = optionsOf(props, flags, written);
  return spelledAs(written, () => make(options));
}

/**
 * A vnode's props as options: kebab-case names camelized (each one's name
 * as written kept in `written`), bare `flags` (`<Area stack />`) true, and
 * values without Vue's proxies: copies, but of rows (see `rowsOf`).
 */
export function optionsOf(
  props: object | null,
  flags: readonly string[] = [],
  written?: Map<string, string>,
): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (RESERVED.has(key) || key.startsWith("onVnode")) continue;
    const name = camelize(key);
    if (name !== key) written?.set(name, key);
    options[name] =
      value === "" && flags.includes(name)
        ? true
        : name === "data" || name === "nodes"
          ? rowsOf(value)
          : plain(value);
  }
  return options;
}

/**
 * Data without Vue's proxies, as every read through them costs many times
 * one of the row's: an array of rows itself, which names their table, and
 * whose length alone is tracked, so that rows added to it are drawn.
 */
function rowsOf(data: unknown): unknown {
  if (Array.isArray(data)) void data.length;
  return toRaw(data);
}

/**
 * The component of `make`, a mark's function: its `data`, and its options as
 * the other props, generic as `make` is; `flags`, its boolean options,
 * may be written as bare attributes. Calls are marked pure, so that an
 * application that only uses <Line> bundles no bar, point, or heatmap code.
 */
function markComponent<D, O>(
  name: string,
  make: (data: D, options: O) => ChartMark,
  flags: readonly string[] = [],
): (props: WithData<O, D>) => null {
  const component = partComponent(name, (vnode, parts, placing) => {
    if (awaitsData(vnode.props)) return;
    const mark = builtFrom(vnode.props, flags, (given) => {
      const { data, ...options } = placing?.props(component, given) ?? given;
      return make(data as D, options as O);
    });
    parts.marks.push(mark);
  });
  return component;
}

/** The component of `make`, an annotation's function: over its `data`, or without it of constants. */
function annotationComponent(
  name: string,
  make: { (options: never): ChartMark; (data: never, options: never): ChartMark },
  flags: readonly string[],
): unknown {
  return markComponent(
    name,
    (data: Table | undefined, options: object) =>
      data ? make(data as never, options as never) : make(options as never),
    flags,
  );
}

/** Lines through x and y fields of `data`. */
export const Line = /* @__PURE__ */ markComponent("Line", line, [
  "dodge",
  "markers",
  "pick",
  "inspect",
]);

/** Filled areas: to zero, stacked, or a band between two fields. */
export const Area = /* @__PURE__ */ markComponent("Area", area, [
  "stack",
  "line",
  "dodge",
  "markers",
  "pick",
  "inspect",
]);

/** Bars: vertical, or horizontal when `y` is a category. */
export const Bar = /* @__PURE__ */ markComponent("Bar", bar, [
  "stack",
  "labels",
  "dodge",
  "outline",
  "pick",
  "inspect",
]);

/** Scatter points. */
export const Point = /* @__PURE__ */ markComponent("Point", point, [
  "dodge",
  "swarm",
  "pick",
  "inspect",
]);

/** Individual observations as short ticks at a plot edge. */
export const Rug = /* @__PURE__ */ markComponent("Rug", rug, ["pick", "inspect"]);

/** Segments: each row from one place to another, with dots or arrowheads at its ends. */
export const Segment = /* @__PURE__ */ markComponent("Segment", segment, [
  "dodge",
  "pack",
  "pick",
  "inspect",
]);

/** Error bars: `x`, `y1`, `y2` (vertical) or `y`, `x1`, `x2` (horizontal). */
export const ErrorBar = /* @__PURE__ */ markComponent("ErrorBar", errorbar, [
  "dodge",
  "pick",
  "inspect",
]);

/** A pie, or with `innerRadius` a donut; it has its chart, each facet panel, or its `panel` to itself. */
export const Pie = /* @__PURE__ */ markComponent("Pie", pie, ["labels"]);

/** Box plots: a category field on `x` or `y` and the values on the other. */
export const BoxPlot = /* @__PURE__ */ markComponent("BoxPlot", boxplot, [
  "notch",
  "outliers",
  "dodge",
  "pick",
  "inspect",
]);

/** Letter-value plots: a category field on `x` or `y` and the values on the other. */
export const Boxen = /* @__PURE__ */ markComponent("Boxen", boxen, [
  "outliers",
  "dodge",
  "pick",
  "inspect",
]);

/** Violins: a category field on `x` or `y` and the values on the other. */
export const Violin = /* @__PURE__ */ markComponent("Violin", violin, [
  "split",
  "commonNorm",
  "dodge",
  "pick",
  "inspect",
]);

/** A treemap of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. */
export const Treemap = /* @__PURE__ */ markComponent("Treemap", treemap, ["labels", "breadcrumbs"]);

/** A sunburst of a tree given by `path` fields, or `node` and `parent`; it has its chart, each facet panel, or its `panel` to itself. */
export const Sunburst = /* @__PURE__ */ markComponent("Sunburst", sunburst, [
  "labels",
  "center",
  "breadcrumbs",
]);

/** A tree given by `path` fields, or `node` and `parent`, drawn as branches; it has its chart, each facet panel, or its `panel` to itself. */
export const Tree = /* @__PURE__ */ markComponent("Tree", tree, ["labels", "root", "breadcrumbs"]);

/** A gauge: the last finite value of `value` on a dial; it has its chart, each facet panel, or its `panel` to itself. */
export const Gauge = /* @__PURE__ */ markComponent("Gauge", gauge);

/** A funnel: a centered bar per stage of `category`; it has its chart, each facet panel, or its `panel` to itself. */
export const Funnel = /* @__PURE__ */ markComponent("Funnel", funnel, ["labels"]);

/** A radar: `category` and `value`, or a list of `fields`, a spoke each; it has its chart, each facet panel, or its `panel` to itself. */
export const Radar = /* @__PURE__ */ markComponent("Radar", radar, ["points"]);

/** A Sankey diagram of flows from `source` to `target` nodes; it has its chart, each facet panel, or its `panel` to itself. */
export const Sankey = /* @__PURE__ */ markComponent("Sankey", sankey, ["labels"]);

/**
 * A network of `source` and `target` nodes, placed by a force simulation,
 * with `nodes` for groups and sizes; it has its chart to itself.
 */
export const Graph = /* @__PURE__ */ markComponent("Graph", graph, ["labels", "directed"]);

/**
 * Regions of a map from a table's geometry field, filled by `color`; maps'
 * marks share a chart and its `projection`.
 */
export const GeoShape = /* @__PURE__ */ markComponent("GeoShape", geoshape, ["inspect"]);

/** Points of a map at `longitude` and `latitude`, sized and colored as points are. */
export const GeoPoint = /* @__PURE__ */ markComponent("GeoPoint", geopoint, ["inspect"]);

/**
 * Points in a 3D chart at the number or time fields `x`, `y`, and `z`; 3D
 * marks share a chart or subplot, its box, and its `camera`.
 */
export const Point3D = /* @__PURE__ */ markComponent("Point3D", point3d);

/**
 * Lines in a 3D chart through the number or time fields `x`, `y`, and `z`:
 * each series' rows, in table order, are one path.
 */
export const Line3D = /* @__PURE__ */ markComponent("Line3D", line3d);

/** A surface in a 3D chart over a grid of rows: `x` and `y` pick a grid point, `z` is its height. */
export const Surface = /* @__PURE__ */ markComponent("Surface", surface, ["shading", "wireframe"]);

/** Open-high-low-close candles: `x`, `open`, `high`, `low`, `close`. */
export const Candlestick = /* @__PURE__ */ markComponent("Candlestick", candlestick, [
  "pick",
  "inspect",
]);

/** A waterfall: a running total carried across `x`, each row a step of `y`; `measure` names each step's role. */
export const Waterfall = /* @__PURE__ */ markComponent("Waterfall", waterfall, [
  "connectors",
  "labels",
  "pick",
  "inspect",
]);

/** Counts of a number or time field, `x` or `y`, in shared bins; of both, a 2D histogram's cells. */
export const Histogram = /* @__PURE__ */ markComponent("Histogram", histogram, [
  "stack",
  "commonNorm",
  "cumulative",
  "dodge",
  "outline",
  "pick",
  "inspect",
]);

/** Hexagonal bins of `x` and `y`, colored by their rows' count or a number field's sum or mean. */
export const Hexbin = /* @__PURE__ */ markComponent("Hexbin", hexbin, ["pick", "inspect"]);

/** Linkage trees whose leaves stand on category bands. */
export const Dendrogram = /* @__PURE__ */ markComponent("Dendrogram", dendrogram, [
  "pick",
  "inspect",
]);

/** Contours of a field sampled on a grid: lines at thresholds, or bands between them. */
export const Contour = /* @__PURE__ */ markComponent("Contour", contour, ["pick", "inspect"]);

/** A grid of colored cells. */
export const Heatmap = /* @__PURE__ */ markComponent("Heatmap", heatmap, [
  "xBanded",
  "yBanded",
  "pick",
  "inspect",
]);

/** Horizontal (`y`) or vertical (`x`) reference lines, constant or one per row of `data`. */
export const Rule = /* @__PURE__ */ annotationComponent("Rule", rule, [
  "contributeDomain",
  "legend",
  "pick",
  "inspect",
  "drag",
]) as <T = undefined>(props: RuleProps<T>) => null;

/** Shaded x or y ranges, constant or one per row of `data`. */
export const Region = /* @__PURE__ */ annotationComponent("Region", region, [
  "contributeDomain",
  "legend",
  "pick",
  "inspect",
]) as <T = undefined>(props: RegionProps<T>) => null;

/** Text labels, constant or one per row of `data`. */
export const Text = /* @__PURE__ */ annotationComponent("Text", text, [
  "contributeDomain",
  "legend",
  "pick",
  "inspect",
]) as <T = undefined>(props: TextProps<T>) => null;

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
 * What a <Custom> component's mark calls: its `draw` and `pointText` as the
 * render applied last with the mark gave them (chart.ts installs them); and its
 * other props as they were then (`key`, as `canonical` writes them), by
 * which a later render's component in its place is the same mark.
 */
interface HeldCustom {
  draw: CustomDataOptions<Schema>["draw"];
  pointText: CustomDataOptions<Schema>["pointText"] | undefined;
  readonly key: string;
}

/** What the marks <Custom> components made call. */
export const heldCustoms = /* @__PURE__ */ new WeakMap<ChartMark, HeldCustom>();

/**
 * A custom mark: `draw` places shapes with the chart's scales, without
 * `data` or over the fields of `data`. The chart keeps one mark while the
 * other props are the same, calling the `draw` and `pointText` of the last
 * render, which may close over new props or state.
 * @experimental
 */
export const Custom = /* @__PURE__ */ markComponent(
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
  ["pick", "inspect"],
) as unknown as <T = undefined>(props: CustomProps<T>) => null;
