import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { markKey } from "../../src/marks/hidden.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const size = { width: 400, height: 300 };

function drawn(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(size.width, size.height, 1);
  model.scene(estimateText);
  return model;
}

const reported = (config: Omit<ChartConfig, "width" | "height">) =>
  renderToSVG({ ...size, ...config }, { report: true }).reports[0]!.marks;

const missingValue = (field: string, count = 1) => ({
  reason: "missing-value",
  unit: "row",
  count,
  field,
});
const missingCategory = (field: string, count = 1) => ({
  reason: "missing-category",
  unit: "row",
  count,
  field,
});

describe.each([
  ["boxplot", boxplot],
  ["violin", violin],
  ["boxen", boxen],
] as const)("%s", (_, mark) => {
  it("counts rows without a number, NaN or missing from a nullable column", () => {
    const rows = table({
      g: category(["a", "a", "a", "b", "b", "b"]),
      v: [1, Number.NaN, 3, 4, null, 6],
    });
    expect(reported({ marks: [mark(rows, { x: "g", y: "v" })] })).toEqual([
      { mark: 0, omissions: [missingValue("v", 2)] },
    ]);
  });

  it("counts rows without a category, then without a series value, then without a number", () => {
    const rows = table({
      g: category(["a", null, "a", "b", null]),
      s: category(["p", "p", null, "q", null]),
      v: [1, 2, 3, Number.NaN, Number.NaN],
    });
    expect(
      reported({ marks: [mark(rows, { y: "g", x: "v", series: "s" })] })[0]!.omissions,
    ).toEqual([missingCategory("g", 2), missingCategory("s"), missingValue("v")]);
  });

  it("counts nothing of a series the legend hides, and rows in no facet panel once", () => {
    const rows = table({
      g: category(["a", "a", "a", "a"]),
      s: category(["p", "q", "q", "p"]),
      v: [Number.NaN, Number.NaN, 2, 1],
      f: category(["x", "x", "y", null]),
    });
    const model = drawn({
      marks: [mark(rows, { x: "g", y: "v", series: "s", id: "m" })],
      facet: facet("f"),
    });
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("f"), missingValue("v", 2)]);
    model.hidden.add(JSON.stringify(["m", "q"]));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("f"), missingValue("v")]);
  });
});

describe("precomputed box plots", () => {
  it("count a box missing a statistic, by the first missing", () => {
    const boxes = table({
      g: category(["a", "b", "c"]),
      low: [0, 0, Number.NaN],
      q1: [1, 1, 1],
      median: [2, Number.NaN, 2],
      q3: [3, 3, 3],
      high: [4, 4, 4],
    });
    const mark = boxplot(boxes, {
      x: "g",
      low: "low",
      q1: "q1",
      median: "median",
      q3: "q3",
      high: "high",
    });
    expect(reported({ marks: [mark] })[0]!.omissions).toEqual([
      missingValue("median"),
      missingValue("low"),
    ]);
  });
});

describe("on a log axis", () => {
  it("histograms count the rows of bins starting at or below zero", () => {
    const rows = table({ v: [-2, -1, 2, 3] });
    const marks = [histogram(rows, { x: "v", bins: [-3, 0, 1, 4] })];
    expect(reported({ marks, x: { type: "log" } })[0]!.omissions).toEqual([
      { reason: "non-positive-log", unit: "row", count: 2, field: "v" },
    ]);
  });

  it.each([
    ["boxplot", boxplot],
    ["violin", violin],
  ] as const)("%s count the rows of groups whose median is at or below zero", (_, mark) => {
    const rows = table({ g: category(["a", "a", "a", "b", "b"]), v: [-2, -1, 3, 5, 50] });
    const marks = [mark(rows, { x: "g", y: "v" })];
    expect(reported({ marks, y: { type: "log" } })[0]!.omissions).toEqual([
      { reason: "non-positive-log", unit: "row", count: 3, field: "v" },
    ]);
  });
});

