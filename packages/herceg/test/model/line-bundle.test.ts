import { expect, it } from "vitest";
import { bundle, holding } from "../helpers/bundle.ts";

/** A page's line chart with `options`. */
const lineChart = (options: string) => ({
  code: `
    import { createChart, facet, line, rowSelection, selectionStore, table, time, timeBreaks } from "herceg";
    export function render(element: HTMLElement, x: Float64Array, y: Float64Array, groups: string[]) {
      const data = table({ t: time(x), v: y, g: groups });
      return createChart(element, { marks: [line(data, { x: "t", y: "v" })], ${options} });
    }
  `,
});

it.each([
  { provider: "plain", page: { entry: "herceg-line" } },
  { provider: "facets", page: lineChart('facet: facet("g")') },
  {
    provider: "breaks",
    page: lineChart('x: { breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]) }'),
  },
])(
  "the $provider line entry loads point-view copying only with its placement provider",
  async ({ provider, page }) => {
    const { outputs, has } = await bundle(page);
    expect(has("/lod/point-view.ts")).toBe(provider !== "plain");
    expect(has("/marks/swarm.ts")).toBe(false);
    // Chart state keeps scopes that come and go only for facets (and
    // subplots and layout marks), whose code brings it; a chart of one panel
    // loads it in no chunk at all.
    expect(has("/model/state-scopes.ts")).toBe(provider === "facets");
    if (provider !== "facets") expect(holding(outputs, "/model/state-scopes.ts")).toEqual([]);
  },
);
