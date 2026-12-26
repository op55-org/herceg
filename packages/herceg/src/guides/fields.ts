// What axes read of the chart's field displays (`fields`), for the guide
// compiler: the format the fields placed on each position scale agree on,
// which its axis writes where it gives none of its own; the text of
// categories, where the fields on a band axis agree on their mappings; and
// axes' titles of parts, whose `{ label }` parts are fields' labels
// (docs/guide/fields.md, "Axes"). It loads with the displays (fields/compile.ts).

import { type ChartFields, fills, type ShownField } from "../fields/chart.ts";
import type { Mark } from "../marks/mark.ts";
import type { AxisContext } from "../model/axis.ts";
import type { ChartConfig } from "../model/model.ts";
import type { AxisTitleSpec, TitlePart } from "../spec/encoding.ts";

/** What axes take from the chart's field displays. */
export interface GuideFields {
  /**
   * `context`, the context of an axis of scale `scale`, with the format
   * the fields placed on the scale agree on below its own: a number axis'
   * ticks and values, and a time axis' values (its ticks keep their
   * calendar labels). `paths` takes where that format is given, for
   * messages.
   */
  axis(context: AxisContext, scale: string, paths: WeakMap<object, string>): AxisContext;
  /**
   * The texts of the bands of the band axis along `axis`, from their keys
   * (raw values) and labels: as the display of the fields marks place there
   * in bands writes them, where every such field of their kind (categories,
   * or numbers and times) has one and they agree on it; undefined where
   * every band keeps its label.
   */
  categories(
    axis: "x" | "y",
    keys: readonly string[],
    labels: readonly (string | null)[],
  ): readonly string[] | undefined;
  /** `title` as text: its `{ label }` parts written as the fields of that name are labeled. */
  title(title: AxisTitleSpec | undefined): string | undefined;
  /**
   * `values` of category field `field` (a facet's), as the displays of the
   * marks' tables holding it write them, where every such display maps or
   * names missing values and they agree; undefined where values are
   * written as they are. Null is the missing category.
   */
  values(field: string, values: readonly (string | null)[]): readonly string[] | undefined;
}

/** Keys of marks' specs placing fields on position scales: x's, and y's (or yRight's). */
const KEYS = ["x", "x1", "x2", "y", "y1", "y2"] as const;
/**
 * Keys of marks' specs placing fields on their value axis (y, or x for
 * marks inspected along y): a candle's prices, a precomputed box's
 * statistics.
 */
const VALUES: Readonly<Record<string, readonly string[]>> = {
  candlestick: ["open", "high", "low", "close"],
  boxplot: ["low", "q1", "median", "q3", "high"],
};

/**
 * The fields `config`'s marks place on each position scale, with their
 * displays from `fields` (none without displays): every configured mark's,
 * whichever of its series are hidden. Values a mark computes in other
 * units (counts, shares of a stack) place none.
 */
