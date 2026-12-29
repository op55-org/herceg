// Marks whose paths browsers cannot draw whole (render/large.ts): what is
// too long for Chrome is painted, and what is cut looks like one path.
import { describe, expect, it } from "vitest";
import { arcDrawing } from "../../src/draw/arc.ts";
import { areaDrawing } from "../../src/draw/area.ts";
import { lineDrawing } from "../../src/draw/line.ts";
import { pointDrawing } from "../../src/draw/point.ts";
import { polygonsDrawing } from "../../src/draw/polygons.ts";
import { rectDrawing } from "../../src/draw/rect.ts";
import { segmentDrawing } from "../../src/draw/segments.ts";
import { Polyline } from "../../src/lod/polyline.ts";
import { markerDrawing } from "../../src/marks/features/markers.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import { paintLarge } from "../../src/render/large.ts";
import { contextOf, type Geometry } from "../../src/scene/scene.ts";

/** A canvas 20 pixels high painted with a mark, cut as in Chrome or Firefox, or whole. */
function painted(mark: object, how: "Chrome" | "Firefox" | "whole", width = 100) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, 20];
  const context = canvas.getContext("2d")!;
  context.lineCap = context.lineJoin = "round";
  const geometry = mark as Geometry;
  const paint = () => {
    if (geometry.draw.canvas) geometry.draw.canvas(context, geometry, {} as never);
  };
  let paths = 1;
  if (how === "whole") paint();
  else
    paths = paintLarge(
      context,
      geometry,
      { scene: { width, height: 20 }, pixelRatio: 1 },
      how === "Firefox",
      contextOf,
      paint,
    );
  const { data } = context.getImageData(0, 0, width, 20);
  const at = (x: number, y: number) => [
    ...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4),
  ];
  return { data, at, paths };
}

/** Numbers for `count` shapes: `first`, `last`, and `between`, outside the canvas, for the rest. */
function shapes(count: number, first: number[], between: number[], last: number[]) {
  const out = new Float32Array(count * first.length);
  for (let i = 0; i < out.length; i++) out[i] = between[i % between.length]!;
  out.set(first);
  out.set(last, out.length - last.length);
  return out;
}

/** Points in runs of `run`. */
function polyline(coords: Float32Array<ArrayBuffer>, run: number): Polyline {
  const path = new Polyline();
  path.count = coords.length / 2;
  path.coords = coords;
  path.starts = Array.from({ length: path.count / run }, (_, i) => i * run);
  return path;
}

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const fill = { fill: "#ff0000", fillOpacity: 1 };
const stroked = { kind: "line", draw: lineDrawing, stroke: "#ff0000", strokeWidth: 12 };
const area = {
  kind: "area",
  draw: areaDrawing,
  ...fill,
  baseline: 0,
  stroke: null,
  strokeWidth: 0,
};
// Moving, for Chrome without a GPU, as on CI, takes a minute over a line that stays at one place.
const pairs = shapes(1_000_000, [5, 10, 15, 10], [50, 900, 51, 900], [85, 10, 95, 10]);
// Lone points, which draw a line each, and a lower edge longer than the upper.
const lone = shapes(1_200_000, [10, 10], [50, 900], [90, 10]);
const [top, bottom] = [
  polyline(Float32Array.of(5, 0, 95, 0), 2),
  polyline(shapes(2_000_000, [5, 20], [50, 20], [95, 20]), 2_000_000),
];
const dots = {
  ...fill,
  kind: "point",
  draw: pointDrawing,
  count: 200_000,
  coords: shapes(200_000, [10, 10], [50, 900], [90, 10]),
  opaque: true,
  radius: 8,
  symbol: "circle",
};
const one = { colors: [fill.fill], fillOpacity: 1 };

