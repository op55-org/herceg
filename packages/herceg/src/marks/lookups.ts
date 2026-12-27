// How marks with lookups of their own pick their items (`Mark.pickItem`):
// candles, distributions (box plots, boxen, violins), heatmaps, 2D
// histograms, hexagonal bins, contours, error bars, and rugs. Their cells, boxes, and
// candles a lookup finds faster and more exactly than geometry by kind.
// The picker (model/pick.ts) loads this module and hands it to them in
// each query (`PickQuery.lookups`): charts that never pick never load it.
// What it reads of a mark's module that the chart already has is handed
// in by the mark (the `…Picking` types below), and what it reads series
// with by the picker (`PickKit`), so that this chunk shares no module with the
// chart's but the geometry of shapes (marks/shapes.ts).

import { groupKey, type KeyPart } from "../model/items.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { RasterGeometry, Rect, RectGeometry } from "../scene/scene.ts";
import type { BoxenSpec, BoxPlotSpec, Clip, ViolinSpec } from "../spec/spec.ts";
import type { CandlePicking, CandlestickMark, Merged } from "./candlestick.ts";
import type { ContourMark, ContourPicking } from "./contour.ts";
import type { DistributionMark } from "./distribution.ts";
import type { DrawnMark, PickQuery, PickResult } from "./drawn.ts";
import type { PickKit } from "./drawn-parts.ts";
import type { ErrorBarMark, ErrorBarPicking } from "./errorbar.ts";
import type { HeatmapMark, HeatmapPicking, ResolvedAxis } from "./heatmap.ts";
import type { HexbinMark } from "./hexbin.ts";
import type { Histogram2DMark } from "./histogram2d.ts";
import type { Frame, Hit, Mark } from "./mark.ts";
import type { RugMark } from "./rug.ts";
import type { Series } from "./series.ts";
import {
  boxOf,
  clipBox,
  cut,
  cutEdges,
  distanceToCut,
  distanceToSegment,
  edgesOf,
  inside,
  paintedLater,
  union,
  within,
} from "./shapes.ts";

