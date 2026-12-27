// A chart's toolbar of buttons for what its controls do with a drag or a
// key (turn a 3D chart, pan and zoom a map, reset moved nodes), for people
// who use neither: shown while the pointer is over the chart or focus is in
// it, and focusable while hidden, which shows it. Its buttons, and the menu
// they become in a chart too narrow for them, are larger for a finger
// (control-size.ts). `interaction.toolbar: false` leaves every toolbar out;
// the keys and gestures stay.

import type { ItemPanel } from "../model/item-views.ts";
import type { Say } from "../model/messages.ts";
import type { ChangeCause } from "../model/model.ts";
import type { Panel, Rect, Scene } from "../scene/scene.ts";
import type { Theme } from "../theme.ts";
import { COARSE, TOUCH_SIZE } from "./control-size.ts";
import type { ControlsHost } from "./controls.ts";
import { menuIndex } from "./menu-keys.ts";

/** The buttons' width and height, and their glyphs', for a mouse. */
const SIZE = 24;
const GLYPH = 16;
/** The glyphs' for a finger: a little larger, in buttons with more room around them. */
const TOUCH_GLYPH = 20;
const GAP = 2;
/** How far the toolbar stays from the edges and boxes right of it and below it, where it has the room. */
const INSET = 6;
/** The menu's width, in a chart with room for it. */
const MENU_WIDTH = 160;

/** A circling arrow: back to the view the chart starts with. */
export const RESET_GLYPH = "M4.5 9A3.5 3.5 0 1 0 6 5.2M4 3v3h3";

/** What pressed a control's button: the pointer, or a key. */
export type Press = Extract<ChangeCause, "pointer" | "keyboard">;

/** Whether the chart shows its controls' toolbars (`interaction.toolbar`). */
export const toolbars = (host: ControlsHost): boolean =>
  host.model.config.interaction?.toolbar !== false;

/** What pressed a button, from its click's count: a key clicks with none. */
export function pressOf(detail: number): Press {
  return detail === 0 ? "keyboard" : "pointer";
}

export interface ToolButton {
  /** Its name now, as the chart's `messages` give it. */
  label(): string;
  /** SVG path data, drawn in a 16 x 16 box with round caps. */
  glyph: string;
  /** Acts on a press: of the pointer, or of a key (a click with no count). */
  act(cause: Press): void;
  /** For toggles: whether the button is pressed now (`aria-pressed`). */
  pressed?(): boolean;
  /** Whether the button is left out now, for buttons of options that may be off. */
  hidden?(): boolean;
}

/** What a toolbar reads of the scene it is placed in: its size, the strips kept for credits, and the insets' boxes. */
export interface PlacedScene extends Pick<Scene, "width" | "height" | "reserved"> {
  painted?: readonly Pick<Panel, "key" | "cover">[] | undefined;
}

/** The panel a toolbar acts in, and the key of its state: "" where that is the chart's one. */
export type ToolbarPanel = Pick<ItemPanel, "key" | "plot"> & { readonly state: string };

export class Toolbar {
  readonly element: HTMLDivElement;
  readonly #buttons: { button: HTMLButtonElement; tool: ToolButton; icon: SVGSVGElement }[];
  readonly #trigger: HTMLButtonElement;
  readonly #menu: HTMLDivElement;
  /** Whether the primary pointer is a finger, or as blunt: read as the toolbar is placed. */
  readonly #coarse: MediaQueryList | undefined;
  /** The buttons' width and height, and the least height of the menu's entries. */
  #size = SIZE;
  #compact = false;
  #fits = true;
  readonly #listening = new AbortController();
  #theme = "";
  #visible = false;
  /** The touch under way that found the buttons hidden: it shows them, and its click presses none. */
  #unseen: number | undefined;
  #shown = true;
  /** The chart's size, the pixels from its right and bottom edges to the toolbar, and the boxes kept clear. */
  #spot = { width: 0, height: 0, right: INSET, bottom: INSET, avoid: [] as readonly Rect[] };
  /** What the open menu was last placed by, to leave it, and its scrolling, alone where that is the same. */
  #placed = "";

  readonly #say: () => Say;
  readonly #name: () => string;

