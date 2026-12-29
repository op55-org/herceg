import { describe, expect, it } from "vitest";
import { lineDrawing } from "../../src/draw/line.ts";
import type { LineGeometry } from "../../src/scene/scene.ts";

/** Strokes `n` points `step` pixels up and down in turn, at `x`: the points of each stroke, and what was told of. */
function strokes(n: number, step: number, line: Partial<LineGeometry> = {}, x = (k: number) => k) {
  const coords = Float32Array.from({ length: n * 2 }, (_, i) =>
    i % 2 ? (i % 4) * step : x(i / 2),
  );
  const pieces: number[][] = [];
  let points: number[] = [];
  let told = 0;
  const context = {
    globalAlpha: 1,
    strokeStyle: "",
    setLineDash() {},
    beginPath: () => (points = []),
    moveTo: (x: number) => points.push(x),
    lineTo: (x: number) => points.push(x),
    stroke: () => pieces.push(points),
  };
  const paint = lineDrawing.canvas as (...args: unknown[]) => void;
  const path = { coords, count: n, starts: [0], runEnd: () => n, curved: false };
  const stroked = (more: number) => {
    told += more;
  };
  paint(context, { path, stroke: "#3366aa", strokeWidth: 2, ...line }, { stroked });
  return { pieces, told };
}

describe("a line on canvas", () => {
  it("is stroked in pieces where it is long and steep, each going on where the last ended", () => {
    const { pieces, told } = strokes(3000, 50);
    expect(pieces.length).toBeGreaterThan(10);
    // Firefox's canvas workaround counts them (render/canvas.ts).
    expect(told).toBe(pieces.length - 1);
    pieces.slice(1).forEach((piece, i) => {
      expect(piece[0]).toBe(pieces[i]!.at(-1));
    });
    expect(pieces.flatMap((piece, i) => (i ? piece.slice(1) : piece))).toHaveLength(3000);
    // As the soft edges of pieces over each other add up, none is narrower than the line.
    for (const piece of strokes(3000, 50, { strokeWidth: 40 }, (k) => -k).pieces.slice(0, -1))
      expect(piece[0]! - piece.at(-1)!).toBeGreaterThan(40);
    // Zoomed far in, not at every point.
    expect(strokes(3000, 1e6).pieces.length).toBeLessThan(200);
  });

  it.each<[string, number, number, Partial<LineGeometry>?, ((k: number) => number)?]>([
    ["flat", 3000, 0.5],
    ["short", 900, 50],
    ["dashed", 3000, 50, { dash: [4, 2] }],
    ["translucent", 3000, 50, { stroke: "rgba(51, 102, 170, 0.5)" }],
    ["up and down at one place", 3000, 50, {}, () => 50],
    ["back over itself", 3000, 50, {}, (k) => (k < 2000 ? k : 4000 - k)],
  ])("is one stroke where cuts would show or win nothing: %s", (_, n, step, line, x) => {
    expect(strokes(n, step, line, x).pieces).toHaveLength(1);
  });
});
