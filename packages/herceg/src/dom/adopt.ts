// Taking over a chart's server markup (`renderToSnapshot`): its element and
// nodes become the runtime's, which draws again only what differs from
// them. The markup is checked against the snapshot's, node for node, before
// anything changes, so markup it does not match is left as it is.

import type { Fonts } from "../fonts/registry.ts";
import { estimateText, type MeasureText } from "../layout/text.ts";
import {
  type ChartSnapshot,
  fontsFingerprint,
  SNAPSHOT_VERSION,
  type SnapshotGeometry,
} from "../render/snapshot-format.ts";
import { ChartError } from "../spec/errors.ts";
import { VERSION } from "../version.ts";
import type { Entry } from "./legend.ts";
import type { LayerParts, PanelNodes, Retained } from "./svg-layer.ts";

/** What a chart takes over of its server markup. */
export interface AdoptedChart {
  /** What its ids begin with. */
  id: string;
  root: HTMLDivElement;
  layer: LayerParts;
  legend: { element: HTMLDivElement; entries: Map<string, Entry> };
  description: HTMLDivElement;
  live: HTMLDivElement;
  /** How the markup measured its text. */
  measure: MeasureText;
  /** The size it was laid out at, which the chart's first frame keeps; resizing follows. */
  size: { width: number; height: number };
}

const SVG = "http://www.w3.org/2000/svg";

/** A snapshot the chart cannot take over, refused at `path` (`initial` or `fonts`). */
function refused(path: string, message: string): ChartError {
  return new ChartError({ code: "load-failed", phase: "load", path, message });
}

/**
 * The parts of the chart `snapshot` describes, found in `host`: its
 * element, holding the markup `snapshot.html` wrote, and the nodes in it.
 * Throws a ChartError ("load-failed"), changing nothing, for another
 * release's snapshot, or markup or fonts the snapshot does not match,
 * named after what took them (`taker`: "hydrateChart", or an adapter's "Chart").
 */
export function adopt(
  host: Element,
  snapshot: ChartSnapshot,
  fonts: Fonts | undefined,
  taker: string,
): AdoptedChart {
  // Markup changes between releases, so only the release that wrote it reads it.
  if (snapshot?.version !== SNAPSHOT_VERSION || snapshot.release !== VERSION) {
    const release = typeof snapshot?.release === "string" ? snapshot.release : undefined;
    throw refused(
      "initial",
      `${taker} initial: a snapshot of ${release ? `herceg ${release}` : "another herceg release"}, and this is herceg ${VERSION}; render it again with this one`,
    );
  }
  const { idPrefix: id, state } = snapshot;
  const measure =
    snapshot.measure === "estimate"
      ? estimateText
      : fonts && fontsFingerprint(fonts) === snapshot.measure
        ? fonts.measure
        : undefined;
  if (!measure)
    throw refused(
      "fonts",
      `${taker} fonts: the snapshot measured its text with other fonts; give the chart the fonts it was rendered with`,
    );
  const unlike = () =>
    refused(
      "initial",
      `${taker} initial: the markup of "${id}" in the host is not the snapshot's; put initial.html in the host as it is`,
    );
  const root = [...host.querySelectorAll<HTMLDivElement>("[data-herceg]")].find(
    (element) => element.getAttribute("data-herceg") === id,
  );
  // What the layers would keep is what the snapshot says they drew: the
  // markup must be the snapshot's as written, its text and attributes too,
  // which the snapshot's own, parsed inertly, tells: in a document of its
  // own, which a page's policy does not check (Chrome reports a template's
  // style attributes). A style attribute the policy refused (which Firefox
  // empties) is the snapshot's, its styles written again once it is taken.
  const markup = new DOMParser().parseFromString(snapshot.html, "text/html").body.firstElementChild;
  const unapplied: [ElementCSSInlineStyle, string][] = [];
  if (!root || !markup || !sameMarkup(root, markup, unapplied)) throw unlike();
  // The pointer's overlay is not there: it is made when something first draws in it.
  const [svg, legend, description, live, ...rest] = root.children;
  if (!(svg instanceof SVGSVGElement) || rest.length) throw unlike();
  const count = state.panels.length;
  // After the chart's background, the layer draws each panel in paint
  // order: its background when it has one, then what it paints; the guides last.
  const [defs, under, ...groups] = svg.children;
  const guides = groups.pop();
  // Defs hold the chart's clip, when it has one, then each panel's, and
  // after a panel's with insets over it, what its other drawings keep to.
  const all = [...(defs?.children ?? [])];
  const chartClip = state.chartClip ? all.shift() : undefined;
  const keeps = new Map(
    all.filter(({ id }) => id.endsWith("-keep")).map((clip) => [clip.id, clip]),
  );
  const clips = all.filter(({ id }) => !keeps.has(id));
  const backs = state.panels.filter(([, , back]) => back !== undefined).length;
  if (
    defs?.tagName !== "defs" ||
    groups.length !== count + backs ||
    clips.length !== count ||
    !guides ||
    !(legend instanceof HTMLDivElement) ||
    !(description instanceof HTMLDivElement) ||
    !(live instanceof HTMLDivElement)
  )
    throw unlike();
  const panels = new Map<string, PanelNodes>();
  let at = 0;
  state.panels.forEach(([key, content, back], i) => {
    const box = back === undefined ? undefined : groups[at++];
    const group = groups[at++]!;
    const clip = clips[i];
    if (clip?.tagName !== "clipPath") throw unlike();
    const keep = keeps.get(`${clip.id}-keep`);
    const [marks, grids] = retained(group, content, unlike);
    panels.set(key, {
      clip: clip as SVGClipPathElement,
      cut: clip.innerHTML,
      content: group as SVGGElement,
      marks,
      grids,
      ...(box && { back: { group: box as SVGGElement, hash: back! } }),
      ...(keep && { keep: { clip: keep as SVGClipPathElement, cut: keep.innerHTML } }),
    });
  });
  const buttons = [...legend.children];
  if (buttons.length !== state.legend.length) throw unlike();
  const entries = new Map<string, Entry>();
  state.legend.forEach(({ id, key, label: name, targets, selects, panel, action }, i) => {
    const button = buttons[i] as HTMLButtonElement;
    const [swatch, label] = button.children as unknown as [HTMLSpanElement, HTMLSpanElement];
    if (button.tagName !== "BUTTON" || !swatch || !label) throw unlike();
    // A label in a box holds its text in an element of its own.
    const text = (label.firstElementChild as HTMLSpanElement | null) ?? label;
    entries.set(id, {
      button,
      swatch,
      label,
      text,
      shown: "",
      targets: targets ?? key,
      panel,
      // What a click is on until a frame draws the legend: the server's.
      drawn: { guide: { panel, action }, item: { key, label: name, targets, selects } },
    });
  });
  // Through the CSSOM, which a policy refusing style attributes allows.
  for (const [element, css] of unapplied) element.style.cssText = css;
  return {
    id,
    root,
    layer: {
      svg,
      defs: defs as SVGDefsElement,
      under: under as SVGGElement,
      guides: guides as SVGGElement,
      panels,
      underHash: state.under,
      guidesHash: state.guides,
      clips: count,
      chartClip: chartClip?.firstElementChild as SVGRectElement | undefined,
    },
    legend: { element: legend, entries },
    description,
    live,
    measure,
    size: { width: snapshot.width, height: snapshot.height },
  };
}

