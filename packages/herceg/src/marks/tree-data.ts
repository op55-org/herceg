// What treemaps, sunbursts, and trees share: the tree a table describes, each node's
// total, the color group it is in (its top-level branch, or its value of
// the path's `color` field) and the legend of groups; the part of it
// under a node the chart is drilled into, with the path to it; and the rows
// a node stands for, for row selection.

import {
  addedWeight,
  childrenByValue,
  type Hierarchy,
  type HierarchyEncoding,
  hierarchy,
  ownValues,
  pathOf,
  plus,
  pruneHierarchy,
  subtreeOf,
  subtreeValues,
  type TreeLosses,
  underNode,
} from "../data/hierarchy.ts";
import type { Table } from "../data/table.ts";
import { type PlainLabel, plainLabels } from "../draw/labels.ts";
import type { ItemText } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { fitText, oneLineText } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { InspectedCoverage } from "../model/inspect.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { RowsCoverage } from "../model/lineage-kit.ts";
import type { Membership } from "../model/memberships.ts";
import type { Say } from "../model/messages.ts";
import type { InteractionConfig } from "../model/model.ts";
import { type Omission, Tally } from "../model/omissions.ts";
import type { Rect, TextGeometry } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import {
  type HoldRows,
  heldCoverage,
  heldText,
  type LayoutControls,
  type LayoutFrame,
  type LayoutItem,
  type LayoutResult,
  RowsCache,
  SelectionCache,
  SoleRows,
} from "./layout-mark.ts";
import { CATEGORY, keepsMissing, MISSING_TEXT, requireField } from "./mark.ts";
import { countedBytes } from "./summary-budget.ts";
import { type Followed, Following } from "./summary-following.ts";
import { treeFormError } from "./tree-input.ts";
import { hasChildren } from "./tree-paint.ts";

/**
 * How a spec names a tree (a path of category fields, or node and parent
 * fields), what colors its items (a field of the path; the top-level
 * branches by default), and how siblings are ordered.
 */
export interface TreeFields {
  path?: readonly string[];
  node?: string;
  parent?: string;
  value?: string;
  color?: string;
  sort?: "value" | "input";
  /** A tree's: `false` where it draws no "All", which then holds no rows of its own. */
  root?: boolean;
}

/** A top-level node the mark draws, for summaries. */
export interface Branch {
  node: number;
  /** Its name: null for the node of rows missing the top level's value, where kept. */
  label: string | null;
}

/**
 * A tree as a panel draws it: a chart's one panel the table's whole tree, a
 * facet panel the part its rows give a value (see `TreeData.view`), and a
 * chart drilled into a node the subtree under it, of those rows in a facet
 * panel (see `TreeData.drilled`).
 */
export interface TreeView {
  tree: Hierarchy;
  /** Each node's total over the panel's rows. */
  values: Float64Array;
  /**
   * Each node's color group, its index in `TreeData.groups`: its own name
   * at the color field's level, or the name above it there; -1 for nodes
   * above that level (unfilled), and for the root unless it is below it.
   */
  group: Int32Array;
  /** The top-level nodes drawn, largest over the whole table first. */
  tops: readonly Branch[];
  /** In a drilled view, the names of the path to its root, which its items' keys begin with. */
  prefix: readonly (string | null)[];
  /**
   * Which levels of a path give rows missing their value a node of their
   * own (see `TreeData.use`), as "0" or "1" per level: the policy the view,
   * and the whole tree it is part of, were made with.
   */
  keep: string;
  /** Each node's node in the whole tree; undefined for the whole tree. */
  nodes?: Int32Array | undefined;
  /** The rows the view's values are of (a facet panel's), ascending; all of them when undefined. */
  rows?: Uint32Array | undefined;
  /**
   * What its rows' totals left out, by color group: in the whole tree's
   * view and a facet panel's, not in a drilled one.
   */
  lost?: GroupLosses | undefined;
}

/** A node on a drilled tree's path: its item key and its name. */
export interface DrillStep {
  key: string;
  label: string;
}

/**
 * The node a tree is drilled into: its item key, or null for the whole
 * tree, and the nodes from the top level down to it (none for the whole tree).
 */
export interface DrillRoot {
  readonly key: string | null;
  readonly path: readonly DrillStep[];
}

/**
 * What a tree drew of the node a chart is drilled into (see
 * `Chart.drillRoot`): the node, the path to it, and where breadcrumbs
 * name each step.
 */
export interface Drill extends DrillRoot {
  /** Where the breadcrumbs name the whole tree (key null) and each step, in pixels. */
  readonly crumbs: readonly (Rect & { key: string | null; label: string })[];
  /** The path's steps as the breadcrumbs name them, drawn or not: through the chart's field displays. */
  readonly labels: readonly string[];
  /** The item key of a node named by its key or its names from the top level down; undefined for none. */
  find(node: string | readonly (string | null)[]): string | undefined;
  /** The path to the node keyed `key`, from the top level down to it. */
  pathTo(key: string): DrillStep[];
  /** Whether the node keyed `key` has nodes under it the mark draws, to drill into. */
  opens(key: string): boolean;
  /** Whether the node keyed `key` has nodes under it in the whole tree, in the view or not (one a drill's frames still draw). */
  opensInTree(key: string): boolean;
  /** Whether a click at (`x`, `y`), in pixels, on no item goes up a level: a sunburst's empty center. */
  out?(x: number, y: number): boolean;
}

/** What a mark draws its tree's path with: the strip above the tree and its crumbs. */
export interface Breadcrumbs {
  geometry: TextGeometry[];
  /** The height the strip takes from the top of the room. */
  height: number;
  crumbs: Drill["crumbs"];
}

/** What names the whole tree in breadcrumbs, and a tree's root that stands for it. */
export const allOf = (say: Say) => say("all", "All");
const SEPARATOR = " / ";
/** What steps folded away for want of room are drawn as. */
const FOLD = "…";
/** How many policies of what is kept of missing values (`TreeData.use`) keep trees made with them. */
const POLICIES_KEPT = 4;