describe.runIf(navigator.userAgent.includes("Chrome/"))("past what Chrome draws in a path", () => {
  it.each<[string, object]>([
    ["dots", dots],
    ["dots of sizes", { ...dots, radii: new Float32Array(dots.count).fill(8) }],
    [
      "ringed crosses",
      {
        ...dots,
        draw: markerDrawing(GUIDE_KIT),
        symbol: "cross",
        ring: { color: "#ff0000", width: 1 },
      },
    ],
    [
      "segments",
      {
        ...stroked,
        kind: "segments",
        draw: segmentDrawing,
        count: pairs.length / 4,
        coords: pairs,
      },
    ],
    ["a line of lone points", { ...stroked, path: polyline(lone, 1) }],
    ["a line without gaps", { ...stroked, path: polyline(pairs, pairs.length / 2) }],
    ["an area with a longer lower edge", { ...area, upper: top, lower: bottom }],
    [
      "full rings",
      {
        kind: "arc",
        draw: arcDrawing,
        ...one,
        arcs: shapes(
          100_000,
          [10, 10, 0, 9, 0, 6.3],
          [50, 900, 1, 2, 0, 6.3],
          [90, 10, 0, 9, 0, 6.3],
        ),
        count: 100_000,
        colorIndex: new Uint32Array(100_000),
        gap: 0,
      },
    ],
  ])("paints %s", (_, mark) => {
    const { at } = painted(mark, "Chrome");
    expect([at(10, 10), at(90, 10)]).toEqual([RED, RED]);
  });

  it("paints as many segments as nearly fill a path", () => {
    const coords = shapes(932_060, [0, 10, 90, 10], [50, 900], [0, 10, 90, 10]);
    const mark = { ...stroked, kind: "segments", draw: segmentDrawing };
    expect(painted({ ...mark, count: 932_060, coords }, "Chrome").at(50, 10)).toEqual(RED);
  });

  it("keeps what a style boundary cuts away, by its fill rule", () => {
    const path = polyline(
      shapes(1_000_000, [0, 10, 90, 10], [90, 10], [90, 10, 90, 10]),
      2_000_000,
    );
    const draw = {
      ...lineDrawing,
      canvas(context: CanvasRenderingContext2D, mark: never, options: never) {
        context.beginPath();
        context.rect(-10, -10, 200, 200);
        context.rect(40, 0, 10, 20);
        context.clip("evenodd");
        if (lineDrawing.canvas) lineDrawing.canvas(context, mark, options);
      },
    };
    const { at } = painted({ ...stroked, draw, path }, "Chrome");
    expect([at(20, 10), at(45, 10), at(70, 10)]).toEqual([RED, [0, 0, 0, 0], RED]);
  });

  it.each(["drawImage", "a lost context"])("restores and releases after %s fails", (what) => {
    const canvases: HTMLCanvasElement[] = [];
    const context = document.createElement("canvas").getContext("2d")!;
    context.globalAlpha = 0.5;
    if (what === "drawImage")
      context.drawImage = () => {
        throw new Error("no copy");
      };
    const count = 500_000;
    const mark = { kind: "rect", draw: rectDrawing, ...fill, fillOpacity: 0.5, count };
    const geometry = { ...mark, rects: new Float32Array(count * 4) } as unknown as Geometry;
    const scene: { unpainted?: unknown } = {};
    const contextFor: typeof contextOf = (canvas, of, settings) => {
      const again = canvases.includes(canvas as HTMLCanvasElement);
      canvases.push(canvas as HTMLCanvasElement);
      const other = contextOf(canvas, of, settings);
      if (again && what !== "drawImage") other!.isContextLost = () => true;
      return again ? contextOf(canvas, of) : other;
    };
    const paint = () =>
      paintLarge(context, geometry, { scene, pixelRatio: 2 } as never, false, contextFor, () => {
        context.setTransform(2, 0, 0, 2, 0, 0);
        if (rectDrawing.canvas) rectDrawing.canvas(context, geometry as never, {} as never);
      });
    if (what === "drawImage") expect(paint).toThrow("no copy");
    else paint();
    expect(!!scene.unpainted).toBe(what !== "drawImage");
    expect([canvases[0]!.width, canvases[0]!.height]).toEqual([0, 0]);
    expect(context.getTransform().a).toBe(2);
    expect(context.save).toBe(CanvasRenderingContext2D.prototype.save);
  });

  it("paints bars, then their outlines over them", () => {
    const count = 400_000;
    const { at } = painted(
      {
        kind: "rect",
        draw: rectDrawing,
        ...fill,
        count,
        // The last bar reaches over the first one's edge.
        rects: shapes(count, [10, 2, 40, 16], [50, 900, 1, 1], [40, 2, 40, 16]),
        edge: { stroke: "#0000ff", width: 4, opacity: 1 },
      },
      "Chrome",
    );
    expect([at(20, 10), at(50, 10), at(70, 10)]).toEqual([RED, BLUE, RED]);
  });

  it("paints a region of many rings with its hole and its border", () => {
    const count = 500_000;
    const hole = [40, 5, 60, 5, 60, 15, 40, 15];
    const rings = Uint32Array.from({ length: count + 1 }, (_, i) => i * 4);
    const { at } = painted(
      {
        kind: "polygons",
        draw: polygonsDrawing,
        ...one,
        shapes: [{ coords: shapes(count, [2, 0, 98, 0, 98, 20, 2, 20], [50, 900], hole), rings }],
        colorIndex: Uint32Array.of(0),
        stroke: "#0000ff",
        strokeWidth: 4,
      },
      "Chrome",
    );
    expect([at(20, 10), at(40, 10), at(50, 10)]).toEqual([RED, BLUE, [0, 0, 0, 0]]);
  });

  it("paints overlapping translucent segments at one opacity", () => {
    const mark = { ...stroked, kind: "segments", draw: segmentDrawing, stroke: "#ff000080" };
    const coords = shapes(1_000_000, [5, 10, 95, 10], [50, 900], [5, 10, 95, 10]);
    const { at } = painted({ ...mark, count: coords.length / 4, coords }, "Chrome");
    expect(at(50, 10)).toEqual([255, 0, 0, 128]);
  });
});

