import type { CategoryField, NumberField, Schema, Table } from "../data/table.ts";
import {
  ArcPath,
  arcDrawing,
  inSector,
  sectorInfo,
  sectorPaints,
  sectorShareRadius,
  traceSector,
} from "../draw/arc.ts";
import { textDrawing } from "../draw/labels.ts";
import { segmentDrawing } from "../draw/segments.ts";
import type { ItemText } from "../fields/chart.ts";
import { formatNumber } from "../format/format.ts";
import { shareFormatter } from "../format/share.ts";
import { ELBOW, placePieLabels, RUN } from "../layout/pie-labels.ts";
import { fitText, oneLineText } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import { ItemViews } from "../model/item-views.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import type { RowsCoverage } from "../model/lineage-kit.ts";
import type { Membership } from "../model/memberships.ts";
import { PIE_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import type {
  ArcGeometry,
  Geometry,
  PieSlice,
  SegmentGeometry,
  TextGeometry,
} from "../scene/scene.ts";
import type { Frozen, MarkTooltipSpec, PieSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { refuseColor } from "./colored.ts";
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
  positive,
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
import { countedBytes, SUMMARY_BUDGET } from "./summary-budget.ts";
import { type Followers, Following } from "./summary-following.ts";
import { checkTooltip, type MarkTooltip } from "./tooltip-fields.ts";

export interface PieOptions<S extends Schema> {
  /** Category field: a slice per value. */
  category: CategoryField<S>;
  /** Number field summed per category; without it, slices count rows. */
  value?: NumberField<S>;
  /** The hole's radius as a fraction of the pie's: 0 (the default) for a pie, about 0.6 for a donut. */
  innerRadius?: number;
  /** "value" (the default) orders slices largest first, clockwise from the top; "input" keeps the categories' order. */
  sort?: "value" | "input";
  /** Labels beside the slices, joined to them by lines; true by default. */
  labels?: boolean;
  /** Fields of the row an item is, which tooltips show besides its value where it is one row. */
  tooltip?: MarkTooltip<S>;
  id?: string;
  /** With the chart's `panels`, the id of the panel the pie has to itself. */
  panel?: string;
}

/** Slices start at the top and go clockwise. */
const START = -Math.PI / 2;
const TAU = 2 * Math.PI;
/** Space between neighboring slices, in pixels. */
const GAP = 2;

/** A slice, and its category's code. */
interface Slice extends PieSlice {
  readonly code: number;
}

export class PieMark implements LayoutMark {
  declare readonly [MARK]: true;
  readonly layout = true;
  readonly views = ItemViews;
  readonly publishes = true;
  readonly spec: Frozen<PieSpec>;
  readonly table: Table;
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources;
  /** Clicks select a slice's rows, and a selection of them is drawn as a share of each slice. */
  readonly selects = true;
  /** Totals per category code, of all rows and of each facet panel's. */
  readonly #totals = new RowsCache<Float64Array>();
  /** What highlighted selections hold of each category. */
  readonly #held = new SelectionCache<HeldItems>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();

  readonly summaryBudget = SUMMARY_BUDGET;
  /** Each row's item and each item's counts, kept once a store selection changes (see `countedBytes`). */
  selectionIndexes(): number {
    const items = this.table.categories(this.spec.category).dictionary.length + 1;
    return countedBytes(this.table.length, items);
  }
  /** The one row each category's slice stands for, of all rows and of each facet panel's. */
  readonly #soles = new RowsCache<SoleRows>();

  /**
   * What the slice keyed `key` groups by: its category (null, the missing
   * category's), and with a value, rows of a positive one.
   */
  groupsOf(key: string): ProvenanceGroup[] {
    const { category, value } = this.spec;
    return [
      { field: category, value: (JSON.parse(key) as (string | null)[])[1]! },
      ...positive(value),
    ];
  }

  constructor(input: PieSpec, table: Table) {
    this.spec = frozen(input);
    // Read from the copy: the caller may change what it passed.
    const spec = this.spec;
    requireField(table, spec.category, CATEGORY, "pie category");
    if (spec.value !== undefined) requireField(table, spec.value, ["number"], "pie value");
    checkTooltip(table, spec.tooltip, "pie");
    const inner = spec.innerRadius ?? 0;
    if (!(inner >= 0 && inner < 1)) {
      throw new RangeError(`pie innerRadius: expected at least 0 and below 1; received ${inner}`);
    }
    this.table = table;
    this.measure = spec.value ?? "Count";
    this.measureField = spec.value;
    // Slices stand for their category field's values, as series of it do.
    this.identity = { field: spec.category, read: secondOf };
  }

  /**
   * The sum of the value (or the row count) per category code over `rows`
   * (all rows by default), and past the codes, of rows missing a category,
   * whose slice the chart draws where it keeps them; negative, missing, and
   * infinite values count as 0.
   */
  #sums(rows: Uint32Array | undefined): Float64Array {
    const table = this.table;
    return this.#totals.get(table, rows, () => {
      const { dictionary } = table.categories(this.spec.category);
      const sums = new Float64Array(dictionary.length + 1);
      this.#eachRow(rows, (_row, code, value) => {
        sums[code]! += value;
      });
      return sums;
    });
  }

  /**
   * Each category's rows as counted items. Made apart from what holds a
   * selection: the visitor is kept with the mark, and keeps what its scope
   * holds.
   */
  #counted(followers: Followers): CountedRows {
    const table = this.table;
    const { codes, dictionary } = table.categories(this.spec.category);
    const values = this.spec.value === undefined ? undefined : table.numbers(this.spec.value);
    return followers.countedRows(
      this,
      table.version,
      dictionary.length + 1,
      (visit) => this.#eachRow(undefined, (row, code) => visit(code, row), codes, values),
      values && ((position) => values[position]!),
    );
  }

  /**
   * What `selected` holds of each category's rows among `rows` (all rows by
   * default): how many of them, their sum, and how many rows the category
   * counts, those its sum counts.
   */
  #heldOf(
    selected: Uint8Array,
    rows: Uint32Array | undefined,
    covered: RowsCoverage | undefined,
    membership: Membership | undefined,
    owner: object | undefined,
  ): HeldItems {
    // Of the whole table's slices; facet panels' are counted by a pass (selected-counts.ts).
    const followed = covered || rows ? undefined : this.#following.of(owner, selected, membership);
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
    return this.#held.get(selected, rows, () => {
      const { codes, dictionary } = this.table.categories(this.spec.category);
      const values =
        this.spec.value === undefined ? undefined : this.table.numbers(this.spec.value);
      const held = heldItems(dictionary.length + 1, covered, this.spec.value, membership?.channel);
      this.#eachRow(
        rows,
        (row, code, value) => holdRow(held, code, row, value, selected, covered, this.spec.value),
        codes,
        values,
      );
      return held;
    });
  }

  /**
   * Calls `each` with every row among `rows` (all rows by default) a slice
   * counts, its code (a row missing a category, the dictionary's length),
   * and its value.
   */
  #eachRow(
    rows: Uint32Array | undefined,
    each: (row: number, code: number, value: number) => void,
    codes = this.table.categories(this.spec.category).codes,
    values = this.spec.value === undefined ? undefined : this.table.numbers(this.spec.value),
  ): void {
    const count = rows ? rows.length : this.table.length;
    const missing = this.table.categories(this.spec.category).dictionary.length;
    for (let k = 0; k < count; k++) {
      const row = rows ? rows[k]! : k;
      const code = codes[row]!;
      const value = values ? values[row]! : 1;
      if (value > 0 && value < Number.POSITIVE_INFINITY)
        each(row, code < 0 ? missing : code, value);
    }
  }

  /** The one row each category's slice stands for among `rows` (all rows by default), of those it sums. */
  #solesOf(rows: Uint32Array | undefined): SoleRows {
    return this.#soles.get(this.table, rows, () => {
      const { codes, dictionary } = this.table.categories(this.spec.category);
      const soles = new SoleRows(dictionary.length + 1);
      this.#eachRow(rows, (row, code) => soles.add(code, row), codes);
      return soles;
    });
  }

  /**
   * Every category with rows among `rows` (all rows by default), in slice
   * order, keyed by the category and labeled as `name` writes it (its
   * display, where the chart has field displays); with `keep`, the missing
   * category's too, keyed by null, after the others unless sorted by value.
   */
  #slices(
    id: string | number,
    keep: boolean,
    rows?: Uint32Array,
    name?: (value: string | null) => string,
  ): Slice[] {
    const sums = this.#sums(rows);
    const { dictionary } = this.table.categories(this.spec.category);
    const slices: Slice[] = [];
    for (let code = 0; code < dictionary.length + +keep; code++) {
      // A category whose sum overflows a double has no slice.
      if (!(sums[code]! > 0 && sums[code]! < Number.POSITIVE_INFINITY)) continue;
      const value = dictionary[code] ?? null;
      slices.push({
        key: JSON.stringify([id, value]),
        label: name?.(value) ?? value ?? "–",
        value: sums[code]!,
        code,
      });
    }
    if ((this.spec.sort ?? "value") === "value") slices.sort((a, b) => b.value - a.value);
    return slices;
  }

  legend(
    id: string | number,
    color: (key: string) => string,
    _theme?: Theme,
    _paint?: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    return this.#slices(id, this.#keeps(features)).map(({ key, label }) => ({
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
    const { bounds, theme, measure, hidden, locale } = frame;
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    // Names and sums as the fields' displays write them, where the chart has any.
    const fieldText = frame.features?.fields?.items(this.table);
    const { value } = this.spec;
    const amount = fieldText?.amount(value) ?? ((sum: number) => formatNumber(sum, locale));
    const keep = this.#keeps(frame.features);
    const slices = this.#slices(
      frame.id,
      keep,
      frame.rows,
      fieldText?.value(this.spec.category),
    ).filter(({ key }) => !hidden.has(key));
    // Each slice's share, through fractions of the largest, so a total of
    // huge values does not overflow.
    const largest = Math.max(0, ...slices.map(({ value }) => value));
    const relative = slices.reduce((sum, { value }) => sum + value / largest, 0);
    const share = (value: number) => value / largest / relative;

    // Room beside the pie for labels, unless that leaves too small a pie.
    let labeled = (this.spec.labels ?? true) && slices.length > 0;
    const textRoom = Math.min(
      Math.max(0, ...slices.map(({ label }) => measure(oneLineText(label), font))),
      bounds.width * 0.25,
    );
    const gutter = textRoom + ELBOW + RUN + 3;
    // Leader lines bend above and below the pie too.
    let r = Math.min(bounds.width / 2 - gutter, bounds.height / 2 - ELBOW - 2);
    if (labeled && r < 24) {
      labeled = false;
      r = Math.min(bounds.width, bounds.height) / 2 - 2;
    } else if (!labeled) {
      r = Math.min(bounds.width, bounds.height) / 2 - 2;
    }
    r = Math.max(0, r);
    const r0 = r * (this.spec.innerRadius ?? 0);
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;

    // Each slice's end, as a fraction of the turn.
    const ends = new Float64Array(slices.length);
    let sum = 0;
    slices.forEach(({ value }, i) => {
      sum += share(value);
      ends[i] = sum;
    });
    if (slices.length > 0) ends[slices.length - 1] = 1;
    const angle = (fraction: number) => START + fraction * TAU;
    const gap = slices.length > 1 ? GAP : 0;
    const draw = (
      items: readonly PieSlice[],
      at: Float64Array,
      radius: number,
      labels: boolean,
    ) => {
      const sectors = this.#sectors(items, at, cx, cy, radius, frame);
      if (!labels) return [sectors];
      return [sectors, ...this.#labels(items, at, cx, cy, radius, frame, font, lineHeight)];
    };
    // With a selection highlighted, each slice's selected share is drawn out
    // from its inner edge, covering that share of its area, the rest dimmed.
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
    const heldShare = (slice: Slice) => held!.sums[slice.code]! / slice.value;
    const geometry = draw(slices, ends, r, labeled);
    if (held) {
      const [whole] = geometry.splice(0, 1) as [ArcGeometry];
      const { arcs, gap } = whole;
      const [lit, dimmed] = [arcs.slice(), arcs.slice()];
      // The parts keep the whole slice's sides, its gap resolved at its rim.
      const rims = Float32Array.from(slices, (_, i) => arcs[i * 6 + 3]!);
      slices.forEach((slice, i) => {
        const [r0, r1, a0, a1] = arcs.subarray(i * 6 + 2, i * 6 + 6) as unknown as number[];
        const radius = sectorShareRadius(r0!, r1!, a1! - a0!, gap, heldShare(slice));
        lit[i * 6 + 3] = radius;
        dimmed[i * 6 + 2] = radius;
      });
      geometry.unshift(
        { ...whole, key: "pie-dimmed", arcs: dimmed, rims, fillOpacity: DIM },
        { ...whole, arcs: lit, rims },
      );
    }
    // Its slices as layout items, at `at` (fractions of the turn) out to `radius`:
    // those drawn, in a pie with room for its circle.
    const placed = (items: readonly PieSlice[], at: Float64Array, radius: number): ItemInfo[] => {
      const inner = radius * (this.spec.innerRadius ?? 0);
      const cut = items.length > 1 ? GAP : 0;
      return items.flatMap(({ key, label, value }, i) => {
        const a0 = angle(i > 0 ? at[i - 1]! : 0);
        const a1 = angle(at[i]!);
        return sectorPaints(inner, radius, a0, a1, cut)
          ? [
              // Named by its raw category, labeled as written.
              {
                key,
                names: [secondOf(key)!],
                label,
                value,
                ...sectorInfo(cx, cy, inner, radius, a0, a1),
              },
            ]
          : [];
      });
    };
    // Charts that animate changed values draw frames between two scenes as this one draws.
    if (!held && frame.keyed)
      (geometry[0] as ArcGeometry).slices = {
        items: slices,
        ends,
        cx,
        cy,
        r,
        labeled,
        draw,
        placed,
      };
    let listed: ItemInfo[] | undefined;

    const percent = shareFormatter(locale);
    const middle = (r0 + r) / 2 || r * 0.6;
    const items: LayoutItem[] = [];
    const itemOf = (i: number): LayoutItem => {
      const cached = items[i];
      if (cached) return cached;
      const slice = slices[i]!;
      const a0 = angle(i > 0 ? ends[i - 1]! : 0);
      const a1 = angle(ends[i]!);
      const outline = new ArcPath();
      traceSector(outline, cx, cy, r0, r, a0, a1, gap);
      const mid = (a0 + a1) / 2;
      const { code } = slice;
      items[i] = {
        key: slice.key,
        label: slice.label,
        names: [secondOf(slice.key)!],
        color: frame.color(slice.key),
        value: slice.value,
        text: `${amount(slice.value)} (${percent(share(slice.value))})${
          held
            ? heldText(
                held.rows[code]!,
                held.of[code]!,
                value === undefined || !held.measured
                  ? undefined
                  : {
                      field: fieldText?.label(value) ?? value,
                      held: held.sums[code]!,
                      of: slice.value,
                    },
                (count) => formatNumber(count, locale),
                amount,
              )
            : ""
        }`,
        px: cx + middle * Math.cos(mid),
        py: cy + middle * Math.sin(mid),
        outline: outline.d,
      };
      const coverage =
        held &&
        heldCoverage(
          held,
          held.rows[code]!,
          held.of[code]!,
          value === undefined
            ? undefined
            : { field: value, held: held.sums[code]!, of: slice.value },
        );
      if (coverage) items[i]!.coverage = coverage;
      return items[i]!;
    };
    return {
      geometry,
      items: () => {
        listed ??= placed(slices, ends, r);
        return listed;
      },
      itemAt(px, py) {
        const distance = Math.hypot(px - cx, py - cy);
        if (!(distance <= r && distance >= r0) || slices.length === 0) return undefined;
        // The fraction of the turn from the top, clockwise.
        let fraction = (Math.atan2(py - cy, px - cx) - START) / TAU;
        fraction -= Math.floor(fraction);
        let lo = 0;
        let hi = slices.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (ends[mid]! > fraction) hi = mid;
          else lo = mid + 1;
        }
        // As drawn: not in the gaps between slices, nor in slices too thin to show.
        const a0 = angle(lo > 0 ? ends[lo - 1]! : 0);
        const a1 = angle(ends[lo]!);
        return inSector(px, py, cx, cy, r0, r, a0, a1, gap) ? itemOf(lo) : undefined;
      },
      count: slices.length,
      item: itemOf,
      indexOf: (key) => slices.findIndex((slice) => slice.key === key),
      rowsOf: (key, table, hold) => {
        const slice = table === this.table ? slices.find((s) => s.key === key) : undefined;
        if (!slice) return undefined;
        const rows: number[] = [];
        this.#eachRow(frame.rows, (row, at) => {
          if (at !== slice.code) return;
          hold?.(1);
          rows.push(row);
        });
        return rows;
      },
      holdsRows: (key, table) => table === this.table && slices.some((s) => s.key === key),
      soleRow: (key, table) => {
        const slice = table === this.table ? slices.find((s) => s.key === key) : undefined;
        return slice && this.#solesOf(frame.rows).of(slice.code);
      },
      summary: () => this.#summary(slices, largest * relative, share, percent, amount, fieldText),
      omissions: () => {
        const sums = this.#sums(frame.rows);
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

  /** The sectors of slices ending at `ends` (fractions of the turn) around (cx, cy), out to `r`. */
  #sectors(
    slices: readonly PieSlice[],
    ends: Float64Array,
    cx: number,
    cy: number,
    r: number,
    frame: LayoutFrame,
  ): ArcGeometry {
    const r0 = r * (this.spec.innerRadius ?? 0);
    const angle = (fraction: number) => START + fraction * TAU;
    const arcs = new Float32Array(slices.length * 6);
    // Slices sharing a color are drawn together; palettes repeat colors.
    const indexOf = new Map<string, number>();
    const colorIndex = Uint32Array.from(slices, ({ key }) => {
      const color = frame.color(key);
      if (!indexOf.has(color)) indexOf.set(color, indexOf.size);
      return indexOf.get(color)!;
    });
    slices.forEach((_, i) => {
      arcs.set([cx, cy, r0, r, angle(i > 0 ? ends[i - 1]! : 0), angle(ends[i]!)], i * 6);
    });
    return {
      kind: "arc",
      draw: arcDrawing,
      key: "pie",
      arcs,
      count: slices.length,
      colors: [...indexOf.keys()],
      colorIndex,
      fillOpacity: 1,
      gap: slices.length > 1 ? GAP : 0,
    };
  }

  /** Labels beside the slices, with lines from each slice's edge. */
  #labels(
    slices: readonly PieSlice[],
    ends: Float64Array,
    cx: number,
    cy: number,
    r: number,
    frame: LayoutFrame,
    font: string,
    lineHeight: number,
  ): Geometry[] {
    const { bounds, theme, measure } = frame;
    const placed = placePieLabels(
      slices.map(({ value }, i) => ({
        angle: START + ((i > 0 ? ends[i - 1]! : 0) + ends[i]!) * Math.PI,
        priority: value,
      })),
      cx,
      cy,
      r,
      lineHeight,
      bounds.y,
      bounds.y + bounds.height,
    );
    // Each leader is four segments between its five points.
    const lines = new Float32Array(placed.length * 16);
    const sides = { start: [] as number[], end: [] as number[] };
    placed.forEach(({ line }, i) => {
      for (let k = 0; k < 4; k++) lines.set(line.slice(k * 2, k * 2 + 4), i * 16 + k * 4);
      sides[placed[i]!.anchor].push(i);
    });
    const geometry: Geometry[] = [
      {
        kind: "segments",
        draw: segmentDrawing,
        key: "pie-leaders",
        stroke: theme.muted,
        strokeWidth: 1,
        coords: lines,
        count: placed.length * 4,
      } as SegmentGeometry,
    ];
    for (const anchor of ["start", "end"] as const) {
      const which = sides[anchor];
      if (which.length === 0) continue;
      const coords = new Float32Array(which.length * 2);
      const labels = which.map((i, k) => {
        const { x, y, index } = placed[i]!;
        coords[k * 2] = x;
        coords[k * 2 + 1] = y;
        const room = anchor === "start" ? bounds.x + bounds.width - x : x - bounds.x;
        return fitText(oneLineText(slices[index]!.label), room, measure, font);
      });
      geometry.push({
        kind: "text",
        draw: textDrawing,
        key: `pie-labels-${anchor}`,
        fill: theme.text,
        anchor,
        halo: undefined,
        coords,
        labels,
        count: which.length,
      } as TextGeometry);
    }
    return geometry;
  }

  #summary(
    slices: readonly PieSlice[],
    total: number,
    share: (value: number) => number,
    percent: (value: number) => string,
    amount: (value: number) => string,
    text: ItemText | undefined,
  ): string {
    const label = (field: string) => text?.label(field) ?? field;
    const { category, value } = this.spec;
    const what = value ? `${label(value)} by ${label(category)}` : label(category);
    if (slices.length === 0) return `Pie of ${what}, with nothing to show.`;
    const largest = [...slices]
      .sort((a, b) => b.value - a.value)
      .slice(0, 3)
      .map(({ label, value }) => `${label} ${percent(share(value))}`);
    return `Pie of ${what}: ${slices.length} ${slices.length === 1 ? "slice" : "slices"} totaling ${amount(total)}. Largest: ${largest.join(", ")}.`;
  }
}

