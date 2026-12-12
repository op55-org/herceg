// The rows a chart's gestures select, for charts bound to selection stores
// (see row-selection.ts). A brush's ranges become a condition on the fields
// of the marks it covers, which rows appended later meet or not; where no
// condition says what is drawn (a stack's tops), and for lassos and
// clicks, the rows themselves. Each table is selected on its own: nothing
// joins tables.
//
// Rules, per table:
// - A row is in a brush when its place along each brushed axis is in the
//   brush's range there: its field's value, or for marks drawing a span
//   (error bars, bands, candles) the span overlapping the range. Several
//   value fields of a mark (y fields, or x fields of lines and areas along
//   y) are its series: a row is in when any shown one is.
//   Rows of every mark of the table in the brushed panels are selected.
// - On category axes the condition lists the brushed categories' values
//   (labels, or the numbers or times of banded fields), never band indices.
// - Series hidden through the legend leave the condition; a row view's
//   filter joins it; facet panels the brush leaves out (panels with x
//   scales of their own) leave their rows out.
// - A stack's rows are drawn at their tops, not their values: a brush
//   along a stack's value axis selects the rows drawn in it, as a row set,
//   and then the table's whole selection is a row set. So do waterfalls,
//   whose rows are drawn at the balance after them, and calendar heatmaps,
//   whose weekdays and months no field holds.
// - Histograms are brushed along their bins' axis, box plots, boxen marks,
//   and violins along their categories' (the chart refuses the others; see
//   `check` in row-selection.ts); contours along x, y, or both, selecting
//   the rows of their grid there, and never by clicks.
// - A lasso selects the rows whose drawn point is inside it: a point's
//   center, a line's or area's vertex, a bar's end, a span's middle, a
//   cell's center. Rows not drawn (a point missing a value it encodes, a
//   time inside an axis break) are not selected by lassos or clicks.
// - A click selects the row of the point or bar under the pointer, the
//   rows a histogram bin counts, those of a box plot's, boxen's, or violin's group,
//   or those of a heatmap's cell. A summary's index is never a row.
// - In a chart of one layout mark (a map, a tree, a network), items say
//   which rows they stand for (`LayoutResult.rowsOf`): a region's or a
//   point's row, a node's subtree's, a link's. Lassos select by the items'
//   anchors on a map's plane (`LayoutResult.lassoed`); brushes nothing.

import type { NumericArray } from "../data/column.ts";
import { Expr } from "../data/expr.ts";
import { compileExpression, type Expression } from "../data/expression.ts";
import { RowSet } from "../data/row-set.ts";
import { type DataSelection, selectRows, selectWhere } from "../data/selection.ts";
import type { Table } from "../data/table.ts";
import type { BarMark } from "../marks/bar.ts";
import { STILL } from "../marks/dodge.ts";
import type { Histogram2DMark } from "../marks/histogram2d.ts";
import type { BandList, Frame, Mark } from "../marks/mark.ts";
import { rowField } from "../marks/row-bindings.ts";
import { type BandPlaces, placeAt, rowOf, type Series } from "../marks/series.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { ChartModel, DrawnPanel, ScaleInstance } from "./model.ts";
import type { Picked } from "./pick.ts";
import { pointRows } from "./point-rows.ts";

/**
 * What a brush selected, in data values (as the chart keeps it: see
 * dom/brushed.ts): ranges along x and y, ascending (whole band places on
 * category axes), and a lasso's outline.
 */
export interface Brushed {
  readonly x: readonly [number, number] | null;
  readonly y: readonly [number, number] | null;
  readonly lasso: readonly (readonly [number, number])[] | null;
}

/**
 * What a selection belongs to: the scale instances it has ranges on (an x
 * brush's x, a y brush's y, a rectangle's or a lasso's both), and the
 * panels drawing all of them, which show it; with `plane`, a map's or a
 * network's lasso, on the plane its panels draw (an instance of x and one
 * of y, see `ItemViews`).
 */
export interface SelectionOwner {
  readonly scales: readonly ScaleInstance[];
  readonly panels: readonly string[];
  readonly plane?: true | undefined;
}

/** Whether a chart selects a mark's rows: marks drawing rows along x and y, and rugs' ticks. */
export function selects(mark: Mark): boolean {
  return SELECTS.has(mark.spec.type);
}

/** Marks whose rows a chart selects. */
const SELECTS = new Set([
  "line",
  "area",
  "bar",
  "point",
  "errorbar",
  "candlestick",
  "waterfall",
  "histogram",
  "hexbin",
  "boxplot",
  "boxen",
  "violin",
  "heatmap",
  "rug",
  "contour",
  "custom",
  "segment",
]);

/** Marks whose drawing summarizes their rows (a contour's bands, of a grid), which clicks select none of. */
const UNCLICKED = new Set(["contour"]);

/** A series a panel draws, with the scales it is drawn with. */
interface Drawn {
  mark: Mark;
  series: Series;
  panel: DrawnPanel;
  x: PositionScale;
  y: PositionScale;
  hidden: boolean;
  /** The keys its panel drew hidden, as its mark's frame there had them. */
  hiddenKeys: ReadonlySet<string>;
  /** Its mark's frame in the panel, whose scales place the mark's own series. */
  frame: Frame;
}

