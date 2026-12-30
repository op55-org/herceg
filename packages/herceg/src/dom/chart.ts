// Browser runtime: mounts a chart into an element, renders through the
// shared scheduler, keeps its state (views, selections, hidden series, sync),
// and emits events to the application. Pointer, wheel, and keyboard input,
// and what they draw over the chart, are the interaction controller's
// (interaction.ts), which loads after the first frame; until then the chart
// keeps the input that arrives (`#gate`).
//
// Layers, bottom to top: a canvas for dense marks (only when used), the SVG
// layer (grid and marks when not on canvas, rules, axes, title), the pointer
// overlay's own SVG (once something draws there), the HTML legend, a
// visually hidden description, and the tooltip.

import type { RowView } from "../data/row-view.ts";
import { type Table, type TableChange, untold } from "../data/table.ts";
import { checkFonts, type PageFonts, USE_FONTS } from "../fonts/prepared.ts";
import type { Fonts } from "../fonts/registry.ts";
import type { Membership } from "../layout/align.ts";
import { fallingBack, type MeasureText, shapeOf } from "../layout/text.ts";
import { Polyline } from "../lod/polyline.ts";
import { monotonePolyline } from "../marks/curve.ts";
import { tablesOf, viewOf } from "../marks/layout-mark.ts";
import {
  type ChartMark,
  isPair,
  keepsKey,
  type Mark,
  referenceOf,
  seriesKey,
} from "../marks/mark.ts";
import { replaceMarks } from "../marks/replace.ts";
import { placeAt, rowOf, xAt } from "../marks/series.ts";
import type { DrillRoot } from "../marks/tree-data.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import { planAxis } from "../model/axis.ts";
import { axisGuide } from "../model/axis-guide.ts";
import { chartDescription, describeChart } from "../model/describe.ts";
import { LOADED as compilers, GUIDE_KIT } from "../model/guides.ts";
import type { PlaneViewChange } from "../model/item-views.ts";
import { type LegendMembers, legendMembers } from "../model/legend.ts";
import { sayIn } from "../model/messages.ts";
import {
  type ChartConfig,
  ChartModel,
  type DrawnAxis,
  type DrawnPanel,
  type Inspection,
  SCALES,
  type ViewChange,
  type Viewport,
  type ViewSet,
} from "../model/model.ts";
import type { NavigatorControls } from "../model/navigator.ts";
import { earliest } from "../model/nearest.ts";
import type { OmissionReport } from "../model/omissions.ts";
import type { RowLink, RowSelectionChange } from "../model/row-selection.ts";
import { isScaleName, textDates } from "../model/scales.ts";
import type { SelectionOwner } from "../model/selected-rows.ts";
import { titleText } from "../model/titles.ts";
import { verticalOf, viewKey, withY } from "../model/value-axes.ts";
import { viewReport } from "../model/view-report.ts";
import { CHART_NAMES } from "../options/names.ts";
import { type ChartCheck, REFUSAL, refuseMarks, refuseUnknown } from "../options/refuse.ts";
import { encodeInPage, loadLarge, paintCanvas } from "../render/canvas.ts";
import { EXPORT_FONTS, EXPORT_SCENE, type ExportsScene } from "../render/export-scene.ts";
import { checkSizing, renderSvg, type SvgSizing } from "../render/svg.ts";
import type { PositionScale } from "../scale/scale.ts";
import {
  type CloudPainter,
  type FaceGeometry,
  guidesOf,
  type PointGeometry,
  type Scene,
  tickLabelGap,
} from "../scene/scene.ts";
import type { MountedUnderlay } from "../scene/underlay.ts";
import { ChartError, type ChartErrorPhase, chartError } from "../spec/errors.ts";
import type { CameraSpec } from "../spec/spec.ts";
import type {
  BrushSelection,
  ChartSelection,
  ItemReference,
  Phase,
  PinTarget,
  SeriesReference,
  StateSpec,
  VisibilityState,
} from "../spec/state.ts";
import { STATE_OPTIONS } from "../spec/state-options.ts";
import { surface, type ThemeEnvironment, themeReadsPage } from "../theme.ts";
import type { Camera } from "../three/camera.ts";
import type { AdoptedChart } from "./adopt.ts";
import type { AnchorHost, Anchors } from "./anchors.ts";
import type { Brush } from "./brush.ts";
import { ascending, DRAG_THRESHOLD, normalize } from "./brushed.ts";
import { ChartState } from "./chart-state.ts";
import { type Room, roomIn } from "./container.ts";
import { failureHeading } from "./errors.ts";
import {
  type Basis,
  type ChangeCause,
  type ChartEvents,
  type ChartListener,
  type Conditional,
  Emitter,
  type PanelTarget,
  type PanelVisibility,
  type ScaleView,
} from "./events.ts";
import {
  type AxisTarget,
  type Chart,
  type CursorOptions,
  type CursorPosition,
  type DrawnItemsInfo,
  type InspectOptions,
  type ItemPositions,
  type LegendEntry,
  type PanelInfo,
  panelInfo,
  type ReferenceOf,
} from "./handle.ts";
import type { Interaction, InteractionHost, InteractionKit, ShownCursor } from "./interaction.ts";
import { Legend } from "./legend.ts";
import { measurer, onFacesLoaded } from "./measurers.ts";
import { readPage, watchPage } from "./page-theme.ts";
import { observeVisibility, report, schedule, unschedule } from "./scheduler.ts";
import { SvgLayer, svgElement } from "./svg-layer.ts";
import {
  broadcast,
  type Channel,
  type ChannelOf,
  channelsOf,
  join,
  type NamedY,
  namedY,
  type SyncMember,
  yMessage,
} from "./sync.ts";
import type { RenderTooltip } from "./tooltip.ts";
import type { ViewAnimation } from "./transition.ts";
import type { ValueAnimation } from "./value-transition.ts";

export type { Chart };

export interface ChartOptions extends ChartConfig {
  /** Fixed size in CSS pixels; omitted dimensions follow the container. */
  width?: number;
  height?: number;
  /**
   * The tooltip's content, of your own (JavaScript only): text, or a node
   * to show in the built-in box, which keeps its placement, the crosshair
   * and highlighted points, and the keyboard's announcements (which read
   * the inspection as the built-in content writes it, fields and all);
   * null or undefined for the built-in content. Called when what the
   * tooltip is at changes.
   */
  renderTooltip?: RenderTooltip | undefined;
  /**
   * How the chart shows what keeps it from drawing (a `ChartError`):
   * "inline" (the default) draws it in the chart's place, a box of the
   * chart's size, or over the last frame where that is still right (an
   * update it refused), a banner, and neither making the chart nor
   * `update` throws for its options; "throw" draws nothing for it, and
   * making the chart and `update` throw what they refuse. `onError` and
   * "error" listeners hear of what is not thrown (with "throw", what fails
   * later: a frame of new data, code that loads), and `ready` rejects with
   * a first frame's.
   */
  errorMode?: "inline" | "throw" | undefined;
  /** Hears errors, including nonfatal reports while the chart draws, as "error" listeners do. */
  onError?: ((error: ChartError) => void) | undefined;
}

/**
 * Changes for `update`. Each option given replaces the chart's (nested
 * ones, such as an axis or `interaction`, whole), one given as `undefined`
 * goes back to its default, and options left out keep their values.
 */
export type ChartUpdate = {
  [K in keyof ChartOptions]?: K extends "marks" ? ChartOptions[K] : ChartOptions[K] | undefined;
};

/** A range of values. */
type Range = readonly [number, number];

/**
 * A selection as sync channels carry it: its range along the channel's
 * scale, across it (for "xy"), and a lasso, with categories by name.
 */
type SharedSelection = [
  along: Range | readonly (string | null)[] | null,
  across: Range | readonly (string | null)[] | null,
  lasso: BrushSelection["lasso"],
];

/** Above this many drawn points, "auto" moves marks from SVG to Canvas. */
const CANVAS_ABOVE = 4000;
/** Below this many, "auto" moves them back (hysteresis avoids flapping). */
const SVG_BELOW = 2000;

/** Kinds of geometry holding text, which the browser finds and selects in SVG alone. */
const TEXTUAL = new Set(["text", "labels", "shapes"]);

/**
 * A scene's drawn points with a heatmap's cells counted four times: each is
 * an SVG element, written again as its values change, which canvas does
 * faster from a few hundred cells up. 0 where the marks hold text.
 */
function weightOf({ vertices, panels }: Scene): number {
  let weight = vertices;
  for (const { marks } of panels)
    for (const mark of marks) {
      if (TEXTUAL.has(mark.kind)) return 0;
      if (mark.kind === "raster") weight += 3 * mark.draw.size(mark);
    }
  return weight;
}
const DEFAULT_HEIGHT = 320;

let nextId = 0;

/**
 * The full check of options, once a chart on the page has loaded it or an
 * export given it: charts check what they are given at every depth at
 * once from then on, by name alone before.
 */
let checkFully: ChartCheck | undefined;
/** What finds dates given as text, which comes with it. */
let findDates: typeof import("../options/check.ts").datesInfo | undefined;
/** The check of options' messages, which `checkFully` leaves out: loaded for the first options that hold some. */
let checkMessages: ChartCheck | undefined;
/**
 * Imports that check from a microtask, off the stack of the chart asking for
 * it: Chrome records the stack of a request while DevTools or a test driver
 * watches the network, and parses the functions on it again to say where they
 * are (about 3 ms under the constructor of a page's first chart).
 */
const importCheckModule = () => Promise.resolve().then(() => import("../options/check.ts"));
let importChecks = importCheckModule;

/** Whether `options` hold messages, whose check is not here. */
const lacksMessages = (options: object) =>
  !checkMessages && (options as ChartUpdate).messages !== undefined;

/** Checks `options` with what is loaded of the full check; whether that was all of it. */
function checkLoaded(options: object, whole?: object): boolean {
  checkFully?.("", options, REFUSAL, whole);
  // An export's, which checks the rest too, needs the options whole as well.
  checkMessages?.("", options, REFUSAL, whole);
  return !!checkFully && !lacksMessages(options);
}

/** Once loaded, the page's GPU painter can serve a new chart's first frame. */
let webgl: typeof import("../render/webgl.ts") | undefined;

/**
 * The imports of the code a configuration may need before it draws: the
 * guide compiler, the feature compiler, the display code, and the tooltip
 * writers, held in `compilers` (`LOADED`, model/guides.ts) once a chart on
 * the page has loaded them.
 */
const imports: (Promise<unknown> | undefined)[] = [];
const COMPILERS = [
  () => import("../guides/compile.ts").then((module) => module.guideCompiler(GUIDE_KIT)),
  () =>
    import("../marks/features/compile.ts").then((module) =>
      // The browser tells colors from fields' names (see FeatureKit).
      module.featureCompiler({ ...GUIDE_KIT, isColor: (value) => CSS.supports("color", value) }),
    ),
  () => import("../fields/compile.ts"),
  () => import("../marks/tooltip-writers.ts").then((module) => module.tooltipWriters),
];

/**
 * The interaction controller's module, once a chart on the page has loaded
 * it, and its import: charts mounted after that attach theirs at once.
 */
let controllers: typeof import("./interaction.ts") | undefined;
let controllersLoading: Promise<typeof import("./interaction.ts")> | undefined;
let importControllers = () => import("./interaction.ts");

function loadControllers(): Promise<typeof import("./interaction.ts")> {
  controllersLoading ??= importControllers().then(
    (module) => (controllers = module),
    (error: unknown) => {
      // A later chart imports again (browsers that keep a failed module's
      // result reject it until the page reloads).
      controllersLoading = undefined;
      throw error;
    },
  );
  return controllersLoading;
}

/** Longest wait, in milliseconds, before code that did not load is asked for again. */
const LONGEST_WAIT = 30_000;

/** Keys the keyboard cursor and selections answer to. */
const NAVIGATION_KEYS = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Escape",
  "Enter",
];

/** What the controller shares with charts (see `InteractionKit`), and anchors with picking. */
export const KIT: InteractionKit = {
  svgElement,
  verticalOf,
  viewKey,
  withY,
  scaleOfAxis,
  placeAt,
  rowOf,
  earliest,
  xAt,
  surface,
  tickLabelGap,
  keys: NAVIGATION_KEYS,
  dragThreshold: DRAG_THRESHOLD,
  ChartError,
  seriesKey,
  isPair,
};

/** Input the chart keeps for its controller until it is attached. */
const HELD = [
  "pointermove",
  "pointerleave",
  "pointerdown",
  "pointerup",
  "pointercancel",
  "lostpointercapture",
  "wheel",
  "dblclick",
  "click",
  "contextmenu",
  "keydown",
  "blur",
] as const;

/**
 * Loads the interaction controller, after which charts mounted take input
 * from the start: for this package's tests, whose charts take events as
 * soon as they are made.
 */
export function loadInteraction(): Promise<void> {
  return loadControllers().then(() => {});
}

/**
 * Forgets the loaded controller, so that the next chart loads it as the
 * first on a page does, with `load` (the module's import by default): for
 * this package's tests of input that arrives before it.
 */
export function forgetInteraction(
  load: () => Promise<typeof import("./interaction.ts")> = () => import("./interaction.ts"),
): void {
  controllers = undefined;
  controllersLoading = undefined;
  importControllers = load;
}

/**
 * Forgets the loaded tooltip writers, so that the next chart whose marks
 * need them loads them with `load`, which resolves with them: for this
 * package's tests of what charts do before they arrive.
 */
export function forgetWriters(load: () => Promise<NonNullable<(typeof compilers)[3]>>): void {
  compilers.length = imports.length = 3;
  COMPILERS[3] = load;
}

/**
 * Forgets the loaded full check of options, so that the next chart loads
 * it as the first on a page does, with `load` (the module's import by
 * default): for this package's tests of what charts do before it arrives.
 */
export function forgetChecks(
  load: () => Promise<typeof import("../options/check.ts")> = importCheckModule,
): void {
  checkFully = checkMessages = findDates = undefined;
  importChecks = load;
}

/** Most pointer moves kept of a press held for the controller: of a longer path, the last. */
const HELD_MOVES = 256;

/** `options` changed by `update` (see `ChartUpdate`): those given as undefined left out. */
function merged(options: ChartOptions, changes: ChartUpdate): Record<string, unknown> {
  const next: Record<string, unknown> = { ...options, ...changes };
  for (const [key, value] of Object.entries(changes)) if (value === undefined) delete next[key];
  return next;
}

/** Points left to the GPU painter from which a chart starts without its points rather than hold up the page. */
const WAITING_POINTS = 200_000;
/** Milliseconds after which a canvas draws points whose painter has not come. */
const PATIENCE = 3000;

/**
 * What a scene leaves to the GPU painter, as bits: 1 for large point
 * series, 2 for a large 3D chart (which needs the painter's 3D part), 4 for
 * large networks (its network part; drawn on the CPU until it loads), and 8
 * for `WAITING_POINTS` in large series together. And 16 for any points.
 * Numbers rather than named constants, which the minifier keeps as
 * variables of the first chunk.
 */
function cloudsIn(scene: Scene): number {
  let found = 0;
  let points = 0;
  for (const panel of scene.panels)
    for (const mark of panel.marks) {
      const { cloud, count } = mark as unknown as PointGeometry;
      if (mark.kind === "faces" && (mark as unknown as FaceGeometry).batches) found |= 2;
      else if (mark.kind === "network") found |= 4;
      else if (mark.kind === "point" && count) {
        found |= cloud ? 17 : 16;
        if (cloud) points += count;
      }
    }
  return points < WAITING_POINTS ? found : found | 8;
}

const HIDDEN_TEXT =
  "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";

/** Runs steps in order: one a running step asks for waits until those before it are done. */
class Turns {
  #waiting: (() => void)[] | undefined;

  run(step: () => void): void {
    if (this.#waiting) {
      this.#waiting.push(step);
      return;
    }
    const steps = [step];
    this.#waiting = steps;
    try {
      for (let k = 0; k < steps.length; k++) steps[k]!();
    } finally {
      this.#waiting = undefined;
    }
  }
}

/** Gives an element its size in CSS pixels. */
function sized({ style }: HTMLElement, width: number, height: number): void {
  style.width = `${width}px`;
  style.height = `${height}px`;
}

