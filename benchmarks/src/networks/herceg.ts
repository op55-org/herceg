// Herceg's network chart for the network page: a `graph` mark on a Canvas
// chart that pans and zooms, nodes from a table of their names (so node i
// is drawn i-th), links read in place as encoded categories.
//
// Herceg has no public read of where it drew a network's nodes (networks
// publish no item geometry), so this adapter observes the measured mark:
// it keeps the result of the mark's last `draw` (its packed node
// geometry and its plane's scales) and takes it as drawn at the chart's
// `render` event, which follows that frame's painting. It reads, and
// copies nothing. Painting is timed by wrapping the Canvas painters of the
// geometry networks draw (points, segments, text, shapes), and the scene
// by the mark's `draw`, for the drawing share of pan frames.

import { type Chart, createChart, encodedCategory, graph, table } from "herceg";
import { textDrawing } from "../../../packages/herceg/src/draw/labels.ts";
import { pointDrawing } from "../../../packages/herceg/src/draw/point.ts";
import { segmentDrawing } from "../../../packages/herceg/src/draw/segments.ts";
import { shapesDrawing } from "../../../packages/herceg/src/draw/shapes.ts";
import type { LayoutFrame, LayoutResult } from "../../../packages/herceg/src/marks/layout-mark.ts";
import type { PointGeometry, SegmentGeometry } from "../../../packages/herceg/src/scene/scene.ts";
import { readoutText } from "../page/adapter.ts";
import type { DrawnNodes, DrawnView } from "../page/expect.ts";
import type { Network } from "./graphs.ts";
import type { FixedPlaces, NetworkChart, NetworkLibrary, Spent } from "./library.ts";

/** Herceg picks a node within this many pixels of its circle (marks/graph.ts `REACH`). */
const REACH = 4;

const spent: Spent = { paint: 0, scene: 0 };
/** Wraps a drawing's Canvas painter to add its time to `spent.paint`; once per page. */
function timePainter(drawing: { canvas?: (...args: never[]) => unknown }): void {
  const paint = drawing.canvas;
  if (!paint || (paint as { timed?: true }).timed) return;
  const timed = function (this: unknown, ...args: never[]) {
    const start = performance.now();
    try {
      return paint.apply(this, args);
    } finally {
      spent.paint += performance.now() - start;
    }
  };
  (timed as { timed?: true }).timed = true;
  drawing.canvas = timed;
}
for (const drawing of [pointDrawing, segmentDrawing, textDrawing, shapesDrawing])
  timePainter(drawing as { canvas?: (...args: never[]) => unknown });

function mount(host: HTMLElement, network: Network): NetworkChart {
  const links = table({
    s: encodedCategory(network.source, network.names),
    t: encodedCategory(network.target, network.names),
  });
  const nodes = table({ name: network.names });
  const mark = graph(links, { source: "s", target: "t", nodes, node: "name" });
  // The measured mark's draws, kept until the chart says it drew.
  let latest: LayoutResult | undefined;
  const observed = mark as unknown as { draw(frame: LayoutFrame): LayoutResult };
  const draw = observed.draw.bind(mark);
  observed.draw = (frame) => {
    const start = performance.now();
    latest = draw(frame);
    spent.scene += performance.now() - start;
    return latest;
  };
  let draws = 0;
  let shown: LayoutResult | undefined;
  let laid = false;
  let rect = host.getBoundingClientRect();
  const onRender = () => {
    draws++;
    shown = latest;
    rect = chart.root.getBoundingClientRect();
  };
  const chart: Chart = createChart(host, {
    marks: [mark],
    renderer: "canvas",
    interaction: { pan: true, zoom: true },
    locale: "en-US",
    errorMode: "throw",
  });
  chart.on("error", ({ error }) => reportError(error));
  chart.on("render", onRender);
  // A chart draws its first frame before `createChart` returns.
  if (chart.drawnRevision !== undefined) onRender();
  const geometryOf = () => {
    const geometry = shown?.geometry ?? [];
    const points = geometry.find(
      (g): g is PointGeometry => g.kind === "point" && g.key === "graph-nodes",
    );
    const segments = geometry.find(
      (g): g is SegmentGeometry => g.kind === "segments" && g.key.startsWith("graph-links"),
    );
    return { points, segments };
  };
  const settled = (async () => {
    // `loading` settles at a frame with no layout work left (and once the chart's code loaded).
    for (;;) {
      const loading = chart.loading;
      if (!loading) break;
      await loading;
    }
    laid = true;
  })();
  return {
    draws: () => draws,
    nodes(): DrawnNodes | undefined {
      const { points } = geometryOf();
      if (!points || points.count !== network.nodes) return undefined;
      const { coords, radii, radius } = points;
      const [left, top] = [rect.left, rect.top];
      return {
        count: points.count,
        x: (node) => left + coords[node * 2]!,
        y: (node) => top + coords[node * 2 + 1]!,
        radius: radii ? (node) => radii[node]! : () => radius,
        reach: REACH,
      };
    },
    view(): DrawnView | undefined {
      const plane = shown?.plane;
      if (!plane) return undefined;
      const { x, y } = plane;
      const [x0, x1] = x.range;
      const [y0, y1] = y.range;
      return {
        cx: (x.domain[0] + x.domain[1]) / 2,
        cy: (y.domain[0] + y.domain[1]) / 2,
        ux: (x.domain[1] - x.domain[0]) / (x1 - x0),
        uy: (y.domain[1] - y.domain[0]) / (y1 - y0),
        px: rect.left + (x0 + x1) / 2,
        py: rect.top + (y0 + y1) / 2,
      };
    },
    readout() {
      const tooltip = [...chart.root.children].find(
        (element): element is HTMLElement =>
          element instanceof HTMLDivElement && element.style.pointerEvents === "none",
      );
      return tooltip && tooltip.style.display !== "none" ? readoutText(tooltip) : "";
    },
    laying: () => !laid,
    settled: () => settled,
    zoomModifiers: ["Control"],
    room() {
      const panel = chart.getPanels()[0]!;
      const root = chart.root.getBoundingClientRect();
      return { ...panel.plot, x: root.left + panel.plot.x, y: root.top + panel.plot.y };
    },
    spent() {
      const now = { ...spent };
      spent.paint = spent.scene = 0;
      return now;
    },
    placed(): FixedPlaces {
      const { points, segments } = geometryOf();
      if (!points || !segments) throw new Error("herceg: no network drawn to place");
      const x = new Float64Array(points.count);
      const y = new Float64Array(points.count);
      for (let i = 0; i < points.count; i++) {
        x[i] = points.coords[i * 2]!;
        y[i] = points.coords[i * 2 + 1]!;
      }
      return {
        x,
        y,
        style: {
          radius: points.radius,
          ring: points.ring?.width ?? 0,
          fill: points.fill,
          ringColor: points.ring?.color ?? "#ffffff",
          link: {
            color: segments.stroke,
            width: segments.strokeWidth,
            opacity: segments.opacity ?? 1,
          },
        },
      };
    },
    destroy: () => chart.destroy(),
  };
}

export const library: NetworkLibrary = {
  id: "herceg",
  version: "workspace",
  notes:
    "graph(links, { source, target, nodes, node }) on a Canvas chart with interaction { pan: true, zoom: true }, default labels and layout (force); links as encodedCategory columns over the node names, read in place. Drawn nodes and the plane view are read from the measured mark's last draw result (its packed point geometry and plane scales), taken as drawn at the chart's render event; the readout is the tooltip element's text before paint. Painting is timed by wrapping the point, segment, text, and shape Canvas painters; the scene by the mark's draw.",
  mount,
};
