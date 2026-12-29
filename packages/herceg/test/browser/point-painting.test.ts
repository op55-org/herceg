// Points painted one at a time on a canvas (ringed, translucent, or of
// several colors, sizes, and shapes) paint exactly the pixels of a fill and
// a stroke per point with every style set before each: the painter skips
// only setting again what is already set.
import { describe, expect, it } from "vitest";
import { pointDrawing } from "../../src/draw/point.ts";
import { SYMBOLS, traceSymbol } from "../../src/draw/symbols.ts";
import type { PointGeometry } from "../../src/scene/scene.ts";
import { LIGHT } from "../../src/theme.ts";

const SIZE = 120;

/** The painting the painter stands for: every style set for every point, before its fill and its stroke. */
function reference(context: CanvasRenderingContext2D, mark: PointGeometry): void {
  const c = mark.coords;
  for (let i = 0; i < mark.count; i++) {
    context.globalAlpha = mark.opacities ? mark.opacities[i]! : mark.fillOpacity;
    context.fillStyle = mark.colors ? mark.colors.palette[mark.colors.index[i]!]! : mark.fill;
    context.beginPath();
    const symbol = mark.symbols ? SYMBOLS[mark.symbols[i]!]! : mark.symbol;
    const r = mark.radii ? mark.radii[i]! : mark.radius;
    if (!mark.radii && !mark.colors && !mark.opacities && !mark.symbols && symbol === "circle")
      context.arc(c[i * 2]!, c[i * 2 + 1]!, r, 0, Math.PI * 2);
    else traceSymbol(context, symbol, c[i * 2]!, c[i * 2 + 1]!, r);
    context.fill();
    if (!mark.ring) continue;
    context.globalAlpha = mark.ring.opacity ?? 1;
    context.strokeStyle = mark.ring.color;
    context.lineWidth = mark.ring.width;
    context.lineJoin = "round";
    context.stroke();
  }
  context.globalAlpha = 1;
}

/** Points overlapping in a row and a column, so later ones cover earlier ones' fills and rings. */
function points(extra: Partial<PointGeometry>): PointGeometry {
  const count = 24;
  const coords = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    coords[i * 2] = 14 + (i % 6) * 17.5;
    coords[i * 2 + 1] = 16 + Math.floor(i / 6) * 24 + (i % 2) * 3.25;
  }
  return {
    kind: "point",
    draw: pointDrawing,
    key: "points",
    fill: "#1f77b4",
    fillOpacity: 1,
    opaque: false,
    radius: 11,
    symbol: "circle",
    coords,
    count,
    ...extra,
  } as PointGeometry;
}

const palette = ["#1f77b4", "#ff7f0e", "#2ca02c"];
const index = Uint8ClampedArray.from({ length: 24 }, (_, i) => [0, 0, 1, 2, 2, 1][i % 6]!);
const radii = Float32Array.from({ length: 24 }, (_, i) => 6 + (i % 5) * 2.5);
const ring = { color: "#ffffff", width: 1.5 };

/** The canvas's pixels after `paint`, from a state no painter leaves. */
function pixels(paint: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#808080";
  context.fillRect(0, 0, SIZE, SIZE);
  Object.assign(context, {
    globalAlpha: 0.7,
    fillStyle: "#ff00ff",
    strokeStyle: "#00ffff",
    lineWidth: 7,
    lineJoin: "bevel",
  });
  paint(context);
  const state = (({ globalAlpha, fillStyle, strokeStyle, lineWidth, lineJoin }) => ({
    globalAlpha,
    fillStyle,
    strokeStyle,
    lineWidth,
    lineJoin,
  }))(context);
  return { data: Array.from(context.getImageData(0, 0, SIZE, SIZE).data), state };
}

const options = {
  plot: { x: 0, y: 0, width: SIZE, height: SIZE },
  pixelRatio: 1,
  clouds: {},
  theme: LIGHT,
  scene: { width: SIZE, height: SIZE },
};

describe("points painted one at a time", () => {
  const cases: [string, Partial<PointGeometry>][] = [
    ["ringed nodes of several colors and sizes", { ring, radii, colors: { index, palette } }],
    [
      "dimmed ringed nodes",
      { ring: { ...ring, opacity: 0.2 }, fillOpacity: 0.2, radii, colors: { index, palette } },
    ],
    ["rings more opaque than their fills", { ring, fillOpacity: 0.5, radii }],
    [
      "translucent points of several shapes and opacities, without rings",
      {
        symbols: Uint8ClampedArray.from({ length: 24 }, (_, i) => i % SYMBOLS.length),
        opacities: Float32Array.from({ length: 24 }, (_, i) => 0.25 + (i % 4) * 0.25),
        colors: { index, palette },
      },
    ],
    ["plain ringed circles", { ring }],
    ["plain translucent ringed circles", { ring: { ...ring, opacity: 0.5 }, fillOpacity: 0.6 }],
    ["plain translucent circles", { fillOpacity: 0.4 }],
    ["no points", { ring, radii, count: 0 }],
  ];
  for (const [name, extra] of cases)
    it(`paint the same pixels and leave the same state: ${name}`, () => {
      const mark = points(extra);
      const paint = pointDrawing.canvas;
      if (!paint) throw new Error("points paint on a canvas");
      const painted = pixels((context) => paint(context, mark, options));
      const expected = pixels((context) => reference(context, mark));
      // The canvas renderer restores the state after every mark
      // (render/canvas.ts), so a mark of no points may leave its ring's style.
      if (mark.count > 0) expect(painted.state).toEqual(expected.state);
      expect(painted.data.length).toBe(expected.data.length);
      const differ = painted.data.findIndex((v, i) => v !== expected.data[i]);
      expect(differ).toBe(-1);
    });
});
