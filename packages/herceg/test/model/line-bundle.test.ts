import { expect, it } from "vitest";
import { bundle, holding, modulesOf } from "../helpers/bundle.ts";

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

it("keeps the brush's selection rules in the chart's own chunk, splitting none out for them", async () => {
  const { outputs, main } = await bundle({ entry: "herceg-line" });
  // The brush, loaded later, is handed the rules rather than importing them.
  expect(holding(outputs, "/dom/brushed.ts")).toEqual([main]);
});

// A module the controller shares with another lazy chunk is split out of
// both into a chunk of its own, which the browser finds only once it has
// the controller's: a second round trip before a chart's first hover.
it.each([
  ["a line chart", { entry: "herceg-line" }],
  [
    "a chart bound to a row selection",
    lineChart(
      'interaction: { brush: "x" }, rowSelection: rowSelection({ store: selectionStore(data), channel: "focus" })',
    ),
  ],
  ["herceg/web", { entry: "herceg-web" }],
])("loads the interaction controller of %s in one request", async (_, page) => {
  const { outputs, first } = await bundle(page);
  const controller = Object.keys(outputs).find((path) =>
    outputs[path]!.entryPoint?.endsWith("/dom/interaction.ts"),
  )!;
  expect(controller).toBeDefined();
  const waitsFor = outputs[controller]!.imports.filter(
    (imported) => imported.kind === "import-statement" && !first.has(imported.path),
  );
  expect(waitsFor.map(({ path }) => modulesOf(outputs, path))).toEqual([]);
});
