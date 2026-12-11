// Log color ramps (`colorType: "log"`): every mark coloring by a number on
// a ramp places values by their logarithm, colors values above zero only
// (counting what it leaves out), spans those by default, and labels its
// colorbar as a log axis does. On [1, 100], 10 is the ramp's middle.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type FeatureCollection, fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import { guideCompiler } from "../../src/guides/compile.ts";
import { colorbar } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { contour } from "../../src/marks/contour.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { surface } from "../../src/marks/surface.ts";
import { describeChart } from "../../src/model/describe.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { Picker } from "../../src/model/pick.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import { SequentialScale } from "../../src/scale/color.ts";
import {
  type ColorbarGuide,
  guidesOf,
  type RampGuide,
  type TextItem,
} from "../../src/scene/scene.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { readKeys } from "../helpers/keyboard.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { pickKit } from "../helpers/picker.ts";
import { xScale, yScale } from "../helpers/scales.ts";

checkOmissionParity();

/** Black to white: a value's gray says where it lies along the ramp. */
const GRAYS = ["#000000", "#ffffff"];
const [LOW, MIDDLE, HIGH] = ["#000000", "#808080", "#ffffff"];
const size = { width: 480, height: 300, locale: "en-US" };

function build(config: ChartConfig) {
  const model = new ChartModel({ ...size, ...config }, undefined, staticCompilers());
  model.setSize(size.width, size.height, 1);
  return model.scene(estimateText);
}

function built(config: ChartConfig) {
  const model = new ChartModel({ ...size, ...config }, undefined, [guideCompiler(GUIDE_KIT)]);
  model.setSize(size.width, size.height, 1);
  return model.scene(estimateText);
}

/** The colorbar's tick labels, without its title. */
const ticksOf = (bar: ColorbarGuide) =>
  bar.items.filter((item): item is TextItem => item.type === "text").map((item) => item.text);

/** A static SVG's fills (the colors of what it paints), and what it reported leaving out. */
function drawn(options: Omit<StaticOptions, "width" | "height">) {
  const { output, reports } = renderToSVG({ ...size, ...options }, { report: true });
  const fills = output.match(/fill="#[0-9a-f]{6}"/g)?.map((fill) => fill.slice(6, -1)) ?? [];
  return { svg: output, fills, omissions: reports[0]!.marks[0]!.omissions };
}

/** What `make` throws. */
function refusal(make: () => unknown): Error {
  try {
    make();
  } catch (error) {
    return error as Error;
  }
  throw new Error("did not throw");
}

