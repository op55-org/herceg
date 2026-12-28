// Layout marks place their own geometry in a panel, without x and y scales:
// pies, treemaps, networks, and the like. The chart model gives each the
// panel's room and draws what it returns, as it does for marks along axes;
// items, rather than axis positions, are what tooltips, hover events, and
// the keyboard visit. A layout mark has a chart to itself, or one of a
// chart's facet panels or subplots.

import type { Expression } from "../data/expression.ts";
import type { RowView } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import type { ChartFields } from "../fields/chart.ts";
import type { MapBase } from "../geo/tiles.ts";
import type { MeasureText } from "../layout/text.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { InspectedCoverage } from "../model/inspect.ts";
import type { ItemViews } from "../model/item-views.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry, LegendPart } from "../model/legend.ts";
import type { RowsCoverage } from "../model/lineage-kit.ts";
import type { Membership } from "../model/memberships.ts";
import type { Say } from "../model/messages.ts";
import type { ChartConfig, InteractionConfig } from "../model/model.ts";
import type { Omission } from "../model/omissions.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { Geometry, Rect } from "../scene/scene.ts";
import type { CameraSpec } from "../spec/spec.ts";
import type { PaintReader, Theme } from "../theme.ts";
import type { Camera } from "../three/camera.ts";
import type { MovedNodes, NodeMoves } from "./graph.ts";
import { markKey } from "./hidden.ts";
import { type ChartMark, type LegendScale, type Mark, type MarkKey, seriesOf } from "./mark.ts";
import type { LayoutClock, NodePositions } from "./node-positions.ts";
import type { SummaryBudget } from "./summary-budget.ts";
import type { ItemReader, WrittenMark } from "./tooltip-fields.ts";
import type { Drill } from "./tree-data.ts";

/**
 * What a layout mark's items stand for: values of `field` of `table` (the
 * mark's own unless given), or one named `value`, an item's read from its key by `read`
 * (undefined for items standing for nothing but themselves).
 */
export type ItemSources = (
  | { readonly field: string; readonly value?: never }
  | { readonly field?: never; readonly value: string }
) & {
  readonly table?: Table | undefined;
  /** Value fields a named item measures, for its table's identity. */
  readonly values?: readonly string[];
  /** What the item keyed `key` stands for: a value (null, a missing category), or undefined for nothing. */
  read(key: string): string | null | undefined;
  /**
   * The key of the item standing for `value` of the mark placed `mark`,
   * where it is not `[mark, value]` (`seriesKey`), as legends' targets name it.
   */
  key?(mark: MarkKey, value: string | null): string;
};

/**
 * The value of an item key `[mark, value]`, as pies, radars, and trees key
 * their items: null for a missing category's item.
 */
export function secondOf(key: string): string | null | undefined {
  const value = (JSON.parse(key) as unknown[])[1];
  return typeof value === "string" || value === null ? value : undefined;
}

/**
 * `spec` of points drawn by a layout (maps, 3D charts) with its series
 * field: `series`, or the category `color` field names one, as on points
 * along axes (see `seriesOf`); none with `series: false`.
 */
export function withSeries<T extends { readonly series?: string | false | undefined }>(
  spec: T,
  table: Table,
): T & { readonly series?: string } {
  const series = seriesOf(spec, table, "fill");
  const { series: _, ...rest } = spec;
  return (series === undefined ? rest : { ...rest, series }) as T & { readonly series?: string };
}

/**
 * An item's color: the mark's own (`own`, read with `paint` as renderers
 * read it, `path` naming the option), or `color`, the chart's for it, which
 * callers ask for either way so that the item's identity is registered.
 */
export function ownOr(
  own: string | undefined,
  color: string,
  paint: PaintReader,
  path: string,
): string {
  return own === undefined ? color : paint(own, path);
}

/**
 * What reads the value of item keys `{ mark, [name]: value }`, and makes
 * them, as maps, networks, and 3D marks key their groups (undefined for a
 * group of all).
 */
export function memberKeys(name: string): Pick<ItemSources, "read" | "key"> {
  return {
    read: (key) => {
      const value = (JSON.parse(key) as Record<string, unknown>)[name];
      // null names a missing category's item (a network's group of nodes missing their color).
      return typeof value === "string" || value === null ? value : undefined;
    },
    key: (mark, value) => JSON.stringify({ mark, [name]: value }),
  };
}

export interface Viewport {
  x: readonly [number, number] | null;
  y: readonly [number, number] | null;
}

