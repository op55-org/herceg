// Custom marks moving to changed values: what a chart keeps of their
// tables, how items match, and the values their `draw` reads in frames
// between, evaluated at explicit times.

import { afterEach, describe, expect, it, vi } from "vitest";
import { type RowView, rowView } from "../../src/data/row-view.ts";
import { type Schema, type Table, table } from "../../src/data/table.ts";
import { keepCustom } from "../../src/dom/value-custom.ts";
import {
  frameAt,
  MOVING_ITEMS,
  plan,
  rolesOf,
  snapshot,
  type Tween,
} from "../../src/dom/value-transition.ts";
import { estimateText, shapeOf } from "../../src/layout/text.ts";
import { inset, panel } from "../../src/layout.ts";
import { Polyline } from "../../src/lod/polyline.ts";
import { monotonePolyline } from "../../src/marks/curve.ts";
import { type CustomDataOptions, custom } from "../../src/marks/custom.ts";
import { point } from "../../src/marks/point.ts";
import { segment } from "../../src/marks/segment.ts";
import { planAxis } from "../../src/model/axis.ts";
import { axisGuide } from "../../src/model/axis-guide.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { PathShape, Scene, ShapesGeometry } from "../../src/scene/scene.ts";
import { plotCuts } from "../../src/scene/scene.ts";

const clock = vi.hoisted(() => ({ frame: 0 }));
vi.mock("../../src/dom/scheduler.ts", () => ({
  frameCount: () => 0,
  lastFrameTime: () => clock.frame,
  leaveOut() {},
}));

afterEach(() => {
  clock.frame = 0;
});

const BUILDERS = {
  planAxis,
  axisGuide,
  Polyline,
  monotonePolyline,
  measure: estimateText,
  shapeOf,
};

