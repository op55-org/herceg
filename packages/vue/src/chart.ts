import {
  type AtThresholds,
  type ChartError,
  type ChartEvents,
  type ChartListener,
  type ChartMark,
  type ChartOptions,
  type ChartSelection,
  type CustomMark,
  createChart,
  type DrillState,
  type GuideOptions,
  type Chart as HercegChart,
  type Hydration,
  type Inspection,
  type RenderTooltip,
  showFailure,
  type ViewportState,
  type VisibilityState,
} from "herceg";
import { chartError, chartProps, tablesOf, viewOf } from "herceg/internal";
import {
  defineComponent,
  h,
  mergeProps,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  type PropType,
  type ShallowRef,
  type SlotsType,
  shallowRef,
  Teleport,
  toRaw,
  type VNode,
  watch,
} from "vue";
import { canonical, heldCustoms, plain } from "./marks.ts";
import { collect, type Parts } from "./parts.ts";

/**
 * Options as props: the tooltip's content of your own is the `renderTooltip`
 * slot, and what keeps the chart from drawing the `error` event.
 */
type Options = Omit<ChartOptions, "marks" | "renderTooltip" | "onError" | "state">;
type Option<K extends keyof Options> = PropType<NonNullable<Options[K]>>;

/**
 * Chart options as props. Runtime types let `<Chart legend>` read as true,
 * and an absent boolean stays undefined so the chart's default applies.
 */
const optionProps = {
  title: [String, Object] as Option<"title">,
  description: String,
  omissionCaption: { type: Boolean, default: undefined },
  fields: [Object, Array] as Option<"fields">,
  width: Number,
  height: Number,
  x: Object as Option<"x">,
  y: Object as Option<"y">,
  yRight: Object as Option<"yRight">,
  yAxes: Array as Option<"yAxes">,
  scales: Object as Option<"scales">,
  guides: Array as Option<"guides">,
  facet: Object as Option<"facet">,
  panels: Object as Option<"panels">,
  legend: { type: [Boolean, Object] as Option<"legend">, default: undefined },
  padding: [Number, Object] as Option<"padding">,
  inspection: { type: [Boolean, Object] as Option<"inspection">, default: undefined },
  tooltip: { type: [Boolean, Object] as Option<"tooltip">, default: undefined },
  interaction: Object as Option<"interaction">,
  rowSelection: Object as Option<"rowSelection">,
  navigator: Object as Option<"navigator">,
  align: Object as Option<"align">,
  animation: { type: [Boolean, Object] as Option<"animation">, default: undefined },
  renderer: String as Option<"renderer">,
  theme: [String, Object] as Option<"theme">,
  locale: String,
  messages: Object as Option<"messages">,
  timeZone: String,
  weekStart: String as Option<"weekStart">,
  projection: [String, Object] as Option<"projection">,
  basemap: Object as Option<"basemap">,
  z: Object as Option<"z">,
  camera: Object as Option<"camera">,
  boxAspect: Array as unknown as Option<"boxAspect">,
  fonts: Object as Option<"fonts">,
  errorMode: String as Option<"errorMode">,
  // State options, set when their value changes; `v-model:selection` and
  // the others keep them in the application's state.
  selection: Object as PropType<ChartSelection | null>,
  viewport: Object as Option<"viewport">,
  visibility: Object as Option<"visibility">,
  drillRoot: [String, Array, Object] as PropType<DrillState>,
} satisfies { [K in keyof Options]-?: unknown };

/** The state options, which change the chart's state alone when only they change. */
const STATES = ["selection", "viewport", "visibility", "drillRoot"] as const;

const OPTION_KEYS = Object.keys(optionProps) as (keyof Options)[];
/** Every option unset, so options no longer passed go back to their defaults. */
const UNSET = Object.fromEntries(OPTION_KEYS.map((key) => [key, undefined]));

/**
 * Chart events, emitted as Vue events (`@select="..."`). Vue does not tell a
 * component which listeners it has, so the chart listens for every one of
 * these; input events are props instead (`onHover`, `onClick`,
 * `onContextMenu`), since listening for them makes the chart load picking.
 */
