import { createChart, histogram, table } from "herceg";

export function render(element: HTMLElement, _x: Float64Array, y: Float64Array) {
  return createChart(element, { marks: [histogram(table({ y }), { x: "y" })] });
}
