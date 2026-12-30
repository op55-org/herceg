// What a chart leaves out: each mark counts the observations it could not
// represent, by reason, while it reads its rows, and the report
// (`chart.getOmissions()`, exports' `report: true`), the text alternative,
// and the caption (`omissionCaption`) all read those same counts.
//
// The counted population is a mark's rows after the choices that decide
// what is shown: filters, a view's query, legend toggles, `where`,
// continuity's `defined`, and which panel a row is in (a row in no panel,
// without a facet value, counts). Zooming, clipping to an axis' ends, and
// sampling to pixels decide what is in view, not what is represented, and
// count nothing. Each lost observation counts once, at
// the first test it fails, in this order: a place (a category, a
// position), a value, the scale (log axes, time breaks), then reduction
// or layout (rows a later one replaces, flows closing cycles, limits).

import type { Table } from "../data/table.ts";
import type { Mark } from "../marks/mark.ts";
import { rowField } from "../marks/row-bindings.ts";
import type { Series } from "../marks/series.ts";
import type { PositionScale } from "../scale/scale.ts";
import type { Say } from "./messages.ts";
import { plainFacts, scannedFacts } from "./plain-facts.ts";

/**
 * Why a mark left an observation out. Codes are stable; new ones may be
 * added, so readers should show a code they do not know as it is.
 *
 * - `missing-category`: a category it is placed or grouped by is missing
 *   (a band, a series, a slice, a node, a cell's column or row).
 * - `missing-value`: a number it needs is missing (null, NaN, or infinite):
 *   a position, a value, a size, a weight; or a map region's shape.
 * - `non-positive-log`: a value at or below zero on a log axis, or on a log
 *   color ramp (for a cell combining rows, the cell's value: its rows).
 * - `time-break`: a time inside a break of its time axis.
 * - `negative`: a value below zero where the value is a size (a slice, a
 *   funnel's stage, a flow, a tree's node, a histogram's weight), which
 *   draws nothing of it.
 * - `replaced`: a later observation at the same place took its place
 *   (`reduce: "last"`, the default of heatmaps and radars).
 * - `cycle`: a Sankey flow that would close a cycle.
 * - `overflow`: a total too large to represent (a sum past the largest
 *   double): a flow's or slice's, or the rows summed into a heatmap's cell,
 *   a radar's point, or a histogram's bin.
 * - `limit`: past what the mark draws at all (a radar of more than 100
 *   spokes, or fewer than 3; a map point beyond its projection's latitudes).
 * - `overlapping`: drawn, but over another of its series at the very place it
 *   stands, on the same side of zero (several rows for one bar): the rows
 *   past the first there.
 */
export type OmissionReason =
  | "missing-category"
  | "missing-value"
  | "non-positive-log"
  | "time-break"
  | "negative"
  | "replaced"
  | "cycle"
  | "overflow"
  | "limit"
  | "overlapping";

/**
 * What an omission counts: table rows; observations (one value field of a
 * row that draws others); Sankey flows and pie slices (summed from rows,
 * which `sourceRows` counts); or a radar's spokes.
 */
export type OmissionUnit = "row" | "observation" | "flow" | "slice" | "spoke";

/** Observations a mark left out for one reason, or drew over each other. */
export type Omission = Readonly<{
  reason: OmissionReason;
  unit: OmissionUnit;
  /** How many, at least 1. */
  count: number;
  /** The field whose value is missing or unusable (as the table names it), where one is; of rows overlapping, the one that places them. */
  field?: string;
  /** For flows and slices: the rows they were summed from. */
  sourceRows?: number;
  /**
   * For a mark drawn whole in several panels whose scales differ (a log y
   * in one subplot, a linear one in another): the panel that left these
   * out, each counting its own.
   */
  panel?: string;
}>;

