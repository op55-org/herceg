// Which observations lines connect (`continuity`, `where`), decided before
// they are reduced: runs of connected observations, traced one by one.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { Polyline } from "../../src/lod/polyline.ts";
import { line } from "../../src/marks/line.ts";
import { describeChart } from "../../src/model/describe.ts";
import type { AxisInspection, ChartConfig } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import type { LineGeometry } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { xScale, yScale } from "../helpers/scales.ts";

const build = building(600, 300, { compiled: true });

const pathOf = (config: ChartConfig, width?: number) =>
  (build(config, width).scene.panels[0]!.marks[0] as LineGeometry).path;

/** Each run's points, as [x, y] pairs in pixels. */
function runs(path: Polyline): [number, number][][] {
  return path.starts.map((start, r) =>
    Array.from({ length: path.runEnd(r) - start }, (_, i) => [
      path.coords[(start + i) * 2]!,
      path.coords[(start + i) * 2 + 1]!,
    ]),
  );
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("continuity", () => {
  const hours = Array.from({ length: 72 }, (_, i) => i * HOUR);
  const hourly = table({ t: time(hours), v: hours.map((_, i) => i % 7) });

  it("breaks lines at calendar boundaries in the chart's time zone", () => {
    const { model, scene } = build({
      marks: [line(hourly, { x: "t", y: "v", continuity: { breakBy: "day" } })],
    });
    const path = (scene.panels[0]!.marks[0] as LineGeometry).path;
    expect(path.starts.length).toBe(3);
    // Each day's line ends at its last hour and the next starts at midnight.
    const x = xScale(model)!;
    expect(runs(path).map((run) => [x.invert(run[0]![0]), x.invert(run.at(-1)![0])])).toEqual(
      [0, 1, 2].map((d) => [expect.closeTo(d * DAY, -3), expect.closeTo(d * DAY + 23 * HOUR, -3)]),
    );
    // In another zone the boundaries move.
    const shifted = build({
      timeZone: "Asia/Kolkata",
      marks: [line(hourly, { x: "t", y: "v", continuity: { breakBy: "day" } })],
    });
    expect((shifted.scene.panels[0]!.marks[0] as LineGeometry).path.starts.length).toBe(4);
  });

  it("breaks lines where neighbors are more than maxGap apart, or a field changes", () => {
    const gappy = table({ t: time([0, HOUR, 2 * HOUR, 5 * HOUR, 6 * HOUR]), v: [1, 2, 3, 4, 5] });
    expect(
      pathOf({
        marks: [line(gappy, { x: "t", y: "v", continuity: { maxGap: { milliseconds: HOUR } } })],
      }).starts,
    ).toEqual([0, 3]);
    expect(
      pathOf({ marks: [line(gappy, { x: "t", y: "v", continuity: { maxGap: 2 * HOUR } })] }).starts,
    ).toEqual([0, 3]);
    const sessions = table({ t: [0, 1, 2, 3], v: [1, 2, 3, 4], s: ["a", "a", "b", "b"] });
    expect(
      pathOf({
        marks: [line(sessions, { x: "t", y: "v", continuity: { breakBy: { field: "s" } } })],
      }).starts,
    ).toEqual([0, 2]);
  });

  it("never bridges a break while reducing a dense line", () => {
    const n = 200_000;
    const t = Float64Array.from({ length: n }, (_, i) => i * 60_000);
    const dense = table({ t: time(t), v: Float64Array.from(t, (_, i) => Math.sin(i / 1000)) });
    const { model, scene } = build({
      marks: [line(dense, { x: "t", y: "v", continuity: { breakBy: "day" } })],
    });
    const path = (scene.panels[0]!.marks[0] as LineGeometry).path;
    const days = Math.ceil((n * 60_000) / DAY);
    expect(path.starts.length).toBe(days);
    expect(path.count).toBeLessThan(n / 20);
    const x = xScale(model)!;
    for (const run of runs(path)) {
      const day = Math.floor(x.invert(run[0]![0]) / DAY + 1e-6);
      for (const [px] of run) expect(Math.floor(x.invert(px) / DAY + 1e-6)).toBe(day);
    }
  });

  it("leaves out rows `defined` rejects: not drawn, inspected, described, or in the y domain", () => {
    const t = table({ t: [0, 1, 2, 3, 4], v: [1, 2, 50, 3, 4], ok: [1, 1, 0, 1, 1] });
    const { model, scene } = build({
      marks: [line(t, { x: "t", y: "v", continuity: { defined: col("ok").eq(1) } })],
    });
    expect((scene.panels[0]!.marks[0] as LineGeometry).path.starts).toEqual([0, 2]);
    expect(yScale(model)!.domain[1]).toBeLessThan(50);
    const x = xScale(model)!;
    // Inside the gap the rejected row leaves, the line reads nothing; beside it, its own points.
    const y = scene.panels[0]!.plot.y + 5;
    expect(model.inspect(x.map(2), y)).toBeUndefined();
    const at = model.inspect(x.map(0.8), y) as AxisInspection;
    expect(at.points.map((p) => p.value)).toEqual([2]);
    expect(describeChart(model)).toContain("v: 4 points, from 1 to 4, last 4.");
  });

  it("refuses what it cannot do: calendar breaks of numbers, elapsed gaps of numbers", () => {
    const numbers = table({ t: [0, 1], v: [1, 2] });
    expect(() =>
      build({ marks: [line(numbers, { x: "t", y: "v", continuity: { breakBy: "day" } })] }),
    ).toThrow(
      'line (mark 0) continuity.breakBy: "day" breaks times; the positions hold number values',
    );
    expect(() =>
      build({
        marks: [line(numbers, { x: "t", y: "v", continuity: { maxGap: { milliseconds: 5 } } })],
      }),
    ).toThrow("line (mark 0) continuity.maxGap: { milliseconds } is a time");
    expect(() =>
      build({
        marks: [line(numbers, { x: "t", y: "v", continuity: { connect: true } as never })],
      }),
    ).toThrow("line (mark 0) continuity.connect: not supported");
  });
});

describe("where", () => {
  // efficiency crosses the limit (1) between t = 1 and 2, and back between 3 and 4.
  const runs3 = table({ t: [0, 1, 2, 3, 4], e: [0, 0.5, 1.5, 1.5, 0.5], limit: [1, 1, 1, 1, 1] });

  it("leaves rows out as gaps, meeting the condition where it changes on linear curves", () => {
    const { model, scene } = build({
      marks: [line(runs3, { x: "t", y: "e", where: col("e").lt(col("limit")) })],
    });
    const path = (scene.panels[0]!.marks[0] as LineGeometry).path;
    const x = xScale(model)!;
    const y = yScale(model)!;
    const [first, second] = runs(path);
    // The first run ends where e reaches 1: halfway from t = 1 to 2.
    expect(x.invert(first!.at(-1)![0])).toBeCloseTo(1.5, 6);
    expect(y.invert(first!.at(-1)![1])).toBeCloseTo(1, 6);
    // The second starts where it falls back to 1.
    expect(x.invert(second![0]![0])).toBeCloseTo(3.5, 6);
    expect(first!.length).toBe(3);
  });

  it("ends steps where the interval each row owns ends", () => {
    const at = (curve: "step-after" | "step-before" | "step") => {
      const { model, scene } = build({
        marks: [line(runs3, { x: "t", y: "e", curve, where: col("e").lt(col("limit")) })],
      });
      const x = xScale(model)!;
      return runs((scene.panels[0]!.marks[0] as LineGeometry).path).map((run) => [
        x.invert(run[0]![0]),
        x.invert(run.at(-1)![0]),
      ]);
    };
    // Row 1 owns [1, 2) after, row 4 owns [4, ...): the band runs 0..2 and 4.
    expect(at("step-after")).toEqual([
      [expect.closeTo(0, 6), expect.closeTo(2, 6)],
      [expect.closeTo(4, 6), expect.closeTo(4, 6)],
    ]);
    // Before: row 4 owns (3, 4].
    expect(at("step-before")).toEqual([
      [expect.closeTo(0, 6), expect.closeTo(1, 6)],
      [expect.closeTo(3, 6), expect.closeTo(4, 6)],
    ]);
    // Steps at midpoints.
    expect(at("step")).toEqual([
      [expect.closeTo(0, 6), expect.closeTo(1.5, 6)],
      [expect.closeTo(3.5, 6), expect.closeTo(4, 6)],
    ]);
  });

  it("reads the rows a streaming window holds, testing appended rows only", () => {
    const stream = table({ t: [0, 1, 2], v: [1, -1, 1] }, { maxRows: 3 });
    const { model } = build({
      marks: [line(stream, { x: "t", y: "v", where: col("v").gt(0) })],
    });
    const drawnRuns = () =>
      (model.scene(estimateText).panels[0]!.marks[0] as LineGeometry).path.starts.length;
    expect(drawnRuns()).toBe(2);
    // The window moves: rows 1..3 hold -1, 1, 1, one run; then 1, 1, -1.
    stream.append({ t: [3], v: [1] });
    expect(drawnRuns()).toBe(1);
    stream.append({ t: [4], v: [-1] });
    expect(drawnRuns()).toBe(1);
    stream.append({ t: [5, 6], v: [5, 5] });
    expect(drawnRuns()).toBe(1);
    expect(yScale(model)!.domain[1]).toBeGreaterThanOrEqual(5);
  });

  it("leave outliers it rejects out of the values' domain along y", () => {
    const casts = table({ depth: [0, 10, 20, 30], temperature: [12, 11, 99, 9] });
    const { model } = build({
      marks: [
        line(casts, {
          x: "temperature",
          y: "depth",
          orient: "y",
          where: col("temperature").lt(50),
        }),
      ],
    });
    // The outlier does not count; the line's crossings at 50 do.
    expect(xScale(model)!.domain[1]).toBe(50);
  });

  it("meet conditions where lines on log scales are drawn", () => {
    // A centered step between 1 and 100 on a log x steps at 10.
    const decades = table({ x: [1, 100], e: [1, 10] });
    const step = build({
      x: { type: "log" },
      marks: [line(decades, { x: "x", y: "e", curve: "step", where: col("e").lt(5) })],
    });
    const [run] = runs((step.scene.panels[0]!.marks[0] as LineGeometry).path);
    expect(xScale(step.model)!.invert(run!.at(-1)![0])).toBeCloseTo(10, 6);
    // A straight line from 1 to 100 on a log y meets 10 half way.
    const rising = table({ x: [0, 1], e: [1, 100] });
    const straight = build({
      y: { type: "log" },
      marks: [line(rising, { x: "x", y: "e", where: col("e").lt(10) })],
    });
    const [first] = runs((straight.scene.panels[0]!.marks[0] as LineGeometry).path);
    const [px, py] = first!.at(-1)!;
    expect(xScale(straight.model)!.invert(px)).toBeCloseTo(0.5, 6);
    expect(yScale(straight.model)!.invert(py)).toBeCloseTo(10, 4);
    // A condition on the positions meets them as x draws them, whatever y's scale.
    const early = table({ x: [1, 100], e: [1, 100] });
    const before = build({
      y: { type: "log" },
      marks: [line(early, { x: "x", y: "e", where: col("x").lt(10) })],
    });
    const [ended] = runs((before.scene.panels[0]!.marks[0] as LineGeometry).path);
    expect(xScale(before.model)!.invert(ended!.at(-1)![0])).toBeCloseTo(10, 4);
    // On a log x, half way along is 10, where the line is at 50.5; y's domain holds it.
    const along = build({
      x: { type: "log" },
      marks: [line(early, { x: "x", y: "e", where: col("x").lt(10) })],
    });
    const [half] = runs((along.scene.panels[0]!.marks[0] as LineGeometry).path);
    expect(yScale(along.model)!.invert(half!.at(-1)![1])).toBeCloseTo(50.5, 4);
    expect(yScale(along.model)!.domain[1]).toBeGreaterThanOrEqual(50.5);
    // So do marks in every panel, on panels' own log axes.
    const repeated = build({
      panels: panels([
        { id: "a", x: { type: "log" } },
        { id: "b", x: { type: "log" } },
      ]),
      marks: [line(early, { x: "x", y: "e", where: col("x").lt(10), panel: "*" })],
    });
    expect(yScale(repeated.model)!.domain[1]).toBeGreaterThanOrEqual(50.5);
    // In a view on log axes, values between observations are between their logs.
    const zoomed = build({
      x: { type: "log", domain: [2, 3] },
      y: { type: "log", nice: false },
      marks: [line(early, { x: "x", y: "e", continuity: { maxGap: 1000 } })],
    });
    const [lo, hi] = yScale(zoomed.model)!.domain;
    expect(lo).toBeCloseTo(2, 6);
    expect(hi).toBeCloseTo(3, 6);
  });
});
