// Anchors (`anchor`): application elements a chart holds at a place in its
// data, moved with every frame it draws and hidden while the place is out
// of view. Applications that import `anchor` load this module with it;
// charts keep only hooks for it (chart.ts): each frame drawn calls `place`
// before `render` tells of it, and the controller leaves input inside
// anchors to them. A point is placed through its panel's scales as drawn
// (while values move, the frame's); an item at its box as the frame drew
// it, cut to what its geometry shows (dom/anchor-items.ts), by picking's
// code, which loads with the first item anchor. A transform moves each
// wrapper, its percentages of the wrapper's own box putting the element on
// its side of the place. Anchors that fit (`fit`, "flip" by default) stay
// inside the chart's box: one ResizeObserver per chart measures their
// wrappers, so a frame places them by their last size, reading no layout,
// and a size change slides one without a frame; its wrapper says how far
// it slid, in two custom properties for the element's CSS. A wrapper whose
// place is out of view is not displayed; focus inside it moves to the
// chart's root first.
// Options the chart cannot place keep their anchor hidden, and are told of
// once.

import type { Mark } from "../marks/mark.ts";
import type { DrawnPanel } from "../model/model.ts";
import type { Rect, Scene } from "../scene/scene.ts";
import { ChartError, type ChartErrorCode } from "../spec/errors.ts";
import { isItemPart } from "../spec/item-part.ts";
import type { FrameCoordinate, Side } from "../spec/place.ts";
import type { ItemReference } from "../spec/state.ts";
import { AnchorItems } from "./anchor-items.ts";
import { KIT, MountedChart } from "./chart.ts";
import type { Chart } from "./handle.ts";
import type { InteractionHost } from "./interaction.ts";
import type { FrameDrawing, Places } from "./value-transition.ts";

/**
 * A place along one axis an anchor takes: a value on the panel's axis (a
 * number, epoch ms or a Date on time axes, a category's name), `{ data }`
 * on a scale the chart names ("x", "y", "yRight", a value axis of its
 * `yAxes`, or one of its `scales`),
 * or a share of the plot (or with `frame: "chart"`, the chart) or pixels
 * from its edge, as annotations' coordinates are.
 */
export type AnchorCoordinate =
  | number
  | string
  | Date
  | { readonly data: number | string; readonly scale?: string; readonly offset?: number }
  | FrameCoordinate;

/**
 * Where an anchored element is held: a point (`x` and `y`, which may mix
 * kinds), or an item by its key from an event or by a reference, at its
 * box as the frame drew it, cut to what of it is in view.
 */
export type AnchorAt =
  | { readonly x: AnchorCoordinate; readonly y: AnchorCoordinate; readonly item?: never }
  | { readonly item: string | ItemReference; readonly x?: never; readonly y?: never };

export interface AnchorOptions {
  at: AnchorAt;
  /**
   * Which side of the place the element sits on, `offset` pixels from it:
   * above it ("top", the default), beside it, below it, or centred on it
   * ("center", which takes no `align` or `offset`). For an item, the place
   * is its box's edge on that side.
   */
  side?: Side | "center" | undefined;
  /**
   * Where along that side: the element's start, centre, or end at the
   * place's (an item box's start or end edge; a point itself). Start is the
   * left in left-to-right text, the right in right-to-left text, and the
   * top for the "left" and "right" sides.
   * @default "center"
   */
  align?: "start" | "center" | "end" | undefined;
  /** Pixels between the place and the element. @minimum 0 */
  offset?: number | undefined;
  /** The panel: a facet value or subplot id; needed in charts of several, and for an item drawn in several. */
  panel?: string | undefined;
  /**
   * What the element does where it would cross the chart's box (its root,
   * which clips it). "flip" puts it on its `side` where it fits there,
   * else on the opposite side of the item's box (of the point), else just
   * inside the item's edge (below a full-height band's top edge, for
   * "top"), else where it has the most room, then slides it along to stay
   * inside; a place it fits on is kept while it fits. "shift" keeps its
   * side and slides. "none" places it as told, cut by the chart's edge.
   * "center" never flips. A fitted element is measured by a
   * ResizeObserver: as it shows, it is laid out unseen on its side until
   * measured, before the browser paints it; where its size takes another
   * side, it is measured there and shown in the next frame. Its wrapper
   * says how far fitting slid it from where `side`, `align`, and `offset`
   * put it on the side it took, for its CSS (an arrow kept over the place):
   * `--hg-anchor-slide-x` and `--hg-anchor-slide-y`, in pixels right and
   * down (negative: left and up; right-to-left text too), 0px where it did
   * not slide. "none" sets neither.
   * @default "flip"
   */
  fit?: AnchorFit | undefined;
}

