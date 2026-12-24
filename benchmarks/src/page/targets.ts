// The items a hover's moves are aimed at.

import { random } from "../datasets.ts";
import type { ChartType } from "../scenarios/types.ts";

/**
 * The indices, among a chart's `points` items (series 0's, for lines), that
 * `count` moves over a chart of `kind` are aimed at, in order: for points,
 * drawn from a fixed seed; for lines, a sweep from 5% to 95% of the series,
 * left to right.
 */
export function hoverItems(kind: ChartType, points: number, count: number): number[] {
  if (kind === "scatter" || kind === "bubble") {
    const next = random(42);
    return Array.from({ length: count }, () => Math.floor(next() * points));
  }
  return Array.from({ length: count }, (_, i) =>
    Math.round(points * (0.05 + (0.9 * i) / Math.max(1, count - 1))),
  );
}
