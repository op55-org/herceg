// The markers of lines' and areas' series: a symbol at each observation
// drawn, in the series' look or its runs' looks, and in legends.

import { type SymbolName, symbolReach } from "../../draw/symbol-shapes.ts";
import type { SeriesSwatch } from "../../model/features.ts";
import type { GuideKit } from "../../model/guides.ts";
import type { Geometry, PointGeometry } from "../../scene/scene.ts";
import type { MarkerStyle } from "../../spec/encoding.ts";
import type { Series } from "../series.ts";
import { MARKER_RADIUS, markerDrawing, markerPath } from "./markers.ts";
import type { SeriesPaint, SeriesStyles } from "./series-styles.ts";

/**
 * The markers of a series at `coords` (x, y pairs, `count` of them): its
 * marker style over the mark's, in `color` unless they name their own.
 */
function markers(
  kit: GuideKit,
  key: string,
  coords: Float32Array,
  count: number,
  style: MarkerStyle,
  symbol: SymbolName,
  color: string,
  opacity: number,
): PointGeometry {
  const fillOpacity = (style.opacity ?? 1) * opacity;
  const stroke = style.stroke;
  return {
    kind: "point",
    draw: markerDrawing(kit),
    key: `${key}|markers`,
    of: key,
    fill: style.fill ?? color,
    fillOpacity,
    opaque: false,
    radius: style.radius ?? MARKER_RADIUS,
    symbol: style.symbol ?? symbol,
    coords,
    count,
    ring:
      stroke !== undefined || style.strokeWidth !== undefined
        ? { color: stroke ?? color, width: style.strokeWidth ?? 1, opacity: fillOpacity }
        : undefined,
  };
}

/**
 * The markers of a line's or an area's series: `style` over `symbol`, in
 * its color and `paint`, whose runs' looks (`styles`) they may take.
 */
export class SeriesMarkers {
  readonly #kit: GuideKit;
  readonly #styles: SeriesStyles;
  readonly #paint: SeriesPaint;
  readonly #style: MarkerStyle;
  readonly #symbol: SymbolName;
  /** The table's rows of each geometry's markers. */
  readonly #rows = new WeakMap<Geometry, ArrayLike<number>>();

  constructor(
    kit: GuideKit,
    styles: SeriesStyles,
    paint: SeriesPaint,
    style: MarkerStyle,
    symbol: SymbolName,
  ) {
    this.#kit = kit;
    this.#styles = styles;
    this.#paint = paint;
    this.#style = style;
    this.#symbol = symbol;
  }

  /** The table's rows of the markers `geometry` draws. */
  rowsOf(geometry: Geometry): ArrayLike<number> | undefined {
    return this.#rows.get(geometry);
  }

  /** The first `count` markers at `coords`, of the table's `rows`, in the series' look; none for none. */
  whole(s: Series, coords: Float32Array, rows: Float64Array, count: number): Geometry[] {
    if (count === 0) return [];
    const { color = s.color, opacity } = this.#paint;
    const dots = markers(
      this.#kit,
      s.key,
      coords,
      count,
      this.#style,
      this.#symbol,
      color,
      opacity,
    );
    this.#rows.set(dots, rows.subarray(0, count));
    return [dots];
  }

  /** As `whole`, each marker in the look of its run (`runOf`): a geometry per look. */
  byRun(
    s: Series,
    coords: Float32Array,
    rows: Float64Array,
    count: number,
    runOf: (i: number) => number,
  ): Geometry[] {
    const byLook = new Map<number, { coords: number[]; rows: number[] }>();
    for (let i = 0; i < count; i++) {
      const look = this.#paint.runs!.looks[runOf(i)]!;
      const at = byLook.get(look) ?? byLook.set(look, { coords: [], rows: [] }).get(look)!;
      at.coords.push(coords[i * 2]!, coords[i * 2 + 1]!);
      at.rows.push(rows[i]!);
    }
    return [...byLook].map(([index, at]) => {
      const { color = s.color, opacity = 1 } = this.#styles.look(index, this.#paint);
      const dots = markers(
        this.#kit,
        s.key,
        Float32Array.from(at.coords),
        at.rows.length,
        this.#style,
        this.#symbol,
        color,
        opacity,
      );
      const made = { ...dots, key: `${dots.key}${index}` };
      this.#rows.set(made, at.rows);
      return made;
    });
  }

  /** A marker as the series draws it, for a legend: its symbol, outlined where they are. */
  swatch(color: string, opacity: number): SeriesSwatch {
    const { stroke, strokeWidth, radius: r = MARKER_RADIUS, symbol = this.#symbol } = this.#style;
    return {
      type: "glyph",
      d: markerPath(this.#kit, symbol, 0, 0, r),
      size: 2 * r * symbolReach(symbol),
      fill: this.#style.fill ?? color,
      opacity: opacity * (this.#style.opacity ?? 1),
      ...((stroke !== undefined || strokeWidth !== undefined) && { stroke: stroke ?? color }),
    };
  }
}
