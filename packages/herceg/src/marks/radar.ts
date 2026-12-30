import { heldCodes } from "../data/held-codes.ts";
import type { SchemaIn, TableData } from "../data/row-view.ts";
import {
  type CategoryField,
  type NumberField,
  type Schema,
  type Table,
  tableOf,
} from "../data/table.ts";
import { labelHalo } from "../draw/label-halo.ts";
import { plainLabels } from "../draw/labels.ts";
import { lineDrawing } from "../draw/line.ts";
import { SvgPath } from "../draw/markup.ts";
import { pointDrawing } from "../draw/point.ts";
import { shapesDrawing } from "../draw/shapes.ts";
import { symbolPath } from "../draw/symbols.ts";
import type { ItemText } from "../fields/chart.ts";
import { formatNumber, numberTickLabels } from "../format/format.ts";
import { fitTickLabels, placeSpokeLabels, type SpokeLabel } from "../layout/radar-labels.ts";
import { oneLineText } from "../layout/text.ts";
import { Polyline } from "../lod/polyline.ts";
import type { CompiledFeatures } from "../model/features.ts";
import type { ProvenanceGroup } from "../model/items.ts";
import type { LegendEntry } from "../model/legend.ts";
import { type Omission, Tally } from "../model/omissions.ts";
import { RADAR_NAMES } from "../options/names.ts";
import { made } from "../options/refuse.ts";
import { linearTicks, niceDomain } from "../scale/ticks.ts";
import type {
  Geometry,
  LineGeometry,
  PathShape,
  PointGeometry,
  ShapesGeometry,
  TextGeometry,
} from "../scene/scene.ts";
import type { CellReduce, Frozen, RadarSpec } from "../spec/spec.ts";
import type { Halo } from "../spec/style.ts";
import type { PaintReader, Theme } from "../theme.ts";
import { specOf } from "./build.ts";
import { dataOptions } from "./data-options.ts";
import { largestOf } from "./largest.ts";
import {
  drawnEmpty,
  hiddenBy,
  type ItemSources,
  type LayoutFrame,
  type LayoutItem,
  type LayoutMark,
  type LayoutResult,
  ownOr,
  RowsCache,
  secondOf,
} from "./layout-mark.ts";
import {
  CATEGORY,
  keepsMissing,
  type MarkKey,
  MISSING_TEXT,
  requireField,
  type TableMark,
} from "./mark.ts";
import { refuseValues } from "./still.ts";
import { TableLayoutMark } from "./table-layout.ts";
import type { MarkTooltip } from "./tooltip-fields.ts";

export type RadarOptions<S extends Schema> = (
  | {
      /** Category field: a spoke per value, in the field's dictionary order. */
      category: CategoryField<S>;
      /** Number field: the value on each row's spoke. */
      value: NumberField<S>;
      fields?: never;
    }
  | {
      /** Distinct number fields, a spoke each, clockwise from the top in this order. */
      fields: readonly NumberField<S>[];
      category?: never;
      value?: never;
    }
) & {
  /** The outline that keeps text readable: "auto" (the default), false for none, or a color of its own. */
  halo?: Halo;
  /** Category field: a polygon per value. With `fields`, the polygon takes its last row. */
  series?: CategoryField<S>;
  /** Constant paint for the polygons' fill, outline, points, and legend swatches. */
  color?: string;
  /**
   * How a polygon's rows with a value on one spoke combine into it: "last"
   * (the default), the last of them with a value, or their "mean", "sum",
   * "min", or "max".
   */
  reduce?: CellReduce;
  /** Values at the center and at the rim; from 0 (or the smallest value) to a round number above the largest by default. */
  domain?: readonly [number, number];
  /** Opacity of the polygons' fill, from 0 to 1; 0.15 by default. */
  fillOpacity?: number;
  /** A dot at each value; true by default. */
  points?: boolean;
  /** Name of the polygon of a radar without `series`, and of its values in tooltips. */
  label?: string;
  /** Fields of the row a value is, which tooltips show besides it, such as notes that are not plotted. */
  tooltip?: MarkTooltip<S>;
  /** What the chart's description says of the marks, in place of its own words; `false`: none. */
  description?: string | false;
  id?: string;
  /** With the chart's `panels`, the id of the panel the radar has to itself. */
  panel?: string;
};

/** Spokes start at the top and go clockwise. */
const START = -Math.PI / 2;
const TAU = 2 * Math.PI;
/** More spokes are unreadable, and could each hold a value of every series. */
const MAX_SPOKES = 100;
const REDUCERS: readonly string[] = ["last", "mean", "sum", "min", "max"];
const POINT_RADIUS = 3;
/** How far from a value the pointer finds it, in pixels. */
const REACH = 24;

/**
 * What a radar's table holds: per series, its value on each spoke that has
 * one, in spoke order. Only values rows give are kept, however few of the
 * series and spoke pairs they fill.
 */
