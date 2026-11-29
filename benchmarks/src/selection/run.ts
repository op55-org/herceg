// A dashboard's linked selection (page.ts): brush steps over a scatter of a
// million rows with a histogram, a box plot, and a violin following, timed
// and then checked frame by frame against the pass. Run from the repo root:
//   node --experimental-strip-types benchmarks/src/selection/run.ts --out PATH \
//     [--baseline DIR --baseline-label COMMIT] [--blocks N] [--rows N]
// With `--baseline DIR` (another herceg source tree's src, main's say),
// fresh pages of the two builds alternate AB/BA, block by block.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build, type Plugin } from "esbuild";
import { chromium } from "playwright";
import { HERCEG_ALIAS } from "../runner/build.ts";
import { commit, machine } from "../runner/environment.ts";
import { ISOLATION } from "../runner/server.ts";

const { values: args } = parseArgs({
  options: {
    out: { type: "string" },
    baseline: { type: "string" },
    "baseline-label": { type: "string" },
    blocks: { type: "string", default: "4" },
    rows: { type: "string", default: "1000000" },
  },
});
if (!args.out) throw new Error("--out: expected a result path; give --out PATH");
const BLOCKS = Number(args.blocks);
const ROWS = Number(args.rows);
for (const [name, value] of Object.entries({ blocks: BLOCKS, rows: ROWS }))
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`--${name}: ${args[name as "blocks"]} is not a count; give a whole number`);
/** Brush steps a page times after its warmup, and steps it checks against the pass. */
const [WARMUP, STEPS, CHECKED] = [10, 60, 12];

/**
 * Points `./work.ts` at a tree's own counters, where it has them: read
 * through its loader, so that the page loads the followers only as charts
 * do, on their first change.
 */
function counters(source: string): Plugin {
  const loader = join(source, "marks", "summary-following.ts");
  return {
    name: "work",
    setup(build) {
      build.onResolve({ filter: /^\.\/work\.ts$/ }, (args) =>
        existsSync(loader)
          ? { path: "work", namespace: "work" }
          : { path: join(args.resolveDir, "work.ts") },
      );
      build.onLoad({ filter: /.*/, namespace: "work" }, () => ({
        contents: `import { selectionFollowers } from ${JSON.stringify(loader)};
          export const followWork = () => selectionFollowers()?.followWork;`,
        loader: "ts",
        resolveDir: dirname(loader),
      }));
    },
  };
}

/** Builds the page against a herceg source tree. */
async function bundle(name: string, source: string): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), `selection-${name}-`));
  await build({
    entryPoints: [join(import.meta.dirname, "page.ts")],
    bundle: true,
    minify: true,
    splitting: true,
    format: "esm",
    target: "es2022",
    outdir: directory,
    alias: { ...HERCEG_ALIAS, herceg: join(source, "index.ts") },
    plugins: [counters(source)],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
  });
  return directory;
}

const sources: [name: string, source: string][] = [["candidate", dirname(HERCEG_ALIAS.herceg)]];
if (args.baseline) sources.push(["baseline", resolve(args.baseline)]);
const builds = new Map<string, string>();
for (const [name, source] of sources) builds.set(name, await bundle(name, source));

const server = createServer((request, response) => {
  const [, name, file = ""] = (request.url ?? "/").split("/");
  const directory = builds.get(name ?? "");
  if (!directory) return response.writeHead(404).end();
  if (file === "") {
    response.writeHead(200, { "content-type": "text/html", ...ISOLATION });
    response.end(
      '<!doctype html><body style="margin:0"><div id="stage" style="width:1060px;line-height:0"></div><script type="module" src="page.js"></script></body>',
    );
    return;
  }
  const path = join(directory, file);
  if (!existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": "text/javascript", ...ISOLATION });
  response.end(readFileSync(path));
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
if (!address || typeof address === "string") throw new Error("selection: the server has no port");
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-frame-rate-limit", "--disable-gpu-vsync"],
});

type Step = { ms: number; jump: boolean; moved: number | null; rebuilds: number | null };
/** A page's first brush step after mounting: summaries count by a pass, and start loading what follows changes. */
type First = Step;
type Shown = { ms: number; checks: number; rejected: number };
const stats = (given: number[]) => {
  const sorted = [...given].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), n: sorted.length };
};
const mean = (given: number[]) => given.reduce((a, b) => a + b, 0) / given.length;