/** Clicks and Enter drill into a tree's nodes with `interaction.zoom`; Backspace goes up. */
const DRILL: LayoutControls = {
  kind: "drill",
  hints: (say) => [
    say(
      "treeKeys",
      "Enter opens the node read, Backspace goes up a level, and 0 shows the whole tree.",
    ),
  ],
};

/** A tree's controls: drilling, when `interaction.zoom` is on. */
export function drillControls(
  interaction: InteractionConfig | undefined,
): LayoutControls | undefined {
  return interaction?.zoom ? DRILL : undefined;
}

/**
 * What a selection holds of each node of a tree view (its own rows and
 * those under it): how many rows, of how many, and their total.
 */
export interface Held {
  hits: Int32Array;
  rows: Int32Array;
  values: Float64Array;
  /** The totals shares are of: the view's, less hidden colors'. */
  of: Float64Array;
  /** Whether `values` measure what the selection holds of the weights (see `HeldItems.measured`). */
  measured: boolean;
  /** The store channel whose selection it is, which inspected items name. */
  channel?: string | undefined;
}

export class TreeData {
  readonly table: Table;
  readonly encoding: HierarchyEncoding;
  /** The field whose values color the items: the path's at `level`, or the node field. */
  readonly colorField: string;
  /** Siblings largest first, or in the table's order; legends list groups so too. */
  readonly byValue: boolean;
  /**
   * Whether rows without a path's first value end at the root, which the
   * mark draws as "All", rather than outside the tree (see `hierarchy`).
   */
  readonly #rooted: boolean;
  /**
   * Whether the mark draws a node of this total: areas, one above zero; a
   * tree, whose nodes are points, one of zero too. What a node none of
   * whose rows count has (`#none`) is drawn by neither.
   */
  readonly draws: (value: number) => boolean;
  readonly #none: number;
  readonly #value: string | undefined;
  /** Where in the path the color field is: items at depth `level + 1` name their group. */
  readonly #level: number;
  /** What highlighted selections hold of each view's nodes, by membership and view. */
  readonly #held = new SelectionCache<Held>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();
  /** What each node of the whole tree stands for, of each view's rows (see `SoleRows`). */
  readonly #soles = new WeakMap<TreeView, SoleRows>();
  /**
   * The whole table's tree, its color groups' names, and the table version
   * they are for, by what is kept of rows missing a level's value (`keep`).
   */
  readonly #whole = new Map<
    string,
    {
      version: number;
      view: TreeView;
      groups: readonly (string | null)[];
      index: Map<string | null, number>;
    }
  >();
  /** The part of the tree each facet panel's rows give a value, by `keep`. */
  readonly #parts = new Map<string, RowsCache<TreeView>>();
  /** Each node of the whole tree's own rows' weight (rows ending there), per row set, by `keep`. */
  readonly #own = new Map<string, RowsCache<Float64Array>>();
  /** The subtree last drilled into, for the table version, `keep`, and node of the whole tree. */
  #drilled: { version: number; keep: string; root: number; view: TreeView } | undefined;
  /** The subtree each facet panel's rows last drilled into, by the rows. */
  readonly #drilledParts = new WeakMap<
    Uint32Array,
    { version: number; keep: string; root: number; view: TreeView }
  >();
  /**
   * Which levels keep rows missing their value, as the chart last drawing
   * the tree says (`use`): what views made without one name are made with.
   */
  #keep = "";