describe("log color ramps", () => {
  it("place values by their logarithm: 10 at the middle of [1, 100], nothing at or below zero", () => {
    const scale = new SequentialScale([1, 100], GRAYS, undefined, "log");
    expect([scale.index(1), scale.index(10), scale.index(100)]).toEqual([0, 127, 254]);
    expect(scale.color(10)).toBe(MIDDLE);
    expect([scale.index(0), scale.index(-1), scale.index(Number.NaN)]).toEqual([-1, -1, -1]);
    expect(scale.fraction(10)).toBeCloseTo(0.5);
    // A midpoint sits on the logarithms: on [1, 1000], each half spans its decades.
    const diverging = new SequentialScale([1, 1000], ["#000000", "#808080", "#ffffff"], 10, "log");
    expect(diverging.index(10)).toBe(127);
    expect(diverging.index(Math.sqrt(10))).toBe(64);
    expect(diverging.index(100)).toBe(191);
    // Linear ramps are as they were.
    expect(new SequentialScale([1, 100], GRAYS).index(50.5)).toBe(127);
  });

  it("refuse a domain, midpoint, or threshold at or below zero, and times, with a correction", () => {
    const cells = table({ x: [0, 1], y: [0, 0], v: [1, 10] });
    const linear = 'or colorType: "linear"';
    expect(
      refusal(() =>
        heatmap(cells, { x: "x", y: "y", color: "v", colorType: "log", colorDomain: [0, 100] }),
      ).message,
    ).toBe(
      `heatmap colorDomain: a log ramp colors values above zero; received [0,100]; give a domain above zero, ${linear}`,
    );
    expect(
      refusal(() =>
        point(cells, { x: "x", y: "y", color: "v", colorType: "log", colorMidpoint: 0 }),
      ).message,
    ).toBe(
      `point colorMidpoint: a log ramp's midpoint is above zero; received 0; give one above zero, ${linear}`,
    );
    expect(
      refusal(() =>
        contour(cells, { x: "x", y: "y", color: "v", colorType: "log", thresholds: [0, 1] }),
      ).message,
    ).toBe(
      `contour thresholds[0]: a log ramp colors levels above zero; received 0; give levels above zero, ${linear}`,
    );
    const days = table({ x: [0, 1], y: [0, 0], t: [new Date(0), new Date(1)] });
    expect(
      refusal(() => heatmap(days, { x: "x", y: "y", color: "t", colorType: "log" })).message,
    ).toBe(
      'heatmap colorType: "t" holds times, which a log ramp cannot place; color by a number field, or drop colorType',
    );
    expect(
      refusal(() => heatmap(cells, { x: "x", y: "y", color: "v", colorType: "sqrt" as "log" }))
        .message,
    ).toBe('heatmap colorType: expected "linear" or "log"; received "sqrt"');

    // The spec says so where each option is.
    const spec = (mark: Record<string, unknown>) => ({
      data: { d: { columns: { x: [0, 1], y: [0, 0], v: [1, 10] } } },
      marks: [{ data: "d", x: "x", y: "y", color: "v", colorType: "log", ...mark }],
    });
    const refused = (mark: Record<string, unknown>) =>
      refusal(() => validateSpec(spec(mark))) as Error & { path?: string; code?: string };
    const domain = refused({ type: "heatmap", colorDomain: [-1, 100] });
    expect(domain).toMatchObject({ code: "invalid-option", path: "marks[0].colorDomain" });
    expect(domain.message).toBe(
      `marks[0].colorDomain: a log ramp colors values above zero; received [-1,100]; give a domain above zero, ${linear}`,
    );
    expect(refused({ type: "point", colorMidpoint: -2 }).path).toBe("marks[0].colorMidpoint");
    expect(refused({ type: "contour", thresholds: [1, 2, -3] }).path).toBe(
      "marks[0].thresholds[2]",
    );
    expect(refused({ type: "heatmap", colorType: "sqrt" }).message).toBe(
      'marks[0].colorType: expected "linear" or "log"; received "sqrt"',
    );
    expect(() => validateSpec(spec({ type: "heatmap", colorDomain: [1, 100] }))).not.toThrow();
  });

  describe("heatmaps", () => {
    const cells = table({ x: ["a", "b", "c", "d"], y: ["r", "r", "r", "r"], v: [0, 1, 10, 100] });
    const options = { x: "x", y: "y", color: "v", colors: GRAYS, colorType: "log" } as const;

    it("color cells above zero by their logarithm, leaving the others without paint, counted", () => {
      const { omissions, svg } = drawn({ marks: [heatmap(cells, options)], legend: false });
      // The cells of 1, 10, and 100 (beside the background): the low end, the middle, and the high end.
      const cellFills = svg
        .match(/<rect x[^>]*fill="#[0-9a-f]{6}"/g)
        ?.map((rect) => rect.slice(-8, -1));
      expect(cellFills).toEqual([LOW, MIDDLE, HIGH]);
      expect(omissions).toEqual([
        { reason: "non-positive-log", unit: "row", count: 1, field: "v" },
      ]);
    });

    it("label a colorbar as a log axis does, and describe the ramp as log", () => {
      const scene = built({
        marks: [heatmap(cells, { ...options, id: "heat" })],
        guides: [colorbar({ title: "v" })],
      });
      const bar = guidesOf(scene, "colorbar")[0]!;
      // Decades, and the round values between them its length has room for labelled.
      expect(ticksOf(bar)).toEqual(["v", "1", "2", "10", "20", "100"]);
      // 10 halfway along the bar: between the ticks of 1 and 100.
      const at = (label: string) =>
        bar.items.find((item): item is TextItem => item.type === "text" && item.text === label)!.y;
      expect(at("10")).toBeCloseTo((at("1") + at("100")) / 2, 5);
      const legend = drawn({ marks: [heatmap(cells, options)] });
      expect(legend.svg).toContain("Color shows v from 1 to 100 on a log scale.");
    });

    it("test each cell's value as rows combine: a sum above zero is painted, one below is not", () => {
      const sums = table({
        x: ["a", "a", "b", "b", "c"],
        y: ["r", "r", "r", "r", "r"],
        v: [-2, 5, -5, 2, 30],
      });
      const { fills, omissions } = drawn({
        marks: [heatmap(sums, { ...options, reduce: "sum" })],
        legend: false,
      });
      // 3 and 30 span the ramp; -3's two rows are left out.
      expect(fills).toContain(LOW);
      expect(fills).toContain(HIGH);
      expect(omissions).toEqual([
        { reason: "non-positive-log", unit: "row", count: 2, field: "v" },
      ]);
      // With "last", only the row shown is tested; the one it replaced is replaced.
      const last = drawn({
        marks: [heatmap(sums, { ...options, reduce: "last" })],
        legend: false,
      }).omissions;
      expect(last).toContainEqual({ reason: "replaced", unit: "row", count: 2 });
      expect(last).not.toContainEqual(expect.objectContaining({ reason: "non-positive-log" }));
      // A sum that overflows below zero counts once, as overflow.
      const below = table({
        x: ["a", "a", "b"],
        y: ["r", "r", "r"],
        v: [-Number.MAX_VALUE, -Number.MAX_VALUE, 1],
      });
      expect(
        drawn({ marks: [heatmap(below, { ...options, reduce: "sum" })], legend: false }).omissions,
      ).toEqual([{ reason: "overflow", unit: "row", count: 2, field: "v" }]);
    });

    it("pick no cell without paint, under the pointer or within its reach", () => {
      const model = new ChartModel({ ...size, marks: [heatmap(cells, options)] });
      model.setSize(size.width, size.height, 1);
      model.scene(estimateText);
      const [x, y] = [xScale(model)!, yScale(model)!];
      const picker = new Picker(pickKit);
      // Over a, at zero, and with a reach that touches no painted cell.
      expect(picker.pick(model, { x: x.map(0), y: y.map(0), slop: 0 })).toBeUndefined();
      expect(picker.pick(model, { x: x.map(0), y: y.map(0), slop: 8 })).toBeUndefined();
      // Over c, at 10.
      expect(picker.pick(model, { x: x.map(2), y: y.map(0), slop: 0 })).toBeDefined();
    });

    it("step the keyboard past cells without paint, and summarize the cells drawn", () => {
      const keyed = (values: number[]) => {
        const model = new ChartModel({
          ...size,
          timeZone: "UTC",
          marks: [
            heatmap(
              table({ x: ["a", "b", "c", "d"], y: ["r", "r", "r", "r"], v: values }),
              options,
            ),
          ],
        });
        model.setSize(size.width, size.height, 1);
        model.scene(estimateText);
        return model;
      };
      // b, at zero, is no stop: right from a goes to c.
      const model = keyed([1, 0, 10, 100]);
      const read = readKeys(model, [
        "ArrowRight",
        "ArrowRight",
        "ArrowRight",
        "ArrowLeft",
        "ArrowLeft",
      ]);
      expect(read.map((text) => text.split(".")[0])).toEqual(["a", "c", "d", "c", "a"]);
      expect(describeChart(model)).toContain("3 cells in 3 columns and 1 row, lowest 1 at a, r");
      // Entering a grid whose first cell has no paint stops at the first that has.
      expect(readKeys(keyed([0, 1, 10, 100]), ["ArrowRight"])[0]!.split(".")[0]).toBe("b");
      // In a column too, below it.
      const column = new ChartModel({
        ...size,
        marks: [heatmap(table({ x: ["a", "a"], y: ["r", "s"], v: [0, 1] }), options)],
      });
      column.setSize(size.width, size.height, 1);
      column.scene(estimateText);
      expect(readKeys(column, ["ArrowRight"])[0]).toContain("s");
    });

    it("span the values above zero by default, and draw nothing without any", () => {
      const scene = built({ marks: [heatmap(cells, options)] });
      const ramp = guidesOf(scene, "ramp")[0] as RampGuide;
      expect([ramp.low.text, ramp.high.text]).toEqual(["1", "100"]);
      const none = table({ x: ["a", "b"], y: ["r", "r"], v: [0, -1] });
      const empty = built({ marks: [heatmap(none, options)] });
      expect(guidesOf(empty, "ramp")).toHaveLength(0);
      expect(empty.panels[0]!.marks).toHaveLength(0);
    });

    it("lay out calendars on the same ramp", () => {
      const day = 86_400_000;
      const days = table({ t: [0, 1, 2, 3].map((d) => new Date(d * day)), v: [0, 1, 10, 100] });
      const { fills, omissions } = drawn({
        marks: [heatmap(days, { date: "t", color: "v", colors: GRAYS, colorType: "log" })],
        legend: false,
        timeZone: "UTC",
      });
      expect(fills).toEqual(expect.arrayContaining([LOW, MIDDLE, HIGH]));
      expect(omissions).toEqual([
        { reason: "non-positive-log", unit: "row", count: 1, field: "v" },
      ]);
    });

    it("draw 10 halfway in PDF, and its colorbar's ticks", () => {
      const pdf = Buffer.from(
        renderToPDF({
          ...size,
          marks: [heatmap(cells, { ...options, id: "heat" })],
          guides: [colorbar({})],
        }),
      ).toString("latin1");
      const content = [...pdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
        .map(([, body]) => {
          try {
            return inflateSync(Buffer.from(body!, "latin1")).toString("latin1");
          } catch {
            return body!;
          }
        })
        .join("\n");
      expect(content).toContain("0.502 0.502 0.502 rg");
      for (const tick of ["1", "10", "100"]) expect(content).toContain(`(${tick}) Tj`);
    });
  });

  it("let a 2D histogram's ramp run from its emptiest cell to its fullest", () => {
    const xs: number[] = [...Array(1).fill(0.5), ...Array(10).fill(1.5), ...Array(100).fill(2.5)];
    const pairs = table({ x: xs, y: xs.map(() => 0.5) });
    const options = { x: "x", y: "y", bins: { x: [0, 1, 2, 3], y: [0, 1] } } as const;
    const { fills } = drawn({
      marks: [histogram(pairs, { ...options, colors: GRAYS, colorType: "log" })],
      legend: false,
    });
    expect(fills).toEqual(expect.arrayContaining([LOW, MIDDLE, HIGH]));
    const scene = built({ marks: [histogram(pairs, { ...options, colorType: "log" })] });
    const ramp = guidesOf(scene, "ramp")[0] as RampGuide;
    expect([ramp.low.text, ramp.high.text]).toEqual(["1", "100"]);
  });

  it("leave a 2D histogram's cell measuring zero out of its ramp, its picker, and its keyboard", () => {
    // The first cell's share of the weight is too small for a float: it measures 0.
    const weighed = table({ x: [0.5, 1.5, 2.5], y: [0.5, 0.5, 0.5], w: [1e-300, 1e300, 1e300] });
    const options = {
      x: "x",
      y: "y",
      weight: "w",
      normalize: "probability",
      bins: { x: [0, 1, 2, 3], y: [0, 1] },
      colorType: "log",
    } as const;
    const scene = built({ marks: [histogram(weighed, options)] });
    const ramp = guidesOf(scene, "ramp")[0] as RampGuide;
    expect([ramp.low.text, ramp.high.text]).toEqual(["0.5", "0.5"]);
    const model = new ChartModel({ ...size, marks: [histogram(weighed, options)] });
    model.setSize(size.width, size.height, 1);
    model.scene(estimateText);
    const [x, y] = [xScale(model)!, yScale(model)!];
    const picker = new Picker(pickKit);
    expect(picker.pick(model, { x: x.map(0.5), y: y.map(0.5), slop: 0 })).toBeUndefined();
    expect(picker.pick(model, { x: x.map(0.5), y: y.map(0.5), slop: 8 })).toBeUndefined();
    expect(picker.pick(model, { x: x.map(1.5), y: y.map(0.5), slop: 0 })).toBeDefined();
    expect(model.inspect(x.map(0.5), y.map(0.5))).toBeUndefined();
    // Entering the grid stops at the first cell painted.
    expect(readKeys(model, ["ArrowRight"])[0]).toContain("x 1 – 2");
  });

  describe("contours", () => {
    // A field from 1 to 1000 across a grid, its logarithm rising evenly along x.
    const xs = [0, 1, 2, 3];
    const grid = table({
      x: xs.flatMap((x) => xs.map(() => x)),
      y: xs.flatMap(() => xs),
      v: xs.flatMap((x) => xs.map(() => 10 ** x)),
    });
    const options = { x: "x", y: "y", color: "v", colorType: "log" } as const;

    it("trace lines at a log axis' ticks across the values above zero", () => {
      const scene = built({ marks: [contour(grid, { ...options, thresholds: 3 })] });
      const keys = guidesOf(scene, "key")[0]!;
      const labels = keys.items.filter((item): item is TextItem => item.type === "text");
      expect(labels.map((item) => item.text)).toEqual(["v", "10", "100"]);
    });

    it("fill bands to the decades around the values, colored at their middles", () => {
      const scene = built({
        marks: [
          contour(grid, { ...options, variant: "bands", thresholds: 3, colors: GRAYS, id: "c" }),
        ],
        guides: [colorbar({})],
      });
      const bar = guidesOf(scene, "colorbar")[0]!;
      expect(ticksOf(bar)).toEqual(["1", "10", "100", "1,000"]);
      // Bands of equal width in logarithms: the middle band's middle, 10^1.5, is the ramp's.
      const steps = bar.items.filter((item) => item.type === "rect");
      expect(steps).toHaveLength(3);
      const middle = steps[1]! as { fill: string };
      expect(middle.fill).toBe(MIDDLE);
    });

    it("ignore a field display's bound at or below zero", () => {
      const scene = built({
        marks: [contour(grid, { ...options, variant: "bands", thresholds: 3, colors: GRAYS })],
        guides: [colorbar({})],
        fields: { v: { min: 0 } },
      } as ChartConfig);
      // The bands of [1, 10], [10, 100], and [100, 1000] keep their grays.
      const steps = guidesOf(scene, "colorbar")[0]!.items.filter((item) => item.type === "rect");
      expect((steps[1] as { fill: string }).fill).toBe(MIDDLE);
    });

    it("cover the values with bands whatever few thresholds are asked, and draw lines between", () => {
      // Values along x.
      const along = (value: (x: number) => number) =>
        table({
          x: xs.flatMap((x) => xs.map(() => x)),
          y: xs.flatMap(() => xs),
          v: xs.flatMap((x) => xs.map(() => value(x))),
        });
      // From 10 to 10^9.
      const wide = along((x) => 10 ** (1 + (8 * x) / 3));
      const levelsOf = (count: number, variant: "bands" | "lines", values = wide) => {
        const scene = built({
          marks: [contour(values, { ...options, variant, thresholds: count })],
        });
        const key = guidesOf(scene, "key")[0]!;
        return key.items
          .flatMap((item) => (item.type === "text" ? [item.text] : []))
          .slice(1)
          .flatMap((label) => label.split(" – "))
          .map((label) => Number(label.replaceAll(",", "")));
      };
      for (const count of [1, 2, 3]) {
        const levels = levelsOf(count, "bands");
        expect(levels.length).toBeGreaterThanOrEqual(2);
        expect(Math.min(...levels)).toBeLessThanOrEqual(10);
        expect(Math.max(...levels)).toBeGreaterThanOrEqual(1e9);
      }
      // Near the doubles' ends, where round values run past them: the
      // extent's own ends, and one value a decade either side.
      for (const [value, lo, hi] of [
        [(x: number) => 10 ** (-300 + 200 * x), 1e-300, 1e300],
        [() => 1e308, 1e308, 1e308],
        [() => 1.7e308, 1.7e308, 1.7e308],
      ] as const) {
        const levels = levelsOf(1, "bands", along(value));
        expect(levels.length).toBeGreaterThanOrEqual(2);
        expect(Math.min(...levels)).toBeLessThanOrEqual(lo);
        expect(Math.max(...levels)).toBeGreaterThanOrEqual(hi);
      }
      // No round level strictly inside at one decade in ten: one line at the middle, in logarithms.
      expect(levelsOf(1, "lines")).toEqual([1e5]);
    });
  });

  describe("points", () => {
    const pts = table({ x: [0, 1, 2, 3, 4], y: [0, 1, 2, 3, 4], v: [-1, 0, 1, 10, 100] });

    it("draw points above zero by their logarithm, and count the others", () => {
      const { fills, omissions } = drawn({
        marks: [point(pts, { x: "x", y: "y", color: "v", colors: GRAYS, colorType: "log" })],
        legend: false,
      });
      expect(fills).toEqual(expect.arrayContaining([LOW, MIDDLE, HIGH]));
      expect(omissions).toEqual([
        { reason: "non-positive-log", unit: "row", count: 2, field: "v" },
      ]);
    });

    it("span the values above zero, ignoring a field display's bound at or below zero", () => {
      const scene = built({
        marks: [point(pts, { x: "x", y: "y", color: "v", colorType: "log" })],
        fields: { v: { min: 0 } },
      } as ChartConfig);
      const ramp = guidesOf(scene, "ramp")[0] as RampGuide;
      expect([ramp.low.text, ramp.high.text]).toEqual(["1", "100"]);
    });
  });

  it("draw map regions and points above zero only", () => {
    const square = (x: number) => [
      [
        [x, 0],
        [x + 10, 0],
        [x + 10, 10],
        [x, 10],
        [x, 0],
      ],
    ];
    const regions: FeatureCollection = {
      type: "FeatureCollection",
      features: [0, 1, 10, 100].map((v, i) => ({
        type: "Feature" as const,
        properties: { v },
        geometry: { type: "Polygon" as const, coordinates: square(i * 10) },
      })),
    };
    const shapes = fromGeoJSON(regions);
    const map = drawn({
      marks: [geoshape(shapes, { color: "v", colors: GRAYS, colorType: "log" })],
      legend: false,
    });
    expect(map.fills).toEqual(expect.arrayContaining([LOW, MIDDLE, HIGH]));
    expect(map.svg.match(/<path[^>]*fill="#[0-9a-f]{6}"/g)).toHaveLength(3);
    const places = table({ lon: [0, 10, 20, 30], lat: [0, 0, 0, 0], v: [0, 1, 10, 100] });
    const located = drawn({
      marks: [
        geopoint(places, {
          longitude: "lon",
          latitude: "lat",
          color: "v",
          colors: GRAYS,
          colorType: "log",
        }),
      ],
      legend: false,
    });
    expect(located.fills).toEqual(expect.arrayContaining([LOW, MIDDLE, HIGH]));
  });

  it.each([
    ["point3d", () => point3d(spots3, { x: "x", y: "y", z: "z", color: "v", colorType: "log" })],
    ["surface", () => surface(spots3, { x: "x", y: "y", z: "z", color: "v", colorType: "log" })],
  ])("give a %s a log ramp over its values above zero", (_, make) => {
    const scene = build({ marks: [make()] });
    const ramp = guidesOf(scene, "ramp")[0] as RampGuide;
    expect([ramp.low.text, ramp.high.text]).toEqual(["1", "100"]);
  });

  it("read only a log surface's grid points at a corner of a painted cell", () => {
    const keys = (v: number[]) => {
      const grid = table({
        x: [0, 1, 2, 0, 1, 2],
        y: [0, 0, 0, 1, 1, 1],
        z: [0, 0, 0, 1, 1, 1],
        v,
      });
      const model = new ChartModel({
        ...size,
        marks: [surface(grid, { x: "x", y: "y", z: "z", color: "v", colorType: "log" })],
      });
      model.setSize(size.width, size.height, 1);
      model.scene(estimateText);
      const read: number[] = [];
      let key = model.stepItem(undefined, 1);
      while (key !== undefined && !read.includes(JSON.parse(key)[1])) {
        read.push(JSON.parse(key)[1]);
        key = model.stepItem(key, 1);
      }
      return read.sort();
    };
    // The right cell averages below zero: its right corners are read in no cell.
    expect(keys([1, 1, -10, 1, 1, -10])).toEqual([0, 1, 3, 4]);
    // Nothing above zero: nothing painted, nothing read.
    expect(keys([-1, -1, -1, -1, -1, -1])).toEqual([]);
  });

  it("place a legend's diverging middle on the logarithms", () => {
    const pts = table({ x: [0, 1], y: [0, 1], v: [1, 1000] });
    const scene = built({
      marks: [
        point(pts, {
          x: "x",
          y: "y",
          color: "v",
          colorType: "log",
          colorMidpoint: 10,
          colors: ["#000000", "#808080", "#ffffff"],
        }),
      ],
    });
    // 10 is a third of the way from 1 to 1000.
    expect((guidesOf(scene, "ramp")[0] as RampGuide).middle).toBeCloseTo(1 / 3);
  });
});

/** A 3 × 2 grid valued 0 to 100. */
const spots3 = table({
  x: [0, 1, 2, 0, 1, 2],
  y: [0, 0, 0, 1, 1, 1],
  z: [0, 1, 2, 3, 4, 5],
  v: [0, 1, 10, 100, 10, 1],
});
