// The items an SVG export drew (`report: "items"`): each bar, point, line
// or area observation, sector, node, cell, box, candle, segment, and other
// thing a click can name in the scene the SVG writes, with what a click on
// it carries (its key, its series' key and reference, the rows it stands
// for) and its box. Read from the drawn-mark records picking reads
// (marks/drawn.ts), and named by the code that names what a click picks
// (marks/drawn-parts.ts and the marks' own lookups, model/items.ts,
// model/provenance.ts), never from the SVG. It comes with static SVG export,
// and never with a mounted chart.

import type { Table } from "../data/table.ts";
import type { Box } from "../dom/events.ts";
import type { CandlestickMark } from "../marks/candlestick.ts";
import type { ContourMark } from "../marks/contour.ts";
import {
  type DrawnMark,
  type DrawnPart,
  type DrawnRow,
  madeIn,
  type PickedItem,
  rowsOfDrawn,
} from "../marks/drawn.ts";
import { ascends, type PartOf, type PartReader, partReader } from "../marks/drawn-parts.ts";
import type { HeatmapMark } from "../marks/heatmap.ts";
import type { HexbinMark } from "../marks/hexbin.ts";
import type { Histogram2DMark } from "../marks/histogram2d.ts";
import { layerRuns } from "../marks/layer-runs.ts";
import type { HoldRows, LayoutItem } from "../marks/layout-mark.ts";
import {
  candlesMerge,
  type Distribution,
  groupNames,
  type Lookups,
  lookups,
} from "../marks/lookups.ts";
import { type Frame, type Mark, referenceOf } from "../marks/mark.ts";
import { placeAt, rowOf, type Series, visibleRange } from "../marks/series.ts";
import { cut, type Edges, edgesOf, union, within } from "../marks/shapes.ts";
import { groupKey, type ItemResolver, itemResolver } from "../model/items.ts";
import type { ChartModel } from "../model/model.ts";
import { eachNamed, type Test, testsOf } from "../model/named-rows.ts";
import { inPanel, pointRowsOf } from "../model/point-rows.ts";
import { itemPositions } from "../model/provenance.ts";
import {
  clipOf,
  type Geometry,
  type LineGeometry,
  type Panel,
  type PointGeometry,
  type PolygonGeometry,
  plotCuts,
  type Rect,
  type RectGeometry,
  type Scene,
  type ShapesGeometry,
} from "../scene/scene.ts";
import type { SeriesReference } from "../spec/state.ts";
import { drawnContours, ringHolds } from "./cell-targets.ts";
import { diskShown, eachShown, polygonShown, shapeShown, shownOf } from "./item-boxes.ts";

/** What a drawn item is. */
export type DrawnItemKind =
  | "bar"
  | "point"
  | "shape"
  | "observation"
  | "sector"
  | "stage"
  | "cell"
  | "bin"
  | "hexagon"
  | "node"
  | "link"
  | "box"
  | "violin"
  | "candle"
  | "interval"
  | "rug"
  | "segment"
  | "contour"
  | "merge"
  | "value";

/**
 * One item an export drew, as a click on it would name it. Items are
 * listed by panel, then by mark: its shapes then by series and position in
 * it; sectors, nodes, cells, and lines' observations as the mark reads them.
 */
export interface DrawnItem {
  /** The mark's index in the chart's `marks`, and its `id` where it has one. */
  readonly mark: number;
  readonly markId?: string;
  /** The panel it is drawn in ("" in a chart of one panel). */
  readonly panel: string;
  readonly kind: DrawnItemKind;
  /** Its item key, as a click's `target.item` carries it; null for marks with `pick: false`, which clicks pass through. */
  readonly key: string | null;
  /** Its series' key, as a click's `target.series` carries it, for items of a series. */
  readonly seriesKey?: string;
  /** Its series as references name it (`Chart.referenceOf("series", seriesKey)`), for marks with an `id`. */
  readonly series?: SeriesReference;
  /** The row it draws, or the one a layout's item stands for, where there is one: its position in its mark's table. */
  readonly row?: number;
  /** Which of its mark's tables `rows` are of: its table, or a network's nodes. */
  readonly rowTable: "data" | "nodes";
  /**
   * The rows it stands for, as a click on it gives them: positions in
   * that table at export time, ascending (its row; every row sharing its
   * `itemKey` value, or its bar's position in its series; a bin's, cell's,
   * box's, violin's, sector's, or node's rows).
   */
  readonly rows: readonly number[];
  /**
   * Where it is drawn, in the SVG's viewBox units, as far as its clip and
   * any inset over it show it; a line's or area's observation, its point.
   */
  readonly box: Box;
}

