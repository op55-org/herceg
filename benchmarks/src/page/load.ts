// A load run: the page opened to time one chart from navigation to its
// first verified frame, run by the page itself as soon as the bundle has
// been evaluated, so no driver round trip stands between the steps. The
// runner opens it cold (an empty cache), with its assets cached, and
// through a throttled server (runner/run.ts, "Loads").

import type { Scenario } from "../scenarios/index.ts";
import type { ChartKind } from "./adapter.ts";
import { type ChartData, mounted } from "./expect.ts";
import { box, makeData, optionsFor } from "./fixtures.ts";
import { decode, pixelsWrong } from "./pixels.ts";
import { Incorrect, verifiedOperation } from "./verify.ts";

/** What a load took, in ms since navigation started (`performance.timeOrigin`). */
export interface LoadResult {
  /** Navigation to the first frame showing the chart: the wall-clock time a visitor waits. */
  loadToFrame: number;
  /** Navigation to the bundle (the library and the harness) evaluated. */
  evaluated: number;
  /** Making the data in the page (the harness's work, not the library's). */
  fixture: number;
  /** `create` to the first frame showing the chart. */
  createToFrame: number;
  /** Browser Resource Timing entries available when the frame finished. */
  resources: {
    name: string;
    startTime: number;
    responseEnd: number;
    transferSize: number;
    encodedBodySize: number;
    decodedBodySize: number;
  }[];
}

declare global {
  interface Window {
    checkLoad(shot: string): Promise<string | undefined>;
    benchLoad?: LoadResult | { error: string; incorrect: boolean };
  }
}

/** With no scenario the visit primes the asset cache without drawing a chart. */
export function installLoad(kind: ChartKind<ChartData>): void {
  const evaluated = performance.now();
  const load = new URLSearchParams(location.search).get("load");
  if (load)
    runLoad(kind, JSON.parse(atob(load)) as Scenario, evaluated).then(
      (result) => {
        window.benchLoad = result;
      },
      (error: Error) => {
        window.benchLoad = {
          error: `${error.name}: ${error.message}`,
          incorrect: error instanceof Incorrect,
        };
      },
    );
}

async function runLoad(
  kind: ChartKind<ChartData>,
  s: Scenario,
  evaluated: number,
): Promise<LoadResult> {
  const fixtureStart = performance.now();
  const data = makeData(s, 1);
  const fixture = performance.now() - fixtureStart;
  const options = optionsFor(s);
  const container = box(options.width, options.height);
  let handle: Awaited<ReturnType<typeof kind.create>> | undefined;
  const verified = await verifiedOperation(
    async () => {
      handle = await kind.create(container, data, options);
    },
    {
      read: () => handle?.drawn(),
      judge: (drawn) => (drawn ? mounted(drawn, s.chart, data, options) : "not created yet"),
    },
    () => handle?.rendered?.(),
  );
  // Check the single-kind bundle itself, after the frame has been timed.
  window.checkLoad = async (shot) => {
    const { pixel } = await decode(shot);
    return pixelsWrong(pixel, handle!.drawn(), s.chart, s.series, data, {
      left: 0,
      top: 0,
      width: options.width,
      height: options.height,
    });
  };
  const entries = [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ] as PerformanceResourceTiming[];
  return {
    loadToFrame: verified.start + verified.time,
    evaluated,
    fixture,
    createToFrame: verified.time,
    resources: entries.map((entry) => ({
      name: new URL(entry.name).pathname,
      startTime: entry.startTime,
      responseEnd: entry.responseEnd,
      transferSize: entry.transferSize,
      encodedBodySize: entry.encodedBodySize,
      decodedBodySize: entry.decodedBodySize,
    })),
  };
}
