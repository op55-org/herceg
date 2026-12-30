// Annotations (rules, regions, and text) draw one item from constant
// places, or one item per row of a table when a place or the label is a
// field; facets split those rows into panels, which draw and summarize their
// own. A place along an axis is a value (a constant or a field), or any
// coordinate (spec/place.ts): a category, a value on a scale of the chart's
// own, a fraction of the plot or pixels (constants or a field's), each
// moved by an offset. Rules and regions at a field's thresholds draw an
// item per step, of no rows. This module resolves them for the three marks.

import type { FieldKind, NumericArray } from "../data/column.ts";
import { isoTime } from "../data/iso-time.ts";
import type { RowView } from "../data/row-view.ts";
import type { Schema, Table } from "../data/table.ts";
import { leaderDrawingOf } from "../draw/leaders.ts";
import { markupOf, n } from "../draw/markup.ts";
import type { Steps } from "../fields/display.ts";
import { type Formatter, formatNumber } from "../format/format.ts";
import { lazyFormat, plainFormatter } from "../format/plain.ts";
import { coordinateAt } from "../layout/position.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { Drawing, Rect, SegmentGeometry } from "../scene/scene.ts";
import type { Overlap, RuleLabelSpec } from "../spec/encoding.ts";
import { ChartError } from "../spec/errors.ts";
import type { Coordinate, ItemCoordinate, ItemRef } from "../spec/place.ts";
import type { AnnotationPosition, AnnotationValue, Frozen, ThresholdPlace } from "../spec/spec.ts";
import type { StrokeStyle } from "../spec/style.ts";
import { dashPattern } from "../style/dash.ts";
import type { ContentWriter } from "./features/content.ts";
import { markKey, rowKey, shownItems } from "./hidden.ts";
import {
  ANY_KIND,
  type AxisFormat,
  type Frame,
  type Mark,
  type MarkKey,
  type RowParts,
  requireField,
} from "./mark.ts";

/** Fields whose values can be drawn as text: categories and numbers. */
export type TextField<S extends Schema> = string extends keyof S
  ? string
  : { [K in keyof S & string]: S[K] extends "category" | "number" ? K : never }[keyof S & string];

/**
 * A place as annotations' TypeScript options take it: a value, a Date, a
 * field, a coordinate, or an edge of a layout item's box, its names
 * constants or category fields `C` of the annotation's table.
 */
export type PlaceOption<F extends string, C extends string = never> =
  | number
  | Date
  | F
  | Coordinate
  | { data: number | string | Date; scale?: string; offset?: number }
  | ItemPlace<C>;

/** An item of a layout mark, its names constants or category fields `C` of the annotation's table. */
export interface ItemRefOf<C extends string> {
  /** The `id` of the layout mark. */
  mark: string;
  /** The item's names from the top: a tree node's path (`[]` for its "All"), a slice's or a stage's category. */
  item: readonly (string | { field: C })[];
}

/** An edge of a layout item's box along an axis (see `ItemCoordinate`), its names typed by the table. */
export interface ItemPlace<C extends string> extends Omit<ItemCoordinate, "item"> {
  item: ItemRefOf<C>;
}

/**
 * A place at each step of a field's thresholds (`ThresholdPlace`), as the
 * TypeScript options take it: the table whose field it is by its name, or
 * itself (or a row view of it).
 */
export interface AtThresholds {
  /** The field whose display's thresholds give the places. */
  thresholds: string;
  /** Whose field: where the tables the chart's marks read give it different thresholds. */
  // biome-ignore lint/suspicious/noExplicitAny: tables of any schema, compared by identity.
  table?: string | Table<any> | RowView<any>;
}

/** Whether `position` is a place at a field's thresholds. */
export function atThresholds(position: unknown): position is AtThresholds {
  return typeof position === "object" && position !== null && "thresholds" in position;
}

/**
 * The place at a field's thresholds `spec` gives at x or y, copied (its
 * table kept by identity), and `spec` with it as specs hold it: a table
 * given itself by its name, or left out where it has none. `role` names
 * the mark in messages.
 */
