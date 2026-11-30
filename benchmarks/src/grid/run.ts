// Grid benchmark runner. See benchmarks/README.md ("Grids") for methodology.
//
//   npm run bench:grid -- [--lib ag-grid,glide] [--size 10k,100k] [--filter sort-]
//                         [--scenario grid-10k-mount,...] [--out results/grid.json]
//                         [--headless] [--sample-scale 0.5] [--timeout 120] [--dpr 2]
//                         [--order-seed N] [--seed N]

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  chromium,
  type Page,
} from "playwright";
import type { Metric } from "../page/harness.ts";
import { buildPage, ROOT, serve } from "../runner/build.ts";
import {
  bounded,
  committedBytes,
  gpuMemory,
  heapBytes,
  LATENCY_ARGS,
  PROCESS_SETTLE_MS,
  processGrowth,
  processMemory,
  REALTIME_ARGS,
  rendererPid,
  scaleFactorArg,
} from "../runner/chrome.ts";
import { commit, machine, packageVersion } from "../runner/environment.ts";
import { driverFor } from "../runner/input.ts";
import { orderSeed, schedule } from "../runner/order.ts";
import { GRID_RATIOS, ratios } from "../runner/ratios.ts";
import { type Summary, summarize } from "../runner/stats.ts";
import { GRID_HEIGHT, GRID_WIDTH } from "./adapter.ts";
import type { GridBench, GridResult } from "./harness.ts";
import { GRID_SCENARIOS, type GridScenario, SIZES } from "./scenarios.ts";

/** Adapters in src/grid/adapters, with the npm package measured and the runtime it depends on. */
const LIBRARIES: Record<string, { package: string; runtime: string[] }> = {
  herceg: { package: "herceg", runtime: [] },
  "herceg-react": { package: "@herceg/react", runtime: ["react", "react-dom"] },
  "herceg-vue": { package: "@herceg/vue", runtime: ["vue"] },
  "herceg-svelte": { package: "@herceg/svelte", runtime: ["svelte"] },
  "tanstack-table": {
    package: "@tanstack/react-table",
    runtime: ["@tanstack/react-virtual", "react", "react-dom"],
  },
  "ag-grid": { package: "ag-grid-community", runtime: [] },
  glide: { package: "@glideapps/glide-data-grid", runtime: ["react", "react-dom"] },
};

const { values: args } = parseArgs({
  options: {
    lib: { type: "string" },
    size: { type: "string" },
    scenario: { type: "string" },
    filter: { type: "string" },
    out: { type: "string" },
    headless: { type: "boolean", default: false },
    "sample-scale": { type: "string", default: "1" },
    /** Seconds before a library's scenario is abandoned; overrides scenario timeouts. */
    timeout: { type: "string" },
    /** Device pixel ratio: 1 by default, 2 for high-density displays. */
    dpr: { type: "string", default: "1" },
    /** Seeds the order scenarios, and libraries within each, run in; a new seed (recorded) when not given. */
    "order-seed": { type: "string" },
    /** Seeds the fixture's values. */
    seed: { type: "string", default: "1" },
  },
});

const VIEWPORT = { width: 1280, height: 720 };
const deviceScaleFactor = Number(args.dpr);
// Chrome draws at the ratio its pages emulate, whatever the display's.
const CHROME_ARGS = {
  latency: [...LATENCY_ARGS, scaleFactorArg(deviceScaleFactor)],
  realtime: [...REALTIME_ARGS, scaleFactorArg(deviceScaleFactor)],
};
const sampleScale = Number(args["sample-scale"]);
const libraries = (args.lib ? args.lib.split(",") : Object.keys(LIBRARIES)).filter((id) => {
  if (!LIBRARIES[id]) throw new Error(`unknown grid library ${id}`);
  return true;
});
const seed = Number(args.seed);
const order = orderSeed(args["order-seed"]);
const sizes = args.size?.split(",");
for (const size of sizes ?? [])
  if (!(size in SIZES)) throw new Error(`--size must be among ${Object.keys(SIZES).join(", ")}`);
const scenarios = GRID_SCENARIOS.filter(
  (s) =>
    (!sizes || sizes.includes(s.sizeName)) &&
    (!args.scenario || args.scenario.split(",").includes(s.id)) &&
    (!args.filter || s.id.includes(args.filter)),
).map((s) => ({
  ...s,
  samples: Math.max(1, Math.round(s.samples * sampleScale)),
  warmup: Math.round(s.warmup * Math.min(1, sampleScale)),
  timeout: Number(args.timeout ?? s.timeout ?? 600),
  seed,
}));

