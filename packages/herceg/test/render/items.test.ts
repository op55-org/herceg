// A mark's inputs read through its type (Novi's request 34), and the items
// an SVG export drew, with what a click on each carries (request 35).

import { describe, expect, it, vi } from "vitest";
import { loadSpec, specToSVG } from "../../src/from-spec.ts";
import {
  area,
  bar,
  boxplot,
  col,
  derive,
  facet,
  geopoint,
  graph,
  heatmap,
  hexbin,
  histogram,
  line,
  pie,
  point,
  point3d,
  referenceOf,
  renderToSVG,
  rowView,
  rule,
  sankey,
  sunburst,
  table,
  treemap,
  violin,
} from "../../src/index.ts";
import { rowsOfDrawn } from "../../src/marks/drawn.ts";
import type { HexbinMark } from "../../src/marks/hexbin.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { drawnItems } from "../../src/render/items.ts";
import { drawStatic } from "../../src/render/static.ts";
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

  it("reads a derived table as the table it was given", () => {
    const sales = table({ region: ["N", "S", "N"], amount: [3, 1, 5] });
    const kept = derive(sales).filter(col("amount").gt(2)).table();
    const mark = point(kept, { x: "region", y: "amount" });
    expect(mark.table).toBe(kept);
    expect(mark.table.length).toBe(2);
    expect(mark.table.value("amount", 1)).toBe(5);
  });

  it("reads a network's nodes beside its links", () => {
    const people = table({ name: ["a", "b"], team: ["x", "y"] });
    const links = table({ from: ["a"], to: ["b"] });
    const network = graph(links, { source: "from", target: "to", nodes: people, node: "name" });
    expect(network.table).toBe(links);
    expect(network.nodes).toBe(people);
    expect(graph(links, { source: "from", target: "to" }).nodes).toBeUndefined();
  });

  it("has no table for constants alone", () => {
    expect(rule({ y: 1 }).table).toBeUndefined();
  });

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

  it("keys a mark's series without an id, but names no reference", () => {
    const { items } = renderToSVG(
      { marks: [bar(teams(), { x: "team", y: "v" })], ...size },
      { report: "items" },
    );
    expect(items[0]).toMatchObject({ key: '[0,"v","A"]', seriesKey: '[0,"v"]' });
    expect(items[0]!.markId).toBeUndefined();
    expect(items[0]!.series).toBeUndefined();
  });

  it("keeps each drawn owner's keys when the same point mark is used twice", () => {
    const rows = table({ x: [0, 1], y: [1, 2] });
    const p = point(rows, { x: "x", y: "y" });
    const { items } = renderToSVG({ ...size, marks: [p, p] }, { report: "items" });
    expect(
      items.map(({ mark, key, seriesKey, row, rows }) => [
        mark,
        JSON.parse(key!),
        seriesKey,
        row,
        rows,
      ]),
    ).toEqual(
      [0, 1].flatMap((mark) =>
        [0, 1].map((row) => [
          mark,
          [mark, "row", expect.any(Number), rows.generation, rows.identity(row)],
          JSON.stringify([mark, "y"]),
          row,
          [row],
        ]),
      ),
    );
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

  it("lists a glyph past a corner of the clip only where its disk reaches in", () => {
    const bounds = {
      x: { domain: [0, 1] as [number, number], nice: false },
      y: { domain: [0, 1] as [number, number], nice: false },
    };
    // The plot's corners, from points drawn on them.
    const ends = table({ x: [0, 1], y: [0, 1] });
    const [low, high] = renderToSVG(
      { marks: [point(ends, { x: "x", y: "y", radius: 1 })], ...bounds, ...size },
      { report: "items" },
    ).items;
    const [left, bottom] = [low!.box.x, low!.box.y + low!.box.height];
    const [width, height] = [high!.box.x + high!.box.width - left, bottom - high!.box.y];
    // Glyphs of radius 30, 29 and 20 pixels left of and below the bottom left
    // corner: the first's disk misses it (29 * √2 > 30), the second's reaches in.
    const past = table({ x: [-29 / width, -20 / width], y: [-29 / height, -20 / height] });
    const { items } = renderToSVG(
      { marks: [point(past, { x: "x", y: "y", radius: 30 })], ...bounds, ...size },
      { report: "items" },
    );
    expect(items.map(({ row }) => row)).toEqual([1]);
    const { box } = items[0]!;
    expect(box.x).toBeCloseTo(left, 6);
    expect(box.y + box.height).toBeCloseTo(bottom, 6);
    // How far the disk reaches in past each edge: √(30² - 20²) - 20.
    expect(box.width).toBeCloseTo(Math.sqrt(500) - 20, 6);
    expect(box.height).toBeCloseTo(Math.sqrt(500) - 20, 6);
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
    // Cells of one size tile the plot.
    expect(new Set(items.map(({ box }) => `${box.width}x${box.height}`)).size).toBe(1);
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

  it("lists what the SVG with titles writes", () => {
    const { output, items } = renderToSVG(
      { marks: [bar(teams(), { x: "team", y: "v" })], ...size },
      { report: "items", tooltip: "title" },
    );
    expect(output.match(/<title>/g)).toHaveLength(items.length);
    expect(items).toHaveLength(2);
  });

  it("lists items of a spec", () => {
    const spec = {
      version: 1,
      data: { teams: { columns: { team: ["A", "B"], v: [1, 2] } } },
      marks: [{ type: "bar", data: "teams", x: "team", y: "v", id: "teams" }],
    } as ChartSpec;
    const { items } = specToSVG(spec, [], { report: "items" });
    expect(items.map(({ key }) => key)).toEqual(['["teams","v","A"]', '["teams","v","B"]']);
  });

  contractTest(
    "export.svg.items.unlisted",
    () => {
      const latency = table({ region: ["N", "N", "S"], ms: [1, 2, 3] });
      const { items, unlisted } = renderToSVG(
        {
          marks: [
            point(latency, { x: "region", y: "ms" }),
            violin(latency, { x: "region", y: "ms", id: "distribution" }),
            rule({ y: 1 }),
          ],
          ...size,
        },
        { report: "items" },
      );
      expect(items).toHaveLength(3);
      expect(items.every(({ mark }) => mark === 0)).toBe(true);
      expect(unlisted).toEqual([
        { panel: "", mark: 1, markId: "distribution", type: "violin", reason: "unsupported-mark" },
      ]);
      // A histogram's steps and outline are no bin's shape.
      const values = table({ v: [1, 2, 3] });
      for (const element of ["step", "poly"] as const) {
        const written = renderToSVG(
          { marks: [histogram(values, { x: "v", element })], ...size },
          { report: "items" },
        );
        expect(written.items).toEqual([]);
        expect(written.unlisted).toEqual([
          { panel: "", mark: 0, type: "histogram", reason: "unsupported-element" },
        ]);
      }
    },
    "names marks it cannot list and returns the other marks' items",
  );

  it("names each drawn layer of joined maps and 3D boxes", () => {
    const locations = table({ lon: [0, 5], lat: [0, 5], z: [1, 2] });
    for (const marks of [
      [
        geopoint(locations, { longitude: "lon", latitude: "lat", id: "a" }),
        geopoint(locations, { longitude: "lon", latitude: "lat", id: "b" }),
      ],
      [
        point3d(locations, { x: "lon", y: "lat", z: "z", id: "a" }),
        point3d(locations, { x: "lon", y: "lat", z: "z", id: "b" }),
      ],
    ]) {
      const written = renderToSVG({ marks, ...size }, { report: "items" });
      expect(written.items).toHaveLength(marks[0]!.spec.type === "geopoint" ? 4 : 0);
      expect(written.unlisted).toEqual(
        marks[0]!.spec.type === "geopoint"
          ? []
          : marks.map((mark, index) => ({
              panel: "",
              mark: index,
              markId: mark.spec.id,
              type: mark.spec.type,
              reason: "unsupported-mark",
            })),
      );
      const hidden = renderToSVG(
        { marks, visibility: { hidden: ['{"mark":"a"}'] }, ...size },
        { report: "items" },
      );
      expect(hidden.items).toHaveLength(marks[0]!.spec.type === "geopoint" ? 2 : 0);
      expect(hidden.unlisted).toEqual(written.unlisted.length ? [written.unlisted[1]] : []);
    }
  });

  const crowdedData = () => {
    const days = Array.from({ length: 2000 }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)));
    return table({ at: days, v: days.map((_, i) => (i % 7) + 1) });
  };

  it("names Novi's crowded bar mark without refusing the SVG", () => {
    const { output, items, unlisted } = renderToSVG(
      { marks: [bar(crowdedData(), { x: "at", y: "v" })], width: 400, height: 200 },
      { report: "items" },
    );
    expect(output).toContain("<path");
    expect(items).toEqual([]);
    expect(unlisted).toEqual([{ panel: "", mark: 0, type: "bar", reason: "crowded-bars" }]);
  });

  it("lists a line beside crowded bars, also from a portable spec", () => {
    const columns = {
      x: Array.from({ length: 2000 }, (_, i) => i),
      v: Array.from({ length: 2000 }, () => 1),
    };
    const data = table(columns);
    const expected = [{ panel: "", mark: 0, markId: "bars", type: "bar", reason: "crowded-bars" }];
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
    const { model } = drawStatic({ marks: [mark] }, size.width, size.height, undefined);
    const rects = model
      .drawnMarks()[0]!
      .geometry.filter((g) => g.kind === "rect") as RectGeometry[];
    expect(rects.some((g) => g.count > 0 && rowsOfDrawn(g) !== undefined)).toBe(true);
    expect(rects.some((g) => g.count > 0 && rowsOfDrawn(g) === undefined)).toBe(true);
    // No item can be added at all; even the early separated run must be skipped.
    expect(drawnItems("test", model, { items: 0, rows: 0 })).toEqual({
      items: [],
      unlisted: [{ panel: "", mark: 0, markId: "mixed", type: "bar", reason: "crowded-bars" }],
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
      { panel: "dense", mark: 0, markId: "bars", type: "bar", reason: "crowded-bars" },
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
    model.scene(measure, true);
    expect(drawnItems("test", model, { items: 0, rows: 0 })).toEqual({
      items: [],
      unlisted: [{ panel: "", mark: 0, markId: "cloud", type: "point", reason: "gpu-points" }],
    });
  });

  contractTest(
    "export.svg.items.budget",
    () => {
      const points = (n: number) =>
        table({ x: Float64Array.from({ length: n }, (_, i) => i), y: new Float64Array(n) });
      const at = (n: number) =>
        renderToSVG(
          { marks: [point(points(n), { x: "x", y: "y" })], ...size },
          { report: "items" },
        );
      expect(at(5000).items).toHaveLength(5000);
      expect(() => at(5001)).toThrow(
        'renderToSVG report: "items" lists at most 5000 items, and this chart draws more; draw fewer, or export without report: "items"',
      );
    },
    "lists 5,000 items, and refuses more",
  );

  it("lists items of 50,000 rows, and refuses more", () => {
    const rows = (n: number) =>
      table({ region: Array.from({ length: n }, () => "N"), amount: new Float64Array(n).fill(1) });
    const at = (n: number) =>
      renderToSVG(
        { marks: [pie(rows(n), { category: "region", value: "amount" })], ...size },
        { report: "items" },
      );
    expect(at(50_000).items[0]!.rows).toHaveLength(50_000);
    expect(() => at(50_001)).toThrow(
      'renderToSVG report: "items" lists at most 50000 rows of items, and this chart\'s items stand for more; draw fewer rows, or export without report: "items"',
    );
  });

  it("refuses a hexagon's rows before copying them", () => {
    const many = table({
      x: new Float64Array(50_001).fill(1),
      y: new Float64Array(50_001).fill(1),
    });
    const mark = hexbin(many, { x: "x", y: "y", bins: 1 });
    const members = vi.spyOn(mark as unknown as HexbinMark, "members");
    expect(() => renderToSVG({ marks: [mark], ...size }, { report: "items" })).toThrow(
      '"items" lists at most 50000 rows of items',
    );
    expect(members).not.toHaveBeenCalled();
  });

  it("copies only hexagons that fit the remaining row allowance", () => {
    const many = table({
      x: new Float64Array(50_001).fill(0).fill(4, 50_000),
      y: new Float64Array(50_001).fill(0).fill(4, 50_000),
    });
    const mark = hexbin(many, { x: "x", y: "y", bins: 2 });
    const members = vi.spyOn(mark as unknown as HexbinMark, "members");
    expect(() => renderToSVG({ marks: [mark], ...size }, { report: "items" })).toThrow(
      '"items" lists at most 50000 rows of items',
    );
    expect(members.mock.results.map(({ value }) => value?.length)).toEqual([50_000]);
  });

  it("refuses past the budgets while it collects, whatever the mark", () => {
    const n = 5001;
    const ramp = table({
      x: Float64Array.from({ length: n }, (_, i) => i),
      y: new Float64Array(n),
    });
    const grid = table({
      x: Array.from({ length: n }, (_, i) => String(i % 71)),
      y: Array.from({ length: n }, (_, i) => String(Math.floor(i / 71))),
      v: new Float64Array(n).fill(1),
    });
    for (const mark of [
      line(ramp, { x: "x", y: "y" }),
      heatmap(grid, { x: "x", y: "y", color: "v" }),
    ])
      expect(() => renderToSVG({ marks: [mark], ...size }, { report: "items" })).toThrow(
        '"items" lists at most 5000 items',
      );
    // A bin of every row: refused as its rows are read.
    const many = table({ v: new Float64Array(50_001).fill(1) });
    expect(() =>
      renderToSVG({ marks: [histogram(many, { x: "v" })], ...size }, { report: "items" }),
    ).toThrow('"items" lists at most 50000 rows of items');
  });

  it("reads cells' and bins' rows in one pass, as clicks read each", () => {
    // 4,900 cells of 10 rows each: 49,000 rows, read without a pass per cell.
    const n = 49_000;
    const grid = table({
      x: Array.from({ length: n }, (_, i) => String(i % 70)),
      y: Array.from({ length: n }, (_, i) => String(Math.floor(i / 70) % 70)),
      v: Float64Array.from({ length: n }, (_, i) => i),
    });
    const started = performance.now();
    const cells = renderToSVG(
      { marks: [heatmap(grid, { x: "x", y: "y", color: "v" })], width: 800, height: 800 },
      { report: "items" },
    ).items;
    expect(performance.now() - started).toBeLessThan(5000);
    expect(cells).toHaveLength(4900);
    expect(cells[0]!.rows).toEqual(Array.from({ length: 10 }, (_, k) => k * 4900));
    expect(cells.reduce((sum, { rows }) => sum + rows.length, 0)).toBe(n);
    // Bins of a histogram and cells of a 2D one: every row once, in its bin.
    const values = table({
      a: Float64Array.from({ length: 1000 }, (_, i) => i % 97),
      b: Float64Array.from({ length: 1000 }, (_, i) => i % 13),
    });
    for (const mark of [histogram(values, { x: "a" }), histogram(values, { x: "a", y: "b" })]) {
      const items = renderToSVG({ marks: [mark], ...size }, { report: "items" }).items;
      const rows = items.flatMap((item) => item.rows);
      expect(rows.sort((p, q) => p - q)).toEqual(Array.from({ length: 1000 }, (_, i) => i));
      for (const { rows: bin } of items) {
        const a = bin.map((row) => values.value("a", row) as number);
        expect(Math.max(...a) - Math.min(...a)).toBeLessThan(97);
      }
    }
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
