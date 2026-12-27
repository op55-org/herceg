// Maps: the layers of a map (`geoshape` regions, `geopoint` points) share a
// chart and its projection. The chart model draws a chart's layout marks
// as one, which for maps is a `GeoMap` that settles the projection, fits
// what every layer draws into the room, and lets each layer draw with the
// same transform. Items are read layer by layer; the pointer finds the
// topmost item, trying layers from the last drawn. A chart's viewport, in
// the plane's units, zooms and pans the map: wheel, drags, and keys move it
// through map-controls.ts. In facet panels, every layer splits its rows by
// the facet field (unless it repeats), and every panel's map is fitted to
// the rows of all of them, so the same view shows the same place in each;
// in subplots, the layers naming a panel are its map.

import type { Table } from "../data/table.ts";
import type { ChartFields } from "../fields/chart.ts";
import {
  basemapProblem,
  IN_BASEMAP,
  MERCATOR_ONLY,
  NOT_PROJECTION,
  type TileSource,
  tileSource,
} from "../geo/basemap.ts";
import {
  degreeBox,
  emptyExtent,
  fitTransform,
  type GeoExtent,
  type ProjectionPlan,
  planProjection,
  projectionSpec,
  type Transform,
  worldBox,
} from "../geo/project.ts";
import { zoomedTransform } from "../geo/shapes.ts";
import type { MapBase } from "../geo/tiles.ts";
import { LazyUnderlay } from "../geo/underlay.ts";
import type { CompiledFeatures } from "../model/features.ts";
import { ItemViews } from "../model/item-views.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import type { Say } from "../model/messages.ts";
import type { InteractionConfig } from "../model/model.ts";
import { colorChannels, isLightColor, luminance } from "../scale/color.ts";
import { LinearScale } from "../scale/scale.ts";
import { plotCuts, type Rect } from "../scene/scene.ts";
import type { MountedUnderlay, TileKit, UnderlayHost } from "../scene/underlay.ts";
import { ChartError } from "../spec/errors.ts";
import type { ChartSpec, ProjectionSpec } from "../spec/spec.ts";
import { type PaintReader, surface, type Theme } from "../theme.ts";
import {
  drawnHidden,
  hiddenWhole,
  type LayoutControls,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  type Viewport,
} from "./layout-mark.ts";
import { legendParts } from "./legend-parts.ts";
import type { ColorRamp, GlyphKey, MARK } from "./mark.ts";
import { refuseValues } from "./still.ts";

/** Plane units a map of a single point spans: about two degrees. */
const POINT_SPAN = (2 * Math.PI) / 180;

/** What a layer draws with: the chart's frame, its own id, and the map's projection and fit. */
export interface MapFrame extends LayoutFrame {
  plan: ProjectionPlan;
  /** Plane to pixels, as the map is shown. */
  transform: Transform;
  /**
   * For a map zoomed or panned, what its shapes are projected with (see
   * `zoomedTransform`), to be drawn moved and scaled to `transform`.
   */
  projected?: Transform | undefined;
}

const panKeys = (say: Say) => say("panKeys", "Shift with the arrow keys pans it.");
const zoomKeys = (say: Say) => say("zoomKeys", "Plus and minus zoom.");
const mapKeys = (say: Say) => say("mapKeys", "0 shows the whole map.");

/** Wheel, drags, keys, and buttons pan and zoom maps; lassos select their rows. */
const PAN_ZOOM: LayoutControls = {
  kind: "map",
  hints: (say) => [panKeys(say), zoomKeys(say), mapKeys(say)],
};
const PAN: LayoutControls = {
  kind: "map",
  hints: (say) => [panKeys(say), mapKeys(say)],
};
const LASSO: LayoutControls = { kind: "map" };

/** One layer of a map. */
export interface GeoLayer extends LayoutMark {
  readonly geo: true;
  /** Marks where the layer's data (its `rows`, or all) lies, for projections that place themselves by it. */
  extent(into: GeoExtent, rows?: Uint32Array): void;
  /** The plane box of what the layer draws (of its `rows`, or all), for fitting; undefined when it draws nothing. */
  box(plan: ProjectionPlan, rows?: Uint32Array): Float64Array | undefined;
  /** Pixels the layer draws past its positions (points' radii), kept inside the room. */
  readonly reach: number;
  /** Draws the layer; `frame.id` is the layer's identity among the map's layers. */
  place(frame: MapFrame): LayoutResult;
  /** The layer's continuous color scales and size keys for the legend, written as `fields` do. */
  scales(
    theme: Theme,
    locale: string | undefined,
    paint: PaintReader,
    fields?: ChartFields,
  ): [ColorRamp[], GlyphKey[]];
}

