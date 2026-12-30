import type { SchemaIn, TableData } from "../data/row-view.ts";
import {
  type CategoryField,
  type NumberField,
  type ReadonlyTableOf,
  type Schema,
  type Table,
  tableOf,
} from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { type PlainLabel, plainLabels } from "../draw/labels.ts";
import { n } from "../draw/markup.ts";
import { networkDrawing } from "../draw/network.ts";
import { pointDrawing } from "../draw/point.ts";
import { segmentDrawing } from "../draw/segments.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import { formatNumber } from "../format/format.ts";
import { fitLayout, type LayoutFit, layoutFit, separate } from "../layout/force.ts";
import { graphView } from "../layout/graph-view.ts";
import { finish, HitGrid, STEP, type Visit } from "../layout/hit-grid.ts";
import { labelFor } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import { ItemViews } from "../model/item-views.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { InteractionConfig } from "../model/model.ts";
import type { Omission } from "../model/omissions.ts";
import { GRAPH_NAMES } from "../options/names.ts";
import { made } from "../options/refuse.ts";
import { isLightColor } from "../scale/color.ts";
import type {
  Geometry,
  LinkStroke,
  NetworkGeometry,
  NetworkSketch,
  PathShape,
  PointGeometry,
  Rect,
  SegmentGeometry,
  ShapesGeometry,
} from "../scene/scene.ts";
import type {
  Frozen,
  GraphLabelsSpec,
  GraphLayout,
  GraphMeasure,
  GraphSpec,
} from "../spec/spec.ts";
import type { Halo } from "../spec/style.ts";
import { surface } from "../theme.ts";
import { specOf } from "./build.ts";
import { dataOptions } from "./data-options.ts";
import { largestOf } from "./largest.ts";
import {
  drawnEmpty,
  type HoldRows,
  type ItemSources,
  type LayoutControls,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  memberKeys,
  SoleRows,
} from "./layout-mark.ts";
import {
  linkOmissions,
  linkReader,
  type NodeTooltip,
  nodeReader,
  nodeWriter,
  sumText,
} from "./links.ts";
import {
  CATEGORY,
  DIM,
  frozen,
  keepsMissing,
  type MARK,
  MISSING_TEXT,
  requireField,
  type TableMark,
} from "./mark.ts";
import {
  type LayoutNetwork,
  type NetworkLayout,
  NodePositions,
  pairKey,
} from "./node-positions.ts";
import { insidePolygon } from "./polygon.ts";
import { distanceToSegment, inside } from "./shapes.ts";
import { refuseValues } from "./still.ts";
import { checkTooltip, type MarkTooltip, type WrittenMark } from "./tooltip-fields.ts";

/** A network's options, of links of schema `S` and nodes of schema `N`, given as `D`. */
export type GraphOptions<S extends Schema, N extends Schema = Schema, D = Table<N>> = {
  /** The outline that keeps text readable: "auto" (the default), false for none, or a color of its own. */
  halo?: Halo;
  /** Category field naming one end of each row's link. */
  source: CategoryField<S>;
  /** Category field naming the other end; a name in both fields is one node. */
  target: CategoryField<S>;
  /** Number field summed per pair of nodes, setting links' widths; without it, links are alike. */
  value?: NumberField<S>;
  /**
   * Links go from `source` to `target`, with an arrowhead at the target: a
   * pair's links one way and the other are two, bowed apart. Undirected by default.
   */
  directed?: boolean;
  /**
   * Category field naming each link, written along the links that have
   * room; a link of rows naming it differently has none.
   */
  linkLabelField?: CategoryField<S>;
  /**
   * Names beside the most connected (or largest) nodes in view that have
   * room; true by default, for at most 50 of them, fewer where more are in
   * view, or at most `{ max }`.
   */
  labels?: boolean | GraphLabelsSpec;
  /**
   * What the tooltips of its links show: fields of the row a link is, where
   * it is one row, and parts; the source and target fields write its ends,
   * however many rows it sums. `nodeTooltip` is its nodes'.
   */
  tooltip?: MarkTooltip<S>;
  /**
   * How nodes are placed: "force" (the default), "circular", or "layered",
   * or an object naming one in `type` with its options (see `GraphLayout`).
   */
  layout?: GraphLayout;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
  /** With the chart's `panels`, the id of the panel the network has to itself. */
  panel?: string;
} & (
  | {
      nodes?: undefined;
      node?: undefined;
      color?: undefined;
      size?: undefined;
      /**
       * What the tooltips of its nodes write: parts, `{ measure }` among
       * them (`"links"`, `"total"`, and in directed networks `"in"` and
       * `"out"`).
       */
      nodeTooltip?: NodeTooltip<Record<never, never>, GraphMeasure>;
    }
  | {
      /** A table with a row per node, or an array of them, for nodes without links and for colors and sizes. */
      nodes: D;
      /** Category field of `nodes` naming each row's node, as `source` and `target` do. */
      node: CategoryField<N>;
      /** Category field of `nodes`: nodes are colored by it, with a legend. */
      color?: CategoryField<N>;
      /** Number field of `nodes` sizing nodes by area. */
      size?: NumberField<N>;
      /**
       * What the tooltips of its nodes show: fields of a node's row of
       * `nodes`, and parts, `{ measure }` among them (`"links"`,
       * `"total"`, and in directed networks `"in"` and `"out"`).
       */
      nodeTooltip?: NodeTooltip<N, GraphMeasure> & Pick<MarkTooltip<N>, "fields">;
    }
);

/**
 * A force layout of this many nodes takes about ten seconds, spread over
 * frames in the browser; larger networks are refused, as no layout of them
 * is quick or legible enough.
 */
export const MAX_NODES = 50_000;
/** Links beyond this many cost the springs, routes, and drawing more than repulsion; more are refused too. */
export const MAX_LINKS = 200_000;
/** Ids for lists of rows, so caches can tell one facet panel's from another's. */
const rowIds = new WeakMap<Uint32Array, number>();
let rowCount = 0;
function idOf(rows: Uint32Array): number {
  let id = rowIds.get(rows);
  if (id === undefined) {
    id = ++rowCount;
    rowIds.set(rows, id);
  }
  return id;
}

/** Radius of nodes, in pixels, in a room with space for them. */
const RADIUS = 5;
/** Radii of the smallest and largest `size` values, in a room with space for them. */
const SIZE_RANGE = [3, 14] as const;
/** Width of links of the least and the largest `value`, in pixels. */
const WIDTH_RANGE = [1, 6] as const;
/**
 * Links are translucent so nodes stand out and crossings show; tints over
 * dark surfaces lose contrast, so links there are more opaque.
 */
const LINK_OPACITY = { light: 0.45, dark: 0.55 };
/**
 * Width of the ring in the surface color around each node, which sets
 * nodes apart from links and each other; narrower around small nodes.
 */
const RING = 1.5;
/**
 * How many of the most connected (or largest) nodes are labeled where they
 * have room, of up to this many in view; of more, fewer are.
 */
const LABELED = 50;
/** The most names a network can be asked for, which are measured in each frame. */
const MAX_LABELED = 2000;
/** Space between a node and its label, in pixels. */
const LABEL_GAP = 4;
/** Pointer reach beyond a node's edge or a link's, in pixels. */
const REACH = 4;
/** Layout units grow to at most this many pixels, so small networks do not sprawl. */
const MAX_SCALE = 2.5;
/** One axis may stretch this much more than the other to use a room of another shape. */
const MAX_STRETCH = 1.3;

/** How far a pair's two directed links bow apart: a share of their length, at most so many pixels. */
const BOW = 0.12;
const MAX_BOW = 28;
/** The least width of a loop, a link from a node to itself, in pixels, and the chords it is picked by. */
const LOOP = 14;
const LOOP_CHORDS = 16;
/** Arrowheads' sides, in pixels at the least, and their angle to the link. */
const ARROW = 6;
const ARROW_ANGLE = (24 * Math.PI) / 180;
/** Straight up, in radians as pixels turn. */
const UP = -Math.PI / 2;
/** A mapping of numbers, as a scale's. */
type Map1 = (value: number) => number;
/** How far a layered layout's links each way between two nodes keep to either side, in pixels. */
const LAYER_SIDE = 5;
/** Layered links are curves in networks of up to this many links, and polylines in larger ones. */
const CURVED_LINKS = 20_000;
/** Colors one geometry of points indexes, a byte each. */
const MAX_COLORS = 256;
/** Links whose names are written, as nodes': all of 50, fewer in denser networks. */
const LINK_LABELED = 50;
/**
 * Networks drawing this much work are drawn by the GPU painter, where a
 * chart has one: a node counting one (a fill and a stroke on Canvas), a
 * link a twentieth (a subpath of its part's stroke), as Canvas takes about
 * 0.2 µs a node and 0.01 µs a link in Chrome. The first size at which the
 * GPU path measured as fast as Canvas or faster in every row of `npm run
 * bench:networks` (pans, zooms, and floods of moves, settled and while
 * laying out): 40,000 nodes and 200,000 links. Below it, Canvas paints in
 * well under a frame, and the GPU path's frames, lighter on the main thread,
 * still lost zooms' slowest frames and floods' redraw rates.
 */
export const GPU_WORK = 50_000;

/** Shift with the arrow keys moves the node read, and 0 puts moved nodes back. */
const DRAG: LayoutControls = {
  kind: "drag",
  hints: (say) => [
    say("nodeKeys", "Shift with the arrow keys moves the node read, and 0 puts moved nodes back."),
  ],
};

/** The tables' nodes and links, rebuilt when either changes. */
interface Network extends LayoutNetwork {
  /** The table versions it was built from. */
  versions: string;
  /** Node names: the nodes table's in its order, then names only links use, as they appear. */
  names: string[];
  nodeOf: Map<string, number>;
  /** How many of `names` come from the nodes table, which they stand for rows of. */
  tabled: number;
  /** Per node: its group's index in `groups`, or -1 for none. */
  group: Int32Array;
  /**
   * Group names, in the order of their first node; null, last, the group of
   * nodes whose row misses the color field's value, where the chart's
   * displays keep it (see `#grouped`).
   */
  groups: (string | null)[];
  /**
   * Per node, 1 where its row of the nodes table misses the color field's
   * value (nodes only links name have no row, nor a group); undefined
   * where no row misses it.
   */
  colorless: Uint8Array | undefined;
  /** Per node: its `size` value, NaN where missing or infinite; undefined without `size`. */
  size: Float64Array | undefined;
  /**
   * The network its layout reads: the links between two nodes. Loops, links
   * from a node to itself, come after them in every array by link.
   */
  pairs: LayoutNetwork;
  /**
   * Per link: its ends and its total. Directed links go from source to
   * target; undirected ones are named in the order their first row named them.
   */
  source: Int32Array;
  target: Int32Array;
  value: Float64Array;
  /** The largest of `value`, which the widest links draw; 0 without links. */
  heaviest: number;
  /**
   * In a facet panel, per undirected link, 1 where the panel's first row
   * of it names its ends the other way round, as the panel reads it; its
   * geometry keeps the whole network's order.
   */
  turned?: Uint8Array | undefined;
  /** The link of a pair: `linkOf.get(pairKey(s, t))`, either way round unless directed. */
  linkOf: Map<number, number>;
  stride: number;
  /** Per row of the links table: its link, or -1 for rows left out. */
  linkOfRow: Int32Array;
  /** Per link, with `linkLabelField`: its label's code, -1 for none, -2 for rows naming it differently. */
  label: Int32Array | undefined;
  /** The label field's categories. */
  labels: readonly string[];
  /** The rows its links leave out, by reason, once counted (see `#omissions`). */
  omitted?: Omission[] | undefined;
}

/**
 * Pointer lookups of a room, of nodes and of links: each made when first
 * needed, or ahead of need a step at a time (`nodeSteps`, `linkSteps`).
 */
interface Picking {
  nodes?: Lookup | undefined;
  links?: Lookup | undefined;
  nodeSteps?: Generator<void, Lookup>;
  linkSteps?: Generator<void, Lookup>;
}

/** Candidates near a point from a grid, and those reaching beyond its area, looked through one by one. */
interface Lookup {
  grid: HitGrid;
  far: number[];
}

/** Where nodes are drawn in one room. */
interface Placement {
  /** The positions' revision and the room it is for. */
  key: string;
  /** x, y per node, in pixels. */
  at: Float64Array;
  radii: Float64Array;
  /** 1, or less in rooms crowded with nodes, where nodes and links draw smaller. */
  crowding: number;
  /** Layout units to the room's pixels, before overlapping nodes were pushed apart. */
  fit: LayoutFit;
  /** The way each node with a loop has it point, in radians; undefined without loops. */
  turns: Map<number, number> | undefined;
}

/** What a network's sketch is made from: when any of it changes, it is made again. */
interface SketchKey {
  /** The network drawn: the whole, or a facet panel's part. */
  network: Network;
  /** Per group, nodes of none first, 1 where it is hidden. */
  hidden: Uint8Array;
  /** How crowded the room is, which nodes' radii and links' widths follow. */
  crowding: number;
  /** Groups' colors, then nodes' of no group, then the theme's muted color. */
  colors: readonly string[];
  /** What the highlighted selection holds of the nodes table and of the links table. */
  selected: readonly [Uint8Array | undefined, Uint8Array | undefined];
}

/** Nodes drawn as one geometry of points: of one highlight, and at most 256 colors. */
interface NodeRun {
  key: string;
  dim: boolean;
  /** Its nodes, in the order they are stacked. */
  nodes: Int32Array;
  sizes: Float32Array;
  largest: number;
  palette: string[];
  colors: PointGeometry["colors"];
}

/**
 * What a network draws whatever the view: the nodes and links drawn, links
 * in parts (a geometry each) and nodes in runs, in the order they are drawn.
 * It does not depend on where nodes are, so panning, zooming, a layout's
 * progress, and nodes moved by hand keep it: a draw only projects it.
 */
interface Sketch {
  key: SketchKey;
  nodes: number[];
  links: number[];
  /**
   * Per node, its drawn links, and the sums of what they bring in and take
   * out (each link one without `value`); undirected links do so as their
   * first row names their ends. A loop is one link, which a directed network
   * counts both ways.
   */
  degree: Int32Array;
  into: Float64Array;
  out: Float64Array;
  /** In a facet panel, per node, 1 where one of its links has rows there. */
  joined: Uint8Array | undefined;
  /** The drawn loop of each node that has one; undefined where none has. */
  loops: Map<number, number> | undefined;
  /** Per node, its place in `nodes`, -1 for none; per link, in `links`, made when first needed. */
  nodePlace: Int32Array;
  linkPlace: Int32Array | undefined;
  /** Per node, 1 where the highlighted selection holds it; undefined without one. */
  litNodes: Uint8Array | undefined;
  /** Links of one width, color, and highlight each, in the order they are drawn. */
  parts: { width: number; color: string; dim: boolean; links: Int32Array }[];
  /** Per drawn link, by its place in `links`, its part's place in `parts`. */
  partOf: Int32Array;
  runs: NodeRun[];
  /** The width of nodes' rings, and the largest node's radius. */
  thinnest: number;
  widest: number;
  /** What the GPU painter uploads of it, made when first drawn there (see `gpuSketch`). */
  gpu?: GpuSketch | undefined;
}