/**
 * A pie or donut chart: a slice per category of `category`, sized by the
 * sum of `value` over its rows, or their count. With the chart's `facet`, a
 * pie per panel, each of its panel's rows; with its `panels`, a pie in the
 * panel it names.
 *
 * ```ts
 * pie(sales, { category: "region", value: "revenue", innerRadius: 0.6 })
 * ```
 */
export function pie<S extends Schema>(
  table: Table<S>,
  options: PieOptions<S>,
): TableMark<Frozen<PieSpec>, S> {
  refuseColor(options, "pie");
  refuseUnknown("pie", options, PIE_NAMES);
  const spec: PieSpec = { type: "pie", category: options.category };
  if (options.value !== undefined) spec.value = options.value;
  if (options.innerRadius !== undefined) spec.innerRadius = options.innerRadius;
  if (options.sort !== undefined) spec.sort = options.sort;
  if (options.labels !== undefined) spec.labels = options.labels;
  if (options.tooltip !== undefined) spec.tooltip = options.tooltip as MarkTooltipSpec;
  if (options.id !== undefined) spec.id = options.id;
  if (options.panel !== undefined) spec.panel = options.panel;
  if (table.name !== undefined) spec.data = table.name;
  // Field names were checked against S above; marks work on the erased schema.
  return made(
    new PieMark(spec, table as unknown as Table) as unknown as TableMark<Frozen<PieSpec>, S>,
    "pie",
    options,
  );
}
