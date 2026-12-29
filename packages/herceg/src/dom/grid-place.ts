// Making and placing a grid's elements, and writing them only where they
// change: what the DOM grid (grid.ts) and its parts (grid-*.ts) share.

import type { GridColumnLayout } from "../grid/columns.ts";

/** A new `div`, with its class and role where given. */
export function newDiv(document: Document, className?: string, role?: string): HTMLDivElement {
  const div = document.createElement("div");
  if (className) div.className = className;
  if (role) div.setAttribute("role", role);
  return div;
}

/** A new `span` for the eye alone: names, states, and keys say the same to assistive technology. */
export function newMark(document: Document, className: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = className;
  span.setAttribute("aria-hidden", "true");
  return span;
}

/** The focused element of `node`'s document or shadow root. */
export function focusedIn(node: Node): Element | null {
  return (node.getRootNode() as Document | ShadowRoot).activeElement;
}

/**
 * Removes the listeners added with the signal of `listening`. Without an
 * error for a reason: one made as the signal aborts would hold the frames it
 * was made in, and all they close over (a component unmounting its grid),
 * for as long as the grid is kept.
 */
export function endListening(listening: AbortController) {
  listening.abort(null);
}

/** Ends the rows above a notice of the grid's (`notice`), as tall as it is now. */
export function endAbove(notice: HTMLElement, scroller: HTMLElement) {
  const bottom = notice.hidden ? "" : `${notice.offsetHeight}px`;
  if (scroller.style.bottom !== bottom) scroller.style.bottom = bottom;
}

/**
 * Places a cell over shown columns `start` to `end` (one column's, or a
 * header's over several) at `column`'s offset, width, and edge, in a grid of
 * columns `width` wide: cells of columns held at an edge are in the row's
 * flow and stick there (sticky offsets are their distances from the edge),
 * in body rows held by one element that does (`hg-held`);
 * the others are placed absolutely, and scroll under them.
 */
export function placeCell(
  element: HTMLElement,
  column: Pick<GridColumnLayout, "x" | "width" | "pinned" | "align">,
  layout: readonly GridColumnLayout[],
  start: number,
  end: number,
  width: number,
) {
  const style = element.style;
  const { pinned } = column;
  // The first cell held at the right goes after the others in the row's flow.
  const first = pinned === "right" && layout[start - 1]?.pinned !== "right";
  const last = pinned === "left" && layout[end]?.pinned !== "left";
  // Most cells keep their place when one column resizes: write only what changed.
  const set = (name: "left" | "right" | "marginLeft" | "width", value: string) => {
    if (style[name] !== value) style[name] = value;
  };
  set("left", pinned === "right" ? "" : `${column.x}px`);
  set("right", pinned === "right" ? `${width - column.x - column.width}px` : "");
  set("marginLeft", first ? "auto" : "");
  set("width", `${column.width}px`);
  setAttribute(element, "data-pin", pinned ?? "");
  // The boundary between held columns and those scrolling under them.
  setAttribute(element, "data-edge", first || last ? pinned! : "");
  setAttribute(element, "data-align", column.align);
}

/**
 * Sets an attribute unless it has the value; no value, or an empty one for
 * `data-` attributes, removes it.
 */
export function setAttribute(target: Element, name: string, value: string | undefined) {
  if (value === undefined || (value === "" && name.startsWith("data-"))) {
    if (target.hasAttribute(name)) target.removeAttribute(name);
  } else if (target.getAttribute(name) !== value) target.setAttribute(name, value);
}

export function setText(text: Text, value: string) {
  if (text.data !== value) text.data = value;
}

/**
 * Puts `elements` in `parent` in this order, with no other children, moving
 * as few as it can: browsers style, lay out, and paint an element that moves
 * anew, and it loses the page's focus. The one holding that (`fixed`) stays
 * put, and with it the most elements already in order with it and each other.
 */
export function arrange(parent: Element, elements: readonly Element[], fixed: Element | null) {
  const places = new Map<Element, number>();
  for (let child = parent.firstElementChild; child; child = child.nextElementSibling)
    places.set(child, places.size);
  const held = fixed ? elements.indexOf(fixed) : -1;
  const at = elements.map((element) => places.get(element) ?? -1);
  // The longest ascending run of places, gaps allowed: for each length, the
  // element that ends such a run earliest, and for each element the one before it.
  const ends: number[] = [];
  const before: number[] = [];
  for (let k = 0; k < at.length; k++) {
    const place = at[k]!;
    if (place < 0 || (held >= 0 && k !== held && k < held !== place < at[held]!)) continue;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (at[ends[middle]!]! < place) low = middle + 1;
      else high = middle;
    }
    before[k] = ends[low - 1] ?? -1;
    ends[low] = k;
  }
  let stays = ends.at(-1) ?? -1;
  let next: Element | null = null;
  for (let k = elements.length - 1; k >= 0; k--) {
    const element = elements[k]!;
    if (k === stays) stays = before[k]!;
    else parent.insertBefore(element, next);
    next = element;
  }
}
