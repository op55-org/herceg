import { expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panelSeries, xScale, yScale } from "../helpers/scales.ts";

function build(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(600, 350, 1);
  model.scene(estimateText);
  return model;
}
function boundaries(model: ChartModel, horizontal = false) {
  return model
    .series()
    .filter((s) => s.label === "a" || s.label === "b")
    .map((s) => ({
      top: Array.from(horizontal ? s.x : s.y),
      base: Array.from((horizontal ? s.x0 : s.y0)!),
      order: s.stackIndex ?? s.edges?.order,
      edges: s.edges && { top: Array.from(s.edges.top), base: Array.from(s.edges.bottom!) },
    }));
}

for (const horizontal of [false, true]) {
  for (const stack of ["fill", "center"] as const) {
    it(`${stack} appends mask missing positions along ${horizontal ? "y" : "x"} through rolling drops`, () => {
      const data = table({ t: [0, 1], a: [2, 4], b: [6, 4] }, { maxRows: 4 });
      const mark = (source: typeof data) =>
        horizontal
          ? area(source, { y: "t", x: ["a", "b"], orient: "y", stack })
          : area(source, { x: "t", y: ["a", "b"], stack });
      const model = build({ marks: [mark(data)] });
      for (const t of [Number.NaN, Infinity, -Infinity, 2, 3, 4]) {
        data.append({
          t: [t],
          a: [Number.isFinite(t) ? 2 : 1000],
          b: [Number.isFinite(t) ? 6 : 1000],
        });
        model.scene(estimateText);
        const fresh = build({
          marks: [
            mark(table({ t: data.numbers("t"), a: data.numbers("a"), b: data.numbers("b") })),
          ],
        });
        expect(boundaries(model, horizontal)).toEqual(boundaries(fresh, horizontal));
        expect((horizontal ? xScale(model) : yScale(model))!.domain).toEqual(
          (horizontal ? xScale(fresh) : yScale(fresh))!.domain,
        );
      }
    });
  }
  for (const long of [false, true]) {
    for (const stackOrder of ["input", "inside-out"] as const) {
      it(`reused ${long ? "union" : "field"} wiggle stacks follow category order along ${horizontal ? "y" : "x"} (${stackOrder})`, () => {
        const data = table({
          t: ["A", "B", "C", "A", "B", "C"],
          a: [2, 4, 3, 6, 4, 5],
          b: [6, 4, 5, 2, 4, 3],
          s: ["a", "a", "a", "b", "b", "b"],
        });
        const make = () =>
          horizontal
            ? area(data, {
                id: "stream",
                y: "t",
                x: long ? "a" : ["a", "b"],
                ...(long ? { series: "s" as const } : {}),
                stack: { offset: "wiggle", order: stackOrder },
              })
            : area(data, {
                id: "stream",
                x: "t",
                y: long ? "a" : ["a", "b"],
                ...(long ? { series: "s" as const } : {}),
                stack: { offset: "wiggle", order: stackOrder },
              });
        const mark = make();
        build({ marks: [mark] });
        const prefixData = table({ t: ["C", "B", "A"], v: [0, 0, 0] });
        const prefix = horizontal
          ? bar(prefixData, { y: "t", x: "v" })
          : bar(prefixData, { x: "t", y: "v" });
        const reused = build({ marks: [prefix, mark] });
        const fresh = build({ marks: [prefix, make()] });
        expect(boundaries(reused, horizontal)).toEqual(boundaries(fresh, horizontal));
      });
    }
  }
}

