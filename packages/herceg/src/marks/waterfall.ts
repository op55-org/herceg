// Waterfalls: a running total carried across positions, each row a step
// from the total before it (see `WaterfallSpec`). The mark walks its rows
// in position order (band order on a category axis), once per revision of
// its rows and per facet panel, each panel a waterfall of its own, before
// anything is cut to a view, and keeps each row's body: where it starts
// and ends along the value axis, the end being the balance after it.
// Drawing, picking, inspection, selections, and the text alternative read
// those bodies.

import { bisect } from "../data/bisect.ts";
import type { NumericArray } from "../data/column.ts";
import type { RowView } from "../data/row-view.ts";
import type { CategoryField, NumberField, PositionField, Schema, Table } from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { textDrawing } from "../draw/labels.ts";
import { rectDrawing } from "../draw/rect.ts";
import { segmentDrawing } from "../draw/segments.ts";
import { symbolPath } from "../draw/symbols.ts";
import { numberFormatter } from "../format/format.ts";
import { estimateText } from "../layout/text.ts";
import { type Breaks, mapValue } from "../lod/m4.ts";
import { clearDomain } from "../model/clearance.ts";
import type { LegendPart } from "../model/legend.ts";
import { type Nearest, settle } from "../model/nearest.ts";
import type { Tally } from "../model/omissions.ts";
import { WATERFALL_NAMES } from "../options/names.ts";
import { made, refuseUnknown } from "../options/refuse.ts";
import {
  type Geometry,
  MOVING_BARS,
  type RectGeometry,
  type SegmentGeometry,
  type TextGeometry,
} from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";
import type { Clip, Frozen, WaterfallSpec } from "../spec/spec.ts";
import type { SelectionLooks } from "../spec/state.ts";
import { cssFont } from "../style/style.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { bandShare } from "./band-slots.ts";
import { refuseColor } from "./colored.ts";
import { STILL } from "./dodge.ts";
import type { ItemKeyed } from "./encoding.ts";
import { namesBy } from "./item-names.ts";
import { keyLegend } from "./legend-parts.ts";
import { definedFields } from "./line.ts";
import {
  type AxisFormat,
  type BandContext,
  type BandList,
  type Bands,
  bandIndices,
  buildSeries,
  CATEGORY,
  checkItemKey,
  type Dodging,
  type Frame,
  fieldBands,
  frozen,
  type Hit,
  type MARK,
  type Mark,
  type MarkKey,
  type MarkSources,
  NUMERIC,
  type Palette,
  painted,
  requireField,
  rowBuffer,
  type SelectionDrawing,
  SeriesSplitter,
  type SummaryContext,
  type TableMark,
} from "./mark.ts";
import { isRowView, type MarkRows, rowsOf } from "./rows.ts";
import { rowOf, type Series } from "./series.ts";
import { clipBox, distanceToCut } from "./shapes.ts";
import { Slots } from "./slots.ts";
import { checkTooltip, type MarkTooltip } from "./tooltip-fields.ts";

/** What a step's `measure` says it does. */
export type WaterfallMeasure = "relative" | "absolute" | "total";

/** What a waterfall's labels write: each step's amount, the balance after it, or both. */
export interface WaterfallLabels {
  /** "step" (the default): the amount; "total": the balance after it; "both". */
  value?: "step" | "total" | "both";
}

interface WaterfallStyle<S extends Schema> extends ItemKeyed<S>, SelectionLooks {
  /**
   * A category field of each step's role: "relative" (add the amount),
   * "absolute" (reset the total to it), or "total" (draw the total so far,
   * its amount ignored). Without it, every step is relative.
   */
  measure?: CategoryField<S>;
  /** Color of steps that rise or stay level; the theme's `rise` by default. */
  rise?: string;
  /** Color of steps that fall; the theme's `fall` by default. */
  fall?: string;
  /** Color of totals and resets; the theme's `muted` by default. */
  totalColor?: string;
  /** Lines carrying the balance from each body to the next; true by default. */
  connectors?: boolean;
  /**
   * Write each step's value at its body: `true` (its amount), or which
   * value. Totals and resets write their balance. Labels that do not fit
   * are left out.
   */
  labels?: boolean | WaterfallLabels;
  label?: string;
  /** With the chart's `facet`, draw all rows in every panel instead of splitting them. */
  facet?: "repeat";
  /**
   * What the mark's drawing is cut to: "plot", "chart", or false for
   * nothing. Without it, data is cut to the plot and labels are drawn whole.
   */
  clip?: Clip;
  /** Where it is drawn among the panel's marks: higher above lower; 0 by default. */
  zIndex?: number;
  /** `false`: the pointer passes through the marks: clicks, hover, and context menus pick what is under them. */
  pick?: boolean;
  /** `false`: tooltips, hover, and the keyboard leave the marks out. */
  inspect?: boolean;
  /** With the chart's `panels`, the id of the panel to draw in, or "*" for every panel. */
  panel?: string;
  /** `false` leaves the mark's key of colors out of the chart's legends. */
  legend?: false;
  /** Fields of the row tooltips show besides the mark's values. */
  tooltip?: MarkTooltip<S>;
  id?: string;
}

/** Steps standing on x, their amounts along y. */
export interface VerticalWaterfallOptions<S extends Schema> extends WaterfallStyle<S> {
  /** "x": steps stand on x, whatever y is; so by default unless y is a category. */
  orient?: "x";
  /** Time, number, or category field the steps stand at. */
  x: PositionField<S>;
  /** Each step's amount. */
  y: NumberField<S>;
  /** The y axis the balances are on: "left" (default) or "right", the chart's `yRight`. */
  axis?: "left" | "right";
}

/**
 * Steps standing on y, their amounts along x: a category y makes them so,
 * or `orient: "y"` on a number or time y.
 */
export type HorizontalWaterfallOptions<S extends Schema> = WaterfallStyle<S> & {
  /** Each step's amount. */
  x: NumberField<S>;
  /** Positions along y are on the left axis. */
  axis?: "left";
} & ({ orient: "y"; y: PositionField<S> } | { orient?: never; y: CategoryField<S> });

export type WaterfallOptions<S extends Schema> =
  | VerticalWaterfallOptions<S>
  | HorizontalWaterfallOptions<S>;

