// Fit the painted group's edges after half-gap and nice-domain room.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { grid } from "../../src/layout.ts";
import { type BarMark, bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { brushedRows } from "../../src/model/selected-rows.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type { RectGeometry, Scene } from "../../src/scene/scene.ts";
import { withPicker } from "../helpers/picker.ts";
import { xScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

const ids = Array.from({ length: 400 }, (_, i) => 1001 + i);
const fields = ["a", "b", "c"] as const;
const values = { a: ids.map(() => 1), b: ids.map(() => -2), c: ids.map(() => 3) };
const data = table({ id: ids, ...values });
const size = { width: 480, height: 300 };

function build(config: ChartConfig, width = size.width, height = size.height) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

function fits(scene: Scene, horizontal = false) {
  for (const { marks, plot } of scene.panels) {
    const start = horizontal ? plot.y : plot.x;
    const end = start + (horizontal ? plot.height : plot.width);
    const rects = marks
      .filter((g): g is RectGeometry => g.kind === "rect")
      .filter((g) => g.count > 0);
    expect(rects.length).toBeGreaterThan(0);
    for (const g of rects) {
      for (let i = 0; i < g.count; i++) {
        const at = g.rects[i * 4 + (horizontal ? 1 : 0)]!;
        const width = g.rects[i * 4 + (horizontal ? 3 : 2)]!;
        // Geometry is stored in Float32, before SVG's 0.1 px rounding.
        expect(at).toBeGreaterThanOrEqual(start - 0.0001);
        expect(at + width).toBeLessThanOrEqual(end + 0.0001);
      }
    }
  }
}

function exportedFits(config: ChartConfig, horizontal = false) {
  const svg = renderToSVG({ ...size, locale: "en-US", timeZone: "UTC", legend: false, ...config });
  const clip = svg.match(
    /<clipPath[^>]*><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/,
  )!;
  const start = Number(clip[horizontal ? 2 : 1]);
  const end = start + Number(clip[horizontal ? 4 : 3]);
  const paths = [...svg.matchAll(/<path d="([^"]+)"[^>]*fill="(?:#3266d6|#ec6a2c|#109e7f)"/g)];
  expect(paths.length).toBeGreaterThan(0);
  for (const path of paths) {
    const coords: number[] = [];
    let x = 0;
    let y = 0;
    for (const command of path[1]!.matchAll(/([MLChv])([^MLChvZ]+)/g)) {
      const numbers = command[2]!.match(/-?[\d.]+/g)!.map(Number);
      if (command[1] === "h") x += numbers[0]!;
      else if (command[1] === "v") y += numbers[0]!;
      else {
        for (let i = 0; i < numbers.length; i += 2) coords.push(numbers[i + (horizontal ? 1 : 0)]!);
        x = numbers.at(-2)!;
        y = numbers.at(-1)!;
      }
      coords.push(horizontal ? y : x);
    }
    expect(coords.length).toBeGreaterThan(0);
    expect(Math.min(...coords)).toBeGreaterThanOrEqual(start - 0.1);
    expect(Math.max(...coords)).toBeLessThanOrEqual(end + 0.1);
  }
}

describe("automatic bar group clearance", () => {
  it.each(["single", "group", "stack"] as const)(
    "fits Novi's first and last %s before rounding and in export, through resize",
    (kind) => {
      const config = {
        marks: [
          bar(data, { x: "id", y: kind === "single" ? "a" : fields, stack: kind === "stack" }),
        ],
      };
      const { model, scene } = build(config);
      fits(scene);
      // With no spare nice-domain room, the floor's outer edge touches
      // each end: existing half-gap room is credited, not added twice.
      const x = xScale(model)!;
      const plot = scene.panels[0]!.plot;
      const reach = kind === "group" ? 1 - (2 / 3) * 0.05 : 1;
      expect(x.map(1001) - plot.x).toBeCloseTo(reach, 7);
      expect(plot.x + plot.width - x.map(1400)).toBeCloseTo(reach, 7);
      exportedFits(config);
      for (const width of [1200, 480, 240]) {
        model.setSize(width, 300, 1);
        fits(model.scene(estimateText));
      }
    },
  );

  it("fits horizontal groups and a single position", () => {
    const config = { marks: [bar(data, { orient: "y", y: "id", x: fields })] } as const;
    fits(build(config).scene, true);
    exportedFits(config, true);
    fits(
      build({
        marks: [bar(table({ id: [1001], a: [1], b: [-2], c: [3] }), { x: "id", y: fields })],
      }).scene,
    );
  });

  it("fits in log coordinates without spending existing nice-domain room twice", () => {
    const positions = ids.map((_, i) => 10 ** (i / 400));
    const t = table({ id: positions, ...values });
    const config = {
      x: { type: "log", nice: false },
      marks: [bar(t, { x: "id", y: fields })],
    } as const;
    fits(build(config).scene);
    exportedFits(config);
    // Non-positive positions have no place on a log scale; they must not
    // disable the clearance of the positive positions that are drawn.
    const nonpositive = table({ id: [-1, 0, ...positions.slice(2)], ...values });
    fits(build({ ...config, marks: [bar(nonpositive, { x: "id", y: fields })] }).scene);
    // Sparse bars already inside the ordinary half-gap/nice domain keep it.
    const sparse = build({
      marks: [bar(table({ id: [10, 20, 30], a: [1, 2, 3] }), { x: "id", y: "a" })],
    });
    expect(xScale(sparse.model)!.domain).toEqual([5, 35]);
  });

  it("fits in shown time beside an end break", () => {
    const positions = [0, ...ids.slice(1).map((_, i) => 10_001 + i)];
    const t = table({ id: time(positions), ...values });
    const config = {
      x: { nice: false, breaks: timeBreaks([{ from: 1, to: 10_001 }]) },
      marks: [bar(t, { x: "id", y: fields })],
    };
    fits(build(config).scene);
    exportedFits(config);
  });

  it("fits both differently sized panels sharing a position scale, including named scales", () => {
    for (const named of [false, true]) {
      const position = named ? ({ field: "id", scale: "position" } as const) : "id";
      const config: ChartConfig = {
        panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: [2, 1] })),
        x: { scope: "chart" },
        ...(named && { scales: { position: { type: "linear", nice: false, scope: "chart" } } }),
        marks: [
          bar(data, { x: position, y: fields, panel: "a" }),
          bar(data, { x: position, y: "a", panel: "b" }),
        ],
      } as const;
      const { scene } = build(config, 900);
      expect(scene.panels[0]!.plot.width).toBeGreaterThan(scene.panels[1]!.plot.width * 1.5);
      fits(scene);
    }
  });

  it("uses each facet's represented extremes on independent position axes", () => {
    const t = table({
      id: [...ids, ...ids.map((n) => n + 10_000)],
      v: [...values.a, ...values.a],
      part: [...ids.map(() => "a"), ...ids.map(() => "b")],
    });
    for (const named of [false, true]) {
      const position = named ? ({ field: "id", scale: "position" } as const) : "id";
      const { model, scene } = build({
        x: { scope: "panel", nice: false },
        ...(named && {
          scales: { position: { type: "linear" as const, scope: "panel" as const, nice: false } },
        }),
        facet: facet("part"),
        marks: [bar(t, { x: position, y: "v" })],
      });
      fits(scene);
      // Named domains are cached across scenes; facet series are rebuilt
      // over the same row indices, including after a resize.
      for (const width of [480, 520, 480]) {
        model.setSize(width, 300, 1);
        fits(model.scene(estimateText));
        const domains = model.drawnMarks().map((record) => record.frame!.x.domain);
        expect(domains[0]![1]).toBeLessThan(2000);
        expect(domains[1]![0]).toBeGreaterThan(10_000);
      }
    }
  });

  it("keeps linear and log extent caches apart for a mark shared by named scales", () => {
    const positions = [-1, 0, ...ids.map((_, i) => 10 ** (i / 400))];
    const mark = bar(table({ id: positions, v: positions.map(() => 1) }), {
      x: { field: "id", scale: "position" },
      y: "v",
    });
    const models = ["log", "linear"].map(
      (type) =>
        build({
          scales: { position: { type: type as "log" | "linear", nice: false } },
          marks: [mark],
        }).model,
    );
    for (let i = 0; i < 2; i++) for (const model of models) fits(model.scene(estimateText));
  });

  it("named-scale placement keeps the rendered roster after late queries and resize", () => {
    const positions = [0, 0.001, 1, 2];
    const source = table({ id: positions, v: [5, 5, 5, 5], kind: ["A", "B", "C", "C"] });
    const bars = table(
      {
        id: [...positions, ...positions],
        v: Array(8).fill(5) as number[],
        kind: ["A", "A", "A", "A", "B", "B", "B", "B"],
      },
      { origin: source },
    );
    const lines = table(
      { id: positions, v: [5, 5, 5, 5], kind: ["C", "C", "C", "C"] },
      { origin: source },
    );
    const mark = bar(bars, {
      id: "bars",
      x: { field: "id", scale: "position" },
      y: "v",
      series: "kind",
    }) as BarMark;
    const { model } = build({
      scales: { position: { type: "linear", nice: false } },
      marks: [mark, line(lines, { x: { field: "id", scale: "position" }, y: "v", series: "kind" })],
    });
    withPicker(model);
    for (const width of [480, 600, 480]) {
      model.setSize(width, 300, 1);
      const scene = model.scene(estimateText);
      const record = model.drawnMarks()[0]!;
      const panel = model.panels()[0]!;
      const frame = record.frame!;
      // The formatter/anchor path requests named scales again after drawing.
      frame.scaleOf!("position", "x");
      // The close pair stands in a column; 1 and 2 stand apart, as wide as the gaps beside them allow.
      const shapes = scene.panels[0]!.marks.filter(
        (g): g is RectGeometry => g.kind === "rect" && (g as RectGeometry).rows !== undefined,
      );
      expect(shapes).toHaveLength(2);
      const gap = Math.min(frame.x.map(1) - frame.x.map(0.001), frame.x.map(2) - frame.x.map(1));
      for (const [i, series] of record.series.entries()) {
        const g = shapes[i]!;
        expect([...g.rows!.subarray(0, g.count)]).toEqual([i * 4 + 2, i * 4 + 3]);
        // Three slots: the line's series value shares the roster.
        expect(g.rects[2]).toBeCloseTo((Math.min(64, 0.8 * gap) / 3) * 0.9, 4);
        expect(mark.placement(record.series, frame.x, frame).width).toBeCloseTo(g.rects[2]!, 5);
        const x = g.rects[0]! + g.rects[2]! / 2;
        const y = frame.y.map(2);
        expect(frame.x.map(1) + mark.displace(series, 2, frame)[0]).toBeCloseTo(x, 4);
        expect(model.inspect(x, y, "nearest")?.points[0]?.key).toBe(series.key);
        const top = g.rects[1]!;
        const selected = brushedRows(
          model,
          mark.table!,
          {
            x: null,
            y: null,
            lasso: [
              [x - 0.05, top - 0.05],
              [x + 0.05, top - 0.05],
              [x + 0.05, top + 0.05],
              [x - 0.05, top + 0.05],
            ].map(([px, py]) => [panel.x.invert(px!), panel.y.invert(py!)] as const),
          },
          null,
        );
        expect(selected?.kind).toBe("rows");
        if (selected?.kind === "rows") expect([...selected.rows.positions()]).toEqual([i * 4 + 2]);
      }
      fits(scene);
    }
  });

  it("facet rosters keep clearance for slots shared with other panels", () => {
    const positions: number[] = [];
    const kinds: string[] = [];
    const parts: string[] = [];
    for (const part of ["a", "b"])
      for (const kind of part === "a" ? ["A", "B"] : ["A", "B", "C"])
        for (const id of ids) {
          positions.push(id);
          kinds.push(kind);
          parts.push(part);
        }
    const rows = table({ id: positions, v: positions.map(() => 1), kind: kinds, part: parts });
    fits(
      build({
        facet: facet("part"),
        x: { scope: "panel", nice: false },
        marks: [bar(rows, { x: "id", y: "v", series: "kind" })],
      }).scene,
    );
  });

  it("shown extrema belong to the facet's actual rows", () => {
    const rows = table({
      id: time([0, 3000, 7000, 10000, 1000, 1000.001, 8999.999]),
      v: [1, 1, 1, 1, 1, 1, 1],
      part: ["a", "a", "a", "a", "b", "b", "b"],
    });
    const { model } = build(
      {
        facet: facet("part"),
        x: {
          scope: "panel",
          nice: false,
          breaks: timeBreaks([
            { from: 0, to: 1000 },
            { from: 9000, to: 11000 },
          ]),
        },
        marks: [bar(rows, { x: "id", y: "v" })],
      },
      900,
    );
    for (const width of [900, 1000]) {
      model.setSize(width, 300, 1);
      fits(model.scene(estimateText));
      const domain = model.panels()[0]!.x.domain;
      expect(domain[0]).toBeCloseTo(-0.0005, 7);
      expect(domain[1]).toBeCloseTo(11000.0005, 7);
    }
  });

  it("shown extent caches keep different break sets apart for a shared mark", () => {
    const positions = [0, ...Array.from({ length: 398 }, (_, i) => i + 2)];
    const mark = bar(table({ id: time(positions), v: positions.map(() => 1) }), {
      x: "id",
      y: "v",
    });
    const broken = build({
      x: {
        nice: false,
        breaks: timeBreaks([
          { from: 0, to: 1 },
          { from: 399, to: 400 },
        ]),
      },
      marks: [mark],
    }).model;
    const plain = build({ x: { nice: false }, marks: [mark] }).model;
    for (let i = 0; i < 2; i++) {
      fits(broken.scene(estimateText));
      expect(xScale(broken)!.domain).toEqual([-0.5, 400.5]);
      fits(plain.scene(estimateText));
      expect(xScale(plain)!.domain[0]).toBeLessThan(-0.5);
    }
  });

  it("keeps explicit domains, user padding, and a hard viewport that clips bars", () => {
    for (const x of [{ domain: [1001, 1400] }, { padding: 0 }] as const) {
      const { model } = build({ x, marks: [bar(data, { x: "id", y: fields })] });
      expect(xScale(model)!.domain).toEqual("domain" in x ? x.domain : [1000.5, 1400.5]);
    }
    const { model } = build({ marks: [bar(data, { x: "id", y: "a" })] });
    setViewport(model, [1001, 1400]);
    const scene = model.scene(estimateText);
    expect(xScale(model)!.domain).toEqual([1001, 1400]);
    const g = scene.panels[0]!.marks.find((g): g is RectGeometry => g.kind === "rect")!;
    expect(g.rects[0]).toBeLessThan(scene.panels[0]!.plot.x);
  });
});
