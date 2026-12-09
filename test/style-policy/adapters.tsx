// The adapters' page under the style policy (server.ts): a chart and a grid
// of each of React, Vue, and Svelte, rendered in the browser, with what the
// test reads of their sizes.

import { Chart as ReactChart } from "@herceg/react";
import { Grid as ReactGrid } from "@herceg/react/grid";
import { Chart as SvelteChart } from "@herceg/svelte";
import { Grid as SvelteGrid } from "@herceg/svelte/grid";
import { Chart as VueChart } from "@herceg/vue";
import { Grid as VueGrid } from "@herceg/vue/grid";
import { category, line, rowView, table } from "herceg";
import { createGridModel, type GridModel } from "herceg/grid";
import { createRoot } from "react-dom/client";
import { mount } from "svelte";
import { createApp, h } from "vue";

const metrics = table({
  t: Float64Array.from({ length: 50 }, (_, i) => i),
  a: Float64Array.from({ length: 50 }, (_, i) => 50 + 30 * Math.sin(i / 5)),
});
const services = table({
  service: category(Array.from({ length: 100 }, (_, i) => `svc${i}`)),
  latency: Float64Array.from({ length: 100 }, (_, i) => (i * 37) % 100),
});
const marks = () => [line(metrics, { x: "t", y: "a" })];
const model = () =>
  createGridModel({
    data: rowView(services),
    columns: [{ field: "service" }, { field: "latency" }],
  }) as unknown as GridModel;

/** A host for one framework's chart and grid, in the page. */
function place(id: string): HTMLElement {
  const element = document.createElement("section");
  element.id = id;
  document.body.append(element);
  return element;
}

createRoot(place("react")).render(
  <>
    <ReactChart title="React" height={240} marks={marks()} />
    <ReactGrid model={model()} ariaLabel="React grid" style={{ height: 200 }} />
  </>,
);

createApp({
  render: () => [
    h(VueChart, { title: "Vue", height: 240, marks: marks() }),
    h(VueGrid, { model: model(), ariaLabel: "Vue grid", style: { height: "200px" } }),
  ],
}).mount(place("vue"));

const svelte = place("svelte");
mount(SvelteChart, { target: svelte, props: { title: "Svelte", height: 240, marks: marks() } });
mount(SvelteGrid, {
  target: svelte,
  props: { model: model(), ariaLabel: "Svelte grid", style: "height: 200px" },
});

/** What the test reads: each framework's chart and grid as laid out once drawn. */
function sizes() {
  return Object.fromEntries(
    ["react", "vue", "svelte"].map((name) => {
      const section = document.getElementById(name)!;
      const chart = section.querySelector<HTMLElement>("[role=figure]");
      const grid = section.querySelector<HTMLElement>(".herceg-grid");
      const cells = [...section.querySelectorAll<HTMLElement>(".herceg-grid [role=columnheader]")];
      return [
        name,
        {
          chart: chart && [chart.offsetWidth > 0, chart.offsetHeight],
          grid: grid?.offsetHeight,
          // The second column header starts where the first ends.
          columns: cells.map((cell) => cell.offsetLeft),
        },
      ];
    }),
  );
}

declare global {
  interface Window {
    adapters: { sizes: typeof sizes };
  }
}

window.adapters = { sizes };
