// What `renderToSnapshot` writes and `hydrateChart` reads: a chart's
// markup as the browser runtime builds it, and what the runtime needs to
// take its nodes over without drawing them again.

import type { Fonts } from "../fonts/registry.ts";
import type { OmissionReport } from "../model/omissions.ts";
import type { LegendAction } from "../spec/guides.ts";

/** The snapshot format this herceg writes and reads. */
export const SNAPSHOT_VERSION = 1;

/**
 * A chart rendered on a server, to show before its scripts run and to
 * hydrate (`hydrateChart`, or the adapters' `initial`). Plain JSON: it
 * travels with the page. Only the release that wrote it reads it.
 */
export interface ChartSnapshot {
  version: typeof SNAPSHOT_VERSION;
  /** The herceg release that wrote it (`VERSION`), the one that hydrates it: its markup is that release's. */
  release: string;
  /** The chart's element, as the browser runtime builds it: what the page shows first. */
  html: string;
  width: number;
  height: number;
  /** What its element's ids begin with; unique in the page. */
  idPrefix: string;
  /** The locale and time zone it was written in, which the chart keeps unless its options say otherwise. */
  locale: string;
  timeZone: string;
  /** How its text was measured: "estimate" (Helvetica metrics), or the fonts' fingerprint. */
  measure: string;
  /** What the runtime takes the nodes over with. */
  state: SnapshotState;
  /** What the chart's marks left out, as drawn (`OmissionReport`; `revision` 0). */
  omissions: OmissionReport;
}

/**
 * A geometry's or grid batch's nodes (a grid batch's kind is "grid"): its
 * key and kind, and the count of its elements, or its group's markup hash.
 */
export type SnapshotGeometry =
  | [key: string, kind: string, elements: number]
  | [key: string, kind: string, elements: -1, hash: number];

/** What the runtime's layers drew, in their order, for taking their nodes over. */
export interface SnapshotState {
  /**
   * Each panel, in paint order: its key, what it paints over its plot's
   * background in order, and when it has a background (its plot's, or an
   * inset's box), the hash of its markup.
   */
  panels: [key: string, content: SnapshotGeometry[], back?: number][];
  /** Hashes of the markup under every panel (the chart's background) and of the guides. */
  under: number;
  guides: number;
  /** Whether the layer made the chart's own clip path, for marks cut to the chart. */
  chartClip: boolean;
  /** Each legend button, in order. */
  legend: SnapshotLegendEntry[];
}

/**
 * A legend button: its key among the legend's buttons (`entryId`), and its
 * item and legend as a click on it reads them, which the runtime reports
 * the click on until a frame draws the legend.
 */
export interface SnapshotLegendEntry {
  id: string;
  key: string;
  label: string;
  /** The keys it hides and shows, when not its own key (`LegendItem.targets`). */
  targets?: readonly string[] | undefined;
  selects?: readonly string[] | undefined;
  /** A panel's legend: the subplot it hides and shows marks in. */
  panel?: string | undefined;
  action?: LegendAction | undefined;
}

/**
 * A name of `fonts` that is the same wherever the same faces are prepared:
 * their families, weights, and bytes.
 */
export function fontsFingerprint(fonts: Fonts): string {
  let h1 = 0x9e3779b9;
  let h2 = 0x85ebca6b;
  for (const { family, weight = "normal", data } of fonts.faces) {
    const name = `${family}|${weight}|${data.byteLength}`;
    for (let i = 0; i < name.length; i++) {
      h1 = Math.imul(h1 ^ name.charCodeAt(i), 2654435761);
      h2 = Math.imul(h2 ^ name.charCodeAt(i), 1597334677);
    }
    for (let i = 0; i < data.length; i++) {
      h1 = Math.imul(h1 ^ data[i]!, 2654435761);
      h2 = Math.imul(h2 ^ data[i]!, 1597334677);
    }
  }
  return `fonts ${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}
