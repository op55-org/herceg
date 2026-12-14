import {
  type AtThresholds,
  type ChartError,
  type ChartEvents,
  type ChartListener,
  type ChartMark,
  type ChartOptions,
  type ChartUpdate,
  type CustomMark,
  createChart,
  type GuideOptions,
  type Chart as HercegChart,
  type Hydration,
  type Inspection,
  type Panels,
  type RenderTooltip,
  showFailure,
} from "herceg";
import { chartError, chartProps, tablesOf, viewOf } from "herceg/internal";
import {
  type AriaAttributes,
  Children,
  type CSSProperties,
  type DOMAttributes,
  Fragment,
  type HTMLAttributes,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { canonical, heldCustoms, markBuilder } from "./marks.tsx";

/**
 * Attributes of the chart's element beside its options: `id`, `role`,
 * `tabIndex`, `aria-*` and `data-*`, and listeners of the element's events
 * but those named as the chart's are (`onClick`, `onContextMenu`,
 * `onSelect`, `onError`: the chart's). `className` and `style` are props of
 * their own, `title` is the chart's title, and `hostAttrs` sets any other.
 */
export type HostAttributes = Pick<HTMLAttributes<HTMLDivElement>, "id" | "role" | "tabIndex"> &
  AriaAttributes &
  Omit<
    DOMAttributes<HTMLDivElement>,
    "children" | "dangerouslySetInnerHTML" | "onClick" | "onContextMenu" | "onSelect" | "onError"
  >;

/**
 * Chart options as props: one left out, or `undefined`, takes its default.
 * The state options (`selection`, `viewport`, `visibility`, `drillRoot`)
 * set the chart's state when their value changes: give back what the
 * chart reports (`onSelect={(e) => setSelection(e.selection)}`, the
 * events' `state` for the others) to keep it in the application's state.
 */
export interface ChartProps
  extends Omit<ChartUpdate, "marks" | "renderTooltip" | "onError">,
    HostAttributes {
  /**
   * The tooltip's content, rendered by React (with the application's
   * context) into the chart's own box, which keeps its placement, the
   * crosshair, and the keyboard's announcements; null for the built-in
   * content. Only the content of what the tooltip is at renders, when that
   * changes: never an element per data point. A function of the
   * inspection, not a component (it is called once more to see whether it
   * gives null): components go inside it.
   */
  renderTooltip?: ((inspection: Inspection) => ReactNode) | undefined;
  /** Marks built with herceg's functions; mark elements among `children` are added after them. */
  marks?: readonly ChartMark[];
  /** Mark elements: <Line>, <Area>, <Bar>, <Point>, <Heatmap>, <Contour>, <ErrorBar>, <Candlestick>, <Waterfall>, <Histogram>, <Hexbin>, <Pie>, <BoxPlot>, <Boxen>, <Violin>, <Treemap>, <Sunburst>, <Gauge>, <Funnel>, <Radar>, <Sankey>, <Graph>, <GeoShape>, <GeoPoint>, <Point3D>, <Line3D>, <Surface>, <Rule>, <Region>, <Text>, <Custom>. */
  children?: ReactNode;
  className?: string;
  /** Style of the container. Without a `height` prop or style height, the chart is 320 px tall. */
  style?: CSSProperties;
  /**
   * Attributes of the chart's element that are no props of <Chart>, such
   * as `lang` or `hidden`. Props that are neither chart options nor
   * `HostAttributes` are refused, as options the chart does not take.
   */
  hostAttrs?: HTMLAttributes<HTMLDivElement> | undefined;
  /** The underlying chart, for imperative calls such as `setViewport` or `toSVG`. */
  ref?: Ref<HercegChart | null>;
  /**
   * The chart rendered on the server (`renderToSnapshot`, or Python's
   * `to_snapshot`) from the same options, as `hydration(snapshot)`: server
   * and first client renders show its markup, which the chart then takes
   * over without drawing it again. Read when the chart mounts; later values
   * are not. A snapshot of another release, or markup it does not
   * describe, goes to `onError` ("load-failed"), and the chart mounts
   * afresh in its place; with errorMode "throw", it is thrown.
   */
  initial?: Hydration | undefined;
  /**
   * The view changed (zoom, pan, reset, sync): x, y, and right y ranges,
   * and those of `yAxes` by name, each null when not zoomed.
   */
  onViewport?: ChartListener<"viewport"> | undefined;
  /** The view came near an end of what `interaction.limits` allows, as to load more data. */
  onEdge?: ChartListener<"edge"> | undefined;
  /**
   * The selection changed (a brush, `interaction.select`, `select`): what
   * it is (null when cleared), and its `phase`, "preview" while a brush
   * moves, then "commit" or "cancel".
   */
  onSelect?: ChartListener<"select"> | undefined;
  /**
   * The pointer moved, or what it or the keyboard cursor is on, or the data
   * the inspection reads there, changed. Pointer moves are read before the
   * frame draws, so what the handler changes in the chart's tables or
   * through its handle draws in it (state it sets renders when React
   * commits); see the interaction guide's "When hover is reported".
   */
  onHover?: ChartListener<"hover"> | undefined;
  /**
   * A plot, item, axis label, or legend entry was clicked, or Enter pressed
   * on the keyboard cursor: what it is on, the data the inspection reads
   * there (and with `rowSelection`, the rows it selected).
   */
  onClick?: ChartListener<"click"> | undefined;
  /**
   * A secondary press (a right click, a long press): where, and what it is
   * on. While it is given, the browser's own menu stays off the plots.
   */
  onContextMenu?: ChartListener<"contextMenu"> | undefined;
  /** A channel `rowSelection` binds changed, by any chart or grid: what it holds now. */
  onRowSelection?: ChartListener<"rowSelection"> | undefined;
  /** A 3D chart's camera moved (dragged, zoomed, reset, keys, `setCamera`); once a frame at most. */
  onCamera?: ChartListener<"camera"> | undefined;
  /** A treemap or sunburst was drilled into a node or back out: its key (null for the whole tree) and path. */
  onDrill?: ChartListener<"drill"> | undefined;
  /**
   * A network's node was moved (dragged, keys, `setItemPosition`) or put
   * back (null), or a rule of `drag: true` moved: previews while dragged, a
   * commit where dropped, a cancel when given up.
   */
  onItemMove?: ChartListener<"itemMove"> | undefined;
  /** The tooltip was pinned (a click with `tooltip.pin`, `pin()`) or let go (null). */
  onPin?: ChartListener<"pin"> | undefined;
  /** Series or items were hidden or shown (legend, `setVisibility`): the keys now hidden. */
  onVisibility?: ChartListener<"visibility"> | undefined;
  /** The chart drew a frame of its data: its panels and pixel mapping describe it, for overlays. */
  onRender?: ChartListener<"render"> | undefined;
  /**
   * Hears nonfatal errors (such as missing tiles) in both modes.
   * For errors that prevent the requested frame from drawing, with
   * `errorMode="inline"` (the default) the chart also shows it in its
   * place; with "throw", it is thrown in render, for an error boundary.
   */
  onError?: ((error: ChartError) => void) | undefined;
}

/**
 * Subscribes to a chart event while `handler` is given. The handler of the
 * last committed render is called, so passing a new function each render
 * does not resubscribe, and renders React discards never take effect.
 */
function useChartEvent<K extends keyof ChartEvents>(
  chart: RefObject<HercegChart | null>,
  type: K,
  handler: ChartListener<K> | undefined,
): RefObject<ChartListener<K> | undefined> {
  const latest = useRef(handler);
  // The chart listened to, and what stops it: subscribed in the commit a
  // handler comes, or a chart is made (once refused marks are fixed).
  const subscribed = useRef<{ chart: HercegChart; stop: () => void } | null>(null);
  useLayoutEffect(() => {
    latest.current = handler;
    const current = handler === undefined ? null : chart.current;
    if (subscribed.current?.chart === current) return;
    subscribed.current?.stop();
    subscribed.current = current && {
      chart: current,
      stop: current.on(type, (event) => latest.current?.(event)),
    };
  });
  useLayoutEffect(
    () => () => {
      subscribed.current?.stop();
      subscribed.current = null;
    },
    [],
  );
  return latest;
}

/**
 * What a chart's children add to its options: marks, guides, and (from
 * layout elements) its panels; and elements it renders (`<Anchor>`'s), with
 * `chart`, its chart once made.
 */
export interface Parts {
  marks: ChartMark[];
  guides: GuideOptions[];
  panels?: Panels | undefined;
  rendered: ReactElement[];
  chart: RefObject<HercegChart | null>;
}

/**
 * What a <Panel> or an <Inset> gives the elements inside it (see
 * layout.tsx): its panel's id, and their props in it, refused where a
 * `panel` of their own names another.
 */
export interface Placing {
  readonly panel: string;
  props(type: unknown, props: object): object;
}

/**
 * An element that adds to its chart's options as it says (layout and guide
 * elements); mark elements add their mark.
 */
export interface PartElement<P> {
  (props: P): null;
  displayName: string;
  /**
   * Adds what the element's props describe, as `placing` says inside a
   * panel; `key` is its key after its fragments' keys, for what it renders.
   */
  addTo: (props: P, parts: Parts, placing: Placing | undefined, key: string) => void;
}

/**
 * Adds what `children` describe to `parts`, marks and guides as `placing`
 * says inside a panel; `scope`: the keys of the fragments they are in, each
 * ending in ":" (which `Children.toArray`'s keys never have before a ".").
 */
export function collect(children: ReactNode, parts: Parts, placing?: Placing, scope = ""): Parts {
  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) continue;
    const props = child.props as { children?: ReactNode };
    if (child.type === Fragment) {
      collect(props.children, parts, placing, `${scope}${child.key}:`);
      continue;
    }
    const element = child.type as Partial<PartElement<unknown>>;
    if (typeof element.addTo === "function") {
      element.addTo(child.props, parts, placing, scope + child.key);
      continue;
    }
    const build = markBuilder(child.type);
    if (!build)
      throw new Error(
        "<Chart> children must be mark elements such as <Line> or <Rule>, not components wrapping them: call a function that returns marks, or pass marks={...}",
      );
    parts.marks.push(
      build(placing ? placing.props(child.type, child.props as object) : child.props),
    );
  }
  return parts;
}