/** Where a row is placed along an axis: a field's value, or the span between two values. */
type Place = { field: string } | { low: Expression; high: Expression };

/** What one series of a mark places along x and y; `id` names the series, for marks of several fields. */
interface Reading {
  id?: string;
  x?: Place;
  y?: Place;
}

/**
 * The series of the marks over `table` (any table without one) that
 * `panels` draw, in drawing order, hidden as their panels drew them (a
 * panel's legend's settings, or the chart's for a mark of every panel).
 */
function drawnIn(model: ChartModel, panels: readonly DrawnPanel[], table?: Table): Drawn[] {
  const out: Drawn[] = [];
  for (const panel of panels)
    for (const { mark, series: drawn, frame } of model.inspectorOf(panel.key)?.marks ?? []) {
      if (!SELECTS.has(mark.spec.type) || (table && mark.table !== table)) continue;
      const hiddenKeys = frame.hidden;
      for (const series of drawn) {
        // Marks placing rows in a frame or on a scale of the chart's own are read with those scales.
        const axis = model.yScaleOf(series);
        const y = mark.bound
          ? frame.y
          : axis === "y"
            ? panel.y
            : axis === "yRight"
              ? panel.yRight
              : panel.plans.named?.get(axis)?.scale;
        if (!y) continue;
        out.push({
          mark,
          series,
          panel,
          x: mark.bound ? frame.x : panel.x,
          y,
          hidden: hiddenKeys.has(series.key),
          hiddenKeys,
          frame,
        });
      }
    }
  return out;
}

/**
 * The source a series key names: the field or category it was split by
 * (see `seriesKey`); null for the missing category's series.
 */
function sourceOf(series: Series): string | null {
  const source = (JSON.parse(series.key) as unknown[])[1];
  return source === null ? null : String(source);
}

const field = (name: string): Place => ({ field: name });
const list = (fields: string | readonly string[]) =>
  typeof fields === "string" ? [fields] : [...fields];

/** What a mark's series place along x and y, as conditions read them. */
function readingsOf(mark: Mark): Reading[] {
  const spec = { ...mark.spec } as unknown as Record<
    string,
    string | readonly string[] | undefined
  >;
  // Positions as the fields they read: coordinates a field gives read it.
  for (const key of ["x", "y", "x1", "x2", "y1", "y2"]) spec[key] = rowField(spec[key]);
  const f = (name: string) => ["field", spec[name] as string] as const;
  const along = mark.tooltip === "y" ? "y" : "x";
  const across = along === "x" ? "y" : "x";
  // Several fields on the value axis are a series each, or with a series
  // field a series per pair each field's reading is read for.
  const byField = (position: Place, values: readonly string[]): Reading[] =>
    (mark.identity?.field === undefined || mark.identity.pairs) && values.length > 1
      ? values.map((name) => ({ id: name, [along]: position, [across]: field(name) }))
      : [{ [along]: position, [across]: field(values[0]!) }];
  // A heatmap's cell: at its field's value, or the span between its edges.
  const cellPlace = (axis: "x" | "y"): Place =>
    spec[`${axis}1`] !== undefined
      ? { low: f(`${axis}1`), high: f(`${axis}2`) }
      : field(spec[axis] as string);
  switch (mark.spec.type) {
    case "point":
      return byField(field(spec.x as string), list(spec.y!));
    // Lines and areas run along x, or along y (positions on y, values on x).
    case "line":
      return byField(field(spec[along] as string), list(spec[across]!));
    case "area": {
      const [low, high] = along === "x" ? ["y1", "y2"] : ["x1", "x2"];
      return spec[low] !== undefined
        ? [{ [along]: field(spec[along] as string), [across]: { low: f(low), high: f(high) } }]
        : byField(field(spec[along] as string), list(spec[across]!));
    }
    case "bar":
      return byField(field(list(spec[along]!)[0]!), list(spec[across]!));
    case "errorbar": {
      const position = field(spec[along] as string);
      const [a, b] = along === "x" ? ["y1", "y2"] : ["x1", "x2"];
      const error = along === "x" ? "yError" : "xError";
      const span: Place =
        spec[a] !== undefined
          ? { low: f(a), high: f(b) }
          : { low: ["-", f(across), f(error)], high: ["+", f(across), f(error)] };
      return [{ [along]: position, [across]: span }];
    }
    case "candlestick":
      return [{ x: field(spec.x as string), y: { low: f("low"), high: f("high") } }];
    // A waterfall's steps at their positions; its balances no field holds (see `carries`).
    case "waterfall":
      return [{ [along]: field(spec[along] as string) }];
    case "histogram":
      // A 2D histogram's cells count rows by their x and y both.
      if (spec.x !== undefined && spec.y !== undefined)
        return [{ x: field(spec.x as string), y: field(spec.y as string) }];
      return [{ [along]: field(spec[along] as string) }];
    // A hexagon counts rows by their x and y both.
    case "hexbin":
      return [{ x: field(spec.x as string), y: field(spec.y as string) }];
    case "boxplot":
    case "boxen":
    case "violin":
    case "rug":
      return [{ [along]: field(spec[along] as string) }];
    case "heatmap":
      return [{ x: cellPlace("x"), y: cellPlace("y") }];
    // A contour's grid rows, at their x and y.
    case "contour":
      return [{ x: field(spec.x as string), y: field(spec.y as string) }];
    // Custom marks of one x field place rows as points and lines do; over
    // other fields (ranges, and every segment), each row spans its fields
    // on each axis, and a brush holds the rows whose spans it meets.
    case "custom":
    case "segment": {
      if (spec.x === undefined || spec.y === undefined) return [];
      const [xs, ys] = [list(spec.x), list(spec.y)];
      if (
        mark.shapeLayout !== "ranges" &&
        xs.length === 1 &&
        (ys.length === 1 || spec.series === undefined)
      )
        return byField(field(xs[0]!), ys);
      const span = (fields: readonly string[]): Place =>
        fields.length === 1
          ? field(fields[0]!)
          : {
              low: fields
                .map((name): Expression => ["field", name])
                .reduce((a, b) => ["min", a, b]),
              high: fields
                .map((name): Expression => ["field", name])
                .reduce((a, b) => ["max", a, b]),
            };
      return [{ x: span(xs), y: span(ys) }];
    }
    default:
      return [];
  }
}

