import type { Expression } from "../data/expression.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { type PlainLabel, plainLabels } from "../draw/labels.ts";
import { SvgPath } from "../draw/markup.ts";
import { rectDrawing } from "../draw/rect.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import { formatNumber } from "../format/format.ts";
import {
  CYCLE,
  DRAWN,
  layoutSankey,
  type SankeyGraph,
  type SankeyLayout,
} from "../layout/sankey.ts";
import { labelFor, oneLineText } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { RowsCoverage } from "../model/lineage-kit.ts";
import type { Membership } from "../model/memberships.ts";
import type { Omission } from "../model/omissions.ts";
import { SANKEY_NAMES } from "../options/names.ts";
import { isLightColor } from "../scale/color.ts";
import type { Geometry, PathShape, Rect, RectGeometry, ShapesGeometry } from "../scene/scene.ts";
import type { Frozen, SankeyMeasure, SankeySpec } from "../spec/spec.ts";
import type { MissingCategory } from "../spec/state.ts";
import type { Halo } from "../spec/style.ts";
import { surface } from "../theme.ts";
import { tableMark } from "./build.ts";
import { refuseColor } from "./colored.ts";
import { dataOptions } from "./data-options.ts";
import { largestOf } from "./largest.ts";
import {
  type HeldItems,
  heldCoverage,
  heldItems,
  heldText,
  holdRow,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  positive,
  RowsCache,
  SelectionCache,
  SoleRows,
} from "./layout-mark.ts";
import {
  linkOmissions,
  linkReader,
  type NodeTooltip,
  nodeReader,
  nodeWriter,
  SANKEY_NODES,
  sumText,
} from "./links.ts";
import {
  CATEGORY,
  DIM,
  keepsMissing,
  MISSING_TEXT,
  missingField,
  requireField,
  type TableMark,
} from "./mark.ts";
import type { CountedRows } from "./selected-counts.ts";
import { refuseValues } from "./still.ts";
import { countedBytes, SUMMARY_BUDGET } from "./summary-budget.ts";
import { type Followers, Following } from "./summary-following.ts";
import { TableLayoutMark } from "./table-layout.ts";
import type { MarkTooltip, WrittenMark } from "./tooltip-fields.ts";

export interface SankeyOptions<S extends Schema> {
  /** The outline that keeps text readable: "auto" (the default), false for none, or a color of its own. */
  halo?: Halo;
  /** Category field naming where each row's flow comes from. */
  source: CategoryField<S>;
  /** Category field naming where it goes; a name in both fields is one node. */
  target: CategoryField<S>;
  /** Number field summed per source and target; without it, links count rows. */
  value?: NumberField<S>;
  /** Names and values beside the nodes that have room for them; true by default. */
  labels?: boolean;
  /** Width of the node bars in pixels; 12 by default. */
  nodeWidth?: number;
  /**
   * Order of the nodes in each column: by default, the order that keeps
   * links short and crossings few; "input" keeps the order in which nodes
   * first appear in the table, "value" puts the largest first.
   */
  sort?: "input" | "value";
  /**
   * What the tooltips of its flows show: fields of the row a flow is, where
   * it is one row, and parts; the source and target fields write its ends,
   * however many rows it sums.
   */
  tooltip?: MarkTooltip<S>;
  /** What the tooltips of its nodes write: parts, `{ measure: "in" }` and `"out"` among them. */
  nodeTooltip?: NodeTooltip<Record<never, never>, SankeyMeasure>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
  /** With the chart's `panels`, the id of the panel the Sankey diagram has to itself. */
  panel?: string;
}

const NODE_WIDTH = 12;
/** Space between nodes in a column, in pixels, unless a column has too many nodes for it. */
const NODE_PADDING = 10;
/**
 * Links are translucent, in their source's color, so crossings show. Tints
 * over dark surfaces lose contrast, so links there are more opaque.
 */
const LINK_OPACITY = { light: 0.35, dark: 0.5 };
/** Space between a node and its label, in pixels. */
const LABEL_GAP = 6;
/** Links thinner than twice this are found this many pixels either side of their middle. */
const REACH = 2;

/**
 * What a selection holds of each node, by node, over the links drawn into
 * and out of it: their rows, how many of them it holds, and what those
 * bring in and take out.
 */
interface HeldNodes {
  rows: Float64Array;
  of: Float64Array;
  into: Float64Array;
  out: Float64Array;
}

/**
 * What a Sankey diagram keeps of rows missing a source or a target: a node
 * of the field's own (`{ missing: field }`) where its displays include the
 * missing category, else nothing.
 */
interface Keep {
  readonly source: boolean;
  readonly target: boolean;
}

/** Every policy, as one object each, which caches key flows by. */
const KEEPS: readonly Keep[] = [
  { source: false, target: false },
  { source: false, target: true },
  { source: true, target: false },
  { source: true, target: true },
];

/**
 * A node's part of its item keys: a name, which is one node in either
 * field, or a field's missing category.
 */
type NodeName = string | MissingCategory;