/** A sketch as the GPU painter draws it, for links routed through bend points or not. */
interface GpuSketch {
  routed: boolean;
  /** Per part, how many of its links are drawn straight: those of `drawn.ends`, part after part. */
  straight: Int32Array;
  /** Per part, its other links, which the CPU routes. */
  traced: number[][];
  drawn: NetworkSketch;
}

/** Whether two sketches' keys are the same. */
function sameSketch(a: SketchKey, b: SketchKey): boolean {
  return (
    a.network === b.network &&
    a.crowding === b.crowding &&
    a.selected[0] === b.selected[0] &&
    a.selected[1] === b.selected[1] &&
    a.hidden.length === b.hidden.length &&
    a.hidden.every((v, i) => v === b.hidden[i]) &&
    a.colors.length === b.colors.length &&
    a.colors.every((v, i) => v === b.colors[i])
  );
}

/**
 * Nodes moved in one chart, by key, x, y in layout units: where they are
 * drawn (`at`, the node being dragged where it is dragged), and the moves
 * made (`held`, where the layout holds them: a drag moves nothing until it
 * is dropped, so nothing settles before).
 */
export interface MovedNodes {
  at: ReadonlyMap<string, readonly [number, number]>;
  held: ReadonlyMap<string, readonly [number, number]>;
}

/** What a network's drawing lends the controls that move its nodes (see dom/node-drag.ts). */
export interface NodeMoves {
  /** Whether the network's tables are still as they were drawn (no change waits to be drawn). */
  current(): boolean;
  /** Whether the item keyed `key` is a node drawn now, which can be dragged. */
  movable(key: string): boolean;
  /**
   * Whether the item keyed `key` is a node of this panel's network, drawn or
   * in a hidden group: one `setItemPosition` moves, drawn there once shown.
   */
  inPanel(key: string): boolean;
  /** Whether a key is one of the network's nodes', drawn or not (a hidden group's). */
  owns(key: string): boolean;
  /**
   * Where in layout units the node keyed `key` goes to be drawn at a pixel,
   * kept inside the room as it is drawn, so a move past the edge stops there.
   */
  toLayout(key: string, px: number, py: number): [number, number];
  /** Where the node keyed `key` is drawn, in pixels, or would be if moved to `at` (layout units). */
  pixelOf(key: string, at?: readonly [number, number]): [number, number] | undefined;
}

export class GraphMark implements LayoutMark {
  declare readonly [MARK]: true;
  readonly layout = true;
  readonly views = ItemViews;
  readonly spec: Frozen<GraphSpec>;
  /** The table of links. */
  readonly table: Table;
  /** The table of nodes, when there is one. */
  readonly nodes: Table | undefined;
  readonly otherTables: readonly Table[];
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources | undefined;
  /** Dragging moves nodes with `interaction.drag`, and charts select rows of either table. */
  readonly interactions = ["plane", "lasso", "drag"] as const;
  readonly selects = true;
  #network: Network | undefined;
  /** The layout, its options filled in. */
  readonly #layout: NetworkLayout;
  /** What writes its nodes in tooltips. */
  readonly #nodeWriter: WrittenMark;
  /** Each facet panel's part of the network, by its rows (see `#part`). */
  #parts = new WeakMap<Uint32Array, Network>();
  /** Networks with the group of nodes missing their color, by the network without it (see `#grouped`). */
  #withMissing = new WeakMap<Network, Network>();
  /**
   * What each node, by the whole network, and each link, by the network of
   * the rows drawn, stands for (see `SoleRows`).
   */
  #nodeSoles = new WeakMap<Network, SoleRows>();
  #linkSoles = new WeakMap<Network, SoleRows>();
  /** Placements by the positions they place, then by the size of the room, at its top left corner (see `#place`). */
  #placed = new WeakMap<NodePositions, Map<string, Placement>>();
  /** What is drawn whatever the view, by the positions or facet panel's rows drawn (see `#sketch`). */
  readonly #sketches = new WeakMap<object, Sketch>();
  /** Where nodes are when a frame keeps no state for them (a mark drawn on its own). */
  readonly #positions = { current: undefined as NodePositions | undefined };
  /**
   * Pointer lookups of the room last drawn by each chart's positions (or,
   * in facet panels, by each panel's rows), with what they depend on.
   */
  readonly #picking = new WeakMap<
    object,
    { places: NodePositions; key: string; picking: Picking }
  >();

