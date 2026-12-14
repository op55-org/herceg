// A chart's toolbar of buttons for what its controls do with a drag or a
// key (turn a 3D chart, pan and zoom a map, reset moved nodes), for people
// who use neither: shown while the pointer is over the chart or focus is in
// it, and focusable while hidden, which shows it. `interaction.toolbar:
// false` leaves every toolbar out; the keys and gestures stay.

import type { ChangeCause } from "../model/model.ts";
import type { Rect } from "../scene/scene.ts";
import type { Theme } from "../theme.ts";
import type { ControlsHost } from "./controls.ts";
import { menuIndex } from "./menu-keys.ts";

const SIZE = 24;
const GAP = 2;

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
  label: string;
  /** SVG path data, drawn in a 16 x 16 box with round caps. */
  glyph: string;
  /** Acts on a press: of the pointer, or of a key (a click with no count). */
  act(cause: Press): void;
  /** For toggles: whether the button is pressed now (`aria-pressed`). */
  pressed?(): boolean;
  /** Whether the button is left out now, for buttons of options that may be off. */
  hidden?(): boolean;
}

export class Toolbar {
  readonly element: HTMLDivElement;
  readonly #buttons: { button: HTMLButtonElement; tool: ToolButton; icon: SVGSVGElement }[];
  readonly #trigger: HTMLButtonElement;
  readonly #menu: HTMLDivElement;
  #compact = false;
  #fits = true;
  readonly #listening = new AbortController();
  #theme = "";
  #visible = false;
  #shown = true;
  /** Pixels from the right and bottom edges of the chart. */
  #corner = "right:6px;bottom:6px";

  /** A toolbar named `label` in the bottom right corner of `root` (see `place`). */
  constructor(root: HTMLElement, label: string, tools: readonly ToolButton[]) {
    const document = root.ownerDocument;
    this.element = document.createElement("div");
    this.element.setAttribute("role", "toolbar");
    this.element.setAttribute("aria-label", label);
    const options = { signal: this.#listening.signal };
    const trigger = document.createElement("button");
    this.#trigger = trigger;
    trigger.type = "button";
    trigger.textContent = "⋯";
    trigger.setAttribute("aria-haspopup", "menu");
    const menu = document.createElement("div");
    this.#menu = menu;
    menu.setAttribute("role", "menu");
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
        if (!menu.hidden && !this.contains(event.relatedTarget)) this.#close();
      },
      options,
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
      button.title = tool.label;
      button.setAttribute("aria-label", tool.label);
      button.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="${tool.glyph}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      // Through the CSSOM: a policy refusing style attributes refuses parsed ones.
      const icon = button.firstChild as SVGSVGElement;
      icon.style.display = "block";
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
    const on = <K extends keyof HTMLElementEventMap>(type: K, handler: () => void) => {
      root.addEventListener(type, handler, options);
    };
    on("pointerenter", () => this.#show(true));
    on("focusin", () => this.#show(true));
    const hide = () => {
      if (!root.matches(":hover") && !root.contains(document.activeElement)) this.#show(false);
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
      button.replaceChildren(compact ? tool.label : icon);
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

  /** Whether an element is in the toolbar, whose presses are its buttons'. */
  contains(target: EventTarget | null): boolean {
    return this.element.contains(target as Node);
  }

  /** Shows the toolbar at all, or leaves it out (none of its buttons apply). */
  set shown(shown: boolean) {
    this.#shown = shown;
    this.#place();
  }

  /**
   * Places the toolbar in the bottom right corner of `room` (a panel's plot)
   * in a chart of `width` by `height`, above the boxes it would cover of
   * those `avoid` keeps clear (a base map's credit).
   */
  place(room: Rect | undefined, width: number, height: number, avoid: readonly Rect[] = []) {
    const row = this.refresh() * (SIZE + GAP) - GAP;
    this.#fits = row > 0 && Math.min(width, height) >= SIZE;
    this.#collapse(row > width);
    const wide = this.#compact ? SIZE : row;
    const tall = SIZE;
    const edge = (space: number, offset: number) => Math.max(0, Math.min(space, offset + 6));
    const right = edge(width - wide, room ? width - room.x - room.width : 0);
    let bottom = edge(height - tall, room ? height - room.y - room.height : 0);
    if (avoid.length > 0) {
      const x = width - right - wide;
      const across = avoid.filter((box) => x < box.x + box.width && x + wide > box.x);
      const clear = (y: number) =>
        across.every((box) => y >= box.y + box.height || y + tall <= box.y);
      // Up from its corner to the first height in the chart covering none
      // of the boxes across it; where there is none, it stays in its corner.
      const corner = height - bottom - tall;
      const y = [corner, ...across.map((box) => box.y - 2 - tall)]
        .filter((one) => one <= corner && one >= 0 && clear(one))
        .sort((a, b) => b - a)[0];
      if (y !== undefined) bottom = height - y - tall;
    }
    if (this.#compact) {
      const name = `${this.element.getAttribute("aria-label")} controls`;
      this.#trigger.setAttribute("aria-label", name);
      this.#menu.setAttribute("aria-label", name);
      const w = Math.min(width, 160);
      const above = bottom + tall + GAP;
      const foot = height - above >= tall ? above : 0;
      this.#menu.style.cssText = `position:absolute;overflow:auto;overscroll-behavior:contain;right:${Math.min(0, width - right - w)}px;bottom:${foot - bottom}px;width:${w}px;max-height:${height - foot}px`;
    }
    this.#corner = `right:${right}px;bottom:${bottom}px`;
    this.#place();
  }

  /** Reads toggles' states, and which buttons are left out, again. */
  refresh(): number {
    let count = 0;
    for (const { button, tool } of this.#buttons) {
      if (tool.pressed) {
        const pressed = tool.pressed();
        button.setAttribute(this.#compact ? "aria-checked" : "aria-pressed", String(pressed));
        if (this.#compact) button.textContent = (pressed ? "✓ " : "") + tool.label;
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
    const square = `${this.#theme};width:${SIZE}px;height:${SIZE}px`;
    this.#trigger.style.cssText = square;
    for (const { button } of this.#buttons)
      button.style.cssText = this.#compact
        ? `${this.#theme};width:100%;min-height:${SIZE}px;overflow-wrap:anywhere`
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
    this.element.style.cssText = `position:absolute;${this.#corner};display:${shown ? "flex" : "none"};gap:${GAP}px;transition:opacity 120ms;opacity:${this.#visible ? 1 : 0}`;
  }
}
