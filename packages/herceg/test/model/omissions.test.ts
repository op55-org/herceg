import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { graph } from "../../src/marks/graph.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { radar } from "../../src/marks/radar.ts";
import { rug } from "../../src/marks/rug.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type { RasterGeometry } from "../../src/scene/scene.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const size = { width: 480, height: 300 };
const desc = (svg: string) => svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? "";

/** The SVG of `options` and their one report. */
function reported(options: Omit<StaticOptions, "width" | "height">) {
  const { output, reports } = renderToSVG({ ...size, ...options }, { report: true });
  expect(reports).toHaveLength(1);
  return { svg: output, report: reports[0]!, description: desc(output) };
}

describe("what a chart leaves out", () => {
  it("counts bars of several rows drawn over each other at one place", () => {
    const rows = table({
      x: ["a", "a", "a", "a", "b", "b", "a"],
      t: [1, 1, 1, 1, 2, 2, 1],
      late: [2, 2, 2, 2, 1, 1, 2],
      s: ["p", "p", "q", "q", "p", "q", "p"],
      v: [5, 3, -2, 0, 4, 4, Number.NaN],
      w: [1, 1, 1, 1, 1, 1, 1],
    });
    // a's 3 over its 5 and b's 4 over its 4; its -2 hangs alone, 0 draws nothing, and NaN is left out.
    const cases = [
      [{ x: "x", y: "v" }, 2],
      [{ x: "v", y: "x" }, 2],
      [{ x: "t", y: "v" }, 2],
      [{ x: "late", y: "v" }, 2],
      [{ x: "x", y: "v", series: "s" }, 1],
      [{ x: "x", y: "v", series: "s", dodge: false }, 1],
      [{ x: "x", y: ["v", "w"] }, 7],
      [{ x: "x", y: "v", stack: true }, 0],
    ] as const;
    for (const [options, count] of cases) {
      const { report, description } = reported({ marks: [bar(rows, options as never)] });
      const over = report.marks[0]!.omissions.filter(({ reason }) => reason === "overlapping");
      const named = JSON.stringify(options);
      expect(
        over.map((omission) => omission.count),
        named,
      ).toEqual(count > 0 ? [count] : []);
      expect(description.includes("Drawn over others at one place: "), named).toBe(count > 0);
    }
  });

  it.each(["line", "bar"] as const)(
    "%s: reserved positions leave missing split and facet fields accountable",
    (type) => {
      const t = table({ x: category(["A", null]), g: category(["one", null]), v: [1, 2] });
      const marks = (series: "g" | "x" | false) => [
        type === "line" ? line(t, { x: "x", y: "v", series }) : bar(t, { x: "x", y: "v", series }),
      ];
      for (const split of ["g", "x"] as const) {
        for (const faceted of [false, true]) {
          const { report } = reported({
            x: { domain: ["A", null] },
            facet: faceted ? facet(split) : undefined,
            marks: marks(faceted ? false : split),
          });
          expect(report.marks, `${split}, facet: ${faceted}`).toEqual([
            {
              mark: 0,
              omissions: [{ reason: "missing-category", unit: "row", count: 1, field: split }],
            },
          ]);
        }
      }
    },
  );

  it("bars: a row without a category is out of the count, the range, and the last value", () => {
    // The missing category's row holds the largest and the last value.
    const t = table({ g: category(["A", "B", null]), v: [1, 2, 9] });
    const { report, description } = reported({ marks: [bar(t, { x: "g", y: "v" })] });
    expect(report).toEqual({
      revision: 0,
      marks: [
        {
          mark: 0,
          omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "g" }],
        },
      ],
    });
    expect(description).toContain("v: 2 points, from 1 to 2, last 2.");
    expect(description).toContain("Not drawn: 1 row missing g.");
  });

  // A whole sorted column, a series' rows of a long table, and positions
  // tested row by row are each read by a loop of their own; values holding
  // an infinity are read again by the general one.
  it.each([
    ["NaN", Number.NaN, Number.NaN],
    ["infinities", Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
  ])(
    "lines: values missing as %s are out of the count, the range, and the last value",
    (_, a, b) => {
      const v = [1, a, 3, b, 2, a];
      const long = table({
        x: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5],
        g: category(v.flatMap(() => ["one", "other"])),
        v: v.flatMap((y) => [y, 7]),
      });
      const cases = [
        { named: "v", mark: line(table({ x: [0, 1, 2, 3, 4, 5], v }), { x: "x", y: "v" }) },
        { named: "v", mark: line(table({ x: [5, 0, 4, 1, 3, 2], v }), { x: "x", y: "v" }) },
        { named: "one", mark: line(long, { x: "x", y: "v", series: "g" }) },
      ];
      for (const { named, mark } of cases) {
        const { report, description } = reported({ marks: [mark] });
        expect(report.marks[0]!.omissions).toEqual([
          { reason: "missing-value", unit: "row", count: 3, field: "v" },
        ]);
        expect(description).toContain(`${named}: 3 points, from 1 to 3, last 2.`);
      }
    },
  );

  it("graph: rows no link is made of count by reason, a facet panel's own once", () => {
    const t = table({
      from: category(["a", null, "a", "a", "a", "a", "b", "b"]),
      to: category(["b", "b", null, "b", "b", "b", "c", "c"]),
      v: [1, 1, 1, Number.NaN, -2, 0, 1e308, 1e308],
      day: category(["Mon", "Mon", "Tue", "Mon", "Tue", "Mon", "Mon", "Tue"]),
    });
    const marks = [graph(t, { source: "from", target: "to", value: "v" })];
    const omissions = [
      { reason: "missing-category", unit: "row", count: 1, field: "from" },
      { reason: "missing-category", unit: "row", count: 1, field: "to" },
      { reason: "missing-value", unit: "row", count: 1, field: "v" },
      { reason: "negative", unit: "row", count: 1, field: "v" },
      { reason: "overflow", unit: "row", count: 2, field: "v" },
    ];
    const { report, description } = reported({ marks });
    // A zero is a link of nothing.
    expect(report.marks).toEqual([{ mark: 0, omissions }]);
    expect(description).toContain("2 rows adding up to a total too large to represent.");
    expect(reported({ marks, facet: facet("day") }).report.marks).toEqual([{ mark: 0, omissions }]);
  });

  it("heatmap: a cell's later row replaces the earlier, whose value the key leaves out", () => {
    const cells = table({
      x: category(["p", "p", "q"]),
      y: category(["u", "u", "u"]),
      c: [9, 1, 5],
    });
    const { report, description } = reported({
      marks: [heatmap(cells, { x: "x", y: "y", color: "c" })],
    });
    expect(report.marks).toEqual([
      { mark: 0, omissions: [{ reason: "replaced", unit: "row", count: 1 }] },
    ]);
    expect(description).toContain("2 cells in 2 columns and 1 row");
    expect(description).toContain("Color shows c from 1 to 5.");
    expect(description).toContain("Not drawn: 1 row replaced by later data.");
  });

  it.each(["last", "mean"] as const)(
    "a faceted row view's heatmap key spans each panel's reduced cells (%s)",
    (reduce) => {
      const cells = table({
        x: category(["a", "a", "a"]),
        y: category(["u", "u", "u"]),
        c: [1, 9, 99],
        f: category(["p", "q", "q"]),
      });
      const view = rowView(cells, { filter: col("c").lt(99) });
      const { report, description } = reported({
        marks: [heatmap(view, { x: "x", y: "y", color: "c", reduce })],
        facet: facet("f"),
      });
      expect(report.marks[0]!.omissions).toEqual([]);
      expect(description).toContain("2 cells");
      expect(description).toContain("Color shows c from 1 to 9.");
    },
  );

  it("sankey: one flow closing a cycle, summed from three rows", () => {
    const flows = table({
      from: category(["a", "b", "b", "b"]),
      to: category(["b", "a", "a", "a"]),
      n: [5, 1, 1, 1],
    });
    const { report, description } = reported({
      marks: [sankey(flows, { source: "from", target: "to", value: "n" })],
    });
    expect(report.marks).toEqual([
      {
        mark: 0,
        omissions: [{ reason: "cycle", unit: "flow", count: 1, sourceRows: 3 }],
      },
    ]);
    expect(description).toContain("Not drawn: 1 flow closing a cycle (3 rows).");
  });

  describe("radar: several rows at one spoke", () => {
    const spokes = (scores: number[]) =>
      table({ skill: category(["a", "a", "b", "c"]), score: scores });

    it("keeps the last, and counts the rows it replaced", () => {
      const { report, description } = reported({
        marks: [radar(spokes([1, 9, 5, 5]), { category: "skill", value: "score" })],
      });
      expect(report.marks).toEqual([
        { mark: 0, omissions: [{ reason: "replaced", unit: "row", count: 1 }] },
      ]);
      expect(description).toContain("Highest: a 9.");
      expect(description).toContain("Not drawn: 1 row replaced by later data.");
    });
  });
});

