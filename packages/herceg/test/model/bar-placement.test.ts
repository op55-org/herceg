// Continuous bars share one minimum width per position, including every
// consumer of their placement. Neighboring positions may still overlap.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { type BarMark, bar } from "../../src/marks/bar.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { Picker } from "../../src/model/pick.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { RectGeometry, Scene } from "../../src/scene/scene.ts";
import { pickKit } from "../helpers/picker.ts";
import { xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

const ids = Array.from({ length: 400 }, (_, i) => 1001 + i);
const fields = ["a", "b", "c"] as const;
const values = {
  a: ids.map((_, i) => 1 + (i % 7)),
  b: ids.map((_, i) => 2 + (i % 5)),
  c: ids.map((_, i) => 3 + (i % 3)),
};
const novi = table({ id: ids, ...values });

function build(config: ChartConfig, width = 480, height = 300) {
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", legend: false, ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const rects = (scene: Scene) =>
  scene.panels[0]!.marks.filter((g): g is RectGeometry => g.kind === "rect");
const span = (g: RectGeometry, row: number, horizontal = false) => {
  const start = g.rects[row * 4 + (horizontal ? 1 : 0)]!;
  const width = g.rects[row * 4 + (horizontal ? 3 : 2)]!;
  return [start, start + width] as const;
};

function grouped(scene: Scene, horizontal = false, groups = 3) {
  const bars = rects(scene);
  expect(bars).toHaveLength(groups);
  for (const row of [0, 1, 200, 399]) {
    const spans = bars.map((g) => span(g, row, horizontal));
    for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBeGreaterThan(spans[i - 1]![1]);
    for (const g of bars)
      expect(g.rects[row * 4 + (horizontal ? 3 : 2)]).toBeCloseTo((2 / groups) * 0.9, 6);
  }
}

describe("a continuous position's bar group", () => {
  it("divides Novi's 400 × 3 positions in field order, with neighboring overlap separately", () => {
    const { model, scene } = build({ marks: [bar(novi, { x: "id", y: fields })] });
    grouped(scene);
    const bars = rects(scene);
    // The right of position 0 overlaps the left of position 1. Both are drawn.
    expect(span(bars[2]!, 0)[1]).toBeGreaterThan(span(bars[0]!, 1)[0]);
    expect(bars.map((g) => g.count)).toEqual([400, 400, 400]);
    expect(model.series().map((s) => s.label)).toEqual(fields);
    expect(model.omissions()[0]!.omissions).toEqual([]);
    for (const s of model.series()) expect(model.factsOf(s)?.count).toBe(400);
    model.setSize(960, 300, 1);
    const resized = rects(model.scene(estimateText));
    expect(resized.map((g) => g.count)).toEqual([400, 400, 400]);
    expect(model.omissions()[0]!.omissions).toEqual([]);
    for (const s of model.series()) expect(model.factsOf(s)?.count).toBe(400);
  });

  it.each([false, true])(
    "shares the floor for numbers and irregular times in either orientation (%s)",
    (horizontal) => {
      for (const position of [
        ids,
        time(ids.map((n, i) => Date.UTC(2026, 0, 1) + n * 1000 + i * i)),
      ]) {
        const data = table({ id: position, ...values });
        const marks = [
          bar(data, horizontal ? { orient: "y", y: "id", x: fields } : { x: "id", y: fields }),
        ];
        grouped(build({ marks }).scene, horizontal);
        const one = build({
          marks: [bar(data, horizontal ? { orient: "y", y: "id", x: "a" } : { x: "id", y: "a" })],
        });
        expect(rects(one.scene)[0]!.rects[horizontal ? 3 : 2]).toBe(2);
      }
    },
  );

  it("redistributes hidden series, keeps signed stacks in one slot, and preserves overlay and explicit widths", () => {
    const mark = bar(novi, { x: "id", y: fields });
    const { model } = build({ marks: [mark] });
    model.hidden.add(model.series()[1]!.key);
    grouped(model.scene(estimateText), false, 2);
    const signed = table({ id: ids, a: values.a, b: values.b.map((v) => -v), c: values.c });
    for (const options of [{ stack: true }, { dodge: false }] as const) {
      const bars = rects(build({ marks: [bar(signed, { x: "id", y: fields, ...options })] }).scene);
      expect(bars.map((g) => span(g, 0))).toEqual([
        span(bars[0]!, 0),
        span(bars[0]!, 0),
        span(bars[0]!, 0),
      ]);
      expect(bars.map((g) => g.rects[2])).toEqual([2, 2, 2]);
    }
    const explicit = rects(
      build({ marks: [bar(novi, { x: "id", y: fields, width: { px: 0.25 } })] }).scene,
    );
    expect(explicit.map((g) => g.rects[2])).toEqual([0.25, 0.25, 0.25]);
  });

  it("uses the same displaced centers for inspection and picking, including neighboring overlap", () => {
    // The close pair narrows every group, while the other positions leave
    // isolated groups where each of the three displaced centers is exposed.
    const data = table({ id: [0, 0.001, 1, 2], a: [5, 5, 5, 5], b: [5, 5, 5, 5], c: [5, 5, 5, 5] });
    const mark = bar(data, { x: "id", y: fields }) as BarMark;
    const { model, scene } = build({ marks: [mark] });
    const bars = rects(scene);
    const picker = new Picker(pickKit);
    const frame = model.drawnMarks()[0]!.frame!;
    for (const [i, s] of model.series().entries()) {
      const [left, right] = span(bars[i]!, 2);
      const x = (left + right) / 2;
      const y = yScale(model)!.map(2);
      const picked = picker.pick(model, { x, y, slop: 0 });
      expect(picked?.item.part).toMatchObject({ series: { series: s } });
      expect(model.inspect(x, y, "nearest")?.points[0]?.key).toBe(s.key);
      expect(xScale(model)!.map(1) + mark.displace(s, 2, frame)[0]).toBeCloseTo(x, 4);
      expect(mark.maxDisplacement(s, frame)).toBeGreaterThanOrEqual(
        Math.abs(mark.displace(s, 2, frame)[0]),
      );
    }
    const overlap = (span(bars[2]!, 0)[1] + span(bars[2]!, 1)[0]) / 2;
    const picked = picker.pick(model, { x: overlap, y: yScale(model)!.map(2), slop: 0 });
    expect(picked?.item.part).toMatchObject({ kind: "row", position: 1 });
    expect(picked?.item.part).toMatchObject({ series: { series: model.series()[2]! } });
  });

  it.each([false, true])("explicit pixel widths keep natural slot centers (%s)", (horizontal) => {
    const data = table({ id: [0, 0.001, 1, 2], a: [5, 5, 5, 5], b: [5, 5, 5, 5], c: [5, 5, 5, 5] });
    for (const px of [0.25, 0]) {
      const mark = bar(
        data,
        horizontal
          ? { orient: "y", y: "id", x: fields, width: { px } }
          : { x: "id", y: fields, width: { px } },
      ) as BarMark;
      const { model, scene } = build({ marks: [mark] });
      const frame = model.inspectorOf(model.panels()[0]!.key)!.frame;
      const along = horizontal ? frame.y : frame.x;
      const group = Math.min(64, 0.8 * Math.abs(along.map(0.001) - along.map(0)));
      const placement = mark.placement(model.series(), along, frame);
      expect(placement.slot).toBeCloseTo(group, 8);
      expect(placement.width).toBe(px);
      for (const [i, series] of model.series().entries()) {
        const offset = ((i - 1) * group) / 3;
        expect(mark.displace(series, 2, frame)[horizontal ? 1 : 0]).toBeCloseTo(offset, 8);
        if (px > 0) {
          const [left, right] = span(rects(scene)[i]!, 2, horizontal);
          expect((left + right) / 2).toBeCloseTo(along.map(1) + offset, 4);
        }
      }
    }
  });

  it("returns to ordinary gap widths on zoom and to the group floor on reset", () => {
    const { model } = build({ marks: [bar(novi, { x: "id", y: fields })] });
    setViewport(model, [1100, 1110]);
    const bars = rects(model.scene(estimateText));
    const gap = xScale(model)!.map(1101) - xScale(model)!.map(1100);
    expect(bars[0]!.rects[2]).toBeCloseTo((Math.min(64, gap * 0.8) / 3) * 0.9, 5);
    setViewport(model, [1000.5, 1400.5]);
    grouped(model.scene(estimateText));
  });
});
