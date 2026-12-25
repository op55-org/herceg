// Timed hover moves, as the chart runner (run.ts) and the overhead runner
// (overhead.ts) send them: the pages they run in, the spacing between
// moves, and one move.

import type { Page } from "playwright";
import type { PointerOptions } from "../page/harness.ts";
import type { Driver } from "./input.ts";

export const VIEWPORT = { width: 1280, height: 1400 };
export const DEVICE_SCALE_FACTOR = 2;
/** The checks read numbers as English writes them; without it a page takes the system's locale. */
export const LOCALE = "en-US";

/** Moves are spaced out so throttled hover handlers (Plotly: 50 ms) run for every event. */
export const HOVER_SPACING_MS = 70;

/**
 * One trusted move to `target`, timed in the page from its arrival to the
 * first frame showing the item there. The page's answer is asked for
 * before the move is sent, so no call from here reaches the page while it
 * draws the move: one asked after arrived mid-frame and ran before the
 * frame's end was timed. For the same reason the move is handed to the
 * driver without `step`'s wait, which in Firefox and WebKit polls the page;
 * the page's answer is what says it arrived.
 */
export async function hoverOnce(
  page: Page,
  driver: Driver,
  target: { x: number; y: number },
  options: PointerOptions,
) {
  await page.evaluate(([target, options]) => window.bench.armPointer(target, options), [
    target,
    options,
  ] as const);
  const latency = page.evaluate(() => window.bench.pointerLatency());
  driver.send({ type: "move", x: target.x, y: target.y }, 1);
  const result = await latency;
  await driver.drain();
  return result;
}
