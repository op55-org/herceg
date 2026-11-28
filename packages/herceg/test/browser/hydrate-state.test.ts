// Conditional writes on hydrated charts whose first frames wait for code:
// a basis read before the first frame still writes the views that frame
// draws, which are the chart's from its start, a chart of one panel's and
// a facet's alike. A file of its own: its charts need the guide compiler,
// which no chart on its page has loaded yet.

import { afterAll, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import type { Chart, ChartOptions } from "../../src/dom/chart.ts";
import { hydrateChart } from "../../src/dom/hydrate.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { renderToSnapshot } from "../../src/render/snapshot.ts";

const hosts: HTMLDivElement[] = [];
const charts: Chart[] = [];

afterAll(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  for (const host of hosts.splice(0)) host.remove();
});

/** A chart hydrated from a snapshot of `options`, as it travels (through JSON). */
function hydrated(options: ChartOptions): Chart {
  const host = document.createElement("div");
  host.style.cssText = "width:640px;height:320px";
  document.body.append(host);
  hosts.push(host);
  const snapshot = renderToSnapshot(options, { width: 640, height: 320, idPrefix: "state" });
  host.innerHTML = snapshot.html;
  const chart = hydrateChart(host, options, JSON.parse(JSON.stringify(snapshot)));
  charts.push(chart);
  return chart;
}

const data = () =>
  table({ t: [0, 1, 2, 0, 1, 2], v: [1, 3, 2, 2, 1, 3], host: ["a", "a", "a", "b", "b", "b"] });
// Ticks every so often need the guide compiler, which the first frames wait for.
const ticks = { ticks: { every: 0.5 } };

const one = hydrated({ errorMode: "throw", x: ticks, marks: [line(data(), { x: "t", y: "v" })] });
const faceted = hydrated({
  errorMode: "throw",
  x: { ...ticks, scope: "panel" },
  facet: facet("host"),
  marks: [line(data(), { x: "t", y: "v" })],
});
// Read before the first frames, then other state and options change, at
// once: the first frames draw at later revisions.
const bases = [one.basis, faceted.basis];
one.select([0, 1]);
faceted.update({ title: "Hosts" });
const before = [one, faceted].map((chart) => [chart.drawnRevision, chart.revision]);

it("write the views their first frames draw on a basis read before them", async () => {
  expect(before).toEqual([
    [undefined, Number(bases[0]!.split(":")[1]) + 1],
    [undefined, Number(bases[1]!.split(":")[1]) + 1],
  ]);
  for (const chart of [one, faceted]) await expect.poll(() => chart.drawnRevision).toBeDefined();
  one.setViewport({ x: [0, 1] }, { expected: bases[0] });
  expect(one.getViewport().x).toEqual([0, 1]);
  faceted.setViewport({ x: [0, 1] }, { panel: "b", expected: bases[1] });
  expect(faceted.getViewport({ panel: "b" }).x).toEqual([0, 1]);
});
