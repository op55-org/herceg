import {
  type AtThresholds,
  type ChartError,
  type ChartListener,
  type ChartMark,
  type ChartUpdate,
  type CustomMark,
  type Chart as HercegChart,
  type Hydration,
  type Inspection,
  Table,
} from "herceg";
import { tablesOf, viewOf } from "herceg/internal";
import type { Snippet } from "svelte";
import type { AriaAttributes, ClassValue, DOMAttributes, HTMLAttributes } from "svelte/elements";
import { heldCustom } from "./marks.js";

/** The element's listeners (`onfocus`), of Svelte's DOM attributes. */
type Listeners = {
  [K in keyof DOMAttributes<HTMLDivElement> as K extends `on:${string}`
    ? never
    : K extends `on${string}`
      ? K
      : never]: DOMAttributes<HTMLDivElement>[K];
};

/**
 * Attributes of the chart's element beside its options: `id`, `role`,
 * `tabindex`, `aria-*` and `data-*`, and listeners of the element's events
 * but those named as the chart's are (`onclick`, `oncontextmenu`,
 * `onselect`, `onerror`: the chart's). `class` and `style` are props of
 * their own, `title` is the chart's title, and `hostAttrs` sets any other.
 */
export type HostAttributes = Pick<HTMLAttributes<HTMLDivElement>, "id" | "role" | "tabindex"> &
  AriaAttributes &
  Omit<Listeners, "onclick" | "oncontextmenu" | "onselect" | "onerror"> & {
    [data: `data-${string}`]: unknown;
  };

/**
 * Chart options as props: one left out, or `undefined`, takes its default.
 * The state options (`selection`, `viewport`, `visibility`, `drillRoot`)
 * set the chart's state when their value changes; bound
 * (`bind:selection`), they follow the chart's state as each change commits.
 */
export interface ChartProps
  extends Omit<ChartUpdate, "marks" | "renderTooltip" | "onError" | "state">,
    HostAttributes {
  /**
   * The tooltip's content (`{#snippet renderTooltip(inspection)}`), in the
   * chart's own box, which keeps its placement, the crosshair, and the
   * keyboard's announcements. Only the content of what the tooltip is at
   * renders, when that changes: never a node per data point.
   */
  renderTooltip?: Snippet<[Inspection]> | undefined;
  /** Marks built with herceg's functions; mark components among the children are added after them. */
  marks?: readonly ChartMark[] | undefined;
  /** Mark components: <Line>, <Area>, <Bar>, <Point>, <Heatmap>, <Contour>, <ErrorBar>, <Candlestick>, <Waterfall>, <Histogram>, <Hexbin>, <Pie>, <BoxPlot>, <Boxen>, <Violin>, <Treemap>, <Sunburst>, <Gauge>, <Funnel>, <Radar>, <Sankey>, <Graph>, <GeoShape>, <GeoPoint>, <Point3D>, <Line3D>, <Surface>, <Rule>, <Region>, <Text>, <Custom>. */
  children?: Snippet | undefined;
  class?: ClassValue | undefined;
  /** Style of the container. Without a `height` prop or style height, the chart is 320 px tall. */
  style?: string | undefined;
  /**
   * Attributes of the chart's element that are no props of <Chart>, such
   * as `lang` or `hidden`. Props that are neither chart options nor
   * `HostAttributes` are refused, as options the chart does not take.
   */
  hostAttrs?: HTMLAttributes<HTMLDivElement> | undefined;
  /** The underlying chart once mounted (`bind:chart`), for imperative calls such as `setViewport` or `toSVG`. */
  chart?: HercegChart | null | undefined;
  /**
   * The chart rendered on the server (`renderToSnapshot`, or Python's
   * `to_snapshot`) from the same options, as `hydration(snapshot)`: server
   * and first client renders show its markup, which the chart then takes
   * over without drawing it again. Read when the chart mounts; later values
   * are not. A snapshot of another release, or markup it does not
   * describe, goes to `onerror` ("load-failed"), and the chart mounts
   * afresh in its place; with errorMode "throw", it is thrown.
   */
  initial?: Hydration | undefined;
  /**
   * The view changed (zoom, pan, reset, sync): x, y, and right y ranges,
   * and those of `yAxes` by name, each null when not zoomed.
   */
  onviewport?: ChartListener<"viewport"> | undefined;
  /** The view came near an end of what `interaction.limits` allows, as to load more data. */
  onedge?: ChartListener<"edge"> | undefined;
  /**
   * The selection changed (a brush, `interaction.select`, `select`): what
   * it is (null when cleared), and its `phase`, "preview" while a brush
   * moves, then "commit" or "cancel".
   */
  onselect?: ChartListener<"select"> | undefined;
  /**
   * The pointer moved, or what it or the keyboard cursor is on, or the data
   * the inspection reads there, changed. Pointer moves are read before the
   * frame draws, so what the handler changes in the chart's tables or
   * through its handle draws in it; see the interaction guide's "When hover
   * is reported".
   */
  onhover?: ChartListener<"hover"> | undefined;
  /**
   * A plot, item, axis label, or legend entry was clicked, or Enter pressed
   * on the keyboard cursor: what it is on, the data the inspection reads
   * there (and with `rowSelection`, the rows it selected).
   */
  onclick?: ChartListener<"click"> | undefined;
  /**
   * A secondary press (a right click, a long press): where, and what it is
   * on. While it is given, the browser's own menu stays off the plots.
   */
  oncontextmenu?: ChartListener<"contextMenu"> | undefined;
  /** A channel `rowSelection` binds changed, by any chart or grid: what it holds now. */
  onrowselection?: ChartListener<"rowSelection"> | undefined;
  /** A 3D chart's camera moved (dragged, zoomed, reset, keys, `setCamera`); once a frame at most. */
  oncamera?: ChartListener<"camera"> | undefined;
  /** A treemap or sunburst was drilled into a node or back out: its key (null for the whole tree) and path. */
  ondrill?: ChartListener<"drill"> | undefined;
  /**
   * A network's node was moved (dragged, keys, `setItemPosition`) or put
   * back (null), or a rule of `drag: true` moved: previews while dragged, a
   * commit where dropped, a cancel when given up.
   */
  onitemmove?: ChartListener<"itemMove"> | undefined;
  /** The tooltip was pinned (a click with `tooltip.pin`, `pin()`) or let go (null). */
  onpin?: ChartListener<"pin"> | undefined;
  /** Series or items were hidden or shown (legend, `setVisibility`): the keys now hidden. */
  onvisibility?: ChartListener<"visibility"> | undefined;
  /** The chart drew a frame of its data: its panels and pixel mapping describe it, for overlays. */
  onrender?: ChartListener<"render"> | undefined;
  /**
   * Something kept the chart from drawing: options or mark components it
   * refused, code it could not load, a frame that failed. With
   * `errorMode="inline"` (the default) the chart also shows it in its
   * place; with "throw", it is thrown, for the nearest `<svelte:boundary>`.
   */
  onerror?: ((error: ChartError) => void) | undefined;
}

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
 * Same mark when the spec and the tables are unchanged, so caches survive
 * updates: every built-in mark's spec and tables describe it. Custom marks
 * are the same mark only as themselves: a <Custom> component keeps its own
 * while its props but `draw` and `pointText` are the same.
 */
