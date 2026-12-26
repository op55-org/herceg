// How an inspected value is written, on every surface that reads one
// (tooltips, the keyboard, crosshair labels, `chart.formatValue`, the text
// alternative, and static SVG's titles): missing text and mappings first,
// then the axis' `tooltipFormat`, then the value field's format, then
// Herceg's default. An axis' `format` writes its tick labels alone.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { describeInspection } from "../../src/dom/tooltip.ts";
import type { FieldDisplays } from "../../src/fields.ts";
import { axis } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { line3d } from "../../src/marks/line3d.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { rule } from "../../src/marks/rule.ts";
import { surface } from "../../src/marks/surface.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import type { AxisInspection } from "../../src/model/inspect.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { AxisGuide, Scene } from "../../src/scene/scene.ts";
import type { NumberFormatSpec } from "../../src/spec/guides.ts";
import { positionOf } from "../helpers/keyboard.ts";

const COMPACT = { notation: "compact", maximumFractionDigits: 1 } as const;

function build(config: ChartConfig, width = 640, height = 360) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.writers = tooltipWriters;
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const tickLabels = (scene: Scene, scale: string) =>
  scene.panels[0]!.axes.find(
    (a): a is AxisGuide => a.kind === "axis" && a.scale === scale,
  )!.ticks.map((t) => t.label);

/** The reading along x at data value `x`, as a tooltip shows it. */
function readAt(model: ChartModel, x: number): AxisInspection {
  const { key, plot } = model.panels()[0]!;
  const { frame } = model.inspectorOf(key)!;
  const y = plot.y + plot.height / 2;
  return model.inspect(frame.x.map(x), y, "nearest-x", key) as AxisInspection;
}

