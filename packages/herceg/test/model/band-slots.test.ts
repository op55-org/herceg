// Marks sharing a category axis share its bands: each mark that owns a
// slot (bars, box plots) stands beside the others, `dodge: false` overlays
// the whole band, `dodge: { group }` shares one slot, and a companion (an
// error bar or dodged point) stands on the one mark whose series it describes.
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { columns, panel } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { violin } from "../../src/marks/violin.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type {
  LineGeometry,
  PointGeometry,
  RectGeometry,
  Scene,
  SegmentGeometry,
} from "../../src/scene/scene.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";

function build(config: ChartConfig, width = 480, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const rects = (scene: Scene, panel = 0) =>
  scene.panels[panel]!.marks.filter((g): g is RectGeometry => g.kind === "rect");
const stems = (scene: Scene, panel = 0) =>
  scene.panels[panel]!.marks.filter((g): g is SegmentGeometry => g.kind === "segments");

/** `v` to a thousandth, zero unsigned. */
const round = (v: number) => Math.round(v * 1000) / 1000 || 0;

/** The scale of a panel's bands: its x, or its y for bands along y. */
const bandsOf = (model: ChartModel, horizontal = false, panel = 0) => {
  const view = model.panels()[panel]!;
  return horizontal ? model.inspectorOf(view.key)!.frame.y : view.x;
};

/**
 * Where a bar stands in its band, as fractions of the band: its center off
 * the band's, and its width.
 */
function inBand(model: ChartModel, bars: RectGeometry, row = 0, band = row, horizontal = false) {
  const scale = bandsOf(model, horizontal);
  const width = Math.abs(scale.bandwidth!);
  const at = row * 4 + (horizontal ? 1 : 0);
  const [start, size] = [bars.rects[at]!, bars.rects[at + 2]!];
  return [round((start + size / 2 - scale.map(band)) / width), round(size / width)];
}

/** A stem's place in its band, as a fraction of the band off its center. */
function stemInBand(model: ChartModel, segments: SegmentGeometry, interval = 0, band = interval) {
  const x = bandsOf(model);
  const at = segments.coords[interval * 12]!;
  return round((at - x.map(band)) / Math.abs(x.bandwidth!));
}

/** A bar's middle, in pixels. */
const center = (bars: RectGeometry, row = 0) =>
  [
    bars.rects[row * 4]! + bars.rects[row * 4 + 2]! / 2,
    bars.rects[row * 4 + 1]! + bars.rects[row * 4 + 3]! / 2,
  ] as const;

const one = (v: number) => table({ x: category(["A"]), v: [v] });

describe("band slots across marks", () => {
  contractTest("bar.dodge.marks", () => {
    // Two bar marks side by side, the second on the right axis (Novi's case).
    const { model, scene } = build({
      marks: [bar(one(10), { x: "x", y: "v" }), bar(one(20), { x: "x", y: "v", axis: "right" })],
    });
    const [left, right] = rects(scene);
    // As two series of one mark stand: each half the band, 90% of it wide.
    expect(inBand(model, left!)).toEqual([-0.25, 0.45]);
    expect(inBand(model, right!)).toEqual([0.25, 0.45]);
    const two = build({
      marks: [bar(table({ x: category(["A"]), a: [10], b: [20] }), { x: "x", y: ["a", "b"] })],
    });
    const [a, b] = rects(two.scene);
    expect(inBand(two.model, a!)).toEqual([-0.25, 0.45]);
    expect(inBand(two.model, b!)).toEqual([0.25, 0.45]);
  });

  contractTest("errorbar.dodge.companion", () => {
    // An error bar stays on the bar whose series it describes.
    const summary = table({
      day: category(["thu", "thu", "fri", "fri"]),
      sex: category(["f", "m", "f", "m"]),
      mean: [2, 3, 4, 5],
      low: [1, 2, 3, 4],
      high: [3, 4, 5, 6],
    });
    const { model, scene } = build({
      marks: [
        bar(summary, { x: "day", y: "mean", series: "sex" }),
        errorbar(summary, { x: "day", y1: "low", y2: "high", series: "sex", dodge: true }),
      ],
    });
    const bars = rects(scene);
    const intervals = stems(scene);
    for (const s of [0, 1]) {
      const [center] = inBand(model, bars[s]!);
      expect(stemInBand(model, intervals[s]!)).toBe(center);
    }
    expect(inBand(model, bars[0]!)).toEqual([-0.25, 0.45]);
  });

  contractTest("bar.dodge.overlay", () => {
    // `dodge: false` overlays the whole band, taking no slot.
    const { model, scene } = build({
      marks: [
        bar(one(10), { x: "x", y: "v" }),
        bar(one(20), { x: "x", y: "v", axis: "right" }),
        bar(one(5), { x: "x", y: "v", dodge: false }),
      ],
    });
    const [left, right, over] = rects(scene);
    expect(inBand(model, left!)).toEqual([-0.25, 0.45]);
    expect(inBand(model, right!)).toEqual([0.25, 0.45]);
    expect(inBand(model, over!)).toEqual([0, 1]);
  });

  contractTest("bar.dodge.group", () => {
    // Marks of one `dodge` group share one slot beside other bars (target and actual).
    const { model, scene } = build({
      marks: [
        bar(one(10), { x: "x", y: "v", dodge: { group: "sales" } }),
        bar(one(8), { x: "x", y: "v", dodge: { group: "sales" } }),
        bar(one(12), { x: "x", y: "v" }),
      ],
    });
    const [target, actual, forecast] = rects(scene);
    expect(inBand(model, target!)).toEqual([-0.25, 0.45]);
    expect(inBand(model, actual!)).toEqual([-0.25, 0.45]);
    expect(inBand(model, forecast!)).toEqual([0.25, 0.45]);
  });
});

describe("band slots: owners, groups, and companions", () => {
  const sales = table({
    month: category(["Jan", "Jan", "Feb", "Feb"]),
    region: category(["N", "S", "N", "S"]),
    actual: [3, 4, 5, 6],
    target: [4, 4, 6, 6],
    low: [2, 3, 4, 5],
    high: [4, 5, 6, 7],
  });

  it("stands horizontal bars of two marks side by side along y", () => {
    const { model, scene } = build({
      marks: [bar(one(10), { x: "v", y: "x" }), bar(one(20), { x: "v", y: "x", label: "second" })],
    });
    const [first, second] = rects(scene);
    expect(inBand(model, first!, 0, 0, true)).toEqual([-0.25, 0.45]);
    expect(inBand(model, second!, 0, 0, true)).toEqual([0.25, 0.45]);
  });

  it("splits a grouped mark's share by its series beside a stack's whole share", () => {
    const { model, scene } = build({
      marks: [
        bar(sales, { x: "month", y: "actual", series: "region" }),
        bar(sales, { x: "month", y: "target", series: "region", stack: true }),
      ],
    });
    const [north, south, stackedNorth, stackedSouth] = rects(scene);
    expect(inBand(model, north!)).toEqual([-0.375, 0.225]);
    expect(inBand(model, south!)).toEqual([-0.125, 0.225]);
    expect(inBand(model, stackedNorth!)).toEqual([0.25, 0.45]);
    expect(inBand(model, stackedSouth!)).toEqual([0.25, 0.45]);
  });

  it("gives two marks of one series field a share each, each split by its values", () => {
    const { model, scene } = build({
      marks: [
        bar(sales, { x: "month", y: "actual", series: "region" }),
        bar(sales, { x: "month", y: "target", series: "region", axis: "right" }),
      ],
    });
    expect(rects(scene).map((bars) => inBand(model, bars)[0])).toEqual([
      -0.375, -0.125, 0.125, 0.375,
    ]);
  });

  it("aligns named groups' series by their values in one share", () => {
    const { model, scene } = build({
      marks: [
        bar(sales, { x: "month", y: "target", series: "region", dodge: { group: "sales" } }),
        bar(sales, { x: "month", y: "actual", series: "region", dodge: { group: "sales" } }),
        bar(one(2), { x: "x", y: "v", label: "forecast" }),
      ],
    });
    const [targetN, targetS, actualN, actualS] = rects(scene);
    expect(inBand(model, targetN!)).toEqual(inBand(model, actualN!));
    expect(inBand(model, targetS!)).toEqual(inBand(model, actualS!));
    expect(inBand(model, targetN!)).toEqual([-0.375, 0.225]);
  });

  it("stands an unbound companion of two owners in its own share, and a named one on its owner", () => {
    // Only the north's intervals: a companion with some of its owner's values.
    const north = table(
      { month: category(["Jan", "Feb"]), region: category(["N", "N"]), low: [2, 4], high: [4, 6] },
      { origin: sales },
    );
    const owners = (dodge: { group: string } | true) => [
      bar(sales, { x: "month", y: "actual", series: "region", dodge: { group: "actual" } }),
      bar(sales, { x: "month", y: "target", series: "region", axis: "right" as const }),
      errorbar(north, { x: "month", y1: "low", y2: "high", series: "region", dodge }),
    ];
    const unbound = build({ marks: owners(true) });
    // Three shares: each owner's, split by region, and the intervals', all theirs.
    expect(stemInBand(unbound.model, stems(unbound.scene)[0]!)).toBe(0.333);
    const named = build({ marks: owners({ group: "actual" }) });
    const [actualN] = rects(named.scene);
    expect(stemInBand(named.model, stems(named.scene)[0]!)).toBe(inBand(named.model, actualN!)[0]);
    expect(inBand(named.model, actualN!)).toEqual([-0.375, 0.225]);
  });
});

describe("band slots: shares without owners, distributions, and visibility", () => {
  const tips = table({
    day: category(["thu", "thu", "fri", "fri"]),
    sex: category(["f", "m", "f", "m"]),
    tip: [2, 3, 4, 5],
    low: [1, 2, 3, 4],
    high: [3, 4, 5, 6],
  });
  const xs = (points: PointGeometry) =>
    Array.from({ length: points.count }, (_, i) => points.coords[i * 2]!);

  contractTest("point.dodge.companions", () => {
    // A pointplot's points, intervals, and lines stand together in one share beside a bar.
    const { model, scene } = build({
      marks: [
        bar(tips, { x: "day", y: "tip", label: "total" }),
        point(tips, { x: "day", y: "tip", series: "sex", dodge: true }),
        errorbar(tips, { x: "day", y1: "low", y2: "high", series: "sex", dodge: true }),
        line(tips, { x: "day", y: "tip", series: "sex", dodge: true }),
      ],
    });
    const x = bandsOf(model);
    const [total] = rects(scene);
    expect(inBand(model, total!)).toEqual([-0.25, 0.45]);
    const points = scene.panels[0]!.marks.filter((g): g is PointGeometry => g.kind === "point");
    const paths = scene.panels[0]!.marks.filter((g): g is LineGeometry => g.kind === "line");
    const intervals = stems(scene);
    for (const [s, at] of [
      [0, 0.125],
      [1, 0.375],
    ] as const) {
      const expected = [0, 1].map((band) => round(x.map(band) + at * x.bandwidth!));
      expect(xs(points[s]!).map(round)).toEqual(expected);
      expect([0, 1].map((k) => round(intervals[s]!.coords[k * 12]!))).toEqual(expected);
      expect([0, 1].map((k) => round(paths[s]!.path.coords[k * 2]!))).toEqual(expected);
    }
  });

  it("stands a box plot beside a violin, and over it in one group", () => {
    const shapes = (dodge?: { group: string }) =>
      build({
        marks: [
          violin(tips, { x: "day", y: "tip", ...(dodge && { dodge }) }),
          boxplot(tips, { x: "day", y: "tip", ...(dodge && { dodge }) }),
        ],
      });
    // The box plot's boxes are drawn after the violin's inner boxes.
    const beside = shapes();
    expect(inBand(beside.model, rects(beside.scene).at(-1)!)[0]).toBe(0.25);
    const over = shapes({ group: "shape" });
    expect(inBand(over.model, rects(over.scene).at(-1)!)[0]).toBe(0);
  });

  it("stands a split violin's halves either side of its share's center", () => {
    const spread = table({
      day: category(["thu", "thu", "thu", "thu"]),
      sex: category(["f", "m", "f", "m"]),
      tip: [2, 3, 4, 5],
    });
    const { model, scene } = build({
      marks: [
        bar(spread, { x: "day", y: "tip", label: "total", series: false }),
        violin(spread, { x: "day", y: "tip", series: "sex", split: true }),
      ],
    });
    // The split violin's inner boxes stand in the middle of each half of the second share.
    const [, left, right] = rects(scene);
    const [l] = inBand(model, left!);
    const [r] = inBand(model, right!);
    expect(l).toBeLessThan(0.25);
    expect(r).toBeGreaterThan(0.25);
    expect(round((l! + r!) / 2)).toBe(0.25);
    const found = model.inspect(...center(right!), "nearest")!.points[0]!;
    expect(found.label).toBe("m");
  });

  it("gives a hidden mark's share to the others, and keeps an absent series' slot empty", () => {
    const some = table({
      day: category(["thu", "thu", "fri"]),
      sex: category(["f", "m", "f"]),
      tip: [1, 2, 3],
    });
    const { model } = build({
      marks: [
        bar(some, { x: "day", y: "tip", series: "sex" }),
        bar(one(4), { x: "x", y: "v", label: "other", axis: "right" }),
      ],
    });
    const scene = model.scene(estimateText);
    const [f, m] = rects(scene);
    // fri has no m: its f bar keeps the first slot.
    expect(inBand(model, f!, 1, 1)).toEqual([-0.375, 0.225]);
    expect(m!.count).toBe(1);
    model.hidden.add(model.legendEntries().find(({ label }) => label === "other")!.key);
    const [fAlone] = rects(model.scene(estimateText));
    expect(inBand(model, fAlone!, 1, 1)).toEqual([-0.25, 0.45]);
  });

  it("keeps each series' slot in every facet panel", () => {
    const sites = table({
      day: category(["thu", "thu", "thu"]),
      sex: category(["f", "m", "m"]),
      site: category(["a", "a", "b"]),
      tip: [1, 2, 3],
    });
    const { model, scene } = build({
      marks: [
        bar(sites, { x: "day", y: "tip", series: "sex" }),
        bar(sites, { x: "day", y: "tip", label: "sum", stack: true, dodge: { group: "sum" } }),
      ],
      facet: facet("site"),
    });
    const x = model.panels()[1]!.x;
    const [mInB] = rects(scene, 1).filter((bars) => bars.count > 0);
    const center = mInB!.rects[0]! + mInB!.rects[2]! / 2;
    expect(round((center - x.map(0)) / x.bandwidth!)).toBe(-0.125);
  });

  contractTest("bar.dodge.panels", () => {
    // Each subplot plans apart; a mark of every panel follows the chart's visibility.
    const layout = panels(columns([1, 1], [panel({ id: "left" }), panel({ id: "right" })]));
    const { model, scene } = build({
      marks: [
        bar(one(3), { x: "x", y: "v", label: "everywhere", panel: "*" }),
        bar(one(5), { x: "x", y: "v", label: "left only", panel: "left" }),
      ],
      panels: layout,
    });
    const [everywhereLeft, own] = rects(scene, 0);
    const [everywhereRight] = rects(scene, 1);
    const at = (bars: RectGeometry, index: number) => {
      const x = model.panels()[index]!.x;
      return round((bars.rects[0]! + bars.rects[2]! / 2 - x.map(0)) / x.bandwidth!);
    };
    expect([at(everywhereLeft!, 0), at(own!, 0)]).toEqual([-0.25, 0.25]);
    expect(at(everywhereRight!, 1)).toBe(0);
    // Picked at its center in each subplot.
    for (const [bars, key] of [
      [everywhereLeft!, "left"],
      [everywhereRight!, "right"],
    ] as const) {
      const found = model.inspect(...center(bars), "nearest", key)!.points[0]!;
      expect(found.label).toBe("everywhere");
      expect(found.px).toBeCloseTo(center(bars)[0], 3);
    }
  });

  it("inspects both bars of Novi's chart at their centers, before and after a resize", () => {
    const { model } = build({
      marks: [
        bar(one(10), { x: "x", y: "v", label: "left" }),
        bar(one(20), { x: "x", y: "v", label: "right", axis: "right" }),
      ],
    });
    for (const width of [480, 300]) {
      model.setSize(width, 300, 1);
      const bars = rects(model.scene(estimateText));
      for (const [s, label] of [
        [0, "left"],
        [1, "right"],
      ] as const) {
        const [px, py] = center(bars[s]!);
        const found = model.inspect(px, py, "nearest")!.points[0]!;
        expect(found.label).toBe(label);
        expect(found.px).toBeCloseTo(px, 3);
      }
    }
  });
});

describe("band slots: orientation, mark order, and wide marks", () => {
  const tips = table({
    day: category(["thu", "thu", "thu", "thu", "thu", "thu"]),
    sex: category(["f", "m", "f", "m", "f", "m"]),
    tip: [2, 3, 4, 5, 3, 4],
  });
  const months = table({ month: category(["Jan", "Feb"]), actual: [3, 5], target: [4, 6] });

  it("keeps a horizontal box plot's thickness when it overlays the band", () => {
    const { model, scene } = build({
      marks: [
        bar(tips, { x: "tip", y: "day", series: false, label: "total" }),
        boxplot(tips, { x: "tip", y: "day", dodge: false }),
      ],
    });
    const [, box] = rects(scene);
    const [offset, size] = inBand(model, box!, 0, 0, true);
    expect(offset).toBe(0);
    expect(size).toBeGreaterThan(0.5);
  });

  it("gives an unbound companion a share of its own after marks taking none", () => {
    const sales = table({
      month: category(["Jan", "Jan"]),
      region: category(["N", "S"]),
      actual: [3, 4],
      low: [2, 3],
      high: [4, 5],
    });
    const { model, scene } = build({
      marks: [
        bar(one(1), { x: "x", y: "v", label: "over", dodge: false }),
        bar(sales, { x: "month", y: "actual", series: "region" }),
        bar(sales, { x: "month", y: "actual", series: "region", axis: "right" }),
        errorbar(sales, { x: "month", y1: "low", y2: "high", series: "region", dodge: true }),
      ],
    });
    // Three shares in Jan's band, the intervals' last; not the second owner's.
    expect(stemInBand(model, stems(scene)[0]!, 0, 1)).toBe(0.25);
    expect(stemInBand(model, stems(scene)[1]!, 0, 1)).toBe(0.417);
  });

  it("sizes a swarm by its shown series when its first is hidden", () => {
    const crowd = table({
      day: category(Array.from({ length: 200 }, () => "thu")),
      sex: category(Array.from({ length: 200 }, (_, i) => (i % 2 ? "m" : "f"))),
      tip: Array.from({ length: 200 }, () => 3),
    });
    const { model } = build({
      marks: [
        bar(crowd, { x: "day", y: "tip", series: false, label: "total" }),
        point(crowd, { x: "day", y: "tip", series: "sex", dodge: true, swarm: true }),
      ],
    });
    model.hidden.add(model.legendEntries().find(({ label }) => label === "f")!.key);
    const scene = model.scene(estimateText);
    const x = bandsOf(model);
    const [m] = scene.panels[0]!.marks.filter(
      (g): g is PointGeometry => g.kind === "point" && (g as PointGeometry).count > 0,
    );
    // m alone in the second half of the band, its swarm as wide as that half.
    const offsets = Array.from(
      { length: m!.count },
      (_, i) => (m!.coords[i * 2]! - x.map(0)) / x.bandwidth!,
    );
    expect(Math.min(...offsets)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...offsets)).toBeLessThanOrEqual(0.5);
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeGreaterThan(0.3);
  });

  it("splits a wide line's fields apart on a wide bar's, in one group or as its companion", () => {
    for (const dodge of [{ group: "plan" }, true] as const) {
      const { model, scene } = build({
        marks: [
          bar(months, {
            x: "month",
            y: ["actual", "target"],
            ...(dodge !== true && { dodge }),
          }),
          line(months, { x: "month", y: ["actual", "target"], dodge }),
        ],
      });
      const [actual, target] = rects(scene);
      const paths = scene.panels[0]!.marks.filter((g): g is LineGeometry => g.kind === "line");
      for (const [s, bars] of [actual!, target!].entries()) {
        const xs = [0, 1].map((k) => round(paths[s]!.path.coords[k * 2]!));
        expect(xs).toEqual([0, 1].map((k) => round(center(bars, k)[0])));
      }
      expect(inBand(model, target!)).toEqual([0.25, 0.45]);
      // The line's point of target is found at its bar's center.
      const [px, py] = [center(target!)[0], paths[1]!.path.coords[1]!];
      const found = model.inspect(px, py, "nearest")!.points.find((p) => p.mark === 1);
      expect(found?.px).toBeCloseTo(px, 3);
    }
  });

  it("projects paired companions onto their owner's stack partitions", () => {
    for (const horizontal of [false, true])
      for (const groupBy of ["field", "series", undefined] as const)
        for (const named of [false, true]) {
          const t = table({
            g: category(["p", "p", "q", "q"]),
            r: category(["N", "S", "N", "S"]),
            a: [1, 2, 3, 4],
            b: [3, 4, 5, 6],
          });
          const position = horizontal
            ? ({ x: ["a", "b"], y: "g", orient: "y" } as const)
            : ({ x: "g", y: ["a", "b"] } as const);
          const dodge = named ? { group: "money" } : true;
          const { model, scene } = build({
            marks: [
              bar(t, {
                ...position,
                series: "r",
                ...(groupBy ? { stack: { groupBy } } : {}),
                ...(named && { dodge }),
              }),
              line(t, { ...position, series: "r", dodge }),
            ],
          });
          const bars = rects(scene);
          const paths = scene.panels[0]!.marks.filter((g): g is LineGeometry => g.kind === "line");
          const coordinate = horizontal ? 1 : 0;
          for (let i = 0; i < 4; i++)
            for (let row = 0; row < 2; row++)
              expect(paths[i]!.path.coords[row * 2 + coordinate]).toBeCloseTo(
                center(bars[i]!, row)[coordinate],
                3,
              );
          expect(bars.map((g) => inBand(model, g, 0, 0, horizontal)[0])).toEqual(
            groupBy === "series"
              ? [-0.25, 0.25, -0.25, 0.25]
              : groupBy === "field"
                ? [-0.25, -0.25, 0.25, 0.25]
                : [-0.375, -0.125, 0.125, 0.375],
          );
        }
  });

  it("keeps a group's wide marks' fields in order when one hides its first", () => {
    // Tables apart, so that the bar's actual hides alone.
    const lines = table({ month: category(["Jan", "Feb"]), actual: [3, 5], target: [4, 6] });
    const { model } = build({
      marks: [
        bar(months, { x: "month", y: ["actual", "target"], dodge: { group: "plan" } }),
        line(lines, { x: "month", y: ["actual", "target"], dodge: { group: "plan" } }),
      ],
    });
    model.hidden.add(model.legendEntries().find(({ label }) => label === "actual")!.key);
    const scene = model.scene(estimateText);
    const target = rects(scene).at(-1);
    const paths = scene.panels[0]!.marks.filter((g): g is LineGeometry => g.kind === "line");
    const x = bandsOf(model);
    const at = (path: LineGeometry) => round((path.path.coords[0]! - x.map(0)) / x.bandwidth!);
    // The line's actual stays left of its target, which stands on the bar's.
    expect(paths.map(at)).toEqual([-0.25, 0.25]);
    expect(inBand(model, target!)).toEqual([0.25, 0.45]);
  });
});