/** A chart model of `config`, drawn once. */
function drawn(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(size.width, size.height, 1);
  model.scene(estimateText);
  return model;
}

const missing = (field: string, count = 1) => ({
  reason: "missing-category",
  unit: "row",
  count,
  field,
});

describe("which rows count", () => {
  it("rows `where` leaves out are not counted, whatever they lack", () => {
    const rows = table({ x: [1, 2, 3], v: [1, 2, 9], s: category(["a", "a", null]) });
    const { report } = reported({
      marks: [line(rows, { x: "x", y: "v", series: "s", where: col("v").lt(4) })],
    });
    expect(report.marks).toEqual([{ mark: 0, omissions: [] }]);
  });

  it.each([bar, line])("rows the legend hides by a value count nothing (%#)", (mark) => {
    const rows = table({ g: category(["A", null]), v: [1, 2], kind: category(["k", "x"]) });
    const model = drawn({ marks: [mark(rows, { x: "g", y: "v", id: "b" })] });
    expect(model.omissions()[0]!.omissions).toEqual([missing("g")]);
    model.hidden.add(JSON.stringify({ mark: "b", field: "kind", equals: "x" }));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });

  it("rows appended count once drawn, though the counts were read before that", () => {
    const data = table({ x: [0, 1], y: [0, 1] });
    const model = new ChartModel({ marks: [line(data, { x: "x", y: "y" })] });
    model.setSize(480, 300, 1);
    model.scene(estimateText);
    data.append({ x: [2, 3], y: [Number.NaN, 5] });
    // As a listener of the table hears of the rows before the chart does.
    model.factsOf(model.series()[0]!);
    model.scene(estimateText);
    expect(model.factsOf(model.series()[0]!)).toMatchObject({ count: 3, max: 5 });
    expect(model.omissions()[0]!.omissions).toMatchObject([{ reason: "missing-value", count: 1 }]);
  });

  it("a series a subplot's own legend hides there counts nothing", () => {
    const rows = table({ t: [1, 2], v: [1, -9] });
    const config: ChartConfig = {
      marks: [line(rows, { x: "t", y: "v", panel: "a" })],
      panels: panels([{ id: "a", y: { type: "log" } }]),
    };
    const model = drawn(config);
    expect(model.omissions()[0]!.omissions).toHaveLength(1);
    const key = model.series()[0]!.key;
    model.hidden.panels = new Map([["a", new Map([[key, true]])]]);
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });

  describe("facets", () => {
    it("count a row once, in its panel or not", () => {
      // The bar's row without a band is drawn in its panel's count; the facet holds it.
      const rows = table({ g: category(["A", null]), v: [1, 2], f: category(["p", "p"]) });
      const { report } = reported({ marks: [bar(rows, { x: "g", y: "v" })], facet: facet("f") });
      expect(report.marks).toEqual([{ mark: 0, omissions: [missing("g")] }]);
    });

    it("count a pie's rows in no panel, of the slices shown, as the rows change", () => {
      const slices = table({ k: category(["a", "a"]), n: [1, 2], f: category(["p", null]) });
      const config = {
        marks: [pie(slices, { category: "k", value: "n" })],
        facet: facet("f"),
      };
      const model = drawn(config);
      expect(model.omissions()[0]!.omissions).toEqual([missing("f")]);
      model.hidden.add(JSON.stringify([0, "a"]));
      model.scene(estimateText);
      expect(model.omissions()[0]!.omissions).toEqual([]);
      model.hidden.clear();
      model.scene(estimateText);
      expect(model.omissions()[0]!.omissions).toEqual([missing("f")]);
      slices.replace(1, { f: ["p"] });
      model.scene(estimateText);
      expect(model.omissions()).toEqual(drawn(config).omissions());
      expect(model.omissions()[0]!.omissions).toEqual([]);
    });
  });

  it("a mark repeated in subplots whose scales differ counts each one's, named", () => {
    const rows = table({ t: [1, 2], v: [1, -9] });
    const left = { reason: "non-positive-log", unit: "row", count: 1, field: "v" };
    for (const [first, second, panel] of [
      [{ type: "log" }, {}, "a"],
      [{}, { type: "log" }, "b"],
    ] as const) {
      const { report, description } = reported({
        marks: [line(rows, { x: "t", y: "v", panel: "*" })],
        panels: panels([
          { id: "a", y: first },
          { id: "b", y: second },
        ]),
      });
      expect(report.marks).toEqual([{ mark: 0, omissions: [{ ...left, panel }] }]);
      expect(description).toContain(`at or below zero on a log scale in ${panel}.`);
    }
  });

  it("error bars need both ends, along either axis", () => {
    const vertical = table({ x: [1, 2], lo: [-1, 1], hi: [3, 4] });
    const onLog = reported({
      marks: [errorbar(vertical, { x: "x", y1: "lo", y2: "hi" })],
      y: { type: "log" },
    });
    expect(onLog.report.marks[0]!.omissions).toEqual([
      { reason: "non-positive-log", unit: "row", count: 1, field: "lo" },
    ]);
    expect(onLog.description).toContain("1 point, from 4 to 4");
    const horizontal = table({ y: [1, 2], lo: [Number.NaN, 1], hi: [3, 4] });
    const { report } = reported({ marks: [errorbar(horizontal, { y: "y", x1: "lo", x2: "hi" })] });
    expect(report.marks[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 1, field: "lo" },
    ]);
  });
});

