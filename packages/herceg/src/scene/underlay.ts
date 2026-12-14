// What a mounted chart paints under the grid and marks of some panels,
// below everything else it draws there but the plot's background: a map's
// street-map tiles (dom/tile-layer.ts). A chart reaches its code only
// through the panels that ask for it (`MapBase.underlay`), so charts without
// maps never load it. Types only.

import type { colorChannels, isLightColor, luminance } from "../scale/color.ts";
import type { ChartError } from "../spec/errors.ts";
import type { surface } from "../theme.ts";
import type { Panel, plotCuts, Scene } from "./scene.ts";

/** What a chart lends its underlay. */
export interface UnderlayHost {
  /** The chart's root, which the underlay's HTML (a credit) goes in. */
  readonly root: Element;
  /** Whether the chart is in view and uncovered. */
  visible(): boolean;
  /** Paints the scene on screen again, as it is: tiles came in (Canvas). */
  repaint(): void;
  /** Draws the chart again: the screen's density changed. */
  invalidate(): void;
  /** Tells of a failure the chart draws on through (`onError`, "error" listeners). */
  report(error: ChartError): void;
  /** Calls `changed` whenever faces load in the page, which text is measured again for; returns what stops it. */
  onFacesLoaded(changed: () => void): () => void;
  /**
   * What the chart's description says of the layers the underlay draws,
   * in place of their omission (`ChartModel.liveLayers`): a sentence by
   * layer that does not draw.
   */
  note(layers: Partial<Record<"basemap", string>>): void;
}

/** A chart's underlay, made the first time a scene asks for it. */
export interface Underlay {
  /** The chart is visible again. Resume from the next frame's view. */
  resume(): void;
  /**
   * Plans what `scene` shows under its panels, before it is painted (on a
   * `canvas`, or in SVG): what is ready is painted with it, and what is not
   * is asked for after the frame. It notes the strips for its HTML below
   * the plots in `scene.reserved`.
   */
  frame(scene: Scene, canvas: boolean): void;
  /** Paints `panel`'s part on the canvas, after its plot's background. */
  paint(context: CanvasRenderingContext2D, panel: Panel): void;
  /**
   * The SVG group of `panel`'s part, cut by its clip path `clip` (an id),
   * which the layer places after the plot's background; none where it has none.
   */
  group(panel: Panel, clip: string): SVGGElement | undefined;
  /** Lets go of everything: what is loading stops, and what comes in later is ignored. */
  dispose(): void;
}

/**
 * The code charts share that the street map's layer (dom/tile-layer.ts)
 * uses, handed over by the maps that load it (marks/geo.ts) rather than
 * imported: a bundler splitting code moves what a lazily loaded module
 * imports from modules every chart reaches out of those charts' first
 * chunk, though only maps with a street map use it (as `HeatmapKit`).
 */
export interface TileKit {
  readonly DID_NOT_LOAD: string;
  readonly ChartError: typeof ChartError;
  readonly plotCuts: typeof plotCuts;
  readonly surface: typeof surface;
  readonly colorChannels: typeof colorChannels;
  readonly isLightColor: typeof isLightColor;
  readonly luminance: typeof luminance;
}

/** The geo-owned loader kept while a mounted chart may show maps. */
export interface MountedUnderlay extends Underlay {
  /** Reconciles loading before any part of the frame can defer painting. */
  update(scene: Scene): void;
}

/** A module of an underlay: what the geo-owned import gives. */
export interface UnderlayModule {
  underlay(host: UnderlayHost): Underlay;
}