export function isGeoLayer(mark: LayoutMark): mark is GeoLayer {
  return (mark as Partial<GeoLayer>).geo === true;
}

/** The chart's options a map is drawn with. */
export type MapOptions = Pick<ChartSpec, "projection" | "basemap">;

/**
 * The map a chart's layout marks draw with the chart's projection and
 * street map, when they are all layers of maps: the chart's marks at
 * `indices` (all of them by default), in the subplot `panel` names, if
 * any; throws for any other mark among them, for repeated ids, and for a
 * street map that is not one or whose tiles the projection cannot draw.
 */
export function joinLayers(
  marks: readonly LayoutMark[],
  { projection, basemap }: MapOptions = {},
  indices: readonly number[] = marks.map((_, i) => i),
  panel?: string,
): GeoMap {
  const other = marks.find((mark) => !isGeoLayer(mark));
  if (other)
    throw new Error(
      `${marks[0]!.spec.type}: a map holds only geoshape and geopoint marks; draw "${other.spec.type}" marks in a chart of their own`,
    );
  // Tiles misplaced under the projection are refused at once, as the full
  // check of options would once it loads.
  const misplaced =
    typeof projection === "object" && NOT_PROJECTION.find((key) => Object.hasOwn(projection, key));
  if (misplaced)
    throw new ChartError({
      code: "invalid-option",
      path: `projection.${misplaced}`,
      message: `chart projection.${misplaced}: ${IN_BASEMAP}`,
    });
  let source: TileSource | undefined;
  if (basemap !== undefined) {
    const problem = basemapProblem(basemap);
    if (problem)
      throw new ChartError({
        code: "invalid-option",
        path: problem.path,
        message: `chart ${problem.path}: ${problem.problem}`,
      });
    // Tiles are Web Mercator's: a map under them is drawn in it.
    const type = typeof projection === "string" ? projection : projection?.type;
    if (type !== undefined && type !== "mercator")
      throw new ChartError({
        code: "unsupported",
        path: "projection",
        message: `chart projection: ${MERCATOR_ONLY}`,
      });
    source = tileSource(basemap);
  }
  return new GeoMap(
    marks as GeoLayer[],
    projectionSpec(projection ?? (source ? "mercator" : undefined)),
    indices,
    panel,
    source,
  );
}

/** The layers of one map, drawn as one layout mark. */
export class GeoMap implements LayoutMark {
  declare readonly [MARK]: true;
  readonly layout = true;
  readonly views = ItemViews;
  readonly spec: { readonly type: "map"; readonly panel?: string };
  readonly table = undefined;
  readonly otherTables: readonly Table[];
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly layers: readonly GeoLayer[];
  /** Each layer's index among the chart's marks. */
  readonly indices: readonly number[];
  readonly projection: ProjectionSpec;
  /** The street map under it, which only a mounted chart draws. */
  readonly basemap: TileSource | undefined;

  constructor(
    layers: readonly GeoLayer[],
    projection: ProjectionSpec,
    indices: readonly number[],
    panel?: string,
    basemap?: TileSource,
  ) {
    this.layers = layers;
    this.projection = projection;
    this.basemap = basemap;
    this.indices = indices;
    this.spec = panel === undefined ? { type: "map" } : { type: "map", panel };
    this.otherTables = layers.flatMap((layer) => [
      ...(layer.table ? [layer.table] : []),
      ...(layer.otherTables ?? []),
    ]);
    this.measure = layers[0]?.measure ?? "";
    this.measureField = layers[0]?.measureField;
  }