  constructor(input: GraphSpec, links: Table, nodes?: Table) {
    this.spec = frozen(input);
    // Read from the copy: the caller may change what it passed.
    const spec = this.spec;
    this.#layout = layoutOf(spec.layout);
    requireField(links, spec.source, CATEGORY, "graph source");
    requireField(links, spec.target, CATEGORY, "graph target");
    if (spec.value !== undefined) requireField(links, spec.value, ["number"], "graph value");
    if (spec.linkLabelField !== undefined)
      requireField(links, spec.linkLabelField, CATEGORY, "graph linkLabelField");
    if (nodes) {
      if (spec.node === undefined)
        throw new Error(
          "graph node: required with a nodes table; name the field of each row's node",
        );
      requireField(nodes, spec.node, CATEGORY, "graph node");
      if (spec.color !== undefined) requireField(nodes, spec.color, CATEGORY, "graph color");
      if (spec.size !== undefined) requireField(nodes, spec.size, ["number"], "graph size");
    } else if (spec.node !== undefined || spec.color !== undefined || spec.size !== undefined) {
      throw new Error(
        "graph nodes: node, color, and size are fields of a nodes table; give nodes or drop them",
      );
    }
    checkTooltip(links, spec.tooltip, "graph");
    this.#nodeWriter = nodeWriter(
      spec,
      nodes,
      "names a column of the nodes table; give nodes",
      spec.directed ? ["links", "in", "out", "total"] : ["links", "total"],
      (measure) =>
        measure === "in" || measure === "out"
          ? `"${measure}" needs links with a direction; give directed: true, or "total"`
          : undefined,
    );
    const max = typeof spec.labels === "object" ? spec.labels.max : undefined;
    if (max !== undefined && !(Number.isInteger(max) && max >= 1 && max <= MAX_LABELED))
      throw new RangeError(
        `graph labels.max: expected a whole number from 1 to ${MAX_LABELED.toLocaleString("en-US")}; received ${max}`,
      );
    this.table = links;
    this.nodes = nodes;
    this.otherTables = nodes ? [nodes] : [];
    this.measure = spec.value ?? "Links";
    this.measureField = spec.value;
    // Nodes colored by a field of the nodes table stand for its values.
    this.identity =
      nodes && spec.color !== undefined
        ? { field: spec.color, table: nodes, ...memberKeys("group") }
        : undefined;
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.#network = last.#network;
    this.#parts = last.#parts;
    this.#withMissing = last.#withMissing;
    this.#nodeSoles = last.#nodeSoles;
    this.#linkSoles = last.#linkSoles;
    this.#placed = last.#placed;
  }

  controls(interaction: InteractionConfig | undefined): LayoutControls {
    const { zoom, pan, brush, drag, bindings } = interaction ?? {};
    // Without interaction, the chart still draws the frames a layout takes.
    if (!zoom && !pan && !brush && !drag && !bindings?.length) return { kind: "layout" };
    const pans = pan ?? zoom;
    if (!pans) return drag ? DRAG : { kind: "drag" };
    return {
      kind: "drag",
      hints: (say) => [
        say("panKeys", "Shift with the arrow keys pans it."),
        ...(zoom ? [say("zoomKeys", "Plus and minus zoom.")] : []),
        say("networkKeys", "0 shows the whole network."),
        ...(drag
          ? [say("nodePanKeys", "Alt with Shift and the arrow keys moves the node read.")]
          : []),
      ],
    };
  }

  /** The key `linkOf` finds the link of nodes `s` and `t` by. */
  #pair(network: Pick<Network, "stride">, s: number, t: number): number {
    return pairKey({ stride: network.stride, directed: this.spec.directed === true }, s, t);
  }

  /** The versions of the tables the network is built from. */
  #versions(): string {
    return `${this.table.version} ${this.nodes?.version ?? ""}`;
  }

  /**
   * Nodes from the nodes table, a later row replacing an earlier one's
   * group and size, then names only links use. One link per pair of nodes
   * (each way, for directed links), summing the values (or counting the
   * rows) that are positive and finite; rows with a missing name or any
   * other value are left out, and so are names only they mention.
   */
  #build(): Network {
    const { spec, table: links, nodes } = this;
    const versions = this.#versions();
    if (this.#network?.versions === versions) return this.#network;
    const names: string[] = [];
    const nodeOf = new Map<string, number>();
    const add = (name: string) => {
      let node = nodeOf.get(name);
      if (node === undefined) {
        node = names.length;
        names.push(name);
        nodeOf.set(name, node);
      }
      return node;
    };
    const groupOf: number[] = [];
    const sizeOf: number[] = [];
    const lacking: number[] = [];
    let groupNames: readonly string[] = [];
    if (nodes) {
      const ids = nodes.categories(spec.node!);
      const groups = spec.color === undefined ? undefined : nodes.categories(spec.color);
      const sizes = spec.size === undefined ? undefined : nodes.numbers(spec.size);
      groupNames = groups?.dictionary ?? [];
      for (let row = 0; row < nodes.length; row++) {
        const code = ids.codes[row]!;
        if (code < 0) continue;
        const node = add(ids.dictionary[code]!);
        groupOf[node] = groups ? groups.codes[row]! : -1;
        lacking[node] = groups && groups.codes[row]! < 0 ? 1 : 0;
        // Infinite sizes have no area to scale; they count as missing.
        const size = sizes ? sizes[row]! : Number.NaN;
        sizeOf[node] = Number.isFinite(size) ? size : Number.NaN;
      }
    }
    const tabled = names.length;

    const from = links.categories(spec.source);
    const to = links.categories(spec.target);
    const values = spec.value === undefined ? undefined : links.numbers(spec.value);
    const named =
      spec.linkLabelField === undefined ? undefined : links.categories(spec.linkLabelField);
    // Each field's codes are looked up by name once.
    const nodeOfCode = (cache: Int32Array, dictionary: readonly string[], code: number) => {
      if (cache[code]! < 0) cache[code] = add(dictionary[code]!);
      return cache[code]!;
    };
    const fromNodes = new Int32Array(from.dictionary.length).fill(-1);
    const toNodes = new Int32Array(to.dictionary.length).fill(-1);
    const stride = names.length + from.dictionary.length + to.dictionary.length;
    const linkOf = new Map<number, number>();
    const source: number[] = [];
    const target: number[] = [];
    const sums: number[] = [];
    const labels: number[] = [];
    const linkOfRow = new Int32Array(links.length).fill(-1);
    // Per link, which ways its rows run: from its source to its target (1), back (2).
    const ways: number[] = [];
    for (let row = 0; row < links.length; row++) {
      const a = from.codes[row]!;
      const b = to.codes[row]!;
      if (a < 0 || b < 0) continue;
      const value = values ? values[row]! : 1;
      if (!(value > 0 && value < Number.POSITIVE_INFINITY)) continue;
      const s = nodeOfCode(fromNodes, from.dictionary, a);
      const t = nodeOfCode(toNodes, to.dictionary, b);
      const key = this.#pair({ stride }, s, t);
      let link = linkOf.get(key);
      const code = named ? named.codes[row]! : -1;
      if (link === undefined) {
        link = sums.length;
        linkOf.set(key, link);
        source.push(s);
        target.push(t);
        sums.push(0);
        labels.push(code);
        ways.push(0);
      } else if (labels[link] !== code) labels[link] = -2;
      sums[link]! += value;
      ways[link]! |= source[link] === s ? 1 : 2;
      linkOfRow[row] = link;
    }

    // Totals beyond the largest double are left out, keeping link numbers
    // dense; loops are numbered after the links between two nodes.
    const kept: number[] = [];
    const loops: number[] = [];
    for (let link = 0; link < sums.length; link++)
      if (sums[link]! < Number.POSITIVE_INFINITY)
        (source[link] === target[link] ? loops : kept).push(link);
    const between = kept.length;
    for (const loop of loops) kept.push(loop);
    if (loops.length > 0 || kept.length < sums.length) {
      const renumber = new Int32Array(sums.length).fill(-1);
      linkOf.clear();
      kept.forEach((link, i) => {
        renumber[link] = i;
        linkOf.set(this.#pair({ stride }, source[link]!, target[link]!), i);
      });
      for (let row = 0; row < linkOfRow.length; row++)
        if (linkOfRow[row]! >= 0) linkOfRow[row] = renumber[linkOfRow[row]!]!;
    }
    const count = names.length;
    const value = Float64Array.from(kept, (link) => sums[link]!);
    // Heavier links pull somewhat harder, without making the simulation stiff.
    const pulls = value.subarray(0, between);
    let largest = 0;
    for (const v of pulls) largest = Math.max(largest, v);
    let heaviest = largest;
    for (const v of value.subarray(between)) heaviest = Math.max(heaviest, v);
    const built: Omit<Network, "pairs"> = {
      versions,
      names,
      nodeOf,
      tabled,
      group: new Int32Array(count).fill(-1),
      groups: [],
      colorless: colorlessOf(lacking, count),
      size: spec.size === undefined ? undefined : new Float64Array(count).fill(Number.NaN),
      source: Int32Array.from(kept, (link) => source[link]!),
      target: Int32Array.from(kept, (link) => target[link]!),
      value,
      heaviest,
      strength:
        spec.value === undefined
          ? undefined
          : Float64Array.from(pulls, (v) => 0.5 + 0.5 * Math.sqrt(v / largest)),
      ways: Uint8Array.from(kept, (link) => ways[link]!),
      directed: spec.directed === true,
      linkOf,
      stride,
      linkOfRow,
      label: named ? Int32Array.from(kept, (link) => labels[link]!) : undefined,
      labels: named?.dictionary ?? [],
    };
    // One view of the links between two nodes for the layout's life: positions compare networks by identity.
    const network: Network = Object.assign(built, {
      pairs:
        loops.length === 0
          ? built
          : {
              ...built,
              source: built.source.subarray(0, between),
              target: built.target.subarray(0, between),
              ways: built.ways.subarray(0, between),
            },
    });
    // Groups in the order of their first node.
    const groupIndex = new Map<number, number>();
    groupOf.forEach((code, node) => {
      if (code === undefined || code < 0) return;
      let index = groupIndex.get(code);
      if (index === undefined) {
        index = network.groups.length;
        groupIndex.set(code, index);
        network.groups.push(groupNames[code]!);
      }
      network.group[node] = index;
    });
    sizeOf.forEach((size, node) => {
      if (network.size) network.size[node] = size;
    });
    this.#network = network;
    return network;
  }

  /**
   * Where nodes are drawn in a room, and how large: the layout scaled to
   * fit at least `margin` inside its edges, then, in a force layout,
   * overlapping nodes pushed apart. Hidden groups keep their places, so
   * showing them again moves nothing. The fit holds while nodes settle, so
   * the view does not move under them.
   */
  #place(network: Network, places: NodePositions, bounds: Rect, margin: number): Placement {
    let kept = this.#placed.get(places);
    if (!kept) {
      kept = new Map();
      this.#placed.set(places, kept);
    }
    // Laid out in a room of the size at its corner, then moved to the room:
    // facet panels of one size share the work, and draw nodes alike.
    // Positions as they are now, and the network they place (whose sizes radii follow).
    const shown = `${places.revision} ${network.versions}`;
    const size = `${shown} ${bounds.width} ${bounds.height} ${margin}`;
    let placed = kept.get(size);
    if (!placed) {
      if (kept.size > 8 || ![...kept.keys()][0]?.startsWith(`${shown} `)) kept.clear();
      placed = this.#placeAt(network, places, { ...bounds, x: 0, y: 0 }, margin);
      kept.set(size, placed);
    }
    if (bounds.x === 0 && bounds.y === 0) return placed;
    const at = placed.at.map((v, i) => v + (i % 2 === 0 ? bounds.x : bounds.y));
    const fit = { ...placed.fit, cx: placed.fit.cx + bounds.x, cy: placed.fit.cy + bounds.y };
    return { ...placed, key: `${size} ${bounds.x} ${bounds.y}`, at, fit };
  }

  #placeAt(network: Network, places: NodePositions, bounds: Rect, margin: number): Placement {
    const key = `${places.revision} ${network.versions} ${bounds.width} ${bounds.height} ${margin} 0 0`;
    const count = network.names.length;
    // Nodes shrink in rooms crowded with them, so they stay apart.
    const room = Math.max(1, bounds.width * bounds.height);
    const crowding = Math.min(1, Math.max(0.45, Math.sqrt(room / Math.max(1, count)) / 60));
    const radii = this.#radii(network, crowding);
    let largest = 0;
    for (const r of radii) largest = Math.max(largest, r);
    const circular = this.#layout.type === "circular";
    // A circle's labels stand outside it, beside the nodes at its left and right.
    const labelRoom = circular && margin > 0 ? Math.min(80, bounds.width / 6) : 0;
    const inset = Math.max(largest + RING + 1, margin, this.#loopReach(network, radii, crowding));
    const options = {
      inset,
      insetX: Math.max(inset, labelRoom),
      maxScale: MAX_SCALE,
      // A circle stays round.
      maxStretch: circular ? 1 : MAX_STRETCH,
    };
    const positions = places.shown!;
    const { insetX, maxStretch } = options;
    const fit = places.fit(
      `${bounds.width} ${bounds.height} ${inset} ${insetX} ${maxStretch}`,
      () => layoutFit(places.own ?? positions, bounds, options),
    );
    const at = fitLayout(positions, fit);
    const inside = {
      x: bounds.x + RING,
      y: bounds.y + RING,
      width: Math.max(0, bounds.width - 2 * RING),
      height: Math.max(0, bounds.height - 2 * RING),
    };
    // Only a force layout's nodes may overlap, and only where they can be
    // set apart: nodes whose circles would cover the room stay as they are.
    let area = 0;
    for (const r of radii) area += (2 * r + RING + 1) ** 2;
    if (this.#layout.type === "force" && area < inside.width * inside.height)
      separate(at, radii, inside, RING + 1);
    return { key, at, radii, crowding, fit, turns: this.#turns(network, at, fit) };
  }

  /**
   * How far from its node's middle the largest loop of `network` may reach,
   * stroke and arrowhead included: 0 without loops. A facet panel's are as
   * wide as its own totals make them, up to the widest link.
   */
  #loopReach({ pairs, source }: Network, radii: Float64Array, crowding: number): number {
    let widest = 0;
    for (let link = pairs.source.length; link < source.length; link++)
      widest = Math.max(widest, radii[source[link]!]!);
    if (widest === 0) return 0;
    const width = Math.max(0.6, crowding) * WIDTH_RANGE[this.spec.value === undefined ? 0 : 1];
    return loopReach(rimOf(widest), width);
  }

  /**
   * The way each node's loop points, nodes being at `at`: out of a circle,
   * across a layered layout's direction, and elsewhere into the widest gap
   * between the node's links, the one nearest upward of those as wide.
   */
  #turns(
    { pairs, source }: Network,
    at: Float64Array,
    fit: LayoutFit,
  ): Map<number, number> | undefined {
    const first = pairs.source.length;
    if (source.length === first) return undefined;
    const turns = new Map<number, number>();
    const layout = this.#layout;
    if (layout.type === "layered") {
      // Left of nodes over each other, whose names stand on the right.
      const turn = layout.direction === "down" || layout.direction === "up" ? Math.PI : UP;
      for (let link = first; link < source.length; link++) turns.set(source[link]!, turn);
      return turns;
    }
    const looped = new Map<number, number[]>();
    for (let link = first; link < source.length; link++) looped.set(source[link]!, []);
    if (layout.type === "circular") {
      // The circle's middle is the layout's 0, 0; one node alone stands there.
      for (const node of looped.keys()) {
        const dx = at[node * 2]! - (fit.cx - fit.mx * fit.sx);
        const dy = at[node * 2 + 1]! - (fit.cy - fit.my * fit.sy);
        turns.set(node, Math.hypot(dx, dy) > 1 ? Math.atan2(dy, dx) : UP);
      }
      return turns;
    }
    const angle = (from: number, to: number) =>
      Math.atan2(at[to * 2 + 1]! - at[from * 2 + 1]!, at[to * 2]! - at[from * 2]!);
    for (let link = 0; link < first; link++) {
      const [s, t] = [source[link]!, pairs.target[link]!];
      looped.get(s)?.push(angle(s, t));
      looped.get(t)?.push(angle(t, s));
    }
    for (const [node, angles] of looped) turns.set(node, widestGap(angles));
    return turns;
  }

  /**
   * Whether the network, as its tables are now, has the node keyed `key`
   * (drawn or not), the mark being `id` among its chart's: what a host that
   * keeps moves without drawing the chart (a notebook widget with no display
   * open) asks to let go of those of nodes the data took.
   */
  ownsNode(key: string, id: string | number): boolean {
    return nodeOfKey(this.#build(), id, key) >= 0;
  }

  /**
   * The moves of a network not drawn (too large, or still being arranged):
   * its nodes can be moved, and keep their moves, though none can be dragged.
   */
  #unplaced(network: Network, id: string | number): NodeMoves {
    const owns = (key: string) => nodeOfKey(network, id, key) >= 0;
    return {
      current: () => this.#versions() === network.versions,
      owns,
      movable: owns,
      inPanel: owns,
      toLayout: () => [Number.NaN, Number.NaN],
      pixelOf: () => undefined,
    };
  }

  /**
   * The part of the network a facet panel's rows of the links table give:
   * the same nodes and links, each link's total over those rows (0 for
   * links without), the label they name it by, and which undirected links
   * the first of those rows names the other way round (`turned`); kept per
   * rows.
   */
  #part(network: Network, rows: Uint32Array): Network {
    const kept = this.#parts.get(rows);
    if (kept?.versions === network.versions) return kept;
    const { table: links, spec } = this;
    const values = spec.value === undefined ? undefined : links.numbers(spec.value);
    const named =
      spec.linkLabelField === undefined ? undefined : links.categories(spec.linkLabelField);
    const value = new Float64Array(network.value.length);
    // -3 for links none of the rows names yet.
    const label = named && new Int32Array(network.value.length).fill(-3);
    const from = spec.directed ? undefined : links.categories(spec.source);
    let turned: Uint8Array | undefined;
    for (const row of rows) {
      const link = network.linkOfRow[row]!;
      if (link < 0) continue;
      // The panel's first row of an undirected link names its ends, as alone it would.
      if (from && value[link] === 0) {
        const s = network.nodeOf.get(from.dictionary[from.codes[row]!]!);
        if (s !== network.source[link]) {
          turned ??= new Uint8Array(value.length);
          turned[link] = 1;
        }
      }
      value[link]! += values ? values[row]! : 1;
      if (!label) continue;
      const code = named!.codes[row]!;
      label[link] = label[link] === -3 || label[link] === code ? code : -2;
    }
    let heaviest = 0;
    for (const v of value) heaviest = Math.max(heaviest, v);
    const part = { ...network, value, heaviest, label, turned, omitted: undefined };
    this.#parts.set(rows, part);
    return part;
  }

  /** Why the network is too large to lay out, or undefined when it is not. */
  overLimit(): string | undefined {
    const { table, nodes, spec } = this;
    // Its rows and their names are as many links and nodes as it can have:
    // most networks need not be built to tell, and may inherit what is.
    const names = [spec.source, spec.target].map((field) => table.categories(field).dictionary);
    const most = names.reduce((sum, { length }) => sum + length, nodes?.length ?? 0);
    if (table.length <= MAX_LINKS && most <= MAX_NODES) return undefined;
    return overLimit(this.#build());
  }

  legend(
    id: string | number,
    color: (key: string) => string,
    _theme?: unknown,
    _paint?: unknown,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    const network = this.#grouped(this.#build(), features);
    if (overLimit(network)) return [];
    return network.groups.map((group) => {
      const key = groupKey(id, group);
      return { key, label: group ?? MISSING_TEXT, color: color(key) };
    });
  }

  /**
   * `network` with the group of nodes whose row misses the color field's
   * value (keyed null, after the others), where the chart of `features`
   * keeps it (see `keepsMissing`); as it is otherwise.
   */
  #grouped(network: Network, features: Pick<CompiledFeatures, "fields"> | undefined): Network {
    const { colorless } = network;
    const field = this.spec.color;
    if (!colorless || !this.nodes || field === undefined) return network;
    if (!keepsMissing(features, this.nodes, field)) return network;
    let grouped = this.#withMissing.get(network);
    if (!grouped) {
      const index = network.groups.length;
      const group = Int32Array.from(network.group, (g, node) => (colorless[node] ? index : g));
      grouped = { ...network, group, groups: [...network.groups, null] };
      this.#withMissing.set(network, grouped);
    }
    return grouped;
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const whole = this.#build();
    const { bounds, theme, hidden, locale, rows } = frame;
    // The chart's state of the panel keeps where nodes are; a lone mark keeps its own.
    const slot = frame.nodePositions ?? this.#positions;
    // What the panel's rows leave out, whether or not its links can be drawn yet.
    const omissions = () => this.#omissions(rows ? this.#part(whole, rows) : whole, rows);
    const refused = overLimit(whole);
    if (refused) {
      if (slot.current) this.#picking.delete(slot.current);
      // Moves of nodes the network has stay for when it is drawn again.
      return { ...drawnEmpty(`${refused}.`), moves: this.#unplaced(whole, frame.id) };
    }
    let places = slot.current;
    if (places?.owner !== frame.id) slot.current = places = new NodePositions(frame.id);
    // Moved nodes are held where they were put; a drag is not yet a move.
    const moved = frame.moved?.at;
    const held = new Map<number, readonly [number, number]>();
    for (const [key, place] of frame.moved?.held ?? []) {
      const node = nodeOfKey(whole, frame.id, key);
      if (node >= 0) held.set(node, place);
    }
    places.update(whole.pairs, this.#layout, held, frame.clock);
    if (places.failure) {
      // Links spanning more layers than a layered layout routes.
      this.#picking.delete(places);
      return {
        ...drawnEmpty(
          `N${describeNetwork(whole).slice(1)}: too many layers between linked nodes to route (${places.failure}); use another layout, or filter the links.`,
        ),
        moves: this.#unplaced(whole, frame.id),
      };
    }
    if (!places.shown) {
      this.#picking.delete(places);
      // Nodes can be moved already (moves restored as a chart mounts), though not dragged.
      return {
        ...drawnEmpty(
          frame.say("arranging", "Arranging the network. Nodes: {nodes}. Links: {links}.", {
            nodes: whole.names.length,
            links: whole.source.length,
          }),
        ),
        omissions,
        pending: true,
        moves: this.#unplaced(whole, frame.id),
      };
    }
    // A facet panel draws its rows' links, with their totals there, and the
    // nodes they join, where the whole network's layout puts them.
    const network = this.#grouped(rows ? this.#part(whole, rows) : whole, frame.features);
    const { names, source, target, value, group, groups } = network;
    const count = names.length;
    // Names, labels, and amounts through the fields' displays, where the chart
    // has any: node names as the fields naming them write them where they
    // agree. Keys stay raw.
    const { spec, table, nodes: nodeTable } = this;
    const fields = frame.features?.fields;
    const linkText = fields?.items(table);
    const nodeText = fields?.items(nodeTable);
    const reads: (readonly [Table, string])[] = [
      [table, spec.source],
      [table, spec.target],
    ];
    if (nodeTable) reads.push([nodeTable, spec.node!]);
    const written: Network = fields
      ? {
          ...network,
          names: fields.names(reads, network.names),
          labels: network.labels.map(
            (label) => linkText!.value(spec.linkLabelField)?.(label) ?? label,
          ),
        }
      : network;
    const format = (v: number) => formatNumber(v, locale);
    const amount = linkText?.amount(spec.value) ?? format;
    const valueLabel = linkText?.label(spec.value!) ?? spec.value;
    const directed = this.spec.directed === true;

    // Group colors; nodes without a group are muted, unless no node has one.
    const groupColors = groups.map((name) => frame.color(groupKey(frame.id, name)));
    const plain = groups.length > 0 ? theme.muted : frame.color(groupKey(frame.id, undefined));
    const colorOf = (node: number) => (group[node]! >= 0 ? groupColors[group[node]!]! : plain);
    // Whether each group is hidden, looked up once a draw: nodes of no group
    // first, with the mark's own key (`{"mark":...}`), which hides it whole.
    const hiddenGroups = Uint8Array.from([undefined, ...groups], (name) =>
      hidden.has(groupKey(frame.id, name)) ? 1 : 0,
    );

    const labeled = spec.labels !== false;
    // Room for half a line of text above and below, so labels at the edges fit.
    const margin = labeled ? Math.round(theme.fontSize * 1.25) / 2 : 0;
    const placement = this.#place(whole, places, bounds, margin);
    const { radii, crowding, fit, turns } = placement;

    const { heaviest } = network;
    // Links thin out in crowded rooms, as nodes shrink.
    const thin = Math.max(0.6, crowding);
    const widthOf = (link: number) =>
      thin *
      (this.spec.value === undefined
        ? WIDTH_RANGE[0]
        : WIDTH_RANGE[0] + (WIDTH_RANGE[1] - WIDTH_RANGE[0]) * (value[link]! / heaviest));
    // Links within a group take its color; others are muted.
    const linkColor = (link: number) => {
      const g = group[source[link]!]!;
      return g >= 0 && g === group[target[link]!] ? groupColors[g]! : theme.muted;
    };
    // A directed link whose pair runs the other way too bows to its own side;
    // a layered layout's links curve through their bend points instead.
    const routes = places.routes;
    const looped = (link: number) => source[link] === target[link];
    const bowed = (link: number) =>
      !routes &&
      directed &&
      !looped(link) &&
      network.linkOf.has(this.#pair(network, target[link]!, source[link]!));
    // Most links are straight between their ends: indexed, and drawn on the GPU, without a route.
    const straight = (link: number) => !routes && !looped(link) && !bowed(link);
    // What is drawn, whatever the view: kept while the view and the positions change.
    const sketch = this.#sketch(
      rows ?? places,
      {
        network,
        hidden: hiddenGroups,
        crowding,
        colors: [...groupColors, plain, theme.muted],
        selected: [this.nodes && frame.selected?.(this.nodes), frame.selected?.(this.table)],
      },
      { rows, radii, widthOf, linkColor, colorOf, muted: theme.muted },
    );
    const { nodes, links, degree, into, out, joined, litNodes } = sketch;

    const plane = graphView(fit, bounds, frame.viewport);
    const navigating = !!(frame.viewport?.x || frame.viewport?.y);
    const at = navigating || (moved && moved.size > 0) ? placement.at.slice() : placement.at;
    if (navigating) {
      for (let node = 0; node < count; node++) {
        at[node * 2] = plane.x.map(fit.mx + (placement.at[node * 2]! - fit.cx) / (fit.sx || 1));
        at[node * 2 + 1] = plane.y.map(
          fit.my + (placement.at[node * 2 + 1]! - fit.cy) / (fit.sy || 1),
        );
      }
    }
    const clampX = (node: number, x: number) =>
      Math.min(bounds.x + bounds.width - radii[node]!, Math.max(bounds.x + radii[node]!, x));
    const clampY = (node: number, y: number) =>
      Math.min(bounds.y + bounds.height - radii[node]!, Math.max(bounds.y + radii[node]!, y));
    // Manual positions project without pinning nodes to the current view edge.
    const pixelAt = ([lx, ly]: readonly [number, number]): [number, number] => [
      plane.x.map(lx),
      plane.y.map(ly),
    ];
    // Nodes moved by hand, where `view` puts their places.
    const putMoved = (into: Float64Array, view: typeof plane) => {
      for (const [key, place] of moved ?? []) {
        const node = nodeOfKey(network, frame.id, key);
        if (node < 0) continue;
        into[node * 2] = view.x.map(place[0]);
        into[node * 2 + 1] = view.y.map(place[1]);
      }
    };
    putMoved(at, plane);
    // Where nodes stand unzoomed: what a view keeps apart, it projects apart.
    const unzoomed = () => {
      if (!navigating) return at;
      if (!moved?.size) return placement.at;
      const base = placement.at.slice();
      putMoved(base, graphView(fit, bounds, undefined));
      return base;
    };
    const x = (node: number) => at[node * 2]!;
    const y = (node: number) => at[node * 2 + 1]!;

    const across = this.#layout.type === "layered" ? this.#layout.direction : undefined;
    // Many links are drawn through their bend points straight, which costs a chord a span.
    const curved = source.length <= CURVED_LINKS;
    const rim = (node: number) => rimOf(radii[node]!);
    // The length of the sides of arrowheads on links `width` wide.
    const headOf = (width: number) => Math.max(ARROW * Math.max(0.6, crowding), width * 2.5);
    // Routes from nodes' pixels, bend points mapped from layout units as they are.
    const routing =
      (px: (node: number) => number, py: (node: number) => number, mapX: Map1, mapY: Map1) =>
      (link: number): Route => {
        const [s, t] = [source[link]!, target[link]!];
        if (s === t) {
          const width = widthOf(link);
          const side = directed ? headOf(width) : 0;
          return loopRoute(px(s), py(s), rim(s), width, turns!.get(s)!, side);
        }
        if (!routes) return routeOf(px(s), py(s), px(t), py(t), bowed(link));
        const points = [px(s), py(s)];
        for (let k = routes.starts[link]!; k < routes.starts[link + 1]!; k++)
          points.push(mapX(routes.bends[k * 2]!), mapY(routes.bends[k * 2 + 1]!));
        points.push(px(t), py(t));
        const vertical = across === "down" || across === "up";
        // Directed links each way between two nodes go a few pixels to either side.
        if (directed && network.linkOf.has(this.#pair(network, t, s))) {
          if (points.length === 4)
            points.splice(2, 0, (points[0]! + points[2]!) / 2, (points[1]! + points[3]!) / 2);
          const side = (s < t ? 1 : -1) * LAYER_SIDE;
          for (let i = 2; i < points.length - 2; i += 2) points[i + (vertical ? 0 : 1)]! += side;
        }
        return pathRoute(points, vertical, curved);
      };
    const route = routing(
      x,
      y,
      (v) => plane.x.map(v),
      (v) => plane.y.map(v),
    );
    /**
     * Pushes x0, y0, x1, y1 of the segments link `link` is drawn with onto
     * `coords`, and returns the path data of its bow or loop, if it has one;
     * with `curves`, pushes the ends and control of each of its curves there
     * instead, as the path data rounds them.
     */
    const trace = (link: number, width: number, coords: number[], curves?: number[]): string => {
      const t = target[link]!;
      // Undirected layered links of large networks go straight between their bend points.
      if (!directed && routes && !curved && !looped(link)) {
        let [ax, ay] = [x(source[link]!), y(source[link]!)];
        for (let k = routes.starts[link]!; k < routes.starts[link + 1]!; k++) {
          const bx = plane.x.map(routes.bends[k * 2]!);
          const by = plane.y.map(routes.bends[k * 2 + 1]!);
          coords.push(ax, ay, bx, by);
          [ax, ay] = [bx, by];
        }
        coords.push(ax, ay, x(t), y(t));
        return "";
      }
      const r = route(link);
      // Directed links end at the target's ring, an arrowhead's tip there; loops do already.
      const end = directed && !looped(link) ? rim(t) : 0;
      const [ex, ey] = r.pointBack(end);
      const bends = r.bow ? [r.x0, r.y0, r.cx, r.cy, ex, ey] : r.loop;
      if (!bends && r.path) {
        // Chords of the curve, the last ending at the arrowhead's tip.
        const { path } = r;
        for (let i = 2; i < path.length; i += 2) {
          const last = i === path.length - 2;
          coords.push(path[i - 2]!, path[i - 1]!, last ? ex : path[i]!, last ? ey : path[i + 1]!);
        }
      } else if (!bends) coords.push(r.x0, r.y0, ex, ey);
      if (directed && !r.loop) {
        const direction = r.direction();
        const side = headOf(width);
        for (const turn of [ARROW_ANGLE, -ARROW_ANGLE])
          coords.push(ex, ey, ...wing(ex, ey, direction, side, turn));
      }
      if (!bends) return "";
      if (curves) {
        for (const v of bends) curves.push(Math.round(v * 10) / 10);
        return "";
      }
      let d = "";
      for (let k = 0; k < bends.length; k += 6) {
        const [x0, y0, cx, cy, x1, y1] = bends.slice(k, k + 6).map((v) => n(v)) as string[];
        const start = `${x0} ${y0}`;
        d += `${d.endsWith(` ${start}`) ? "" : `M${start}`}Q${cx} ${cy} ${x1} ${y1}`;
      }
      return d;
    };
    // How far from its node the largest loop reaches.
    let widestLoop = 0;
    for (const [node, link] of sketch.loops ?? [])
      widestLoop = Math.max(widestLoop, loopReach(rim(node), widthOf(link)));
    const ringColor = surface(theme);
    const opacity = LINK_OPACITY[isLightColor(ringColor) === false ? "dark" : "light"];
    // Links are drawn part by part, each part's straight links before its
    // bowed ones and loops, and in order within those.
    const layer = (i: number) =>
      sketch.partOf[i]! * 2 + (looped(links[i]!) || bowed(links[i]!) ? 1 : 0);
    const linkAbove = (i: number, j: number) =>
      layer(i) !== layer(j) ? layer(i) > layer(j) : i > j;
    const font = `${theme.fontSize}px ${theme.font}`;
    // What the Canvas path draws of links and nodes: each draw projects the
    // parts and runs into packed coordinates.
    const placedGeometry = (): Geometry[] => {
      const geometry: Geometry[] = [];
      sketch.parts.forEach(({ width, color, dim, links: members }, i) => {
        const shown = dim ? opacity * DIM : opacity;
        let d = "";
        // Undirected straight links, most of them in large networks, need no
        // route; loops, last among a part's links, do.
        let direct = directed || routes ? 0 : members.length;
        while (direct > 0 && looped(members[direct - 1]!)) direct--;
        const traced: number[] = [];
        for (let k = direct; k < members.length; k++) d += trace(members[k]!, width, traced);
        const coords = new Float32Array(direct * 4 + traced.length);
        for (let k = 0; k < direct; k++) {
          const s = source[members[k]!]! * 2;
          const t = target[members[k]!]! * 2;
          coords[k * 4] = at[s]!;
          coords[k * 4 + 1] = at[s + 1]!;
          coords[k * 4 + 2] = at[t]!;
          coords[k * 4 + 3] = at[t + 1]!;
        }
        coords.set(traced, direct * 4);
        if (coords.length > 0)
          geometry.push({
            kind: "segments",
            draw: segmentDrawing,
            key: `graph-links-${i}${dim ? "-dimmed" : ""}`,
            stroke: color,
            strokeWidth: width,
            opacity: shown,
            coords,
            count: coords.length / 4,
          } as SegmentGeometry);
        if (d)
          geometry.push({
            kind: "shapes",
            draw: shapesDrawing,
            key: `graph-bows-${i}${dim ? "-dimmed" : ""}`,
            shapes: [
              {
                d,
                fill: "none",
                stroke: color,
                strokeWidth: width,
                opacity: shown,
                dash: undefined,
              } as PathShape,
            ],
            font,
            fontSize: theme.fontSize,
          } as ShapesGeometry);
      });
      // Nodes, each filled and ringed in the surface color.
      for (const run of sketch.runs) {
        const coords = new Float32Array(run.nodes.length * 2);
        for (let k = 0; k < run.nodes.length; k++) {
          coords[k * 2] = at[run.nodes[k]! * 2]!;
          coords[k * 2 + 1] = at[run.nodes[k]! * 2 + 1]!;
        }
        geometry.push({
          kind: "point",
          draw: pointDrawing,
          key: run.key,
          fill: run.palette[0] ?? ringColor,
          fillOpacity: run.dim ? DIM : 1,
          opaque: false,
          ring: { color: ringColor, width: sketch.thinnest, ...(run.dim && { opacity: DIM }) },
          radius: run.largest,
          symbol: "circle",
          coords,
          count: run.nodes.length,
          radii: run.sizes,
          colors: run.colors,
        } as PointGeometry);
      }
      return geometry;
    };
    // Large networks are left to the GPU painter, which draws the same.
    const geometry: Geometry[] = [];
    if (frame.clouds && nodes.length + links.length / 20 >= GPU_WORK) {
      const gpu = gpuSketch(sketch, !!routes, straight, (link) =>
        directed ? rim(target[link]!) : 0,
      );
      const moves = [...(moved ?? [])];
      let first = 0;
      const strokes: LinkStroke[] = [];
      sketch.parts.forEach(({ width, color, dim }, i) => {
        const style = { width, color, opacity: dim ? opacity * DIM : opacity };
        const count = gpu.straight[i]!;
        // What only the CPU routes: every link through bend points, loops, a
        // bowed link's arrowhead (along its curve) and the curve itself, its own stroke.
        const traced: number[] = [];
        const curves: number[] = [];
        for (const link of gpu.traced[i]!) trace(link, width, traced, curves);
        strokes.push({
          ...style,
          first,
          count,
          arrow: directed ? [headOf(width), ARROW_ANGLE] : undefined,
          segments: traced.length ? Float32Array.from(traced) : undefined,
        });
        if (curves.length)
          strokes.push({ ...style, first: 0, count: 0, curves: Float32Array.from(curves) });
        first += count;
      });
      geometry.push({
        kind: "network",
        draw: networkDrawing,
        key: "graph-network",
        at,
        revision: JSON.stringify([placement.key, frame.viewport, moves]),
        unzoomed: { revision: JSON.stringify([placement.key, moves]), at: unzoomed },
        sketch: gpu.drawn,
        strokes,
        ring: { color: ringColor, width: sketch.thinnest },
        count: nodes.length + links.length,
        placed: placedGeometry,
      } as NetworkGeometry);
    } else geometry.push(...placedGeometry());
    if (labeled || network.label) {
      // A circle's labels point outward: left of the nodes on its left half.
      const middle = plane.x.map(0);
      const leftward =
        this.#layout.type === "circular" ? (node: number) => x(node) < middle : () => false;
      // What names keep clear of: nodes, names already placed, and beside nodes, loops.
      const loopOf = (node: number) => {
        const link = sketch.loops?.get(node);
        return link === undefined
          ? undefined
          : loopCircle(x(node), y(node), rim(node), widthOf(link), turns!.get(node)!);
      };
      const covers = covering(
        bounds,
        nodes,
        at,
        radii,
        Math.max(sketch.widest, widestLoop),
        margin,
        loopOf,
      );
      if (labeled)
        geometry.push(...this.#labels(written, degree, at, radii, frame, covers, leftward));
      if (network.label) geometry.push(...this.#linkLabels(written, links, route, frame, covers));
    }

    const nodeLabel = (field: string) => nodeText?.label(field) ?? field;
    const groupText = nodeText?.value(spec.color);
    const sizeText = nodeText?.value(spec.size) ?? format;
    const nodeItem = (node: number): LayoutItem => {
      const details: string[] = [];
      const { color, size } = spec;
      if (group[node]! >= 0) {
        const name = groups[group[node]!]!;
        details.push(`${nodeLabel(color!)} ${groupText?.(name) ?? name ?? MISSING_TEXT}`);
      }
      if (network.size && Number.isFinite(network.size[node]))
        details.push(`${nodeLabel(size!)} ${sizeText(network.size[node]!)}`);
      let text = plural(degree[node]!, "link", "links");
      const measured = spec.value !== undefined;
      const numbers = {
        links: degree[node]!,
        total: measured ? into[node]! + out[node]! : degree[node]!,
        ...(directed && { in: into[node]!, out: out[node]! }),
      };
      const write = sumText(amount);
      if (measured) {
        const ways = [
          into[node]! > 0 ? `${write(into[node]!)} in` : "",
          out[node]! > 0 ? `${write(out[node]!)} out` : "",
        ].filter(Boolean);
        text += `, ${valueLabel} ${directed && ways.length > 0 ? ways.join(", ") : write(numbers.total)}`;
      }
      if (details.length > 0) text += ` (${details.join(", ")})`;
      return {
        key: JSON.stringify([frame.id, names[node]]),
        label: written.names[node]!,
        color: colorOf(node),
        value: numbers.total < Number.POSITIVE_INFINITY ? numbers.total : Number.NaN,
        text,
        written: this.#nodeWriter,
        itemReader: nodeReader(
          numbers,
          (value, measure) => (measure === "links" ? format : write)(value),
          spec.node,
          names[node],
        ),
        px: x(node),
        py: y(node),
        outline: circle(x(node), y(node), radii[node]! + ringWidth(radii[node]!) + 1.5),
      };
    };
    const linkItem = (i: number): LayoutItem => {
      const link = links[i]!;
      const [s, t] = endsOf(network, link);
      const r = route(link);
      const code = network.label?.[link] ?? -1;
      const named = code >= 0 ? written.labels[code]! : "";
      // Without values, a link says how many rows it is, where more than one.
      const count = value[link]!;
      const said =
        spec.value !== undefined ? amount(count) : count > 1 ? plural(count, "row", "rows") : "";
      const [mx, my] = r.middle();
      return {
        key: JSON.stringify([frame.id, names[s], names[t]]),
        label: `${written.names[s]} ${directed ? "→" : "—"} ${written.names[t]}`,
        color: linkColor(link),
        value: value[link]!,
        text: [named, said].filter(Boolean).join(spec.value === undefined ? ", " : ": "),
        itemReader: linkReader(spec, names[s]!, names[t]!),
        px: mx,
        py: my,
        outline: routePath(r, widthOf(link) / 2 + 2),
      };
    };
    const { nodePlace } = sketch;
    // Each link's place among those drawn, found once a link key is looked up.
    const placeOfLink = (link: number) => {
      if (!sketch.linkPlace) {
        const place = new Int32Array(source.length).fill(-1);
        links.forEach((link, i) => {
          place[link] = i;
        });
        sketch.linkPlace = place;
      }
      return link < 0 ? -1 : sketch.linkPlace[link]!;
    };
    /** The link an item key names, -1 for none drawn. */
    const linkOfKey = (parts: unknown[]) => {
      const s = network.nodeOf.get(parts[1] as string) ?? -1;
      const t = network.nodeOf.get(parts[2] as string) ?? -1;
      const link = s < 0 || t < 0 ? undefined : network.linkOf.get(this.#pair(network, s, t));
      return link === undefined ? -1 : link;
    };
    const keyParts = (key: string): unknown[] | undefined => {
      let parts: unknown;
      try {
        parts = JSON.parse(key);
      } catch {
        return undefined;
      }
      return Array.isArray(parts) && parts[0] === frame.id && parts.length <= 3 ? parts : undefined;
    };
    // Nodes are drawn as #nodeRuns stacks them: those the selection
    // leaves out first, then the largest first, then in order.
    const drawnAbove = (a: number, b: number) => {
      const la = litNodes?.[a] ?? 0;
      const lb = litNodes?.[b] ?? 0;
      if (la !== lb) return la > lb;
      return radii[a] !== radii[b] ? radii[a]! < radii[b]! : a > b;
    };
    const moves: NodeMoves = {
      current: () => this.#versions() === network.versions,
      owns: (key) => nodeOfKey(network, frame.id, key) >= 0,
      movable: (key) => nodePlace[nodeOfKey(network, frame.id, key)]! >= 0,
      inPanel: (key) => {
        const node = nodeOfKey(network, frame.id, key);
        return node >= 0 && (!joined || joined[node] === 1);
      },
      toLayout: (key, px, py) => {
        const node = nodeOfKey(network, frame.id, key);
        if (node >= 0) [px, py] = [clampX(node, px), clampY(node, py)];
        return [plane.x.invert(px), plane.y.invert(py)];
      },
      pixelOf: (key, place) => {
        const node = nodeOfKey(network, frame.id, key);
        if (node < 0) return undefined;
        return place ? pixelAt(place) : [x(node), y(node)];
      },
    };
    // Picking candidates come from the layout as fitted to the room, before
    // any zoom: the pointer is mapped back there, so they last while the view
    // pans and zooms. At a zoom of 1 or more, everything within reach on
    // screen is within reach there too; a view set wider is indexed as drawn.
    const fitted = plane.zoom >= 1;
    const fitX = (v: number) => fit.cx + (v - fit.mx) * fit.sx;
    const fitY = (v: number) => fit.cy + (v - fit.my) * fit.sy;
    const baseAt = fitted && (navigating || moved) ? placement.at.slice() : at;
    if (baseAt !== at)
      for (const [key, [lx, ly]] of moved ?? []) {
        const node = nodeOfKey(network, frame.id, key);
        if (node >= 0) [baseAt[node * 2], baseAt[node * 2 + 1]] = [fitX(lx), fitY(ly)];
      }
    const bx = (node: number) => baseAt[node * 2]!;
    const by = (node: number) => baseAt[node * 2 + 1]!;
    const baseRoute = baseAt === at ? route : routing(bx, by, fitX, fitY);
    const toBase = (px: number, py: number): [number, number] =>
      fitted ? [fitX(plane.x.invert(px)), fitY(plane.y.invert(py))] : [px, py];
    // Indexed where nodes are, or might be moved to, within a few rooms of the room.
    let [left, top, right, bottom] = [
      bounds.x,
      bounds.y,
      bounds.x + bounds.width,
      bounds.y + bounds.height,
    ];
    let largest = 0;
    for (const node of nodes) {
      left = Math.min(left, bx(node));
      right = Math.max(right, bx(node));
      top = Math.min(top, by(node));
      bottom = Math.max(bottom, by(node));
      largest = Math.max(largest, radii[node]!);
    }
    // With room for the nodes' circles and links' strokes around them.
    const pad = Math.max(largest, widestLoop, WIDTH_RANGE[1] / 2 + 2) + REACH;
    [left, top, right, bottom] = [left - pad, top - pad, right + pad, bottom + pad];
    const indexed = {
      x: Math.max(left, bounds.x - 2 * bounds.width),
      y: Math.max(top, bounds.y - 2 * bounds.height),
      width: 0,
      height: 0,
    };
    indexed.width = Math.min(right, bounds.x + 3 * bounds.width) - indexed.x;
    indexed.height = Math.min(bottom, bounds.y + 3 * bounds.height) - indexed.y;
    // Nodes and links reaching beyond that (moved there, or bowing or
    // bending out) are looked through one by one.
    const beyond = (left: number, top: number, right: number, bottom: number) =>
      left < indexed.x ||
      right > indexed.x + indexed.width ||
      top < indexed.y ||
      bottom > indexed.y + indexed.height;
    // Picking candidates depend on positions and widths, not highlight order;
    // each facet panel's on its links.
    const pickKey = JSON.stringify([
      placement.key,
      rows && idOf(rows),
      fitted ? null : frame.viewport,
      [...hidden],
      [...(moved ?? [])],
    ]);
    // Only the latest: grids of 200,000 links take tens of megabytes.
    const owner = rows ?? places;
    let latest = this.#picking.get(owner);
    if (latest?.places !== places || latest.key !== pickKey) {
      latest = { places, key: pickKey, picking: {} };
      this.#picking.set(owner, latest);
    }
    const picking = latest.picking;
    const placeNode: Visit = (grid, k, add) => {
      const node = nodes[k]!;
      const far = radii[node]! + REACH;
      grid.box(node, bx(node) - far, by(node) - far, bx(node) + far, by(node) + far, add);
    };
    const nodeBeyond = (k: number) => {
      const node = nodes[k]!;
      const far = radii[node]! + REACH;
      return beyond(bx(node) - far, by(node) - far, bx(node) + far, by(node) + far);
    };
    // How far from its route's chords a link can be picked.
    const reachOf = (link: number, r: Route) => {
      const reach = widthOf(link) / 2 + REACH;
      // A curve's chords drawn at another zoom differ a little.
      if (r.path) return reach + 2;
      // A bow drawn zoomed lies between its chord and the bow fitted here,
      // never farther from the chord than half the bow's offset.
      return r.bow
        ? reach + Math.hypot(r.cx - (r.x0 + r.x1) / 2, r.cy - (r.y0 + r.y1) / 2) / 2
        : reach;
    };
    // Loops keep their size as the view zooms: a box around their node holds them at any zoom.
    const loopBox = (link: number): [number, number, number, number] => {
      const node = source[link]!;
      const far = loopReach(rim(node), widthOf(link)) + REACH;
      return [bx(node) - far, by(node) - far, bx(node) + far, by(node) + far];
    };
    const placeLink: Visit = (grid, i, add) => {
      const link = links[i]!;
      if (looped(link)) {
        grid.box(i, ...loopBox(link), add);
        return;
      }
      if (straight(link)) {
        const [s, t] = [source[link]!, target[link]!];
        grid.segment(i, bx(s), by(s), bx(t), by(t), widthOf(link) / 2 + REACH, add);
        return;
      }
      const r = baseRoute(link);
      const reach = reachOf(link, r);
      const path = r.path;
      if (!path) grid.segment(i, r.x0, r.y0, r.x1, r.y1, reach, add);
      for (let k = 2; path && k < path.length; k += 2)
        grid.segment(i, path[k - 2]!, path[k - 1]!, path[k]!, path[k + 1]!, reach, add);
    };
    const linkBeyond = (i: number) => {
      const link = links[i]!;
      if (looped(link)) return beyond(...loopBox(link));
      if (straight(link)) {
        const [s, t] = [source[link]!, target[link]!];
        const reach = widthOf(link) / 2 + REACH;
        const [x0, x1] = [bx(s), bx(t)];
        const [y0, y1] = [by(s), by(t)];
        return beyond(
          Math.min(x0, x1) - reach,
          Math.min(y0, y1) - reach,
          Math.max(x0, x1) + reach,
          Math.max(y0, y1) + reach,
        );
      }
      const r = baseRoute(link);
      const reach = reachOf(link, r);
      let [left, right] = [Math.min(r.x0, r.x1), Math.max(r.x0, r.x1)];
      let [top, bottom] = [Math.min(r.y0, r.y1), Math.max(r.y0, r.y1)];
      for (let k = 0; r.path && k < r.path.length; k += 2) {
        [left, right] = [Math.min(left, r.path[k]!), Math.max(right, r.path[k]!)];
        [top, bottom] = [Math.min(top, r.path[k + 1]!), Math.max(bottom, r.path[k + 1]!)];
      }
      return beyond(left - reach, top - reach, right + reach, bottom + reach);
    };
    // Node candidates by node, link candidates by place in `links`: started
    // once, then taken a step at a time, or finished at a pick.
    const nodeSteps = () =>
      (picking.nodeSteps ??= lookupSteps(
        indexed,
        nodes.length,
        placeNode,
        nodeBeyond,
        (k) => nodes[k]!,
      ));
    const linkSteps = () =>
      (picking.linkSteps ??= lookupSteps(indexed, links.length, placeLink, linkBeyond, (i) => i));
    const nodeLookup = () => (picking.nodes ??= finish(nodeSteps()));
    const linkLookup = () => (picking.links ??= finish(linkSteps()));
    return {
      geometry,
      plane,
      itemAt(px, py) {
        if (!inside(bounds, px, py)) return undefined;
        const [qx, qy] = toBase(px, py);
        // The node drawn on top of those under the pointer, else the one
        // whose edge is nearest, within reach.
        let top = -1;
        let best = -1;
        let bestGap = REACH;
        const nearNode = (node: number) => {
          const gap = Math.hypot(px - x(node), py - y(node)) - radii[node]!;
          if (gap <= 0) {
            if (top < 0 || drawnAbove(node, top)) top = node;
          } else if (gap < bestGap || (gap === bestGap && node > best)) {
            best = node;
            bestGap = gap;
          }
        };
        const near = nodeLookup();
        for (const node of near.grid.at(qx, qy)) nearNode(node);
        for (const node of near.far) nearNode(node);
        if (top >= 0) return nodeItem(top);
        if (best >= 0) return nodeItem(best);
        // Else the link nearest the pointer, within reach of its edge; of
        // links as near (those whose stroke it is on), the one drawn on top.
        let nearest = -1;
        let nearestGap = 0;
        const nearLink = (i: number) => {
          const link = links[i]!;
          const gap = Math.max(0, route(link).distance(px, py) - widthOf(link) / 2);
          if (gap > REACH) return;
          if (nearest < 0 || gap < nearestGap || (gap === nearestGap && linkAbove(i, nearest))) {
            nearest = i;
            nearestGap = gap;
          }
        };
        const along = linkLookup();
        for (const i of along.grid.at(qx, qy)) nearLink(i);
        for (const i of along.far) nearLink(i);
        return nearest >= 0 ? linkItem(nearest) : undefined;
      },
      // Nodes' lookup, then links', a step at a time.
      prepare(more) {
        picking.nodes ??= stepped(nodeSteps(), more);
        if (picking.nodes) picking.links ??= stepped(linkSteps(), more);
        return !picking.links;
      },
      count: nodes.length + links.length,
      item: (index) =>
        index < nodes.length ? nodeItem(nodes[index]!) : linkItem(index - nodes.length),
      // A node's circle and ring; a link's stroke along its way: as far as the room shows them.
      itemBounds: (index) => {
        if (index < nodes.length) {
          const node = nodes[index]!;
          const r = radii[node]! + ringWidth(radii[node]!);
          const box = cutTo(bounds, x(node) - r, y(node) - r, x(node) + r, y(node) + r);
          return box && { kind: "node", box };
        }
        // As drawn: its segments, bow, and arrowhead, in its part's width.
        const link = links[index - nodes.length]!;
        const width = Math.round(widthOf(link) * 4) / 4;
        const segments: number[] = [];
        const curves: number[] = [];
        trace(link, width, segments, curves);
        const [x0, y0, x1, y1] = extentOf(segments, curves);
        const half = width / 2;
        const box = cutTo(bounds, x0 - half, y0 - half, x1 + half, y1 + half);
        return box && { kind: "link", box };
      },
      // Links stacked as picking stacks them (`linkAbove`), each its
      // segments, arrowhead, and bow, in its part's width; then nodes as
      // their runs stack them, each its circle and ring.
      *paints() {
        const order = links.map((_, i) => i).sort((a, b) => layer(a) - layer(b) || a - b);
        for (const i of order) {
          const { width } = sketch.parts[sketch.partOf[i]!]!;
          const coords: number[] = [];
          let d = trace(links[i]!, width, coords);
          for (let k = 0; k < coords.length; k += 4)
            d += `M${n(coords[k]!)} ${n(coords[k + 1]!)}L${n(coords[k + 2]!)} ${n(coords[k + 3]!)}`;
          yield { index: nodes.length + i, d, filled: false, width };
        }
        for (const run of sketch.runs)
          for (let k = 0; k < run.nodes.length; k++) {
            const node = run.nodes[k]!;
            const d = circle(x(node), y(node), run.sizes[k]!);
            yield { index: nodePlace[node]!, d, filled: true, width: sketch.thinnest };
          }
      },
      indexOf(key) {
        // Keys are the mark's id and a node's name, or a link's two names.
        const parts = keyParts(key);
        if (!parts || parts.length < 2) return -1;
        if (parts.length === 2) {
          const node = network.nodeOf.get(parts[1] as string);
          return node === undefined ? -1 : nodePlace[node]!;
        }
        const place = placeOfLink(linkOfKey(parts));
        return place < 0 ? -1 : nodes.length + place;
      },
      summary: () => this.#summary(written, nodes, links, degree, places, amount, valueLabel),
      omissions,
      // A node stands for its rows of the nodes table, a link for those of the links table.
      rowsOf: (key, table, hold) => {
        const parts = keyParts(key);
        if (!parts) return undefined;
        if (parts.length === 2) {
          const node = network.nodeOf.get(parts[1] as string);
          // A node only links name stands for no row.
          const rows = node === undefined || table !== this.nodes ? [] : this.#nodeRows(node, hold);
          return rows.length > 0 ? rows : undefined;
        }
        const link = linkOfKey(parts);
        if (link < 0 || table !== this.table) return undefined;
        // In a facet panel, its rows only.
        const out: number[] = [];
        for (const row of rows ?? network.linkOfRow.keys())
          if (network.linkOfRow[row] === link) {
            hold?.(1);
            out.push(row);
          }
        return out;
      },
      // A node's one row of the nodes table, a link's of the links table.
      soleRow: (key, table, field) => {
        const parts = keyParts(key);
        if (!parts || parts.length < 2) return undefined;
        if (parts.length === 2) {
          const node = network.nodeOf.get(parts[1] as string);
          if (node === undefined || table !== this.nodes) return undefined;
          return this.#solesOfNodes(whole, table).of(node, field);
        }
        const link = linkOfKey(parts);
        if (link < 0 || table !== this.table) return undefined;
        return this.#solesOfLinks(network, rows).of(link, field);
      },
      // As `rowsOf` finds them, reading none.
      holdsRows: (key, table) => {
        const parts = keyParts(key);
        if (!parts) return false;
        if (parts.length > 2) return table === this.table && linkOfKey(parts) >= 0;
        // A name no node has is undefined, under no count.
        return table === this.nodes && network.nodeOf.get(parts[1] as string)! < network.tabled;
      },
      lassoed: (polygon, table, shows) => {
        if (table !== this.nodes) return undefined;
        const held = new Uint8Array(count);
        for (const node of nodes) {
          const px = x(node),
            py = y(node);
          if (inside(bounds, px, py) && insidePolygon(polygon, px, py) && shows(px, py))
            held[node] = 1;
        }
        const { codes, dictionary } = table.categories(this.spec.node!);
        const nodeOfCode = Int32Array.from(dictionary, (name) => network.nodeOf.get(name) ?? -1);
        const rows: number[] = [];
        for (let row = 0; row < codes.length; row++)
          if (codes[row]! >= 0 && held[nodeOfCode[codes[row]!]!]) rows.push(row);
        return rows;
      },
      moves,
      pending: places.pending,
    };
  }

  /**
   * What the links of `network`, of `rows` (all rows without them), leave
   * out: rows without a source, a target, or a value, or of a negative one,
   * and those of links of a total too large to represent.
   */
  #omissions(network: Network, rows: Uint32Array | undefined): Omission[] {
    if (network.omitted) return network.omitted;
    const { spec, table } = this;
    let overflowed = 0;
    const tally = linkOmissions(table, spec, rows, undefined, (row) => {
      if (network.linkOfRow[row]! < 0) overflowed++;
    });
    tally.add("overflow", "row", overflowed, spec.value);
    network.omitted = tally.list();
    return network.omitted;
  }

  /**
   * What each node stands for (see `SoleRows`), of `nodes`, the nodes
   * table: no row for a node only links name, several for a name given twice.
   */
  #solesOfNodes(network: Network, nodes: Table): SoleRows {
    let soles = this.#nodeSoles.get(network);
    if (soles) return soles;
    const { names, nodeOf } = network;
    soles = new SoleRows(names.length, nodes, (add) => {
      const { codes, dictionary } = nodes.categories(this.spec.node!);
      const nodeOfCode = Int32Array.from(dictionary, (name) => nodeOf.get(name) ?? -1);
      for (let row = 0; row < codes.length; row++) {
        const node = codes[row]! < 0 ? -1 : nodeOfCode[codes[row]!]!;
        if (node >= 0) add(node, row);
      }
    });
    this.#nodeSoles.set(network, soles);
    return soles;
  }

  /** What each link stands for, of the links table's `rows` (in a facet panel, its own). */
  #solesOfLinks(network: Network, rows: Uint32Array | undefined): SoleRows {
    let soles = this.#linkSoles.get(network);
    if (soles) return soles;
    const { source, linkOfRow } = network;
    soles = new SoleRows(source.length, this.table, (add) => {
      for (const row of rows ?? linkOfRow.keys())
        if (linkOfRow[row]! >= 0) add(linkOfRow[row]!, row);
    });
    this.#linkSoles.set(network, soles);
    return soles;
  }

  /** The rows of the nodes table naming node `node`. */
  #nodeRows(node: number, hold?: HoldRows): number[] {
    const nodes = this.nodes!;
    const { codes, dictionary } = nodes.categories(this.spec.node!);
    const name = this.#network!.names[node];
    const rows: number[] = [];
    for (let row = 0; row < codes.length; row++)
      if (codes[row]! >= 0 && dictionary[codes[row]!] === name) {
        hold?.(1);
        rows.push(row);
      }
    return rows;
  }

  /**
   * What is drawn of `network` (see `Sketch`), for the chart's positions or
   * a facet panel's rows (`owner`): kept while `key` is the same.
   */
  #sketch(
    owner: object,
    key: SketchKey,
    look: {
      rows: Uint32Array | undefined;
      radii: Float64Array;
      widthOf: (link: number) => number;
      linkColor: (link: number) => string;
      colorOf: (node: number) => string;
      muted: string;
    },
  ): Sketch {
    const kept = this.#sketches.get(owner);
    if (kept && sameSketch(kept.key, key)) return kept;
    const { network, hidden, selected } = key;
    const { names, source, target, value, group } = network;
    const count = names.length;
    const shown = (node: number) => hidden[group[node]! + 1] === 0;
    const joined = look.rows && new Uint8Array(count);
    for (let link = 0; joined && link < source.length; link++)
      if (value[link]! > 0) joined[source[link]!] = joined[target[link]!] = 1;
    const nodes: number[] = [];
    for (let node = 0; node < count; node++)
      if (shown(node) && (!joined || joined[node])) nodes.push(node);
    const links: number[] = [];
    for (let link = 0; link < source.length; link++)
      if (shown(source[link]!) && shown(target[link]!) && value[link]! > 0) links.push(link);
    // Each node's drawn links and the sums of their values: links into hidden groups do not count.
    const degree = new Int32Array(count);
    const into = new Float64Array(count);
    const out = new Float64Array(count);
    const measured = this.spec.value !== undefined;
    let loops: Map<number, number> | undefined;
    for (const link of links) {
      const [s, t] = [source[link]!, target[link]!];
      const amount = measured ? value[link]! : 1;
      degree[s]!++;
      out[s]! += amount;
      if (s === t) {
        loops ??= new Map();
        loops.set(s, link);
        if (!this.spec.directed) continue;
      } else degree[t]!++;
      into[t]! += amount;
    }
    const nodePlace = new Int32Array(count).fill(-1);
    nodes.forEach((node, i) => {
      nodePlace[node] = i;
    });

    // With a selection highlighted, what none of its rows' selection holds is dimmed.
    const litNodes = selected[0] && this.#litNodes(network, selected[0]);
    const litLinks = selected[1] && this.#litLinks(network, selected[1], look.rows);
    // A node selection leaves bright only links whose two ends it holds.
    const highlightedLinks = litNodes
      ? Uint8Array.from(source, (s, link) =>
          litNodes[s] && litNodes[target[link]!] && (!litLinks || litLinks[link]) ? 1 : 0,
        )
      : litLinks;

    // Links of about the same width, color, and highlight share a part, by
    // color, then width, dimmed ones apart.
    type Building = { width: number; color: string; dim: boolean; links: number[] };
    const byColor = [
      new Map<string, Map<number, Building>>(),
      new Map<string, Map<number, Building>>(),
    ];
    const building: Building[] = [];
    // Each drawn link's part, by its place in `links`.
    const partOf: Building[] = [];
    for (const link of links) {
      const width = Math.round(look.widthOf(link) * 4) / 4;
      const color = look.linkColor(link);
      const dim = highlightedLinks !== undefined && !highlightedLinks[link];
      const byWidth = byColor[dim ? 1 : 0]!;
      let widths = byWidth.get(color);
      if (!widths) {
        widths = new Map();
        byWidth.set(color, widths);
      }
      let part = widths.get(width);
      if (!part) {
        part = { width, color, dim, links: [] };
        widths.set(width, part);
        building.push(part);
      }
      part.links.push(link);
      partOf.push(part);
    }
    // Dimmed links below the others, muted below colored, thin below thick.
    const ordered = [...building].sort(
      (a, b) =>
        Number(b.dim) - Number(a.dim) ||
        Number(b.color === look.muted) - Number(a.color === look.muted) ||
        a.width - b.width,
    );
    const placeOf = new Map(ordered.map((part, i) => [part, i]));
    const sketch: Sketch = {
      key,
      nodes,
      links,
      degree,
      into,
      out,
      joined,
      loops,
      nodePlace,
      linkPlace: undefined,
      litNodes,
      parts: ordered.map(({ width, color, dim, links }) => ({
        width,
        color,
        dim,
        links: Int32Array.from(links),
      })),
      partOf: Int32Array.from(partOf, (part) => placeOf.get(part)!),
      ...this.#nodeRuns(nodes, look.radii, look.colorOf, litNodes),
    };
    this.#sketches.set(owner, sketch);
    return sketch;
  }

  /** Per node, whether any of its rows of the nodes table the highlighted selection (`membership`) holds. */
  #litNodes(network: Network, membership: Uint8Array): Uint8Array {
    const lit = new Uint8Array(network.names.length);
    const { codes, dictionary } = this.nodes!.categories(this.spec.node!);
    const nodeOfCode = Int32Array.from(dictionary, (name) => network.nodeOf.get(name) ?? -1);
    for (let row = 0; row < codes.length; row++)
      if (membership[row] && codes[row]! >= 0 && nodeOfCode[codes[row]!]! >= 0)
        lit[nodeOfCode[codes[row]!]!] = 1;
    return lit;
  }

  /**
   * Per link, whether any of its rows (of `rows`, in a facet panel) the
   * highlighted selection (`membership`) holds.
   */
  #litLinks(network: Network, membership: Uint8Array, rows: Uint32Array | undefined): Uint8Array {
    const lit = new Uint8Array(network.source.length);
    for (const row of rows ?? network.linkOfRow.keys()) {
      const link = network.linkOfRow[row]!;
      if (link >= 0 && membership[row]) lit[link] = 1;
    }
    return lit;
  }

  /**
   * The nodes' runs of points, stacked largest first so smaller ones on top
   * of them stay visible; with `lit`, those it leaves out dimmed below the
   * others; the width of their rings, the thinnest any node takes; and
   * the widest node's radius.
   */
  #nodeRuns(
    nodes: readonly number[],
    radii: Float64Array,
    colorOf: (node: number) => string,
    lit: Uint8Array | undefined,
  ): Pick<Sketch, "runs" | "thinnest" | "widest"> {
    const parts = lit
      ? [nodes.filter((node) => !lit[node]), nodes.filter((node) => lit[node])]
      : [nodes];
    let thinnest = RING;
    let widest = 0;
    for (const node of nodes) {
      thinnest = Math.min(thinnest, ringWidth(radii[node]!));
      widest = Math.max(widest, radii[node]!);
    }
    const runs: NodeRun[] = [];
    parts.forEach((part, i) => {
      const dim = lit !== undefined && i === 0;
      // Nodes all alike stay in order.
      const alike = part.every((node) => radii[node] === radii[part[0]!]);
      const stacked = alike ? part : [...part].sort((a, b) => radii[b]! - radii[a]! || a - b);
      // Points index at most 256 colors: more make runs of nodes, drawn in order.
      let start = 0;
      while (start < stacked.length) {
        const palette: string[] = [];
        const colorIndex = new Map<string, number>();
        const indices: number[] = [];
        let end = start;
        for (; end < stacked.length; end++) {
          const color = colorOf(stacked[end]!);
          let c = colorIndex.get(color);
          if (c === undefined) {
            if (palette.length === MAX_COLORS) break;
            c = palette.push(color) - 1;
            colorIndex.set(color, c);
          }
          indices.push(c);
        }
        const run = Int32Array.from(stacked.slice(start, end));
        const sizes = Float32Array.from(run, (node) => radii[node]!);
        let largest = 0;
        for (const node of run) largest = Math.max(largest, radii[node]!);
        runs.push({
          key: `graph-nodes${dim ? "-dimmed" : ""}${start > 0 ? `-${start}` : ""}`,
          dim,
          nodes: run,
          sizes,
          largest,
          palette,
          colors:
            palette.length > 1 ? { index: Uint8ClampedArray.from(indices), palette } : undefined,
        });
        start = end;
      }
    });
    return { runs, thinnest, widest };
  }

  /** Per node, its radius in pixels: `size` by area, or one radius for all. */
  #radii(network: Network, crowding: number): Float64Array {
    const count = network.names.length;
    const { size } = network;
    if (!size) return new Float64Array(count).fill(RADIUS * crowding);
    let largest = 0;
    // Sizes are finite or NaN, which no comparison passes.
    for (const v of size) if (v > largest) largest = v;
    const [r0, r1] = [SIZE_RANGE[0] * crowding, SIZE_RANGE[1] * crowding];
    // Areas grow linearly from the smallest radius at zero (and for missing values).
    return Float64Array.from(size, (v) => {
      const t = largest > 0 && v > 0 ? Math.min(1, v / largest) : 0;
      return Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * t);
    });
  }

  /**
   * Names beside the most connected nodes in view (the largest, with
   * `size`): right of each node, or left where that runs out of the room,
   * and left out where both would cover another node or a name already
   * placed (`covers`).
   */
  #labels(
    network: Network,
    degree: Int32Array,
    at: Float64Array,
    radii: Float64Array,
    frame: LayoutFrame,
    covers: Covering,
    leftward: (node: number) => boolean,
  ): Geometry[] {
    const { bounds, theme, measure } = frame;
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    const right = bounds.x + bounds.width;
    const { inView } = covers;
    const rank = network.size ?? degree;
    const { labels } = this.spec;
    // Where more nodes are in view, fewer are named: all of 50, 35 of 100, 11 of 1,000.
    const budget =
      (typeof labels === "object" ? labels.max : undefined) ??
      Math.round(LABELED * Math.min(1, Math.sqrt(LABELED / inView.length)));
    const candidates = top(inView, budget, (a, b) => (rank[b]! || 0) - (rank[a]! || 0) || a - b);
    const sides = { start: [] as PlainLabel[], end: [] as PlainLabel[] };
    // A label may cross links, but not other labels or other nodes, which its halo would hide.
    for (const node of candidates) {
      const x = at[node * 2]!;
      const y = at[node * 2 + 1]!;
      const top = y - lineHeight / 2;
      const bottom = y + lineHeight / 2;
      const offset = radii[node]! + RING + LABEL_GAP;
      // The wider side, at most a third of the room, bounds how long a name may be.
      const room = Math.min(bounds.width / 3, Math.max(right - x, x - bounds.x) - offset);
      const text = labelFor(network.names[node]!, room, measure, font);
      if (!text) continue;
      const width = measure(text, font);
      const after = x + offset;
      const before = x - offset;
      const fits = {
        start: after + width <= right && !covers(after, top, after + width, bottom, node),
        end: before - width >= bounds.x && !covers(before - width, top, before, bottom, node),
      };
      const [first, second] = leftward(node)
        ? (["end", "start"] as const)
        : (["start", "end"] as const);
      const anchor = fits[first] ? first : fits[second] ? second : undefined;
      if (!anchor) continue;
      const [left, end] = anchor === "start" ? [after, after + width] : [before - width, before];
      covers.placed.push(left, top, end, bottom);
      sides[anchor].push({ text, x: anchor === "start" ? after : before, y });
    }
    // Labels lie over links and other nodes; the halo keeps them readable.
    const halo = labelHalo(this.spec.halo, frame);
    return (["start", "end"] as const)
      .filter((anchor) => sides[anchor].length > 0)
      .map((anchor) =>
        plainLabels(`graph-labels-${anchor}`, sides[anchor], theme.text, anchor, halo),
      );
  }

  /**
   * Names along the heaviest links (the first, without `value`) with
   * room: at the link's middle, left out where it would cover a label
   * placed or a node (`covers`); budgeted as node labels are.
   */
  #linkLabels(
    network: Network,
    links: readonly number[],
    route: (link: number) => Route,
    frame: LayoutFrame,
    covers: Covering,
  ): Geometry[] {
    const { theme, measure, bounds } = frame;
    const label = network.label!;
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    const named = links.filter((link) => label[link]! >= 0);
    const budget = Math.round(
      LINK_LABELED * Math.min(1, Math.sqrt(LINK_LABELED / Math.max(1, named.length))),
    );
    const candidates = top(named, budget, (a, b) => network.value[b]! - network.value[a]! || a - b);
    const labels: PlainLabel[] = [];
    for (const link of candidates) {
      const r = route(link);
      let [mx, my] = r.middle();
      const loop = network.source[link] === network.target[link];
      // A link's name is at most as long as the link; a loop's stands beyond it.
      const room = Math.min(
        bounds.width / 4,
        loop ? Number.POSITIVE_INFINITY : Math.hypot(r.x1 - r.x0, r.y1 - r.y0) - 8,
      );
      const text = labelFor(network.labels[label[link]!]!, room, measure, font);
      if (!text) continue;
      const width = measure(text, font);
      if (loop) {
        const [dx, dy] = [mx - (r.x0 + r.x1) / 2, my - (r.y0 + r.y1) / 2];
        const length = Math.hypot(dx, dy);
        mx += (dx / length) * (width / 2 + LABEL_GAP);
        my += (dy / length) * (lineHeight / 2 + LABEL_GAP);
      }
      const box = [
        mx - width / 2,
        my - lineHeight / 2,
        mx + width / 2,
        my + lineHeight / 2,
      ] as const;
      if (box[0] < bounds.x || box[2] > bounds.x + bounds.width) continue;
      if (box[1] < bounds.y || box[3] > bounds.y + bounds.height || covers(...box)) continue;
      covers.placed.push(...box);
      labels.push({ text, x: mx, y: my });
    }
    if (labels.length === 0) return [];
    const halo = labelHalo(this.spec.halo, frame);
    return [plainLabels("graph-link-labels", labels, theme.text, "middle", halo)];
  }

  #summary(
    network: Network,
    nodes: readonly number[],
    links: readonly number[],
    degree: Int32Array,
    places: NodePositions,
    amount: (value: number) => string,
    valueLabel: string | undefined,
  ): string {
    const { names } = network;
    let left = "";
    if (places.reversed > 0)
      left += ` ${plural(places.reversed, "link closes a cycle and runs", "links close cycles and run")} against the layers.`;
    if (places.arranging) left += " The nodes are still being arranged.";
    const differ = network.label?.filter((code) => code === -2).length ?? 0;
    if (differ > 0)
      left += ` ${plural(differ, "link whose rows name it differently has", "links whose rows name them differently have")} no label.`;
    if (nodes.length === 0) return `Network with nothing to show.${left}`;
    const shownGroups = new Set<number>();
    for (const node of nodes) if (network.group[node]! >= 0) shownGroups.add(network.group[node]!);
    const groups = shownGroups.size > 0 ? ` in ${plural(shownGroups.size, "group", "groups")}` : "";
    const kind = this.spec.directed ? "directed links" : "links";
    let text = `Network of ${plural(nodes.length, "node", "nodes")} and ${plural(links.length, kind.slice(0, -1), kind)}${groups}`;
    const hub = largestOf(nodes, (node) => degree[node]!);
    if (!hub.tied)
      text += `; most connected: ${names[hub.item]} (${plural(degree[hub.item]!, "link", "links")})`;
    text += ".";
    if (this.spec.value !== undefined && links.length > 0) {
      const { item, tied } = largestOf(links, (link) => network.value[link]!);
      const arrow = this.spec.directed ? "→" : "—";
      const [s, t] = endsOf(network, item);
      if (!tied)
        text += ` Strongest link: ${names[s]} ${arrow} ${names[t]}, ${valueLabel} ${amount(network.value[item]!)}.`;
    }
    return text + left;
  }
}