/** How a mark's own lookup reads the point it found (see `pickedHit`). */
interface HitReading {
  /** Its drawn bounds, as the mark draws it; undefined where it is not drawn. */
  bounds(series: Series, position: number, frame: Frame): Readonly<Rect> | undefined;
  /** For aggregates: the parts and names of its group's key (see `groupKey`). */
  group?(
    series: Series,
    position: number,
  ): { parts: readonly KeyPart[]; names: readonly KeyPart[] } | undefined;
  /**
   * Finds the point otherwise than the tooltip's lookup (`Mark.pick`)
   * does, which reaches less far than `query.slop` or measures strokes'
   * middles (contours), ranks ties apart from paint order (error bars,
   * rugs), chooses by span before shape (violins), or reads past the
   * mark's clip.
   */
  lookup(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined;
  /**
   * Whether the mark's shapes are fills (cells, bands): one holding the
   * query covers what is painted under the mark, one beside it counts only
   * where no fill holds the query. The picker finds other marks' bodies
   * drawn as rectangles and areas itself (`Picker.#covered`).
   */
  fills?: boolean | undefined;
}

/** Each drawing's cover, read once: picking asks for it at every pointer move. */
const covers = new WeakMap<DrawnMark, Rect[] | undefined>();
/** Whether each of a drawing's candle series merges into pixel columns, read once. */
const merging = new WeakMap<DrawnMark, Map<Series, boolean>>();

/** The lookups of marks with their own, reading series with `kit`. */
export function lookups({ rowOf }: PickKit) {
  /**
   * The item `mark` finds at `query` through its own lookup: the row of
   * the point hit or, with `group`, the aggregate it is; its drawn bounds;
   * its distance as the lookup gives it, within `query.slop`: a candidate,
   * or of fills (`HitReading.fills`) the one holding the query or beside
   * it.
   */
  function pickedHit(
    mark: Mark,
    drawn: DrawnMark,
    query: PickQuery,
    reading: HitReading,
  ): PickResult | undefined {
    const { frame } = drawn;
    if (!frame) return undefined;
    // What tooltips look among: series shown, with rows (the query's only, if it names one).
    const shown = drawn.series.filter(
      (s) => !frame.hidden.has(s.key) && s.length > 0 && (query.series ?? s.key) === s.key,
    );
    const hit = query.owner
      ? { ...query.owner, distance: 0 }
      : reading.lookup(shown, query.x, query.y, frame);
    if (!hit) return undefined;
    const { series, position, distance } = hit;
    // Lookups find the nearest, however far; a pick reaches `slop` past a shape.
    if (!(distance <= query.slop)) return undefined;
    const box = reading.bounds(series, position, frame);
    const named = box && reading.group?.(series, position);
    const item =
      box &&
      (named
        ? {
            part: {
              kind: "group" as const,
              key: groupKey(drawn.mark, named.parts, named.names),
              point: { series, position },
            },
            names: named.names,
            box,
            distance,
          }
        : !reading.group && mark.table
          ? {
              part: {
                kind: "row" as const,
                table: mark.table,
                position: rowOf(series, position),
                series: { series, position },
              },
              names: undefined,
              box,
              distance,
            }
          : undefined);
    if (!reading.fills) return item && { candidate: item };
    // A fill covers what is under it whether or not it stands for an item.
    return distance === 0 ? { fill: item ?? null } : item && { beside: item };
  }

  /**
   * Finds the cell a mark drew at a query: the one under it, where some of
   * it is drawn there (not only its edge, a neighbor's), else the nearest
   * of those `near` visits, each with its box. `cell` bounds a cell, and
   * `cover` is what the mark's drawing covers.
   */
  function nearestCell(
    mark: HeatmapMark | Histogram2DMark,
    cover: readonly Rect[],
    reach: number,
    cell: (s: Series, position: number, frame: Frame) => Rect | undefined,
    near: (
      s: Series,
      frame: Frame,
      visit: (position: number, box: Rect | undefined) => void,
    ) => void,
  ): HitReading["lookup"] {
    return (series, px, py, frame) => {
      const s = series[0];
      if (!s) return undefined;
      const shown = coverNear(cover, px, py, reach);
      const off = (box: Rect | undefined) =>
        box ? distanceToCover(box, shown, px, py) : Number.POSITIVE_INFINITY;
      const under = mark.pick(series, px, py, frame);
      if (under && off(cell(s, under.position, frame)) === 0) return under;
      let best: Hit | undefined;
      near(s, frame, (position, box) => {
        const distance = off(box);
        if (distance < (best?.distance ?? Number.POSITIVE_INFINITY))
          best = { series: s, position, distance };
      });
      return best;
    };
  }

  return {
    /**
     * Candles are found as drawn: one by one, or merged a pixel column at
     * a time where more are in view than the plot has columns; ties go to
     * what is painted last. Each is bounded by its candle as drawn.
     */
    candlestick(
      mark: CandlestickMark,
      drawn: DrawnMark,
      query: PickQuery,
      candles: CandlePicking,
    ): PickResult | undefined {
      // Read once a drawing: counting the candles in view reads every one.
      const merged = merging.get(drawn) ?? new Map<Series, boolean>();
      merging.set(drawn, merged);
      const merges = (s: Series, frame: Frame) => {
        let joins = merged.get(s);
        if (joins === undefined) {
          joins = candlesMerge(mark, s, frame);
          merged.set(s, joins);
        }
        return joins;
      };
      return pickedHit(mark, drawn, query, {
        lookup: (series, px, py, frame) => {
          const lit = frame.highlighted?.(mark.table);
          // Paint order: a highlight's selected candles over the others, then later series.
          const order = (
            { series: s, position }: Hit,
            selected = lit?.[rowOf(s, position)] ?? 0,
          ) => [selected, series.indexOf(s)];
          const box = clipBox(mark.spec.clip, frame);
          let best = pickSingle(
            mark,
            candles,
            series.filter((s) => !merges(s, frame)),
            px,
            py,
            frame,
            box,
            lit,
            query.slop,
          );
          let bestOrder = best ? order(best) : [];
          for (const s of series) {
            const found =
              merges(s, frame) && pickMerged(mark, candles, s, px, py, frame, query.slop, lit, box);
            if (!found) continue;
            const at = order(found.hit, found.selected);
            const { distance } = found.hit;
            const nearest = best?.distance ?? Number.POSITIVE_INFINITY;
            if (distance < nearest || (distance === nearest && paintedLater(at, bestOrder)))
              [best, bestOrder] = [found.hit, at];
          }
          return best;
        },
        bounds: (s, position, frame) => {
          const { x, y } = frame;
          const row = rowOf(s, position);
          const at = s.x[row]!;
          const center = x.map(s.places?.x ? s.places.x.at(at) : at);
          if (merges(s, frame)) {
            const column = columnOf(center, frame);
            const lit = frame.highlighted?.(mark.table);
            const [found] = columnsOf(mark, candles, s, frame, column, column, lit);
            // A selected row is drawn in the selected rows' own candle; a
            // shape named says which it is of.
            const part = (query.owner ? query.owner.selected : lit?.[row] === 1)
              ? found?.selected
              : found;
            return (
              part &&
              cut(
                mergedBox(mark, column, mergedCandle(mark, s, part), frame),
                clipBox(mark.spec.clip, frame),
              )
            );
          }
          const candle = mark.candle;
          if (!candles.candleOf(mark.prices(), row, y.type === "log", candle)) return undefined;
          const box = mark.candleBox(center, mark.width(frame), candle, false, frame);
          return cut(box, clipBox(mark.spec.clip, frame));
        },
      });
    },

    /**
     * Contours' bands and lines are found by `pick`, named by their level's
     * value, and bounded by their region's outer ring or their line.
     */
    contour(
      mark: ContourMark,
      drawn: DrawnMark,
      query: PickQuery,
      { along, ringShown, inside }: ContourPicking,
    ): PickResult | undefined {
      /**
       * The band region nearest a pixel within `reach` of what `clip` keeps
       * of it: the one holding the clip's point nearest the pixel, else the
       * one whose edge, cut to the clip, is nearest.
       */
      const nearestBand = (
        series: readonly Series[],
        px: number,
        py: number,
        frame: Frame,
        reach: number,
        clip: Readonly<Rect>,
      ): Hit | undefined => {
        const qx = Math.min(Math.max(px, clip.x), clip.x + clip.width);
        const qy = Math.min(Math.max(py, clip.y), clip.y + clip.height);
        const distance = Math.hypot(px - qx, py - qy);
        if (!(distance <= reach)) return undefined;
        // Outside the clip, the band shown at its edge: just inside it, so a
        // band that only meets the edge is not.
        const inward = (p: number, q: number, from: number, size: number) =>
          p === q
            ? q
            : q === from
              ? from + Math.min(inside, size / 2)
              : q - Math.min(inside, size / 2);
        const held = mark.find(
          series,
          inward(px, qx, clip.x, clip.width),
          inward(py, qy, clip.y, clip.height),
          frame,
          0,
        );
        // Only a region geometry draws (its ring in the view).
        const contours = held && mark.contours.get(held.series.values);
        const shown =
          held &&
          contours &&
          ringShown(contours, mark.viewBox(contours, frame))(
            contours.parts[held.position * 2]!,
            contours.parts[held.position * 2 + 1]!,
          );
        if (!shown) return mark.find(series, px, py, frame, reach, clip);
        // A later band's outline may be painted over the region there.
        const edge = mark.find(series, px, py, frame, distance, clip);
        const later =
          edge &&
          mark.edgeWidth(edge.series, frame) > 0 &&
          series.indexOf(edge.series) > series.indexOf(held.series);
        return later ? edge : { ...held, distance };
      };
      return pickedHit(mark, drawn, query, {
        bounds: (s, position, frame) => {
          const { x, y } = frame;
          const contours = mark.contours.get(s.values);
          if (!contours) return undefined;
          const { boxes } = contours.sets[contours.parts[position * 2]!]!;
          const r = contours.parts[position * 2 + 1]! * 4;
          const { xs, ys } = contours.grid;
          // With half what their edges paint past them (so straight lines have an area).
          const grow = mark.edgeWidth(s, frame) / 2;
          const x0 = x.map(along(xs, boxes[r]!));
          const y0 = y.map(along(ys, boxes[r + 1]!));
          const x1 = x.map(along(xs, boxes[r + 2]!));
          const y1 = y.map(along(ys, boxes[r + 3]!));
          const ring = boxOf(
            Math.min(x0, x1) - grow,
            Math.min(y0, y1) - grow,
            Math.max(x0, x1) + grow,
            Math.max(y0, y1) + grow,
          );
          return cut(ring, clipBox(mark.spec.clip, frame));
        },
        group: (s, position) => ({ parts: [], names: [s.values[rowOf(s, position)]!] }),
        // Bands are fills; lines are strokes.
        fills: mark.filled,
        // What clipping keeps, as far as the query reaches: band regions,
        // and lines' strokes measured from their edges.
        lookup: (series, px, py, frame) => {
          const box = clipBox(mark.spec.clip, frame);
          if (mark.filled) return nearestBand(series, px, py, frame, query.slop, box);
          // Lines of no width paint nothing.
          return mark.stroke(frame) > 0
            ? mark.find(series, px, py, frame, query.slop, box)
            : undefined;
        },
      });
    },

    /**
     * Box plots', boxen plots', and violins' shapes are found as drawn, a
     * selection's over the whole's (`shapeDistance`); bounded by them, and
     * named by their category (and, with a series field, its group).
     */
    distribution(mark: Distribution, drawn: DrawnMark, query: PickQuery): PickResult | undefined {
      let shape: ReturnType<typeof nearestShape>;
      const found = pickedHit(mark, drawn, query, {
        bounds: (s, position, frame) => {
          const row = rowOf(s, position);
          let bounds: Rect | undefined;
          for (const layer of mark.layers(s, frame)) {
            const extent = mark.extent(layer, row, frame, mark.placement(layer, frame));
            const box = extent && shapeBox(mark, extent, layer, row, frame);
            bounds = union(bounds, box && cut(box, clipBox(mark.spec.clip, frame)));
          }
          return bounds;
        },
        group: (s, position) => groupNames(mark, s, rowOf(s, position)),
        lookup: (series, px, py, frame) =>
          (shape = nearestShape(
            mark,
            series,
            px,
            py,
            frame,
            query.slop,
            clipBox(mark.spec.clip, frame),
          )),
      });
      // Violins are measured as drawn: one holding the query is its fill,
      // and its strokes and glyphs painted over its fills candidates there.
      // (Box plots and boxen plots are picked by what they draw; this names
      // the item of a shape.)
      const item = found?.candidate;
      if (!mark.shapeDistance || item?.distance !== 0) return found;
      const { stroke } = shape!;
      return {
        candidate: stroke <= query.slop ? { ...item, distance: stroke } : undefined,
        fill: item,
      };
    },

    /**
     * Error bars are found as `pick` finds them, measured to their painted
     * strokes, the one painted last of those as near; bounded by what the
     * mark's clip keeps of their stems and caps.
     */
    errorbar(
      mark: ErrorBarMark,
      drawn: DrawnMark,
      query: PickQuery,
      { columns }: ErrorBarPicking,
    ): PickResult | undefined {
      const stroke = mark.spec.strokeWidth ?? 1.5;
      return pickedHit(mark, drawn, query, {
        lookup: (series, px, py, frame) => mark.find(series, px, py, frame, stroke, true),
        bounds: (s, position, frame) => {
          const { horizontal } = mark;
          const along = horizontal ? frame.y : frame.x;
          const across = horizontal ? frame.x : frame.y;
          const { positions, lows, highs } = columns(s, horizontal);
          const row = rowOf(s, position);
          const band = positions[row]!;
          const places = s.places?.[horizontal ? "y" : "x"];
          const p = along.map(places && band >= 0 ? places.at(band) : band) + mark.shift(s, frame);
          const [a, b] = [across.map(lows[row]!), across.map(highs[row]!)];
          // What the clip keeps of the stem and caps the lookup measures.
          const box = clipBox(mark.spec.clip, frame);
          let bounds: Rect | undefined;
          for (const [u1, v1, u2, v2] of mark.pieces(p, a, b, stroke)) {
            const piece = horizontal ? boxOf(v1, u1, v2, u2) : boxOf(u1, v1, u2, v2);
            bounds = union(bounds, cut(piece, box));
          }
          return bounds;
        },
      });
    },

    /**
     * Heatmap cells are found under the pointer where their image draws
     * them, else the nearest within reach; named by their bands' values or
     * their edges, and bounded by what the image covers of them.
     */
    heatmap(
      mark: HeatmapMark,
      drawn: DrawnMark,
      query: PickQuery,
      { bandOf }: HeatmapPicking,
    ): PickResult | undefined {
      const name = (s: Series, row: number, axis: "x" | "y", scale: PositionScale): KeyPart => {
        const { cells, ordinals } = mark.resolve(s, axis, scale);
        const at = ordinals[row]!;
        if (cells) return at >= 0 ? cells.values[at]! : null;
        const key = mark.bandKeys.get(s[axis])?.[at];
        if (key === undefined) return null;
        // Calendars' bands are keyed by their own names ("weekday:mon"); the
        // missing category's ("m:", `MISSING_BAND`) by null.
        return key.startsWith("c:")
          ? key.slice(2)
          : key.startsWith("n:")
            ? Number(key.slice(2))
            : key === "m:"
              ? null
              : key;
      };
      /** The box of band or cell `c` across and `r` down. */
      const boxAt = (across: ResolvedAxis, down: ResolvedAxis, c: number, r: number, at: Frame) => {
        const [x0, x1] = mark.edges(across, at.x, c);
        const [y0, y1] = mark.edges(down, at.y, r);
        return boxOf(x0, y0, x1, y1);
      };
      const cell = (s: Series, position: number, frame: Frame) => {
        const row = rowOf(s, position);
        const across = mark.resolve(s, "x", frame.x);
        const down = mark.resolve(s, "y", frame.y);
        return boxAt(across, down, across.ordinals[row]!, down.ordinals[row]!, frame);
      };
      /** The bands or cells along an axis within reach of a pixel. */
      const cellsNear = (
        axis: ResolvedAxis,
        scale: PositionScale,
        pixel: number,
      ): { from: number; to: number; only?: Set<number> } | undefined => {
        const [a, b] = valuesNear(scale, pixel, query.slop);
        if (axis.cells) {
          const [from, to] = axis.cells.reaching(a, b);
          return from <= to ? { from, to } : undefined;
        }
        const count = scale.categories?.length ?? 0;
        const only = new Set<number>();
        const to = Math.min(count - 1, Math.round(b));
        for (let place = Math.max(0, Math.round(a)); place <= to; place++) {
          const band = bandOf(axis.places, place);
          if (band >= 0) only.add(band);
        }
        if (only.size === 0) return undefined;
        return { from: Math.min(...only), to: Math.max(...only), only };
      };
      // What its image covers, cut as it is drawn.
      const cover = drawn.frame && cellsCover(drawn, mark.spec.clip);
      if (!cover) return undefined;
      return pickedHit(mark, drawn, query, {
        lookup: nearestCell(mark, cover, query.slop, cell, (s, frame, visit) => {
          const across = mark.resolve(s, "x", frame.x);
          const down = mark.resolve(s, "y", frame.y);
          const columns = cellsNear(across, frame.x, query.x);
          const lines = cellsNear(down, frame.y, query.y);
          if (!columns || !lines) return;
          const cells = mark.cellsOf(s, across, down);
          cells.index.forEachIn(
            columns.from,
            columns.to,
            lines.from,
            lines.to,
            (c, r, position) => {
              if (columns.only?.has(c) === false || lines.only?.has(r) === false) return;
              // Cells drawn without paint (at or below zero on a log ramp) are not near.
              if (mark.drawsCell(cells, position))
                visit(position, boxAt(across, down, c, r, frame));
            },
          );
        }),
        // The pointer reads whole cells; an item is bounded as its cell is painted.
        bounds(s, position, frame) {
          const box = cell(s, position, frame);
          const raster = drawn.geometry.find((g) => g.kind === "raster");
          const { gap } = (raster ?? {}) as Partial<RasterGeometry>;
          return coverOf(gap ? inset(box, gap / 2) : box, cover);
        },
        fills: true,
        group: (s, position) => {
          const row = rowOf(s, position);
          const { frame } = drawn;
          return {
            parts: [],
            names: [name(s, row, "x", frame!.x), name(s, row, "y", frame!.y)],
          };
        },
      });
    },

    /**
     * 2D histograms' cells are found under the pointer where their image
     * draws them, else the nearest within reach; named and bounded by their
     * bins along x and y.
     */
    histogram2d(mark: Histogram2DMark, drawn: DrawnMark, query: PickQuery): PickResult | undefined {
      const bins = (s: Series, position: number) => {
        const cells = mark.cellsOf(s);
        if (!cells) return undefined;
        const [c, r] = [cells.columns[position]!, cells.rows[position]!];
        return [
          [cells.xEdges[c]!, cells.xEdges[c + 1]!],
          [cells.yEdges[r]!, cells.yEdges[r + 1]!],
        ] as const;
      };
      const cell = (s: Series, position: number, frame: Frame) => {
        const [x, y] = bins(s, position) ?? [];
        return x && y
          ? boxOf(frame.x.map(x[0]), frame.y.map(y[0]), frame.x.map(x[1]), frame.y.map(y[1]))
          : undefined;
      };
      // What its image covers, cut as it is drawn.
      const cover = drawn.frame && cellsCover(drawn, mark.spec.clip);
      if (!cover) return undefined;
      return pickedHit(mark, drawn, query, {
        lookup: nearestCell(mark, cover, query.slop, cell, (s, frame, visit) => {
          const cells = mark.cellsOf(s);
          if (!cells) return;
          const [c0, c1] = cells.xCells.reaching(...valuesNear(frame.x, query.x, query.slop));
          const [r0, r1] = cells.yCells.reaching(...valuesNear(frame.y, query.y, query.slop));
          cells.index.forEachIn(c0, c1, r0, r1, (_c, _r, position) => {
            // Cells drawn without paint (at or below zero on a log ramp) are not near.
            if (mark.drawsCell(s, position)) visit(position, cell(s, position, frame));
          });
        }),
        bounds: (s, position, frame) => {
          const drawnCell = cell(s, position, frame);
          return drawnCell && coverOf(drawnCell, cover);
        },
        fills: true,
        group: (s, position) => {
          const [x, y] = bins(s, position) ?? [];
          return x && y && { parts: [], names: [x, y] };
        },
      });
    },

    /**
     * Hexagonal bins' cells are found under the pointer where their
     * hexagons are drawn, else the nearest hexagon within reach; each
     * bounded by its hexagon as the mark's clip keeps it. A cell is named
     * by its grid (extent and size) and its place on it, so a pin of one
     * finds no other cell once the grid is rebuilt otherwise.
     */
    hexbin(mark: HexbinMark, drawn: DrawnMark, query: PickQuery): PickResult | undefined {
      const box = drawn.frame && clipBox(mark.spec.clip, drawn.frame);
      // A query naming its item (`owner`) names it wherever it is.
      if (!box || (!query.owner && !inside(box, query.x, query.y))) return undefined;
      /** What the clip keeps of the hexagon at `position`, as x, y in turn. */
      const kept = (s: Series, position: number, frame: Frame) =>
        clipConvex(mark.corners(s, position, frame), box);
      /** How far the query is from what is drawn of the hexagon at `position`: 0 inside it. */
      const distance = (s: Series, position: number, frame: Frame) => {
        const shape = kept(s, position, frame);
        if (shape.length < 6) return Number.POSITIVE_INFINITY;
        if (mark.binAt(s, query.x, query.y, frame) === position) return 0;
        let least = Number.POSITIVE_INFINITY;
        for (let m = 0; m < shape.length; m += 2) {
          const n = (m + 2) % shape.length;
          const [ax, ay, bx, by] = [shape[m]!, shape[m + 1]!, shape[n]!, shape[n + 1]!];
          least = Math.min(least, distanceToSegment(query.x, query.y, ax, ay, bx, by));
        }
        return least;
      };
      return pickedHit(mark, drawn, query, {
        lookup: (series, px, py, frame) => {
          const s = series[0];
          if (!s) return undefined;
          const under = mark.pick(series, px, py, frame);
          if (under) return under;
          let best: Hit | undefined;
          for (const position of mark.near(s, px, py, query.slop, frame)) {
            const d = distance(s, position, frame);
            if (d < (best?.distance ?? Number.POSITIVE_INFINITY))
              best = { series: s, position, distance: d };
          }
          return best;
        },
        bounds: (s, position, frame) => clippedBox(mark.corners(s, position, frame), box),
        fills: true,
        group: (s, position) => {
          const named = mark.cellName(s, position);
          return named && { parts: [], names: named };
        },
      });
    },

    /**
     * Rugs' ticks are found as `pick` finds them, measured to their painted
     * strokes, the one painted last of those as near; each a line from the
     * plot's edge.
     */
    rug(mark: RugMark, drawn: DrawnMark, query: PickQuery): PickResult | undefined {
      const stroke = mark.spec.strokeWidth ?? 1;
      return pickedHit(mark, drawn, query, {
        lookup: (series, px, py, frame) => mark.find(series, px, py, frame, stroke, true),
        bounds: (s, position, frame) => {
          const row = rowOf(s, position);
          if (!mark.place(s, row, frame)) return undefined;
          const at = frame[mark.tooltip].map(s.values[row]!);
          const [edge, end] = mark.edge(frame);
          const half = stroke / 2;
          const tick =
            mark.tooltip === "x"
              ? boxOf(at - half, edge, at + half, end)
              : boxOf(edge, at - half, end, at + half);
          return cut(tick, clipBox(mark.spec.clip, frame));
        },
      });
    },
  };

  /**
   * Candles drawn one by one, nearest a pixel within `reach` of what `box`
   * keeps of them; of those as near, the one painted last.
   */
  function pickSingle(
    mark: CandlestickMark,
    { candleOf, visibleRange }: CandlePicking,
    series: readonly Series[],
    px: number,
    py: number,
    frame: Frame,
    box: Readonly<Rect>,
    lit: Uint8Array | undefined,
    reach: number,
  ): Hit | undefined {
    const { x, y, plot } = frame;
    const prices = mark.prices();
    const log = y.type === "log";
    const candle = mark.candle;
    const width = mark.width(frame);
    const half = width / 2;
    // How far a candle's center can be from a pixel its box (wick and strokes too) reaches.
    const far = reach + half + 2;
    const { categorical } = mark;
    let best: Hit | undefined;
    let bestAt: number[] = [];
    series.forEach((s, i) => {
      const places = s.places?.x;
      // Those geometry draws (the view's, and a neighbor beside it each side)...
      let [start, end] = categorical ? [0, s.length] : visibleRange(s, x.domain[0], x.domain[1]);
      // ...where the scale alone places x, centered near the pixel.
      if (!categorical && !places && !x.breaks) {
        const [from, to] = visibleRange(s, x.invert(px - far), x.invert(px + far));
        [start, end] = [Math.max(start, from), Math.min(end, to)];
      }
      for (let k = start; k < end; k++) {
        const row = rowOf(s, k);
        const at = s.x[row]!;
        if ((categorical && at < 0) || x.breaks?.hides(at)) continue;
        const center = x.map(places ? places.at(at) : at);
        if (!(center >= plot.x - half && center <= plot.x + plot.width + half)) continue;
        if (!candleOf(prices, row, log, candle)) continue;
        const shown = mark.candleBox(center, width, candle, false, frame);
        const distance = distanceToCut(shown, box, px, py);
        const order = [lit?.[row] ?? 0, i, batch(mark, candle, center, width, px, py, y), k];
        const nearest = best?.distance ?? Number.POSITIVE_INFINITY;
        if (distance < nearest || (distance === nearest && paintedLater(order, bestAt)))
          [best, bestAt] = [{ series: s, position: k, distance }, order];
      }
    });
    return best;
  }

  /**
   * Of a series whose candles merge into pixel columns: the column's candle
   * nearest a pixel within `reach`, and its candle whose range of prices is
   * nearest the pixel; of those as near, the one painted last.
   */
  function pickMerged(
    mark: CandlestickMark,
    candles: CandlePicking,
    s: Series,
    px: number,
    py: number,
    frame: Frame,
    reach: number,
    lit: Uint8Array | undefined,
    clip: Readonly<Rect>,
  ): { hit: Hit; selected: number } | undefined {
    const { plot, y } = frame;
    const log = y.type === "log";
    const prices = mark.prices();
    const candle = mark.candle;
    let best: { hit: Hit; selected: number } | undefined;
    // Paint order: a highlight's selected rows' candles over the columns', falling over rising, then by column.
    let bestAt: number[] = [];
    const from = Math.max(0, Math.floor(px - plot.x - reach - 1));
    const to = Math.min(Math.ceil(plot.width) - 1, Math.floor(px - plot.x + reach + 1));
    const near = columnsOf(mark, candles, s, frame, from, to, lit);
    for (let column = from; column <= to; column++) {
      const merged = near[column - from];
      for (const selected of lit ? [0, 1] : [0]) {
        const part = selected ? merged?.selected : merged;
        if (!part) continue;
        const shown = mergedCandle(mark, s, part);
        const distance = distanceToCut(mergedBox(mark, column, shown, frame), clip, px, py);
        if (distance === Number.POSITIVE_INFINITY) continue;
        const [center, width] = mark.column(column, frame);
        const at = [selected, batch(mark, shown, center, width, px, py, y), column];
        if (
          best &&
          (distance > best.hit.distance ||
            (distance === best.hit.distance && !paintedLater(at, bestAt)))
        )
          continue;
        // Its candle whose range of prices is nearest the pointer.
        let position = -1;
        let gap = Number.POSITIVE_INFINITY;
        for (const k of part.positions) {
          const row = rowOf(s, k);
          if ((lit?.[row] ?? 0) !== selected || !candles.candleOf(prices, row, log, candle))
            continue;
          const [high, low] = [y.map(candle[1]!), y.map(candle[2]!)];
          const off = Math.max(0, Math.min(high, low) - py, py - Math.max(high, low));
          if (off <= gap) [position, gap] = [k, off];
        }
        if (position >= 0)
          [best, bestAt] = [{ hit: { series: s, position, distance }, selected }, at];
      }
    }
    return best;
  }

  /**
   * The candles of `s` merged in each pixel column from `from` to `to`
   * (and with a highlight, its selected rows' own), as geometry merges them.
   */
  function columnsOf(
    mark: CandlestickMark,
    { candleOf, visibleRange }: CandlePicking,
    s: Series,
    frame: Frame,
    from: number,
    to: number,
    lit?: Uint8Array,
  ): ((Merged & { selected?: Merged }) | undefined)[] {
    const { x, plot } = frame;
    const prices = mark.prices();
    const log = frame.y.type === "log";
    const candle = mark.candle;
    const places = s.places?.x;
    const { categorical } = mark;
    const [a, b] = [x.invert(plot.x + from), x.invert(plot.x + to + 1)];
    const [start, end] =
      categorical || !s.sorted ? [0, s.length] : visibleRange(s, Math.min(a, b), Math.max(a, b));
    const out: ((Merged & { selected?: Merged }) | undefined)[] = [];
    for (let k = start; k < end; k++) {
      const row = rowOf(s, k);
      const at = s.x[row]!;
      if ((categorical && at < 0) || x.breaks?.hides(at)) continue;
      const center = x.map(places ? places.at(at) : at);
      if (!(center >= plot.x && center <= plot.x + plot.width)) continue;
      const column = columnOf(center, frame);
      if (column < from || column > to || !candleOf(prices, row, log, candle)) continue;
      out[column - from] ??= { positions: [], low: Infinity, high: -Infinity };
      const merged = out[column - from]!;
      const parts = [merged];
      if (lit?.[row] === 1) {
        merged.selected ??= { positions: [], low: Infinity, high: -Infinity };
        parts.push(merged.selected);
      }
      for (const part of parts) {
        part.positions.push(k);
        part.low = Math.min(part.low, candle[2]!);
        part.high = Math.max(part.high, candle[1]!);
      }
    }
    return out;
  }

  /** A merged candle's prices: its first open, highest high, lowest low, and last close. */
  function mergedCandle(
    mark: CandlestickMark,
    s: Series,
    { positions, low, high }: Merged,
  ): number[] {
    let [first, last] = [rowOf(s, positions[0]!), rowOf(s, positions[0]!)];
    for (const k of positions) {
      const row = rowOf(s, k);
      if (s.x[row]! < s.x[first]!) first = row;
      if (s.x[row]! >= s.x[last]!) last = row;
    }
    const prices = mark.prices();
    return [prices.open[first]!, high, low, prices.close[last]!];
  }

  function mergedBox(
    mark: CandlestickMark,
    column: number,
    candle: readonly number[],
    frame: Frame,
  ) {
    const [center, width] = mark.column(column, frame);
    return mark.candleBox(center, width, candle, true, frame);
  }

  /** The pixel column a candle's center is in. */
  function columnOf(center: number, { plot }: Frame): number {
    return Math.min(Math.ceil(plot.width) - 1, Math.floor(center - plot.x));
  }

  /**
   * The batch a candle is painted in, as geometry paints them: rising,
   * then falling (or every OHLC bar), then a body under the pointer.
   */
  function batch(
    mark: CandlestickMark,
    candle: ArrayLike<number>,
    center: number,
    width: number,
    px: number,
    py: number,
    y: PositionScale,
  ): number {
    if (candle[3]! >= candle[0]!) return 0;
    if (mark.spec.variant === "ohlc") return 1;
    const [open, close] = [y.map(candle[0]!), y.map(candle[3]!)];
    const top = Math.min(open, close);
    // A body at least a pixel tall, down from its top.
    const body =
      Math.abs(px - center) <= width / 2 &&
      py >= top &&
      py <= top + Math.max(1, Math.abs(close - open));
    return body ? 2 : 1;
  }

  /**
   * The distribution shape nearest a pixel, within `reach` of what `clip`
   * keeps of it (`shapeDistance` measures a shape of its own); of shapes as
   * near, the one painted last; with how far its strokes painted over its
   * fills are (`stroke`).
   */
  function nearestShape(
    mark: Distribution,
    series: readonly Series[],
    px: number,
    py: number,
    frame: Frame,
    reach: number,
    clip: Readonly<Rect>,
  ): (Hit & { stroke: number }) | undefined {
    let best: (Hit & { stroke: number }) | undefined;
    // Its paint order: a highlight's selected layer, series index, position.
    let bestAt: number[] = [];
    const measure = mark.shapeDistance?.bind(mark);
    series.forEach((s, i) => {
      const layers = mark.layers(s, frame);
      const placements = layers.map((layer) => mark.placement(layer, frame));
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        let distance = Number.POSITIVE_INFINITY;
        let stroke = distance;
        let layer = 0;
        for (let l = 0; l < layers.length; l++) {
          const extent = mark.extent(layers[l]!, row, frame, placements[l]!);
          const box = extent && shapeBox(mark, extent, layers[l]!, row, frame);
          if (!box) continue;
          const shown = distanceToCut(box, clip, px, py);
          // Dots reach a few pixels past.
          if (!(shown <= reach + 4)) continue;
          const [line, fill] = measure?.(layers[l]!, row, px, py, frame, clip) ?? [shown, shown];
          const d = Math.min(line, fill);
          // The selection's shape is painted over the whole's, its fill
          // covering the whole's strokes.
          if (d < distance || (l > 0 && d === distance)) [distance, layer] = [d, l];
          stroke = fill === 0 ? line : Math.min(stroke, line);
        }
        if (distance === Number.POSITIVE_INFINITY) continue;
        // ...and over every series' whole.
        const order = [layer, i, k];
        const nearest = best?.distance ?? Number.POSITIVE_INFINITY;
        if (distance < nearest || (distance === nearest && paintedLater(order, bestAt)))
          [best, bestAt] = [{ series: s, position: k, distance, stroke }, order];
      }
    });
    return best;
  }
}