/** A chart model drawn at 600 x 300 that animates values. */
function chart(config: Partial<ChartConfig> & Pick<ChartConfig, "marks">) {
  const model = new ChartModel(
    { locale: "en-US", animation: { values: true, duration: 200 }, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(600, 300, 1);
  return model;
}

/** How `model`'s custom marks move to its next scene after `edit`, linearly, from what it kept. */
function change(model: ChartModel, edit: () => void): Tween | undefined {
  const scene = model.scene(estimateText);
  const shown = snapshot(scene, model.panels(), 0);
  if (!shown) return undefined;
  shown.custom = keepCustom(scene, undefined, MOVING_ITEMS);
  edit();
  const tween = plan(
    shown,
    model.scene(estimateText),
    model.panels(),
    200,
    BUILDERS,
    rolesOf(model.config),
  );
  if (tween) tween.ease = (t) => t;
  return tween;
}

/** What each `draw` read of its rows, by row: the end, and the stroke width `encode` gives. */
type Read = Map<string, { end: number; width: number | undefined }>;

/** A2's comets: a range from `start` to `end` per forecast, recording what `draw` reads. */
function comets<S extends Schema>(
  data: Table<S> | RowView<S>,
  reads: Read[],
  options: Partial<CustomDataOptions<never>> = {},
) {
  return custom(data as unknown as Table, {
    x: ["start", "end"],
    y: "id",
    itemKey: "id",
    encode: { strokeWidth: { field: "confidence", scale: "widths" } },
    draw({ table: rows, series, x, y, item, path, encoded }) {
      const end = rows.numbers("end");
      const read: Read = new Map();
      reads.push(read);
      for (const s of series)
        for (let k = 0; k < s.length; k++) {
          const row = s.rowAt(k);
          const width = encoded("strokeWidth", row);
          read.set(rows.value("id", row) as string, { end: end[row]!, width });
          item(s, row, () => path(`M${x(s.x[row]!)} ${y(s.y[row]!)}H${x(end[row]!)}`));
        }
    },
    ...(options as object),
  });
}

const SCALES = { widths: { type: "linear", domain: [0, 1], range: [2, 6] } } as const;

const forecasts = () =>
  table({
    id: ["a", "b", "c"],
    start: [0, 10, 20],
    end: [40, 50, 60],
    confidence: [0, 0.5, 1],
    group: ["x", "x", "y"],
  });

const shapes = (scene: Scene) =>
  scene.panels.flatMap((panel) => panel.marks).find((m) => m.kind === "shapes") as ShapesGeometry;

describe("custom marks changing values", () => {
  it("moves numeric color ramps from their resolved colors when the domain shrinks", () => {
    const data = table({ x: [0, 1, 2], y: [1, 2, 3], w: [0, 50, 100] });
    const model = chart({
      marks: [
        custom(data, {
          x: "x",
          y: "y",
          encode: { color: { field: "w", scale: "tones" } },
          draw({ series, x, y, item, path, encoded }) {
            for (const s of series)
              for (let i = 0; i < s.length; i++) {
                const row = s.rowAt(i);
                item(s, row, () =>
                  path(`M${x(s.x[row]!)} ${y(s.y[row]!)}h1`, { stroke: encoded("color", row) }),
                );
              }
          },
        }),
      ],
      scales: { tones: { type: "linear", range: ["#000000", "#ffffff"] } },
    });
    const tween = change(model, () => data.setColumn("w", [0, 1, 1]));
    expect(tween).toBeDefined();
    const colors = (ms: number) =>
      (shapes(frameAt(tween!, ms)).shapes as PathShape[]).map((s) => s.stroke);
    expect(colors(0)).toEqual(["#000000", "#808080", "#ffffff"]);
    expect(colors(100)).toEqual(["#000000", "#c0c0c0", "#ffffff"]);
    expect(colors(200)).toEqual(["#000000", "#ffffff", "#ffffff"]);
  });

  it("moves resolved widths by item key and continues from an interrupted frame", () => {
    const data = forecasts();
    data.setColumn("confidence", [0, 50, 100]);
    const reads: Read[] = [];
    const model = chart({
      marks: [comets(data, reads)],
      scales: { widths: { type: "linear", range: [2, 20] } },
      x: { domain: [0, 100] },
      y: { domain: ["a", "b", "c"] },
    });
    const tween = change(model, () =>
      data.reset({
        id: ["c", "a", "b"],
        start: [20, 0, 10],
        end: [60, 40, 50],
        confidence: [0, 1, 0.5],
        group: ["y", "x", "x"],
      }),
    );
    expect(tween).toBeDefined();
    const middle = frameAt(tween!, 100);
    expect([...reads.at(-1)!.values()].map((r) => r.width)).toEqual([11, 11, 11]);
    const shown = snapshot(middle, model.panels(), 100)!;
    shown.custom = tween!.custom!.shown();
    data.setColumn("confidence", [0, 2, 1]);
    const next = plan(
      shown,
      model.scene(estimateText),
      model.panels(),
      200,
      BUILDERS,
      rolesOf(model.config),
    )!;
    expect(next).toBeDefined();
    next.ease = (t) => t;
    frameAt(next, 0);
    expect([...reads.at(-1)!.values()].map((r) => r.width)).toEqual([11, 11, 11]);
    frameAt(next, 100);
    expect([...reads.at(-1)!.values()].map((r) => r.width)).toEqual([6.5, 15.5, 11]);
  });

  it("draw again with their declared fields between, encodings through the scales", () => {
    const data = forecasts();
    const reads: Read[] = [];
    const model = chart({ marks: [comets(data, reads)], scales: SCALES, x: { domain: [0, 100] } });
    const tween = change(model, () =>
      data.replace(0, { end: [60, 50, 80], confidence: [1, 0.5, 0] }),
    );
    expect(tween).toBeDefined();
    reads.length = 0;
    frameAt(tween!, 100);
    // Half way: ends and widths between, the unchanged row as it is.
    expect(Object.fromEntries(reads.at(-1)!)).toEqual({
      a: { end: 50, width: 4 },
      b: { end: 50, width: 4 },
      c: { end: 70, width: 4 },
    });
    frameAt(tween!, 50);
    expect(reads.at(-1)!.get("a")).toEqual({ end: 45, width: 3 });
    // The frame's shapes are the draw's, at the values between.
    const frame = shapes(frameAt(tween!, 100));
    const destination = shapes(tween!.scene);
    expect(frame).not.toBe(destination);
    expect(frame.redraw).toBe(destination.redraw);
    const x = model.panels()[0]!.x;
    expect((frame.shapes[0] as { d: string }).d).toMatch(new RegExp(`H${x.map(50)}$`));
    expect((destination.shapes[0] as { d: string }).d).toMatch(new RegExp(`H${x.map(60)}$`));
    // The table stays as written: frames read buffers of their own.
    expect(data.value("end", 0)).toBe(60);
  });

  it("match by item key, showing items that enter, repeat, or change class at once", () => {
    const data = table({
      id: ["a", "b", "c"],
      start: [0, 10, 20],
      end: [40, 50, 60],
      confidence: [0, 0.5, 1],
      group: ["x", "x", "y"],
      lane: [0, 1, 2],
    });
    const reads: Read[] = [];
    // Lanes along a numeric y, which items entering leave as it is.
    const model = chart({
      marks: [comets(data, reads, { series: "group", y: "lane" } as never)],
      scales: SCALES,
      x: { domain: [0, 100] },
      y: { domain: [0, 5] },
    });
    const tween = change(model, () =>
      data.reset({
        // Rows in another order: "c" moves, "d" enters, "b" changes group, two "e" repeat.
        id: ["c", "d", "a", "b", "e", "e"],
        start: [20, 0, 0, 10, 0, 0],
        end: [80, 90, 60, 70, 10, 20],
        confidence: [1, 1, 0, 0.5, 1, 1],
        group: ["y", "y", "x", "y", "x", "x"],
        lane: [2, 3, 0, 1, 4, 4],
      }),
    );
    reads.length = 0;
    frameAt(tween!, 100);
    const ends = Object.fromEntries(
      reads.flatMap((read) => [...read].map(([id, { end }]) => [id, end])),
    );
    expect(ends).toEqual({ a: 50, b: 70, c: 70, d: 90, e: 20 });
  });

  it("match by row identity without a key, so not across a reset", () => {
    const data = forecasts();
    const reads: Read[] = [];
    const model = chart({
      marks: [comets(data, reads, { itemKey: undefined } as never)],
      scales: SCALES,
      x: { domain: [0, 100] },
    });
    const moved = change(model, () => data.replace(1, { end: [70] }));
    reads.length = 0;
    frameAt(moved!, 100);
    expect(reads.at(-1)!.get("b")!.end).toBe(60);
    // A reset makes new rows, which show at once: nothing moves.
    const reset = {
      id: ["a", "b", "c"],
      start: [0, 10, 20],
      end: [41, 51, 61],
      confidence: [0, 0.5, 1],
      group: ["x", "x", "y"],
    };
    expect(change(model, () => data.reset(reset))).toBe(undefined);
  });

  it("show items missing a value at either end at once, and others move", () => {
    const data = forecasts();
    const reads: Read[] = [];
    const model = chart({ marks: [comets(data, reads)], scales: SCALES, x: { domain: [0, 100] } });
    const tween = change(model, () => data.replace(0, { end: [Number.NaN, 70, 70] }));
    reads.length = 0;
    frameAt(tween!, 100);
    const read = reads.at(-1)!;
    expect(read.get("a")?.end ?? Number.NaN).toBeNaN();
    expect(read.get("b")!.end).toBe(60);
    expect(read.get("c")!.end).toBe(65);
  });

  it("show rows a mark drew none of before at once, its series empty then", () => {
    const data = forecasts();
    const ends: Map<string, number>[] = [];
    // Of a view filtering out every row at first, the mark draws a backdrop only.
    const view = rowView(data, { filter: [">", ["field", "end"], 65] });
    const mark = custom(view as unknown as Table, {
      x: ["start", "end"],
      y: "confidence",
      series: "group",
      itemKey: "id",
      draw({ table: rows, series, x, y, path, rect }) {
        rect(0, 0, 4, 4);
        const end = rows.numbers("end");
        const read = new Map<string, number>();
        ends.push(read);
        for (const s of series)
          for (let k = 0; k < s.length; k++) {
            const row = s.rowAt(k);
            read.set(rows.value("id", row) as string, end[row]!);
            path(`M${x(s.x[row]!)} ${y(s.y[row]!)}H${x(end[row]!)}`);
          }
      },
    });
    // Points of every row keep the axes, and move; without a legend, which
    // the series coming would bring, the plot stays.
    const model = chart({
      marks: [mark, point(data, { x: "end", y: "confidence" })],
      legend: false,
      x: { domain: [0, 100] },
      y: { domain: [0, 1] },
    });
    const tween = change(model, () => data.replace(0, { end: [80, 70] }));
    ends.length = 0;
    frameAt(tween!, 100);
    expect(Object.fromEntries(ends.at(-1)!)).toEqual({ a: 80, b: 70 });
  });

  it("keep each table's own copy, however alike two tables are", () => {
    const reads: Read[] = [];
    const [near, far] = [40, 400].map((end) =>
      table({ id: ["a"], start: [0], end: [end], confidence: [0] }),
    );
    const model = chart({
      marks: [
        comets(near!, reads, { id: "near" } as never),
        comets(far!, reads, { id: "far" } as never),
      ],
      scales: SCALES,
      x: { domain: [0, 500] },
    });
    // Both tables at one version and generation, with the same fields.
    expect(near!.version).toBe(far!.version);
    const first = keepCustom(model.scene(estimateText), undefined, MOVING_ITEMS)!;
    const again = keepCustom(model.scene(estimateText), first, MOVING_ITEMS)!;
    expect([...again.columns.values()].map((c) => Array.from(c.numbers.get("end")!))).toEqual([
      [40],
      [400],
    ]);
  });

  it("keep nothing past the chart's budget of moving items, and show changes at once", () => {
    const rows = (length: number) =>
      table({
        id: Array.from({ length }, (_, i) => `r${i}`),
        start: new Float64Array(length),
        end: Float64Array.from({ length }, (_, i) => i),
        confidence: new Float64Array(length),
      });
    const reads: Read[] = [];
    // Three marks of 700 rows each: 2,100 rows to draw in every frame.
    const tables = [rows(700), rows(700), rows(700)];
    const model = chart({
      marks: tables.map((data, i) => comets(data, reads, { id: `m${i}` } as never)),
      scales: SCALES,
    });
    expect(keepCustom(model.scene(estimateText), undefined, MOVING_ITEMS)).toBeDefined();
    expect(snapshot(model.scene(estimateText), model.panels(), 0)).toBeUndefined();
    // Two fit.
    const two = chart({
      marks: tables.slice(0, 2).map((data, i) => comets(data, reads, { id: `m${i}` } as never)),
      scales: SCALES,
    });
    expect(change(two, () => tables[0]!.replace(0, { end: [5] }))).toBeDefined();
    // A table longer than the budget is not kept, though a view of it draws a few rows.
    const long = rows(MOVING_ITEMS + 1);
    const few = chart({
      marks: [comets(rowView(long, { filter: [">=", ["field", "end"], 1990] }) as never, reads)],
      scales: SCALES,
    });
    expect(keepCustom(few.scene(estimateText), undefined, MOVING_ITEMS)!.columns.size).toBe(0);
    // Nor does a table that grew past it since it was kept move: its change shows at once.
    const growing = rows(1);
    const one = chart({
      marks: [comets(rowView(growing, { filter: ["==", ["field", "id"], "r0"] }) as never, reads)],
      scales: SCALES,
      x: { domain: [0, 10] },
    });
    const grown = rows(MOVING_ITEMS + 1);
    expect(
      change(one, () =>
        growing.reset({
          id: grown.categories("id").dictionary,
          start: grown.numbers("start"),
          end: new Float64Array(MOVING_ITEMS + 1).fill(5),
          confidence: grown.numbers("confidence"),
        }),
      ),
    ).toBeUndefined();
  });

  it("show items whose category an encoding reads changed at once, as points do", () => {
    const data = table({ id: ["a", "b"], start: [0, 0], end: [40, 50], kind: ["old", "old"] });
    const reads: Read[] = [];
    const model = chart({
      marks: [comets(data, reads, { encode: { color: { field: "kind" } } } as never)],
      x: { domain: [0, 100] },
    });
    const tween = change(model, () => data.replace(0, { end: [80, 90], kind: ["new", "old"] }));
    reads.length = 0;
    frameAt(tween!, 100);
    expect(reads.at(-1)!.get("a")!.end).toBe(80);
    expect(reads.at(-1)!.get("b")!.end).toBe(70);
  });

  it("move fields along log axes evenly in log space", () => {
    const data = table({ id: ["a"], start: [1], end: [10] });
    const reads: Read[] = [];
    const model = chart({
      marks: [comets(data, reads, { encode: undefined } as never)],
      x: { type: "log", domain: [1, 10_000] },
    });
    const tween = change(model, () => data.replace(0, { end: [1000] }));
    reads.length = 0;
    frameAt(tween!, 100);
    expect(reads.at(-1)!.get("a")!.end).toBeCloseTo(100, 9);
    // A condition reading the field does not keep it from log space.
    const tested = chart({
      marks: [
        comets(data, reads, {
          encode: {
            opacity: {
              // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
              condition: { when: [">", ["field", "end"], 0], then: 1, otherwise: 0.5 },
            },
          },
        } as never),
      ],
      x: { type: "log", domain: [1, 10_000] },
    });
    const conditioned = change(tested, () => data.replace(0, { end: [10] }));
    reads.length = 0;
    frameAt(conditioned!, 100);
    expect(reads.at(-1)!.get("a")!.end).toBeCloseTo(100, 9);
  });

  it("move evenly in log space only where every panel drawing the mark is logarithmic", () => {
    const data = table({ id: ["a"], at: [1], v: [1] });
    const vs: number[] = [];
    const mark = custom(data, {
      x: "at",
      y: "v",
      itemKey: "id",
      panel: "*",
      draw({ table: rows, series, x, y, circle }) {
        vs.push(rows.numbers("v")[0]!);
        for (const s of series) circle(x(s.x[0]!), y(s.y[0]!), 2);
      },
    });
    const model = chart({
      marks: [mark],
      x: { domain: [0, 2] },
      panels: panels([
        { id: "log", y: { type: "log", domain: [1, 1000] } },
        { id: "linear", y: { domain: [0, 1000] } },
      ]),
    });
    const tween = change(model, () => data.replace(0, { v: [100] }));
    vs.length = 0;
    frameAt(tween!, 100);
    expect(vs).toEqual([50.5, 50.5]);
  });

  it("draw marks without a table again on the frame's scales", () => {
    const points = table({ x: [0, 1, 2], y: [0, 5, 10] });
    const ys: number[] = [];
    const model = chart({
      marks: [
        point(points, { x: "x", y: "y" }),
        custom({
          draw({ y, plot, circle }) {
            ys.push(y(10));
            circle(plot.x, y(10), 3);
          },
        }),
      ],
    });
    model.scene(estimateText);
    const before = model.panels()[0]!.y.map(10);
    const tween = change(model, () => points.setColumn("y", [0, 10, 20]));
    const after = model.panels()[0]!.y.map(10);
    expect(after).not.toBe(before);
    ys.length = 0;
    frameAt(tween!, 100);
    // Between where 10 was and where it is: the y axis moves under it.
    expect(ys.at(-1)!).toBeGreaterThan(Math.min(before, after));
    expect(ys.at(-1)!).toBeLessThan(Math.max(before, after));
  });
});

describe("segments changing values", () => {
  it.each(["linear", "sqrt", "log"] as const)(
    "interpolate resolved widths and opacities on %s scales whose domains shrink",
    (type) => {
      const data = table({ a: [0, 2], b: [1, 3], y: [1, 2], w: [type === "log" ? 1 : 0, 100] });
      const model = chart({
        scales: { widths: { type, range: [2, 20] }, alphas: { type, range: [0.2, 0.8] } },
        marks: [
          segment(data, {
            x: ["a", "b"],
            y: "y",
            width: { field: "w", scale: "widths" },
            encode: { opacity: { field: "w", scale: "alphas" } },
          }),
        ],
      });
      const tween = change(model, () => data.setColumn("w", type === "log" ? [1, 2] : [0, 1]));
      expect(tween).toBeDefined();
      for (const time of [0, 25, 50, 100, 150, 199, 200]) {
        const scene = frameAt(tween!, time);
        const paths = shapes(scene).shapes as PathShape[];
        const widths = paths.map(({ d }) => {
          const ys = [...d.matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1]));
          return Math.max(...ys) - Math.min(...ys);
        });
        expect(widths).toEqual([expect.closeTo(2, 1), expect.closeTo(20, 1)]);
        expect(paths.map((p) => p.opacity)).toEqual([
          expect.closeTo(0.2, 6),
          expect.closeTo(0.8, 6),
        ]);
        const { plot, clip } = scene.panels[0]!;
        expect(plot.y - clip!.y).toBe(10);
      }
    },
  );

  it("move both ends and their channels' fields, as the custom mark's core moves its own", () => {
    const data = table({
      id: ["a", "b"],
      start: [10, 80],
      end: [40, 50],
      lane: [1, 2],
      confidence: [0, 1],
      cap: ["dot", "arrow"],
    });
    const model = chart({
      scales: SCALES,
      x: { domain: [0, 100] },
      y: { domain: [0, 3] },
      marks: [
        segment(data, {
          x: ["start", "end"],
          y: "lane",
          itemKey: "id",
          width: { from: { field: "confidence", scale: "widths" }, to: 1 },
          caps: { from: "dot", to: { field: "cap", scale: { type: "identity" } } },
        }),
      ],
    });
    // A cap changing at once leaves its row's ends moving.
    const tween = change(model, () =>
      data.replace(0, { end: [60, 20], confidence: [1, 1], cap: ["arrow", "arrow"] }),
    );
    expect(tween).toBeDefined();
    const { x, y } = model.panels()[0]!;
    const half = shapes(frameAt(tween!, 100)).shapes as { d: string }[];
    // Half way: a's tip at 50 and its tail 4 px wide at its start, whose dot stays;
    // b's tip at 35, from 80 toward 20.
    const at = (v: number, w: number) =>
      `${Math.round(x.map(v) * 10) / 10} ${Math.round(w * 10) / 10}`;
    expect(half[0]!.d).toContain(`L${at(50, y.map(1))}L`);
    expect(half[0]!.d).toContain(`M${at(10, y.map(1) - 2)}L`);
    expect(half[0]!.d).toMatch(
      new RegExp(`M${x.map(10) - 3} ${Math.round(y.map(1) * 10) / 10}a3 3`),
    );
    expect(half[1]!.d).toContain(`L${at(35, y.map(2))}L`);
    // At the end, the new values' outlines.
    const done = shapes(tween!.scene).shapes as { d: string }[];
    expect(done[0]!.d).toContain(`L${at(60, y.map(1))}L`);
    expect(done[1]!.d).toContain(`L${at(20, y.map(2))}L`);
  });

  it("keep the plot's cut wide enough for both scenes' widths while they move", () => {
    const data = table({ id: ["a", "b"], a: [0, 2], b: [1, 3], y: [1, 2], w: [20, 20] });
    const model = chart({
      marks: [
        segment(data, {
          x: ["a", "b"],
          y: "y",
          itemKey: "id",
          width: { field: "w", scale: { type: "identity" } },
        }),
      ],
    });
    const before = model.scene(estimateText).panels[0]!.clip!;
    const tween = change(model, () => data.setColumn("w", [2, 2]));
    expect(tween).toBeDefined();
    // The new scene keeps less room; frames keep the wider cut until it is drawn.
    expect(tween!.scene.panels[0]!.clip!.y).toBeGreaterThan(before.y);
    expect(frameAt(tween!, 0).panels[0]!.clip).toEqual(before);
    expect(frameAt(tween!, 100).panels[0]!.clip).toEqual(before);
  });

  it("keeps stroke room around inset exclusions during shrinking widths and an interruption", () => {
    const data = table({ a: [0, 2], b: [1, 3], y: [1, 2], w: [100, 100] });
    const model = chart({
      marks: [
        segment(data, {
          x: ["a", "b"],
          y: "y",
          panel: "main",
          width: { field: "w", scale: "widths" },
        }),
      ],
      scales: { widths: { type: "linear", domain: [0, 100], range: [2, 20] } },
      panels: panels(panel("main", [inset({ id: "zoom" }, { place: { inside: "bottom-right" } })])),
    });
    const tween = change(model, () => data.setColumn("w", [1, 1]));
    expect(tween).toBeDefined();
    const check = (scene: Scene) => {
      const parent = scene.panels.find((p) => p.key === "main")!;
      const box = scene.panels.find((p) => p.key === "zoom")!.cover!;
      const cuts = plotCuts(parent);
      expect(Math.min(...cuts.map((r) => r.y))).toBe(parent.plot.y - 10);
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      expect(
        cuts.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height),
      ).toBe(false);
    };
    check(frameAt(tween!, 0));
    const middle = frameAt(tween!, 100);
    check(middle);
    const shown = snapshot(middle, model.panels(), 100)!;
    shown.custom = tween!.custom!.shown();
    data.setColumn("w", [50, 50]);
    const next = plan(
      shown,
      model.scene(estimateText),
      model.panels(),
      200,
      BUILDERS,
      rolesOf(model.config),
    )!;
    expect(next).toBeDefined();
    check(frameAt(next, 0));
    check(frameAt(next, 100));
  });
});
