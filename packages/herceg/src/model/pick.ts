// Picking: the item drawn under a point, tested against what the frame on
// screen drew (marks/drawn.ts records), never against geometry made again
// from current data. What is drawn is walked from the top down (marks by
// `zIndex`, then as listed, each geometry last painted first): strokes and
// points within reach are candidates (a stroke's half width plus `slop` of
// lines, outlines, rules, and segments; a point's radius plus `slop`), and
// the first fill the point is inside (bars, bins, cells, regions, areas,
// text, layout items) ends the walk, covering what is painted under it, as
// a glyph the point is inside does. The nearest candidate by its edge wins;
// of strokes the point is inside, the one whose centre line is nearest;
// then the topmost. With none, that fill. Nothing
// outside a geometry's clip is picked. A line's or area's path is resolved
// to the observation it draws nearest the point (level of detail, steps, and
// stacks draw vertices that are no rows). Marks with lookups of their own
// pick their items themselves (`Mark.pickItem`), layout marks through
// `itemAt`.
//
// The interaction controller loads this module; what it reads series with is
// the chart's code, handed in (`PickKit`), as the controller's is.

import type { Table } from "../data/table.ts";
import type { ruleDrawing } from "../draw/rule.ts";
import type { DrawnMark, DrawnPart, PickedItem, PickQuery, PickResult } from "../marks/drawn.ts";
import { type PartKit, type PartReader, partReader } from "../marks/drawn-parts.ts";
import type { LayoutItem, LayoutMark } from "../marks/layout-mark.ts";
import {
  boxOf,
  clipBox,
  cut,
  inside,
  type LookupKit,
  type Lookups,
  lookups,
} from "../marks/lookups.ts";
import type { Frame, Mark, MarkKey } from "../marks/mark.ts";
import type { placeAt, Series } from "../marks/series.ts";

import type {
  AreaGeometry,
  Geometry,
  LabelsGeometry,
  LineGeometry,
  PointGeometry,
  Rect,
  RectGeometry,
  RuleGeometry,
  SegmentGeometry,
  TextGeometry,
  TextItem,
} from "../scene/scene.ts";
import type { ItemViews } from "./item-views.ts";
import type { KeyPart } from "./items.ts";
import type { Nearest } from "./nearest.ts";

// Item anchors read drawn records as picking does (dom/anchor-items.ts).
export { madeIn, rowsOfDrawn } from "../marks/drawn.ts";
export { ascends, partReader } from "../marks/drawn-parts.ts";
export { clipBox } from "../marks/lookups.ts";
export { itemResolver } from "./items.ts";
// Events name what was picked by its item key, which loads with picking.
export { provenanceOf, rowsOfItem } from "./provenance.ts";

import type { ChartModel } from "./model.ts";

/** What picking reads series with, handed in (see the top). */
export interface PickKit extends PartKit, LookupKit {
  placeAt: typeof placeAt;
}

/** The item picked: its mark, its record, and what it is. */
export interface Picked {
  /** The record that drew it. */
  readonly drawn: DrawnMark;
  /** Its mark's key in the chart: the record's, or a map's layer's. */
  readonly key: MarkKey;
  readonly item: PickedItem;
  /** The series it is a point of, where it is one's. */
  readonly series: Series | undefined;
}

/** Points a search steps over looking for an observation a path can draw. */
const GAP_WALK = 1024;

/** Drawn points a search walks through while they may tie (as model/inspect.ts says). */
const TIE_WALK = 1024;

/** Pixels apart that distances to the query tie within, in 2D (as model/nearest.ts says). */
const TIE = 1e-3;

/** Along an axis, the share of the nearer distance two distances tie within (as model/nearest.ts says). */
const TIE_RATIO = 1e-4;

/** A geometry of a panel in paint order: its record, its mark, and its index (-1: the mark picks itself). */
interface Painted {
  drawn: DrawnMark;
  /** Undefined for a layout mark's record. */
  mark: Mark | undefined;
  g: number;
  z: number;
}

/**
 * Picks against a chart model's records: `pick` finds the item at a point
 * of the chart (see the top), `textBox` measures placed text as picking does.
 */
export class Picker {
  readonly #kit: PickKit;
  readonly #parts: PartReader;
  readonly #lookups: Lookups;

  constructor(kit: PickKit) {
    this.#kit = kit;
    this.#parts = partReader(kit);
    this.#lookups = lookups(kit);
  }

