// What the adapters' browser tests (packages/react, vue, and svelte) do with
// a chart they rendered. None of it runs a framework's updates: each
// adapter's tests do that themselves.

import type { Chart } from "../../src/dom/handle.ts";

/** Waits for all the chart loads. */
export async function loaded(chart: Chart): Promise<void> {
  for (let loading = chart.loading; loading; loading = chart.loading) await loading;
}

/** Moves the pointer to pixel (`px`, `py`) of the chart. */
export function pointAt(chart: Chart, px: number, py: number): void {
  const { left, top } = chart.root.getBoundingClientRect();
  chart.root.dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, clientX: left + px, clientY: top + py }),
  );
}

type Update = Parameters<Chart["update"]>[0];

/** The options of each `chart.update` call from now on. */
export function spyUpdates(chart: Chart): Update[] {
  const updates: Update[] = [];
  const update = chart.update.bind(chart);
  chart.update = (options) => {
    updates.push(options);
    return update(options);
  };
  return updates;
}
