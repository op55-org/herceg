// The network benchmark: force layouts of 1,000, 10,000, and 50,000 nodes,
// sparse and dense (graphs.ts), in Chrome. Phases, each run in a fresh
// page:
//
// - layout: mount to the layout's end, cold (the page's first chart) and
//   warm (a second in the same page): time to the first nodes and to the
//   first verified frame after the layout ended, frames, and each frame's
//   main-thread time.
// - hover: trusted moves at seeded intervals of 60-140 ms onto nodes the
//   page names from its latest frame, from mount until the layout ends;
//   each move to the first frame whose readout names the node under it at
//   that frame's places.
// - pan: drags (a press clear of nodes, ten moves of 20 x 6 px each, the
//   same intervals) from mount until the layout ends; each move to the
//   first frame whose view moved by the drag.
// - settled: once laid out, forty drag moves and ten wheel turns, each
//   sent when the last was shown: its time to its frame, that frame's
//   main-thread work, and the work's painting and scene parts. Then a drag
//   flooded with moves every 4 ms for two seconds (`flood`): how many times
//   a second the chart redraws when input outpaces it. A redraw is handed
//   to the browser, not waited on: the rate shows the GPU's work only as far
//   as the browser holds frames back for it (`--gpu-wait` runs wait for the
//   GPU to finish). Light frames settle into a cadence of about 18 ms part
//   of the time in this headless setup, whatever draws them, so the flood
//   compares only frames that take longer.
// - memory: the heap (V8, Blink, array buffers) after collection, before
//   and after mounting and laying out, after the first picks, and after
//   destroying.
//
// Herceg runs first and saves where it drew each network (`--places`), so
// ECharts can draw the same nodes at the same pixels without a layout
// (`--fixed`, its settled and memory rows); its live force layout runs in
// the hover and pan phases, each run cut at `--cap` seconds.
//
// Run from the repository root:
//   npm run bench:networks -- [--lib herceg|echarts] [--phases layout,hover,pan,settled,memory]
//     [--graphs sparse-10000,dense-10000] [--runs N] [--fixed] [--cap 60]
//     [--order-seed N] [--places DIR] [--gpu-wait] [--out PATH]
//
// With --gpu-wait, a frame that draws on the GPU (a network the GPU painter
// draws) then waits until the GPU has finished its WebGL commands, which
// the frame's `gpu` time records: what the main-thread figures leave out.
// The waits change frame times, so such runs are kept apart from others.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { loadavg } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { type Browser, chromium } from "playwright";
import { HERCEG_ALIAS, ROOT } from "../runner/build.ts";
import { heapBytes, LATENCY_ARGS, scaleFactorArg } from "../runner/chrome.ts";
import { commit, machine, packageVersion } from "../runner/environment.ts";
import { driverFor } from "../runner/input.ts";
import { orderSeed, schedule, seeded } from "../runner/order.ts";
import { summarize as summarizeAll } from "../runner/stats.ts";
import type { NetworkStyle } from "./library.ts";
import type { FrameRecord, LongTask, Outcome, Traced } from "./page.ts";

const PHASES = ["layout", "hover", "pan", "settled", "memory"] as const;
type Phase = (typeof PHASES)[number];
const GRAPHS = ["sparse", "dense"].flatMap((density) =>
  [1000, 10_000, 50_000].map((nodes) => `${density}-${nodes}`),
);
/**
 * Runs per phase by network size, unless `--runs` says otherwise: about
 * 400 inputs over at least ten runs where a rule reads the row (hover and
 * pan while laying out 10,000 nodes, pans of 50,000 once settled).
 */
const RUNS: Record<Phase, Record<number, number>> = {
  layout: { 1000: 10, 10000: 10, 50000: 3 },
  hover: { 1000: 20, 10000: 16, 50000: 3 },
  pan: { 1000: 20, 10000: 20, 50000: 3 },
  settled: { 1000: 2, 10000: 5, 50000: 10 },
  memory: { 1000: 3, 10000: 3, 50000: 3 },
};
const VIEWPORT = { width: 1280, height: 1000 };
const DPR = 2;
const FIXTURE_SEED = 1;