  /** A layer's identity: its `id`, or its index among the chart's marks. */
  #id(index: number): string | number {
    return this.layers[index]!.spec.id ?? this.indices[index]!;
  }

  /** Charts pan and zoom maps with `interaction.zoom` (true or "xy"), and lasso them with a "lasso" brush. */
  readonly interactions = ["plane", "lasso"] as const;
  readonly selects = true;

  controls(interaction: InteractionConfig | undefined): LayoutControls | undefined {
    const { zoom, pan, brush, bindings } = interaction ?? {};
    return zoom ? PAN_ZOOM : pan ? PAN : brush || bindings?.length ? LASSO : undefined;
  }

  legend(
    _id: string | number,
    color: (key: string) => string,
    theme: Theme,
    paint: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    return this.layers.flatMap((layer, i) =>
      layer.legend(this.#id(i), color, theme, paint, features),
    );
  }

  /**
   * Every layer's scales, each with a legend of its own: fields of the same
   * name in different layers may measure different things. Layers whose
   * legends are alike (one field, values, and looks) share one.
   */
  legends(
    theme: Theme,
    locale: string | undefined,
    paint: PaintReader,
    fields?: ChartFields,
  ): LegendPart[] {
    const parts = this.layers.flatMap((layer) =>
      legendParts(...layer.scales(theme, locale, paint, fields)),
    );
    return parts.filter((part, i) => parts.findIndex(({ key }) => key === part.key) === i);
  }

  /**
   * The projection with its parameters settled; conic ones read where the
   * data lies (each layer's `fit` rows, or all).
   */
  plan(fit?: LayoutFrame["fitRows"]): ProjectionPlan {
    const spec = this.projection;
    const extent = emptyExtent();
    if (spec.type === "conic-equal-area" && typeof spec.fit !== "object")
      for (const [i, layer] of this.layers.entries()) layer.extent(extent, fit?.[i]);
    return planProjection(spec, extent);
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.layers[0]!.spec.type);
    const { fitRows, layerRows } = frame;
    const plan = this.plan(fitRows);
    const { fit } = this.projection;
    let box: ArrayLike<number> | undefined;
    if (typeof fit === "object") {
      box = degreeBox(plan, fit);
      // A box beyond the projection's latitudes (Mercator's) shows the world.
      if (!(box[0]! <= box[2]!)) box = undefined;
    } else if (fit !== "world") {
      const union = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [i, layer] of this.layers.entries()) {
        const b = layer.box(plan, fitRows?.[i]);
        if (!b) continue;
        union[0] = Math.min(union[0]!, b[0]!);
        union[1] = Math.min(union[1]!, b[1]!);
        union[2] = Math.max(union[2]!, b[2]!);
        union[3] = Math.max(union[3]!, b[3]!);
      }
      // A map of nothing shows the world.
      if (union[0]! <= union[2]!) box = union;
    }
    let reach = 0;
    for (const layer of this.layers) reach = Math.max(reach, layer.reach);
    const source = this.basemap;
    const credit = source && creditRoom(frame, source.attribution.text, reach);
    const bounds = credit?.plot ?? frame.bounds;
    let fitted = fitTransform(box ?? worldBox(plan), bounds, reach + 1, POINT_SPAN);
    // One Web Mercator world, with the same inset as the fitted marks.
    let world = source
      ? Math.max(1, Math.min(bounds.width, bounds.height) - 2 * (reach + 1)) / (2 * Math.PI)
      : 0;
    let capped = false;
    if (box && source?.fitMaxZoom !== undefined) {
      // One world spans 2π plane units. Keep the ordinary fit's center,
      // even by the world's edge or when the entire world fits at level 0.
      const k = (source.tileSize * 2 ** source.fitMaxZoom) / (2 * Math.PI);
      if (k < fitted.k) {
        const opening = viewed(fitted, bounds, undefined, world);
        const cx = bounds.x + bounds.width / 2;
        const cy = bounds.y + bounds.height / 2;
        const x0 = cx + (opening.x0 - cx) * (k / opening.k);
        const y0 = cy + (opening.y0 - cy) * (k / opening.k);
        fitted = { k, x0, y0, key: `${k} ${x0} ${y0}` };
        world = Math.min(world, k);
        capped = true;
      }
    }
    const view = (viewport: Viewport | undefined) =>
      viewed(fitted, bounds, viewport, world, capped);
    const transform = view(frame.viewport);
    // The fitted map projects exactly; a zoomed one at a level near its scale,
    // as do maps in panels, which so share what they project.
    const projected =
      transform === fitted && !frame.inPanel ? undefined : zoomedTransform(transform, bounds);
    // The street map under it, placed by the transform the layers draw with.
    const basemap: MapBase | undefined = source && {
      source,
      credit,
      underlay: mountTiles,
      k: transform.k,
      x0: transform.x0,
      y0: transform.y0,
      center: plan.clipper.center,
    };
    // A layer hidden whole draws nothing; the map stays fitted to every layer.
    const hidden = this.layers.map((layer, i) => hiddenWhole(layer, this.#id(i), frame));
    const results = this.layers.map((layer, i) =>
      hidden[i]
        ? drawnHidden(frame.say)
        : layer.place({
            ...frame,
            bounds,
            id: this.#id(i),
            rows: layerRows?.[i],
            plan,
            transform,
            projected,
          }),
    );
    /** The plane's ranges across the room, drawn with `t`. */
    const across = (t: Transform) =>
      ({
        x: [(bounds.x - t.x0) / t.k, (bounds.x + bounds.width - t.x0) / t.k],
        y: [(t.y0 - bounds.y - bounds.height) / t.k, (t.y0 - bounds.y) / t.k],
      }) as const;
    const shown = across(transform);
    const plane = {
      x: new LinearScale(shown.x, [bounds.x, bounds.x + bounds.width]),
      y: new LinearScale(shown.y, [bounds.y + bounds.height, bounds.y]),
      zoom: transform.k / fitted.k,
      minZoom: world ? world / fitted.k : 1,
      // What the controls change: the view earlier commands asked for, though not drawn yet.
      view(viewport: Viewport | undefined) {
        const t = view(viewport);
        return { ...across(t), zoom: t.k / fitted.k, limited: t.limited };
      },
    };
    const itemAt: LayoutResult["itemAt"] = (px, py, accept) => {
      for (let l = results.length - 1; l >= 0; l--) {
        if (accept && !accept(l)) continue;
        const item = results[l]!.itemAt(px, py);
        if (item) return results.length === 1 ? item : { ...item, layer: l };
      }
      return undefined;
    };
    // Layers with a `description` say that in its place.
    const summary = () =>
      results
        .filter((_, l) => !hidden[l] && this.layers[l]!.spec.description === undefined)
        .map((result) => result.summary())
        .join(" ");
    if (results.length === 1) return { ...results[0]!, plane, itemAt, basemap, summary };
    // Item positions: each layer's start, then the end of the last.
    const starts = [0];
    for (const result of results) starts.push(starts[starts.length - 1]! + result.count);
    const layerOf = (index: number) => {
      let l = 0;
      while (index >= starts[l + 1]!) l++;
      return l;
    };
    return {
      geometry: results.flatMap((result) => result.geometry),
      itemAt,
      count: starts[results.length]!,
      item(index): LayoutItem {
        const l = layerOf(index);
        return { ...results[l]!.item(index - starts[l]!), layer: l };
      },
      indexOf(key) {
        for (let l = 0; l < results.length; l++) {
          const at = results[l]!.indexOf(key);
          if (at >= 0) return starts[l]! + at;
        }
        return -1;
      },
      itemBounds(index) {
        const l = layerOf(index);
        return results[l]!.itemBounds?.(index - starts[l]!);
      },
      *paints() {
        for (const [l, result] of results.entries())
          for (const paint of result.paints?.() ?? [])
            yield { ...paint, index: starts[l]! + paint.index };
      },
      omissions: (layer = 0) => results[layer]?.omissions?.(),
      summary,
      rowsOf(key, table) {
        for (const result of results) {
          if (result.indexOf(key) >= 0) return result.rowsOf?.(key, table);
        }
        return undefined;
      },
      lassoed(polygon, table, shows) {
        // Layers of one table select together.
        let rows: number[] | undefined;
        for (const result of results) {
          const found = result.lassoed?.(polygon, table, shows);
          if (found) rows = rows ? rows.concat(found) : found;
        }
        return rows;
      },
      plane,
      basemap,
    };
  }
}