describe("descriptions say what the marks drew", () => {
  const times = [1, 4, 6];
  const breaks = { breaks: timeBreaks([{ from: 3, to: 5 }]) };

  it("points encoding a field leave out values a log axis cannot place", () => {
    const rows = table({ x: [1, 2], y: [1, -9], s: [3, 4] });
    const { description } = reported({
      marks: [point(rows, { x: "x", y: "y", size: "s" })],
      y: { type: "log" },
    });
    expect(description).toContain("y: 1 point, from 1 to 1, last 1.");
  });

  it.each(["size", "color", "fillOpacity"] as const)(
    "points count a missing resolved %s channel, naming its field",
    (channel) => {
      const rows = table({ x: [1, 2], y: [1, 99], s: [3, Number.NaN] });
      const { report, description } = reported({
        marks: [point(rows, { x: "x", y: "y", [channel]: { field: "s", scale: "mapped" } })],
        scales: {
          mapped:
            channel === "color"
              ? { type: "linear", range: ["#000000", "#ffffff"] }
              : { type: "linear", range: channel === "size" ? [10, 100] : [0.2, 1] },
        },
      });
      expect(report.marks[0]!.omissions).toEqual([
        { reason: "missing-value", unit: "row", count: 1, field: "s" },
      ]);
      expect(description).toContain("y: 1 point, from 1 to 1, last 1.");
    },
  );

  it("candles leave out x at or below zero on a log axis", () => {
    const prices = table({ t: [-1, 1, 2], o: [1, 2, 3], h: [5, 6, 7], l: [1, 1, 2], c: [2, 3, 4] });
    const { report, description } = reported({
      marks: [candlestick(prices, { x: "t", open: "o", high: "h", low: "l", close: "c" })],
      x: { type: "log" },
    });
    expect(report.marks[0]!.omissions).toEqual([
      { reason: "non-positive-log", unit: "row", count: 1, field: "t" },
    ]);
    expect(description).toContain("2 candles");
  });

  it("rugs and candles leave out times in breaks", () => {
    const broken = { reason: "time-break", unit: "row", count: 1 };
    const ticks = reported({ marks: [rug(table({ t: time(times) }), { x: "t" })], x: breaks });
    expect(ticks.report.marks[0]!.omissions).toEqual([broken]);
    expect(ticks.description).toContain("t: 2 values");
    const prices = table({
      t: time(times),
      o: [1, 2, 3],
      h: [5, 99, 6],
      l: [0.5, 1, 2],
      c: [2, 3, 4],
    });
    const candles = reported({
      marks: [candlestick(prices, { x: "t", open: "o", high: "h", low: "l", close: "c" })],
      x: breaks,
    });
    expect(candles.report.marks[0]!.omissions).toEqual([broken]);
    expect(candles.description).toContain("2 candles, prices from 0.5 to 6;");
  });

  it.each(["last", "sum"] as const)(
    "a repeated heatmap's key spans every panel's eligible cells, in either order (%s)",
    (reduce) => {
      const cells = table({ t: time(times), y: category(["u", "u", "u"]), c: [1, 99, 5] });
      const mark = heatmap(cells, {
        x: "t",
        y: "y",
        color: "c",
        reduce,
        panel: "*",
        colors: ["#000000", "#ffffff"],
      });
      for (const types of [
        ["linear", "time"],
        ["time", "linear"],
      ] as const) {
        const model = drawn({
          marks: [mark],
          x: breaks,
          panels: panels(types.map((type) => ({ id: type, x: { type } }))),
        });
        const scene = model.scene(estimateText);
        expect(model.legendSummaries()).toEqual(["Color shows c from 1 to 99."]);
        // The rightmost cell is value 5 in both panels. A shared legend
        // gives it the same gray, even though only the linear panel draws 99.
        const ends = scene.panels.map((panel) => {
          const raster = panel.marks.find(
            (mark): mark is RasterGeometry => mark.kind === "raster",
          )!;
          return Array.from(raster.pixels.slice(-4));
        });
        expect(ends).toEqual([
          [10, 10, 10, 255],
          [10, 10, 10, 255],
        ]);
      }
    },
  );
});

