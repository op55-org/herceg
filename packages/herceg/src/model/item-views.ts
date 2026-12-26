// What a chart's layout marks (pies, treemaps, maps, ...) drew in its last
// scene, panel by panel, and how tooltips, the keyboard, and the chart's
// description read their items; what the chart's user changed of them (a
// tree's drill root, a map's or network's view, moved nodes); and what a
// chart of layout marks may have. A chart reaches this module through its
// layout marks (`LayoutMark.views`), so charts without any never load it.
//
// What the user changes is kept per state: facet panels show one mark's
// rows split by a field, so they share one state, as panels share a scale;
// subplots draw marks of their own, so each has its own, keyed by its id; a
// chart of one layout mark has one. Panels' drawings are rebuilt every
// scene; states stay while their panels do.

import type { Table } from "../data/table.ts";
import type { PanelDrawing } from "../layout/placer.ts";
import type { DrawnMark } from "../marks/drawn.ts";
import type { MovedNodes } from "../marks/graph.ts";
import {
  copiesOf,
  drawnHidden,
  type HoldRows,
  hiddenWhole,
  type ItemInfo,
  isLayoutMark,
  type LayoutControls,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  type Viewport as PlaneViewport,
} from "../marks/layout-mark.ts";
import type { ChartMark, Frame, Mark, MarkKey } from "../marks/mark.ts";
import type { LayoutClock, NodePositions } from "../marks/node-positions.ts";
import type { TooltipWriter } from "../marks/tooltip-fields.ts";
import type { DrillRoot } from "../marks/tree-data.ts";
import type { Guide, Panel, Rect, Scene } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { CameraSpec } from "../spec/spec.ts";
import type { Camera } from "../three/camera.ts";
import { checkDecorations, type Decoration, decorate, painted } from "./decorations.ts";
import type { ItemInspection, MarkSeries } from "./inspect.ts";
import type { LegendPart } from "./legend.ts";
import type {
  ChangeCause,
  ChartConfig,
  ChartModel,
  ScaleInstance,
  ScaleView,
  Viewport,
  ViewReport,
} from "./model.ts";
import { Tally } from "./omissions.ts";
import type { LayoutConfig, LayoutOptions, PanelItem, PanelSplit } from "./panel-layout.ts";
import type { SelectionOwner } from "./selected-rows.ts";
import { STATE_SCOPES } from "./state-scopes.ts";

/**
 * Changes of layout items, reported by mounted charts through their matching
 * events; `panels` names the subplot a change belongs to, when it is not the
 * chart's. Written out in each, so adapters' declarations can name them.
 */
export interface ItemChanges {
  camera: { camera: Camera; panels?: readonly string[] };
  drill: DrillRoot & { panels?: readonly string[] };
  itemMove: {
    key: string;
    position: { x: number; y: number } | null;
    /** Node moves are reported done; rules' drags report previews too (dom/interaction.ts). */
    phase: "commit";
    panels?: readonly string[];
  };
}

/** A change of a plane's view, as the model reports one (`ViewReport`) but for its count. */
export type PlaneViewChange = Omit<ViewReport, "viewRevision">;

/**
 * The instances of planes' axes item views make, for writes and reports
 * alike: planes' as they were made, which the axes' instances, whose names
 * theirs may be, are not (see `ItemViews.planeScope`).
 */
const PLANE_AXES = new WeakSet<object>();

/** `axis`, kept as a plane's (see `PLANE_AXES`). */
function planeAxis<T extends ScaleInstance>(axis: T): T {
  PLANE_AXES.add(axis);
  return axis;
}

/** A place in the chart, in pixels from its top left corner. */
export interface Pixel {
  x: number;
  y: number;
}

/** How far apart two fingers are, and the point between them. */
export interface Fingers {
  distance: number;
  middle: Pixel;
}

/** Zooms the view a pinch started from as its fingers, now at `to`, moved since. */
export type PinchStep = (to: Fingers) => void;

/** Optional navigation attached to layout items by an interactive runtime. */
export interface Controls {
  /** Follows the chart's options, as its model has them now. */
  update(): void;
  /** Ends a gesture changing state `name` (a state option's), which an option changes instead. */
  end?(name: string): void;
  /** Ends a drag, whose finger a pinch takes over. */
  endDrag?(): void;
  /** Starts a pinch of panel `panel`'s plane as it is now, by fingers at `from`, if these controls have it. */
  pinch?(panel: string, from: Fingers): PinchStep | undefined;
  draw(scene: Scene): void;
  readonly busy: boolean;
  dispose(): void;
}

/** What the chart's user changed of the layout marks drawn with one state. */
interface ItemState {
  camera?:
    | {
        current: Camera;
        configured: Camera;
        mark: LayoutMark;
        pending: boolean;
        /** What moved it last, for its report. */
        cause: ChangeCause;
        /** The chart's revision once it moved last, for its report (see `revision`). */
        revision: number | undefined;
      }
    | undefined;
  /**
   * The node a tree is drilled into, as set and then as drawn, and the
   * path to it: a node the data lost gives way to its nearest ancestor
   * that remains, which `reconciled` reports once.
   */
  root: DrillRoot;
  reconciled: DrillRoot | undefined;
  /** How many times its root changed: a report taken before a change is not made after it. */
  rootChanges: number;
  /** A network's nodes moved, by key, in layout units, and the one being dragged. */
  moved: Map<string, readonly [number, number]>;
  dragged: { key: string; at: readonly [number, number] } | undefined;
  /** Where a network's nodes are, which its mark keeps here (see `NodePositions`). */
  positions: { current: NodePositions | undefined };
  /** The part of a map's or network's plane shown, in its units; null ranges fit it. */
  view: PlaneViewport;
}

/** A panel a layout mark drew in, and what it drew there. */
interface ItemView extends ItemPanel {
  /** Tells these panels from those with marks along axes, among a scene's. */
  items: true;
  result: LayoutResult;
  /** The camera used for this scene, so descriptions follow what was drawn. */
  camera: Camera | undefined;
  /** The mark's index among the chart's marks (a map's or a 3D box's first layer's). */
  index: number;
  /** For a map: each layer's index among the chart's marks. */
  indices: readonly number[] | undefined;
  measure: string;
  /** The chart's marks then, which items of a map's or a 3D box's layers name by index. */
  marks: readonly ChartMark[];
  /** The key of the panel's state: "" for the chart's one, a subplot's id for its own. */
  state: string;
  /** The rows of the mark's table it drew there: all of them when undefined. */
  rows: Uint32Array | undefined;
  /** For a map: the rows of each layer's table it drew there, all of a layer's when undefined. */
  layerRows: readonly (Uint32Array | undefined)[] | undefined;
}

/** A panel of a scene: its key, its name, and its room. */
export interface ItemPanel {
  /** "" in a chart without facets or panels. */
  key: string;
  /** What names the panel for people: its facet values, or its subplot's title. */
  label: string;
  plot: Rect;
}

/**
 * What a layout mark draws with besides its room, identity, rows, and the
 * user's changes; and its decorations, the marks' compiled features.
 */
export type ItemFrame = Omit<
  LayoutFrame,
  "bounds" | "id" | "rows" | "root" | "moved" | "viewport" | "nodePositions" | "clock"
>;

/** The title and legends around a chart, and the room they leave for its mark. */
export interface Header {
  guides: Guide[];
  box: Rect;
  /** The legend inside the mark's room, placed once it is known. */
  inside: ((box: Rect) => Guide[]) | undefined;
}

/** What a layout mark has that a method needs: a tree to drill, nodes to move, a plane to view. */
type Has = "drill" | "moves" | "plane";

/** A layout mark's layout of a panel, and whether it is of the mark's data and options still. */
interface Laid {
  readonly result: LayoutResult;
  readonly current: () => boolean;
}
const WHAT: Record<Has, string> = {
  drill: "treemap or sunburst",
  moves: "network",
  plane: "map or network",
};

const NO_ROOT: DrillRoot = { key: null, path: [] };

/** Milliseconds of a frame layout work may take, leaving the rest for drawing. */
const LAYOUT_BUDGET = 12;

/**
 * A frame's one layout budget, however many scenes it draws besides its
 * slice of layout work (`slice`): `clock`, made now, or a spent clock once
 * the frame's budget has been had (see dom/layout-frames.ts).
 */
export type FrameBudget = (clock: LayoutClock, slice: boolean) => LayoutClock;

/**
 * Whether a panel's view is of a map's or a network's plane, drawn or not
 * (a network too large to lay out keeps its view for when it is drawn).
 */
const planar = ({ marks, index }: ItemView) =>
  ["graph", "geoshape", "geopoint"].includes(marks[index]!.spec.type);

/** Steps for the keys that move through the items of a layout mark. */
const ITEM_STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  PageDown: 5,
  PageUp: -5,
  Home: -Infinity,
  End: Infinity,
};

/** One chart's record of what its layout marks drew; layout marks give charts the class. */
export class ItemViews {
  /** Writes the fields and content tooltips show of items (`tooltip.fields`, `tooltip.content`); set by the model. */
  declare writer: TooltipWriter | undefined;
  /**
   * Optional sink for item changes, which reads what caused each in `cause`;
   * model-only consumers keep the returned values.
   */
  declare changed:
    | ((
        ...change:
          | [type: "camera", change: ItemChanges["camera"]]
          | [type: "drill", change: ItemChanges["drill"]]
          | [type: "itemMove", change: ItemChanges["itemMove"]]
          | [type: "viewport", change: PlaneViewChange]
      ) => void)
    | undefined;

