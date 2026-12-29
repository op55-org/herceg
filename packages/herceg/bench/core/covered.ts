// What a canvas leaves out of very many error bars and rules: a million
// bars' stems and caps joined, in order of x and in any order, and 100,000
// rules looked through for those others hide.

import { segmentDrawing } from "../../src/draw/segments.ts";
import { hiddenRules, joined } from "../../src/render/covered.ts";
import type { RuleGeometry, Scene, SegmentGeometry } from "../../src/scene/scene.ts";
import { measure } from "./shared.ts";

const BARS = 1_000_000;
const RULES = 100_000;

export async function run(): Promise<void> {
  const scene = { width: 800, height: 400, pixelRatio: 2 } as Scene;
  const options = { warmup: 3, samples: 15 };
  for (const order of ["in order of x", "in any order"]) {
    const coords = new Float32Array(BARS * 12);
    for (let i = 0; i < BARS; i++) {
      const x = ((order === "in any order" ? (i * 611_953) % BARS : i) / BARS) * 800;
      const [y, half] = [200 + 120 * Math.sin(i / 40) + (i % 23), 2 + (i % 17)];
      coords.set([x, y - half, x, y + half], i * 12);
      coords.set([x - 4, y - half, x + 4, y - half], i * 12 + 4);
      coords.set([x - 4, y + half, x + 4, y + half], i * 12 + 8);
    }
    const mark: SegmentGeometry = {
      kind: "segments",
      key: "bars",
      draw: segmentDrawing,
      stroke: "#336699",
      strokeWidth: 1.5,
      coords,
      count: BARS * 3,
    };
    measure(`joining 1M error bars ${order}`, () => joined(mark, scene), options);
  }
  const rules = Array.from({ length: RULES }, (_, i): RuleGeometry => {
    const x = (i / RULES) * 800;
    return {
      kind: "rule",
      key: `rule:${i}`,
      draw: { size: () => 1, svg: () => "", canvas: false },
      stroke: "#336699",
      strokeWidth: 1,
      dash: [4, 4],
      x1: x,
      y1: 0,
      x2: x,
      y2: 400,
      label: undefined,
    };
  });
  // Node has no canvas: one that reads an opaque color back as it was set.
  const context = { save() {}, restore() {} } as unknown as CanvasRenderingContext2D;
  measure("finding 100k rules others hide", () => hiddenRules(rules, context, 2), options);
}
