// 3D charts: the layers of one (`point3d` points, `line3d` lines, and
// `surface` surfaces) share a box, its axes, and the camera. The chart model
// draws a chart's layout marks as one, which for 3D charts is a `Plot3D`: it
// plans each axis over every layer's data and draws the layers together,
// either through a GPU painter, which draws them all with one depth test
// (large charts whose every layer it can draw: see GPU_FACES_3D), or as
// faces written into one buffer and drawn in one order, so a point behind a
// surface is hidden by it.
//
// The order of faces is exact for points alone (back to front) and for one
// surface with any points: a height field over a grid can only hide what
// lies beyond it from the eye, so its cells are drawn row by row and column
// by column from the far side, and each point among the cells at its place,
// before or after its own cell by which side of it the point is on. With
// several surfaces, everything is drawn back to front by the depth of its
// center, which can be wrong where surfaces come close or cross; lines are
// approximate too (see marks/line3d.ts).
//
// The keyboard, screen readers, and the pointer on a GPU painter's charts
// read the layers' data, never their faces.

import type { Table } from "../data/table.ts";
import { facesDrawing } from "../draw/faces.ts";
import { type Formatter, formatNumber, timeValueFormatter } from "../format/format.ts";
import { isPattern, lazyFormat } from "../format/plain.ts";
import type { AxisOptions } from "../guides/options.ts";
import type { Mapping } from "../lod/m4.ts";
import {
  type AxisContext,
  type AxisType,
  niceAxisDomain,
  planAxis,
  usableDomain,
  valueDomain,
  valueFormatter,
} from "../model/axis.ts";
import { ItemViews } from "../model/item-views.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import type { ChartConfig } from "../model/model.ts";
import { domainEnds, listedCategories, unsuitedDomain } from "../model/scales.ts";
import { TIME_UNIT_MS } from "../scale/time.ts";
import type { Batch3D, Batches3D, FaceGeometry, Geometry, Rect } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { CameraSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { type Axis3D, boxGeometry, boxMargin } from "../three/axes.ts";
import {
  type Camera,
  checkBoxAspect,
  checkCamera,
  DEFAULT_CAMERA,
  resolveCamera,
  View,
} from "../three/camera.ts";
import { FaceBuffer, FaceIndex } from "../three/faces.ts";
import {
  hiddenWhole,
  type LayoutControls,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
} from "./layout-mark.ts";
import { legendParts } from "./legend-parts.ts";
import type { ColorRamp, GlyphKey, MARK } from "./mark.ts";
import { refuseValues } from "./still.ts";

export const AXES = ["x", "y", "z"] as const;
export type AxisName = (typeof AXES)[number];

/** What a layer's data is along one axis. */
export interface AxisData {
  field: string;
  kind: "number" | "time" | "category";
  /** For numbers and times: the extent of the finite values (positive ones on log axes). */
  extent: readonly [number, number] | undefined;
  /** For categories: those the rows hold, in dictionary order. */
  categories?: readonly string[];
}

/** A planned axis of a 3D chart: the box's view of it and how values read. */
export interface PlannedAxis extends Axis3D {
  name: AxisName;
  type: AxisType;
  /**
   * Formats one value, as tooltips show it: its `tooltipFormat`, marked
   * `own` (which fields' formats do not write over, `ShownField.over`),
   * else as the axis' values are written by default.
   */
  format: Formatter & { readonly own?: true };
  /** For category axes: each category's index along the axis. */
  categories?: ReadonlyMap<string, number>;
  /** How values map onto -1 to 1, for numbers and times; GPU painters place points with it. */
  mapping?: Mapping;
  /** Equal for axes that place every value alike, so layers keep what they found for one. */
  key: string;
}

/** What a layer reads in a scene: the chart's frame, the box's view and axes, and the shared faces. */
export interface Frame3D extends LayoutFrame {
  view: View;
  axes: readonly [PlannedAxis, PlannedAxis, PlannedAxis];
  faces: FaceBuffer;
}

/** What a layer writes its faces with. */
export interface FaceFrame3D extends Frame3D {
  /** With one surface in the chart, the order of its cells, which places everything else. */
  rank: Ranker | undefined;
  /**
   * Whether the faces stand in for a GPU painter that lost its context:
   * layers too large for the CPU leave theirs out, rather than fail, until a
   * fresh painter draws them.
   */
  lost: boolean;
}

/** With one surface in a chart, the order of its cells that places everything else among them. */
export interface Ranker {
  /** The key of a point at normalized (x, y, z): faces are sorted by key, then by depth. */
  key(x: number, y: number, z: number): number;
  /** The surface's columns and rows, normalized: lines are cut at them, so each piece lies over one cell. */
  columns: Float64Array;
  rows: Float64Array;
}

/**
 * What a layer shows, read from its data rather than from faces, so the
 * keyboard, screen readers, and summaries cost no projecting or sorting.
 */
export interface Items3D {
  /** How many items the keyboard visits, in reading order. */
  count: number;
  /** An item, placed on screen for the frame's view. */
  item(index: number): LayoutItem;
  /** The place in reading order of the item keyed `key`; -1 if not drawn. */
  indexOf(key: string): number;
  summary(): string;
}

/** What a layer's faces show, read back for the pointer. */
export interface Placed3D {
  /** The item a face the layer wrote shows, with the pointer at (px, py). */
  itemOfFace(local: number, px: number, py: number): LayoutItem | undefined;
}

/** One layer of a 3D chart. */
export interface Layer3D extends LayoutMark {
  /** Tells 3D layers from other layout marks. */
  readonly dimensions: 3;
  /** The radius of the dots its items are drawn as, in pixels; none for lines and surfaces. */
  readonly radius?: number;
  /** The layer's data along axis `k`; `log` when the axis is logarithmic. */
  axisData(k: number, log: boolean): AxisData;
  /** Continuous color scales for the legend. */
  scales(theme: Theme, locale: string | undefined, paint: PaintReader): [ColorRamp[], GlyphKey[]];
  /**
   * A surface: what orders the chart's faces when it is the only one (see
   * FaceFrame3D.rank); undefined when it is too large for the CPU to draw
   * and no GPU painter had it placed.
   */
  ranker?(frame: Frame3D): Ranker | undefined;
  /**
   * The layer's items for the frame's view, from caches kept per chart and
   * per planned axes (stable while the data is), so turning the camera
   * rebuilds nothing.
   */
  items(frame: Frame3D): Items3D;
  /** Writes the layer's faces into `frame.faces`. */
  place(frame: FaceFrame3D): Placed3D;
  /** What a GPU painter draws of the layer; undefined when it cannot, and the chart is drawn on the CPU. */
  batch?(frame: Frame3D): Batch3D | undefined;
  /** The item a GPU painter shows at (px, py), or within reach of it, nearest the eye. */
  pick?(frame: Frame3D, px: number, py: number): Hit3D | undefined;
}

/** An item the pointer is on, and its depth there (larger is nearer). */
export interface Hit3D {
  item: LayoutItem;
  depth: number;
  /** Steps of the depth buffer a GPU painter draws it back by (a surface's, so marks on it show). */
  behind?: number;
}

/**
 * Refuses a `zIndex` other than 0 on a 3D mark, whose spec has none but
 * which specs written by hand may give: a 3D box draws its marks by depth.
 */
export function checkDepthOrder(spec: object, type: string): void {
  const { zIndex } = spec as { zIndex?: unknown };
  if (zIndex !== undefined && zIndex !== 0)
    throw new ChartError({
      code: "unsupported",
      path: "zIndex",
      message: `${type} zIndex: a 3D box draws its marks by depth, not in an order of their own; drop zIndex, and place what must show in front nearer the camera, or in a panel of its own`,
    });
}

export function isLayer3D(mark: LayoutMark): mark is Layer3D {
  return (mark as Partial<Layer3D>).dimensions === 3;
}

/**
 * The 3D chart a chart's layout marks draw, when they are all 3D layers;
 * throws for any other mark among them, repeated ids, and options 3D charts
 * do not take.
 */
export function joinLayers3D(
  marks: readonly LayoutMark[],
  config: ChartConfig,
  indices?: readonly number[],
  panel?: string,
): Plot3D {
  const other = marks.find((mark) => !isLayer3D(mark));
  if (other)
    throw new Error(
      `${marks[0]!.spec.type}: a 3D chart holds only point3d, line3d, and surface marks; draw "${other.spec.type}" marks in a chart of their own`,
    );
  if (config.camera) checkCamera(config.camera);
  const configured = config.panels?.list.find(({ id }) => id === panel)?.camera;
  if (configured) checkCamera(configured);
  if (config.boxAspect) checkBoxAspect(config.boxAspect);
  const zoom = config.interaction?.zoom;
  if (!config.panels && zoom !== undefined && typeof zoom !== "boolean")
    throw new Error(
      `chart interaction.zoom: expected true or false in a 3D chart; received ${JSON.stringify(zoom)}`,
    );
  if (!config.panels && config.yRight)
    throw new Error("chart yRight: 3D charts have no right y axis; drop it");
  if (!config.panels && config.x?.breaks)
    throw new Error("chart x.breaks: 3D axes have no breaks; drop them");
  // A 3D box fits its data, and draws its grid by depth (as checkDepthOrder
  // says of marks): its axes are the chart's when it has no panels (z
  // always is), else its panel's.
  type Axis =
    | {
        grid?: boolean | { zIndex?: number };
        padding?: unknown;
        place?: unknown;
        room?: unknown;
        order?: unknown;
      }
    | undefined;
  const at = config.panels?.declared.findIndex(({ id }) => id === panel) ?? -1;
  const own = config.panels?.declared[at] as Record<string, Axis> | undefined;
  const chart = config as unknown as Record<string, Axis>;
  const scales = config.scales as Record<string, Axis> | undefined;
  const axes: [string, Axis][] = config.panels
    ? [
        ["z", chart.z],
        ...AXES.map((name): [string, Axis] => [`panels[${at}].${name}`, own?.[name]]),
      ]
    : [
        ["scales.x", scales?.x],
        ["scales.y", scales?.y],
        ...AXES.map((name): [string, Axis] => [name, chart[name]]),
      ];
  // Malformed first, for good, as the validator checks a spec before what it draws.
  for (const [path, axis] of axes) {
    const z = typeof axis?.grid === "object" ? axis.grid.zIndex : undefined;
    const padding = axis?.padding;
    const px = (padding as { px?: unknown } | null | undefined)?.px;
    const problem: [string, string, unknown] | undefined =
      z !== undefined && !Number.isFinite(z)
        ? [".grid.zIndex", "a finite number", z]
        : typeof padding === "number"
          ? padding >= 0 && padding < 0.5
            ? undefined
            : [".padding", "a share of the domain from 0 up to 0.5, not 0.5", padding]
          : padding && typeof padding === "object"
            ? typeof px === "number" && px >= 0 && Number.isFinite(px)
              ? undefined
              : [".padding.px", "a number of at least 0", px]
            : padding !== undefined && padding !== "auto"
              ? [".padding", '"auto", a share of the domain from 0 up to 0.5, or { px }', padding]
              : undefined;
    if (problem) {
      const [key, expected, value] = problem;
      throw new ChartError({
        code: "invalid-option",
        path: `${path}${key}`,
        message: `chart ${path}${key}: expected ${expected}; received ${typeof value === "number" ? value : JSON.stringify(value)}`,
      });
    }
  }
  for (const [path, axis] of axes) {
    if (typeof axis?.grid === "object" && axis.grid.zIndex !== undefined)
      throw new ChartError({
        code: "unsupported",
        path: `${path}.grid.zIndex`,
        message: `chart ${path}.grid.zIndex: a 3D box draws its grid lines by depth, not in an order of their own; drop zIndex`,
      });
    if (axis?.padding !== undefined && axis.padding !== "auto")
      throw new ChartError({
        code: "unsupported",
        path: `${path}.padding`,
        message: `chart ${path}.padding: a 3D box fits its data, padded as it is drawn; drop padding`,
      });
    for (const option of ["place", "room"] as const)
      if (axis?.[option] !== undefined)
        throw new ChartError({
          code: "unsupported",
          path: `${path}.${option}`,
          message: `chart ${path}.${option}: a 3D chart's axes are drawn along its box; drop ${option}`,
        });
    if (axis?.order !== undefined)
      throw new ChartError({
        code: "unsupported",
        path: `${path}.order`,
        message: `chart ${path}.order: a 3D axis orders its categories by a domain list; give domain, or drop order`,
      });
  }
  return new Plot3D(marks as Layer3D[], config, indices, panel);
}

/** Dragging turns a 3D chart unless `interaction.rotate` is false, which its controls follow. */
const ORBIT: LayoutControls = {
  kind: "orbit",
  hints: (say) => [say("viewKeys", "Shift with the arrow keys turns it, and plus and minus zoom.")],
};

/** A chart's 3D layers, drawn in one box as one layout mark. */
export class Plot3D implements LayoutMark {
  declare readonly [MARK]: true;
  readonly layout = true;
  readonly views = ItemViews;
  readonly spec: { type: "plot3d"; panel?: string };
  readonly indices: readonly number[];
  readonly table = undefined;
  readonly otherTables: readonly Table[];
  readonly measure: string;
  readonly layers: readonly Layer3D[];
  readonly #config: ChartConfig;
  /** This chart's faces, reused from scene to scene. */
  #faces = new FaceBuffer();
  /** The axes, and the table versions they were planned for. */
  #axes: { key: string; axes: readonly [PlannedAxis, PlannedAxis, PlannedAxis] } | undefined;

  constructor(
    layers: readonly Layer3D[],
    config: ChartConfig,
    indices?: readonly number[],
    panel?: string,
  ) {
    this.spec = { type: "plot3d", ...(panel !== undefined && { panel }) };
    this.indices = indices ?? layers.map((_, i) => i);
    this.layers = layers;
    this.#config = config;
    this.otherTables = layers.flatMap((layer) => [
      ...(layer.table ? [layer.table] : []),
      ...(layer.otherTables ?? []),
    ]);
    this.measure = layers[0]?.measure ?? "";
  }

  resume(last: Plot3D): void {
    // Layers keep where their rows lie by these faces and their identities.
    const { layers } = last;
    if (
      layers.length === this.layers.length &&
      layers.every((layer, i) => layer === this.layers[i] && last.#id(i) === this.#id(i))
    )
      this.#faces = last.#faces;
  }

  /** A layer's identity: its `id`, or its place among the layers. */
  #id(index: number): string | number {
    return this.layers[index]!.spec.id ?? this.indices[index]!;
  }

  /** The wheel magnifies the camera, which dragging turns. */
  readonly interactions = ["zoom"] as const;

  controls(): LayoutControls {
    return ORBIT;
  }

  camera(spec: CameraSpec | undefined, base?: Camera): Camera {
    if (spec) checkCamera(spec);
    return resolveCamera(spec, base);
  }

  legend(
    _id: string | number,
    color: (key: string) => string,
    theme: Theme,
    paint: PaintReader,
  ): LegendEntry[] {
    return this.layers.flatMap((layer, i) => layer.legend(this.#id(i), color, theme, paint));
  }

  /** Every layer's scales, each with a legend of its own; layers whose legends are alike share one. */
  legends(theme: Theme, locale: string | undefined, paint: PaintReader): LegendPart[] {
    const parts = this.layers.flatMap((layer) =>
      legendParts(...layer.scales(theme, locale, paint)),
    );
    return parts.filter((part, i) => parts.findIndex(({ key }) => key === part.key) === i);
  }

  /**
   * The chart's x, y, and z axes, planned over every layer's data once per
   * version of their tables, so layers can key what they keep by them.
   */
  axes(): readonly [PlannedAxis, PlannedAxis, PlannedAxis] {
    const key = this.otherTables.map((table) => table.version).join();
    if (this.#axes?.key === key) return this.#axes.axes;
    const config = this.#config;
    const axes = AXES.map((name, k) => planAxis3D(name, k, this.layers, config[name], config)) as [
      PlannedAxis,
      PlannedAxis,
      PlannedAxis,
    ];
    this.#axes = { key, axes };
    return axes;
  }

  /** A subplot's latest view, which a frame that leaves the panel as it was draws again. */
  #drawn: { key: string; measure: LayoutFrame["measure"]; result: LayoutResult } | undefined;

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.layers[0]!.spec.type);
    const { theme, measure, bounds } = frame;
    const key = frame.inPanel
      ? JSON.stringify([
          this.otherTables.map((table) => table.version),
          frame.camera,
          bounds,
          theme,
          frame.locale,
          [...frame.hidden],
          // A scene without a GPU painter (an export, an SVG chart) holds the faces.
          !!frame.clouds,
        ])
      : "";
    if (frame.inPanel && this.#drawn?.key === key && this.#drawn.measure === measure)
      return this.#drawn.result;
    const axes = this.axes();
    const view = new View(
      frame.camera ?? DEFAULT_CAMERA,
      boxRoom(bounds, theme),
      this.#config.boxAspect,
    );
    const base = { ...frame, view, axes, faces: this.#faces };
    // Layers hidden whole draw nothing, in a box planned over every layer.
    const shown = this.layers.flatMap((layer, i) =>
      hiddenWhole(layer, this.#id(i), frame) ? [] : [i],
    );
    const box = boxGeometry(view, axes, theme, measure, bounds);
    const batches = frame.clouds ? this.#batches(base, shown) : undefined;
    // A GPU painter draws large charts; their faces are made only for a
    // canvas the painter cannot draw on. The keyboard and summaries read the
    // layers' data, and the pointer finds what the painter drew from it too.
    let placed: { lost: boolean; placed: Placed } | undefined;
    const place = (lost = false) => {
      if (placed?.lost !== lost) placed = { lost, placed: this.#place(base, lost, shown) };
      return placed.placed;
    };
    let reading: Reading | undefined;
    const read = () => {
      reading ??= this.#read(base, shown);
      return reading;
    };
    let onCpu = batches === undefined;
    const faces = (lost = false) => {
      onCpu = true;
      // Faces made while the GPU's context is lost may leave surfaces out:
      // the next frame starts over.
      if (lost) this.#drawn = undefined;
      const { drawn } = place(lost);
      // The CPU's painting of a panel is kept, for frames that leave it as it was.
      if (frame.inPanel) drawn.rasterOwner = this.#faces;
      return drawn;
    };
    const drawn: FaceGeometry = batches ? { ...EMPTY, batches: { ...batches, faces } } : faces();
    const geometry: Geometry[] = [...box.lines, drawn, ...box.labels];
    const result: LayoutResult = {
      geometry,
      // The pointer reads what drew the scene: the faces as they were placed, or the GPU's data.
      itemAt: (px, py) =>
        onCpu ? place(placed?.lost ?? false).itemAt(px, py) : this.#pick(base, px, py, shown),
      get count() {
        return read().count;
      },
      item: (i) => read().item(i),
      indexOf: (key) => read().indexOf(key),
      // Faces hide each other: an item is listed where its place is in view
      // and picking names it in the middle of its box.
      itemBounds: (i, shown) => {
        const { key, px, py, layer } = read().item(i);
        const { radius = 0 } = this.layers[layer!]!;
        const around = (r: number) => shown!({ x: px - r, y: py - r, width: 2 * r, height: 2 * r });
        const box = around(0) && around(radius);
        if (box && result.itemAt(box.x + box.width / 2, box.y + box.height / 2)?.key === key)
          return { box };
      },
      // Layers with a `description` say that in its place. The axes are said
      // beside either, but not alone where every layer is left out.
      summary: () => {
        const own = shown.map((i) => this.layers[i]!.spec.description);
        if (own.every((words) => words === false)) return "";
        const parts = read()
          .layers.filter((_, k) => own[k] === undefined)
          .map((layer) => layer.summary());
        const ranges = axes.flatMap((axis) => {
          // The first and last labels written: a log axis leaves some blank.
          // Times are written whole, as values are, so both ends say their
          // year and day.
          const labelled = axis.ticks.filter((_, k) => axis.labels[k]);
          const labels =
            axis.type === "time"
              ? labelled.map((t) => axis.format(t))
              : axis.labels.filter((label) => label);
          return labels.length
            ? [`${axis.title || axis.name} from ${labels[0]} to ${labels.at(-1)}`]
            : [];
        });
        const { azimuth, elevation } = view.camera;
        parts.push(
          `Axes: ${ranges.join("; ")}. Seen from azimuth ${Math.round(azimuth)}°, elevation ${Math.round(elevation)}°.`,
        );
        return parts.join(" ");
      },
    };
    if (frame.inPanel) this.#drawn = { key, measure, result };
    return result;
  }

  /** The items of the layers `shown` (by index), one layer after another, in reading order. */
  #read(base: Omit<Frame3D, "id">, shown: readonly number[]): Reading {
    const layers = shown.map((i) => this.layers[i]!.items({ ...base, id: this.#id(i) }));
    const starts = [0];
    for (const layer of layers) starts.push(starts[starts.length - 1]! + layer.count);
    const layerOf = (index: number) => {
      let l = 0;
      while (index >= starts[l + 1]!) l++;
      return l;
    };
    return {
      layers,
      count: starts[layers.length]!,
      item(i) {
        const l = layerOf(i);
        return { ...layers[l]!.item(i - starts[l]!), layer: shown[l]! };
      },
      indexOf(key) {
        for (let l = 0; l < layers.length; l++) {
          const at = layers[l]!.indexOf(key);
          if (at >= 0) return starts[l]! + at;
        }
        return -1;
      },
    };
  }

  /**
   * The chart for a GPU painter: when every layer gives a batch (it is
   * opaque, and of what the painter draws) and drawing them all on the CPU
   * would cost at least GPU_FACES_3D faces.
   */
  #batches(
    frame: Omit<Frame3D, "id">,
    shown: readonly number[],
  ): Omit<Batches3D, "faces"> | undefined {
    const batches: Batch3D[] = [];
    let cost = 0;
    for (const i of shown) {
      const batch = this.layers[i]!.batch?.({ ...frame, id: this.#id(i) });
      if (!batch) return undefined;
      batches.push(batch);
      cost +=
        batch.kind === "points"
          ? batch.x.length
          : batch.kind === "lines"
            ? batch.segments
            : CELL_COST * batch.cells;
    }
    if (cost < GPU_FACES_3D) return undefined;
    const mappings = frame.axes.map((axis) => axis.mapping);
    const axes = mappings.every((m) => m !== undefined)
      ? (mappings as [Mapping, Mapping, Mapping])
      : undefined;
    // Points are placed by the axes' mappings.
    if (!axes && batches.some((batch) => batch.kind === "points")) return undefined;
    const { view } = frame;
    return {
      batches,
      axes,
      view: view.matrix,
      cx: view.cx,
      cy: view.cy,
      scale: view.scale,
      distance: view.distance,
      light: view.light,
    };
  }

  /** What a GPU painter shows at (px, py): of the layers' items there, the nearest the eye. */
  #pick(
    base: Omit<Frame3D, "id">,
    px: number,
    py: number,
    shown: readonly number[],
  ): LayoutItem | undefined {
    let best: Hit3D | undefined;
    let layer = -1;
    for (const i of shown) {
      const hit = this.layers[i]!.pick?.({ ...base, id: this.#id(i) }, px, py);
      // At one depth the later layer shows, as the painter draws it.
      if (hit && (!best || ahead(hit, best, base.view.distance))) {
        best = hit;
        layer = i;
      }
    }
    return best && { ...best.item, layer };
  }

  /** The faces of the layers `shown` (by index), drawn in one order, and what the pointer is on. */
  #place(base: Omit<Frame3D, "id">, lost: boolean, shown: readonly number[]): Placed {
    const { faces, bounds } = base;
    faces.reset();
    const surfaces = shown.filter((i) => this.layers[i]!.ranker);
    // With one surface, its cells' order places everything.
    const surface = surfaces.length === 1 ? surfaces[0]! : -1;
    const rank =
      surface < 0 ? undefined : this.layers[surface]!.ranker!({ ...base, id: this.#id(surface) });
    const ranges: number[] = [0];
    const results = shown.map((i) => {
      const result = this.layers[i]!.place({ ...base, id: this.#id(i), rank, lost });
      ranges.push(faces.count);
      return result;
    });
    const drawn = faces.geometry("faces", rank !== undefined, bounds, base.view.distance);
    const layerOf = (face: number) => {
      let l = 0;
      while (face >= ranges[l + 1]!) l++;
      return l;
    };
    let index: FaceIndex | undefined;
    const written = faces.drawn;
    const local = faces.local;
    return {
      drawn,
      itemAt(px, py) {
        index ??= new FaceIndex(drawn, bounds);
        const at = index.find(px, py);
        if (at < 0) return undefined;
        const face = written[at]!;
        const l = layerOf(face);
        const item = results[l]!.itemOfFace(local[face]!, px, py);
        return item && { ...item, layer: shown[l]! };
      },
    };
  }
}

/**
 * What layers keep per chart (by its faces: each chart has its own) and per
 * layer identity there, so charts sharing a mark, and a mark twice in one
 * chart, keep theirs apart.
 */
export class PerChart<T> {
  readonly #store = new WeakMap<FaceBuffer, Map<string | number, T>>();

  get(frame: { faces: FaceBuffer; id: string | number }): T | undefined {
    return this.#store.get(frame.faces)?.get(frame.id);
  }

  set(frame: { faces: FaceBuffer; id: string | number }, value: T): T {
    let byLayer = this.#store.get(frame.faces);
    if (!byLayer) {
      byLayer = new Map();
      this.#store.set(frame.faces, byLayer);
    }
    byLayer.set(frame.id, value);
    return value;
  }
}

/**
 * What a 3D chart would cost to draw on the CPU, in faces, from which a GPU
 * painter draws it, where one is loaded: 20,000 points, say, or 10,000 of a
 * surface's cells, which cost more each.
 */
export const GPU_FACES_3D = 20_000;
const CELL_COST = 2;

/** A geometry of no faces, which a cloud fills. */
const EMPTY: FaceGeometry = {
  kind: "faces",
  draw: facesDrawing,
  key: "faces",
  vertices: new Float32Array(0),
  corners: new Uint32Array(0),
  starts: new Uint32Array(1),
  count: 0,
  style: new Uint16Array(0),
  styles: [],
};

/** What the faces of one scene drew, read back. */
interface Placed {
  drawn: FaceGeometry;
  itemAt(px: number, py: number): LayoutItem | undefined;
}

/** The items of every layer of one scene. */
interface Reading {
  layers: Items3D[];
  count: number;
  item(index: number): LayoutItem;
  indexOf(key: string): number;
}

/** Where a 3D chart's box is fitted in its room: inside room for the labels around it. */
export function boxRoom(bounds: Rect, theme: Theme): Rect {
  const margin = boxMargin(theme);
  return {
    x: bounds.x + margin,
    y: bounds.y + margin / 2,
    width: Math.max(0, bounds.width - 2 * margin),
    height: Math.max(0, bounds.height - 1.5 * margin),
  };
}

/**
 * Where a depth (larger nearer) lands in a GPU painter's 24-bit depth
 * buffer, as render/webgl3d.ts's projection puts it there (lower nearer),
 * for the eye `distance` away (Infinity orthographically).
 */
function depthStep(depth: number, distance: number): number {
  const z =
    distance === Number.POSITIVE_INFINITY
      ? -0.5 * depth
      : 1.5 - (1.5 * distance) / (distance - depth);
  return Math.round((z * 0.5 + 0.5) * 0xffffff);
}

/** Whether a later layer's hit shows over an earlier one's, drawn back as far as each says. */
function ahead(hit: Hit3D, than: Hit3D, distance: number): boolean {
  return (
    depthStep(hit.depth, distance) + (hit.behind ?? 0) <=
    depthStep(than.depth, distance) + (than.behind ?? 0)
  );
}

/**
 * Whether something at `depth` shows over what is at `than`, as a GPU
 * painter draws them: when its depth buffer holds it nearer, or as near and
 * drawn `later` (the depth test lets the later of two at one depth show).
 */
export function inFront(depth: number, later: boolean, than: number, distance: number): boolean {
  const [a, b] = [depthStep(depth, distance), depthStep(than, distance)];
  return a < b || (later && a === b);
}

/** What the chart's axes place values by: equal for axes that place every value alike. */
export function axesKey(axes: Frame3D["axes"]): string {
  return `${axes[0].key}|${axes[1].key}|${axes[2].key}`;
}

/** Whether a point at normalized (u, v, w) lies inside the box (NaN does not). */
export function inBox(u: number, v: number, w: number): boolean {
  return Math.abs(u) <= 1 + 1e-9 && Math.abs(v) <= 1 + 1e-9 && Math.abs(w) <= 1 + 1e-9;
}

/** The row identity in an item key of layer `id`, or undefined. */
export function identityIn(key: string, id: string | number): number | undefined {
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parts) || parts.length !== 2 || parts[0] !== id) return undefined;
  return typeof parts[1] === "number" ? parts[1] : undefined;
}

/** Plans axis `name` (index `k`) of a 3D chart over its layers' data. */
function planAxis3D(
  name: AxisName,
  k: number,
  layers: readonly Layer3D[],
  spec: AxisOptions | undefined,
  config: ChartConfig,
): PlannedAxis {
  const log = spec?.type === "log";
  const data = layers.map((layer) => layer.axisData(k, log));
  const kinds = new Set(data.map((d) => d.kind));
  if (kinds.size > 1)
    throw new Error(
      `chart ${name}: a 3D axis takes one kind of field; its marks give ${[...kinds].join(" and ")} fields`,
    );
  const kind = data[0]?.kind ?? "number";
  const fields = [...new Set(data.map((d) => d.field))];
  // Titles of parts are text by now: the guide compiler writes them.
  const title = (spec?.title as string | undefined) ?? fields.join(", ");
  const shown = spec?.show ?? true;
  // A 3D box's grid is drawn by depth with its walls ({ zIndex } is refused).
  const grid = spec?.grid !== false;
  if (kind === "category") {
    if (spec?.type !== undefined)
      throw new Error(`chart ${name}.type: the axis shows categories; drop "${spec.type}"`);
    if (spec?.domain?.length && !listedCategories(spec.domain))
      throw unsuitedDomain(`chart ${name}`, false);
    // The categories listed first, in order, then the others as they come.
    // 3D axes have no band for missing categories.
    const index = new Map<string, number>();
    for (const c of listedCategories(spec?.domain) ?? [])
      if (c !== null && !index.has(c)) index.set(c, index.size);
    for (const d of data)
      for (const c of d.categories ?? []) if (!index.has(c)) index.set(c, index.size);
    const labels = [...index.keys()];
    const last = Math.max(1, labels.length - 1);
    return {
      name,
      type: "band",
      place: (i) => (labels.length === 1 ? 0 : -1 + (2 * i) / last),
      ticks: labels.map((_, i) => i),
      labels,
      title,
      grid,
      shown,
      format: (i) => labels[Math.round(i)] ?? "",
      categories: index,
      key: JSON.stringify(labels),
    };
  }
  const type: AxisType = spec?.type ?? (kind === "time" ? "time" : "linear");
  if (type === "time" && kind === "number" && spec?.type === undefined)
    throw new Error(`chart ${name}.type: a time axis needs time fields`);
  const zone = config.timeZone ?? "local";
  const ends = domainEnds(spec?.domain, type === "time" ? zone : undefined);
  if (spec?.domain && !ends) throw unsuitedDomain(`chart ${name}`, true);
  const context: AxisContext = {
    type,
    spec,
    zone,
    weekStart: config.weekStart,
    locale: config.locale,
  };
  let extent: [number, number] | undefined;
  for (const d of data) {
    if (!d.extent) continue;
    extent = extent
      ? [Math.min(extent[0], d.extent[0]), Math.max(extent[1], d.extent[1])]
      : [d.extent[0], d.extent[1]];
  }
  if (extent && spec?.zero && type !== "log")
    extent = [Math.min(0, extent[0]), Math.max(0, extent[1])];
  const { ticks, format, tooltipFormat } = spec ?? {};
  // A 3D chart's axes take a number of ticks and Intl formats only.
  if (
    (ticks !== undefined && typeof ticks !== "number") ||
    [format, tooltipFormat].some(
      (given) =>
        typeof given === "function" || isPattern(given) || lazyFormat(given as object | undefined),
    )
  )
    throw new Error(
      `chart ${name}: a 3D chart's axes take a number of ticks and Intl formats; give ticks a number, and format and tooltipFormat Intl options`,
    );
  const count = ticks ?? 5;
  const domain = ends
    ? usableDomain(ends, type)
    : niceAxisDomain(
        name === "z" ? valueDomain(extent, type) : usableDomain(extent, type),
        context,
        count,
        spec?.nice ?? true,
      );
  const plan = planAxis(context, domain, [-1, 1], count);
  const scale = plan.scale;
  const mapping = scale.mapping();
  const fallback: Formatter =
    type === "time"
      ? timeValueFormatter(timeUnit(domain), context.zone, config.locale)
      : (value) => formatNumber(value, config.locale);
  const values = valueFormatter(context, fallback);
  return {
    name,
    type,
    place: (value) => scale.map(value),
    mapping,
    key: `${mapping.origin},${mapping.offset},${mapping.factor},${mapping.log}`,
    ticks: plan.ticks,
    labels: plan.labels,
    title,
    grid,
    shown,
    format:
      spec?.tooltipFormat === undefined
        ? values
        : Object.assign((value: number) => values(value), { own: true as const }),
  };
}

/**
 * How a 3D mark's items and summary write its values of `fields`, one per
 * axis of `frame`, as 2D series' values are: through each field's display
 * over its axis' writer (`ShownField.over`: missing text and mappings, then
 * the axis' `tooltipFormat`, then the field's format, then the axis'
 * default). Categories, given as names or their indices along the axis,
 * are written through their field's mappings.
 */
export function valueWriters(
  frame: Frame3D,
  table: Table,
  fields: readonly [string, string, string],
): [ValueWriter, ValueWriter, ValueWriter] {
  const displays = frame.features?.fields;
  const [x, y, z] = frame.axes.map((axis, k): ValueWriter => {
    const shown = displays?.of(table, fields[k]!);
    if (axis.categories) {
      const text = shown?.text;
      return (value) => {
        const name = typeof value === "string" ? value : axis.format(value);
        return text ? text(name) : name;
      };
    }
    const write = shown?.over(axis.format) ?? axis.format;
    return (value) => (typeof value === "string" ? value : write(value));
  });
  return [x!, y!, z!];
}

/** Writes a value a 3D mark reads: a number or time, or a category's name. */
export type ValueWriter = (value: number | string) => string;

/** Precision for times in tooltips: finer the shorter the axis' span. */
function timeUnit(domain: readonly [number, number]) {
  const span = Math.abs(domain[1] - domain[0]) / 500;
  if (span < TIME_UNIT_MS.second) return "millisecond" as const;
  if (span < TIME_UNIT_MS.minute) return "second" as const;
  if (span < TIME_UNIT_MS.day) return "minute" as const;
  return "day" as const;
}