describe("totals too large to represent", () => {
  const spokes = (scores: number[]) =>
    table({ skill: category(["a", "a", "b", "c"]), score: scores });
  const overflow = (field: string) => ({ reason: "overflow", unit: "row", count: 2, field });

  it("a radar's or heatmap's sum past the largest number counts its rows", () => {
    const radarSum = reported({
      marks: [
        radar(spokes([1e308, 1e308, 1, 2]), { category: "skill", value: "score", reduce: "sum" }),
      ],
    });
    expect(radarSum.report.marks[0]!.omissions).toEqual([overflow("score")]);
    expect(radarSum.description).toContain(
      "Not drawn: 2 rows adding up to a total too large to represent.",
    );
    const cells = table({
      x: category(["p", "p", "q"]),
      y: category(["u", "u", "u"]),
      c: [1e308, 1e308, 5],
    });
    const heat = reported({
      marks: [heatmap(cells, { x: "x", y: "y", color: "c", reduce: "sum" })],
    });
    expect(heat.report.marks[0]!.omissions).toEqual([overflow("c")]);
  });

  it("a histogram draws no bar for one, and names no sum of it", () => {
    const t = table({ x: [1, 1, 6, 6], w: [1e308, 1e308, 1, 2] });
    const { svg, report, description } = reported({
      marks: [histogram(t, { x: "x", weight: "w", bins: [0, 5, 10] })],
    });
    expect(report.marks[0]!.omissions).toEqual([overflow("w")]);
    // The second bin's bar alone.
    expect(svg.match(/<path d="([^"]*)" fill="#/)![1]!.match(/M/g)).toHaveLength(1);
    expect(description).toContain("4 values in 2 bins from 0 to 10. Not drawn: 2 rows");
  });
});