export function sameMark(a: ChartMark, b: ChartMark): boolean {
  if (a === b) return true;
  if (a.spec.type === "custom" || a.constructor !== b.constructor) return false;
  const [tables, others] = [tablesOf(a), tablesOf(b)];
  return (
    tables.length === others.length &&
    tables.every((table, i) => table === others[i]) &&
    viewOf(a) === viewOf(b) &&
    thresholdsTable(a) === thresholdsTable(b) &&
    canonical(a.spec) === canonical(b.spec)
  );
}

/**
 * Gives a <Custom> component's mark the `draw` and `pointText` its
 * component gives now, drawing it again if they changed.
 */
export function install(mark: ChartMark): void {
  const held = heldCustom(mark);
  if (!held) return;
  const latest = held.latest();
  const { calls } = held;
  if (calls.draw === latest.draw && calls.pointText === latest.pointText) return;
  Object.assign(calls, latest);
  (mark as CustomMark).redraw();
}

/** The table a rule or region at thresholds names: itself, which specs name only by its name. */
const thresholdsTable = (mark: ChartMark) =>
  (mark as { thresholds?: AtThresholds }).thresholds?.table;

/** What an inspection is made on (`basisOf`). */
export interface Basis {
  marks: readonly ChartMark[];
  versions: string;
}

/**
 * What an inspection of `marks` is made on: the marks, the versions of the
 * tables they read, and the revisions of the row views they show. Its rows
 * name rows of those as they were.
 */
export const basisOf = (marks: readonly ChartMark[]): Basis => ({
  marks,
  versions: marks
    .map((mark) => [viewOf(mark)?.revision, ...tablesOf(mark).map((table) => table.version)])
    .join(";"),
});

/** Whether an inspection made on `basis` is of `marks`: the same marks, their data unchanged since. */
export function holds(basis: Basis, marks: readonly ChartMark[]): boolean {
  return (
    marks.length === basis.marks.length &&
    marks.every((mark, i) => sameMark(mark, basis.marks[i]!)) &&
    basisOf(marks).versions === basis.versions
  );
}
