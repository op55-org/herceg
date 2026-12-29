// Which of many bars a canvas fills (draw/rect.ts).
import { expect, it } from "vitest";
import { BOTTOM, LEFT, RIGHT, rectDrawing, TOP } from "../../src/draw/rect.ts";
import type { CanvasOptions, RectGeometry } from "../../src/scene/scene.ts";

/** The rectangles a canvas gets of `count` bars at 10 places from a line at 100, up and down by turns. */
function filled(count: number, horizontal = false, more: Partial<RectGeometry> = {}) {
  const rects = new Float32Array(count * 4);
  const ends = new Uint8ClampedArray(count);
  for (let i = 0; i < count; i++) {
    const down = i % 20 >= 10;
    const [at, start, long] = [(i % 10) * 8, 100, 1 + ((i * 7919) % 90)];
    const from = down ? start : start - long;
    rects.set(horizontal ? [from, at, long, 5] : [at, from, 5, long], i * 4);
    ends[i] = horizontal ? (down ? RIGHT : LEFT) : down ? BOTTOM : TOP;
  }
  const drawn: number[][] = [];
  const context = new Proxy({} as Record<string, unknown>, {
    get: (own, name) => {
      if (name === "rect") return (...rect: number[]) => drawn.push(rect);
      return own[name as string] ?? (() => {});
    },
  });
  const mark: RectGeometry = {
    kind: "rect",
    draw: rectDrawing,
    key: "bars",
    fill: "red",
    fillOpacity: 0.5,
    rects,
    count,
    along: horizontal ? "y" : "x",
    rounded: { radius: 0, ends },
    ...more,
  };
  if (rectDrawing.canvas)
    rectDrawing.canvas(context as never, mark, { pixelRatio: 2 } as CanvasOptions);
  return drawn;
}

it("fills the longest of many bars at a place, on each side of zero", () => {
  for (const horizontal of [false, true]) {
    const all = filled(4999, horizontal);
    expect(all).toHaveLength(4999);
    const longest = filled(6000, horizontal);
    expect(longest).toHaveLength(20);
    // Every bar is within the one filled at its place on its side.
    const [at, from] = horizontal ? [1, 0] : [0, 1];
    for (const bar of all)
      expect(
        longest.some(
          (one) =>
            one[at] === bar[at] &&
            one[from]! <= bar[from]! &&
            one[from]! + one[from + 2]! >= bar[from]! + bar[from + 2]!,
        ),
      ).toBe(true);
  }
  // Too short to round, a bar is square, and its corners show past a round one's.
  const short = Float32Array.from({ length: 24_000 }, (_, i) => {
    const long = i % 8 < 4 ? 0.5 : 0.51;
    return [(Math.floor(i / 4) % 10) * 8, 100 - long, 6, long][i % 4]!;
  });
  const rounded = { radius: 4, ends: new Uint8ClampedArray(6000).fill(TOP) };
  expect(filled(6000, false, { rects: short, rounded })).toHaveLength(5);
  // Thinner than a pixel, side by side they make a shade together.
  const thin = Float32Array.from({ length: 24_000 }, (_, i) =>
    i % 4 === 0 ? i * 0.01 : [0, 50, 0.03, 50][i % 4]!,
  );
  expect(filled(6000, false, { rects: thin })).toHaveLength(6000);
  // Outlined ones show, and those that stand on lines of their own (stacks) may.
  const edge = { stroke: "black", width: 1, opacity: 1, dash: undefined };
  expect(filled(6000, false, { edge })).toHaveLength(6000);
  expect(filled(6000, false, { rounded: undefined })).toHaveLength(6000);
});
