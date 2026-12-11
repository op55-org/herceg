// The pages of the style policy's tests, served as an application serves
// them: each with a Content Security Policy header that admits styles only
// from the page's own files and by nonce, and no style attributes at all.
// Their scripts are production bundles (minified, split into lazy chunks)
// of herceg's and the adapters' sources, served from the page's origin.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { dirname } from "node:path";
import { build, type Plugin } from "esbuild";

/** The nonce of the pages' own style elements: what an application's server would make per response. */
export const NONCE = "aGVyY2VnLXRlc3Q";

/** The policy: styles from the origin and by nonce, none in attributes; scripts from the origin. */
export const POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  `style-src 'self' 'nonce-${NONCE}'`,
  "style-src-attr 'none'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

const ROOT = new URL("../../", import.meta.url);
const source = (path: string) => new URL(path, ROOT).pathname;

/**
 * The packages' entries, read from source: each export's `dist/<file>.js`
 * is `src/<file>.ts` (or `.tsx`), so `herceg/grid/pivot` is
 * `packages/herceg/src/grid-pivot.ts`.
 */
async function sources(): Promise<Plugin> {
  const paths = new Map<string, string>();
  for (const [name, directory] of [
    ["herceg", "herceg"],
    ["@herceg/react", "react"],
    ["@herceg/vue", "vue"],
    ["@herceg/svelte", "svelte"],
  ]) {
    const manifest = JSON.parse(
      await readFile(source(`packages/${directory}/package.json`), "utf8"),
    ) as { exports: Record<string, { import?: string; svelte?: string }> };
    for (const [subpath, target] of Object.entries(manifest.exports)) {
      const built = /^\.\/dist\/(.+)\.js$/.exec(target.import ?? target.svelte ?? "")?.[1];
      if (!built) continue;
      const file = source(`packages/${directory}/src/${built}`);
      paths.set(
        `${name}${subpath.slice(1)}`,
        existsSync(`${file}.ts`) ? `${file}.ts` : `${file}.tsx`,
      );
    }
  }
  return {
    name: "herceg-sources",
    setup(esbuild) {
      esbuild.onResolve({ filter: /^(herceg|@herceg\/)/ }, ({ path }) => {
        const found = paths.get(path);
        return found ? { path: found } : undefined;
      });
    },
  };
}

/** Svelte components and rune modules, compiled for the browser. */
function svelte(): Plugin {
  return {
    name: "svelte",
    setup(esbuild) {
      esbuild.onLoad({ filter: /\.svelte(\.ts)?$/ }, async ({ path }) => {
        const { compile, compileModule } = await import("svelte/compiler");
        const text = await readFile(path, "utf8");
        if (path.endsWith(".svelte")) {
          const { js } = compile(text, { filename: path, generate: "client" });
          return { contents: js.code, loader: "js", resolveDir: dirname(path) };
        }
        // A rune module in TypeScript: types stripped first, then compiled.
        const { transform } = await import("esbuild");
        const { code } = await transform(text, { loader: "ts" });
        const { js } = compileModule(code, { filename: path, generate: "client" });
        return { contents: js.code, loader: "js", resolveDir: dirname(path) };
      });
    },
  };
}

/** Files a page fetches, by path. */
type Files = Map<string, { type: string; body: Uint8Array | string }>;

/** Bundles `entries` (name to source file) as an application's production build would. */
async function bundle(entries: Record<string, string>): Promise<Files> {
  const result = await build({
    entryPoints: Object.fromEntries(
      Object.entries(entries).map(([name, file]) => [
        name,
        new URL(file, import.meta.url).pathname,
      ]),
    ),
    bundle: true,
    format: "esm",
    splitting: true,
    minify: true,
    target: "es2022",
    write: false,
    outdir: "/",
    define: { "process.env.NODE_ENV": '"production"' },
    conditions: ["svelte", "browser"],
    jsx: "automatic",
    plugins: [await sources(), svelte()],
    logLevel: "error",
  });
  const files: Files = new Map();
  for (const file of result.outputFiles)
    files.set(file.path, { type: "text/javascript", body: file.contents });
  return files;
}

/**
 * A page with a style element of its own, `body` (markup a server wrote),
 * and with `script`, the module `/<script>.js`, which runs once it is parsed.
 */
function page(script?: string, body = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Style policy</title>
<style nonce="${NONCE}">body{margin:0;font-family:system-ui,sans-serif}</style>
${script ? `<script type="module" src="/${script}.js"></script>` : ""}
</head>
<body>${body}</body>
</html>`;
}

/**
 * The control page: a style element without the nonce and a style
 * attribute, which the policy must refuse (each reported), so a page that
 * reports nothing reports so because nothing was refused.
 */
const CONTROL = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Control</title><style>#refused{width:123px}</style></head>
<body><div id="refused"></div><div id="attribute" style="width:77px"></div></body>
</html>`;

export interface StylePolicyServer {
  origin: string;
  /** The paths of the scripts the pages asked for, in order. */
  scripts: string[];
  /** The bundles' files, by path, to find a chunk by what it holds. */
  files: ReadonlyMap<string, string>;
  close(): Promise<void>;
}

/**
 * Serves the pages under the policy: `/control`, `/frame` (an empty page
 * for iframes), and a page per entry at `/<name>` with its `bodies` markup,
 * with the bundles, their chunks, and the test fonts. A page named in
 * `policies` has that policy instead. `?policy=none` serves a page
 * without one.
 */
export async function serve(
  entries: Record<string, string>,
  bodies: Record<string, string> = {},
  policies: Record<string, string> = {},
): Promise<StylePolicyServer> {
  const files = await bundle(entries);
  const fonts = new URL("../../packages/herceg/test/fixtures/pdf-fonts/", import.meta.url);
  for (const name of ["sans.ttf", "sans-bold.ttf"])
    files.set(`/fonts/${name}`, { type: "font/ttf", body: await readFile(new URL(name, fonts)) });
  const pages = new Map<string, string>([
    ["/control", CONTROL],
    ["/frame", page()],
  ]);
  for (const name of Object.keys(entries)) pages.set(`/${name}`, page(name, bodies[name]));
  const scripts: string[] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    const html = pages.get(path);
    if (html !== undefined) {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        // ?policy=none: the same page without it, to compare with.
        ...(url.searchParams.get("policy") !== "none" && {
          "content-security-policy": policies[path.slice(1)] ?? POLICY,
        }),
      });
      response.end(html);
      return;
    }
    const file = files.get(path);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    if (file.type === "text/javascript") scripts.push(path);
    response.writeHead(200, { "content-type": file.type, "cache-control": "no-store" });
    response.end(file.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const texts = new Map<string, string>();
  for (const [path, file] of files)
    if (file.type === "text/javascript")
      texts.set(path, new TextDecoder().decode(file.body as Uint8Array));
  return {
    origin: `http://127.0.0.1:${address.port}`,
    scripts,
    files: texts,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
