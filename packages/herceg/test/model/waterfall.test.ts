// Waterfalls: a running total carried across positions, each row a step.
import { describe, expect, it, vi } from "vitest";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { PositionScale } from "../../src/scale/scale.ts";
import type {
  Panel,
  RectGeometry,
  Scene,
  SegmentGeometry,
  TextGeometry,
} from "../../src/scene/scene.ts";
import { ChartError } from "../../src/spec/errors.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { cssFont } from "../../src/style/style.ts";
import { LIGHT } from "../../src/theme.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { panelSeries, xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

checkOmissionParity();

function build(config: ChartConfig, width = 600, height = 300) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config });
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

/**
 * Each drawn row's body as values along the value axis, `[start, end]`
 * by row (end the side its tip is on cannot be told from a rectangle, so
 * both ends ascending), and which color it is in.
 */
function bodiesOf(panel: Panel, values: PositionScale, horizontal = false) {
  const out = new Map<number, { span: [number, number]; paint: string }>();
  for (const g of panel.marks) {
    if (g.kind !== "rect") continue;
    const rect = g as RectGeometry;
    const paint = rect.key.slice(rect.key.lastIndexOf("|") + 1);
    for (let i = 0; i < rect.count; i++) {
      const [x, y, w, h] = Array.from(rect.rects.subarray(i * 4, i * 4 + 4));
      const [a, b] = horizontal
        ? [values.invert(x!), values.invert(x! + w!)]
        : [values.invert(y! + h!), values.invert(y!)];
      out.set(rect.rows![i]!, {
        span: [round(Math.min(a!, b!)), round(Math.max(a!, b!))],
        paint,
      });
    }
  }
  return out;
}

const round = (value: number) => Math.round(value * 100) / 100;

const rectsOf = (panel: Panel, paint: "rise" | "fall" | "total") =>
  panel.marks.find((g) => g.key.endsWith(`|${paint}`)) as RectGeometry;

const connectorsOf = (panel: Panel) =>
  panel.marks.find((g) => g.key.endsWith("|connectors")) as SegmentGeometry;

// The design's first fixture: an opening balance, a fall, a subtotal, a rise, and a closing total.
const accounts = table({
  stage: ["Open", "Costs", "Subtotal", "Sales", "Close"],
  at: [0, 1, 2, 3, 4],
  amount: [100, -30, Number.NaN, 5, Number.NaN],
  role: ["absolute", "relative", "total", "relative", "total"],
});

/** A panel's labels, each checked to be drawn whole inside its plot. */
function labelsInside(panel: Panel, name: string): string[] {
  const { plot } = panel;
  const font = cssFont(LIGHT.font, LIGHT.fontSize);
  const texts = panel.marks.filter((g): g is TextGeometry => g.kind === "text");
  for (const g of texts)
    g.labels.forEach((text, i) => {
      const [x, y] = [g.coords[i * 2]!, g.coords[i * 2 + 1]!];
      const width = estimateText(text, font);
      const left = g.anchor === "start" ? x : g.anchor === "end" ? x - width : x - width / 2;
      const at = `${name}: ${text}`;
      expect(left, at).toBeGreaterThanOrEqual(plot.x);
      expect(left + width, at).toBeLessThanOrEqual(plot.x + plot.width);
      expect(y - LIGHT.fontSize / 2, at).toBeGreaterThanOrEqual(plot.y);
      expect(y + LIGHT.fontSize / 2, at).toBeLessThanOrEqual(plot.y + plot.height);
    });
  return texts.flatMap((g) => g.labels);
}