/**
 * A heatmap's values by row, as its table holds them: the series it reads
 * hold each cell's value at its last row only, as rows sharing a cell combine.
 */
function cellValues(mark: Mark): NumericArray {
  return mark.table!.numbers((mark.spec as unknown as { color: string }).color as never);
}

/** Whether the mark draws its rows at balances it carries from row to row (a stack's tops, a waterfall's). */
function carries(mark: Mark): boolean {
  return stacked(mark) || mark.spec.type === "waterfall";
}

/** Whether the mark stacks its values, so they are drawn at the stack's tops. */
function stacked(mark: Mark): boolean {
  return Boolean((mark.spec as { stack?: boolean | string }).stack);
}

/**
 * Whether a series' zeros along `axis` are drawn at its log axis' low end,
 * as stacked areas draw them on their value axis (y, or x along y).
 */
function zeroAtLow(d: Drawn, axis: "x" | "y"): boolean {
  const { mark } = d;
  return (
    d[axis].type === "log" && mark.spec.type === "area" && stacked(mark) && axis === valueAxis(mark)
  );
}

/** Where a row is drawn along `axis`: its place, or a stacked area's zero at a log axis' low end. */
function drawnAt(d: Drawn, axis: "x" | "y", row: number): number {
  const at = placeAt(d.series, axis, row);
  return at === 0 && zeroAtLow(d, axis) ? Math.min(...d[axis].domain) : at;
}

/** The axis a mark's values are measured along: y, or x for marks placed along y. */
function valueAxis(mark: Mark): "x" | "y" {
  return mark.tooltip === "y" ? "x" : "y";
}

/**
 * The values of bands `from` to `to` of an axis, as its field holds them:
 * labels, numbers, or times; null for the missing category's band.
 */
function bandValues(
  bands: BandList | undefined,
  places: BandPlaces | undefined,
  from: number,
  to: number,
): (string | number | null)[] {
  const values: (string | number | null)[] = [];
  // Bands' centers inside the range: read through an offset, its ends fall between them.
  for (let place = Math.ceil(from); place <= Math.floor(to); place++) {
    const band = places ? places.band(place) : place;
    const key = bands?.keys[band];
    if (key === undefined) continue;
    // "m:" is the missing category's band (`MISSING_BAND`), which `in` matches by null.
    values.push(key.startsWith("n:") ? Number(key.slice(2)) : key === "m:" ? null : key.slice(2));
  }
  return values;
}

/** The condition that a row's place is within `range` of an axis drawn with `scale`. */
function within(
  place: Place,
  range: readonly [number, number],
  scale: PositionScale,
  bands: () => (string | number | null)[],
): Expression {
  const [a, b] = range;
  if (scale.type === "band") {
    if (!("field" in place)) throw new Error("A span cannot be placed on a category axis");
    const values = bands();
    return values.length === 0 ? false : ["in", ["field", place.field], ...values];
  }
  if ("field" in place)
    return ["and", [">=", ["field", place.field], a], ["<=", ["field", place.field], b]];
  // A span overlaps the range: it starts before the range ends and ends after it starts.
  return [
    "and",
    ["<=", ["min", place.low, place.high], b],
    [">=", ["max", place.low, place.high], a],
  ];
}

const all = (parts: Expression[]): Expression =>
  parts.length === 0 ? true : parts.length === 1 ? parts[0]! : ["and", ...parts];
const any = (parts: Expression[]): Expression =>
  parts.length === 0 ? false : parts.length === 1 ? parts[0]! : ["or", ...parts];

/**
 * A range of a panel's axis `axis` as the same pixels read on `drawn`, the
 * scale rows are drawn with: the right y axis', or one an offset moves. A
 * range of categories covers their slots, as the brush draws it: half a
 * step past their centers, within the axis.
 */