/** Box plots, boxen plots, and violins. */
export type Distribution = DistributionMark<BoxPlotSpec | BoxenSpec | ViolinSpec, unknown>;

/** What names a distribution's group, row `row` of its series' summaries, in its key (see `groupKey`). */
export function groupNames(mark: Distribution, s: Series, row: number) {
  const { table } = mark.summaryOf(s);
  const name = (field: string) => table.value(field as never, row) as string;
  return {
    parts: mark.spec.series === undefined ? [] : [name("group")],
    names: [name("category")],
  };
}

/** Whether the candles of `s` merge into pixel columns, more of them in view than the plot has columns. */
export function candlesMerge(mark: CandlestickMark, s: Series, frame: Frame): boolean {
  const columns = Math.max(1, Math.ceil(frame.plot.width));
  return mark.inView(s.whole ?? s, frame, columns) > columns;
}

/** Lookups of marks with their own, as the picker hands them in (`PickQuery.lookups`). */
export type Lookups = ReturnType<typeof lookups>;

/**
 * The box a distribution's shape takes, from its extent (see
 * `DistributionMark.extent`), with what is painted past it (whiskers'
 * caps, outliers, dots); undefined where it has none.
 */
function shapeBox(
  mark: Distribution,
  [center, half, low, high]: readonly [number, number, number, number],
  s: Series,
  row: number,
  frame: Frame,
): Rect | undefined {
  if (!(low <= high)) return undefined;
  const across = mark.horizontal ? frame.x : frame.y;
  let [below, above, least] = mark.paintedPast(s, row, frame);
  // Pixels run against values on reversed axes (y, as usual).
  if ((across.range[1] - across.range[0]) * (across.domain[1] - across.domain[0]) < 0)
    [below, above] = [above, below];
  // Dots and inner boxes on its center keep their width in narrow slots.
  const wide = Math.max(half + 1, least);
  let [from, to] = [low - below, high + above];
  const dot = mark.paintedDot?.(s, row, frame);
  if (dot) [from, to] = [Math.min(from, dot[0] - dot[1]), Math.max(to, dot[0] + dot[1])];
  return mark.horizontal
    ? boxOf(from, center - wide, to, center + wide)
    : boxOf(center - wide, from, center + wide, to);
}