/** A view of a map's or network's plane: its x and y ranges across the room, and the zoom (its scale over the fitted layout's). */
export interface PlaneView {
  /** Whether the requested range crossed the limits of this plane. */
  limited?: boolean | undefined;
  x: readonly [number, number];
  y: readonly [number, number];
  zoom: number;
}

/** What a layout mark lays out with: its room and the chart's settings. */
export interface LayoutFrame {
  /** The mark's identity among the chart's: its `id`, or its index. */
  id: string | number;
  /** The panel's room, label space included. */
  bounds: Rect;
  /**
   * The rows of the mark's table to draw, ascending, as in a facet panel:
   * the rows with the panel's values. All of them when absent.
   */
  rows?: Uint32Array | undefined;
  /**
   * Drawn in a panel of facets or subplots, beside others that may draw the
   * same data: a map then projects at a scale level, as when zoomed, so that
   * panels share their projected shapes (see `zoomedTransform`).
   */
  inPanel?: boolean | undefined;
  /** For a mark drawing several layers as one (a map's): each layer's `rows`. */
  layerRows?: readonly (Uint32Array | undefined)[] | undefined;
  /**
   * For a map in facet panels: each layer's rows in any panel (all of them,
   * for a layer that repeats), which every panel's map is fitted to.
   */
  fitRows?: readonly (Uint32Array | undefined)[] | undefined;
  theme: Theme;
  /** Reads the colors the mark's options give, as renderers read them (see `PaintReader`). */
  paint: PaintReader;
  /** `style` (a label's) with its colors and font read as `paint` reads colors, `path` naming it. */
  read: <T extends object>(style: T, path: string) => T;
  /** What the panel draws on, for halos: its plot's fill, or the chart's background when absent. */
  surface?: string | undefined;
  locale: string | undefined;
  say: Say;
  measure: MeasureText;
  /** The chart's compiled features, when it draws any: its field displays (`fields`) among them. */
  features?: CompiledFeatures | undefined;
  /** Keys of items hidden through the legend. */
  hidden: ReadonlySet<string>;
  /** The color of an item, kept for the chart's lifetime once given. */
  color(key: string): string;
  /** The chart's camera, for marks drawn in three dimensions. */
  camera?: Camera | undefined;
  /** Whether a GPU painter may draw large point sets (see PointCloud3D). */
  clouds?: boolean;
  /** The chart animates changed values: pies describe their slices (PieSlices). */
  keyed?: boolean;
  /**
   * The part of a map's or network's plane to show, x and y ranges in its units (see
   * `Chart.setViewport`); the fitted layout where both are null or absent.
   */
  viewport?: Viewport | undefined;
  /**
   * Which of a table's rows the selection the chart highlights holds, 1
   * each; undefined for a table none of whose rows are highlighted, which
   * draws as it is.
   */
  selected?: ((table: Table) => Uint8Array | undefined) | undefined;
  /**
   * For a table a row selection reaches through lineage (a pie of groups
   * bound to their source's store): what it holds of the rows behind each
   * row, which `selected` gives a byte view of (1 where any is selected).
   */
  covered?: ((table: Table) => RowsCoverage | undefined) | undefined;
  /**
   * The store channel's membership `selected` gives the bytes of, for a
   * table a binding highlights: items count its rows by what changed in it
   * once it changes (selected-counts.ts), and say what it holds of them.
   */
  membership?: ((table: Table) => Membership | undefined) | undefined;
  /** The chart drawing this frame: summaries follow a selection's changes chart by chart. */
  owner?: object | undefined;
  /**
   * The item key of the node a tree is drilled into (see
   * `Chart.setDrillRoot`), then its ancestors' nearest first, for a node the
   * data lost; the whole tree without any.
   */
  root?: readonly string[] | undefined;
  /** The chart drills into trees: they draw the path to their root above them, even at the top. */
  drillable?: boolean | undefined;
  /** How large what is pressed should be (`ChartModel.touch`): a tree's path is as tall. */
  touch?: number | undefined;
  /** A network's nodes the chart's user moved (see `Chart.setItemPosition`). */
  moved?: MovedNodes | undefined;
  /**
   * Where a network's nodes are, kept with the chart's state of the panel
   * (facet panels share one): the network keeps its layout there.
   */
  nodePositions?: { current: NodePositions | undefined } | undefined;
  /** How much layout work the frame allows; without one, a network is laid out to the end at once. */
  clock?: LayoutClock | undefined;
}

