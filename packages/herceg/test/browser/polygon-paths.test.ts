// Shapes on canvas (draw/polygons.ts): filled from open rings, or, bordered,
// from closed paths of 25 rings joined into one, which paint what one path
// of every ring closed paints: holes, islands in holes, regions sharing
// sides, and one region of many holes, filled even-odd and bordered, opaque
// or not; markers, ringed or not, drawn the same way; and fill-only symbols,
// rounded bars (rounded at any end), sectors, and areas traced open, which their
// fills close (rounded bars' outlines still stroke closed ones).
import { describe, expect, it } from "vitest";
import { arcDrawing, traceArcs } from "../../src/draw/arc.ts";
import { areaDrawing, traceArea } from "../../src/draw/area.ts";
import { polygonsDrawing } from "../../src/draw/polygons.ts";
import {
  BOTTOM,
  LEFT,
  NONE,
  RIGHT,
  rectDrawing,
  TOP,
  traceRects,
  traceSides,
} from "../../src/draw/rect.ts";
import { vertices } from "../../src/draw/symbol-shapes.ts";
import { traceSymbol } from "../../src/draw/symbols.ts";
import { Polyline } from "../../src/lod/polyline.ts";
import { markerDrawing } from "../../src/marks/features/markers.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import type {
  ArcGeometry,
  AreaGeometry,
  PointGeometry,
  PolygonGeometry,
  PolygonShape,
  RectGeometry,
} from "../../src/scene/scene.ts";

const [WIDTH, HEIGHT] = [400, 300];

/** A square ring centered at (x, y), `half` across from its middle, counterclockwise or not. */
function square(x: number, y: number, half: number, turn = 1): number[] {
  const corners = [-1, -1, 1, -1, 1, 1, -1, 1];
  const ring: number[] = [];
  for (let k = 0; k < 4; k++) {
    const c = turn > 0 ? k : 3 - k;
    ring.push(x + corners[c * 2]! * half, y + corners[c * 2 + 1]! * half);
  }
  // Closed by its first point again, as contours' rings are.
  ring.push(ring[0]!, ring[1]!);
  return ring;
}

/**
 * One shape of 241 rings: a frame around the plot with 60 holes, each
 * holding an island with a hole of its own; and 30 pairs of squares sharing
 * a side, off to the right, of which some meet the frame's edge.
 */
function shape(): PolygonShape {
  const rings: number[][] = [];
  rings.push([10, 10, 290, 10, 290, 290, 10, 290, 10, 10]);
  for (let i = 0; i < 60; i++) {
    const [x, y] = [30 + (i % 8) * 34, 30 + Math.floor(i / 8) * 34];
    rings.push(square(x, y, 14, -1), square(x + 0.3, y, 9), square(x, y + 0.4, 4.5, -1));
  }
  for (let i = 0; i < 30; i++) {
    const [x, y] = [300 + (i % 3) * 30, 10 + Math.floor(i / 3) * 28];
    rings.push(square(x, y + 10, 10), square(x + 20, y + 10, 10));
  }
  const coords: number[] = [];
  const starts = [0];
  for (const ring of rings) {
    coords.push(...ring);
    starts.push(coords.length / 2);
  }
  return { coords: Float32Array.from(coords), rings: Uint32Array.from(starts), path: undefined };
}

function geometry(strokeWidth: number, fillOpacity: number, stroke = "#1a365d"): PolygonGeometry {
  return {
    kind: "polygons",
    key: "bands",
    draw: polygonsDrawing,
    shapes: [shape()],
    colors: ["#2b6cb0"],
    colorIndex: Uint32Array.of(0),
    fillOpacity,
    stroke,
    strokeWidth,
  };
}

/** A canvas of the plot's size, scaled to `ratio` device pixels a pixel. */
function canvasAt(ratio: number, [width, height] = [WIDTH, HEIGHT]): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext("2d")!;
  context.scale(ratio, ratio);
  return context;
}

/** What one path of every ring closed paints: the shape's fill even-odd, then its border. */
function closedPath(context: CanvasRenderingContext2D, mark: PolygonGeometry): void {
  const { coords, rings } = mark.shapes[0]!;
  context.lineJoin = "round";
  context.strokeStyle = mark.stroke;
  context.lineWidth = mark.strokeWidth;
  context.beginPath();
  for (let r = 0; r + 1 < rings.length; r++) {
    context.moveTo(coords[rings[r]! * 2]!, coords[rings[r]! * 2 + 1]!);
    for (let i = rings[r]! + 1; i < rings[r + 1]!; i++)
      context.lineTo(coords[i * 2]!, coords[i * 2 + 1]!);
    context.closePath();
  }
  context.globalAlpha = mark.fillOpacity;
  context.fillStyle = mark.colors[0]!;
  context.fill("evenodd");
  context.globalAlpha = mark.strokeOpacity ?? 1;
  if (mark.strokeWidth > 0) context.stroke();
}

