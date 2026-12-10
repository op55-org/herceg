// The aligned dashboard (page.ts): ten charts lined up by a group, against
// the same column without one. Run from the repo root:
//   node --experimental-strip-types benchmarks/src/align/run.ts --out PATH [--order-seed N]
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { chromium } from "playwright";
import { HERCEG_ALIAS } from "../runner/build.ts";
import { commit, machine, packageVersion } from "../runner/environment.ts";
import { orderSeed, schedule } from "../runner/order.ts";
import type { Sample } from "./page.ts";

const { values } = parseArgs({
  options: { out: { type: "string" }, "order-seed": { type: "string" } },
});
const seed = orderSeed(values["order-seed"]);
if (!values.out) throw new Error("--out: expected a result path; give --out PATH");
const output = resolve(values.out);
const directory = mkdtempSync(join(dirname(output), "align-"));
await build({
  entryPoints: [join(import.meta.dirname, "page.ts")],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  outfile: join(directory, "page.js"),
  alias: HERCEG_ALIAS,
  define: { "process.env.NODE_ENV": '"production"' },
});
const server = createServer((request, response) => {
  response.setHeader(
    "Content-Type",
    request.url === "/page.js" ? "application/javascript" : "text/html",
  );
  response.end(
    request.url === "/page.js"
      ? readFileSync(join(directory, "page.js"))
      : '<div id="column"></div><script type="module" src="/page.js"></script>',
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const stats = (given: number[]) => {
  const sorted = [...given].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  return { p50: at(0.5), p95: at(0.95), max: sorted.at(-1)!, n: sorted.length };
};
try {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("benchmark server has no port");
  const runs: Record<"aligned" | "alone", Sample[]> = { aligned: [], alone: [] };
  // Five fresh pages per mode, each round's modes in a seeded order.
  const planned = schedule(seed, [0, 1, 2, 3, 4], () => ["aligned", "alone"] as const);
  for (const { member: mode } of planned) {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 1900 },
      deviceScaleFactor: 2,
    });
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.waitForFunction(() => window.align);
    runs[mode].push(await page.evaluate((m) => window.align.run(m === "aligned"), mode));
    await page.close();
  }
  const summary = (samples: Sample[]) => {
    const pans = samples.flatMap(({ pans }) => pans);
    return {
      mountFrames: stats(samples.map(({ mountFrames }) => mountFrames)),
      panFrames: stats(pans.map(({ frames }) => frames)),
      panScenes: stats(pans.map(({ scenes }) => scenes)),
      panMs: stats(pans.map(({ ms }) => ms)),
      skipped: stats(samples.map(({ skipped }) => skipped)),
      steadyScenes: stats(samples.map(({ steadyScenes }) => steadyScenes)),
    };
  };
  const results = { aligned: summary(runs.aligned), alone: summary(runs.alone) };
  writeFileSync(
    output,
    `${JSON.stringify(
      {
        schema: 1,
        date: new Date().toISOString(),
        commit: commit(),
        environment: {
          ...machine(),
          browser: await browser.version(),
          viewport: { width: 1100, height: 1900 },
          dpr: 2,
          herceg: packageVersion("herceg"),
        },
        method:
          "Production esbuild bundle; ten charts 1000x180 CSS px in a column, each a line over 3,006 rows (every third with a y title, every odd one with outside series labels in a 64 px room, every fourth with a legend); aligned: one alignGroup, left and right; alone: no group; x labels written in full with three decimals; the third chart (no y title) panned to [-10^n, 0] for n from 9 to 20, keeping the first six pans that widen its first x tick label past the other charts' left margin (aligned: pans that widen nothing past the group's floor are counted as skipped); per pan, frames until every plot's left and right edges agree (aligned) or until the panned chart drew (alone), at most 10, scenes drawn by all charts until then (render events), and the time from the pan to the end of that frame; steady: scenes the other nine draw over 30 distinct pans inside the first 3,000 rows, which widen nothing; five fresh pages per mode in a seeded order; no competitor runs (none shares margins across charts)",
        order: { seed, planned: planned.map(({ block, member }) => [block, member]) },
        results,
        samples: runs,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(`${JSON.stringify(results)}\n`);
} finally {
  await browser.close();
  server.close();
  rmSync(directory, { recursive: true, force: true });
}
