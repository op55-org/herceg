// Native titles on marks drawing items of several shapes (render/titles.ts,
// render/item-targets.ts): a target per item, of what its geometry paints
// of it, titled as the keyboard reads the item alone; the drawing as it is
// without titles; refusals of what cannot be titled.
import { describe, expect } from "vitest";
import { RowSet } from "../../src/data/row-set.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { dendrogram } from "../../src/marks/dendrogram.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { rug } from "../../src/marks/rug.ts";
import { segment } from "../../src/marks/segment.ts";
import { violin } from "../../src/marks/violin.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { NO_PAGE } from "../../src/render/fallbacks.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { titlesOf } from "../../src/render/titles.ts";
import { ChartError } from "../../src/spec/errors.ts";
import { contractTest } from "../helpers/contracts.ts";

type Config = Omit<ChartConfig, "locale">;

/** `config` drawn plain and with titles at `size`, and its model. */
function render(
  config: Config,
  prepare?: (model: ChartModel) => void,
  [width, height] = [400, 300],
) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    NO_PAGE,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  prepare?.(model);
  const plain = renderSvg(model.scene(estimateText), { idPrefix: "t" });
  const { scene, titles } = titlesOf(model, estimateText);
  return { plain, titled: renderSvg(scene, { idPrefix: "t", titles }), model };
}

/** The titles in `svg`, in order, unescaped. */
const titles = (svg: string) =>
  [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(([, text]) =>
    text!.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code))),
  );

/** Every target in `svg`: a path, or a group of paths (some in viewports cutting them), with its title. */
const targets = (svg: string) =>
  svg.match(
    /<(path|g)\b[^>]*pointer-events="all"><title>[^<]*<\/title>(?:<path [^>]*\/>|<svg [^>]*>|<\/svg>)*<\/\1>/g,
  ) ?? [];

/** Whether an element of `svg` says how it takes the pointer twice, which XML refuses. */
const twice = (svg: string) => /<[^>]*\bpointer-events="[^"]*"[^>]*\bpointer-events=/.test(svg);

/** `svg` without its titled targets. */
const untargeted = (svg: string) => targets(svg).reduce((out, t) => out.replace(t, ""), svg);

const prices = table({
  day: [1, 2, 3],
  open: [10, 14, 12],
  high: [15, 16, 13],
  low: [9, 11, 8],
  close: [14, 12, 9],
});

const samples = table({
  x: [1, 2, 3, 4, 5, 6],
  y: [2, 4, 3, 20, 40, 30],
  low: [1, 3, 2, 10, 30, 20],
  high: [3, 5, 4, 30, 50, 40],
  kind: ["k", "k", "k", "m", "m", "m"],
});