interface Values {
  /** Spokes' names: categories or value fields; null, the missing category's spoke. */
  spokes: readonly (string | null)[];
  /** Series' names; null, the missing category's polygon. */
  series: readonly (string | null)[];
  /** Series s's values are entries `starts[s]` to `starts[s + 1]`. */
  starts: Int32Array;
  /** Each entry's spoke (there are at most MAX_SPOKES) and its finite value. */
  spoke: Uint8Array;
  value: Float64Array;
  /**
   * Each entry's row, whose value it shows: the last of its series to give
   * its spoke a value, the least or greatest, or the one row summed; -1 for
   * a sum or mean of several.
   */
  row: Int32Array;
  /** Whether each entry's row is the only one it combines: 1, or 0. */
  sole: Uint8Array;
  /** What each series leaves out of its rows (model/omissions.ts). */
  left: (readonly Omission[])[];
  /** Rows without a series, which no polygon holds. */
  unsplit: number;
}

/** Where a radar is drawn. */
interface Placement {
  cx: number;
  cy: number;
  radius: number;
  /** Each spoke's angle, in radians clockwise from +x. */
  angles: Float64Array;
  /** How far from the center a value lies: clamped to the rim, and to the center. */
  distance(value: number): number;
}

/** The shown values: each one's entry and series, and where it is drawn (x, y). */
interface Drawn {
  entries: number[];
  owners: number[];
  at: Float64Array;
  /** Each shown series' run of `entries`. */
  polygons: { series: number; from: number; to: number }[];
}

export class RadarMark extends TableLayoutMark<RadarSpec> implements LayoutMark {
  readonly measure: string;
  readonly measureField: string | undefined;
  readonly identity: ItemSources;
  /**
   * The series and spokes the table names, every facet panel's, as of the
   * table version and what is kept of rows missing them (see `#keeps`).
   */
  #named:
    | { version: number; keep: Keep; series: Used | undefined; spokes: Used | undefined }
    | undefined;
  /** The values of all rows and of each facet panel's, by what is kept of rows missing a category. */
  #read = new Map<Keep, RowsCache<Values>>();

  constructor(input: RadarSpec, table: Table) {
    super(input, table);
    const { spec } = this;
    const long = spec.category !== undefined || spec.value !== undefined;
    if (long === (spec.fields !== undefined) || (long && !(spec.category && spec.value)))
      throw new Error(
        "radar: needs category and value (a spoke per category) or fields (a spoke per field), not both",
      );
    if (long) {
      requireField(table, spec.category!, CATEGORY, "radar category");
      requireField(table, spec.value!, ["number"], "radar value");
    } else {
      const fields = spec.fields!;
      for (const field of fields) requireField(table, field, ["number"], "radar fields");
      const repeated = fields.find((field, i) => fields.indexOf(field) !== i);
      if (repeated !== undefined)
        throw new Error(`radar fields: "${repeated}" repeats; list each field once`);
      checkSpokes(fields.length, "fields");
    }
    if (spec.series !== undefined) requireField(table, spec.series, CATEGORY, "radar series");
    if (spec.reduce !== undefined && !REDUCERS.includes(spec.reduce))
      throw new Error(
        `radar reduce: expected "last", "mean", "sum", "min", or "max"; received ${JSON.stringify(spec.reduce)}`,
      );
    const [lo, hi] = spec.domain ?? [0, 1];
    if (!(Number.isFinite(lo) && Number.isFinite(hi) && lo < hi))
      throw new RangeError(
        `radar domain: expected two finite numbers, ascending; received [${lo}, ${hi}]`,
      );
    const opacity = spec.fillOpacity ?? 0.15;
    if (!(opacity >= 0 && opacity <= 1))
      throw new RangeError(`radar fillOpacity: expected a number from 0 to 1; received ${opacity}`);
    this.measure = spec.label ?? spec.value ?? "Value";
    // A label of its own names it, not a field.
    this.measureField = spec.label === undefined ? spec.value : undefined;
    // Polygons of a series field stand for its values, as series of it do.
    this.identity =
      spec.series === undefined
        ? { value: this.measure, values: spec.fields ?? [spec.value!], read: secondOf }
        : { field: spec.series, read: secondOf };
    // The spokes of a long table are its data: with rows, too few or too
    // many is a mistake now, whether or not a chart's displays give rows
    // missing the category a spoke of their own (two named spokes and the
    // missing one are three; the chart says, as it draws).
    if (long && table.length > 0) {
      const { names, missing } = used(table, spec.category!, true);
      const named = names.length - +(missing >= 0);
      if (named > MAX_SPOKES || names.length < 3) checkSpokes(named, "category");
    }
  }

  readonly dataOptions = dataOptions;