/**
 * Fit the credit before the map, with the same text metrics in exports.
 * Like the HTML strip, break at spaces and within a word only when the
 * word itself is wider than a line. A licence cannot be ellipsized.
 */
function creditRoom(
  { bounds, measure, theme, say }: LayoutFrame,
  text: string,
  reach: number,
): MapBase["credit"] {
  const size = Math.max(10, Math.round(theme.fontSize * 0.85));
  const font = `${size}px ${theme.font}`;
  const width = bounds.width - 8; // 4 px of padding on either side.
  const fits = (line: string) => measure(line, font) <= width;
  const heightOf = (message: string) => {
    let lines = 1;
    let line = "";
    // HTML collapses ordinary spaces and line breaks, but preserves
    // the width of spaces such as an em space in a provider's name.
    // Nonbreaking spaces stay in the word even when it must split.
    const words = message
      .replace(/[ \t\r\n]+/g, " ")
      .replace(/^ | $/g, "")
      .split(/([^\S\u00a0\u2007\u202f\ufeff]+)/);
    for (let i = 0; i < words.length; i += 2) {
      const word = words[i]!;
      const longer = i ? line + words[i - 1]! + word : word;
      if (fits(longer)) {
        line = longer;
        continue;
      }
      if (line) lines++;
      if (fits(word)) {
        line = word;
        continue;
      }
      line = "";
      for (const c of word) {
        if (!fits(line + c)) {
          if (!fits(c)) return Infinity;
          lines++;
          line = "";
        }
        line += c;
      }
    }
    return Math.ceil(lines * size * 1.3) + 2;
  };
  // Even at the minimum fitted span (one pixel), keep the largest
  // point whole, including its stroke.
  const least = 2 * reach + 1;
  let height = heightOf(text);
  const available = bounds.height - least;
  if (bounds.width < least || height > available) return;
  // Leave room for a failure without moving the marks when it happens.
  // On a tiny card only the credit may fit. It takes priority.
  const notice = say("basemapFailed", "Base map did not load.");
  const tall = heightOf(notice);
  if (tall <= available) height = Math.max(height, tall);
  const plot = { ...bounds, height: bounds.height - height };
  return { plot, strip: { ...bounds, y: plot.y + plot.height, height }, size, notice };
}

