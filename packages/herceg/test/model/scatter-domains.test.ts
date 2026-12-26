import { expect, it } from "vitest";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { ChartMark, Mark } from "../../src/marks/mark.ts";
import { point } from "../../src/marks/point.ts";
import { ChartModel } from "../../src/model/model.ts";

function domains(mark: ChartMark) {
  const model = new ChartModel({ marks: [mark] });
  model.setSize(400, 300, 1);
  model.scene(estimateText);
  const series = model.drawnMarks()[0]!.series;
  const drawn = mark as unknown as Mark;
  return {
    x: (log = false) => drawn.xExtent(series, log),
    y: (a: number, b: number, log = false) => drawn.yExtent(series, a, b, log),
  };
}

it("uses live scatter bounds for the whole table and exact bounds inside a viewport", () => {
  const data = table({ x: [3, -1, 6, 2], y: [10, -8, 4, 23] });
  const points = point(data, { x: "x", y: "y" });
  let d = domains(points);
  expect(d.x()).toEqual([-1, 6]);
  expect(d.x(true)).toEqual([2, 6]);
  expect(d.y(6, -1)).toEqual([-8, 23]);
  expect(d.y(-1, 6, true)).toEqual([4, 23]);
  expect(d.y(3, 6)).toEqual([4, 10]);
  expect(d.y(8, 9)).toBeUndefined();

  data.replace(1, { x: [5], y: [42] });
  d = domains(points);
  expect(d.x()).toEqual([2, 6]);
  expect(d.y(2, 6)).toEqual([4, 42]);
  data.append({ x: [Number.NaN, Infinity], y: [-100, 100] });
  expect(domains(points).y(-1, 6)).toEqual([4, 42]);

  const part = domains(point(rowView(data, { filter: col("x").lt(5) }), { x: "x", y: "y" }));
  expect(part.x()).toEqual([2, 3]);
  expect(part.y(-10, 10)).toEqual([10, 23]);
});