  inherit(last: this): void {
    this.#named = last.#named;
    this.#read = last.#read;
  }

  /**
   * What the chart of `features` keeps of rows missing a category (see
   * `keepsMissing`): a spoke for those missing the spoke field's, a polygon
   * for those missing the series field's.
   */
  #keeps(features: Pick<CompiledFeatures, "fields"> | undefined): Keep {
    const { table, spec } = this;
    const spokes = spec.category !== undefined && keepsMissing(features, table, spec.category);
    const series = spec.series !== undefined && keepsMissing(features, table, spec.series);
    return KEEPS[+spokes * 2 + +series]!;
  }

  /** The series and spoke categories the table's rows hold, found when it or `keep` changes. */
  #names(keep: Keep): { series: Used | undefined; spokes: Used | undefined } {
    const { table, spec } = this;
    if (this.#named?.version !== table.version || this.#named.keep !== keep) {
      const series = spec.series === undefined ? undefined : used(table, spec.series, keep.series);
      const spokes = spec.fields ? undefined : used(table, spec.category!, keep.spokes);
      this.#named = { version: table.version, keep, series, spokes };
    }
    return this.#named;
  }

  /**
   * The values per series and spoke of `rows` (all rows by default), rebuilt
   * when the table changes. A series' rows with a value on a spoke combine
   * by `reduce`: by default the last of them, since radar values are
   * measurements, not counts. With `fields`, each row gives every spoke a
   * value; without `series` every row is one series. The series and spokes
   * are the table's, so that facet panels share them.
   */
  #values(keep: Keep, rows?: Uint32Array): Values {
    let read = this.#read.get(keep);
    if (!read) {
      read = new RowsCache<Values>();
      this.#read.set(keep, read);
    }
    return read.get(this.table, rows, () => this.#gather(keep, rows));
  }

  /** The values of `rows` (all rows without them); see `#values`. */
  #gather(keep: Keep, rows: Uint32Array | undefined): Values {
    const { table, spec } = this;
    const { series, spokes: category } = this.#names(keep);
    const names = series ? series.names : table.length > 0 ? [this.measure] : [];
    const spokes = category ? category.names : [...spec.fields!];
    const starts = new Int32Array(names.length + 1);
    const spoke: number[] = [];
    const value: number[] = [];
    const row: number[] = [];
    const sole: number[] = [];
    const left: (readonly Omission[])[] = [];
    let unsplit = 0;
    // Too many spokes are not drawn, so not read: that would cost time per
    // series and spoke. The missing category's spoke counts on top of them.
    if (spokes.length - +(category !== undefined && category.missing >= 0) <= MAX_SPOKES) {
      const { offsets, order } = rowsBySeries(rows, table.length, names.length, (row) => {
        if (!series) return 0;
        const code = series.codes[row]!;
        return code < 0 ? series.missing : series.place[code]!;
      });
      unsplit = (rows ? rows.length : table.length) - offsets[names.length]!;
      const numbers = category ? table.numbers(spec.value!) : undefined;
      const columns = category ? [] : spokes.map((field) => table.numbers(field!));
      const reduce = spec.reduce ?? "last";
      // One series at a time: per spoke, its values so far combined, how
      // many, and the row whose value it is.
      const combined = new Float64Array(spokes.length);
      const counts = new Uint32Array(spokes.length);
      const shownRow = new Uint32Array(spokes.length);
      // Rows (or with fields, observations) without a value, per spoke.
      const missing = new Uint32Array(spokes.length);
      for (let s = 0; s < names.length; s++) {
        counts.fill(0);
        missing.fill(0);
        let uncategorized = 0;
        const take = (k: number, v: number, at: number) => {
          if (!Number.isFinite(v)) {
            missing[k]!++;
            return;
          }
          const n = ++counts[k]!;
          const before = combined[k]!;
          const wins =
            n === 1 ||
            reduce === "last" ||
            (reduce === "min" && v < before) ||
            (reduce === "max" && v > before);
          if (wins) {
            combined[k] = v;
            shownRow[k] = at;
          } else if (reduce === "sum") combined[k] = before + v;
          // A running mean, whose steps no values' difference overflows.
          else if (reduce === "mean") combined[k] = before + (v / n - before / n);
        };
        for (let i = offsets[s]!; i < offsets[s + 1]!; i++) {
          const at = order[i]!;
          if (category) {
            const code = category.codes[at]!;
            const k = code < 0 ? category.missing : category.place[code]!;
            if (k < 0) uncategorized++;
            else take(k, numbers![at]!, at);
          } else for (let k = 0; k < columns.length; k++) take(k, columns[k]![at]!, at);
        }
        const tally = new Tally();
        tally.add("missing-category", "row", uncategorized, spec.category);
        for (let k = 0; k < spokes.length; k++) {
          // A long table's row is one observation; a row of fields has one per field.
          const [unit, field] = category
            ? (["row", spec.value] as const)
            : (["observation", spokes[k]!] as const);
          tally.add("missing-value", unit, missing[k]!, field);
          if (reduce === "last")
            tally.add("replaced", unit, counts[k]! - 1, category ? undefined : field);
          if (counts[k] === 0) continue;
          // A sum past the largest double has no value.
          if (!Number.isFinite(combined[k]!)) {
            tally.add("overflow", unit, counts[k]!, field);
            continue;
          }
          spoke.push(k);
          value.push(combined[k]!);
          // A sum or mean of several rows is none of theirs.
          const one = counts[k] === 1 || reduce === "last" || reduce === "min" || reduce === "max";
          row.push(one ? shownRow[k]! : -1);
          sole.push(+(counts[k] === 1));
        }
        left.push(tally.list());
        starts[s + 1] = spoke.length;
      }
    }
    return {
      spokes,
      series: names,
      starts,
      spoke: Uint8Array.from(spoke),
      value: Float64Array.from(value),
      row: Int32Array.from(row),
      sole: Uint8Array.from(sole),
      left,
      unsplit,
    };
  }

  #key(id: string | number, series: string | null): string {
    return JSON.stringify([id, series]);
  }

  /**
   * What the value keyed `key` groups by: its spoke's category (none for a
   * spoke per field), its series' value, and finite values of the field it
   * combines, which alone count.
   */
  groupsOf(key: string): ProvenanceGroup[] | undefined {
    const { category, value, series, fields } = this.spec;
    const [, name, spoke, ...rest] = JSON.parse(key) as (string | null)[];
    if (spoke === undefined || rest.length > 0) return undefined;
    const field = fields ? fields.find((field) => field === spoke) : value;
    if (field === undefined) return undefined;
    return [
      ...(category === undefined ? [] : [{ field: category, value: spoke }]),
      ...(series === undefined ? [] : [{ field: series, value: name ?? null }]),
      { field, from: -Number.MAX_VALUE, to: Number.MAX_VALUE, closed: true },
    ];
  }

  legend(
    id: string | number,
    color: (key: string) => string,
    _theme: Theme,
    paint: PaintReader,
    features?: Pick<CompiledFeatures, "fields">,
  ): LegendEntry[] {
    const series =
      this.spec.series === undefined ? [this.measure] : this.#values(this.#keeps(features)).series;
    return series.map((label) => {
      const key = this.#key(id, label);
      const title =
        this.spec.series === undefined && this.measureField !== undefined
          ? features?.fields?.of(this.table, this.measureField)?.label
          : undefined;
      return {
        key,
        label: title ?? label ?? MISSING_TEXT,
        color: ownOr(this.spec.color, color(key), paint, "radar color"),
      };
    });
  }

  /** Rows of a series the legend hides with its polygon. */
  hides(
    hidden: ReadonlySet<string>,
    id: MarkKey,
    features?: Pick<CompiledFeatures, "fields">,
  ): ((row: number) => boolean) | undefined {
    const { series } = this.spec;
    if (series !== undefined)
      return hiddenBy(this.table, series, hidden, id, this.#keeps(features).series);
    return hidden.has(this.#key(id, this.measure)) ? () => true : undefined;
  }

  draw(frame: LayoutFrame): LayoutResult {
    refuseValues(frame.keyed, this.spec.type);
    const { bounds, theme, measure, hidden, locale } = frame;
    const data = this.#values(this.#keeps(frame.features), frame.rows);
    const { spoke, value } = data;
    // Spokes, series, and values as the chart's field displays write them,
    // where it has any (a radar of value fields, its spokes by their labels).
    const { spec } = this;
    const fieldText = frame.features?.fields?.items(this.table);
    const { measureField } = this;
    const { spokes, series } = fieldText
      ? {
          spokes: spec.fields
            ? data.spokes.map((field) => fieldText.label(field!))
            : fieldText.texts(spec.category, data.spokes),
          // One polygon without a series field is named by what it measures.
          series:
            spec.series === undefined && measureField !== undefined
              ? data.series.map(() => fieldText.label(measureField))
              : fieldText.texts(spec.series, data.series),
        }
      : {
          spokes: data.spokes.map((name) => name ?? MISSING_TEXT),
          series: data.series.map((name) => name ?? MISSING_TEXT),
        };
    const count = spokes.length;
    const keys = data.series.map((name) => this.#key(frame.id, name));
    const shown = series.flatMap((_, s) => (hidden.has(keys[s]!) ? [] : [s]));
    // At most MAX_SPOKES named spokes, and the missing category's beside them.
    const named = count - +data.spokes.includes(null);
    if (count < 3) return this.#empty(shown.length, count, fieldText);
    if (named > MAX_SPOKES) return this.#empty(shown.length, named, fieldText);
    // What the polygons shown leave out, and rows without a series, which none holds.
    const omissions = () => {
      const tally = new Tally();
      tally.add("missing-category", "row", data.unsplit, spec.series);
      for (const s of shown) tally.addAll(data.left[s]!);
      return tally.list();
    };
    const colors = keys.map((key) =>
      ownOr(spec.color, frame.color(key), frame.paint, "radar color"),
    );
    const font = `${theme.fontSize}px ${theme.font}`;
    const lineHeight = Math.round(theme.fontSize * 1.25);
    const angles = Float64Array.from({ length: count }, (_, k) => START + (k * TAU) / count);
    const labeled = placeSpokeLabels(
      spokes.map(oneLineText),
      angles,
      bounds,
      measure,
      font,
      lineHeight,
    );
    const radius = labeled.radius;
    // Rings about 25 pixels apart.
    const tickCount = Math.max(2, Math.min(6, Math.round(radius / 25)));
    const [lo, hi] = this.#domain(data, shown, tickCount);
    // Halves keep the span finite for values at the extremes of a double.
    const span = hi / 2 - lo / 2;
    const place: Placement = {
      cx: bounds.x + bounds.width / 2,
      cy: bounds.y + bounds.height / 2,
      radius,
      angles,
      distance: (v) => Math.min(1, Math.max(0, (v / 2 - lo / 2) / span)) * radius,
    };
    const drawn = this.#place(data, shown, place);

    const ticks = linearTicks(lo, hi, tickCount);
    const rings = ticks.filter((tick) => tick > lo && tick < hi);
    const geometry: Geometry[] = [this.#grid(rings, hi, place, frame)];
    geometry.push(...this.#polygons(drawn, data, colors, frame));
    // The rim's value continues the rings' steps unless a given domain ends between them.
    const stepped = rings.length > 0 && ticks[ticks.length - 1] === hi;
    // The rings' values, and the range, in the format the value fields' displays agree on.
    const scale = fieldText?.scale(spec.fields ?? [spec.value!]);
    geometry.push(
      this.#ticks(rings, hi, stepped, place, labeled.labels, frame, font, lineHeight, scale),
    );
    for (const anchor of ["start", "middle", "end"] as const) {
      const placed = labeled.labels.filter((label) => label.anchor === anchor);
      if (placed.length === 0) continue;
      geometry.push(plainLabels(`radar-spokes-${anchor}`, placed, theme.text, anchor));
    }

    const { entries, owners, at } = drawn;
    const f = scale ?? ((v: number) => formatNumber(v, locale));
    // Each spoke's values: of the value field, or of the spoke's own field.
    const write = (k: number) => fieldText?.value(spec.value ?? spec.fields![k]!) ?? f;
    const keyOf = (i: number) =>
      JSON.stringify([frame.id, data.series[owners[i]!], data.spokes[spoke[entries[i]!]!]]);
    const itemOf = (i: number): LayoutItem => {
      const v = value[entries[i]!]!;
      const range =
        v > hi
          ? `above the axis maximum of ${f(hi)}`
          : v < lo
            ? `below the axis minimum of ${f(lo)}`
            : `of ${f(lo)} to ${f(hi)}`;
      const px = at[i * 2]!;
      const py = at[i * 2 + 1]!;
      return {
        key: keyOf(i),
        label: series[owners[i]!]!,
        color: colors[owners[i]!]!,
        value: v,
        text: `${spokes[spoke[entries[i]!]!]}: ${write(spoke[entries[i]!]!)(v)} (${range})`,
        px,
        py,
        outline: symbolPath("circle", px, py, POINT_RADIUS + 3),
        ...(data.row[entries[i]!]! >= 0 && { row: data.row[entries[i]!]! }),
      };
    };
    let places: Map<string, number> | undefined;
    const indexOf = (key: string) => {
      places ??= new Map(entries.map((_, i) => [keyOf(i), i]));
      return places.get(key) ?? -1;
    };
    return {
      geometry,
      itemAt(px, py) {
        // Later series are drawn above earlier ones, so they win ties.
        let best = -1;
        let nearest = REACH;
        for (let i = 0; i < entries.length; i++) {
          const distance = Math.hypot(at[i * 2]! - px, at[i * 2 + 1]! - py);
          if (distance <= nearest) {
            best = i;
            nearest = distance;
          }
        }
        return best < 0 ? undefined : itemOf(best);
      },
      count: entries.length,
      item: itemOf,
      // Its dot, or without dots, its point.
      itemBounds: (i) => {
        const r = (spec.points ?? true) ? POINT_RADIUS : 0;
        const box = { x: at[i * 2]! - r, y: at[i * 2 + 1]! - r, width: 2 * r, height: 2 * r };
        return { kind: "value", box };
      },
      indexOf,
      soleRow: (key, table) => {
        const entry = table === this.table ? entries[indexOf(key)] : undefined;
        return entry !== undefined && data.sole[entry] ? data.row[entry] : undefined;
      },
      summary: () => this.#summary({ ...data, spokes, series }, drawn, lo, hi, f, write, fieldText),
      omissions,
    };
  }

  /** Where each value of the shown series is drawn. */
  #place(data: Values, shown: readonly number[], place: Placement): Drawn {
    const { starts, spoke, value } = data;
    const entries: number[] = [];
    const owners: number[] = [];
    const polygons: Drawn["polygons"] = [];
    for (const s of shown) {
      const from = entries.length;
      for (let e = starts[s]!; e < starts[s + 1]!; e++) {
        entries.push(e);
        owners.push(s);
      }
      polygons.push({ series: s, from, to: entries.length });
    }
    const at = new Float64Array(entries.length * 2);
    entries.forEach((e, i) => {
      const distance = place.distance(value[e]!);
      const angle = place.angles[spoke[e]!]!;
      at[i * 2] = place.cx + distance * Math.cos(angle);
      at[i * 2 + 1] = place.cy + distance * Math.sin(angle);
    });
    return { entries, owners, at, polygons };
  }

  /**
   * The values at the center and the rim: `domain`, or from 0 (or the
   * smallest shown value, when negative) to a round number above the
   * largest, so the center reads as nothing.
   */
  #domain(data: Values, shown: readonly number[], tickCount: number): readonly [number, number] {
    if (this.spec.domain) return this.spec.domain;
    const { starts, value } = data;
    let smallest = 0;
    let largest = Number.NEGATIVE_INFINITY;
    for (const s of shown) {
      for (let e = starts[s]!; e < starts[s + 1]!; e++) {
        smallest = Math.min(smallest, value[e]!);
        largest = Math.max(largest, value[e]!);
      }
    }
    if (!(largest > smallest)) largest = smallest + (Math.abs(smallest) || 1);
    const nice = niceDomain(smallest, largest, tickCount);
    // Rounding outward can pass the largest double; the values' own extent is finite.
    return Number.isFinite(nice[0]) && Number.isFinite(nice[1]) ? nice : [smallest, largest];
  }

  /** A ring through each spoke at each of `rings` and at the rim, and a line from the center along each spoke. */
  #grid(rings: readonly number[], hi: number, place: Placement, frame: LayoutFrame): LineGeometry {
    const { theme } = frame;
    const { cx, cy, radius, angles } = place;
    const path = new Polyline();
    for (const value of [...rings, hi]) {
      const distance = place.distance(value);
      path.break();
      for (const angle of angles)
        path.push(cx + distance * Math.cos(angle), cy + distance * Math.sin(angle));
      path.push(cx + distance * Math.cos(angles[0]!), cy + distance * Math.sin(angles[0]!));
    }
    for (const angle of angles) {
      path.break();
      path.push(cx, cy);
      path.push(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
    }
    return {
      kind: "line",
      draw: lineDrawing,
      key: "radar-grid",
      stroke: theme.grid,
      strokeWidth: 1,
      dash: theme.style.grid.dash.length > 0 ? theme.style.grid.dash : undefined,
      path,
    };
  }

  /**
   * Each shown series' polygon: a translucent fill when it has a value on
   * every spoke, an outline through neighboring values, and dots. Fills go
   * below every outline, so overlapping polygons stay readable.
   */
  #polygons(drawn: Drawn, data: Values, colors: readonly string[], frame: LayoutFrame): Geometry[] {
    const { theme } = frame;
    const count = data.spokes.length;
    const opacity = this.spec.fillOpacity ?? 0.15;
    const fills: PathShape[] = [];
    const lines: LineGeometry[] = [];
    const dots: PointGeometry[] = [];
    // A series' positions by spoke; NaN where it has no value.
    const corners = new Float64Array(count * 2);
    for (const { series: s, from, to } of drawn.polygons) {
      corners.fill(Number.NaN);
      for (let i = from; i < to; i++) {
        const k = data.spoke[drawn.entries[i]!]!;
        corners[k * 2] = drawn.at[i * 2]!;
        corners[k * 2 + 1] = drawn.at[i * 2 + 1]!;
      }
      const x = (k: number) => corners[(k % count) * 2]!;
      const y = (k: number) => corners[(k % count) * 2 + 1]!;
      const has = (k: number) => !Number.isNaN(x(k));
      let gap = -1;
      for (let k = 0; k < count && gap < 0; k++) if (!has(k)) gap = k;
      if (gap < 0 && opacity > 0) {
        const outline = new SvgPath();
        outline.moveTo(x(0), y(0));
        for (let k = 1; k < count; k++) outline.lineTo(x(k), y(k));
        outline.closePath();
        fills.push({
          d: outline.d,
          fill: colors[s]!,
          stroke: undefined,
          strokeWidth: 0,
          opacity,
          dash: undefined,
        });
      }
      // Around the polygon from just past a missing value, if there is one,
      // so each run of neighboring values is one stretch of the outline.
      const path = new Polyline();
      const first = gap < 0 ? 0 : gap + 1;
      for (let step = 0; step <= count; step++) {
        const k = first + step;
        if (!has(k)) {
          path.break();
          continue;
        }
        // A whole polygon returns to its first value; a broken one stops before the gap.
        if (step === count && gap >= 0) break;
        path.push(x(k), y(k));
      }
      lines.push({
        kind: "line",
        draw: lineDrawing,
        key: `radar-line-${s}`,
        stroke: colors[s]!,
        strokeWidth: theme.style.line.strokeWidth,
        dash: undefined,
        path,
      });
      if (this.spec.points ?? true)
        dots.push({
          kind: "point",
          draw: pointDrawing,
          key: `radar-points-${s}`,
          fill: colors[s]!,
          fillOpacity: 1,
          opaque: true,
          radius: POINT_RADIUS,
          symbol: "circle",
          coords: Float32Array.from(drawn.at.subarray(from * 2, to * 2)),
          count: to - from,
        });
    }
    if (fills.length === 0) return [...lines, ...dots];
    const filled: ShapesGeometry = {
      kind: "shapes",
      draw: shapesDrawing,
      key: "radar-fills",
      shapes: fills,
      font: `${theme.fontSize}px ${theme.font}`,
      fontSize: theme.fontSize,
    };
    return [filled, ...lines, ...dots];
  }

  /**
   * The rings' values beside the first spoke, the rim's first, as many as
   * fit, written as `scale` writes them where given (the value fields'
   * format); the center, where every spoke meets, is left unlabeled.
   */
  #ticks(
    rings: readonly number[],
    hi: number,
    stepped: boolean,
    place: Placement,
    spokeLabels: readonly SpokeLabel[],
    frame: LayoutFrame,
    font: string,
    lineHeight: number,
    scale?: (value: number) => string,
  ): TextGeometry {
    const { locale } = frame;
    const values = [...rings, hi];
    // Rings and rim alike, unless the rim is off their steps and needs its own precision.
    const texts = scale
      ? values.map(scale)
      : stepped
        ? numberTickLabels(values, locale)
        : [...numberTickLabels(rings, locale), formatNumber(hi, locale)];
    const ticks = values
      .map((v, i) => ({ text: texts[i]!, x: place.cx + 4, y: place.cy - place.distance(v) }))
      .reverse();
    const fitted = fitTickLabels(ticks, spokeLabels, frame.bounds, frame.measure, font, lineHeight);
    const halo = labelHalo(this.spec.halo, frame);
    return plainLabels("radar-ticks", fitted, frame.theme.muted, "start", halo);
  }

  /** What a radar of too few or too many spokes draws: nothing, and a sentence saying why. */
  #empty(series: number, spokes: number, text: ItemText | undefined): LayoutResult {
    const what = this.#what(text);
    const why =
      series === 0 || spokes === 0
        ? `Radar of ${what}, with nothing to show.`
        : spokes < 3
          ? `Radar of ${what}, with ${count(spokes, "spoke", "spokes")}: too few to draw (a radar needs 3).`
          : `Radar of ${what}, with ${spokes} spokes: too many to draw (a radar draws at most ${MAX_SPOKES}).`;
    return {
      ...drawnEmpty(why),
      // A radar of a polygon's spokes draws them all, or none.
      omissions: () =>
        series === 0 || spokes === 0 ? [] : [{ reason: "limit", unit: "spoke", count: spokes }],
    };
  }

  /** What the radar shows, its fields named by their labels where `text` (the chart's field displays) gives them. */
  #what(text?: ItemText): string {
    const { spec } = this;
    const label = (field: string) => text?.label(field) ?? field;
    return spec.fields
      ? (spec.label ?? spec.fields.map(label).join(", "))
      : `${label(spec.value!)} by ${label(spec.category!)}`;
  }

  #summary(
    data: Values,
    drawn: Drawn,
    lo: number,
    hi: number,
    f: (value: number) => string,
    write: (spoke: number) => (value: number) => string,
    text: ItemText | undefined,
  ): string {
    const what = this.#what(text);
    const { spokes, series, spoke, value } = data;
    const { entries, owners, polygons } = drawn;
    if (entries.length === 0) return `Radar of ${what}, with nothing to show.`;
    const places = entries.map((_, i) => i);
    // The value furthest up (`sign` 1) or down; of sums alike, none.
    const furthest = (what: string, sign: number) => {
      const { item: i, tied } = largestOf(places, (i) => sign * value[entries[i]!]!);
      if (tied && this.spec.reduce === "sum") return "";
      const e = entries[i]!;
      // A radar of one polygon names only spokes.
      const owner = series.length > 1 ? `${series[owners[i]!]}'s ` : "";
      return ` ${what}: ${owner}${spokes[spoke[e]!]} ${write(spoke[e]!)(value[e]!)}.`;
    };
    // The series with values here: in a facet panel, some may have none.
    const filled = polygons.filter(({ from, to }) => to > from).length;
    const many = series.length > 1 ? `${count(filled, "series", "series")} over ` : "";
    return `Radar of ${what}: ${many}${count(spokes.length, "spoke", "spokes")}, from ${f(lo)} at the center to ${f(hi)} at the rim.${furthest("Highest", 1)}${furthest("Lowest", -1)}`;
  }
}

