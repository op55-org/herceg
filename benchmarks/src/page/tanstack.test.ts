// TanStack's line tooltip shows every series at the pointer's x, as the other
// libraries' do: its grouped focus keeps one point per group, so lines the
// adapter leaves ungrouped would share a tooltip of a single point.

import { afterEach, expect, it } from "vitest";
import { adapter } from "../adapters/tanstack.ts";
import { timeSeries } from "../datasets.ts";
import type { ChartHandle, ChartKind } from "./adapter.ts";
import { type ChartData, hovered, writes } from "./expect.ts";
import { hoverItems } from "./targets.ts";

const SERIES = 10;
const POINTS = 5_000;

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

/** The names a tooltip writes before its values. */
const namesIn = (text = "") => [...text.matchAll(/([a-z]+ \d+) -?\d/g)].map((match) => match[1]);

for (const kind of ["line", "area"] as const)
  it(`lists every series of a ${kind} chart at each target, and names the item`, async () => {
    const data = timeSeries(SERIES, POINTS, 1);
    const chart = await mount(kind, data);
    // Among these targets are items another series' line is drawn over (511).
    for (const item of hoverItems(kind, POINTS, 70).slice(0, 12)) {
      const pointer = move(chart, item);
      await expect.poll(() => hovered(chart.drawn(), { pointer, kind, data })).toBeUndefined();
      const readout = chart.drawn().readout!;
      expect(readout.index).toBe(item);
      expect(namesIn(readout.text).sort()).toEqual([...data.names].sort());
    }
    chart.destroy();
  });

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

it("names a replacement's series, and keeps its names through appends and zooms", async () => {
  const data = timeSeries(2, 100, 1);
  const chart = await mount("line", data);
  const next = { ...timeSeries(2, 100, 2), names: ["host 1", "host 2"] };
  const shown = async () => {
    move(chart, 50);
    await expect
      .poll(() => namesIn(chart.drawn().readout?.text).sort())
      .toEqual(["host 1", "host 2"]);
  };
  await chart.setData(next);
  await shown();
  const last = next.x.at(-1)!;
  await chart.append!(Float64Array.of(last + 1000), [Float64Array.of(1), Float64Array.of(2)], 100);
  await shown();
  await chart.setViewport!(next.x[10]!, next.x[90]!);
  await shown();
  chart.destroy();
});