/**
 * Same mark when the spec and the tables are unchanged, so caches survive
 * re-renders: every built-in mark's spec and tables describe it. <Custom>
 * elements' marks are the same while their props but `draw` and
 * `pointText` are; other custom marks only as themselves.
 */
function sameMark(a: ChartMark, b: ChartMark): boolean {
  if (a === b) return true;
  if (a.constructor !== b.constructor) return false;
  if (a.spec.type === "custom") {
    const key = heldCustoms.get(a)?.key;
    return key !== undefined && key === heldCustoms.get(b)?.key;
  }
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
 * Gives the <Custom> mark kept in an element's place (`kept`) the `draw` and
 * `pointText` the element was rendered with now (`built`'s), drawing it
 * again if they changed. Called as React commits, so a render it discards
 * installs nothing.
 */
function install(built: ChartMark, kept: ChartMark): void {
  const from = heldCustoms.get(built);
  const into = heldCustoms.get(kept);
  if (!from || !into || from === into) return;
  if (into.draw === from.draw && into.pointText === from.pointText) return;
  // Their keys are the same: the marks are.
  Object.assign(into, from);
  (kept as CustomMark).redraw();
}

/** The table a rule or region at thresholds names: itself, which specs name only by its name. */
const thresholdsTable = (mark: ChartMark) =>
  (mark as { thresholds?: AtThresholds }).thresholds?.table;

type Options = Omit<ChartUpdate, "marks">;

/** The state options, which change the chart's state alone when only they change. */
const STATES = ["selection", "viewport", "visibility", "drillRoot"] as const;

/** The options but the state options, as `canonical` writes them. */
function settingsKey(options: Options): string {
  const { selection: _s, viewport: _v, visibility: _vi, drillRoot: _d, ...settings } = options;
  return canonical(settings);
}

/** What an inspection is made on (`basisOf`). */
interface Basis {
  marks: readonly ChartMark[];
  versions: string;
}

/**
 * What an inspection of `marks` is made on: the marks, the versions of the
 * tables they read, and the revisions of the row views they show. Its rows
 * name rows of those as they were.
 */
const basisOf = (marks: readonly ChartMark[]): Basis => ({
  marks,
  versions: marks
    .map((mark) => [viewOf(mark)?.revision, ...tablesOf(mark).map((table) => table.version)])
    .join(";"),
});

/** Whether an inspection made on `basis` is of `marks`: the same marks, their data unchanged since. */
function holds(basis: Basis, marks: readonly ChartMark[]): boolean {
  return (
    marks.length === basis.marks.length &&
    marks.every((mark, i) => sameMark(mark, basis.marks[i]!)) &&
    basisOf(marks).versions === basis.versions
  );
}

/** What the tooltip is at, what that was made on, and the element its content renders in. */
interface Shown {
  inspection: Inspection;
  basis: Basis;
  host: HTMLElement;
}

/**
 * The tooltip's content, rendered into the chart's box through a portal.
 * Its state is its own, so a tooltip that moves re-renders only this.
 * Content is rendered only of an inspection of the marks rendered now
 * (`marks`), as their tables are: once they change, nothing until the
 * chart inspects them again.
 */
function TooltipContent({
  shows,
  render,
  marks,
}: {
  shows: RefObject<((shown: Shown | null) => void) | null>;
  render: (inspection: Inspection) => ReactNode;
  marks: readonly ChartMark[];
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  useLayoutEffect(() => {
    shows.current = setShown;
    return () => {
      shows.current = null;
    };
  }, [shows]);
  return shown && holds(shown.basis, marks) && createPortal(render(shown.inspection), shown.host);
}

/**
 * The chart's `renderTooltip` for a `renderTooltip` prop: it hands what the
 * tooltip is at to `TooltipContent`, and the chart one element to show, or
 * nothing, for the built-in content, where the prop gives none. `version`
 * changes when a new prop would answer that differently for what the chart
 * last asked about, so the chart asks again. `shown()` is what the chart
 * shows, which inspections are made on.
 */
function useTooltip(
  render: ((inspection: Inspection) => ReactNode) | undefined,
  marks: readonly ChartMark[],
  shown: () => readonly ChartMark[],
) {
  const shows = useRef<((shown: Shown | null) => void) | null>(null);
  const latest = useRef(render);
  const asked = useRef<{ inspection: Inspection; basis: Basis; empty: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again of a new renderer, not of new marks, which the chart inspects again
  useLayoutEffect(() => {
    latest.current = render;
    const last = asked.current;
    if (
      render &&
      last &&
      holds(last.basis, marks) &&
      (render(last.inspection) == null) !== last.empty
    )
      setVersion((version) => version + 1);
  }, [render]);
  const rendered = render !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is a new renderer, which the chart asks again
  const option = useMemo<RenderTooltip | undefined>(() => {
    if (!rendered) return undefined;
    let host: HTMLElement | undefined;
    return (inspection) => {
      const basis = basisOf(shown());
      const empty = latest.current?.(inspection) == null;
      asked.current = { inspection, basis, empty };
      if (empty) {
        shows.current?.(null);
        return null;
      }
      host ??= document.createElement("div");
      shows.current?.({ inspection, basis, host });
      return host;
    };
  }, [rendered, version]);
  return { shows, option, version };
}

interface Applied {
  marks: readonly ChartMark[];
  options: Options;
  /** The options but the state options (`settingsKey`). */
  key: string;
  /** The chart refused them, showing what it had. */
  declined?: boolean;
}

/**
 * What the chart reports of what keeps it from drawing: `report`, a stable
 * `onError` for the chart (so the options compare equal across renders),
 * calls the latest `onError` and with errorMode "throw" throws it in
 * render; `show` says why mark elements were refused, over the chart (or
 * in its place before there is one), until marks are built again.
 */
function useFailures(
  onError: ((error: ChartError) => void) | undefined,
  mode: ChartProps["errorMode"],
  setThrown: (error: ChartError) => void,
) {
  const latest = useRef({ onError, mode });
  useLayoutEffect(() => {
    latest.current = { onError, mode };
  });
  const failure = useRef<{ element: HTMLElement; message: string } | null>(null);
  return useMemo(() => {
    const report = (error: ChartError) => {
      latest.current.onError?.(error);
      if (error.fatal && latest.current.mode === "throw") setThrown(error);
    };
    const show = (
      refused: ChartError | undefined,
      chart: HercegChart | null,
      container: HTMLElement,
      size: { width?: number | undefined; height?: number | undefined },
    ) => {
      const shown = failure.current;
      if (shown && shown.message === refused?.message) return;
      shown?.element.remove();
      failure.current = null;
      if (!refused) return;
      const element = chart
        ? showFailure(chart.root, refused, true)
        : showFailure(container, refused, false, {
            width: size.width ?? (container.getBoundingClientRect().width || 640),
            height: size.height ?? (container.getBoundingClientRect().height || 320),
          });
      failure.current = { element, message: refused.message };
      latest.current.onError?.(refused);
    };
    return { report, show };
  }, [setThrown]);
}

/**
 * A herceg chart. Props are applied with `chart.update` when they change;
 * data changes made on a table (append, replace, reset) re-render the chart
 * directly, without re-rendering React.
 *
 * ```tsx
 * <Chart title="Latency" y={{ title: "ms" }}>
 *   <Line data={metrics} x="time" y={["p50", "p99"]} />
 *   <Rule y={250} label="SLO" />
 * </Chart>
 * ```
 */
export function Chart({
  marks: markProp,
  children,
  className,
  style,
  ref,
  initial,
  hostAttrs,
  onViewport,
  onEdge,
  onSelect,
  onHover,
  onClick,
  onContextMenu,
  onRowSelection,
  onCamera,
  onDrill,
  onItemMove,
  onPin,
  onVisibility,
  onRender,
  onError,
  renderTooltip,
  ...rest
}: ChartProps) {
  // The chart's options and its element's attributes; other props are refused.
  const split = chartProps(rest);
  const props = split.options as Options;
  const container = useRef<HTMLDivElement>(null);
  // The server's markup, as the first render found it: shown in a host of
  // its own until the chart takes it over, which only the first mount does.
  const [snapshot] = useState(initial);
  if (snapshot && typeof snapshot.hydrate !== "function")
    throw new TypeError(
      "Chart initial: expected hydration(snapshot), from herceg, of what renderToSnapshot wrote; pass the snapshot through it",
    );
  const html = useMemo(() => snapshot && { __html: snapshot.snapshot.html }, [snapshot]);
  const host = useRef<HTMLDivElement>(null);
  const hydrated = useRef(false);
  const chart = useRef<HercegChart | null>(null);
  /** What the chart shows, to skip updates when a re-render changed nothing. */
  const applied = useRef<Applied | null>(null);
  // With errorMode "throw", what keeps the chart from drawing is thrown here,
  // where an error boundary catches it, however late it came.
  const [thrown, setThrown] = useState<ChartError | null>(null);
  if (thrown) throw thrown;
  const failing = useFailures(onError, props.errorMode, setThrown);
  // Mark elements refused (an unknown field) leave the chart as it was, saying why.
  let marks: ChartMark[] = applied.current?.marks.slice() ?? [];
  let refused: ChartError | undefined;
  let made: Partial<Pick<Options, "panels" | "guides">> = {};
  const parts: Parts = { marks: [], guides: [], rendered: [], chart };
  try {
    if (split.refused) throw split.refused;
    collect(children, parts);
    marks = [...(markProp ?? []), ...parts.marks];
    if (parts.panels && props.panels)
      throw new Error(
        "<Chart> panels: layout elements among its children place its panels; drop panels, or the layout elements",
      );
    made = {
      ...(parts.panels && { panels: parts.panels }),
      ...(parts.guides.length > 0 && { guides: [...(props.guides ?? []), ...parts.guides] }),
    };
  } catch (error) {
    if (props.errorMode === "throw") throw error;
    refused = chartError(error, "validate");
  }
  const tooltip = useTooltip(renderTooltip, marks, () => applied.current?.marks ?? []);
  const shown: Options = { ...props, ...made, onError: failing.report };
  const options: Options = tooltip.option ? { ...shown, renderTooltip: tooltip.option } : shown;
  // The tooltip's renderer is new when its version is: canonical JSON
  // compares functions by identity.
  const optionsKey = settingsKey(options);

  // The chart is created once its marks are; later prop changes go through update().
  const create = () => {
    // Options given as undefined take their defaults, as if left out.
    const given = Object.entries(options).filter(([, value]) => value !== undefined);
    const config = {
      ...(Object.fromEntries(given) as Omit<ChartOptions, "marks">),
      marks,
    };
    // A second mount (React's strict mode) finds the markup taken: it mounts afresh.
    const created =
      snapshot && !hydrated.current
        ? snapshot.hydrate(host.current!, config)
        : createChart(host.current ?? container.current!, config);
    hydrated.current = true;
    chart.current = created;
    applied.current = { marks, options, key: optionsKey };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: created on mount, destroyed on unmount
  useLayoutEffect(() => {
    if (!refused) create();
    return () => {
      chart.current?.destroy();
      chart.current = null;
      applied.current = null;
    };
  }, []);
  // Marks refused at mount, fixed: the chart is made now, before the ref and
  // handlers below follow it (and parents' layout effects see it).
  useLayoutEffect(() => {
    if (!refused && !chart.current) create();
  });

  useChartEvent(chart, "viewport", onViewport);
  useChartEvent(chart, "edge", onEdge);
  useChartEvent(chart, "select", onSelect);
  useChartEvent(chart, "hover", onHover);
  useChartEvent(chart, "click", onClick);
  useChartEvent(chart, "contextMenu", onContextMenu);
  useChartEvent(chart, "rowSelection", onRowSelection);
  useChartEvent(chart, "camera", onCamera);
  useChartEvent(chart, "drill", onDrill);
  useChartEvent(chart, "itemMove", onItemMove);
  useChartEvent(chart, "pin", onPin);
  useChartEvent(chart, "visibility", onVisibility);
  const render = useChartEvent(chart, "render", onRender);

  // Each commit: the chart may be made in this one's layout effects, above.
  useImperativeHandle<HercegChart | null, HercegChart | null>(ref, () => chart.current);

  // The chart drew its first frame as it was created, before handlers
  // subscribed: `onRender` hears of it once the ref is set, once per chart,
  // with the revision it drew. A first frame still waiting (for code it
  // loads) reports itself when drawn.
  const told = useRef<HercegChart | null>(null);
  useLayoutEffect(() => {
    const created = chart.current;
    if (!created || told.current === created) return;
    told.current = created;
    const revision = created.drawnRevision;
    if (revision !== undefined) render.current?.({ revision });
  });

  // A layout effect, so parents' layout effects and refs see the new props;
  // after the handlers' own, so events an update emits reach the latest.
  useLayoutEffect(() => {
    failing.show(refused, chart.current, container.current!, props);
    if (refused) return;
    const last = applied.current;
    if (!chart.current || !last) return;
    // Unchanged marks keep their identity, so their caches survive.
    const next = marks.map((mark, i) => {
      const previous = last.marks[i];
      return previous && sameMark(mark, previous) ? previous : mark;
    });
    // <Custom> marks kept call what this render gave, once the chart takes
    // it: options it refuses leave it as it was.
    const installed = () => {
      marks.forEach((mark, i) => {
        install(mark, next[i]!);
      });
    };
    const sameMarks =
      next.length === last.marks.length && next.every((mark, i) => mark === last.marks[i]);
    // State options changing alone change the chart's state alone.
    const states = STATES.filter((key) => canonical(options[key]) !== canonical(last.options[key]));
    if (sameMarks && optionsKey === last.key) {
      applied.current = { ...last, options };
      if (states.length > 0)
        chart.current.update(Object.fromEntries(states.map((key) => [key, options[key]])));
      if (!last.declined) installed();
      return;
    }
    // Props are the whole configuration: options no longer passed go back
    // to their defaults rather than keeping their previous values.
    const cleared = Object.keys(last.options).filter((key) => !(key in options));
    const reset = Object.fromEntries(cleared.map((key) => [key, undefined]));
    const now: Applied = { marks: next, options, key: optionsKey };
    applied.current = now;
    if (chart.current.update({ ...reset, ...options, marks: next })) installed();
    else now.declined = true;
  });

  return (
    <>
      <div
        {...hostAttrs}
        {...split.attributes}
        ref={container}
        className={className}
        style={{ width: options.width ?? "100%", height: options.height ?? 320, ...style }}
      >
        {html && (
          <div
            ref={host}
            style={{ width: "100%", height: "100%" }}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: herceg's own markup, its text escaped (`initial` comes from renderToSnapshot, never from users)
            dangerouslySetInnerHTML={html}
          />
        )}
      </div>
      {renderTooltip && (
        <TooltipContent shows={tooltip.shows} render={renderTooltip} marks={marks} />
      )}
      {parts.rendered}
    </>
  );
}