  /**
   * The item `model`'s last frame drew at (x, y), within `slop` pixels of
   * strokes and points, in the topmost panel holding it (an inset over its
   * parent), of the marks `accept` takes (by default, those without `pick:
   * false`); undefined for none, or while a record is not current (its data
   * changed since).
   */
  pick(
    model: ChartModel,
    { x, y, slop, series }: Omit<PickQuery, "lookups">,
    accept?: (mark: Mark) => boolean,
  ): Picked | undefined {
    const records = model.drawnMarks();
    const marks = model.config.marks as readonly Mark[];
    const markOf = (key: MarkKey) =>
      marks[typeof key === "number" ? key : marks.findIndex(({ spec }) => spec.id === key)];
    const panels = model.allPanels();
    for (let p = panels.length - 1; p >= 0; p--) {
      const { key } = panels[p]!;
      if (model.coveredAt(key, x, y)) continue;
      const painted: Painted[] = [];
      for (const drawn of records) {
        if (drawn.panel !== key || !drawn.current()) continue;
        // A layout mark has its panel to itself.
        if (drawn.layout) {
          if (!accept) painted.push({ drawn, mark: undefined, g: -1, z: 0 });
          continue;
        }
        const mark = markOf(drawn.mark) as Mark | undefined;
        // The marks `accept` takes, else those the pointer does not pass through.
        if (!mark || (accept ? !accept(mark) : mark.spec.pick === false)) continue;
        const z = mark.spec.zIndex ?? 0;
        // Lookups, and points through their index, pick the mark's items at
        // once; marks picked by what they draw (`pickDrawn`) shape by shape.
        if ((mark.pickItem && !mark.pickDrawn) || (mark.nearby && mark.reach))
          painted.push({ drawn, mark, g: -1, z });
        else
          for (let g = 0; g < drawn.geometry.length; g++)
            painted.push({ drawn, mark, g, z: drawn.geometry[g]!.zIndex ?? z });
      }
      // By zIndex, ties as painted: the last is on top.
      painted.sort((a, b) => a.z - b.z);
      // The nearest candidate, and the nearest fill beside the point.
      let best: Picked | undefined;
      let beside: Picked | undefined;
      let fill: Picked | null | undefined;
      for (let k = painted.length - 1; k >= 0 && fill === undefined; k--) {
        // Under a candidate, only a nearer one counts: it is looked for that
        // near. Under a stroke the point is inside, only a stroke whose
        // centre line is nearer: looked for with no reach.
        let reach = slop;
        if (best) {
          const { distance, centre } = best.item;
          reach = distance - TIE;
          if (reach < 0) {
            if (!(distance === 0 && centre !== undefined && centre > TIE)) break;
            reach = 0;
          }
        }
        const query: PickQuery = { x, y, slop: reach, series, lookups: this.#lookups };
        const found = this.#pickPainted(painted[k]!, query, model.items);
        const candidate = found?.candidate;
        if (nearer(candidate, best)) best = candidate;
        if (nearer(found?.beside, beside)) beside = found!.beside;
        fill = found?.fill;
        // A glyph (or an item of a lookup) the point is inside covers what is under it.
        if (candidate && candidate.item.distance === 0 && candidate.item.centre === undefined)
          break;
      }
      // A fill holding the point outranks those beside it; without one,
      // a fill beside it nearer than any candidate.
      if (fill !== undefined) return best ?? fill ?? undefined;
      if (best || beside) return nearer(beside, best) ? beside : best;
    }
    return undefined;
  }

  /**
   * What one geometry of a panel (or a mark picking itself) has at the
   * query, as picked (see `PickResult`).
   */
  #pickPainted(
    { drawn, mark, g }: Painted,
    query: PickQuery,
    items: ItemViews | undefined,
  ):
    | {
        candidate?: Picked | undefined;
        beside?: Picked | undefined;
        fill?: Picked | null | undefined;
      }
    | undefined {
    // Nothing is picked outside the box a decoration's panel draws it within.
    if (drawn.keep && !inside(drawn.keep, query.x, query.y)) return undefined;
    if (!mark || g < 0) {
      // Nothing is picked outside the mark's clip, whatever its lookup finds within reach.
      if (mark && !(drawn.frame && inside(clipBox(mark.spec.clip, drawn.frame), query.x, query.y)))
        return undefined;
      const found: PickResult | undefined = !mark
        ? // Layout items are fills.
          { fill: pickLayout(drawn, query, items) ?? null }
        : mark.pickItem
          ? mark.pickItem(drawn, query)
          : { candidate: this.#pickPoint(mark, drawn, query) };
      if (!found) return undefined;
      const picked = (item: PickedItem): Picked => ({
        drawn,
        key: item.mark ?? drawn.mark,
        item,
        series: item.part.kind === "row" ? item.part.series?.series : item.part.point?.series,
      });
      const { candidate, beside, fill } = found;
      // A layout mark finding no item there covers nothing.
      if (!mark && !fill) return undefined;
      return {
        candidate: candidate && picked(candidate),
        beside: beside && picked(beside),
        fill: fill && picked(fill),
      };
    }
    const { frame } = drawn;
    const geometry = drawn.geometry[g]!;
    // Of a query for one series, that series' geometry only.
    if (query.series !== undefined && this.#parts.seriesOf(drawn, geometry)?.key !== query.series)
      return undefined;
    // Nothing is picked outside the geometry's clip, though a stroke reached
    // past it, nor outside the spans a highlight's part is drawn within
    // (`draw.clip`: x, y, width, and height of each).
    const shown = frame && clipBox(geometry.clip ?? geometry.draw.defaultClip ?? "plot", frame);
    if (!shown || !inside(shown, query.x, query.y)) return undefined;
    // Strokes are measured to what the span holding the query shows of them.
    const spans = geometry.draw.clip;
    let clip = spans ? undefined : shown;
    for (let i = 0; spans && i < spans.length; i += 4) {
      const span = { x: spans[i]!, y: spans[i + 1]!, width: spans[i + 2]!, height: spans[i + 3]! };
      if (inside(span, query.x, query.y)) clip = cut(shown, span);
    }
    if (!clip) return undefined;
    // A path's points run along its axis where its series is sorted there:
    // only its segments near the query are tested.
    const path = geometry.kind === "line" || geometry.kind === "area";
    const trace = path && !mark.pickDrawn ? this.#parts.partOf(mark, drawn, g, 0) : undefined;
    const along =
      trace?.kind === "trace" && (trace.order !== undefined || sortedAlong(trace, frame))
        ? trace.along
        : undefined;
    // An area is filled across the axis it runs along, ordered or not: its
    // own (a notched box's), a trace's, or for outlines that are none (a
    // histogram's), the mark's.
    const orient =
      (geometry as AreaGeometry).along ??
      (trace?.kind === "trace" ? trace.along : mark.tooltip === "y" ? "y" : undefined);
    const hits = this.#hit(geometry, frame, clip, query, along, orient);
    if (!hits) return undefined;
    /** The item a hit draws, as picked. */
    const resolve = (hit: Hit): Picked | undefined => {
      if (mark.pickDrawn) return this.#named(mark, drawn, g, hit, query);
      // Outlines that are no trace (a histogram's) say their item where it was picked.
      const part =
        trace?.kind === "trace" ? trace : this.#parts.partOf(mark, drawn, g, hit.index, query);
      if (!part) return undefined;
      const row =
        part.kind === "trace" ? this.#traced(part, mark.table, frame, hit, query, along) : part;
      if (!row) return undefined;
      const series =
        row.kind === "row" ? row.series?.series : this.#parts.seriesOf(drawn, geometry);
      const observed =
        row.kind === "row" && row.series
          ? pointBox(this.#kit, row.series.series, row.position, frame, mark)
          : undefined;
      // A path's observation is its point; one no scale places (a stack's zero
      // drawn at a log axis' end) is the path's vertex nearest the query.
      const bounds =
        part.kind === "trace"
          ? (observed ?? nearerEnd(hit.segment!, query))
          : (hit.box ?? observed);
      // Rectangle items name the part their clip draws, as item reports do.
      const box = geometry.kind === "rect" && bounds ? (cut(bounds, clip) ?? bounds) : bounds;
      if (!box) return undefined;
      return {
        drawn,
        key: drawn.mark,
        item: { part: row, names: undefined, box, distance: hit.distance, centre: hit.centre },
        series,
      };
    };
    return {
      candidate: hits.near && resolve(hits.near),
      // A fill covers what is under it whether or not it stands for an item.
      fill: hits.inside && (resolve(hits.inside) ?? null),
    };
  }

  /**
   * The item a shape of a mark picked by what it draws (`pickDrawn`)
   * stands for: its owner as the geometry records it, named by the mark's
   * lookup; at the hit's distance.
   */
  #named(mark: Mark, drawn: DrawnMark, g: number, hit: Hit, query: PickQuery): Picked | undefined {
    const part = this.#parts.partOf(mark, drawn, g, hit.index);
    const owner = part?.kind === "row" ? part.series : undefined;
    const found =
      owner &&
      mark.pickItem!(drawn, {
        ...query,
        // A highlight's selected copies' keys say so (model/highlight.ts).
        owner: { ...owner, selected: drawn.geometry[g]!.key.includes("\u0001on") },
      });
    const item = found?.candidate ?? found?.fill ?? undefined;
    return (
      item && {
        drawn,
        key: item.mark ?? drawn.mark,
        item: { ...item, distance: hit.distance, centre: hit.centre },
        series: item.part.kind === "row" ? item.part.series?.series : item.part.point?.series,
      }
    );
  }

  /**
   * The point of a mark with an index of its points (`nearby`) whose glyph
   * is nearest the query, within its reach plus `slop`; of glyphs as near
   * (the query inside several), the one painted on top.
   */
  #pickPoint(mark: Mark, drawn: DrawnMark, query: PickQuery): PickedItem | undefined {
    const { frame } = drawn;
    const { x, y, slop } = query;
    const { rowOf } = this.#kit;
    if (!frame || !mark.table) return undefined;
    // What tooltips look among: series shown, with rows (the query's only, if it names one).
    const shown = drawn.series.filter(
      (s) => !frame.hidden.has(s.key) && s.length > 0 && (query.series ?? s.key) === s.key,
    );
    // The index hands every point whose center is as near as the farthest
    // any glyph reaches, past `slop`, in paint order.
    const { inset } = mark;
    const far = Math.max(
      0,
      ...shown.map((s) => (inset ? Math.max(inset.x, inset.y) : (s.features?.points?.reach ?? 0))),
    );
    const found = {
      limit: far + slop,
      best: undefined as
        | { series: Series; position: number; reach: number; distance: number; lit: number }
        | undefined,
      take(
        { series, position, distance }: { series: Series; position: number; distance: number },
        _mark: Mark,
        lit = 0,
        over?: (a: number, b: number) => boolean,
      ) {
        const reach = mark.reach!(rowOf(series, position), series);
        const near = Math.max(0, distance - reach);
        const { best } = found;
        if (!(near <= slop) || (best && near > best.distance + TIE)) return;
        // As near: highlighted rows paint over the rest, then what paints later.
        if (best && near >= best.distance - TIE) {
          const later = best.series === series && over ? over(position, best.position) : true;
          if (lit !== best.lit ? lit < best.lit : !later) return;
        }
        found.best = { series, position, reach, distance: near, lit };
      },
    };
    mark.nearby!(shown, x, y, frame, found as unknown as Nearest);
    const { best } = found;
    if (!best) return undefined;
    const { series, position, reach, distance } = best;
    const row = rowOf(series, position);
    const at = pointBox(this.#kit, series, row, frame, mark);
    if (!at) return undefined;
    return {
      part: { kind: "row", table: mark.table, position: row, series: { series, position } },
      names: undefined,
      box: { x: at.x - reach, y: at.y - reach, width: 2 * reach, height: 2 * reach },
      distance,
    };
  }

  /**
   * The primitives of `geometry` at the query, by kind: the stroke or
   * point nearest it within reach (`near`), and the fill it is inside
   * (`inside`), each by its index, how far it is from the query (0 on or
   * inside it), its drawn box where it has one, and for paths the segment
   * hit.
   */
  #hit(
    geometry: Geometry,
    frame: Frame,
    clip: Readonly<Rect>,
    { x, y, slop }: Pick<PickQuery, "x" | "y" | "slop">,
    along?: "x" | "y",
    orient?: "x" | "y",
  ): Hits | undefined {
    switch (geometry.kind) {
      case "rect": {
        const { rects, count, edge, rounded } = geometry as RectGeometry;
        const half = edge ? edge.width / 2 : 0;
        const box = (i: number) => ({
          x: rects[i * 4]!,
          y: rects[i * 4 + 1]!,
          width: rects[i * 4 + 2]!,
          height: rects[i * 4 + 3]!,
        });
        // Rectangles painted later are on top, their outlines over every
        // fill. Kept to single precision, their edges are reached to within
        // it (a bin's top, where its inspection reads it).
        let held: Hit | undefined;
        let near: Hit | undefined;
        for (let i = count - 1; i >= 0; i--) {
          const w = rects[i * 4 + 2]! / 2;
          const h = rects[i * 4 + 3]! / 2;
          // From its middle.
          const [sx, sy] = [x - rects[i * 4]! - w, y - rects[i * 4 + 1]! - h];
          const [dx, dy] = [Math.abs(sx), Math.abs(sy)];
          if (!held && dx <= w + TIE && dy <= h + TIE)
            held = { index: i, distance: 0, box: box(i) };
          if (!(half > 0)) {
            if (held) break;
            continue;
          }
          // Outlines beyond reach of the query are not measured.
          if (dx > w + half + slop || dy > h + half + slop) continue;
          const r = box(i);
          const { sides } = edge!;
          const mask = sides === undefined ? 15 : typeof sides === "number" ? sides : sides[i]!;
          // An outline of every side is the fill's, its rounded end's corners
          // rounded by `c` as draw/rect.ts traces them (ends 1 to 4: top,
          // bottom, left, right, rounding corners 0 and 1, 2 and 3, 0 and 3,
          // 1 and 2).
          const end = sides === undefined && rounded ? rounded.ends[i]! : 0;
          const c = end ? Math.min(rounded!.radius, end < 3 ? w : h, end < 3 ? 2 * h : 2 * w) : 0;
          const bends = c > 0.5 ? [0, 3, 12, 9, 6][end]! : 0;
          // Corner k, clockwise from the top left (draw/rect.ts), moved `inset` into it.
          const cx = (k: number, inset = 0) =>
            k === 1 || k === 2 ? r.x + r.width - inset : r.x + inset;
          const cy = (k: number, inset = 0) => (k & 2 ? r.y + r.height - inset : r.y + inset);
          const take = (distance: number, centre: number) => {
            if (distance <= slop && (!near || before(distance, centre, near)))
              near = { index: i, distance, centre, box: r };
          };
          for (let k = 0; k < 4; k++) {
            if (!(mask & (1 << k))) continue;
            // Side k, from corner k to k + 1, less the arcs rounding them.
            const s = bends & (1 << k) ? c : 0;
            const e = bends & (1 << ((k + 1) % 4)) ? c : 0;
            const [ax, ay] = k & 1 ? [cx(k), cy(k, s)] : [cx(k, s), cy(k)];
            const [bx, by] = k & 1 ? [cx(k + 1), cy(k + 1, e)] : [cx(k + 1, e), cy(k + 1)];
            // Mitered where the side beside it is drawn: squared off half its
            // width past the corner (else square, and where an arc goes on).
            const [ux, uy] = [k === 0 ? 1 : k === 2 ? -1 : 0, k === 1 ? 1 : k === 3 ? -1 : 0];
            const m0 = !s && mask & (1 << ((k + 3) % 4)) ? half : 0;
            const m1 = !e && mask & (1 << ((k + 1) % 4)) ? half : 0;
            const [fx, fy, tx, ty] = [ax - ux * m0, ay - uy * m0, bx + ux * m1, by + uy * m1];
            // Shown as the clip shows it, miters and all; its centre line, the side's own.
            take(
              edgeOf(
                x,
                y,
                fx,
                fy,
                tx,
                ty,
                half,
                shownDistance(x, y, fx, fy, tx, ty, clip, half),
                true,
                true,
              ),
              shownDistance(x, y, ax, ay, bx, by, clip, half),
            );
            // The arc rounding corner k, toward the corner from the arc's centre.
            if (!s) continue;
            const [ox, oy] = [cx(k, c), cy(k, c)];
            if ((x - ox) * (cx(k) - ox) >= 0 && (y - oy) * (cy(k) - oy) >= 0) {
              const bent = Math.abs(Math.hypot(x - ox, y - oy) - c);
              take(Math.max(0, bent - half), bent);
            }
          }
        }
        return held || near ? { near, inside: held } : undefined;
      }
      case "point": {
        const { coords, count, radius, radii } = geometry as PointGeometry;
        let best: Hit | undefined;
        for (let i = 0; i < count; i++) {
          const r = radii ? radii[i]! : radius;
          const [cx, cy] = [coords[i * 2]!, coords[i * 2 + 1]!];
          const distance = Math.max(0, Math.hypot(cx - x, cy - y) - r);
          // Of points as near, the one painted last.
          if (distance <= slop && !(best && best.distance < distance))
            best = {
              index: i,
              distance,
              box: { x: cx - r, y: cy - r, width: 2 * r, height: 2 * r },
            };
        }
        return best && { near: best };
      }
      // Strokes are reached as the clip shows them, and not at all where
      // they have no width (renderers draw none).
      case "line": {
        const { path, strokeWidth } = geometry as LineGeometry;
        const half = strokeWidth / 2;
        const near =
          half > 0 ? nearestSegment(path, half + slop, x, y, half, along, clip) : undefined;
        return near && { near };
      }
      case "area":
        return areaHit(geometry as AreaGeometry, x, y, slop, along, orient, clip);
      case "rule": {
        const rule = geometry as RuleGeometry;
        const { x1, y1, x2, y2, strokeWidth } = rule;
        // Its label, drawn whatever the line's width and over it: text, which covers.
        const box = (rule.draw as typeof ruleDrawing).labelBox?.(rule, frame.theme.fontSize);
        if (box && inside(box, x, y)) return { inside: { index: 0, distance: 0, box } };
        const half = strokeWidth / 2;
        const shown = half > 0 ? shownDistance(x, y, x1, y1, x2, y2, clip, half) : Infinity;
        // Its ends are square.
        const distance = edgeOf(x, y, x1, y1, x2, y2, half, shown, true, true);
        return distance <= slop
          ? { near: { index: 0, distance, centre: shown, box: boxOf(x1, y1, x2, y2) } }
          : undefined;
      }
      case "segments": {
        const { coords, count, strokeWidth } = geometry as SegmentGeometry;
        const half = strokeWidth / 2;
        if (!(half > 0)) return undefined;
        let best: Hit | undefined;
        const reach = half + slop;
        // The last painted first, so that ties go to it.
        for (let i = count - 1; i >= 0; i--) {
          const x1 = coords[i * 4]!;
          const x2 = coords[i * 4 + 2]!;
          // Segments beyond reach of the query along either axis are not measured.
          if (x < Math.min(x1, x2) - reach || x > Math.max(x1, x2) + reach) continue;
          const y1 = coords[i * 4 + 1]!;
          const y2 = coords[i * 4 + 3]!;
          if (y < Math.min(y1, y2) - reach || y > Math.max(y1, y2) + reach) continue;
          const d = shownDistance(x, y, x1, y1, x2, y2, clip, half);
          // Their ends are square.
          const distance = edgeOf(x, y, x1, y1, x2, y2, half, d, true, true);
          if (distance <= slop && (!best || before(distance, d, best)))
            best = { index: i, distance, centre: d, box: boxOf(x1, y1, x2, y2) };
        }
        return best && { near: best };
      }
      case "text": {
        const { coords, labels, count, anchor } = geometry as TextGeometry;
        // Text marks write in the theme's text, as drawn.
        const paint = frame.theme.style.text;
        for (let i = count - 1; i >= 0; i--) {
          const box = textBox(
            {
              text: labels[i]!,
              x: coords[i * 2]!,
              y: coords[i * 2 + 1]!,
              anchor,
              baseline: "middle",
              angle: 0,
              paint,
            },
            frame,
            true,
          );
          if (inside(box, x, y)) return { inside: { index: i, distance: 0, box } };
        }
        return undefined;
      }
      case "labels": {
        const { items } = geometry as LabelsGeometry;
        for (let i = items.length - 1; i >= 0; i--) {
          const box = textBox(items[i]!, frame);
          if (inside(box, x, y)) return { inside: { index: i, distance: 0, box } };
        }
        return undefined;
      }
      default:
        return undefined;
    }
  }

  /**
   * The row a line's or area's path draws nearest the query along its axis,
   * from the segment hit (see `Hit.segment`): of a path in the order of its
   * series, of the eligible observations inside the segment's span and the
   * two bracketing it, in the segment's run, the nearest on screen (the
   * earliest of ties, see `closest`); of one drawn in another order, the
   * nearer of the segment's two ends' observations, or where those are not
   * known, the eligible observation nearest the query on screen.
   */
  #traced(
    part: Extract<DrawnPart, { kind: "trace" }>,
    table: Table | undefined,
    frame: Frame,
    hit: Hit,
    query: PickQuery,
    sorted: "x" | "y" | undefined,
  ): Extract<DrawnPart, { kind: "row" }> | undefined {
    const { rowOf, placeAt } = this.#kit;
    const { series: s, along, eligible, sameRun, order } = part;
    const [ax, ay, bx, by] = hit.segment!;
    const found = (k: number) => {
      if (!table) return undefined;
      const row = order ? order[k]! : rowOf(s, k);
      // A position in the series, where the row has one there (rows of an order may not).
      const position = order ? positionOf(s, row, rowOf) : k;
      return {
        kind: "row" as const,
        table,
        position: row,
        series: position >= 0 ? { series: s, position } : undefined,
      };
    };
    if (!sorted) {
      const { positions } = part;
      if (positions) {
        const near =
          Math.hypot(ax - query.x, ay - query.y) <= Math.hypot(bx - query.x, by - query.y);
        const k = positions[hit.index + (near ? 0 : 1)];
        return k !== undefined && eligible(rowOf(s, k)) ? found(k) : undefined;
      }
      // The eligible observation nearest the query on screen.
      let best = -1;
      let distance = Number.POSITIVE_INFINITY;
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        if (!eligible(row)) continue;
        const d = Math.hypot(
          frame.x.map(placeAt(s, "x", row)) - query.x,
          frame.y.map(placeAt(s, "y", row)) - query.y,
        );
        if (d < distance) [best, distance] = [k, d];
      }
      return best < 0 ? undefined : found(best);
    }
    const scale = frame[along];
    const [pa, pb, p] = along === "x" ? [ax, bx, query.x] : [ay, by, query.y];
    const [va, vb] = [scale.invert(pa), scale.invert(pb)];
    const [lo, hi] = va <= vb ? [va, vb] : [vb, va];
    const target = scale.invert(p);
    const length = order ? order.length : s.length;
    const rowAt = (k: number) => (order ? order[k]! : rowOf(s, k));
    const at = (k: number) => placeAt(s, along, rowAt(k));
    // The first position at or past `value` (past it with `after`).
    const first = (value: number, after: boolean) => {
      let [a, b] = [0, length];
      while (a < b) {
        const mid = (a + b) >>> 1;
        if (at(mid) < value || (after && at(mid) === value)) a = mid + 1;
        else b = mid;
      }
      return a;
    };
    // Measured on screen from the query, where an axis with breaks shows no break.
    const far = (k: number) => Math.abs(scale.map(at(k)) - p);
    // The first eligible position from `k` stepping `by`, before `end` and
    // no farther than `limit`, as inspections walk: past at most GAP_WALK
    // not, jumping those a break of the x axis hides (tracing joins over
    // them); -1 for none.
    const breaks = along === "x" && frame.x.breaks;
    const walk = (k: number, by: 1 | -1, end: number, limit = Number.POSITIVE_INFINITY) => {
      for (let n = 0; n < GAP_WALK; n++, k += by) {
        if (breaks)
          k =
            by < 0
              ? breaks.shownBefore(s.x, k, order ?? s.rows)
              : breaks.shownFrom(s.x, k, length, order ?? s.rows);
        if ((k - end) * by >= 0 || (limit < Number.POSITIVE_INFINITY && far(k) > limit)) break;
        if (eligible(rowAt(k))) return k;
      }
      return -1;
    };
    const [k0, k1] = [first(lo, false), first(hi, true)];
    // Inside the span: the eligible ones either side of the query's value.
    const t = Math.min(Math.max(first(target, false), k0), k1);
    const right = walk(t, 1, k1);
    const left = walk(t - 1, -1, k0 - 1);
    const [within] = closest([left, right], far);
    // And the two bracketing the span.
    const before = walk(k0 - 1, -1, -1);
    const after = walk(k1, 1, length);
    let candidates: number[];
    if (within >= 0)
      candidates = [
        left,
        right,
        ...[before, after].filter(
          (k) => k >= 0 && sameRun(rowAt(Math.min(k, within)), rowAt(Math.max(k, within))),
        ),
      ];
    else if (before >= 0 && after >= 0 && !sameRun(rowAt(before), rowAt(after)))
      // A segment between two runs is one of theirs: the one whose end it is nearer.
      candidates = [Math.abs(at(before) - lo) <= Math.abs(at(after) - hi) ? before : after];
    else candidates = [before, after];
    let [k, limit] = closest(candidates, far);
    // As inspections read them: of those as near before it in its run, the
    // earliest, walking through at most TIE_WALK eligible, it among them,
    // then on through those at its value to the first of them.
    for (
      let j = walk(k - 1, -1, -1, limit), n = 1;
      j >= 0 && sameRun(rowAt(j), rowAt(k)) && (n++ < TIE_WALK || at(j) === at(k));
      j = walk(k - 1, -1, -1, limit)
    )
      k = j;
    return k < 0 ? undefined : found(k);
  }
}

