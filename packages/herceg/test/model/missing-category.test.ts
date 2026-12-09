// A missing category as a place: a field rule's `includeMissingCategory`
// gives rows missing a category a band, a series, a legend entry, and a
// panel of their own, whose key is the raw missing value (null), apart from
// the text that displays it; `null` in a category order reserves its place.
import { describe, expect, it } from "vitest";
import { count } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { groupRows } from "../../src/data/groups.ts";
import { pivotRows } from "../../src/data/pivot.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { compileFields, type FieldDisplays } from "../../src/fields.ts";
import { createGridModel } from "../../src/grid/model.ts";
import { createPivotGridModel } from "../../src/grid/pivot.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { type Mark, referenceOf } from "../../src/marks/mark.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rowOf } from "../../src/marks/series.ts";
import { facet } from "../../src/model/facet.ts";
import { itemResolver } from "../../src/model/items.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import type { ArcGeometry, PointGeometry, RectGeometry, Scene } from "../../src/scene/scene.ts";
import { positionOf } from "../helpers/keyboard.ts";
import { panelSeries } from "../helpers/scales.ts";

const size = { width: 480, height: 300 };
const desc = (svg: string) => svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)?.[1] ?? "";

function build(config: ChartConfig, width = 480, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

/** The SVG of `options`, its description, and its one report. */
function reported(options: Omit<StaticOptions, "width" | "height">) {
  const { output, reports } = renderToSVG({ ...size, ...options }, { report: true });
  return { svg: output, report: reports[0]!, description: desc(output) };
}

/** Each bar the first panel draws, left to right: its band and its height in values. */
function barsOf(model: ChartModel, scene: Scene) {
  const { x, y } = model.panels()[0]!;
  return scene.panels[0]!.marks.filter((m): m is RectGeometry => m.kind === "rect")
    .flatMap((rect) =>
      Array.from({ length: rect.count }, (_, k) => {
        const [left, top, width, height] = rect.rects.subarray(k * 4, k * 4 + 4);
        return {
          center: left! + width! / 2,
          band: Math.round(x.invert(left! + width! / 2)) || 0,
          value: Math.round(Math.abs(y.invert(top!) - y.invert(top! + height!)) * 1000) / 1000,
        };
      }),
    )
    .sort((a, b) => a.center - b.center)
    .map(({ band, value }) => [band, value] as const);
}

const xTicks = (scene: Scene) =>
  scene.panels[0]!.axes.flatMap((a) =>
    a.kind === "axis" && a.scale === "x" ? a.ticks.map((t) => t.label) : [],
  );

/** The item key of each row the chart's marks draw, series by series. */
function itemKeys(model: ChartModel): string[] {
  const marks = model.config.marks as readonly Mark[];
  const items = itemResolver(marks.map((mark, i) => ({ mark, key: mark.spec.id ?? i })));
  return model.series().flatMap((s) => {
    const mark = model.markOf(s)!;
    return Array.from({ length: s.length }, (_, k) =>
      items.keyOfRow(mark.spec.id ?? marks.indexOf(mark), {
        table: mark.table!,
        position: rowOf(s, k),
        series: s,
      }),
    );
  });
}

describe("a missing category as a place", () => {
  it("Novi's case: the missing row takes a band of its own, last, named by the missing text", () => {
    const t = table({ g: category(["A", null, "B"]), v: [1, 2, 3] });
    const fields = [{ match: "g", includeMissingCategory: true, missing: "(none)" }];
    const { report, description } = reported({ fields, marks: [bar(t, { x: "g", y: "v" })] });
    expect(report.marks).toEqual([{ mark: 0, omissions: [] }]);
    expect(description).toContain("v: 3 points, from 1 to 3, last 3.");
    expect(description).not.toContain("Not drawn");
    const { model, scene } = build({ fields, marks: [bar(t, { x: "g", y: "v" })] });
    expect(model.bands.x?.keys).toHaveLength(3);
    expect(model.panels()[0]!.x.categories).toEqual(["A", "B", null]);
    expect(xTicks(scene)).toEqual(["A", "B", "(none)"]);
    expect(barsOf(model, scene)).toEqual([
      [0, 1],
      [1, 3],
      [2, 2],
    ]);
  });

  it("keeps a real category apart from the missing one displayed as its text", () => {
    const t = table({ g: category(["(none)", null, "B"]), v: [1, 2, 3] });
    const shown = (missing: string): ChartConfig => ({
      fields: [{ match: "g", includeMissingCategory: true, missing }],
      marks: [bar(t, { x: "g", y: "v", id: "bars" })],
    });
    const { model, scene } = build(shown("(none)"));
    expect(model.panels()[0]!.x.categories).toEqual(["(none)", "B", null]);
    expect(xTicks(scene)).toEqual(["(none)", "B", "(none)"]);
    const keys = model.bands.x!.keys;
    expect(new Set(keys).size).toBe(3);
    const items = itemKeys(model);
    expect(items).toHaveLength(3);
    expect(new Set(items).size).toBe(3);
    // The category's bar is named by it; the missing one's by its row, whatever text shows it.
    expect(items).toContain('["bars","v","(none)"]');
    const again = build(shown("No group"));
    expect(xTicks(again.scene)).toEqual(["(none)", "B", "No group"]);
    expect(itemKeys(again.model)).toEqual(items);
    expect(again.model.bands.x!.keys).toEqual(keys);
  });

  it("missing text alone changes nothing about grouping", () => {
    const t = table({ g: category(["A", null, "B"]), v: [1, 2, 3] });
    const { report, description } = reported({
      fields: [{ match: "g", missing: "(none)" }],
      marks: [bar(t, { x: "g", y: "v" })],
    });
    expect(report.marks).toEqual([
      {
        mark: 0,
        omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "g" }],
      },
    ]);
    expect(description).toContain("v: 2 points, from 1 to 3, last 3.");
    const { model, scene } = build({
      fields: [{ match: "g", missing: "(none)" }],
      marks: [bar(t, { x: "g", y: "v" })],
    });
    expect(model.panels()[0]!.x.categories).toEqual(["A", "B"]);
    expect(barsOf(model, scene)).toEqual([
      [0, 1],
      [1, 3],
    ]);
  });

  it("null in a category order reserves the missing band there, rows or none", () => {
    const t = table({ g: category(["A", "B"]), v: [1, 3] });
    const { model, scene } = build({
      x: { domain: ["A", null, "B"] },
      fields: [{ match: "g", missing: "(none)" }],
      marks: [bar(t, { x: "g", y: "v" })],
    });
    expect(model.panels()[0]!.x.categories).toEqual(["A", null, "B"]);
    expect(xTicks(scene)).toEqual(["A", "(none)", "B"]);
    expect(barsOf(model, scene)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    // With rows missing the category, they take the reserved band.
    const missing = table({ g: category(["A", null, "B"]), v: [1, 2, 3] });
    const placed = build({
      x: { domain: ["A", null, "B"] },
      marks: [bar(missing, { x: "g", y: "v" })],
    });
    expect(barsOf(placed.model, placed.scene)).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });
});