/** The flows of a table's rows, rebuilt when it changes. */
interface Flows {
  /**
   * Node names, in the order they first appear; where kept, the source
   * field's missing category names the node of rows missing a source, and
   * the target field's that of rows missing a target (one node where the
   * two are one field).
   */
  names: NodeName[];
  /** The node of each name. */
  nodeOf: Map<string, number>;
  /** The nodes of rows missing a source and of rows missing a target; -1 for none. */
  missing: { source: number; target: number };
  /** What the flows keep of rows missing a source or a target. */
  keep: Keep;
  /** The link from one node to another: `linkOf.get(source * stride + target)`. */
  linkOf: Map<number, number>;
  stride: number;
  graph: SankeyGraph;
}

export class SankeyMark extends TableLayoutMark<SankeySpec> implements LayoutMark {
  readonly measure: string;
  readonly measureField: string | undefined;
  /**
   * Clicks select a link's rows or a node's (its links'), and a selection
   * of them is drawn as a share of each link.
   */
  readonly selects = true;
  /** Nodes are named in both fields: a declared color scale reads the sources', then the targets'. */
  readonly colorFields: readonly string[];
  /** What writes its nodes in tooltips. */
  readonly #nodes: WrittenMark;
  /** The flows of all rows and of each facet panel's, by what is kept of rows missing a name. */
  #flows = new Map<Keep, RowsCache<Flows>>();
  /** What the last chart drawing the diagram kept, which its selection's budget counts the links of. */
  #kept: Keep = KEEPS[0]!;
  /** What highlighted selections hold of each flows' links and nodes. */
  #held = new SelectionCache<HeldItems>();
  /** What each flows' nodes and links stand for (see `SoleRows`). */
  #soles = new WeakMap<Flows, SoleRows>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();

  readonly summaryBudget = SUMMARY_BUDGET;
  /** Each row's link and each link's counts, kept once a store selection changes (see `countedBytes`). */
  selectionIndexes(): number {
    return countedBytes(this.table.length, this.#graph(undefined, this.#kept).graph.value.length);
  }
  /** Each flows' last layout, and the bounds it is for. */
  #placed = new WeakMap<Flows, { key: string; layout: SankeyLayout }>();

  constructor(input: SankeySpec, table: Table) {
    super(input, table);
    const { spec } = this;
    requireField(table, spec.source, CATEGORY, "sankey source");
    requireField(table, spec.target, CATEGORY, "sankey target");
    this.colorFields = [spec.source, spec.target];
    if (spec.value !== undefined) requireField(table, spec.value, ["number"], "sankey value");
    const width = spec.nodeWidth ?? NODE_WIDTH;
    if (!(width > 0 && width < Number.POSITIVE_INFINITY)) {
      throw new RangeError(
        `sankey nodeWidth: expected a positive number of pixels; received ${width}`,
      );
    }
    this.#nodes = nodeWriter(spec, undefined, SANKEY_NODES, ["in", "out"]);
    this.measure = spec.value ?? "Count";
    this.measureField = spec.value;
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.#flows = last.#flows;
    this.#held = last.#held;
    this.#soles = last.#soles;
    this.#placed = last.#placed;
  }

  /**
   * What the chart of `features` keeps of rows missing a source or a
   * target (see `keepsMissing`).
   */
  #keeps(features: Pick<CompiledFeatures, "fields"> | undefined): Keep {
    const { table, spec } = this;
    const source = keepsMissing(features, table, spec.source);
    const target = keepsMissing(features, table, spec.target);
    return KEEPS[+source * 2 + +target]!;
  }

  /**
   * One link per source and target that has rows (among `rows`, all rows by
   * default) with a positive, finite value, summing them (or counting
   * them); a total beyond the largest double is Infinity, which the layout
   * leaves out. Rows with a missing name or any other value are left out,
   * and so are names only they mention; with `keep`, rows missing a name
   * flow from or to the node of their field's missing category.
   */
  #graph(rows: Uint32Array | undefined, keep: Keep): Flows {
    let flows = this.#flows.get(keep);
    if (!flows) {
      flows = new RowsCache<Flows>();
      this.#flows.set(keep, flows);
    }
    return flows.get(this.table, rows, () => this.#gather(rows, keep));
  }

