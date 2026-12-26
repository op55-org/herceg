// TanStack's line tooltip shows every series at the pointer's x, as the other
// libraries' do: its grouped focus keeps one point per group, so lines the
// adapter leaves ungrouped would share a tooltip of a single point.

import { afterEach, expect, it } from "vitest";
import { adapter } from "../adapters/tanstack.ts";
import { timeSeries } from "../datasets.ts";
import type { ChartHandle, ChartKind } from "./adapter.ts";
import { type ChartData, hovered, writes } from "./expect.ts";

afterEach(() => document.body.replaceChildren());

async function mount(
  kind: "line" | "area" | "scatter",
  data: ChartData,
): Promise<ChartHandle<ChartData>> {
  const container = document.createElement("div");
  // As the harness's box: TanStack scales its SVG to its container.
  container.style.cssText = "width:800px;height:400px";
  document.body.append(container);
  const options = { width: 800, height: 400, tooltip: true, large: false, zoom: false };
  return await (adapter[kind] as ChartKind<ChartData>).create(container, data, options);
}

/** Moves the pointer to row `row` of series 0's mark; returns where that is. */
function move(chart: ChartHandle<ChartData>, row: number) {
  // TanStack's adapter finds the point by its row, not by its values.
  const pointer = chart.pixelOf(0, row, Number.NaN, Number.NaN);
  document.elementFromPoint(pointer.x, pointer.y)!.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: pointer.x,
      clientY: pointer.y,
      pointerType: "mouse",
    }),
  );
  return pointer;
}

it("names no item in a zoomed line or scatter, whose marks have only the rows in view", async () => {
  const lines = timeSeries(2, 100, 1);
  const points = { x: lines.x.map((_, i) => i), y: lines.ys[0]! };
  // The rows in view start before item 10 (a line keeps one more on each side), so row 41 is another item.
  for (const [kind, data, first] of [
    ["line", lines, 9],
    ["scatter", points, 10],
  ] as const) {
    const chart = await mount(kind, data);
    await chart.setViewport!(data.x[10]!, data.x[90]!);
    const target = { pointer: move(chart, 41), kind, data };
    await expect.poll(() => hovered(chart.drawn(), target)).toBeUndefined();
    const readout = chart.drawn().readout!;
    const y = ("ys" in data ? data.ys[0]! : data.y)[first + 41]!;
    expect(writes(readout.text, y)).toBe(true);
    expect(readout.index).toBeUndefined();
    // Whole again, the item is named.
    await chart.setData(data);
    move(chart, 50);
    await expect.poll(() => chart.drawn().readout?.index).toBe(50);
    chart.destroy();
  }
});

for (const kind of ["line", "area"] as const)
  it(`lists every series of a ${kind} chart at a target, and names the item`, async () => {
    const data = timeSeries(10, 5_000, 1);
    const chart = await mount(kind, data);
    // At 511 another series' line is drawn over series 0's.
    for (const item of [250, 511, 2_500]) {
      const pointer = move(chart, item);
      await expect.poll(() => hovered(chart.drawn(), { pointer, kind, data })).toBeUndefined();
      const readout = chart.drawn().readout!;
      expect(readout.index).toBe(item);
      const names = [...readout.text.matchAll(/([a-z]+ \d+) -?\d/g)].map((match) => match[1]);
      expect(names.sort()).toEqual([...data.names].sort());
    }
    chart.destroy();
  });
