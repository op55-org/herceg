// Series' names and value writers from the chart's field displays and a
// mark's `label` parts (docs/guide/fields.md, "Names"): a series is named
// by its parts, else by its value field's label (wide data, one series) or
// its series value as its field's display writes it (long data); a pair of
// a value field and a series value by a name of its own (`pairNames`),
// else by its parts or both displays; legend entries several series share
// through a color field are named by that value; and each series writes
// its values through its value field's display. Names are text only:
// identities, keys, and colors stay raw.

import type { Table } from "../../data/table.ts";
import type { ChartFields, ShownField } from "../../fields/chart.ts";
import type { FeatureKit, MarkFeatures } from "../../model/features.ts";
import type { NamePart } from "../../spec/encoding.ts";
import type { PairName } from "../../spec/spec.ts";
import type { SeriesPair } from "../../spec/state.ts";
import type { ChartMark, Mark } from "../mark.ts";
import type { Series } from "../series.ts";
import type { MarkScope } from "./identity.ts";
import type { ItemNames } from "./item-legends.ts";

/** Where a mark's names are worked out: its name in messages, its index, and its id or index. */
interface NamedAt {
  readonly path: string;
  readonly index: number;
  readonly mark: string | number;
}

/**
 * Names `mark`'s series, and gives them their value writers, from the
 * chart's displays (`fields`) and the mark's `label` parts, over what its
 * other features do (the features given, changed in place): their palette
 * reads parts as their raw form, and their `attach` names each series
 * after it. `own` is the prefix of the identity keys the core gives the
 * mark's series. `entries` holds, by the identity prefix of the legend
 * entries a color field's values stand for, the table and field of each
 * mark sharing them, as the chart's marks are named: an entry is named by
 * the text their displays all write (`ChartFields.entry`), else by its raw
 * value. `items` learns the fields the mark names its entries by, and the
 * entries its own parts name, which displays never rename (see
 * `itemLegends`). `pairs` learns how the mark names a pair it may not
 * draw yet, which a scale's domain lists. Throws, naming the part, for
 * parts a name cannot read; undefined where nothing names them.
 */
