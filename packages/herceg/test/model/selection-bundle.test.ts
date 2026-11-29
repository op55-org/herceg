// Where what summaries keep to follow a store's selection lands in a page's
// bundle: in the selection followers' chunk (marks/selection-followers.ts),
// with the memberships' histories they read, loaded the first time a
// summary's selection changes and importing no first chunk (what it
// shared with one would be split out of that chunk into one more, which
// every page then loads); in first chunks only their admission to the
// binding's budget and the loader, of pages that draw a summary.
import { resolve } from "node:path";
import { build, type Metafile } from "esbuild";
import { describe, expect, it } from "vitest";

const index = resolve(import.meta.dirname, "../../src/index.ts");
const entries = resolve(import.meta.dirname, "../../../../benchmarks/src/size/entries");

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

/** An entry's chunks: all of them, and the modules of those it loads first. */
async function bundled(entry: { file: string } | { contents: string }) {
  const result = await build({
    ...("file" in entry
      ? { entryPoints: [entry.file] }
      : {
          stdin: {
            contents: entry.contents,
            loader: "ts",
            resolveDir: entries,
            sourcefile: "entry.ts",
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
    entryNames: "entry",
    splitting: true,
    write: false,
    metafile: true,
  });
  const outputs = result.metafile!.outputs;
  const main = Object.keys(outputs).find((path) => path.endsWith("/entry.js"))!;
  const first = initialChunks(outputs, main);
  const initial = [...first].flatMap((path) => modulesOf(outputs, path));
  const has = (module: string) => initial.some((path) => path.endsWith(module));
  return { outputs, first, has };
}

const HISTORIES = "/model/membership-changes.ts";
const CHANGES = "/marks/selection-changes.ts";
const COUNTS = "/marks/selected-counts.ts";
const RANKS = "/marks/rank-trees.ts";
const FOLLOWERS = "/marks/selection-followers.ts";
/** What every first chunk of a page drawing a summary holds of it: the loader and the admission. */
const LOADER = "/marks/summary-following.ts";
const BUDGET = "/marks/summary-budget.ts";
/** Groups' and totals' code, of which summaries' counts take compensated sums only. */
const GROUPS = "/data/group-levels.ts";
const LAZY = [HISTORIES, CHANGES, COUNTS, RANKS, FOLLOWERS];

/**
 * A page drawing `marks` of rows (`rows`) highlighting a store's selection;
 * through lineage, with `groups` of the rows' totals by "g" too.
 */
const page = (marks: string, through = false) => `
  import { bar, boxplot, category, createChart, groupRows, histogram, lineage, pie, rowSelection,
    rowView, selectionStore, sum, table, violin } from "herceg";
  export function render(element: HTMLElement, x: Float64Array, y: Float64Array) {
    const rows = table({ g: category(Array.from(x, (_, i) => "g" + (i % 4))), x, y });
    ${through ? 'const groups = groupRows(rowView(rows), { by: ["g"], ops: { total: sum("y") } }).table;' : ""}
    return createChart(element, {
      marks: [${marks}],
      rowSelection: rowSelection({ store: selectionStore(rows), channel: "brush"${through ? ", lineage" : ""} }),
    });
  }
`;

/** Every chunk `path` imports statically, through and through, and it. */
function staticallyFrom(outputs: Outputs, path: string): Set<string> {
  const reached = new Set<string>();
  const visit = (at: string) => {
    if (reached.has(at)) return;
    reached.add(at);
    for (const imported of outputs[at]!.imports)
      if (imported.kind === "import-statement" && outputs[imported.path]) visit(imported.path);
  };
  visit(path);
  return reached;
}

/** The followers' chunk of a bundle, which neither it nor what it imports shares with a first chunk. */
function followersChunk(outputs: Outputs, first: Set<string>) {
  const holding = Object.keys(outputs).filter((path) =>
    modulesOf(outputs, path).some((module) => module.endsWith(FOLLOWERS)),
  );
  expect(holding).toHaveLength(1);
  const reached = staticallyFrom(outputs, holding[0]!);
  expect([...reached].filter((path) => first.has(path))).toEqual([]);
  return [...reached].flatMap((path) => modulesOf(outputs, path));
}

describe("followers of a store's selection in a page's bundle", () => {
  it.each([
    "herceg-line",
    "herceg-bar",
    "herceg-area",
    "herceg-scatter",
    "herceg-heatmap",
    "herceg-lineage",
  ])("are in no first chunk of %s, which draws no summary", async (name) => {
    const { has } = await bundled({ file: resolve(entries, `${name}.ts`) });
    for (const module of [...LAZY, LOADER, BUDGET]) expect(has(module), module).toBe(false);
  });

  it("are in no first chunk of a page highlighting rows of marks that are no summary", async () => {
    const { has } = await bundled({ contents: page('bar(rows, { x: "g", y: "y" })') });
    for (const module of [...LAZY, LOADER, BUDGET]) expect(has(module), module).toBe(false);
  });

  it.each([
    { marks: 'histogram(rows, { x: "x" })', own: [COUNTS] },
    { marks: 'boxplot(rows, { x: "g", y: "y" })', own: [RANKS] },
    { marks: 'violin(rows, { x: "g", y: "y" })', own: [RANKS] },
    { marks: 'pie(rows, { category: "g", value: "y" })', own: [COUNTS] },
  ])("of $marks load in a chunk of their own, with histories", async ({ marks, own }) => {
    const { outputs, first, has } = await bundled({ contents: page(marks) });
    for (const module of [LOADER, BUDGET]) expect(has(module), module).toBe(true);
    for (const module of [...LAZY, GROUPS]) expect(has(module), module).toBe(false);
    const lazy = followersChunk(outputs, first);
    for (const module of [...own, CHANGES, HISTORIES])
      expect(
        lazy.some((path) => path.endsWith(module)),
        module,
      ).toBe(true);
  });

  it("load apart beside lineage's statistics, importing no first chunk", async () => {
    const marks = 'histogram(rows, { x: "x" }), bar(groups, { x: "g", y: "total" })';
    const { outputs, first, has } = await bundled({ contents: page(marks, true) });
    for (const module of LAZY) expect(has(module), module).toBe(false);
    followersChunk(outputs, first);
  });

  it("load histories apart in herceg-lineage too, importing no first chunk", async () => {
    const { outputs, first } = await bundled({ file: resolve(entries, "herceg-lineage.ts") });
    const holding = Object.keys(outputs).filter((path) =>
      modulesOf(outputs, path).some((module) => module.endsWith(HISTORIES)),
    );
    expect(holding).toHaveLength(1);
    expect(first.has(holding[0]!)).toBe(false);
    const shared = outputs[holding[0]!]!.imports.filter(
      (imported) => imported.kind === "import-statement" && first.has(imported.path),
    );
    expect(shared.map((imported) => modulesOf(outputs, imported.path))).toEqual([]);
  });
});
