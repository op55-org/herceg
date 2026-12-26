// Which scale of a drawn panel is which: the built-in ones (x, y, yRight)
// and the value axes of `yAxes` by name. The interaction controller, loaded
// apart from the chart, takes these in its kit rather than importing them,
// which would split this module into a chunk of its own.

import type { DrawnAxes, DrawnAxis, DrawnPanel, ScaleInstance } from "./model.ts";
import { isScaleName } from "./scales.ts";

/**
 * The key of an instance of a scale among the views and instances a model
 * keeps: "x", "y", and "yRight" before their instance's name; a value axis
 * of `yAxes`, whose name may hold anything, as JSON.
 */
export function viewKey(scale: string, instance: string): string {
  return isScaleName(scale) ? `${scale} ${instance}` : JSON.stringify([scale, instance]);
}

/**
 * `panel` with y the scale of value axis `scale` in it (a brush on that
 * axis draws there with it); as it is for none, or one it does not draw.
 */
export function withY<T extends DrawnPanel>(panel: T, scale: string | undefined): T {
  const y = scale === undefined ? undefined : panel.axes.get(scale)?.plan.scale;
  return y && y !== panel.y ? { ...panel, y } : panel;
}

/** The value axis of a selection's owner: its scale other than x. */
export function verticalOf(
  owner: { readonly scales: readonly ScaleInstance[] } | null | undefined,
): string | undefined {
  return owner?.scales.find(({ scale }) => scale !== "x")?.scale;
}

/** Something of each axis a panel has, as the API gives it: those of `yAxes` by name, where it has any. */
export interface ByAxis<T> {
  x: T;
  y?: T;
  yRight?: T;
  yAxes?: Record<string, T>;
}

/** What `read` gives for each of `axes`. */
export function byAxis<T>(axes: DrawnAxes, read: (axis: DrawnAxis, scale: string) => T): ByAxis<T> {
  const all = Array.from(axes, ([scale, axis]) => [scale, read(axis, scale)] as const);
  const named = all.filter(([scale]) => !isScaleName(scale));
  return {
    ...(Object.fromEntries(all.filter(([scale]) => isScaleName(scale))) as unknown as ByAxis<T>),
    ...(named.length > 0 && { yAxes: Object.fromEntries(named) }),
  };
}
