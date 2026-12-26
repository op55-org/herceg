// Bundles of pages, built as applications build them, for the tests of
// which chunk a module's code lands in.

import { resolve } from "node:path";
import { build, type Metafile } from "esbuild";

const SRC = resolve(import.meta.dirname, "../../src");
const ENTRIES = resolve(import.meta.dirname, "../../../../benchmarks/src/size/entries");

type Outputs = Metafile["outputs"];

/** Bundles a page: an entry of the size benchmark by its name, or a page's own code. */
export async function bundle(page: { readonly entry: string } | { readonly code: string }) {
  const result = await build({
    ...("entry" in page
      ? { entryPoints: [resolve(ENTRIES, `${page.entry}.ts`)] }
      : {
          stdin: { contents: page.code, loader: "ts", resolveDir: ENTRIES, sourcefile: "entry.ts" },
        }),
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { herceg: resolve(SRC, "index.ts"), "herceg/web": resolve(SRC, "web.ts") },
    outdir: "out",
    entryNames: "entry",
    splitting: true,
    write: false,
    metafile: true,
  });
  const { outputs } = result.metafile;
  const main = Object.keys(outputs).find((path) => path.endsWith("/entry.js"))!;
  /** The chunks the page loads before its code runs, and the modules they hold code of. */
  const first = reached(outputs, main);
  const initial = [...first].flatMap((path) => modulesOf(outputs, path));
  /** Whether those hold code of `module`. */
  const has = (module: string) => initial.some((path) => path.endsWith(module));
  return { outputs, main, first, has };
}

/** `path` and the chunks it imports, through and through: statically, or by `kinds`. */
export function reached(
  outputs: Outputs,
  path: string,
  kinds: readonly string[] = ["import-statement"],
): Set<string> {
  const found = new Set<string>();
  const visit = (at: string) => {
    if (found.has(at)) return;
    found.add(at);
    for (const imported of outputs[at]!.imports)
      if (kinds.includes(imported.kind) && outputs[imported.path]) visit(imported.path);
  };
  visit(path);
  return found;
}

/** The modules a chunk holds code of. */
export function modulesOf(outputs: Outputs, path: string): string[] {
  return Object.entries(outputs[path]!.inputs)
    .filter(([, input]) => input.bytesInOutput > 0)
    .map(([module]) => module);
}

/** The chunks holding code of `module`. */
export function holding(outputs: Outputs, module: string): string[] {
  return Object.keys(outputs).filter((path) =>
    modulesOf(outputs, path).some((each) => each.endsWith(module)),
  );
}

/** What the chunks `path` imports statically hold, of those `among`: none where it shares no code with them. */
export function sharedWith(outputs: Outputs, path: string, among: ReadonlySet<string>): string[][] {
  return outputs[path]!.imports.filter(
    (imported) => imported.kind === "import-statement" && among.has(imported.path),
  ).map((imported) => modulesOf(outputs, imported.path));
}