/** Rows a walk leaves out, and each role a row it draws plays. */
const NONE = 0;
const RELATIVE = 1;
const ABSOLUTE = 2;
const TOTAL = 3;
/** A measure that is no role, which the walk refuses. */
const UNKNOWN = 255;

const ROLES: Record<string, number> = { relative: RELATIVE, absolute: ABSOLUTE, total: TOTAL };

/**
 * What a walk found of each row of the mark's table (rows it did not walk
 * left as they were): its body, from `start` to `end` (the balance after
 * it) along the value axis; its role (NONE for rows left out); and the
 * row whose balance its connector carries in, or -1.
 */
interface Walk {
  start: Float64Array;
  end: Float64Array;
  role: Uint8Array;
  from: Int32Array;
}

/** Each series' walk, by its array of ends (its values), which copies of it share. */
const walks = new WeakMap<NumericArray, Walk>();

function newWalk(length: number): Walk {
  return {
    start: new Float64Array(length).fill(Number.NaN),
    end: new Float64Array(length).fill(Number.NaN),
    role: new Uint8Array(length),
    from: new Int32Array(length).fill(-1),
  };
}

/** Options a waterfall refuses, with what to do instead. */
const REFUSED: Record<string, string> = {
  series:
    "a waterfall carries one balance across positions; remove series, or facet the chart to draw one waterfall per group",
  stack: "a waterfall carries one balance across positions; remove stack, or use a bar mark",
  dodge: "a waterfall stands alone in its slot of each band; remove dodge",
};

/**
 * Refuses the options of bars a waterfall does not take (specs are refused
 * by the validator, spec/validate.ts).
 */
function refuseOptions(options: object): void {
  refuseColor(options, "waterfall");
  for (const name of Object.keys(REFUSED))
    if ((options as Record<string, unknown>)[name] !== undefined)
      throw new ChartError({
        code: "unsupported",
        path: name,
        message: `waterfall ${name}: ${REFUSED[name]}`,
      });
}

/** Default label numbers: as bars write theirs, whole numbers to two decimals, small ones to three digits. */
function labelFormat(locale: string | undefined): (value: number) => string {
  const whole = numberFormatter({ maximumFractionDigits: 2 }, locale);
  const small = numberFormatter({ maximumSignificantDigits: 3 }, locale);
  return (value) => (Math.abs(value) >= 1 || value === 0 ? whole(value) : small(value));
}

/** A step's amount as written: rises with a plus sign. */
function signed(value: number, write: (value: number) => string): string {
  return value > 0 ? `+${write(value)}` : write(value);
}

/** Pixels between a body's end and its label. */
const LABEL_GAP = 4;

/** What one body is drawn as: its rectangle in pixels, and its tip and root along the value axis. */
interface Body {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Center across the position axis. */
  center: number;
  tip: number;
  root: number;
}

/** What `body` returns, reused rather than allocated per row. */
const placed: Body = { left: 0, top: 0, width: 0, height: 0, center: 0, tip: 0, root: 0 };

/**
 * A waterfall: steps carrying one balance across positions. Steps that
 * rise or stay level are drawn in `rise`, falling ones in `fall`, totals
 * and resets in `totalColor`, which a key in the legend explains;
 * connectors carry the balance from each body to the next. Each row is an
 * item, picked and selected as bars are; inspection reads its step and
 * the balance after it.
 */
export class WaterfallMark implements Mark<Frozen<WaterfallSpec>> {
  declare readonly [MARK]: true;
  readonly spec: Frozen<WaterfallSpec>;
  readonly table: Table<Schema>;
  /** The view of `table` whose rows the mark draws, when it draws only some (see `rowsOf`). */
  readonly view: RowView | undefined;
  readonly tooltip: "x" | "y";
  readonly zero: "x" | "y";
  readonly bandPadding = 0.2;
  /** Automatic padding's solver, which keeps room for labels (see `headroom`). */
  readonly clearDomain = clearDomain;
  readonly legendScales = ["key"] as const;
  readonly itemPosition: string;
  /** Its one series stands for its amounts; items are named by their positions, as bars' are. */
  readonly identity: MarkSources;
  readonly dodging: Dodging | undefined;
  readonly categorical: boolean;
  /** Steps stand on y, their amounts along x. */
  readonly horizontal: boolean;
  /** The field steps stand at, and the field of their amounts. */
  readonly position: string;
  readonly amount: string;
  readonly #split: SeriesSplitter;
  readonly #slots: Slots | undefined;
  /** The rows in position order, while the rows and band places are unchanged. */
  #order:
    | { rows: MarkRows; positions: NumericArray; order: Uint32Array; ascending: boolean }
    | undefined;
  /** The whole table's walk, while its rows and band places are unchanged. */
  #walk: { rows: MarkRows; positions: NumericArray; walk: Walk } | undefined;
  /** Facet panels' walk, while the table, their rows, and band places are unchanged. */
  #panelWalk:
    | { version: number; rows: (Uint32Array | undefined)[]; positions: NumericArray; walk: Walk }
    | undefined;
  #formatter: { locale: string | undefined; format: (value: number) => string } | undefined;

