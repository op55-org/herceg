// Regions of a map: each row's shape from a geometry field, filled by a
// number field on a continuous scale (a choropleth), by a category field
// with a palette color per value, or with one fill.

import type { FieldKind } from "../data/column.ts";
import { heldCodes } from "../data/held-codes.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, GeometryField, NumberField, Schema, Table } from "../data/table.ts";
import { movedPolygonPath, roomPolygonPath } from "../draw/polygons.ts";
import { regionsDrawing } from "../draw/regions.ts";
import type { ChartFields } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import type { GeoExtent, PixelShape } from "../geo/project.ts";
import { emptyExtent, extendExtent, joinExtent } from "../geo/project.ts";
import { anchorOf, ShapeIndex, showsIn, visibleAnchor } from "../geo/shape-index.ts";
import { boxOfCodes, pixelShape, planeAnchor, planeBoxOf } from "../geo/shapes.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import { Tally } from "../model/omissions.ts";
import { GEOSHAPE_NAMES } from "../options/names.ts";
import { isClearColor } from "../scale/color.ts";
import { checkRampOptions, rampScale, type SequentialScale } from "../scale/ramp.ts";
import type { PolygonGeometry, ShapeTransform } from "../scene/scene.ts";
import type { ColorType, Frozen, GeoShapeSpec } from "../spec/spec.ts";
import { type PaintReader, surface, type Theme } from "../theme.ts";
import { settlePairs, tableMark } from "./build.ts";
import { dataOptions } from "./data-options.ts";
import type { ItemKeyed } from "./encoding.ts";
import type { GeoLayer, MapFrame } from "./geo.ts";
import { GeoLayerMark } from "./geo-layer.ts";
import {
  type ItemPaint,
  type ItemSources,
  type LayoutItem,
  type LayoutResult,
  memberKeys,
  RowsCache,
} from "./layout-mark.ts";
import { legendParts } from "./legend-parts.ts";
import {
  type ColorRamp,
  DIM,
  type GlyphKey,
  type LegendScale,
  painted,
  requireField,
  type TableMark,
} from "./mark.ts";
import { insidePolygon } from "./polygon.ts";
import { scaleRamp } from "./ramp-legend.ts";
import { toneExtent } from "./rows.ts";
import { cut, inside } from "./shapes.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

export interface GeoShapeOptions<S extends Schema> extends ItemKeyed<S> {
  /** False leaves this layer out of inspection and SVG titles. */
  inspect?: boolean;
  /** The geometry field; the table's only one by default. */
  geometry?: GeometryField<S>;
  /** Category field naming each region, for tooltips, keyboard reading, and the summary. */
  labelField?: CategoryField<S>;
  /**
   * A number field colored on a continuous scale (a choropleth, with a
   * color legend), or a category field with a palette color per value
   * (with a legend whose entries gray their regions out).
   */
  color?: NumberField<S> | CategoryField<S>;
  /**
   * Colors for a number `color`, low to high, such as an imported scheme
   * (`viridis`, `rdbu`, ...). Defaults to the theme's sequential ramp, or
   * its diverging one with a midpoint.
   */
  colors?: readonly string[];
  /** The values at the ends of the color ramp; the field's extent by default. */
  colorDomain?: readonly [number, number];
  /** The value at the ramp's middle, for diverging ramps. */
  colorMidpoint?: number;
  /**
   * How the ramp places values: in proportion ("linear", the default), or
   * by their logarithm ("log"), which draws regions above zero only and by
   * default spans their values.
   */
  colorType?: ColorType;
  /** The fill without `color`, and of regions without a value; the theme's grid color by default. */
  fill?: string;
  /** Default 1. */
  fillOpacity?: number;
  /** Border color; the chart's background by default. */
  stroke?: string;
  /** Border width in pixels; default 0.75, 0 for none. */
  strokeWidth?: number;
  /** What the regions are, in tooltips without `color`. */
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

const STROKE_WIDTH = 0.75;
/** Categories a summary lists before saying how many more there are. */
const LISTED = 8;

/**
 * One draw's regions: the rows drawn, in order, their shapes as projected,
 * and the index of each one's fill.
 */
interface Drawn {
  rows: number[];
  shapes: PixelShape[];
  colorIndex: Uint32Array;
}

/** Pixels of rounding a shape drawn may reach past its plane box, which holds its curved edges. */
const CURVE_REACH = 2;

export class GeoShapeMark extends GeoLayerMark<GeoShapeSpec> implements GeoLayer {
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources | undefined;
  readonly reach: number;
  /** The geometry field. */
  readonly field: string;
  /** How `color` colors regions: by number, by category, or not at all. */
  readonly #colorKind: FieldKind | undefined;
  /** Where on the globe its regions lie, read point by point. */
  #extents = new RowsCache<GeoExtent>();