const KEEP = [{ match: "g", includeMissingCategory: true, missing: "(none)" }];

describe("missing bands a scale reserves", () => {
  it("place the rows of the marks on that scale alone", () => {
    const t = () => table({ g: category(["A", null, "B"]), v: [1, 2, 3] });
    // Subplots of scales of their own: p's list reserves the band, q's does not.
    const { model } = build({
      x: { scope: "panel" },
      panels: panels([{ id: "p", x: { domain: ["A", null] } }, { id: "q" }]),
      marks: [
        bar(t(), { id: "bp", x: "g", y: "v", panel: "p" }),
        bar(t(), { id: "bq", x: "g", y: "v", panel: "q" }),
      ],
    });
    expect(model.panels().map(({ x }) => x.categories)).toEqual([
      ["A", null, "B"],
      ["A", "B"],
    ]);
    expect(model.omissions()).toEqual([
      { mark: "bp", omissions: [] },
      {
        mark: "bq",
        omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "g" }],
      },
    ]);
  });

  it("follow each subplot's own list over the chart's, and repeated marks every list", () => {
    const t = () => table({ g: category(["A", null, "B"]), v: [1, 2, 3] });
    const bands = (config: ChartConfig) =>
      build(config)
        .model.panels()
        .map(({ x }) => x.categories);
    // The chart reserves the band; q's own list leaves it out.
    expect(
      bands({
        x: { scope: "panel", domain: ["A", null] },
        panels: panels([{ id: "p" }, { id: "q", x: { domain: ["B"] } }]),
        marks: [bar(t(), { x: "g", y: "v", panel: "p" }), bar(t(), { x: "g", y: "v", panel: "q" })],
      }),
    ).toEqual([
      ["A", null, "B"],
      ["A", "B"],
    ]);
    // A mark repeated in every subplot places its rows wherever a list reserves the band.
    expect(
      bands({
        x: { scope: "panel" },
        panels: panels([{ id: "p", x: { domain: ["A", null] } }, { id: "q" }]),
        marks: [bar(t(), { x: "g", y: "v", panel: "*" })],
      })[0],
    ).toEqual(["A", null, "B"]);
  });

  it("leave a field without the option out where another field's display keeps it", () => {
    const kept = table({ g: category(["A", null]), v: [1, 2] });
    const other = table({ h: category(["A", null]), w: [3, 4] });
    const { model } = build({
      fields: KEEP,
      marks: [
        bar(kept, { id: "kept", x: "g", y: "v" }),
        bar(other, { id: "other", x: "h", y: "w" }),
      ],
    });
    expect(model.panels()[0]!.x.categories).toEqual(["A", null]);
    expect(model.omissions()).toEqual([
      { mark: "kept", omissions: [] },
      {
        mark: "other",
        omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "h" }],
      },
    ]);
  });
});

