// Tracks: the room kept along a chart's sides for what stands outside its
// plots (a title, a legend), measured first and stacked from each side's
// edge inward, outermost first; the panels take what is left.

import type { Side } from "../spec/place.ts";

/** Room asked for along a side of the chart, measured before the panels are placed. */
export interface TrackRequest {
  /** Who asks: a guide's key, such as "title" or "legend". */
  readonly key: string;
  readonly side: Side;
  /** How thick it is across its side, in pixels. */
  readonly size: number;
  /** Pixels kept between it and the next track inward, or the panels. */
  readonly gap: number;
  /** Omit this track past this share of the remaining span, before subtracting it. */
  readonly maxShare?: number | undefined;
}

/**
 * Stacks `requests` on each side inward from that side's edge in `edges`
 * (measured from the chart's top for top and bottom, from its left for
 * left and right), in the order given. Returns each track's top edge (top
 * and bottom tracks) or left edge (left and right ones), added to
 * `tracks`, and each side's edge after its tracks, where the panels' room
 * begins.
 */
export function stackTracks(
  requests: readonly TrackRequest[],
  edges: Readonly<Record<Side, number>>,
  tracks: Map<string, number> = new Map(),
): { tracks: Map<string, number>; edges: Record<Side, number> } {
  const at = { ...edges };
  for (const { key, side, size, gap, maxShare } of requests) {
    if (
      maxShare !== undefined &&
      size + gap >
        maxShare * (side === "top" || side === "bottom" ? at.bottom - at.top : at.right - at.left)
    )
      continue;
    if (side === "top" || side === "left") {
      tracks.set(key, at[side]);
      at[side] += size + gap;
    } else {
      at[side] -= size;
      tracks.set(key, at[side]);
      at[side] -= gap;
    }
  }
  return { tracks, edges: at };
}