export function thresholdPlace<T extends { x?: unknown; y?: unknown }>(
  spec: T,
  role: string,
): [T, AtThresholds | undefined] {
  const axis = atThresholds(spec.x) ? "x" : atThresholds(spec.y) ? "y" : undefined;
  if (!axis) return [spec, undefined];
  const at = spec[axis] as AtThresholds;
  if (typeof at.thresholds !== "string" || at.thresholds === "")
    throw new Error(
      `${role} ${axis}.thresholds: expected a field's name; received ${JSON.stringify(at.thresholds)}`,
    );
  const { thresholds, table } = at;
  const kept: AtThresholds = Object.freeze(
    table === undefined ? { thresholds } : { thresholds, table },
  );
  if (table === undefined || typeof table === "string") return [spec, kept];
  const name = ("source" in table ? table.source : table).name;
  const held: ThresholdPlace = name === undefined ? { thresholds } : { thresholds, table: name };
  return [{ ...spec, [axis]: held }, kept];
}

/**
 * A field's steps as an annotation's items, each keyed by its step (its
 * value as written, a percent step by its percent): rules at the steps'
 * values (column `at`), or `bands` from each step to the next (`from` and
 * `to`), the last open above, and one below the first, keyed "base", where
 * the steps give a base color.
 */
export function stepItems(
  steps: Steps,
  bands: boolean,
): { keys: readonly string[]; colors: readonly string[]; columns: Record<string, Float64Array> } {
  const { base, keys, values, colors } = steps;
  if (!bands) return { keys, colors, columns: { at: Float64Array.from(values) } };
  const from = base === undefined ? values : [-Infinity, ...values];
  return {
    keys: base === undefined ? keys : ["base", ...keys],
    colors: base === undefined ? colors : [base, ...colors],
    columns: {
      from: Float64Array.from(from),
      to: Float64Array.from(from, (_, k) => (from[k + 1] ?? Infinity) as number),
    },
  };
}

/** An annotation's items: its places' data, and at thresholds each item's step key and color. */
export interface Items {
  readonly data: AnnotationData;
  readonly keys?: readonly string[] | undefined;
  readonly colors?: readonly string[] | undefined;
}

/**
 * The items of mark `mark` in a chart of compiled `features`: at a
 * field's thresholds (`at`), of the steps the features give it, made by
 * `make` from their columns once per steps (rules, or `bands`); else, and
 * until then (none), `base`'s.
 */
export function itemsIn(
  mark: Mark,
  base: AnnotationData,
  at: boolean,
  bands: boolean,
  make: (columns: Record<string, Float64Array>) => AnnotationData,
): (features: CompiledFeatures | undefined) => Items {
  const made = new WeakMap<Steps, Items>();
  const own: Items = { data: base };
  return (features) => {
    const steps = at ? features?.of(mark)?.steps : undefined;
    if (!steps) return own;
    let items = made.get(steps);
    if (!items) {
      const { keys, colors, columns } = stepItems(steps, bands);
      items = { data: make(columns), keys, colors };
      made.set(steps, items);
    }
    return items;
  };
}

/** Epoch milliseconds for dates, in values and coordinates; numbers, fields, and other coordinates pass through. */
export function position<P>(value: P): Exclude<P, Date> {
  if (value instanceof Date) return value.getTime() as Exclude<P, Date>;
  const data = (value as { data?: unknown } | undefined)?.data;
  if (data instanceof Date) return { ...value, data: data.getTime() } as Exclude<P, Date>;
  return value as Exclude<P, Date>;
}

const SUMMARY_ITEMS = 10;

/**
 * Refuses `legend: true` on an annotation of `type` without a label, or
 * with a label of parts (`content`), which would name no one entry.
 */
export function checkLegend(spec: { legend?: unknown; label?: unknown }, type: string): void {
  if (spec.legend !== true) return;
  const content = (spec.label as { content?: unknown } | undefined)?.content !== undefined;
  if (spec.label === undefined || content)
    throw new ChartError({
      code: "invalid-option",
      path: "legend",
      message: content
        ? `${type} legend: true lists the ${type} by its label's text or field, and a label of parts has neither; give text or a field, or drop legend`
        : `${type} legend: true lists the ${type} by its label; give it a label, or drop legend`,
    });
}