/** Text placed as `TextItem` places it, with the parts picking reads. */
export type TextLike = Pick<
  TextItem,
  "text" | "x" | "y" | "anchor" | "baseline" | "angle" | "paint" | "above"
> & {
  readonly box?: Rect | undefined;
};

/**
 * A primitive of a geometry at the query: its index, its distance, for a
 * stroke its centre line's (see `PickedItem`), its box, and a path's segment.
 */
interface Hit {
  index: number;
  distance: number;
  centre?: number | undefined;
  box?: Rect | undefined;
  /** For paths: the segment hit, its ends' pixels (index to index + 1). */
  segment?: readonly [number, number, number, number];
}

/** What a geometry has at the query: its stroke or point within reach, and the fill holding it. */
interface Hits {
  near?: Hit | undefined;
  inside?: Hit | undefined;
}

/** Whether `found`, painted under `best`, is picked before it (see `before`), or there is no `best`. */
function nearer(found: Picked | undefined, best: Picked | undefined): boolean {
  return !!found && (!best || before(found.item.distance, found.item.centre, best.item));
}

/**
 * Whether a stroke or point `distance` from the query (`centre` from a
 * stroke's centre line), painted under `over`, is picked before it: nearer
 * by its edge, or where the query is inside both strokes, by its centre
 * line, each by more than `TIE`. Otherwise what is painted over is.
 */
