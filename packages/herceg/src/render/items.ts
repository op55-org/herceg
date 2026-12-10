// The items an SVG export drew (`report: "items"`): each bar, point, line
// or area observation, sector, stage, tree node, cell, bin, and hexagon of
// the scene the SVG writes, with what a click on it carries (its key, its
// series' key and reference, the rows it stands for) and its box. Read from
// the drawn-mark records picking reads (marks/drawn.ts), and named by the
// code that names what a click picks (marks/drawn-parts.ts and the marks'
// own lookups, model/items.ts, model/provenance.ts), never from the SVG.
// Only exports asking for items load it.

import type { Table } from "../data/table.ts";
import type { Box } from "../dom/events.ts";
import {
  type DrawnMark,
  type DrawnPart,
  type DrawnRow,
  madeIn,
  rowsOfDrawn,
} from "../marks/drawn.ts";
import { partReader } from "../marks/drawn-parts.ts";
import type { HeatmapMark } from "../marks/heatmap.ts";
import type { Histogram2DMark } from "../marks/histogram2d.ts";
import { clipBox, cut, lookups } from "../marks/lookups.ts";
import { type Frame, type Mark, referenceOf } from "../marks/mark.ts";
import { placeAt, rowOf, type Series, visibleRange } from "../marks/series.ts";
import { type ItemResolver, itemResolver } from "../model/items.ts";
import type { ChartModel } from "../model/model.ts";
import { pointRowsOf } from "../model/point-rows.ts";
import { itemPositions } from "../model/provenance.ts";
import type { Geometry, PointGeometry, Rect, RectGeometry } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { SeriesReference } from "../spec/state.ts";

/** What a drawn item is. */
export type DrawnItemKind =
  | "bar"
  | "point"
  | "observation"
  | "sector"
  | "stage"
  | "cell"
  | "bin"
  | "hexagon"
  | "node"
  | "link"
  | "box";

/**
 * One item an export drew, as a click on it would name it. Items are
 * listed by panel, then by mark, then as the mark draws or reads them.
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
  /** The row it draws, where it draws one: its position in its mark's table. */
  readonly row?: number;
  /** Which of its mark's tables `rows` are of: its table, or a network's nodes. */
  readonly rowTable: "data" | "nodes";
  /**
   * The rows it stands for, as a click on it selects them: positions in
   * that table at export time, ascending (its row; every row sharing its
   * `itemKey` value, or its bar's position in its series; a bin's, cell's,
   * sector's, or node's rows).
   */
  readonly rows: readonly number[];
  /**
   * Where it is drawn, in the SVG's viewBox units, as far as its clip
   * shows it; a line's or area's observation, its point.
   */
  readonly box: Box;
}

/** How many items, and rows of items, an export lists at most. */
export interface ItemBudget {
  readonly items: number;
  readonly rows: number;
}

/** What `report: "items"` lists at most: as many items as native titles go on, and rows. */
export const ITEM_BUDGET: ItemBudget = { items: 5000, rows: 50_000 };

/** The kind of item each mark type listed draws. */
const KINDS: Readonly<Record<string, DrawnItemKind>> = {
  bar: "bar",
  point: "point",
  line: "observation",
  area: "observation",
  pie: "sector",
  funnel: "stage",
  treemap: "node",
  sunburst: "node",
  sankey: "node",
  graph: "node",
  heatmap: "cell",
  histogram: "bin",
  hexbin: "hexagon",
  boxplot: "box",
};

/** What the refusal of a mark not listed says is listed. */
const LISTED =
  "bars, points, lines, areas, pies, donuts, funnels, treemaps, sunbursts, Sankey diagrams, networks, heatmaps, histograms, hexagonal bins, and box plots";

/** Annotations, which explain the data rather than hold it: they draw no items. */
const ANNOTATIONS: ReadonlySet<string> = /* @__PURE__ */ new Set(["rule", "region", "text"]);

/** What an item is a part of: a row (a series' observation), or a group (an aggregate, a layout item). */
type ItemPart = Exclude<DrawnPart, { kind: "trace" }>;

