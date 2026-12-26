import { describe, expect, it, vi } from "vitest";
import { domainsAt, durationOf, type Transition, ViewAnimation } from "../../src/dom/transition.ts";
import type { ChartModel, DrawnAxes, DrawnAxis, ViewDomains } from "../../src/model/model.ts";
import { ChartError } from "../../src/spec/errors.ts";
import type { AnimationSpec } from "../../src/spec/spec.ts";

// Frames are counted by the scheduler, which runs none in Node; the page's
// last frame time, and the one-off work left out of the frame running.
const clock = vi.hoisted(() => ({ frames: 0, page: 0, left: [] as number[] }));
vi.mock("../../src/dom/scheduler.ts", () => ({
  frameCount: () => clock.frames,
  lastFrameTime: () => clock.page,
  leaveOut: (ms: number) => clock.left.push(ms),
}));

/** The curve a chart with `animation` moves along, and what it told of. */
function easingOf(animation: boolean | AnimationSpec | undefined, told: string[] = []) {
  const model = { config: { animation } } as unknown as ChartModel;
  return new ViewAnimation(model, null, (error) => told.push(error.message), ChartError).easing();
}

/** Axes drawn over `domains`, by scale; with `log`, y logarithmic. */
const axesOf = (domains: Record<string, readonly [number, number]>, log = false): DrawnAxes =>
  new Map(
    Object.entries(domains).map(([name, domain]): [string, DrawnAxis] => {
      const scale = { type: log && name === "y" ? "log" : "linear", domain };
      return [name, { plan: { scale }, group: "" } as unknown as DrawnAxis];
    }),
  );

/** The range `domains` give each axis. */
const rangesOf = (domains: ViewDomains) =>
  Object.fromEntries([...domains].map(([name, { range }]) => [name, range]));

const transition = (axes: DrawnAxes, ease = easingOf(undefined)): Transition => ({
  batch: { frame: 0, costs: new Map() },
  axes,
  planes: undefined,
  to: undefined,
  start: 0,
  duration: 200,
  ease,
});

describe("easings", () => {
  it("are d3's curves of their names, from 0 to 1 without overshooting", () => {
    for (const name of ["cubic-out", "linear", "cubic-in-out"] as const) {
      const curve = easingOf({ easing: name });
      expect(curve(0), name).toBe(0);
      expect(curve(1), name).toBe(1);
      let previous = 0;
      for (let t = 0; t <= 1; t += 1 / 64) {
        expect(curve(t), `${name} at ${t}`).toBeGreaterThanOrEqual(previous);
        previous = curve(t);
      }
    }
    expect(easingOf({ easing: "cubic-out" })(0.5)).toBe(0.875);
    expect(easingOf({ easing: "linear" })(0.5)).toBe(0.5);
    expect(easingOf({ easing: "cubic-in-out" })(0.25)).toBe(0.0625);
    expect(easingOf({ easing: "cubic-in-out" })(0.5)).toBe(0.5);
  });

  it("are read from the animation option, cubic-out by default", () => {
    const cubicOut = easingOf({ easing: "cubic-out" });
    expect(easingOf(undefined)).toBe(cubicOut);
    expect(easingOf(true)).toBe(cubicOut);
    expect(easingOf({ duration: 300 })).toBe(cubicOut);
    expect(easingOf({ values: true, easing: "cubic-in-out" })).not.toBe(cubicOut);
    // Specs and the types refuse other names; JavaScript given one moves as
    // by default, and is told of.
    for (const name of ["bounce", "toString", ""]) {
      const told: string[] = [];
      expect(easingOf({ easing: name as never }, told)).toBe(cubicOut);
      expect(told).toEqual([
        `animation.easing: expected "cubic-out", "linear", or "cubic-in-out"; received ${JSON.stringify(name)}`,
      ]);
    }
  });
});

describe("view transitions", () => {
  it("take 250 ms when on, a given duration, or none", () => {
    expect(durationOf(undefined)).toBe(0);
    expect(durationOf(false)).toBe(0);
    expect(durationOf(true)).toBe(250);
    expect(durationOf({})).toBe(250);
    expect(durationOf({ duration: 0 })).toBe(0);
    expect(durationOf({ duration: 400 })).toBe(400);
  });

  it("ease out from the start to the end without overshooting", () => {
    const from = axesOf({ x: [0, 100], y: [0, 10] });
    const moving = transition(from);
    const to = axesOf({ x: [50, 60], y: [0, 20] });
    const xAt = (of: Transition, elapsed: number) => domainsAt(of, to, elapsed).get("x")!.range;
    expect(rangesOf(domainsAt(moving, to, 0))).toEqual({ x: [0, 100], y: [0, 10] });
    // Cubic ease-out: seven eighths of the way at half time.
    const half = xAt(moving, 100);
    expect(half[0]).toBeCloseTo(43.75);
    expect(half[1]).toBeCloseTo(65);
    let previous = 0;
    for (let elapsed = 0; elapsed <= 300; elapsed += 10) {
      const [lo] = xAt(moving, elapsed);
      expect(lo).toBeGreaterThanOrEqual(previous);
      expect(lo).toBeLessThanOrEqual(50);
      previous = lo;
    }
    expect(xAt(moving, 500)).toEqual([50, 60]);
    // A linear transition is half way at half time; cubic in-out too, slower at first.
    const even = transition(from, easingOf({ easing: "linear" }));
    expect(xAt(even, 100)).toEqual([25, 80]);
    expect(xAt(even, 50)).toEqual([12.5, 90]);
    const d3 = transition(from, easingOf({ easing: "cubic-in-out" }));
    expect(xAt(d3, 100)).toEqual([25, 80]);
    expect(xAt(d3, 50)[0]).toBeCloseTo(3.125);
  });

  it("start with the chart's easing", () => {
    // A frame of its own: no batch of another test's.
    clock.frames++;
    const axes = axesOf({ x: [0, 100], y: [0, 10] });
    const set: unknown[] = [];
    const moving = new ViewAnimation(
      {
        config: { animation: { duration: 200, easing: "linear" } },
        setTransitionDomains: (domains: unknown) => set.push(domains),
      } as unknown as ChartModel,
      null,
      () => {},
      ChartError,
    );
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    expect(moving.start(axes, { duration: 200, easing: "linear" }, 1)).toBe(true);
    clock.frames++;
    now.mockReturnValue(100);
    const to = () => axesOf({ x: [50, 60], y: [0, 20] });
    expect(moving.step(to, 1)).toBe(true);
    expect(rangesOf(set.at(-1) as ViewDomains).x).toEqual([25, 80]);
    now.mockRestore();
  });

  it("move log axes evenly in log space, and snap axes they cannot move", () => {
    const moving = transition(axesOf({ x: [0, 1], y: [1, 10] }, true));
    const at = domainsAt(moving, axesOf({ x: [0, 1], y: [1, 1000], yRight: [5, 6] }, true), 100);
    expect(at.get("y")!.range[1]).toBeCloseTo(10 ** 2.75);
    // A right axis appearing has nothing to move from.
    expect(at.get("yRight")!.range).toEqual([5, 6]);
    const unusable = transition(axesOf({ x: [0, 1], y: [0, 10] }, true));
    const to = axesOf({ x: [0, 1], y: [1, 100] }, true);
    expect(domainsAt(unusable, to, 100).get("y")!.range).toEqual([1, 100]);
  });
});