describe("an inspected number", () => {
  // Novi's example: two bars, their values in static SVG's titles.
  const sales = () => table({ g: ["A", "B"], v: [48_210.4567, 1_234.5] });
  const svg = (options: Partial<ChartConfig>) =>
    renderToSVG(
      {
        width: 400,
        height: 200,
        locale: "en-US",
        marks: [bar(sales(), { x: "g", y: "v" })],
        ...options,
      },
      { tooltip: "title" },
    );
  const titles = (options: Partial<ChartConfig>) =>
    [...svg(options).matchAll(/<title>[^<]*\nv: ([^<]*)<\/title>/g)].map((m) => m[1]);

  it("is written as Herceg writes numbers, however the axis shortens its ticks", () => {
    expect(titles({})).toEqual(["48,210.46", "1,234.5"]);
    expect(titles({ y: { format: COMPACT } })).toEqual(["48,210.46", "1,234.5"]);
    expect(svg({ y: { format: COMPACT } })).toContain(">40K<");
  });

  it("is not how drawn labels write values: their own format, else the default", () => {
    const usd = { style: "currency", currency: "USD" } as const;
    const goal = (format?: typeof COMPACT) =>
      svg({
        y: { format: COMPACT, tooltipFormat: usd },
        marks: [
          bar(sales(), { x: "g", y: "v" }),
          rule({
            y: 30_000,
            label: { content: ["Goal ", format ? { value: true, format } : { value: true }] },
          }),
        ],
      });
    expect(goal()).toContain(">Goal 30,000<");
    expect(goal(COMPACT)).toContain(">Goal 30K<");
  });

  it("takes Intl's defaults from an empty tooltipFormat, or an empty field format", () => {
    expect(titles({ y: { format: COMPACT, tooltipFormat: {} } })).toEqual([
      "48,210.457",
      "1,234.5",
    ]);
    expect(titles({ y: { format: COMPACT }, fields: [{ match: "v", format: {} }] })).toEqual([
      "48,210.457",
      "1,234.5",
    ]);
  });

  it("takes its field's format, and the axis' tooltipFormat over it", () => {
    const fields = [{ match: "v", format: { number: ",.1f", suffix: " kg" } }];
    expect(titles({ y: { format: COMPACT }, fields })).toEqual(["48,210.5 kg", "1,234.5 kg"]);
    const usd = { style: "currency", currency: "USD" } as const;
    expect(titles({ y: { format: COMPACT, tooltipFormat: usd }, fields })).toEqual([
      "$48,210.46",
      "$1,234.50",
    ]);
  });

  it("is written by its field's missing text and mappings before any format", () => {
    const fields: FieldDisplays = {
      v: { missing: "not sold", mappings: [{ value: 1_234.5, text: "a few" }] },
    };
    const options = { y: { format: COMPACT, tooltipFormat: { number: ",.0f" } }, fields };
    expect(titles(options)).toEqual(["48,210", "a few"]);
    const gaps = table({ t: [0, 1, 2], v: [48_210.4567, null, 1_234.5] });
    const { model } = build({ ...options, marks: [line(gaps, { x: "t", y: "v" })] });
    const series = model.inspectorOf(model.panels()[0]!.key)!.marks[0]!.series[0]!;
    expect(series.write!(model.formatsOf().y)(Number.NaN)).toBe("not sold");
  });

  it("of several fields on one axis is written by each field, the axis' values by the default", () => {
    const data = table({ t: [0, 1], latency: [2_400, 3_000], bytes: [1_572_864, 2_097_152] });
    const fields: FieldDisplays = {
      latency: { format: { duration: "millisecond" } },
      bytes: { format: { binary: "B" } },
    };
    const { model, scene } = build({
      fields,
      y: { format: COMPACT },
      marks: [line(data, { x: "t", y: "latency" }), line(data, { x: "t", y: "bytes" })],
    });
    expect(readAt(model, 0).points.map((p) => p.text)).toEqual(["2s 400ms", "1.5 MiB"]);
    // Crosshair labels and `chart.formatValue`: the fields disagree.
    expect(model.formatsOf().y(1_572_864)).toBe("1,572,864");
    expect(tickLabels(scene, "y")).toContain("2M");
    // Where they agree, the axis writes its values in their format, its ticks in its own.
    const agreed = build({
      fields,
      y: { format: COMPACT },
      marks: [line(data, { x: "t", y: "latency" })],
    });
    expect(agreed.model.formatsOf().y(2_400)).toBe("2s 400ms");
    expect(tickLabels(agreed.scene, "y")).toContain("2.5K");
  });

  it("on a right axis or a named scale is written as on the left", () => {
    const data = table({ t: [0, 1], a: [1, 2], v: [48_210.4567, 1_234.5] });
    const right = (config: Partial<ChartConfig>) =>
      readAt(
        build({
          yRight: { format: COMPACT },
          ...config,
          marks: [line(data, { x: "t", y: "a" }), line(data, { x: "t", y: "v", axis: "right" })],
        }).model,
        0,
      ).points[1]!.text;
    expect(right({})).toBe("48,210.46");
    expect(right({ fields: { v: { format: { number: ",.1f" } } } })).toBe("48,210.5");
    expect(right({ yRight: { format: COMPACT, tooltipFormat: {} } })).toBe("48,210.457");
    const named = (config: Partial<ChartConfig>) => {
      const { model, scene } = build({
        guides: [axis({ scale: "sales", place: { side: "right" }, format: COMPACT })],
        ...config,
        marks: [line(data, { x: "t", y: { field: "v", scale: "sales" } })],
        scales: { sales: { type: "linear", ...config.scales?.sales } },
      });
      expect(tickLabels(scene, "sales")).toContain("40K");
      return readAt(model, 0).points[0]!.text;
    };
    expect(named({})).toBe("48,210.46");
    expect(named({ fields: { v: { format: { number: ",.1f" } } } })).toBe("48,210.5");
    expect(named({ scales: { sales: { type: "linear", tooltipFormat: {} } } })).toBe("48,210.457");
  });

  it("is read by the keyboard and the text alternative as the tooltip writes it", () => {
    const data = table({ t: [0, 1], v: [48_210.4567, 1_234.5] });
    const usd = { style: "currency", currency: "USD" } as const;
    const read = (config: Partial<ChartConfig>) => {
      const { model } = build({ ...config, marks: [line(data, { x: "t", y: "v" })] });
      const at = positionOf(model, model.series()[0]!.key, 0)!;
      return [describeInspection(at), describeChart(model)];
    };
    const [plain, plainly] = read({ y: { format: COMPACT } });
    expect(plain).toBe("0. v: 48,210.46");
    expect(plainly).toContain("from 1,234.5 to 48,210.46, last 1,234.5");
    const [own, owned] = read({ y: { format: COMPACT, tooltipFormat: usd } });
    expect(own).toBe("0. v: $48,210.46");
    expect(owned).toContain("from $1,234.50 to $48,210.46, last $1,234.50");
    const [field, fielded] = read({ fields: { v: { format: { number: ",.1f" } } } });
    expect(field).toBe("0. v: 48,210.5");
    expect(fielded).toContain("from 1,234.5 to 48,210.5");
    // A scale of the chart's own: its values in its tooltipFormat.
    const { model } = build({
      scales: { sales: { type: "linear", tooltipFormat: usd } },
      guides: [axis({ scale: "sales", place: { side: "right" }, format: COMPACT })],
      marks: [line(data, { x: "t", y: { field: "v", scale: "sales" } })],
    });
    expect(describeChart(model)).toContain("from $1,234.50 to $48,210.46");
  });
});

