import { describe, expect, it } from "vitest";
import { numberFormatter } from "../../src/format/format.ts";
import { shareFormatter } from "../../src/format/share.ts";

describe("automatic share formatting", () => {
  const format = shareFormatter("en-US");

  it.each([
    [0, "0%"],
    [-0, "0%"],
    [1, "100%"],
    [0.004, "0.4%"],
    [0.0003, "0.03%"],
    [0.00001, "0.001%"],
    [0.000004, "<0.001%"],
    [0.99996, "99.996%"],
    [0.9999999, ">99.999%"],
    [0.5, "50%"],
    [0.075, "7.5%"],
    [0.12345, "12.3%"],
    [0.00005, "0.01%"],
    [0.9995, "99.95%"],
    [0.99949, "99.9%"],
    [1.00004, "100.004%"],
    [1.5, "150%"],
    [-0.0003, "-0.03%"],
    [-0.000004, ">-0.001%"],
    [-Number.MIN_VALUE, ">-0.001%"],
    [1 - Number.EPSILON / 2, ">99.999%"],
    [Number.MIN_VALUE, "<0.001%"],
  ])("writes %s as %s", (value, expected) => {
    expect(format(value)).toBe(expected);
  });

  it("keeps the locale's decimal separator and percent spacing", () => {
    const comma = shareFormatter("de-DE");
    expect(comma(0.0003)).toBe("0,03 %");
    expect(comma(1)).toBe("100 %");
    expect(comma(0.000004)).toBe("<0,001 %");
    expect(comma(-1e-300)).toBe(">-0,001 %");
  });

  it("leaves user-specified percent formats alone", () => {
    const own = numberFormatter({ style: "percent", maximumFractionDigits: 1 }, "en-US");
    expect(own(0.0003)).toBe("0%");
    expect(own(0.99996)).toBe("100%");
  });
});