/** What one mark left out: by its `id`, else its index in `marks`. */
export type MarkOmissions = Readonly<{
  mark: string | number;
  omissions: readonly Omission[];
  /**
   * true for a mark of data that does not count all it leaves out: custom
   * marks and segments, contours and dendrograms, annotations (rules,
   * text, regions), and marks whose layouts do not count (gauges, 3D).
   * Its empty list promises nothing. Contours count the rows of grid lines
   * a log axis cannot place, and nothing else.
   */
  unreported?: true;
}>;

/**
 * What a chart's marks left out, as of a revision: every mark, in the
 * order of `marks`, with an empty list for a mark that left nothing out.
 * Counts of different units or marks do not add up to anything.
 */
export type OmissionReport = Readonly<{
  /** The chart's revision drawn (`chart.revision`); 0 for static options. */
  revision: number;
  marks: readonly MarkOmissions[];
  /**
   * What an export left out of the chart whole, besides its marks' data,
   * each once however many panels show it; absent where it left out none.
   */
  omittedLayers?: readonly OmittedLayer[];
  /**
   * Value axes ("left", "right", or a declared name) too wide to draw
   * beside its plots: their scales and series stay, only their axes give
   * way. Absent where it drew them all.
   */
  omittedAxes?: readonly string[];
  /**
   * true where a legend was left out because it would take more of the chart
   * than its share (`legend.maxShare`): a phone's card with many series, say.
   * Absent where every legend is drawn, and for one turned off.
   */
  omittedLegend?: true;
}>;

/**
 * A part of a chart an export draws none of: "basemap", the street map
 * under its maps (`basemap`), whose tiles static output leaves out. New
 * ones may be added, so readers should show one they do not know as it is.
 */
export type OmittedLayer = "basemap";

/** The order reasons are tested in, and listed in. */
const REASONS: readonly OmissionReason[] = [
  "missing-category",
  "missing-value",
  "non-positive-log",
  "time-break",
  "negative",
  "replaced",
  "cycle",
  "overflow",
  "limit",
  "overlapping",
];

/** Counts a mark's omissions as it reads its rows: one entry per reason, unit, field, and panel. */
export class Tally {
  readonly #counts = new Map<string, { -readonly [K in keyof Omission]: Omission[K] }>();
  /** The panel counted in now, where entries name theirs (`Omission.panel`). */
  panel: string | undefined;

  add(reason: OmissionReason, unit: OmissionUnit, count: number, field?: string, sourceRows = 0) {
    if (!(count > 0)) return;
    const { panel } = this;
    // Reasons and units are words: a space keeps them apart from the field.
    const key = `${reason} ${unit} ${field}${panel === undefined ? "" : `\0${panel}`}`;
    const known = this.#counts.get(key);
    if (known) {
      known.count += count;
      if (sourceRows) known.sourceRows = (known.sourceRows ?? 0) + sourceRows;
      return;
    }
    const entry: { -readonly [K in keyof Omission]: Omission[K] } = { reason, unit, count };
    if (field !== undefined) entry.field = field;
    if (sourceRows) entry.sourceRows = sourceRows;
    if (panel !== undefined) entry.panel = panel;
    this.#counts.set(key, entry);
  }

  /** Adds what another tally (or list) counted. */
  addAll(omissions: readonly Omission[]): void {
    for (const { reason, unit, count, field, sourceRows } of omissions)
      this.add(reason, unit, count, field, sourceRows);
  }

