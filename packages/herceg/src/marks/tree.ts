import { bisect } from "../data/bisect.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { labelsDrawing } from "../draw/labels.ts";
import { SvgPath } from "../draw/markup.ts";
import { pointDrawing } from "../draw/point.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import { symbolPath } from "../draw/symbols.ts";
import { labelFor, oneLineText, textItem } from "../layout/text.ts";
import { layoutTree } from "../layout/tree.ts";
import { TREE_NAMES } from "../options/names.ts";
import { isLightColor, isOpaqueColor } from "../scale/color.ts";
import type {
  Geometry,
  LabelsGeometry,
  PointGeometry,
  Rect,
  ShapesGeometry,
  TextItem,
} from "../scene/scene.ts";
import type { Frozen, TreeSpec } from "../spec/spec.ts";
import type { TextStyle } from "../spec/style.ts";
import { surface } from "../theme.ts";
import { tableMark } from "./build.ts";
import type { TreeLabelPartOf } from "./encoding.ts";
import type { PartText } from "./features/part-text.ts";
import { HierarchyMark } from "./hierarchy-mark.ts";
import type { ItemInfo, LayoutFrame, LayoutItem, LayoutResult } from "./layout-mark.ts";
import { DIM, type TableMark } from "./mark.ts";
import { refuseValues } from "./still.ts";
import type { TreeTooltip } from "./tooltip-fields.ts";
import { allOf, shares } from "./tree-data.ts";
import { hasChildren, type TreePaintOptions } from "./tree-paint.ts";

