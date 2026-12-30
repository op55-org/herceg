import { createChart, line, table, time } from "herceg";

// A line chart of money as the guide recommends it: the field's label and
// currency, which its axis, title, and tooltips read.
export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
  return createChart(element, {
    fields: { v: { label: "Revenue", format: { style: "currency", currency: "USD" } } },
    y: { title: [{ label: "v" }], ticks: { count: 5 } },
    marks: [line(table({ t: time(x), v: y }), { x: "t", y: "v" })],
  });
}
