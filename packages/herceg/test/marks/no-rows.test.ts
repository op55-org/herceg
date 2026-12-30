import { describe, expect, it } from "vitest";
import { barCell, createGridModel, type GridColumn } from "../../src/grid.ts";
import * as herceg from "../../src/index.ts";
import {
  type ChartMark,
  col,
  derive,
  facet,
  fromGeoJSON,
  fromRows,
  groupRows,
  rowView,
  table,
} from "../../src/index.ts";
import { pivotRows } from "../../src/pivot.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";

/** What each mark function is given, so that its options name fields no array of no rows has. */
const OPTIONS: Readonly<Record<string, readonly object[]>> = {
  line: [
    { x: "x", y: "v", color: "k", markers: true, dash: [2, 2], id: "a" },
    { x: "x", y: ["v", "w"], encode: { opacity: { field: "v" } }, where: col("v").gt(1) },
  ],
  area: [
    { x: "x", y: "v", color: "k", stack: true },
    { x: "x", y1: "a", y2: "b" },
  ],
  bar: [
    { x: "k", y: "v", series: "s", dodge: true },
    { x: "v", y: "k", color: "red" },
  ],
  point: [{ x: "x", y: "v", color: "w", size: "w", symbol: "k" }],
  heatmap: [
    { x: "x", y: "k", color: "v" },
    { date: "d", color: "v" },
  ],
  histogram: [
    { x: "v", series: "k" },
    { x: "v", y: "w" },
  ],
  hexbin: [{ x: "x", y: "v" }],
  contour: [{ x: "x", y: "v", color: "z" }],
  boxplot: [{ x: "k", y: "v" }],
  violin: [{ x: "k", y: "v" }],
  boxen: [{ x: "k", y: "v" }],
  rug: [{ x: "v" }],
  errorbar: [{ x: "x", y: "v", yError: "e" }],
  candlestick: [{ x: "x", open: "o", high: "h", low: "l", close: "c" }],
  waterfall: [{ x: "k", y: "v" }],
  segment: [{ x: ["a", "b"], y: "k", color: "c" }],
  pie: [{ category: "k", value: "v", tooltip: { fields: ["t"] } }],
  funnel: [{ category: "k", value: "v" }],
  treemap: [{ path: ["a", "b"], value: "v", color: "a" }],
  sunburst: [{ path: ["a", "b"], value: "v" }],
  tree: [{ path: ["a", "b"] }],
  radar: [
    { category: "k", value: "v", series: "s" },
    { fields: ["a", "b", "c"], series: "s" },
  ],
  sankey: [{ source: "s", target: "t", value: "v" }],
  graph: [{ source: "s", target: "t", nodes: [], node: "n", color: "c", size: "z" }],
  geopoint: [
    { longitude: "a", latitude: "b", color: "c", size: "d" },
    { longitude: "a", latitude: "b", color: "red" },
  ],
  point3d: [{ x: "x", y: "y", z: "z", color: "c" }],
  line3d: [{ x: "x", y: "y", z: "z", series: "c" }],
  surface: [{ x: "x", y: "y", z: "z" }],
};

/** The mark `name` makes of no rows, or of `data`. */
const mark = (name: string, options: object, data: unknown = []) =>
  (herceg as unknown as Record<string, (data: unknown, options: object) => ChartMark>)[name]!(
    data,
    options,
  );
const drawn = (marks: ChartMark[], options: Partial<StaticOptions> = {}) =>
  renderToSVG({ width: 300, height: 200, ...options, marks });
const SAID = ">No data</text>";

/** Tables of no rows: of an array, and of `fromRows` with some of the fields declared, or none. */
const NONE = {
  array: [],
  table: fromRows([]),
  "table of some fields": fromRows([], {
    types: { x: "time", k: "category", s: "category" },
  }),
};