try {
  const runs = new Map<string, { first: First[]; steps: Step[][]; shown: Shown[][] }>();
  for (const [name] of sources) runs.set(name, { first: [], steps: [], shown: [] });
  // AB, BA, AB, ...: drift falls on both builds alike.
  const order = Array.from({ length: BLOCKS }, (_, block) =>
    block % 2 === 0 ? sources.map(([name]) => name) : sources.map(([name]) => name).reverse(),
  ).flat();
  for (const name of order) {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 760 },
      deviceScaleFactor: 2,
    });
    await page.goto(`http://127.0.0.1:${address.port}/${name}/`);
    await page.waitForFunction(() => window.linked);
    await page.evaluate((rows) => window.linked.mount(rows), ROWS);
    const [first] = await page.evaluate(() => window.linked.work(1));
    await page.evaluate((steps) => window.linked.work(steps), WARMUP);
    const steps = await page.evaluate((steps) => window.linked.work(steps), STEPS);
    const shown = await page.evaluate((steps) => window.linked.verify(steps), CHECKED);
    if (!Array.isArray(shown)) throw new Error(`selection: ${name}: incorrect, ${shown.error}`);
    await page.evaluate(() => window.linked.unmount());
    await page.close();
    runs.get(name)!.first.push(first!);
    runs.get(name)!.steps.push(steps);
    runs.get(name)!.shown.push(shown);
  }
  const summaries = Object.fromEntries(
    [...runs].map(([name, { first, steps, shown }]) => {
      const all = steps.flat();
      const counted = all.every((s) => s.moved !== null);
      return [
        name,
        {
          first: stats(first.map((s) => s.ms)),
          step: stats(all.map((s) => s.ms)),
          // Steps whose brush jumped back, which count anew, and the others, which move rows.
          jumps: stats(all.filter((s) => s.jump).map((s) => s.ms)),
          moves: stats(all.filter((s) => !s.jump).map((s) => s.ms)),
          // Each block's median, which pairs of blocks compare.
          blocks: steps.map((block) => stats(block.map((s) => s.ms)).p50),
          shown: stats(shown.flat().map((s) => s.ms)),
          checks: stats(shown.flat().map((s) => s.checks)),
          ...(counted && {
            work: {
              moved: mean(all.map((s) => s.moved!)),
              rebuilds: mean(all.map((s) => s.rebuilds!)),
            },
          }),
        },
      ];
    }),
  );
  const result = {
    schema: 1,
    date: new Date().toISOString(),
    commit: commit(),
    builds: Object.fromEntries(
      sources.map(([name, source]) => [
        name,
        {
          source,
          commit: execFileSync("git", ["-C", source, "rev-parse", "--short", "HEAD"], {
            encoding: "utf8",
          }).trim(),
          ...(name === "baseline" && { label: args["baseline-label"] ?? null }),
        },
      ]),
    ),
    environment: {
      ...machine(),
      browser: await browser.version(),
      viewport: { width: 1100, height: 760 },
      dpr: 2,
    },
    method: `Production esbuild bundles, Chrome headless with the frame rate limit and vsync off; four Canvas charts of 520x340 CSS px on one selection store: a scatter of ${ROWS} rows (x, y uniform in 0..100), a histogram of y, and a box plot and a violin of y by five groups; each brush step writes x in [a, a + 30] and y in [20, 60], a cycling through 20 places, as a store write (no pointer gesture); jumps: the steps whose brush jumps back from a = 29 to 10, changing about 15% of the rows, past the eighth at which summaries count anew; moves: the other steps; the charts mount with the brush held; first: a page's first brush step, in which summaries count by a pass and start loading what follows changes; step: the write plus the charts' part of the next frame (to a callback requested after the write, from the frame's timestamp or the write's end), ${STEPS} steps after the first and ${WARMUP} warmup a page; shown: ${CHECKED} further steps, each from the write to the end of the first frame whose histogram, box plot, and violin canvases equal, pixel for pixel, those of new charts of the same selection (the pass), read before paint and judged after (page/verify.ts), the reads' cost inside it and reported apart; work: rows the summaries moved by changes and counts made again a step, where the build has counters; ${BLOCKS} blocks of a fresh page per build, alternating AB/BA`,
    timings: summaries,
    samples: Object.fromEntries(runs),
  };
  writeFileSync(resolve(args.out), `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summaries, null, 1)}\n`);
} finally {
  await browser.close();
  server.close();
  for (const directory of builds.values()) rmSync(directory, { recursive: true, force: true });
}