export function guideFields(
  config: ChartConfig,
  fields: ChartFields,
  scaleOfAxis: (axis: string | undefined) => string,
): GuideFields {
  const placed = new Map<string, (ShownField | undefined)[]>();
  // Every field marks read by a name, for titles' labels.
  const named = new Map<string, (ShownField | undefined)[]>();
  for (const mark of config.marks as readonly Mark[]) {
    if ((mark as { layout?: boolean }).layout || !mark.table) continue;
    const spec = mark.spec as unknown as Record<string, unknown> & { axis?: string };
    // Stacks to their shares place shares along their values.
    const shares = fills(mark) ? (mark.tooltip === "y" ? "x" : "y") : undefined;
    const values = mark.tooltip === "y" ? "x" : "y";
    for (const key of [...KEYS, ...(VALUES[spec.type as string] ?? [])]) {
      const axis = (KEYS as readonly string[]).includes(key) ? (key[0] as "x" | "y") : values;
      if (axis === shares) continue;
      for (const { field, scale } of fieldsIn(spec[key])) {
        if (!mark.table.has(field)) continue;
        const name = scale ?? (axis === "x" ? "x" : scaleOfAxis(spec.axis));
        const shown = fields.of(mark.table, field);
        placed.set(name, [...(placed.get(name) ?? []), shown]);
      }
    }
    for (const field of mark.table.fields())
      named.set(field, [...(named.get(field) ?? []), fields.of(mark.table, field)]);
  }
  return {
    axis: (context, scale, paths) => {
      const { type, spec } = context;
      if (type === "band") return context;
      const kind = type === "time" ? "time" : "number";
      const on = placed.get(scale)?.filter((shown) => !shown || shown.kind === kind) ?? [];
      const first = on[0];
      // Number ticks take the agreed format below the axis' format, and
      // values below its tooltipFormat, whatever they are (functions too):
      // the axis' format shortens its ticks, never the values.
      if (!first?.format || on.some((shown) => shown?.formatKey !== first.formatKey))
        return context;
      const agreed = first.format;
      paths.set(agreed, `${first.from.format}.format`);
      const values = { ...spec, tooltipFormat: spec?.tooltipFormat ?? agreed };
      return {
        ...context,
        spec: type === "time" ? values : { ...values, format: spec?.format ?? agreed },
      };
    },
    categories: (axis, keys, labels) =>
      categories(config.marks as readonly Mark[], axis, fields, keys, labels),
    values: (field, values) => {
      let agreed: ShownField | null | undefined;
      for (const { table } of config.marks as readonly Mark[]) {
        if (!table?.has(field) || table.kind(field) !== "category") continue;
        const shown = fields.of(table, field);
        agreed =
          shown?.textKey && (agreed === undefined || agreed?.textKey === shown.textKey)
            ? shown
            : null;
      }
      return agreed ? values.map((value) => agreed.text(value)) : undefined;
    },
    title: (title) => {
      if (!Array.isArray(title)) return title as string | undefined;
      return (title as readonly TitlePart[])
        .map((part) => {
          if (typeof part === "string") return part;
          const labels = new Set(
            (named.get(part.label) ?? []).map((shown) => shown?.label ?? part.label),
          );
          // Fields of one name labeled differently (two tables' rules) are named by it.
          return labels.size === 1 ? [...labels][0]! : part.label;
        })
        .join("");
    },
  };
}

/** See `GuideFields.categories`. */
function categories(
  marks: readonly Mark[],
  axis: "x" | "y",
  fields: ChartFields,
  keys: readonly string[],
  labels: readonly (string | null)[],
): readonly string[] | undefined {
  // By the kind of band key, "c:" for categories and "n:" for numbers and
  // times: the display the fields marks place in bands agree on, else null.
  // The missing category's band is written as categories are.
  const agreed = new Map<string, ShownField | null>();
  for (const mark of marks) {
    const table = mark.table;
    if (!table || mark.channelKind?.(axis) !== "category") continue;
    const spec = mark.spec as unknown as Record<string, unknown>;
    for (const { field } of fieldsIn(spec[axis])) {
      if (!table.has(field)) continue;
      const kind = table.kind(field) === "category" ? "c:" : "n:";
      const shown = fields.of(table, field);
      const before = agreed.get(kind);
      agreed.set(
        kind,
        (shown?.textKey || (kind === "n:" && shown?.format)) &&
          (before === undefined ||
            (before?.kind === shown.kind &&
              before.textKey === shown.textKey &&
              before.formatKey === shown.formatKey))
          ? shown
          : null,
      );
    }
  }
  if (![...agreed.values()].some(Boolean)) return undefined;
  // One writer per kind of key; values neither mapped nor formatted keep their band's label.
  let label = "";
  const writers = new Map(
    [...agreed].map(([kind, shown]) => [kind, shown?.writer(undefined, () => label)]),
  );
  return keys.map((key, i) => {
    // The missing category's band ("m:", `MISSING_BAND`) is written as its field's missing value.
    const missing = key === "m:";
    const kind = missing ? "c:" : key.slice(0, 2);
    label = labels[i] ?? "–";
    const raw = key.slice(2);
    return writers.get(kind)?.(kind === "n:" ? Number(raw) : missing ? null : raw) ?? label;
  });
}

/** The fields a spec's position option names: a field, several, or a coordinate's, with the scale it names. */
function fieldsIn(given: unknown): { field: string; scale?: string | undefined }[] {
  if (typeof given === "string") return [{ field: given }];
  if (Array.isArray(given))
    return given
      .filter((one): one is string => typeof one === "string")
      .map((field) => ({ field }));
  if (typeof given === "object" && given !== null) {
    const { field, scale } = given as { field?: unknown; scale?: unknown };
    if (typeof field === "string")
      return [{ field, scale: typeof scale === "string" ? scale : undefined }];
  }
  return [];
}
