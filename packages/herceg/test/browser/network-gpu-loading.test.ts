// A chart drawing a large network beside a point cloud loads the GPU
// painter's network part with the painter, and `chart.loading` settles only
// once it has: here the part arrives late, as over a slow network. A chart
// of point clouds alone never loads it. Its own file, so no other chart has
// loaded the part before: the tests need a page whose painter has not loaded
// it, and so do not pass under `--repeats`.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { GPU_WORK, graph } from "../../src/marks/graph.ts";
import { point } from "../../src/marks/point.ts";
import { panels } from "../../src/model/panels.ts";
import { cloudPainter } from "../../src/render/webgl.ts";
import { hasWebGL2, watchStrokes } from "./webgl.ts";

/** How many times the network part has been imported. */
const part = vi.hoisted(() => ({ loads: 0 }));
vi.mock("../../src/render/webgl-network.ts", async (importOriginal) => {
  part.loads++;
  await new Promise((resolve) => setTimeout(resolve, 400));
  return importOriginal();
});

const gpu = it.skipIf(!hasWebGL2());

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:800px;height:400px";
  document.body.append(host);
});

afterEach(() => host.remove());

/** A ring of `n` nodes, each linked to the next two. */
function ring(n: number) {
  const source: string[] = [];
  const target: string[] = [];
  for (let i = 0; i < n; i++)
    for (const step of [1, 2]) {
      source.push(`n${i}`);
      target.push(`n${(i + step) % n}`);
    }
  return graph(table({ source, target }), {
    source: "source",
    target: "target",
    layout: { type: "circular", sort: "input" },
    labels: false,
    panel: "a",
  });
}

const n = 120_000;
const positions = table({
  x: Float64Array.from({ length: n }, (_, i) => Math.cos(i / 300) * (1 + i / n)),
  y: Float64Array.from({ length: n }, (_, i) => Math.sin(i / 300) * (1 + i / n)),
});
const cloud = point(positions, { x: "x", y: "y", panel: "b" });

// First, so nothing else has asked for the part.
gpu("draws a page of point clouds on the GPU without loading the network part", async () => {
  const painter = cloudPainter()!;
  const before = painter.bytes;
  const options = { marks: [point(positions, { x: "x", y: "y" })] };
  const chart = createChart(host, options);
  await chart.loading;
  expect(painter.bytes - before, "the points uploaded").toBeGreaterThanOrEqual(n * 16);
  chart.destroy();
  expect(painter.bytes).toBe(before);
  const next = createChart(host, options);
  expect(painter.bytes - before, "uploaded in the first frame").toBeGreaterThanOrEqual(n * 16);
  expect(part.loads, "the network part not imported").toBe(0);
  next.destroy();
});

gpu("draws a network on Canvas until its part loads, then on the GPU beside a cloud", async () => {
  const painter = cloudPainter()!;
  const before = painter.bytes;
  const strokes = watchStrokes();
  const paint = painter.paintNetwork.bind(painter);
  const drew: boolean[] = [];
  painter.paintNetwork = (...args) => {
    const done = paint(...args);
    drew.push(done);
    return done;
  };
  try {
    const chart = createChart(host, {
      marks: [ring(GPU_WORK), cloud],
      panels: panels([{ id: "a" }, { id: "b" }]),
    });
    // The network's strokes, well above the other panel's grid lines.
    expect(strokes.on(chart.root.querySelector("canvas")!)).toBeGreaterThan(1_000);
    expect(drew).not.toContain(true);
    expect(chart.loading).toBeDefined();
    await chart.loading;
    expect(part.loads, "the network part imported once").toBe(1);
    expect(drew.at(-1), "the network drawn by the GPU").toBe(true);
    expect(painter.bytes - before, "the cloud's points uploaded too").toBeGreaterThanOrEqual(
      n * 16,
    );
    chart.destroy();
    expect(painter.bytes).toBe(before);
  } finally {
    strokes.stop();
    painter.paintNetwork = paint;
  }
});