/** What an anchored element does where it would cross the chart's box (see `AnchorOptions.fit`). */
export type AnchorFit = "flip" | "shift" | "none";

/** An element a chart holds at a place in its data (see `anchor`). */
export interface Anchor {
  readonly element: HTMLElement;
  /**
   * Whether the element shows: its place is drawn and in view. Read in a
   * `render` listener, it says what that frame showed.
   */
  readonly shown: boolean;
  /**
   * The side the element is on after fitting ("center" for a centred one),
   * which the wrapper's `data-side` attribute also says, for the element's
   * CSS (`[data-side="bottom"] .arrow`), beside how far it slid
   * (`--hg-anchor-slide-x` and `-y`; see `AnchorOptions.fit`): a flip is
   * not a slide, but a change of side. Undefined while hidden, and
   * while a fitted element that is showing waits to be measured: its side
   * is then known before the browser paints it, after the frame's
   * `render`.
   */
  readonly side: Side | "center" | undefined;
  /** Holds it at another place, from the next frame, which this asks for. */
  set(options: AnchorOptions): void;
  /**
   * Takes the element out of the chart (it is detached, not put back where
   * it was) and forgets its place. Focus inside it moves to the chart's
   * root. Once removed, an anchor does nothing.
   */
  remove(): void;
}

/**
 * Holds `element`, the application's, at a place in `chart`'s data: it
 * moves with every frame the chart draws (zoom, pan, resize, streaming,
 * transitions) and hides (`display: none`) while the place is out of
 * view, its item or its panel not drawn. The element moves into a wrapper
 * over the plots and under the tooltip, which the chart positions, and
 * stays inside the chart (`fit`); the element's own styles stay. Its pointer input and keys are its own,
 * never the chart's; in the tab order it follows the chart's root;
 * exports leave it out. Focus inside it when it hides moves to the
 * chart's root. Placed from the next frame, which this asks for. Throws
 * for an element anchored already (in this chart or another) and for a
 * chart destroyed; options the chart cannot place keep it hidden and are
 * told of once (`onError`, "error" listeners, or the console).
 *
 * ```ts
 * anchor(chart, button, { at: { x: peak.time, y: peak.value }, side: "top", offset: 8 });
 * ```
 */
export function anchor(chart: Chart, element: HTMLElement, options: AnchorOptions): Anchor {
  if (!(chart instanceof MountedChart))
    throw new TypeError(`anchor chart: expected a chart from createChart; received ${chart}`);
  const anchors = MountedChart.anchors(chart, (host) => new Anchors(host));
  const holder = anchored.get(element);
  if (!anchors || holder)
    throw new Error(
      holder
        ? `anchor element: anchored already, in ${holder === anchors ? "this" : "another"} chart; move it with its anchor's set, or remove that anchor first`
        : "anchor chart: the chart is destroyed; anchor in a mounted chart",
    );
  return anchors.add(element, options);
}

/** What a chart lends its anchors: what it lends its controller, and how the frame on screen draws while values move. */
export interface AnchorHost extends InteractionHost {
  drawing(): FrameDrawing | undefined;
}

/** The anchors holding each element anchored: one anchor per element, across charts. */
const anchored = /* @__PURE__ */ new WeakMap<HTMLElement, Anchors>();

const SIDES = ["top", "right", "bottom", "left", "center"] as const;
const ALIGNS = ["start", "center", "end"] as const;
const FITS = ["flip", "shift", "none"] as const;
const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
/** The custom properties a fitted anchor's wrapper tells its slide in, right and down. */
const SLIDES = ["--hg-anchor-slide-x", "--hg-anchor-slide-y"] as const;

/** Options as checked: a point's coordinates or an item, and how the element sits there. */
interface Checked {
  point: readonly [x: AnchorCoordinate, y: AnchorCoordinate] | undefined;
  item: string | ItemReference | undefined;
  side: (typeof SIDES)[number];
  align: (typeof ALIGNS)[number];
  offset: number;
  panel: string | undefined;
  fit: AnchorFit;
}

type Placed = Checked["side"];
type Size = readonly [width: number, height: number];

/**
 * An anchor as its chart keeps it: its element and wrapper, its options
 * (checked once each), whether they were told of as refused, the transform
 * and side written, what the last frame showed, and whether it waits
 * unseen for its size.
 */
