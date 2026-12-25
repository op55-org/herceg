// An SVG export's items (`report: "items"`) carry what a click on each
// carries in a mounted chart of the same size: its key, its series' key and
// reference, its row and rows, and its box.
import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import type { Chart, ChartOptions } from "../../src/dom/chart.ts";
import type { ItemTarget } from "../../src/dom/events.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { custom } from "../../src/marks/custom.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { graph } from "../../src/marks/graph.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rug } from "../../src/marks/rug.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { segment } from "../../src/marks/segment.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import type { DrawnItem } from "../../src/render/items.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { contractTest } from "../helpers/contracts.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { frame, heard, host, key, mount, pointer } from "./interaction/helpers.ts";

checkOmissionParity();

const WIDTH = 420;
const HEIGHT = 260;

/** Clicks (x, y) of the chart, and gives the item target the click reported. */
async function clickAt(chart: Chart, x: number, y: number): Promise<ItemTarget> {
  const clicks = heard(chart, "click");
  pointer(chart, "pointerdown", x, y);
  pointer(chart, "pointerup", x, y);
  await frame();
  const target = clicks.at(-1)?.target;
  expect(target?.kind).toBe("item");
  return target as ItemTarget;
}

/** The middle of an item's box. */
const middle = ({ box }: DrawnItem) => [box.x + box.width / 2, box.y + box.height / 2] as const;

/**
 * Each item of `options` as exported, statically and from the mounted
 * chart, against what a click on it reports: at its box's middle, or at
 * `on`, a point it paints. With `clipped`, items may be cut by their clip,
 * which cuts the export's box and not a click's.
 */
async function clickEach(
  options: ChartOptions,
  clipped = false,
  on: (item: DrawnItem) => readonly [number, number] = middle,
) {
  const chart = await mount(options, host(WIDTH, HEIGHT));
  const mounted = renderToSVG(chart, { report: "items" }).items;
  const fromOptions = renderToSVG(
    { ...options, locale: "en-US", width: WIDTH, height: HEIGHT },
    { report: "items", measureText: measurer(document) },
  ).items;
  // Static options laid out at the chart's size draw what it draws.
  const named = ({ key, seriesKey, row, rows }: DrawnItem) => ({ key, seriesKey, row, rows });
  expect(fromOptions.map(named)).toEqual(mounted.map(named));
  fromOptions.forEach(({ box }, i) => {
    for (const side of ["x", "y", "width", "height"] as const)
      expect(box[side]).toBeCloseTo(mounted[i]!.box[side], 1);
  });
  for (const item of mounted) {
    const { box } = item;
    const target = await clickAt(chart, ...on(item));
    expect(target.item).toBe(item.key);
    expect(target.series).toBe(item.seriesKey);
    expect(target.mark).toBe(item.mark);
    expect(target.markId).toBe(item.markId);
    expect(target.panel).toBe(item.panel);
    expect(target.row).toBe(item.row);
    // A layout item's target is at its point; its item, its whole box.
    const whole = target.box!;
    const [across, down] = [box.x + box.width, box.y + box.height];
    const layout = item.kind === "node" || item.kind === "link";
    // A click's box holds what is drawn of a candle or a group; an item's is that.
    if (!layout && (clipped || ["candle", "box", "violin"].includes(item.kind))) {
      expect(box.x).toBeGreaterThanOrEqual(whole.x - 1e-3);
      expect(box.y).toBeGreaterThanOrEqual(whole.y - 1e-3);
      expect(across).toBeLessThanOrEqual(whole.x + whole.width + 1e-3);
      expect(down).toBeLessThanOrEqual(whole.y + whole.height + 1e-3);
    } else if (!layout)
      for (const side of ["x", "y", "width", "height"] as const)
        expect(box[side]).toBeCloseTo(whole[side], 3);
    expect([...target.rows!().positions]).toEqual(item.rows);
    if (target.series !== undefined)
      expect(chart.referenceOf("series", target.series)).toEqual(item.series);
  }
  return mounted;
}

