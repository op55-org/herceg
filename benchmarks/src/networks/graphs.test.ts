import { describe, expect, it } from "vitest";
import { LINK_LIMIT, network } from "./graphs.ts";

describe("benchmark networks", () => {
  it("makes the same links from the same seed, and others from another", () => {
    expect(network("sparse", 2000).hash).toBe(network("sparse", 2000).hash);
    expect(network("dense", 2000).hash).toBe(network("dense", 2000).hash);
    expect(network("dense", 2000, 2).hash).not.toBe(network("dense", 2000).hash);
  });

  it("links distinct nodes once each", () => {
    for (const density of ["sparse", "dense"] as const) {
      const { nodes, source, target } = network(density, 3000);
      const pairs = new Set<number>();
      for (let link = 0; link < source.length; link++) {
        const [a, b] = [source[link]!, target[link]!];
        expect(a).not.toBe(b);
        expect(Math.max(a, b)).toBeLessThan(nodes);
        pairs.add(Math.min(a, b) * nodes + Math.max(a, b));
      }
      expect(pairs.size).toBe(source.length);
    }
  });

  it("gives sparse networks hubs and mean degree 3, dense ones 12, up to the link limit", () => {
    const sparse = network("sparse", 10_000);
    expect(sparse.meanDegree).toBeCloseTo(3, 1);
    expect(sparse.components).toBe(1);
    expect(sparse.maxDegree).toBeGreaterThan(100);
    const dense = network("dense", 10_000);
    expect(dense.meanDegree).toBe(12);
    expect(dense.within).toBeGreaterThan(0.7);
    expect(network("dense", 50_000).source.length).toBe(LINK_LIMIT);
  });
});
