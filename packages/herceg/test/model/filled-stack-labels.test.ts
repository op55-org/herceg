import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { text } from "../../src/marks/text.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { LabelsGeometry, TextGeometry } from "../../src/scene/scene.ts";
import type { BarStack, StackSpec } from "../../src/spec/spec.ts";

function labels(config: ChartConfig): string[] {
  const model = new ChartModel(
    { locale: "en-US", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(600, 400, 1);
  return model
    .scene(estimateText)
    .panels[0]!.marks.flatMap((g) =>
      g.kind === "text"
        ? [...(g as TextGeometry).labels]
        : g.kind === "labels"
          ? (g as LabelsGeometry).items.map((item) => item.text)
          : [],
    );
}
const rows = (values: number[]) =>
  table({
    x: ["A", "A"],
    series: ["big", "small"],
    v: new Float64Array(values),
  });
const areaRows = (a: number, b: number) => table({ t: [0, 1], a: [a, a], b: [b, b] });
const value = [{ value: true }] as const;

describe("filled stack labels", () => {
  for (const horizontal of [false, true]) {
    for (const stack of ["fill", { offset: "fill" }] satisfies (BarStack | StackSpec)[]) {
      it(`writes Novi's bar shares ${horizontal ? "horizontally" : "vertically"}, stack ${JSON.stringify(stack)}`, () => {
        for (const [values, expected] of [
          [
            [13_743.64, 6_954.61],
            ["66.4%", "33.6%"],
          ],
          [[99_996, 4], ["99.996%"]],
        ] as const) {
          const data = rows([...values]);
          const xy = horizontal
            ? ({ y: "x", x: "v", orient: "y" } as const)
            : ({ x: "x", y: "v" } as const);
          const mark = bar(data, { ...xy, series: "series", stack, labels: true });
          expect(labels({ marks: [mark] })).toEqual(expected);
          const svg = renderToSVG(
            { marks: [mark], width: 400, height: 300, locale: "en-US" },
            { tooltip: "title" },
          );
          for (const label of expected) {
            expect(svg).toContain(`>${label}</text>`);
            expect(svg).toContain(`${label} share`);
          }
        }
      });
    }
  }

  it("uses the chart's locale and keeps a user's format and source field labels", () => {
    const data = rows([13_743.64, 6_954.61]);
    const options = { x: "x", y: "v", series: "series", stack: "fill" } as const;
    expect(labels({ locale: "de-DE", marks: [bar(data, { ...options, labels: true })] })).toEqual([
      "66,4\u00a0%",
      "33,6\u00a0%",
    ]);
    expect(
      labels({
        marks: [bar(data, { ...options, labels: { format: { maximumFractionDigits: 3 } } })],
      }),
    ).toEqual(["0.664", "0.336"]);
    expect(
      labels({ marks: [bar(data, { ...options, labels: { format: { number: ".2f" } } })] }),
    ).toEqual(["0.66", "0.34"]);
    expect(labels({ marks: [bar(data, { ...options, labels: { field: "v" } })] })).toEqual([
      "13,743.64",
      "6,954.61",
    ]);
  });

  it("writes automatic value parts as shares, including styled parts and inherited displays", () => {
    const data = rows([13_743.64, 6_954.61]);
    const options = { x: "x", y: "v", series: "series", stack: { offset: "fill" } } as const;
    const fields = { v: { format: { number: ".2f" } } } as const;
    for (const content of [value, [{ value: true, style: { fontWeight: 600 } }]] as const) {
      expect(labels({ fields, marks: [bar(data, { ...options, labels: { content } })] })).toEqual([
        "66.4%",
        "33.6%",
      ]);
    }
    expect(labels({ fields, marks: [bar(data, { ...options, labels: true })] })).toEqual([
      "66.4%",
      "33.6%",
    ]);
    expect(
      labels({
        marks: [
          bar(data, {
            ...options,
            labels: { content: [{ value: true, format: { number: ".1f" } }] },
          }),
        ],
      }),
    ).toEqual(["0.7", "0.3"]);
  });

  for (const horizontal of [false, true]) {
    it(`writes values at filled area edges as shares along ${horizontal ? "y" : "x"}`, () => {
      const data = areaRows(13_743.64, 6_954.61);
      const xy = horizontal
        ? ({ y: "t", x: ["a", "b"], orient: "y" } as const)
        : ({ x: "t", y: ["a", "b"] } as const);
      const options = { ...xy, stack: { offset: "fill" } } as const;
      const config = (content = value, locale = "en-US"): ChartConfig => ({
        locale,
        marks: [area(data, { ...options, labels: { at: "last", content, overlap: "show" } })],
      });
      expect(labels(config()).sort()).toEqual(["100%", "66.4%"]);
      expect(labels(config(value, "de-DE")).sort()).toEqual(["100\u00a0%", "66,4\u00a0%"]);
      expect(
        labels({
          marks: [
            area(data, {
              ...options,
              labels: {
                at: "last",
                content: [{ value: true, format: { number: ".1f" } }],
                overlap: "show",
              },
            }),
          ],
        }).sort(),
      ).toEqual(["0.7", "1.0"]);
      // Text following the same filled area reads the same normalized edge.
      expect(
        labels({
          marks: [
            area(data, { ...options, id: "stack" }),
            text({
              from: { mark: "stack", at: "last" },
              label: { content: value, overlap: "show" },
            }),
          ],
        }).sort(),
      ).toEqual(["100%", "66.4%"]);
    });
  }

  it("keeps nonzero and nearly whole area shares distinct from their endpoints", () => {
    for (const [a, b, expected] of [
      [99_996, 4, "99.996%"],
      [0.0001, 99.9999, "<0.001%"],
      [99.9999, 0.0001, ">99.999%"],
    ] as const) {
      expect(
        labels({
          marks: [
            area(areaRows(a, b), {
              x: "t",
              y: ["a", "b"],
              stack: "fill",
              labels: { at: "last", content: value, overlap: "show" },
            }),
          ],
        }),
      ).toContain(expected);
    }
  });
});
