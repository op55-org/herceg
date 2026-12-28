// Networks of 1,000, 10,000, and 50,000 nodes, sparse and dense (the
// network benchmark's graphs, benchmarks/src/networks/graphs.ts): the force
// layout's steps, the first pick of a network drawn (which builds its hit
// grids), and the memory each part keeps. The browser suite
// (`npm run bench:networks`) measures the same networks laid out over
// frames, hovered, and panned.

import { type Network, network } from "../../../../benchmarks/src/networks/graphs.ts";
import { encodedCategory } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { ForceSimulation } from "../../src/layout/force.ts";
import { estimateText } from "../../src/layout/text.ts";
import { graph } from "../../src/marks/graph.ts";
import { NodePositions } from "../../src/marks/node-positions.ts";
import { ChartModel } from "../../src/model/model.ts";
import type { PointGeometry } from "../../src/scene/scene.ts";

const SIZES = [1000, 10_000, 50_000];
const gc = () => (globalThis as { gc?: () => void }).gc?.();

/**
 * Array buffers and heap in use after collecting garbage, bytes. Freed
 * backing stores leave the count a little after a collection, so it
 * collects again after a pause.
 */
async function memory() {
  for (let i = 0; i < 3; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const { arrayBuffers, heapUsed } = process.memoryUsage();
  return { arrayBuffers, heapUsed };
}

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(2)} MB`;
const ms = (value: number) => `${value.toFixed(value < 10 ? 2 : 0)} ms`;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/**
 * The layout's steps as a chart runs them between frames: one step per
 * call with a deadline already past (pivot MDS a slice at a time, a tick's
 * repulsion 16,384 pairs of cells at a time, springs and moves, and the final
 * packing), the longest named by what it ran. The total is an
 * uninterrupted run, timed apart from the stepped one.
 */
function steps(g: Network, runs: number) {
  const graphOf = () => ({ nodes: g.nodes, source: g.source, target: g.target });
  const totals: number[] = [];
  for (let run = 0; run < runs; run++) {
    const start = performance.now();
    new ForceSimulation(graphOf()).run();
    totals.push(performance.now() - start);
  }
  const simulation = new ForceSimulation(graphOf());
  let count = 0;
  let longest = 0;
  let longestKind = "";
  const durations: number[] = [];
  while (!simulation.done) {
    const [started, ticked] = [simulation.started, simulation.ticked];
    const start = performance.now();
    simulation.run(Number.NEGATIVE_INFINITY);
    const took = performance.now() - start;
    durations.push(took);
    count++;
    if (took > longest) {
      longest = took;
      longestKind = !started
        ? "pivot MDS"
        : simulation.done
          ? "the last tick and packing"
          : simulation.ticked > ticked
            ? "a tick's springs and moves"
            : "repulsion of 16,384 pairs of cells";
    }
  }
  // The stepped run is a total too: its looks at the clock cost microseconds.
  totals.push(durations.reduce((sum, took) => sum + took, 0));
  return {
    total: median(totals),
    totals,
    steps: count,
    ticks: simulation.ticked,
    longest,
    longestKind,
    p95: [...durations].sort((a, b) => a - b)[Math.floor(durations.length * 0.95)]!,
  };
}

/** A chart model drawing `g` at 1200 x 900, laid out to the end (no clock), nodes from a table of their names. */
function chartOf(g: Network) {
  const links = table({
    s: encodedCategory(g.source, g.names),
    t: encodedCategory(g.target, g.names),
  });
  const nodes = table({ name: g.names });
  const model = new ChartModel({
    marks: [
      graph(links, {
        source: "s",
        target: "t",
        nodes,
        node: "name",
        // Moves that settle nothing: each sample moves a node to get a fresh picking state.
        layout: { type: "force", settle: false },
      }),
    ],
    interaction: { pan: true, zoom: true, drag: true },
  });
  model.setSize(1200, 900, 1);
  return model;
}

/** Node centers as the scene drew them, in scene pixels. */
function centers(model: ChartModel): Float32Array {
  const scene = model.scene(estimateText);
  for (const panel of scene.panels)
    for (const geometry of panel.marks)
      if (geometry.kind === "point" && geometry.key.startsWith("graph-nodes"))
        return (geometry as PointGeometry).coords;
  throw new Error("networks: the scene drew no nodes");
}

/** An in-room point with no node within `clear` pixels, for a pick that misses every node. */
function emptyPoint(coords: Float32Array, room: { width: number; height: number }, clear: number) {
  for (let k = 1; k < 400; k++) {
    const x = room.width * ((k * 0.618034) % 1);
    const y = room.height * ((k * 0.414214) % 1);
    let near = false;
    for (let i = 0; i < coords.length && !near; i += 2)
      near = Math.hypot(coords[i]! - x, coords[i + 1]! - y) < clear;
    if (!near) return [x, y] as const;
  }
  throw new Error("networks: no point clear of nodes");
}

/**
 * The first pick of a network as drawn, which builds its hit grids: at a
 * node's center (the node grid alone) and at a point clear of nodes (the
 * node grid, then the link grid), each on a fresh picking state (a node
 * moved a pixel, which nothing settles around), then the same pick again.
 */
async function picks(model: ChartModel, samples: number) {
  const items = model.items!;
  const times = { hit: [] as number[], miss: [] as number[], again: [] as number[] };
  const bytes = { nodes: 0, links: 0 };
  for (let sample = 0; sample < samples; sample++) {
    for (const kind of ["hit", "miss"] as const) {
      const moved = '[0,"n0"]';
      const coords = centers(model);
      const moves = items.result()!.moves!;
      const [lx, ly] = moves.toLayout(moved, coords[0]! + 1 + sample, coords[1]!);
      items.setItemPosition(moved, { x: lx, y: ly });
      const drawn = centers(model);
      const result = items.result()!;
      const room = { width: 1200, height: 900 };
      const [px, py] =
        kind === "hit" ? [drawn[2 * 7]!, drawn[2 * 7 + 1]!] : emptyPoint(drawn, room, 12);
      const before = await memory();
      const start = performance.now();
      const item = result.itemAt(px, py);
      times[kind].push(performance.now() - start);
      if (kind === "hit" && !item?.key.includes('"n')) throw new Error("networks: the pick missed");
      const start2 = performance.now();
      result.itemAt(px, py);
      times.again.push(performance.now() - start2);
      const grown = (await memory()).arrayBuffers - before.arrayBuffers;
      if (kind === "hit") bytes.nodes = grown;
      else bytes.links = grown;
    }
  }
  return { hit: median(times.hit), miss: median(times.miss), again: median(times.again), bytes };
}

/** The array bytes a network's positions keep once its layout is done, its network aside. */
async function keptPositions(g: Network): Promise<number> {
  const network = {
    names: g.names,
    nodeOf: new Map(g.names.map((name, i) => [name, i])),
    source: g.source,
    target: g.target,
    strength: undefined,
    group: new Int32Array(g.nodes).fill(-1),
    ways: new Uint8Array(g.source.length).fill(1),
    linkOf: new Map<number, number>(),
    stride: g.nodes,
    directed: false,
  };
  const before = await memory();
  const positions = new NodePositions(0);
  positions.update(network, { type: "force", settle: true }, new Map(), undefined);
  const kept = (await memory()).arrayBuffers - before.arrayBuffers;
  // Read after the reading, so the positions were alive for it.
  if (!positions.shown) throw new Error("networks: the layout did not finish");
  return kept;
}

export async function run(): Promise<void> {
  for (const density of ["sparse", "dense"] as const)
    for (const nodes of SIZES) await measure(network(density, nodes));
}

/**
 * One network's layout, first pick, and memory, in a function of its own
 * so its simulation and chart are gone before the next network's memory
 * readings (an async loop body's locals stay alive until overwritten).
 */
async function measure(g: Network): Promise<void> {
  const nodes = g.nodes;
  const name = `networks: ${g.name} (${g.source.length.toLocaleString("en-US")} links)`;
  const layout = steps(g, nodes > 10_000 ? 1 : 3);
  console.log(
    `${name.padEnd(48)} layout ${ms(layout.total)} (${layout.totals.map((t) => t.toFixed(0)).join(", ")}); ${layout.steps} steps, ${layout.ticks} ticks; longest ${ms(layout.longest)} (${layout.longestKind}), p95 ${ms(layout.p95)}`,
  );

  // Memory: what a simulation holds while it runs (after its first
  // tick, its tree of cells built), the positions a network keeps once laid
  // out, and what a chart keeps once drawn, before and after its
  // first picks.
  const base = await memory();
  const simulation = new ForceSimulation({
    nodes: g.nodes,
    source: g.source,
    target: g.target,
  });
  while (simulation.ticked < 1) simulation.run(Number.NEGATIVE_INFINITY);
  const layoutBytes = (await memory()).arrayBuffers - base.arrayBuffers;
  simulation.run();
  const positionsBytes = await keptPositions(g);
  const model = chartOf(g);
  const tablesMade = await memory();
  model.scene(estimateText);
  const drawn = await memory();
  const pick = await picks(model, nodes > 10_000 ? 3 : 7);
  console.log(
    `${name.padEnd(48)} first pick ${ms(pick.hit)} on a node (node grid), ${ms(pick.miss)} off nodes (node and link grids); again ${ms(pick.again)}`,
  );
  console.log(
    `${name.padEnd(48)} memory: layout arrays ${mb(layoutBytes)} while running; node positions ${mb(positionsBytes)} kept; chart drawn +${mb(drawn.arrayBuffers - tablesMade.arrayBuffers)} buffers, +${mb(drawn.heapUsed - tablesMade.heapUsed)} heap; hit grids ${mb(pick.bytes.nodes)} (nodes), ${mb(pick.bytes.links)} (nodes and links)`,
  );
}
