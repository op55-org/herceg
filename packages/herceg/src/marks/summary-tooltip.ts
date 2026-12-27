// The tooltips of marks whose items summarize rows (bins, boxes, violins,
// contours): what they are made of, the measures each mark's items have, and
// the check that their parts read only what such an item says of itself, as
// no one row is there to read.

import type { Schema } from "../data/table.ts";
import type { MeasurePart } from "../spec/encoding.ts";
import { ChartError, type ChartErrorCode } from "../spec/errors.ts";
import type { BoxMeasure, ViolinMeasure } from "../spec/spec.ts";
import type { LabelPartOf } from "./encoding.ts";

/** The measures of the items of histograms and hexbins, of box plots and boxen, and of violins. */
export const BIN_MEASURES = ["count", "value"] as const;
export const BOX_MEASURES: readonly BoxMeasure[] = ["low", "q1", "median", "q3", "high", "count"];
export const VIOLIN_MEASURES: readonly ViolinMeasure[] = [
  "min",
  "q1",
  "median",
  "q3",
  "max",
  "count",
];

/**
 * The tooltip of a mark whose items summarize rows: parts as other marks'
 * take them, where `{ field }` writes the item's own value of a field it
 * groups by (a bin's edges, a box's category), and `{ measure }` a number
 * worked out for it, one of `M`. Any other field is refused: the rows
 * summarized have no one value of it.
 */
export interface SummaryTooltip<S extends Schema, M extends string> {
  /**
   * Each item as parts, in place of its name and value: text,
   * `{ series: true }` (what the tooltip names it by), `{ value: true }`
   * (the whole text the tooltip writes of it, or its number in `format`),
   * `{ field }`, `{ measure }`, or `{ label }` (a field's label), each in
   * its `style`. Hover events, the keyboard's announcements, and
   * `chart.inspect()` read the same text.
   * @minItems 1
   */
  content?: readonly (LabelPartOf<keyof S & string> | MeasurePart<M>)[];
  /**
   * The tooltip's heading where it shows one item of this mark alone, in
   * place of the place it reads: parts, as `content`'s.
   * @minItems 1
   */
  heading?: readonly (LabelPartOf<keyof S & string> | MeasurePart<M>)[];
}

const KINDS = ["field", "series", "value", "label", "measure"] as const;

const quoted = (names: readonly unknown[]) =>
  names.map((name) => JSON.stringify(name)).join(" or ");

/**
 * Refuses a summarizing mark's `tooltip` that its items cannot say: rows'
 * `fields` and `total`, lists of no parts, parts of several kinds, and
 * measures besides `measures`. The spec validator, whose `path` is the
 * tooltip's in the spec, asks this much. Marks ask it before they are made
 * of `input`, which it returns, and know the `fields` their items group by,
 * which alone parts read; where cells are binned by one field along two
 * axes (`twice`), a cell has two ranges of it, and no part reads it.
 */
export function summaryInput<I extends { readonly type: string; readonly tooltip?: unknown }>(
  input: I,
  measures: readonly string[],
  fields?: readonly (string | undefined)[],
  twice?: boolean,
  path?: string,
): I {
  const { type } = input;
  const tooltip = input.tooltip as { readonly [option: string]: unknown } | undefined;
  const refuse = (at: string, why: string, code: ChartErrorCode = "invalid-option") => {
    throw new ChartError({
      code,
      path: `${path ?? "tooltip"}.${at}`,
      message: `${path ?? `${type} tooltip`}.${at}: ${why}`,
    });
  };
  for (const option of ["fields", "total"])
    if (tooltip?.[option] !== undefined)
      refuse(option, `a ${type} summarizes rows; give content or heading`, "unsupported");
  for (const list of ["content", "heading"]) {
    const parts = tooltip?.[list];
    if (parts === undefined) continue;
    if (!Array.isArray(parts) || !parts.length)
      refuse(list, `expected a list of parts; received ${JSON.stringify(parts)}`);
    (parts as unknown[]).forEach((part, i) => {
      if (typeof part === "string") return;
      const at = `${list}[${i}]`;
      const given = (part ?? {}) as { readonly [kind: string]: unknown };
      const kinds = KINDS.filter((kind) => given[kind] !== undefined);
      if (kinds.length !== 1)
        refuse(
          at,
          `expected text or one of ${KINDS.join(", ")}; received ${kinds.join(" and ") || "none"}`,
        );
      const { field, measure } = given;
      const names = field === undefined ? measures : fields;
      const name = field ?? measure;
      if (name === undefined || !names) return;
      const option = `${at}.${kinds[0]}`;
      if (!names.includes(name as string))
        refuse(
          option,
          names.length
            ? `expected ${quoted(names.filter((n, k) => n !== undefined && names.indexOf(n) === k))}; received ${quoted([name])}`
            : `a ${type} has no measures`,
        );
      if (field !== undefined && twice)
        refuse(option, `${quoted([field])} is on both axes; give { series: true }`);
    });
  }
  return input;
}
