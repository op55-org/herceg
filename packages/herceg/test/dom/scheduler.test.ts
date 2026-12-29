import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Scheduled } from "../../src/dom/scheduler.ts";

// The frame loop on the test's clock: frames run when the test says, and
// flushes take the time they say.
let time = 0;
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  time = 0;
  frames = [];
  vi.resetModules();
  vi.spyOn(performance, "now").mockImplementation(() => time);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A fresh scheduler, with nothing left out of a frame before. */
const scheduler = () => import("../../src/dom/scheduler.ts");

/** Runs the frame asked for. */
function run() {
  frames.shift()!(time);
}

/** A chart whose flush takes `ms` and leaves `left` of it out, as a transition's start does. */
function chart(
  leaveOut: (ms: number) => void,
  ms: number,
  left = 0,
  cold = false,
): Scheduled & { cold: boolean } {
  return {
    visible: true,
    cold,
    flush() {
      time += ms;
      if (left > 0) leaveOut(left);
    },
  };
}

describe("frame times", () => {
  it("measure idle time from the end of a frame to the start of the next", async () => {
    const { schedule, leaveOut, lastFrameTime } = await scheduler();
    schedule(chart(leaveOut, 40));
    run();
    time += 16;
    expect(lastFrameTime()).toBe(40);
    schedule(chart(leaveOut, 50));
    let seen = 0;
    schedule({
      visible: true,
      flush: () => {
        seen = lastFrameTime();
      },
    });
    run();
    expect(seen).toBe(40);
    time += 35;
    expect(lastFrameTime()).toBe(0);
  });
});