describe("series of a missing category", () => {
  const rows = () =>
    table({
      x: [1, 2, 3, 4, 5, 6],
      g: category(["a", null, "b", "a", null, "b"]),
      v: [1, 2, 3, 4, 5, 6],
    });

  it("split rows into a series of their own, last, standing for null", () => {
    const { model } = build({
      fields: KEEP,
      marks: [line(rows(), { id: "l", x: "x", y: "v", series: "g" })],
    });
    const series = model.series();
    expect(series.map((s) => s.key)).toEqual(['["l","a"]', '["l","b"]', '["l",null]']);
    expect(series.map((s) => s.label)).toEqual(["a", "b", "(none)"]);
    expect(series[2]!.entry).toBe('{"field":"g","value":null}');
    expect(series[2]!.length).toBe(2);
    expect(new Set(series.map((s) => s.color)).size).toBe(3);
    expect(referenceOf("series", series[2]!.key, [{ spec: { id: "l" } }])).toEqual({
      mark: "l",
      series: null,
    });
    const entries = model.legendEntries();
    expect(entries.map((e) => [e.key, e.label])).toEqual([
      ['{"field":"g","value":"a"}', "a"],
      ['{"field":"g","value":"b"}', "b"],
      ['{"field":"g","value":null}', "(none)"],
    ]);
    expect(model.omissions()).toEqual([{ mark: "l", omissions: [] }]);
  });

  it("without the option, leave the rows out and count them", () => {
    const { model } = build({
      fields: [{ match: "g", missing: "(none)" }],
      marks: [line(rows(), { id: "l", x: "x", y: "v", series: "g" })],
    });
    expect(model.series().map((s) => s.key)).toEqual(['["l","a"]', '["l","b"]']);
    expect(model.omissions()).toEqual([
      {
        mark: "l",
        omissions: [{ reason: "missing-category", unit: "row", count: 2, field: "g" }],
      },
    ]);
  });

  it('keep a series of the category "null" and one of its text apart from the missing one', () => {
    const t = table({
      x: [1, 2, 3, 4],
      g: category(["null", null, "(none)", ""]),
      v: [1, 2, 3, 4],
    });
    const { model } = build({
      fields: KEEP,
      marks: [bar(t, { id: "b", x: "x", y: "v", series: "g" })],
    });
    const keys = model.series().map((s) => s.key);
    expect(keys).toEqual(['["b","null"]', '["b","(none)"]', '["b",""]', '["b",null]']);
    const entries = model.legendEntries().map((e) => e.key);
    expect(new Set(entries).size).toBe(4);
    expect(entries).toContain('{"field":"g","value":"null"}');
    expect(entries).toContain('{"field":"g","value":null}');
    expect(model.legendEntries().map((e) => e.label)).toEqual(["null", "(none)", "", "(none)"]);
  });

  it("hide and show from the legend by the missing category's entry", () => {
    const { model } = build({
      fields: KEEP,
      marks: [line(rows(), { id: "l", x: "x", y: "v", series: "g" })],
    });
    model.hidden.add('{"field":"g","value":null}');
    model.scene(estimateText);
    const hidden = model.series().filter((s) => model.hidden.has(s.key));
    expect(hidden.map((s) => s.key)).toEqual(['["l",null]']);
    // Hidden by choice, its rows are not omissions.
    expect(model.omissions()).toEqual([{ mark: "l", omissions: [] }]);
    model.hidden.delete('{"field":"g","value":null}');
    model.scene(estimateText);
    expect(model.series().filter((s) => model.hidden.has(s.key))).toEqual([]);
  });

  it("follow a rolling window in which the missing category leaves and returns", () => {
    const t = table({ x: [1, 2, 3], g: category(["a", null, "b"]), v: [1, 2, 3] }, { maxRows: 3 });
    const { model } = build({
      fields: KEEP,
      marks: [line(t, { id: "l", x: "x", y: "v", series: "g" })],
    });
    // Each series and its x values, the missing category's last.
    const drawn = () => {
      model.scene(estimateText);
      return Object.fromEntries(
        model
          .series()
          .map((s) => [s.key, Array.from({ length: s.length }, (_, k) => s.x[rowOf(s, k)])]),
      );
    };
    expect(drawn()).toEqual({ '["l","a"]': [1], '["l","b"]': [3], '["l",null]': [2] });
    t.append({ x: [4, 5], g: ["a", "b"], v: [4, 5] });
    expect(drawn()).toEqual({ '["l","a"]': [4], '["l","b"]': [3, 5] });
    t.append({ x: [6], g: [null], v: [6] });
    expect(drawn()).toEqual({ '["l","a"]': [4], '["l","b"]': [5], '["l",null]': [6] });
    expect(model.series().at(-1)!.key).toBe('["l",null]');
  });

  it("follow the rules as an update changes them", () => {
    const t = table({ g: category(["a", null, "b"]), v: [1, 2, 3] });
    const marks = [bar(t, { id: "b", x: "g", y: "v", series: "g" })];
    const { model } = build({ marks });
    const drawn = (fields: ChartConfig["fields"]) => {
      model.update({ locale: "en-US", timeZone: "UTC", marks, fields });
      model.scene(estimateText);
      return {
        bands: model.panels()[0]!.x.categories,
        series: model.series().map((s) => s.key),
        omitted: model.omissions().map(({ omissions }) => omissions.length),
      };
    };
    expect(drawn(KEEP)).toEqual({
      bands: ["a", "b", null],
      series: ['["b","a"]', '["b","b"]', '["b",null]'],
      omitted: [0],
    });
    expect(drawn([])).toEqual({
      bands: ["a", "b"],
      series: ['["b","a"]', '["b","b"]'],
      omitted: [1],
    });
    expect(drawn(KEEP).bands).toEqual(["a", "b", null]);
  });

  it("leave out a hidden missing series' rows without counting them, whatever else they miss", () => {
    const t = table({ x: category(["a", null]), g: category(["one", null]), v: [1, 2] });
    const { model } = build({
      fields: KEEP,
      marks: [line(t, { id: "l", x: "x", y: "v", series: "g" })],
    });
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "x" },
    ]);
    model.hidden.add('{"field":"g","value":null}');
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });

  it("keep the bands of a field apart from another field named as its cache key might be", () => {
    const t = table({ g: category(["a", null]), "g|m": category(["x", "y"]), v: [1, 2] });
    const { model } = build({
      fields: KEEP,
      panels: panels([{ id: "p" }, { id: "q" }]),
      x: { scope: "panel" },
      marks: [bar(t, { x: "g", y: "v", panel: "p" }), bar(t, { x: "g|m", y: "v", panel: "q" })],
    });
    expect(model.panels().map(({ x }) => x.categories)).toEqual([
      ["a", null],
      ["x", "y"],
    ]);
  });

  it("all-missing input draws one series, and one band", () => {
    const t = table({ x: [1, 2], g: category([null, null]), v: [1, 2] });
    const lines = build({ fields: KEEP, marks: [line(t, { x: "x", y: "v", series: "g" })] }).model;
    expect(lines.series().map((s) => [s.label, s.length])).toEqual([["(none)", 2]]);
    const bars = build({ fields: KEEP, marks: [bar(t, { x: "g", y: "v" })] });
    expect(bars.model.panels()[0]!.x.categories).toEqual([null]);
    expect(barsOf(bars.model, bars.scene)).toEqual([
      [0, 1],
      [0, 2],
    ]);
  });
});