describe("weights summed past the largest double", () => {
  it("count the rows of a bin measuring no number", () => {
    const rows = table({ v: [1, 1, 5], w: [Number.MAX_VALUE, Number.MAX_VALUE, 1] });
    const marks = [histogram(rows, { x: "v", weight: "w", bins: [0, 2, 6] })];
    expect(reported({ marks })[0]!.omissions).toEqual([
      { reason: "overflow", unit: "row", count: 2, field: "w" },
    ]);
  });

  it("count every binned row of a share of such a total", () => {
    const rows = table({ v: [1, 1, 5], w: [Number.MAX_VALUE, Number.MAX_VALUE, 1] });
    const marks = [histogram(rows, { x: "v", weight: "w", bins: [0, 2, 6], normalize: "percent" })];
    expect(reported({ marks })[0]!.omissions).toEqual([
      { reason: "overflow", unit: "row", count: 3, field: "w" },
    ]);
  });
});

describe("precomputed boxes on a log axis", () => {
  it("count a box as its one row, whatever its count", () => {
    const boxes = table({
      g: category(["a", "b"]),
      low: [-5, 1],
      q1: [-4, 2],
      median: [-3, 3],
      q3: [-2, 4],
      high: [-1, 5],
      n: [100, 100],
    });
    const stats = { low: "low", q1: "q1", median: "median", q3: "q3", high: "high", count: "n" };
    const marks = [boxplot(boxes, { x: "g", ...stats } as never)];
    expect(reported({ marks, y: { type: "log" } })[0]!.omissions).toEqual([
      { reason: "non-positive-log", unit: "row", count: 1, field: "median" },
    ]);
  });
});

describe("bins measuring no number", () => {
  const big = Number.MAX_VALUE;
  it.each([
    ["a share of an overflowing total, on a log axis", { normalize: "percent" }, [-1, 2, 2], 1, 2],
    ["a filled stack's overflowing total", { stack: "fill", series: "s" }, [2, 2, 2], 0, 3],
    ["a stack's overflowing top", { stack: true, series: "s" }, [2, 2, 2], 0, 1],
    [
      "shares of an overflowing total of every series",
      { normalize: "probability", commonNorm: true, series: "s" },
      [2, 2, 2],
      0,
      3,
    ],
  ] as const)("count the rows of %s", (_, options, v, log, overflow) => {
    const rows = table({ v, w: [1, big, big], s: category(["a", "a", "b"]) });
    const marks = [histogram(rows, { x: "v", weight: "w", bins: [-2, 1, 3], ...options } as never)];
    const omissions = reported({ marks, ...(log > 0 && { x: { type: "log" } }) })[0]!.omissions;
    expect(omissions).toEqual([
      ...(log > 0 ? [{ reason: "non-positive-log", unit: "row", count: log, field: "v" }] : []),
      { reason: "overflow", unit: "row", count: overflow, field: "w" },
    ]);
  });

  it("count a bin too narrow for its count", () => {
    const rows = table({ v: [5e-310] });
    const marks = [histogram(rows, { x: "v", bins: [0, 1e-309], normalize: "frequency" })];
    expect(reported({ marks })[0]!.omissions).toEqual([
      { reason: "overflow", unit: "row", count: 1, field: "v" },
    ]);
  });

  it("place polygons at their bins' centers on a log axis", () => {
    const rows = table({ v: [2, 4] });
    const marks = [histogram(rows, { x: "v", bins: [-1, 3, 5], element: "poly" })];
    expect(reported({ marks, x: { type: "log" } })[0]!.omissions).toEqual([]);
  });
});

describe("fields named twice", () => {
  it("count a row once, as the first field names it", () => {
    const boxes = table({ g: category(["a", "b"]), v: [1, Number.NaN] });
    const stats = { low: "v", q1: "v", median: "v", q3: "v", high: "v" } as const;
    expect(reported({ marks: [boxplot(boxes, { x: "g", ...stats })] })[0]!.omissions).toEqual([
      missingValue("v"),
    ]);
    const rows = table({ g: category(["a", null]), v: [1, 2] });
    expect(
      reported({ marks: [boxplot(rows, { x: "g", y: "v", series: "g" })] })[0]!.omissions,
    ).toEqual([missingCategory("g")]);
  });
});