/**
 * What `model`'s last scene drew, item by item (see `DrawnItem`), for
 * export `where`. Refuses a chart with a mark whose items it does not list
 * yet, and one drawing more than `budget` allows, whole.
 */
export function drawnItems(
  where: string,
  model: ChartModel,
  budget: ItemBudget = ITEM_BUDGET,
): DrawnItem[] {
  const marks = model.config.marks as readonly Mark[];
  marks.forEach(({ spec }, index) => {
    const { type } = spec;
    const element = (spec as { element?: string }).element;
    // A histogram's steps and outline are no bin's shape.
    const shaped = element === undefined || element === "bars";
    // Points sharing a device pixel drawn once stand for rows a click there tells apart.
    if (type === "point" && (spec as { sampling?: string }).sampling === "pixel")
      refuse(
        where,
        `"items" lists points drawn one each, and marks[${index}] draws points sharing a pixel once (sampling: "pixel"); drop sampling, or export without report: "items"`,
      );
    if (ANNOTATIONS.has(type) || (type in KINDS && shaped)) return;
    const named = shaped ? type : `${type} of element "${element}"`;
    refuse(
      where,
      `"items" lists ${LISTED}, and not yet marks[${index}] (${named}); export without report: "items", or with that mark in a chart of its own`,
    );
  });
  const list = new ItemList(where, model, marks, budget);
  const { partOf } = partReader({ rowOf, placeAt });
  const found = lookups({ rowOf, placeAt });
  const panels = new Map(model.allPanels().map(({ key }, i) => [key, i]));
  for (const drawn of model.drawnMarks()) {
    const index =
      typeof drawn.mark === "number"
        ? drawn.mark
        : marks.findIndex(({ spec }) => spec.id === drawn.mark);
    const mark = marks[index];
    const kind = mark && KINDS[mark.spec.type];
    if (!mark || !kind) continue;
    // In panel order, then the marks' order, then as each draws them.
    const order = (panels.get(drawn.panel) ?? 0) * marks.length + index;
    const add = (part: ItemPart, box: Box) => list.add(order, mark, drawn, kind, part, box);
    const { frame, layout } = drawn;
    if (layout) {
      const published = layout.items?.();
      if (published && published.length > list.room) list.tooMany();
      if (published) for (const { key, box } of published) add({ kind: "group", key }, { ...box });
      // Nodes and links, which publish no geometry, by their bounds.
      else
        for (let i = 0; i < layout.count; i++) {
          const bounds = layout.itemBounds?.(i);
          if (bounds)
            list.add(
              order,
              mark,
              drawn,
              bounds.kind,
              { kind: "group", key: layout.item(i).key },
              bounds.box,
            );
        }
    } else if (!frame || !mark.table) continue;
    else if (kind === "observation") {
      const { table } = mark;
      observationsOf(mark, frame, drawn, partOf, (series, position, box) =>
        add(
          { kind: "row", table, position: rowOf(series, position), series: { series, position } },
          box,
        ),
      );
    } else if (mark.pickItem)
      cellsOf(mark, frame, drawn.series, (cell) => {
        // Named as a click on it is: by the mark's own lookup, asked for this cell or box.
        const picked = mark.pickItem!(drawn, {
          x: 0,
          y: 0,
          slop: 0,
          lookups: found,
          owner: { ...cell, selected: false },
        });
        const item = picked?.fill ?? picked?.candidate;
        if (item) add(item.part, item.box);
      });
    else shapesOf(where, index, mark, frame, drawn, partOf, add);
  }
  return list.items();
}

/** An item listed, its rows not yet read. */
interface Listed {
  readonly order: number;
  readonly mark: Mark;
  readonly drawn: DrawnMark;
  readonly kind: DrawnItemKind;
  readonly key: string;
  readonly row: number | undefined;
  /** The point of a series an aggregate (a cell, a bin, a box) is, whose rows `pointRows` reads. */
  readonly point: { readonly series: Series; readonly position: number } | undefined;
  readonly series: Series | undefined;
  readonly box: Box;
}

