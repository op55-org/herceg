// Moving marks from the values a chart showed to changed ones (`animation:
// { values: true }`): bars, pie slices, a gauge's value, points, small
// lines and areas, labels, lists drawn in row order (error bars, candles,
// regions), heatmaps' cells, and custom marks' declared fields, in every
// panel, with the axes when the change moves their domains or reorders
// their categories. Charts load this
// module only when they ask for it. The data is current at once; what moves
// is a picture of the change. When a table's values change, the chart keeps
// a copy of what is on screen, a scene or a frame between two, matched by
// item names (docs/architecture/marks.md "Items") to the next scene's;
// frames between draw that scene with its marks, axes, and grid lines
// between the two. A change that moves a plot, changes the bands, or moves
// anything that cannot move with the axes, or that adds or drops rows,
// shows at once.

import type { TableChange } from "../data/table.ts";
import type { MeasureText, shapeOf } from "../layout/text.ts";
import type { ItemInfo } from "../marks/layout-mark.ts";
import type { Mark, MarkKey } from "../marks/mark.ts";
import type { planAxis } from "../model/axis.ts";
import type { axisGuide } from "../model/axis-guide.ts";
import type { ChartConfig, ChartModel, DrawnPanel, NamedPanelAxis } from "../model/model.ts";
import type { primaryOf, scaleIn } from "../model/value-axes.ts";
import type { PositionScale } from "../scale/scale.ts";
import type {
  ArcGeometry,
  AreaGeometry,
  AxisGuide,
  GaugeDial,
  Geometry,
  LabelsGeometry,
  LineGeometry,
  Panel,
  PieSlice,
  PieSlices,
  PointGeometry,
  RasterGeometry,
  Rect,
  RectGeometry,
  RuleGeometry,
  Scene,
  ShapesGeometry,
  SunburstSectors,
  TextGeometry,
} from "../scene/scene.ts";
import type { AnimationSpec } from "../spec/spec.ts";
import { lastFrameTime } from "./scheduler.ts";
import type { ViewAnimation } from "./transition.ts";
import { barsAt, copyBars, type MovingBars, moveBars, type ShownBars } from "./value-bars.ts";
import type { CustomFrames, CustomMotion, ShownCustom } from "./value-custom.ts";
import {
  copyList,
  copyRaster,
  listAt,
  listed,
  type MovingList,
  type MovingRaster,
  moveList,
  moveRaster,
  rasterAt,
  type ShownList,
  type ShownRaster,
} from "./value-items.ts";
import {
  copyLabels,
  labelsAt,
  type MovingLabels,
  moveLabels,
  named,
  type ShownLabels,
} from "./value-labels.ts";
import {
  type AxesMotion,
  type Axis,
  axesAt,
  type ByScale,
  blendAt,
  byScale,
  motionOf,
  planIn,
  plannable,
  plansAt,
  type ScaleMotion,
} from "./value-motion.ts";
import {
  copyPoints,
  type MovingPoints,
  movePoints,
  pointsAt,
  type ShownPoints,
} from "./value-points.ts";
import { countOf, type MovingSunburst, moveSunburst, sunburstAt } from "./value-sectors.ts";
import {
  copyRule,
  copyTrace,
  type Lines,
  type MovingRule,
  type MovingStack,
  type MovingTrace,
  moveRule,
  moveStacks,
  moveTrace,
  ruleAt,
  type ShownRule,
  type ShownTrace,
  stackAt,
  traceAt,
} from "./value-traces.ts";

/**
 * Code of the chart's own that value transitions build with: axis plans,
 * polylines, and monotone curves. The chart passes it in, as this module
 * loads apart: bundlers such as esbuild move code that both import into
 * chunks of their own, which compress worse than the chart's bundle they
 * come from.
 */
export interface Builders extends Lines {
  planAxis: typeof planAxis;
  axisGuide: typeof axisGuide;
  /** How the chart measures text, for labels' boxes. */
  measure: MeasureText;
  /** Text by its shape, as counting labels are laid out between scenes. */
  shapeOf: typeof shapeOf;
  /** Which scale of a drawn panel is which (model/value-axes.ts). */
  scaleIn: typeof scaleIn;
  primaryOf: typeof primaryOf;
}

/** How long a change takes without a `duration`, in milliseconds. */
const DURATION = 250;
/**
 * Charts whose frames take longer than this, in milliseconds, alone or with
 * every chart drawing beside them, show changes at once (as views do).
 */
const SLOW_FRAME = 10;
/**
 * Bars, slices, and rules at most in either scene of a change: more show
 * it at once. Each frame rebuilds their paths, which at this many takes
 * about a millisecond (docs/architecture/rendering.md, "Animated values").
 * Marks bound each series' bars
 * alike (scene.ts MOVING_BARS, which this module does not import, so as to
 * share no chunk with the chart's bundle).
 */
export const MOVING_ITEMS = 2000;
/**
 * Points at most in a frame, including exits: a frame of this many takes
 * less JavaScript than drawing the change at once, and the copies about 40
 * bytes a point (docs/architecture/rendering.md, "Animated values"). Marks
 * bound each series alike
 * (scene.ts MOVING_POINTS).
 */
export const MOVING_POINTS = 10_000;
/**
 * Points of lines, areas, and other geometry at most in either scene of a
 * change (docs/architecture/rendering.md, "Animated values").
 */
export const MOVING_VERTICES = 10_000;

/** A pie as drawn: its slices are made afresh for each scene, so they are kept as they are. */
interface ShownPie {
  items: readonly PieSlice[];
  ends: Float64Array;
  r: number;
  labeled: boolean;
}

/**
 * What can move of one geometry as drawn: a series' bars, points, line, or
 * area, a rule, labels, a list drawn in row order, or a raster.
 */
type ShownItem =
  | ShownBars
  | ShownPoints
  | ShownTrace
  | ShownRule
  | ShownLabels
  | ShownList
  | ShownRaster;

/** What a chart showed when its data changed: where a change of values starts. */
export interface Shown {
  /** When the change was made; it moves from then. */
  time: number;
  /** Milliseconds copying it took, which count toward the first frame. */
  cost: number;
  /** The theme: a change of it shows at once. */
  theme: Scene["theme"];
  /** What each panel showed, in the scene's order: a change bringing or taking away panels shows at once. */
  panels: ShownPanel[];
  /** What custom marks drew of their tables, kept since (see value-custom.ts). */
  custom?: ShownCustom | undefined;
}

/** What one panel showed when its chart's data changed. */
interface ShownPanel {
  /** The panel's key and plot: a change moving either shows at once. */
  key: string;
  plot: Rect;
  /** What its plot cut geometry to, where it reached past the plot (`Panel.clip`). */
  clip: Rect | undefined;
  /** The scales and axes the marks were drawn with; undefined for a layout mark's. */
  panel: DrawnPanel | undefined;
  /** The axes drawn: one that moves keeps its labels or its lack of them. */
  axes: readonly AxisGuide[];
  /** Copies of what can move, by geometry key. */
  items: Map<string, ShownItem>;
  /**
   * Keys of the geometry that can move, copied or not: a change that brings
   * or takes away any shows at once.
   */
  keys: Set<string>;
  pie: ShownPie | undefined;
  /** A gauge's value as drawn. */
  dial: number | undefined;
  /** A sunburst's sectors as drawn (each scene's and frame's own, never written over). */
  sunburst: SunburstSectors | undefined;
  /**
   * In a frame between two scenes, each category's place along a category
   * axis whose categories changed order, which its scale does not give.
   */
  places: Places | undefined;
}

/** Categories' places in pixels, by name, along the category axes they stand on. */
export type Places = Partial<Record<Axis, ReadonlyMap<string | null, number>>>;

/** A pie moving: the slices of both scenes in one order, with their widths and values at each end. */
interface MovingPie {
  items: readonly PieSlice[];
  from: Float64Array;
  to: Float64Array;
  /** Values at the start and end, which decide whose labels go when they do not all fit. */
  values: Float64Array;
  ends: Float64Array;
  r: readonly [number, number];
  labeled: boolean;
  draw: PieSlices["draw"];
  placed: PieSlices["placed"];
}