const { values: args } = parseArgs({
  options: {
    lib: { type: "string", default: "herceg" },
    phases: { type: "string" },
    graphs: { type: "string" },
    runs: { type: "string" },
    fixed: { type: "boolean", default: false },
    cap: { type: "string", default: "60" },
    "order-seed": { type: "string" },
    places: { type: "string", default: join(ROOT, "..", "tmp", "benchmarks", "networks-places") },
    "gpu-wait": { type: "boolean", default: false },
    out: { type: "string" },
  },
});
const lib = args.lib!;
if (lib !== "herceg" && lib !== "echarts")
  throw new Error(`--lib: no network adapter ${lib}; use herceg or echarts`);
const phases = (args.phases?.split(",") ?? PHASES) as Phase[];
for (const phase of phases)
  if (!PHASES.includes(phase))
    throw new Error(`--phases: no phase ${phase}; use some of ${PHASES.join(", ")}`);
const graphs = args.graphs?.split(",") ?? GRAPHS;
for (const name of graphs)
  if (!GRAPHS.includes(name))
    throw new Error(`--graphs: no network ${name}; use some of ${GRAPHS.join(", ")}`);
const capMs = Number(args.cap) * 1000;
const seed = orderSeed(args["order-seed"]);
const placesDir = resolve(args.places!);
const fixed = lib === "echarts" && args.fixed;
const output = resolve(
  args.out ??
    join(
      ROOT,
      "..",
      "tmp",
      "benchmarks",
      `networks-${lib}${args["gpu-wait"] ? "-gpu-wait" : ""}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
    ),
);
mkdirSync(dirname(output), { recursive: true });

// The page and the library's adapter, one bundle per library (no page loads two).
const directory = mkdtempSync(join(dirname(output), "networks-build-"));
await build({
  stdin: {
    contents: `import "../page/input.ts";\nimport { installNetworkPage } from "./page.ts";\nimport { library } from "./${lib}.ts";\ninstallNetworkPage(library);\n`,
    resolveDir: import.meta.dirname,
    sourcefile: "entry.ts",
    loader: "ts",
  },
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  outfile: join(directory, "page.js"),
  alias: HERCEG_ALIAS,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});
const script = readFileSync(join(directory, "page.js"));
const server = createServer((request, response) => {
  response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  response.setHeader("Cache-Control", "no-store");
  if (request.url === "/page.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(script);
    return;
  }
  response.setHeader("Content-Type", "text/html");
  response.end(
    '<!doctype html><body style="margin:0;font:14px sans-serif"><script type="module" src="/page.js"></script></body>',
  );
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
if (!address || typeof address === "string") throw new Error("networks: the server has no port");
const origin = `http://127.0.0.1:${address.port}`;

const browser: Browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [...LATENCY_ARGS, scaleFactorArg(DPR)],
});

interface Aim {
  seq: number;
  x: number;
  y: number;
  node: number;
}

/** A fresh page of the library, with the bindings the page reports through. */
async function open() {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  if (args["gpu-wait"])
    await page.addInitScript(() => {
      window.networksGpuWait = true;
    });
  const state = { aim: undefined as Aim | undefined, settledAt: undefined as number | undefined };
  await page.exposeBinding("networkAim", (_source, aim: Aim) => {
    state.aim = aim;
  });
  await page.exposeBinding("networkSettled", (_source, at: number) => {
    state.settledAt = at;
  });
  await page.goto(origin);
  await page.waitForFunction(() => window.networks !== undefined);
  const cdp = await context.newCDPSession(page);
  const driver = await driverFor(page, "chrome", cdp);
  return {
    page,
    cdp,
    driver,
    state,
    errors,
    close: () => context.close(),
  };
}
type Opened = Awaited<ReturnType<typeof open>>;

const sizeOf = (name: string) => Number(name.split("-")[1]);
const densityOf = (name: string) => name.split("-")[0] as "sparse" | "dense";

interface Places {
  x: number[];
  y: number[];
  style: NetworkStyle;
}
const placesFile = (name: string) => join(placesDir, `${name}.json`);
function places(name: string): Places {
  try {
    return JSON.parse(readFileSync(placesFile(name), "utf8"));
  } catch {
    throw new Error(
      `networks: no places of ${name} in ${placesDir}; run --lib herceg --phases layout first`,
    );
  }
}

async function make(p: Opened, name: string) {
  return p.page.evaluate(([density, nodes, s]) => window.networks.make(density, nodes, s), [
    densityOf(name),
    sizeOf(name),
    FIXTURE_SEED,
  ] as const);
}

