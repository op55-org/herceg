// A pair of a value field and a series value has a name of its own
// (`pairNames`), parts that order and join its two (`{ seriesPart }`), and
// is keyed by its parts wherever a scale, a legend, or the hidden keys name
// it: never by the text its name writes (Novi's requests 30 and 31).
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type AxisInspection, type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { guidesOf } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { readKeys } from "../helpers/keyboard.ts";

function build(config: ChartConfig) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(480, 300, 1);
  return { model, scene: model.scene(estimateText) };
}

/** Novi's table: two teams, two regions, revenue and cost. */
const sales = () =>
  table({
    team: category(["A", "B"]),
    region: category(["North", "South"]),
    revenue: [1, 2],
    cost: [3, 4],
  });

const fields = [
  { match: "revenue", label: "Revenue" },
  { match: "cost", label: "Cost" },
];

const southCost = { field: "cost", value: "South" } as const;

/** The texts of an SVG's `<text>` elements. */
const texts = (svg: string) =>
  [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));

describe("a pair's name", () => {
  it("is its own where given, and its parts' as the label orders and joins them (Novi's case 30)", () => {
    for (const make of [bar, line, area]) {
      const { model } = build({
        fields,
        marks: [
          make(sales(), {
            id: "money",
            x: "team",
            y: ["revenue", "cost"],
            series: "region",
            pairNames: [{ ...southCost, name: "Southern costs" }],
            label: [{ seriesPart: "series" }, ": ", { seriesPart: "field" }],
          }),
        ],
      });
      const names = ["North: Revenue", "South: Revenue", "North: Cost", "Southern costs"];
      expect(model.series().map((s) => s.label)).toEqual(names);
      expect(model.legendEntries().map((e) => e.label)).toEqual(names);
      expect(describeChart(model)).toContain("Southern costs: 1 point");
      // The tooltip and the keyboard read the name, at South's team.
      model.writers = tooltipWriters;
      model.scene(estimateText);
      const at = model.inspect(model.panels()[0]!.x.map(1), 150) as AxisInspection;
      expect(at.points.map((p) => p.label)).toContain("Southern costs");
      // The keyboard's stop at the fourth series reads its one point.
      expect(readKeys(model, ["ArrowRight"], "", 3)).toEqual([
        "B. South: Revenue: 2. Southern costs: 4",
      ]);
    }
  });

  it("reaches a static chart's legend and description alone, without displays or parts", () => {
    const svg = renderToSVG({
      width: 480,
      height: 300,
      marks: [
        bar(sales(), {
          x: "team",
          y: ["revenue", "cost"],
          series: "region",
          pairNames: [{ field: "revenue", value: "North", name: "Revenue in the north" }],
        }),
      ],
    });
    expect(texts(svg)).toEqual(
      expect.arrayContaining([
        "Revenue in the north",
        "revenue, South",
        "cost, North",
        "cost, South",
      ]),
    );
    expect(svg).toMatch(/<desc[^>]*>[^<]*Revenue in the north: 1 point/);
  });

  it("leaves the entry a part's colors share named by that part", () => {
    const { model } = build({
      fields,
      marks: [
        bar(sales(), {
          x: "team",
          y: ["revenue", "cost"],
          series: "region",
          color: "region",
          pairNames: [{ ...southCost, name: "Southern costs" }],
        }),
      ],
    });
    expect(model.series().map((s) => s.label)).toEqual([
      "Revenue, North",
      "Revenue, South",
      "Cost, North",
      "Southern costs",
    ]);
    expect(model.legendEntries().map((e) => e.label)).toEqual(["North", "South"]);
  });

  it("names a pair of the missing category by null, apart from the text it writes", () => {
    const t = table({
      team: category(["A", "B"]),
      region: category(["North", null]),
      revenue: [1, 2],
      cost: [3, 4],
    });
    const { model } = build({
      fields: [{ match: "region", includeMissingCategory: true, missing: "null" }],
      marks: [
        bar(t, {
          x: "team",
          y: ["revenue", "cost"],
          series: "region",
          pairNames: [
            { field: "cost", value: null, name: "Unassigned cost" },
            { field: "cost", value: "null", name: "never drawn" },
          ],
        }),
      ],
    });
    expect(model.series().map((s) => s.label)).toEqual([
      "revenue, North",
      "revenue, null",
      "cost, North",
      "Unassigned cost",
    ]);
  });

  it("leaves the parts of a pair named of its own unread", () => {
    // A color field changing within every pair, which a name of parts cannot read.
    const t = table({
      x: [0, 1, 0, 1],
      g: category(["N", "N", "S", "S"]),
      paint: category(["p", "q", "p", "q"]),
      a: [1, 2, 3, 4],
      b: [5, 6, 7, 8],
    });
    const names = (pairNames: object[]) =>
      build({
        marks: [
          line(t, {
            x: "x",
            y: ["a", "b"],
            series: "g",
            color: "paint",
            label: [{ field: "paint" }],
            pairNames,
          } as never),
        ],
      })
        .model.series()
        .map((s) => s.label);
    const all = ["a", "b"].flatMap((field) =>
      ["N", "S"].map((value) => ({ field, value, name: `${field} ${value}` })),
    );
    expect(names(all)).toEqual(["a N", "a S", "b N", "b S"]);
    expect(() => names(all.slice(1))).toThrow('label[0].field: "paint" changes within series');
  });

  it("is refused where the mark has no pairs, or names a field that is not one of its", () => {
    const named = (options: object) => () =>
      build({ marks: [bar(sales(), { x: "team", series: "region", ...options } as never)] });
    expect(named({ y: "revenue", pairNames: [{ ...southCost, name: "n" }] })).toThrow(
      "bar (mark 0) pairNames: names the pairs of several y fields split by a series field; give both, or drop pairNames",
    );
    expect(
      named({ y: ["revenue", "cost"], pairNames: [{ field: "tax", value: "South", name: "n" }] }),
    ).toThrow(
      'bar (mark 0) pairNames[0].field: "tax" is not one of this bar\'s value fields; use "revenue" or "cost"',
    );
    expect(named({ y: "revenue", label: [{ seriesPart: "field" }] })).toThrow(
      "bar (mark 0) label[0].seriesPart: names a part of the pairs of several y fields split by a series field; give both, or use { series: true }",
    );
    const twice = [
      { ...southCost, name: "one" },
      { ...southCost, name: "two" },
    ];
    expect(named({ y: ["revenue", "cost"], pairNames: twice })).toThrow(
      "bar (mark 0) pairNames[1]: this pair already has a name at pairNames[0]; give it one name",
    );
  });
});