describe("an SVG export's items", () => {
  it.each(["geopoint", "geoshape"] as const)(
    "skips disabled %s layers during keyboard and overlapping hover inspection, keeping their click targets",
    async (kind) => {
      const rows = table({ lon: [0, 10], lat: [0, 0] });
      const regions = fromGeoJSON({
        type: "FeatureCollection",
        features: [0, 10].map((x) => ({
          type: "Feature" as const,
          properties: {},
          geometry: {
            type: "Polygon" as const,
            coordinates: [
              [
                [x - 2, -2],
                [x + 2, -2],
                [x + 2, 2],
                [x - 2, 2],
                [x - 2, -2],
              ],
            ],
          },
        })),
      });
      const layer = (inspect: boolean) =>
        kind === "geopoint"
          ? geopoint(rows, { longitude: "lon", latitude: "lat", inspect })
          : geoshape(regions, { inspect });
      const chart = await mount(
        { marks: [layer(false), layer(true), layer(false)] },
        host(WIDTH, HEIGHT),
      );
      const { items } = renderToSVG(chart, { report: "items" });
      expect(items.map(({ mark }) => mark)).toEqual([0, 0, 1, 1, 2, 2]);
      const hovers = heard(chart, "hover");
      const reading = () => hovers.at(-1)?.inspection?.points[0];
      chart.root.focus();
      for (const [name, row] of [
        ["ArrowRight", 0],
        ["ArrowRight", 1],
        ["ArrowRight", 1],
        ["Home", 0],
        ["ArrowDown", 1],
        ["ArrowUp", 0],
        ["End", 1],
        ["ArrowLeft", 0],
      ] as const) {
        key(chart, name);
        expect(reading()).toMatchObject({ mark: 1, row });
      }
      key(chart, "Escape");
      const box = items[2]!.box;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      pointer(chart, "pointermove", x, y);
      await expect.poll(reading).toMatchObject({ mark: 1, row: 0 });
      const clicked = await clickAt(chart, x, y);
      expect(clicked).toMatchObject({ mark: 2, item: items[4]!.key, row: 0 });
      expect([...clicked.rows!().positions]).toEqual(items[4]!.rows);
    },
  );

  it("map layers list the keys and rows a live click carries", async () => {
    const regions = fromGeoJSON({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "Land" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [5, 0],
                [5, 5],
                [0, 5],
                [0, 0],
              ],
            ],
          },
        },
      ],
    } as never);
    const cities = table({ lon: [10, 15], lat: [0, 5], name: ["A", "B"] });
    const chart = await mount(
      {
        marks: [
          geoshape(regions, { labelField: "name", id: "land" }),
          geopoint(cities, { longitude: "lon", latitude: "lat", itemKey: "name", id: "cities" }),
        ],
      },
      host(WIDTH, HEIGHT),
    );
    const { items, unlisted } = renderToSVG(chart, { report: "items" });
    expect(unlisted).toEqual([]);
    expect(items).toHaveLength(3);
    for (const item of items) {
      const { box } = item;
      const target = await clickAt(chart, box.x + box.width / 2, box.y + box.height / 2);
      expect(target).toMatchObject({
        item: item.key,
        mark: item.mark,
        markId: item.markId,
        row: item.row,
        panel: item.panel,
      });
      expect([...target.rows!().positions]).toEqual(item.rows);
    }
    chart.destroy();
  });

  contractTest(
    "export.svg.items.clicks",
    async () => {
      const teams = table({ team: ["A", "B", "C"], v: [1, 2, 3] });
      const items = await clickEach({ marks: [bar(teams, { x: "team", y: "v", id: "teams" })] });
      expect(items.map(({ key, rows }) => [key, rows])).toEqual([
        ['["teams","v","A"]', [0]],
        ['["teams","v","B"]', [1]],
        ['["teams","v","C"]', [2]],
      ]);
      expect(items[0]!.series).toEqual({ mark: "teams", series: "v" });
    },
    "are what clicks on bars carry",
  );

  it("lists clickable line observations beside an unlisted crowded bar mark", async () => {
    const bars = table({
      x: Float64Array.from({ length: 2000 }, (_, i) => i),
      v: new Float64Array(2000).fill(1),
    });
    const trend = table({ x: [0, 1000, 1999], v: [4, 5, 4] });
    const options = {
      marks: [
        bar(bars, { x: "x", y: "v", id: "bars" }),
        line(trend, { x: "x", y: "v", id: "trend" }),
      ],
    };
    const chart = await mount(options, host(WIDTH, HEIGHT));
    const mounted = renderToSVG(chart, { report: "items" });
    const staticOutput = renderToSVG(
      { ...options, width: WIDTH, height: HEIGHT },
      { report: "items", measureText: measurer(document) },
    );
    expect(mounted.unlisted).toEqual([
      { panel: "", mark: 0, markId: "bars", type: "bar", reason: "crowded" },
    ]);
    expect(staticOutput.unlisted).toEqual(mounted.unlisted);
    expect(staticOutput.items).toEqual(mounted.items);
    expect(mounted.items).toHaveLength(3);
    for (const item of mounted.items) {
      const target = await clickAt(chart, item.box.x, item.box.y);
      expect(target.item).toBe(item.key);
      expect(target.markId).toBe("trend");
      expect([...target.rows!().positions]).toEqual(item.rows);
    }
  });

  it("are what clicks on stacked bars sharing an itemKey carry", async () => {
    const orders = table({
      day: ["mon", "tue", "mon", "tue"],
      amount: [1, 2, 3, 1],
      order: ["a", "b", "a", "c"],
      region: ["N", "N", "S", "S"],
    });
    const items = await clickEach({
      marks: [
        bar(orders, {
          x: "day",
          y: "amount",
          series: "region",
          stack: true,
          itemKey: "order",
          id: "o",
        }),
      ],
    });
    // Order "a" is two bars, one in each region's stack, which a click on either selects.
    expect(
      items.filter(({ key }) => key === '["o","a"]').map(({ row, rows }) => [row, rows]),
    ).toEqual([
      [0, [0, 2]],
      [2, [0, 2]],
    ]);
  });

  it("are what clicks on cells, bins, and hexagons carry", async () => {
    const cells = table({
      x: ["a", "a", "b", "b", "a"],
      y: ["p", "q", "p", "q", "p"],
      v: [1, 2, 3, 4, 5],
    });
    const heat = await clickEach({
      marks: [heatmap(cells, { x: "x", y: "y", color: "v", id: "h" })],
    });
    expect(heat.find(({ key }) => key === '["h","a","p"]')?.rows).toEqual([0, 4]);
    const values = table({ v: [1, 1.5, 2, 2.2, 3, 3.1, 3.9] });
    await clickEach({ marks: [histogram(values, { x: "v", bins: 3, id: "hist" })] });
    await clickEach({ marks: [histogram(values, { x: "v", y: "v", bins: 2 })] });
    const heavy = table({ x: [0.5, 0.5, 1.5], y: [0.5, 0.5, 1.5], w: [1e308, 1e308, 1] });
    const finite = await clickEach({
      marks: [histogram(heavy, { x: "x", y: "y", weight: "w", bins: 2 })],
    });
    expect(finite.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
      ["bin", "[0,[1,1.5],[1,1.5]]", [2]],
    ]);
    const xy = table({ x: [0, 0.1, 1, 1.1, 2], y: [0, 0.1, 1, 1.1, 2] });
    await clickEach({ marks: [hexbin(xy, { x: "x", y: "y", bins: 3 })] });
  });

  it("leaves clicks on a hexagon unlimited when its rows pass the export's budget", async () => {
    const many = table({
      x: new Float64Array(50_001).fill(1),
      y: new Float64Array(50_001).fill(1),
    });
    const chart = await mount({ marks: [hexbin(many, { x: "x", y: "y", bins: 1 })] });
    expect(renderToSVG(chart, { report: "items" })).toMatchObject({
      items: [],
      unlisted: [{ panel: "", mark: 0, type: "hexbin", reason: "budget-exceeded" }],
    });
    const target = await clickAt(
      chart,
      chart.toPixel(1, { axis: "x" })!,
      chart.toPixel(1, { axis: "y" })!,
    );
    expect([...target.rows!().positions]).toEqual(Array.from({ length: 50_001 }, (_, i) => i));
  });

  it("are what clicks on a treemap's nodes carry", async () => {
    const shares = table({ team: ["x", "y", "z"], n: [3, 2, 1] });
    const items = await clickEach({
      marks: [treemap(shares, { path: ["team"], value: "n", id: "t" })],
    });
    expect(items.map(({ key, rows }) => [key, rows])).toEqual([
      ['["t","x"]', [0]],
      ['["t","y"]', [1]],
      ['["t","z"]', [2]],
    ]);
  });

  it("are what clicks on Sankey and network nodes and links carry", async () => {
    const flows = table({ from: ["a", "a", "b"], to: ["b", "c", "c"], n: [3, 1, 2] });
    await clickEach({
      marks: [sankey(flows, { source: "from", target: "to", value: "n", id: "s" })],
    });
    const people = table({ name: ["a", "b", "c"], team: ["x", "y", "x"] });
    const links = table({ from: ["a", "b", "c"], to: ["b", "c", "d"] });
    const items = await clickEach({
      marks: [graph(links, { source: "from", target: "to", nodes: people, node: "name", id: "g" })],
    });
    expect(items.find(({ key }) => key === '["g","a"]')).toMatchObject({
      rowTable: "nodes",
      rows: [0],
    });
  });

  it("are what clicks on a box plot's boxes carry", async () => {
    const latency = table({
      region: ["N", "N", "N", "S", "S", "S"],
      ms: [1, 2, 3, 3, 4, 5],
      k: ["a", "b", "a", "b", "a", "b"],
    });
    const items = await clickEach({
      marks: [boxplot(latency, { x: "region", y: "ms", series: "k", id: "b" })],
    });
    expect(items.map(({ key }) => key)).toEqual([
      '["b","a","N"]',
      '["b","a","S"]',
      '["b","b","N"]',
      '["b","b","S"]',
    ]);
  });

  it("are what clicks on points and line observations carry", async () => {
    const xy = table({ x: [1, 2, 3, 4], v: [2, 4, 1, 3], w: [1, 1, 2, 2] });
    const items = await clickEach({
      marks: [line(xy, { x: "x", y: "w", id: "trend" }), point(xy, { x: "x", y: "v", id: "dots" })],
    });
    expect(items.map(({ kind }) => kind)).toEqual([
      ...Array(4).fill("observation"),
      ...Array(4).fill("point"),
    ]);
  });

  it("are what clicks on a log axis' stacked zeros carry", async () => {
    // One layer: where layers share an edge, the one painted over it is clicked there.
    const t = table({ x: [1, 2, 3], a: [0, 1, 2] });
    for (const orient of ["x", "y"] as const) {
      const items = await clickEach(
        orient === "x"
          ? {
              marks: [area(t, { x: "x", y: ["a"], stack: true })],
              y: { type: "log", domain: [0.1, 10] },
            }
          : {
              marks: [area(t, { y: "x", x: ["a"], stack: true, orient: "y" })],
              x: { type: "log", domain: [0.1, 10] },
            },
      );
      expect(items.map(({ row }) => row)).toEqual([0, 1, 2]);
    }
  });

  it("are what clicks on points the clip cuts carry", async () => {
    const xy = table({ x: [1, 2, 3, 4], v: [2, 4, 1, 3] });
    const items = await clickEach(
      { marks: [point(xy, { x: "x", y: "v", radius: 10 })], x: { domain: [1.05, 3.95] } },
      true,
    );
    expect(items.map(({ row }) => row)).toEqual([0, 1, 2, 3]);
  });

  // Two series interleaved, so that a row is not its place in its series.
  const readings = () =>
    table({
      at: [1, 2, 3, 4, 5, 6],
      region: ["N", "N", "S", "S", "S", "N"],
      kind: ["x", "y", "x", "y", "x", "x"],
      low: [0, 1, 2, 3, 8, 4],
      open: [1, 2, 3, 4, 9, 5],
      close: [2, 1, 4, 3, 10, 4.5],
      high: [3, 4, 5, 6, 12, 7],
    });

  it("are what clicks on violins and boxen plots carry", async () => {
    for (const make of [violin, boxen]) {
      const options = { x: "region", y: "open", series: "kind", id: "m" } as const;
      const items = await clickEach({ marks: [make(readings(), options)] });
      expect(items.map(({ key, rows }) => [key, rows])).toEqual([
        ['["m","x","N"]', [0, 5]],
        ['["m","x","S"]', [2, 4]],
        ['["m","y","N"]', [1]],
        ['["m","y","S"]', [3]],
      ]);
    }
  });

  it("are what clicks on error bars, rugs, and candles carry", async () => {
    const data = readings();
    const series = { series: "kind", id: "m" } as const;
    for (const mark of [
      errorbar(data, { x: "at", y1: "low", y2: "high", ...series }),
      errorbar(data, { y: "at", x1: "low", x2: "high", ...series }),
      rug(data, { x: "at", ...series }),
    ]) {
      const items = await clickEach({ marks: [mark], x: { padding: 0.1 } });
      expect(items.map(({ row }) => row)).toEqual([0, 2, 4, 5, 1, 3]);
    }
    // A rising candle is hollow: its wick, under its high, is painted.
    const prices = { open: "open", high: "high", low: "low", close: "close" } as const;
    const candles = await clickEach(
      { marks: [candlestick(data, { x: "at", ...prices, id: "m" })], x: { padding: 0.1 } },
      false,
      ({ box }) => [box.x + box.width / 2, box.y + 1],
    );
    expect(candles.map(({ kind, row }) => [kind, row])).toEqual(
      [0, 1, 2, 3, 4, 5].map((row) => ["candle", row]),
    );
  });

  it("are what clicks on segments carry, those sharing an itemKey too", async () => {
    const shifts = table({
      person: ["Ana", "Ben", "Ana", "Ben"],
      from: [1, 2, 6, 7],
      to: [4, 5, 9, 9],
      shift: ["a", "b", "a", "c"],
    });
    const items = await clickEach({
      marks: [
        segment(shifts, {
          x: ["from", "to"],
          y: "person",
          width: 6,
          caps: { from: "dot", to: "arrow" },
          itemKey: "shift",
          id: "s",
        }),
      ],
      x: { domain: [0, 10] },
    });
    expect(items.map(({ key, row, rows }) => [key, row, rows])).toEqual([
      ['["s","a"]', 0, [0, 2]],
      ['["s","b"]', 1, [1]],
      ['["s","a"]', 2, [0, 2]],
      ['["s","c"]', 3, [3]],
    ]);
  });

  it("are what clicks on custom marks carry, whether or not they draw items", async () => {
    for (const drawn of [true, false]) {
      const mark = custom(readings(), {
        x: "at",
        y: "open",
        series: "kind",
        id: "own",
        draw({ series, x, y, item, circle }) {
          for (const s of series)
            for (let k = 0; k < s.length; k++) {
              const row = s.rowAt(k);
              const dot = () => circle(x(s.x[row]!), y(s.y[row]!), 5);
              if (drawn) item(s, row, dot);
              else dot();
            }
        },
      });
      const items = await clickEach({
        marks: [mark],
        x: { domain: [0, 7] },
        y: { domain: [0, 12] },
      });
      expect(items.map(({ kind, row }) => [kind, row])).toEqual(
        [0, 2, 4, 5, 1, 3].map((row) => ["shape", row]),
      );
    }
  });

  it("are what clicks in each facet panel carry, beside what a selection lights", async () => {
    const data = readings();
    const store = selectionStore(data);
    store.set("picked", selectRows(new RowSet(data).add(0).add(4)));
    const items = await clickEach({
      marks: [violin(data, { x: "region", y: "open", id: "v" })],
      facet: facet("kind"),
      rowSelection: rowSelection({ store, channel: "picked", events: [] }),
    });
    expect(items.map(({ panel, key, rows }) => [panel, key, rows])).toEqual([
      ["x", '["v","N"]', [0, 5]],
      ["x", '["v","S"]', [2, 4]],
      ["y", '["v","N"]', [1]],
      ["y", '["v","S"]', [3]],
    ]);
  });
});
