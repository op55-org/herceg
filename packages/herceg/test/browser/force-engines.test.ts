import { expect, it } from "vitest";
import { layoutForce, separate } from "../../src/layout/force.ts";
import { type LayoutNetwork, NodePositions, pairKey } from "../../src/marks/node-positions.ts";

/** Every bit of every place as one number: a layout changed on purpose changes it. */
function hashOf(positions: Float64Array): number {
  let hash = 2166136261;
  for (const byte of new Uint8Array(positions.buffer)) hash = Math.imul(hash ^ byte, 16777619);
  return hash >>> 0;
}

/** A ring and a regular tree, whose places hang on the last digit, and a random tree: 401 nodes. */
function links(): [number, number][] {
  const links: [number, number][] = [];
  for (let i = 0; i < 80; i++) links.push([i, (i + 1) % 80]);
  for (let i = 1; i < 121; i++) links.push([80 + Math.floor((i - 1) / 3), 80 + i]);
  let seed = 7;
  for (let i = 1; i < 200; i++) {
    seed = (seed * 16807) % 2147483647;
    links.push([201 + (seed % i), 201 + i]);
  }
  return links;
}

function networkOf(nodes: number, links: readonly (readonly [number, number])[]): LayoutNetwork {
  const names = Array.from({ length: nodes }, (_, i) => `n${i}`);
  const keys = { stride: nodes, directed: false };
  return {
    ...keys,
    names,
    nodeOf: new Map(names.map((name, i) => [name, i])),
    source: Int32Array.from(links, ([s]) => s),
    target: Int32Array.from(links, ([, t]) => t),
    strength: undefined,
    group: new Int32Array(nodes).fill(-1),
    ways: new Uint8Array(links.length).fill(1),
    linkOf: new Map(links.map(([s, t], link) => [pairKey(keys, s, t), link])),
  };
}

it("lays a network out to the same places in every browser", () => {
  const { source, target } = networkOf(401, links());
  expect(hashOf(layoutForce({ nodes: 401, source, target }))).toBe(2732026490);
});

it("places appended nodes, and parts those at one place, alike in every browser", () => {
  const positions = new NodePositions(0);
  const place = (network: LayoutNetwork) => {
    positions.update(network, { type: "force", settle: true }, new Map(), undefined);
    return Float64Array.from(positions.shown!);
  };
  place(networkOf(401, links()));
  // Two nodes linked to what was there, and four apart from it.
  const added = [
    [5, 401],
    [300, 402],
    [403, 404],
    [404, 405],
    [405, 406],
  ] as const;
  expect(hashOf(place(networkOf(407, [...links(), ...added])))).toBe(1470182512);

  const crowd = new Float64Array(40).fill(50);
  separate(crowd, new Float64Array(20).fill(4), { x: 0, y: 0, width: 100, height: 100 }, 1);
  expect(hashOf(crowd)).toBe(2088722334);
});