/** The options a chart of `name` mounts with: ECharts takes Herceg's style, and its places when fixed. */
function startOptions(name: string, runSeed: number, more: { inputs?: boolean; aim?: boolean }) {
  if (lib === "herceg") return { seed: runSeed, ...more };
  const placed = places(name);
  return { seed: runSeed, ...more, style: placed.style, ...(fixed && { fixed: placed }) };
}

/** The screenshot check: isolated nodes' centers show their fill where the library says it drew them. */
async function pixelCheck(p: Opened, fill: string) {
  const shot = (await p.page.screenshot({ scale: "css" })).toString("base64");
  const { tested, filled } = await p.page.evaluate(
    ([image, color]) => window.networks.pixels(image, color),
    [shot, fill] as const,
  );
  if (tested < 10 || filled / tested < 0.8)
    throw new Error(`networks: the screenshot shows ${filled} of ${tested} isolated nodes drawn`);
  return { tested, filled };
}

async function layoutRun(name: string, run: number) {
  const p = await open();
  try {
    const graph = await make(p, name);
    const starts = [];
    for (const start of ["cold", "warm"] as const) {
      const { mounted } = await p.page.evaluate(
        (options) => window.networks.start(options),
        startOptions(name, run + 1, {}),
      );
      await p.page.evaluate(() => window.networks.settled());
      let pixels: { tested: number; filled: number } | undefined;
      if (start === "cold" && run === 0) {
        const placed =
          lib === "herceg" ? await p.page.evaluate(() => window.networks.placed()) : undefined;
        if (placed) {
          mkdirSync(placesDir, { recursive: true });
          writeFileSync(placesFile(name), JSON.stringify(placed));
        }
        pixels = await pixelCheck(p, placed?.style.fill ?? places(name).style.fill);
      }
      const trace = await p.page.evaluate(() => window.networks.stop());
      await p.page.evaluate(() => window.networks.destroy());
      starts.push({ start, mounted, ...trace, ...(pixels && { pixels }) });
    }
    if (p.errors.length) throw new Error(`networks: page errors: ${p.errors.join("; ")}`);
    return { graph, starts };
  } finally {
    await p.close();
  }
}

/** The runner's own clock for input: seeded intervals, uniform in [60, 140) ms. */
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function inputRun(name: string, run: number, kind: "hover" | "pan") {
  const p = await open();
  const next = seeded(seed ^ (run * 7919 + (kind === "pan" ? 1 : 0)));
  const interval = () => 60 + next() * 80;
  const counts = { scheduled: 0, sent: 0, rejected: 0, noTarget: 0, drags: 0 };
  try {
    const graph = await make(p, name);
    const started = Date.now();
    const { mounted } = await p.page.evaluate(
      (options) => window.networks.start(options),
      startOptions(name, run + 1, { inputs: true, aim: kind === "hover" }),
    );
    const live = () => p.state.settledAt === undefined && Date.now() - started < capMs;
    if (kind === "hover") {
      let used = -1;
      while (live()) {
        await pause(interval());
        if (!live()) break;
        counts.scheduled++;
        const aim = p.state.aim;
        if (!aim || aim.seq === used) {
          counts.noTarget++;
          continue;
        }
        used = aim.seq;
        if (p.driver.send({ type: "move", x: aim.x, y: aim.y })) counts.sent++;
        else counts.rejected++;
      }
    } else {
      let direction = 1;
      while (live()) {
        // A press clear of nodes, where the page's last frame drew them (untimed).
        const at = await p.page.evaluate(() => window.networks.emptyPoint());
        if (!at) {
          await pause(interval());
          continue;
        }
        await p.driver.step({ type: "press", x: at.x, y: at.y });
        counts.drags++;
        for (let k = 1; k <= 10 && live(); k++) {
          await pause(interval());
          if (!live()) break;
          counts.scheduled++;
          const move = {
            type: "move" as const,
            x: at.x + direction * 20 * k,
            y: at.y + direction * 6 * k,
          };
          if (p.driver.send(move)) counts.sent++;
          else counts.rejected++;
        }
        await p.driver.drain();
        await p.driver.step({
          type: "release",
          x: at.x + direction * 200,
          y: at.y + direction * 60,
        });
        direction = -direction;
        await pause(interval());
      }
    }
    await p.driver.drain();
    await p.page.evaluate(() => window.networks.drain());
    const capped = p.state.settledAt === undefined;
    const trace = await p.page.evaluate(() => window.networks.stop());
    if (p.errors.length) throw new Error(`networks: page errors: ${p.errors.join("; ")}`);
    return { graph, mounted, capped, counts, ...trace };
  } finally {
    await p.close();
  }
}

