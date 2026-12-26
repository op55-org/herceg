// Data at the sizes the GPU draws from, for its proofs with WebGL2 and without.

import { type Table, table } from "../../../src/data/table.ts";
import { GPU_WORK, graph } from "../../../src/marks/graph.ts";
import type { ChartMark } from "../../../src/marks/mark.ts";

/** `n` rows of x, y, and z along a spiral. */
export function spiral(n: number): Table {
  const i = Float64Array.from({ length: n }, (_, k) => k);
  return table({
    x: i.map((k) => Math.cos(k / 500) * (1 + k / n)),
    y: i.map((k) => Math.sin(k / 500) * (1 + k / n)),
    z: i.map((k) => k / n),
  }) as unknown as Table;
}

/** Chains of the GPU painter's threshold: n² nodes and n(n - 1) links, each a twentieth. */
const CHAINS = Math.ceil(Math.sqrt(GPU_WORK / 1.05));

/** `n` chains of `n` nodes, in layers: a grid of nodes apart, so their color shows. */
export function chains(n = CHAINS): ChartMark {
  const source: string[] = [];
  const target: string[] = [];
  for (let c = 0; c < n; c++)
    for (let k = 0; k + 1 < n; k++) {
      source.push(`n${c}-${k}`);
      target.push(`n${c}-${k + 1}`);
    }
  return graph(table({ source, target }), {
    source: "source",
    target: "target",
    layout: "layered",
    labels: false,
  }) as ChartMark;
}
