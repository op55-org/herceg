// Runs in the browser before each test file of the suites that make up
// pointer events. Firefox lets a page capture its mouse pointer only once
// the mouse has been over it, so in Firefox the mouse moves over the page
// first; see `MOUSE` in mouse.ts.

import { afterAll, beforeAll } from "vitest";
import { server, userEvent } from "vitest/browser";

// CI's browsers draw WebGL on the CPU, which charts refuse: here they take it,
// so that its drawing is tested.
for (const canvas of [HTMLCanvasElement, OffscreenCanvas]) {
  const { getContext } = canvas.prototype as { getContext: (...args: unknown[]) => unknown };
  Object.assign(canvas.prototype, {
    getContext(this: unknown, kind: string, options?: object) {
      const taken = options && { ...options, failIfMajorPerformanceCaveat: false };
      return getContext.call(this, kind, taken);
    },
  });
}

if (server.browser === "firefox") beforeAll(() => userEvent.hover(document.documentElement));

// Two things a file's real input can leave to every file after it: a Ctrl+wheel
// nothing took zooms Firefox's page, and a press on selected text starts a
// native drag, which takes the mouse from WebKit's page. The file that did it
// fails here, rather than the ones after. (A media query, as tests replace
// `devicePixelRatio`.)
const unzoomed = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
const zoomable = unzoomed.matches;
const dragged: string[] = [];
addEventListener("dragstart", (event) => {
  if (event.isTrusted && !event.defaultPrevented) dragged.push(String(event.target));
});
afterAll(() => {
  if (zoomable && !unzoomed.matches)
    throw new Error("A test of this file left the page zoomed: prevent its Ctrl+wheel's default.");
  if (dragged.length > 0)
    throw new Error(
      `A test of this file started a native drag of ${dragged.join(", ")}: clear the selection before pressing.`,
    );
});
