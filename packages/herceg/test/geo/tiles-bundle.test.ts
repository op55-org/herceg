// Where the street map's code lands in application bundles: in a chunk of
// its own, loaded only by maps with a base, after their first frame, and
// importing no other chunk. Bundlers make that chunk for every application
// whose imports reach the geo family's loader, maps or not, and split code
// it shares with an application's chunks out of them: importing only types
// of the chart's modules (`TileKit`), it changes no other chunk.

import { resolve } from "node:path";
import { build, type Metafile } from "esbuild";
import { expect, it } from "vitest";

const entries = resolve(import.meta.dirname, "../../../../benchmarks/src/size/entries");
const src = resolve(import.meta.dirname, "../../src");
const TILES = ["/dom/tile-layer.ts", "/dom/tile-cache.ts", "/geo/tiles.ts"];

type Outputs = Metafile["outputs"];

async function bundle(name: string): Promise<{ outputs: Outputs; main: string }> {
  const result = await build({
    entryPoints: [resolve(entries, `${name}.ts`)],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { herceg: resolve(src, "index.ts"), "herceg/web": resolve(src, "web.ts") },
    outdir: "out",
    splitting: true,
    write: false,
    metafile: true,
  });
  const outputs = result.metafile!.outputs;
  return { outputs, main: Object.keys(outputs).find((path) => path.endsWith(`/${name}.js`))! };
}

/** The chunks holding code of `module`. */
function holding(outputs: Outputs, module: string): string[] {
  return Object.keys(outputs).filter((path) =>
    Object.entries(outputs[path]!.inputs).some(
      ([input, { bytesInOutput }]) => bytesInOutput > 0 && input.endsWith(module),
    ),
  );
}

/** The chunks `main` can load, statically or later: it and what it imports, through and through. */
function reachable(outputs: Outputs, main: string, kinds = ["import-statement", "dynamic-import"]) {
  const found = new Set<string>();
  const visit = (path: string) => {
    if (found.has(path)) return;
    found.add(path);
    for (const imported of outputs[path]!.imports)
      if (kinds.includes(imported.kind) && outputs[imported.path]) visit(imported.path);
  };
  visit(main);
  return found;
}

it.each(["herceg-line", "herceg-geo", "herceg-geo-tiles", "herceg-web"])(
  "keeps the street map of %s in one chunk importing no other, apart from its first chunks",
  async (name) => {
    const { outputs, main } = await bundle(name);
    const [chunk, ...others] = holding(outputs, TILES[0]!);
    expect(others).toEqual([]);
    for (const module of TILES) expect(holding(outputs, module)).toEqual([chunk]);
    expect(outputs[chunk!]!.imports.filter(({ path }) => outputs[path])).toEqual([]);
    expect(reachable(outputs, main, ["import-statement"]).has(chunk!)).toBe(false);
    // Charts without maps never load it.
    expect(reachable(outputs, main).has(chunk!)).toBe(name !== "herceg-line");
  },
);
