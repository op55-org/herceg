// Points of a map at longitudes and latitudes: places, or bubbles sized by
// a field. They are drawn as point marks draw (packed coordinates, radii,
// and color indexes per point), largest first so smaller ones stay on top,
// and the pointer finds the topmost point whose disc it is on.

import { lowerBound } from "../data/bisect.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { placeCloud, pointDrawing } from "../draw/point.ts";
import { symbolPath } from "../draw/symbols.ts";
import type { ChartFields } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { extendExtent, type GeoExtent, type ProjectionPlan } from "../geo/project.ts";
import { ScreenGrid } from "../lod/screen-grid.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import { Tally } from "../model/omissions.ts";
import { GEOPOINT_NAMES } from "../options/names.ts";
import { isClearColor, isOpaqueColor } from "../scale/color.ts";
import { checkRampOptions, rampScale, type SequentialScale } from "../scale/ramp.ts";
import { CLOUD_POINTS, type CloudLooks, type PointGeometry, type Rect } from "../scene/scene.ts";
import type { ColorType, Frozen, GeoPointSpec } from "../spec/spec.ts";
import { type PaintReader, surface, type Theme } from "../theme.ts";
import { settlePairs, tableMark } from "./build.ts";
import { pointColor } from "./colored.ts";
import type { CssColor, ItemKeyed } from "./encoding.ts";
import type { GeoLayer, MapFrame } from "./geo.ts";
import { GeoLayerMark } from "./geo-layer.ts";
import {
  type ItemPaint,
  type ItemSources,
  type LayoutItem,
  type LayoutResult,
  memberKeys,
  ownOr,
  withSeries,
} from "./layout-mark.ts";
import { legendParts } from "./legend-parts.ts";
import {
  type ColorRamp,
  DIM,
  type GlyphKey,
  keepsMissing,
  type LegendScale,
  type MarkKey,
  MISSING_TEXT,
  painted,
  requireField,
  type TableMark,
} from "./mark.ts";
import { insidePolygon } from "./polygon.ts";
import { scaleRamp } from "./ramp-legend.ts";
import { toneExtent } from "./rows.ts";
import { rowsByCode } from "./series.ts";
import { glyphBox } from "./shapes.ts";
import { radiusScale, sizeKey } from "./size-key.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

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
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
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
const LEGEND_RADIUS = 4.5;

const NO_COORDS = new Float32Array(0);

/** Positions in the map's plane by row (NaN off the map), and their box. */
interface Projected {
  /** The table version and projection they are of. */
  key: string;
  xs: Float64Array;
  ys: Float64Array;
  box: Float64Array | undefined;
}

/** A set of points: a category of `series` (null for the rows missing it), or all. */
interface PointGroup {
  label: string;
  category: string | null | undefined;
  /** Its category's code, -1 for the rows missing it. */
  code: number;
}

/** A layer's points in drawing order (see `GeoPointMark.#ordered`). */
interface Ordered {
  /** What the order was made of. */
  key: string;
  rows: Uint32Array;
  tally: Tally;
  /** The order with a selection's rows last. */
  lifted?: { selected: Uint8Array; rows: Uint32Array; dimmed: number };
}