/** One thing a layout mark drew, as tooltips and the keyboard report it. */
export interface LayoutItem {
  key: string;
  /** What the item is: a category, or a node's path. */
  label: string;
  /** Its names from the top, as `ItemInfo.names` holds them, for items of marks that publish them. */
  names?: readonly (string | null)[];
  /** What tooltips' parts read of it besides its names (a node's sums), where its mark says. */
  itemReader?: ItemReader;
  /** Whose tooltip writes it, where that is not its mark's (a network's node: of the nodes table). */
  written?: WrittenMark;
  color: string;
  value: number;
  /** The value formatted, with its share where that means something. */
  text: string;
  /** Where a tooltip points. */
  px: number;
  py: number;
  /** SVG path data outlining the item, to highlight it. */
  outline: string;
  /** What `value` measures, when it differs from the mark's `measure` (items of several marks). */
  measure?: string;
  /** The item's data by field, where it has several values (a 3D point): numbers, times in epoch ms, and categories. */
  values?: Readonly<Record<string, number | string>>;
  /** The row of the mark's table the item is, for items that are one row. */
  row?: number;
  /** In a chart of several layers (a map's, a 3D box's), the index of the item's layer among them. */
  layer?: number;
  /** What a store channel's selection holds of the rows behind the item, while a binding highlights it. */
  coverage?: InspectedCoverage | undefined;
  /**
   * Not painted, though the pointer reads it: a tree's node above the
   * level its colors name, or one filled with no opacity. SVG titles give
   * it no target (render/layout-targets.ts).
   */
  unpainted?: true;
}

/**
 * What an item paints (`LayoutResult.paints`): path data, filled, or only
 * stroked, and the width of its stroke (its ring's, for a filled shape).
 */
export interface ItemPaint {
  /** Its place in reading order. */
  readonly index: number;
  readonly d: string;
  readonly filled: boolean;
  readonly width: number;
  /** The geometry this paint follows, for layered or highlighted maps. */
  readonly after?: Geometry;
  /** Inner rings are holes, as the map draws them. */
  readonly evenodd?: true;
  /** Borders meet with round joins, as map regions do. */
  readonly round?: true;
}

/**
 * A layout mark's item as a frame drew it (`Chart.getItems`, custom marks'
 * `items`, and marks placed by items): continuous CSS pixels, before any
 * rounding to device pixels.
 */
export interface ItemInfo {
  /** Its item key, as events name it. */
  readonly key: string;
  /**
   * Its names from the top: a tree node's path, drilled or not (empty for
   * "All"), a slice's or a stage's category (null: the missing
   * category's, where kept).
   */
  readonly names: readonly (string | null)[];
  readonly label: string;
  /** The value drawn (its share's measure). */
  readonly value: number;
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /**
   * Sectors (pies, sunbursts): center, the ring's radii before gaps, and
   * angles in radians clockwise from 12 o'clock.
   */
  readonly sector?: {
    readonly cx: number;
    readonly cy: number;
    readonly innerRadius: number;
    readonly outerRadius: number;
    readonly startAngle: number;
    readonly endAngle: number;
  };
  /** Trees: its depth below the drill root (1 for the root's children). */
  readonly depth?: number;
  /** Trees: its parent's key; undefined for "All", and for the top level where it is not drawn. */
  readonly parent?: string | undefined;
}

/** Copies of `items`, which hand the engine's own items out (`getItems`, custom marks). */
export function copiesOf(items: readonly ItemInfo[]): ItemInfo[] {
  return items.map(({ box, sector, names, ...item }) => ({
    ...item,
    names: [...names],
    box: { ...box },
    ...(sector && { sector: { ...sector } }),
  }));
}

/**
 * A layout mark's items as a panel drew them, for marks placed by them:
 * all of them, and the one named `names` from the top, if it is drawn.
 */
export interface DrawnItems {
  readonly all: readonly ItemInfo[];
  named(names: readonly (string | null)[]): ItemInfo | undefined;
}

/**
 * Counts rows as they are found for an item, before they are kept: it may
 * throw, so that no more are read (an export's allowance).
 */
export type HoldRows = (count: number) => void;

