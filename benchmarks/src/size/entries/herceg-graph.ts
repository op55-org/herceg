import { category, createChart, graph, table } from "herceg";

export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
  // Links between 12 hosts, as wide as y's values sum to.
  const host = (i: number) => `host ${i % 12}`;
  const links = table({
    from: category(Array.from(x, (_, i) => host(i))),
    to: category(Array.from(x, (_, i) => host(i + 1 + (i % 3)))),
    traffic: y,
  });
  return createChart(element, {
    marks: [graph(links, { source: "from", target: "to", value: "traffic" })],
  });
}
