import { type LetterDepth, letterDepth, letterValues } from "../data/letter-values.ts";
import { type BoxStats, quantile, rankAt, type Sorted } from "../data/quantile.ts";
import type { MarkData, RowView, SchemaIn } from "../data/row-view.ts";
import type { Schema, Table } from "../data/table.ts";
import { rectDrawing } from "../draw/rect.ts";
import { BOXEN_NAMES } from "../options/names.ts";
import type { PointGeometry, RectGeometry, SegmentGeometry } from "../scene/scene.ts";
import type { BoxenSpec, BoxMeasure, Frozen } from "../spec/spec.ts";
import { boxenOptionError } from "./boxen-input.ts";
import { BoxesMark, BoxPen } from "./boxes.ts";
import { tableMark } from "./build.ts";
import type { DistributionOptions, Stat, Summary } from "./distribution.ts";
import { drawingRows } from "./drawn.ts";
import { type AxisFormat, type Frame, rowBuffer, type TableMark } from "./mark.ts";
import { rowOf, type Series } from "./series.ts";
import { refuseValues } from "./still.ts";
import type { SummaryTooltip } from "./summary-tooltip.ts";

export type BoxenOptions<S extends Schema> = DistributionOptions<S> &
  Pick<BoxenSpec, "depth" | "outlierProportion" | "trustAlpha" | "widthMethod" | "outliers"> & {
    tooltip?: SummaryTooltip<S, BoxMeasure>;
  };

/** How much of its slot the quartile box takes across its category. */
const WIDTH = 0.8;
/** The defaults of `outlierProportion` and `trustAlpha`, Seaborn's. */
const PROPORTION = 0.007;
const ALPHA = 0.05;

/** What a boxen mark keeps of a group's values. */
interface Letters {
  /** The levels: letter values each side. */
  k: number;
  /** The 2k letter values, lowest first; box i spans values i and i + 1. */
  values: Float64Array;
  /** Values beyond the outermost letter values, ascending. */
  outliers: number[];
}

type LetterStats = BoxStats & { letters: Letters };

/**
 * Letter-value plots of a number field's values per category: 2k - 1 boxes
 * between consecutive letter values, the quartile box widest and darkest,
 * each level out narrower and lighter, a line at the median, and dots at
 * the values beyond the outermost boxes.
 */
export class BoxenMark extends BoxesMark<BoxenSpec, Letters> {
  protected readonly width = WIDTH;

  constructor(spec: BoxenSpec, table: Table, view?: RowView) {
    const problem = boxenOptionError(spec);
    if (problem) throw new TypeError(problem);
    super(spec, table, undefined, view);
  }

  protected outliersOf(letters: Letters): readonly number[] {
    return letters.outliers;
  }

  protected override groupStats(sorted: Sorted): LetterStats {
    const { depth = "tukey", outlierProportion = PROPORTION, trustAlpha = ALPHA } = this.spec;
    const n = sorted.length;
    const k = n > 0 ? letterDepth(n, depth as LetterDepth, outlierProportion, trustAlpha) : 1;
    // No values (a group a selection holds none of) have no letter values.
    const values =
      n > 0 ? letterValues(sorted, k, depth === "full") : new Float64Array(2 * k).fill(Number.NaN);
    const low = values[0]!;
    const high = values[2 * k - 1]!;
    // Values past the outermost letter values: counted without reading the others where ranked.
    let [under, over] = [0, 0];
    if ("below" in sorted) [under, over] = [sorted.below(low), sorted.above(high)];
    else {
      while (under < n && sorted[under]! < low) under++;
      while (over < n && sorted[n - 1 - over]! > high) over++;
    }
    const outliers: number[] = [];
    for (let i = 0; i < under; i++) outliers.push(rankAt(sorted, i)!);
    for (let i = n - over; i < n; i++) outliers.push(rankAt(sorted, i)!);
    outliers.sort((a, b) => a - b);
    return {
      count: n,
      q1: quantile(sorted, 0.25),
      median: quantile(sorted, 0.5),
      q3: quantile(sorted, 0.75),
      low: n > 0 ? low : Number.NaN,
      high: n > 0 ? high : Number.NaN,
      outliers,
      letters: { k, values, outliers },
    };
  }

  protected describeGroup(_sorted: Sorted, stats: BoxStats): Letters {
    return (stats as LetterStats).letters;
  }

  protected describeSelected(_sorted: Sorted, stats: BoxStats): Letters {
    return (stats as LetterStats).letters;
  }

  /**
   * The levels geometry draws (of some width), each only where the axis
   * places both its letter values, the median (drawn on its own where a
   * log axis drops levels), and the outliers drawn. A level of no width
   * shares its values with a level beside it or the median, so the value
   * axis' extent is the same without it.
   */
  protected drawnValues(
    { stats, groups }: Summary<Letters>,
    row: number,
    add: (...values: number[]) => void,
  ): void {
    const group = groups[row]!;
    const { values } = group;
    const widths = this.#widths(group);
    for (let i = 0; i + 1 < values.length; i++) {
      if (widths[i]! > 0) add(values[i]!, values[i + 1]!);
    }
    add(stats.median[row]!);
    for (const value of this.dotted(group)) add(value);
  }