/** A position ready to read: a constant, or a column with a value per row. */
export type Channel = number | NumericArray;

/** `value`, a category placed along `axis`, as its axis writes it (its band's text in `format`). */
export function categoryText(format: AxisFormat, axis: "x" | "y", value: string): string {
  const bands = format.bands?.[axis];
  const k = bands ? bands.keys.indexOf(`c:${value}`) : -1;
  return k < 0 ? value : bands!.texts[k]!;
}

export function valueAt(channel: Channel, item: number): number {
  return typeof channel === "number" ? channel : channel[item]!;
}

/**
 * Whether pixel `at` of `place` along `axis`, before its offset, is in the
 * plot's view, as annotations without a `clip` of their own show places:
 * one in data (a value, field, or category) while the view holds it, and
 * one in pixels or a share of a frame always.
 */
export function inView(place: Place, at: number, axis: "x" | "y", plot: Rect): boolean {
  if (place.kind === "frame" || place.kind === "item") return true;
  const [start, size] = axis === "x" ? [plot.x, plot.width] : [plot.y, plot.height];
  return at >= start - 0.5 && at <= start + size + 0.5;
}

/**
 * A place compiled: a value per item (a constant or a column) on its axis'
 * scale, or on `scale`, one of the chart's own; a category on a band axis;
 * a share or pixels of the plot or chart (each item's from `channel` when
 * a field gives them); or an edge of a layout item's box; with the
 * coordinate it is, which `coordinateAt` resolves.
 */
export type Place = { readonly coordinate: Coordinate | ItemCoordinate } & (
  | { readonly kind: "value"; readonly channel: Channel; readonly scale?: string | undefined }
  | { readonly kind: "category"; readonly value: string | undefined }
  | { readonly kind: "frame"; readonly channel?: Channel | undefined }
  | { readonly kind: "item" }
);

/**
 * A label's settings, its short form (a string) read as its text: a
 * rule's, whose place may hold a `room`, and so every annotation's.
 */
export type Label = Frozen<Exclude<RuleLabelSpec, string>>;

/** The label object of a `label` option. */
export function labelOf(label: string | Frozen<RuleLabelSpec> | undefined): Label | undefined {
  return typeof label === "string" ? { text: label } : (label as Label | undefined);
}

/**
 * How an annotation's labels keep apart, as its label's layout gives it
 * (`LabelLayoutSpec`): its group, policy, and priority, for its requests
 * to the panel's placer, and its leaders' look, if it draws them.
 */
export interface LabelLayout {
  readonly group: string | undefined;
  readonly overlap: Overlap;
  readonly priority: number;
  readonly leader: boolean;
  readonly look: Frozen<StrokeStyle> | undefined;
}

/**
 * The layout of `label`, an annotation of `role`'s ("rule", "region",
 * "text"), checked: "show" by default; leaders only for labels that move.
 */
export function labelLayout(label: Label | undefined, role: string): LabelLayout {
  const { overlap = "show", overlapGroup, leader, priority = 0 } = label ?? {};
  const at = `${role} label`;
  if ((overlap as string) === "stagger" || (overlap as string) === "wrap")
    throw new Error(
      `${at}.overlap: "${overlap}" is for tick labels; use "show", "hide", or "move"`,
    );
  if (overlap !== "show" && overlap !== "hide" && overlap !== "move")
    throw new Error(
      `${at}.overlap: expected "show", "hide", or "move"; received ${JSON.stringify(overlap)}`,
    );
  if (overlapGroup !== undefined && (typeof overlapGroup !== "string" || overlapGroup === ""))
    throw new Error(
      `${at}.overlapGroup: expected a group's name; received ${JSON.stringify(overlapGroup)}`,
    );
  if (!Number.isFinite(priority))
    throw new Error(`${at}.priority: expected a number; received ${JSON.stringify(priority)}`);
  if (leader !== undefined && role === "region")
    throw new Error(
      `${at}.leader: region labels slide along their side and draw none; drop leader`,
    );
  if (leader !== undefined && leader !== false) {
    if (leader !== true && (typeof leader !== "object" || leader === null))
      throw new Error(
        `${at}.leader: expected true, false, or a stroke style such as { stroke: "#999" }`,
      );
    if (overlap !== "move")
      throw new Error(
        `${at}.leader: labels that ${overlap} are drawn at their place and draw none; use overlap "move"`,
      );
  }
  return {
    group: overlapGroup,
    overlap,
    priority,
    leader: !!leader,
    look: typeof leader === "object" ? leader : undefined,
  };
}

