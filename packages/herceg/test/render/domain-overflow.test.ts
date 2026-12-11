// Span marks bound extrapolated positions before packing their geometry.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { areaPath } from "../../src/draw/area.ts";
import { rectPath } from "../../src/draw/rect.ts";
import { estimateText } from "../../src/layout/text.ts";
import { mapValue } from "../../src/lod/m4.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { region } from "../../src/marks/region.ts";
import { rule } from "../../src/marks/rule.ts";
import { waterfall } from "../../src/marks/waterfall.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { Picker } from "../../src/model/pick.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { drawingScale, LinearScale, LogScale, POSITION_OVERSCAN } from "../../src/scale/scale.ts";
import { TimeScale } from "../../src/scale/time.ts";
import type { AreaGeometry, RectGeometry, SegmentGeometry } from "../../src/scene/scene.ts";
import { LIGHT } from "../../src/theme.ts";
import { positionOf, readKeys } from "../helpers/keyboard.ts";
import { pickKit } from "../helpers/picker.ts";

const size = { width: 400, height: 200 };
const color = "#123456";

function build(config: ChartConfig) {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(size.width, size.height, 1);
  const panel = model.scene(estimateText).panels[0]!;
  return { model, panel };
}

/** Absolute coordinates from the M/L/C paths these marks draw. */
function coordinates(path: string) {
  expect(path).not.toMatch(/NaN|Infinity/);
  return [...path.matchAll(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi)].map(([n]) => Number(n));
}

function boundedPath(path: string, plot: { x: number; y: number; width: number; height: number }) {
  const coords = coordinates(path);
  expect(coords.length).toBeGreaterThan(0);
  for (let i = 0; i < coords.length; i++) {
    const [start, length] = i % 2 === 0 ? [plot.x, plot.width] : [plot.y, plot.height];
    // SVG rounds to tenths; packed geometry rounds to Float32 first.
    expect(coords[i]).toBeGreaterThanOrEqual(start - POSITION_OVERSCAN - 0.1);
    expect(coords[i]).toBeLessThanOrEqual(start + length + POSITION_OVERSCAN + 0.1);
  }
}