describe("items of a missing category", () => {
  const t = () => table({ g: category(["a", null, "b", null, "(none)"]), v: [1, 2, 3, 4, 5] });
  const entries = (model: ChartModel) => model.legendEntries().map((e) => [e.key, e.label]);

  it("give a pie a slice of its own, named by the missing text, and hide it by its entry", () => {
    const { model } = build({
      fields: KEEP,
      marks: [pie(t(), { id: "p", category: "g", value: "v" })],
    });
    expect(entries(model)).toEqual([
      ['{"field":"g","value":null}', "(none)"],
      ['{"field":"g","value":"(none)"}', "(none)"],
      ['{"field":"g","value":"b"}', "b"],
      ['{"field":"g","value":"a"}', "a"],
    ]);
    expect(model.omissions()).toEqual([{ mark: "p", omissions: [] }]);
    const { description } = reported({
      fields: KEEP,
      marks: [pie(t(), { category: "g", value: "v" })],
    });
    expect(description).toContain("4 slices totaling 15");
    expect(description).toContain("(none) 40%, (none) 33.3%");
    // Hidden by its entry, the missing slice leaves; the real "(none)" stays.
    const slices = (scene: Scene) =>
      scene.panels[0]!.marks.flatMap((m) => (m.kind === "arc" ? [(m as ArcGeometry).count] : []));
    expect(slices(model.scene(estimateText))).toEqual([4]);
    model.hidden.add('{"field":"g","value":null}');
    expect(slices(model.scene(estimateText))).toEqual([3]);
    expect(model.omissions()).toEqual([{ mark: "p", omissions: [] }]);
  });

  it("without the option, leave a pie's missing rows out and count them", () => {
    const fields = [{ match: "g", missing: "(none)" }];
    const { model } = build({ fields, marks: [pie(t(), { id: "p", category: "g", value: "v" })] });
    expect(entries(model).map(([key]) => key)).not.toContain('{"field":"g","value":null}');
    expect(model.omissions()).toEqual([
      { mark: "p", omissions: [{ reason: "missing-category", unit: "row", count: 2, field: "g" }] },
    ]);
  });

  it("give a funnel a stage of its own, after the others", () => {
    const { model } = build({
      fields: KEEP,
      marks: [funnel(t(), { id: "f", category: "g", value: "v", color: "g" })],
    });
    expect(entries(model)).toEqual([
      ['{"field":"g","value":"a"}', "a"],
      ['{"field":"g","value":"b"}', "b"],
      ['{"field":"g","value":"(none)"}', "(none)"],
      ['{"field":"g","value":null}', "(none)"],
    ]);
    expect(model.omissions()).toEqual([{ mark: "f", omissions: [] }]);
  });
});

