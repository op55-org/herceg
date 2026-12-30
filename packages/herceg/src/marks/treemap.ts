import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { labelsDrawing, type PlainLabel, plainLabels } from "../draw/labels.ts";
import {
  SPLIT_LEFT,
  SPLIT_RIGHT,
  type TileGeometry,
  tileDrawing,
  tilePath,
} from "../draw/tiles.ts";
import { labelFor } from "../layout/text.ts";
import { CUT_LEFT, CUT_RIGHT, layoutTreemap } from "../layout/treemap.ts";
import { TREEMAP_NAMES } from "../options/names.ts";
import { contrastingText, overColor } from "../scale/color.ts";
import type { Geometry, LabelsGeometry, TextItem } from "../scene/scene.ts";
import type { Frozen, TreemapSpec } from "../spec/spec.ts";
import type { TextStyle } from "../spec/style.ts";
import { surface } from "../theme.ts";
import { tableMark } from "./build.ts";
import type { TreeLabelPartOf } from "./encoding.ts";
import { HierarchyMark, keyedBatches, type TreeBatch } from "./hierarchy-mark.ts";
import type { ItemInfo, LayoutFrame, LayoutItem, LayoutResult } from "./layout-mark.ts";
import { DIM, type TableMark } from "./mark.ts";
import { refuseValues } from "./still.ts";
import type { TreeTooltip } from "./tooltip-fields.ts";
import type { TreePaintOptions } from "./tree-paint.ts";

/**
 * A treemap's names (see `TreemapLabelsSpec`): in each rectangle's top-left
 * corner or center, saying `content` in `style`; `parents: false` names
 * only rectangles drawn without others inside them.
 */
export interface TreemapLabels<S extends Schema> {
  at?: "top-left" | "center";
  parents?: boolean;
  content?: readonly TreeLabelPartOf<keyof S & string>[];
  style?: TextStyle;
}

export type TreemapOptions<S extends Schema> = (
  | {
      /** Category fields from the outermost group in; a row ends at its first missing one, and is left out without the first. */
      path: readonly CategoryField<S>[];
      node?: never;
      parent?: never;
    }
  | {
      /** Category field naming each row's node; rows without a parent are top-level. */
      node: CategoryField<S>;
      parent: CategoryField<S>;
      path?: never;
    }
) &
  TreePaintOptions<CategoryField<S>> & {
    /** Number field summed over each node's rows; without it, rows count. */
    value?: NumberField<S>;
    /** Names inside the rectangles that have room for them; true by default. */
    labels?: boolean | TreemapLabels<S>;
    /**
     * How children fill their parent: in rows kept close to square
     * ("squarify", the default), or sliced along x, their children along
     * y, and so on ("slice-dice": a Marimekko's columns and cells).
     */
    tile?: "squarify" | "slice-dice";
    /** Pixels between siblings; 2 by default. */
    gap?: number;
    /**
     * What tooltips show besides an item's value: fields of the row it is
     * (where it is one row), its content and heading, which `{ path: true }`
     * writes its levels in.
     */
    tooltip?: TreeTooltip<S>;
    /** What the chart's description says of the marks, in place of its own words; `false`: none. */
    description?: string | false;
    id?: string;
    /** With the chart's `panels`, the id of the panel the treemap has to itself. */
    panel?: string;
  };

/** Space between neighboring rectangles, in pixels, unless `gap` says. */
const GAP = 2;
/** Inset of labels from their rectangle's corner. */
const INSET = 4;
/** How opaque rectangles drawn with others inside them are, by default. */
const CONTAINER_OPACITY = 0.22;