/**
 * The items listed, counted against the budget as they are; then their
 * rows, an aggregate series' in one pass, others once per panel and key.
 */
class ItemList {
  readonly #where: string;
  readonly #model: ChartModel;
  readonly #marks: readonly Mark[];
  readonly #budget: ItemBudget;
  readonly #resolver: ItemResolver;
  readonly #listed: Listed[] = [];

  constructor(where: string, model: ChartModel, marks: readonly Mark[], budget: ItemBudget) {
    this.#where = where;
    this.#model = model;
    this.#marks = marks;
    this.#budget = budget;
    this.#resolver = itemResolver(
      marks.map((mark, i) => ({ mark, key: mark.spec.id ?? i })),
      true,
    );
  }

  /** How many more items the budget allows. */
  get room(): number {
    return this.#budget.items - this.#listed.length;
  }

  /** Refuses the export: it draws more items than the budget allows. */
  tooMany(): never {
    return refuse(
      this.#where,
      `"items" lists at most ${this.#budget.items} items, and this chart draws more; draw fewer, or export without report: "items"`,
    );
  }

  /**
   * The item `part` names, drawn at `box` by `mark` (its record `drawn`):
   * keyed, and of its series, as a click on it names them
   * (dom/interaction.ts `#itemTarget`).
   */
  add(
    order: number,
    mark: Mark,
    drawn: DrawnMark,
    kind: DrawnItemKind,
    part: ItemPart,
    box: Box,
  ): void {
    if (this.room <= 0) this.tooMany();
    const row = part.kind === "row" ? part : undefined;
    const point = part.kind === "group" ? part.point : undefined;
    const series = row ? row.series?.series : point?.series;
    const key = row
      ? this.#resolver.keyOfRow(drawn.mark, { table: row.table, position: row.position, series })
      : (part as { key: string }).key;
    this.#listed.push({
      order,
      mark,
      drawn,
      kind,
      key,
      row: row?.position,
      point,
      series,
      box,
    });
  }

  /**
   * The items, by panel, then mark, then as each was drawn, with the rows
   * a click on each selects (dom/interaction.ts `#provenanced`).
   */
  items(): DrawnItem[] {
    const { rows: budget } = this.#budget;
    let counted = 0;
    const tooManyRows = (): never =>
      refuse(
        this.#where,
        `"items" lists at most ${budget} rows of items, and this chart's items stand for more; draw fewer rows, or export without report: "items"`,
      );
    // An aggregate's rows are its point's, read a series at a time.
    const seriesOf = ({ drawn, mark, point }: Listed) =>
      `${drawn.panel}\n${this.#marks.indexOf(mark)}\n${point!.series.key}`;
    const points = new Map<string, { item: Listed; positions: number[] }>();
    for (const item of this.#listed) {
      if (!item.point) continue;
      const at = seriesOf(item);
      const of = points.get(at) ?? { item, positions: [] };
      points.set(at, of);
      of.positions.push(item.point.position);
    }
    const ofPoints = new Map<string, Map<number, Uint32Array>>();
    for (const [at, { item, positions }] of points) {
      const panel = this.#model.panels().find(({ key }) => key === item.drawn.panel);
      if (!panel) continue;
      const read = pointRowsOf(
        this.#model,
        item.mark,
        item.point!.series,
        positions,
        panel,
        budget - counted,
        tooManyRows,
      );
      for (const rows of read.values()) counted += rows.length;
      ofPoints.set(at, read);
    }
    // Others' (a row's, its key's; a layout item's, its group's), once per panel and key.
    const ofKeys = new Map<string, { table: Table; rows: number[] }>();
    counted = 0;
    const listed = this.#listed.sort((a, b) => a.order - b.order);
    return listed.map((item) => {
      const { mark, drawn, kind, key, row, point, series: s, box } = item;
      const at = `${drawn.panel}\n${key}`;
      let rows = ofKeys.get(at);
      if (!rows) {
        const positions = point && ofPoints.get(seriesOf(item))?.get(point.position);
        const found = positions
          ? { table: mark.table!, positions }
          : itemPositions(
              this.#model,
              this.#resolver,
              mark,
              key,
              drawn.panel,
              row === undefined ? "group" : undefined,
            );
        if (counted + (found?.positions.length ?? 0) > budget) tooManyRows();
        rows = {
          table: found?.table ?? mark.table!,
          rows: Array.from(found?.positions ?? []).sort((a, b) => a - b),
        };
        ofKeys.set(at, rows);
      }
      counted += rows.rows.length;
      if (counted > budget) tooManyRows();
      const { id } = mark.spec;
      const series = s && referenceOf("series", s.key, this.#marks);
      return {
        mark: this.#marks.indexOf(mark),
        ...(id !== undefined && { markId: id }),
        panel: drawn.panel,
        kind,
        key: mark.spec.pick === false ? null : key,
        ...(s && { seriesKey: s.key }),
        ...(series && { series }),
        ...(row !== undefined && { row }),
        rowTable: rows.table === mark.table ? "data" : "nodes",
        rows: rows.rows,
        box,
      };
    });
  }
}

