// What a chart of a layout mark loads to be navigated by pointer and
// keyboard: turning a 3D chart (orbit.ts), panning and zooming a plane
// (map-controls.ts), drilling into a treemap, sunburst, or tree (drill.ts), and
// moving a network's nodes (node-drag.ts). The mark names the module
// (`LayoutMark.controls`), so other charts never download it. Controls
// listen on the chart's root themselves and change the chart through its
// public methods (the viewport, the camera, the selection) or, for drills
// and node moves, the items' state, which reports them as the public
// methods do; each command starts from the state asked
// for so far, drawn or not, so commands faster than frames add up.

import type { Bindings } from "../model/bindings.ts";
import type { Controls } from "../model/item-views.ts";
import type { Say } from "../model/messages.ts";
import type { ChartModel } from "../model/model.ts";
import type { BrushSelection, normalize } from "./brushed.ts";
import type { Chart } from "./handle.ts";
import type { Press } from "./toolbar.ts";

/** What a chart lends its controls. */
export interface ControlsHost {
  readonly chart: Chart;
  /** What the chart drew last: its items, and for maps and networks the plane's scales. */
  readonly model: ChartModel;
  /**
   * The gestures panel `panel`'s interaction binds (a subplot's own
   * settings over the chart's; the chart's without a panel): what the
   * wheel, drags, and double clicks do.
   */
  bindings(panel?: string): Bindings;
  /** Whether the chart has the keyboard focus, which wheel bindings may ask for. */
  focused(): boolean;
  /** The pointer overlay, above the marks, where controls draw outlines (a lasso); made when first asked for. */
  overlay(): SVGSVGElement;
  /** Reads a sentence aloud through the chart's live region. */
  announce(text: string): void;
  /** Draws again on the next frame, for changes no public method reports (a node being dragged). */
  invalidate(): void;
  /** Whether an event's target is the chart's drawing, not its legend or a toolbar, whichever controls' it is. */
  onPlot(target: EventTarget | null): boolean;
  /** Where the keyboard cursor is: its panel's key, and the item's if it is on one. */
  cursor(): { panel: string; key: string | undefined } | undefined;
  /** How a selection's ends sit on a panel's scales, for a brush of the controls' own (brushed.ts). */
  readonly normalize: typeof normalize;
  /** Selects as `Chart.select` does, as the gesture `cause` names (a lasso's pointer, Escape's keyboard). */
  select(selection: BrushSelection | null, panel: string | undefined, cause: Press): void;
}

export type { Controls };

/**
 * Pixels a press moves before it drags, as before it brushes (brushed.ts);
 * not imported from there, which would split brushed.ts out of the chart's
 * bundle into a chunk of its own.
 */
export const DRAG_THRESHOLD = 3;

export type Way = "Left" | "Right" | "Up" | "Down";

/** The arrow keys' ways across and down, and their names. */
export const WAYS: { readonly [key: string]: readonly [number, number, Way] | undefined } = {
  ArrowLeft: [-1, 0, "Left"],
  ArrowRight: [1, 0, "Right"],
  ArrowUp: [0, -1, "Up"],
  ArrowDown: [0, 1, "Down"],
};

/** What is said of a view or a node moved a step: "Moved left." */
export const movedWay = (say: Say, way: Way): string =>
  say(`moved${way}`, `Moved ${way.toLowerCase()}.`);

/** What a turn of the wheel scrolls, in pixels: across, down, and along the way it went further. */
export function wheelPixels({ deltaMode, deltaX, deltaY }: WheelEvent) {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  const [across, down] = [deltaX * unit, deltaY * unit];
  return { across, down, along: Math.abs(across) > Math.abs(down) ? across : down };
}

/** Adds listeners to `root`, each with a function in `stops` that removes it. */
export function listens(root: HTMLElement, stops: (() => void)[]) {
  return <K extends keyof HTMLElementEventMap>(
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void => {
    root.addEventListener(type, handler, options);
    stops.push(() => root.removeEventListener(type, handler, options));
  };
}

/** One press owns a layout gesture, including the time before it starts moving. */
export class PointerOwnership {
  #pointer: number | null = null;

  acquire(pointer: number): boolean {
    if (this.#pointer !== null) return false;
    this.#pointer = pointer;
    return true;
  }

  release(pointer: number): void {
    if (this.#pointer === pointer) this.#pointer = null;
  }
}

/** A controls module, as `LayoutMark.controls` loads it. */
export interface ControlsModule {
  Controls: new (host: ControlsHost) => Controls;
}
