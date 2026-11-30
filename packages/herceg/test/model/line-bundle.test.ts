import { resolve } from "node:path";
import { build, type Metafile } from "esbuild";
import { expect, it } from "vitest";

const entry = resolve(
  import.meta.dirname,
  "../../../../benchmarks/src/size/entries/herceg-line.ts",
);
const index = resolve(import.meta.dirname, "../../src/index.ts");

type Outputs = Metafile["outputs"];

/** The chunks a page loads before `main` runs: it and what it imports statically, through and through. */
function initialChunks(outputs: Outputs, main: string): Set<string> {
  const initial = new Set<string>();
  const visit = (path: string) => {
    if (initial.has(path)) return;
    initial.add(path);
    for (const imported of outputs[path]!.imports)
      if (imported.kind === "import-statement" && outputs[imported.path]) visit(imported.path);
  };
  visit(main);
  return initial;
}

/** The modules a chunk holds code of. */
function modulesOf(outputs: Outputs, path: string): string[] {
  return Object.entries(outputs[path]!.inputs)
    .filter(([, input]) => input.bytesInOutput > 0)
    .map(([module]) => module);
}

it.each(["plain", "facets", "breaks"])(
  "the %s line entry loads point-view copying only with its placement provider",
  async (provider) => {
    const result = await build({
      ...(provider === "plain"
        ? { entryPoints: [entry] }
        : {
            stdin: {
              resolveDir: import.meta.dirname,
              contents: `
                import { createChart, line, table, time, facet, timeBreaks } from "herceg";
                export function render(element, x, y, groups) {
                  const data = table({ t: time(x), v: y, g: groups });
                  return createChart(element, {
                    marks: [line(data, { x: "t", y: "v" })],
                    ${provider === "facets" ? 'facet: facet("g")' : 'x: { breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]) }'}
                  });
                }
              `,
            },
          }),
      bundle: true,
      minify: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      define: { "process.env.NODE_ENV": '"production"' },
      alias: { herceg: index },
      outdir: "out",
      splitting: true,
      write: false,
      metafile: true,
    });
    const outputs = result.metafile!.outputs;
    const included = [
      ...initialChunks(
        outputs,
        Object.keys(outputs).find((path) =>
          provider === "plain"
            ? path.endsWith("/herceg-line.js")
            : outputs[path]!.entryPoint === "<stdin>",
        )!,
      ),
    ].flatMap((path) => modulesOf(outputs, path));
    expect(included.some((path) => path.endsWith("/lod/point-view.ts"))).toBe(provider !== "plain");
    expect(included.some((path) => path.endsWith("/marks/swarm.ts"))).toBe(false);
    // Chart state keeps scopes that come and go only for facets (and
    // subplots and layout marks), whose code brings it; a chart of one panel
    // loads it in no chunk at all.
    const anywhere = Object.keys(outputs).flatMap((path) => modulesOf(outputs, path));
    expect(included.some((path) => path.endsWith("/model/state-scopes.ts"))).toBe(
      provider === "facets",
    );
    if (provider !== "facets")
      expect(anywhere.some((path) => path.endsWith("/model/state-scopes.ts"))).toBe(false);
  },
);

it("keeps the brush's selection rules in the chart's own chunk, splitting none out for them", async () => {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { herceg: index },
    outdir: "out",
    splitting: true,
    write: false,
    metafile: true,
  });
  const outputs = result.metafile!.outputs;
  const main = Object.keys(outputs).find((path) => path.endsWith("/herceg-line.js"))!;
  // The brush, loaded later, is handed the rules rather than importing them.
  const holding = Object.keys(outputs).filter((path) =>
    modulesOf(outputs, path).some((module) => module.endsWith("/dom/brushed.ts")),
  );
  expect(holding).toEqual([main]);
});

// A module the controller shares with another lazy chunk is split out of
// both into a chunk of its own, which the browser finds only once it has
// the controller's: a second round trip before a chart's first hover.
it.each([
  ["a line chart", { entryPoints: [entry] }],
  [
    "a chart bound to a row selection",
    {
      stdin: {
        resolveDir: import.meta.dirname,
        contents: `
          import { createChart, line, rowSelection, selectionStore, table, time } from "herceg";
          export function render(element, x, y) {
            const data = table({ t: time(x), v: y });
            return createChart(element, {
              marks: [line(data, { x: "t", y: "v" })],
              interaction: { brush: "x" },
              rowSelection: rowSelection({ store: selectionStore(data), channel: "focus" }),
            });
          }
        `,
      },
    },
  ],
  [
    "herceg/web",
    {
      entryPoints: [
        resolve(import.meta.dirname, "../../../../benchmarks/src/size/entries/herceg-web.ts"),
      ],
    },
  ],
])("loads the interaction controller of %s in one request", async (_, source) => {
  const result = await build({
    ...source,
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { herceg: index, "herceg/web": resolve(import.meta.dirname, "../../src/web.ts") },
    outdir: "out",
    entryNames: "entry",
    splitting: true,
    write: false,
    metafile: true,
  });
  const outputs = result.metafile!.outputs;
  const first = initialChunks(
    outputs,
    Object.keys(outputs).find((path) => path.endsWith("/entry.js"))!,
  );
  const controller = Object.keys(outputs).find((path) =>
    outputs[path]!.entryPoint?.endsWith("/dom/interaction.ts"),
  )!;
  expect(controller).toBeDefined();
  const waitsFor = outputs[controller]!.imports.filter(
    (imported) => imported.kind === "import-statement" && !first.has(imported.path),
  );
  expect(waitsFor.map(({ path }) => modulesOf(outputs, path))).toEqual([]);
});