describe("panels of a missing category", () => {
  const t = () =>
    table({
      x: [1, 2, 3, 4, 5, 6],
      g: category(["a", null, "b", "a", null, "b"]),
      h: category(["p", "q", null, "p", "q", null]),
      v: [1, 2, 3, 4, 5, 6],
    });

  it("facet by a field into a panel of its missing category, keyed as a grid keys it", () => {
    const { model } = build({
      fields: KEEP,
      facet: facet("g"),
      marks: [line(t(), { id: "l", x: "x", y: "v" })],
    });
    expect(model.panels().map((p) => p.key)).toEqual(["a", "b", "[null]"]);
    expect(model.omissions()).toEqual([{ mark: "l", omissions: [] }]);
    const { description } = reported({
      fields: KEEP,
      facet: facet("g"),
      marks: [line(t(), { x: "x", y: "v" })],
    });
    expect(description).toContain("Panels by g: a, b, (none).");
    // Without the option, the rows are left out and counted.
    const plain = build({
      facet: facet("g"),
      marks: [line(t(), { id: "l", x: "x", y: "v" })],
    }).model;
    expect(plain.panels().map((p) => p.key)).toEqual(["a", "b"]);
    expect(plain.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 2, field: "g" },
    ]);
  });

  it("facet by two fields, each keeping its missing category", () => {
    const fields = [{ match: { field: ["g", "h"] }, includeMissingCategory: true }];
    const { model } = build({
      fields,
      facet: facet({ row: "g", column: "h" }),
      marks: [line(t(), { x: "x", y: "v" })],
    });
    const keys = model.panels().map((p) => p.key);
    expect(keys).toHaveLength(9);
    expect(keys.slice(-3)).toEqual(['[null,"p"]', '[null,"q"]', "[null,null]"]);
    // Kept for one field, the other's missing rows are left out.
    const one = build({
      fields: KEEP,
      facet: facet({ row: "g", column: "h" }),
      marks: [line(t(), { id: "l", x: "x", y: "v" })],
    }).model;
    expect(one.panels().map((p) => p.key)).not.toContain('["a",null]');
    expect(one.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 2, field: "h" },
    ]);
  });

  it("keeps missing facet panels apart from every escaped string identity", () => {
    const values = ["[null]", '["[null]"]', "", "null", null];
    const named = table({
      x: values.map((_, i) => i),
      g: category(values),
      v: values.map((_, i) => i + 1),
    });
    const { model, scene } = build(
      { fields: KEEP, facet: facet("g"), marks: [bar(named, { x: "x", y: "v" })] },
      900,
      1800,
    );
    const keys = model.panels().map((p) => p.key);
    expect(new Set(keys).size).toBe(values.length);
    expect(keys).toEqual([
      JSON.stringify([values[0]]),
      JSON.stringify([values[1]]),
      "",
      "null",
      "[null]",
    ]);
    for (const [i, key] of keys.entries()) {
      const series = panelSeries(model, key)[0]!;
      expect(Array.from(series.rows!)).toEqual([i]);
      const found = positionOf(model, series.key, 0, key)!;
      expect(found.panel).toBe(key);
      const rects = scene.panels[i]!.marks.filter((m): m is RectGeometry => m.kind === "rect");
      expect(rects.reduce((n, r) => n + r.count, 0)).toBe(1);
    }
  });

  it("give each panel's own band scale the missing band only where the panel draws it", () => {
    const { model } = build({
      fields: KEEP,
      x: { scope: "panel" },
      facet: facet("h"),
      marks: [bar(t(), { x: "g", y: "v" })],
    });
    expect(model.panels().map((p) => p.x.categories)).toEqual([["a"], [null]]);
  });
});