/** Scenarios that measure frame pacing run with vsync; the rest with the frame rate limit off. */
const paced = (s: GridScenario) =>
  s.operation === "scroll-trace" || s.operation === "append" || s.operation === "update";

interface ResultRow {
  scenario: string;
  library: string;
  status: GridResult["status"] | "error";
  reason?: string;
  /** Why a memory scenario's process samples failed when its heap samples did not. */
  fullCostReason?: string;
  metrics: Record<string, Metric & { summary: Summary }>;
}

declare global {
  interface Window {
    gridBench: GridBench;
  }
}

/**
 * One memory sample, in its own page so nothing from an earlier sample
 * remains: heap readings between the steps of `GridBench.memory`. "Reserved"
 * readings are V8's committed heap (plus the Blink heap and backing stores)
 * without collecting garbage, before and after a step: how much the step
 * made the heap grow, not its peak.
 */
async function memorySample(
  page: Page,
  cdp: CDPSession,
  s: GridScenario,
): Promise<Record<string, number>> {
  const step = (body: () => unknown) => page.evaluate(body);
  const baseline = await heapBytes(cdp);
  const { columnBytes, dataBytes } = await page.evaluate(
    (scenario) => window.gridBench.memory.data(scenario),
    s,
  );
  const data = await heapBytes(cdp);
  await step(() => window.gridBench.memory.reference());
  const checked = await heapBytes(cdp);
  await step(() => window.gridBench.memory.input());
  const input = await heapBytes(cdp);
  const beforeMount = await committedBytes(cdp);
  await step(() => window.gridBench.memory.mount());
  const afterMount = await committedBytes(cdp);
  const mounted = await heapBytes(cdp);
  const footprint = await page.evaluate(() => window.gridBench.memory.footprint());
  const beforeSort = await committedBytes(cdp);
  await step(() => window.gridBench.memory.sort());
  const afterSort = await committedBytes(cdp);
  const sorted = await heapBytes(cdp);
  await step(() => window.gridBench.memory.verify());
  await step(() => window.gridBench.memory.destroy());
  const destroyed = await heapBytes(cdp);
  // Growth per mount is the difference between two rounds of mounts: a
  // library that keeps its last grid until the next one retains the same
  // after both. Over these mounts it includes the code V8 compiles as the
  // mounting code warms up (see "Memory" in benchmarks/README.md).
  const cycles = 5;
  await page.evaluate((count) => window.gridBench.memory.cycles(count), cycles);
  const cycled = await heapBytes(cdp);
  await page.evaluate((count) => window.gridBench.memory.cycles(count), cycles);
  const cycledTwice = await heapBytes(cdp);
  await step(() => window.gridBench.memory.release());
  const released = await heapBytes(cdp);
  return {
    columnBytes,
    dataBytes,
    sourceBytes: data.total - baseline.total,
    inputBytes: input.total - checked.total,
    retainedBytes: mounted.total - input.total,
    mountReservedBytes: afterMount - beforeMount,
    sortRetainedBytes: sorted.total - mounted.total,
    sortReservedBytes: afterSort - beforeSort,
    destroyLeakBytes: destroyed.total - input.total,
    cycleRetainedBytes: cycled.total - input.total,
    cycleGrowthBytes: (cycledTwice.total - cycled.total) / cycles,
    leakedBytes: released.total - baseline.total,
    canvasBytes: footprint.canvasBytes,
    domNodes: footprint.domNodes,
  };
}

/**
 * The renderer process's footprint and the GPU memory attributed to the
 * page, from the native input prepared to the grid mounted, as
 * `retainedBytes` spans, in a page of its own: the pauses and memory dumps
 * would change `memorySample`'s readings. `browser` is a browser-level
 * DevTools session.
 */
async function processSample(
  page: Page,
  cdp: CDPSession,
  browser: CDPSession,
  s: GridScenario,
): Promise<Record<string, number>> {
  const pid = await rendererPid(cdp);
  // The first memory dump sets up tracing's buffers in every process; it
  // comes before the readings that count.
  await gpuMemory(browser, pid);
  await page.evaluate((scenario) => window.gridBench.memory.data(scenario), s);
  await page.evaluate(() => window.gridBench.memory.reference());
  await page.evaluate(() => window.gridBench.memory.input());
  await heapBytes(cdp);
  const input = await processMemory(page, browser, pid);
  await page.evaluate(() => window.gridBench.memory.mount());
  await heapBytes(cdp);
  return processGrowth(input, await processMemory(page, browser, pid));
}