describe("waterfalls", () => {
  it.each(["x", "y"] as const)("refuse a panel's own rows order along %s", (axis) => {
    const data = table({
      region: ["east", "east", "east", "west", "west", "west"],
      name: ["a", "b", "c", "a", "b", "c"],
      value: [1, 6, 2, 5, 3, 4],
    });
    const view = rowView(data, { sort: [{ field: "value", order: "descending" }] });
    const options =
      axis === "x" ? ({ x: "name", y: "value" } as const) : ({ x: "value", y: "name" } as const);
    const draw = (config: ChartConfig) => {
      const model = new ChartModel(config, undefined, staticCompilers());
      model.setSize(600, 300, 1);
      return model.scene(estimateText);
    };
    const marks = [waterfall(view, options)];
    for (const scope of ["panel", "row", "column"] as const)
      expect(() =>
        draw({ [axis]: { order: "rows", scope }, facet: facet("region"), marks }),
      ).toThrowError(
        expect.objectContaining({
          code: "unsupported",
          path: `${axis}.order`,
          message: `chart ${axis}.order: a waterfall's balances run in the chart's band order; use scope: "chart" or no order`,
        }),
      );
    expect(() =>
      draw({
        scales: { [axis]: { order: "rows", scope: "panel" } },
        facet: facet("region"),
        marks,
      }),
    ).toThrowError(expect.objectContaining({ path: `scales.${axis}.order` }));
    // Both remedies still draw one waterfall per facet.
    expect(
      draw({ [axis]: { order: "rows", scope: "chart" }, facet: facet("region"), marks }).panels,
    ).toHaveLength(2);
    expect(draw({ [axis]: { scope: "panel" }, facet: facet("region"), marks }).panels).toHaveLength(
      2,
    );
    const east = rowView(data, { filter: col("region").eq("east") });
    const subplotMarks = [waterfall(east, { ...options, panel: "steps" })];
    expect(() =>
      draw({
        panels: panels([{ id: "empty" }, { id: "steps", [axis]: { order: "rows" } }]),
        marks: subplotMarks,
      }),
    ).toThrowError(expect.objectContaining({ path: `panels[1].${axis}.order` }));
    // A subplot's list replaces the chart's rows order.
    expect(() =>
      draw({
        [axis]: { order: "rows" },
        panels: panels([{ id: "steps", [axis]: { domain: ["c", "a", "b"] } }]),
        marks: subplotMarks,
      }),
    ).not.toThrow();
  });

  it.each(["x", "y"] as const)("refuse panel rows order in portable specs along %s", (axis) => {
    const options = axis === "x" ? { x: "name", y: "value" } : { x: "value", y: "name" };
    const spec = {
      version: 1,
      data: {
        data: {
          columns: {
            region: ["east", "east", "east", "west", "west", "west"],
            name: ["a", "b", "c", "a", "b", "c"],
            value: [1, 6, 2, 5, 3, 4],
          },
        },
        ranked: { source: "data", view: { sort: [{ field: "value", order: "descending" }] } },
      },
      marks: [{ type: "waterfall", data: "ranked", ...options }],
      facet: { field: "region" },
      [axis]: { order: "rows", scope: "panel" },
    };
    expect(() => validateSpec(spec)).toThrowError(
      expect.objectContaining({
        code: "unsupported",
        path: `${axis}.order`,
        message: `${axis}.order: a waterfall's balances run in the chart's band order; use scope: "chart" or no order`,
      }),
    );
    expect(() =>
      validateSpec({ ...spec, [axis]: undefined, scales: { [axis]: spec[axis] } }),
    ).toThrowError(expect.objectContaining({ path: `scales.${axis}.order` }));
    expect(() =>
      validateSpec({
        ...spec,
        facet: undefined,
        [axis]: undefined,
        panels: [{ id: "empty" }, { id: "steps", [axis]: { order: "rows" } }],
        marks: [{ type: "waterfall", data: "ranked", panel: "steps", ...options }],
      }),
    ).toThrowError(expect.objectContaining({ path: `panels[1].${axis}.order` }));
    expect(() =>
      validateSpec({ ...spec, [axis]: { order: "rows", scope: "chart" } }),
    ).not.toThrow();
  });

  it("carry the balance: resets, steps, and totals from zero", () => {
    const { scene, model } = build({
      marks: [waterfall(accounts, { x: "stage", y: "amount", measure: "role" })],
    });
    const bodies = bodiesOf(scene.panels[0]!, yScale(model)!);
    expect([...bodies.entries()].sort(([a], [b]) => a - b)).toEqual([
      [0, { span: [0, 100], paint: "total" }],
      [1, { span: [70, 100], paint: "fall" }],
      [2, { span: [0, 70], paint: "total" }],
      [3, { span: [70, 75], paint: "rise" }],
      [4, { span: [0, 75], paint: "total" }],
    ]);
    const fills = Object.fromEntries(
      scene.panels[0]!.marks.filter((g) => g.kind === "rect").map((g) => [
        g.key.slice(g.key.lastIndexOf("|") + 1),
        (g as RectGeometry).fill,
      ]),
    );
    expect(fills).toEqual({ rise: LIGHT.rise, fall: LIGHT.fall, total: LIGHT.muted });
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });

  it("inspect a step and the balance after it, totals and resets by their role", () => {
    const { scene, model } = build({
      marks: [waterfall(accounts, { x: "stage", y: "amount", measure: "role" })],
    });
    const x = xScale(model)!;
    const y = yScale(model)!;
    const at = (band: number, value: number) => model.inspect(x.map(band), y.map(value))!;
    expect(at(1, 85).points[0]).toMatchObject({ row: 1, value: 70, text: "-30 · total 70" });
    expect(at(3, 72).points[0]).toMatchObject({ row: 3, value: 75, text: "+5 · total 75" });
    expect(at(2, 30).points[0]).toMatchObject({ row: 2, value: 70, text: "total 70" });
    expect(at(0, 50).points[0]).toMatchObject({ row: 0, value: 100, text: "absolute 100" });
    // Swatches in each step's own color.
    expect(at(1, 85).points[0]!.color).toBe(LIGHT.fall);
    expect(at(3, 72).points[0]!.color).toBe(LIGHT.rise);
    expect(at(2, 30).points[0]!.color).toBe(LIGHT.muted);
    expect(scene.panels[0]).toBeDefined();
  });

  it("draw connectors at the carried balance, from each body's edge to the next, breaking before resets", () => {
    const { scene, model } = build({
      marks: [waterfall(accounts, { x: "at", y: "amount", measure: "role" })],
    });
    const connectors = connectorsOf(scene.panels[0]!);
    const y = yScale(model)!;
    const levels = Array.from({ length: connectors.count }, (_, i) =>
      round(y.invert(connectors.coords[i * 4 + 1]!)),
    );
    // Into the fall at 100, into the subtotal and out of it at 70, into the close at 75.
    expect(levels).toEqual([100, 70, 70, 75]);
    const x = xScale(model)!;
    // From the trailing edge of one body to the leading edge of the next.
    const [x1, , x2] = Array.from(connectors.coords.subarray(0, 4));
    expect(x1).toBeGreaterThan(x.map(0));
    expect(x2).toBeLessThan(x.map(1));
    expect(x1! + x2!).toBeCloseTo(x.map(0) + x.map(1), 3);
    // A reset opens a new run: no connector carries into it.
    const reset = table({
      at: [0, 1, 2],
      amount: [10, 50, 5],
      role: ["relative", "absolute", "relative"],
    });
    const again = build({ marks: [waterfall(reset, { x: "at", y: "amount", measure: "role" })] });
    expect(connectorsOf(again.scene.panels[0]!).count).toBe(1);
  });

  it("lie along y for a category y, with the same bodies", () => {
    const { scene, model } = build({
      marks: [waterfall(accounts, { x: "amount", y: "stage", measure: "role" })],
    });
    const bodies = bodiesOf(scene.panels[0]!, xScale(model)!, true);
    expect([...bodies.values()].map((b) => b.span)).toEqual(
      expect.arrayContaining([
        [0, 100],
        [70, 100],
        [0, 70],
        [70, 75],
        [0, 75],
      ]),
    );
    expect(bodies.size).toBe(5);
  });

  it("keep the balance carried from steps out of view when zoomed onto the last", () => {
    const { model } = build({
      marks: [waterfall(accounts, { x: "at", y: "amount", measure: "role" })],
    });
    setViewport(model, { x: [2.5, 4.5] });
    const scene = model.scene(estimateText);
    const bodies = bodiesOf(scene.panels[0]!, yScale(model)!);
    expect(bodies.get(3)!.span).toEqual([70, 75]);
    expect(bodies.get(4)!.span).toEqual([0, 75]);
  });

  it("read only bodies some of which is drawn, a step zoomed out of view none", () => {
    const steps = table({ at: [0, 1, 2], amount: [10, 20, 5] });
    for (const orient of ["x", "y"] as const) {
      const { model } = build({
        marks: [
          waterfall(
            steps,
            orient === "x" ? { x: "at", y: "amount" } : { x: "amount", y: "at", orient: "y" },
          ),
        ],
      });
      // Balances 10, 30, and 35: the first step, 0 to 10, is out of view.
      setViewport(model, orient === "x" ? { y: [10.1, 35] } : { x: [10.1, 35] });
      const scene = model.scene(estimateText);
      const { plot } = scene.panels[0]!;
      const [px, py] =
        orient === "x"
          ? [xScale(model)!.map(0), plot.y + plot.height - 1]
          : [plot.x + 1, yScale(model)!.map(0)];
      const rows = model.inspect(px, py, "nearest")?.points.map((p) => p.row) ?? [];
      expect(rows, orient).not.toContain(0);
      // The second is read where it is drawn.
      const [qx, qy] =
        orient === "x"
          ? [xScale(model)!.map(1), plot.y + plot.height - 1]
          : [plot.x + 1, yScale(model)!.map(1)];
      expect(model.inspect(qx, qy, "nearest")?.points[0]?.row, orient).toBe(1);
    }
  });

  it("walk category bands in the axis' order, and number positions ascending", () => {
    const shuffled = table({
      at: [3, 0, 2, 1],
      amount: [4, 10, 3, 2],
    });
    const { scene, model } = build({ marks: [waterfall(shuffled, { x: "at", y: "amount" })] });
    const bodies = bodiesOf(scene.panels[0]!, yScale(model)!);
    expect(bodies.get(1)!.span).toEqual([0, 10]);
    expect(bodies.get(3)!.span).toEqual([10, 12]);
    expect(bodies.get(2)!.span).toEqual([12, 15]);
    expect(bodies.get(0)!.span).toEqual([15, 19]);
    // Category bands in an order of the axis' own.
    const steps = table({ stage: ["b", "a", "c"], amount: [1, 2, 4] });
    const ordered = build({
      marks: [waterfall(steps, { x: "stage", y: "amount" })],
      x: { domain: ["c", "a", "b"] },
    });
    const walked = bodiesOf(ordered.scene.panels[0]!, yScale(ordered.model)!);
    expect(walked.get(2)!.span).toEqual([0, 4]);
    expect(walked.get(1)!.span).toEqual([4, 6]);
    expect(walked.get(0)!.span).toEqual([6, 7]);
  });

  it("cross zero, and follow appends and edits of earlier steps", () => {
    const steps = table({ at: [0, 1, 2], amount: [5, -12, 4] });
    const { model } = build({ marks: [waterfall(steps, { x: "at", y: "amount" })] });
    let bodies = bodiesOf(model.scene(estimateText).panels[0]!, yScale(model)!);
    expect(bodies.get(1)!.span).toEqual([-7, 5]);
    expect(bodies.get(2)!.span).toEqual([-7, -3]);
    steps.append({ at: [3], amount: [10] });
    bodies = bodiesOf(model.scene(estimateText).panels[0]!, yScale(model)!);
    expect(bodies.get(3)!.span).toEqual([-3, 7]);
    steps.set("amount", 0, 15);
    bodies = bodiesOf(model.scene(estimateText).panels[0]!, yScale(model)!);
    expect(bodies.get(3)!.span).toEqual([7, 17]);
  });

  it("leave out rows missing a position, role, or amount, carrying the balance past them", () => {
    const gaps = table({
      at: [0, 1, 2, Number.NaN, 4],
      amount: [10, Number.NaN, 5, 3, 2],
      role: ["relative", "relative", null, "relative", "relative"],
    });
    const { scene, model } = build({
      marks: [waterfall(gaps, { x: "at", y: "amount", measure: "role" })],
    });
    const bodies = bodiesOf(scene.panels[0]!, yScale(model)!);
    expect([...bodies.keys()].sort()).toEqual([0, 4]);
    expect(bodies.get(4)!.span).toEqual([10, 12]);
    // A connector breaks across the steps left out.
    expect(connectorsOf(scene.panels[0]!).count).toBe(0);
    const omitted = model.omissions()[0]!.omissions;
    expect(omitted).toHaveLength(3);
    expect(omitted).toEqual(
      expect.arrayContaining([
        { reason: "missing-value", unit: "row", count: 1, field: "at" },
        { reason: "missing-category", unit: "row", count: 1, field: "role" },
        { reason: "missing-value", unit: "row", count: 1, field: "amount" },
      ]),
    );
  });

  it("refuse two steps at one position, and a measure that is no role", () => {
    const twice = table({ at: [0, 1, 1], amount: [1, 2, 3] });
    expect(() => build({ marks: [waterfall(twice, { x: "at", y: "amount" })] })).toThrow(
      /waterfall x: rows 1 and 2 both stand at 1; a waterfall takes one step per position/,
    );
    // A name the object prototype has is no role either.
    const inherited = table({ at: [0], amount: [1], role: ["toString"] });
    expect(() =>
      build({ marks: [waterfall(inherited, { x: "at", y: "amount", measure: "role" })] }),
    ).toThrow('holds "toString"');
    const odd = table({ at: [0, 1], amount: [1, 2], role: ["relative", "subtotal"] });
    expect(() =>
      build({ marks: [waterfall(odd, { x: "at", y: "amount", measure: "role" })] }),
    ).toThrow('waterfall measure: row 1 of "role" holds "subtotal"');
  });

  it("refuse series, stacks, dodging, log axes, and time breaks, with what to do instead", () => {
    for (const [option, value] of [
      ["series", "stage"],
      ["stack", true],
      ["dodge", false],
    ] as const) {
      const error = (() => {
        try {
          waterfall(accounts, { x: "stage", y: "amount", [option]: value } as never);
        } catch (e) {
          return e as ChartError;
        }
      })();
      expect(error).toBeInstanceOf(ChartError);
      expect(error).toMatchObject({ code: "unsupported", path: option });
    }
    expect(() =>
      validateSpec({
        version: 1,
        data: { t: { columns: { x: [0], y: [1] } } },
        marks: [{ type: "waterfall", x: "x", y: "y", stack: true }],
      }),
    ).toThrow(
      "marks[0].stack: a waterfall carries one balance across positions; remove stack, or use a bar mark",
    );
    expect(() =>
      build({
        marks: [waterfall(accounts, { x: "at", y: "amount", measure: "role" })],
        y: { type: "log" },
      }),
    ).toThrow(/y\.type: a waterfall's steps stand on zero/);
  });

  it("walk each facet panel apart, a waterfall each", () => {
    const regions = table({
      region: ["N", "N", "S", "S"],
      stage: ["a", "b", "a", "b"],
      amount: [10, 5, 20, -5],
    });
    const { scene, model } = build({
      marks: [waterfall(regions, { x: "stage", y: "amount" })],
      facet: facet("region"),
    });
    expect(scene.panels).toHaveLength(2);
    // Facets share one y scale by default.
    const [north, south] = scene.panels.map((panel) => bodiesOf(panel, yScale(model)!));
    expect(north!.get(1)!.span).toEqual([10, 15]);
    expect(south!.get(3)!.span).toEqual([15, 20]);
    // Scenes of unchanged data walk nothing again.
    const balances = () => panelSeries(model, scene.panels[0]!.key)[0]!.y;
    const first = balances();
    model.scene(estimateText);
    expect(balances()).toBe(first);
  });

  it("read facet panels of falling steps along y by their balances, which ascend nowhere", () => {
    const falls = table({
      region: ["N", "N", "N", "S", "S", "S"],
      rank: [0, 1, 2, 0, 1, 2],
      amount: [-3, -2, -1, -1, -2, -3],
    });
    const { model } = build({
      marks: [waterfall(falls, { x: "amount", y: "rank", orient: "y" })],
      facet: facet("region"),
    });
    // The first panel's scales, panel N's.
    const x = xScale(model)!;
    const y = yScale(model)!;
    // Balances -3, -5, -6: each read where it ends.
    for (const [row, balance] of [
      [0, -3],
      [1, -5],
      [2, -6],
    ] as const) {
      const found = model.inspect(x.map(balance), y.map(row), "nearest-x");
      expect(found && "points" in found ? found.points.map((p) => p.row) : []).toContain(row);
    }
  });

  it("hold every color's bodies in buffers as long as the steps, as steps change color", () => {
    const at = [...Array(100).keys()];
    const steps = table({
      at,
      amount: at.map((i) => (i % 4 ? 1 : -1)),
      role: at.map(() => "relative"),
    });
    const { model } = build({
      marks: [waterfall(steps, { x: "at", y: "amount", measure: "role" })],
      animation: { values: true },
    });
    const looks = [
      { rise: 75, fall: 25, total: 0 },
      { rise: 0, fall: 100, total: 0 },
      { rise: 0, fall: 0, total: 100 },
    ];
    looks.forEach((counts, scene) => {
      if (scene === 1)
        steps.setColumn(
          "amount",
          at.map(() => -1),
        );
      if (scene === 2)
        steps.setColumn(
          "role",
          at.map(() => "absolute"),
        );
      const panel = model.scene(estimateText).panels[0]!;
      const buffers = new Set<ArrayBufferLike>();
      for (const paint of ["rise", "fall", "total"] as const) {
        const g = rectsOf(panel, paint);
        expect(g.count, `${scene} ${paint}`).toBe(counts[paint]);
        expect(g.rects.length, `${scene} ${paint}`).toBe(counts[paint] * 4);
        expect(g.bars!.span.length, `${scene} ${paint}`).toBe(counts[paint] * 2);
        buffers.add(g.rects.buffer);
      }
      // One buffer, never more than the steps' bodies.
      expect(buffers.size).toBe(1);
      expect([...buffers][0]!.byteLength).toBeLessThanOrEqual(100 * 4 * 4);
    });
  });

  it("move a step that changes nothing as the pixel-thick line it is drawn", () => {
    const { scene } = build({
      marks: [waterfall(table({ at: [0, 1], amount: [10, 0] }), { x: "at", y: "amount" })],
      animation: { values: true },
    });
    const { span } = rectsOf(scene.panels[0]!, "rise").bars!;
    expect(Math.abs(span[3]! - span[2]!)).toBe(1);
  });

  it("name bodies for value transitions by their categories, a panel's own too", () => {
    const steps = table({
      region: ["N", "N", "S", "S", "S"],
      stage: ["a", "b", "b", "c", "d"],
      amount: [10, 5, 20, 0, -5],
    });
    const { scene } = build({
      marks: [waterfall(steps, { x: "stage", y: "amount" })],
      facet: facet("region"),
      x: { scope: "panel" },
      animation: { values: true },
    });
    const [north, south] = scene.panels as Panel[];
    expect(rectsOf(north!, "rise").bars!.names).toEqual(["a", "b"]);
    // Panel S holds bands b, c, d of the chart's a, b, c, d.
    expect(rectsOf(south!, "rise").bars!.names).toEqual(["b", "c"]);
    expect(rectsOf(south!, "fall").bars!.names).toEqual(["d"]);
  });

  it("find the step under the pointer among thousands by searching out from it", () => {
    const at = [...Array(4000).keys()];
    const steps = table({ at, amount: at.map((i) => (i % 3 ? 2 : -1)) });
    for (const orient of ["x", "y"] as const) {
      const mark = waterfall(
        steps,
        orient === "x" ? { x: "at", y: "amount" } : { x: "amount", y: "at", orient: "y" },
      );
      const { model } = build({ marks: [mark] }, 800, 800);
      const [along, across] =
        orient === "x" ? [xScale(model)!, yScale(model)!] : [yScale(model)!, xScale(model)!];
      const looked = vi.spyOn(mark as unknown as { body: () => unknown }, "body");
      for (const row of [0, 1234, 3999]) {
        // Within the step's body: halfway along it, between its balances.
        const before = at.slice(0, row).reduce((sum, i) => sum + (i % 3 ? 2 : -1), 0);
        const middle = across.map(before + (row % 3 ? 1 : -0.5));
        const [px, py] = orient === "x" ? [along.map(row), middle] : [middle, along.map(row)];
        looked.mockClear();
        const found = model.inspect(px, py, "nearest");
        expect(found?.points[0]?.row, `${orient} ${row}`).toBe(row);
        expect(looked.mock.calls.length, `${orient} ${row}`).toBeLessThan(50);
      }
    }
  });

  it("highlight selected steps over the others dimmed, placing each body once", () => {
    const at = [...Array(100).keys()];
    const steps = table({ at, amount: at.map((i) => (i % 3 ? 2 : -1)) });
    const store = selectionStore(steps as unknown as Table);
    const selection = rowSelection({ store, channel: "focus" });
    const mark = waterfall(steps, { x: "at", y: "amount" });
    const { model } = build({ marks: [mark], rowSelection: selection });
    selection.highlight(model);
    const placed = vi.spyOn(mark as unknown as { body: () => unknown }, "body");
    const plain = model.scene(estimateText).panels[0]!;
    const once = placed.mock.calls.length;
    store.set("focus", selectWhere(col("at").lt(10)));
    placed.mockClear();
    const lit = model.scene(estimateText).panels[0]!;
    // Bodies and the connectors between them, drawing each body as before.
    expect(placed.mock.calls.length).toBe(once);
    const counts = (panel: Panel) =>
      panel.marks
        .filter((g) => g.kind === "rect")
        .reduce((n, g) => n + (g as RectGeometry).count, 0);
    expect(counts(plain)).toBe(100);
    expect(counts(lit)).toBe(100);
  });

  it("describe its steps and where its balance opens and closes", () => {
    const { model } = build({
      marks: [waterfall(accounts, { x: "stage", y: "amount", measure: "role", label: "Cash" })],
    });
    expect(describeChart(model)).toContain("Cash: 5 steps, opening at 100 and closing at 75");
  });

  it("explain its colors in a key, not by series entries", () => {
    const { scene } = build({
      marks: [waterfall(accounts, { x: "stage", y: "amount", measure: "role" })],
    });
    const text = JSON.stringify((scene as Scene).guides);
    expect(text).toContain("Increase or unchanged");
    expect(text).toContain("Decrease");
    expect(text).toContain("Total or reset");
  });

  it("read a step's amount and direction from the step, which large balances round", () => {
    const large = table({ at: [0, 1, 2], amount: [1e16, 3, -1] });
    const { scene, model } = build({
      marks: [waterfall(large, { x: "at", y: "amount", labels: true })],
    });
    const x = xScale(model)!;
    const read = (at: number) =>
      model.inspect(x.map(at), scene.panels[0]!.plot.y + scene.panels[0]!.plot.height / 2)!
        .points[0]!;
    expect(read(1).text).toMatch(/^\+3 · total /);
    // -1 leaves 1e16 + 4 where it is, but falls.
    expect(read(2).text).toMatch(/^-1 · total /);
    expect(read(2).color).toBe(LIGHT.fall);
  });

  it("label steps with their amounts, and totals with their balance", () => {
    const { scene } = build({
      marks: [waterfall(accounts, { x: "stage", y: "amount", measure: "role", labels: true })],
    });
    const labels = scene.panels[0]!.marks.find((g) => g.kind === "text") as TextGeometry;
    expect(labels.labels).toEqual(["100", "-30", "70", "+5", "75"]);
  });

  it("keep labels in the plot: room for the widest, a fall's past its root where its tip has none", () => {
    const flows = table({
      stage: ["Open", "Sales", "Costs"],
      amount: [50, 50, -98],
      role: ["absolute", "relative", "relative"],
    });
    for (const orient of ["x", "y"] as const) {
      const options =
        orient === "x"
          ? ({ x: "stage", y: "amount" } as const)
          : ({ x: "amount", y: "stage" } as const);
      const { scene } = build({
        marks: [waterfall(flows, { ...options, measure: "role", labels: { value: "both" } })],
      });
      expect(labelsInside(scene.panels[0]!, orient).sort()).toEqual(["+50 · 100", "-98 · 2", "50"]);
    }
    // Zoomed in, along the positions or the totals, labels that cannot be drawn whole are left out.
    const steps = table({ at: [0, 1, 2], amount: [10, 20, 5] });
    for (const [orient, view] of [
      ["x", { y: [15, 40] }],
      ["x", { x: [0, 2] }],
      ["y", { x: [15, 40] }],
      ["y", { y: [0, 2] }],
    ] as const) {
      const options =
        orient === "x"
          ? ({ x: "at", y: "amount" } as const)
          : ({ x: "amount", y: "at", orient: "y" } as const);
      const { model } = build({ marks: [waterfall(steps, { ...options, labels: true })] });
      setViewport(model, view);
      labelsInside(model.scene(estimateText).panels[0]!, `${orient} ${JSON.stringify(view)}`);
    }
  });

  it("load from a spec as from options", () => {
    const loaded = loadSpec({
      version: 1,
      data: {
        accounts: {
          columns: {
            stage: ["Open", "Costs"],
            amount: [100, -30],
            role: ["absolute", "relative"],
          },
        },
      },
      marks: [{ type: "waterfall", x: "stage", y: "amount", measure: "role" }],
    });
    const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...loaded.config });
    model.setSize(400, 300, 1);
    const bodies = bodiesOf(model.scene(estimateText).panels[0]!, yScale(model)!);
    expect(bodies.get(1)!.span).toEqual([70, 100]);
  });
});