describe("the omission caption", () => {
  const texts = (svg: string) =>
    [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]!);
  const missing = table({ g: category(["A", "B", null]), v: [1, 2, 9] });
  const whole = table({ g: category(["A", "B"]), v: [1, 2] });

  it("says under the plot what the marks left out, and takes the room it needs", () => {
    const marks = [bar(missing, { x: "g", y: "v" })];
    const plain = renderToSVG({ ...size, marks });
    const captioned = renderToSVG({ ...size, marks, omissionCaption: true });
    expect(texts(captioned)).toContain("Not drawn: 1 row missing g.");
    expect(texts(plain)).not.toContain("Not drawn: 1 row missing g.");
    // The plot gives up the caption's room: its clip is shorter.
    const clip = (svg: string) =>
      Number(svg.match(/<clipPath[^>]*><rect [^>]*height="([\d.]+)"/)![1]);
    expect(clip(captioned)).toBeLessThan(clip(plain));
    // The caption is drawn, not read again: the description says it once.
    expect(desc(captioned).match(/Not drawn/g)).toHaveLength(1);
  });

  it("takes no room when nothing was left out", () => {
    const marks = [bar(whole, { x: "g", y: "v" })];
    expect(renderToSVG({ ...size, marks, omissionCaption: true }, { idPrefix: "a" })).toBe(
      renderToSVG({ ...size, marks }, { idPrefix: "a" }),
    );
  });

  it("counts in short where the chart has no room for the sentences", () => {
    const flows = table({
      from: category(["a", "b", "b", null]),
      to: category(["b", "a", "a", "c"]),
      n: [5, 1, 1, 2],
    });
    const marks = [sankey(flows, { source: "from", target: "to", value: "n" })];
    const roomy = renderToSVG({ width: 600, height: 400, marks, omissionCaption: true });
    expect(texts(roomy).join(" ")).toContain(
      "Not drawn: 1 row missing from; 1 flow closing a cycle (2 rows).",
    );
    const small = renderToSVG({ width: 120, height: 90, marks, omissionCaption: true });
    expect(texts(small).join(" ")).toContain("Not drawn: 1 row, 1 flow.");
  });
});

