// Labels a mark draws as it draws itself, fitted at what they label (bars'
// value labels), which a panel's placer pins or leaves out where a label of
// their overlap group gives way (layout/placer.ts). The mark records, for
// each geometry drawing such labels, their boxes and turns and how to draw
// that geometry again with some of them alone; the placer finds them in the
// panel's drawing as the chart keeps it, a highlight's copies too. Marks
// import this alone, never the placer.

import type { Geometry } from "../scene/scene.ts";

/** Labels one geometry draws, as its mark drew them where the panel's placer places them. */
export interface DrawnLabels {
  /** Per label, its box as painted (x, y, width, height): with its box's outline, or its halo. */
  readonly boxes: readonly number[];
  /**
   * Per label, its turn among its mark's: its series' place among the
   * mark's series, then its row, as one number (`turnOf`).
   */
  readonly turns: readonly number[];
  /** The geometry drawing only the labels at `kept` (indices, in order), with their names for value transitions. */
  subset(kept: readonly number[]): Geometry;
}

/** Each geometry drawing labels a panel's placer may leave out, and those labels. */
export const drawnLabels = /* @__PURE__ */ new WeakMap<Geometry, DrawnLabels>();

/** A label's turn: by its series' place among its mark's, then by its row. */
export const turnOf = (series: number, row: number): number => series * 2 ** 32 + row;