/** What a layout mark drew in one scene. */
export interface LayoutResult {
  geometry: Geometry[];
  /**
   * Its items as drawn, in reading order (those without room left out),
   * made on the first call and the same array after; given by marks that
   * publish their items' geometry (`LayoutMark.publishes`). The engine's
   * own: what hands them out copies them.
   */
  items?(): readonly ItemInfo[];
  /** The item under a pixel, among the layers `accept` takes when given. */
  itemAt(px: number, py: number, accept?: (layer: number) => boolean): LayoutItem | undefined;
  /**
   * How many items the keyboard visits. Items are made when asked for, so
   * charts of many items do not build them all.
   */
  readonly count: number;
  /** The item at a place in reading order, from 0 to `count` - 1. */
  item(index: number): LayoutItem;
  /** The place in reading order of the item keyed `key`; -1 when it was not drawn. */
  indexOf(key: string): number;
  /**
   * For marks whose items publish no geometry (`items`): what the item at
   * a place in reading order is (a node, link, map point, or region, or a
   * gauge's or radar's value; none for 3D marks, whose type says it), and
   * the box it is drawn in, as far as the room shows it; undefined where
   * it shows none. SVG exports' items read it (render/items.ts), giving
   * what they show of a box (`shown`), which a 3D box needs.
   */
  itemBounds?(
    index: number,
    shown?: (box: Readonly<Rect>) => Rect | undefined,
  ): { kind?: "node" | "link" | "point" | "shape" | "value"; box: Rect } | undefined;
  /**
   * For marks whose outlines differ from what their items paint (a
   * network's wider pointer reach, a map's clipped outline): what each item paints, in
   * the order picking stacks them, the later over the earlier. SVG titles
   * take the pointer there (render/titles.ts).
   */
  paints?(): Iterable<ItemPaint>;
  /**
   * A sentence or two describing what was drawn, for screen readers; what
   * the mark left out, the chart says after it (`omissions`).
   */
  summary(): string;
  /**
   * What the mark left out of the rows it laid out (model/omissions.ts);
   * for a mark drawing several of the chart's marks as one (a map's
   * layers), what layer `layer` (its place among them) left out. Undefined,
   * or undefined for a layer, where it counts none of it.
   */
  omissions?(layer?: number): readonly Omission[] | undefined;
  /**
   * The rows of `table` the item keyed `key` stands for (a region's row, a
   * node's subtree's rows), for row selection; undefined when it stands for
   * none of `table`'s rows. `hold` counts them as they are read.
   */
  rowsOf?(key: string, table: Table, hold?: HoldRows): ArrayLike<number> | undefined;
  /**
   * Whether the item keyed `key` stands for rows of `table`, as `rowsOf`
   * gives them (or, for a sector leaving a drill's frames, the layout
   * before's), found without reading them: for the pointer's cursor as it
   * moves. Where missing, `rowsOf` is asked.
   */
  holdsRows?(key: string, table: Table): boolean;
  /**
   * Exactly the rows of `table` the item keyed `key` stands for, as a
   * condition on its fields, where what the item groups by (`groupsOf`)
   * does not say it alone: a slice leaves out rows of no positive value, a
   * Sankey node holds the links drawn into and out of it. Null where no
   * condition says it; undefined where the groups do.
   */
  conditionOf?(key: string, table: Table): Expression | null | undefined;
  /**
   * The one row of `table` the item keyed `key` stands for, for items that
   * sum rows (a slice of one row), whose tooltips show its fields; undefined
   * for none or several. With `field`, a row whose value of it all of the
   * item's rows share, which a part of that field writes; undefined where
   * they differ. Inspections read it on every pointer move, so it is worked
   * out once for every item (see `SoleRows`), not per read.
   */
  soleRow?(key: string, table: Table, field?: string): number | undefined;
  /**
   * The rows of `table` whose items lie inside `polygon` (pixels), where
   * `shows` (pixels not under an inset) says the panel draws, as a lasso
   * selects them; undefined when the mark draws none of its rows.
   */
  lassoed?(
    polygon: readonly (readonly [number, number])[],
    table: Table,
    shows: (px: number, py: number) => boolean,
  ): number[] | undefined;
  /**
   * A map's or network's plane as drawn: scales from its units to pixels across the
   * room, the zoom (the scale drawn over the fitted layout's), and what a
   * viewport would show (`LayoutFrame.viewport`), drawn or not.
   */
  plane?:
    | {
        x: PositionScale;
        y: PositionScale;
        zoom: number;
        /** A street map can zoom out from the opening fit to one whole world. */
        minZoom?: number;
        view(viewport: Viewport | undefined): PlaneView;
      }
    | undefined;
  /**
   * A map's street map as the panel shows it (`MapBase`): what a mounted
   * chart plans its tiles from (geo/tiles.ts). Exports draw none.
   */
  basemap?: MapBase | undefined;
  /** A tree's drill root, the path to it, and its breadcrumbs, in charts that drill or are drilled. */
  drill?: Drill | undefined;
  /** For a network: what moving its nodes needs. */
  moves?: NodeMoves | undefined;
  /** Whether layout work remains, which later frames do (see `LayoutFrame.clock`). */
  pending?: boolean | undefined;
  /**
   * Builds what picking needs ahead of the first pick (a network's hit
   * grids), a step at a time while `more` says there is time: what a
   * chart does in idle time once its layout is done. Whether work is left;
   * a pick that needs what is not built yet builds it at once.
   */
  prepare?(more: () => boolean): boolean;
}

