// A missing category in the marks that group rows their own way: a
// histogram's series, a box plot's, violin's, or boxen plot's band and
// series, a radar's spoke and polygon, a Sankey node of each end's field, a network's node
// group, a tree's node at the level missing its value, a map's points
// split by series, and legends' row targets naming the missing value. Each keys it by null, never its text,
// apart from a real category written like it.
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { graph } from "../../src/marks/graph.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { type Mark, referenceOf } from "../../src/marks/mark.ts";
import { point } from "../../src/marks/point.ts";
import { radar } from "../../src/marks/radar.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { rowOf } from "../../src/marks/series.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import type { ChartConfig, ChartModel } from "../../src/model/model.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { guidesOf, type PointGeometry, type Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { panelSeries } from "../helpers/scales.ts";

checkOmissionParity();

const KEEP = [{ match: "g", includeMissingCategory: true, missing: "(none)" }];
const SHOWN = [{ match: "g", missing: "(none)" }];

const build = building(480, 300, { compiled: true });

const desc = (svg: string) => svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? "";

/** Each series the chart draws: its key, label, and how many positions it has. */
const seriesOf = (model: ChartModel) => model.series().map((s) => [s.key, s.label, s.length]);
const entriesOf = (model: ChartModel) => model.legendEntries().map((e) => [e.key, e.label]);

/** A layout mark's items, as the keyboard steps through them: each key and what it reads. */
function itemsOf(model: ChartModel, panel?: string): [string, string][] {
  const read: [string, string][] = [];
  for (
    let key = model.items?.stepItem(undefined, 1, panel);
    key !== undefined && read.every(([known]) => known !== key);
    key = model.items?.stepItem(key, 1, panel)
  ) {
    const point = model.inspectItem(key, panel)!.points[0]!;
    read.push([key, `${point.label}: ${point.text}`]);
  }
  return read;
}

describe("histograms", () => {
  const rows = () =>
    table({
      v: [1, 2, 3, 4, 5, 6],
      g: category(["a", null, "null", "a", null, "(none)"]),
      w: [1, 2, 4, 8, 16, 32],
    });

  it("give rows missing the series field a series of their own, last, keyed null", () => {
    const { model } = build({
      fields: KEEP,
      marks: [histogram(rows(), { id: "h", x: "v", series: "g", bins: [0, 3.5, 7] })],
    });
    expect(model.series().map((s) => s.key)).toEqual([
      '["h","a"]',
      '["h","null"]',
      '["h","(none)"]',
      '["h",null]',
    ]);
    const missing = model.series().at(-1)!;
    expect(missing.label).toBe("(none)");
    expect(Array.from(missing.values)).toEqual([1, 1]);
    expect(entriesOf(model)).toEqual([
      ['{"field":"g","value":"a"}', "a"],
      ['{"field":"g","value":"null"}', "null"],
      ['{"field":"g","value":"(none)"}', "(none)"],
      ['{"field":"g","value":null}', "(none)"],
    ]);
    // Rows missing the series field are a series: nothing is left out.
    expect(model.omissions()).toEqual([{ mark: "h", omissions: [] }]);
  });

  it('count the missing series in each facet panel, weighted, apart from "null"', () => {
    const t = table({
      v: [1, 2, 3, 4, 5, 6],
      g: category(["a", null, "null", "a", null, null]),
      p: category(["one", "one", "one", "two", "two", "two"]),
      w: [1, 2, 4, 8, 16, 32],
    });
    const { model } = build({
      fields: KEEP,
      facet: facet("p"),
      marks: [histogram(t, { id: "h", x: "v", series: "g", weight: "w", bins: [0, 3.5, 7] })],
    });
    const panels = model.panels().map((p) => p.key);
    expect(panels).toEqual(["one", "two"]);
    const sums = panels.map((panel) =>
      panelSeries(model, panel)
        .filter((s) => s.length > 0)
        .map((s) => [s.key, Array.from(s.values).reduce((a, b) => a + b, 0)]),
    );
    expect(sums).toEqual([
      [
        ['["h","a"]', 1],
        ['["h","null"]', 4],
        ['["h",null]', 2],
      ],
      [
        ['["h","a"]', 8],
        ['["h",null]', 48],
      ],
    ]);
  });
});