describe("a value in the text alternative", () => {
  it("is written so by points, along a number or a category axis", () => {
    const data = table({ g: ["A", "B"], t: [0, 1], v: [48_210.4567, 1_234.5], s: [1, 2] });
    const usd = { style: "currency", currency: "USD" } as const;
    const fields: FieldDisplays = { v: { format: { number: ",.1f" } } };
    const described = (config: ChartConfig) => describeChart(build({ fields, ...config }).model);
    const range = "from $1,234.50 to $48,210.46";
    for (const mark of [
      point(data, { x: "t", y: "v", encode: { size: { field: "s" } } }),
      point(data, { x: "g", y: "v" }),
    ]) {
      expect(described({ y: { tooltipFormat: usd }, marks: [mark] })).toContain(range);
      expect(described({ marks: [mark] })).toContain("from 1,234.5 to 48,210.5");
    }
    // Along a category y, the values are x's.
    const along = point(data, { x: "v", y: "g" });
    expect(described({ x: { tooltipFormat: usd }, marks: [along] })).toContain(`x ${range}`);
  });

  it("is a normalized stack's raw value, even with a percent tooltipFormat", () => {
    const answers = table({ q: ["a", "b"], no: [18, 31], yes: [140, 114] });
    const percent = { style: "percent" } as const;
    const { model } = build({
      x: { format: percent, tooltipFormat: percent },
      marks: [bar(answers, { x: ["no", "yes"], y: "q", stack: "fill" })],
    });
    expect(describeChart(model)).toContain("no: 2 points, from 18 to 31, last 31.");
    const read = positionOf(model, model.series()[0]!.key, 0)!;
    expect(read.points[0]!.text).toBe("11% share (18 raw)");
  });
});

