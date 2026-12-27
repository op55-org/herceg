// What pies and funnels share as marks: an item per category of their
// table (a slice, a stage), sized by the sum of a value over the
// category's rows or by their count, whichever shapes they draw them in.

import type { Table } from "../data/table.ts";
import { formatNumber } from "../format/format.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import { type Omission, Tally } from "../model/omissions.ts";
import type { Frozen, FunnelSpec, PieSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import {
  type HeldItems,
  heldCoverage,
  heldItems,
  heldText,
  hiddenBy,
  holdRow,
  type ItemSources,
  type LayoutFrame,
  type LayoutMark,
  type LayoutResult,
  RowsCache,
  SelectionCache,
  SoleRows,
} from "./layout-mark.ts";
import { CATEGORY, keepsMissing, type MarkKey, requireField } from "./mark.ts";
import type { CountedRows } from "./selected-counts.ts";
import { countedBytes, SUMMARY_BUDGET } from "./summary-budget.ts";
import { type Followers, Following } from "./summary-following.ts";
import { TableLayoutMark } from "./table-layout.ts";

/** A category's slice or stage. */
export interface CategoryItem {
  readonly key: string;
  /** Its category, as the data holds it (null: the missing category's item). */
  readonly name: string | null;
  /** Its category as written. */
  readonly label: string;
  readonly value: number;
  /** Its category's code; for the missing category, the dictionary's length. */
  readonly code: number;
}

/** What a value adds to its item's sum: missing, negative, and infinite ones add nothing. */
function usable(value: number): number {
  return value > 0 && value < Number.POSITIVE_INFINITY ? value : 0;
}

export abstract class CategoryMark<Spec extends PieSpec | FunnelSpec>
  extends TableLayoutMark<Spec>
  implements LayoutMark
{
  readonly publishes = true;
  readonly measure: string;
  readonly measureField: string | undefined;
  /** What its items stand for: undefined where one color draws them all. */
  abstract readonly identity: ItemSources | undefined;
  /** Clicks select an item's rows, and a selection of them is drawn as a share of each item. */
  readonly selects = true;
  readonly summaryBudget = SUMMARY_BUDGET;
  /** How items are ordered unless the spec's `sort` says: largest first, or as the categories are. */
  protected abstract readonly order: "value" | "input";
  /** Whether items stand for their category's rows without a usable value too, which add nothing. */
  protected abstract readonly everyRow: boolean;
  /** Sums per category code, of all rows and of each facet panel's, and with `everyRow`, which codes have rows. */
  readonly #totals = new RowsCache<{ sums: Float64Array; seen: Uint8Array | undefined }>();
  /** What highlighted selections hold of each category. */
  readonly #held = new SelectionCache<HeldItems>();
  /** Once a store's selection changes, its rows are counted by what changed. */
  readonly #following = new Following();
  /** The one row, or shared values, each item stands for, of all rows and of each facet panel's. */
  readonly #soles = new RowsCache<SoleRows>();

  constructor(input: Spec, table: Table) {
    super(input, table);
    const { type, category, value }: Frozen<PieSpec | FunnelSpec> = this.spec;
    requireField(table, category, CATEGORY, `${type} category`);
    if (value !== undefined) requireField(table, value, ["number"], `${type} value`);
    this.measure = value ?? "Count";
    this.measureField = value;
  }

  abstract draw(frame: LayoutFrame): LayoutResult;

  /** How many items it may have: one per category, and the missing category's. */
  get #size(): number {
    return this.table.categories(this.spec.category).dictionary.length + 1;
  }

  /** Each row's item and each item's counts, kept once a store selection changes (see `countedBytes`). */
  selectionIndexes(): number {
    return countedBytes(this.table.length, this.#size);
  }

  /** What the item keyed `key` groups by: its category (null: the missing category's). */
  groupsOf(key: string): ProvenanceGroup[] {
    return [{ field: this.spec.category, value: (JSON.parse(key) as (string | null)[])[1]! }];
  }

  /**
   * Calls `each` with every row among `rows` (all rows by default) an item
   * counts, its code (a row missing a category, the dictionary's length),
   * and what it adds to its sum.
   */
  #eachRow(
    rows: Uint32Array | undefined,
    each: (row: number, code: number, value: number) => void,
  ): void {
    const { codes, dictionary } = this.table.categories(this.spec.category);
    const field = this.spec.value;
    const values = field === undefined ? undefined : this.table.numbers(field);
    const count = rows ? rows.length : this.table.length;
    const missing = dictionary.length;
    const { everyRow } = this;
    for (let k = 0; k < count; k++) {
      const row = rows ? rows[k]! : k;
      const code = codes[row]!;
      const value = values ? values[row]! : 1;
      // As `usable` says, in the loop: this runs for every row of a first scene.
      const adds = value > 0 && value < Number.POSITIVE_INFINITY;
      if (adds || everyRow) each(row, code < 0 ? missing : code, adds ? value : 0);
    }
  }

  /** The sum of the value (or the row count) per code over `rows` (all rows by default). */
  #sums(rows: Uint32Array | undefined): { sums: Float64Array; seen: Uint8Array | undefined } {
    return this.#totals.get(this.table, rows, () => {
      const sums = new Float64Array(this.#size);
      const seen = this.everyRow ? new Uint8Array(this.#size) : undefined;
      this.#eachRow(rows, (_row, code, value) => {
        if (seen) seen[code] = 1;
        sums[code]! += value;
      });
      return { sums, seen };
    });
  }

  /**
   * Each category's rows as counted items. Made apart from what holds a
   * selection: the visitor is kept with the mark, and keeps what its scope
   * holds.
   */
  #counted(followers: Followers): CountedRows {
    const field = this.spec.value;
    const values = field === undefined ? undefined : this.table.numbers(field);
    return followers.countedRows(
      this,
      this.table.version,
      this.#size,
      (visit) => this.#eachRow(undefined, (row, code) => visit(code, row)),
      values && ((row) => usable(values[row]!)),
    );
  }

  /**
   * What `frame`'s highlighted selection, if any, holds of each category's
   * rows: how many of them, their sum, and how many rows the category
   * counts, those its sum counts.
   */
  #heldOf(frame: LayoutFrame): HeldItems | undefined {
    const { table } = this;
    const { rows } = frame;
    const selected = frame.selected?.(table);
    if (!selected) return undefined;
    const covered = frame.covered?.(table);
    const membership = frame.membership?.(table);
    // Of the whole table's items; facet panels' are counted by a pass (selected-counts.ts).
    const followed =
      covered || rows ? undefined : this.#following.of(frame.owner, selected, membership);
    if (followed) {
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
    const field = this.spec.value;
    return this.#held.get(selected, rows, () => {
      const held = heldItems(this.#size, covered, field, membership?.channel);
      this.#eachRow(rows, (row, code, value) =>
        holdRow(held, code, row, value, selected, covered, field),
      );
      return held;
    });
  }

  /** What each item stands for among `rows` (all rows by default): see `SoleRows`. */
  #solesOf(rows: Uint32Array | undefined): SoleRows {
    return this.#soles.get(
      this.table,
      rows,
      () =>
        new SoleRows(this.#size, this.table, (add) =>
          this.#eachRow(rows, (row, code) => add(code, row)),
        ),
    );
  }

  /**
   * Every category with rows among `rows` (all rows by default), in the
   * mark's order, keyed by the category and labeled as `name` writes it (its
   * display, where the chart has field displays); with `keep`, the missing
   * category's too, keyed by null, after the others unless sorted by value.
   */
  #items(
    id: string | number,
    keep: boolean,
    rows?: Uint32Array,
    name?: (value: string | null) => string,
  ): CategoryItem[] {
    const { sums, seen } = this.#sums(rows);
    const { dictionary } = this.table.categories(this.spec.category);
    const items: CategoryItem[] = [];
    for (let code = 0; code < dictionary.length + +keep; code++) {
      const value = sums[code]!;
      // A category whose sum overflows a double has no size to draw.
      if (!(seen ? seen[code] : value > 0) || !(value < Number.POSITIVE_INFINITY)) continue;
      const category = dictionary[code] ?? null;
      items.push({
        key: JSON.stringify([id, category]),
        name: category,
        label: name?.(category) ?? category ?? "–",
        value,
        code,
      });
    }
    if ((this.spec.sort ?? this.order) === "value") items.sort((a, b) => b.value - a.value);
    return items;
  }

  /** An entry per item, where they stand for their categories. */
  legend(
    id: string | number,
    color: (key: string) => string,
    _theme?: Theme,
    _paint?: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    if (!this.identity) return [];
    return this.#items(id, this.#keeps(features)).map(({ key, label }) => ({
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

  /** What a frame shows of the categories, before they are laid out. */
  protected read(frame: LayoutFrame) {
    const { category, value } = this.spec;
    const { id, hidden, locale } = frame;
    // Names and sums as the fields' displays write them, where the chart has any.
    const fieldText = frame.features?.fields?.items(this.table);
    const label = (field: string) => fieldText?.label(field) ?? field;
    const amount = fieldText?.amount(value) ?? ((sum: number) => formatNumber(sum, locale));
    const keep = this.#keeps(frame.features);
    const items = this.#items(id, keep, frame.rows, fieldText?.value(category)).filter(
      ({ key }) => !hidden.has(key),
    );
    const held = this.#heldOf(frame);
    const find = (key: string, table: Table) =>
      table === this.table ? items.find((item) => item.key === key) : undefined;
    return {
      /** The items shown, in order. */
      items,
      /** With a selection highlighted, what it holds of each category, by code. */
      held,
      amount,
      /** What the items are of, for summaries. */
      what: value ? `${label(value)} by ${label(category)}` : label(category),
      /** The text and coverage an item adds for what a highlighted selection holds of it. */
      selection: ({ code, value: of }: CategoryItem) => {
        if (!held) return { text: "", coverage: undefined };
        const rows = held.rows[code]!;
        const all = held.of[code]!;
        const measure =
          value === undefined ? undefined : { field: value, held: held.sums[code]!, of };
        return {
          text: heldText(
            rows,
            all,
            measure && held.measured ? { ...measure, field: label(measure.field) } : undefined,
            (count) => formatNumber(count, locale),
            amount,
          ),
          coverage: heldCoverage(held, rows, all, measure),
        };
      },
      /** What the layout says of its items' rows. */
      result: {
        count: items.length,
        indexOf: (key) => items.findIndex((item) => item.key === key),
        rowsOf: (key, table, hold) => {
          const item = find(key, table);
          if (!item) return undefined;
          const rows: number[] = [];
          this.#eachRow(frame.rows, (row, code) => {
            if (code !== item.code) return;
            hold?.(1);
            rows.push(row);
          });
          return rows;
        },
        holdsRows: (key, table) => find(key, table) !== undefined,
        soleRow: (key, table, field) => {
          const item = find(key, table);
          return item && this.#solesOf(frame.rows).of(item.code, field);
        },
        omissions: () => this.#omissions(frame, keep),
      } satisfies Partial<LayoutResult>,
    };
  }

  /**
   * What it leaves out of a frame's rows: rows without a category (unless
   * `keep` gives them an item), without a value, or of a negative one,
   * which add nothing; and the categories whose sums are too large to
   * represent, as slices of the rows each sums. Rows of a category the
   * legend hides are not counted.
   */
  #omissions({ id, hidden, rows }: LayoutFrame, keep: boolean): Omission[] {
    const { table } = this;
    const { category, value } = this.spec;
    const { codes, dictionary } = table.categories(category);
    const { sums } = this.#sums(rows);
    const values = value === undefined ? undefined : table.numbers(value);
    const shown = Array.from(
      { length: dictionary.length + +keep },
      (_, code) => !hidden.has(JSON.stringify([id, dictionary[code] ?? null])),
    );
    let [noCategory, noValue, negative] = [0, 0, 0];
    const summed = new Uint32Array(shown.length);
    const count = rows ? rows.length : table.length;
    for (let k = 0; k < count; k++) {
      const row = rows ? rows[k]! : k;
      const code = codes[row]! < 0 && keep ? dictionary.length : codes[row]!;
      if (code < 0) noCategory++;
      else if (shown[code]) {
        const v = values ? values[row]! : 1;
        if (!Number.isFinite(v)) noValue++;
        else if (v < 0) negative++;
        else summed[code]!++;
      }
    }
    const tally = new Tally();
    tally.add("missing-category", "row", noCategory, category);
    tally.add("missing-value", "row", noValue, value);
    tally.add("negative", "row", negative, value);
    summed.forEach((of, code) => {
      if (of > 0 && sums[code] === Number.POSITIVE_INFINITY)
        tally.add("overflow", "slice", 1, undefined, of);
    });
    return tally.list();
  }
}
