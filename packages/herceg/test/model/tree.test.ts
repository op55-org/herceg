// Trees drawn as branches: where names go in each direction, what the
// pointer finds, and the root that is drawn. What trees share with
// treemaps and sunbursts is tested with those, and by their contracts.

import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { tree } from "../../src/marks/tree.ts";
import type { ItemInspection } from "../../src/model/model.ts";
import type { LabelsGeometry, PointGeometry, Scene, TextItem } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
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

describe("trees", () => {
  for (const direction of ["right", "left", "down", "up"] as const)
    for (const width of [390, 720])
      it(`name nodes inside the chart and apart, growing ${direction} in ${width} px`, () => {
        const { model, scene } = build(
          { marks: [tree(sales, { path, value: "revenue", direction })] },
          width,
        );
        const boxes = names(scene).map(boxOf);
        const plot = scene.panels[0]!.plot;
        // Every node's name, but for one a narrow chart may cut or leave out.
        expect(boxes.length).toBeGreaterThanOrEqual(width === 390 ? 8 : 10);
        boxes.forEach(([x0, y0, x1, y1], i) => {
          const { text } = names(scene)[i]!;
          expect(x0! >= plot.x - 0.01 && x1! <= plot.x + plot.width + 0.01, text).toBe(true);
          expect(y0! >= plot.y - 0.01 && y1! <= plot.y + plot.height + 0.01, text).toBe(true);
          for (const [a0, b0, a1, b1] of boxes.slice(i + 1))
            expect(x0! < a1! && x1! > a0! && y0! < b1! && y1! > b0!, text).toBe(false);
        });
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
    // The whole tree's is no item.
    expect(drawn()).toEqual([10, 9, "All"]);
    expect(drawn(false)).toEqual([9, 9, "Asia"]);
    expect(drawn(undefined, "Europe")).toEqual([6, 6, "Euro"]);
    expect(drawn(false, "Europe")).toEqual([5, 5, "Fran"]);
  });
});