/** A gauge moving: its value at each end, and how it draws one. */
interface MovingDial {
  from: number;
  to: number;
  draw: GaugeDial["draw"];
}

/**
 * What a frame between two scenes draws, which anchors place by
 * (dom/anchors.ts): each panel with its scales as the frame moves them,
 * by panel the places of categories on axes whose order changes, and the
 * geometry the frame draws for the scene's, whose primitives keep that
 * scene's order first (bars and points going are drawn after them).
 */
export interface FrameDrawing {
  readonly panels: readonly DrawnPanel[];
  readonly places: ReadonlyMap<string, Places>;
  geometry(of: Geometry): Geometry | undefined;
}

/** A change of values playing. */
export interface Tween {
  start: number;
  duration: number;
  /** The chart's `easing`, from 0 to 1 over the duration; cubic-out without one. */
  ease?: ((t: number) => number) | undefined;
  /** It plays a drill, the tree's view, which the pointer does not stop. */
  drill?: boolean;
  /** What frames place axes with. */
  builders: Builders;
  /** How frames measure counting labels' numbers: by their shapes, with the chart's measurer. */
  count: MeasureText;
  /** The scene of the new values, which the last frame shows as it is. */
  scene: Scene;
  /** How each panel's marks and axes move, in the scene's order. */
  panels: PanelTween[];
  /** How custom marks move (value-custom.ts); undefined for a scene without them. */
  custom: CustomMotion | undefined;
  /**
   * A custom mark's `draw` changed since the scene was built: custom marks
   * that drew nothing join its frames, and it ends on a scene built anew.
   */
  redrawn?: boolean;
}

/** One panel's geometry of a custom mark, which frames draw again. */
interface MovingCustom {
  /** The geometry's place among its panel's. */
  index: number;
  /** The value axis it is on. */
  side: Axis;
  frames: CustomFrames;
}

/** One panel's marks and axes moving. */
export interface PanelTween {
  /** How the panel's scales move: frames place marks and plan axes with them. */
  motions: ByScale<ScaleMotion>;
  /**
   * What frames cut the plot's geometry to: both scenes' cuts together,
   * so strokes changing width show whole between (`Panel.clip`).
   */
  clip: Rect | undefined;
  /** That clip with inset boxes subtracted, where the panel has them. */
  cuts: readonly Rect[] | undefined;
  /** The axes moving, when any scale does. */
  axes: AxesMotion | undefined;
  /** With axes moving, how the panel lays out the axes its guides list (see `DrawnPanel.listed`). */
  listed: DrawnPanel["listed"];
  bars: MovingBars[];
  labels: MovingLabels[];
  /** Category axes whose categories changed order: each axis' place among the panel's, and its ticks' places before. */
  bands: { index: number; from: Float64Array }[];
  /** On those axes, whether drawn or not: their categories, in the new order, and each one's place at both ends. */
  places: {
    axis: Axis;
    names: readonly (string | null)[];
    from: Float64Array;
    to: Float64Array;
  }[];
  points: MovingPoints[];
  traces: MovingTrace[];
  /** Layers of monotone bands and stacks, which frames curve together. */
  stacks: MovingStack[];
  rules: MovingRule[];
  lists: MovingList[];
  rasters: MovingRaster[];
  /** Custom marks, which frames draw again. */
  customs: MovingCustom[];
  pie: MovingPie | undefined;
  dial: MovingDial | undefined;
  sunburst: MovingSunburst | undefined;
}

/**
 * Moves one chart's marks and axes to changed values. The chart says when
 * its data changes and when it built a scene, and draws what `step` gives.
 */
export class ValueAnimation {
  readonly #model: ChartModel;
  readonly #builders: Builders;
  readonly #reducedMotion: MediaQueryList | null;
  /** What the chart showed when its data first changed since its last scene. */
  #shown: Shown | undefined;
  /** Something since the last scene showed at once: changes until the next scene do too. */
  #blocked = false;
  /**
   * The options and hidden keys the last scene was built with: a change
   * made under others shows at once, as option and visibility changes do.
   */
  #drawn: { config: unknown; hidden: string } | undefined;
  /** Until then, changes show at once: the data changes too often to move. */
  #quiet = Number.NEGATIVE_INFINITY;
  #tween: Tween | undefined;
  /** The last scene the chart was given is a frame between two scenes, not one the model built. */
  #between = false;
  /** That frame, and how far into its change it is: a change arriving now moves on from it. */
  #frame: { scene: Scene; elapsed: number } | undefined;
  /** The scene or frame the chart drew last, which a drill moves from. */
  #last: Scene | undefined;
  /**
   * Milliseconds the chart's last frame took building and planning where
   * the change playing goes, which the next frame's step leaves out.
   */
  #built = 0;
  /** What was shown is copied for a drill: the pointer does not stop the change it plays. */
  #drill = false;
  /**
   * What custom marks drew of their tables in the last scene shown (not a
   * frame between), which their next change moves from: tables write
   * their new values before they say so.
   */
  #kept: ShownCustom | undefined;
  /**
   * What moves custom marks' values (value-custom.ts), loaded once the
   * chart has custom marks: null while it loads, or if it fails to; until
   * it loads, their changes show at once.
   */
  #custom: typeof import("./value-custom.ts") | null | undefined;
  /** What it loads (what moves custom marks), which the chart's `loading` waits for. */
  loading: Promise<void> | undefined;
  /** The chart's transitions of views, whose easing values move along too: changes show at once until they load. */
  readonly #views: (() => ViewAnimation | null | undefined) | undefined;

