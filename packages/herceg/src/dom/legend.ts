import { HIDDEN } from "../model/legend.ts";
import type { Say } from "../model/messages.ts";
import { itemsMarkup, shapeMarkup } from "../render/svg.ts";
import type { LegendGuide, LegendItem } from "../scene/scene.ts";
import type { TextPaint } from "../style/style.ts";
import type { Theme } from "../theme.ts";

export interface Entry {
  button: HTMLButtonElement;
  swatch: HTMLSpanElement;
  /** The label, and its text: in it when the label has a box, else the label itself. */
  label: HTMLSpanElement;
  text: HTMLSpanElement;
  /** What the entry last showed, to skip rewriting unchanged entries. */
  shown: string;
  /** The keys it hides and shows, in its legend's panel only for a panel's legend. */
  targets: string | readonly string[];
  /** What showing it lets go of, where more than `targets` (`LegendItem.shows`). */
  shows?: readonly string[] | undefined;
  panel?: string | undefined;
  /** Its click shows what it names: hidden, or hidden in some panels only (`LegendItem.mixed`). */
  show?: boolean | undefined;
  /** Its legend and item as last drawn: what a click on it is on. */
  drawn?: LegendClick | undefined;
}

/**
 * A legend entry clicked: what a click reads of its legend and item, as
 * drawn when the click came (or for markup the chart took over, as the
 * server drew them, see dom/adopt.ts).
 */
export interface LegendClick {
  guide: Pick<LegendGuide, "panel" | "action">;
  item: Pick<LegendItem, "key" | "label" | "targets" | "selects">;
}

/**
 * HTML legend with one button per series, named by what pressing it does.
 * Buttons are kept per series key and updated in place, so keyboard focus
 * survives re-renders, and the arrow keys, Home, and End move between them.
 * The interaction controller makes several one tab stop, a toolbar's; until
 * it loads, each is a tab stop.
 */
