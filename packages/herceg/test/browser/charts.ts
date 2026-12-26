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

/**
 * Reads each of `charts` as a user does: points at a row of its tooltip's,
 * where column `a` of `OwnData` is 2, then leaves it; `settled` waits for
 * the frame, and for what the framework renders of it.
 */
export async function pointAtEach(
  charts: readonly Chart[],
  settled: () => Promise<unknown>,
): Promise<void> {
  // Their first frame asks for what reads the pointer.
  await settled();
  for (const chart of charts) await loaded(chart);
  for (const leave of [false, true]) {
    for (const chart of charts)
      if (leave) pointAt(chart, -1, -1);
      else pointAt(chart, chart.toPixel(1, { axis: "x" })!, chart.toPixel(2, { axis: "y" })!);
    await settled();
    for (const chart of charts) await loaded(chart);
  }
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