  /** The flows of `rows` (all rows without them); see `#graph`. */
  #gather(rows: Uint32Array | undefined, keep: Keep): Flows {
    const table = this.table;
    const from = table.categories(this.spec.source);
    const to = table.categories(this.spec.target);
    const values = this.spec.value === undefined ? undefined : table.numbers(this.spec.value);
    const names: NodeName[] = [];
    const nodeOf = new Map<string, number>();
    const missing = { source: -1, target: -1 };
    const nodeNamed = (name: string) => {
      let node = nodeOf.get(name);
      if (node === undefined) {
        node = names.push(name) - 1;
        nodeOf.set(name, node);
      }
      return node;
    };
    // A field's missing category is its own: missing a source is not
    // missing a target, unless both are one field.
    const same = this.spec.source === this.spec.target;
    const missingNode = (end: "source" | "target") => {
      if (missing[end] < 0) {
        missing[end] = names.push({ missing: this.spec[end] }) - 1;
        if (same) missing.source = missing.target = missing[end];
      }
      return missing[end];
    };
    // Each field's codes are looked up by name once, in `nodes`; a name in
    // both fields is one node.
    const nodeOfCode = (
      nodes: Int32Array,
      dictionary: readonly string[],
      code: number,
      end: "source" | "target",
    ) => {
      if (code < 0) return keep[end] ? missingNode(end) : -1;
      if (nodes[code]! < 0) nodes[code] = nodeNamed(dictionary[code]!);
      return nodes[code]!;
    };
    const fromNodes = new Int32Array(from.dictionary.length).fill(-1);
    const toNodes = new Int32Array(to.dictionary.length).fill(-1);
    // Room for every name of either field and each field's missing category.
    const stride = from.dictionary.length + to.dictionary.length + 2;
    const linkOf = new Map<number, number>();
    const source: number[] = [];
    const target: number[] = [];
    const sums: number[] = [];
    const count = rows ? rows.length : table.length;
    for (let k = 0; k < count; k++) {
      const row = rows ? rows[k]! : k;
      const a = from.codes[row]!;
      const b = to.codes[row]!;
      if ((a < 0 && !keep.source) || (b < 0 && !keep.target)) continue;
      const value = values ? values[row]! : 1;
      if (!(value > 0 && value < Number.POSITIVE_INFINITY)) continue;
      const s = nodeOfCode(fromNodes, from.dictionary, a, "source");
      const t = nodeOfCode(toNodes, to.dictionary, b, "target");
      let link = linkOf.get(s * stride + t);
      if (link === undefined) {
        link = sums.length;
        linkOf.set(s * stride + t, link);
        source.push(s);
        target.push(t);
        sums.push(0);
      }
      sums[link]! += value;
    }
    return {
      names,
      nodeOf,
      missing,
      keep,
      linkOf,
      stride,
      graph: {
        nodes: names.length,
        source: Int32Array.from(source),
        target: Int32Array.from(target),
        value: Float64Array.from(sums),
      },
    };
  }

  /**
   * Calls `each` with every row among `rows` (all rows by default) that is
   * a flow of `flows`: its link, the link's source and target, and its value.
   */
  #eachFlow(
    flows: Flows,
    rows: Uint32Array | undefined,
    each: (row: number, link: number, value: number) => void,
  ): void {
    const table = this.table;
    const from = table.categories(this.spec.source);
    const to = table.categories(this.spec.target);
    const values = this.spec.value === undefined ? undefined : table.numbers(this.spec.value);
    // Each field's codes as nodes, -1 for names no flow has; past them, the
    // node of the field's missing category, where the flows keep it.
    const nodes = (field: { dictionary: readonly string[] }, missing: number) => {
      const out = new Int32Array(field.dictionary.length + 1);
      field.dictionary.forEach((name, code) => {
        out[code] = flows.nodeOf.get(name) ?? -1;
      });
      out[field.dictionary.length] = missing;
      return out;
    };
    const [sources, targets] = [nodes(from, flows.missing.source), nodes(to, flows.missing.target)];
    const [noSource, noTarget] = [from.dictionary.length, to.dictionary.length];
    const count = rows ? rows.length : table.length;
    for (let k = 0; k < count; k++) {
      const row = rows ? rows[k]! : k;
      const s = sources[from.codes[row]! < 0 ? noSource : from.codes[row]!]!;
      const t = targets[to.codes[row]! < 0 ? noTarget : to.codes[row]!]!;
      if (s < 0 || t < 0) continue;
      const value = values ? values[row]! : 1;
      if (!(value > 0 && value < Number.POSITIVE_INFINITY)) continue;
      const link = flows.linkOf.get(s * flows.stride + t);
      if (link !== undefined) each(row, link, value);
    }
  }

  /**
   * What each node of `flows`, then each link, stands for, of the links
   * drawn (by `status`, the same in every layout of them): see `SoleRows`.
   */
  #solesOf(flows: Flows, rows: Uint32Array | undefined, status: ArrayLike<number>): SoleRows {
    let soles = this.#soles.get(flows);
    if (soles) return soles;
    const { source, target, nodes } = flows.graph;
    soles = new SoleRows(nodes + status.length, this.table, (add) =>
      this.#eachFlow(flows, rows, (row, link) => {
        if (status[link] !== DRAWN) return;
        add(nodes + link, row);
        add(source[link]!, row);
        add(target[link]!, row);
      }),
    );
    this.#soles.set(flows, soles);
    return soles;
  }

  /**
   * The links of `flows`, made of every row, as counted items. Made apart
   * from what holds a selection: the visitor is kept with the flows, and
   * keeps what its scope holds.
   */
  #counted(flows: Flows, followers: Followers): CountedRows {
    const table = this.table;
    const values = this.spec.value === undefined ? undefined : table.numbers(this.spec.value);
    return followers.countedRows(
      flows,
      table.version,
      flows.graph.value.length,
      (visit) => this.#eachFlow(flows, undefined, (row, link) => visit(link, row)),
      values && ((position) => values[position]!),
    );
  }

  /** What `selected` holds of the links of `flows`, made of `rows` (all rows by default). */
  #heldOf(
    selected: Uint8Array,
    rows: Uint32Array | undefined,
    flows: Flows,
    covered: RowsCoverage | undefined,
    membership: Membership | undefined,
    owner: object | undefined,
  ): HeldItems {
    // Of the whole table's links; facet panels' are counted by a pass (selected-counts.ts).
    const followed = covered || rows ? undefined : this.#following.of(owner, selected, membership);
    if (followed) {
      const table = this.table;
      const items = this.#counted(flows, followed.followers);
      const counts = followed.followers.selectedCounts(items, followed.membership, selected);
      return {
        rows: counts.rows,
        sums: counts.weights,
        of: followed.followers.wholeOf(items, table.length).rows,
        measured: true,
        channel: followed.membership.channel,
      };
    }
    // By the flows, which differ by rows and by what charts keep of rows missing a name.
    return this.#held.get(selected, flows, () => {
      const links = flows.graph.value.length;
      const held: HeldItems = heldItems(links, covered, this.spec.value, membership?.channel);
      this.#eachFlow(flows, rows, (row, link, value) =>
        holdRow(held, link, row, value, selected, covered, this.spec.value),
      );
      return held;
    });
  }

  #layout(flows: Flows, bounds: Rect): SankeyLayout {
    const key = `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`;
    const placed = this.#placed.get(flows);
    if (placed?.key === key) return placed.layout;
    const layout = layoutSankey(flows.graph, bounds, {
      nodeWidth: this.spec.nodeWidth ?? NODE_WIDTH,
      nodePadding: NODE_PADDING,
      order: this.spec.sort ?? "auto",
    });
    this.#placed.set(flows, { key, layout });
    return layout;
  }

  /**
   * What the link keyed `key` groups by: its source and target (null for
   * the field's missing category), and with a value, rows of a positive
   * one. A node, none of its fields alone (see its layout's `conditionOf`).
   */
  groupsOf(key: string): ProvenanceGroup[] | undefined {
    const [, from, to, ...rest] = JSON.parse(key) as unknown[];
    if (to === undefined || rest.length > 0) return undefined;
    const { source, target, value } = this.spec;
    const a = endValue(from, source);
    const b = endValue(to, target);
    return a === undefined || b === undefined
      ? undefined
      : [{ field: source, value: a }, { field: target, value: b }, ...positive(value)];
  }

  /** The node `part` of an item key names in `flows`: a name's, or a field's missing category's; -1 for none. */
  #nodeNamed(flows: Flows, part: unknown): number {
    if (typeof part === "string") return flows.nodeOf.get(part) ?? -1;
    const field = missingField(part);
    const { source, target } = this.spec;
    return field === source ? flows.missing.source : field === target ? flows.missing.target : -1;
  }

  /** Nodes are labeled where they are drawn, so there is no legend. */
  legend(): LegendEntry[] {
    return [];
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const { bounds, theme, locale } = frame;
    const keep = this.#keeps(frame.features);
    this.#kept = keep;
    const flows = this.#graph(frame.rows, keep);
    const { names, graph } = flows;
    // Names as the source and target fields' displays write them where they
    // agree, totals in the value field's format, where the chart has displays.
    const { table, spec } = this;
    const measured = spec.value;
    const fields = frame.features?.fields;
    const fieldText = fields?.items(table);
    const amount = fieldText?.amount(measured) ?? ((value: number) => formatNumber(value, locale));
    const label = fieldText?.label(measured!) ?? measured;
    // A name as both fields write it; a missing category as its own field does.
    const both = [
      [table, spec.source],
      [table, spec.target],
    ] as const;
    const texts = names.map((name) =>
      typeof name === "string"
        ? (fields?.entry(both, name) ?? name)
        : (fields?.entry([[table, name.missing]], null) ?? MISSING_TEXT),
    );
    const layout = this.#layout(flows, bounds);
    const { boxes, order, status, sourceY, targetY, thickness } = layout;
    const { source, target } = graph;

    // A missing category's name is null.
    const nameOf = (node: number) => {
      const name = names[node]!;
      return typeof name === "string" ? name : null;
    };
    const nodeKey = (node: number) => JSON.stringify([frame.id, names[node]]);
    // A declared color scale colors nodes by name, a missing category as
    // null; else colors are given in reading order, so the palette runs down
    // the columns. Without one, a field's missing category takes the
    // field's missing color, where its display gives one.
    const scaled = frame.features?.items?.(this as never);
    const colors: string[] = [];
    for (const node of order) {
      const name = names[node]!;
      const lost =
        scaled || typeof name === "string"
          ? undefined
          : fields?.of(table, name.missing)?.color?.(null);
      colors[node] =
        scaled?.color(nameOf(node)) ??
        (lost !== undefined ? frame.paint(lost, "chart fields") : frame.color(nodeKey(node)));
    }
    const place = new Int32Array(graph.nodes).fill(-1);
    order.forEach((node, i) => {
      place[node] = i;
    });
    // Links in reading order: by source, then by target.
    const links: number[] = [];
    for (let link = 0; link < status.length; link++) if (status[link] === DRAWN) links.push(link);
    links.sort(
      (a, b) => place[source[a]!]! - place[source[b]!]! || place[target[a]!]! - place[target[b]!]!,
    );
    const linkPlace = new Map(links.map((link, i) => [link, i]));
    // Each band runs from its source's right edge to its target's left edge.
    const ends = (link: number) =>
      [boxes[source[link]! * 4 + 2]!, boxes[target[link]! * 4]!] as const;
    const bands = links.map((link) => {
      const [x0, x1] = ends(link);
      return bandPath(x0, x1, sourceY[link]!, targetY[link]!, thickness[link]!);
    });

    const font = `${theme.fontSize}px ${theme.font}`;
    const opacity = LINK_OPACITY[isLightColor(surface(theme)) === false ? "dark" : "light"];
    const shape = (d: string, link: number, dim: boolean): PathShape => ({
      d,
      fill: colors[source[link]!]!,
      stroke: undefined,
      strokeWidth: 0,
      opacity: opacity * (dim ? DIM : 1),
      dash: undefined,
    });
    const shapes = (key: string, list: PathShape[]): ShapesGeometry => ({
      kind: "shapes",
      draw: shapesDrawing,
      key,
      shapes: list,
      font,
      fontSize: theme.fontSize,
    });
    // With a selection highlighted, each link's selected share is a band of
    // that thickness along its middle, the rest of it dimmed either side;
    // nodes none of whose links' rows it holds are dimmed.
    const selected = frame.selected?.(this.table);
    const held =
      selected &&
      this.#heldOf(
        selected,
        frame.rows,
        flows,
        frame.covered?.(this.table),
        frame.membership?.(this.table),
        frame.owner,
      );
    // Nodes count the rows of the links drawn: those closing cycles are left out.
    const nodes: HeldNodes | undefined = held && {
      rows: new Float64Array(graph.nodes),
      of: new Float64Array(graph.nodes),
      into: new Float64Array(graph.nodes),
      out: new Float64Array(graph.nodes),
    };
    if (held && nodes)
      for (const link of links)
        for (const node of [source[link]!, target[link]!]) {
          nodes.rows[node]! += held.rows[link]!;
          nodes.of[node]! += held.of[link]!;
          if (node === source[link]) nodes.out[node]! += held.sums[link]!;
          else nodes.into[node]! += held.sums[link]!;
        }
    const geometry: Geometry[] = [];
    if (held && nodes) {
      const [lit, dimmed]: [PathShape[], PathShape[]] = [[], []];
      for (const link of links) {
        const [x0, x1] = ends(link);
        const w = thickness[link]!;
        const part = w * Math.min(1, held.sums[link]! / graph.value[link]!);
        const side = (w - part) / 2;
        const [y0, y1] = [sourceY[link]!, targetY[link]!];
        if (part > 0) lit.push(shape(bandPath(x0, x1, y0 + side, y1 + side, part), link, false));
        if (side > 0)
          dimmed.push(
            shape(bandPath(x0, x1, y0, y1, side), link, true),
            shape(bandPath(x0, x1, y0 + side + part, y1 + side + part, side), link, true),
          );
      }
      geometry.push(shapes("sankey-links-dimmed", dimmed), shapes("sankey-links", lit));
      const shown = order.filter((node) => nodes.rows[node]! > 0);
      const faint = order.filter((node) => nodes.rows[node] === 0);
      geometry.push(
        ...nodeRects(faint, boxes, colors, "-dimmed"),
        ...nodeRects(shown, boxes, colors),
      );
    } else {
      geometry.push(
        shapes(
          "sankey-links",
          links.map((link, i) => shape(bands[i]!, link, false)),
        ),
        // Nodes over the ends of their links.
        ...nodeRects(order, boxes, colors),
      );
    }
    if (this.spec.labels ?? true)
      geometry.push(...sankeyLabels(layout, texts, frame, this.spec.halo, sumText(amount)));

    const nodeItem = (node: number): LayoutItem => {
      const [x0, y0, x1, y1] = boxes.subarray(node * 4, node * 4 + 4) as unknown as number[];
      const into = layout.inflow[node]!;
      const out = layout.outflow[node]!;
      const format = sumText(amount);
      const largest = Math.max(into, out);
      const outline = new SvgPath();
      outline.rect(x0!, y0!, x1! - x0!, y1! - y0!);
      // The selection's rows of the node's links, and what they bring in and take out.
      const selection = !nodes
        ? ""
        : heldText(nodes.rows[node]!, nodes.of[node]!, undefined, (n) => formatNumber(n, locale)) +
          (measured === undefined
            ? ""
            : `, ${label} ${[
                into > 0 ? `${format(nodes.into[node]!)} of ${format(into)} in` : "",
                out > 0 ? `${format(nodes.out[node]!)} of ${format(out)} out` : "",
              ]
                .filter(Boolean)
                .join(", ")}`);
      return {
        key: nodeKey(node),
        label: texts[node]!,
        color: colors[node]!,
        value: largest < Number.POSITIVE_INFINITY ? largest : Number.NaN,
        text:
          (into > 0 && out > 0
            ? `${format(into)} in, ${format(out)} out`
            : into > 0
              ? `${format(into)} in`
              : `${format(out)} out`) + selection,
        px: (x0! + x1!) / 2,
        py: (y0! + y1!) / 2,
        outline: outline.d,
        written: this.#nodes,
        itemReader: nodeReader({ in: into, out }, format),
        ...(nodes && {
          coverage: heldCoverage(held, nodes.rows[node]!, nodes.of[node]!, undefined),
        }),
      };
    };
    const linkItem = (i: number): LayoutItem => {
      const link = links[i]!;
      const [x0, x1] = ends(link);
      const s = source[link]!;
      const t = target[link]!;
      const value = graph.value[link]!;
      return {
        key: JSON.stringify([frame.id, names[s], names[t]]),
        label: `${texts[s]} → ${texts[t]}`,
        color: colors[s]!,
        value,
        text:
          amount(value) +
          (held
            ? heldText(
                held.rows[link]!,
                held.of[link]!,
                measured === undefined || !held.measured
                  ? undefined
                  : { field: label!, held: held.sums[link]!, of: value },
                (n) => formatNumber(n, locale),
                amount,
              )
            : ""),
        px: (x0 + x1) / 2,
        py: (sourceY[link]! + targetY[link]!) / 2 + thickness[link]! / 2,
        outline: bands[i]!,
        itemReader: linkReader(spec, nameOf(s), nameOf(t)),
        ...(held && {
          coverage: heldCoverage(
            held,
            held.rows[link]!,
            held.of[link]!,
            this.spec.value === undefined
              ? undefined
              : { field: this.spec.value, held: held.sums[link]!, of: value },
          ),
        }),
      };
    };
    const nodeCount = order.length;
    let omitted: Omission[] | undefined;
    // The node or link an item key names: the mark's id and a node's name, or a link's two names.
    const find = (key: string): { node: number; link?: number } | undefined => {
      let parts: unknown;
      try {
        parts = JSON.parse(key);
      } catch {
        return undefined;
      }
      if (!Array.isArray(parts) || parts[0] !== frame.id) return undefined;
      const s = this.#nodeNamed(flows, parts[1]);
      if (s < 0 || place[s]! < 0) return undefined;
      if (parts.length === 2) return { node: s };
      const t = parts.length === 3 ? this.#nodeNamed(flows, parts[2]) : -1;
      const link = t < 0 ? undefined : flows.linkOf.get(s * flows.stride + t);
      return link === undefined ? undefined : { node: s, link };
    };
    return {
      geometry,
      itemAt(px, py) {
        for (const node of order) {
          const at = node * 4;
          if (
            px >= boxes[at]! &&
            px <= boxes[at + 2]! &&
            py >= boxes[at + 1]! &&
            py <= boxes[at + 3]!
          )
            return nodeItem(node);
        }
        // Links drawn later are on top.
        for (let i = links.length - 1; i >= 0; i--) {
          const link = links[i]!;
          const [x0, x1] = ends(link);
          if (!(px >= x0 && px <= x1)) continue;
          const y = bandTop(x0, x1, sourceY[link]!, targetY[link]!, px);
          const w = thickness[link]!;
          const reach = Math.max(0, REACH - w / 2);
          if (py >= y - reach && py <= y + w + reach) return linkItem(i);
        }
        return undefined;
      },
      count: nodeCount + links.length,
      item: (index) => (index < nodeCount ? nodeItem(order[index]!) : linkItem(index - nodeCount)),
      // A node's bar; a band's ends, and the heights it runs between, as thick as it is.
      itemBounds: (index) => {
        if (index < nodeCount) {
          const at = order[index]! * 4;
          const [x, y] = [boxes[at]!, boxes[at + 1]!];
          const box = { x, y, width: boxes[at + 2]! - x, height: boxes[at + 3]! - y };
          return { kind: "node", box };
        }
        const link = links[index - nodeCount]!;
        const [x0, x1] = ends(link);
        const top = Math.min(sourceY[link]!, targetY[link]!);
        const bottom = Math.max(sourceY[link]!, targetY[link]!) + thickness[link]!;
        return { kind: "link", box: { x: x0, y: top, width: x1 - x0, height: bottom - top } };
      },
      indexOf: (key) => {
        const found = find(key);
        if (!found) return -1;
        if (found.link === undefined) return place[found.node]!;
        const at = linkPlace.get(found.link);
        return at === undefined ? -1 : nodeCount + at;
      },
      // A link's rows, or a node's: those of the links into and out of it.
      rowsOf: (key, table, hold) => {
        const found = table === this.table ? find(key) : undefined;
        if (!found) return undefined;
        const { node, link } = found;
        const rows: number[] = [];
        this.#eachFlow(flows, frame.rows, (row, at) => {
          // Of links drawn: those closing cycles are left out.
          if (status[at] !== DRAWN) return;
          if (link !== undefined ? at !== link : source[at] !== node && target[at] !== node) return;
          hold?.(1);
          rows.push(row);
        });
        return rows;
      },
      holdsRows: (key, table) => table === this.table && !!find(key),
      // A node's rows: of the links drawn into and out of it, of a positive value.
      conditionOf: (key, table) => {
        const found = table === this.table ? find(key) : undefined;
        if (found?.link !== undefined || !found) return undefined;
        const { node } = found;
        // A name, or the rows missing one: a missing category's node.
        const named = (field: string, name: NodeName): Expression =>
          typeof name === "string"
            ? ["==", ["field", field], name]
            : ["in", ["field", field], null];
        const pairs: Expression[] = [];
        for (let at = 0; at < status.length; at++)
          if (status[at] === DRAWN && (source[at] === node || target[at] === node))
            pairs.push([
              "and",
              named(this.spec.source, names[source[at]!]!),
              named(this.spec.target, names[target[at]!]!),
            ]);
        const held: Expression =
          pairs.length === 0 ? false : pairs.length === 1 ? pairs[0]! : ["or", ...pairs];
        const value = this.spec.value;
        return value === undefined
          ? held
          : [
              "and",
              held,
              [">=", ["field", value], Number.MIN_VALUE],
              ["<=", ["field", value], Number.MAX_VALUE],
            ];
      },
      soleRow: (key, table, field) => {
        const found = table === this.table ? find(key) : undefined;
        if (!found) return undefined;
        const { node, link } = found;
        return this.#solesOf(flows, frame.rows, status).of(
          link === undefined ? node : graph.nodes + link,
          field,
        );
      },
      summary: () => this.#summary(layout, texts, graph, links, amount, label),
      omissions: () => (omitted ??= this.#omissions(flows, frame.rows, status)),
    };
  }

  /**
   * What the flows of `rows` (all rows without them) leave out: rows
   * without a source, a target, or a value, or of a negative one, and
   * flows closing a cycle or of a total too large to represent, with the
   * rows each sums. A zero is a flow of nothing, left out with nothing.
   */
  #omissions(flows: Flows, rows: Uint32Array | undefined, status: Uint8Array): Omission[] {
    // A missing name the flows keep is a node's: its row flows.
    const tally = linkOmissions(this.table, this.spec, rows, flows.keep);
    // The rows of each link left out.
    const summed = new Uint32Array(status.length);
    if (status.some((at) => at !== DRAWN))
      this.#eachFlow(flows, rows, (_row, link) => {
        if (status[link] !== DRAWN) summed[link]!++;
      });
    status.forEach((at, link) => {
      if (at !== DRAWN)
        tally.add(at === CYCLE ? "cycle" : "overflow", "flow", 1, undefined, summed[link]);
    });
    return tally.list();
  }

  #summary(
    layout: SankeyLayout,
    names: readonly string[],
    graph: SankeyGraph,
    links: readonly number[],
    amount: (value: number) => string,
    label: string | undefined,
  ): string {
    const what = label ?? "row counts";
    // What the flows leave out, the chart says after this (`omissions`).
    if (links.length === 0) return `Sankey of ${what}, with nothing to show.`;
    const { item, tied } = largestOf(links, (link) => graph.value[link]!);
    const largest = tied
      ? ""
      : `; the largest flow is ${names[graph.source[item]!]} → ${names[graph.target[item]!]}, ${amount(graph.value[item]!)}`;
    return `Sankey of ${what}: ${count(layout.order.length, "node", "nodes")} in ${count(layout.columns, "column", "columns")} and ${count(links.length, "flow", "flows")}${largest}.`;
  }
}