  constructor(input: GeoShapeSpec, table: Table) {
    super(input, table);
    const { spec } = this;
    const geometries = table.fields().filter((field) => table.kind(field) === "geometry");
    const field = spec.geometry ?? (geometries.length === 1 ? geometries[0] : undefined);
    if (field === undefined)
      throw new Error(
        geometries.length === 0
          ? "geoshape geometry: the table has no geometry field; make one with fromGeoJSON or geometry"
          : `geoshape geometry: missing; name one of ${geometries.map((f) => `"${f}"`).join(", ")}`,
      );
    requireField(table, field, ["geometry"], "geoshape geometry");
    if (spec.labelField !== undefined)
      requireField(table, spec.labelField, ["category"], "geoshape labelField");
    if (spec.color !== undefined)
      requireField(table, spec.color, ["number", "category"], "geoshape color");
    this.#colorKind = spec.color === undefined ? undefined : table.kind(spec.color);
    const numeric = this.#colorKind === "number";
    if (
      !numeric &&
      (spec.colors ||
        spec.colorDomain ||
        spec.colorMidpoint !== undefined ||
        spec.colorType !== undefined)
    )
      throw new Error(
        "geoshape colors: colors, colorDomain, colorMidpoint, and colorType need a number color field; drop them",
      );
    checkRampOptions(spec);
    if (spec.fillOpacity !== undefined && !(spec.fillOpacity >= 0 && spec.fillOpacity <= 1))
      throw new RangeError(
        `geoshape fillOpacity: expected a number from 0 to 1; received ${spec.fillOpacity}`,
      );
    const width = spec.strokeWidth ?? STROKE_WIDTH;
    if (!(width >= 0 && Number.isFinite(width)))
      throw new RangeError(`geoshape strokeWidth: expected 0 or more pixels; received ${width}`);
    this.field = field;
    this.measure = spec.color ?? spec.label ?? "Region";
    this.measureField = spec.color;
    // Regions of a category color stand for its values, as series of it do.
    this.identity =
      this.#colorKind === "category"
        ? { field: spec.color!, ...memberKeys("category") }
        : undefined;
    this.reach = width / 2;
  }

  /** The continuous scale of a number `color`, with the current data. */
  #scale(theme: Theme, paint: PaintReader): SequentialScale | undefined {
    const { spec } = this;
    if (this.#colorKind !== "number") return undefined;
    const domain = spec.colorDomain ?? toneExtent(this.table, spec.color!, spec.colorType);
    return rampScale(spec, domain, theme, paint);
  }

  /** The categories of a category `color` that rows hold, in dictionary order. */
  #categories(): string[] {
    if (this.#colorKind !== "category") return [];
    const { codes, dictionary } = this.table.categories(this.spec.color as never);
    return heldCodes(codes, dictionary.length).map((code) => dictionary[code]!);
  }

