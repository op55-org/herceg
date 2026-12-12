// What a mark's `axis` names, for the chart's own code; the full check of
// options refuses what names none (options/mark-axis.ts), and imports
// nothing of the chart's, so the two live apart.

/**
 * The scale a mark's `axis` places its values on: "y" by default and for
 * "left", "yRight" for "right", else the scale `yAxes` names so.
 */
export function scaleOfAxis(axis: string | undefined): string {
  return axis === undefined || axis === "left" ? "y" : axis === "right" ? "yRight" : axis;
}

/**
 * How messages refusing a mark's `axis` (other than "left") name it and say
 * to drop it: `right axis; drop axis: "right"`, or `value axis "rate"; drop axis`.
 */
export function otherAxis(axis: string): string {
  return axis === "right"
    ? 'right axis; drop axis: "right"'
    : `value axis ${JSON.stringify(axis)}; drop axis`;
}
