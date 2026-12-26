// What box plots and letter-value plots share: boxes with their outline,
// lines across them, and dots at outliers, written into a chart's buffers
// as they are found, with the summary row each stands for.

import type { RowView } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import { pointDrawing } from "../draw/point.ts";
import { segmentDrawing } from "../draw/segments.ts";
import type { PointGeometry, SegmentGeometry } from "../scene/scene.ts";
import type { BoxenSpec, BoxPlotSpec } from "../spec/spec.ts";
import { DistributionMark } from "./distribution.ts";
import { drawingRows } from "./drawn.ts";
import { type Frame, rowBuffer } from "./mark.ts";
import type { Series } from "./series.ts";

/** Radius of outliers' dots, in pixels. */
const RADIUS = 2.5;

const NO_OUTLIERS: readonly number[] = [];

export abstract class BoxesMark<T extends BoxPlotSpec | BoxenSpec, G> extends DistributionMark<
  T,
  G
> {
  /** Its medians paint over its boxes: picked by what it draws (see `Mark.pickDrawn`). */
  readonly pickDrawn = true;
  /** Room past the outermost whisker or outlier for an outlier's dot. */
  readonly inset: { readonly x: number; readonly y: number };
  protected readonly noun = ["box", "boxes"] as const;

  constructor(spec: T, table: Table, axes?: { x: string; y: string }, view?: RowView) {
    super(spec, table, axes, view);
    const room = spec.outliers === false ? 0 : RADIUS + 1;
    this.inset = this.horizontal ? { x: room, y: 0 } : { x: 0, y: room };
  }

  /** A group's outliers, ascending. */
  protected abstract outliersOf(group: G): readonly number[];

  /** The outliers drawn; those left out are still in the summary, and tooltips count them. */
  protected dotted(group: G): readonly number[] {
    return this.spec.outliers === false ? NO_OUTLIERS : this.outliersOf(group);
  }

  /** From the lowest value or outlier drawn to the highest. */
  span(series: Series, row: number): readonly [number, number] {
    const { stats, groups } = this.summaryOf(series);
    const [low, high] = [stats.low[row]!, stats.high[row]!];
    const outliers = this.dotted(groups[row]!);
    return [Math.min(low, outliers[0] ?? low), Math.max(high, outliers.at(-1) ?? high)];
  }

  /** Outlier dots at an end of the span reach their radius past it. */
  override paintedPast(series: Series, row: number): readonly [number, number, number] {
    const outliers = this.dotted(this.summaryOf(series).groups[row]!);
    const [low, high] = this.span(series, row);
    return [
      outliers[0] === low ? RADIUS : 1,
      outliers.at(-1) === high ? RADIUS : 1,
      outliers.length > 0 ? RADIUS : 0,
    ];
  }
}

/** The strokes and outliers of a series' boxes, given along the categories (`a`) and across them (`c`). */
export class BoxPen {
  /** The summary row what is drawn next stands for. */
  row = 0;
  readonly #horizontal: boolean;
  readonly #color: string;
  readonly #key: string;
  readonly #lines: Float32Array;
  readonly #lineRows: Uint32Array;
  #segments = 0;
  readonly #dots: Float32Array;
  readonly #dotRows: Uint32Array;
  #count = 0;

  /** For at most `segments` lines and `dots` outliers. */
  constructor(frame: Frame, s: Series, horizontal: boolean, segments: number, dots: number) {
    this.#horizontal = horizontal;
    this.#color = s.color;
    this.#key = s.key;
    this.#lines = frame.floats(s.key, "lines", segments * 4);
    this.#lineRows = rowBuffer(frame, s.key, "line-rows", segments);
    this.#dots = frame.floats(s.key, "outliers", dots * 2);
    this.#dotRows = rowBuffer(frame, s.key, "outlier-rows", dots);
  }

  line(a0: number, c0: number, a1: number, c1: number): void {
    this.#lineRows[this.#segments] = this.row;
    const at = this.#segments++ * 4;
    this.#lines.set(this.#horizontal ? [c0, a0, c1, a1] : [a0, c0, a1, c1], at);
  }

  /** A box between `c0` and `c1`: its rectangle, the `index`-th of `rects`, and its outline. */
  box(rects: Float32Array, index: number, a0: number, a1: number, c0: number, c1: number): void {
    const [from, to] = [Math.min(c0, c1), Math.max(c0, c1)];
    rects.set(
      this.#horizontal ? [from, a0, to - from, a1 - a0] : [a0, from, a1 - a0, to - from],
      index * 4,
    );
    this.line(a0, from, a1, from);
    this.line(a0, to, a1, to);
    this.line(a0, from, a0, to);
    this.line(a1, from, a1, to);
  }

  /** An outlier's dot, unless its axis has no place for it. */
  dot(a: number, c: number): void {
    if (!Number.isFinite(c)) return;
    this.#dotRows[this.#count] = this.row;
    this.#dots.set(this.#horizontal ? [c, a] : [a, c], this.#count++ * 2);
  }

  geometry(strokeWidth: number): [SegmentGeometry, PointGeometry] {
    return [
      drawingRows<SegmentGeometry>(
        {
          kind: "segments",
          draw: segmentDrawing,
          key: `${this.#key}|lines`,
          stroke: this.#color,
          strokeWidth,
          coords: this.#lines,
          count: this.#segments,
        },
        this.#lineRows,
      ),
      drawingRows<PointGeometry>(
        {
          kind: "point",
          draw: pointDrawing,
          key: `${this.#key}|outliers`,
          fill: this.#color,
          fillOpacity: 0.75,
          opaque: false,
          radius: RADIUS,
          symbol: "circle",
          coords: this.#dots,
          count: this.#count,
        },
        this.#dotRows,
      ),
    ];
  }
}
