// Points of a 3D chart at (x, y, z): one disc each, in the chart's faces,
// so they are drawn in depth order with the chart's other layers. Rows are
// read once per scene in row order, so the drawn rows are the reading order
// and need no sort.

import { indexIn } from "../data/bisect.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, NumericField, Schema, Table } from "../data/table.ts";
import { symbolPath } from "../draw/symbols.ts";
import { formatNumber } from "../format/format.ts";
import { ScreenGrid } from "../lod/screen-grid.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import { POINT3D_NAMES } from "../options/names.ts";
import { isOpaqueColor } from "../scale/color.ts";
import { checkRampOptions, rampScale, type SequentialScale } from "../scale/ramp.ts";
import type { PointBatch3D } from "../scene/scene.ts";
import type { ColorType, Frozen, Point3DSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { View } from "../three/camera.ts";
import { settlePairs, tableMark } from "./build.ts";
import { pointColor } from "./colored.ts";
import type { CssColor, ItemKeyed } from "./encoding.ts";
import { groupKey, RowsLayer3D } from "./layer3d.ts";
import { type LayoutItem, ownOr, withSeries } from "./layout-mark.ts";
import { legendParts } from "./legend-parts.ts";
import {
  type ColorRamp,
  type GlyphKey,
  type LegendScale,
  requireField,
  type TableMark,
} from "./mark.ts";
import {
  axesKey,
  type FaceFrame3D,
  type Frame3D,
  type Hit3D,
  type Items3D,
  identityIn,
  inBox,
  inFront,
  PerChart,
  type Placed3D,
} from "./plot3d.ts";
import { scaleRamp } from "./ramp-legend.ts";
import { toneExtent } from "./rows.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

export interface Point3DOptions<S extends Schema> extends ItemKeyed<S> {
  /** Number or time fields: each point's position; z is vertical. */
  x: NumericField<S>;
  y: NumericField<S>;
  z: NumericField<S>;
  /** A category field: a series per value; by default a category `color`, and `false` for none. */
  series?: CategoryField<S> | false;
  /** Category field naming each point, for tooltips and keyboard reading. */
  labelField?: CategoryField<S>;
  /** Radius in pixels; default 3.5. */
  radius?: number;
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
  /** Default 1. */
  fillOpacity?: number;
  /** Legend and tooltip name of points without `series`. */
  label?: string;
  /** Fields of the row tooltips show besides the mark's values, such as counts that are not plotted. */
  tooltip?: MarkTooltip<S>;
  /** The subplot whose 3D box this layer shares. */
  panel?: string;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
}

const RADIUS = 3.5;
/** Radius of the circles in the legend and the color key. */
const LEGEND_RADIUS = 4.5;
/** Pointer reach past a point's edge, in pixels, as on the CPU (three/faces.ts). */
const REACH = 3;

/** The rows a layer draws, in row order, for one chart's axes and series shown. */
interface Reading {
  key: string;
  rows: Uint32Array;
  count: number;
}

/** Where the rows drawn are on screen for one view, for the pointer when a GPU painter draws them. */
interface Screen {
  view: View;
  reading: Reading;
  x: Float32Array;
  y: Float32Array;
  depth: Float32Array;
  grid: ScreenGrid;
}

const readings = new PerChart<Reading>();
const screens = new PerChart<Screen>();

export class Point3DMark extends RowsLayer3D<Point3DSpec & { readonly series?: string }> {
  /** Each row's color index for GPU painters, for the table version, shown series, and colors in `key`. */
  #cloudStyle: { key: string; style: Uint8Array } | undefined;
  /** A number `color`, colored on a continuous scale. */
  readonly #toneField: string | undefined;
  /** The fill of every point: `fill`, or a color `color` gives. */
  readonly #fill: string | undefined;
  /** Each point's radius, in pixels. */
  readonly radius: number;

  constructor(input: Point3DSpec, table: Table) {
    // A category color names the series, as on points along axes.
    super(withSeries(input, table), table, "Points");
    const { spec } = this;
    if (spec.labelField !== undefined)
      requireField(table, spec.labelField, ["category"], "point3d labelField");
    const color = pointColor(spec, table, "3D points");
    this.#toneField = color.tone;
    this.#fill = color.fill;
    checkRampOptions(spec);
    this.radius = spec.radius ?? RADIUS;
    if (spec.radius !== undefined && !(spec.radius > 0 && Number.isFinite(spec.radius)))
      throw new RangeError(
        `point3d radius: expected a positive number of pixels; received ${spec.radius}`,
      );
    if (spec.fillOpacity !== undefined && !(spec.fillOpacity >= 0 && spec.fillOpacity <= 1))
      throw new RangeError(
        `point3d fillOpacity: expected a number from 0 to 1; received ${spec.fillOpacity}`,
      );
  }

  #scale(theme: Theme, paint: PaintReader): SequentialScale | undefined {
    const { spec } = this;
    if (this.#toneField === undefined) return undefined;
    const domain = spec.colorDomain ?? toneExtent(this.table, this.#toneField, spec.colorType);
    return rampScale(spec, domain, theme, paint);
  }

  /** The values of a number `color`. */
  #tones() {
    return this.#toneField === undefined ? undefined : this.table.numbers(this.#toneField);
  }

  legend(
    id: string | number,
    color: (key: string) => string,
    theme: Theme,
    paint: PaintReader,
  ): LegendEntry[] {
    const glyph = symbolPath("circle", 0, 0, LEGEND_RADIUS);
    const muted = this.#toneField !== undefined;
    return this.groups().map(({ label, category }) => {
      const key = groupKey(id, category);
      const fill = ownOr(muted ? theme.muted : this.#fill, color(key), paint, "point3d fill");
      return { key, label, color: fill, glyph };
    });
  }

  /** What guides name of it: its groups (of a series field, or all its points), and its color ramp of a number `color`. */
  get legendScales(): readonly LegendScale[] {
    const scales: LegendScale[] = ["series"];
    if (this.#toneField !== undefined) scales.push("ramp");
    return scales;
  }

  /** Its scales' legends, which guides naming the mark show. */
  legends(theme: Theme, locale: string | undefined, paint: PaintReader): LegendPart[] {
    return legendParts(...this.scales(theme, locale, paint));
  }

  scales(theme: Theme, _locale: unknown, paint: PaintReader): [ColorRamp[], GlyphKey[]] {
    const scale = this.#scale(theme, paint);
    return [scale ? [scaleRamp(scale, this.spec.color!)] : [], []];
  }

  /**
   * The points for a GPU painter: each row's color as an index into a
   * palette of the series' colors or the ramp's, 255 for rows not drawn.
   * Translucent points need drawing in order, so they have no batch.
   */
  batch(frame: Frame3D): PointBatch3D | undefined {
    const { spec, table } = this;
    if ((spec.fillOpacity ?? 1) < 1) return undefined;
    const { theme, paint, id } = frame;
    const scale = this.#scale(theme, paint);
    const fills = this.groups().map((group) =>
      ownOr(this.#fill, frame.color(groupKey(id, group.category)), paint, "point3d fill"),
    );
    const palette = this.#toneField === undefined ? fills : (scale?.colors() ?? []);
    if (palette.length > 255 || !palette.every(isOpaqueColor)) return undefined;
    // Rows' colors are indices, which the colors themselves do not change.
    const key = `${this.shownKey(frame)}|${palette.length}`;
    let style = this.#cloudStyle?.key === key ? this.#cloudStyle.style : undefined;
    if (!style) {
      style = new Uint8Array(table.length).fill(255);
      const groupOf = this.shownGroups(frame);
      const codes = this.categories()?.codes;
      const tones = this.#tones();
      for (let row = 0; row < table.length; row++) {
        const code = codes ? codes[row]! : 0;
        const g = code >= 0 ? groupOf[code]! : -1;
        if (g < 0) continue;
        if (!tones) style[row] = g;
        else if (scale) {
          const tone = scale.index(tones[row]!);
          if (tone >= 0) style[row] = tone;
        }
      }
      this.#cloudStyle = { key, style };
    }
    const [x, y, z] = this.columns();
    return {
      kind: "points",
      x,
      y,
      z,
      version: table.version,
      style,
      palette,
      radius: this.radius,
    };
  }

  /**
   * The rows drawn, in row order: of series shown, with a color, and inside
   * the box. Found once per chart for its axes, the table version, and the
   * series shown, so turning the camera finds nothing again.
   */
  #reading(frame: Frame3D): Reading {
    const key = `${this.shownKey(frame)}|${axesKey(frame.axes)}`;
    const held = readings.get(frame);
    if (held?.key === key) return held;
    const groupOf = this.shownGroups(frame);
    const n = this.table.length;
    const [xs, ys, zs] = this.columns();
    const codes = this.categories()?.codes;
    // Points colored by a field need a value to color by: above zero, on a log ramp.
    const tones = this.#tones();
    const least = this.spec.colorType === "log" ? 0 : -Infinity;
    const rows = held && held.rows.length >= n ? held.rows : new Uint32Array(Math.ceil(n * 1.25));
    const [ax, ay, az] = frame.axes;
    let count = 0;
    for (let row = 0; row < n; row++) {
      const code = codes ? codes[row]! : 0;
      if (code < 0 || groupOf[code]! < 0) continue;
      if (tones && !(tones[row]! > least && tones[row]! < Infinity)) continue;
      // Points outside the box (or without a place on it) are not drawn.
      if (!inBox(ax.place(xs[row]!), ay.place(ys[row]!), az.place(zs[row]!))) continue;
      rows[count++] = row;
    }
    return readings.set(frame, { key, rows, count });
  }

  /**
   * The point a GPU painter shows nearest the eye within reach of (px, py):
   * the drawn rows are projected and filed on screen once per view.
   */
  pick(frame: Frame3D, px: number, py: number): Hit3D | undefined {
    const { view, axes, bounds } = frame;
    const reading = this.#reading(frame);
    let screen = screens.get(frame);
    if (!screen || screen.reading !== reading || !screen.view.same(view)) {
      const { rows, count } = reading;
      const [xs, ys, zs] = this.columns();
      const [ax, ay, az] = axes;
      const x = new Float32Array(count);
      const y = new Float32Array(count);
      const depth = new Float32Array(count);
      const out = new Float64Array(2);
      for (let i = 0; i < count; i++) {
        const row = rows[i]!;
        depth[i] = view.project(ax.place(xs[row]!), ay.place(ys[row]!), az.place(zs[row]!), out, 0);
        x[i] = out[0]!;
        y[i] = out[1]!;
      }
      const grid = new ScreenGrid(bounds, count, (filer) => {
        for (let i = 0; i < count; i++) filer.box(i, x[i]!, y[i]!, x[i]!, y[i]!);
      });
      screen = screens.set(frame, { view, reading, x, y, depth, grid });
    }
    const { x, y, depth } = screen;
    const reach = this.radius + REACH;
    let best = -1;
    screen.grid.near(px, py, reach, (i) => {
      const dx = x[i]! - px;
      const dy = y[i]! - py;
      if (dx * dx + dy * dy > reach * reach) return;
      // At one depth the later row shows, as the painter draws it.
      if (best < 0 || inFront(depth[i]!, i > best, depth[best]!, view.distance)) best = i;
    });
    return best < 0 ? undefined : { item: this.items(frame).item(best), depth: depth[best]! };
  }

  items(frame: Frame3D): Items3D {
    const { spec, table } = this;
    const { axes, view, id, theme, paint } = frame;
    const { rows, count } = this.#reading(frame);
    const [xs, ys] = this.columns();
    const names =
      spec.labelField === undefined ? undefined : table.categories(spec.labelField as never);
    const series = this.categories();
    const tones = this.#tones();
    const scale = this.#scale(theme, paint);
    const offset = table.rowOffset;
    const { radius } = this;
    const out = new Float64Array(2);
    const category = (column: typeof names, row: number) => {
      const code = column ? column.codes[row]! : -1;
      return code >= 0 ? column!.dictionary[code]! : undefined;
    };
    // Names as the fields' displays write them, where the chart has any.
    const fieldText = frame.features?.fields?.items(table);
    const [nameText, groupText] = [spec.labelField, spec.series].map((field) =>
      field === undefined ? undefined : fieldText?.value(field),
    );
    const placeAt = this.placeReader(frame);
    const item = (i: number): LayoutItem => {
      const row = rows[i]!;
      const { z, text, values } = placeAt(row);
      if (tones) {
        text.push(`${spec.color} ${formatNumber(tones[row]!, frame.locale)}`);
        values[spec.color!] = tones[row]!;
      }
      const name = category(names, row);
      const group = category(series, row);
      if (name !== undefined) values[spec.labelField!] = name;
      if (group !== undefined) values[spec.series!] = group;
      view.project(axes[0].place(xs[row]!), axes[1].place(ys[row]!), axes[2].place(z), out, 0);
      const [px, py] = [Math.fround(out[0]!), Math.fround(out[1]!)];
      return {
        key: JSON.stringify([id, table.identity(row)]),
        label:
          (name !== undefined ? (nameText?.(name) ?? name) : undefined) ??
          (group !== undefined ? (groupText?.(group) ?? group) : undefined) ??
          `${spec.label ?? "Point"} ${offset + row + 1}`,
        color:
          tones && scale
            ? scale.color(tones[row]!)
            : ownOr(this.#fill, frame.color(groupKey(id, group)), paint, "point3d fill"),
        value: z,
        text: text.join(", "),
        px,
        py,
        outline: symbolPath("circle", px, py, radius + 2),
        measure: this.measure,
        values,
        row,
      };
    };
    return {
      count,
      item,
      indexOf(key) {
        const identity = identityIn(key, id);
        return identity === undefined
          ? -1
          : indexIn(rows, table.positionOf(identity, table.generation), count);
      },
      summary: () => {
        if (count === 0) return "3D chart with no points to show.";
        const groups = series
          ? new Set(Array.from(rows.subarray(0, count), (row) => series.codes[row])).size
          : 1;
        const what = `${count} ${count === 1 ? "point" : "points"}${series ? ` in ${groups} series` : ""}`;
        const colored = tones ? `, colored by ${spec.color}` : "";
        return `${what} at ${this.fields.join(", ")}${colored}.`;
      },
    };
  }

  place(frame: FaceFrame3D): Placed3D {
    const { view, axes, faces, rank, theme, paint, id } = frame;
    const { spec } = this;
    const { rows, count } = this.#reading(frame);
    const [xs, ys, zs] = this.columns();
    const { radius } = this;
    const opacity = spec.fillOpacity ?? 1;
    // Each series' style, or with `color` each ramp entry's or palette color's.
    const scale = this.#scale(theme, paint);
    const tones = this.#tones();
    const ramp = scale && tones ? scale.colors() : undefined;
    const rampStyles = ramp && new Int32Array(ramp.length).fill(-1);
    const series = this.categories();
    const codes = series?.codes;
    // Each series code's style (the code 0 stands for every row without `series`).
    const styleOfCode = new Int32Array(series ? series.dictionary.length : 1).fill(-1);
    if (!ramp)
      for (const group of this.groups()) {
        const fill = ownOr(
          this.#fill,
          frame.color(groupKey(id, group.category)),
          paint,
          "point3d fill",
        );
        styleOfCode[Math.max(0, group.code)] = faces.styleOf(fill, opacity, radius);
      }
    const out = new Float64Array(2);
    const [ax, ay, az] = axes;
    for (let i = 0; i < count; i++) {
      const row = rows[i]!;
      let style: number;
      if (ramp) {
        const tone = scale!.index(tones![row]!);
        style = rampStyles![tone]!;
        if (style < 0) {
          style = faces.styleOf(ramp[tone]!, opacity, radius);
          rampStyles![tone] = style;
        }
      } else style = styleOfCode[codes ? codes[row]! : 0]!;
      const u = ax.place(xs[row]!);
      const v = ay.place(ys[row]!);
      const w = az.place(zs[row]!);
      const depth = view.project(u, v, w, out, 0);
      faces.begin();
      faces.corner(faces.vertex(out[0]!, out[1]!, depth));
      faces.face(style, rank ? rank.key(u, v, w) : 0, depth, row);
    }
    let items: Items3D | undefined;
    return {
      itemOfFace: (row) => {
        const at = indexIn(rows, row, count);
        if (at < 0) return undefined;
        items ??= this.items(frame);
        return items.item(at);
      },
    };
  }
}

/**
 * Points in a 3D chart at the number or time fields `x`, `y`, and `z` (z is
 * vertical), colored by series or by a number field as `point` marks are.
 *
 * ```ts
 * point3d(iris, { x: "sepalLength", y: "sepalWidth", z: "petalLength", series: "species" })
 * ```
 */
export function point3d<D extends TableData>(
  data: D,
  options: Point3DOptions<SchemaIn<D>>,
): TableMark<Frozen<Point3DSpec>, SchemaIn<D>> {
  return tableMark(Point3DMark, "point3d", POINT3D_NAMES, data, options, settlePairs);
}
