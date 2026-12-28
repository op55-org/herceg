import { expect, it } from "vitest";
import { NodeTree, orderHalves } from "../../src/layout/repulsion.ts";

/** Pushes on each node by all the others, summed pair by pair. */
function exact(positions: Float64Array): Float64Array {
  const pushes = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i += 2)
    for (let j = 0; j < positions.length; j += 2) {
      const x = positions[j]! - positions[i]!;
      const y = positions[j + 1]! - positions[i + 1]!;
      const l = x * x + y * y;
      if (l === 0) continue;
      pushes[i]! += x / (l < 1 ? Math.sqrt(l) : l);
      pushes[i + 1]! += y / (l < 1 ? Math.sqrt(l) : l);
    }
  return pushes;
}

it("sums the pushes between clustered nodes closely, in one tree or two, however it pauses", () => {
  // Clusters of 100 of very different sizes.
  let seed = 3;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const n = 2000;
  const positions = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    const cluster = Math.floor(i / 100);
    const size = 3 * 1.4 ** cluster;
    positions[i * 2] = 400 * (cluster % 5) + size * random();
    positions[i * 2 + 1] = 400 * Math.floor(cluster / 5) + size * random();
  }
  const pushes = exact(positions);
  const off = (sums: Float64Array) => {
    let [error, size] = [0, 0];
    for (let i = 0; i < sums.length; i++) {
      error += (sums[i]! - pushes[i]!) ** 2;
      size += pushes[i]! ** 2;
    }
    return Math.sqrt(error / size);
  };
  const jiggle = () => 1e-7;
  const all = Int32Array.from({ length: n }, (_, node) => node);
  const read = (into: Float64Array, tree: NodeTree) => {
    tree.nodes.forEach((node, i) => {
      into[node * 2] = tree.pushX[i]!;
      into[node * 2 + 1] = tree.pushY[i]!;
    });
    return into;
  };
  const whole = new NodeTree(all);
  whole.build(positions);
  expect(whole.pushApart(whole, jiggle, Number.POSITIVE_INFINITY)).toBe(true);
  whole.settle();
  const once = read(new Float64Array(n * 2), whole);
  expect(off(once)).toBeLessThan(0.02);

  const paused = new NodeTree(all);
  paused.build(positions);
  while (!paused.pushApart(paused, jiggle, 7));
  paused.settle();
  expect(read(new Float64Array(n * 2), paused)).toEqual(once);

  // Every third node in a tree of its own, pushed by the rest too.
  const [some, others] = [0, 1].map(
    (rest) => new NodeTree(all.filter((node) => (node % 3 === 0 ? 0 : 1) === rest)),
  ) as [NodeTree, NodeTree];
  some.build(positions);
  others.build(positions);
  some.pushApart(some, jiggle, Number.POSITIVE_INFINITY);
  some.pushApart(others, jiggle, Number.POSITIVE_INFINITY);
  others.pushApart(others, jiggle, Number.POSITIVE_INFINITY);
  some.settle();
  others.settle();
  expect(off(read(read(new Float64Array(n * 2), some), others))).toBeLessThan(0.02);
});

it("parts thousands of nodes at one place without comparing every pair", () => {
  // Leaves of a star all start at one place.
  const n = 4096;
  const tree = new NodeTree(Int32Array.from({ length: n }, (_, node) => node));
  tree.build(new Float64Array(n * 2));
  let calls = 1;
  while (!tree.pushApart(tree, () => 1e-7, 1)) calls++;
  expect(calls).toBeLessThan(n);
  tree.settle();
  expect(new Set(tree.pushX).size).toBeGreaterThan(n / 8);
});

it("halves a cell in work that grows with its nodes, whatever their order", () => {
  const n = 5000;
  const orders: Record<string, (i: number) => number> = {
    // Each pass finds the next smallest value in the middle.
    "smallest in the middle": (i) => (i < n / 2 ? i + 1 : i === n / 2 ? 0 : i),
    rising: (i) => i,
    falling: (i) => n - i,
    "rising, then falling": (i) => Math.min(i, n - i),
    "all alike": () => 1,
    "two values": (i) => i % 2,
    "ever wider apart": (i) => 1.1 ** (n - i),
  };
  for (const [order, at] of Object.entries(orders)) {
    const values = Float64Array.from({ length: n }, (_, i) => at(i));
    let reads = 0;
    const counted = new Proxy(values, {
      get: (target, key) => {
        reads++;
        return target[key as unknown as number];
      },
      set: (target, key, value) => {
        target[key as unknown as number] = value;
        return true;
      },
    });
    const nodes = Int32Array.from({ length: n }, (_, i) => i);
    orderHalves(counted, new Float64Array(n), nodes, 0, n);
    expect(reads / n, order).toBeLessThan(12);
    const [first, second] = [values.slice(0, n / 2), values.slice(n / 2)];
    expect(Math.max(...first), order).toBeLessThanOrEqual(Math.min(...second));
    expect(Array.from(nodes, at), order).toEqual([...values]);
  }
});
