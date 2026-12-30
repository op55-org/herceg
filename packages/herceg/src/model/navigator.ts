// The range navigator: a strip under the plots drawing the chart's marks
// over the whole x domain, with a window showing the x range in view. A
// chart's `navigator` option holds a Navigator, made by `rangeNavigator`;
// charts without one never load this module. The strip is a panel of the
// scene but not one of the model's views, so tooltips, the keyboard, and
// viewports never see it, and every renderer draws it. In charts with
// facets or subplots, one strip under all the panels draws the marks of
// the panels sharing an x scale (the one every panel shares, or that of
// the navigator's `panel`) and moves its range. In the browser, sliders
// over the strip (dom/navigator.ts) move the window; they load on demand.

import type { NumericArray } from "../data/column.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { plainLabels } from "../draw/labels.ts";
import { escapeXml, n } from "../draw/markup.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import type { PanelDrawing } from "../layout/placer.ts";
import { mapValue } from "../lod/m4.ts";
import { Polyline } from "../lod/polyline.ts";
import type { BarMark } from "../marks/bar.ts";
import { isLayoutMark, tablesOf, viewOf } from "../marks/layout-mark.ts";
import type { Frame, Mark } from "../marks/mark.ts";
import { offAxis, standsOn } from "../marks/row-bindings.ts";
import { rowOf, type Series, visibleRange } from "../marks/series.ts";
import { domainExtent, unionExtent } from "../marks/trace.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { GridBatch } from "../scene/paint.ts";
import {
  type Drawing,
  type Geometry,
  type Panel,
  type PathShape,
  type PointGeometry,
  type Rect,
  type ShapesGeometry,
  strokeReach,
  type TextGeometry,
} from "../scene/scene.ts";
import type { NavigatorSpec } from "../spec/spec.ts";
import type { Halo } from "../spec/style.ts";
import { surface, type Theme } from "../theme.ts";
import {
  type AxisContext,
  type AxisPlan,
  createScale,
  loneInstant,
  planAxis,
  usableDomain,
  valueDomain,
} from "./axis.ts";
import type { CompiledFeatures } from "./features.ts";
import type { InspectedMark, Inspector, MarkSeries } from "./inspect.ts";
import type { Say } from "./messages.ts";
import type { ChartConfig, ChartModel, DrawnAxes, RangeSource } from "./model.ts";
import { overviewBars } from "./navigator-bars.ts";
import { domainEnds } from "./scales.ts";

/** The strip's height when the options give none, in CSS pixels. */
const HEIGHT = 40;
/** The least height the options may give. */
const MIN_HEIGHT = 16;
/** Room between the x axis' labels (or the plot) and the strip. */
const GAP = 10;
/** The least height the plots keep beside a strip; charts shorter than that have none. */
const MIN_PLOT = 30;
/** Room under the strip. */
const BOTTOM = 2;
/** Room inside the strip above and below what it draws. */
const PAD = 3;
/** Marks the strip draws by default, and the only ones it can. */
const DRAWN = new Set(["line", "area", "point", "bar", "candlestick"]);
/** The scene's key for the strip's panel, unless a panel of the chart's has it (see `panel`). */
export const NAVIGATOR_PANEL = "navigator";

/**
 * How the model plans the x axis of the strip's x scale along a plot
 * `width` pixels wide from `start`, over `domain`, found as `source` says:
 * rounded and given room for glyphs when fitted, as an unzoomed axis is; a
 * range drawn already chose its ticks `within` its view.
 */
export type XPlan = (
  start: number,
  width: number,
  domain: [number, number],
  source: RangeSource,
  within?: readonly [number, number],
) => AxisPlan;

/** What the browser's sliders read of the strip the last scene drew. */
export interface DrawnStrip {
  /** The strip, in CSS pixels from the chart's top left corner. */
  plot: Rect;
  /** Maps values over the whole x domain (or a view reaching past it) to the strip. */
  rail: PositionScale;
  /** The x range the plots show, ascending: the strip's window. */
  shown: readonly [number, number];
  /**
   * The view (as `setViewport` takes it) the plots show as `range`,
   * ascending: the range without the padding x's settings give.
   */
  view(range: readonly [number, number]): [number, number];
  /**
   * The keys of the panels whose x range the window shows, which values
   * are formatted for as the first one's x axis formats them.
   */
  panels: readonly string[];
  /** The panel whose x range it moves (`NavigatorSpec.panel`); undefined for the one every panel shares. */
  target: string | undefined;
}

/** A panel of the scene as the strip reads it: its marks there, its frames, and its axes. */
export interface StripSource {
  readonly key: string;
  /** Its place among the scene's panels, whose settings it reads. */
  readonly index: number;
  readonly axes: DrawnAxes;
  /** The instance of y the panel shares, whether or not it draws along y. */
  readonly yGroup: string;
  readonly inspector: Inspector;
}

/** The frame a mark was drawn with in its panel, whose hidden series it leaves out. */
function drawnFrame(sources: readonly StripSource[], { at, entry }: Drawn): Frame {
  return entry.frame ?? sources[at]!.inspector.frame;
}

/** A mark the strip draws as panel `at` of its sources draws it. */
interface Drawn {
  at: number;
  entry: InspectedMark;
}

