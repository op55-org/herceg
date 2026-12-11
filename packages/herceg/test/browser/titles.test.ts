// Titled targets in static SVG, in a page: each takes the pointer where its
// item paints, its outline included, corners and all, and nowhere else, and
// says what the live tooltip says of that item.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RowSet } from "../../src/data/row-set.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, createChart } from "../../src/dom/chart.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rug } from "../../src/marks/rug.ts";
import { segment } from "../../src/marks/segment.ts";
import { placeAt, rowOf } from "../../src/marks/series.ts";
import { violin } from "../../src/marks/violin.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import type { Inspection } from "../../src/model/inspect.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { NO_PAGE } from "../../src/render/fallbacks.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { titlesOf } from "../../src/render/titles.ts";
import { contractTest } from "../helpers/contracts.ts";
import { modelOf } from "./helpers.ts";
import { key } from "./interaction/helpers.ts";

let host: HTMLDivElement;
let chart: Chart | undefined;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:400px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  chart?.destroy();
  chart = undefined;
  host.remove();
});

/** `marks` in a page as a titled SVG, its axes hidden, and the title of what takes the pointer at a pixel. */
function titledSvg(
  marks: ChartConfig["marks"],
  config: Partial<ChartConfig> = {},
  prepare?: (model: ChartModel) => void,
) {
  const model = new ChartModel(
    {
      locale: "en-US",
      timeZone: "UTC",
      legend: false,
      x: { show: false, grid: false },
      y: { show: false, grid: false, domain: [0, 10] },
      ...config,
      marks,
    },
    NO_PAGE,
    staticCompilers(),
  );
  model.setSize(300, 200, 1);
  prepare?.(model);
  const { scene, titles } = titlesOf(model, estimateText);
  host.innerHTML = renderSvg(scene, { idPrefix: "t", titles });
  const svg = host.querySelector("svg")!;
  const origin = svg.getBoundingClientRect();
  /** The title of the target taking the pointer at (x, y), in the SVG's pixels. */
  const titleAt = (x: number, y: number) =>
    document
      .elementFromPoint(origin.left + x, origin.top + y)
      ?.closest('[pointer-events="all"]')
      ?.querySelector(":scope > title")?.textContent ?? undefined;
  return { svg, model, titleAt };
}

/**
 * `mark`'s titled SVG, in the page: the plot's pixels its targets take,
 * and how many of them its painted shapes and its targets disagree on.
 */
function reach(
  mark: ChartConfig["marks"][number],
  config: Partial<ChartConfig> = {},
  prepare?: (model: ChartModel) => void,
): { taken: number; differ: number } {
  const { svg } = titledSvg([mark], config, prepare);
  const targets = [...svg.querySelectorAll('[pointer-events="all"]')];
  const painted = [
    ...svg.querySelectorAll<SVGGeometryElement>("g[clip-path] path, g[clip-path] circle"),
  ].filter((path) => !targets.some((target) => target.contains(path)));
  // A stroke paints where it is not "none", inherited from its group too.
  const stroked = (shape: Element) => {
    const stroke = shape.closest("[stroke]")?.getAttribute("stroke");
    return stroke !== undefined && stroke !== null && stroke !== "none";
  };
  const paints = (x: number, y: number) => {
    const at = svg.createSVGPoint();
    at.x = x;
    at.y = y;
    return painted.some(
      (path) =>
        (path.getAttribute("fill") !== "none" && path.isPointInFill(at)) ||
        (stroked(path) && path.isPointInStroke(at)),
    );
  };
  // The plot, inside which the drawing is clipped.
  const clip = svg.querySelector<SVGRectElement>("clipPath rect")!;
  const [x0, y0, width, height] = [clip.x, clip.y, clip.width, clip.height].map(
    (length) => length.baseVal.value,
  ) as [number, number, number, number];
  const origin = svg.getBoundingClientRect();
  let taken = 0;
  let differ = 0;
  const hits = (x: number, y: number) =>
    targets.some((target) =>
      target.contains(document.elementFromPoint(origin.left + x, origin.top + y)),
    );
  for (let x = x0 + 0.5; x < x0 + width; x++)
    for (let y = y0 + 0.5; y < y0 + height; y++) {
      const hit = hits(x, y);
      if (hit) taken++;
      // Where an edge passes exactly through a pixel's center, engines
      // differ on which side it is (Firefox's isPointInStroke holds it, its
      // hit testing does not): a pixel differs where a point beside its
      // center does too.
      if (hit !== paints(x, y) && hits(x + 0.237, y + 0.237) !== paints(x + 0.237, y + 0.237))
        differ++;
    }
  return { taken, differ };
}

