// Waiting for the browser's frames, shared by the browser tests. A test that
// gives a host another size waits here, not by polling on a timer: WebKit on
// Linux makes no frame, and so tells no observer of the size, where reading
// the layout has left it nothing to paint.

/** The next animation frame. */
export function frame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** `count` animation frames. */
export async function frames(count = 2): Promise<void> {
  for (let i = 0; i < count; i++) await frame();
}

/** Frames until `ready` holds, at most `ms`. */
export async function until(ready: () => boolean, ms = 5000): Promise<void> {
  for (const start = performance.now(); !ready(); await frame())
    if (performance.now() - start > ms) throw new Error("until: timed out");
}