/** Wheel scrolling: 50 px per event every 16 ms (about 3,000 px/s). */
const WHEEL_STEP = 50;
const WHEEL_INTERVAL_MS = 16;

/**
 * Dispatches wheel events over the grid while the page's wheel trace asks
 * for them (`wheelTrial` is set), on a fixed schedule: events go through the
 * DevTools protocol without waiting for the page, so a busy grid does not
 * slow the input down (the browser coalesces events the page has not taken
 * yet, as with real input). When the trial ends, the driver stops, waits for
 * every event it sent to be handled, and tells the page (`wheelStopped`),
 * which resets the grid only then.
 */
async function driveWheel(page: Page, cdp: CDPSession, done: Promise<unknown>): Promise<void> {
  let finished = false;
  const finish = () => {
    finished = true;
  };
  done.then(finish, finish);
  const at = { x: GRID_WIDTH / 2, y: GRID_HEIGHT / 2 };
  const driver = await driverFor(page, "chrome", cdp);
  await driver.step({ type: "move", ...at });
  let active: number | null = null;
  const timer = setInterval(() => {
    // Never skipped: the browser coalesces what the page has not taken.
    if (active !== null)
      driver.send(
        { type: "wheel", ...at, deltaX: 0, deltaY: WHEEL_STEP },
        Number.POSITIVE_INFINITY,
      );
  }, WHEEL_INTERVAL_MS);
  try {
    while (!finished) {
      const trial = await page.evaluate(() => window.gridBench.wheelTrial);
      if (active !== null && trial !== active) {
        const stopped = active;
        active = null;
        await driver.drain();
        await page.evaluate((id) => window.gridBench.wheelStopped(id), stopped);
      }
      active = trial;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    clearInterval(timer);
  }
}

async function main() {
  for (const library of libraries) await buildPage(library, "grid");
  const { server, origin } = await serve();
  const launch = async (realtime: boolean) => {
    const browser: Browser = await chromium.launch({
      channel: "chrome",
      headless: args.headless,
      args: realtime ? CHROME_ARGS.realtime : CHROME_ARGS.latency,
    });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor });
    return { browser, context };
  };
  let latency = await launch(false);
  const browserVersion = latency.browser.version();
  let realtime = scenarios.some(paced) ? await launch(true) : undefined;

  const rows: ResultRow[] = [];
  const configurations: Record<string, Pick<GridBench, "renderer" | "processing">> = {};
  /** Browser-level DevTools sessions, for memory dumps; one per browser launched. */
  const browserSessions = new WeakMap<Browser, CDPSession>();
  const browserSession = async (context: BrowserContext) => {
    const browser = context.browser()!;
    let session = browserSessions.get(browser);
    if (!session) {
      session = await browser.newBrowserCDPSession();
      browserSessions.set(browser, session);
    }
    return session;
  };

  // Environment readings in a page of their own, so no measured page makes
  // an extra WebGL context first.
  const setup = await latency.context.newPage();
  await setup.goto(`${origin}/grid-${libraries[0]}.html`);
  await setup.waitForFunction(() => window.gridBench !== undefined);
  const gpu = await setup.evaluate(() => window.gridBench.gpu());
  const userAgent = await setup.evaluate(() => navigator.userAgent);
  await setup.close();

  /**
   * Measures a scenario: `main`, as the suite always has; `process`, a
   * memory scenario's process samples, each in a fresh page, which run apart
   * so a failure there leaves the heap samples.
   */
  const measure = async (
    context: BrowserContext,
    library: string,
    s: GridScenario,
    pass: "main" | "process",
    opened: { page?: Page; cdp?: CDPSession },
  ): Promise<GridResult> => {
    let page = await context.newPage();
    opened.page = page;
    await page.goto(`${origin}/grid-${library}.html`);
    await page.waitForFunction(() => window.gridBench !== undefined);
    configurations[library] ??= await page.evaluate(() => ({
      renderer: window.gridBench.renderer,
      processing: window.gridBench.processing,
    }));
    if (s.operation === "memory") {
      const unsupported =
        s.cells === "framework" &&
        (await page.evaluate(() => window.gridBench.unsupported["framework-cells"]));
      if (unsupported) return { status: "unsupported", reason: unsupported, metrics: {} };
      const metrics: Record<string, Metric> = {};
      for (let i = 0; i < s.samples; i++) {
        if (i > 0) {
          await page.close();
          opened.page = page = await context.newPage();
          await page.goto(`${origin}/grid-${library}.html`);
          await page.waitForFunction(() => window.gridBench !== undefined);
        }
        opened.cdp = await context.newCDPSession(page);
        const sample =
          pass === "main"
            ? await memorySample(page, opened.cdp, s)
            : await processSample(page, opened.cdp, await browserSession(context), s);
        for (const [name, value] of Object.entries(sample)) {
          metrics[name] ??= { unit: name === "domNodes" ? "count" : "bytes", samples: [] };
          metrics[name].samples.push(value);
        }
        await opened.cdp.detach();
        opened.cdp = undefined;
      }
      return { status: "measured", metrics };
    }
    const result = page.evaluate((scenario) => window.gridBench.run(scenario), s);
    if (s.operation === "scroll-trace" && s.direction === "wheel") {
      opened.cdp = await context.newCDPSession(page);
      await driveWheel(page, opened.cdp, result);
    }
    return result;
  };

  type Attempt = GridResult | { status: "error"; reason: string; metrics: Record<string, Metric> };
  /**
   * Measures a scenario within its time limit, and starts the browser again
   * when the page crashed or got stuck.
   */
  const attempt = async (
    library: string,
    s: (typeof scenarios)[number],
    pass: "main" | "process",
  ): Promise<Attempt> => {
    const isPaced = paced(s);
    const { context } = isPaced ? realtime! : latency;
    const opened: { page?: Page; cdp?: CDPSession } = {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: Attempt;
    const started = performance.now();
    try {
      result = await Promise.race([
        measure(context, library, s, pass, opened),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`timed out after ${s.timeout} s`)),
            s.timeout * 1000,
          );
        }),
      ]);
    } catch (error) {
      const message = (error as Error).message.split("\n")[0]!;
      // Memory steps report a wrong frame as an error from inside the page.
      const wrong = /incorrect: (.*)/.exec(message);
      result = wrong
        ? { status: "incorrect", reason: wrong[1]!, metrics: {} }
        : { status: "error", reason: message, metrics: {} };
    } finally {
      clearTimeout(timer);
      // A page still running a timed-out scenario, or a crashed one, may
      // never answer; cleaning it up must not stall the run.
      if (opened.cdp) await bounded(opened.cdp.detach());
      if (opened.page) await bounded(opened.page.close({ runBeforeUnload: false }));
    }
    if (result.status === "error") {
      // A crashed or stuck page can leave its browser unable to open tabs.
      const failed = isPaced ? realtime! : latency;
      await failed.browser.close().catch(() => {});
      if (isPaced) realtime = await launch(true);
      else latency = await launch(false);
    }
    attempts.push({
      scenario: s.id,
      library,
      pass,
      status: result.status,
      seconds: (performance.now() - started) / 1000,
    });
    return result;
  };

  // Scenarios shuffled, and libraries within each (runner/order.ts).
  const planned = schedule(order, scenarios, () => libraries);
  /** Each run as it happened, in order. */
  const attempts: {
    scenario: string;
    library: string;
    pass: string;
    status: string;
    seconds: number;
  }[] = [];
  let complete = false;
  try {
    for (const { block: s, member: library } of planned) {
      const started = performance.now();
      let result = await attempt(library, s, "main");
      let fullCostReason: string | undefined;
      if (s.operation === "memory" && result.status === "measured") {
        const process = await attempt(library, s, "process");
        if (process.status === "measured") Object.assign(result.metrics, process.metrics);
        // Wrong in either pass, the grid is incorrect here: no readings at all.
        else if (process.status === "incorrect") result = process;
        else fullCostReason = `${process.status}: ${process.reason}`;
      }
      if (s.operation === "memory" && result.status === "measured") {
        const bytes = result.metrics.dataBytes?.samples[0] ?? 0;
        Object.assign(result.metrics, ratios(result.metrics, bytes, GRID_RATIOS));
      }
      const metrics = Object.fromEntries(
        Object.entries(result.metrics).map(([name, m]) => [
          name,
          { ...m, summary: summarize(m.samples) },
        ]),
      );
      rows.push({
        scenario: s.id,
        library,
        status: result.status,
        reason: result.reason,
        ...(fullCostReason && { fullCostReason }),
        metrics,
      });
      const headline = Object.entries(metrics)[0];
      const text =
        result.status === "measured"
          ? `${headline?.[0]} median ${headline?.[1].summary.median.toFixed(2)} ${headline?.[1].unit}`
          : `${result.status} (${result.reason})`;
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      console.log(`${library.padEnd(15)} ${s.id.padEnd(32)} ${text} [${seconds}s]`);
    }
    complete = true;
  } finally {
    await latency.browser.close().catch(() => {});
    await realtime?.browser.close().catch(() => {});
    server.close();
    writeResults({
      rows,
      configurations,
      gpu,
      userAgent,
      browserVersion,
      complete,
      planned: planned.map(({ block, member }) => [block.id, member]),
      attempts,
    });
  }
}

