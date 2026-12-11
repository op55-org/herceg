// Fixed-width bins a remote grid query groups numbers by: from an origin
// (zero by default), half open, on decimal edges where the grid is decimal.
import { describe, expect, it } from "vitest";
import { fixedBins } from "../../src/data/fixed-bins.ts";

describe("fixed bins", () => {
  const bin = (value: number, step: number, origin?: number) => {
    const bins = fixedBins(step, origin);
    const i = bins.index(value);
    return Number.isNaN(i) ? null : [bins.edge(i), bins.edge(i + 1)];
  };

  it("align to zero, negatives toward minus infinity, an edge opening the bin after it", () => {
    expect(bin(-25, 25)).toEqual([-25, 0]);
    expect(bin(-0.5, 25)).toEqual([-25, 0]);
    expect(bin(0, 25)).toEqual([0, 25]);
    expect(Object.is(bin(-0, 25)![0], 0)).toBe(true);
    expect(bin(24.999999999999996, 25)).toEqual([0, 25]);
    expect(bin(25, 25)).toEqual([25, 50]);
    expect(Object.is(fixedBins(25).index(-0), 0)).toBe(true);
  });

  it("have no bin for missing values or infinities", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
      expect(bin(value, 25)).toBeNull();
  });

  it("put decimal edges where they are written: 0.3 starts its bin at step 0.1", () => {
    expect(bin(0.3, 0.1)).toEqual([0.3, 0.4]);
    expect(bin(0.30000000000000004, 0.1)).toEqual([0.3, 0.4]);
    expect(bin(0.29999999999999993, 0.1)).toEqual([0.2, 0.3]);
    expect(bin(-0.3, 0.1)).toEqual([-0.3, -0.2]);
    expect(bin(0.7, 0.35)).toEqual([0.7, 1.05]);
  });

  it("start from an origin, on its decimal grid", () => {
    expect(bin(7, 25, 5)).toEqual([5, 30]);
    expect(bin(4.999, 25, 5)).toEqual([-20, 5]);
    expect(bin(30, 25, 5)).toEqual([30, 55]);
    expect(bin(0.35, 0.1, 0.05)).toEqual([0.35, 0.45]);
    expect(bin(-0.05, 0.1, 0.05)).toEqual([-0.05, 0.05]);
    // An origin far from zero names the same bins as one a step away.
    expect(bin(12, 10, 1_000_002)).toEqual(bin(12, 10, 2));
  });

  it("refuse values whose bins a step cannot represent", () => {
    // Indices past safe integers, and edges that are not two finite numbers.
    expect(bin(1, Number.MIN_VALUE)).toBeNull();
    expect(bin(1e20, 1)).toBeNull();
    expect(bin(1.5e308, 1e308)).toBeNull();
    // Representable ones near them are kept.
    expect(bin(0, Number.MIN_VALUE)).toEqual([0, Number.MIN_VALUE]);
    expect(bin(2 ** 52, 1)).toEqual([2 ** 52, 2 ** 52 + 1]);
  });
});