async function settledRun(name: string, run: number) {
  const p = await open();
  const next = seeded(seed ^ (run * 104729 + 3));
  try {
    const graph = await make(p, name);
    await p.page.evaluate(
      (options) => window.networks.start(options),
      startOptions(name, run + 1, { inputs: true }),
    );
    await p.page.evaluate(() => window.networks.settled());
    const wrong = await p.page.evaluate(() => window.networks.check());
    if (wrong) throw new Error(`networks: ${lib}'s drawing reads wrong: ${wrong}`);
    const fill =
      lib === "herceg"
        ? (await p.page.evaluate(() => window.networks.placed())).style.fill
        : places(name).style.fill;
    const pixels = await pixelCheck(p, fill);
    // A chart of fixed places draws each node where Herceg drew it.
    const off = fixed
      ? await p.page.evaluate((placed) => window.networks.offFrom(placed), places(name))
      : undefined;
    if (off !== undefined && off > 1)
      throw new Error(`networks: ${lib} draws nodes up to ${off} px from Herceg's places`);
    const room = await p.page.evaluate(() => window.networks.room());
    const modifiers = await p.page.evaluate(() => window.networks.zoomModifiers());
    const outcomes: unknown[] = [];
    const settle = () => pause(20 + next() * 40);
    // Four drags of ten moves, each sent once the last was shown.
    for (let drag = 0; drag < 4; drag++) {
      const at = await p.page.evaluate(() => window.networks.emptyPoint());
      if (!at) throw new Error("networks: no point clear of nodes to press");
      const direction = drag % 2 ? -1 : 1;
      await p.driver.step({ type: "press", x: at.x, y: at.y });
      for (let k = 1; k <= 10; k++) {
        await settle();
        await p.driver.step({
          type: "move",
          x: at.x + direction * 20 * k,
          y: at.y + direction * 6 * k,
        });
        outcomes.push(await p.page.evaluate(() => window.networks.outcome()));
      }
      await p.driver.step({ type: "release", x: at.x + direction * 200, y: at.y + direction * 60 });
      await settle();
    }
    // Ten wheel turns at a point of the room, in and out in turn.
    const point = {
      x: Math.round(room.x + room.width * 0.4),
      y: Math.round(room.y + room.height * 0.45),
    };
    for (let turn = 0; turn < 10; turn++) {
      await settle();
      await p.driver.step({
        type: "wheel",
        ...point,
        deltaX: 0,
        deltaY: turn % 2 ? 100 : -100,
        ...(modifiers.length && { modifiers }),
      });
      outcomes.push(await p.page.evaluate(() => window.networks.outcome()));
    }
    const flood = await floodRun(p);
    const trace = await p.page.evaluate(() => window.networks.stop());
    if (p.errors.length) throw new Error(`networks: page errors: ${p.errors.join("; ")}`);
    const drawn = trace.frames.filter((f) => f.drew && f.shown > flood.from && f.shown <= flood.to);
    const intervals = drawn.slice(1).map((f, i) => f.shown - drawn[i]!.shown);
    return {
      graph,
      pixels,
      flood: {
        seconds: (flood.to - flood.from) / 1000,
        moves: flood.moves,
        redraws: drawn.length,
        perSecond: drawn.length / ((flood.to - flood.from) / 1000),
        interval: summarize(intervals),
      },
      ...(off !== undefined && { offFromHerceg: off }),
      // The sequenced inputs only: the flood's count in `flood`.
      outcomes: trace.outcomes.filter((o) => o.at < flood.from),
      longTasks: trace.longTasks.filter((t) => t.at < flood.from),
      sequenced: outcomes.length,
      renderer: trace.renderer,
    };
  } finally {
    await p.close();
  }
}

