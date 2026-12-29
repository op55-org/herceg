// The order of bands on category axes: the first table's dictionary order by
// default, which views and groups do not change; `domain` lists categories in
// the order their bands take, each keeping its band without rows, with the
// categories it leaves out after them.
import { describe, expect, it } from "vitest";
import { sum } from "../../src/data/aggregations.ts";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { groupRows } from "../../src/data/groups.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { inset, panel } from "../../src/layout.ts";
import type { Polyline } from "../../src/lod/polyline.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { dendrogram } from "../../src/marks/dendrogram.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { surface } from "../../src/marks/surface.ts";
import { facet } from "../../src/model/facet.ts";
import { needsGuides } from "../../src/model/guides.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { Picker } from "../../src/model/pick.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { AreaGeometry, LineGeometry, RectGeometry, Scene } from "../../src/scene/scene.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";
import { cellOf, positionOf, readKeys, stopsOf } from "../helpers/keyboard.ts";
import { pickKit } from "../helpers/picker.ts";
import { xScale } from "../helpers/scales.ts";

const build = building();

const REGIONS = ["North", "South", "East", "West"];

/** Two years of sales by region, each region's rows in REGIONS order. */
const sales = () =>
  table({
    region: category([...REGIONS, ...REGIONS]),
    year: category(["2024", "2024", "2024", "2024", "2025", "2025", "2025", "2025"]),
    revenue: [1, 2, 3, 4, 5, 6, 7, 8],
  });

/** Each bar a panel draws, left to right: its category and its height in values. */
function barsOf(model: ChartModel, scene: Scene, panel = 0) {
  const { x, y } = model.panels()[panel]!;
  return scene.panels[panel]!.marks.filter((m): m is RectGeometry => m.kind === "rect")
    .flatMap((rect) =>
      Array.from({ length: rect.count }, (_, k) => {
        const [left, top, width, height] = rect.rects.subarray(k * 4, k * 4 + 4);
        const band = Math.round(x.invert(left! + width! / 2));
        return {
          center: left! + width! / 2,
          category: x.categories![band]!,
          value: Math.round(Math.abs(y.invert(top!) - y.invert(top! + height!)) * 1000) / 1000,
        };
      }),
    )
    .sort((a, b) => a.center - b.center)
    .map(({ category, value }) => [category, value] as const);
}

/** A band's center on x, by its category. */
const center = (model: ChartModel, category: string, panel = 0) => {
  const { x } = model.panels()[panel]!;
  return x.map(x.categories!.indexOf(category));
};

it("measures few of a long axis' labels, and those of categories added", () => {
  const data = table({
    name: Array.from({ length: 30_000 }, (_, i) => `item ${i}`),
    value: Float64Array.from({ length: 30_000 }, (_, i) => i),
  });
  const model = new ChartModel({ marks: [bar(data, { x: "name", y: "value" })] });
  model.setSize(600, 300, 1);
  let measured = 0;
  const measure = (text: string, font: string) => {
    measured++;
    return estimateText(text, font);
  };
  const widest = () => {
    measured = 0;
    return model.scene(measure).panels[0]!.axes.find((axis) => axis.side === "bottom")!.ticks
      .length;
  };
  const before = widest();
  data.append({ name: ["one"], value: [1] });
  expect(widest()).toBe(before);
  expect(measured).toBeLessThan(200);
  // One much wider than the others leaves room for fewer.
  data.append({ name: ["a category of a long name"], value: [1] });
  expect(widest()).toBeLessThan(before);
  expect(measured).toBeLessThan(200);
});