/** A mark that lays out its own geometry in a panel; internal, as `Mark` is. */
export interface LayoutMark extends ChartMark {
  /** Tells layout marks from marks along axes. */
  readonly layout: true;
  /** Takes over what `last` worked out of its data, as `Mark.inherit` does. */
  inherit?(last: LayoutMark): void;
  readonly dataOptions?: (mark: ChartMark) => object;
  /**
   * For a mark joining the chart's layers, made again whenever its options
   * change: takes over what the one its panel had before, `last`, keeps for
   * drawing them, where their layers are the same marks.
   */
  resume?(last: LayoutMark): void;
  /** What the item keyed `key` groups by on the mark's table, as `Mark.groupsOf` says. */
  groupsOf?(key: string): readonly ProvenanceGroup[] | undefined;
  /**
   * What charts keep of what their layout marks drew, and check charts of
   * layout marks with: every layout mark gives the same class, through which
   * charts reach it, so that charts without layout marks do not load it.
   */
  readonly views: typeof ItemViews;
  readonly table: Table | undefined;
  /**
   * Whether what it draws gives its items' geometry (`LayoutResult.items`),
   * which `Chart.getItems`, custom marks, and marks placed by items read.
   */
  readonly publishes?: true;
  /** Tables the mark reads besides `table`, such as a network's nodes; charts follow their changes too. */
  readonly otherTables?: readonly Table[];
  /** What the values are, for tooltip headers: the value field, or "Count". */
  readonly measure: string;
  /** The field `measure` names, where it is one: what the chart's field displays label. */
  readonly measureField?: string | undefined;
  /**
   * What the mark's items stand for, for their colors, legend entries, and
   * visibility (see `Mark.identity`): a pie's slices, its category field's
   * values.
   */
  readonly identity?: ItemSources | undefined;
  /**
   * Fields of its table whose values color its items without standing for
   * them (a Sankey diagram's sources and targets): a declared color scale
   * reads them, in order, so names outside its map keep their places.
   */
  readonly colorFields?: readonly string[] | undefined;
  /**
   * Entries for the legend, which toggles items by key; `id` as in
   * `LayoutFrame`. `features` are the chart's compiled ones, whose field
   * displays may keep a missing category as an item (see `keepsMissing`).
   */
  legend(
    id: string | number,
    color: (key: string) => string,
    theme: Theme,
    paint: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[];
  /**
   * Legends of color scales and size keys, for marks encoding values that
   * way, titled and written as the chart's field displays (`fields`) do.
   */
  legends?(
    theme: Theme,
    locale: string | undefined,
    paint: PaintReader,
    fields?: ChartFields,
  ): LegendPart[];
  /** The scales of its that guides may name, as `Mark.legendScales` (a map's color ramp). */
  readonly legendScales?: readonly LegendScale[];
  draw(frame: LayoutFrame): LayoutResult;
  /**
   * Which of its table's rows the legend hides with their items (a slice's,
   * a series'), keyed `[id, value]`, where any: rows no facet panel holds
   * are counted as left out only when shown (model/omissions.ts).
   */
  hides?(
    hidden: ReadonlySet<string>,
    id: MarkKey,
    features?: Pick<CompiledFeatures, "fields">,
  ): ((row: number) => boolean) | undefined;
  /**
   * Marks that can share a chart (maps' layers) give the one mark that draws
   * a chart's layout marks together, with the chart's options (a map's
   * projection): the chart's marks at `indices` (all of them by default), in
   * the subplot `panel` names; it throws for marks it cannot draw with.
   */
  join?(
    marks: readonly LayoutMark[],
    config: ChartConfig,
    indices?: readonly number[],
    panel?: string,
  ): LayoutMark;
  /**
   * For a mark drawing several of the chart's marks as one (a map's
   * layers): those marks, each splitting its own table's rows into facet
   * panels unless it repeats, and each one's index among the chart's marks.
   */
  readonly layers?: readonly LayoutMark[];
  readonly indices?: readonly number[];
  /**
   * Whether each of its items is one row of its table (map layers, 3D
   * points), named as rows are (model/items.ts) rather than by its key.
   */
  readonly rowItems?: boolean;
  /**
   * Whether a chart of the mark alone selects its rows (`rowSelection`):
   * what its items stand for (`LayoutResult.rowsOf`), and how it draws
   * them highlighted (`LayoutFrame.selected`).
   */
  readonly selects?: boolean;
  /** Bytes it keeps to follow a store selection's changes (see `Mark.selectionIndexes`). */
  selectionIndexes?(): number;
  /** What counts them against a binding's budget (see `Mark.summaryBudget`). */
  readonly summaryBudget?: SummaryBudget;
  /**
   * What `interaction` may turn on in a chart of the mark alone, which
   * refuses the rest: "zoom" for `zoom: true`, "plane" for that or "xy"
   * (a map's or network's plane), "lasso" for a lasso brush, and "drag" for `drag`.
   */
  readonly interactions?: readonly ("zoom" | "plane" | "lasso" | "drag")[];
  /**
   * What a chart of the mark loads for `interaction` (the chart's, or a
   * subplot's own over it) to navigate it by pointer and keyboard (see
   * dom/controls.ts); none when the settings turn nothing on.
   */
  controls?(interaction: InteractionConfig | undefined): LayoutControls | undefined;
  /**
   * 3D charts, whose camera the pointer and keyboard turn: the camera `spec`
   * describes, its settings left out taken from `base` (by default the
   * default camera's). Throws for settings out of range.
   */
  camera?(spec: CameraSpec | undefined, base?: Camera): Camera;
}

/**
 * The controls a layout mark's chart loads (see `LayoutMark.controls`):
 * which ones, by the module the browser runtime loads for them
 * (dom/layout-controls.ts), and what their keys do.
 */
export interface LayoutControls {
  /** "layout" draws the frames a network's layout takes, for a chart without other controls. */
  kind: "orbit" | "map" | "drill" | "drag" | "layout";
  /** For the chart's description: what keys do beyond reading items, sentences each once in the chart. */
  hints?(say: Say): string[];
}

/**
 * Rows of a positive, finite `field`, which alone slices and flows of a
 * value count, as a group: from the least positive number up to the
 * largest. None without a field.
 */
export function positive(field: string | undefined): ProvenanceGroup[] {
  return field === undefined
    ? []
    : [{ field, from: Number.MIN_VALUE, to: Number.MAX_VALUE, closed: true }];
}

/**
 * The rows of `table` whose `field` value the legend hides, as items keyed
 * `[id, value]` (`LayoutMark.hides`); undefined where it hides none.
 */
export function hiddenBy(
  table: Table,
  field: string,
  hidden: ReadonlySet<string>,
  id: MarkKey,
  keep: boolean,
): ((row: number) => boolean) | undefined {
  const { codes, dictionary } = table.categories(field as never);
  const hides = dictionary.map((value) => hidden.has(JSON.stringify([id, value])));
  // Rows missing a category, with the item of their own where kept (keyed by null).
  const none = keep && hidden.has(JSON.stringify([id, null]));
  return hides.includes(true) || none
    ? (row) => (codes[row]! < 0 ? none : hides[codes[row]!] === true)
    : undefined;
}

export function isLayoutMark(mark: object): mark is LayoutMark {
  return (mark as Partial<LayoutMark>).layout === true;
}

/**
 * Whether layout mark `mark` (`id`, as `LayoutFrame.id`) is hidden whole
 * in `frame`, by its key `{"mark":id}` (marks/hidden.ts), with none of its
 * legend's items shown there unlike it (by a panel's own legend, as series
 * of a mark hidden whole may be): then it draws nothing (`drawnHidden`),
 * whatever it draws besides items.
 */
export function hiddenWhole(
  mark: LayoutMark,
  id: MarkKey,
  frame: Pick<LayoutFrame, "hidden" | "color" | "theme" | "paint" | "features">,
): boolean {
  const { hidden } = frame;
  if (!hidden.has(markKey(id))) return false;
  return mark
    .legend(id, frame.color, frame.theme, frame.paint, frame.features)
    .every(({ key }) => hidden.has(key));
}

/** What a layout mark with nothing to draw gives: no geometry, no items, and a sentence saying why. */
export function drawnEmpty(why: string): LayoutResult {
  return {
    geometry: [],
    itemAt: () => undefined,
    count: 0,
    item: () => {
      throw new RangeError("a mark that draws nothing has no items");
    },
    indexOf: () => -1,
    summary: () => why,
  };
}

/**
 * What a layout mark hidden whole draws of `laid`, its layout where it is
 * laid out still: no geometry and no items, but what it laid out (a
 * plane's view, a tree's drill, a network's moves and pending work), so
 * that showing it again draws it as it was. Its summary says it is hidden.
 */
export function drawnHidden(
  say: Say,
  laid: Pick<LayoutResult, "plane" | "basemap" | "drill" | "moves" | "pending"> = {},
): LayoutResult {
  const { plane, basemap, drill, moves, pending } = laid;
  return {
    ...drawnEmpty(say("markHidden", "Hidden.")),
    // What a mark hidden whole would leave out is not counted: hiding it is a choice.
    omissions: () => [],
    plane,
    // A map of hidden layers still has its streets.
    basemap,
    drill,
    moves,
    pending,
  };
}

/**
 * What a layout mark works out from rows of its table (a pie's sums), kept
 * while the table is unchanged: for all rows, and for each list of rows a
 * frame gives (each facet panel's, which charts keep while the table and
 * the panels are unchanged), dropped with the list.
 */
export class RowsCache<T> {
  #all: { version: number; value: T } | undefined;
  readonly #some = new WeakMap<Uint32Array, { version: number; value: T }>();

