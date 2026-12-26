import { describe, expect, it } from "vitest";
import { bisect, indexIn, lowerBound, upperBound } from "../../src/data/bisect.ts";

describe("binary search", () => {
  it("finds lower and upper bounds, within a range where one is given", () => {
    const values = [1, 2, 2, 2, 5];
    expect([0, 2, 5, 9].map((v) => lowerBound(values, v))).toEqual([0, 1, 4, 5]);
    expect([0, 2, 5, 9].map((v) => upperBound(values, v))).toEqual([0, 4, 5, 5]);
    expect(lowerBound(values, 2, 2, 4)).toBe(2);
    expect(upperBound(values, 2, 0, 3)).toBe(3);
  });

  it("finds the first position a condition stops holding at", () => {
    expect(bisect(10, (k) => k * k < 30)).toBe(6);
    expect(bisect(3, () => true)).toBe(3);
    expect(bisect(0, () => true)).toBe(0);
  });

  it("finds where a value is among the first of distinct values", () => {
    const values = Float64Array.of(1, 3, 4, 8);
    expect([1, 4, 8, 0, 5, 9].map((v) => indexIn(values, v))).toEqual([0, 2, 3, -1, -1, -1]);
    expect(indexIn(values, 8, 3)).toBe(-1);
    expect(indexIn([], 1)).toBe(-1);
  });
});