/** Why a drawn mark has no item list in this panel. */
export type UnlistedMarkReason =
  | "crowded"
  | "pixel-sampled"
  | "gpu-points"
  | "budget-exceeded"
  | "unsupported-element";

/** A mark drawn in a panel whose items the export cannot list. */
export interface UnlistedMark {
  readonly panel: string;
  readonly mark: number;
  readonly markId?: string;
  readonly type: string;
  readonly reason: UnlistedMarkReason;
}

/** The items listed and the panel/marks left unlisted. */
export interface ItemAccount {
  readonly items: readonly DrawnItem[];
  readonly unlisted: readonly UnlistedMark[];
}

/** How many items, and rows of items, an export lists at most. */
export interface ItemBudget {
  readonly items: number;
  readonly rows: number;
}

/** What `report: "items"` lists at most: as many items as native titles go on, and rows. */
export const ITEM_BUDGET: ItemBudget = { items: 5000, rows: 50_000 };

/**
 * The kind of item each mark type draws. Custom marks draw shapes; Sankey
 * diagrams, networks, maps, radars, and gauges say each item's kind
 * themselves (`LayoutResult.itemBounds`).
 */
const KINDS: Readonly<Record<string, DrawnItemKind>> = {
  bar: "bar",
  waterfall: "bar",
  point: "point",
  line: "observation",
  area: "observation",
  pie: "sector",
  funnel: "stage",
  treemap: "node",
  sunburst: "node",
  tree: "node",
  heatmap: "cell",
  histogram: "bin",
  hexbin: "hexagon",
  boxplot: "box",
  boxen: "box",
  violin: "violin",
  candlestick: "candle",
  errorbar: "interval",
  rug: "rug",
  segment: "segment",
  contour: "contour",
  dendrogram: "merge",
  point3d: "point",
  line3d: "observation",
  surface: "observation",
};

/** Annotations, which explain the data rather than hold it: they draw no items. */
const ANNOTATIONS: ReadonlySet<string> = /* @__PURE__ */ new Set(["rule", "region", "text"]);

/** What an item is a part of: a row (a series' observation), or a group (an aggregate, a layout item). */
type ItemPart = Exclude<DrawnPart, { kind: "trace" }>;

/** A mark as one panel drew it: of layers drawn as one (a map's, a 3D box's), each, sharing their record. */
interface MarkDrawn {
  readonly mark: Mark;
  readonly index: number;
  readonly drawn: DrawnMark;
  /** Of a layout drawing several layers, which of its items are the mark's: from the first up to the second. */
  readonly range?: readonly [from: number, to: number] | undefined;
}

/** An item found, its key and rows not yet read. */
interface Found {
  readonly kind: DrawnItemKind;
  readonly part: ItemPart;
  readonly box: Box;
}

/** Takes an item a mark drew, of the mark's kind unless given one. */
type Add = (part: ItemPart, box: Box, kind?: DrawnItemKind) => void;

/** What draws an item, while a mark's primitives are read: where it is in its series, and what shows of it. */
interface Owner {
  position: number;
  /** What it is, where its primitives say so; those recording rows (`drawingRows`) say only which. */
  readonly part: ItemPart | undefined;
  box: Box;
}

/** Thrown to stop reading a mark once its items, or their rows, pass what is left of the budget. */
class PastBudget extends Error {}

