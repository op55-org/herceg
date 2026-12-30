// Bundle size benchmark: entries mount charts or grids, bundled for
// production with tree shaking. Line entries render equivalent time series.
//
//   npm run size -- [--out results/size.json]

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import * as esbuild from "esbuild";
import { HERCEG_ALIAS, ROOT } from "../runner/build.ts";
import { commit, machine, packageVersion } from "../runner/environment.ts";
import { svelte } from "../runner/svelte.ts";

const { values: args } = parseArgs({
  options: { out: { type: "string" }, filter: { type: "string" } },
});

const ENTRIES = join(ROOT, "src", "size", "entries");

/** The npm package each entry measures, for version reporting. */
const ENTRY_PACKAGES: Record<string, string> = {
  "herceg-line": "herceg",
  "herceg-line-fields": "herceg",
  "herceg-line-money": "herceg",
  "herceg-fields": "herceg",
  "herceg-pdf": "herceg",
  "herceg-image": "herceg",
  "herceg-spec-pdf": "herceg",
  "herceg-web": "herceg",
  "herceg-web-heatmap": "herceg",
  "herceg-web-dashboard": "herceg",
  "herceg-web-segment": "herceg",
  "herceg-pdf-document": "herceg",
  "herceg-pdf-fonts": "herceg",
  "herceg-grid": "herceg",
  "herceg-grid-fields": "herceg",
  "herceg-pivot": "herceg",
  "herceg-lineage": "herceg",
  "herceg-grid-pivot": "herceg",
  "herceg-grid-remote": "herceg",
  "herceg-grid-remote-pivot": "herceg",
  "herceg-grid-memory": "herceg",
  "herceg-grid-sparklines": "herceg",
  "herceg-grid-export": "herceg",
  "herceg-grid-presentation": "herceg",
  "herceg-bar": "herceg",
  "herceg-area": "herceg",
  "herceg-scatter": "herceg",
  "herceg-heatmap": "herceg",
  "herceg-histogram": "herceg",
  "herceg-contour": "herceg",
  "herceg-segment": "herceg",
  "herceg-graph": "herceg",
  "herceg-geo": "herceg",
  "herceg-geo-tiles": "herceg",
  "herceg-react-line": "@herceg/react",
  "herceg-react-line-hydrated": "@herceg/react",
  "herceg-react-grid": "@herceg/react",
  "herceg-react-grid-remote": "@herceg/react",
  "herceg-react-grid-pivot": "@herceg/react",
  "herceg-vue-line": "@herceg/vue",
  "herceg-vue-grid": "@herceg/vue",
  "herceg-vue-grid-remote": "@herceg/vue",
  "herceg-vue-grid-pivot": "@herceg/vue",
  "herceg-svelte-line": "@herceg/svelte",
  "herceg-svelte-grid": "@herceg/svelte",
  "herceg-svelte-grid-remote": "@herceg/svelte",
  "herceg-svelte-grid-pivot": "@herceg/svelte",
  "echarts-line": "echarts",
  "echarts-full": "echarts",
  "chartjs-line": "chart.js",
  "chartjs-auto": "chart.js",
  "plotly-basic": "plotly.js-basic-dist-min",
  "plotly-full": "plotly.js-dist-min",
  "tanstack-line": "@tanstack/charts",
  uplot: "uplot",
};

interface Bundle {
  /**
   * What a page loads first: the entry chunk and the chunks it imports
   * statically, fetched (and compressed) one by one.
   */
  initial: Uint8Array[];
  css: Uint8Array | undefined;
  /**
   * Chunks every mounted chart loads right after its first frame, unasked:
   * Herceg's interaction controller and the full check of its options, and
   * what they import.
   */
  deferred: Uint8Array[];
  /**
   * What the entry's chart loads before it draws: the initial chunks and
   * those of the code its options need first (see `neededFirst`);
   * undefined for entries not asked.
   */
  drawing: Uint8Array[] | undefined;
  /** Other chunks the page can reach only through dynamic imports, loaded when needed. */
  lazy: Uint8Array[];
}

/** Frameworks are shared by the whole application, so adapter entries leave them out. */
const FRAMEWORKS: Record<string, string[]> = {
  "herceg-react-line": ["react", "react-dom", "react/jsx-runtime"],
  "herceg-react-line-hydrated": ["react", "react-dom", "react/jsx-runtime"],
  "herceg-react-grid": ["react", "react-dom", "react/jsx-runtime"],
  "herceg-react-grid-remote": ["react", "react-dom", "react/jsx-runtime"],
  "herceg-react-grid-pivot": ["react", "react-dom", "react/jsx-runtime"],
  "herceg-vue-line": ["vue"],
  "herceg-vue-grid": ["vue"],
  "herceg-vue-grid-remote": ["vue"],
  "herceg-vue-grid-pivot": ["vue"],
  "herceg-svelte-line": ["svelte", "svelte/*"],
  "herceg-svelte-grid": ["svelte", "svelte/*"],
  "herceg-svelte-grid-remote": ["svelte", "svelte/*"],
  "herceg-svelte-grid-pivot": ["svelte", "svelte/*"],
};