/** The geo-owned loading state of one mounted chart. */
const mountTiles = (host: UnderlayHost): MountedUnderlay => new LazyUnderlay(host, loadTiles);

const TILE_KIT: TileKit = {
  ChartError,
  plotCuts,
  surface,
  colorChannels,
  isLightColor,
  luminance,
};

/**
 * The tile layer, which only a mounted chart loads, the first time it
 * draws a map with a street map: static output and charts without one
 * never fetch it. One function, so that a chart knows it from scene to
 * scene; where it does not load, the chart tells so and draws on.
 */
const loadTiles = () =>
  import("../dom/tile-layer.ts").then(
    ({ TileLayer }) => ({ underlay: (host: UnderlayHost) => new TileLayer(host, TILE_KIT) }),
    (error: unknown) => {
      throw new ChartError(
        {
          code: "load-failed",
          phase: "load",
          path: "basemap",
          message:
            "chart basemap: the street map's code did not load; check the network and the page's script-src policy (the map's marks are drawn without it)",
        },
        error,
      );
    },
  );

/**
 * The transform showing `view` (plane ranges) in `room`: the scale at which
 * the ranges given fit, uniform, centered on them, and on the fitted map's
 * center along an axis without a range; the fitted transform without either.
 */
function viewed(
  fitted: Transform,
  room: Rect,
  viewport: Viewport | undefined,
  world: number,
  capped = false,
): Transform & { limited?: boolean } {
  const { x, y } = viewport ?? {};
  if (!x && !y && (!world || capped)) return fitted;
  const cx = room.x + room.width / 2;
  const cy = room.y + room.height / 2;
  const scale =
    !x && !y
      ? fitted.k
      : Math.min(
          x ? room.width / (x[1] - x[0]) : Number.POSITIVE_INFINITY,
          y ? room.height / (y[1] - y[0]) : Number.POSITIVE_INFINITY,
        );
  if (!(scale > 0 && Number.isFinite(scale))) return fitted;
  const k = Math.max(world, scale);
  // Keep the square that fits the plot's shorter side inside the world.
  // At the lowest zoom its center is fixed, even in a very wide plot.
  const limit = world ? Math.PI * (1 - world / k) : Infinity;
  // Allow the opening center near an edge. As the view backs out, shrink
  // that allowance continuously to zero at the whole-world scale.
  const allowance = !capped ? 0 : k >= fitted.k ? 1 : (1 - world / k) / (1 - world / fitted.k);
  const fitX = (cx - fitted.x0) / fitted.k;
  const fitY = (fitted.y0 - cy) / fitted.k;
  const hold = (v: number, center: number) => {
    const edge = allowance * center;
    return Math.max(Math.min(-limit, edge), Math.min(Math.max(limit, edge), v));
  };
  const centerX = x ? (x[0] + x[1]) / 2 : fitX;
  const centerY = y ? (y[0] + y[1]) / 2 : fitY;
  const heldX = hold(centerX, fitX);
  const heldY = hold(centerY, fitY);
  const limited = scale < world || centerX !== heldX || centerY !== heldY;
  if (!x && !y && !limited) return fitted;
  const x0 = cx - k * heldX;
  const y0 = cy + k * heldY;
  return { k, x0, y0, limited, key: `${k} ${x0} ${y0}` };
}
