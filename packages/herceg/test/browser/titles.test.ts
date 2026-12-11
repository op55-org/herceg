// Titled targets in static SVG, in a page: each takes the pointer where its
// item paints, its outline included, corners and all, and nowhere else, and
// says what the live tooltip says of that item.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fromGeoJSON } from "../../src/data/geojson.ts";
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
import { contour } from "../../src/marks/contour.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { graph } from "../../src/marks/graph.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { radar } from "../../src/marks/radar.ts";
import { rug } from "../../src/marks/rug.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { segment } from "../../src/marks/segment.ts";
import { placeAt, rowOf } from "../../src/marks/series.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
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
  it("a map point's target ends at its drawn symbol", () => {
    const rows = table({ lon: [0], lat: [0], name: ["Here"] });
    const { model, titleAt } = titledSvg([
      geopoint(rows, {
        longitude: "lon",
        latitude: "lat",
        labelField: "name",
        radius: 10,
        strokeWidth: 0,
      }),
    ]);
    const item = model.items!.panels[0]!.result.item(0);
    const title = `${item.measure}\n${item.label}: ${item.text}`;
    expect(titleAt(item.px + 9, item.py)).toBe(title);
    expect(titleAt(item.px + 11, item.py)).toBeUndefined();
  });

  it.each(["geopoint", "geoshape"] as const)(
    "a %s target takes the pointer only on its visible fill and stroke",
    (kind) => {
      const points = table({ lon: [0], lat: [0] });
      const regions = fromGeoJSON({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [10, 0],
                  [10, 10],
                  [0, 10],
                  [0, 0],
                ],
              ],
            },
          },
        ],
      } as never);
      for (const clear of ["none", "transparent", "rgba(20, 40, 60, 0)", "#12345600"]) {
        for (const filled of [false, true]) {
          const paint = {
            fill: filled ? "#123456" : clear,
            stroke: filled ? clear : "#123456",
            strokeWidth: 4,
          };
          const mark =
            kind === "geopoint"
              ? geopoint(points, { longitude: "lon", latitude: "lat", radius: 10, ...paint })
              : geoshape(regions, paint);
          const { model, titleAt } = titledSvg([mark], { projection: "equirectangular" });
          const { result } = model.items!.panels[0]!;
          const item = result.item(0);
          const [edge, cy] =
            kind === "geopoint"
              ? [item.px + 10, item.py]
              : [result.plane!.x.map(0), result.plane!.y.map((5 * Math.PI) / 180)];
          if (filled) {
            expect(titleAt(item.px, item.py)).toBeDefined();
            expect(titleAt(edge + (kind === "geopoint" ? 1 : -1), cy)).toBeUndefined();
          } else {
            expect(titleAt(item.px, item.py)).toBeUndefined();
            expect(titleAt(edge, cy)).toBeDefined();
            expect(titleAt(edge + (kind === "geopoint" ? 3 : -3), cy)).toBeUndefined();
          }
        }
      }
    },
  );

  it.each(["geopoint", "geoshape"] as const)(
    "titles a %s outline when its fill is entirely outside the plot",
    (kind) => {
      const regions = fromGeoJSON({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [10, 0],
                  [10, 10],
                  [0, 10],
                  [0, 0],
                ],
              ],
            },
          },
        ],
      } as never);
      const paint = { fill: "none", stroke: "#123456", strokeWidth: 2 };
      const mark =
        kind === "geopoint"
          ? geopoint(table({ lon: [0], lat: [0] }), {
              longitude: "lon",
              latitude: "lat",
              radius: 10,
              ...paint,
            })
          : geoshape(regions, paint);
      const radians = Math.PI / 180;
      const { model, titleAt } = titledSvg([mark], { projection: "equirectangular" }, (model) => {
        model.scene(estimateText);
        model.items!.setView(
          {
            x: [10.5 * radians, (10.5 + 284) * radians],
            y: [-154 * radians, 30 * radians],
          },
          undefined,
        );
      });
      const { plot } = model.items!.panels[0]!;
      const cy = plot.y + (kind === "geopoint" ? 30 : 25);
      expect(titleAt(plot.x + 0.2, cy)).toBeDefined();
      expect(titleAt(plot.x + 1.5, cy)).toBeUndefined();
      expect(titleAt(plot.x - 1, cy)).toBeUndefined();
    },
  );

  it("map targets follow multipolygons with holes, through zoom and overlapping layers", () => {
    const ring = (x: number, y: number, size: number) => [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y],
    ];
    const rows = fromGeoJSON({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "Islands", v: 5 },
          geometry: {
            type: "MultiPolygon",
            coordinates: [[ring(0, 0, 10), ring(3, 3, 4)], [ring(15, 0, 5)]],
          },
        },
      ],
    } as never);
    for (const viewport of [undefined, { x: [0.01, 0.31] as const, y: [0.01, 0.15] as const }]) {
      const { model, titleAt } = titledSvg(
        [geoshape(rows, { labelField: "name", color: "v", strokeWidth: 0 })],
        { projection: "equirectangular" },
        (model) => {
          if (viewport) {
            model.scene(estimateText);
            model.items!.setView(viewport, undefined);
          }
        },
      );
      const result = model.items!.panels[0]!.result;
      const px = (longitude: number) => result.plane!.x.map((longitude * Math.PI) / 180);
      const py = (latitude: number) => result.plane!.y.map((latitude * Math.PI) / 180);
      expect(titleAt(px(2), py(5))).toBe("v\nIslands: 5");
      expect(titleAt(px(3) - 1, py(5))).toBe("v\nIslands: 5");
      expect(titleAt(px(3) + 1, py(5))).toBeUndefined();
      expect(titleAt(px(5), py(5))).toBeUndefined();
      expect(titleAt(px(12), py(2))).toBeUndefined();
      expect(titleAt(px(17), py(2))).toBe("v\nIslands: 5");
    }
    const point = table({ lon: [2], lat: [5], name: ["City"] });
    const { model, titleAt } = titledSvg(
      [
        geoshape(rows, { labelField: "name", color: "v" }),
        geopoint(point, { longitude: "lon", latitude: "lat", labelField: "name", radius: 10 }),
      ],
      { projection: "equirectangular" },
    );
    const city = model.items!.panels[0]!.result.item(1);
    expect(titleAt(city.px, city.py)).toContain("City:");
  });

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