/** A chart's model, as the strip reads it. */
interface Owner {
  readonly config: ChartConfig;
  /** How large what is pressed should be (`ChartModel.touch`), as of the last scene. */
  readonly touch: number;
  readonly say: Say;
  /** The last scene's panels: a new list for each scene. */
  panels(): readonly object[];
}

/**
 * Makes the sliders of a chart (dom/navigator.ts), which read its strip as
 * last drawn, undefined once it has none, how large a finger needs them
 * (0 for a mouse), and what writes the chart's words.
 */
export type MakeControls<C> = (
  chart: C,
  strip: () => DrawnStrip | undefined,
  touch: () => number,
  say: () => Say,
) => {
  dispose(): void;
};

/** The sliders of a mounted chart, and the code they wait for. */
export interface NavigatorControls {
  /** Pending until the sliders' code has loaded; it rejects if that failed. */
  readonly loading: Promise<void> | undefined;
  dispose(): undefined;
}

/** What a chart keeps for its strip between scenes. */
interface StripState {
  /** What the cached overview was drawn for, and the overview. */
  key: string;
  config: ChartConfig | undefined;
  theme: Theme | undefined;
  /** What colors were read by: readings change when the page's do. */
  paint: Frame["paint"] | undefined;
  measure: Frame["measure"] | undefined;
  overview: Geometry[];
  /** How far the overview's strokes reach past the places of its rows (scene.ts's `strokeReach`). */
  reach: number;
  labels: TextGeometry | undefined;
  grid: number[];
  /** Buffers the overview's marks draw into, by stage, panel, and series key, kept across scenes. */
  buffers: Map<string, Polyline | Float32Array | Float64Array | Uint8ClampedArray<ArrayBuffer>>;
  /** The strip the last scene that had one drew, and that scene's panels. */
  drawn: DrawnStrip | undefined;
  of: readonly object[] | undefined;
}

/** Each chart's strip, by the model drawing it. */
const states = new WeakMap<object, StripState>();

/**
 * A range navigator for a chart's `navigator` option: a strip under the plot
 * drawing the chart's marks over the whole x domain, with a window showing
 * the x range in view. Dragging the window pans, dragging its edges zooms,
 * dragging elsewhere in the strip shows the range dragged over, and a double
 * click shows everything; the window's edges and the window itself are
 * sliders for the keyboard. In charts with facets or subplots, the strip
 * goes under all the panels and moves the x range they share.
 *
 * ```ts
 * createChart(element, {
 *   marks: [line(prices, { x: "time", y: "close", id: "close" })],
 *   navigator: rangeNavigator({ height: 48 }),
 * });
 * ```
 */
export function rangeNavigator(options: NavigatorSpec = {}): Navigator {
  return new Navigator(options);
}

export class Navigator {
  /** The strip's height, at most a third of what the plot and the strip share. */
  readonly height: number;
  /** The ids of the marks the strip draws; undefined for every mark it can draw. */
  readonly marks: readonly string[] | undefined;
  /** The panel whose x scale's range it moves; undefined for the one every panel shares. */
  readonly target: string | undefined;
  readonly #spec: NavigatorSpec;