function writeResults(run: {
  rows: ResultRow[];
  configurations: Record<string, Pick<GridBench, "renderer" | "processing">>;
  gpu: string;
  userAgent: string;
  browserVersion: string;
  complete: boolean;
  planned: [string, string][];
  attempts: { scenario: string; library: string; pass: string; status: string; seconds: number }[];
}) {
  const output = {
    schema: 1,
    suite: "grid",
    date: new Date().toISOString(),
    commit: commit(),
    /** False when the run stopped early; the results cover what finished. */
    complete: run.complete,
    method: {
      timing:
        "operation start until the end of the first frame whose visible rows, cells, selection, and row count match the reference, read just before the frame paints (ResizeObserver callback) and timed at a MessageChannel message posted then; raw times, including the check, whose cost is recorded as checkTime; frame rate limit disabled except for scroll traces, appends, and updates, which run with vsync",
      memory:
        "CDP Runtime.getHeapUsage after forced GC: V8 heap + Blink heap + ArrayBuffer backing stores, one fresh page per sample; reserved = committed heap growth over a step without GC (not a peak)",
      processMemory: `separate pages, as many as heap samples, from native input prepared to grid mounted, each reading after forced GC and a ${PROCESS_SETTLE_MS} ms pause: rendererBytes = the page's renderer process phys_footprint (macOS footprint); gpuBytes = GPU memory the renderer's memory-infra dump lists (webgl buffers and drawing buffers, canvas resources shared with the GPU process, cc tile memory); gpuProcessBytes = the GPU process's phys_footprint`,
      ratios:
        "memory amplification over dataBytes (the fixture's column buffers and its labels' UTF-16 bytes), each sample a fresh page: heapRatio = (inputBytes + retainedBytes) / dataBytes (converting the columns and mounting; compare with charts' firstHeapRatio), mountRatio = retainedBytes / dataBytes, processMountRatio and gpuMountRatio = rendererBytes and gpuBytes / dataBytes over the mount from the native input (the conversion not included), canvasRatio = canvasBytes / dataBytes",
      sampleScale,
      seed,
    },
    order: { seed: order, planned: run.planned, attempts: run.attempts },
    environment: {
      ...machine(),
      browser: `Chrome ${run.browserVersion}`,
      userAgent: run.userAgent,
      gpu: run.gpu,
      headless: args.headless,
      viewport: VIEWPORT,
      deviceScaleFactor,
      grid: {
        width: GRID_WIDTH,
        height: GRID_HEIGHT,
        rowHeight: 28,
        headerHeight: 32,
        columnWidth: 120,
      },
      browserSettings: CHROME_ARGS,
      playwright: packageVersion("playwright"),
    },
    libraries: Object.fromEntries(
      libraries.map((id) => {
        const { package: name, runtime } = LIBRARIES[id]!;
        return [
          id,
          {
            package: name,
            version: packageVersion(name),
            ...run.configurations[id],
            runtime: Object.fromEntries(
              runtime.map((dependency) => [dependency, packageVersion(dependency)]),
            ),
          },
        ];
      }),
    ),
    scenarios: Object.fromEntries(scenarios.map((s) => [s.id, s])),
    results: run.rows,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = args.out
    ? resolve(ROOT, args.out)
    : join(ROOT, "..", "tmp", "benchmarks", `grid-${stamp}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
  console.log(`\nWrote ${out} (order seed ${order})`);
}

await main();