/**
 * What a panel's group holds, as the layer keeps it (see `Retained`): its
 * geometry's nodes, and its grid batches'.
 */
function retained(
  group: Element,
  content: readonly SnapshotGeometry[],
  unlike: () => Error,
): [Map<string, Retained>, Map<string, Retained>] {
  const nodes = [...group.children];
  const marks = new Map<string, Retained>();
  const grids = new Map<string, Retained>();
  let at = 0;
  for (const [key, kind, elements, hash] of content) {
    const length = elements < 0 ? 1 : elements;
    const taken = nodes.slice(at, at + length);
    at += length;
    if (
      taken.length !== length ||
      taken.some((node) => node.namespaceURI !== SVG || node.getAttribute("data-kind") !== kind)
    )
      throw unlike();
    (kind === "grid" ? grids : marks).set(key, {
      kind,
      nodes: taken,
      hash,
      // The attributes the drawing set; the layer's own `data-kind` is not one.
      names: taken.map((node) => node.getAttributeNames().filter((name) => name !== "data-kind")),
    });
  }
  if (at !== nodes.length) throw unlike();
  return [marks, grids];
}

/**
 * Whether the page's `a` is the snapshot's `b` (as `isEqualNode` says),
 * where a style attribute whose styles a page's policy refused (kept but
 * not applied, or emptied) is `b`'s: each such element is added to
 * `unapplied` with the snapshot's styles.
 */
function sameMarkup(a: Node, b: Node, unapplied: [ElementCSSInlineStyle, string][]): boolean {
  if (a.nodeType !== 1) return a.isEqualNode(b);
  const [x, y] = [a as Element, b as Element];
  if (
    b.nodeType !== 1 ||
    x.namespaceURI !== y.namespaceURI ||
    x.localName !== y.localName ||
    x.attributes.length !== y.attributes.length ||
    a.childNodes.length !== b.childNodes.length
  )
    return false;
  for (const { namespaceURI, localName, name, value } of x.attributes) {
    // By namespace and qualified name, as `isEqualNode` compares them.
    const node = y.getAttributeNodeNS(namespaceURI, localName);
    const written = node?.name === name ? node.value : null;
    const style = namespaceURI === null && localName === "style";
    if (written === value && (!style || (x as HTMLElement).style.length > 0)) continue;
    if (!style || written === null || (value !== "" && value !== written)) return false;
    unapplied.push([x as HTMLElement, written]);
  }
  for (let i = 0; i < a.childNodes.length; i++)
    if (!sameMarkup(a.childNodes[i]!, b.childNodes[i]!, unapplied)) return false;
  return true;
}