describe("box plots, violins, and boxen plots", () => {
  const rows = () =>
    table({
      g: category(["A", "A", null, null, "(none)", "(none)", "B", "B"]),
      s: category(["x", null, "x", null, "x", "x", null, "x"]),
      v: [1, 2, 3, 4, 5, 6, 7, 8],
    });
  const both = [{ match: { field: ["g", "s"] }, includeMissingCategory: true, missing: "(none)" }];

  for (const [name, make] of [
    ["box plots", boxplot],
    ["violins", violin],
    ["boxen plots", boxen],
  ] as const) {
    it(`${name}: give rows missing the category a band, last, keyed null`, () => {
      const { model } = build({
        fields: KEEP,
        marks: [make(rows(), { id: "d", x: "g", y: "v" })],
      });
      expect(model.panels()[0]!.x.categories).toEqual(["A", "(none)", "B", null]);
      const [s] = model.series();
      expect(s!.length).toBe(4);
      // Without the setting, the band and its shape are gone.
      const plain = build({ fields: SHOWN, marks: [make(rows(), { id: "d", x: "g", y: "v" })] });
      expect(plain.model.panels()[0]!.x.categories).toEqual(["A", "(none)", "B"]);
      expect(plain.model.series()[0]!.length).toBe(3);
    });
  }

  it("give rows missing the series field a series, last, and both missing a shape", () => {
    const { model } = build({
      fields: both,
      marks: [boxplot(rows(), { id: "d", x: "g", y: "v", series: "s" })],
    });
    expect(seriesOf(model)).toEqual([
      ['["d","x"]', "x", 4],
      ['["d",null]', "(none)", 3],
    ]);
    expect(entriesOf(model)).toEqual([
      ['{"field":"s","value":"x"}', "x"],
      ['{"field":"s","value":null}', "(none)"],
    ]);
    // The missing series' shapes: in A, the missing category's band, and B.
    const missing = model.series()[1]!;
    const bands = Array.from({ length: missing.length }, (_, k) => missing.x[rowOf(missing, k)]);
    expect(bands).toEqual([0, 2, 3]);
    expect(model.omissions()).toEqual([{ mark: "d", omissions: [] }]);
  });

  it("split violins in halves by the series they are of, the missing one among two", () => {
    const t = table({
      g: category(["A", "A", "A", "A"]),
      s: category(["(none)", "(none)", null, null]),
      v: [1, 2, 3, 4],
    });
    const fields = [{ match: "s", includeMissingCategory: true, missing: "(none)" }];
    const { model } = build({
      fields,
      marks: [violin(t, { id: "v", x: "g", y: "v", series: "s", split: true })],
    });
    const [first, second] = model.series();
    expect([first!.key, second!.key]).toEqual(['["v","(none)"]', '["v",null]']);
    // The two halves share a label; each keeps its own side.
    expect(first!.label).toBe(second!.label);
    const mark = model.config.marks[0] as unknown as {
      placement(s: unknown, frame: unknown): { half?: { side: number } };
    };
    const frame = model.inspectorOf(model.panels()[0]!.key)!.frame;
    expect(mark.placement(first, frame).half?.side).toBe(-1);
    expect(mark.placement(second, frame).half?.side).toBe(1);
    // A third series, the missing one, is refused, as a third value would be.
    const three = table({
      g: category(["A", "A", "A"]),
      s: category(["p", "q", null]),
      v: [1, 2, 3],
    });
    expect(() =>
      build({ fields, marks: [violin(three, { x: "g", y: "v", series: "s", split: true })] }),
    ).toThrow(
      'violin split: expected at most two series; series field "s" has 3 values, its missing value among them; give split: false',
    );
  });
});

