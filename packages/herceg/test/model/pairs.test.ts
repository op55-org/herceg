// A mark of several value fields split by a series field draws a series
// for each pair of value field and series value, in field order and then
// the series field's order: grouped, stacked, or traced as the mark says.
import { describe, expect, it } from "vitest";
import { category, encodedCategory } from "../../src/data/column.ts";
import { derive } from "../../src/data/derive.ts";
import { compileExpression, type Expression } from "../../src/data/expression.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { type Mark, referenceOf } from "../../src/marks/mark.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { conditionsOf } from "../../src/model/conditions.ts";
import { selectionLooks } from "../../src/model/highlight.ts";
import { itemResolver } from "../../src/model/items.ts";
import { type AxisInspection, type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { HIGHLIGHT_KIT, rowSelection } from "../../src/model/row-selection.ts";
import { brushedRows } from "../../src/model/selected-rows.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { AreaGeometry, RectGeometry, Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSelection } from "../../src/spec/state.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { withPicker } from "../helpers/picker.ts";

checkOmissionParity();

function build(config: ChartConfig, width = 480, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const rects = (scene: Scene) =>
  scene.panels[0]!.marks.filter((g): g is RectGeometry => g.kind === "rect");

/** `v` to a thousandth, zero unsigned. */
const round = (v: number) => Math.round(v * 1000) / 1000 || 0;

/** Novi's table: two teams, two regions, two value fields. */
const money = () =>
  table({
    team: category(["x", "x", "y", "y"]),
    region: category(["N", "S", "N", "S"]),
    a: [1, 2, 3, 4],
    b: [2, 3, 4, 5],
  });

const PAIRS = [
  { field: "a", value: "N" },
  { field: "a", value: "S" },
  { field: "b", value: "N" },
  { field: "b", value: "S" },
];

/** Each drawn series' pair, from its key, and its label. */
const pairs = (model: ChartModel) => model.series().map((s) => [JSON.parse(s.key)[1], s.label]);

/**
 * Each bar of a geometry as [center off its band's, width] in fractions of
 * the band, and its value read back from its length.
 */
function barsOf(model: ChartModel, bars: RectGeometry) {
  const view = model.panels()[0]!;
  const width = Math.abs(view.x.bandwidth!);
  const zero = view.y.map(0);
  const out: number[][] = [];
  for (let i = 0; i < bars.count; i++) {
    const [x, y, w, h] = bars.rects.slice(i * 4, i * 4 + 4);
    const center = x! + w! / 2;
    const band = Math.round((center - view.x.map(0)) / (view.x.map(1) - view.x.map(0))) || 0;
    const value = (zero - (y! === zero ? y! + h! : y!)) / (zero - view.y.map(1));
    out.push([band, round((center - view.x.map(band)) / width), round(w! / width), round(value)]);
  }
  return out;
}

describe("value fields with a series field", () => {
  it("draws a bar series for each pair, dodged in field order then region order (Novi's case)", () => {
    const { model, scene } = build({
      marks: [bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
    });
    expect(pairs(model)).toEqual([
      [PAIRS[0], "a, N"],
      [PAIRS[1], "a, S"],
      [PAIRS[2], "b, N"],
      [PAIRS[3], "b, S"],
    ]);
    // Each pair reads its own field: b's bars are b's values, not a's.
    const drawn = rects(scene).map((bars) => barsOf(model, bars));
    expect(drawn).toEqual([
      [
        [0, -0.375, 0.225, 1],
        [1, -0.375, 0.225, 3],
      ],
      [
        [0, -0.125, 0.225, 2],
        [1, -0.125, 0.225, 4],
      ],
      [
        [0, 0.125, 0.225, 2],
        [1, 0.125, 0.225, 4],
      ],
      [
        [0, 0.375, 0.225, 3],
        [1, 0.375, 0.225, 5],
      ],
    ]);
    // Each pair has a legend entry, in contiguous field groups.
    expect(model.legendEntries().map(({ label }) => label)).toEqual([
      "a, N",
      "a, S",
      "b, N",
      "b, S",
    ]);
  });

  it("draws a line for each pair", () => {
    const { model } = build({
      marks: [line(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
    });
    expect(pairs(model).map(([pair]) => pair)).toEqual(PAIRS);
    const values = model
      .series()
      .map((s) => Array.from({ length: s.length }, (_, k) => s.values[s.rows![k]!]));
    expect(values).toEqual([
      [1, 3],
      [2, 4],
      [2, 4],
      [3, 5],
    ]);
  });

  describe("identities", () => {
    const parsed = (model: ChartModel) =>
      model.series().map((s) => JSON.parse(s.entry!) as Record<string, unknown>);

    it("keys each pair by its parts in the scopes of its table and series field", () => {
      const { model } = build({
        marks: [bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      });
      expect(parsed(model)).toEqual(
        PAIRS.map(({ field, value }) => ({
          table: { mark: "money" },
          field: "region",
          value: [field, value],
        })),
      );
      // Every pair has a color of its own.
      expect(new Set(model.series().map((s) => s.color)).size).toBe(4);
    });

    it("keeps pairs whose names write alike apart, punctuation and all", () => {
      // "a, b" of "c" and "a" of "b, c" are both written "a, b, c".
      const t = table({
        x: category(["p", "p"]),
        region: category(["c", 'b, c"']),
        "a, b": [1, 2],
        a: [3, 4],
      });
      const { model } = build({
        marks: [bar(t, { x: "x", y: ["a, b", "a"], series: "region" })],
      });
      const entries = model.legendEntries();
      expect(entries.map(({ label }) => label)).toEqual([
        "a, b, c",
        'a, b, b, c"',
        "a, c",
        'a, b, c"',
      ]);
      expect(new Set(entries.map(({ key }) => key)).size).toBe(4);
      expect(parsed(model).map(({ value }) => value)).toEqual([
        ["a, b", "c"],
        ["a, b", 'b, c"'],
        ["a", "c"],
        ["a", 'b, c"'],
      ]);
    });

    it("keeps pairs whose names write alike apart through declared scales (Novi's case)", () => {
      for (const make of [line, area, bar]) {
        const t = table({
          x: category(["p", "p"]),
          region: category(["b, c", "c"]),
          a: [1, 2],
          "a, b": [3, 4],
        });
        const { model } = build({
          scales: {
            color: {
              type: "ordinal",
              // A pair's output is by its parts; text names a category alone.
              map: [
                [{ field: "a", value: "b, c" }, "#123456"],
                ["a, b, c", "#654321"],
              ],
            },
          },
          marks: [make(t, { x: "x", y: ["a", "a, b"], series: "region" })],
        });
        const entries = model.legendEntries();
        expect(entries.map(({ label }) => label)).toEqual([
          "a, b, c",
          "a, c",
          "a, b, b, c",
          "a, b, c",
        ]);
        expect(new Set(entries.map(({ key }) => key)).size).toBe(4);
        expect(
          model
            .series()
            .filter((s) => s.color === "#123456")
            .map((s) => s.pair),
        ).toEqual([{ field: "a", value: "b, c" }]);
        expect(model.series().filter((s) => s.color === "#654321")).toHaveLength(0);
        // Every pair has a palette color of its own: none shares a place.
        expect(new Set(model.series().map((s) => s.color)).size).toBe(4);
        model.hidden.add(entries[0]!.key);
        model.scene(estimateText);
        expect(model.series().filter((s) => model.hidden.has(s.entry!))).toHaveLength(1);
        expect(model.hidden.has(entries[3]!.key)).toBe(false);
      }
    });

    it("lists explicit scale domains with their structured pair targets", () => {
      for (const make of [line, area, bar]) {
        const { model } = build({
          scales: {
            color: {
              type: "ordinal",
              domain: [{ field: "b", value: "S" }, { field: "a", value: "N" }, "unobserved"],
            },
          },
          marks: [make(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
        });
        const entries = model.legendEntries();
        expect(entries.map((e) => e.label)).toEqual(["b, S", "a, N", "unobserved", "a, S", "b, N"]);
        expect(entries.slice(0, 2).map((e) => JSON.parse(e.key).value)).toEqual([
          ["b", "S"],
          ["a", "N"],
        ]);
        model.hidden.add(entries[0]!.key);
        model.scene(estimateText);
        expect(
          model
            .series()
            .filter((s) => model.hidden.has(s.key))
            .map((s) => s.pair),
        ).toEqual([{ field: "b", value: "S" }]);
      }
    });

    it("gives the pairs of one series value one color and entry with color: the series field", () => {
      for (const options of [
        { series: "region", color: "region" },
        // A series inferred from the color splits the same pairs.
        { color: "region" },
      ] as const) {
        const { model, scene } = build({
          marks: [bar(money(), { id: "money", x: "team", y: ["a", "b"], ...options })],
        });
        expect(pairs(model).map(([pair]) => pair)).toEqual(PAIRS);
        const [aN, aS, bN, bS] = model.series();
        expect([aN!.entry, aS!.entry]).toEqual([
          '{"field":"region","value":"N"}',
          '{"field":"region","value":"S"}',
        ]);
        expect([bN!.entry, bS!.entry]).toEqual([aN!.entry, aS!.entry]);
        expect([bN!.color, bS!.color]).toEqual([aN!.color, aS!.color]);
        expect(aN!.color).not.toBe(aS!.color);
        expect(model.legendEntries().map(({ label }) => label)).toEqual(["N", "S"]);
        // The pairs still stand side by side, each in its own slot.
        expect(rects(scene).map((bars) => barsOf(model, bars)[0]![1])).toEqual([
          -0.375, -0.125, 0.125, 0.375,
        ]);
        // Hiding North hides both of its pairs.
        model.hidden.add(aN!.entry!);
        const hidden = model.scene(estimateText);
        expect(rects(hidden).map((bars) => barsOf(model, bars)[0]![1])).toEqual([-0.25, 0.25]);
      }
    });

    it("shares a declared color scale's colors and entries by the part pairs' colors follow", () => {
      for (const [options, parts, mapped] of [
        [{ color: "region" }, ["N", "S"], { S: "#00ab41" }],
        [{ encode: { color: { seriesPart: "series" } } }, ["N", "S"], { S: "#00ab41" }],
        [{ encode: { color: { seriesPart: "field" } } }, ["a", "b"], { b: "#00ab41" }],
      ] as const) {
        const { model } = build({
          scales: { color: { type: "ordinal", map: mapped } },
          marks: [
            bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region", ...options }),
          ],
        });
        expect(model.legendEntries().map(({ label }) => label)).toEqual(parts);
        const [aN, aS, bN, bS] = model.series();
        const colors = [aN!.color, aS!.color, bN!.color, bS!.color];
        // The mapped part takes the scale's color; the pairs of each part share theirs.
        expect(colors.filter((color) => color === "#00ab41")).toHaveLength(2);
        expect(new Set(colors).size).toBe(2);
      }
    });

    it("takes their series values' display colors where pairs' colors follow those values", () => {
      const mapped = (options: object) =>
        build({
          fields: { region: { mappings: [{ value: "N", color: "#abcdef" }] } },
          marks: [bar(money(), { x: "team", y: ["a", "b"], series: "region", ...options })],
        } as ChartConfig)
          .model.series()
          .map((s) => s.color === "#abcdef");
      expect(mapped({ color: "region" })).toEqual([true, false, true, false]);
      expect(mapped({ encode: { color: { seriesPart: "series" } } })).toEqual([
        true,
        false,
        true,
        false,
      ]);
      // Pairs colored each by itself, or by value field, follow no series value's color.
      expect(mapped({})).toEqual([false, false, false, false]);
    });

    it("colors pairs by their value field with encode.color.seriesPart", () => {
      // A column named "field" stays a field of its own.
      const t = table({
        team: category(["x", "x"]),
        region: category(["N", "S"]),
        field: category(["u", "v"]),
        a: [1, 2],
        b: [3, 4],
      });
      const { model } = build({
        marks: [
          bar(t, {
            id: "money",
            x: "team",
            y: ["a", "b"],
            series: "region",
            encode: { color: { seriesPart: "field" } },
          }),
        ],
      });
      const [aN, aS, bN, bS] = model.series();
      expect([aN!.entry, bN!.entry]).toEqual([
        '{"table":{"mark":"money"},"value":"a"}',
        '{"table":{"mark":"money"},"value":"b"}',
      ]);
      expect([aS!.color, bS!.color]).toEqual([aN!.color, bN!.color]);
      expect(aN!.color).not.toBe(bN!.color);
      expect(model.legendEntries().map(({ label }) => label)).toEqual(["a", "b"]);
    });
  });

  describe("forms", () => {
    it("draws horizontal bars of pairs, dodged along y", () => {
      const { model, scene } = build({
        marks: [bar(money(), { id: "money", y: "team", x: ["a", "b"], series: "region" })],
      });
      expect(pairs(model).map(([pair]) => pair)).toEqual(PAIRS);
      const view = model.panels()[0]!;
      const bands = model.inspectorOf(view.key)!.frame.y;
      const zero = view.x.map(0);
      const per = view.x.map(1) - zero;
      // Each pair's first bar: its place in the band along y, and its length along x.
      expect(
        rects(scene).map((bars) => {
          const [x, y, w, h] = bars.rects.slice(0, 4);
          return [
            round((y! + h! / 2 - bands.map(0)) / Math.abs(bands.bandwidth!)),
            round((x! + w! - zero) / per),
          ];
        }),
      ).toEqual([
        [-0.375, 1],
        [-0.125, 2],
        [0.125, 2],
        [0.375, 3],
      ]);
    });

    it("stands pairs on bands of their own series values apart by value field", () => {
      const t = table({ region: category(["N", "S"]), a: [1, 2], b: [3, 4] });
      const placed = (stack?: object) => {
        const { model, scene } = build({
          marks: [
            bar(t, { x: "region", y: ["a", "b"], series: "region", ...(stack && { stack }) }),
          ],
        });
        // Each bar's [band, center off the band's, width], in fractions of the band.
        return rects(scene).flatMap((bars) => barsOf(model, bars).map(([b, c, w]) => [b, c, w]));
      };
      // a and b side by side in each region's band: no slot left for the other region.
      expect(placed()).toEqual([
        [0, -0.25, 0.45],
        [1, -0.25, 0.45],
        [0, 0.25, 0.45],
        [1, 0.25, 0.45],
      ]);
      // A region's stack takes its whole band, as bars of their band's series do.
      expect(placed({ groupBy: "series" }).map(([, c, w]) => [c, w])).toEqual([
        [0, 1],
        [0, 1],
        [0, 1],
        [0, 1],
      ]);
    });

    it("draws lines of pairs along y", () => {
      const t = table({
        depth: [0, 0, 1, 1],
        region: category(["N", "S", "N", "S"]),
        a: [1, 2, 3, 4],
        b: [2, 3, 4, 5],
      });
      const { model } = build({
        marks: [line(t, { y: "depth", x: ["a", "b"], series: "region", orient: "y" })],
      });
      expect(pairs(model).map(([pair]) => pair)).toEqual(PAIRS);
      // Values on x, each the pair's own field's.
      expect(model.series().map((s) => Array.from(s.rows!, (row) => s.x[row]))).toEqual([
        [1, 3],
        [2, 4],
        [2, 4],
        [3, 5],
      ]);
    });

    it("splits a row view's rows, in its order", () => {
      const view = rowView(money(), { filter: [">", ["field", "a"], 1] });
      const { model } = build({
        marks: [bar(view, { x: "team", y: ["a", "b"], series: "region" })],
      });
      // Row 0 (a = 1) is out of the view: the first pair has one row left.
      expect(model.series().map((s) => Array.from(s.rows!))).toEqual([[2], [1, 3], [2], [1, 3]]);
    });

    it("shares the pairs of tables derived from one, by their source", () => {
      const rows = table(
        {
          team: category(["x", "x", "y", "y"]),
          region: category(["N", "S", "N", "S"]),
          a: [1, 2, 3, 4],
          b: [2, 3, 4, 5],
        },
        { name: "money" },
      );
      const kept = derive(rows).filter(true).table();
      const { model } = build({
        marks: [
          line(rows, { x: "team", y: ["a", "b"], series: "region" }),
          bar(kept, { x: "team", y: ["a", "b"], series: "region" }),
        ],
      });
      const [lines, bars] = [model.series().slice(0, 4), model.series().slice(4)];
      expect(bars.map((s) => s.entry)).toEqual(lines.map((s) => s.entry));
      expect(bars.map((s) => s.color)).toEqual(lines.map((s) => s.color));
      expect(JSON.parse(lines[0]!.entry!).table).toBe("money");
      expect(model.legendEntries()).toHaveLength(4);
    });
  });

  describe("names", () => {
    const displays = [
      { match: "a", label: "Revenue" },
      { match: "b", label: "Cost" },
      {
        match: "region",
        missing: "Unassigned",
        mappings: [
          { value: "N", text: "North" },
          { value: "S", text: "South" },
        ],
      },
    ];

    it("names a pair by both fields' displays, and its parts' entries by their part", () => {
      const named = (options: object) => {
        const { model } = build({
          fields: displays,
          marks: [
            bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region", ...options }),
          ],
        } as ChartConfig);
        return [model.series().map((s) => s.label), model.legendEntries().map((e) => e.label)];
      };
      expect(named({})).toEqual([
        ["Revenue, North", "Revenue, South", "Cost, North", "Cost, South"],
        ["Revenue, North", "Revenue, South", "Cost, North", "Cost, South"],
      ]);
      expect(named({ color: "region" })[1]).toEqual(["North", "South"]);
      expect(named({ encode: { color: { seriesPart: "field" } } })[1]).toEqual(["Revenue", "Cost"]);
      // Parts name a pair's series value alone, and the pair whole.
      expect(named({ label: [{ field: "region" }, " (", { series: true }, ")"] })[0]).toEqual([
        "North (Revenue, North)",
        "South (Revenue, South)",
        "North (Cost, North)",
        "South (Cost, South)",
      ]);
    });

    it("names the pairs of rows missing their series value by the missing text", () => {
      const t = table({
        team: category(["x", "x"]),
        region: category(["N", null]),
        a: [1, 2],
        b: [3, 4],
      });
      const { model } = build({
        fields: [{ ...displays[2], includeMissingCategory: true }],
        marks: [bar(t, { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      } as ChartConfig);
      expect(pairs(model)).toEqual([
        [{ field: "a", value: "N" }, "a, North"],
        [{ field: "a", value: null }, "a, Unassigned"],
        [{ field: "b", value: "N" }, "b, North"],
        [{ field: "b", value: null }, "b, Unassigned"],
      ]);
      // A missing series value is the pair's null, never its text.
      expect(JSON.parse(model.series()[1]!.entry!).value).toEqual(["a", null]);
      // Through a declared scale, the missing category's pairs keep entries of their own.
      const { model: scaled } = build({
        fields: [{ ...displays[2], includeMissingCategory: true }],
        scales: { color: { type: "ordinal", map: { "a, N": "#00ab41" } } },
        marks: [bar(t, { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      } as ChartConfig);
      expect(new Set(scaled.series().map((s) => s.entry)).size).toBe(4);
      expect(scaled.legendEntries()).toHaveLength(4);
      // Without the display keeping them, those rows draw no series.
      const { model: dropped } = build({
        marks: [bar(t, { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      });
      expect(pairs(dropped).map(([pair]) => pair)).toEqual([
        { field: "a", value: "N" },
        { field: "b", value: "N" },
      ]);
    });
  });

  describe("stacks", () => {
    /** Each series' [base, top] at each of its rows. */
    const ends = (model: ChartModel) =>
      model
        .series()
        .map((s) =>
          Array.from({ length: s.length }, (_, k) => [s.y0![s.rows![k]!], s.y[s.rows![k]!]]),
        );

    it("puts every pair in one signed stack per position with stack: true", () => {
      const t = table({
        team: category(["x", "x"]),
        region: category(["N", "S"]),
        a: [1, -2],
        b: [2, 3],
      });
      const { model, scene } = build({
        marks: [bar(t, { x: "team", y: ["a", "b"], series: "region", stack: true })],
      });
      expect(ends(model)).toEqual([[[0, 1]], [[0, -2]], [[1, 3]], [[3, 6]]]);
      // One stack stands in the whole slot.
      for (const bars of rects(scene)) expect(barsOf(model, bars)[0]!.slice(1, 3)).toEqual([0, 1]);
    });

    it("ignores fill contributions with no category band", () => {
      for (const viewed of [false, true])
        for (const horizontal of [false, true])
          for (const groupBy of [undefined, "field", "series"] as const) {
            const options = {
              ...(horizontal
                ? ({ x: ["a", "b"], y: "g" } as const)
                : ({ x: "g", y: ["a", "b"] } as const)),
              series: "r" as const,
              stack: { ...(groupBy && { groupBy }), offset: "fill" as const },
            };
            const t = table({
              g: category(["p", null]),
              r: category(["N", "N"]),
              a: [2, -100],
              b: [3, -200],
            });
            const { model, scene } = build({
              marks: [bar(viewed ? rowView(t, { filter: ["==", 1, 1] }) : t, options)],
            });
            const fresh = build({
              marks: [
                bar(table({ g: category(["p"]), r: category(["N"]), a: [2], b: [3] }), options),
              ],
            });
            expect(rects(scene).map((g) => Array.from(g.rects))).toEqual(
              rects(fresh.scene).map((g) => Array.from(g.rects)),
            );
            const ends = model
              .series()
              .map((s) => (horizontal ? [s.x0?.[0], s.x[0]] : [s.y0?.[0], s.y[0]]));
            expect(ends).toEqual(
              groupBy === "field"
                ? [
                    [0, 1],
                    [0, 1],
                  ]
                : [
                    [0, 0.4],
                    [0.4, 1],
                  ],
            );
          }
    });

    it("stacks each field's regions in a slot of its own with groupBy: field", () => {
      const { model, scene } = build({
        marks: [
          bar(money(), {
            x: "team",
            y: ["a", "b"],
            series: "region",
            stack: { groupBy: "field" },
          }),
        ],
      });
      expect(ends(model)).toEqual([
        [
          [0, 1],
          [0, 3],
        ],
        [
          [1, 3],
          [3, 7],
        ],
        [
          [0, 2],
          [0, 4],
        ],
        [
          [2, 5],
          [4, 9],
        ],
      ]);
      expect(rects(scene).map((bars) => barsOf(model, bars)[0]!.slice(1, 3))).toEqual([
        [-0.25, 0.45],
        [-0.25, 0.45],
        [0.25, 0.45],
        [0.25, 0.45],
      ]);
    });

    it("keeps each stack's slot with the series' names colored through a scale", () => {
      const { model, scene } = build({
        scales: { paint: { type: "ordinal", map: [[{ field: "a", value: "N" }, "#00ab41"]] } },
        marks: [
          bar(money(), {
            x: "team",
            y: ["a", "b"],
            series: "region",
            stack: { groupBy: "field" },
            encode: { color: { series: true, scale: "paint" } },
          }),
        ],
      });
      expect(model.series()[0]!.color).toBe("#00ab41");
      expect(rects(scene).map((bars) => barsOf(model, bars)[0]![1])).toEqual([
        -0.25, -0.25, 0.25, 0.25,
      ]);
    });

    it("stacks each region's fields in a slot of its own with groupBy: series", () => {
      const { model, scene } = build({
        marks: [
          bar(money(), {
            x: "team",
            y: ["a", "b"],
            series: "region",
            stack: { groupBy: "series" },
          }),
        ],
      });
      expect(ends(model)).toEqual([
        [
          [0, 1],
          [0, 3],
        ],
        [
          [0, 2],
          [0, 4],
        ],
        [
          [1, 3],
          [3, 7],
        ],
        [
          [2, 5],
          [4, 9],
        ],
      ]);
      expect(rects(scene).map((bars) => barsOf(model, bars)[0]!.slice(1, 3))).toEqual([
        [-0.25, 0.45],
        [0.25, 0.45],
        [-0.25, 0.45],
        [0.25, 0.45],
      ]);
    });
  });

  describe("area stacks", () => {
    /** Two times, two regions, two value fields. */
    const flows = () =>
      table({
        t: [0, 0, 1, 1],
        region: category(["N", "S", "N", "S"]),
        a: [1, 2, 3, 4],
        b: [2, 3, 4, 5],
      });
    /** Each series' [base, top] at each of its rows (a bottom layer's base is zero). */
    const ends = (model: ChartModel) =>
      model
        .series()
        .map((s) =>
          Array.from({ length: s.length }, (_, k) => [s.y0?.[s.rows![k]!] ?? 0, s.y[s.rows![k]!]]),
        );
    const stacked = (stack: object, hidden: string[] = []) => {
      const { model } = build({
        marks: [area(flows(), { x: "t", y: ["a", "b"], series: "region", stack } as never)],
      });
      for (const key of hidden) model.hidden.add(key);
      model.scene(estimateText);
      return model;
    };

    it("curves each stack of pairs stacked apart on its own positions and base", () => {
      // North at x 0-2, South at x 10-12.
      const apart = table({
        t: [0, 1, 2, 10, 11, 12],
        region: category(["N", "N", "N", "S", "S", "S"]),
        a: [1, 2, 1, 2, 3, 2],
        b: [2, 1, 2, 1, 2, 1],
      });
      /** Each drawn area's [lowest x, highest x] in data values, and its lower edge's bottom value. */
      const curved = (groupBy: "field" | "series") => {
        const { model, scene } = build({
          marks: [
            area(apart, {
              x: "t",
              y: ["a", "b"],
              series: "region",
              curve: "monotone",
              stack: { groupBy },
            }),
          ],
        });
        const view = model.panels()[0]!;
        return Object.fromEntries(
          scene.panels[0]!.marks.filter((g): g is AreaGeometry => g.kind === "area").map((g) => {
            const { field, value } = JSON.parse(g.key)[1];
            const xs = [g.upper.coords[0]!, g.upper.coords[2 * (g.upper.count - 1)]!];
            const low = g.lower
              ? Math.max(
                  ...Array.from({ length: g.lower.count }, (_, i) => g.lower!.coords[2 * i + 1]!),
                )
              : g.baseline;
            return [
              `${field}${value}`,
              [...xs.map((x) => round(view.x.invert(x))), round(view.y.invert(low))],
            ];
          }),
        );
      };
      // Each region's fields stack on its own rows: South's stack stands at 10-12.
      expect(curved("series")).toEqual({
        aN: [0, 2, 0],
        aS: [10, 12, 0],
        bN: [0, 2, 1],
        bS: [10, 12, 2],
      });
      // Each field's regions stack apart: b's first layer stands on zero, not on a's top.
      expect(curved("field")).toMatchObject({ aN: [0, 12, 0], bN: [0, 12, 0] });
    });

    it("stacks every pair in one signed stack with stack: true", () => {
      expect(ends(stacked({}))).toEqual([
        [
          [0, 1],
          [0, 3],
        ],
        [
          [1, 3],
          [3, 7],
        ],
        [
          [3, 5],
          [7, 11],
        ],
        [
          [5, 8],
          [11, 16],
        ],
      ]);
      // A pair hidden leaves the stack, and those above it settle down.
      const model = stacked({});
      const bN = model.series()[2]!;
      model.hidden.add(bN.key);
      model.scene(estimateText);
      expect(ends(model)[3]).toEqual([
        [3, 6],
        [7, 12],
      ]);
    });

    it("stacks each field's regions apart with groupBy: field", () => {
      expect(ends(stacked({ groupBy: "field" }))).toEqual([
        [
          [0, 1],
          [0, 3],
        ],
        [
          [1, 3],
          [3, 7],
        ],
        [
          [0, 2],
          [0, 4],
        ],
        [
          [2, 5],
          [4, 9],
        ],
      ]);
      // Shares of each field's stack.
      const shares = ends(stacked({ groupBy: "field", offset: "fill" }));
      expect(shares.map((series) => series[0]!.map((v) => round(v!)))).toEqual([
        [0, 0.333],
        [0.333, 1],
        [0, 0.4],
        [0.4, 1],
      ]);
    });

    it("stacks each region's fields apart with groupBy: series", () => {
      expect(ends(stacked({ groupBy: "series" }))).toEqual([
        [
          [0, 1],
          [0, 3],
        ],
        [
          [0, 2],
          [0, 4],
        ],
        [
          [1, 3],
          [3, 7],
        ],
        [
          [2, 5],
          [4, 9],
        ],
      ]);
      // A pair hidden leaves its region's stack alone.
      const model = stacked({ groupBy: "series" });
      model.hidden.add(model.series()[0]!.key);
      model.scene(estimateText);
      expect(ends(model)[2]).toEqual([
        [0, 2],
        [0, 4],
      ]);
      expect(ends(model)[3]).toEqual([
        [2, 5],
        [4, 9],
      ]);
    });

    it("remasks hidden pairs when a view changes without a table update", () => {
      for (const horizontal of [false, true]) {
        const t = table({
          t: [0, 0, 1, 1],
          region: category(["N", "S", "N", "S"]),
          a: [1, 2, 10, 20],
          b: [3, 4, 30, 40],
        });
        const view = rowView(t, { filter: ["<", ["field", "t"], 1] });
        const options = {
          id: "m",
          ...(horizontal
            ? ({ x: ["a", "b"], y: "t", orient: "y" } as const)
            : ({ x: "t", y: ["a", "b"] } as const)),
          series: "region" as const,
          stack: { groupBy: "series" as const },
        };
        const { model } = build({ marks: [area(view, options)] });
        model.hidden.add(model.series()[0]!.key);
        model.scene(estimateText);
        const version = t.version;
        view.setQuery({ filter: [">=", ["field", "t"], 1] });
        model.scene(estimateText);
        const fresh = build({ marks: [area(view, options)] }).model;
        fresh.hidden.add(fresh.series()[0]!.key);
        fresh.scene(estimateText);
        const ends = (m: ChartModel) =>
          m
            .series()
            .map((s) =>
              Array.from(s.rows!.subarray(0, s.length), (row) =>
                horizontal ? [s.x0?.[row] ?? 0, s.x[row]] : [s.y0?.[row] ?? 0, s.y[row]],
              ),
            );
        expect(t.version).toBe(version);
        expect(ends(model)).toEqual(ends(fresh));
        expect(ends(model)[2]).toEqual([[0, 30]]);
      }
    });

    it("takes shares of each series value's stack of the rows where keeps", () => {
      const t = table({
        t: [0, 0, 1, 1, 2, 2],
        region: category(["N", "S", "N", "S", "N", "S"]),
        a: [1, 1, -2, 1, 3, 1],
        b: [1, 3, 1, 1, 1, 1],
      });
      const { model } = build({
        marks: [
          area(t, {
            x: "t",
            y: ["a", "b"],
            series: "region",
            where: [">=", ["field", "a"], 0],
            stack: { groupBy: "series", offset: "fill" },
          }),
        ],
      });
      // N's row at t 1 is left out, a gap, its negative a with it; each kept row's shares fill it.
      expect(ends(model)).toEqual([
        [
          [0, 0.5],
          [Number.NaN, Number.NaN],
          [0, 0.75],
        ],
        [
          [0, 0.25],
          [0, 0.5],
          [0, 0.5],
        ],
        [
          [0.5, 1],
          [Number.NaN, Number.NaN],
          [0.75, 1],
        ],
        [
          [0.25, 1],
          [0.5, 1],
          [0.5, 1],
        ],
      ]);
    });

    it("takes shares of each series value's stack of its rows alone, none of rows missing it", () => {
      const t = table({
        t: [0, 0, 1],
        region: category(["N", null, "N"]),
        a: [1, -5, 3],
        b: [1, 2, 1],
      });
      const { model } = build({
        marks: [
          area(t, {
            x: "t",
            y: ["a", "b"],
            series: "region",
            stack: { groupBy: "series", offset: "fill" },
          }),
        ],
      });
      // The row without a region, negative a and all, is in no stack.
      expect(ends(model)).toEqual([
        [
          [0, 0.5],
          [0, 0.75],
        ],
        [
          [0.5, 1],
          [0.75, 1],
        ],
      ]);
    });

    it("refuses groupBy without pairs, and streams of stacks by series value", () => {
      expect(() =>
        build({
          marks: [area(flows(), { x: "t", y: "a", series: "region", stack: { groupBy: "field" } })],
        }),
      ).toThrow(
        "area stack.groupBy: stacks the series of several y fields split by a series field apart; give both, or drop groupBy",
      );
      expect(() =>
        build({
          marks: [
            area(flows(), {
              x: "t",
              y: ["a", "b"],
              series: "region",
              stack: { groupBy: "series", offset: "wiggle" },
            }),
          ],
        }),
      ).toThrow('area stack.groupBy: "series" stacks each series value');
      expect(() =>
        build({
          marks: [bar(money(), { x: "team", y: ["a", "b"], stack: { groupBy: "series" } })],
        }),
      ).toThrow(
        "bar stack.groupBy: stacks the series of several y fields split by a series field apart",
      );
    });
  });

  describe("items and readings", () => {
    it("keys a pair's bars by both parts of its pair and its position", () => {
      const { model } = build({
        marks: [bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      });
      const mark = model.config.marks[0] as Mark;
      const table = mark.table!;
      const items = itemResolver([{ mark, key: "money" }]);
      const [aN, , bN] = model.series();
      // Two pairs of one row are two items.
      const a = items.keyOfRow("money", { table, position: 0, series: aN });
      const b = items.keyOfRow("money", { table, position: 0, series: bN });
      expect([a, b]).toEqual(['["money","a","N","x"]', '["money","b","N","x"]']);
      expect(Array.from(items.rowsOf(a, table))).toEqual([0]);
      expect(referenceOf("item", a, model.config.marks)).toEqual({
        mark: "money",
        item: ["a", "N", "x"],
      });
      const named = items.keyOfReference({ mark: "money", item: ["b", "S", "y"] })!;
      expect(Array.from(items.rowsOf(named, table))).toEqual([3]);
      // A field the mark does not draw, or a value no row has, names no row.
      expect(items.rowsOf('["money","c","S","y"]', table)).toHaveLength(0);
      expect(items.rowsOf('["money","a","W","y"]', table)).toHaveLength(0);
    });

    it("keys a pair's points of a line by both parts of its pair and the row", () => {
      const { model } = build({
        marks: [line(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      });
      const mark = model.config.marks[0] as Mark;
      const table = mark.table!;
      const items = itemResolver([{ mark, key: "money" }]);
      const [, aS, , bS] = model.series();
      const a = items.keyOfRow("money", { table, position: 1, series: aS });
      const b = items.keyOfRow("money", { table, position: 1, series: bS });
      expect(JSON.parse(a).slice(0, 4)).toEqual(["money", "a", "S", "row"]);
      expect(JSON.parse(b).slice(0, 4)).toEqual(["money", "b", "S", "row"]);
      expect(Array.from(items.rowsOf(a, table))).toEqual([1]);
      expect(Array.from(items.rowsOf(b, table))).toEqual([1]);
    });

    it("totals each stack apart, named by it, and reads shares of each stack's total", () => {
      const read = (stack: object) => {
        const { model } = build({
          marks: [
            bar(money(), {
              x: "team",
              y: ["a", "b"],
              series: "region",
              stack,
              tooltip: { total: true },
            } as never),
          ],
        });
        model.writers = tooltipWriters;
        model.scene(estimateText);
        return model.inspect(model.panels()[0]!.x.map(0), 150) as AxisInspection;
      };
      const byField = read({ groupBy: "field" });
      expect(byField.totals!.map(({ label, value }) => [label, value])).toEqual([
        ["Total, a", 3],
        ["Total, b", 5],
      ]);
      expect(read({ groupBy: "series" }).totals!.map(({ label, value }) => [label, value])).toEqual(
        [
          ["Total, N", 3],
          ["Total, S", 5],
        ],
      );
      // One stack has one total.
      expect(read({}).totals!.map(({ label, value }) => [label, value])).toEqual([["Total", 8]]);
      // A share is of its own stack's total; the reading keeps the raw value.
      const shares = read({ groupBy: "field", offset: "fill" });
      expect(shares.points.map(({ label, value }) => [label, value])).toEqual([
        ["a, N", 1],
        ["a, S", 2],
        ["b, N", 2],
        ["b, S", 3],
      ]);
      expect(shares.points.map(({ text }) => text)).toEqual([
        "33.3% share (1 raw)",
        "66.7% share (2 raw)",
        "40% share (2 raw)",
        "60% share (3 raw)",
      ]);
    });
  });

  describe("omissions", () => {
    it("counts a missing value as an observation of its field, and lost rows once", () => {
      const t = table({
        // A South row lacks its team: the first South pair counts it.
        team: category(["x", "x", null, "y", "y"]),
        region: category(["N", null, "S", "N", "S"]),
        a: [1, 2, 3, 4, 5],
        b: [Number.NaN, 3, 4, 5, 6],
      });
      const { model } = build({
        marks: [bar(t, { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      });
      const [money] = model.omissions();
      expect(money!.omissions).toEqual(
        expect.arrayContaining([
          { reason: "missing-category", unit: "row", count: 1, field: "team" },
          { reason: "missing-category", unit: "row", count: 1, field: "region" },
          { reason: "missing-value", unit: "observation", count: 1, field: "b" },
        ]),
      );
      expect(money!.omissions).toHaveLength(3);
    });
  });

  describe("selections", () => {
    it("brushes each pair's own field, without the rows of pairs hidden", () => {
      const t = table({
        t: [0, 1, 2, 3],
        region: category(["N", "S", "N", "S"]),
        a: [1, 2, 3, 4],
        b: [2, 3, 4, 5],
      });
      const { model } = build({
        marks: [line(t, { x: "t", y: ["a", "b"], series: "region" })],
      });
      const brushed = () => {
        const selection = brushedRows(
          model,
          t as never,
          { x: null, y: [3.5, 4.5], lasso: null },
          null,
        )!;
        expect(selection.kind).toBe("predicate");
        const { at } = compileExpression((selection as { expression: Expression }).expression, t);
        return [0, 1, 2, 3].filter((row) => at(row) === true);
      };
      // a is 4 at row 3, and b at row 2.
      expect(brushed()).toEqual([2, 3]);
      // With b of N hidden, b's reading keeps its South rows alone.
      model.hidden.add(model.series()[2]!.key);
      model.scene(estimateText);
      expect(brushed()).toEqual([3]);
    });

    it("writes a pair's series selected to a bound store as its series value's rows", () => {
      const t = money();
      for (const [rows, held] of [
        [t, [0, 2]],
        [rowView(t, { filter: [">", ["field", "a"], 1] }), [2]],
      ] as const) {
        const store = selectionStore(t);
        const selection = rowSelection({ store, channel: "focus" });
        const model = withPicker(
          new ChartModel({
            locale: "en-US",
            timeZone: "UTC",
            marks: [line(rows, { id: "m", x: "team", y: ["a", "b"], series: "region" })],
            rowSelection: selection,
          }),
        );
        model.setSize(480, 300, 1);
        const host = { selection: null, clear() {}, render() {} };
        const live = { textContent: "" as string | null };
        const link = selection.mount(
          undefined,
          model,
          host as never,
          { emit() {} },
          () => {},
          () => 0,
          () => null,
          live,
        );
        model.scene(estimateText);
        const pair = '["m",{"field":"a","value":"N"}]';
        link.brushed({ kind: "series", series: [pair] }, null, true, "pointer", 0);
        expect(conditionsOf(model, { kind: "series", series: [pair] }, null)[0]?.condition).toEqual(
          rows === t ? ["==", ["field", "region"], "N"] : expect.anything(),
        );
        const chosen = store.get("focus")!;
        const positions =
          chosen.kind === "rows"
            ? [...chosen.rows.positions()]
            : [0, 1, 2, 3].filter((row) =>
                compileExpression((chosen as { expression: Expression }).expression, t).at(row),
              );
        expect(positions).toEqual(held);
      }
    });

    it("draws a pair's series, or one of its items, in the selected look, and dims the rest", () => {
      /** Each series' bars drawn in the selected look ("on") and dimmed ("off"), by its pair. */
      const looks = (selection: ChartSelection) => {
        const { model } = build({
          marks: [bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
        });
        selectionLooks(
          HIGHLIGHT_KIT,
          model,
          () => selection,
          () => {},
        );
        const drawn: Record<string, number> = {};
        for (const g of rects(model.scene(estimateText))) {
          const [key, look] = g.key.split("\u0001");
          const { field, value } = JSON.parse(key!)[1];
          if (g.count > 0) drawn[`${field}${value} ${look}`] = g.count;
        }
        return drawn;
      };
      expect(looks({ kind: "series", series: ['["money",{"field":"a","value":"N"}]'] })).toEqual({
        "aN on": 2,
        "aS off": 2,
        "bN off": 2,
        "bS off": 2,
      });
      // Team x's bar of a in N: an item names both parts of its pair.
      expect(looks({ kind: "items", items: ['["money","a","N","x"]'] })).toEqual({
        "aN on": 1,
        "aN off": 1,
        "aS off": 2,
        "bN off": 2,
        "bS off": 2,
      });
    });
  });

  describe("streaming", () => {
    const REGIONS = ["N", "S", "W"];
    /** Rows `from` to `from + count`: three regions a time, signed values. */
    const rows = (from: number, count: number) => {
      const at = Array.from({ length: count }, (_, k) => from + k);
      return {
        t: at.map((i) => Math.floor(i / 3)),
        region: at.map((i) => REGIONS[i % 3]!),
        a: at.map((i) => i + 1),
        b: at.map((i) => (i % 5) - 2),
      };
    };
    /** The table's rows now, its categories in its dictionary's order, which stacks follow. */
    const copy = (data: Table) => {
      const { codes, dictionary } = data.categories("region" as never);
      return table({
        t: Array.from(data.numbers("t" as never)),
        region: encodedCategory(Int32Array.from(codes), [...dictionary]),
        a: Array.from(data.numbers("a" as never)),
        b: Array.from(data.numbers("b" as never)),
      });
    };
    /**
     * Each series' key, and its rows' values, tops, and bases, by key: a
     * copy's dictionary starts at the window's first row.
     */
    const drawn = (model: ChartModel) =>
      model
        .series()
        .map((s) => {
          const at = Array.from({ length: s.length }, (_, k) => s.rows![k]!);
          return [s.key, at.map((row) => [s.values[row], s.y[row], s.y0?.[row]])] as const;
        })
        .sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [name, make] of [
      [
        "lines",
        (data: Table) => line(data as never, { x: "t", y: ["a", "b"], series: "region" } as never),
      ],
      [
        "areas in one stack",
        (data: Table) =>
          area(data as never, { x: "t", y: ["a", "b"], series: "region", stack: true } as never),
      ],
      [
        "areas stacked by field",
        (data: Table) =>
          area(
            data as never,
            {
              x: "t",
              y: ["a", "b"],
              series: "region",
              stack: { groupBy: "field" },
            } as never,
          ),
      ],
      [
        "bars stacked by series value",
        (data: Table) =>
          bar(
            data as never,
            {
              x: "t",
              y: ["a", "b"],
              series: "region",
              stack: { groupBy: "series" },
            } as never,
          ),
      ],
    ] as const) {
      it(`follows its table as it streams: ${name}`, async () => {
        const data = table(rows(0, 12), { maxRows: 40 });
        const streaming = build({ marks: [make(data as unknown as Table)] }).model;
        // Rows are grouped as they stream once the grouping's code has loaded.
        await import("../../src/marks/split.ts");
        await new Promise((resolve) => setTimeout(resolve, 0));
        let next = 12;
        for (const count of [1, 2, 6, 30, 1]) {
          data.append(rows(next, count));
          next += count;
          streaming.scene(estimateText);
          const fresh = build({ marks: [make(copy(data as unknown as Table) as never)] }).model;
          expect(drawn(streaming)).toEqual(drawn(fresh));
          // Each value field reads its category's rows as they stream, the same rows.
          const [aN, , , bN] = streaming.series();
          expect(aN!.stream).toBeDefined();
          expect(bN!.rows).toBe(aN!.rows);
        }
      });
    }
  });

  it("checks a streaming pair's style over its own series value's rows", () => {
    const t = table(
      { t: [0, 0], region: category(["N", "S"]), kind: ["x", "y"], a: [1, 2], b: [2, 3] },
      { maxRows: 100 },
    );
    const style = { by: { field: "kind", map: { x: { dash: "--" } } } } as const;
    const { model } = build({
      marks: [line(t, { x: "t", y: ["a", "b"], series: "region", style })],
    });
    // A row of no region, of another kind, is no pair's.
    t.append({ t: [1], region: [null], kind: ["z"], a: [1], b: [1] });
    expect(() => model.scene(estimateText)).not.toThrow();
    // North's next row of another kind changes the look of North's pairs.
    t.append({ t: [2], region: ["N"], kind: ["z"], a: [1], b: [1] });
    expect(() => model.scene(estimateText)).toThrow(/changes within series/);
  });

  describe("references", () => {
    it("names a pair's series by its field and value, and finds it again", () => {
      const { model } = build({
        marks: [bar(money(), { id: "money", x: "team", y: ["a", "b"], series: "region" })],
      });
      const { marks } = model.config;
      const keys = model.series().map((s) => s.key);
      expect(keys.map((key) => referenceOf("series", key, marks))).toEqual(
        PAIRS.map((series) => ({ mark: "money", series })),
      );
    });

    it("loads a spec selecting a pair by reference", () => {
      const spec = {
        version: 1,
        data: {
          money: {
            columns: {
              team: ["x", "x", "y", "y"],
              region: ["N", "S", "N", "S"],
              a: [1, 2, 3, 4],
              b: [2, 3, 4, 5],
            },
          },
        },
        marks: [
          {
            type: "bar",
            id: "money",
            data: "money",
            x: "team",
            y: ["a", "b"],
            series: "region",
          },
        ],
        selection: { kind: "series", series: [{ mark: "money", series: PAIRS[2] }] },
      };
      const loaded = loadSpec(spec as never);
      expect(loaded.config.selection).toEqual({
        kind: "series",
        series: [{ mark: "money", series: { field: "b", value: "N" } }],
      });
    });
  });
});