/** Drags with a move every 4 ms for two seconds, back and forth, not waiting for frames; the page's clock at its ends. */
async function floodRun(p: Opened) {
  const at = await p.page.evaluate(() => window.networks.emptyPoint());
  if (!at) throw new Error("networks: no point clear of nodes to press");
  await p.driver.step({ type: "press", x: at.x, y: at.y });
  const from = await p.page.evaluate(() => window.networks.clock());
  const end = Date.now() + 2000;
  let moves = 0;
  while (Date.now() < end) {
    const k = moves % 80;
    const offset = k < 40 ? k : 80 - k;
    if (p.driver.send({ type: "move", x: at.x + offset * 5, y: at.y + offset * 2 }, 2)) moves++;
    await pause(4);
  }
  await p.driver.drain();
  const to = await p.page.evaluate(() => window.networks.clock());
  await p.driver.step({ type: "release", x: at.x, y: at.y });
  await p.page.evaluate(() => window.networks.drain());
  return { from, to, moves };
}

async function memoryRun(name: string, run: number) {
  const p = await open();
  try {
    const base = await heapBytes(p.cdp);
    const graph = await make(p, name);
    const data = await heapBytes(p.cdp);
    const dataBytes = await p.page.evaluate(() => window.networks.dataBytes());
    await p.page.evaluate(
      (options) => window.networks.start(options),
      startOptions(name, run + 1, {}),
    );
    await p.page.evaluate(() => window.networks.settled());
    const { renderer } = await p.page.evaluate(() => window.networks.stop());
    await pause(500);
    const settled = await heapBytes(p.cdp);
    const gpuBytes = await p.page.evaluate(() => window.networks.gpuBytes());
    // The first picks: on a node, and off every node (which builds the link grid too).
    const node = await p.page.evaluate(() => window.networks.nodeCenter(7));
    const at = await p.page.evaluate(() => window.networks.emptyPoint(6, true));
    if (!at || at.clearance < 1)
      throw new Error(`networks: no point off every node to pick (${at?.clearance} px clear)`);
    await p.driver.step({ type: "move", ...node });
    await p.driver.step({ type: "move", x: at.x, y: at.y });
    await p.page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await pause(500);
    const picked = await heapBytes(p.cdp);
    await p.page.evaluate(() => window.networks.destroy());
    await pause(500);
    const destroyed = await heapBytes(p.cdp);
    return {
      graph,
      dataBytes,
      offNodeClearance: at.clearance,
      sourceBytes: data.total - base.total,
      settledBytes: settled.total - data.total,
      settledBacking: settled.backing - data.backing,
      pickedBytes: picked.total - settled.total,
      leakedBytes: destroyed.total - data.total,
      renderer,
      ...(gpuBytes && { gpuBytes }),
      heaps: { base, data, settled, picked, destroyed },
    };
  } finally {
    await p.close();
  }
}

/** The summary of `values`, or undefined for none. */
const summarize = (values: number[]) => (values.length ? summarizeAll(values) : undefined);

// What each run's records come to.
type Shown = Extract<Outcome, { kind: "shown" }> & Traced;
const shownOf = (outcomes: Traced[], type: string) =>
  outcomes.filter((o): o is Shown => o.type === type && o.kind === "shown");

/** Per attempt of `type`, its latency, or Infinity for one no frame showed (superseded, lost, timed out). */
const latenciesOf = (outcomes: Traced[], type: string) =>
  outcomes.filter((o) => o.type === type).map((o) => (o.kind === "shown" ? o.latency : Infinity));

/**
 * The interpolated quantile `q` of `values` (as stats.ts takes it), or
 * undefined where it reaches an attempt no frame showed: its true value is
 * unknown, so it is unmeasured rather than shown-only.
 */
function quantileOf(values: number[], q: number): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const [lower, upper] = [sorted[Math.floor(position)]!, sorted[Math.ceil(position)]!];
  if (!Number.isFinite(upper)) return undefined;
  return lower + (upper - lower) * (position - Math.floor(position));
}

/**
 * What a phase's inputs of `type` came to. Outcomes are per arrival: each
 * input the page received. `notArrived` (per run) counts inputs sent that
 * never arrived, which the browser coalesced into a later move while the
 * page was busy; they count as unresolved in `latencyP95` and `ofSent`.
 */