/**
 * What `scene`, the last `model` drew, holds, item by item (see
 * `DrawnItem`), and the marks it cannot list. Each mark is listed whole in a panel or not at all:
 * one that does not fit in what those before it left of `budget` spends
 * nothing.
 */
export function drawnItems(
  model: ChartModel,
  scene: Scene,
  budget: ItemBudget = ITEM_BUDGET,
): ItemAccount {
  const reader = new ItemReader(model, scene);
  const items: DrawnItem[] = [];
  const unlisted: UnlistedMark[] = [];
  let left = budget;
  for (const entry of marksDrawn(model)) {
    const { mark, index, drawn } = entry;
    const reason = unlistedReason(mark, drawn);
    const listed = reason ? undefined : reader.read(entry, left);
    if (listed) {
      items.push(...listed);
      const rows = listed.reduce((count, item) => count + item.rows.length, 0);
      left = { items: left.items - listed.length, rows: left.rows - rows };
      continue;
    }
    const { id, type } = mark.spec;
    unlisted.push({
      panel: drawn.panel,
      mark: index,
      ...(id !== undefined && { markId: id }),
      type,
      reason: reason ?? "budget-exceeded",
    });
  }
  return { items, unlisted };
}

/** The marks holding data the last scene drew, by panel, then in the marks' order. */
function marksDrawn(model: ChartModel): MarkDrawn[] {
  const marks = model.config.marks as readonly Mark[];
  const out: MarkDrawn[] = [];
  for (const drawn of model.drawnMarks()) {
    if (drawn.geometry.length === 0) continue;
    const add = (index: number, range?: MarkDrawn["range"]) => {
      const mark = marks[index];
      if (mark && !ANNOTATIONS.has(mark.spec.type)) out.push({ mark, index, drawn, range });
    };
    const { mark: key, layout } = drawn;
    const { layers, indices } = drawn.layoutMark ?? {};
    if (layers && layout) {
      for (const { layer = 0, start, end } of layerRuns(layout))
        add(indices![layer]!, [start, end]);
    } else add(typeof key === "number" ? key : marks.findIndex(({ spec }) => spec.id === key));
  }
  const panels = new Map(model.allPanels().map(({ key }, i) => [key, i]));
  const place = ({ drawn, index }: MarkDrawn) =>
    (panels.get(drawn.panel) ?? 0) * marks.length + index;
  return out.sort((a, b) => place(a) - place(b));
}

/** Why a mark's items cannot be listed as `drawn`, before any is read; undefined where they can. */
function unlistedReason(mark: Mark, drawn: DrawnMark): UnlistedMarkReason | undefined {
  const { type } = mark.spec;
  const element = (mark.spec as { element?: string }).element;
  if (element !== undefined && element !== "bars") return "unsupported-element";
  if (type === "point" && (mark.spec as { sampling?: string }).sampling === "pixel")
    return "pixel-sampled";
  // Columns of pixels standing for several candles, each a shape of its own.
  if (type === "candlestick") {
    const [candles, frame] = [mark as unknown as CandlestickMark, drawn.frame!];
    if (drawn.series.some((s) => !frame.hidden.has(s.key) && candlesMerge(candles, s, frame)))
      return "crowded";
  }
  for (const geometry of drawn.geometry) {
    if (geometry.kind === "point" && (geometry as PointGeometry).cloud) return "gpu-points";
    // A column has no per-row geometry: picking distinguishes its rows by
    // where within it the pointer lands, unlike a cell's aggregate identity.
    if (
      type === "bar" &&
      geometry.kind === "rect" &&
      (geometry as RectGeometry).count > 0 &&
      !rowsOfDrawn(madeIn(geometry, 0)[0])
    )
      return "crowded";
  }
  return undefined;
}

