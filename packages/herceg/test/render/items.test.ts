// A mark's inputs read through its type (Novi's request 34), and the items
// an SVG export drew, with what a click on each carries (request 35).

import { describe, expect, it, vi } from "vitest";
import { RowSet } from "../../src/data/row-set.ts";
import type { Schema } from "../../src/data/table.ts";
import { loadSpec, specToSVG } from "../../src/from-spec.ts";
import {
  area,
  bar,
  boxen,
  boxplot,
  candlestick,
  contour,
  custom,
  errorbar,
  facet,
  geopoint,
  graph,
  heatmap,
  hexbin,
  histogram,
  line,
  line3d,
  pie,
  point,
  point3d,
  referenceOf,
  renderToSVG,
  rowSelection,
  rowView,
  rug,
  rule,
  sankey,
  segment,
  selectionStore,
  selectRows,
  sunburst,
  table,
  treemap,
  violin,
} from "../../src/index.ts";
import { columns, inset, panel } from "../../src/layout.ts";
import type { DataDrawContext } from "../../src/marks/custom.ts";
import { rowsOfDrawn } from "../../src/marks/drawn.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { type DrawnItem, drawnItems } from "../../src/render/items.ts";
import { drawStatic, type StaticOptions } from "../../src/render/static.ts";
import type { RectGeometry } from "../../src/scene/scene.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { contractTest } from "../helpers/contracts.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const size = { width: 300, height: 200 };

describe("a mark's inputs", () => {
  contractTest(
    "mark.inputs.typed",
    () => {
      const teams = table({ team: ["A", "B"], v: [1, 2] });
      const mark = bar(teams, { x: "team", y: "v" });
      expect(mark.table).toBe(teams);
      expect(mark.view).toBeUndefined();
      expect([mark.spec.x, mark.spec.y]).toEqual(["team", "v"]);
      expect([0, 1].map((row) => mark.table.value("team", row))).toEqual(["A", "B"]);
      expect([0, 1].map((row) => mark.table.value("v", row))).toEqual([1, 2]);
    },
    "reads Novi's bar's table and channels through its type",
  );

  contractTest(
    "mark.inputs.view",
    () => {
      const sales = table({ region: ["N", "S", "E", "W"], amount: [3, -1, 5, 2] });
      const shown = rowView(sales, {
        filter: [">", ["field", "amount"], 0],
        sort: [{ field: "amount", order: "descending" }],
      });
      const mark = bar(shown, { x: "region", y: "amount" });
      expect(mark.table).toBe(sales);
      expect(mark.view).toBe(shown);
      expect([...mark.view!.read().indices!]).toEqual([2, 0, 3]);
    },
    "reads a view's rows in its order, as positions in its table",
  );

  contractTest(
    "mark.inputs.loaded",
    () => {
      const spec: ChartSpec = {
        version: 1,
        data: {
          sales: { columns: { region: ["N", "S"], amount: [3, 1] } },
          ranked: { source: "sales", view: { sort: [{ field: "amount", order: "ascending" }] } },
        },
        marks: [
          { type: "bar", data: "sales", x: "region", y: "amount" },
          { type: "point", data: "ranked", x: "region", y: "amount" },
        ],
      } as ChartSpec;
      const { config, tables } = loadSpec(spec);
      const [bars, points] = config.marks;
      expect(bars!.table).toBe(tables.get("sales"));
      expect(bars!.spec).toMatchObject({ type: "bar", x: "region", y: "amount" });
      expect(points!.table).toBe(tables.get("sales"));
      expect([...points!.view!.read().indices!]).toEqual([1, 0]);
    },
    "reads loaded marks alike, their tables named by the spec",
  );
});