  /** The value for `rows` of `table`, or all its rows, from `compute` unless kept. */
  get(table: Table, rows: Uint32Array | undefined, compute: () => T): T {
    const kept = rows ? this.#some.get(rows) : this.#all;
    if (kept?.version === table.version) return kept.value;
    const entry = { version: table.version, value: compute() };
    if (rows) this.#some.set(rows, entry);
    else this.#all = entry;
    return entry.value;
  }
}

/** No row, and several rows, in `SoleRows`. */
const NO_ROW = -1;
const SEVERAL = -2;

/**
 * The one row each of a layout mark's items (a category, a link, a node)
 * stands for, or one whose value of a field all of its rows share, worked
 * out for every item in one pass over `table`'s rows when first asked, of
 * a row and of each field: hovering then reads a number.
 */
export class SoleRows {
  readonly #items: number;
  readonly #table: Table;
  readonly #fill: (add: (item: number, row: number) => void, rows: Int32Array) => void;
  readonly #of = new Map<string | undefined, Int32Array>();

  /**
   * `fill` adds each item's rows, among `items` items. It may add what an
   * item was found to stand for (`rows`) to another, as a node passes its
   * children's on.
   */
  constructor(
    items: number,
    table: Table,
    fill: (add: (item: number, row: number) => void, rows: Int32Array) => void,
  ) {
    this.#items = items;
    this.#table = table;
    this.#fill = fill;
  }

