// Exports of many points: a scatter of 100,000 as SVG and as PDF.

import { table } from "../../src/data/table.ts";
import { point } from "../../src/marks/point.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { measure } from "./shared.ts";

const COUNT = 100_000;

export async function run(): Promise<void> {
  const rows = table({
    x: Float64Array.from({ length: COUNT }, (_, i) => Math.sin(i * 12.9898) * 43),
    y: Float64Array.from({ length: COUNT }, (_, i) => Math.cos(i * 78.233) * 17),
  });
  for (const [name, fillOpacity] of [
    ["opaque", 1],
    ["translucent", 0.3],
  ] as const) {
    const chart = {
      width: 640,
      height: 320,
      marks: [point(rows, { x: "x", y: "y", fillOpacity })],
    };
    const options = { warmup: 2, samples: 10 };
    measure(`export of 100k ${name} points to SVG`, () => renderToSVG(chart), options);
    measure(`export of 100k ${name} points to PDF`, () => renderToPDF(chart), options);
  }
}