  /**
   * Checks the layout marks of a chart without facets or panels, which has
   * them to itself (`marks` along axes are refused), and returns the one
   * mark that draws them: a map's or a 3D box's layers joined, or the one.
   */
  static alone(
    layouts: readonly LayoutMark[],
    marks: readonly Mark[],
    config: ChartConfig,
  ): LayoutMark[] {
    const [layout] = layouts as [LayoutMark];
    // Layers of a map share its chart; they are drawn as one mark, known by their places.
    const places = config.marks.flatMap((mark, i) =>
      layouts.includes(mark as LayoutMark) ? [i] : [],
    );
    const drawn = layout.join ? [layout.join(layouts, config, places)] : [...layouts];
    if (drawn.length > 1)
      throw new Error(
        `${layout.spec.type}: has its chart to itself; draw other marks in another chart`,
      );
    // Beside it, marks placed by its items or in pixels (model/decorations.ts).
    checkDecorations(marks, drawn, config.marks);
    ItemViews.interactions(drawn, config, false, layout.spec.type);
    return drawn;
  }

  /**
   * Checks marks beside layout marks `drawn` in facet panels, or in subplot
   * `panel`, as their decorations (model/decorations.ts); `all` are the
   * chart's marks.
   */
  static decorations(
    marks: readonly Mark[],
    drawn: readonly LayoutMark[],
    all: readonly ChartMark[],
    panel?: string,
  ): void {
    checkDecorations(marks, drawn, all, panel === undefined ? { facets: true } : { panel });
  }

  /**
   * The marks that draw a chart's layout marks in panels: the layers of a
   * map joined, those naming one subplot (`subplots`) or, in facets, all of
   * them; other layout marks as they are.
   */
  static inPanels(
    layouts: readonly LayoutMark[],
    config: LayoutConfig,
    subplots: boolean,
  ): LayoutMark[] {
    const joined = new Map<string | undefined, LayoutMark[]>();
    const drawn: (LayoutMark | LayoutMark[])[] = [];
    for (const mark of layouts) {
      if (!mark.join) {
        drawn.push(mark);
        continue;
      }
      const panel = `${mark.camera || ["point3d", "line3d", "surface"].includes(mark.spec.type) ? "3d" : "map"}:${subplots ? mark.spec.panel : ""}`;
      let layers = joined.get(panel);
      if (!layers) {
        layers = [];
        joined.set(panel, layers);
        drawn.push(layers);
      }
      layers.push(mark);
    }
    return drawn.map((entry) =>
      Array.isArray(entry)
        ? entry[0]!.join!(
            entry,
            config as ChartConfig,
            config.marks.flatMap((mark, i) => (entry.includes(mark as LayoutMark) ? [i] : [])),
            subplots ? entry[0]!.spec.panel : undefined,
          )
        : entry,
    );
  }

  /**
   * Refuses `interaction` options none of `drawn` (layout marks in panels
   * without axes, or a chart's one) takes (see `LayoutMark.interactions`),
   * naming the marks `type` and the options `at` (a subplot's are
   * `panels[i].interaction`); with `axes`, panels with axes take zoom,
   * brushes, and sync too, and tooltips along an axis.
   */
  static interactions(
    drawn: readonly LayoutMark[],
    config: LayoutOptions,
    axes: boolean,
    type: string,
    at = "interaction",
  ): void {
    const takes = new Set(drawn.flatMap((mark) => mark.interactions ?? []));
    const { zoom, pan, brush, drag, sync, limits } = config.interaction ?? {};
    const plane = takes.has("plane");
    const refuse = (path: string, message: string) =>
      new ChartError({ code: "unsupported", path, message: `${type} ${message}` });
    // Items are read under the pointer; leaving the mode out reads them so too.
    const mode = config.inspection ? config.inspection.mode : undefined;
    if (!axes && (mode === "nearest-x" || mode === "nearest-y"))
      throw new ChartError({
        code: "unsupported",
        path: "inspection.mode",
        message: `inspection.mode: ${type} reads the item under the pointer, not every series at ${mode === "nearest-x" ? "an x" : "a y"}; give mode: "nearest"`,
      });
    if (pan && !axes && !(plane && (pan === true || pan === "xy")))
      throw refuse(
        `${at}.pan`,
        plane
          ? `pan: expected ${at}.pan true or "xy"; received ${JSON.stringify(pan)}`
          : `pan: no axes to pan; drop ${at}.pan`,
      );
    if (zoom && !axes && !(zoom === true ? plane || takes.has("zoom") : plane && zoom === "xy"))
      throw refuse(
        `${at}.zoom`,
        plane
          ? `zoom: expected ${at}.zoom true or "xy"; received ${JSON.stringify(zoom)}`
          : takes.has("zoom")
            ? `zoom: expected ${at}.zoom true; received ${JSON.stringify(zoom)}`
            : `zoom: no axes to zoom; drop ${at}.zoom`,
      );
    const shape = typeof brush === "object" ? brush.shape : brush;
    if (brush && !axes && !(shape === "lasso" && takes.has("lasso")))
      throw refuse(
        `${at}.brush`,
        takes.has("lasso")
          ? `brush: expected ${at}.brush "lasso"; received ${JSON.stringify(brush)}`
          : // 3D charts and radars have axes, though none a brush can span.
            `brush: ${
              drawn.some((mark) => mark.camera)
                ? "its axes turn with the camera, which a brush cannot span"
                : drawn.some((mark) => mark.spec.type === "radar")
                  ? "its axes radiate from the center, which a brush cannot span"
                  : "no axes to brush"
            }; drop ${at}.brush`,
      );
    if (drag && !takes.has("drag"))
      throw refuse(`${at}.drag`, `drag: no nodes to drag; drop ${at}.drag`);
    if (axes) return;
    if (sync) throw refuse(`${at}.sync`, `sync: no axes to sync; drop ${at}.sync`);
    if (limits) throw refuse(`${at}.limits`, `limits: no axes to limit; drop ${at}.limits`);
    if (config.x?.seams) throw refuse("x.seams", "seams: no x axis to mark seams on; drop x.seams");
    // Shared, as panels' scales would be, is no change.
    for (const axis of ["x", "y", "yRight"] as const) {
      const scope = config[axis]?.scope;
      if (scope !== undefined && scope !== "chart")
        throw refuse(
          `${axis}.scope`,
          `${axis}.scope: its panels have no scales to share; drop scope`,
        );
    }
  }

  /** The chart whose layout marks these are. */
  readonly #model: ChartModel;
  /** Planes', trees', networks', and cameras' states come and go with their panels. */
  readonly stateScopes = STATE_SCOPES;
  #views: ItemView[] = [];
  /**
   * Each layout mark's layouts this frame, and last frame's, by the mark's
   * key and panel, with whether each is still of the mark's data and
   * options: what the rows of its items are read from (see `rowsOfItem`).
   */
  #laid = new Map<string | number, Map<string, Laid>>();
  #laidBefore = new Map<string | number, Map<string, Laid>>();
  /** What the scene's layout marks drew, as drawn-mark records (marks/drawn.ts). */
  records: DrawnMark[] = [];
  /** Of those, what marks placed by items (decorations) drew. */
  readonly #decorations = new Set<DrawnMark & PanelDrawing>();
  /** Whether a scene has drawn a layout mark, whose views say which states stay (see `#begin`). */
  #drew = false;
  /** Whether the panels are facets or subplots, whose inspections name them, not a chart's one. */
  #named = true;
  /** What the user changed, by state (see `ItemView.state`). */
  readonly #states = new Map<string, ItemState>();
  /** The panels of each plane the last frame drew, by state (see `takeRetired`). */
  #shown = new Map<string, readonly string[]>();
  /**
   * Views of planes a change of view passes through, by state, which frames
   * draw instead of theirs while dom/transition.ts plays one.
   */
  transitionViews: ReadonlyMap<string, PlaneViewport> | undefined;
  /**
   * The item drawn at a point in the frames a drill's value transition
   * draws, by panel, which the pointer reads while it plays
   * (dom/value-transition.ts).
   */
  transitionItems:
    | ReadonlyMap<string, (px: number, py: number) => LayoutItem | undefined>
    | undefined;
  /** What decorations draw in those frames, by panel, which the pointer reads instead of the scene's. */
  transitionRecords: ReadonlyMap<string, readonly DrawnMark[]> | undefined;

