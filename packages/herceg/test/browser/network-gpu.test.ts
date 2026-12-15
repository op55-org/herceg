// Networks the GPU painter draws (render/webgl-network.ts), in every engine.
//
// Parity: one scene painted by the GPU painter and by the Canvas path (the
// network geometry's `placed()`), compared as the tolerance in
// docs/architecture/rendering.md ("GPU networks") writes it:
// - pixels flat in both drawings (every channel within 2 levels over the
//   5 x 5 device pixels around them) within 4 levels a channel: each
//   composite rounds to 8 bits its own way;
// - each channel's mean over every 4 x 4 block of device pixels within 32
//   levels;
// - each color channel's ink over every 16 x 16 block (its pixels' distance
//   from the background, summed) within 15% of the larger's plus 0.3% of
//   the block's full ink;
// - in blocks where both drew at least 2% of the block's full ink, the
//   distance between its centers in the two, averaged weighted by the lesser
//   ink, within 0.12 device pixels.
// Leaving out links (the thinnest of them, or one a device pixel wide),
// arrowheads, bows, routes, dimmed links or nodes, or rings, moving nodes a
// device pixel (all one way, or every other one half a pixel each way), or
// changing their colors or stacking exceeds one of those bounds (the checks
// below). Chrome's Canvas drawings are made with its software rasterizer
// (see `paintBoth`). Over a whole network, where dozens of nodes composite
// in each pixel along its circle and bundles of links cross, nodes a pixel
// or two across are covered differently by each rasterizer (Chrome's two
// differ by up to 92 levels a block): there its links alone keep within 32
// levels, 25% of ink, and 0.12 pixels, and everything within 88 levels,
// 90%, and 1.25 pixels, which only gross faults exceed (nodes stacked the
// other way, rings or links left out); finer ones are told apart zoomed in.
// Other pixels, at edges, differ as the engines' antialiasing does: not
// bounded.
// Fixtures are networks of the threshold's work, most zoomed into, so nodes
// and links keep their sizes in pixels. Zoomed in, links stay within Skia's
// fixed-point range: Firefox's software Canvas strokes paths reaching tens
// of thousands of pixels off the canvas inexactly, where the GPU does not.

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { server } from "vitest/browser";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { networkDrawing } from "../../src/draw/network.ts";
import { estimateText } from "../../src/layout/text.ts";
import { GPU_WORK, graph } from "../../src/marks/graph.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { facet } from "../../src/model/facet.ts";
import { ChartModel } from "../../src/model/model.ts";
import { paintCanvas } from "../../src/render/canvas.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { cloudPainter, painterFor } from "../../src/render/webgl.ts";
import type { Geometry, NetworkGeometry, Scene } from "../../src/scene/scene.ts";
import { modelOf as chartModel } from "./helpers.ts";
import { hasWebGL2, watchStrokes } from "./webgl.ts";

// The page's WebGL contexts, so tests can count and lose them.
const contexts: WebGL2RenderingContext[] = [];
const getContext = OffscreenCanvas.prototype.getContext;
OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, ...args: unknown[]) {
  const context = (getContext as (...a: unknown[]) => unknown).apply(this, args);
  if (args[0] === "webgl2" && context) contexts.push(context as WebGL2RenderingContext);
  return context;
} as typeof getContext;

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** A seeded stream of numbers in [0, 1). */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Shape {
  nodes: number;
  links: number;
  directed?: boolean;
  /** Every how many links one runs the other way too, bowing apart (directed). */
  reciprocal?: number;
  /** One link in ten goes to any node, across the circle. */
  far?: boolean;
  /** Runs of the circle colored apart, six unless given. */
  groups?: number;
  layout?: "circular" | "layered" | "force";
}

/**
 * Fixtures are drawn for networks of 10,000 nodes: networks of the
 * threshold's work have this many times their nodes and links, and are
 * viewed this many times closer, which keeps nodes as far apart in pixels.
 */
const SCALE = GPU_WORK / 10_000;
/** A shape of a 10,000-node fixture, at the threshold's size. */
const sized = (shape: Shape): Shape => ({
  ...shape,
  nodes: shape.nodes * SCALE,
  links: shape.links * SCALE,
});
/** The name of the node that is the `i`-th of 10,000, in a sized network. */
const nth = (i: number) => `n${i * SCALE}`;

/**
 * A network of nodes in six groups (runs of the circle) unless given, of eleven sizes:
 * each node linked to the next three on the circle (with `far`, one link in
 * ten to any node), of five values. Directed, every `reciprocal`-th short
 * link runs the other way too, so the pair bows apart.
 */