for (const stack of ["fill", "wiggle"] as const) {
  for (const long of [false, true]) {
    it(`${stack} inside-out rolling ${long ? "union" : "field"} stacks reorder when a peak leaves`, () => {
      const a = [100, 0, 1, 5],
        b = [0, 4, 0, 0];
      const data = table(
        {
          t: long ? [0, 0, 1, 1, 2, 2, 3, 3] : [0, 1, 2, 3],
          a: long ? a.flatMap((v, i) => [v, b[i]!]) : a,
          b: long ? b.flatMap((v) => [v, v]) : b,
          s: long ? ["a", "b", "a", "b", "a", "b", "a", "b"] : ["a", "a", "a", "a"],
        },
        { maxRows: long ? 8 : 4 },
      );
      const make = (source: typeof data) =>
        area(source, {
          x: "t",
          y: long ? "a" : ["a", "b"],
          ...(long ? { series: "s" as const } : {}),
          stack: { offset: stack, order: "inside-out" },
        });
      const model = build({ marks: [make(data)] });
      expect(boundaries(model).map((s) => s.order)).toEqual([0, 1]);
      for (let t = 4; t < 8; t++) {
        data.append(
          long
            ? { t: [t, t], a: [2, 0], b: [0, 0], s: ["a", "b"] }
            : { t: [t], a: [2], b: [0], s: ["a"] },
        );
        model.scene(estimateText);
        const fresh = table({
          t: data.numbers("t"),
          a: data.numbers("a"),
          b: data.numbers("b"),
          s: Array.from({ length: data.length }, (_, row) => data.value("s", row) as string),
        });
        expect(boundaries(model)).toEqual(boundaries(build({ marks: [make(fresh)] })));
        if (t === 4) expect(boundaries(model).map((s) => s.order)).toEqual([1, 0]);
      }
    });
  }
}

for (const long of [false, true]) {
  it(`rejects overflowing wiggle boundaries with finite totals in ${long ? "union" : "field"} stacks and recovers`, () => {
    const a = [1e308, 0, 0, 1e308, 0],
      b = [0, 1e308, 1e307, 0, 1e308];
    const data = table({
      t: long ? [0, 0, 1, 1, 2, 2, 3, 3, 4, 4] : [0, 1, 2, 3, 4],
      a: long ? a.flatMap((v, i) => [v, b[i]!]) : a,
      b: long ? b.flatMap((v) => [v, v]) : b,
      s: long ? ["a", "b", "a", "b", "a", "b", "a", "b", "a", "b"] : ["a", "a", "a", "a", "a"],
    });
    const model = new ChartModel({
      marks: [
        area(data, {
          x: "t",
          y: long ? "a" : ["a", "b"],
          ...(long ? { series: "s" as const } : {}),
          stack: "wiggle",
        }),
      ],
    });
    model.setSize(600, 350, 1);
    for (let attempt = 0; attempt < 2; attempt++)
      expect(() => model.scene(estimateText)).toThrow(/boundary.*rescale the values/);
    data.set(long ? "a" : "b", long ? 9 : 4, 0);
    expect(() => model.scene(estimateText)).not.toThrow();
  });
}

it("draws facet stacks again after an edit, and without a hidden field, as a fresh chart does", () => {
  const data = table({
    t: [0, 1, 0, 1],
    a: [2, 4, 4, 2],
    b: [6, 4, 4, 6],
    p: ["N", "N", "S", "S"],
  });
  const chart = () =>
    build({
      marks: [area(data, { x: "t", y: ["a", "b"], stack: "fill" })],
      facet: facet("p"),
    });
  const tops = (model: ChartModel) =>
    model.panels().flatMap(({ key }) => panelSeries(model, key).map(({ y }) => Array.from(y)));
  const model = chart();
  const before = tops(model);
  data.set("a", 1, 8);
  model.scene(estimateText);
  expect(tops(model)).not.toEqual(before);
  expect(tops(model)).toEqual(tops(chart()));
  // "b" stands on "a"'s share of each row, and on nothing once "a" is hidden.
  const floors = () =>
    model.panels().map(({ key }) => Array.from(panelSeries(model, key).at(-1)!.y0!));
  const shares = [2 / 8, 8 / 12, 4 / 8, 2 / 8];
  expect(floors()).toEqual([shares, shares]);
  const fresh = chart();
  for (const drawn of [model, fresh]) {
    drawn.hidden.add(drawn.series()[0]!.key);
    drawn.scene(estimateText);
  }
  expect(floors()).toEqual([Array(4).fill(0), Array(4).fill(0)]);
  expect(tops(model)).toEqual(tops(fresh));
});
