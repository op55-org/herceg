// `npm run test:browser`: the engine's, the adapters', and python/js's
// browser suites in the engines HERCEG_BROWSERS names (every engine when
// unset), each leaving its report for the contract check, and pages served
// under a strict style policy (test/style-policy), the examples of the
// documentation's first pages (test/docs, in Chrome only), then the
// benchmark harness's browser tests: its page checks and the ease-of-use
// samples, which run in Chrome only, when Chrome is named, and its trusted
// input and frame watch in each engine named. (The harness's unit tests run in Node, in
// `npm test`.) Each suite runs whether or not the ones before it passed, so
// a failure hides no other suite's results; the run fails if any suite did.

import { spawnSync } from "node:child_process";
import { root } from "../contracts/source.mjs";
import { chosenEngines } from "../contracts/suites.mjs";

// Each suite's name and command.
const suites = [
  ["herceg", "npm run test:browser -w herceg"],
  // Pages whose primary pointer is a finger, in browsers of their own: a run
  // apart, as it proves contracts of its own (scripts/contracts/suites.mjs).
  ["herceg by touch", "npm run test:touch -w herceg"],
  ["@herceg/react", "npm run test:browser -w @herceg/react"],
  ["@herceg/vue", "npm run test:browser -w @herceg/vue"],
  ["@herceg/svelte", "npm run test:browser -w @herceg/svelte"],
  [
    "python/js",
    "node scripts/contracts/run.mjs python-js -- vitest run --config python/js/vitest.config.ts",
  ],
  ["pages under a strict style policy", "vitest run --config test/style-policy/vitest.config.ts"],
];
const engines = chosenEngines(process.env.HERCEG_BROWSERS);
if (engines.includes("chromium"))
  suites.push([
    "examples of the documentation's first pages (chromium)",
    "vitest run --config test/docs/vitest.config.ts",
  ]);
const benchmarks = "vitest run --config benchmarks/vitest.config.ts";
if (engines.includes("chromium"))
  suites.push([
    "benchmark page checks and ease-of-use samples (chromium)",
    `${benchmarks} --project browser`,
  ]);
// The driver tests read HERCEG_BROWSERS themselves, as they launch each engine.
suites.push([
  `benchmark trusted input and frame watch (${engines.join(", ")})`,
  `${benchmarks} --project driver`,
]);

const failed = [];
for (const [name, line] of suites) {
  const [command, ...args] = line.split(" ");
  const { status, signal } = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (status !== 0) failed.push(`${name} (${signal ?? `exit code ${status}`})`);
}
if (failed.length > 0) {
  console.error(`test:browser: ${failed.join(", ")} failed`);
  process.exit(1);
}