/** Refuses a radar of too few spokes to make a polygon, or too many to read. */
function checkSpokes(spokes: number, option: string): void {
  if (spokes < 3 || spokes > MAX_SPOKES)
    throw new Error(`radar ${option}: expected 3 to ${MAX_SPOKES} spokes; received ${spokes}`);
}

/** "1 spoke", "5 spokes". */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A category field's values that rows hold, and each code's place among them. */
interface Used {
  codes: Int32Array;
  /** The values, null last for the missing category's where kept. */
  names: (string | null)[];
  place: Int32Array;
  /** The place of rows missing a value, where kept and a row misses one; -1 otherwise. */
  missing: number;
}

/** What a radar keeps of rows missing its spoke field's and series field's categories. */
interface Keep {
  readonly spokes: boolean;
  readonly series: boolean;
}

/** Every policy, as one object each, which caches key values by. */
const KEEPS: readonly Keep[] = [
  { spokes: false, series: false },
  { spokes: false, series: true },
  { spokes: true, series: false },
  { spokes: true, series: true },
];

/**
 * The values of a category field that rows hold, in dictionary order, and
 * each code's place among them (-1 for codes no row holds); with `keep`,
 * the missing category's last, where a row misses one.
 */
function used(table: Table, field: string, keep: boolean): Used {
  const { codes, dictionary } = table.categories(field);
  const held = heldCodes(codes, dictionary.length);
  const names: (string | null)[] = held.map((code) => dictionary[code]!);
  const place = new Int32Array(dictionary.length).fill(-1);
  held.forEach((code, i) => {
    place[code] = i;
  });
  const missing = keep && codes.some((code) => code < 0) ? names.push(null) - 1 : -1;
  return { codes, names, place, missing };
}