/** Polygons' canvas painter, which they always have. */
const painter = polygonsDrawing.canvas as Exclude<typeof polygonsDrawing.canvas, false | undefined>;

const pixels = (context: CanvasRenderingContext2D) =>
  context.getImageData(0, 0, context.canvas.width, context.canvas.height).data;

/** How many bytes of two images differ. */
function differing(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let count = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) count++;
  return count;
}

describe("shapes of many rings on canvas", () => {
  for (const [ratio, fillOpacity] of [
    [1, 0.6],
    [2, 1],
  ] as const)
    it(`fill open rings as closed ones, at ${ratio}x, opacity ${fillOpacity}`, () => {
      const mark = geometry(0, fillOpacity);
      expect(mark.shapes[0]!.rings.length - 1).toBeGreaterThan(100);
      const drawn = canvasAt(ratio);
      painter(drawn, mark, undefined as never);
      const reference = canvasAt(ratio);
      closedPath(reference, mark);
      expect(differing(pixels(drawn), pixels(reference))).toBe(0);
    });

  for (const [strokeWidth, stroke, ratio] of [
    [0.5, "#1a365d", 1],
    [3, "rgba(26, 54, 93, 0.5)", 2],
  ] as const)
    it(`border them as one path, ${strokeWidth} px wide in ${stroke}, at ${ratio}x`, () => {
      const mark = geometry(strokeWidth, 0.8, stroke);
      const drawn = canvasAt(ratio);
      painter(drawn, mark, undefined as never);
      const reference = canvasAt(ratio);
      closedPath(reference, mark);
      expect(differing(pixels(drawn), pixels(reference))).toBe(0);
    });

  // A selection look's outline opacity, apart from the fill's.
  it("border them at the border's own opacity", () => {
    const mark = { ...geometry(3, 0.8), strokeOpacity: 0.4 };
    const drawn = canvasAt(1);
    painter(drawn, mark, undefined as never);
    const reference = canvasAt(1);
    closedPath(reference, mark);
    expect(differing(pixels(drawn), pixels(reference))).toBe(0);
  });

  // Markers of a dense line, overlapping: 2000 along a wave, then ringed or not.
  const markers = (
    symbol: "triangle" | "circle",
    fillOpacity: number,
    ring?: PointGeometry["ring"],
  ): PointGeometry => {
    const count = 2000;
    const coords = new Float32Array(count * 2);
    for (let i = 0; i < count; i++)
      coords.set([(i * WIDTH) / count, HEIGHT / 2 + 100 * Math.sin(i / 40)], i * 2);
    return {
      kind: "point",
      key: "markers",
      draw: markerDrawing(GUIDE_KIT),
      fill: "#c05621",
      fillOpacity,
      opaque: fillOpacity === 1,
      radius: 4,
      symbol,
      coords,
      count,
      ring,
    };
  };
  /** What one path of every marker closed paints: their fill, then their rings. */
  const closedMarkers = (context: CanvasRenderingContext2D, mark: PointGeometry) => {
    const c = mark.coords;
    const r = mark.radius;
    context.beginPath();
    for (let i = 0; i < mark.count; i++) {
      const [x, y] = [c[i * 2]!, c[i * 2 + 1]!];
      if (mark.symbol === "circle") {
        context.moveTo(x + r, y);
        context.arc(x, y, r, 0, Math.PI * 2);
        continue;
      }
      const v = vertices(mark.symbol);
      context.moveTo(x + v[0]! * r, y + v[1]! * r);
      for (let j = 2; j < v.length; j += 2) context.lineTo(x + v[j]! * r, y + v[j + 1]! * r);
      context.closePath();
    }
    context.globalAlpha = mark.fillOpacity;
    context.fillStyle = mark.fill;
    context.fill();
    if (mark.ring) {
      context.globalAlpha = mark.ring.opacity ?? 1;
      context.strokeStyle = mark.ring.color;
      context.lineWidth = mark.ring.width;
      context.lineJoin = "round";
      context.stroke();
    }
    context.globalAlpha = 1;
  };
  const paintMarkers = markerDrawing(GUIDE_KIT).canvas as Exclude<
    PointGeometry["draw"]["canvas"],
    false | undefined
  >;
  for (const [symbol, fillOpacity, ring, ratio] of [
    ["triangle", 1, undefined, 1],
    ["circle", 1, { color: "#1a365d", width: 1 }, 2],
    ["triangle", 0.6, { color: "#1a365d", width: 1.5, opacity: 0.5 }, 1],
  ] as const)
    it(`draw ${symbol} markers ${ring ? "ringed" : "filled"} as one path, opacity ${fillOpacity}, at ${ratio}x`, () => {
      const mark = markers(symbol, fillOpacity, ring);
      const drawn = canvasAt(ratio);
      paintMarkers(drawn, mark, undefined as never);
      const reference = canvasAt(ratio);
      closedMarkers(reference, mark);
      expect(differing(pixels(drawn), pixels(reference))).toBe(0);
    });

  it("fill symbols traced open as closed ones", () => {
    const paint = (open: boolean) => {
      const context = canvasAt(1);
      context.fillStyle = "#c05621";
      context.beginPath();
      for (let i = 0; i < 2000; i++)
        traceSymbol(
          context,
          i % 2 ? "triangle" : "square",
          (i * 37) % WIDTH,
          (i * 53) % HEIGHT,
          3,
          open,
        );
      context.fill();
      return pixels(context);
    };
    expect(differing(paint(true), paint(false))).toBe(0);
  });

  /**
   * Bars' rectangles, four numbers each, and the end each rounds (`NONE`:
   * none), with corners of `radius` (3 by default) on a canvas of `size`.
   */
  type Layout = {
    rects: number[];
    ends: number[];
    size?: [number, number];
    radius?: number;
  };
  // Marks mixing rounded and plain bars at fractional positions, as charts
  // place them: where a path joined by `addPath` paints apart from one path
  // in WebKit.
  /**
   * 2000 bars in a grid, rounded at every end in turn or not at all, 16 px
   * wide on a canvas of 800 by 600, with corners of 4.
   */
  const grid = (): Layout => {
    const layout: Layout = { rects: [], ends: [], size: [800, 600], radius: 4 };
    const step = 800 / 45;
    for (let i = 0; i < 2000; i++) {
      const [column, row] = [i % 45, Math.floor(i / 45)];
      layout.rects.push(
        column * step + (i % 3) * 0.37,
        row * step * 0.6,
        step * 0.9,
        step * 0.55 + (i % 7) * 0.3,
      );
      layout.ends.push([TOP, RIGHT, BOTTOM, LEFT, NONE][i % 5]!);
    }
    return layout;
  };
  /** 1000 stacks of three touching segments, rounded only on top. */
  const stacks = (): Layout => {
    const layout: Layout = { rects: [], ends: [] };
    for (let i = 0; i < 1000; i++) {
      const x = (i % 50) * 8 + 0.37 * (i % 3) + 0.5;
      let y = Math.floor(i / 50) * 15 + 14.6;
      for (const [k, h] of [
        3.1 + (i % 5) * 0.23,
        2.7 + (i % 4) * 0.31,
        2.9 + (i % 3) * 0.41,
      ].entries()) {
        y -= h;
        layout.rects.push(x, y, 6.3, h);
        layout.ends.push(k === 2 ? TOP : NONE);
      }
    }
    return layout;
  };
  /** 3000 bars rounded at every end in turn, every third too small to round. */
  const amongSmall = (): Layout => {
    const layout: Layout = { rects: [], ends: [] };
    for (let i = 0; i < 3000; i++) {
      const [x, y] = [(i % 60) * 6.67 + 0.29 * (i % 4), Math.floor(i / 60) * 6 + 0.43 * (i % 3)];
      if (i % 3 === 0) layout.rects.push(x, y, 0.8, 0.9);
      else layout.rects.push(x, y, 5.6, 4.9 + (i % 5) * 0.2);
      layout.ends.push([TOP, RIGHT, BOTTOM, LEFT][i % 4]!);
    }
    return layout;
  };
  const bars = (
    fillOpacity: number,
    edge: RectGeometry["edge"] | undefined,
    { rects, ends, radius = 3 }: Layout,
  ): RectGeometry => ({
    kind: "rect",
    key: "bars",
    draw: rectDrawing,
    fill: "#2f855a",
    fillOpacity,
    ...(edge && { edge }),
    rects: Float32Array.from(rects),
    count: ends.length,
    rounded: { radius, ends: Uint8ClampedArray.from(ends) },
  });
  /** What one path of every bar closed paints: their fill, then their outline. */
  const closedBars = (context: CanvasRenderingContext2D, mark: RectGeometry) => {
    context.beginPath();
    traceRects(context, mark);
    context.globalAlpha = mark.fillOpacity;
    context.fillStyle = mark.fill;
    context.fill();
    const edge = mark.edge;
    if (edge) {
      if (edge.sides !== undefined) {
        context.beginPath();
        traceSides(context, mark, edge.sides);
      }
      context.globalAlpha = edge.opacity;
      context.strokeStyle = edge.stroke;
      context.lineWidth = edge.width;
      context.lineCap = "butt";
      context.lineJoin = "miter";
      context.setLineDash((edge.dash ?? []) as number[]);
      context.stroke();
      context.setLineDash([]);
    }
    context.globalAlpha = 1;
  };
  const paintBars = rectDrawing.canvas as Exclude<
    RectGeometry["draw"]["canvas"],
    false | undefined
  >;
  for (const [name, fillOpacity, edge] of [
    ["filled", 1, undefined],
    ["outlined dashed", 0.6, { stroke: "#1a365d", width: 1.5, opacity: 0.5, dash: [3, 2] }],
    [
      "outlined on three sides",
      1,
      { stroke: "#1a365d", width: 1, opacity: 1, dash: undefined, sides: 7 },
    ],
  ] as const)
    for (const [rounded, layout] of [
      // Bars rounded at the bottom or right start at a corner, which closing joins.
      ["at every end in a grid", grid],
      ["only on top of stacks", stacks],
      ["at every end among small ones", amongSmall],
    ] as const)
      it(`draw bars rounded ${rounded} ${name} as one closed path`, () => {
        const ratio = 2;
        const placed = layout();
        const mark = bars(fillOpacity, edge, placed);
        const drawn = canvasAt(ratio, placed.size);
        paintBars(drawn, mark, { pixelRatio: ratio } as never);
        const reference = canvasAt(ratio, placed.size);
        closedBars(reference, mark);
        expect(differing(pixels(drawn), pixels(reference))).toBe(0);
      });

  it("fill areas traced open as closed ones: translucent, crossing themselves and each other, over a baseline", () => {
    const run = (line: Polyline, x: number, y: number, turn: number) => {
      line.break();
      for (let k = 0; k < 9; k++) line.push(x + k * 4.3, y + turn * ((k * 37) % 23));
    };
    const [upper, lower] = [new Polyline(), new Polyline()];
    for (let i = 0; i < 400; i++) {
      const [x, y] = [(i * 37) % WIDTH, (i * 53) % HEIGHT];
      run(upper, x, y, 1);
      run(lower, x, y + 9, -1);
    }
    for (const edge of [lower, null]) {
      const area: AreaGeometry = {
        kind: "area",
        key: "a",
        draw: areaDrawing,
        fill: "#2b6cb0",
        fillOpacity: 0.4,
        upper,
        lower: edge,
        baseline: 150.3,
        stroke: null,
        strokeWidth: 0,
      };
      const [open, closed] = [canvasAt(1), canvasAt(1)];
      (areaDrawing.canvas as (c: CanvasRenderingContext2D, a: AreaGeometry) => void)(open, area);
      closed.beginPath();
      traceArea(closed, area);
      closed.globalAlpha = 0.4;
      closed.fillStyle = area.fill;
      closed.fill();
      expect(differing(pixels(open), pixels(closed))).toBe(0);
    }
  });

  it("fill sectors traced open as closed ones", () => {
    // Whole rings with holes, a pie of slices with a gap, and 1600 thin
    // sectors of a sunburst's rings, in two colors.
    const arcs: number[] = [60, 60, 20, 50, 0, 2 * Math.PI, 60, 200, 0, 50, 0, 2 * Math.PI];
    for (let i = 0; i < 12; i++)
      arcs.push(150, 150, 0, 60, (i * Math.PI) / 6, ((i + 1) * Math.PI) / 6);
    for (let ring = 0; ring < 4; ring++)
      for (let i = 0; i < 400; i++) {
        const a0 = (i / 400) * 2 * Math.PI;
        arcs.push(300, 150, 60 + ring * 20, 78 + ring * 20, a0, a0 + (2 * Math.PI) / 400);
      }
    const count = arcs.length / 6;
    const mark = {
      kind: "arc",
      key: "sectors",
      draw: arcDrawing,
      arcs: Float32Array.from(arcs),
      count,
      colors: ["#2b6cb0", "#c05621"],
      colorIndex: Uint32Array.from({ length: count }, (_, i) => i % 2),
      fillOpacity: 0.8,
      gap: 1.5,
    } as ArcGeometry;
    for (const ratio of [1, 2]) {
      const drawn = canvasAt(ratio);
      (arcDrawing.canvas as Exclude<ArcGeometry["draw"]["canvas"], false | undefined>)(
        drawn,
        mark,
        undefined as never,
      );
      const reference = canvasAt(ratio);
      reference.globalAlpha = mark.fillOpacity;
      mark.colors.forEach((fill, color) => {
        reference.beginPath();
        const sectors = [...Array(count).keys()].filter((i) => mark.colorIndex[i] === color);
        traceArcs(reference, mark, sectors);
        reference.fillStyle = fill;
        reference.fill();
      });
      expect(differing(pixels(drawn), pixels(reference))).toBe(0);
    }
  });
});
