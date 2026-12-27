// Trees drawn as branches: where names go in each direction, what the
// pointer finds, and the root that is drawn. What trees share with
// treemaps and sunbursts is tested with those, and by their contracts.

import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { tree } from "../../src/marks/tree.ts";
import { itemCondition } from "../../src/model/item-conditions.ts";
import type { ItemInspection } from "../../src/model/model.ts";
import type { LabelsGeometry, PointGeometry, Scene, TextItem } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";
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
        // A row without a name is in neither tree, unless its node is kept.
        [
          tree(staff, { path: ["name"], tooltip }),
          {},
          [0, 1, 2],
          ["!=", ["field", "name"], null],
          "Alles|Oslo|3",
        ],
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
});
