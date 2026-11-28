// ECharts' network chart for the network page: a `graph` series on its
// Canvas renderer that roams (drag pans, the wheel zooms), nodes and links
// in its documented shape (objects with names and indices), drawn in the
// style Herceg drew the same network in (radius, ring, colors, link width
// and opacity). With `fixed`, nodes stay where Herceg drew them (`layout:
// "none"`, the series' box the nodes' bounds, so its view maps them to the
// same pixels); otherwise its force layout runs from seeded random places
// (`force.layoutAnimation`, a step per timer task). Hover emphasis is off
// and nodes keep their size when zoomed (`nodeScaleRatio: 0`), as Herceg
// draws them, so both draw the same picture and a node's hit circle stays
// its symbol.
//
// What it drew is read at its `rendered` event (after each frame zrender
// paints): the view's transform, from `coordinateSystem.dataToPoint`, and
// the nodes' layout (`getItemLayout`), which only its timer tasks move, so
// it is what that frame painted when a frame's checks read it.

import { GraphChart } from "echarts/charts";
import { TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { random } from "../datasets.ts";
import { readoutText } from "../page/adapter.ts";
import type { DrawnNodes, DrawnView } from "../page/expect.ts";
import type { Network } from "./graphs.ts";
import type { MountOptions, NetworkChart, NetworkLibrary, NetworkStyle } from "./library.ts";

echarts.use([GraphChart, TooltipComponent, CanvasRenderer]);

interface ViewSystem {
  dataToPoint(data: number[], noRoam?: boolean, out?: number[]): number[];
  pointToData(point: number[]): number[];
}
interface GraphSeriesModel {
  coordinateSystem?: ViewSystem;
  getData(): { getItemLayout(index: number): number[] | undefined; count(): number };
  forceLayout?: { step(callback?: (stopped: boolean) => void): void } | null;
}

/** The nodes' bounds in chart px, which a fixed chart's series box is set to. */
function bounds(x: Float64Array, y: Float64Array) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < x.length; i++) {
    x0 = Math.min(x0, x[i]!);
    x1 = Math.max(x1, x[i]!);
    y0 = Math.min(y0, y[i]!);
    y1 = Math.max(y1, y[i]!);
  }
  return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * The series' nodes, links, and box. Made apart from `mount`, whose
 * closures would otherwise keep `options` and its fixed places alive.
 */
function seriesData(network: Network, options: MountOptions) {
  const { fixed, width, height } = options;
  const next = random(options.seed);
  const data = network.names.map((name, i) => ({
    name,
    x: fixed ? fixed.x[i]! : next() * width,
    y: fixed ? fixed.y[i]! : next() * height,
  }));
  const links = Array.from({ length: network.source.length }, (_, k) => ({
    source: network.source[k]!,
    target: network.target[k]!,
  }));
  // The room is the chart less Herceg's margin; a fixed chart's box is its nodes' bounds.
  const box = fixed ? bounds(fixed.x, fixed.y) : { left: 8, top: 8, right: 8, bottom: 8 };
  return { data, links, box };
}

