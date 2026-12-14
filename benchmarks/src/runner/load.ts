// Each load page imports exactly one kind from the same adapter that passed
// the suite's check. The warm operation uses the full suite bundle.
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import type { BrowserContext } from "playwright";
import type { LoadResult } from "../page/load.ts";
import type { Scenario } from "../scenarios/index.ts";
import { HERCEG_ALIAS, page, ROOT } from "./build.ts";
import type { PageServer } from "./server.ts";

export interface LoadPage {
  html: string;
  /** Entry, its static imports, and required CSS. */
  assets: string[];
  gzip: ReadonlyMap<string, Buffer>;
}

export function plotlyBundle(s: Scenario): string {
  return s.chart === "heatmap" ? "plotly.js-cartesian-dist-min" : "plotly.js-basic-dist-min";
}

export async function buildLoadPage(
  library: string,
  s: Scenario,
  gzip: Map<string, Buffer>,
): Promise<LoadPage> {
  if (s.large || s.operation !== "init") throw new Error(`No load build for ${s.id}`);
  const name = `load-${library}-${s.chart}`;
  const result = await build({
    stdin: {
      contents: [
        ...(library === "chartjs" && s.chart === "line"
          ? ['import "chartjs-adapter-date-fns";']
          : []),
        `import { ${s.chart}Chart } from "./src/adapters/${library}";`,
        'import { installLoad } from "./src/page/load.ts";',
        `installLoad(${s.chart}Chart);`,
      ].join("\n"),
      resolveDir: ROOT,
      sourcefile: `${name}-entry.ts`,
      loader: "ts",
    },
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    splitting: true,
    write: false,
    metafile: true,
    outdir: join(ROOT, ".build"),
    entryNames: name,
    jsx: "automatic",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.loadChart": JSON.stringify(s.chart),
    },
    alias: {
      ...HERCEG_ALIAS,
      ...(library === "plotly" && { "plotly.js-dist-min": plotlyBundle(s) }),
    },
  });

  const outputs = result.metafile.outputs;
  const entry = Object.keys(outputs).find((path) => basename(path) === `${name}.js`)!;
  const scripts = new Set([entry]);
  for (const path of scripts)
    for (const dependency of outputs[path]!.imports)
      if (dependency.kind === "import-statement") scripts.add(dependency.path);
  const assets = [...scripts].map((path) => `/${basename(path)}`);
  // Discover the whole static graph with the HTML. No serial round trip
  // for each level of imports, and no preload for a dynamic import.
  const links = assets
    .slice(1)
    .map((href) => `<link rel="modulepreload" href="${href}">`)
    .join("");
  const css = outputs[entry]!.cssBundle;
  if (css) assets.push(`/${basename(css)}`);
  const html = `/${name}.html`;
  gzip.set(html, gzipSync(page(name, !!css, links), { level: 9 }));
  for (const file of result.outputFiles)
    gzip.set(`/${basename(file.path)}`, gzipSync(file.contents, { level: 9 }));
  return { html, assets, gzip };
}

/** A new document per visit, in a context used for this sample alone. */
export async function visitLoad(
  context: BrowserContext,
  server: PageServer,
  build: LoadPage,
  s: Scenario,
  visit: "cold" | "check" | "warmAsset",
): Promise<(LoadResult & { transferBytes: number }) | { incorrect: string }> {
  const url = server.origin + build.html;
  const page = await context.newPage();
  const cached = visit === "warmAsset";
  if (cached) await page.goto(url);
  const start = server.requests.length;
  const query = encodeURIComponent(Buffer.from(JSON.stringify(s)).toString("base64"));
  const timeout = (s.timeout ?? 600) * 1000;
  await page.goto(`${url}?load=${query}`, { timeout });
  await page.waitForFunction(() => window.benchLoad !== undefined, undefined, { timeout });
  const result = await page.evaluate(() => window.benchLoad!);
  if ("error" in result) {
    if (result.incorrect) return { incorrect: result.error };
    throw new Error(result.error);
  }
  // A server request is unambiguous even when Resource Timing omits
  // cached entries, marks them as transfers, or counts a preload twice.
  const requests = server.requests.slice(start);
  if (!requests.includes(build.html)) throw new Error("load: the HTML came from the cache");
  for (const asset of build.assets)
    if (requests.includes(asset) === cached)
      throw new Error(`load: ${asset} was ${cached ? "fetched again" : "cached"}`);
  if (visit === "check") {
    const shot = (await page.screenshot({ scale: "css" })).toString("base64");
    const wrong = await page.evaluate((shot) => window.checkLoad(shot), shot);
    if (wrong) return { incorrect: `incorrect: ${wrong}` };
  }
  // Include dynamic imports completed by this frame (a validation module,
  // for example). A request still in flight has no Resource Timing entry.
  const completed = new Set([build.html, ...build.assets]);
  for (const { name, responseEnd } of result.resources)
    if (responseEnd <= result.loadToFrame && build.gzip.has(name)) completed.add(name);
  const transferBytes = requests.reduce(
    (sum, path) => (completed.has(path) ? sum + build.gzip.get(path)!.length : sum),
    0,
  );
  return { ...result, transferBytes };
}
