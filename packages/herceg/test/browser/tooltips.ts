// Pointing at charts and reading their tooltips, and a table of
// observations whose series each have times of their own.

import { encodedCategory, time } from "../../src/data/column.ts";
import { orderedTable } from "../../src/data/ordered.ts";
import type { Chart } from "../../src/dom/chart.ts";

/** Moves the pointer to pixel (`px`, `py`) of the chart and draws. */
export function pointAt(chart: Chart, px: number, py: number): void {
  const rect = chart.root.getBoundingClientRect();
  chart.root.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: rect.left + px,
      clientY: rect.top + py,
    }),
  );
  chart.render();
}

/** Points at `x` on the x axis, at the plot's middle. */
export function hover(chart: Chart, x: number): void {
  const { plot } = chart.getPanels()[0]!;
  pointAt(chart, chart.toPixel(x, { axis: "x" })!, plot.y + plot.height / 2);
}

/** The tooltip boxes shown, the chart's own first (pinned ones take the focus, not aria-hidden). */
export const boxesOf = (chart: Chart) =>
  [...chart.root.children].filter(
    (child): child is HTMLDivElement =>
      child instanceof HTMLDivElement &&
      child.style.padding === "8px 10px" &&
      child.style.display === "block",
  );
export const boxOf = (chart: Chart) => boxesOf(chart)[0];
/** The box's rows as text, its heading first where it has one. */
export const rowsOf = (chart: Chart) =>
  [...(boxOf(chart)?.children ?? [])].map((row) => row.textContent);

/** Presses a key on the chart. */
export const press = (chart: Chart, key: string) =>
  chart.root.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
/** What the chart last announced. */
export const said = (chart: Chart) => chart.root.querySelector("[aria-live]")!.textContent;

const SERIES = ["pump-a", "pump-b", "flow"] as const;
/** The first observation's time. */
export const START = Date.UTC(2026, 9, 1, 11, 42, 7, 318);
/** Observations a second apart, every series in one ordered table, each 40 ms after the one before. */
export function observations() {
  const times: number[] = [];
  const codes: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < 20; i++)
    for (const [s] of SERIES.entries()) {
      times.push(START + i * 1_000 + s * 40);
      codes.push(s);
      values.push(100 * (s + 1) + i + 0.31);
    }
  return orderedTable(
    {
      time: time(Float64Array.from(times)),
      series: encodedCategory(Int32Array.from(codes), SERIES),
      value: Float64Array.from(values),
    },
    { orderBy: "time" },
  );
}
/** An observation's row in a tooltip: "pump-a 245.3 11:42:07.318". */
export const ROW = [
  { series: true },
  " ",
  { value: true, format: { number: ".1f" } },
  " ",
  { field: "time", format: { time: "%H:%M:%S.%L" } },
] as const;