/**
 * What the GPU painter uploads of `sketch` (see `NetworkSketch`): its
 * straight links' ends part after part, each with how far before its
 * target it stops (`tip`), and its nodes in stacking order; made once a
 * sketch, and again when routes come or go.
 */
function gpuSketch(
  sketch: Sketch,
  routed: boolean,
  straight: (link: number) => boolean,
  tip: (link: number) => number,
): GpuSketch {
  if (sketch.gpu?.routed === routed) return sketch.gpu;
  const { source, target } = sketch.key.network;
  const ends = new Int32Array(sketch.links.length * 2);
  const tips = new Float32Array(sketch.links.length);
  let k = 0;
  const traced: number[][] = [];
  const counted = sketch.parts.map(({ links }) => {
    const from = k;
    const others: number[] = [];
    for (const link of links)
      if (straight(link)) {
        ends[k * 2] = source[link]!;
        ends[k * 2 + 1] = target[link]!;
        tips[k++] = tip(link);
      } else others.push(link);
    traced.push(others);
    return k - from;
  });
  let total = 0;
  for (const run of sketch.runs) total += run.nodes.length;
  const nodes = new Int32Array(total);
  const radii = new Float32Array(total);
  const colors = new Uint8Array(total);
  let at = 0;
  const runs = sketch.runs.map((run) => {
    nodes.set(run.nodes, at);
    radii.set(run.sizes, at);
    if (run.colors) colors.set(run.colors.index, at);
    at += run.nodes.length;
    return { count: run.nodes.length, palette: run.palette, opacity: run.dim ? DIM : 1 };
  });
  sketch.gpu = {
    routed,
    straight: Int32Array.from(counted),
    traced,
    drawn: { ends: ends.subarray(0, k * 2), tips: tips.subarray(0, k), nodes, radii, colors, runs },
  };
  return sketch.gpu;
}

