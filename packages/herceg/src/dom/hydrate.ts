// Hydrating a chart rendered on a server: a module of its own, so that
// charts created in the browser carry none of it.

import type { ChartSnapshot } from "../render/snapshot-format.ts";
import { ChartError } from "../spec/errors.ts";
import { adopt } from "./adopt.ts";
import { type Chart, type ChartOptions, createChart, MountedChart } from "./chart.ts";
import { report } from "./scheduler.ts";

/**
 * Mounts a chart rendered on a server (`renderToSnapshot`) by taking over
 * the element `initial.html` put in `host`, and its nodes: what the chart
 * draws the same is not drawn again, so the page neither flashes nor
 * reflows, and focus stays where it is. Give it the options the snapshot
 * was rendered from; it keeps the snapshot's locale and time zone where they
 * set none, lays out at the snapshot's size and measures text as it did
 * until its options or size change, and keeps the markup on screen while
 * code it needs first (a GPU painter, a compiler) loads.
 *
 * ```ts
 * const chart = hydrateChart(host, options, initial);
 * ```
 */
export function hydrateChart(
  host: HTMLElement,
  options: ChartOptions,
  initial: ChartSnapshot,
): Chart {
  return hydrated(host, options, initial, "hydrateChart");
}

/** `hydrateChart`, its refusals named after `taker`: what the application called, or wrote. */
function hydrated(host: HTMLElement, options: ChartOptions, initial: ChartSnapshot, taker: string) {
  const adopted = adopt(host, initial, options.fonts, taker);
  const { locale = initial.locale, timeZone = initial.timeZone } = options;
  return new MountedChart(host, { ...options, locale, timeZone }, adopted);
}

/**
 * A snapshot as the adapters' `initial` takes it: with the code that
 * hydrates it, which comes into a bundle only with this call, so that
 * pages rendered in the browser alone carry none of it.
 */
export interface Hydration {
  readonly snapshot: ChartSnapshot;
  /**
   * `hydrateChart(host, options, snapshot)`; a snapshot it refuses (of
   * another format version, or markup or fonts it does not match) is
   * thrown with errorMode "throw", and otherwise goes to
   * `options.onError`, or the console without one, as the chart mounts
   * afresh in `host`, in the markup's place.
   */
  hydrate(host: HTMLElement, options: ChartOptions): Chart;
}

/**
 * The snapshot `renderToSnapshot` wrote, for a React, Vue, or Svelte
 * `<Chart initial={hydration(snapshot)}>`, on the server and in the browser.
 */
export function hydration(snapshot: ChartSnapshot): Hydration {
  return {
    snapshot,
    hydrate(host, options) {
      try {
        // Refusals name the adapters' prop: <Chart initial>.
        return hydrated(host, options, snapshot, "Chart");
      } catch (error) {
        if (!(error instanceof ChartError) || options.errorMode === "throw") throw error;
        // As the chart's own errors: a listener that throws stops no mount,
        // and with none the console hears of it.
        const { onError } = options;
        if (!onError) console.error(error);
        else
          try {
            onError(error);
          } catch (thrown) {
            report(thrown);
          }
        host.replaceChildren();
        return createChart(host, options);
      }
    },
  };
}