/** What reads a drawn primitive's part (`PartReader.partOf`). */
type PartOf = ReturnType<typeof partReader>["partOf"];

/**
 * The bars, points, and bins `mark` drew (`drawn`), each once however many
 * copies of it a highlight paints, with its box cut to its clip: a bar's
 * or bin's rectangle, a point's glyph about its place.
 */
function shapesOf(
  where: string,
  index: number,
  mark: Mark,
  frame: Frame,
  drawn: DrawnMark,
  partOf: PartOf,
  add: (part: ItemPart, box: Box) => void,
): void {
  const seen = new Map<Geometry, Set<number>>();
  drawn.geometry.forEach((geometry, g) => {
    if (geometry.kind !== "rect" && geometry.kind !== "point") return;
    const cloud = (geometry as PointGeometry).cloud;
    if (cloud)
      refuse(
        where,
        `"items" lists points drawn on the CPU, and marks[${index}] draws ${cloud.end - cloud.start} on the GPU; draw fewer, or export without report: "items"`,
      );
    const shown = clipBox(geometry.clip ?? geometry.draw.defaultClip ?? "plot", frame);
    const { count } = geometry as PointGeometry | RectGeometry;
    // Bars drawn one each record their rows; a column of crowded bars, whose
    // rows a click tells apart by where it lands, does not (marks/bar-columns.ts).
    if (geometry.kind === "rect" && mark.spec.type === "bar" && count > 0)
      if (!rowsOfDrawn(madeIn(geometry, 0)[0]))
        refuse(
          where,
          `"items" lists bars drawn one each, and marks[${index}] draws bars too crowded to stand apart in columns; give the bars a width, draw fewer, or export without report: "items"`,
        );
    for (let i = 0; i < count; i++) {
      const [source, at] = madeIn(geometry, i);
      const done = seen.get(source) ?? new Set<number>();
      seen.set(source, done);
      if (done.has(at)) continue;
      const part = partOf(mark, drawn, g, i);
      if (!part || part.kind === "trace") continue;
      const s = part.kind === "row" ? part.series?.series : undefined;
      const box =
        geometry.kind === "rect"
          ? cut(rectAt(geometry as RectGeometry, i), shown)
          : part.kind === "row"
            ? glyphBox(geometry as PointGeometry, i, mark, frame, part.position, s, shown)
            : undefined;
      if (!box) continue;
      done.add(at);
      add(part, box);
    }
  });
}