describe("titles on marks of several shapes", () => {
  contractTest("svg.titles.waterfall", () => {
    // Novi's bridge: a title on each body, none on its connectors.
    const steps = table({ step: ["Revenue", "Cost", "Shipping"], amount: [480, -210, -40] });
    const { plain, titled } = render({ marks: [waterfall(steps, { x: "step", y: "amount" })] });
    expect(titles(titled)).toEqual([
      "Revenue\namount: +480 · total 480",
      "Cost\namount: -210 · total 270",
      "Shipping\namount: -40 · total 230",
    ]);
    expect(targets(titled)).toHaveLength(3);
    expect(untargeted(titled)).toBe(plain);
    // Through the export, as Novi asked it.
    const svg = renderToSVG(
      { width: 480, height: 240, marks: [waterfall(steps, { x: "step", y: "amount" })] },
      { tooltip: "title" },
    );
    expect(titles(svg).map((title) => title.split(": ")[1])).toEqual([
      "+480 · total 480",
      "-210 · total 270",
      "-40 · total 230",
    ]);
  });

  contractTest("svg.titles.shapes", () => {
    // Each mark's items titled as the keyboard reads each alone: one title
    // per item, its pieces in one target, and the drawing as it was.
    const cases: [string, Config["marks"][number], string[]][] = [
      [
        "candlestick",
        candlestick(prices, { x: "day", open: "open", high: "high", low: "low", close: "close" }),
        [
          "1\nclose: open 10, high 15, low 9, close 14",
          "2\nclose: open 14, high 16, low 11, close 12",
          "3\nclose: open 12, high 13, low 8, close 9",
        ],
      ],
      [
        "ohlc",
        candlestick(prices, {
          x: "day",
          open: "open",
          high: "high",
          low: "low",
          close: "close",
          variant: "ohlc",
        }),
        [
          "1\nclose: open 10, high 15, low 9, close 14",
          "2\nclose: open 14, high 16, low 11, close 12",
          "3\nclose: open 12, high 13, low 8, close 9",
        ],
      ],
      [
        "errorbar",
        errorbar(samples, { x: "x", y1: "low", y2: "high", series: "kind" }),
        [
          "1\nk: 1 – 3",
          "2\nk: 3 – 5",
          "3\nk: 2 – 4",
          "4\nm: 10 – 30",
          "5\nm: 30 – 50",
          "6\nm: 20 – 40",
        ],
      ],
      [
        "rug",
        rug(samples, { x: "x", series: "kind" }),
        ["1\nk: 1", "2\nk: 2", "3\nk: 3", "4\nm: 4", "5\nm: 5", "6\nm: 6"],
      ],
      [
        "segment",
        segment(samples, { x: "x", y: ["low", "high"], width: 3, caps: { to: "arrow" } }),
        [
          "1\nlow – high: 1 – 3",
          "2\nlow – high: 3 – 5",
          "3\nlow – high: 2 – 4",
          "4\nlow – high: 10 – 30",
          "5\nlow – high: 30 – 50",
          "6\nlow – high: 20 – 40",
        ],
      ],
      [
        "histogram",
        histogram(samples, { x: "y", bins: [0, 15, 30, 45] }),
        ["7.5\ny: 0 – 15: 3", "22.5\ny: 15 – 30: 1", "37.5\ny: 30 – 45: 2"],
      ],
      [
        "histogram steps",
        histogram(samples, { x: "y", bins: [0, 15, 30, 45], element: "step" }),
        ["7.5\ny: 0 – 15: 3", "22.5\ny: 15 – 30: 1", "37.5\ny: 30 – 45: 2"],
      ],
      [
        "histogram polygon",
        histogram(samples, { x: "y", bins: [0, 15, 30, 45], element: "poly" }),
        ["7.5\ny: 0 – 15: 3", "22.5\ny: 15 – 30: 1", "37.5\ny: 30 – 45: 2"],
      ],
      [
        "histogram along y",
        histogram(samples, { y: "y", bins: [0, 15, 30, 45], element: "step" }),
        ["7.5\ny: 0 – 15: 3", "22.5\ny: 15 – 30: 1", "37.5\ny: 30 – 45: 2"],
      ],
      [
        "boxplot",
        boxplot(samples, { x: "kind", y: "y" }),
        [
          "k\ny: median 3, quartiles 2.5 to 3.5, whiskers 2 to 4, 3 values",
          "m\ny: median 30, quartiles 25 to 35, whiskers 20 to 40, 3 values",
        ],
      ],
      [
        "boxen",
        boxen(samples, { x: "kind", y: "y" }),
        [
          "k\ny: median 3, quartiles 2.5 to 3.5, 1 level from 2.5 to 3.5, 3 values, 2 outliers",
          "m\ny: median 30, quartiles 25 to 35, 1 level from 25 to 35, 3 values, 2 outliers",
        ],
      ],
      [
        "violin",
        violin(samples, { x: "kind", y: "y" }),
        [
          "k\ny: median 3, quartiles 2.5 to 3.5, values from 2 to 4, 3 values",
          "m\ny: median 30, quartiles 25 to 35, values from 20 to 40, 3 values",
        ],
      ],
    ];
    for (const [name, mark, expected] of cases) {
      const { plain, titled } = render({ marks: [mark] });
      expect(titles(titled), name).toEqual(expected);
      expect(targets(titled), name).toHaveLength(expected.length);
      expect(untargeted(titled), name).toBe(plain);
      expect(twice(titled), name).toBe(false);
    }
  });

  contractTest("svg.titles.pieces", () => {
    const target = (mark: Config["marks"][number], index: number) =>
      targets(render({ marks: [mark] }).titled)[index]!;
    const ohlc = { x: "day", open: "open", high: "high", low: "low", close: "close" } as const;
    // A rising candle's hollow body and wicks: six strokes, butt-ended, of
    // one path that encloses nothing, so its hollow takes no pointer.
    const rising = target(candlestick(prices, ohlc), 0);
    expect(rising).toMatch(
      /^<path d="(M[\d.]+ [\d.]+L[\d.]+ [\d.]+){6}" stroke="#000" stroke-opacity="0" stroke-width="1"/,
    );
    // A falling candle's wick and filled body, one target.
    const falling = target(candlestick(prices, ohlc), 1);
    expect(falling).toMatch(/^<g stroke-width="0" fill="none" pointer-events="all">/);
    expect(falling.match(/<path /g)).toHaveLength(2);
    // An OHLC bar: its line and both ticks.
    expect(target(candlestick(prices, { ...ohlc, variant: "ohlc" }), 0)).toMatch(
      /^<path d="(M[\d.]+ [\d.]+L[\d.]+ [\d.]+){3}"/,
    );
    // An error bar's stem and caps, as wide as they are stroked.
    const interval = target(
      errorbar(samples, { x: "x", y1: "low", y2: "high", strokeWidth: 3 }),
      0,
    );
    expect(interval).toMatch(/^<path d="(M[\d.]+ [\d.]+L[\d.]+ [\d.]+){3}" [^>]*stroke-width="3"/);
    // A box's box, its whiskers, caps, and median, and its outliers' glyphs.
    const spread = table({ g: ["a", "a", "a", "a", "a", "a"], v: [1, 2, 3, 4, 5, 40] });
    const box = target(boxplot(spread, { x: "g", y: "v" }), 0);
    expect(box.match(/<path /g)).toHaveLength(3);
    expect(titles(box)).toEqual([
      "a\nv: median 3.5, quartiles 2.25 to 4.75, whiskers 1 to 5, 6 values, 1 outlier",
    ]);
    // A violin's outline takes the pointer on its stroke alone, its fill inside it.
    const shape = target(violin(spread, { x: "g", y: "v" }), 0);
    expect(shape).toContain('stroke-linecap="round" pointer-events="stroke"');
    // Narrow violins drawn as their outlines alone: each target a group, which says
    // pointer-events once, its outline once more.
    const groups = table({
      g: Array.from({ length: 200 }, (_, i) => `g${i >> 2}`),
      v: Array.from({ length: 200 }, (_, i) => i % 4),
    });
    const narrow = render(
      { marks: [violin(groups, { x: "g", y: "v", inner: "quartiles" })] },
      undefined,
      [200, 300],
    ).titled;
    expect(targets(narrow).length).toBeGreaterThan(0);
    expect(twice(narrow)).toBe(false);
    // A violin filled with no opacity takes the pointer on its outline alone.
    const clear = target(violin(spread, { x: "g", y: "v", inner: "none", fillOpacity: 0 }), 0);
    expect(clear).not.toMatch(/<path d="[^"]*Z"\/>/);
    // A segment of no opacity paints nothing, and takes no pointer.
    const unseen = segment(samples, {
      x: "x",
      y: ["low", "high"],
      encode: { opacity: { value: 0 } },
    });
    expect(targets(render({ marks: [unseen] }).titled)).toEqual([]);
    // Bins outlined in dashes, hollow, take the pointer on their dashes alone.
    const values = table({ v: [1, 2, 12] });
    const store = selectionStore(values);
    const selection = rowSelection({ store, channel: "focus" });
    const dashed = histogram(values, {
      x: "v",
      bins: [0, 10, 20],
      selected: { fillOpacity: 0, stroke: "#000", strokeWidth: 6, dash: [4, 12] },
    });
    const outlined = render({ marks: [dashed], rowSelection: selection }, (model) => {
      selection.highlight(model);
      store.set("focus", selectRows(new RowSet(values).addAll([0, 1, 2])));
    }).titled;
    const bins = targets(outlined);
    expect(bins).toHaveLength(2);
    for (const bin of bins)
      expect(bin).toContain('stroke-dasharray="4 12" pointer-events="stroke"');
  });

  contractTest("svg.titles.shapes.highlight", () => {
    // Boxes of two series over each other, a selection highlighted: every
    // series' dimmed boxes, then every series' selected parts, each part a
    // target of its own in that order; without one, a target each.
    const rows = table({
      g: ["a", "a", "a", "a", "a", "a"],
      v: [1, 2, 3, 2, 3, 4],
      s: ["n", "n", "n", "t", "t", "t"],
    });
    const mark = boxplot(rows, { x: "g", y: "v", series: "s", dodge: false });
    const store = selectionStore(rows);
    const selection = rowSelection({ store, channel: "focus" });
    const lit = render({ marks: [mark], rowSelection: selection }, (model) => {
      selection.highlight(model);
      store.set("focus", selectRows(new RowSet(rows).addAll([0, 1, 3, 4])));
    });
    const series = (svg: string) => titles(svg).map((title) => title.split(":")[0]!.split("\n")[1]);
    expect(series(lit.titled)).toEqual(["n", "t", "n", "t"]);
    expect(untargeted(lit.titled)).toBe(lit.plain);
    expect(series(render({ marks: [mark] }).titled)).toEqual(["n", "t"]);
  });

  contractTest("svg.titles.bins.highlight", () => {
    // Steps with a selection highlighted: each bin's dimmed and selected
    // parts and the line along their tops, cut to the bin's strip, are one
    // target, as no other bin's paint is between them.
    const values = table({ v: [1, 2, 3, 12, 13, 22] });
    const mark = histogram(values, { x: "v", bins: [0, 10, 20, 30], element: "step" });
    const store = selectionStore(values);
    const selection = rowSelection({ store, channel: "focus" });
    const { plain, titled } = render({ marks: [mark], rowSelection: selection }, (model) => {
      selection.highlight(model);
      store.set("focus", selectRows(new RowSet(values).addAll([0, 3])));
    });
    const heads = titles(titled).map((title) => title.split("\n")[0]);
    expect(heads).toEqual(["5", "15", "25"]);
    // Four viewports each: the dimmed fill, its line, the selected fill, its line.
    for (const target of targets(titled)) expect(target.match(/<svg /g)).toHaveLength(4);
    expect(untargeted(titled)).toBe(plain);
  });

  contractTest("svg.titles.shapes.inspect", () => {
    // What the keyboard does not read has no title: a mark leaving
    // inspection, and a series the legend hides.
    const quiet = render({
      marks: [
        errorbar(samples, { x: "x", y1: "low", y2: "high", inspect: false }),
        rug(samples, { x: "x", series: "kind" }),
      ],
    });
    expect(titles(quiet.titled)).toEqual([
      "1\nk: 1",
      "2\nk: 2",
      "3\nk: 3",
      "4\nm: 4",
      "5\nm: 5",
      "6\nm: 6",
    ]);
    expect(untargeted(quiet.titled)).toBe(quiet.plain);
    const hidden = render({ marks: [rug(samples, { x: "x", series: "kind" })] }, (model) => {
      model.hidden.add(model.series().find((s) => s.label === "k")!.key);
    });
    expect(titles(hidden.titled)).toEqual(["4\nm: 4", "5\nm: 5", "6\nm: 6"]);
  });

  contractTest("svg.titles.shapes.content", () => {
    // A mark's heading, content, and fields, as tooltips write them, and
    // text escaped as XML.
    const steps = table({
      step: ["Revenue", "Cost"],
      amount: [480, -210],
      note: ['<booked> & "paid"', "it's late"],
    });
    const { plain, titled } = render({
      marks: [
        waterfall(steps, {
          x: "step",
          y: "amount",
          tooltip: {
            heading: ["Step ", { field: "step" }],
            content: [{ value: true }, " (", { field: "note" }, ")"],
          },
        }),
      ],
    });
    expect(titles(titled)).toEqual([
      'Step Revenue\n+480 · total 480 (<booked> & "paid")',
      "Step Cost\n-210 · total 270 (it's late)",
    ]);
    expect(titled).toContain("&#60;booked&#62; &#38; &#34;paid&#34;");
    expect(untargeted(titled)).toBe(plain);
    // The chart's `heading: false` leaves headings out; fields follow the value.
    const fields = render({
      tooltip: { heading: false },
      marks: [
        candlestick(prices, {
          x: "day",
          open: "open",
          high: "high",
          low: "low",
          close: "close",
          tooltip: { fields: ["open"] },
        }),
      ],
    });
    expect(titles(fields.titled)[0]).toBe("close: open 10, high 15, low 9, close 14, open: 10");
  });

  contractTest("svg.titles.shapes.readings", () => {
    // A rug on a log axis reads its positive rows only: each title is its own tick's.
    const signed = table({ v: [-1, 10, 100, 1000] });
    const { titled } = render({ x: { type: "log" }, marks: [rug(signed, { x: "v" })] });
    expect(titles(titled)).toEqual(["10\nv: 10", "100\nv: 100", "1,000\nv: 1,000"]);
    // Facet panels each title their own rows, and a mark on the right axis its own values.
    const faceted = render({
      facet: facet("kind"),
      yRight: {},
      marks: [errorbar(samples, { x: "x", y1: "low", y2: "high", axis: "right" })],
    });
    expect(titles(faceted.titled)).toEqual([
      "1\nlow–high: 1 – 3",
      "2\nlow–high: 3 – 5",
      "3\nlow–high: 2 – 4",
      "4\nlow–high: 10 – 30",
      "5\nlow–high: 30 – 50",
      "6\nlow–high: 20 – 40",
    ]);
    expect(untargeted(faceted.titled)).toBe(faceted.plain);
  });

  contractTest("svg.titles.shapes.budget", () => {
    // 5,000 targets across two panels are written; one more refuses the export.
    const ticks = (count: number) =>
      table({
        x: Float64Array.from({ length: count }, (_, i) => i),
        half: Array.from({ length: count }, (_, i) => (i < 2500 ? "a" : "b")),
      });
    const at = (count: number) =>
      render({ facet: facet("half"), marks: [rug(ticks(count), { x: "x" })] });
    expect(targets(at(5000).titled)).toHaveLength(5000);
    expect(() => at(5001)).toThrow(/^chart tooltip: titles in SVG go on at most 5000 items/);
  });

  contractTest("svg.titles.candles.merged", () => {
    // Candles merged a pixel column at a time stand for several rows each.
    const count = 2000;
    const many = table({
      t: Float64Array.from({ length: count }, (_, i) => i),
      p: Float64Array.from({ length: count }, (_, i) => 10 + (i % 7)),
    });
    const mark = candlestick(many, { x: "t", open: "p", high: "p", low: "p", close: "p" });
    let thrown: unknown;
    try {
      render({ marks: [mark] });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ChartError);
    expect((thrown as ChartError).code).toBe("unsupported");
    expect((thrown as ChartError).message).toBe(
      "chart tooltip: marks[0] (candlestick) draws more candles than its plot has pixel columns, so each column stands for several, which a title cannot name; widen the chart, draw fewer candles, or export without tooltip",
    );
    // Zoomed to fewer candles than columns, each is titled.
    expect(targets(render({ x: { domain: [0, 99] }, marks: [mark] }).titled)).toHaveLength(100);
  });

  contractTest("svg.titles.untitled", () => {
    // A dendrogram, which no tooltip reads, beside titled bars: no title of its own.
    const tree = table({ first: [0, 2], second: [1, 3], height: [1, 2] });
    const svg = renderToSVG(
      {
        width: 400,
        height: 300,
        marks: [
          bar(table({ c: ["a", "b", "c"], v: [1, 2, 3] }), { x: "c", y: "v" }),
          dendrogram(tree, {
            first: "first",
            second: "second",
            height: "height",
            leaves: ["a", "b", "c"],
          }),
        ],
      },
      { tooltip: "title" },
    );
    expect(titles(svg).map((title) => title.split("\n")[1])).toEqual(["v: 1", "v: 2", "v: 3"]);
  });
});