  legend(id: string | number, color: (key: string) => string): LegendEntry[] {
    return this.#categories().map((category) => {
      const key = categoryKey(id, category);
      return { key, label: category, color: color(key) };
    });
  }

  /**
   * What guides name of it: its regions' categories of a category `color`,
   * or its color ramp of a number one, which a colorbar shows once it has values.
   */
  get legendScales(): readonly LegendScale[] {
    return this.#colorKind === "number" ? ["ramp"] : this.identity ? ["series"] : [];
  }

  /** Its color ramp's legend, which guides naming the layer show. */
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
    _locale: unknown,
    paint: PaintReader,
    fields?: ChartFields,
  ): [ColorRamp[], GlyphKey[]] {
    const scale = this.#scale(theme, paint);
    if (!scale) return [[], []];
    // Titled by its field's label, its values in its format.
    const field = fields?.of(this.table, this.spec.color!);
    return [[scaleRamp(scale, field?.label ?? this.spec.color!, field)], []];
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.#extents = last.#extents;
  }

  extent(into: GeoExtent, rows?: Uint32Array): void {
    joinExtent(
      into,
      this.#extents.get(this.table, rows, () => this.#extentOf(rows)),
    );
  }

  #extentOf(rows: Uint32Array | undefined): GeoExtent {
    const into = emptyExtent();
    const { codes, set } = this.table.geometries(this.field);
    const { coordinates, ringOffsets, polygonOffsets, geometryOffsets } = set;
    const seen = new Uint8Array(geometryOffsets.length - 1);
    for (const g of codesOf(codes, rows)) {
      if (g < 0 || seen[g]) continue;
      seen[g] = 1;
      const first = ringOffsets[polygonOffsets[geometryOffsets[g]!]!]!;
      const last = ringOffsets[polygonOffsets[geometryOffsets[g + 1]!]!]!;
      for (let i = first; i < last; i++)
        extendExtent(into, coordinates[i * 2]!, coordinates[i * 2 + 1]!);
    }
    return into;
  }

  box(plan: MapFrame["plan"], rows?: Uint32Array): Float64Array | undefined {
    const { codes, set } = this.table.geometries(this.field);
    return boxOfCodes(set, codesOf(codes, rows), plan);
  }

  place(frame: MapFrame): LayoutResult {
    const { theme, paint, hidden, locale, plan, transform, projected, bounds } = frame;
    const id = frame.id;
    const { spec, table } = this;
    const { codes, set } = table.geometries(this.field);
    // A zoomed map projects at a level of its own, then moves and scales that.
    const scale = projected ? transform.k / projected.k : 1;
    const move: ShapeTransform | undefined = projected && {
      k: scale,
      x: transform.x0 - scale * projected.x0,
      y: transform.y0 - scale * projected.y0,
    };
    // The room and as far past it as borders show.
    const reached = {
      x: bounds.x - this.reach,
      y: bounds.y - this.reach,
      width: bounds.width + 2 * this.reach,
      height: bounds.height + 2 * this.reach,
    };
    // Shapes wholly outside the room are left out before projecting them.
    const margin = this.reach + CURVE_REACH;
    const [left, top] = [bounds.x - margin, bounds.y - margin];
    const [right, bottom] = [bounds.x + bounds.width + margin, bounds.y + bounds.height + margin];
    const noData = painted(paint, spec.fill, "geoshape fill") ?? theme.grid;
    const ramp = this.#scale(theme, paint);
    const values = this.#colorKind === "number" ? table.numbers(spec.color as never) : undefined;
    const categories =
      this.#colorKind === "category" ? table.categories(spec.color as never) : undefined;
    // Fill colors: the ramp's, or one per category, and the fill for no value.
    const colors: string[] = [noData];
    const tones = ramp && values ? ramp.colors() : undefined;
    if (tones) colors.push(...tones);
    const categoryColor = categories
      ? Int32Array.from(categories.dictionary, (category) => {
          const key = categoryKey(id, category);
          if (hidden.has(key)) return 0;
          colors.push(frame.color(key));
          return colors.length - 1;
        })
      : undefined;
    const drawn: Drawn = { rows: [], shapes: [], colorIndex: new Uint32Array(0) };
    const fills: number[] = [];
    // A log ramp draws regions above zero, and those without a value only
    // beside some: without a ramp it has none.
    const log = values && spec.colorType === "log";
    // What it leaves out (model/omissions.ts): rows without a shape (or of
    // one without coordinates), then on a log ramp those of a color at or
    // below zero, or without one where no region has a color. Regions cut
    // away or out of the room are out of view.
    let [noShape, noColor, nonPositive] = [0, 0, 0];
    const { geometryOffsets, polygonOffsets, ringOffsets } = set;
    const empty = (g: number) =>
      ringOffsets[polygonOffsets[geometryOffsets[g]!]!] ===
      ringOffsets[polygonOffsets[geometryOffsets[g + 1]!]!];
    // A facet panel's rows, or every row.
    const count = frame.rows?.length ?? codes.length;
    for (let at = 0; at < count; at++) {
      const row = frame.rows ? frame.rows[at]! : at;
      const g = codes[row]!;
      if (g < 0 || empty(g)) {
        noShape++;
        continue;
      }
      if (log && (Number.isFinite(values[row]!) ? !(values[row]! > 0) : !ramp)) {
        if (Number.isFinite(values[row]!)) nonPositive++;
        else noColor++;
        continue;
      }
      if (projected) {
        const [x0, y0, x1, y1] = planeBoxOf(set, g, plan);
        const { k } = transform;
        if (!(x0! <= x1!) || transform.x0 + k * x1! < left || transform.x0 + k * x0! > right)
          continue;
        if (transform.y0 - k * y0! < top || transform.y0 - k * y1! > bottom) continue;
      }
      const shape = pixelShape(set, g, plan, projected ?? transform);
      const { box } = shape;
      // Shapes cut away, or wholly outside the room, are neither drawn nor read.
      if (shape.rings.length < 2) continue;
      if (!projected) {
        if (box[2]! < bounds.x || box[0]! > bounds.x + bounds.width) continue;
        if (box[3]! < bounds.y || box[1]! > bounds.y + bounds.height) continue;
      }
      // Nor are those whose box reaches into the room but none of which does
      // (the room inside a hole, or between its polygons).
      const [k, dx, dy] = move ? [move.k, move.x, move.y] : [1, 0, 0];
      const within =
        dx + k * box[0]! >= bounds.x &&
        dx + k * box[2]! <= bounds.x + bounds.width &&
        dy + k * box[1]! >= bounds.y &&
        dy + k * box[3]! <= bounds.y + bounds.height;
      if (!within && !showsIn(shape, move, reached)) continue;
      let fill = 0;
      if (tones) {
        const index = ramp!.index(values![row]!);
        fill = index < 0 ? 0 : index + 1;
      } else if (categoryColor) {
        const code = categories!.codes[row]!;
        fill = code < 0 ? 0 : categoryColor[code]!;
      }
      drawn.rows.push(row);
      drawn.shapes.push(shape);
      fills.push(fill);
    }
    drawn.colorIndex = Uint32Array.from(fills);
    const geometry: PolygonGeometry = {
      kind: "polygons",
      draw: regionsDrawing,
      key: `geoshape-${JSON.stringify(id)}`,
      shapes: drawn.shapes,
      colors,
      colorIndex: drawn.colorIndex,
      fillOpacity: spec.fillOpacity ?? 1,
      stroke: painted(paint, spec.stroke, "geoshape stroke") ?? surface(theme),
      strokeWidth: spec.strokeWidth ?? STROKE_WIDTH,
      transform: move,
    };
    const selected = frame.selected?.(table);
    const names =
      spec.labelField === undefined ? undefined : table.categories(spec.labelField as never);
    // Names and values as their fields' displays write them, where the chart has any.
    const fieldText = frame.features?.fields?.items(table);
    const name = fieldText?.value(spec.labelField);
    const unvalued = frame.say("noData", "no data");
    const write = fieldText?.value(spec.color, undefined, unvalued);
    const nameOf = (row: number) => {
      const code = names ? names.codes[row]! : -1;
      const named = names?.dictionary[code];
      if (named !== undefined) return name?.(named) ?? named;
      // Missing: its display's missing text, where it gives one, else its place.
      const place = `${spec.label ?? "Region"} ${row + 1}`;
      return fieldText?.value(spec.labelField, undefined, place)?.(null) ?? place;
    };
    const format = (value: number) => formatNumber(value, locale);
    const field = this.measureField;
    const measure = field === undefined ? this.measure : (fieldText?.label(field) ?? this.measure);
    const item = (position: number): LayoutItem => {
      const row = drawn.rows[position]!;
      const shape = drawn.shapes[position]!;
      const value = values ? values[row]! : Number.NaN;
      let text = "";
      if (values) text = write?.(value) ?? (Number.isFinite(value) ? format(value) : unvalued);
      else if (categories) {
        const code = categories.codes[row]!;
        text =
          code < 0
            ? (write?.(null) ?? unvalued)
            : (write?.(categories.dictionary[code]!) ?? categories.dictionary[code]!);
      }
      const [ax, ay] = anchorOf(shape);
      let [px, py] = move ? [move.x + move.k * ax, move.y + move.k * ay] : [ax, ay];
      // A region shown in part has its tooltip in that part.
      if (!inside(bounds, px, py)) [px, py] = visibleAnchor(shape, move, bounds) ?? [px, py];
      return {
        key: JSON.stringify([id, row]),
        label: nameOf(row),
        color: colors[drawn.colorIndex[position]!]!,
        value: Number.isFinite(value) ? value : Number.NaN,
        text,
        px,
        py,
        outline: roomPolygonPath(shape, move, bounds),
        measure,
        row,
      };
    };
    let index: ShapeIndex | undefined;
    let lit: Uint8Array | undefined;
    let place: Map<number, number> | undefined;
    const positionOf = (key: string) => {
      let parts: unknown;
      try {
        parts = JSON.parse(key);
      } catch {
        return -1;
      }
      if (!Array.isArray(parts) || parts.length !== 2 || parts[0] !== id) return -1;
      place ??= new Map(drawn.rows.map((row, position) => [row, position]));
      return place.get(parts[1]) ?? -1;
    };
    const geometries = selected ? highlighted(geometry, drawn.rows, selected) : [geometry];
    return {
      omissions: () => {
        const tally = new Tally();
        tally.add("missing-value", "row", noShape, this.field);
        tally.add("missing-value", "row", noColor, spec.color);
        tally.add("non-positive-log", "row", nonPositive, spec.color);
        return tally.list();
      },
      geometry: geometries,
      itemBounds(index) {
        const [x0, y0, x1, y1] = drawn.shapes[index]!.box;
        const [k, dx, dy] = move ? [move.k, move.x, move.y] : [1, 0, 0];
        // Borders keep their width in pixels when the region is zoomed.
        const half = isClearColor(geometry.stroke) ? 0 : geometry.strokeWidth / 2;
        const box = cut(
          {
            x: dx + k * x0! - half,
            y: dy + k * y0! - half,
            width: k * (x1! - x0!) + 2 * half,
            height: k * (y1! - y0!) + 2 * half,
          },
          bounds,
        );
        return box ? { kind: "shape", box } : undefined;
      },
      *paints(): Iterable<ItemPaint> {
        for (const [g, after] of geometries.entries()) {
          const indices = selected
            ? drawn.rows.flatMap((row, i) => (selected[row] === g ? [i] : []))
            : undefined;
          for (const [i, shape] of after.shapes.entries()) {
            // A ramp's clear end fills its regions still: they have a value to read.
            const toned = tones && after.colorIndex[i]! > 0;
            const filled =
              after.fillOpacity > 0 &&
              (toned || !isClearColor(after.colors[after.colorIndex[i]!]!));
            const width =
              after.strokeOpacity === 0 || isClearColor(after.stroke) ? 0 : after.strokeWidth;
            if (!filled && !(width > 0)) continue;
            yield {
              index: indices?.[i] ?? i,
              d: movedPolygonPath(shape, move),
              filled,
              width,
              after,
              evenodd: true,
              round: true,
            };
          }
        }
      },
      itemAt(px, py) {
        // Zoomed shapes reach past the room, where they are not drawn.
        if (!(px >= bounds.x && px <= bounds.x + bounds.width)) return undefined;
        if (!(py >= bounds.y && py <= bounds.y + bounds.height)) return undefined;
        // Shapes are indexed where they were projected, before any move.
        const [k, dx, dy] = move ? [move.k, move.x, move.y] : [1, 0, 0];
        index ??= new ShapeIndex(drawn.shapes, {
          x: (bounds.x - dx) / k,
          y: (bounds.y - dy) / k,
          width: bounds.width / k,
          height: bounds.height / k,
        });
        // The selection highlighted is drawn above what it leaves out, and found first.
        lit ??= selected && Uint8Array.from(drawn.rows, (row) => selected[row]!);
        const found = index.find((px - dx) / k, (py - dy) / k, lit);
        return found < 0 ? undefined : item(found);
      },
      count: drawn.rows.length,
      item,
      indexOf: positionOf,
      summary: () => this.#summary(drawn, nameOf, values, categories, format, write, measure),
      rowsOf(key, of) {
        const position = of === table ? positionOf(key) : -1;
        return position < 0 ? undefined : [drawn.rows[position]!];
      },
      // A region is in a lasso when its anchor is: a point inside it, the
      // same at any zoom. Regions not drawn are not selected.
      lassoed(polygon, of, shows) {
        if (of !== table) return undefined;
        const { x0, y0, k } = transform;
        return drawn.rows.filter((row) => {
          const [x, y] = planeAnchor(set, codes[row]!, plan);
          const [px, py] = [x0 + k * x, y0 - k * y];
          return insidePolygon(polygon, px, py) && shows(px, py);
        });
      },
    };
  }

  #summary(
    drawn: Drawn,
    nameOf: (row: number) => string,
    values: ArrayLike<number> | undefined,
    categories: { codes: Int32Array; dictionary: readonly string[] } | undefined,
    plain: (value: number) => string,
    write: ((value: number | string) => string) | undefined,
    field: string,
  ): string {
    const count = drawn.rows.length;
    const regions = plural(count, "region", "regions");
    if (count === 0) return "Map with no regions to show.";
    // Values as the color field's display writes them, where it has one.
    const format = write ?? plain;
    if (values) {
      let low = -1;
      let high = -1;
      let missing = 0;
      for (const row of drawn.rows) {
        const v = values[row]!;
        if (!Number.isFinite(v)) {
          missing++;
          continue;
        }
        if (low < 0 || v < values[low]!) low = row;
        if (high < 0 || v > values[high]!) high = row;
      }
      if (low < 0) return `Map of ${regions}, none with a value of ${field}.`;
      let text = `Map of ${regions} colored by ${field}, from ${format(values[low]!)} (${nameOf(low)}) to ${format(values[high]!)} (${nameOf(high)}).`;
      if (missing > 0) text += ` ${plural(missing, "region has", "regions have")} no value.`;
      return text;
    }
    if (categories) {
      const counts = new Map<string, number>();
      let missing = 0;
      for (const row of drawn.rows) {
        const code = categories.codes[row]!;
        if (code < 0) missing++;
        else {
          const category = categories.dictionary[code]!;
          counts.set(category, (counts.get(category) ?? 0) + 1);
        }
      }
      // Counted by value, named as written: mappings rename, never merge.
      const listed = [...counts]
        .slice(0, LISTED)
        .map(([category, n]) => `${write?.(category) ?? category} ${n}`);
      if (counts.size > LISTED) listed.push(`${counts.size - LISTED} more`);
      let text = `Map of ${regions} colored by ${field}: ${listed.join(", ")}.`;
      if (missing > 0) text += ` ${plural(missing, "region has", "regions have")} no value.`;
      return text;
    }
    return `Map of ${regions}.`;
  }
}

