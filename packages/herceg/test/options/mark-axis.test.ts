import { expect, it } from "vitest";
import { loadSpec } from "../../src/from-spec.ts";
import * as hg from "../../src/index.ts";
import * as names from "../../src/options/names.ts";
import { contractTest } from "../helpers/contracts.ts";

const data = hg.table({ x: [1, 2], y: [3, 4], c: ["A", "B"], low: [1, 2], high: [5, 6] });
const size = { width: 300, height: 200 };
const cases = {
  line: { x: "x", y: "y" },
  area: { x: "x", y: "y" },
  bar: { x: "c", y: "y" },
  point: { x: "x", y: "y" },
  candlestick: { x: "x", open: "low", high: "high", low: "low", close: "y" },
  errorbar: { x: "x", y1: "low", y2: "high" },
  rug: { x: "x" },
  segment: { x: "x", y: ["low", "high"] },
  histogram: { x: "x" },
  boxplot: { x: "c", y: "y" },
  boxen: { x: "c", y: "y" },
  violin: { x: "c", y: "y" },
  waterfall: { x: "c", y: "y" },
  rule: { y: 2 },
  region: { y1: 1, y2: 2 },
  text: { x: 1, y: 2, label: "Note" },
  custom: { x: "x", y: "y", draw: () => [] },
} as const;

const builders = {
  line: hg.line,
  area: hg.area,
  bar: hg.bar,
  point: hg.point,
  candlestick: hg.candlestick,
  errorbar: hg.errorbar,
  rug: hg.rug,
  segment: hg.segment,
  histogram: hg.histogram,
  boxplot: hg.boxplot,
  boxen: hg.boxen,
  violin: hg.violin,
  waterfall: hg.waterfall,
  rule: hg.rule,
  region: hg.region,
  text: hg.text,
  custom: hg.custom,
};

/** Builders called from untyped JavaScript, so invalid axis values reach runtime validation. */
function make(type: keyof typeof cases, axis: unknown): hg.ChartMark {
  const builder = builders[type] as (data: unknown, options: unknown) => hg.ChartMark;
  const options = { ...cases[type], axis };
  return ["rule", "region", "text"].includes(type)
    ? (builders[type] as (options: unknown) => hg.ChartMark)(options)
    : builder(data, options);
}
/** How a mark's `axis` naming no value axis of a chart without `yAxes` is refused. */
const refusal = (type: string, value: unknown) =>
  typeof value === "string" && value !== ""
    ? {
        code: "unknown-reference",
        message: `${type} axis: unknown value axis ${JSON.stringify(value)}; use "left" or "right", or declare it in yAxes`,
      }
    : {
        code: "invalid-option",
        message: `${type} axis: ${typeof value === "string" ? 'unknown value ""; use "left" or "right"' : `expected text; received ${value}`}`,
      };

contractTest("mark.axis.unknown.options", () => {
  // Keep this exhaustive when another builder starts taking axis.
  const accepting = Object.entries(names)
    .filter(([, [keys]]) => keys.includes(" axis:"))
    .map(([name]) => name.replace(/_NAMES$/, "").toLowerCase())
    .sort();
  expect(accepting).toEqual(Object.keys(cases).sort());
  for (const type of Object.keys(cases) as (keyof typeof cases)[])
    for (const value of ["right2", "", null, 2, false, NaN, Infinity]) {
      // Text naming no axis waits for the chart, which knows its axes; each chart given the mark refuses it.
      const mark = typeof value === "string" ? make(type, value) : undefined;
      for (let attempt = 0; attempt < 2; attempt++)
        expect(
          () => (mark ? hg.renderToSVG({ ...size, marks: [mark] }) : make(type, value)),
          type,
        ).toThrow(
          expect.objectContaining({
            ...refusal(type, value),
            phase: "validate",
            path: "axis",
          }),
        );
    }
});

contractTest("mark.axis.unknown.spec", () => {
  for (const [type, options] of Object.entries(cases)) {
    if (type === "custom") continue; // Custom draw callbacks have no portable spec.
    expect(
      () => loadSpec({ marks: [{ ...options, type, axis: "right2" }] } as never),
      type,
    ).toThrow(
      expect.objectContaining({
        ...refusal(type, "right2"),
        phase: "validate",
        path: "marks[0].axis",
      }),
    );
  }
});

it("Novi's line refuses right2 until yAxes declares it, and keeps both existing axes", () => {
  const months = hg.table({ month: ["Jan", "Feb"], rate: [1, 2] });
  const mark = hg.line(months, { x: "month", y: "rate", axis: "right2" });
  expect(() => hg.renderToSVG({ ...size, marks: [mark] })).toThrow(
    refusal("line", "right2").message,
  );
  const yAxes = [{ name: "right2", place: { side: "right" } }] as const;
  for (const type of Object.keys(cases) as (keyof typeof cases)[]) {
    for (const axis of [undefined, "left", "right"])
      expect(
        () => hg.renderToSVG({ ...size, marks: [make(type, axis)] }),
        `${type} ${axis}`,
      ).not.toThrow();
    // Marks that place values along y take a declared axis.
    if (type !== "rug" && type !== "histogram")
      expect(
        () => hg.renderToSVG({ ...size, yAxes, marks: [make(type, "right2")] }),
        `${type} right2`,
      ).not.toThrow();
  }
});
