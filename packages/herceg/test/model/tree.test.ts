// Trees drawn as branches: where names go in each direction, what the
// pointer finds, and the root that is drawn. What trees share with
// treemaps and sunbursts is tested with those, and by their contracts.

import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { tree } from "../../src/marks/tree.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { facet } from "../../src/model/facet.ts";
import { itemCondition } from "../../src/model/item-conditions.ts";
import type { ChartModel, ItemInspection } from "../../src/model/model.ts";
import type { LabelsGeometry, PointGeometry, Scene, TextItem } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";
import { legendOf } from "../helpers/guides.ts";
import { itemsOf } from "../helpers/keyboard.ts";

// Three levels in Europe and two in Asia, with long names.
const sales = table({
  region: ["Europe", "Europe", "Europe", "Asia and the Pacific", "Asia and the Pacific"],
  country: ["France", "France", "Spain", "Japan", "New Zealand"],
  city: ["Boulogne-Billancourt", "Lyon", "Madrid", null, null],
  revenue: [40, 10, 20, 50, 30],
});
const path = ["region", "country", "city"] as const;
const build = building(390, 400);

const points = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is PointGeometry => m.kind === "point");
const names = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is LabelsGeometry => m.kind === "labels").flatMap(
    ({ items }) => items,
  );

/** The box a name is painted in: x0, y0, x1, y1. */
function boxOf({ text, x, y, anchor, angle, paint }: TextItem) {
  const w = estimateText(text, paint.css);
  const from = anchor === "start" ? 0 : anchor === "end" ? -w : -w / 2;
  const half = paint.lineHeight / 2;
  return angle
    ? [x - half, y - from - w, x + half, y - from]
    : [x + from, y - half, x + from + w, y + half];
}

/** Checks that `scene`'s names are inside its plot and touch no other. */
function expectApart(scene: Scene) {
  const plot = scene.panels[0]!.plot;
  const boxes = names(scene).map(boxOf);
  boxes.forEach(([x0, y0, x1, y1], i) => {
    const { text } = names(scene)[i]!;
    expect(x0! >= plot.x - 0.01 && x1! <= plot.x + plot.width + 0.01, text).toBe(true);
    expect(y0! >= plot.y - 0.01 && y1! <= plot.y + plot.height + 0.01, text).toBe(true);
    for (const [a0, b0, a1, b1] of boxes.slice(i + 1))
      expect(x0! < a1! && x1! > a0! && y0! < b1! && y1! > b0!, text).toBe(false);
  });
}

