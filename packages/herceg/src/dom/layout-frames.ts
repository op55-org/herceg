// The frames a network's layout takes (see marks/node-positions.ts): a
// large network is laid out a slice of each frame, in frames of their own
// that do not draw it, and a frame draws how far the layout has come every
// so often (every frame for small networks, and while nodes ease into
// place). Once the layout is done, idle time builds what picking needs
// (`LayoutResult.prepare`), so the first pointer move over the drawing
// does not. Every chart drawing a network loads this: its node-dragging
// controls use it, and so does `Controls` here, for charts without them.

import type { LayoutClock } from "../marks/node-positions.ts";
import type { FrameBudget } from "../model/item-views.ts";
import type { Controls as ChartControls, ControlsHost } from "./controls.ts";

/** The time of the frame running now, where the document has a timeline. */
function frameTime(): number | undefined {
  const time = document.timeline?.currentTime;
  return typeof time === "number" ? time : undefined;
}

/**
 * One layout budget a frame, by the time `now` gives the frame running (the
 * same through all of a frame's callbacks): once a scene or a slice has had
 * it, the frame's clocks are spent, and scenes show how far layouts have
 * come. A slice after a slice is a frame of its own (slices run once a
 * frame): timers made coarse against fingerprinting give frames in a row the
 * same time. Without a time, every clock has a budget of its own.
 */
export function frameBudget(now: () => number | undefined = frameTime): FrameBudget {
  let had: { frame: number; clock: LayoutClock; sliced: boolean } | undefined;
  return (clock, slice) => {
    const frame = now();
    if (frame !== undefined && had?.frame === frame && !(slice && had.sliced)) {
      had.sliced ||= slice;
      return { ...had.clock, animate: clock.animate, spent: true };
    }
    had = frame === undefined ? undefined : { frame, clock, sliced: slice };
    return clock;
  };
}

/** Works on a chart's layouts in the frames after one that drew them. */
export class LayoutFrames {
  readonly #host: ControlsHost;
  #frame = 0;
  #idle = 0;

  constructor(host: ControlsHost) {
    this.#host = host;
    // A frame's scenes and layout slices share one budget, frames told apart
    // by the document timeline's time, which stays the same through a frame.
    const items = host.model.items;
    if (items) items.frameBudget ??= frameBudget();
  }

  /**
   * A frame drew the chart: layout work left goes on in the frames after
   * it; without any, picking is prepared in idle time.
   */
  drew(): void {
    const items = this.#host.model.items;
    if (!items?.pending) this.#prepare();
    else if (!this.#frame) this.#frame = requestAnimationFrame(() => this.#next());
  }

  /** Prepares what the drawn layouts pick with, in idle callbacks, where the browser has them. */
  #prepare(): void {
    if (this.#idle || typeof requestIdleCallback !== "function") return;
    this.#idle = requestIdleCallback((deadline) => {
      this.#idle = 0;
      const items = this.#host.model.items;
      if (!items || items.pending) return;
      // A millisecond to spare, so a step never runs past the idle period.
      const more = () => deadline.timeRemaining() > 1;
      let left = false;
      for (const { layout } of items.records) if (layout?.prepare?.(more)) left = true;
      if (left) this.#prepare();
    });
  }

  #next(): void {
    this.#frame = 0;
    const items = this.#host.model.items;
    if (!items?.pending) return;
    if (items.workLayouts()) this.#host.invalidate();
    else this.#frame = requestAnimationFrame(() => this.#next());
  }

  dispose(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    if (this.#idle) cancelIdleCallback(this.#idle);
    this.#idle = 0;
  }
}

/** The controls of a chart whose network has no other controls: only its layout's frames. */
export class Controls implements ChartControls {
  readonly #frames: LayoutFrames;

  constructor(host: ControlsHost) {
    this.#frames = new LayoutFrames(host);
  }

  get busy(): boolean {
    return false;
  }

  update(): void {}

  draw(): void {
    this.#frames.drew();
  }

  dispose(): void {
    this.#frames.dispose();
  }
}
