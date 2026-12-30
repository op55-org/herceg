/// <reference types="vite/client" />
// Runs each example examples.ts wrote from the documentation's pages, in a
// document of the elements its page gives: it draws a chart, every row of
// it, and nothing is refused or warned of.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { mount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createApp } from "vue";
import type { Example } from "./examples.ts";
import { charts } from "./herceg.ts";

type Module = Record<string, never>;
const modules = import.meta.glob<Module>("./tmp/*/*");
const [examples] = Object.values(
  import.meta.glob<Example[]>("./tmp/examples.json", { eager: true, import: "default" }),
);

afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  vi.restoreAllMocks();
});

it.each(examples!)("$path", async ({ path, elements, draws, start }) => {
  const errors = vi.spyOn(console, "error");
  const warnings = vi.spyOn(console, "warn");
  // A link an example clicks downloads a file, which would leave the page.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue();
  document.body.innerHTML = elements;

  const module = await modules[`./tmp/${path}`]!();
  let { before } = module as { before?: number };
  if (before === undefined) {
    // A component taking rows takes the page's.
    const rows = start && (await modules[`./tmp/${start}`]!()).rows;
    before = charts.length;
    const app = document.body.appendChild(document.createElement("div"));
    if (path.endsWith(".tsx"))
      createRoot(app).render(createElement(Object.values(module)[0]!, { rows }));
    if (path.endsWith(".vue")) createApp(module.default!).mount(app);
    if (path.endsWith(".svelte")) mount(module.default!, { target: app });
    await vi.waitFor(() => expect(charts.length).toBeGreaterThan(before!));
  }

  expect(charts.length > before, "makes a chart").toBe(draws);
  for (const chart of charts) {
    await chart.ready;
    await chart.loading;
    expect(chart.root.querySelector("[role=alert]")).toBeNull();
    expect(chart.getPanels()).not.toEqual([]);
    // Every row is drawn, and no bar over another.
    expect(chart.getOmissions()?.marks.flatMap(({ omissions }) => omissions)).toEqual([]);
  }
  expect(errors).not.toHaveBeenCalled();
  expect(warnings).not.toHaveBeenCalled();
});

it("opens the record clicked, after the rows were read anew", async () => {
  // Getting started's click example, which goes on from its new data, run apart from the test above.
  const [run] = Object.values(
    import.meta.glob<Module>("./tmp/docs-guide-getting-started-md/*-a-record-on-click.ts", {
      query: "?clicked",
    }),
  );
  document.body.innerHTML = examples!.find(({ path }) => /a-record-on-click/.test(path))!.elements;
  const opened = vi.spyOn(console, "log").mockReturnValue();
  await run!();
  const [chart] = charts;
  await chart!.ready;
  await chart!.loading;
  chart!.render(); // the rows read anew, now
  const x = chart!.toPixel(Date.UTC(2026, 0, 19), { axis: "x" })!;
  const y = chart!.toPixel(4650, { axis: "y" })!;
  await userEvent.click(chart!.root, { position: { x: x + 1, y } });
  await vi.waitFor(() => expect(opened).toHaveBeenCalledWith(103));
});