describe("an SVG export's items", () => {
  const teams = () => table({ team: ["A", "B"], v: [1, 2] });

  contractTest(
    "export.svg.items",
    () => {
      const marks = [bar(teams(), { x: "team", y: "v", id: "teams" })];
      const { output, reports, items, unlisted } = renderToSVG(
        { marks, ...size },
        { report: "items" },
      );
      expect(output.startsWith("<svg")).toBe(true);
      expect(reports).toHaveLength(1);
      expect(unlisted).toEqual([]);
      expect(
        items.map(({ key, seriesKey, series, row, rows, rowTable }) => ({
          key,
          seriesKey,
          series,
          row,
          rows,
          rowTable,
        })),
      ).toEqual([
        {
          key: '["teams","v","A"]',
          seriesKey: '["teams","v"]',
          series: { mark: "teams", series: "v" },
          row: 0,
          rows: [0],
          rowTable: "data",
        },
        {
          key: '["teams","v","B"]',
          seriesKey: '["teams","v"]',
          series: { mark: "teams", series: "v" },
          row: 1,
          rows: [1],
          rowTable: "data",
        },
      ]);
      expect(
        items.every((item) => item.kind === "bar" && item.mark === 0 && item.markId === "teams"),
      ).toBe(true);
      // A series key's reference, read without a chart.
      expect(referenceOf("series", items[0]!.seriesKey!, marks)).toEqual(items[0]!.series);
      expect(referenceOf("item", items[0]!.key!, marks)).toEqual({
        mark: "teams",
        item: ["v", "A"],
      });
    },
    "lists each bar with what a click on it carries",
  );

  it("boxes each bar where the SVG draws it", () => {
    const { output, items } = renderToSVG(
      { marks: [bar(teams(), { x: "team", y: "v" })], ...size },
      { report: "items" },
    );
    // The bars' path, a rounded rectangle each: its points' bounds.
    const path = output.match(/<path d="(M[^"]*)" fill="#3266d6"/)![1]!;
    const drawn = path
      .split("M")
      .slice(1)
      .map((shape) => {
        const at = shape.match(/[\d.]+/g)!.map(Number);
        const xs = at.filter((_, i) => i % 2 === 0);
        const ys = at.filter((_, i) => i % 2 === 1);
        const [x, y] = [Math.min(...xs), Math.min(...ys)];
        return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
      });
    expect(drawn).toHaveLength(2);
    items.forEach(({ box }, i) => {
      for (const side of ["x", "y", "width", "height"] as const)
        expect(box[side]).toBeCloseTo(drawn[i]![side], 2);
    });
    // The taller bar reaches higher.
    expect(items[1]!.box.y).toBeLessThan(items[0]!.box.y);
  });

  it("gives rows shared by an itemKey to each of its bars", () => {
    const orders = table({ day: ["mon", "tue", "mon"], amount: [1, 2, 3], order: ["a", "b", "a"] });
    const { items } = renderToSVG(
      {
        marks: [bar(orders, { x: "day", y: "amount", itemKey: "order", stack: true })],
        ...size,
      },
      { report: "items" },
    );
    expect(items.map(({ key, row, rows }) => [key, row, rows])).toEqual([
      ['[0,"a"]', 0, [0, 2]],
      ['[0,"b"]', 1, [1]],
      ['[0,"a"]', 2, [0, 2]],
    ]);
    // Two bars of one key keep boxes of their own.
    expect(items[0]!.box).not.toEqual(items[2]!.box);
  });

  it("names the pair a wide mark's series split by a field draws", () => {
    const sales = table({
      month: ["a", "a", "b"],
      east: [1, 2, 3],
      west: [2, 1, 4],
      kind: ["x", "y", "x"],
    });
    const { items } = renderToSVG(
      {
        marks: [bar(sales, { x: "month", y: ["east", "west"], series: "kind", id: "s" })],
        ...size,
      },
      { report: "items" },
    );
    expect(items).toHaveLength(6);
    const first = items.find(
      (item) =>
        item.row === 0 &&
        item.series?.series &&
        typeof item.series.series === "object" &&
        item.series.series.field === "east",
    );
    expect(first).toMatchObject({
      seriesKey: '["s",{"field":"east","value":"x"}]',
      series: { mark: "s", series: { field: "east", value: "x" } },
      rows: [0],
    });
  });

  it("lists line and area observations at their points, once each", () => {
    const xy = table({ x: [1, 2, 3], v: [1, Number.NaN, 2], w: [3, 2, 1] });
    const { items } = renderToSVG(
      {
        marks: [
          line(xy, { x: "x", y: ["v", "w"], id: "lines", markers: true }),
          area(xy, { x: "x", y: "w" }),
        ],
        ...size,
      },
      { report: "items" },
    );
    const lines = items.filter((item) => item.mark === 0);
    // The missing value is no observation; markers add none.
    expect(lines.map(({ seriesKey, row }) => [seriesKey, row])).toEqual([
      ['["lines","v"]', 0],
      ['["lines","v"]', 2],
      ['["lines","w"]', 0],
      ['["lines","w"]', 1],
      ['["lines","w"]', 2],
    ]);
    expect(items.filter((item) => item.mark === 1)).toHaveLength(3);
    for (const { kind, box } of items) {
      expect(kind).toBe("observation");
      expect([box.width, box.height]).toEqual([0, 0]);
    }
    // An area's observation is where its line's is.
    expect(items.find((item) => item.mark === 1 && item.row === 1)!.box).toEqual(
      lines.find((item) => item.seriesKey === '["lines","w"]' && item.row === 1)!.box,
    );
  });

  it("lists a log axis' stacked zeros at its low end, where areas draw them", () => {
    const t = table({ x: [1, 2, 3], a: [0, 1, 2], b: [1, 1, 1] });
    for (const orient of ["x", "y"] as const) {
      const value = orient === "x" ? "y" : "x";
      const { items } = renderToSVG(
        {
          marks: [
            orient === "x"
              ? area(t, { x: "x", y: ["a", "b"], stack: true })
              : area(t, { y: "x", x: ["a", "b"], stack: true, orient: "y" }),
          ],
          [value]: { type: "log", domain: [0.1, 10] },
          ...size,
        },
        { report: "items" },
      );
      expect(items.map(({ row }) => row)).toEqual([0, 1, 2, 0, 1, 2]);
      // The low end: the plot's bottom along y, its left along x.
      const low = orient === "x" ? Math.max : Math.min;
      const ends = items.map(({ box }) => box[value]);
      expect(ends[0]).toBe(low(...ends));
    }
  });

  it("leaves out what the view clips and what is hidden", () => {
    const xy = table({ x: [1, 2, 3, 4], v: [1, 2, 3, 4] });
    const { items } = renderToSVG(
      {
        marks: [line(xy, { x: "x", y: "v", id: "l" }), point(xy, { x: "x", y: "v", id: "p" })],
        x: { domain: [1.5, 3.5] },
        visibility: { hidden: ['["p","v"]'] },
        ...size,
      },
      { report: "items" },
    );
    expect(items.map(({ markId, row }) => [markId, row])).toEqual([
      ["l", 1],
      ["l", 2],
    ]);
  });

  it("cuts a bar's box to its clip", () => {
    const { items } = renderToSVG(
      { marks: [bar(teams(), { x: "team", y: "v" })], y: { domain: [0, 1.5] }, ...size },
      { report: "items" },
    );
    const [low, high] = items;
    expect(high!.box.y).toBeGreaterThanOrEqual(0);
    expect(high!.box.height).toBeLessThan(low!.box.height + low!.box.y);
  });

  it("lists points whose glyphs reach into the clip, cut to it", () => {
    const xy = table({ x: [-0.01, 0, 0.5, 1, 1.01, 1.2], v: [1, 1, 1, 1, 1, 1] });
    const { items } = renderToSVG(
      { marks: [point(xy, { x: "x", y: "v", radius: 10 })], x: { domain: [0, 1] }, ...size },
      { report: "items" },
    );
    const plot = { left: Math.min(...items.map(({ box }) => box.x)) };
    expect(items.map(({ row }) => row)).toEqual([0, 1, 2, 3, 4]);
    const [outside, edge, middle] = items;
    // Cut where the plot starts: less than the whole glyph, and not before it.
    expect(outside!.box.x).toBe(plot.left);
    expect(edge!.box.x).toBe(plot.left);
    expect(outside!.box.width).toBeLessThan(edge!.box.width);
    expect(edge!.box.width).toBeLessThan(middle!.box.width);
  });

  it("lists items per panel, with each panel's rows", () => {
    const sales = table({
      region: ["N", "S", "N", "S"],
      team: ["A", "A", "B", "B"],
      v: [1, 2, 3, 4],
    });
    const { items } = renderToSVG(
      {
        marks: [bar(sales, { x: "team", y: "v", id: "b" })],
        facet: facet("region"),
        width: 400,
        height: 200,
      },
      { report: "items" },
    );
    expect(items.map(({ panel, key, rows }) => [panel, key, rows])).toEqual([
      ["N", '["b","v","A"]', [0]],
      ["N", '["b","v","B"]', [2]],
      ["S", '["b","v","A"]', [1]],
      ["S", '["b","v","B"]', [3]],
    ]);
  });

  it("keys points of `pick: false` null, as clicks pass through them", () => {
    const { items } = renderToSVG(
      { marks: [point(teams(), { x: "team", y: "v", pick: false })], ...size },
      { report: "items" },
    );
    expect(items.map(({ key, row, rows }) => [key, row, rows])).toEqual([
      [null, 0, [0]],
      [null, 1, [1]],
    ]);
  });

  it("lists pie and funnel items with their rows, of no series", () => {
    const sales = table({ region: ["N", "S", "N", "E"], amount: [3, 2, 1, 0] });
    const { items } = renderToSVG(
      { marks: [pie(sales, { category: "region", value: "amount", id: "share" })], ...size },
      { report: "items" },
    );
    // A slice of no positive value has no room, and is not drawn.
    expect(items.map(({ kind, key, rows, seriesKey }) => [kind, key, rows, seriesKey])).toEqual([
      ["sector", '["share","N"]', [0, 2], undefined],
      ["sector", '["share","S"]', [1], undefined],
    ]);
    for (const { box } of items) expect(box.width * box.height).toBeGreaterThan(0);
  });

  it("lists a heatmap's cells, each with every row it draws", () => {
    const cells = table({
      x: ["a", "a", "b", "b", "a"],
      y: ["p", "q", "p", "q", "p"],
      v: [1, 2, 3, 4, 5],
    });
    const { items } = renderToSVG(
      { marks: [heatmap(cells, { x: "x", y: "y", color: "v", id: "h" })], ...size },
      { report: "items" },
    );
    expect(items.map(({ kind, key, rows, row }) => [kind, key, rows, row])).toEqual([
      ["cell", '["h","a","p"]', [0, 4], undefined],
      ["cell", '["h","b","p"]', [2], undefined],
      ["cell", '["h","a","q"]', [1], undefined],
      ["cell", '["h","b","q"]', [3], undefined],
    ]);
    // Cells of one size tile the plot, or with a gap, stand half of it in from their edges.
    expect(new Set(items.map(({ box }) => `${box.width}x${box.height}`)).size).toBe(1);
    const apart = renderToSVG(
      { marks: [heatmap(cells, { x: "x", y: "y", color: "v", id: "h", gap: 6 })], ...size },
      { report: "items" },
    ).items;
    apart.forEach(({ box }, i) => {
      const whole = items[i]!.box;
      expect(box.x - whole.x).toBeCloseTo(3);
      expect(box.y - whole.y).toBeCloseTo(3);
      expect(whole.width - box.width).toBeCloseTo(6);
      expect(whole.height - box.height).toBeCloseTo(6);
    });
  });

  it("lists histograms' bins and hexagonal bins with their rows", () => {
    const values = table({ v: [1, 1.5, 2, 2.2, 3, 3.1, 3.9] });
    const bins = renderToSVG(
      { marks: [histogram(values, { x: "v", bins: 3, id: "hist" })], ...size },
      { report: "items" },
    ).items;
    expect(bins.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
      ["bin", '["hist",[1,2]]', [0, 1]],
      ["bin", '["hist",[2,3]]', [2, 3]],
      ["bin", '["hist",[3,4]]', [4, 5, 6]],
    ]);
    const grid = renderToSVG(
      { marks: [histogram(values, { x: "v", y: "v", bins: 2 })], ...size },
      { report: "items" },
    ).items;
    expect(grid.map(({ key, rows }) => [key, rows])).toEqual([
      ["[0,[0,2],[0,2]]", [0, 1]],
      ["[0,[2,4],[2,4]]", [2, 3, 4, 5, 6]],
    ]);
    const xy = table({ x: [0, 0.1, 1, 1.1, 2], y: [0, 0.1, 1, 1.1, 2] });
    const hexagons = renderToSVG(
      { marks: [hexbin(xy, { x: "x", y: "y", bins: 3 })], ...size },
      { report: "items" },
    ).items;
    expect(hexagons.map(({ kind, rows }) => [kind, rows])).toEqual([
      ["hexagon", [0, 1]],
      ["hexagon", [2]],
      ["hexagon", [3]],
      ["hexagon", [4]],
    ]);
  });

  it("lists every node of a tree, with its subtree's rows", () => {
    const tree = table({ a: ["x", "x", "y"], b: ["p", "q", "r"], n: [1, 2, 3] });
    for (const make of [treemap, sunburst]) {
      const { items } = renderToSVG(
        { marks: [make(tree, { path: ["a", "b"], value: "n", id: "t" })], ...size },
        { report: "items" },
      );
      expect(items.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
        ["node", '["t","x"]', [0, 1]],
        ["node", '["t","x","q"]', [1]],
        ["node", '["t","x","p"]', [0]],
        ["node", '["t","y"]', [2]],
        ["node", '["t","y","r"]', [2]],
      ]);
    }
  });

  it("lists Sankey nodes and flows, and a network's nodes and links", () => {
    const flows = table({ from: ["a", "a", "b"], to: ["b", "c", "c"], n: [3, 1, 2] });
    const sankeyItems = renderToSVG(
      { marks: [sankey(flows, { source: "from", target: "to", value: "n", id: "s" })], ...size },
      { report: "items" },
    ).items;
    // A node stands for the flows into and out of it.
    expect(sankeyItems.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
      ["node", '["s","a"]', [0, 1]],
      ["node", '["s","b"]', [0, 2]],
      ["node", '["s","c"]', [1, 2]],
      ["link", '["s","a","b"]', [0]],
      ["link", '["s","a","c"]', [1]],
      ["link", '["s","b","c"]', [2]],
    ]);
    const people = table({ name: ["a", "b", "c"], team: ["x", "y", "x"] });
    const links = table({ from: ["a", "b", "b"], to: ["b", "a", "d"] });
    const network = renderToSVG(
      {
        marks: [
          graph(links, { source: "from", target: "to", nodes: people, node: "name", id: "g" }),
        ],
        ...size,
      },
      { report: "items" },
    ).items;
    // Nodes stand for their rows of the nodes table; one only links name, for none.
    expect(network.map(({ kind, key, rowTable, rows }) => [kind, key, rowTable, rows])).toEqual([
      ["node", '["g","a"]', "nodes", [0]],
      ["node", '["g","b"]', "nodes", [1]],
      ["node", '["g","c"]', "nodes", [2]],
      ["node", '["g","d"]', "data", []],
      ["link", '["g","a","b"]', "data", [0, 1]],
      ["link", '["g","b","d"]', "data", [2]],
    ]);
    for (const { box } of [...sankeyItems, ...network])
      expect(box.width * box.height).toBeGreaterThan(0);
  });

  it("bounds a network's links as drawn, arrowheads and bows included", () => {
    for (const layout of ["layered", "force"] as const) {
      // One way a to b, both ways b and c: straight, and bowed apart.
      const links = table({ from: ["a", "b", "c"], to: ["b", "c", "b"] });
      const { output, items } = renderToSVG(
        {
          marks: [graph(links, { source: "from", target: "to", directed: true, layout })],
          ...size,
        },
        { report: "items" },
      );
      const bounds = items.filter(({ kind }) => kind === "link").map(({ box }) => box);
      expect(bounds).toHaveLength(3);
      // Every point the links' paths draw is in some link's box, half their stroke about it.
      const drawn = [...output.matchAll(/<path d="([^"]*)" fill="none"/g)].flatMap(([, d]) =>
        [...d!.matchAll(/[ML]\s*([\d.]+)[ ,]([\d.]+)/g)].map(([, x, y]) => [+x!, +y!]),
      );
      expect(drawn.length).toBeGreaterThan(6);
      for (const [x, y] of drawn)
        expect(
          bounds.some(
            (box) =>
              x! >= box.x - 0.1 &&
              x! <= box.x + box.width + 0.1 &&
              y! >= box.y - 0.1 &&
              y! <= box.y + box.height + 0.1,
          ),
        ).toBe(true);
    }
  });

  it("lists a box plot's groups with their rows, outliers too", () => {
    const latency = table({
      region: ["N", "N", "N", "N", "S", "S", "S"],
      ms: [1, 2, 3, 40, 3, 4, 5],
    });
    const { items } = renderToSVG(
      { marks: [boxplot(latency, { x: "region", y: "ms", id: "b" })], ...size },
      { report: "items" },
    );
    expect(items.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
      ["box", '["b","N"]', [0, 1, 2, 3]],
      ["box", '["b","S"]', [4, 5, 6]],
    ]);
    // The outlier at 40 is drawn high above the boxes: its group's box reaches it.
    expect(items[0]!.box.y).toBeLessThan(items[1]!.box.y);
    expect(items[0]!.box.height).toBeGreaterThan(items[1]!.box.height * 4);
  });

  /** What each item is, of which series, and where in the table. */
  const named = ({ kind, seriesKey, row, rows }: DrawnItem) => [kind, seriesKey, row, rows];
  const boxes = (items: readonly DrawnItem[]) =>
    items.map(({ box: { x, y, width, height } }) => [x, y, x + width, y + height]);

  // Rows of two series interleaved, so that a row is not its place in its series.
  const readings = () =>
    table({
      at: [1, 2, 3, 4, 5, 6],
      region: ["N", "N", "S", "S", "S", "N"],
      kind: ["x", "y", "x", "y", "x", "x"],
      low: [0, 1, 2, 3, 8, 4],
      open: [1, 2, 3, 4, 9, 5],
      close: [2, 1, 4, 3, 10, 4.5],
      high: [3, 4, 5, 6, 11, 7],
    });

  it("lists violins and boxen plots, a group each, with all of its rows", () => {
    for (const [make, kind] of [
      [violin, "violin"],
      [boxen, "box"],
    ] as const) {
      const { items, unlisted } = renderToSVG(
        { marks: [make(readings(), { x: "region", y: "open", series: "kind", id: "m" })], ...size },
        { report: "items" },
      );
      expect(unlisted).toEqual([]);
      expect(items.map((item) => [...named(item), item.key, item.series])).toEqual([
        [kind, '["m","x"]', undefined, [0, 5], '["m","x","N"]', { mark: "m", series: "x" }],
        [kind, '["m","x"]', undefined, [2, 4], '["m","x","S"]', { mark: "m", series: "x" }],
        [kind, '["m","y"]', undefined, [1], '["m","y","N"]', { mark: "m", series: "y" }],
        [kind, '["m","y"]', undefined, [3], '["m","y","S"]', { mark: "m", series: "y" }],
      ]);
      // S's values are higher and farther apart than N's, and "y" stands right of "x".
      const [north, south, other] = boxes(items);
      expect(south![1]).toBeLessThan(north![1]!);
      expect(south![3]! - south![1]!).toBeGreaterThan(north![3]! - north![1]!);
      expect(other![0]).toBeGreaterThanOrEqual(north![2]! - 2);
      expect(other![2]).toBeLessThan(south![0]!);
    }
  });

  it("lists error bars, rugs, segments, and candles, a row each", () => {
    const data = readings();
    const series = { series: "kind", id: "m" } as const;
    for (const [kind, mark] of [
      ["interval", errorbar(data, { x: "at", y1: "low", y2: "high", ...series })],
      ["interval", errorbar(data, { y: "at", x1: "low", x2: "high", ...series })],
      ["rug", rug(data, { x: "at", ...series })],
      ["segment", segment(data, { x: "at", y: ["low", "high"], ...series })],
    ] as const) {
      const { items, unlisted } = renderToSVG({ marks: [mark], ...size }, { report: "items" });
      expect(unlisted).toEqual([]);
      expect(items.map(named)).toEqual([
        ...[0, 2, 4, 5].map((row) => [kind, '["m","x"]', row, [row]]),
        ...[1, 3].map((row) => [kind, '["m","y"]', row, [row]]),
      ]);
      expect(items[0]!.series).toEqual({ mark: "m", series: "x" });
    }
    for (const variant of ["candlestick", "ohlc"] as const) {
      const mark = candlestick(data, {
        x: "at",
        open: "open",
        high: "high",
        low: "low",
        close: "close",
        variant,
      });
      const { items, unlisted } = renderToSVG({ marks: [mark], ...size }, { report: "items" });
      expect(unlisted).toEqual([]);
      // Rising and falling candles alike, in their rows' order.
      expect(items.map(named)).toEqual(
        [0, 1, 2, 3, 4, 5].map((row) => ["candle", '[0,"close"]', row, [row]]),
      );
      // From the high to the low: the fifth stands above the others.
      const tops = boxes(items).map(([, top]) => top!);
      expect(Math.min(...tops)).toBe(tops[4]);
    }
  });

  it("boxes each of a mark's rows where the SVG draws it", () => {
    const data = readings();
    const { output, items } = renderToSVG(
      {
        marks: [errorbar(data, { x: "at", y1: "low", y2: "high", stroke: "#123456", cap: 10 })],
        ...size,
      },
      { report: "items" },
    );
    // The stems and caps, drawn as one path: each item's three lines, about their stroke.
    const path = output.match(/<path d="(M[^"]*)"[^>]*stroke="#123456"/)![1]!;
    const lines = [
      ...path.matchAll(/M([\d.]+)[ ,]([\d.]+)(?:L([\d.]+)[ ,]([\d.]+)|H([\d.]+)|V([\d.]+))/g),
    ];
    const ends = lines.map(([, x0, y0, x1, y1, h, v]) => {
      const [x, y] = [Number(x0), Number(y0)];
      return [x, y, Number(x1 ?? h ?? x), Number(y1 ?? v ?? y)];
    });
    expect(ends).toHaveLength(18);
    boxes(items).forEach((box, i) => {
      const own = ends.slice(i * 3, i * 3 + 3);
      const [xs, ys] = [0, 1].map((k) => own.flatMap((line) => [line[k]!, line[k + 2]!]));
      expect(box[0]).toBeCloseTo(Math.min(...xs!), 0);
      expect(box[1]).toBeCloseTo(Math.min(...ys!) - 0.75, 0);
      expect(box[2]).toBeCloseTo(Math.max(...xs!), 0);
      expect(box[3]).toBeCloseTo(Math.max(...ys!) + 0.75, 0);
    });
  });

  it("lists each panel's violins and rows apart, with its own rows", () => {
    const data = readings();
    const { items, unlisted } = renderToSVG(
      {
        marks: [
          violin(data, { x: "region", y: "open" }),
          errorbar(data, { x: "region", y1: "low", y2: "high" }),
          boxplot(data, { x: "region", y: "open" }),
        ],
        facet: facet("kind"),
        width: 600,
        height: 200,
      },
      { report: "items" },
    );
    expect(unlisted).toEqual([]);
    expect(items.map(({ panel, mark, row, rows }) => [panel, mark, row, rows])).toEqual([
      ["x", 0, undefined, [0, 5]],
      ["x", 0, undefined, [2, 4]],
      ...[0, 2, 4, 5].map((row) => ["x", 1, row, [row]]),
      ["x", 2, undefined, [0, 5]],
      ["x", 2, undefined, [2, 4]],
      ["y", 0, undefined, [1]],
      ["y", 0, undefined, [3]],
      ...[1, 3].map((row) => ["y", 1, row, [row]]),
      ["y", 2, undefined, [1]],
      ["y", 2, undefined, [3]],
    ]);
  });

  it("gives groups of a filtered view the rows it shows", () => {
    const data = readings();
    const shown = rowView(data, {
      filter: ["!=", ["field", "at"], 5],
      sort: [{ field: "at", order: "descending" }],
    });
    for (const mark of [
      violin(shown, { x: "region", y: "open" }),
      boxplot(shown, { x: "region", y: "open" }),
    ])
      expect(
        renderToSVG({ marks: [mark], ...size }, { report: "items" }).items.map(({ rows }) => rows),
      ).toEqual([
        [0, 1, 5],
        [2, 3],
      ]);
  });

  it("gives each precomputed box its row, though two share a category", () => {
    const boxes = table({
      region: ["N", "N", "S"],
      low: [0, 5, 1],
      q1: [1, 6, 2],
      median: [2, 7, 3],
      q3: [3, 8, 4],
      high: [4, 9, 5],
    });
    const { items } = renderToSVG(
      {
        marks: [
          boxplot(boxes, {
            x: "region",
            low: "low",
            q1: "q1",
            median: "median",
            q3: "q3",
            high: "high",
          }),
        ],
        ...size,
      },
      { report: "items" },
    );
    expect(items.map(({ key, rows }) => [key, rows])).toEqual([
      ['[0,"N"]', [0]],
      ['[0,"N"]', [1]],
      ['[0,"S"]', [2]],
    ]);
  });

  it("gives rows sharing an itemKey to each of their segments", () => {
    const shifts = table({
      person: ["Ana", "Ben", "Ana"],
      from: [1, 2, 6],
      to: [4, 5, 9],
      shift: ["a", "b", "a"],
    });
    const { items } = renderToSVG(
      {
        marks: [
          segment(shifts, {
            x: ["from", "to"],
            y: "person",
            caps: { to: "arrow" },
            itemKey: "shift",
            id: "s",
          }),
        ],
        ...size,
      },
      { report: "items" },
    );
    // A bar and its head are one item; two rows of one key, two.
    expect(items.map(({ key, row, rows }) => [key, row, rows])).toEqual([
      ['["s","a"]', 0, [0, 2]],
      ['["s","b"]', 1, [1]],
      ['["s","a"]', 2, [0, 2]],
    ]);
    const [morning, , evening] = boxes(items);
    expect(morning![2]).toBeLessThan(evening![0]!);
  });

  it("lists what a selection dims and what it lights, once each", () => {
    const data = readings();
    const prices = { open: "open", high: "high", low: "low", close: "close" } as const;
    const marks = [
      bar(data, { x: "at", y: "open" }),
      point(data, { x: "at", y: "open" }),
      histogram(data, { x: "open", bins: 2 }),
      violin(data, { x: "region", y: "open" }),
      boxen(data, { x: "region", y: "open" }),
      boxplot(data, { x: "region", y: "open" }),
      candlestick(data, { x: "at", ...prices }),
      errorbar(data, { x: "at", y1: "low", y2: "high" }),
      rug(data, { x: "at" }),
      segment(data, { x: "at", y: ["low", "high"] }),
    ];
    for (const mark of marks) {
      const store = selectionStore(data);
      store.set("picked", selectRows(new RowSet(data).add(0).add(2)));
      const plain = renderToSVG({ marks: [mark], ...size }, { report: "items" });
      const lit = renderToSVG(
        { marks: [mark], rowSelection: rowSelection({ store, channel: "picked" }), ...size },
        { report: "items" },
      );
      expect(lit.output, mark.spec.type).not.toBe(plain.output);
      expect(lit.unlisted).toEqual([]);
      // In the same order: by series and position, not as a highlight paints them.
      const read = ({ box: _, ...item }: DrawnItem) => item;
      expect(lit.items.map(read), mark.spec.type).toEqual(plain.items.map(read));
      // A bin partly selected is drawn in two parts, and boxed whole.
      if (mark.spec.type === "histogram")
        lit.items.forEach(({ box }, i) => {
          const [now, was] = [box, plain.items[i]!.box];
          for (const side of ["x", "y", "width", "height"] as const)
            expect(now[side]).toBeCloseTo(was[side], 3);
        });
    }
  });

  it("names candles merged into columns crowded, in the panels they crowd", () => {
    const n = 1003;
    // A thousand days close together, then three apart in another panel.
    const data = table({
      at: Float64Array.from({ length: n }, (_, i) => i),
      market: Array.from({ length: n }, (_, i) => (i < 1000 ? "dense" : "sparse")),
      open: Float64Array.from({ length: n }, (_, i) => i % 5),
      close: Float64Array.from({ length: n }, (_, i) => i % 7),
      high: new Float64Array(n).fill(8),
      low: new Float64Array(n).fill(-1),
    });
    const prices = { x: "at", open: "open", high: "high", low: "low", close: "close" } as const;
    for (const variant of ["candlestick", "ohlc"] as const) {
      const { items, unlisted } = renderToSVG(
        {
          marks: [candlestick(data, { ...prices, variant, id: "prices" })],
          facet: facet("market"),
          x: { scope: "panel" },
          width: 600,
          height: 200,
        },
        { report: "items" },
      );
      expect(unlisted).toEqual([
        { panel: "dense", mark: 0, markId: "prices", type: "candlestick", reason: "crowded" },
      ]);
      expect(items.map(({ panel, row }) => [panel, row])).toEqual([
        ["sparse", 1000],
        ["sparse", 1001],
        ["sparse", 1002],
      ]);
    }
  });

  describe("of custom marks", () => {
    const at = (data: ReturnType<typeof readings>, draw: "items" | "loose") =>
      custom(data, {
        x: "at",
        y: "open",
        series: "kind",
        id: "own",
        draw({ series, x, y, item, circle, path }) {
          for (const s of series)
            for (let k = 0; k < s.length; k++) {
              const row = s.rowAt(k);
              const [cx, cy] = [x(s.x[row]!), y(s.y[row]!)];
              if (draw === "loose") {
                circle(cx, cy, 9);
                continue;
              }
              item(s, row, () => circle(cx, cy, 5));
              item(s, row, () => path(`M${cx} ${cy}v-20`, { stroke: "#000" }));
            }
        },
      });

    it("lists the rows their items draw, once each", () => {
      const { items, unlisted } = renderToSVG(
        { marks: [at(readings(), "items")], y: { domain: [0, 20] }, ...size },
        { report: "items" },
      );
      expect(unlisted).toEqual([]);
      expect(items.map(named)).toEqual([
        ...[0, 2, 4, 5].map((row) => ["shape", '["own","x"]', row, [row]]),
        ...[1, 3].map((row) => ["shape", '["own","y"]', row, [row]]),
      ]);
      // The dot and its stem, two calls of one row; the plot cuts the first's dot in half.
      expect(items[1]!.box.width).toBeCloseTo(10, 1);
      expect(items[1]!.box.height).toBeCloseTo(25.5, 0);
      expect(items[0]!.box.width).toBeCloseTo(5, 1);
    });

    it("lists their series' points where they draw no items, as clicks find them", () => {
      const { items, unlisted } = renderToSVG(
        { marks: [at(readings(), "loose")], ...size },
        { report: "items" },
      );
      expect(unlisted).toEqual([]);
      expect(items.map(({ kind, row }) => [kind, row])).toEqual(
        [0, 2, 4, 5, 1, 3].map((row) => ["shape", row]),
      );
      expect(items[1]!.box).toMatchObject({ width: 6, height: 6 });
    });

    /** Each row's shapes, drawn by the place of the plot (its left and top, right and bottom), as listed. */
    const drawing = (
      ...rows: ((
        context: Pick<DataDrawContext<Schema>, "path" | "rect" | "text">,
        plot: readonly [left: number, top: number, right: number, bottom: number],
      ) => void)[]
    ) => {
      let plot: readonly [number, number, number, number];
      const { model, scene } = drawStatic(
        {
          marks: [
            custom(table({ at: rows.map((_, i) => i) }), {
              x: "at",
              y: "at",
              draw(context) {
                const { x, y, width, height } = context.plot;
                plot = [x, y, x + width, y + height];
                rows.forEach((draw, row) => {
                  context.item(context.series[0]!, row, () => draw(context, plot));
                });
              },
            }),
          ],
        },
        size.width,
        size.height,
        undefined,
      );
      const { items, unlisted } = drawnItems(model, scene);
      expect(unlisted).toEqual([]);
      return {
        plot: plot!,
        scene,
        model,
        listed: items.map(({ row, box }) => [row, box] as const),
      };
    };

    it("boxes an item by its parts, those its clip shows", () => {
      const { plot, listed } = drawing(
        // A rectangle left of the plot and a text right of it: neither shows, whatever is between.
        ({ rect, text }, [left, top, right]) => {
          rect(left - 20, top + 20, 10, 10);
          text(right + 20, top + 20, "after", { anchor: "start" });
        },
        // The rectangle reaches in; the text does not.
        ({ rect, text }, [left, top, right]) => {
          rect(left - 20, top + 20, 25, 10);
          text(right + 20, top + 20, "after", { anchor: "start" });
        },
        // One path of two subpaths, either side.
        ({ path }, [left, top, right]) =>
          path(`M${left - 9} ${top}h5v9hZM${right + 4} ${top}h5v9hZ`),
      );
      const [left, top] = plot;
      expect(listed.map(([row]) => row)).toEqual([1]);
      expect(listed[0]![1].x).toBeCloseTo(left, 1);
      expect(listed[0]![1].y).toBeCloseTo(top + 20, 1);
      expect(listed[0]![1].width).toBeCloseTo(5, 1);
      expect(listed[0]![1].height).toBeCloseTo(10, 1);
    });
  });

  it("boxes candles, boxes, and violins by what shows of them, not of what is between", () => {
    const ends = (x: [number, number] | undefined, y: [number, number], log = false) => ({
      ...(x && { x: { domain: x, nice: false } as const }),
      y: { domain: y, nice: false, ...(log && { type: "log" as const }) } as const,
      width: 400,
      height: 260,
    });
    const listed = (options: Parameters<typeof renderToSVG>[0]) => {
      const { items, unlisted } = renderToSVG(options as StaticOptions, { report: "items" });
      expect(unlisted).toEqual([]);
      return items;
    };
    // The first candle's wick is left of the plot, and its body above it, as are the others' bodies.
    const prices = table({
      x: [-0.1, 1, 2],
      o: [8, 8, 8],
      h: [10, 10, 10],
      l: [1, 1, 1],
      c: [9, 9, 9],
    });
    const sides = { open: "o", high: "h", low: "l", close: "c" } as const;
    for (const variant of ["candlestick", "ohlc"] as const) {
      const view = ends([0, 10], [4, 6]);
      const mark = candlestick(prices, { x: "x", ...sides, variant });
      const items = listed({ marks: [mark], ...view });
      expect(items.map(({ row }) => row)).toEqual([1, 2]);
      for (const { box } of items) expect(box.width).toBeLessThanOrEqual(2);
      // In a view holding them, their bodies count too.
      const [whole] = listed({ marks: [mark], ...ends([0, 10], [0, 12]) });
      expect(whole!.box.width).toBeGreaterThan(2);
    }
    // Between a boxen or box plot's boxes and its outlier, nothing is drawn.
    const values = table({ g: Array<string>(9).fill("a"), v: [1, 2, 2, 2, 3, 3, 3, 3, 100] });
    for (const make of [boxen, boxplot]) {
      const mark = make(values, { x: "g", y: "v" });
      expect(listed({ marks: [mark], ...ends(undefined, [40, 60]) })).toEqual([]);
      // The outlier alone, a dot.
      const [outlier] = listed({ marks: [mark], ...ends(undefined, [40, 120]) });
      expect(outlier!.box.width).toBe(outlier!.box.height);
      expect(outlier!.box.width).toBeLessThan(8);
      expect(outlier!.rows).toHaveLength(9);
    }
    // A violin's outline above the plot, on a log axis either way up.
    const four = table({ g: Array<string>(4).fill("a"), v: [1, 2, 3, 4] });
    const options = { inner: "none", bandwidth: 1, gridSize: 3, cut: 2 } as const;
    const few = violin(four, { x: "g", y: "v", ...options });
    for (const domain of [
      [0.9, 1.2],
      [1.2, 0.9],
    ] as [number, number][])
      expect(listed({ marks: [few], ...ends(undefined, domain, true) })).toEqual([]);
  });

  it("boxes violins as wide as they are drawn, their widths by count too", () => {
    const g = [...Array<string>(2).fill("few"), ...Array<string>(8).fill("many")];
    const v = [1, 3, 1, 1.5, 2, 2, 2, 2, 2.5, 3];
    const { items, output } = renderToSVG(
      {
        marks: [
          violin(table({ g, v }), {
            x: "g",
            y: "v",
            densityNorm: "count",
            inner: "none",
            bandwidth: 1,
          }),
        ],
        width: 400,
        height: 260,
      },
      { report: "items" },
    );
    const [few, many] = items.map(({ box }) => box);
    expect(many!.width / few!.width).toBeGreaterThan(2);
    // As far across as their filled paths go, and half their outline's 1.5 px more.
    const across = [...output.matchAll(/<path d="(M[^"]*Z[^"]*)"[^>]*fill-opacity/g)]
      .flatMap(([, d]) => d!.split("M").slice(1))
      .map((run) => [...run.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x]) => Number(x)));
    expect(across).toHaveLength(2);
    [few!, many!].forEach((box, i) => {
      expect(box.x).toBeCloseTo(Math.min(...across[i]!) - 0.75, 0);
      expect(box.x + box.width).toBeCloseTo(Math.max(...across[i]!) + 0.75, 0);
    });
  });

  it("leaves out what a view cuts away, and boxes what it shows of the rest", () => {
    const ends = { nice: false } as const;
    // Slanted: across the view, past its corner, and inside it.
    const lines = table({
      x0: [0, 0, 5],
      y0: [0, 4, 5],
      x1: [10, 6, 5.5],
      y1: [10, 10, 5.5],
    });
    const slanted = renderToSVG(
      {
        marks: [segment(lines, { x: ["x0", "x1"], y: ["y0", "y1"], width: 1 })],
        x: { domain: [4, 6], ...ends },
        y: { domain: [4, 6], ...ends },
        ...size,
      },
      { report: "items" },
    );
    // The second's box holds the view's corner, but its line passes by it.
    expect(slanted.items.map(({ row }) => row)).toEqual([0, 2]);
    const [whole, inside] = boxes(slanted.items);
    expect(inside![0]).toBeGreaterThan(whole![0]!);
    expect(inside![2]).toBeLessThan(whole![2]!);

    // Rows the plot leaves out are not listed though the clip would show them.
    const data = readings();
    const zoomed = { x: { domain: [2.4, 4.4], ...ends }, ...size } as const;
    const rowsOf = (mark: ChartMark) =>
      renderToSVG({ marks: [mark], ...zoomed }, { report: "items" }).items.map(({ row }) => row);
    expect(rowsOf(rug(data, { x: "at", clip: "chart" }))).toEqual([2, 3]);
    expect(rowsOf(errorbar(data, { x: "at", y1: "low", y2: "high" }))).toEqual([2, 3]);
    expect(
      rowsOf(
        candlestick(data, {
          x: "at",
          open: "open",
          high: "high",
          low: "low",
          close: "close",
        }),
      ),
    ).toEqual([2, 3]);
  });

  it("lists what insets leave visible of a panel", () => {
    const axis = { domain: [0, 10] as [number, number], nice: false } as const;
    const covered = table({ x0: [8, 5, 1], x1: [9, 8, 2], y: [1.5, 1.5, 1.5] });
    const places = table({ x: [8.5, 2], y: [1.5, 1.5], low: [1, 1], high: [2, 9] });
    const cells = table({ x: [8.5, 1.5, 7.5], y: [1.5, 1.5, 2.5], v: [1, 2, 3] });
    const main = { panel: "main" } as const;
    const marks = [
      segment(covered, { x: ["x0", "x1"], y: "y", width: 6, ...main }),
      segment(covered, { x: ["x0", "x1"], y: "y", width: 6, clip: false, ...main }),
      point(places, { x: "x", y: "y", ...main }),
      point(places, { x: "x", y: "y", clip: "chart", ...main }),
      line(places, { x: "x", y: "y", ...main }),
      bar(cells, { x: "x", y: "y", ...main }),
      errorbar(places, { x: "x", y1: "low", y2: "high", ...main }),
      heatmap(cells, {
        x: "x",
        y: "y",
        color: "v",
        ...main,
      }),
      hexbin(places, { x: "x", y: "y", bins: 9, ...main }),
      custom(places, {
        x: "x",
        y: "y",
        ...main,
        draw({ series: [s], x, y, item, circle }) {
          for (const row of [0, 1]) item(s!, row, () => circle(x(s!.x[row]!), y(s!.y[row]!), 4));
        },
      }),
    ];
    for (const mark of marks) {
      const { type } = mark.spec;
      const { scene, model } = drawStatic(
        {
          marks: [mark, point(places, { x: "x", y: "y", panel: "zoom" })],
          panels: panels(
            panel({ id: "main", x: axis, y: axis }, [
              inset("zoom", {
                place: { inside: "bottom-right" },
                width: { fraction: 0.45 },
                height: { fraction: 0.45 },
              }),
            ]),
          ),
        },
        640,
        400,
        undefined,
      );
      const { items } = drawnItems(model, scene);
      const listed = items.filter((item) => item.panel === "main");
      const cover = scene.panels.find(({ key }) => key === "zoom")!.cover!;
      const rows = listed.map((item) => item.rows[0]);
      const [first] = listed.map((item) => item.box);
      // Bars reach down past the inset, 8 px above the plot's bottom: only that shows of two.
      if (type === "bar") {
        expect(rows).toEqual([0, 1, 2]);
        expect(first!.y).toBeCloseTo(cover.y + cover.height, 5);
        expect(first!.height).toBeCloseTo(8, 0);
        continue;
      }
      // The second segment shows as far as the inset, as the last cell, 4.5 to 8 across, does.
      if (type === "segment") expect(first!.x + first!.width).toBeCloseTo(cover.x, 5);
      expect(rows, type).toEqual(type === "segment" || type === "heatmap" ? [1, 2] : [1]);
    }
  });

  it("boxes nothing past the SVG", () => {
    const moves = table({ x0: [0, 1], x1: [1, 2], y: [0, 1] });
    const dot = { dot: { radius: 50 } };
    // By default too: axes fitted to the dots leave no room for all of them.
    for (const clip of [undefined, false] as const) {
      const { items } = renderToSVG(
        {
          marks: [
            segment(moves, {
              x: ["x0", "x1"],
              y: "y",
              caps: { from: dot, to: dot },
              ...(clip === false && { clip }),
            }),
          ],
          width: 400,
          height: 260,
        },
        { report: "items" },
      );
      expect(items).toHaveLength(2);
      for (const { x, y, width, height } of items.map(({ box }) => box)) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + width).toBeLessThanOrEqual(400);
        expect(y + height).toBeLessThanOrEqual(260);
      }
    }
  });

  it("counts and boxes no fill of no opacity, but the strokes drawn beside it", () => {
    const listed = (
      mark: ChartMark,
      options: Partial<StaticOptions> = {},
      budget = { items: 100, rows: 100 },
    ) => {
      const { model, scene } = drawStatic({ marks: [mark], ...options }, 640, 400, undefined);
      return { scene, ...drawnItems(model, scene, budget) };
    };
    const values = table({ x: [1, 2, 3, 4, 5] });
    const none = { items: 0, rows: 0 };
    const hollow = histogram(values, { x: "x", bins: 2, fillOpacity: 0 });
    expect(listed(hollow, {}, none)).toMatchObject({ items: [], unlisted: [] });

    // Groups whose strokes insets cover, or the view cuts away: what is left of them is their fill.
    const group = table({ g: Array<string>(9).fill("a"), v: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
    const fields = { x: "g", y: "v", panel: "main" } as const;
    const spare = point(table({ x: [1], y: [1] }), { x: "x", y: "y", panel: "left" });
    const again = point(table({ x: [1], y: [1] }), { x: "x", y: "y", panel: "right" });
    const side = (at: "top-left" | "top-right") => ({
      place: { inside: at, inset: 0 },
      width: { fraction: 0.45 },
      height: { fraction: 1 },
    });
    const between = (mark: ChartMark, domain: [number, number], budget?: typeof none) =>
      listed(
        mark,
        {
          marks: [mark, spare, again],
          panels: panels(
            panel({ id: "main", y: { domain, nice: false } }, [
              inset("left", side("top-left")),
              inset("right", side("top-right")),
            ]),
          ),
        },
        budget,
      );
    for (const make of [
      (fillOpacity: number) => boxplot(group, { ...fields, fillOpacity }),
      (fillOpacity: number) => boxen(group, { ...fields, fillOpacity }),
      (fillOpacity: number) =>
        violin(group, { ...fields, fillOpacity, inner: "none", bandwidth: 1 }),
    ]) {
      const of = ({ items }: ReturnType<typeof listed>) =>
        items.filter(({ panel }) => panel === "main");
      const type = make(0).spec.type;
      expect(of(between(make(0.5), [3.5, 4.5])), type).toHaveLength(1);
      expect(of(between(make(0), [3.5, 4.5])), type).toEqual([]);
      const spent = between(make(0), [3.5, 4.5], none).unlisted;
      expect(
        spent.filter(({ panel }) => panel === "main"),
        type,
      ).toEqual([]);
    }
    // Its median alone, across the strip.
    const { items } = between(boxplot(group, { ...fields, fillOpacity: 0 }), [4.5, 5.5]);
    const [median] = items;
    expect([median!.kind, median!.rows.length]).toEqual(["box", 9]);
    expect(median!.box.height).toBeLessThan(5);
  });

  it("boxes bars with the outline they draw, half its width past each side", () => {
    const outlined = (options: { fillOpacity?: number; strokeSides?: ("top" | "left")[] }) => {
      const mark = bar(teams(), {
        x: "team",
        y: "v",
        stroke: "#000",
        strokeWidth: 10,
        clip: "chart",
        ...options,
      });
      const { model, scene } = drawStatic({ marks: [mark] }, size.width, size.height, undefined);
      const { rects } = model.drawnMarks()[0]!.geometry[0] as RectGeometry;
      const { box } = drawnItems(model, scene).items[0]!;
      const [x, y, width, height] = rects;
      const past = [x! - box.x, y! - box.y, box.width - width!, box.height - height!];
      return past.map((by) => Math.round(by * 1000) / 1000);
    };
    // Past its left and top, and across and down in all.
    expect(outlined({})).toEqual([5, 5, 10, 10]);
    expect(outlined({ fillOpacity: 0 })).toEqual([5, 5, 10, 10]);
    expect(outlined({ strokeSides: ["top"] })).toEqual([0, 5, 0, 5]);
    expect(outlined({ strokeSides: ["top", "left"] })).toEqual([5, 5, 5, 5]);
    // Hollow, only the strokes it draws: the bar's right and bottom show nothing.
    expect(outlined({ strokeSides: ["left"], fillOpacity: 0 })[0]).toBe(5);
    const [, up, , tall] = outlined({ strokeSides: ["top"], fillOpacity: 0 });
    expect(up).toBe(5);
    expect(tall).toBeLessThan(0);
  });

  it("leaves out rows an axis cannot place", () => {
    const data = readings();
    const log = renderToSVG(
      {
        marks: [errorbar(data, { x: "at", y1: "low", y2: "high" })],
        y: { type: "log" },
        ...size,
      },
      { report: "items" },
    );
    // The first's low end is 0.
    expect(log.items.map(({ row }) => row)).toEqual([1, 2, 3, 4, 5]);
  });

  it("lists what the SVG with titles writes", () => {
    const { output, items } = renderToSVG(
      { marks: [bar(teams(), { x: "team", y: "v" })], ...size },
      { report: "items", tooltip: "title" },
    );
    expect(output.match(/<title>/g)).toHaveLength(items.length);
    expect(items).toHaveLength(2);
  });

  contractTest(
    "export.svg.items.unlisted",
    () => {
      // A histogram's steps and outline are no bin's shape.
      const values = table({ v: [1, 2, 3] });
      for (const element of ["step", "poly"] as const) {
        const { items, unlisted } = renderToSVG(
          {
            marks: [
              point(values, { x: "v", y: "v" }),
              histogram(values, { x: "v", element, id: "h" }),
              rule({ y: 1 }),
            ],
            ...size,
          },
          { report: "items" },
        );
        expect(items.map(({ mark }) => mark)).toEqual([0, 0, 0]);
        expect(unlisted).toEqual([
          { panel: "", mark: 1, markId: "h", type: "histogram", reason: "unsupported-element" },
        ]);
      }
    },
    "names marks it cannot list and returns the other marks' items",
  );

  it("lists each layer of joined maps, and of 3D boxes what others do not hide", () => {
    const locations = table({ lon: [0, 5], lat: [0, 5], z: [1, 2] });
    const listed = (
      marks: readonly (ReturnType<typeof point3d> | ReturnType<typeof geopoint>)[],
      hidden: readonly string[] = [],
    ) => {
      const { items, unlisted } = renderToSVG(
        { marks, visibility: { hidden }, ...size },
        { report: "items" },
      );
      expect(unlisted).toEqual([]);
      return items.map(({ markId, row }) => [markId, row]);
    };
    const mapped = { longitude: "lon", latitude: "lat" } as const;
    const map = [
      geopoint(locations, { ...mapped, id: "a" }),
      geopoint(locations, { ...mapped, id: "b" }),
    ];
    const at = { x: "lon", y: "lat", z: "z" } as const;
    const box = [point3d(locations, { ...at, id: "a" }), point3d(locations, { ...at, id: "b" })];
    const [a, b] = ["a", "b"].map((id) => [0, 1].map((row) => [id, row]));
    expect(listed(map)).toEqual([...a!, ...b!]);
    expect(listed(map, ['{"mark":"a"}'])).toEqual(b);
    // The first's points are under the second's, where a click names the second's.
    expect(listed(box)).toEqual(b);
    expect(listed(box, ['{"mark":"b"}'])).toEqual(a);
  });

  it("boxes a zoomed contour's translucent bands by what the view shows of each", () => {
    const cells = Array.from({ length: 25 }, (_, i) => i);
    const grid = table({
      x: cells.map((i) => i % 5),
      y: cells.map((i) => Math.floor(i / 5)),
      z: cells.map((i) => i % 5),
    });
    const thresholds = [0.5, 1.5, 2.5, 3, 3.5];
    const { model, scene } = drawStatic(
      {
        marks: [
          contour(grid, {
            x: "x",
            y: "y",
            color: "z",
            variant: "bands",
            thresholds,
            fillOpacity: 0.5,
          }),
        ],
        // The last band only meets the right side.
        x: { domain: [1, 3], nice: false },
        y: { domain: [1, 3], nice: false },
      },
      400,
      300,
      undefined,
    );
    const { plot } = scene.panels[0]!;
    const { items } = drawnItems(model, scene);
    expect(items).toHaveLength(3);
    [1 / 4, 1 / 2, 1 / 4].forEach((share, i) => {
      expect(items[i]!.box.width).toBeCloseTo(plot.width * share, 1);
      expect(items[i]!.box.height).toBeCloseTo(plot.height, 1);
    });
  });

  it("counts none of a 3D line's points outside the view, which its line crosses", () => {
    const ends = table({ x: [0, 1], y: [0, 1], z: [0, 1] });
    const camera = { azimuth: -90, elevation: 90, zoom: 5 };
    const { model, scene } = drawStatic(
      { marks: [line3d(ends, { x: "x", y: "y", z: "z" })], camera },
      400,
      300,
      undefined,
    );
    expect(drawnItems(model, scene, { items: 1, rows: 1 })).toEqual({ items: [], unlisted: [] });
  });

  const crowdedData = () => {
    const days = Array.from({ length: 2000 }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)));
    return table({ at: days, v: days.map((_, i) => (i % 7) + 1) });
  };

  it("lists a line beside crowded bars, also from a portable spec", () => {
    const columns = {
      x: Array.from({ length: 2000 }, (_, i) => i),
      v: Array.from({ length: 2000 }, () => 1),
    };
    const data = table(columns);
    const expected = [{ panel: "", mark: 0, markId: "bars", type: "bar", reason: "crowded" }];
    const options = {
      marks: [
        bar(data, { x: "x", y: "v", id: "bars" }),
        line(data, { x: "x", y: "v", id: "trend" }),
      ],
      ...size,
    };
    const fromOptions = renderToSVG(options, { report: "items" });
    const fromSpec = specToSVG(
      {
        version: 1,
        width: size.width,
        height: size.height,
        data: { t: { columns } },
        marks: [
          { type: "bar", data: "t", x: "x", y: "v", id: "bars" },
          { type: "line", data: "t", x: "x", y: "v", id: "trend" },
        ],
      } as ChartSpec,
      [],
      { report: "items" },
    );
    expect(fromOptions.unlisted).toEqual(expected);
    expect(fromSpec.unlisted).toEqual(expected);
    expect(fromOptions.items).toHaveLength(2000);
    expect(fromOptions.items.every(({ mark, kind }) => mark === 1 && kind === "observation")).toBe(
      true,
    );
    const withoutKey = ({ key: _key, ...item }: (typeof fromSpec.items)[number]) => item;
    expect(fromSpec.items.map(withoutKey)).toEqual(fromOptions.items.map(withoutKey));
  });

  it("leaves a partly crowded mark out whole before spending its budget", () => {
    // The first run stands apart; the second crowds into a few pixels.
    const x = [0, 10, 20, ...Array.from({ length: 1000 }, (_, i) => 50 + i / 1000)];
    const data = table({ x, v: x.map(() => 1) });
    const mark = bar(data, { x: "x", y: "v", id: "mixed" });
    const { model, scene } = drawStatic({ marks: [mark] }, size.width, size.height, undefined);
    const rects = model
      .drawnMarks()[0]!
      .geometry.filter((g) => g.kind === "rect") as RectGeometry[];
    expect(rects.some((g) => g.count > 0 && rowsOfDrawn(g) !== undefined)).toBe(true);
    expect(rects.some((g) => g.count > 0 && rowsOfDrawn(g) === undefined)).toBe(true);
    // No item can be added at all; even the early separated run must be skipped.
    expect(drawnItems(model, scene, { items: 0, rows: 0 })).toEqual({
      items: [],
      unlisted: [{ panel: "", mark: 0, markId: "mixed", type: "bar", reason: "crowded" }],
    });
  });

  it("lists the same bar mark in its sparse facet only", () => {
    const x = [...Array.from({ length: 1000 }, (_, i) => i / 1000), 10, 20, 30];
    const data = table({
      x,
      v: x.map(() => 1),
      region: x.map((_, i) => (i < 1000 ? "dense" : "sparse")),
    });
    const { items, unlisted } = renderToSVG(
      {
        marks: [bar(data, { x: "x", y: "v", id: "bars" })],
        facet: facet("region"),
        width: 600,
        height: 200,
      },
      { report: "items" },
    );
    expect(unlisted).toEqual([
      { panel: "dense", mark: 0, markId: "bars", type: "bar", reason: "crowded" },
    ]);
    expect(items.map(({ panel, row, rows }) => [panel, row, rows])).toEqual([
      ["sparse", 1000, [1000]],
      ["sparse", 1001, [1001]],
      ["sparse", 1002, [1002]],
    ]);
  });

  it("names pixel-sampled points, but not hidden marks or annotations", () => {
    const twice = table({ x: [1, 1, 2], y: [1, 1, 2] });
    const marks = [
      bar(crowdedData(), { x: "at", y: "v", id: "bars" }),
      point(twice, { x: "x", y: "y", sampling: "pixel", id: "dots" }),
      rule({ y: 1 }),
    ];
    const sampled = renderToSVG(
      { marks, visibility: { hidden: ['{"mark":"bars"}'] }, ...size },
      { report: "items" },
    );
    expect(sampled.items).toEqual([]);
    expect(sampled.unlisted).toEqual([
      { panel: "", mark: 1, markId: "dots", type: "point", reason: "pixel-sampled" },
    ]);
    const hidden = renderToSVG(
      { marks, visibility: { hidden: ['{"mark":"bars"}', '{"mark":"dots"}'] }, ...size },
      { report: "items" },
    );
    expect(hidden.items).toEqual([]);
    expect(hidden.unlisted).toEqual([]);
    // Explicit widths retain row geometry even for a dense mark.
    const apart = renderToSVG(
      { marks: [bar(crowdedData(), { x: "at", y: "v", width: { px: 1 } })], ...size },
      { report: "items" },
    );
    expect(apart.items).toHaveLength(2000);
    expect(apart.unlisted).toEqual([]);
  });

  it("names GPU point clouds before listing any points", () => {
    const data = table({
      x: Float64Array.from({ length: 100_000 }, (_, i) => i),
      v: new Float64Array(100_000).fill(1),
    });
    const { model, measure } = drawStatic(
      { marks: [point(data, { x: "x", y: "v", id: "cloud" })] },
      size.width,
      size.height,
      undefined,
    );
    const scene = model.scene(measure, true);
    expect(drawnItems(model, scene, { items: 0, rows: 0 })).toEqual({
      items: [],
      unlisted: [{ panel: "", mark: 0, markId: "cloud", type: "point", reason: "gpu-points" }],
    });
  });

  const budgetExceeded = (mark: number, type: string, panel = "") => ({
    panel,
    mark,
    type,
    reason: "budget-exceeded",
  });

  contractTest(
    "export.svg.items.budget",
    () => {
      const points = (n: number) =>
        table({ x: Float64Array.from({ length: n }, (_, i) => i), y: new Float64Array(n) });
      const at = (...counts: number[]) =>
        renderToSVG(
          { marks: counts.map((n) => point(points(n), { x: "x", y: "y" })), ...size },
          { report: "items" },
        );
      expect(at(5000).items).toHaveLength(5000);
      expect(at(5000).unlisted).toEqual([]);
      const past = at(5001);
      expect(past.output.startsWith("<svg")).toBe(true);
      expect(past.items).toEqual([]);
      expect(past.unlisted).toEqual([budgetExceeded(0, "point")]);
      // What is left out spends nothing: the marks after it have the room it had.
      const mixed = at(3000, 2001, 2000, 1);
      expect(mixed.items.map(({ mark }) => mark)).toEqual([
        ...Array(3000).fill(0),
        ...Array(2000).fill(2),
      ]);
      expect(mixed.unlisted).toEqual([budgetExceeded(1, "point"), budgetExceeded(3, "point")]);
    },
    "lists 5,000 items, and leaves out whole marks past them",
  );

  it("lists items of 50,000 rows, and leaves out marks standing for more", () => {
    const rows = (n: number) =>
      table({ region: Array.from({ length: n }, () => "N"), amount: new Float64Array(n).fill(1) });
    const at = (n: number) =>
      renderToSVG(
        { marks: [pie(rows(n), { category: "region", value: "amount" })], ...size },
        { report: "items" },
      );
    expect(at(50_000).items[0]!.rows).toHaveLength(50_000);
    expect(at(50_001)).toMatchObject({ items: [], unlisted: [budgetExceeded(0, "pie")] });
  });

  it("counts a row once for each item standing for it", () => {
    // 250 bars of one item: each stands for all 250 rows, 62,500 in all.
    const n = 250;
    const orders = table({
      day: Array.from({ length: n }, (_, i) => String(i)),
      amount: new Float64Array(n).fill(1),
      order: Array.from({ length: n }, () => "a"),
    });
    const mark = bar(orders, { x: "day", y: "amount", itemKey: "order" });
    expect(renderToSVG({ marks: [mark], ...size }, { report: "items" })).toMatchObject({
      items: [],
      unlisted: [budgetExceeded(0, "bar")],
    });
  });

  it("spends its budget panel by panel, in the marks' order, joined layers in theirs", () => {
    const places = (n: number) =>
      table({ lon: Float64Array.from({ length: n }, (_, i) => i), lat: new Float64Array(n) });
    const layer = (n: number) =>
      geopoint(places(n), { longitude: "lon", latitude: "lat", panel: "map" });
    const { model, scene } = drawStatic(
      {
        marks: [bar(teams(), { x: "team", y: "v", panel: "bars" }), layer(2), layer(3), layer(1)],
        panels: panels(columns([1, 1], [panel("map"), panel("bars")])),
      },
      600,
      200,
      undefined,
    );
    const at = (budget: { items: number; rows: number }) => {
      const { items, unlisted } = drawnItems(model, scene, budget);
      return {
        listed: items.map(({ panel, mark }) => [panel, mark]),
        unlisted: unlisted.map(({ panel, mark, reason }) => [panel, mark, reason]),
      };
    };
    const listed = (panel: string, mark: number, n: number) => Array(n).fill([panel, mark]);
    const [first, second, third] = [listed("map", 1, 2), listed("map", 2, 3), listed("map", 3, 1)];
    const bars = listed("bars", 0, 2);
    expect(at({ items: 8, rows: 8 })).toEqual({
      listed: [...first, ...second, ...third, ...bars],
      unlisted: [],
    });
    // The bars, the chart's first mark, are in its last panel: they come last.
    for (const budget of [
      { items: 7, rows: 8 },
      { items: 8, rows: 7 },
    ])
      expect(at(budget)).toEqual({
        listed: [...first, ...second, ...third],
        unlisted: [["bars", 0, "budget-exceeded"]],
      });
    // The middle layer alone does not fit.
    expect(at({ items: 4, rows: 50 })).toEqual({
      listed: [...first, ...third],
      unlisted: [
        ["map", 2, "budget-exceeded"],
        ["bars", 0, "budget-exceeded"],
      ],
    });
  });

  it("stops reading past the budgets, whatever the mark", () => {
    const n = 5001;
    const ramp = table({
      x: Float64Array.from({ length: n }, (_, i) => i),
      y: new Float64Array(n),
      end: new Float64Array(n).fill(1),
    });
    const grid = table({
      x: Array.from({ length: n }, (_, i) => String(i % 71)),
      y: Array.from({ length: n }, (_, i) => String(Math.floor(i / 71))),
      v: new Float64Array(n).fill(1),
    });
    // And a bin of every row: left out as its rows are read.
    const many = table({ v: new Float64Array(50_001).fill(1) });
    for (const mark of [
      line(ramp, { x: "x", y: "y" }),
      heatmap(grid, { x: "x", y: "y", color: "v" }),
      errorbar(ramp, { x: "x", y1: "y", y2: "end" }),
      rug(ramp, { x: "x" }),
      segment(ramp, { x: "x", y: ["y", "end"] }),
      histogram(many, { x: "v" }),
    ])
      expect(renderToSVG({ marks: [mark], ...size }, { report: "items" })).toMatchObject({
        items: [],
        unlisted: [budgetExceeded(0, mark.spec.type)],
      });
  });

  describe("reads no more of a mark than its budget takes", () => {
    /** `of`'s numbers, counting each read. */
    const counting = <A extends object>(of: A) => {
      const seen = { reads: 0 };
      const array = new Proxy(of, {
        get(target, key) {
          if (typeof key === "string" && /^\d+$/.test(key)) seen.reads++;
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return { seen, array };
    };
    const drawnOf = (mark: ChartMark) =>
      drawStatic({ marks: [mark] }, size.width, size.height, undefined);

    it("finding rows in an order of their own", () => {
      // A rug keeps its rows by value: here, the last first.
      const n = 5000;
      const falling = table({ x: Float64Array.from({ length: n }, (_, i) => n - i) });
      const { model, scene } = drawnOf(rug(falling, { x: "x", id: "r" }));
      const { items } = drawnItems(model, scene);
      expect(items.map(({ row }) => row)).toEqual(Array.from({ length: n }, (_, i) => n - 1 - i));
    });

    it("counting nothing for what the view cuts away", () => {
      const { model, scene } = drawStatic(
        {
          marks: [errorbar(readings(), { x: "at", y1: "low", y2: "high" })],
          y: { domain: [5.5, 5.8], nice: false },
        },
        size.width,
        size.height,
        undefined,
      );
      // Of six drawn, the bars crossing the view's values.
      const { items, unlisted } = drawnItems(model, scene, { items: 3, rows: 3 });
      expect(items.map(({ row }) => row)).toEqual([3, 5]);
      expect(unlisted).toEqual([]);
    });

    it("collecting no more rows sharing a name than are left, of its panel alone", () => {
      // One point in view, whose name 31 out of it share, among 4,000 of other names.
      const n = 4000;
      const id = Float64Array.from({ length: n }, (_, i) => (i % 2 === 0 && i < 64 ? -1 : i));
      const data = table({
        id,
        x: Float64Array.from({ length: n }, (_, i) => (i === 0 ? 5 : 50)),
        side: Array.from({ length: n }, (_, i) => (i % 4 === 0 ? "a" : "b")),
      });
      const counted = (options: Partial<StaticOptions> = {}) => {
        const { model, scene } = drawStatic(
          {
            marks: [point(data, { x: "x", y: "x", itemKey: "id" })],
            x: { domain: [0, 10], nice: false },
            y: { domain: [0, 10], nice: false },
            ...options,
          },
          size.width,
          size.height,
          undefined,
        );
        const { seen, array } = counting(data.numbers("id"));
        const numbers = vi.spyOn(data, "numbers").mockReturnValue(array as never);
        const read = (rows: number) => {
          seen.reads = 0;
          return { ...drawnItems(model, scene, { items: 1, rows }), reads: seen.reads };
        };
        return { read, numbers };
      };
      const whole = counted();
      const past = whole.read(1);
      expect(past.unlisted).toEqual([budgetExceeded(0, "point")]);
      expect(past.reads).toBeLessThan(10);
      expect(whole.read(32).items.map(({ rows }) => rows)).toEqual([
        Array.from({ length: 32 }, (_, i) => 2 * i),
      ]);
      whole.numbers.mockRestore();
      // In a panel, those of the others count for nothing.
      const parted = counted({ facet: facet("side") });
      const { items } = parted.read(16);
      expect(items.map(({ panel, rows }) => [panel, rows])).toEqual([
        ["a", Array.from({ length: 16 }, (_, i) => 4 * i)],
      ]);
      parted.numbers.mockRestore();
    });
  });

  it("lists only drawn 2D histogram cells when weights overflow", () => {
    // Weights summing past the largest number leave the first cell undrawn.
    const heavy = table({ x: [0.5, 0.5, 1.5], y: [0.5, 0.5, 1.5], w: [1e308, 1e308, 1] });
    const mark = histogram(heavy, { x: "x", y: "y", weight: "w", bins: 2 });
    const { items } = renderToSVG({ marks: [mark], ...size }, { report: "items" });
    expect(items.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
      ["bin", "[0,[1,1.5],[1,1.5]]", [2]],
    ]);
  });

  it("is SVG export's alone", () => {
    const options = { marks: [bar(teams(), { x: "team", y: "v" })], ...size };
    expect(() => renderToPDF(options, { report: "items" as never })).toThrow(
      'renderToPDF report: "items" lists what an SVG export drew; export with renderToSVG for items, or report: true for omissions',
    );
    expect(() => renderToSVG(options, { report: "all" as never })).toThrow(
      'renderToSVG report: is true, false, or "items"; received "all"',
    );
  });
});
