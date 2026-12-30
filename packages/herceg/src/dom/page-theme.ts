import { colorChannels, luminance } from "../scale/color.ts";
import type { ThemeEnvironment } from "../theme.ts";

let swatch: CanvasRenderingContext2D | null | undefined;

/** Channels (0 to 255) and alpha of a computed CSS color. */
function rgba(color: string): [number, number, number, number] {
  const channels = colorChannels(color);
  if (channels) return channels;
  // Colors in other spaces (oklch, display-p3) become sRGB by painting them.
  swatch ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!swatch) return [0, 0, 0, 1];
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = color;
  swatch.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = swatch.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, Math.round((a! / 255) * 1000) / 1000];
}

/** A computed CSS color as the renderers read it: hex when opaque, `rgba()` otherwise. */
function portable(color: string): string {
  const [r, g, b, a] = rgba(color);
  if (a === 0) return "transparent";
  if (a < 1) return `rgba(${r}, ${g}, ${b}, ${a})`;
  return hex([r, g, b]);
}

function hex(channels: readonly number[]): string {
  return `#${channels.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * What is drawn behind `element`: its parent, across slots and shadow roots.
 * The walk ends at the document; a chart in a frame judges the frame's page.
 */
function behind(element: Element): Element | null {
  if (element.assignedSlot) return element.assignedSlot;
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return "host" in root ? (root as ShadowRoot).host : null;
}

/**
 * The opaque color `element` sits on: the background colors behind it, over
 * the page's canvas, which is dark when the page allows a dark color scheme
 * and the user prefers one. Where the page does not say (a picture or a
 * gradient, or a frame showing what is under it, as some notebooks'), its
 * text does: text too light to read on white is on something dark.
 */
function surfaceOf(element: HTMLElement): string {
  const layers: [number, number, number, number][] = [];
  let last: Element = element;
  let pictured = false;
  for (let at: Element | null = element; at && !pictured; at = behind(at)) {
    last = at;
    const style = at.ownerDocument.defaultView?.getComputedStyle(at);
    // Out of the page, elements have no style.
    if (!style?.backgroundColor) break;
    const layer = rgba(style.backgroundColor);
    if (layer[3] > 0) layers.push(layer);
    if (layer[3] >= 1) break;
    pictured = style.backgroundImage !== "none";
  }
  let color: [number, number, number] = [255, 255, 255];
  if (layers.at(-1)?.[3] !== 1) {
    const text = element.ownerDocument.defaultView?.getComputedStyle(element).color;
    // Browsers paint dark canvases a near-black gray.
    if ((!pictured && darkCanvas(last.ownerDocument)) || (text && luminance(rgba(text)) > 0.475))
      color = [18, 18, 18];
  }
  for (let i = layers.length - 1; i >= 0; i--) {
    const [r, g, b, a] = layers[i]!;
    color = [r * a + color[0] * (1 - a), g * a + color[1] * (1 - a), b * a + color[2] * (1 - a)];
  }
  return hex(color);
}

/** Whether a document's canvas, under all its elements, is dark. */
function darkCanvas(document: Document): boolean {
  const view = document.defaultView;
  const scheme = view?.getComputedStyle(document.documentElement).colorScheme ?? "";
  if (!scheme.includes("dark")) return false;
  return (
    !scheme.includes("light") ||
    (view?.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false)
  );
}

/**
 * Calls `use` with what themes that follow the page read: the color
 * `element` sits on (white while `printing`, as pages print no backgrounds
 * unless they ask to), and CSS values as they compute inside it. CSS
 * variables that are not set fall back as in CSS: to their fallback, else
 * to the inherited value.
 */
export function readPage<T>(
  element: HTMLElement,
  use: (page: ThemeEnvironment) => T,
  printing = false,
): T {
  const document = element.ownerDocument;
  let probe: HTMLElement | undefined;
  // Themes repeat values (a variable in several tokens); each is read once.
  const read = new Map<string, string>();
  const computed = (property: "color" | "fontFamily", value: string) => {
    const key = `${property}:${value}`;
    let result = read.get(key);
    if (result !== undefined) return result;
    if (!probe) {
      probe = document.createElement("span");
      probe.style.display = "none";
      element.append(probe);
    }
    probe.style[property] = "";
    probe.style[property] = value;
    result = getComputedStyle(probe)[property];
    if (property === "color") result = portable(result);
    read.set(key, result);
    return result;
  };
  try {
    return use({
      get surface() {
        return printing && getComputedStyle(element).printColorAdjust !== "exact"
          ? "#ffffff"
          : surfaceOf(element);
      },
      color: (value) => computed("color", value),
      font: (value) => computed("fontFamily", value),
    });
  } finally {
    probe?.remove();
  }
}

/**
 * Calls `changed` when the page around `element` may have switched themes:
 * its preferred color scheme changed, an attribute (a class, style, or data
 * attribute) of an element around it did, or a background there reached its
 * color.
 */
export function watchPage(element: HTMLElement, changed: () => void): () => void {
  const scheme = element.ownerDocument.defaultView?.matchMedia?.("(prefers-color-scheme: dark)");
  scheme?.addEventListener("change", changed);
  const settled = ({ propertyName, target, currentTarget }: Event & { propertyName?: string }) => {
    if (propertyName === "background-color" && target === currentTarget) changed();
  };
  const around: Element[] = [];
  for (let at: Element | null = element; at; at = behind(at)) around.push(at);
  const observer =
    typeof MutationObserver === "undefined" ? undefined : new MutationObserver(changed);
  for (const at of around) {
    observer?.observe(at, { attributes: true });
    // Not from their document: shadow roots keep these events in.
    at.addEventListener("transitionend", settled);
  }
  return () => {
    scheme?.removeEventListener("change", changed);
    for (const at of around) at.removeEventListener("transitionend", settled);
    observer?.disconnect();
  };
}