  /** The omissions, by reason in testing order, then as first counted. */
  list(): Omission[] {
    const counts = [...this.#counts.values()];
    return REASONS.flatMap((reason) =>
      counts.filter((entry) => entry.reason === reason).map((entry) => ({ ...entry })),
    );
  }
}

/** What a series' rows that a mark represents say: how many, their extremes, and the last. */
export interface SeriesFacts {
  count: number;
  min: number;
  max: number;
  /** The last represented value, and its row; NaN and -1 for none. */
  last: number;
  lastRow: number;
}

/**
 * How a series mark's rows are read (`Mark.reading`): along which axis its
 * positions are, the fields of positions and values that a report names,
 * and whether a row's place along each axis is a band (-1 for a missing
 * category). Values are the series' `values`.
 */
export interface RowReading {
  along: "x" | "y";
  banded: { readonly x: boolean; readonly y: boolean };
  /** The field of the positions; the values' field is the series' (`Series.field`) or this. */
  position: string | undefined;
  value: string | undefined;
  /** The field of a range's low end (an error bar's, a band's), which its rows need a value of too. */
  low?: string | undefined;
  /** Whether each row draws in every series (one per value field), whose values are then observations. */
  wide?: boolean | undefined;
  /**
   * The category field splitting the mark's rows into series, whose rows
   * without a category no series draws.
   */
  split?: string | undefined;
  /** Number fields a row needs a value of besides its place and value (a point's size), with their columns. */
  requires?: readonly (readonly [field: string, values: ArrayLike<number>])[] | undefined;
  /** The fields its values are computed from (`Mark.valueFields`), with their columns. */
  computed?: readonly (readonly [field: string, values: ArrayLike<number>])[] | undefined;
  /** A field of `requires` a row needs a value above zero of (a log ramp's color), with its column. */
  positive?: readonly [field: string, values: ArrayLike<number>] | undefined;
  /** The positions' column, where every value in it is finite (a sorted column's): rows read it untested. */
  finite?: ArrayLike<number> | undefined;
  /** The table of the series' columns. */
  table?: Table | undefined;
}

/**
 * Reads the rows of `s` as drawn on `x` and `y`: what it represents, and
 * into `tally`, what it leaves out (rows lost wholly only with
 * `wholeRows`, as the first series of a wide mark counts them). A source-row
 * bitset (`accepted`) counts facts once across overlapping repeated copies;
 * omissions still count every copy.
 */
export function readRows(
  s: Series,
  reading: RowReading,
  x: PositionScale,
  y: PositionScale,
  tally: Tally | undefined,
  wholeRows: boolean,
  accepted?: Uint8Array,
): SeriesFacts {
  const { along, banded, requires, positive, computed } = reading;
  const missing = s.features?.points?.missing;
  const across = along === "x" ? "y" : "x";
  const positions = s[along];
  const others = s[across];
  const { values, rows, length } = s;
  const scale = along === "x" ? x : y;
  const breaks = scale.breaks;
  const logPosition = scale.type === "log";
  const logValue = (along === "x" ? y : x).type === "log";
  const bandAlong = banded[along];
  const bandAcross = banded[across];
  // A range's low end (a band's, an error bar's) is a value it needs too,
  // across from its positions as its high end is.
  const low = s.range ? (along === "x" ? s.y0 : s.x0) : undefined;
  // Rows lost wholly, by reason; observations of one field lost, by reason.
  let noBand = 0;
  let noAcrossBand = 0;
  let noPosition = 0;
  let logPlace = 0;
  let broken = 0;
  let noValue = 0;
  let logValues = 0;
  let noLow = 0;
  let logLows = 0;
  let logColors = 0;
  let facts: SeriesFacts;
  const plain =
    !accepted &&
    !bandAlong &&
    !bandAcross &&
    !low &&
    !requires &&
    !computed &&
    !positive &&
    !missing &&
    !logPosition &&
    !logValue &&
    !breaks
      ? (scannedFacts(s, reading.table) ?? plainFacts(s, positions, reading.finite === positions))
      : undefined;
  if (plain) {
    noPosition = plain.noPosition;
    noValue = length - plain.count - noPosition;
    facts = plain;
  } else {
    let count = 0;
    let min = Infinity;
    let max = -Infinity;
    let last = Number.NaN;
    let lastRow = -1;
    for (let k = 0; k < length; k++) {
      const row = rows === undefined ? k : rows[k]!;
      const at = positions[row]!;
      if (bandAlong ? !(at >= 0) : !Number.isFinite(at)) {
        if (bandAlong) noBand++;
        else noPosition++;
        continue;
      }
      if (bandAcross && !(others[row]! >= 0)) {
        noAcrossBand++;
        continue;
      }
      const v = values[row]!;
      if (!Number.isFinite(v)) {
        // A computed value is missing what it is computed from.
        const lacking = computed?.find(([, column]) => !Number.isFinite(column[row]!))?.[0];
        if (lacking === undefined) noValue++;
        else tally?.add("missing-value", reading.wide ? "observation" : "row", 1, lacking);
        continue;
      }
      if (low && !Number.isFinite(low[row]!)) {
        noLow++;
        continue;
      }
      const lacking =
        requires?.find(([, column]) => !Number.isFinite(column[row]!))?.[0] ?? missing?.(row);
      if (lacking !== undefined) {
        tally?.add("missing-value", "row", 1, lacking);
        continue;
      }
      if (logPosition && at <= 0) logPlace++;
      else if (logValue && v <= 0) logValues++;
      else if (logValue && low && low[row]! <= 0) logLows++;
      else if (positive && !(positive[1][row]! > 0)) logColors++;
      else if (breaks?.hides(at)) broken++;
      else {
        if (!accepted || accepts(accepted, row)) count++;
        if (v < min) min = v;
        if (v > max) max = v;
        last = v;
        lastRow = row;
      }
    }
    facts = { count, min, max, last, lastRow };
  }
  if (tally) {
    const { position } = reading;
    const value = s.field ?? reading.value;
    const unit = reading.wide ? "observation" : "row";
    if (wholeRows) {
      tally.add("missing-category", "row", noBand, position);
      tally.add("missing-category", "row", noAcrossBand, reading.value);
      tally.add("missing-value", "row", noPosition, position);
      tally.add("non-positive-log", "row", logPlace, position);
      tally.add("time-break", "row", broken);
    }
    tally.add("missing-value", unit, noValue, value);
    tally.add("missing-value", unit, noLow, reading.low);
    tally.add("non-positive-log", unit, logValues, value);
    tally.add("non-positive-log", unit, logLows, reading.low);
    tally.add("non-positive-log", "row", logColors, positive?.[0]);
  }
  return facts;
}

/** Whether source row `row` is new to `accepted` (a bitset of rows), which holds it from now on. */
export function accepts(accepted: Uint8Array, row: number): boolean {
  const byte = row >>> 3;
  const bit = 1 << (row & 7);
  const fresh = !(accepted[byte]! & bit);
  accepted[byte]! |= bit;
  return fresh;
}

/** "1 row", "3 flows": also written by the caption's short form (guides/caption.ts). */
function counted(count: number, unit: OmissionUnit, say: Say): string {
  return say(`${unit}s`, [`{count} ${unit}`, `{count} ${unit}s`], { count });
}

/**
 * Why an omission's observations were left out: "missing region", "closing
 * a cycle". A `binned` mark's rows go with their bin, whatever their own
 * values.
 */
function reasonOf(
  { reason, field: name }: Omission,
  label: (field: string) => string,
  binned: boolean,
  say: Say,
): string {
  const field = name === undefined ? say("aValue", "a value") : label(name);
  switch (reason) {
    case "missing-category":
    case "missing-value":
      return say("missingValue", "missing {field}", { field });
    case "non-positive-log":
      return binned
        ? say(
            "binsNotPositive",
            "with {field}, or its bin's start, at or below zero on a log scale",
            {
              field,
            },
          )
        : say("notPositive", "with {field} at or below zero on a log scale", { field });
    case "negative":
      return say("negative", "with {field} below zero", { field });
    case "time-break":
      return say("inBreaks", "in axis breaks");
    case "replaced":
      return say("replaced", "replaced by later data");
    case "cycle":
      return say("cycle", "closing a cycle");
    case "overflow":
      return say("overflow", "adding up to a total too large to represent");
    // Drawn: said in a sentence of its own.
    case "overlapping":
      return "";
    case "limit":
      // A map point's latitude past its projection's, or a radar's spokes.
      return name === undefined
        ? say("beyondLimit", "beyond what the mark draws")
        : say("beyondMap", "with {field} beyond the map", { field });
  }
}

/**
 * The sentences saying what `marks` left out ("Not drawn: 1 row missing
 * region.") or drew over each other ("Drawn over others at one place: 3
 * rows."): one per mark that did either, each named by `name` where more
 * than one mark did; fields written by `label`. `binned` says
 * which marks place bins given along an axis (histograms').
 */
export function omissionSentences(
  marks: readonly MarkOmissions[],
  name: (mark: string | number) => string,
  label: (mark: string | number, field: string) => string,
  binned: (mark: string | number) => boolean,
  say: Say,
): string[] {
  // What was left out, then what was drawn over others.
  return [false, true].flatMap((over) => {
    const saying = marks
      .map(({ mark, omissions }) => ({
        mark,
        omissions: omissions.filter(({ reason }) => (reason === "overlapping") === over),
      }))
      .filter(({ omissions }) => omissions.length > 0);
    return saying.map(({ mark, omissions }) => {
      const list = omissions
        .map((omission) => {
          const { count, unit, sourceRows, panel } = omission;
          let things = counted(count, unit, say);
          if (!over) {
            const reason = reasonOf(omission, (field) => label(mark, field), binned(mark), say);
            things = `${say("omitted", "{things} {reason}", { things, reason })}${sourceRows ? ` (${counted(sourceRows, "row", say)})` : ""}`;
          }
          return panel === undefined
            ? things
            : say("inPanel", "{things} in {panel}", { things, panel });
        })
        .join("; ");
      if (saying.length > 1) {
        const named = { name: name(mark), list };
        return over
          ? say("overlappingOf", "Drawn over others at one place ({name}): {list}.", named)
          : say("notDrawnOf", "Not drawn ({name}): {list}.", named);
      }
      return over
        ? say("overlapping", "Drawn over others at one place: {list}.", { list })
        : say("notDrawn", "Not drawn: {list}.", { list });
    });
  });
}

/**
 * How the rows of a series mark (a line, area, bar, or point without
 * fields it encodes) are read: along its positions' axis, with its
 * category axes' bands, split into series by its identity's field.
 */
export function readingOf(mark: Mark): RowReading {
  const spec = mark.spec as unknown as Record<string, unknown>;
  const along = mark.along ?? "x";
  const across = along === "x" ? "y" : "x";
  // A field, or a coordinate's (`{ field }`, `{ fraction: { field } }`); not a list of them.
  const field = (key: string) => {
    const value = rowField(spec[key]);
    return typeof value === "string" ? value : undefined;
  };
  return {
    along,
    banded: { x: mark.channelKind("x") === "category", y: mark.channelKind("y") === "category" },
    position: field(along),
    // A range's ends: its high end is its value.
    value: field(across) ?? field(`${across}2`),
    low: field(`${across}1`),
    wide: mark.wide,
    split: mark.identity?.field,
    requires: mark.requires?.map((field) => [field, mark.table!.numbers(field as never)] as const),
    computed: mark.valueFields?.map(
      (field) => [field, mark.table!.numbers(field as never)] as const,
    ),
    positive:
      mark.positive === undefined
        ? undefined
        : [mark.positive, mark.table!.numbers(mark.positive as never)],
    // Summaries read their rows themselves (`Mark.omissions`).
    finite: mark.summarizes ? undefined : finiteColumn(mark, field(along)),
    table: mark.table,
  };
}

/**
 * Column `field` of the mark's table where every value is finite: one the
 * table finds sorted (which holds no NaN) between finite ends.
 */
function finiteColumn(mark: Mark, field: string | undefined): ArrayLike<number> | undefined {
  const table = mark.table;
  if (field === undefined || !table?.has(field)) return;
  const kind = table.kind(field);
  if (kind !== "number" && kind !== "time") return;
  const column = table.numbers(field as never);
  const ends = Number.isFinite(column[0]!) && Number.isFinite(column[column.length - 1]!);
  return ends && table.isSorted(field as never) ? column : undefined;
}