/**
 * The leaders of an annotation's labels (x0, y0, x1, y1 each in `coords`),
 * keyed `key`, in their `look` (a pixel wide by default), or without a
 * stroke of its own, each in the color of what its label labels (`colors`,
 * one for all or one each): one geometry per color, the first keyed `key`.
 * `path` names the look in messages.
 */
export function leadersGeometry(
  key: string,
  coords: readonly number[],
  colors: string | readonly string[],
  look: Frozen<StrokeStyle> | undefined,
  frame: Frame,
  path: string,
): SegmentGeometry[] {
  const strokeWidth = look?.strokeWidth ?? 1;
  const dash = dashPattern(look?.dash, strokeWidth);
  const own = look?.stroke && frame.paint(look.stroke, `${path}.stroke`);
  const byColor = new Map<string, number[]>();
  coords.forEach((c, i) => {
    const stroke = own || (typeof colors === "string" ? colors : colors[i >> 2]!);
    const into = byColor.get(stroke) ?? [];
    into.push(c);
    byColor.set(stroke, into);
  });
  leaders ??= leaderDrawingOf(markupOf, n);
  return [...byColor].map(([stroke, at], k) => ({
    kind: "segments",
    draw: leaders!,
    key: k ? `${key}|${k}` : key,
    stroke,
    strokeWidth,
    coords: Float32Array.from(at),
    count: at.length / 4,
    ...(dash && { dash }),
    ...(look?.opacity !== undefined && { opacity: look.opacity }),
  }));
}

/** How leaders draw (made once). */
let leaders: Drawing<SegmentGeometry> | undefined;

/** The field a place reads, if any: its own, or its share's or pixels'; none at thresholds. */
function fieldOf(
  position: Frozen<AnnotationPosition | ThresholdPlace> | undefined,
): string | undefined {
  if (typeof position !== "object") return typeof position === "string" ? position : undefined;
  if ("item" in position) return itemFields(position.item)[0];
  const share =
    "fraction" in position ? position.fraction : "px" in position ? position.px : position;
  return (share as { field?: string }).field;
}

/** The fields an item reference names its items' names by, in order. */
export function itemFields(item: Frozen<ItemRef>): string[] {
  // None of what is no list, which the full check of options refuses.
  return item.item?.flatMap?.((name) => (typeof name === "object" ? [name.field] : [])) ?? [];
}

/**
 * Whether an annotation reads a table: a place, its label, or a part of its
 * label's content is a field, or it paints rows (a region's `encode`).
 */
export function readsTable(
  positions: readonly (Frozen<AnnotationPosition | ThresholdPlace> | undefined)[],
  label: string | Frozen<RuleLabelSpec> | undefined,
  encode?: object,
): boolean {
  const own = typeof label === "object" ? label : undefined;
  return (
    (encode !== undefined && Object.keys(encode).length > 0) ||
    own?.field !== undefined ||
    !!own?.content?.some?.((part) => typeof part === "object" && part.field !== undefined) ||
    positions.some((p) => fieldOf(p) !== undefined)
  );
}

