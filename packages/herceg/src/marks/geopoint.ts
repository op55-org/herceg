// Points of a map at longitudes and latitudes: places, or bubbles sized by
// a field. They are drawn as point marks draw (packed coordinates, radii,
// and color indexes per point), largest first so smaller ones stay on top,
// and the pointer finds the topmost point whose disc it is on.

import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { pointDrawing } from "../draw/point.ts";
import { symbolPath } from "../draw/symbols.ts";
import type { ChartFields } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { extendExtent, type GeoExtent, type ProjectionPlan } from "../geo/project.ts";
import type { CompiledFeatures } from "../model/features.ts";
import { ItemViews } from "../model/item-views.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import type { ChartConfig } from "../model/model.ts";
import { Tally } from "../model/omissions.ts";
import { GEOPOINT_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import {
  checkColorScale,
  checkRamp,
  fraction,
  isClearColor,
  isOpaqueColor,
  rampOf,
  SequentialScale,
} from "../scale/color.ts";
import { linearTicks } from "../scale/ticks.ts";
import type { PointGeometry } from "../scene/scene.ts";
import type { ColorType, Frozen, GeoPointSpec } from "../spec/spec.ts";
import { type PaintReader, surface, type Theme } from "../theme.ts";
import { pointColor } from "./colored.ts";
import type { CssColor, ItemKeyed } from "./encoding.ts";
import { type GeoLayer, joinLayers, type MapFrame } from "./geo.ts";
import {
  type ItemPaint,
  type ItemSources,
  insidePolygon,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  memberKeys,
  ownOr,
  withSeries,
} from "./layout-mark.ts";
import { legendParts } from "./legend-parts.ts";
import { definedFields } from "./line.ts";
import { glyphBox } from "./lookups.ts";
import {
  type ColorRamp,
  checkItemKey,
  DIM,
  frozen,
  type GlyphKey,
  keepsMissing,
  type LegendScale,
  type MARK,
  type MarkKey,
  MISSING_TEXT,
  painted,
  requireField,
  type TableMark,
} from "./mark.ts";
import { type MarkRows, positiveExtentAt, rowsOf } from "./rows.ts";
import { rowsByCode } from "./series.ts";
import { checkTooltip, type MarkTooltip } from "./tooltip-fields.ts";

/**
 * A map point's size: a constant `radius`, or a number field `size` sized
 * by area within `radiusRange` (bubbles); not both.
 */
export type GeoPointSize<S extends Schema> =
  | {
      /** Radius in pixels; 4 by default. */
      radius?: number;
      size?: never;
      radiusRange?: never;
    }
  | {
      radius?: never;
      /** A number field sized by area within `radiusRange` (bubbles). */
      size?: NumberField<S>;
      /** Radii of the smallest and largest values of `size`. Default [2, 16]. */
      radiusRange?: readonly [number, number];
    };

export type GeoPointOptions<S extends Schema> = GeoPointStyle<S> & GeoPointSize<S>;

interface GeoPointStyle<S extends Schema> extends ItemKeyed<S> {
  /** False leaves this layer out of inspection and SVG titles. */
  inspect?: boolean;
  /** Number field: each point's longitude, in degrees east. */
  longitude: NumberField<S>;
  /** Number field: each point's latitude, in degrees north. */
  latitude: NumberField<S>;
  /** Category field naming each point, for tooltips, keyboard reading, and the summary. */
  labelField?: CategoryField<S>;
  /** A category field: a series per value; by default a category `color`, and `false` for none. */
  series?: CategoryField<S> | false;
  /**
   * A number field colored on a continuous scale, with a color legend; or a
   * category field whose values take the theme's palette in order of
   * appearance, with a key of them (the `series` field keeps its series' colors);
   * or a color for every point.
   */
  color?: NumberField<S> | CategoryField<S> | CssColor;
  /** Colors for a number `color`, low to high; the theme's ramp by default. */
  colors?: readonly string[];
  colorDomain?: readonly [number, number];
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which draws points above zero only and by
   * default spans their values.
   */
  colorType?: ColorType;
  fill?: string;
  /** Default 0.8, so overlapping points and the regions under them show. */
  fillOpacity?: number;
  /** Color of the ring around each point; the chart's background by default. */
  stroke?: string;
  /** Width of the ring in pixels; default 1, 0 for none. */
  strokeWidth?: number;
  /** Legend and tooltip name of points without `series`. */
  label?: string;
  /** Fields of the row tooltips show besides the mark's values, such as counts that are not plotted. */
  tooltip?: MarkTooltip<S>;
  id?: string;
  /**
   * With the chart's `facet`, "repeat" draws all the layer's rows in every
   * panel (a base map) instead of splitting them by the facet field.
   */
  facet?: "repeat";
  /** With the chart's `panels`, the id of the panel of the map: layers naming one panel are one map. */
  panel?: string;
}

const RADIUS = 4;
const RADIUS_RANGE: readonly [number, number] = [2, 16];
const OPACITY = 0.8;
const RING = 1;
/** Pointer reach beyond a point's edge, in pixels. */
const REACH = 3;
/** Grid cells of the pointer lookup, in pixels a side. */
const CELL = 32;
const LEGEND_RADIUS = 4.5;

/** A layer's points as drawn: in drawing order, with where each lies and how large it is. */
interface Drawn {
  /** Per point in drawing order: its row, center, radius, and color. */
  rows: Uint32Array;
  coords: Float32Array;
  radii: Float32Array;
  colors: string[];
  /** Rows of the points drawn, ascending: the order the keyboard reads. */
  reading: Uint32Array;
}

export class GeoPointMark implements GeoLayer {
  declare readonly [MARK]: true;
  readonly layout = true;
  readonly rowItems = true;
  readonly views = ItemViews;
  readonly geo = true;
  /** As given, but for its series field: see `withSeries`. */
  readonly spec: Frozen<GeoPointSpec & { readonly series?: string }>;
  readonly table: Table;
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources | undefined;
  readonly reach: number;
  readonly #sizeField: string | undefined;
  /** A number `color`, colored on a continuous scale. */
  readonly #toneField: string | undefined;
  /** The table's rows as of its version, which keep the color's extent above zero. */
  #rows: MarkRows | undefined;
  /** The fill of every point: `fill`, or a color `color` gives. */
  readonly #fill: string | undefined;
  /** The radius of every point, or with a `size` field the largest. */
  readonly #largest: number;
  /** Plane positions per row (NaN off the map), for the table version and projection named by `key`. */
  #projected: { key: string; xy: Float64Array; box: Float64Array | undefined } | undefined;

  constructor(input: GeoPointSpec, table: Table) {
    // A category color names the series, as on points along axes.
    this.spec = frozen(withSeries(input, table)) as Frozen<GeoPointSpec & { series?: string }>;
    checkTooltip(table, this.spec.tooltip, "geopoint");
    checkItemKey(table, this.spec.itemKey, "geopoint");
    // Read from the copy: the caller may change what it passed.
    const spec = this.spec;
    requireField(table, spec.longitude, ["number"], "geopoint longitude");
    requireField(table, spec.latitude, ["number"], "geopoint latitude");
    if (spec.labelField !== undefined)
      requireField(table, spec.labelField, ["category"], "geopoint labelField");
    if (spec.series !== undefined)
      requireField(table, spec.series, ["category"], "geopoint series");
    if (spec.radius !== undefined && spec.size !== undefined)
      throw new Error("geopoint radius: a constant radius or a size field, not both; drop one");
    if (spec.size !== undefined) requireField(table, spec.size, ["number"], "geopoint size");
    if (spec.radius !== undefined && !(spec.radius > 0 && Number.isFinite(spec.radius)))
      throw new RangeError(
        `geopoint radius: expected a positive number of pixels; received ${spec.radius}`,
      );
    const color = pointColor(spec, table, "map points");
    this.#toneField = color.tone;
    this.#fill = color.fill;
    if (Array.isArray(spec.colors)) checkRamp(spec.colors, "geopoint colors", true);
    checkColorScale(spec.colorDomain, spec.colorMidpoint, "geopoint", spec.colorType);
    const range = spec.radiusRange ?? RADIUS_RANGE;
    if (!(range[0] >= 0 && range[1] > range[0] && Number.isFinite(range[1])))
      throw new RangeError(
        `geopoint radiusRange: expected two finite radii, ascending; received [${range}]`,
      );
    if (spec.fillOpacity !== undefined && !(spec.fillOpacity >= 0 && spec.fillOpacity <= 1))
      throw new RangeError(
        `geopoint fillOpacity: expected a number from 0 to 1; received ${spec.fillOpacity}`,
      );
    if (
      spec.strokeWidth !== undefined &&
      !(spec.strokeWidth >= 0 && Number.isFinite(spec.strokeWidth))
    )
      throw new RangeError(
        `geopoint strokeWidth: expected 0 or more pixels; received ${spec.strokeWidth}`,
      );
    this.table = table;
    this.#sizeField = spec.size;
    this.measure = this.#sizeField ?? this.#toneField ?? spec.label ?? "Location";
    this.measureField = this.#sizeField ?? this.#toneField;
    // Groups of a series field stand for its values, as series of it do.
    this.identity =
      this.spec.series === undefined
        ? undefined
        : { field: this.spec.series, ...memberKeys("series") };
    this.#largest = this.#sizeField !== undefined ? range[1] : (spec.radius ?? RADIUS);
    // Rings reach half their width past the points.
    this.reach = this.#largest + (spec.strokeWidth ?? RING) / 2;
  }

  join(
    marks: readonly LayoutMark[],
    config: ChartConfig,
    indices?: readonly number[],
    panel?: string,
  ): LayoutMark {
    return joinLayers(marks, config.projection, indices, panel);
  }

  /** Charts draw maps' layers through `join`; drawn alone, a layer takes the default projection. */
  draw(frame: LayoutFrame): LayoutResult {
    return joinLayers([this], undefined).draw(frame);
  }

  /** Each row's radius: by area within `radiusRange` from zero (or the least value, when some are negative). */
  #radius(): (row: number) => number {
    const field = this.#sizeField;
    if (field === undefined) {
      const r = this.spec.radius ?? RADIUS;
      return () => r;
    }
    const values = this.table.numbers(field as never);
    const extent = this.table.extent(field as never);
    const [lo, hi] = extent ? (extent[0] >= 0 ? [0, extent[1]] : extent) : [0, 0];
    const [r0, r1] = this.spec.radiusRange ?? RADIUS_RANGE;
    return (row) => {
      const value = values[row]!;
      if (!Number.isFinite(value)) return Number.NaN;
      const t = Math.min(1, Math.max(0, fraction(value, lo, hi)));
      return Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * t);
    };
  }

  #scale(theme: Theme, paint: PaintReader): SequentialScale | undefined {
    const { spec } = this;
    if (this.#toneField === undefined) return undefined;
    const domain = spec.colorDomain ?? this.#extent(this.#toneField);
    if (!domain) return undefined;
    const fallback = spec.colorMidpoint === undefined ? theme.sequential : theme.diverging;
    const ramp = rampOf(spec.colors, fallback, paint, "geopoint colors");
    return new SequentialScale(domain, ramp, spec.colorMidpoint, spec.colorType);
  }

  /** The extent of the color's values: on a log ramp, of those above zero. */
  #extent(field: string): readonly [number, number] | undefined {
    if (this.spec.colorType !== "log") return this.table.extent(field as never);
    this.#rows = rowsOf(this.table, this.#rows);
    return positiveExtentAt(this.#rows, field);
  }

  /** Whether rows missing the series field's category are a series of their own (see `keepsMissing`). */
  #keeps(features: Pick<CompiledFeatures, "fields"> | undefined): boolean {
    const { series } = this.spec;
    return series !== undefined && keepsMissing(features, this.table, series);
  }

  /**
   * The sets of points: one per category of `series` that rows hold, then
   * with `keep` the rows missing it (category null); or one.
   */
  #groups(keep: boolean): {
    label: string;
    rows: Uint32Array | undefined;
    category: string | null | undefined;
  }[] {
    const { spec, table } = this;
    if (spec.series === undefined)
      return [{ label: spec.label ?? "Points", rows: undefined, category: undefined }];
    const { codes, dictionary } = table.categories(spec.series as never);
    // The rows missing the category in a group after the others, with `keep`.
    const rows = rowsByCode(codes, dictionary.length, undefined, keep);
    const groups: { label: string; rows: Uint32Array; category: string | null }[] =
      dictionary.flatMap((category, code) =>
        rows[code]!.length > 0 ? [{ label: category, rows: rows[code]!, category }] : [],
      );
    const missing = keep ? rows[dictionary.length] : undefined;
    if (missing && missing.length > 0)
      groups.push({ label: MISSING_TEXT, rows: missing, category: null });
    return groups;
  }

  /** The rows of series the legend hides, which facets' rows in no panel do not count (`LayoutMark.hides`). */
  hides(
    hidden: ReadonlySet<string>,
    id: MarkKey,
    features?: Pick<CompiledFeatures, "fields">,
  ): ((row: number) => boolean) | undefined {
    const field = this.spec.series;
    if (field === undefined) return hidden.has(groupKey(id, undefined)) ? () => true : undefined;
    const { codes, dictionary } = this.table.categories(field as never);
    const off = dictionary.map((category) => hidden.has(groupKey(id, category)));
    // Rows missing the category, where they are a series.
    const none = this.#keeps(features) && hidden.has(groupKey(id, null));
    return off.includes(true) || none
      ? (row) => (codes[row]! < 0 ? none : off[codes[row]!]!)
      : undefined;
  }

  /** Entries per series; with a number `color` coloring the points, in a neutral color. */
  legend(
    id: string | number,
    color: (key: string) => string,
    theme: Theme,
    paint: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    const glyph = symbolPath("circle", 0, 0, LEGEND_RADIUS);
    const muted = this.#toneField !== undefined;
    return this.#groups(this.#keeps(features)).map(({ label, category }) => {
      const key = groupKey(id, category);
      const fill = ownOr(muted ? theme.muted : this.#fill, color(key), paint, "geopoint fill");
      return { key, label, color: fill, glyph };
    });
  }

  /**
   * What guides name of it: its groups (of a series field, or all its
   * points), its color ramp of a number `color` (which a colorbar shows
   * once it has values), and its key of sizes of a `size` field.
   */
  get legendScales(): readonly LegendScale[] {
    const scales: LegendScale[] = ["series"];
    if (this.#toneField !== undefined) scales.push("ramp");
    if (this.#sizeField !== undefined) scales.push("size");
    return scales;
  }

  /** Its scales' legends, which guides naming the mark show. */
  legends(
    theme: Theme,
    locale: string | undefined,
    paint: PaintReader,
    fields?: ChartFields,
  ): LegendPart[] {
    return legendParts(...this.scales(theme, locale, paint, fields));
  }

  scales(
    theme: Theme,
    locale: string | undefined,
    paint: PaintReader,
    fields?: ChartFields,
  ): [ColorRamp[], GlyphKey[]] {
    const ramps: ColorRamp[] = [];
    const keys: GlyphKey[] = [];
    // Titled by their fields' labels, their values in their formats.
    const of = (name: string | undefined) =>
      name === undefined ? undefined : fields?.of(this.table, name);
    const scale = this.#scale(theme, paint);
    if (scale) {
      const { domain, midpoint, type } = scale;
      const field = of(this.#toneField);
      const title = field?.label ?? this.spec.color!;
      ramps.push({ stops: scale.legendStops(), domain, midpoint, type, title, field });
    }
    const field = this.#sizeField;
    const extent = field !== undefined && this.table.extent(field as never);
    if (extent) {
      // Round values nearest a quarter, half, and all of the way from the
      // smallest size's value (zero, or the least) to the largest's.
      const [lo, hi] = extent[0] >= 0 ? [0, extent[1]] : extent;
      const [r0, r1] = this.spec.radiusRange ?? RADIUS_RANGE;
      const radius = (value: number) =>
        Math.sqrt(
          r0 * r0 + (r1 * r1 - r0 * r0) * Math.min(1, Math.max(0, fraction(value, lo, hi))),
        );
      const ticks = linearTicks(extent[0], extent[1], 5).filter((v) => !(lo === 0 && v === 0));
      const nearest = (target: number) =>
        ticks.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a), extent[1]);
      const values = [...new Set([0.25, 0.5, 1].map((f) => nearest(lo + (hi - lo) * f)))];
      const size = of(field);
      const plain = (value: number) => formatNumber(value, locale);
      const write = size?.writer(undefined, plain) ?? plain;
      keys.push({
        title: size?.label ?? field!,
        channel: "size",
        entries: values.map((value) => {
          const r = radius(value);
          return { label: write(value), glyph: symbolPath("circle", 0, 0, r), r };
        }),
      });
    }
    return [ramps, keys];
  }

  extent(into: GeoExtent, rows?: Uint32Array): void {
    const lon = this.table.numbers(this.spec.longitude as never);
    const lat = this.table.numbers(this.spec.latitude as never);
    for (const row of rows ?? lon.keys()) extendExtent(into, lon[row]!, lat[row]!);
  }

  /** Plane positions of every row, NaN for rows off the map, and their box. */
  #project(plan: ProjectionPlan): { xy: Float64Array; box: Float64Array | undefined } {
    const key = `${this.table.version} ${plan.key}`;
    if (this.#projected?.key === key) return this.#projected;
    const lon = this.table.numbers(this.spec.longitude as never);
    const lat = this.table.numbers(this.spec.latitude as never);
    const xy = new Float64Array(lon.length * 2).fill(Number.NaN);
    const box = new Float64Array([Infinity, Infinity, -Infinity, -Infinity]);
    const out = new Float64Array(2);
    const radians = Math.PI / 180;
    for (let row = 0; row < lon.length; row++) {
      const longitude = plan.clipper.longitude(lon[row]!, lat[row]!);
      if (Number.isNaN(longitude)) continue;
      plan.raw(longitude * radians, lat[row]! * radians, out);
      const [x, y] = [out[0]!, out[1]!];
      if (!(Number.isFinite(x) && Number.isFinite(y))) continue;
      xy[row * 2] = x;
      xy[row * 2 + 1] = y;
      box[0] = Math.min(box[0]!, x);
      box[1] = Math.min(box[1]!, y);
      box[2] = Math.max(box[2]!, x);
      box[3] = Math.max(box[3]!, y);
    }
    this.#projected = { key, xy, box: box[0]! <= box[2]! ? box : undefined };
    return this.#projected;
  }

  box(plan: ProjectionPlan, rows?: Uint32Array): Float64Array | undefined {
    const { xy, box } = this.#project(plan);
    if (!rows) return box;
    const of = new Float64Array([Infinity, Infinity, -Infinity, -Infinity]);
    for (const row of rows) {
      const x = xy[row * 2]!;
      const y = xy[row * 2 + 1]!;
      // Rows off the map have no place.
      if (Number.isNaN(x)) continue;
      of[0] = Math.min(of[0]!, x);
      of[1] = Math.min(of[1]!, y);
      of[2] = Math.max(of[2]!, x);
      of[3] = Math.max(of[3]!, y);
    }
    return of[0]! <= of[2]! ? of : undefined;
  }

  place(frame: MapFrame): LayoutResult {
    const { theme, paint, hidden, plan, transform: t, bounds, id } = frame;
    const { spec, table } = this;
    const { xy } = this.#project(plan);
    const radiusOf = this.#radius();
    const scale = this.#scale(theme, paint);
    const tones =
      this.#toneField === undefined ? undefined : table.numbers(this.#toneField as never);
    const ramp = scale && tones ? scale.colors() : undefined;
    const opacity = spec.fillOpacity ?? OPACITY;
    const ringWidth = spec.strokeWidth ?? RING;
    // Rings keep points apart from each other and from the regions under them.
    const ring =
      ringWidth > 0
        ? {
            color: painted(paint, spec.stroke, "geopoint stroke") ?? surface(theme),
            width: ringWidth,
          }
        : undefined;
    // Every point drawn, with its radius and its color's index into `ramp`
    // (with a number `color`), the theme's palette (a category one), or the
    // series' colors.
    let rows: number[] = [];
    const radii = new Float64Array(table.length);
    const tone = new Uint8Array(table.length);
    const fills: string[] = [];
    // With a number `color` but no color value at all, no point has one to draw.
    const drawable = this.#toneField === undefined || scale !== undefined;
    // In a facet panel, its rows only.
    const inPanel = frame.rows && new Uint8Array(table.length);
    for (const row of frame.rows ?? []) inPanel![row] = 1;
    const keep = this.#keeps(frame.features);
    const lost = this.#lost(frame.rows, plan.clipper.limit, keep);
    for (const group of this.#groups(keep)) {
      const key = groupKey(id, group.category);
      if (hidden.has(key)) continue;
      const fill = ownOr(this.#fill, frame.color(key), paint, "geopoint fill");
      let fillIndex = fills.indexOf(fill);
      if (fillIndex < 0) fillIndex = fills.push(fill) - 1;
      const all = group.rows ?? Uint32Array.from({ length: table.length }, (_, i) => i);
      for (const row of all) {
        if (inPanel && !inPanel[row]) continue;
        // Points off the room are out of view, not left out.
        if (lost.counts(row) || !drawable) continue;
        const x = t.x0 + t.k * xy[row * 2]!;
        const y = t.y0 - t.k * xy[row * 2 + 1]!;
        const r = radiusOf(row);
        if (!(r > 0 && Number.isFinite(x) && Number.isFinite(y))) continue;
        const index = tones ? scale!.index(tones[row]!) : fillIndex;
        if (index < 0) continue;
        const reach = r + ringWidth / 2;
        if (x < bounds.x - reach || x > bounds.x + bounds.width + reach) continue;
        if (y < bounds.y - reach || y > bounds.y + bounds.height + reach) continue;
        rows.push(row);
        radii[row] = r;
        tone[row] = index;
      }
    }
    // Largest first across every series, so smaller points stay visible on top.
    if (this.#sizeField !== undefined) rows.sort((a, b) => radii[b]! - radii[a]! || a - b);
    // With the selection highlighted, the points it leaves out are drawn
    // first, dimmed, below the others, and the pointer finds those on top.
    const selected = frame.selected?.(table);
    if (selected) {
      const lit = rows.filter((row) => selected[row] === 1);
      rows = rows.filter((row) => selected[row] !== 1).concat(lit);
    }
    const count = rows.length;
    const coords = new Float32Array(count * 2);
    const pointRadii = new Float32Array(count);
    const palette = ramp ?? fills;
    // Bytes index the colors: a ramp's 255, or the series' (theme palettes are short).
    if (palette.length > 256)
      throw new RangeError(
        `geopoint series: expected at most 256 series; received ${palette.length}`,
      );
    const colorIndex = new Uint8ClampedArray(count);
    rows.forEach((row, i) => {
      coords[i * 2] = t.x0 + t.k * xy[row * 2]!;
      coords[i * 2 + 1] = t.y0 - t.k * xy[row * 2 + 1]!;
      pointRadii[i] = radii[row]!;
      colorIndex[i] = tone[row]!;
    });
    const sized = this.#sizeField !== undefined;
    const colored = palette.length > 1;
    const fill = palette[0] ?? theme.muted;
    // The points at `at` in drawing order (all of them by default), `dim` of the selection's left out.
    const points = (at?: readonly number[], dim = false): PointGeometry => {
      const pick = <T extends Float32Array | Uint8ClampedArray>(all: T, width: number): T => {
        if (!at) return all;
        const out = new (all.constructor as new (length: number) => T)(at.length * width);
        at.forEach((i, j) => {
          for (let c = 0; c < width; c++) out[j * width + c] = all[i * width + c]!;
        });
        return out;
      };
      const shown = dim ? opacity * DIM : opacity;
      return {
        kind: "point",
        draw: pointDrawing,
        key: `geopoint-${JSON.stringify(id)}${dim ? "-dimmed" : ""}`,
        fill,
        fillOpacity: shown,
        // Points of several sizes or colors are drawn one by one, in this order, as the pointer finds them.
        opaque: !sized && !colored && shown >= 1 && isOpaqueColor(fill),
        ring: ring && dim ? { ...ring, opacity: DIM } : ring,
        radius: this.#largest,
        symbol: "circle",
        coords: pick(coords, 2),
        count: at?.length ?? count,
        radii: sized ? pick(pointRadii, 1) : undefined,
        colors: colored
          ? {
              index: pick(colorIndex, 1),
              palette,
            }
          : undefined,
      };
    };
    const parts = selected && [[] as number[], [] as number[]];
    if (parts)
      rows.forEach((row, i) => {
        parts[selected[row]!]!.push(i);
      });
    const geometry = parts ? [points(parts[0], true), points(parts[1])] : [points()];
    const drawn: Drawn = {
      rows: Uint32Array.from(rows),
      coords,
      radii: pointRadii,
      colors: rows.map((row) => palette[tone[row]!]!),
      reading: Uint32Array.from(rows).sort(),
    };
    // Reading order (by row) to drawing order.
    const drawOrder = new Map(rows.map((row, i) => [row, i]));
    const result = this.#result(geometry, drawn, drawOrder, frame, ringWidth / 2, parts);
    return { ...result, omissions: () => lost.tally.list() };
  }

  /**
   * Counts what the points leave out (model/omissions.ts) of `rows`, a
   * facet panel's or all: rows without a category of `series`, here,
   * unless they are a series (`keep`); and
   * through `counts`, which tests a row of a series shown, those missing a
   * longitude, a latitude, a size, or a color, then those past the
   * projection's latitudes (`limit`, Mercator's or the poles), then on a
   * log ramp those at or below zero.
   */
  #lost(rows: Uint32Array | undefined, limit: number, keep: boolean) {
    const { spec, table } = this;
    const tally = new Tally();
    const count = rows ? rows.length : table.length;
    if (spec.series !== undefined && !keep) {
      const { codes } = table.categories(spec.series as never);
      let none = 0;
      for (let k = 0; k < count; k++) if (codes[rows ? rows[k]! : k]! < 0) none++;
      tally.add("missing-category", "row", none, spec.series);
    }
    const lon = table.numbers(spec.longitude as never);
    const lat = table.numbers(spec.latitude as never);
    const sizes =
      this.#sizeField === undefined ? undefined : table.numbers(this.#sizeField as never);
    const tones =
      this.#toneField === undefined ? undefined : table.numbers(this.#toneField as never);
    const log = spec.colorType === "log";
    const lacking = (field: string) => {
      tally.add("missing-value", "row", 1, field);
      return true;
    };
    return {
      tally,
      counts(row: number): boolean {
        const latitude = lat[row]!;
        if (!Number.isFinite(lon[row]!)) return lacking(spec.longitude);
        if (!Number.isFinite(latitude)) return lacking(spec.latitude);
        if (sizes && !Number.isFinite(sizes[row]!)) return lacking(spec.size!);
        if (tones && !Number.isFinite(tones[row]!)) return lacking(spec.color!);
        if (!(Math.abs(latitude) <= limit)) {
          tally.add("limit", "row", 1, spec.latitude);
          return true;
        }
        if (tones && log && !(tones[row]! > 0)) {
          tally.add("non-positive-log", "row", 1, spec.color);
          return true;
        }
        return false;
      },
    };
  }

  #result(
    geometry: PointGeometry[],
    drawn: Drawn,
    drawOrder: Map<number, number>,
    frame: MapFrame,
    ring: number,
    parts: readonly (readonly number[])[] | undefined,
  ): LayoutResult {
    const { spec, table } = this;
    const { id, bounds, locale } = frame;
    const edge = geometry[0]?.ring;
    const visibleRing = edge && (edge.opacity ?? 1) > 0 && !isClearColor(edge.color) ? ring : 0;
    const names =
      spec.labelField === undefined ? undefined : table.categories(spec.labelField as never);
    const lon = table.numbers(spec.longitude as never);
    const lat = table.numbers(spec.latitude as never);
    const sizes =
      this.#sizeField === undefined ? undefined : table.numbers(this.#sizeField as never);
    const tones =
      this.#toneField === undefined ? undefined : table.numbers(this.#toneField as never);
    const format = (value: number) => formatNumber(value, locale);
    // Names, values, and fields' labels as the fields' displays write them, where the chart has any.
    const fieldText = frame.features?.fields?.items(table);
    const label = (field: string) => fieldText?.label(field) ?? field;
    const name = fieldText?.value(spec.labelField);
    const size = fieldText?.value(this.#sizeField) ?? format;
    const tone = fieldText?.value(this.#toneField) ?? format;
    const nameOf = (row: number) => {
      const code = names ? names.codes[row]! : -1;
      const named = names?.dictionary[code];
      if (named !== undefined) return name?.(named) ?? named;
      // Missing: its display's missing text, where it gives one, else its place.
      const place = `${spec.label ?? "Point"} ${row + 1}`;
      return fieldText?.value(spec.labelField, undefined, place)?.(null) ?? place;
    };
    const measure = this.measureField === undefined ? this.measure : label(this.measureField);
    const itemOf = (point: number): LayoutItem => {
      const row = drawn.rows[point]!;
      const parts: string[] = [];
      if (sizes) parts.push(size(sizes[row]!));
      if (tones)
        parts.push(sizes ? `${label(spec.color!)} ${tone(tones[row]!)}` : tone(tones[row]!));
      if (parts.length === 0) parts.push(coordinates(lon[row]!, lat[row]!, locale));
      const [px, py, r] = [
        drawn.coords[point * 2]!,
        drawn.coords[point * 2 + 1]!,
        drawn.radii[point]!,
      ];
      return {
        key: JSON.stringify([id, row]),
        label: nameOf(row),
        color: drawn.colors[point]!,
        value: sizes ? sizes[row]! : tones ? tones[row]! : Number.NaN,
        text: parts.join(", "),
        px,
        py,
        outline: symbolPath("circle", px, py, r + 1.5),
        measure,
        row,
      };
    };
    let grid: PointGrid | undefined;
    /** The row an item key names, if the layer drew it. */
    const rowOf = (key: string): number | undefined => {
      let parts: unknown;
      try {
        parts = JSON.parse(key);
      } catch {
        return undefined;
      }
      if (!Array.isArray(parts) || parts.length !== 2 || parts[0] !== id) return undefined;
      const row = parts[1];
      return typeof row === "number" && drawOrder.has(row) ? row : undefined;
    };
    return {
      geometry,
      itemBounds(index) {
        const point = drawOrder.get(drawn.reading[index]!)!;
        const [x, y] = [drawn.coords[point * 2]!, drawn.coords[point * 2 + 1]!];
        const r = drawn.radii[point]! + visibleRing;
        const box = glyphBox(x, y, r, bounds);
        return box ? { kind: "point", box } : undefined;
      },
      *paints(): Iterable<ItemPaint> {
        // Each highlighted part keeps its drawing order, after its own geometry.
        for (const [g, after] of geometry.entries())
          for (let i = 0; i < after.count; i++) {
            const row = drawn.rows[parts?.[g]?.[i] ?? i]!;
            const fill = after.colors?.palette[after.colors.index[i]!] ?? after.fill;
            const filled = after.fillOpacity > 0 && !isClearColor(fill);
            const width =
              after.ring && (after.ring.opacity ?? 1) > 0 && !isClearColor(after.ring.color)
                ? after.ring.width
                : 0;
            if (!filled && !(width > 0)) continue;
            yield {
              index: this.indexOf(JSON.stringify([id, row])),
              d: symbolPath(
                "circle",
                after.coords[i * 2]!,
                after.coords[i * 2 + 1]!,
                after.radii?.[i] ?? after.radius,
              ),
              filled,
              width,
              after,
            };
          }
      },
      itemAt(px, py) {
        // Points at the room's edge reach past it, where they are not drawn.
        if (!(px >= bounds.x && px <= bounds.x + bounds.width)) return undefined;
        if (!(py >= bounds.y && py <= bounds.y + bounds.height)) return undefined;
        grid ??= new PointGrid(drawn.coords, drawn.radii, bounds);
        const point = grid.find(px, py, REACH + ring);
        return point < 0 ? undefined : itemOf(point);
      },
      count: drawn.reading.length,
      item: (index) => itemOf(drawOrder.get(drawn.reading[index]!)!),
      indexOf(key) {
        const row = rowOf(key);
        if (row === undefined) return -1;
        // Rows read in ascending order.
        let lo = 0;
        let hi = drawn.reading.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (drawn.reading[mid]! < row) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      },
      rowsOf(key, of) {
        const row = of === table ? rowOf(key) : undefined;
        return row === undefined ? undefined : [row];
      },
      // A point is in a lasso when its center is; points not drawn are not selected.
      lassoed(polygon, of, shows) {
        if (of !== table) return undefined;
        const found: number[] = [];
        drawn.rows.forEach((row, i) => {
          const [px, py] = [drawn.coords[i * 2]!, drawn.coords[i * 2 + 1]!];
          if (insidePolygon(polygon, px, py) && shows(px, py)) found.push(row);
        });
        return found;
      },
      summary: () => {
        const count = drawn.reading.length;
        if (count === 0) return "Map with no points to show.";
        let text = `${plural(count, "point", "points")} on the map`;
        if (sizes) {
          let largest = drawn.reading[0]!;
          for (const row of drawn.reading) if (sizes[row]! > sizes[largest]!) largest = row;
          text += ` sized by ${label(this.#sizeField!)}; largest ${nameOf(largest)} (${size(sizes[largest]!)})`;
        }
        return `${text}.`;
      },
    };
  }
}

/**
 * A uniform grid of points' centers, finding the last-drawn point whose disc
 * (widened by a reach) holds a position.
 */
class PointGrid {
  readonly #coords: Float32Array;
  readonly #radii: Float32Array;
  readonly #x0: number;
  readonly #y0: number;
  readonly #columns: number;
  readonly #rows: number;
  readonly #starts: Uint32Array;
  readonly #items: Uint32Array;
  readonly #largest: number;

  constructor(
    coords: Float32Array,
    radii: Float32Array,
    bounds: { x: number; y: number; width: number; height: number },
  ) {
    this.#coords = coords;
    this.#radii = radii;
    this.#x0 = bounds.x;
    this.#y0 = bounds.y;
    this.#columns = Math.max(1, Math.ceil(bounds.width / CELL));
    this.#rows = Math.max(1, Math.ceil(bounds.height / CELL));
    const count = radii.length;
    const cells = this.#columns * this.#rows;
    this.#starts = new Uint32Array(cells + 1);
    const cellOf = new Uint32Array(count);
    let largest = 0;
    for (let i = 0; i < count; i++) {
      const [c, r] = this.#cell(coords[i * 2]!, coords[i * 2 + 1]!);
      cellOf[i] = r * this.#columns + c;
      this.#starts[cellOf[i]! + 1]!++;
      largest = Math.max(largest, radii[i]!);
    }
    for (let c = 0; c < cells; c++) this.#starts[c + 1]! += this.#starts[c]!;
    const next = this.#starts.slice(0, cells);
    this.#items = new Uint32Array(count);
    for (let i = 0; i < count; i++) this.#items[next[cellOf[i]!]!++] = i;
    this.#largest = largest;
  }

  #cell(x: number, y: number): [number, number] {
    const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(v / CELL)));
    return [clamp(x - this.#x0, this.#columns), clamp(y - this.#y0, this.#rows)];
  }

  /** The highest-numbered (last-drawn) point within its radius plus `reach` of (x, y), or -1. */
  find(x: number, y: number, reach: number): number {
    const far = this.#largest + reach;
    const [c0, r0] = this.#cell(x - far, y - far);
    const [c1, r1] = this.#cell(x + far, y + far);
    let found = -1;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * this.#columns + c;
        for (let k = this.#starts[cell]!; k < this.#starts[cell + 1]!; k++) {
          const i = this.#items[k]!;
          if (i <= found) continue;
          const d = Math.hypot(this.#coords[i * 2]! - x, this.#coords[i * 2 + 1]! - y);
          if (d <= this.#radii[i]! + reach) found = i;
        }
      }
    }
    return found;
  }
}

/** A position for people: "35.68° N, 139.69° E". */
function coordinates(longitude: number, latitude: number, locale: string | undefined): string {
  const f = (v: number) => formatNumber(Math.round(Math.abs(v) * 100) / 100, locale);
  return `${f(latitude)}° ${latitude < 0 ? "S" : "N"}, ${f(longitude)}° ${longitude < 0 ? "W" : "E"}`;
}

/**
 * The legend and color key of a set of points (null: the rows missing the
 * series field's category); objects, so no item key (an array) is the same.
 */
function groupKey(id: string | number, series: string | null | undefined): string {
  return JSON.stringify({ mark: id, series });
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Points of a map at the longitudes and latitudes of two number fields,
 * sized, colored, and split into series as `point` marks are. The chart's
 * `projection` places them.
 *
 * ```ts
 * geopoint(cities, { longitude: "lon", latitude: "lat", size: "population", labelField: "city" })
 * ```
 */
export function geopoint<S extends Schema>(
  table: Table<S>,
  options: GeoPointOptions<S>,
): TableMark<Frozen<GeoPointSpec>, S> {
  refuseUnknown("geopoint", options, GEOPOINT_NAMES);
  // A radius or a size, as the options' types allow; the mark refuses both from others.
  const spec = {
    type: "geopoint",
    longitude: options.longitude,
    latitude: options.latitude,
    ...definedFields(options, [
      "tooltip",
      "inspect",
      "labelField",
      "series",
      "radius",
      "size",
      "color",
      "colorMidpoint",
      "colorType",
      "fill",
      "fillOpacity",
      "stroke",
      "strokeWidth",
      "label",
      "id",
      "itemKey",
      "facet",
      "panel",
    ]),
    ...(options.radiusRange && {
      radiusRange: [options.radiusRange[0], options.radiusRange[1]] as const,
    }),
  } as unknown as GeoPointSpec;
  if (options.colors) spec.colors = [...options.colors];
  if (options.colorDomain) spec.colorDomain = [options.colorDomain[0], options.colorDomain[1]];
  if (table.name !== undefined) spec.data = table.name;
  // Field names were checked against S above; marks work on the erased schema.
  return made(
    new GeoPointMark(spec, table as unknown as Table) as unknown as TableMark<
      Frozen<GeoPointSpec>,
      S
    >,
    "geopoint",
    options,
  );
}