/** A link's ends in the order its rows name them (see `Network.turned`). */
function endsOf(network: Network, link: number): [source: number, target: number] {
  const ends: [number, number] = [network.source[link]!, network.target[link]!];
  return network.turned?.[link] ? [ends[1], ends[0]] : ends;
}

/**
 * A lookup of `count` items over `bounds` (`place` adding each to its
 * grid), then the items `reaches` says reach beyond the grid's area, by
 * `id`: a few thousand items a step.
 */
function* lookupSteps(
  bounds: Rect,
  count: number,
  place: Visit,
  reaches: (item: number) => boolean,
  id: (item: number) => number,
): Generator<void, Lookup> {
  const grid = yield* HitGrid.steps(bounds, count, place);
  const far: number[] = [];
  for (let item = 0; item < count; item++) {
    if (reaches(item)) far.push(id(item));
    if ((item + 1) % STEP === 0) yield;
  }
  return { grid, far };
}

/** Takes `steps` while `more` says there is time: what they build, once done. */
function stepped<T>(steps: Generator<void, T>, more: () => boolean): T | undefined {
  while (more()) {
    const step = steps.next();
    if (step.done) return step.value;
  }
  return undefined;
}

/** The node a node's item key names, -1 for none. */
function nodeOfKey(network: Network, id: string | number, key: string): number {
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return -1;
  }
  if (!Array.isArray(parts) || parts.length !== 2 || parts[0] !== id) return -1;
  return network.nodeOf.get(parts[1] as string) ?? -1;
}

