// Bundles the JavaScript the Python package ships: `npm run build:python`.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as esbuild from "esbuild";
import { build as rolldown } from "rolldown";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "src", "herceg", "static");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const engine = join(here, "..", "..", "packages", "herceg", "src");
const common = {
  bundle: true,
  minify: true,
  target: "es2022",
  alias: {
    herceg: join(engine, "index.ts"),
    "herceg/pdf": join(engine, "pdf.ts"),
    "herceg/fonts": join(engine, "fonts.ts"),
    "herceg/spec": join(engine, "from-spec.ts"),
    "herceg/web": join(engine, "web.ts"),
    "herceg/internal": join(engine, "internal.ts"),
  },
  logLevel: "warning",
};
// The spec's JSON Schema, which `hg.spec_schema()` reads.
copyFileSync(
  join(here, "..", "..", "packages", "herceg", "spec.schema.json"),
  join(out, "spec.schema.json"),
);
/** An engine module's exports, to read a table of it here. */
const tablesOf = async (file) => {
  const built = await esbuild.build({
    write: false,
    bundle: true,
    minify: true,
    format: "esm",
    entryPoints: [join(engine, file)],
  });
  const code = Buffer.from(built.outputFiles[0].text).toString("base64");
  return import(`data:text/javascript;base64,${code}`);
};
const writeJson = (file, value) =>
  writeFileSync(join(out, file), `${JSON.stringify(value, null, 2)}\n`);
// The words a chart writes itself, and the places each holds, which the
// Chart's `messages` are checked by.
writeJson("messages.json", (await tablesOf("options/messages.ts")).MESSAGE_PLACES);
/** Code as the browser's inflate.ts unpacks it. */
const packed = (code) => gzipSync(code, { level: 9 });
// Embedded engines: a classic script defining `hercegStatic`. Its street-map
// tile layer is a stub, as static output draws no tiles and fetches nothing;
// the browser bundles above and below include the real one.
const noTiles = {
  name: "no-tiles",
  setup(build) {
    build.onResolve({ filter: /\/dom\/tile-layer\.ts$/ }, () => ({
      path: join(here, "no-tiles.ts"),
    }));
  },
};
await esbuild.build({
  ...common,
  entryPoints: [join(here, "static.ts")],
  format: "iife",
  platform: "neutral",
  plugins: [noTiles],
  outfile: join(out, "herceg-static.js"),
});
// Notebook widgets: an ES module, as anywidget loads it, which holds the
// widget's own compressed, as every widget sends it.
const widget = await esbuild.build({
  ...common,
  write: false,
  entryPoints: [join(here, "widget.ts")],
  format: "esm",
});
await esbuild.build({
  ...common,
  entryPoints: [join(here, "widget-loader.ts")],
  format: "esm",
  define: { MODULE: JSON.stringify(packed(widget.outputFiles[0].text).toString("base64")) },
  outfile: join(out, "herceg-widget.js"),
});
// The Streamlit component: an ES module in a directory of its own, which
// Streamlit serves (src/herceg/pyproject.toml), named by a hash of its
// content, so that no browser draws with another version's.
await esbuild.build({
  ...common,
  entryPoints: [join(here, "streamlit.ts")],
  entryNames: "herceg-[hash]",
  format: "esm",
  outdir: join(out, "streamlit"),
});
// Web pages: an ES module and the chunks it imports, each named by a hash of
// its content (and so of what it imports), served with long-lived caching
// (herceg.web.assets()). The manifest lists the entry, the chunks it imports
// statically (preloaded), and every file, lazy chunks included. Rolldown
// builds them, as it can keep in one chunk every module the page loads at
// once: esbuild splits those by which lazy chunks share them (46 files, not
// 2, to fetch before the first frame). Marks of families the page's charts
// do not draw, and what charts load later, stay chunks of their own.
const web = join(out, "web");
const input = {
  input: join(here, "web.ts"),
  resolve: { alias: common.alias },
  transform: { target: common.target },
  platform: "browser",
  logLevel: "warn",
};
/** The chunks the entry imports statically, transitively, of a build's output. */
const initial = (output) => {
  const chunks = new Map(
    output.filter((file) => file.type === "chunk").map((c) => [c.fileName, c]),
  );
  const found = new Set();
  const visit = (name) => {
    if (found.has(name)) return;
    found.add(name);
    for (const imported of chunks.get(name).imports) visit(imported);
  };
  visit([...chunks.values()].find((chunk) => chunk.isEntry).fileName);
  return [...found].map((name) => chunks.get(name));
};
/**
 * A chunk's import of a lazy chunk imports, as it starts, every chunk that
 * one imports statically beyond what the page loads at once: a browser finds
 * a module's imports only once it has it, so a family's shared code would
 * otherwise take a round trip for each level of chunks it imports. They are
 * imports rather than `modulepreload` links so that they are fetched as the
 * import fetches them, with the page's nonce and credentials. It rewrites
 * chunks before they are minified and hashed, so a chunk's name covers it.
 */
