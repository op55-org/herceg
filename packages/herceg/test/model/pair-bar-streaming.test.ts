import { describe, expect, it } from "vitest";
import { rowView } from "../../src/data/row-view.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { bar } from "../../src/marks/bar.ts";
import type { Series } from "../../src/marks/series.ts";
import { ChartModel } from "../../src/model/model.ts";

const batch = (from: number, length: number, fill: boolean, repeat = false) => ({
  p: Float64Array.from({ length }, (_, k) => (repeat ? (from + k) % 7 : from + k)),
  r: Array.from({ length }, (_, k) => `r${(from + k) % 5}`),
  a: Float64Array.from({ length }, (_, k) =>
    (from + k) % 13 === 0 ? Number.NaN : fill ? k % 4 : (k % 7) - 3,
  ),
  b: Float64Array.from({ length }, (_, k) => (fill ? 3 : (k % 9) - 4)),
  c: Float64Array.from({ length }, (_, k) => (fill ? 4 : (k % 11) - 5)),
});

for (const horizontal of [false, true])
  for (const groupBy of [undefined, "field", "series"] as const)
    for (const fill of [false, true])
      describe(`${horizontal ? "horizontal" : "vertical"} ${groupBy ?? "combined"} ${fill ? "fill" : "signed"}`, () => {
        const options = {
          id: "m",
          ...(horizontal
            ? ({ x: ["a", "b", "c"], y: "p", orient: "y" } as const)
            : ({ x: "p", y: ["a", "b", "c"] } as const)),
          series: "r" as const,
          stack: { ...(groupBy && { groupBy }), ...(fill && { offset: "fill" as const }) },
        };
        const snapshot = (series: readonly Series[]) =>
          series.map((s) => ({
            key: s.key,
            ends: Array.from(s.rows!.subarray(0, s.length), (r) =>
              horizontal
                ? [s.x0?.[r], s.x[r], s.stackTotals?.[r]]
                : [s.y0?.[r], s.y[r], s.stackTotals?.[r]],
            ),
          }));
        it("equals a fresh build when dense and sparse updates alternate", () => {
          const data = table(batch(0, 1000, fill, true), { maxRows: 3000 });
          const model = new ChartModel({ marks: [bar(data, options)] });
          model.setSize(480, 300, 1);
          model.scene(estimateText);
          let from = 1000;
          for (const [count, repeat] of [
            [10, true],
            [10, false],
            [10, true],
            [10, false],
          ] as const) {
            const before = model.series().map((s) => (horizontal ? s.x : s.y) as Float64Array);
            data.append(batch(from, count, fill, repeat));
            from += count;
            model.scene(estimateText);
            model.series().forEach((s, i) => {
              expect(((horizontal ? s.x : s.y) as Float64Array).buffer).toBe(before[i]!.buffer);
            });
            const view = rowView(data, { filter: ["==", 1, 1] });
            const fresh = new ChartModel({ marks: [bar(view, options)] });
            fresh.setSize(480, 300, 1);
            fresh.scene(estimateText);
            expect(snapshot(model.series())).toEqual(snapshot(fresh.series()));
            view.dispose();
          }
        });
        it("reuses boundaries on append and equals a fresh position stack through repeated positions, rolling, hiding and edits", () => {
          const data = table(batch(0, 100, fill), { maxRows: 180 });
          const model = new ChartModel({ marks: [bar(data, options)] });
          model.setSize(480, 300, 1);
          model.scene(estimateText);
          const boundaries = model.series().map((s) => (horizontal ? s.x : s.y) as Float64Array);
          let from = 100;
          for (const [count, repeat] of [
            [10, false],
            [20, true],
            [100, true],
            [200, false],
            [3, true],
          ] as const) {
            data.append(batch(from, count, fill, repeat));
            from += count;
            model.scene(estimateText);
            if (from === 110)
              model.series().forEach((s, i) => {
                expect(((horizontal ? s.x : s.y) as Float64Array).buffer).toBe(
                  boundaries[i]!.buffer,
                );
              });
            // A view forces the independent from-scratch bar path, including identical row order.
            const view = rowView(data, { filter: ["==", 1, 1] });
            const fresh = new ChartModel({ marks: [bar(view, options)] });
            fresh.setSize(480, 300, 1);
            fresh.scene(estimateText);
            expect(snapshot(model.series())).toEqual(snapshot(fresh.series()));
            view.dispose();
          }
          for (const hidden of [true, false]) {
            const key = model.series()[0]!.key;
            if (hidden) model.hidden.add(key);
            else model.hidden.delete(key);
            data.replace(0, { a: [fill ? 7 : -7] });
            model.scene(estimateText);
            const view = rowView(data, { filter: ["==", 1, 1] });
            const fresh = new ChartModel({ marks: [bar(view, options)] });
            fresh.setSize(480, 300, 1);
            if (hidden) fresh.hidden.add(key);
            fresh.scene(estimateText);
            expect(snapshot(model.series())).toEqual(snapshot(fresh.series()));
            view.dispose();
          }
        });
      });