describe("values far past set axis ends", () => {
  it.each([1e2, 1e9, 1e12, 1e18, Number.MAX_VALUE])(
    "keeps Novi's B = %s on its baseline, listed and picked as drawn",
    (big) => {
      const rows = table({ team: ["A", "B", "C"], v: new Float64Array([3, big, 4]) });
      const config = {
        marks: [bar(rows, { x: "team", y: "v", id: "m", fill: color })],
        y: { domain: [0, 6.5] as const },
      };
      const { output, items, reports } = renderToSVG({ ...config, ...size }, { report: "items" });
      const { model, panel } = build(config);
      const { plot } = panel;
      const path = [...output.matchAll(/<path d="([^"]*)"[^>]*fill="#123456"/g)]
        .map((m) => m[1]!)
        .join("");
      boundedPath(path, plot);
      const middle = coordinates(path.split("Z")[1]!);
      const ys = middle.filter((_, i) => i % 2 === 1);
      expect(Math.max(...ys)).toBe(172);
      expect(Math.min(...ys)).toBe(plot.y - POSITION_OVERSCAN);
      expect(items.map((item) => JSON.parse(item.key!).at(-1))).toEqual(["A", "B", "C"]);
      expect(reports[0]!.marks[0]!.omissions).toEqual([]);
      const b = items[1]!;
      expect(b.box.y).toBe(plot.y);
      expect(b.box.height).toBe(plot.height);
      const hit = new Picker(pickKit).pick(model, {
        x: b.box.x + b.box.width / 2,
        y: b.box.y + b.box.height / 2,
        slop: 0,
      });
      expect(hit?.item.part).toMatchObject({ kind: "row", position: 1 });
      expect(hit?.item.box).toEqual(b.box);
      // A and C keep exactly the same geometry as the ordinary-sized example.
      const ordinary = build({
        ...config,
        marks: [bar(table({ team: ["A", "B", "C"], v: [3, 5, 4] }), { x: "team", y: "v" })],
      }).panel.marks.find((g): g is RectGeometry => g.kind === "rect")!;
      const actual = panel.marks.find((g): g is RectGeometry => g.kind === "rect")!;
      for (const i of [0, 2])
        expect(actual.rects.slice(i * 4, i * 4 + 4)).toEqual(
          ordinary.rects.slice(i * 4, i * 4 + 4),
        );
    },
  );

  it.each([false, true])(
    "keeps either sign's baseline along either axis (horizontal: %s)",
    (horizontal) => {
      for (const sign of [-1, 1]) {
        const rows = table({ team: ["B"], v: [sign * 1e18] });
        const config = {
          marks: [bar(rows, horizontal ? { y: "team", x: "v" } : { x: "team", y: "v" })],
          [horizontal ? "x" : "y"]: { domain: sign < 0 ? [-6.5, 0] : [0, 6.5] },
        };
        const { panel } = build(config);
        const g = panel.marks.find((m): m is RectGeometry => m.kind === "rect")!;
        const [x, y, w, h] = g.rects;
        const base = horizontal ? (sign > 0 ? x : x! + w!) : sign > 0 ? y! + h! : y;
        const expected = horizontal
          ? panel.plot.x + (sign < 0 ? panel.plot.width : 0)
          : panel.plot.y + (sign > 0 ? panel.plot.height : 0);
        expect(base).toBeCloseTo(expected, 4);
        boundedPath(rectPath(g), panel.plot);
        const { items } = renderToSVG({ ...config, ...size }, { report: "items" });
        expect(items).toHaveLength(1);
        expect(items[0]!.box[horizontal ? "width" : "height"]).toBeCloseTo(
          panel.plot[horizontal ? "width" : "height"],
          4,
        );
      }
    },
  );

  it("keeps a 3000 px wide bar at x = 100 wholly outside x.domain = [0, 1]", () => {
    const config = {
      marks: [bar(table({ x: [100], v: [3] }), { x: "x", y: "v", width: { px: 3000 } })],
      x: { domain: [0, 1] as const },
      y: { domain: [0, 6.5] as const },
    };
    const { model, panel } = build(config);
    const g = panel.marks.find((m): m is RectGeometry => m.kind === "rect")!;
    expect(g.rects[0]).toBeGreaterThan(panel.plot.x + panel.plot.width);
    expect(renderToSVG({ ...config, ...size }, { report: "items" }).items).toEqual([]);
    const picker = new Picker(pickKit);
    for (const x of [
      panel.plot.x,
      panel.plot.x + panel.plot.width / 2,
      panel.plot.x + panel.plot.width,
    ])
      for (const y of [
        panel.plot.y + 1,
        panel.plot.y + panel.plot.height / 2,
        panel.plot.y + panel.plot.height - 1,
      ])
        expect(picker.pick(model, { x, y, slop: 0 })).toBeUndefined();
  });

  it("hovers and reaches B = Number.MAX_VALUE with the keyboard using its drawn frame", () => {
    const { model, panel } = build({
      marks: [
        bar(table({ team: ["A", "B", "C"], v: [3, Number.MAX_VALUE, 4] }), { x: "team", y: "v" }),
      ],
      y: { domain: [0, 6.5] },
    });
    const drawn = model.drawnMarks()[0]!;
    const inspector = model.inspectorOf("")!;
    expect(inspector.marks[0]!.frame).toBe(drawn.frame);
    const x = drawn.frame!.x.map(1);
    const hovered = model.inspect(x, panel.plot.y + panel.plot.height / 2);
    expect(hovered?.points).toMatchObject([{ row: 1, value: Number.MAX_VALUE }]);
    const readings = readKeys(model, ["ArrowRight", "ArrowRight"]);
    expect(readings[0]).toMatch(/^A\./);
    expect(readings[1]).toMatch(/^B\./);
    const keyboard = positionOf(model, drawn.series[0]!.key, 1);
    expect(keyboard?.points).toMatchObject([{ row: 1, value: Number.MAX_VALUE }]);
    expect(keyboard?.points[0]?.py).toBe(drawn.frame!.y.map(Number.MAX_VALUE));
  });

  it.each([false, true])(
    "keeps waterfall and histogram bases and items (horizontal: %s)",
    (horizontal) => {
      const marks = [
        waterfall(
          table({ stage: ["B"], v: [1e18] }),
          horizontal ? { y: "stage", x: "v" } : { x: "stage", y: "v" },
        ),
        histogram(table({ at: [0.5], weight: [1e18] }), {
          ...(horizontal ? { y: "at" as const } : { x: "at" as const }),
          weight: "weight",
          bins: [0, 1],
        }),
        histogram(table({ at: [0.5e-18], weight: [1e18] }), {
          ...(horizontal ? { y: "at" as const } : { x: "at" as const }),
          weight: "weight",
          bins: [0, 1e-18],
          normalize: "density",
        }),
      ];
      for (const mark of marks) {
        const config = { marks: [mark], [horizontal ? "x" : "y"]: { domain: [0, 6.5] } };
        const { model, panel } = build(config);
        const g = panel.marks.find(
          (m): m is RectGeometry => m.kind === "rect" && (m as RectGeometry).count > 0,
        )!;
        const [x, y, w, h] = g.rects;
        expect(horizontal ? x : y! + h!).toBe(
          horizontal ? panel.plot.x : panel.plot.y + panel.plot.height,
        );
        expect(horizontal ? x! + w! : y).toBe(
          horizontal
            ? panel.plot.x + panel.plot.width + POSITION_OVERSCAN
            : panel.plot.y - POSITION_OVERSCAN,
        );
        const { items, unlisted } = renderToSVG({ ...config, ...size }, { report: "items" });
        expect(unlisted).toEqual([]);
        expect(items).toHaveLength(1);
        const box = items[0]!.box;
        expect(box[horizontal ? "width" : "height"]).toBe(
          panel.plot[horizontal ? "width" : "height"],
        );
        const hit = new Picker(pickKit).pick(model, {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          slop: 0,
        });
        expect(hit?.item.box).toEqual(box);
      }
    },
  );

  it.each([1e18, 1e300, Number.MAX_VALUE])(
    "keeps finite waterfall connectors at their exact balance (%s)",
    (value) => {
      const { model, panel } = build({
        marks: [
          waterfall(table({ stage: ["A", "B"], v: [value, -value] }), { x: "stage", y: "v" }),
        ],
        y: { domain: [0, 6.5] },
      });
      const g = panel.marks.find((m): m is SegmentGeometry => m.kind === "segments")!;
      const exact = Math.fround(model.inspectorOf("")!.frame.y.map(value));
      if (Number.isFinite(exact)) {
        expect(g.count).toBe(1);
        expect(g.coords[1]).toBe(exact);
        expect(g.coords[3]).toBe(exact);
      } else expect(g.count).toBe(0);
    },
  );

  it("bounds log bars without moving their low-end base", () => {
    const config = {
      marks: [bar(table({ team: ["B"], v: [1e300] }), { x: "team", y: "v" })],
      y: { type: "log" as const, domain: [1, 6.5] as const },
    };
    const { panel } = build(config);
    const g = panel.marks.find((m): m is RectGeometry => m.kind === "rect")!;
    expect(g.rects[1]! + g.rects[3]!).toBe(panel.plot.y + panel.plot.height);
    boundedPath(rectPath(g), panel.plot);
    expect(renderToSVG({ ...config, ...size }, { report: "items" }).items).toHaveLength(1);
  });

  it.each(["linear", "log", "time"] as const)("bounds both ends of ranges on %s scales", (type) => {
    const config = {
      marks: [
        errorbar(table({ team: ["B"], lo: [3], hi: [1e18] }), {
          x: "team",
          y1: "lo",
          y2: "hi",
          cap: 0,
        }),
      ],
      y: { type, domain: [1, 6.5] as const },
    };
    const { model, panel } = build(config);
    const g = panel.marks.find((m): m is SegmentGeometry => m.kind === "segments")!;
    expect(g.coords[1]).toBeCloseTo(model.drawnMarks()[0]!.frame!.y.map(3), 4);
    boundedPath(
      /d="([^"]*)"/.exec(g.draw.svg(g, { theme: LIGHT, encodeRaster: undefined }))![1]!,
      panel.plot,
    );
  });

  it("keeps an area's exact edges and baseline with a point at 1e18", () => {
    const config = {
      marks: [area(table({ at: [0, 1e6], v: [0, 1e18] }), { x: "at", y: "v" })],
      x: { domain: [0, 1] as const },
      y: { domain: [0, 6.5] as const },
    };
    const { model, panel } = build(config);
    const g = panel.marks.find((m): m is AreaGeometry => m.kind === "area")!;
    const frame = model.drawnMarks()[0]!.frame!;
    expect(g.baseline).toBe(panel.plot.y + panel.plot.height);
    expect(g.upper.coords[2]).toBe(Math.fround(frame.x.map(1e6)));
    expect(g.upper.coords[3]).toBe(Math.fround(frame.y.map(1e18)));
    const path = areaPath(g);
    expect(coordinates(path).slice(-2)).toEqual([panel.plot.x, g.baseline]);
    expect(renderToSVG({ ...config, ...size })).toContain(`d="${path}"`);
    // Clamping the far vertex would flatten this edge and leave this point empty.
    const hit = new Picker(pickKit).pick(model, { x: 60, y: 20, slop: 0 });
    expect(hit?.key).toBe(0);
    expect(hit?.item.distance).toBe(0);
  });

  it("bounds errors, candle bodies and wicks, and value rules and regions", () => {
    const data = table({ x: [1, 2], lo: [3, -1e18], hi: [1e18, 4] });
    const marks = [
      errorbar(data, { x: "x", y1: "lo", y2: "hi" }),
      candlestick(data, { x: "x", open: "hi", high: "hi", low: "lo", close: "lo" }),
      rule({ y: 3, span: [{ data: 0 }, { data: 1e18 }] }),
      rule({ y: 1e18, clip: "plot" }),
      region({ y1: 3, y2: 1e18 }),
    ];
    for (const mark of marks) {
      const config = {
        marks: [mark],
        x: { domain: [0, 3] as const },
        y: { domain: [0, 6.5] as const },
      };
      const { panel } = build(config);
      expect(panel.marks.length).toBeGreaterThan(0);
      const output = renderToSVG({ ...config, ...size });
      for (const g of panel.marks) {
        const svg = g.draw.svg(g, { theme: LIGHT, encodeRaster: undefined });
        for (const [, path] of svg.matchAll(/ d="([^"]+)"/g)) boundedPath(path!, panel.plot);
        for (const [, axis, value] of svg.matchAll(/ ([xy])[12]="([^"]*)"/g)) {
          const [start, length] =
            axis === "x" ? [panel.plot.x, panel.plot.width] : [panel.plot.y, panel.plot.height];
          expect(Number(value)).toBeGreaterThanOrEqual(start - POSITION_OVERSCAN - 0.1);
          expect(Number(value)).toBeLessThanOrEqual(start + length + POSITION_OVERSCAN + 0.1);
        }
        expect(output).toContain(svg);
      }
    }
  });

  it("uses the same bounds on right axes and named position scales", () => {
    const rows = table({ team: ["B"], v: [1e18] });
    const configs: ChartConfig[] = [
      {
        marks: [bar(rows, { x: "team", y: "v", axis: "right" })],
        yRight: { domain: [0, 6.5] },
      },
      {
        marks: [bar(rows, { x: "team", y: { field: "v", scale: "depth" } })],
        scales: { depth: { type: "linear", domain: [0, 6.5] } },
      },
      {
        marks: [rule({ y: { data: 1e18, scale: "depth" }, clip: "plot" })],
        scales: { depth: { type: "linear", domain: [0, 6.5] } },
      },
    ];
    for (const config of configs) {
      const { model, panel } = build(config);
      const frame = model.drawnMarks()[0]!.frame!;
      const scale = frame.scaleOf && config.scales ? frame.scaleOf("depth", "y") : frame.y;
      expect(scale.map(1e18)).toBe(panel.plot.y - POSITION_OVERSCAN);
      expect(scale.map(0)).toBe(panel.plot.y + panel.plot.height);
    }
  });

  it("keeps the existing just-past-end bar's path", () => {
    const data = table({ team: ["A", "B"], v: [1, 2] });
    const { output, items } = renderToSVG(
      {
        marks: [bar(data, { x: "team", y: "v", fill: color })],
        y: { domain: [0, 1.5] },
        ...size,
      },
      { report: "items" },
    );
    const path = /<path d="([^"]*)"[^>]*fill="#123456"/.exec(output)![1]!;
    const ys = coordinates(path.split("Z")[1]!).filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys)).toBe(172);
    // Existing items.test.ts case: extrapolation is less than the guard, so unchanged.
    expect(Math.min(...ys)).toBe(-46.7);
    expect(items).toHaveLength(2);
  });

  it("leaves line extrapolation and clipping unchanged", () => {
    const config = {
      marks: [line(table({ x: [0, 1, 2], v: [3, 100, 4] }), { x: "x", y: "v" })],
      y: { domain: [0, 6.5] as const },
    };
    const { model, panel } = build(config);
    expect(model.drawnMarks()[0]!.frame!.y.map(100)).toBeLessThan(panel.plot.y - POSITION_OVERSCAN);
    expect(renderToSVG({ ...config, ...size })).toContain("clip-path=");
  });
});