function onAxis(
  range: readonly [number, number],
  axis: PositionScale,
  drawn: PositionScale,
): readonly [number, number] {
  if (drawn === axis) return range;
  let [lo, hi] = [
    Math.min(...range.map((v) => axis.map(v))),
    Math.max(...range.map((v) => axis.map(v))),
  ];
  if (axis.type === "band") {
    const half = Math.abs(axis.map(1) - axis.map(0)) / 2;
    lo = Math.max(Math.min(...axis.range), lo - half);
    hi = Math.min(Math.max(...axis.range), hi + half);
  }
  const [a, b] = [drawn.invert(lo), drawn.invert(hi)];
  return a <= b ? [a, b] : [b, a];
}

/**
 * The condition that a row is among the facet panels `keys` (those a brush
 * covers, when it covers only some), for a mark split by the facet's fields.
 */
function panelCondition(model: ChartModel, mark: Mark, keys: readonly string[]): Expression {
  const facet = model.config.facet;
  if (!facet?.splits(mark)) return true;
  const fields = facet.fields;
  if (keys.length === model.panels().length) return true;
  return any(
    keys.map((key) => {
      const values = fields.length === 1 ? [key] : (JSON.parse(key) as string[]);
      return all(fields.map((name, i): Expression => ["==", ["field", name], values[i]!]));
    }),
  );
}

/** A row view's filter as a condition, or true for a mark over its whole table. */
function viewCondition(mark: Mark): Expression {
  const filter = mark.view?.query.filter;
  if (filter === undefined) return true;
  return filter instanceof Expr ? filter.expression : filter;
}

/**
 * The condition a range brush puts on `mark`'s rows (drawn as `parts`),
 * or "rows" when only its drawn rows can say what the brush covers (a
 * stack brushed along its values).
 */
function brushCondition(
  model: ChartModel,
  mark: Mark,
  parts: readonly Drawn[],
  selection: Brushed,
  keys: readonly string[],
): Expression | "rows" {
  const value = valueAxis(mark);
  // A stack is drawn at its tops, a waterfall at its balances, a
  // calendar's days by their weekday or month, and a view's row set is no
  // condition: their drawn rows say.
  const calendar = (mark.spec as { date?: string }).date !== undefined;
  if ((carries(mark) && selection[value]) || calendar || mark.view?.restriction) return "rows";
  const [first] = parts;
  const shown = parts.filter((d) => !d.hidden);
  if (!first || shown.length === 0) return false;
  // A pair's reading is its value field's, of the rows of its series value.
  const paired = mark.identity?.pairs !== undefined;
  const ids = new Set(shown.map(({ series }) => (paired ? series.pair!.field : sourceOf(series))));
  // The field splitting series, given or from the color.
  const seriesField = mark.identity?.field;
  const readings = readingsOf(mark).filter((r) => r.id === undefined || ids.has(r.id));
  // A field's rows of its hidden pairs leave its reading, where it has any.
  const pairsOf = (field: string | null | undefined): Expression | undefined => {
    if (!paired) return undefined;
    const values = shown.filter((d) => d.series.pair!.field === field);
    const all = parts.filter((d) => d.series.pair!.field === field);
    return values.length === all.length
      ? undefined
      : ["in", ["field", seriesField!], ...new Set(values.map((d) => d.series.pair!.value))];
  };
  // What the brush puts on the rows drawn as `d`, read through its panel's scales.
  const condition = (d: Drawn) =>
    any(
      readings.map((reading) => {
        const parts: Expression[] = [];
        for (const axis of ["x", "y"] as const) {
          const range = selection[axis];
          if (!range) continue;
          const place = reading[axis];
          if (!place)
            throw new Error(`${mark.spec.type} brush: rows cannot be brushed along ${axis} yet`);
          // Read on the scale the rows are drawn with: a right axis', or moved by an offset.
          const scale = axis === "x" ? d.x : d.y;
          const ranged = onAxis(range, d.panel[axis], scale);
          const bands = () =>
            bandValues(model.bands[axis], d.series.places?.[axis], ranged[0], ranged[1]);
          parts.push(within(place, ranged, scale, bands));
        }
        const pairs = pairsOf(reading.id);
        if (pairs) parts.push(pairs);
        return all(parts);
      }),
    );
  // Rows read on scales of their own (a right axis, which panels may have of
  // their own; a frame, or an offset, which are as many values as each
  // plot's pixels say) meet the brush's range as read in each panel.
  const own = new Map<string, Drawn>();
  if ((selection.y && first.y !== first.panel.y) || (selection.x && first.x !== first.panel.x))
    for (const d of shown) if (!own.has(d.panel.key)) own.set(d.panel.key, d);
  const conditions =
    own.size > 1
      ? [...own].map(([key, d]) => all([condition(d), panelCondition(model, mark, [key])]))
      : [condition(first)];
  const restrictions: Expression[] = [];
  // Series hidden through the legend leave the selection.
  if (seriesField !== undefined && !paired && shown.length < parts.length) {
    restrictions.push(["in", ["field", seriesField], ...ids]);
  }
  const view = viewCondition(mark);
  if (view !== true) restrictions.push(view);
  // Rows `where` and `continuity.defined` leave out are not drawn, and not brushed.
  const { where, continuity } = mark.spec as {
    where?: Expression;
    continuity?: { defined?: Expression };
  };
  if (where !== undefined) restrictions.push(where);
  if (continuity?.defined !== undefined) restrictions.push(continuity.defined);
  const panels = panelCondition(model, mark, keys);
  if (panels !== true) restrictions.push(panels);
  return all([any(conditions), ...restrictions]);
}

