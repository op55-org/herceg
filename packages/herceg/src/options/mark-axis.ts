// The value axes marks name in their `axis`: "left" (the default) for the
// scale y, "right" for yRight, and the names the chart's `yAxes` declare.
// The full check of options and portable-spec validation refuse a mark's
// axis here, so that they agree; marks/value-axis.ts reads what it names.

/**
 * A mark's `axis`: "left" (y's, the default), "right" (yRight's), or the
 * name of one of the chart's `yAxes`.
 */
export type MarkAxis = "left" | "right" | (string & {});

/** The value axes every chart has names for: y's ("left") and yRight's ("right"). */
export const MARK_AXES = ["left", "right"] as const;

/**
 * Why `value` cannot be a mark's `axis` in a chart declaring the value
 * axes `declared` (by name, in `yAxes`' order): text naming none of them
 * is an unknown reference, anything else an invalid option; undefined
 * where it names one, or is absent (the default axis).
 */
export function markAxisProblem(
  value: unknown,
  declared: readonly string[] = [],
): readonly ["invalid-option" | "unknown-reference", string] | undefined {
  if (
    value === undefined ||
    (typeof value === "string" &&
      (MARK_AXES.includes(value as (typeof MARK_AXES)[number]) || declared.includes(value)))
  )
    return undefined;
  const names = [...MARK_AXES, ...declared].map((name) => JSON.stringify(name));
  const choices =
    names.length > 2 ? `${names.slice(0, -1).join(", ")}, or ${names.at(-1)}` : names.join(" or ");
  if (typeof value === "string" && value !== "")
    return [
      "unknown-reference",
      `unknown value axis ${JSON.stringify(value)}; use ${choices}, or declare it in yAxes`,
    ];
  const shown =
    typeof value === "string"
      ? JSON.stringify(value)
      : value !== null && typeof value === "object"
        ? Array.isArray(value)
          ? "an array"
          : "an object"
        : String(value);
  return ["invalid-option", `unknown value ${shown}; use ${choices}`];
}
