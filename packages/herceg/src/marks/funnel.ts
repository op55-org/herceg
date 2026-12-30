// Funnels: the stages of a process, top to bottom, each a centered bar as
// wide as its value is relative to the largest stage's. Widths carry the
// values; the faint connectors between bars only lead the eye from one stage
// to the next, so their areas mean nothing.

import type { SchemaIn, TableData } from "../data/row-view.ts";
import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { type PlainLabel, plainLabels } from "../draw/labels.ts";
import { n } from "../draw/markup.ts";
import { rectDrawing } from "../draw/rect.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import { shareFormatter } from "../format/share.ts";
import { fitText, isEllipsis, oneLineText } from "../layout/text.ts";
import { FUNNEL_NAMES } from "../options/names.ts";
import { contrastingText } from "../scale/color.ts";
import type { Geometry, RectGeometry, ShapesGeometry, TextGeometry } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { Frozen, FunnelSpec } from "../spec/spec.ts";
import type { Halo } from "../spec/style.ts";
import { surface } from "../theme.ts";
import { tableMark } from "./build.ts";
import { type CategoryItem, CategoryMark } from "./category-mark.ts";
import {
  type ItemInfo,
  type ItemSources,
  type LayoutFrame,
  type LayoutItem,
  type LayoutResult,
  secondOf,
} from "./layout-mark.ts";
import { DIM, type TableMark } from "./mark.ts";
import { refuseValues } from "./still.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

export interface FunnelOptions<S extends Schema> {
  /** The outline that keeps text readable: "auto" (the default), false for none, or a color of its own. */
  halo?: Halo;
  /** Category field: a stage per value, in the field's order unless `sort` says otherwise. */
  category: CategoryField<S>;
  /**
   * The category field again, to color each stage through the chart's
   * color scale (`scales.color`), its field displays' colors, or the
   * palette, with a legend entry per stage that hides it; without it,
   * every stage takes the palette's first color.
   */
  color?: CategoryField<S>;
  /** Number field summed per stage; without it, stages count rows. */
  value?: NumberField<S>;
  /** "input" (the default) keeps the categories' order; "value" puts the largest stage first. */
  sort?: "input" | "value";
  /** Stage names beside the bars and values on them; true by default. */
  labels?: boolean;
  /** Fields of the row an item is, which tooltips show besides its value where it is one row. */
  tooltip?: MarkTooltip<S>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
  /** With the chart's `panels`, the id of the panel the funnel has to itself. */
  panel?: string;
}

/** Space between stages, where the connectors go, in bar heights. */
const GAP = 0.3;
/** The widest the names beside the bars may take, as a fraction of the chart's width. */
const NAME_ROOM = 0.35;
/** Space between the names and the bars, in pixels. */
const NAME_GAP = 10;
/** Space around a value inside or beside its bar, in pixels. */
const PAD = 6;
const CONNECTOR_OPACITY = 0.15;

export class FunnelMark extends CategoryMark<FunnelSpec> {
  /** With `color`, stages stand for their categories, for their colors, legend entries, and visibility. */
  readonly identity: ItemSources | undefined;
  protected readonly order = "input";
  protected readonly everyRow = true;