function mount(host: HTMLElement, network: Network, options: MountOptions): NetworkChart {
  if (!options.style) throw new Error("echarts: give the style to draw the network in");
  const style: NetworkStyle = options.style;
  const { width, height } = options;
  const fixed = options.fixed !== undefined;
  const { data, links, box } = seriesData(network, options);
  const chart = echarts.init(host, undefined, { renderer: "canvas" });
  const n = network.nodes;
  const model = () =>
    (chart as unknown as { getModel(): { getSeriesByIndex(i: number): GraphSeriesModel } })
      .getModel()
      .getSeriesByIndex(0);
  let draws = 0;
  // The overall transform as last drawn: pixel = (a x + c y + e, b x + d y + f).
  let transform: number[] | undefined;
  let rect = host.getBoundingClientRect();
  chart.on("rendered", () => {
    draws++;
    const system = model()?.coordinateSystem;
    if (!system) return;
    const o = system.dataToPoint([0, 0]);
    const ex = system.dataToPoint([1, 0]);
    const ey = system.dataToPoint([0, 1]);
    transform = [ex[0]! - o[0]!, ex[1]! - o[1]!, ey[0]! - o[0]!, ey[1]! - o[1]!, o[0]!, o[1]!];
    rect = host.getBoundingClientRect();
  });
  let laid = fixed;
  let finish = () => {};
  const settled = new Promise<void>((resolve) => {
    finish = () => {
      laid = true;
      resolve();
    };
  });
  chart.setOption({
    animation: false,
    tooltip: { trigger: "item", transitionDuration: 0, showDelay: 0, hideDelay: 0 },
    series: [
      {
        type: "graph",
        layout: fixed ? "none" : "force",
        roam: true,
        ...box,
        data,
        links,
        symbol: "circle",
        symbolSize: 2 * style.radius,
        itemStyle: { color: style.fill, borderColor: style.ringColor, borderWidth: style.ring },
        lineStyle: {
          color: style.link.color,
          width: style.link.width,
          opacity: style.link.opacity,
        },
        label: { show: false },
        emphasis: { disabled: true },
        nodeScaleRatio: 0,
        force: { layoutAnimation: true },
      },
    ],
  });
  if (fixed) finish();
  else {
    // The layout's steps report when it stops; ECharts took its first step in setOption.
    const layout = model()?.forceLayout;
    if (!layout) throw new Error("echarts: no force layout made");
    const step = layout.step.bind(layout);
    layout.step = (callback) =>
      step((stopped) => {
        callback?.(stopped);
        if (stopped) finish();
      });
  }
  const tooltipOf = () =>
    [...host.querySelectorAll("div")].find((element) => element.style.zIndex === "9999999");
  const out = [0, 0];
  return {
    draws: () => draws,
    nodes(): DrawnNodes | undefined {
      const series = model();
      if (!series || !transform) return undefined;
      const nodeData = series.getData();
      const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
      const [left, top] = [rect.left, rect.top];
      // Its circles, by the shape zrender tests: the symbol and half its border.
      const radius = style.radius + style.ring / 2;
      return {
        count: n,
        x: (node) => {
          const p = nodeData.getItemLayout(node)!;
          return left + a * p[0]! + c * p[1]! + e;
        },
        y: (node) => {
          const p = nodeData.getItemLayout(node)!;
          return top + b * p[0]! + d * p[1]! + f;
        },
        radius: () => radius,
        reach: 0,
      };
    },
    view(): DrawnView | undefined {
      if (!transform) return undefined;
      const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
      // The middle of the chart's box, and the units a pixel spans (no rotation: b, c are 0).
      const px = width / 2;
      const py = height / 2;
      const det = a * d - b * c;
      const cx = (d * (px - e) - c * (py - f)) / det;
      const cy = (a * (py - f) - b * (px - e)) / det;
      return { cx, cy, ux: 1 / a, uy: 1 / d, px: rect.left + px, py: rect.top + py };
    },
    readout() {
      const tooltip = tooltipOf();
      const visible =
        tooltip &&
        tooltip.style.display !== "none" &&
        tooltip.style.visibility !== "hidden" &&
        tooltip.style.opacity !== "0";
      return visible ? readoutText(tooltip) : "";
    },
    laying: () => !laid,
    settled: () => settled,
    zoomModifiers: [],
    room() {
      const at = host.getBoundingClientRect();
      return { x: at.left, y: at.top, width, height };
    },
    // The transform read at `rendered` against the view system's own mapping of a node.
    check(): string | undefined {
      const series = model();
      const p = series?.getData().getItemLayout(0);
      if (!series?.coordinateSystem || !p || !transform) return undefined;
      series.coordinateSystem.dataToPoint(p, false, out);
      const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
      const off = Math.hypot(
        a * p[0]! + c * p[1]! + e - out[0]!,
        b * p[0]! + d * p[1]! + f - out[1]!,
      );
      return off > 0.01 ? `node 0 maps ${off} px from where the view system draws it` : undefined;
    },
    destroy: () => chart.dispose(),
  };
}

export const library: NetworkLibrary = {
  id: "echarts",
  version: "",
  notes:
    "graph series, Canvas renderer, roam: true, tooltip trigger item (no delays), labels off, emphasis disabled, nodeScaleRatio 0 (nodes keep their size when zoomed, as Herceg's), the style Herceg drew (symbolSize twice its radius, its ring as the border, link color, width, and opacity). Live: layout force with layoutAnimation (a step per setTimeout task) from seeded random x, y in the chart. Fixed: layout none at Herceg's drawn places, the series box their bounds. Read at the rendered event: the view system's transform (dataToPoint), nodes from getItemLayout; hit circles the symbol plus half its border, no reach; the readout is the tooltip element's text before paint.",
  mount,
};
