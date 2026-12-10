// How often a chart reads each of its rows to describe itself and report
// what it leaves out: once, in the pass that counts both.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { describeChart } from "../../src/model/describe.ts";
import { ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";

const reads = vi.hoisted(() => ({ count: 0 }));

// Every mark reading rows of a series by position goes through `rowOf`.
vi.mock("../../src/marks/series.ts", async (original) => {
  const actual = await original<typeof import("../../src/marks/series.ts")>();
  return {
    ...actual,
    rowOf: (...args: Parameters<typeof actual.rowOf>) => {
      reads.count++;
      return actual.rowOf(...args);
    },
  };
});

beforeEach(() => {
  reads.count = 0;
});

describe("rows read for the text alternative and the omission report", () => {
  it("mounting 100,000 candles reads each row once for both", () => {
    const n = 100_000;
    const t = Float64Array.from({ length: n }, (_, i) => i);
    // Every 1,000th candle has no close: left out, and counted.
    const c = Float64Array.from({ length: n }, (_, i) => (i % 1000 === 999 ? Number.NaN : 11));
    const prices = table({
      t,
      o: new Float64Array(n).fill(10),
      h: new Float64Array(n).fill(12),
      l: new Float64Array(n).fill(9),
      c,
    });
    const model = new ChartModel({
      locale: "en-US",
      marks: [candlestick(prices, { x: "t", open: "o", high: "h", low: "l", close: "c" })],
    });
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    reads.count = 0;
    const description = describeChart(model);
    const report = model.omissions();
    expect(reads.count).toBe(n);
    expect(description).toContain("c: 99900 candles, prices from 9 to 12;");
    expect(report[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 100, field: "c" },
    ]);
  });

  it("hidden candles repeated in panels of different scales are read once", () => {
    const n = 100_000;
    const t = Float64Array.from({ length: n }, (_, i) => i);
    const prices = table({
      t,
      o: new Float64Array(n).fill(10),
      h: new Float64Array(n).fill(12),
      l: new Float64Array(n).fill(9),
      c: new Float64Array(n).fill(11),
    });
    const model = new ChartModel({
      locale: "en-US",
      // Panels of different y scales place the repeated candles apart.
      panels: panels([{ id: "a" }, { id: "b", y: { type: "log" } }, { id: "c" }]),
      marks: [
        candlestick(prices, { x: "t", open: "o", high: "h", low: "l", close: "c", panel: "*" }),
      ],
    });
    model.setSize(600, 600, 1);
    model.scene(estimateText);
    model.hidden.add(model.series()[0]!.key);
    model.scene(estimateText);
    reads.count = 0;
    describeChart(model);
    model.omissions();
    expect(reads.count).toBeLessThanOrEqual(n);
  });

  it("a histogram's values are not read for the omission report, which leaves bins out", () => {
    // Sorted values: a test of their order would read every one.
    const values = table({ v: Float64Array.from({ length: 10_000 }, (_, i) => i) });
    const model = new ChartModel({ locale: "en-US", marks: [histogram(values, { x: "v" })] });
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    const sorted = vi.spyOn(values, "isSorted");
    describeChart(model);
    expect(model.omissions()).toEqual([{ mark: 0, omissions: [], unreported: true }]);
    expect(sorted).not.toHaveBeenCalled();
  });
});
