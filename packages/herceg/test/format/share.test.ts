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
    [0.00000123, "0.0001%"],
    [0.99996, "99.996%"],
    [0.9999999, "99.99999%"],
    [0.5, "50%"],
    [0.075, "7.5%"],
    [0.12345, "12.3%"],
    [0.0000499, "0.005%"],
    [0.00005, "0.01%"],
    [0.0004999, "0.05%"],
    [0.0005, "0.1%"],
    [0.9995, "99.95%"],
    [0.99949, "99.9%"],
    [1.00004, "100.004%"],
    [1.5, "150%"],
    [-0.0003, "-0.03%"],
    [-0.00005, "-0.01%"],
    [1 - Number.EPSILON / 2, "99.99999999999999%"],
    [1e-308, `0.${"0".repeat(305)}1%`],
    [5e-309, `0.${"0".repeat(305)}1%`],
    [Number.MIN_VALUE, `0.${"0".repeat(320)}1%`],
  ])("writes %s as %s", (value, expected) => {
    expect(format(value)).toBe(expected);
  });

  it("keeps the locale's decimal separator and percent spacing", () => {
    const comma = shareFormatter("de-DE");
    expect(comma(0.0003)).toBe("0,03 %");
    expect(comma(0.99996)).toBe("99,996 %");
    expect(comma(0.004)).toBe("0,4 %");
    expect(comma(0)).toBe("0 %");
    expect(comma(1)).toBe("100 %");
  });

  it("leaves user-specified percent formats alone", () => {
    const own = numberFormatter({ style: "percent", maximumFractionDigits: 1 }, "en-US");
    expect(own(0.0003)).toBe("0%");
    expect(own(0.99996)).toBe("100%");
  });
});