/** Whether a value is in a range (a band's place in a range of places); always without one. */
function inRange(value: number, range: readonly [number, number] | null): boolean {
  return !range || (value >= range[0] && value <= range[1]);
}

/**
 * The rows of `parts` drawn inside a range brush, for stacks brushed along
 * their values, for calendars, and for restricted summaries: where each
 * row is placed, its stack's top on the value axis, or its cell's center.
 */
function rowsInRanges(parts: readonly Drawn[], selection: Brushed, out: number[]): void {
  for (const d of parts) {
    if (d.hidden) continue;
    const x = selection.x && onAxis(selection.x, d.panel.x, d.x);
    const y = selection.y && onAxis(selection.y, d.panel.y, d.y);
    const s = d.series;
    // Summaries' rows are at their own x and y, wherever their cells are drawn.
    const histogram =
      d.mark.spec.type === "histogram" &&
      d.mark.tooltip === "cell" &&
      (d.mark as unknown as Histogram2DMark).cellsOf(s);
    if (d.mark.members || histogram) {
      const table = d.mark.table as Table;
      const spec = d.mark.spec as unknown as { x: string; y: string };
      const [xs, ys] = [table.numbers(spec.x as never), table.numbers(spec.y as never)];
      const add = (row: number) => {
        if (inRange(xs[row]!, x) && inRange(ys[row]!, y)) out.push(row);
      };
      if (histogram) {
        const rows = histogram.of;
        const length = rows ? rows.length : table.length;
        for (let k = 0; k < length; k++) add(rows ? rows[k]! : k);
      } else
        for (let k = 0; k < s.length; k++) for (const row of d.mark.members!(s, k) ?? []) add(row);
      continue;
    }
    // A calendar's cells are found at their centers (see `anchorOf`), read back as values.
    const cells = d.mark.tooltip === "cell";
    const frame = { x: d.x, y: d.y } as Frame;
    const value = (scale: PositionScale, pixel: number) =>
      scale.type === "band" ? Math.round(scale.invert(pixel)) : scale.invert(pixel);
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      if (!drawnRow(d, row)) continue;
      const anchor = cells ? d.mark.pointAnchor!(s, row, frame) : undefined;
      if (cells && !anchor) continue;
      const at = anchor ? value(d.x, anchor[0]) : drawnAt(d, "x", row);
      const top = anchor ? value(d.y, anchor[1]) : drawnAt(d, "y", row);
      if (Number.isFinite(at) && Number.isFinite(top) && inRange(at, x) && inRange(top, y))
        out.push(row);
    }
  }
}

/**
 * `panel` with y the scale of value axis `scale` in it, as `withY`
 * (model/value-axes.ts) gives it. Charts load this module apart from
 * themselves, so it reads the panel itself: importing that module here
 * would split it into a chunk of its own.
 */
function ownersY(panel: DrawnPanel, scale: string | undefined): DrawnPanel {
  const y =
    scale === undefined || scale === "y"
      ? undefined
      : scale === "yRight"
        ? panel.yRight
        : panel.yAxes?.get(scale)?.scale;
  return y && y !== panel.y ? { ...panel, y } : panel;
}

/**
 * What a brush (a range, a rectangle, or a lasso) of `owner` (every
 * panel's, for null) selects of `table`'s rows; undefined when no mark of
 * the table is drawn in its panels, so its selection stays as it is. A
 * lasso also adds each row to `byField` under the value field of the series
 * whose point it holds (`Series.field`).
 */