/**
 * The way a link runs from (x0, y0) to (x1, y1): straight, bowed to its
 * right through a quadratic curve's control point (cx, cy), or along a
 * curve through bend points, flattened into `path`.
 */
interface Route {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  bow: boolean;
  cx: number;
  cy: number;
  /** For a curve through bend points: x, y of the points of its polyline, ends included. */
  path?: Float64Array | undefined;
  /**
   * For a loop, whose `path` is near it: the quadratic curves it is drawn
   * as, x0, y0, control, x1, y1 each, then its arrowhead's sides, as
   * straight ones.
   */
  loop?: number[] | undefined;
  /** The point `back` pixels before the end, along the way. */
  pointBack(back: number): [number, number];
  /** The way's direction at its end, a unit vector. */
  direction(): [number, number];
  /** Its middle. */
  middle(): [number, number];
  /** Pixels from a point to the way. */
  distance(px: number, py: number): number;
}

/**
 * The extent of what a link's `trace` pushed: its segments' ends (x0, y0,
 * x1, y1 each), and its bows' (x0, y0, control, x1, y1 each), each
 * quadratic's turn included.
 */
function extentOf(
  segments: readonly number[],
  curves: readonly number[],
): [number, number, number, number] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const take = (x: number, y: number) => {
    [left, right] = [Math.min(left, x), Math.max(right, x)];
    [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
  };
  for (let k = 0; k < segments.length; k += 2) take(segments[k]!, segments[k + 1]!);
  // A quadratic's turn along an axis, where its derivative is 0 within the curve.
  const turn = (a: number, c: number, b: number) => {
    const t = (a - c) / (a - 2 * c + b);
    return t > 0 && t < 1 ? (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b : a;
  };
  for (let k = 0; k < curves.length; k += 6) {
    const [ax, ay, cx, cy, bx, by] = curves.slice(k, k + 6) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    take(ax, ay);
    take(bx, by);
    take(turn(ax, cx, bx), turn(ay, cy, by));
  }
  return [left, top, right, bottom];
}

/** The part of the box from (x0, y0) to (x1, y1) inside `room`; undefined where none is. */
function cutTo(
  room: { x: number; y: number; width: number; height: number },
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { x: number; y: number; width: number; height: number } | undefined {
  const [left, top] = [Math.max(x0, room.x), Math.max(y0, room.y)];
  const [right, bottom] = [Math.min(x1, room.x + room.width), Math.min(y1, room.y + room.height)];
  return left < right && top < bottom
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : undefined;
}

/** The way of a link: bowed when its pair has a link the other way too. */
function routeOf(x0: number, y0: number, x1: number, y1: number, bow: boolean): Route {
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const offset = bow ? Math.min(MAX_BOW, BOW * length) : 0;
  // The right of the way, as screens turn: links each way bow apart.
  const cx = (x0 + x1) / 2 - ((y1 - y0) / length) * offset;
  const cy = (y0 + y1) / 2 + ((x1 - x0) / length) * offset;
  const at = (t: number): [number, number] => {
    const u = 1 - t;
    return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
  };
  const direction = (): [number, number] => {
    const [dx, dy] = bow ? [x1 - cx, y1 - cy] : [x1 - x0, y1 - y0];
    const d = Math.hypot(dx, dy) || 1;
    return [dx / d, dy / d];
  };
  return {
    x0,
    y0,
    x1,
    y1,
    bow,
    cx,
    cy,
    pointBack(back) {
      if (back <= 0) return [x1, y1];
      const [ux, uy] = direction();
      return [x1 - ux * back, y1 - uy * back];
    },
    direction,
    middle: () => (bow ? at(0.5) : [(x0 + x1) / 2, (y0 + y1) / 2]),
    distance(px, py) {
      if (!bow) return distanceToSegment(px, py, x0, y0, x1, y1);
      // A curve's distance, from eight chords along it.
      let best = Number.POSITIVE_INFINITY;
      let [ax, ay] = [x0, y0];
      for (let k = 1; k <= 8; k++) {
        const [bx, by] = at(k / 8);
        best = Math.min(best, distanceToSegment(px, py, ax, ay, bx, by));
        [ax, ay] = [bx, by];
      }
      return best;
    },
  };
}

/**
 * The way of a link of a layered layout through its points (ends and bend
 * points, x, y each): a curve leaving and reaching each point along the
 * layers' direction (`vertical`, or across), as tidy trees draw links,
 * flattened into a polyline of a few chords per span, more for longer ones;
 * with `curved` false, one straight chord per span.
 */
function pathRoute(points: readonly number[], vertical: boolean, curved: boolean): Route {
  const path: number[] = [points[0]!, points[1]!];
  for (let i = 2; i < points.length; i += 2) {
    const [ax, ay, bx, by] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const pieces = curved
      ? Math.min(8, Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 10)))
      : 1;
    for (let k = 1; k <= pieces; k++) {
      const t = k / pieces;
      // Across the layers, the curve eases out of one point and into the next.
      const b = 3 * t * t - 2 * t * t * t;
      path.push(
        vertical ? ax + (bx - ax) * b : ax + (bx - ax) * t,
        vertical ? ay + (by - ay) * t : ay + (by - ay) * b,
      );
    }
  }
  return polyline(Float64Array.from(path));
}