/**
 * What a link's end `part` (of its key) groups by in field `field`: a
 * name, or null for the field's missing category; undefined for a part
 * naming another field's.
 */
function endValue(part: unknown, field: string): string | null | undefined {
  if (typeof part === "string") return part;
  return missingField(part) === field ? null : undefined;
}

/** Node bars, one geometry per color, as palettes repeat colors; dimmed under keys ending in `dimmed`. */
function nodeRects(
  order: ArrayLike<number> & Iterable<number>,
  boxes: Float64Array,
  colors: readonly string[],
  dimmed = "",
): RectGeometry[] {
  const byColor = new Map<string, number[]>();
  for (const node of order) {
    const nodes = byColor.get(colors[node]!) ?? [];
    nodes.push(node);
    byColor.set(colors[node]!, nodes);
  }
  return [...byColor].map(([fill, nodes], group) => {
    const rects = new Float32Array(nodes.length * 4);
    nodes.forEach((node, i) => {
      const [x0, y0, x1, y1] = boxes.subarray(node * 4, node * 4 + 4) as unknown as number[];
      rects.set([x0!, y0!, x1! - x0!, y1! - y0!], i * 4);
    });
    return {
      kind: "rect",
      draw: rectDrawing,
      key: `sankey-nodes-${group}${dimmed}`,
      fill,
      fillOpacity: dimmed ? DIM : 1,
      rects,
      count: nodes.length,
    } as RectGeometry;
  });
}

