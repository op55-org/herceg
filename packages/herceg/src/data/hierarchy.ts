import type { NumericArray } from "./column.ts";
import type { CategoryField, Schema, Table } from "./table.ts";

/**
 * How a table describes a tree. With `id` and `parent`, each row is a node
 * naming its parent (rows without a parent are top-level). With `path`, each
 * row is a leaf at the end of its path of category fields, outermost first;
 * a path may stop early at a missing value, at the root where its first one
 * is, or go on through a node of the level's missing value where it is kept
 * (see `hierarchy`).
 */
export type HierarchyEncoding<S extends Schema = Schema> =
  | { id: CategoryField<S>; parent: CategoryField<S> }
  | { path: readonly CategoryField<S>[] };

/**
 * A tree over a table's rows in packed arrays. Node 0 is a root of its own,
 * whose children are the table's top-level nodes; node i's children are
 * `children[childStart[i]]` to `children[childStart[i + 1] - 1]`, in the
 * order they first appear in the table.
 */
export interface Hierarchy {
  /** Nodes, the root included. */
  readonly size: number;
  /** Parent of each node; -1 for the root. */
  readonly parent: Int32Array;
  /** Depth of each node; the root is 0. */
  readonly depth: Uint32Array;
  /** The deepest node's depth. */
  readonly height: number;
  readonly childStart: Uint32Array;
  readonly children: Uint32Array;
  /** Every node, each after its parent. */
  readonly order: Uint32Array;
  /**
   * Each node's name: its id or path value; "" for the root; null for a
   * node of rows missing their path's value at its level, where kept.
   */
  readonly names: readonly (string | null)[];
  /** The node each row belongs to, 0 for rows ending at the root; -1 for rows outside the tree. */
  readonly nodeOfRow: Int32Array;
}

/**
 * Builds the tree a table describes; throws on duplicate ids, unknown
 * parents, and cycles. With a path, `keep` says per level whether rows
 * missing its value go on through a node of their own there (named null),
 * rather than stopping above it. A row that stops above the first level
 * ends at the root where `rooted`, and is outside the tree elsewhere. A
 * missing id or parent is structure, not a value: `keep` and `rooted` do
 * not apply to them.
 */
export function hierarchy<S extends Schema>(
  table: Table<S>,
  encoding: HierarchyEncoding<S>,
  keep?: readonly boolean[],
  rooted = false,
): Hierarchy {
  const { parent, names, nodeOfRow } =
    "path" in encoding
      ? fromPaths(table, encoding.path, keep, rooted)
      : fromParents(table, encoding);
  return link(parent, names, nodeOfRow);
}

function fromParents<S extends Schema>(
  table: Table<S>,
  encoding: { id: CategoryField<S>; parent: CategoryField<S> },
) {
  const ids = table.categories(encoding.id);
  const parents = table.categories(encoding.parent);
  const n = table.length;
  // Node of each id code, so parents resolve by name in either column.
  const nodeOfId = new Map<string, number>();
  const names = [""];
  const nodeOfRow = new Int32Array(n).fill(-1);
  for (let row = 0; row < n; row++) {
    const code = ids.codes[row]!;
    if (code < 0) continue;
    const id = ids.dictionary[code]!;
    if (nodeOfId.has(id)) throw new Error(`hierarchy: the id "${id}" appears twice`);
    nodeOfId.set(id, names.length);
    nodeOfRow[row] = names.length;
    names.push(id);
  }
  const parent = new Int32Array(names.length);
  parent[0] = -1;
  for (let row = 0; row < n; row++) {
    const node = nodeOfRow[row]!;
    if (node < 0) continue;
    const code = parents.codes[row]!;
    if (code < 0) continue;
    const name = parents.dictionary[code]!;
    const of = nodeOfId.get(name);
    if (of === undefined) {
      throw new Error(
        `hierarchy: "${names[node]}" has the parent "${name}", which no row has as its id`,
      );
    }
    parent[node] = of;
  }
  return { parent, names, nodeOfRow };
}

