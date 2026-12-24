import { describe, expect, it } from "vitest";
import type { PageResult } from "../page/timed.ts";
import {
  besideMain,
  coversLoads,
  rowFailed,
  rowOf,
  statusOf,
  type Taken,
  withPasses,
} from "./results.ts";

const ms = (...samples: number[]) => ({ unit: "ms" as const, samples });
const measured = (metrics: PageResult["metrics"]): PageResult => ({ supported: true, metrics });

describe("rows with extra passes", () => {
  const main = () => measured({ timeToFrame: ms(10, 11), retainedBytes: ms(500) });

  it("joins every pass's readings to the main run's", () => {
    const { result, fullCostReason } = withPasses(main(), [
      measured({ retainedBytes: ms(510), firstRetainedBytes: ms(900) }),
      measured({ retainedBytes: ms(520), firstRetainedBytes: ms(910) }),
    ]);
    expect(fullCostReason).toBeUndefined();
    expect(result.metrics).toEqual({
      timeToFrame: ms(10, 11),
      retainedBytes: ms(500, 510, 520),
      firstRetainedBytes: ms(900, 910),
    });
  });

  it("makes the row incorrect, with no readings, when a later pass is incorrect", () => {
    const { result } = withPasses(main(), [
      measured({ firstRetainedBytes: ms(900) }),
      { supported: false, incorrect: true, reason: "incorrect: drew 3 items, not 4", metrics: {} },
    ]);
    expect(statusOf(result)).toBe("incorrect");
    expect(result.metrics).toEqual({});
  });

  it("keeps the main run's readings alone, with the reason, when a later pass errs", () => {
    const { result, fullCostReason } = withPasses(main(), [
      measured({ firstRetainedBytes: ms(900) }),
      { supported: false, reason: "error: the page crashed", metrics: {} },
    ]);
    expect(statusOf(result)).toBe("measured");
    // The pass that measured before the error is left out too: all or none.
    expect(result.metrics).toEqual(main().metrics);
    expect(fullCostReason).toBe("error: the page crashed");
  });

  it("leaves the main result unchanged by the passes it joins", () => {
    const first = main();
    withPasses(first, [measured({ retainedBytes: ms(510) })]);
    expect(first.metrics.retainedBytes!.samples).toEqual([500]);
  });
});

describe("an extra pass beside its main run", () => {
  const drew = (contexts: number) =>
    measured({ webglContexts: { unit: "count", samples: [contexts] } });

  it("is an error, which the attempt log records, when its page made other WebGL contexts", () => {
    const pass = besideMain(drew(1), drew(2));
    expect(statusOf(pass)).toBe("error");
    expect(pass).toEqual({
      supported: false,
      reason: "error: the WebGL-done run created 1 WebGL contexts, the main run 2",
      metrics: {},
    });
  });

  it("stands as it is with as many, where neither counts them, or already failed", () => {
    const crashed: PageResult = { supported: false, reason: "error: crashed", metrics: {} };
    const uncounted = measured({ firstRetainedBytes: ms(900) });
    expect(besideMain(drew(2), drew(2))).toEqual(drew(2));
    expect(besideMain(uncounted, uncounted)).toBe(uncounted);
    expect(besideMain(crashed, drew(2))).toBe(crashed);
  });
});