/**
 * The circle a loop of a node at (x, y) runs around, of `width` pixels'
 * stroke, pointing `turn` radians from it. It crosses the node's rim
 * square, so the loop leaves from and returns to the node's middle.
 */
function loopCircle(
  x: number,
  y: number,
  rim: number,
  width: number,
  turn: number,
): { cx: number; cy: number; radius: number } {
  const radius = Math.max(LOOP / 2, rim * 0.7, width * 2.5);
  const far = Math.hypot(rim, radius);
  return { cx: x + far * Math.cos(turn), cy: y + far * Math.sin(turn), radius };
}

/** How far from its node's middle a loop reaches, its stroke included. */
function loopReach(rim: number, width: number): number {
  const { cx, radius } = loopCircle(0, 0, rim, width, 0);
  return cx + radius + width / 2;
}

/**
 * The way of a loop (see `loopCircle`) from its node's rim around and back
 * to it, with an arrowhead of sides `side` long, unless 0. It turns under
 * its arrowhead: the two are one stroke, or the head would darken where they
 * overlap, and are picked as one.
 */
function loopRoute(
  x: number,
  y: number,
  rim: number,
  width: number,
  turn: number,
  side: number,
): Route {
  const { cx, cy, radius } = loopCircle(x, y, rim, width, turn);
  // Between the way back to the node and where the circle crosses its rim.
  const inside = Math.atan2(rim, radius);
  const step = (2 * (Math.PI - inside)) / LOOP_CHORDS;
  const path = new Float64Array((LOOP_CHORDS + 1) * 2);
  for (let k = 0; k <= LOOP_CHORDS; k++) {
    const angle = turn + Math.PI + inside + step * k;
    path[k * 2] = cx + radius * Math.cos(angle);
    path[k * 2 + 1] = cy + radius * Math.sin(angle);
  }
  // Curves of two chords each, their control where the circle's tangents at
  // their ends meet: farther out than the point between them.
  const loop: number[] = [];
  const out = 1 / Math.cos(step);
  for (let i = 0; i < LOOP_CHORDS * 2; i += 4) {
    const [x0, y0, mx, my, x1, y1] = path.subarray(i, i + 6) as unknown as number[];
    loop.push(x0!, y0!, cx + (mx! - cx) * out, cy + (my! - cy) * out, x1!, y1!);
  }
  // Its arrowhead lies along the last of its turn, not along its very end.
  const way = polyline(path, 3);
  const { x1, y1 } = way;
  const wings = side
    ? [ARROW_ANGLE, -ARROW_ANGLE].map((angle) => wing(x1, y1, way.direction(), side, angle))
    : [];
  for (const [wx, wy] of wings) loop.push(x1, y1, (x1 + wx) / 2, (y1 + wy) / 2, wx, wy);
  return {
    ...way,
    loop,
    distance: (px, py) =>
      Math.min(
        way.distance(px, py),
        ...wings.map(([wx, wy]) => distanceToSegment(px, py, x1, y1, wx, wy)),
      ),
  };
}