describe("dodge's forms", () => {
  const spec = (mark: Record<string, unknown>) => ({
    data: { d: { columns: { day: ["thu"], sex: ["f"], v: [1], n: [2] } } },
    marks: [{ type: "bar", x: "day", y: "v", ...mark }],
  });

  it("load in specs, and refuse what is not one", () => {
    for (const dodge of [true, false, { group: "sales" }])
      expect(() => validateSpec(spec({ dodge }))).not.toThrow();
    expect(() => validateSpec(spec({ dodge: { group: "" } }))).toThrow(
      'marks[0].dodge.group: expected a name, such as "sales"; received ""',
    );
    expect(() => validateSpec(spec({ dodge: "sales" }))).toThrow(
      'marks[0].dodge: expected true, false, or { group }; received "sales"',
    );
    expect(() => validateSpec(spec({ dodge: {} }))).toThrow("marks[0].dodge.group: required");
  });

  it("share number positions where bars ask and are placed alike, and refuse dodge: true on a category stack", () => {
    const rows = table({ day: category(["thu"]), n: [1], v: [2], px: [10] });
    expect(() => bar(rows, { x: "n", y: "v", dodge: { group: "a" } })).not.toThrow();
    expect(() => bar(rows, { x: "n", y: "v", dodge: true, stack: true })).not.toThrow();
    expect(() => bar(rows, { x: "n", y: "v", dodge: true, width: { px: 4 } })).toThrow(
      "bar dodge: bars sharing positions take their share of its width; drop width or dodge",
    );
    expect(() => bar(rows, { x: "n", y: "v", dodge: { group: "a" }, width: { px: 0 } })).toThrow(
      "bar dodge.group: bars sharing positions take their share of its width; drop width or dodge",
    );
    expect(() => bar(rows, { x: { px: { field: "px" } }, y: "v", dodge: true })).toThrow(
      "bar dodge: bars placed in the frame's pixels share no axis; place them by a field, or drop dodge",
    );
    expect(() => bar(rows, { x: { field: "n", offset: 2 }, y: "v", dodge: true })).toThrow(
      "bar dodge: bars moved off their positions share no column; drop the offset, or dodge",
    );
    // Without asking, a width of their own and offsets stay as they are.
    expect(() =>
      bar(rows, { x: { field: "n", offset: 2 }, y: "v", width: { px: 4 } }),
    ).not.toThrow();
    expect(() => bar(rows, { x: "day", y: "v", stack: true, dodge: true })).toThrow(
      "bar dodge: stacked bars pile up in one slot; drop dodge or stack",
    );
    expect(() => bar(rows, { x: "day", y: "v", stack: true, dodge: { group: "a" } })).not.toThrow();
    expect(() =>
      errorbar(rows, { x: "day", y1: "v", y2: "v", dodge: { group: "a" } }),
    ).not.toThrow();
    expect(() => point(rows, { x: "day", y: "v", dodge: { group: "" } })).toThrow(
      'point dodge.group: expected a name, such as "sales"; received ""',
    );
  });
});
