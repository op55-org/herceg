// The engine as the examples import it, keeping each chart it makes for the
// test to look at.
import {
  type Chart,
  type ChartOptions,
  createChart as create,
} from "../../packages/herceg/src/index.ts";

export * from "../../packages/herceg/src/index.ts";

export const charts: Chart[] = [];

export function createChart(element: HTMLElement, options: ChartOptions): Chart {
  const chart = create(element, options);
  charts.push(chart);
  return chart;
}