describe("colors of a missing category", () => {
  const t = () => table({ x: [1, 2, 3, 4], g: category(["a", null, "b", null]), v: [1, 2, 3, 4] });
  const colors = (model: ChartModel) =>
    Object.fromEntries(model.series().map((s) => [s.key, s.color]));

  it("take the field's missing color, for series and for points' keys", () => {
    const fields = [
      { match: "g", includeMissingCategory: true, missing: { text: "(none)", color: "#888888" } },
    ];
    const lines = build({
      fields,
      marks: [line(t(), { id: "l", x: "x", y: "v", series: "g" })],
    }).model;
    expect(colors(lines)['["l",null]']).toBe("#888888");
    const points = build({
      fields,
      marks: [point(t(), { id: "p", x: "x", y: "v", color: "g" })],
    }).model;
    expect(points.legendEntries().at(-1)).toMatchObject({
      key: '{"field":"g","value":null}',
      label: "(none)",
      color: "#888888",
    });
  });

  it("take null's place in a named scale's domain, or its unknown; \"null\" in a map is a category", () => {
    const fields = [{ match: "g", includeMissingCategory: true }];
    const listed = build({
      fields,
      scales: { color: { type: "ordinal", domain: ["b", null, "a"], map: { null: "#ff0000" } } },
      marks: [line(t(), { id: "l", x: "x", y: "v", series: "g" })],
    }).model;
    const second = colors(listed)['["l",null]'];
    expect(second).not.toBe("#ff0000");
    expect(listed.legendEntries().map((e) => [e.key, e.color])).toEqual([
      ['{"scale":"color","value":"b"}', colors(listed)['["l","b"]']],
      ['{"scale":"color","value":null}', second],
      ['{"scale":"color","value":"a"}', colors(listed)['["l","a"]']],
    ]);
    const unlisted = build({
      fields,
      scales: { color: { type: "ordinal", domain: ["b", "a"], unknown: "#00ff00" } },
      marks: [line(t(), { id: "l", x: "x", y: "v", series: "g" })],
    }).model;
    expect(colors(unlisted)['["l",null]']).toBe("#00ff00");
  });
});