describe("trees", () => {
  for (const direction of ["right", "left", "down", "up"] as const)
    for (const width of [390, 720])
      it(`name nodes inside the chart and apart, growing ${direction} in ${width} px`, () => {
        const { model, scene } = build(
          { marks: [tree(sales, { path, value: "revenue", direction })] },
          width,
        );
        const boxes = names(scene).map(boxOf);
        // Every node's name, but for one a narrow chart may cut or leave out.
        expect(boxes.length).toBeGreaterThanOrEqual(width === 390 ? 8 : 10);
        expectApart(scene);
        // The pointer finds a node by its point, however small, and by its name.
        for (const { key, box } of model.items!.result()!.items!()) {
          const hit = model.inspect(box.x - 2, box.y + box.height / 2) as ItemInspection;
          expect(hit.key).toBe(key);
        }
        const lyon = names(scene).findIndex(({ text }) => text === "Lyon");
        const [x0, y0, x1, y1] = boxes[lyon]!;
        const named = model.inspect((x0! + x1!) / 2, (y0! + y1!) / 2) as ItemInspection;
        expect(named.points[0]!.label).toBe("Europe / France / Lyon");
      });

  for (const direction of ["right", "left", "down", "up"] as const)
    it(`name every other leaf where rows are closer than a line, growing ${direction}`, () => {
      const drawn = (rows: readonly (readonly string[])[]) => {
        const path = ["a", "b", "c"] as const;
        const [a, b, c] = path.map((_, k) => category(rows.map((names) => names[k] ?? null)));
        const marks = [tree(table({ a: a!, b: b!, c: c! }), { path, sort: "input", direction })];
        return build({ legend: false, marks }).scene;
      };
      const rows = Array.from({ length: 40 }, (_, i) => [
        `group ${Math.floor(i / 5)}`,
        `leaf ${i}`,
      ]);
      const scene = drawn(rows);
      const horizontal = direction === "right" || direction === "left";
      const { width, height } = scene.panels[0]!.plot;
      const step = (horizontal ? height : width) / 40;
      const leaves = names(scene).filter(({ text }) => text.startsWith("leaf"));
      const every = Math.ceil(leaves[0]!.paint.lineHeight / step);
      expect(every).toBe(2);
      const at = leaves.map(({ x, y }) => (horizontal ? y : x));
      at.slice(1).forEach((place, i) => {
        expect(place - at[i]!).toBeCloseTo(every * step, 6);
      });
      expect(leaves.length).toBeGreaterThanOrEqual(19);
      expectApart(scene);
      // Where a leaf's name and a branch's after it would meet between their levels, one gives way.
      const mixed = Array.from({ length: 60 }, (_, i) =>
        i % 2 ? [`Group ${i}`, `Branch of its own ${i}`, "x"] : [`Leaf of the first level ${i}`],
      );
      expectApart(drawn(mixed));
      // Six lines of names in the room of six: those that fit exactly are all named.
      const exact = building(
        106,
        106,
      )({
        legend: false,
        marks: [
          tree(table({ a: Array.from({ length: 66 }, (_, i) => `L${i}`) }), {
            path: ["a"],
            root: false,
            sort: "input",
            direction,
          }),
        ],
      }).scene;
      expect(names(exact).map(({ text }) => text)).toEqual([
        "L5",
        "L16",
        "L27",
        "L38",
        "L49",
        "L60",
      ]);
    });

  it("are the same whatever their totals are measured in, up to the largest numbers", () => {
    const boxes = (unit: number) => {
      const data = table({ region: ["Europe", "Asia"], amount: [unit, 2 * unit] });
      const { model } = build({ marks: [tree(data, { path: ["region"], value: "amount" })] });
      return model.items!.result()!.items!().map(({ box }) => box);
    };
    const large = boxes(1e307);
    boxes(1).forEach(({ x, width }, i) => {
      expect(large[i]!.x).toBeCloseTo(x, 6);
      expect(large[i]!.width).toBeCloseTo(width, 6);
    });
  });

  it("give the pointer the node whose middle it is on, under a larger one's edge", () => {
    const name = Array.from({ length: 5000 }, (_, i) => `n${i}`);
    const data = table({ name, amount: name.map((_, i) => (i === 1 ? 100_000 : 1)) });
    const { model } = build({
      legend: false,
      marks: [tree(data, { path: ["name"], value: "amount", sort: "input" })],
    });
    const { key, box } = model.items!.result()!.items!()[2]!;
    const hit = model.inspect(box.x + box.width / 2, box.y + box.height / 2) as ItemInspection;
    expect(hit.key).toBe(key);
  });

  it("draw the whole tree's node for several top-level nodes, and the node drilled into", () => {
    const drawn = (root?: boolean, only?: string) => {
      const { model, scene } = build({
        marks: [tree(sales, { path, value: "revenue", ...(root !== undefined && { root }) })],
      });
      if (only) model.items!.setDrillRoot([only]);
      const now = only ? model.scene(estimateText) : scene;
      return [
        points(now).reduce((n, { count }) => n + count, 0),
        itemsOf(model).length,
        names(now)[0]!.text.slice(0, 4),
      ];
    };
    // Every node drawn is an item.
    expect(drawn()).toEqual([10, 10, "All"]);
    expect(drawn(false)).toEqual([9, 9, "Asia"]);
    expect(drawn(undefined, "Europe")).toEqual([6, 6, "Euro"]);
    expect(drawn(false, "Europe")).toEqual([5, 5, "Fran"]);
  });

  contractTest(
    "tree.items.whole",
    () => {
      const staff = table({
        name: ["Ana", "Bo", "Cy", null],
        team: ["Sales", "Sales", "Ops", "Ops"],
        boss: [null, "Ana", null, null],
        site: ["Oslo", "Oslo", "Oslo", "Rome"],
      });
      const tooltip = {
        content: [{ path: true }, "|", { field: "site" }, "|", { value: true }],
      } as const;
      const named = { ["name" as const]: { missing: "Unnamed", includeMissingCategory: true } };
      for (const [mark, fields, rows, condition, content] of [
        // A row without a name ends at the root of a path, unless its node
        // is kept, and is no node of a tree of nodes and parents.
        [tree(staff, { path: ["name"], tooltip }), {}, [0, 1, 2, 3], true, "Alles|–|4"],
        [tree(staff, { path: ["name"], tooltip }), named, [0, 1, 2, 3], true, "Alles|–|4"],
        [
          tree(staff, { node: "name", parent: "boss", tooltip }),
          {},
          [0, 1, 2],
          undefined,
          "Alles|Oslo|3",
        ],
      ] as const) {
        const { model } = building(390, 400, { compiled: true })({
          fields,
          messages: { all: "Alles" },
          marks: [mark],
        });
        model.writers = tooltipWriters;
        model.scene(estimateText);
        const result = model.items!.result()!;
        const [all, first] = result.items!();
        expect(all).toMatchObject({ key: "[0]", names: [], label: "Alles", value: rows.length });
        expect(names(model.scene(estimateText))[0]!.text).toBe("Alles");
        expect([all!.parent, first!.parent]).toEqual([undefined, "[0]"]);
        const { x, y } = all!.box;
        const hit = model.inspect(x + 2, y + 2) as ItemInspection;
        expect(hit.key).toBe("[0]");
        expect(hit.points[0]!.content!.map(({ text }) => text).join("")).toBe(content);
        expect(result.rowsOf!("[0]", staff as never)).toEqual(rows);
        expect(itemCondition(model, mark as never, "[0]", [0])).toEqual(condition);
      }
    },
    "read the whole tree's node as an item of all its rows, under no level",
  );

  // Two rows under North, of 6, and two under no region, one of them without a revenue.
  const gaps = table({
    region: ["North", "North", null, null],
    store: ["a", "b", "c", null],
    revenue: [2, 4, 3, null],
    quarter: ["Q1", "Q2", "Q1", "Q2"],
  });
  const levels = { path: ["region", "store"], value: "revenue" } as const;
  const read = (model: ChartModel) =>
    itemsOf(model).map(({ points: [point] }) => `${point!.label}: ${point!.text}`);
  const left = (model: ChartModel) =>
    model.omissions()[0]!.omissions.map(({ reason, count, field }) => [reason, count, field]);

  it('count rows under no top-level node in "All", drawn for them', () => {
    const { model } = build({ marks: [tree(gaps, levels)] });
    // Shares are of "All"'s total, in tooltips and the description alike.
    expect(read(model).slice(0, 2)).toEqual(["All: 9", "North: 6 (66.7%)"]);
    expect(model.layoutSummary()).toBe(
      "Tree of revenue by region / store: 2 leaves in 1 group totaling 9. Largest: North 66.7%.",
    );
    // Of its rows, only the one without a revenue adds nothing.
    expect(left(model)).toEqual([["missing-value", 1, "revenue"]]);
    expect(model.items!.result()!.rowsOf!("[0]", gaps as never)).toEqual([0, 1, 2, 3]);
    // Hiding North leaves them.
    model.hidden.add(JSON.stringify([0, "North"]));
    model.scene(estimateText);
    expect(read(model)).toEqual(["All: 3"]);

    const alone = table({ region: category([null, null]) });
    const { model: rootOnly } = build({ marks: [tree(alone, { path: ["region"] })] });
    expect(read(rootOnly)).toEqual(["All: 2"]);
    expect(rootOnly.layoutSummary()).toBe("Tree of region: 0 leaves in 0 groups totaling 2.");
  });

  it("leave out rows under no top-level node, and say so, where nothing drawn stands for them", () => {
    const outside = [["missing-category", 2, "region"]];
    for (const mark of [
      tree(gaps, { ...levels, root: false }),
      treemap(gaps, levels),
      sunburst(gaps, levels),
    ]) {
      const { model } = build({ marks: [mark] });
      expect(read(model)[0]).toBe("North: 6 (100%)");
      expect(left(model)).toEqual(outside);
    }
    // "All" of a selection made where it was drawn stands for the rows counted.
    const undrawn = tree(gaps, { ...levels, root: false });
    const { model: rootless } = build({ marks: [undrawn] });
    expect(rootless.items!.result()!.rowsOf!("[0]", gaps as never)).toEqual([0, 1]);
    const counted = ["!=", ["field", "region"], null];
    expect(itemCondition(rootless, undrawn as never, "[0]", [0])).toEqual(counted);
    // Drilled into a node, each once, whatever else it is missing.
    const { model } = build({ marks: [tree(gaps, levels)] });
    model.items!.setDrillRoot(["North"]);
    model.scene(estimateText);
    expect(left(model)).toEqual(outside);
  });

  it('count each facet panel\'s rows under no top-level node in its "All"', () => {
    const { model, scene } = build({ facet: facet("quarter"), marks: [tree(gaps, levels)] });
    const totals = scene.panels.map(({ key }) =>
      model.items!.result(key)!.items!().map(({ value }) => value),
    );
    expect(totals).toEqual([
      [5, 2, 2],
      [4, 4, 4],
    ]);
    expect(left(model)).toEqual([["missing-value", 1, "revenue"]]);
  });

  it("draw the nodes whose value is zero, after the others and at the least size", () => {
    const sold = table({
      region: ["North", "North", "South"],
      city: ["Oslo", "Bergen", "Rome"],
      sales: [5, 0, 0],
    });
    const mark = tree(sold, { path: ["region", "city"], value: "sales" });
    const { model, scene } = build({ marks: [mark] });
    const all = [
      "All: 5",
      "North: 5 (100%)",
      "North / Oslo: 5 (100%)",
      "North / Bergen: 0 (0%)",
      "South: 0 (0%)",
      "South / Rome: 0 (0%)",
    ];
    expect(read(model)).toEqual(all);
    expect(new Set(names(scene).map(({ text }) => text))).toEqual(
      new Set(["All", "North", "Oslo", "Bergen", "South", "Rome"]),
    );
    const boxes = model.items!.result()!.items!().map(({ box }) => box);
    expect(boxes.map(({ width }) => width === 3)).toEqual([false, false, false, true, true, true]);
    const { x, y } = boxes[4]!;
    expect((model.inspect(x + 1.5, y + 1.5) as ItemInspection).key).toBe('[0,"South"]');
    expect(legendOf(scene).map(({ label }) => label)).toEqual(["North", "South"]);
    expect(model.layoutSummary()).toBe(
      "Tree of sales by region / city: 3 leaves in 2 groups totaling 5. Largest: North 100%.",
    );
    // Drilled into, a zero has no shares.
    expect(model.items!.result()!.drill!.opens('[0,"South"]')).toBe(true);
    model.items!.setDrillRoot(["South"]);
    model.scene(estimateText);
    expect(read(model)).toEqual(["South: 0", "South / Rome: 0"]);
  });

  it("draw a tree of zeros without shares, whatever its paint reads", () => {
    const none = table({
      region: ["North", "North", "South"],
      city: ["a", "b", "c"],
      n: [0, 0, 0],
    });
    for (const measure of ["value", "share", "depth"] as const) {
      const fillOpacity = { measure, range: [0.4, 1] } as const;
      const mark = tree(none, { path: ["region", "city"], value: "n", fillOpacity });
      const { model, scene } = build({ marks: [mark] });
      expect(read(model)).toEqual([
        "All: 0",
        "North: 0",
        "North / a: 0",
        "North / b: 0",
        "South: 0",
        "South / c: 0",
      ]);
      expect(model.layoutSummary()).toBe(
        "Tree of n by region / city: 3 leaves in 2 groups totaling 0.",
      );
      for (const { coords, radii, opacities } of points(scene))
        expect([...coords, ...radii!, ...(opacities ?? [])].every(Number.isFinite)).toBe(true);
    }
  });

  it("draw no node without a row that counts: missing, negative, hidden, or another panel's", () => {
    const odd = table({
      region: ["North", "North", "South", "West"],
      city: ["Oslo", "Bergen", "Rome", "Cork"],
      sales: [0, null, -1, 0],
      quarter: ["Q1", "Q1", "Q1", "Q2"],
    });
    const marks = [tree(odd, { path: ["region", "city"], value: "sales" })];
    const { model } = build({ marks });
    expect(read(model)).toEqual([
      "All: 0",
      "North: 0",
      "North / Oslo: 0",
      "West: 0",
      "West / Cork: 0",
    ]);
    expect(left(model)).toEqual([
      ["missing-value", 1, "sales"],
      ["negative", 1, "sales"],
    ]);
    model.hidden.add(JSON.stringify([0, "West"]));
    model.scene(estimateText);
    expect(read(model)).toEqual(["All: 0", "North: 0", "North / Oslo: 0"]);
    model.hidden.add(JSON.stringify([0, "North"]));
    model.scene(estimateText);
    expect(read(model)).toEqual([]);
    expect(model.layoutSummary()).toBe("Tree of sales by region / city, with nothing to show.");

    // A node with a row of its own and none drawn under it is a leaf.
    const own = table({ region: ["North", "North"], city: [null, "Oslo"], sales: [0, null] });
    expect(
      build({
        marks: [tree(own, { path: ["region", "city"], value: "sales" })],
      }).model.layoutSummary(),
    ).toBe("Tree of sales by region / city: 1 leaf in 1 group totaling 0.");

    const { model: faceted, scene } = build({ facet: facet("quarter"), marks });
    const drawn = scene.panels.map(({ key }) =>
      faceted.items!.result(key)!.items!().map(({ label }) => label),
    );
    expect(drawn).toEqual([
      ["All", "North", "North / Oslo"],
      ["All", "West", "West / Cork"],
    ]);
  });

  it("give names the room of the parts their level writes, drilled or not", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `x${i}`);
    const data = table({ a: rows.map(() => "N"), b: rows.map(() => "M"), c: rows });
    // Leaves named, and large values written at the level `large`.
    const drawn = (mark: typeof tree | typeof treemap, drill: boolean, large?: number) => {
      const value = { value: true, style: { fontSize: 60 } } as const;
      const content = [
        { field: "c", level: 3 } as const,
        ...(large === undefined ? [] : [{ ...value, level: large }]),
      ];
      const { model } = building(500, 300, { compiled: true })({
        legend: false,
        marks: [mark(data, { path: ["a", "b", "c"], labels: { content } })],
      });
      if (drill) model.items!.setDrillRoot(["N"]);
      const scene = model.scene(estimateText);
      const leaves = names(scene).filter(({ text }) => text.startsWith("x"));
      return {
        named: new Set(leaves.map(({ text }) => text)),
        boxes: model.items!.result()!.items!().map(({ box }) => box),
      };
    };
    for (const drill of [false, true]) {
      // A tree names every leaf, whatever its branches say.
      expect(drawn(tree, drill, 2).named).toEqual(new Set(rows));
      // A treemap's strips hold its parents' parts, not its leaves'.
      const plain = drawn(treemap, drill).boxes;
      expect(drawn(treemap, drill, 3).boxes).toEqual(plain);
      expect(drawn(treemap, drill, 2).boxes).not.toEqual(plain);
    }
  });

  it('name the whole tree by the content\'s parts of level 0, else "All"', () => {
    const totals = table({ a: ["N", "N"], b: ["x", "y"], v: [3, 4], whole: ["$7", "$7"] });
    const options = { path: ["a", "b"], value: "v", root: true } as const;
    const named = (mark: ReturnType<typeof tree>) => [
      ...new Set(
        names(building(390, 400, { compiled: true })({ marks: [mark] }).scene).map((n) => n.text),
      ),
    ];
    // Nodes none of whose parts are written have no name.
    const top = { field: "a", level: 1 } as const;
    expect(named(tree(totals, { ...options, labels: { content: [top] } })).sort()).toEqual([
      "All",
      "N",
    ]);
    const content = [{ field: "whole", level: 0 }, top, { value: true, level: 2 }] as const;
    expect(named(tree(totals, { ...options, labels: { content } })).sort()).toEqual([
      "$7",
      "3",
      "4",
      "N",
    ]);
  });
});