export class Legend {
  readonly element: HTMLDivElement;
  /**
   * The entry each click was on, noted before the click acts, which may
   * take the entry away (a listener hiding the legend): for a click the
   * chart holds until its interaction code loads.
   */
  readonly clicked = new WeakMap<Event, LegendClick>();
  /** The button drawing the legend took away as it had the focus, until the controller has read it. */
  focused: Element | null = null;
  readonly #entries: Map<string, Entry>;
  /** The listener of every button's clicks, calling the chart's `toggle`. */
  readonly #onClick: (event: MouseEvent) => void;
  /**
   * A new legend, or one taking over the element and entries of a chart's
   * server markup (`adopted`, see dom/adopt.ts). `toggle` hides and shows
   * what a button names, pressed by the pointer or the keyboard, and says
   * whether it showed it.
   */
  constructor(
    document: Document,
    toggle: (
      keys: string | readonly string[],
      panel: string | undefined,
      show: boolean | undefined,
      cause: "pointer" | "keyboard",
    ) => boolean,
    adopted?: { element: HTMLDivElement; entries: Map<string, Entry> },
  ) {
    this.element = adopted?.element ?? document.createElement("div");
    this.element.setAttribute("role", "group");
    // Laid out left to right, as the chart's SVG and its exports are, whatever the page's direction.
    this.element.style.cssText = "position:absolute;left:0;top:0;width:100%;height:0;direction:ltr";
    this.#entries = adopted?.entries ?? new Map();
    // One listener for every button, those adopted included.
    this.#onClick = (event) => {
      const { target, detail } = event;
      // A second click before the legend is drawn again undoes the first.
      for (const entry of this.#entries.values())
        if (entry.button.contains(target as Node)) {
          if (entry.drawn) this.clicked.set(event, entry.drawn);
          entry.show = !toggle(
            (entry.show && entry.shows) || entry.targets,
            entry.panel,
            entry.show,
            // A button pressed from the keyboard clicks with no count.
            detail === 0 ? "keyboard" : "pointer",
          );
        }
    };
    this.element.addEventListener("click", this.#onClick);
  }

  /**
   * Stops listening, as the chart is destroyed: the page may keep its
   * elements, which must not keep the chart through `toggle`.
   */
  dispose(): void {
    this.element.removeEventListener("click", this.#onClick);
  }

  /** Shows the legends' entries, each legend's in its label style; none without legends. */
  update(legends: readonly LegendGuide[], theme: Theme, say: Say): void {
    const called = say("legend", "Legend");
    if (this.element.getAttribute("aria-label") !== called)
      this.element.setAttribute("aria-label", called);
    const seen = new Set(
      legends.flatMap((legend) => legend.entries.map((item) => entryId(legend, item))),
    );
    // Return focus before removing its button, as for content in a tooltip
    // or anchor that disappears; the interaction controller hands it on.
    // Retained buttons stay in document order once the missing ones are gone.
    const { activeElement } = this.element.getRootNode() as Document | ShadowRoot;
    for (const [key, entry] of this.#entries) {
      if (seen.has(key)) continue;
      if (entry.button === activeElement) {
        this.focused = activeElement;
        this.element.parentElement?.focus({ preventScroll: true });
      }
      entry.button.remove();
      this.#entries.delete(key);
    }
    // An empty group would still be announced.
    const empty = !legends.some((legend) => legend.entries.length > 0);
    if (this.element.hidden !== empty) this.element.hidden = empty;
    const document = this.element.ownerDocument;
    let previous: Element | null = null;
    for (const legend of legends) {
      const labelStyle = labelStyles(legend);
      for (const item of legend.entries) {
        const id = entryId(legend, item);
        let entry = this.#entries.get(id);
        if (!entry) {
          const button = document.createElement("button");
          button.type = "button";
          const swatch = document.createElement("span");
          swatch.style.cssText = "width:10px;height:10px;border-radius:2px;flex:none";
          const label = document.createElement("span");
          button.append(swatch, label);
          entry = { button, swatch, label, text: label, shown: "", targets: item.key };
          this.#entries.set(id, entry);
        }
        entry.drawn = { guide: legend, item };
        entry.targets = item.targets ?? item.key;
        entry.shows = item.shows;
        entry.panel = legend.panel;
        entry.show = item.hidden || !!item.mixed;
        // Rewriting styles every frame would make the browser recompute them.
        const label = legend.label;
        // Named by what a click does (a mixed entry shows its series
        // everywhere), which says its state: `aria-pressed` would be read as
        // "selected", the word for what the chart's selection holds. The
        // controller, which knows the selection, says what a click on an
        // entry that selects does.
        const name = { name: item.label };
        const title =
          (legend.action ?? "hide") !== "hide"
            ? item.label
            : entry.show
              ? say("show", "Show {name}", name)
              : say("hide", "Hide {name}", name);
        const shown = `${title}|${legend.action}|${item.x}|${item.y}|${item.hidden}|${item.mixed}|${item.color}|${item.glyph}|${item.stroke}|${item.label}|${label.css}|${label.color}|${label.opacity}|${labelStyle}|${item.sample && JSON.stringify(item.sample)}`;
        if (shown !== entry.shown) {
          entry.shown = shown;
          show(entry, item, title, label, labelStyle, theme);
        }
        const { button } = entry;
        // Keep document (tab) order equal to legend order.
        const expected: Element | null = previous
          ? previous.nextElementSibling
          : this.element.firstElementChild;
        if (button !== expected) {
          this.element.insertBefore(button, expected);
          // Moving it took the focus from it; a listener may have given that elsewhere.
          if (button === activeElement && document.activeElement === document.body)
            button.focus({ preventScroll: true });
        }
        previous = button;
      }
    }
  }
}

/** The key of a legend entry's button: legends listing a series each have a button of their own for it. */
export function entryId(legend: LegendGuide, item: LegendItem): string {
  return JSON.stringify([legend.key, item.key]);
}

/**
 * CSS of the labels as the legend guide's text items draw them: their box,
 * whose edge is where the text would be without one, a line height and its
 * padding tall, its outline centered on its edge; and their text's halo.
 * Opacity is the text's alone (see `show`), which leaves the box as it is.
 */
function labelStyles(legend: LegendGuide): [box: string, text: string] {
  const { background, padding, lineHeight } = legend.label;
  const { halo } = legend;
  let box = "";
  if (background) {
    box = `background:${background.fill};line-height:${lineHeight}px;padding:${padding.map((p) => `${p}px`).join(" ")};border-radius:${background.radius ?? 0}px`;
    if (background.stroke) {
      const width = background.strokeWidth ?? 1;
      box += `;outline:${width}px solid ${background.stroke};outline-offset:${-width / 2}px`;
    }
  }
  let text = "";
  if (halo) {
    // The outline's inner half lies under the fill, as SVG halos' does.
    const color =
      halo.opacity < 1
        ? `color-mix(in srgb,${halo.color} ${halo.opacity * 100}%,transparent)`
        : halo.color;
    text = `-webkit-text-stroke:${halo.width}px ${color};paint-order:stroke fill`;
  }
  return [box, text];
}

function show(
  entry: Entry,
  item: LegendItem,
  title: string,
  paint: TextPaint,
  [box, ink]: [string, string],
  theme: Theme,
): void {
  const { button, swatch, label } = entry;
  // Text in a box takes an element of its own, so its opacity leaves the box alone.
  if (!box !== (entry.text === label)) {
    label.textContent = "";
    entry.text = box ? label.appendChild(label.ownerDocument.createElement("span")) : label;
  }
  const { text } = entry;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.style.cssText = `position:absolute;left:${item.x}px;top:${item.y}px;transform:translateY(-50%);display:flex;align-items:center;gap:6px;padding:0;border:0;background:none;cursor:pointer;color:${paint.color};font:${paint.css}`;
  // A hidden series' swatch and text fade, as static output draws them; the box does not.
  const fade = item.hidden ? HIDDEN : item.mixed ? (1 + HIDDEN) / 2 : 1;
  swatch.style.opacity = String(fade);
  // Point series show their symbol, as the SVG legend draws it; samples
  // the marks' look; others a rounded square.
  const { glyph, sample } = item;
  swatch.style.width = `${sample?.width ?? 10}px`;
  swatch.style.height = `${sample?.height ?? 10}px`;
  swatch.style.background = glyph || sample ? "none" : item.color;
  swatch.innerHTML = "";
  if (sample || glyph) {
    const svg = swatch.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", String(sample?.width ?? 10));
    svg.setAttribute("height", String(sample?.height ?? 10));
    // Through the CSSOM: a policy refusing style attributes refuses parsed ones.
    svg.style.display = "block";
    svg.style.overflow = "visible";
    svg.innerHTML = sample
      ? `<g transform="translate(0 ${sample.height / 2})">${itemsMarkup(sample.items, theme, () => "")}</g>`
      : shapeMarkup({
          type: "shape",
          d: glyph!,
          at: [5, 5],
          fill: item.color,
          stroke: item.stroke,
        });
    swatch.append(svg);
  }
  // Lines a line height apart, as static output draws them.
  label.style.cssText = `${box};unicode-bidi:plaintext;white-space:pre-line;line-height:${paint.lineHeight}px`;
  text.textContent = item.label;
  if (text !== label) text.style.cssText = ink;
  else if (ink) label.style.cssText += `;${ink}`;
  text.style.opacity = String(paint.opacity * fade);
  text.style.textDecoration = item.hidden ? "line-through" : "";
}
