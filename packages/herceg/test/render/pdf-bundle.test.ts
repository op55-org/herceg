import { resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { modulesOf } from "../helpers/bundle.ts";

const fontModules = [
  "fonts/registry.ts",
  "fonts/sfnt.ts",
  "fonts/binary.ts",
  "fonts/clusters.ts",
  "render/pdf-font-embed.ts",
  "render/pdf-font-subset.ts",
];

/** Whether what exports `names`, by the source file of each, holds code of a module. */
async function bundled(names: Record<string, string>) {
  const src = resolve(import.meta.dirname, "../../src");
  const result = await build({
    stdin: {
      resolveDir: src,
      contents: Object.entries(names)
        .map(([name, file]) => `export { ${name} } from "./${file}";`)
        .join("\n"),
    },
    bundle: true,
    format: "esm",
    target: "es2022",
    outdir: "out",
    splitting: true,
    write: false,
    metafile: true,
  });
  const { outputs } = result.metafile;
  const modules = Object.keys(outputs).flatMap((path) => modulesOf(outputs, path));
  return (module: string) => modules.some((path) => path.endsWith(module));
}

it.each([
  ["renderToPDF", "pdf.ts"],
  ["specToPDF", "from-spec.ts"],
])("%s holds no embedded-font code, though it sizes paper", async (name, file) => {
  const has = await bundled({ [name]: file });
  expect(has("render/pdf-paper.ts")).toBe(true);
  for (const module of fontModules) expect(has(module), module).toBe(false);
});

it("prepareFonts includes the parser and subsetter when embedded fonts are requested", async () => {
  const has = await bundled({ renderToPDF: "pdf.ts", prepareFonts: "fonts.ts" });
  for (const module of fontModules) expect(has(module), module).toBe(true);
});