describe("histograms", () => {
  it("count rows without a number, NaN or missing from a nullable column", () => {
    const rows = table({ v: [1, Number.NaN, 3, null, 5] });
    expect(reported({ marks: [histogram(rows, { x: "v" })] })).toEqual([
      { mark: 0, omissions: [missingValue("v", 2)] },
    ]);
  });

  it("count rows without a series value, then a number, then a weight, or of a negative one", () => {
    const rows = table({
      v: [1, Number.NaN, 3, 4, 5, Number.NaN],
      s: category(["a", "a", null, "b", "b", "b"]),
      w: [1, Number.NaN, 1, Number.NaN, -2, 1],
    });
    expect(
      reported({ marks: [histogram(rows, { y: "v", series: "s", weight: "w" })] })[0]!.omissions,
    ).toEqual([
      missingCategory("s"),
      missingValue("v", 2),
      missingValue("w"),
      { reason: "negative", unit: "row", count: 1, field: "w" },
    ]);
  });

  it("count values outside bins given as asked, not left out", () => {
    const rows = table({ v: [1, 2, 50] });
    expect(reported({ marks: [histogram(rows, { x: "v", bins: [0, 5, 10] })] })).toEqual([
      { mark: 0, omissions: [] },
    ]);
  });

  it("count each facet panel's rows, those in no panel once, and none of a series hidden", () => {
    const rows = table({
      v: [Number.NaN, Number.NaN, 2, 1, 3],
      s: category(["a", "b", "b", "a", "a"]),
      f: category(["x", "y", "y", "x", null]),
    });
    const model = drawn({
      marks: [histogram(rows, { x: "v", series: "s", id: "h" })],
      facet: facet("f"),
    });
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("f"), missingValue("v", 2)]);
    model.hidden.add(JSON.stringify(["h", "b"]));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("f"), missingValue("v")]);
  });
});

describe("rows without a series value", () => {
  it.each([
    ["histogram", (t: never) => histogram(t, { x: "v", series: "s", id: "m" })],
    ["boxplot", (t: never) => boxplot(t, { x: "g", y: "v", series: "s", id: "m" })],
  ] as const)("count in a %s whose every series the legend hides", (_, make) => {
    const rows = table({ g: category(["a", "a"]), v: [1, 2], s: category(["p", null]) });
    const model = drawn({ marks: [make(rows as never)] });
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("s")]);
    model.hidden.add(JSON.stringify(["m", "p"]));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("s")]);
    // Hidden whole, it counts nothing.
    model.hidden.add(markKey("m"));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });
});

describe("series shown explicitly in a hidden mark", () => {
  it.each([
    ["histogram", (t: never) => histogram(t, { x: "v", series: "s", id: "m", panel: "b" })],
    ["boxplot", (t: never) => boxplot(t, { x: "g", y: "v", series: "s", id: "m", panel: "b" })],
    ["violin", (t: never) => violin(t, { x: "g", y: "v", series: "s", id: "m", panel: "b" })],
    ["boxen", (t: never) => boxen(t, { x: "g", y: "v", series: "s", id: "m", panel: "b" })],
  ] as const)("count a %s's shown series losses", (_, make) => {
    const rows = table({ g: category(["a", "a"]), v: [1, Number.NaN], s: category(["p", "p"]) });
    const layout = panels([{ id: "a" }, { id: "b" }]);
    const model = drawn({ marks: [make(rows as never)], panels: layout });
    model.hidden.add(markKey("m"));
    model.hidden.panels = layout.visibility(model.hidden, [JSON.stringify(["m", "p"])], true, "b");
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingValue("v")]);
  });

  it.each([
    ["histogram", (t: never) => histogram(t, { x: "v", series: "s", id: "m", panel: "b" })],
    ["boxplot", (t: never) => boxplot(t, { x: "g", y: "v", series: "s", id: "m", panel: "b" })],
  ] as const)("suppress a %s's losses belonging to what stays hidden", (_, make) => {
    const rows = table({
      g: category(["a", "a", "a", "a"]),
      v: [1, Number.NaN, Number.NaN, Number.NaN],
      s: category(["p", "p", "q", null]),
    });
    const layout = panels([{ id: "a" }, { id: "b" }]);
    const model = drawn({ marks: [make(rows as never)], panels: layout });
    model.hidden.add(markKey("m"));
    model.hidden.panels = layout.visibility(model.hidden, [JSON.stringify(["m", "p"])], true, "b");
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingValue("v")]);
  });
});

