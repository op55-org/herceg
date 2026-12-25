// The rows a drawn point stands for, read a point at a time (clicks) and a
// series' points at once (exports' items), alike, within an allowance.

import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import type { ChartMark, Mark } from "../../src/marks/mark.ts";
import { violin } from "../../src/marks/violin.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { pointRows, pointRowsOf } from "../../src/model/point-rows.ts";
import { staticCompilers } from "../../src/render/compilers.ts";

/** Each series' points of `mark`, drawn in a chart of it alone, and what reads them. */
function drawn(mark: ChartMark, options: Partial<ChartConfig> = {}) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", marks: [mark], ...options },
    undefined,
    staticCompilers(),
  );
  model.setSize(400, 300, 1);
  model.scene(estimateText);
  const panel = model.panels()[0]!;
  const series = model.drawnMarks()[0]!.series.filter((s) => s.length > 0);
  return { model, panel, series, mark: mark as unknown as Mark };
}

const values = Float64Array.from({ length: 200 }, (_, i) => (i * 37) % 101);
const data = table({
  v: values,
  w: Float64Array.from(values, (v) => (v * 13) % 7),
  group: Array.from(values, (v) => (v % 3 === 0 ? "a" : v % 3 === 1 ? "b" : null)),
  x: Array.from(values, (v) => String(v % 5)),
  y: Array.from(values, (v) => String(v % 4)),
});

describe("a point's rows", () => {
  it("are read a series at a time as they are a point at a time", () => {
    for (const mark of [
      heatmap(data, { x: "x", y: "y", color: "v" }),
      histogram(data, { x: "v", series: "group" }),
      histogram(data, { x: "v", cumulative: true }),
      histogram(data, { x: "v", y: "w", bins: 6 }),
      histogram(data, { x: "v", weight: "w" }),
      boxplot(data, { x: "x", y: "v" }),
      hexbin(data, { x: "v", y: "w", bins: 5 }),
    ]) {
      const { model, panel, series, mark: m } = drawn(mark);
      expect(series.length).toBeGreaterThan(0);
      for (const s of series) {
        const positions = Array.from({ length: s.length }, (_, k) => k);
        const all = pointRowsOf(model, m, s, positions, panel);
        for (const position of positions) {
          const rows = [...all.get(position)!];
          expect(rows).toEqual([...pointRows(model, m, s, position, panel)]);
          // Of a summary whose points may share rows, those its predicate holds of.
          const member = !m.members && m.summarized?.(s, position);
          if (member)
            expect(rows).toEqual(
              Array.from({ length: data.length }, (_, row) => row).filter(member),
            );
        }
      }
    }
  });

  it("are a distribution's group's, of its category and series value, with a value", () => {
    const rows = table({
      place: ["a", "b", null, "a", "b", "a", "b"],
      kind: ["x", "x", "x", "y", null, "x", "x"],
      v: [1, 2, 3, 4, 5, Number.NaN, 6],
    });
    // Rows missing a category or a series value have groups where the fields' displays keep them.
    const kept = {
      fields: [{ match: { field: ["place", "kind"] }, includeMissingCategory: true }],
    };
    for (const make of [boxplot, boxen, violin])
      for (const [options, expected] of [
        [{}, { x: [[0], [1, 6]], y: [[3]] }],
        [kept, { x: [[0], [1, 6], [2]], y: [[3]], null: [[4]] }],
      ] as const) {
        const mark = make(rows, { x: "place", y: "v", series: "kind" });
        const { model, panel, series, mark: m } = drawn(mark, options);
        const read = series.map((s) => {
          const positions = Array.from({ length: s.length }, (_, k) => k);
          const found = pointRowsOf(model, m, s, positions, panel);
          return [String(JSON.parse(s.key)[1]), positions.map((k) => [...found.get(k)!])];
        });
        expect(Object.fromEntries(read), mark.spec.type).toEqual(expected);
      }
  });

  it("stop being read once they pass the allowance", () => {
    // A cumulative histogram's last bin holds every row: read row by row, past one.
    const { model, panel, series, mark } = drawn(histogram(data, { x: "v", cumulative: true }));
    let read = 0;
    const counted = new Proxy(mark, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (key !== "summarized") return typeof value === "function" ? value.bind(target) : value;
        return (s: never, position: never) => {
          const member = target.summarized!(s, position);
          return (row: number) => {
            read++;
            return member(row);
          };
        };
      },
    });
    const s = series[0]!;
    const refused = new Error("past the allowance");
    let held = 0;
    expect(() =>
      pointRowsOf(model, counted, s, [s.length - 1], panel, (count) => {
        held += count;
        if (held > 1) throw refused;
      }),
    ).toThrow(refused);
    expect(read).toBeLessThan(values.length);
  });
});