function before(
  distance: number,
  centre: number | undefined,
  over: { readonly distance: number; readonly centre?: number | undefined },
): boolean {
  return (
    distance < over.distance - TIE ||
    (distance === 0 &&
      over.distance === 0 &&
      centre !== undefined &&
      over.centre !== undefined &&
      centre < over.centre - TIE)
  );
}

/**
 * Of positions `ks` (-1 for none) of a series sorted along its axis, the
 * one nearest the query on screen (`far` measures it), the earliest of
 * those within `TIE_RATIO` of the nearest, as inspections read them; and
 * how far those may be.
 */
function closest(ks: readonly number[], far: (k: number) => number): [number, number] {
  let limit = Number.POSITIVE_INFINITY;
  for (const k of ks) if (k >= 0) limit = Math.min(limit, far(k) * (1 + TIE_RATIO));
  let best = -1;
  for (const k of ks) if (k >= 0 && (best < 0 || k < best) && far(k) <= limit) best = k;
  return [best, limit];
}

/** Where table row `row` is in `s`: by a scan, for rows a trace's order gives; -1 for none. */
function positionOf(s: Series, row: number, rowOf: PickKit["rowOf"]): number {
  for (let k = 0; k < s.length; k++) if (rowOf(s, k) === row) return k;
  return -1;
}

