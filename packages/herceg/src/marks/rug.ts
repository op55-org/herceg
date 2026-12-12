import type { RowView } from "../data/row-view.ts";
import type { CategoryField, NumericField, Schema, Table } from "../data/table.ts";
import { segmentDrawing } from "../draw/segments.ts";
import type { Breaks } from "../lod/m4.ts";
import { clearDomain } from "../model/clearance.ts";
import type { Tally } from "../model/omissions.ts";
import type { MarkAxis } from "../options/mark-axis.ts";
import { RUG_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import type { SegmentGeometry } from "../scene/scene.ts";
import type { Clip, Frozen, RugSpec } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { colored } from "./colored.ts";
import { type DrawnMark, drawingRows, type PickQuery, type PickResult } from "./drawn.ts";
import type { CssColor, ItemKeyed, SeriesName } from "./encoding.ts";
import { definedFields } from "./line.ts";
import {
  type AxisFormat,
  type BandContext,
  type Bands,
  buildSeries,
  CATEGORY,
  checkItemKey,
  type Frame,
  frozen,
  type Hit,
  type MARK,
  type Mark,
  type MarkKey,
  type MarkSources,
  NUMERIC,
  type Palette,
  requireField,
  rowBuffer,
  type SeriesSource,
  SeriesSplitter,
  type SummaryContext,
  type TableMark,
} from "./mark.ts";
import { isRowView, type MarkRows, rowsOf } from "./rows.ts";
import { lowerPosition, rowOf, type Series, xExtent } from "./series.ts";
import { boxOf, clipBox, distanceToCut, paintedLater } from "./shapes.ts";
import { refuseValues } from "./still.ts";
import { checkTooltip, type MarkTooltip } from "./tooltip-fields.ts";
import { unionExtent } from "./trace.ts";
import { otherAxis } from "./value-axis.ts";

interface RugStyle<S extends Schema> extends ItemKeyed<S>, SelectionLooks {
  series?: CategoryField<S>;
  /**
   * A category field naming the series, whose values color them (as
   * `series` does, which must then name it too), or a color for every
   * mark's lines, as `stroke` sets it.
   */
  color?: CategoryField<S> | CssColor;
  /** Length into the plot, in CSS pixels. Default 8. */
  length?: number;
  stroke?: string;
  /** Width in CSS pixels. Default 1. */
  strokeWidth?: number;
  label?: SeriesName<S>;
  /** `false` leaves the mark out of the chart's legends. */
  legend?: false;
  axis?: MarkAxis;
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot", "chart", or false for
   * nothing, so markers at the plot's edge show whole. Without it, data is
   * cut to the plot and labels are drawn whole.
   */
  clip?: Clip;
  /** Where it is drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  panel?: string;
  /** Fields of the row tooltips show besides the mark's values, such as counts that are not plotted. */
  tooltip?: MarkTooltip<S>;
  id?: string;
}

/** Exactly one number or time field, with sides appropriate to its axis. */
export type RugOptions<S extends Schema> = RugStyle<S> &
  (
    | { x: NumericField<S>; y?: never; side?: "bottom" | "top" }
    | { y: NumericField<S>; x?: never; side?: "left" | "right"; axis?: "left" }
  );

/** Packed ticks, one per observation, at the plot edge. */
export class RugMark implements Mark<Frozen<RugSpec>> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<RugSpec>;
  readonly table: Table;
  /** The view of `table` whose rows the mark draws, when it draws only some (see `rowsOf`). */
  readonly view: RowView | undefined;
  readonly identity: MarkSources;
  readonly tooltip: "x" | "y";
  /**
   * Half a tick's width, along its axis: automatic padding keeps the ticks
   * of the least and greatest values whole inside the plot.
   */
  readonly inset: { x: number; y: number };
  readonly clearDomain = clearDomain;
  readonly #field: string;
  readonly #split: SeriesSplitter;
  /** The sources as split, and their rows in order of value, while the split is the same. */
  #ordered: { split: SeriesSource[]; sources: SeriesSource[] } | undefined;
  /** Repeated parts count a value when any panel's scale can show it. */
  readonly #positive = new WeakMap<Series, boolean>();

  constructor(input: RugSpec, table: Table<Schema>, view?: RowView) {
    this.spec = frozen(colored(input, table, "stroke"));
    checkTooltip(table, this.spec.tooltip, "rug");
    checkItemKey(table, this.spec.itemKey, "rug");
    this.table = table;
    this.view = view;
    const spec = this.spec;
    if ((spec.x !== undefined) === (spec.y !== undefined))
      throw new TypeError("rug: needs exactly one of x and y");
    this.tooltip = spec.x !== undefined ? "x" : "y";
    this.#field = (spec.x ?? spec.y)!;
    const sides = this.tooltip === "x" ? ["bottom", "top"] : ["left", "right"];
    if (spec.side !== undefined && !sides.includes(spec.side))
      throw new TypeError(
        `rug side: expected "${sides.join('" or "')}"; received ${JSON.stringify(spec.side)}`,
      );
    if (this.tooltip === "y" && spec.axis !== undefined && spec.axis !== "left")
      throw new TypeError(`rug axis: a y rug has no ${otherAxis(spec.axis)}`);
    if (spec.length !== undefined && !(Number.isFinite(spec.length) && spec.length > 0))
      throw new TypeError(`rug length: expected a positive number; received ${spec.length}`);
    if (
      spec.strokeWidth !== undefined &&
      !(Number.isFinite(spec.strokeWidth) && spec.strokeWidth >= 0)
    )
      throw new TypeError(
        `rug strokeWidth: expected 0 or more pixels; received ${spec.strokeWidth}`,
      );
    const half = (spec.strokeWidth ?? 1) / 2;
    this.inset = this.tooltip === "x" ? { x: half, y: 0 } : { x: 0, y: half };
    requireField(table, this.#field, NUMERIC, `rug ${this.tooltip}`);
    if (spec.series !== undefined) requireField(table, spec.series, CATEGORY, "rug series");
    this.#split = new SeriesSplitter(
      () => this.rows(),
      this.#field,
      [this.#field],
      spec.series,
      spec.label,
    );
    this.identity = { field: spec.series, values: [this.#field] };
  }

  #rows: MarkRows | undefined;

  /** What the mark reads of its table now (see marks/rows.ts). */
  rows(): MarkRows {
    this.#rows = rowsOf(this.view ?? this.table, this.#rows);
    return this.#rows;
  }

  channelKind(axis: "x" | "y") {
    return axis === this.tooltip ? this.table.kind(this.#field) : undefined;
  }

  series(
    key: MarkKey,
    palette: Palette,
    _hidden?: ReadonlySet<string>,
    _bands?: Bands,
    context?: BandContext,
  ): Series[] {
    const { table, spec } = this;
    const values = table.numbers(this.#field as never);
    const split = this.#split.sources(context);
    if (this.#ordered?.split !== split)
      this.#ordered = {
        split,
        sources: split.map((source) => {
          // Sort row positions, never the source column. Ties keep separate rows.
          const length = source.rows?.length ?? values.length;
          let count = 0;
          for (let k = 0; k < length; k++)
            if (Number.isFinite(values[source.rows?.[k] ?? k]!)) count++;
          if (count === length && source.sorted) return source;
          const rows = new Uint32Array(count);
          let at = 0;
          for (let k = 0; k < length; k++) {
            const row = source.rows?.[k] ?? k;
            if (Number.isFinite(values[row]!)) rows[at++] = row;
          }
          rows.sort((a, b) => values[a]! - values[b]!);
          return { ...source, rows, sorted: true, stream: undefined };
        }),
      };
    const { sources } = this.#ordered;
    // Both columns alias the observations for the existing series machinery;
    // only `tooltip` is a data coordinate. `place` supplies the pixel anchor.
    // Sorted, they are sorted along y too (inspections read rugs along y so).
    return buildSeries(table, sources, values, key, palette, spec.stroke).map((s) => ({
      ...s,
      ySorted: s.sorted,
    }));
  }

  xExtent(series: readonly Series[], log: boolean, _breaks?: Breaks) {
    return this.tooltip === "x" ? unionExtent(series.map((s) => xExtent(s, log))) : undefined;
  }

  yExtent(series: readonly Series[], _x0: number, _x1: number, log: boolean) {
    return this.tooltip === "y" ? unionExtent(series.map((s) => xExtent(s, log))) : undefined;
  }

  /** A tick's midpoint, with no requirement on the unused data axis. */
  place(s: Series, row: number, frame: Frame): readonly [number, number] | undefined {
    const value = s.values[row]!;
    const scale = frame[this.tooltip];
    if (!Number.isFinite(value) || (scale.type === "log" && value <= 0)) return undefined;
    if (scale.breaks?.hides(value)) return undefined;
    const at = scale.map(value);
    if (!Number.isFinite(at)) return undefined;
    const [edge, end] = this.edge(frame);
    return this.tooltip === "x" ? [at, (edge + end) / 2] : [(edge + end) / 2, at];
  }

  edge({ plot }: Frame): readonly [number, number] {
    const length = Math.min(this.spec.length ?? 8, this.tooltip === "x" ? plot.height : plot.width);
    if (this.tooltip === "x") {
      const top = this.spec.side === "top";
      const edge = top ? plot.y : plot.y + plot.height;
      return [edge, edge + (top ? length : -length)];
    }
    const right = this.spec.side === "right";
    const edge = right ? plot.x + plot.width : plot.x;
    return [edge, edge + (right ? -length : length)];
  }

  geometry(series: readonly Series[], frame: Frame): SegmentGeometry[] {
    refuseValues(frame.keyed, this.spec.type);
    const out: SegmentGeometry[] = [];
    const horizontal = this.tooltip === "y";
    const scale = frame[this.tooltip];
    const [edge, end] = this.edge(frame);
    const start = horizontal ? frame.plot.y : frame.plot.x;
    const stop = start + (horizontal ? frame.plot.height : frame.plot.width);
    for (const s of series) {
      // Some of a series' rows (a selection's) count toward the series as drawn.
      const whole = s.whole ?? s;
      this.#positive.set(whole, (this.#positive.get(whole) ?? true) && scale.type === "log");
      if (frame.hidden.has(s.key)) continue;
      const coords = frame.floats(s.key, "rug", s.length * 4);
      // The row each tick draws.
      const rows = rowBuffer(frame, s.key, "rug-rows", s.length);
      let count = 0;
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        const value = s.values[row]!;
        if (scale.breaks?.hides(value)) continue;
        const at = scale.map(value);
        if (!Number.isFinite(at) || at < start || at > stop) continue;
        rows[count] = row;
        const offset = count++ * 4;
        coords[offset] = horizontal ? edge : at;
        coords[offset + 1] = horizontal ? at : edge;
        coords[offset + 2] = horizontal ? end : at;
        coords[offset + 3] = horizontal ? at : end;
      }
      out.push(
        drawingRows<SegmentGeometry>(
          {
            kind: "segments",
            key: s.key,
            draw: segmentDrawing,
            coords,
            count,
            stroke: s.color,
            strokeWidth: this.spec.strokeWidth ?? 1,
          },
          rows,
        ),
      );
    }
    return out;
  }

  /**
   * Its ticks are found as `pick` finds them, measured to their painted
   * strokes (marks/lookups.ts).
   */
  pickItem(drawn: DrawnMark, query: PickQuery): PickResult | undefined {
    return query.lookups.rug(this, drawn, query);
  }

  /** Binary search in value order; distance is to the actual clipped tick. */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    return this.find(series, px, py, frame, 0, false);
  }

  /**
   * `pick`'s lookup: measured to ticks as rectangles `stroke` pixels wide
   * (their butt ends square); with `top`, of ticks as near, the one painted
   * last (a highlight's selected rows over the others, as tooltips rank
   * them).
   */
  find(
    series: readonly Series[],
    px: number,
    py: number,
    frame: Frame,
    stroke: number,
    top: boolean,
  ): Hit | undefined {
    const scale = frame[this.tooltip];
    const pointer = this.tooltip === "x" ? px : py;
    const lo = Math.min(...scale.domain);
    const hi = Math.max(...scale.domain);
    const [edge, end] = this.edge(frame);
    const across = this.tooltip === "x" ? py : px;
    const distanceAcross = Math.max(Math.min(edge, end) - across, across - Math.max(edge, end), 0);
    const width = stroke / 2;
    const lit = top ? frame.highlighted?.(this.table) : undefined;
    // Picking measures what the mark's clip keeps of each tick.
    const box = top ? clipBox(this.spec.clip, frame) : undefined;
    let best: Hit | undefined;
    // Its paint order: selected, series index, position.
    let bestAt = [-1, -1, -1];
    series.forEach((s, i) => {
      if (frame.hidden.has(s.key)) return;
      const first = lowerPosition(s, lo);
      let low = first;
      let last = s.length;
      while (low < last) {
        const mid = (low + last) >>> 1;
        if (s.values[rowOf(s, mid)]! <= hi) low = mid + 1;
        else last = mid;
      }
      const after = Math.min(last, Math.max(first, lowerPosition(s, scale.invert(pointer))));
      const consider = (k: number): boolean => {
        const row = rowOf(s, k);
        const placed = this.place(s, row, frame);
        if (!placed) return true;
        const at = scale.map(s.values[row]!);
        // Ticks farther along are farther still, however much of them is kept.
        const whole = Math.hypot(Math.max(0, Math.abs(at - pointer) - width), distanceAcross);
        const nearest = best?.distance ?? Infinity;
        if (whole > nearest || (whole === nearest && !top)) return false;
        const distance = box
          ? distanceToCut(
              this.tooltip === "x"
                ? boxOf(at - width, edge, at + width, end)
                : boxOf(edge, at - width, end, at + width),
              box,
              px,
              py,
            )
          : whole;
        if (!(distance <= nearest) || distance === Number.POSITIVE_INFINITY) return true;
        const { plot } = frame;
        const lo = this.tooltip === "x" ? plot.x : plot.y;
        const hi = lo + (this.tooltip === "x" ? plot.width : plot.height);
        const order = [lit?.[row] ?? 0, i, k];
        if (at >= lo && at <= hi && (distance < nearest || paintedLater(order, bestAt))) {
          best = { series: s, position: k, distance };
          bestAt = order;
        }
        return true;
      };
      const breaks = scale.breaks;
      const back = (k: number) => (breaks ? breaks.shownBefore(s.x, k, s.rows) : k);
      const ahead = (k: number) => (breaks ? breaks.shownFrom(s.x, k, last, s.rows) : k);
      for (let k = back(after - 1); k >= first && consider(k); k = back(k - 1));
      for (let k = ahead(after); k < last && consider(k); k = ahead(k + 1));
    });
    return best;
  }

  readSeries(series: readonly Series[], frame: Frame): Series[] {
    const scale = frame[this.tooltip];
    return series.map((s) => {
      if (frame.hidden.has(s.key)) return s;
      const first = scale.type === "log" ? lowerPosition(s, Number.MIN_VALUE) : 0;
      if (first === 0 && !scale.breaks) return s;
      // Compact row positions only; columns stay views of the source table.
      const buffer = frame.bytes(s.key, "rug-reading", (s.length - first) * 4);
      const rows = new Uint32Array(buffer.buffer, buffer.byteOffset, s.length - first);
      let count = 0;
      for (let k = first; k < s.length; ) {
        k = scale.breaks?.shownFrom(s.x, k, s.length, s.rows) ?? k;
        if (k >= s.length) break;
        const row = rowOf(s, k++);
        if (Number.isFinite(scale.map(s.values[row]!))) rows[count++] = row;
      }
      return { ...s, rows: rows.subarray(0, count), length: count, stream: undefined };
    });
  }

  pointText(s: Series, row: number, format: AxisFormat): string {
    const axis = format[this.tooltip];
    return (s.write?.(axis) ?? axis)(s.values[row]!);
  }

  /**
   * What the rug leaves out (model/omissions.ts), as `summarize` reads it:
   * rows without a value, on a log axis at or below zero, and times in
   * the axis' breaks.
   */
  omissions(parts: readonly Series[], frame: Frame, tally: Tally): void {
    const { type, breaks } = frame[this.tooltip];
    const log = type === "log";
    for (const s of parts) {
      let [missing, nonPositive, broken] = [0, 0, 0];
      for (let k = 0; k < s.length; k++) {
        const value = s.values[rowOf(s, k)]!;
        if (!Number.isFinite(value)) missing++;
        else if (log && value <= 0) nonPositive++;
        else if (breaks?.hides(value)) broken++;
      }
      tally.add("missing-value", "row", missing, this.#field);
      tally.add("non-positive-log", "row", nonPositive, this.#field);
      tally.add("time-break", "row", broken);
    }
  }

  summarize(parts: readonly Series[], name: string, context: SummaryContext): string {
    const scale = context[this.tooltip];
    const breaks = scale?.breaks;
    let count = 0;
    let low = Infinity;
    let high = -Infinity;
    // Split parts have disjoint rows; repeated parts are the same series.
    for (const s of new Set(parts)) {
      const log = this.#positive.get(s) ?? scale?.type === "log";
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        const value = s.values[row]!;
        if (!Number.isFinite(value) || (log && value <= 0) || breaks?.hides(value)) continue;
        count++;
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    if (count === 0) return `${name}: no data`;
    const axis = context.format[this.tooltip];
    const format = parts[0]?.write?.(axis) ?? axis;
    return `${name}: ${count} ${count === 1 ? "value" : "values"}, from ${format(low)} to ${format(high)}`;
  }
}

/** Short ticks for each observation of one number or time field. */
export function rug<S extends Schema>(
  data: Table<S> | RowView<S>,
  options: RugOptions<S>,
): TableMark<Frozen<RugSpec>, S> {
  refuseUnknown("rug", options, RUG_NAMES);
  const view = isRowView(data) ? data : undefined;
  const table = view ? view.source : (data as Table<S>);
  const spec = {
    type: "rug",
    ...definedFields(options as Partial<Record<keyof RugSpec, unknown>>, [
      "tooltip",
      "x",
      "y",
      "series",
      "color",
      "length",
      "side",
      "stroke",
      "strokeWidth",
      "label",
      "legend",
      "axis",
      "facet",
      "panel",
      "clip",
      "zIndex",
      "pick",
      "inspect",
      "id",
      "selected",
      "unselected",
      "partial",
      "itemKey",
    ]),
  } as RugSpec;
  if (table.name !== undefined) spec.data = table.name;
  return made(
    new RugMark(
      spec,
      table as unknown as Table,
      view as RowView | undefined,
    ) as unknown as TableMark<Frozen<RugSpec>, S>,
    "rug",
    options,
  );
}