/**
 * Regions with the selected rows' drawn as they are, over the others dimmed:
 * two geometries of the same shapes and colors, each holding its regions.
 */
function highlighted(
  geometry: PolygonGeometry,
  rows: readonly number[],
  selected: Uint8Array,
): PolygonGeometry[] {
  const part = (lit: boolean): PolygonGeometry => {
    const at = rows.flatMap((row, i) => (selected[row] === (lit ? 1 : 0) ? [i] : []));
    return {
      ...geometry,
      key: `${geometry.key}${lit ? "" : "-dimmed"}`,
      shapes: at.map((i) => geometry.shapes[i]!),
      colorIndex: Uint32Array.from(at, (i) => geometry.colorIndex[i]!),
      fillOpacity: geometry.fillOpacity * (lit ? 1 : DIM),
    };
  };
  return [part(false), part(true)];
}

/** The legend and color key of a category of a layer; objects, so no item key (an array) is the same. */
function categoryKey(id: string | number, category: string): string {
  return JSON.stringify({ mark: id, category });
}

/** The geometry codes of `rows` (all of them by default). */
function codesOf(codes: Int32Array, rows: Uint32Array | undefined): Int32Array {
  return rows ? Int32Array.from(rows, (row) => codes[row]!) : codes;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Regions of a map, from a table with a geometry field (see `fromGeoJSON`),
 * filled by `color`: a number field on a continuous scale, or a category
 * field with a palette color per value. The chart's `projection` places them.
 *
 * ```ts
 * geoshape(countries, { labelField: "name", color: "gdp" })
 * ```
 */
export function geoshape<D extends TableData>(
  data: D,
  options: GeoShapeOptions<SchemaIn<D>> = {},
): TableMark<Frozen<GeoShapeSpec>, SchemaIn<D>> {
  return tableMark(GeoShapeMark, "geoshape", GEOSHAPE_NAMES, data, options, settlePairs);
}