describe("titles on layout marks and cells, in a page", () => {
  const sales = table({
    region: ["N", "N", "S", "S"],
    country: ["a", "b", "c", "d"],
    revenue: [1, 2, 3, 4],
  });
  const tree = { path: ["region", "country"], value: "revenue" } as const;
  const flows = table({ from: ["A", "A", "B"], to: ["B", "C", "C"], v: [3, 1, 2] });
  const links = table({ a: ["x", "y", "x", "z"], b: ["y", "z", "z", "x"] });
  const scores = table({
    skill: ["s", "p", "r", "s", "p", "r"],
    score: [1, 2, 3, 3, 2, 1],
    player: ["a", "a", "a", "b", "b", "b"],
  });
  const spokes = { category: "skill", value: "score", series: "player" } as const;
  const points = table({ x: [1, 2, 2, 3, 7, 8], y: [1, 1, 2, 3, 8, 9] });
  /** Distances from (4, 4) on a 9 by 9 grid: rings of contours around its middle. */
  const field = (() => {
    const [x, y, v]: [number[], number[], number[]] = [[], [], []];
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < 9; j++) {
        x.push(i);
        y.push(j);
        v.push(Math.hypot(i - 4, j - 4));
      }
    return table({ x, y, v });
  })();
  const levels = { x: "x", y: "y", color: "v", thresholds: [1, 2, 3] } as const;
  const dial = () =>
    gauge(table({ cpu: [42] }), { value: "cpu", bands: [{ to: 70 }, { to: 100 }] });

  /** What the chart's tooltip shows: its heading, then each line's label and value. */
  const tooltipText = () => {
    const box = [...chart!.root.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
      (div) => div.style.display === "block",
    );
    if (!box || box.children.length < 2) return undefined;
    const [heading, ...lines] = [...box.children];
    return [
      heading!.textContent,
      lines
        .map((line) => {
          const [, label, value] = [...line.children];
          return `${label!.textContent}: ${value!.textContent}`;
        })
        .join(", "),
    ].join("\n");
  };

  it.each([
    ["treemap", treemap(sales, tree)],
    ["sunburst", sunburst(sales, tree)],
    ["sankey", sankey(flows, { source: "from", target: "to", value: "v" })],
    ["graph", graph(links, { source: "a", target: "b", directed: true })],
    ["gauge", dial()],
    ["radar", radar(scores, spokes)],
  ] as const)("%s titles match the keyboard's live tooltip of each item", async (_name, mark) => {
    chart = createChart(host, { locale: "en-US", timeZone: "UTC", legend: false, marks: [mark] });
    await chart.ready;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    const svg = new DOMParser().parseFromString(
      renderToSVG(chart, { tooltip: "title" }),
      "image/svg+xml",
    );
    const titles = [...svg.querySelectorAll('[pointer-events="all"] > title')].map(
      (title) => title.textContent!,
    );
    expect(titles.length).toBeGreaterThan(0);
    chart.root.focus();
    // The keyboard reads every item once, in its own order (titles follow
    // the order items stack in): its tooltip says what that item's title does.
    const read: string[] = [];
    for (let i = 0; i < titles.length; i++) {
      key(chart, "ArrowRight");
      await expect
        .poll(() => (tooltipText() === read.at(-1) ? undefined : tooltipText()), { timeout: 5000 })
        .toBeDefined();
      read.push(tooltipText()!);
    }
    expect(read.sort()).toEqual([...titles].sort());
  });

  it.each([
    ["2D histogram", histogram(points, { x: "x", y: "y", bins: 3 })],
    ["hexbin", hexbin(points, { x: "x", y: "y" })],
    ["contour lines", contour(field, levels)],
    ["contour bands", contour(field, { ...levels, variant: "bands" })],
  ] as const)("%s titles match the live tooltip at each cell", async (name, mark) => {
    chart = createChart(host, {
      locale: "en-US",
      timeZone: "UTC",
      legend: false,
      inspection: { mode: "nearest" },
      marks: [mark],
    });
    await chart.ready;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    const svg = new DOMParser().parseFromString(
      renderToSVG(chart, { tooltip: "title" }),
      "image/svg+xml",
    );
    const titles = [...svg.querySelectorAll('[pointer-events="all"] > title')].map(
      (title) => title.textContent!,
    );
    // Each cell read alone, at its own point, as the pointer there reads it;
    // a contour's but for its heading, which says where the pointer is.
    const placed = !name.startsWith("contour");
    const model = modelOf(chart);
    const inspector = model.inspectorOf(model.panels()[0]!.key)!;
    const root = chart.root.getBoundingClientRect();
    const read: string[] = [];
    let last: string | undefined;
    for (const s of inspector.marks[0]!.visible)
      for (let k = 0; k < s.length; k++) {
        const reading = inspector.inspectAt(
          "x",
          placeAt(s, "x", rowOf(s, k)),
          [s],
          undefined,
          s,
          k,
        );
        const at = reading.points[0];
        if (!at) continue;
        const hover = () =>
          chart!.root.dispatchEvent(
            new PointerEvent("pointermove", {
              bubbles: true,
              clientX: root.left + at.px,
              clientY: root.top + at.py,
            }),
          );
        const before = last;
        // Move again until the tooltip shows: on a slow runner its controller attaches later.
        await expect
          .poll(
            () => {
              hover();
              const text = tooltipText();
              return text === before ? undefined : text;
            },
            { timeout: 5000 },
          )
          .toBeDefined();
        last = tooltipText()!;
        read.push(placed ? last : last.split("\n").slice(1).join("\n"));
      }
    expect(read.sort()).toEqual([...titles].sort());
  });

  contractTest(
    "svg.titles.layouts.reach",
    () => {
      // Each item's target takes the pointer exactly where it paints: tiles
      // and sectors without the gaps between them, Sankey bands and nodes, a
      // network's strokes, arrowheads, and rings, a gauge's dial and bands,
      // hexagons with their hairlines, contour bands with their holes, and
      // level lines.
      const marks = {
        treemap: treemap(sales, { ...tree, labels: false }),
        sunburst: sunburst(sales, { ...tree, labels: false }),
        sankey: sankey(flows, { source: "from", target: "to", value: "v", labels: false }),
        graph: graph(links, { source: "a", target: "b", directed: true, labels: false }),
        gauge: dial(),
        hexbin: hexbin(points, { x: "x", y: "y" }),
        lines: contour(field, levels),
        bands: contour(field, { ...levels, variant: "bands" }),
      };
      for (const [name, mark] of Object.entries(marks)) {
        const { taken, differ } = reach(mark, { x: { show: false, grid: false } });
        expect(taken, name).toBeGreaterThan(20);
        expect(differ, name).toBe(0);
      }
    },
    undefined,
    // Every pixel of eight plots is read: Firefox takes over 15 s on a loaded machine.
    60000,
  );

  contractTest("svg.titles.layouts.pixels", () => {
    const at = (svg: SVGSVGElement, selector: string) =>
      [...svg.querySelectorAll<SVGGraphicsElement>('[pointer-events="all"]')].find((target) =>
        target.querySelector(":scope > title")!.textContent!.includes(selector),
      )!;
    // A treemap's region shows between its tiles: there, its title; on a tile, the tile's.
    const tiles = titledSvg([treemap(sales, { ...tree, labels: false })]);
    const boxes = tiles.model.items!.result()!.items!();
    const south = boxes.find(({ label }) => label === "S")!.box;
    const inner = boxes.filter(({ parent }) => parent === boxes.find((b) => b.label === "S")!.key);
    // Half a pixel clear of every tile, in the gap between them.
    const under = (x: number, y: number) =>
      inner.some(
        ({ box }) =>
          x >= box.x - 0.5 &&
          x <= box.x + box.width + 0.5 &&
          y >= box.y - 0.5 &&
          y <= box.y + box.height + 0.5,
      );
    let gap: [number, number] | undefined;
    for (let x = Math.ceil(south.x) + 0.5; x < south.x + south.width && !gap; x++)
      for (let y = Math.ceil(south.y) + 0.5; y < south.y + south.height && !gap; y++)
        if (!under(x, y)) gap = [x, y];
    expect(gap).toBeDefined();
    expect(tiles.titleAt(...gap!)).toBe("revenue\nS: 7 (70%)");
    for (const { label, box } of inner)
      expect(tiles.titleAt(box.x + box.width / 2, box.y + box.height / 2)).toMatch(
        new RegExp(`^revenue\\n${label}: `),
      );
    // A drilled sunburst's middle is its root; between two sectors, nothing.
    const ring = titledSvg([sunburst(sales, { ...tree, labels: false })], {}, (model) => {
      model.scene(estimateText);
      model.items!.setDrillRoot(["S"]);
    });
    const [middle, first, second] = ring.model.items!.result()!.items!();
    const { cx, cy, innerRadius, outerRadius, endAngle } = first!.sector!;
    expect(ring.titleAt(cx, cy)).toBe(`revenue\n${middle!.label}: 7`);
    const along = (angle: number) => {
      const r = (innerRadius + outerRadius) / 2;
      return [cx + r * Math.sin(angle), cy - r * Math.cos(angle)] as const;
    };
    expect(ring.titleAt(...along(endAngle))).toBeUndefined();
    expect(ring.titleAt(...along(endAngle - 0.2))).toMatch(
      new RegExp(`^revenue\\n${first!.label}: `),
    );
    expect(ring.titleAt(...along(endAngle + 0.2))).toMatch(
      new RegExp(`^revenue\\n${second!.label}: `),
    );
    // Crossing Sankey bands: where two hold a pixel, the later link, as the
    // live pointer picks it; elsewhere, each its own.
    const crossing = table({
      from: ["A", "A", "B", "B"],
      to: ["C", "D", "C", "D"],
      v: [1, 5, 5, 1],
    });
    const diagram = titledSvg([
      sankey(crossing, { source: "from", target: "to", value: "v", labels: false }),
    ]);
    const bands = [
      ...diagram.svg.querySelectorAll<SVGPathElement>('path[pointer-events="all"]'),
    ].filter((path) => path.textContent!.includes("→"));
    expect(bands).toHaveLength(4);
    const { plot } = diagram.model.items!.panels[0]!;
    let shared = 0;
    for (let x = plot.x + 0.5; x < plot.x + plot.width; x += 4)
      for (let y = plot.y + 0.5; y < plot.y + plot.height; y += 2) {
        const pixel = diagram.svg.createSVGPoint();
        [pixel.x, pixel.y] = [x, y];
        const holding = bands.filter((band) => band.isPointInFill(pixel));
        if (holding.length < 2) continue;
        shared++;
        const live = diagram.model.items!.inspect(x, y)!;
        const title = diagram.titleAt(x, y)!;
        expect(title).toBe(holding.at(-1)!.textContent);
        expect(title.split("\n")[1]).toBe(`${live.points[0]!.label}: ${live.points[0]!.text}`);
      }
    expect(shared).toBeGreaterThan(0);
    // A directed link's arrowhead is its link's, beside it nothing.
    const network = titledSvg([
      graph(table({ a: ["x"], b: ["y"] }), { source: "a", target: "b", directed: true }),
    ]);
    const arrow = at(network.svg, "x → y").querySelector("path")!.getAttribute("d")!;
    // Its last segment, from its tip to a wing.
    const [tx, ty, wx, wy] = [...arrow.matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g)]
      .at(-1)!
      .slice(1)
      .map(Number) as [number, number, number, number];
    const [dx, dy] = [wx - tx, wy - ty];
    const length = Math.hypot(dx, dy);
    const [ox, oy] = [tx + dx * 0.6, ty + dy * 0.6];
    expect(network.titleAt(ox, oy)).toMatch(/\nx → y: /);
    // Past the wing's end, away from the link, nothing.
    const past = (length + 4) / length;
    expect(network.titleAt(tx + dx * past, ty + dy * past)).toBeUndefined();
    // A contour band's hole is the band inside it, or nothing in the middle.
    const bands2 = titledSvg([contour(field, { ...levels, variant: "bands" })], {
      y: { show: false, grid: false },
    });
    const { frame } = bands2.model.inspectorOf("")!.marks[0]!;
    const px = (x: number, y: number) => [frame.x.map(x), frame.y.map(y)] as const;
    expect(bands2.titleAt(...px(4, 4))).toBeUndefined();
    expect(bands2.titleAt(...px(4, 5.5))).toBe("v: 1 – 2");
    expect(bands2.titleAt(...px(4, 6.5))).toBe("v: 2 – 3");
    // A hexagon to its edge, its hairline included; past it, nothing.
    const two = titledSvg([hexbin(table({ x: [1, 9], y: [1, 9] }), { x: "x", y: "y" })]);
    const hexagon = two.svg.querySelector<SVGPathElement>('path[pointer-events="all"]')!;
    const [corner, center] = (() => {
      const [x, y] = hexagon
        .getAttribute("d")!
        .match(/M([\d.]+) ([\d.]+)/)!
        .slice(1)
        .map(Number);
      const box = hexagon.getBBox();
      return [
        [x!, y!],
        [box.x + box.width / 2, box.y + box.height / 2],
      ];
    })();
    const toward = (by: number) => {
      const [dx, dy] = [center![0]! - corner![0]!, center![1]! - corner![1]!];
      const d = Math.hypot(dx, dy);
      return [corner![0]! + (dx / d) * by, corner![1]! + (dy / d) * by] as const;
    };
    const own = hexagon.querySelector("title")!.textContent;
    expect(two.titleAt(...toward(1))).toBe(own);
    expect(two.titleAt(...toward(-2))).toBeUndefined();
    // A 2D bin's cell, and none where no row is.
    const bins = titledSvg([histogram(points, { x: "x", y: "y", bins: 3 })], {
      y: { show: false, grid: false },
    });
    const cells = bins.model.inspectorOf("")!.marks[0]!.frame;
    expect(bins.titleAt(cells.x.map(1), cells.y.map(2.5))?.split("\n")[1]).toBe(
      "x 0 – 2, y 0 – 5: 1",
    );
    expect(bins.titleAt(cells.x.map(5), cells.y.map(2.5))).toBeUndefined();
    // A radar's dot, and none at a hidden series' dot.
    const shown = titledSvg([radar(scores, spokes)], {}, (model) => {
      model.scene(estimateText);
      model.hidden.add(model.legendEntries().find(({ label }) => label === "b")!.key);
    });
    const [, , , ...rest] = [...shown.svg.querySelectorAll('[pointer-events="all"]')];
    expect(rest).toEqual([]);
    const dot = shown.svg.querySelector<SVGPathElement>('path[pointer-events="all"]')!.getBBox();
    expect(shown.titleAt(dot.x + dot.width / 2, dot.y + dot.height / 2)).toBe(
      "score\na: s: 1 (of 0 to 3)",
    );
    // A gauge's track past its value is its item's; its middle is not.
    const meter = titledSvg([dial()]);
    const target = meter.svg.querySelector<SVGPathElement>('path[pointer-events="all"]')!;
    const { x, y, width } = target.getBBox();
    expect(meter.titleAt(x + width / 2, y + 4)).toBe("cpu\ncpu: 42 of 0 to 100");
    expect(meter.titleAt(x + width / 2, y + width / 2)).toBeUndefined();
  });
});