/**
 * A link's band: its top edge a cubic curve from (x0, y0) to (x1, y1),
 * level at both ends, and its bottom edge the same curve `width` lower.
 */
function bandPath(x0: number, x1: number, y0: number, y1: number, width: number): string {
  const xm = (x0 + x1) / 2;
  const path = new SvgPath();
  path.moveTo(x0, y0);
  path.bezierCurveTo(xm, y0, xm, y1, x1, y1);
  path.lineTo(x1, y1 + width);
  path.bezierCurveTo(xm, y1 + width, xm, y0 + width, x0, y0 + width);
  path.closePath();
  return path.d;
}

/**
 * The y of a band's top edge (see `bandPath`) at `x`. Along the curve,
 * x - x0 = (x1 - x0)(1.5t - 1.5t² + t³), which rises steadily with t, so a
 * few Newton steps from t = (x - x0) / (x1 - x0) find t; then
 * y - y0 = (y1 - y0)(3t² - 2t³).
 */
function bandTop(x0: number, x1: number, y0: number, y1: number, x: number): number {
  const u = x1 > x0 ? Math.min(1, Math.max(0, (x - x0) / (x1 - x0))) : 0.5;
  let t = u;
  for (let step = 0; step < 4; step++) {
    t -= (t * (1.5 - t * (1.5 - t)) - u) / (1.5 - t * (3 - 3 * t));
  }
  t = Math.min(1, Math.max(0, t));
  return y0 + (y1 - y0) * t * t * (3 - 2 * t);
}

