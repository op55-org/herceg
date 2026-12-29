// Proofs of the GPU paths (test/contracts/capabilities.json, gpu): past
// their sizes, points, 3D charts, and networks are drawn by the page's WebGL2 painter,
// which holds their data, and the canvas shows them. A browser without
// WebGL2 fails these proofs rather than skipping them; gpu-fallback.test.ts
// proves the drawing without it.

import { expect, it } from "vitest";
import { type Table, table } from "../../../src/data/table.ts";
import { estimateText } from "../../../src/layout/text.ts";
import { line3d } from "../../../src/marks/line3d.ts";
import type { ChartMark } from "../../../src/marks/mark.ts";
import { point } from "../../../src/marks/point.ts";
import { point3d } from "../../../src/marks/point3d.ts";
import { surface } from "../../../src/marks/surface.ts";
import { cloudPainter } from "../../../src/render/webgl.ts";
import type { PointGeometry } from "../../../src/scene/scene.ts";
import { markColors, nearColor } from "../../contracts/matrix.ts";
import { contractTest } from "../../helpers/contracts.ts";
import { modelOf } from "../helpers.ts";
import { webGL2Problem } from "../webgl.ts";
import { chains, spiral } from "./gpu-data.ts";
import { canvasPixels, mount, sceneOf } from "./mount.ts";

/** A z field on an n by n grid. */
function grid(n: number): Table {
  const k = Float64Array.from({ length: n * n }, (_, i) => i);
  return table({
    x: k.map((i) => i % n),
    y: k.map((i) => Math.floor(i / n)),
    z: k.map((i) => Math.sin((i % n) / 9) + Math.cos(Math.floor(i / n) / 7)),
  }) as unknown as Table;
}

/**
 * Mounts a chart of `mark`: the GPU painter holds data for it, the scene
 * hands it over (`kind`), and the canvas shows the mark's colors.
 */
async function expectOnGpu(mark: ChartMark, kind: "points" | "3d" | "network"): Promise<void> {
  const painter = cloudPainter();
  if (!painter)
    expect.unreachable(`a WebGL2 painter; the browser: ${webGL2Problem() ?? "WebGL2 works"}`);
  const before = painter!.bytes;
  const chart = await mount({ marks: [] }, { marks: [mark] });
  expect(painter!.bytes, "the painter holds the mark's data").toBeGreaterThan(before);
  // The scene as the chart builds it, with the painter to hand geometry to.
  const geometry = modelOf(chart)
    .scene(estimateText, true)
    .panels.flatMap((p) => p.marks);
  if (kind === "points")
    expect(geometry.some((g) => g.kind === "point" && "cloud" in g && g.cloud)).toBe(true);
  else if (kind === "network") expect(geometry.some((g) => g.kind === "network")).toBe(true);
  else expect(geometry.some((g) => g.kind === "faces" && "batches" in g && g.batches)).toBe(true);
  const pixels = canvasPixels(chart)!;
  const colors = markColors(sceneOf(chart));
  const shown = colors.filter((color) => nearColor(pixels, 4, color) > 100);
  expect(shown, `the canvas shows the mark's colors ${colors}`).not.toEqual([]);
}

contractTest("rendering.gpu.points", () =>
  expectOnGpu(point(spiral(120_000), { x: "x", y: "y" }), "points"),
);

it("points not cut to the plot are drawn on the GPU over the chart", async () => {
  if (!cloudPainter()) expect.unreachable(`WebGL2: ${webGL2Problem()}`);
  const n = 20_000;
  const data = table({
    x: Float64Array.from({ length: n }, (_, i) => i / n),
    y: Float64Array.from({ length: n }, () => 1),
  });
  const chart = await mount(
    { marks: [] },
    {
      marks: [point(data, { x: "x", y: "y", fill: "#ff0000", clip: false })],
      x: { domain: [0.5, 1] },
    },
  );
  const scene = modelOf(chart).scene(estimateText, true);
  const [panel] = scene.panels;
  expect((panel!.marks[0] as PointGeometry).cloud).toBeDefined();
  // Left of the plot, where rows before the domain are.
  expect(panel!.plot.x).toBeGreaterThan(6);
  const { width } = chart.root.querySelector("canvas")!;
  const pixels = canvasPixels(chart)!;
  const edge = Math.floor((panel!.plot.x / scene.width) * width) - 2;
  let outside = 0;
  for (let i = 0; i < pixels.length; i += 4)
    if ((i / 4) % width < edge && pixels[i]! > 200 && pixels[i + 1]! < 60 && pixels[i + 3]! > 200)
      outside++;
  expect(outside).toBeGreaterThan(10);
});

contractTest("rendering.gpu.point3d", () =>
  expectOnGpu(point3d(spiral(25_000), { x: "x", y: "y", z: "z" }), "3d"),
);

contractTest("rendering.gpu.line3d", () =>
  expectOnGpu(line3d(spiral(25_000), { x: "x", y: "y", z: "z" }), "3d"),
);

contractTest("rendering.gpu.surface", () =>
  expectOnGpu(surface(grid(120), { x: "x", y: "y", z: "z" }), "3d"),
);

contractTest("rendering.gpu.networks", () => expectOnGpu(chains(), "network"));