describe("rows timed in rounds", () => {
  const main = (...samples: number[]) =>
    measured({ pointerToFrame: ms(...samples), checkTime: ms(0) });
  const webgl = (...samples: number[]) =>
    measured({ pointerToWebglDone: ms(...samples), checkTime: ms(1) });
  const crashed: PageResult = { supported: false, reason: "error: the page crashed", metrics: {} };
  const wrong: PageResult = {
    supported: false,
    incorrect: true,
    reason: "incorrect: no readout shown",
    metrics: {},
  };

  it("list each metric's samples in the order taken, the main runs' before the extra passes'", () => {
    const rounds: Taken = { main: [main(3, 4), main(12)], extras: [webgl(5, 6), webgl(14)] };
    expect(rowFailed(rounds)).toBe(false);
    expect(rowOf(rounds)).toEqual({
      result: measured({
        pointerToFrame: ms(3, 4, 12),
        checkTime: ms(0, 0, 1, 1),
        pointerToWebglDone: ms(5, 6, 14),
      }),
    });
    expect(rounds.main[0]).toEqual(main(3, 4));
  });

  it("have no readings, of extra passes either, once a round's main run fails", () => {
    for (const failure of [crashed, wrong]) {
      const rounds: Taken = { main: [main(3), failure], extras: [webgl(5)] };
      expect(rowFailed(rounds)).toBe(true);
      expect(rowOf(rounds)).toEqual({ result: failure });
    }
  });

  it("are incorrect, and over, once a round's extra pass is", () => {
    const rounds: Taken = { main: [main(3), main(12)], extras: [webgl(5), wrong] };
    expect(rowFailed(rounds)).toBe(true);
    expect(rowOf(rounds)).toEqual({ result: wrong });
  });

  it("go on with the main runs alone after an extra pass errs", () => {
    const rounds: Taken = { main: [main(3), main(12)], extras: [webgl(5), crashed] };
    expect(rowFailed(rounds)).toBe(false);
    rounds.main.push(main(8));
    expect(rowOf(rounds)).toEqual({
      result: measured({ pointerToFrame: ms(3, 12, 8), checkTime: ms(0, 0, 0) }),
      fullCostReason: "error: the page crashed",
    });
    rounds.main.push(wrong);
    expect(rowOf(rounds)).toEqual({ result: wrong });
  });

  it("are an error, and over, once their main pages create different numbers of WebGL contexts", () => {
    const drew = (contexts: number) =>
      measured({
        pointerToFrame: ms(3),
        webglContexts: { unit: "count", samples: [contexts] },
      });
    const rounds: Taken = { main: [drew(0), drew(0)], extras: [webgl(5), webgl(6)] };
    expect(rowFailed(rounds)).toBe(false);
    expect(rowOf(rounds).result.metrics.webglContexts!.samples).toEqual([0, 0]);
    rounds.main.push(drew(2));
    expect(rowFailed(rounds)).toBe(true);
    const { result, fullCostReason } = rowOf(rounds);
    expect(statusOf(result)).toBe("error");
    expect(result).toEqual({
      supported: false,
      reason: "error: inconsistent rounds: their main runs created 0, 0, 2 WebGL contexts",
      metrics: {},
    });
    expect(fullCostReason).toBeUndefined();
  });

  it("are the failed check where that failed", () => {
    expect(rowFailed({ main: [wrong], extras: [] })).toBe(true);
    expect(rowOf({ main: [wrong], extras: [] })).toEqual({ result: wrong });
  });
});

describe("refreshing the startup report", () => {
  const run = {
    complete: true,
    libraries: { herceg: {}, uplot: {} },
    scenarios: { line: { load: true }, bar: { load: true }, stream: {} },
    results: ["line", "bar", "stream"].flatMap((scenario) =>
      ["herceg", "uplot"].map((library) => ({ scenario, library })),
    ),
  };

  it("accepts a rerun limited to the load scenarios", () => {
    expect(
      coversLoads(
        {
          ...run,
          scenarios: { line: { load: true }, bar: { load: true } },
          results: run.results.slice(0, 4),
        },
        run,
      ),
    ).toBe(true);
  });

  it("rejects interrupted runs, filtered libraries, missing scenarios and missing rows", () => {
    expect(coversLoads({ ...run, complete: false }, run)).toBe(false);
    expect(coversLoads({ ...run, libraries: { herceg: {} } }, run)).toBe(false);
    expect(coversLoads({ ...run, scenarios: { line: { load: true } } }, run)).toBe(false);
    expect(coversLoads({ ...run, results: run.results.slice(1) }, run)).toBe(false);
  });
});