describe("radars", () => {
  const long = () =>
    table({
      k: category(["speed", "power", null, "speed", "power", null, "null", "null"]),
      g: category(["a", "a", "a", null, null, null, "a", null]),
      v: [1, 2, 3, 4, 5, 6, 7, 8],
    });
  const fields = [
    { match: { field: ["k", "g"] }, includeMissingCategory: true, missing: "(none)" },
  ];
  const items = (model: ChartModel) => itemsOf(model);

  it("give rows missing the spoke field a spoke, and the series field a polygon, last", () => {
    const { model } = build({
      fields,
      marks: [radar(long(), { id: "r", category: "k", value: "v", series: "g" })],
    });
    expect(entriesOf(model)).toEqual([
      ['{"field":"g","value":"a"}', "a"],
      ['{"field":"g","value":null}', "(none)"],
    ]);
    // The polygon of a real "null" spoke and the missing one apart, each written as it reads.
    expect(items(model)).toEqual([
      ['["r","a","speed"]', "a: speed: 1 (of 0 to 8)"],
      ['["r","a","power"]', "a: power: 2 (of 0 to 8)"],
      ['["r","a","null"]', "a: null: 7 (of 0 to 8)"],
      ['["r","a",null]', "a: (none): 3 (of 0 to 8)"],
      ['["r",null,"speed"]', "(none): speed: 4 (of 0 to 8)"],
      ['["r",null,"power"]', "(none): power: 5 (of 0 to 8)"],
      ['["r",null,"null"]', "(none): null: 8 (of 0 to 8)"],
      ['["r",null,null]', "(none): (none): 6 (of 0 to 8)"],
    ]);
    expect(model.omissions()).toEqual([{ mark: "r", omissions: [] }]);
  });

  it("draw two named spokes and the missing one, which without the setting are too few", () => {
    const t = table({ k: category(["a", "b", null]), v: [1, 2, 3] });
    const kept = build({
      fields: [{ match: "k", includeMissingCategory: true }],
      marks: [radar(t, { id: "r", category: "k", value: "v" })],
    }).model;
    expect(items(kept).map(([key]) => key)).toEqual([
      '["r","v","a"]',
      '["r","v","b"]',
      '["r","v",null]',
    ]);
    const plain = build({ marks: [radar(t, { id: "r", category: "k", value: "v" })] }).model;
    expect(items(plain)).toEqual([]);
    // A radar too small to draw says so of its spokes alone.
    expect(plain.omissions()).toEqual([
      { mark: "r", omissions: [{ reason: "limit", unit: "spoke", count: 2 }] },
    ]);
    // Two spokes and no row missing one are too few whatever the displays say.
    expect(() =>
      radar(table({ k: category(["a", "b"]), v: [1, 2] }), { category: "k", value: "v" }),
    ).toThrow("radar category: expected 3 to 100 spokes; received 2");
  });
});