interface Held {
  readonly element: HTMLElement;
  readonly wrapper: HTMLDivElement;
  options: AnchorOptions;
  checked: Checked | undefined;
  told: boolean;
  transform: string;
  side: Placed | undefined;
  shown: boolean;
  unseen: boolean;
  /** How a fitted anchor was measured and placed: kept while hidden, dropped with `fit: "none"`. */
  fitted: Fitted | undefined;
}

/**
 * A fitted anchor's size and place. Its `state`: "off" while hidden (not
 * observed); "queued" where a size measured took another side, which the
 * next frame writes and observes afresh; "on" while shown and observed.
 */
interface Fitted {
  state: "off" | "on" | "queued";
  /** The options it was last placed with, which its measurements place it by: newer ones are the next frame's. */
  checked: Checked;
  /**
   * Its wrapper's size as last measured, on the side it was on: every
   * place is judged by it, though the element's CSS may size it otherwise
   * on another side (`data-side`), measured once there.
   */
  size: Size;
  /** Which of its places it takes (see `stepOf`), kept while it fits; undefined to start on its side. */
  step: number | undefined;
  /** The place's box and the chart's size it was last placed at. */
  box: Rect;
  width: number;
  height: number;
  /** The slide last written (`SLIDES`), right and down; none before the first. */
  slid: [x?: number, y?: number];
}

/** One chart's anchors: their wrappers, in a layer of the chart's, and their placing. */
export class Anchors {
  /** What holds the wrappers: over the plots and the legend, under the tooltip, next after the root in the tab order. */
  readonly layer: HTMLDivElement;
  readonly #host: AnchorHost;
  /** Every anchor by its wrapper, in the order they were made. */
  readonly #held = new Map<Element, Held>();
  /** Measures fitted anchors' wrappers: made with the first, let go with the last. */
  #observer: ResizeObserver | undefined;
  /** The text's direction, read where needed, at most once per placing or measuring. */
  #rtl: boolean | undefined;
  /** Item anchors' lookups, once picking's code has loaded; null if it failed to load. */
  #loaded: AnchorItems | null | undefined;
  /** Picking's loading, which the chart's `loading` waits for. */
  loading: Promise<void> | undefined;
  /** The scene the anchors were last placed in, while nothing has asked them to move since. */
  #placed: Scene | undefined;
  /** How many placings have begun: a placing begun while another shows its anchors ends that one. */
  #placings = 0;
  #disposed = false;

  constructor(host: AnchorHost) {
    this.#host = host;
    this.layer = host.root.ownerDocument.createElement("div");
    this.layer.style.cssText = "position:absolute;left:0;top:0;width:100%;height:0;z-index:1";
    host.legend.element.before(this.layer);
  }

  /** Anchors `element` (see `anchor`). */
  add(element: HTMLElement, options: AnchorOptions): Anchor {
    const wrapper = this.layer.ownerDocument.createElement("div");
    // Shown once placed, as a flex box: as tall as the element, with no line
    // box below an inline one. Its box is what fitting measures: the
    // element's margin box, with nothing of its own.
    wrapper.style.cssText =
      "position:absolute;left:0;top:0;display:none;margin:0;padding:0;border:0";
    wrapper.append(element);
    this.layer.append(wrapper);
    anchored.set(element, this);
    const held: Held = {
      element,
      wrapper,
      options,
      checked: undefined,
      told: false,
      transform: "",
      side: undefined,
      shown: false,
      unseen: false,
      fitted: undefined,
    };
    this.#held.set(wrapper, held);
    this.#asked(options);
    return {
      element,
      get shown() {
        return held.shown;
      },
      get side() {
        return held.shown && !held.unseen ? held.side : undefined;
      },
      set: (next) => {
        if (this.#held.get(wrapper) !== held) return;
        Object.assign(held, { options: next, checked: undefined, told: false });
        this.#asked(next);
      },
      remove: () => this.#remove(held),
    };
  }

  /** Asks for a frame to place an anchor at `options`; an item's loads picking's code now, which `loading` waits for. */
  #asked(options: AnchorOptions): void {
    if (options?.at?.item !== undefined) this.#items();
    this.#placed = undefined;
    this.#host.schedule();
  }