  constructor(input: FunnelSpec, table: Table) {
    super(input, table);
    const { category, color } = this.spec;
    if (color !== undefined && color !== category)
      throw new ChartError({
        code: "invalid-option",
        path: "color",
        message: `funnel color: colors each stage by its category, "${category}"; give color: "${category}", or leave it out for one color`,
      });
    this.identity = color === undefined ? undefined : { field: category, read: secondOf };
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const { bounds, theme, measure } = frame;
    const { items: stages, held, amount, what, selection, result } = this.read(frame);
    const count = stages.length;
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    let largest = 0;
    for (const { value } of stages) largest = Math.max(largest, value);

    // Bars of one height fill the room, with the connectors between them.
    const height = count > 0 ? bounds.height / (count + GAP * (count - 1)) : 0;
    const step = height * (1 + GAP);
    // Labels need a line of text per bar.
    const labeled = (this.spec.labels ?? true) && count > 0 && height >= lineHeight;
    let nameRoom = 0;
    if (labeled) {
      for (const { label } of stages)
        nameRoom = Math.max(nameRoom, measure(oneLineText(label), font));
      nameRoom = Math.min(nameRoom, bounds.width * NAME_ROOM);
    }
    const left = bounds.x + (nameRoom > 0 ? nameRoom + NAME_GAP : 0);
    const width = Math.max(0, bounds.x + bounds.width - left);
    const center = left + width / 2;
    // Each stage's color: with `color`, the chart's for its category; else one.
    const one = theme.palette[0] ?? theme.text;
    const colors = stages.map(({ key }) => (this.identity ? frame.color(key) : one));
    // Stages of one color are drawn together, in order of first appearance.
    const groups = new Map<string, number[]>();
    colors.forEach((color, i) => {
      const group = groups.get(color);
      if (group) group.push(i);
      else groups.set(color, [i]);
    });
    // A funnel without stages keeps its (empty) bars.
    const painted: [string, number[]][] = groups.size > 0 ? [...groups] : [[one, []]];
    const keyOf = (base: string, k: number) => (painted.length > 1 ? `${base}-${k}` : base);
    /** The stages' `per` numbers each of `source`, those of `indexes`. */
    const pick = (source: Float32Array, per: number, indexes: readonly number[]) => {
      const out = new Float32Array(indexes.length * per);
      indexes.forEach((i, k) => {
        out.set(source.subarray(i * per, i * per + per), k * per);
      });
      return out;
    };
    const rects = new Float32Array(count * 4);
    stages.forEach(({ value }, i) => {
      // The share first, so that values near the largest doubles do not overflow.
      const w = largest > 0 ? width * (value / largest) : 0;
      rects.set([center - w / 2, bounds.y + i * step, w, height], i * 4);
    });
    const box = (i: number) => rects.subarray(i * 4, i * 4 + 4) as unknown as number[];

    // Each connector joins a bar's bottom edge to the next one's top edge,
    // in the color of the stage above it.
    const shapes: ShapesGeometry["shapes"] = [];
    for (const [color, indexes] of painted) {
      let d = "";
      for (const i of indexes) {
        if (i + 1 >= count) continue;
        const [x0, y0, w0, h0] = box(i);
        const [x1, y1, w1] = box(i + 1);
        d += `M${n(x0!)} ${n(y0! + h0!)}H${n(x0! + w0!)}L${n(x1! + w1!)} ${n(y1!)}H${n(x1!)}Z`;
      }
      if (d)
        shapes.push({
          d,
          fill: color,
          stroke: undefined,
          strokeWidth: 0,
          opacity: CONNECTOR_OPACITY,
          dash: undefined,
        });
    }
    const geometry: Geometry[] = [];
    if (shapes.length > 0) {
      geometry.push({
        kind: "shapes",
        draw: shapesDrawing,
        key: "funnel-connectors",
        shapes,
        font,
        fontSize: theme.fontSize,
      } as ShapesGeometry);
    }
    // With a selection highlighted, each bar's selected share is a bar of
    // that width in its middle, the rest of it dimmed either side.
    let lit = rects;
    if (held) {
      lit = rects.slice();
      const sides = new Float32Array(count * 8);
      stages.forEach(({ value, code }, i) => {
        const [x, y, w, h] = box(i);
        const part = w! * Math.min(1, value > 0 ? held.sums[code]! / value : 0);
        const side = (w! - part) / 2;
        lit.set([x! + side, y!, part, h!], i * 4);
        sides.set([x!, y!, side, h!, x! + side + part, y!, side, h!], i * 8);
      });
      geometry.push(
        ...painted.map(
          ([color, indexes], k): RectGeometry => ({
            kind: "rect",
            draw: rectDrawing,
            key: keyOf("funnel-bars-dimmed", k),
            fill: color,
            fillOpacity: DIM,
            rects: painted.length > 1 ? pick(sides, 8, indexes) : sides,
            count: indexes.length * 2,
          }),
        ),
      );
    }
    geometry.push(
      ...painted.map(
        ([color, indexes], k): RectGeometry => ({
          kind: "rect",
          draw: rectDrawing,
          key: keyOf("funnel-bars", k),
          fill: color,
          fillOpacity: 1,
          rects: painted.length > 1 ? pick(lit, 4, indexes) : lit,
          count: indexes.length,
        }),
      ),
    );

    const percent = shareFormatter(frame.locale);
    const first = stages[0]?.value ?? 0;
    if (labeled)
      geometry.push(...this.#labels(stages, box, nameRoom, colors, frame, percent, amount));

    const itemOf = (i: number): LayoutItem => {
      const stage = stages[i]!;
      const { key, name, label, value } = stage;
      const [x, y, w, h] = box(i);
      const previous = stages[i - 1]?.value ?? 0;
      let text = amount(value);
      if (i > 0 && first > 0) text += `, ${percent(value / first)} of the first stage`;
      if (i > 1 && previous > 0) text += `, ${percent(value / previous)} of the previous`;
      const { text: selected, coverage } = selection(stage);
      return {
        key,
        label,
        names: [name],
        color: colors[i]!,
        value,
        text: text + selected,
        px: center,
        py: y! + h! / 2,
        outline: `M${n(x!)} ${n(y!)}h${n(w!)}v${n(h!)}h${n(-w!)}Z`,
        ...(coverage && { coverage }),
      };
    };
    let listed: ItemInfo[] | undefined;
    return {
      geometry,
      // The stages drawn: not those of no width, or none in their 32-bit floats.
      items: () => {
        listed ??= stages.flatMap(({ key, name, label, value }, i) => {
          const [x, y, width, height] = box(i) as [number, number, number, number];
          return width > 0 && height > 0
            ? [{ key, names: [name], label, value, box: { x, y, width, height } }]
            : [];
        });
        return listed;
      },
      // A stage's whole row answers, so that narrow bars are easy to point at.
      itemAt(px, py) {
        if (!(px >= bounds.x && px <= bounds.x + bounds.width)) return undefined;
        const i = Math.floor((py - bounds.y) / step);
        if (!(i >= 0 && i < count && py - bounds.y - i * step <= height)) return undefined;
        return itemOf(i);
      },
      item: itemOf,
      ...result,
      summary: () => {
        const last = stages.at(-1);
        if (!last) return `Funnel of ${what}, with nothing to show.`;
        const [{ label, value }] = stages as [CategoryItem];
        if (count === 1) return `Funnel of ${what}: 1 stage, ${label} at ${amount(value)}.`;
        const share = value > 0 ? `, ${percent(last.value / value)} of the first` : "";
        return `Funnel of ${what}: ${count} stages from ${amount(value)} (${label}) to ${amount(last.value)} (${last.label})${share}.`;
      },
    };
  }

  /**
   * Names right-aligned left of the bars, shortened to fit, and each stage's
   * value and share of the first stage on its bar, or beside it when the
   * bar is too narrow; with room for neither, the share alone, or nothing.
   */
  #labels(
    stages: readonly CategoryItem[],
    box: (i: number) => number[],
    nameRoom: number,
    colors: readonly string[],
    frame: LayoutFrame,
    percent: (value: number) => string,
    amount: (value: number) => string,
  ): Geometry[] {
    const { bounds, theme, measure } = frame;
    const font = `${theme.fontSize}px ${theme.font}`;
    const backdrop = surface(theme);
    const first = stages[0]!.value;
    const group = (anchor: TextGeometry["anchor"], fill: string, halo: boolean) => ({
      anchor,
      fill,
      halo,
      labels: [] as PlainLabel[],
    });
    const groups: Record<string, ReturnType<typeof group>> = {
      names: group("end", theme.text, false),
      beside: group("start", theme.text, false),
    };
    // Text on a bar in ink its color is read against, a group per ink; text
    // the bar's color cannot be read against gets the theme's, with a halo.
    const inks = new Map<string, string>();
    const inside = (color: string) => {
      const ink = contrastingText(color, 1, backdrop);
      const fill = ink ?? theme.text;
      const id = `${fill} ${ink === undefined}`;
      let part = inks.get(id);
      if (part === undefined) {
        part = inks.size === 0 ? "inside" : `inside-${inks.size}`;
        inks.set(id, part);
        groups[part] = group("middle", fill, ink === undefined);
      }
      return groups[part]!;
    };
    const right = bounds.x + bounds.width;
    stages.forEach(({ label, value }, i) => {
      const [x, y, w, h] = box(i);
      const middle = y! + h! / 2;
      const given = oneLineText(label);
      const name = nameRoom > 0 ? fitText(given, nameRoom, measure, font) : "";
      if (name && (!isEllipsis(name) || name === given)) {
        groups.names!.labels.push({ text: name, x: bounds.x + nameRoom, y: middle });
      }
      // The value and the share, or the share alone when that does not fit.
      const share = first > 0 ? percent(value / first) : "";
      const texts = share ? [`${amount(value)} · ${share}`, share] : [amount(value)];
      for (const text of texts) {
        const textWidth = measure(text, font);
        if (textWidth + 2 * PAD <= w!) {
          inside(colors[i]!).labels.push({ text, x: x! + w! / 2, y: middle });
          break;
        }
        if (x! + w! + PAD + textWidth <= right) {
          groups.beside!.labels.push({ text, x: x! + w! + PAD, y: middle });
          break;
        }
      }
    });
    // Names, then text on the bars, then text beside them, as they read.
    const order = ["names", ...inks.values(), "beside"];
    return order.flatMap((part) => {
      const { anchor, fill, halo, labels } = groups[part]!;
      if (labels.length === 0) return [];
      const outline = halo ? labelHalo(this.spec.halo, frame) : undefined;
      return [plainLabels(`funnel-${part}`, labels, fill, anchor, outline)];
    });
  }
}

/**
 * A funnel: a centered bar per category of `category`, top to bottom, as
 * wide as the sum of `value` over its rows (or their count) relative to the
 * largest stage.
 *
 * ```ts
 * funnel(signups, { category: "stage", value: "users" })
 * ```
 */
export function funnel<D extends TableData>(
  data: D,
  options: FunnelOptions<SchemaIn<D>>,
): TableMark<Frozen<FunnelSpec>, SchemaIn<D>> {
  return tableMark(FunnelMark, "funnel", FUNNEL_NAMES, data, options);
}