describe("Sankey diagrams", () => {
  // Flows as the mark reads them, by the field names every test gives.
  const rows = (columns: Parameters<typeof table>[0]) => table(columns) as unknown as Table;
  // Three flows, one missing its source and one its target.
  const novi = () =>
    rows({
      from: category(["Email", null, "Search"]),
      to: category(["North", "South", null]),
      count: [4, 6, 2],
    });
  const ENDS = [
    { match: "from", includeMissingCategory: true, missing: "(empty)" },
    { match: "to", includeMissingCategory: true, missing: "(empty)" },
  ];
  const flows = (t: Table) =>
    sankey(t, { id: "flows", source: "from", target: "to", value: "count" });
  const FROM = '["flows",{"missing":"from"}]';
  const TO = '["flows",{"missing":"to"}]';

  contractTest(
    "sankey.missing-category.per-field",
    () => {
      const { items, reports } = renderToSVG(
        { width: 480, height: 240, fields: ENDS, marks: [flows(novi())] },
        { report: "items" },
      );
      expect(items.map(({ kind, key, rows }) => [kind, key, rows])).toEqual([
        ["node", '["flows","Email"]', [0]],
        ["node", FROM, [1]],
        ["node", '["flows","Search"]', [2]],
        ["node", '["flows","North"]', [0]],
        ["node", '["flows","South"]', [1]],
        ["node", TO, [2]],
        ["link", '["flows","Email","North"]', [0]],
        ["link", '["flows",{"missing":"from"},"South"]', [1]],
        ["link", '["flows","Search",{"missing":"to"}]', [2]],
      ]);
      expect(reports[0]!.marks[0]!.omissions).toEqual([]);
      const svg = renderToSVG({ width: 480, height: 240, fields: ENDS, marks: [flows(novi())] });
      expect(desc(svg)).toContain(
        "Sankey of count: 6 nodes in 2 columns and 3 flows; the largest flow is (empty) → South, 6.",
      );
      const { model } = build({ fields: ENDS, marks: [flows(novi())] });
      expect(model.inspectItem(FROM)!.points[0]).toMatchObject({ label: "(empty)", text: "6 out" });
      expect(model.inspectItem(TO)!.points[0]).toMatchObject({ label: "(empty)", text: "2 in" });
    },
    "give each field's missing category a node of its own",
  );

  contractTest(
    "sankey.missing-category.reference.spec",
    () => {
      const reference = { mark: "flows", item: [{ missing: "from" }, "South"] };
      const spec = (item: unknown[]) => ({
        data: { t: { columns: { from: [null, "a"], to: ["South", null], count: [1, 2] } } },
        fields: [{ match: { field: ["from", "to"] }, includeMissingCategory: true }],
        marks: [{ type: "sankey", id: "flows", data: "t", source: "from", target: "to" }],
        selection: { kind: "items", items: [{ mark: "flows", item }] },
      });
      validateSpec(spec(reference.item));
      const loaded = loadSpec(spec(reference.item) as never);
      expect(loaded.config.selection).toEqual({ kind: "items", items: [reference] });
      const key = '["flows",{"missing":"from"},"South"]';
      expect(referenceOf("item", key, loaded.config.marks as Mark[])).toEqual(reference);
      // The part is closed: a field's name under missing, and nothing else.
      expect(() => validateSpec(spec([{ missing: 3 }]))).toThrow(
        "selection.items[0].item[0].missing: expected a string; received 3",
      );
      expect(() => validateSpec(spec([{ missing: "from", field: "to" }]))).toThrow(
        /selection\.items\[0\]\.item\[0\]\.field: not a property/,
      );
      expect(() => validateSpec(spec([{}]))).toThrow(
        "selection.items[0].item[0].missing: required",
      );
      expect(() => validateSpec(spec([[0, 1, 2]]))).toThrow(
        "selection.items[0].item[0]: expected a name, a number, null, an interval [from, to], or a field's missing category { missing: field }; received an array",
      );
    },
    "name a missing node by its field's missing category in a spec's selection",
  );

  it("select a missing node's rows by a condition naming null in its own field", () => {
    const t = novi();
    const { model } = build({ fields: ENDS, marks: [flows(t)] });
    const result = model.items!.result()!;
    expect(Array.from(result.rowsOf!(FROM, t)!)).toEqual([1]);
    expect(Array.from(result.rowsOf!(TO, t)!)).toEqual([2]);
    const condition = JSON.stringify(result.conditionOf!(FROM, t));
    expect(condition).toContain('["in",["field","from"],null]');
    expect(condition).toContain('["==",["field","to"],"South"]');
    expect(condition).not.toContain('["in",["field","to"],null]');
    expect(result.soleRow!(FROM, t)).toBe(1);
    expect(result.soleRow!('["flows","Search",{"missing":"to"}]', t)).toBe(2);
    // A part naming the other field's missing category, or null, names nothing.
    for (const key of [
      '["flows",null]',
      '["flows",{"missing":"to"},"South"]',
      '["flows",{"missing":"count"}]',
      '["flows",{"missing":"from","x":1}]',
    ])
      expect(result.rowsOf!(key, t), key).toBeUndefined();
  });

  it("color each missing node by its own field's missing color, else a scale's null", () => {
    const colorOf = (key: string, config: Partial<ChartConfig>) => {
      const { model } = build({ marks: [flows(novi())], ...config });
      return model.inspectItem(key)!.points[0]!.color;
    };
    const missing = (color: string) => ({ text: "(empty)", color });
    const fields = [
      { match: "from", includeMissingCategory: true, missing: missing("#111111") },
      { match: "to", includeMissingCategory: true, missing: missing("#222222") },
    ];
    expect(colorOf(FROM, { fields })).toBe("#111111");
    expect(colorOf(TO, { fields })).toBe("#222222");
    // Without a missing color, each takes a palette color of its own.
    expect(colorOf(FROM, { fields: ENDS })).not.toBe(colorOf(TO, { fields: ENDS }));
    // A declared scale colors both as it colors null: its own place for it, else its unknown.
    const scales = (domain: (string | null)[]) => ({
      color: { type: "ordinal" as const, domain, map: { Email: "#aaaaaa" }, unknown: "#bbbbbb" },
    });
    const named = scales(["Email", "Search", "North", "South"]);
    expect(colorOf(FROM, { fields, scales: named })).toBe("#bbbbbb");
    expect(colorOf(TO, { fields, scales: named })).toBe("#bbbbbb");
    const placed = scales(["Email", null]);
    expect(colorOf(FROM, { fields, scales: placed })).toBe(colorOf(TO, { fields, scales: placed }));
  });

  it("draw a row missing both ends as a flow between the two missing nodes", () => {
    const t = rows({
      from: category(["a", null, null]),
      to: category(["b", null, "b"]),
      count: [1, 2, 3],
    });
    const { model } = build({ fields: ENDS, marks: [flows(t)] });
    expect(itemsOf(model)).toContainEqual([
      '["flows",{"missing":"from"},{"missing":"to"}]',
      "(empty) → (empty): 2",
    ]);
    expect(itemsOf(model)).toContainEqual([FROM, "(empty): 5 out"]);
    expect(itemsOf(model)).toContainEqual([TO, "(empty): 2 in"]);
    expect(model.omissions()).toEqual([{ mark: "flows", omissions: [] }]);
  });

  it("keep real names written like a missing category apart from it", () => {
    const t = rows({
      from: category(["(empty)", "null", '{"missing":"from"}', null]),
      to: category(["x", "x", "x", "x"]),
      count: [1, 2, 3, 4],
    });
    const { model } = build({ fields: ENDS, marks: [flows(t)] });
    expect(itemsOf(model).slice(0, 5)).toEqual([
      ['["flows","(empty)"]', "(empty): 1 out"],
      ['["flows","null"]', "null: 2 out"],
      ['["flows","{\\"missing\\":\\"from\\"}"]', '{"missing":"from"}: 3 out'],
      [FROM, "(empty): 4 out"],
      ['["flows","x"]', "x: 10 in"],
    ]);
  });
});