/**
 * Whether a trace's series is drawn in order along its axis: sorted there,
 * or placed in bands, which are drawn in band order.
 */
function sortedAlong(
  { series: s, along }: Extract<DrawnPart, { kind: "trace" }>,
  frame: Frame,
): boolean {
  return frame[along].bandwidth !== undefined || (along === "x" ? s.sorted : s.ySorted) === true;
}

/** The pixel of row `row` of `s` as its mark draws it, as a box of no size; undefined off the scales. */
export function pointBox(
  kit: PickKit,
  s: Series,
  row: number,
  frame: Frame,
  mark: Mark,
): Rect | undefined {
  // Where it is drawn: moved across its band by a mark spreading rows there.
  const [dx, dy] = mark.displace?.(s, row, frame) ?? [0, 0];
  const x = frame.x.map(kit.placeAt(s, "x", row)) + dx;
  const y = frame.y.map(kit.placeAt(s, "y", row)) + dy;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y, width: 0, height: 0 } : undefined;
}

/**
 * The segment of `path` nearest (x, y) within `reach`: curves flattened to
 * within 0.25 px, ranked as the picker ranks strokes (`before`); with
 * `dots`, only its runs of one point, which are drawn as dots; with
 * `square`, as an area's outline is drawn: its pieces square-ended, joined
 * round where they turn (the join paints only outside the turn, past the
 * one piece and before the other), its runs' ends square. Otherwise its
 * ends and joins are round. A path drawn in order along `along` is
 * searched only where it reaches the query there.
 */