describe("cells of a missing category", () => {
  it("give a heatmap a row and a column of the missing categories, its cells counted as drawn", () => {
    const t = () =>
      table({
        g: category(["a", null, "b", "b"]),
        h: category(["p", "q", null, "q"]),
        v: [1, 2, 3, 4],
      });
    const fields = [{ match: { field: ["g", "h"] }, includeMissingCategory: true }];
    const { model } = build({ fields, marks: [heatmap(t(), { x: "g", y: "h", color: "v" })] });
    const { x, y } = model.panels()[0]!;
    expect([x.categories, y.categories]).toEqual([
      ["a", "b", null],
      ["p", "q", null],
    ]);
    expect(model.omissions()[0]!.omissions).toEqual([]);
    const plain = build({ marks: [heatmap(t(), { x: "g", y: "h", color: "v" })] }).model;
    expect(plain.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "g" },
      { reason: "missing-category", unit: "row", count: 1, field: "h" },
    ]);
  });
});

describe("marks of rows colored by a missing category", () => {
  it("draw points without a series of it in the field's missing color", () => {
    const t = table({ x: [1, 2], y: [1, 2], g: category(["a", null]) });
    const fields = [
      { match: "g", includeMissingCategory: true, missing: { text: "(none)", color: "#888888" } },
    ];
    const { model, scene } = build({
      fields,
      marks: [point(t, { id: "p", x: "x", y: "y", color: "g", series: false })],
    });
    expect(
      scene.panels[0]!.marks.flatMap((m) =>
        m.kind === "point" ? [(m as PointGeometry).count] : [],
      ),
    ).toEqual([2]);
    expect(model.omissions()[0]!.omissions).toEqual([]);
    const { svg, description } = reported({
      fields,
      marks: [point(t, { x: "x", y: "y", color: "g", series: false })],
    });
    expect(description).toContain("Color shows g: a, (none).");
    expect(svg).toContain("#888888");
  });

  it("take no palette place for a missing category no row holds", () => {
    const t = (field: string) => table({ x: [1], y: [1], [field]: category(["a"]) });
    const colors = (fields: ChartConfig["fields"]) => {
      const { scene } = build({
        fields,
        marks: [
          point(t("g"), { x: "x", y: "y", color: "g", series: false }),
          point(t("h"), { x: "x", y: "y", color: "h", series: false }),
        ],
      });
      return scene.panels[0]!.marks.flatMap((m) => {
        const colors = m.kind === "point" ? (m as PointGeometry).colors : undefined;
        return colors ? Array.from(colors.index, (i) => colors.palette[i]) : [];
      });
    };
    expect(colors(KEEP)).toEqual(colors([]));
  });

  it("stand lines colored by a field missing throughout for its missing category", () => {
    const t = table({
      x: [1, 2, 3, 4],
      s: category(["a", "a", "b", "b"]),
      g: category([null, null, null, null]),
      v: [1, 2, 3, 4],
    });
    const { model } = build({
      fields: KEEP,
      scales: { color: { type: "ordinal", domain: [null] } },
      marks: [line(t, { id: "l", x: "x", y: "v", series: "s", encode: { color: { field: "g" } } })],
    });
    expect(model.series().map((s) => s.entry)).toEqual([
      '{"scale":"color","value":null}',
      '{"scale":"color","value":null}',
    ]);
    expect(model.legendEntries().map((e) => [e.key, e.label])).toEqual([
      ['{"scale":"color","value":null}', "(none)"],
    ]);
    model.hidden.add('{"scale":"color","value":null}');
    model.scene(estimateText);
    expect(model.series().filter((s) => model.hidden.has(s.key))).toHaveLength(2);
  });

  it("give histograms no series of it: they leave its rows out", () => {
    const t = table({ v: [1, 2, 3, 4], g: category(["a", null, "b", "null"]) });
    const { model } = build({ fields: KEEP, marks: [histogram(t, { x: "v", series: "g" })] });
    expect(model.series().map((s) => s.key)).toEqual(['[0,"a"]', '[0,"b"]', '[0,"null"]']);
  });
});

