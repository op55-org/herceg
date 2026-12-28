// Which of a map's regions a canvas traces again (draw/regions.ts).
import { afterEach, expect, it, vi } from "vitest";
import { regionsDrawing } from "../../src/draw/regions.ts";
import type { CanvasOptions, PolygonGeometry, PolygonShape } from "../../src/scene/scene.ts";

afterEach(() => vi.unstubAllGlobals());

it("traces a region once while scenes draw it, and lets go of those they leave out", () => {
  let traced = 0;
  vi.stubGlobal(
    "Path2D",
    class {
      constructor() {
        traced++;
      }
      moveTo() {}
      lineTo() {}
      closePath() {}
    },
  );
  const strokes: number[] = [];
  const context = {
    globalAlpha: 1,
    lineWidth: 0,
    save() {},
    restore() {},
    transform() {},
    fill() {},
    stroke() {
      strokes.push(this.lineWidth);
    },
  };
  const triangle = (): PolygonShape => ({
    coords: Float32Array.of(0, 0, 9, 0, 0, 9),
    rings: Uint32Array.of(0, 3),
    path: undefined,
  });
  const [a, b] = [triangle(), triangle()];
  /** Scenes held, as a chart holds the one it draws: paths go with theirs. */
  const kept: object[] = [];
  /** How many regions a new scene of `shapes` traces. */
  const scene = (shapes: PolygonShape[], more: Partial<PolygonGeometry> = {}) => {
    const before = traced;
    const mark = {
      shapes,
      colors: ["#123"],
      colorIndex: new Uint32Array(shapes.length),
      fillOpacity: 1,
      stroke: "#fff",
      strokeWidth: 1,
      ...more,
    } as PolygonGeometry;
    const { canvas } = regionsDrawing;
    kept.push({});
    if (canvas) canvas(context as never, mark, { scene: kept.at(-1) } as CanvasOptions);
    return traced - before;
  };
  expect(scene([a, b])).toBe(2);
  // Panned, zoomed, and recolored: the same paths, their borders as wide as they were.
  strokes.length = 0;
  expect(scene([a, b], { transform: { k: 4, x: 3, y: 5 }, colors: ["#456"] })).toBe(0);
  expect(strokes).toEqual([0.25, 0.25]);
  // Filled alone, rings are traced open: another path.
  expect(scene([a, b], { strokeWidth: 0 })).toBe(2);
  expect(scene([a, b])).toBe(2);
  // Out of view for a scene, a region's path is let go of.
  expect(scene([a])).toBe(0);
  expect(scene([a, b])).toBe(1);
});