  constructor(options: NavigatorSpec = {}) {
    const { height = HEIGHT, marks, panel } = options;
    if (panel !== undefined && typeof panel !== "string")
      throw new TypeError("navigator panel: expected a panel's key: a facet value or a subplot id");
    if (!(typeof height === "number" && Number.isFinite(height) && height >= MIN_HEIGHT))
      throw new RangeError(
        `navigator height: expected at least ${MIN_HEIGHT} pixels; received ${String(height)}`,
      );
    if (marks !== undefined) {
      if (!Array.isArray(marks) || marks.some((id) => typeof id !== "string"))
        throw new TypeError("navigator marks: expected a list of mark ids");
      const repeated = marks.find((id, i) => marks.indexOf(id) !== i);
      if (repeated !== undefined)
        throw new TypeError(`navigator marks: "${repeated}" is listed twice`);
    }
    const { halo } = options;
    if (
      halo !== undefined &&
      halo !== "auto" &&
      halo !== false &&
      typeof (halo as { color?: unknown } | null)?.color !== "string"
    )
      throw new TypeError(
        'navigator halo: expected "auto", false, or an object with a color; use false to disable halos',
      );
    this.height = height;
    this.marks = marks && Object.freeze([...marks]);
    this.target = panel;
    this.#spec = {
      ...(options.height !== undefined && { height }),
      ...(options.halo !== undefined && { halo: options.halo }),
      ...(this.marks && { marks: this.marks }),
      ...(panel !== undefined && { panel }),
    };
  }

  /** The options as a spec holds them; adapters compare and serialize by them. */
  toJSON(): NavigatorSpec {
    return JSON.parse(JSON.stringify(this.#spec));
  }

  /** The last drawn window, for the chart's text alternative and its refresh key. */
  describe(model: ChartModel): string | undefined {
    const state = states.get(model);
    const strip = state?.of === model.panels() ? state?.drawn : undefined;
    if (!strip) return undefined;
    const format = model.formatsOf(undefined, strip.panels[0]).x;
    const [start, end] = strip.shown;
    const { say } = model;
    const range = say("range", "{start} to {end}", { start: format(start), end: format(end) });
    const panels = model.panels();
    return [
      say("navigatorSummary", "A range navigator shows the whole x range, with {range} in view.", {
        range,
      }),
      // Insets, and panels of x scales of their own, keep x ranges of their own.
      strip.target !== undefined && strip.panels.length < panels.length
        ? say("navigatorTarget", "It moves the x range of {list}.", {
            list: strip.panels
              .map((key) => panels.find((panel) => panel.key === key)?.label || key)
              .join(", "),
          })
        : panels.length > 1 &&
          say("navigatorPanels", "It moves the x range of {count} of {total} panels.", {
            count: strip.panels.length,
            total: panels.length,
          }),
    ]
      .filter(Boolean)
      .join(" ");
  }

  /**
   * Refuses what the strip cannot draw along: without a panel, panels with
   * x scales of their own; a subplot the chart lacks; layout marks,
   * category x axes, and marks placed along y among those it draws; and
   * named marks the chart lacks or the strip cannot draw.
   */
  check(marks: readonly Mark[], options: ChartConfig): void {
    const layout = options.marks.find(isLayoutMark);
    if (layout) throw new Error(`${layout.spec.type}: no x axis for a navigator; drop navigator`);
    const { facet, panels } = options;
    const target = this.target;
    const x = options.x?.scope;
    let drawn = marks;
    if (target === undefined) {
      // One window shows one x range, so every panel must share it, also
      // before data gives them more than one.
      if ((facet || panels) && x && x !== "chart")
        throw new Error(
          `navigator: needs one x scale shared by every panel, and x.scope is "${x}"; set x.scope to "chart", name the panel whose x it moves with panel, or drop navigator`,
        );
    } else if (panels) {
      const at = panels.list.findIndex(({ id }) => id === target);
      if (at < 0)
        throw new Error(
          `navigator panel: no panel "${target}"; name one of ${panels.list.map(({ id }) => JSON.stringify(id)).join(", ")}`,
        );
      // The strip draws the marks of the panels sharing that panel's x scale.
      const groups = panels.groupsOf(x ?? panels.scopes(options).x, "x");
      const ids = new Set(
        panels.list.flatMap(({ id }, i) => (groups[i] === groups[at] ? [id] : [])),
      );
      // Marks of every panel ("*") draw there too.
      drawn = marks.filter(({ spec }) => spec.panel === "*" || ids.has(spec.panel!));
    } else if (!facet)
      throw new Error(
        "navigator panel: the chart has one panel, without facets or subplots; drop panel",
      );
    for (const mark of drawn) {
      const { type } = mark.spec;
      if (mark.channelKind("x") === "category")
        throw new Error(`navigator: needs a number or time x axis; ${type} x holds categories`);
      if (mark.tooltip === "y")
        throw new Error(
          `navigator: moves along x, and ${type} marks place along y; drop navigator`,
        );
    }
    for (const id of this.marks ?? []) {
      const mark = marks.find((m) => m.spec.id === id);
      if (!mark) throw new Error(`navigator marks: no mark "${id}" in the chart`);
      if (!drawable(mark))
        throw new Error(
          `navigator marks: draws line, area, point, bar, and candlestick marks, not ${mark.spec.type} "${id}"`,
        );
      if (!stripPlaces(mark))
        throw new Error(
          `navigator marks: "${id}" places rows off the x axis or on a scale of the chart's own, which the strip has no place for; list another mark`,
        );
    }
  }

  /**
   * The room the strip takes at the bottom of a chart whose plots and strip
   * share `available` pixels of height: at most a third of them, less when
   * the plots would keep less than `least` pixels (and MIN_PLOT), as rows of
   * several panels must, and none when they would at its least height.
   */
  room(available: number, least = 0): number {
    const height = Math.min(
      Math.max(MIN_HEIGHT, Math.min(this.height, Math.floor(available / 3))),
      Math.floor(available - Math.max(MIN_PLOT, Math.ceil(least)) - GAP - BOTTOM),
    );
    return height >= MIN_HEIGHT ? GAP + height + BOTTOM : 0;
  }

  /**
   * The strip's panel for a scene of the chart `owner`, at the bottom of the
   * `room` pixels it took (see `room`), under the plots of the scene's
   * panels `views` drawing the x instance it moves (the navigator's
   * panel's, or the one every panel shares), whose marks it draws; none
   * while that panel is not drawn. The scene's x instances are `xKeys`,
   * their axes `contexts`, and `plans(h)` plans the `h`th over a domain as
   * its axis is planned, along a width.
   */
  panel(
    owner: Owner & { readonly height: number },
    views: readonly Omit<StripSource, "index">[],
    xKeys: readonly string[],
    plans: (h: number) => XPlan,
    contexts: readonly AxisContext[],
    room: number,
    lift: number,
  ): Panel | undefined {
    const { target } = this;
    const xOf = ({ axes }: Pick<StripSource, "axes">) => axes.get("x")!;
    const of = views.find(({ key }) => key === target);
    const xGroup = target === undefined ? "" : of && xOf(of).group;
    const h = xGroup === undefined ? -1 : xKeys.indexOf(xGroup);
    if (h < 0) return undefined;
    const plan = plans(h);
    const context = contexts[h]!;
    const sources = views.flatMap((view, index) =>
      xOf(view).group === xGroup ? [{ ...view, index }] : [],
    );
    let state = states.get(owner);
    if (!state) {
      state = {
        key: "",
        config: undefined,
        theme: undefined,
        paint: undefined,
        measure: undefined,
        overview: [],
        reach: 0,
        labels: undefined,
        grid: [],
        buffers: new Map(),
        drawn: undefined,
        of: undefined,
      };
      states.set(owner, state);
    }
    const { frame } = sources[0]!.inspector;
    const { theme } = frame;
    const plots = sources.map(({ inspector }) => inspector.frame.plot);
    const height = room - GAP - BOTTOM;
    // From the leftmost plot's left edge to the rightmost one's right edge,
    // across the gaps between columns.
    const x = Math.min(...plots.map((plot) => plot.x));
    const strip: Rect = {
      x,
      y: owner.height - lift - BOTTOM - height,
      width: Math.max(...plots.map((plot) => plot.x + plot.width)) - x,
      height,
    };
    const shown = ascending(frame.x.domain);
    const { rail, labeled } = railPlan(
      sources.flatMap(({ inspector }) => inspector.marks),
      (...args) => plan(x, ...args),
      Math.min(...plots.map((plot) => plot.width)),
      strip.width,
      context,
      shown,
      frame.features,
    );
    const { scale } = rail;
    const drawn = this.#drawnMarks(sources);
    const sets = [...new Set(drawn.map((d) => drawnFrame(sources, d).hidden))];
    const key = JSON.stringify([
      labeled,
      scale.type,
      scale.domain,
      scale.range,
      strip,
      frame.pixelRatio,
      // Facet values that come and go, and the y scales panels share.
      sources.map(({ key, yGroup, axes }) => [
        key,
        yGroup,
        ...Array.from(axes, ([scale, { group, plan }]) => [scale, group, plan.scale.type]),
      ]),
      // What each mark hides as drawn in its panel: the sets (most marks
      // share one), then which each mark draws with.
      sets.map((hidden) => [...hidden]),
      drawn.map((d) => sets.indexOf(drawnFrame(sources, d).hidden)),
      [...new Set(drawn.map(({ entry }) => entry.mark))].flatMap((mark) => [
        ...tablesOf(mark).map((table) => table.version),
        viewOf(mark)?.revision ?? -1,
        // A custom mark's `draw` changed (`redraw()`).
        mark.drawingRevision ?? -1,
      ]),
    ]);
    const same =
      key === state.key &&
      state.config === owner.config &&
      state.theme === theme &&
      state.paint === frame.paint &&
      state.measure === frame.measure;
    if (!same) {
      state.key = key;
      state.config = owner.config;
      state.theme = theme;
      state.paint = frame.paint;
      state.measure = frame.measure;
      state.overview = overview(drawn, sources, scale, strip, owner.config, context, state.buffers);
      state.reach = strokeReach(state.overview);
      ({ grid: state.grid, labels: state.labels } = labeled
        ? stripTicks(rail, strip, frame, this.#spec.halo)
        : { grid: [], labels: undefined });
    }
    // The view a range of the strip stands for, its axis's padding taken
    // off, as view-padding.ts's `unpadded` does: importing that here would
    // put it in a chunk of its own wherever the navigator loads lazily
    // (herceg/web), which the controller's chunk then waits for.
    const plotsX = xOf(sources[0]!).plan;
    const padding = plotsX.context?.padding;
    state.drawn = {
      plot: strip,
      rail: scale,
      shown,
      view: (range) =>
        padding && plotsX.padded !== undefined
          ? padding.unpad(range, plotsX.padded)
          : [range[0], range[1]],
      panels: sources.map(({ key }) => key),
      target: this.target,
    };
    state.of = owner.panels();
    const marks: Geometry[] = [...state.overview, frameShapes(strip, scale, shown, theme)];
    if (state.labels) marks.push(state.labels);
    // A key no panel has: renderers keep each panel's drawing by its key.
    let name = NAVIGATOR_PANEL;
    while (views.some((view) => view.key === name)) name += "~";
    const grids: GridBatch[] =
      state.grid.length > 0
        ? [{ key: "x", zIndex: -1, along: "x", at: state.grid, paint: theme.style.grid }]
        : [];
    // As the plots are cut (model.ts's plotCut): strokes on the overview's
    // fitted ends draw whole, along y only where x is fitted too.
    const ySet = sources.some(({ axes }) =>
      [...axes].some(
        ([axis, { plan }]) =>
          axis !== "x" && domainEnds(plan.context?.spec?.domain, "UTC") !== undefined,
      ),
    );
    const across = domainEnds(context.spec?.domain, "UTC") === undefined ? state.reach : 0;
    const along = ySet ? 0 : across;
    const clip = across > 0 && {
      x: strip.x - across,
      y: strip.y - along,
      width: strip.width + 2 * across,
      height: strip.height + 2 * along,
    };
    return { key: name, plot: strip, ...(clip && { clip }), grids, axes: [], marks };
  }

  /**
   * The marks the strip draws, with their series in each panel: in the
   * chart's order, and each mark's in the panels' order.
   */
  #drawnMarks(sources: readonly StripSource[]): Drawn[] {
    const ids = this.marks;
    return sources
      .flatMap(({ inspector }, at) =>
        inspector.marks
          .filter(({ mark }) =>
            ids ? ids.includes(mark.spec.id as string) : drawable(mark) && stripPlaces(mark),
          )
          .map((entry) => ({ at, entry })),
      )
      .sort((a, b) => a.entry.index - b.entry.index);
  }

  /**
   * The sliders over the strip of a mounted chart, `chart`, whose model is
   * `owner`: made by the module `load` loads, which the browser runtime
   * gives, as this module reaches no DOM. `current`, the chart's sliders so
   * far, are kept, so that focus stays on them as options change.
   */
  mount<C>(
    current: NavigatorControls | undefined,
    load: () => Promise<{ controls: MakeControls<C> }>,
    chart: C,
    owner: Owner,
  ): NavigatorControls {
    if (current) return current;
    // A scene without a strip (the chart too short for one) leaves none.
    const strip = () => {
      const state = states.get(owner);
      return owner.config.navigator && state?.of === owner.panels() ? state.drawn : undefined;
    };
    let made: { dispose(): void } | undefined;
    let disposed = false;
    const handle: { loading: Promise<void> | undefined; dispose(): undefined } = {
      loading: undefined,
      // The strip's overview goes too, as the model's buffers do when the
      // chart is destroyed.
      dispose() {
        disposed = true;
        made?.dispose();
        states.delete(owner);
        return undefined;
      },
    };
    handle.loading = load()
      .then(({ controls }) => {
        if (!disposed)
          made = controls(
            chart,
            strip,
            () => owner.touch,
            () => owner.say,
          );
      })
      .finally(() => {
        handle.loading = undefined;
      });
    return handle;
  }
}

/**
 * Whether the strip can place a mark's rows: x on the axis, and y on one
 * or in a frame (the strip's box), not on a scale of the chart's own.
 */
function stripPlaces(mark: Mark): boolean {
  return !offAxis(mark.bound, "x") && mark.bound?.y?.kind !== "scale";
}

/**
 * Marks the strip can draw: lines, areas, vertical bars, and candlesticks,
 * drawn along x, and points with number or time y values.
 */
function drawable(mark: Mark): boolean {
  const { type } = mark.spec;
  if (type === "point") return mark.channelKind("y") !== "category";
  return DRAWN.has(type) && mark.tooltip === "x";
}

function ascending(domain: readonly [number, number]): [number, number] {
  return domain[0] <= domain[1] ? [domain[0], domain[1]] : [domain[1], domain[0]];
}

/**
 * The strip's x axis, `width` pixels wide: the x domain of every mark in
 * every panel, unzoomed, planned as the plots' axis is when it shows
 * everything (over the `narrowest` plot, whose glyphs it gives room), and
 * widened to hold a view that reaches past it; and whether it has values to
 * label, as the plots' axis has only with data or a configured domain.
 */
function railPlan(
  marks: readonly MarkSeries[],
  plan: (
    width: number,
    domain: [number, number],
    source: RangeSource,
    within?: readonly [number, number],
  ) => AxisPlan,
  narrowest: number,
  width: number,
  context: AxisContext,
  shown: readonly [number, number],
  features: CompiledFeatures | undefined,
): { rail: AxisPlan; labeled: boolean } {
  const { type, spec, breaks, zone } = context;
  const log = type === "log";
  // As the model finds an unzoomed x domain: no mark is placed along y, so
  // every series counts but rows placed off x, and zero only when the axis
  // asks for it.
  let data = domainExtent(
    marks.map(({ mark, series, rows }) => [
      mark,
      offAxis(mark.bound, "x") ? undefined : mark.xExtent(series, log, breaks, rows, features),
    ]),
  );
  if (spec?.zero && !log) data = unionExtent([data, [0, 0]]);
  const ends = domainEnds(spec?.domain, zone);
  let domain = usableDomain(ends ?? data, type);
  if (breaks) domain = breaks.showing(domain, ends !== undefined);
  let full = plan(
    narrowest,
    domain,
    ends === undefined ? "fit" : "set",
    ends === undefined ? loneInstant(data, type) : undefined,
  );
  // A strip wider than the narrowest plot (under columns of panels) keeps
  // that domain, rounded and padded as the plots have it, with ticks for its
  // own width: planned again for the strip, a shown reset could fall short of it.
  const [d0, d1] = full.scale.domain;
  if (width !== narrowest) {
    const within = full.within;
    full = plan(width, [d0, d1], "drawn", within);
    // This is still the fitted rail, not a playing view. Keep its lone
    // instant when re-planning ticks over the strip's wider range.
    if (within && within[0] === within[1])
      full = planAxis(context, full.scale.domain, full.scale.range, full.count!, within);
  }
  const labeled = data !== undefined || ends !== undefined;
  const [lo, hi] = ascending(full.scale.domain);
  if (shown[0] >= lo && shown[1] <= hi) return { rail: full, labeled };
  const reach: [number, number] = [Math.min(lo, shown[0]), Math.max(hi, shown[1])];
  return { rail: plan(width, d0 > d1 ? [reach[1], reach[0]] : reach, "drawn"), labeled };
}

/**
 * The marks drawn small over the whole x domain into the strip: lines,
 * areas, bars, and candlesticks (dense lines, areas, and bars reduced per
 * pixel column), points as a sample of one per
 * pixel. Each panel's part of a mark is drawn apart, so facets' parts of a
 * series never join, with a y scale per y scale the panels have: one their
 * groups share, or each its own. A mark a panel draws whole that another
 * sharing that y scale drew already (a facet's repeated mark) is drawn
 * once. Buffers come from `buffers`, apart from the plots', by panel.
 */
function overview(
  drawn: readonly Drawn[],
  sources: readonly StripSource[],
  rail: PositionScale,
  strip: Rect,
  config: ChartConfig,
  context: AxisContext,
  buffers: StripState["buffers"],
): Geometry[] {
  const used = new Set<string>();
  const pooled = <T>(key: string, make: () => T, fits: (value: T) => boolean = () => true): T => {
    used.add(key);
    let value = buffers.get(key) as T | undefined;
    if (value === undefined || !fits(value)) {
      value = make();
      buffers.set(key, value as never);
    }
    return value;
  };
  const sized = <T extends { length: number }>(tag: string, make: (length: number) => T) => {
    return (seriesKey: string, stage: string, length: number): T =>
      pooled(
        `${stage}${tag}|${seriesKey}`,
        () => make(Math.max(16, Math.ceil(length * 1.5))),
        (buffer) => buffer.length >= length,
      );
  };
  const { frame } = sources[0]!.inspector;
  // Thin lines and square bars in the strip.
  const theme: Theme = {
    ...frame.theme,
    style: { ...frame.theme.style, line: { strokeWidth: 1 }, bar: { radius: 0 } },
  };
  const layout = config.facet ?? config.panels;
  // The y scale of a panel's marks on a value axis is its group's of that
  // axis, whose panels agree on its settings.
  const groupOf = (axis: string, at: number) => {
    const { axes, yGroup } = sources[at]!;
    return JSON.stringify([axis, axis === "y" ? yGroup : (axes.get(axis)?.group ?? "")]);
  };
  const groups = new Map<string, { y: PositionScale; seen: Set<Series> }>();
  const frameOf = (d: Drawn) => drawnFrame(sources, d);
  // The strip's labels keep apart as a panel's do, in groups of its own,
  // where a label gives way in a panel it shows (layout/placer.ts).
  const placed = sources.some(({ inspector }) => inspector.frame.placedGroups)
    ? (drawn.find((d) => d.entry.mark.placer)?.entry.mark.placer ?? frame.features?.placer)?.groups(
        drawn.map((d) => d.entry),
      )
    : undefined;
  const drawings: (PanelDrawing & { tag: string })[] = [];
  for (const drawnMark of drawn) {
    const { at, entry } = drawnMark;
    const { mark, series, index } = entry;
    const axis = scaleOfAxis(mark.spec.axis);
    const group = groupOf(axis, at);
    let found = groups.get(group);
    if (!found) {
      const { axes, inspector } = sources[at]!;
      // Each mark's series as its panel shows or hides them.
      const among = drawn.flatMap((other) =>
        groupOf(scaleOfAxis(other.entry.mark.spec.axis), other.at) === group
          ? [{ ...other.entry, hidden: frameOf(other).hidden }]
          : [],
      );
      const { type } = axes.get(axis)?.plan.scale ?? inspector.frame.y;
      const chart =
        axis === "y" || axis === "yRight"
          ? config[axis]
          : config.yAxes?.find(({ name }) => name === axis);
      const spec = layout ? layout.panelAxis(axis, sources[at]!.index, chart) : chart;
      found = {
        y: yScale(among, type, rail, strip, spec, context, frame.features),
        seen: new Set(),
      };
      groups.set(group, found);
    }
    // What another panel sharing the scale drew whole is drawn already.
    const { y, seen } = found;
    if (series.length > 0 && series.every((s) => seen.has(s))) continue;
    for (const s of series) seen.add(s);
    // Each panel's parts of marks draw into buffers of their own.
    const tag = at ? `~${at}` : "";
    // Hidden and grouped as its panel draws it.
    const drawnWith = frameOf(drawnMark);
    let own: Frame = {
      ...frame,
      hidden: drawnWith.hidden,
      groupSeries: drawnWith.groupSeries,
      x: rail,
      y,
      // The strip is the overview's plot and its chart, for rows placed in either frame.
      plot: strip,
      chart: strip,
      theme,
      clouds: false,
      keyed: false,
      placedGroups: placed,
      polyline: (key, stage) => pooled(`${stage}${tag}|${key}`, () => new Polyline()),
      floats: sized(tag, (length) => new Float32Array(length)),
      doubles: sized(tag, (length) => new Float64Array(length)),
      bytes: sized(tag, (length) => new Uint8ClampedArray(length)),
    };
    if (mark.bound) own = drawnWith.features?.frame(own, mark.bound) ?? own;
    const key = mark.spec.id ?? index;
    const geometry =
      mark.spec.type === "point"
        ? samplePoints(series, own)
        : mark.spec.type === "bar"
          ? overviewBars(mark as BarMark, series, own, key)
          : mark.geometry(series, own, key);
    drawings.push({ mark: key, of: mark, frame: own, rows: undefined, geometry, tag });
  }
  // Series labels are not drawn in the strip.
  if (placed)
    (drawings.find((d) => d.of.placer)?.of.placer ?? frame.features?.placer)?.(drawings, undefined);
  const out: Geometry[] = [];
  // A panel's geometry is kept by its key, which parts of one mark in
  // several panels share.
  for (const { geometry, tag } of drawings)
    out.push(...(tag ? geometry.map((part) => ({ ...part, key: `${part.key}${tag}` })) : geometry));
  for (const key of buffers.keys()) if (!used.has(key)) buffers.delete(key);
  return out;
}

/**
 * The strip's y scale for the marks on one side: their extent over the whole
 * x domain, or the axis' configured domain, from zero when it or a mark asks.
 */
function yScale(
  marks: readonly (InspectedMark & { readonly hidden: ReadonlySet<string> })[],
  plotType: PositionScale["type"],
  rail: PositionScale,
  strip: Rect,
  spec: ChartConfig["y"],
  x: AxisContext,
  features: CompiledFeatures | undefined,
): PositionScale {
  const type = plotType === "log" || plotType === "time" ? plotType : "linear";
  const log = type === "log";
  const [x0, x1] = ascending(rail.domain);
  let stands = false;
  const data = unionExtent(
    marks.map(({ mark, series, hidden }) => {
      const visible = series.filter((s) => !hidden.has(s.key));
      if (standsOn(mark, "y") && (visible.length > 0 || mark.seriesless)) stands = true;
      // Rows placed in the strip's box tell its y nothing.
      return offAxis(mark.bound, "y")
        ? undefined
        : mark.yExtent(visible, x0, x1, log, x.breaks, undefined, features);
    }),
  );
  const zero = (spec?.zero ?? stands) && !log && data;
  const ends = domainEnds(spec?.domain, x.zone);
  const domain = ends
    ? usableDomain(ends, type)
    : valueDomain(zero ? unionExtent([data, [0, 0]]) : data, type);
  const context: AxisContext = {
    type,
    spec,
    zone: x.zone,
    weekStart: x.weekStart,
    locale: x.locale,
  };
  return createScale(context, domain, [strip.y + strip.height - PAD, strip.y + PAD]);
}

/**
 * Points as a sample: of the points falling in each CSS pixel of the strip,
 * the first, so the strip draws at most as many points as it has pixels.
 */
function samplePoints(series: readonly Series[], frame: Frame): PointGeometry[] {
  const { plot, x, y } = frame;
  const columns = Math.ceil(plot.width);
  const rows = Math.ceil(plot.height);
  const xMap = x.mapping();
  const yMap = y.mapping();
  const [x0, x1] = ascending(x.domain);
  const [y0, y1] = ascending(y.domain);
  const right = plot.x + plot.width;
  const bottom = plot.y + plot.height;
  const out: PointGeometry[] = [];
  for (const s of series) {
    if (frame.hidden.has(s.key)) continue;
    const [start, end] = s.sorted ? visibleRange(s, x0, x1) : [0, s.length];
    const occupied = frame.bytes(s.key, "occupied", columns * rows);
    occupied.fill(0, 0, columns * rows);
    const coords = frame.floats(s.key, "point", Math.min(end - start, columns * rows) * 2);
    let count = 0;
    for (let k = start; k < end; k++) {
      const row = rowOf(s, k);
      const vx = (s.x as NumericArray)[row]!;
      const vy = s.y[row]!;
      if (!placeable(vx, xMap.log) || !placeable(vy, yMap.log) || x.breaks?.hides(vx)) continue;
      // Points in the domains are in the strip, those on its ends in its
      // last pixels, though rounding may map them a hair past.
      if (!(vx >= x0 && vx <= x1 && vy >= y0 && vy <= y1)) continue;
      const px = Math.min(right, Math.max(plot.x, mapValue(xMap, vx)));
      const py = Math.min(bottom, Math.max(plot.y, mapValue(yMap, vy)));
      const column = Math.min(columns - 1, Math.floor(px - plot.x));
      const line = Math.min(rows - 1, Math.floor(py - plot.y));
      const cell = line * columns + column;
      if (occupied[cell]) continue;
      occupied[cell] = 1;
      coords[count * 2] = px;
      coords[count * 2 + 1] = py;
      count++;
    }
    out.push({
      kind: "point",
      draw: sampleDrawing,
      key: s.key,
      fill: s.color,
      fillOpacity: 1,
      opaque: true,
      // As sampleDrawing draws them, for PDF, which draws points itself:
      // squares 1.5 pixels wide, as wide as symbols of this radius.
      radius: 1.5 / Math.sqrt(Math.PI),
      symbol: "square",
      coords,
      count,
    });
  }
  return out;
}

/**
 * Path data of the sampled points, a small square each, kept for the
 * geometry: the strip draws one overview while the window moves.
 */
const samplePaths = new WeakMap<PointGeometry, string>();

function samplePath(mark: PointGeometry): string {
  let d = samplePaths.get(mark);
  if (d === undefined) {
    d = "";
    const c = mark.coords;
    for (let i = 0; i < mark.count; i++)
      d += `M${n(c[i * 2]! - 0.75)} ${n(c[i * 2 + 1]! - 0.75)}h1.5v1.5h-1.5z`;
    samplePaths.set(mark, d);
  }
  return d;
}

/**
 * The strip's sampled points, as squares of 1.5 pixels: smaller code than
 * the point drawing's symbols, which charts drawing lines would otherwise
 * carry for their navigator. PDF draws them as the points they are.
 */
const sampleDrawing: Drawing<PointGeometry> = {
  size: (mark) => mark.count,
  elements: (mark) => [{ tag: "path", attributes: { d: samplePath(mark), fill: mark.fill } }],
  svg: (mark) => `<path d="${samplePath(mark)}" fill="${escapeXml(mark.fill)}"/>`,
  canvas(context, mark) {
    context.fillStyle = mark.fill;
    const c = mark.coords;
    for (let i = 0; i < mark.count; i++)
      context.fillRect(c[i * 2]! - 0.75, c[i * 2 + 1]! - 0.75, 1.5, 1.5);
  },
};

function placeable(value: number, log: boolean): boolean {
  return Number.isFinite(value) && (!log || value > 0);
}

/** Room between one of the strip's labels and the next tick, in pixels. */
const LABEL_ROOM = 16;

/**
 * The strip's ticks and their labels: every labelled tick (a log axis
 * leaves some blank), or every second, third, ..., so that each label fits
 * well before the next tick kept, each just right of its grid line near
 * the top; the last is left out when it would pass the end.
 */
function stripTicks(
  rail: AxisPlan,
  strip: Rect,
  frame: Frame,
  halo: Halo | undefined,
): { grid: number[]; labels: TextGeometry | undefined } {
  const { theme, measure } = frame;
  const font = `${theme.fontSize}px ${theme.font}`;
  // In screen order, which reversed axes run against.
  const ticks = rail.ticks
    .map((tick, i) => ({ at: rail.scale.map(tick), label: rail.labels[i]! }))
    .filter(({ at, label }) => label && at >= strip.x && at <= strip.x + strip.width)
    .sort((a, b) => a.at - b.at)
    .map((tick) => ({ ...tick, width: measure(tick.label, font) }));
  let every = 1;
  const fits = (k: number) =>
    ticks.every(
      ({ at, width }, i) =>
        i % k !== 0 || i + k >= ticks.length || at + width + LABEL_ROOM <= ticks[i + k]!.at,
    );
  while (every < ticks.length && !fits(every)) every++;
  const kept = ticks.filter((_, i) => i % every === 0);
  const grid = kept.map(({ at }) => at);
  const shown = kept.filter(({ at, width }) => at + 4 + width + 2 <= strip.x + strip.width);
  // Labels sit in the strip's top, and a strip too short for its text has none.
  const half = Math.ceil(theme.fontSize * 0.6);
  if (shown.length === 0 || strip.height < 2 * half + 4) return { grid, labels: undefined };
  const y = strip.y + half + 2;
  return {
    grid,
    labels: plainLabels(
      "navigator-labels",
      shown.map(({ at, label }) => ({ text: label, x: at + 4, y })),
      theme.muted,
      "start",
      // The strip is outside the plot, on the chart's surface.
      labelHalo(halo, { ...frame, surface: undefined }),
    ),
  };
}

/**
 * The strip's frame, the parts outside the window faded, the window's
 * outline, and a grip at each of its edges.
 */
function frameShapes(
  strip: Rect,
  rail: PositionScale,
  shown: readonly [number, number],
  theme: Theme,
): ShapesGeometry {
  const { x, y, width, height } = strip;
  const right = x + width;
  const ends = [rail.map(shown[0]), rail.map(shown[1])].map((px) =>
    Math.min(right, Math.max(x, px)),
  );
  const from = Math.min(...ends);
  const to = Math.max(...ends);
  const back = surface(theme);
  const rect = (x0: number, x1: number, y0 = y, y1 = y + height) =>
    `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`;
  const path = (d: string, fill: string, stroke?: string, opacity = 1): PathShape => ({
    d,
    fill,
    stroke,
    strokeWidth: stroke ? 1 : 0,
    opacity,
    dash: undefined,
  });
  const shapes: PathShape[] = [
    path(rect(x + 0.5, right - 0.5, y + 0.5, y + height - 0.5), "none", theme.grid),
  ];
  if (from > x) shapes.push(path(rect(x, from), back, undefined, 0.6));
  if (to < right) shapes.push(path(rect(to, right), back, undefined, 0.6));
  shapes.push(path(rect(from + 0.5, to - 0.5, y + 0.5, y + height - 0.5), "none", theme.axis));
  // Grips: a small bar at each edge, kept inside the strip.
  const grip = Math.min(18, Math.round(height * 0.5));
  const top = y + Math.round((height - grip) / 2);
  for (const edge of [from, to]) {
    const at = Math.min(right - 4, Math.max(x + 4, Math.round(edge)));
    shapes.push(path(rect(at - 3.5, at + 3.5, top + 0.5, top + grip - 0.5), back, theme.axis));
  }
  return {
    kind: "shapes",
    draw: shapesDrawing,
    key: "navigator-frame",
    shapes,
    font: `${theme.fontSize}px ${theme.font}`,
    fontSize: theme.fontSize,
  };
}