describe("networks", () => {
  const links = () =>
    table({ from: category(["a", "b", "c", "a"]), to: category(["b", "c", "d", "e"]) });
  const nodes = () =>
    table({ id: category(["a", "b", "c", "d"]), kind: category(["x", null, "null", null]) });
  const keep = [
    { match: "kind", includeMissingCategory: true, missing: { text: "(none)", color: "#888888" } },
  ];
  const network = () =>
    graph(links(), {
      id: "n",
      source: "from",
      target: "to",
      nodes: nodes(),
      node: "id",
      color: "kind",
      layout: "circular",
    });

  it("give nodes whose row misses the color field a group, last, keyed null", () => {
    const { model } = build({ fields: keep, marks: [network()] });
    expect(model.legendEntries().map((e) => [e.key, e.label, e.color])).toEqual([
      ['{"field":"kind","value":"x"}', "x", expect.any(String)],
      ['{"field":"kind","value":"null"}', "null", expect.any(String)],
      ['{"field":"kind","value":null}', "(none)", "#888888"],
    ]);
    const read = Object.fromEntries(itemsOf(model));
    expect(read['["n","b"]']).toContain("kind (none)");
    expect(read['["n","c"]']).toContain("kind null");
    // A node only links name has no row, nor a group.
    expect(read['["n","e"]']).not.toContain("kind");
    expect(model.omissions()).toEqual([{ mark: "n", omissions: [], unreported: true }]);
  });
});