describe("bands of a missing category across tables", () => {
  it("share one missing band, last, between tables of different dictionaries", () => {
    const one = table({ g: category(["b", null]), v: [1, 2] });
    const two = table({ g: category([null, "c", "a"]), v: [3, 4, 5] });
    const { model, scene } = build({
      fields: KEEP,
      marks: [bar(one, { x: "g", y: "v" }), bar(two, { x: "g", y: "v" })],
    });
    expect(model.panels()[0]!.x.categories).toEqual(["b", "c", "a", null]);
    expect(xTicks(scene)).toEqual(["b", "c", "a", "(none)"]);
  });
});

describe("a grid, a pivot, and a chart over one source", () => {
  it("write the missing category alike, keyed apart from a real category of its text", () => {
    const t = table({
      region: category(["eu", null, "(none)", "eu", null]),
      service: category(["api", "web", null, "api", "(none)"]),
      ms: [1, 2, 3, 4, 5],
    });
    const rules: FieldDisplays = [
      { match: { field: ["region", "service"] }, includeMissingCategory: true, missing: "(none)" },
    ];
    const view = rowView(t);
    // Groups and pivots keep the missing key, null, whatever the displays say.
    const groups = groupRows(view, { by: ["region"], ops: { n: count() } });
    const keys = () => [0, 1, 2].map((g) => groups.keyOf(g, 0));
    expect(keys()).toEqual([["eu"], [null], ["(none)"]]);
    const grid = createGridModel({
      data: view,
      groups,
      columns: [{ field: "ms" }],
      fields: compileFields(rules),
    });
    grid.setViewport(400, 300);
    expect(
      [null, "(none)", "eu"].map((key) => grid.textAt(grid.rowIndexOfGroup([key]), 0)),
    ).toEqual(["(none) (2)", "(none) (1)", "eu (2)"]);
    const pivot = pivotRows(view, { rows: "region", pivot: "service", ops: { n: count() } });
    const pivoted = createPivotGridModel({
      data: pivot,
      fields: compileFields(rules),
      locale: "en-US",
    });
    pivoted.setViewport(800, 300);
    const columns = pivoted.columns.slice(1);
    expect(columns.map(({ title }) => title)).toEqual(["api", "web", "(none)", "(none)"]);
    expect(new Set(columns.map(({ id }) => id)).size).toBe(4);
    expect(Array.from({ length: pivoted.rowCount }, (_, row) => pivoted.textAt(row, 0))).toEqual([
      "eu",
      "(none)",
      "(none)",
    ]);
    // A chart of the rows and one of the pivot's row totals band them alike.
    const { model, scene } = build({
      fields: rules,
      marks: [bar(view, { x: "region", y: "ms" }), bar(pivot.rowTable, { x: "region", y: "n" })],
    });
    expect(model.panels()[0]!.x.categories).toEqual(["eu", "(none)", null]);
    expect(xTicks(scene)).toEqual(["eu", "(none)", "(none)"]);
    expect(model.omissions().flatMap(({ omissions }) => omissions)).toEqual([]);
    expect(keys()).toEqual([["eu"], [null], ["(none)"]]);
  });
});
