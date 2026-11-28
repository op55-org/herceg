// Verified frames: a timed operation ends at the first frame that shows its
// result, checked just before the frame paints (frames.ts), not at the next
// frame after the call. A check reads what the library drew (see
// adapter.ts, `Drawn`) before the frame paints, and judges it against what
// the operation asked (expect.ts) once the frame's time is taken: only the
// reading, kept small, falls inside the frame that ends the timing, and the
// judging, the same comparison for every library, does not (a refused
// frame's is judged before the next frame is watched, so it is inside a
// timing that runs on). Each frame is checked once it has
// started: the observer is armed before the operation is called, so a
// frame the operation draws in at once is the first one checked.

import { checkedFrame } from "./frames.ts";

/** A timed operation's verified frame. */
export interface Verified {
  /** The `performance.now()` time the timing started at. */
  start: number;
  /** ms from the start to the end of the first frame that showed the result. */
  time: number;
  /** ms from the start to the end of the first frame after it, whatever it showed. */
  first: number;
  /** Frames checked before it that did not show the result. */
  rejected: number;
  /** Frames in which the pre-paint observer did not run, so nothing was checked. */
  unobserved: number;
  /** ms the checks spent reading frames before they painted, inside `time` (judging refused frames is too, uncounted; judging the last is not). */
  checkTime: number;
}

/**
 * A check of a frame: `read` takes what it shows just before it paints (a
 * snapshot: a library's last draw as its adapter reports it); `judge` says
 * what is wrong with that, or undefined when it shows the result.
 */
export interface Check<T> {
  read(): T;
  judge(shown: T): string | undefined;
}

/** No frame showed the operation's result in time: the library, or its adapter, drew something else. */
export class Incorrect extends Error {
  override name = "Incorrect";
}

/** How long frames may take to show a result before the operation counts as incorrect, ms; tests shorten them. */
export const limits = {
  /**
   * From the operation's start: long enough for the slowest library's
   * slowest scenario (Plotly mounting 10M points takes about 40 s).
   */
  shown: 120_000,
  /**
   * From the operation returning and its progressive rendering finishing:
   * a library has drawn by then, so a wrong drawing that persists is not a
   * slow one.
   */
  settled: 15_000,
};

export interface Watch {
  /** Resolves at the first frame that showed the result; rejects with `Incorrect` past the limit. */
  shown: Promise<Verified>;
  /** Stops watching (the operation failed); `shown` rejects with `reason`. */
  cancel(reason: unknown): void;
}

/**
 * Watches the frames after `start` (a `performance.now()` time) for the
 * first that `check` judges shown while `settled()` held when it was read
 * (the operation returned and the library's progressive rendering, if
 * any, finished). Call it before starting the operation. Past `limitMs`
 * from the start, or `limits.settled` from settling, a wrong frame makes
 * it `Incorrect`.
 */
export function watchFrames<T>(
  start: number,
  check: Check<T>,
  settled: () => boolean = () => true,
  limitMs = limits.shown,
): Watch {
  let cancelled: { reason: unknown } | undefined;
  const run = async (): Promise<Verified> => {
    let first: number | undefined;
    let rejected = 0;
    let unobserved = 0;
    let checkTime = 0;
    let wrong = "no frame was observed";
    let settledAt: number | undefined;
    for (;;) {
      const frame = await checkedFrame(() => {
        if (!settled()) return undefined;
        settledAt ??= performance.now();
        return { shown: check.read() };
      });
      if (cancelled) throw cancelled.reason;
      first ??= frame.time - start;
      if (!frame.observed) unobserved++;
      else {
        checkTime += frame.spent;
        const problem = frame.value
          ? check.judge(frame.value.shown)
          : "the library has not finished rendering";
        if (problem === undefined)
          return { start, time: frame.time - start, first, rejected, unobserved, checkTime };
        rejected++;
        wrong = problem;
      }
      if (frame.time - start > limitMs)
        throw new Incorrect(`no frame showed the result within ${limitMs / 1000} s: ${wrong}`);
      if (settledAt !== undefined && frame.time - settledAt > limits.settled)
        throw new Incorrect(
          `no frame showed the result within ${limits.settled / 1000} s of the operation finishing: ${wrong}`,
        );
    }
  };
  return {
    shown: run(),
    cancel(reason) {
      cancelled = { reason };
    },
  };
}

/**
 * Times `operation` from its call to the first frame `check` verifies,
 * waiting for `pending()` (a library's progressive rendering of the change)
 * once the operation has returned.
 */
export async function verifiedOperation<T>(
  operation: () => unknown,
  check: Check<T>,
  pending?: () => Promise<unknown> | undefined,
): Promise<Verified> {
  let settled = false;
  const start = performance.now();
  const watch = watchFrames(start, check, () => settled);
  try {
    await operation();
  } catch (error) {
    watch.cancel(error);
    await watch.shown.catch(() => {});
    throw error;
  }
  const rendering = pending?.();
  if (rendering)
    rendering.then(
      () => {
        settled = true;
      },
      // A library's progressive rendering failed: the operation fails with it.
      (error) => watch.cancel(error),
    );
  else settled = true;
  return watch.shown;
}