/** `box` with each side moved in by `by`. */
function inset({ x, y, width, height }: Rect, by: number): Rect {
  return { x: x + by, y: y + by, width: width - 2 * by, height: height - 2 * by };
}

/**
 * What a cell mark's drawing covers: the rasters it drew (the cells the
 * plot shows) and rectangles (a highlight's cells) outside them, each cut
 * to its clip box; undefined where it drew none, or nothing of them shows.
 */
function cellsCover(drawn: DrawnMark, clip: Clip | undefined): Rect[] | undefined {
  if (covers.has(drawn)) return covers.get(drawn);
  const box = clipBox(clip, drawn.frame!);
  const rasters: Rect[] = [];
  const cells: Rect[] = [];
  for (const g of drawn.geometry) {
    if (g.kind !== "raster") continue;
    const { x, y, width, height } = g as RasterGeometry;
    const kept = cut({ x, y, width, height }, box);
    if (kept) rasters.push(kept);
  }
  for (const g of drawn.geometry) {
    if (g.kind !== "rect") continue;
    const { rects, count } = g as RectGeometry;
    for (let i = 0; i < count * 4; i += 4) {
      const r = { x: rects[i]!, y: rects[i + 1]!, width: rects[i + 2]!, height: rects[i + 3]! };
      const kept = cut(r, box);
      // A highlight's cells drawn over the image add nothing to what it covers.
      if (kept && !rasters.some((image) => within(kept, image))) cells.push(kept);
    }
  }
  const cover = rasters.length + cells.length > 0 ? [...rasters, ...cells] : undefined;
  covers.set(drawn, cover);
  return cover;
}