describe("bands on category axes", () => {
  contractTest("axis.bands.order.default", () => {
    // The first table's dictionary order, whatever order a view sorts its rows in.
    const ranked = table({ name: category(["a", "b", "c"]), value: [1, 3, 2] });
    const sorted = rowView(ranked, { sort: [{ field: "value", order: "descending" }] });
    const { model } = build({ marks: [bar(sorted, { x: "name", y: "value" })] });
    expect(xScale(model)!.categories).toEqual(["a", "b", "c"]);
    // A second mark's categories follow the first's.
    const more = table({ name: category(["d", "b"]), value: [4, 5] });
    const both = build({
      marks: [bar(ranked, { x: "name", y: "value" }), line(more, { x: "name", y: "value" })],
    });
    expect(xScale(both.model)!.categories).toEqual(["a", "b", "c", "d"]);
  });

  contractTest("axis.bands.order.listed", () => {
    const { model, scene } = build({
      x: { domain: ["West", "East", "South", "North"] },
      marks: [bar(sales(), { x: "region", y: "revenue", series: "year" })],
    });
    expect(xScale(model)!.categories).toEqual(["West", "East", "South", "North"]);
    const bars = barsOf(model, scene);
    expect(bars.map(([region]) => region)).toEqual([
      "West",
      "West",
      "East",
      "East",
      "South",
      "South",
      "North",
      "North",
    ]);
    // On y, the listed order runs from the top.
    const across = build({
      y: { domain: ["West", "North"] },
      marks: [bar(sales(), { x: "revenue", y: "region" })],
    }).model;
    const { y } = across.panels()[0]!;
    expect(y.categories).toEqual(["West", "North", "South", "East"]);
    expect(y.map(0)).toBeLessThan(y.map(1));
    // Options in code are not checked as specs are (validateSpec refuses
    // the repeat): a category listed twice keeps its first place.
    const twice = build({
      x: { domain: ["West", "North", "West"] },
      marks: [bar(sales(), { x: "region", y: "revenue" })],
    }).model;
    expect(xScale(twice)!.categories).toEqual(["West", "North", "South", "East"]);
  });

  contractTest("axis.bands.order.empty", () => {
    // A category without rows keeps its band, as wide as the others, with nothing in it.
    const { model, scene } = build({
      x: { domain: ["North", "South", "Central", "East", "West"] },
      marks: [bar(sales(), { x: "region", y: "revenue" })],
    });
    const x = xScale(model)!;
    expect(x.categories).toEqual(["North", "South", "Central", "East", "West"]);
    expect([...new Set(barsOf(model, scene).map(([region]) => region))]).toEqual([
      "North",
      "South",
      "East",
      "West",
    ]);
    expect(x.map(2) - x.map(1)).toBeCloseTo(x.map(3) - x.map(2), 6);
    // A chart whose rows all leave keeps every listed band.
    const none = rowView(sales(), { filter: false });
    const empty = build({
      x: { domain: REGIONS },
      marks: [bar(none, { x: "region", y: "revenue" })],
    });
    expect(xScale(empty.model)!.categories).toEqual(REGIONS);
  });

  contractTest("axis.bands.order.unlisted", () => {
    // Categories the list leaves out follow it, in the order they take without it.
    const { model } = build({
      x: { domain: ["East"] },
      marks: [bar(sales(), { x: "region", y: "revenue" })],
    });
    expect(xScale(model)!.categories).toEqual(["East", "North", "South", "West"]);
  });

  contractTest("axis.bands.order.groups", () => {
    // Groups a filter empties leave their table and come back in the place
    // their keys first took; bars over a listed domain stay where they were.
    const rows = rowView(sales());
    const byRegion = groupRows(rows, { by: ["region"], ops: { revenue: sum("revenue") } });
    const byYear = groupRows(rows, { by: ["year"], ops: { revenue: sum("revenue") } });
    const draw = (listed: boolean) => {
      const regions = build({
        x: listed ? { domain: REGIONS } : {},
        marks: [bar(byRegion.table, { x: "region", y: "revenue" })],
      });
      const years = build({
        x: listed ? { domain: ["2024", "2025"] } : {},
        marks: [bar(byYear.table, { x: "year", y: "revenue" })],
      });
      return {
        regions: xScale(regions.model)!.categories,
        years: xScale(years.model)!.categories,
        bars: barsOf(regions.model, regions.scene),
      };
    };
    const before = draw(true);
    expect(before.regions).toEqual(REGIONS);
    expect(before.bars).toEqual([
      ["North", 6],
      ["South", 8],
      ["East", 10],
      ["West", 12],
    ]);
    rows.setQuery({ filter: col("year").eq("2025").and(col("region").eq("West")) });
    const filtered = draw(true);
    expect(filtered.regions).toEqual(REGIONS);
    expect(filtered.bars).toEqual([["West", 8]]);
    rows.setQuery({ filter: true });
    const cleared = draw(true);
    expect(cleared).toEqual(before);
    // Without a domain too, the groups are back in their places.
    expect(draw(false).regions).toEqual(REGIONS);
    expect(draw(false).years).toEqual(["2024", "2025"]);
  });

  contractTest("axis.bands.order.ranked", () => {
    // Ranked bars: the domain lists the categories in the order of a view sorted by value.
    const ranked = table({ name: category(["a", "b", "c"]), value: [1, 3, 2] });
    const sorted = rowView(ranked, { sort: [{ field: "value", order: "descending" }] });
    const { indices, length } = sorted.read();
    const positions = indices?.subarray(0, length) ?? Array.from({ length }, (_, i) => i);
    const domain = Array.from(positions).flatMap((row) => ranked.value("name", row) ?? []);
    const { model, scene } = build({
      x: { domain },
      marks: [bar(ranked, { x: "name", y: "value" })],
    });
    expect(barsOf(model, scene)).toEqual([
      ["b", 3],
      ["c", 2],
      ["a", 1],
    ]);
  });

  contractTest("axis.bands.order.marks", () => {
    // Every mark on the axis takes the listed order: points, lines, heatmap cells.
    const data = sales();
    const { model } = build({
      x: { domain: ["West", "North"] },
      y: { domain: ["2025", "2024"] },
      marks: [heatmap(data, { x: "region", y: "year", color: "revenue" })],
    });
    const { x, y } = model.panels()[0]!;
    expect([x.categories, y.categories]).toEqual([
      ["West", "North", "South", "East"],
      ["2025", "2024"],
    ]);
    const marks = build({
      x: { domain: ["West", "East", "South", "North"] },
      marks: [
        point(data, { x: "region", y: "revenue", series: "year" }),
        line(data, { x: "region", y: "revenue", series: "year" }),
      ],
    }).model;
    // The line runs through its bands in their order: West first.
    const at = marks.inspect(center(marks, "West"), 150, "nearest-x")!;
    expect(at.label).toBe("West");
    expect(at.points.map(({ value }) => value)).toEqual([4, 8, 4, 8]);
  });

  contractTest("axis.bands.order.panels", () => {
    // Facets share the chart's order; panels with scales of their own keep
    // every listed band, those their rows lack too, in the listed order.
    const data = sales();
    const shared = build({
      x: { domain: ["West", "East", "South", "North"] },
      facet: facet("year"),
      marks: [bar(data, { x: "region", y: "revenue" })],
    }).model;
    expect(shared.panels().map(({ x }) => x.categories)).toEqual([
      ["West", "East", "South", "North"],
      ["West", "East", "South", "North"],
    ]);
    const half = rowView(data, {
      filter: col("year")
        .eq("2024")
        .and(col("region").isIn("North", "South"))
        .or(col("year").eq("2025")),
    });
    const own = build({
      x: { domain: ["South", "Central"], scope: "column" },
      facet: facet("year"),
      marks: [bar(half, { x: "region", y: "revenue" })],
    }).model;
    expect(own.panels().map(({ x }) => x.categories)).toEqual([
      ["South", "Central", "North"],
      ["South", "Central", "North", "East", "West"],
    ]);
    // Subplots: a panel's own list orders its axis; the chart's lists join them in one order.
    const subplots = build({
      panels: panels([
        { id: "a", x: { domain: ["West", "North"] } },
        { id: "b", x: { domain: ["2025"] } },
      ]),
      marks: [
        bar(data, { x: "region", y: "revenue", panel: "a" }),
        bar(data, { x: "year", y: "revenue", panel: "b" }),
      ],
    }).model;
    expect(subplots.panels().map(({ x }) => x.categories)).toEqual([
      ["West", "North", "South", "East"],
      ["2025", "2024"],
    ]);
    expect(() =>
      build({
        panels: panels([
          { id: "a", x: { domain: ["West", "North"] } },
          { id: "b", x: { domain: ["North", "West"] } },
        ]),
        marks: [
          bar(data, { x: "region", y: "revenue", panel: "a" }),
          bar(data, { x: "region", y: "revenue", panel: "b" }),
        ],
      }),
    ).toThrow(
      'panels: the x domains list "North" before "West" and after it; list the categories in one order',
    );
    // Lists that one order keeps join in it, though none lists all its
    // categories, and every panel takes it: b, which r lists before c, falls
    // between p's a and c. A category a list repeats keeps its first place.
    const letters = table({ k: category(["a", "b", "c"]), v: [1, 2, 3] });
    const joined = build({
      panels: panels([
        { id: "p", x: { domain: ["a", "c"] } },
        { id: "q", x: { domain: ["b", "c", "b"] } },
        { id: "r", x: { domain: ["a", "b"] } },
      ]),
      marks: ["p", "q", "r"].map((id) => bar(letters, { x: "k", y: "v", panel: id })),
    }).model;
    expect(joined.panels().map(({ x }) => x.categories)).toEqual([
      ["a", "b", "c"],
      ["a", "b", "c"],
      ["a", "b", "c"],
    ]);
    // An inset beside its parent: each panel's bands in the one order.
    const inner = build({
      panels: panels(
        panel({ id: "main", x: { domain: ["West", "North"] } }, [inset({ id: "zoom" })]),
      ),
      marks: [
        bar(data, { x: "region", y: "revenue", panel: "main" }),
        bar(rowView(data, { filter: col("region").eq("North") }), {
          x: "region",
          y: "revenue",
          panel: "zoom",
        }),
      ],
    }).model;
    expect(inner.panels().map(({ x }) => x.categories)).toEqual([
      ["West", "North", "South", "East"],
      ["North"],
    ]);
  });

  contractTest("axis.bands.order.inspect", () => {
    // Inspection, the keyboard, and picking read bands in the listed order.
    const { model } = build({
      x: { domain: ["West", "East", "South", "North"] },
      marks: [
        bar(sales(), { id: "bars", x: "region", y: "revenue", series: "year", dodge: false }),
      ],
    });
    const at = model.inspect(center(model, "East"), 150, "nearest-x")!;
    expect([at.label, at.points.map(({ value }) => value)]).toEqual(["East", [3, 7]]);
    const steps = readKeys(model, ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"]);
    expect(steps.map((read) => read.split(".")[0])).toEqual(["West", "East", "South", "North"]);
    const { y } = model.panels()[0]!;
    const picked = new Picker(pickKit).pick(model, {
      x: center(model, "South"),
      y: y.map(1),
      slop: 4,
    });
    const part = picked?.item.part;
    expect(part?.kind === "row" ? sales().value("region", part.position) : undefined).toBe("South");
  });

  contractTest("axis.bands.order.static", () => {
    // A static export orders bands as the live model does.
    const config: ChartConfig = {
      x: { domain: ["West", "Central", "North"] },
      marks: [bar(sales(), { x: "region", y: "revenue" })],
    };
    const svg = renderToSVG({ ...config, width: 600, height: 300 });
    const labels = [...svg.matchAll(/<text[^>]*>(North|South|East|West|Central)<\/text>/g)].map(
      (m) => m[1],
    );
    expect(labels).toEqual(xScale(build(config).model)!.categories);
  });

  contractTest("axis.bands.order.spec", () => {
    // Specs take the list; it orders the axis as options do.
    const spec = {
      version: 1,
      data: { sales: { columns: { region: ["a", "b", "c"], v: [1, 2, 3] } } },
      x: { domain: ["c", "zzz", "a"] },
      marks: [{ type: "bar", data: "sales", x: "region", y: "v" }],
    };
    expect(() => validateSpec(spec)).not.toThrow();
    const { config } = loadSpec(spec as never, []);
    const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config });
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    expect(xScale(model)!.categories).toEqual(["c", "zzz", "a", "b"]);
  });

  contractTest("axis.bands.order.three-d", () => {
    // 3D category axes take the listed order too.
    const svg = renderToSVG({
      width: 600,
      height: 600,
      x: { domain: ["West", "North"] },
      marks: [surface(sales(), { x: "region", y: "year", z: "revenue" })],
    });
    const labels = [...svg.matchAll(/>(North|South|East|West)</g)].map((m) => m[1]);
    expect([...new Set(labels)]).toEqual(["West", "North", "South", "East"]);
  });

  contractTest("axis.bands.order.refused", () => {
    const bars = [bar(sales(), { x: "region", y: "revenue" })];
    const refused = (config: ChartConfig) => () => build(config);
    expect(refused({ x: { domain: [0, 3] }, marks: bars })).toThrow(
      "chart x.domain: the axis shows categories; list them in order, or drop domain",
    );
    expect(refused({ y: { domain: ["North"] }, marks: bars })).toThrow(
      "chart y.domain: the axis shows numbers or times; give its two ends, or drop domain",
    );
    const numbers = table({ t: [0, 1, 2], v: [1, 2, 3] });
    expect(
      refused({
        x: { domain: ["a"] },
        y: { domain: ["a"] },
        marks: [heatmap(numbers, { x: "t", y: "v", color: "v", xBanded: true, yBanded: true })],
      }),
    ).toThrow("chart x.domain: the axis shows bands of numbers or times; drop domain");
    // Before the first row too, in the chart or a subplot.
    const none = table({ t: new Float64Array(0), v: new Float64Array(0) });
    const empty = { x: "t", y: "v", color: "v", xBanded: true } as const;
    expect(refused({ x: { domain: ["a"] }, marks: [heatmap(none, empty)] })).toThrow(
      "chart x.domain: the axis",
    );
    expect(
      refused({
        x: { scope: "panel" },
        panels: panels([{ id: "one", x: { domain: ["a"] } }, { id: "two" }]),
        marks: [
          heatmap(none, { ...empty, panel: "one" }),
          heatmap(numbers, { x: "t", y: "v", color: "v", panel: "two" }),
        ],
      }),
    ).toThrow("panels[0].x.domain: the axis shows bands of numbers or times");
    // Only on the scale the list orders: a subplot with an x of its own bands
    // numbers beside one listing categories; in the same subplot, it is refused.
    const cells = heatmap(numbers, { x: "t", y: "v", color: "v", xBanded: true, panel: "two" });
    const regions = bar(sales(), { x: "region", y: "revenue", panel: "one" });
    const ordered = { id: "one", x: { domain: ["West", "North"] } };
    const apart = build({
      x: { scope: "panel" },
      panels: panels([ordered, { id: "two" }]),
      marks: [regions, cells],
    }).model;
    expect(apart.panels().map(({ x }) => x.categories?.slice(0, 2))).toEqual([
      ["West", "North"],
      ["0", "1"],
    ]);
    expect(
      refused({
        x: { scope: "panel" },
        panels: panels([ordered, { id: "two", x: { domain: ["a"] } }]),
        marks: [regions, cells],
      }),
    ).toThrow("panels[1].x.domain: the axis shows bands of numbers or times; drop domain");
    // A y every subplot shares takes its first panel's settings, as x does.
    const across = (y: object) => ({
      y: { scope: "chart" as const, domain: [0, 100] as const },
      panels: panels([
        { id: "p", y },
        { id: "q", y },
      ]),
      marks: ["p", "q"].map((id) => bar(sales(), { x: "revenue", y: "region", panel: id })),
    });
    expect(
      build(across({ domain: ["West", "North"] }))
        .model.panels()
        .map(({ y }) => y.categories),
    ).toEqual([
      ["West", "North", "South", "East"],
      ["West", "North", "South", "East"],
    ]);
    expect(refused(across({ domain: [0, 3] }))).toThrow(
      "chart y.domain: the axis shows categories; list them in order, or drop domain",
    );
    // ...from the first panel drawing on that side: p draws only on the right.
    const letters = table({ k: category(["a", "b"]), v: [1, 2] });
    const sides = build({
      y: { scope: "chart", domain: [0, 100] },
      panels: panels([{ id: "p" }, { id: "q", y: { domain: ["b", "a"] } }]),
      marks: [
        bar(letters, { x: "v", y: "v", axis: "right", panel: "p" }),
        bar(letters, { x: "v", y: "k", panel: "q" }),
      ],
    }).model;
    expect(sides.panels()[1]!.y.categories).toEqual(["b", "a"]);
    // A list on the left y of a panel drawing only on the right orders nothing.
    const unused = build({
      y: { scope: "chart" },
      panels: panels([
        { id: "p", y: { domain: ["a", "b"] } },
        { id: "q", y: { domain: ["b", "a"] } },
      ]),
      marks: [
        bar(letters, { x: "v", y: "v", axis: "right", panel: "p" }),
        bar(letters, { x: "v", y: "k", panel: "q" }),
      ],
    }).model;
    expect(unused.panels()[1]!.y.categories).toEqual(["b", "a"]);
    // A list in one panel leaves another's bands of numbers rising.
    const rising = (own?: { domain: string[] }) => {
      const { model } = build({
        panels: panels([own ? { id: "p", y: own } : { id: "p" }, { id: "q" }]),
        marks: [
          bar(rowView(letters, { filter: false }), { x: "v", y: "k", panel: "p" }),
          heatmap(table({ x: [0, 1], y: [1, 2], v: [1, 2] }), {
            x: "x",
            y: "y",
            color: "v",
            yBanded: true,
            panel: "q",
          }),
        ],
      });
      const scale = model.panels()[1]!.y;
      return scale.map(0) > scale.map(1);
    };
    expect([rising(), rising({ domain: ["b", "a"] })]).toEqual([true, true]);
    // Scales of the chart's own are continuous.
    expect(() =>
      renderToSVG({
        width: 400,
        height: 300,
        scales: { depth: { type: "linear", domain: ["a"] } },
        marks: [line(numbers, { x: { field: "t", scale: "depth" }, y: "v" })],
      }),
    ).toThrow(
      expect.objectContaining({
        name: "ChartError",
        code: "invalid-option",
        path: "scales.depth.domain",
        message:
          "chart scales.depth.domain: the axis shows numbers or times; give its two ends, or drop domain",
      }),
    );
    expect(() =>
      renderToSVG({
        width: 400,
        height: 300,
        x: { domain: [0, 1] },
        marks: [surface(sales(), { x: "region", y: "year", z: "revenue" })],
      }),
    ).toThrow("chart x.domain: the axis shows categories; list them in order");
  });

  contractTest("axis.bands.order.refused.spec", () => {
    const spec = (x: object) => ({
      version: 1,
      data: { sales: { columns: { region: ["a", "b"], v: [1, 2] } } },
      x,
      marks: [{ type: "bar", data: "sales", x: "region", y: "v" }],
    });
    expect(() => validateSpec(spec({ domain: ["a", "a"] }))).toThrow(
      "x.domain: expected each category once; received an array",
    );
    expect(() => validateSpec(spec({ domain: ["a", 2] }))).toThrow(
      "x.domain[1]: expected text, or null; received 2",
    );
    // An axis of a continuous type takes two ends.
    expect(() => validateSpec(spec({ type: "linear", domain: ["a"] }))).toThrow(
      'x.domain[0]: expected a finite number; received "a"',
    );
    expect(() => validateSpec(spec({ domain: [1, 2, 3] }))).toThrow(
      "x.domain: expected two numbers, or categories in their order; received an array",
    );
    expect(() => validateSpec({ ...spec({}), scales: { x: { domain: ["a", "a"] } } })).toThrow(
      "scales.x.domain: expected each category once; received an array",
    );
  });
});