/** Where a side of an arrowhead ends, `side` long, `turn` radians off the way (`ux`, `uy`) to its tip at (x, y). */
function wing(
  x: number,
  y: number,
  [ux, uy]: readonly [number, number],
  side: number,
  turn: number,
): [number, number] {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return [x - side * (ux * cos - uy * sin), y - side * (ux * sin + uy * cos)];
}

/** The middle of the widest gap between `angles` (radians), the nearest to upward of those as wide. */
function widestGap(angles: number[]): number {
  if (angles.length === 0) return UP;
  angles.sort((a, b) => a - b);
  let [best, turn, off] = [0, UP, 0];
  angles.forEach((angle, i) => {
    const gap = (angles[i + 1] ?? angles[0]! + 2 * Math.PI) - angle;
    const middle = angle + gap / 2;
    // How far it is from upward: 0 there, 2 downward.
    const from = 1 + Math.sin(middle);
    if (gap > best + 1e-6 || (gap > best - 1e-6 && from < off))
      [best, turn, off] = [gap, middle, from];
  });
  return turn;
}

/** The way along the points of `line`, x, y each; its direction at the end is that of its last `ending` chords. */
function polyline(line: Float64Array, ending = 1): Route {
  const n = line.length / 2;
  const [x0, y0, x1, y1] = [line[0]!, line[1]!, line[n * 2 - 2]!, line[n * 2 - 1]!];
  const direction = (): [number, number] => {
    // The last chord with any length, or more of them.
    for (let i = n - 1 - ending; i >= 0; i--) {
      const dx = x1 - line[i * 2]!;
      const dy = y1 - line[i * 2 + 1]!;
      const d = Math.hypot(dx, dy);
      if (d > 0) return [dx / d, dy / d];
    }
    return [1, 0];
  };
  return {
    x0,
    y0,
    x1,
    y1,
    bow: false,
    cx: (x0 + x1) / 2,
    cy: (y0 + y1) / 2,
    path: line,
    pointBack(back) {
      if (back <= 0) return [x1, y1];
      const [ux, uy] = direction();
      return [x1 - ux * back, y1 - uy * back];
    },
    direction,
    middle() {
      // Halfway along the polyline.
      let total = 0;
      for (let i = 1; i < n; i++)
        total += Math.hypot(line[i * 2]! - line[i * 2 - 2]!, line[i * 2 + 1]! - line[i * 2 - 1]!);
      let left = total / 2;
      for (let i = 1; i < n; i++) {
        const [ax, ay, bx, by] = [
          line[i * 2 - 2]!,
          line[i * 2 - 1]!,
          line[i * 2]!,
          line[i * 2 + 1]!,
        ];
        const d = Math.hypot(bx - ax, by - ay);
        if (d >= left && d > 0) return [ax + ((bx - ax) * left) / d, ay + ((by - ay) * left) / d];
        left -= d;
      }
      return [x1, y1];
    },
    distance(px, py) {
      let best = Number.POSITIVE_INFINITY;
      for (let i = 1; i < n; i++)
        best = Math.min(
          best,
          distanceToSegment(
            px,
            py,
            line[i * 2 - 2]!,
            line[i * 2 - 1]!,
            line[i * 2]!,
            line[i * 2 + 1]!,
          ),
        );
      return best;
    },
  };
}

/** SVG path data along a route, to outline a link. */
function routePath(r: Route, half: number): string {
  if (r.bow) return `M${n(r.x0)} ${n(r.y0)}Q${n(r.cx)} ${n(r.cy)} ${n(r.x1)} ${n(r.y1)}`;
  if (!r.path) return band(r.x0, r.y0, r.x1, r.y1, half);
  let d = "";
  for (let i = 0; i < r.path.length; i += 2)
    d += `${i ? "L" : "M"}${n(r.path[i]!)} ${n(r.path[i + 1]!)}`;
  return d;
}

/**
 * Per node of `count`, 1 where `lacking` says its last row misses the color
 * field's value; undefined where none does.
 */
function colorlessOf(lacking: readonly number[], count: number): Uint8Array | undefined {
  if (!lacking.includes(1)) return undefined;
  return Uint8Array.from({ length: count }, (_, node) => lacking[node] ?? 0);
}

/**
 * The legend key and color key of a group (null: the group of nodes missing
 * the color field's value); `undefined` for nodes of a network without groups.
 */
function groupKey(id: string | number, group: string | null | undefined): string {
  // An object, so no node's or link's key (arrays) can be the same.
  return JSON.stringify({ mark: id, group });
}

/** "network of 3 nodes and 2 links", "network of 50,001 nodes and 1 link". */
function describeNetwork({ names, source }: Network): string {
  const count = (n: number, one: string, many: string) =>
    `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
  return `network of ${count(names.length, "node", "nodes")} and ${count(source.length, "link", "links")}`;
}

/** Why a network is too large to lay out, without a final period; undefined when it is not. */
function overLimit(network: Network): string | undefined {
  if (network.names.length <= MAX_NODES && network.source.length <= MAX_LINKS) return undefined;
  const most = `${MAX_NODES.toLocaleString("en-US")} nodes and ${MAX_LINKS.toLocaleString("en-US")} links`;
  return `N${describeNetwork(network).slice(1)}: too many to lay out (a network draws at most ${most})`;
}

/** The options of each layout, and what each option says when given to another. */
const LAYOUT_OPTIONS = {
  settle: { type: "force", does: "settles" },
  sort: { type: "circular", does: "sorts" },
  direction: { type: "layered", does: "has a direction" },
} as const;

/** A network's layout with its options filled in; throws for a layout or option it does not have. */
function layoutOf(layout: GraphLayout | undefined): NetworkLayout {
  const given: Record<string, unknown> =
    typeof layout === "string" ? { type: layout } : { type: "force", ...layout };
  const { type } = given;
  if (type !== "force" && type !== "circular" && type !== "layered")
    throw new Error(
      `graph layout: expected "force", "circular", or "layered"; received ${JSON.stringify(type)}`,
    );
  for (const key of Object.keys(given)) {
    if (key === "type" || given[key] === undefined) continue;
    const option = LAYOUT_OPTIONS[key as keyof typeof LAYOUT_OPTIONS];
    if (!option)
      throw new Error(`graph layout.${key}: not an option of a ${type} layout; drop ${key}`);
    if (option.type !== type)
      throw new Error(
        `graph layout.${key}: only a ${option.type} layout ${option.does}; drop ${key}, or use type "${option.type}"`,
      );
  }
  const choice = <T extends string>(key: string, values: readonly T[], fallback: T): T => {
    const value = given[key] ?? fallback;
    if (!values.includes(value as T))
      throw new Error(
        `graph layout.${key}: expected ${values
          .map((v) => JSON.stringify(v))
          .join(", ")
          .replace(/, ([^,]*)$/, ", or $1")}; received ${JSON.stringify(value)}`,
      );
    return value as T;
  };
  if (type === "circular")
    return { type, sort: choice("sort", ["degree", "input", "name"] as const, "degree") };
  if (type === "layered")
    return {
      type,
      direction: choice("direction", ["down", "right", "up", "left"] as const, "down"),
    };
  if (given.settle !== undefined && typeof given.settle !== "boolean")
    throw new Error(
      `graph layout.settle: expected true or false; received ${JSON.stringify(given.settle)}`,
    );
  return { type, settle: given.settle !== false };
}

/** How far from the middle of a node of `radius` links' arrowheads end, and loops start: just outside its ring. */
function rimOf(radius: number): number {
  return radius + ringWidth(radius) + 0.5;
}

function ringWidth(radius: number): number {
  return Math.min(RING, radius * 0.35);
}

/**
 * SVG path data of a circle, as two half circles. The diameter is twice the
 * rounded radius: rounded separately, it could exceed the radius' reach and
 * bend the halves out of shape.
 */
function circle(x: number, y: number, radius: number): string {
  const r = n(radius);
  const d = n(Number(r) * 2);
  return `M${n(x - Number(r))} ${n(y)}a${r} ${r} 0 1 0 ${d} 0a${r} ${r} 0 1 0 -${d} 0Z`;
}

/** SVG path data of the rectangle `half` pixels either side of a segment, to outline a link. */
function band(x0: number, y0: number, x1: number, y1: number, half: number): string {
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = (-(y1 - y0) / length) * half;
  const ny = ((x1 - x0) / length) * half;
  return `M${n(x0 + nx)} ${n(y0 + ny)}L${n(x1 + nx)} ${n(y1 + ny)}L${n(x1 - nx)} ${n(y1 - ny)}L${n(x0 - nx)} ${n(y0 - ny)}Z`;
}

/**
 * Whether a name in the box given would cover a node other than `except`,
 * or a name whose box (x0, y0, x1, y1) is in `placed`.
 */
interface Covering {
  (left: number, top: number, right: number, bottom: number, except?: number): boolean;
  placed: number[];
  /** The nodes in view, with a line of text beside them. */
  inView: Int32Array;
}

/** Side of the cells nodes are looked up in by their middles, in pixels. */
const COVER_CELL = 32;

/**
 * What names drawn over `nodes` inside `bounds` keep clear of; no node, nor
 * its loop, reaches farther from its middle than `widest`, and a line of
 * text `half` its height. A name beside a node (`except`) keeps clear of
 * loops (`loopOf`) too, and of its own where that points at the name; a
 * link's may cross them, as it does links.
 */
function covering(
  bounds: Rect,
  nodes: readonly number[],
  at: Float64Array,
  radii: Float64Array,
  widest: number,
  half: number,
  loopOf: (node: number) => { cx: number; cy: number; radius: number } | undefined,
): Covering {
  // Cells over the room and the nodes reaching into it, each a list of its nodes: the first, then the next of each.
  const [x0, y0] = [bounds.x - widest, bounds.y - widest];
  const columns = Math.floor((bounds.width + 2 * widest) / COVER_CELL) + 1;
  const rows = Math.floor((bounds.height + 2 * widest) / COVER_CELL) + 1;
  const first = new Int32Array(columns * rows).fill(-1);
  const next = new Int32Array(radii.length);
  const [right, bottom] = [columns * COVER_CELL, rows * COVER_CELL];
  // Plain loops over typed arrays: each frame reads every node.
  const inView = new Int32Array(nodes.length);
  let shown = 0;
  const [top, high] = [widest + half, widest + bounds.height - half];
  for (const node of nodes) {
    const x = at[node * 2]! - x0;
    const y = at[node * 2 + 1]! - y0;
    if (x >= widest && x <= widest + bounds.width && y >= top && y <= high) inView[shown++] = node;
    if (!(x >= 0 && x < right && y >= 0 && y < bottom)) continue;
    const cell = ((y / COVER_CELL) | 0) * columns + ((x / COVER_CELL) | 0);
    next[node] = first[cell]!;
    first[cell] = node;
  }
  const placed: number[] = [];
  const covers = (left: number, top: number, right: number, bottom: number, except = -1) => {
    for (let i = 0; i < placed.length; i += 4)
      if (
        left < placed[i + 2]! &&
        right > placed[i]! &&
        top < placed[i + 3]! &&
        bottom > placed[i + 1]!
      )
        return true;
    const cell = (v: number, from: number, count: number) =>
      Math.max(0, Math.min(count - 1, Math.floor((v - from) / COVER_CELL)));
    const [c0, c1] = [cell(left - widest, x0, columns), cell(right + widest, x0, columns)];
    const [r0, r1] = [cell(top - widest, y0, rows), cell(bottom + widest, y0, rows)];
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++)
        for (let node = first[r * columns + c]!; node >= 0; node = next[node]!) {
          const meets = (x: number, y: number, reach: number) =>
            left < x + reach && right > x - reach && top < y + reach && bottom > y - reach;
          if (node !== except && meets(at[node * 2]!, at[node * 2 + 1]!, radii[node]!)) return true;
          const loop = except < 0 ? undefined : loopOf(node);
          if (!loop) continue;
          // From the loop's middle to the box's nearest point.
          const dx = Math.max(left - loop.cx, loop.cx - right, 0);
          const dy = Math.max(top - loop.cy, loop.cy - bottom, 0);
          if (Math.hypot(dx, dy) < loop.radius && (node !== except || dy === 0)) return true;
        }
    return false;
  };
  return Object.assign(covers, { placed, inView: inView.subarray(0, shown) });
}

/** The first `count` of `items` in the order `compare` gives, without sorting them all. */
function top(
  items: ArrayLike<number> & Iterable<number>,
  count: number,
  compare: (a: number, b: number) => number,
): number[] {
  if (items.length <= count * 4) return [...items].sort(compare).slice(0, count);
  const kept: number[] = [];
  for (const item of items) {
    if (kept.length === count && compare(item, kept[count - 1]!) >= 0) continue;
    // Its place among those kept so far.
    let [low, high] = [0, kept.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (compare(item, kept[middle]!) < 0) high = middle;
      else low = middle + 1;
    }
    kept.splice(low, 0, item);
    if (kept.length > count) kept.pop();
  }
  return kept;
}

/** "1 link", "2 links". */
function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * A network of nodes joined by links, placed by a force simulation: a row
 * per link between the nodes named in `source` and `target`, and, with
 * `nodes`, a table naming each node in `node`, with its `color` and `size`.
 *
 * ```ts
 * graph(friendships, { source: "a", target: "b", nodes: people, node: "name", color: "team" })
 * ```
 */
export function graph<D extends TableData, N extends TableData = Table>(
  data: D,
  options: GraphOptions<SchemaIn<D>, SchemaIn<N>, N>,
): TableMark<Frozen<GraphSpec>, SchemaIn<D>> & {
  readonly nodes: ReadonlyTableOf<SchemaIn<N>> | undefined;
} {
  const links = tableOf(data, "graph data");
  const nodes = options.nodes && tableOf(options.nodes, "graph nodes");
  // Specs name the nodes' table.
  const spec = specOf<GraphSpec>("graph", GRAPH_NAMES, options, links, ["nodes"]);
  if (nodes?.name !== undefined) spec.nodes = nodes.name;
  // Field names were checked against the tables' above; marks work on the erased schemas.
  const mark = new GraphMark(spec, links, nodes);
  // Too large a network is a mistake when written. Marks loaded from specs
  // (a live chart's snapshot after rows streamed in, say) draw nothing and
  // say why instead, as growth while drawn does, so later changes can bring
  // the picture back.
  const refused = mark.overLimit();
  if (refused) throw new Error(`graph: ${refused}; filter or aggregate the links first`);
  return made(
    mark as unknown as TableMark<Frozen<GraphSpec>, SchemaIn<D>> & {
      readonly nodes: ReadonlyTableOf<SchemaIn<N>> | undefined;
    },
    "graph",
    options,
  );
}