/** The chart behind a `Chart` handle: what `createChart` mounts. */
export class MountedChart implements Chart, ExportsScene {
  readonly root: HTMLDivElement;
  readonly ready: Promise<void>;
  readonly #model: ChartModel;
  #options: ChartOptions;
  readonly #container: HTMLElement;
  /**
   * Container size, measured when the resize observer reports a change (when
   * layout is already current) and on explicit renders, so scheduled frames
   * need not read layout after the previous frame's DOM writes.
   */
  #containerSize: { width: number; height: number } | undefined;
  #room: Room | undefined;
  readonly #id: string;
  /**
   * How a hydrated chart's server markup measured its text, which the chart
   * measures with until its options or size change, so that it lays out as
   * the markup did.
   */
  #snapshotMeasure: MeasureText | undefined;
  /** A hydrated chart keeps its server markup on screen until it paints a frame in full. */
  #hydrating: boolean;
  readonly #svg: SvgLayer;
  readonly #legend: Legend;
  readonly #description: HTMLDivElement;
  readonly #live: HTMLDivElement;
  /** Pointer, wheel, and keyboard input, and the overlay they draw; once loaded. */
  #controller: Interaction | undefined;
  /** Its loading, pending from mount until it is attached; rejected if it cannot load. */
  #controllerLoading: Promise<void> | undefined;
  /** The import this chart attaches to, once started. */
  #attaching: Promise<void> | undefined;
  /** Input that arrived before the controller, in order (see `#gate`); null once it failed to load. */
  #held: Event[] | null = [];
  #canvas: HTMLCanvasElement | null = null;
  #onCanvas = false;
  /** On the canvas for a heatmap's cells alone, not for how many points are drawn. */
  #forCells = false;
  /** What draws under map marks, and whether incoming tiles need a canvas repaint. */
  #underlay: MountedUnderlay | undefined;
  #repaint = false;
  /** GPU painter for large point series once loaded; null when unavailable. */
  #clouds: CloudPainter | null | undefined;
  /** The parts `#clouds` was loaded with beyond 2D points (bits 2 and 4 of `cloudsIn`). */
  #cloudsFor = 0;
  /** Whether a painter is asked for and has not come. */
  #cloudsAsked = false;
  /** Runs while points are left out, for a canvas to draw them if it ends. */
  #late: ReturnType<typeof setTimeout> | undefined;
  /** Whether the last frame has points, or `render` asks for them: they are not left out then. */
  #pointsShown = false;
  /** While the page prints, which shows every point. */
  #printing = false;
  /** Settled by `#settleClouds` once the painter has drawn, or a canvas points that would wait for it. */
  #cloudsLoading: Promise<void> | undefined;
  #settleClouds: ((then?: Promise<void>) => void) | undefined;
  /** The loading of what paints marks of long paths; settled, once it failed, until asked for again. */
  #largeLoading: Promise<void> | undefined;
  /** The compilers' loading while the configuration waits for them. */
  #compiling: Promise<void> | undefined;
  /** Times code that did not load was asked for again since the last update, and what ends the wait to ask. */
  #lost = 0;
  /** Whether the controller is what did not load. */
  #inputLost = false;
  #stopAsking: (() => void) | undefined;
  /**
   * `#compiling` loads only the tooltip writers, which only inspections
   * read: the chart draws meanwhile, and its controller (until attached)
   * and `ready` wait for them.
   */
  #drawsWithout: boolean | undefined;
  /** Why the compilers did not load or take the configuration, until an update tries again. */
  #compileFailure: ChartError | undefined;
  /** The fonts measured with, as the page uses them, how, and their faces' loading while pending. */
  #fonts: Fonts | undefined;
  #page: PageFonts | undefined;
  /** Whether the page's primary pointer is a finger, read as each scene is made. */
  readonly #coarse: MediaQueryList | undefined;
  #fontsMeasure: MeasureText | undefined;
  #fontsLoading: Promise<void> | undefined;
  #scene: Scene | undefined;
  /** Moves the axes to views asked for, once loaded for `animation`; null if it failed to load. */
  #animation: ViewAnimation | null | undefined;
  #animationLoading: Promise<void> | undefined;
  /** Moves marks and axes to changed values, once loaded for `animation.values`; null if it failed to load. */
  #values: ValueAnimation | null | undefined;
  #valuesLoading: Promise<void> | undefined;
  /**
   * How long the last frame took to plan and paint, in milliseconds; 0
   * after the first, whose one-time work (measuring, compiling) says
   * nothing of the frames to come, whether a change may move or not.
   */
  #drawTime = 0;
  /**
   * The chart in the shared frame loop: it reads input, then draws pending
   * changes, once a frame while the chart is on screen.
   */
  readonly #scheduled = {
    read: () => this.#read(),
    flush: () => this.#flush(),
    visible: true,
    cold: true,
  };
  /**
   * How synced charts reach this one: what they share is shown here without
   * being shared again. Broadcasts name it as their sender.
   */
  readonly #member: SyncMember = {
    receive: (channel, message) => {
      const spec = this.#channels[channel]!;
      const { group, scale, panel } = spec;
      // A value on a value axis of `yAxes` comes with its name and type.
      const named = namedY(message);
      const value = named ? named.value : message;
      if (channel === "cursor") {
        if (value !== null && scale === "y" && !takesY(this.#endpoint(spec), named)) return;
        // It shows where the panels sharing the channel's panel's scale are, as drawn then.
        this.#cursor =
          value === null
            ? null
            : {
                at: { [scale]: value } as CursorPosition,
                panel,
                cause: "sync",
                ...(named && { yScale: named.yAxis }),
              };
        schedule(this.#scheduled);
        return;
      }
      // Before the first frame, a panel's channel, y (left or right as the
      // chart draws), and selections (categories by name) wait for it, taken
      // if the chart syncs them as it did.
      const later = () => {
        const now = this.#channels[channel];
        if (now?.group === group && now.scale === scale && now.panel === panel)
          this.#member.receive(channel, message);
      };
      if (this.#later(panel !== undefined || scale !== "x" || channel === "selection", later)) {
        // Until then, it is what its panel's view is asked to be (`getViewport`),
        // on the axis that frame takes it on, if any.
        if (channel !== "viewport") return;
        if (named) {
          if (this.#model.config.yAxes?.some(({ name }) => name === named.yAxis))
            this.#asked.push([panel, { yAxes: { [named.yAxis]: value as Range | null } }]);
          return;
        }
        const axis = scale === "y" ? this.#model.syncedY(panel) : scale;
        if (axis) this.#asked.push([panel, { [axis]: value } as ViewChange]);
        return;
      }
      const take = () => {
        // A view or a selection is of the scales of the channel's panel, or
        // those every panel shares; a chart without either takes none.
        // Before the first frame, of those every panel shares, as the
        // chart's own calls are, and reported and shared with it.
        const at = this.#endpoint(spec);
        if (!at && !this.#early) return;
        if (channel === "selection") {
          const shared = value as SharedSelection | null;
          // A selection along y is of one value axis, which this chart's must be: else none of it is taken.
          const alongY =
            shared && (scale === "y" ? shared[0] : scale === "xy" && (shared[1] || shared[2]));
          if (alongY && !takesY(at, named)) return;
          const decoded = this.#decode(shared, scale, at);
          this.#select(
            decoded && named ? { ...decoded, yScale: named.yAxis } : decoded,
            at,
            false,
            undefined,
            "sync",
          );
          return;
        }
        // A view along y is of the panel's first value axis, which must be the one it was shared from.
        if (scale === "y" && !takesY(at, named)) return;
        this.#settle();
        const axis = at && scale === "y" ? at.primary : scale;
        const instance = at?.axes.get(axis)?.group ?? "";
        this.#changeView(
          () => this.#model.setView(axis, instance, value as Range | null),
          "sync",
          panel,
        );
      };
      // Views and selections land on the panels pending changes make: those
      // draw first, and what their frame reports is heard after, so changes
      // its listeners make come after this one.
      if (this.#shapeChanged) this.#flush(false, take);
      else take();
    },
  };
  /** The channels the chart syncs on, from `interaction.sync`. */
  #channels: Partial<Record<Channel, ChannelOf>> = {};
  /** The cursor another chart shares, or `showCursor` shows: a value on x or y, and how it shows; null for none. */
  #cursor: ShownCursor | null = null;
  #dirty = true;
  /**
   * Changes since the last frame that may change the panels or their
   * scales (options, data, size, hidden series), unlike changes of view.
   */
  #panelsChanged = false;
  /**
   * Those that may change which panels there are, how they share scales,
   * or their axes' categories: options, hidden series, and data where the
   * chart has facets or a category axis.
   */
  #shapeChanged = false;
  /**
   * The revision a conditional write was checked at, against the panels as
   * drawn, while it makes its change: until then, its setter draws nothing first.
   */
  #checked: number | undefined;
  #destroyed = false;
  #describedAt = -Infinity;
  /**
   * What the current summary was written from, undefined once options
   * change; zooming and hovering do not change it. A key alone: the options
   * would keep tables replaced until the next summary, a second later.
   */
  #described: string | undefined;
  #describeTimer: ReturnType<typeof setTimeout> | 0 = 0;
  #toldOverlap = false;
  /** Whether it has told of times on two clocks. */
  #toldClocks = false;
  #toldDates = false;
  /** The navigator's sliders, which load when the chart first has a navigator. */
  #navigator: NavigatorControls | undefined;
  /** The chart's place in its alignment group, while its options name one. */
  #aligned: Membership | undefined;
  /** Whether its group asked it to draw again: it does if the floors moved its plots. */
  #alignAsked = false;
  readonly #alignMember = {
    invalidate: () => {
      this.#alignAsked = true;
      schedule(this.#scheduled);
    },
  };
  /** What is selected: a brush's ranges in data values (the brush draws it once loaded), items, or series. */
  #selection: ChartSelection | null = null;
  /** Drags and draws selections; loaded the first time a chart brushes or selects. */
  #brush: Brush | undefined;
  #brushLoading: Promise<void> | undefined;
  /** What the selection belongs to (see `SelectionOwner`); null without a selection. */
  #owner: SelectionOwner | null = null;
  /** Writes the rows gestures select to the stores `rowSelection` binds, and highlights theirs. */
  #rows: RowLink | undefined;
  /**
   * What the chart's state options, conditional writes, and reports need
   * (chart-state.ts): its setters write through it, and every event
   * is reported through it.
   */
  readonly #state: ChartState;
  readonly #events = new Emitter((type, event) => this.#state.report(type, event));
  /** What last changed the view or what bounds it, for `edge` events. */
  #cause: ChangeCause = "options";
  /** What changed the panels since the last frame (data, or options and what is hidden), for the views it retires. */
  #panelsCause: ChangeCause = "options";
  /** How many times the selection changed: a report taken before a change is not made after it. */
  #selectionChanges = 0;
  /** Frames' reports, in order: a frame a listener draws reports after them. */
  readonly #finishing = new Turns();
  /** Inside `#changeView`, whose end reports the change. */
  #changingView = false;
  /**
   * Calls (and what synced charts share) waiting for the first frame, which
   * makes them in order (`#later`); undefined since it drew.
   */
  #early: (() => void)[] | undefined = [];
  /** The views those calls and synced charts ask for, by panel (every panel for none), which `getViewport` answers with until then. */
  #asked: [panel: string | undefined, view: ViewChange][] = [];
  /**
   * The reports of what changed before the first frame, and with the calls
   * it makes, which it makes after those calls, sharing each channel's
   * state then: the newest. Undefined since.
   */
  #reports: (() => void)[] | undefined = [];
  /** Counts the changes of view reported (`ViewportEvent.viewRevision`). */
  #viewRevision = 0;
  /** Viewport events, in order: a listener's own change is reported once the one it heard reached every listener. */
  readonly #viewing = new Turns();
  readonly #cleanup: (() => void)[] = [];
  /** Subscriptions to the tables the marks read, the row views some show, and custom marks. */
  readonly #sources = new Map<Table | RowView | Mark, () => void>();
  /** Each view's `queryRevision` when it last reported: its own changes since are new. */
  readonly #seen = new WeakMap<RowView, number>();
  #leaveSync: (() => void) | undefined;
  #unwatchPage: (() => void) | undefined;
  /** The page changed since its theme was last read, or the chart was not in it yet; read again on the next frame there. */
  #pageChanged = false;
  /** Settles `ready`: with the first frame drawn, its failure, or destruction. */
  #settleReady: [() => void, (error: ChartError | DOMException) => void] | undefined;
  /** A frame of the chart's options and data is on screen. */
  #drawn = false;
  /**
   * Why the chart draws nothing until an update: the model does not hold
   * the options, refused when the chart was made, or the controller refused them.
   */
  #refusal: ChartError | undefined;
  /** What the chart shows in place of a frame, or over the last one, while it cannot draw. */
  #failure: HTMLElement | undefined;
  /** Counts changes of options and data; a failure is reported once per count. */
  #content = 0;
  /**
   * The count the last failure was reported at; null for a canvas without a
   * 2D context, reported once until a frame is drawn whole.
   */
  #reportedFailure: number | null = -1;
  /** Whether what keeps the chart from drawing still does: until a frame draws. */
  #failing = false;
  /** Counts changes of options, data, and state (see `Chart.revision`). */
  #revision = 0;
  /**
   * The revision on screen, which `render` and input events carry: the last
   * scene's, or once nothing waits to be drawn, the selection's drawn over it.
   */
  #shown = 0;
  /** The chart's anchors (dom/anchors.ts), made with the first, which each frame places. */
  #anchors: Anchors | undefined;
  /**
   * Options the chart took before the full check of options loaded (see
   * `#taken`), in order, each with the chart's options whole as they made
   * them, which it checks once it is here; and its loading.
   */
  #unchecked: (readonly [options: object, whole: object])[] | undefined;
  #checking: Promise<void> | undefined;
  /** What failed on options the full check may explain, told once it has them or cannot load. */
  #unsaid: readonly [error: unknown, phase: ChartErrorPhase] | undefined;

  /**
   * Mounts a chart in `container`, or with `adopted`, takes over the element
   * and nodes of its server markup (see dom/adopt.ts), drawing again only
   * what differs.
   */
  constructor(container: HTMLElement, options: ChartOptions, adopted?: AdoptedChart) {
    const document = container.ownerDocument;
    this.#container = container;
    this.#options = options;
    this.ready = new Promise((resolve, reject) => {
      this.#settleReady = [resolve, reject];
    });
    // Rejected for listeners that ask; unread, it is no unhandled rejection.
    this.ready.catch(() => {});
    let refused: unknown;
    let checked = false;
    const model = (config: ChartOptions) =>
      readPage(container, (page) => new ChartModel(config, page, compilers));
    try {
      checked = this.#check(options, options);
      this.#model = model(options);
    } catch (error) {
      // Options refused show where the chart goes, which an update may fix.
      if (options.errorMode === "throw") throw chartError(error, "validate");
      refused = error;
      this.#model = model({ marks: [] });
    }
    // What the model's lazy code draws otherwise than asked is told, drawing on.
    this.#model.report = (error) => this.#report(chartError(error, "compile"));
    // The caption reads what marks left out as the description does (see `#describe`).
    this.#model.captionHold = 1000;
    // It draws its layers (a street map's tiles), saying only what does not draw.
    this.#model.liveLayers = {};
    this.#state = new ChartState({
      model: this.#model,
      events: this.#events,
      revision: () => this.#revision,
      drawnRevision: () => this.drawnRevision,
      selection: () => this.#selection,
      set: (name, value, panel) => this.#setState(name, value, panel),
      invalidate: () => this.#invalidate(false),
      prepare: (panel, then) => {
        this.#plane();
        this.#reshape(panel);
        // What listeners of that drawing change is drawn after the write.
        this.#checked = this.#revision;
        try {
          return then();
        } finally {
          this.#checked = undefined;
        }
      },
      viewRevision: () => this.#viewRevision,
    });
    this.#id = adopted?.id ?? `herceg-${++nextId}`;
    this.#snapshotMeasure = adopted?.measure;
    this.#containerSize = adopted?.size;
    this.#hydrating = !!adopted;

    this.root = adopted?.root ?? document.createElement("div");
    // An adopted root keeps the size it was drawn at until a frame draws (a
    // compiler it waits for may come later). Text inside it is drawn as it
    // is measured, without the page's spacing and case (as a snapshot's root).
    if (!adopted)
      this.root.style.cssText =
        "position:relative;overflow:hidden;outline-offset:2px;letter-spacing:normal;word-spacing:normal;text-transform:none";
    this.root.tabIndex = 0;
    this.root.setAttribute("role", "figure");
    this.#svg = new SvgLayer(document, this.#id, adopted?.layer);
    // `COARSE` and `TOUCH_SIZE` (control-size.ts), not imported: shared with
    // the code of toolbars, they would leave the chart's bundle for a chunk of their own.
    this.#coarse = document.defaultView?.matchMedia?.("(pointer: coarse)");
    this.#legend = new Legend(
      document,
      // An entry hidden, or hidden in some panels only, shows its series; one
      // adopted from markup, without that state, as its keys are now.
      (keys, panel, show, cause) => {
        const visible =
          show ?? [keys].flat().every((key) => this.#model.hidden.hiddenIn(key, panel));
        this.#setVisibility(keys, visible, panel, cause);
        return visible;
      },
      adopted?.legend,
    );
    this.#description = adopted?.description ?? document.createElement("div");
    this.#description.id = `${this.#id}-description`;
    // Read only as the figure's description: shown as text too, it would be read twice.
    this.#description.hidden = true;
    this.#live = adopted?.live ?? document.createElement("div");
    this.#live.setAttribute("aria-live", "polite");
    // A new value is announced whole, not as the words that changed.
    this.#live.setAttribute("aria-atomic", "true");
    this.#live.style.cssText = HIDDEN_TEXT;
    this.root.setAttribute("aria-describedby", this.#description.id);
    // Adopted nodes stay where they are: moving them would lose focus.
    if (!adopted) {
      this.root.append(this.#svg.svg, this.#legend.element, this.#description, this.#live);
      container.append(this.root);
    }

    try {
      // When faces load in the page, any chart's, what was measured before
      // is measured again (a new measurer, so caches by measurer let go),
      // and the margins kept for it laid out afresh.
      this.#cleanup.push(
        onFacesLoaded(document, () => {
          const measure = this.#page?.measure;
          if (measure)
            this.#fontsMeasure = fallingBack((text, font) => measure(text, font), measure);
          this.#model.relayout();
          this.#invalidate(true, false);
        }),
      );
      this.#gate();
      try {
        this.#useFonts(options.fonts);
        this.#applyOptions();
        this.#loadCompilers();
        // The first state, which the first frame draws.
        if (refused === undefined) this.#state.options(options);
      } catch (error) {
        refused ??= error;
      }
      if (refused !== undefined) {
        if (options.errorMode === "throw") throw chartError(refused, "validate");
        this.#refusal = chartError(refused, "validate");
      }
      if (!checked && !(refused instanceof ChartError)) this.#taken(options, options);
      if (refused !== undefined) this.#failOn(refused, "validate");
      this.#cleanup.push(
        observeVisibility(this.root, (visible, print) => this.#setVisible(visible, print)),
      );
      this.#cleanup.push(() => this.#leaveSync?.());
      // A canvas losing its 2D context is told of as it does, before it may
      // get it back, blank, to be drawn on again. The events do not bubble.
      const redraw = () => {
        this.#dirty = true;
        this.#loaded();
      };
      for (const type of ["contextlost", "contextrestored"]) {
        this.root.addEventListener(type, redraw, true);
        this.#cleanup.push(() => this.root.removeEventListener(type, redraw, true));
      }
      if (typeof ResizeObserver !== "undefined") {
        // Observers report once on attach; only real size changes re-render.
        const observer = new ResizeObserver(() => {
          // Measured again, unless the chart is of a given size.
          this.#containerSize = undefined;
          // Hidden (its tab is), neither has a box: it most often comes back at the size
          // it has. (A container of `display: contents` has none, but the chart shows.)
          if (![container, this.root].some((shown) => shown.getClientRects().length > 0)) return;
          const { width, height } = this.#size();
          if (width === this.#model.width && height === this.#model.height) return;
          this.#snapshotMeasure = undefined;
          this.#settle();
          this.#invalidate(true, false);
        });
        observer.observe(container);
        this.#cleanup.push(() => observer.disconnect());
      }
      // The first frame renders synchronously so the chart is never blank.
      this.#flush(true);
      // Its interaction follows: at once where a chart on the page loaded
      // it and that frame drew with all the code it loads, else once that
      // frame is on screen, or at the first input, and once that code is here.
      if (controllers && this.#scene && !this.#compiling) {
        try {
          this.#attach(controllers);
        } catch (error) {
          this.#controllerLoading = Promise.reject(error);
          this.#controllerLoading.catch(() => {});
        }
      } else {
        const drawn = new Promise<void>((resolve) => {
          if (document.visibilityState === "hidden") resolve();
          else requestAnimationFrame(() => setTimeout(resolve));
        });
        this.#awaitController(drawn.then(() => this.#loadController()));
      }
    } catch (error) {
      // Nothing returns a handle to the caller, so undo everything here.
      this.destroy();
      throw error;
    }
  }

  /**
   * The model a chart draws from: for this package's own tests, which read
   * state no public method reports. Applications use the `Chart` methods.
   */
  static modelOf(chart: Chart): ChartModel {
    return (chart as MountedChart).#model;
  }

  /**
   * What restoring a state needs (web/events.ts, from-spec.ts): whether
   * `chart` is not destroyed, and if so, the views of instances `changes`
   * names set, limits applied, as one change the chart's options made.
   */
  static restore(chart: Chart, changes: readonly ViewSet[] = []): boolean {
    const mounted = chart as MountedChart;
    if (mounted.#destroyed) return false;
    mounted.#changeView(() => mounted.#model.applyViews(changes), "options");
    return true;
  }

  /**
   * `chart`'s anchors (dom/anchors.ts `anchor`), made by `make` with what
   * the chart lends them at the first; undefined once it is destroyed.
   */
  static anchors(chart: MountedChart, make: (host: AnchorHost) => Anchors): Anchors | undefined {
    if (chart.#destroyed) return undefined;
    chart.#anchors ??= make({ ...chart.#host(), drawing: () => chart.#values?.drawing });
    return chart.#anchors;
  }

  update(options: ChartUpdate): boolean {
    const keys = Object.keys(options);
    // A chart drawing nothing of options it refused takes options again
    // only whole, as the update leaves them, and draws if they are right.
    const whole = this.#refusal ? merged(this.#options, options) : undefined;
    // State options alone change the state, not what the chart draws it
    // with; an empty update reads the page and the host again.
    const state =
      !whole &&
      keys.length > 0 &&
      keys.every((key) => (STATE_OPTIONS as readonly string[]).includes(key));
    // The options whole, as the update leaves them, where what refers
    // across options (marks' axes to `yAxes`) is checked; state options
    // change none of it.
    const next = whole ?? merged(this.#options, options);
    // Options it does not take are refused before anything changes; each
    // refusal is told, as one the model makes is.
    let checked: boolean;
    try {
      checked = this.#check(whole ?? options, next);
    } catch (error) {
      this.#content++;
      return this.#decline(
        error,
        "errorMode" in options ? options.errorMode : this.#options.errorMode,
      );
    }
    if (state) {
      // Kept with the others, as the options the chart was given last.
      this.#options = next as unknown as ChartOptions;
      // Taken before listeners hear of them: one may export.
      if (!checked) this.#taken(options, next);
      this.#state.options(options);
      return true;
    }
    const previous = this.#options;
    // The fonts last taken: the options kept may hold fonts refused when the chart was made.
    const fonts = this.#fonts;
    // The views, which limits that changed may move.
    const views = this.#model.views();
    this.#content++;
    try {
      // What its marks worked out stays, where the new ones only look
      // otherwise; marks refused before may be anything.
      if (!whole) next.marks = replaceMarks(next.marks as readonly ChartMark[], previous.marks);
      // Bindings the controller refuses, fonts the page refuses, and options
      // the model refuses leave the chart as it was.
      this.#controller?.check(next as unknown as ChartOptions);
      this.#useFonts(next.fonts);
      this.#options = next as unknown as ChartOptions;
      readPage(this.#container, (page) => this.#model.update(this.#options, page));
    } catch (error) {
      this.#options = previous;
      this.#useFonts(fonts);
      return this.#decline(error, next.errorMode as ChartOptions["errorMode"]);
    }
    // Refused options changed nothing, so only applied ones count.
    this.#revision++;
    this.#refusal = this.#unsaid = undefined;
    this.#described = undefined;
    // Taken before listeners hear of them: one may export.
    if (!checked) this.#taken(whole ?? options, next);
    // A controller that refused the options, or failed to load, tries again
    // with these, as does what the next frame needs for long paths.
    if (this.#stopAsking) this.#largeLoading = undefined;
    this.#stopAsking?.();
    this.#lost = 0;
    this.#inputLost = false;
    this.#reloadController();
    this.#snapshotMeasure = undefined;
    // The page was just read; a change it had is in the theme now.
    this.#pageChanged = false;
    this.#cause = this.#panelsCause = "options";
    this.#settle();
    this.#applyOptions();
    this.#loadCompilers();
    this.#invalidate();
    // Hidden keys go with their marks' identities: their ids, or their
    // indexes, which other marks may take; what series stand for, while
    // some mark's series stand for values of its kind (its scope).
    const marks = this.#options.marks;
    const owners = new Set(marks.map((mark, i) => mark.spec.id ?? i));
    const scopes = this.#model.scopes();
    const keeps = (key: string) => keepsKey(key, owners, scopes);
    const { hidden } = this.#model;
    const { panels } = this.#options;
    this.#hide(
      [...hidden].filter(keeps),
      panels ? panels.prune(hidden.panels, keeps) : hidden.panels.size ? new Map() : undefined,
      "options",
    );
    // Limits that changed moved views inside them; the views of instances
    // no longer drawn go with the next frame (see `#finishFrame`).
    this.#changeView(() => {}, "options", undefined, undefined, views);
    this.#state.options(options);
    return true;
  }

  /**
   * Refuses options the chart does not take: by name, and what they hold
   * at every depth, with its marks' options and what they refer to in
   * `whole` (the options whole, as they would be), once the full check has
   * loaded; whether it checked them so.
   */
  #check(options: object, whole: object): boolean {
    if (!checkFully) {
      refuseUnknown("", options, CHART_NAMES);
      refuseMarks("", (whole as ChartOptions).marks);
    }
    return checkLoaded(options, whole);
  }

  /**
   * Options the chart took, checked by name alone: checked at every depth
   * once the full check is here, at once where it came meanwhile (an
   * export a listener made brought it), else once it loads, which starts
   * loading now.
   */
  #taken(options: object, whole: object): void {
    this.#unchecked ??= [];
    this.#unchecked.push([options, whole]);
    this.#drainChecks();
  }

  /** Loads what is not here of the full check, that of `messages` with it, and checks what the chart took. */
  #loadChecks(messages: boolean): Promise<void> {
    return Promise.all([
      checkFully ??
        importChecks().then((module) => {
          findDates = module.datesInfo;
          return module.checkChart;
        }),
      messages && import("../options/messages.ts"),
    ]).then(
      ([check, words]) => {
        checkFully ??= check;
        if (words) checkMessages ??= words.checkMessages;
        this.#checking = undefined;
        // An update may have given the first messages meanwhile, whose check loads now.
        this.#drainChecks();
      },
      (error: unknown) => {
        // The chart draws on, with options checked by name alone: said, not
        // shown. What it took waits for the next try (an update's, or an
        // export's). Keep the queue: an export may already have drained it.
        this.#checking = undefined;
        this.#tell();
        this.#report(chartError(error, "load"), "unready");
      },
    );
  }

  /**
   * Checks at every depth the options the chart took before the full check
   * loaded, in order, once what they need of it is here, which else loads
   * now. What it refuses keeps the chart from drawing until an update, as
   * options refused when it was made do; or where an update since left it
   * out, is told, the chart drawing on.
   */
  #drainChecks(): void {
    if (this.#destroyed) return;
    const taken = this.#unchecked ?? [];
    const messages = taken.some(([options]) => lacksMessages(options));
    if (!checkFully || messages) {
      this.#checking ??= this.#loadChecks(messages);
      return;
    }
    this.#unchecked = undefined;
    let refused: unknown;
    for (const [options, whole] of taken)
      try {
        checkLoaded(options, whole);
      } catch (error) {
        refused ??= error;
      }
    if (refused !== undefined)
      try {
        checkLoaded(this.#options);
        this.#report(chartError(refused, "validate"));
      } catch (error) {
        // A verdict of its own, which what an update was refused for does not hide.
        this.#content++;
        this.#unsaid = undefined;
        this.#refusal = chartError(error, "validate");
        this.#fail(this.#refusal, "validate");
      }
    this.#tell();
    this.#tellDates();
    this.#ready();
  }

  /**
   * Refuses an update's options, keeping the chart as it was: thrown in
   * `mode` "throw", else shown and reported; false, for `update` to return.
   */
  #decline(error: unknown, mode: ChartOptions["errorMode"]): false {
    if (mode === "throw") throw chartError(error, "validate");
    // The last frame stays right: it is of the options kept.
    if (this.#refusal) this.#refusal = chartError(error, "validate");
    this.#fail(error, "validate", this.#drawn && !(this.#refusal ?? this.#compileFailure));
    return false;
  }

  /**
   * Sets state option `name` to `value`, in `panel`, as its setter does,
   * reporting cause "options": a gesture changing the state ends first
   * (a map's or network's too). Drill roots wait for the first frame's trees.
   */
  #setState(name: keyof StateSpec, value: unknown, panel: string | undefined): void {
    this.#model.items?.endGestures(name);
    const target = { panel };
    const apply = () => {
      this.#controller?.end(name, "options");
      const state = this.#state;
      if (name === "selection")
        state.write("select", {}, undefined, () =>
          this.#selectAs(value as ChartSelection | null, {}, "options"),
        );
      else if (name === "visibility") {
        const { hidden, panels } = value as VisibilityState;
        state.write("setHiddenKeys", {}, undefined, () =>
          this.#setHiddenKeys(hidden, panels, "options"),
        );
      } else if (name === "viewport")
        state.write("setViewport", target, value as ViewChange, () =>
          this.#setViewport(value as ViewChange, target, "options"),
        );
      else {
        const items = this.#items();
        state.write("setDrillRoot", target, undefined, () =>
          items.by("options", () =>
            items.setDrillRoot(value as string | readonly (string | null)[] | null, panel),
          ),
        );
      }
    };
    if (!(name === "drillRoot" && this.#later(true, apply))) apply();
  }

  setViewport(view: ViewChange, target: PanelTarget & Conditional = {}): void {
    this.#state.write("setViewport", target, view, () => this.#setViewport(view, target, "api"));
  }

  /** `setViewport`, as `cause` made it: a method or an option. */
  #setViewport(view: ViewChange, target: PanelTarget, cause: ChangeCause): void {
    // The first frame draws the value axes of `yAxes` too, which says which panels have them.
    const named = !!(view as Partial<Viewport> | null)?.yAxes;
    if (
      this.#later(target.panel !== undefined || named, () => this.#setViewport(view, target, cause))
    ) {
      this.#asked.push([target.panel, view]);
      return;
    }
    const { panel } = target;
    const plane = this.#plane();
    // Maps' and networks' planes keep views of their own.
    if (plane?.ownsView(panel)) {
      this.#animated(() => plane.setView(view, panel, cause));
      return;
    }
    this.#current(panel, "setViewport");
    // Checked whole first, so a change the chart refuses changes nothing.
    const changes = this.#model.viewChanges(view, panel);
    this.#animated(() =>
      this.#changeView(
        () => this.#model.applyViews(changes),
        cause,
        panel,
        // null resets the planes too, in the same change.
        view === null && panel === undefined
          ? plane?.setView(null, undefined, cause, true)
          : undefined,
      ),
    );
  }

  /**
   * Before the first frame, which draws the panels of facets and subplots
   * (and which instance of a scale a call means there) and the planes of
   * maps and networks, which keep views of their own: queues a call that
   * only that frame resolves (`named`), or on such a chart, for that frame,
   * and those after it (what synced charts share too), reporting what they
   * throw then. Whether it did.
   */
  #later(named: boolean, call: () => void): boolean {
    // Once one waits, those after it wait too, in order.
    const known = this.#known() && !this.#early?.length;
    if (!this.#early || (!named && known)) return false;
    this.#early.push(() => {
      try {
        call();
      } catch (error) {
        report(error);
      }
    });
    return true;
  }

  /** Whether the chart's panels are known before its first frame, which draws those of facets, subplots, and layout marks. */
  #known(): boolean {
    const { panels, facet } = this.#options;
    return !(panels || facet || this.#model.layouts.length);
  }

  getViewport(target: PanelTarget = {}): Viewport {
    const { panel } = target;
    const plane = this.#plane()?.view(panel, true);
    if (plane) return plane;
    // Before the first frame draws a chart's panels, a panel's view is
    // the one the calls and synced views waiting for it ask for: theirs,
    // and those of every panel.
    const early = this.#early && this.#asked;
    const known = this.#known();
    if (
      early &&
      ((panel !== undefined && !known) ||
        early.some(([, change]) => (change as Partial<Viewport> | null)?.yAxes))
    ) {
      const view: Viewport = known
        ? this.#model.getViewport(panel)
        : { x: null, y: null, yRight: null };
      for (const [at, change] of early) {
        // A pair is x; null resets every axis.
        const given = Array.isArray(change)
          ? { x: change as Range }
          : ((change ?? { x: null, y: null, yRight: null }) as Partial<Viewport>);
        if (at === undefined || at === panel) {
          for (const scale of SCALES) {
            const range = given[scale];
            if (range !== undefined) view[scale] = range;
          }
          // Those of `yAxes` asked for, kept until another asks otherwise; null fits them all.
          const named = view.yAxes;
          if (change === null && named)
            view.yAxes = Object.fromEntries(Object.keys(named).map((name) => [name, null]));
          else if (given.yAxes) view.yAxes = { ...named, ...given.yAxes };
        }
      }
      return view;
    }
    this.#current(panel, "getViewport");
    return this.#model.getViewport(panel);
  }

  get viewRevision(): number {
    return this.#viewRevision;
  }

  get revision(): number {
    return this.#revision;
  }

  get drawnRevision(): number | undefined {
    return this.#drawn ? this.#shown : undefined;
  }

  /**
   * The current panel named `panel`, throwing, as `where`, when there is
   * none, or when it has no x axis an `x` call needs. Pending changes may
   * change the panels and how they share scales (`#shapeChanged`), so a
   * call naming a panel, or in a chart of several, draws them first.
   */
  #current(panel: string | undefined, where: string, x = false): DrawnPanel | undefined {
    this.#reshape(panel);
    if (panel === undefined) return undefined;
    const found = this.#model.panels().find(({ key }) => key === panel);
    if (!found) this.#model.instanceOf("x", panel, where, x);
    return found;
  }

  /** Draws pending changes of the panels and how they share scales, for a call naming `panel` (see `#current`). */
  #reshape(panel: string | undefined): void {
    const { facet, panels } = this.#options;
    if (
      this.#shapeChanged &&
      this.#checked !== this.#revision &&
      (panel !== undefined || facet || panels)
    )
      this.#flush();
  }

  on<K extends keyof ChartEvents>(type: K, listener: ChartListener<K>): () => void {
    const off = this.#events.on(type, listener);
    // What input is on can be read from the first input listened to.
    this.#controller?.needPicking();
    if (type !== "click") return off;
    // The pointer cursor shows where click listeners act (`interaction.clickable`).
    this.#controller?.listened();
    return () => {
      off();
      this.#controller?.listened();
    };
  }

  showCursor(position: CursorPosition, options: CursorOptions = {}): void {
    const axis = "x" in position ? "x" : "y";
    const value = (position as Record<string, unknown>)[axis];
    if (typeof value !== "string" && !Number.isFinite(value))
      throw new TypeError(
        `showCursor ${axis}: expected a finite number or a category's name; received ${String(value)}`,
      );
    this.#cursor = { at: position, shown: options, cause: "api" };
    // It is drawn by the controller, which loads now if it has not.
    this.#loadController().catch(() => {});
    schedule(this.#scheduled);
    const channel = this.#channels.cursor;
    if (options.broadcast !== false && channel?.scale === axis) {
      // Along y, it is on the value axis of the channel's panel the chart shares.
      const at = axis === "y" ? this.#endpoint(channel) : undefined;
      broadcast(
        "cursor",
        channel.group,
        this.#member,
        at ? yMessage(value, at.primary, at.y.type) : value,
      );
    }
  }

  hideCursor({ broadcast: share = true }: CursorOptions = {}): void {
    this.#cursor = null;
    schedule(this.#scheduled);
    const channel = this.#channels.cursor;
    if (share && channel) broadcast("cursor", channel.group, this.#member, null);
  }

  get selection(): ChartSelection | null {
    return this.#selection;
  }

  get selectionOwner(): SelectionOwner | null {
    return this.#owner;
  }

  get basis(): Basis {
    return this.#state.basisAt(this.#revision);
  }

  pin(at: PinTarget | null, options: Conditional = {}): void {
    this.#state.write("pin", options, undefined, () => {
      const named =
        at && "item" in at
          ? { ...at, item: this.#state.keyOf(at.item, "pin.item", "pin item") }
          : at;
      // The interaction controller keeps the pinned tooltip once it has
      // loaded; a pin asked for before then waits for it.
      const model = this.#model;
      if (model.pins) model.pins.pin(named, "api");
      else model.pinning = { at: named };
    });
  }

  get pinned(): PinTarget | null {
    const model = this.#model;
    return model.pins ? model.pins.pinned : (model.pinning?.at ?? null);
  }

  select(
    selection: ChartSelection | readonly [number, number] | null,
    target: PanelTarget & { rows?: boolean } & Conditional = {},
  ): void {
    this.#state.write("select", target, undefined, () => this.#selectAs(selection, target, "api"));
  }

  /** `select`, as `cause` made it: a method, an option, or the gesture of a map's or network's controls. */
  #selectAs(
    selection: ChartSelection | readonly [number, number] | null,
    target: PanelTarget & { rows?: boolean },
    cause: ChangeCause,
  ): void {
    // Items and series named by their keys, in one order.
    const given: ChartSelection | null = Array.isArray(selection)
      ? { kind: "brush", x: selection as readonly [number, number], y: null, lasso: null }
      : this.#state.named(selection as ChartSelection | null);
    // A brush keeps the panel it was drawn in, where that panel's scales are its own.
    const panel = target.panel ?? (given as BrushSelection | null)?.panel;
    const later = () => this.#selectAs(given, { ...target, panel }, cause);
    if (this.#later(panel !== undefined, later)) return;
    // A map's or network's lasso belongs to its plane; clearing names one only to check it.
    const plane =
      given?.kind === "brush" || panel !== undefined ? this.#plane()?.select(panel) : undefined;
    const at = plane ? undefined : this.#current(panel, "select", true);
    this.#selectIn(given, at, target.rows, plane, cause);
  }

  /**
   * Selects in a panel of the last scene, or on a map's or network's
   * `plane` (writing its rows), and shares a brush of the sync channel's
   * scales with synced charts, or a clear where the one it replaces was
   * of them.
   */
  #selectIn(
    selection: ChartSelection | null,
    panel?: DrawnPanel,
    rows = true,
    plane?: SelectionOwner | null,
    cause: ChangeCause = "pointer",
    made?: number,
  ) {
    const was = this.#owner;
    this.#select(selection, panel, rows, plane, cause, made);
    const channel = this.#channels.selection;
    const at = channel && this.#endpoint(channel);
    // What a selection of other instances (an inset's, another facet's) was or is is the chart's alone.
    const shares = (owner: SelectionOwner | null) =>
      !owner?.plane &&
      owner?.scales.every(({ scale, instance }) => at?.axes.get(scale)?.group === instance);
    if (!channel || !at || plane || this.#reports) return;
    if (shares(this.#owner)) {
      // A selection along y says the value axis it is of, where that is one of `yAxes`.
      const encoded = this.#encode(channel.scale, at);
      const { yScale } = this.#selection as BrushSelection;
      const alongY = channel.scale !== "x" && yScale !== undefined;
      broadcast(
        "selection",
        channel.group,
        this.#member,
        alongY ? yMessage(encoded, yScale, at.axes.get(yScale)?.plan.scale.type) : encoded,
      );
    }
    // One taking the place of the channel's (items, series, another panel's brush) clears what the charts show.
    else if (shares(was)) broadcast("selection", channel.group, this.#member, null);
  }

  /**
   * Sets the selection: a brush in panel `at` (by default, the one drawing
   * the scales every panel shares) or on a `plane`, or items or series. One
   * of the chart's own (`local`), not a synced chart's, writes its rows. A
   * selection the first frame selects again counted when it was set, and
   * reports the revision it `made` then.
   */
  #select(
    selection: ChartSelection | null,
    at?: DrawnPanel,
    local = false,
    plane?: SelectionOwner | null,
    cause: ChangeCause = "api",
    made?: number,
  ) {
    let next: ChartSelection | null = null;
    let owner: SelectionOwner | null = null;
    const kind = selection?.kind;
    if (kind === "brush") {
      [next, owner] = this.#brushOf(selection as BrushSelection, at, plane);
      // A brush is drawn by the brush.
      if (next) this.#loadBrush();
    } else if (selection) next = selection;
    const replaced = this.#selection;
    const before = this.#owner;
    // Equal by value: brushes are made in one order of fields, and items and series sorted keys.
    if (JSON.stringify(next) === JSON.stringify(this.#selection) && sameOwner(owner, before)) {
      // Shown without writing, even unchanged, it is no longer the brush's own.
      if (!local) this.#rows?.brushed(null, null, false, cause, this.#revision);
      return;
    }
    this.#selection = next;
    this.#owner = owner;
    this.#selectionChanges++;
    const revision = made ?? ++this.#revision;
    schedule(this.#scheduled);
    if (this.#reports) {
      // Selected again in the first frame's panels, unless changed since,
      // in the place of what it replaced (reported, a clear too): one
      // received is not shared again; one of the chart's own is shared as
      // it is then, a clear of what it showed included.
      this.#reports.push(() => {
        if (this.#selection !== next) return;
        this.#selection = replaced;
        this.#owner = before;
        (cause === "sync" ? this.#select : this.#selectIn).call(
          this,
          next,
          at,
          local,
          plane,
          cause,
          revision,
        );
      });
      return;
    }
    const written = this.#rows?.brushed(next, owner, local, cause, revision);
    // A listener may have changed the selection as its rows were written: that change reported itself.
    if (this.#selection === next)
      this.#emitSelection(next, owner ?? before, cause, written, revision);
  }

  /**
   * A brush as the chart keeps it, and what it belongs to: in panel `at`
   * (by default, of the instances every panel shares) or on a `plane`;
   * nulls for one of no range.
   */
  #brushOf(
    given: BrushSelection | null,
    at?: DrawnPanel,
    plane?: SelectionOwner | null,
  ): [BrushSelection | null, SelectionOwner | null] {
    if (!given || !(given.x || given.y || given.lasso)) return [null, null];
    const model = this.#model;
    // A selection is of the scales it has ranges on: a lasso's, both; a y
    // range of its panel's first value axis (the right y, or one of
    // `yAxes`, in a panel without a left one), or of the one it names.
    // Without a panel, y's, else the right y's, else the first of `yAxes` drawn.
    const drawn = [...model.instances.values()].map(({ scale }) => scale);
    const vertical =
      given.yScale ??
      (at
        ? at.primary
        : (["y", "yRight", ...(model.config.yAxes ?? []).map(({ name }) => name)].find((scale) =>
            drawn.includes(scale),
          ) ?? "y"));
    const scales = [
      ...(given.x || given.lasso ? ["x"] : []),
      ...(given.y || given.lasso ? [vertical] : []),
    ];
    // Without a panel, of the instances every panel shares, or the only ones.
    const owner =
      plane ??
      this.#ownerOf(
        scales.map((scale) =>
          viewKey(scale, at?.axes.get(scale)?.group ?? model.instanceOf(scale, at?.key, "select")!),
        ),
      );
    const panel = at ?? model.panels().find(({ key }) => owner.panels.includes(key));
    const fit = (range: readonly [number, number] | null, scale: PositionScale | undefined) =>
      range && (scale ? normalize(scale, range[0], range[1]) : ascending(...range));
    // It names its panel where that panel's scales are not every panel's.
    const own = owner.scales.some(({ instance }) => instance !== "") && owner.panels[0];
    const next: BrushSelection = {
      kind: "brush",
      x: fit(given.x, panel?.x),
      y: fit(given.y, panel?.axes.get(vertical)?.plan.scale),
      lasso: given.lasso,
      ...(typeof own === "string" && { panel: own }),
      // One along y on a value axis of `yAxes` names it.
      ...(scales.includes(vertical) &&
        vertical !== "y" &&
        vertical !== "yRight" && { yScale: vertical }),
    };
    return [next, owner];
  }

  /**
   * What a selection of the instances `keys` (see `viewKey`) belongs to:
   * them, and the panels drawing them all, as the last frame drew them.
   */
  #ownerOf(keys: readonly string[]): SelectionOwner {
    const [first, ...others] = keys.map((key) => this.#model.instance(key));
    const panels = first!.panels.filter((key) =>
      others.every(({ panels }) => panels.includes(key)),
    );
    return { scales: [first!, ...others], panels };
  }

  /**
   * Reports a selection (the one a gesture makes, with `phase` "preview")
   * with what it belongs to (the cleared one's, for none), what it stands
   * for, and the rows it wrote (`written`).
   */
  #emitSelection(
    selection: ChartSelection | null,
    owner: SelectionOwner | null,
    cause: ChangeCause,
    written?: { rows: readonly RowSelectionChange[] } | false,
    revision = this.#revision,
    phase: Phase = "commit",
  ) {
    const event = {
      selection,
      phase,
      // As it is now: a plane's panels follow its subplots.
      owner: owner ? { ...owner } : { scales: [], panels: [] },
      cause,
      revision,
      ...written,
    };
    this.#events.emit("select", event);
  }

  /**
   * The selection as synced charts read it, along the channel's `scale`
   * ("x" or "y" alone; with "xy" both, and lassos), on the scales of panel
   * `at`: categories by name.
   */
  #encode(scale: ChannelOf["scale"], at: DrawnPanel): SharedSelection | null {
    const selection = this.#selection as BrushSelection | null;
    const named = (axis: "x" | "y") => {
      const range = selection![axis];
      const categories = at[axis].categories;
      return range && categories ? categories.slice(range[0], range[1] + 1) : range;
    };
    // Lassos go between charts of numbers and times only.
    const lasso = at.x.categories || at.y.categories ? null : selection?.lasso;
    return (
      selection &&
      (scale === "xy" ? [named("x"), named("y"), lasso ?? null] : [named(scale), null, null])
    );
  }

  /** A selection a synced chart shared, on the scales of panel `at`: names as categories' indices. */
  #decode(
    shared: SharedSelection | null,
    scale: ChannelOf["scale"],
    at: DrawnPanel | undefined,
  ): BrushSelection | null {
    const ranged = (values: SharedSelection[0], axis: "x" | "y"): Range | null => {
      const categories = at?.[axis].categories;
      if (!values || !categories !== (typeof values[0] === "number")) return null;
      if (!categories) return values as Range;
      const found = (values as readonly (string | null)[])
        .map((name) => categories.indexOf(name))
        .filter((i) => i >= 0);
      return found.length ? [Math.min(...found), Math.max(...found)] : null;
    };
    const xy = scale === "xy";
    const bands = at?.x.categories || at?.y.categories;
    return (
      shared && {
        kind: "brush",
        x: scale === "y" ? null : ranged(shared[0], "x"),
        y: scale === "x" ? null : ranged(shared[xy ? 1 : 0], "y"),
        lasso: xy && !bands ? shared[2] : null,
      }
    );
  }

  get loading(): Promise<void> | undefined {
    const pending = [
      this.#compiling,
      this.#checking,
      this.#fontsLoading,
      this.#cloudsLoading,
      this.#largeLoading,
      this.#animationLoading,
      this.#valuesLoading,
      this.#values?.loading,
      this.#controllerLoading,
      ...(this.#controller?.loading ?? []),
      this.#model.items?.controlsLoading,
      this.#brushLoading,
      this.#state.loading,
      this.#navigator?.loading,
      this.#anchors?.loading,
    ].filter((loading) => loading !== undefined);
    // A frame that ends this work may start loading a painter or its part: that too.
    return pending.length > 0
      ? Promise.all(pending).then(async () => {
          await this.#cloudsLoading;
          await this.#largeLoading;
        })
      : undefined;
  }

  getCamera(target?: PanelTarget): Camera | undefined {
    return this.#model.getCamera(target?.panel);
  }

  setCamera(camera: CameraSpec | null, target: PanelTarget & Conditional = {}): void {
    this.#state.write("setCamera", target, undefined, () => {
      // Its report, made after the frame, carries the count it made.
      if (!this.#model.setCamera(camera, target.panel, this.#revision + 1)) return;
      this.#revision++;
      this.#invalidate(false);
    });
  }

  getDrillRoot(target?: PanelTarget): DrillRoot | undefined {
    return this.#model.items?.drillRoot(target?.panel);
  }

  setDrillRoot(
    node: string | readonly (string | null)[] | null,
    target: PanelTarget & Conditional = {},
  ): void {
    this.#state.write("setDrillRoot", target, undefined, () => {
      const items = this.#items();
      items.by("api", () => items.setDrillRoot(node, target.panel));
    });
  }

  getItemPositions(target?: PanelTarget): ItemPositions {
    return this.#model.items?.positions(target?.panel) ?? {};
  }

  getItems(target: { mark: string } & PanelTarget): DrawnItemsInfo | undefined {
    return this.#model.items?.getItems(target, this.#scene, this.drawnRevision);
  }

  getOmissions(): OmissionReport | undefined {
    // Counts are read of the data as drawn: what is pending is drawn first.
    if (this.#dirty && this.#drawn) this.#render();
    const revision = this.drawnRevision;
    if (revision === undefined) return undefined;
    // The layers a live chart leaves out are exports' alone; the axes and legends it has no room for are its own.
    return { revision, marks: this.#model.omissions(), ...this.#model.omittedForRoom() };
  }

  setItemPosition(
    key: string,
    position: { x: number; y: number } | null,
    target: PanelTarget & Conditional = {},
  ): void {
    this.#state.write("setItemPosition", target, key, () =>
      this.#items().setItemPosition(key, position, target.panel),
    );
  }

  /**
   * What the chart's layout marks drew, and their items' state, with
   * pending changes of options or data drawn first; throws for charts without any.
   */
  #items() {
    const items = this.#plane();
    if (!items) throw new Error("chart: no items to drill or move");
    return items;
  }

  /** As `#items`, or undefined for charts without layout marks, whose views are all the axes'. */
  #plane() {
    if (this.#model.items && this.#panelsChanged && this.#checked !== this.#revision) this.#flush();
    return this.#model.items;
  }

  getPanels(): readonly PanelInfo[] {
    const drawn = this.#model.panels();
    let at = 0;
    // Panels a layout mark drew in have no axes.
    return this.#model.allPanels().map(({ key, label, plot, items }) => ({
      ...(items ? { key, label, plot: { ...plot } } : panelInfo(drawn[at++]!)),
      parent: this.#options.panels?.parentKey(key),
    }));
  }

  toPixel(value: number, { panel, axis }: AxisTarget): number | undefined {
    const scale = this.#axisIn(panel, axis, "toPixel")?.plan.scale;
    if (!scale || !Number.isFinite(value) || scale.breaks?.hides(value)) return undefined;
    return finite(scale.map(value));
  }

  fromPixel(pixel: number, { panel, axis }: AxisTarget): number | undefined {
    const scale = this.#axisIn(panel, axis, "fromPixel")?.plan.scale;
    return scale && Number.isFinite(pixel) ? finite(scale.invert(pixel)) : undefined;
  }

  formatValue(value: number, { panel, axis }: AxisTarget): string | undefined {
    const drawn = this.#panelOf(panel) && this.#axisIn(panel, axis, "formatValue");
    // As the panel's tooltips write values: category axes give "" past their categories.
    return (Number.isFinite(value) && drawn?.format(value)) || undefined;
  }

  inspect(x: number, y: number, { panel, mode }: InspectOptions = {}): Inspection | undefined {
    // Throws for a panel the chart does not have; without one, the panel under the pixel.
    if (panel !== undefined) this.#panelOf(panel);
    return this.#model.inspect(x, y, mode, panel);
  }

  /**
   * Axis `axis` of the panel of the last frame named `panel` (see
   * `#panelOf`), none where it has no such axis; throws, as `where`, for a
   * value axis the chart's `yAxes` does not declare.
   */
  #axisIn(panel: string | undefined, axis: string, where: string): DrawnAxis | undefined {
    const drawn = this.#panelOf(panel);
    if (!isScaleName(axis)) this.#model.instanceOf(axis, undefined, where, false);
    return drawn?.axes.get(axis);
  }

  /**
   * The panel of the last frame named `panel`, which charts of several
   * panels need; throws for one the chart does not have. Undefined for a
   * panel a layout mark drew in, which has no axes.
   */
  #panelOf(panel: string | undefined): DrawnPanel | undefined {
    const panels = this.#model.panels();
    const all = this.#model.allPanels();
    if (panel === undefined) {
      if (all.length > 1) throw new Error("panel: required with several panels");
      return panels[0];
    }
    // Throws for a panel the last frame did not have.
    if (!all.some(({ key }) => key === panel)) this.#model.instanceOf("x", panel, "panel");
    return panels.find(({ key }) => key === panel);
  }

  getLegend(): readonly LegendEntry[] {
    const members = this.#members();
    return this.#model.legendEntries().map(({ key, label, color }) => {
      return { key, label, color, references: this.#references(members([key])) };
    });
  }

  referenceOf<K extends keyof ReferenceOf>(kind: K, key: string): ReferenceOf[K] | undefined {
    if (kind !== "series" && kind !== "item")
      throw new ChartError({
        code: "invalid-option",
        path: "kind",
        message: `chart.referenceOf kind: expected "series" or "item"; received ${JSON.stringify(kind)}`,
      });
    return referenceOf(kind, key, this.#options.marks) as ReferenceOf[K] | undefined;
  }

  /** What legend entries' keys (their own, or their targets) stand for (see `legendMembers`). */
  #members(): (keys: readonly string[]) => LegendMembers {
    const model = this.#model;
    return legendMembers(
      model.hidden,
      model.series().map(({ key }) => key),
    );
  }

  /** What a legend entry acts on, as references name it. */
  #references({ series, items }: LegendMembers): (SeriesReference | ItemReference)[] {
    const { marks } = this.#options;
    return [
      ...series.map((key) => referenceOf("series", key, marks)),
      ...items.map((key) => referenceOf("item", key, marks)),
    ].filter((reference) => reference !== undefined);
  }

  getHiddenKeys({ panel }: { panel?: string | undefined } = {}): readonly string[] {
    const hidden = this.#model.hidden;
    return this.#options.panels?.hiddenKeys(hidden, panel) ?? [...hidden];
  }

  setHiddenKeys(
    keys: readonly string[],
    target: { panels?: PanelVisibility } & Conditional = {},
  ): void {
    this.#state.write("setHiddenKeys", target, undefined, () =>
      this.#setHiddenKeys(keys, target.panels, "api"),
    );
  }

  /** `setHiddenKeys`, as `cause` made it: a method or an option. */
  #setHiddenKeys(
    keys: readonly string[],
    panels: PanelVisibility | undefined,
    cause: ChangeCause,
  ): void {
    const own =
      panels && Object.keys(panels).length
        ? this.#options.panels?.own(panels, this.#model.hidden.panels)
        : new Map();
    if (!own)
      throw new ChartError({
        code: "unsupported",
        path: "panels",
        message: "setHiddenKeys panels: the chart has no subplots; drop panels",
      });
    this.#hide(keys, own, cause);
  }

  setVisibility(
    keys: string | readonly string[],
    visible: boolean,
    target: { panel?: string | undefined } & Conditional = {},
  ): void {
    this.#state.write("setVisibility", target, undefined, () =>
      this.#setVisibility(keys, visible, target.panel, "api"),
    );
  }

  #setVisibility(
    keys: string | readonly string[],
    visible: boolean,
    panel: string | undefined,
    cause: ChangeCause,
  ): void {
    const model = this.#model.hidden;
    const list = typeof keys === "string" ? [keys] : keys;
    // What subplots' legends set of them: in one panel as `panel` says, else let go.
    const own = this.#options.panels?.visibility(model, list, visible, panel);
    if (panel !== undefined && !own)
      throw new Error("setVisibility panel: the chart has no subplots; drop panel");
    const { groups } = model;
    // Kept as what they stand for, as `#hide` keeps them, before any of them goes.
    const hidden = new Set([...model].map((key) => groups.get(key) ?? key));
    for (const key of panel === undefined ? list : []) {
      // A series of a legend group shows and hides with its group's entry.
      const stored = groups.get(key) ?? key;
      if (visible) hidden.delete(stored);
      else hidden.add(stored);
    }
    this.#hide(hidden, own, cause);
  }

  /**
   * Hides what `next` names and shows the rest, and in each of `panels`
   * as it says: how the legends, the visibility methods, and updates that
   * remove marks all hide series and items, reporting once when something
   * changed.
   */
  #hide(
    next: Iterable<string>,
    panels?: Map<string, Map<string, boolean>>,
    cause: ChangeCause = "api",
  ): void {
    const hidden = this.#model.hidden;
    // A series of a legend group goes with its group's entry.
    const keys = new Set<string>();
    for (const key of next) keys.add(hidden.groups.get(key) ?? key);
    if (
      keys.size === hidden.size &&
      [...hidden].every((key) => keys.has(key)) &&
      !(panels && panels !== hidden.panels && (panels.size || hidden.panels.size))
    )
      return;
    // Scenes draw with copies of the model's set, made as they are built.
    hidden.clear();
    for (const key of keys) hidden.add(key);
    if (panels) hidden.panels = panels;
    this.#revision++;
    // Panels' own visibility, and marks or rows hidden, show on the legend through the guide compiler.
    this.#loadCompilers();
    this.#settle();
    this.#invalidate();
    this.#events.emit("visibility", {
      hidden: [...hidden],
      ...this.#options.panels?.overrides(hidden.panels),
      cause,
      revision: this.#revision,
    });
  }

  render(): void {
    // What reads the chart next is to find its points.
    this.#pointsShown = true;
    this.#render();
  }

  /** Draws pending changes now, but points waiting for the painter. */
  #render(): void {
    // The container may have changed since the observer last reported.
    this.#remember();
    this.#settle();
    this.#dirty = true;
    this.#flush();
  }

  toSVG(options: SvgSizing = {}): string {
    checkSizing(options, "toSVG");
    return this[EXPORT_SCENE]((scene, model) => this.#svgOf(scene, model, options));
  }

  toPNG(settings?: { dpi?: number }): Promise<Blob> {
    // The state now, and the fonts it is drawn in, whatever changes while the encoder loads.
    const [svg, scene, faces] = this[EXPORT_SCENE](
      (scene, model) => [this.#svgOf(scene, model, {}, scene), scene, this.#fonts?.faces] as const,
    );
    return import("../image/raster.ts").then((raster) =>
      raster.pngOf(svg, scene, this.root.ownerDocument, ChartError, settings, faces),
    );
  }

  /** The SVG export of a scene of the chart; an image it cannot encode throws, unless `drawn` is to say so. */
  #svgOf(scene: Scene, model: ChartModel, sizing: SvgSizing, drawn?: Scene): string {
    // The page's fonts draw what the chart's do not cover; an export has only the chart's.
    this.#page?.check(scene);
    return renderSvg(scene, {
      ...sizing,
      unkerned: this.#fonts !== undefined,
      idPrefix: `${this.#id}-export`,
      encodeRaster: encodeInPage(this.root.ownerDocument, drawn),
      description: describeChart(model),
    });
  }

  get [EXPORT_FONTS](): Fonts | undefined {
    return this.#options.fonts;
  }

  [EXPORT_SCENE]<T>(
    use: (scene: Scene, model: ChartModel, measure: MeasureText, revision: number) => T,
    check?: ChartCheck,
  ): T {
    // An export shows the latest state at the container's current size: what
    // is pending is drawn first, and no frame is drawn when nothing is, so
    // render listeners may export. What the chart took before the full check
    // loaded is checked first, with the export's.
    checkFully ??= check;
    checkMessages ??= check;
    this.#drainChecks();
    // A chart drawing nothing of its options exports nothing in their place.
    const refusal = this.#refusal ?? this.#compileFailure ?? this.#waits();
    if (refusal) throw refusal;
    this.#remember();
    this.#settle();
    const { width, height } = this.#size();
    if (width !== this.#model.width || height !== this.#model.height) this.#dirty = true;
    let drawn: boolean;
    try {
      drawn = this.#drawPending();
    } catch (error) {
      // Shown and told as a frame failing is; the export fails with it.
      this.#fail(error, "render");
      throw error;
    }
    // An export's caption reads what its marks left out now, as its report
    // does, and says it leaves its layers out (a street map's tiles).
    const live = this.#model.liveLayers;
    this.#model.exporting = true;
    this.#model.captionHold = 0;
    this.#model.liveLayers = undefined;
    try {
      const measure = this.#measure();
      return use(this.#sceneOf(measure, false), this.#model, measure, this.#revision);
    } finally {
      this.#model.exporting = false;
      this.#model.captionHold = 1000;
      this.#model.liveLayers = live;
      // Listeners hear of the frame once the export is made (or failed):
      // what they change then is drawn on the next frame, as after any other.
      if (drawn) this.#finishFrame(true);
    }
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#settleReady?.[1](new DOMException("chart: destroyed before it was ready", "AbortError"));
    this.#settleReady = undefined;
    this.#unchecked = undefined;
    this.#checking = undefined;
    unschedule(this.#scheduled);
    if (this.#describeTimer !== 0) clearTimeout(this.#describeTimer);
    for (const stop of this.#cleanup) stop();
    this.#stopAsking?.();
    this.#unwatchPage?.();
    for (const stop of this.#sources.values()) stop();
    this.#sources.clear();
    clearTimeout(this.#late);
    this.#settleClouds?.();
    this.#cloudsLoading = undefined;
    this.#clouds?.release(this);
    this.#underlay?.dispose();
    this.#controller?.dispose();
    this.#legend.dispose();
    this.#held = null;
    this.#model.items?.disposeControls();
    this.#navigator?.dispose();
    this.#aligned = this.#aligned?.leave();
    this.#rows?.dispose();
    this.#anchors?.dispose();
    // A transition waiting for its first frame leaves the frame's batch;
    // values let go of what they moved.
    this.#animation?.settle();
    this.#values?.dispose();
    this.#events.clear();
    this.#model.dispose();
    this.#scene = undefined;
    this.root.remove();
  }

  /**
   * Draws what changed: the scheduler calls this once a frame, the chart
   * itself when it must draw at once. A frame that fails shows why; the
   * first frame of a chart made to throw (`rethrow`) throws instead.
   * `then` runs after drawing, before anything the frame reports.
   */
  #flush(rethrow = false, then?: () => void): void {
    if (this.#destroyed) return;
    let drawn: boolean;
    try {
      drawn = this.#drawPending();
      const unpainted = this.#scene?.unpainted;
      if (rethrow && unpainted) throw unpainted;
    } catch (error) {
      if (rethrow && this.#options.errorMode === "throw") throw chartError(error, "render");
      this.#failOn(error, "render");
      return;
    }
    this.#finishFrame(drawn, then);
  }

  /**
   * Fails on `error`, met with the options the chart took: once the full
   * check has them, where it is loading, since its refusal says better what
   * is wrong with them, and one mistake is told once.
   */
  #failOn(error: unknown, phase: ChartErrorPhase): void {
    if (this.#unchecked && this.#checking && phase !== "load" && !(error instanceof ChartError)) {
      this.#failing ||= phase === "render";
      this.#unsaid = [error, phase];
    } else this.#fail(error, phase);
  }

  /** Tells what `#failOn` held, which the full check explains no better. */
  #tell(): void {
    const [error, phase] = this.#unsaid ?? [];
    this.#unsaid = undefined;
    if (phase) this.#fail(this.#refusal ?? this.#compileFailure ?? error, phase);
  }

  /**
   * Shows and reports what keeps the chart from drawing (see
   * `ChartOptions.errorMode`): over the last frame where it is still right
   * (`kept`), else in its place. Each change of options or data is
   * reported once, whatever frames fail again for it; the next change tries
   * again. A canvas without a 2D context is reported once, whatever
   * changes, until a frame is drawn whole or fails otherwise.
   */
  #fail(error: unknown, phase: ChartErrorPhase, kept = false): void {
    if (this.#destroyed) return;
    this.#model.items?.stopWaiting();
    const failure = chartError(error, phase);
    // Content that failed to draw leaves the last frame behind; refused
    // options keep the chart as it was.
    if (phase === "render") this.#failing = true;
    const previous = this.#reportedFailure;
    this.#reportedFailure = failure === this.#scene?.unpainted ? null : this.#content;
    const reported = previous === this.#reportedFailure;
    if (this.#options.errorMode !== "throw" && !(reported && this.#failure)) {
      this.#failure?.remove();
      // The chart keeps its size, its drawing hidden under a box saying why.
      if (!kept) {
        const { width, height } = this.#size();
        sized(this.root, width, height);
        this.root.style.visibility = "hidden";
      }
      // The alert's text shows at once, styled once its module loads (an
      // error should not wait for code, nor fail with it).
      const shown = this.root.ownerDocument.createElement("div");
      shown.setAttribute("role", "alert");
      // Where it goes and its size at once, so the chart's room does not change.
      shown.style.cssText = `visibility:visible;position:absolute;inset:0;white-space:pre-line;${kept ? "bottom:auto" : ""}`;
      shown.textContent = `${failureHeading(sayIn(this.#options.messages, undefined), kept)}\n${failure.message}`;
      this.root.append(shown);
      this.#failure = shown;
      import("./failure-style.ts").then(
        ({ styleFailure }) => this.#failure === shown && styleFailure(shown, kept),
        () => {},
      );
    }
    if (!reported) this.#report(failure, "failed");
  }

  /**
   * Only a failed frame is fatal. An unavailable check or controller can
   * reject `ready` while the chart still draws, unlike a layer report
   * ("drawing"), which also leaves `ready` alone.
   */
  #report(failure: ChartError, state: "failed" | "unready" | "drawing" = "drawing"): void {
    // A chart destroyed (a component unmounted) tells no one of what it no longer draws.
    if (this.#destroyed) return;
    failure.fatal = state === "failed";
    if (state !== "drawing") {
      this.#settleReady?.[1](failure);
      this.#settleReady = undefined;
    }
    const { onError } = this.#options;
    try {
      onError?.(failure);
    } catch (thrown) {
      report(thrown);
    }
    this.#events.emit("error", { error: failure });
    if (!onError && !this.#events.has("error")) console.error(failure);
  }

  /**
   * Resolves `ready` once a frame is on screen with the code it waits for
   * (inspections after it carry what the tooltip writers write), and the
   * options it took are checked.
   */
  #ready(): void {
    if (!this.#drawn || this.#compiling || this.#checking) return;
    this.#settleReady?.[0]();
    this.#settleReady = undefined;
  }

  /**
   * Why the chart keeps its last frame, or none, for now: its code is
   * loading, or a transaction has written to a table it reads and not
   * returned (what follows the table's changes would read half of one, and
   * never hear which).
   */
  #waits(): Error | undefined {
    if (this.#compiling && !this.#drawsWithout)
      return new Error("chart: its code has not loaded; await chart.loading");
    for (const source of this.#sources.keys())
      if (untold(source)) return new Error("chart: its data is in a transaction; export after it");
    return undefined;
  }

  /** Draws pending changes, the page's theme among them; whether there were any. */
  #drawPending(): boolean {
    // A configuration waiting for a compiler keeps the last frame, or none;
    // a chart whose options were refused draws nothing until an update; one
    // whose tables are being written draws once told of the writes.
    if (this.#destroyed || this.#refusal || this.#waits()) return false;
    if (this.#alignAsked) {
      this.#alignAsked = false;
      if (this.#aligned?.moves(this.#model.aligned)) this.#dirty = true;
    }
    if (this.#pageChanged && this.#container.isConnected) {
      this.#pageChanged = false;
      this.#followPage();
      const read = (page: ThemeEnvironment) => this.#model.refreshTheme(page);
      if (readPage(this.#container, read, this.#printing)) {
        // New fonts or sizes need margins planned for them: show the new view at once.
        this.#animation?.settle();
        this.#dirty = true;
      }
    }
    // Tiles that came in are painted with the scene on screen (SVG places them itself).
    if (!this.#dirty && this.#repaint && this.#onCanvas && this.#scene) this.#paint(this.#scene);
    // Where they, or the frame before them, lack a 2D context, the whole frame is drawn again.
    const drawn = this.#dirty || (this.#repaint && !!this.#scene?.unpainted);
    this.#repaint = false;
    if (drawn) {
      this.#dirty = this.#panelsChanged = this.#shapeChanged = false;
      this.#draw();
      const early = this.#early;
      if (early) {
        // The first frame, or the first export: with panels to do it in, the
        // chart makes the calls that waited for it, then reports and shares
        // what changed before it and with them, and draws what they change.
        const reports = this.#reports!;
        this.#early = undefined;
        this.#asked = [];
        for (const step of early) step();
        this.#reports = undefined;
        for (const step of reports) step();
        this.#drawPending();
      }
    }
    return drawn;
  }

  /**
   * Draws the cursor, tooltip, and brush, and reports what the frame
   * changed: what is hovered, the camera, and with `drawn`, the frame. A
   * frame that lacked a 2D context fails; a later one of a chart made to
   * throw only tells of it, the chart drawing on without its plot.
   */
  #finishFrame(drawn: boolean, then?: () => void): void {
    const lacking = drawn && this.#scene?.unpainted;
    if (lacking && !(this.#drawn && this.#options.errorMode === "throw")) {
      this.#fail(lacking, "render");
      // Its scales are laid out, for a view a synced chart shared.
      if (!this.#destroyed) then?.();
      return;
    }
    // Kept before listeners hear of the frame, which may draw the next.
    const reported = this.#reportedFailure;
    if (drawn) {
      this.#reportedFailure = lacking ? null : (reported ?? -1);
      this.#drawn = true;
      this.#failing = false;
      this.#unsaid = undefined;
      this.#ready();
      // What showed it could not draw goes.
      if (this.#failure) {
        this.#failure.remove();
        this.#failure = undefined;
        this.root.style.visibility = "";
      }
    }
    then?.();
    // What changed the panels changes what the frame retires (views, a
    // selection), reported with the revision drawn: taken before listeners
    // of its reports make the next frame's changes.
    const cause = this.#panelsCause;
    const revision = drawn ? this.#model.revision : this.#revision;
    const retired = drawn ? this.#model.takeRetired() : [];
    const lost = this.#keepSelection();
    const selections = this.#selectionChanges;
    // What its brush wrote goes with it, unless a later selection wrote over it.
    const release = lost && this.#rows?.release();
    if (drawn) this.#panelsCause = "options";
    // A tree whose data or options lost the node it was drilled into shows an
    // ancestor: reported before listeners of the frame (hover) may drill again.
    const items = drawn ? this.#model.items?.takeFrame(revision, cause) : undefined;
    // Input that waited for this frame picks what it drew, before listeners change it.
    if (drawn) this.#controller?.resolve(revision);
    const scene = this.#scene;
    // Anchors move with what the frame drew, before listeners of its reports can change it.
    this.#anchors?.place();
    const report = () => {
      items?.();
      // Zoomed instances the frame no longer drew are fitted now: reported as
      // a change of view, of what changed the panels.
      this.#reportViews([], cause, undefined, retired, undefined, revision);
      if (lost) {
        const written = release?.(cause, revision);
        // A selection a listener made (or cleared) since takes the place of its report.
        if (this.#selectionChanges === selections)
          this.#emitSelection(null, lost, cause, written, revision);
      }
      this.#drawSelection();
      // A selection draws over the last scene: with no scene and no brush to
      // wait for, what is on screen is the chart's latest revision, which the
      // cursor's input events read as it draws; not while its content fails
      // to draw, which leaves what was on screen.
      const shown = drawn
        ? revision
        : !this.#dirty && !this.#failing && (this.#selection?.kind !== "brush" || this.#brush)
          ? this.#revision
          : this.#shown;
      const rendered = drawn || shown !== this.#shown;
      this.#shown = shown;
      // A scene a listener drew since is the next report's to read (hover).
      if (this.#scene === scene) this.#controller?.draw(drawn);
      if (rendered) this.#events.emit("render", { revision: shown });
      if (lacking && reported !== null) this.#report(lacking);
    };
    this.#finishing.run(report);
  }

  /**
   * Reads input against the frame on screen before any chart draws (see
   * `Scheduled.read`), while that frame shows what the chart shows: with a
   * change waiting to draw, input is read after its draw (`resolve`).
   */
  #read(): (() => void) | undefined {
    if (this.#dirty || this.#pageChanged) return undefined;
    const report = this.#controller?.read();
    return report && (() => this.#finishing.run(report));
  }

  /**
   * Keeps the selection while the instances it belongs to are drawn: what
   * it belonged to when it goes, else undefined.
   */
  #keepSelection(): SelectionOwner | undefined {
    if (!this.#scene) return undefined;
    const model = this.#model;
    // A selection whose instances are gone (their facet values, or a change
    // of how panels share scales) goes too; one whose instance every panel
    // shares follows the panels drawing it.
    const owner = this.#owner;
    if (owner && !owner.plane) {
      const keys = owner.scales.map(({ scale, instance }) => viewKey(scale, instance));
      const kept = keys.every((key) => model.instances.has(key));
      this.#owner = kept ? this.#ownerOf(keys) : null;
    }
    // A map's lasso is on its plane's panels.
    if (!owner || (this.#owner?.panels.length ?? 0)) return undefined;
    this.#selection = null;
    this.#owner = null;
    this.#selectionChanges++;
    return owner;
  }

  /** Draws the selection, or the drag in progress, with the brush. */
  #drawSelection(): void {
    const scene = this.#scene;
    if (!scene) return;
    const panels = this.#model.panels();
    // A drag draws in the panels it would select in, a selection in its own.
    const brush = this.#brush;
    const { panels: keys, y } = (brush?.dragging && this.#controller?.dragged) || {
      panels: this.#owner?.panels,
      y: verticalOf(this.#owner),
    };
    brush?.draw(
      (keys ? panels.filter(({ key }) => keys.includes(key)) : panels).map((panel) =>
        withY(panel, y),
      ),
      scene.theme,
      this.#selection?.kind === "brush" ? this.#selection : null,
    );
  }

  /**
   * What of `clouds`, a scene's (`cloudsIn`), is left out until the painter
   * is here: a large 3D chart, and so many points unless they are on screen
   * already or printed. Others are drawn on the CPU meanwhile.
   */
  #leftOut(clouds: number): number {
    if (!this.#cloudsAsked) return 0;
    if (this.#clouds) return clouds & 2 & ~this.#cloudsFor;
    return clouds & (this.#pointsShown || this.#printing ? 6 : 14);
  }

  /**
   * Paints `scene` on the canvas, but what is left out (`#leftOut`);
   * `loading` settles once that is on screen. Marks of long paths are
   * painted again once what cuts them has loaded.
   */
  #paint(scene: Scene): void {
    const clouds = cloudsIn(scene);
    const usable = this.#clouds?.usable;
    const wanted = paintCanvas(
      this.#canvas!,
      scene,
      {
        painter: this.#clouds ?? undefined,
        owner: this,
        defer: this.#leftOut(clouds),
        print: this.#printing && (clouds & 8) > 0,
      },
      !this.#fonts,
      this.#underlay,
    );
    // A context lost while painting took what it had not copied: once more.
    if (usable && !this.#clouds!.usable) this.#invalidate(false);
    if (wanted)
      this.#largeLoading ??= loadLarge().then(
        () => this.#paintAgain(),
        (error: unknown) => {
          // Nothing is missing from the chart.
          if (wanted === "faster") {
            this.#largeLoading = undefined;
            return;
          }
          if (!this.#lost) this.#report(chartError(error, "load"));
          this.#askAgain();
        },
      );
  }

  #paintAgain(): void {
    this.#largeLoading = undefined;
    this.#repaint = true;
    this.#loaded();
  }

  /**
   * Makes the view changes `change` makes, then reports them as one change
   * of view (see `ViewportEvent`) and shares the view of the sync
   * channel's scale with synced charts. Changes made inside `change` are
   * part of it; changes listeners make are the next ones. Before the
   * first frame, which draws the panels to report it in, the report waits
   * for that frame, of the change since the views were `before`, counted
   * when it was made, with the revision it `made` then.
   */
  #changeView(
    change: () => void,
    cause: ChangeCause,
    panel?: string,
    plane?: PlaneViewChange,
    before: ReadonlyMap<string, Range> = this.#model.views(),
    made?: number,
  ): void {
    if (this.#changingView) {
      change();
      return;
    }
    this.#cause = cause;
    this.#changingView = true;
    try {
      change();
    } finally {
      this.#changingView = false;
    }
    const changed = this.#viewsChanged(before);
    if (changed.length === 0 && !plane) return;
    const revision = made ?? ++this.#revision;
    this.#invalidate(false);
    if (this.#reports) {
      // Reported as the views are then, planes' as axes'.
      this.#reports.push(() =>
        this.#changeView(
          () => {},
          cause,
          panel,
          plane && this.#model.items!.current(plane),
          before,
          revision,
        ),
      );
      return;
    }
    this.#reportViews(changed, cause, panel, [], plane, revision);
    // What a synced chart shared is not shared again.
    if (cause !== "sync") this.#shareView(changed);
  }

  /** The instances (by `viewKey`) whose views are not what they were `before`. */
  #viewsChanged(before: ReadonlyMap<string, Range>): string[] {
    const now = this.#model.views();
    return [...new Set([...before.keys(), ...now.keys()])].filter(
      (key) => !sameRange(before.get(key) ?? null, now.get(key) ?? null),
    );
  }

  /**
   * Shares the view of the viewport channel's scale (in its panel, or
   * every panel's) with its charts, where it changed, as it is now: a
   * listener may have changed it again.
   */
  #shareView(changed: readonly string[]): void {
    const channel = this.#channels.viewport;
    const at = channel && this.#endpoint(channel);
    if (!at) return;
    const scale = channel.scale === "x" ? "x" : at.primary;
    const { group, plan } = at.axes.get(scale)!;
    const key = viewKey(scale, group);
    if (changed.includes(key))
      broadcast(
        "viewport",
        channel.group,
        this.#member,
        yMessage(this.#model.views().get(key) ?? null, scale, plan.scale.type),
      );
  }

  /**
   * Reports a change of view: the instances `changed` (by `viewKey`) as
   * they are now, or the `retired` ones, and every panel still drawing one
   * of them, with a `plane`'s change made with them (see `viewReport`).
   * Delivered once the change before it reached every listener.
   */
  #reportViews(
    changed: readonly string[],
    cause: ChangeCause,
    panel?: string,
    retired: readonly ScaleView[] = [],
    plane?: PlaneViewChange,
    revision = this.#revision,
  ): void {
    if (changed.length === 0 && retired.length === 0 && !plane) return;
    const event = {
      viewRevision: ++this.#viewRevision,
      revision,
      cause,
      ...(panel !== undefined && { panel }),
      ...viewReport(this.#model, changed, retired, plane),
    };
    this.#viewing.run(() => this.#events.emit("viewport", event));
  }

  /**
   * The panel whose scales a sync channel's views and selections are of:
   * its `panel`, or the first drawing the instance every panel shares of
   * the channel's scale (x for both, then y too if one is shared: the
   * left one before the first value axis of panels without one); undefined
   * while the chart draws none.
   */
  #endpoint({ panel, scale }: ChannelOf): DrawnPanel | undefined {
    const panels = this.#model.panels();
    if (panel !== undefined) return panels.find(({ key }) => key === panel);
    const shared = ({ axes }: DrawnPanel, axis: string) => axes.get(axis)!.group === "";
    const along = panels.filter((drawn) => scale === "y" || shared(drawn, "x"));
    const y = (left: boolean) =>
      along.find((drawn) => (drawn.primary === "y") === left && shared(drawn, drawn.primary));
    return scale === "x"
      ? along[0]
      : (y(true) ?? y(false) ?? (scale === "y" ? undefined : along[0]));
  }

  /**
   * Draws on the next frame. Changes of view (`panels` false) keep the
   * panels and their scales, and others but those of `shape` how they
   * share scales, which `#current` then need not draw.
   */
  #invalidate(panels = true, shape = panels) {
    this.#dirty = true;
    if (panels) this.#panelsChanged = true;
    if (shape) this.#shapeChanged = true;
    schedule(this.#scheduled);
  }

  // The synchronous first frame can precede the observer's first answer.
  // An underlay must wait for that answer before requesting anything.
  #inView = typeof IntersectionObserver === "undefined";
  #covered = false;

  setCovered(covered: boolean): void {
    if (this.#destroyed || this.#covered === covered) return;
    this.#covered = covered;
    this.#setVisible(this.#inView);
  }

  /** `print` is true while the page prints, covered charts too. */
  #setVisible(inView: boolean, print = false) {
    this.#inView = inView;
    const visible = inView && (print || !this.#covered);
    // Its points are left out.
    if (print && this.#late) this.#dirty = true;
    // Paper is read as a page of its own.
    if (print !== this.#printing && this.#unwatchPage) this.#pageChanged = true;
    this.#printing = print;
    this.#scheduled.visible = visible;
    // Replan the current view before resuming any pending tile loads.
    if (visible) this.#underlay?.resume();
    // A chart scrolled away shows the view asked for when it returns.
    if (!visible) this.#settle();
    if (visible && (this.#dirty || this.#pageChanged || this.#alignAsked || this.#repaint))
      schedule(this.#scheduled);
  }

  /** Automatic follow-up frames wait offscreen as scheduled ones do.
   * A chart waiting for its first frame must still settle readiness. */
  #loaded(): void {
    if (this.#scheduled.visible || !this.#drawn) this.#flush();
    else this.#ready();
  }

  /**
   * Loads the compilers the configuration waits for, and draws once they
   * are here and the chart is in view. The load rejects when
   * one cannot load or refuses the configuration, and the chart draws
   * nothing more until an update loads them or needs them no more.
   */
  #loadCompilers(): void {
    const lacks = this.#model.lacks();
    this.#drawsWithout = lacks.indexOf(true) > 2;
    if (!lacks.includes(true)) {
      this.#compiling = this.#compileFailure = undefined;
      return;
    }
    if (this.#compiling && !this.#compileFailure) return;
    this.#compileFailure = undefined;
    // A load an update made needless since (`#compiling` moved on) leaves the chart as it is.
    let compiling: Promise<void> | undefined;
    const fail = (phase: ChartErrorPhase) => (error: unknown) => {
      if (this.#compiling === compiling) {
        this.#compileFailure = chartError(error, phase);
        // Before it is told of, as who hears may update the chart.
        if (phase === "load") this.#askAgain();
        this.#failOn(error, phase);
      }
      throw error;
    };
    compiling = Promise.all(
      lacks.map((lack, i) => {
        if (lack)
          imports[i] ??= COMPILERS[i]!().then(
            (compiler) => {
              compilers[i] = compiler as never;
            },
            (error: unknown) => {
              // The chart asks again, though browsers that keep a failed
              // module's result reject it until the page reloads.
              imports[i] = undefined;
              throw error;
            },
          );
        return lack && imports[i];
      }),
    ).then(() => {
      if (this.#compiling !== compiling) return;
      // What fails from here on is news, though the options are those told of as this load failed.
      if (this.#lost > 0) this.#reportedFailure = -1;
      try {
        readPage(this.#container, (page) => this.#model.use(compilers, page));
      } catch (error) {
        // A compiler refuses the configuration: nothing is drawn until an update.
        fail("compile")(error);
      }
      this.#compiling = undefined;
      // An update while they loaded may need another.
      this.#loadCompilers();
      if (this.#compiling) return this.#compiling;
      this.#invalidate();
      this.#loaded();
    }, fail("load"));
    // Reported as it fails; `loading` rejects for those who ask.
    compiling.catch(() => {});
    this.#compiling = compiling;
  }

  /**
   * Measures with `fonts` from now on, their faces claimed on the page and
   * registered with it; once faces load, the chart is laid out and drawn again.
   */
  #useFonts(fonts: unknown): void {
    checkFonts(fonts, "chart");
    if (fonts === this.#fonts) return;
    const document = this.root.ownerDocument;
    const page = fonts?.[USE_FONTS](document);
    this.#fonts = fonts;
    this.#page = page;
    this.#fontsMeasure = page?.measure;
    // Supplied fonts measure glyph by glyph: the chart's text is drawn so.
    const style = this.root.style;
    style.fontKerning = style.fontVariantLigatures = fonts ? "none" : "";
    const loaded = page?.loaded?.then(() => {
      if (this.#fontsLoading === loaded) this.#fontsLoading = undefined;
    });
    this.#fontsLoading = loaded;
  }

  /** The model's scene, its colors and fonts read of the page. */
  #sceneOf(measure: MeasureText, clouds: boolean): Scene {
    // The revision drawn, which its records, `render`, and input events carry.
    this.#model.revision = this.#revision;
    this.#model.touch = this.#coarse?.matches ? 44 : 0;
    const aligned = this.#aligned;
    this.#model.alignFloors = aligned?.floors();
    const scene = readPage(this.#container, (page) => this.#model.scene(measure, clouds, page));
    // The group hears what the layout took, and of floors it refused, once an epoch.
    const laid = this.#model.aligned;
    const refusal = aligned && laid && aligned.report(laid);
    if (refusal) this.#report(refusal);
    return scene;
  }

  /**
   * How many changes what `source` reports makes: a table's, its write; a
   * view's, the changes of its own query or restriction since it last
   * reported (nested ones included). A view reports its table's writes
   * too, which the table (always a mark's, so read too) counts.
   */
  #counts(source: Table | RowView): number {
    if (!("source" in source)) return 1;
    const now = source.queryRevision;
    const own = now - this.#seen.get(source)!;
    this.#seen.set(source, now);
    return own;
  }

  /** What the chart measures text with: its fonts, or its document's canvas. */
  #measure(): MeasureText {
    return this.#fontsMeasure ?? this.#snapshotMeasure ?? measurer(this.root.ownerDocument);
  }

  #applyOptions() {
    const options = this.#options;
    this.root.setAttribute(
      "aria-label",
      titleText(options.title) ?? this.#model.say("chart", "Chart"),
    );
    // Re-subscribe to the tables the marks read, to the views of rows they
    // show, and to custom marks, which tell of their drawing changing.
    const sources = new Set<Table | RowView | Mark>(
      options.marks.flatMap((mark) => {
        const view = viewOf(mark);
        const read: (Table | RowView | Mark)[] = view ? [...tablesOf(mark), view] : tablesOf(mark);
        if ((mark as Mark).subscribe) read.push(mark as Mark);
        return read;
      }),
    );
    for (const [source, stop] of this.#sources) {
      if (!sources.has(source)) {
        stop();
        this.#sources.delete(source);
      }
    }
    for (const table of sources) {
      if (this.#sources.has(table)) continue;
      // What a custom mark's `draw` paints changed (`redraw()`): the next
      // frame draws it, at a new revision, which a frame of values moving
      // reports too (their frames call `draw` as it is then). Its records
      // and failures are new, as a change of data's are.
      if ("spec" in table) {
        this.#sources.set(
          table,
          table.subscribe!(() => {
            this.#values?.redrawn();
            this.#content++;
            this.#model.revision = ++this.#revision;
            this.#invalidate(false);
          }),
        );
        continue;
      }
      if ("source" in table) this.#seen.set(table, table.queryRevision);
      this.#sources.set(
        table,
        table.subscribe((change?: TableChange) => {
          // A view telling of its table's write leaves it to the table,
          // which says what changed.
          const own = this.#counts(table);
          if (own === 0) return;
          // New data shows at once: a moving view would plan from stale
          // data. Changed values may move there from what is on screen,
          // unless something inspects or presses it or moves its view.
          const busy = this.#animation?.playing || this.#controller?.busy;
          this.#values?.changed(
            busy || !this.#scheduled.visible ? undefined : this.#scene,
            change,
            this.#drawTime,
          );
          this.#animation?.settle();
          this.#cause = this.#panelsCause = "data";
          this.#content++;
          this.#revision += own;
          // A facet's panels are its data's, as a category axis' categories are.
          this.#invalidate(
            true,
            !!this.#options.facet ||
              [...this.#model.instances.values()].some(({ type }) => type === "band"),
          );
        }),
      );
    }
    this.#leaveSync?.();
    this.#channels = channelsOf(options.interaction?.sync);
    this.#leaveSync = join(this.#channels, this.#member);
    if (this.#brush) this.#brush.mode = options.interaction?.brush;
    // The chart's settings, and subplots' own, which may brush or pan where the chart's do not.
    const settings = [
      options.interaction,
      ...(options.panels?.declared ?? []).map((p) => p.interaction),
    ];
    // Until the controller sets the policy its bindings call for, touches
    // drag along x (where most charts pan and brush) and scroll the page up and down.
    if (!this.#controller)
      this.root.style.touchAction = settings.some((own) => own?.pan || own?.zoom || own?.brush)
        ? "pan-y"
        : "";
    if (
      settings.some(
        (own) => own?.brush || own?.bindings?.some(({ action }) => action.type === "brush"),
      )
    )
      this.#loadBrush();
    if (options.animation) this.#loadAnimation();
    if (typeof options.animation === "object" && options.animation.values) this.#loadValues();
    this.#controller?.configure();
    // A chart joins its alignment group before it draws, so that it draws aligned.
    this.#aligned = options.align
      ? options.align.join(this.#alignMember, this.#aligned)
      : this.#aligned?.leave();
    // The navigator's sliders stay as options change, keeping their focus,
    // and go when it does.
    this.#navigator =
      options.navigator?.mount(
        this.#navigator,
        () => import("./navigator.ts"),
        this as Chart,
        this.#model,
      ) ?? this.#navigator?.dispose();
    const chart = this;
    this.#rows =
      options.rowSelection?.mount(
        this.#rows,
        this.#model,
        {
          get selection() {
            return chart.selection;
          },
          // The brush goes as the change that replaced its rows: a click's, another writer's.
          clear: (cause) => this.#selectAs(null, {}, cause),
          render: () => this.#render(),
        },
        this.#events,
        () => this.#invalidate(false),
        () => {
          // A frame renders the change, which may draw nothing new.
          schedule(this.#scheduled);
          return ++this.#revision;
        },
        () => this.#controller?.keyboard ?? null,
        this.#live,
      ) ?? this.#rows?.dispose();
    this.#loadControls();
    this.#followPage();
  }

  /**
   * Watches the page for a switch of themes while the chart's theme follows
   * it, or the colors and fonts the chart has read of it (its styles', its
   * marks', its scales') may change with it; reads it again then.
   */
  #followPage(): void {
    // Anew each time: the chart may have moved to another place of the page.
    this.#unwatchPage?.();
    this.#unwatchPage = undefined;
    if (!themeReadsPage(this.#options.theme) && !this.#model.readsPage) return;
    if (!this.#container.isConnected) this.#pageChanged = true;
    else
      this.#unwatchPage = watchPage(this.#container, () => {
        this.#pageChanged = true;
        schedule(this.#scheduled);
      });
  }

  /** Measures the container and caches the size where the observer keeps it current. */
  #remember(): { width: number; height: number } {
    const container = this.#container;
    // Inline hosts have no box of their own and get no resize notifications
    // when they reflow, so they are measured on every frame instead.
    const { display } = getComputedStyle(container);
    if (display === "inline" || display === "contents") {
      this.#containerSize = undefined;
      return container.getBoundingClientRect();
    }
    this.#room = roomIn(container, this.root, this.#room);
    this.#containerSize = this.#room;
    return this.#room;
  }

  #size(): { width: number; height: number } {
    const { width, height } = this.#options;
    // A chart of a given size has no container to measure, which would lay out the page.
    const box =
      width !== undefined && height !== undefined
        ? { width, height }
        : (this.#containerSize ?? this.#remember());
    return {
      width: Math.round(width ?? (box.width || 640)),
      height: Math.round(height ?? (box.height || DEFAULT_HEIGHT)),
    };
  }

  /**
   * Whether scenes may leave large point series to the GPU painter: unless
   * WebGL2 is unavailable or SVG is forced. The painter is loaded the first
   * time a scene holds a cloud, so other charts never download it.
   */
  #cloudsAllowed(): boolean {
    if (this.#options.renderer === "svg" || this.#clouds === null) return false;
    // After a lost context, a fresh painter is loaded.
    if (this.#clouds && !this.#clouds.usable) {
      this.#clouds = undefined;
      this.#cloudsFor = 0;
    }
    return true;
  }

  /**
   * Takes the page's painter at once if it is loaded with the `parts` needed
   * beyond 2D points (bits 2 and 4 of `cloudsIn`), or WebGL2 is known to be
   * unavailable; otherwise loads the painter and those parts.
   */
  #loadClouds(parts: number): void {
    if (this.#cloudsAsked) return;
    const ready = webgl?.loadedPainter(parts);
    if (ready !== undefined) {
      this.#clouds = ready;
      this.#cloudsFor |= parts;
      return;
    }
    this.#cloudsAsked = true;
    // Held weakly: a request that never answers would keep a destroyed chart.
    const held = new WeakRef(this);
    import("../render/webgl.ts")
      .then((module) => {
        webgl = module;
        return module.painterFor(parts);
      })
      .catch(() => undefined)
      .then((painter) => {
        const chart = held.deref();
        if (!chart) return;
        chart.#cloudsAsked = false;
        chart.#clouds = painter ?? null;
        chart.#cloudsFor |= parts;
        chart.#drawClouds();
      });
  }

  /** Draws, at once in view, what waited for the painter, and settles `#cloudsLoading`. */
  #drawClouds(): void {
    clearTimeout(this.#late);
    const settle = this.#settleClouds;
    this.#cloudsLoading = undefined;
    this.#dirty = true;
    this.#loaded();
    // A scene that needs another part meanwhile loads it, which `loading`
    // waits for too.
    settle?.(this.#cloudsLoading);
  }

  #draw() {
    const { width, height } = this.#size();
    const window = this.root.ownerDocument.defaultView;
    // Hosts measured each frame change size without the resize observer.
    if (width !== this.#model.width || height !== this.#model.height) this.#animation?.settle();
    this.#model.setSize(width, height, window?.devicePixelRatio ?? 1);
    sized(this.root, width, height);
    const measure = this.#measure();
    const cloudsAllowed = this.#cloudsAllowed();
    const animation = this.#animation;
    if (animation?.playing) {
      const plan = () => {
        this.#sceneOf(measure, cloudsAllowed);
        return this.#model.panels()[0]?.axes;
      };
      if (animation.step(plan, this.#drawTime)) this.#invalidate(false);
    }
    const started = performance.now();
    // Changed values on their way draw the scene they move to, which stays
    // the model's last, with its marks and axes between.
    const build = () => this.#sceneOf(measure, cloudsAllowed);
    let scene = this.#values?.frame(build, this.#drawTime) ?? build();
    if (this.#values?.playing) this.#invalidate(false);
    // A drawing without a canvas painter (another library's) keeps the
    // scene in SVG, where everything paints in its order: points too, on the CPU.
    const svg = scene.panels.some((panel) => panel.marks.some((mark) => !mark.draw.canvas));
    if (svg && cloudsIn(scene) & 7) scene = this.#sceneOf(measure, false);
    // Its scopes are the state's from now, before listeners write against
    // them: those of the first scene are the chart's from its start.
    this.#state.own();
    this.#scene = scene;
    // What the scene read of the page may change with it.
    if (!this.#unwatchPage) this.#followPage();
    this.#underlay ??= scene.panels
      .find((panel) => panel.basemap)
      ?.basemap?.underlay({
        root: this.root,
        visible: () => this.#inView && !this.#covered,
        repaint: () => {
          this.#repaint = true;
          schedule(this.#scheduled);
        },
        invalidate: () => this.#invalidate(false),
        report: (error) => this.#report(error),
        onFacesLoaded: (changed) => onFacesLoaded(this.root.ownerDocument, changed),
        note: (layers) => {
          this.#model.liveLayers = layers;
        },
      });
    this.#underlay?.update(scene);
    const clouds = cloudsIn(scene);
    // The parts the scene needs that the painter was not loaded with. A
    // null painter means WebGL is unavailable; it is not loaded again.
    const parts = clouds & 6 & ~this.#cloudsFor;
    if (clouds & 7 && this.#clouds !== null && (!this.#clouds || parts)) this.#loadClouds(parts);
    // A hydrated chart shows its server markup until what it leaves out, or
    // a network's painter, is here.
    const left = this.#leftOut(clouds);
    if (left & 8)
      this.#late ??= setTimeout(() => {
        this.#pointsShown = true;
        this.#drawClouds();
      }, PATIENCE);
    else this.#late = void clearTimeout(this.#late);
    // Nothing waits for a painter where there is nothing to draw with it,
    // or a canvas has the points.
    if (!(clouds & 7) || (clouds & 8 && !left)) {
      this.#settleClouds?.();
      this.#cloudsLoading = undefined;
    } else if (this.#cloudsAsked)
      this.#cloudsLoading ??= new Promise((settle) => {
        this.#settleClouds = settle;
      });
    if (this.#hydrating && left) return;
    this.#hydrating = false;
    this.#pointsShown = clouds > 15 && !(left & 8);

    const renderer = this.#options.renderer ?? "auto";
    const auto = !svg && renderer === "auto";
    const past = (count: number, was: boolean) => (was ? count >= SVG_BELOW : count > CANVAS_ABOVE);
    const many = auto
      ? past(scene.vertices, this.#onCanvas && !this.#forCells)
      : !svg && renderer === "canvas";
    this.#forCells = auto && !many && past(weightOf(scene), this.#onCanvas);
    this.#onCanvas = many || this.#forCells;
    this.#underlay?.frame(scene, this.#onCanvas);
    if (this.#onCanvas) {
      if (!this.#canvas) {
        this.#canvas = this.root.ownerDocument.createElement("canvas");
        this.#canvas.setAttribute("aria-hidden", "true");
        // Left to right, as the SVG layer is: text of one direction in both.
        this.#canvas.style.cssText = "position:absolute;left:0;top:0;direction:ltr";
        this.root.prepend(this.#canvas);
      }
      sized(this.#canvas, width, height);
      this.#paint(scene);
    } else if (this.#canvas) {
      // Release the backing store when marks move back to SVG.
      this.#canvas.width = 0;
      this.#canvas.height = 0;
      this.#canvas.remove();
      this.#canvas = null;
    }
    // Uploads this chart no longer draws are released.
    this.#clouds?.endFrame(this);
    this.#svg.render(scene, {
      marks: !this.#onCanvas,
      unkerned: this.#fonts !== undefined,
      underlay: this.#underlay,
    });
    this.#legend.update(guidesOf(scene, "legend"), scene.theme, this.#model.say);
    this.#model.items?.drawControls(scene);
    this.#drawTime = this.#scheduled.cold ? 0 : performance.now() - started;
    this.#scheduled.cold = false;
    this.#describe();
  }

  /**
   * Makes the view changes `change` makes, moving the axes (or a map's or
   * network's plane) there gradually where `animation` allows: in a chart
   * of one panel, on screen, and not linked to others.
   */
  #animated(change: () => void): void {
    const animation = this.#animation;
    const panels = this.#model.panels();
    const { config } = this.#model;
    const movable =
      animation &&
      panels.length <= 1 &&
      !config.facet &&
      !config.panels &&
      !config.interaction?.sync &&
      this.#scheduled.visible &&
      this.#scene &&
      // 3D clouds stay put; points and networks move whichever painter draws them.
      !(cloudsIn(this.#scene) & 2);
    // What is on screen: no scene is drawn until the next frame. A chart
    // without panels of axes may move its plane.
    const from = panels[0]?.axes;
    this.#settle();
    // The transition starts before the change reports itself, so viewport
    // listeners that draw, stream data, or change options end it as usual.
    if (movable && animation!.start(from, this.#options.animation, this.#drawTime))
      this.#invalidate(false);
    change();
  }

  /**
   * Ends values on their way, or shown part way, and draws the new ones
   * now, before input reads them (a click may come before the next frame).
   */
  #showValues(): void {
    if (!this.#values?.settle()) return;
    this.#invalidate(false);
    this.#flush();
    // What render listeners changed meanwhile shows at once too: input reads it next.
    this.#values?.settle();
  }

  /** Ends a change of view or values playing and draws where it was going. */
  #settle(): void {
    const values = this.#values?.settle();
    if (!values && !this.#animation?.playing) return;
    this.#animation?.settle();
    this.#invalidate(false);
  }

  /**
   * Has the controls the chart's layout mark asks for (see controls.ts),
   * following the options, loading them the first time; controls of
   * another kind go.
   */
  #loadControls(): void {
    this.#model.items?.updateControls(
      (kind) =>
        import("./layout-controls.ts").then(({ mountControls }) =>
          mountControls(kind, {
            chart: this,
            model: this.#model,
            overlay: () => this.#svg.overlay(),
            live: this.#live,
            legend: this.#legend.element,
            invalidate: () => this.#invalidate(false),
            cursor: () => this.#controller?.keyboard ?? undefined,
            normalize,
            select: (selection, panel, cause) =>
              this.#selectAs(selection, panel === undefined ? {} : { panel }, cause),
          }),
        ),
      // Drills and moves of maps and networks report themselves; views as
      // the axes' do, in order with them.
      (...[type, change]) => {
        const items = this.#model.items!;
        const [cause, counted] = [items.cause, items.revision];
        // What listeners change in turn is theirs, made as a method's.
        items.by("api", () => {
          if (type === "viewport") this.#changeView(() => {}, change.cause, change.panel, change);
          else {
            // A camera counted when it was set, and a drill root a frame
            // reconciled with the change it drew: each reports that count.
            if (type !== "camera" && counted === undefined) this.#revision++;
            if (type !== "camera") this.#invalidate(false);
            const revision = counted ?? this.#revision;
            this.#events.emit(type, { ...change, cause, revision } as never);
          }
        });
      },
    );
  }

  /**
   * Keeps input that arrives before the controller, which plays it once it
   * is attached: hover as its latest position, presses whole (their start,
   * their path, and their end), keys and wheel steps in order. What the
   * controller would take is taken in the event itself, since it cannot be
   * later (the browser's default prevented, the pointer captured). Drag
   * bindings take matching presses now; wheel presets take matching steps.
   */
  #gate(): void {
    const hold = (event: Event): void => {
      const held = this.#held;
      if (event.type === "keydown") this.#legendKey(event as KeyboardEvent);
      // Input inside an anchor is the application's.
      if (this.#controller || !held || this.#anchors?.layer.contains(event.target as Node)) return;
      this.#loadController().catch(() => {});
      // The plot it is over, of marks along axes or a layout mark's (for
      // menus, and subplots of settings of their own, whose input it is).
      const menu = event.type === "contextmenu";
      let key: string | undefined;
      if (
        event instanceof MouseEvent &&
        (menu || this.#options.panels?.list.some((p) => p.interaction))
      ) {
        const box = this.root.getBoundingClientRect();
        const [x, y] = [event.clientX - box.left, event.clientY - box.top];
        key = this.#model.panelAt(this.#model.allPanels(), x, y)?.key;
      }
      const { pan, zoom, brush, bindings } = this.#model.interactionOf(key) ?? {};
      const panning = pan ?? zoom;
      if (event.type === "wheel") {
        // The wheel sideways pans; with Ctrl or ⌘ held, it zooms.
        const wheel = event as WheelEvent;
        const sideways = Math.abs(wheel.deltaX) > Math.abs(wheel.deltaY) || wheel.shiftKey;
        if (sideways ? panning && panning !== "y" : zoom && (wheel.ctrlKey || wheel.metaKey))
          event.preventDefault();
      } else if (event.type === "keydown") {
        const key = (event as KeyboardEvent).key;
        if (event.target !== this.root) return;
        // The keys the chart reads, and with zoom + and −, 0: not the page's.
        const zooms = zoom && ["+", "-", "=", "0"].includes(key);
        if ((NAVIGATION_KEYS.includes(key) && key !== "Enter") || zooms) event.preventDefault();
      } else if (menu) {
        // Unheard, a secondary press is the browser's, and not played;
        // heard, it opens no browser menu over a plot.
        if (!this.#events.has("contextMenu")) return;
        if (key !== undefined) event.preventDefault();
      } else if (event.type === "pointerdown") {
        // Matching drags own their pointer and suppress native text selection.
        const pointer = event as PointerEvent;
        const action = bindings?.find(
          ({ gesture }) =>
            gesture.type === "drag" &&
            (gesture.button ?? 0) === pointer.button &&
            (!gesture.pointer || gesture.pointer === pointer.pointerType) &&
            (["shift", "ctrl", "alt", "meta"] as const).every(
              (key) => pointer[`${key}Key`] === !!gesture.modifiers?.includes(key),
            ),
        )?.action.type;
        const drags = action
          ? action !== "pageScroll"
          : pointer.button === 0 &&
            !pointer.ctrlKey &&
            !pointer.altKey &&
            !pointer.metaKey &&
            (panning || brush);
        if (drags && !(pointer.target as Element).closest?.("button")) {
          event.preventDefault();
          // No ring for it until a key is pressed (see press-focus.ts).
          this.root.focus({ preventScroll: true, focusVisible: false });
          this.root.setPointerCapture?.(pointer.pointerId);
        }
      } else if (
        event.type === "pointermove" &&
        held.at(-1)?.type === event.type &&
        // Without a press, only where the pointer is now matters; a press keeps its path.
        (held.length > HELD_MOVES || !held.some((e) => e.type === "pointerdown"))
      )
        held.pop();
      held.push(event);
    };
    for (const type of HELD) {
      this.root.addEventListener(type, hold);
      this.#cleanup.push(() => this.root.removeEventListener(type, hold));
    }
  }

  /**
   * Arrow keys, Home, and End move the focus between the legends' entries:
   * with or without a controller, so that a key pressed next is on the
   * entry they went to.
   */
  #legendKey(event: KeyboardEvent): void {
    const { parentElement, previousElementSibling, nextElementSibling } = event.target as Element;
    const { element } = this.#legend;
    if (parentElement !== element) return;
    // In the order of `NAVIGATION_KEYS`: left, right, up, down, Home, End.
    const to = [
      previousElementSibling,
      nextElementSibling,
      previousElementSibling,
      nextElementSibling,
      element.firstElementChild,
      element.lastElementChild,
    ][NAVIGATION_KEYS.indexOf(event.key)];
    const { ctrlKey, altKey, metaKey, shiftKey } = event;
    // An entry alone leaves the keys to the page.
    if (to === undefined || !element.children[1] || ctrlKey || altKey || metaKey || shiftKey)
      return;
    event.preventDefault();
    (to as HTMLElement | null)?.focus();
  }

  /** Has `loading` wait for the controller to attach; it rejects where `attached` does. */
  #awaitController(attached: Promise<void>): void {
    const loading = attached.then(() => {
      if (this.#controllerLoading === loading) this.#controllerLoading = undefined;
    });
    // `loading` reports a failure; unread, it is no unhandled rejection.
    loading.catch(() => {});
    this.#controllerLoading = loading;
  }

  /** Loads the controller again, and holds input for it, where the chart was left without one. */
  #reloadController(): void {
    if (this.#controller || this.#held !== null) return;
    this.#held = [];
    this.#attaching = undefined;
    this.#awaitController(this.#loadController());
  }

  /**
   * Asks again for code that did not load, and without which the chart is
   * blank or takes no input: after a second, then after twice as long each
   * time, or as the page comes back online.
   */
  #askAgain(): void {
    if (this.#destroyed) return;
    this.#stopAsking?.();
    const again = () => {
      this.#stopAsking?.();
      this.#lost++;
      if (this.#compileFailure?.phase === "load") this.#loadCompilers();
      // One that refused the options waits for others.
      if (this.#inputLost) this.#reloadController();
      if (this.#largeLoading) this.#paintAgain();
    };
    const timer = setTimeout(again, Math.min(1000 * 2 ** this.#lost, LONGEST_WAIT));
    window.addEventListener("online", again);
    this.#stopAsking = () => {
      clearTimeout(timer);
      window.removeEventListener("online", again);
      this.#stopAsking = undefined;
    };
  }

  /** Imports the controller, once, and attaches it when it arrives. */
  #loadController(): Promise<void> {
    this.#attaching ??= loadControllers().then(
      // A drag held for the controller needs the brush, should it brush,
      // and the panels it lands in, which a chart waiting for code draws once it has it.
      async (module) => {
        this.#inputLost = false;
        await Promise.all([this.#brushLoading, this.#compiling?.catch(() => {})]);
        if (!this.#destroyed && !this.#controller) this.#attach(module);
        // What attaching started to load (crosshair labels, tooltip content) is part of it.
        await Promise.all(this.#controller?.loading ?? []).catch((error: unknown) => {
          this.#report(chartError(error, "load"), "unready");
          throw error;
        });
      },
      (error: unknown) => {
        // The chart still draws and answers, without input: said (once), not shown.
        this.#stopHolding();
        const told = this.#inputLost;
        this.#inputLost = true;
        this.#askAgain();
        if (!told) this.#report(chartError(error, "load"), "unready");
        throw error;
      },
    );
    return this.#attaching;
  }

  /**
   * Without a controller the chart draws, reports, and answers its methods,
   * but takes no input: what was held goes, and nothing more is.
   */
  #stopHolding(): void {
    for (const event of this.#held ?? []) {
      const { pointerId } = event as PointerEvent;
      // A press may have ended since, and its capture with it.
      if (event.type === "pointerdown" && this.root.hasPointerCapture?.(pointerId))
        this.root.releasePointerCapture(pointerId);
    }
    this.#held = null;
  }

  /**
   * Attaches the controller, which plays what input arrived before it. One
   * that refuses the options (their bindings) is reported, and leaves the
   * chart without one.
   */
  #attach({ Interaction }: typeof import("./interaction.ts")): void {
    let controller: InstanceType<typeof Interaction>;
    try {
      controller = new Interaction(this.#host(), KIT);
    } catch (error) {
      // Options it refuses (their bindings) are the chart's: it draws none of them.
      this.#stopHolding();
      this.#refusal = chartError(error, "validate");
      this.#failOn(error, "validate");
      throw error;
    }
    this.#controller = controller;
    const held = this.#held ?? [];
    this.#held = [];
    controller.play(held);
    schedule(this.#scheduled);
  }

  /** What the chart lends its controller. */
  #host(): InteractionHost {
    return {
      root: this.root,
      model: this.#model,
      overlay: () => this.#svg.overlay(),
      onCanvas: () => this.#onCanvas,
      live: this.#live,
      legend: this.#legend,
      anchors: () => this.#anchors?.layer,
      members: () => this.#members(),
      references: (keys) => this.#references(this.#members()(keys)),
      events: this.#events,
      id: this.#id,
      options: () => this.#options,
      scene: () => this.#scene,
      revision: () => this.#content,
      drawnRevision: () => this.#shown,
      count: () => ++this.#revision,
      schedule: () => schedule(this.#scheduled),
      report: (error, phase) => this.#report(chartError(error, phase), "unready"),
      invalidate: () => this.#invalidate(false),
      finishFrame: () => this.#finishFrame(false),
      stale: () => this.#panelsChanged,
      current: () => {
        this.#showValues();
        if (this.#dirty) this.#flush();
        this.#values?.settle();
      },
      showValues: () => this.#showValues(),
      settle: () => this.#settle(),
      animated: (change) => this.#animated(change),
      changeView: (change, cause, panel) => this.#changeView(change, cause, panel),
      select: (selection, at, cause) => this.#selectIn(selection, at, true, undefined, cause),
      preview: (selection, at, phase, cause) => {
        // A cancel reports the selection there is; with live bindings, it is written back.
        const [shown, owner] =
          phase === "cancel" ? [this.#selection, this.#owner] : this.#brushOf(selection, at);
        const written = this.#rows?.brushed(shown, owner, true, cause, this.#revision, phase);
        this.#emitSelection(shown, owner, cause, written, this.#revision, phase);
      },
      selection: () => this.#selection,
      owner: () => this.#owner,
      rows: () => this.#rows,
      brush: () => this.#brush,
      brushLoading: () => this.#brushLoading,
      cursorScale: () => this.#channels.cursor?.scale,
      shareCursor: (value, panel) => {
        const channel = this.#channels.cursor;
        if (!channel) return;
        // A channel naming a panel carries the cursor over the panels drawing
        // its scale only: along y, its first value axis, which the value is on.
        const at = channel.panel === undefined ? panel : this.#endpoint(channel);
        const scale = at && channel.scale === "y" ? at.primary : "x";
        const drawn = at?.axes.get(scale);
        const same =
          drawn &&
          panel &&
          (scale === "x" || panel.primary === scale) &&
          panel.axes.get(scale)!.group === drawn.group;
        broadcast(
          "cursor",
          channel.group,
          this.#member,
          same && value !== null ? yMessage(value, scale, drawn.plan.scale.type) : null,
        );
      },
      cursor: () => this.#cursor,
      cause: () => this.#cause,
    };
  }

  /**
   * Loads the brush the first time a chart brushes or shows a selection.
   * The selection itself is kept without it, and a drag made before it
   * loads is drawn, or selects, once it has.
   */
  #loadBrush(): void {
    if (this.#brush || this.#brushLoading) return;
    this.#brushLoading = import("./brush.ts")
      .then(({ Brush }) => {
        if (this.#destroyed) return;
        this.#brush = new Brush(this.root.ownerDocument, `${this.#id}-brush`, normalize, () =>
          this.#svg.overlay(),
        );
        this.#brush.mode = this.#options.interaction?.brush;
        // A selection made while it loaded shows now, or when the chart is
        // back on screen if it left while the brush loaded.
        if (this.#selection) this.#invalidate(false);
      })
      // Without it, selections are kept and reported but not drawn.
      .catch(() => {})
      .finally(() => {
        this.#brushLoading = undefined;
      });
  }

  /**
   * Loads the animation module the first time a chart asks for `animation`,
   * which checks each option's easing.
   */
  #loadAnimation(): void {
    this.#animation?.easing();
    if (this.#animation !== undefined || this.#animationLoading) return;
    this.#animationLoading = import("./transition.ts")
      .then(
        ({ ViewAnimation }) =>
          new ViewAnimation(
            this.#model,
            this.root.ownerDocument.defaultView,
            (error) => this.#report(error),
            ChartError,
          ),
      )
      // Without it, views change at once.
      .catch(() => null)
      .then((animation) => {
        this.#animation = animation;
        this.#animationLoading = undefined;
      });
  }

  /** Loads what moves changed values the first time a chart asks for `animation.values`. */
  #loadValues(): void {
    if (this.#values !== undefined || this.#valuesLoading) return;
    this.#valuesLoading = import("./value-transition.ts")
      .then(
        ({ ValueAnimation }) =>
          new ValueAnimation(
            this.#model,
            this.root.ownerDocument.defaultView,
            // The scene on screen shows the chart's options, unless a frame is pending.
            this.#dirty ? undefined : this.#scene,
            {
              planAxis,
              axisGuide,
              Polyline,
              monotonePolyline,
              measure: (text: string, font: string) => this.#measure()(text, font),
              shapeOf,
            },
            () => this.#animation,
          ),
      )
      // Without it, values change at once.
      .catch(() => null)
      .then((values) => {
        if (!this.#destroyed) this.#values = values;
        this.#valuesLoading = undefined;
        // What it loads in turn (custom marks' motion) is part of it.
        return values?.loading;
      });
  }

  #describe() {
    const model = this.#model;
    const { config } = model;
    const key = JSON.stringify([
      config.marks.flatMap((mark) => tablesOf(mark).map((table) => table.version)),
      // A view's query can change what a mark shows while its table does not.
      config.marks.map((mark) => viewOf(mark)?.revision),
      [...model.hidden],
      // What subplots' own legends hide there alone.
      [...model.hidden.panels].map(([panel, own]) => [panel, [...own]]),
      config.navigator?.describe(model),
      config.rowSelection?.describe(model),
      model.items?.summaryKey,
      model.liveLayers,
      // A resize or another member of the group can change which axes and legends fit.
      model.omittedForRoom(),
    ]);
    if (this.#described === key) return;
    // Summaries scan the data, so streaming charts refresh them at most once
    // a second; a trailing refresh picks up the last change.
    const wait = this.#describedAt + 1000 - performance.now();
    if (wait > 0) {
      if (this.#describeTimer === 0) {
        this.#describeTimer = setTimeout(() => {
          this.#describeTimer = 0;
          // The summary reads the last drawn series; with a draw pending (an
          // offscreen chart, say), that draw writes the summary instead.
          if (!this.#dirty) this.#describe();
        }, wait);
      }
      return;
    }
    this.#describedAt = performance.now();
    this.#described = key;
    this.#description.textContent = chartDescription(model);
    // The caption says what the description says, drawn again where it changed.
    if (model.recountCaption()) this.#invalidate(false);
    this.#tellDates();
    if (model.overlapped) this.#tellOverlap(model.overlapped);
    const { mixedClocks } = model;
    if (mixedClocks && !this.#toldClocks) {
      this.#toldClocks = true;
      importChecks().then(
        ({ clockInfo }) => this.#report(new ChartError(clockInfo(mixedClocks))),
        () => {},
      );
    }
  }

  /**
   * Says once that bars are drawn over each other, by the check that loads
   * after the first frame (where it does not load, the chart has said so).
   * Apart from `#describe`, whose waiting timer would hold what this closes
   * over: the marks and options an update replaced.
   */
  #tellOverlap(over: NonNullable<ChartModel["overlapped"]>): void {
    if (this.#toldOverlap) return;
    const { marks } = this.#model.config;
    // Read now: its rows may be gone by then.
    const place = over.mark.table!.value(over.mark.itemPosition as never, over.row);
    importChecks().then(
      ({ overlapInfo }) => {
        // Marks an update brought meanwhile are told of with their own description.
        if (this.#toldOverlap || this.#model.config.marks !== marks) return;
        this.#toldOverlap = true;
        this.#report(new ChartError(overlapInfo(over, marks.indexOf(over.mark), place)));
      },
      () => {},
    );
  }

  /** Says once that a mark places dates given as text side by side, once what finds them has loaded. */
  #tellDates(): void {
    const info = this.#toldDates
      ? undefined
      : findDates?.(this.#model.config.marks as readonly Mark[], textDates);
    if (!info) return;
    this.#toldDates = true;
    this.#report(new ChartError(info));
  }
}

/**
 * Whether a value along y synced charts share, of the value axis `named`
 * names (y or the right y, for none), is one panel `at` takes: on its first
 * value axis, which must be that one, and of its type.
 */
function takesY(at: DrawnPanel | undefined, named: NamedY | undefined): boolean {
  const first = at?.primary;
  return named
    ? first === named.yAxis && at?.y.type === named.type
    : first === undefined || first === "y" || first === "yRight";
}

/** Whether two selections belong to the same instances and panels. */
function sameOwner(a: SelectionOwner | null, b: SelectionOwner | null): boolean {
  const named = (owner: SelectionOwner | null) =>
    owner &&
    JSON.stringify([
      owner.plane,
      owner.scales.map(({ scale, instance }) => [scale, instance]),
      owner.panels,
    ]);
  return named(a) === named(b);
}

/** Two ranges hold the same values, or are both null. */
function sameRange(
  a: readonly [number, number] | null,
  b: readonly [number, number] | null,
): boolean {
  return a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);
}

/** A number, or undefined for none: NaN and infinities are where nothing is. */
function finite(value: number): number | undefined {
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Mounts a chart into `container`.
 *
 * ```ts
 * const chart = createChart(element, {
 *   marks: [line(metrics, { x: "time", y: "latency", series: "service" })],
 *   y: { title: "Latency (ms)" },
 * });
 * ```
 */
export function createChart(container: HTMLElement, options: ChartOptions): Chart {
  return new MountedChart(container, options);
}