function outcomeSummary(runs: { outcomes: Traced[]; notArrived?: number }[], type: string) {
  const all = runs.flatMap((r) => r.outcomes.filter((o) => o.type === type));
  const notArrived = runs.reduce((sum, r) => sum + (r.notArrived ?? 0), 0);
  const unresolved = (r: { outcomes: Traced[]; notArrived?: number }) => [
    ...latenciesOf(r.outcomes, type),
    ...Array<number>(r.notArrived ?? 0).fill(Infinity),
  ];
  const shown = runs.flatMap((r) => shownOf(r.outcomes, type));
  const kinds: Record<string, number> = {};
  for (const o of all) kinds[o.kind] = (kinds[o.kind] ?? 0) + 1;
  const stale = all.filter((o) => o.kind === "lost" && o.stale).length;
  const timeouts = all.filter((o) => o.kind === "timeout");
  const resolved = all.filter((o) => o.kind === "shown" || o.kind === "timeout").length;
  const within = shown.filter((o) => o.latency <= 100).length;
  return {
    /** Inputs that arrived; and those sent that never did (coalesced). */
    attempts: all.length,
    notArrived,
    outcomes: kinds,
    staleLost: stale,
    /** Lost moves not stale: the time to the frame that rightly showed no node. */
    lostAfter: summarize(all.flatMap((o) => (o.kind === "lost" && !o.stale ? [o.after] : []))),
    /**
     * Of every input sent, one no frame showed (superseded, lost, timed
     * out) or that never arrived counting as slower than any: undefined
     * where those reach it.
     */
    latencyP95: quantileOf(runs.flatMap(unresolved), 0.95),
    latencyP95Interval: runInterval(runs.map(unresolved), 0.95),
    /** Of the attempts a frame showed only. */
    shownLatency: summarize(shown.map((o) => o.latency)),
    shownFromArrival: summarize(shown.map((o) => o.fromArrival)),
    shownFrameWork: summarize(shown.map((o) => o.frame.work + o.handling)),
    shownP95Interval: runInterval(
      runs.map((r) => shownOf(r.outcomes, type).map((o) => o.latency)),
      0.95,
    ),
    /** Shown within 100 ms: of the moves shown or timed out (lost, superseded, and coalesced moves aside), and of all sent. */
    within100: {
      ofResolved: resolved ? within / resolved : undefined,
      ofSent: all.length + notArrived ? within / (all.length + notArrived) : undefined,
    },
    timeoutLast: timeouts.slice(0, 3).map((o) => (o as { last: string }).last),
  };
}

/**
 * A 95% interval of a quantile of pooled samples, resampling whole runs
 * (seeded); a bound is null where it reaches an attempt no frame showed.
 */
function runInterval(perRun: number[][], q: number) {
  const runs = perRun.filter((r) => r.length > 0);
  if (runs.length < 2) return undefined;
  const next = seeded(12345);
  const values: number[] = [];
  for (let i = 0; i < 1000; i++) {
    const pooled: number[] = [];
    for (let k = 0; k < runs.length; k++) pooled.push(...runs[Math.floor(next() * runs.length)]!);
    values.push(quantileOf(pooled, q) ?? Infinity);
  }
  values.sort((a, b) => a - b);
  const bound = (value: number) => (Number.isFinite(value) ? value : null);
  return [bound(values[25]!), bound(values[974]!)] as const;
}

/** A layout run's record of one start, cold or warm. */
interface LayoutStart {
  start: "cold" | "warm";
  mounted: number;
  firstNodes: number;
  settledAt: number;
  frames: FrameRecord[];
  longTasks: LongTask[];
}

/** A run's frames through its layout's end (validation and stopping after it aside). */
const laidOutFrames = (frames: FrameRecord[], settledAt: number | undefined) =>
  settledAt === undefined ? frames : frames.filter((f) => f.shown <= settledAt);

function frameSummary(frames: FrameRecord[]) {
  return {
    count: frames.length,
    drawn: frames.filter((f) => f.drew).length,
    work: summarize(frames.map((f) => f.work)),
    busy: frames.reduce((sum, f) => sum + f.work, 0),
  };
}