/** Reads the items marks drew, as clicks name them. */
class ItemReader {
  readonly #model: ChartModel;
  readonly #marks: readonly Mark[];
  readonly #reader: PartReader;
  readonly #lookups: Lookups;
  readonly #resolver: ItemResolver;
  /** The scene's panels, by key, and the whole of it, which the SVG shows. */
  readonly #panels: ReadonlyMap<string, Panel>;
  readonly #view: Readonly<Rect>;

  constructor(model: ChartModel, scene: Scene) {
    this.#model = model;
    this.#panels = new Map(scene.panels.map((panel) => [panel.key, panel]));
    this.#view = { x: 0, y: 0, width: scene.width, height: scene.height };
    this.#marks = model.config.marks as readonly Mark[];
    const kit = { rowOf, placeAt };
    this.#reader = partReader(kit);
    this.#lookups = lookups(kit);
    this.#resolver = itemResolver(this.#marks.map((mark, i) => ({ mark, key: mark.spec.id ?? i })));
  }

  /** The items of a mark in a panel, as drawn; undefined once they, or their rows, pass `left`. */
  read(entry: MarkDrawn, left: ItemBudget): DrawnItem[] | undefined {
    const found: Found[] = [];
    const add: Add = (part, box, kind = KINDS[entry.mark.spec.type] ?? "shape") => {
      if (found.length >= left.items) throw new PastBudget();
      found.push({ kind, part, box });
    };
    try {
      this.#find(entry, add, left.items);
      return this.#named(entry, found, left.rows);
    } catch (error) {
      if (error instanceof PastBudget) return undefined;
      throw error;
    }
  }

  /**
   * Hands `add` each item a mark drew, at most `room`, read by the first of
   * these it has: its layout's items; its series' observations; for a
   * custom mark whose shapes stand for no rows, its series' points; its
   * lookup, asked for each cell it drew; else its geometry, by what each
   * primitive draws.
   */
  #find(entry: MarkDrawn, add: Add, room: number): void {
    const { mark, drawn } = entry;
    const { frame, layout, series } = drawn;
    const clips = this.#clipsOf(drawn, drawn.geometry[0]!);
    if (layout) layoutItems(entry, clips, add);
    // A custom mark without a table names nothing a click carries.
    else if (!frame || !mark.table) return;
    else if (KINDS[mark.spec.type] === "observation")
      observationsOf(mark, frame, drawn, clips, this.#reader.partOf, add);
    else if (mark.outlines && !mark.outlines(drawn.geometry[0]!, 0))
      this.#points(entry, clips, add);
    else if (mark.spec.type === "contour") this.#contours(entry, frame, clips, add);
    else if (mark.tooltip === "cell")
      cellsOf(mark, frame, series, (at) => {
        const item = this.#picked(mark, drawn, at);
        const hexagons = mark.spec.type === "hexbin" && (mark as unknown as HexbinMark);
        const box = hexagons
          ? polygonShown(hexagons.corners(at.series, at.position, frame), clips)
          : item && shownOf(edges(item.box), clips);
        if (item && box) add(item.part, box);
      });
    else this.#owners(entry, frame, add, room);
  }

