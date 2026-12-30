// What axes read of the chart's field displays (`fields`), for the guide
// compiler: the format the fields placed on each position scale agree on,
// which its axis writes where it gives none of its own; the text of
// categories, where the fields on a band axis agree on their mappings; and
// axes' titles of parts, whose `{ label }` parts are fields' labels
// (docs/guide/fields.md, "Axes"). It loads with the displays (fields/compile.ts).

import type { ChartFields, ShownField } from "../fields/chart.ts";
import type { Mark } from "../marks/mark.ts";
import type { AxisContext } from "../model/axis.ts";
import type { GuideKit } from "../model/guides.ts";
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

/** What `config`'s axes read of its marks' displays, `fields`: every configured mark's, hidden or not. */
export function guideFields(config: ChartConfig, fields: ChartFields, kit: GuideKit): GuideFields {
  // Every field marks read by a name, for titles' labels.
  const named = new Map<string, (ShownField | undefined)[]>();
  for (const mark of config.marks as readonly Mark[]) {
    if ((mark as { layout?: boolean }).layout || !mark.table) continue;
    for (const field of mark.table.fields())
      named.set(field, [...(named.get(field) ?? []), fields.of(mark.table, field)]);
  }
  return {
    axis: kit.fieldAxes(config.marks as readonly Mark[], fields),
    categories: (axis, keys, labels) =>
      categories(kit, config.marks as readonly Mark[], axis, fields, keys, labels),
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
  kit: GuideKit,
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
    for (const { field } of kit.fieldsIn(spec[axis])) {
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
