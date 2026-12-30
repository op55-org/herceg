// What axes write of the chart's field displays: the format the fields
// placed on a position scale agree on, below the axis' own (docs/guide/fields.md,
// "Axes"). Charts bring it with their first code; the guide compiler takes
// it from their kit (model/guides.ts, `GUIDE_KIT`).

import type { Mark } from "../marks/mark.ts";
import { scaleOfAxis } from "../marks/value-axis.ts";
import type { AxisContext } from "../model/axis.ts";
import type { ChartFields, ShownField } from "./chart.ts";

/** Keys of marks' specs placing fields on position scales: x's, and y's (or yRight's). */
const KEYS = ["x", "x1", "x2", "y", "y1", "y2"];
/**
 * Keys of marks' specs placing fields on their value axis (y, or x for
 * marks inspected along y): a candle's prices, a precomputed box's
 * statistics.
 */
const VALUES: Readonly<Record<string, readonly string[]>> = {
  candlestick: ["open", "high", "low", "close"],
  boxplot: ["low", "q1", "median", "q3", "high"],
};

/** Whether `mark` stacks its values to their shares (`stack: "fill"`), which it places and writes. */
export function fills(mark: Mark): boolean {
  const { stack } = mark.spec as { stack?: unknown };
  return stack === "fill" || (stack as { offset?: unknown } | undefined)?.offset === "fill";
}

/** The fields a spec's position option names: a field, several, or a coordinate's, with the scale it names. */
export function fieldsIn(given: unknown): { field: string; scale?: string | undefined }[] {
  return [given].flat().flatMap((one) => {
    if (typeof one === "string") return [{ field: one }];
    const { field, scale } = (Array.isArray(given) ? {} : (one ?? {})) as Record<string, unknown>;
    return typeof field === "string"
      ? [{ field, scale: typeof scale === "string" ? scale : undefined }]
      : [];
  });
}

/**
 * How an axis of a scale reads the fields `marks` place on it, displayed
 * by `fields`: every mark's, whichever of its series are hidden. Values a
 * mark computes in other units (counts, shares of a stack) place none.
 * Gives an axis' context with the format they agree on below its own: a
 * number axis' ticks and values, and a time axis' values (its ticks keep
 * their calendar labels). `paths` takes where that format is given, for messages.
 */
export function fieldAxes(
  marks: readonly Mark[],
  fields: Pick<ChartFields, "of">,
): (context: AxisContext, scale: string, paths?: WeakMap<object, string>) => AxisContext {
  const placed = new Map<string, (ShownField | undefined)[]>();
  for (const mark of marks) {
    const { table } = mark;
    if ((mark as { layout?: boolean }).layout || !table) continue;
    const spec = mark.spec as unknown as Record<string, unknown> & { axis?: string };
    const values = mark.tooltip === "y" ? "x" : "y";
    for (const key of [...KEYS, ...(VALUES[spec.type as string] ?? [])]) {
      const axis = KEYS.includes(key) ? key[0] : values;
      // Stacks to their shares place shares along their values.
      if (axis === values && fills(mark)) continue;
      for (const { field, scale } of fieldsIn(spec[key])) {
        if (!table.has(field)) continue;
        const name = scale ?? (axis === "x" ? "x" : scaleOfAxis(spec.axis));
        placed.set(name, [...(placed.get(name) ?? []), fields.of(table, field)]);
      }
    }
  }
  return (context, scale, paths) => {
    const { type, spec } = context;
    if (type === "band") return context;
    const kind = type === "time" ? "time" : "number";
    const on = placed.get(scale)?.filter((shown) => !shown || shown.kind === kind) ?? [];
    const first = on[0];
    // Number ticks take the agreed format below the axis' format, and
    // values below its tooltipFormat, whatever they are (functions too):
    // the axis' format shortens its ticks, never the values.
    if (!first?.format || on.some((shown) => shown?.formatKey !== first.formatKey)) return context;
    const agreed = first.format;
    paths?.set(agreed, `${first.from.format}.format`);
    const values_ = { ...spec, tooltipFormat: spec?.tooltipFormat ?? agreed };
    return {
      ...context,
      spec: type === "time" ? values_ : { ...values_, format: spec?.format ?? agreed },
    };
  };
}