const emits = {
  /**
   * The view changed (zoom, pan, reset, sync): x, y, and right y ranges,
   * and those of `yAxes` by name, each null when not zoomed.
   */
  viewport: (_: ChartEvents["viewport"]) => true,
  /** The view came near an end of what `interaction.limits` allows, as to load more data. */
  edge: (_: ChartEvents["edge"]) => true,
  /**
   * The selection changed (a brush, `interaction.select`, `select`): what
   * it is (null when cleared), and its `phase`, "preview" while a brush
   * moves, then "commit" or "cancel".
   */
  select: (_: ChartEvents["select"]) => true,
  /** A channel `rowSelection` binds changed, by any chart or grid: what it holds now. */
  rowSelection: (_: ChartEvents["rowSelection"]) => true,
  /** A 3D chart's camera moved (dragged, zoomed, reset, keys, `setCamera`); once a frame at most. */
  camera: (_: ChartEvents["camera"]) => true,
  /** A treemap, sunburst, or tree was drilled into a node or back out: its key (null for the whole tree) and path. */
  drill: (_: ChartEvents["drill"]) => true,
  /**
   * A network's node was moved (dragged, keys, `setItemPosition`) or put
   * back (null), or a rule of `drag: true` moved: previews while dragged, a
   * commit where dropped, a cancel when given up.
   */
  itemMove: (_: ChartEvents["itemMove"]) => true,
  /** The tooltip was pinned (a click with `tooltip.pin`, `pin()`) or let go (null). */
  pin: (_: ChartEvents["pin"]) => true,
  /** Series or items were hidden or shown (legend, `setVisibility`): the keys now hidden. */
  visibility: (_: ChartEvents["visibility"]) => true,
  /** The chart drew a frame of its data: its panels and pixel mapping describe it, for overlays. */
  render: (_: ChartEvents["render"]) => true,
  /**
   * Something kept the chart from drawing: options or mark components it
   * refused, code it could not load, a frame that failed. With
   * `error-mode="inline"` (the default) the chart also shows it in its
   * place; with "throw", it is thrown in render, for `onErrorCaptured`.
   */
  error: (_: ChartError) => true,
  /** `v-model:selection`: the selection, as each change commits. */
  "update:selection": (_: ChartSelection | null) => true,
  /** `v-model:viewport`: the whole view, as it changes. */
  "update:viewport": (_: ViewportState) => true,
  /** `v-model:visibility`: what is hidden, as it changes. */
  "update:visibility": (_: VisibilityState) => true,
  /** `v-model:drill-root`: the trees' drill roots, as they change. */
  "update:drillRoot": (_: DrillState) => true,
};

/**
 * Same mark when the spec and the tables are unchanged, so caches survive
 * re-renders: every built-in mark's spec and tables describe it. <Custom>
 * components' marks are the same while their props but `draw` and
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
 * Gives the <Custom> mark kept in a component's place (`kept`) the `draw`
 * and `pointText` the component was rendered with now (`built`'s),
 * drawing it again if they changed.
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

/** What a render describes, and later what the chart shows. */
interface View {
  marks: readonly ChartMark[];
  options: Options & { renderTooltip?: RenderTooltip };
  /** The options but the state options, as `canonical` writes them. */
  key: string;
  /** The chart refused them, showing what it had. */
  declined?: boolean;
}

/** What the tooltip is at, what that was made on, and the element its content renders in. */
interface Shown {
  inspection: Inspection;
  basis: Basis;
  host: HTMLElement;
}

/**
 * The `renderTooltip` slot's content, teleported into the chart's tooltip
 * box. It reads what is shown itself, so a tooltip that moves re-renders
 * only this. Content is rendered only of an inspection of the marks
 * rendered now (`marks()`), as their tables are: once they change,
 * nothing until the chart inspects them again.
 */
const TooltipContent = defineComponent({
  props: {
    shown: { type: Object as PropType<ShallowRef<Shown | null>>, required: true },
    render: {
      type: Function as PropType<(props: { inspection: Inspection }) => VNode[]>,
      required: true,
    },
    marks: { type: Function as PropType<() => readonly ChartMark[]>, required: true },
  },
  setup(props) {
    return () => {
      const shown = props.shown.value;
      return (
        shown &&
        holds(shown.basis, props.marks()) &&
        h(Teleport, { to: shown.host }, props.render({ inspection: shown.inspection }))
      );
    };
  },
});

const px = (size: number | undefined) => (size === undefined ? undefined : `${size}px`);

