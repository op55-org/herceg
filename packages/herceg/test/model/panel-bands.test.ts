// Categories resolved per panel: facets and subplots whose category axes
// hold only the categories each panel, row, or column of panels draws.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { grid } from "../../src/layout.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { rowKey } from "../../src/marks/hidden.ts";
import { line } from "../../src/marks/line.ts";
import { rule } from "../../src/marks/rule.ts";
import { facet } from "../../src/model/facet.ts";
import type { ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { AreaGeometry, RectGeometry, Scene, SegmentGeometry } from "../../src/scene/scene.ts";
import { guidesOf } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ScaleScope } from "../../src/spec/spec.ts";
import { building } from "../helpers/build.ts";
import { positionOf, stopsOf } from "../helpers/keyboard.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { groupOn } from "../helpers/scales.ts";

checkOmissionParity();

const build = building(600, 400, { compiled: true });

// Panels hold different products, so a product's band index differs from
// panel to panel and one index names different products: N has b and d, S
// a and c, E c and d, in the chart's order b, a, c, d. Rows of a panel are
// not next to each other.
const sales = () =>
  table({
    region: ["N", "S", "E", "N", "S", "E", "N", "S"],
    product: ["b", "a", "c", "d", "c", "d", "b", "a"],
    kind: ["p", "p", "q", "q", "p", "q", "q", "q"],
    units: [1, 2, 3, 4, 5, 6, 7, -8],
  });

interface Bar {
  key: string;
  category: string | null;
  from: number;
  to: number;
}

/** Each bar a panel draws: its series, category, and value ends, read back through the panel's scales. */
function barsOf(model: ChartModel, scene: Scene, panel: number, horizontal = false): Bar[] {
  const { x, y } = model.panels()[panel]!;
  const [along, across] = horizontal ? [y, x] : [x, y];
  // Rounded, and without -0.
  const round = (value: number) => Math.round(value * 1000) / 1000 + 0;
  return scene.panels[panel]!.marks.filter((m): m is RectGeometry => m.kind === "rect").flatMap(
    (rect) =>
      Array.from({ length: rect.count }, (_, k) => {
        const [left, top, width, height] = rect.rects.subarray(k * 4, k * 4 + 4) as unknown as [
          number,
          number,
          number,
          number,
        ];
        const center = horizontal ? top + height / 2 : left + width / 2;
        const ends = horizontal ? [left, left + width] : [top + height, top];
        const [a, b] = ends.map((pixel) => round(across.invert(pixel))) as [number, number];
        return {
          key: rect.key,
          category: along.categories![Math.round(along.invert(center))]!,
          from: Math.min(a, b),
          to: Math.max(a, b),
        };
      }),
  );
}

/** Rows of error bars a panel's region, product, and ends; each panel holds two products. */
const intervals = () =>
  table({
    region: ["N", "S", "E", "N", "S", "E"],
    product: ["b", "a", "c", "d", "c", "d"],
    low: [1, 2, 3, 4, 5, 6],
    high: [2, 3, 4, 5, 6, 7],
  });

/** Each error bar's category and ends a panel draws, read from its stem (the first of its segments). */
function stemsOf(model: ChartModel, scene: Scene, panel: number, horizontal = false) {
  const { x, y } = model.panels()[panel]!;
  const [along, across] = horizontal ? [y, x] : [x, y];
  const segments = scene.panels[panel]!.marks.filter(
    (m): m is SegmentGeometry => m.kind === "segments",
  );
  return segments.flatMap((m) =>
    Array.from({ length: m.count / 3 }, (_, k) => {
      const [x1, y1, x2, y2] = m.coords.subarray(k * 12, k * 12 + 4) as unknown as number[];
      const [at, from, to] = horizontal ? [y1!, x1!, x2!] : [x1!, y1!, y2!];
      const ends = [across.invert(from), across.invert(to)].map((v) => Math.round(v * 1e6) / 1e6);
      return [
        along.categories![Math.round(along.invert(at))],
        Math.min(...ends),
        Math.max(...ends),
      ];
    }),
  );
}

