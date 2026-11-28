// Frame timing shared by the chart and grid harnesses.
//
// A timed operation ends with the first frame that shows the correct result.
// The harness reads what a chart or grid shows just before a frame paints: a
// ResizeObserver callback runs after the frame's animation callbacks and
// layout, and the harness observes a hidden probe afresh every frame it
// checks to get one. A fresh observation is reported in that frame whatever
// the probe's size, so nothing changes size: resizing the probe instead cost
// frames 0.04-0.26 ms, more for libraries whose pages paint more, through the
// style, layout, and paint invalidation a geometry change brings. Reading
// after the frame instead would also see work done in tasks queued before
// the read, which the frame did not show (a React update that a scroll event
// scheduled, for one). It is the state observed at that point, not proof of
// what the compositor presented: a library's own ResizeObserver running
// later in the same frame could still change it.
//
// A frame's time is taken when it has been produced: in a MessageChannel
// message posted from its requestAnimationFrame callback (as in
// page/harness.ts), which runs once the frame's whole update, observer
// callbacks included, is done. One message ends each frame: a second one
// posted from the observer callback ran after the first and after whatever
// else had queued meanwhile (in hover, the runner's DevTools call arriving
// mid-frame), 0.1-0.2 ms late.

/**
 * Runs `callback` after the current frame is produced; call it from
 * requestAnimationFrame. The port is closed after use: an open port with a
 * listener keeps its listener, and what that references, alive.
 */
export function afterFrame(callback: () => void): void {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    callback();
  };
  channel.port2.postMessage(null);
}

/** The time once the next frame has been produced. */
export function nextFrame(): Promise<number> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => afterFrame(() => resolve(performance.now()))),
  );
}

let probe: HTMLElement | undefined;
let observer: ResizeObserver | undefined;
let prePaint: (() => void) | null = null;

function runPrePaint(): void {
  const run = prePaint;
  prePaint = null;
  run?.();
}

/**
 * The hidden element observed afresh each frame. Made outside `watchFrame`
 * so the observer's callback closes over nothing a caller passed in: it
 * lives as long as the page.
 */
function observedProbe(): { probe: HTMLElement; observer: ResizeObserver } {
  if (probe && observer) return { probe, observer };
  probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;left:0;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  observer = new ResizeObserver(runPrePaint);
  return { probe, observer };
}

/**
 * Watches the current frame; call it from requestAnimationFrame.
 * `beforePaint` runs in the frame just before it paints (see above), and
 * `produced` once the frame has been produced, with the time then and
 * whether `beforePaint` ran: should the observer not run (the frame was not
 * observed), what `beforePaint` would have read is gone, and reading it
 * after the frame would credit work done after it.
 */
export function watchFrame(
  beforePaint: () => void,
  produced: (time: number, observed: boolean) => void,
): void {
  const { probe, observer } = observedProbe();
  let observed = false;
  const run = () => {
    observed = true;
    beforePaint();
  };
  prePaint = run;
  observer.unobserve(probe);
  observer.observe(probe);
  afterFrame(() => {
    const time = performance.now();
    if (prePaint === run) prePaint = null;
    produced(time, observed);
  });
}

/**
 * Runs `callback` in this frame just before it paints; call it from
 * requestAnimationFrame. Should the observer not run, `missed` runs once
 * the frame has been produced instead (see `watchFrame`).
 */
export function beforePaint(callback: () => void, missed: () => void = () => {}): void {
  watchFrame(callback, (_time, observed) => {
    if (!observed) missed();
  });
}

/**
 * The next frame: what `read` found just before it painted (or `observed:
 * false` if the frame could not be observed), the time it was produced, and
 * the reading's cost.
 */
export function checkedFrame<T>(
  read: () => T,
): Promise<{ observed: boolean; value: T | undefined; time: number; spent: number }> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      let value: T | undefined;
      let spent = 0;
      watchFrame(
        () => {
          const t0 = performance.now();
          value = read();
          spent = performance.now() - t0;
        },
        (time, observed) => resolve({ observed, value, time, spent }),
      );
    });
  });
}

/**
 * Collects garbage (Chrome runs with --expose-gc) and pauses, untimed. It
 * ends on a timer, not a frame: after frames that changed nothing, Chrome
 * waits for the display's next refresh before producing another frame even
 * with the frame rate limit off, while after a pause it produces one at once.
 */
export async function settle(): Promise<void> {
  (globalThis as { gc?: () => void }).gc?.();
  await nextFrame();
  await new Promise((resolve) => setTimeout(resolve, 50));
}

/** Collects garbage and waits a second, so timers a library left after destroying a grid have run. */
export async function afterTimers(): Promise<void> {
  (globalThis as { gc?: () => void }).gc?.();
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

/** Median requestAnimationFrame interval while idle. */
export async function refreshInterval(count = 30): Promise<number> {
  const times: number[] = [];
  await new Promise<void>((resolve) => {
    const step = (t: number) => {
      times.push(t);
      if (times.length > count) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const intervals = times.slice(1).map((t, i) => t - times[i]!);
  intervals.sort((a, b) => a - b);
  return intervals[intervals.length >> 1]!;
}

/** Counts long animation frames (over 50 ms) while `body` runs. */
export async function withLongFrames<T>(
  body: () => Promise<T>,
): Promise<{ value: T; longFrames: number }> {
  const entries: PerformanceEntry[] = [];
  const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()));
  observer.observe({ type: "long-animation-frame" });
  const started = performance.now();
  try {
    const value = await body();
    // Entries arrive after their frame; give the last one time to land.
    await new Promise((resolve) => setTimeout(resolve, 100));
    entries.push(...observer.takeRecords());
    return { value, longFrames: entries.filter((entry) => entry.startTime >= started).length };
  } finally {
    observer.disconnect();
  }
}

/** A frame interval spanning k refresh periods missed k - 1 frames. */
export function droppedFrames(intervals: number[], refresh: number): number {
  return intervals.reduce(
    (sum, interval) => sum + Math.max(0, Math.round(interval / refresh) - 1),
    0,
  );
}