export function naming(
  kit: FeatureKit,
  mark: Mark,
  own: string | undefined,
  scope: MarkScope | undefined,
  fields: ChartFields | undefined,
  at: NamedAt,
  entries: Map<string, [Table, string][]>,
  items: ItemNames | undefined,
  pairs: Map<ChartMark, (pair: SeriesPair) => string>,
): (<F extends MarkFeatures>(features: F) => F) | undefined {
  const label = (mark.spec as { label?: unknown }).label;
  const parts = Array.isArray(label) ? (label as readonly NamePart[]) : undefined;
  const given = (mark.spec as { pairNames?: readonly PairName[] }).pairNames;
  if (scope) items?.series(scope.color, mark.table, scope.field);
  if (!fields && !parts && !given) return undefined;
  const table = mark.table;
  const series = mark.identity?.field;
  const ownNames = given && pairNamesOf(kit, given, mark, at);
  // A line's or area's color field it keeps one color per series by, other than its series field.
  const color =
    scope?.field !== undefined &&
    scope.field !== series &&
    scope.rows === undefined &&
    (mark.spec.type === "line" || mark.spec.type === "area")
      ? scope.field
      : undefined;
  if (parts) checkParts(kit, parts, mark, series, color, at);
  const paired = !!mark.identity?.pairs;
  const of = (field: string | undefined) =>
    field === undefined ? undefined : fields?.of(table, field);
  const bySeries = of(series);
  const byColor = of(color);
  const seriesText = bySeries?.writer();
  const colorText = byColor?.writer();
  const shared = color === undefined ? undefined : scope?.color;
  // Each mark sharing entries through its color field names them by its field's display.
  if (shared !== undefined) entries.set(shared, [...(entries.get(shared) ?? []), [table!, color!]]);
  // Writers of each value field, made once.
  const writers = new Map<string, Series["write"]>();
  const writerOf = (field: string) => {
    if (!writers.has(field)) writers.set(field, valueWriter(mark, of(field)));
    return writers.get(field);
  };
  // A series' value field of the mark's table: for a summary of one, that
  // field where its values are the field's (a box plot's medians), not
  // counts of it; for a range, its high end (a band's ends are its fields,
  // and its series' none).
  const [low, high] = mark.identity!.values;
  const valueField = (s: Series) =>
    mark.summarizes
      ? mark.summarizes === "values"
        ? low
        : undefined
      : (s.field ?? (s.range ? high : undefined));
  /** A series value as its field's display writes it (null, the missing category, as its missing text). */
  const valueName = (value: string | null) => (seriesText ? seriesText(value) : (value ?? "–"));
  /** A value field's label. */
  const fieldName = (field: string) => of(field)?.label ?? field;
  /** A pair's default name: both parts as their displays write them ("Revenue, North"). */
  const pairName = (pair: SeriesPair) => `${fieldName(pair.field)}, ${valueName(pair.value)}`;
  /**
   * A series' own name: its value field's label (a summary's field, of
   * counts too), its series value as written, or a pair's both.
   */
  const ownName = (s: Series, source: string | null): string => {
    if (s.pair) return pairName(s.pair);
    if (series !== undefined) return valueName(source);
    // Without a series field, sources are value fields.
    const field = mark.summarizes ? low! : (s.field ?? source!);
    return of(field)?.label ?? (mark.summarizes ? field : source!);
  };
  // How a pair a scale's domain lists is named before the mark draws it:
  // by its own name, else its parts where they read nothing of its rows.
  if (paired)
    pairs.set(mark, (pair) => {
      const named = ownNames?.get(pairKey(pair));
      if (named !== undefined) return named;
      if (!parts) return pairName(pair);
      const written = parts.map((part) =>
        typeof part === "string"
          ? part
          : part.series
            ? pairName(pair)
            : part.seriesPart === "field"
              ? fieldName(pair.field)
              : part.seriesPart === "series" || part.field === series
                ? valueName(pair.value)
                : part.label !== undefined
                  ? (of(part.label)?.label ?? part.label)
                  : undefined,
      );
      return written.every((text) => text !== undefined) ? written.join("") : pairName(pair);
    });
  /** What a part of a series' identity reads, raw: its parts' text, a field's name for its label. */
  const raw = (source: string) =>
    parts!.map((part) => (typeof part === "string" ? part : (part.label ?? source))).join("");
  return (base) => {
    const palette = base.palette.bind(base);
    const attach = base.attach.bind(base);
    // One series named by parts stands for their raw form, as a mark's text label does.
    const single = parts && series === undefined;
    base.palette = (p) => {
      const inner = palette(p);
      return single
        ? (key, given, paint, entry) =>
            inner(key, Array.isArray(given) ? raw(sourceOf(key)!) : given, paint, entry)
        : inner;
    };
    base.attach = (s) => {
      const source = sourceOf(s.key);
      if (single && Array.isArray(s.label)) {
        s.label = raw(source!);
        if (own !== undefined && s.entry?.startsWith(own))
          s.entry = `${own}${JSON.stringify(s.label)}}`;
      }
      attach(s);
      // A value the series' color field holds throughout, which a part of its name may read.
      const held =
        color !== undefined && scope?.color !== undefined && s.entry?.startsWith(scope.color)
          ? (JSON.parse(s.entry) as { value: string | null }).value
          : undefined;
      // A pair's name of its own wins over every other, which it leaves unread.
      const named = s.pair && ownNames?.get(pairKey(s.pair));
      if (named !== undefined) {
        s.label = named;
        if (s.entry !== undefined && s.entryLabel === undefined) items?.own(s.entry);
      } else
        s.label = parts
          ? parts
              .map((part, i) => {
                if (typeof part === "string") return part;
                if (part.series) return ownName(s, source);
                if (part.seriesPart !== undefined)
                  return part.seriesPart === "field"
                    ? fieldName(s.pair!.field)
                    : valueName(s.pair!.value);
                if (part.label !== undefined) return of(part.label)?.label ?? part.label;
                if (part.field === series) return s.pair ? valueName(source) : ownName(s, source);
                // Missing throughout the series, it is its missing text.
                if (held === undefined && missingIn(s, table!, part.field))
                  return colorText ? colorText(null) : "–";
                if (held === undefined)
                  throw new kit.ChartError({
                    code: "series-varies",
                    path: `marks[${at.index}].label[${i}].field`,
                    mark: at.mark,
                    message: `${at.path} label[${i}].field: "${part.field}" changes within series "${ownName(s, source)}"; a name reads a field constant within each series`,
                  });
                return colorText ? colorText(held) : (held ?? "–");
              })
              .join("")
          : // A single series' name the mark gives wins, its field's name too.
            series === undefined && typeof label === "string" && s.label === label
            ? s.label
            : ownName(s, source);

      // An entry shared through the color field is named by its value, as
      // the marks sharing it write it where they all write it alike; one a
      // pair's part names, by that part.
      if (s.entryLabel !== undefined && shared !== undefined)
        s.entryLabel = fields?.entry(entries.get(shared)!, s.entryLabel) ?? s.entryLabel;
      else if (s.pair && s.entryLabel !== undefined)
        s.entryLabel =
          mark.identity?.pairs?.color === "field"
            ? fieldName(s.pair.field)
            : valueName(s.pair.value);
      else if (parts && s.entry !== undefined) items?.own(s.entry);
      // A range's low end is its first field's (a band's low field; an error
      // bar's low end, or its center).
      const field = valueField(s);
      if (field !== undefined) s.write = writerOf(field);
      if (s.range && low !== undefined) s.write0 = writerOf(low);
      s.about = of(field)?.description;
      s.fields = fields;
    };
    return base;
  };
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

/** The marks whose series may be pairs of several value fields and a series field's values. */
const PAIRED: readonly string[] = ["line", "area", "bar"];

/** The axis a mark's values lie along: y, or x for marks inspected along y (horizontal bars). */
function valueAxis(mark: Mark): "x" | "y" {
  return mark.tooltip === "y" ? "x" : "y";
}

/** A pair's key among a mark's names of pairs: its parts. */
function pairKey(pair: SeriesPair): string {
  return JSON.stringify([pair.field, pair.value]);
}

/**
 * A mark's pairs' names of their own, by their parts (`pairKey`).
 * Throws for a mark without pairs, and for a pair of a field other than
 * the mark's value fields; a series value the mark does not draw yet is
 * named for when it comes.
 */
function pairNamesOf(
  kit: FeatureKit,
  given: readonly PairName[],
  mark: Mark,
  at: NamedAt,
): Map<string, string> {
  const refuse = (key: string, why: string): never => {
    throw new kit.ChartError({
      code: "invalid-option",
      path: `marks[${at.index}].pairNames${key}`,
      mark: at.mark,
      message: `${at.path} pairNames${key}: ${why}`,
    });
  };
  const identity = mark.identity;
  if (!identity?.pairs)
    refuse(
      "",
      `names the pairs of several ${valueAxis(mark)} fields split by a series field; give both, or drop pairNames`,
    );
  const names = new Map<string, string>();
  const firsts = new Map<string, number>();
  given.forEach(({ field, value, name }, i) => {
    if (!identity!.values.includes(field))
      refuse(
        `[${i}].field`,
        `"${field}" is not one of this ${mark.spec.type}'s value fields; use ${identity!.values.map((f) => JSON.stringify(f)).join(" or ")}`,
      );
    const key = pairKey({ field, value });
    const first = firsts.get(key);
    if (first !== undefined)
      refuse(`[${i}]`, `this pair already has a name at pairNames[${first}]; give it one name`);
    firsts.set(key, i);
    names.set(key, name);
  });
  return names;
}

/**
 * Refuses parts a series' name cannot read: values, looks, fields other
 * than the mark's series field and a line's or area's color field, and
 * parts of pairs a mark without them does not have.
 */
function checkParts(
  kit: FeatureKit,
  parts: readonly NamePart[],
  mark: Mark,
  series: string | undefined,
  color: string | undefined,
  at: NamedAt,
): void {
  const refuse = (i: number, key: string, why: string): never => {
    throw new kit.ChartError({
      code: "invalid-option",
      path: `marks[${at.index}].label[${i}]${key}`,
      mark: at.mark,
      message: `${at.path} label[${i}]${key}: ${why}`,
    });
  };
  if (parts.length === 0) refuse(0, "", "a name of parts needs one; give text, or parts");
  parts.forEach((part, i) => {
    if (typeof part === "string") return;
    const given = (typeof part === "object" && part !== null ? Object.keys(part) : []).filter(
      (key) => (part as Record<string, unknown>)[key] !== undefined,
    );
    if ((part as { value?: unknown }).value !== undefined)
      refuse(i, "", "a series' name has no value; use { series: true }, { field }, or { label }");
    for (const key of ["style", "format"])
      if (given.includes(key))
        refuse(i, `.${key}`, `a name is written in the legend's and tooltip's look; drop ${key}`);
    const ways = given.filter(
      (key) => key === "series" || key === "field" || key === "label" || key === "seriesPart",
    );
    if (ways.length !== 1 || given.length !== 1)
      refuse(i, "", "expected text, { series: true }, { field }, { label }, or { seriesPart }");
    const { seriesPart } = part as { seriesPart?: unknown };
    if (seriesPart !== undefined) {
      if (seriesPart !== "field" && seriesPart !== "series")
        refuse(
          i,
          ".seriesPart",
          `expected "field" or "series"; received ${JSON.stringify(seriesPart)}`,
        );
      if (!mark.identity?.pairs)
        refuse(
          i,
          ".seriesPart",
          PAIRED.includes(mark.spec.type)
            ? `names a part of the pairs of several ${valueAxis(mark)} fields split by a series field; give both, or use { series: true }`
            : `names a part of the pairs of a line's, area's, or bar's several value fields split by a series field; use { series: true }`,
        );
      return;
    }
    const { series: one } = part as { series?: unknown };
    if (one !== undefined && one !== true)
      refuse(i, ".series", `expected true; received ${JSON.stringify(one)}`);
    const named = part.label ?? part.field;
    if (named !== undefined && (typeof named !== "string" || !mark.table?.has(named)))
      refuse(
        i,
        part.label !== undefined ? ".label" : ".field",
        `no field ${JSON.stringify(named)}; the table has ${mark
          .table!.fields()
          .map((field) => JSON.stringify(field))
          .join(", ")}`,
      );
    if (part.field === undefined || part.field === series || part.field === color) return;
    if (series === undefined && (mark.identity?.values.length ?? 0) > 1)
      refuse(
        i,
        ".field",
        `this ${mark.spec.type}'s series are its value fields; use { series: true }`,
      );
    const reads = [series, color].flatMap((field) =>
      field === undefined ? [] : [JSON.stringify(field)],
    );
    refuse(
      i,
      ".field",
      reads.length
        ? `"${part.field}" does not split the series; a name reads the series field or the color field (${reads.join(" or ")})`
        : `this ${mark.spec.type} has one series; give it a series field, or name it with text or { label }`,
    );
  });
}

/** Whether category field `field` is missing at every row of `s` (read only where it holds no one value). */
function missingIn(s: Series, table: Table, field: string): boolean {
  const { codes } = table.categories(field as never);
  for (let k = 0; k < s.length; k++) if (codes[s.rows ? s.rows[k]! : k]! >= 0) return false;
  return true;
}

/**
 * A series' source, from its key (see `seriesKey`): a y field, or a series
 * field's value, a pair's too.
 */
function sourceOf(key: string): string | null {
  const source = (JSON.parse(key) as unknown[])[1];
  if (source !== null && typeof source === "object")
    return (source as { value: string | null }).value;
  return source === null ? null : String(source);
}
