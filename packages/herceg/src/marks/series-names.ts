// Series' names and value writers from the chart's field displays: a series
// is named by its value field's label (wide data, one series) or its series
// value as its field's display writes it (long data), a pair of the two by
// both, and writes its values through its value field's display. Names are
// text only: identities, keys, and colors stay raw. Charts bring it with
// their first code; names of parts and pairs' own names are over it
// (marks/features/names.ts).

import type { ChartFields, ShownField } from "../fields/chart.ts";
import type { SeriesPair } from "../spec/state.ts";
import type { Mark } from "./mark.ts";
import type { Series } from "./series.ts";

/** How a mark's series are named through the chart's displays. */
export interface SeriesNames {
  /** The display of a field of the mark's table. */
  of(field: string | undefined): ShownField | undefined;
  /** A series value as its field's display writes it (null, the missing category, as its missing text). */
  value(value: string | null): string;
  /** A value field's label. */
  field(field: string): string;
  /** A pair's default name: both parts as their displays write them ("Revenue, North"). */
  pair(pair: SeriesPair): string;
  /**
   * A series' own name: its value field's label (a summary's field, of
   * counts too), its series value as written, or a pair's both.
   */
  own(s: Series): string;
  /** `s`'s source, from its key (see `seriesKey`): a y field, or a series field's value, a pair's too. */
  source(key: string): string | null;
  /** The name of a legend entry a part of `s`' pair stands for. */
  entry(pair: SeriesPair): string;
  /** Gives `s` the writers and the description of its value fields' displays. */
  write(s: Series): void;
}

/** The names of `mark`'s series through `fields`; as the mark gives them without it. */
export function seriesNames(mark: Mark, fields: ChartFields | undefined): SeriesNames {
  const { field: series, values, pairs } = mark.identity!;
  // A range's low end is its first field's (a band's low field; an error
  // bar's low end, or its center), its high end its second's.
  const [low, high] = values;
  const { label } = mark.spec as { label?: unknown };
  const of: SeriesNames["of"] = (field) =>
    field === undefined ? undefined : fields?.of(mark.table, field);
  const text = of(series)?.text;
  // Writers of each value field, made once.
  const writers = new Map<string, Series["write"]>();
  const writerOf = (field: string) => {
    if (!writers.has(field)) writers.set(field, valueWriter(mark, of(field)));
    return writers.get(field);
  };
  const names: SeriesNames = {
    of,
    value: (value) => (text ? text(value) : (value ?? "–")),
    field: (field) => of(field)?.label ?? field,
    pair: ({ field, value }) => `${names.field(field)}, ${names.value(value)}`,
    own: (s) => {
      if (s.pair) return names.pair(s.pair);
      const source = sourceOf(s.key);
      if (series !== undefined) return names.value(source);
      // A single series' name the mark gives wins, its field's name too.
      if (typeof label === "string" && s.label === label) return label;
      // Without a series field, sources are value fields.
      const field = mark.summarizes ? low! : (s.field ?? source!);
      return of(field)?.label ?? (mark.summarizes ? field : source!);
    },
    source: sourceOf,
    entry: (pair) => (pairs?.color === "field" ? names.field(pair.field) : names.value(pair.value)),
    write: (s) => {
      // A series' value field of the mark's table: for a summary of one,
      // that field where its values are the field's (a box plot's
      // medians), not counts of it.
      const field = mark.summarizes
        ? mark.summarizes === "values"
          ? low
          : undefined
        : (s.field ?? (s.range ? high : undefined));
      if (field !== undefined) s.write = writerOf(field);
      if (s.range && low !== undefined) s.write0 = writerOf(low);
      s.about = of(field)?.description;
      s.fields = fields;
    },
  };
  return names;
}

/**
 * How a series of `mark` writes the values of a number or time field with
 * display `shown` in tooltips, the keyboard, and the text alternative,
 * given how the surface writes them otherwise (`fallback`: its axis'
 * writer in the panel inspected, a subplot's or a named scale's, with
 * their formats and guides; numbers as charts write them without one):
 * missing values and mappings as the display says; else the axis' own
 * `tooltipFormat`; else the field's format; else `fallback` (see
 * `ShownField.over`). Undefined where the display of a number field
 * writes nothing of its own.
 */
function valueWriter(mark: Mark, shown: ShownField | undefined): Series["write"] {
  // Times are written as times, whatever else their display gives.
  if (
    !shown ||
    shown.kind === "category" ||
    (shown.kind !== "time" && !shown.format && !shown.textKey)
  )
    return undefined;
  // Rugs place values along the axis they are inspected along; other marks across it.
  const onX = mark.spec.type === "rug" ? mark.tooltip === "x" : mark.tooltip === "y";
  // Times a mark places on an axis of numbers (bars' lengths) are written as times.
  const numbers = shown.kind === "time" && mark.channelKind?.(onX ? "x" : "y") !== "time";
  return (fallback) => shown.over(fallback, numbers);
}

/** See `SeriesNames.source`. */
function sourceOf(key: string): string | null {
  const source = (JSON.parse(key) as (string | null | SeriesPair)[])[1]!;
  return typeof source === "object" ? (source?.value ?? null) : source;
}