describe("titles in static SVG, in a page", () => {
  const rows = table({
    x: [1, 2],
    y: [1, 2],
    low: [0.5, 1],
    c: ["a", "b"],
    tag: ["first", "second"],
  });
  const tooltip = { fields: ["tag"] } as const;
  it.each([
    ["area", area(rows, { x: "x", y: "y", tooltip }), 2],
    ["stacked area", area(rows, { x: "x", y: ["low", "y"], stack: true, tooltip }), 4],
    ["ranged area", area(rows, { x: "x", y1: "low", y2: "y", tooltip }), 2],
    ["heatmap", heatmap(rows, { x: "x", y: "c", color: "y", tooltip }), 2],
    ["pie", pie(rows, { id: "items", category: "c", value: "y", tooltip }), 2],
    ["donut", pie(rows, { id: "items", category: "c", value: "y", innerRadius: 0.5, tooltip }), 2],
    ["funnel", funnel(rows, { id: "items", category: "c", value: "y", tooltip }), 2],
  ] as const)("%s titles match the live tooltip", async (_name, mark, count) => {
    chart = createChart(host, {
      locale: "en-US",
      timeZone: "UTC",
      legend: false,
      inspection: { mode: "nearest" },
      marks: [mark],
    });
    await chart.ready;
    // Wait for what the chart loads on demand, as other hover tests do.
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    const model = modelOf(chart);
    let reading: Inspection | undefined;
    if (model.layout) {
      const item = chart.getItems({ mark: "items" })!.items[0]!;
      reading = model.inspectItem(item.key);
    } else {
      const panel = model.panels()[0]!;
      const inspector = model.inspectorOf(panel.key)!;
      const s = inspector.marks[0]!.visible.at(-1)!;
      reading = inspector.inspectAt("x", placeAt(s, "x", rowOf(s, 0)), [s], undefined, s, 0);
    }
    const { px, py } = reading!.points[0]!;
    const root = chart.root.getBoundingClientRect();
    const hover = () =>
      chart!.root.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: root.left + px,
          clientY: root.top + py,
        }),
      );
    const box = () =>
      [...chart!.root.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    // Move again until the tooltip shows: on a slow runner its controller attaches later.
    await expect.poll(() => (box() ?? void hover())?.children.length, { timeout: 5000 }).toBe(3);
    const [heading, ...lines] = [...box()!.children];
    const live = [
      heading!.textContent,
      lines
        .map((line) => {
          const [, label, value] = [...line.children];
          return `${label!.textContent}: ${value!.textContent}`;
        })
        .join(", "),
    ].join("\n");
    const svg = new DOMParser().parseFromString(
      renderToSVG(chart, { tooltip: "title" }),
      "image/svg+xml",
    );
    const titles = [...svg.querySelectorAll('[pointer-events="all"] > title')];
    expect(titles).toHaveLength(count);
    expect(titles.map((title) => title.textContent)).toContain(live);
  });

  const prices = table({
    x: [1, 2, 3, 4],
    y: [2, 4, 3, 7],
    low: [1, 3, 2, 5],
    high: [3, 5, 4, 8],
    c: ["a", "b", "c", "d"],
    tag: ["first", "second", "third", "fourth"],
  });
  it.each([
    ["waterfall", waterfall(prices, { x: "c", y: "y", tooltip }), 4, 3],
    [
      "candlestick",
      candlestick(prices, { x: "x", open: "low", high: "high", low: "low", close: "y", tooltip }),
      4,
      3,
    ],
    [
      "ohlc",
      candlestick(prices, {
        x: "x",
        open: "high",
        high: "high",
        low: "low",
        close: "y",
        variant: "ohlc",
        tooltip,
      }),
      4,
      3,
    ],
    ["errorbar", errorbar(prices, { x: "x", y1: "low", y2: "high", tooltip }), 4, 3],
    ["rug", rug(prices, { x: "x", tooltip }), 4, 3],
    ["segment", segment(prices, { x: "x", y: ["low", "high"], width: 4, tooltip }), 4, 3],
    ["histogram", histogram(prices, { x: "y", bins: [0, 5, 10] }), 2, 2],
    ["histogram steps", histogram(prices, { x: "y", bins: [0, 5, 10], element: "step" }), 2, 2],
    ["boxplot", boxplot(prices, { x: "c", y: "y" }), 4, 2],
    ["boxen", boxen(prices, { x: "c", y: "y" }), 4, 2],
    ["violin", violin(prices, { x: "c", y: "y" }), 4, 2],
  ] as const)(
    "%s titles match the keyboard's live tooltip of each item",
    async (_name, mark, count, lines) => {
      chart = createChart(host, {
        locale: "en-US",
        timeZone: "UTC",
        legend: false,
        marks: [mark],
      });
      await chart.ready;
      for (let loading = chart.loading; loading; loading = chart.loading) await loading;
      const svg = new DOMParser().parseFromString(
        renderToSVG(chart, { tooltip: "title" }),
        "image/svg+xml",
      );
      const titles = [...svg.querySelectorAll('[pointer-events="all"] > title')].map(
        (title) => title.textContent,
      );
      expect(titles).toHaveLength(count);
      chart.root.focus();
      // The keyboard cursor reads one item at a time, left to right, as
      // the titles are written here: its tooltip says what the title does.
      const shown = () => {
        const box = [...chart!.root.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
          (div) => div.style.display === "block",
        );
        if (!box || box.children.length !== lines) return undefined;
        const [heading, ...rest] = [...box.children];
        return [
          heading!.textContent,
          rest
            .map((line) => {
              const [, label, value] = [...line.children];
              return `${label!.textContent}: ${value!.textContent}`;
            })
            .join(", "),
        ].join("\n");
      };
      for (const title of titles) {
        key(chart, "ArrowRight");
        await expect.poll(shown, { timeout: 5000 }).toBe(title);
      }
    },
  );

  contractTest(
    "svg.titles.shapes.reach",
    () => {
      // Each item's target takes the pointer exactly where it paints: a
      // hollow candle's strokes, not its hollow; an OHLC bar's line and
      // ticks, not beside them; error bars' caps; a box's outliers; a
      // violin's fill and outline.
      const ohlc = { x: "x", open: "low", high: "high", low: "low", close: "y" } as const;
      const marks = {
        waterfall: waterfall(prices, { x: "c", y: "y", connectors: false }),
        candlestick: candlestick(prices, ohlc),
        falling: candlestick(prices, { ...ohlc, open: "high" }),
        ohlc: candlestick(prices, { ...ohlc, variant: "ohlc" }),
        errorbar: errorbar(prices, { x: "x", y1: "low", y2: "high", strokeWidth: 3 }),
        rug: rug(prices, { x: "x", strokeWidth: 3 }),
        segment: segment(prices, { x: "x", y: ["low", "high"], width: 4, caps: { to: "arrow" } }),
        histogram: histogram(prices, { x: "y", bins: [0, 2.5, 5, 7.5, 10] }),
        steps: histogram(prices, { x: "y", bins: [0, 2.5, 5, 7.5, 10], element: "step" }),
        polygon: histogram(prices, { x: "y", bins: [0, 2.5, 5, 7.5, 10], element: "poly" }),
        boxplot: boxplot(table({ g: ["a", "a", "a", "a", "a"], v: [3, 4, 5, 6, 9.5] }), {
          x: "g",
          y: "v",
        }),
        boxen: boxen(prices, { x: "c", y: "y" }),
        violin: violin(table({ g: ["a", "a", "a", "a"], v: [2, 4, 5, 7] }), { x: "g", y: "v" }),
        quartiles: violin(table({ g: ["a", "a", "a", "a"], v: [2, 4, 5, 7] }), {
          x: "g",
          y: "v",
          inner: "quartiles",
        }),
      };
      // Marks along a continuous x are kept clear of the plot's edges.
      const banded = new Set(["waterfall", "boxplot", "boxen", "violin", "quartiles"]);
      for (const [name, mark] of Object.entries(marks)) {
        const x = { show: false, grid: false, ...(banded.has(name) ? {} : { padding: 0.2 }) };
        const { taken, differ } = reach(mark, { x });
        expect(taken, name).toBeGreaterThan(20);
        expect(differ, name).toBe(0);
      }
      // Steps along y, a selection highlighted: dimmed and selected parts and the line along their tops.
      const values = table({ v: [1, 2, 3, 6, 7, 9] });
      const store = selectionStore(values);
      const selection = rowSelection({ store, channel: "focus" });
      const lit = reach(
        histogram(values, { y: "v", bins: [0, 2.5, 5, 7.5, 10], element: "step" }),
        { rowSelection: selection, x: { show: false, grid: false } },
        (model) => {
          selection.highlight(model);
          store.set("focus", selectRows(new RowSet(values).addAll([0, 3])));
        },
      );
      expect(lit.taken).toBeGreaterThan(20);
      expect(lit.differ).toBe(0);
    },
    undefined,
    // Every pixel of fifteen plots is read: Firefox takes over 15 s on a loaded machine.
    60000,
  );

  contractTest("svg.titles.shapes.pixels", () => {
    // Between two waterfall bodies, nothing; inside each, its own title.
    const bridge = titledSvg([waterfall(prices, { x: "c", y: "y", connectors: false })]);
    const bodies = [...bridge.svg.querySelectorAll<SVGPathElement>('path[pointer-events="all"]')];
    const [first, second] = bodies.map((body) => body.getBBox());
    const middle = (b: DOMRect) => [b.x + b.width / 2, b.y + b.height / 2] as const;
    expect(bridge.titleAt(...middle(first!))).toMatch(/^a\n/);
    expect(bridge.titleAt(...middle(second!))).toMatch(/^b\n/);
    const gap = (first!.x + first!.width + second!.x) / 2;
    expect(bridge.titleAt(gap, first!.y + first!.height - 1)).toBeUndefined();
    // An OHLC bar's line takes the pointer; beside it, between its ticks, nothing does.
    const bars = titledSvg([
      candlestick(prices, {
        x: "x",
        open: "low",
        high: "high",
        low: "low",
        close: "y",
        variant: "ohlc",
      }),
    ]);
    const bar0 = bars.svg.querySelector<SVGPathElement>('path[pointer-events="all"]')!;
    const { x, y, width, height } = bar0.getBBox();
    const centre = x + width / 2;
    expect(bars.titleAt(centre, y + height * 0.4)).toMatch(/^1\n/);
    expect(bars.titleAt(centre + width / 4, y + height * 0.4)).toBeUndefined();
    // A hollow candle's hollow takes no pointer; its side does.
    const hollow = titledSvg([
      candlestick(prices, { x: "x", open: "low", high: "high", low: "low", close: "y" }),
    ]);
    const candle = hollow.svg
      .querySelector<SVGPathElement>('path[pointer-events="all"]')!
      .getBBox();
    // Its body is the lower half of its box (open 1, close 2, high 3).
    const body = candle.y + candle.height * 0.75;
    expect(hollow.titleAt(candle.x + candle.width / 2 - 2, body)).toBeUndefined();
    expect(hollow.titleAt(candle.x + 0.2, body)).toMatch(/^1\n/);
    // A polygon's bins meet at their shared edge, not halfway between their points.
    const polygon = titledSvg([
      histogram(table({ v: [1, 1, 1, 4, 9] }), { x: "v", bins: [0, 2, 8, 10], element: "poly" }),
    ]);
    const plot = polygon.model.panels()[0]!.plot;
    const edge = polygon.model.inspectorOf("")!.marks[0]!.frame.x.map(2);
    const low = plot.y + plot.height - 2;
    expect(polygon.titleAt(edge - 1, low)).toMatch(/^1\n/);
    expect(polygon.titleAt(edge + 1, low)).toMatch(/^5\n/);
    // A violin filled with no opacity takes the pointer on its outline, not
    // inside it (where its drawing's own invisible fill still covers what is under it).
    const clear = titledSvg([
      point(table({ g: ["a"], v: [5] }), { x: "g", y: "v" }),
      violin(table({ g: ["a", "a", "a", "a"], v: [2, 4, 6, 8] }), {
        x: "g",
        y: "v",
        inner: "none",
        fillOpacity: 0,
      }),
    ]);
    const [dot, shape] = [
      ...clear.svg.querySelectorAll<SVGGraphicsElement>('[pointer-events="all"]'),
    ].map((target) => target.getBBox());
    expect(clear.titleAt(dot!.x + dot!.width / 2, dot!.y + dot!.height / 2)).toBeUndefined();
    // Its outline at its widest, halfway up.
    const side = shape!.y + shape!.height / 2;
    expect(clear.titleAt(shape!.x + 0.3, side)).toMatch(/^a\nv: median 5/);
    expect(clear.titleAt(shape!.x - 3, side)).toBeUndefined();
    // Overlapping items: the one painted later takes the pointer where both are.
    const overlaid = table({ x: [1, 1], low: [2, 3], high: [6, 7], s: ["under", "over"] });
    const two = titledSvg([
      errorbar(overlaid, { x: "x", y1: "low", y2: "high", series: "s", strokeWidth: 4 }),
    ]);
    const stem = two.svg
      .querySelectorAll<SVGPathElement>('path[pointer-events="all"]')[1]!
      .getBBox();
    const [cx, both, top] = [stem.x + stem.width / 2, stem.y + stem.height / 2, stem.y + 3];
    expect(two.titleAt(cx, both)).toMatch(/^1\nover:/);
    expect(two.titleAt(cx, top)).toMatch(/^1\nover:/);
    // A hidden series takes no pointer where it would be; one under it still does.
    const hidden = titledSvg(
      [errorbar(overlaid, { x: "x", y1: "low", y2: "high", series: "s", strokeWidth: 4 })],
      {},
      (model) => model.hidden.add(model.series().find((s) => s.label === "over")!.key),
    );
    expect(hidden.titleAt(cx, top)).toBeUndefined();
    expect(hidden.titleAt(cx, both)).toMatch(/^1\nunder:/);
  });

  contractTest("svg.titles.bins.pixels", () => {
    // Inside each bin's strip of an outline, near its base, that bin's title:
    // binned along x or y, steps or a polygon, an axis reversed, highlighted.
    const values = table({ v: [1, 4, 4, 6, 9] });
    const edges = [0, 2.5, 5, 7.5, 10];
    const centers = ["1.25", "3.75", "6.25", "8.75"];
    const store = selectionStore(values);
    const selection = rowSelection({ store, channel: "focus" });
    const lit = (model: ChartModel) => {
      selection.highlight(model);
      store.set("focus", selectRows(new RowSet(values).addAll([0, 2])));
    };
    const cases: [string, "x" | "y", "step" | "poly", Partial<ChartConfig>, typeof lit?][] = [
      ["steps along x", "x", "step", {}],
      ["steps along y", "y", "step", {}],
      ["polygon along x", "x", "poly", {}],
      ["polygon along y", "y", "poly", {}],
      ["steps along x reversed", "x", "step", { x: { show: false, grid: false, domain: [10, 0] } }],
      ["highlighted steps along y", "y", "step", { rowSelection: selection }, lit],
    ];
    for (const [name, along, element, config, prepare] of cases) {
      const mark = histogram(
        values,
        along === "x" ? { x: "v", bins: edges, element } : { y: "v", bins: edges, element },
      );
      const across = along === "x" ? { y: { show: false, grid: false } } : {};
      const { model, titleAt } = titledSvg([mark], { ...across, ...config }, prepare);
      const { frame } = model.inspectorOf("")!.marks[0]!;
      const plot = model.panels()[0]!.plot;
      centers.forEach((center, b) => {
        // A polygon's outer bins hold it from their center inward.
        const [from, to] =
          element === "poly" && b === 0
            ? [Number(center), edges[b + 1]!]
            : element === "poly" && b === centers.length - 1
              ? [edges[b]!, Number(center)]
              : [edges[b]!, edges[b + 1]!];
        const at = frame[along].map((from + to) / 2);
        const [x, y] = along === "x" ? [at, plot.y + plot.height - 2] : [plot.x + 2, at];
        expect(titleAt(x, y)?.split("\n")[0], `${name}, bin ${b}`).toBe(center);
      });
    }
    // Bins outlined in dashes, hollow: along a bin's top, its dashes take
    // the pointer and the gaps between them do not.
    const dashed = histogram(values, {
      x: "v",
      bins: [0, 10],
      selected: { fillOpacity: 0, stroke: "#000", strokeWidth: 6, dash: [4, 12] },
    });
    const { svg, titleAt } = titledSvg(
      [dashed],
      { y: { show: false, grid: false }, rowSelection: selection },
      (model) => {
        selection.highlight(model);
        store.set("focus", selectRows(new RowSet(values).addAll([0, 1, 2, 3, 4])));
      },
    );
    const bin = svg.querySelector<SVGGraphicsElement>('[pointer-events="all"]')!.getBBox();
    const top = Array.from({ length: Math.floor(bin.width) - 16 }, (_, i) =>
      titleAt(bin.x + 8.5 + i, bin.y),
    );
    expect(top.filter((title) => title?.startsWith("5\n")).length).toBeGreaterThan(0);
    expect(top.filter((title) => title === undefined).length).toBeGreaterThan(0);
  });

  contractTest("svg.titles.reach", () => {
    const one = table({ c: ["a"], v: [5] });
    const outlined = { stroke: "#000000", strokeWidth: 12 } as const;
    const marks = {
      // A triangle's corners, round as its outline joins.
      triangle: point(table({ x: [1], y: [5] }), {
        x: "x",
        y: "y",
        symbol: "triangle",
        radius: 12,
        ...outlined,
      }),
      // A bar's outline beyond its fill, all round or on one side.
      bar: bar(one, { x: "c", y: "v", ...outlined }),
      capped: bar(one, { x: "c", y: "v", strokeSides: ["top"], ...outlined }),
    };
    for (const [name, mark] of Object.entries(marks)) {
      const { taken, differ } = reach(mark);
      expect(taken, name).toBeGreaterThan(100);
      expect(differ, name).toBe(0);
    }
  });
});