function fromPaths<S extends Schema>(
  table: Table<S>,
  path: readonly CategoryField<S>[],
  keep: readonly boolean[] | undefined,
  rooted: boolean,
) {
  if (path.length === 0) throw new Error("hierarchy: a path needs at least one field");
  const levels = path.map((field) => table.categories(field));
  const n = table.length;
  const names: (string | null)[] = [""];
  const parents = [-1];
  // A node's child per name, keyed by parent node and the name's code: the
  // parent's depth decides which level's dictionary the code is from. A
  // kept missing value is coded past its level's dictionary, within the stride.
  const stride = Math.max(...levels.map((level) => level.dictionary.length)) + 1;
  const childOf = new Map<number, number>();
  const nodeOfRow = new Int32Array(n).fill(-1);
  for (let row = 0; row < n; row++) {
    let node = 0;
    for (let at = 0; at < levels.length; at++) {
      const level = levels[at]!;
      let code = level.codes[row]!;
      if (code < 0) {
        if (!keep?.[at]) break;
        code = level.dictionary.length;
      }
      const key = node * stride + code;
      let child = childOf.get(key);
      if (child === undefined) {
        child = names.length;
        childOf.set(key, child);
        names.push(level.dictionary[code] ?? null);
        parents.push(node);
      }
      node = child;
    }
    if (node > 0 || rooted) nodeOfRow[row] = node;
  }
  return { parent: Int32Array.from(parents), names, nodeOfRow };
}

/** Child lists, depths, and a parents-first order from the parent array. */
function link(
  parent: Int32Array,
  names: readonly (string | null)[],
  nodeOfRow: Int32Array,
): Hierarchy {
  const size = parent.length;
  const childStart = new Uint32Array(size + 1);
  for (let i = 1; i < size; i++) childStart[parent[i]! + 1]!++;
  for (let i = 0; i < size; i++) childStart[i + 1]! += childStart[i]!;
  const children = new Uint32Array(Math.max(0, size - 1));
  const next = childStart.slice(0, size);
  for (let i = 1; i < size; i++) children[next[parent[i]!]!++] = i;
  // A missing value's node (named null) follows its siblings, as a missing
  // category follows the others; a parent has at most one.
  if (names.includes(null))
    for (let node = 0; node < size; node++) {
      const siblings = children.subarray(childStart[node]!, childStart[node + 1]!);
      const at = siblings.findIndex((child) => names[child] === null);
      if (at < 0 || at === siblings.length - 1) continue;
      const missing = siblings[at]!;
      siblings.copyWithin(at, at + 1);
      siblings[siblings.length - 1] = missing;
    }
  // Breadth first from the root: nodes on a cycle are never reached.
  const order = new Uint32Array(size);
  const depth = new Uint32Array(size);
  let reached = 1;
  let height = 0;
  for (let at = 0; at < reached; at++) {
    const node = order[at]!;
    for (let c = childStart[node]!; c < childStart[node + 1]!; c++) {
      const child = children[c]!;
      depth[child] = depth[node]! + 1;
      if (depth[child]! > height) height = depth[child]!;
      order[reached++] = child;
    }
  }
  if (reached < size) {
    const seen = new Uint8Array(size);
    for (let at = 0; at < reached; at++) seen[order[at]!] = 1;
    throw new Error(`hierarchy: "${names[seen.indexOf(0)]}" is its own ancestor`);
  }
  return { size, parent, depth, height, childStart, children, order, names, nodeOfRow };
}

/**
 * Rows a tree's totals leave out (see `subtreeValues`): rows outside the
 * tree, and per node, rows of a missing (or infinite) weight and of a
 * negative one; a node's array is made with its first such row. `atRoot`
 * counts the rows ending at the root, which its total holds and no other
 * node's does.
 */
export interface TreeLosses {
  outside: number;
  atRoot: number;
  missing: Uint32Array | undefined;
  negative: Uint32Array | undefined;
}

/** `total` and `more`, each NaN where no row counts in it: NaN where none does in either. */
export function plus(total: number, more: number): number {
  return Number.isNaN(more) ? total : (total || 0) + more;
}

/** A row's weight as a tree's totals add it: none for a missing, infinite, or negative one. */
export function addedWeight(weight: number): number {
  return weight >= 0 && weight < Number.POSITIVE_INFINITY ? weight : 0;
}

/**
 * The total weight under each node: the sum of `weights` over the rows of
 * the node and its descendants, or the number of those rows without
 * weights; of `rows` only, when given. Missing, infinite, and negative
 * weights add nothing, and with `lost` are counted there, as are rows
 * outside the tree; totals too large for a double are refused. A node none
 * of whose rows count has `none`: 0, or NaN to tell it from a total of zero.
 */
export function subtreeValues(
  tree: Hierarchy,
  weights?: NumericArray,
  rows?: Uint32Array,
  lost?: TreeLosses,
  none = 0,
): Float64Array {
  const values = ownValues(tree, weights, rows, lost, none);
  for (let at = tree.size - 1; at > 0; at--) {
    const node = tree.order[at]!;
    const parent = tree.parent[node]!;
    values[parent] = plus(values[parent]!, values[node]!);
  }
  if (values[0] === Number.POSITIVE_INFINITY) {
    throw new RangeError("hierarchy: the weights add up to more than a double holds");
  }
  return values;
}