export function brushedRows(
  model: ChartModel,
  table: Table,
  selection: Brushed,
  owner: SelectionOwner | null,
  byField?: Map<string | undefined, number[]>,
): DataSelection | undefined {
  // A map's or network's lasso is on its plane: the rows each panel draws inside it.
  const planes = owner?.plane ? owner.panels : !owner && model.layout ? [""] : undefined;
  if (planes) {
    if (!selection.lasso) return undefined;
    const rows = new RowSet(table);
    let drawn = false;
    for (const key of planes) {
      const layout = model.items?.result(key);
      const plane = layout?.plane;
      if (!plane) continue;
      const outline = selection.lasso.map(([x, y]) => [plane.x.map(x), plane.y.map(y)] as const);
      // Items under an inset over the panel are not drawn there.
      const found = layout.lassoed?.(outline, table, (px, py) => !model.coveredAt(key, px, py));
      if (found) rows.addAll(found);
      drawn ||= found !== undefined;
    }
    return drawn ? selectRows(rows) : undefined;
  }
  const keys = owner?.panels ?? null;
  const panels = model.panels().filter(({ key }) => !keys || keys.includes(key));
  // Summaries' rows are not where their statistics are drawn: lassos, and
  // brushes along their statistics, select none of them (charts refuse
  // such gestures; a selection set through `select` may still be one).
  // The brush's y is of its owner's value axis, in each panel drawing it.
  const vertical = owner?.scales.find(({ scale }) => scale !== "x")?.scale;
  const on = new Map(panels.map((panel) => [panel, ownersY(panel, vertical)]));
  const drawn = drawnIn(model, panels, table)
    .filter(
      ({ mark }) =>
        !mark.summarizes ||
        // A 2D histogram's cells place their rows along x and y both.
        (!selection.lasso && (mark.tooltip === "cell" || !selection[valueAxis(mark)])),
    )
    .map((d) => ({ ...d, panel: on.get(d.panel)! }));
  if (drawn.length === 0) return undefined;
  if (selection.lasso)
    return selectRows(
      lassoed(
        drawn,
        selection.lasso,
        table,
        (panel, px, py) => model.coveredAt(panel, px, py),
        byField,
      ),
    );
  const owners = keys ?? panels.map(({ key }) => key);
  const marks = [...new Set(drawn.map(({ mark }) => mark))];
  const conditions: Expression[] = [];
  const rows: number[] = [];
  let snapshot = false;
  for (const mark of marks) {
    const parts = drawn.filter((d) => d.mark === mark);
    const condition = brushCondition(model, mark, parts, selection, owners);
    const start = rows.length;
    if (condition === "rows") {
      snapshot = true;
      rowsInRanges(parts, selection, rows);
    } else conditions.push(condition);
    if (byField)
      byFieldOf(
        byField,
        parts,
        condition === "rows" ? rows.slice(start) : rowsMeeting(condition, table),
      );
  }
  const condition = any(conditions);
  if (!snapshot) return selectWhere(condition);
  // One stack needs rows, so the table's selection is rows: those meeting
  // the other marks' conditions as well.
  if (conditions.length > 0) for (const row of rowsMeeting(condition, table)) rows.push(row);
  return selectRows(new RowSet(table).addAll(rows));
}

/** Positions of `table`'s rows meeting `condition` now. */
function rowsMeeting(condition: Expression, table: Table): number[] {
  const { at } = compileExpression(condition, table);
  const rows: number[] = [];
  for (let row = 0; row < table.length; row++) if (at(row) === true) rows.push(row);
  return rows;
}

/** Adds `rows` to `byField` under the value field of each series of `parts` shown. */
function byFieldOf(
  byField: Map<string | undefined, number[]>,
  parts: readonly Drawn[],
  rows: readonly number[],
): void {
  for (const field of new Set(parts.filter((d) => !d.hidden).map((d) => valueFieldOf(d.series)))) {
    let ofField = byField.get(field);
    if (!ofField) {
      ofField = [];
      byField.set(field, ofField);
    }
    for (const row of rows) ofField.push(row);
  }
}

/** The series of one mark in one panel, and what the mark's own lookups read of the panel. */
interface MarkParts {
  mark: Mark;
  parts: Drawn[];
  series: Series[];
  frame: Frame;
}

/** `drawn` by mark and panel, in drawing order. */
function byMark(drawn: readonly Drawn[]): MarkParts[] {
  const out: MarkParts[] = [];
  for (const d of drawn) {
    let entry = out.find((e) => e.mark === d.mark && e.parts[0]!.panel === d.panel);
    if (!entry) {
      // The mark's frame, with the scales its series are read with.
      entry = { mark: d.mark, parts: [], series: [], frame: { ...d.frame, x: d.x, y: d.y } };
      out.push(entry);
    }
    entry.parts.push(d);
    entry.series.push(d.series);
  }
  return out;
}

/**
 * The pixel a row of a drawn series is at, as lassos and clicks test it:
 * where the mark says (a grouped bar's end, a rug's tick), or else at its
 * values, a span's middle, moved as the mark moved it (dodge, jitter);
 * undefined when it is not drawn.
 */
function anchorOf(entry: MarkParts, d: Drawn, row: number): readonly [number, number] | undefined {
  const { mark } = entry;
  const s = d.series;
  if (mark.spec.type === "bar") return barAnchor(mark as unknown as BarMark, entry, s, row);
  if (mark.place) return mark.place(s, row, entry.frame);
  if (!drawnRow(d, row)) return undefined;
  // A heatmap's cell is at its center, which its value need not be.
  if (mark.tooltip === "cell") return mark.pointAnchor!(s, row, entry.frame);
  const along = mark.tooltip === "y" ? "y" : "x";
  const low = s.range ? (along === "y" ? s.x0 : s.y0)?.[row] : undefined;
  const middle = (axis: "x" | "y") => {
    const at = drawnAt(d, axis, row);
    return low !== undefined && axis !== along ? (at + low) / 2 : at;
  };
  const [dx, dy] = mark.displace?.(s, row, entry.frame) ?? STILL;
  const px = d.x.map(middle("x")) + dx;
  const py = d.y.map(middle("y")) + dy;
  return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : undefined;
}

/**
 * Whether a row of a drawn series is drawn: placed on both axes (a band
 * for category axes), shown by its mark (a point whose encoded values are
 * there, a candle with its prices), and not inside an axis break.
 */