  /** Places the anchors where the frame on screen draws their places, or hides them. */
  place(): void {
    const host = this.#host;
    const scene = host.scene();
    const drawing = host.drawing();
    // A frame drawing the scene they were placed in (a cursor's move) moves none.
    if (!scene || this.#disposed || (scene === this.#placed && !drawing)) return;
    this.#placed = drawing ? undefined : scene;
    this.#rtl = undefined;
    // Items' rows first, every anchor's of a table found in one pass; with
    // no item anchors left, their tables are let go.
    let named = false;
    for (const { options } of this.#held.values()) named ||= options?.at?.item !== undefined;
    const items = named ? this.#items() : (this.#loaded ?? undefined);
    for (const held of this.#held.values())
      try {
        held.checked ??= this.#check(held.options);
        const { item } = held.checked;
        if (items && item !== undefined) items.want(items.keyOf(item));
      } catch {
        // Told of as it is placed.
      }
    items?.update();
    // Every place is read from the frame before any anchor shows or hides:
    // what that runs (focus leaving a hidden anchor, listeners told of
    // refusals) may change data, set or remove anchors, place them again,
    // or destroy the chart.
    const placed: [Held, AnchorOptions, Rect | undefined, unknown][] = [];
    for (const held of this.#held.values()) {
      let box: Rect | undefined;
      let refused: unknown;
      try {
        held.checked ??= this.#check(held.options);
        box = this.#where(held.checked, scene, drawing);
        // The text's direction, where placing needs it, read before anything is written.
        if (box && held.checked.align !== "center") this.#direction();
      } catch (error) {
        if (!held.told) refused = error;
      }
      placed.push([held, held.options, box, refused]);
    }
    const placing = ++this.#placings;
    for (const [held, options, box, refused] of placed) {
      if (this.#disposed || this.#placings !== placing) return;
      // Removed or set other options since, it is the next frame's.
      if (this.#held.get(held.wrapper) !== held || held.options !== options) continue;
      if (refused === undefined) this.#show(held, box, scene.width, scene.height);
      else {
        held.told = true;
        this.#show(held, undefined);
        host.report(refused, "compile");
      }
    }
  }

  /** Removes every anchor, and lets go of the tables it listens to: the chart is destroyed. */
  dispose(): void {
    this.#disposed = true;
    for (const held of [...this.#held.values()]) this.#remove(held);
    this.#loaded?.dispose();
    this.#observer?.disconnect();
    this.#observer = undefined;
  }

  #remove(held: Held): void {
    if (this.#held.get(held.wrapper) !== held) return;
    this.#held.delete(held.wrapper);
    anchored.delete(held.element);
    this.#show(held, undefined);
    this.#unfit(held);
    // What focus leaving it ran may have anchored the element again, which keeps it.
    if (held.element.parentNode === held.wrapper) held.element.remove();
    held.wrapper.remove();
    // The next frame lets go of what only this anchor's item needed.
    this.#placed = undefined;
    if (!this.#disposed) this.#host.schedule();
  }

  /**
   * Shows the anchor at its place's `box`, fitted to the chart's `width` by
   * `height`, or hides it (undefined), focus inside it moving to the
   * chart's root.
   */
  #show(held: Held, box: Rect | undefined, width = 0, height = 0): void {
    const { wrapper, checked } = held;
    if (checked?.fit === "none") this.#unfit(held);
    if (box && checked) {
      const { side, align, offset, fit } = checked;
      if (fit === "none") {
        const rtl = align !== "center" && this.#direction();
        const [x, y, sx, sy] = placement(box, side, align, offset, rtl);
        this.#write(held, transform(x, y, sx, sy), side);
      } else {
        held.fitted ??= {
          state: "off",
          checked,
          size: [0, 0],
          step: undefined,
          box,
          width,
          height,
          slid: [],
        };
        const { fitted } = held;
        const { state } = fitted;
        // Showing, or told another side or fit, it starts on its side.
        if (state === "off" || fitted.checked.side !== side || fitted.checked.fit !== fit)
          fitted.step = undefined;
        Object.assign(fitted, { checked, box, width, height });
        const before = held.side;
        if (state === "off") {
          // Showing, it is laid out unseen (transparent: still focusable, so
          // that an application can focus what it just anchored) on its side
          // until measured there, before the browser paints; already shown
          // (`fit` set on it), it stays seen.
          if (!held.shown) {
            held.unseen = true;
            wrapper.style.opacity = "0";
          }
          this.#place(held, false);
        } else this.#place(held);
        // Only a frame writes a side; on another one it is measured afresh,
        // before the browser paints.
        if (state !== "on" || held.side !== before) {
          fitted.state = "on";
          this.#observe(wrapper);
        }
      }
    }
    const shown = box !== undefined;
    if (shown === held.shown) return;
    if (!shown && wrapper.matches(":focus-within")) {
      const placing = this.#placings;
      this.#host.root.focus({ preventScroll: true });
      // What focus leaving it ran may have placed it again (a blur listener's `set` and `render`).
      if (this.#placings !== placing && this.#held.get(wrapper) === held) return;
    }
    held.shown = shown;
    wrapper.style.display = shown ? "flex" : "none";
    // Hidden, it is not measured: showing again, it is measured afresh.
    if (!shown && held.fitted) {
      this.#observer?.unobserve(wrapper);
      held.fitted.state = "off";
    }
  }

  /**
   * Places a fitted anchor at its last box by its size: where `choose`, on
   * the place it takes while that fits across its side, else on the first
   * of the places its options try (see `stepOf`) that fits, else on the one
   * crossing the chart's edge least, which at one size is the one with the
   * most room (the first of equals); else on the place it takes. Then slid
   * to stay inside the chart, the slide written with the transform.
   * Returns the side, without writing it, where `write` is false.
   */
  #place(held: Held, choose = true, write = true): Placed {
    const fitted = held.fitted!;
    const { side, fit } = fitted.checked;
    const last = fit === "flip" && side !== "center" ? 2 : 0;
    let step = fitted.step ?? 0;
    let stand = this.#stand(held, step);
    if (choose && stand.crossing > 0)
      for (let k = 0, least = Infinity; k <= last; k++) {
        const other = this.#stand(held, k);
        if (other.crossing === 0) {
          [stand, step] = [other, k];
          break;
        }
        if (other.crossing < least) [stand, step, least] = [other, k, other.crossing];
      }
    const { on, x, y, sx, sy, left, top, w, h } = stand;
    if (write) {
      const { width, height } = fitted;
      // Wider than the chart, it starts at the chart's start: the right in right-to-left text.
      const dx = slide(left, w, width, w > width && this.#direction()) - left;
      const dy = slide(top, h, height, false) - top;
      fitted.step = step;
      this.#write(held, transform(x + dx, y + dy, sx, sy), on);
      // With the move, so that CSS reading the slide paints with it; a
      // frame that leaves it allocates and writes nothing.
      const { slid } = fitted;
      for (let k = 0; k < 2; k++) {
        const moved = k ? dy : dx;
        if (moved !== slid[k]) {
          slid[k] = moved;
          held.wrapper.style.setProperty(SLIDES[k]!, `${moved}px`);
        }
      }
    }
    return on;
  }

  /**
   * Where a fitted anchor stands on the `step`th of its places, by its
   * size: the side, the transform's point and percentages, its box, and
   * how far it crosses the chart's edge across its side.
   */
  #stand(held: Held, step: number) {
    const { checked, box, width, height, size } = held.fitted!;
    const { side, align, offset } = checked;
    const [at, on] = stepOf(box, side, step);
    const [w, h] = size;
    const rtl = align !== "center" && this.#direction();
    const [x, y, sx, sy] = placement(at, on, align, offset, rtl);
    const left = x + (sx / 100) * w;
    const top = y + (sy / 100) * h;
    const crossing =
      on === "center"
        ? 0
        : on === "top" || on === "bottom"
          ? Math.max(0, -top) + Math.max(0, top + h - height)
          : Math.max(0, -left) + Math.max(0, left + w - width);
    return { on, x, y, sx, sy, left, top, w, h, crossing };
  }

  /** Writes a wrapper's transform and `data-side` where they change. */
  #write(held: Held, transform: string, side: Placed): void {
    if (transform !== held.transform) {
      held.wrapper.style.transform = transform;
      held.transform = transform;
    }
    if (side !== held.side) {
      held.wrapper.dataset.side = side;
      held.side = side;
    }
  }

  /** Shows a wrapper that waited unseen for its size. */
  #seen(held: Held): void {
    if (!held.unseen) return;
    held.unseen = false;
    held.wrapper.style.opacity = "";
  }

  /** Observes `wrapper` afresh, which reports its size before the browser next paints, changed or not. */
  #observe(wrapper: HTMLDivElement): void {
    this.#observer ??= new ResizeObserver((entries) => this.#measured(entries));
    this.#observer.unobserve(wrapper);
    this.#observer.observe(wrapper);
  }

  /**
   * Sizes measured, after the browser's layout and before it paints: each
   * fitted anchor is placed again by its size and the options of the frame
   * that placed it, from its last box, without a frame, and shown. Where
   * that takes another side, it slides on the side it is on (unseen if it
   * was) until the next frame writes the other and measures it there:
   * `data-side` written now could change a size the observer would then
   * report only a frame late, as an error.
   */
  #measured(entries: readonly ResizeObserverEntry[]): void {
    this.#rtl = undefined;
    let again = false;
    for (const { target, contentRect } of entries) {
      const held = this.#held.get(target);
      const fitted = held?.fitted;
      if (!held || fitted?.state !== "on") continue;
      fitted.size = [contentRect.width, contentRect.height];
      if (this.#place(held, true, false) === held.side) {
        this.#place(held);
        this.#seen(held);
      } else {
        this.#place(held, false);
        fitted.state = "queued";
        again = true;
      }
    }
    if (again) {
      this.#placed = undefined;
      this.#host.schedule();
    }
  }

  /** Stops fitting `held` (removed, or `fit: "none"`), letting the observer go with the last fitted anchor. */
  #unfit(held: Held): void {
    if (!held.fitted) return;
    held.fitted = undefined;
    this.#observer?.unobserve(held.wrapper);
    for (const name of SLIDES) held.wrapper.style.removeProperty(name);
    this.#seen(held);
    for (const other of this.#held.values()) if (other.fitted) return;
    this.#observer?.disconnect();
    this.#observer = undefined;
  }

  /** Whether the text runs right to left, read at most once per placing or measuring. */
  #direction(): boolean {
    this.#rtl ??= getComputedStyle(this.layer).direction === "rtl";
    return this.#rtl;
  }

  /** A refusal of the options at `path`. */
  #error(path: string, message: string, code: ChartErrorCode = "invalid-option"): ChartError {
    return new ChartError({
      phase: "validate",
      code,
      path: `anchor.${path}`,
      message: `anchor ${path}: ${message}`,
    });
  }

  /** The options checked, or a refusal of what is wrong in them. */
  #check(options: AnchorOptions): Checked {
    const { at, side = "top", align = "center", offset = 0, panel, fit = "flip" } = options ?? {};
    const shown = (value: unknown) =>
      value instanceof Date ? `${value}` : (JSON.stringify(value) ?? String(value));
    const expected = (path: string, list: string, value: unknown) =>
      this.#error(path, `expected ${list}; received ${shown(value)}`);
    if (typeof at !== "object" || at === null)
      throw expected("at", "a point ({ x, y }) or an item ({ item })", at);
    const { x, y, item } = at as { x?: unknown; y?: unknown; item?: unknown };
    if (item !== undefined && (x !== undefined || y !== undefined))
      throw this.#error("at", "a point (x and y) or an item, not both; drop one");
    if (
      item !== undefined &&
      !(typeof item === "string"
        ? itemKey(item, this.#host.model.config.marks)
        : typeof (item as ItemReference)?.mark === "string" &&
          Array.isArray((item as ItemReference).item) &&
          (item as ItemReference).item.every(isItemPart))
    )
      throw expected("at.item", "an item key from an event, or a reference ({ mark, item })", item);
    if (item === undefined)
      for (const [axis, value] of [
        ["x", x],
        ["y", y],
      ] as const)
        if (!coordinate(value))
          throw expected(
            `at.${axis}`,
            `a value on the ${axis} axis, a category, or { fraction } or { px }`,
            value,
          );
    if (!SIDES.includes(side as never))
      throw expected("side", `"top", "right", "bottom", "left", or "center"`, side);
    if (!ALIGNS.includes(align as never))
      throw expected("align", `"start", "center", or "end"`, align);
    if (!(typeof offset === "number" && offset >= 0 && offset < Infinity))
      throw expected("offset", "pixels, 0 or more", offset);
    if (panel !== undefined && typeof panel !== "string")
      throw expected("panel", "a panel's key", panel);
    if (!FITS.includes(fit)) throw expected("fit", `"flip", "shift", or "none"`, fit);
    return {
      point: item === undefined ? [x as AnchorCoordinate, y as AnchorCoordinate] : undefined,
      item: item as Checked["item"],
      side,
      align,
      offset,
      panel,
      fit,
    };
  }

  /** Where the anchor's place is drawn, a box of no size for a point; undefined out of view. */
  #where(checked: Checked, scene: Scene, drawing: FrameDrawing | undefined): Rect | undefined {
    const { model } = this.#host;
    if (checked.point) {
      const panel = this.#panel(checked.panel, drawing?.panels ?? model.panels());
      return panel && this.#pointIn(panel, checked.point, drawing);
    }
    const items = this.#loaded;
    const boxes = items?.boxes(items.keyOf(checked.item!), scene, drawing);
    if (!boxes) return undefined;
    if (checked.panel !== undefined) {
      this.#known(checked.panel);
      return boxes.get(checked.panel);
    }
    if (boxes.size > 1)
      throw this.#error(
        "at.item",
        `the item is drawn in panels ${names([...boxes.keys()])}; name one with panel`,
      );
    return boxes.values().next().value;
  }

  /**
   * The panel of a point: `key`, or the chart's only one; undefined for a
   * facet value not drawn now. Refused for panels of no axes, and for a
   * subplot the chart does not have.
   */
  #panel(key: string | undefined, panels: readonly DrawnPanel[]): DrawnPanel | undefined {
    const { model } = this.#host;
    const all = model.allPanels();
    if (key === undefined) {
      if (all.length > 1)
        throw this.#error(
          "panel",
          `the chart has several panels; name one of ${names(all.map(({ key }) => key))}`,
        );
      key = all[0]?.key ?? "";
    }
    const panel = panels.find((p) => p.key === key);
    if (panel) return panel;
    if (all.some((p) => p.key === key))
      throw this.#error(
        "at",
        `panel ${JSON.stringify(key)} has no axes (a layout mark's); anchor at an item`,
      );
    this.#known(key);
    return undefined;
  }

  /** Refuses a panel key the chart has no panel of: facet values come and go with the data; subplots are the options'. */
  #known(key: string): void {
    const { model } = this.#host;
    if (!model.config.facet && !model.allPanels().some((p) => p.key === key))
      model.instanceOf("x", key, "anchor panel");
  }

  /** A point in `panel` as the frame draws it: undefined where a value on an axis is out of view. */
  #pointIn(
    panel: DrawnPanel,
    [x, y]: Checked["point"] & {},
    drawing: FrameDrawing | undefined,
  ): Rect | undefined {
    const { model } = this.#host;
    const { plot } = panel;
    const places = drawing?.places.get(panel.key);
    const at: number[] = [];
    // Coordinates as annotations' (layout/position.ts), which charts of lines alone do not load.
    for (const [axis, value] of [
      ["x", x],
      ["y", y],
    ] as const) {
      const [start, length] = axis === "x" ? [plot.x, plot.width] : [plot.y, plot.height];
      if (typeof value === "object" && !(value instanceof Date) && !("data" in value)) {
        // A share of the plot (or chart) or pixels from its edge: where it says, never out of view.
        const box =
          value.frame === "chart" ? { x: 0, y: 0, width: model.width, height: model.height } : plot;
        const [from, size] = axis === "x" ? [box.x, box.width] : [box.y, box.height];
        const share = "fraction" in value ? value.fraction : value.px;
        at.push(
          ("fraction" in value ? from + (axis === "x" ? share : 1 - share) * size : from + share) +
            (value.offset ?? 0),
        );
        continue;
      }
      const {
        data,
        scale: name = axis,
        offset = 0,
      } = typeof value === "object" && !(value instanceof Date)
        ? value
        : { data: value instanceof Date ? value.getTime() : value };
      const pixel = this.#pixel(panel, name, axis, data, places);
      // A value is out of view outside the plot.
      if (pixel === undefined || !(pixel >= start && pixel <= start + length)) return undefined;
      at.push(pixel + offset);
    }
    return { x: at[0]!, y: at[1]!, width: 0, height: 0 };
  }

  /**
   * The pixel of `value` on the scale `name` of `panel`, along `axis`, as
   * drawn: a category's at its band (between its places while categories
   * change order); undefined for a value the scale cannot show.
   */
  #pixel(
    panel: DrawnPanel,
    name: string,
    axis: "x" | "y",
    value: number | string,
    places: Places | undefined,
  ): number | undefined {
    const builtin = name === "x" || name === "y" || name === "yRight";
    // A value axis of `yAxes` (along y), else a scale of the chart's own.
    const drawn = builtin || axis === "y" ? panel.axes.get(name) : undefined;
    const scale =
      drawn || builtin
        ? drawn?.plan.scale
        : this.#host.model
            .drawnMarks()
            .find((drawn) => drawn.panel === panel.key && drawn.frame?.scaleOf)
            ?.frame?.scaleOf?.(name, axis);
    if (!scale)
      throw this.#error(
        `at.${axis}.scale`,
        `the panel has no scale ${JSON.stringify(name)}; name "x", "y", "yRight", a value axis of the chart's yAxes, or one of its scales`,
      );
    if (typeof value === "string") {
      if (!scale.categories)
        throw this.#error(
          `at.${axis}`,
          `${JSON.stringify(value)} is a category, and the ${name} axis holds numbers; give a number`,
        );
      const moving = places?.[name]?.get(value);
      if (moving !== undefined) return moving;
      const index = scale.categories.indexOf(value);
      return index < 0 ? undefined : scale.map(index);
    }
    if (!Number.isFinite(value) || scale.breaks?.hides(value)) return undefined;
    const pixel = scale.map(value);
    return Number.isFinite(pixel) ? pixel : undefined;
  }

  /** Item anchors' lookups (dom/anchor-items.ts), once picking's code has loaded; it loads at the first ask. */
  #items(): AnchorItems | undefined {
    if (this.#loaded === undefined && !this.loading)
      this.loading = import("../model/pick.ts")
        .then(
          (pick) => {
            this.#loaded = new AnchorItems(this.#host, KIT, pick, (path, message, code) =>
              this.#error(path, message, code),
            );
          },
          // Without it, item anchors stay hidden.
          () => {
            this.#loaded = null;
          },
        )
        .finally(() => {
          this.loading = undefined;
          this.#placed = undefined;
          if (!this.#disposed) this.#host.schedule();
        });
    return this.#loaded ?? undefined;
  }
}