/** The weight of each node's own rows, those ending there, as `subtreeValues` totals them. */
export function ownValues(
  tree: Hierarchy,
  weights?: NumericArray,
  rows?: Uint32Array,
  lost?: TreeLosses,
  none = 0,
): Float64Array {
  const values = new Float64Array(tree.size).fill(none);
  const nodes = tree.nodeOfRow;
  const count = rows ? rows.length : nodes.length;
  for (let k = 0; k < count; k++) {
    const row = rows ? rows[k]! : k;
    const node = nodes[row]!;
    if (node < 0) {
      if (lost) lost.outside++;
      continue;
    }
    if (node === 0 && lost) lost.atRoot++;
    const weight = weights ? weights[row]! : 1;
    if (!(weight >= 0 && weight < Number.POSITIVE_INFINITY)) {
      if (lost && (!(weight < 0) || weight === Number.NEGATIVE_INFINITY)) {
        lost.missing ??= new Uint32Array(tree.size);
        lost.missing[node]!++;
      } else if (lost) {
        lost.negative ??= new Uint32Array(tree.size);
        lost.negative[node]!++;
      }
      continue;
    }
    values[node] = plus(values[node]!, weight);
  }
  return values;
}

/** Some nodes of a tree as a tree of its own, which maps no rows (`nodeOfRow` is empty). */
export interface HierarchyPart {
  tree: Hierarchy;
  values: Float64Array;
  /** Each node of the whole tree's node here, or -1. */
  index: Int32Array;
  /** Each node here's node of the whole tree. */
  nodes: Int32Array;
}

/** The nodes `kept` of `tree`, their root first, with their values; `index` holds their places there. */
function partOf(
  tree: Hierarchy,
  values: Float64Array,
  kept: readonly number[],
  index: Int32Array,
): HierarchyPart {
  const parent = Int32Array.from(kept, (node, i) => (i === 0 ? -1 : index[tree.parent[node]!]!));
  const names = kept.map((node) => tree.names[node]!);
  return {
    tree: link(parent, names, new Int32Array(0)),
    values: Float64Array.from(kept, (node) => values[node]!),
    index,
    nodes: Int32Array.from(kept),
  };
}

/**
 * The part of `tree` that `draws` its value in `values`: the root and every
 * node whose value does (so do its ancestors', values being subtree totals),
 * its nodes and their children in `tree`'s order.
 */
export function pruneHierarchy(
  tree: Hierarchy,
  values: Float64Array,
  draws: (value: number) => boolean,
): HierarchyPart {
  const index = new Int32Array(tree.size).fill(-1);
  const kept = [0];
  index[0] = 0;
  for (let node = 1; node < tree.size; node++) {
    if (!draws(values[node]!)) continue;
    index[node] = kept.length;
    kept.push(node);
  }
  return partOf(tree, values, kept, index);
}

/** The subtree under `root`, its nodes and their children in `tree`'s order. */
export function subtreeOf(tree: Hierarchy, values: Float64Array, root: number): HierarchyPart {
  const index = new Int32Array(tree.size).fill(-1);
  const kept = [root];
  index[root] = 0;
  // Parents come before their children in `order`.
  for (let at = 0; at < tree.size; at++) {
    const node = tree.order[at]!;
    if (node === root || node === 0 || index[tree.parent[node]!]! < 0) continue;
    index[node] = kept.length;
    kept.push(node);
  }
  return partOf(tree, values, kept, index);
}

/** Whether each node of `tree` is `root` or under it, 1 or 0. */
export function underNode(tree: Hierarchy, root: number): Uint8Array {
  const under = new Uint8Array(tree.size);
  under[root] = 1;
  for (let at = 0; at < tree.size; at++) {
    const node = tree.order[at]!;
    if (node > 0 && under[tree.parent[node]!]) under[node] = 1;
  }
  return under;
}

/** Names from the outermost ancestor down to `node`, for labels and tooltips (null: a missing value's node). */
export function pathOf(tree: Hierarchy, node: number): (string | null)[] {
  const names: (string | null)[] = [];
  for (let at = node; at > 0; at = tree.parent[at]!) names.push(tree.names[at]!);
  return names.reverse();
}

/**
 * A node's children, largest value first (ties in table order, NaN as 0), in `scratch`
 * when it is long enough; the tree's own child list is not reordered.
 */
export function childrenByValue(
  tree: Hierarchy,
  values: Float64Array,
  node: number,
  scratch: Uint32Array,
): Uint32Array {
  const from = tree.childStart[node]!;
  const to = tree.childStart[node + 1]!;
  const out =
    scratch.length >= to - from ? scratch.subarray(0, to - from) : new Uint32Array(to - from);
  out.set(tree.children.subarray(from, to));
  return out.sort((a, b) => (values[b]! || 0) - (values[a]! || 0) || a - b);
}