/**
 * `rows` (the first `length` rows without them) grouped by series, in row
 * order within each: series s's rows are `order[offsets[s]]` to
 * `order[offsets[s + 1] - 1]`. Rows of no series (`seriesOf` -1) are left out.
 */
function rowsBySeries(
  rows: Uint32Array | undefined,
  length: number,
  seriesCount: number,
  seriesOf: (row: number) => number,
): { offsets: Int32Array; order: Int32Array } {
  const count = rows ? rows.length : length;
  const offsets = new Int32Array(seriesCount + 1);
  for (let k = 0; k < count; k++) {
    const s = seriesOf(rows ? rows[k]! : k);
    if (s >= 0) offsets[s + 1]!++;
  }
  for (let s = 0; s < seriesCount; s++) offsets[s + 1]! += offsets[s]!;
  const order = new Int32Array(offsets[seriesCount]!);
  const next = offsets.slice(0, seriesCount);
  for (let k = 0; k < count; k++) {
    const row = rows ? rows[k]! : k;
    const s = seriesOf(row);
    if (s >= 0) order[next[s]!++] = row;
  }
  return { offsets, order };
}

/**
 * A radar chart: spokes from a center, evenly spaced clockwise from the top,
 * and a polygon per series through its values. Spokes are the values of
 * `category`, with `value` the number on each, or the number `fields`, each
 * series' last row its polygon.
 *
 * ```ts
 * radar(scores, { category: "skill", value: "score", series: "player" })
 * radar(players, { fields: ["speed", "power", "range"], series: "name" })
 * ```
 */
export function radar<D extends TableData>(
  data: D,
  options: RadarOptions<SchemaIn<D>>,
): TableMark<Frozen<RadarSpec>, SchemaIn<D>> {
  const table = tableOf(data, "radar data");
  // Fields are the spokes themselves: a category and a value given too are dropped.
  const other = options.fields === undefined ? ["fields"] : ["category", "value"];
  const spec = specOf<RadarSpec>("radar", RADAR_NAMES, options, table, other);
  const { domain } = spec;
  if (domain !== undefined) spec.domain = [domain[0], domain[1]];
  return made(
    new RadarMark(spec, table as unknown as Table) as unknown as TableMark<
      Frozen<RadarSpec>,
      SchemaIn<D>
    >,
    "radar",
    options,
  );
}