  /**
   * The one row `item` stands for, undefined for none or several; with
   * `field`, a row holding the value of it that all of `item`'s rows do (or
   * missing it as they all do), undefined where they differ.
   */
  of(item: number, field?: string): number | undefined {
    let rows = this.#of.get(field);
    if (!rows) {
      const table = this.#table;
      const found = new Int32Array(this.#items).fill(NO_ROW);
      const values =
        field === undefined
          ? undefined
          : table.kind(field) === "category"
            ? table.categories(field).codes
            : table.numbers(field);
      this.#fill((item, row) => {
        const held = found[item]!;
        if (held === NO_ROW) found[item] = row;
        else if (held !== row && row !== NO_ROW && !alike(values?.[held], values?.[row]))
          found[item] = SEVERAL;
      }, found);
      rows = found;
      this.#of.set(field, rows);
    }
    const row = rows[item];
    return row !== undefined && row >= 0 ? row : undefined;
  }
}

/** Whether two rows' values are one, both missing (NaN) among them; places no row has hold none. */
const alike = (a: number | undefined, b: number | undefined): boolean =>
  a !== undefined && (a === b || (Number.isNaN(a) && Number.isNaN(b)));

/**
 * What a layout mark works out from a selection of its table's rows (a
 * pie's selected sums), kept while the selection's membership and the rows
 * it is of are the same: those a frame gives (or a view of them), or every
 * row. Memberships are made again whenever the selection or the table
 * changes, and take what was kept with them.
 */
export class SelectionCache<T> {
  readonly #kept = new WeakMap<Uint8Array, { all?: T; some: WeakMap<object, T> }>();