describe("treemaps and sunbursts", () => {
  const sales = () =>
    table({
      region: category(["EU", "EU", null, null, "Asia", "EU"]),
      country: category(["FR", null, "Peru", null, "JP", "null"]),
      revenue: [10, 20, 30, 5, 40, 1],
    });
  const keep = [
    { match: { field: ["region", "country"] }, includeMissingCategory: true, missing: "(none)" },
  ];

  for (const [name, make] of [
    ["treemaps", treemap],
    ["sunbursts", sunburst],
  ] as const) {
    it(`${name}: give rows missing a level's value a node there, their path beneath it`, () => {
      const { model } = build({
        fields: keep,
        marks: [make(sales(), { id: "t", path: ["region", "country"], value: "revenue" })],
      });
      const keys = itemsOf(model).map(([key]) => key);
      expect(keys).toEqual(
        expect.arrayContaining([
          '["t","EU",null]',
          '["t","EU","null"]',
          '["t",null]',
          '["t",null,"Peru"]',
          '["t",null,null]',
        ]),
      );
      expect(keys).toHaveLength(9);
      expect(itemsOf(model).find(([key]) => key === '["t",null,"Peru"]')![1]).toMatch(
        /^\(none\) \/ Peru: 30/,
      );
      // Groups by value, largest first: the missing value's too.
      expect(entriesOf(model)).toEqual([
        ['{"field":"region","value":"Asia"}', "Asia"],
        ['{"field":"region","value":null}', "(none)"],
        ['{"field":"region","value":"EU"}', "EU"],
      ]);
      expect(model.omissions()).toEqual([{ mark: "t", omissions: [] }]);
    });
  }

  it("drill into the missing value's node, select a node beneath it, and name the path", () => {
    const t = sales() as unknown as Table;
    const { model } = build({
      fields: keep,
      interaction: { zoom: true },
      marks: [treemap(t, { id: "t", path: ["region", "country"], value: "revenue" })],
    });
    const drilled = model.items!.setDrillRoot([null]);
    expect(drilled).toMatchObject({
      key: '["t",null]',
      path: [{ key: '["t",null]', label: "(none)" }],
    });
    model.scene(estimateText);
    expect(itemsOf(model).map(([key]) => key)).toEqual(['["t",null,"Peru"]', '["t",null,null]']);
    const result = model.items!.result()!;
    expect(Array.from(result.rowsOf!('["t",null,"Peru"]', t)!)).toEqual([2]);
    expect(Array.from(result.rowsOf!('["t",null]', t)!)).toEqual([2, 3]);
    expect(model.items!.setDrillRoot(["EU", null])).toMatchObject({ key: '["t","EU",null]' });
  });
});

describe("map points", () => {
  const cities = () =>
    table({
      lat: [44.4, 45.8, 42.4, 43.9],
      lon: [20.5, 15.9, 19.3, 18.4],
      city: category(["Belgrade", null, "Podgorica", "null"]),
      name: category(["a", "b", "c", "d"]),
    });
  const keep = [
    {
      match: "city",
      includeMissingCategory: true,
      missing: { text: "(empty)", color: "#888888" },
    },
  ];
  const points = () =>
    geopoint(cities(), {
      id: "m",
      latitude: "lat",
      longitude: "lon",
      series: "city",
      labelField: "name",
    });
  /** Two regions under the points, a map projected with shapes. */
  const regions = () =>
    geoshape(
      fromGeoJSON({
        type: "FeatureCollection",
        features: [10, 18].map((x) => ({
          type: "Feature" as const,
          properties: { name: `R${x}` },
          geometry: {
            type: "Polygon" as const,
            coordinates: [
              [
                [x, 40],
                [x + 8, 40],
                [x + 8, 48],
                [x, 48],
                [x, 40],
              ],
            ],
          },
        })),
      }),
      { id: "shapes" },
    );
  const MISSING = '{"field":"city","value":null}';

  it.each([
    ["alone", () => [points()]],
    ["in a map with shapes", () => [regions(), points()]],
  ] as const)("%s: give rows missing the series field a series, last, keyed null", (_, marks) => {
    const { model } = build({ fields: keep, projection: "equirectangular", marks: marks() });
    expect(model.legendEntries().map((e) => [e.key, e.label, e.color])).toEqual([
      ['{"field":"city","value":"Belgrade"}', "Belgrade", expect.any(String)],
      ['{"field":"city","value":"Podgorica"}', "Podgorica", expect.any(String)],
      ['{"field":"city","value":"null"}', "null", expect.any(String)],
      [MISSING, "(empty)", "#888888"],
    ]);
    // The point is drawn, read from the keyboard, and colored as its entry.
    const read = itemsOf(model).filter(([key]) => key.startsWith('["m"'));
    expect(read.map(([key]) => key)).toEqual(['["m",0]', '["m",1]', '["m",2]', '["m",3]']);
    expect(model.inspectItem('["m",1]')!.points[0]).toMatchObject({ label: "b", color: "#888888" });
    expect(model.omissions().find(({ mark }) => mark === "m")).toEqual({
      mark: "m",
      omissions: [],
    });
    const svg = renderToSVG({
      width: 480,
      height: 300,
      fields: keep,
      legend: true,
      projection: "equirectangular",
      marks: marks(),
    });
    expect(svg).toContain(">(empty)<");
    expect(desc(svg)).toContain("4 points on the map.");
    expect(desc(svg)).not.toContain("Not drawn");
  });
});