const results: Record<string, unknown>[] = [];
const environment = {
  ...machine(),
  browser: `Chrome ${browser.version()} (headless)`,
  viewport: VIEWPORT,
  dpr: DPR,
  chart: { width: 1200, height: 900 },
  library: lib === "herceg" ? packageVersion("herceg") : `echarts ${packageVersion("echarts")}`,
};
const planned = schedule(
  seed,
  phases.flatMap((phase) => graphs.map((graph) => ({ phase, graph }))),
  ({ phase, graph }) =>
    Array.from(
      { length: args.runs ? Number(args.runs) : RUNS[phase][sizeOf(graph)]! },
      (_, i) => i,
    ),
);
function write(done: boolean) {
  const byBlock = new Map<string, Record<string, unknown>[]>();
  for (const r of results) {
    const key = `${r.phase} ${r.graph}`;
    byBlock.set(key, [...(byBlock.get(key) ?? []), r]);
  }
  const summaries: Record<string, unknown> = {};
  for (const [key, runs] of byBlock) {
    const [phase] = key.split(" ");
    const records = runs.map((r) => r.record as Record<string, unknown>);
    if (phase === "layout") {
      summaries[key] = Object.fromEntries(
        (["cold", "warm"] as const).map((start) => {
          const of = records.map(
            (r) => (r.starts as LayoutStart[]).find((s) => s.start === start)!,
          );
          // Frames and long tasks through the layout's end: the screenshot check and stopping come after.
          const frames = of.map((s) => laidOutFrames(s.frames, s.settledAt));
          return [
            start,
            {
              runs: of.length,
              firstNodes: summarize(of.map((s) => s.firstNodes)),
              settle: summarize(of.map((s) => s.settledAt)),
              mounted: summarize(of.map((s) => s.mounted)),
              frames: summarize(frames.map((f) => f.length)),
              drawnFrames: summarize(frames.map((f) => f.filter((frame) => frame.drew).length)),
              frameWork: summarize(frames.flat().map((f) => f.work)),
              longestFrame: summarize(frames.map((f) => Math.max(...f.map((frame) => frame.work)))),
              longestTask: summarize(
                of.map((s) =>
                  Math.max(
                    0,
                    ...s.longTasks.filter((t) => t.at <= s.settledAt).map((t) => t.duration),
                  ),
                ),
              ),
            },
          ];
        }),
      );
    } else if (phase === "hover" || phase === "pan") {
      const raw = records as unknown as {
        outcomes: Traced[];
        frames: FrameRecord[];
        settledAt?: number;
        firstShown?: number;
        capped: boolean;
        counts: Record<string, number>;
        held: Record<string, number>;
      }[];
      // While laying out: the inputs made before the layout's end (each with its outcome,
      // shown before or after it) and the frames through it.
      const type = phase === "hover" ? "hover" : "pan";
      const typed = raw.map((r) => ({
        ...r,
        outcomes: r.outcomes.filter((o) => r.settledAt === undefined || o.at <= r.settledAt),
        frames: laidOutFrames(r.frames, r.settledAt),
        // Every input was sent while the layout ran (`live()`); some arrived after it ended.
        notArrived: Math.max(0, r.counts.sent! - r.outcomes.filter((o) => o.type === type).length),
      }));
      summaries[key] = {
        runs: typed.length,
        afterSettling: raw.reduce(
          (sum, r, i) => sum + r.outcomes.length - typed[i]!.outcomes.length,
          0,
        ),
        capped: typed.filter((r) => r.capped).length,
        inputs: outcomeSummary(typed, type),
        settleWithInput: summarize(
          typed.filter((r) => r.settledAt !== undefined).map((r) => r.settledAt!),
        ),
        firstShown: summarize(
          typed.filter((r) => r.firstShown !== undefined).map((r) => r.firstShown!),
        ),
        frames: frameSummary(typed.flatMap((r) => r.frames)),
        held: typed.reduce(
          (sum, r) => ({
            frames: sum.frames + r.held.frames!,
            wrong: sum.wrong + r.held.wrong!,
            wrongAfterDraw: sum.wrongAfterDraw + r.held.wrongAfterDraw!,
          }),
          { frames: 0, wrong: 0, wrongAfterDraw: 0 },
        ),
        counts: typed.reduce<Record<string, number>>((sum, r) => {
          for (const [k, v] of Object.entries(r.counts)) sum[k] = (sum[k] ?? 0) + v;
          return sum;
        }, {}),
      };
    } else if (phase === "settled") {
      const typed = records as unknown as { outcomes: Traced[] }[];
      const share = (type: string) => {
        const shown = typed.flatMap((r) => shownOf(r.outcomes, type));
        const work = shown.map((o) => o.frame.work + o.handling);
        const slow = shown.filter((o) => o.frame.work + o.handling > 16);
        return {
          ...outcomeSummary(typed, type),
          paint: summarize(shown.map((o) => o.frame.paint)),
          scene: summarize(shown.map((o) => o.frame.scene)),
          ...(args["gpu-wait"] && { gpu: summarize(shown.map((o) => o.frame.gpu ?? 0)) }),
          renderers: [...new Set(typed.map((r) => (r as { renderer?: string }).renderer))],
          paintShare: summarize(shown.map((o, i) => o.frame.paint / work[i]!)),
          slowFrames: slow.length,
          paintShareOfSlow: summarize(slow.map((o) => o.frame.paint / (o.frame.work + o.handling))),
          workP95Interval: runInterval(
            typed.map((r) => shownOf(r.outcomes, type).map((o) => o.frame.work + o.handling)),
            0.95,
          ),
        };
      };
      const floods = records as unknown as { flood: { perSecond: number } }[];
      summaries[key] = {
        runs: typed.length,
        pan: share("pan"),
        zoom: share("zoom"),
        floodRedrawsPerSecond: summarize(floods.map((r) => r.flood.perSecond)),
      };
    } else if (phase === "memory") {
      const typed = records as unknown as Record<string, number>[];
      summaries[key] = Object.fromEntries(
        [
          "dataBytes",
          "sourceBytes",
          "settledBytes",
          "settledBacking",
          "pickedBytes",
          "leakedBytes",
        ].map((k) => [k, summarize(typed.map((r) => r[k]!))]),
      );
    }
  }
  writeFileSync(
    output,
    `${JSON.stringify(
      {
        schema: 1,
        suite: "networks",
        library: lib,
        mode:
          lib === "echarts"
            ? fixed
              ? "fixed places (layout none)"
              : "live force layout"
            : "force layout",
        // Frames the GPU painter draws wait for the GPU to finish (see the top of the file).
        gpuWait: args["gpu-wait"],
        complete: done,
        date: new Date().toISOString(),
        commit: commit(),
        environment,
        method:
          "Chrome headless, frame rate limit and vsync off, DPR 2, a 1200 x 900 CSS px chart, a fresh page per run. Input is trusted (the DevTools Protocol's Input domain); times run from the event's time stamp (set when the browser made the event, so a move that waits behind layout work waits inside them) to the end of the first frame whose pre-paint check passes; fromArrival from its arrival in the page's first listener. Hover: the readout names the node under the pointer by the library's own rule (the topmost circle holding it, else for Herceg the nearest edge within 4 px) at that frame's drawn places; lost: no node under the pointer at a frame's places before any frame showed one. Pan: the drawn view's middle moved by the drag, within half a pixel. Zoom: the point under the pointer stays within half a pixel, both axes scale alike by at least 2% the way asked. Frame work: from the frame's start (its time stamp, or the last frame's check) to its pre-paint check, plus the event's handling before the frame began. Outcomes are per arrival; latencyP95 counts every input sent, one no frame showed (superseded, lost, timed out) or that never arrived (coalesced by the browser into a later move) as slower than any, and is undefined where those reach it; the shown* summaries are of shown attempts only. Pan checks allow one axis's scale to change only while the layout runs. Hover and pan rows count the inputs made before the layout's end and the frames through it; layout rows the frames through it. Herceg's drawn nodes and view come from the measured mark's last draw, taken at its render event; painting is timed in its Canvas painters. ECharts' come from its view system and getItemLayout at its rendered event. The flood counts redraws handed to the browser, not frames the GPU finished or the screen showed. With gpuWait, each frame the GPU painter draws then waits until the GPU has finished its commands (frame.gpu), which changes frame times.",
        order: {
          seed,
          planned: planned.map(({ block, member }) => [block.phase, block.graph, member]),
        },
        summaries,
        runs: results,
      },
      null,
      1,
    )}\n`,
  );
}

try {
  for (const { block, member: run } of planned) {
    const { phase, graph } = block;
    const load = loadavg();
    const began = Date.now();
    const record =
      phase === "layout"
        ? await layoutRun(graph, run)
        : phase === "hover" || phase === "pan"
          ? await inputRun(graph, run, phase)
          : phase === "settled"
            ? await settledRun(graph, run)
            : await memoryRun(graph, run);
    results.push({ phase, graph, run, load, seconds: (Date.now() - began) / 1000, record });
    write(false);
    console.log(
      `${lib} ${phase} ${graph} run ${run}: ${((Date.now() - began) / 1000).toFixed(1)} s, load ${load.map((l) => l.toFixed(1)).join(" ")}`,
    );
  }
  write(true);
  console.log(`Wrote ${output}`);
} finally {
  await browser.close();
  server.close();
  rmSync(directory, { recursive: true, force: true });
}