describe("an inspected normalized share", () => {
  for (const kind of ["bar", "area"] as const) {
    for (const axis of ["y", "yRight", "shares"] as const) {
      for (const writing of ["default", "field", "empty", "percent"] as const) {
        it(`${kind} keeps shares separate from an ordinary mark on ${axis} with ${writing} writing`, () => {
          const data = table({ t: [0, 1], a: [2, 1], b: [6, 2], v: [1, 2] });
          const named = axis === "shares";
          const y = named ? { field: "a" as const, scale: axis } : (["a", "b"] as const);
          const side = axis === "yRight" ? "right" : "left";
          const options = {
            id: "fill",
            x: "t",
            y,
            axis: side,
            stack: "fill",
          } as const;
          const fill = kind === "bar" ? bar(data, options) : area(data, options);
          const ordinary = line(data, {
            id: "ordinary",
            x: "t",
            y: named ? { field: "v", scale: axis } : "v",
            axis: side,
          });
          const tooltipFormat: NumberFormatSpec | undefined =
            writing === "empty" ? {} : writing === "percent" ? { number: ".1%" } : undefined;
          const writingOptions = tooltipFormat === undefined ? {} : { tooltipFormat };
          const config: Partial<ChartConfig> = {
            fields:
              writing !== "default"
                ? { v: { format: { number: ".1f", suffix: " kg" } } }
                : undefined,
            ...(named
              ? { scales: { shares: { type: "linear", ...writingOptions } } }
              : { [axis]: writingOptions }),
          };
          const baseline = build({ ...config, marks: [ordinary] }).model;
          const axisText = baseline.formatsOf(baseline.markOf(baseline.series()[0]!)).y;
          const share =
            writing === "empty"
              ? named
                ? "1"
                : "0.25"
              : writing === "percent"
                ? named
                  ? "100.0%"
                  : "25.0%"
                : named
                  ? "100%"
                  : "25%";
          for (const marks of [
            [fill, ordinary],
            [ordinary, fill],
          ]) {
            const { model } = build({ ...config, marks });
            const series = model.series().find((s) => model.markOf(s)?.spec.id === "ordinary")!;
            const ordinaryMark = model.markOf(series)!;
            const text = () =>
              positionOf(model, series.key, 1)!.points.find((p) => p.key === series.key)!.text;
            const normalized = model.series().find((s) => model.markOf(s)?.spec.id === "fill")!;
            expect(text()).toBe(axisText(2));
            expect(
              positionOf(model, normalized.key, 0)!.points.find((p) => p.key === normalized.key)!
                .text,
            ).toBe(`${share} share (2 raw)`);
            expect(model.formatsOf(ordinaryMark).y(0.25)).toBe(axisText(0.25));
            if (!named) {
              const axisWriter = model.panels()[0]!.axes.get(axis)!.format;
              expect(axisWriter(0.25)).toBe(axisText(0.25));
            }
            expect(describeChart(model)).toContain(
              `v: 2 points, from ${axisText(1)} to ${axisText(2)}, last ${axisText(2)}.`,
            );
            const svg = renderToSVG(
              { ...config, marks, width: 640, height: 360, locale: "en-US" },
              { tooltip: "title" },
            );
            expect(svg).toContain(`v: ${axisText(2)}</title>`);
            for (const s of model.series())
              if (model.markOf(s)?.spec.id === "fill") model.hidden.add(s.key);
            model.scene(estimateText);
            expect(text()).toBe(axisText(2));
            expect(model.formatsOf(ordinaryMark).y(0.25)).toBe(axisText(0.25));
          }
        });
      }
    }

    for (const unit of ["fraction", "px"] as const) {
      for (const horizontal of [false, true]) {
        it(`${kind} reads percent shares in ${unit} coordinates along ${horizontal ? "x" : "y"}`, () => {
          const data = table({ t: [0, 1, 0, 1], v: [2, 4, 6, 4], g: ["a", "a", "b", "b"] });
          const value =
            unit === "fraction"
              ? { fraction: { field: "v" as const } }
              : { px: { field: "v" as const } };
          const mark =
            kind === "bar"
              ? horizontal
                ? bar(data, { y: "t", x: value, orient: "y", series: "g", stack: "fill" })
                : bar(data, { x: "t", y: value, series: "g", stack: "fill" })
              : horizontal
                ? area(data, { y: "t", x: value, series: "g", orient: "y", stack: "fill" })
                : area(data, { x: "t", y: value, series: "g", stack: "fill" });
          const config = { marks: [mark] };
          const { model } = build(config);
          const s = model.series()[0]!;
          expect(describeInspection(positionOf(model, s.key, 0)!)).toContain("25% share (2 raw)");
          expect(
            renderToSVG(
              { ...config, width: 640, height: 360, locale: "en-US" },
              { tooltip: "title" },
            ),
          ).toContain("a: 25% share (2 raw)</title>");
        });
      }
    }
  }

  it("describes raw values across drawn parts, leaving out missing rows", () => {
    const data = table({
      t: [0, 1, 0, 1, 2],
      a: [2, 1, 3, Number.NaN, 0],
      b: [6, 2, 1, 4, 0],
      panel: ["N", "N", "S", "S", "S"],
    });
    const { model } = build({
      marks: [area(data, { x: "t", y: ["a", "b"], stack: "fill" })],
      facet: facet("panel"),
    });
    expect(describeChart(model)).toContain("a: 4 points, from 0 to 3, last 0.");
  });

  it("keeps raw field writing separate on a right axis and a named scale", () => {
    const data = table({ t: [0, 1], a: [2, 1], b: [6, 2] });
    for (const named of [false, true]) {
      const mark = named
        ? area(data, { x: "t", y: { field: "a", scale: "shares" }, stack: "fill" })
        : area(data, { x: "t", y: ["a", "b"], axis: "right", stack: "fill" });
      const { model } = build({
        marks: [mark],
        fields: { a: { format: { number: ".1f", suffix: " kg" } } },
        ...(named && { scales: { shares: { type: "linear" as const } } }),
      });
      const text = positionOf(model, model.series()[0]!.key, 0)!.points[0]!.text;
      expect(text).toBe(`${named ? "100%" : "25%"} share (2.0 kg raw)`);
      expect(describeChart(model)).toContain("from 1.0 kg to 2.0 kg, last 1.0 kg.");
      if (!named) expect(model.panels()[0]!.axes.get("yRight")!.format(0.25)).toBe("0.25");
    }
  });

  it("keeps explicit value formats on right axes and named scales", () => {
    const data = table({ t: [0, 1], a: [2, 1], b: [6, 2] });
    for (const named of [false, true]) {
      for (const tooltipFormat of [{} as Intl.NumberFormatOptions, { number: ".1%" }]) {
        const mark = named
          ? area(data, { id: "shares", x: "t", y: { field: "a", scale: "shares" }, stack: "fill" })
          : area(data, { id: "shares", x: "t", y: ["a", "b"], axis: "right", stack: "fill" });
        const { model } = build({
          marks: [line(data, { x: "t", y: "a" }), mark],
          ...(named
            ? { scales: { shares: { type: "linear" as const, tooltipFormat } } }
            : { yRight: { tooltipFormat } }),
        });
        const s = model.series().find((s) => model.markOf(s)?.spec.id === "shares")!;
        const format = model.formatsOf(model.markOf(s)).y;
        expect(format(0.25)).toBe("number" in tooltipFormat ? "25.0%" : "0.25");
        expect(model.formatsOf().y(0.25)).toBe("0.25");
        expect(positionOf(model, s.key, 0)!.points.find((point) => point.key === s.key)!.text).toBe(
          `${"number" in tooltipFormat ? (named ? "100.0%" : "25.0%") : named ? "1" : "0.25"} share (2 raw)`,
        );
      }
    }
  });

  for (const kind of ["bar", "area"] as const) {
    for (const horizontal of [false, true]) {
      const axis = horizontal ? "x" : "y";
      for (const format of [undefined, { style: "percent" } as const]) {
        it(`${kind} along ${axis} defaults to percents with ${format ? "percent" : "default"} ticks`, () => {
          const data = table({ t: [0, 1, 2], g: ["A", "B", "C"], a: [2, 1, 0], b: [6, 2, 0] });
          const mark =
            kind === "bar"
              ? bar(
                  data,
                  horizontal
                    ? { y: "g", x: ["a", "b"], stack: "fill" }
                    : { x: "t", y: ["a", "b"], stack: "fill" },
                )
              : area(
                  data,
                  horizontal
                    ? { y: "t", x: ["a", "b"], orient: "y", stack: { offset: "fill" } }
                    : { x: "t", y: ["a", "b"], stack: { offset: "fill" } },
                );
          const config = { marks: [mark], [axis]: { format } };
          const { model } = build(config);
          const inspector = model.inspectorOf(model.panels()[0]!.key)!;
          const s = model.series()[0]!;
          const px = inspector.frame.x.map(s.x[0]!);
          const py = inspector.frame.y.map(s.y[0]!);
          const pointer = model.inspect(px, py, horizontal ? "nearest-y" : "nearest-x");
          expect(pointer!.points[0]!.text).toBe("25% share (2 raw)");
          expect(describeInspection(positionOf(model, s.key, 0)!)).toContain("25% share (2 raw)");
          expect(positionOf(model, s.key, 1)!.points[0]!.text).toBe("33.3% share (1 raw)");
          expect(model.formatsOf(model.markOf(s))[axis](0.25)).toBe("25%");
          expect(model.formatsOf(model.markOf(s))[axis](1 / 3)).toBe("33.3%");
          expect(model.formatsOf()[axis](0.25)).toBe("0.25");
          expect(describeChart(model)).toContain("a: 3 points, from 0 to 2, last 0.");
          const svg = renderToSVG(
            { ...config, width: 640, height: 360, locale: "en-US" },
            { tooltip: "title" },
          );
          expect(svg).toContain("a: 25% share (2 raw)</title>");
        });
      }
      for (const tooltipFormat of [{}, { number: ".1%" }]) {
        it(`${kind} along ${axis} respects explicit tooltipFormat ${JSON.stringify(tooltipFormat)}`, () => {
          const data = table({ t: [0, 1], g: ["A", "B"], a: [2, 1], b: [6, 2] });
          const mark =
            kind === "bar"
              ? bar(
                  data,
                  horizontal
                    ? { y: "g", x: ["a", "b"], stack: "fill" }
                    : { x: "t", y: ["a", "b"], stack: "fill" },
                )
              : area(
                  data,
                  horizontal
                    ? { y: "t", x: ["a", "b"], orient: "y", stack: "fill" }
                    : { x: "t", y: ["a", "b"], stack: "fill" },
                );
          const config = {
            marks: [mark],
            fields: { a: { format: { number: ".1f", suffix: " kg" } } },
            [axis]: { format: { style: "percent" } as const, tooltipFormat },
          };
          const { model } = build(config);
          const value = "number" in tooltipFormat ? "25.0%" : "0.25";
          const text = `${value} share (2.0 kg raw)`;
          const s = model.series()[0]!;
          const { frame } = model.inspectorOf(model.panels()[0]!.key)!;
          expect(
            model.inspect(
              frame.x.map(s.x[0]!),
              frame.y.map(s.y[0]!),
              horizontal ? "nearest-y" : "nearest-x",
            )!.points[0]!.text,
          ).toBe(text);
          expect(positionOf(model, s.key, 0)!.points[0]!.text).toBe(text);
          expect(model.formatsOf()[axis](0.25)).toBe(value);
          expect(describeChart(model)).toContain("from 1.0 kg to 2.0 kg, last 1.0 kg.");
          expect(
            renderToSVG(
              { ...config, width: 640, height: 360, locale: "en-US" },
              { tooltip: "title" },
            ),
          ).toContain(`a: ${value} share (2.0 kg raw)</title>`);
        });
      }
    }
  }
});