  /**
   * The frames decoration `mark` drew in, in the last scene: in `panel`,
   * or in any panel; undefined for a mark no layout mark's panel drew.
   */
  framesOf(mark: Mark, panel?: string): Frame[] | undefined {
    const frames = [...this.#decorations]
      .filter((record) => record.of === mark && (panel === undefined || record.panel === panel))
      .map(({ frame }) => frame);
    return frames.length ? frames : undefined;
  }

  /** The records the pointer reads: `records`, with a drill's frame's decorations while one plays. */
  drawnRecords(): readonly DrawnMark[] {
    const frame = this.transitionRecords;
    if (!frame) return this.records;
    const decorations: ReadonlySet<DrawnMark> = this.#decorations;
    const scene = this.records.filter(
      (record) => !(decorations.has(record) && frame.has(record.panel)),
    );
    return [...scene, ...[...frame.values()].flat()];
  }

  /** Controls attached by the DOM runtime, by family; absent for model-only consumers. */
  readonly #controls = new Map<
    LayoutControls["kind"],
    { controls: Controls | null | undefined; loading: Promise<void> | undefined }
  >();
  #controlsScene: Scene | undefined;
  #controlsDisposed = false;
  /** How much layout work this scene allows: set once a chart mounts these, for every scene. */
  #clock: LayoutClock | undefined;
  /**
   * Shares a frame's layout budget among its scenes and its slice: given by
   * the DOM runtime, which tells frames apart; without it, every clock has a
   * budget of its own.
   */
  frameBudget: FrameBudget | undefined;
  #mounted = false;
  /** Scenes decorations drew (`Frame.scene`). */
  #scenes = 0;
  #reducedMotion: MediaQueryList | undefined;
  /** Settles once a frame drew no layout work left; renewed while some is. */
  #settled: { promise: Promise<void>; resolve: () => void } | undefined;

  constructor(model: ChartModel) {
    this.#model = model;
    this.configureCameras();
  }

  #cameraConfig: ChartConfig | undefined;
  /** What the changes being made are caused by (see `by`). */
  #cause: ChangeCause = "api";

  /** What caused the change being reported: a gesture's (see `by`), the data's, else "api". */
  get cause(): ChangeCause {
    return this.#cause;
  }

  /** The chart's revision a change being reported made, where it was counted as made (a camera's). */
  #revision: number | undefined;

  get revision(): number | undefined {
    return this.#revision;
  }

  /**
   * Makes the changes `change` makes as caused by `cause`: a gesture's,
   * rather than a method's; and reports them, with `revision`, as made then.
   */
  by(cause: ChangeCause, change: () => void, revision?: number): void {
    const [was, wasAt] = [this.#cause, this.#revision];
    this.#cause = cause;
    this.#revision = revision;
    try {
      change();
    } finally {
      this.#cause = was;
      this.#revision = wasAt;
    }
  }

  /** Reconciles cameras before use; changes to defaults reset only their own state. */
  configureCameras(): void {
    const { config, layouts } = this.#model;
    if (config === this.#cameraConfig) return;
    this.#cameraConfig = config;
    const owners = new Set<string>();
    for (const mark of layouts) {
      if (!mark.camera) continue;
      const key = mark.spec.panel ?? "";
      owners.add(key);
      const panel = config.panels?.list.find(({ id }) => id === key);
      const spec = panel?.camera ? { ...config.camera, ...panel.camera } : config.camera;
      const configured = mark.camera(spec);
      const state = this.#state(key);
      const held = state.camera;
      const same = held && JSON.stringify(held.configured) === JSON.stringify(configured);
      state.camera = {
        mark,
        configured,
        current: same ? held.current : configured,
        pending: held?.pending ?? false,
        // Options that replace a camera moved since make its report theirs.
        cause: same ? held.cause : "options",
        revision: same ? held.revision : undefined,
      };
    }
    for (const [key, state] of this.#states) if (!owners.has(key)) state.camera = undefined;
  }

  #cameraOwner(
    panel: string | undefined,
    method: string,
  ): [string, NonNullable<ItemState["camera"]>] | undefined {
    this.configureCameras();
    const owners = [...this.#states].flatMap(([key, state]) =>
      state.camera ? [[key, state.camera] as const] : [],
    );
    if (panel === undefined && owners.length === 0) return undefined;
    const owner =
      panel === undefined
        ? owners.length === 1
          ? owners[0]
          : undefined
        : owners.find(([key]) => key === panel);
    if (owner) return [owner[0], owner[1]];
    const names = owners.map(([key]) => JSON.stringify(key)).join(", ") || "none";
    throw new Error(
      panel === undefined
        ? `${method}: panel is required; name one of the 3D panels ${names}`
        : `${method} panel: ${JSON.stringify(panel)} has no 3D camera; name one of ${names}`,
    );
  }

  /** The camera `setCamera` sets in `panel`, with its state's key; throws for none. */
  #written(panel: string | undefined): [string, NonNullable<ItemState["camera"]>] {
    const owner = this.#cameraOwner(panel, "setCamera");
    if (!owner) throw new Error("setCamera: no 3D camera; add a 3D mark");
    return owner;
  }

  camera(panel?: string): Camera | undefined {
    const owner = this.#cameraOwner(panel, "getCamera");
    return owner && { ...owner[1].current };
  }

  /**
   * Sets a panel's camera; `revision`, the chart's count with this change,
   * goes with its report however many changes follow before it.
   */
  setCamera(spec: CameraSpec | null, panel?: string, revision?: number): boolean {
    const camera = this.#written(panel)[1];
    const next = spec === null ? camera.configured : camera.mark.camera!(spec, camera.current);
    if (JSON.stringify(next) === JSON.stringify(camera.current)) return false;
    camera.current = next;
    camera.pending = true;
    camera.cause = this.#cause;
    camera.revision = revision;
    return true;
  }

  /**
   * The rows of `table` the layout item keyed `key` stands for in each
   * panel its mark is laid out in (`LayoutResult.rowsOf`): as this frame's
   * layout there gives them, or one panel not drawn yet, the last frame's,
   * where that is of the mark's data and options still; `whole` is false
   * where one was not, whose rows a frame after this one finds. Undefined
   * for a key of no layout mark.
   */
  rowsOfItem(key: string, table: Table): { rows: ArrayLike<number>[]; whole: boolean } | undefined {
    let mark: unknown;
    try {
      mark = (JSON.parse(key) as unknown[])[0];
    } catch {
      return undefined;
    }
    const now = this.#laid.get(mark as string | number);
    const before = this.#laidBefore.get(mark as string | number);
    if (!now && !before) return undefined;
    const rows: ArrayLike<number>[] = [];
    let whole = true;
    for (const panel of new Set([...(now?.keys() ?? []), ...(before?.keys() ?? [])])) {
      const laid = now?.get(panel) ?? before!.get(panel)!;
      if (!laid.current()) whole = false;
      else {
        const of =
          laid.result.rowsOf?.(key, table) ?? this.#leaving(key, panel)?.rowsOf?.(key, table);
        if (of) rows.push(of);
      }
    }
    return { rows, whole };
  }

  /**
   * The rows of `table` the item keyed `key` drawn in `panel` stands for
   * (`LayoutResult.rowsOf`); while a drill plays, a sector going that its
   * frames still draw stands for those of the layout before it. `hold`
   * counts them as they are read.
   */
  rowsAt(key: string, table: Table, panel: string, hold?: HoldRows): ArrayLike<number> | undefined {
    const result = this.#view(panel)?.result;
    return (
      result?.rowsOf?.(key, table, hold) ?? this.#leaving(key, panel)?.rowsOf?.(key, table, hold)
    );
  }

  /**
   * The one row of `table` the item keyed `key` drawn in `panel` stands for
   * (`LayoutResult.soleRow`), read as `rowsAt` reads its rows.
   */
  soleRowAt(key: string, table: Table, panel: string): number | undefined {
    const result = this.#view(panel)?.result;
    return result?.soleRow?.(key, table) ?? this.#leaving(key, panel)?.soleRow?.(key, table);
  }

  /**
   * While a drill plays, the layout before it in `panel` of the mark of the
   * item keyed `key`, whose sectors leaving its frames still draw (and the
   * pointer picks). A scene laid out meanwhile (a resize) makes it the
   * drilled tree's.
   */
  #leaving(key: string, panel: string): LayoutResult | undefined {
    if (!this.transitionItems) return undefined;
    let mark: unknown;
    try {
      mark = (JSON.parse(key) as unknown[])[0];
    } catch {
      return undefined;
    }
    return this.#laidBefore.get(mark as string | number)?.get(panel)?.result;
  }

  /**
   * The chart's revision of a change of `panel`'s camera not reported yet
   * (Infinity for a gesture's, counted when reported); undefined for none.
   */
  pendingCamera(panel?: string): number | undefined {
    const camera = this.#cameraOwner(panel, "setCamera")?.[1];
    return camera?.pending ? (camera.revision ?? Number.POSITIVE_INFINITY) : undefined;
  }

  /**
   * Reports each camera once per frame; reentrant setters remain pending for
   * the next frame. A camera options replaced reports `revision`, the
   * frame's, taken before any listener counts another change.
   */
  finishCameras(revision?: number): void {
    this.#takeCameras(revision)();
  }

  /** Takes the cameras' pending reports (see `finishCameras`); reports them when called. */
  #takeCameras(revision?: number): () => void {
    const changes = [...this.#states].flatMap(([key, state]) => {
      const camera = state.camera;
      if (!camera?.pending) return [];
      camera.pending = false;
      const change = { camera: { ...camera.current }, ...(key && { panels: [key] }) };
      return [[change, camera.cause, camera.revision ?? revision] as const];
    });
    return () => {
      for (const [change, cause, revision] of changes)
        this.by(cause, () => this.changed?.("camera", change), revision);
    };
  }

  /**
   * Follows the families the chart's layout marks ask for, loading each
   * once and disposing those no longer asked for; rejects obsolete imports
   * by promise identity. `changed` hears of the items' changes from then on.
   */
  updateControls(
    mount: (kind: LayoutControls["kind"]) => Promise<Controls>,
    changed?: ItemViews["changed"],
  ): void {
    if (this.#controlsDisposed) return;
    this.configureCameras();
    this.changed ??= changed;
    // In the browser, layouts spread over frames, and `loading` waits for them.
    if (!this.#mounted) {
      this.#mounted = true;
      this.#reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
      if (this.#model.layouts.some((mark) => mark.spec.type === "graph")) this.#unsettle();
    }
    const kinds = new Set(this.asked().map(({ kind }) => kind));
    for (const [kind, slot] of this.#controls) {
      if (kinds.has(kind)) continue;
      slot.controls?.dispose();
      this.#controls.delete(kind);
    }
    for (const kind of kinds) {
      const kept = this.#controls.get(kind);
      if (kept) {
        kept.controls?.update();
        continue;
      }
      const slot: { controls: Controls | null | undefined; loading: Promise<void> | undefined } = {
        controls: undefined,
        loading: undefined,
      };
      const loading = mount(kind)
        .catch(() => null)
        .then((controls) => {
          if (this.#controlsDisposed || this.#controls.get(kind) !== slot) {
            controls?.dispose();
            return;
          }
          slot.loading = undefined;
          slot.controls = controls;
          controls?.update();
          if (this.#controlsScene) controls?.draw(this.#controlsScene);
        });
      slot.loading = loading;
      this.#controls.set(kind, slot);
    }
  }

  /** The controls of a family: undefined while loading or not asked for, null when they failed to load. */
  controls(kind: LayoutControls["kind"]): Controls | null | undefined {
    return this.#controls.get(kind)?.controls;
  }

  /** Ends the controls' gestures changing state `name` (see `Controls.end`). */
  endGestures(name: string): void {
    for (const { controls } of this.#controls.values()) controls?.end?.(name);
  }

  /** Ends the controls' drags, whatever they move. */
  endDrags(): void {
    for (const { controls } of this.#controls.values()) controls?.endDrag?.();
  }

  /** Starts a pinch of a map's or a network's plane (see `Controls.pinch`). */
  pinch(panel: string, from: Fingers): PinchStep | undefined {
    for (const { controls } of this.#controls.values()) {
      const step = controls?.pinch?.(panel, from);
      if (step) return step;
    }
    return undefined;
  }

  /** Pending while controls load, and while a network's layout has work left. */
  get controlsLoading(): Promise<void> | undefined {
    const pending = [...this.#controls.values()].flatMap(({ loading }) => loading ?? []);
    if (this.#settled) pending.push(this.#settled.promise);
    return pending.length > 1 ? Promise.all(pending).then(() => {}) : pending[0];
  }

  /** Whether a panel last drawn has layout work left, for the next frame. */
  get pending(): boolean {
    return this.#views.some(({ result }) => result.pending);
  }

  /**
   * Works on networks' layouts for a frame's share of time, between frames
   * that draw them; whether a frame should draw now, to show how far they
   * have come (see `NodePositions.due`).
   */
  workLayouts(): boolean {
    let clock: LayoutClock | undefined;
    let due = false;
    for (const { positions } of this.#states.values()) {
      const current = positions.current;
      if (!current?.pending) continue;
      // Spent where a scene drew this frame after working on its layouts.
      clock ??= this.#clockNow(true);
      if (clock.spent) return false;
      current.work(clock);
      due ||= current.due(performance.now(), clock.animate);
    }
    return due;
  }

  #unsettle(): void {
    if (this.#settled) return;
    let resolve = () => {};
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.#settled = { promise, resolve };
  }

  /** Whether two fingers pinch the chart, in any panel: controls begin no drag then. */
  pinching = false;

  /** Whether controls are in a gesture (a drag turning, panning, or moving): no tooltip shows. */
  get busy(): boolean {
    return [...this.#controls.values()].some(({ controls }) => controls?.busy);
  }

  drawControls(scene: Scene): void {
    this.#controlsScene = scene;
    if (this.pending) this.#unsettle();
    else {
      this.#settled?.resolve();
      this.#settled = undefined;
    }
    for (const { controls } of this.#controls.values()) controls?.draw(scene);
  }

  disposeControls(): void {
    this.#controlsDisposed = true;
    for (const { controls } of this.#controls.values()) controls?.dispose();
    this.#controls.clear();
    this.#controlsScene = undefined;
    this.changed = undefined;
    this.stopWaiting();
  }

  /**
   * Whoever waits for a layout the chart will not finish (it is disposed,
   * or a frame failed) hears it is over; a frame drawing one starts again.
   */
  stopWaiting(): void {
    this.#settled?.resolve();
    this.#settled = undefined;
  }

  /** Whether the last scene was of one layout mark, without facets or panels. */
  get alone(): boolean {
    return !this.#named;
  }

  /**
   * The instances of the planes shown in part that the frame just drawn no
   * longer drew, fitted now, with the panels they had; asked once a frame.
   */
  takeRetired(): (ScaleInstance & { view: null })[] {
    const retired: (ScaleInstance & { view: null })[] = [];
    // A pie in a network's place keeps its state, not its plane.
    const used = new Set(this.#views.filter(planar).map(({ state }) => state));
    for (const [key, state] of this.#states) {
      if (used.has(key) || !(state.view.x || state.view.y)) continue;
      const panels = this.#shown.get(key) ?? [];
      for (const scale of ["x", "y"] as const)
        if (state.view[scale])
          retired.push(planeAxis({ scale, instance: key, type: "linear", panels, view: null }));
      state.view = { x: null, y: null };
    }
    this.#shown = new Map([...used].map((key) => [key, this.#plane(key)[0].panels]));
    return retired;
  }

  /** Starts a scene of facet panels or subplots. */
  clear(): void {
    this.#begin(true);
  }

  /**
   * Starts a scene: the states of panels the last one drew stay; those of
   * subplots it left out go, so a subplot that comes back starts afresh.
   * Until a scene draws one, every state stays: positions adopted from the
   * chart this one replaces (see `adoptPositions`) wait for its panels.
   */
  #begin(named: boolean): void {
    this.configureCameras();
    const used = new Set(this.#views.map(({ state }) => state));
    if (this.#drew)
      for (const state of this.#states.keys())
        if (!used.has(state) && !this.#states.get(state)?.camera) this.#states.delete(state);
    this.#views = [];
    [this.#laidBefore, this.#laid] = [this.#laid, new Map()];
    this.records = [];
    this.#decorations.clear();
    this.#named = named;
    // A mounted chart's scenes share a frame's time with drawing; others
    // (exports without a DOM, where there may be no clock) lay out at once.
    this.#clock = this.#mounted ? this.#clockNow() : undefined;
  }

  /** A clock for layout work now, for a scene or a frame's slice of it (`workLayouts`, `slice`). */
  #clockNow(slice = false): LayoutClock {
    const now = performance.now();
    const clock = { deadline: now + LAYOUT_BUDGET, animate: !this.#reducedMotion?.matches, now };
    return this.frameBudget?.(clock, slice) ?? clock;
  }

  /**
   * The scene of a chart of one layout mark, `mark` of `marks`: `header`
   * (its title and legends) above, and the mark in the room below with the
   * chart's other marks as its decorations, drawn with `frame` and the
   * user's changes.
   */
  scene(header: Header, mark: LayoutMark, marks: readonly ChartMark[], frame: ItemFrame): Scene {
    const { width, height, pixelRatio } = this.#model;
    this.#begin(false);
    const plot = header.box;
    // The chart's other marks are its decorations, of every row.
    const decorations = marks.flatMap((other, index) =>
      isLayoutMark(other)
        ? []
        : [{ mark: other as Mark, key: other.spec.id ?? index, rows: undefined }],
    );
    const panel = this.#draw(
      { key: "", label: "", plot },
      mark,
      this.#indexOf(mark),
      marks,
      frame,
      {},
      "",
      decorations,
    );
    let vertices = 0;
    for (const item of panel.marks) vertices += item.draw.size(item);
    const { theme } = frame;
    const guides = [...header.guides, ...(header.inside?.(panel.plot) ?? [])];
    return { width, height, pixelRatio, theme, panels: [panel], guides, vertices };
  }

  /**
   * The chart's marks beside its one layout mark, as legends read them: its
   * decorations, which draw no series (annotations list their labels).
   */
  get besides(): MarkSeries[] {
    return this.#model.config.marks.flatMap((mark) =>
      isLayoutMark(mark) ? [] : [{ mark: mark as Mark, series: [] }],
    );
  }

  /** What names the items (and entries) of the chart's one layout mark: its id, or its index. */
  get layoutId(): MarkKey {
    const mark = this.#model.layouts[0]!;
    return mark.spec.id ?? this.#indexOf(mark);
  }

  /** A layout mark's index among the chart's marks: a map's or a 3D box's first layer's. */
  #indexOf(mark: LayoutMark): number {
    return mark.indices?.[0] ?? this.#model.config.marks.indexOf(mark);
  }

  /**
   * Draws the layout mark `item` names in `panel` of a scene, with the
   * state the facet's panels share, or a subplot's own.
   */
  panel(
    panel: ItemPanel,
    item: PanelItem,
    frame: ItemFrame,
    split: Pick<PanelSplit, "panels" | "members">,
    index: number,
  ): Panel {
    const { marks, panels, animation, facet } = this.#model.config;
    const state = panels ? panel.key : "";
    // Charts that animate changed values learn what moves in panels too.
    const keyed = typeof animation === "object" && animation.values === true;
    // The other marks the split draws in the panel are its decorations,
    // each known by its place among the chart's marks (a mark listed twice, by both).
    const members = split.members?.[index];
    const places = marks.flatMap((mark, i) => (isLayoutMark(mark) ? [] : [i]));
    const decorations = (split.panels[index] ?? []).flatMap(({ mark, rows }, k) =>
      members && !members[k] ? [] : [{ mark, key: mark.spec.id ?? places[k]!, rows }],
    );
    return this.#draw(
      panel,
      item.mark,
      item.index,
      marks,
      { ...frame, inPanel: true, keyed },
      item,
      state,
      decorations,
      // Decorations draw up to halfway to the panels beside, as far as the gaps given there.
      decorations.length > 0 ? (facet?.gap ?? {}) : undefined,
    );
  }

  #draw(
    panel: ItemPanel,
    mark: LayoutMark,
    index: number,
    marks: readonly ChartMark[],
    frame: ItemFrame,
    { rows, layerRows, fitRows }: Partial<PanelItem>,
    key: string,
    decorations: readonly Decoration[] = [],
    gaps?: { row?: number | undefined; column?: number | undefined },
  ): Panel {
    const state = this.#state(key);
    const model = this.#model;
    const camera = state.camera?.current;
    const id = mark.spec.id ?? index;
    const laid = mark.draw({
      ...frame,
      selected: model.layoutHighlight ?? model.layoutLooks,
      covered: model.layoutCoverage,
      membership: model.layoutMembership,
      owner: model,
      drillable: !!model.config.interaction?.zoom,
      id,
      bounds: panel.plot,
      rows,
      layerRows,
      fitRows,
      // The root, then its ancestors nearest first, for a root the data lost.
      root: [state.root.key, ...state.root.path.map((step) => step.key).reverse()].filter(
        (step) => step !== null,
      ),
      moved: movedNow(state),
      nodePositions: state.positions,
      clock: this.#clock,
      viewport: this.transitionViews?.get(key) ?? state.view,
      camera,
    });
    const plot = laid.basemap?.credit?.plot ?? panel.plot;
    // Hidden whole (a map or a 3D box with every layer), it draws nothing,
    // laid out still so that its view and state stay; one of some layers
    // hidden leaves them out itself.
    const { layers, indices } = mark;
    const hidden = layers
      ? layers.every((layer, k) => hiddenWhole(layer, layer.spec.id ?? indices![k]!, frame))
      : hiddenWhole(mark, id, frame);
    const result = hidden ? drawnHidden(laid) : laid;
    // Of these options and data: what makes its items' rows (see `rowsOfItem`).
    const config = model.config;
    const tables = [mark.table, ...(mark.otherTables ?? [])].flatMap((table) =>
      table ? [[table, table.version, table.generation] as const] : [],
    );
    const current = () =>
      model.config === config &&
      tables.every(
        ([table, version, generation]) =>
          table.version === version && table.generation === generation,
      );
    // A map's layers joined are laid out once, their items keyed by each layer.
    for (const key of layers ? layers.map((layer, k) => layer.spec.id ?? indices![k]!) : [id]) {
      const panels = this.#laid.get(key) ?? new Map<string, Laid>();
      this.#laid.set(key, panels.set(panel.key, { result: laid, current }));
    }
    this.#drew = true;
    // Its items are picked through `itemAt` (model/pick.ts, `pickLayout`).
    this.records.push({
      mark: id,
      panel: panel.key,
      frame: undefined,
      geometry: result.geometry,
      series: [],
      layout: result,
      layoutMark: mark,
      revision: model.revision,
      current: model.whileCurrent(mark),
    });
    this.#views.push({
      ...panel,
      plot,
      items: true,
      result,
      camera,
      index,
      indices,
      // What the values measure, by its field's label where it is a field.
      measure:
        mark.measureField === undefined
          ? mark.measure
          : (frame.features?.fields?.of(mark.table, mark.measureField)?.label ?? mark.measure),
      marks,
      state: key,
      rows,
      layerRows,
    });
    // Every panel of a state draws the same root and layout: the first says what they are.
    if (this.#views.findIndex((view) => view.state === key) === this.#views.length - 1)
      settle(state, result);
    // A mark hidden whole draws no items: what follows them draws nothing either.
    const list = mark.publishes ? () => result.items?.() ?? [] : undefined;
    const basemap = result.basemap && { basemap: result.basemap };
    if (decorations.length === 0)
      return {
        key: panel.key,
        plot,
        grids: [],
        axes: [],
        marks: result.geometry,
        items: { mark: id, list },
        ...basemap,
      };
    // Its decorations, after it in the same frame, and again over each frame a transition draws.
    const { width, height } = model;
    const chart = { x: 0, y: 0, width, height };
    // In facets and subplots, the panel's box: its plot, and up to half the gaps given beside it,
    // where what is not cut to the plot draws and is picked.
    const keep =
      gaps &&
      clipTo(
        {
          x: plot.x - (gaps.column ?? 0) / 2,
          y: plot.y - (gaps.row ?? 0) / 2,
          width: plot.width + (gaps.column ?? 0),
          height: plot.height + (gaps.row ?? 0),
        },
        chart,
      );
    const drawWith = (items: (() => readonly ItemInfo[]) | undefined) =>
      decorate(
        decorations,
        { id, type: mark.spec.type },
        items,
        {
          plot,
          chart,
          pixelRatio: model.pixelRatio,
          rasterRatio: model.rasterRatio,
          theme: frame.theme,
          paint: frame.paint,
          read: frame.read,
          surface: frame.surface,
          locale: frame.locale,
          hidden: frame.hidden,
          owner: model,
          panel: panel.key,
          scene: ++this.#scenes,
          clouds: false,
          measure: frame.measure,
          features: frame.features,
          highlighted: model.layoutHighlight,
          ...POOLS,
        },
        model.revision,
        (other) => model.whileCurrent(other),
        keep,
      );
    const decorated = drawWith(list);
    this.records.push(...decorated.records);
    for (const record of decorated.records) this.#decorations.add(record);
    return {
      key: panel.key,
      plot,
      grids: [],
      axes: [],
      marks: painted(result.geometry, decorated.geometry),
      items: {
        mark: id,
        list,
        decorate: (under, items) => {
          const { geometry, records } = drawWith(items);
          return { marks: painted(under, geometry), records };
        },
      },
      ...(keep && { keep: [keep] }),
      ...basemap,
    };
  }

  #state(key: string): ItemState {
    let state = this.#states.get(key);
    if (!state) {
      state = {
        root: NO_ROOT,
        reconciled: undefined,
        rootChanges: 0,
        moved: new Map(),
        dragged: undefined,
        positions: { current: undefined },
        view: { x: null, y: null },
      };
      this.#states.set(key, state);
    }
    return state;
  }

  /**
   * The items layout mark `mark` drew in `scene` (the frame on screen),
   * copied, with `revision`, the revision drawn: in `panel`, which charts
   * drawing the mark in several panels need; undefined until a frame drew,
   * and in charts without layout marks (any more). Throws for an id of none
   * of the chart's layout marks, for marks whose items have no geometry, and
   * for a panel not drawing it.
   */
  getItems(
    { mark, panel }: { mark: string; panel?: string | undefined },
    scene: Scene | undefined,
    revision: number | undefined,
  ): { revision: number; items: ItemInfo[] } | undefined {
    if (this.#model.layouts.length === 0) return undefined;
    const { marks } = this.#model.config;
    const owner = marks.find((other) => other.spec.id === mark);
    const fail = (message: string, path = "mark") =>
      new ChartError({
        code: owner ? "invalid-option" : "unknown-reference",
        path,
        message: `getItems ${path}: ${message}`,
      });
    const layouts = marks
      .filter(isLayoutMark)
      .flatMap(({ spec }) => (spec.id === undefined ? [] : [`"${spec.id}"`]));
    if (!owner || !isLayoutMark(owner))
      throw fail(
        `${owner ? `"${mark}" is a ${owner.spec.type}, not a layout mark` : `no mark has id "${mark}"`}; name ${layouts.length ? `one of ${layouts.join(", ")}` : "a layout mark by its id"}`,
      );
    if (!owner.publishes)
      throw fail(
        `"${mark}" is a ${owner.spec.type}, whose items give no geometry; getItems reads pies, funnels, treemaps, and sunbursts`,
      );
    if (!scene || revision === undefined) return undefined;
    const drawing = scene.panels.filter(({ items }) => items?.mark === mark);
    const names = drawing.map(({ key }) => JSON.stringify(key)).join(", ");
    const one =
      panel === undefined
        ? drawing.length > 1
          ? undefined
          : drawing[0]
        : drawing.find(({ key }) => key === panel);
    if (!one && (panel !== undefined || drawing.length > 1))
      throw fail(
        panel === undefined
          ? `"${mark}" draws in panels ${names}; name one`
          : `"${mark}" is drawn in ${names ? `panels ${names}` : "no panel"}, not "${panel}"`,
        panel === undefined ? "mark" : "panel",
      );
    return { revision, items: copiesOf(one?.items?.list?.() ?? []) };
  }

  /** What the layout mark drew in `panel` (the first by default). */
  result(panel?: string): LayoutResult | undefined {
    return this.#view(panel)?.result;
  }

  /**
   * The panel keyed `panel`, when it has what a method needs (`has`);
   * without `panel`, the first that has it, all of them sharing one state.
   * Throws, naming `method`, for a panel without it, for a chart without
   * any, and for several states without `panel`.
   */
  #owner(has: Has, panel: string | undefined, method: string): ItemView {
    const views = this.#views.filter((view) => (has === "plane" ? planar(view) : view.result[has]));
    const what = WHAT[has];
    const names = () => views.map(({ key }) => JSON.stringify(key)).join(", ");
    if (views.length === 0)
      throw new ChartError({
        code: "unsupported",
        message: `${method}: the chart has no ${what}`,
      });
    const view =
      panel === undefined
        ? views.find(({ state }) => state !== views[0]!.state)
          ? undefined
          : views[0]
        : views.find(({ key }) => key === panel);
    if (view) return view;
    throw new ChartError({
      code: panel === undefined ? "invalid-option" : "unknown-reference",
      path: "panel",
      panel,
      message:
        panel === undefined
          ? `${method}: panel is required; the ${what} panels are ${names()}`
          : `${method}: panel ${JSON.stringify(panel)} has no ${what}; name one of ${names()}`,
    });
  }

  /** The panels a change of a state belongs to, when they are a subplot's. */
  #scope(view: ItemView): { panels?: readonly string[] } {
    return view.state === "" ? {} : { panels: [view.key] };
  }

  /**
   * The subplot whose own tree (`drill`), network (`moves`), or 3D camera a
   * write naming `panel`, or none, changes, as its reports name it; "" for
   * the chart's. Throws as the write would for a panel of none, or a chart
   * of no camera.
   */
  scopeOf(has: "drill" | "moves" | "camera", panel: string | undefined): string {
    if (has === "camera") return this.#written(panel)[0];
    const method = has === "drill" ? "setDrillRoot" : "setItemPosition";
    return this.#scope(this.#owner(has, panel, method)).panels?.[0] ?? "";
  }

  /**
   * The scopes of the state the last scene has, as the chart's state names
   * them (dom/chart-state.ts): each plane's x and y, apart from the axes'
   * instances (see `viewKey`), each tree's root and network's moves by
   * state, and each camera.
   */
  owners(): string[] {
    const scopes = [...this.#states].flatMap(([key, { camera }]) =>
      camera ? [`camera ${key}`] : [],
    );
    for (const view of this.#views) {
      const { result, state } = view;
      if (planar(view)) scopes.push(`plane x ${state}`, `plane y ${state}`);
      if (result.drill) scopes.push(`drill ${state}`);
      if (result.moves) scopes.push(`itemMove ${state}`);
    }
    return scopes;
  }

  /**
   * The root of the tree a write to `panel` drills, its camera, or where
   * node `key` of its network is moved to (null for where the layout puts
   * it), as their reports say: what a write refused for a basis older than
   * the state reports.
   */
  now(
    type: "drill" | "camera" | "itemMove",
    panel: string | undefined,
    key: string,
  ): ItemChanges["drill" | "camera" | "itemMove"] {
    if (type === "camera") {
      const [state, { current }] = this.#written(panel);
      return { camera: { ...current }, ...(state && { panels: [state] }) };
    }
    const view =
      type === "drill"
        ? this.#owner("drill", panel, "setDrillRoot")
        : this.#owner("moves", panel, "setItemPosition");
    const { root, moved } = this.#state(view.state);
    const scope = this.#scope(view);
    if (type === "drill") return { ...root, ...scope };
    const [x, y] = moved.get(key) ?? [];
    return { key, position: x === undefined ? null : { x, y: y! }, phase: "commit", ...scope };
  }

  /**
   * The scope of the chart's state (see `owners`) of instance `of` when
   * item views made it, a plane's axis, in a write or a report; undefined
   * for an axis' instance, whose name a plane's may be.
   */
  planeScope(of: { scale: string; instance: string }): string | undefined {
    return PLANE_AXES.has(of) ? `plane ${of.scale} ${of.instance}` : undefined;
  }

  /**
   * The planes' axes among scopes `keys` (see `owners`) as they are, as a
   * change of view reports them: what a write refused for a basis older
   * than them reports; undefined for none.
   */
  planesNow(keys: readonly string[]): PlaneViewChange | undefined {
    const scales = this.planes.filter(({ scale, instance }) =>
      keys.includes(`plane ${scale} ${instance}`),
    );
    if (!scales.length) return undefined;
    const panels = new Set(scales.flatMap(({ panels }) => panels));
    return this.current({
      cause: "api",
      scales: scales.map((scale) => ({ ...scale, view: null })),
      views: [...panels].map((panel) => ({
        panel,
        x: null,
        y: null,
        yRight: null,
        types: { x: "linear", y: "linear" },
      })),
    });
  }

  /**
   * The node a tree is drilled into (see `Chart.getDrillRoot`), as set
   * though not drawn yet: in `panel`'s state, or the chart's one; undefined
   * for charts without trees.
   */
  drillRoot(panel?: string): DrillRoot | undefined {
    if (!this.#views.some(({ result }) => result.drill)) return undefined;
    return this.#state(this.#owner("drill", panel, "getDrillRoot").state).root;
  }

  /** A drill root the data changed since last asked (a node it lost), once, with its scope. */
  reconciled(): ItemChanges["drill"] | undefined {
    for (const view of this.#views) {
      const state = this.#states.get(view.state);
      const root = state?.reconciled;
      if (!root) continue;
      state.reconciled = undefined;
      return { ...root, ...this.#scope(view) };
    }
    return undefined;
  }

  /**
   * Takes a frame's reconciled roots and cameras, before any listener runs,
   * and gives what reports them (before the frame's hover and render
   * listeners), with the frame's revision and, for roots, the `cause` of
   * the change that took their nodes away (data, options).
   */
  takeFrame(revision: number, cause: ChangeCause): () => void {
    const roots: {
      change: ItemChanges["drill"];
      key: string;
      state: ItemState;
      changes: number;
    }[] = [];
    for (const view of this.#views) {
      const state = this.#states.get(view.state);
      const root = state?.reconciled;
      if (!root) continue;
      state.reconciled = undefined;
      const change = { ...root, ...this.#scope(view) };
      roots.push({ change, key: view.state, state, changes: state.rootChanges });
    }
    const cameras = this.#takeCameras(revision);
    return () => {
      for (const { change, key, state, changes } of roots) {
        // A listener's drill, or a frame a listener drew, since takes its place,
        // as does a new state of a tree its owner lost and drew again.
        if (this.#states.get(key) !== state || state.rootChanges !== changes) continue;
        this.by(cause, () => this.changed?.("drill", change), revision);
      }
      cameras();
    };
  }

  /**
   * Drills the tree of `panel` (or the chart's one) into a node, named by
   * its item key or its names from the top level down, or with null back
   * out to the whole tree; the drill root then, or undefined when it did
   * not change. Throws for a node the tree does not have, and for charts
   * without trees. In facets, every panel shares the root.
   */
  setDrillRoot(
    node: string | readonly (string | null)[] | null,
    panel?: string,
  ): ItemChanges["drill"] | undefined {
    const view = this.#owner("drill", panel, "setDrillRoot");
    const drill = view.result.drill!;
    const key = node === null ? null : drill.find(node);
    if (key === undefined)
      throw new RangeError(`setDrillRoot: no node ${JSON.stringify(node)} in the tree`);
    const state = this.#state(view.state);
    // Against the root set, though a frame may not have drawn it yet.
    if (key === state.root.key) return undefined;
    this.#model.drilled?.();
    const root = { key, path: key === null ? [] : drill.pathTo(key) };
    state.root = root;
    state.rootChanges++;
    // A change the data made before this one is no longer the chart's to report.
    state.reconciled = undefined;
    const change = { ...root, ...this.#scope(view) };
    this.changed?.("drill", change);
    return change;
  }

  /**
   * Moves a network's node, keyed as its items are, to a place in layout
   * units, or with null back to the layout, in `panel`'s network (or the
   * chart's one); what changed, or undefined for nothing. Throws for a key
   * of no node of the network (a hidden group's are). In a force layout
   * that settles, the nodes near it settle around it once the chart draws.
   */
  setItemPosition(
    key: string,
    position: { x: number; y: number } | null,
    panel?: string,
  ): ItemChanges["itemMove"] | undefined {
    const owner = this.#owner("moves", panel, "setItemPosition");
    // Facet panels share one network, a node drawn in any of them.
    const view =
      (panel === undefined &&
        (this.#views.find(
          ({ state, result }) => state === owner.state && result.moves?.movable(key),
        ) ??
          this.#views.find(
            ({ state, result }) => state === owner.state && result.moves?.inPanel(key),
          ))) ||
      owner;
    const moves = view.result.moves!;
    const state = this.#state(view.state);
    state.dragged = undefined;
    const report = (change: Omit<ItemChanges["itemMove"], "phase">) => {
      const scoped = { ...change, phase: "commit" as const, ...this.#scope(view) };
      this.changed?.("itemMove", scoped);
      return scoped;
    };
    // A node moved before its group was hidden can go back all the same.
    if (position === null)
      return state.moved.delete(key) ? report({ key, position: null }) : undefined;
    // A hidden group's node too: it is drawn there once shown.
    if (!moves.inPanel(key))
      throw new RangeError(`setItemPosition: no node ${JSON.stringify(key)} in the network`);
    const { x, y } = position;
    if (!(Number.isFinite(x) && Number.isFinite(y)))
      throw new RangeError(
        `setItemPosition position: expected finite x and y; received x ${x}, y ${y}`,
      );
    const [px, py] = state.moved.get(key) ?? [];
    if (px === x && py === y) return undefined;
    state.moved.set(key, [x, y]);
    return report({ key, position: { x, y } });
  }

  /**
   * Puts every moved node of `panel`'s network (or the chart's one) back
   * where the layout puts them, reporting each: the toolbar's and the
   * keyboard's reset.
   */
  resetItemPositions(panel?: string): void {
    const view = this.#owner("moves", panel, "resetItemPositions");
    const state = this.#state(view.state);
    state.dragged = undefined;
    for (const key of [...state.moved.keys()])
      this.setItemPosition(key, null, view.key || undefined);
  }

  /**
   * Takes over where the networks of `other` (a chart this one replaces)
   * have their nodes, state by state; they lay out from there once drawn.
   */
  adoptPositions(other: ItemViews): void {
    for (const [key, state] of other.#states) {
      const positions = state.positions.current;
      if (positions) this.#state(key).positions.current = positions;
    }
  }

  /** The nodes moved so far in `panel`'s network (or the chart's one), in layout units. */
  movedItems(panel?: string): ReadonlyMap<string, readonly [number, number]> {
    if (!this.#views.some(({ result }) => result.moves)) return new Map();
    return this.#state(this.#owner("moves", panel, "getItemPositions").state).moved;
  }

  /** `movedItems`, as `Chart.getItemPositions` gives them. */
  positions(panel?: string): Record<string, { x: number; y: number }> {
    const out: Record<string, { x: number; y: number }> = {};
    for (const [key, [x, y]] of this.movedItems(panel)) out[key] = { x, y };
    return out;
  }

  /**
   * The controls the chart's layout marks ask for with its settings and
   * each subplot's own (see `LayoutMark.controls`), which may turn on what
   * the chart's leave off.
   */
  asked(): LayoutControls[] {
    const model = this.#model;
    const ids = model.config.panels?.list.map(({ id }) => id);
    // Each mark, by the settings of the panels it draws in.
    return model.layouts.flatMap((mark) => {
      const { panel } = mark.spec as { panel?: string };
      return (ids && panel === "*" ? ids : [panel]).flatMap(
        (key) => mark.controls?.(model.interactionOf(key)) ?? [],
      );
    });
  }

  /** What the chart's description adds about the keys of its layout marks' controls. */
  get hint(): string | undefined {
    const hints = new Set(
      this.asked()
        .map(({ hint }) => hint)
        .filter(Boolean),
    );
    return [...hints].join(" ") || undefined;
  }

  /** What layout marks' summaries say beyond their data and hidden keys: the roots and cameras drawn. */
  get summaryKey(): string {
    return JSON.stringify(this.#views.map(({ result, camera }) => [result.drill?.key, camera]));
  }

  /** The legends of the color scales and size keys of layout marks drawn in panels, by key. */
  legends(): (readonly [string, LegendPart])[] {
    const model = this.#model;
    const { theme, config } = model;
    return model.layouts.flatMap((mark) =>
      (mark.legends?.(theme, config.locale, model.paint) ?? []).map(
        (part) => [part.key, part] as const,
      ),
    );
  }

  /**
   * Shows a node of `panel`'s network being dragged at a place in layout
   * units, or none (null), without making it a move.
   */
  drag(key: string | null, at?: readonly [number, number], panel?: string): void {
    // Without a panel, null ends every drag.
    if (key === null && panel === undefined) {
      for (const state of this.#states.values()) state.dragged = undefined;
      return;
    }
    const view = this.#owner("moves", panel, "drag");
    const state = this.#state(view.state);
    state.dragged = key === null || !at ? undefined : { key, at };
  }

  /**
   * Whether the chart's view of `panel` is a plane's (a map's or a
   * network's), which `view` and `setView` change; without `panel`,
   * whether the chart's one is, having no panels with axes.
   */
  ownsView(panel: string | undefined): boolean {
    const planes = this.#views.filter(planar);
    return panel === undefined
      ? planes.length > 0 && this.#model.panels().length === 0
      : planes.some(({ key }) => key === panel);
  }

  /**
   * What a lasso drawn on the plane of `panel` (or the chart's one, without
   * panels with axes) belongs to: the plane's x and y (see `#plane`) and
   * the panels of its state, as they are drawn; undefined where the view
   * is not a plane's (see `ownsView`).
   */
  select(panel: string | undefined): SelectionOwner | undefined {
    if (!this.ownsView(panel)) return undefined;
    const { state } = this.#owner("plane", panel, "select");
    const views = () => this.#views;
    return {
      scales: this.#plane(state),
      plane: true,
      get panels() {
        return views().flatMap(({ key, result, ...view }) =>
          view.state === state && result.plane ? [key] : [],
        );
      },
    };
  }

  /** Every plane's x and y (see `#plane`), which a reset of every view resets. */
  get planes(): ScaleInstance[] {
    return [...new Set(this.#views.filter(planar).map(({ state }) => state))].flatMap((state) =>
      this.#plane(state),
    );
  }

  /**
   * The instances of x and y a plane is, keyed by its state, with the
   * panels drawing it: its axes are "linear", in its units.
   */
  #plane(state: string): [ScaleInstance, ScaleInstance] {
    const panels = this.#views.flatMap((view) =>
      view.state === state && planar(view) ? [view.key] : [],
    );
    const of = (scale: "x" | "y") =>
      planeAxis<ScaleInstance>({ scale, instance: state, type: "linear", panels });
    return [of("x"), of("y")];
  }

  /**
   * The part of the plane of `panel` (or the chart's one) shown, as the
   * chart's viewport; when `checked`, undefined unless the chart's view
   * is a plane's (see `ownsView`).
   */
  view(panel?: string, checked = false): Viewport | undefined {
    if (checked && !this.ownsView(panel)) return undefined;
    const { x, y } = this.#state(this.#owner("plane", panel, "getViewport").state).view;
    return { x, y, yRight: null };
  }

  /**
   * Shows a part of the plane of `panel` (or the chart's one, or with null
   * and no panel every plane's whole), as `Chart.setViewport` does: x and
   * y ranges in its units, a pair an x range, null the whole plane; ranges
   * left out keep their view. Reports the change, of `cause`, as one
   * `viewport` event; `joined`, returns it instead, for the chart to report
   * with the change of its axes' views it makes.
   */
  setView(
    view: Partial<Viewport> | readonly [number, number] | null,
    panel: string | undefined,
    cause: ChangeCause = "api",
    joined = false,
  ): PlaneViewChange | undefined {
    const all = view === null && panel === undefined;
    const owners = all
      ? this.#views.filter(
          (view, i) =>
            planar(view) && this.#views.findIndex((other) => other.state === view.state) === i,
        )
      : [this.#owner("plane", panel, "setViewport")];
    const change: Partial<Viewport> = Array.isArray(view)
      ? { x: view as readonly [number, number] }
      : ((view as Partial<Viewport> | null) ?? { x: null, y: null });
    if (change.yRight)
      throw new ChartError({
        code: "unsupported",
        path: "yRight",
        panel,
        message: "setViewport yRight: a map or network has no right axis; drop yRight",
      });
    const xs: ScaleView[] = [];
    const ys: ScaleView[] = [];
    const views: ViewReport["views"][number][] = [];
    for (const owner of owners) {
      const state = this.#state(owner.state);
      const was = state.view;
      const next = {
        x: change.x === undefined ? was.x : ascending(change.x),
        y: change.y === undefined ? was.y : ascending(change.y),
      };
      // A street map stops at the world. Report and retain the ranges
      // actually shown, so the next drag starts at the limit too.
      if (owner.result.basemap && (next.x || next.y)) {
        const held = owner.result.plane!.view(next);
        if (held.limited) {
          if (next.x) next.x = held.x;
          if (next.y) next.y = held.y;
        }
      }
      if (same(next.x, was.x) && same(next.y, was.y)) continue;
      state.view = next;
      const [x, y] = this.#plane(owner.state);
      if (!same(next.x, was.x)) xs.push(planeAxis({ ...x, view: next.x }));
      if (!same(next.y, was.y)) ys.push(planeAxis({ ...y, view: next.y }));
      for (const key of x.panels)
        views.push({ panel: key, ...next, yRight: null, types: { x: "linear", y: "linear" } });
    }
    if (!views.length) return undefined;
    const made = { cause, ...(panel !== undefined && { panel }), scales: [...xs, ...ys], views };
    if (joined) return made;
    this.changed?.("viewport", made);
    return undefined;
  }

  /** A change of view reported after it was made (`change`): its planes' views as they are now. */
  current(change: PlaneViewChange): PlaneViewChange {
    const now = (panel: string) =>
      this.#state(this.#owner("plane", panel, "setViewport").state).view;
    return {
      ...change,
      scales: change.scales.map((scale) =>
        planeAxis({ ...scale, view: now(scale.panels[0]!)[scale.scale as "x" | "y"] }),
      ),
      views: change.views.map((view) => ({ ...view, ...now(view.panel) })),
    };
  }

  /** The panels drawn, in order, with what was drawn there and the key of their state. */
  get panels(): readonly (ItemPanel & {
    items: true;
    result: LayoutResult;
    /** The mark's index among the chart's marks (a map's or a 3D box's first layer's). */
    index: number;
    state: string;
    camera?: Camera | undefined;
  })[] {
    return this.#views.map((view) => ({
      ...view,
      camera: this.#states.get(view.state)?.camera?.current,
    }));
  }

  /** The view of panel `key`; the first without one. */
  #view(key: string | undefined): ItemView | undefined {
    return key === undefined ? this.#views[0] : this.#views.find((view) => view.key === key);
  }

  /**
   * The item under a pixel: in the panel holding it, or in `panel`. In a
   * chart of one layout mark, wherever the pixel is.
   */
  inspect(px: number, py: number, panel?: string): ItemInspection | undefined {
    const view =
      panel !== undefined
        ? this.#view(panel)
        : this.#views.find(
            ({ key, plot }) =>
              !this.#named || (inside(plot, px, py) && !this.#model.coveredAt(key, px, py)),
          );
    if (!view) return undefined;
    const pick = this.transitionItems?.get(view.key);
    const item = pick
      ? pick(px, py)
      : view.result.itemAt(px, py, (layer) => this.#inspectable(view, layer));
    return this.#inspection(view, item);
  }

  /**
   * The item `result` laid out in panel `key` under a pixel: as a drill's
   * frame draws it while one plays, else as laid out.
   */
  itemAt(key: string, result: LayoutResult, px: number, py: number): LayoutItem | undefined {
    const pick = this.transitionItems?.get(key);
    return pick ? pick(px, py) : result.itemAt(px, py);
  }

  /** The item keyed `key` in `panel` (the first panel by default). */
  inspectItem(key: string, panel?: string): ItemInspection | undefined {
    const view = this.#view(panel);
    const at = view?.result.indexOf(key) ?? -1;
    return at < 0 ? undefined : this.#inspection(view!, view!.result.item(at));
  }

  /**
   * In `panel` (the first by default), the key of the item `step` items
   * after the one keyed `key` (before, for negative steps), stopping at the
   * ends. Without a current item, steps count from before the first item,
   * or after the last for negative ones.
   */
  stepItem(key: string | undefined, step: number, panel?: string): string | undefined {
    const view = this.#view(panel);
    if (!view || view.result.count === 0) return undefined;
    const { result } = view;
    // Joined layers read in contiguous runs. Skip a disabled layer as a
    // whole, without walking all its rows on each keyboard move.
    const skips = view.indices
      ? view.indices.some((_, layer) => !this.#inspectable(view, layer))
      : !this.#inspectable(view, undefined);
    if (skips) {
      const current = key === undefined ? -1 : result.indexOf(key);
      const ranges: { start: number; end: number; offset: number }[] = [];
      let count = 0;
      let at = -1;
      for (let start = 0; start < result.count; ) {
        const layer = result.item(start).layer;
        let low = start + 1;
        let high = result.count;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (result.item(middle).layer === layer) low = middle + 1;
          else high = middle;
        }
        if (this.#inspectable(view, layer)) {
          ranges.push({ start, end: low, offset: count });
          if (current >= start && current < low) at = count + current - start;
          count += low - start;
        }
        start = low;
      }
      if (count === 0) return undefined;
      const from = at >= 0 ? at : step > 0 ? -1 : count;
      const position = Math.min(count - 1, Math.max(0, from + step));
      const range = ranges.find(({ start, end, offset }) => position < offset + end - start)!;
      return result.item(range.start + position - range.offset).key;
    }
    const at = key === undefined ? -1 : result.indexOf(key);
    const from = at >= 0 ? at : step > 0 ? -1 : result.count;
    return result.item(Math.min(result.count - 1, Math.max(0, from + step))).key;
  }

  /**
   * Where a key moves the keyboard cursor among the items of panel `panel`
   * from `from` (the cursor, perhaps in another panel; `enters` arriving at
   * the panel's first item): on the item there, keyed "" in a panel with
   * nothing to read (still a stop, which says so); null for Escape, which
   * leaves the items; undefined for keys that do nothing here.
   */
  step(
    key: string,
    from: { panel: string; key: string } | null,
    panel: string,
    enters: boolean,
  ): { panel: string; key: string; position: number } | null | undefined {
    if (key === "Escape") return null;
    const step = enters ? 1 : ITEM_STEPS[key];
    if (step === undefined) return undefined;
    // Steps go from the item the cursor is on; arriving, or when that item
    // went (hidden, or the panel drawn anew), from the panel's first or last.
    const on = from?.panel === panel && this.inspectItem(from.key, panel) !== undefined;
    const at = this.stepItem(on ? from!.key : undefined, step, panel) ?? "";
    return { panel, key: at, position: 0 };
  }

  /**
   * What the keyboard cursor says in panel `panel`: the item it is on
   * (`item`, described), or the panel's summary; arriving (`arrives`) in a
   * facet panel or subplot, the panel's name first.
   */
  said(item: string | undefined, panel: string, arrives: boolean): string {
    const text = item ?? this.summary(panel);
    const name = this.#views.find(({ key }) => key === panel)?.label;
    return arrives && name ? `${name}: ${text}` : (text ?? "");
  }

  /**
   * What each layout mark left out as last drawn, by its index among the
   * chart's marks (each layer of a map or a 3D box by its own): over the
   * panels facets split its rows into, and once for a mark drawing all its
   * rows in several panels; null for a mark that counts none of it
   * (`LayoutResult.omissions`).
   */
  omissions(): Map<number, Tally | null> {
    const tallies = new Map<number, Tally | null>();
    const seen = new Map<number, Set<Uint32Array | undefined>>();
    for (const { result, index, indices, rows, layerRows } of this.#views) {
      (indices ?? [index]).forEach((at, layer) => {
        const read = indices ? layerRows?.[layer] : rows;
        const drawn = seen.get(at) ?? new Set();
        seen.set(at, drawn);
        if (drawn.has(read)) return;
        drawn.add(read);
        const tally = tallies.get(at);
        if (tally === null) return;
        const left = result.omissions?.(layer);
        if (!left) {
          tallies.set(at, null);
          return;
        }
        const counts = tally ?? new Tally();
        tallies.set(at, counts);
        counts.addAll(left);
      });
    }
    return tallies;
  }

  /**
   * What was drawn, for screen readers: `panel`'s summary; without one, the
   * chart's one panel's, or each panel's after its name, up to `max` panels.
   */
  summary(panel?: string, max = Number.POSITIVE_INFINITY): string | undefined {
    if (panel !== undefined || !this.#named) return this.#view(panel)?.result.summary();
    const views = this.#views;
    const parts = views.slice(0, max).map(({ label, result }) => `${label}: ${result.summary()}`);
    if (views.length > max) parts.push(`${views.length - max} more panels.`);
    return parts.join(" ") || undefined;
  }

  #inspectable(view: ItemView, layer: number | undefined): boolean {
    const mark = layer === undefined ? view.index : (view.indices?.[layer] ?? layer);
    const owner = view.marks[mark];
    return !owner || !("inspect" in owner.spec) || owner.spec.inspect !== false;
  }

  #inspection(view: ItemView, item: LayoutItem | undefined): ItemInspection | undefined {
    if (!item || !this.#inspectable(view, item.layer)) return undefined;
    const { key, label, names, color, text, value, px, py, outline, values, row, coverage } = item;
    // A map's or a 3D box's items name their layer among its layers.
    const mark = item.layer === undefined ? view.index : (view.indices?.[item.layer] ?? item.layer);
    const owner = view.marks[mark] as (ChartMark & { table?: Table }) | undefined;
    // An item summing rows (a slice, a tree's node, a link) has fields where it is one row.
    const one =
      row ??
      (owner?.spec.tooltip && owner.table ? this.soleRowAt(key, owner.table, view.key) : undefined);
    const written = this.writer?.(owner, one, { label, value, text }, names);
    return {
      axis: "item",
      key,
      value,
      label: item.measure ?? view.measure,
      points: [
        {
          mark,
          markId: view.marks[mark]?.spec.id,
          key,
          label,
          row,
          color,
          text,
          value,
          px,
          py,
          // A copy: marks may keep their items.
          ...(names && { names: [...names] }),
          ...written,
          ...(coverage && { coverage }),
        },
      ],
      outline,
      ...(values && { values }),
      ...(this.#named && { panel: view.key }),
    };
  }
}

/**
 * Takes what a state's first panel drew as the state's: the drill root as
 * drawn (a node the data lost gives way to an ancestor, reported once), and
 * moves of nodes its network still has, drawn or not (too large, or
 * still being arranged).
 */
function settle(state: ItemState, result: LayoutResult): void {
  const { drill, moves } = result;
  if (drill && drill.key !== state.root.key)
    state.reconciled = { key: drill.key, path: drill.path };
  const root = drill ? { key: drill.key, path: drill.path } : NO_ROOT;
  if (root.key !== state.root.key) state.rootChanges++;
  state.root = root;
  if (!moves) return;
  for (const key of state.moved.keys()) if (!moves.owns(key)) state.moved.delete(key);
  if (state.dragged && !moves.owns(state.dragged.key)) state.dragged = undefined;
}

/**
 * Buffers decorations draw into: their own each frame, as they are few,
 * never a mark's pooled ones (model/model.ts).
 */
const POOLS: Pick<Frame, "polyline" | "floats" | "doubles" | "bytes"> = {
  polyline() {
    throw new Error("decorations draw no lines");
  },
  floats: (_key, _stage, length) => new Float32Array(length),
  doubles: (_key, _stage, length) => new Float64Array(length),
  bytes: (_key, _stage, length) => new Uint8ClampedArray(length),
};

/** `box` cut to `within`. */
function clipTo(box: Rect, within: Rect): Rect {
  const x = Math.max(box.x, within.x);
  const y = Math.max(box.y, within.y);
  const right = Math.min(box.x + box.width, within.x + within.width);
  const bottom = Math.min(box.y + box.height, within.y + within.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** The moves to draw: those made, and the node being dragged, which is no move yet. */
function movedNow(state: ItemState): MovedNodes | undefined {
  const dragged = state.dragged;
  if (state.moved.size === 0 && !dragged) return undefined;
  const at = new Map(state.moved);
  if (dragged) at.set(dragged.key, dragged.at);
  return { at, held: state.moved };
}

/** An ascending range, or null for none or an empty one. */
function ascending(range: readonly [number, number] | null): readonly [number, number] | null {
  return range && range[0] !== range[1] ? [Math.min(...range), Math.max(...range)] : null;
}

function same(a: readonly [number, number] | null, b: readonly [number, number] | null): boolean {
  return a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);
}

function inside(plot: Rect, px: number, py: number): boolean {
  return px >= plot.x && px <= plot.x + plot.width && py >= plot.y && py <= plot.y + plot.height;
}