  /**
   * The rectangles of the SVG a mark's drawing of `geometry` shows in, as
   * its clip paths cut it (render/svg.ts): its panel's plot, or for one not
   * cut to it, the whole, each without the insets drawn over the panel.
   */
  #clipsOf({ panel: key }: DrawnMark, geometry: Geometry): Rect[] {
    const panel = this.#panels.get(key)!;
    const clips = clipOf(geometry) === "plot" ? plotCuts(panel) : (panel.keep ?? [this.#view]);
    return clips.flatMap((clip) => cut(clip, this.#view) ?? []);
  }

  /** A contour's regions or lines, those of a level sharing its key, as its geometry draws them. */
  #contours({ mark, drawn }: MarkDrawn, frame: Frame, clips: readonly Rect[], add: Add): void {
    const contour = mark as unknown as ContourMark;
    for (const geometry of drawn.geometry as readonly (LineGeometry | PolygonGeometry)[]) {
      const series = drawn.series.find(({ key }) => key === geometry.key)!;
      const half = geometry.strokeWidth / 2;
      drawnContours(contour, series, frame, geometry, ({ position, rings }) => {
        const [x0, y0, x1, y1] = edgesOf(rings[0]!);
        const box = shownOf([x0 - half, y0 - half, x1 + half, y1 + half], clips, (clip) =>
          contour.shown(rings, half, clip, ringHolds),
        );
        const item = box && this.#picked(mark, drawn, { series, position });
        if (item) add(item.part, box);
      });
    }
  }

  /** The series' points of a custom mark that drew shapes in no `item` calls, where clicks find them. */
  #points({ mark, drawn }: MarkDrawn, clips: readonly Rect[], add: Add): void {
    if ((drawn.geometry[0] as ShapesGeometry).shapes.length === 0) return;
    for (const series of drawn.series)
      for (let position = 0; position < series.length; position++) {
        const item = this.#picked(mark, drawn, { series, position });
        if (!item) continue;
        const { x, y, width } = item.box;
        const box = diskShown(x + width / 2, y + width / 2, width / 2, clips);
        if (box) add(item.part, box);
      }
  }

  /**
   * The items a mark's geometry draws, each once however many primitives
   * draw it (a candle's wick and body, a highlight's copies, the parts of a
   * bin), boxed by what the scene shows of them, in order of series, then
   * position. An item none of whose primitives show is none.
   */
  #owners({ mark, drawn }: MarkDrawn, frame: Frame, add: Add, room: number): void {
    const { partOf, seriesOf } = this.#reader;
    const segment = mark.spec.type === "segment";
    // By series, then by the row a primitive records, or its part's position.
    const owners = new Map<Series | undefined, Map<number, Owner>>();
    let count = 0;
    drawn.geometry.forEach((geometry, g) => {
      const clips = this.#clipsOf(drawn, geometry);
      // The rows its primitives record, where they do, of the series it draws.
      const [source] = madeIn(geometry, 0);
      const rows = rowsOfDrawn(source);
      const own = rows && seriesOf(drawn, source);
      const rowAt = (i: number) => rows?.[madeIn(geometry, i)[1]];
      const disk = (i: number): readonly [number, number, number] => {
        const { coords, radius, radii } = geometry as PointGeometry;
        const row = rowAt(i);
        // A mark's points as clicks place and reach them (a symbol's and outline's reach).
        return own && row !== undefined && mark.reach
          ? [...placed(mark, frame, own, row), mark.reach(row, own)]
          : [coords[i * 2]!, coords[i * 2 + 1]!, radii?.[i] ?? radius];
      };
      const shape = (i: number) => {
        const { shapes } = geometry as ShapesGeometry;
        return shapeShown(shapes[i]!, mark.outlines!(geometry, i)!, segment, clips);
      };
      eachShown(geometry, clips, disk, shape, (i, box) => {
        const row = rowAt(i);
        const part = row === undefined ? partOf(mark, drawn, g, i) : undefined;
        if (part?.kind === "trace" || (!part && row === undefined)) return;
        const at = part?.kind === "row" ? part.series : part?.point;
        const s = part ? at?.series : own;
        // A dendrogram's merge is a row of no series.
        const id = row ?? at?.position ?? (part?.kind === "row" ? part.position : -1);
        const owned = owners.get(s) ?? new Map<number, Owner>();
        owners.set(s, owned);
        const owner = owned.get(id);
        if (owner) owner.box = union(owner.box, box)!;
        else {
          if (++count > room) throw new PastBudget();
          owned.set(id, { position: id, part, box });
        }
      });
    });
    // Those of no series, then each series' as drawn.
    for (const s of [undefined, ...drawn.series]) {
      const owned = owners.get(s);
      if (!owned) continue;
      if (s) this.#place(s, owned);
      const ordered = [...owned].sort(([, a], [, b]) => a.position - b.position);
      for (const [row, { position, part, box }] of ordered) {
        const at = s && position >= 0 ? { series: s, position } : undefined;
        add(part ?? this.#recorded(mark, drawn, row, at), box);
      }
    }
  }

  /** Finds where in `s` the rows its primitives recorded are, -1 for those not in it. */
  #place(s: Series, owned: ReadonlyMap<number, Owner>): void {
    const { rows } = s;
    // Rows in an order of their own (a view's, a rug's) are read once for all.
    const inOrder = !rows || ascends(rows, s.length);
    for (const [row, owner] of owned)
      if (!owner.part) owner.position = inOrder ? this.#reader.positionOf(s, row) : -1;
    if (inOrder) return;
    for (let k = 0; k < s.length; k++) {
      const owner = owned.get(rows[k]!);
      if (owner && !owner.part) owner.position = k;
    }
  }

