// Seeded networks for the network benchmarks (run.ts here, and bench:core's
// `networks` area): the same nodes and links for every library. Nodes are
// numbered from 0 and named `n<i>`; links are undirected, without
// self-links or repeated pairs.
//
// - sparse: preferential attachment (Barabási–Albert), each new node linking
//   to one existing node or two in turn, chosen in proportion to their
//   degree: mean degree about 3, a few hubs, one component.
// - dense: a degree-weighted community model: communities of 50 to 200
//   nodes, node weights from a power law (exponent 2.5, at most 50), and
//   links whose first end is drawn by weight and whose second is drawn by
//   weight within the first's community (80%) or anywhere (20%). Mean
//   degree 12, or at 50,000 nodes the 200,000 links Herceg draws at most
//   (mean degree 8).

import { random } from "../datasets.ts";

export type Density = "sparse" | "dense";

export interface Network {
  /** "sparse-10000", "dense-50000". */
  name: string;
  density: Density;
  /** How the links were made, in words. */
  model: string;
  seed: number;
  nodes: number;
  /** Per link, its two ends. */
  source: Int32Array;
  target: Int32Array;
  /** Node names, `n<i>`. */
  names: string[];
  /** 2 x links / nodes. */
  meanDegree: number;
  /** The largest node degree. */
  maxDegree: number;
  components: number;
  /** Nodes without links. */
  isolates: number;
  /** Dense networks: the share of links within a community. */
  within?: number;
  /** FNV-1a of the ordered links, so results name the exact fixture. */
  hash: string;
}

/** Herceg's limit on links (marks/graph.ts `MAX_LINKS`): dense networks stop there. */
export const LINK_LIMIT = 200_000;
const DENSE_DEGREE = 12;
const WITHIN = 0.8;

/** The network of `density` with `nodes` nodes, from `seed`. */
export function network(density: Density, nodes: number, seed = 1): Network {
  const made = density === "sparse" ? attached(nodes, seed) : communities(nodes, seed);
  const { source, target } = made;
  const degree = new Int32Array(nodes);
  for (let link = 0; link < source.length; link++) {
    degree[source[link]!]!++;
    degree[target[link]!]!++;
  }
  let maxDegree = 0;
  let isolates = 0;
  for (const d of degree) {
    maxDegree = Math.max(maxDegree, d);
    if (d === 0) isolates++;
  }
  return {
    name: `${density}-${nodes}`,
    density,
    model:
      density === "sparse"
        ? "preferential attachment, one link and two in turn per new node"
        : `degree-weighted communities of 50-200 nodes, weights power law 2.5 capped at 50, ${WITHIN * 100}% of links drawn within a community`,
    seed,
    nodes,
    source,
    target,
    names: Array.from({ length: nodes }, (_, i) => `n${i}`),
    meanDegree: (2 * source.length) / nodes,
    maxDegree,
    components: componentCount(nodes, source, target),
    isolates,
    ...(made.within !== undefined && { within: made.within }),
    hash: fnv(source, target),
  };
}

/** A network's links, and for communities the share of links within one. */
interface Links {
  source: Int32Array;
  target: Int32Array;
  within?: number;
}

/** Preferential attachment: node i (from 2) links to 1 node when i is even and 2 when odd. */
function attached(nodes: number, seed: number): Links {
  const next = random(seed);
  const links = Math.max(0, nodes - 1) + Math.floor(Math.max(0, nodes - 2) / 2);
  const source = new Int32Array(links);
  const target = new Int32Array(links);
  // Every link's two ends, so a draw from it picks a node in proportion to its degree.
  const ends = new Int32Array(links * 2);
  let count = 0;
  let endCount = 0;
  const link = (a: number, b: number) => {
    source[count] = a;
    target[count++] = b;
    ends[endCount++] = a;
    ends[endCount++] = b;
  };
  if (nodes > 1) link(1, 0);
  for (let node = 2; node < nodes; node++) {
    const m = node % 2 === 0 ? 1 : 2;
    // Drawn from the links made before this node's, so it never draws itself.
    const before = endCount;
    let first = -1;
    for (let k = 0; k < m; k++) {
      let other: number;
      do other = ends[Math.floor(next() * before)]!;
      while (other === first);
      first = other;
      link(node, other);
    }
  }
  return { source: source.subarray(0, count), target: target.subarray(0, count) };
}

/** The degree-weighted community model (see the top of this file). */
function communities(nodes: number, seed: number): Links {
  const next = random(seed);
  const links = Math.min(LINK_LIMIT, Math.round((nodes * DENSE_DEGREE) / 2));
  // Communities of 50 to 200 consecutive nodes: community c is [starts[c], starts[c + 1]).
  const starts = [0];
  while (starts.at(-1)! < nodes)
    starts.push(Math.min(nodes, starts.at(-1)! + 50 + Math.floor(next() * 151)));
  const communityOf = new Int32Array(nodes);
  for (let c = 0; c + 1 < starts.length; c++) communityOf.fill(c, starts[c]!, starts[c + 1]!);
  // Weights w = u^(-1 / 1.5), a power law of exponent 2.5, at most 50; cumulative for drawing.
  const cumulative = new Float64Array(nodes);
  let total = 0;
  for (let node = 0; node < nodes; node++) {
    total += Math.min(50, (1 - next()) ** (-1 / 1.5));
    cumulative[node] = total;
  }
  /** A node in [from, to) drawn in proportion to its weight. */
  const draw = (from: number, to: number) => {
    const below = from > 0 ? cumulative[from - 1]! : 0;
    const at = below + next() * (cumulative[to - 1]! - below);
    let lo = from;
    let hi = to - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cumulative[mid]! < at) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const source = new Int32Array(links);
  const target = new Int32Array(links);
  const pairs = new Set<number>();
  let within = 0;
  let count = 0;
  while (count < links) {
    const a = draw(0, nodes);
    const inside = next() < WITHIN;
    const c = communityOf[a]!;
    const b = inside ? draw(starts[c]!, starts[c + 1]!) : draw(0, nodes);
    if (a === b) continue;
    const key = Math.min(a, b) * nodes + Math.max(a, b);
    if (pairs.has(key)) continue;
    pairs.add(key);
    source[count] = a;
    target[count++] = b;
    if (communityOf[b] === c) within++;
  }
  return { source, target, within: within / links };
}

function componentCount(nodes: number, source: Int32Array, target: Int32Array): number {
  const parent = Int32Array.from({ length: nodes }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  let components = nodes;
  for (let link = 0; link < source.length; link++) {
    const a = root(source[link]!);
    const b = root(target[link]!);
    if (a === b) continue;
    parent[a] = b;
    components--;
  }
  return components;
}

function fnv(source: Int32Array, target: Int32Array): string {
  let h = 2166136261;
  const mix = (value: number) => {
    for (let shift = 0; shift < 32; shift += 8)
      h = Math.imul(h ^ ((value >>> shift) & 0xff), 16777619);
  };
  for (let link = 0; link < source.length; link++) {
    mix(source[link]!);
    mix(target[link]!);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** What results record of a network: everything but its arrays. */
export function describe(network: Network) {
  const { source, names, target: _, ...rest } = network;
  return { ...rest, links: source.length };
}
