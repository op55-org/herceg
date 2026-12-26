// Compile-time checks of the component types, run by `npm run typecheck`
// (svelte-check). Markup is checked through the same component signatures
// these calls use, but cannot expect errors, so failing cases are written
// here; `Readme.svelte` holds the examples of the README and the frameworks guide.
import { type Chart as HercegChart, table, time } from "herceg";
import type { ComponentProps } from "svelte";
import {
  BoxPlot,
  type Chart,
  Custom,
  Dendrogram,
  Histogram,
  Line,
  Point,
  Rule,
  Text,
} from "../src/index.js";

declare const timestamps: Float64Array;
declare const p50: Float64Array;
declare const p99: Float64Array;
/** Svelte's own first argument of a component. */
declare const internals: never;

const metrics = table({ time: time(timestamps), p50, p99, service: ["api", "db"] });
const deploys = table({ at: time([Date.now()]), version: ["v2"] });

Line(internals, { data: metrics, x: "time", y: ["p50", "p99"] });
Line(internals, { data: metrics, x: "time", y: "p50", series: "service" });
// @ts-expect-error fields are checked against the component's data
Line(internals, { data: metrics, x: "time", y: "missing" });
// @ts-expect-error along x, a category field is not a numeric encoding
Line(internals, { data: metrics, x: "time", y: "service", orient: "x" });
// A category y lays a line along y, its values on x.
Line(internals, { data: metrics, x: "p50", y: "service" });
// A category field places points in its bands; sizes stay numeric.
Point(internals, { data: metrics, x: "service", y: "p50" });
// @ts-expect-error point sizes are number fields
Point(internals, { data: metrics, x: "service", y: "p50", size: "service" });

Rule(internals, { y: 250, label: "SLO" });
Rule(internals, { data: deploys, x: "at", label: { field: "version" } });
Rule(internals, { data: deploys, x: "version" });
// @ts-expect-error rule positions from data are fields of numbers, times, or categories
Rule(internals, { data: deploys, x: "nowhere" });
// @ts-expect-error with data, text is a field of it, also next to constant positions
Rule(internals, { data: deploys, x: 5, label: { field: "missing" } });
Text(internals, { x: Date.now(), y: 100, label: { text: "now", style: { align: "end" } } });
// @ts-expect-error constant text needs a label
Text(internals, { x: 1, y: 2 });
// @ts-expect-error text from data needs a label
Text(internals, { data: deploys, x: "at", y: 1 });

// `draw` is typed from the table when there is one.
Custom(internals, { data: metrics, x: "time", draw: ({ table }) => table.numbers("p50") });
Custom(internals, { draw: ({ text }) => text(1, 2, "label") });
Custom(internals, {
  data: metrics,
  x: "time",
  y: "p50",
  series: "service",
  pointText: (row, format, s) => format.y(s.y[row]!),
  draw: ({ series }) => series.map((s) => s.color),
});
// @ts-expect-error a custom mark's series field is a category field
Custom(internals, { data: metrics, x: "time", y: "p50", series: "p99", draw: () => {} });
// @ts-expect-error x is a field of data
Custom(internals, { data: metrics, x: "missing", draw: () => {} });
// @ts-expect-error without data, draw gets no table
Custom(internals, { draw: ({ table }) => table });
// @ts-expect-error data is a table
Custom(internals, { data: 5, draw: () => {} });

type ChartProps = ComponentProps<typeof Chart>;
export const options: ChartProps = {
  title: "Request latency",
  y: { title: "ms" },
  interaction: { zoom: true },
  onselect: ({ selection }) => selection?.kind === "brush" && selection.x?.[0].toFixed(),
  onviewport: ({ scales, views }) => [scales[0]?.view, views[0]?.yRight],
  onhover: ({ inspection }) => inspection?.points.map(({ mark, row }) => [mark, row]),
};
// @ts-expect-error chart options keep herceg's types
export const wrongTitle: ChartProps = { title: 3 };
// @ts-expect-error handlers receive the event's payload
export const wrongHandler: ChartProps = { onviewport: (domain: number) => domain };
export const bound: HercegChart | null | undefined = options.chart;

// A component's fields are those of its own `data`, however its options are
// made: of forms that exclude each other, or read from the table.
Histogram(internals, { data: metrics, x: "time", bins: 20, series: "service", stack: true });
Histogram(internals, { data: metrics, x: "time", y: "p50", bins: { x: 20, y: 10 } });
// @ts-expect-error binned fields are fields of the data
Histogram(internals, { data: metrics, x: "missing" });
// @ts-expect-error dodge and stack exclude each other
Histogram(internals, { data: metrics, x: "time", dodge: true, stack: true });
// @ts-expect-error data is required
Histogram(internals, { x: "time" });
const linkage = table({ first: [0], second: [1], height: [2], label: ["a"] });
const tree = { second: "second", height: "height", leaves: ["a", "b"] } as const;
Dendrogram(internals, { data: linkage, first: "first", ...tree });
// @ts-expect-error child ids are fields of the data
Dendrogram(internals, { data: linkage, first: "missing", ...tree });
// @ts-expect-error child ids are number fields
Dendrogram(internals, { data: linkage, first: "label", ...tree });
// @ts-expect-error data is required
Dendrogram(internals, { first: "first", ...tree });

const boxData = table({
  group: ["a"],
  low: [0],
  q1: [1],
  median: [2],
  q3: [3],
  high: [4],
});
const boxFields = { low: "low", q1: "q1", median: "median", q3: "q3", high: "high" } as const;
BoxPlot(internals, { data: boxData, x: "group", ...boxFields });
// @ts-expect-error raw and precomputed forms exclude each other
BoxPlot(internals, { data: boxData, x: "group", y: "median", ...boxFields });
