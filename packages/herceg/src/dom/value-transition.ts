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
import type { Mark, MarkKey } from "../marks/mark.ts";
import type { planAxis } from "../model/axis.ts";
import type { axisGuide } from "../model/axis-guide.ts";
import type { ChartConfig, ChartModel, DrawnAxes, DrawnPanel } from "../model/model.ts";
import type {
  ArcGeometry,
  AreaGeometry,
  AxisGuide,
  Geometry,
  LabelsGeometry,
  LineGeometry,
  Panel,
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
import { copyBars, type MovingBars, moveBars, type ShownBars } from "./value-bars.ts";
import type { CustomMotion, ShownCustom } from "./value-custom.ts";
import {
  copyList,
  copyRaster,
  listed,
  type MovingList,
  type MovingRaster,
  moveList,
  moveRaster,
  type ShownList,
  type ShownRaster,
} from "./value-items.ts";
import {
  copyLabels,
  type MovingLabels,
  moveLabels,
  named,
  type ShownLabels,
} from "./value-labels.ts";
import {
  type AxesMotion,
  type Axis,
  axesAt,
  blendAt,
  type Frame,
  type Motions,
  type Moving,
  type MovingLayout,
  motionOf,
  movedAxes,
  plannable,
  type ScaleMotion,
  STILL,
} from "./value-motion.ts";
import { moveDial, movePie } from "./value-pies.ts";
import { copyPoints, type MovingPoints, movePoints, type ShownPoints } from "./value-points.ts";
import { countOf, moveSunburst } from "./value-sectors.ts";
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
  type ShownRule,
  type ShownTrace,
  traced,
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
  /** A pie's slices as drawn, made afresh for each scene, so kept as they are. */
  pie: PieSlices | undefined;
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

/** A custom mark in a panel, which frames draw again. */
interface MovingCustom extends Moving {
  readonly kind: "custom";
}

/** What moves of one geometry, of the areas of a curved stack, or of a series' labels. */
export type MovingItem =
  | MovingBars
  | MovingPoints
  | MovingTrace
  | MovingStack
  | MovingRule
  | MovingLabels
  | MovingList
  | MovingRaster
  | MovingCustom;

/** One panel's marks and axes moving. */
export interface PanelTween {
  /** How the panel's scales move: frames place marks and plan axes with them. */
  motions: Motions;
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
  /** Category axes whose categories changed order: each axis' place among the panel's, and its ticks' places before. */
  bands: { index: number; from: Float64Array }[];
  /** On those axes, whether drawn or not: their categories, in the new order, and each one's place at both ends. */
  places: {
    axis: Axis;
    names: readonly (string | null)[];
    from: Float64Array;
    to: Float64Array;
  }[];
  /** The geometry moving, in the order what goes is painted. */
  items: MovingItem[];
  /** A pie, a gauge, or a sunburst moving, which draws all of the panel's geometry. */
  layout: MovingLayout | undefined;
  /** Whether anything of it moves. */
  moves: boolean;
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
            rolesOf(config),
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

/** What a chart's marks say of how their geometry moves, by its key. */
export interface Roles {
  sides: Sides;
  /**
   * Whether it is of a mark labels follow (its own `labels`, or text `from`
   * it), or of such text: such marks show their new values at once, with
   * the labels, which stand where a series is drawn, not where it moves.
   */
  followed(key: string): boolean;
  /**
   * The axis a line's positions are on: y for lines along y (`orient: "y"`,
   * or over a category y), whose values move along x.
   */
  positions(key: string): "x" | "y";
}

/** The roles of the marks of `config`, or of a chart about which nothing is known. */
export function rolesOf({ marks }: Pick<ChartConfig, "marks"> = { marks: [] }): Roles {
  const sides = new Map<unknown, Axis | undefined>();
  const followed = new Set<unknown>();
  const alongY = new Set<unknown>();
  marks.forEach((each, i) => {
    const mark = each as Mark;
    const { bound, scaled } = mark;
    const spec = mark.spec as Mark["spec"] & { labels?: unknown; from?: { mark: string } };
    const owner: MarkKey = spec.id ?? i;
    // Coordinates naming only a field, or x or y, place rows as plain ones do.
    if (bound?.x || bound?.y || scaled) sides.set(owner, undefined);
    else if (spec.axis === "right") sides.set(owner, "yRight");
    else if (spec.axis !== undefined && spec.axis !== "left") sides.set(owner, spec.axis);
    if ((spec.type === "line" || spec.type === "area") && spec.labels !== undefined)
      followed.add(owner);
    if (spec.from) followed.add(spec.from.mark).add(owner);
    if (spec.type === "line" && mark.tooltip === "y") alongY.add(owner);
  });
  // (Keys are read only where some mark has a role.)
  return {
    sides(key) {
      const owner = sides.size > 0 ? ownerOf(key) : undefined;
      return sides.has(owner) ? sides.get(owner) : "y";
    },
    followed: (key) => followed.size > 0 && followed.has(ownerOf(key)),
    positions: (key) => (alongY.size > 0 && alongY.has(ownerOf(key)) ? "y" : "x"),
  };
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
  const { key, plot, clip, axes } = drawn;
  return {
    key,
    plot,
    clip,
    panel,
    axes,
    items,
    keys,
    pie: drawer?.slices,
    dial: drawer?.dial?.value,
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
    const { redraw, shapes } = mark as ShapesGeometry;
    if (mark.kind === "point") {
      const { cloud, items: rows, count } = mark as PointGeometry;
      if (cloud) return false;
      points += count;
      any ||= rows !== undefined;
    } else if (mark.kind === "rect" || mark.kind === "text") {
      items += (mark as RectGeometry | TextGeometry).count;
      any = true;
    } else if (mark.kind === "labels") {
      items += (mark as LabelsGeometry).items.length;
      any = true;
    } else if (mark.kind === "rule") {
      items++;
      any = true;
    } else if (draws(mark)) {
      items += mark.slices?.items.length ?? (mark.sectors ? countOf(mark.sectors) : 1);
      any = true;
    } else if (mark.kind === "shapes" && redraw) {
      // A custom mark draws again for each frame: its rows count as bars
      // do; one that drew nothing, once it draws (see `redrawn`).
      if (shapes.length > 0) {
        items += redraw.rows;
        any = true;
      }
    } else {
      vertices += mark.draw.size(mark);
      any ||=
        mark.kind === "segments" ||
        mark.kind === "raster" ||
        ((mark.kind === "line" || mark.kind === "area") &&
          traced(mark as LineGeometry | AreaGeometry));
    }
  }
  return any && items <= MOVING_ITEMS && points <= MOVING_POINTS && vertices <= MOVING_VERTICES;
}

/**
 * How each scale of a panel moves between two scenes; undefined when one
 * cannot, or the panel draws along other axes. Its marks may name x, y, and
 * yRight (a rule along x, y) where it has no such axis, which keeps still.
 */
function motionsOf(
  shown: DrawnPanel | undefined,
  panel: DrawnPanel | undefined,
): Motions | undefined {
  const motions = new Map<Axis, ScaleMotion>([
    ["x", STILL],
    ["y", STILL],
    ["yRight", STILL],
  ]);
  if (shown?.axes.size !== panel?.axes.size) return undefined;
  for (const [axis, { plan }] of panel?.axes ?? []) {
    const motion = motionOf(shown!.axes.get(axis)?.plan.scale, plan.scale);
    if (!motion) return undefined;
    motions.set(axis, motion);
  }
  return motions;
}

/** What planning a chart's panels shares. */
interface Planning {
  builders: Builders;
  roles: Roles;
  custom: CustomMotion | undefined;
  /** Measures counting labels' numbers, by their shapes in frames. */
  count: MeasureText;
  /**
   * How many more a frame may draw across the chart: bars (and slices,
   * sectors, rules, and custom marks' rows), and points, those of the new
   * scene counted.
   */
  room: { bars: number; points: number };
}

/**
 * How what was shown moves to `scene`, whose panels `panels` placed its
 * marks (by key), over `duration` ms, `roles` saying how each geometry
 * does; undefined when it cannot (panels, plots, or bands changed, a series
 * came or went, a scale moved that something drawn cannot move with, or
 * retained slices changed order) or nothing moves. Every panel moves, or
 * none does.
 */
export function plan(
  shown: Shown,
  scene: Scene,
  panels: readonly DrawnPanel[],
  duration: number,
  builders: Builders,
  roles: Roles = rolesOf(),
): Tween | undefined {
  if (
    duration === 0 ||
    scene.theme !== shown.theme ||
    scene.panels.length !== shown.panels.length ||
    !movable(scene.panels)
  )
    return undefined;
  const custom = shown.custom?.plan(scene, panels, roles.sides, MOVING_ITEMS);
  const count: MeasureText = (text, font) => builders.measure(builders.shapeOf(text), font);
  let points = MOVING_POINTS;
  for (const mark of scene.panels.flatMap(({ marks }) => marks))
    if (mark.kind === "point") points -= (mark as PointGeometry).count;
  const planning = { builders, roles, custom, count, room: { bars: MOVING_ITEMS, points } };
  const tweens: PanelTween[] = [];
  for (const [i, drawn] of scene.panels.entries()) {
    const tween = planPanel(shown.panels[i]!, drawn, panelOf(panels, drawn), planning);
    if (!tween) return undefined;
    tweens.push(tween);
  }
  if (!tweens.some(({ moves }) => moves)) return undefined;
  return { start: shown.time, duration, builders, count, scene, panels: tweens, custom };
}

/** How what a panel showed moves to `drawn`, which `panel` placed; undefined when it cannot. */
function planPanel(
  shown: ShownPanel,
  drawn: Panel,
  panel: DrawnPanel | undefined,
  planning: Planning,
): PanelTween | undefined {
  const { builders, room } = planning;
  // A panel of another facet value, or drawn elsewhere or otherwise, is another picture.
  const same = drawn.key === shown.key;
  const motions = motionsOf(shown.panel, panel);
  if (!same || !sameRect(drawn.plot, shown.plot) || !motions) return undefined;
  const scales = [...motions.values()].some(({ moves }) => moves);
  const axes = scales
    ? {
        motions,
        before: shown.panel!,
        after: panel!,
        planAxis: builders.planAxis,
        axisGuide: builders.axisGuide,
        measure: builders.measure,
      }
    : undefined;
  // Labels coming or going (as an axis gets something to label) would appear at the start.
  const labeled = (list: readonly AxisGuide[]) =>
    list.map(({ side, ticks }) => `${side}${ticks.length > 0}`).join();
  if (axes && (!plannable(axes) || labeled(shown.axes) !== labeled(drawn.axes))) return undefined;
  // Axes the guides list plan their layers with the scene, and frames lay
  // them out again over the domains between; one of a scale of the chart's
  // own, which moves on its own, cannot follow.
  const listed = axes ? panel!.listed : undefined;
  if (drawn.axes.some((guide) => guide.layers && (!motions.has(guide.scale) || (axes && !listed))))
    return undefined;
  // Category axes whose categories changed order move their ticks to their new places.
  const bands = bandsOf(shown, drawn, panel);
  if (!bands) return undefined;
  const places = placesOf(shown, panel);
  const drawer = drawerOf(drawn);
  const layout = drawer && moveLayout(shown, drawer, room.bars);
  const items = drawer
    ? []
    : planItems(shown, drawn, panel, motions, scales, places.length > 0, planning);
  if ((drawer && !layout) || !items) return undefined;
  // Slices and sectors, those going too, count toward the chart's budget, as bars do.
  room.bars -= layout?.count ?? 0;
  const clip =
    (shown.clip || drawn.clip) && union(shown.clip ?? shown.plot, drawn.clip ?? drawn.plot);
  return {
    motions,
    clip,
    cuts: clip && drawn.reclip?.(clip),
    axes,
    listed,
    bands,
    places,
    items,
    layout,
    // Moving scales move the axes and grid lines, whatever marks do.
    moves: layout ? layout.moves : scales || places.length > 0 || items.some((item) => item.moves),
  };
}

/** How a pie, a gauge, or a sunburst moves to `drawer`, drawing at most `budget` slices or sectors a frame. */
function moveLayout(
  shown: ShownPanel,
  { sectors, slices, dial }: ArcGeometry,
  budget: number,
): MovingLayout | undefined {
  if (sectors) return shown.sunburst && moveSunburst(shown.sunburst, sectors, budget);
  if (slices) {
    const pie = shown.pie && movePie(shown.pie, slices);
    return pie && pie.count <= budget ? pie : undefined;
  }
  return shown.dial === undefined ? undefined : moveDial(shown.dial, dial!);
}

/**
 * How the geometry of `drawn` moves from what its panel showed, as the
 * panel's scales move as `motions` say (`scales`: whether any does), its
 * categories changing order (`reordered`) or not; undefined when some of it
 * cannot. What cannot move shows its new values, unless the axes or their
 * categories move: it would stand apart from them.
 */
function planItems(
  shown: ShownPanel,
  drawn: Panel,
  panel: DrawnPanel | undefined,
  motions: Motions,
  scales: boolean,
  reordered: boolean,
  { builders, roles, custom, count, room }: Planning,
): MovingItem[] | undefined {
  const { sides, followed, positions } = roles;
  const zeroIn = (of: DrawnPanel | undefined, axis: Axis) =>
    of?.axes.get(axis)?.plan.scale.map(0) ?? Number.NaN;
  const x = motions.get("x")!;

  /** How the geometry `mark`, on the value axis `side`, moves from what was shown of it (`item`), if it can. */
  const move = (
    index: number,
    mark: Geometry,
    item: ShownItem | undefined,
    side: Axis,
  ): MovingItem | undefined => {
    if (
      mark.kind === "rect" &&
      (mark as RectGeometry).bars &&
      (item?.kind === "bars" || (!item && !shown.keys.has(mark.key)))
    ) {
      // A series that came has its bars come.
      const bars = moveBars(index, item, mark as RectGeometry, motions, side, room.bars);
      room.bars -= bars?.count ?? 0;
      return bars;
    }
    if (item?.kind === "points" && mark.kind === "point") {
      const target = mark as PointGeometry;
      const y = motions.get(side)!;
      const points = movePoints(index, item, target, side, x, y, room.points + target.count);
      // Still points and exits count toward the budget across the chart.
      if (points) room.points -= points.count - target.count;
      return points;
    }
    if (item?.kind === "rule" && mark.kind === "rule" && room.bars > 0) {
      const rule = moveRule(index, item, mark as RuleGeometry, side);
      if (rule) room.bars--;
      return rule;
    }
    // Categories in another order: what matches by order or stands at fixed
    // places cannot follow them.
    if (reordered) return undefined;
    if (item?.kind === "trace" && (mark.kind === "line" || mark.kind === "area")) {
      // Lines move along their values' axis only: points along their
      // positions' would need other rows.
      const along = positions(mark.of ?? mark.key);
      const [position, values] = along === "x" ? (["x", side] as const) : ([side, "x"] as const);
      if (motions.get(position)!.moves) return undefined;
      const zero = [zeroIn(shown.panel, values), zeroIn(panel, values)] as const;
      const scale = { side: values, motion: motions.get(values)!, zero };
      return moveTrace(index, item, mark as LineGeometry | AreaGeometry, scale, builders, along);
    }
    if (item?.kind === "list" && listed(mark)) return moveList(index, item, mark, side);
    if (item?.kind === "raster" && mark.kind === "raster")
      return moveRaster(index, item, mark as RasterGeometry);
    return undefined;
  };

  const items: MovingItem[] = [];
  // A mark's areas move together or not at all: a stack's layers share edges.
  const areas = new Map<unknown, MovingTrace[]>();
  // Series a geometry of which shows its new values, which all of theirs
  // do, and marks an area of which does.
  const atOnce = new Set<string>();
  const still = new Set<unknown>();
  // Labels, by the mark (or bar series, `of`) whose labels they are: matched among them all.
  const labels = new Map<string, { index: number; mark: TextGeometry | LabelsGeometry }[]>();
  for (const [index, mark] of drawn.marks.entries()) {
    // Seams of time breaks (scale/breaks.ts names them) follow x alone: they
    // stay put while only y moves.
    if (mark.key === "time-break-seams") {
      if (x.moves) return undefined;
      continue;
    }
    // Pieces of a series (outlines, markers, a highlight's) are its mark's.
    const of = mark.of ?? mark.key;
    const side = sides(of);
    // Marks placed otherwise change at once, and what moves beside them with them.
    if (!side || !motions.has(side)) return undefined;
    const { redraw, shapes } = mark as ShapesGeometry;
    if (mark.kind === "shapes" && redraw) {
      // A custom mark draws again on the frame's scales, which cannot follow
      // categories changing order in pixels; one shown nothing of (what
      // moves them had not loaded) shows its new values at once. One that
      // drew nothing costs nothing until a `draw` changes (`redrawn`), and
      // then the frame's time; where its frames cannot draw it, it waits
      // for the change's end.
      const frames = custom?.framesOf(mark);
      if (shapes.length > 0) {
        room.bars -= redraw.rows;
        if (reordered || !frames || room.bars < 0) return undefined;
      }
      if (frames && !reordered)
        items.push({
          kind: "custom",
          moves: frames.moves,
          draw({ t, axes, redrawn }, put) {
            const scale = (axis: Axis) => axes?.get(axis)?.plan.scale;
            put(index, frames.at(t, scale("x"), scale(side), redrawn));
          },
        });
      continue;
    }
    if (named(mark) && !followed(of)) {
      addTo(labels, mark.named!.of ?? mark.key, { index, mark });
      continue;
    }
    const moved = move(index, mark, followed(of) ? undefined : shown.items.get(mark.key), side);
    if (moved?.kind === "trace" && mark.kind === "area") addTo(areas, ownerOf(of), moved);
    else if (moved) items.push(moved);
    // Series that came have nothing to move from.
    else if (scales || reordered || (tracked(mark) && !shown.keys.has(mark.key))) return undefined;
    else {
      atOnce.add(seriesOf(of));
      if (mark.kind === "area") still.add(ownerOf(of));
    }
  }
  const seriesIn = ({ of, key }: Geometry) => seriesOf(of ?? key);
  for (const [owner, traces] of areas) {
    // Areas beside one that shows its new values do too.
    const beside = still.has(owner) || traces.some(({ mark }) => atOnce.has(seriesIn(mark)));
    const curved = (traces[0]!.mark as AreaGeometry).curve !== undefined;
    const moved = beside ? undefined : curved ? moveStacks(traces, builders) : traces;
    if (moved) items.push(...moved);
    else if (scales) return undefined;
    else still.add(owner);
  }
  // Pieces of a series (a highlight's dots, markers) move with it, or show
  // its new values with it.
  const moving = items.filter((item) => {
    if (item.kind !== "points" && item.kind !== "trace") return true;
    const series = seriesIn(item.mark);
    return !atOnce.has(series) && !still.has(ownerOf(series));
  });
  const keys = new Set(drawn.marks.map(({ key }) => key));
  for (const key of shown.keys) {
    if (keys.has(key)) continue;
    const item = shown.items.get(key);
    // Bars and labels of a series that went go; other series that went have nothing to move to.
    if (item?.kind === "labels") continue;
    const side = sides(key) ?? "y";
    if (item?.kind !== "bars" || !motions.has(side)) return undefined;
    const bars = moveBars(-1, item, undefined, motions, side, room.bars);
    if (!bars) return undefined;
    room.bars -= bars.count;
    moving.push(bars);
  }
  // Labels last, as bars' labels come and go with their bars.
  const before = new Map<string, ShownLabels[]>();
  for (const [key, item] of shown.items)
    if (item.kind === "labels" && !followed(item.mark.of ?? key))
      addTo(before, item.of ?? key, item);
  for (const pool of new Set([...labels.keys(), ...before.keys()])) {
    const side = sides(pool);
    const y = side && motions.get(side);
    if (!y) return undefined;
    const [was, next] = [before.get(pool) ?? [], labels.get(pool) ?? []];
    const bars = moving.find((item) => item.kind === "bars" && item.mark.key === pool);
    moving.push(...moveLabels(was, next, x, y, side, bars as MovingBars | undefined, count));
  }
  return moving;
}

function addTo<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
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
    const axis = guide.scale;
    const before = shown.axes.find(({ key }) => key === guide.key);
    const [was, is] = [categoriesOf(shown.panel, axis), categoriesOf(panel, axis)];
    if (!before || !was || !is) continue;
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

/** The categories along `axis` of a panel: none on an axis of numbers or times, or one it does not have. */
function categoriesOf(panel: DrawnPanel | undefined, axis: Axis) {
  return panel?.axes.get(axis)?.plan.scale.categories;
}

/**
 * Where `shown` drew each category along `axis` (its scale's place for
 * the category, or in a frame between two scenes, the place it had then).
 */
function placeOf(shown: ShownPanel, axis: Axis): (name: string | null) => number {
  const places = shown.places?.[axis];
  const { scale } = shown.panel!.axes.get(axis)!.plan;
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
  for (const [axis, { plan }] of panel?.axes ?? []) {
    const [was, is] = [categoriesOf(shown.panel, axis), plan.scale.categories];
    const moving = shown.places?.[axis] !== undefined;
    if (!was || !is || (!moving && !was.some((name, i) => is[i] !== name))) continue;
    const place = placeOf(shown, axis);
    const from = Float64Array.from(is, (name) => place(name));
    places.push({ axis, names: is, from, to: Float64Array.from(is, (_, i) => plan.scale.map(i)) });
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
    const moved = movedAxes(axes, t);
    const scaleOf = (axis: Axis) => moved.get(axis)!.plan.scale;
    return { ...panel, axes: moved, x: scaleOf("x"), y: scaleOf(panel.primary) };
  });
}

/**
 * The scene `elapsed` ms into a change: the new one, with its marks on their
 * way, and the axes and grid lines of moving scales between.
 */
export function frameAt(tween: Tween, elapsed: number): Scene {
  const t = progress(tween, elapsed);
  const { scene } = tween;
  const panels = scene.panels.map((panel, i) => panelAt(panel, tween.panels[i]!, t, tween));
  // Insets paint panels in an order of their own.
  const moved = new Map(scene.panels.map((panel, i) => [panel, panels[i]!]));
  const painted = scene.painted?.map((panel) => moved.get(panel) ?? panel);
  return { ...scene, panels, ...(painted && { painted }) };
}

/** A panel of the scene `chart` moves to, at eased progress `t` of its tween. */
function panelAt(panel: Panel, tween: PanelTween, t: number, chart: Tween): Panel {
  const { layout, clip, cuts } = tween;
  const axes = tween.axes && movedAxes(tween.axes, t);
  const { marks, items } = layout?.draw(t, panel) ?? {
    marks: panel.marks.slice(),
    items: panel.items,
  };
  // What went is drawn after the panel's own geometry, in its paint order too.
  const gone: Geometry[] = [];
  const frame: Frame = {
    t,
    blends: new Map(Array.from(tween.motions, ([axis, motion]) => [axis, blendAt(motion, t)])),
    plot: panel.plot,
    axes,
    count: chart.count,
    redrawn: chart.redrawn,
  };
  for (const item of tween.items)
    item.draw(frame, (index, geometry) => {
      if (index < 0) gone.push(geometry);
      else marks[index] = geometry;
    });
  let { paint } = panel;
  if (gone.length > 0 && paint) {
    const first = panel.grids.length + marks.length;
    paint = [...paint, ...gone.map((_, i) => first + i)];
  }
  return {
    ...panel,
    ...(clip && { clip }),
    ...(cuts && { cuts }),
    ...guidesAt(panel, tween, axes, t, chart.builders),
    marks: [...marks, ...gone],
    items,
    ...(paint && { paint }),
  };
}

/** The axes and grid lines of a panel at eased progress `t`, along `moved` where its scales move; none that stay. */
function guidesAt(
  panel: Panel,
  { axes, listed, bands }: PanelTween,
  moved: DrawnAxes | undefined,
  t: number,
  { axisGuide, measure }: Builders,
): Partial<Pick<Panel, "axes" | "grids">> {
  let guides: Partial<Pick<Panel, "axes" | "grids">> = moved ? axesAt(panel, axes!, moved) : {};
  // Axes the guides list, laid out over the automatic axes between.
  if (moved && listed) {
    const defaults = axesAt({ axes: listed.defaults, grids: [] }, axes!, moved).axes;
    guides = { ...guides, axes: listed.at(defaults, moved) };
  }
  if (bands.length === 0) return guides;
  // Category axes' ticks move from their places to their new ones.
  const drawn = (guides.axes ?? panel.axes).slice();
  for (const { index, from } of bands) {
    const guide = drawn[index]!;
    const ticks = guide.ticks.map((tick, i) => ({
      ...tick,
      position: from[i]! + (tick.position - from[i]!) * t,
    }));
    drawn[index] = axisGuide(guide.key, guide.scale, guide, ticks, guide.title, measure);
  }
  return { ...guides, axes: drawn };
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