function network(shape: Shape) {
  const { nodes, links, directed = false, reciprocal = 0, layout = "circular", groups = 6 } = shape;
  const next = random(7);
  const source: string[] = [];
  const target: string[] = [];
  const value: number[] = [];
  for (let i = 0; i < links; i++) {
    const s = Math.floor(i / 3) % nodes;
    const far = shape.far === true && i % 10 === 9;
    let t = far ? Math.floor(next() * nodes) : (s + 1 + (i % 3)) % nodes;
    // Layered: layers of 100 nodes, linked to the next layer, one in three
    // to the one after (bending past the layer between).
    if (layout === "layered") t = s + 100 + (i % 3 === 2 ? 100 : 0) + ((i * 37) % 100) - (s % 100);
    if (t === s || t >= nodes) continue;
    source.push(`n${s}`);
    target.push(`n${t}`);
    value.push(1 + Math.floor(next() * 5));
    if (reciprocal && !far && i % reciprocal === 0) {
      source.push(`n${t}`);
      target.push(`n${s}`);
      value.push(2);
    }
  }
  const names = Array.from({ length: nodes }, (_, i) => `n${i}`);
  const nodeTable = table({
    name: names,
    group: names.map((_, i) => `g${Math.floor((i * groups) / nodes)}`),
    size: names.map((_, i) => (i * 37) % 11),
  });
  // Links in two halves, for facet panels.
  const half = source.map((_, i) => (i % 2 ? "odd" : "even"));
  const mark = graph(table({ s: source, t: target, w: value, half }), {
    source: "s",
    target: "t",
    value: "w",
    directed,
    labels: false,
    // In input order around the circle, so links to the next nodes stay short.
    layout: layout === "circular" ? { type: "circular", sort: "input" } : layout,
    nodes: nodeTable,
    node: "name",
    color: "group",
    size: "size",
  });
  return { mark, nodes: nodeTable, rows: { source, target, value } };
}

/** A model of `mark` at `ratio`, its view zoomed `zoom` times about the node named `around`. */
function modelOf(mark: ChartMark, ratio: number, zoom = 1, around = "n0") {
  const model = new ChartModel({ marks: [mark] });
  model.setSize(600, 400, ratio);
  model.scene(estimateText, true);
  if (zoom !== 1) {
    const layout = model.items!.records[0]!.layout!;
    const { px, py } = layout.item(layout.indexOf(JSON.stringify([0, around])));
    const { x, y } = layout.plane!;
    const view = (scale: typeof x, at: number) => {
      const [lo, hi] = scale.domain as readonly number[];
      const half = (hi! - lo!) / zoom / 2;
      return [scale.invert(at) - half, scale.invert(at) + half] as const;
    };
    model.items!.setView({ x: view(x, px), y: view(y, py) }, undefined);
  }
  return model;
}

function networkIn(scene: Scene): NetworkGeometry | undefined {
  return scene.panels.flatMap((p) => p.marks).find((m) => m.kind === "network") as
    | NetworkGeometry
    | undefined;
}

/**
 * Records what the GPU painter is asked to draw, and whether it drew it,
 * until `stop()`; with `change`, the painter is handed the network it makes.
 */
function watchPainter(change?: (mark: NetworkGeometry) => NetworkGeometry) {
  const painter = cloudPainter()!;
  const paint = painter.paintNetwork.bind(painter);
  type Args = Parameters<typeof paint>;
  const calls: {
    args: Args;
    mark: NetworkGeometry;
    owner: object;
    at: Float32Array;
    drew: boolean;
  }[] = [];
  painter.paintNetwork = (...args: Args) => {
    const [context, mark, plot, ratio, owner] = args;
    const at = Float32Array.from(mark.at);
    const drew = paint(context, change ? change(mark) : mark, plot, ratio, owner);
    calls.push({ args, mark, owner, at, drew });
    return drew;
  };
  return { painter, calls, stop: () => (painter.paintNetwork = paint) };
}

/** Changes to a scene's networks: as the GPU painter is handed them, and to what the Canvas path draws. */
interface Changes {
  gpu?: (mark: NetworkGeometry) => NetworkGeometry;
  cpu?: (placed: Geometry[]) => Geometry[];
}

/**
 * The scene's pixels painted with the GPU painter (as it pleases) and
 * without it, each with `changes`, and its background's levels.
 */