/**
 * Names and values beside the nodes: right of the nodes in the left half
 * of the columns (and the middle one), left of the rest, so labels at the
 * edges stay inside. Where two columns' labels face each other across a
 * gap, a label at the height of one from the other side gets half the gap.
 * A label shows "name value" where that fits, else the name, shortened if
 * need be; in each column the largest nodes are labeled first, and labels
 * that would overlap one already placed are left out.
 */
function sankeyLabels(
  layout: SankeyLayout,
  names: readonly string[],
  frame: LayoutFrame,
  halo: Halo | undefined,
  amount: (value: number) => string,
): Geometry[] {
  const { bounds, theme, measure } = frame;
  const { columns, columnX, nodeWidth, column, boxes, order } = layout;
  const font = `${theme.fontSize}px ${theme.font}`;
  const lineHeight = Math.round(theme.fontSize * 1.25);
  const gap = columns > 1 ? columnX[1]! - columnX[0]! - nodeWidth : 0;
  const rightward = (c: number) => c < columns / 2;
  // The column whose labels face column c's across their gap, or -1.
  const facing = (c: number) => {
    if (rightward(c)) return c + 1 < columns && !rightward(c + 1) ? c + 1 : -1;
    return c > 0 && rightward(c - 1) ? c - 1 : -1;
  };
  // Labels sit at their node's middle, kept inside the room, which needs
  // to be a line tall: labels are not clipped.
  if (bounds.height < lineHeight) return [];
  const low = bounds.y + lineHeight / 2;
  const high = bounds.y + bounds.height - lineHeight / 2;
  const heights: number[][] = Array.from({ length: columns }, () => []);
  const byColumn: number[][] = Array.from({ length: columns }, () => []);
  const yOf = new Float64Array(column.length);
  for (const node of order) {
    yOf[node] = Math.min(high, Math.max(low, (boxes[node * 4 + 1]! + boxes[node * 4 + 3]!) / 2));
    byColumn[column[node]!]!.push(node);
    heights[column[node]!]!.push(yOf[node]!);
  }

  const sides = { start: [] as PlainLabel[], end: [] as PlainLabel[] };
  const value = (node: number) => Math.max(layout.inflow[node]!, layout.outflow[node]!);
  byColumn.forEach((nodes, c) => {
    const across = facing(c);
    const side = rightward(c) ? sides.start : sides.end;
    const placed: number[] = [];
    for (const node of [...nodes].sort((a, b) => value(b) - value(a))) {
      const y = yOf[node]!;
      const near = (other: number) => Math.abs(other - y) < lineHeight;
      if (placed.some(near)) continue;
      const shared = across >= 0 && heights[across]!.some(near);
      const width = shared ? gap / 2 - LABEL_GAP - 2 : gap - 2 * LABEL_GAP;
      if (width <= 0) continue;
      const name = oneLineText(names[node]!);
      const full = `${name} ${amount(value(node))}`;
      const text = measure(full, font) <= width ? full : labelFor(name, width, measure, font);
      if (!text) continue;
      placed.push(y);
      side.push({
        text,
        x: rightward(c) ? boxes[node * 4 + 2]! + LABEL_GAP : boxes[node * 4]! - LABEL_GAP,
        y,
      });
    }
  });
  // Labels lie over links; the halo keeps them readable.
  return (["start", "end"] as const)
    .filter((anchor) => sides[anchor].length > 0)
    .map((anchor) =>
      plainLabels(
        `sankey-labels-${anchor}`,
        sides[anchor],
        theme.text,
        anchor,
        labelHalo(halo, frame),
      ),
    );
}

/** "1 node", "2 nodes". */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * A Sankey diagram of flows between nodes: a row per flow, from the node
 * named in `source` to the one named in `target`, each link as thick as the
 * sum of `value` over its rows, or their count.
 *
 * ```ts
 * sankey(energy, { source: "from", target: "to", value: "twh" })
 * ```
 */
export function sankey<D extends TableData>(
  data: D,
  options: SankeyOptions<SchemaIn<D>>,
): TableMark<Frozen<SankeySpec>, SchemaIn<D>> {
  refuseColor(options, "sankey");
  return tableMark(SankeyMark, "sankey", SANKEY_NAMES, data, options);
}