/**
 * Whether `key` is an item key: a mark's key, then the item's parts. A
 * tree's "All" has none, so a key of one part names a mark of `marks`.
 */
function itemKey(key: string, marks: readonly Pick<Mark, "spec">[]): boolean {
  try {
    const parts = JSON.parse(key) as unknown;
    if (!Array.isArray(parts)) return false;
    return parts.length > 1 || marks.some(({ spec }, i) => (spec.id ?? i) === parts[0]);
  } catch {
    return false;
  }
}

/** Whether `value` is a coordinate an anchor takes. */
function coordinate(value: unknown): boolean {
  if (typeof value === "number") return !Number.isNaN(value);
  if (typeof value === "string") return true;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (typeof value !== "object" || value === null) return false;
  const given = value as { data?: unknown; fraction?: unknown; px?: unknown; offset?: unknown };
  const share = "fraction" in given ? given.fraction : "px" in given ? given.px : undefined;
  const ok =
    "data" in given
      ? typeof given.data === "string" || typeof given.data === "number"
      : typeof share === "number" && Number.isFinite(share);
  return ok && (given.offset === undefined || Number.isFinite(given.offset));
}

/** Panel keys or ids, quoted, for messages. */
function names(keys: readonly string[]): string {
  return keys.map((key) => JSON.stringify(key)).join(", ");
}