describe("legends' targets naming the missing value", () => {
  const rows = () =>
    table({
      t: [0, 1, 2, 3, 4],
      v: [1, 2, 3, 4, 5],
      g: category(["a", null, "null", null, "a"]),
      n: [1, Number.NaN, 3, Number.NaN, 5],
    });
  /** The legend's own entries, without the marks' (named "v"). */
  const legendOf = (scene: Scene) =>
    guidesOf(scene, "legend").flatMap((g) => g.entries.filter(({ label }) => label !== "v"));
  const pointsOf = (model: ChartModel) =>
    model
      .scene(estimateText)
      .panels[0]!.marks.filter((m): m is PointGeometry => m.kind === "point")
      .reduce((sum, g) => sum + g.count, 0);

  it('hide the rows missing a category\'s value, apart from the category "null"', () => {
    const { model, scene } = build({
      marks: [point(rows(), { id: "p", x: "t", y: "v" })],
      legend: {
        entries: [
          { key: "none", label: "No group", targets: [{ mark: "p", field: "g", values: [null] }] },
          { key: "null", label: '"null"', targets: [{ mark: "p", field: "g", values: ["null"] }] },
        ],
      },
    });
    const [none, named] = legendOf(scene);
    expect(none!.targets).toEqual(['{"mark":"p","field":"g","equals":null}']);
    expect(pointsOf(model)).toBe(5);
    model.hidden.add(none!.targets![0]!);
    expect(pointsOf(model)).toBe(3);
    const after = legendOf(model.scene(estimateText));
    expect(after.map(({ hidden }) => hidden)).toEqual([true, false]);
    model.hidden.add(named!.targets![0]!);
    expect(pointsOf(model)).toBe(2);
    // Showing one leaves the other hidden.
    model.hidden.delete(none!.targets![0]!);
    expect(pointsOf(model)).toBe(4);
    expect(legendOf(model.scene(estimateText)).map(({ hidden }) => hidden)).toEqual([false, true]);
  });
});

describe("one mark in charts that keep the missing category and charts that do not", () => {
  const rows = () =>
    table({
      g: category(["a", null, "b", null, "a", "b"]),
      h: category(["x", "y", null, "x", "y", null]),
      k: category(["p", "q", "r", null, "p", "q"]),
      v: [1, 2, 3, 4, 5, 6],
    });
  const keep = [{ match: { field: ["g", "h", "k"] }, includeMissingCategory: true }];
  /** What a chart draws of the mark, drawn again: its series, or its items' keys. */
  const drawn = (model: ChartModel) => {
    model.relayout();
    model.scene(estimateText);
    return model.layout
      ? itemsOf(model).map(([key]) => key)
      : model.series().map((s) => [s.key, s.length]);
  };

  for (const [name, make] of [
    ["histogram", (t: Table) => histogram(t, { x: "v", series: "g", bins: [0, 3.5, 7] })],
    ["box plot", (t: Table) => boxplot(t, { x: "g", y: "v", series: "h" })],
    ["radar", (t: Table) => radar(t, { category: "k", value: "v", series: "g" })],
    ["Sankey diagram", (t: Table) => sankey(t, { source: "g", target: "h" })],
    ["treemap", (t: Table) => treemap(t, { path: ["g", "h"] })],
  ] as const) {
    it(`draws a ${name} by each chart's rules, drawn in turn`, () => {
      const mark = make(rows() as unknown as Table);
      const kept = build({ fields: keep, marks: [mark] }).model;
      const plain = build({ marks: [mark] }).model;
      const first = [drawn(kept), drawn(plain)];
      expect(first[0]).not.toEqual(first[1]);
      for (let turn = 0; turn < 2; turn++) {
        expect(drawn(kept)).toEqual(first[0]);
        expect(drawn(plain)).toEqual(first[1]);
      }
    });
  }
});