export type TreeOptions<S extends Schema> = (
  | {
      /** Category fields from the outermost group in; a row ends at its first missing one, at "All" without the first. */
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
    /** Number field summed over each node's rows, which nodes' areas show; without it, rows count. */
    value?: NumberField<S>;
    /**
     * Names beside the nodes that have room for them, after leaves and
     * before branches, saying `content` in `style`; true by default. "All"
     * says its name, unless `content` has a part of `level: 0`.
     */
    labels?:
      | boolean
      | {
          content?: readonly TreeLabelPartOf<keyof S & string>[];
          style?: TextStyle;
        };
    /** Which way the tree grows from its top level; "right" by default. */
    direction?: "right" | "left" | "down" | "up";
    /**
     * The node every top-level node is under, drawn: the whole tree, named
     * "All", which rows missing their first level's value belong to, or the
     * node drilled into. By default where one top-level node does not hold
     * every row, or the tree is drilled.
     */
    root?: boolean;
    /**
     * What tooltips show besides an item's value: fields of the row it is
     * (where it is one row), its content and heading, which `{ path: true }`
     * writes its levels in.
     */
    tooltip?: TreeTooltip<S>;
    /** What the chart's description says of the marks, in place of its own words; `false`: none. */
    description?: string | false;
    id?: string;
    /** With the chart's `panels`, the id of the panel the tree has to itself. */
    panel?: string;
  };

const DIRECTIONS = ["right", "left", "down", "up"] as const;
/** Nodes' radii: at no value, and the largest's where it has room. */
const RADII = [1.5, 10] as const;
/** How much of a row a leaf's radius may take. */
const OF_ROW = 0.45;
const LINK_WIDTH = 1.5;
/** Branches in the muted color, as networks' links between groups. */
const LINK_OPACITY = { light: 0.45, dark: 0.55 };
/** Between a node and its name, and the least of a branch that shows before a name. */
const NAME_GAP = 5;
const LEAST_LINK = 12;
/** What branches' names have at least between levels in rooms too narrow for all of every name. */
const LEAST_NAME = 36;
/** The share of the room that names before the first level and after the last may take at any depth. */
const OUTER = 0.4;
/** What rounding may take of a name's room, in pixels. */
const SLACK = 1e-6;
/** How near a node the pointer finds it. */
const REACH = 4;

/** A name set to be drawn: its size as painted, and how it is cut and drawn. */
interface Name {
  readonly width: number;
  readonly height: number;
  /** At most `width` wide; undefined where that says too little. */
  fit(width: number): Name | undefined;
  /** Its text with the middle of its `anchor` side at (`x`, `y`), turned about that point. */
  items(x: number, y: number, anchor: TextItem["anchor"], angle: number): TextItem[];
}

export class TreeMark extends HierarchyMark<TreeSpec> {
  constructor(input: TreeSpec, table: Table) {
    super(input, table);
    const { direction, root } = this.spec;
    if (direction !== undefined && !DIRECTIONS.includes(direction))
      throw this.fail(
        "direction",
        `expected "right", "left", "down", or "up"; received ${JSON.stringify(direction)}`,
      );
    if (root !== undefined && typeof root !== "boolean")
      throw this.fail("root", `expected true or false; received ${JSON.stringify(root)}`);
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const { theme } = frame;
    const { data, table } = this;
    const read = this.read(frame);
    const { root, view, shown, counts, crumbs, bounds } = read;
    const { tree } = view;
    const deepest = this.spec.levels ?? Number.POSITIVE_INFINITY;
    const layout = layoutTree(tree, shown, data.byValue, deepest);
    const { row, room, parents } = layout;
    // Whether one top-level node holds every row is the whole table's to say:
    // hiding one, or a facet panel of one, moves no level.
    const rooted =
      this.spec.root ??
      (root > 0 || data.view(undefined, view.keep).tops.length > 1 || data.endsAtRoot(view.keep));
    const first = rooted ? 0 : 1;
    const levels = layout.levels.slice(first);
    const drawn = levels.flat();

    // Places are along the way the tree grows and across it, whichever way that is on screen.
    const { direction = "right" } = this.spec;
    const horizontal = direction === "right" || direction === "left";
    const away = direction === "right" || direction === "down" ? 1 : -1;
    // Breadcrumbs may leave a small chart no room.
    const [width, height] = [bounds.width, Math.max(0, bounds.height)];
    const [length, breadth] = horizontal ? [width, height] : [height, width];
    const place = (along: number, across: number): readonly [number, number] => {
      const toward = away > 0 ? along : length - along;
      return horizontal
        ? [bounds.x + toward, bounds.y + across]
        : [bounds.x + across, bounds.y + toward];
    };
    const step = breadth / layout.rows;
    const across = (node: number) => row[node]! * step;
    const radii = radiiOf(drawn, shown, room, step, length / levels.length);

    // Across the page, each name stands in its node's row; down it,
    // branches' are centered over their node, and leaves' under theirs, or
    // all turned where one is wider than its row.
    const leaves = drawn.filter((node) => !parents[node]).sort((a, b) => row[a]! - row[b]!);
    const names = new Map<number, Name>();
    /** Nodes whose names take more than their own rows, others going without. */
    const wide = new Set<number>();
    let turned = false;
    /** Whether a node's name runs along the tree, not across it. */
    const runs = (node: number) => horizontal || (turned && !parents[node]);
    if (this.labels.on) {
      const paint = this.labels.paint(frame, theme.text);
      const heights = levels.map((_, k) =>
        this.labels.height(frame, view.prefix.length + first + k),
      );
      const tallOf = (node: number) => heights[tree.depth[node]! - first]!;
      const nameOf = (node: number) => this.#name(read, node, paint, frame);
      turned = !horizontal && leaves.some((node) => (nameOf(node)?.width ?? 0) > step - NAME_GAP);
      // Leaves, then each level's branches: names that fit their own rows,
      // then those of the others that stand clear of the names taken, in
      // order, so every second, or every third, of rows alike.
      for (const nodes of [leaves, ...levels.map((level) => level.filter((n) => parents[n]))]) {
        const taken: (readonly [at: number, half: number])[] = [];
        const clear = (node: number, half: number) => {
          const at = across(node);
          return (
            at >= half - SLACK &&
            at + half <= breadth + SLACK &&
            taken.every(([to, other]) => Math.abs(at - to) >= half + other - SLACK)
          );
        };
        const take = (node: number, name: Name, size: number) => {
          names.set(node, name);
          taken.push([across(node), size / 2]);
        };
        const rest = nodes.filter((node) => {
          const own = room[node]! * step;
          if (runs(node) && tallOf(node) > own) return true;
          const whole = nameOf(node);
          const fits = runs(node) || !whole || whole.width <= own - NAME_GAP;
          const name = fits ? whole : whole.fit(own - NAME_GAP);
          if (name) take(node, name, runs(node) ? tallOf(node) : name.width + NAME_GAP);
          return !!whole && !name;
        });
        for (const node of rest) {
          if (!clear(node, runs(node) ? tallOf(node) / 2 : 0)) continue;
          const name = nameOf(node);
          const size = runs(node) ? tallOf(node) : (name?.width ?? 0) + NAME_GAP;
          if (!name || !clear(node, size / 2)) continue;
          take(node, name, size);
          wide.add(node);
        }
      }
    }

    // The levels are evenly apart in what names before the first and after
    // the last leave them. Those names, most of a tree's, come first: only
    // they have nowhere else to run.
    const reach = levels.map((nodes) => nodes.reduce((r, node) => Math.max(r, radii[node]!), 0));
    const wish = (nodes: readonly number[], before: boolean) => {
      let most = 0;
      for (const node of nodes) {
        const name = before === !!parents[node] && names.get(node);
        if (name) most = Math.max(most, NAME_GAP + (runs(node) ? name.width : name.height));
      }
      return most;
    };
    const gaps = levels.length - 1;
    let between = 0;
    for (let k = 1; k <= gaps; k++) {
      const names = wish(levels[k]!, true);
      // Names standing in rows may run on past the levels before them.
      const least = horizontal ? Math.min(names, LEAST_NAME) : names;
      between = Math.max(between, reach[k - 1]! + LEAST_LINK + least + reach[k]!);
    }
    const [start = 0, end = 0] = shares(
      [
        (reach[0] ?? 0) + wish(levels[0] ?? [], true),
        (reach[gaps] ?? 0) + wish(levels[gaps] ?? [], false),
      ],
      Math.max(length - gaps * between, OUTER * length),
    );
    const apart = gaps > 0 ? (length - start - end) / gaps : 0;
    const along = (node: number) => start + (tree.depth[node]! - first) * apart;
    const at = (node: number) => place(along(node), across(node));

    const items: TextItem[] = [];
    // Where names are drawn, by which the pointer finds their nodes too.
    const boxes: (Rect & { node: number })[] = [];
    // Names wider than their rows come last, and give way to those they touch.
    for (const node of [...drawn.filter((node) => !wide.has(node)), ...wide]) {
      const whole = names.get(node);
      if (!whole) continue;
      const level = tree.depth[node]! - first;
      const edge = radii[node]! + NAME_GAP;
      // Leaves' names have the rest of their row. Branches' have theirs back
      // to the first node above them that they would touch, or whose name
      // they would; down the page, to the level before. Names wider than
      // their rows stay between two levels.
      let free =
        (wide.has(node) && level < gaps ? apart - reach[level + 1]! : length - along(node)) - edge;
      if (parents[node]) {
        let above = level > 0 ? tree.parent[node]! : -1;
        const clear = (other: number) =>
          horizontal &&
          !wide.has(node) &&
          Math.abs(across(node) - across(other)) >=
            (whole.height + Math.max(2 * radii[other]!, names.get(other)?.height ?? 0)) / 2;
        while (above >= 0 && clear(above))
          above = tree.depth[above]! > first ? tree.parent[above]! : -1;
        free = along(node) - edge - (above < 0 ? 0 : along(above) + radii[above]! + LEAST_LINK);
      }
      free += SLACK;
      const fits = (runs(node) ? whole.width : whole.height) <= free;
      const name = fits ? whole : runs(node) ? whole.fit(free) : undefined;
      if (!name) continue;
      const side = parents[node] ? -1 : 1;
      const [x, y] = place(along(node) + side * edge, across(node));
      // Which way it goes from its node on screen: 1 is right, or down.
      const out = side * away;
      const { width, height } = name;
      const anchor = out > 0 ? "start" : "end";
      const [w, h] = horizontal || !runs(node) ? [width, height] : [height, width];
      const box = {
        node,
        x: horizontal ? x - (out > 0 ? 0 : w) : x - w / 2,
        y: horizontal ? y - h / 2 : y - (out > 0 ? 0 : h),
        width: w,
        height: h,
      };
      // Names that meet exactly fit.
      const touches = (b: Rect) =>
        Math.min(box.x + w, b.x + b.width) - Math.max(box.x, b.x) > SLACK &&
        Math.min(box.y + h, b.y + b.height) - Math.max(box.y, b.y) > SLACK;
      if (wide.has(node) && boxes.some(touches)) continue;
      boxes.push(box);
      if (horizontal) items.push(...name.items(x, y, anchor, 0));
      // Turned names read upward on either side.
      else if (runs(node)) items.push(...name.items(x, y, out > 0 ? "end" : "start", -90));
      else items.push(...name.items(x, y + (out * height) / 2, "middle", 0));
    }

    const fills: (string | undefined)[] = [];
    const opacities = new Float64Array(tree.size);
    for (const node of drawn) {
      const { fill, opacity } = read.paintOf(node, 1);
      fills[node] = fill;
      // A hollow node has no fill for the fill's opacity: its look's own is its ring's.
      const look = this.spec[hasChildren(tree, view.values, node, data.draws) ? "branch" : "leaf"];
      opacities[node] = fill === undefined ? (look?.opacity ?? 1) : opacity;
    }
    // With a selection highlighted, branches to nodes none of whose rows it
    // holds are dimmed, and nodes too, over which the share it holds of
    // each is drawn, a disc of that share of its area.
    const lit = (node: number) => !counts || counts.hits[node]! > 0;
    const branches = [new SvgPath(), new SvgPath()] as const;
    for (const node of drawn) {
      const parent = tree.parent[node]!;
      if (tree.depth[node]! <= first) continue;
      const path = branches[lit(node) ? 1 : 0];
      const from = along(parent) + radii[parent]!;
      const to = along(node) - radii[node]!;
      const middle = (from + to) / 2;
      path.moveTo(...place(from, across(parent)));
      path.bezierCurveTo(
        ...place(middle, across(parent)),
        ...place(middle, across(node)),
        ...place(to, across(node)),
      );
    }
    const geometry: Geometry[] = crumbs ? [...crumbs.geometry] : [];
    const opacity = LINK_OPACITY[isLightColor(surface(theme)) === false ? "dark" : "light"];
    branches.forEach(({ d }, k) => {
      if (!d) return;
      geometry.push({
        kind: "shapes",
        draw: shapesDrawing,
        key: `tree-branches${k ? "" : "-dimmed"}`,
        shapes: [
          {
            d,
            fill: "none",
            stroke: theme.muted,
            // Thinner where rows are closer than branches are wide apart.
            strokeWidth: Math.min(LINK_WIDTH, Math.max(0.5, step / 4)),
            opacity: opacity * (k ? 1 : DIM),
            dash: undefined,
          },
        ],
        font: `${theme.fontSize}px ${theme.font}`,
        fontSize: theme.fontSize,
      } as ShapesGeometry);
    });
    // A node above the level its colors name is hollow, as is the whole tree's.
    const discs = (
      key: string,
      nodes: readonly number[],
      dim: boolean,
      share: (node: number) => number = () => 1,
    ) => {
      const filled = nodes.filter((node) => fills[node] !== undefined);
      const hollow = nodes.filter((node) => fills[node] === undefined);
      const radius = (node: number) => radii[node]! * Math.sqrt(share(node));
      const alpha = dim ? DIM : 1;
      if (filled.length)
        geometry.push({
          ...pointsAt(key, filled, at, radius),
          ...colored(filled, fills as readonly string[], (node) => opacities[node]! * alpha),
        } as PointGeometry);
      for (const opacity of new Set(hollow.map((node) => opacities[node]!))) {
        const alike = hollow.filter((node) => opacities[node] === opacity);
        geometry.push({
          ...pointsAt(`${key}-hollow-${opacity}`, alike, at, (n) => radii[n]! - LINK_WIDTH / 2),
          fill: theme.muted,
          fillOpacity: 0,
          ring: { color: theme.muted, width: LINK_WIDTH, opacity: opacity * alpha },
        } as PointGeometry);
      }
    };
    if (counts) {
      const part = (node: number) =>
        fills[node] === undefined ? +lit(node) : data.shareOf(counts, node);
      discs(
        "tree-nodes-dimmed",
        drawn.filter((node) => part(node) < 1),
        true,
      );
      discs(
        "tree-nodes",
        drawn.filter((node) => part(node) > 0),
        false,
        part,
      );
    } else discs("tree-nodes", drawn, false);
    if (items.length > 0)
      geometry.push({
        kind: "labels",
        draw: labelsDrawing,
        key: `${JSON.stringify(frame.id)}-tree-names`,
        items,
      } as LabelsGeometry);

    const itemOf = (node: number): LayoutItem => {
      const [px, py] = at(node);
      return {
        ...read.itemOf(node, fills[node] ?? theme.muted, opacities[node]!),
        px,
        py,
        outline: symbolPath("circle", px, py, radii[node]!),
      };
    };
    const navigation = data.navigation(
      frame.id,
      view,
      shown,
      (node) => tree.depth[node]! <= deepest,
      itemOf,
      rooted && data.draws(shown[0]!),
    );
    let infos: ItemInfo[] | undefined;
    return {
      geometry,
      // Each drawn node's point, in reading order.
      items() {
        infos ??= Array.from({ length: navigation.count }, (_, i) => {
          const node = navigation.node(i);
          const [x, y] = at(node);
          const r = radii[node]!;
          const info = read.infoOf(node);
          return {
            ...info,
            // Under "All", where it is drawn.
            parent: info.parent ?? (node > 0 && rooted ? read.keyOf(0) : undefined),
            box: { x: x - r, y: y - r, width: 2 * r, height: 2 * r },
          };
        });
        return infos;
      },
      itemAt(px, py) {
        // The node next to the pointer in each level, by its row: of those it
        // is on, the one whose middle is nearest, else the one whose edge is.
        // Then the names, no more than there are lines of text in the room.
        const row = horizontal ? py - bounds.y : px - bounds.x;
        let found = -1;
        let nearest = RADII[1] + REACH;
        for (const nodes of levels) {
          const k = bisect(nodes.length, (i) => across(nodes[i]!) <= row);
          for (const node of nodes.slice(Math.max(0, k - 1), k + 1)) {
            const [x, y] = at(node);
            const from = Math.hypot(px - x, py - y);
            const past = from - radii[node]!;
            const far = past > 0 ? RADII[1] + past : from;
            if (far <= nearest) [found, nearest] = [node, far];
          }
        }
        if (found < 0)
          found =
            boxes.find((b) => px >= b.x && px <= b.x + b.width && py >= b.y && py <= b.y + b.height)
              ?.node ?? -1;
        return found < 0 ? undefined : itemOf(found);
      },
      // Not spread: that would read `count` and order every node now.
      get count() {
        return navigation.count;
      },
      item: navigation.item,
      indexOf: navigation.indexOf,
      ...read.result,
      holdsRows: (key, of) => of === table && data.nodeOf(frame.id, view, key) >= 0,
      // "All" groups by no field: a path's rows are all its own, but for
      // those without a name at the first level where the tree never draws it.
      conditionOf: (key, of) => {
        const field = this.spec.path?.[0];
        if (of !== table || field === undefined || root > 0 || data.nodeOf(frame.id, view, key))
          return undefined;
        return this.spec.root !== false || view.keep[0] === "1" || ["!=", ["field", field], null];
      },
      drill: data.drill(frame, root, view, crumbs?.crumbs ?? []),
    };
  }

  /**
   * What names `node`, set on one line (or in the labels' content and
   * style): the whole tree is "All", as in breadcrumbs, unless the content
   * has a part for it, and a node drilled into its own name, the last of
   * the path to it.
   */
  #name(
    { root, written, write }: ReturnType<TreeMark["read"]>,
    node: number,
    paint: ReturnType<TreeMark["labels"]["paint"]>,
    frame: LayoutFrame,
  ): Name | undefined {
    const { labels } = this;
    const { theme, measure } = frame;
    const whole = node === 0 && root === 0;
    if (labels.styled) {
      const parts =
        whole && !labels.writesRoot ? [{ text: allOf(frame.say), style: undefined }] : write(node);
      if (!parts) return undefined;
      const [padX, padY] = labels.padding(paint);
      const set = (block: PartText): Name => {
        const [width, height] = [block.lines.width + padX, block.lines.height + padY];
        return {
          width,
          height,
          fit: (room) => {
            const cut = block.fit(room - padX);
            return cut && set(cut);
          },
          items(x, y, anchor, angle) {
            // Blocks are placed by their middles, turned about them.
            const half = anchor === "middle" ? 0 : ((anchor === "start" ? 1 : -1) * width) / 2;
            const [cx, cy] = angle ? [x, y - half] : [x + half, y];
            return labels.items(block, cx, cy, angle, paint, frame, anchor);
          },
        };
      };
      return set(labels.block(parts, paint, frame));
    }
    const set = (text: string): Name => ({
      width: measure(text, paint.css),
      height: paint.lineHeight,
      fit: (room) => {
        const cut = labelFor(text, room, measure, paint.css);
        return cut ? set(cut) : undefined;
      },
      items: (x, y, anchor, angle) => [
        textItem(
          text,
          { x, y, anchor, baseline: "middle", angle },
          { ...paint, halo: "auto" },
          frame.surface ?? surface(theme),
        ),
      ],
    });
    const name = whole
      ? allOf(frame.say)
      : node === 0
        ? written.prefix.at(-1)
        : written.tree.names[node];
    return set(oneLineText(name!));
  }
}

