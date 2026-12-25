// What the harness itself adds to a hover row, per library: in one page,
// moves alternate between the suite's verified timing and a bare one, the
// end of the first frame after the move arrived with nothing read or
// checked (`PointerOptions.bare`), in a shuffled order within each pair of
// neighbouring targets. Alternating within a page meets both timings with
// the machine in the same states (an idle CPU's clocks change in stretches
// of moves; see "What the harness costs" in benchmarks/README.md). The
// verified minus the bare time of each pair is the harness's overhead:
// reading each frame before it paints and the observer that gets that
// callback. A row in which the check refused a frame, or a frame went
// unobserved, is inconclusive: its verified moves ran on to frames the
// library drew later, which the bare ones never wait for.
//
//   npm run bench:overhead -- [--lib herceg,uplot] [--scenario hover-line-medium]
//                             [--pairs 40] [--out results/overhead.json] [--headless]

import { writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import type { PointerResult } from "../page/harness.ts";
import { SCENARIOS } from "../scenarios/index.ts";
import { buildPage, serve } from "./build.ts";
import { LATENCY_ARGS, scaleFactorArg } from "./chrome.ts";
import { COMPARED, commit, machine } from "./environment.ts";
import { DEVICE_SCALE_FACTOR, HOVER_SPACING_MS, hoverOnce, LOCALE, VIEWPORT } from "./hover.ts";
import { driverFor } from "./input.ts";
import { orderSeed, schedule, seeded } from "./order.ts";

const { values: args } = parseArgs({
  options: {
    lib: { type: "string" },
    scenario: {
      type: "string",
      default: "hover-line-medium,hover-line-large,hover-scatter-medium",
    },
    pairs: { type: "string", default: "40" },
    out: { type: "string" },
    headless: { type: "boolean", default: false },
    "order-seed": { type: "string" },
  },
});

const libraries = args.lib ? args.lib.split(",") : COMPARED;
const pairs = Number(args.pairs);
const WARMUP_PAIRS = 5;
const seed = orderSeed(args["order-seed"]);
const HOVERS = SCENARIOS.filter((s) => s.operation === "hover").map((s) => s.id);
const scenarios = args.scenario!.split(",").map((id) => {
  const s = SCENARIOS.find((scenario) => scenario.id === id);
  if (s?.operation !== "hover")
    throw new Error(`--scenario: ${id} is not a hover scenario; name one of ${HOVERS.join(", ")}`);
  return s;
});

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return n === 0 ? Number.NaN : n % 2 ? sorted[n >> 1]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
};
const quartiles = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  return [at(0.25), at(0.75)] as const;
};

interface Row {
  scenario: string;
  library: string;
  status: "measured" | "inconclusive" | "unsupported" | "incorrect";
  reason?: string;
  /** Per pair, in the order run. */
  bare?: number[];
  verified?: number[];
  /** ms each verified move spent reading frames before they painted. */
  checkTime?: number[];
  rejectedFrames?: number;
  unobservedFrames?: number;
  /** Verified minus bare, per pair: median and quartiles, ms. */
  overhead?: { median: number; q1: number; q3: number };
  load: number[];
}

async function main() {
  for (const library of libraries) await buildPage(library);
  const pages = await serve();
  const browser = await chromium.launch({
    channel: "chrome",
    headless: args.headless,
    args: [...LATENCY_ARGS, scaleFactorArg(DEVICE_SCALE_FACTOR)],
  });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE_FACTOR,
    locale: LOCALE,
  });
  const rows: Row[] = [];
  // Which of each pair goes first, from a generator of its own.
  const first = seeded(seed + 1);
  for (const { block: s, member: library } of schedule(seed, scenarios, () => libraries)) {
    const page = await context.newPage();
    await page.goto(`${pages.origin}/${library}.html`);
    await page.waitForFunction(() => window.bench !== undefined);
    const driver = await driverFor(page, "chrome", await context.newCDPSession(page));
    const row: Row = { scenario: s.id, library, status: "measured", load: loadavg() };
    rows.push(row);
    const mounted = await page.evaluate((scenario) => window.bench.mount(scenario), s);
    if (!mounted.supported) {
      Object.assign(row, { status: mounted.incorrect ? "incorrect" : "unsupported" });
      row.reason = mounted.reason;
      await page.close();
      continue;
    }
    const targets = await page.evaluate(
      ([scenario, count]) => window.bench.hoverTargets(scenario, count),
      [s, 2 * (WARMUP_PAIRS + pairs)] as const,
    );
    Object.assign(row, {
      bare: [],
      verified: [],
      checkTime: [],
      rejectedFrames: 0,
      unobservedFrames: 0,
    });
    for (let k = 0; k < WARMUP_PAIRS + pairs && row.status === "measured"; k++) {
      const moves = first() < 0.5 ? [true, false] : [false, true];
      const pair: Partial<
        Record<"bare" | "verified", Extract<PointerResult, { latency: number }>>
      > = {};
      for (const [j, bare] of moves.entries()) {
        await page.waitForTimeout(HOVER_SPACING_MS);
        const result = await hoverOnce(page, driver, targets[2 * k + j]!, { bare });
        if ("reason" in result) {
          Object.assign(row, { status: "incorrect", reason: result.reason });
          break;
        }
        pair[bare ? "bare" : "verified"] = result;
      }
      if (k < WARMUP_PAIRS || !pair.bare || !pair.verified) continue;
      row.bare!.push(pair.bare.latency);
      row.verified!.push(pair.verified.latency);
      row.checkTime!.push(pair.verified.checkTime);
      row.rejectedFrames! += pair.verified.rejected;
      row.unobservedFrames! += pair.verified.unobserved;
    }
    await page.evaluate(() => window.bench.unmount());
    await page.close();
    if (row.status === "measured" && row.rejectedFrames! + row.unobservedFrames! > 0)
      Object.assign(row, {
        status: "inconclusive",
        reason: `${row.rejectedFrames} frames refused, ${row.unobservedFrames} unobserved: verified moves waited for later frames`,
      });
    if (row.status !== "measured") {
      console.log(`${s.id} ${library}: ${row.status}: ${row.reason}`);
      continue;
    }
    const differences = row.verified!.map((v, i) => v - row.bare![i]!);
    const [q1, q3] = quartiles(differences);
    row.overhead = { median: median(differences), q1, q3 };
    console.log(
      `${s.id.padEnd(22)} ${library.padEnd(9)} bare ${median(row.bare!).toFixed(3)}  verified ${median(row.verified!).toFixed(3)}  overhead ${row.overhead.median.toFixed(3)} (${q1.toFixed(3)} to ${q3.toFixed(3)})  reading ${median(row.checkTime!).toFixed(3)}`,
    );
  }
  const version = browser.version();
  await browser.close();
  pages.close();
  if (args.out)
    writeFileSync(
      args.out,
      `${JSON.stringify({ date: new Date().toISOString(), commit: commit(), machine: machine(), browser: `chrome ${version}`, orderSeed: seed, pairs, warmupPairs: WARMUP_PAIRS, spacingMs: HOVER_SPACING_MS, rows }, null, 1)}\n`,
    );
}

await main();