  /**
   * A toolbar named `name` in the bottom right corner of `root` (see
   * `place`); names are read again whenever it is placed, as the chart's
   * `messages`, which `say` writes, may change.
   */
  constructor(root: HTMLElement, say: () => Say, name: () => string, tools: readonly ToolButton[]) {
    this.#say = say;
    this.#name = name;
    const document = root.ownerDocument;
    this.#coarse = document.defaultView?.matchMedia?.(COARSE);
    this.element = document.createElement("div");
    this.element.setAttribute("role", "toolbar");
    const options = { signal: this.#listening.signal };
    const trigger = document.createElement("button");
    this.#trigger = trigger;
    trigger.type = "button";
    trigger.textContent = "⋯";
    trigger.setAttribute("aria-haspopup", "menu");
    const menu = document.createElement("div");
    this.#menu = menu;
    menu.setAttribute("role", "menu");
    menu.style.cssText = "position:absolute;z-index:2;overflow:auto;overscroll-behavior:contain";
    this.#close();
    trigger.addEventListener(
      "click",
      () => (menu.hidden ? this.#open() : this.#close(true)),
      options,
    );
    this.element.addEventListener(
      "keydown",
      (event) => {
        if (!this.#compact) return;
        const { key } = event;
        if (event.target === trigger && key === "ArrowDown") this.#open();
        else if (menu.hidden) return;
        else if (key === "Escape" || key === "Tab") {
          this.#close(true);
          if (key === "Tab") return;
        } else {
          const items = this.#items();
          const next = menuIndex(
            key,
            items.indexOf(event.target as HTMLButtonElement),
            items.length,
          );
          if (next === undefined) return;
          items[next]?.focus();
        }
        event.preventDefault();
        event.stopPropagation();
      },
      options,
    );
    this.element.addEventListener(
      "focusout",
      (event) => {
        if (!menu.hidden && !this.element.contains(event.relatedTarget as Node)) this.#close();
      },
      options,
    );
    // Firefox leaves an action shown in part where it is.
    menu.addEventListener("focusin", () => this.#reveal(), options);
    // A finger does not hover: the touch reaching the chart first would
    // press a button nobody has seen. It focuses the chart instead, which
    // keeps the buttons shown for the next.
    root.addEventListener(
      "click",
      (event) => {
        // A key's click, with no count, and another touch's leave this one
        // waiting for its own, which WebKit says is the mouse's.
        const { pointerId, pointerType, detail } = event as PointerEvent;
        if (this.#unseen === undefined || detail === 0) return;
        if (pointerType === "touch" && pointerId !== this.#unseen) return;
        this.#unseen = undefined;
        if (!this.element.contains(event.target as Node)) return;
        event.stopPropagation();
        root.focus({ preventScroll: true, focusVisible: false });
      },
      { ...options, capture: true },
    );
    // Safari does not focus buttons on click. Keep the menu focused until
    // the click reaches its action.
    this.element.addEventListener(
      "mousedown",
      (event) => {
        if (this.#compact) event.preventDefault();
      },
      options,
    );
    this.#buttons = tools.map((tool) => {
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${tool.glyph}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      // Through the CSSOM: a policy refusing style attributes refuses parsed ones.
      const icon = button.firstChild as SVGSVGElement;
      icon.style.cssText = "display:block;margin:auto;width:1em;height:1em";
      const click = ({ detail }: MouseEvent) => {
        if (this.#compact && !tool.pressed) this.#close(true);
        tool.act(pressOf(detail));
        this.refresh();
      };
      button.addEventListener("click", click, options);
      return { button, tool, icon };
    });
    this.element.append(...this.#buttons.map(({ button }) => button));
    this.refresh();
    this.#place();
    root.append(this.element);
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
    ) => {
      root.addEventListener(type, handler, options);
    };
    // A first finger's touch: a second one, or a mouse's pointer, leaves what it found.
    on("pointerenter", ({ pointerType, isPrimary, pointerId }) => {
      if (pointerType === "touch" && isPrimary)
        this.#unseen = this.#visible ? undefined : pointerId;
      this.#show(true);
    });
    // Ended without a click: cancelled, or held until another pointer presses.
    on("pointercancel", ({ pointerId }) => {
      if (pointerId === this.#unseen) this.#unseen = undefined;
    });
    on("pointerdown", ({ pointerType }) => {
      if (pointerType !== "touch") this.#unseen = undefined;
    });
    on("focusin", () => this.#show(true));
    const hide = () => {
      if (!root.matches(":hover,:focus-within")) this.#show(false);
    };
    on("pointerleave", () => setTimeout(hide));
    on("focusout", () => setTimeout(hide));
  }

  #items(): HTMLButtonElement[] {
    return this.#buttons
      .filter(({ button }) => button.style.display !== "none")
      .map(({ button }) => button);
  }

  #open(): void {
    this.#menu.hidden = false;
    this.#trigger.setAttribute("aria-expanded", "true");
    this.#placed = "";
    this.#placeMenu();
    this.#items()[0]?.focus();
  }

  #close(refocus = false): void {
    this.#menu.hidden = true;
    this.#trigger.setAttribute("aria-expanded", "false");
    if (refocus) this.#trigger.focus();
  }

  /** Keep the same buttons and actions in the row and its popup menu. */
  #collapse(compact: boolean): void {
    if (compact === this.#compact) return;
    const focused = this.element.matches(":focus-within");
    this.#compact = compact;
    this.#close();
    for (const { button, tool, icon } of this.#buttons) {
      button.replaceChildren(compact ? tool.label() : icon);
      button.tabIndex = compact ? -1 : 0;
      if (compact) button.setAttribute("role", tool.pressed ? "menuitemcheckbox" : "menuitem");
      else button.removeAttribute("role");
      button.removeAttribute(compact ? "aria-pressed" : "aria-checked");
      (compact ? this.#menu : this.element).append(button);
    }
    if (compact) this.element.append(this.#trigger, this.#menu);
    else {
      this.#trigger.remove();
      this.#menu.remove();
    }
    this.#paint();
    if (focused) (compact ? this.#trigger : this.#items()[0])?.focus();
  }

  /** Shows the toolbar at all, or leaves it out (none of its buttons apply). */
  set shown(shown: boolean) {
    this.#shown = shown;
    this.#place();
  }

  /**
   * Places the toolbar in the bottom right corner of a panel's plot, or of
   * the chart for its one state (""), at the size the primary pointer needs
   * now: clear of the strips the scene keeps for credits and of the insets
   * drawn over the panel, up from its corner or else left. Where its row
   * has no such place it is one button, and where that has none either it
   * is left out.
   */
  place(
    { width, height, reserved = [], painted = [] }: PlacedScene,
    { state, key, plot }: ToolbarPanel,
  ): void {
    const size = this.#coarse?.matches ? TOUCH_SIZE : SIZE;
    if (size !== this.#size) {
      this.#size = size;
      this.#paint();
    }
    const over = painted.slice(painted.findIndex((panel) => panel.key === key) + 1);
    const boxes = [...reserved, ...over.flatMap(({ cover }) => cover ?? [])];
    const room = state === "" ? { x: 0, y: 0, width, height } : plot;
    const count = this.refresh();
    const row = count * (size + GAP) - GAP;
    const spot =
      count > 0
        ? (cornerOf(room, row, size, boxes) ?? cornerOf(room, size, size, boxes))
        : undefined;
    this.#fits = !!spot;
    if (spot) {
      this.#collapse(spot.width < row);
      if (this.#compact) {
        const name = this.#say()("controls", "{name} controls", { name: this.#name() });
        this.#trigger.setAttribute("aria-label", name);
        this.#menu.setAttribute("aria-label", name);
      }
      this.#spot = {
        width,
        height,
        right: width - spot.x - spot.width,
        bottom: height - spot.y - size,
        avoid: reserved,
      };
      if (!this.#menu.hidden) this.#placeMenu();
    }
    this.#place();
  }

  /**
   * Places the open menu in the chart, which cuts what leaves it, clear of
   * the strips kept for credits: above the button that opens it where every
   * action fits there; else there or beside it, whichever is taller,
   * scrolling; over the button only where neither shows one action, as wide
   * as the strips beside the button leave.
   */
  #placeMenu(): void {
    const { width, height, right, bottom, avoid } = this.#spot;
    const size = this.#size;
    const placed = JSON.stringify([this.#spot, size, this.#items().length]);
    if (placed === this.#placed) return;
    this.#placed = placed;
    const menu = this.#menu;
    const { style, scrollTop } = menu;
    const wide = Math.min(width, MENU_WIDTH);
    style.width = `${wide}px`;
    const content = menu.scrollHeight;
    const top = height - bottom - size;
    let left = Math.max(0, width - right - wide);
    let spot = clearOf(avoid, left, wide, 0, top - GAP, content);
    const beside = width - right - size - GAP;
    if (spot.height < content && beside >= MENU_WIDTH / 2) {
      const narrow = Math.min(beside, MENU_WIDTH);
      const other = clearOf(avoid, beside - narrow, narrow, 0, height, content);
      if (other.height > spot.height) spot = other;
    }
    if (spot.height < size) {
      // The button is clear of every box, so what is left of its row is too.
      let end = left + wide;
      for (const box of avoid) {
        if (box.y > top + size - 1 || box.y + box.height < top + 1) continue;
        if (box.x < width - right - GAP) left = Math.max(left, box.x + box.width);
        else end = Math.min(end, box.x);
      }
      spot = clearOf(avoid, left, end - left, 0, height, content);
    }
    style.width = `${spot.width}px`;
    style.right = `${width - spot.x - spot.width - right}px`;
    style.bottom = `${height - spot.y - spot.height - bottom}px`;
    style.maxHeight = `${spot.height}px`;
    menu.scrollTop = scrollTop;
    this.#reveal();
  }

  /** Scrolls the menu, and nothing around it, until all of its focused action shows, or its top. */
  #reveal(): void {
    const menu = this.#menu;
    const entry = menu.querySelector<HTMLElement>(":focus");
    if (!entry) return;
    const { offsetTop: top, offsetHeight: height } = entry;
    menu.scrollTop = Math.min(top, Math.max(menu.scrollTop, top + height - menu.clientHeight));
  }

  /** Reads names, toggles' states, and which buttons are left out, again. */
  refresh(): number {
    named(this.element, this.#name());
    let count = 0;
    for (const { button, tool } of this.#buttons) {
      const label = tool.label();
      if (named(button, label)) {
        button.title = label;
        if (this.#compact) button.textContent = label;
      }
      if (tool.pressed) {
        const pressed = tool.pressed();
        button.setAttribute(this.#compact ? "aria-checked" : "aria-pressed", String(pressed));
        if (this.#compact) button.textContent = (pressed ? "✓ " : "") + label;
      }
      const hidden = tool.hidden?.();
      if (!hidden) count++;
      button.style.display = hidden ? "none" : "block";
    }
    return count;
  }

  /** Styles the buttons for a theme, when it changed. */
  style(theme: Theme): void {
    const css = `box-sizing:border-box;margin:0;padding:3px;border:1px solid ${theme.style.tooltip.stroke};border-radius:4px;background:${theme.style.tooltip.fill};color:${theme.text};cursor:pointer`;
    if (css === this.#theme) return;
    this.#theme = css;
    this.#paint();
  }

  #paint(): void {
    const size = this.#size;
    // The font's size is the glyphs' too, on a line no taller than the button.
    const square = `${this.#theme};width:${size}px;height:${size}px;font-size:${size === SIZE ? GLYPH : TOUCH_GLYPH}px;line-height:1`;
    this.#trigger.style.cssText = square;
    for (const { button } of this.#buttons)
      button.style.cssText = this.#compact
        ? `${this.#theme};width:100%;min-height:${size}px;overflow-wrap:anywhere`
        : square;
    this.refresh();
  }

  dispose(): void {
    this.#listening.abort();
    this.element.remove();
  }

  #show(visible: boolean): void {
    this.#visible = visible;
    this.#place();
  }

  /** Hidden buttons stay focusable, and show when focused; a toolbar left out is neither. */
  #place(): void {
    const shown = this.#shown && this.#fits;
    if (!shown) {
      if (this.element.matches(":focus-within"))
        this.element.parentElement?.focus({ preventScroll: true });
      this.#close();
    }
    const { right, bottom } = this.#spot;
    this.element.style.cssText = `position:absolute;right:${right}px;bottom:${bottom}px;display:${shown ? "flex" : "none"};gap:${GAP}px;transition:opacity 120ms;opacity:${this.#visible ? 1 : 0}`;
  }
}

/** Gives `element` the accessible name `name`: whether it had another. */
function named(element: HTMLElement, name: string): boolean {
  if (element.getAttribute("aria-label") === name) return false;
  element.setAttribute("aria-label", name);
  return true;
}

/**
 * Where something `width` by `height` goes in `plot`, clear of `boxes`: as
 * low as it can at the plot's right edge, or else left of a box, `INSET`
 * from what bounds it where there is the room; undefined where it fits nowhere.
 */
function cornerOf(
  plot: Rect,
  width: number,
  height: number,
  boxes: readonly Rect[],
): Rect | undefined {
  const right = plot.x + plot.width;
  for (const edge of [right, ...boxes.map(({ x }) => x)])
    for (const inset of [INSET, 0]) {
      const x = Math.max(plot.x, edge - inset - width);
      const room = clearOf(boxes, x, width, plot.y, plot.y + plot.height, height);
      if (edge <= right && edge - width >= plot.x && room.height >= height) {
        const y = Math.max(room.y, room.y + room.height - INSET - height);
        return { x, y, width, height };
      }
    }
  return undefined;
}

/**
 * The room from `top` to `foot` clear of `boxes` for something `wide` pixels
 * wide from `left`: the lowest as tall as `content`, or else the tallest.
 */
function clearOf(
  boxes: readonly Rect[],
  left: number,
  wide: number,
  top: number,
  foot: number,
  content: number,
): Rect {
  let room = { x: left, y: top, width: wide, height: 0 };
  // Boxes it only touches may meet it by a rounding error.
  const across = boxes
    .filter((box) => left + 0.01 < box.x + box.width && left + wide - 0.01 > box.x)
    .sort((a, b) => a.y - b.y);
  for (const box of [...across, { y: foot, height: 0 }]) {
    const height = Math.min(box.y, foot) - top;
    if (height >= content || height > room.height) room = { x: left, y: top, width: wide, height };
    top = Math.max(top, box.y + box.height);
  }
  return room;
}
