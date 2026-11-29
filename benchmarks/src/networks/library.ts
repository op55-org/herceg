// What a library's network chart gives the network page (page.ts): where
// it drew the nodes and the view, read where the library says it drew,
// and its readout, read just before a frame paints. herceg.ts and
// echarts.ts implement it.

import type { DrawnNodes, DrawnView } from "../page/expect.ts";
import type { Network } from "./graphs.ts";

/** How nodes and links look, so a chart of fixed places draws what another drew. */
export interface NetworkStyle {
  /** Node radius and ring width, CSS px. */
  radius: number;
  ring: number;
  fill: string;
  ringColor: string;
  link: { color: string; width: number; opacity: number };
}

/** Nodes placed already, in the chart's CSS px, x and y per node. */
export interface FixedPlaces {
  x: Float64Array;
  y: Float64Array;
  style: NetworkStyle;
}

export interface MountOptions {
  width: number;
  height: number;
  /** Seed of the library's own random start, where it has one (ECharts' force layout). */
  seed: number;
  /** Nodes where another chart drew them, drawn without a layout; otherwise the library's force layout. */
  fixed?: Omit<FixedPlaces, "style"> | undefined;
  /** How to draw nodes and links, for a library without Herceg's defaults (ECharts). */
  style?: NetworkStyle | undefined;
}

/** Time spent drawing since the last call, ms, split as a GPU path would split it. */
export interface Spent {
  /** Painting geometry into the canvas: what a GPU path would replace. */
  paint: number;
  /** Building the network's scene (positions, routes, geometry). */
  scene: number;
  /** With --gpu-wait (run.ts): waiting for the GPU to finish what painting sent it. */
  gpu?: number;
}

export interface NetworkChart {
  /** Frames the library has drawn since it mounted. */
  draws(): number;
  /** The nodes as the library last drew them, or undefined before it drew any. */
  nodes(): DrawnNodes | undefined;
  /** The view as last drawn, or undefined before nodes were drawn. */
  view(): DrawnView | undefined;
  /** The readout's text now ("" when none shows). */
  readout(): string;
  /** Whether the layout has work left. */
  laying(): boolean;
  /** Resolves once the layout has no work left. */
  settled(): Promise<void>;
  /** Wheel modifiers that zoom the plane ([] where the plain wheel does). */
  zoomModifiers: ("Control" | "Meta")[];
  /** Where the network's room is, client px. */
  room(): { x: number; y: number; width: number; height: number };
  /** Painting and scene time since the last call, where the adapter can tell them apart. */
  spent?(): Spent;
  /** Where nodes were drawn, chart px, and how, for a chart of fixed places to draw the same. */
  placed?(): FixedPlaces;
  /** What drew the network's last frame, where the library has more than one way: "gpu" or "canvas". */
  renderer?(): "gpu" | "canvas" | undefined;
  /** Bytes the library holds on the GPU: its uploads, scratch surfaces, and the canvas it draws into. */
  gpuBytes?(): Promise<{ uploads: number; surface: number } | undefined>;
  /** Checks, before timing, that what the adapter reads agrees with the library's own mapping; what is wrong, if anything. */
  check?(): string | undefined;
  destroy(): void;
}

export interface NetworkLibrary {
  id: string;
  version: string;
  /** What the adapter configures and where it reads what was drawn, recorded with the results. */
  notes: string;
  mount(host: HTMLElement, network: Network, options: MountOptions): NetworkChart;
}