describe("an inspected time", () => {
  const HOUR = 3_600_000;
  const start = Date.UTC(2026, 0, 19);
  const hours = () => table({ t: time([start, start + HOUR, start + 2 * HOUR]), v: [1, 2, 3] });
  const monthly = { time: "%b" };

  it("is written to the axis' resolution in the chart's zone, never in the axis' format", () => {
    const at = (config: Partial<ChartConfig>) =>
      readAt(build({ ...config, marks: [line(hours(), { x: "t", y: "v" })] }).model, start + HOUR)
        .label;
    const plain = at({});
    expect(plain).toBe("Jan 19, 2026, 01:00:00");
    expect(at({ x: { format: monthly } })).toBe(plain);
    expect(at({ x: { format: monthly }, timeZone: "America/New_York" })).toBe(
      "Jan 18, 2026, 20:00:00",
    );
    expect(at({ x: { format: monthly, tooltipFormat: { time: "%H:%M" } } })).toBe("01:00");
    // Static SVG's titles head their values so too.
    const svg = renderToSVG(
      {
        width: 640,
        height: 360,
        locale: "en-US",
        timeZone: "UTC",
        x: { format: monthly },
        marks: [bar(hours(), { x: "t", y: "v" })],
      },
      { tooltip: "title" },
    );
    expect(svg).toContain("<title>Jan 19, 2026, 01:00:00\nv: 2</title>");
  });
});