describe("cut between runs", () => {
  /** 250 runs of 30 points, `step` pixels apart and `size` wide, every other one backward if `turned`. */
  function runs(step: number, size: number, turned = false): Polyline {
    const path = new Polyline();
    for (let run = 0; run < 250; run++) {
      path.break();
      for (let i = 0; i < 30; i++) {
        const along = turned && run % 2 ? 29 - i : i;
        path.push(0.35 + run * step + (along / 29) * size, 4 + (i % 2));
      }
    }
    return path;
  }
  const filled = { ...area, baseline: 16, fillOpacity: 0.5 };
  it.each<[string, object, number]>([
    ["areas apart", { ...filled, upper: runs(4, 2), lower: null }, 3],
    ["areas in shared pixels", { ...filled, upper: runs(0.7, 0.69), lower: null }, 1],
    [
      "opaque areas over each other, turning both ways",
      { ...filled, fillOpacity: 1, upper: runs(1, 1.5, true), lower: null },
      1,
    ],
    ["dashed lines", { ...stroked, strokeWidth: 1, dash: [3, 2], path: runs(4, 2) }, 3],
    ["translucent lines", { ...stroked, stroke: "#ff000080", path: runs(1, 4) }, 1],
  ])("draws %s as one path does", (_, mark, paths) => {
    const cut = painted(mark, "Firefox", 1000);
    expect(cut.paths).toBe(paths);
    expect(cut.data).toEqual(painted(mark, "whole", 1000).data);
  });
});

// Cut, dots would show where the edges of two paths share pixels.
it("fills opaque dots and markers Chrome can paint in one path", () => {
  const count = 100_000;
  const coords = shapes(count, [20.3, 10.3], [900, 900], [20.3, 10.6]);
  const mark = { ...dots, count, coords, fillOpacity: 1 };
  for (const draw of [pointDrawing, markerDrawing(GUIDE_KIT)]) {
    const context = document.createElement("canvas").getContext("2d")!;
    let fills = 0;
    context.fill = () => fills++;
    if (draw.canvas) draw.canvas(context, mark as never, {} as never);
    expect(fills).toBe(1);
  }
});