export class TreemapMark extends HierarchyMark<TreemapSpec> {
  constructor(input: TreemapSpec, table: Table) {
    super(input, table);
    const { tile, gap } = this.spec;
    if (tile !== undefined && tile !== "squarify" && tile !== "slice-dice")
      throw this.fail(
        "tile",
        `expected "squarify" or "slice-dice"; received ${JSON.stringify(tile)}`,
      );
    this.pixels(gap, "gap");
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const { theme } = frame;
    const { data, labels } = this;
    const read = this.read(frame);
    const { root, view, shown, counts, crumbs, itemOf } = read;
    const { tree, group } = view;
    const levels = this.spec.levels ?? Number.POSITIVE_INFINITY;

    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    // Parents keep a strip along their top for their names where children are drawn in them.
    let header = 0;
    if (labels.on && labels.parents)
      for (let depth = 1; depth < Math.min(tree.height, levels); depth++) {
        const level = view.prefix.length + depth;
        header = Math.max(header, (labels.styled ? labels.height(frame, level) : lineHeight) + 2);
      }
    const gap = this.spec.gap ?? GAP;
    const boxes = new Float64Array(tree.size * 4);
    const cuts = new Uint8Array(tree.size);
    const middles = new Float64Array(tree.size * 4);
    layoutTreemap(
      tree,
      shown,
      read.bounds,
      {
        inner: gap,
        outer: 0,
        top: header,
        tile: this.spec.tile,
        byValue: data.byValue,
        levels: this.spec.levels,
      },
      boxes,
      cuts,
      middles,
    );

    const drawn: number[] = [];
    // Rectangles drawn with others inside them.
    const container = new Uint8Array(tree.size);
    for (let at = 1; at < tree.size; at++) {
      const node = tree.order[at]!;
      if (!(boxes[node * 4 + 2]! > 0 && boxes[node * 4 + 3]! > 0)) continue;
      drawn.push(node);
      container[tree.parent[node]!] = 1;
    }
    const fills: (string | undefined)[] = [];
    const opacities = new Float64Array(tree.size);
    for (const node of drawn) {
      const { fill, opacity } = read.paintOf(node, container[node] ? CONTAINER_OPACITY : 1);
      fills[node] = fill;
      opacities[node] = opacity;
    }

    // With a selection highlighted, a rectangle without others inside its
    // selected share fills it from its left edge, the rest of it dimmed;
    // others none of whose rows it holds are dimmed.
    const share = (node: number) => (counts && !container[node] ? data.shareOf(counts, node) : 1);
    // Parents first, so their children are drawn over them; then by color
    // group (the legend's order), the dimmed before the lit, and by look.
    interface Batch extends TreeBatch {
      nodes: number[];
      parts: number[];
      fill: string;
      opacity: number;
    }
    const batches = new Map<string, Batch>();
    // Siblings come one after another and mostly share a batch: the last
    // one is checked before a key is made.
    let last: Batch | undefined;
    let lastKey = { depth: -1, container: 0, dim: false };
    const add = (node: number, part: number, dim: boolean) => {
      const fill = fills[node];
      if (fill === undefined) return;
      const opacity = opacities[node]! * (dim ? DIM : 1);
      const depth = tree.depth[node]!;
      let batch =
        last &&
        lastKey.depth === depth &&
        lastKey.container === container[node] &&
        lastKey.dim === dim &&
        last.fill === fill &&
        last.opacity === opacity
          ? last
          : undefined;
      const role = container[node] ? "groups" : "leaves";
      const key = batch ? "" : `${depth}\u0000${role}\u0000${dim}\u0000${fill}\u0000${opacity}`;
      batch ??= batches.get(key);
      if (!batch) {
        batch = {
          name: `treemap-${role}-${depth}`,
          dim,
          order: [depth, group[node]!, dim ? 0 : 1, batches.size],
          nodes: [],
          parts: [],
          fill,
          opacity,
        };
        batches.set(key, batch);
      }
      last = batch;
      lastKey = { depth, container: container[node]!, dim };
      batch.nodes.push(node);
      batch.parts.push(part);
    };
    // Parts: 0 the whole, 1 the selected share from the left, 2 the rest.
    for (const node of drawn) {
      if (!counts) add(node, 0, false);
      else if (container[node]) add(node, 0, counts.hits[node] === 0);
      else {
        const part = share(node);
        if (part < 1) add(node, part > 0 ? 2 : 0, true);
        if (part > 0) add(node, part < 1 ? 1 : 0, false);
      }
    }
    const geometry: Geometry[] = crumbs ? [...crumbs.geometry] : [];
    for (const [key, { nodes, parts, fill, opacity }] of keyedBatches(batches.values())) {
      const rects = new Float32Array(nodes.length * 4);
      const sides = new Uint8Array(nodes.length);
      const splits = parts.some((part) => part > 0) ? new Float64Array(nodes.length) : undefined;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!;
        const at = node * 4;
        let x = boxes[at]!;
        let w = boxes[at + 2]!;
        let cut = cuts[node]!;
        // A part's side at the split is no gap: it meets the other part
        // there, one number for both, which the canvas rounds once.
        if (parts[i]) {
          const right = x + w;
          const split = x + w * share(node);
          splits![i] = split;
          if (parts[i] === 1) {
            w = split - x;
            cut = (cut & ~CUT_RIGHT) | SPLIT_RIGHT;
          } else {
            x = split;
            w = right - split;
            cut = (cut & ~CUT_LEFT) | SPLIT_LEFT;
          }
        }
        rects[i * 4] = x;
        rects[i * 4 + 1] = boxes[at + 1]!;
        rects[i * 4 + 2] = w;
        rects[i * 4 + 3] = boxes[at + 3]!;
        sides[i] = cut;
      }
      geometry.push({
        kind: "rect",
        draw: tileDrawing,
        key,
        fill,
        fillOpacity: opacity,
        rects,
        count: nodes.length,
        cuts: sides,
        middles,
        nodes: Uint32Array.from(nodes),
        gap,
        splits,
      } as TileGeometry);
    }
    if (labels.on)
      geometry.push(
        ...this.#drawLabels(
          read,
          drawn,
          boxes,
          container,
          fills,
          opacities,
          header,
          frame,
          font,
          lineHeight,
        ),
      );

    const placed = (node: number): LayoutItem => {
      // Its box as its tile is drawn, in single precision.
      const [x, y, w, h] = Float32Array.from(boxes.subarray(node * 4, node * 4 + 4));
      return {
        ...itemOf(node, fills[node], opacities[node]!),
        px: x! + w! / 2,
        py: y! + h! / 2,
        outline: tilePath(x!, y!, w!, h!),
      };
    };
    const inside = (node: number, px: number, py: number) => {
      const i = node * 4;
      return (
        px >= boxes[i]! &&
        px < boxes[i]! + boxes[i + 2]! &&
        py >= boxes[i + 1]! &&
        py < boxes[i + 1]! + boxes[i + 3]!
      );
    };
    const navigation = data.navigation(
      frame.id,
      view,
      shown,
      (node) => boxes[node * 4 + 2]! > 0 && boxes[node * 4 + 3]! > 0,
      placed,
    );
    let infos: ItemInfo[] | undefined;
    return {
      geometry,
      // Each drawn rectangle as drawn (gaps taken), in reading order.
      items() {
        infos ??= Array.from({ length: navigation.count }, (_, i) => {
          const node = navigation.node(i);
          const [x, y, width, height] = boxes.subarray(node * 4, node * 4 + 4);
          return { ...read.infoOf(node), box: { x: x!, y: y!, width: width!, height: height! } };
        });
        return infos;
      },
      itemAt(px, py) {
        // Down from the root to the deepest node under the point.
        let node = 0;
        for (;;) {
          let next = -1;
          for (let c = tree.childStart[node]!; c < tree.childStart[node + 1]!; c++) {
            const child = tree.children[c]!;
            if (shown[child]! > 0 && boxes[child * 4 + 2]! > 0 && inside(child, px, py))
              next = child;
          }
          if (next < 0) break;
          node = next;
        }
        return node === 0 ? undefined : placed(node);
      },
      // Not spread: that would read `count` and order every node now.
      get count() {
        return navigation.count;
      },
      item: navigation.item,
      indexOf: navigation.indexOf,
      ...read.result,
      holdsRows: (key, of) => of === this.table && data.nodeOf(frame.id, view, key) >= 0,
      drill: data.drill(frame, root, view, crumbs?.crumbs ?? []),
    };
  }

  /**
   * Names inside rectangles with room: those without others inside them at
   * their corner or center, the others in their top strip, written as the
   * labels ask, in black or white by contrast with what they are on.
   */
  #drawLabels(
    { view, written, write }: ReturnType<TreemapMark["read"]>,
    drawn: readonly number[],
    boxes: Float64Array,
    container: Uint8Array,
    fills: readonly (string | undefined)[],
    opacities: Float64Array,
    header: number,
    frame: LayoutFrame,
    font: string,
    lineHeight: number,
  ): Geometry[] {
    const { theme, measure } = frame;
    const labels = this.labels;
    const { tree } = view;
    const { names } = written.tree;
    const backdrop = frame.surface ?? surface(theme);
    const centered = labels.at === "center";
    const plain = new Map<string, PlainLabel[]>();
    const items: TextItem[] = [];
    // What each rectangle is seen against: the backdrop with the rectangles
    // it is drawn over, each at its opacity. `seen[n]` is what n shows its
    // children, found once: up to the nearest parent found before, then down.
    const seen: (string | undefined)[] = [];
    const behindOf = (node: number): string => {
      const chain: number[] = [];
      let at = tree.parent[node]!;
      while (at > 0 && seen[at] === undefined) {
        chain.push(at);
        at = tree.parent[at]!;
      }
      let color = at > 0 ? seen[at]! : backdrop;
      for (let k = chain.length - 1; k >= 0; k--) {
        const parent = chain[k]!;
        const fill = fills[parent];
        color = (fill !== undefined && overColor(fill, opacities[parent]!, color)) || color;
        seen[parent] = color;
      }
      return color;
    };
    // Black or white by contrast with the fill under the name, seen over what
    // is behind it; siblings mostly share all three.
    let last = { fill: undefined as string | undefined, opacity: Number.NaN, behind: "", ink: "" };
    const inkOf = (node: number) => {
      const fill = fills[node];
      const opacity = opacities[node]!;
      const behind = behindOf(node);
      // An unfilled item shows what is behind it.
      if (fill !== last.fill || opacity !== last.opacity || behind !== last.behind)
        last = {
          fill,
          opacity,
          behind,
          ink:
            contrastingText(fill ?? behind, fill === undefined ? 1 : opacity, behind) || theme.text,
        };
      return last.ink;
    };
    for (const node of drawn) {
      const parent = container[node] === 1;
      if (parent && !header) continue;
      const at = node * 4;
      const x = boxes[at]!;
      const y = boxes[at + 1]!;
      const w = boxes[at + 2]!;
      const h = boxes[at + 3]!;
      // Where the name goes: a parent's strip, or the whole rectangle.
      const width = w - 2 * INSET;
      const height = parent ? header : h;
      if (!(width >= 8)) continue;
      const left = x + INSET;
      if (!labels.styled) {
        if (height < lineHeight + 2) continue;
        const text = labelFor(names[node]!, width, measure, font);
        if (!text) continue;
        const anchor = centered ? "middle" : "start";
        const key = `${anchor}\u0000${inkOf(node)}`;
        const label = {
          text,
          x: centered ? x + w / 2 : left,
          y: centered && !parent ? y + h / 2 : y + lineHeight / 2 + 2,
        };
        const batch = plain.get(key);
        if (batch) batch.push(label);
        else plain.set(key, [label]);
        continue;
      }
      const parts = write(node);
      if (!parts) continue;
      const paint = labels.paint(frame, inkOf(node));
      // The block as painted, with its background's padding, inside the room.
      const [padX, padY] = labels.padding(paint);
      const block = labels.block(parts, paint, frame).fit(width - padX);
      if (!block || block.lines.height + padY + 2 > height) continue;
      const middle = centered && !parent ? y + h / 2 : y + 2 + (block.lines.height + padY) / 2;
      const center = centered ? x + w / 2 : left + (block.lines.width + padX) / 2;
      items.push(
        ...labels.items(block, center, middle, 0, paint, frame, centered ? "middle" : "start"),
      );
    }
    const id = JSON.stringify(frame.id);
    const geometry: Geometry[] = [...plain].map(([key, batch], i) => {
      const [anchor, fill] = key.split("\u0000") as ["start" | "middle", string];
      return plainLabels(`${id}-treemap-labels-${i}`, batch, fill, anchor);
    });
    if (items.length > 0)
      geometry.push({
        kind: "labels",
        draw: labelsDrawing,
        key: `${id}-treemap-names`,
        items,
      } as LabelsGeometry);
    return geometry;
  }
}

/**
 * A treemap of a tree described by `path` (category fields, outermost
 * first) or by `node` and `parent` fields, its leaves sized by the sum of
 * `value` over their rows, or their count.
 *
 * ```ts
 * treemap(sales, { path: ["region", "country"], value: "revenue" })
 * ```
 */
export function treemap<D extends TableData>(
  data: D,
  options: TreemapOptions<SchemaIn<D>>,
): TableMark<Frozen<TreemapSpec>, SchemaIn<D>> {
  return tableMark(TreemapMark, "treemap", TREEMAP_NAMES, data, options);
}
