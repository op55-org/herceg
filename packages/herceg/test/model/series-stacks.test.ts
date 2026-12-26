// Stacks of series split by a field: areas stacked on the x positions of
// all their series, and bars stacked position by position, as charts draw,
// inspect, describe, split, and stream them.
import { describe, expect, it } from "vitest";
import { category, encodedCategory } from "../../src/data/column.ts";
import { type Schema, type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import type { Polyline } from "../../src/lod/polyline.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type AxisInspection, type ChartConfig, ChartModel } from "../../src/model/model.ts";
import type { AreaGeometry, RectGeometry, Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { positionOf, stopsOf } from "../helpers/keyboard.ts";
import { xScale, yScale } from "../helpers/scales.ts";

function sceneOf(config: ChartConfig): { model: ChartModel; scene: Scene } {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(600, 300, 1);
  return { model, scene: model.scene(estimateText) };
}

const areas = (scene: Scene, panel = 0) =>
  scene.panels[panel]!.marks.filter((m): m is AreaGeometry => m.kind === "area");

const points = (path: Polyline) =>
  Array.from({ length: path.count }, (_, i): [number, number] => [
    path.coords[i * 2]!,
    path.coords[i * 2 + 1]!,
  ]);

/** Requests per minute by status: 500 has no row at minute 1, 404 only one row. */
const requests = () =>
  table({
    minute: [0, 1, 2, 0, 2, 3, 1],
    count: [1, 2, 3, 10, 20, 30, 5],
    status: category(["200", "200", "200", "500", "500", "500", "404"]),
  });

const stacked = <S extends Schema>(data: Table<S>, options: Record<string, unknown> = {}) =>
  area(
    data as never,
    {
      x: "minute",
      y: "count",
      series: "status",
      stack: true,
      ...options,
    } as never,
  );

describe("areas stacked by a series field", () => {
  it("draw every layer on every minute any of them has, sharing their edges", () => {
    const { scene, model } = sceneOf({ marks: [stacked(requests())] });
    const [ok, error, missing] = areas(scene);
    const y = yScale(model)!;
    // The 500s are drawn flat at minute 1, where they have no row.
    expect(points(error!.lower!).map(([, py]) => y.invert(py))).toEqual([1, 2, 3, 0].map(near));
    expect(points(error!.upper).map(([, py]) => y.invert(py))).toEqual([11, 2, 23, 30].map(near));
    expect(points(error!.lower!)).toEqual(points(ok!.upper));
    expect(points(missing!.lower!)).toEqual(points(error!.upper));
    // The first layer stands on the baseline, with no lower edge of its own.
    expect(ok!.lower).toBeNull();
  });

  it("report each series' own rows, where they are drawn, in tooltips and the keyboard", () => {
    const { model } = sceneOf({ marks: [stacked(requests())] });
    const x = xScale(model)!;
    const y = yScale(model)!;
    const at = (minute: number) => model.inspect(x.map(minute), y.map(5))!;
    // Minute 1: the 404s and 200s have rows there; the 500s do not.
    expect(at(1).points.map((p) => [p.label, p.value, p.row])).toEqual([
      ["200", 2, 1],
      ["404", 5, 6],
    ]);
    expect(at(1).points[1]!.py).toBeCloseTo(y.map(7));
    // Each series is a keyboard stop of its own, reading the stack at its rows.
    expect(stopsOf(model, "").map((s) => s.label)).toEqual(["200", "500", "404"]);
    const error = model.series()[1]!;
    const third = positionOf(model, error.key, 2)!;
    expect(third.value).toBe(3);
    expect(third.points.map((p) => [p.label, p.value, p.py])).toEqual([["500", 30, y.map(30)]]);
  });

  it("describe each series by its own rows", () => {
    const { model } = sceneOf({ marks: [stacked(requests())] });
    const text = describeChart(model);
    expect(text).toContain("500: 3 points, from 10 to 30, last 30");
    expect(text).toContain("404: 1 point, from 5 to 5, last 5");
  });

  it("let hidden series out of the stack, and out of the minutes it is on", () => {
    const { model } = sceneOf({ marks: [stacked(requests())] });
    const missing = () => model.series()[2]!;
    model.hidden.add(model.series()[1]!.key);
    model.scene(estimateText);
    expect(Array.from(missing().edges!.x)).toEqual([0, 1, 2]);
    expect(Array.from(missing().edges!.top)).toEqual([1, 7, 3]);
    model.hidden.add(model.series()[0]!.key);
    model.scene(estimateText);
    // Alone, the 404s stand on zero at their one minute.
    expect(missing().edges!.bottom).toBeUndefined();
    expect(Array.from(missing().edges!.top)).toEqual([5]);
  });

  it("interpolate a series between its rows with stack.gaps", () => {
    const { model } = sceneOf({
      marks: [stacked(requests(), { stack: { gaps: "interpolate" } })],
    });
    expect(Array.from(model.series()[1]!.edges!.top)).toEqual([11, 17, 23, 30]);
  });

  it("draw layers standing on zero down to the bottom of a log axis", () => {
    const { scene } = sceneOf({ marks: [stacked(requests())], y: { type: "log" } });
    const [ok, error] = areas(scene);
    const bottom = scene.panels[0]!.plot.y + scene.panels[0]!.plot.height;
    // The 500s at minute 3 stand on the 200s' zero.
    expect(points(error!.lower!).at(-1)![1]).toBeCloseTo(bottom);
    expect(points(error!.upper)).toHaveLength(4);
    expect(points(ok!.upper)).toHaveLength(4);
    // Stacks of fields, too.
    const fields = table({ x: [0, 1, 2], a: [0, 2, 3], b: [5, 5, 5] });
    const wide = sceneOf({
      marks: [area(fields, { x: "x", y: ["a", "b"], stack: true })],
      y: { type: "log" },
    }).scene;
    expect(points(areas(wide)[1]!.lower!)[0]![1]).toBeCloseTo(bottom);
  });

  it("stack each facet panel's layers apart", () => {
    const data = table({
      minute: [0, 1, 0, 1, 0, 2, 1],
      count: [1, 2, 10, 20, 3, 4, 5],
      status: category(["200", "200", "500", "500", "200", "500", "404"]),
      region: category(["eu", "eu", "eu", "eu", "us", "us", "us"]),
    });
    const { model } = sceneOf({ marks: [stacked(data)], facet: facet("region") });
    const [ok, error, missing] = model.series();
    const [eu, us] = [model.parts(error!)[0]!, model.parts(error!)[1]!];
    expect(Array.from(eu.edges!.x)).toEqual([0, 1]);
    expect(Array.from(eu.edges!.top)).toEqual([11, 22]);
    // In the us panel, the 500s stand on the 200s' 3 at minute 0 and on nothing at 1 and 2.
    expect(Array.from(us.edges!.x)).toEqual([0, 1, 2]);
    expect(Array.from(us.edges!.top)).toEqual([3, 0, 4]);
    expect(Array.from(model.parts(missing!)[1]!.edges!.top)).toEqual([3, 5, 4]);
    // Rows keep their tops whichever panel they are in.
    expect(Array.from(eu.y)).toEqual([1, 2, 11, 22, 3, 4, 5]);
    expect(model.parts(ok!)[0]!.y0).toBeUndefined();
    model.hidden.add(ok!.key);
    model.scene(estimateText);
    expect(Array.from(model.parts(model.series()[1]!)[0]!.edges!.top)).toEqual([10, 20]);
  });

  it("load from specs, which refuse stack.gaps without a series field", () => {
    const spec = (mark: Record<string, unknown>) =>
      ({
        data: { t: { columns: { x: [0, 1], y: [1, 2], s: ["a", "b"] } } },
        marks: [{ type: "area", x: "x", y: "y", ...mark }],
      }) as never;
    const { config } = loadSpec(spec({ series: "s", stack: { gaps: "interpolate" } }));
    expect(config.marks[0]!.spec).toMatchObject({ stack: { gaps: "interpolate" } });
    expect(() => loadSpec(spec({ stack: { gaps: "zero" } }))).toThrow(
      "area stack.gaps: for stacks by a series field; give series, or drop gaps",
    );
    expect(() => loadSpec(spec({ series: "s", stack: { gaps: "linear" } }))).toThrow(
      /stack\.gaps: expected "zero" or "interpolate"/,
    );
  });
});

describe("areas stacked by sign", () => {
  /** A team losing 10 and one gaining 20 each month, as Novi charts them. */
  const months = () =>
    table({
      m: category(["Jan", "Jan", "Feb", "Feb"]),
      team: category(["A", "B", "A", "B"]),
      v: [-10, 20, -10, 20],
    });
  const wide = () => table({ m: category(["Jan", "Feb"]), a: [-10, -10], b: [20, 20] });
  const y = (path: Polyline | null, model: ChartModel) =>
    points(path!).map(([, py]) => yScale(model)!.invert(py));

  it("stack positive values up from zero and negative ones down, as bars do", () => {
    for (const curve of ["linear", "monotone"] as const) {
      for (const mark of [
        area(months(), { x: "m", y: "v", series: "team", stack: true, curve }),
        area(wide(), { x: "m", y: ["a", "b"], stack: true, curve }),
      ]) {
        const { scene, model } = sceneOf({ marks: [mark] });
        const [down, up] = areas(scene);
        expect(yScale(model)!.domain[0]).toBeLessThanOrEqual(-10);
        expect(yScale(model)!.domain[1]).toBeGreaterThanOrEqual(20);
        expect(y(down!.upper, model)).toEqual([-10, -10].map(near));
        // The second layer stands on zero, not on the first.
        expect(y(up!.upper, model)).toEqual([20, 20].map(near));
        expect(y(up!.lower, model)).toEqual([0, 0].map(near));
      }
    }
    // As bars of the same rows do.
    const bars = sceneOf({
      marks: [bar(months(), { x: "m", y: "v", series: "team", stack: true })],
    });
    expect(yScale(bars.model)!.domain).toEqual(
      yScale(
        sceneOf({ marks: [area(months(), { x: "m", y: "v", series: "team", stack: true })] }).model,
      )!.domain,
    );
  });

  it("move a series whose sign changes between the two stacks", () => {
    // a goes from -10 to 5: at Mar it stands up from zero, under b.
    const data = table({ m: category(["Jan", "Feb", "Mar"]), a: [-10, -10, 5], b: [20, 20, 20] });
    for (const curve of ["linear", "monotone"] as const) {
      const { scene, model } = sceneOf({
        marks: [area(data, { x: "m", y: ["a", "b"], stack: true, curve })],
      });
      const [a, b] = areas(scene);
      expect(y(a!.upper, model)).toEqual([-10, -10, 5].map(near));
      expect(y(b!.lower, model)).toEqual([0, 0, 5].map(near));
      expect(y(b!.upper, model)).toEqual([20, 20, 25].map(near));
      // Monotone edges are straight where a layer changes stacks, and
      // curved where it stays: b's base on zero is the zero line.
      if (curve === "monotone") {
        expect(b!.lower!.curved).toBe(true);
        // Each point's controls are those of the segment ending at it.
        expect(Number.isNaN(b!.lower!.controls[4]!)).toBe(false);
        expect(Number.isNaN(b!.lower!.controls[8]!)).toBe(true);
      }
    }
  });

  it("read each series' own value where its layer is drawn, and total its net sum", () => {
    const { model } = sceneOf({
      marks: [
        area(months(), { x: "m", y: "v", series: "team", stack: true, tooltip: { total: true } }),
      ],
    });
    model.writers = tooltipWriters;
    model.scene(estimateText);
    const x = xScale(model)!;
    const scale = yScale(model)!;
    const reading = model.inspect(x.map(0), scale.map(5)) as AxisInspection;
    expect(reading.points.map((p) => [p.label, p.value, p.py])).toEqual([
      ["A", -10, scale.map(-10)],
      ["B", 20, scale.map(20)],
    ]);
    expect(reading.totals?.[0]?.value).toBe(10);
    // The description and the keyboard read the values, not the stack.
    expect(describeChart(model)).toContain("A: 2 points, from -10 to -10");
  });

  it("still refuse negative values in shares and streams", () => {
    for (const stack of ["fill", "center", "wiggle"] as const)
      expect(() =>
        sceneOf({ marks: [area(months(), { x: "m", y: "v", series: "team", stack })] }),
      ).toThrow(/negative values have no nonnegative share or stream thickness/);
  });
});

/** y values are read back through the scale, which rounds to pixels in single precision. */
function near(value: number) {
  return expect.closeTo(value, 4);
}

describe("stacks of series over streaming tables", () => {
  /** Two series at each minute, and a third at every other one. */
  function rows(from: number, count: number) {
    const out = { minute: [] as number[], count: [] as number[], status: [] as string[] };
    for (let m = from; m < from + count; m++) {
      for (const status of m % 2 ? ["200", "500"] : ["500", "200", "404"]) {
        out.minute.push(m);
        out.count.push(m % 7 === 3 && status === "500" ? Number.NaN : ((m * 5) % 11) - 2);
        out.status.push(status);
      }
    }
    return out;
  }

  /** The table's rows in a table of their own, categories in the same order. */
  const copy = <S extends Schema>(data: Table<S>) => {
    const { codes, dictionary } = data.categories("status" as never);
    return table({
      minute: Array.from(data.numbers("minute" as never)),
      count: Array.from(data.numbers("count" as never)),
      status: encodedCategory(codes.slice(), [...dictionary]),
    });
  };

  const drawn = (model: ChartModel) =>
    model.scene(estimateText).panels[0]!.marks.map((mark) => {
      if (mark.kind === "rect") {
        const { rects, count } = mark as RectGeometry;
        return Array.from(rects.subarray(0, count * 4));
      }
      const { upper, lower } = mark as AreaGeometry;
      return [points(upper), lower && points(lower)];
    });

  for (const [name, mark] of [
    ["areas", <S extends Schema>(data: Table<S>) => stacked(data)],
    [
      "interpolated areas",
      <S extends Schema>(data: Table<S>) => stacked(data, { stack: { gaps: "interpolate" } }),
    ],
    [
      "bars",
      <S extends Schema>(data: Table<S>) =>
        bar(data as never, { x: "minute", y: "count", series: "status", stack: true } as never),
    ],
  ] as const) {
    it(`draw ${name} as a chart of the same rows does`, async () => {
      const data = table(rows(0, 40), { maxRows: 97 });
      const streaming = new ChartModel({ locale: "en-US", marks: [mark(data)] });
      streaming.setSize(600, 300, 1);
      streaming.scene(estimateText);
      // Rows are grouped as they stream once the grouping's code has loaded.
      await import("../../src/marks/split.ts");
      await new Promise((resolve) => setTimeout(resolve, 0));
      let next = 40;
      for (const count of [1, 1, 5, 30, 1, 80, 2]) {
        data.append(rows(next, count));
        next += count;
        const fresh = sceneOf({ marks: [mark(copy(data))] }).model;
        expect(drawn(streaming)).toEqual(drawn(fresh));
        const tops = (model: ChartModel) => model.series().map((s) => Array.from(s.y));
        expect(tops(streaming)).toEqual(tops(fresh));
        expect(streaming.series()[0]!.stream).toBeDefined();
      }
    });
  }
});

describe("bars stacked by a series field, hovered", () => {
  it("read the segment under the pointer, and nearest a segment's top outside them", () => {
    const { model } = sceneOf({
      inspection: { mode: "nearest" },
      marks: [bar(requests(), { x: "minute", y: "count", series: "status", stack: true })],
    });
    const [x, y] = [xScale(model)!, yScale(model)!];
    const read = (minute: number, count: number) =>
      model.inspect(x.map(minute), y.map(count))?.points.map((p) => [p.label, p.row]);
    // At minute 0, 500's segment runs from 1 to 11: inside it, nearer 200's top.
    expect(read(0, 2)).toEqual([["500", 3]]);
    expect(read(0, 0.5)).toEqual([["200", 0]]);
    // Above the stack, its top segment.
    expect(read(0, 14)).toEqual([["500", 3]]);
  });
});