/**
 * The cells and boxes `mark` draws of its series shown, which its own
 * lookup names (`Mark.pickItem`): a heatmap's as its cell index holds them
 * (a cell of several rows once, at the position whose value it shows); a
 * 2D histogram's, a hexagonal binning's, or a box plot's, a position each
 * (a cell, or a group's summary), where painted. Hands each to `visit`.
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
    } else if (mark.spec.type === "histogram" && mark.tooltip === "cell") {
      const histogram = mark as unknown as Histogram2DMark;
      histogram.cellsOf(s)?.index.forEachCell((_c, _r, position) => {
        if (histogram.drawsCell(s, position)) visit({ series: s, position });
      });
    } else
      for (let position = 0; position < s.length; position++)
        if (mark.shows?.(s, position, frame.y, frame.x) ?? true) visit({ series: s, position });
  }
}

/**
 * The observations a line or area draws within its clip, by series and
 * position: each series' once, of its traced paths (whatever markers and
 * highlighted copies draw besides), that its path can draw, at their place.
 * Hands each to `visit`.
 */
function observationsOf(
  mark: Mark,
  frame: Frame,
  drawn: DrawnMark,
  partOf: PartOf,
  visit: (series: Series, position: number, box: Box) => void,
): void {
  const done = new Set<string>();
  const axis = mark.tooltip === "y" ? "y" : "x";
  drawn.geometry.forEach((g, k) => {
    if (g.kind !== "line" && g.kind !== "area") return;
    const trace = partOf(mark, drawn, k, 0);
    if (trace?.kind !== "trace") return;
    const s = trace.series;
    if (done.has(s.key) || frame.hidden.has(s.key)) return;
    done.add(s.key);
    const shown = clipBox(g.clip ?? g.draw.defaultClip ?? "plot", frame);
    const domain = frame[axis].domain;
    const [start, end] = visibleRange(s, domain[0]!, domain[1]!);
    for (let position = start; position < end; position++) {
      const row = rowOf(s, position);
      if (!trace.eligible(row)) continue;
      const [x, y] = observedAt(mark, frame, s, row);
      if (Number.isFinite(x) && Number.isFinite(y) && within(shown, x, y))
        visit(s, position, { x, y, width: 0, height: 0 });
    }
  });
}

/** Bar `i`'s rectangle. */
function rectAt({ rects }: RectGeometry, i: number): Rect {
  return {
    x: rects[i * 4]!,
    y: rects[i * 4 + 1]!,
    width: rects[i * 4 + 2]!,
    height: rects[i * 4 + 3]!,
  };
}

/**
 * Point `i`'s glyph, row `row` of `s`: its center, placed as clicks place
 * it, and its reach (its symbol's and outline's) around it, as picking
 * reaches it, cut to its clip: the box of the part of that disk the clip
 * shows; undefined where it shows none. A glyph whose center the clip cuts
 * away is still clicked where it shows.
 */
function glyphBox(
  { coords, radius, radii }: PointGeometry,
  i: number,
  mark: Mark,
  frame: Frame,
  row: number,
  s: Series | undefined,
  shown: Readonly<Rect>,
): Box | undefined {
  const [x, y] = s ? placed(mark, frame, s, row) : [coords[i * 2]!, coords[i * 2 + 1]!];
  const r = (s && mark.reach?.(row, s)) ?? radii?.[i] ?? radius;
  // How far the center is from the clip across each axis, and so how far
  // the disk reaches along the other where it meets the clip.
  const dx = Math.max(0, shown.x - x, x - shown.x - shown.width);
  const dy = Math.max(0, shown.y - y, y - shown.y - shown.height);
  if (!(dx * dx + dy * dy < r * r)) return undefined;
  const [across, down] = [Math.sqrt(r * r - dy * dy), Math.sqrt(r * r - dx * dx)];
  return cut({ x: x - across, y: y - down, width: 2 * across, height: 2 * down }, shown);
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
function within(box: Readonly<Rect>, x: number, y: number): boolean {
  const epsilon = 1e-9;
  return (
    x >= box.x - epsilon &&
    x <= box.x + box.width + epsilon &&
    y >= box.y - epsilon &&
    y <= box.y + box.height + epsilon
  );
}

/** Refuses `report: "items"` of export `where`. */
function refuse(where: string, problem: string): never {
  throw new ChartError({
    code: "unsupported",
    path: "report",
    message: `${where} report: ${problem}`,
  });
}