/**
 * Each of `nodes`' radius, its area its value of `values` over the least a
 * node shows with: the largest value's radius 10 px, or as much less as
 * keeps every node within its own rows (`room`, each `step` pixels) and
 * clear of the levels beside it, `pitch` pixels apart.
 */
function radiiOf(
  nodes: readonly number[],
  values: Float64Array,
  room: Float64Array,
  step: number,
  pitch: number,
): Float64Array {
  const [least, most] = RADII;
  let largest = 0;
  for (const node of nodes) largest = Math.max(largest, values[node]!);
  // Every node a zero: the least radius for each.
  largest ||= 1;
  // What the largest's area adds to the least, over pi.
  let span = Math.min(most, Math.max(least, pitch / 3)) ** 2 - least ** 2;
  for (const node of nodes) {
    // Where rows are closer than the least nodes are wide, leaves still grow a little.
    const free = Math.max(least + 0.5, OF_ROW * room[node]! * step);
    span = Math.min(span, (free ** 2 - least ** 2) / (values[node]! / largest));
  }
  const radii = new Float64Array(values.length);
  for (const node of nodes) radii[node] = Math.sqrt(least ** 2 + span * (values[node]! / largest));
  return radii;
}

/** Circles at `nodes`' places `at`, each of its `radius`, as geometry keyed `key`. */
function pointsAt(
  key: string,
  nodes: readonly number[],
  at: (node: number) => readonly [number, number],
  radius: (node: number) => number,
): PointGeometry {
  const radii = Float32Array.from(nodes, radius);
  return {
    kind: "point",
    draw: pointDrawing,
    key,
    fill: "",
    fillOpacity: 1,
    opaque: false,
    radius: radii.reduce((most, r) => Math.max(most, r), 0),
    symbol: "circle",
    coords: Float32Array.from(nodes.flatMap(at)),
    count: nodes.length,
    radii,
  };
}