function drawnRow(d: Drawn, row: number): boolean {
  const { series: s, mark } = d;
  // Marks drawing along one axis (rugs) say where a row is, if anywhere.
  if (mark.place) {
    const frame = { x: d.x, y: d.y, plot: d.panel.plot } as unknown as Frame;
    return mark.place(s, row, frame) !== undefined;
  }
  // Placed by its scale: a band for category axes, a positive value on log
  // axes, where stacked areas draw their zeros at the low end.
  const placed = (value: number, scale: PositionScale, zero = false) =>
    scale.type === "band" ? value >= 0 : Number.isFinite(scale.map(value)) || (zero && value === 0);
  const [lowX, lowY] = [zeroAtLow(d, "x"), zeroAtLow(d, "y")];
  if (!placed(placeAt(s, "x", row), d.x, lowX) || !placed(placeAt(s, "y", row), d.y, lowY))
    return false;
  // Lower ends too, of ranges (error bars, bands) and of stacked areas (bars
  // without a placed base grow from the axis' end).
  const area = s.range || (mark.spec.type === "area" && stacked(mark));
  if (
    area &&
    ((s.y0 && !placed(s.y0[row]!, d.y, lowY)) || (s.x0 && !placed(s.x0[row]!, d.x, lowX)))
  )
    return false;
  if (d.x.breaks?.hides(placeAt(s, "x", row))) return false;
  // A heatmap's row without a value colors no cell.
  if (mark.tooltip === "cell" && !mark.summarizes && !Number.isFinite(cellValues(mark)[row]!))
    return false;
  // Rows `where` and `continuity.defined` leave out.
  if (s.features?.drawn?.(row) === false) return false;
  return mark.shows?.(s, row, d.y, d.x) ?? true;
}

/** The rows of drawn series whose point is inside a lasso, an outline in data values. */
function lassoed(
  drawn: readonly Drawn[],
  outline: NonNullable<Brushed["lasso"]>,
  table: Table,
  /** Whether an inset covers a panel at a pixel, where it draws nothing. */
  covered: (panel: string, px: number, py: number) => boolean,
  byField?: Map<string | undefined, number[]>,
): RowSet {
  const found: number[] = [];
  for (const entry of byMark(drawn)) {
    const { panel } = entry.parts[0]!;
    const { plot } = panel;
    const polygon = outline.map(([x, y]) => [panel.x.map(x), panel.y.map(y)] as const);
    const xs = polygon.map(([x]) => x);
    const ys = polygon.map(([, y]) => y);
    const [left, right] = [Math.min(...xs, plot.x + plot.width), Math.max(...xs, plot.x)];
    const [top, bottom] = [Math.min(...ys, plot.y + plot.height), Math.max(...ys, plot.y)];
    // Only the plot's part of the outline selects: what is outside the plot is not drawn.
    const box = {
      left: Math.max(left, plot.x),
      right: Math.min(right, plot.x + plot.width),
      top: Math.max(top, plot.y),
      bottom: Math.min(bottom, plot.y + plot.height),
    };
    for (const d of entry.parts) {
      if (d.hidden) continue;
      const s = d.series;
      const field = valueFieldOf(s);
      let ofField = byField?.get(field);
      if (byField && !ofField) {
        ofField = [];
        byField.set(field, ofField);
      }
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        const point = anchorOf(entry, d, row);
        if (!point) continue;
        const [px, py] = point;
        if (px < box.left || px > box.right || py < box.top || py > box.bottom) continue;
        if (!inside(polygon, px, py) || covered(panel.key, px, py)) continue;
        found.push(row);
        ofField?.push(row);
      }
    }
  }
  return new RowSet(table).addAll(found);
}