describe("no rows", () => {
  it.each(Object.entries(OPTIONS))("are an empty chart as %s", (name, given) => {
    for (const data of Object.values(NONE))
      for (const options of given) {
        expect(drawn([mark(name, options, data)])).toContain(SAID);
        // 3D charts take no facets.
        if (!/3d|surface/.test(name))
          expect(drawn([mark(name, options, data)], { facet: facet("region") })).toContain(SAID);
      }
  });

  it("take part in the axes as far as they are declared, and grow", () => {
    const orders = fromRows([] as { at: string; total: number; region: string }[], {
      types: { at: "time" },
    });
    // The field missing may be a color, a channel's, or an expression's too.
    for (const [name, options] of [
      ["line", { x: "at", y: "total" }],
      ["rug", { x: "at", color: "region" }],
      ["histogram", { x: "at", color: "region" }],
      ["rule", { x: "at", label: { field: "region" } }],
      ["point", { x: "at", y: "at", encode: { opacity: { field: "total" } } }],
    ] as const)
      expect(drawn([mark(name, options, orders)])).toContain(name === "rule" ? "<svg" : SAID);
    const all = fromRows([] as { at: string; total: number }[], {
      types: { at: "time", total: "number" },
    });
    const stream = mark("line", { x: "at", y: "total", color: "red" }, all);
    expect(drawn([stream])).toContain(SAID);
    all.append({ at: ["2026-01-01", "2026-02-01"], total: [3, 5] });
    const grown = drawn([stream]);
    expect(grown).not.toContain(SAID);
    expect(grown).toMatch(/>Jan[ <]/);
    // Rows say what a table lacks.
    expect(() => mark("line", { x: "at", y: "missing" }, all)).toThrow(
      'line y: no field "missing"; the table has "at", "total"',
    );
    // Mistakes that are no matter of fields are told at once.
    expect(() => mark("line", { x: "at", y: "total", orient: "z" }, orders)).toThrow("line orient");
  });

  it("hold the chart's options and what names the mark", () => {
    const line = mark("line", { x: "x", y: "v", id: "a" });
    const { axis: _, colorbar, legend, text } = herceg;
    for (const options of [
      { x: { type: "time" }, y: { type: "log" }, yRight: { title: "Right" } },
      { x: { domain: [0, 5] }, visibility: { hidden: ["v"] } },
      { guides: [legend({ include: [{ mark: "a", channel: "color" }] })] },
      { guides: [colorbar({ scale: { mark: "a", channel: "color" } })] },
      { guides: [colorbar()] },
      { scales: { color: { map: { EU: "blue" } } } },
    ] satisfies Partial<StaticOptions>[])
      expect(drawn([line], options)).toContain(SAID);
    expect(drawn([line, text({ from: { mark: "a", at: "last" }, label: "v" })])).toContain(SAID);
    // The dates an axis ends at are dates, and the categories it lists are there before their rows.
    expect(drawn([line], { x: { domain: ["2026-01-01", "2026-12-31"] } })).toContain(SAID);
    const listed = drawn([mark("bar", OPTIONS.bar![0]!)], { x: { domain: ["Jan", "Feb"] } });
    for (const text of [">Jan<", ">Feb<", SAID]) expect(listed).toContain(text);
  });

  it("leave the axes to the marks of rows beside it", () => {
    const sales = [
      { k: "Jan", v: 3, at: new Date(0) },
      { k: "Feb", v: 5, at: new Date(1e10) },
    ];
    for (const x of ["k", "at"]) {
      const bars = mark("bar", { x, y: "v" }, sales);
      const none = ["line", "bar", "boxplot"].map((name) => mark(name, { x, y: "v" }));
      const notes = [mark("rule", { x }), mark("text", { x, y: "v", label: { field: "k" } })];
      const paths = (svg: string) => svg.match(/<path[^>]*>|<text.*?<\/text>/g);
      expect(paths(drawn([bars, ...none, ...notes]))).toEqual(paths(drawn([bars])));
    }
    // Beside marks that lay out their rows, and other layers of theirs.
    const slices = mark("pie", { category: "k", value: "v" }, sales);
    expect(drawn([slices, mark("text", { x: "k", y: "v", label: "a" })])).not.toContain(SAID);
    const square = [
      [0, 0],
      [0, 9],
      [9, 9],
      [0, 0],
    ];
    const geometry = { type: "Polygon", coordinates: [square] } as const;
    const shapes = fromGeoJSON({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry }],
    } as never);
    expect(
      drawn([
        mark("geoshape", { geometry: "geometry" }, shapes),
        mark("geopoint", OPTIONS.geopoint![0]!),
      ]),
    ).not.toContain(SAID);
  });

  it("are refused by a map of shapes, which no rows hold", () => {
    expect(() => mark("geoshape", { geometry: "area" })).toThrow(
      'geoshape geometry: no field "area"; rows hold no shapes; give the table fromGeoJSON makes',
    );
  });

  it("are no marks of data as annotations", () => {
    for (const [name, options] of [
      ["rule", { y: "v", label: { field: "l" } }],
      ["region", { x1: "a", x2: "b" }],
      ["text", { x: "x", y: "y", label: { field: "l" } }],
      ["custom", { x: "x", y: "v", draw() {} }],
    ] as const)
      expect(drawn([mark(name, options)])).not.toContain(SAID);
  });

  it("go through views, and what is made of declared fields", () => {
    const query = { filter: col("v").gt(3), sort: [{ field: "v" as const }] };
    const typed = fromRows([] as { k: string; v: number }[], {
      types: { k: "category", v: "number" },
    });
    for (const data of [
      rowView([] as { k: string; v: number }[], query),
      rowView(typed, query),
      groupRows(rowView(typed), { by: ["k"], ops: { v: herceg.sum("v") } }).table,
      derive(typed).filter(col("v").gt(1)).bin("v").table(),
    ])
      expect(drawn([mark("bar", { x: "k", y: "v" }, data)])).toContain(SAID);
  });

  it("go through what groups and derives them, as unknown as they are", () => {
    type Row = { k: string; s: string; v: number };
    const none = [] as Row[];
    const { count, first, mean, rowTotals, sum } = herceg;
    const groups = groupRows(rowView(none), {
      by: ["k", "s"],
      ops: { n: count(), v: sum("v"), last: first("s") },
    });
    const pivot = pivotRows(rowView(none), { rows: "k", pivot: "s", ops: { v: sum("v") } });
    // Beside dates on the axis: nothing said what `k` holds.
    const dates = mark("line", { x: "at", y: "v" }, [
      { at: new Date(0), v: 1 },
      { at: new Date(1e10), v: 2 },
    ]);
    for (const data of [
      groups.table,
      groups.tableOf("k"),
      pivot.table,
      derive(none).bin("v").table(),
      derive(none).calculate("v", col("v").mul(2)).filter(col("v").gt(1)).sort("v").table(),
      derive(none)
        .filter(col("k").ne("a"))
        .aggregate({ by: ["k"], ops: { v: mean("v") } })
        .filter(col("k").ne("b").and(col("v").gt(1)))
        .table(),
      derive(groups.table).filter(col("v").gt(1)).table(),
      groupRows(rowView(derive(none).bin("v").table()), { by: ["k"], ops: { v: sum("v") } }).table,
    ]) {
      const bars = mark("bar", { x: "k", y: "v" }, data);
      expect(drawn([bars])).toContain(SAID);
      expect(drawn([dates, bars], { x: { type: "time" } })).not.toContain(SAID);
    }
    groups.view.setQuery({ filter: col("v").gt(3), sort: [{ field: "v" }] });
    expect([groups.table.length, pivot.read().rowCount]).toEqual([0, 0]);
    // What has a row says what is in none.
    const totals = rowTotals(rowView(none), { ops: { n: count(), v: sum("v") } });
    const all = derive(none).aggregate({ by: [], ops: { n: count(), v: sum("v") } });
    for (const one of [totals.table, all.table()])
      expect([one.length, one.numbers("n")[0], one.numbers("v")[0]]).toEqual([1, 0, Number.NaN]);
    // Declared fields come through as they are, and rows are held to theirs.
    const typed = fromRows(none, { types: { k: "category" } });
    const byK = groupRows(rowView(typed), { by: ["k"], ops: { v: sum("v") } });
    expect(byK.table.fields()).toEqual(["k"]);
    const kept = derive(typed).filter(col("v").gt(0)).sort("v");
    expect(kept.table().fields()).toEqual(["k"]);
    expect(() => kept.bin("k" as never).table()).toThrow('field "k" holds category values');
    const numbers = fromRows([] as { x: number }[], { types: { x: "number" } });
    const big = derive(numbers).filter(col("x").gt(9)).table();
    numbers.append({ x: [1] });
    expect(() => mark("line", { x: "x", y: "typo" }, big)).toThrow('no field "typo"');
    expect(() => {
      typed.append({ k: ["a"] } as never);
      byK.table.length;
    }).toThrow('Unknown field "v"');
    expect(() =>
      groupRows(rowView([{ k: "a" }]), { by: ["k"], ops: { v: sum("v" as never) } }),
    ).toThrow('unknown field "v"');
    expect(() =>
      derive([{ k: "a" }])
        .bin("v" as never)
        .table(),
    ).toThrow('no field "v"');
  });

  it("excuse no field but one absent, and only without rows", () => {
    // A derived table that has a row has the fields it has.
    const counted = derive([] as { k: string }[])
      .aggregate({ by: [], ops: { n: { op: "count" } } })
      .table();
    expect(counted.length).toBe(1);
    expect(() => mark("line", { x: "n", y: "typo" }, counted)).toThrow('line y: no field "typo"');
    // Of rows none of which it keeps, one has the fields they have.
    const kept = derive([{ x: 1, v: 2 }])
      .filter(col("v").gt(5))
      .table();
    expect(() => mark("line", { x: "x", y: "typo" }, kept)).toThrow('no field "typo"');
    const shown = rowView([{ x: 1, v: 2 }], { filter: col("v").gt(5) });
    expect(() => mark("line", { x: "x", y: "typo" }, shown)).toThrow('no field "typo"');
    // A declared field is of its kind, for whatever reads it.
    const typed = fromRows([] as { k: string }[], { types: { k: "category" } });
    expect(() => typed.numbers("k" as never)).toThrow('Field "k" is categorical');
    expect(typed.categories("k").codes).toBeInstanceOf(Int32Array);
    expect(() => mark("point", { x: "missing", y: "k", size: "k" }, typed)).toThrow(
      'point size: field "k" holds category values',
    );
    expect(() =>
      groupRows(rowView(typed), { by: ["k"], ops: { k2: herceg.sum("k" as never) } }),
    ).toThrow("is a category; sum takes numbers or times");
    // A table of columns learns nothing from rows, whatever it was made from.
    const columns = table({ x: [] }, { origin: typed });
    expect(() => mark("line", { x: "x", y: "typo" }, columns)).toThrow('no field "typo"');
    // Nor does a mark without rows let another's axis list categories.
    const numbers = mark("line", { x: "x", y: "v" }, [{ x: 1, v: 2 }]);
    const none = mark("line", { x: "x", y: "v" });
    expect(() => drawn([numbers, none], { x: { domain: ["Hi", "Hello"] } })).toThrow(
      "chart x.domain: the axis shows numbers or times; give its two ends, or drop domain",
    );
  });

  it("join a network's declared links once they come", () => {
    const links = fromRows([] as { a: string; b: string }[], {
      types: { a: "category", b: "category" },
    });
    const network = mark(
      "graph",
      {
        source: "a",
        target: "b",
        nodes: [{ name: "A", team: "foo" }],
        node: "name",
        color: "team",
      },
      links,
    );
    links.append({ a: ["A"], b: ["B"] });
    expect(network.table).toBe(links);
    expect(drawn([network])).toContain("1 link");
  });

  it("are a grid of headers", () => {
    type Row = { name: string; ms: number; at: string };
    const columns: GridColumn<herceg.SchemaIn<Row[]>>[] = [
      { field: "name", title: "Name", encode: { fill: { field: "ms", scale: "heat" } } },
      { field: "ms", format: { maximumFractionDigits: 1 } },
      { field: "ms", id: "bar", cell: barCell() },
      { id: "both", text: [{ field: "name" }, " ", { field: "ms" }] },
      { field: "at" },
    ];
    const scales = { heat: { type: "linear", range: ["#fff", "#00f"] } } as const;
    for (const data of [
      [] as Row[],
      fromRows([] as Row[]),
      fromRows([] as Row[], { types: { name: "category" } }),
    ]) {
      const model = createGridModel({ data, columns, scales } as never);
      expect([model.rowCount, model.columns.map(({ id }) => id)]).toEqual([
        0,
        ["name", "ms", "bar", "both", "at"],
      ]);
    }
    // A column of declared fields is as on any table; one of an absent field stays a header.
    const declared = fromRows([] as Row[], { types: { name: "category", ms: "number" } });
    const model = createGridModel({ data: declared, columns, scales } as never);
    expect(model.columns.map((column) => "format" in column || "encode" in column)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    declared.append({ name: ["a"], ms: [1.25] } as never);
    expect([0, 1, 2, 3, 4].map((column) => model.textAt(0, column))).toEqual([
      "a",
      "1.3",
      "1.25",
      "a 1.25",
      "",
    ]);
    expect(() =>
      createGridModel({
        data: fromRows([] as Row[], { types: { name: "category" } }),
        columns: [{ field: "name", format: { maximumFractionDigits: 1 } }, { field: "ms" }],
      } as never),
    ).toThrow('"name" holds categories');
  });
});