  /**
   * Each box's width relative to the quartile box's, by `widthMethod`, as
   * Seaborn's: level j of k (0 outermost) is 2^(j + 1 - k) wide
   * ("exponential"), (j + 1) / k ("linear"), or, for "area", as wide as
   * its share of values over its height, the tails' boxes holding half
   * the share of the box inside them. A box without height has none.
   */
  #widths({ k, values }: Letters): Float64Array {
    const method = this.spec.widthMethod ?? "exponential";
    const boxes = 2 * k - 1;
    const widths = new Float64Array(boxes);
    for (let i = 0; i < boxes; i++) {
      const level = i < k ? i : boxes - 1 - i;
      const exponent = level - 1 - k;
      if (method === "linear") widths[i] = level + 1;
      else if (method === "exponential") widths[i] = 2 ** exponent;
      else {
        const height = values[i + 1]! - values[i]!;
        const tail = level < k - 1 ? 1 : 0;
        widths[i] = height > 0 ? 2 ** (exponent - tail) / height : 0;
      }
    }
    let widest = 0;
    for (const width of widths) if (width > widest) widest = width;
    for (let i = 0; i < boxes; i++) widths[i] = widest > 0 ? widths[i]! / widest : 0;
    return widths;
  }

  geometry(
    series: readonly Series[],
    frame: Frame,
  ): (RectGeometry | SegmentGeometry | PointGeometry)[] {
    refuseValues(frame.keyed, this.spec.type);
    const out: (RectGeometry | SegmentGeometry | PointGeometry)[] = [];
    const across = this.horizontal ? frame.x : frame.y;
    const fillOpacity = this.spec.fillOpacity ?? 0.7;
    for (const [s, { offset, share }] of this.placements(series, frame)) {
      // A series without groups in a panel draws nothing there, but keeps its slot.
      if (s.length === 0) continue;
      const { groups, stats } = this.summaryOf(s);
      let levels = 0;
      let boxes = 0;
      let dots = 0;
      for (let k = 0; k < s.length; k++) {
        const letters = groups[rowOf(s, k)]!;
        levels = Math.max(levels, letters.k);
        boxes += 2 * letters.k - 1;
        dots += this.dotted(letters).length;
      }
      // A level's boxes across the groups, filled lighter the farther out
      // they are, and the summary row each draws, which picking names.
      const rects = Array.from({ length: levels }, (_, depth) =>
        frame.floats(s.key, `level${depth}`, s.length * 2 * 4),
      );
      const rectRows = Array.from({ length: levels }, (_, depth) =>
        rowBuffer(frame, s.key, `level${depth}-rows`, s.length * 2),
      );
      const counts = new Array<number>(levels).fill(0);
      const pen = new BoxPen(frame, s, this.horizontal, boxes * 4 + s.length, dots);
      const full = share * WIDTH * this.partWidth(s);
      for (const [row, place] of this.placed(s, frame)) {
        pen.row = row;
        const center = place + offset;
        const letters = groups[row]!;
        const widths = this.#widths(letters);
        const { k: depth, values } = letters;
        for (let i = 0; i < 2 * depth - 1; i++) {
          // Each part is drawn where its values can be placed: on a log
          // axis the outer boxes may reach zero or below while the rest shows.
          const p0 = across.map(values[i]!);
          const p1 = across.map(values[i + 1]!);
          const width = full * widths[i]!;
          if (!Number.isFinite(p0) || !Number.isFinite(p1) || !(width > 0)) continue;
          // Outer levels of groups with fewer levels than the deepest are lighter too.
          const level = (i < depth ? i : 2 * depth - 2 - i) + levels - depth;
          rectRows[level]![counts[level]!] = row;
          pen.box(rects[level]!, counts[level]!++, center - width / 2, center + width / 2, p0, p1);
        }
        const pm = across.map(stats.median[row]!);
        if (Number.isFinite(pm)) pen.line(center - full / 2, pm, center + full / 2, pm);
        for (const value of this.dotted(letters)) pen.dot(center, across.map(value));
      }
      for (let level = 0; level < levels; level++)
        out.push(
          drawingRows<RectGeometry>(
            {
              kind: "rect",
              draw: rectDrawing,
              key: `${s.key}|level${level}`,
              fill: s.color,
              // Seaborn's shading: 2^((level + 1 - k) / 3) of the quartile box's.
              fillOpacity: fillOpacity * 2 ** ((level + 1 - levels) / 3),
              rects: rects[level]!,
              count: counts[level]!,
              along: "xy",
            },
            rectRows[level]!,
          ),
        );
      out.push(...pen.geometry(1));
    }
    return out;
  }

  /** A group's median, quartiles, letter values, and counts, formatted as its value axis formats values. */
  pointText(series: Series, row: number, format: AxisFormat): string {
    const f = this.valueFormat(series, format);
    const { stats, groups } = this.summaryOf(series);
    const stat = (name: Stat) => stats[name][row]!;
    const { k, outliers } = groups[row]!;
    const n = stat("count");
    return `median ${f(stat("median"))}, quartiles ${f(stat("q1"))} to ${f(stat("q3"))}, ${k} ${k === 1 ? "level" : "levels"} from ${f(stat("low"))} to ${f(stat("high"))}, ${n} ${n === 1 ? "value" : "values"}${outliers.length ? `, ${outliers.length} ${outliers.length === 1 ? "outlier" : "outliers"}` : ""}${this.selectedText(series, row, f)}`;
  }
}

/**
 * Letter-value plots of `y` per category of `x` (or of `x` per category of
 * `y`, for horizontal boxes): nested boxes out from the median between the
 * quartiles, eighths, sixteenths, ..., and the values beyond them as dots.
 *
 * ```ts
 * boxen(requests, { x: "region", y: "latency" })
 * ```
 */
export function boxen<D extends MarkData>(
  data: D,
  options: BoxenOptions<SchemaIn<D>>,
): TableMark<Frozen<BoxenSpec>, SchemaIn<D>> {
  return tableMark(BoxenMark, "boxen", BOXEN_NAMES, data, options);
}
