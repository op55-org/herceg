// Which scale of a drawn panel is which: the built-in ones (x, y, yRight)
// and the value axes of `yAxes` by name. Code loaded apart from the chart
// (the interaction controller, value transitions) takes these in its kit
// rather than importing them, which would split this module into a chunk
// of its own; and it imports only types, so the model stays in the
// chart's first chunk.

import type { PositionScale } from "../scale/scale.ts";
import type { DrawnPanel, ScaleInstance } from "./model.ts";

/**
 * The key of an instance of a scale among the views and instances a model
 * keeps: "x", "y", and "yRight" before their instance's name; a value axis
 * of `yAxes`, whose name may hold anything, as JSON.
 */
export function viewKey(scale: string, instance: string): string {
  return scale === "x" || scale === "y" || scale === "yRight"
    ? `${scale} ${instance}`
    : JSON.stringify([scale, instance]);
}

/**
 * The instance of scale `scale` panel `panel` draws with (as `instanceOf`
 * names it), undefined for a value axis it draws nothing along.
 */
export function groupIn(panel: DrawnPanel, scale: string): string | undefined {
  return scale === "x"
    ? panel.xGroup
    : scale === "y"
      ? panel.drawsY
        ? panel.yGroup
        : undefined
      : scale === "yRight"
        ? panel.yRight && panel.yRightGroup
        : panel.yAxes?.get(scale)?.group;
}

/** The scale of `scale` in panel `panel`: none for a value axis it draws nothing along. */
export function scaleIn(panel: DrawnPanel | undefined, scale: string): PositionScale | undefined {
  return scale === "x" || scale === "yRight"
    ? panel?.[scale]
    : scale === "y"
      ? panel?.drawsY
        ? panel.y
        : undefined
      : panel?.yAxes?.get(scale)?.scale;
}

/**
 * `panel` with y the scale of value axis `scale` in it (a brush on that
 * axis draws there with it); as it is for none, or one it does not draw.
 */
export function withY<T extends DrawnPanel>(panel: T, scale: string | undefined): T {
  const y = scale === undefined ? undefined : scaleIn(panel, scale);
  return y && y !== panel.y ? { ...panel, y } : panel;
}

/** The value axis of a selection's owner: its scale other than x. */
export function verticalOf(
  owner: { readonly scales: readonly ScaleInstance[] } | null | undefined,
): string | undefined {
  return owner?.scales.find(({ scale }) => scale !== "x")?.scale;
}

/** The value axis panel `panel.y` is of: "y", else "yRight", else the first of `yAxes` it draws along. */
export function primaryOf(panel: DrawnPanel): string {
  return panel.drawsY ? "y" : panel.yRight ? "yRight" : (panel.yAxes?.keys().next().value ?? "y");
}