function nearestSegment(
  path: LineGeometry["path"],
  reach: number,
  x: number,
  y: number,
  half: number,
  along: "x" | "y" | undefined,
  clip: Readonly<Rect>,
  dots = false,
  square = false,
): Hit | undefined {
  const { coords, count, starts, curved, controls } = path;
  const a = along === "y" ? 1 : 0;
  const at = a ? y : x;
  let best: Hit | undefined;
  // The last painted first, so that ties go to it.
  for (let r = starts.length - 1; r >= 0; r--) {
    const start = starts[r]!;
    const end = r + 1 < starts.length ? starts[r + 1]! : count;
    let [from, to] = [start, end - 1];
    if (along && end - start > 1) {
      // In pixels, the values run either way (a reversed or upward axis).
      const up = coords[(end - 1) * 2 + a]! >= coords[start * 2 + a]!;
      const [lo, hi] = [at - reach, at + reach];
      from = Math.max(start, seek(coords, a, start, end, up ? lo : hi, up) - 1);
      to = Math.min(end - 1, seek(coords, a, start, end, up ? hi : lo, up));
    }
    if (dots) to = from;
    for (let i = to - 1; i >= from; i--) {
      const [ax, ay, bx, by] = [
        coords[i * 2]!,
        coords[i * 2 + 1]!,
        coords[i * 2 + 2]!,
        coords[i * 2 + 3]!,
      ];
      const bent = curved && !Number.isNaN(controls[(i + 1) * 4]!);
      // Straight pieces beyond reach of the query along either axis are not measured.
      if (
        !bent &&
        (x < Math.min(ax, bx) - reach ||
          x > Math.max(ax, bx) + reach ||
          y < Math.min(ay, by) - reach ||
          y > Math.max(ay, by) + reach)
      )
        continue;
      let d: number;
      let distance: number;
      if (bent) [d, distance] = distanceToCurve(i, path, start, x, y, clip, half, square);
      else {
        d = shownDistance(x, y, ax, ay, bx, by, clip, half);
        distance = Math.max(0, d - half);
        if (square) {
          // Of no length, it paints nothing, and is not looked back from:
          // that would be once per repeat of a point.
          if (ax === bx && ay === by) continue;
          const [px, py] = cameFrom(path, start, i);
          distance = pieceEdge(x, y, px, py, ax, ay, bx, by, half, d);
        }
      }
      if (distance <= reach - half && (!best || before(distance, d, best)))
        best = { index: i, distance, centre: d, segment: [ax, ay, bx, by] };
    }
    // A run of one point is a dot.
    if (end - start === 1) {
      const [ax, ay] = [coords[start * 2]!, coords[start * 2 + 1]!];
      const d = shownDistance(x, y, ax, ay, ax, ay, clip, half);
      const distance = Math.max(0, d - half);
      if (d <= reach && (!best || before(distance, d, best)))
        best = { index: start, distance, centre: d, segment: [ax, ay, ax, ay] };
    }
  }
  return best;
}

/**
 * How far (x, y) is from the middle of a stroke `half` wide along the
 * segment from a to b, where `clip` shows it: from its point nearest
 * (x, y) where the stroke there reaches into the clip (round at the clip's
 * corners), else from the nearest of its part inside the clip; infinitely
 * far where the clip shows none of it.
 */
function shownDistance(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  clip: Readonly<Rect>,
  half: number,
): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const along = length > 0 ? ((x - ax) * dx + (y - ay) * dy) / length : 0;
  // The point nearest (x, y) of the part of the segment inside `box`, or undefined.
  const nearest = (box: Readonly<Rect>) => {
    const [t0, t1] = span(ax, ay, dx, dy, box);
    if (t0 > t1) return undefined;
    const t = Math.min(t1, Math.max(t0, along));
    return [ax + t * dx, ay + t * dy] as const;
  };
  const grown = {
    x: clip.x - half,
    y: clip.y - half,
    width: clip.width + 2 * half,
    height: clip.height + 2 * half,
  };
  let at = nearest(grown);
  if (at && outside(clip, at[0], at[1]) >= half) at = nearest(clip);
  return at ? Math.hypot(x - at[0], y - at[1]) : Number.POSITIVE_INFINITY;
}

/**
 * How far (x, y) is from the painted edge of a stroke `half` wide from a to
 * b, whose centre line is `shown` from it as the clip shows the stroke
 * (`shownDistance`): beside it, or past a round end, as the centre line
 * says; past a square end (`start`, `end`), from what that end paints,
 * where the clip shows it. Of no length with square ends, it paints nothing.
 */
function edgeOf(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  half: number,
  shown: number,
  start: boolean,
  end: boolean,
): number {
  const round = Math.max(0, shown - half);
  const [dx, dy] = [bx - ax, by - ay];
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return start && end ? Infinity : round;
  const along = ((x - ax) * dx + (y - ay) * dy) / length;
  if (!(along < 0 ? start : along > length && end)) return round;
  const across = Math.abs((x - ax) * dy - (y - ay) * dx) / length;
  return Math.max(
    round,
    Math.hypot(Math.max(0, -along, along - length), Math.max(0, across - half)),
  );
}

/**
 * The span of the segment from a, `dx` and `dy` long, inside `box`, as
 * fractions of its length (Liang and Barsky); empty where the first is
 * past the second.
 */