// `order: "rows"`: bands in the order the marks' rows give them, each
// category where its first row is, each mark's after the marks' before it,
// found again as the rows change; colors and legends keep the dictionary's.
describe("bands in rows' order", () => {
  // Rows' order comes with the guide compiler, which static output brings
  // and live charts load for it.
  function build(config: ChartConfig, width = 600, height = 300) {
    const options = { locale: "en-US", timeZone: "UTC", ...config };
    const model = new ChartModel(options, undefined, staticCompilers());
    model.setSize(width, height, 1);
    return { model, scene: model.scene(estimateText) };
  }
  /** Brands' values, a view of them sorted by value (largest first), and the chart's categories. */
  const ranked = () => {
    const brands = table({ name: category(["a", "b", "c", "d"]), value: [1, 3, 2, 4] });
    const byValue = rowView(brands, { sort: [{ field: "value", order: "descending" }] });
    return { brands, byValue };
  };
  const categories = (model: ChartModel) => model.panels().map(({ x }) => x.categories);

  contractTest("axis.bands.order.rows", () => {
    // A view sorted by value ranks bars, and ranks them again as values change.
    const { brands, byValue } = ranked();
    const { model, scene } = build({
      x: { order: "rows" },
      marks: [bar(byValue, { x: "name", y: "value", color: "name" })],
    });
    expect(barsOf(model, scene)).toEqual([
      ["d", 4],
      ["b", 3],
      ["c", 2],
      ["a", 1],
    ]);
    const colors = new Map(model.legendEntries().map(({ label, color }) => [label, color]));
    brands.set("value", 0, 5);
    const again = model.scene(estimateText);
    expect(barsOf(model, again)).toEqual([
      ["a", 5],
      ["d", 4],
      ["b", 3],
      ["c", 2],
    ]);
    // Legend entries and colors keep the dictionary's order, whatever the bands'.
    const entries = model.legendEntries();
    expect(entries.map(({ label }) => label)).toEqual(["a", "b", "c", "d"]);
    expect(new Map(entries.map(({ label, color }) => [label, color]))).toEqual(colors);
    // Without it, the same view keeps the dictionary's order.
    const plain = build({ marks: [bar(byValue, { x: "name", y: "value" })] }).model;
    expect(categories(plain)).toEqual([["a", "b", "c", "d"]]);
    // On y, the first band is at the top, as a list's is.
    const across = build({
      y: { order: "rows" },
      marks: [bar(byValue, { x: "value", y: "name" })],
    }).model;
    const { y } = across.panels()[0]!;
    expect(y.categories).toEqual(["a", "d", "b", "c"]);
    expect(y.map(0)).toBeLessThan(y.map(1));
  });

  contractTest("axis.bands.order.rows.marks", () => {
    // Each mark's categories in its rows' order, after the marks' before it;
    // rows repeating a category leave it at its first.
    const { byValue } = ranked();
    const more = table({ name: category(["e", "a", "f", "e"]), value: [9, 9, 9, 9] });
    const { model } = build({
      x: { order: "rows" },
      marks: [bar(byValue, { x: "name", y: "value" }), point(more, { x: "name", y: "value" })],
    });
    expect(categories(model)).toEqual([["d", "b", "c", "a", "e", "f"]]);
    // Rows streaming in bring new categories in, at their rank.
    const stream = table({ name: category(["a", "b"]), value: [2, 1] });
    const view = rowView(stream, { sort: [{ field: "value", order: "descending" }] });
    const live = build({ x: { order: "rows" }, marks: [bar(view, { x: "name", y: "value" })] });
    expect(categories(live.model)).toEqual([["a", "b"]]);
    stream.append({ name: ["c", "d"], value: [3, 0] });
    live.model.scene(estimateText);
    expect(categories(live.model)).toEqual([["c", "a", "b", "d"]]);
    // A table's own rows: in table order, the order categories arrive in.
    const arriving = table({ name: category(["b", "a"]), value: [1, 2] });
    const arrived = build({
      x: { order: "rows" },
      marks: [line(arriving, { x: "name", y: "value" })],
    });
    arriving.append({ name: ["c"], value: [3] });
    arrived.model.scene(estimateText);
    expect(categories(arrived.model)).toEqual([["b", "a", "c"]]);
  });

  contractTest("axis.bands.order.rows.missing", () => {
    // Rows missing a category keep their band last, where a field display gives it one.
    const data = table({ g: category([null, "B", "A"]), v: [3, 2, 1] });
    const kept = build({
      x: { order: "rows" },
      fields: [{ match: "g", includeMissingCategory: true }],
      marks: [bar(data, { x: "g", y: "v" })],
    }).model;
    expect(categories(kept)).toEqual([["B", "A", null]]);
    // Without one, they have no band.
    const dropped = build({ x: { order: "rows" }, marks: [bar(data, { x: "g", y: "v" })] }).model;
    expect(categories(dropped)).toEqual([["B", "A"]]);
  });

  contractTest("axis.bands.order.rows.panels", () => {
    // Facets sharing x share one order, of all their rows; with scales of
    // their own, each panel is in its own rows' order. (Panels come in the
    // order of their values' first rows: east's b leads.)
    const data = table({
      region: category(["east", "east", "east", "west", "west", "west"]),
      name: category(["a", "b", "c", "a", "b", "c"]),
      value: [1, 6, 2, 5, 3, 4],
    });
    const byValue = rowView(data, { sort: [{ field: "value", order: "descending" }] });
    const bars = bar(byValue, { x: "name", y: "value", color: "name" });
    const shared = build({ x: { order: "rows" }, facet: facet("region"), marks: [bars] }).model;
    expect(categories(shared)).toEqual([
      ["b", "a", "c"],
      ["b", "a", "c"],
    ]);
    const own = build({
      x: { order: "rows", scope: "panel" },
      facet: facet("region"),
      marks: [bars],
    }).model;
    expect(categories(own)).toEqual([
      ["b", "c", "a"],
      ["a", "c", "b"],
    ]);
    // Panels sharing a scale of their own (a grid's columns) take the first
    // of their rows in the rows' order, whichever panel draws it.
    // Top's a, bottom's c, then top's b: not top's, then bottom's.
    const grid = table({
      half: category(["top", "top", "bottom"]),
      side: category(["l", "l", "l"]),
      name: category(["a", "b", "c"]),
      value: [10, 1, 9],
    });
    const gridView = rowView(grid, { sort: [{ field: "value", order: "descending" }] });
    const columns = build({
      x: { order: "rows", scope: "column" },
      facet: facet({ row: "half", column: "side" }),
      marks: [bar(gridView, { x: "name", y: "value" })],
    }).model;
    expect(categories(columns)).toEqual([
      ["a", "c", "b"],
      ["a", "c", "b"],
    ]);
    // Subplots: each in its own order, as its settings over the chart's say;
    // a subplot's domain or order replaces both of the chart's.
    const { byValue: sorted } = ranked();
    const subplots = build({
      x: { order: "rows" },
      panels: panels([{ id: "p" }, { id: "q", x: { domain: ["b", "a"] } }, { id: "r" }]),
      marks: ["p", "q", "r"].map((id) =>
        bar(id === "r" ? (sorted.source as never) : sorted, { x: "name", y: "value", panel: id }),
      ),
    }).model;
    // (q's list leaves c and d to the order they take without one: the dictionary's.)
    expect(categories(subplots)).toEqual([
      ["d", "b", "c", "a"],
      ["b", "a", "c", "d"],
      ["a", "b", "c", "d"],
    ]);
    const listedOver = build({
      x: { domain: ["c", "a"] },
      panels: panels([{ id: "p", x: { order: "rows" } }, { id: "q" }]),
      marks: ["p", "q"].map((id) => bar(sorted, { x: "name", y: "value", panel: id })),
    }).model;
    expect(categories(listedOver)).toEqual([
      ["d", "b", "c", "a"],
      ["c", "a", "b", "d"],
    ]);
    // A scale every subplot shares is in rows' order where every subplot's setting says so.
    const sharing = build({
      x: { scope: "chart", domain: ["c", "a"] },
      panels: panels([
        { id: "p", x: { order: "rows" } },
        { id: "q", x: { order: "rows" } },
      ]),
      marks: ["p", "q"].map((id) => bar(sorted, { x: "name", y: "value", panel: id })),
    }).model;
    expect(categories(sharing)).toEqual([
      ["d", "b", "c", "a"],
      ["d", "b", "c", "a"],
    ]);
  });

  contractTest("axis.bands.order.rows.read", () => {
    // A panel's bands in an order of their own: what draws, inspection, the
    // keyboard, and picking place them there.
    const data = table({
      region: category(["east", "east", "east", "west", "west", "west"]),
      name: category(["a", "b", "c", "a", "b", "c"]),
      value: [1, 6, 2, 5, 3, 4],
    });
    const byValue = rowView(data, { sort: [{ field: "value", order: "descending" }] });
    const { model, scene } = build({
      x: { order: "rows", scope: "panel" },
      facet: facet("region"),
      marks: [bar(byValue, { id: "bars", x: "name", y: "value" })],
    });
    expect(barsOf(model, scene, 1)).toEqual([
      ["a", 5],
      ["c", 4],
      ["b", 3],
    ]);
    const panel = model.panels()[1]!;
    const middle = panel.plot.y + panel.plot.height / 2;
    const at = model.inspect(center(model, "c", 1), middle, "nearest-x", panel.key)!;
    expect([at.label, at.points.map(({ value }) => value)]).toEqual(["c", [4]]);
    const steps = readKeys(model, ["ArrowRight", "ArrowRight", "ArrowRight"], panel.key);
    expect(steps.map((read) => read.split(".")[0])).toEqual(["a", "c", "b"]);
    const picked = new Picker(pickKit).pick(model, {
      x: center(model, "b", 1),
      y: panel.y.map(1),
      slop: 4,
    });
    const part = picked?.item.part;
    expect(part?.kind === "row" ? data.value("name", part.position) : undefined).toBe("b");
    expect(part?.kind === "row" ? data.value("region", part.position) : undefined).toBe("west");
    // A heatmap's cells in panels ordered apart, each read where it is drawn.
    const cells = build({
      x: { order: "rows", scope: "panel" },
      facet: facet("region"),
      marks: [heatmap(byValue, { x: "name", y: "region", color: "value" })],
    }).model;
    const read = cells.panels().map(({ key, x, y }) =>
      x.categories!.map((name) => {
        const row = y.map(y.categories!.indexOf(key));
        return cells.inspect(x.map(x.categories!.indexOf(name)), row, "nearest", key)?.points[0]
          ?.value;
      }),
    );
    expect(cells.panels().map(({ x }) => x.categories)).toEqual([
      ["b", "c", "a"],
      ["a", "c", "b"],
    ]);
    expect(read).toEqual([
      [6, 2, 1],
      [5, 4, 3],
    ]);
    // The keyboard steps through each panel's cells as drawn, from its first
    // to its last, and stays there.
    for (const { key, x } of cells.panels()) {
      const keys = ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"];
      const steps = readKeys(cells, keys, key).map((one) => one.split(".")[0]);
      expect(steps, key).toEqual([...x.categories!, x.categories!.at(-1)]);
    }
    // Down a panel's rows in an order of their own; across a sparse grid.
    const press = (model: ChartModel, key: string, columns: number, rows: number, times = 4) => {
      const series = stopsOf(model, key)[0]!;
      let position = -1;
      return Array.from({ length: times }, () => {
        position = cellOf(model, key, series.key, position, columns, rows) ?? position;
        const read = positionOf(model, series.key, position, key)!;
        return [read.label, ...read.points.map((p) => `${p.label}: ${p.text}`)].join(". ");
      });
    };
    const down = build({
      y: { order: "rows", scope: "panel" },
      facet: facet("region"),
      marks: [heatmap(byValue, { x: "region", y: "name", color: "value" })],
    }).model;
    for (const { key, y } of down.panels())
      expect(
        press(down, key, 0, -1).map((read) => read.split(". ")[1]!.split(":")[0]),
        key,
      ).toEqual([...y.categories!, y.categories!.at(-1)]);
    const sparse = table({
      region: category(["east", "east", "east", "west", "west", "west"]),
      name: category(["b", "a", "c", "a", "c", "b"]),
      kind: category(["k1", "k2", "k1", "k1", "k2", "k1"]),
      value: [10, 2, 1, 9, 8, 7],
    });
    const grid = build({
      x: { order: "rows", scope: "panel" },
      facet: facet("region"),
      marks: [
        heatmap(rowView(sparse, { sort: [{ field: "value", order: "descending" }] }), {
          x: "name",
          y: "kind",
          color: "value",
        }),
      ],
    }).model;
    // West's columns a, c, b: k1 holds a and b, k2 holds c.
    expect(grid.panels().map(({ x }) => x.categories)).toEqual([
      ["b", "a", "c"],
      ["a", "c", "b"],
    ]);
    expect(press(grid, "west", 1, 0)).toEqual(["a. k1: 9", "b. k1: 7", "b. k1: 7", "b. k1: 7"]);
    expect(press(grid, "west", 0, -1)).toEqual(["a. k1: 9", "c. k2: 8", "c. k2: 8", "c. k2: 8"]);
    // Lines and areas run through a panel's bands in its order, along x and along y.
    for (const [axis, mark] of [
      ["x", line(byValue, { x: "name", y: "value" })],
      ["x", area(byValue, { x: "name", y: "value", stack: true })],
      ["y", line(byValue, { x: "value", y: "name", orient: "y" })],
    ] as const) {
      const traced = build({
        [axis]: { order: "rows", scope: "panel" },
        facet: facet("region"),
        marks: [mark],
      });
      const runs = traced.scene.panels.flatMap((p) =>
        p.marks.map((g) => {
          const { coords, count } = ((g as LineGeometry).path ??
            (g as AreaGeometry).upper) as Polyline;
          return Array.from({ length: count }, (_, k) => coords[k * 2 + (axis === "x" ? 0 : 1)]!);
        }),
      );
      for (const run of runs)
        expect(run, `${mark.spec.type} along ${axis}`).toEqual([...run].sort((a, b) => a - b));
      // The second panel's: a, c, b in its own rows' order.
      const scale = traced.model.panels()[1]![axis];
      expect(runs[1]).toEqual(
        ["a", "c", "b"].map((name) => scale.map(scale.categories!.indexOf(name))),
      );
      // Picking reads each vertex, and each piece near its end, as the row drawn there.
      const west = traced.model.panels()[1]!;
      const values = west[axis === "x" ? "y" : "x"];
      const vertex = (name: string, value: number) => {
        const along = scale.map(scale.categories!.indexOf(name));
        return axis === "x" ? [along, values.map(value)] : [values.map(value), along];
      };
      const near = (from: number[], to: number[]) => from.map((v, i) => v + (to[i]! - v) / 4);
      const [a, c, b] = [vertex("a", 5), vertex("c", 4), vertex("b", 3)];
      for (const [name, value, [x, y]] of [
        ["a", 5, a],
        ["c", 4, c],
        ["b", 3, b],
        ["a", 5, near(a, c)],
        ["b", 3, near(b, c)],
      ] as const) {
        const part = new Picker(pickKit).pick(traced.model, { x: x!, y: y!, slop: 4 })?.item.part;
        expect(
          part?.kind === "row"
            ? [data.value("name", part.position), data.value("value", part.position)]
            : part,
          `${mark.spec.type} along ${axis} picked at ${name}`,
        ).toEqual([name, value]);
      }
    }
    // Lines along y read along y through those places.
    const across = build({
      y: { order: "rows", scope: "panel" },
      facet: facet("region"),
      marks: [line(byValue, { x: "value", y: "name", orient: "y" })],
    }).model;
    const west = across.panels()[1]!;
    const atB = across.inspect(
      west.plot.x + west.plot.width / 2,
      west.y.map(west.y.categories!.indexOf("b")),
      "nearest-y",
      west.key,
    )!;
    expect([atB.label, atB.points.map(({ value }) => value)]).toEqual(["b", [3]]);
    // A static export orders them as the live model does.
    const svg = renderToSVG({
      width: 600,
      height: 300,
      x: { order: "rows" },
      marks: [bar(byValue, { x: "name", y: "value" })],
    });
    const labels = [...svg.matchAll(/<text[^>]*>([abc])<\/text>/g)].map((m) => m[1]);
    expect(labels).toEqual(["b", "a", "c"]);
  });

  contractTest("axis.bands.order.rows.refused", () => {
    const { byValue } = ranked();
    const bars = [bar(byValue, { x: "name", y: "value" })];
    const refused = (config: ChartConfig) => () => build(config);
    // The band order is one setting: a list, or rows' order.
    expect(refused({ x: { order: "rows", domain: ["a"] }, marks: bars })).toThrow(
      'chart x.order: "rows" orders bands by the rows, and domain lists them; give one',
    );
    expect(
      refused({ x: { domain: ["a"] }, scales: { x: { order: "rows" } }, marks: bars }),
    ).toThrow('chart x.order: "rows" orders bands by the rows, and domain lists them; give one');
    // Rows' order is of categories: refused where it is set.
    const subplot = [bar(byValue, { x: "name", y: "value", panel: "p" })];
    for (const [config, path] of [
      [{ y: { order: "rows" }, marks: bars }, "y.order"],
      [{ scales: { y: { order: "rows" } }, marks: bars }, "scales.y.order"],
      [
        { panels: panels([{ id: "p", y: { order: "rows" } }]), marks: subplot },
        "panels[0].y.order",
      ],
    ] as const) {
      const error = (() => {
        try {
          build(config as ChartConfig);
        } catch (thrown) {
          return thrown as ChartError;
        }
      })();
      expect([error?.message, error?.path]).toEqual([
        `chart ${path}: the axis shows numbers or times; drop order`,
        path,
      ]);
    }
    // Equal order values do not identify their source: the first subplot
    // is categorical, and only the second subplot's number axis is invalid.
    const mixed = table({ g: ["a", "b"], t: [1, 2], v: [2, 3] });
    const mixedMarks = [
      bar(mixed, { x: "g", y: "v", panel: "cat" }),
      bar(mixed, { x: "t", y: "v", panel: "num" }),
    ];
    for (const [config, path] of [
      [
        {
          panels: panels([
            { id: "cat", x: { order: "rows" } },
            { id: "num", x: { order: "rows" } },
          ]),
        },
        "panels[1].x.order",
      ],
      [
        {
          x: { order: "rows" },
          panels: panels([{ id: "cat", x: { order: "rows" } }, { id: "num" }]),
        },
        "x.order",
      ],
      [
        {
          scales: { x: { order: "rows" } },
          panels: panels([{ id: "cat", x: { order: "rows" } }, { id: "num" }]),
        },
        "scales.x.order",
      ],
    ] as const)
      expect(() => build({ ...config, marks: mixedMarks })).toThrowError(
        expect.objectContaining({
          path,
          message: `chart ${path}: the axis shows numbers or times; drop order`,
        }),
      );
    const numbers = table({ t: [2, 1, 3], v: [1, 2, 3] });
    expect(
      refused({
        x: { order: "rows" },
        marks: [heatmap(numbers, { x: "t", y: "v", color: "v", xBanded: true })],
      }),
    ).toThrow("chart x.order: the axis shows bands of numbers or times; drop order");
    // ...even before rows are there to band.
    expect(
      refused({
        x: { order: "rows" },
        marks: [
          heatmap(rowView(numbers, { filter: false }), {
            x: "t",
            y: "v",
            color: "v",
            xBanded: true,
          }),
        ],
      }),
    ).toThrow("chart x.order: the axis shows bands of numbers or times; drop order");
    // Leaves a dendrogram orders.
    const linkage = table({ first: [0, 2, 5], second: [1, 3, 4], height: [1, 2, 4] });
    const tree = {
      first: "first",
      second: "second",
      height: "height",
      leaves: ["a", "b", "c", "d"],
    };
    expect(refused({ x: { order: "rows" }, marks: [dendrogram(linkage, tree as never)] })).toThrow(
      "chart x.order: the dendrogram orders its bands itself; drop order",
    );
    expect(
      refused({
        panels: panels([{ id: "p", x: { order: "rows" } }]),
        marks: [dendrogram(linkage, { ...tree, panel: "p" } as never)],
      }),
    ).toThrow("panels[0].x.order: the dendrogram orders its bands itself; drop order");
    // A panel with a scale of its own names itself.
    expect(
      refused({
        x: { scope: "panel" },
        panels: panels([{ id: "p", x: { order: "rows" } }, { id: "q" }]),
        marks: [
          heatmap(numbers, { x: "t", y: "v", color: "v", xBanded: true, panel: "p" }),
          bar(byValue, { x: "name", y: "value", panel: "q" }),
        ],
      }),
    ).toThrow("panels[0].x.order: the axis shows bands of numbers or times; drop order");
    // Subplots sharing a scale agree on its order.
    expect(
      refused({
        x: { scope: "chart" },
        panels: panels([{ id: "p", x: { order: "rows" } }, { id: "q" }]),
        marks: ["p", "q"].map((id) => bar(byValue, { x: "name", y: "value", panel: id })),
      }),
    ).toThrow(
      "panels[1].x: shares an x scale with others but differs in type, domain, order, zero, nice, ticks, format, or tooltipFormat; match them",
    );
    // 3D axes take a list.
    expect(() =>
      renderToSVG({
        width: 600,
        height: 600,
        x: { order: "rows" },
        marks: [surface(sales(), { x: "region", y: "year", z: "revenue" })],
      }),
    ).toThrow(
      "chart x.order: a 3D axis orders its categories by a domain list; give domain, or drop order",
    );
  });

  contractTest("axis.bands.order.rows.spec", () => {
    const spec = (rest: object) => ({
      version: 1,
      data: {
        brands: { columns: { name: ["a", "b", "c"], value: [1, 3, 2] } },
        byValue: { source: "brands", view: { sort: [{ field: "value", order: "descending" }] } },
      },
      marks: [{ type: "bar", data: "byValue", x: "name", y: "value" }],
      ...rest,
    });
    const ordered = spec({ x: { order: "rows" } });
    expect(() => validateSpec(ordered)).not.toThrow();
    const { config } = loadSpec(ordered as never, []);
    expect(xScale(build(config).model)!.categories).toEqual(["b", "c", "a"]);
    // It loads with the guide compiler, which charts asking for it bring.
    expect(needsGuides(config)).toBe(true);
    expect(needsGuides({ marks: config.marks })).toBe(false);
    // Refused where it is given, as the options refuse it.
    expect(() => validateSpec(spec({ x: { order: "rows", domain: ["a"] } }))).toThrow(
      'x.order: "rows" orders bands by the rows, and domain lists them; give one',
    );
    expect(() => validateSpec(spec({ x: { order: "values" } }))).toThrow(
      'x.order: expected "rows"; received "values"',
    );
    expect(() => validateSpec(spec({ y: { type: "linear", order: "rows" } }))).toThrow(
      'y.order: orders bands of categories, and a "linear" axis has none; drop order',
    );
    expect(() =>
      validateSpec(spec({ x: { domain: ["a"] }, scales: { x: { order: "rows" } } })),
    ).toThrow('scales.x.order: "rows" orders bands by the rows, and x.domain lists them; give one');
    expect(() =>
      validateSpec(spec({ x: { order: "rows" }, scales: { x: { domain: ["a"] } } })),
    ).toThrow(
      'x.order: "rows" orders bands by the rows, and spec.scales.x.domain lists them; give one',
    );
    expect(() =>
      validateSpec(spec({ panels: [{ id: "p", x: { order: "rows", domain: ["a"] } }] })),
    ).toThrow(
      'panels[0].x.order: "rows" orders bands by the rows, and domain lists them; give one',
    );
  });
});
