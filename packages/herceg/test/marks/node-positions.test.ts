import { expect, it } from "vitest";
import { type LayoutNetwork, NodePositions, pairKey } from "../../src/marks/node-positions.ts";

/** A chain of nodes, its links in the order given. */
function chain(count: number, order: readonly number[]): LayoutNetwork {
  const names = Array.from({ length: count }, (_, i) => `n${i}`);
  const keys = { stride: count, directed: false };
  return {
    ...keys,
    names,
    nodeOf: new Map(names.map((name, i) => [name, i])),
    source: Int32Array.from(order),
    target: Int32Array.from(order, (i) => i + 1),
    strength: undefined,
    group: new Int32Array(count).fill(-1),
    ways: new Uint8Array(order.length).fill(1),
    linkOf: new Map(order.map((i, link) => [pairKey(keys, i, i + 1), link])),
  };
}

it("goes on with a layout as long as it had left when only its links' order changes", () => {
  const count = 200;
  const order = Array.from({ length: count - 1 }, (_, i) => i);
  /** Frames of one step each until the layout is done, the links turned around every so many. */
  const frames = (every: number) => {
    const positions = new NodePositions(0);
    let taken = 0;
    do {
      if (every && taken % every === every - 1) order.reverse();
      const clock = { deadline: Number.NEGATIVE_INFINITY, animate: true, now: taken };
      positions.update(chain(count, order), { type: "force", settle: true }, new Map(), clock);
      taken++;
    } while (positions.pending && taken < 1000);
    return taken;
  };
  const whole = frames(0);
  expect(whole).toBeGreaterThan(100);
  expect(frames(20)).toBeLessThan(whole + 20);
});
