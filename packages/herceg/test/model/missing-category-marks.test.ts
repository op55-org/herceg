// A missing category in the marks that group rows their own way: a
// histogram's series, a box plot's, violin's, or boxen plot's band and
// series, a radar's spoke and polygon, a Sankey node of each end's field, a network's node
// group, a tree's node at the level missing its value, a map's points
// split by series, and legends' row targets naming the missing value. Each keys it by null, never its text,
// apart from a real category written like it.
import { describe, expect, it, vi } from "vitest";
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
import { point3d } from "../../src/marks/point3d.ts";
import { radar } from "../../src/marks/radar.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { rowOf } from "../../src/marks/series.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { guidesOf, type PointGeometry, type Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";
import { readKeys } from "../helpers/keyboard.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { panelSeries } from "../helpers/scales.ts";

checkOmissionParity();

const KEEP = [{ match: "g", includeMissingCategory: true, missing: "(none)" }];
const SHOWN = [{ match: "g", missing: "(none)" }];

function build(config: ChartConfig, width = 480, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const desc = (svg: string) => svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? "";

/** Each series the chart draws: its key, label, and how many positions it has. */
const seriesOf = (model: ChartModel) => model.series().map((s) => [s.key, s.label, s.length]);
const entriesOf = (model: ChartModel) => model.legendEntries().map((e) => [e.key, e.label]);

/** A layout mark's items, as the keyboard steps through them: each key and what it reads. */
function itemsOf(model: ChartModel, panel?: string): [string, string][] {
  const read: [string, string][] = [];
  for (
    let key = model.stepItem(undefined, 1, panel);
    key !== undefined && read.every(([known]) => known !== key);
    key = model.stepItem(key, 1, panel)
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

  it("without the setting, leave those rows out", () => {
    const { model } = build({
      fields: SHOWN,
      marks: [histogram(rows(), { id: "h", x: "v", series: "g", bins: [0, 3.5, 7] })],
    });
    expect(model.series().map((s) => s.key)).toEqual([
      '["h","a"]',
      '["h","null"]',
      '["h","(none)"]',
    ]);
  });

  it('read each bin\'s rows by its series, the missing one apart from "null"', () => {
    const { model } = build({
      fields: KEEP,
      marks: [histogram(rows(), { id: "h", x: "v", series: "g", bins: [0, 3.5, 7], weight: "w" })],
    });
    const mark = model.config.marks[0] as Mark;
    const rowsIn = (key: string, bin: number) => {
      const s = model.series().find((s) => s.key === key)!;
      const has = mark.summarized!(s, bin);
      return [0, 1, 2, 3, 4, 5].filter(has);
    };
    expect(rowsIn('["h",null]', 0)).toEqual([1]);
    expect(rowsIn('["h",null]', 1)).toEqual([4]);
    expect(rowsIn('["h","null"]', 0)).toEqual([2]);
    // Weighted: the missing series' bins hold its rows' weights.
    expect(Array.from(model.series().at(-1)!.values)).toEqual([2, 16]);
    expect(mark.groupsOf!('["h",null,[0,3.5]]')).toContainEqual({ field: "g", value: null });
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

  it("place rows missing the category in a band null in the axis' order reserves", () => {
    const { model } = build({
      x: { domain: [null, "A", "B"] },
      marks: [boxplot(rows(), { x: "g", y: "v" })],
    });
    expect(model.panels()[0]!.x.categories).toEqual([null, "A", "B", "(none)"]);
    expect(model.series()[0]!.length).toBe(4);
  });

  it("keep one box per precomputed row, those missing the category in its band", () => {
    const t = table({
      g: category(["A", null, "A"]),
      lo: [0, 1, 2],
      q1: [1, 2, 3],
      mid: [2, 3, 4],
      q3: [3, 4, 5],
      hi: [4, 5, 6],
    });
    const { model } = build({
      fields: KEEP,
      marks: [boxplot(t, { x: "g", low: "lo", q1: "q1", median: "mid", q3: "q3", high: "hi" })],
    });
    expect(model.panels()[0]!.x.categories).toEqual(["A", null]);
    const [s] = model.series();
    expect(Array.from({ length: s!.length }, (_, k) => [s!.x[k], s!.values[k]])).toEqual([
      [0, 2],
      [0, 4],
      [1, 3],
    ]);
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

  it("put the missing series after the others where it has values in an earlier category", () => {
    const t = table({
      g: category(["A", "A", "B", "B"]),
      s: category([null, null, "x", "x"]),
      v: [1, 2, 3, 4],
    });
    const fields = [{ match: "s", includeMissingCategory: true }];
    const { model } = build({
      fields,
      marks: [violin(t, { id: "v", x: "g", y: "v", series: "s", split: true })],
    });
    expect(model.series().map((s) => s.key)).toEqual(['["v","x"]', '["v",null]']);
    const mark = model.config.marks[0] as unknown as {
      placement(s: unknown, frame: unknown): { half?: { side: number } };
    };
    const frame = model.inspectorOf(model.panels()[0]!.key)!.frame;
    expect(model.series().map((s) => mark.placement(s, frame).half?.side)).toEqual([-1, 1]);
    // Facet panels list the series in the same order.
    const faceted = build({
      fields,
      facet: facet("g"),
      marks: [boxplot(t, { id: "b", x: "g", y: "v", series: "s" })],
    }).model;
    expect(
      faceted.panels().map((p) => panelSeries(faceted, p.key).map((s) => [s.key, s.length])),
    ).toEqual([
      [
        ['["b","x"]', 0],
        ['["b",null]', 1],
      ],
      [
        ['["b","x"]', 1],
        ['["b",null]', 0],
      ],
    ]);
  });

  it("describe the missing category's shape by the missing text", () => {
    const t = table({ g: category(["A", "A", null, null]), v: [1, 2, 8, 9] });
    const svg = renderToSVG({
      width: 480,
      height: 300,
      fields: KEEP,
      marks: [boxplot(t, { x: "g", y: "v" })],
    });
    expect(desc(svg)).toContain("v: 2 boxes, medians from 1.5 (A) to 8.5 ((none)).");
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

  it("without the setting, leave those rows out and count them", () => {
    const { model } = build({
      fields: [{ match: { field: ["k", "g"] }, missing: "(none)" }],
      marks: [radar(long(), { id: "r", category: "k", value: "v", series: "g" })],
    });
    expect(items(model).map(([key]) => key)).toEqual([
      '["r","a","speed"]',
      '["r","a","power"]',
      '["r","a","null"]',
    ]);
    expect(model.omissions()).toEqual([
      {
        mark: "r",
        omissions: [
          // A row missing both counts once, by its series.
          { reason: "missing-category", unit: "row", count: 4, field: "g" },
          { reason: "missing-category", unit: "row", count: 1, field: "k" },
        ],
      },
    ]);
  });

  it("hide the missing category's polygon by its legend entry", () => {
    const { model } = build({
      fields,
      marks: [radar(long(), { id: "r", category: "k", value: "v", series: "g" })],
    });
    model.hidden.add('{"field":"g","value":null}');
    model.scene(estimateText);
    expect(items(model).map(([key]) => key)).toEqual([
      '["r","a","speed"]',
      '["r","a","power"]',
      '["r","a","null"]',
      '["r","a",null]',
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

  it("draw 100 named spokes and the missing one, past which named spokes are too many", () => {
    const named = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
    const draw = (names: string[]) =>
      build({
        fields: [{ match: "k", includeMissingCategory: true }],
        marks: [
          radar(table({ k: category([...names, null]), v: [...names.map((_, i) => i), 1] }), {
            id: "r",
            category: "k",
            value: "v",
          }),
        ],
      }).model;
    const model = draw(named(100));
    expect(items(model)).toHaveLength(101);
    expect(model.omissions()).toEqual([{ mark: "r", omissions: [] }]);
    expect(() => draw(named(101))).toThrow(
      "radar category: expected 3 to 100 spokes; received 101",
    );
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

  it("keep one field's missing category alone, counting rows missing the other", () => {
    const { model } = build({ fields: [ENDS[0]!], marks: [flows(novi())] });
    expect(itemsOf(model).map(([key]) => key)).toEqual([
      '["flows","Email"]',
      FROM,
      '["flows","North"]',
      '["flows","South"]',
      '["flows","Email","North"]',
      '["flows",{"missing":"from"},"South"]',
    ]);
    expect(model.omissions()).toEqual([
      {
        mark: "flows",
        omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "to" }],
      },
    ]);
  });

  it("without the setting, leave rows missing a name out and count them", () => {
    const { model } = build({ marks: [flows(novi())] });
    expect(itemsOf(model).map(([key]) => key)).toEqual([
      '["flows","Email"]',
      '["flows","North"]',
      '["flows","Email","North"]',
    ]);
    expect(model.omissions()).toEqual([
      {
        mark: "flows",
        omissions: [
          { reason: "missing-category", unit: "row", count: 1, field: "from" },
          { reason: "missing-category", unit: "row", count: 1, field: "to" },
        ],
      },
    ]);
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

  it("give one field as both ends one missing node, whose rows flow to themselves", () => {
    const t = rows({ stage: category(["a", null, "b"]), count: [1, 2, 3] });
    const options = {
      width: 480,
      height: 240,
      fields: [{ match: "stage", includeMissingCategory: true }],
      marks: [sankey(t, { id: "flows", source: "stage", target: "stage", value: "count" })],
    };
    const { items, reports } = renderToSVG(options, { report: "items" });
    // Every row is a self-link, the missing one too: two missing nodes would draw a flow.
    expect(items).toEqual([]);
    expect(reports[0]!.marks[0]!.omissions).toEqual([
      { reason: "cycle", unit: "flow", count: 3, sourceRows: 3 },
    ]);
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

  it("join a name in both fields into one node, and count real cycles", () => {
    const t = rows({
      from: category(["a", "b", null, "c", "b"]),
      to: category(["b", "c", "b", "b", null]),
      count: [1, 2, 3, 4, 5],
    });
    const { model } = build({ fields: ENDS, marks: [flows(t)] });
    const read = itemsOf(model);
    // b receives from a and the missing source, and sends to c and the missing target.
    expect(read).toContainEqual(['["flows","b"]', "b: 4 in, 7 out"]);
    expect(read).toContainEqual([TO, "(empty): 5 in"]);
    // c to b closes a cycle with b to c.
    expect(model.omissions()).toEqual([
      { mark: "flows", omissions: [{ reason: "cycle", unit: "flow", count: 1, sourceRows: 1 }] },
    ]);
  });

  it("sum repeated flows into one link, and follow rows appended", () => {
    const t = rows({
      from: category([null, "a", null]),
      to: category(["b", "b", "b"]),
      count: [1, 2, 3],
    });
    const { model } = build({ fields: ENDS, marks: [flows(t)] });
    const link = '["flows",{"missing":"from"},"b"]';
    expect(itemsOf(model)).toContainEqual([link, "(empty) → b: 4"]);
    expect(Array.from(model.items!.result()!.rowsOf!(link, t)!)).toEqual([0, 2]);
    t.append({ from: [null, "a"], to: [null, null], count: [5, 6] });
    model.scene(estimateText);
    const read = itemsOf(model);
    expect(read).toContainEqual([link, "(empty) → b: 4"]);
    expect(read).toContainEqual([
      '["flows",{"missing":"from"},{"missing":"to"}]',
      "(empty) → (empty): 5",
    ]);
    expect(read).toContainEqual([TO, "(empty): 11 in"]);
    expect(Array.from(model.items!.result()!.rowsOf!(TO, t)!)).toEqual([3, 4]);
  });

  it("give each facet panel the missing nodes of its own rows", () => {
    const t = rows({
      region: ["N", "N", "S", "S"],
      from: category([null, "a", "a", "a"]),
      to: category(["b", null, "b", "c"]),
      count: [1, 2, 3, 4],
    });
    const { model } = build({ fields: ENDS, marks: [flows(t)], facet: facet("region") });
    expect(itemsOf(model, "N").map(([key]) => key)).toEqual([
      FROM,
      '["flows","a"]',
      '["flows","b"]',
      TO,
      '["flows",{"missing":"from"},"b"]',
      '["flows","a",{"missing":"to"}]',
    ]);
    expect(itemsOf(model, "S").map(([key]) => key)).not.toContain(FROM);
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

  it("hide the group's nodes by its entry, a node only links name staying", () => {
    const { model } = build({ fields: keep, marks: [network()] });
    model.hidden.add('{"field":"kind","value":null}');
    model.scene(estimateText);
    const keys = itemsOf(model).map(([key]) => key);
    expect(keys).not.toContain('["n","b"]');
    expect(keys).not.toContain('["n","d"]');
    expect(keys).toContain('["n","e"]');
    expect(keys).toContain('["n","c"]');
  });

  it.each([
    [null, ['["n","b"]', '["n","d"]']],
    ["x", ['["n","a"]']],
  ] as const)("hide and restore group %s through a legend target after redraw", (value, gone) => {
    for (const hiding of ["target", "identity", "mark"] as const) {
      const { model } = build({
        fields: keep,
        marks: [network()],
        legend: {
          entries: [
            { key: "k", label: "k", targets: [{ mark: "n", field: "kind", values: [value] }] },
          ],
        },
      });
      const entry = () =>
        guidesOf(model.scene(estimateText), "legend")
          .flatMap((g) => g.entries)
          .find(({ key }) => key === "k")!;
      expect(entry().targets).toEqual([JSON.stringify({ mark: "n", group: value })]);
      const before = itemsOf(model).map(([key]) => key);
      const target = entry().targets![0]!;
      model.hidden.add(
        hiding === "mark"
          ? '{"mark":"n"}'
          : hiding === "identity"
            ? model.hidden.groups.get(target)!
            : target,
      );
      const hidden = entry();
      expect(hidden.hidden, hiding).toBe(true);
      const keys = itemsOf(model).map(([key]) => key);
      for (const key of gone) expect(keys).not.toContain(key);
      if (hiding !== "mark") expect(keys).toContain('["n","c"]');
      // The second click uses the state and keys of the redrawn entry, as the DOM does.
      const show = !!(hidden.hidden || hidden.mixed);
      const stored = new Set([...model.hidden].map((key) => model.hidden.groups.get(key) ?? key));
      for (const key of (show && hidden.shows) || hidden.targets!) {
        const identity = model.hidden.groups.get(key) ?? key;
        if (show) stored.delete(identity);
        else stored.add(identity);
      }
      model.hidden.clear();
      for (const key of stored) model.hidden.add(key);
      expect(entry().hidden, hiding).toBe(false);
      expect(
        itemsOf(model).map(([key]) => key),
        hiding,
      ).toEqual(before);
    }
  });

  it("name 3D points' series as they key them, from a legend entry's targets", () => {
    const t = table({
      x: [0, 1, 2],
      y: [0, 1, 2],
      z: [0, 1, 2],
      s: category(["p", null, "q"]),
    });
    const { scene } = build({
      fields: [{ match: "s", includeMissingCategory: true }],
      marks: [point3d(t, { id: "d", x: "x", y: "y", z: "z", series: "s" })],
      legend: {
        entries: [
          { key: "k", label: "k", targets: [{ mark: "d", field: "s", values: ["p", null] }] },
        ],
      },
    });
    const entry = guidesOf(scene, "legend")
      .flatMap((g) => g.entries)
      .find(({ key }) => key === "k")!;
    expect(entry.targets).toEqual(['{"mark":"d","series":"p"}', '{"mark":"d","series":null}']);
  });

  it("group a node by its last row, with no missing group where that row has a value", () => {
    const { model } = build({
      fields: keep,
      marks: [
        graph(table({ from: category(["a"]), to: category(["b"]) }), {
          id: "n",
          source: "from",
          target: "to",
          nodes: table({ id: category(["a", "a", "b"]), kind: category([null, "x", "x"]) }),
          node: "id",
          color: "kind",
        }),
      ],
    });
    expect(model.legendEntries().map((e) => e.key)).toEqual(['{"field":"kind","value":"x"}']);
  });

  it("without the setting, leave those nodes ungrouped", () => {
    const { model } = build({ fields: [{ match: "kind", missing: "(none)" }], marks: [network()] });
    expect(model.legendEntries().map((e) => e.key)).toEqual([
      '{"field":"kind","value":"x"}',
      '{"field":"kind","value":"null"}',
    ]);
    expect(Object.fromEntries(itemsOf(model))['["n","b"]']).not.toContain("kind");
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

  it("without the setting, end rows' paths above a missing value", () => {
    const { model } = build({
      fields: [{ match: { field: ["region", "country"] }, missing: "(none)" }],
      marks: [treemap(sales(), { id: "t", path: ["region", "country"], value: "revenue" })],
    });
    const keys = itemsOf(model).map(([key]) => key);
    expect(keys.some((key) => JSON.parse(key).includes(null))).toBe(false);
    expect(entriesOf(model).map(([key]) => key)).toEqual([
      '{"field":"region","value":"Asia"}',
      '{"field":"region","value":"EU"}',
    ]);
  });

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

  it("start drilled into a path through the missing value, given in a spec", () => {
    const spec = {
      data: {
        d: {
          columns: {
            region: ["EU", "EU", null],
            country: [null, "FR", "Peru"],
            revenue: [1, 5, 3],
          },
        },
      },
      fields: [
        {
          match: { field: ["region", "country"] },
          includeMissingCategory: true,
          missing: "(none)",
        },
      ],
      marks: [
        { type: "treemap", id: "t", data: "d", path: ["region", "country"], value: "revenue" },
      ],
      drillRoot: [null],
    };
    const svg = renderToSVG({ ...loadSpec(spec as never).config, width: 480, height: 300 });
    expect(svg).toContain("Peru");
    expect(svg).not.toContain("FR");
    expect(() => loadSpec({ ...spec, drillRoot: ["EU", 1] } as never)).toThrow(
      "drillRoot[1]: expected a string or null; received 1",
    );
  });

  it("hide the missing value's color group across its branches", () => {
    const t = table({
      region: category(["EU", "EU", "Asia"]),
      country: category([null, "FR", null]),
      revenue: [1, 5, 3],
    });
    const { model } = build({
      fields: [{ match: "country", includeMissingCategory: true }],
      marks: [
        treemap(t, { id: "t", path: ["region", "country"], value: "revenue", color: "country" }),
      ],
    });
    expect(entriesOf(model).map(([key]) => key)).toEqual([
      '{"field":"country","value":"FR"}',
      '{"field":"country","value":null}',
    ]);
    model.hidden.add('{"field":"country","value":null}');
    model.scene(estimateText);
    expect(itemsOf(model).map(([key]) => key)).toEqual(['["t","EU"]', '["t","EU","FR"]']);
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

  it("without the setting, leave those rows out and count them", () => {
    const fields = [{ match: "city", missing: "(empty)" }];
    const { model } = build({ fields, marks: [points()] });
    expect(model.legendEntries().map((e) => e.key)).not.toContain(MISSING);
    expect(itemsOf(model).map(([key]) => key)).not.toContain('["m",1]');
    expect(model.omissions()).toEqual([
      {
        mark: "m",
        omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "city" }],
      },
    ]);
    const svg = renderToSVG({ width: 480, height: 300, fields, legend: true, marks: [points()] });
    expect(svg).not.toContain(">(empty)<");
    expect(desc(svg)).toContain("3 points on the map. Not drawn: 1 row missing city.");
  });

  it('hide the missing series by its legend entry, apart from the series "null"', () => {
    const { model } = build({ fields: keep, marks: [points()] });
    model.hidden.add(MISSING);
    model.scene(estimateText);
    expect(itemsOf(model).map(([key]) => key)).toEqual(['["m",0]', '["m",2]', '["m",3]']);
    // Hidden by the legend is a choice, not an omission.
    expect(model.omissions()).toEqual([{ mark: "m", omissions: [] }]);
  });

  it("count a hidden missing series' rows in no facet panel as hidden, not left out", () => {
    const t = table({
      lat: [44.4, 45.8, 42.4],
      lon: [20.5, 15.9, 19.3],
      city: category(["Belgrade", null, null]),
      zone: category(["a", "a", null]),
    });
    const config = (fields: ChartConfig["fields"]) => ({
      fields,
      facet: facet("zone"),
      marks: [geopoint(t, { id: "m", latitude: "lat", longitude: "lon", series: "city" })],
    });
    // The row in no panel, of the missing series, counts by its facet value.
    const shown = build(config(keep)).model;
    expect(shown.omissions()).toEqual([
      {
        mark: "m",
        omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "zone" }],
      },
    ]);
    const { model } = build(config(keep));
    model.hidden.add(MISSING);
    model.scene(estimateText);
    expect(model.omissions()).toEqual([{ mark: "m", omissions: [] }]);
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

  it("read hidden rows' categories a row at a time, not a dictionary's worth per series", () => {
    const n = 2000;
    const many = table({
      t: Float64Array.from({ length: n }, (_, i) => i),
      g: category(Array.from({ length: n }, (_, i) => `k${i}`)),
      s: category(Array.from({ length: n }, (_, i) => `s${i % 20}`)),
    });
    const { model } = build({
      marks: [point(many, { id: "p", x: "t", y: "t", series: "s" })],
      legend: {
        entries: [{ key: "k", label: "k0", targets: [{ mark: "p", field: "g", values: ["k0"] }] }],
      },
    });
    model.hidden.add('{"mark":"p","field":"g","equals":"k0"}');
    // Elements of the field's dictionary read while the scene is drawn.
    let reads = 0;
    const tabled = many as unknown as Record<string, unknown>;
    const categories = many.categories.bind(many);
    tabled.categories = (field: never) => {
      const found = categories(field);
      const dictionary = new Proxy(found.dictionary, {
        get(target, key) {
          if (typeof key === "string" && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key, target);
        },
      });
      return field === "g" ? { ...found, dictionary } : found;
    };
    expect(pointsOf(model)).toBe(n - 1);
    delete tabled.categories;
    expect(reads).toBeLessThanOrEqual(2 * n);
  });

  it('hide the rows missing a number by null, as "null" does', () => {
    for (const value of [null, "null"]) {
      const { model } = build({
        marks: [point(rows(), { id: "p", x: "t", y: "v" })],
        legend: {
          entries: [
            { key: "k", label: "No n", targets: [{ mark: "p", field: "n", values: [value] }] },
          ],
        },
      });
      model.hidden.add(JSON.stringify({ mark: "p", field: "n", equals: value }));
      expect(pointsOf(model)).toBe(3);
      expect(legendOf(model.scene(estimateText))[0]!.hidden).toBe(true);
    }
  });

  it("name the missing category's series of a series field, and a scale's", () => {
    const { scene } = build({
      fields: KEEP,
      scales: { color: { type: "ordinal", domain: ["a", "null", null] } },
      marks: [
        point(rows(), {
          id: "p",
          x: "t",
          y: "v",
          series: "g",
          encode: { color: { field: "g", scale: "color" } },
        }),
      ],
      legend: {
        include: [],
        entries: [
          { key: "s", label: "Series", targets: [{ mark: "p", field: "g", values: [null] }] },
          { key: "c", label: "Scale", targets: [{ scale: "color", values: [null] }] },
        ],
      },
    });
    const [series, scale] = legendOf(scene);
    expect(series!.targets).toEqual(['["p",null]']);
    expect(scale!.targets).toContain('{"scale":"color","value":null}');
  });

  it("refuse values that are neither text nor null, in the spec", () => {
    expect(() =>
      loadSpec({
        data: { d: { columns: { t: [0], g: ["a"] } } },
        marks: [{ type: "point", id: "p", data: "d", x: "t", y: "t" }],
        legend: {
          entries: [{ key: "k", label: "k", targets: [{ mark: "p", field: "g", values: [1] }] }],
        },
      } as never),
    ).toThrow("legend.entries[0].targets[0].values[0]: expected a string or null; received 1");
  });
});

describe("reading a missing category's shapes and items", () => {
  it("read a box plot's missing band by the missing text, from the keyboard", () => {
    const t = table({ g: category(["A", "A", null, null]), v: [1, 2, 8, 9] });
    const { model } = build({ fields: KEEP, marks: [boxplot(t, { x: "g", y: "v" })] });
    const read = readKeys(model, ["ArrowRight", "ArrowRight"]);
    expect(read[1]).toMatch(/^\(none\)\. v: median 8\.5/);
  });

  it("name a tree node's path with null in its inspection's names", () => {
    const t = table({ region: category([null, "EU"]), revenue: [1, 2] });
    const { model } = build({
      fields: [{ match: "region", includeMissingCategory: true }],
      marks: [treemap(t, { id: "t", path: ["region"], value: "revenue" })],
    });
    expect(model.inspectItem('["t",null]')!.points[0]!.names).toEqual([null]);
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

  it("draw a treemap by each of many charts' rules in turn, its trees made again as needed", () => {
    const t = table({
      a: category(["x", null]),
      b: category(["y", null]),
      c: category(["z", null]),
      v: [1, 2],
    });
    const mark = treemap(t, { id: "t", path: ["a", "b", "c"], value: "v" });
    const levels = ["a", "b", "c"];
    // Each of the eight policies of three levels: the missing nodes they keep.
    const draw = (bits: number) => {
      const keep = levels.filter((_, level) => bits & (1 << level));
      const fields = keep.length ? [{ match: { field: keep }, includeMissingCategory: true }] : [];
      const { model } = build({ fields, marks: [mark] });
      return itemsOf(model)
        .map(([key]) => key)
        .filter((key) => key.includes("null"));
    };
    const first = Array.from({ length: 8 }, (_, bits) => draw(bits));
    expect(first[0]).toEqual([]);
    expect(first[7]).toEqual(['["t",null]', '["t",null,null]', '["t",null,null,null]']);
    for (let bits = 7; bits >= 0; bits--) expect(draw(bits)).toEqual(first[bits]);
  });

  it("hold a sunburst's missing node's rows in the chart keeping it, after another chart draws", () => {
    const t = rows() as unknown as Table;
    const mark = sunburst(t, { id: "s", path: ["g", "h"] });
    const kept = build({ fields: keep, marks: [mark] }).model;
    const held = kept.items!.result()!;
    build({ marks: [mark] });
    expect(held.holdsRows!('["s",null]', t)).toBe(true);
    expect(held.holdsRows!('["s","b",null]', t)).toBe(true);
  });

  it("places a box plot drawn in every subplot by each subplot's order, summarized once each", () => {
    const mark = boxplot(rows(), { x: "g", y: "v", panel: "*" });
    // Summaries made of the mark's rows: one per subplot's rules, kept while they last.
    const summarized = vi.spyOn(
      mark as unknown as { summarizeRows(...args: unknown[]): unknown },
      "summarizeRows",
    );
    const { model } = build({
      x: { scope: "panel" },
      panels: panels([{ id: "p", x: { domain: [null, "a", "b"] } }, { id: "q" }]),
      marks: [mark],
    });
    expect(model.panels().map(({ x }) => x.categories)).toEqual([
      [null, "a", "b"],
      ["a", "b"],
    ]);
    const made = summarized.mock.calls.length;
    expect(made).toBe(2);
    for (let redraw = 0; redraw < 3; redraw++) {
      model.relayout();
      model.scene(estimateText);
    }
    expect(summarized.mock.calls.length).toBe(made);
  });
});
