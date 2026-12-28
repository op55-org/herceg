import { childrenByValue, type Hierarchy } from "../data/hierarchy.ts";

/** Where a tree drawn as branches puts its nodes: in rows across it and levels along it. */
export interface TreeLayout {
  /** The nodes at each depth, the root's first, in the order of their rows. */
  readonly levels: readonly (readonly number[])[];
  /** How many rows it takes: one for each node drawn without children. */
  readonly rows: number;
  /** Per node, the middle of its row, in rows; a parent's is midway between its first and last child's. */
  readonly row: Float64Array;
  /**
   * Per node, how many rows about `row` are its own, half to either side:
   * a leaf's one, and a parent's half way to the nodes next to it in its
   * level, or to a leaf of a level before, whose name runs past it.
   */
  readonly room: Float64Array;
  /** 1 for each node drawn with children. */
  readonly parents: Uint8Array;
}

/**
 * Lays out the nodes of `tree` with a value in `values` (zero is one, NaN
 * is none), at most `levels` deep, siblings largest first when `byValue`
 * (else in table order).
 */
export function layoutTree(
  tree: Hierarchy,
  values: Float64Array,
  byValue: boolean,
  levels: number,
): TreeLayout {
  const byDepth: number[][] = [];
  const parents = new Uint8Array(tree.size);
  // Depth first, siblings in order, so that leaves take the rows in turn.
  const order: number[] = [];
  const stack = values[0]! >= 0 ? [0] : [];
  let scratch: Uint32Array = new Uint32Array(16);
  while (stack.length > 0) {
    const node = stack.pop()!;
    const depth = tree.depth[node]!;
    order.push(node);
    if (byDepth[depth]) byDepth[depth].push(node);
    else byDepth[depth] = [node];
    if (depth >= levels) continue;
    const children = byValue
      ? childrenByValue(tree, values, node, scratch)
      : tree.children.subarray(tree.childStart[node]!, tree.childStart[node + 1]!);
    if (byValue && children.length > scratch.length) scratch = children;
    for (let i = children.length - 1; i >= 0; i--)
      if (values[children[i]!]! >= 0) {
        stack.push(children[i]!);
        parents[node] = 1;
      }
  }
  let rows = 0;
  const row = new Float64Array(tree.size);
  for (const node of order) if (!parents[node]) row[node] = rows++ + 0.5;
  // From the last node back, each hands its parent its place: a first
  // child's comes last, and stays.
  const first = new Int32Array(tree.size).fill(-1);
  const last = new Int32Array(tree.size).fill(-1);
  for (let at = order.length - 1; at >= 0; at--) {
    const node = order[at]!;
    if (parents[node]) row[node] = (row[first[node]!]! + row[last[node]!]!) / 2;
    const parent = tree.parent[node]!;
    if (parent < 0) continue;
    first[parent] = node;
    if (last[parent]! < 0) last[parent] = node;
  }
  // The node next to each is the sibling next to it, or the nearest child
  // of the one next to its parent, or that one itself, a leaf.
  const room = new Float64Array(tree.size).fill(1);
  const halve = (side: 1 | -1, nearest: Int32Array) => {
    const beside = new Int32Array(tree.size).fill(-1);
    // The last sibling seen under each parent.
    const seen = new Int32Array(tree.size).fill(-1);
    for (let k = 0; k < byDepth.length; k++) {
      const nodes = byDepth[k]!;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[side > 0 ? nodes.length - 1 - i : i]!;
        const parent = tree.parent[node]!;
        if (parent >= 0) {
          const by = beside[parent]!;
          beside[node] =
            seen[parent]! >= 0 ? seen[parent]! : by >= 0 && parents[by] ? nearest[by]! : by;
          seen[parent] = node;
        }
        if (!parents[node]) continue;
        const next = beside[node]!;
        const half =
          next >= 0
            ? Math.abs(row[next]! - row[node]!) / 2
            : side > 0
              ? rows - row[node]!
              : row[node]!;
        room[node] = side > 0 ? Math.min(room[node]!, 2 * half) : 2 * half;
      }
    }
  };
  halve(-1, last);
  halve(1, first);
  return { levels: byDepth, rows, row, room, parents };
}