const importLazyChunksAtOnce = {
  name: "import-lazy-chunks-at-once",
  renderChunk(code, chunk, _, { chunks }) {
    // Names here are placeholders, which Rolldown replaces with the hashed ones.
    const page = new Set(initial(Object.values(chunks)).map((each) => each.fileName));
    const lazyImports = (name, found = new Set()) => {
      for (const imported of chunks[name].imports)
        if (!page.has(imported) && !found.has(imported)) {
          found.add(imported);
          lazyImports(imported, found);
        }
      return found;
    };
    // What the importing chunk has already: it and its own imports.
    const loaded = lazyImports(chunk.fileName).add(chunk.fileName);
    let rewritten = 0;
    const result = code.replace(/import\((["'`])\.\/([^"'`]+)\1\)/g, (call, _, name) => {
      if (!chunks[name]) return call;
      const files = [...lazyImports(name)].filter((file) => !loaded.has(file));
      if (files.length === 0) return call;
      rewritten++;
      // The import of `name` reports a failure; these need not.
      const early = files.map((file) => `import("./${file}")`).join(",");
      return `(Promise.all([${early}]).catch(()=>{}),${call})`;
    });
    return rewritten === 0 ? null : result;
  },
};
// The modules the page loads at once, as Rolldown splits them by itself.
const first = await rolldown({ ...input, output: { format: "esm" }, write: false });
const eager = new Set(initial(first.output).flatMap((chunk) => chunk.moduleIds));
const { output } = await rolldown({
  ...input,
  plugins: [importLazyChunksAtOnce],
  output: {
    dir: web,
    format: "esm",
    minify: true,
    entryFileNames: "[name]-[hash].js",
    // Lazy chunks are named for what they load (matrix, interaction), the others by hash.
    chunkFileNames: (chunk) => (chunk.isDynamicEntry ? "[name]-[hash].js" : "chunk-[hash].js"),
    codeSplitting: { groups: [{ name: "page", test: (id) => eager.has(id) }] },
  },
  write: true,
});
const entry = output.find((file) => file.type === "chunk" && file.isEntry).fileName;
const preload = initial(output).flatMap(({ fileName }) => (fileName === entry ? [] : [fileName]));
writeJson("web/manifest.json", {
  entry,
  preload: preload.sort(),
  files: output.map((file) => file.fileName).sort(),
});
// HTML output and notebook cells: the engine as herceg/web's pages load it,
// but as CommonJS modules in packs, which each HTML embeds and
// page-loader.ts unpacks and runs. "base" is what drawing any chart takes;
// each family of marks and features (web/families.ts) is a pack Python adds
// for the specs that name it (_render.py); "later" is what charts load once
// drawn, or for some options, unpacked only then.
const page = join(out, "page");
mkdirSync(page);
const pageInput = { ...input, input: join(here, "page.ts") };
const split = await rolldown({ ...pageInput, output: { format: "esm" }, write: false });
const atOnce = new Set(initial(split.output).flatMap((chunk) => chunk.moduleIds));
/** The modules the families are, in the order web/families.ts imports them. */
let familyModules;
const { output: modules } = await rolldown({
  ...pageInput,
  plugins: [
    {
      name: "family-modules",
      generateBundle() {
        const { dynamicallyImportedIds } = this.getModuleInfo(join(engine, "web/families.ts"));
        familyModules = dynamicallyImportedIds;
      },
    },
  ],
  output: {
    format: "cjs",
    minify: true,
    entryFileNames: "[name]-[hash].js",
    chunkFileNames: "[name]-[hash].js",
    codeSplitting: { groups: [{ name: "engine", test: (id) => atOnce.has(id) }] },
  },
  write: false,
});
const byName = new Map(modules.map((chunk) => [chunk.fileName, chunk]));
/** `found`, with the chunks `name` needs added: with `lazy`, those it imports as it runs too. */
const reach = (name, lazy, found) => {
  if (found.has(name)) return found;
  found.add(name);
  const { imports, dynamicImports } = byName.get(name);
  for (const next of lazy ? [...imports, ...dynamicImports] : imports) reach(next, lazy, found);
  return found;
};
const moduleOf = (name, code) => `${JSON.stringify(name)}(require,exports,module){${code}}`;
const pack = (name, chunks, ...more) => {
  const code = [...chunks].map((chunk) => moduleOf(`./${chunk}`, byName.get(chunk).code));
  code.push(...more);
  // Text of ASCII alone takes browsers half the memory.
  const script = `hercegPython.define({${code.join(",")}});`.replace(
    /[^\0-\x7f]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  writeFileSync(join(page, `${name}.js.gz`), packed(script));
};
const start = modules.find((chunk) => chunk.isEntry).fileName;
const base = reach(start, false, new Set());
pack("base", base);
const { FAMILIES, FAMILY_OF, FEATURE_PATHS } = await tablesOf("web/families.ts");
const chunksOf = new Map(
  FAMILIES.map((family, i) => [
    family,
    modules.find((chunk) => chunk.facadeModuleId === familyModules[i]).fileName,
  ]),
);
for (const [family, chunk] of chunksOf) {
  // The name page-loader.ts asks for: the page module's covers its families' hashes.
  const named = moduleOf(`./${start}/${family}`, `module.exports=require("./${chunk}")`);
  pack(family, reach(chunk, true, new Set(base)).difference(base), named);
}
const families = new Set(chunksOf.values());
pack("later", reach(start, true, new Set(families)).difference(base).difference(families));
await esbuild.build({
  ...common,
  entryPoints: [join(here, "page-loader.ts")],
  format: "iife",
  outfile: join(page, "loader.js"),
});
writeJson("page/manifest.json", { entry: `./${start}`, marks: FAMILY_OF, features: FEATURE_PATHS });