  /**
   * `drawn`: the chart's last scene, if it shows its current options and
   * hidden keys, which a drill before the next frame moves from. `views`:
   * the chart's transitions of views, once loaded (a module of their own).
   */
  constructor(
    model: ChartModel,
    window: Window | null,
    drawn: Scene | undefined,
    builders: Builders,
    views?: () => ViewAnimation | null | undefined,
  ) {
    this.#model = model;
    this.#builders = builders;
    this.#views = views;
    this.#reducedMotion = window?.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    if (drawn) {
      this.#drawn = drawnWith(model);
      this.#last = drawn;
    }
    this.#keep(drawn);
    model.drilled = () => this.#drilled();
  }

  get playing(): boolean {
    return this.#tween !== undefined;
  }

  /** Bytes of what the chart keeps of its custom marks' tables, each table's once. */
  get kept(): number {
    return this.#kept?.bytes ?? 0;
  }

  /**
   * Keeps what `scene`, shown as it is, drew of custom marks' tables (none
   * past the budget), loading what moves them once the chart has some.
   * Once that loads, the scene shown last, if no change has arrived since,
   * is kept: tables it drew from that have changed since are not.
   */
  #keep(scene: Scene | undefined): void {
    const custom = this.#custom;
    if (custom === undefined && this.#model.config.marks.some((m) => (m as Mark).shapeLayout)) {
      this.#custom = null;
      this.loading = import("./value-custom.ts").then(
        (loaded) => {
          this.#custom = loaded;
          this.loading = undefined;
          if (!this.#between && !this.#tween && !this.#shown) this.#keep(this.#last);
        },
        () => {
          this.loading = undefined;
        },
      );
    }
    this.#kept =
      custom && scene && movable(scene.panels)
        ? custom.keepCustom(scene, this.#kept, MOVING_ITEMS)
        : undefined;
  }

  /**
   * Hears of a change of the data, before the chart draws it: `change`,
   * or undefined for a row view's. The new values may move from `scene`,
   * the last frame, when the chart can show the motion (undefined when it
   * cannot: off screen, inspected, or moving its view); `frameTime` is how
   * long that frame took.
   */
  changed(scene: Scene | undefined, change: TableChange | undefined, frameTime: number): void {
    const now = performance.now();
    const duration = durationOf(this.#model.config.animation);
    // Rows streaming in, out, or into place, a view's rows changing, and
    // changes soon after, show at once until the data has been still for a
    // change's duration. Changes of values while values move move on from
    // the frame on screen.
    const busy =
      now < this.#quiet ||
      !change ||
      change.appended > 0 ||
      change.dropped > 0 ||
      !!change.inserted;
    if (busy) this.#quiet = now + duration;
    if (busy || !scene || this.#still(frameTime)) {
      this.#ended();
      this.#shown = undefined;
      this.#blocked = true;
      return;
    }
    this.#copy(scene, now);
  }

  /**
   * Whether a change now shows at once: the chart does not animate values,
   * its options or hidden series changed since its last scene, it is
   * linked, has a navigator, prefers reduced motion, or draws slowly (its
   * frames took `frameTime`).
   */
  #still(frameTime: number): boolean {
    const model = this.#model;
    const { config } = model;
    return (
      durationOf(config.animation) === 0 ||
      config !== this.#drawn?.config ||
      drawnWith(model).hidden !== this.#drawn.hidden ||
      !!config.interaction?.sync ||
      // A navigator's strip draws the marks over the whole x domain, which does not move.
      !!config.navigator ||
      !!this.#reducedMotion?.matches ||
      frameTime > SLOW_FRAME ||
      lastFrameTime() > SLOW_FRAME
    );
  }

  /**
   * Copies `scene`, the scene or frame on screen, once until the next scene
   * is drawn: the next scene moves from it. A frame between two scenes is
   * copied with its scales as it drew them, and the change it played ends.
   */
  #copy(scene: Scene, now: number): void {
    const tween = this.#tween;
    const frame = this.#frame;
    this.#ended();
    if (this.#blocked || this.#shown) return;
    const between = tween && frame?.scene === scene;
    const panels = this.#model.panels();
    this.#shown = between
      ? snapshot(scene, panelsAt(tween, frame.elapsed, panels), now, placesAt(tween, frame.elapsed))
      : snapshot(scene, panels, now);
    // Custom marks move from their values in the frame, or as last kept.
    const custom = between ? tween.custom?.shown() : this.#kept;
    if (this.#shown) {
      this.#shown.custom = custom;
      this.#shown.cost = performance.now() - now;
    } else this.#blocked = true;
  }

  /**
   * Hears that a tree's drill root is about to change: the next scene moves
   * from what is drawn, which the pointer and the click that drilled do not
   * stop (a drill is the tree's view).
   */
  #drilled(): void {
    const scene = this.#last;
    if (!scene || this.#still(0)) return;
    this.#copy(scene, performance.now());
    this.#drill = this.#shown !== undefined;
  }

  /**
   * The scene the chart draws next: a frame of a change playing, or else
   * the scene `build` makes, moving to it from what was shown if it can.
   * `frameTime` is how long the chart's last frame took; a change playing
   * leaves out what that frame spent building and planning where it goes.
   */
  frame(build: () => Scene, frameTime: number): Scene {
    const built = this.#built;
    this.#built = 0;
    const started = performance.now();
    this.#last = this.step(frameTime - built) ?? this.start(build(), frameTime, started);
    return this.#last;
  }

  /**
   * The chart built `scene`, starting at `started`: what to draw first,
   * which moves to it from what was shown when the data changed, if it
   * can. `frameTime` is how long the chart's last frame took.
   */
  start(scene: Scene, frameTime: number, started = performance.now()): Scene {
    const shown = this.#shown;
    const drill = this.#drill;
    this.#shown = undefined;
    this.#drill = false;
    this.#blocked = false;
    this.#between = false;
    this.#drawn = drawnWith(this.#model);
    const { config } = this.#model;
    const views = this.#views?.();
    // Copying what was shown counts toward this frame, as building the scene
    // does; values move once the chart's easing has loaded, custom marks
    // once what moves them has.
    this.#tween =
      shown && frameTime + shown.cost <= SLOW_FRAME && (views || !this.#views)
        ? plan(
            shown,
            scene,
            this.#model.panels(),
            durationOf(config.animation),
            this.#builders,
            sidesOf(config),
            followedOf(config),
            positionsOf(config),
          )
        : undefined;
    if (!this.#tween) {
      this.#keep(scene);
      return scene;
    }
    this.#tween.drill = drill;
    this.#tween.ease = views?.easing();
    // Building and planning where it goes are done once: a change playing
    // on leaves them out of how this frame is judged, here and in the
    // page's frame. The first step between, and painting it, count.
    const built = performance.now();
    const frame = this.step(frameTime);
    if (this.#tween) {
      this.#built = built - started;
      views?.spare(started, built);
    }
    return frame ?? scene;
  }

  /**
   * The next frame of a change playing, its last the new scene; undefined
   * when none plays, or the chart was resized or its theme changed since,
   * which the chart then draws afresh.
   */
  step(frameTime: number): Scene | undefined {
    const tween = this.#tween;
    if (!tween) return undefined;
    const { scene } = tween;
    const model = this.#model;
    const elapsed = performance.now() - tween.start;
    const stale =
      scene.width !== model.width ||
      scene.height !== model.height ||
      scene.pixelRatio !== model.pixelRatio ||
      scene.theme !== model.theme;
    // Slow frames, and a page switching to reduced motion, end it at once.
    if (
      stale ||
      elapsed >= tween.duration ||
      frameTime > SLOW_FRAME ||
      lastFrameTime() > SLOW_FRAME ||
      this.#reducedMotion?.matches
    ) {
      this.#ended();
      this.#between = false;
      // After a custom mark's `redraw()`, the scene is not what its `draw` paints now.
      if (stale || tween.redrawn) return undefined;
      this.#keep(scene);
      return scene;
    }
    this.#between = true;
    const frame = frameAt(tween, elapsed);
    this.#frame = { scene: frame, elapsed };
    // While a drill plays, the pointer reads the items as its frames draw them.
    const items = this.#model.items;
    if (tween.drill && items) {
      items.transitionItems = new Map(
        frame.panels.flatMap(({ key, items }) => (items?.pick ? [[key, items.pick]] : [])),
      );
      items.transitionRecords = new Map(
        frame.panels.flatMap(({ key, items }) => (items?.records ? [[key, items.records]] : [])),
      );
    }
    return frame;
  }

  /** Hears that what a custom mark's `draw` paints changed (`redraw()`; see `Tween.redrawn`). */
  redrawn(): void {
    if (this.#tween) this.#tween.redrawn = true;
  }

  /** Forgets the change playing, and the frames' items the pointer read. */
  #ended(): void {
    this.#tween = undefined;
    this.#frame = undefined;
    const items = this.#model.items;
    if (items) items.transitionItems = items.transitionRecords = undefined;
  }

  /** How the frame on screen draws, while it is one between two scenes (see `FrameDrawing`). */
  get drawing(): FrameDrawing | undefined {
    const tween = this.#tween;
    const frame = this.#between ? this.#frame : undefined;
    if (!tween || !frame) return undefined;
    const { elapsed, scene } = frame;
    const panels = this.#model.panels();
    let moved: DrawnPanel[] | undefined;
    return {
      // Planned when asked: only anchors at points read them.
      get panels() {
        moved ??= panelsAt(tween, elapsed, panels);
        return moved;
      },
      places: placesAt(tween, elapsed),
      geometry(of) {
        for (const [p, { marks }] of tween.scene.panels.entries()) {
          const k = marks.indexOf(of);
          if (k >= 0) return scene.panels[p]!.marks[k];
        }
        return undefined;
      },
    };
  }

  /** Whether a drill plays, which the pointer passing does not stop. */
  get drilling(): boolean {
    return this.#tween?.drill === true;
  }

  /**
   * Ends a change playing and forgets what was shown, so the next scene
   * shows its values at once. Whether the chart shows a frame between two
   * scenes, which it should draw afresh before anything reads it: one of a
   * change playing, or of one a later change or option ended. Until the
   * next scene, no change moves from it.
   */
  settle(): boolean {
    const between = this.#between;
    if (between || this.#shown) this.#blocked = true;
    this.#ended();
    this.#shown = undefined;
    this.#drill = false;
    return between;
  }

  /** Ends what plays and lets go of the scene drawn last, for a chart destroyed. */
  dispose(): void {
    this.settle();
    this.#last = this.#kept = undefined;
    this.#model.drilled = undefined;
  }
}

/** The options and hidden keys a model draws with now. */
function drawnWith(model: ChartModel): { config: unknown; hidden: string } {
  return { config: model.config, hidden: JSON.stringify([...model.hidden]) };
}

/** Milliseconds a change of values takes; 0 when off or unusable. */
function durationOf(animation: boolean | AnimationSpec | undefined): number {
  if (typeof animation !== "object" || !animation.values) return 0;
  const duration = animation.duration ?? DURATION;
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

/**
 * Which value axis places a geometry, by its key: "y" when it is not known
 * to be another (yRight, or one of `yAxes` by name); undefined for a mark
 * placed otherwise (in a frame, on a scale of the chart's own, or moved by
 * pixels), which no scale moving between scenes moves.
 */
export type Sides = (key: string) => Axis | undefined;

/** The value axis of each mark's geometry, by its key (see `ownerOf`). */
export function sidesOf(config: Pick<ChartConfig, "marks">): Sides {
  const on = new Map<MarkKey, Axis>();
  const placed = new Set<MarkKey>();
  config.marks.forEach((mark, i) => {
    const { spec, bound, scaled } = mark as Mark;
    // Coordinates naming only a field, or x or y, place rows as plain ones do.
    if (bound?.x || bound?.y || scaled) placed.add(spec.id ?? i);
    else if (spec.axis === "right") on.set(spec.id ?? i, "yRight");
    else if (spec.axis !== undefined && spec.axis !== "left") on.set(spec.id ?? i, spec.axis);
  });
  if (on.size === 0 && placed.size === 0) return () => "y";
  return (key) => {
    const owner = ownerOf(key) as MarkKey;
    return placed.has(owner) ? undefined : (on.get(owner) ?? "y");
  };
}

/**
 * Whether a geometry, by its key, is of a mark labels follow (its own
 * `labels`, or text `from` it), or of such text: such marks show their new
 * values at once, with the labels, which stand where a series is drawn,
 * not where it moves.
 */
export function followedOf(config: Pick<ChartConfig, "marks">): (key: string) => boolean {
  const followed = new Set<unknown>();
  config.marks.forEach((mark, i) => {
    const spec = (mark as Mark).spec as Mark["spec"] & {
      labels?: unknown;
      from?: { mark: string };
    };
    if ((spec.type === "line" || spec.type === "area") && spec.labels !== undefined)
      followed.add(spec.id ?? i);
    if (spec.from) followed.add(spec.from.mark).add(spec.id ?? i);
  });
  return (key) => followed.size > 0 && followed.has(ownerOf(key));
}

/**
 * The axis a line's positions are on, by its geometry's key: y for lines
 * along y (`orient: "y"`, or over a category y), whose values move along x.
 */
export function positionsOf(config: Pick<ChartConfig, "marks">): (key: string) => "x" | "y" {
  const alongY = new Set<unknown>();
  config.marks.forEach((mark, i) => {
    if (mark.spec.type === "line" && (mark as Mark).tooltip === "y") alongY.add(mark.spec.id ?? i);
  });
  return (key) => (alongY.size > 0 && alongY.has(ownerOf(key)) ? "y" : "x");
}

/**
 * The identity of the mark a geometry key belongs to: series keys are JSON
 * arrays starting with it (marks/mark.ts), which a series' parts follow
 * with "|" and the part (a look's bars, text's leaders), and rules' keys
 * its JSON before a colon and the rule's row; a highlight's pieces add
 * "\u0001" and the piece (model/highlight.ts).
 */
function ownerOf(geometryKey: string): unknown {
  const key = seriesOf(geometryKey);
  const json = key.startsWith("[")
    ? key.slice(0, key.lastIndexOf("]") + 1)
    : `[${key.slice(0, key.lastIndexOf(":"))}]`;
  try {
    return (JSON.parse(json) as unknown[])[0];
  } catch {
    return undefined;
  }
}

/** The series a geometry's key (or `of`) names, without a highlight's suffix (model/highlight.ts). */
function seriesOf(geometryKey: string): string {
  return geometryKey.split("\u0001")[0]!;
}

/** Whether a change that brings or takes away this geometry shows at once. */
function tracked(mark: Geometry): boolean {
  return (
    mark.kind === "rect" ||
    mark.kind === "point" ||
    mark.kind === "line" ||
    mark.kind === "area" ||
    mark.kind === "rule" ||
    mark.kind === "raster" ||
    listed(mark)
  );
}

/** A copy of what can move of a geometry, if any can. */
function copyOf(mark: Geometry): ShownItem | undefined {
  if (named(mark)) return copyLabels(mark);
  if (listed(mark)) return copyList(mark);
  switch (mark.kind) {
    case "rect":
      return copyBars(mark as RectGeometry);
    case "raster":
      return copyRaster(mark as RasterGeometry);
    case "point":
      return copyPoints(mark as PointGeometry);
    case "line":
    case "area":
      return copyTrace(mark as LineGeometry | AreaGeometry);
    case "rule":
      return copyRule(mark as RuleGeometry);
    default:
      return undefined;
  }
}

/**
 * Copies of what `scene` shows that can move, with the panels whose scales
 * placed them (`panels`, by key); undefined when nothing can, or too much would.
 */
export function snapshot(
  scene: Scene,
  panels: readonly DrawnPanel[],
  time: number,
  places?: ReadonlyMap<string, Places>,
): Shown | undefined {
  if (!movable(scene.panels)) return undefined;
  const shown = scene.panels.map((drawn) =>
    shownOf(drawn, panelOf(panels, drawn), places?.get(drawn.key)),
  );
  return { time, cost: 0, theme: scene.theme, panels: shown };
}

/** The smallest rectangle holding both `a` and `b`. */
function union(a: Rect, b: Rect): Rect {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The panel of `panels` that placed what `drawn` draws. */
function panelOf(panels: readonly DrawnPanel[], drawn: Panel): DrawnPanel | undefined {
  return panels.find(({ key }) => key === drawn.key);
}

function shownOf(
  drawn: Panel,
  panel: DrawnPanel | undefined,
  places: Places | undefined,
): ShownPanel {
  const items = new Map<string, ShownItem>();
  const keys = new Set<string>();
  // A pie or a gauge is kept as its slices or its value, from which frames draw it all.
  const drawer = drawerOf(drawn);
  for (const mark of drawer ? [] : drawn.marks) {
    if (tracked(mark)) keys.add(mark.key);
    const item = copyOf(mark);
    if (item) items.set(mark.key, item);
  }
  const slices = drawer?.slices;
  const pie = slices && {
    items: slices.items,
    ends: slices.ends,
    r: slices.r,
    labeled: slices.labeled,
  };
  const dial = drawer?.dial?.value;
  const { key, plot, clip, axes } = drawn;
  return {
    key,
    plot,
    clip,
    panel,
    axes,
    items,
    keys,
    pie,
    dial,
    sunburst: drawer?.sectors,
    places,
  };
}

/** The sectors of a pie, a gauge, or a sunburst in its panel, which draw all of it again for each frame. */
function drawerOf(panel: Panel): ArcGeometry | undefined {
  return panel.marks.find(draws);
}

function draws(mark: Geometry): mark is ArcGeometry {
  const { slices, dial, sectors } = mark as ArcGeometry;
  return (
    mark.kind === "arc" && (slices !== undefined || dial !== undefined || sectors !== undefined)
  );
}

/**
 * Whether panels have something that can move (bars, slices, rules, points
 * that say which rows they show, lines and areas traced whole, lists,
 * rasters, or custom marks), and not too much to draw every frame: all
 * their bars, slices, rules, rectangles, labels, and custom marks' rows,
 * all their points, and all else they draw, whether or not it moves.
 * Clouds never move, and nothing moves beside them.
 */
function movable(panels: readonly Panel[]): boolean {
  let items = 0;
  let points = 0;
  let vertices = 0;
  // A pie with no slices yet can fill.
  let any = false;
  for (const mark of panels.flatMap((panel) => panel.marks)) {
    if (mark.kind === "point") {
      const { cloud, items: rows, count } = mark as PointGeometry;
      if (cloud) return false;
      points += count;
      any ||= rows !== undefined;
    } else if (mark.kind === "rect") {
      items += (mark as RectGeometry).count;
      any = true;
    } else if (mark.kind === "text" || mark.kind === "labels") {
      items +=
        mark.kind === "text" ? (mark as TextGeometry).count : (mark as LabelsGeometry).items.length;
      any = true;
    } else if (mark.kind === "rule") {
      items++;
      any = true;
    } else if (draws(mark)) {
      items += mark.slices?.items.length ?? (mark.sectors ? countOf(mark.sectors) : 1);
      any = true;
    } else if (mark.kind === "shapes" && (mark as ShapesGeometry).redraw) {
      // A custom mark draws again for each frame: its rows count as bars
      // do; one that drew nothing, once it draws (see `redrawn`).
      if ((mark as ShapesGeometry).shapes.length > 0) {
        items += (mark as ShapesGeometry).redraw!.rows;
        any = true;
      }
    } else {
      vertices += mark.draw.size(mark);
      any ||= mark.kind === "segments" || mark.kind === "raster";
      const edges =
        mark.kind === "line"
          ? [(mark as LineGeometry).path]
          : mark.kind === "area"
            ? [(mark as AreaGeometry).upper, (mark as AreaGeometry).lower]
            : [];
      any ||= edges.length > 0 && edges.every((edge) => !edge || edge.whole);
    }
  }
  return any && items <= MOVING_ITEMS && points <= MOVING_POINTS && vertices <= MOVING_VERTICES;
}

/**
 * How each scale of a panel moves between two scenes, those of `yAxes` by
 * name; undefined when one cannot, or the panel draws along others of them.
 */
function motionsOf(
  shown: DrawnPanel | undefined,
  panel: DrawnPanel | undefined,
  { scaleIn }: Builders,
): ByScale<ScaleMotion> | undefined {
  const x = motionOf(shown?.x, panel?.x);
  // Only y's: a panel's `y` is another axis' where it draws none along y.
  const y = motionOf(scaleIn(shown, "y"), scaleIn(panel, "y"));
  const yRight = motionOf(shown?.yRight, panel?.yRight);
  if (!(x && y && yRight) || (shown?.yAxes?.size ?? 0) !== (panel?.yAxes?.size ?? 0))
    return undefined;
  const motions = byScale(x, y, yRight);
  for (const [name, { scale }] of panel?.yAxes ?? []) {
    const motion = motionOf(shown?.yAxes?.get(name)?.scale, scale);
    if (!motion) return undefined;
    motions[name] = motion;
  }
  return motions;
}

/** What says how each geometry moves: its y scale, whether labels follow it, and a line's positions' axis. */
interface Roles {
  sides: Sides;
  followed: (key: string) => boolean;
  positions: (key: string) => "x" | "y";
}

/**
 * How what was shown moves to `scene`, whose panels `panels` placed its
 * marks (by key), over `duration` ms, with `sides` saying which y scale
 * places each geometry, `followed` which show their new values at once, and
 * `positions` which axis each line's positions are on; undefined when it
 * cannot (panels, plots, or bands changed, a series came or went, a scale
 * moved that something drawn cannot move with, or retained slices changed
 * order) or nothing moves. Every panel moves, or none does.
 */
export function plan(
  shown: Shown,
  scene: Scene,
  panels: readonly DrawnPanel[],
  duration: number,
  builders: Builders,
  sides: Sides = () => "y",
  followed: (key: string) => boolean = () => false,
  positions: (key: string) => "x" | "y" = () => "x",
): Tween | undefined {
  if (
    duration === 0 ||
    scene.theme !== shown.theme ||
    scene.panels.length !== shown.panels.length ||
    !movable(scene.panels)
  )
    return undefined;
  const roles = { sides, followed, positions };
  // Points, and bars, at most in a frame across the chart, with those still and going.
  const budget = {
    bars: 0,
    points: scene.panels.reduce(
      (count, { marks }) =>
        marks.reduce(
          (n, mark) => n + (mark.kind === "point" ? (mark as PointGeometry).count : 0),
          count,
        ),
      0,
    ),
  };
  const custom = shown.custom?.plan(scene, panels, sides, MOVING_ITEMS);
  // Counting labels' numbers are measured by their shapes in frames.
  const count: MeasureText = (text, font) => builders.measure(builders.shapeOf(text), font);
  const tweens: PanelTween[] = [];
  let moves = false;
  for (const [i, drawn] of scene.panels.entries()) {
    const panel = panelOf(panels, drawn);
    const planned = planPanel(
      shown.panels[i]!,
      drawn,
      panel,
      builders,
      roles,
      budget,
      custom,
      count,
    );
    if (!planned) return undefined;
    tweens.push(planned.tween);
    moves ||= planned.moves;
  }
  return moves
    ? {
        start: shown.time,
        duration,
        builders,
        count,
        scene,
        panels: tweens,
        custom,
      }
    : undefined;
}

/**
 * How what a panel showed moves to `drawn`, which `panel` placed: whether
 * anything does; undefined when it cannot.
 */
function planPanel(
  shown: ShownPanel,
  drawn: Panel,
  panel: DrawnPanel | undefined,
  builders: Builders,
  { sides, followed, positions }: Roles,
  budget: { bars: number; points: number },
  custom: CustomMotion | undefined,
  count: MeasureText,
): { tween: PanelTween; moves: boolean } | undefined {
  // A panel of another facet value, or drawn elsewhere or otherwise, is another picture.
  const same = drawn.key === shown.key;
  const motions = motionsOf(shown.panel, panel, builders);
  if (!same || !sameRect(drawn.plot, shown.plot) || !motions) return undefined;
  const scales = Object.values(motions).some((motion) => motion?.moves);
  const axes = scales && {
    motions,
    before: shown.panel!.plans,
    after: panel!.plans,
    planAxis: builders.planAxis,
    axisGuide: builders.axisGuide,
    measure: builders.measure,
  };
  // Labels coming or going (as an axis gets something to label) would appear at the start.
  const labeled = (list: readonly AxisGuide[]) =>
    list.map(({ side, ticks }) => `${side}${ticks.length > 0}`).join();
  if (axes && (!plannable(axes) || labeled(shown.axes) !== labeled(drawn.axes))) return undefined;
  // Axes the guides list plan their layers with the scene, and frames lay
  // them out again over the domains between; one of a scale of the chart's
  // own, which moves on its own, cannot follow.
  const guided = axes ? panel!.listed : undefined;
  if (drawn.axes.some((guide) => guide.layers && (!motions[guide.scale] || (axes && !guided))))
    return undefined;
  // Category axes whose categories changed order move their ticks to their new places.
  const bands = bandsOf(shown, drawn, panel);
  if (!bands) return undefined;
  // Categories in another order, whether an axis shows them or not: what
  // matches by order or stands at fixed places cannot follow them.
  const places = placesOf(shown, panel);
  const reordered = places.length > 0;
  // Marks that cannot move show their new values, unless axes move: they would stand apart.
  const moving = scales || reordered;
  const clip =
    (shown.clip || drawn.clip) && union(shown.clip ?? shown.plot, drawn.clip ?? drawn.plot);
  const tween: PanelTween = {
    motions,
    clip,
    cuts: clip && drawn.reclip?.(clip),
    axes: axes || undefined,
    listed: guided,
    bars: [],
    labels: [],
    bands,
    places,
    points: [],
    traces: [],
    stacks: [],
    rules: [],
    lists: [],
    rasters: [],
    customs: [],
    pie: undefined,
    dial: undefined,
    sunburst: undefined,
  };
  // A pie, a gauge, or a sunburst draws its panel again for each frame, from its slices, value, or sectors.
  const drawer = drawerOf(drawn);
  if (drawer?.sectors) {
    const moving =
      shown.sunburst && moveSunburst(shown.sunburst, drawer.sectors, MOVING_ITEMS - budget.bars);
    if (!moving) return undefined;
    // Sectors count toward the chart's budget, as bars do.
    budget.bars += moving.sunburst.sectors.length;
    tween.sunburst = moving.sunburst;
    return { tween, moves: moving.moves };
  }
  if (drawer?.slices) {
    const moving = shown.pie && movePie(shown.pie, drawer.slices);
    // Slices, those going too, count toward the chart's budget, as bars do.
    if (!moving || moving.pie.items.length > MOVING_ITEMS - budget.bars) return undefined;
    budget.bars += moving.pie.items.length;
    tween.pie = moving.pie;
    return { tween, moves: moving.moves };
  }
  if (drawer?.dial) {
    const moving = shown.dial !== undefined ? moveDial(shown.dial, drawer.dial) : undefined;
    if (!moving) return undefined;
    tween.dial = moving.dial;
    return { tween, moves: moving.moves };
  }
  const zero = (axis: Axis) =>
    [
      builders.scaleIn(shown.panel, axis)?.map(0) ?? Number.NaN,
      builders.scaleIn(panel, axis)?.map(0) ?? Number.NaN,
    ] as const;
  // A mark's areas move together or not at all: a stack's layers share edges.
  const areas = new Map<unknown, { moving: MovingTrace; moves: boolean }[]>();
  const still = new Set<unknown>();
  // Series a geometry of which shows its new values, which all of theirs do.
  const atOnce = new Set<string>();
  // Whether points and lines move, read once those shown at once are left out.
  const pieceMoves = new Map<MovingPoints | MovingTrace, boolean>();
  // Moving scales move the axes and grid lines, whatever marks do.
  let moves = moving;
  // Labels, by the mark (or bar series, `of`) whose labels they are: matched among them all.
  const labels = new Map<string, { index: number; mark: TextGeometry | LabelsGeometry }[]>();
  for (const [index, mark] of drawn.marks.entries()) {
    // Seams of time breaks (scale/breaks.ts names them) follow x alone: they
    // stay put while only y moves.
    if (mark.key === "time-break-seams") {
      if (motions.x.moves) return undefined;
      continue;
    }
    // Pieces of a series (outlines, markers, a highlight's) are its mark's.
    const of = mark.of ?? mark.key;
    const item = followed(of) ? undefined : shown.items.get(mark.key);
    const side = sides(of);
    // Marks placed otherwise change at once, and what moves beside them with them.
    if (!side || !motions[side]) return undefined;
    let moved: { moves: boolean } | undefined;
    const redraw = mark.kind === "shapes" ? (mark as ShapesGeometry).redraw : undefined;
    if (redraw) {
      // A custom mark draws again on the frame's scales, which cannot follow
      // categories changing order in pixels; one shown nothing of (what
      // moves them had not loaded) shows its new values at once. One that
      // drew nothing costs nothing until a `draw` changes (`redrawn`), and
      // then the frame's time; where its frames cannot draw it, it waits
      // for the change's end.
      const frames = custom?.framesOf(mark);
      if ((mark as ShapesGeometry).shapes.length > 0) {
        if (reordered || !frames) return undefined;
        budget.bars += redraw.rows;
        if (budget.bars > MOVING_ITEMS) return undefined;
        moves ||= frames.moves;
      }
      if (frames && !reordered) tween.customs.push({ index, side, frames });
      continue;
    }
    if (named(mark) && !followed(of)) {
      const pool = mark.named!.of ?? mark.key;
      labels.set(pool, [...(labels.get(pool) ?? []), { index, mark }]);
      continue;
    }
    if (
      mark.kind === "rect" &&
      (mark as RectGeometry).bars &&
      (item?.kind === "bars" || (!item && !shown.keys.has(mark.key)))
    ) {
      // A series that came has its bars come.
      const bars = moveBars(
        index,
        item as ShownBars | undefined,
        mark as RectGeometry,
        motions,
        side,
        MOVING_ITEMS - budget.bars,
      );
      if (bars) {
        budget.bars += bars.moving.count;
        tween.bars.push(bars.moving);
      }
      moved = bars;
    } else if (item?.kind === "points" && mark.kind === "point") {
      const target = mark as PointGeometry;
      const points = movePoints(
        index,
        item,
        target,
        side,
        motions.x,
        motions[side]!,
        MOVING_POINTS - budget.points + target.count,
      );
      if (points) {
        // Still points and exits count toward the budget across the chart.
        budget.points += points.moving.count - target.count;
        tween.points.push(points.moving);
        pieceMoves.set(points.moving, points.moves);
        continue;
      }
    } else if (
      item?.kind === "trace" &&
      (mark.kind === "line" || mark.kind === "area") &&
      !reordered
    ) {
      // Lines move along their values' axis only: points along their
      // positions' would need other rows, and categories changing order
      // other positions.
      const trace = mark as LineGeometry | AreaGeometry;
      const along = positions(of);
      const values: Axis = along === "x" ? side : "x";
      const scale = { side: values, motion: motions[values]!, zero: zero(values) };
      const moving =
        !motions[along === "x" ? "x" : side]!.moves &&
        moveTrace(index, item, trace, scale, builders, along);
      if (moving && mark.kind === "area") {
        const owner = ownerOf(of);
        areas.set(owner, [...(areas.get(owner) ?? []), moving]);
        continue;
      }
      if (moving) {
        tween.traces.push(moving.moving);
        pieceMoves.set(moving.moving, moving.moves);
        continue;
      }
    } else if (item?.kind === "rule" && mark.kind === "rule" && budget.bars < MOVING_ITEMS) {
      const rule = moveRule(index, item, mark as RuleGeometry, side);
      if (rule) {
        budget.bars++;
        tween.rules.push(rule.moving);
      }
      moved = rule;
    } else if (item?.kind === "list" && listed(mark) && !reordered) {
      // Lists match by order, which reordered categories would not keep.
      const list = moveList(index, item, mark, side);
      if (list) tween.lists.push(list.moving);
      moved = list;
    } else if (item?.kind === "raster" && mark.kind === "raster" && !reordered) {
      const raster = moveRaster(index, item, mark as RasterGeometry);
      if (raster) tween.rasters.push(raster.moving);
      moved = raster;
    }
    if (moved) {
      moves ||= moved.moves;
      continue;
    }
    // What cannot move shows its new values, unless the axes move: it
    // would stand apart from them. Series that came have nothing to move from.
    if (moving || (tracked(mark) && !shown.keys.has(mark.key))) return undefined;
    atOnce.add(seriesOf(of));
    if (mark.kind === "area") still.add(ownerOf(of));
  }
  const pieceOf = ({ of, key }: Geometry) => seriesOf(of ?? key);
  for (const [owner, layers] of areas) {
    // Areas beside one that shows its new values do too.
    const traces = layers.map(({ moving }) => moving);
    if (still.has(owner) || traces.some(({ mark }) => atOnce.has(pieceOf(mark)))) {
      still.add(owner);
      continue;
    }
    const curved = (traces[0]!.mark as AreaGeometry).curve !== undefined;
    const stacks = curved ? moveStacks(traces, builders) : undefined;
    if (curved && !stacks) {
      if (scales) return undefined;
      still.add(owner);
      continue;
    }
    if (stacks) tween.stacks.push(...stacks);
    else tween.traces.push(...traces);
    moves ||= layers.some((layer) => layer.moves);
  }
  // Pieces of a series (a highlight's dots, markers) move with it, or show
  // its new values with it.
  const shownAtOnce = ({ mark }: { mark: Geometry }) =>
    atOnce.has(pieceOf(mark)) || still.has(ownerOf(pieceOf(mark)));
  tween.points = tween.points.filter((points) => !shownAtOnce(points));
  tween.traces = tween.traces.filter((trace) => !shownAtOnce(trace));
  for (const piece of [...tween.points, ...tween.traces]) moves ||= pieceMoves.get(piece) ?? false;
  const keys = new Set(drawn.marks.map(({ key }) => key));
  for (const key of shown.keys) {
    if (keys.has(key)) continue;
    const item = shown.items.get(key);
    // Bars and labels of a series that went go; other series that went have nothing to move to.
    if (item?.kind === "labels") continue;
    const side = sides(key) ?? "y";
    if (item?.kind !== "bars" || !motions[side]) return undefined;
    const bars = moveBars(-1, item, undefined, motions, side, MOVING_ITEMS - budget.bars);
    if (!bars) return undefined;
    budget.bars += bars.moving.count;
    tween.bars.push(bars.moving);
    moves = true;
  }
  // Labels last, as bars' labels come and go with their bars.
  const pools = new Set(labels.keys());
  const shownLabels = new Map<string, ShownLabels[]>();
  for (const [key, item] of shown.items) {
    if (item.kind !== "labels" || followed(item.mark.of ?? key)) continue;
    const pool = item.of ?? key;
    shownLabels.set(pool, [...(shownLabels.get(pool) ?? []), item]);
    pools.add(pool);
  }
  for (const pool of pools) {
    const next = labels.get(pool) ?? [];
    const side = sides(pool);
    if (!side || !motions[side]) return undefined;
    const bars = tween.bars.find(({ mark }) => mark.key === pool);
    const moved = moveLabels(
      shownLabels.get(pool) ?? [],
      next,
      motions.x,
      motions[side]!,
      side,
      bars,
      count,
    );
    tween.labels.push(...moved.moving);
    moves ||= moved.moves;
  }
  return { tween, moves };
}

/**
 * The category axes of `drawn` whose ticks stand elsewhere than in `shown`
 * (their categories changed order), each with its ticks' places in `shown`,
 * found by their categories (a category not labeled there, on an axis
 * thinning its labels, by its band); undefined when one cannot move so:
 * other categories, an axis the guides list, or grid lines along it that
 * moved.
 */
function bandsOf(
  shown: ShownPanel,
  drawn: Panel,
  panel: DrawnPanel | undefined,
): PanelTween["bands"] | undefined {
  const bands: PanelTween["bands"] = [];
  for (const [index, guide] of drawn.axes.entries()) {
    // The value axes of `yAxes` show numbers or times, never categories.
    const axis = guide.scale;
    if (axis !== "x" && axis !== "y" && axis !== "yRight") continue;
    const before = shown.axes.find(({ key }) => key === guide.key);
    const [was, is] = [shown.panel?.[axis]?.categories, panel?.[axis]?.categories];
    if (!before || !was || !is || panel![axis]!.type !== "band") continue;
    const at = new Map(before.ticks.map((tick) => [was[tick.value], tick.position]));
    // Ticks stand as far from their categories' places as each other.
    const place = placeOf(shown, axis);
    const first = before.ticks[0];
    const offset = first ? first.position - place(was[first.value]!) : Number.NaN;
    const from = Float64Array.from(guide.ticks, (tick) => {
      const name = is[tick.value]!;
      return at.get(name) ?? place(name) + offset;
    });
    if (from.length === before.ticks.length && from.every((p, i) => p === guide.ticks[i]!.position))
      continue;
    const along = guide.side === "top" || guide.side === "bottom" ? "x" : "y";
    const gridded = drawn.grids.some((batch) => batch.along === along && batch.at.length > 0);
    if (guide.layers || gridded || from.some(Number.isNaN)) return undefined;
    bands.push({ index, from });
  }
  return bands;
}

/**
 * Where `shown` drew each category along `axis` (its scale's place for
 * the category, or in a frame between two scenes, the place it had then).
 */
function placeOf(shown: ShownPanel, axis: "x" | "y" | "yRight"): (name: string | null) => number {
  const places = shown.places?.[axis];
  const scale = shown.panel![axis]!;
  const index = new Map(scale.categories?.map((name, i) => [name, i]));
  return (name) => places?.get(name) ?? scale.map(index.get(name) ?? Number.NaN);
}

/**
 * The category axes of `panel`, drawn or not, whose categories are those
 * `shown` drew in another order, or still on their way to their places
 * (`shown` a frame of a change reordering them): each one's categories in
 * the new order, and their places before and after.
 */
function placesOf(shown: ShownPanel, panel: DrawnPanel | undefined): PanelTween["places"] {
  const places: PanelTween["places"] = [];
  for (const axis of ["x", "y", "yRight"] as const) {
    const [was, is] = [shown.panel?.[axis]?.categories, panel?.[axis]?.categories];
    const moving = shown.places?.[axis] !== undefined;
    if (!was || !is || (!moving && !was.some((name, i) => is[i] !== name))) continue;
    const place = placeOf(shown, axis);
    const scale = panel![axis]!;
    const from = Float64Array.from(is, (name) => place(name));
    places.push({ axis, names: is, from, to: Float64Array.from(is, (_, i) => scale.map(i)) });
  }
  return places;
}

/** Categories' places along axes whose categories change order, `elapsed` ms into a change, by panel. */
export function placesAt(tween: Tween, elapsed: number): Map<string, Places> {
  const t = progress(tween, elapsed);
  const byPanel = new Map<string, Places>();
  tween.scene.panels.forEach(({ key }, i) => {
    const list = tween.panels[i]?.places ?? [];
    if (list.length === 0) return;
    const places: Places = {};
    for (const { axis, names, from, to } of list)
      places[axis] = new Map(names.map((name, j) => [name, from[j]! + (to[j]! - from[j]!) * t]));
    byPanel.set(key, places);
  });
  return byPanel;
}

/** How a gauge moves from the value `shown` to its dial's; undefined when it gains or loses one. */
function moveDial(
  shown: number,
  { value, draw }: GaugeDial,
): { dial: MovingDial | undefined; moves: boolean } | undefined {
  if (Object.is(shown, value)) return { dial: undefined, moves: false };
  if (!(Number.isFinite(shown) && Number.isFinite(value))) return undefined;
  return { dial: { from: shown, to: value, draw }, moves: true };
}

function movePie(shown: ShownPie, next: PieSlices): { pie: MovingPie; moves: boolean } | undefined {
  const nextKeys = new Set(next.items.map(({ key }) => key));
  const shownKeys = new Set(shown.items.map(({ key }) => key));
  const items: PieSlice[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const values: number[] = [];
  const width = (ends: Float64Array, k: number) => ends[k]! - (k > 0 ? ends[k - 1]! : 0);
  // Slices of both scenes in one order: those kept in theirs, with those
  // that went and came where they were and are. Between two kept slices,
  // ones that went come first.
  let i = 0;
  let j = 0;
  while (i < shown.items.length || j < next.items.length) {
    const old = shown.items[i];
    const now = next.items[j];
    if (old && !nextKeys.has(old.key)) {
      items.push(old);
      from.push(width(shown.ends, i));
      to.push(0);
      values.push(old.value, 0);
      i++;
    } else if (now && !shownKeys.has(now.key)) {
      items.push(now);
      from.push(0);
      to.push(width(next.ends, j));
      values.push(0, now.value);
      j++;
    } else if (old && now && old.key === now.key) {
      items.push(now);
      from.push(width(shown.ends, i));
      to.push(width(next.ends, j));
      values.push(old.value, now.value);
      i++;
      j++;
    } else {
      // Kept slices changed order (sorted by value): they would cross.
      return undefined;
    }
  }
  const moves =
    shown.r !== next.r ||
    items.length !== next.items.length ||
    from.some((width, k) => width !== to[k]);
  const pie: MovingPie = {
    items,
    from: Float64Array.from(from),
    to: Float64Array.from(to),
    values: Float64Array.from(values),
    ends: new Float64Array(items.length),
    r: [shown.r, next.r],
    labeled: next.items.length > 0 ? next.labeled : shown.labeled,
    draw: next.draw,
    placed: next.placed,
  };
  return { pie, moves };
}

/** Eased progress `elapsed` ms into a change. */
function progress(tween: Tween, elapsed: number): number {
  return (tween.ease ?? cubicOut)(Math.min(1, Math.max(0, elapsed / tween.duration)));
}

/**
 * How tweens move without the chart's easing (see `ViewAnimation.easing`):
 * starting quickly, settling without overshooting.
 */
function cubicOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * The panels a frame `elapsed` ms into a change drew with: `panels`, the
 * new scene's, with the scales and axis plans of moving axes between. A
 * change arriving then moves on from them.
 */
export function panelsAt(
  tween: Tween,
  elapsed: number,
  panels: readonly DrawnPanel[],
): DrawnPanel[] {
  const t = progress(tween, elapsed);
  return panels.map((panel) => {
    const at = tween.scene.panels.findIndex(({ key }) => key === panel.key);
    const axes = tween.panels[at]?.axes;
    if (!axes) return panel;
    const plans = plansAt(axes, t);
    const moved: Partial<Record<"x" | "y" | "yRight", PositionScale>> = {};
    let named: Map<string, NamedPanelAxis> | undefined;
    for (const axis of Object.keys(axes.motions)) {
      const plan = planIn(plans, axis);
      if (!axes.motions[axis]!.moves || !plan) continue;
      if (axis === "x" || axis === "y" || axis === "yRight") moved[axis] = plan.scale;
      else {
        named ??= new Map(panel.yAxes);
        named.set(axis, { ...named.get(axis)!, scale: plan.scale });
      }
    }
    // The panel's `y` is its first value axis' (see `DrawnPanel.y`).
    const first = tween.builders.primaryOf(panel);
    const y = first === "y" || first === "yRight" ? moved[first] : named?.get(first)?.scale;
    return {
      ...panel,
      ...moved,
      ...(y && { y }),
      ...(named && { yAxes: named }),
      plans: { ...panel.plans, ...plans },
    };
  });
}

/**
 * The scene `elapsed` ms into a change: the new one, with its marks on their
 * way, and the axes and grid lines of moving scales between.
 */
export function frameAt(tween: Tween, elapsed: number): Scene {
  const t = progress(tween, elapsed);
  const { scene } = tween;
  const panels = scene.panels.map((panel, i) =>
    panelAt(panel, tween.panels[i]!, t, tween.builders, tween.count, tween.redrawn),
  );
  // Insets paint panels in an order of their own.
  const moved = new Map(scene.panels.map((panel, i) => [panel, panels[i]!]));
  const painted = scene.painted?.map((panel) => moved.get(panel) ?? panel);
  return { ...scene, panels, ...(painted && { painted }) };
}

/**
 * A panel at eased progress `t` of its tween, `builders` placing its axes,
 * `count` measuring counting labels' numbers; `redrawn` while a custom
 * mark's `draw` changed since it began.
 */
function panelAt(
  panel: Panel,
  tween: PanelTween,
  t: number,
  builders: Builders,
  count: MeasureText,
  redrawn?: boolean,
): Panel {
  const { motions } = tween;
  const blends = byScale(blendAt(motions.x, t), blendAt(motions.y, t), blendAt(motions.yRight, t));
  for (const axis of Object.keys(motions)) blends[axis] ??= blendAt(motions[axis]!, t);
  const { pie, dial, sunburst } = tween;
  let { items } = panel;
  let marks: Geometry[];
  if (sunburst) {
    const [drawn, placed, pick] = sunburstAt(sunburst, t);
    const decorated = items?.decorate?.(drawn, placed);
    items = items && { ...items, list: placed, pick, records: decorated?.records };
    marks = decorated?.marks ?? drawn;
  } else if (pie) {
    const [drawn, placed] = pieAt(pie, t);
    // Its items as this frame draws them, and what is placed by them over them.
    items = items && { ...items, list: placed };
    marks = items?.decorate?.(drawn, placed).marks ?? drawn;
  } else if (dial) {
    const drawn = dial.draw(dial.from + (dial.to - dial.from) * t);
    marks = items?.decorate?.(drawn, undefined).marks ?? drawn;
  } else marks = panel.marks.slice();
  // What went is drawn after the panel's own geometry, in its paint order too.
  const gone: Geometry[] = [];
  const put = (index: number, geometry: Geometry) => {
    if (index < 0) gone.push(geometry);
    else marks[index] = geometry;
  };
  for (const bars of tween.bars)
    put(bars.index, barsAt(bars, blends[bars.along]!, blends[bars.place]!));
  for (const labels of tween.labels)
    put(labels.index, labelsAt(labels, t, blends.x, blends[labels.side]!, count));
  for (const points of tween.points)
    marks[points.index] = pointsAt(points, t, blends.x, blends[points.side]!);
  for (const trace of tween.traces)
    marks[trace.index] = traceAt(trace, blends[trace.scale.side]!, panel.plot);
  for (const stack of tween.stacks) {
    const { pieces } = stack;
    stackAt(stack, blends[pieces[0]!.scale.side]!).forEach((piece, j) => {
      marks[pieces[j]!.index] = piece;
    });
  }
  for (const rule of tween.rules) marks[rule.index] = ruleAt(rule, blends[rule.along]!);
  for (const list of tween.lists) marks[list.index] = listAt(list, blends.x, blends[list.side]!);
  for (const raster of tween.rasters) marks[raster.index] = rasterAt(raster, t);
  const plans = tween.axes && plansAt(tween.axes, t);
  // Custom marks draw again, on the frame's scales.
  for (const custom of tween.customs)
    marks[custom.index] = custom.frames.at(
      t,
      plans?.x?.scale,
      plans && planIn(plans, custom.side)?.scale,
      redrawn,
    );
  let guides = plans && axesAt(panel, tween.axes!, plans);
  // Axes the guides list, laid out over the automatic axes between.
  if (plans && tween.listed) {
    const defaults = axesAt({ axes: tween.listed.defaults, grids: [] }, tween.axes!, plans).axes;
    guides = { axes: tween.listed.at(defaults, plans), grids: guides!.grids };
  }
  if (tween.bands.length > 0) {
    // Category axes' ticks move from their places to their new ones.
    const axes = (guides?.axes ?? panel.axes).slice();
    for (const { index, from } of tween.bands) {
      const guide = axes[index]!;
      const ticks = guide.ticks.map((tick, i) => ({
        ...tick,
        position: from[i]! + (tick.position - from[i]!) * t,
      }));
      axes[index] = builders.axisGuide(
        guide.key,
        guide.scale,
        guide,
        ticks,
        guide.title,
        builders.measure,
      );
    }
    guides = { axes, grids: guides?.grids ?? panel.grids };
  }
  let { paint } = panel;
  if (gone.length > 0 && paint) {
    const first = panel.grids.length + marks.length;
    paint = [...paint, ...gone.map((_, i) => first + i)];
  }
  return {
    ...panel,
    ...(tween.clip && { clip: tween.clip }),
    ...(tween.cuts && { cuts: tween.cuts }),
    ...guides,
    marks: [...marks, ...gone],
    items,
    ...(paint && { paint }),
  };
}

/** A pie's geometry at eased progress `t`, and the items it draws. */
function pieAt(moving: MovingPie, t: number): [Geometry[], () => readonly ItemInfo[]] {
  const { from, to, values, ends } = moving;
  // Widths move, so neighbors share their boundary throughout and the
  // slices of two pies always make a whole turn. Slices with no width yet
  // (or any more) are left out, with their labels.
  const items: PieSlice[] = [];
  let sum = 0;
  moving.items.forEach((item, k) => {
    const width = from[k]! + (to[k]! - from[k]!) * t;
    if (!(width > 0)) return;
    sum += width;
    ends[items.length] = sum;
    const value = values[k * 2]! + (values[k * 2 + 1]! - values[k * 2]!) * t;
    items.push({ ...item, value });
  });
  const [r0, r1] = moving.r;
  const at = ends.subarray(0, items.length);
  const r = r0 + (r1 - r0) * t;
  // Placed, when something reads them, from a copy of the ends: the next frame writes over them.
  const ends0 = at.slice();
  let placed: readonly ItemInfo[] | undefined;
  return [
    moving.draw(items, at, r, moving.labeled),
    () => (placed ??= moving.placed(items, ends0, r)),
  ];
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