/** The modules a mounted chart imports before drawing what needs them, as `ChartModel.lacks` lists them. */
const NEEDED = [
  "src/guides/compile.ts",
  "src/marks/features/compile.ts",
  "src/fields/compile.ts",
  "src/marks/tooltip-writers.ts",
];

/**
 * Which of `NEEDED` the chart of `entry` loads before it draws, as its model
 * says of the options the entry gives `createChart`; undefined for entries
 * that mount through an adapter, a grid, or another library.
 */
async function neededFirst(entry: string): Promise<string[] | undefined> {
  if (!/createChart\b[^;]*from "herceg"/.test(readFileSync(entry, "utf8"))) return undefined;
  const source = dirname(HERCEG_ALIAS.herceg);
  const { herceg: _, ...alias } = HERCEG_ALIAS;
  const result = await esbuild.build({
    stdin: {
      contents: `export { render } from ${JSON.stringify(entry)};`,
      resolveDir: ENTRIES,
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    alias,
    plugins: [
      {
        name: "asked",
        setup(build) {
          build.onResolve({ filter: /^herceg$/ }, () => ({ path: "herceg", namespace: "asked" }));
          build.onLoad({ filter: /.*/, namespace: "asked" }, () => ({
            contents: `export * from "./index.ts";
              import { ChartModel } from "./model/model.ts";
              export const createChart = (_, options) => new ChartModel(options).lacks();`,
            resolveDir: source,
          }));
        },
      },
    ],
    logLevel: "error",
  });
  const code = Buffer.from(result.outputFiles[0]!.contents).toString("base64");
  const { render } = (await import(`data:text/javascript;base64,${code}`)) as {
    render(element: undefined, ...columns: Float64Array[]): boolean[];
  };
  const column = Float64Array.of(1, 2, 3);
  const lacks = render(undefined, column, column, column, column);
  // Tooltip writers alone load as the chart draws (dom/chart.ts `#loadCompilers`).
  return lacks.indexOf(true) > 2 ? [] : NEEDED.filter((_, i) => lacks[i]);
}

async function bundle(
  entry: string,
  minify: boolean,
  external: string[],
  needed: readonly string[] | undefined,
): Promise<Bundle> {
  const result = await esbuild.build({
    external,
    jsx: "automatic",
    entryPoints: [entry],
    bundle: true,
    minify,
    write: false,
    outdir: "out",
    format: "esm",
    // Dynamic imports become separate chunks, as with application bundlers.
    splitting: true,
    target: "es2022",
    platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: HERCEG_ALIAS,
    plugins: [svelte],
    metafile: true,
    logLevel: "error",
  });
  const name = basename(entry).replace(/\.tsx?$/, "");
  const outputs = result.metafile.outputs;
  // Metafile paths are relative and use forward slashes, on Windows too.
  const contents = new Map(
    result.outputFiles.map((file) => [
      relative(process.cwd(), file.path).split(sep).join("/"),
      file.contents,
    ]),
  );
  // The entry and what it imports statically, transitively.
  const initial = new Set<string>();
  const visit = (path: string) => {
    if (initial.has(path)) return;
    initial.add(path);
    for (const { path: imported, kind } of outputs[path]!.imports)
      if (kind === "import-statement" && outputs[imported]) visit(imported);
  };
  visit(Object.keys(outputs).find((path) => basename(path) === `${name}.js`)!);
  // Chunks the initial ones can import later, transitively: code split off
  // for modules a page leaves out is never loaded.
  const lazy = new Set<string>();
  const reach = (path: string) => {
    for (const { path: imported, kind } of outputs[path]!.imports) {
      if (!outputs[imported] || initial.has(imported) || lazy.has(imported)) continue;
      if (kind !== "dynamic-import" && !lazy.has(path)) continue;
      lazy.add(imported);
      reach(imported);
    }
  };
  for (const path of initial) reach(path);
  const deferred = new Set<string>();
  const defer = (path: string) => {
    if (initial.has(path) || deferred.has(path)) return;
    deferred.add(path);
    lazy.delete(path);
    for (const { path: imported, kind } of outputs[path]!.imports)
      if (kind === "import-statement" && outputs[imported]) defer(imported);
  };
  const unasked = ["src/dom/interaction.ts", "src/options/check.ts"];
  for (const path of [...lazy])
    if (unasked.some((entry) => outputs[path]!.entryPoint?.endsWith(entry))) defer(path);
  // The entry's chunks, then what its chart asks for before drawing.
  const drawing = new Set(initial);
  const draws = (path: string) => {
    if (drawing.has(path)) return;
    drawing.add(path);
    for (const { path: imported, kind } of outputs[path]!.imports)
      if (kind === "import-statement" && outputs[imported]) draws(imported);
  };
  for (const module of needed ?? [])
    draws(Object.keys(outputs).find((path) => outputs[path]!.entryPoint?.endsWith(module))!);
  const css = Object.keys(outputs).find((path) => path.endsWith(".css"));
  const bytes = (paths: Set<string>) => [...paths].map((path) => contents.get(path)!);
  return {
    initial: bytes(initial),
    css: css === undefined ? undefined : contents.get(css),
    drawing: needed && bytes(drawing),
    deferred: bytes(deferred),
    lazy: bytes(lazy),
  };
}

const gzip = (bytes: Uint8Array) => gzipSync(bytes, { level: 9 }).byteLength;
const brotli = (bytes: Uint8Array) =>
  brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).byteLength;