  /** What a primitive recording `row` draws: that row, or for marks drawing summaries, the group it is. */
  #recorded(mark: Mark, drawn: DrawnMark, row: number, at: DrawnRow | undefined): ItemPart {
    const kind = KINDS[mark.spec.type];
    if (!at || (kind !== "box" && kind !== "violin"))
      return { kind: "row", table: mark.table!, position: row, series: at };
    const { parts, names } = groupNames(mark as unknown as Distribution, at.series, row);
    return { kind: "group", key: groupKey(drawn.mark, parts, names), point: at };
  }

  /** The item a mark drew at a position, named as a click on it is: by the mark's own lookup, asked for it. */
  #picked(mark: Mark, drawn: DrawnMark, at: DrawnRow): PickedItem | undefined {
    const picked = mark.pickItem!(drawn, {
      x: 0,
      y: 0,
      slop: 0,
      lookups: this.#lookups,
      owner: { ...at, selected: false },
    });
    return picked?.fill ?? picked?.candidate;
  }

  /**
   * Items found, keyed and of their series as clicks on them name them
   * (dom/interaction.ts `#itemTarget`), with the rows a click on each
   * selects (`#provenanced`): at most `limit` in all, none read past it.
   */
  #named(entry: MarkDrawn, found: readonly Found[], limit: number): DrawnItem[] {
    const { mark, index, drawn } = entry;
    const model = this.#model;
    const { id, pick } = mark.spec;
    let read = 0;
    const hold = (count: number) => {
      read += count;
      if (read > limit) throw new PastBudget();
    };
    const keys = found.map(({ part }) =>
      part.kind === "group"
        ? part.key
        : this.#resolver.keyOfRow(id ?? index, { ...part, series: part.series?.series }),
    );
    // An aggregate's rows are its point's, read a series at a time.
    const positions = new Map<Series, number[]>();
    for (const { part } of found) {
      if (part.kind !== "group" || !part.point) continue;
      const { series, position } = part.point;
      const of = positions.get(series) ?? [];
      positions.set(series, of);
      of.push(position);
    }
    const panel = model.panels().find(({ key }) => key === drawn.panel);
    const ofPoints = new Map<Series, Map<number, Uint32Array>>();
    if (panel)
      for (const [series, at] of positions)
        ofPoints.set(series, pointRowsOf(model, mark, series, at, panel, hold));
    const ofKeys = this.#rowsNamed(entry, found, keys, hold);
    return found.map(({ kind, part, box }, i) => {
      const row = part.kind === "row" ? part : undefined;
      const point = part.kind === "group" ? part.point : undefined;
      const s = row ? row.series?.series : point?.series;
      const key = keys[i]!;
      let table: Table | undefined;
      let rows: ArrayLike<number> | undefined = row
        ? ofKeys.get(key)
        : point && ofPoints.get(point.series)?.get(point.position);
      if (!rows) {
        // A layout item's: those its layout gives, in whichever of its mark's tables.
        const before = read;
        const of = itemPositions(model, this.#resolver, mark, key, drawn.panel, "group", hold);
        table = of?.table;
        rows = of?.positions ?? [];
        hold(before + rows.length - read);
      }
      const series = s && referenceOf("series", s.key, this.#marks);
      // A layout's item stands for its one row, where it has one, as its target does.
      const sole = table === mark.table && rows.length === 1 ? rows[0] : undefined;
      const position = row ? row.position : sole;
      return {
        mark: index,
        ...(id !== undefined && { markId: id }),
        panel: drawn.panel,
        kind,
        key: pick === false ? null : key,
        ...(s && { seriesKey: s.key }),
        ...(series && { series }),
        ...(position !== undefined && { row: position }),
        rowTable: (table ?? mark.table) === mark.table ? "data" : "nodes",
        rows: Array.from(rows).sort((a, b) => a - b),
        box,
      };
    });
  }

  /**
   * The rows of its mark's table that each row item found stands for, by
   * its key: every row the mark draws in the panel of the name it has (its
   * `itemKey` value, or its bar's position in its series), found for all of
   * them in one pass; else its own. `hold` counts them for each item.
   */
  #rowsNamed(
    { mark, drawn }: MarkDrawn,
    found: readonly Found[],
    keys: readonly string[],
    hold: HoldRows,
  ): Map<string, number[]> {
    const table = mark.table!;
    const rows = new Map<string, number[]>();
    const items = new Map<string, number>();
    const tests = new Map<string, Test[]>();
    found.forEach(({ part }, i) => {
      if (part.kind !== "row") return;
      const key = keys[i]!;
      items.set(key, (items.get(key) ?? 0) + 1);
      if (!rows.has(key)) {
        const of = testsOf(mark, key, table);
        if (of) tests.set(key, of);
        rows.set(key, of ? [] : [part.position]);
      }
      if (!tests.has(key)) hold(1);
    });
    if (tests.size === 0) return rows;
    const shown = mark.rows?.().positions;
    const held = inPanel(this.#model, drawn.panel, mark);
    eachNamed(tests, (shown ?? table).length, shown ? (k) => shown[k]! : (k) => k, (key, row) => {
      if (!held(row)) return;
      hold(items.get(key)!);
      rows.get(key)!.push(row);
    });
    return rows;
  }
}