/**
 * The `step`th place "flip" tries on `side` of `box`: the side itself (0),
 * the box's opposite side (1), or the other side of the box's edge on
 * `side` (2), just inside the box (a point's is its opposite side).
 */
function stepOf(box: Rect, side: Placed, step: number): [Rect, Placed] {
  if (step === 0 || side === "center") return [box, side];
  const other = OPPOSITE[side];
  if (step === 1) return [box, other];
  const { x, y, width, height } = box;
  // The edge on `side`, a box of no thickness.
  return [
    side === "top" || side === "bottom"
      ? { x, y: side === "top" ? y : y + height, width, height: 0 }
      : { x: side === "left" ? x : x + width, y, width: 0, height },
    other,
  ];
}

/**
 * Where a wrapper `size` long along an axis starts, from `start`, to stay
 * within `room`: inside it where it fits, else at its start (at its end,
 * `fromEnd`, for right-to-left text), cut at the far edge.
 */
function slide(start: number, size: number, room: number, fromEnd: boolean): number {
  if (size > room) return fromEnd ? room - size : 0;
  return Math.min(Math.max(start, 0), room - size);
}

/** A wrapper's transform: to (x, y) in pixels, then by percentages of its own box. */
function transform(x: number, y: number, sx: number, sy: number): string {
  return `translate(${x}px,${y}px) translate(${sx}%,${sy}%)`;
}

/**
 * Where a wrapper on `side` of `box`, `offset` pixels away, at `align`
 * along that side stands: the point the transform moves it to, and the
 * percentages of its own box it moves by from there. Along the side, the
 * box's edge's start (left, or right in right-to-left text; the top beside
 * it), middle, or end, the element's own start, middle, or end there.
 * "center" centres it on the box.
 */
function placement(
  { x, y, width, height }: Rect,
  side: Placed,
  align: Checked["align"],
  offset: number,
  rtl: boolean,
): [x: number, y: number, sx: number, sy: number] {
  if (side === "center") return [x + width / 2, y + height / 2, -50, -50];
  const beside = side === "left" || side === "right";
  let along = align === "start" ? 0 : align === "end" ? 1 : 0.5;
  if (rtl && !beside) along = 1 - along;
  return beside
    ? [
        side === "left" ? x - offset : x + width + offset,
        y + along * height,
        side === "left" ? -100 : 0,
        -100 * along,
      ]
    : [
        x + along * width,
        side === "top" ? y - offset : y + height + offset,
        -100 * along,
        side === "top" ? -100 : 0,
      ];
}