/** Bytes of chunks fetched one by one: each compressed on its own. */
const total = (chunks: Uint8Array[], size: (bytes: Uint8Array) => number) =>
  chunks.reduce((sum, chunk) => sum + size(chunk), 0);

const rows = [];
// Entries are scripts; components they render sit next to them.
for (const file of readdirSync(ENTRIES)
  .filter((name) => /\.tsx?$/.test(name))
  .sort()) {
  const name = basename(file).replace(/\.tsx?$/, "");
  if (args.filter && !name.includes(args.filter)) continue;
  const entry = join(ENTRIES, file);
  const external = FRAMEWORKS[name] ?? [];
  const needed = await neededFirst(entry);
  const raw = await bundle(entry, false, external, needed);
  const minified = await bundle(entry, true, external, needed);
  const css = minified.css;
  const pkg = ENTRY_PACKAGES[name] ?? name;
  rows.push({
    entry: name,
    package: pkg,
    version: packageVersion(pkg),
    raw: total(raw.initial, (bytes) => bytes.byteLength),
    minified: total(minified.initial, (bytes) => bytes.byteLength),
    gzip: total(minified.initial, gzip),
    brotli: total(minified.initial, brotli),
    // Herceg loads a few small chunks with the entry; competitors load one.
    chunks: minified.initial.length,
    // Stylesheets the library requires, reported separately from JavaScript.
    css: css ? { minified: css.byteLength, gzip: gzip(css), brotli: brotli(css) } : null,
    // All this entry's chart loads before it draws, what its options ask for included.
    drawing: minified.drawing
      ? {
          minified: total(minified.drawing, (bytes) => bytes.byteLength),
          gzip: total(minified.drawing, gzip),
        }
      : null,
    // Code a chart loads after its first frame, unasked: Herceg's interaction
    // controller and the full check of its options.
    deferred: minified.deferred.length
      ? {
          minified: total(minified.deferred, (bytes) => bytes.byteLength),
          gzip: total(minified.deferred, gzip),
        }
      : null,
    // Code split off for on-demand loading, such as Herceg's GPU painter.
    lazy: minified.lazy.length
      ? {
          minified: total(minified.lazy, (bytes) => bytes.byteLength),
          gzip: total(minified.lazy, gzip),
        }
      : null,
  });
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;
console.log(
  `${"entry".padEnd(16)} ${"min".padStart(11)} ${"gzip".padStart(11)} ${"brotli".padStart(11)} ${"css gzip".padStart(11)} ${"to draw".padStart(11)}`,
);
for (const row of rows) {
  console.log(
    `${row.entry.padEnd(16)} ${kb(row.minified).padStart(11)} ${kb(row.gzip).padStart(11)} ${kb(row.brotli).padStart(11)} ${(row.css ? kb(row.css.gzip) : "-").padStart(11)} ${(row.drawing ? kb(row.drawing.gzip) : "-").padStart(11)}`,
  );
}

if (args.out) {
  const out = resolve(ROOT, args.out);
  mkdirSync(dirname(out), { recursive: true });
  const output = {
    schema: 1,
    date: new Date().toISOString(),
    commit: commit(),
    method:
      "esbuild bundle, ESM, es2022, minified, NODE_ENV=production, code splitting; measured is the first load, the entry chunk and the chunks it imports statically, each compressed on its own as browsers fetch them; drawing adds the chunks the entry's chart then asks for before it draws, as its model says of its options; chunks reached only by dynamic imports and required CSS are reported separately; gzip level 9; brotli quality 11",
    environment: { ...machine(), esbuild: esbuild.version },
    results: rows,
  };
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
  console.log(`\nWrote ${out}`);
}
