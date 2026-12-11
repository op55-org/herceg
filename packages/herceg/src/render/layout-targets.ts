// The targets native titles in static SVG put on layout marks' items
// (render/titles.ts): what each item paints, in the order the items stack,
// the later over the earlier, as picking reads them. They follow the last
// geometry drawing items, before the labels: a slice's, stage's, tile's,
// sector's, or Sankey node's or link's outline, which is its shape as
// drawn; what a network says each node and link paints (`paints`), its
// outline reaching past it to be easy to point at; a gauge's dial and
// bands; a radar's dots, or without them, a circle around each value.

import { ArcPath, traceArcs } from "../draw/arc.ts";
import { symbolPath } from "../draw/symbols.ts";
import type { LayoutItem, LayoutResult } from "../marks/layout-mark.ts";
import { isClearColor } from "../scale/color.ts";
import type { ArcGeometry, Geometry, PointGeometry } from "../scene/scene.ts";
import { glyphPieces, OBSERVATION, outline, type Piece } from "./item-targets.ts";

/** An item's target: the item, and what takes the pointer for it. */
export interface LayoutTarget {
  readonly item: LayoutItem;
  readonly pieces: readonly Piece[];
  readonly after?: Geometry;
}

/**
 * The targets of the items `result` laid out for a mark of type `type`
 * in the order they are written, and the geometry they follow; none for
 * marks of other types.
 */
export function layoutTargets(
  type: string,
  result: LayoutResult,
): { after: Geometry | undefined; targets: Iterable<LayoutTarget> } {
  const { geometry } = result;
  const last = (kind: Geometry["kind"]) => geometry.findLast((g) => g.kind === kind);
  switch (type) {
    case "pie":
    case "funnel":
      return { after: last(type === "pie" ? "arc" : "rect"), targets: published(result) };
    case "treemap":
    case "sunburst":
      return {
        after: last(type === "treemap" ? "rect" : "arc"),
        targets: outlined(result, range(result.count)),
      };
    case "sankey": {
      // Nodes are drawn over their links' ends; later links over earlier ones.
      const kinds = range(result.count).map((i) => result.itemBounds?.(i)?.kind);
      const order = [
        ...range(result.count).filter((i) => kinds[i] === "link"),
        ...range(result.count).filter((i) => kinds[i] !== "link"),
      ];
      return { after: last("rect"), targets: outlined(result, order) };
    }
    case "graph":
      return { after: last("point"), targets: painted(result) };
    case "map":
    case "geopoint":
    case "geoshape":
      return { after: geometry.at(-1), targets: painted(result) };
    case "gauge":
      return { after: last("arc"), targets: dial(result) };
    case "radar": {
      const dots = geometry.filter((g): g is PointGeometry => g.kind === "point");
      return {
        after: last("point") ?? last("line"),
        targets: dots.length ? dotted(result, dots) : around(result),
      };
    }
    default:
      return { after: undefined, targets: [] };
  }
}

/** Pie slices and funnel stages with room to show (`items`), each its outline. */
function* published(result: LayoutResult): Iterable<LayoutTarget> {
  for (const { key } of result.items?.() ?? []) {
    const item = result.item(result.indexOf(key));
    yield { item, pieces: [{ d: item.outline, stroke: "" }] };
  }
}

/**
 * The items at places `order` in reading order that are painted (filled,
 * at some opacity, in a color with some alpha), each its outline.
 */
function* outlined(result: LayoutResult, order: readonly number[]): Iterable<LayoutTarget> {
  for (const i of order) {
    const item = result.item(i);
    if (!item.unpainted && !isClearColor(item.color))
      yield { item, pieces: [{ d: item.outline, stroke: "" }] };
  }
}

/** Networks' nodes and links, and maps' points and regions, as they paint within the room. */
function* painted(result: LayoutResult): Iterable<LayoutTarget> {
  for (const { index, d, filled, width, after, evenodd, round } of result.paints?.() ?? []) {
    if (result.itemBounds && !result.itemBounds(index)) continue;
    // A link's segments meet butt to butt, and its bow encloses nothing.
    const stroke = width > 0 ? outline(width) + (round ? ' stroke-linejoin="round"' : "") : "";
    yield {
      item: result.item(index),
      ...(after && { after }),
      pieces: [
        filled
          ? { d, stroke, ...(evenodd && { evenodd }) }
          : { d, stroke, hollow: true, ...(evenodd && { evenodd }) },
      ],
    };
  }
}

/** A gauge's one item: its dial's track and value arc, and its bands, as drawn. */
function* dial(result: LayoutResult): Iterable<LayoutTarget> {
  if (result.count === 0) return;
  const path = new ArcPath();
  for (const g of result.geometry)
    if (g.kind === "arc") traceArcs(path, g as ArcGeometry, range((g as ArcGeometry).count));
  if (path.d) yield { item: result.item(0), pieces: [{ d: path.d, stroke: "" }] };
}

/**
 * A radar's values as their dots paint them: each shown series' dots are
 * a geometry of their own, in reading order, as its values are.
 */
function* dotted(result: LayoutResult, dots: readonly PointGeometry[]): Iterable<LayoutTarget> {
  let index = 0;
  for (const g of dots)
    for (let k = 0; k < g.count; k++)
      yield { item: result.item(index++), pieces: glyphPieces(g, k) };
}

/** A radar's values drawn without dots: a circle around each, as a line's observations have. */
function* around(result: LayoutResult): Iterable<LayoutTarget> {
  for (let i = 0; i < result.count; i++) {
    const item = result.item(i);
    yield {
      item,
      pieces: [{ d: symbolPath("circle", item.px, item.py, OBSERVATION), stroke: "" }],
    };
  }
}

/** 0, 1, ..., `count` - 1. */
const range = (count: number) => Array.from({ length: count }, (_, i) => i);