function span(
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  box: Readonly<Rect>,
): [number, number] {
  let [t0, t1] = [0, 1];
  for (let edge = 0; edge < 4; edge++) {
    // Toward the edge (p) and how far inside it a is (q): left, right, top, bottom.
    const p = edge === 0 ? -dx : edge === 1 ? dx : edge === 2 ? -dy : dy;
    const q =
      edge === 0
        ? ax - box.x
        : edge === 1
          ? box.x + box.width - ax
          : edge === 2
            ? ay - box.y
            : box.y + box.height - ay;
    if (p === 0) {
      if (q < 0) return [1, 0];
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return [t0, t1];
}

/** How far (x, y) is from `box`: 0 inside it. */
function outside(box: Readonly<Rect>, x: number, y: number): number {
  return Math.hypot(
    Math.max(box.x - x, 0, x - box.x - box.width),
    Math.max(box.y - y, 0, y - box.y - box.height),
  );
}

/**
 * In a run of points `[start, end)` ordered along coordinate `a` (0 for x,
 * 1 for y), ascending (`up`) or descending, the first point at or past `value`.
 */
function seek(
  coords: Float32Array,
  a: number,
  start: number,
  end: number,
  value: number,
  up: boolean,
): number {
  let [lo, hi] = [start, end];
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const v = coords[mid * 2 + a]!;
    if (up ? v < value : v > value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The cubic curve from point `i` of `path` to the next, through the next's
 * control points, flattened into pieces within 0.25 px of it: how many,
 * and the point ending the kth.
 */
function cubic(
  { coords, controls }: LineGeometry["path"],
  i: number,
): [number, (k: number) => [number, number]] {
  const [ax, ay, bx, by] = [
    coords[i * 2]!,
    coords[i * 2 + 1]!,
    coords[i * 2 + 2]!,
    coords[i * 2 + 3]!,
  ];
  const [c1x, c1y, c2x, c2y] = [
    controls[i * 4 + 4]!,
    controls[i * 4 + 5]!,
    controls[i * 4 + 6]!,
    controls[i * 4 + 7]!,
  ];
  // A chord of n strays at most 3d / 4n² from it, d the larger of its
  // second differences.
  const d = Math.max(
    Math.hypot(ax - 2 * c1x + c2x, ay - 2 * c1y + c2y),
    Math.hypot(c1x - 2 * c2x + bx, c1y - 2 * c2y + by),
  );
  const n = Math.max(1, Math.ceil(Math.sqrt(3 * d)));
  return [
    n,
    (k) => {
      const t = k / n;
      const u = 1 - t;
      return [
        u * u * u * ax + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * bx,
        u * u * u * ay + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * by,
      ];
    },
  ];
}

/**
 * How far (x, y) is from the centre line of what `clip` shows of a stroke
 * `half` wide along the curve from point `i` of `path` (in its run from
 * `start`) to the next, and from its edge: with `square`, as an area's
 * outline pieces (`pieceEdge`).
 */
function distanceToCurve(
  i: number,
  path: LineGeometry["path"],
  start: number,
  x: number,
  y: number,
  clip: Readonly<Rect>,
  half: number,
  square: boolean,
): [number, number] {
  const [n, at] = cubic(path, i);
  let [px, py] = square ? cameFrom(path, start, i) : [0, 0];
  let [centre, edge] = [Infinity, Infinity];
  let [ax, ay] = at(0);
  for (let k = 1; k <= n; k++) {
    const [bx, by] = at(k);
    const d = shownDistance(x, y, ax, ay, bx, by, clip, half);
    centre = Math.min(centre, d);
    edge = Math.min(
      edge,
      square ? pieceEdge(x, y, px, py, ax, ay, bx, by, half, d) : Math.max(0, d - half),
    );
    [px, py, ax, ay] = [ax, ay, bx, by];
  }
  return [centre, edge];
}

/**
 * Where an area's outline comes from into point `i` of `path`, in its run
 * from `start`: the point before it, of a straight piece, or of a curve's
 * last piece as flattened; NaN at the run's start.
 */
function cameFrom(path: LineGeometry["path"], start: number, i: number): [number, number] {
  const { coords, curved, controls } = path;
  let p = i - 1;
  while (p >= start && coords[p * 2] === coords[i * 2] && coords[p * 2 + 1] === coords[i * 2 + 1])
    p--;
  if (p < start) return [NaN, NaN];
  if (curved && !Number.isNaN(controls[(p + 1) * 4]!)) {
    const [n, at] = cubic(path, p);
    return at(n - 1);
  }
  return [coords[p * 2]!, coords[p * 2 + 1]!];
}

/**
 * `edgeOf` for a piece of an area's outline from a to b, coming from p (NaN
 * at its run's start): square-ended, but where it turns from p, round past
 * the piece before; the round join paints only there, and before this one.
 */
function pieceEdge(
  x: number,
  y: number,
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  half: number,
  d: number,
): number {
  const turn = (ax !== bx || ay !== by) && (x - ax) * (ax - px) + (y - ay) * (ay - py) >= 0;
  return edgeOf(x, y, ax, ay, bx, by, half, d, !turn, true);
}

/**
 * What an area has at (x, y): its fill, where the point is inside it as
 * `traceArea` (draw/area.ts) outlines it and the renderers fill it (each run
 * of its upper edge, then back along its lower edge's run of the same index
 * or down to the baseline, by the nonzero rule), hit at the upper edge's
 * segment nearest the query across the area; and its outlined upper edge
 * within reach, as a line is, or without an outline, the dots isolated
 * points are drawn as.
 */
function areaHit(
  area: AreaGeometry,
  x: number,
  y: number,
  slop: number,
  along: "x" | "y" | undefined,
  orient: "x" | "y" | undefined,
  clip: Readonly<Rect>,
): Hits | undefined {
  const { upper, lower, baseline, stroke, strokeWidth } = area;
  // Across the axis the area runs along (`orient`): a ray from the query
  // that way crosses its outline's edges, each counted by its direction
  // where it passes the query. Its outline is searched along `along`, the
  // axis it is ordered along, if it is.
  const a = orient === "y" ? 1 : 0;
  const [p, q] = a ? [y, x] : [x, y];
  let winding = 0;
  // Edges the query is on, to within single precision: on the outline is
  // inside too (a stack's zeros, drawn as a line along the axis).
  let edges = 0;
  // The nearest top edge of the runs the query is inside, each as filled
  // alone (of a row of notched boxes, its own); the whole outline says
  // whether it is filled.
  let top: { w: number; index: number } | undefined;
  const cross = (u0: number, u1: number, w: number) => {
    if (Math.abs(w - q) <= TIE) edges++;
    if (w > q && ((u0 <= p && p < u1) || (u1 <= p && p < u0))) winding += u1 > u0 ? 1 : -1;
  };
  // An edge across the axis, at the query's place along it.
  const across = (w0: number, w1: number) => {
    if (Math.min(w0, w1) - TIE <= q && q <= Math.max(w0, w1) + TIE) edges++;
  };
  // A straight edge between two pixels.
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const [u0, w0, u1, w1] = a ? [y0, x0, y1, x1] : [x0, y0, x1, y1];
    if (!(Math.min(u0, u1) <= p && p <= Math.max(u0, u1))) return;
    if (u0 === u1) across(w0, w1);
    else cross(u0, u1, w0 + ((p - u0) / (u1 - u0)) * (w1 - w0));
  };
  // Segment i of a path, from point i to i + 1 or back (`back`).
  const segment = (path: LineGeometry["path"], i: number, back: boolean, edge: boolean) => {
    const { coords } = path;
    const [u0, u1] = [coords[i * 2 + a]!, coords[i * 2 + 2 + a]!];
    if (!(Math.min(u0, u1) <= p && p <= Math.max(u0, u1))) return;
    if (u0 === u1) {
      across(coords[i * 2 + 1 - a]!, coords[i * 2 + 3 - a]!);
      return;
    }
    const w = crossingAt(path, a, i, p);
    if (back) cross(u1, u0, w);
    else cross(u0, u1, w);
    if (edge && !(top && Math.abs(top.w - q) <= Math.abs(w - q))) top = { w, index: i };
  };
  const u = upper.coords;
  for (let r = 0; r < upper.starts.length; r++) {
    const start = upper.starts[r]!;
    const end = r + 1 < upper.starts.length ? upper.starts[r + 1]! : upper.count;
    if (end - start < 2) continue;
    const [kept, before, seen] = [top, winding, edges];
    for (let i = start; i < end - 1; i++) segment(upper, i, false, true);
    const [fx, fy, lx, ly] = [u[start * 2]!, u[start * 2 + 1]!, u[(end - 1) * 2]!, u[end * 2 - 1]!];
    if (lower && r < lower.starts.length) {
      const l = lower.coords;
      const from = lower.starts[r]!;
      const to = r + 1 < lower.starts.length ? lower.starts[r + 1]! : lower.count;
      line(lx, ly, l[(to - 1) * 2]!, l[to * 2 - 1]!);
      for (let i = to - 2; i >= from; i--) segment(lower, i, true, false);
      line(l[from * 2]!, l[from * 2 + 1]!, fx, fy);
    } else {
      line(lx, ly, lx, baseline);
      line(lx, baseline, fx, baseline);
      line(fx, baseline, fx, fy);
    }
    // A run the query is outside of has no say in the edge.
    if (winding === before && edges === seen) top = kept;
  }
  // An area of no fill (a highlight's outline drawn apart) is its outline.
  let held: Hit | undefined;
  if ((winding !== 0 || edges > 0) && top && area.fillOpacity > 0) {
    const { w, index: i } = top;
    held = {
      index: i,
      distance: 0,
      segment: [u[i * 2]!, u[i * 2 + 1]!, u[i * 2 + 2]!, u[i * 2 + 3]!],
      box: a ? boxOf(w, p, w, p) : boxOf(p, w, p, w),
    };
  }
  // Its outline is painted over its fill, its runs ending square unless
  // it has isolated points, whose dots round every end (draw/area.ts).
  const half = strokeWidth / 2;
  let isolated = false;
  for (let r = 0; r < upper.starts.length && !isolated; r++)
    isolated =
      (r + 1 < upper.starts.length ? upper.starts[r + 1]! : upper.count) - upper.starts[r]! === 1;
  const near =
    strokeWidth > 0
      ? nearestSegment(upper, half + slop, x, y, half, along, clip, !stroke, !isolated)
      : undefined;
  return held || near ? { near, inside: held } : undefined;
}

/** The end of a segment nearer (x, y), as a box of no size. */
function nearerEnd(
  [ax, ay, bx, by]: readonly [number, number, number, number],
  { x, y }: { x: number; y: number },
): Rect {
  const near = Math.hypot(ax - x, ay - y) <= Math.hypot(bx - x, by - y);
  return { x: near ? ax : bx, y: near ? ay : by, width: 0, height: 0 };
}

/**
 * Where segment i of a path (from point i to i + 1) is at `at` along
 * coordinate `a` (0 for x, 1 for y): its other coordinate there, on the
 * curve drawn where the segment is curved (monotone along its axis).
 */
function crossingAt(path: LineGeometry["path"], a: number, i: number, at: number): number {
  const { coords, curved, controls } = path;
  const [u0, u1] = [coords[i * 2 + a]!, coords[i * 2 + 2 + a]!];
  const [w0, w1] = [coords[i * 2 + 1 - a]!, coords[i * 2 + 3 - a]!];
  const c = (i + 1) * 4;
  return curved && !Number.isNaN(controls[c]!)
    ? curveAt(
        [u0, controls[c + a]!, controls[c + 2 + a]!, u1],
        [w0, controls[c + 1 - a]!, controls[c + 3 - a]!, w1],
        at,
      )
    : w0 + ((at - u0) / (u1 - u0)) * (w1 - w0);
}

/**
 * Where a cubic curve, monotone in its first coordinate `u` (the four
 * points' u), reaches `at` in it: its other coordinate `w` there, found by
 * bisection to well within a pixel.
 */
function curveAt(u: readonly number[], w: readonly number[], at: number): number {
  const cubic = (p: readonly number[], t: number) => {
    const s = 1 - t;
    return s * s * s * p[0]! + 3 * s * s * t * p[1]! + 3 * s * t * t * p[2]! + t * t * t * p[3]!;
  };
  const up = u[3]! >= u[0]!;
  let [lo, hi] = [0, 1];
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (cubic(u, mid) < at === up) lo = mid;
    else hi = mid;
  }
  return cubic(w, (lo + hi) / 2);
}

/**
 * The box placed text takes, as the chart lays it out: its width measured
 * in its font, its lines' height, its anchor and baseline, or the box of
 * its background where it has one; turned, the box around it.
 */
export function textBox(item: TextLike, frame: Pick<Frame, "measure">, block = false): Rect {
  if (item.box) return turned(item.box, item);
  const { paint } = item;
  const lines = item.text.split("\n");
  const width = Math.max(...lines.map((line) => frame.measure(line, paint.css)));
  const height = lines.length * paint.lineHeight;
  const x = item.x - (item.anchor === "middle" ? width / 2 : item.anchor === "end" ? width : 0);
  // A text item's point places its first line, the rest below it; a text
  // mark's (`block`) centers all of them.
  const y =
    item.y -
    (item.baseline === "middle"
      ? (block ? height : paint.lineHeight) / 2
      : item.baseline === "alphabetic"
        ? (item.above ?? paint.size * 0.8)
        : 0);
  return turned({ x, y, width, height }, item);
}

/** The box around `box` turned `angle` degrees about (x, y). */
function turned(box: Rect, { x, y, angle }: { x: number; y: number; angle: number }): Rect {
  if (!angle) return box;
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const corners = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ].map(([cx, cy]) => [
    x + (cx! - x) * cos - (cy! - y) * sin,
    y + (cx! - x) * sin + (cy! - y) * cos,
  ]);
  const xs = corners.map(([cx]) => cx!);
  const ys = corners.map(([, cy]) => cy!);
  return boxOf(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
}

/**
 * What layout marks pick (their records' `layout`): the item `itemAt` finds
 * under the query, as tooltips find items, at the point its tooltip points
 * to: a row of a mark whose items are rows (of the layer it is in, for a
 * map's or a 3D box's layers), else named by its key's parts after its
 * mark's. `itemAt` tests the items' own shapes (points within a few
 * pixels, as their tooltips find them), so the distance is 0: a panel
 * holds one layout mark, so no distance ranks its items against another
 * mark's.
 */
export function pickLayout(
  drawn: DrawnMark,
  query: PickQuery,
  items?: ItemViews,
): PickedItem | undefined {
  const { layout } = drawn;
  // While a drill plays, as its frame draws the items.
  const item =
    layout &&
    (items ? items.itemAt(drawn.panel, layout, query.x, query.y) : layout.itemAt(query.x, query.y));
  return item && layoutItem(drawn, item);
}

/** A layout mark's item as picked: a row of its table (or its layer's), or the group it draws. */
export function layoutItem(drawn: DrawnMark, item: LayoutItem): PickedItem | undefined {
  const mark: LayoutMark | undefined = drawn.layoutMark;
  if (!mark) return undefined;
  const box = { x: item.px, y: item.py, width: 0, height: 0 };
  // A map or 3D box of one layer gives its items no layer.
  const k = item.layer ?? (mark.layers?.length === 1 ? 0 : undefined);
  const layer = k === undefined ? mark : mark.layers?.[k];
  if (layer?.rowItems && layer.table && item.row !== undefined) {
    const key = k === undefined ? undefined : (layer.spec.id ?? mark.indices?.[k] ?? k);
    return {
      part: { kind: "row", table: layer.table, position: item.row },
      names: undefined,
      box,
      distance: 0,
      ...(key !== undefined && key !== drawn.mark && { mark: key }),
    };
  }
  const names = (JSON.parse(item.key) as KeyPart[]).slice(1);
  return { part: { kind: "group", key: item.key }, names, box, distance: 0 };
}