  constructor(input: WaterfallSpec, table: Table<Schema>, view?: RowView) {
    const { orient, labels, connectors } = input;
    if (orient !== undefined && orient !== "x" && orient !== "y")
      throw new RangeError(
        `waterfall orient: expected "x" or "y"; received ${JSON.stringify(orient)}`,
      );
    if (connectors !== undefined && typeof connectors !== "boolean")
      throw new TypeError(
        `waterfall connectors: expected true or false; received ${JSON.stringify(connectors)}`,
      );
    const value = typeof labels === "object" && labels !== null ? labels.value : undefined;
    if (
      (labels !== undefined && typeof labels !== "boolean" && typeof labels !== "object") ||
      labels === null ||
      (value !== undefined && value !== "step" && value !== "total" && value !== "both")
    )
      throw new ChartError({
        code: "invalid-option",
        path: typeof labels === "object" && labels !== null ? "labels.value" : "labels",
        message: `waterfall labels: expected true, false, or { value: "step", "total", or "both" }; received ${JSON.stringify(labels)}`,
      });
    this.spec = frozen(input);
    checkTooltip(table, this.spec.tooltip, "waterfall");
    checkItemKey(table, this.spec.itemKey, "waterfall");
    const spec = this.spec;
    this.table = table;
    this.view = view;
    const kind = (field: string) => (table.has(field) ? table.kind(field) : undefined);
    this.horizontal = orient ? orient === "y" : kind(spec.y) === "category";
    const along = this.horizontal ? "y" : "x";
    const across = this.horizontal ? "x" : "y";
    this.position = spec[along];
    this.amount = spec[across];
    if (orient !== undefined && kind(this.amount) === "category")
      throw new Error(
        `waterfall orient: "${orient}" makes ${across} the amounts, and "${this.amount}" holds categories; give orient: "${across}", or a number field as ${across}`,
      );
    requireField(table, this.position, [...NUMERIC, ...CATEGORY], `waterfall ${along}`);
    requireField(table, this.amount, ["number"], `waterfall ${across}`);
    if (spec.measure !== undefined)
      requireField(table, spec.measure, CATEGORY, "waterfall measure");
    this.tooltip = along;
    this.zero = across;
    this.itemPosition = this.position;
    this.identity = { values: [this.amount] };
    this.categorical = table.kind(this.position) === "category";
    this.#slots = this.categorical ? undefined : new Slots(() => this.rows(), this.position);
    this.#split = new SeriesSplitter(
      () => this.rows(),
      undefined,
      [this.amount],
      undefined,
      spec.label ?? this.amount,
    );
    // One slot of each band, beside other marks', on a category axis.
    this.dodging = this.categorical
      ? { along, owner: true, group: undefined, apart: false }
      : undefined;
  }

  #rows: MarkRows | undefined;

  /** What the mark reads of its table now (see marks/rows.ts). */
  rows(): MarkRows {
    this.#rows = rowsOf(this.view ?? this.table, this.#rows);
    return this.#rows;
  }

  get along(): "x" | "y" {
    return this.tooltip;
  }

  channelKind(axis: "x" | "y") {
    return axis === this.along ? this.table.kind(this.position) : "number";
  }

  bands(axis: "x" | "y", context: BandContext): BandList | undefined {
    return axis === this.along && this.categorical
      ? fieldBands(this.rows(), this.position, context)
      : undefined;
  }

  series(
    key: MarkKey,
    palette: Palette,
    _hidden: ReadonlySet<string>,
    bands: Bands,
    context: BandContext,
    split = false,
  ): Series[] {
    const { table, spec } = this;
    const rows = this.rows();
    const positions = this.categorical
      ? bandIndices(rows, this.position, this.along, bands[this.along]?.keys ?? [], context)
      : table.numbers(this.position as never);
    const color = painted(context.paint, spec.rise, "waterfall rise") ?? context.theme.rise;
    const [s] = buildSeries(table, this.#split.sources(context), positions, key, palette, color);
    if (!s) return [];
    // Rows in position order, which facets keep within each panel; rows
    // without a position last.
    const { order, ascending } = this.#ordered(rows, positions);
    s.rows = order;
    s.length = order.length;
    // Number and time positions ascend along x, unless a row has none.
    s.sorted = ascending && !this.horizontal;
    s.field = undefined;
    // Facets walk each panel apart (`stackPanels`), a whole table here;
    // the walk of the other way lets its arrays go.
    if (split) {
      this.#walk = undefined;
      if (this.horizontal) [s.x, s.y, s.ySorted] = [s.y, s.x, false];
    } else {
      this.#panelWalk = undefined;
      this.#place(s, positions, this.#wholeWalk(rows, positions, order));
    }
    return [s];
  }

  /**
   * The mark's rows in position order (see `ordered`), and whether their
   * positions are numbers or times that all ascend: kept while the rows
   * and band places are, so facets and walks keep theirs too.
   */
  #ordered(rows: MarkRows, positions: NumericArray) {
    const kept = this.#order;
    if (kept?.rows === rows && kept.positions === positions) return kept;
    const order = ordered(rows, positions, this.categorical);
    const last = order.length > 0 ? positions[order[order.length - 1]!]! : 0;
    const ascending = !this.categorical && Number.isFinite(last);
    this.#order = { rows, positions, order, ascending };
    return this.#order;
  }

  /** The whole table's walk, kept while its rows and band places are. */
  #wholeWalk(rows: MarkRows, positions: NumericArray, order: Uint32Array): Walk {
    const kept = this.#walk;
    if (kept?.rows === rows && kept.positions === positions) return kept.walk;
    const walk = newWalk(this.table.length);
    this.#walkRows(order, positions, walk);
    this.#walk = { rows, positions, walk };
    return walk;
  }

  /** Points `s` at `walk`: its positions along the mark's axis, its balances across. */
  #place(s: Series, positions: NumericArray, walk: Walk): void {
    walks.set(walk.end, walk);
    s.values = walk.end;
    s.range = false;
    if (this.horizontal) {
      // Balances along x ascend nowhere in particular.
      [s.x, s.x0, s.y, s.y0, s.ySorted] = [walk.end, walk.start, positions, undefined, false];
      s.sorted = false;
    } else {
      [s.y, s.y0] = [walk.end, walk.start];
    }
  }

  /**
   * Walks each facet panel's rows apart, a waterfall each: panels hold
   * disjoint rows, so one walk's arrays hold every panel's.
   */
  stackPanels(panels: readonly (readonly Series[])[]): void {
    const series = panels.map((list) => list[0]);
    const first = series.find((s) => s !== undefined);
    if (!first) return;
    const positions = this.horizontal ? first.y : first.x;
    const rows = series.map((s) => s?.rows);
    const kept = this.#panelWalk;
    let walk = kept?.walk;
    if (
      !kept ||
      kept.version !== this.table.version ||
      kept.positions !== positions ||
      kept.rows.length !== rows.length ||
      kept.rows.some((r, i) => r !== rows[i])
    ) {
      walk = newWalk(this.table.length);
      for (const s of series) if (s?.rows) this.#walkRows(s.rows, positions, walk);
      this.#panelWalk = { version: this.table.version, rows, positions, walk };
    }
    for (const s of series) if (s) this.#place(s, positions, walk!);
  }

  /**
   * Walks `order`, rows in position order, carrying the balance: from
   * zero, a relative step adds its amount, an absolute one resets the
   * balance to it, and a total draws the balance so far from zero. A row
   * missing its position, role, or amount, or whose balance overflows, is
   * left out, its balance carried past it; connectors break there and
   * before resets.
   */
  #walkRows(order: Uint32Array, positions: NumericArray, walk: Walk): void {
    const { table, spec } = this;
    const amounts = table.numbers(this.amount as never);
    const roles = spec.measure === undefined ? undefined : this.#roles();
    const codes = roles && table.categories(spec.measure as never).codes;
    let balance = 0;
    let previous = -1;
    let joins = true;
    let lastRow = -1;
    for (let k = 0; k < order.length; k++) {
      const row = order[k]!;
      const at = positions[row]!;
      if (this.categorical ? !(at >= 0) : !Number.isFinite(at)) break;
      if (lastRow >= 0 && at === positions[lastRow]) throw this.#duplicate(lastRow, row);
      lastRow = row;
      const code = codes ? codes[row]! : 0;
      const role = roles ? (code < 0 ? NONE : roles[code]!) : RELATIVE;
      if (role === UNKNOWN) throw this.#unknownRole(row);
      const amount = amounts[row]!;
      let start = 0;
      let end = balance;
      if (role === RELATIVE) [start, end] = [balance, balance + amount];
      else if (role === ABSOLUTE) end = amount;
      // A row missing its role or amount, or whose balance overflows, is left out.
      if (role === NONE || !Number.isFinite(end)) {
        joins = false;
        continue;
      }
      balance = end;
      walk.start[row] = start;
      walk.end[row] = end;
      walk.role[row] = role;
      walk.from[row] = joins && previous >= 0 && role !== ABSOLUTE ? previous : -1;
      previous = row;
      joins = true;
    }
  }

  /** Each measure category's role, UNKNOWN for a category that is none. */
  #roles(): Uint8Array {
    const { dictionary } = this.table.categories(this.spec.measure as never);
    return Uint8Array.from(dictionary, (name) =>
      Object.hasOwn(ROLES, name) ? ROLES[name]! : UNKNOWN,
    );
  }

  #unknownRole(row: number): ChartError {
    const field = this.spec.measure!;
    const { codes, dictionary } = this.table.categories(field as never);
    return new ChartError({
      code: "field-type",
      path: "measure",
      message: `waterfall measure: row ${row} of "${field}" holds ${JSON.stringify(dictionary[codes[row]!])}; a step's measure is "relative", "absolute", or "total"`,
    });
  }

  #duplicate(first: number, second: number): ChartError {
    const field = this.position;
    return new ChartError({
      code: "field-type",
      path: this.along,
      message: `waterfall ${this.along}: rows ${first} and ${second} both stand at ${this.#positionText(second)}; a waterfall takes one step per position, so total them first, or give each its own ${field}`,
    });
  }

  /** A row's position as an error names it. */
  #positionText(row: number): string {
    const field = this.position;
    const kind = this.table.kind(field);
    if (kind === "category") {
      const { codes, dictionary } = this.table.categories(field as never);
      return JSON.stringify(dictionary[codes[row]!]);
    }
    const value = this.table.numbers(field as never)[row]!;
    return kind === "time" ? new Date(value).toISOString() : String(value);
  }

  /** Refuses axes a waterfall cannot be drawn on. */
  #checkAxis(axis: "x" | "y", log: boolean, breaks: Breaks | undefined): void {
    if (log)
      throw new ChartError({
        code: "unsupported",
        path: `${axis}.type`,
        message: `${axis}.type: a waterfall's steps stand on zero and its balance may cross it, which a log axis cannot place; use a linear axis`,
      });
    if (breaks)
      throw new ChartError({
        code: "unsupported",
        path: `${axis}.breaks`,
        message: `${axis}.breaks: a waterfall carries its balance across every position, which breaks would hide; drop ${axis}.breaks`,
      });
  }

  xExtent(series: readonly Series[], log: boolean, breaks?: Breaks) {
    this.#checkAxis("x", log, breaks);
    return this.horizontal ? this.#balances(series, -Infinity, Infinity) : this.#positions(series);
  }

  yExtent(series: readonly Series[], x0: number, x1: number, log: boolean, breaks?: Breaks) {
    this.#checkAxis("y", log, breaks);
    if (this.horizontal) return this.#positions(series);
    return this.categorical
      ? this.#balances(series, -Infinity, Infinity)
      : this.#balances(series, Math.min(x0, x1), Math.max(x0, x1));
  }

  /** The positions' extent, half a slot of room at each end; none on a category axis. */
  #positions(series: readonly Series[]): readonly [number, number] | undefined {
    if (!this.#slots) return undefined;
    let min = Infinity;
    let max = -Infinity;
    for (const s of series) {
      const positions = this.horizontal ? s.y : s.x;
      const walk = this.#walkOf(s);
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        if (walk?.role[row] === NONE) continue;
        const at = positions[row]!;
        if (at < min) min = at;
        if (at > max) max = at;
      }
    }
    return min <= max ? this.#slots.pad([min, max], false) : undefined;
  }

  /** The least and greatest end of bodies standing within [lo, hi]. */
  #balances(series: readonly Series[], lo: number, hi: number) {
    let min = Infinity;
    let max = -Infinity;
    for (const s of series) {
      const walk = this.#walkOf(s);
      if (!walk) continue;
      const positions = this.horizontal ? s.y : s.x;
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        if (walk.role[row] === NONE) continue;
        const at = positions[row]!;
        if (!(at >= lo && at <= hi)) continue;
        const a = walk.start[row]!;
        const b = walk.end[row]!;
        min = Math.min(min, a, b);
        max = Math.max(max, a, b);
      }
    }
    return min <= max ? ([min, max] as const) : undefined;
  }

  #walkOf(s: Series): Walk | undefined {
    return walks.get(this.horizontal ? s.x : s.y);
  }

  /** A series' slot across its positions: its center's offset from theirs, and its width. */
  #slot(s: Series, frame: Pick<Frame, "x" | "y" | "groupSeries">) {
    const along = frame[this.along];
    if (this.categorical) return bandShare(this, s, frame, along.bandwidth ?? 0);
    return { center: 0, width: this.#slots!.width(along) };
  }

  /**
   * Where row `row`'s body is drawn (an object reused by the next call),
   * given its series' slot; undefined for a row the walk left out.
   */
  body(s: Series, row: number, frame: Frame, slot: { center: number; width: number }) {
    const walk = this.#walkOf(s);
    if (!walk || walk.role[row] === NONE) return undefined;
    const horizontal = this.horizontal;
    const [along, across] = horizontal ? [frame.y, frame.x] : [frame.x, frame.y];
    const band = (horizontal ? s.y : s.x)[row]!;
    // On a panel's own categories, chart bands are read through their places.
    const places = s.places?.[this.along];
    const at = places ? places.at(band) : band;
    if (this.categorical && at < 0) return undefined;
    const center = along.map(at) + slot.center;
    const root = across.map(walk.start[row]!);
    const tip = across.map(walk.end[row]!);
    if (!(Number.isFinite(center) && Number.isFinite(root) && Number.isFinite(tip)))
      return undefined;
    // A step that changes nothing still shows, as a line a pixel thick.
    const low = Math.min(root, tip);
    const length = Math.max(1, Math.abs(tip - root));
    const { width } = slot;
    placed.center = center;
    placed.root = root;
    placed.tip = tip;
    if (horizontal) {
      placed.left = Math.abs(tip - root) < 1 ? tip - 0.5 : low;
      placed.top = center - width / 2;
      placed.width = length;
      placed.height = width;
    } else {
      placed.left = center - width / 2;
      placed.top = Math.abs(tip - root) < 1 ? tip - 0.5 : low;
      placed.width = width;
      placed.height = length;
    }
    return placed;
  }

  /** The colors of rises, falls, and totals and resets. */
  #colors(frame: { theme: Theme; paint: PaintReader }): readonly [string, string, string] {
    const { spec } = this;
    const { theme, paint } = frame;
    return [
      painted(paint, spec.rise, "waterfall rise") ?? theme.rise,
      painted(paint, spec.fall, "waterfall fall") ?? theme.fall,
      painted(paint, spec.totalColor, "waterfall totalColor") ?? theme.muted,
    ];
  }

  /**
   * Which color a row is drawn in: 0 rising or level, 1 falling, 2 a total
   * or reset. A step's direction is its amount's sign, which a sum of large
   * balances may round away.
   */
  #paintOf(walk: Walk, row: number): 0 | 1 | 2 {
    if (walk.role[row] !== RELATIVE) return 2;
    return this.#amounts()[row]! >= 0 ? 0 : 1;
  }

  /** Each row's amount, as the table holds it. */
  #amounts(): NumericArray {
    return this.table.numbers(this.amount as never);
  }

  /**
   * Bodies in three colors, connectors under them, and labels over them.
   * Parts of a series drawn apart (a highlight's) draw their bodies alone.
   */
  geometry(series: readonly Series[], frame: Frame): Geometry[] {
    return this.#drawn(series, frame, true);
  }

  /**
   * Each shown series' connectors, bodies (unless not `bodies`), and
   * labels; a part of a series (`whole`) draws its bodies alone.
   */
  #drawn(series: readonly Series[], frame: Frame, bodies: boolean): Geometry[] {
    const out: Geometry[] = [];
    for (const s of series) {
      if (frame.hidden.has(s.key)) continue;
      const walk = this.#walkOf(s);
      if (!walk) continue;
      const whole = s.whole === undefined;
      const slot = this.#slot(s, frame);
      if (whole && this.spec.connectors !== false) out.push(this.#connectors(s, walk, frame, slot));
      if (bodies) out.push(...this.#bodies(s, walk, frame, slot));
      if (whole && this.spec.labels) out.push(...this.#labels(s, walk, frame, slot));
    }
    return out;
  }

  /** A series' bodies, a rectangle geometry for each paint. */
  #bodies(
    s: Series,
    walk: Walk,
    frame: Frame,
    slot: { center: number; width: number },
  ): RectGeometry[] {
    const colors = this.#colors(frame);
    // Charts that animate changed values learn each body's name and where it ends.
    const keyed = !!frame.keyed;
    // The paints share buffers as long as their steps, each its own part
    // of them, so steps changing paint leave no buffer behind.
    const sizes = [0, 0, 0];
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      if (walk.role[row] !== NONE) sizes[this.#paintOf(walk, row)]!++;
    }
    const starts = [0, sizes[0]!, sizes[0]! + sizes[1]!];
    const steps = starts[2]! + sizes[2]!;
    const parts = <T extends Float32Array | Uint32Array>(all: T, each: number) =>
      starts.map((start, paint) => all.subarray(start * each, (start + sizes[paint]!) * each) as T);
    const rects = parts(frame.floats(s.key, "bodies", steps * 4), 4);
    const drawn = parts(rowBuffer(frame, s.key, "rows", steps), 1);
    const counts = [0, 0, 0];
    const moving = keyed && s.length <= MOVING_BARS;
    const names = moving ? [[], [], []].map(() => [] as (string | number)[]) : undefined;
    const spans = moving ? parts(frame.floats(s.key, "spans", steps * 2), 2) : undefined;
    const nameOf = moving ? this.#names() : undefined;
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      const body = this.body(s, row, frame, slot);
      if (!body) continue;
      const paint = this.#paintOf(walk, row);
      const i = counts[paint]!++;
      const rect = rects[paint]!;
      rect[i * 4] = body.left;
      rect[i * 4 + 1] = body.top;
      rect[i * 4 + 2] = body.width;
      rect[i * 4 + 3] = body.height;
      drawn[paint]![i] = row;
      if (names) {
        names[paint]![i] = nameOf!(row, (this.horizontal ? s.y : s.x)[row]!);
        // Roots and tips at the drawn edges, so a step that changes
        // nothing keeps its pixel-thick line as it moves.
        const low = this.horizontal ? body.left : body.top;
        const high = low + (this.horizontal ? body.width : body.height);
        const rising = body.tip >= body.root;
        spans![paint]![i * 2] = rising ? low : high;
        spans![paint]![i * 2 + 1] = rising ? high : low;
      }
    }
    return [0, 1, 2].map((paint) => {
      const bars: RectGeometry = {
        kind: "rect",
        draw: rectDrawing,
        key: `${s.key}|${["rise", "fall", "total"][paint]}`,
        fill: colors[paint]!,
        fillOpacity: 1,
        rects: rects[paint]!,
        count: counts[paint]!,
        rows: drawn[paint],
      };
      if (names)
        bars.bars = { horizontal: this.horizontal, names: names[paint]!, span: spans![paint]! };
      return bars;
    });
  }

  /**
   * How a value transition names a row's body: by its `itemKey` value, else
   * by its position's (its category's name, read from its row because a
   * facet panel's own categories are not the chart's bands; or `at`, its
   * place's value).
   */
  #names(): (row: number, at: number) => string | number {
    const { itemKey } = this.spec;
    if (itemKey === undefined && !this.categorical) return (_row, at) => at;
    const named = namesBy(this.table, itemKey ?? this.position);
    return (row) => named(row);
  }

  /**
   * Lines carrying each step's balance in from the body before it: from
   * that body's edge facing it to its own, at the balance carried.
   */
  #connectors(
    s: Series,
    walk: Walk,
    frame: Frame,
    slot: { center: number; width: number },
  ): SegmentGeometry {
    const coords = frame.floats(s.key, "connectors", s.length * 4);
    const across = this.horizontal ? frame.x : frame.y;
    // Connectors carry the exact balance, independently of bounded body ends.
    const mapping = { ...across.mapping(), bounds: undefined };
    let count = 0;
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      const from = walk.from[row]!;
      if (from < 0) continue;
      const before = this.body(s, from, frame, slot);
      if (!before) continue;
      const a = before.center;
      const after = this.body(s, row, frame, slot);
      if (!after) continue;
      const b = after.center;
      const side = Math.sign(b - a) * (slot.width / 2);
      const level = mapValue(mapping, walk.end[from]!);
      if (!Number.isFinite(Math.fround(level))) continue;
      const [p, q] = [a + side, b - side];
      const at = count++ * 4;
      if (this.horizontal) {
        coords[at] = level;
        coords[at + 1] = p;
        coords[at + 2] = level;
        coords[at + 3] = q;
      } else {
        coords[at] = p;
        coords[at + 1] = level;
        coords[at + 2] = q;
        coords[at + 3] = level;
      }
    }
    return {
      kind: "segments",
      draw: segmentDrawing,
      key: `${s.key}|connectors`,
      stroke: frame.theme.muted,
      strokeWidth: 1,
      coords,
      count,
    };
  }

  /** The label formatter, kept while the locale is the same. */
  #format(locale: string | undefined): (value: number) => string {
    let cached = this.#formatter;
    if (!cached || cached.locale !== locale) {
      cached = { locale, format: labelFormat(locale) };
      this.#formatter = cached;
    }
    return cached.format;
  }

  /** A row's label text, as `labels` asks: totals and resets write their balance. */
  #labelText(walk: Walk, row: number, write: (value: number) => string): string {
    const labels = this.spec.labels;
    const value = (typeof labels === "object" && labels.value) || "step";
    const end = walk.end[row]!;
    if (walk.role[row] !== RELATIVE || value === "total") return write(end);
    const step = signed(this.#amounts()[row]!, write);
    return value === "both" ? `${step} · ${write(end)}` : step;
  }

  /**
   * Labels past each body's tip (or root, where the tip leaves no room), in
   * the theme's text, left out where they would run into their neighbors'
   * or leave the plot.
   */
  #labels(
    s: Series,
    walk: Walk,
    frame: Frame,
    slot: { center: number; width: number },
  ): TextGeometry[] {
    const { theme } = frame;
    // Labels are drawn whole, inside what the mark's drawing is cut to.
    const box = clipBox(this.spec.clip, frame);
    const write = this.#format(frame.locale);
    const font = cssFont(theme.font, theme.fontSize);
    const size = theme.fontSize;
    // How far apart neighboring bodies' centers are.
    const along = frame[this.along];
    const spacing = this.categorical
      ? Math.abs(along.map(1) - along.map(0))
      : this.#slots!.pixelGap(along);
    // Labels by their anchor: centered over vertical bodies, after or before horizontal ones.
    const groups = new Map<TextGeometry["anchor"], [x: number, y: number, text: string][]>();
    const add = (anchor: TextGeometry["anchor"], x: number, y: number, text: string) => {
      const items = groups.get(anchor) ?? [];
      items.push([x, y, text]);
      groups.set(anchor, items);
    };
    for (let k = 0; k < s.length; k++) {
      const row = rowOf(s, k);
      const body = this.body(s, row, frame, slot);
      if (!body) continue;
      const text = this.#labelText(walk, row, write);
      const { center, tip, root } = body;
      const width = frame.measure(text, font);
      // Wider labels would run into their neighbors'.
      if (this.horizontal ? size * 0.9 > slot.width : width + LABEL_GAP > spacing) continue;
      // A label's box, left and top, past `edge` and away from the body:
      // rightward or downward when `ahead`.
      const at = (edge: number, ahead: boolean): [number, number] =>
        this.horizontal
          ? [ahead ? edge + LABEL_GAP : edge - LABEL_GAP - width, center - size / 2]
          : [center - width / 2, ahead ? edge + LABEL_GAP : edge - LABEL_GAP - size];
      const inside = ([x, y]: [number, number]) =>
        x >= box.x &&
        x + width <= box.x + box.width &&
        y >= box.y &&
        y + size <= box.y + box.height;
      // Past the tip; where the plot has no room there (a fall ending near
      // zero, or a view zoomed in), past the root, which is as free; else
      // left out.
      const ahead = this.horizontal ? tip >= root : tip > root;
      const toward = inside(at(tip, ahead)) ? ahead : !ahead;
      const [x, y] = at(toward === ahead ? tip : root, toward);
      if (!inside([x, y])) continue;
      if (!this.horizontal) add("middle", center, y + size / 2, text);
      else if (toward) add("start", x, center, text);
      else add("end", x + width, center, text);
    }
    const halo = labelHalo(undefined, frame);
    return [...groups].map(([anchor, items]): TextGeometry => {
      const coords = frame.floats(s.key, `labels-${anchor}`, items.length * 2);
      items.forEach(([x, y], i) => {
        coords[i * 2] = x;
        coords[i * 2 + 1] = y;
      });
      return {
        kind: "text",
        draw: textDrawing,
        key: `${s.key}|labels-${anchor}`,
        attached: true,
        fill: theme.text,
        anchor,
        halo,
        coords,
        labels: items.map(([, , text]) => text),
        count: items.length,
      };
    });
  }

  /** Room past the bodies' ends for their labels. */
  headroom(series: readonly Series[], context: BandContext): number {
    if (!this.spec.labels || series.length === 0) return 0;
    const { theme } = context;
    if (!this.horizontal) return theme.fontSize + LABEL_GAP + 2;
    // Horizontal labels are as wide as their text: room for the widest.
    const write = this.#format(context.locale);
    const font = cssFont(theme.font, theme.fontSize);
    let widest = 0;
    for (const s of series) {
      const walk = this.#walkOf(s);
      if (!walk) continue;
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        if (walk.role[row] === NONE) continue;
        widest = Math.max(widest, estimateText(this.#labelText(walk, row, write), font));
      }
    }
    return widest > 0 ? widest + LABEL_GAP + 2 : 0;
  }

  /**
   * The selection's rows drawn as they are over the others dimmed;
   * connectors and labels, which stand for no row, dimmed.
   */
  selectedGeometry(series: readonly Series[], frame: Frame, drawing: SelectionDrawing): Geometry[] {
    const { selected } = drawing;
    const part = (s: Series, lit: number): Series => {
      let count = 0;
      for (let k = 0; k < s.length; k++) count += selected[rowOf(s, k)] === lit ? 1 : 0;
      const rows = new Uint32Array(count);
      for (let k = 0, i = 0; k < s.length; k++)
        if (selected[rowOf(s, k)] === lit) rows[i++] = rowOf(s, k);
      return { ...s, rows, length: count, stream: undefined, whole: s };
    };
    const around = this.#drawn(series, frame, false);
    return [
      ...around.filter((g) => g.kind === "segments").flatMap(drawing.dim),
      ...drawing.dimmed(series.map((s) => part(s, 0))),
      ...drawing.lit(series.map((s) => part(s, 1))),
      ...around.filter((g) => g.kind !== "segments").flatMap(drawing.dim),
    ];
  }

  /** Where a series' bodies stand off their positions' centers, for inspection. */
  displace(s: Series, _row: number, frame: Frame): readonly [number, number] {
    if (!this.categorical) return STILL;
    const { center } = this.#slot(s, frame);
    return this.horizontal ? [0, center] : [center, 0];
  }

  maxDisplacement(s: Series, frame: Frame): number {
    return Math.abs(this.displace(s, 0, frame)[this.horizontal ? 1 : 0]);
  }

  /** The body under a pixel, else the nearest; of bodies tying with it, the one on top. */
  pick(series: readonly Series[], px: number, py: number, frame: Frame): Hit | undefined {
    return settle((found) => this.nearby(series, px, py, frame, found));
  }

  /** Hands `found` each body near a pixel: one the pixel is in at distance 0, others by their edges. */
  nearby(series: readonly Series[], px: number, py: number, frame: Frame, found: Nearest): void {
    const lit = frame.highlighted?.(this.table);
    const along = frame[this.along];
    const pointer = this.horizontal ? py : px;
    // Bodies are read by what of them is drawn: none of those cut away.
    const box = clipBox(this.spec.clip, frame);
    const rect = { x: 0, y: 0, width: 0, height: 0 };
    for (const s of series) {
      const slot = this.#slot(s, frame);
      const consider = (k: number) => {
        const row = rowOf(s, k);
        const body = this.body(s, row, frame, slot);
        if (!body) return;
        [rect.x, rect.y, rect.width, rect.height] = [body.left, body.top, body.width, body.height];
        const distance = distanceToCut(rect, box, px, py);
        if (distance < Infinity) found.take({ series: s, position: k, distance }, this, lit?.[row]);
      };
      // A panel's own bands may stand in another order than the chart's.
      if (s.places?.[this.along]) {
        for (let k = 0; k < s.length; k++) consider(k);
        continue;
      }
      // Steps stand in order of their positions, those without one last:
      // search out from the pointer while bodies could still be nearer.
      const positions = this.horizontal ? s.y : s.x;
      const known = (k: number) => {
        const at = positions[rowOf(s, k)]!;
        return this.categorical ? at >= 0 : Number.isFinite(at);
      };
      const end = bisect(s.length, known);
      if (end === 0) continue;
      const place = (k: number) => along.map(positions[rowOf(s, k)]!) + slot.center;
      const ascending = place(end - 1) >= place(0);
      const apart = (k: number) => Math.max(0, Math.abs(place(k) - pointer) - slot.width / 2);
      // The first body at or past the pointer, in the direction the axis runs.
      const short = ascending
        ? (k: number) => place(k) < pointer
        : (k: number) => place(k) > pointer;
      let above = bisect(end, short);
      let below = above - 1;
      while (below >= 0 || above < end) {
        const before = below >= 0 ? apart(below) : Infinity;
        const after = above < end ? apart(above) : Infinity;
        if (Math.min(before, after) > found.limit) break;
        consider(before <= after ? below-- : above++);
      }
    }
  }

  /** Whether a row draws a body: inspection skips rows the walk left out. */
  shows(s: Series, row: number): boolean {
    const walk = this.#walkOf(s);
    return walk !== undefined && walk.role[row] !== NONE;
  }

  /** What a body spans along the value axis, so that inspection reads bodies partly in view. */
  span(s: Series, row: number): readonly [number, number] {
    const walk = this.#walkOf(s);
    if (!walk) return [Number.NaN, Number.NaN];
    const a = walk.start[row]!;
    const b = walk.end[row]!;
    return [Math.min(a, b), Math.max(a, b)];
  }

  /** The step and the balance after it; a total's or reset's balance by its role. */
  pointText(s: Series, row: number, format: AxisFormat): string {
    const walk = this.#walkOf(s);
    if (!walk || walk.role[row] === NONE) return "";
    const write = this.horizontal ? format.x : format.y;
    const end = walk.end[row]!;
    if (walk.role[row] === TOTAL) return `total ${write(end)}`;
    if (walk.role[row] === ABSOLUTE) return `absolute ${write(end)}`;
    return `${signed(this.#amounts()[row]!, write)} · total ${write(end)}`;
  }

  /**
   * What the walk leaves out (model/omissions.ts): rows without a
   * position, then without a role, then without an amount, then those
   * whose balance overflows.
   */
  omissions(parts: readonly Series[], _frame: Frame, tally: Tally): void {
    const { table, spec } = this;
    const amounts = table.numbers(this.amount as never);
    const codes =
      spec.measure === undefined ? undefined : table.categories(spec.measure as never).codes;
    const roles = spec.measure === undefined ? undefined : this.#roles();
    for (const part of parts) {
      const walk = this.#walkOf(part);
      if (!walk) continue;
      const positions = this.horizontal ? part.y : part.x;
      for (let k = 0; k < part.length; k++) {
        const row = rowOf(part, k);
        if (walk.role[row] !== NONE) continue;
        const at = positions[row]!;
        if (this.categorical ? !(at >= 0) : !Number.isFinite(at))
          tally.add(
            this.categorical ? "missing-category" : "missing-value",
            "row",
            1,
            this.position,
          );
        else if (codes && codes[row]! < 0) tally.add("missing-category", "row", 1, spec.measure);
        else if (roles?.[codes![row]!] !== TOTAL && !Number.isFinite(amounts[row]!))
          tally.add("missing-value", "row", 1, this.amount);
        else tally.add("overflow", "row", 1, this.amount);
      }
    }
  }

  /** Its steps, and where its balance opens and closes, over its parts in every panel. */
  summarize(parts: readonly Series[], name: string, { format }: SummaryContext): string {
    const write = this.horizontal ? format.x : format.y;
    let steps = 0;
    const closings: number[] = [];
    let opening = 0;
    for (const part of parts) {
      const walk = this.#walkOf(part);
      if (!walk) continue;
      let first = -1;
      let last = -1;
      for (let k = 0; k < part.length; k++) {
        const row = rowOf(part, k);
        if (walk.role[row] === NONE) continue;
        if (first < 0) first = row;
        last = row;
        steps++;
      }
      if (last < 0) continue;
      // A waterfall opening with a reset states its opening balance; others open at zero.
      if (closings.length === 0 && walk.role[first] === ABSOLUTE) opening = walk.end[first]!;
      closings.push(walk.end[last]!);
    }
    if (steps === 0) return `${name}: no steps`;
    const noun = steps === 1 ? "step" : "steps";
    if (closings.length === 1)
      return `${name}: ${steps} ${noun}, opening at ${write(opening)} and closing at ${write(closings[0]!)}`;
    return `${name}: ${steps} ${noun} in ${closings.length} waterfalls, closing at ${closings.map(write).join(", ")}`;
  }

  /** The key of its colors: rises, falls, and totals and resets, those it draws. */
  legends(
    series: readonly Series[],
    theme: Theme,
    _format: (value: number) => string,
    paint: PaintReader,
  ): LegendPart[] {
    if (this.spec.legend === false) return [];
    const shown = [false, false, false];
    for (const s of series) {
      const walk = this.#walkOf(s);
      if (!walk) continue;
      for (let k = 0; k < s.length; k++) {
        const row = rowOf(s, k);
        if (walk.role[row] !== NONE) shown[this.#paintOf(walk, row)] = true;
      }
    }
    const colors = this.#colors({ theme, paint });
    const names = ["Increase or unchanged", "Decrease", "Total or reset"];
    const entries = names.flatMap((label, i) =>
      shown[i] ? [{ label, glyph: symbolPath("square", 0, 0, 5), r: 5, color: colors[i]! }] : [],
    );
    if (entries.length === 0) return [];
    return [keyLegend({ title: this.spec.label ?? this.amount, channel: "color", entries })];
  }

  /** The color a row's body is drawn in, which tooltips' swatches show. */
  pointColor(s: Series, row: number, theme: Theme, paint: PaintReader): string {
    const walk = this.#walkOf(s);
    const colors = this.#colors({ theme, paint });
    return walk && walk.role[row] !== NONE ? colors[this.#paintOf(walk, row)] : colors[0];
  }

  /** No series entry: the key of its colors explains it. */
  legendEntry(): false {
    return false;
  }
}

/**
 * The rows of `rows` in order of their positions (band indices on a
 * category axis), ties by row, rows without a position last.
 */
function ordered(rows: MarkRows, positions: NumericArray, categorical: boolean): Uint32Array {
  const { positions: shown, table } = rows;
  const order = shown
    ? Uint32Array.from(shown)
    : Uint32Array.from({ length: table.length }, (_, i) => i);
  const known = (at: number) => (categorical ? at >= 0 : Number.isFinite(at));
  return order.sort((a, b) => {
    const [p, q] = [positions[a]!, positions[b]!];
    const [kp, kq] = [known(p), known(q)];
    if (kp !== kq) return kp ? -1 : 1;
    return (kp && p !== q ? p - q : 0) || a - b;
  });
}

/**
 * A waterfall: steps carrying one balance across positions.
 *
 * ```ts
 * waterfall(accounts, { x: "stage", y: "amount", measure: "role" })
 * ```
 */
export function waterfall<S extends Schema>(
  data: Table<S> | RowView<S>,
  options: WaterfallOptions<S>,
): TableMark<Frozen<WaterfallSpec>, S> {
  const view = isRowView(data) ? data : undefined;
  const table = view ? view.source : (data as Table<S>);
  refuseOptions(options);
  refuseUnknown("waterfall", options, WATERFALL_NAMES);
  const spec: WaterfallSpec = {
    type: "waterfall",
    x: options.x,
    y: options.y,
    ...definedFields(options as VerticalWaterfallOptions<S>, [
      "orient",
      "measure",
      "rise",
      "fall",
      "totalColor",
      "connectors",
      "labels",
      "label",
      "tooltip",
      "legend",
      "axis",
      "facet",
      "panel",
      "clip",
      "zIndex",
      "pick",
      "inspect",
      "id",
      "selected",
      "unselected",
      "partial",
      "itemKey",
    ]),
  };
  if (table.name !== undefined) spec.data = table.name;
  // Field names were checked against S above; marks work on the erased schema.
  return made(
    new WaterfallMark(
      spec,
      table as unknown as Table,
      view as RowView | undefined,
    ) as unknown as TableMark<Frozen<WaterfallSpec>, S>,
    "waterfall",
    options,
  );
}