  /** The value for the rows `selected` holds of `rows`, or of every row, from `compute` unless kept. */
  get(selected: Uint8Array, rows: object | undefined, compute: () => T): T {
    let kept = this.#kept.get(selected);
    if (!kept) {
      kept = { some: new WeakMap() };
      this.#kept.set(selected, kept);
    }
    const known = rows ? kept.some.get(rows) : kept.all;
    if (known !== undefined) return known;
    const value = compute();
    if (rows) kept.some.set(rows, value);
    else kept.all = value;
    return value;
  }
}

/** What a highlighted selection holds of a layout mark's items: rows selected, all rows, and the selected rows' value. */
export interface HeldItems {
  rows: Float64Array;
  sums: Float64Array;
  of: Float64Array;
  /**
   * Whether `sums` measure what the selection holds of the field the mark
   * sums, which items then say: not for a table reached through lineage
   * whose field is a mean, say, of which no selected part can be drawn.
   */
  measured: boolean;
  /** The store channel whose selection it is, which inspected items name. */
  channel?: string | undefined;
}

/**
 * What an item's held rows say for inspection (`LayoutItem.coverage`): its
 * selected rows of all of them, and what the selected ones measure of the
 * mark's field; undefined without a store channel's selection.
 */
export function heldCoverage(
  held: Pick<HeldItems, "channel" | "measured"> | undefined,
  rows: number,
  of: number,
  measure: { field: string; held: number; of: number } | undefined,
): InspectedCoverage | undefined {
  if (held?.channel === undefined) return undefined;
  const state = rows === 0 ? "none" : rows >= of ? "all" : "partial";
  return {
    selected: rows,
    total: of,
    state,
    ...(measure &&
      held.measured && {
        measure: { field: measure.field, selected: measure.held, total: measure.of },
      }),
    channel: held.channel,
  };
}

/** Held counts of `size` items, none yet, of a mark summing `field` (see `HeldItems.measured`). */
export function heldItems(
  size: number,
  covered: RowsCoverage | undefined,
  field: string | undefined,
  channel = covered?.channel,
): HeldItems {
  return {
    rows: new Float64Array(size),
    sums: new Float64Array(size),
    of: new Float64Array(size),
    measured: !covered || covered.measured(field),
    channel,
  };
}

/**
 * Adds row `row` of value `value` to item `item` of `held`: of the rows a
 * selection of the mark's table holds (`selected`), or for a table a
 * binding reaches through lineage (`covered`), the rows behind it and the
 * selected part of `field`'s value, none where no part can be drawn (a
 * mean some of whose rows are selected), so that its item says how many
 * of its rows are selected but draws no selected share of them.
 */
export function holdRow(
  held: HeldItems,
  item: number,
  row: number,
  value: number,
  selected: Uint8Array,
  covered: RowsCoverage | undefined,
  field: string | undefined,
): void {
  if (!covered) {
    held.of[item]!++;
    if (selected[row] !== 1) return;
    held.rows[item]!++;
    held.sums[item]! += value;
    return;
  }
  held.of[item]! += covered.total(row, field);
  held.rows[item]! += covered.selected(row, field);
  const part = covered.part(row, field);
  // A count of rows (no field) weighs each row as its value does.
  held.sums[item]! +=
    part === undefined ? 0 : field === undefined ? part * value : Math.max(0, part);
}

/**
 * The text a layout mark's item adds for what a highlighted selection holds
 * of it: "; 3 of 12 rows selected", with what they measure when the mark
 * sums a field ("; 3 of 12 rows selected, revenue 80 of 100").
 */
export function heldText(
  rows: number,
  of: number,
  measure: { field: string; held: number; of: number } | undefined,
  format: (value: number) => string,
  amount = format,
): string {
  const text = `; ${format(rows)} of ${format(of)} ${of === 1 ? "row" : "rows"} selected`;
  return measure
    ? `${text}, ${measure.field} ${amount(measure.held)} of ${amount(measure.of)}`
    : text;
}

/**
 * The row view a mark shows the rows of, if it shows a view's rows rather
 * than its table's: what a chart follows besides `tablesOf`.
 */
export function viewOf(mark: ChartMark): RowView | undefined {
  return "view" in mark ? (mark as Mark).view : undefined;
}

/**
 * Every table a mark reads, which charts redraw on changes to, and which
 * framework adapters compare to tell whether a rebuilt mark is the same.
 */
export function tablesOf(mark: ChartMark): Table[] {
  const { table } = mark as Mark | LayoutMark;
  const tables = table ? [table] : [];
  if (isLayoutMark(mark) && mark.otherTables) tables.push(...mark.otherTables);
  return tables;
}
