// How a page's result is recorded, for every runner of the chart suite
// (run.ts, device/run.ts): its status, a mount that failed, and the
// readings of extra passes joined to the main run's.

import type { Mounted, PageResult } from "../page/harness.ts";

/**
 * A row's status: measured; unsupported (the library has no such chart or
 * path); incorrect (no frame showed what was asked, so nothing is timed);
 * error (the page, the browser, or the driver failed).
 */
export type Status = "measured" | "unsupported" | "incorrect" | "error";

export function statusOf(result: PageResult): Status {
  if (result.supported) return "measured";
  if (result.incorrect || /^incorrect\b/i.test(result.reason ?? "")) return "incorrect";
  if (result.reason?.startsWith("error")) return "error";
  return "unsupported";
}

/** The result of a scenario whose charts did not mount: unsupported, or incorrect. */
export function notMounted(mounted: Mounted): PageResult {
  return {
    supported: false,
    ...(mounted.incorrect && { incorrect: true }),
    ...(mounted.reason !== undefined && { reason: mounted.reason }),
    metrics: {},
  };
}

/**
 * The main result with the readings of the extra passes run after it (each
 * in a page of its own; the list ends at the first that did not measure),
 * all of them or none: a pass found incorrect makes the row incorrect, with
 * no readings at all; one that failed otherwise leaves the main result as
 * it was, with its reason as the full-cost reason.
 */
export function withPasses(
  main: PageResult,
  passes: PageResult[],
): { result: PageResult; fullCostReason?: string } {
  const gathered: Record<string, PageResult["metrics"][string]> = {};
  for (const pass of passes) {
    if (statusOf(pass) === "incorrect") return { result: { ...pass, metrics: {} } };
    if (!pass.supported)
      return { result: main, fullCostReason: pass.reason ?? "error: the pass failed" };
    for (const [name, metric] of Object.entries(pass.metrics)) {
      const kept = gathered[name];
      if (kept) kept.samples.push(...metric.samples);
      else gathered[name] = { ...metric, samples: [...metric.samples] };
    }
  }
  const metrics = { ...main.metrics };
  for (const [name, metric] of Object.entries(gathered)) {
    const kept = metrics[name];
    metrics[name] = kept ? { ...kept, samples: [...kept.samples, ...metric.samples] } : metric;
  }
  return { result: { ...main, metrics } };
}

/** How many WebGL contexts the page of `run` created, where the runner counts them. */
const contextsOf = (run: PageResult) => run.metrics.webglContexts?.samples[0];

/**
 * An extra pass as it stands beside its main run: an error where its page
 * created another number of WebGL contexts (one failed to start, say), as
 * it did not wait for the drawing the main run did.
 */
export function besideMain(extra: PageResult, main: PageResult): PageResult {
  if (!extra.supported || contextsOf(extra) === contextsOf(main)) return extra;
  return {
    supported: false,
    reason: `error: the WebGL-done run created ${contextsOf(extra)} WebGL contexts, the main run ${contextsOf(main)}`,
    metrics: {},
  };
}

/** What a row has taken so far, over the rounds it is timed in. */
export interface Taken {
  /** Each round's main run; or the check before them, where that failed. */
  main: PageResult[];
  /** The extra passes after each main run, up to the first that did not measure. */
  extras: PageResult[];
}

/**
 * Why main runs make no row: the first that was not measured, or an error
 * where their pages created different numbers of WebGL contexts, so that
 * some drew in another way and their timings are not of one thing.
 */
function mainFailure(main: PageResult[]): PageResult | undefined {
  const failed = main.find((run) => !run.supported);
  if (failed) return { ...failed, metrics: {} };
  const contexts = main.map(contextsOf);
  if (new Set(contexts).size <= 1) return undefined;
  return {
    supported: false,
    reason: `error: inconsistent rounds: their main runs created ${contexts.join(", ")} WebGL contexts`,
    metrics: {},
  };
}

/**
 * Whether a row has failed, so that no later round times it: its check or a
 * main run was not measured, the main runs are inconsistent (`mainFailure`),
 * or an extra pass was incorrect. An extra pass that failed otherwise leaves
 * the main runs to go on without it.
 */
export function rowFailed({ main, extras }: Taken): boolean {
  return mainFailure(main) !== undefined || extras.some((pass) => statusOf(pass) === "incorrect");
}

/**
 * A row's result from its rounds: the main runs' samples in the order taken,
 * with the extra passes' (`withPasses`). Where the check or the main runs
 * failed (`mainFailure`), that is the row's result, with no readings, of
 * extra passes either.
 */
export function rowOf({ main, extras }: Taken): ReturnType<typeof withPasses> {
  const failure = mainFailure(main);
  if (failure) return { result: failure };
  const [first, ...rest] = main;
  return withPasses(withPasses(first!, rest).result, extras);
}

interface LoadRun {
  complete: boolean;
  scenarios: Record<string, { load?: boolean }>;
  libraries: object;
  results: { scenario: string; library: string }[];
}

/** A startup-only rerun may replace a full suite's table only if it covers every cell. */
export function coversLoads(run: LoadRun, suite: LoadRun): boolean {
  if (!run.complete) return false;
  const ids = Object.keys(suite.scenarios).filter((id) => suite.scenarios[id]?.load);
  const libraries = Object.keys(suite.libraries);
  return (
    ids.length > 0 &&
    libraries.length > 0 &&
    ids.every(
      (id) =>
        run.scenarios[id]?.load &&
        libraries.every(
          (library) =>
            Object.hasOwn(run.libraries, library) &&
            run.results.some((row) => row.scenario === id && row.library === library),
        ),
    )
  );
}
