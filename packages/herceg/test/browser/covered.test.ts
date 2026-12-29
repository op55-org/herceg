// What a canvas leaves out of very many segments and rules (render/covered.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { segmentDrawing } from "../../src/draw/segments.ts";
import { createChart, errorbar, rule, table } from "../../src/index.ts";
import { hiddenRules, joined } from "../../src/render/covered.ts";
import type { Geometry, RuleGeometry, Scene, SegmentGeometry } from "../../src/scene/scene.ts";

afterEach(() => vi.restoreAllMocks());

const SIZE = 120;

/** A canvas of `SIZE` pixels with `mark` on it. */
function pixels(mark: SegmentGeometry): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  if (segmentDrawing.canvas) segmentDrawing.canvas(context, mark, {} as never);
  return context.getImageData(0, 0, SIZE, SIZE).data;
}

describe("segments joined", () => {
  let state = 5;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  /** Upright and level segments anywhere, on and past the canvas, either way round, some sloped or without a place. */
  const coords = Float32Array.from(
    Array.from({ length: 3000 }, (_, i) => {
      const [x, y] = [random() * 160 - 20, random() * 160 - 20];
      const length = random() ** 4 * 60 - 5;
      if (i % 500 === 0) return [x, y, x + 9, y + 5];
      if (i % 500 === 1) return [Number.NaN, y, x, y];
      if (i % 500 === 2) return [x, y, x, Infinity];
      return i % 2 ? [x, y, x, y + length] : [x, y, x + length, y];
    }).flat(),
  );
  const mark: SegmentGeometry = {
    kind: "segments",
    key: "s",
    draw: segmentDrawing,
    stroke: "#ff000080",
    strokeWidth: 1.5,
    coords,
    count: coords.length / 4,
  };

  it("look as all of them do, but for less than a pixel at their edges", () => {
    const few = joined(mark, { width: SIZE, height: SIZE, pixelRatio: 1 } as Scene);
    expect(few.count).toBeLessThan(mark.count * 0.8);
    const [before, after] = [pixels(mark), pixels(few)];
    let most = 0;
    for (let i = 3; i < before.length; i += 4) {
      most = Math.max(most, Math.abs(before[i]! - after[i]!));
    }
    // A pixel the stroke covers whole has 128.
    expect(most).toBeLessThan(80);
  });

  it("stay as they are where dashed, or on a canvas too large", () => {
    const scene = { width: SIZE, height: SIZE, pixelRatio: 1 } as Scene;
    for (const other of [
      { ...mark, dash: [2, 2] },
      { ...mark, strokeWidth: 100_000 },
    ])
      expect(joined(other, scene)).toBe(other);
  });

  it("hide none by strokes too short to fill the places they are at", () => {
    const at = (y0: number, y1: number) => [30, y0, 30, y1];
    const specks = Array.from({ length: 321 }, (_, i) => at(10 + i / 4, 10 + i / 4 + 1 / 64));
    const spans = Float32Array.from([...specks, at(100, 101), at(10, 90)].flat());
    const dots = { ...mark, stroke: "red", strokeWidth: 4, coords: spans, count: 323 };
    const few = joined(dots, { width: SIZE, height: SIZE, pixelRatio: 1 } as Scene);
    expect(pixels(few)[(45 * SIZE + 30) * 4 + 3]).toBe(255);
  });
});

describe("rules hidden", () => {
  const plain: RuleGeometry = {
    kind: "rule",
    key: "r",
    draw: { size: () => 1, svg: () => "", canvas: false },
    stroke: "#336699",
    strokeWidth: 2,
    dash: undefined,
    x1: 10.1,
    y1: 0,
    x2: 10.1,
    y2: 50,
    label: undefined,
  };
  const dash = [4, 4];
  const faded = { ...plain.draw, opacity: 0.25 };
  it.each<[string, Partial<RuleGeometry>, Partial<RuleGeometry>, boolean]>([
    ["the same", {}, {}, true],
    ["a named color", { stroke: "tomato" }, { stroke: "tomato" }, true],
    ["another color", {}, { stroke: "tomato" }, false],
    [
      "a translucent color",
      { stroke: "rgb(255 0 0 / 0.9)" },
      { stroke: "rgb(255 0 0 / 0.9)" },
      false,
    ],
    [
      "a translucent color of a wide gamut",
      { stroke: "oklch(0.7 0.1 200 / 0.9)" },
      { stroke: "oklch(0.7 0.1 200 / 0.9)" },
      false,
    ],
    [
      "a mix with nothing",
      { stroke: "color-mix(in srgb, red, transparent)" },
      { stroke: "color-mix(in srgb, red, transparent)" },
      false,
    ],
    ["no color", { stroke: "nonsense" }, { stroke: "nonsense" }, false],
    ["an opacity", {}, { opacity: 0.9 }, false],
    ["a faded drawing", {}, { draw: faded }, false],
    ["one over a faded one", { draw: faded }, {}, true],
    ["dashes over a solid one", {}, { dash }, false],
    ["the same dashes", { dash }, { dash: [...dash] }, true],
    ["the same dashes from elsewhere", { dash }, { dash, y1: -2 }, false],
    ["a solid one over dashes", { dash }, {}, true],
    ["a wider one", {}, { strokeWidth: 3 }, true],
    ["a narrower one", {}, { strokeWidth: 1 }, false],
    ["one narrower than a pixel", { strokeWidth: 0.5 }, { strokeWidth: 0.5 }, false],
    ["a longer one", {}, { y2: 60 }, true],
    ["a shorter one", {}, { y2: 40 }, false],
    ["one a tenth of a pixel aside", {}, { x1: 10.2, x2: 10.2 }, true],
    ["one a pixel aside", {}, { x1: 11.1, x2: 11.1 }, false],
    ["a level one", {}, { x1: 0, x2: 50, y1: 10.1, y2: 10.1 }, false],
    ["one cut elsewhere", {}, { clip: "plot" }, false],
    ["one over a label", { label: "a" }, {}, false],
    ["one with a label", {}, { label: "a" }, true],
  ])("under %s", (_, under, over, hides) => {
    const context = document.createElement("canvas").getContext("2d")!;
    const marks: Geometry[] = [
      { ...plain, ...under },
      { ...plain, ...over },
    ];
    expect([...hiddenRules(marks, context, 1)]).toEqual([hides ? 1 : 0, 0]);
  });
});

it("a chart strokes few of its many rules and error bars once the code for it has loaded", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const n = 70_000;
  const x = Float64Array.from({ length: n }, (_, i) => i);
  const rows = table({ x, y: x.map((v) => v % 7), e: x.map((v) => 1 + (v % 3)) });
  const chart = createChart(host, {
    width: 300,
    height: 200,
    marks: [
      rule(table({ x: x.subarray(0, 6000) }), { x: "x" }),
      errorbar(rows, { x: "x", y: "y", yError: "e" }),
    ],
  });
  chart.render();
  await chart.loading;
  const stroke = vi.spyOn(CanvasRenderingContext2D.prototype, "stroke");
  const line = vi.spyOn(CanvasRenderingContext2D.prototype, "lineTo");
  chart.update({ title: "Again" });
  chart.render();
  expect(stroke.mock.calls.length).toBeLessThan(2000);
  expect(line.mock.calls.length).toBeLessThan(30_000);
  chart.destroy();
  host.remove();
});