describe("whole-mark visibility in one panel", () => {
  it("invalidates omissions when every series was already hidden", () => {
    const rows = table({ v: [1, 2], s: category(["p", null]) });
    const layout = panels([{ id: "a" }, { id: "b" }]);
    const model = drawn({
      marks: [histogram(rows, { x: "v", series: "s", id: "m", panel: "b" })],
      panels: layout,
    });
    model.hidden.panels = layout.visibility(model.hidden, [JSON.stringify(["m", "p"])], false, "b");
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("s")]);
    model.hidden.panels = layout.visibility(model.hidden, [markKey("m")], false, "b");
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([]);
    model.hidden.panels = layout.visibility(model.hidden, [markKey("m")], true, "b");
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("s")]);
  });
});

describe("a mark of no series at all", () => {
  it("counts its rows as the chart keeps missing categories", () => {
    const rows = table({
      g: category([null]),
      s: category(["a"]),
      v: [Number.NaN],
      f: category(["p"]),
    });
    const model = new ChartModel(
      {
        locale: "en-US",
        fields: [{ match: "g", includeMissingCategory: true, missing: "(none)" }],
        marks: [boxplot(rows, { x: "g", y: "v", series: "s" })],
        facet: facet("f"),
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(size.width, size.height, 1);
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([missingValue("v")]);
  });
});

describe("a facet panel of rows without a series value", () => {
  it("counts them, though no series has rows there", () => {
    const rows = table({ v: [1, 2], s: category(["a", null]), f: category(["x", "y"]) });
    const model = drawn({ marks: [histogram(rows, { x: "v", series: "s" })], facet: facet("f") });
    expect(model.omissions()[0]!.omissions).toEqual([missingCategory("s")]);
  });
});

describe("facet panels sharing bins", () => {
  it("count each panel's rows", () => {
    const rows = table({ v: [1, Number.NaN], f: category(["p", "q"]) });
    expect(reported({ marks: [histogram(rows, { x: "v" })], facet: facet("f") })).toEqual([
      { mark: 0, omissions: [missingValue("v")] },
    ]);
  });
});

describe("rows in no facet panel", () => {
  it.each([
    ["hexagonal bins", (t: never) => hexbin(t, { x: "x", y: "y" })],
    ["2D histograms", (t: never) => histogram(t, { x: "x", y: "y" })],
  ] as const)("count once in %s, beside each panel's own", (_, make) => {
    const rows = table({
      x: [1, 2, 3, 4, 5],
      y: [1, 2, 3, 4, Number.NaN],
      f: category(["p", "q", null, "p", "q"]),
    });
    expect(reported({ marks: [make(rows as never)], facet: facet("f") })[0]!.omissions).toEqual([
      missingCategory("f"),
      missingValue("y"),
    ]);
  });
});

describe("2D histograms", () => {
  it("count rows without x, then without y, then without a weight, or of a negative one", () => {
    const rows = table({
      x: [1, Number.NaN, 3, 4, 5, Number.NaN],
      y: [1, 2, null, 4, 5, Number.NaN],
      w: [1, 1, 1, Number.NaN, -1, 1],
    });
    expect(reported({ marks: [histogram(rows, { x: "x", y: "y", weight: "w" })] })).toEqual([
      {
        mark: 0,
        omissions: [
          missingValue("x", 2),
          missingValue("y"),
          missingValue("w"),
          { reason: "negative", unit: "row", count: 1, field: "w" },
        ],
      },
    ]);
  });

  it("count rows of no pair, where no bins could be made", () => {
    const rows = table({ x: [1, Number.NaN], y: [Number.NaN, 2] });
    expect(reported({ marks: [histogram(rows, { x: "x", y: "y" })] })[0]!.omissions).toEqual([
      missingValue("x"),
      missingValue("y"),
    ]);
  });
});