export class GeoPointMark
  extends GeoLayerMark<GeoPointSpec & { readonly series?: string }>
  implements GeoLayer
{
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources | undefined;
  readonly reach: number;
  readonly #sizeField: string | undefined;
  /** A number `color`, colored on a continuous scale. */
  readonly #toneField: string | undefined;
  /** The fill of every point: `fill`, or a color `color` gives. */
  readonly #fill: string | undefined;
  /** The radius of every point, or with a `size` field the largest. */
  readonly #largest: number;
  /** Plane positions by row (NaN off the map), for the table version and projection named by `key`. */
  #projected: Projected | undefined;
  /** The points in drawing order, by the facet panel's rows, or by this mark for all. */
  readonly #orders = new WeakMap<object, Ordered>();
  #grouped: { key: string; groups: readonly PointGroup[] } | undefined;
  /** Radii by row, with a `size` field, for the table version: every facet panel's. */
  #sized: { version: number; radii: Float64Array } | undefined;

  constructor(input: GeoPointSpec, table: Table) {
    // A category color names the series, as on points along axes.
    super(withSeries(input, table), table);
    const { spec } = this;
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
    checkRampOptions(spec);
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

  /** The radius of a value of the `size` field, by area within `radiusRange`. */
  #radiusScale(field: string): (value: number) => number {
    const extent = this.table.extent(field as never);
    return radiusScale(extent, this.spec.radiusRange ?? RADIUS_RANGE);
  }

  #scale(theme: Theme, paint: PaintReader): SequentialScale | undefined {
    const { spec } = this;
    if (this.#toneField === undefined) return undefined;
    const domain = spec.colorDomain ?? toneExtent(this.table, this.#toneField, spec.colorType);
    return rampScale(spec, domain, theme, paint);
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
  #groups(keep: boolean): readonly PointGroup[] {
    const key = `${this.table.version} ${keep}`;
    if (this.#grouped?.key !== key) this.#grouped = { key, groups: this.#group(keep) };
    return this.#grouped.groups;
  }

  #group(keep: boolean): PointGroup[] {
    const { spec, table } = this;
    if (spec.series === undefined)
      return [{ label: spec.label ?? "Points", category: undefined, code: -1 }];
    const { codes, dictionary } = table.categories(spec.series as never);
    // Whether rows hold each code, those missing the category first.
    const held = new Uint8Array(dictionary.length + 1);
    for (let row = 0; row < codes.length; row++) held[codes[row]! + 1] = 1;
    const groups: PointGroup[] = dictionary.flatMap((category, code) =>
      held[code + 1] ? [{ label: category, category, code }] : [],
    );
    // The rows missing the category in a group after the others, with `keep`.
    if (keep && held[0]) groups.push({ label: MISSING_TEXT, category: null, code: -1 });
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
      const field = of(this.#toneField);
      ramps.push(scaleRamp(scale, field?.label ?? this.spec.color!, field));
    }
    const field = this.#sizeField;
    const extent = field !== undefined && this.table.extent(field as never);
    if (extent) {
      const size = of(field);
      const plain = (value: number) => formatNumber(value, locale);
      const write = size?.writer(undefined, plain) ?? plain;
      const title = size?.label ?? field!;
      keys.push(sizeKey(title, extent, this.#radiusScale(field!), write, true));
    }
    return [ramps, keys];
  }

  extent(into: GeoExtent, rows?: Uint32Array): void {
    const lon = this.table.numbers(this.spec.longitude as never);
    const lat = this.table.numbers(this.spec.latitude as never);
    for (const row of rows ?? lon.keys()) extendExtent(into, lon[row]!, lat[row]!);
  }

  /** Plane positions of every row, NaN for rows off the map, and their box. */
  #project(plan: ProjectionPlan): Projected {
    const key = `${this.table.version} ${plan.key}`;
    if (this.#projected?.key === key) return this.#projected;
    const lon = this.table.numbers(this.spec.longitude as never);
    const lat = this.table.numbers(this.spec.latitude as never);
    const xs = new Float64Array(lon.length).fill(Number.NaN);
    const ys = xs.slice();
    const box = new Float64Array([Infinity, Infinity, -Infinity, -Infinity]);
    const out = new Float64Array(2);
    const radians = Math.PI / 180;
    for (let row = 0; row < lon.length; row++) {
      const longitude = plan.clipper.longitude(lon[row]!, lat[row]!);
      if (Number.isNaN(longitude)) continue;
      plan.raw(longitude * radians, lat[row]! * radians, out);
      const [x, y] = [out[0]!, out[1]!];
      if (!(Number.isFinite(x) && Number.isFinite(y))) continue;
      xs[row] = x;
      ys[row] = y;
      box[0] = Math.min(box[0]!, x);
      box[1] = Math.min(box[1]!, y);
      box[2] = Math.max(box[2]!, x);
      box[3] = Math.max(box[3]!, y);
    }
    this.#projected = { key, xs, ys, box: box[0]! <= box[2]! ? box : undefined };
    return this.#projected;
  }

  box(plan: ProjectionPlan, rows?: Uint32Array): Float64Array | undefined {
    const { xs, ys, box } = this.#project(plan);
    if (!rows) return box;
    const of = new Float64Array([Infinity, Infinity, -Infinity, -Infinity]);
    for (const row of rows) {
      const x = xs[row]!;
      const y = ys[row]!;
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
    const { xs, ys } = this.#project(plan);
    const scale = this.#scale(theme, paint);
    const tones =
      this.#toneField === undefined ? undefined : table.numbers(this.#toneField as never);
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
    const keep = this.#keeps(frame.features);
    const groups = this.#groups(keep).filter(({ category }) => !hidden.has(groupKey(id, category)));
    const order = this.#ordered(frame, groups, keep);
    const radii = this.#radii();
    // Colors of a ramp (with a number `color`), else the series', each group's by its index.
    const fills = groups.map(({ category }) =>
      ownOr(this.#fill, frame.color(groupKey(id, category)), paint, "geopoint fill"),
    );
    const palette = scale?.colors() ?? [...new Set(fills)];
    // By category's code, the missing one's first.
    const codes = spec.series === undefined ? undefined : table.categories(spec.series as never);
    const toneOf: number[] = [];
    for (const [g, { code }] of groups.entries()) toneOf[code + 1] = palette.indexOf(fills[g]!);
    const colored = palette.length > 1;
    const looks: CloudLooks | undefined =
      radii || colored
        ? {
            key: scale
              ? [...scale.stops, ...scale.domain, scale.midpoint].join()
              : `${palette.join()}|${toneOf.join()}`,
            radius: radii && ((row) => radii[row]!),
            ...(colored && {
              color: scale
                ? (row) => scale.index(tones![row]!)
                : (row) => toneOf[codes!.codes[row]! + 1]!,
              palette,
            }),
          }
        : undefined;
    const selected = frame.selected?.(table);
    const { rows, dimmed } = selected ? lifted(order, selected) : { rows: order.rows, dimmed: 0 };
    const fill = palette[0] ?? theme.muted;
    // The points at [start, end) in drawing order; `dim`, those the selection leaves out.
    const points = (start: number, end: number, dim = false): PointGeometry => {
      const shown = dim ? opacity * DIM : opacity;
      return {
        kind: "point",
        draw: pointDrawing,
        key: `geopoint-${JSON.stringify(id)}${dim ? "-dimmed" : ""}`,
        fill,
        fillOpacity: shown,
        // Points of several sizes or colors are drawn one by one, in this order, as the pointer finds them.
        opaque: !looks && shown >= 1 && isOpaqueColor(fill),
        ring: ring && dim ? { ...ring, opacity: DIM } : ring,
        radius: this.#largest,
        symbol: "circle",
        coords: NO_COORDS,
        count: end - start,
        cloud: {
          x: xs,
          y: ys,
          rows,
          start,
          end,
          xMap: { origin: 0, offset: t.x0, factor: t.k, log: false },
          yMap: { origin: 0, offset: t.y0, factor: -t.k, log: false },
          looks,
          version: table.version,
        },
      };
    };
    const whole = points(0, rows.length);
    const parts = selected ? [points(0, dimmed, true), points(dimmed, rows.length)] : [whole];
    // Where the points in the room are, in drawing order: many are left to the GPU, which places every one.
    const drawn = placeCloud(whole, bounds);
    const clouded = frame.clouds && rows.length > CLOUD_POINTS;
    const geometry = clouded
      ? parts
      : selected
        ? parts.map((part) => placeCloud(part, bounds))
        : [drawn];
    const result = this.#result(geometry, drawn, frame, ringWidth / 2);
    return { ...result, omissions: () => order.tally.list() };
  }

  /** Radii by row, with a `size` field: NaN without a size. */
  #radii(): Float64Array | undefined {
    if (this.#sizeField === undefined) return undefined;
    const { table } = this;
    if (this.#sized?.version !== table.version) {
      const sizes = table.numbers(this.#sizeField as never);
      const radiusOf = this.#radiusScale(this.#sizeField);
      const radii = new Float64Array(table.length);
      for (let row = 0; row < radii.length; row++) radii[row] = radiusOf(sizes[row]!);
      this.#sized = { version: table.version, radii };
    }
    return this.#sized.radii;
  }

  /**
   * The points to draw wherever they are, in drawing order, and what is
   * left out: kept for each panel's rows while only the view changes.
   */
  #ordered(frame: MapFrame, groups: readonly PointGroup[], keep: boolean): Ordered {
    const { spec, table } = this;
    const { key: projected, xs } = this.#project(frame.plan);
    const key = `${projected} ${keep} ${JSON.stringify(groups.map(({ category }) => category))}`;
    const of = frame.rows ?? this;
    const kept = this.#orders.get(of);
    if (kept?.key === key) return kept;
    const lost = this.#lost(frame.rows, frame.plan.clipper.limit, keep);
    // With a number `color` but no color value at all, no point has one to draw.
    const drawable =
      this.#toneField === undefined ||
      (spec.colorDomain ?? toneExtent(table, this.#toneField, spec.colorType)) !== undefined;
    const radii = this.#radii();
    // Each group's rows, a facet panel's of its own only.
    const series = spec.series === undefined ? undefined : table.categories(spec.series as never);
    const split = series && rowsByCode(series.codes, series.dictionary.length, frame.rows, true);
    const rows = new Uint32Array(frame.rows?.length ?? table.length);
    let count = 0;
    for (const { code } of groups) {
      const own = split ? split.at(code)! : frame.rows;
      for (let i = 0; i < (own?.length ?? table.length); i++) {
        const row = own ? own[i]! : i;
        // Points off the room are out of view, not left out.
        if (lost.counts(row) || !drawable || Number.isNaN(xs[row]!)) continue;
        if (!radii || radii[row]! > 0) rows[count++] = row;
      }
    }
    const drawn = rows.slice(0, count);
    // Largest first across every series, so smaller points stay visible on top.
    if (radii) drawn.sort((a, b) => radii[b]! - radii[a]! || a - b);
    const order: Ordered = { key, rows: drawn, tally: lost.tally };
    this.#orders.set(of, order);
    return order;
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
    drawn: PointGeometry,
    frame: MapFrame,
    ring: number,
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
    const { coords, count } = drawn;
    const rows = drawn.rows!;
    const radiusOf = (point: number) => drawn.radii?.[point] ?? drawn.radius;
    // The rows drawn, ascending: the order the keyboard reads; and where each is in drawing order.
    let order: { reading: Uint32Array; places: Uint32Array } | undefined;
    const ordered = () => {
      if (order) return order;
      const byRow = new Uint32Array(table.length);
      for (let i = 0; i < count; i++) byRow[rows[i]!] = i;
      const reading = rows.slice(0, count).sort();
      order = { reading, places: reading.map((row) => byRow[row]!) };
      return order;
    };
    /** The point at a place in reading order. */
    const pointAt = (index: number) => ordered().places[index]!;
    /** Where a row is in reading order; -1 for one not drawn. */
    const readAt = (row: number) => {
      const { reading } = ordered();
      const index = lowerBound(reading, row);
      return reading[index] === row ? index : -1;
    };
    const itemOf = (point: number): LayoutItem => {
      const row = rows[point]!;
      const parts: string[] = [];
      if (sizes) parts.push(size(sizes[row]!));
      if (tones)
        parts.push(sizes ? `${label(spec.color!)} ${tone(tones[row]!)}` : tone(tones[row]!));
      if (parts.length === 0) parts.push(coordinates(lon[row]!, lat[row]!, locale));
      const [px, py] = [coords[point * 2]!, coords[point * 2 + 1]!];
      return {
        key: JSON.stringify([id, row]),
        label: nameOf(row),
        color: drawn.colors?.palette[drawn.colors.index[point]!] ?? drawn.fill,
        value: sizes ? sizes[row]! : tones ? tones[row]! : Number.NaN,
        text: parts.join(", "),
        px,
        py,
        outline: symbolPath("circle", px, py, radiusOf(point) + 1.5),
        measure,
        row,
      };
    };
    let find: ((x: number, y: number) => number) | undefined;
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
      return typeof row === "number" && readAt(row) >= 0 ? row : undefined;
    };
    return {
      geometry,
      itemBounds(index) {
        const point = pointAt(index);
        const [x, y] = [coords[point * 2]!, coords[point * 2 + 1]!];
        const r = radiusOf(point) + visibleRing;
        const box = glyphBox(x, y, r, bounds);
        return box ? { kind: "point", box } : undefined;
      },
      *paints(): Iterable<ItemPaint> {
        // Each highlighted part keeps its drawing order, after its own geometry.
        for (const after of geometry)
          for (let i = 0; i < after.count; i++) {
            const row = after.rows![i]!;
            const fill = after.colors?.palette[after.colors.index[i]!] ?? after.fill;
            // A ramp's clear end fills its points still: they have a value to read.
            const filled =
              after.fillOpacity > 0 && ((!!tones && !!after.colors) || !isClearColor(fill));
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
        find ??= pointFinder(drawn, radiusOf, REACH + ring, bounds);
        const point = find(px, py);
        return point < 0 ? undefined : itemOf(point);
      },
      count,
      item: (index) => itemOf(pointAt(index)),
      indexOf(key) {
        const row = rowOf(key);
        return row === undefined ? -1 : readAt(row);
      },
      rowsOf(key, of) {
        const row = of === table ? rowOf(key) : undefined;
        return row === undefined ? undefined : [row];
      },
      // A point is in a lasso when its center is; points not drawn are not selected.
      lassoed(polygon, of, shows) {
        if (of !== table) return undefined;
        const found: number[] = [];
        for (let i = 0; i < count; i++) {
          const [px, py] = [coords[i * 2]!, coords[i * 2 + 1]!];
          if (insidePolygon(polygon, px, py) && shows(px, py)) found.push(rows[i]!);
        }
        return found;
      },
      summary: () => {
        if (count === 0) return "Map with no points to show.";
        let text = `${plural(count, "point", "points")} on the map`;
        if (sizes) {
          const { reading } = ordered();
          let largest = reading[0]!;
          for (const row of reading) if (sizes[row]! > sizes[largest]!) largest = row;
          text += ` sized by ${label(this.#sizeField!)}; largest ${nameOf(largest)} (${size(sizes[largest]!)})`;
        }
        return `${text}.`;
      },
    };
  }
}

/** Points in drawing order with those `selected` last, over the others, `dimmed` of them: kept with the order. */
function lifted(order: Ordered, selected: Uint8Array) {
  if (order.lifted?.selected !== selected) {
    const { rows } = order;
    const off = rows.filter((row) => selected[row] !== 1);
    const all = new Uint32Array(rows.length);
    all.set(off);
    all.set(
      rows.filter((row) => selected[row] === 1),
      off.length,
    );
    order.lifted = { selected, rows: all, dimmed: off.length };
  }
  return order.lifted;
}

/** Finds the last-drawn point whose disc, widened by `reach`, holds a position. */
function pointFinder(
  { coords, count, radius: largest }: PointGeometry,
  radiusOf: (point: number) => number,
  reach: number,
  bounds: Rect,
): (x: number, y: number) => number {
  const grid = new ScreenGrid(bounds, count, (filer) => {
    for (let i = 0; i < count; i++) {
      const [x, y] = [coords[i * 2]!, coords[i * 2 + 1]!];
      filer.box(i, x, y, x, y);
    }
  });
  return (x, y) => {
    let found = -1;
    grid.near(x, y, largest + reach, (i) => {
      if (i <= found) return;
      const d = Math.hypot(coords[i * 2]! - x, coords[i * 2 + 1]! - y);
      if (d <= radiusOf(i) + reach) found = i;
    });
    return found;
  };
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
export function geopoint<D extends TableData>(
  data: D,
  options: GeoPointOptions<SchemaIn<D>>,
): TableMark<Frozen<GeoPointSpec>, SchemaIn<D>> {
  // A radius or a size, as the options' types allow; the mark refuses both from others.
  return tableMark(GeoPointMark, "geopoint", GEOPOINT_NAMES, data, options, settlePairs);
}