/** Whether a pixel is inside a polygon, by the even-odd rule. */
function inside(polygon: readonly (readonly [number, number])[], px: number, py: number): boolean {
  let odd = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

/** Rows a click or the keyboard selects: those of one point of a mark over `table`. */
export interface PointRows {
  table: Table;
  rows: Uint32Array;
  /** The value field of the point's series: the rows behind its value, through lineage. */
  field?: string | undefined;
}

/**
 * The key of the panel holding a pixel (anywhere in a chart of one) that a
 * layout mark drew, whose layout says what its items stand for.
 */
function layoutAt(model: ChartModel, px: number, py: number): string | undefined {
  const panels = model.items?.panels ?? [];
  if (model.layout) return panels[0]?.key;
  return panels.find(({ key, plot }) => contains(plot, px, py) && !model.coveredAt(key, px, py))
    ?.key;
}

/**
 * The rows of one of `tables` that a layout mark's item drawn in `panel`
 * stands for, or null for none of theirs.
 */
function itemRows(
  model: ChartModel,
  panel: string,
  tables: ReadonlySet<Table>,
  key: string,
): PointRows | null {
  for (const table of tables) {
    const rows = model.items!.rowsAt(key, table, panel);
    if (rows) return { table, rows: Uint32Array.from(rows), field: valueField(model, key) };
  }
  return null;
}

/** The value field of the layout mark an item's key names: what its rows stand behind, through lineage. */
function valueField(model: ChartModel, key: string): string | undefined {
  const mark = (JSON.parse(key) as unknown[])[0];
  const marks = model.config.marks as readonly { spec: { id?: string; value?: unknown } }[];
  const value = (typeof mark === "number" ? marks[mark] : marks.find((m) => m.spec.id === mark))
    ?.spec.value;
  return typeof value === "string" ? value : undefined;
}

/**
 * What a click at a pixel is on among marks over `tables`, as the chart
 * picks it (model/pick.ts), before its rows are read: a layout mark's item
 * the inspection reads there, or the topmost item picked, inside a bar,
 * bin, box, violin, or cell, or within reach of a point or a line's
 * observation, in its panel. Undefined over none.
 */
export function clickedOn(
  model: ChartModel,
  tables: ReadonlySet<Table>,
  px: number,
  py: number,
): { layout: string; key: string } | { picked: Picked; panel: DrawnPanel } | undefined {
  const layout = layoutAt(model, px, py);
  if (layout !== undefined) {
    const inspection = model.inspect(px, py);
    return inspection?.axis === "item" ? { layout, key: inspection.key } : undefined;
  }
  const picked = model.picker?.(
    px,
    py,
    (mark) =>
      mark.spec.pick !== false &&
      !!mark.table &&
      tables.has(mark.table) &&
      !UNCLICKED.has(mark.spec.type),
  );
  const panel = picked && model.panels().find(({ key }) => key === picked.drawn.panel);
  return panel && { picked: picked!, panel };
}

/**
 * The rows of the item drawn under a pixel, among marks over `tables` (see
 * `clickedOn`). Undefined over none; null over a layout mark's item that
 * stands for none of their rows.
 */
export function clickedRows(
  model: ChartModel,
  tables: ReadonlySet<Table>,
  px: number,
  py: number,
): PointRows | null | undefined {
  const on = clickedOn(model, tables, px, py);
  if (!on) return undefined;
  if ("layout" in on) return itemRows(model, on.layout, tables, on.key);
  const { picked, panel } = on;
  const { part } = picked.item;
  const point = part.kind === "row" ? part.series : part.point;
  // An annotation's row is no series point.
  if (!point)
    return part.kind === "row"
      ? { table: part.table, rows: Uint32Array.of(part.position) }
      : undefined;
  return rowsOf(model, model.markOf(point.series)!, point.series, point.position, panel);
}

/** The scales a bar mark's bars are placed along and measured across, and the shown series. */
function barAxes(mark: BarMark, entry: MarkParts) {
  const { frame } = entry;
  const horizontal = mark.tooltip === "y";
  return {
    horizontal,
    along: horizontal ? frame.y : frame.x,
    across: horizontal ? frame.x : frame.y,
    visible: entry.series.filter((s) => !frame.hidden.has(s.key)),
  };
}

/** The middle of a bar's end, where lassos find it, among its grouped neighbors. */
function barAnchor(
  mark: BarMark,
  entry: MarkParts,
  s: Series,
  row: number,
): readonly [number, number] | undefined {
  const { horizontal, along, across, visible } = barAxes(mark, entry);
  const ends = visible.includes(s) ? mark.ends(s, row, along, across) : undefined;
  if (!ends) return undefined;
  // Standing apart, or in its column's lane (see marks/bar-columns.ts).
  const { center, tip } = ends;
  const placement = mark.placement(visible, along, entry.frame);
  const middle = placement.start(s, center) + placement.thickness(s, center) / 2;
  return horizontal ? [tip, middle] : [middle, tip];
}

function contains(plot: DrawnPanel["plot"], px: number, py: number): boolean {
  return px >= plot.x && px <= plot.x + plot.width && py >= plot.y && py <= plot.y + plot.height;
}

/**
 * The rows the keyboard cursor is on: the point at `position` of the
 * series keyed `key` in panel `panel`, when its mark is over one of `tables`.
 */
export function cursorRows(
  model: ChartModel,
  tables: ReadonlySet<Table>,
  cursor: { panel: string; key: string; position: number },
): PointRows | undefined {
  // A layout mark's panel: its item's rows there.
  const { items } = model;
  if (items?.panels.some(({ key }) => key === cursor.panel))
    return itemRows(model, cursor.panel, tables, cursor.key) ?? undefined;
  const panel = model.panels().find(({ key }) => key === cursor.panel);
  const drawn = panel && drawnIn(model, [panel]).find((d) => d.series.key === cursor.key);
  if (!drawn?.mark.table || !tables.has(drawn.mark.table) || drawn.hidden) return undefined;
  if (UNCLICKED.has(drawn.mark.spec.type)) return undefined;
  const { position } = cursor;
  if (!(position >= 0 && position < drawn.series.length)) return undefined;
  if (!drawnRow(drawn, rowOf(drawn.series, position))) return undefined;
  return rowsOf(model, drawn.mark, drawn.series, cursor.position, panel!);
}

/**
 * The table rows a point of a series is: its row, the rows a summary's
 * point summarizes (a bin, a group) in its panel, or every row of a
 * heatmap's cell.
 */
function rowsOf(
  model: ChartModel,
  mark: Mark,
  series: Series,
  position: number,
  panel: DrawnPanel,
): PointRows {
  return {
    table: mark.table!,
    rows: pointRows(model, mark, series, position, panel),
    field: valueFieldOf(series),
  };
}

/**
 * The field a series' values stand for, whose rows its points stand
 * behind through lineage: none for a band, which stands for both its ends.
 */
export function valueFieldOf(s: Series): string | undefined {
  return s.range ? undefined : s.field;
}
