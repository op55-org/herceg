// Points of other shapes than circles, which the GPU draws (render/webgl.ts), as a canvas does.
import { afterEach, describe, expect, it } from "vitest";
import { pointDrawing } from "../../src/draw/point.ts";
import { outlines, SYMBOLS, symbolReach } from "../../src/draw/symbols.ts";
import { cloudPainter } from "../../src/render/webgl.ts";
import type { PointGeometry, Rect } from "../../src/scene/scene.ts";
import { hasWebGL2 } from "./webgl.ts";

type Paint = Exclude<typeof pointDrawing.canvas, false>;

const owner = {};
afterEach(() => cloudPainter()?.release(owner));

const count = SYMBOLS.length;

/** A point of each shape in a row, or all of one `symbol`; `size` pixels apart. */
function row(radius: number, size: number, extra: Partial<PointGeometry>, symbol?: number) {
  const at = Float64Array.from({ length: count }, (_, i) => (i + 0.5) * size + i * 0.13);
  const middle = new Float64Array(count).fill(size / 2);
  const mark = {
    kind: "point",
    draw: pointDrawing,
    key: "points",
    fill: "#1f77b4",
    fillOpacity: 1,
    opaque: false,
    radius,
    symbol: SYMBOLS[symbol ?? 0]!,
    count,
    ...extra,
  } as PointGeometry;
  const placed = {
    ...mark,
    coords: Float32Array.from({ length: count * 2 }, (_, i) => (i % 2 ? middle : at)[i >> 1]!),
    ...(symbol === undefined && { symbols: Uint8ClampedArray.from(SYMBOLS.keys()) }),
  };
  const map = { origin: 0, offset: 0, factor: 1, log: false };
  const cloud = {
    ...{ x: at, y: middle, rows: undefined, start: 0, end: count, xMap: map, yMap: map },
    version: 0,
    shapes: {
      symbol: symbol ?? 0,
      reach: Math.max(...SYMBOLS.map(symbolReach)),
      largest: 16,
      outlines: outlines(),
    },
    looks: symbol === undefined ? { key: "shapes", shape: (i: number) => i } : undefined,
  };
  return { placed, cloud: { ...mark, coords: new Float32Array(), cloud } };
}

/** How dark each pixel is that `paint` leaves on a white canvas. */
function ink(plot: Rect, paint: (context: CanvasRenderingContext2D) => void): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [plot.width, plot.height];
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, plot.width, plot.height);
  paint(context);
  return context.getImageData(0, 0, plot.width, plot.height).data;
}

describe.skipIf(!hasWebGL2())("shapes on the GPU", () => {
  it.each<[string, number, Partial<PointGeometry>, number?]>([
    ["by row", 12, {}],
    ["by row, ringed", 12, { ring: { color: "#cc3300", width: 5 } }],
    ["by row, translucent", 12, { fillOpacity: 0.4 }],
    ["one for all", 12, { opaque: true }, SYMBOLS.indexOf("triangle")],
    // Past the 64 pixels some browsers draw point sprites at.
    ["at their largest", 16, { ring: { color: "#cc3300", width: 10 } }],
  ])("are a canvas' but for their edges: %s", (_, radius, extra, symbol) => {
    const size = Math.ceil(radius * 3.6 + 16);
    const plot = { x: 0, y: 0, width: count * size, height: size };
    const { placed, cloud } = row(radius, size, extra, symbol);
    const canvas = ink(plot, (context) =>
      (pointDrawing.canvas as Paint)(context, placed, { plot, pixelRatio: 1, clouds: {} } as never),
    );
    const gpu = ink(plot, (context) => {
      expect(cloudPainter()!.paint(context, cloud, plot, 1, owner)).toBe(true);
    });
    const at = (data: Uint8ClampedArray, x: number, y: number) => data[(y * plot.width + x) * 4]!;
    let off = 0;
    let inside = 0;
    for (let y = 1; y < plot.height - 1; y++)
      for (let x = 1; x < plot.width - 1; x++) {
        const value = at(canvas, x, y);
        if (value < 250) inside++;
        // Pixels a canvas paints like all around them.
        let even = true;
        for (let j = -1; j < 2; j++)
          for (let i = -1; i < 2; i++) even &&= Math.abs(at(canvas, x + i, y + j) - value) < 3;
        if (even && Math.abs(at(gpu, x, y) - value) > 3) off++;
      }
    expect(inside).toBeGreaterThan(count * 300);
    expect(off).toBeLessThan(5);
  });

  /** Whether the GPU draws a point of each shape, of radius `radius` or, by row, `radii`. */
  function takes(radius: number, extra: Partial<PointGeometry>, radii?: readonly number[]) {
    const { cloud } = row(radius, 80, extra);
    const context = document.createElement("canvas").getContext("2d")!;
    const plot = { x: 0, y: 0, width: 720, height: 80 };
    const looks = {
      ...cloud.cloud.looks!,
      ...(radii && { key: `sized ${radii}`, radius: (i: number) => radii[i % radii.length]! }),
    };
    const mark = { ...cloud, cloud: { ...cloud.cloud, looks } };
    return cloudPainter()!.paint(context, mark, plot, 1, owner);
  }

  it("are left to a canvas where a selection draws them larger, or rings reach far past them", () => {
    const ring = (width: number) => ({ ring: { color: "#cc3300", width } });
    expect([takes(16, {}), takes(17, {})]).toEqual([true, false]);
    expect([takes(8, ring(10)), takes(8, ring(48))]).toEqual([true, false]);
    // A point a pixel large has room for less of a ring than the largest.
    expect([takes(8, ring(4), [8, 5]), takes(8, ring(4), [8, 1])]).toEqual([true, false]);
    expect(takes(8, {}, [8, 1])).toBe(true);
  });

  it("leave circles of any size round", () => {
    const { cloud } = row(4096, 80, {});
    const plot = { x: 0, y: 0, width: 720, height: 80 };
    for (const looks of [undefined, { key: "sized", radius: () => 4096 }]) {
      const circles = { ...cloud, cloud: { ...cloud.cloud, shapes: undefined, looks } };
      const data = ink(plot, (context) => {
        expect(cloudPainter()!.paint(context, circles, plot, 1, owner)).toBe(true);
      });
      expect([data[0], data[data.length - 4]]).toEqual([0x1f, 0x1f]);
    }
  });
});