/**
 * A herceg chart. Props are applied with `chart.update` when they change;
 * data changes made on a table (append, replace, reset) re-render the chart
 * directly, without re-rendering Vue.
 *
 * ```vue
 * <Chart title="Latency" :y="{ title: 'ms' }">
 *   <Line :data="metrics" x="time" :y="['p50', 'p99']" />
 *   <Rule :y="250" label="SLO" />
 * </Chart>
 * ```
 */
export const Chart = defineComponent({
  name: "HercegChart",
  // The chart's element takes `class`, `style`, `id`, `role`, `tabindex`,
  // `aria-*` and `data-*` attributes, and listeners (`@focus`); <Chart>
  // refuses others, as options the chart does not take.
  inheritAttrs: false,
  props: {
    ...optionProps,
    /** Marks built with herceg's functions; mark components in the slot are added after them. */
    marks: Array as PropType<readonly ChartMark[]>,
    /**
     * The chart rendered on the server (`renderToSnapshot`, or Python's
     * `to_snapshot`) from the same options, as `hydration(snapshot)`:
     * server and first client renders show its markup, which the chart then
     * takes over without drawing it again. Read when the chart mounts; later
     * values are not. A snapshot of another release, or markup it does not
     * describe, is an `error` ("load-failed"), and the chart mounts afresh
     * in its place; with errorMode "throw", it is thrown.
     */
    initial: Object as PropType<Hydration>,
    /**
     * Attributes of the chart's element other than `class`, `style`, `id`,
     * `role`, `tabindex`, `aria-*`, `data-*`, and listeners, which it
     * takes as they are: `:host-attrs="{ lang: 'sr' }"`.
     */
    hostAttrs: Object as PropType<Record<string, unknown>>,
    /**
     * The pointer moved, or what it or the keyboard cursor is on, or the
     * data the inspection reads there, changed (`@hover`). Pointer moves are
     * read before the frame draws, so what the handler changes in the
     * chart's tables or through its handle draws in it (the interaction
     * guide's "When hover is reported"). Input events are props, not
     * events, so that the chart knows whether they are listened to: only
     * then does it load what reads what input is on.
     */
    onHover: Function as PropType<ChartListener<"hover">>,
    /**
     * A plot, item, axis label, or legend entry was clicked, or Enter pressed
     * on the keyboard cursor: what it is on, the data the inspection reads
     * there, and with `rowSelection`, the rows it selected (`@click`).
     */
    onClick: Function as PropType<ChartListener<"click">>,
    /**
     * A secondary press (a right click, a long press): where, and what it is
     * on (`@context-menu`). Listened to, it also keeps the browser's own menu
     * off the plots.
     */
    onContextMenu: Function as PropType<ChartListener<"contextMenu">>,
  },
  emits,
  slots: Object as SlotsType<{
    /** Mark components such as <Line> and <Rule>, <Anchor>, guides (`@herceg/vue/guides`), and layout components (`@herceg/vue/layout`). */
    default?: () => VNode[];
    /**
     * The tooltip's content, in the chart's own box, which keeps its
     * placement, the crosshair, and the keyboard's announcements. Only the
     * content of what the tooltip is at renders, when that changes: never a
     * node per data point.
     */
    renderTooltip?: (props: { inspection: Inspection }) => VNode[];
  }>,
  expose: ["chart"],
  setup(props, { attrs, emit, slots }) {
    const container = shallowRef<HTMLDivElement | null>(null);
    // The server's markup, as setup found it: shown in a host of its own
    // until the chart takes it over.
    const snapshot = props.initial;
    if (snapshot && typeof snapshot.hydrate !== "function")
      throw new TypeError(
        "Chart initial: expected hydration(snapshot), from herceg, of what renderToSnapshot wrote; pass the snapshot through it",
      );
    const snapshotHost = shallowRef<HTMLDivElement | null>(null);
    /** The underlying chart, for imperative calls such as `setViewport` or `toSVG`; null until mounted. */
    const chart = shallowRef<HercegChart | null>(null);
    /** What the last render described, applied once Vue has patched the DOM. */
    let rendered: View | undefined;
    /** What the chart shows, to skip updates when a re-render changed nothing. */
    let applied: View | undefined;
    /** An error the last render met building marks or options. */
    let failure: { error: unknown } | undefined;
    /** What says why the last marks were refused, and of which error. */
    let refusal: { element: HTMLElement; message: string } | undefined;
    /** With errorMode "throw", what kept the chart from drawing, thrown in render. */
    const thrown = shallowRef<ChartError | null>(null);
    const onError = (error: ChartError) => {
      emit("error", error);
      if (error.fatal && props.errorMode === "throw") thrown.value = error;
    };
    /** What the tooltip is at, for `TooltipContent`. */
    const shown = shallowRef<Shown | null>(null);
    let host: HTMLElement | undefined;
    /** The chart's `renderTooltip` with the slot: it shows one element, which the slot renders in. */
    const renderTooltip: RenderTooltip = (inspection) => {
      host ??= document.createElement("div");
      shown.value = { inspection, basis: basisOf(applied?.marks ?? []), host };
      return host;
    };

    // Called during render, so Vue tracks what the props and the slot read.
    // What the slot renders (`<Anchor>`'s) goes into `anchors`.
    function describe(anchors: VNode[], options: Record<string, unknown>): View {
      const marks = (props.marks ?? []).map((mark) => toRaw(mark));
      const rendered = slots.renderTooltip !== undefined;
      const parts: Parts = { marks, guides: [], rendered: anchors, chart };
      collect(slots.default?.(), parts);
      if (parts.panels) {
        if (options.panels)
          throw new Error(
            "<Chart> panels: layout components in its slot place its panels; drop :panels, or the layout components",
          );
        options.panels = parts.panels;
      }
      if (parts.guides.length > 0)
        options.guides = [
          ...((options.guides as GuideOptions[] | undefined) ?? []),
          ...parts.guides,
        ];
      const settings = { ...options };
      for (const key of STATES) delete settings[key];
      return {
        marks: parts.marks,
        options: { ...(options as Options), ...(rendered && { renderTooltip }) },
        // The tooltip's renderer is the chart's own, calling the slot: the key
        // says whether there is one.
        key: `${canonical(settings)}${rendered ? " rendered tooltip" : ""}`,
      };
    }

    /**
     * Says why mark components were refused (with errorMode "inline"): over
     * the chart, or in its place before there is one; nothing once they are
     * built again.
     */
    function refuse(error: ChartError | undefined) {
      if (refusal && refusal.message === error?.message) return;
      refusal?.element.remove();
      refusal = undefined;
      if (!error) return;
      const box = container.value!.getBoundingClientRect();
      const element = chart.value
        ? showFailure(chart.value.root, error, true, undefined, props.messages)
        : showFailure(
            container.value!,
            error,
            false,
            {
              width: props.width ?? (box.width || 640),
              height: props.height ?? (box.height || 320),
            },
            props.messages,
          );
      refusal = { element, message: error.message };
      emit("error", error);
    }

    /** Listens for input of `type` while `listener()` gives a listener of it and there is a chart. */
    function listenWhile<K extends "hover" | "click" | "contextMenu">(
      type: K,
      listener: () => ChartListener<K> | undefined,
    ) {
      let stop: (() => void) | undefined;
      watch(
        () => (listener() ? chart.value : null),
        (heard) => {
          stop?.();
          stop = heard?.on(type, (event) => listener()?.(event));
        },
        // Listening from when the chart is made, before anything changes it.
        { flush: "sync" },
      );
    }
    listenWhile("hover", () => props.onHover);
    listenWhile("click", () => props.onClick);
    listenWhile("contextMenu", () => props.onContextMenu);

    /**
     * Emits `made`'s events. Apart from `sync`, whose variables these
     * listeners would keep as long as the chart: its first marks and options.
     */
    function emitting(made: HercegChart) {
      // Bindings hear of states as they commit; previews come as events.
      made.on("viewport", (event) => {
        emit("viewport", event);
        emit("update:viewport", event.state);
      });
      made.on("edge", (event) => emit("edge", event));
      made.on("select", (event) => {
        emit("select", event);
        if (event.phase === "commit") emit("update:selection", event.selection);
      });
      made.on("rowSelection", (event) => emit("rowSelection", event));
      made.on("camera", (event) => emit("camera", event));
      made.on("drill", (event) => {
        emit("drill", event);
        emit("update:drillRoot", event.state);
      });
      made.on("itemMove", (event) => emit("itemMove", event));
      made.on("pin", (event) => emit("pin", event));
      made.on("visibility", (event) => {
        emit("visibility", event);
        emit("update:visibility", event.state);
      });
      made.on("render", (event) => emit("render", event));
    }

    // Creates the chart, or brings it up to date with the last render.
    function sync() {
      if (failure) {
        if (props.errorMode === "throw") throw failure.error;
        refuse(chartError(failure.error, "validate"));
        return;
      }
      refuse(undefined);
      const next = rendered!;
      const last = applied;
      if (!chart.value || !last) {
        const config = { ...next.options, marks: next.marks, onError };
        const created = snapshot
          ? snapshot.hydrate(snapshotHost.value!, config)
          : createChart(container.value!, config);
        emitting(created);
        chart.value = created;
        applied = next;
        // The first frame was drawn as the chart was created, before it had
        // listeners; one still waiting (for code it loads) reports itself.
        const revision = created.drawnRevision;
        if (revision !== undefined) emit("render", { revision });
        return;
      }
      // Unchanged marks keep their identity, so their caches survive.
      const marks = next.marks.map((mark, i) => {
        const previous = last.marks[i];
        return previous && sameMark(mark, previous) ? previous : mark;
      });
      // <Custom> marks kept call what this render gave, once the chart takes
      // it: options it refuses leave it as it was.
      const installed = () => {
        next.marks.forEach((mark, i) => {
          install(mark, marks[i]!);
        });
      };
      const sameMarks =
        marks.length === last.marks.length && marks.every((mark, i) => mark === last.marks[i]);
      // State options changing alone change the chart's state alone.
      if (sameMarks && next.key === last.key) {
        const states = STATES.filter(
          (key) => canonical(next.options[key]) !== canonical(last.options[key]),
        );
        applied = { ...last, options: next.options };
        if (states.length > 0)
          chart.value.update(Object.fromEntries(states.map((key) => [key, next.options[key]])));
        if (!last.declined) installed();
        return;
      }
      // What the tooltip was at would keep the marks replaced, and their tables.
      if (!sameMarks) shown.value = null;
      // Props are the whole configuration: options no longer passed go back
      // to their defaults rather than keeping their previous values.
      const declined = !chart.value.update({
        ...UNSET,
        renderTooltip: undefined,
        ...next.options,
        marks,
        onError,
      });
      applied = { ...next, marks, declined };
      if (!declined) installed();
    }

    onMounted(sync);
    onUpdated(sync);
    onBeforeUnmount(() => {
      // Its input listeners stop first (`listenWhile`): a click listener that
      // stops asks the chart for a frame (its cursor may change), which a
      // destroyed one must not.
      const made = chart.value;
      chart.value = null;
      made?.destroy();
    });

    return {
      chart,
      /** The render function; kept in setup so only `chart` is exposed to template refs. */
      renderChart: () => {
        if (thrown.value) throw thrown.value;
        // Building marks throws on invalid props, such as an unknown field.
        // Thrown here, Vue would replace the container with a placeholder
        // and strand the chart in the old one, so the error is thrown again
        // from the mounted or updated hook, where Vue reports it as well.
        const anchors: VNode[] = [];
        // The options given, and the attributes of the chart's element; others are refused.
        const given: Record<string, unknown> = {};
        for (const key of OPTION_KEYS) if (props[key] !== undefined) given[key] = plain(props[key]);
        const { options, attributes, refused } = chartProps({ ...attrs, ...given });
        try {
          if (refused) throw refused;
          rendered = describe(anchors, options);
          failure = undefined;
        } catch (error) {
          failure = { error };
        }
        // The tooltip's content teleports out of this element; the chart is appended after.
        const content = slots.renderTooltip;
        return h(
          "div",
          mergeProps(
            {
              ref: container,
              style: { width: px(props.width) ?? "100%", height: px(props.height) ?? "320px" },
            },
            props.hostAttrs ?? {},
            attributes,
          ),
          [
            snapshot &&
              h("div", {
                ref: snapshotHost,
                style: { width: "100%", height: "100%" },
                innerHTML: snapshot.snapshot.html,
              }),
            content &&
              h(TooltipContent, {
                shown,
                render: content,
                // What the last render described, refused marks aside.
                marks: () => rendered?.marks ?? applied?.marks ?? [],
              }),
            ...anchors,
          ],
        );
      },
    };
  },
  render() {
    return this.renderChart();
  },
});