function paintBoth(model: ChartModel, changes: Changes = {}) {
  const scene = model.scene(estimateText, true);
  const { painter, calls, stop } = watchPainter(changes.gpu);
  const pixels = (withPainter: boolean) => {
    const canvas = document.createElement("canvas");
    // Chrome picks each canvas's rasterizer itself: the GPU's, covering
    // paths with four samples, where it has a GPU and the page has not used
    // up its canvases' share, else its software one, covering them exactly
    // (on CI, and in some canvases after other files'). Over a whole network
    // the two differ by up to 92 levels a block. Pinned to the software one,
    // which every machine has, both drawings are made alike every run.
    // Firefox draws alike either way; WebKit keeps a canvas's rasterizer
    // (and its software one takes seconds over a whole network).
    if (server.browser === "chromium") canvas.getContext("2d", { willReadFrequently: true });
    paintCanvas(canvas, scene, withPainter ? { painter, owner: model } : {});
    return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  };
  const networks = scene.panels
    .flatMap((p) => p.marks)
    .filter((m): m is NetworkGeometry => m.kind === "network");
  const placed = networks.map((m) => m.placed);
  try {
    const gpu = pixels(true);
    const { cpu: change } = changes;
    if (change)
      networks.forEach((m, i) => {
        m.placed = () => change(placed[i]!());
      });
    const background = levelsOf(scene.theme.background);
    return { scene, gpu, cpu: pixels(false), background, drew: calls.map((call) => call.drew) };
  } finally {
    networks.forEach((m, i) => {
      m.placed = placed[i]!;
    });
    stop();
    painter.release(model);
  }
}

/** How two drawings differ, as the tolerance reads them, and how much of them is drawn. */
function differences(a: ImageData, b: ImageData, background: readonly number[]) {
  const { width: w, height: h } = a;
  const flatAt = (data: Uint8ClampedArray, x: number, y: number) => {
    for (let c = 0; c < 4; c++) {
      let lo = 255;
      let hi = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const v = data[((y + dy) * w + x + dx) * 4 + c]!;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      if (hi - lo > 2) return false;
    }
    return true;
  };
  let flat = 0;
  let inked = 0;
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = (y * w + x) * 4;
      // Drawn in either: Chrome's Canvas leaves piles of tiny ringed nodes nearly white.
      const sum = (d: Uint8ClampedArray) => d[i]! + d[i + 1]! + d[i + 2]!;
      if (Math.min(sum(a.data), sum(b.data)) < 750) inked++;
      if (!flatAt(a.data, x, y) || !flatAt(b.data, x, y)) continue;
      for (let c = 0; c < 4; c++) flat = Math.max(flat, Math.abs(a.data[i + c]! - b.data[i + c]!));
    }
  let block = 0;
  for (let y = 0; y + 4 <= h; y += 4)
    for (let x = 0; x + 4 <= w; x += 4)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < 4; dy++)
          for (let dx = 0; dx < 4; dx++) {
            const i = ((y + dy) * w + x + dx) * 4 + c;
            sum += a.data[i]! - b.data[i]!;
          }
        block = Math.max(block, Math.abs(sum) / 16);
      }
  // A 16 x 16 block's ink in each color channel (its pixels' distance from
  // the background), all of it, and where it is: its weights' sums over x and y.
  const inkOf = (data: Uint8ClampedArray, x: number, y: number) => {
    const ink = [0, 0, 0, 0, 0, 0];
    for (let dy = 0; dy < 16; dy++)
      for (let dx = 0; dx < 16; dx++) {
        const i = ((y + dy) * w + x + dx) * 4;
        let all = 0;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(data[i + c]! - background[c]!);
          ink[c]! += d;
          all += d;
        }
        ink[3]! += all;
        ink[4]! += all * dx;
        ink[5]! += all * dy;
      }
    return ink;
  };
  // 2% of a block's full ink, added to the larger: 15% of the sum is 15% of
  // the larger plus 0.3% of full, so nearly empty blocks are not judged on a pixel.
  const floor = 0.02 * 16 * 16 * 255;
  let ink = 0;
  const moved = [0, 0];
  for (let y = 0; y + 16 <= h; y += 16)
    for (let x = 0; x + 16 <= w; x += 16) {
      const [p, q] = [inkOf(a.data, x, y), inkOf(b.data, x, y)];
      for (let c = 0; c < 3; c++)
        ink = Math.max(ink, Math.abs(p[c]! - q[c]!) / (Math.max(p[c]!, q[c]!) + floor));
      // Where both drew 2% of the block's full ink (all three channels'), how
      // far apart their ink's centers are, weighted by the lesser ink.
      const weight = Math.min(p[3]!, q[3]!);
      if (weight < 3 * floor) continue;
      const apart = Math.hypot(p[4]! / p[3]! - q[4]! / q[3]!, p[5]! / p[3]! - q[5]! / q[3]!);
      moved[0]! += apart * weight;
      moved[1]! += weight;
    }
  const shift = moved[1] ? moved[0]! / moved[1] : 0;
  return { flat, block, ink, shift, inked: inked / (w * h) };
}

/** The RGBA levels of `color` painted on a canvas. */
function levelsOf(color: string): number[] {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!;
  if (color !== "transparent") {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
  }
  return [...context.getImageData(0, 0, 1, 1).data];
}

const same = (a: ImageData, b: ImageData) => a.data.every((v, i) => v === b.data[i]);

/** Highlights every third node of the network, as a selection would. */
function highlight(model: ChartModel, nodes: ReturnType<typeof network>["nodes"]) {
  const held = Uint8Array.from({ length: nodes.length }, (_, i) => (i % 3 === 0 ? 1 : 0));
  model.layoutHighlight = (t) => (t === (nodes as never) ? held : undefined);
}