/** The edges of `box`. */
const edges = ({ x, y, width, height }: Readonly<Rect>): Edges => [x, y, x + width, y + height];

/**
 * A mark's items in its layout: those it publishes with their boxes; else
 * by their bounds.
 */
function layoutItems({ mark, drawn, range }: MarkDrawn, clips: readonly Rect[], add: Add): void {
  const layout = drawn.layout!;
  // One of no area (a value of 0) is listed where it is.
  const shown = (whole: Readonly<Rect>) =>
    clips.some((clip) => within(whole, clip)) ? { ...whole } : shownOf(edges(whole), clips);
  const list = (part: ItemPart, whole: Readonly<Rect>, kind?: DrawnItemKind) => {
    const box = shown(whole);
    if (box) add(part, box, kind);
  };
  /** What a click on an item names (model/pick.ts `layoutItem`): a row of a mark whose items are rows, else its key. */
  const partOf = ({ key, row }: LayoutItem): ItemPart =>
    (mark as { rowItems?: boolean }).rowItems && row !== undefined
      ? { kind: "row", table: mark.table!, position: row }
      : { kind: "group", key };
  const published = layout.items?.();
  if (published) {
    for (const { key, box } of published) list({ kind: "group", key }, box);
    return;
  }
  const [from, to] = range ?? [0, layout.count];
  for (let i = from; i < to; i++) {
    const bounds = layout.itemBounds?.(i, shown);
    if (bounds) list(partOf(layout.item(i)), bounds.box, bounds.kind);
  }
}

/**
 * The cells `mark` draws of its series shown, which its own lookup names
 * (`Mark.pickItem`): a heatmap's as its cell index holds them (a cell of
 * several rows once, at the position whose value it shows); a 2D
 * histogram's, where painted; a hexagonal binning's, a position each. Hands
 * each to `visit`.
 */