describe("pairs as keys of their parts", () => {
  /** Novi's colliding pairs: "a" of "b, c" and "a, b" of "c" both write "a, b, c". */
  const colliding = () =>
    table({ x: category(["X", "Y"]), g: category(["b, c", "c"]), a: [1, 1], "a, b": [2, 2] });
  /** A category written as the colliding pairs are. */
  const scalar = () => table({ x: category(["X"]), g: category(["a, b, c"]), v: [3] });
  const marks = () => [
    bar(colliding(), { id: "pairs", x: "x", y: ["a", "a, b"], series: "g" }),
    line(scalar(), { id: "scalar", x: "x", y: "v", series: "g" }),
  ];
  const ab_c = { field: "a, b", value: "c" };
  const a_bc = { field: "a", value: "b, c" };

  it("gives two pairs written alike, and a category written so, three places and outputs (Novi's case 31)", () => {
    for (const domain of [undefined, [ab_c, "a, b, c", a_bc]]) {
      const { model } = build({
        scales: {
          color: {
            type: "ordinal",
            ...(domain && { domain }),
            map: [
              [a_bc, "#e0464f"],
              [ab_c, "#00ab41"],
              ["a, b, c", "#222222"],
            ],
          },
        },
        marks: marks(),
      });
      const colorOf = (key: string) => model.series().find((s) => s.key === key)!.color;
      expect(colorOf('["pairs",{"field":"a","value":"b, c"}]')).toBe("#e0464f");
      expect(colorOf('["pairs",{"field":"a, b","value":"c"}]')).toBe("#00ab41");
      expect(colorOf('["scalar","a, b, c"]')).toBe("#222222");
      const entries = model.legendEntries().filter((e) => e.label === "a, b, c");
      expect(entries.map((e) => JSON.parse(e.key).value)).toEqual(
        domain
          ? [["a, b", "c"], "a, b, c", ["a", "b, c"]]
          : [["a", "b, c"], ["a, b", "c"], "a, b, c"],
      );
      // Each entry hides its own series alone.
      for (const entry of entries) {
        model.hidden.clear();
        model.hidden.add(entry.key);
        model.scene(estimateText);
        expect(model.series().filter((s) => model.hidden.has(s.key))).toHaveLength(1);
      }
    }
  });

  it("gives pairs palette places by their parts, not their series values', mapped or not", () => {
    const palette = ["#3266d6", "#ec6a2c", "#109e7f", "#7651d8"];
    for (const map of [undefined, [[a_bc, "#e0464f"]] as const]) {
      const { model } = build({
        scales: { color: { type: "ordinal", ...(map && { map }) } },
        marks: [bar(colliding(), { x: "x", y: ["a", "a, b"], series: "g" })],
      });
      expect(model.series().map((s) => s.color)).toEqual(
        map ? ["#e0464f", ...palette.slice(1)] : palette,
      );
    }
    // A value given two outputs is refused, as a spec giving them is.
    expect(() =>
      build({
        scales: {
          color: {
            type: "ordinal",
            map: [
              [a_bc, "#e0464f"],
              [{ value: "b, c", field: "a" }, "#00ab41"],
            ],
          },
        },
        marks: [bar(colliding(), { x: "x", y: ["a", "a, b"], series: "g" })],
      }),
    ).toThrow(
      "chart scales.color.map[1][0]: this value already has an output at map[0]; give it one output",
    );
  });

  it("colors a named series channel's pairs by their parts", () => {
    const { model } = build({
      scales: {
        paint: { type: "ordinal", domain: [a_bc], map: [[a_bc, "#e0464f"]], unknown: "#999999" },
      },
      marks: [
        bar(colliding(), {
          x: "x",
          y: ["a", "a, b"],
          series: "g",
          encode: { color: { series: true, scale: "paint" } },
        }),
      ],
    });
    expect(model.series().map((s) => [s.pair, s.color])).toEqual([
      [a_bc, "#e0464f"],
      [{ field: "a", value: "c" }, "#999999"],
      [{ field: "a, b", value: "b, c" }, "#999999"],
      [ab_c, "#999999"],
    ]);
  });

  it("keeps each pair's own identity where a series channel paints them, whatever the color says", () => {
    for (const [make, colored] of [bar, area, line].flatMap((make) =>
      [{ color: "g" }, { encode: { color: { seriesPart: "series" } } }].map(
        (colored) => [make, colored] as const,
      ),
    )) {
      const paint = make === line ? "stroke" : "fill";
      const { model } = build({
        scales: {
          paint: {
            type: "ordinal",
            map: [
              [a_bc, "#e0464f"],
              [ab_c, "#00ab41"],
            ],
          },
        },
        marks: [
          make(colliding(), {
            x: "x",
            y: ["a", "a, b"],
            series: "g",
            ...("color" in colored && colored),
            encode: { ...colored.encode, [paint]: { series: true, scale: "paint" } },
          } as never),
        ],
      });
      const entries = model.legendEntries();
      expect(entries.map((e) => JSON.parse(e.key).value)).toEqual([
        ["a", "b, c"],
        ["a", "c"],
        ["a, b", "b, c"],
        ["a, b", "c"],
      ]);
      model.hidden.add(entries[0]!.key);
      model.scene(estimateText);
      expect(
        model
          .series()
          .filter((s) => model.hidden.has(s.key))
          .map((s) => [s.pair, s.color]),
      ).toEqual([[a_bc, "#e0464f"]]);
    }
  });

  it("reserves a domain's pair by its key, named as its mark names it, hidden as it arrives", () => {
    const data = table({
      team: category(["A"]),
      region: category(["North"]),
      revenue: [1],
      cost: [3],
    });
    const { model, scene } = build({
      fields,
      scales: {
        color: { type: "ordinal", domain: [{ field: "revenue", value: "North" }, southCost] },
      },
      marks: [
        bar(data, {
          x: "team",
          y: ["revenue", "cost"],
          series: "region",
          pairNames: [{ ...southCost, name: "Southern costs" }],
        }),
      ],
    });
    const reserved = guidesOf(scene, "legend")[0]!.entries.find(
      (e) => e.label === "Southern costs",
    )!;
    expect(JSON.parse(reserved.key)).toEqual({ scale: "color", value: ["cost", "South"] });
    model.hidden.add(reserved.key);
    data.append({ team: ["B"], region: ["South"], revenue: [2], cost: [4] });
    model.scene(estimateText);
    const arrived = model.series().find((s) => s.label === "Southern costs")!;
    expect(arrived.entry).toBe(reserved.key);
    expect(model.hidden.has(arrived.key)).toBe(true);
    expect(model.series().filter((s) => model.hidden.has(s.key))).toHaveLength(1);
  });

  it("targets a scale's pair by its parts, and a series field's values across a mark's pairs", () => {
    const hiddenBy = (target: object) => {
      const { model, scene } = build({
        legend: { include: [], entries: [{ key: "t", label: "T", targets: [target] }] },
        // A channel naming the series through a scale of its own keeps their colors' identities.
        scales: {
          color: { type: "ordinal" },
          fade: { type: "ordinal", map: [[ab_c, 0.4]], unknown: 1 },
        },
        marks: [
          bar(colliding(), {
            id: "pairs",
            x: "x",
            y: ["a", "a, b"],
            series: "g",
            encode: { opacity: { series: true, scale: "fade" } },
          }),
        ],
      } as ChartConfig);
      for (const key of guidesOf(scene, "legend")[0]!.entries[0]!.targets ?? [])
        model.hidden.add(key);
      model.scene(estimateText);
      return model
        .series()
        .filter((s) => model.hidden.has(s.key))
        .map((s) => s.pair);
    };
    expect(hiddenBy({ scale: "color", values: [a_bc] })).toEqual([a_bc]);
    expect(hiddenBy({ scale: "fade", values: [ab_c] })).toEqual([ab_c]);
    // A missing category beside a pair names rows missing a value, which no pair here holds.
    expect(hiddenBy({ scale: "color", values: [null, a_bc] })).toEqual([a_bc]);
    expect(hiddenBy({ mark: "pairs", field: "g", values: [null] })).toEqual([]);
    expect(hiddenBy({ scale: "color", values: ["a, b, c"] })).toEqual([]);
    expect(hiddenBy({ mark: "pairs", field: "g", values: ["c"] })).toEqual([
      { field: "a", value: "c" },
      ab_c,
    ]);
  });
});