/**
 * The least and greatest value `scale` places within `reach` of a pixel, and
 * half a pixel more, so that cells at its very end are not lost to rounding.
 */
function valuesNear(scale: PositionScale, pixel: number, reach: number): [number, number] {
  const [a, b] = [scale.invert(pixel - reach - 0.5), scale.invert(pixel + reach + 0.5)];
  return a <= b ? [a, b] : [b, a];
}

/**
 * Of a drawing's cover, the rectangles within `reach` of a pixel, which
 * alone can hold what is drawn of a cell there: a highlight draws one
 * rectangle per cell.
 */
function coverNear(cover: readonly Rect[], px: number, py: number, reach: number): Rect[] {
  return cover.filter((r) => distanceToCut(r, r, px, py) <= reach);
}

/** How far a pixel is from what `cover` holds of `rect`: infinite for nothing. */
function distanceToCover(
  rect: Readonly<Rect>,
  cover: readonly Rect[],
  px: number,
  py: number,
): number {
  let distance = Number.POSITIVE_INFINITY;
  for (const r of cover) distance = Math.min(distance, distanceToCut(rect, r, px, py));
  return distance;
}

/** What `cover` holds of `rect`, bounded: undefined for nothing. */
function coverOf(rect: Readonly<Rect>, cover: readonly Rect[]): Rect | undefined {
  let bounds: Rect | undefined;
  for (const r of cover) bounds = union(bounds, cut(rect, r));
  return bounds;
}

