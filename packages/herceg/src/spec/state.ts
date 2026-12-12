// The chart state options set and events report, in the portable spec:
// one selection at a time (of a brush, of items, or of series), the view,
// what is hidden, and the drill root. Each type is the whole state, so the
// value an event reports can be given back as the option unchanged. It holds
// types only, which the entries re-export whole; what code reads of them is
// in state-options.ts.

import type { PaintStyle } from "./style.ts";

/**
 * A part of an item's name after its mark's: a name, an interval of a bin,
 * or a field's missing category where fields share one space of names.
 */
export type ItemPart =
  | string
  | number
  | null
  | readonly [from: number, to: number]
  | MissingCategory;

/**
 * The missing category of the field `missing` names, as a part of an item's
 * name where several fields share one space of names: a Sankey diagram's
 * node of rows missing their source (`{ missing: "from" }`) is not its node
 * of rows missing their target (`{ missing: "to" }`), while a name in both
 * fields is one node. Elsewhere a missing category's part is null.
 */
export interface MissingCategory {
  readonly missing: string;
}

/**
 * An item named by the application where it has no key from an event yet:
 * a mark's `id` and the parts of the item's name after it, as keys hold
 * them: `{ mark: "brands", item: ["Coca-Cola"] }` (a bar keyed by brand),
 * `{ mark: "lines", item: ["auth", 1767225600000] }` (the `auth`
 * observation of a wide line keyed by time), `{ mark: "delays", item: [[0, 10]] }`
 * (a histogram's bin from 0 to 10), `{ mark: "flows", item: [{ missing: "from" }, "South"] }`
 * (a Sankey diagram's link from its node of rows missing a source to South).
 */
export interface ItemReference {
  readonly mark: string;
  readonly item: readonly ItemPart[];
}

/**
 * A series named by the application: a mark's `id`, and a value field, a
 * series field's value (null for the series of rows missing one, where a
 * field display includes the missing category), or for a mark of several
 * value fields split by a series field, the pair of the two:
 * `{ mark: "money", series: { field: "revenue", value: "North" } }`.
 */
export interface SeriesReference {
  readonly mark: string;
  readonly series: string | null | SeriesPair;
}

/** What `referenceOf` gives for each kind of key. */
export interface ReferenceOf {
  series: SeriesReference;
  item: ItemReference;
}

/**
 * The series of a value field and a series field's value, of a mark of
 * several value fields split by a series field (`y: ["revenue", "cost"]`
 * with `series: "region"`): `value` null for rows missing the category.
 */
export interface SeriesPair {
  readonly field: string;
  readonly value: string | null;
}

/**
 * What a brush selected, or `select` set as if brushed: ranges along x and
 * y in data values (epoch ms on time axes, band indices on category axes),
 * and a lasso's outline.
 */
export interface BrushSelection {
  readonly kind: "brush";
  /** The x range, ascending; null for brushes along y. */
  readonly x: readonly [number, number] | null;
  /** The y range, ascending; null for brushes along x. */
  readonly y: readonly [number, number] | null;
  /** A lasso's outline as x, y pairs; null for other brushes, whose ranges say it all. */
  readonly lasso: readonly (readonly [number, number])[] | null;
  /** The panel it was drawn in, where that panel's scales are not every panel's. */
  readonly panel?: string | undefined;
  /**
   * The value axis of the chart's `yAxes` its y range and lasso are on, by
   * name; absent for y's, or yRight's in a panel drawing no y.
   */
  readonly yScale?: string | undefined;
}

/**
 * Items chosen by clicks or keys (`interaction.select: "items"`) or set:
 * bars, points, a line's observations, bins, cells, layout items. Only
 * those items are selected, in their marks: another mark's item from the
 * same row is not.
 */
export interface ItemSelection {
  readonly kind: "items";
  /** Item keys, as events give them; the chart also takes references. */
  readonly items: readonly (string | ItemReference)[];
}

/** Series chosen by clicks or keys (`interaction.select: "series"`) or set. */
export interface SeriesSelection {
  readonly kind: "series";
  /** Series keys, as events and the legend give them; the chart also takes references. */
  readonly series: readonly (string | SeriesReference)[];
}

/** A chart's selection: one at a time, of a brush, of items, or of series; each replaces the others. */
export type ChartSelection = BrushSelection | ItemSelection | SeriesSelection;

/**
 * Where the tooltip is pinned: an item, by its key from an event or a
 * reference, which it follows; or a value along an axis (epoch ms on time
 * axes, a category by name on category axes) in a panel ("" or left out
 * in a chart of one), where every series is read again as data changes.
 */
export type PinTarget =
  | { readonly item: string | ItemReference; readonly panel?: string | undefined }
  | {
      readonly value: number | string;
      /** The axis the inspection reads along by default. */
      readonly axis?: "x" | "y" | undefined;
      readonly panel?: string | undefined;
    };

/** Where a change a gesture makes is: still moving, done, or undone. */
export type Phase = "preview" | "commit" | "cancel";

/** A state of the chart's, or a state per panel where panels have their own. */
export type Scoped<T> = T | { readonly panels: Readonly<Record<string, T>> };

/** What a chart shows along each axis (null: not zoomed), as `setViewport` takes it. */
export interface ViewState {
  readonly x?: readonly [number, number] | null | undefined;
  readonly y?: readonly [number, number] | null | undefined;
  readonly yRight?: readonly [number, number] | null | undefined;
  /** The value axes of the chart's `yAxes`, by name. */
  readonly yAxes?: { readonly [name: string]: readonly [number, number] | null } | undefined;
}

/** The chart's view, or each panel's where panels zoom on their own. */
export type ViewportState = Scoped<ViewState>;

/**
 * The keys hidden in the chart, and per subplot the keys its own legend
 * hid and showed there unlike the rest of the chart.
 */
export interface VisibilityState {
  readonly hidden: readonly string[];
  readonly panels?:
    | Readonly<
        Record<string, { readonly hidden: readonly string[]; readonly shown: readonly string[] }>
      >
    | undefined;
}

/**
 * A tree's drill root: its item key or its names from the top (null names a
 * level's missing value, where kept); null for the whole tree.
 */
export type DrillState = Scoped<string | readonly (string | null)[] | null>;

/**
 * State the chart keeps that options may set, not hold (they are not
 * controlled props): given when the chart is made, each is its first
 * state; given again with another value than the one last given
 * (compared by value, key lists as sets), the chart changes to it as the
 * matching method would, reporting cause "options", and a gesture changing
 * it ends (`cancel`). Given as `undefined`, it is forgotten: the chart's
 * input alone changes the state, and any value given later applies.
 */
export interface StateSpec {
  selection?: ChartSelection | null | undefined;
  viewport?: ViewportState | undefined;
  visibility?: VisibilityState | undefined;
  drillRoot?: DrillState | undefined;
}

/** A look laid over a mark's paint where a selection marks it out. */
export type Look = PaintStyle & {
  /** A point's radius, in pixels. @exclusiveMinimum 0 */
  radius?: number;
};

/** How a mark's selected and unselected items, rows, and series look. */
export interface SelectionLooks {
  /**
   * What a selection holds of the mark (items or series selected, or the
   * rows a row selection highlights); as drawn by default.
   */
  selected?: Look;
  /** What it does not, while it holds something; by default at a quarter of its opacity. */
  unselected?: Look;
  /**
   * An item some of whose rows a row selection holds, where no selected part
   * of it can be drawn (a mean of a group bound through lineage, see
   * `rowSelection`'s `lineage`): by default the unselected look, outlined in
   * the item's color at full opacity, 1.5 px wide.
   */
  partial?: Look;
}