function cellsOf(
  mark: Mark,
  frame: Frame,
  series: readonly Series[],
  visit: (cell: DrawnRow) => void,
): void {
  for (const s of series) {
    if (frame.hidden.has(s.key) || s.length === 0) continue;
    if (mark.spec.type === "heatmap") {
      const heatmap = mark as unknown as HeatmapMark;
      const across = heatmap.resolve(s, "x", frame.x);
      const down = heatmap.resolve(s, "y", frame.y);
      const cells = heatmap.cellsOf(s, across, down);
      cells.index.forEachCell((_c, _r, position) => {
        if (heatmap.drawsCell(cells, position)) visit({ series: s, position });
      });
    } else if (mark.spec.type === "histogram") {
      const histogram = mark as unknown as Histogram2DMark;
      histogram.cellsOf(s)?.index.forEachCell((_c, _r, position) => {
        if (histogram.drawsCell(s, position)) visit({ series: s, position });
      });
    } else for (let position = 0; position < s.length; position++) visit({ series: s, position });
  }
}

/**
 * The observations a line or area draws within its clip, by series and
 * position: each series' once, of its traced paths (whatever markers and
 * highlighted copies draw besides), that its path can draw, at their place.
 */
function observationsOf(
  mark: Mark,
  frame: Frame,
  drawn: DrawnMark,
  clips: readonly Rect[],
  partOf: PartOf,
  add: Add,
): void {
  const table = mark.table!;
  const done = new Set<string>();
  const axis = mark.tooltip === "y" ? "y" : "x";
  drawn.geometry.forEach((g, k) => {
    if (g.kind !== "line" && g.kind !== "area") return;
    const trace = partOf(mark, drawn, k, 0);
    if (trace?.kind !== "trace") return;
    const s = trace.series;
    if (done.has(s.key) || frame.hidden.has(s.key)) return;
    done.add(s.key);
    const domain = frame[axis].domain;
    const [start, end] = visibleRange(s, domain[0]!, domain[1]!);
    for (let position = start; position < end; position++) {
      const row = rowOf(s, position);
      if (!trace.eligible(row)) continue;
      const [x, y] = observedAt(mark, frame, s, row);
      if (Number.isFinite(x) && Number.isFinite(y) && clips.some((clip) => holds(clip, x, y)))
        add(
          { kind: "row", table, position: row, series: { series: s, position } },
          { x, y, width: 0, height: 0 },
        );
    }
  });
}

/**
 * Where a line or area draws row `row` of `s`: at its place, or a stack's
 * zero on a log value axis, which no scale places, at that axis' low end,
 * where areas draw it (marks/area.ts `atLow`) and clicks find it.
 */
function observedAt(mark: Mark, frame: Frame, s: Series, row: number): [number, number] {
  const at = placed(mark, frame, s, row);
  const { type, orient, stack } = mark.spec as { type: string; orient?: string; stack?: unknown };
  const axis = orient === "y" ? "x" : "y";
  const scale = frame[axis];
  const value = axis === "x" ? 0 : 1;
  if (type === "area" && stack && scale.type === "log" && placeAt(s, axis, row) === 0)
    at[value] = scale.map(Math.min(scale.domain[0]!, scale.domain[1]!));
  return at;
}

/** Where row `row` of `s` is drawn: moved across its band by a mark spreading rows there. */
function placed(mark: Mark, frame: Frame, s: Series, row: number): [number, number] {
  const [dx, dy] = mark.displace?.(s, row, frame) ?? [0, 0];
  return [frame.x.map(placeAt(s, "x", row)) + dx, frame.y.map(placeAt(s, "y", row)) + dy];
}

/** Whether a pixel is in `box`, edges included, to within what scale arithmetic leaves. */
function holds(box: Readonly<Rect>, x: number, y: number): boolean {
  const epsilon = 1e-9;
  return (
    x >= box.x - epsilon &&
    x <= box.x + box.width + epsilon &&
    y >= box.y - epsilon &&
    y <= box.y + box.height + epsilon
  );
}
