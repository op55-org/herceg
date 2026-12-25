// Funnels: the stages of a process, top to bottom, each a centered bar as
// wide as its value is relative to the largest stage's. Widths carry the
// values; the faint connectors between bars only lead the eye from one stage
// to the next, so their areas mean nothing.

import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { textDrawing } from "../draw/labels.ts";
import { n } from "../draw/markup.ts";
import { rectDrawing } from "../draw/rect.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import type { ItemText } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { shareFormatter } from "../format/share.ts";
import { fitText, isEllipsis, oneLineText } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import { ItemViews } from "../model/item-views.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { RowsCoverage } from "../model/lineage-kit.ts";
import type { Membership } from "../model/memberships.ts";
import { FUNNEL_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import { contrastingText } from "../scale/color.ts";
import type { Geometry, RectGeometry, ShapesGeometry, TextGeometry } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { Frozen, FunnelSpec, MarkTooltipSpec } from "../spec/spec.ts";
import type { Halo } from "../spec/style.ts";
import type { PaintReader, Theme } from "../theme.ts";
import {
  type HeldItems,
  heldCoverage,
  heldItems,
  heldText,
  hiddenBy,
  holdRow,
  type ItemInfo,
  type ItemSources,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  RowsCache,
  SelectionCache,
  SoleRows,
  secondOf,
  sizedOmissions,
} from "./layout-mark.ts";
import {
  CATEGORY,
  DIM,
  frozen,
  keepsMissing,
  type MARK,
  type MarkKey,
  requireField,
  type TableMark,
} from "./mark.ts";
import type { CountedRows } from "./selected-counts.ts";
import { refuseValues } from "./still.ts";
import { countedBytes, SUMMARY_BUDGET } from "./summary-budget.ts";
import { type Followers, Following } from "./summary-following.ts";
import { checkTooltip, type MarkTooltip } from "./tooltip-fields.ts";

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

interface Stage {
  key: string;
  /** Its category, as the data holds it (null: the missing category's stage). */
  name: string | null;
  /** Its category as written. */
  label: string;
  value: number;
  code: number;
}

export class FunnelMark implements LayoutMark {
  declare readonly [MARK]: true;
  readonly layout = true;
  readonly views = ItemViews;
  readonly publishes = true;
  readonly spec: Frozen<FunnelSpec>;
  readonly table: Table;
  readonly measure: string;
  readonly measureField: string | undefined;
  /** Clicks select a stage's rows, and a selection of them is drawn as a share of each bar. */
  readonly selects = true;
  /** With `color`, stages stand for their categories, for their colors, legend entries, and visibility. */
  readonly identity: ItemSources | undefined;
  /** Totals and row counts per category code, of all rows and of each facet panel's. */
  readonly #totals = new RowsCache<{ sums: Float64Array; rows: Uint32Array }>();
  /** What highlighted selections hold of each stage. */
  readonly #held = new SelectionCache<HeldItems>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();

  readonly summaryBudget = SUMMARY_BUDGET;
  /** Each row's item and each item's counts, kept once a store selection changes (see `countedBytes`). */
  selectionIndexes(): number {
    const items = this.table.categories(this.spec.category).dictionary.length + 1;
    return countedBytes(this.table.length, items);
  }
  /** The one row each stage stands for, of all rows and of each facet panel's. */
  readonly #soles = new RowsCache<SoleRows>();

  /** What the stage keyed `key` groups by: its category (null: the missing category's). */
  groupsOf(key: string): ProvenanceGroup[] {
    return [{ field: this.spec.category, value: (JSON.parse(key) as (string | null)[])[1]! }];
  }

  constructor(input: FunnelSpec, table: Table) {
    this.spec = frozen(input);
    // Read from the copy: the caller may change what it passed.
    const spec = this.spec;
    requireField(table, spec.category, CATEGORY, "funnel category");
    if (spec.color !== undefined && spec.color !== spec.category)
      throw new ChartError({
        code: "invalid-option",
        path: "color",
        message: `funnel color: colors each stage by its category, "${spec.category}"; give color: "${spec.category}", or leave it out for one color`,
      });
    this.identity = spec.color === undefined ? undefined : { field: spec.category, read: secondOf };
    if (spec.value !== undefined) requireField(table, spec.value, ["number"], "funnel value");
    checkTooltip(table, spec.tooltip, "funnel");
    this.table = table;
    this.measure = spec.value ?? "Count";
    this.measureField = spec.value;
  }

  /**
   * The sum of the value (or the row count) per category code over `of`
   * (all rows by default), and its row count; past the codes, of rows
   * missing a category, whose stage the chart draws where it keeps them.
   * Missing, negative, and infinite values count as nothing.
   */
  #sums(of: Uint32Array | undefined): { sums: Float64Array; rows: Uint32Array } {
    const table = this.table;
    return this.#totals.get(table, of, () => {
      const { dictionary } = table.categories(this.spec.category);
      const sums = new Float64Array(dictionary.length + 1);
      const rows = new Uint32Array(dictionary.length + 1);
      this.#eachRow(of, (_row, code, value) => {
        rows[code]!++;
        sums[code]! += value;
      });
      return { sums, rows };
    });
  }

  /**
   * Calls `each` with every row among `of` (all rows by default) of a
   * stage, its code (a row missing a category, the dictionary's length),
   * and what it adds to its sum.
   */
  #eachRow(
    of: Uint32Array | undefined,
    each: (row: number, code: number, value: number) => void,
  ): void {
    const { codes, dictionary } = this.table.categories(this.spec.category);
    const values = this.spec.value === undefined ? undefined : this.table.numbers(this.spec.value);
    const count = of ? of.length : this.table.length;
    for (let k = 0; k < count; k++) {
      const row = of ? of[k]! : k;
      const code = codes[row]!;
      const value = values ? values[row]! : 1;
      each(
        row,
        code < 0 ? dictionary.length : code,
        value > 0 && value < Number.POSITIVE_INFINITY ? value : 0,
      );
    }
  }

  /** The one row each stage stands for among `of` (all rows by default). */
  #solesOf(of: Uint32Array | undefined): SoleRows {
    return this.#soles.get(this.table, of, () => {
      const soles = new SoleRows(this.table.categories(this.spec.category).dictionary.length + 1);
      this.#eachRow(of, (row, code) => soles.add(code, row));
      return soles;
    });
  }

  /**
   * Each stage's rows as counted items, weighed by their usable values.
   * Made apart from what holds a selection: the visitor is kept with the
   * mark, and keeps what its scope holds.
   */
  #counted(followers: Followers): CountedRows {
    const table = this.table;
    const values = this.spec.value === undefined ? undefined : table.numbers(this.spec.value);
    return followers.countedRows(
      this,
      table.version,
      table.categories(this.spec.category).dictionary.length + 1,
      (visit) => this.#eachRow(undefined, (row, code) => visit(code, row)),
      values &&
        ((position) => {
          const value = values[position]!;
          return value > 0 && value < Number.POSITIVE_INFINITY ? value : 0;
        }),
    );
  }

  /** What `selected` holds of each stage's rows among `of` (all rows by default). */
  #heldOf(
    selected: Uint8Array,
    of: Uint32Array | undefined,
    covered: RowsCoverage | undefined,
    membership: Membership | undefined,
    owner: object | undefined,
  ): HeldItems {
    // Of the whole table's stages; facet panels' are counted by a pass (selected-counts.ts).
    const followed = covered || of ? undefined : this.#following.of(owner, selected, membership);
    if (followed) {
      const table = this.table;
      const items = this.#counted(followed.followers);
      const counts = followed.followers.selectedCounts(items, followed.membership, selected);
      return {
        rows: counts.rows,
        sums: counts.weights,
        of: followed.followers.wholeOf(items, table.length).rows,
        measured: true,
        channel: followed.membership.channel,
      };
    }
    return this.#held.get(selected, of, () => {
      const size = this.table.categories(this.spec.category).dictionary.length + 1;
      const held = heldItems(size, covered, this.spec.value, membership?.channel);
      this.#eachRow(of, (row, code, value) =>
        holdRow(held, code, row, value, selected, covered, this.spec.value),
      );
      return held;
    });
  }

  /**
   * Every category with rows among `of` (all rows by default), in stage
   * order, keyed by the category and labeled as `name` writes it (its
   * display, where the chart has field displays); with `keep`, the missing
   * category's too, keyed by null, after the others unless sorted by value.
   */
  #stages(
    id: string | number,
    keep: boolean,
    of: Uint32Array | undefined,
    name?: (value: string | null) => string,
  ): Stage[] {
    const { sums, rows } = this.#sums(of);
    const { dictionary } = this.table.categories(this.spec.category);
    const stages: Stage[] = [];
    for (let code = 0; code < dictionary.length + +keep; code++) {
      // A category whose sum overflows a double has no width to draw.
      if (rows[code] === 0 || !(sums[code]! < Number.POSITIVE_INFINITY)) continue;
      const category = dictionary[code] ?? null;
      stages.push({
        key: JSON.stringify([id, category]),
        name: category,
        label: name?.(category) ?? category ?? "–",
        value: sums[code]!,
        code,
      });
    }
    if (this.spec.sort === "value") stages.sort((a, b) => b.value - a.value);
    return stages;
  }

  /** With `color`, an entry per stage, as pies list their slices. */
  legend(
    id: string | number,
    color: (key: string) => string,
    _theme?: Theme,
    _paint?: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    if (!this.identity) return [];
    return this.#stages(id, this.#keeps(features), undefined).map(({ key, label }) => ({
      key,
      label,
      color: color(key),
    }));
  }

  /** Rows of a category the legend hides with its item. */
  hides(
    hidden: ReadonlySet<string>,
    id: MarkKey,
    features?: Pick<CompiledFeatures, "fields">,
  ): ((row: number) => boolean) | undefined {
    return hiddenBy(this.table, this.spec.category, hidden, id, this.#keeps(features));
  }

  /** Whether the chart of `features` keeps the category field's missing category (see `keepsMissing`). */
  #keeps(features: Pick<CompiledFeatures, "fields"> | undefined): boolean {
    return keepsMissing(features, this.table, this.spec.category);
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const { bounds, theme, measure, locale, hidden } = frame;
    // Names and sums as the fields' displays write them, where the chart has any.
    const fieldText = frame.features?.fields?.items(this.table);
    const amount =
      fieldText?.amount(this.spec.value) ?? ((sum: number) => formatNumber(sum, locale));
    const keep = this.#keeps(frame.features);
    const stages = this.#stages(
      frame.id,
      keep,
      frame.rows,
      fieldText?.value(this.spec.category),
    ).filter(({ key }) => !hidden.has(key));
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
    const selected = frame.selected?.(this.table);
    const held =
      selected &&
      this.#heldOf(
        selected,
        frame.rows,
        frame.covered?.(this.table),
        frame.membership?.(this.table),
        frame.owner,
      );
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

    const percent = shareFormatter(locale);
    const first = stages[0]?.value ?? 0;
    if (labeled)
      geometry.push(...this.#labels(stages, box, nameRoom, colors, frame, percent, amount));

    const itemOf = (i: number): LayoutItem => {
      const { key, name, label, value, code } = stages[i]!;
      const [x, y, w, h] = box(i);
      const previous = stages[i - 1]?.value ?? 0;
      let text = amount(value);
      if (i > 0 && first > 0) text += `, ${percent(value / first)} of the first stage`;
      if (i > 1 && previous > 0) text += `, ${percent(value / previous)} of the previous`;
      const field = this.spec.value;
      if (held)
        text += heldText(
          held.rows[code]!,
          held.of[code]!,
          field === undefined || !held.measured
            ? undefined
            : { field: fieldText?.label(field) ?? field, held: held.sums[code]!, of: value },
          (count) => formatNumber(count, locale),
          amount,
        );
      return {
        key,
        label,
        names: [name],
        color: colors[i]!,
        value,
        text,
        px: center,
        py: y! + h! / 2,
        outline: `M${n(x!)} ${n(y!)}h${n(w!)}v${n(h!)}h${n(-w!)}Z`,
        ...(held && {
          coverage: heldCoverage(
            held,
            held.rows[code]!,
            held.of[code]!,
            field === undefined ? undefined : { field, held: held.sums[code]!, of: value },
          ),
        }),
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
      count,
      item: itemOf,
      indexOf: (key) => stages.findIndex((stage) => stage.key === key),
      rowsOf: (key, table, hold) => {
        const stage = table === this.table ? stages.find((s) => s.key === key) : undefined;
        if (!stage) return undefined;
        const rows: number[] = [];
        this.#eachRow(frame.rows, (row, code) => {
          if (code !== stage.code) return;
          hold?.(1);
          rows.push(row);
        });
        return rows;
      },
      holdsRows: (key, table) => table === this.table && stages.some((s) => s.key === key),
      soleRow: (key, table) => {
        const stage = table === this.table ? stages.find((s) => s.key === key) : undefined;
        return stage && this.#solesOf(frame.rows).of(stage.code);
      },
      summary: () => this.#summary(stages, percent, amount, fieldText),
      omissions: () => {
        const { sums } = this.#sums(frame.rows);
        const { dictionary } = this.table.categories(this.spec.category);
        return sizedOmissions(
          this.table,
          this.spec.category,
          this.spec.value,
          frame.rows,
          (code) => hidden.has(JSON.stringify([frame.id, dictionary[code] ?? null])),
          (code) => sums[code] === Number.POSITIVE_INFINITY,
          keep,
        );
      },
    };
  }

  /**
   * Names right-aligned left of the bars, shortened to fit, and each stage's
   * value and share of the first stage on its bar, or beside it when the
   * bar is too narrow; with room for neither, the share alone, or nothing.
   */
  #labels(
    stages: readonly Stage[],
    box: (i: number) => number[],
    nameRoom: number,
    colors: readonly string[],
    frame: LayoutFrame,
    percent: (value: number) => string,
    amount: (value: number) => string,
  ): Geometry[] {
    const { bounds, theme, measure } = frame;
    const font = `${theme.fontSize}px ${theme.font}`;
    const backdrop = theme.background === "transparent" ? "#ffffff" : theme.background;
    const first = stages[0]!.value;
    const group = (anchor: TextGeometry["anchor"], fill: string, halo: boolean) => ({
      anchor,
      fill,
      halo,
      coords: [] as number[],
      labels: [] as string[],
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
        groups.names!.coords.push(bounds.x + nameRoom, middle);
        groups.names!.labels.push(name);
      }
      // The value and the share, or the share alone when that does not fit.
      const share = first > 0 ? percent(value / first) : "";
      const texts = share ? [`${amount(value)} · ${share}`, share] : [amount(value)];
      for (const text of texts) {
        const textWidth = measure(text, font);
        if (textWidth + 2 * PAD <= w!) {
          const on = inside(colors[i]!);
          on.coords.push(x! + w! / 2, middle);
          on.labels.push(text);
          break;
        }
        if (x! + w! + PAD + textWidth <= right) {
          groups.beside!.coords.push(x! + w! + PAD, middle);
          groups.beside!.labels.push(text);
          break;
        }
      }
    });
    // Names, then text on the bars, then text beside them, as they read.
    const order = ["names", ...inks.values(), "beside"];
    return order.flatMap((part) => {
      const { anchor, fill: color, halo, coords, labels } = groups[part]!;
      return labels.length === 0
        ? []
        : [
            {
              kind: "text",
              draw: textDrawing,
              key: `funnel-${part}`,
              fill: color,
              anchor,
              halo: halo ? labelHalo(this.spec.halo, frame) : undefined,
              coords: Float32Array.from(coords),
              labels,
              count: labels.length,
            } as TextGeometry,
          ];
    });
  }

  #summary(
    stages: readonly Stage[],
    percent: (value: number) => string,
    f: (value: number) => string,
    text: ItemText | undefined,
  ): string {
    const label = (field: string) => text?.label(field) ?? field;
    const { category, value } = this.spec;
    const what = value ? `${label(value)} by ${label(category)}` : label(category);
    const first = stages[0];
    const last = stages.at(-1);
    if (!first || !last) return `Funnel of ${what}, with nothing to show.`;
    if (stages.length === 1)
      return `Funnel of ${what}: 1 stage, ${first.label} at ${f(first.value)}.`;
    const share = first.value > 0 ? `, ${percent(last.value / first.value)} of the first` : "";
    return `Funnel of ${what}: ${stages.length} stages from ${f(first.value)} (${first.label}) to ${f(last.value)} (${last.label})${share}.`;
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
export function funnel<S extends Schema>(
  table: Table<S>,
  options: FunnelOptions<S>,
): TableMark<Frozen<FunnelSpec>, S> {
  refuseUnknown("funnel", options, FUNNEL_NAMES);
  const spec: FunnelSpec = { type: "funnel", category: options.category };
  if (options.color !== undefined) spec.color = options.color;
  if (options.value !== undefined) spec.value = options.value;
  if (options.sort !== undefined) spec.sort = options.sort;
  if (options.labels !== undefined) spec.labels = options.labels;
  if (options.halo !== undefined) spec.halo = options.halo;
  if (options.tooltip !== undefined) spec.tooltip = options.tooltip as MarkTooltipSpec;
  if (options.id !== undefined) spec.id = options.id;
  if (options.panel !== undefined) spec.panel = options.panel;
  if (table.name !== undefined) spec.data = table.name;
  // Field names were checked against S above; marks work on the erased schema.
  return made(
    new FunnelMark(spec, table as unknown as Table) as unknown as TableMark<Frozen<FunnelSpec>, S>,
    "funnel",
    options,
  );
}