  constructor(table: Table, fields: TreeFields, role: string) {
    const problem = treeFormError(fields, role);
    if (problem) throw new Error(problem);
    if (fields.path) {
      if (fields.path.length === 0) throw new Error(`${role} path: expected at least one field`);
      for (const field of fields.path) requireField(table, field, CATEGORY, `${role} path`);
      this.encoding = { path: fields.path };
    } else {
      requireField(table, fields.node!, CATEGORY, `${role} node`);
      requireField(table, fields.parent!, CATEGORY, `${role} parent`);
      this.encoding = { id: fields.node!, parent: fields.parent! };
    }
    if (fields.value !== undefined) requireField(table, fields.value, ["number"], `${role} value`);
    this.#level = 0;
    if (fields.color !== undefined) {
      const fail = (message: string) =>
        new ChartError({
          code: "invalid-option",
          path: "color",
          message: `${role} color: ${message}`,
        });
      if (!fields.path)
        throw fail(
          "a tree of node and parent fields is colored by its top-level nodes; give a path to color by one of its levels, or drop color",
        );
      this.#level = fields.path.indexOf(fields.color);
      if (this.#level < 0)
        throw fail(
          `"${fields.color}" is not a field of the path; use one of ${fields.path.join(", ")}`,
        );
    }
    this.colorField = fields.path ? fields.path[this.#level]! : fields.node!;
    this.byValue = fields.sort !== "input";
    const points = role === "tree";
    this.#rooted = points && fields.root !== false;
    this.draws = points ? (value) => value >= 0 : (value) => value > 0;
    this.#none = points ? Number.NaN : 0;
    this.table = table;
    this.#value = fields.value;
  }

  #weights() {
    return this.#value === undefined ? undefined : this.table.numbers(this.#value);
  }

  /**
   * Takes what the chart of `features` keeps of rows missing a path's
   * value: at each level whose field's displays include the missing
   * category (see `keepsMissing`), a node of their own, named null, with
   * the rest of their path beneath it. Trees of node and parent fields
   * keep nothing: a missing id or parent is structure, not a value.
   */
  use(features: Pick<CompiledFeatures, "fields"> | undefined): void {
    const { path } = this.encoding as { path?: readonly string[] };
    const levels = path?.map((field) => +keepsMissing(features, this.table, field)).join("");
    this.#keep = levels?.includes("1") ? levels : "";
  }

  /** Each row's node and each node's counts, as following a selection keeps them (see `countedBytes`). */
  selectionIndexes(): number {
    return countedBytes(this.table.length, this.view().tree.size);
  }

  /**
   * The tree the table describes, each node's total, and each node's
   * top-level ancestor, rebuilt when the table changes; with `rows` (a facet
   * panel's), the part of it those rows give a value, as a tree of its own,
   * so each panel keeps only its own nodes. Nodes keep their names, and so
   * their keys, in every part.
   */
  view(rows?: Uint32Array, keep = this.#keep): TreeView {
    const table = this.table;
    const made = this.#wholeOf(keep);
    const whole = made.view;
    if (!rows) return whole;
    const { index } = made;
    let parts = this.#parts.get(keep);
    if (!parts) {
      parts = new RowsCache<TreeView>();
      this.#parts.set(keep, parts);
    }
    return parts.get(table, rows, () => {
      const lost = noLosses();
      const totals = subtreeValues(whole.tree, this.#weights(), rows, lost, this.#none);
      const part = pruneHierarchy(whole.tree, totals, this.draws);
      const { tree, values, nodes } = part;
      const tops = whole.tops.flatMap((top) =>
        part.index[top.node]! > 0 ? [{ ...top, node: part.index[top.node]! }] : [],
      );
      const group = groupsOf(tree, [], this.#level, index);
      const byGroup = groupLosses(lost, whole.group, made.groups.length);
      return { tree, values, group, tops, prefix: [], nodes, rows, keep, lost: byGroup };
    });
  }

  /** The whole table's tree made with `keep`, its groups, and their index, rebuilt when the table changes. */
  #wholeOf(keep: string) {
    const table = this.table;
    const known = this.#whole.get(keep);
    if (known?.version === table.version) return known;
    // Trees of an older table go, and so do those of the policies drawn
    // longest ago past the last few (a mark is drawn by a chart or a few).
    for (const [other, { version }] of this.#whole)
      if (version !== table.version || this.#whole.size >= POLICIES_KEPT) this.#forget(other);
    const levels = keep === "" ? undefined : Array.from(keep, (bit) => bit === "1");
    const tree = hierarchy(table, this.encoding, levels, this.#rooted);
    const lost = noLosses();
    const values = subtreeValues(tree, this.#weights(), undefined, lost, this.#none);
    const tops = Array.from(tree.children.subarray(tree.childStart[0]!, tree.childStart[1]!))
      .filter((node) => this.draws(values[node]!))
      .sort((a, b) => values[b]! - values[a]! || a - b)
      .map((node) => ({ node, label: tree.names[node]! }));
    const groups = groupNames(tree, values, this.#level + 1, this.byValue, this.draws);
    const index = new Map(groups.map((name, i) => [name, i]));
    const group = groupsOf(tree, [], this.#level, index);
    const made = {
      version: table.version,
      view: {
        tree,
        values,
        group,
        tops,
        prefix: [],
        keep,
        lost: groupLosses(lost, group, groups.length),
      },
      groups,
      index,
    };
    this.#whole.set(keep, made);
    return made;
  }

  /** Drops the trees made with `keep`, and their parts' and rows' caches. */
  #forget(keep: string): void {
    this.#whole.delete(keep);
    this.#parts.delete(keep);
    this.#own.delete(keep);
  }

  /**
   * The names of the color groups of the whole tree made with `keep`, in
   * the legend's order: those of the nodes drawn at the color field's level,
   * largest total first, or in the table's order with `sort: "input"` (the
   * group of a missing value, null, after the others).
   */
  groups(keep = this.#keep): readonly (string | null)[] {
    return this.#wholeOf(keep).groups;
  }

  /** The legend key of the color group named `name` (null: a missing value's), of the mark `id`. */
  groupKey(id: string | number, name: string | null): string {
    return JSON.stringify([id, name]);
  }

  /**
   * The subtree under `root` (a node of the whole tree), laid out as a tree
   * of its own: its nodes keep their keys and the color and legend entry of
   * the top-level node they are under. With `rows` (a facet panel's), the
   * part of it those rows give a value: only its root where they give none.
   */
  drilled(root: number, rows?: Uint32Array): TreeView {
    const keep = this.#keep;
    const whole = this.view(undefined, keep);
    const version = this.table.version;
    const kept = rows ? this.#drilledParts.get(rows) : this.#drilled;
    if (kept?.version === version && kept.keep === keep && kept.root === root) return kept.view;
    let { tree, values, nodes } = subtreeOf(
      whole.tree,
      rows ? subtreeValues(whole.tree, this.#weights(), rows, undefined, this.#none) : whole.values,
      root,
    );
    if (rows) {
      const part = pruneHierarchy(tree, values, this.draws);
      const under = nodes;
      ({ tree, values } = part);
      nodes = Int32Array.from(part.nodes, (node) => under[node]!);
    }
    // In the order of the whole tree's values, so every panel lists them alike.
    const tops = Array.from(tree.children.subarray(tree.childStart[0]!, tree.childStart[1]!))
      .filter((node) => this.draws(values[node]!))
      .sort((a, b) => whole.values[nodes[b]!]! - whole.values[nodes[a]!]! || a - b)
      .map((node) => ({ node, label: tree.names[node]! }));
    const prefix = pathOf(whole.tree, root);
    const group = groupsOf(tree, prefix, this.#level, this.#wholeOf(keep).index);
    const view = { tree, values, group, tops, prefix, nodes, rows, keep };
    if (rows) this.#drilledParts.set(rows, { version, keep, root, view });
    else this.#drilled = { version, keep, root, view };
    return view;
  }

  /** The legend: an entry per color group, keyed for the mark `id`. */
  legend(id: string | number, color: (key: string) => string): LegendEntry[] {
    return this.groups().map((label) => {
      const key = this.groupKey(id, label);
      return { key, label: label ?? MISSING_TEXT, color: color(key) };
    });
  }

  /**
   * Each node's total in `view`, the items of color groups hidden through
   * the legend counting as nothing, and their ancestors' totals without them.
   */
  shown(id: string | number, view: TreeView, hidden: ReadonlySet<string>): Float64Array {
    const { tree, values, group } = view;
    const out = values.slice();
    const off = this.hiddenGroups(id, hidden, view.keep);
    if (!off) return out;
    // Totals again from the leaves up (children come after their parents in
    // `order`): a color group's items, whose subtrees share it, all or
    // nothing; a node above the color's level its own rows' weight, read
    // from the rows, and its children's totals. Never a total less what is
    // hidden, which would round what is left away beside a much larger
    // hidden group.
    const own = this.#ownWeights(view.rows, view.keep);
    for (let at = tree.size - 1; at >= 0; at--) {
      const node = tree.order[at]!;
      const g = group[node]!;
      if (g >= 0) {
        out[node] = off[g] ? this.#none : values[node]!;
        continue;
      }
      let sum = own[view.nodes ? view.nodes[node]! : node]!;
      for (let c = tree.childStart[node]!; c < tree.childStart[node + 1]!; c++)
        sum = plus(sum, out[tree.children[c]!]!);
      out[node] = sum;
    }
    return out;
  }

  /** Whether rows of the whole table end at the root of the tree made with `keep`: under no top-level node. */
  endsAtRoot(keep: string): boolean {
    return this.view(undefined, keep).lost!.atRoot > 0;
  }

  /**
   * What the tree made with `keep` (as drawn) leaves out
   * (model/omissions.ts) of `rows`, a facet panel's, or of all of them:
   * rows outside it, without the first level's value or a node's id, then
   * rows of a missing or negative value, but for those of color groups the
   * legend hides. Rows ending at the root are "All"'s, which a view
   * `drilled` into a node does not draw: there they are outside it too.
   */
  omissions(
    id: string | number,
    hidden: ReadonlySet<string>,
    rows: Uint32Array | undefined,
    keep: string,
    drilled: boolean,
  ): Omission[] {
    const lost = this.view(rows, keep).lost!;
    const off = this.hiddenGroups(id, hidden, keep);
    const sum = (counts: Uint32Array | undefined) => {
      let n = 0;
      counts?.forEach((count, g) => {
        if (!off?.[g]) n += count;
      });
      // The last place is the root's own rows', each counted once.
      return drilled && counts ? n - counts.at(-1)! : n;
    };
    const outside = lost.outside + (drilled ? lost.atRoot : 0);
    const { path, id: node } = this.encoding as { path?: readonly string[]; id?: string };
    const tally = new Tally();
    tally.add("missing-category", "row", outside, path?.[0] ?? node);
    tally.add("missing-value", "row", sum(lost.missing), this.#value);
    tally.add("negative", "row", sum(lost.negative), this.#value);
    return tally.list();
  }

  /** The rows of color groups the legend hides, which facets' rows in no panel do not count (`LayoutMark.hides`). */
  hides(hidden: ReadonlySet<string>, id: string | number): ((row: number) => boolean) | undefined {
    const off = this.hiddenGroups(id, hidden);
    if (!off) return undefined;
    const { tree, group } = this.view();
    return (row) => {
      const node = tree.nodeOfRow[row]!;
      return node >= 0 && group[node]! >= 0 && off[group[node]!] === 1;
    };
  }

  /** Which color groups the legend hides (1) for the mark `id`; undefined where it hides none. */
  hiddenGroups(
    id: string | number,
    hidden: ReadonlySet<string>,
    keep = this.#keep,
  ): Uint8Array | undefined {
    if (hidden.size === 0) return undefined;
    const off = Uint8Array.from(this.groups(keep), (name) =>
      hidden.has(this.groupKey(id, name)) ? 1 : 0,
    );
    return off.includes(1) ? off : undefined;
  }

  /** Each node of the whole tree made with `keep`'s own rows' weight, of `rows` (a facet panel's) or all. */
  #ownWeights(rows: Uint32Array | undefined, keep: string): Float64Array {
    let own = this.#own.get(keep);
    if (!own) {
      own = new RowsCache<Float64Array>();
      this.#own.set(keep, own);
    }
    return own.get(this.table, rows, () => {
      const { tree } = this.view(undefined, keep);
      return ownValues(tree, this.#weights(), rows, undefined, this.#none);
    });
  }

  /**
   * An item's key: the mark's id and the node's path from the whole tree's
   * top level, or with node and parent fields its name, which is unique, so
   * moving a node keeps its key; the id alone for the whole tree's root.
   */
  keyOf(id: string | number, view: TreeView, node: number): string {
    const { tree } = view;
    return JSON.stringify(
      "path" in this.encoding
        ? [id, ...view.prefix, ...pathOf(tree, node)]
        : node > 0 || view.prefix.length > 0
          ? [id, tree.names[node]]
          : [id],
    );
  }

  /** The key of the parent, in the whole tree, of `view`'s root; undefined at the top level. */
  parentKey(id: string | number, view: TreeView): string | undefined {
    if (view.prefix.length < 2) return undefined;
    const whole = this.view(undefined, view.keep);
    const parent = whole.tree.parent[childAlong(whole.tree, view.prefix)]!;
    return parent > 0 ? this.keyOf(id, whole, parent) : undefined;
  }

  /** The node of `view` an item key of the mark `id` names; -1 when none does. */
  nodeOf(id: string | number, view: TreeView, key: string): number {
    const { tree, prefix } = view;
    let names: unknown;
    try {
      names = JSON.parse(key);
    } catch {
      return -1;
    }
    if (!Array.isArray(names) || names[0] !== id) return -1;
    if (names.length === 1) return prefix.length > 0 ? -1 : 0;
    if (!("path" in this.encoding)) {
      if (names.length !== 2) return -1;
      // A drilled view's root is a node too, with its name.
      return prefix.length > 0 && tree.names[0] === names[1] ? 0 : tree.names.indexOf(names[1], 1);
    }
    // A drilled view's keys go through its root.
    if (names.length <= prefix.length || prefix.some((name, i) => names[i + 1] !== name)) return -1;
    return childAlong(tree, names.slice(1 + prefix.length) as (string | null)[]);
  }

  /**
   * The node of the whole tree a drill root names: the first of `keys` (the
   * root's item key, then its ancestors' nearest first) the tree still has,
   * so a tree drilled into a node its data lost shows its nearest ancestor
   * that remains; 0 (the root) for none.
   */
  rootOf(id: string | number, keys: readonly string[]): number {
    const whole = this.view();
    for (const key of keys) {
      const node = this.nodeOf(id, whole, key);
      if (node > 0) return node;
    }
    return 0;
  }

  /**
   * What a tree drilled into `root` (0 for none) of the whole tree, drawn as
   * `view` on `frame`, tells the chart: its key, its path, the breadcrumbs
   * `crumbs` drew, which nodes open in the view, and where a click on no
   * item goes up (`out`).
   */
  drill(
    frame: LayoutFrame,
    root: number,
    view: TreeView,
    crumbs: Breadcrumbs["crumbs"],
    out?: (x: number, y: number) => boolean,
  ): Drill {
    const { id } = frame;
    const whole = this.view(undefined, view.keep);
    // Steps named as the breadcrumbs name them, for announcements.
    const names = this.#names(frame, view.keep);
    const labels: string[] = [];
    for (let at = root; at > 0; at = whole.tree.parent[at]!) labels.unshift(names[at]!);
    // Steps by their names; a missing value's node, as its display writes it.
    const pathTo = (node: number): DrillStep[] => {
      const steps: DrillStep[] = [];
      for (let at = node; at > 0; at = whole.tree.parent[at]!)
        steps.push({ key: this.keyOf(id, whole, at), label: whole.tree.names[at] ?? names[at]! });
      return steps.reverse();
    };
    // Whether a node of `tree` has nodes under it there.
    const opens = (tree: TreeView, key: string) => {
      const at = this.nodeOf(id, tree, key);
      return at > 0 && hasChildren(tree.tree, tree.values, at, this.draws);
    };
    return {
      key: root > 0 ? this.keyOf(id, whole, root) : null,
      path: pathTo(root),
      crumbs,
      labels,
      find: (node) => {
        const at =
          typeof node === "string" ? this.nodeOf(id, whole, node) : childAlong(whole.tree, node);
        return at > 0 ? this.keyOf(id, whole, at) : undefined;
      },
      pathTo: (key) => {
        const at = this.nodeOf(id, whole, key);
        return at > 0 ? pathTo(at) : [];
      },
      opens: (key) => opens(view, key),
      // The panel's whole tree: its own rows', not the table's.
      opensInTree: (key) => opens(this.view(view.rows, view.keep), key),
      ...(out && { out }),
    };
  }

  /** The whole tree's names (made with `keep`) as the chart's field displays on `frame` write them, where it has any. */
  #names(frame: LayoutFrame, keep: string): readonly string[] {
    const whole = this.view(undefined, keep);
    // Only displays keep a missing value's node, null, and they write it.
    return (frame.features?.fields?.items(this.table).tree(whole, this.encoding) ?? whole).tree
      .names as readonly string[];
  }

  /**
   * The strip above a tree naming the path to the node it is drilled into
   * (`view`'s root), "All" first: every step but the last a crumb to go
   * back to. A path wider than the room folds the steps between "All" and
   * the parent into one "…", from the top down, as far as it needs (in
   * rooms too narrow for that, every step but the last, or every step);
   * their crumbs lie over it (the nearest on top), so the keyboard and
   * screen readers still reach each. Steps then share the room, each cut to
   * its part where needed. For a finger, the strip is as tall as what it
   * presses, the steps stand further apart, and each crumb reaches to the
   * next.
   */
  breadcrumbs(id: string | number, view: TreeView, frame: LayoutFrame): Breadcrumbs {
    const { bounds, theme, measure, touch = 0 } = frame;
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    const height = Math.max(lineHeight + 6, touch);
    const whole = this.view(undefined, view.keep);
    // The whole tree, then the path from the top level down to the view's root.
    const path: number[] = [];
    if (view.nodes)
      for (let at = view.nodes[0]!; at > 0; at = whole.tree.parent[at]!) path.push(at);
    const nodes: (number | null)[] = [null, ...path.reverse()];
    // Steps named as the chart's field displays write them, keyed raw.
    const names = this.#names(frame, view.keep);
    const all = allOf(frame.say);
    const labelOf = (node: number | null) => (node === null ? all : names[node]!);
    // Steps' names as the strip writes them, on its one line.
    const oneLine = (node: number | null) => oneLineText(labelOf(node));
    const apart = touch && 4;
    const separator = measure(SEPARATOR, font) + 2 * apart;
    const reach = touch ? separator / 2 : 2;
    // What the strip shows: "All", the fold of steps 1 to `folded` (none
    // at 0), then the other steps; the parent and the node drilled into
    // are never folded.
    const entries = (folded: number) => [
      { steps: [null], text: all },
      ...(folded > 0 ? [{ steps: nodes.slice(1, folded + 1), text: FOLD }] : []),
      ...nodes.slice(folded + 1).map((node) => ({ steps: [node], text: oneLine(node) })),
    ];
    const wide = (shown: { text: string }[]) =>
      shown.reduce((width, { text }) => width + measure(text, font), 0) +
      separator * (shown.length - 1);
    let folded = 0;
    while (folded < nodes.length - 3 && wide(entries(folded)) > bounds.width) folded++;
    let shown = entries(folded);
    // Too narrow even with every step cut to "…": the fold stands for every
    // step before the node drilled into, or, with no room for that either,
    // for every step.
    const ellipsis = measure(FOLD, font);
    const least = (shown: { text: string }[]) =>
      shown.reduce((width, { text }) => width + Math.min(measure(text, font), ellipsis), 0) +
      separator * (shown.length - 1);
    if (nodes.length > 1 && least(shown) > bounds.width)
      shown = [
        { steps: nodes.slice(0, -1), text: FOLD },
        { steps: nodes.slice(-1), text: oneLine(nodes.at(-1)!) },
      ];
    if (least(shown) > bounds.width) shown = [{ steps: nodes, text: FOLD }];
    const rooms = shares(
      shown.map(({ text }) => measure(text, font)),
      bounds.width - separator * (shown.length - 1),
    );
    const y = bounds.y + height / 2;
    let x = bounds.x;
    const crumbs: (Rect & { key: string | null; label: string })[] = [];
    const past: PlainLabel[] = [];
    const current: PlainLabel[] = [];
    shown.forEach(({ steps, text: full }, k) => {
      const text = fitText(full, rooms[k]!, measure, font);
      const width = measure(text, font);
      const last = k === shown.length - 1;
      (last ? current : past).push({ text, x, y });
      // The fold's steps each have a crumb over it, the nearest on top.
      for (const node of steps)
        crumbs.push({
          key: node === null ? null : this.keyOf(id, whole, node),
          label: labelOf(node),
          x: x - reach,
          y: bounds.y,
          width: width + 2 * reach,
          height,
        });
      x += width;
      if (!last) {
        past.push({ text: SEPARATOR, x: x + apart, y });
        x += separator;
      }
    });
    const base = `${JSON.stringify(id)}-path`;
    return {
      geometry: [
        plainLabels(base, past, theme.muted, "start"),
        plainLabels(`${base}-current`, current, theme.text, "start"),
      ].filter((geometry) => geometry.count > 0),
      height,
      crumbs,
    };
  }

  /**
   * What the node keyed `key` (its names from the top) groups by: each
   * level's field at its name, for trees of a path; none a condition says
   * for trees of node and parent fields, whose subtrees no field names.
   */
  groupsOf(key: string): readonly ProvenanceGroup[] | undefined {
    const { path } = this.encoding as { path?: readonly string[] };
    // null: the node of rows missing a level's value, which groups them by it.
    const names = (JSON.parse(key) as (string | null)[]).slice(1);
    if (!path || names.length === 0 || names.length > path.length) return undefined;
    return names.map((name, i) => ({ field: path[i]!, value: name }));
  }

  /**
   * The rows of the node of `view` keyed `key` stands for: its own and every
   * node's under it, of the view's rows; undefined for a key of no node.
   * `hold` counts them as they are read.
   */
  rowsOf(id: string | number, view: TreeView, key: string, hold?: HoldRows): number[] | undefined {
    const node = this.nodeOf(id, view, key);
    if (node < 0) return undefined;
    const whole = this.view(undefined, view.keep);
    const under = underNode(whole.tree, view.nodes?.[node] ?? node);
    const { nodeOfRow } = whole.tree;
    const rows: number[] = [];
    eachRow(view, nodeOfRow.length, (row) => {
      if (nodeOfRow[row]! < 0 || !under[nodeOfRow[row]!]) return;
      hold?.(1);
      rows.push(row);
    });
    return rows;
  }

  /**
   * The one row the node of `view` keyed `key` stands for, of its own and
   * every node's under it, of the view's rows, or with `field` one whose
   * value of it they all share (see `SoleRows.of`); undefined for a key of
   * no node.
   */
  soleRow(
    id: string | number,
    view: TreeView,
    key: string,
    field: string | undefined,
  ): number | undefined {
    const node = this.nodeOf(id, view, key);
    return node < 0 ? undefined : this.soleRowOf(view, node, field);
  }

  /** The one row node `node` of `view` stands for, or shares its value of `field` with (see `soleRow`). */
  soleRowOf(view: TreeView, node: number, field: string | undefined): number | undefined {
    let soles = this.#soles.get(view);
    if (!soles) {
      const { tree } = this.view(undefined, view.keep);
      const { nodeOfRow } = tree;
      soles = new SoleRows(tree.size, this.table, (add, found) => {
        eachRow(view, nodeOfRow.length, (row) => {
          if (nodeOfRow[row]! >= 0) add(nodeOfRow[row]!, row);
        });
        // Children come after their parents in `order`: each passes its rows up once complete.
        for (let at = tree.size - 1; at > 0; at--) {
          const child = tree.order[at]!;
          add(tree.parent[child]!, found[child]!);
        }
      });
      this.#soles.set(view, soles);
    }
    return soles.of(view.nodes?.[node] ?? node, field);
  }

  /**
   * For each node of `view`, how many of its rows (its own and under it)
   * `selected` holds, how many it has, and the selected rows' total, as
   * `values` totals the node's: a node is drawn with that share of it
   * selected, and dimmed when none of its rows is. Rows of the color groups
   * `off` hides count for nothing, and shares are of `shown`, the totals
   * without them.
   */
  selectedOf(
    view: TreeView,
    selected: Uint8Array,
    off: Uint8Array | undefined,
    shown: Float64Array,
    covered?: RowsCoverage,
    membership?: Membership,
    owner?: object,
  ): Held {
    const channel = covered?.channel ?? membership?.channel;
    // Views are kept while what they are of is the same; with colors hidden,
    // which leave out their rows, counted again.
    if (off) return { ...this.#count(view, selected, off, covered), of: shown, channel };
    // Of the whole table's nodes; facet panels' are counted by a pass (selected-counts.ts).
    const followed =
      covered || view.rows ? undefined : this.#following.of(owner, selected, membership);
    if (followed) return this.#followed(view, selected, followed);
    return this.#held.get(selected, view, () => ({
      ...this.#count(view, selected, undefined, covered),
      of: view.values,
      channel,
    }));
  }

  /**
   * `selectedOf` of a store's selection, its leaves' counts following its
   * changes (selected-counts.ts) and passed up to their ancestors.
   */
  #followed(view: TreeView, selected: Uint8Array, { membership, followers }: Followed): Held {
    const { tree } = this.view(undefined, view.keep);
    const { nodeOfRow } = tree;
    const weights = this.#weights();
    const items = followers.countedRows(
      tree,
      this.table.version,
      tree.size,
      (visit) =>
        eachRow(view, nodeOfRow.length, (row) => {
          const node = nodeOfRow[row]!;
          if (node >= 0) visit(node, row);
        }),
      // As totals weigh rows: one without a weight adds nothing.
      weights && ((position) => addedWeight(weights[position]!)),
    );
    const counts = followers.selectedCounts(items, membership, selected);
    const rows = Int32Array.from(followers.wholeOf(items, this.table.length).rows);
    return {
      ...totalled(tree, view.nodes, Int32Array.from(counts.rows), rows, counts.weights.slice()),
      of: view.values,
      measured: true,
      channel: membership.channel,
    };
  }

  /** What `held` says of node `node` for inspection (`LayoutItem.coverage`); undefined without a store channel's. */
  coverageOf(held: Held | undefined, node: number): InspectedCoverage | undefined {
    if (!held) return undefined;
    const field = this.#value;
    return heldCoverage(
      held,
      held.hits[node]!,
      held.rows[node]!,
      field === undefined ? undefined : { field, held: held.values[node]!, of: held.of[node]! },
    );
  }

  /** What `selected` holds of each node of `view`, the rows of the color groups `off` hides left out. */
  #count(
    view: TreeView,
    selected: Uint8Array,
    off: Uint8Array | undefined,
    covered: RowsCoverage | undefined,
  ): Omit<Held, "of"> {
    const measured = !covered || covered.measured(this.#value);
    const { tree, group } = this.view(undefined, view.keep);
    const { nodeOfRow } = tree;
    const weights = this.#weights();
    const hits = new Int32Array(tree.size);
    const rows = new Int32Array(tree.size);
    const values = new Float64Array(tree.size);
    eachRow(view, nodeOfRow.length, (row) => {
      const node = nodeOfRow[row]!;
      if (node < 0 || (off && group[node]! >= 0 && off[group[node]!])) return;
      // As totals weigh rows: one without a weight adds nothing.
      const weight = weights ? weights[row]! : 1;
      if (covered) {
        // Through lineage: the rows behind the row, and its weight's selected part.
        const field = this.#value;
        rows[node]! += covered.total(row, field);
        hits[node]! += covered.selected(row, field);
        const part = covered.part(row, field);
        if (part !== undefined && addedWeight(weight) === weight)
          values[node]! += field === undefined ? part * weight : part;
        return;
      }
      rows[node]!++;
      if (!selected[row]) return;
      hits[node]!++;
      values[node]! += addedWeight(weight);
    });
    return { ...totalled(tree, view.nodes, hits, rows, values), measured };
  }

  /** The share of a node that the selection `held` describes holds: of its total, or of its rows where a zero is drawn. */
  shareOf(held: Held, node: number): number {
    const total = held.of[node]!;
    if (total > 0) return Math.min(1, held.values[node]! / total);
    return this.draws(total) ? held.hits[node]! / (held.rows[node]! || 1) : 0;
  }

  /** The text an item adds for what a highlighted selection holds of its node. */
  selectedText(
    held: Held | undefined,
    node: number,
    locale: string | undefined,
    text?: ItemText,
  ): string {
    if (!held) return "";
    const value = this.#value;
    return heldText(
      held.hits[node]!,
      held.rows[node]!,
      value === undefined || !held.measured
        ? undefined
        : { field: text?.label(value) ?? value, held: held.values[node]!, of: held.of[node]! },
      (n) => formatNumber(n, locale),
      text?.amount(value),
    );
  }

  /**
   * Keyboard reading of the drawn nodes of `view`: depth first, each node's
   * children in the mark's order (largest first by default), a drilled view's
   * root before them where it is drawn too (`rooted`). The order is worked
   * out when first asked for, and items only one at a time.
   */
  navigation(
    id: string | number,
    view: TreeView,
    shown: Float64Array,
    drawn: (node: number) => boolean,
    itemOf: (node: number) => LayoutItem,
    rooted = false,
  ): Pick<LayoutResult, "count" | "item" | "indexOf"> & {
    /** The node at a place in reading order. */
    node(index: number): number;
  } {
    const { tree } = view;
    let order: Int32Array | undefined;
    let place: Int32Array | undefined;
    const ordered = (): Int32Array => {
      if (order) return order;
      const out: number[] = [];
      const stack = [0];
      let scratch: Uint32Array = new Uint32Array(16);
      while (stack.length > 0) {
        const node = stack.pop()!;
        if (node > 0 || rooted) out.push(node);
        const children = this.byValue
          ? childrenByValue(tree, shown, node, scratch)
          : tree.children.subarray(tree.childStart[node]!, tree.childStart[node + 1]!);
        if (this.byValue && children.length > scratch.length) scratch = children;
        // Pushed last first, so the first (the largest by value) comes off the stack first.
        for (let i = children.length - 1; i >= 0; i--) {
          const child = children[i]!;
          if (this.draws(shown[child]!) && drawn(child)) stack.push(child);
        }
      }
      order = Int32Array.from(out);
      return order;
    };
    return {
      get count() {
        return ordered().length;
      },
      item: (index) => itemOf(ordered()[index]!),
      node: (index) => ordered()[index]!,
      indexOf: (key) => {
        const node = this.nodeOf(id, view, key);
        if (node < 0) return -1;
        if (!place) {
          place = new Int32Array(tree.size).fill(-1);
          ordered().forEach((at, i) => {
            place![at] = i;
          });
        }
        return place[node]!;
      },
    };
  }

  /** The branches drawn by their values in `shown`, largest first, for summaries. */
  largest(branches: readonly Branch[], shown: Float64Array): Branch[] {
    return branches
      .filter(({ node }) => this.draws(shown[node]!))
      .sort((a, b) => shown[b.node]! - shown[a.node]!);
  }

  /** The nodes of `tree` drawn by their values in `shown` with none drawn under them, for summaries. */
  leaves(tree: Hierarchy, shown: Float64Array): number {
    let count = 0;
    for (let node = 1; node < tree.size; node++)
      if (this.draws(shown[node]!) && !hasChildren(tree, shown, node, this.draws)) count++;
    return count;
  }
}

/** Counts of rows left out, none yet. */
function noLosses(): TreeLosses {
  return { outside: 0, atRoot: 0, missing: undefined, negative: undefined };
}

/**
 * What a tree's totals left out (`TreeLosses`), by color group, the last
 * places for nodes of none and for the root: a view keeps these, not a
 * count per node.
 */
type GroupLosses = TreeLosses;

/** `lost` by the color groups of `group` (each node's of `groups`, -1 for none). */
function groupLosses(lost: TreeLosses, group: Int32Array, groups: number): GroupLosses {
  const byGroup = (counts: Uint32Array | undefined) => {
    if (!counts) return undefined;
    const out = new Uint32Array(groups + 2);
    counts.forEach((count, node) => {
      if (count > 0)
        out[node === 0 ? groups + 1 : group[node]! < 0 ? groups : group[node]!]! += count;
    });
    return out;
  };
  return {
    outside: lost.outside,
    atRoot: lost.atRoot,
    missing: byGroup(lost.missing),
    negative: byGroup(lost.negative),
  };
}

/** Calls `each` with every row of the table `view` counts: its rows, or all `length` of them. */
function eachRow(view: TreeView, length: number, each: (row: number) => void): void {
  if (view.rows) for (const row of view.rows) each(row);
  else for (let row = 0; row < length; row++) each(row);
}

/** The node reached from the root down children named `names`, in order; -1 when one is missing. */
function childAlong(tree: Hierarchy, names: readonly (string | null)[]): number {
  let node = 0;
  for (const name of names) {
    let next = -1;
    for (let c = tree.childStart[node]!; c < tree.childStart[node + 1]!; c++) {
      if (tree.names[tree.children[c]!] === name) next = tree.children[c]!;
    }
    if (next < 0) return -1;
    node = next;
  }
  return node;
}

/**
 * The names of the nodes of `tree` at `depth` a mark `draws`, once each:
 * largest total first (`byValue`), or in the order the table first gives
 * them, nodes being made in that order, and a missing value's (null) last.
 */
function groupNames(
  tree: Hierarchy,
  values: Float64Array,
  depth: number,
  byValue: boolean,
  draws: (value: number) => boolean,
): (string | null)[] {
  const totals = new Map<string | null, { total: number; first: number }>();
  for (let node = 1; node < tree.size; node++) {
    if (tree.depth[node] !== depth || !draws(values[node]!)) continue;
    const name = tree.names[node]!;
    const known = totals.get(name);
    if (known) known.total += values[node]!;
    else totals.set(name, { total: values[node]!, first: node });
  }
  const last = (name: string | null) => (!byValue && name === null ? 1 : 0);
  return [...totals]
    .sort(
      ([n, a], [m, b]) =>
        last(n) - last(m) || (byValue ? b.total - a.total : 0) || a.first - b.first,
    )
    .map(([name]) => name);
}

/**
 * Each node's color group (see `TreeView.group`) in a view of the tree
 * whose root is under the path `prefix`: the group its name at the color
 * field's level, `level` in the path, names in `index`.
 */
function groupsOf(
  tree: Hierarchy,
  prefix: readonly (string | null)[],
  level: number,
  index: ReadonlyMap<string | null, number>,
): Int32Array {
  const group = new Int32Array(tree.size).fill(-1);
  // A view drilled below the level is in the group its path names there.
  if (prefix.length > level) group[0] = index.get(prefix[level]!) ?? -1;
  for (let at = 1; at < tree.size; at++) {
    const node = tree.order[at]!;
    const depth = prefix.length + tree.depth[node]!;
    if (depth === level + 1) group[node] = index.get(tree.names[node]!) ?? -1;
    else if (depth > level + 1) group[node] = group[tree.parent[node]!]!;
  }
  return group;
}

/** A sentence's part naming where a drilled tree is: " in Europe / France"; "" for the whole tree. */
export function where(view: TreeView): string {
  return view.prefix.length > 0
    ? ` in ${view.prefix.map((name) => name ?? MISSING_TEXT).join(" / ")}`
    : "";
}

/** "1 group", "2 groups". */
export function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Room for each of several widths within `room`: each its own width, or an
 * equal share of what the narrower ones leave.
 */
export function shares(widths: readonly number[], room: number): number[] {
  const rooms = new Array<number>(widths.length);
  let left = Math.max(0, room);
  let count = widths.length;
  for (const i of [...widths.keys()].sort((a, b) => widths[a]! - widths[b]!)) {
    rooms[i] = Math.min(widths[i]!, left / count--);
    left -= rooms[i]!;
  }
  return rooms;
}

/**
 * What each node of a tree holds of its own, given in `hits`, `rows`, and
 * `values`, with all its descendants hold: of the nodes a part of the tree
 * has (`nodes`), or of every one.
 */
function totalled(
  tree: Hierarchy,
  nodes: Int32Array | undefined,
  hits: Int32Array,
  rows: Int32Array,
  values: Float64Array,
): Pick<Held, "hits" | "rows" | "values"> {
  for (let at = tree.size - 1; at > 0; at--) {
    const node = tree.order[at]!;
    const parent = tree.parent[node]!;
    hits[parent]! += hits[node]!;
    rows[parent]! += rows[node]!;
    values[parent]! += values[node]!;
  }
  if (!nodes) return { hits, rows, values };
  return {
    hits: Int32Array.from(nodes, (node) => hits[node]!),
    rows: Int32Array.from(nodes, (node) => rows[node]!),
    values: Float64Array.from(nodes, (node) => values[node]!),
  };
}