/**
 * The part of a convex polygon (x, y in turn) inside `box`, clipped edge by
 * edge (Sutherland–Hodgman), as x, y in turn; fewer than three points where
 * none of it is.
 */
function clipConvex(points: ArrayLike<number>, box: Readonly<Rect>): number[] {
  let out = Array.from(points);
  // Each side: the axis it is across, where, and the way in from it.
  for (const [axis, at, way] of [
    [0, box.x, 1],
    [0, box.x + box.width, -1],
    [1, box.y, 1],
    [1, box.y + box.height, -1],
  ] as const) {
    const from = out;
    out = [];
    for (let m = 0; m < from.length; m += 2) {
      const p = (m + from.length - 2) % from.length;
      const [before, now] = [(from[p + axis]! - at) * way, (from[m + axis]! - at) * way];
      if (before >= 0 !== now >= 0) {
        // On the side, and along it from the nearer end, so that a far one moves neither.
        const [near, far] = Math.abs(before) < Math.abs(now) ? [p, m] : [m, p];
        const share = Math.min(Math.abs(before), Math.abs(now)) / Math.abs(before - now);
        const along = from[near + 1 - axis]!;
        const crossing = along + share * (from[far + 1 - axis]! - along);
        out.push(...(axis ? [crossing, at] : [at, crossing]));
      }
      if (now >= 0) out.push(from[m]!, from[m + 1]!);
    }
  }
  return out;
}

/**
 * The bounds of the part of a convex polygon (x, y in turn) inside `box`;
 * undefined where none of it is (or only an edge).
 */
export function clippedBox(points: ArrayLike<number>, box: Readonly<Rect>): Rect | undefined {
  return cutEdges(edgesOf(clipConvex(points, box)), box);
}