/** Checks an annotation's fields and reads its places and text. */
export class AnnotationData {
  /** The table when the annotation reads one; constants ignore it. */
  readonly table: Table | undefined;
  readonly label: Label | undefined;
  /** How its labels keep apart from others (`labelLayout`). */
  readonly layout: LabelLayout;
  /** Whether a place is on a scale of the chart's own. */
  readonly scaled: boolean;
  /**
   * When every place is a layout item's or a frame's, on no scale: the ids
   * of the layout marks whose items they are on (see `Mark.follows`).
   */
  readonly follows: readonly string[] | undefined;
  readonly #role: string;
  /** Its places on layout items: a row draws only where they name items drawn. */
  readonly #onItems: readonly Frozen<ItemCoordinate>[];
  /** The scales of the axes places are on, unless they name one of the chart's own. */
  readonly #scales: { readonly x: string; readonly y: string };
  /** Values places name in place of a table's fields (`stepItems`), of items of no rows. */
  readonly #columns: Readonly<Record<string, Float64Array>> | undefined;

  /**
   * `positions` are named by their axis (`x`, `y1`, ...); others (a rule's
   * `span`) lie along `across`. `encode` paints rows: a region's, which then
   * reads its table whatever its places. Places naming `columns` read their
   * values, an item each, open ends (infinities) at the view's edges.
   */
  constructor(
    table: Table | undefined,
    positions: Record<string, Frozen<AnnotationPosition> | undefined>,
    label: Label | undefined,
    role: string,
    scales: { x: string; y: string },
    across: "x" | "y" = "x",
    encode?: object,
    columns?: Record<string, Float64Array>,
  ) {
    this.#columns = columns;
    this.label = label;
    this.layout = labelLayout(label, role);
    this.#role = role;
    const text = label?.field;
    if (label && [label.text, text, label.content].filter((v) => v !== undefined).length !== 1)
      throw new Error(`${role} label: needs one of text, field, and content`);
    this.#scales = scales;
    let scaled = false;
    for (const [channel, place] of Object.entries(positions)) {
      const scale = typeof place === "object" && "scale" in place ? place.scale : undefined;
      // Text's `at.x` and `at.y` are named as given.
      const name = channel.replace("at.", "");
      const axis = name[0] === "x" || name[0] === "y" ? name[0] : across;
      const own = scales[axis];
      // Another axis' scale; others are the chart's own (guides/positions.ts).
      if ((scale === "x" || scale === "y" || scale === "yRight") && scale !== own)
        throw new ChartError({
          code: "invalid-option",
          path: `${channel}.scale`,
          message: `${role} ${channel}.scale: "${scale}" is not this ${axis} axis' scale ("${own}"); ${scale === "yRight" ? 'give axis: "right"' : `name "${own}"`}`,
        });
      scaled ||= scale !== undefined && scale !== own;
    }
    this.scaled = scaled;
    const places = Object.values(positions).filter((place) => place !== undefined);
    this.#onItems = places.filter(
      (place): place is Frozen<ItemCoordinate> => typeof place === "object" && "item" in place,
    );
    this.follows = places.every(
      (place) =>
        typeof place === "object" && ("item" in place || "fraction" in place || "px" in place),
    )
      ? [
          ...new Set(
            places.flatMap((place) =>
              "item" in (place as object) ? [(place as Frozen<ItemCoordinate>).item.mark] : [],
            ),
          ),
        ]
      : undefined;
    if (columns || !readsTable(Object.values(positions), label, encode)) {
      this.table = undefined;
      return;
    }
    if (!table) {
      // A constant given as a string, such as a date, reads as a field name.
      const [channel, field] = Object.entries(positions)
        .map(([name, p]) => [name, fieldOf(p)] as const)
        .find(([, f]) => f !== undefined) ?? ["label.field", text];
      const constant =
        channel === "label.field"
          ? "constant text as label"
          : Number.isNaN(isoTime(field!))
            ? "a number or Date"
            : `{ data: "${field}" }`;
      throw new Error(
        `${role} ${channel}: "${field}" names a field, and fields need a table; pass the table first, or give ${constant}`,
      );
    }
    for (const [channel, place] of Object.entries(positions)) {
      // Items are named by categories: a number names none.
      if (typeof place === "object" && "item" in place) {
        place.item.item.forEach((name, k) => {
          if (typeof name === "object")
            requireField(
              table,
              name.field,
              ["category"],
              `${role} ${channel}.item.item[${k}].field`,
            );
        });
        continue;
      }
      const field = fieldOf(place);
      if (field === undefined) continue;
      // Shares and pixels are numbers; places on a scale, numbers, times,
      // or categories, as other marks take them.
      const share = typeof place === "object" && !("field" in place);
      requireField(
        table,
        field,
        share ? ["number"] : ANY_KIND,
        `${role} ${channel}${share ? `.${"fraction" in place ? "fraction" : "px"}.field` : ""}`,
      );
    }
    if (text !== undefined)
      requireField(table, text, ["category", "number"], `${role} label.field`);
    this.table = table;
  }

  /** Items to draw: one per row when reading a table, one per value of its columns, otherwise one. */
  get count(): number {
    const columns = this.#columns;
    return this.table ? this.table.length : columns ? Object.values(columns)[0]!.length : 1;
  }

  /** How many items `rows` holds: every item without them. */
  size(rows: RowParts | undefined): number {
    if (!rows) return this.count;
    let size = 0;
    for (const part of rows) size += part.length;
    return size;
  }

  /** The items of `rows` (every item without them) the legend leaves shown of mark `mark` (see marks/hidden.ts). */
  shown(
    hidden: ReadonlySet<string>,
    mark: MarkKey,
    rows: RowParts | undefined,
  ): RowParts | undefined {
    return shownItems(hidden, mark, this.table, this.count, rows);
  }

  /**
   * Visits the items `rows` holds (every item without them), in order: each
   * item, which is its row of the table, and its place among them.
   */
  each(rows: RowParts | undefined, visit: (item: number, place: number) => void): void {
    if (!rows) {
      for (let i = 0; i < this.count; i++) visit(i, i);
      return;
    }
    let place = 0;
    for (const part of rows) for (let k = 0; k < part.length; k++) visit(part[k]!, place++);
  }

  /** A place compiled. */
  place(position: Frozen<AnnotationPosition>): Place {
    if (typeof position === "number")
      return { kind: "value", channel: position, coordinate: { data: position } };
    if (typeof position === "string") return this.#field(position, { field: position });
    if ("item" in position) return { kind: "item", coordinate: position as ItemCoordinate };
    const coordinate = position as Coordinate;
    // A scale of the chart's own, rather than the axis'.
    const scale =
      "scale" in position && position.scale !== this.#scales.x && position.scale !== this.#scales.y
        ? position.scale
        : undefined;
    if ("field" in position) return this.#field(position.field, coordinate, scale);
    if ("data" in position)
      return typeof position.data === "string"
        ? { kind: "category", value: position.data, coordinate }
        : { kind: "value", channel: position.data, coordinate, scale };
    const field = fieldOf(position);
    return {
      kind: "frame",
      coordinate,
      channel: field === undefined ? undefined : this.#column(field),
    };
  }

  /** A field's place: its values on a scale, or its categories in their bands. */
  #field(field: string, coordinate: Coordinate, scale?: string): Place {
    const column = this.#columns?.[field];
    if (column) return { kind: "value", channel: column, coordinate, scale };
    return this.table!.kind(field as never) === "category"
      ? { kind: "category", value: undefined, coordinate }
      : { kind: "value", channel: this.#column(field), coordinate, scale };
  }

  #column(field: string): NumericArray {
    return this.table!.numbers(field as never);
  }

  /** An item's category at a category place: the constant, or its row's; undefined for others. */
  category(place: Place, item: number): string | undefined {
    if (place.kind !== "category") return undefined;
    if (place.value !== undefined) return place.value;
    const value = this.table!.value((place.coordinate as { field: string }).field as never, item);
    return value === null ? undefined : String(value);
  }

  /** An item's value at a place, NaN for places that are not values. */
  value(place: Place, item: number): number {
    return place.kind === "value" ? valueAt(place.channel, item) : Number.NaN;
  }

  /**
   * The pixel of an item's place along `axis` on `scale`, or undefined when
   * it has none (a missing value, a category the axis lacks, a value a log
   * scale cannot place unless `low` puts it endlessly past the scale's low
   * end, as a region from 0 reaches past the plot).
   */
  pixel(
    place: Place,
    axis: "x" | "y",
    item: number,
    scale: PositionScale,
    frame: Pick<Frame, "plot" | "chart" | "scaleOf" | "items">,
    low = false,
  ): number | undefined {
    // A value is on the axis' scale, `scale`, or on one of the chart's own.
    const own = this.#scales;
    const columns = this.#columns;
    return coordinateAt(place.coordinate, axis, {
      plot: frame.plot,
      chart: frame.chart ?? frame.plot,
      scales: own,
      at(name, value) {
        const on = name === own[axis] ? scale : frame.scaleOf?.(name, axis);
        if (!on) return undefined;
        if (typeof value === "string") {
          const index = on.categories?.indexOf(value) ?? -1;
          return index < 0 ? undefined : on.map(index);
        }
        // Only columns' open ends are endless.
        if (Number.isNaN(value) || (!columns && !Number.isFinite(value))) return undefined;
        if (low && on.type === "log" && value <= 0) {
          const [a, b] = on.domain[0] <= on.domain[1] ? on.domain : [on.domain[1], on.domain[0]];
          return on.map(a) < on.map(b) ? -Infinity : Infinity;
        }
        const at = on.map(value);
        return Number.isNaN(at) ? undefined : at;
      },
      // A category field's row reads as its label, which its band places.
      field: () =>
        place.kind === "category"
          ? this.category(place, item)
          : valueAt((place as { channel: Channel }).channel, item),
      box: (ref) => {
        const drawn = frame.items?.(ref.mark);
        // Item places belong to the panels layout marks draw (model/decorations.ts).
        if (!drawn)
          throw new ChartError({
            code: "invalid-option",
            path: "item.mark",
            message: `${this.#role} ${axis}: places on items of "${ref.mark}" need it drawn in the panel; draw the ${this.#role} in its chart, or in its panel`,
          });
        const names = this.#names(ref, item);
        return names && drawn.named(names)?.box;
      },
    });
  }

  /** The names of the item `ref` names for item `item`; undefined where a field's value is no name. */
  #names(ref: Frozen<ItemRef>, item: number): string[] | undefined {
    const names: string[] = [];
    for (const name of ref.item) {
      const value = typeof name === "string" ? name : this.table!.value(name.field as never, item);
      if (typeof value !== "string") return undefined;
      names.push(value);
    }
    return names;
  }

  /**
   * Kind of a place's field; undefined for constants, which fit any axis
   * (on a category axis a number is a band index, as in Plotly: 0 is the
   * first band's center and -0.5 its edge), and for category fields, which
   * add no bands: their rows go to bands other marks give the axis.
   */
  kind(position: Frozen<AnnotationPosition> | undefined): FieldKind | undefined {
    // Shares, pixels, and values on scales of the chart's own tell the axis nothing.
    if (position === undefined) return undefined;
    const place = this.place(position);
    const field = place.kind === "value" && !place.scale ? fieldOf(position) : undefined;
    return field === undefined || !this.table ? undefined : this.table.kind(field as never);
  }

  /** Whether items have text to draw. */
  get labeled(): boolean {
    return this.label !== undefined;
  }

  /**
   * The legend entries of the annotation, as mark `mark`, by its label: one
   * for constant text, or one per value of its label's field among `rows`,
   * in the order rows first hold them, numbers written with `write` (see
   * `Mark.labelEntries`).
   */
  entries(
    mark: MarkKey,
    locale: string | undefined,
    rows?: RowParts,
    write?: Formatter,
  ): { key: string; label: string }[] {
    const label = this.label;
    const field = label?.field;
    if (field === undefined)
      return label?.text === undefined ? [] : [{ key: markKey(mark), label: label.text }];
    const seen = new Set<string>();
    const entries: { key: string; label: string }[] = [];
    this.each(rows, (item) => {
      const value = this.table!.value(field as never, item);
      if (value === null || seen.has(String(value))) return;
      seen.add(String(value));
      entries.push({
        key: rowKey(mark, field, String(value)),
        label: this.text(item, locale, write),
      });
    });
    return entries;
  }

  /**
   * Text of an item: the constant label, or the label field's value at its
   * row, numbers written with `write` (the chart's locale's by default); or
   * a label of parts written by `content`, the value at its place `at` (a rule's).
   */
  text(
    item: number,
    locale: string | undefined,
    write?: Formatter,
    content?: ContentWriter,
    at = Number.NaN,
  ): string {
    const label = this.label;
    if (content) return content(item, "", at);
    if (label?.field === undefined) return label?.text ?? "";
    const value = this.table!.value(label.field as never, item);
    if (value === null) return "";
    return typeof value === "number" ? (write ?? ((v) => formatNumber(v, locale)))(value) : value;
  }

  /**
   * How numbers in labels are written: the label's Intl options, a
   * pattern by `pattern` (the feature compiler's), or the locale's default.
   */
  writer(
    locale: string | undefined,
    pattern?: (format: object, locale: string | undefined, path: string) => Formatter,
  ): Formatter | undefined {
    const format = this.label?.format;
    if (!format) return undefined;
    if (lazyFormat(format)) return pattern?.(format, locale, `${this.#role} label.format`);
    return plainFormatter(format, false, "UTC", locale);
  }

  /**
   * A sentence for the chart's text alternative listing the items of
   * `rows` (every item without them): their text and where they are, as
   * `where` describes it (undefined for items that are not drawn), such as
   * "Rules: deploy v41 (x 03:00), deploy v42 (x 08:30)." Items placed on
   * layout items are listed only where those all drew in one of `frames`. At most ten items are listed; labels of
   * parts are written by `content`, at the value `valued` gives an item.
   */
  summary(
    [one, many]: [string, string],
    locale: string | undefined,
    where: (item: number) => string | undefined,
    rows?: RowParts,
    frames?: readonly Frame[],
    content?: ContentWriter,
    valued?: (item: number) => number,
  ): string | undefined {
    const items: string[] = [];
    let total = 0;
    this.each(rows, (i) => {
      // Placed on layout items, it draws only in a frame where they all drew.
      const drew = (frame: Frame) =>
        this.#onItems.every(({ item: ref }) => {
          const names = this.#names(ref, i);
          return !!names && !!frame.items?.(ref.mark)?.named(names);
        });
      if (frames && !frames.some(drew)) return;
      const at = where(i);
      if (at === undefined) return;
      total++;
      if (items.length >= SUMMARY_ITEMS) return;
      const text = this.labeled ? this.text(i, locale, undefined, content, valued?.(i)) : "";
      // Places on items say nothing of where they are beside the text.
      items.push(text && at ? `${text} (${at})` : text || at);
    });
    if (total === 0) return undefined;
    const more = total > items.length ? `, and ${total - items.length} more` : "";
    return `${total === 1 ? one : many}: ${items.join(", ")}${more}.`;
  }

  /**
   * [min, max] of usable values of the places over the items of `rows`
   * (every item without them) that `keep` accepts; with `log`, positive
   * values only: of those on the axis' scale, or on `scale` of the chart's
   * own. Fractions, pixels, and categories never count. Marks that do not
   * count toward domains (`contributeDomain`) stand in only where no other
   * mark has values (see `Mark.domainFallback`).
   */
  extent(
    positions: readonly (Frozen<AnnotationPosition> | undefined)[],
    log: boolean,
    keep?: (item: number) => boolean,
    rows?: RowParts,
    scale?: string,
  ): [number, number] | undefined {
    let min = Infinity;
    let max = -Infinity;
    for (const position of positions) {
      if (position === undefined) continue;
      const place = this.place(position);
      if (place.kind !== "value" || place.scale !== scale) continue;
      this.each(rows, (i) => {
        const value = valueAt(place.channel, i);
        if (!Number.isFinite(value) || (log && value <= 0) || (keep && !keep(i))) return;
        if (value < min) min = value;
        if (value > max) max = value;
      });
    }
    return min <= max ? [min, max] : undefined;
  }
}

export type { AnnotationValue };
