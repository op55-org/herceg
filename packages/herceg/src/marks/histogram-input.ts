// What a histogram spec may combine, checked before a mark is made: by the
// marks, and by spec validation (spec/validate.ts) without them.

import { otherAxis } from "./value-axis.ts";

/** Options of bars that 2D histograms, whose cells count pairs, have no use for. */
export const BARS_ONLY = [
  "series",
  "color",
  "stack",
  "dodge",
  "cumulative",
  "element",
  "commonNorm",
  "fill",
  "fillOpacity",
  "shrink",
  "outline",
] as const;

/** Options of 2D histograms' color scale. */
export const CELLS_ONLY = [
  "colors",
  "colorDomain",
  "colorMidpoint",
  "colorType",
  "threshold",
] as const;

const NORMALIZE = ["count", "frequency", "probability", "percent", "density"];

/**
 * Whether `bins` gives bins for each axis, `{ x, y }` (either or neither
 * left to its default), rather than one definition.
 */
export function perAxisBins(bins: unknown): bins is { x?: unknown; y?: unknown } {
  return (
    typeof bins === "object" &&
    bins !== null &&
    !Array.isArray(bins) &&
    !("step" in bins) &&
    ("x" in bins || "y" in bins || Object.keys(bins).length === 0)
  );
}

export function histogramFormError(spec: Record<string, unknown>): string | undefined {
  if (spec.x === undefined && spec.y === undefined) return "histogram: needs x, y, or both";
  if (spec.normalize !== undefined && !NORMALIZE.includes(spec.normalize as string))
    return `histogram normalize: expected "count", "frequency", "probability", "percent", or "density"; received ${JSON.stringify(spec.normalize)}`;
  const { bins } = spec;
  if (typeof bins === "object" && bins !== null && !Array.isArray(bins) && "step" in bins) {
    if ("x" in bins || "y" in bins)
      return "histogram bins: { step } bins both axes alike, { x, y } each; give one form";
  }
  if (spec.x !== undefined && spec.y !== undefined) {
    const bars = BARS_ONLY.find((name) => spec[name] !== undefined);
    if (bars === "series")
      return "histogram series: a 2D histogram of x and y counts one distribution; facet by the field instead";
    if (bars)
      return `histogram ${bars}: for bars of x or y; a 2D histogram of both takes none, so drop it`;
    if (typeof spec.axis === "string" && spec.axis !== "left")
      return `histogram axis: a 2D histogram places cells, on no ${otherAxis(spec.axis)}`;
    if (typeof bins === "object" && bins !== null && !Array.isArray(bins) && !("step" in bins)) {
      const extra = Object.keys(bins).find((key) => key !== "x" && key !== "y");
      if (extra !== undefined)
        return `histogram bins.${extra}: bins of a 2D histogram are { x, y }; drop ${extra}`;
    }
    const { threshold } = spec;
    if (
      threshold !== undefined &&
      threshold !== false &&
      !(typeof threshold === "number" && threshold >= 0 && Number.isFinite(threshold))
    )
      return `histogram threshold: expected a number of at least 0, or false; received ${JSON.stringify(threshold)}`;
    return undefined;
  }
  const cells = CELLS_ONLY.find((name) => spec[name] !== undefined);
  if (cells)
    return `histogram ${cells}: colors the cells of 2D histograms of x and y; bars take fill`;
  if (perAxisBins(bins))
    return `histogram bins: { x, y } bins both axes of a 2D histogram; give one bin definition for ${spec.x !== undefined ? "x" : "y"}`;
  if (spec.y !== undefined && typeof spec.axis === "string" && spec.axis !== "left")
    return `histogram axis: horizontal histograms have no ${otherAxis(spec.axis)}`;
  for (const name of ["commonNorm", "cumulative", "dodge", "outline"] as const)
    if (spec[name] !== undefined && typeof spec[name] !== "boolean")
      return `histogram ${name}: expected true or false; received ${JSON.stringify(spec[name])}`;
  if (spec.stack !== undefined && typeof spec.stack !== "boolean" && spec.stack !== "fill")
    return `histogram stack: expected true, false, or "fill"; received ${JSON.stringify(spec.stack)}`;
  if (spec.stack && spec.dodge === true) return "histogram: dodge or stack, not both; drop one";
  if (spec.element !== undefined && !["bars", "step", "poly"].includes(spec.element as string))
    return `histogram element: expected "bars", "step", or "poly"; received ${JSON.stringify(spec.element)}`;
  if (spec.dodge === true && spec.element !== undefined && spec.element !== "bars")
    return `histogram dodge: places bars side by side in each bin; drop dodge, or draw element: "bars"`;
  const { shrink } = spec;
  if (shrink !== undefined && !(typeof shrink === "number" && shrink > 0 && shrink <= 1))
    return `histogram shrink: expected a share of the bin above 0, up to 1; received ${JSON.stringify(shrink)}`;
  for (const name of ["shrink", "outline"] as const)
    if (spec[name] !== undefined && spec.element !== undefined && spec.element !== "bars")
      return `histogram ${name}: for bars, whose steps and polygons fill their bins and draw their outlines; drop ${name}, or draw element: "bars"`;
  return undefined;
}