describe("PDF reports", () => {
  /** The text a PDF's content streams show, inflated. */
  const shown = (pdf: Uint8Array) => {
    const text = Buffer.from(pdf).toString("latin1");
    return [...text.matchAll(/\/FlateDecode[\s\S]*?stream\n([\s\S]*?)\nendstream/g)]
      .map((m) => {
        try {
          return inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
        } catch {
          return "";
        }
      })
      .join("\n");
  };
  const missing = table({ g: category(["A", "B", null]), v: [1, 2, 9] });
  const whole = table({ g: category(["A", "B"]), v: [1, 2] });

  it("reports each page's chart in page order, and draws its caption", () => {
    const pages = [
      { ...size, marks: [bar(missing, { x: "g", y: "v" })], omissionCaption: true },
      { ...size, marks: [bar(whole, { x: "g", y: "v" })] },
    ];
    const { output, reports } = renderToPDF(pages, { report: true });
    expect(reports).toEqual([
      {
        revision: 0,
        marks: [
          {
            mark: 0,
            omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "g" }],
          },
        ],
      },
      { revision: 0, marks: [{ mark: 0, omissions: [] }] },
    ]);
    expect(shown(output)).toContain("(Not drawn: 1 row missing g.) Tj");
    expect(shown(renderToPDF(pages[1]!))).not.toContain("Not drawn");
  });
});