/**
 * The largest differences the tolerance allows (see the top of the file):
 * zoomed in, over a whole network's links alone, and over a whole
 * network's piled-up nodes.
 */
const ZOOMED = { block: 32, ink: 0.15, shift: 0.12 };
const LINKS = { block: 32, ink: 0.25, shift: 0.12 };
const WHOLE = { block: 88, ink: 0.9, shift: 1.25 };
type Bounds = typeof ZOOMED;

const within = (found: ReturnType<typeof differences>, bounds: Bounds) =>
  found.flat <= 4 &&
  found.block <= bounds.block &&
  found.ink <= bounds.ink &&
  found.shift <= bounds.shift;

/** A network's links alone, and its nodes alone, as both paths draw them. */
const linksAlone: Changes = {
  gpu: (mark) => ({ ...mark, sketch: { ...mark.sketch, runs: [] } }),
  cpu: (placed) => placed.filter((g) => g.kind !== "point"),
};
const nodesAlone: Changes = {
  gpu: (mark) => ({ ...mark, strokes: [] }),
  cpu: (placed) => placed.filter((g) => g.kind === "point"),
};

describe.skipIf(!hasWebGL2())("networks on the GPU, against the Canvas path", () => {
  // As a chart drawing a large network loads it.
  beforeAll(() => painterFor(4));
  type Before = (model: ChartModel, nodes: ReturnType<typeof network>["nodes"]) => void;
  interface Case {
    shape: Shape;
    zoom: number;
    /** The node the view is zoomed about. */
    at?: string;
    /** The tolerance's bounds, `ZOOMED` unless given. */
    bounds?: Bounds;
    /** What of the network both paths draw, all of it unless given. */
    changes?: Changes;
    before?: Before;
  }
  const directed = sized({ nodes: 10_000, links: 30_000, directed: true, reciprocal: 3 });
  const selected: Case = {
    shape: sized({ nodes: 10_000, links: 30_000, directed: true, reciprocal: 5 }),
    zoom: 120 * SCALE,
    at: nth(1234),
    before: highlight,
  };
  // Its layout is a wide, flat band: zoomed far enough for the routes to show between nodes.
  const routed: Case = {
    shape: sized({ nodes: 10_000, links: 20_000, layout: "layered" }),
    // As close as float32 positions reach at a pixel ratio of 2.
    zoom: 300 * SCALE,
    at: nth(5050),
  };
  const stacked: Case = { shape: directed, zoom: 20 * SCALE, at: nth(1234) };
  const whole = { shape: sized({ nodes: 10_000, links: 20_000, far: true }), zoom: 1 };
  const cases: [string, Case][] = [
    [
      "links of several widths and colors",
      { shape: sized({ nodes: 10_000, links: 30_000 }), zoom: 120 * SCALE, at: nth(1234) },
    ],
    ["arrows and bowed pairs", { shape: directed, zoom: 120 * SCALE, at: nth(1234) }],
    [
      "hidden groups",
      {
        // Small groups, so the threshold's work is drawn with one hidden.
        shape: sized({ nodes: 10_000, links: 30_000, groups: 24 }),
        zoom: 120 * SCALE,
        // The boundary between the hidden group and the next.
        at: `n${Math.ceil((10_000 * SCALE) / 24)}`,
        before: (model) => {
          model.hidden.add(JSON.stringify({ mark: 0, group: "g0" }));
        },
      },
    ],
    ["a highlighted selection", selected],
    ["routes through bend points", routed],
    ["overlapping nodes in stacks", stacked],
    // Every pixel along its circle composites dozens of nodes, and bundles
    // of links cross: each within the bound the engines' own drawings keep.
    ["the whole network", { ...whole, bounds: WHOLE }],
    ["the whole network's links", { ...whole, bounds: LINKS, changes: linksAlone }],
    ["the whole network's nodes", { ...whole, bounds: WHOLE, changes: nodesAlone }],
  ];
  for (const ratio of [1, 2])
    for (const [name, { shape, zoom, at, bounds = ZOOMED, changes, before }] of cases)
      it(`match at a pixel ratio of ${ratio}: ${name}`, () => {
        const { mark, nodes } = network(shape);
        const model = modelOf(mark, ratio, zoom, at);
        before?.(model, nodes);
        const { gpu, cpu, background, drew } = paintBoth(model, changes);
        expect(drew, "the GPU painter drew the network").toEqual([true]);
        const found = differences(gpu, cpu, background);
        // The network is drawn, and the view not off it.
        expect(found.inked).toBeGreaterThan(0.005);
        expect(found.flat).toBeLessThanOrEqual(4);
        expect(found.block).toBeLessThanOrEqual(bounds.block);
        expect(found.ink).toBeLessThanOrEqual(bounds.ink);
        expect(found.shift).toBeLessThanOrEqual(bounds.shift);
      });

  // The tolerance fails a GPU drawing that leaves out, moves, or recolors any part of a network.
  type Fault = (mark: NetworkGeometry, ratio: number) => NetworkGeometry;
  /** Nodes in each run the other way round: the last drawn first. */
  const reversed: Fault = (mark) => {
    const { runs } = mark.sketch;
    const [nodes, radii, colors] = [mark.sketch.nodes, mark.sketch.radii, mark.sketch.colors].map(
      (v) => v.slice(),
    ) as [Int32Array, Float32Array, Uint8Array];
    let at = 0;
    for (const { count } of runs) {
      for (const v of [nodes, radii, colors]) v.subarray(at, at + count).reverse();
      at += count;
    }
    return { ...mark, sketch: { ...mark.sketch, nodes, radii, colors } };
  };
  const faults: [string, Fault, Case][] = [
    ["without every link", (mark) => ({ ...mark, strokes: [] }), selected],
    [
      "without the thinnest links",
      (mark) => {
        const thinnest = Math.min(...mark.strokes.map((stroke) => stroke.width));
        return { ...mark, strokes: mark.strokes.filter((stroke) => stroke.width > thinnest) };
      },
      selected,
    ],
    [
      "without arrowheads",
      (mark) => ({ ...mark, strokes: mark.strokes.map((s) => ({ ...s, arrow: undefined })) }),
      selected,
    ],
    [
      "without bowed links' curves",
      (mark) => ({ ...mark, strokes: mark.strokes.filter((s) => !s.curves) }),
      selected,
    ],
    [
      "without routes' chords",
      (mark) => ({ ...mark, strokes: mark.strokes.map((s) => ({ ...s, segments: undefined })) }),
      routed,
    ],
    [
      "without dimmed links",
      (mark) => {
        const lit = Math.max(...mark.strokes.map((stroke) => stroke.opacity));
        return { ...mark, strokes: mark.strokes.filter((stroke) => stroke.opacity === lit) };
      },
      selected,
    ],
    [
      "without dimmed nodes",
      (mark) => {
        const lit = Math.max(...mark.sketch.runs.map((run) => run.opacity));
        const runs = mark.sketch.runs.map((run) =>
          run.opacity < lit ? { ...run, opacity: 0 } : run,
        );
        return { ...mark, sketch: { ...mark.sketch, runs } };
      },
      selected,
    ],
    ["without rings", (mark) => ({ ...mark, ring: { ...mark.ring, width: 0 } }), stacked],
    [
      "with nodes a device pixel to the right",
      (mark, ratio) => {
        const at = Float64Array.from(mark.at, (v, i) => (i % 2 ? v : v + 1 / ratio));
        return { ...mark, at, revision: `${mark.revision} moved` };
      },
      selected,
    ],
    [
      "with nodes a device pixel apart, every other one each way",
      (mark, ratio) => {
        const at = Float64Array.from(mark.at, (v, i) =>
          i % 2 ? v : v + (i % 4 ? 0.5 : -0.5) / ratio,
        );
        return { ...mark, at, revision: `${mark.revision} moved` };
      },
      selected,
    ],
    [
      "with nodes' colors swapped",
      (mark) => {
        const runs = mark.sketch.runs.map((run) => ({
          ...run,
          palette: [...run.palette.slice(1), ...run.palette.slice(0, 1)],
        }));
        return { ...mark, sketch: { ...mark.sketch, runs } };
      },
      selected,
    ],
    ["with nodes stacked the other way", reversed, stacked],
  ];
  for (const ratio of [1, 2])
    for (const [fault, change, { shape, zoom, at, before }] of faults)
      it(`fail the tolerance at a pixel ratio of ${ratio} ${fault}`, () => {
        const { mark, nodes } = network(shape);
        const model = modelOf(mark, ratio, zoom, at);
        before?.(model, nodes);
        const { gpu, cpu, background, drew } = paintBoth(model, {
          gpu: (drawn) => change(drawn, ratio),
        });
        expect(drew).toEqual([true]);
        const found = differences(gpu, cpu, background);
        expect(within(found, ZOOMED), JSON.stringify(found)).toBe(false);
      });

  it("fail the tolerance without a link a device pixel wide", () => {
    // A mid-gray link half a pixel wide at a pixel ratio of 2, in one drawing only.
    const blank = new ImageData(600, 400);
    blank.data.fill(255);
    const drawn = new ImageData(Uint8ClampedArray.from(blank.data), 600, 400);
    for (let x = 100; x < 500; x++) drawn.data.set([128, 128, 128, 255], (200 * 600 + x) * 4);
    const found = differences(blank, drawn, [255, 255, 255, 255]);
    expect(found.flat).toBe(0);
    expect(found.ink).toBeGreaterThan(ZOOMED.ink);
  });

  it("draw a short link's arrowhead whole where it reaches behind its source", () => {
    // A link a pixel long to a node 8.3 pixels in radius: its arrowhead's
    // tip, and its sides, lie behind its source.
    const mark: NetworkGeometry = {
      kind: "network",
      key: "short",
      draw: networkDrawing,
      at: Float64Array.of(50, 50, 51, 50),
      revision: "short",
      unzoomed: { revision: "short", at: () => Float64Array.of(50, 50, 51, 50) },
      sketch: {
        ends: Int32Array.of(0, 1),
        tips: Float32Array.of(8.3),
        nodes: new Int32Array(0),
        radii: new Float32Array(0),
        colors: new Uint8Array(0),
        runs: [],
      },
      strokes: [
        {
          first: 0,
          count: 1,
          width: 0.5,
          color: "#000",
          opacity: 1,
          arrow: [3.6, (24 * Math.PI) / 180],
        },
      ],
      ring: { color: "#fff", width: 1 },
      count: 1,
      placed: () => [],
    };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 200;
    const context = canvas.getContext("2d")!;
    context.setTransform(2, 0, 0, 2, 0, 0);
    const painter = cloudPainter()!;
    const owner = {};
    try {
      expect(
        painter.paintNetwork(context, mark, { x: 0, y: 0, width: 100, height: 100 }, 2, owner),
      ).toBe(true);
    } finally {
      painter.release(owner);
    }
    // The arrowhead's sides end 39.4 pixels across; its tip is at 42.7.
    const alpha = (x0: number, x1: number) => {
      const { data } = context.getImageData(x0 * 2, 96, (x1 - x0) * 2, 8);
      return Math.max(...data.filter((_, i) => i % 4 === 3));
    };
    expect(alpha(39.5, 42), "the arrowhead's sides").toBeGreaterThan(64);
    expect(alpha(43, 50), "the link and the tip").toBeGreaterThan(64);
    expect(alpha(30, 38.5), "nothing beyond the sides").toBe(0);
  });

  it("are drawn by the GPU from the threshold's work, and on Canvas just under it", () => {
    // Work counts a drawn node one and a drawn link a twentieth.
    const nodes = GPU_WORK - 1000;
    const under = network({ nodes, links: 1000 * 20 - 20 });
    const model = modelOf(under.mark, 2);
    expect(networkIn(model.scene(estimateText, true))).toBeUndefined();
    const { gpu, cpu, drew } = paintBoth(model);
    expect(drew).toEqual([]);
    expect(same(gpu, cpu), "the same pixels, with the painter or without").toBe(true);
    const over = paintBoth(modelOf(network({ nodes, links: 1000 * 20 }).mark, 2));
    expect(over.drew).toEqual([true]);
  });

  it("are drawn by the GPU in each facet panel", () => {
    const { mark } = network(sized({ nodes: 10_000, links: 30_000 }));
    const model = new ChartModel({ marks: [mark], facet: facet("half") });
    model.setSize(600, 400, 2);
    // Whole networks: everything, and their links alone.
    for (const [changes, bounds] of [
      [{}, WHOLE],
      [linksAlone, LINKS],
    ] as const) {
      const { gpu, cpu, background, drew } = paintBoth(model, changes);
      expect(drew, "each panel's network").toEqual([true, true]);
      const found = differences(gpu, cpu, background);
      expect(within(found, bounds), JSON.stringify(found)).toBe(true);
    }
  });

  it("are drawn on Canvas where positions are beyond the GPU's precision", () => {
    const { mark } = network(sized({ nodes: 10_000, links: 30_000 }));
    // Zoomed this far, the circle's far side is millions of device pixels away.
    const model = modelOf(mark, 2, 20_000 * SCALE, nth(1234));
    const before = cloudPainter()!.bytes;
    const { gpu, cpu, drew } = paintBoth(model);
    expect(drew).toEqual([false]);
    expect(same(gpu, cpu), "the Canvas path's pixels").toBe(true);
    expect(cloudPainter()!.bytes, "nothing uploaded for it").toBe(before);
  });

  it("are drawn on Canvas while two nodes stand at one place", () => {
    const { mark } = network(sized({ nodes: 10_000, links: 30_000 }));
    const model = modelOf(mark, 2, 120 * SCALE, nth(1234));
    const items = model.items!;
    const layout = items.records[0]!.layout!;
    const [first, second] = [nth(1234), `n${1234 * SCALE + 1}`];
    const { px, py } = layout.item(layout.indexOf(JSON.stringify([0, first])));
    const place = { x: layout.plane!.x.invert(px), y: layout.plane!.y.invert(py) };
    // Two neighbors on the circle, both linked to the nodes on either side: those links coincide.
    items.setItemPosition(JSON.stringify([0, first]), place);
    items.setItemPosition(JSON.stringify([0, second]), place);
    const before = cloudPainter()!.bytes;
    const { gpu, cpu, drew } = paintBoth(model);
    expect(drew).toEqual([false]);
    expect(same(gpu, cpu), "the Canvas path's pixels").toBe(true);
    expect(cloudPainter()!.bytes, "nothing uploaded for it").toBe(before);
    // Apart again, drawn by the GPU.
    items.setItemPosition(JSON.stringify([0, second]), { x: place.x + 1, y: place.y });
    expect(paintBoth(model).drew).toEqual([true]);
  });

  it("are drawn on Canvas while two links of one stroke run along one line", () => {
    const { mark, rows } = network(sized({ nodes: 10_000, links: 30_000 }));
    const value = (s: number, t: number) =>
      rows.value[rows.source.findIndex((x, i) => x === `n${s}` && rows.target[i] === `n${t}`)];
    // A node whose links to the next two on the circle are of one value: one stroke.
    let a = 1234 * SCALE;
    while (value(a, a + 1) !== value(a, a + 2)) a++;
    const model = modelOf(mark, 2, 120 * SCALE, `n${a}`);
    const items = model.items!;
    const layout = items.records[0]!.layout!;
    const { px, py } = layout.item(layout.indexOf(JSON.stringify([0, `n${a}`])));
    const { x, y } = layout.plane!;
    const step = x.invert(px + 20) - x.invert(px);
    const put = (node: number, along: number, off = 0) =>
      items.setItemPosition(JSON.stringify([0, `n${node}`]), {
        x: x.invert(px) + along * step,
        y: y.invert(py) + off * step,
      });
    // In a row: the link to the next node runs along the link to the one after.
    put(a, 0);
    put(a + 1, 1);
    put(a + 2, 2);
    const before = cloudPainter()!.bytes;
    const { gpu, cpu, drew } = paintBoth(model);
    expect(drew).toEqual([false]);
    expect(same(gpu, cpu), "the Canvas path's pixels").toBe(true);
    expect(cloudPainter()!.bytes, "nothing uploaded for it").toBe(before);
    // Off the line, drawn by the GPU.
    put(a + 1, 1, 1);
    expect(paintBoth(model).drew).toEqual([true]);
  });

  it("pick and inspect as on Canvas", () => {
    const shape = sized({ nodes: 10_000, links: 30_000, directed: true, reciprocal: 3 });
    const onGpu = modelOf(network(shape).mark, 2, 60 * SCALE, nth(1234));
    const onCpu = modelOf(network(shape).mark, 2, 60 * SCALE, nth(1234));
    const drawn = networkIn(onGpu.scene(estimateText, true))!;
    expect(drawn, "drawn by the GPU").toBeDefined();
    expect(networkIn(onCpu.scene(estimateText, false))).toBeUndefined();
    // Over nodes, between them, and on links.
    const where: [number, number][] = [];
    for (let i = 0; i < 300; i += 7) where.push([(i * 13) % 600, (i * 29) % 400]);
    for (const node of [1230, 1233, 1236].map((i) => i * SCALE))
      where.push([drawn.at[node * 2]!, drawn.at[node * 2 + 1]!]);
    const read = (model: ChartModel) =>
      where.map(([x, y]) => {
        const found = model.inspect(x, y, "nearest");
        return found?.axis === "item" ? found.key : undefined;
      });
    const picked = read(onGpu);
    expect(picked.filter(Boolean).length, "nodes and links picked").toBeGreaterThan(3);
    expect(picked).toEqual(read(onCpu));
  });
});

