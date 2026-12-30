// The field displays a chart reads with its first code: a record whose
// displays give a `label`, Intl options as their `format`, or both, which
// charts of money, shares, and units mostly need. Their labels and values
// are written here, for every display, whatever else it gives; what more a
// display may give (patterns, mappings, thresholds, links, rules) and the
// checks refusing what is malformed are the display code's
// (fields/chart.ts), which a chart loads for anything not read here.

import type { RowView } from "../data/row-view.ts";
import type { Table } from "../data/table.ts";
import { type Formatter, formatNumber, formatTime } from "../format/format.ts";
import { plainFormatter, plainReads } from "../format/plain.ts";
import type { TimeZone } from "../format/zone.ts";
import { isLayoutMark } from "../marks/layout-mark.ts";
import type { Mark } from "../marks/mark.ts";
import { seriesNames } from "../marks/series-names.ts";
import type { CompiledFeatures, MarkFeatures } from "../model/features.ts";
import type { ChartConfig } from "../model/model.ts";
import type { DisplayedKind } from "../spec/fields.ts";
import { fieldsIn } from "./axes.ts";
import type { ChartFields, ShownField } from "./chart.ts";
import { missingValue } from "./values.ts";

/**
 * How a field of `kind` writes its values (see `ShownField`): `write`, its
 * format's writer, `own`, its text of missing values, and `mapped`, its
 * mappings' text of a value, where its display gives them.
 */
export function fieldWriters(
  kind: DisplayedKind,
  zone: TimeZone,
  locale: string | undefined,
  write?: Formatter,
  own?: string,
  mapped?: (value: number | string) => { readonly text?: string | undefined } | undefined,
): Pick<ShownField, "writer" | "text" | "amount" | "over"> {
  // Without a format, as charts write numbers and times.
  const plain: Formatter = (value) =>
    kind === "time" ? formatTime(value, zone, locale) : formatNumber(value, locale);
  const writer: ShownField["writer"] = (ownFormat, fallback = plain, missing = "–") => {
    const writes = ownFormat ?? write ?? fallback;
    return (value) =>
      missingValue(kind, value)
        ? (own ?? missing)
        : (mapped?.(value!)?.text ?? (typeof value === "string" ? value : writes(value!)));
  };
  return {
    writer,
    text: writer(),
    amount: (fallback) => (value) =>
      missingValue(kind, value) ? (own ?? "–") : (write ?? fallback)(value),
    over: (axis, numbers) => writer(axis?.own ? axis : undefined, numbers ? undefined : axis),
  };
}

/** Displays by table and name, as `shown` resolves each once: kept weakly, as they outlive the tables drawn. */
export function shownFields(
  shown: (table: Table, name: string) => ShownField | undefined,
): Pick<ChartFields, "of" | "labeled"> {
  const tables = new WeakMap<Table, Map<string, ShownField | undefined>>();
  const of: ChartFields["of"] = (ref, name) => {
    if (!ref) return undefined;
    const table = "source" in (ref as RowView) ? (ref as RowView).source : (ref as Table);
    let byName = tables.get(table);
    if (!byName) {
      byName = new Map();
      tables.set(table, byName);
    }
    if (!byName.has(name)) byName.set(name, shown(table, name));
    return byName.get(name);
  };
  return {
    of,
    labeled: (table, name, row, fallback) => {
      const field = of(table, name);
      // Times as dates, not by the surface's numbers.
      const write = field?.writer(undefined, field.kind === "time" ? undefined : fallback);
      return field && `${field.label} ${write!(table.value(name as never, row))}`;
    },
  };
}

/** A format's settings in one order, so that formats saying the same agree. */
export function formatKey(format: object | undefined): string {
  return format ? JSON.stringify(Object.entries(format).sort()) : "";
}

type Plain = { readonly label?: string; readonly format?: object };

/** `value` as an object of settings, not a list nor an instance (compiled fields); undefined for others. */
function settings(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value && Object.getPrototypeOf(value) === Object.prototype
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The displays of `config`'s `fields`, where this module reads them all and
 * nothing the chart draws asks more of them; undefined where the display
 * code is needed: for other settings or forms of `fields`, a format its
 * field's kind does not take or Intl does not read whole (which the display
 * code refuses by name), layout marks, labels writing values, and numbers
 * in bands.
 */
export function plainFields(config: ChartConfig): ChartFields | undefined {
  const { locale, timeZone: zone = "local", marks } = config;
  const given = settings(config.fields);
  if (!given) return undefined;
  const all = marks as readonly Mark[];
  for (const [name, display] of Object.entries(given)) {
    const { label = "", format, ...others } = settings(display) ?? { label: null };
    if (typeof label !== "string" || Object.keys(others).length) return undefined;
    if (format === undefined) continue;
    const reads = (kind: string) =>
      kind !== "category" &&
      !!settings(format) &&
      plainReads(format as object, kind === "time", zone, locale);
    const kinds = all.flatMap(({ table }) => (table?.has(name) ? [table.kind(name)] : []));
    if (!(kinds.length ? kinds.every(reads) : reads("number") || reads("time"))) return undefined;
  }
  const shown = given as Record<string, Plain>;
  if (
    all.some((mark) => {
      const spec = mark.spec as unknown as Record<string, unknown>;
      return (
        isLayoutMark(mark) ||
        typeof spec.label === "object" ||
        (["x", "y"] as const).some(
          (axis) =>
            mark.channelKind?.(axis) === "category" &&
            fieldsIn(spec[axis]).some(({ field }) => shown[field]?.format),
        )
      );
    })
  )
    return undefined;
  return {
    zone,
    ...shownFields((table, name) => {
      const display = Object.hasOwn(shown, name) && table.has(name) ? shown[name]! : undefined;
      const kind = display && table.kind(name);
      if (!display || kind === "geometry" || !Object.keys(display).length) return undefined;
      const { label = name, format } = display;
      return {
        field: name,
        kind: kind!,
        label,
        format,
        zone,
        formatKey: formatKey(format),
        textKey: "",
        ...fieldWriters(
          kind!,
          zone,
          locale,
          format && plainFormatter(format, kind === "time", zone, locale),
        ),
      } as ShownField;
    }),
    // They give no colors, which marks would draw in place of their ramps.
    tones: () => undefined,
  } as unknown as ChartFields;
}

/**
 * The mark features of a chart whose displays are all the feature compiler
 * would read (see `needsFeatures`): `fields`, which marks write by, and
 * series named and written through them.
 */
export function plainFeatures(marks: readonly Mark[], fields: ChartFields): CompiledFeatures {
  const byMark = new Map<Mark, MarkFeatures>();
  for (const mark of marks) {
    if (!mark.identity) continue;
    const names = seriesNames(mark, fields);
    byMark.set(mark, {
      palette: (palette) => palette,
      attach(s) {
        s.label = names.own(s);
        if (s.pair && s.entryLabel !== undefined) s.entryLabel = names.entry(s.pair);
        names.write(s);
      },
    });
  }
  return {
    fields,
    of: (mark) => byMark.get(mark),
    listDomains: (entries) => [...entries],
    labelLooks: (_, entries) => entries,
    domainKeys: () => [],
    ownParts: () => [],
    ownsKeys: () => false,
    update() {},
    scopes: new Set(),
  } as Partial<CompiledFeatures> as CompiledFeatures;
}