describe("bounded drawing scales", () => {
  it("preserves in-domain mapping and bounds both directions, including reversed scales", () => {
    for (const domain of [
      [1, 6.5],
      [6.5, 1],
    ] as const)
      for (const range of [
        [8, 172],
        [172, 8],
      ] as const)
        for (const scale of [
          new LinearScale(domain, range),
          new LogScale(domain, range),
          new TimeScale(domain, range, "UTC"),
        ]) {
          const drawing = drawingScale(scale);
          for (const v of [1, 2, 3, 6.5]) {
            expect(drawing.map(v)).toBe(scale.map(v));
            expect(mapValue(drawing.mapping(), v)).toBe(mapValue(scale.mapping(), v));
          }
          for (const v of [Number.MIN_VALUE, 1e18, Number.MAX_VALUE, -1e18]) {
            if (scale.type === "log" && v <= 0) continue;
            const pixel = drawing.map(v);
            expect(Number.isFinite(pixel)).toBe(true);
            expect(pixel).toBeGreaterThanOrEqual(8 - POSITION_OVERSCAN);
            expect(pixel).toBeLessThanOrEqual(172 + POSITION_OVERSCAN);
            expect(mapValue(drawing.mapping(), v)).toBe(pixel);
          }
          expect(Number.isNaN(drawing.map(Number.NaN))).toBe(true);
        }
  });
});