/** The paint of `nodes` as points take it: each its color of `fills`, at its `opacity`. */
function colored(
  nodes: readonly number[],
  fills: readonly string[],
  opacity: (node: number) => number,
): Pick<PointGeometry, "fill" | "opaque" | "colors" | "opacities"> {
  const palette = [...new Set(nodes.map((node) => fills[node]!))];
  const place = new Map(palette.map((color, i) => [color, i]));
  const opacities = Float32Array.from(nodes, opacity);
  return {
    fill: palette[0]!,
    opaque: palette.every(isOpaqueColor) && opacities.every((value) => value === 1),
    colors: {
      index: Float32Array.from(nodes, (node) => place.get(fills[node]!)!),
      palette,
      categorical: true,
    },
    opacities,
  };
}

/**
 * A tree described by `path` (category fields, outermost first) or by
 * `node` and `parent` fields, drawn as branches: a point per node, its area
 * the sum of `value` over its rows and those under it, or their count.
 *
 * ```ts
 * tree(orders, { path: ["category", "product"], value: "amount" })
 * ```
 */
export function tree<D extends TableData>(
  data: D,
  options: TreeOptions<SchemaIn<D>>,
): TableMark<Frozen<TreeSpec>, SchemaIn<D>> {
  return tableMark(TreeMark, "tree", TREE_NAMES, data, options);
}