const categories = (model: ChartModel, axis: "x" | "y" = "x") =>
  model.panels().map((panel) => panel[axis].categories);

const ticks = (scene: Scene, panel: number, orient: "bottom" | "left") =>
  scene.panels[panel]!.axes.find((a) => a.side === orient)?.ticks.map((t) => t.label);

describe("categories resolved per panel", () => {
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    "repeated bars use each scale's missing reservation (horizontal: %s, reversed: %s)",
    (horizontal, reversed) => {
      const t = table({ g: ["A", null, "B"], v: [1, 2, 3] });
      const axis = horizontal ? "y" : "x";
      const { model, scene } = build({
        [axis]: { scope: "panel" },
        panels: panels(
          reversed
            ? [{ id: "q" }, { id: "p", [axis]: { domain: ["A", null] } }]
            : [{ id: "p", [axis]: { domain: ["A", null] } }, { id: "q" }],
        ),
        marks: [
          bar(
            t,
            horizontal
              ? { x: "v", y: "g", orient: "y", panel: "*" }
              : { x: "g", y: "v", panel: "*" },
          ),
        ],
      });
      expect(
        categories(model, axis)
          .slice()
          .sort((a, b) => b!.length - a!.length),
      ).toEqual([
        ["A", null, "B"],
        ["A", "B"],
      ]);
      const bars = (panel: number) =>
        barsOf(model, scene, panel, horizontal).map(({ category, to }) => [category, to]);
      expect(bars(reversed ? 1 : 0)).toEqual([
        ["A", 1],
        [null, 2],
        ["B", 3],
      ]);
      expect(bars(reversed ? 0 : 1)).toEqual([
        ["A", 1],
        ["B", 3],
      ]);
      expect(model.factsOf(model.series()[0]!)?.count).toBe(3);
      expect(model.omissions()).toEqual([
        {
          mark: 0,
          omissions: [
            { reason: "missing-category", unit: "row", count: 1, field: "g", panel: "q" },
          ],
        },
      ]);
    },
  );

  it.each([false, true])(
    "keeps repeated stacked areas correct in either panel order (%s)",
    (reverse) => {
      const data = table({
        x: ["A", null, "B", "A", null, "B"],
        g: ["a", "a", "a", "b", "b", "b"],
        v: [1, 20, 3, 4, 50, 6],
      });
      const list = [{ id: "p", x: { domain: ["A", null] } }, { id: "q" }];
      const { model } = build({
        x: { scope: "panel" },
        panels: panels(reverse ? list.reverse() : list),
        marks: [area(data, { x: "x", y: "v", series: "g", stack: true, panel: "*" })],
      });
      const edges = (scene: Scene, key: string) => {
        const { x, y } = model.panels().find((p) => p.key === key)!;
        return scene.panels
          .find((p) => p.key === key)!
          .marks.filter((g): g is AreaGeometry => g.kind === "area")
          .map(({ upper }) =>
            Array.from({ length: upper.count }, (_, k) => [
              Math.round(x.invert(upper.coords[k * 2]!)) + 0,
              Math.round(y.invert(upper.coords[k * 2 + 1]!)),
            ]),
          );
      };
      for (const append of [false, true]) {
        if (append) data.append({ x: ["A"], g: ["a"], v: [7] });
        const scene = model.scene(estimateText);
        expect(edges(scene, "p")).toEqual(
          append
            ? [
                [
                  [0, 1],
                  [0, 7],
                  [1, 20],
                  [2, 3],
                ],
                [
                  [0, 5],
                  [0, 11],
                  [1, 70],
                  [2, 9],
                ],
              ]
            : [
                [
                  [0, 1],
                  [1, 20],
                  [2, 3],
                ],
                [
                  [0, 5],
                  [1, 70],
                  [2, 9],
                ],
              ],
        );
        expect(edges(scene, "q")).toEqual(
          append
            ? [
                [
                  [0, 1],
                  [0, 7],
                  [1, 3],
                ],
                [
                  [0, 5],
                  [0, 11],
                  [1, 9],
                ],
              ]
            : [
                [
                  [0, 1],
                  [1, 3],
                ],
                [
                  [0, 5],
                  [1, 9],
                ],
              ],
        );
      }
    },
  );

  it("repeated marks retain chart visibility when a panel hides rows or stack layers", () => {
    const data = table({ x: ["A", "A"], g: ["eu", "us"], v: [1, 3] });
    const layout = panels([{ id: "p", x: { domain: ["A", null] } }, { id: "q" }]);
    const { model, scene } = build({
      x: { scope: "panel" },
      panels: layout,
      guides: [legend({ panel: "p" })],
      marks: [
        line(data, { x: "x", y: "v", color: "g", panel: "p" }),
        bar(data, { id: "repeat", x: "x", y: "v", color: "g", stack: true, panel: "*" }),
      ],
    });
    const before = barsOf(model, scene, 0);
    const entry = guidesOf(scene, "legend").find((g) => g.panel === "p")!.entries[0]!;
    model.hidden.panels = layout.visibility(model.hidden, [entry.key], false, "p");
    expect(barsOf(model, model.scene(estimateText), 0)).toEqual(before);
    model.hidden.panels.set("p", new Map([[rowKey("repeat", "x", "A"), true]]));
    expect(barsOf(model, model.scene(estimateText), 0)).toEqual(before);
  });

  it("give each panel the categories its rows hold, in the chart's order", () => {
    const { model, scene } = build({
      marks: [bar(sales(), { x: "product", y: "units" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    expect(categories(model)).toEqual([
      ["b", "d"],
      ["a", "c"],
      ["c", "d"],
    ]);
    // Every panel labels its own categories, and draws each bar at its own.
    expect([0, 1, 2].map((i) => ticks(scene, i, "bottom"))).toEqual([
      ["b", "d"],
      ["a", "c"],
      ["c", "d"],
    ]);
    expect(barsOf(model, scene, 2)).toEqual([
      { key: '[0,"units"]', category: "c", from: 0, to: 3 },
      { key: '[0,"units"]', category: "d", from: 0, to: 6 },
    ]);
    expect(barsOf(model, scene, 1).map((b) => [b.category, b.to])).toEqual([
      ["a", 2],
      ["c", 5],
      ["a", 0],
    ]);
    expect(barsOf(model, scene, 1)[2]!.from).toBe(-8);
    // Panels are as wide as each other whatever they hold, so bands of
    // panels with as many categories are as wide too.
    const [n, , e] = model.panels();
    expect(n!.x.bandwidth).toBeCloseTo(e!.x.bandwidth!, 6);
  });

  it("keep shared categories as before: every panel has all of them", () => {
    const { model, scene } = build({
      marks: [bar(sales(), { x: "product", y: "units" })],
      facet: facet("region"),
    });
    const lists = categories(model);
    expect(lists[0]).toEqual(["b", "a", "c", "d"]);
    // One list for every panel, as before.
    expect(lists.every((list) => list === lists[0])).toBe(true);
    expect(barsOf(model, scene, 2).map((b) => b.category)).toEqual(["c", "d"]);
    expect(model.panels().map((p) => groupOn(p, "x"))).toEqual(["", "", ""]);
  });

  it.each([
    [
      "row",
      [
        ["b", "a", "c", "d"],
        ["b", "a", "c", "d"],
        ["c", "d"],
      ],
    ],
    [
      "column",
      [
        ["b", "c", "d"],
        ["a", "c"],
        ["b", "c", "d"],
      ],
    ],
    [
      "panel",
      [
        ["b", "d"],
        ["a", "c"],
        ["c", "d"],
      ],
    ],
  ] as const)("share categories among the panels of a resolution: %s", (x, expected) => {
    const { model, scene } = build({
      marks: [bar(sales(), { x: "product", y: "units" })],
      facet: facet("region", { columns: 2 }),
      x: { scope: x as ScaleScope },
    });
    expect(categories(model)).toEqual(expected);
    // Panels sharing a scale share one list, and only they do.
    const panels = model.panels();
    for (const a of panels)
      for (const b of panels)
        expect(a.x.categories === b.x.categories).toBe(groupOn(a, "x") === groupOn(b, "x"));
    for (const [i, list] of expected.entries())
      for (const b of barsOf(model, scene, i)) expect(list).toContain(b.category);
  });

  it("report each panel's category, value, and source row in tooltips and keyboard reads", () => {
    const data = sales();
    const { model, scene } = build({
      marks: [bar(data, { x: "product", y: "units" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    // E's first band is c (row 2), which is S's second.
    const e = scene.panels[2]!;
    const { x } = model.panels()[2]!;
    const inspection = model.inspect(x.map(0), e.plot.y + e.plot.height - 1, "nearest-x");
    expect(inspection).toMatchObject({ panel: "E", value: 0, label: "c" });
    expect(inspection!.points.map((p) => [p.row, p.value])).toEqual([[2, 3]]);
    expect(data.value("product" as never, 2)).toBe("c");
    // Pointed at by the nearest point, and read by the keyboard, alike.
    const nearest = model.inspect(x.map(1), e.plot.y + e.plot.height / 2, "nearest");
    expect(nearest).toMatchObject({ value: 1, label: "d" });
    expect(nearest!.points.map((p) => p.row)).toEqual([5]);
    const [stop] = stopsOf(model, "S");
    const read = positionOf(model, stop!.key, 1, "S");
    expect(read).toMatchObject({ panel: "S", value: 1, label: "c" });
    expect(read!.points.map((p) => p.row)).toEqual([4]);
    // Values are formatted as the panel's axis names its bands.
    expect(model.formatsOf(undefined, "N").x(1)).toBe("d");
    expect(model.formatsOf(undefined, "S").x(1)).toBe("c");
  });

  it("place horizontal bars on y categories of each panel's own", () => {
    const { model, scene } = build({
      marks: [bar(sales(), { x: "units", y: "product", series: "kind", stack: true })],
      facet: facet("region"),
      y: { scope: "panel" },
    });
    expect(categories(model, "y")).toEqual([
      ["b", "d"],
      ["a", "c"],
      ["c", "d"],
    ]);
    // Every panel labels its own categories.
    expect([0, 1, 2].map((i) => ticks(scene, i, "left"))).toEqual([
      ["b", "d"],
      ["a", "c"],
      ["c", "d"],
    ]);
    expect(barsOf(model, scene, 0, true)).toEqual([
      { key: '[0,"p"]', category: "b", from: 0, to: 1 },
      { key: '[0,"q"]', category: "d", from: 0, to: 4 },
      { key: '[0,"q"]', category: "b", from: 1, to: 8 },
    ]);
    const s = scene.panels[1]!;
    const { y } = model.panels()[1]!;
    const inspection = model.inspect(s.plot.x + 5, y.map(0), "nearest-y");
    expect(inspection).toMatchObject({ axis: "y", value: 0, label: "a", panel: "S" });
    expect(inspection!.points.map((p) => [p.row, p.value])).toEqual([
      [1, 2],
      [7, -8],
    ]);
  });

  it.each(["chart", "panel"] as const)(
    "stack bars within their panel, by category and sign (%s categories)",
    (x) => {
      const { model, scene } = build({
        marks: [bar(sales(), { x: "product", y: "units", series: "kind", stack: true })],
        facet: facet("region"),
        x: { scope: x },
      });
      const stacks = [0, 1, 2].map((i) =>
        barsOf(model, scene, i).map(({ key, category, from, to }) => [key, category, from, to]),
      );
      expect(stacks).toEqual([
        [
          ['[0,"p"]', "b", 0, 1],
          ['[0,"q"]', "d", 0, 4],
          ['[0,"q"]', "b", 1, 8],
        ],
        [
          ['[0,"p"]', "a", 0, 2],
          ['[0,"p"]', "c", 0, 5],
          // Negative values stack down from zero on their own.
          ['[0,"q"]', "a", -8, 0],
        ],
        // E's c does not stack on S's.
        [
          ['[0,"q"]', "c", 0, 3],
          ['[0,"q"]', "d", 0, 6],
        ],
      ]);
      // Tooltips report values, not stack ends.
      const { x: scale } = model.panels()[0]!;
      const inspection = model.inspect(scale.map(0), scene.panels[0]!.plot.y + 5, "nearest-x");
      expect(inspection!.points.map((p) => [p.label, p.value])).toEqual([
        ["p", 1],
        ["q", 7],
      ]);
    },
  );

  it("slot grouped bars by the chart's series, and keep categories when series hide", () => {
    const config: ChartConfig = {
      marks: [bar(sales(), { x: "product", y: "units", series: "kind" })],
      facet: facet("region"),
      x: { scope: "panel" },
    };
    const { model, scene } = build(config);
    // N's d has only q, which keeps its slot to the right of p's.
    const rects = (s: Scene, panel: number) =>
      s.panels[panel]!.marks.filter((m): m is RectGeometry => m.kind === "rect");
    const [p, q] = rects(scene, 0);
    const { x } = model.panels()[0]!;
    expect(p!.rects[0]! + p!.rects[2]! / 2).toBeLessThan(x.map(0));
    expect(q!.rects[0]! + q!.rects[2]! / 2).toBeGreaterThan(x.map(1));
    // Hiding p gives q whole slots in every panel, and moves no category.
    model.hidden.add('[0,"p"]');
    const hidden = model.scene(estimateText);
    expect(categories(model)).toEqual([
      ["b", "d"],
      ["a", "c"],
      ["c", "d"],
    ]);
    const [shown] = rects(hidden, 0).filter((r) => r.key === '[0,"q"]');
    expect(shown!.rects[0]! + shown!.rects[2]! / 2).toBeCloseTo(x.map(1), 3);
    // The legend lists each series once.
    expect(model.legendEntries().map((e) => e.label)).toEqual(["p", "q"]);
  });

  it("give empty panels of a grid empty category axes", () => {
    const { model, scene } = build({
      marks: [bar(sales(), { x: "product", y: "units" })],
      facet: facet({ row: "region", column: "kind" }),
      x: { scope: "panel" },
    });
    expect(model.panels().map((p) => p.key)).toEqual([
      '["N","p"]',
      '["N","q"]',
      '["S","p"]',
      '["S","q"]',
      '["E","p"]',
      '["E","q"]',
    ]);
    // N's q rows hold d, then b, which keep the chart's order.
    expect(categories(model)).toEqual([["b"], ["b", "d"], ["a", "c"], ["a"], [], ["c", "d"]]);
    // E has no p rows: no bands, no labels, no bars.
    expect(ticks(scene, 4, "bottom")).toEqual([]);
    expect(barsOf(model, scene, 4)).toEqual([]);
  });

  it("count a repeated mark's categories in every panel", () => {
    const targets = table({ product: ["a", "e"], goal: [3, 3] });
    const { model, scene } = build({
      marks: [
        bar(sales(), { x: "product", y: "units" }),
        bar(targets, { x: "product", y: "goal", facet: "repeat" }),
        rule({ y: 4 }),
      ],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    expect(categories(model)).toEqual([
      ["b", "a", "d", "e"],
      ["a", "c", "e"],
      ["a", "c", "d", "e"],
    ]);
    // The repeated bars stand at each panel's own a and e.
    for (const i of [0, 1, 2]) {
      const goals = barsOf(model, scene, i).filter((b) => b.key === '[1,"goal"]');
      expect(goals.map((b) => [b.category, b.to])).toEqual([
        ["a", 3],
        ["e", 3],
      ]);
    }
  });

  it("leave out rows without a category or a facet value", () => {
    const partial = table({
      region: ["N", "N", null, "S"],
      product: ["a", null, "b", "c"],
      v: [1, 2, 3, 4],
    });
    const { model, scene } = build({
      marks: [bar(partial, { x: "product", y: "v" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    // b's only row has no region: no panel shows it.
    expect(categories(model)).toEqual([["a"], ["c"]]);
    expect(barsOf(model, scene, 0).map((b) => b.category)).toEqual(["a"]);
  });

  it("draw the bars of a panel whose few categories lie far apart among the chart's", () => {
    // A holds the chart's first and last of 5,002 categories; B those between.
    const count = 5002;
    const product = Array.from({ length: count }, (_, i) => `c${i}`);
    const region = product.map((_, i) => (i === 0 || i === count - 1 ? "A" : "B"));
    const units = product.map((_, i) => i);
    const { model, scene } = build({
      marks: [bar(table({ region, product, units }), { x: "product", y: "units" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    expect(categories(model)[0]).toEqual(["c0", `c${count - 1}`]);
    expect(categories(model)[1]).toHaveLength(count - 2);
    expect(barsOf(model, scene, 0).map((b) => [b.category, b.to])).toEqual([
      ["c0", 0],
      [`c${count - 1}`, count - 1],
    ]);
  });

  it("follow streaming rows: a panel's categories change alone, and its scale with them", () => {
    const data = table(
      { region: ["N", "S", "N"], product: ["a", "b", "c"], units: [1, 2, 3] },
      { maxRows: 4 },
    );
    const { model } = build({
      marks: [bar(data, { x: "product", y: "units" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    const panel = (key: string) => model.panels().find((p) => p.key === key)!;
    expect(categories(model)).toEqual([["a", "c"], ["b"]]);
    const [n, s] = [panel("N"), panel("S")];
    data.append({ region: ["S"], product: ["d"], units: [4] });
    model.scene(estimateText);
    expect(categories(model)).toEqual([
      ["a", "c"],
      ["b", "d"],
    ]);
    // N's categories, and so its scale's name, stay; S's change.
    expect(panel("N").x.categories).toBe(n.x.categories);
    expect(groupOn(panel("N"), "x")).toBe(groupOn(n, "x"));
    expect(groupOn(panel("S"), "x")).not.toBe(groupOn(s, "x"));
    // A row dropped from the front takes N's a with it (and S comes first).
    data.append({ region: ["S"], product: ["b"], units: [5] });
    model.scene(estimateText);
    expect(model.panels().map((p) => p.key)).toEqual(["S", "N"]);
    expect(categories(model)).toEqual([["b", "d"], ["c"]]);
    // Values changing in place move no category.
    const before = panel("S");
    data.replace(0, { units: [9] });
    model.scene(estimateText);
    expect(groupOn(panel("S"), "x")).toBe(groupOn(before, "x"));
    expect(panel("S").x.categories).toBe(before.x.categories);
    // N leaving the data (and S taking its place) leaves S's scale as it was.
    data.append({ region: ["S", "S"], product: ["d", "b"], units: [6, 7] });
    model.scene(estimateText);
    expect(model.panels().map((p) => p.key)).toEqual(["S"]);
    expect(groupOn(panel("S"), "x")).toBe(groupOn(before, "x"));
    expect(panel("S").x.categories).toBe(before.x.categories);
  });

  it("draw a mark shared by two charts in each as its chart resolves it", () => {
    const mark = bar(sales(), { x: "product", y: "units", series: "kind", stack: true });
    const faceted = build({ marks: [mark], facet: facet("region"), x: { scope: "panel" } });
    const whole = build({ marks: [mark] });
    expect(categories(faceted.model)[2]).toEqual(["c", "d"]);
    expect(categories(whole.model)[0]).toEqual(["b", "a", "c", "d"]);
    // The whole chart stacks every c; E's panel only its own.
    const c = (model: ChartModel, scene: Scene, panel: number) =>
      barsOf(model, scene, panel).filter((b) => b.category === "c");
    expect(c(whole.model, whole.scene, 0).map((b) => [b.from, b.to])).toEqual([
      [0, 5],
      [5, 8],
    ]);
    // Drawn again after the other chart, the faceted one is unchanged.
    const again = faceted.model.scene(estimateText);
    expect(c(faceted.model, again, 2).map((b) => [b.from, b.to])).toEqual([[0, 3]]);
  });

  it("give subplots categories of their own", () => {
    const fruit = table({ name: ["apple", "pear"], v: [3, 4] });
    const cars = table({ name: ["vw", "bmw", "audi"], v: [5, 6, 7] });
    const layout = panels([{ id: "fruit" }, { id: "cars" }], grid({ columns: 2 }));
    const { model, scene } = build({
      marks: [
        bar(fruit, { x: "name", y: "v", panel: "fruit" }),
        bar(cars, { x: "name", y: "v", panel: "cars" }),
      ],
      panels: layout,
      x: { scope: "panel" },
    });
    expect(categories(model)).toEqual([
      ["apple", "pear"],
      ["vw", "bmw", "audi"],
    ]);
    expect(barsOf(model, scene, 1).map((b) => [b.category, b.to])).toEqual([
      ["vw", 5],
      ["bmw", 6],
      ["audi", 7],
    ]);
    // Horizontal bars in subplots have y categories of their own by default.
    const horizontal = build({
      marks: [
        bar(fruit, { x: "v", y: "name", panel: "fruit" }),
        bar(cars, { x: "v", y: "name", panel: "cars" }),
        rule({ x: 2, panel: "*" }),
      ],
      panels: layout,
    });
    expect(categories(horizontal.model, "y")).toEqual([
      ["apple", "pear"],
      ["vw", "bmw", "audi"],
    ]);
    // Shared, every panel shows them all, as before.
    const shared = build({
      marks: [
        bar(fruit, { x: "v", y: "name", panel: "fruit" }),
        bar(cars, { x: "v", y: "name", panel: "cars" }),
      ],
      panels: layout,
      y: { scope: "chart" },
    });
    expect(categories(shared.model, "y")[0]).toEqual(["apple", "pear", "vw", "bmw", "audi"]);
  });

  it("place error bars on each panel's own categories, vertical and horizontal", () => {
    const { model, scene } = build({
      marks: [errorbar(intervals(), { x: "product", y1: "low", y2: "high" })],
      facet: facet("region"),
      x: { scope: "panel" },
    });
    expect(categories(model)).toEqual([
      ["b", "d"],
      ["a", "c"],
      ["c", "d"],
    ]);
    expect([0, 1, 2].map((i) => stemsOf(model, scene, i))).toEqual([
      [
        ["b", 1, 2],
        ["d", 4, 5],
      ],
      [
        ["a", 2, 3],
        ["c", 5, 6],
      ],
      [
        ["c", 3, 4],
        ["d", 6, 7],
      ],
    ]);
    // The pointer finds the interval it is on, and the keyboard reads it by its own category.
    const s = model.panels()[1]!;
    const hit = model.inspect(s.x.map(1), s.y.map(5.5), "nearest", "S")!;
    expect(hit.points.map(({ row, text }) => [row, text])).toEqual([[4, "5 – 6"]]);
    const [stop] = stopsOf(model, "S");
    expect(positionOf(model, stop!.key, 1, "S")!.label).toBe("c");

    // Horizontal ones, in subplots, whose y categories are their own by default.
    const two = build({
      marks: [
        errorbar(intervals(), { y: "product", x1: "low", x2: "high", panel: "a" }),
        errorbar(table({ product: ["d"], low: [0], high: [9] }), {
          y: "product",
          x1: "low",
          x2: "high",
          panel: "b",
        }),
      ],
      panels: panels([{ id: "a" }, { id: "b" }]),
    });
    expect(categories(two.model, "y")).toEqual([["b", "a", "c", "d"], ["d"]]);
    expect(stemsOf(two.model, two.scene, 1, true)).toEqual([["d", 0, 9]]);
    const b = two.model.panels()[1]!;
    expect(two.model.inspect(b.x.map(4), b.y.map(0), "nearest", "b")!.points[0]!.text).toBe(
      "0 – 9",
    );
  });

  it("load from specs and render statically", () => {
    const spec = {
      data: {
        sales: {
          columns: {
            region: ["N", "S", "E", "N"],
            product: ["b", "a", "c", "d"],
            units: [1, 2, 3, 4],
          },
        },
      },
      marks: [{ type: "bar" as const, data: "sales", x: "product", y: "units", stack: true }],
      facet: { field: "region" },
      x: { scope: "panel" as const },
      width: 600,
      height: 300,
    };
    const { config } = loadSpec(spec, []);
    const { model } = build(config);
    expect(categories(model)).toEqual([["b", "d"], ["a"], ["c"]]);
    const svg = renderToSVG({ ...config, width: 600, height: 300 });
    for (const label of ["b", "d", "a", "c"]) expect(svg).toContain(`>${label}</text>`);
  });
});
