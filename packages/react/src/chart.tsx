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
  type Chart as HercegChart,
  type Hydration,
  type Inspection,
  type RenderTooltip,
  showFailure,
} from "herceg";
import { chartError, chartProps, tablesOf, viewOf } from "herceg/internal";
import {
  type AriaAttributes,
  type CSSProperties,
  type DOMAttributes,
  type HTMLAttributes,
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
import { canonical, heldCustoms } from "./marks.tsx";
import { collect, type Parts } from "./parts.ts";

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
  /** Mark elements such as <Line> and <Rule>, <Anchor>, guides (`@herceg/react/guides`), and layout elements (`@herceg/react/layout`). */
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
  /** A treemap, sunburst, or tree was drilled into a node or back out: its key (null for the whole tree) and path. */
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

type Handlers = { [K in keyof ChartEvents]?: ChartListener<K> | undefined };

// What outlives a render (a cleanup, a listener, a function the chart is
// given) is made here, outside the component and its hooks: a closure made
// there keeps what every closure of that render reaches (its tables, its
// handlers) as long as itself.

/** Destroys the chart on unmount. */
const destroying =
  (chart: RefObject<HercegChart | null>, applied: RefObject<Applied | null>) => () => {
    chart.current?.destroy();
    chart.current = null;
    applied.current = null;
  };

/** Calls the handler `latest` has for `type`, if any. */
const relay =
  <K extends keyof ChartEvents>(latest: RefObject<Handlers>, type: K): ChartListener<K> =>
  (event) =>
    latest.current[type]?.(event);

/** Drops the handlers, which an event being told would still reach, and ends every subscription. */
const ending = (latest: RefObject<Handlers>, stops: Map<keyof ChartEvents, () => void>) => () => {
  latest.current = {};
  for (const stop of stops.values()) stop();
  stops.clear();
};

/**
 * Subscribes to each chart event while `handlers` has its handler. The
 * handler of the last committed render (`current`) is called, so passing a
 * new function each render does not resubscribe, and renders React discards
 * never take effect.
 */
function useChartEvents(
  chart: RefObject<HercegChart | null>,
  handlers: Handlers,
): RefObject<Handlers> {
  const latest = useRef(handlers);
  // What stops each event listened to: subscribed in the commit a handler
  // comes, or the chart is made (once refused marks are fixed).
  const [stops] = useState(() => new Map<keyof ChartEvents, () => void>());
  useLayoutEffect(() => {
    latest.current = handlers;
    const current = chart.current;
    if (!current) return;
    const listen = <K extends keyof ChartEvents>(type: K) => {
      if (handlers[type] === undefined) {
        stops.get(type)?.();
        stops.delete(type);
      } else if (!stops.has(type)) stops.set(type, current.on(type, relay(latest, type)));
    };
    for (const type of Object.keys(handlers) as (keyof ChartEvents)[]) listen(type);
  });
  // A destroyed chart lets go of its listeners, but what stops another of the
  // same event, which the application may keep, would still reach the handlers.
  useLayoutEffect(() => ending(latest, stops), [stops]);
  return latest;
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

type RenderContent = (inspection: Inspection) => ReactNode;

/** What the chart last asked the tooltip's content of, and whether there was none. */
interface Asked {
  inspection: Inspection;
  basis: Basis;
  empty: boolean;
}

/**
 * The chart's `renderTooltip`, calling the `renderTooltip` prop `latest`
 * holds of inspections of the marks `applied` says the chart shows.
 */
function tooltipOption(
  latest: RefObject<RenderContent | undefined>,
  applied: RefObject<Applied | null>,
  asked: RefObject<Asked | null>,
  shows: RefObject<((shown: Shown | null) => void) | null>,
): RenderTooltip {
  let host: HTMLElement | undefined;
  return (inspection) => {
    const basis = basisOf(applied.current?.marks ?? []);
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
}

/**
 * The chart's `renderTooltip` for a `renderTooltip` prop: it hands what the
 * tooltip is at to `TooltipContent`, and the chart one element to show, or
 * nothing, for the built-in content, where the prop gives none. `version`
 * changes when a new prop would answer that differently for what the chart
 * last asked about, so the chart asks again. `forget` lets go of what it
 * asked, once the chart is given other marks.
 */
function useTooltip(
  render: RenderContent | undefined,
  marks: readonly ChartMark[],
  applied: RefObject<Applied | null>,
) {
  const shows = useRef<((shown: Shown | null) => void) | null>(null);
  const latest = useRef(render);
  const asked = useRef<Asked | null>(null);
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
  const option = useMemo(
    () => (rendered ? tooltipOption(latest, applied, asked, shows) : undefined),
    [rendered, version],
  );
  const forget = () => {
    asked.current = null;
    shows.current?.(null);
  };
  return { shows, option, forget };
}

interface Applied {
  marks: readonly ChartMark[];
  options: Options;
  /** The options but the state options (`settingsKey`). */
  key: string;
  /** The chart refused them, showing what it had. */
  declined?: boolean;
}

/** What hears of errors, as the last committed render gave it. */
interface Reporting {
  onError: ((error: ChartError) => void) | undefined;
  mode: ChartProps["errorMode"];
}

/**
 * What the chart reports of what keeps it from drawing: `report`, a stable
 * `onError` for the chart (so the options compare equal across renders),
 * calls the latest `onError` and with errorMode "throw" throws it in
 * render; `show` says why mark elements were refused, over the chart (or
 * in its place before there is one), until marks are built again.
 */
function failures(latest: RefObject<Reporting>, setThrown: (error: ChartError) => void) {
  let failure: { element: HTMLElement; message: string } | undefined;
  const report = (error: ChartError) => {
    latest.current.onError?.(error);
    if (error.fatal && latest.current.mode === "throw") setThrown(error);
  };
  const show = (
    refused: ChartError | undefined,
    chart: HercegChart | null,
    container: HTMLElement,
    size: { width?: number | undefined; height?: number | undefined },
    messages: ChartOptions["messages"],
  ) => {
    if (failure && failure.message === refused?.message) return;
    failure?.element.remove();
    failure = undefined;
    if (!refused) return;
    const element = chart
      ? showFailure(chart.root, refused, true, undefined, messages)
      : showFailure(
          container,
          refused,
          false,
          {
            width: size.width ?? (container.getBoundingClientRect().width || 640),
            height: size.height ?? (container.getBoundingClientRect().height || 320),
          },
          messages,
        );
    failure = { element, message: refused.message };
    latest.current.onError?.(refused);
  };
  return { report, show };
}

/** The chart's `failures`, hearing the `onError` and error mode of the last committed render. */
function useFailures(
  onError: Reporting["onError"],
  mode: Reporting["mode"],
  setThrown: (error: ChartError) => void,
) {
  const latest = useRef<Reporting>({ onError, mode });
  useLayoutEffect(() => {
    latest.current = { onError, mode };
  });
  const [failing] = useState(() => failures(latest, setThrown));
  return failing;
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
  let marks = applied.current?.marks ?? [];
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
  const tooltip = useTooltip(renderTooltip, marks, applied);
  const options: Options = {
    ...props,
    ...made,
    onError: failing.report,
    ...(tooltip.option && { renderTooltip: tooltip.option }),
  };
  // The tooltip's renderer is new when its version is: canonical JSON
  // compares functions by identity.
  const optionsKey = settingsKey(options);

  // The chart is created once its marks are built, at mount or once they are
  // fixed, before the ref and handlers below follow it (and parents' layout
  // effects see it); later prop changes go through update().
  useLayoutEffect(() => {
    if (refused || chart.current) return;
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
  });

  const handlers = useChartEvents(chart, {
    viewport: onViewport,
    edge: onEdge,
    select: onSelect,
    hover: onHover,
    click: onClick,
    contextMenu: onContextMenu,
    rowSelection: onRowSelection,
    camera: onCamera,
    drill: onDrill,
    itemMove: onItemMove,
    pin: onPin,
    visibility: onVisibility,
    render: onRender,
  });
  // After the handlers' own cleanup: a click listener that stops asks the
  // chart for a frame (its cursor may change), which a destroyed one must not.
  useLayoutEffect(() => destroying(chart, applied), []);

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
    if (revision !== undefined) handlers.current.render?.({ revision });
  });

  // A layout effect, so parents' layout effects and refs see the new props;
  // after the handlers' own, so events an update emits reach the latest.
  useLayoutEffect(() => {
    failing.show(refused, chart.current, container.current!, props, props.messages);
    if (refused) return;
    const last = applied.current;
    // Made in this commit, the chart has what it rendered already.
    if (!chart.current || !last || last.options === options) return;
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
    if (sameMarks && optionsKey === last.key) {
      const states = STATES.filter(
        (key) => canonical(options[key]) !== canonical(last.options[key]),
      );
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
    if (!sameMarks) tooltip.forget();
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