describe("the spec", () => {
  const spec = (mark: object, scales?: object) => ({
    version: 1,
    data: { t: { columns: { x: ["X"], g: ["N"], a: [1], b: [2] } } },
    ...(scales && { scales }),
    marks: [{ type: "bar", data: "t", x: "x", y: ["a", "b"], series: "g", ...mark }],
  });

  it("loads pairs' names, name parts, and a scale's pairs as given", () => {
    const loaded = loadSpec(
      spec(
        {
          pairNames: [{ field: "b", value: "N", name: "Bee" }],
          label: [{ seriesPart: "field" }, " in ", { seriesPart: "series" }],
        },
        {
          color: {
            type: "ordinal",
            domain: [{ field: "a", value: null }, null, "N"],
            map: [[{ field: "b", value: "N" }, "#e0464f"]],
          },
        },
      ) as never,
    );
    const { model } = build(loaded.config);
    expect(model.series().map((s) => [s.label, s.color])).toEqual([
      ["a in N", expect.any(String)],
      ["Bee", "#e0464f"],
    ]);
  });

  it("refuses pairs' names and a scale's entries it cannot read", () => {
    const refused = (mark: object, scales?: object) => () => loadSpec(spec(mark, scales) as never);
    expect(
      refused({
        pairNames: [
          { field: "b", value: "N", name: "one" },
          { value: "N", field: "b", name: "two" },
        ],
      }),
    ).toThrow(
      "marks[0].pairNames[1]: this pair already has a name at pairNames[0]; give it one name",
    );
    expect(refused({ pairNames: [{ field: "b", value: 1, name: "n" }] })).toThrow(
      "marks[0].pairNames[0].value: expected a string, or null; received 1",
    );
    expect(refused({ label: [{ seriesPart: "pair" }] })).toThrow(
      'marks[0].label[0].seriesPart: expected "field" or "series"; received "pair"',
    );
    const scale = (settings: object) => refused({}, { color: { type: "ordinal", ...settings } });
    expect(
      scale({
        map: [
          ["N", "#111111"],
          ["N", "#222222"],
        ],
      }),
    ).toThrow(
      "scales.color.map[1][0]: this value already has an output at map[0]; give it one output",
    );
    expect(scale({ map: [[null, "#111111"]] })).toThrow(
      "scales.color.map[0][0]: null names no category; place the missing category with null in domain, or give its field's display a missing color",
    );
    expect(scale({ map: [["N"]] })).toThrow(
      'scales.color.map[0]: expected a [value, output] entry, such as ["North", "#4269ad"]; received an array',
    );
    expect(scale({ domain: [{ field: "a" }] })).toThrow("scales.color.domain[0].value: required");
  });
});