describe("an inspected 3D value", () => {
  it("is written by its field over its axis, as on 2D charts, by every 3D mark", () => {
    const data = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [0.25, 0.5, 0.75, 1] });
    const fields: FieldDisplays = {
      z: { format: { number: ".1%" }, mappings: [{ value: 1, text: "full" }] },
    };
    const read = (config: Partial<ChartConfig>) =>
      [
        point3d(data, { x: "x", y: "y", z: "z" }),
        line3d(data, { x: "x", y: "y", z: "z" }),
        surface(data, { x: "x", y: "y", z: "z" }),
      ].map((mark) => {
        const { model } = build({ ...config, marks: [mark] }, 400, 300);
        return [1, 4].map(
          (k) => model.inspectItem(model.items!.stepItem(undefined, k)!)!.points[0]!.text,
        );
      });
    const all = (texts: string[]) => [texts, texts, texts];
    // The axis' format writes its ticks alone.
    expect(read({ z: { format: { style: "percent" } } })).toEqual(
      all(["x 0, y 0, z 0.25", "x 1, y 1, z 1"]),
    );
    expect(read({ z: { format: { style: "percent" } }, fields })).toEqual(
      all(["x 0, y 0, z 25.0%", "x 1, y 1, z full"]),
    );
    expect(read({ z: { tooltipFormat: { style: "percent" } }, fields })).toEqual(
      all(["x 0, y 0, z 25%", "x 1, y 1, z full"]),
    );
  });

  it("names a surface's categories through their field's mappings", () => {
    const grid = table({ c: ["A", "B", "A", "B"], r: ["p", "p", "q", "q"], z: [1, 2, 3, 4] });
    const { model } = build(
      {
        fields: { c: { mappings: [{ value: "A", text: "Alpha" }] } },
        marks: [surface(grid, { x: "c", y: "r", z: "z" })],
      },
      400,
      300,
    );
    const first = model.inspectItem(model.items!.stepItem(undefined, 1)!)!.points[0]!;
    expect(first.text).toBe("c Alpha, r p, z 1");
    expect(model.items!.summary()).toContain("lowest 1 at Alpha, p");
  });
});