describe.skipIf(!hasWebGL2())("live charts of networks on the GPU", () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement("div");
    host.style.cssText = "width:600px;height:400px";
    document.body.append(host);
  });
  afterEach(() => host.remove());

  it("upload each frame's positions while laying out, and only when they move", async () => {
    const watched = watchPainter();
    const gl = contexts.at(-1)!;
    const uploads: Float32Array[] = [];
    const upload = gl.texSubImage2D.bind(gl) as (...args: unknown[]) => void;
    gl.texSubImage2D = ((...args: unknown[]) => {
      if (args[7] === gl.FLOAT) uploads.push(Float32Array.from(args[8] as Float32Array));
      upload(...args);
    }) as typeof gl.texSubImage2D;
    try {
      const { mark } = network(sized({ nodes: 10_000, links: 15_000, layout: "force" }));
      const chart = createChart(host, { marks: [mark] });
      const revisions = () => new Set(watched.calls.map((call) => call.mark.revision)).size;
      for (let i = 0; i < 600 && revisions() < 4 && chart.loading; i++) await frame();
      // Drawn once more as it was: nothing to upload.
      const last = watched.calls.at(-1)!;
      watched.painter.paintNetwork(...last.args);
      const { calls } = watched;
      expect(revisions(), "frames of several positions").toBeGreaterThanOrEqual(3);
      expect(calls.every((call) => call.drew)).toBe(true);
      // One upload a new revision, of that frame's positions.
      let k = 0;
      calls.forEach((call, i) => {
        if (i > 0 && call.mark.revision === calls[i - 1]!.mark.revision) return;
        const sent = uploads[k++]!;
        expect(sent.subarray(0, call.at.length)).toEqual(call.at);
      });
      expect(k).toBe(uploads.length);
      expect(calls.at(-1)!.mark.revision).toBe(calls.at(-2)!.mark.revision);
      chart.destroy();
    } finally {
      gl.texSubImage2D = upload as typeof gl.texSubImage2D;
      watched.stop();
    }
    // Laying out 10,000 nodes for several frames: 1.3-1.9 s here, about 12 s
    // on CI's Chrome runners, past the 15 s default under load.
  }, 40_000);

  it("reuse the page's painter on the first frame and release each chart's uploads", async () => {
    const watched = watchPainter();
    const before = watched.painter.bytes;
    const made = contexts.length;
    const second = document.createElement("div");
    second.style.cssText = "position:fixed;top:0;left:0;width:600px;height:400px";
    document.body.append(second);
    const strokes = watchStrokes();
    try {
      const one = createChart(host, {
        marks: [network(sized({ nodes: 10_000, links: 20_000 })).mark],
      });
      await one.loading;
      expect(watched.calls.some((c) => c.owner === one && c.drew)).toBe(true);
      const two = createChart(second, {
        marks: [network(sized({ nodes: 10_000, links: 20_000, directed: true })).mark],
      });
      // The second chart has already drawn, without placing links or nodes on the CPU.
      expect(strokes.on(two.root.querySelector("canvas")!)).toBe(0);
      expect(watched.calls.some((c) => c.owner === two && c.drew)).toBe(true);
      await two.loading;
      expect(contexts.length, "no context of their own").toBe(made);
      const both = watched.painter.bytes;
      expect(both).toBeGreaterThan(before);
      one.destroy();
      expect(watched.painter.bytes).toBeLessThan(both);
      expect(watched.painter.bytes).toBeGreaterThan(before);
      two.destroy();
      expect(watched.painter.bytes).toBe(before);
    } finally {
      strokes.stop();
      watched.stop();
      second.remove();
    }
  });

  it("draw in SVG and in exports without the GPU", async () => {
    const watched = watchPainter();
    const before = watched.painter.bytes;
    try {
      const { mark } = network(sized({ nodes: 10_000, links: 20_000 }));
      const svg = createChart(host, { marks: [mark], renderer: "svg" });
      await svg.loading;
      expect(watched.calls).toEqual([]);
      expect(networkIn(chartModel(svg).scene(estimateText, false))).toBeUndefined();
      expect(host.querySelector("svg path")).not.toBeNull();
      svg.destroy();
      const canvas = createChart(host, { marks: [mark] });
      await canvas.loading;
      canvas.render();
      expect(watched.calls.at(-1)?.drew, "drawn by the GPU").toBe(true);
      // Exports draw what the Canvas path does, as SVG: the same as the SVG chart's.
      const exported = canvas.toSVG();
      const rendered = renderToSVG({
        marks: [network(sized({ nodes: 10_000, links: 20_000 })).mark],
        width: 600,
        height: 400,
      });
      for (const drawn of [exported, rendered]) {
        expect(drawn).not.toMatch(/<image/);
        expect((drawn.match(/<path/g) ?? []).length).toBeGreaterThan(3);
      }
      canvas.destroy();
      expect(watched.painter.bytes).toBe(before);
    } finally {
      watched.stop();
    }
  });

  it("draw on Canvas while the context is lost, and on the GPU again after", async () => {
    const watched = watchPainter();
    const { mark } = network(sized({ nodes: 10_000, links: 20_000 }));
    const chart = createChart(host, { marks: [mark] });
    await chart.loading;
    chart.render();
    expect(watched.calls.at(-1)?.drew).toBe(true);
    const lost = watched.painter;
    watched.stop();
    contexts.at(-1)!.getExtension("WEBGL_lose_context")!.loseContext();
    await expect.poll(() => lost.usable).toBe(false);
    // The frame drawing while the old painter is lost draws on Canvas.
    expect(lost.paintNetwork(...watched.calls.at(-1)!.args)).toBe(false);
    // The next frame draws on Canvas while the chart loads a painter on a new context.
    const fresh = watchPainter();
    try {
      expect(fresh.painter).not.toBe(lost);
      host.style.width = "560px";
      chart.render();
      expect(fresh.calls).toEqual([]);
      expect(host.querySelector("canvas")!.width).toBeGreaterThan(0);
      await chart.loading;
      expect(fresh.calls.at(-1)?.drew, "a new context draws it").toBe(true);
      chart.destroy();
      expect(fresh.painter.bytes).toBe(0);
    } finally {
      fresh.stop();
    }
  });
});
